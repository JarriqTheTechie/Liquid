use crate::{
    engine::Engine,
    files::{self, inside, read},
    library,
    profile::Profile,
    project::{field, Project},
};
use anyhow::{ensure, Context, Result};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use rfd::FileDialog;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
    sync::{Mutex, RwLock},
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

pub struct Studio {
    pub profile: Profile,
    pub engine: Engine,
    catalog: Mutex<Option<Value>>,
    project: Mutex<Option<Project>>,
    pub scopes: RwLock<HashMap<String, PathBuf>>,
    watcher: Mutex<Option<RecommendedWatcher>>,
    export: Mutex<Option<(PathBuf, PathBuf)>>,
}
impl Studio {
    pub fn new(app: &AppHandle) -> Result<Self> {
        Ok(Self {
            profile: Profile::new(app)?,
            engine: Engine::new()?,
            catalog: Default::default(),
            project: Default::default(),
            scopes: Default::default(),
            watcher: Default::default(),
            export: Default::default(),
        })
    }
    fn catalog(&self) -> Result<Value> {
        let mut catalog = self.catalog.lock().unwrap();
        if catalog.is_none() {
            let value = library::starters(&self.engine)?;
            let mut scopes = self.scopes.write().unwrap();
            for def in value.as_array().unwrap() {
                scopes.insert(
                    format!("starter-{}", field(def, "id")?),
                    dunce::canonicalize(self.engine.template(def)?)?,
                );
            }
            *catalog = Some(value);
        }
        Ok(catalog.as_ref().unwrap().clone())
    }
    fn open(&self, app: &AppHandle, folder: &Path) -> Result<Value> {
        let catalog = self.catalog()?;
        let mut project = self.project.lock().unwrap();
        let root = dunce::canonicalize(folder)?;
        files::recover(&root)?;
        crate::catalog::refresh(&root)?;
        let next = Project::open(folder, &catalog)?;
        let mut recent = self.profile.recent()?;
        recent.retain(|r| r["path"] != next.snapshot["path"]);
        recent.insert(0, json!({"path":next.root,"name":next.snapshot["name"]}));
        recent.truncate(15);
        let handle = app.clone();
        let root = next.root.clone();
        let mut watch =
            notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
                if let Ok(event) = result {
                    if !matches!(event.kind, notify::EventKind::Access(_))
                        && event.paths.iter().any(|p| {
                            crate::project::media_type(p).is_some()
                                || p.strip_prefix(&root)
                                    .ok()
                                    .and_then(|path| path.components().next())
                                    .is_some_and(|part| {
                                        part.as_os_str().eq_ignore_ascii_case("art")
                                    })
                        })
                    {
                        let _ = handle.emit(
                            "studio-project-artwork-changed",
                            json!({"projectPath":root}),
                        );
                    }
                }
            })?;
        watch.watch(&next.root, RecursiveMode::Recursive)?;
        self.profile.save("projects.json", &json!(recent))?;
        self.engine.stop();
        let mut scopes = self.scopes.write().unwrap();
        if let Some(old) = project.as_ref() {
            scopes.remove(&old.token);
        }
        scopes.insert(next.token.clone(), next.root.clone());
        *self.watcher.lock().unwrap() = Some(watch);
        let snapshot = next.snapshot.clone();
        *project = Some(next);
        Ok(snapshot)
    }
    pub fn appearance(&self, win: &WebviewWindow) -> Result<Value> {
        let mode = self.profile.get("appearance.json", json!("system"))?;
        let resolved = match mode.as_str() {
            Some("dark") => "dark",
            Some("light") => "light",
            _ => {
                if win.theme()? == tauri::Theme::Dark {
                    "dark"
                } else {
                    "light"
                }
            }
        };
        Ok(json!({"mode":mode,"resolved":resolved}))
    }
    fn controllers(&self) -> Result<Value> {
        self.profile.get(
            "controllers.json",
            json!({"layout":"auto","xboxStyle":"colored","player1":"auto","player2":"auto"}),
        )
    }
    fn showcases(&self) -> Vec<Value> {
        let exe = std::env::current_exe().unwrap_or_default();
        let portable = exe.parent().and_then(Path::parent);
        let repo = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .and_then(Path::parent);
        ["Liquid", "Lumenwake-Orbital-Deco", "Lumenwake", "Bellhop"]
            .into_iter()
            .filter_map(|name| {
                let folder = format!("{name}-Studio-Project");
                let mut paths = Vec::new();
                if let Some(dist) = portable {
                    paths.extend([dist.join("Painted-2D").join(&folder), dist.join(&folder)]);
                    if name == "Liquid" {
                        paths.push(dist.join("Liquidation-Pending-Studio-Project"));
                    }
                }
                if !self.engine.resources.join("runtime").is_dir() {
                    if let Some(root) = repo {
                        if name == "Liquid" {
                            paths.push(root.join("proj"));
                        }
                        paths.push(root.join("dist").join(&folder));
                    }
                }
                let path = paths.into_iter().find(|p| p.join("game.json").is_file())?;
                let config = read(&path.join("game.json")).ok()?;
                Some(json!({"path":path,"name":config["title"],"example":name.to_lowercase(),"profile":config["artProfile"]}))
            })
            .collect()
    }
    pub fn run(
        &self,
        app: &AppHandle,
        win: &WebviewWindow,
        cmd: &str,
        payload: &Value,
    ) -> Result<Value> {
        let dialog = || FileDialog::new().set_parent(win);
        match cmd {
            "getDockLayout" | "getDockState" | "prepareDock" | "showDock" | "focusDock"
            | "closeDock" | "resetDockLayout" => {
                return app
                    .state::<crate::docks::Docks>()
                    .command(app, cmd, payload)
            }
            "getAppearance" => return self.appearance(win),
            "setAppearance" => {
                let mode = field(payload, "mode")?;
                ensure!(
                    matches!(mode, "light" | "dark" | "system"),
                    "Unknown appearance"
                );
                self.profile.save("appearance.json", &json!(mode))?;
                for (_, w) in app.webview_windows() {
                    w.set_theme(match mode {
                        "light" => Some(tauri::Theme::Light),
                        "dark" => Some(tauri::Theme::Dark),
                        _ => None,
                    })?;
                }
                let state = self.appearance(win)?;
                app.emit("studio-appearance", &state)?;
                return Ok(state);
            }
            "getControllerSettings" => return self.controllers(),
            "setControllerSettings" => {
                ensure!(
                    matches!(
                        payload["layout"].as_str(),
                        Some("auto" | "xbox" | "playstation" | "nintendo" | "generic")
                    ) && matches!(
                        payload["xboxStyle"].as_str(),
                        Some("colored" | "monochrome")
                    ),
                    "Invalid controller settings"
                );
                for key in ["player1", "player2"] {
                    let id = field(payload, key)?;
                    ensure!(
                        id == "auto"
                            || id == "keyboard"
                            || id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()),
                        "Invalid player assignment"
                    );
                }
                ensure!(
                    payload["player1"] == "auto" || payload["player1"] != payload["player2"],
                    "Assign each device to one player"
                );
                self.profile.save("controllers.json", payload)?;
                return Ok(payload.clone());
            }
            "controllerStatus" => return self.engine.controller_status(),
            "recoverBrowserStorage" => return self.profile.recover_browser(),
            "authorModels" => return Ok(crate::authoring::models()),
            "artGenerationProgress" => return Ok(crate::authoring::art_progress()),
            "generateArt" => {
                return crate::authoring::generate_art(app, &self.engine, &self.project, payload)
            }
            "cancelArt" | "cancelProposal" => {
                return Ok(json!(crate::authoring::cancel_for(cmd, payload)))
            }
            "starterUiFonts" => {
                return self
                    .engine
                    .service("starter-fonts", &self.engine.resources, None, &[])
            }
            "home" => {
                let catalog = self.catalog()?;
                let mut recent = self.profile.recent()?;
                let mut showcases = self.showcases();
                library::project_previews(
                    &mut recent,
                    &mut showcases,
                    &mut self.scopes.write().unwrap(),
                );
                return Ok(json!({"recent":recent,"showcases":showcases,
                    "starters":catalog.as_array().unwrap().iter().filter(|d|d["id"]!="empty-2d").collect::<Vec<_>>()}));
            }
            "openProject" => {
                let recent = self.profile.recent()?;
                let showcases = self.showcases();
                let requested = payload["path"].as_str();
                let known =
                    requested.filter(|s| recent.iter().chain(&showcases).any(|r| r["path"] == *s));
                let mut folder = known.map(PathBuf::from);
                if let (None, Some(name)) = (&folder, requested) {
                    if let Some(p) = self.project.lock().unwrap().as_ref() {
                        let catalog = library::scene_catalog(&p.root)?;
                        if let Some(rows) = catalog["catalog"]["scenes"].as_array() {
                            let base = Path::new(field(&catalog, "root")?);
                            for row in rows {
                                let rel = field(row, "project")?;
                                let path = if rel == "." {
                                    base.to_owned()
                                } else {
                                    inside(base, rel)?
                                };
                                if path == Path::new(name) {
                                    folder = Some(path);
                                    break;
                                }
                            }
                        }
                    }
                }
                let chosen = folder.or_else(|| dialog().set_title("Open 2D project").pick_folder());
                return match chosen {
                    Some(path) => self.open(app, &path),
                    None => Ok(Value::Null),
                };
            }
            "newProject" => {
                let Some(parent) = dialog()
                    .set_title("Choose a parent folder for your project")
                    .pick_folder()
                else {
                    return Ok(Value::Null);
                };
                let path = library::create(&self.engine, &self.catalog()?, &parent, payload)?;
                return self.open(app, &path);
            }
            "generateProposal" if payload["kind"] == "idea" => {
                return crate::authoring::idea(app, &self.engine, &self.catalog()?, payload)
            }
            "createIdea" => {
                let Some(parent) = dialog()
                    .set_title("Choose a parent folder for your project")
                    .pick_folder()
                else {
                    return Ok(Value::Null);
                };
                let path = crate::authoring::create_idea(
                    &self.engine,
                    &self.catalog()?,
                    payload,
                    &parent,
                )?;
                return self.open(app, &path);
            }
            "stopPlay" => {
                self.engine.stop();
                return Ok(json!(true));
            }
            "cancelExport" => return Ok(json!(self.engine.cancel_export())),
            _ => {}
        }
        let mut guard = self.project.lock().unwrap();
        let p = guard.as_mut().context("Open a project first")?;
        if let Some(path) = payload["projectPath"].as_str() {
            ensure!(Path::new(path) == p.root, "The active project changed.");
        }
        match cmd {
            "projectArtwork" => {
                p.refresh_assets()?;
                Ok(json!({"assets":p.snapshot["assets"],"assetURLs":p.snapshot["assetURLs"]}))
            }
            "readLevel" => p.snapshot["documents"]
                .get(field(payload, "level")?)
                .cloned()
                .context("Unknown room"),
            "saveLevel" => {
                crate::authoring::validate_motion(&self.engine, p, payload)?;
                p.save_room(payload)
            }
            "saveConfig" => {
                let edits = p.config_edits(&payload["config"])?;
                files::commit(
                    &p.root,
                    crate::authoring::validated(&self.engine, &p.root, edits)?,
                )?;
                crate::authoring::refreshed(p, payload)?;
                Ok(json!(true))
            }
            "renameAnimationClip" => crate::references::rename(&self.engine, p, payload),
            "deleteRoom" | "inspectRoomDeletion" => {
                crate::references::room(&self.engine, p, cmd, payload)
            }
            "deleteArtwork" | "inspectArtworkDeletion" => {
                crate::references::art(&self.engine, p, cmd, payload)
            }
            "play" => self
                .engine
                .start(app.clone(), p, payload, self.controllers()?),
            "validate" => self.engine.service("validate", &p.root, None, &[]),
            "ruleDebugState" | "controllerTrace" | "adventureTrace" => {
                Ok(self.engine.trace(cmd, payload))
            }
            "ruleDebugCommand" => self.engine.debug_command(payload),
            "exportProject" => {
                crate::catalog::refresh(&p.root)?;
                let catalog = library::scene_catalog(&p.root)?;
                let root = Path::new(field(&catalog, "root")?);
                let Some(dest) = dialog()
                    .set_title("Export to a new Windows game folder")
                    .set_file_name(format!("{} Windows", field(&p.snapshot, "name")?))
                    .save_file()
                else {
                    return Ok(Value::Null);
                };
                ensure!(!dest.exists(), "Choose a new folder for the exported game.");
                let parent =
                    dunce::canonicalize(dest.parent().context("Invalid export destination")?)?;
                ensure!(
                    !parent.starts_with(root),
                    "Export outside the source project."
                );
                let result = self.engine.export(app, root, &dest)?;
                *self.export.lock().unwrap() = Some((
                    p.root.clone(),
                    PathBuf::from(result.as_str().context("Missing game launcher")?),
                ));
                Ok(result)
            }
            "openExportFolder" => {
                let export = self.export.lock().unwrap();
                let (_, path) = export
                    .as_ref()
                    .filter(|(root, path)| root == &p.root && path.is_file())
                    .context("Export the game first")?;
                Command::new("explorer.exe")
                    .raw_arg(format!("/select,\"{}\"", path.display()))
                    .spawn()?;
                Ok(Value::Null)
            }
            "rulesWorkspace" | "inspectRules" => {
                let mut body = payload.clone();
                for key in ["rules", "scenarios", "rigs", "story"] {
                    if body[key].is_null() {
                        body[key] = p.snapshot[key].clone();
                    }
                }
                let mut documents = p.snapshot["documents"]
                    .as_object()
                    .context("Open a room project")?
                    .clone();
                if let Some(changes) = body["documents"].as_object() {
                    documents.extend(changes.clone());
                }
                body["documents"] = Value::Object(documents);
                let mut view = self
                    .engine
                    .service("rule-inspect", &p.root, Some(&body), &[])?;
                for key in ["rules", "scenarios"] {
                    view[key] = body[key].clone();
                }
                view["revision"] = p.snapshot["ruleRevision"].clone();
                Ok(view)
            }
            "sceneCatalog" if payload["method"].is_null() || payload["method"] == "open" => {
                let catalog = library::scene_catalog(&p.root)?;
                if payload["method"] == "open" {
                    let row = catalog["catalog"]["scenes"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .find(|r| r["id"] == payload["id"])
                        .context("Unknown scene")?;
                    let root = Path::new(field(&catalog, "root")?);
                    let rel = field(row, "project")?;
                    Ok(json!(if rel == "." {
                        root.to_owned()
                    } else {
                        inside(root, rel)?
                    }))
                } else {
                    Ok(catalog)
                }
            }
            "sceneCatalog" => {
                crate::catalog::change(&self.engine, &self.catalog()?, &p.root, payload)
            }
            "importAsset" | "importFrameSequence" | "importStorySound" | "importUiMusic" => {
                crate::assets::import(win, &self.engine, p, cmd, payload)
            }
            "runRuleScenarios"
            | "instantiateRuleTemplate"
            | "inspectAdventure"
            | "adventureScenarios"
            | "previewController"
            | "mechanicPreview"
            | "materialPreview"
            | "materialCamera" => {
                let task = match cmd {
                    "runRuleScenarios" => "rule-scenarios",
                    "instantiateRuleTemplate" => "rule-template",
                    "inspectAdventure" => "adventure-inspect",
                    "adventureScenarios" => "adventure-scenarios",
                    "previewController" => "animation-preview",
                    "mechanicPreview" => "mechanic-preview",
                    "materialPreview" => "material-preview",
                    _ => "material-camera",
                };
                let result = self.engine.service(task, &p.root, Some(payload), &[])?;
                if cmd == "inspectAdventure"
                    && payload["motion"].as_array().is_some_and(|a| !a.is_empty())
                {
                    self.engine.service(
                        "adventure-motion-inspect",
                        &p.root,
                        Some(&json!({"data":payload["data"],"edits":payload["motion"]})),
                        &[],
                    )?;
                }
                Ok(result)
            }
            "mechanicBindingCatalog" => self.engine.service(
                "mechanic-binding-catalog",
                &p.root,
                None,
                &[p.snapshot["config"]["starter"]
                    .as_str()
                    .unwrap_or("bellhop")],
            ),
            _ => crate::authoring::dispatch(app, &self.engine, p, &self.profile.root, cmd, payload),
        }
    }
}
