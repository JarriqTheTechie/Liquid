use crate::{
    engine::Engine,
    files::{inside, read, write_json},
    project::{field, media_url},
};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use tempfile::Builder;
use uuid::Uuid;

const COVER_FILE: &str = "cover.png";
const COVER_LIMIT: u64 = 32 * 1024 * 1024;

fn cover_metadata(root: &Path) -> Result<fs::Metadata> {
    let meta = fs::symlink_metadata(inside(root, COVER_FILE)?)?;
    ensure!(
        meta.is_file()
            && meta.file_attributes() & 0x400 == 0
            && (1..=COVER_LIMIT).contains(&meta.len()),
        "Invalid project cover"
    );
    Ok(meta)
}

pub fn project_previews(
    recent: &mut [Value],
    showcases: &mut [Value],
    scopes: &mut HashMap<String, PathBuf>,
) {
    use sha2::{Digest, Sha256};
    let key = |row: &Value| {
        row["path"]
            .as_str()
            .unwrap_or("")
            .replace('\\', "/")
            .to_lowercase()
    };
    let examples: HashMap<_, _> = showcases
        .iter()
        .map(|r| (key(r), r["example"].clone()))
        .collect();
    scopes.retain(|token, _| !token.starts_with("cover-"));
    for row in recent.iter_mut().chain(showcases) {
        let id = key(row);
        if let Some(example) = examples.get(&id) {
            row["example"] = example.clone();
        }
        if let Some(fields) = row.as_object_mut() {
            fields.remove("coverURL");
        }
        let Some(root) = row["path"]
            .as_str()
            .and_then(|p| dunce::canonicalize(p).ok())
        else {
            continue;
        };
        let Ok(meta) = cover_metadata(&root) else {
            continue;
        };
        let token = format!("cover-{:x}", Sha256::digest(id.as_bytes()));
        let timestamp = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|t| t.as_nanos())
            .unwrap_or(0);
        row["coverURL"] = json!(media_url(
            &token,
            COVER_FILE,
            timestamp ^ u128::from(meta.len())
        ));
        scopes.insert(token, root);
    }
}

pub fn open_cover(root: &Path, name: &str) -> Result<fs::File> {
    use std::io::{BufReader, Seek};
    ensure!(name == COVER_FILE, "Invalid project cover path");
    cover_metadata(root)?;
    let mut file = fs::File::open(inside(root, COVER_FILE)?)?;
    let (width, height) =
        image::ImageReader::with_format(BufReader::new(&mut file), image::ImageFormat::Png)
            .into_dimensions()?;
    ensure!(
        u64::from(width) * u64::from(height) <= 40_000_000,
        "Project cover is too large"
    );
    file.rewind()?;
    Ok(file)
}

#[cfg(test)]
mod cover_tests {
    use super::*;

    #[test]
    fn browser_exposes_only_the_listed_cover() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dunce::canonicalize(dir.path())?;
        let art = image::RgbaImage::new(2, 3);
        art.save(root.join(COVER_FILE))?;
        art.save(root.join("character.png"))?;
        let mut recent = vec![json!({"path":root})];
        let mut showcases = vec![json!({"path":root,"example":"lumenwake"})];
        let mut scopes = HashMap::new();
        scopes.insert("open-project".to_owned(), root.clone());
        project_previews(&mut recent, &mut showcases, &mut scopes);
        assert_eq!(recent[0]["example"], "lumenwake");
        assert_eq!(recent[0]["coverURL"], showcases[0]["coverURL"]);
        assert_eq!(scopes.len(), 2);
        assert!(open_cover(&root, COVER_FILE).is_ok());
        assert!(open_cover(&root, "character.png").is_err());
        fs::write(root.join(COVER_FILE), b"invalid PNG")?;
        assert!(open_cover(&root, COVER_FILE).is_err());
        project_previews(&mut [], &mut [], &mut scopes);
        assert_eq!(scopes.len(), 1);
        assert_eq!(scopes["open-project"], root);
        Ok(())
    }
}

