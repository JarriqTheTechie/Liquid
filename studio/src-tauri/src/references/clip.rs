use crate::project::field;
use anyhow::{bail, ensure, Context, Result};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

fn rows(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn strings(value: &Value) -> Vec<String> {
    rows(value)
        .iter()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}
fn event(value: &Value) -> bool {
    matches!(
        value.as_str(),
        Some(
            "clip.started"
                | "clip.paused"
                | "clip.resumed"
                | "clip.interrupted"
                | "clip.looped"
                | "clip.finished"
                | "frame.reached"
                | "marker.reached"
        )
    )
}

struct Binding {
    room: Option<String>,
    name: String,
    file: String,
    index: usize,
    controller: Option<String>,
    owns: bool,
    has_clip: bool,
}
struct Graph<'a> {
    files: &'a Value,
    scenes: &'a Value,
    source: &'a str,
    index: usize,
    rig: Option<&'a str>,
    from: &'a str,
    actors: Vec<Binding>,
}
impl Graph<'_> {
    fn visit(
        &mut self,
        file: &str,
        index: usize,
        room: Option<&str>,
        name: String,
        path: &mut Vec<String>,
    ) {
        let row = &self.files[file]["world2d"]["entities"][index];
        match row["kind"].as_str() {
            Some("scene_instance") => {
                let Some(scene) = row["scene_asset"].as_str() else {
                    return;
                };
                if self.scenes.get(scene).is_none() || path.iter().any(|f| f == scene) {
                    return;
                }
                path.push(scene.to_owned());
                for (child, entity) in rows(&self.files[scene]["world2d"]["entities"])
                    .iter()
                    .enumerate()
                {
                    let child_name = if child == 0 {
                        name.clone()
                    } else {
                        let suffix = entity["name"]
                            .as_str()
                            .map(str::to_owned)
                            .unwrap_or_else(|| child.to_string());
                        format!("{name}.{suffix}")
                    };
                    self.visit(scene, child, room, child_name, path);
                }
                path.pop();
            }
            Some("rig" | "sprite") => {
                let rig = row["rig"].as_str().filter(|s| !s.is_empty());
                let clips = rig.map_or(&row["clips"], |r| &self.files[r]["clips"]);
                self.actors.push(Binding {
                    room: room.map(str::to_owned),
                    name,
                    file: file.to_owned(),
                    index,
                    controller: row["animation_controller"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned),
                    owns: (file == self.source && index == self.index)
                        || (self.rig.is_some() && self.rig == rig),
                    has_clip: clips.get(self.from).is_some(),
                });
            }
            _ => {}
        }
    }
    fn candidates(&self, scope: &[String], refs: &[String]) -> Owners {
        Owners::from(self.actors.iter().filter(|actor| {
            actor.room.as_ref().is_some_and(|room| {
                (scope.is_empty() || scope.contains(room))
                    && (refs.is_empty()
                        || refs.contains(&actor.name)
                        || refs.contains(&format!("{room}/{}", actor.name)))
            })
        }))
    }
}
#[derive(Default, Clone, Copy)]
struct Owners {
    selected: bool,
    competing: bool,
}
impl Owners {
    fn from<'a>(items: impl Iterator<Item = &'a Binding>) -> Self {
        let mut group = Self::default();
        for item in items {
            group.selected |= item.owns;
            group.competing |= !item.owns && item.has_clip;
        }
        group
    }
    fn rewrite(self, label: &str) -> Result<bool> {
        ensure!(!(self.selected && self.competing),
            "{label} also uses this clip on another actor. Give those actors separate bindings first.");
        Ok(self.selected)
    }
}

