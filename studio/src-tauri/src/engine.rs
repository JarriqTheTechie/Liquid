use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::{
    io::{BufRead, BufReader, BufWriter, Read, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};
use tempfile::TempDir;

// Always drain the child pipe. Retaining a bounded prefix avoids blocking the child or exhausting editor memory.
fn capture(mut pipe: impl Read, limit: usize) -> std::io::Result<(Vec<u8>, bool)> {
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 16384];
    let mut truncated = false;
    loop {
        let n = pipe.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        let keep = n.min(limit - bytes.len());
        bytes.extend_from_slice(&chunk[..keep]);
        truncated |= keep < n;
    }
    Ok((bytes, truncated))
}

pub struct Engine {
    pub resources: PathBuf,
    python: PathBuf,
    source: Option<PathBuf>,
    play: Arc<Mutex<Option<Child>>>,
    trace: Arc<Mutex<crate::debugger::Trace>>,
    controllers: Arc<Mutex<Option<(Child, Instant, Value)>>>,
    play_epoch: AtomicU64,
    export_cancelled: Mutex<Option<Arc<AtomicBool>>>,
}
impl Engine {
    pub fn new() -> Result<Self> {
        let exe = std::env::current_exe()?;
        let portable = exe
            .parent()
            .context("Studio executable folder is missing")?
            .join("resources");
        let portable_exe = exe.with_file_name("Launch.cmd").is_file();
        let (resources, python, source) =
            if portable_exe || portable.join("runtime/python.exe").is_file() {
                (portable.clone(), portable.join("runtime/python.exe"), None)
            } else {
                let studio = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
                let root = studio.parent().unwrap();
                (
                    studio.to_owned(),
                    root.join(".venv/Scripts/python.exe"),
                    Some(root.to_owned()),
                )
            };
        ensure!(
            python.is_file() && resources.join("service.py").is_file(),
            "The Studio engine is missing from resources."
        );
        Ok(Self {
            resources,
            python,
            source,
            play: Default::default(),
            trace: Default::default(),
            controllers: Default::default(),
            play_epoch: Default::default(),
            export_cancelled: Default::default(),
        })
    }
    pub fn template(&self, def: &Value) -> Result<PathBuf> {
        if let Some(root) = &self.source {
            Ok(root
                .join("engine/example")
                .join(crate::project::field(def, "template")?))
        } else {
            Ok(self
                .resources
                .join("templates")
                .join(crate::project::field(def, "id")?))
        }
    }
    pub fn blank_templates(&self) -> PathBuf {
        if self.source.is_some() {
            self.resources.join(".pack/dev-resources/blank-templates")
        } else {
            self.resources.join("blank-templates")
        }
    }
    fn command(&self, root: &Path) -> Command {
        let mut cmd = Command::new(&self.python);
        cmd.arg("-B")
            .current_dir(root)
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .creation_flags(0x08000000);
        if let Some(source) = &self.source {
            cmd.env("PYTHONPATH", source);
        }
        cmd
    }
    pub fn service(
        &self,
        command: &str,
        root: &Path,
        body: Option<&Value>,
        args: &[&str],
    ) -> Result<Value> {
        self.run_service(command, root, body, args, None)
    }
    fn run_service(
        &self,
        command: &str,
        root: &Path,
        body: Option<&Value>,
        args: &[&str],
        cancel: Option<&AtomicBool>,
    ) -> Result<Value> {
        let mut child = crate::children::supervise(
            self.command(root)
                .arg(self.resources.join("service.py"))
                .arg(command)
                .arg(root)
                .args(args)
                .stdin(if body.is_some() {
                    Stdio::piped()
                } else {
                    Stdio::null()
                })
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()?,
        )?;
        if let Some(value) = body {
            let mut stdin = BufWriter::new(child.stdin.take().unwrap());
            let written = serde_json::to_writer(&mut stdin, value)
                .map_err(std::io::Error::from)
                .and_then(|()| stdin.flush());
            if let Err(err) = written {
                let _ = child.kill();
                let _ = child.wait();
                return Err(err.into());
            }
        }
        let stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
        let out = thread::spawn(move || capture(stdout, 128 * 1024 * 1024));
        let err = thread::spawn(move || capture(stderr, 128 * 1024));
        let status = if let Some(cancel) = cancel {
            loop {
                if cancel.load(Ordering::Acquire) {
                    let _ = child.kill();
                    break child.wait()?;
                }
                if let Some(status) = child.try_wait()? {
                    break status;
                }
                thread::sleep(Duration::from_millis(40));
            }
        } else {
            child.wait()?
        };
        let (stdout, truncated) = out
            .join()
            .map_err(|_| anyhow::anyhow!("Engine output stream closed"))??;
        let (stderr, _) = err
            .join()
            .map_err(|_| anyhow::anyhow!("Engine error stream closed"))??;
        ensure!(
            !cancel.is_some_and(|c| c.load(Ordering::Acquire)),
            "Export cancelled"
        );
        if !status.success() {
            let detail = String::from_utf8_lossy(&stderr);
            bail!("Engine {command} failed ({status}): {}", detail.trim());
        }
        ensure!(
            !truncated,
            "Engine response exceeds the maximum supported size"
        );
        Ok(serde_json::from_slice(&stdout)?)
    }
    pub fn start(
        &self,
        app: AppHandle,
        project: &crate::project::Project,
        request: &Value,
        settings: Value,
    ) -> Result<Value> {
        let root = &project.root;
        let epoch = self.play_epoch.load(Ordering::Acquire);
        let mut request = request.clone();
        let snapshot = &project.snapshot;
        let fighter = snapshot["definition"]["matches"] == true;
        if fighter || snapshot["adventure"].is_object() {
            request
                .as_object_mut()
                .context("Invalid playtest request")?
                .remove("level");
        }
        let combat = &snapshot["story"]["combat"];
        if let Some(id) = request.get("battle") {
            ensure!(
                !fighter
                    && request["level"].is_null()
                    && request["storyPreset"].is_null()
                    && id
                        .as_str()
                        .is_some_and(|k| combat["encounters"].get(k).is_some()),
                "Choose a side-view combat encounter"
            );
        }
        if let Some(id) = request.get("fighterMatch") {
            ensure!(
                fighter
                    && request["battle"].is_null()
                    && request["storyPreset"].is_null()
                    && id
                        .as_str()
                        .is_some_and(|k| combat["matches"].get(k).is_some()),
                "Choose a fighter match"
            );
        }
        if request.get("fighterMode").is_some() {
            ensure!(
                fighter
                    && matches!(
                        request["fighterMode"].as_str(),
                        Some("solo" | "local" | "training")
                    ),
                "Choose a fighter mode"
            );
        }
        if let Some(training) = request.get("fighterTraining") {
            let actor = crate::project::field(training, "fighter")?;
            let key = crate::project::field(training, "encounter")?;
            let encounter = &combat["encounters"][key];
            ensure!(
                request["fighterMode"] == "training"
                    && (encounter["player"] == actor || encounter["rival"] == actor)
                    && combat["fighters"][actor]["moves"]
                        .get(crate::project::field(training, "move")?)
                        .is_some()
                    && request["fighterMatch"]
                        .as_str()
                        .is_none_or(|id| combat["matches"][id]["encounter"] == key),
                "Choose a move and encounter for the selected fighter."
            );
        }
        if let Some(preset) = request.get("storyPreset") {
            let room = crate::project::field(preset, "room")?;
            ensure!(
                snapshot["documents"].get(room).is_some(),
                "Unknown preset room"
            );
            if let Some(id) = preset.get("arrival") {
                ensure!(
                    snapshot["documents"][room]["objects"]
                        .as_array()
                        .is_some_and(|list| list
                            .iter()
                            .any(|o| o["id"] == *id && o["kind"] == "arrival")),
                    "Unknown arrival"
                );
            }
            for (id, flag) in preset["flags"].as_object().context("Invalid flags")? {
                ensure!(
                    flag.is_boolean()
                        && snapshot["rules"]["variables"].as_array().is_some_and(|v| v
                            .iter()
                            .any(|x| x["id"] == *id && x["type"] == "bool")),
                    "Unknown preset flag"
                );
            }
            ensure!(
                preset["inventory"]
                    .as_object()
                    .is_some_and(|v| v.values().all(Value::is_u64)),
                "Invalid preset inventory"
            );
            request["level"] = json!(room);
        }
        if let Some(level) = request["level"].as_str() {
            ensure!(snapshot["documents"].get(level).is_some(), "Unknown room");
        }
        crate::catalog::refresh(root)?;
        self.service("validate", root, None, &[])?;
        self.stop_child();
        ensure!(
            self.play_epoch.load(Ordering::Acquire) == epoch,
            "Playtest cancelled"
        );
        let saves = TempDir::new()?;
        let catalog = crate::library::scene_catalog(root)?;
        let mixed = catalog["enabled"] == true
            && ["battle", "fighterMatch", "fighterTraining", "storyPreset"]
                .iter()
                .all(|key| request[*key].is_null());
        let mut cmd = if mixed {
            let mut cmd = self.command(Path::new(crate::project::field(&catalog, "root")?));
            cmd.args([
                "-m",
                "engine.scene_catalog",
                "--scene",
                if request["level"].is_string() {
                    crate::project::field(&catalog, "active")?
                } else {
                    crate::project::field(&catalog["catalog"], "start")?
                },
            ]);
            cmd
        } else {
            let mut cmd = self.command(root);
            cmd.args(["-c","import os,runpy,sys;sys.path.insert(0,os.getcwd());sys.argv[0]='main.py';runpy.run_path('main.py',run_name='__main__')"]);
            cmd
        };
        for (key, flag) in [
            ("level", "--level"),
            ("battle", "--battle"),
            ("fighterMatch", "--match"),
            ("fighterMode", "--mode"),
        ] {
            if !mixed {
                if let Some(value) = request[key].as_str() {
                    cmd.args([flag, value]);
                }
            }
        }
        if let Some(training) = request["fighterTraining"].as_object() {
            for (key, flag) in [
                ("encounter", "--train-encounter"),
                ("fighter", "--train-fighter"),
                ("move", "--train-move"),
            ] {
                cmd.args([
                    flag,
                    training[key].as_str().context("Invalid training target")?,
                ]);
            }
        }
        let debug = request["debug"] == true;
        let mut proc = crate::children::supervise(
            cmd.env("STUDIO_RULE_SAVE_DIR", saves.path())
                .env("STUDIO_FOCUS_PLAYTEST", "1")
                .env("STUDIO_RULE_DEBUG", if debug { "1" } else { "0" })
                .env(
                    "STUDIO_RULE_BREAKPOINTS",
                    request
                        .get("breakpoints")
                        .cloned()
                        .unwrap_or(json!([]))
                        .to_string(),
                )
                .env("PYTHONUNBUFFERED", "1")
                .env("STUDIO_CONTROLLER_SETTINGS", settings.to_string())
                .env(
                    "STUDIO_PHYSICS_DEBUG_ACTOR",
                    request["contactActor"].as_str().unwrap_or(""),
                )
                .env(
                    "STUDIO_STORY_PRESET",
                    request
                        .get("storyPreset")
                        .map(Value::to_string)
                        .unwrap_or_default(),
                )
                .stdin(if debug { Stdio::piped() } else { Stdio::null() })
                .stdout(if debug { Stdio::piped() } else { Stdio::null() })
                .stderr(Stdio::piped())
                .spawn()?,
        )?;
        self.trace.lock().unwrap().reset(debug);
        if let Some(out) = proc.stdout.take() {
            let trace = self.trace.clone();
            let session = trace.lock().unwrap().session.clone();
            thread::spawn(move || {
                for line in BufReader::new(out).lines().map_while(Result::ok) {
                    trace.lock().unwrap().push(&session, &line);
                }
            });
        }
        let stderr = proc.stderr.take().unwrap();
        let errors =
            thread::spawn(move || capture(stderr, 128 * 1024).map(|r| r.0).unwrap_or_default());
        let id = proc.id();
        let mut slot = self.play.lock().unwrap();
        if self.play_epoch.load(Ordering::Acquire) != epoch {
            let _ = proc.kill();
            let _ = proc.wait();
            bail!("Playtest cancelled");
        }
        *slot = Some(proc);
        drop(slot);
        let active = self.play.clone();
        let trace = self.trace.clone();
        thread::spawn(move || {
            let _saves = saves;
            loop {
                thread::sleep(Duration::from_millis(125));
                let mut state = active.lock().unwrap();
                let Some(child) = state.as_mut().filter(|c| c.id() == id) else {
                    return;
                };
                if let Ok(Some(status)) = child.try_wait() {
                    state.take();
                    trace.lock().unwrap().live = false;
                    let message = if status.success() {
                        "Playtest closed.".to_owned()
                    } else {
                        format!(
                            "Engine exited: {}",
                            String::from_utf8_lossy(&errors.join().unwrap_or_default()).trim()
                        )
                    };
                    let _ = app.emit("studio-status", message);
                    return;
                }
            }
        });
        Ok(json!("Playtest started in a separate game window."))
    }
    fn stop_child(&self) {
        if let Some(mut child) = self.play.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        self.trace.lock().unwrap().live = false;
    }
    pub fn stop(&self) {
        self.play_epoch.fetch_add(1, Ordering::AcqRel);
        self.stop_child();
    }
    pub fn trace(&self, cmd: &str, request: &Value) -> Value {
        self.trace.lock().unwrap().snapshot(cmd, request)
    }
    pub fn debug_command(&self, request: &Value) -> Result<Value> {
        let mut play = self.play.lock().unwrap();
        let trace = self.trace.lock().unwrap();
        ensure!(
            trace.live
                && request["session"]
                    .as_str()
                    .is_none_or(|id| Some(id) == trace.session.as_deref()),
            "This rule playtest has ended"
        );
        ensure!(
            matches!(
                request["command"].as_str(),
                Some("pause" | "resume" | "stepTick" | "stepRule" | "breakpoints" | "state")
            ),
            "Unknown debugger command"
        );
        let stdin = play
            .as_mut()
            .and_then(|p| p.stdin.as_mut())
            .context("The debugger is closed")?;
        writeln!(stdin, "{}", request)?;
        stdin.flush()?;
        Ok(json!(true))
    }
    pub fn controller_status(&self) -> Result<Value> {
        let mut monitor = self.controllers.lock().unwrap();
        if let Some((_, last, status)) = monitor.as_mut() {
            *last = Instant::now();
            return Ok(status.clone());
        }
        let mut child = crate::children::supervise(
            self.command(&self.resources)
                .args(["-m", "engine.controller_monitor"])
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()?,
        )?;
        let out = child.stdout.take().unwrap();
        let id = child.id();
        let state = self.controllers.clone();
        *monitor = Some((child, Instant::now(), json!({"devices":[]})));
        thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if let Ok(packet) = serde_json::from_str::<Value>(&line) {
                    if let Some((_, _, value)) = state
                        .lock()
                        .unwrap()
                        .as_mut()
                        .filter(|(p, _, _)| p.id() == id)
                    {
                        *value = packet;
                    }
                }
            }
        });
        let state = self.controllers.clone();
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(350));
            let mut state = state.lock().unwrap();
            let Some((child, last, _)) = state.as_mut().filter(|(p, _, _)| p.id() == id) else {
                return;
            };
            if child.try_wait().ok().flatten().is_some() || last.elapsed() > Duration::from_secs(2)
            {
                let _ = child.kill();
                let _ = child.wait();
                *state = None;
                return;
            }
        });
        Ok(json!({"devices":[]}))
    }
    pub fn shutdown(&self) {
        self.cancel_export();
        self.stop();
        if let Some((mut proc, _, _)) = self.controllers.lock().unwrap().take() {
            let _ = proc.kill();
            let _ = proc.wait();
        }
    }
    pub fn cancel_export(&self) -> bool {
        let state = self.export_cancelled.lock().unwrap();
        if let Some(cancel) = state.as_ref() {
            cancel.store(true, Ordering::Release);
            true
        } else {
            false
        }
    }
    pub fn export(&self, app: &AppHandle, root: &Path, target: &Path) -> Result<Value> {
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut state = self.export_cancelled.lock().unwrap();
            ensure!(state.is_none(), "An export is already running");
            *state = Some(cancel.clone());
        }
        let result = (|| {
            let stage = tempfile::Builder::new()
                .prefix(".studio-export-")
                .tempdir_in(target.parent().context("Invalid destination")?)?;
            let folder = stage.path().join("game");
            let mut args = vec![folder.to_str().context("Invalid export path")?];
            let runtime = self.resources.join("python-runtime.zip");
            if runtime.is_file() {
                args.push(runtime.to_str().context("Invalid runtime path")?);
            }
            app.emit(
                "studio-status",
                "Packaging project files and the Windows runtime…",
            )?;
            self.run_service("export", root, None, &args, Some(&cancel))?;
            ensure!(
                folder.join("Launch.cmd").is_file(),
                "Export did not produce a game launcher"
            );
            let state = self.export_cancelled.lock().unwrap();
            ensure!(!cancel.load(Ordering::Acquire), "Export cancelled");
            std::fs::rename(folder, target)?;
            drop(state);
            Ok(json!(target.join("Launch.cmd")))
        })();
        self.export_cancelled.lock().unwrap().take();
        result
    }
}
