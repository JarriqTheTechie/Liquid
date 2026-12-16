use crate::files::{inside, read, write_json};
use anyhow::{Context, Result};
use rusty_leveldb::{LdbIterator, Options, DB};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};
use tempfile::TempDir;

pub struct Profile {
    pub root: PathBuf,
    legacy: Option<PathBuf>,
}
impl Profile {
    pub fn new(app: &AppHandle) -> Result<Self> {
        let override_dir = std::env::var_os("LIQUID_PROFILE")
            .or_else(|| std::env::var_os("LIQUIDATION_STUDIO_PROFILE"));
        let legacy = std::env::var_os("LIQUID_LEGACY_PROFILE")
            .or_else(|| std::env::var_os("LIQUIDATION_STUDIO_LEGACY_PROFILE"))
            .map(PathBuf::from)
            .or_else(|| {
                if override_dir.is_none() {
                    std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join("Liquidation Studio"))
                } else {
                    None
                }
            });
        let default_dir = app.path().app_data_dir()?;
        let prior_tauri = default_dir.with_file_name("com.liquidation.studio");
        let root = override_dir.map(PathBuf::from).unwrap_or_else(|| {
            if !default_dir.join("WebView2").is_dir() && prior_tauri.join("WebView2").is_dir() {
                prior_tauri
            } else {
                default_dir
            }
        });
        fs::create_dir_all(&root)?;
        let root = dunce::canonicalize(root)?;
        if let Some(old) = legacy.as_deref().filter(|p| p.is_dir()) {
            for name in [
                "projects.json",
                "appearance.json",
                "controllers.json",
                "dock-layout.json",
                "style-library/styles.json",
            ] {
                let from = old.join(name);
                let dest = inside(&root, name)?;
                if !dest.exists() && from.is_file() {
                    if let Ok(value) = read(&from) {
                        write_json(&dest, &value)?;
                    }
                }
            }
            let references = old.join("style-library/references");
            if references.is_dir() {
                for row in fs::read_dir(references)? {
                    let row = row?;
                    if !row.file_type()?.is_file() {
                        continue;
                    }
                    let relative = format!(
                        "style-library/references/{}",
                        row.file_name().to_string_lossy()
                    );
                    let target = inside(&root, &relative)?;
                    if !target.try_exists()? {
                        crate::files::write_bytes(&target, &fs::read(row.path())?)?;
                    }
                }
            }
        }
        Ok(Self { root, legacy })
    }
    pub fn get(&self, name: &str, otherwise: Value) -> Result<Value> {
        crate::files::optional(&self.root, name, otherwise)
    }
    pub fn save(&self, name: &str, value: &Value) -> Result<()> {
        write_json(&inside(&self.root, name)?, value)
    }
    pub fn recent(&self) -> Result<Vec<Value>> {
        let entries = self.get("projects.json", json!([]))?;
        Ok(entries
            .as_array()
            .context("Invalid recent projects list")?
            .iter()
            .filter(|r| {
                r["path"]
                    .as_str()
                    .is_some_and(|s| Path::new(s).join("game.json").is_file())
            })
            .cloned()
            .collect())
    }
    pub fn recover_browser(&self) -> Result<Value> {
        let Some(old) = self.legacy.as_deref() else {
            return Ok(json!({}));
        };
        let mut recovered = json!({});
        snapshot_entries(&old.join("Local Storage/leveldb"), |key, value| {
            let Some(encoded) = key.strip_prefix(b"_file://\0") else {
                return;
            };
            if let Some(name) = chromium_string(encoded) {
                if ["liquidation-studio:", "studio-", "studio:", "studio."]
                    .iter()
                    .any(|s| name.starts_with(s))
                {
                    if let Some(text) = chromium_string(value) {
                        recovered[name] = json!(text);
                    }
                }
            }
        })?;
        // Session Storage maps belong to an origin identified by its namespace records.
        let mut maps = std::collections::HashSet::new();
        let mut vectors = Vec::new();
        snapshot_entries(&old.join("Session Storage"), |key, value| {
            let Ok(key) = std::str::from_utf8(key) else {
                return;
            };
            if key.starts_with("namespace-")
                && (key.ends_with("-file://") || key.ends_with("-file:///"))
            {
                if let Ok(id) = std::str::from_utf8(value) {
                    maps.insert(id.to_owned());
                }
            }
            if let Some((id, name)) = key.strip_prefix("map-").and_then(|key| key.split_once('-')) {
                if name.starts_with("studio-vector-draft:") {
                    if let Some(text) = wide_string(value) {
                        vectors.push((id.to_owned(), name.to_owned(), text));
                    }
                }
            }
        })?;
        for (id, name, text) in vectors {
            if maps.contains(&id)
                && serde_json::from_str::<Value>(&text)
                    .is_ok_and(|v| v["revision"].is_string() && v["source"].is_string())
            {
                recovered[name] = json!(text);
            }
        }
        Ok(recovered)
    }
}
fn snapshot_entries(dir: &Path, mut visit: impl FnMut(&[u8], &[u8])) -> Result<()> {
    if !dir.join("CURRENT").is_file() {
        return Ok(());
    }
    let copy = TempDir::new()?;
    // LevelDB recovery can rewrite files when opened. Only open a private snapshot.
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        if entry.file_type()?.is_file() && name != "LOCK" {
            fs::copy(entry.path(), copy.path().join(name))?;
        }
    }
    let mut db = DB::open(
        copy.path(),
        Options {
            create_if_missing: false,
            ..Default::default()
        },
    )?;
    let mut iter = db.new_iter()?;
    while let Some((key, value)) = iter.next() {
        visit(&key, &value);
    }
    Ok(())
}
fn wide_string(bytes: &[u8]) -> Option<String> {
    if bytes.len() % 2 != 0 {
        return None;
    }
    String::from_utf16(
        &bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect::<Vec<_>>(),
    )
    .ok()
}
fn chromium_string(bytes: &[u8]) -> Option<String> {
    match bytes.split_first()? {
        (1, latin) => Some(latin.iter().map(|c| char::from(*c)).collect()),
        (0, wide) => wide_string(wide),
        _ => None,
    }
}
