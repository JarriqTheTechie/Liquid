use crate::{
    engine::Engine,
    files::{inside, read, write_bytes, write_json},
    library,
    project::field,
};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

fn directory(root: &Path, row: &Value) -> Result<PathBuf> {
    let name = field(row, "project")?;
    Ok(if name == "." {
        root.to_owned()
    } else {
        inside(root, name)?
    })
}
struct SharedSource<'a> {
    root: PathBuf,
    owner: &'a str,
    entry: &'a str,
    files: BTreeMap<String, Vec<u8>>,
    active: HashSet<String>,
}
impl SharedSource<'_> {
    fn collect(&mut self, name: &str) -> Result<String> {
        let ext = Path::new(name)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase();
        if !matches!(ext.as_str(), "json" | "svg" | "png" | "hlsli" | "hlsl") {
            return Ok(name.to_owned());
        }
        let path = inside(&self.root, name)?;
        if !path.is_file() {
            return Ok(name.to_owned());
        }
        let (group, tail) = name
            .split_once('/')
            .unwrap_or((if ext == "json" { "resources" } else { "art" }, name));
        let dest = format!("{group}/catalog-shared/{}/{tail}", self.owner);
        if self.files.contains_key(&dest) {
            return Ok(dest);
        }
        ensure!(
            self.active.insert(name.to_owned()),
            "Circular shared scene reference: {name}"
        );
        let bytes = if ext == "json" {
            let mut value = read(&path)?;
            let digests = value.get("sourceDigests").cloned();
            self.map(&mut value)?;
            if let Some(digests) = digests.filter(|_| value["format"] == "sprite-material-1") {
                let mut sources = json!({});
                let mut paths = json!({});
                for (file, hash) in digests
                    .as_object()
                    .context("Invalid shader source digests")?
                {
                    let mapped = self.collect(file)?;
                    sources[&mapped] = hash.clone();
                    paths[mapped] = json!(file);
                }
                value["sourceDigests"] = sources;
                value["catalogShaderPaths"] = paths;
            }
            if name == self.entry {
                value["catalogSource"] = json!({"owner":self.owner,"file":name});
            }
            let mut bytes = serde_json::to_vec_pretty(&value)?;
            bytes.push(b'\n');
            bytes
        } else {
            fs::read(path)?
        };
        self.active.remove(name);
        self.files.insert(dest.clone(), bytes);
        Ok(dest)
    }
    fn map(&mut self, v: &mut Value) -> Result<()> {
        match v {
            Value::String(s) => *s = self.collect(s)?,
            Value::Array(rows) => {
                for row in rows {
                    self.map(row)?;
                }
            }
            Value::Object(m) => {
                for value in m.values_mut() {
                    self.map(value)?;
                }
            }
            _ => {}
        }
        Ok(())
    }
}
fn sync(root: &Path, catalog: &mut Value) -> Result<()> {
    let scenes = catalog["scenes"]
        .as_array()
        .context("Missing catalog scenes")?
        .clone();
    let mut shared = catalog["shared"].as_array().cloned().unwrap_or_default();
    for row in &scenes {
        let folder = directory(root, row)?;
        let dir = inside(&folder, "emitters")?;
        if !dir.is_dir() {
            continue;
        }
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let file = format!("emitters/{}", entry.file_name().to_string_lossy());
            if entry.file_type()?.is_file() && file.ends_with(".emitter.json") {
                let record = json!({"owner":row["id"],"file":file});
                if !shared.contains(&record) {
                    shared.push(record);
                }
            }
        }
    }
    let mut copies = Vec::new();
    for entry in &shared {
        let owner = field(entry, "owner")?;
        let file = field(entry, "file")?;
        ensure!(
            file.starts_with("scenes/") && file.ends_with(".scene.json")
                || file.starts_with("emitters/") && file.ends_with(".emitter.json"),
            "Invalid shared resource"
        );
        let source = scenes
            .iter()
            .find(|s| s["id"] == owner)
            .context("Shared source owner missing")?;
        let mut collector = SharedSource {
            root: directory(root, source)?,
            owner,
            entry: file,
            files: Default::default(),
            active: Default::default(),
        };
        ensure!(
            inside(&collector.root, file)?.is_file(),
            "Missing shared source {file}"
        );
        collector.collect(file)?;
        for row in scenes.iter().filter(|r| r["id"] != owner) {
            let folder = directory(root, row)?;
            for (name, bytes) in &collector.files {
                let path = inside(&folder, name)?;
                if !path.try_exists()? || fs::read(&path)? != *bytes {
                    copies.push((path, bytes.clone()));
                }
            }
        }
    }
    for (path, bytes) in copies {
        write_bytes(&path, &bytes)?;
    }
    if !shared.is_empty() {
        catalog["shared"] = json!(shared);
    }
    Ok(())
}
pub fn refresh(folder: &Path) -> Result<()> {
    let view = library::scene_catalog(folder)?;
    if view["enabled"] == true {
        let root = Path::new(field(&view, "root")?);
        let mut catalog = view["catalog"].clone();
        sync(root, &mut catalog)?;
    }
    Ok(())
}
pub fn change(engine: &Engine, defs: &Value, folder: &Path, q: &Value) -> Result<Value> {
    let view = library::scene_catalog(folder)?;
    let mut catalog = view["catalog"].clone();
    let root = Path::new(field(&view, "root")?);
    let rows = catalog["scenes"].as_array().context("Missing scene list")?;
    let index = rows.iter().position(|r| r["id"] == q["id"]);
    match field(q, "method")? {
        "start" => {
            catalog["start"] = rows.get(index.context("Unknown scene")?).unwrap()["id"].clone();
        }
        "share" => {
            ensure!(
                q["id"] == view["active"],
                "Select the source scene to share"
            );
            let file = field(q, "file")?;
            ensure!(
                file.starts_with("scenes/")
                    && file.ends_with(".scene.json")
                    && !file.contains("/catalog-shared/"),
                "Choose a local scene source"
            );
            ensure!(
                read(&inside(folder, file)?)?["world2d"].is_object(),
                "Choose a reusable scene"
            );
            let mut entries = catalog["shared"].as_array().cloned().unwrap_or_default();
            let shared = json!({"owner":q["id"],"file":file});
            if !entries.contains(&shared) {
                entries.push(shared);
            }
            catalog["shared"] = json!(entries);
        }
        "portals" => {
            let i = index.context("Unknown scene")?;
            let levels = &view["levels"];
            for portal in q["portals"]
                .as_array()
                .context("Expected a list of portals")?
            {
                let dest = field(portal, "to")?;
                ensure!(
                    rows.iter().any(|r| r["id"] == dest),
                    "Unknown portal destination"
                );
                for key in ["x", "y", "arrivalX", "arrivalY"] {
                    ensure!(portal[key].is_number(), "Invalid portal coordinates");
                }
                let rect = portal["shape"] == "rectangle"
                    || portal.get("width").is_some()
                    || portal.get("height").is_some();
                for dim in if rect {
                    &["width", "height"][..]
                } else {
                    &["radius"]
                } {
                    ensure!(
                        portal[*dim].as_f64().is_some_and(|v| v > 0.),
                        "Portal dimensions must be positive"
                    );
                }
                for (key, scene) in [("level", field(q, "id")?), ("arrivalLevel", dest)] {
                    if let Some(level) = portal[key].as_str().filter(|s| !s.is_empty()) {
                        ensure!(
                            levels[scene]
                                .as_array()
                                .is_some_and(|r| r.contains(&json!(level))),
                            "Unknown portal room"
                        );
                    }
                }
            }
            catalog["scenes"][i]["portals"] = q["portals"].clone();
        }
        "add" => {
            let name = field(q, "name")?.trim();
            let id = name
                .split(|c: char| !c.is_ascii_alphanumeric())
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("-")
                .to_lowercase();
            ensure!(
                !id.is_empty() && rows.iter().all(|r| r["id"] != id),
                "Choose a distinct scene name"
            );
            let parent = inside(root, "scene-projects")?;
            fs::create_dir_all(&parent)?;
            let settings = json!({"name":id,"preset":q["starter"],"mode":if q["example"]==true{"example"}else{"blank"},"artProfile":q["profile"]});
            let staged = tempfile::tempdir_in(&parent)?;
            let created = library::create(engine, defs, staged.path(), &settings)?;
            let dest = inside(&parent, &id)?;
            ensure!(!dest.exists(), "Scene folder exists");
            fs::rename(created, &dest)?;
            catalog["scenes"].as_array_mut().unwrap().push(json!({"id":id,"name":name,"project":format!("scene-projects/{id}"),"starter":q["starter"],"portals":[]}));
            if let Err(e) = sync(root, &mut catalog)
                .and_then(|_| write_json(&inside(root, "scene-catalog.json")?, &catalog))
            {
                // The private staging directory owns the new scene until publication completes.
                fs::rename(&dest, staged.path().join("unpublished"))?;
                return Err(e);
            }
            return library::scene_catalog(folder);
        }
        _ => anyhow::bail!("Unknown catalog action"),
    }
    sync(root, &mut catalog)?;
    write_json(&inside(root, "scene-catalog.json")?, &catalog)?;
    library::scene_catalog(folder)
}
