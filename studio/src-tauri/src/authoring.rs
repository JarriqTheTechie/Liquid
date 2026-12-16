mod artwork;
mod assets;
mod drafts;
mod material;
mod provider;
mod rule_objects;
#[cfg(test)]
mod tests;
use crate::{
    engine::Engine,
    files::{self, inside, optional, read, write_json, Edit},
    project::{field, revision, Project},
};
use anyhow::{bail, ensure, Context, Result};
pub use artwork::{art_progress, generate_art};
pub use drafts::{create_idea, idea};
pub use provider::{cancel_for, models};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::AppHandle;

pub(super) fn text_file(root: &Path, name: &str) -> Result<Option<String>> {
    let path = inside(root, name)?;
    Ok(if path.try_exists()? {
        Some(fs::read_to_string(path)?)
    } else {
        None
    })
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn array<'a>(v: &'a Value, key: &str) -> Result<&'a Vec<Value>> {
    v[key]
        .as_array()
        .with_context(|| format!("Expected a list of {key}"))
}
fn check_project(p: &Project, q: &Value) -> Result<()> {
    ensure!(
        q.get("projectPath")
            .is_none_or(|path| Some(path) == p.snapshot.get("path")),
        "The active project changed. Reopen this workspace."
    );
    Ok(())
}
fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}
fn source_edit(name: &str, old: Option<String>, new: Option<String>) -> Option<Edit> {
    (old != new).then(|| Edit {
        name: name.into(),
        before: old,
        after: new,
    })
}
fn clone_tree(src: &Path, dst: &Path) -> Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        if files::is_link(&entry)? {
            continue;
        }
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if matches!(
            &*name_str,
            ".git"
                | ".venv"
                | "node_modules"
                | "__pycache__"
                | "dist"
                | "build"
                | "tauri-edits.json"
                | "content-transaction.json"
        ) {
            continue;
        }
        let ft = entry.file_type()?;
        let target = dst.join(&name);
        if ft.is_dir() {
            clone_tree(&entry.path(), &target)?;
        } else if ft.is_file() {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}
