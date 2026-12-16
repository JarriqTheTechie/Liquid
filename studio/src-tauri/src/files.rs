use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine as Base64};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::os::windows::fs::MetadataExt;
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

pub fn inside(root: &Path, name: &str) -> Result<PathBuf> {
    let mut path = root.to_owned();
    for component in name.split('/') {
        ensure!(
            !component.is_empty()
                && component != "."
                && component != ".."
                && !component.contains(['\\', ':', '\0'])
                && !component.ends_with(['.', ' ']),
            "Invalid project path: {name}"
        );
        path.push(component);
        match fs::symlink_metadata(&path) {
            Ok(_) => ensure!(
                dunce::canonicalize(&path)?.starts_with(root),
                "Path leaves the project: {name}"
            ),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(path)
}

pub fn read(path: &Path) -> Result<Value> {
    let mut data: Value =
        serde_json::from_slice(&fs::read(path).with_context(|| path.display().to_string())?)
            .with_context(|| format!("Invalid JSON in {}", path.display()))?;
    normalize_numbers(&mut data);
    Ok(data)
}
// JavaScript serializes e.g. 8.0 as 8. Keep immutable baselines comparable across IPC.
pub(crate) fn normalize_numbers(data: &mut Value) {
    match data {
        Value::Number(n) if n.is_f64() => {
            if let Some(f) = n
                .as_f64()
                .filter(|f| f.fract() == 0.0 && f.abs() <= 9_007_199_254_740_991.0)
            {
                *data = Value::from(f as i64);
            }
        }
        Value::Array(a) => a.iter_mut().for_each(normalize_numbers),
        Value::Object(m) => m.values_mut().for_each(normalize_numbers),
        _ => {}
    }
}
pub fn optional(root: &Path, name: &str, fallback: Value) -> Result<Value> {
    let path = inside(root, name)?;
    if path.try_exists()? {
        read(&path)
    } else {
        Ok(fallback)
    }
}
pub fn write_bytes(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path.parent().context("Missing parent folder")?;
    fs::create_dir_all(parent)?;
    let mut tmp = NamedTempFile::new_in(parent)?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    Ok(())
}
pub fn write_json(path: &Path, value: &Value) -> Result<()> {
    let mut bytes = serde_json::to_vec_pretty(value)?;
    bytes.push(b'\n');
    write_bytes(path, &bytes)
}
pub fn is_link(entry: &fs::DirEntry) -> Result<bool> {
    Ok(fs::symlink_metadata(entry.path())?.file_attributes() & 0x400 != 0)
}
pub fn visit(root: &Path, dir: &Path, files: &mut Vec<String>) -> Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') || name == "__pycache__" {
            continue;
        }
        let kind = entry.file_type()?;
        let path = entry.path();
        if is_link(&entry)? {
            continue;
        }
        if kind.is_dir() {
            visit(root, &path, files)?;
        } else if kind.is_file() {
            files.push(
                path.strip_prefix(root)?
                    .to_string_lossy()
                    .replace('\\', "/"),
            );
        }
    }
    Ok(())
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Edit {
    pub name: String,
    pub before: Option<String>,
    pub after: Option<String>,
}
impl Edit {
    pub fn json(root: &Path, name: &str, previous: &Value, next: &Value) -> Result<Option<Self>> {
        if previous == next {
            return Ok(None);
        }
        ensure!(editable(name), "Unsupported edit to {name}");
        let path = inside(root, name)?;
        let before = if path.try_exists()? {
            Some(fs::read_to_string(path)?)
        } else {
            None
        };
        let mut disk = before
            .as_deref()
            .map(serde_json::from_str::<Value>)
            .transpose()?
            .unwrap_or_default();
        normalize_numbers(&mut disk);
        ensure!(
            disk == *previous,
            "{name} changed on disk. Reopen the project before saving."
        );
        let after = if next.is_null() {
            None
        } else {
            Some(serde_json::to_string_pretty(next)? + "\n")
        };
        Ok(Some(Self {
            name: name.to_owned(),
            before,
            after,
        }))
    }
}
fn editable(name: &str) -> bool {
    matches!(
        name,
        "game.json"
            | "campaign.json"
            | "rules.json"
            | "story.json"
            | "ui.json"
            | "project.toml"
            | "main.py"
            | "game.py"
            | "campaign.py"
            | "presentation.py"
            | ".studio/art-requests.json"
            | ".studio/art.json"
            | ".studio/story-presets.json"
            | ".studio/rule-tests.json"
    ) || binary_asset(name)
        || name.starts_with("fonts/") && name.ends_with(".font.json")
        || name.starts_with("emitters/") && name.ends_with(".emitter.json")
        || name.starts_with("materials/") && name.ends_with(".material.json")
        || (!name.starts_with('.') && (name.ends_with(".hlsl") || name.ends_with(".hlsli")))
        || ["levels/", "rigs/", "controllers/", "tilesets/", "scenes/"]
            .iter()
            .any(|prefix| name.starts_with(prefix) && name.ends_with(".json"))
}
fn binary_asset(name: &str) -> bool {
    if (name.starts_with("sound/") || name.starts_with("sounds/"))
        && name.to_lowercase().ends_with(".wav")
    {
        return true;
    }
    (name.to_lowercase().ends_with(".png") || name.to_lowercase().ends_with(".svg"))
        && (!name.split('/').any(|s| s.starts_with('.')) || name.starts_with(".studio/revisions/"))
}
pub fn binary_edit(
    root: &Path,
    name: &str,
    before: Option<&[u8]>,
    after: Option<&[u8]>,
) -> Result<Option<Edit>> {
    inside(root, name)?;
    ensure!(binary_asset(name), "Choose a project media destination");
    Ok((before != after).then(|| Edit {
        name: name.into(),
        before: before.map(|v| STANDARD.encode(v)),
        after: after.map(|v| STANDARD.encode(v)),
    }))
}
const JOURNAL: &str = ".studio/tauri-edits.json";
fn edit_lock(root: &Path) -> Result<fs::File> {
    let file = inside(root, ".studio/tauri-edits.lock")?;
    fs::create_dir_all(file.parent().unwrap())?;
    let handle = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(file)?;
    fs2::FileExt::try_lock_exclusive(&handle)
        .context("Another Studio window is saving this project.")?;
    Ok(handle)
}
fn apply(root: &Path, edit: &Edit, rollback: bool) -> Result<()> {
    ensure!(editable(&edit.name), "Invalid journal entry");
    let path = inside(root, &edit.name)?;
    let (old, new) = if rollback {
        (&edit.after, &edit.before)
    } else {
        (&edit.before, &edit.after)
    };
    let binary = binary_asset(&edit.name);
    let disk = if !path.try_exists()? {
        None
    } else if binary {
        Some(STANDARD.encode(fs::read(&path)?))
    } else {
        Some(fs::read_to_string(&path)?)
    };
    if disk == *new {
        return Ok(());
    }
    ensure!(disk == *old, "Conflicting edit in {}", edit.name);
    match new {
        Some(bytes) if binary => write_bytes(&path, &STANDARD.decode(bytes)?),
        Some(bytes) => write_bytes(&path, bytes.as_bytes()),
        None => Ok(fs::remove_file(&path)?),
    }
}
fn verify_edit(root: &Path, edit: &Edit, recovering: bool) -> Result<()> {
    ensure!(editable(&edit.name), "Invalid journal entry");
    let path = inside(root, &edit.name)?;
    let disk = if !path.try_exists()? {
        None
    } else if binary_asset(&edit.name) {
        Some(STANDARD.encode(fs::read(&path)?))
    } else {
        Some(fs::read_to_string(&path)?)
    };
    ensure!(
        disk == edit.before || recovering && disk == edit.after,
        "{} changed on disk. Reopen the project before editing.",
        edit.name
    );
    Ok(())
}
fn recover_previous(root: &Path) -> Result<()> {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, GetLastError, ERROR_INVALID_PARAMETER},
        System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    };
    let path = inside(root, ".studio/content-transaction.json")?;
    if !path.try_exists()? {
        return Ok(());
    }
    let is_dir = path.is_dir();
    let metadata = if is_dir {
        inside(root, ".studio/content-transaction.json/edits.json")?
    } else {
        path.clone()
    };
    let value = read(&metadata)?;
    if let Some(pid) = value["pid"]
        .as_u64()
        .and_then(|v| u32::try_from(v).ok())
        .filter(|pid| *pid != 0)
    {
        let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if !process.is_null() {
            unsafe { CloseHandle(process) };
            bail!("Another Studio process is editing this project.");
        }
        ensure!(
            unsafe { GetLastError() } == ERROR_INVALID_PARAMETER,
            "Cannot verify the previous editor has closed."
        );
    }
    let edits: Vec<Edit> = serde_json::from_value(value["changes"].clone())?;
    for edit in &edits {
        verify_edit(root, edit, true)?;
    }
    for edit in edits.iter().rev() {
        apply(root, edit, true)?;
    }
    if is_dir {
        let retired = path.with_file_name(format!("completed-edit-{}", uuid::Uuid::new_v4()));
        fs::rename(path, &retired)?;
        fs::remove_file(retired.join("edits.json"))?;
        fs::remove_dir(retired)?;
    } else {
        fs::remove_file(path)?;
    }
    Ok(())
}
pub fn recover(root: &Path) -> Result<()> {
    let journal = inside(root, JOURNAL)?;
    if !journal.try_exists()? && !inside(root, ".studio/content-transaction.json")?.try_exists()? {
        return Ok(());
    }
    let _lock = edit_lock(root)?;
    recover_previous(root)?;
    if !journal.try_exists()? {
        return Ok(());
    }
    let edits: Vec<Edit> = serde_json::from_slice(&fs::read(&journal)?)?;
    for edit in &edits {
        verify_edit(root, edit, true)?;
    }
    for edit in edits.iter().rev() {
        apply(root, edit, true)?;
    }
    fs::remove_file(journal)?;
    Ok(())
}
pub fn commit(root: &Path, edits: Vec<Edit>) -> Result<()> {
    if edits.is_empty() {
        return Ok(());
    }
    let _lock = edit_lock(root)?;
    let journal = inside(root, JOURNAL)?;
    let mut names = HashSet::new();
    for edit in &edits {
        ensure!(
            names.insert(edit.name.to_lowercase()),
            "Duplicate edit to {}",
            edit.name
        );
        verify_edit(root, edit, false)?;
    }
    fs::create_dir_all(journal.parent().unwrap())?;
    let mut tmp = NamedTempFile::new_in(journal.parent().unwrap())?;
    serde_json::to_writer(tmp.as_file_mut(), &edits)?;
    tmp.as_file().sync_all()?;
    tmp.persist_noclobber(&journal)
        .context("Another edit is pending")?;
    for (index, edit) in edits.iter().enumerate() {
        if let Err(err) = apply(root, edit, false) {
            for done in edits[..index].iter().rev() {
                apply(root, done, true)?;
            }
            fs::remove_file(journal)?;
            bail!(err);
        }
    }
    fs::remove_file(journal)?;
    Ok(())
}