fn conditions(test: &mut Value, actors: Owners, label: &str, from: &str, to: &str) -> Result<()> {
    for (field, literal) in [("left", "right"), ("right", "left")] {
        if test[field]["kind"] == "field"
            && test[field]["key"] == "clip"
            && test[literal]["kind"] == "literal"
            && test[literal]["value"] == from
            && actors.rewrite(label)?
        {
            test[literal]["value"] = to.into();
        }
    }
    if let Some(children) = test.get_mut("conditions").and_then(Value::as_array_mut) {
        for child in children {
            conditions(child, actors, label, from, to)?;
        }
    }
    Ok(())
}
type SequenceRooms = BTreeMap<String, Vec<String>>;
fn link(uses: &mut SequenceRooms, sequence: &Value, scope: &[String]) {
    if let Some(id) = sequence.as_str() {
        let rooms = uses.entry(id.to_owned()).or_default();
        for room in scope {
            if !rooms.contains(room) {
                rooms.push(room.clone());
            }
        }
    }
}
fn rules(
    graph: &Graph,
    sheet: &mut Value,
    rooms: &[String],
    to: &str,
    uses: &mut SequenceRooms,
) -> Result<()> {
    let Some(rules) = sheet.get_mut("rules").and_then(Value::as_array_mut) else {
        return Ok(());
    };
    for rule in rules {
        let label = format!("Rule {}", field(rule, "id")?);
        let when = &rule["when"];
        let refs = when["source"]
            .as_str()
            .filter(|name| !name.is_empty())
            .map(|s| vec![s.to_owned()])
            .unwrap_or_else(|| strings(&when["sources"]));
        let scope = if let Some(room) = rule["room"].as_str().filter(|room| !room.is_empty()) {
            vec![room.to_owned()]
        } else if !refs.is_empty() && refs.iter().all(|id| id.contains('/')) {
            refs.iter()
                .filter_map(|id| id.split_once('/').map(|(room, _)| room.to_owned()))
                .collect()
        } else {
            rooms.to_vec()
        };
        let actors = graph.candidates(&scope, &refs);
        if event(&when["event"]) {
            if when["filters"]["clip"] == graph.from && actors.rewrite(&label)? {
                rule["when"]["filters"]["clip"] = to.into();
            }
            if let Some(test) = rule.get_mut("if") {
                conditions(test, actors, &label, graph.from, to)?;
            }
        }
        for branch in ["then", "else"] {
            for action in rule
                .get_mut(branch)
                .and_then(Value::as_array_mut)
                .into_iter()
                .flatten()
            {
                match action["type"].as_str() {
                    Some("sequence.play") => link(uses, &action["target"], &scope),
                    Some("clip.play") if action["value"] == graph.from => {
                        if let Some(target) = action["target"].as_str() {
                            let room_scope = if target.contains('/') {
                                &[][..]
                            } else {
                                &scope[..]
                            };
                            if graph
                                .candidates(room_scope, &[target.to_owned()])
                                .rewrite(&label)?
                            {
                                action["value"] = to.into();
                            }
                        }
                    }
                    Some("event.emit")
                        if event(&action["target"])
                            && action["data"]["clip"] == graph.from
                            && actors.rewrite(&label)? =>
                    {
                        action["data"]["clip"] = to.into();
                    }
                    _ => {}
                }
            }
        }
    }
    Ok(())
}
fn story(graph: &Graph, story: &mut Value, to: &str, uses: &mut SequenceRooms) -> Result<()> {
    for (room, data) in story["rooms"].as_object().into_iter().flatten() {
        for item in rows(&data["interactions"]) {
            link(uses, &item["sequence"], std::slice::from_ref(room));
        }
    }
    for (id, cues) in story
        .get_mut("sequences")
        .and_then(Value::as_object_mut)
        .into_iter()
        .flatten()
    {
        for cue in cues.as_array_mut().into_iter().flatten() {
            if cue["kind"] == "animation" && cue["clip"] == graph.from {
                let actors = graph.candidates(
                    uses.get(id).map(Vec::as_slice).unwrap_or_default(),
                    &[field(cue, "target")?.to_owned()],
                );
                if actors.rewrite(&format!("Sequence {id}"))? {
                    cue["clip"] = to.into();
                }
            }
        }
    }
    let Some(combat) = story.get_mut("combat") else {
        return Ok(());
    };
    let encounters = combat.get("encounters").cloned().unwrap_or_default();
    for (id, fighter) in combat
        .get_mut("fighters")
        .and_then(Value::as_object_mut)
        .into_iter()
        .flatten()
    {
        let rooms = encounters
            .as_object()
            .into_iter()
            .flat_map(|m| m.values())
            .filter(|e| e["player"] == id.as_str() || e["rival"] == id.as_str())
            .filter_map(|e| e["room"].as_str().map(str::to_owned))
            .collect::<Vec<_>>();
        let actors = graph.candidates(
            &rooms,
            &[fighter["entity"].as_str().unwrap_or("player").to_owned()],
        );
        if !rooms.is_empty()
            && actors.selected
            && matches!(
                graph.from,
                "defeat"
                    | "hit"
                    | "evade"
                    | "crouch-guard"
                    | "guard"
                    | "crouch"
                    | "dash"
                    | "jump"
                    | "walk"
                    | "idle"
            )
        {
            bail!(
                "Combat plays the {} pose by name. Duplicate it to make a variation.",
                graph.from
            );
        }
        for (_, movement) in fighter
            .get_mut("moves")
            .and_then(Value::as_object_mut)
            .into_iter()
            .flatten()
        {
            let clip = movement["clip"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or(if movement["kind"] == "projectile" {
                    "throw"
                } else {
                    "attack"
                });
            if clip == graph.from && actors.rewrite(&format!("Fighter {id}"))? {
                movement["clip"] = to.into();
            }
        }
    }
    Ok(())
}
fn scenarios(graph: &Graph, scenarios: &mut Value, to: &str) -> Result<()> {
    for scenario in scenarios.as_array_mut().into_iter().flatten() {
        let label = format!("Scenario {}", field(scenario, "id")?);
        let mut room = scenario["room"].as_str().unwrap_or_default().to_owned();
        let mut actors = Owners::default();
        for step in scenario
            .get_mut("when")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            if let Some(next) = step["enterRoom"].as_str() {
                room = next.to_owned();
            }
            if step["event"].as_str().unwrap_or_default().is_empty() {
                continue;
            }
            actors = if event(&step["event"]) {
                let scope = [step["room"].as_str().unwrap_or(&room).to_owned()];
                let refs = step["source"]
                    .as_str()
                    .filter(|name| !name.is_empty())
                    .map(|s| vec![s.to_owned()])
                    .unwrap_or_default();
                graph.candidates(&scope, &refs)
            } else {
                Owners::default()
            };
            if step["data"]["clip"] == graph.from && actors.rewrite(&label)? {
                step["data"]["clip"] = to.into();
            }
        }
        for test in scenario
            .get_mut("then")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            conditions(test, actors, &label, graph.from, to)?;
        }
    }
    Ok(())
}