pub(crate) fn validated(engine: &Engine, root: &Path, mut edits: Vec<Edit>) -> Result<Vec<Edit>> {
    let stage = tempfile::tempdir()?;
    let target = dunce::canonicalize(stage.path())?;
    clone_tree(root, &target)?;
    files::commit(&target, edits.clone())?;
    engine.service("validate", &target, None, &[])?;
    let manifest = "project.toml";
    edits.retain(|e| e.name != manifest);
    edits.extend(source_edit(
        manifest,
        text_file(root, manifest)?,
        text_file(&target, manifest)?,
    ));
    Ok(edits)
}
struct HistoryEntry {
    id: String,
    token: String,
    edits: Vec<Edit>,
    deletion: Option<Deletion>,
}
#[derive(Clone)]
struct Deletion {
    review: String,
    request: Value,
    undo_level: Value,
    redo_level: Value,
    redo: bool,
}
static HISTORY: Mutex<VecDeque<HistoryEntry>> = Mutex::new(VecDeque::new());
pub(crate) fn transact(p: &Project, edits: Vec<Edit>) -> Result<String> {
    record_transaction(p, edits, None)
}
pub(crate) fn transact_deletion(
    p: &Project,
    edits: Vec<Edit>,
    review: &str,
    q: &Value,
    redo_level: Value,
) -> Result<String> {
    record_transaction(
        p,
        edits,
        Some(Deletion {
            review: review.into(),
            request: q.clone(),
            undo_level: q["room"].clone(),
            redo_level,
            redo: false,
        }),
    )
}
fn record_transaction(p: &Project, edits: Vec<Edit>, deletion: Option<Deletion>) -> Result<String> {
    let inverse = edits
        .iter()
        .map(|e| Edit {
            name: e.name.clone(),
            before: e.after.clone(),
            after: e.before.clone(),
        })
        .collect();
    files::commit(&p.root, edits)?;
    let id = uuid::Uuid::new_v4().to_string();
    let mut history = HISTORY.lock().unwrap();
    if history.len() >= 100 {
        history.pop_front();
    }
    history.push_back(HistoryEntry {
        id: id.clone(),
        token: p.token.clone(),
        edits: inverse,
        deletion,
    });
    Ok(id)
}
fn undo(p: &Project, id: &str) -> Result<(String, Vec<String>)> {
    let (edits, deletion) = {
        let history = HISTORY.lock().unwrap();
        let row = history
            .iter()
            .find(|e| e.token == p.token && e.id == id)
            .context("This edit is no longer in the project history.")?;
        (row.edits.clone(), row.deletion.clone())
    };
    let names = edits.iter().map(|e| e.name.clone()).collect();
    let next = record_transaction(
        p,
        edits,
        deletion.map(|mut d| {
            d.redo = !d.redo;
            d
        }),
    )?;
    HISTORY.lock().unwrap().retain(|e| e.id != id);
    Ok((next, names))
}
fn undo_project(engine: &Engine, p: &mut Project, q: &Value) -> Result<Value> {
    let id = field(q, "id")?;
    let deletion = HISTORY
        .lock()
        .unwrap()
        .iter()
        .find(|e| e.token == p.token && e.id == id)
        .and_then(|e| e.deletion.clone());
    let mut location = q.clone();
    if let Some(entry) = deletion {
        if entry.redo {
            let (review, blockers) = if entry.review == "inspectRoomDeletion" {
                (
                    crate::references::room(engine, p, &entry.review, &entry.request)?,
                    "blockers",
                )
            } else {
                (
                    crate::references::art(engine, p, &entry.review, &entry.request)?["review"]
                        .clone(),
                    "uses",
                )
            };
            ensure!(array(&review,blockers)?.is_empty(),"A new project reference prevents repeating this deletion. Review the asset's references.");
        }
        let target = if entry.redo {
            entry.redo_level
        } else {
            entry.undo_level
        };
        if target.is_string() {
            location["level"] = target;
        }
    }
    let (next, _) = undo(p, id)?;
    Ok(json!({"project":refreshed(p,&location)?,"undoId":next}))
}
pub(crate) fn refreshed(p: &mut Project, q: &Value) -> Result<Value> {
    let mut current = Project::open(&p.root, &json!([p.snapshot["definition"]]))?;
    current.token = p.token.clone();
    current.refresh_assets()?;
    if let Some(level) = q["level"]
        .as_str()
        .filter(|id| current.snapshot["documents"].get(id).is_some())
    {
        current.snapshot["activeLevel"] = json!(level);
        current.snapshot["document"] = current.snapshot["documents"][level].clone();
    }
    *p = current;
    Ok(p.snapshot.clone())
}
fn add_json(
    root: &Path,
    edits: &mut Vec<Edit>,
    name: &str,
    before: &Value,
    after: &Value,
) -> Result<()> {
    edits.extend(Edit::json(root, name, before, after)?);
    Ok(())
}
fn project_edits(p: &Project, q: &Value, rules: bool) -> Result<Vec<Edit>> {
    let mut edits = Vec::new();
    let mut config = q.get("config").unwrap_or(&p.snapshot["config"]).clone();
    ensure!(
        config["starter"] == p.snapshot["config"]["starter"],
        "An edit cannot change the runtime starter."
    );
    let mut docs = p.snapshot["documents"].clone();
    if let Some(modified) = q["documents"].as_object() {
        for (k, v) in modified {
            docs[k] = v.clone();
        }
    }
    for row in array(&config, "levels")? {
        let id = field(row, "id")?;
        let name = field(row, "path")?;
        let doc = &docs[id];
        ensure!(
            name.starts_with("levels/")
                && name.split('/').count() == 2
                && name.ends_with(".json")
                && doc["id"] == id
                && matches!(doc["version"].as_u64(), Some(14..=16)),
            "Invalid edited room {name}"
        );
        if doc != &p.snapshot["documents"][id] {
            let disk = optional(&p.root, name, Value::Null)?;
            let mut baseline = disk.clone();
            for n in baseline
                .pointer_mut("/world2d/entities")
                .and_then(Value::as_array_mut)
                .into_iter()
                .flatten()
            {
                if let Some(ts) = n["tileset_source"].as_str() {
                    n["tileset"] = p.snapshot["tileSets"][ts].clone();
                }
            }
            ensure!(
                baseline == p.snapshot["documents"][id],
                "Room {id} changed on disk"
            );
            add_json(&p.root, &mut edits, name, &disk, doc)?;
        }
    }
    if rules {
        ensure!(
            q["rules"]["version"] == 1
                && q["rules"]["rules"].is_array()
                && q["scenarios"].is_array(),
            "Choose a version 1 rule sheet and a scenario list"
        );
        let old = optional(&p.root, "rules.json", Value::Null)?;
        ensure!(
            old.is_null()
                || (!p.snapshot["config"]["rules"].is_null() && p.snapshot["rules"] == old),
            "The rules changed on disk."
        );
        add_json(&p.root, &mut edits, "rules.json", &old, &q["rules"])?;
        if !array(q, "scenarios")?.is_empty()
            || inside(&p.root, ".studio/rule-tests.json")?.exists()
        {
            let old = optional(&p.root, ".studio/rule-tests.json", Value::Null)?;
            ensure!(
                old.is_null() || old == p.snapshot["scenarios"],
                "Scenarios changed on disk"
            );
            add_json(
                &p.root,
                &mut edits,
                ".studio/rule-tests.json",
                &old,
                &q["scenarios"],
            )?;
        }
        config["rules"] = json!("rules.json");
    }
    for (key, dir) in [
        ("rigChanges", "rigs/"),
        ("controllerChanges", "controllers/"),
        ("tileSetChanges", "tilesets/"),
    ] {
        for row in q[key].as_array().into_iter().flatten() {
            let name = field(row, "name")?;
            ensure!(
                name.starts_with(dir) && name.ends_with(".json"),
                "Invalid resource {name}"
            );
            if key == "rigChanges" {
                edits.extend(p.rig_edit(name, &row["before"], &row["after"])?);
            } else {
                add_json(&p.root, &mut edits, name, &row["before"], &row["after"])?;
            }
        }
    }
    for (key, name, old, new) in [
        ("storyChanges", "story.json", "before", "after"),
        (
            "storyChanges",
            ".studio/story-presets.json",
            "beforePresets",
            "presets",
        ),
        ("uiChanges", "ui.json", "before", "after"),
    ] {
        if let Some(row) = q.get(key).filter(|r| r[old] != r[new]) {
            let disk = optional(&p.root, name, Value::Null)?;
            ensure!(disk.is_null() || disk == row[old], "{name} changed on disk");
            add_json(&p.root, &mut edits, name, &disk, &row[new])?;
        }
    }
    if let Some(requests) = q["artRequests"].as_array().filter(|r| !r.is_empty()) {
        let path = ".studio/art-requests.json";
        let existed = optional(&p.root, path, Value::Null)?;
        let mut merged = existed.as_array().cloned().unwrap_or_default();
        for request in requests {
            let name = field(request, "target")?;
            if let Some(index) = merged.iter().position(|r| {
                r["target"]
                    .as_str()
                    .is_some_and(|s| s.eq_ignore_ascii_case(name))
            }) {
                merged[index] = request.clone();
            } else {
                merged.push(request.clone());
            }
        }
        add_json(&p.root, &mut edits, path, &existed, &json!(merged))?;
    }
    for (name, source) in q["sceneryArtwork"].as_object().into_iter().flatten() {
        ensure!(
            name.strip_prefix("art/scenery/")
                .and_then(|s| s.strip_suffix(".svg"))
                .is_some_and(safe_name),
            "Use a project scenery filename."
        );
        let svg = source.as_str().context("Expected editable scenery SVG")?;
        edits.extend(files::binary_edit(
            &p.root,
            name,
            None,
            Some(svg.as_bytes()),
        )?);
    }
    edits.extend(p.config_edits(&config)?);
    crate::compatibility::controller_adapters(
        &p.root,
        field(&config, "starter")?,
        docs.as_object().context("Missing room documents")?.values(),
        &mut edits,
    )?;
    Ok(edits)
}
pub fn validate_motion(engine: &Engine, p: &Project, q: &Value) -> Result<()> {
    let mut graphs = p.snapshot["controllers"].clone();
    let mut rigs = p.snapshot["rigs"].clone();
    let mut removed = Vec::new();
    let mut changed = std::collections::HashSet::new();
    for (key, values, folder) in [
        ("rigChanges", &mut rigs, "rigs/"),
        ("controllerChanges", &mut graphs, "controllers/"),
    ] {
        for entry in q[key].as_array().into_iter().flatten() {
            let name = field(entry, "name")?;
            ensure!(
                name.starts_with(folder) && name.ends_with(".json"),
                "Choose a project animation asset"
            );
            if entry["after"].is_null() {
                values
                    .as_object_mut()
                    .context("Invalid asset list")?
                    .remove(name);
                removed.push(name);
            } else {
                values[name] = entry["after"].clone();
            }
            changed.insert(name);
        }
    }
    if !removed.is_empty() {
        engine.service(
            "animation-delete-check",
            &p.root,
            Some(&json!({"removed":removed})),
            &[],
        )?;
    }
    let mut items = Vec::new();
    let mut used = std::collections::HashSet::new();
    let config = q.get("config").unwrap_or(&p.snapshot["config"]);
    for room in array(config, "levels")? {
        let id = field(room, "id")?;
        let baseline = &p.snapshot["documents"][id];
        let doc = q["documents"]
            .get(id)
            .or_else(|| q.get("document").filter(|d| d["id"] == id))
            .unwrap_or(baseline);
        for (index, actor) in doc["world2d"]["entities"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
        {
            let rig = actor["rig"].as_str().unwrap_or("");
            ensure!(
                actor["kind"] != "rig" || !removed.iter().any(|n| n.eq_ignore_ascii_case(rig)),
                "Rig is in use by {id}"
            );
            let Some(name) = actor["animation_controller"].as_str() else {
                continue;
            };
            ensure!(
                matches!(actor["kind"].as_str(), Some("sprite" | "rig")),
                "Choose a sprite or rig to bind an animation controller"
            );
            used.insert(name.to_owned());
            let prev = &baseline["world2d"]["entities"][index];
            if !changed.contains(name)
                && !changed.contains(rig)
                && ["kind", "animation_controller", "clips", "rig"]
                    .iter()
                    .all(|key| prev[*key] == actor[*key])
            {
                continue;
            }
            let graph = graphs
                .get(name)
                .cloned()
                .map(Ok)
                .unwrap_or_else(|| read(&inside(&p.root, name)?))?;
            ensure!(
                !removed.contains(&name),
                "A deleted controller is still in use in {id}"
            );
            let clips = if actor["kind"] == "rig" {
                &rigs[rig]["clips"]
            } else {
                &actor["clips"]
            };
            items.push(json!({"name":format!("{id}/{}",actor["name"].as_str().unwrap_or("actor")),"graph":graph,"clips":clips.as_object().into_iter().flat_map(|map|map.keys()).collect::<Vec<_>>() }));
        }
    }
    for row in q["controllerChanges"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| !r["after"].is_null())
    {
        let name = field(row, "name")?;
        if !used.contains(name) {
            items.push(json!({"name":name,"graph":row["after"],"clips":row["after"]["states"].as_object().into_iter().flat_map(|o|o.values()).collect::<Vec<_>>() }));
        }
    }
    if !items.is_empty() {
        engine.service(
            "animation-validate",
            &p.root,
            Some(&json!({"items":items})),
            &[],
        )?;
    }
    Ok(())
}
fn adventure(engine: &Engine, p: &mut Project, q: &Value) -> Result<Value> {
    let current = &p.snapshot["adventure"];
    ensure!(
        q["revision"] == current["revision"],
        "The campaign changed. Reopen before saving."
    );
    engine.service("adventure-inspect", &p.root, Some(q), &[])?;
    let mut edits = Vec::new();
    let mut data = q["data"].clone();
    let map = data.as_object_mut().context("Expected campaign data")?;
    let mut config = p.snapshot["config"].clone();
    if let Some(bindings) = map.remove("projectInputs") {
        config["mechanicBindings"] = bindings;
    } else {
        config.as_object_mut().unwrap().remove("mechanicBindings");
    }
    let mut before = current["data"].clone();
    before
        .as_object_mut()
        .context("Expected campaign baseline")?
        .remove("projectInputs");
    add_json(&p.root, &mut edits, "campaign.json", &before, &data)?;
    edits.extend(p.config_edits(&config)?);
    if let Some(motion) = q["motion"].as_array().filter(|m| !m.is_empty()) {
        engine.service(
            "adventure-motion-inspect",
            &p.root,
            Some(&json!({"data":q["data"],"edits":motion})),
            &[],
        )?;
        for row in motion {
            let name = field(row, "name")?;
            ensure!(
                (name.starts_with("rigs/") || name.starts_with("controllers/"))
                    && name.ends_with(".json"),
                "Invalid actor file"
            );
            if name.starts_with("rigs/") {
                edits.extend(p.rig_edit(name, &row["before"], &row["after"])?);
            } else {
                add_json(&p.root, &mut edits, name, &row["before"], &row["after"])?;
            }
        }
    }
    files::commit(&p.root, edits)?;
    refreshed(p, q)?;
    Ok(p.snapshot["adventure"].clone())
}
fn save_rules(engine: &Engine, p: &mut Project, q: &Value) -> Result<Value> {
    let current = Project::open(&p.root, &json!([p.snapshot["definition"]]))?;
    ensure!(
        q["revision"] == current.snapshot["ruleRevision"]
            && q["revision"] == p.snapshot["ruleRevision"],
        "Rules changed on disk. Reopen before saving."
    );
    validate_motion(engine, p, q)?;
    let mut inspection = q.clone();
    if let Some(changed) = q["documents"].as_object() {
        let mut documents = p.snapshot["documents"].clone();
        for (id, doc) in changed {
            documents[id] = doc.clone();
        }
        inspection["documents"] = documents;
    }
    if let Some(story) = q["storyChanges"].get("after") {
        inspection["story"] = story.clone();
    }
    let result = engine.service("rule-inspect", &p.root, Some(&inspection), &[])?;
    let edits = project_edits(p, q, true)?;
    let undo_id = transact(p, edits)?;
    let snapshot = refreshed(p, q)?;
    Ok(
        json!({"project":snapshot,"revision":snapshot["ruleRevision"],"undoId":undo_id,"problems":result["problems"]}),
    )
}
pub fn dispatch(
    app: &AppHandle,
    engine: &Engine,
    p: &mut Project,
    profile: &Path,
    cmd: &str,
    q: &Value,
) -> Result<Value> {
    check_project(p, q)?;
    match cmd {
        "retargetRuleObject" => rule_objects::retarget(engine, p, q),
        "inspectProjectDraft" => {
            let mut input = q.clone();
            if let Some(rule) = q["ruleDraft"].as_object() {
                for (k, v) in rule {
                    input[k] = v.clone();
                }
            }
            validate_motion(engine, p, &input)?;
            validated(
                engine,
                &p.root,
                project_edits(p, &input, input["rules"].is_object())?,
            )?;
            Ok(json!({"valid":true}))
        }
        "saveRules" => save_rules(engine, p, q),
        "undoProposal" => undo_project(engine, p, q),
        "saveAdventure" => adventure(engine, p, q),
        "saveSceneAsset" | "saveEmitter" | "emitterLibrary" => {
            if cmd != "emitterLibrary" {
                let file = field(q, "file")?;
                let scene = cmd == "saveSceneAsset";
                let (dir, suffix) = if scene {
                    ("scenes/", ".scene.json")
                } else {
                    ("emitters/", ".emitter.json")
                };
                ensure!(
                    file.strip_prefix(dir)
                        .and_then(|f| f.strip_suffix(suffix))
                        .is_some_and(safe_name),
                    "Choose a valid project resource name"
                );
                engine.service(
                    if scene {
                        "scene-asset-inspect"
                    } else {
                        "emitter-inspect"
                    },
                    &p.root,
                    Some(q),
                    &[],
                )?;
                if optional(&p.root, file, Value::Null)? != q["definition"] {
                    files::commit(
                        &p.root,
                        Edit::json(&p.root, file, &q["previous"], &q["definition"])?
                            .into_iter()
                            .collect(),
                    )?;
                }
                crate::catalog::refresh(&p.root)?;
                if scene {
                    p.snapshot["sceneAssets"][file] = q["definition"].clone();
                    return Ok(q["definition"].clone());
                }
            }
            let mut result = json!({});
            let dir = inside(&p.root, "emitters")?;
            if dir.is_dir() {
                let mut list = vec![];
                files::visit(&p.root, &dir, &mut list)?;
                for name in list.into_iter().filter(|f| f.ends_with(".emitter.json")) {
                    result[&name] = read(&inside(&p.root, &name)?)?;
                }
            }
            Ok(result)
        }
        "exportEditableAdventure" => {
            let Some(path) = rfd::FileDialog::new()
                .set_title("Export editable Studio project")
                .set_file_name(format!(
                    "{} Studio Project",
                    p.snapshot["name"].as_str().unwrap_or("Game")
                ))
                .save_file()
            else {
                return Ok(Value::Null);
            };
            let parent =
                dunce::canonicalize(path.parent().context("Choose a new destination folder")?)?;
            ensure!(
                !parent.starts_with(&p.root) && !path.exists(),
                "Choose a new folder outside the source project."
            );
            let stage = tempfile::tempdir_in(parent)?;
            clone_tree(&p.root, stage.path())?;
            fs::rename(stage.path(), &path)?;
            Ok(json!(path))
        }
        "materialLibrary"
        | "materialSave"
        | "materialUnique"
        | "materialUndo"
        | "materialIncludeSave"
        | "materialSourceRead" => material::command(engine, p, cmd, q),
        "artCatalog"
        | "artState"
        | "saveStyle"
        | "useStyle"
        | "saveArtDefaults"
        | "adoptArt"
        | "restoreArt"
        | "cropArt"
        | "artQueue"
        | "saveArtQueue"
        | "readVector"
        | "saveVector"
        | "reloadVector"
        | "importArtReferences"
        | "addArtDirection"
        | "removeArtDirection" => artwork::command(engine, p, profile, cmd, q),
        "generateProposal" | "applyProposal" | "draftShader" | "draftAdventure"
        | "draftController" | "draftStoryText" | "checkStoryDraft" | "explainRuleTrace" => {
            drafts::command(app, engine, p, cmd, q)
        }
        _ => assets::command(engine, p, cmd, q),
    }
}
