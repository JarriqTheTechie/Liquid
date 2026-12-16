use super::*;
use tauri::Emitter;
fn shape(properties: Value) -> Value {
    json!({"type":"object","additionalProperties":false,"required":properties.as_object().unwrap().keys().collect::<Vec<_>>(),"properties":properties})
}
fn string() -> Value {
    json!({"type":"string"})
}
fn base(p: &Project) -> Value {
    json!({"config":p.snapshot["config"],"documents":p.snapshot["documents"],"rules":p.snapshot["rules"],"scenarios":p.snapshot["scenarios"],"queuedArt":p.snapshot["artRequests"]})
}
fn replace(project: &mut Value, path: &str, value: Value) -> Result<()> {
    if let Some(target) = project.pointer_mut(path) {
        *target = value;
        return Ok(());
    }
    let (parent, token) = path.rsplit_once('/').context("Invalid JSON pointer")?;
    let target = project
        .pointer_mut(parent)
        .and_then(Value::as_object_mut)
        .with_context(|| format!("Unknown project field {parent}"))?;
    target.insert(token.replace("~1", "/").replace("~0", "~"), value);
    Ok(())
}
fn validate_path(project: &Value, path: &str, request: &Value) -> Result<()> {
    let parts: Vec<_> = path.split('/').skip(1).collect();
    let kind = field(request, "kind")?;
    let allowed = match parts.as_slice() {
        ["config", "title"] => kind == "idea",
        ["config", "levels", ..] => matches!(kind, "room" | "idea"),
        ["config", "movementPreset" | "movementPresets", ..] => matches!(kind, "movement" | "idea"),
        ["rules", ..] | ["scenarios", ..] => matches!(kind, "rules" | "idea"),
        ["documents", id, tail @ ..] => {
            let target = id.replace("~1", "/").replace("~0", "~");
            let active = request["level"]
                .as_str()
                .or(project["config"]["startLevel"].as_str());
            match (kind, tail) {
                ("idea", _) => true,
                ("room", []) => safe_name(&target) && project["documents"].get(&target).is_none(),
                ("room", _) => project["documents"].get(&target).is_some(),
                ("objects" | "rules" | "doors", ["objects", ..]) => true,
                ("objects", ["world2d", "entities", ..]) => true,
                ("clips", ["world2d", "entities", index, "clips", ..]) => {
                    index.parse::<usize>().is_ok_and(|i| {
                        project["documents"][&target]["world2d"]["entities"][i]["kind"] == "sprite"
                    })
                }
                ("tiles", ["world2d", "entities", index, "rows", ..]) => {
                    index.parse::<usize>().is_ok_and(|i| {
                        let layer = &project["documents"][&target]["world2d"]["entities"][i];
                        layer["kind"] == "tile_layer"
                            && (request["region"].is_null()
                                || active == Some(target.as_str())
                                    && request["region"]["layer"] == layer["name"])
                    })
                }
                _ => false,
            }
        }
        _ => false,
    };
    ensure!(
        path.starts_with('/') && allowed,
        "The {kind} draft cannot change {path}."
    );
    Ok(())
}
fn check_tiles(before: &Value, after: &Value, q: &Value) -> Result<()> {
    if q["kind"] != "tiles" {
        return Ok(());
    }
    let region = &q["region"];
    let rect = if region.is_object() {
        let number = |field: &str| {
            region[field]
                .as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .context("Choose a whole-cell tile rectangle")
        };
        let (x, y, w, h) = (
            number("column")?,
            number("row")?,
            number("columns")?,
            number("rows")?,
        );
        ensure!(w > 0 && h > 0, "Choose a nonempty tile rectangle.");
        Some((
            x,
            y,
            x.checked_add(w).context("Invalid tile rectangle")?,
            y.checked_add(h).context("Invalid tile rectangle")?,
        ))
    } else {
        None
    };
    for (id, doc) in before["documents"].as_object().into_iter().flatten() {
        for (i, layer) in array(&doc["world2d"], "entities")?
            .iter()
            .enumerate()
            .filter(|(_, l)| l["kind"] == "tile_layer")
        {
            let next = &after["documents"][id]["world2d"]["entities"][i];
            let rows = array(layer, "rows")?;
            let changed = array(next, "rows")?;
            if rows == changed {
                continue;
            }
            ensure!(
                rows.len() == changed.len(),
                "Keep tile edits inside the existing grid."
            );
            let tiles = array(&layer["tileset"], "tiles")?;
            for (y, (old, new)) in rows.iter().zip(changed).enumerate() {
                let left = old.as_array().context("Missing tile row")?;
                let right = new.as_array().context("Invalid tile row")?;
                ensure!(
                    left.len() == right.len(),
                    "Keep tile edits inside the existing row."
                );
                for (x, (_, b)) in left
                    .iter()
                    .zip(right)
                    .enumerate()
                    .filter(|(_, (a, b))| a != b)
                {
                    ensure!(
                        rect.is_none_or(|(x0, y0, x1, y1)| x >= x0 && x < x1 && y >= y0 && y < y1),
                        "Paint only inside the selected rectangle."
                    );
                    let value = b.as_u64().context("Use whole tile IDs.")?;
                    ensure!(
                        value == 0
                            || tiles
                                .iter()
                                .enumerate()
                                .any(|(j, t)| t["id"].as_u64().unwrap_or(j as u64 + 1) == value),
                        "Choose a tile from the selected layer's tileset."
                    );
                }
            }
        }
    }
    Ok(())
}
fn expectations(old: &Value, new: &Value) -> Value {
    let mut changed = vec![];
    for row in old.as_array().into_iter().flatten() {
        let current = new
            .as_array()
            .into_iter()
            .flatten()
            .find(|v| v["id"] == row["id"]);
        if current.is_none_or(|v| v["then"] != row["then"]) {
            changed.push(
                row["name"]
                    .as_str()
                    .or(row["id"].as_str())
                    .unwrap_or("Scenario"),
            );
        }
    }
    json!(changed)
}
fn rebase(old: &Value, current: &Value) -> Result<Value> {
    let mut next = current.clone();
    let mut conflicts = Vec::new();
    for change in array(old, "operations")? {
        let path = field(change, "path")?;
        if current.pointer(path) != old["base"].pointer(path) {
            conflicts.push(field(change, "description")?);
        }
        validate_path(&old["base"], path, &old["request"])?;
        replace(
            &mut next,
            path,
            serde_json::from_str(field(change, "value")?)?,
        )?;
    }
    check_tiles(current, &next, &old["request"])?;
    let mut proposal = old.clone();
    for key in ["config", "documents", "rules", "scenarios"] {
        proposal[key] = next[key].clone();
    }
    proposal["reviewRequired"] = json!(true);
    proposal["id"] = json!(uuid::Uuid::new_v4().to_string());
    proposal["base"] = current.clone();
    proposal["baseHash"] = json!(revision(current));
    proposal["conflicts"] = json!(conflicts);
    proposal["expectationChanges"] = expectations(&current["scenarios"], &next["scenarios"]);
    Ok(proposal)
}
static PREVIEWS: Mutex<VecDeque<(String, String, Value)>> = Mutex::new(VecDeque::new());
pub fn idea(app: &AppHandle, engine: &Engine, catalog: &Value, q: &Value) -> Result<Value> {
    let stage = tempfile::tempdir()?;
    let id = q["starter"].as_str().unwrap_or("depot");
    let def = catalog
        .as_array()
        .context("Missing starters")?
        .iter()
        .find(|d| d["id"] == id)
        .context("Unknown starter")?;
    let root = crate::library::create(
        engine,
        catalog,
        stage.path(),
        &json!({"preset":id,"name":"New game","artProfile":q["artProfile"]}),
    )?;
    let mut p = Project::open(&root, catalog)?;
    let mut proposal = command(app, engine, &mut p, "generateProposal", q)?;
    proposal["definition"] = def.clone();
    proposal["assetURLs"] = def["assetURLs"].clone();
    proposal["assets"] = def["assets"].clone();
    Ok(proposal)
}
pub fn create_idea(engine: &Engine, catalog: &Value, q: &Value, parent: &Path) -> Result<PathBuf> {
    let id = field(q, "id")?;
    let mut proposal = PREVIEWS
        .lock()
        .unwrap()
        .iter()
        .find(|(i, _, v)| i == id && v["kind"] == "idea")
        .map(|(_, _, v)| v.clone())
        .context("Generate a project idea first")?;
    let parent = dunce::canonicalize(parent)?;
    let stage = tempfile::tempdir_in(&parent)?;
    let name = q["name"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or(proposal["config"]["title"].as_str())
        .unwrap_or("New game")
        .to_owned();
    let folder = name.replace(['<', '>', ':', '"', '/', '\\', '|', '?', '*'], "-");
    let folder = folder.trim().trim_end_matches(['.', ' ']);
    ensure!(!folder.is_empty(), "Choose a valid project folder name");
    let target = inside(&parent, folder)?;
    ensure!(!target.try_exists()?, "A folder already uses that name");
    let base = &proposal["base"]["config"];
    let source = crate::library::create(
        engine,
        catalog,
        stage.path(),
        &json!({"preset":base["starter"],"name":"New game","artProfile":base["artProfile"]}),
    )?;
    let p = Project::open(&source, catalog)?;
    proposal["config"]["title"] = json!(name);
    let rules = proposal["rules"] != p.snapshot["rules"]
        || proposal["scenarios"] != p.snapshot["scenarios"];
    files::commit(&source, project_edits(&p, &proposal, rules)?)?;
    engine.service("validate", &source, None, &[])?;
    fs::rename(&source, &target)?;
    PREVIEWS.lock().unwrap().retain(|(i, _, _)| i != id);
    Ok(target)
}
pub fn command(
    app: &AppHandle,
    engine: &Engine,
    p: &mut Project,
    cmd: &str,
    q: &Value,
) -> Result<Value> {
    let progress = |stage: &str, label: &str| {
        let _ = app.emit(
            "studio-proposal-progress",
            json!({"requestId":q["requestId"],"stage":stage,"label":label}),
        );
    };
    if cmd == "applyProposal" {
        let id = field(q, "id")?;
        let proposal = PREVIEWS
            .lock()
            .unwrap()
            .iter()
            .find(|(i, t, _)| i == id && t == &p.token)
            .map(|(_, _, v)| v.clone())
            .context("Generate a new draft in this project.")?;
        let latest = refreshed(p, q)?;
        let current = base(p);
        if revision(&current) != proposal["baseHash"] {
            let mut update = rebase(&proposal, &current)?;
            let rule_edits =
                update["rules"] != current["rules"] || update["scenarios"] != current["scenarios"];
            validated(engine, &p.root, project_edits(p, &update, rule_edits)?)?;
            if rule_edits {
                update["ruleResults"] =
                    engine.service("rule-scenarios", &p.root, Some(&update), &[])?["results"]
                        .clone();
            }
            let mut cache = PREVIEWS.lock().unwrap();
            cache.retain(|(i, _, _)| i != id);
            cache.push_back((
                field(&update, "id")?.into(),
                p.token.clone(),
                update.clone(),
            ));
            return Ok(json!({"stale":true,"proposal":update}));
        }
        if proposal["reviewRequired"] == true && q["reviewHash"] != proposal["baseHash"] {
            return Ok(json!({"stale":true,"proposal":proposal}));
        }
        ensure!(
            proposal["expectationChanges"]
                .as_array()
                .is_none_or(Vec::is_empty)
                || q["acknowledgeExpectations"] == true,
            "Review changes to expected outcomes before applying."
        );
        let edits = validated(
            engine,
            &p.root,
            project_edits(
                p,
                &proposal,
                proposal["rules"] != latest["rules"]
                    || proposal["scenarios"] != latest["scenarios"],
            )?,
        )?;
        let undo_id = transact(p, edits)?;
        PREVIEWS.lock().unwrap().retain(|(i, _, _)| i != id);
        return Ok(json!({"stale":false,"project":refreshed(p,q)?,"undoId":undo_id}));
    }
    let story_revision = || -> Result<String> {
        Ok(digest(
            format!(
                "{}\0{}",
                p.token,
                text_file(&p.root, "story.json")?.unwrap_or_default()
            )
            .as_bytes(),
        ))
    };
    if cmd == "checkStoryDraft" {
        ensure!(
            q["revision"] == story_revision()?,
            "The story changed since this draft."
        );
        return Ok(json!(true));
    }
    let (instruction,schema,context)=match cmd{
        "draftStoryText"=>("Revise the selected dialogue fields in order. Supply one string for each field.",shape(json!({"text":{"type":"array","items":string()}})),q.clone()),
        "draftShader"=>("Revise the native HLSL fragment body. Return source and a summary. Preserve inputs and uniform declarations.",shape(json!({"source":string(),"summary":string()})),q.clone()),
        "draftController"=>("Revise the animation graph using only the supplied clips. Return the complete graph encoded in the JSON string 'document'.",shape(json!({"document":string(),"summary":string()})),q.clone()),
        "draftAdventure"=>("Revise only the selected campaign, rig, or controller. Preserve the original format and all unrelated content. Return the complete revised data encoded in the JSON string 'document'.",shape(json!({"document":string(),"summary":string()})),q.clone()),
        "explainRuleTrace"=>("Explain the matched or failed gameplay rule from the provided runtime evidence.",shape(json!({"text":string()})),json!({"request":q,"rule":p.snapshot["rules"]["rules"].as_array().into_iter().flatten().find(|r|r["id"]==q["ruleId"])})),
        "generateProposal"=>("Propose focused edits in the selected scope. Return JSON Pointer paths into the supplied project, a serialized JSON value and a short description per change. Replace the containing array to add/remove items. A room can be added at /documents/<new id> and linked via /config/levels. For tiles use /documents/<id>/world2d/entities/<index>/rows and change only cells in the selected rectangle. Clip edits target the sprite's clips, movement targets config/movementPresets and config/movementPreset, rules targets rules/scenarios and relevant room objects, doors targets room objects. In room and idea drafts, scenery may contain original SVG drawings; place each new art/scenery/<slug>.svg in a sprite entity in the same edits. Return an empty scenery list when none is needed. Preserve each existing config/levels ID and path when adding a room. Keep unrelated content intact. For an idea create two playable rooms connected to each other by doors with valid return arrivals. Keep required actors and spawn points. For artRequests only request replacement of a listed project artwork asset. Use an empty list if none are needed.",shape(json!({"summary":string(),"changes":{"type":"array","items":shape(json!({"path":string(),"value":string(),"description":string()}))},"scenery":{"type":"array","maxItems":24,"items":shape(json!({"file":string(),"source":string()}))},"artRequests":{"type":"array","maxItems":12,"items":shape(json!({"target":string(),"kind":{"type":"string","enum":["sprite","sprite sheet","tileset","background","interface"]},"prompt":string()}))}})),json!({"project":base(p),"assets":p.snapshot["assets"],"request":q})),
        _=>bail!("Unknown draft operation")
    };
    let before = story_revision()?;
    let mut context = context;
    if let Some(id) = q["previousId"].as_str() {
        let cache = PREVIEWS.lock().unwrap();
        let prior = cache
            .iter()
            .find(|(i, t, v)| {
                i == id
                    && (t == &p.token || q["kind"] == "idea")
                    && v["kind"] == q["kind"]
                    && v["config"]["starter"] == q["starter"]
            })
            .context("Generate a fresh draft for this project and scope.")?;
        context["previousDraft"] = prior.2.clone();
    }
    let mut settings = q.clone();
    let mut refs = vec![];
    let policy = artwork::policy(p)?;
    if cmd == "draftAdventure" && policy.is_object() {
        for key in ["model", "effort"] {
            settings[key] = policy[key].clone();
        }
        let gallery = artwork::gallery(p)?;
        ensure!(
            !gallery.is_empty(),
            "Add an art direction reference before generating."
        );
        for row in gallery {
            refs.push(inside(&p.root, field(&row, "file")?)?);
        }
    }
    let out = provider::request(
        cmd,
        &settings,
        &format!("{instruction}\n{context}"),
        Some(schema),
        &refs,
        progress,
    )?;
    let d = out.data;
    match cmd {
        "draftStoryText" => {
            let text = array(&d, "text")?;
            let fields = array(q, "fields")?;
            ensure!(
                text.len() == fields.len()
                    && text
                        .iter()
                        .zip(fields)
                        .all(|(s, f)| s.as_str().is_some_and(|v| !v.trim().is_empty()
                            && v.chars().count() <= if f["kind"] == "choice" { 100 } else { 640 })),
                "The provider returned invalid dialogue text."
            );
            ensure!(
                story_revision()? == before,
                "Story changed during generation"
            );
            Ok(json!({"revision":before,"text":text}))
        }
        "draftShader" => {
            let attempt=engine.service("material-compile",&p.root,Some(&json!({"source":d["source"],"sourceFile":q["sourceFile"],"uniforms":q["uniforms"]})),&[]);
            Ok(
                json!({"source":d["source"],"summary":d["summary"],"diagnostics":attempt.err().map(|e|e.to_string()).unwrap_or_default()}),
            )
        }
        "draftController" | "draftAdventure" => {
            let doc: Value = serde_json::from_str(field(&d, "document")?)?;
            if cmd == "draftController" {
                engine.service(
                    "animation-validate",
                    &p.root,
                    Some(&json!({"items":[{"name":"AI draft","graph":doc,"clips":q["clips"]}]})),
                    &[],
                )?;
                Ok(json!({"graph":doc,"summary":d["summary"]}))
            } else if let Some(actor) = q.get("actor").filter(|a| a.is_object()) {
                let slot = field(actor, "slot")?;
                ensure!(
                    matches!(slot, "rig" | "controller"),
                    "Choose a rig or controller to draft"
                );
                let campaign = &actor["campaign"];
                let file = campaign["presentation"][slot]
                    .as_str()
                    .or(p.snapshot["legacyPlayerAssets"][slot].as_str())
                    .context("Choose a player asset in Presentation first")?;
                let mut data = q["data"].clone();
                data[slot] = doc
                    .get(slot)
                    .cloned()
                    .context("Draft is missing the selected animation asset")?;
                engine.service(
                    "adventure-motion-inspect",
                    &p.root,
                    Some(&json!({"data":campaign,"edits":[{"name":file,"after":data[slot]}]})),
                    &[],
                )?;
                Ok(json!({"data":data,"summary":d["summary"]}))
            } else {
                engine.service(
                    "adventure-inspect",
                    &p.root,
                    Some(&json!({"data":doc})),
                    &[],
                )?;
                Ok(json!({"data":doc,"summary":d["summary"]}))
            }
        }
        "explainRuleTrace" => Ok(d),
        _ => {
            let original = base(p);
            let mut next = original.clone();
            let mut descriptions = vec![];
            for change in array(&d, "changes")? {
                let path = field(change, "path")?;
                validate_path(&original, path, q)?;
                replace(
                    &mut next,
                    path,
                    serde_json::from_str(field(change, "value")?)?,
                )?;
                descriptions.push(field(change, "description")?);
            }
            check_tiles(&original, &next, q)?;
            let mut art = Vec::new();
            let requests = array(&d, "artRequests")?;
            ensure!(
                requests.len() <= 12,
                "Choose up to twelve artwork requests per proposal."
            );
            for request in requests {
                let name = field(request, "target")?;
                ensure!(
                    array(&p.snapshot, "assets")?.iter().any(|v| v == name),
                    "Choose an existing artwork target."
                );
                let bytes = fs::read(inside(&p.root, name)?)?;
                let (width, height, alpha) = artwork::dimensions(engine, p, name, &bytes)?;
                let mut row = request.clone();
                row["width"] = json!(width);
                row["height"] = json!(height);
                row["transparent"] = json!(alpha);
                art.push(row);
            }
            next["artRequests"] = json!(art);
            let mut scenery = json!({});
            let mut vectors = vec![];
            for row in d["scenery"].as_array().into_iter().flatten() {
                let name = field(row, "file")?;
                ensure!(
                    matches!(q["kind"].as_str(), Some("idea" | "room"))
                        && name
                            .strip_prefix("art/scenery/")
                            .and_then(|f| f.strip_suffix(".svg"))
                            .is_some_and(safe_name),
                    "Choose a valid scenery file for the room draft."
                );
                ensure!(
                    !inside(&p.root, name)?.exists() && scenery.get(name).is_none(),
                    "This scenery filename is in use. Choose a new filename."
                );
                let placed = next["documents"]
                    .as_object()
                    .into_iter()
                    .flat_map(|docs| docs.values())
                    .any(|doc| {
                        doc["world2d"]["entities"].as_array().is_some_and(|a| {
                            a.iter()
                                .any(|e| e["kind"] == "sprite" && e["texture"] == name)
                        })
                    });
                ensure!(placed, "Place proposed scenery in a room before applying.");
                let source = field(row, "source")?;
                ensure!(
                    source.len() <= 1_048_576 && vectors.len() < 24,
                    "The scenery draft is too large."
                );
                scenery[name] = json!(source);
                vectors.push(json!({"name":name,"source":source}));
            }
            if !vectors.is_empty() {
                engine.service(
                    "vector-inspect",
                    &p.root,
                    Some(&json!({"files":vectors})),
                    &[],
                )?;
            }
            next["sceneryArtwork"] = scenery;
            let old_levels = array(&original["config"], "levels")?;
            let updated_levels = array(&next["config"], "levels")?;
            ensure!(
                old_levels.iter().all(|row| updated_levels.contains(row)),
                "A proposal can add rooms while preserving each existing room ID and path."
            );
            if q["kind"] == "idea" {
                ensure!(
                    updated_levels.len() == 2
                        && updated_levels.iter().all(|r| next["documents"]
                            [r["id"].as_str().unwrap_or("")]["objects"]
                            .as_array()
                            .is_some_and(|objects| objects.iter().any(|o| o["kind"] == "door"
                                && o["targetLevel"] != r["id"]
                                && updated_levels
                                    .iter()
                                    .any(|other| other["id"] == o["targetLevel"])))),
                    "The concept needs two rooms connected by playable return doors."
                );
            }
            let rules_changed =
                next["rules"] != original["rules"] || next["scenarios"] != original["scenarios"];
            let changes = project_edits(p, &next, rules_changed)?;
            ensure!(
                !changes.is_empty(),
                "The proposal leaves the selected content unchanged."
            );
            progress("validating", "Validating the proposed changes");
            validated(engine, &p.root, changes)?;
            let id = uuid::Uuid::new_v4().to_string();
            let mut proposal = next;
            proposal["id"] = json!(id);
            proposal["kind"] = q["kind"].clone();
            proposal["baseHash"] = json!(revision(&original));
            proposal["base"] = original;
            proposal["model"] = json!(out.model);
            proposal["effort"] = json!(out.effort);
            proposal["summary"] = d["summary"].clone();
            proposal["changes"] = json!(descriptions);
            proposal["operations"] = d["changes"].clone();
            proposal["request"] = q.clone();
            proposal["rulesChanged"] = json!(rules_changed);
            if rules_changed {
                let results = engine.service("rule-scenarios", &p.root, Some(&proposal), &[])?;
                proposal["ruleResults"] = results["results"].clone();
                proposal["expectationChanges"] =
                    expectations(&proposal["base"]["scenarios"], &proposal["scenarios"]);
            }
            let mut cache = PREVIEWS.lock().unwrap();
            if cache.len() >= 80 {
                cache.pop_front();
            }
            cache.push_back((id, p.token.clone(), proposal.clone()));
            Ok(proposal)
        }
    }
}