pub(super) fn rename(project: &Value, files: &Value, request: &Value) -> Result<Value> {
    let config = &project["config"];
    let levels = rows(&config["levels"]);
    let level = field(request, "level")?;
    let source = levels
        .iter()
        .find(|r| r["id"] == level)
        .and_then(|r| r["path"].as_str())
        .context("Choose a room in the project")?;
    let index = request["index"]
        .as_u64()
        .and_then(|i| usize::try_from(i).ok())
        .context("Choose an actor")?;
    let actor = &files[source]["world2d"]["entities"][index];
    ensure!(
        matches!(actor["kind"].as_str(), Some("rig" | "sprite"))
            && actor.get("name") == request.get("actor"),
        "The actor changed. Select its clip again."
    );
    let rig = if actor["kind"] == "rig" {
        actor["rig"].as_str().filter(|s| !s.is_empty())
    } else {
        None
    };
    let (from, to) = (field(request, "from")?, field(request, "to")?);
    let clips = rig
        .map_or(&actor["clips"], |r| &files[r]["clips"])
        .as_object()
        .context("Choose a clip on this actor")?;
    ensure!(
        clips.contains_key(from)
            && !clips.contains_key(to)
            && !to.is_empty()
            && to == to.trim()
            && !to.chars().any(|c| c < ' ')
            && !matches!(
                to,
                "__proto__"
                    | "constructor"
                    | "toString"
                    | "valueOf"
                    | "hasOwnProperty"
                    | "isPrototypeOf"
                    | "propertyIsEnumerable"
                    | "toLocaleString"
                    | "__defineGetter__"
                    | "__defineSetter__"
                    | "__lookupGetter__"
                    | "__lookupSetter__"
            ),
        "Choose an unused clip name."
    );
    let mut graph = Graph {
        files,
        scenes: &project["sceneAssets"],
        source,
        index,
        rig,
        from,
        actors: Vec::new(),
    };
    let mut room_ids = Vec::new();
    for level in levels {
        let file = field(level, "path")?;
        let room = field(level, "id")?;
        room_ids.push(room.to_owned());
        for (i, entity) in rows(&files[file]["world2d"]["entities"]).iter().enumerate() {
            graph.visit(
                file,
                i,
                Some(room),
                entity["name"].as_str().unwrap_or_default().to_owned(),
                &mut Vec::new(),
            );
        }
    }
    for (file, _) in project["sceneAssets"].as_object().into_iter().flatten() {
        for (i, entity) in rows(&files[file]["world2d"]["entities"]).iter().enumerate() {
            graph.visit(
                file,
                i,
                None,
                entity["name"].as_str().unwrap_or_default().to_owned(),
                &mut vec![file.clone()],
            );
        }
    }
    let mut next = files.clone();
    let mut controllers = BTreeSet::new();
    for binding in graph.actors.iter().filter(|a| a.owns) {
        if let Some(room) = &binding.room {
            let starter = &project["definition"];
            ensure!(
                !(starter["player"] == binding.name
                    && rows(&starter["clips"]).iter().any(|c| c == from)),
                "The starter uses the player clip named {from}. Duplicate it to make a variation."
            );
            if matches!(from, "idle" | "walk")
                && !binding.name.is_empty()
                && binding.controller.is_none()
            {
                let room_file = levels
                    .iter()
                    .find(|r| r["id"] == room.as_str())
                    .and_then(|r| r["path"].as_str())
                    .context("Missing actor room")?;
                ensure!(!rows(&files[room_file]["mechanics"]["enemies"]).iter().any(|e|e["entity"]==binding.name),
                    "This enemy plays {from} by name. Assign an animation controller before renaming it.");
            }
        }
        let entity = &mut next[&binding.file]["world2d"]["entities"][binding.index];
        if entity["initial_clip"] == from {
            entity["initial_clip"] = to.into();
        }
        if let Some(file) = &binding.controller {
            controllers.insert(file);
        }
    }
    for file in controllers {
        let group = Owners::from(
            graph
                .actors
                .iter()
                .filter(|a| a.controller.as_ref() == Some(file)),
        );
        for (_, state) in next
            .get_mut(file)
            .and_then(|doc| doc.get_mut("states"))
            .and_then(Value::as_object_mut)
            .into_iter()
            .flatten()
        {
            if state == from && group.rewrite(file)? {
                *state = to.into();
            }
        }
    }
    let mut uses = SequenceRooms::new();
    if config["rules"].as_str().is_some() {
        rules(&graph, &mut next["rules.json"], &room_ids, to, &mut uses)?;
    }
    story(&graph, &mut next["story.json"], to, &mut uses)?;
    scenarios(&graph, &mut next[".studio/rule-tests.json"], to)?;
    let ordered = clips
        .iter()
        .map(|(key, value)| {
            (
                if key == from {
                    to.to_owned()
                } else {
                    key.clone()
                },
                value.clone(),
            )
        })
        .collect();
    let document = if let Some(file) = rig {
        &mut next[file]
    } else {
        &mut next[source]["world2d"]["entities"][index]
    };
    document["clips"] = Value::Object(ordered);
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture() -> (Value, Value, Value) {
        let actor = json!({"kind":"rig","name":"hero","rig":"rigs/hero.json","animation_controller":"controllers/hero.json","initial_clip":"kick"});
        let condition =
            json!({"left":{"kind":"literal","value":"kick"},"right":{"kind":"field","key":"clip"}});
        let project = json!({"config":{"rules":"rules.json","levels":[{"id":"arena","path":"levels/arena.json"},{"id":"hall","path":"levels/hall.json"}]},
            "sceneAssets":{"scenes/cast.scene.json":true,"scenes/role.scene.json":true}});
        let files = json!({
            "levels/arena.json":{"world2d":{"entities":[actor]}},
            "levels/hall.json":{"world2d":{"entities":[{"kind":"scene_instance","name":"guest","scene_asset":"scenes/cast.scene.json"}]}},
            "scenes/cast.scene.json":{"world2d":{"entities":[{"kind":"scene_instance","name":"cast","scene_asset":"scenes/role.scene.json"}]}},
            "scenes/role.scene.json":{"world2d":{"entities":[{"kind":"node","name":"root"},actor]}},
            "rigs/hero.json":{"clips":{"kick":{"duration":1},"idle":{"duration":2}}},
            "controllers/hero.json":{"states":{"attack":"kick","plain":"idle"}},
            "rules.json":{"rules":[{"id":"repeat","when":{"event":"clip.finished","sources":["hall/guest.hero"],"filters":{"clip":"kick"}},
                "if":{"conditions":[condition]},"then":[{"type":"clip.play","target":"arena/hero","value":"kick"},{"type":"sequence.play","target":"guest-scene"}],
                "else":[{"type":"event.emit","target":"clip.resumed","data":{"clip":"kick"}},{"type":"text.show","value":"kick"}]}]},
            "story.json":{"sequences":{"guest-scene":[{"kind":"animation","target":"guest.hero","clip":"kick"}]},
                "combat":{"fighters":{"boxer":{"entity":"hero","moves":{"jab":{"clip":"kick","timeline":[1]}}}},
                "encounters":{"duel":{"room":"arena","player":"boxer","rival":"other"}}}},
            ".studio/rule-tests.json":[{"id":"flow","room":"arena","when":[{"enterRoom":"hall"},{"event":"clip.started","source":"guest.hero","data":{"clip":"kick"}}],"then":[condition]}]
        });
        let request = json!({"level":"arena","index":0,"actor":"hero","from":"kick","to":"strike"});
        (project, files, request)
    }
    #[test]
    fn native_rename_propagates_only_typed_references_and_preserves_clip_order() -> Result<()> {
        let (project, files, request) = fixture();
        let next = rename(&project, &files, &request)?;
        assert_eq!(
            next["rigs/hero.json"]["clips"]
                .as_object()
                .unwrap()
                .keys()
                .collect::<Vec<_>>(),
            ["strike", "idle"]
        );
        assert_eq!(
            next["rigs/hero.json"]["clips"]["strike"],
            files["rigs/hero.json"]["clips"]["kick"]
        );
        for (file, index) in [("levels/arena.json", 0), ("scenes/role.scene.json", 1)] {
            assert_eq!(
                next[file]["world2d"]["entities"][index]["initial_clip"],
                "strike"
            );
        }
        assert_eq!(next["controllers/hero.json"]["states"]["attack"], "strike");
        let rule = &next["rules.json"]["rules"][0];
        assert_eq!(rule["when"]["filters"]["clip"], "strike");
        assert_eq!(rule["if"]["conditions"][0]["left"]["value"], "strike");
        assert_eq!(rule["then"][0]["value"], "strike");
        assert_eq!(rule["else"][0]["data"]["clip"], "strike");
        assert_eq!(rule["else"][1]["value"], "kick");
        assert_eq!(
            next["story.json"]["sequences"]["guest-scene"][0]["clip"],
            "strike"
        );
        assert_eq!(
            next["story.json"]["combat"]["fighters"]["boxer"]["moves"]["jab"],
            json!({"clip":"strike","timeline":[1]})
        );
        let scenario = &next[".studio/rule-tests.json"][0];
        assert_eq!(scenario["when"][1]["data"]["clip"], "strike");
        assert_eq!(scenario["then"][0]["left"]["value"], "strike");
        Ok(())
    }
    #[test]
    fn ambiguous_bindings_and_reserved_poses_prevent_the_entire_rename() {
        let (mut project, mut files, request) = fixture();
        let foreign = json!({"kind":"sprite","name":"other","clips":{"kick":{}},"animation_controller":"controllers/hero.json"});
        files["levels/arena.json"]["world2d"]["entities"]
            .as_array_mut()
            .unwrap()
            .push(foreign);
        assert!(rename(&project, &files, &request)
            .unwrap_err()
            .to_string()
            .contains("controllers/hero.json also uses"));
        files["levels/arena.json"]["world2d"]["entities"][1]
            .as_object_mut()
            .unwrap()
            .remove("animation_controller");
        files["rules.json"]["rules"][0]["when"]
            .as_object_mut()
            .unwrap()
            .remove("sources");
        assert!(rename(&project, &files, &request)
            .unwrap_err()
            .to_string()
            .contains("Rule repeat also uses"));
        files["rules.json"]["rules"][0]["when"]["source"] = json!("hall/guest.hero");
        project["definition"] = json!({"player":"hero","clips":["kick"]});
        assert!(rename(&project, &files, &request)
            .unwrap_err()
            .to_string()
            .contains("starter uses the player clip"));
        assert_eq!(
            files["scenes/role.scene.json"]["world2d"]["entities"][1]["initial_clip"],
            "kick"
        );
    }
}
