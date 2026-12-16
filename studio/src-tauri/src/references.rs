use crate::{
    authoring::{refreshed, transact, validated},
    engine::Engine,
    files::{binary_edit, inside, optional, read, Edit},
    project::{field, revision, Project},
};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::fs;
mod clip;

fn source(p: &Project) -> Result<Value> {
    let config = read(&inside(&p.root, "game.json")?)?;
    let mut files = json!({});
    for room in config["levels"]
        .as_array()
        .context("Choose a room-based project")?
    {
        let file = field(room, "path")?;
        files[file] = read(&inside(&p.root, file)?)?;
    }
    let mut scenes = json!({});
    for group in ["rigs", "controllers", "scenes"] {
        let dir = inside(&p.root, group)?;
        if !dir.is_dir() {
            continue;
        }
        let mut names = Vec::new();
        crate::files::visit(&p.root, &dir, &mut names)?;
        names.sort();
        for file in names.into_iter().filter(|n| {
            if group == "scenes" {
                n.ends_with(".scene.json")
            } else {
                n.ends_with(".json")
            }
        }) {
            let value = read(&inside(&p.root, &file)?)?;
            if group == "scenes" {
                scenes[&file] = json!(true);
            }
            files[file] = value;
        }
    }
    for name in ["story.json", "rules.json", ".studio/rule-tests.json"] {
        files[name] = optional(&p.root, name, Value::Null)?;
    }
    let fingerprint = revision(&json!([config, files]));
    Ok(
        json!({"files":files,"revision":fingerprint,"project":{"config":config,"path":p.root,"definition":p.snapshot["definition"],"sceneAssets":scenes}}),
    )
}
pub fn rename(engine: &Engine, p: &mut Project, q: &Value) -> Result<Value> {
    let data = source(p)?;
    let next = clip::rename(&data["project"], &data["files"], q)?;
    let mut edits = Vec::new();
    for (name, doc) in next.as_object().context("Missing project files")? {
        let before = &data["files"][name];
        if before != doc {
            ensure!(
                !name.contains("/catalog-shared/"),
                "Rename the clip in the project that owns {name}."
            );
            edits.extend(Edit::json(&p.root, name, before, doc)?);
        }
    }
    ensure!(!edits.is_empty(), "Choose an unused clip name");
    let edits = validated(engine, &p.root, edits)?;
    ensure!(
        source(p)?["revision"] == data["revision"],
        "A referenced file changed during validation"
    );
    let id = transact(p, edits)?;
    Ok(json!({"undoId":id,"project":refreshed(p,q)?}))
}
fn room_reference(v: &Value, id: &str, path: &str, key: &str) -> Option<String> {
    match v {
        Value::String(s)
            if !matches!(
                key,
                "comment" | "description" | "id" | "name" | "text" | "label"
            ) && (s.starts_with(&format!("{id}/"))
                || s == id && matches!(key, "room" | "enterRoom" | "target" | "targetLevel")) =>
        {
            Some(path.to_owned())
        }
        Value::Array(a) => a
            .iter()
            .enumerate()
            .find_map(|(i, v)| room_reference(v, id, &format!("{path}[{i}]"), key)),
        Value::Object(m) => m.iter().find_map(|(k, v)| {
            let at = format!("{path}.{k}");
            if k.starts_with(&format!("{id}/")) {
                Some(at)
            } else {
                room_reference(v, id, &at, k)
            }
        }),
        _ => None,
    }
}
fn room_review(root: &std::path::Path, id: &str) -> Result<Option<(Value, Vec<Edit>, Value)>> {
    let config = read(&inside(root, "game.json")?)?;
    let rows = config["levels"]
        .as_array()
        .context("Choose a room project")?;
    let Some(index) = rows.iter().position(|r| r["id"] == id) else {
        return Ok(None);
    };
    let mut blockers = Vec::new();
    if rows.len() == 1 {
        blockers.push(json!({"kind":"only","label":"This project needs at least one room."}));
    } else if config["startLevel"] == id {
        blockers.push(json!({"kind":"start","label":"Campaign starting room"}));
    }
    let mut files = json!({"game.json":config,"project.toml":fs::read_to_string(inside(root,"project.toml")?)?});
    let mut name = id.to_owned();
    for row in rows {
        let file = field(row, "path")?;
        let doc = read(&inside(root, file)?)?;
        if row["id"] == id {
            name = doc["name"].as_str().unwrap_or(id).into();
        } else {
            for object in doc["objects"].as_array().into_iter().flatten() {
                if object["kind"] == "door" && object["targetLevel"] == id {
                    blockers.push(json!({"kind":"door","id":object["id"],"room":doc["id"],
                "label":format!("{} · Door {}",doc["name"].as_str().unwrap_or("Room"),field(object,"id")?)}));
                }
            }
        }
        files[file] = doc;
    }
    for (file, key, kind) in [
        ("rules.json", "rules", "rule"),
        (".studio/rule-tests.json", "", "scenario"),
    ] {
        files[file] = optional(root, file, Value::Null)?;
        let list = if key.is_empty() {
            &files[file]
        } else {
            &files[file][key]
        };
        for (i, item) in list.as_array().into_iter().flatten().enumerate() {
            if let Some(at) = room_reference(item, id, &format!("{kind}[{i}]"), "") {
                blockers.push(json!({"kind":kind,"id":item["id"],"path":at,"label":format!("{} · {}",kind,item["name"].as_str().or(item["id"].as_str()).unwrap_or(""))}));
            }
        }
    }
    for key in ["initial", "aliases"] {
        if let Some(at) = room_reference(&files["rules.json"][key], id, key, key) {
            blockers.push(json!({"kind":"rules-state","path":at,"label":format!("Rule {key}")}));
        }
    }
    files["story.json"] = optional(root, "story.json", Value::Null)?;
    files[".studio/story-presets.json"] =
        optional(root, ".studio/story-presets.json", Value::Null)?;
    for (encounter, row) in files["story.json"]["combat"]["encounters"]
        .as_object()
        .into_iter()
        .flatten()
    {
        if row["room"] == id {
            blockers.push(json!({"kind":"encounter","id":encounter,"label":format!("Encounter · {}",row["name"].as_str().unwrap_or(encounter))}));
        }
    }
    for row in files[".studio/story-presets.json"]
        .as_array()
        .into_iter()
        .flatten()
    {
        if row["room"] == id {
            blockers.push(json!({"kind":"preset","id":row["id"],"label":format!("Playtest preset · {}",row["name"].as_str().unwrap_or(id))}));
        }
    }
    let review = json!({"room":id,"name":name,"fingerprint":revision(&files),"blockers":blockers});
    let mut edits = Vec::new();
    let mut after = config.clone();
    after["levels"].as_array_mut().unwrap().remove(index);
    edits.extend(Edit::json(root, "game.json", &config, &after)?);
    let file = field(&rows[index], "path")?;
    edits.extend(Edit::json(root, file, &files[file], &Value::Null)?);
    let mut story = files["story.json"].clone();
    if let Some(rooms) = story.get_mut("rooms").and_then(Value::as_object_mut) {
        if rooms.remove(id).is_some() {
            edits.extend(Edit::json(
                root,
                "story.json",
                &files["story.json"],
                &story,
            )?);
        }
    }
    let next = rows
        .get(index + 1)
        .or(index.checked_sub(1).and_then(|i| rows.get(i)))
        .map(|r| r["id"].clone())
        .unwrap_or_default();
    Ok(Some((review, edits, next)))
}
pub fn room(engine: &Engine, p: &mut Project, cmd: &str, q: &Value) -> Result<Value> {
    let id = field(q, "room")?;
    let Some((review, edits, next)) = room_review(&p.root, id)? else {
        return Ok(if cmd == "deleteRoom" {
            json!({"missing":true})
        } else {
            Value::Null
        });
    };
    if cmd == "inspectRoomDeletion" {
        return Ok(review);
    }
    if review["fingerprint"] != q["fingerprint"]
        || !review["blockers"].as_array().unwrap().is_empty()
    {
        return Ok(json!({"review":review}));
    }
    let edits = validated(engine, &p.root, edits)?;
    let current = room_review(&p.root, id)?.context("Room was removed")?.0;
    if current != review {
        return Ok(json!({"review":current}));
    }
    let undo_id =
        crate::authoring::transact_deletion(p, edits, "inspectRoomDeletion", q, next.clone())?;
    Ok(json!({"undoId":undo_id,"project":refreshed(p,&json!({"level":next}))?}))
}
fn uses_file(value: &Value, name: &str) -> bool {
    match value {
        Value::String(s) => s.replace('\\', "/").eq_ignore_ascii_case(name),
        Value::Array(a) => a.iter().any(|v| uses_file(v, name)),
        Value::Object(m) => m.values().any(|v| uses_file(v, name)),
        _ => false,
    }
}
pub fn art(engine: &Engine, p: &mut Project, cmd: &str, q: &Value) -> Result<Value> {
    let before = optional(&p.root, ".studio/art.json", Value::Null)?;
    let mut state = before.clone();
    let mut uses = Vec::new();
    let label;
    let file = match field(q, "kind")? {
        "asset" => {
            let file = field(q, "file")?.to_owned();
            ensure!(
                p.snapshot["assets"]
                    .as_array()
                    .is_some_and(|a| a.contains(&json!(file))),
                "Artwork is no longer in this project"
            );
            label = file.clone();
            let now = Project::open(&p.root, &json!([p.snapshot["definition"]]))?.snapshot;
            for (id, doc) in now["documents"].as_object().into_iter().flatten() {
                for (i, node) in doc["world2d"]["entities"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .enumerate()
                {
                    if uses_file(node, &file) {
                        uses.push(json!({"kind":"room","room":id,"entity":i,"label":format!("{} · {}",doc["name"].as_str().unwrap_or(id),node["name"].as_str().unwrap_or("Artwork"))}));
                    }
                }
                for (key, v) in doc["mechanics"]["graphics"]
                    .as_object()
                    .into_iter()
                    .flatten()
                {
                    if uses_file(v, &file) {
                        uses.push(json!({"kind":"mechanic","room":id,"id":key.split('/').next(),"label":format!("{id} · {key}")}));
                    }
                }
            }
            for (key, kind) in [
                ("rigs", "rig"),
                ("tileSets", "tileset"),
                ("sceneAssets", "scene"),
            ] {
                for (name, row) in now[key].as_object().into_iter().flatten() {
                    if uses_file(row, &file) {
                        uses.push(json!({"kind":kind,"file":name,"label":name}));
                    }
                }
            }
            for (key, kind) in [
                ("config", "project"),
                ("story", "story"),
                ("rules", "rules"),
                ("scenarios", "scenarios"),
                ("artRequests", "art-request"),
            ] {
                if uses_file(&now[key], &file) {
                    uses.push(json!({"kind":kind,"label":format!("Project {key}")}));
                }
            }
            for (key, rows) in now["adventure"]["data"].as_object().into_iter().flatten() {
                for row in rows
                    .as_array()
                    .map(|a| a.iter().collect::<Vec<_>>())
                    .unwrap_or_else(|| vec![rows])
                {
                    for (prop, v) in row.as_object().into_iter().flatten() {
                        if uses_file(v, &file) {
                            uses.push(json!({"kind":"adventure","collection":key,"id":row["id"],"field":prop,"label":format!("{key} · {prop}")}));
                        }
                    }
                }
            }
            for version in state["versions"].as_array().into_iter().flatten() {
                let mut row = version.clone();
                if let Some(obj) = row.as_object_mut() {
                    obj.remove("target");
                    obj.remove("placement");
                }
                if uses_file(&row, &file) {
                    uses.push(json!({"kind":"revision","id":version["id"],"file":version["target"],"label":"Artwork revision"}));
                }
            }
            for style in state["styles"].as_array().into_iter().flatten() {
                if uses_file(&style["references"], &file) {
                    uses.push(json!({"kind":"style","label":style["name"]}));
                }
            }
            if engine.service("declared-artwork", &p.root, None, &[&file])? == true
                && !uses.iter().any(|u| u["kind"] == "project")
            {
                uses.push(json!({"kind":"manifest","label":"Export files · project.toml"}));
            }
            if let Some(active) = state.get_mut("active").and_then(Value::as_object_mut) {
                active.remove(&file);
            }
            file
        }
        "revision" => {
            let id = field(q, "id")?;
            let versions = state["versions"]
                .as_array()
                .context("No artwork revisions")?;
            let index = versions
                .iter()
                .position(|v| v["id"] == id)
                .context("Revision was removed")?;
            let version = &versions[index];
            let file = field(version, "file")?.to_owned();
            ensure!(
                file.starts_with(".studio/revisions/"),
                "Choose a Studio revision"
            );
            label = format!(
                "Revision {} of {}",
                versions[..=index]
                    .iter()
                    .filter(|r| r["target"] == version["target"])
                    .count(),
                field(version, "target")?
            );
            for (name, active) in state["active"].as_object().into_iter().flatten() {
                if active == id {
                    uses.push(json!({"kind":"revision","id":id,"file":name,"label":format!("Active artwork · {name}")}));
                }
            }
            for row in versions {
                if row["id"] != id && (row["parentId"] == id || uses_file(row, &file)) {
                    uses.push(json!({"kind":"revision","id":row["id"],"file":row["target"],"label":"Dependent revision"}));
                }
            }
            state["versions"].as_array_mut().unwrap().remove(index);
            file
        }
        _ => anyhow::bail!("Choose artwork or an artwork revision"),
    };
    let bytes = fs::read(inside(&p.root, &file)?)?;
    let mut edits: Vec<_> = binary_edit(&p.root, &file, Some(&bytes), None)?
        .into_iter()
        .collect();
    edits.extend(Edit::json(&p.root, ".studio/art.json", &before, &state)?);
    let fingerprint = revision(&json!([before, uses, edits]));
    let review = json!({"label":label,"uses":uses,"revision":fingerprint});
    if cmd == "inspectArtworkDeletion" || !uses.is_empty() || q["revision"] != fingerprint {
        return Ok(json!({"review":review}));
    }
    let edits = validated(engine, &p.root, edits)?;
    let checked = art(engine, p, "inspectArtworkDeletion", q)?;
    if checked["review"] != review {
        return Ok(checked);
    }
    let id =
        crate::authoring::transact_deletion(p, edits, "inspectArtworkDeletion", q, Value::Null)?;
    Ok(json!({"review":review,"undoId":id,"project":refreshed(p,q)?}))
}
