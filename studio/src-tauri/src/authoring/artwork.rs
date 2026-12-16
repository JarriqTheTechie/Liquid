use super::*;
use base64::{engine::general_purpose::STANDARD, Engine as Base64};
use image::{DynamicImage, ImageFormat};
use std::{
    collections::HashSet,
    io::Cursor,
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Emitter;
const STATE: &str = ".studio/art.json";
const QUEUE: &str = ".studio/art-requests.json";
const DIRECTION: &str = ".studio/asset-generation/references";
const QUALITY: &str = "HIGH-RESOLUTION, HIGH-FIDELITY ASSETS ONLY.";
pub(super) fn policy(p: &Project) -> Result<&Value> {
    let value = &p.snapshot["config"]["assetGeneration"];
    if !value.is_null() {
        let (model, effort) = (field(value, "model")?, field(value, "effort")?);
        ensure!(
            !model.trim().is_empty() && !effort.trim().is_empty(),
            "The project generation model and effort are missing."
        );
        ensure!(
            p.snapshot["config"]["starter"] != "adventure"
                || model == "gpt-6.2-astra" && effort == "ultra",
            "This adventure requires gpt-6.2-astra with ultra reasoning."
        );
    }
    Ok(value)
}
static LAST: Mutex<Option<Value>> = Mutex::new(None);
static GENERATION: Mutex<()> = Mutex::new(());
static SERIAL: AtomicU64 = AtomicU64::new(0);
pub fn art_progress() -> Value {
    LAST.lock().unwrap().clone().unwrap_or(Value::Null)
}
fn now() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}
fn url(p: &Project, name: &str) -> String {
    crate::project::media_url(&p.token, name, 0)
}
fn target(p: &Project, name: &str) -> Result<PathBuf> {
    ensure!(
        !name
            .split('/')
            .any(|s| s.starts_with('.') || s.contains(['<', '>', '"', '|', '?', '*']))
            && matches!(
                name.rsplit('.').next().map(str::to_lowercase).as_deref(),
                Some("png" | "svg")
            ),
        "Choose a project artwork filename"
    );
    inside(&p.root, name)
}
fn version(s: &Value, id: &Value) -> Option<Value> {
    s["versions"]
        .as_array()?
        .iter()
        .find(|r| r["id"] == *id)
        .cloned()
}
fn with_url(p: &Project, mut v: Value) -> Value {
    if let Some(f) = v["file"].as_str() {
        v["url"] = json!(url(p, f));
    }
    if let Some(f) = v["sourceFile"].as_str() {
        v["sourceURL"] = json!(url(p, f));
    }
    if let Some(refs) = v["requestReferences"].as_array_mut() {
        for row in refs {
            *row = with_url(p, row.clone());
        }
    }
    v
}
fn state(p: &Project) -> Result<Value> {
    let styles: Value = serde_json::from_str(include_str!("styles.json"))?;
    let config = &p.snapshot["config"];
    let preset = if config["fighterRules"] == "grounded" && config["artProfile"] == "hand-painted" {
        3
    } else if config["starter"] == "adventure" && config["assetGeneration"].is_object() {
        5
    } else if config["artProfile"] == "vector" {
        4
    } else if config["artProfile"] == "hand-painted" {
        2
    } else if config["starter"] == "depot" {
        1
    } else {
        0
    };
    let saved = optional(&p.root, STATE, Value::Null)?;
    let mut s = saved.clone();
    if saved.is_null() {
        let initial = if preset == 3 {
            json!([styles[3], styles[2]])
        } else {
            json!([styles[preset]])
        };
        s = json!({"styles":initial,"versions":[],"active":{},"defaults":{"model":"","effort":"","styleId":styles[preset]["id"]}});
    } else if preset == 3
        && array(&s, "styles")?
            .iter()
            .all(|row| row["id"] != styles[3]["id"])
    {
        if s["styles"] == json!([styles[2]])
            && s["defaults"] == json!({"model":"","effort":"","styleId":styles[2]["id"]})
        {
            s["defaults"]["styleId"] = styles[3]["id"].clone();
        }
        s["styles"].as_array_mut().unwrap().push(styles[3].clone());
    }
    if saved != s {
        if let Err(error) = Edit::json(&p.root, STATE, &saved, &s)
            .and_then(|edit| files::commit(&p.root, edit.into_iter().collect()))
        {
            if saved.is_null() && inside(&p.root, STATE)?.is_file() {
                s = read(&inside(&p.root, STATE)?)?;
            } else {
                return Err(error);
            }
        }
    }
    if !array(&s, "styles")?
        .iter()
        .any(|v| v["id"] == "prompt-driven")
    {
        s["styles"].as_array_mut().unwrap().push(styles[3].clone());
    }
    Ok(s)
}
fn library(profile: &Path) -> Result<Value> {
    let mut data = optional(profile, "style-library/styles.json", json!([]))?;
    let a = data
        .as_array_mut()
        .context("Invalid personal style library")?;
    let builtins: Vec<Value> = serde_json::from_str(include_str!("styles.json"))?;
    for s in builtins {
        if !a.iter().any(|v| v["id"] == s["id"]) {
            a.push(s);
        }
    }
    Ok(data)
}
pub(super) fn gallery(p: &Project) -> Result<Vec<Value>> {
    let mut out = vec![];
    let dir = inside(&p.root, DIRECTION)?;
    if dir.is_dir() {
        for row in fs::read_dir(dir)? {
            let row = row?;
            if !row.file_type()?.is_file() {
                continue;
            }
            let name = row.file_name().to_string_lossy().into_owned();
            let Some(ext) = name.split('.').next_back() else {
                continue;
            };
            if !["jpg", "jpeg", "png", "webp"].contains(&ext.to_lowercase().as_str()) {
                continue;
            }
            let file = format!("{DIRECTION}/{name}");
            let path = inside(&p.root, &file)?;
            let (w, h) = image::image_dimensions(&path)?;
            out.push(with_url(
                p,
                json!({"name":name,"file":file,"id":digest(&fs::read(path)?),"width":w,"height":h}),
            ));
        }
        out.sort_by_key(|r| r["name"].as_str().unwrap_or("").to_owned());
    }
    Ok(out)
}
fn png(image: &DynamicImage) -> Result<Vec<u8>> {
    let mut out = Cursor::new(vec![]);
    image.write_to(&mut out, ImageFormat::Png)?;
    Ok(out.into_inner())
}
pub(super) fn dimensions(
    engine: &Engine,
    p: &Project,
    name: &str,
    bytes: &[u8],
) -> Result<(u32, u32, bool)> {
    if name.to_lowercase().ends_with(".svg") {
        let v = engine.service(
            "vector-inspect",
            &p.root,
            Some(&json!({"files":[{"name":name,"source":std::str::from_utf8(bytes)?}]})),
            &[],
        )?;
        return Ok((
            v[0]["width"].as_f64().context("Missing SVG width")? as u32,
            v[0]["height"].as_f64().context("Missing SVG height")? as u32,
            true,
        ));
    }
    let img = image::load_from_memory_with_format(bytes, ImageFormat::Png)?;
    Ok((img.width(), img.height(), img.color().has_alpha()))
}
fn record(
    engine: &Engine,
    p: &Project,
    s: &mut Value,
    mut meta: Value,
    bytes: &[u8],
) -> Result<Value> {
    let name = field(&meta, "target")?;
    target(p, name)?;
    let (w, h, alpha) = dimensions(engine, p, name, bytes)?;
    let id = uuid::Uuid::new_v4().to_string();
    let file = format!(
        ".studio/revisions/{id}.{}",
        name.split('.').next_back().unwrap().to_lowercase()
    );
    files::write_bytes(&inside(&p.root, &file)?, bytes)?;
    meta["id"] = json!(id);
    meta["file"] = json!(file);
    meta["created"] =
        json!(time::OffsetDateTime::now_utc()
            .format(&time::format_description::well_known::Rfc3339)?);
    meta["width"] = json!(w);
    meta["height"] = json!(h);
    meta["alpha"] = json!(alpha);
    s["versions"]
        .as_array_mut()
        .context("Invalid artwork revision history")?
        .push(meta.clone());
    Ok(with_url(p, meta))
}
fn adopt(
    engine: &Engine,
    p: &mut Project,
    s: &mut Value,
    row: &Value,
    name: &str,
    new_only: bool,
) -> Result<()> {
    let dest = target(p, name)?;
    let file = field(row, "file")?;
    ensure!(
        file.starts_with(".studio/revisions/")
            && Path::new(name).extension() == Path::new(file).extension(),
        "Artwork formats differ"
    );
    let bytes = fs::read(inside(&p.root, file)?)?;
    dimensions(engine, p, name, &bytes)?;
    let before = if dest.try_exists()? {
        Some(fs::read(&dest)?)
    } else {
        None
    };
    if let Some(current) = &before {
        ensure!(!new_only, "A graphic already uses that filename.");
        let matches = version(s, &s["active"][name])
            .and_then(|v| {
                v["file"]
                    .as_str()
                    .and_then(|n| inside(&p.root, n).ok())
                    .and_then(|path| fs::read(path).ok())
            })
            .is_some_and(|b| &b == current);
        if !matches {
            record(
                engine,
                p,
                s,
                json!({"target":name,"prompt":"Original project artwork","model":"","effort":"","styleId":"","parentId":null}),
                &current,
            )?;
        }
    }
    s["active"][name] = row["id"].clone();
    let mut edits = Vec::new();
    edits.extend(files::binary_edit(
        &p.root,
        name,
        before.as_deref(),
        Some(&bytes),
    )?);
    let stored = optional(&p.root, STATE, Value::Null)?;
    edits.extend(Edit::json(&p.root, STATE, &stored, s)?);
    files::commit(&p.root, edits)?;
    p.refresh_assets()?;
    Ok(())
}
fn queue(p: &mut Project, q: &Value, save: bool) -> Result<Value> {
    let source = text_file(&p.root, QUEUE)?;
    let hash = |s: &Option<String>| {
        json!(digest(
            s.as_deref()
                .map(|text| "file:".to_owned() + text)
                .unwrap_or_else(|| "missing:".into())
                .as_bytes()
        ))
    };
    if !save {
        return Ok(json!({"requests":optional(&p.root,QUEUE,json!([]))?,"revision":hash(&source)}));
    }
    ensure!(
        q["revision"] == hash(&source),
        "The artwork queue changed on disk. Reload the queue before saving."
    );
    let requests = array(q, "requests")?;
    ensure!(requests.len() <= 1024, "Choose up to 1024 artwork requests");
    let mut seen = HashSet::new();
    for r in requests {
        let dest = field(r, "target")?;
        target(p, dest)?;
        ensure!(
            seen.insert(dest.to_lowercase()),
            "Artwork destination already queued"
        );
        ensure!(
            field(r, "kind")?.len() <= 120
                && !field(r, "prompt")?.trim().is_empty()
                && field(r, "prompt")?.len() <= 4096
                && ["width", "height"]
                    .iter()
                    .all(|k| r[k].as_u64().is_some_and(|n| (1..=8192).contains(&n)))
                && r["transparent"].is_boolean(),
            "Invalid artwork request"
        );
    }
    let after = Some(serde_json::to_string_pretty(requests)? + "\n");
    files::commit(
        &p.root,
        source_edit(QUEUE, source, after.clone())
            .into_iter()
            .collect(),
    )?;
    p.snapshot["artRequests"] = q["requests"].clone();
    Ok(json!({"requests":requests,"revision":hash(&after)}))
}
pub fn command(
    engine: &Engine,
    p: &mut Project,
    profile: &Path,
    cmd: &str,
    q: &Value,
) -> Result<Value> {
    if cmd == "artQueue" || cmd == "saveArtQueue" {
        return queue(p, q, cmd == "saveArtQueue");
    }
    let mut s = state(p)?;
    let state_file = inside(&p.root, STATE)?;
    match cmd {
        "artCatalog" | "artState" => {
            s["library"] = library(profile)?;
            s["versions"] = json!(array(&s, "versions")?
                .iter()
                .map(|v| with_url(p, v.clone()))
                .collect::<Vec<_>>());
            let mut style_urls = json!({});
            for style in array(&s, "styles")? {
                for file in style["references"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                {
                    style_urls[file] = json!(url(p, file));
                }
            }
            s["styleReferenceURLs"] = style_urls;
            s["requestReferences"] = json!(s["requestReferences"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|r| with_url(p, r.clone()))
                .collect::<Vec<_>>());
            s["directionReferences"] = json!(gallery(p)?);
            if cmd == "artState" {
                let provider = models();
                s["models"] = provider["models"].clone();
                s["issue"] = provider["issue"].clone();
            } else {
                s["models"] = json!([]);
                s["issue"] = Value::Null;
            }
            if let Some(policy) = p.snapshot["config"]["assetGeneration"].as_object() {
                for k in ["model", "effort"] {
                    s["defaults"][k] = policy[k].clone();
                }
            }
            Ok(s)
        }
        "saveArtDefaults" => {
            let id = field(q, "styleId")?;
            ensure!(
                array(&s, "styles")?.iter().any(|r| r["id"] == id),
                "Unknown project style"
            );
            s["defaults"] = json!({"model":q["model"],"effort":q["effort"],"styleId":id});
            write_json(&state_file, &s)?;
            Ok(s["defaults"].clone())
        }
        "saveStyle" | "useStyle" => {
            let lib_file = inside(profile, "style-library/styles.json")?;
            let mut lib = library(profile)?;
            let mut selected = if cmd == "saveStyle" {
                let mut v = q["style"].clone();
                ensure!(
                    v.is_object() && !field(&v, "name")?.trim().is_empty(),
                    "Name your style"
                );
                if v["id"].as_str().is_none_or(str::is_empty) {
                    v["id"] = json!(uuid::Uuid::new_v4().to_string());
                }
                let mut refs = vec![];
                for n in v["references"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                {
                    let f = inside(&p.root, n)?;
                    let bytes = fs::read(f)?;
                    dimensions(engine, p, n, &bytes)?;
                    let file = format!(
                        "references/{}.{}",
                        digest(&bytes),
                        n.split('.').next_back().unwrap()
                    );
                    files::write_bytes(
                        &inside(profile, &format!("style-library/{file}"))?,
                        &bytes,
                    )?;
                    refs.push(file);
                }
                v["references"] = json!(refs);
                let a = lib.as_array_mut().unwrap();
                a.retain(|r| r["id"] != v["id"]);
                a.push(v.clone());
                write_json(&lib_file, &lib)?;
                v
            } else {
                lib.as_array()
                    .unwrap()
                    .iter()
                    .find(|r| r["id"] == q["id"])
                    .context("Unknown saved style")?
                    .clone()
            };
            let mut refs = vec![];
            for file in selected["references"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                let bytes = fs::read(inside(profile, &format!("style-library/{file}"))?)?;
                let dest = format!(
                    ".studio/style-refs/{}",
                    Path::new(file)
                        .file_name()
                        .context("Missing filename")?
                        .to_string_lossy()
                );
                files::write_bytes(&inside(&p.root, &dest)?, &bytes)?;
                refs.push(dest);
            }
            selected["references"] = json!(refs);
            let a = s["styles"]
                .as_array_mut()
                .context("Invalid style collection")?;
            a.retain(|r| r["id"] != selected["id"]);
            a.push(selected.clone());
            write_json(&state_file, &s)?;
            Ok(selected)
        }
        "readVector" | "saveVector" => {
            let name = field(q, "target")?;
            let path = target(p, name)?;
            ensure!(name.to_lowercase().ends_with(".svg"), "Choose an SVG file");
            let old = fs::read(&path)?;
            let hash = digest(&old);
            dimensions(engine, p, name, &old)?;
            if cmd == "readVector" {
                return Ok(json!({"source":std::str::from_utf8(&old)?,"revision":hash}));
            }
            ensure!(
                q["revision"] == hash,
                "The SVG changed on disk. Reload before saving."
            );
            let bytes = field(q, "source")?.as_bytes();
            if bytes != old {
                let parent = s["active"][name].clone();
                let row = record(
                    engine,
                    p,
                    &mut s,
                    json!({"target":name,"prompt":"Edited vector layers","parentId":parent}),
                    bytes,
                )?;
                adopt(engine, p, &mut s, &row, name, false)?;
            }
            Ok(p.snapshot.clone())
        }
        "reloadVector" => {
            p.refresh_assets()?;
            Ok(p.snapshot.clone())
        }
        "cropArt" => {
            let parent = version(&s, &q["versionId"]).unwrap_or_default();
            let file = parent["file"]
                .as_str()
                .or(q["asset"].as_str())
                .context("Choose artwork to crop")?;
            let name = q["target"]
                .as_str()
                .or(parent["target"].as_str())
                .unwrap_or(file);
            ensure!(
                file.to_lowercase().ends_with(".png") && name.to_lowercase().ends_with(".png"),
                "Choose PNG artwork for cropping"
            );
            let image = image::open(inside(&p.root, file)?)?;
            let n = |key: &str| -> Result<u32> {
                Ok(q["rect"][key]
                    .as_u64()
                    .context("Choose a whole-pixel crop rectangle")?
                    .try_into()?)
            };
            let (x, y, w, h) = (n("x")?, n("y")?, n("width")?, n("height")?);
            ensure!(
                w > 0
                    && h > 0
                    && x.checked_add(w).is_some_and(|r| r <= image.width())
                    && y.checked_add(h).is_some_and(|r| r <= image.height()),
                "Crop must be inside the image."
            );
            let mut meta = parent.clone();
            if !meta.is_object() {
                meta = json!({});
            }
            meta["parentId"] = parent["id"].clone();
            meta["target"] = json!(name);
            meta["prompt"] = json!(format!("Crop {w} × {h}"));
            let row = record(engine, p, &mut s, meta, &png(&image.crop_imm(x, y, w, h))?)?;
            write_json(&state_file, &s)?;
            Ok(row)
        }
        "adoptArt" | "restoreArt" => {
            let row = version(&s, &q["versionId"]).context("Unknown artwork revision")?;
            let dest = q["target"].as_str().unwrap_or(field(&row, "target")?);
            adopt(engine, p, &mut s, &row, dest, q["newAsset"] == true)?;
            Ok(p.snapshot.clone())
        }
        "addArtDirection" | "importArtReferences" => {
            let paths = rfd::FileDialog::new()
                .set_title("Choose reference images")
                .add_filter("Images", &["png", "jpg", "jpeg", "webp"])
                .pick_files()
                .unwrap_or_default();
            let mut incoming = vec![];
            ensure!(
                cmd == "addArtDirection" || paths.len() <= 6,
                "Choose up to six reference images per request."
            );
            let mut total = 0;
            for path in paths {
                use std::io::Read;
                let file = fs::File::open(&path)?;
                let length = file.metadata()?.len();
                total += length;
                ensure!(
                    (12..=12 * 1024 * 1024).contains(&length)
                        && (cmd == "addArtDirection" || total <= 32 * 1024 * 1024),
                    "Choose images up to 12 MB each and 32 MB in total."
                );
                let mut original = Vec::with_capacity(length as usize);
                file.take(length + 1).read_to_end(&mut original)?;
                ensure!(
                    original.len() as u64 == length,
                    "The reference changed during import."
                );
                let format = image::guess_format(&original)?;
                ensure!(
                    ImageFormat::from_path(&path)? == format,
                    "The reference contents do not match its file extension."
                );
                let (width, height) =
                    image::ImageReader::with_format(Cursor::new(&original), format)
                        .into_dimensions()?;
                ensure!(
                    width > 0
                        && height > 0
                        && width <= 8192
                        && height <= 8192
                        && width * height <= 12 * 1024 * 1024,
                    "References must fit within 8,192 pixels per side and 12 megapixels."
                );
                let source_hash = digest(&original);
                let img = image::load_from_memory_with_format(&original, format)?;
                let bytes = if cmd == "addArtDirection" && format == ImageFormat::Png {
                    original
                } else {
                    png(&img)?
                };
                ensure!(
                    bytes.len() <= 12 * 1024 * 1024,
                    "The decoded reference exceeds 12 MB."
                );
                let id = digest(&bytes);
                let stem = path.file_stem().unwrap_or_default().to_string_lossy();
                let file = if cmd == "addArtDirection" {
                    format!("{DIRECTION}/{stem}-{}.png", &id[..10])
                } else {
                    format!(".studio/request-refs/{id}.png")
                };
                let row = json!({"id":id,"sourceSha256":source_hash,"file":file,"name":path.file_name().unwrap_or_default().to_string_lossy(),"width":width,"height":height});
                incoming.push((row, bytes));
            }
            let mut rows = vec![];
            for (row, bytes) in incoming {
                files::write_bytes(&inside(&p.root, field(&row, "file")?)?, &bytes)?;
                rows.push(with_url(p, row));
            }
            if cmd == "addArtDirection" {
                return Ok(json!(gallery(p)?));
            }
            let mut refs = s["requestReferences"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            for row in &rows {
                if !refs.iter().any(|r| r["id"] == row["id"]) {
                    let mut r = row.clone();
                    r.as_object_mut().unwrap().remove("url");
                    refs.push(r);
                }
            }
            s["requestReferences"] = json!(refs);
            write_json(&state_file, &s)?;
            Ok(json!(rows))
        }
        "removeArtDirection" => {
            let row = gallery(p)?
                .into_iter()
                .find(|r| r["id"] == q["id"] && r["file"] == q["file"])
                .context("The art direction reference changed. Reload the gallery.")?;
            fs::remove_file(inside(&p.root, field(&row, "file")?)?)?;
            Ok(json!(gallery(p)?))
        }
        _ => bail!("Unknown artwork command"),
    }
}
pub fn generate_art(
    app: &AppHandle,
    engine: &Engine,
    projects: &Mutex<Option<Project>>,
    q: &Value,
) -> Result<Value> {
    let _generation = GENERATION
        .try_lock()
        .map_err(|_| anyhow::anyhow!("Artwork generation is already running."))?;
    let (snapshot, s) = {
        let active = projects.lock().unwrap();
        let p = active.as_ref().context("Open a project first")?;
        check_project(p, q)?;
        (p.clone(), state(p)?)
    };
    let p = &snapshot;
    let name = field(q, "target")?;
    target(p, name)?;
    let start = now();
    let event = |stage: &str, label: &str, status: &str, provider: Option<&Value>| {
        let mut msg = json!({"projectPath":p.root,"target":name,"startedAt":start as u64,"elapsedMs":now().saturating_sub(start) as u64,"status":status,"stage":stage,"label":label,"serial":SERIAL.fetch_add(1,Ordering::Relaxed)+1});
        if let Some(details) = provider {
            msg["provider"] = details.clone();
        }
        *LAST.lock().unwrap() = Some(msg.clone());
        let _ = app.emit("studio-art-progress", msg);
    };
    event("preparing", "Preparing asset request", "running", None);
    let run = || -> Result<Value> {
        let style_id = q["styleId"]
            .as_str()
            .or(s["defaults"]["styleId"].as_str())
            .unwrap_or("");
        let style = array(&s, "styles")?
            .iter()
            .find(|r| r["id"] == style_id)
            .context("Choose a project artwork style")?
            .clone();
        let mut settings = q.clone();
        let policy = policy(p)?;
        for key in ["model", "effort"] {
            settings[key] = policy
                .get(key)
                .or_else(|| q.get(key))
                .unwrap_or(&s["defaults"][key])
                .clone();
        }
        let mut refs = vec![];
        let mut pins = Vec::<String>::new();
        let mut hashes = std::collections::HashMap::<String, usize>::new();
        let mut add = |f: &str| -> Result<(String, usize)> {
            let valid = p.snapshot["assets"]
                .as_array()
                .is_some_and(|a| a.iter().any(|v| v == f))
                || [
                    ".studio/style-refs/",
                    ".studio/request-refs/",
                    ".studio/revisions/",
                    ".studio/asset-generation/references/",
                    ".studio/sources/",
                ]
                .iter()
                .any(|prefix| f.starts_with(prefix));
            ensure!(valid, "Choose a project artwork reference");
            let source = fs::read(inside(&p.root, f)?)?;
            let hash = digest(&source);
            let ext = Path::new(f)
                .extension()
                .and_then(|s| s.to_str())
                .context("Expected artwork file")?
                .to_lowercase();
            ensure!(
                matches!(&*ext, "png" | "svg" | "jpg" | "jpeg" | "webp"),
                "Choose an artwork reference"
            );
            let pin = if f.starts_with(".studio/revisions/")
                || f.starts_with(".studio/style-refs/")
                || f.starts_with(".studio/request-refs/")
            {
                f.to_owned()
            } else {
                format!(".studio/style-refs/{hash}.{ext}")
            };
            let saved = inside(&p.root, &pin)?;
            if !saved.exists() {
                files::write_bytes(&saved, &source)?;
            }
            if let Some(pos) = hashes.get(&hash) {
                return Ok((pin, *pos));
            }
            let image_path = if ext == "svg" {
                let path = inside(&p.root, &format!(".studio/reference-previews/{hash}.png"))?;
                if !path.exists() {
                    let row=&engine.service("vector-inspect",&p.root,Some(&json!({"files":[{"name":f,"source":std::str::from_utf8(&source)?,"raster":true}]})),&[])?[0];
                    let pixels = STANDARD.decode(field(row, "rgba")?)?;
                    let image = image::RgbaImage::from_raw(
                        row["width"].as_u64().context("Missing SVG width")? as u32,
                        row["height"].as_u64().context("Missing SVG height")? as u32,
                        pixels,
                    )
                    .context("Invalid SVG preview pixels")?;
                    files::write_bytes(&path, &png(&DynamicImage::ImageRgba8(image))?)?;
                }
                path
            } else {
                saved
            };
            refs.push(image_path);
            pins.push(pin.clone());
            hashes.insert(hash, refs.len());
            Ok((pin, refs.len()))
        };
        let mut directions = vec![];
        let mut labels = vec![];
        if policy.is_object() {
            let gallery = gallery(p)?;
            ensure!(
                !gallery.is_empty(),
                "Add an art direction reference before generating."
            );
            labels.push(QUALITY.to_owned());
            for mut row in gallery {
                let (pin, i) = add(field(&row, "file")?)?;
                labels.push(format!(
                    "Image {i} is a required project direction board: {}.",
                    field(&row, "name")?
                ));
                row.as_object_mut().unwrap().remove("url");
                row["file"] = json!(pin);
                directions.push(row);
            }
        }
        let parent = version(&s, &q["versionId"]).unwrap_or_default();
        ensure!(
            q["versionId"].is_null() || parent.is_object(),
            "The selected revision is missing."
        );
        let base = if let Some(f) = parent["file"].as_str().or(q["baseAsset"].as_str()) {
            let (pin, i) = add(f)?;
            labels.push(format!("Image {i} is the current artwork. Edit it."));
            Some(pin)
        } else {
            None
        };
        let mut project_refs = vec![];
        for file in q["references"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            let (pin, i) = add(file)?;
            labels.push(format!("Image {i} is a visual reference for this request."));
            project_refs.push(pin);
        }
        for file in style["references"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            let (_, i) = add(file)?;
            labels.push(format!("Image {i} is an example of the selected style."));
        }
        let mut imported = vec![];
        let mut imported_bytes = 0u64;
        ensure!(
            q["requestReferenceIds"]
                .as_array()
                .is_none_or(|r| r.len() <= 6),
            "Choose up to six imported references per request."
        );
        for id in q["requestReferenceIds"].as_array().into_iter().flatten() {
            let row = array(&s, "requestReferences")?
                .iter()
                .find(|r| r["id"] == *id)
                .context("Missing request reference")?;
            let file = field(row, "file")?;
            ensure!(
                file == format!(
                    ".studio/request-refs/{}.png",
                    id.as_str().context("Invalid reference ID")?
                ),
                "Choose an imported artwork reference."
            );
            imported_bytes += fs::metadata(inside(&p.root, file)?)?.len();
            let (_, i) = add(file)?;
            labels.push(format!(
                "Image {i} is an imported visual reference for this request."
            ));
            imported.push(row.clone());
        }
        ensure!(
            imported_bytes <= 32 * 1024 * 1024,
            "Choose reference images totaling 32 MB or less."
        );
        let vector = name.to_lowercase().ends_with(".svg");
        let schema=vector.then(||json!({"type":"object","required":["source"],"properties":{"source":{"type":"string"}},"additionalProperties":false}));
        let instructions = labels.join("\n");
        let provider =
            json!({"name":"Codex","model":settings["model"],"effort":settings["effort"]});
        let prompt=format!("Create the requested game artwork. Use logically named, editable groups for SVG. Game art profile {}. Style {}. Request {}\n{instructions}",p.snapshot["config"]["artProfile"],style,q);
        let mut out = provider::request(
            "generateArt",
            &settings,
            &prompt,
            schema,
            &refs,
            |stage, label| event(stage, label, "running", Some(&provider)),
        )?;
        event(
            "processing",
            if vector {
                "Validating SVG paths and paint with the engine"
            } else {
                "Checking and sizing the generated image"
            },
            "running",
            None,
        );
        let bytes = if vector {
            field(&out.data, "source")?.as_bytes().to_vec()
        } else {
            out.image
                .take()
                .context("Codex returned no generated image.")?
        };
        let (sw, sh, _) = dimensions(engine, p, name, &bytes)?;
        let ext = if vector { "svg" } else { "png" };
        let file = format!(".studio/sources/{}.{ext}", digest(&bytes));
        let resized = if !vector
            && (p.snapshot["config"]["artProfile"] == "pixel-art" || q["resizeOutput"] == true)
            && q["width"].is_number()
            && q["height"].is_number()
        {
            let w = q["width"].as_u64().unwrap_or(0);
            let h = q["height"].as_u64().unwrap_or(0);
            ensure!(
                (1..=8192).contains(&w) && (1..=8192).contains(&h),
                "Choose a canvas up to 8192 pixels"
            );
            let filter = if p.snapshot["config"]["artProfile"] == "pixel-art" {
                image::imageops::FilterType::Nearest
            } else {
                image::imageops::FilterType::Lanczos3
            };
            Some(png(
                &image::load_from_memory(&bytes)?.resize_exact(w as u32, h as u32, filter)
            )?)
        } else {
            None
        };
        event(
            "saving",
            "Saving the draft and its references",
            "running",
            None,
        );
        let active = projects.lock().unwrap();
        ensure!(
            active
                .as_ref()
                .is_some_and(|current| current.token == p.token),
            "The active project changed. Reopen the original artwork to generate a draft."
        );
        let before = read(&inside(&p.root, STATE)?)?;
        let mut latest = before.clone();
        files::write_bytes(&inside(&p.root, &file)?, &bytes)?;
        let row = record(
            engine,
            p,
            &mut latest,
            json!({"target":name,"prompt":q["prompt"],"parentId":parent["id"],"styleId":style_id.to_owned(),"styleSnapshot":style,"model":out.model,"effort":out.effort,"sourceFile":file,"sourceWidth":sw,"sourceHeight":sh,"generationMethod":if vector{"svg"}else{"image"},"generationId":out.generation_id,"revisedPrompt":out.data["revisedPrompt"],"request":q,"placement":q.get("placement").unwrap_or(&parent["placement"]),"directionReferences":directions,"references":pins,"styleReferences":style["references"],"projectReferences":project_refs,"baseReference":base,"requestReferences":imported,"quality":policy.is_object().then_some(QUALITY),"effectivePrompt":prompt}),
            resized.as_deref().unwrap_or(&bytes),
        )?;
        let edit = Edit::json(&p.root, STATE, &before, &latest)?;
        files::commit(&p.root, edit.into_iter().collect())?;
        Ok(row)
    };
    let result = run();
    match &result {
        Ok(_) => event("ready", "Draft ready", "ready", None),
        Err(e) if e.to_string() == "Generation cancelled." => {
            event("cancelled", "Generation cancelled.", "cancelled", None)
        }
        Err(e) => event("ended", &e.to_string(), "failed", None),
    };
    result
}
