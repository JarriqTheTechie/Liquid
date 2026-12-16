use crate::{
    files::{inside, read, write_json},
    project::Project,
};
use anyhow::Result;
use serde_json::{json, Value};
use std::fs;

#[test]
fn old_room_scripts_rigs_and_shared_tiles_survive_reopen() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let root = dunce::canonicalize(temp.path())?;
    let catalog = json!([{"id":"bellhop"}]);
    let config = json!({"title":"Custom Bellhop","settings":{"speed":100,"jump":125,"gravity":600,"acceleration":800,"airAcceleration":300,"custom":27},"startLevel":"a","levels":[{"id":"a","path":"levels/a.json"},{"id":"b","path":"levels/b.json"}],"x-custom":{"format":3}});
    write_json(&root.join("game.json"), &config)?;
    let script = "def customise():\n    return 76\n";
    fs::write(root.join("main.py"), script)?;
    let old = json!({"tiles":[{"id":1,"collision":"solid"}]});
    let set = "tilesets/shared.json";
    write_json(&inside(&root, set)?, &old)?;
    for id in ["a", "b"] {
        write_json(
            &root.join(format!("levels/{id}.json")),
            &json!({"id":id,"version":16,"name":id,"world2d":{"entities":[{"tileset_source":set,"tileset":old}]},"objects":[]}),
        )?;
    }
    let rig = "rigs/custom.json";
    write_json(
        &inside(&root, rig)?,
        &json!({"version":1,"bones":[],"parts":[{"region":{"width":12,"height":7}}],"clips":{"idle":{}}}),
    )?;
    let mut p = Project::open(&root, &catalog)?;
    assert_eq!(p.snapshot["config"]["starter"], "bellhop");
    assert!(p.snapshot["config"]["settings"].get("speed").is_none());
    assert_eq!(
        p.snapshot["rigs"][rig]["parts"][0]["size"],
        json!({"x":12,"y":7})
    );
    let mut updated = p.snapshot["config"].clone();
    updated["movementPresets"]["Bellhop"]["speed"] = json!(177);
    let new = json!({"tiles":[{"id":1,"collision":"top"}]});
    let before = &p.snapshot["rigs"][rig];
    let mut after = before.clone();
    after["parts"][0]["layer"] = json!(2);
    let request = json!({"level":"a","document":p.snapshot["document"],"config":updated,"tileSetChanges":[{"name":set,"before":old,"after":new}],"rigChanges":[{"name":rig,"before":before,"after":after}]});
    p.save_room(&request)?;
    let disk = read(&root.join("game.json"))?;
    assert_eq!(disk["settings"]["speed"], 177);
    assert_eq!(disk["settings"]["custom"], 27);
    assert_eq!(disk["x-custom"], config["x-custom"]);
    assert_eq!(fs::read_to_string(root.join("main.py"))?, script);
    let p = Project::open(&root, &catalog)?;
    for id in ["a", "b"] {
        assert_eq!(
            read(&root.join(format!("levels/{id}.json")))?["world2d"]["entities"][0]["tileset"],
            new
        );
        assert_eq!(
            p.snapshot["documents"][id]["world2d"]["entities"][0]["tileset"],
            new
        );
    }
    assert_eq!(p.snapshot["rigs"][rig]["parts"][0]["layer"], 2);
    Ok(())
}
#[test]
fn cannot_remove_a_tileset_used_in_another_room() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let root = dunce::canonicalize(temp.path())?;
    let mut cfg: Value =
        serde_json::from_str(include_str!("../../../engine/example/depot/game.json"))?;
    cfg["levels"] = json!([{"id":"a","path":"levels/a.json"},{"id":"b","path":"levels/b.json"}]);
    cfg["startLevel"] = json!("a");
    write_json(&root.join("game.json"), &cfg)?;
    let set = "tilesets/test.json";
    let value = json!({"tiles":[]});
    write_json(&inside(&root, set)?, &value)?;
    for id in ["a", "b"] {
        let entities = if id == "b" {
            json!([{"tileset_source":set}])
        } else {
            json!([])
        };
        write_json(
            &root.join(format!("levels/{id}.json")),
            &json!({"id":id,"version":16,"world2d":{"entities":entities}}),
        )?;
    }
    let mut p = Project::open(&root, &json!([{"id":"depot"}]))?;
    assert!(p.save_room(&json!({"level":"a","document":p.snapshot["document"],"tileSetChanges":[{"name":set,"before":value,"after":null}]})).is_err());
    assert_eq!(read(&inside(&root, set)?)?, value);
    Ok(())
}
