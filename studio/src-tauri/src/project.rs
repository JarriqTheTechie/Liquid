use crate::files::{self, inside, optional, read, Edit};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use uuid::Uuid;

pub fn field<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key]
        .as_str()
        .with_context(|| format!("Expected a value for {key}"))
}
pub fn revision(value: &Value) -> String {
    format!("{:x}", Sha256::digest(value.to_string().as_bytes()))
}
pub fn media_type(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_lowercase().as_str() {
        "svg" => Some("image/svg+xml"),
        "png" => Some("image/png"),
        "wav" => Some("audio/wav"),
        _ => None,
    }
}
pub fn media_url(token: &str, name: &str, version: u128) -> String {
    let mut url = url::Url::parse("http://studio-asset.localhost").unwrap();
    url.path_segments_mut()
        .unwrap()
        .push(token)
        .extend(name.split('/'));
    url.set_query(Some(&format!("v={version}")));
    url.into()
}
#[derive(Clone)]
pub struct Project {
    pub root: PathBuf,
    pub token: String,
    pub snapshot: Value,
    stored_config: Value,
}
fn image_size(path: &Path) -> Result<(f64, f64)> {
    if !path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case("svg"))
    {
        let (w, h) = image::image_dimensions(path)?;
        return Ok((w.into(), h.into()));
    }
    let xml = fs::read_to_string(path)?;
    let mut reader = quick_xml::Reader::from_str(&xml);
    loop {
        use quick_xml::events::Event;
        match reader.read_event()? {
            Event::Start(root) | Event::Empty(root) if root.local_name().as_ref() == b"svg" => {
                let mut width = None;
                let mut height = None;
                let mut view = None;
                for attr in root.attributes() {
                    let attr = attr?;
                    let text = std::str::from_utf8(&attr.value)?;
                    match attr.key.as_ref() {
                        b"width" => width = text.trim_end_matches("px").parse::<f64>().ok(),
                        b"height" => height = text.trim_end_matches("px").parse::<f64>().ok(),
                        b"viewBox" => {
                            let coords: Vec<f64> = text
                                .split(|c: char| c.is_ascii_whitespace() || c == ',')
                                .filter(|s| !s.is_empty())
                                .map(str::parse)
                                .collect::<Result<_, _>>()?;
                            if coords.len() == 4 {
                                view = Some((coords[2], coords[3]));
                            }
                        }
                        _ => {}
                    }
                }
                return width
                    .zip(height)
                    .or(view)
                    .filter(|(w, h)| *w > 0.0 && *h > 0.0)
                    .context("SVG rig texture needs dimensions");
            }
            Event::Eof => anyhow::bail!("SVG rig texture is missing its root element"),
            _ => {}
        }
    }
}
fn normalize_rig(root: &Path, mut rig: Value) -> Result<Value> {
    if rig.is_null() {
        return Ok(rig);
    }
    for part in rig["parts"].as_array_mut().context("Invalid rig parts")? {
        if part["size"].is_null() {
            let (w, h) = if let (Some(w), Some(h)) = (
                part["region"]["width"].as_f64(),
                part["region"]["height"].as_f64(),
            ) {
                (w, h)
            } else {
                image_size(&inside(root, field(part, "texture")?)?)?
            };
            part["size"] = json!({"x":w,"y":h});
        }
        if part["pivot"].is_null() {
            part["pivot"] = json!({"x":0.5,"y":0.5});
        }
        if part["layer"].is_null() {
            part["layer"] = json!(0);
        }
    }
    for clip in rig["clips"]
        .as_object_mut()
        .context("Invalid rig clips")?
        .values_mut()
    {
        if clip["loop"].is_null() {
            clip["loop"] = json!(true);
        }
    }
    files::normalize_numbers(&mut rig);
    Ok(rig)
}
impl Project {
    pub fn open(root: &Path, catalog: &Value) -> Result<Self> {
        let root = dunce::canonicalize(root)?;
        files::recover(&root)?;
        let stored_config = read(&inside(&root, "game.json")?)?;
        let config = crate::compatibility::config(&root, &stored_config)?;
        let starter = config["starter"].as_str().unwrap_or("bellhop");
        let definition = catalog
            .as_array()
            .context("Invalid starter catalog")?
            .iter()
            .find(|d| d["id"] == starter)
            .context("Unknown game starter")?;
        let custom = crate::compatibility::migration(&root, &stored_config)?.is_none();
        let mut p = Self {
            root: root.clone(),
            token: Uuid::new_v4().to_string(),
            stored_config,
            snapshot: json!({
                "path":root,"name":config["title"],"config":config,"definition":definition,
                "rigs":{}, "controllers":{}, "sceneAssets":{}, "tileSets":{}, "uiFonts":[],
                "artRequests":optional(&root,".studio/art-requests.json",json!([]))?,
            }),
        };
        if custom {
            p.snapshot["compatibilityNotice"]=json!("This project uses custom gameplay scripts. Its original movement settings follow the active preset.");
        }
        p.scan_assets(true)?;
        if starter == "adventure" {
            let campaign = inside(&root, "campaign.json")?;
            let source = fs::read_to_string(&campaign)?;
            let mut data = read(&campaign)?;
            if let Some(bindings) = config.get("mechanicBindings") {
                data["projectInputs"] = bindings.clone();
            }
            let fingerprint = if let Some(bindings) = config.get("mechanicBindings") {
                revision(&json!([source, bindings]))
            } else {
                format!("{:x}", Sha256::digest(source.as_bytes()))
            };
            p.snapshot["adventure"] = json!({"revision":fingerprint,"data":data});
            p.snapshot["legacyPlayerAssets"] = json!({});
            for (key, file) in [
                ("rig", "rigs/banker.json"),
                ("controller", "controllers/banker.json"),
            ] {
                if inside(&root, file)?.is_file() {
                    p.snapshot["legacyPlayerAssets"][key] = json!(file);
                }
            }
        } else {
            let rooms = config["levels"].as_array().context("Missing room list")?;
            let mut documents = json!({});
            let mut names = HashSet::new();
            for room in rooms {
                let id = field(room, "id")?;
                let name = field(room, "path")?;
                ensure!(
                    name.starts_with("levels/")
                        && name.ends_with(".json")
                        && name.split('/').count() == 2
                        && names.insert(name.to_lowercase())
                        && documents.get(id).is_none(),
                    "Invalid or duplicate room {name}"
                );
                let mut doc = read(&inside(&root, name)?)?;
                ensure!(doc["id"] == id, "Room ID mismatch in {name}");
                if let Some(entities) = doc["world2d"]["entities"].as_array_mut() {
                    for entity in entities {
                        if let Some(file) = entity["tileset_source"].as_str() {
                            entity["tileset"] = p.snapshot["tileSets"]
                                .get(file)
                                .context("Missing TileSet")?
                                .clone();
                        }
                    }
                }
                documents[id] = doc;
            }
            let active = field(&config, "startLevel")?;
            p.snapshot["document"] = documents
                .get(active)
                .context("Missing starting room")?
                .clone();
            p.snapshot["activeLevel"] = json!(active);
            p.snapshot["documents"] = documents;
            p.snapshot["levels"] = rooms.iter().map(|r| r["id"].clone()).collect();
            p.snapshot["rules"] = if config["rules"] == "rules.json" {
                read(&inside(&root, "rules.json")?)?
            } else {
                json!({"version":1,"rules":[],"groups":[],"variables":[],"initial":{"doors":{}},"capabilities":[],"hooks":[],"persistence":"session"})
            };
            p.snapshot["scenarios"] = optional(&root, ".studio/rule-tests.json", json!([]))?;
            p.snapshot["gameUi"] = optional(&root, "ui.json", Value::Null)?;
            if matches!(starter, "sideview" | "sideview-action" | "platformfighter") {
                p.snapshot["story"] = optional(
                    &root,
                    "story.json",
                    json!({"version":1,"rooms":{},"conversations":{},"sequences":{}}),
                )?;
                p.snapshot["storyPresets"] =
                    optional(&root, ".studio/story-presets.json", json!([]))?;
            }
            p.update_revision();
        }
        Ok(p)
    }
    pub fn refresh_assets(&mut self) -> Result<()> {
        self.scan_assets(false)
    }
    fn scan_assets(&mut self, read_documents: bool) -> Result<()> {
        let mut files = Vec::new();
        files::visit(&self.root, &self.root, &mut files)?;
        files.sort();
        let mut urls = json!({});
        let mut assets = Vec::new();
        let mut sounds = Vec::new();
        let mut fonts = Vec::new();
        for name in &files {
            let path = inside(&self.root, name)?;
            if let Some(kind) = media_type(&path) {
                let version = fs::metadata(&path)?
                    .modified()?
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos();
                urls[name] = json!(media_url(&self.token, name, version));
                if kind == "audio/wav" {
                    sounds.push(name);
                } else {
                    assets.push(name);
                }
            } else if name.ends_with(".json") {
                if let Some((_, key)) = [
                    ("rigs/", "rigs"),
                    ("controllers/", "controllers"),
                    ("scenes/", "sceneAssets"),
                    ("tilesets/", "tileSets"),
                ]
                .iter()
                .find(|(dir, _)| name.starts_with(dir))
                {
                    if read_documents && (*key != "sceneAssets" || name.ends_with(".scene.json")) {
                        let value = read(&path)?;
                        self.snapshot[*key][name] = if *key == "rigs" {
                            normalize_rig(&self.root, value)?
                        } else {
                            value
                        };
                    }
                } else if name.starts_with("fonts/") && name.ends_with(".font.json") {
                    let mut font = read(&path)?;
                    let stem = name
                        .trim_start_matches("fonts/")
                        .trim_end_matches(".font.json");
                    if font["id"].is_null() {
                        font["id"] = json!(stem);
                    }
                    if font["name"].is_null() {
                        font["name"] = json!(stem);
                    }
                    font["file"] = json!(name);
                    fonts.push(font);
                }
            }
        }
        self.snapshot["assets"] = json!(assets);
        self.snapshot["assetURLs"] = urls;
        self.snapshot["storySounds"] = json!(sounds);
        self.snapshot["uiFonts"] = json!(fonts);
        Ok(())
    }
    fn update_revision(&mut self) {
        self.snapshot["ruleRevision"] = json!(revision(&json!([
            self.snapshot["config"],
            self.snapshot["documents"],
            self.snapshot["rules"],
            self.snapshot["scenarios"]
        ])));
    }
    pub fn config_edits(&self, next: &Value) -> Result<Vec<Edit>> {
        ensure!(
            read(&inside(&self.root, "game.json")?)? == self.stored_config,
            "game.json changed on disk. Reopen the project before saving."
        );
        let (stored, mut edits) =
            crate::compatibility::saved_config(&self.root, &self.stored_config, next)?;
        edits.extend(Edit::json(
            &self.root,
            "game.json",
            &self.stored_config,
            &stored,
        )?);
        Ok(edits)
    }
    pub fn rig_edit(&self, name: &str, before: &Value, after: &Value) -> Result<Option<Edit>> {
        ensure!(
            name.starts_with("rigs/") && name.ends_with(".json"),
            "Choose a JSON rig in rigs/"
        );
        let disk = optional(&self.root, name, Value::Null)?;
        ensure!(
            &normalize_rig(&self.root, disk.clone())? == before,
            "Rig changed on disk: {name}"
        );
        ensure!(
            after.is_null()
                || (after["version"] == 1
                    && after["bones"].is_array()
                    && after["parts"].is_array()
                    && after["clips"].is_object()),
            "Invalid layered rig"
        );
        Edit::json(&self.root, name, &disk, after)
    }
    pub fn save_room(&mut self, request: &Value) -> Result<Value> {
        let level = request["level"]
            .as_str()
            .or(self.snapshot["activeLevel"].as_str())
            .context("Choose a room")?
            .to_owned();
        let level = level.as_str();
        let doc = &request["document"];
        ensure!(
            doc.is_null() || doc["id"] == level && matches!(doc["version"].as_u64(), Some(14..=16)),
            "Invalid Studio room"
        );
        let config = request.get("config").unwrap_or(&self.snapshot["config"]);
        let config = crate::compatibility::config(&self.root, config)?;
        let rooms = config["levels"].as_array().context("Missing room list")?;
        ensure!(rooms.iter().any(|r| r["id"] == level), "Unknown room");
        let original = &self.snapshot;
        let mut edits = Vec::new();
        let mut documents = original["documents"].clone();
        let tile_changes = request["tileSetChanges"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|c| Ok((field(c, "name")?, &c["after"])))
            .collect::<Result<std::collections::HashMap<_, _>>>()?;
        for room in rooms {
            let id = field(room, "id")?;
            let name = field(room, "path")?;
            let active = id == level && !doc.is_null();
            if !active && tile_changes.is_empty() {
                continue;
            }
            let disk = optional(&self.root, name, Value::Null)?;
            let mut comparable = disk.clone();
            if let Some(entities) = comparable
                .pointer_mut("/world2d/entities")
                .and_then(Value::as_array_mut)
            {
                for node in entities {
                    if let Some(file) = node["tileset_source"].as_str() {
                        node["tileset"] = original["tileSets"][file].clone();
                    }
                }
            }
            let mut next = if active { doc.clone() } else { disk.clone() };
            let mut changed = active;
            if let Some(entities) = next
                .pointer_mut("/world2d/entities")
                .and_then(Value::as_array_mut)
            {
                for node in entities {
                    if let Some(set) = node["tileset_source"]
                        .as_str()
                        .and_then(|f| tile_changes.get(f))
                    {
                        ensure!(!set.is_null(), "The TileSet is still used in {id}");
                        node["tileset"] = (*set).clone();
                        changed = true;
                    }
                }
            }
            if changed {
                ensure!(
                    original["documents"][id] == comparable,
                    "Room {id} changed on disk. Reopen it before saving."
                );
                edits.extend(Edit::json(&self.root, name, &disk, &next)?);
                for node in next
                    .pointer_mut("/world2d/entities")
                    .and_then(Value::as_array_mut)
                    .into_iter()
                    .flatten()
                {
                    if let Some(file) = node["tileset_source"].as_str() {
                        node["tileset"] = tile_changes
                            .get(file)
                            .copied()
                            .unwrap_or(&original["tileSets"][file])
                            .clone();
                    }
                }
                documents[id] = next;
            }
        }
        edits.extend(self.config_edits(&config)?);
        crate::compatibility::controller_adapters(
            &self.root,
            field(&config, "starter")?,
            std::iter::once(doc),
            &mut edits,
        )?;
        for (key, folder) in [
            ("rigChanges", "rigs/"),
            ("tileSetChanges", "tilesets/"),
            ("controllerChanges", "controllers/"),
        ] {
            for change in request[key].as_array().into_iter().flatten() {
                let file = field(change, "name")?;
                ensure!(file.starts_with(folder), "Unexpected asset in {key}");
                edits.extend(if key == "rigChanges" {
                    self.rig_edit(file, &change["before"], &change["after"])?
                } else {
                    Edit::json(&self.root, file, &change["before"], &change["after"])?
                });
            }
        }
        for (key, file, before, after) in [
            ("uiChanges", "ui.json", "before", "after"),
            ("storyChanges", "story.json", "before", "after"),
            (
                "storyChanges",
                ".studio/story-presets.json",
                "beforePresets",
                "presets",
            ),
        ] {
            if let Some(change) = request.get(key) {
                if change[before] != change[after] {
                    let disk = optional(&self.root, file, Value::Null)?;
                    ensure!(
                        disk.is_null() || disk == change[before],
                        "{file} changed on disk"
                    );
                    edits.extend(Edit::json(&self.root, file, &disk, &change[after])?);
                }
            }
        }
        let stored_config = edits
            .iter()
            .find(|edit| edit.name == "game.json")
            .and_then(|edit| edit.after.as_deref())
            .map(serde_json::from_str::<Value>)
            .transpose()?
            .unwrap_or_else(|| self.stored_config.clone());
        files::commit(&self.root, edits)?;
        let previous_revision = self.snapshot["ruleRevision"].clone();
        self.stored_config = stored_config;
        self.snapshot["activeLevel"] = json!(level);
        self.snapshot["document"] = documents[level].clone();
        self.snapshot["documents"] = documents;
        self.snapshot["levels"] = rooms.iter().map(|r| r["id"].clone()).collect();
        self.snapshot["name"] = config["title"].clone();
        self.snapshot["config"] = config.clone();
        for (changes, key) in [
            ("rigChanges", "rigs"),
            ("tileSetChanges", "tileSets"),
            ("controllerChanges", "controllers"),
        ] {
            for change in request[changes].as_array().into_iter().flatten() {
                let name = field(change, "name")?;
                if change["after"].is_null() {
                    self.snapshot[key].as_object_mut().unwrap().remove(name);
                } else {
                    self.snapshot[key][name] = change["after"].clone();
                }
            }
        }
        if let Some(ui) = request.get("uiChanges") {
            self.snapshot["gameUi"] = ui["after"].clone();
        }
        if let Some(story) = request.get("storyChanges") {
            self.snapshot["story"] = story["after"].clone();
            self.snapshot["storyPresets"] = story["presets"].clone();
        }
        self.update_revision();
        Ok(
            json!({"previousRuleRevision":previous_revision,"ruleRevision":self.snapshot["ruleRevision"]}),
        )
    }
}
