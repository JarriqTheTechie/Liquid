use super::*;
fn fixture(starter: &str) -> Result<(tempfile::TempDir, Engine, Project)> {
    let engine = Engine::new()?;
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../engine/example")
        .join(starter);
    let temp = tempfile::tempdir()?;
    clone_tree(&source, temp.path())?;
    let catalog = engine.service("starters", &engine.resources, None, &["--include-empty"])?;
    let p = Project::open(temp.path(), &catalog)?;
    Ok((temp, engine, p))
}

#[test]
fn material_undo_checks_new_file_assignments_before_deleting() -> Result<()> {
    let (_temp, engine, p) = fixture("depot")?;
    let name = "materials/test.material.json";
    let id = transact(
        &p,
        vec![Edit::json(
            &p.root,
            name,
            &Value::Null,
            &json!({"format":"sprite-material-1"}),
        )?
        .unwrap()],
    )?;
    let path = inside(&p.root, "levels/dispatch.json")?;
    let original = read(&path)?;
    let mut changed = original.clone();
    changed["world2d"]["camera"]["effects"] = json!([name]);
    write_json(&path, &changed)?;
    let request = json!({"id":id});
    let error = material::command(&engine, &p, "materialUndo", &request).unwrap_err();
    assert!(error
        .to_string()
        .contains("Remove this material from levels/dispatch.json"));
    assert!(inside(&p.root, name)?.exists());
    write_json(&path, &original)?;
    let result = material::command(&engine, &p, "materialUndo", &request)?;
    assert!(result["document"].is_null());
    assert!(!inside(&p.root, name)?.exists());
    Ok(())
}
#[test]
fn first_rule_save_inspects_modified_and_unchanged_rooms_together() -> Result<()> {
    let (_temp, engine, mut p) = fixture("depot")?;
    let mut rules = p.snapshot["rules"].clone();
    rules["variables"] =
        json!([{"id":"count","name":"Count","type":"int","scope":"project","default":0}]);
    let mut room = p.snapshot["documents"]["dispatch"].clone();
    room["name"] = json!("The loading bay");
    let q = json!({"rules":rules,"scenarios":[],"revision":p.snapshot["ruleRevision"],"documents":{"dispatch":room}});
    let result = save_rules(&engine, &mut p, &q)?;
    assert_eq!(result["project"]["rules"]["variables"][0]["id"], "count");
    assert_eq!(
        p.snapshot["documents"]["dispatch"]["name"],
        "The loading bay"
    );
    assert!(p.snapshot["documents"]["sorting"].is_object());
    Ok(())
}
#[test]
fn draft_commit_is_atomic_when_a_later_asset_conflicts() -> Result<()> {
    let (_temp, _engine, p) = fixture("bellhop")?;
    let old_contents = text_file(&p.root, "game.json")?.unwrap();
    let edits = vec![
        Edit {
            name: "game.json".into(),
            before: Some(old_contents.clone()),
            after: Some("{}".into()),
        },
        Edit {
            name: "rules.json".into(),
            before: Some("older data".into()),
            after: Some("{}".into()),
        },
    ];
    assert!(transact(&p, edits).is_err());
    assert_eq!(
        text_file(&p.root, "game.json")?.as_deref(),
        Some(old_contents.as_str())
    );
    assert!(!inside(&p.root, ".studio/tauri-edits.json")?.exists());
    Ok(())
}
#[test]
fn project_history_preserves_bytes_and_rejects_external_writes() -> Result<()> {
    let (_temp, _engine, mut p) = fixture("bellhop")?;
    let name = "game.json";
    let original = text_file(&p.root, name)?;
    let mut next = p.snapshot["config"].clone();
    next["title"] = json!("Changed from inspector");
    let edit = Edit::json(&p.root, name, &p.snapshot["config"], &next)?.unwrap();
    let undo_id = transact(&p, vec![edit])?;
    refreshed(&mut p, &Value::Null)?;
    assert_eq!(p.snapshot["name"], "Changed from inspector");
    let (redo, _) = undo(&p, &undo_id)?;
    assert_eq!(text_file(&p.root, name)?, original);
    let (undo_again, _) = undo(&p, &redo)?;
    let external = json!({"version":42});
    write_json(&inside(&p.root, name)?, &external)?;
    assert!(undo(&p, &undo_again).is_err());
    assert_eq!(read(&inside(&p.root, name)?)?, external);
    Ok(())
}
#[test]
fn artwork_state_and_pixels_round_trip_in_one_edit() -> Result<()> {
    let (_temp, _engine, p) = fixture("bellhop")?;
    let path = "art/example-test.png";
    let mut edits = vec![files::binary_edit(&p.root, path, None, Some(&[8, 0, 35, 255]))?.unwrap()];
    let old = optional(&p.root, ".studio/art.json", Value::Null)?;
    add_json(
        &p.root,
        &mut edits,
        ".studio/art.json",
        &old,
        &json!({"active":{path:"test"}}),
    )?;
    let undo_id = transact(&p, edits)?;
    assert_eq!(fs::read(inside(&p.root, path)?)?, [8, 0, 35, 255]);
    let (redo, _) = undo(&p, &undo_id)?;
    assert!(!inside(&p.root, path)?.is_file());
    undo(&p, &redo)?;
    assert!(inside(&p.root, path)?.is_file());
    Ok(())
}
#[test]
fn undo_restores_deleted_room_selection_and_redo_checks_new_references() -> Result<()> {
    let (_temp, engine, mut p) = fixture("depot")?;
    let mut room = p.snapshot["documents"]["sorting"].clone();
    room["id"] = json!("annex");
    let mut config = p.snapshot["config"].clone();
    config["levels"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"annex","path":"levels/annex.json"}));
    let mut edits = p.config_edits(&config)?;
    add_json(
        &p.root,
        &mut edits,
        "levels/annex.json",
        &Value::Null,
        &room,
    )?;
    files::commit(&p.root, edits)?;
    refreshed(&mut p, &json!({"level":"annex"}))?;
    let review = crate::references::room(
        &engine,
        &mut p,
        "inspectRoomDeletion",
        &json!({"room":"annex"}),
    )?;
    assert_eq!(review["blockers"], json!([]));
    let deleted = crate::references::room(
        &engine,
        &mut p,
        "deleteRoom",
        &json!({"room":"annex","fingerprint":review["fingerprint"]}),
    )?;
    assert_eq!(deleted["project"]["activeLevel"], "sorting");
    let restored = undo_project(
        &engine,
        &mut p,
        &json!({"id":deleted["undoId"],"level":"dispatch"}),
    )?;
    assert_eq!(restored["project"]["activeLevel"], "annex");
    let preset = inside(&p.root, ".studio/story-presets.json")?;
    write_json(&preset, &json!([{"id":"external","room":"annex"}]))?;
    let redo = json!({"id":restored["undoId"],"level":"dispatch"});
    assert!(undo_project(&engine, &mut p, &redo).is_err());
    assert!(inside(&p.root, "levels/annex.json")?.is_file());
    fs::remove_file(preset)?;
    let deleted_again = undo_project(&engine, &mut p, &redo)?;
    assert_eq!(deleted_again["project"]["activeLevel"], "sorting");
    Ok(())
}
#[test]
fn adventure_edits_survive_reopen_in_the_original_format() -> Result<()> {
    let (_temp, engine, mut p) = fixture("adventure")?;
    let mut data = p.snapshot["adventure"]["data"].clone();
    data["settings"]["campaignTitle"] = json!("Native edit");
    let request = json!({"data":data,"revision":p.snapshot["adventure"]["revision"]});
    let result = adventure(&engine, &mut p, &request)?;
    assert_eq!(result["data"], data);
    let persisted = read(&inside(&p.root, "campaign.json")?)?;
    assert_eq!(persisted["settings"]["campaignTitle"], "Native edit");
    assert!(persisted.get("projectInputs").is_none());
    Ok(())
}
#[test]
fn renaming_an_object_keeps_unrelated_text_and_supports_undo() -> Result<()> {
    let (_temp, engine, mut p) = fixture("bellhop")?;
    let room = p.snapshot["activeLevel"].as_str().unwrap().to_owned();
    let i = 0;
    let id = p.snapshot["documents"][&room]["objects"][i]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let previous = p.snapshot["documents"][&room].clone();
    let mut rules = p.snapshot["rules"].clone();
    // A hook's human-readable name happens to equal the source reference.
    rules["groups"] = json!([{"id":"group","name":format!("{room}/{id}")}]);
    write_json(&inside(&p.root, "rules.json")?, &rules)?;
    let mut cfg = p.snapshot["config"].clone();
    cfg["rules"] = json!("rules.json");
    write_json(&inside(&p.root, "game.json")?, &cfg)?;
    refreshed(&mut p, &json!({}))?;
    let q = json!({"room":room,"level":room,"id":id,"newId":"renamed-object","revision":p.snapshot["ruleRevision"]});
    let out = rule_objects::retarget(&engine, &mut p, &q)?;
    assert_eq!(
        out["project"]["documents"][&room]["objects"][i]["id"],
        "renamed-object"
    );
    assert_eq!(
        out["project"]["rules"]["groups"][0]["name"],
        format!("{room}/{id}")
    );
    let key = format!("{room}/{id}");
    assert_eq!(
        out["project"]["rules"]["aliases"][key],
        format!("{room}/renamed-object")
    );
    undo(&p, field(&out, "undoId")?)?;
    assert_eq!(
        read(&inside(&p.root, field(&cfg["levels"][0], "path")?)?)?,
        previous
    );
    Ok(())
}
