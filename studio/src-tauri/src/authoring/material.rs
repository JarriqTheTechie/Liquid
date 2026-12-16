use super::*;
use std::collections::BTreeSet;
fn shader(name: &str) -> Result<()> {
    ensure!(
        !name.starts_with('.')
            && (name.ends_with(".hlsl") || name.ends_with(".hlsli"))
            && name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._- /".contains(&c)),
        "Choose a project .hlsl or .hlsli source"
    );
    Ok(())
}
fn material(name: &str) -> Result<()> {
    ensure!(
        name.starts_with("materials/") && name.ends_with(".material.json"),
        "Choose a project material"
    );
    Ok(())
}
fn hash(s: &Option<String>) -> Value {
    s.as_ref()
        .map(|s| json!(digest(s.as_bytes())))
        .unwrap_or_default()
}
fn source(root: &Path, name: &str) -> Result<Value> {
    shader(name)?;
    let text = text_file(root, name)?;
    Ok(json!({"file":name,"revision":hash(&text),"text":text}))
}
fn list(p: &Project) -> Result<(Vec<String>, Vec<String>)> {
    let mut paths = vec![];
    files::visit(&p.root, &p.root, &mut paths)?;
    paths.sort();
    Ok((
        paths
            .iter()
            .filter(|s| material(s).is_ok())
            .cloned()
            .collect(),
        paths.into_iter().filter(|s| shader(s).is_ok()).collect(),
    ))
}
fn references(value: &Value, name: &str) -> bool {
    match value {
        Value::String(s) => s == name,
        Value::Object(o) => o.values().any(|v| references(v, name)),
        Value::Array(a) => a.iter().any(|v| references(v, name)),
        _ => false,
    }
}
fn uses(p: &Project, name: &str) -> Result<Vec<String>> {
    let config = read(&inside(&p.root, "game.json")?)?;
    let mut candidates = BTreeSet::from(["game.json".to_owned(), "campaign.json".to_owned()]);
    for row in config["levels"].as_array().into_iter().flatten() {
        candidates.insert(field(row, "path")?.to_owned());
    }
    for folder in ["rigs", "scenes", "tilesets"] {
        let dir = inside(&p.root, folder)?;
        if dir.is_dir() {
            let mut names = vec![];
            files::visit(&p.root, &dir, &mut names)?;
            candidates.extend(names.into_iter().filter(|file| file.ends_with(".json")));
        }
    }
    let mut usages = Vec::new();
    for file in candidates {
        if references(&optional(&p.root, &file, Value::Null)?, name) {
            usages.push(file);
        }
    }
    Ok(usages)
}
fn library(p: &Project, file: Option<&str>) -> Result<Value> {
    let (files, sources) = list(p)?;
    let mut document = Value::Null;
    if let Some(name) = file.filter(|f| !f.is_empty()) {
        material(name)?;
        let before = text_file(&p.root, name)?;
        if let Some(bytes) = &before {
            let mut d: Value = serde_json::from_str(bytes)?;
            ensure!(
                d["format"] == "sprite-material-1",
                "Unsupported sprite material"
            );
            let mut changed = vec![];
            for (path, revision) in d["sourceDigests"].as_object().into_iter().flatten() {
                if source(&p.root, path)?["revision"] != *revision {
                    changed.push(path.clone());
                }
            }
            if let Some(path) = d["sourceFile"].as_str() {
                let s = source(&p.root, path)?;
                d["sourceRevision"] = s["revision"].clone();
                d["source"] = s["text"].clone();
            }
            for key in ["vertex", "fragment", "shaders", "compiled"] {
                d.as_object_mut().unwrap().remove(key);
            }
            d["changedSources"] = json!(changed);
            d["usedBy"] = json!(uses(p, name)?);
            d["readOnly"] = json!(name.contains("/catalog-shared/"));
            d["file"] = json!(name);
            d["revision"] = hash(&before);
            document = d;
        }
    }
    Ok(json!({"files":files,"sources":sources,"document":document}))
}
pub fn command(engine: &Engine, p: &Project, cmd: &str, q: &Value) -> Result<Value> {
    let requested = q["file"].as_str();
    if cmd == "materialLibrary" {
        return library(p, requested);
    }
    if cmd == "materialSourceRead" {
        return source(&p.root, field(q, "file")?);
    }
    if cmd == "materialUndo" {
        let key = q["undoId"]
            .as_str()
            .or(q["id"].as_str())
            .context("Missing material undo entry")?;
        {
            let h = HISTORY.lock().unwrap();
            let entry = h
                .iter()
                .find(|e| e.id == key && e.token == p.token)
                .context("Unknown material edit")?;
            for e in &entry.edits {
                if e.name.ends_with(".material.json") && e.after.is_none() {
                    let usages = uses(p, &e.name)?;
                    ensure!(
                        usages.is_empty(),
                        "Remove this material from {} before undoing its creation.",
                        usages.join(", ")
                    );
                } else if shader(&e.name).is_ok() && e.after.is_none() {
                    for material in list(p)?.0 {
                        if entry.edits.iter().any(|change| change.name == material) {
                            continue;
                        }
                        let doc: Value = read(&inside(&p.root, &material)?)?;
                        ensure!(
                            doc["sourceFile"] != e.name
                                && doc["sourceDigests"].get(&e.name).is_none(),
                            "Remove other material references to {} before undoing its creation.",
                            e.name
                        );
                    }
                }
            }
        }
        let (redo, names) = undo(p, key)?;
        let mut result = library(
            p,
            requested.or_else(|| {
                names
                    .iter()
                    .find(|f| f.ends_with(".material.json"))
                    .map(String::as_str)
            }),
        )?;
        result["undoId"] = json!(redo);
        return Ok(result);
    }
    let include = cmd == "materialIncludeSave";
    let file = if include {
        q["material"].as_str()
    } else {
        requested
    };
    if let Some(name) = file {
        material(name)?;
    }
    let mut edits = vec![];
    if cmd == "materialUnique" {
        let name = file.context("Choose a material")?;
        let before = text_file(&p.root, name)?;
        ensure!(
            before.is_some() && hash(&before) == q["revision"],
            "Reopen the current material before copying it."
        );
        let stem = Path::new(name).file_name().unwrap().to_string_lossy();
        let stem: String = stem
            .trim_end_matches(".material.json")
            .to_ascii_lowercase()
            .chars()
            .take(48)
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                    c
                } else {
                    '-'
                }
            })
            .collect();
        let mut target = format!("materials/{stem}-copy.material.json");
        let mut n = 2;
        while inside(&p.root, &target)?.exists()
            || inside(
                &p.root,
                &target
                    .replace("materials/", "shaders/")
                    .trim_end_matches(".material.json"),
            )?
            .exists()
        {
            target = format!("materials/{stem}-copy-{n}.material.json");
            n += 1;
        }
        let mut after = before.clone();
        if name.contains("/catalog-shared/") {
            let doc: Value = serde_json::from_str(before.as_ref().unwrap())?;
            let folder = target
                .trim_start_matches("materials/")
                .trim_end_matches(".material.json");
            let local = |old: &str| -> Result<String> {
                shader(old)?;
                let stripped = old
                    .split_once("/catalog-shared/")
                    .and_then(|(prefix, tail)| {
                        tail.split_once('/')
                            .map(|(_, suffix)| format!("{prefix}/{suffix}"))
                    });
                let canonical = doc["catalogShaderPaths"][old]
                    .as_str()
                    .or(stripped.as_deref())
                    .unwrap_or(old);
                shader(canonical)?;
                Ok(format!("shaders/{folder}/{canonical}"))
            };
            let mut overrides = json!({});
            for (old, rev) in doc["sourceDigests"].as_object().into_iter().flatten() {
                let current = source(&p.root, old)?;
                ensure!(
                    &current["revision"] == rev,
                    "Reopen the owning scene to refresh {old}."
                );
                overrides[local(old)?] = current["text"].clone();
            }
            let new = doc["sourceFile"]
                .as_str()
                .map(local)
                .transpose()?
                .unwrap_or_else(|| format!("shaders/{folder}/shader.hlsl"));
            if overrides[&new].is_null() {
                overrides[&new] = doc["source"].clone();
            }
            let mut compiled=engine.service("material-compile",&p.root,Some(&json!({"sourceFile":new,"source":overrides[&new],"sourceOverrides":overrides,"uniforms":doc["uniforms"]})),&[])?;
            ensure!(
                text_file(&p.root, name)? == before,
                "The shared material changed during copying."
            );
            for (item, value) in overrides.as_object().into_iter().flatten() {
                edits.push(Edit {
                    name: item.clone(),
                    before: None,
                    after: Some(
                        value
                            .as_str()
                            .context("Missing shader source in shared material")?
                            .into(),
                    ),
                });
            }
            compiled["parameters"] = doc["parameters"].clone();
            compiled["textures"] = doc
                .get("textures")
                .cloned()
                .unwrap_or_else(|| json!([null, null]));
            after = Some(serde_json::to_string(&compiled)? + "\n");
        }
        edits.push(Edit {
            name: target.clone(),
            before: None,
            after,
        });
        let undo_id = transact(p, edits)?;
        let mut result = library(p, Some(&target))?;
        result["undoId"] = json!(undo_id);
        return Ok(result);
    }
    let name = file.unwrap_or("");
    ensure!(
        !name.contains("/catalog-shared/"),
        "Edit this catalog material in its owning scene or make a unique copy."
    );
    let old = if name.is_empty() {
        None
    } else {
        text_file(&p.root, name)?
    };
    if !include {
        ensure!(hash(&old) == q["revision"], "Material changed on disk.");
    }
    let old_doc: Value = old
        .as_deref()
        .map(serde_json::from_str)
        .transpose()?
        .unwrap_or_default();
    let default_path = format!(
        "shaders/{}.hlsl",
        name.trim_start_matches("materials/")
            .trim_end_matches(".material.json")
    );
    let path = if include {
        field(q, "file")?
    } else {
        q["sourceFile"]
            .as_str()
            .or(old_doc["sourceFile"].as_str())
            .unwrap_or(&default_path)
    };
    shader(path)?;
    ensure!(
        !path.contains("/catalog-shared/") && !name.contains("/catalog-shared/"),
        "Edit the shader in its owning scene or make a unique copy."
    );
    let source_text = field(q, if include { "text" } else { "source" })?;
    let source_before = text_file(&p.root, path)?;
    let expected = q
        .get(if include {
            "revision"
        } else {
            "sourceRevision"
        })
        .unwrap_or(&old_doc["sourceDigests"][path]);
    ensure!(
        &hash(&source_before) == expected || source_before.as_deref() == Some(source_text),
        "Shader source changed on disk."
    );
    let mut overrides = json!({});
    overrides[path] = json!(source_text);
    let mut changed = BTreeSet::from([path.to_owned()]);
    let mut compile = |name: &str,
                       before: Option<String>,
                       settings: &Value,
                       entry: &str,
                       src: &str|
     -> Result<Value> {
        let uniforms = settings.get("uniforms").cloned().unwrap_or(json!([]));
        let mut compiled=engine.service("material-compile",&p.root,Some(&json!({"sourceFile":entry,"source":src,"sourceOverrides":overrides,"uniforms":uniforms})),&[])?;
        compiled["parameters"] = settings["parameters"].clone();
        compiled["textures"] = settings
            .get("textures")
            .cloned()
            .unwrap_or(json!([null, null]));
        edits.extend(source_edit(
            name,
            before,
            Some(serde_json::to_string(&compiled)? + "\n"),
        ));
        Ok(compiled)
    };
    if !include {
        ensure!(
            array(q, "parameters")?.len() == 4
                && array(q, "parameters")?
                    .iter()
                    .all(|n| n.as_f64().is_some_and(|v| v.abs() <= 1e30)),
            "Provide four finite shader parameters."
        );
        if let Some(textures) = q["textures"].as_array() {
            ensure!(textures.len() == 2, "Choose two material texture inputs");
            for t in textures.iter().filter_map(Value::as_str) {
                ensure!(
                    p.snapshot["assets"]
                        .as_array()
                        .is_some_and(|a| a.iter().any(|v| v == t)),
                    "Choose an existing texture"
                );
            }
        }
        let d = compile(name, old, q, path, source_text)?;
        for (dep, rev) in d["sourceDigests"].as_object().into_iter().flatten() {
            if old_doc["sourceDigests"]
                .get(dep)
                .is_some_and(|prev| prev != rev)
            {
                changed.insert(dep.clone());
            }
        }
    }
    let mut users = 0;
    for other in list(p)?.0 {
        if (!include && other == name) || other.contains("/catalog-shared/") {
            continue;
        }
        let orig = text_file(&p.root, &other)?;
        let doc: Value = serde_json::from_str(orig.as_deref().context("Missing material")?)?;
        if !doc["sourceDigests"]
            .as_object()
            .is_some_and(|o| o.keys().any(|k| changed.contains(k)))
        {
            continue;
        }
        let entry = field(&doc, "sourceFile")?;
        let src = if entry == path {
            source_text.into()
        } else {
            text_file(&p.root, entry)?.context("Missing shader entry")?
        };
        compile(&other, orig, &doc, entry, &src)?;
        users += 1;
    }
    if include && users == 0 {
        engine.service("material-compile",&p.root,Some(&json!({"sourceFile":"helper-check.hlsl","source":format!("#include \"{path}\"\nreturn color;"),"sourceOverrides":overrides})),&[])?;
    }
    edits.extend(source_edit(path, source_before, Some(source_text.into())));
    let id = if edits.is_empty() {
        Value::Null
    } else {
        json!(transact(p, edits)?)
    };
    let mut result = library(p, file)?;
    result["undoId"] = id;
    Ok(result)
}
