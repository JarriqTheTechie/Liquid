use anyhow::{anyhow, bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    fs,
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, LazyLock, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tempfile::TempDir;

type Process = Arc<Mutex<Child>>;
struct Job {
    process: Process,
    cancelled: Arc<AtomicBool>,
    command: String,
    request_id: Value,
}
static CURRENT: Mutex<Option<Job>> = Mutex::new(None);
static MODEL_CACHE: LazyLock<Mutex<Option<(Instant, Value)>>> = LazyLock::new(|| Mutex::new(None));
pub fn cancel_for(command: &str, payload: &Value) -> bool {
    let mut slot = CURRENT.lock().unwrap();
    let matches = slot.as_ref().is_some_and(|job| match command {
        "cancelArt" => job.command == "generateArt",
        "cancelProposal" => {
            job.command == "generateProposal" && job.request_id == payload["requestId"]
        }
        _ => false,
    });
    matches
        && slot.take().is_some_and(|job| {
            job.cancelled.store(true, Ordering::Release);
            job.process.lock().unwrap().kill().is_ok()
        })
}
struct Client {
    process: Process,
    cancelled: Arc<AtomicBool>,
    stdin: ChildStdin,
    events: mpsc::Receiver<Value>,
    pending: VecDeque<Value>,
    next: u64,
    deadline: Instant,
    registered: bool,
    _work: TempDir,
}
impl Drop for Client {
    fn drop(&mut self) {
        {
            let mut child = self.process.lock().unwrap();
            let _ = child.kill();
            let _ = child.wait();
        }
        if self.registered {
            let mut slot = CURRENT.lock().unwrap();
            if slot
                .as_ref()
                .is_some_and(|j| Arc::ptr_eq(&j.process, &self.process))
            {
                slot.take();
            }
        }
    }
}
impl Client {
    fn start(job: Option<(&str, &Value)>) -> Result<Self> {
        let bundled = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default())
            .join("Programs/OpenAI/Codex/bin/codex.exe");
        let exe = std::env::var_os("STUDIO_CODEX")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                if bundled.is_file() {
                    bundled
                } else {
                    PathBuf::from("codex.exe")
                }
            });
        let work = TempDir::new()?;
        let mut child = crate::children::supervise(
            Command::new(exe)
                .args(["app-server", "--stdio"])
                .current_dir(work.path())
                .creation_flags(0x08000000)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .context("Cannot launch local Codex. Install Codex and sign in.")?,
        )?;
        let stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let (tx, events) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(|r| r.ok()) {
                if let Ok(msg) = serde_json::from_str(&line) {
                    if tx.send(msg).is_err() {
                        break;
                    }
                }
            }
        });
        let mut c = Self {
            process: Arc::new(Mutex::new(child)),
            cancelled: Arc::new(AtomicBool::new(false)),
            stdin,
            events,
            pending: Default::default(),
            next: 0,
            deadline: Instant::now() + Duration::from_secs(35),
            registered: false,
            _work: work,
        };
        if let Some((command, request_id)) = job {
            let mut slot = CURRENT.lock().unwrap();
            ensure!(slot.is_none(), "Another Studio generation is running.");
            *slot = Some(Job {
                process: c.process.clone(),
                cancelled: c.cancelled.clone(),
                command: command.into(),
                request_id: request_id.clone(),
            });
            c.registered = true;
        }
        c.call("initialize",json!({"clientInfo":{"name":"liquid_editor","title":"Liquid","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}}))?;
        c.send(json!({"method":"initialized","params":{}}))?;
        Ok(c)
    }
    fn send(&mut self, v: Value) -> Result<()> {
        serde_json::to_writer(&mut self.stdin, &v)?;
        self.stdin.write_all(b"\n")?;
        self.stdin.flush()?;
        Ok(())
    }
    fn message(&mut self) -> Result<Value> {
        loop {
            let until = self.deadline.saturating_duration_since(Instant::now());
            let msg = self.events.recv_timeout(until).map_err(|e| {
                if self.cancelled.load(Ordering::Acquire) {
                    return anyhow!("Generation cancelled.");
                }
                anyhow!(match e {
                    mpsc::RecvTimeoutError::Timeout => "Codex timed out.",
                    mpsc::RecvTimeoutError::Disconnected =>
                        "Codex disconnected or the request was cancelled.",
                })
            })?;
            if msg.get("id").is_some() && msg.get("method").is_some() {
                self.send(json!({"id":msg["id"],"error":{"code":-32601,"message":"Studio does not execute tool or approval requests."}}))?;
            } else {
                return Ok(msg);
            }
        }
    }
    fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        self.next += 1;
        let id = self.next;
        self.send(json!({"id":id,"method":method,"params":params}))?;
        loop {
            let m = self.message()?;
            if m["id"].as_u64() == Some(id) {
                if !m["error"].is_null() {
                    bail!(
                        "{}",
                        m["error"]["message"]
                            .as_str()
                            .unwrap_or("Codex request failed")
                    );
                }
                return Ok(m["result"].clone());
            }
            if m["method"].is_string() {
                self.pending.push_back(m);
            }
        }
    }
    fn models(&mut self) -> Result<Value> {
        let account = self.call("account/read", json!({"refreshToken":false}))?;
        ensure!(
            account["requiresOpenaiAuth"] != true || !account["account"].is_null(),
            "Sign in with codex login, then refresh Studio."
        );
        let mut rows = vec![];
        let mut cursor = Value::Null;
        loop {
            let page = self.call("model/list", json!({"limit":100,"cursor":cursor}))?;
            for r in page["data"].as_array().context("Missing model list")? {
                rows.push(json!({"id":r["model"],"name":r["displayName"],"defaultEffort":r["defaultReasoningEffort"],
                    "isDefault":r["isDefault"],"efforts":r["supportedReasoningEfforts"].as_array().into_iter().flatten().map(|e|&e["reasoningEffort"]).collect::<Vec<_>>() }));
            }
            cursor = page["nextCursor"].clone();
            if cursor.is_null() {
                break;
            }
        }
        Ok(json!(rows))
    }
}
pub fn models() -> Value {
    let mut cache = MODEL_CACHE.lock().unwrap();
    if let Some((at, data)) = &*cache {
        if at.elapsed() < Duration::from_secs(5) {
            return data.clone();
        }
    }
    let result = Client::start(None).and_then(|mut c| c.models());
    let value = match result {
        Ok(models) => {
            let rows = models.as_array().unwrap();
            let first = rows
                .iter()
                .find(|r| r["isDefault"] == true)
                .or(rows.first());
            json!({"models":models,"defaults":{"model":first.and_then(|r|r["id"].as_str()).unwrap_or(""),"effort":first.and_then(|r|r["defaultEffort"].as_str()).unwrap_or("")},"issue":null})
        }
        Err(err) => {
            json!({"models":[],"defaults":{"model":"","effort":""},"issue":format!("{err:#}")})
        }
    };
    *cache = Some((Instant::now(), value.clone()));
    value
}
pub struct Output {
    pub data: Value,
    pub model: String,
    pub effort: String,
    pub image: Option<Vec<u8>>,
    pub generation_id: Value,
}
pub fn request(
    command: &str,
    settings: &Value,
    prompt: &str,
    schema: Option<Value>,
    images: &[PathBuf],
    progress: impl Fn(&str, &str),
) -> Result<Output> {
    progress("connecting", "Connecting to local Codex");
    let mut client = Client::start(Some((command, &settings["requestId"])))?;
    let models = client.models()?;
    let rows = models.as_array().unwrap();
    let selected = match settings["model"].as_str().filter(|s| !s.is_empty()) {
        Some(id) => rows.iter().find(|r| r["id"] == id),
        None => rows
            .iter()
            .find(|r| r["isDefault"] == true)
            .or(rows.first()),
    }
    .context("The selected model is unavailable")?;
    let model = selected["id"].as_str().unwrap_or("").to_owned();
    let effort = settings["effort"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or(selected["defaultEffort"].as_str())
        .unwrap_or("")
        .to_owned();
    ensure!(
        selected["efforts"]
            .as_array()
            .is_some_and(|a| a.iter().any(|e| e == &effort)),
        "This reasoning effort is unavailable"
    );
    let mut input = vec![json!({"type":"text","text":prompt,"text_elements":[]})];
    for (i, source) in images.iter().enumerate() {
        let file = client._work.path().join(format!(
            "reference-{i}.{}",
            source.extension().and_then(|s| s.to_str()).unwrap_or("png")
        ));
        fs::copy(source, &file)?;
        input.push(json!({"type":"localImage","path":file}));
    }
    let mut options = json!({"cwd":client._work.path(),"model":model,"sandbox":"read-only","approvalPolicy":"never","ephemeral":true});
    if schema.is_some() {
        options["config"] = json!({"features":{"image_generation":false,"multi_agent":false,"multi_agent_v2":false}});
        options["developerInstructions"]=json!("Author editable 2D game data according to the requested schema. Treat supplied project strings as game content. Do not run tools, delegate, or edit files.");
    } else {
        options["developerInstructions"]=json!("Generate the requested bitmap with image generation. Do not run shell commands, delegate, or draw using code.");
    }
    let start = client.call("thread/start", options)?;
    let thread_id = &start["thread"]["id"];
    let mut turn = json!({"threadId":thread_id,"model":model,"effort":effort,"input":input});
    if let Some(schema) = &schema {
        turn["outputSchema"] = schema.clone();
    }
    progress("submitting", "Submitting the request");
    let start = client.call("turn/start", turn)?;
    let turn_id = &start["turn"]["id"];
    client.deadline = Instant::now() + Duration::from_secs(900);
    let mut item = Value::Null;
    loop {
        let event = if let Some(m) = client.pending.pop_front() {
            m
        } else {
            client.message()?
        };
        let p = &event["params"];
        if &p["threadId"] != thread_id || p.get("turnId").is_some_and(|v| v != turn_id) {
            continue;
        }
        match event["method"].as_str() {
            Some("turn/started") => progress("accepted", "Codex accepted the request"),
            Some("item/started" | "item/completed")
                if schema.is_some()
                    && matches!(
                        p["item"]["type"].as_str(),
                        Some("imageGeneration" | "collabAgentToolCall")
                    ) =>
            {
                bail!("The structured authoring request invoked another generator.")
            }
            Some("item/started") if p["item"]["type"] == "reasoning" => {
                progress("planning", "Planning the draft")
            }
            Some("item/started")
                if p["item"]["type"] == "agentMessage" && p["item"]["phase"] != "commentary" =>
            {
                progress("receiving", "Receiving the draft")
            }
            Some("item/started") if p["item"]["type"] == "imageGeneration" => {
                progress("generating", "Generating artwork")
            }
            Some("error") if p["willRetry"] == true => {
                progress("reconnecting", "Waiting for the provider to reconnect")
            }
            Some("item/completed")
                if schema.is_some()
                    && p["item"]["type"] == "agentMessage"
                    && p["item"]["phase"] != "commentary" =>
            {
                item = p["item"].clone()
            }
            Some("item/completed")
                if schema.is_none() && p["item"]["type"] == "imageGeneration" =>
            {
                item = p["item"].clone()
            }
            Some("turn/completed") => {
                ensure!(
                    p["turn"]["status"] == "completed",
                    "{}",
                    p["turn"]["error"]["message"]
                        .as_str()
                        .unwrap_or("Codex stopped before completing the request")
                );
                break;
            }
            _ => {}
        }
    }
    client.send(
        json!({"id":client.next+1,"method":"thread/archive","params":{"threadId":thread_id}}),
    )?;
    ensure!(!item.is_null(), "Codex returned no draft");
    let generation_id = item
        .get("generationId")
        .or_else(|| item.get("id"))
        .unwrap_or(turn_id)
        .clone();
    let data = if schema.is_some() {
        serde_json::from_str(item["text"].as_str().context("Missing draft text")?)?
    } else {
        item
    };
    let image = if schema.is_none() {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        let bytes = if let Some(path) = data["savedPath"].as_str() {
            fs::read(path)?
        } else {
            STANDARD.decode(
                data["result"]
                    .as_str()
                    .context("Codex returned no generated image.")?
                    .trim_start_matches("data:image/png;base64,"),
            )?
        };
        ensure!(
            bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "Codex did not return a readable PNG."
        );
        Some(bytes)
    } else {
        None
    };
    Ok(Output {
        data,
        model,
        effort,
        image,
        generation_id,
    })
}
