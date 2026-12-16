use super::*;
struct Rename<'a> {
    old: String,
    new: Option<String>,
    catalog: &'a Value,
}
impl Rename<'_> {
    fn string(&self, value: &mut Value) -> Result<()> {
        if value == &self.old {
            *value = json!(self
                .new
                .as_ref()
                .context("This object is referenced. Choose a replacement before deleting it.")?);
        }
        Ok(())
    }
    fn strings(&self, vals: Option<&mut Value>) -> Result<()> {
        if let Some(values) = vals.and_then(Value::as_array_mut) {
            let mut seen = std::collections::HashSet::new();
            for v in values.iter_mut() {
                self.string(v)?;
            }
            values.retain(|v| seen.insert(v.to_string()));
        }
        Ok(())
    }
    fn payload(&self, fields: Option<&Value>, data: Option<&mut Value>) -> Result<()> {
        if let Some(obj) = data.and_then(Value::as_object_mut) {
            for (name, kind) in fields.and_then(Value::as_object).into_iter().flatten() {
                if kind == "object" {
                    if let Some(v) = obj.get_mut(name) {
                        self.string(v)?;
                    }
                }
            }
        }
        Ok(())
    }
    fn event(&self, node: &mut Value) -> Result<()> {
        if let Some(v) = node.get_mut("source") {
            self.string(v)?;
        }
        self.strings(node.get_mut("sources"))?;
        let spec = self.catalog["catalog"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|row| row["id"] == node["event"])
            .map(|r| &r["payload"]);
        for key in ["filters", "data"] {
            self.payload(spec, node.get_mut(key))?;
        }
        Ok(())
    }
    fn condition(&self, node: &mut Value) -> Result<()> {
        if let Some(children) = node.get_mut("conditions").and_then(Value::as_array_mut) {
            for child in children {
                self.condition(child)?;
            }
        }
        for key in ["left", "right"] {
            if let Some(v) = node.get_mut(key) {
                if matches!(
                    v["kind"].as_str(),
                    Some("enabled" | "door" | "inside" | "switch" | "collected")
                ) {
                    if let Some(k) = v.get_mut("key") {
                        self.string(k)?;
                    }
                }
                self.strings(v.get_mut("sources"))?;
            }
        }
        Ok(())
    }
    fn state(&self, node: &mut Value) -> Result<()> {
        for key in [
            "doors", "enabled", "visible", "switches", "objects", "tags", "zones",
        ] {
            if let Some(map) = node.get_mut(key).and_then(Value::as_object_mut) {
                if let Some(val) = map.remove(&self.old) {
                    let dest = self
                        .new
                        .as_ref()
                        .context("Choose a replacement for this referenced object")?;
                    ensure!(
                        map.get(dest).is_none_or(|v| v == &val),
                        "These objects have different initial or scenario values."
                    );
                    map.insert(dest.clone(), val);
                }
            }
        }
        self.strings(node.get_mut("collected"))
    }
}
pub fn retarget(engine: &Engine, p: &mut Project, q: &Value) -> Result<Value> {
    let room = field(q, "room")?;
    let id = field(q, "id")?;
    let remove = q["remove"] == true;
    let mut docs = p.snapshot["documents"].clone();
    let rows = array(&docs[room], "objects")?;
    let prev = rows
        .iter()
        .find(|o| o["id"] == id)
        .context("Choose an existing object")?
        .clone();
    let old = format!("{room}/{id}");
    let mut target_room = room.to_owned();
    let mut target_id = String::new();
    let new = if remove {
        if let Some(dest) = q["replacement"].as_str().filter(|s| !s.is_empty()) {
            let (r, o) = dest
                .split_once('/')
                .context("Choose an object replacement")?;
            ensure!(
                dest != old
                    && array(&docs[r], "objects")?
                        .iter()
                        .any(|v| v["id"] == o && v["kind"] == prev["kind"]),
                "Choose another object of the same kind."
            );
            target_room = r.into();
            target_id = o.into();
            Some(dest.into())
        } else {
            None
        }
    } else {
        let to = field(q, "newId")?;
        ensure!(
            !to.trim().is_empty()
                && !to.contains(['/', '\\'])
                && !to.chars().any(char::is_control)
                && !rows.iter().any(|r| r["id"] == to),
            "Choose an unused object ID."
        );
        target_id = to.into();
        Some(format!("{room}/{to}"))
    };
    ensure!(
        q["revision"] == p.snapshot["ruleRevision"],
        "Rules changed since review."
    );
    let catalog = engine.service("rule-inspect", &p.root, Some(&json!({})), &[])?;
    let remap = Rename {
        old,
        new,
        catalog: &catalog,
    };
    let mut rules = p.snapshot["rules"].clone();
    let mut scenarios = p.snapshot["scenarios"].clone();
    remap.state(&mut rules["initial"])?;
    let hooks = rules["hooks"].clone();
    for r in rules["rules"].as_array_mut().context("Invalid rules")? {
        remap.event(&mut r["when"])?;
        if let Some(cond) = r.get_mut("if") {
            remap.condition(cond)?;
        }
        for branch in ["then", "else"] {
            for action in r
                .get_mut(branch)
                .and_then(Value::as_array_mut)
                .into_iter()
                .flatten()
            {
                let kind = action["type"].as_str().unwrap_or("").to_owned();
                if catalog["actions"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|a| a["id"] == kind && a["target"] == "object")
                    || ["door.", "object.", "hazard.", "switch.", "clip."]
                        .iter()
                        .any(|prefix| kind.starts_with(prefix))
                {
                    if let Some(v) = action.get_mut("target") {
                        remap.string(v)?;
                    }
                }
                let spec = if kind == "event.emit" {
                    catalog["catalog"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .find(|s| s["id"] == action["target"])
                } else if kind == "custom.call" {
                    hooks
                        .as_array()
                        .into_iter()
                        .flatten()
                        .find(|s| s["id"] == action["target"] && s["kind"] == "action")
                } else {
                    None
                };
                remap.payload(spec.map(|r| &r["payload"]), action.get_mut("data"))?;
            }
        }
    }
    for scenario in scenarios.as_array_mut().context("Invalid scenarios")? {
        if let Some(given) = scenario.get_mut("given") {
            remap.state(given)?;
        }
        for step in scenario
            .get_mut("when")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            remap.event(step)?;
        }
        for step in scenario
            .get_mut("then")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            remap.condition(step)?;
        }
    }
    if prev["kind"] == "arrival" {
        for doc in docs.as_object_mut().unwrap().values_mut() {
            for o in doc["objects"].as_array_mut().into_iter().flatten() {
                if o["kind"] == "door" && o["targetLevel"] == room && o["targetArrival"] == id {
                    ensure!(
                        remap.new.is_some(),
                        "Choose a replacement arrival for the linked door"
                    );
                    o["targetLevel"] = json!(target_room);
                    o["targetArrival"] = json!(target_id);
                }
            }
        }
    }
    let objects = docs[room]["objects"].as_array_mut().unwrap();
    if remove {
        objects.retain(|o| o["id"] != id);
    } else {
        objects.iter_mut().find(|o| o["id"] == id).unwrap()["id"] = json!(target_id);
    }
    let linked = p.snapshot["config"]["rules"].is_string();
    if let Some(aliases) = rules["aliases"].as_object_mut() {
        aliases.retain(|_, v| {
            if v == &remap.old {
                if let Some(dest) = &remap.new {
                    *v = json!(dest);
                    true
                } else {
                    false
                }
            } else {
                true
            }
        });
    }
    if linked {
        if let Some(dest) = &remap.new {
            if rules["aliases"].is_null() {
                rules["aliases"] = json!({});
            }
            let aliases = rules["aliases"]
                .as_object_mut()
                .context("Invalid rule aliases")?;
            aliases.remove(dest);
            aliases.insert(remap.old, json!(dest));
        }
    }
    let request = json!({"documents":docs,"rules":rules,"scenarios":scenarios,"level":q["level"]});
    let check = engine.service("rule-inspect", &p.root, Some(&request), &[])?;
    let id = transact(p, project_edits(p, &request, linked)?)?;
    let snap = refreshed(p, q)?;
    Ok(
        json!({"undoId":id,"revision":snap["ruleRevision"],"project":snap,"problems":check["problems"]}),
    )
}