pub fn starters(engine: &Engine) -> Result<Value> {
    let mut catalog = engine.service("starters", &engine.resources, None, &["--include-empty"])?;
    for def in catalog.as_array_mut().context("Invalid starter catalog")? {
        let token = format!("starter-{}", field(def, "id")?);
        let root = dunce::canonicalize(engine.template(def)?)?;
        let mut files = Vec::new();
        crate::files::visit(&root, &root, &mut files)?;
        files.retain(|name| {
            matches!(
                crate::project::media_type(Path::new(name)),
                Some("image/png" | "image/svg+xml")
            )
        });
        files.sort();
        let mut urls = json!({});
        for name in &files {
            urls[name] = json!(media_url(&token, name, 0));
        }
        if def["tutorial"] == true {
            def["coverURL"] = urls
                .get("art/cover.png")
                .unwrap_or(&urls["art/backdrop.png"])
                .clone();
        }
        def["assets"] = json!(files);
        def["assetURLs"] = urls;
    }
    Ok(catalog)
}
pub fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        let ty = entry.file_type()?;
        if [".blank", ".git", ".venv", "__pycache__"]
            .iter()
            .any(|s| name == *s)
            || crate::files::is_link(&entry)?
        {
            continue;
        }
        let dest = to.join(name);
        if ty.is_dir() {
            copy_tree(&entry.path(), &dest)?;
        } else if ty.is_file() {
            fs::copy(entry.path(), dest)?;
        }
    }
    Ok(())
}
pub fn create(engine: &Engine, catalog: &Value, parent: &Path, req: &Value) -> Result<PathBuf> {
    let mode = req["mode"].as_str().unwrap_or("example");
    ensure!(
        matches!(mode, "example" | "blank" | "empty"),
        "Choose a project starting point"
    );
    let id = if mode == "empty" {
        "empty-2d"
    } else {
        req["preset"].as_str().unwrap_or("bellhop")
    };
    let def = catalog
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["id"] == id)
        .context("Unknown starter")?;
    let name = req["name"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(field(def, "defaultName")?);
    ensure!(
        !name.contains(['/', '\\', '<', '>', '|', '"', '?', '*'])
            && !name.chars().any(char::is_control),
        "Choose a valid project name"
    );
    let parent = dunce::canonicalize(parent)?;
    let target = inside(&parent, name)?;
    ensure!(!target.try_exists()?, "A folder already uses that name.");
    let stage = Builder::new().prefix(".studio-new-").tempdir_in(&parent)?;
    let variant = match req["fighterRules"].as_str() {
        Some(rule) => def["fighterRules"]
            .as_array()
            .and_then(|a| a.iter().find(|r| r["id"] == rule))
            .context("Unknown fighter rules")?
            .get("template")
            .and_then(Value::as_str),
        None => None,
    };
    let standard = engine.template(def)?;
    let source = if mode == "blank" {
        engine.blank_templates().join(variant.unwrap_or(id))
    } else if let Some(v) = variant {
        standard.parent().unwrap().join(v)
    } else {
        standard
    };
    ensure!(
        source.join("game.json").is_file(),
        "The {} starter is missing from {}",
        mode,
        source.display()
    );
    copy_tree(&source, stage.path())?;
    let config_path = stage.path().join("game.json");
    let mut config = read(&config_path)?;
    config["title"] = json!(name);
    let profile = req["artProfile"]
        .as_str()
        .or(def["defaultProfile"].as_str())
        .unwrap_or("pixel-art");
    ensure!(
        matches!(profile, "pixel-art" | "hand-painted" | "vector"),
        "Unknown art style"
    );
    config["artProfile"] = json!(profile);
    if mode == "empty" {
        let family = req["movementFamily"].as_str().unwrap_or("topdown");
        ensure!(
            matches!(family, "platformer" | "topdown"),
            "Choose a movement style"
        );
        config["movementFamily"] = json!(family);
        if family == "platformer" {
            let bellhop = catalog
                .as_array()
                .unwrap()
                .iter()
                .find(|d| d["id"] == "bellhop")
                .unwrap();
            let base = read(&engine.template(bellhop)?.join("game.json"))?;
            config["movementPresets"] =
                json!({"Default":base["movementPresets"][field(&base,"movementPreset")?]});
        }
        fs::create_dir_all(stage.path().join("art"))?;
    }
    if config["starter"] == "adventure" {
        config["saveId"] = json!(format!("adventure-{}", Uuid::new_v4()));
    }
    if def["tutorial"] == true {
        config["tutorialStarter"] = def["id"].clone();
    }
    if let Some(framing) = req.get("framing") {
        let h = framing["height"]
            .as_u64()
            .context("Invalid camera framing")?;
        ensure!((64..=4320).contains(&h), "Invalid camera framing");
        if config["starter"] == "adventure" {
            let path = stage.path().join("campaign.json");
            let mut campaign = read(&path)?;
            campaign["presentation"]["cameraHeight"] = json!(h);
            write_json(&path, &campaign)?;
        } else {
            config["settings"]["cameraViewHeight"] = json!(h);
            if matches!(
                config["starter"].as_str(),
                Some("sideview" | "sideview-action")
            ) {
                config["settings"]["cameraFollowEnabled"] = json!(1);
                if config["settings"]["cameraFollow"].is_null() {
                    config["settings"]["cameraFollow"] = json!(9);
                }
            }
        }
    }
    write_json(&config_path, &config)?;
    engine.service("validate", stage.path(), None, &[])?;
    fs::rename(stage.path(), &target)?;
    Ok(target)
}
pub fn scene_catalog(root: &Path) -> Result<Value> {
    let parent = root.parent();
    let catalog_root = if parent.and_then(Path::file_name) == Some("scene-projects".as_ref()) {
        parent
            .and_then(Path::parent)
            .filter(|d| d.join("scene-catalog.json").is_file())
            .unwrap_or(root)
    } else {
        root
    };
    let config = read(&inside(catalog_root, "game.json")?)?;
    let enabled = catalog_root.join("scene-catalog.json").is_file();
    let catalog = crate::files::optional(
        catalog_root,
        "scene-catalog.json",
        json!({"version":1,"start":"main","player":"player","scenes":[{"id":"main","name":config["title"],"project":".","starter":config["starter"],"portals":[]}]}),
    )?;
    let mut active = "main";
    let mut levels = json!({});
    for row in catalog["scenes"].as_array().context("Missing scenes")? {
        let id = field(row, "id")?;
        let relative = field(row, "project")?;
        let folder = if relative == "." {
            catalog_root.to_owned()
        } else {
            inside(catalog_root, relative)?
        };
        let config = read(&inside(&folder, "game.json")?)?;
        levels[id] = config["levels"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|l| l["id"].clone())
            .collect();
        if folder == root {
            active = id;
        }
    }
    Ok(
        json!({"root":catalog_root,"enabled":enabled,"catalog":catalog,"active":active,"levels":levels}),
    )
}
