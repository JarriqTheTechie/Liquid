use crate::{
    files::{inside, Edit},
    project::field,
};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, fs, path::Path};

const LEGACY_FIELDS: [&str; 5] = [
    "speed",
    "jump",
    "gravity",
    "acceleration",
    "airAcceleration",
];
const PLATFORM_FIELDS: [&str; 10] = [
    "speed",
    "jump",
    "gravity",
    "acceleration",
    "airAcceleration",
    "braking",
    "releaseSpeed",
    "maxFallSpeed",
    "jumpBuffer",
    "coyoteTime",
];

pub fn config(root: &Path, stored: &Value) -> Result<Value> {
    let mut next = stored.clone();
    let starter = stored["starter"].as_str().unwrap_or("bellhop");
    if starter == "adventure" {
        return Ok(next);
    }
    next["starter"] = json!(starter);
    if starter == "bellhop" && next["movementPresets"].is_null() && next["movementPreset"].is_null()
    {
        let template: Value =
            serde_json::from_str(include_str!("../../../engine/example/bellhop/game.json"))?;
        let mut preset = template["movementPresets"]["Bellhop"].clone();
        for key in LEGACY_FIELDS {
            preset[key] = stored["settings"][key].clone();
        }
        next["movementPresets"] = json!({"Bellhop":preset});
        next["movementPreset"] = json!("Bellhop");
    }
    let presets = next["movementPresets"]
        .as_object()
        .context("The project needs movement presets")?;
    ensure!(
        presets.contains_key(field(&next, "movementPreset")?),
        "Choose an active movement preset"
    );
    let topdown =
        starter == "depot" || starter == "empty-2d" && next["movementFamily"] != "platformer";
    let fields: &[&str] = if topdown {
        &["speed", "acceleration", "braking"]
    } else {
        &PLATFORM_FIELDS
    };
    for (name, values) in presets {
        ensure!(!name.trim().is_empty(), "Name each movement preset");
        for &key in fields {
            ensure!(
                values[key].as_f64().is_some_and(|n| n > 0.0
                    || n == 0.0 && matches!(key, "jumpBuffer" | "coyoteTime" | "releaseSpeed")),
                "Invalid {key} in {name}"
            );
        }
    }
    if next["settings"].is_null() {
        next["settings"] = json!({});
    }
    let settings = next["settings"]
        .as_object_mut()
        .context("Invalid movement settings")?;
    for key in LEGACY_FIELDS {
        settings.shift_remove(key);
    }
    ensure!(
        next.get("artProfile").is_none()
            || matches!(
                next["artProfile"].as_str(),
                Some("pixel-art" | "hand-painted" | "vector")
            ),
        "Choose a supported art profile"
    );
    let rooms = next["levels"].as_array().context("Missing room list")?;
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    for room in rooms {
        let id = field(room, "id")?;
        let path = field(room, "path")?;
        ensure!(
            !id.trim().is_empty()
                && ids.insert(id)
                && names.insert(path.to_lowercase())
                && path.starts_with("levels/")
                && path.ends_with(".json")
                && path.split('/').count() == 2,
            "Rooms need unique IDs and files under levels/"
        );
        inside(root, path)?;
    }
    ensure!(
        ids.contains(field(&next, "startLevel")?),
        "Choose a starting room from this project"
    );
    ensure!(
        next.get("rules").is_none() || next["rules"] == "rules.json",
        "Use rules.json for the project rule sheet"
    );
    for path in next["art"]
        .as_object()
        .into_iter()
        .flat_map(|art| art.values())
    {
        let path = path.as_str().context("Invalid artwork path")?;
        inside(root, path)?;
    }
    Ok(next)
}

// Legacy releases identify stock scripts by their LF-normalized digest. Only upgrade a complete known set.
type Adapter = (&'static str, &'static str, &'static [&'static str]);
const BELLHOP: &[Adapter] = &[
    (
        "campaign.py",
        include_str!("../../../engine/example/bellhop/campaign.py"),
        &[
            "5a5afbf6d3a5ffbbdd224a7f8ae9d9ff1f0cfd488151c5fcd8cbf01acecd6ea4",
            "494c4a341fdf2daca12862fcc1635546a3cf6791023699c17029500738b611c3",
            "9617e32c52e083e60ec73b3d16e17bfb4af38d1d3225a7da9b76404c6dd42d31",
        ],
    ),
    (
        "game.py",
        include_str!("../../../engine/example/bellhop/game.py"),
        &[
            "e3d28ab2db23fe4db4297a1370483bb0603060800567b82986bde9fb95219754",
            "7f5f55460a4d75d76960e4e65f8053aad876d941d934f1e52ad8a255b5caca41",
        ],
    ),
    (
        "main.py",
        include_str!("../../../engine/example/bellhop/main.py"),
        &[
            "68f656126f790169ba79fec568aec30618e53dae940aa70da20a015bc175d3a2",
            "0327b1dab7312ce9d5b0e390ecf216ebbc93aeb65a4b78348df599fae428852d",
        ],
    ),
    (
        "presentation.py",
        include_str!("../../../engine/example/bellhop/presentation.py"),
        &[
            "c6fc685ba82c3f213456524e4afef33d468bc13308b3d748738cd6a049af0f6f",
            "58c688946291c319562f1d804f63939352a9899aac6fa70245cde69f3b1f67c2",
            "2e2b4f266bf3d54175d70893b33f1e157d9742ce019c396d119bc5a037c338eb",
        ],
    ),
];
const DEPOT: &[Adapter] = &[(
    "main.py",
    include_str!("../../../engine/example/depot/main.py"),
    &["09942e37b38afdc0bf649d73a25cb890a0214db28668e5d452fb0e0d6fac6727"],
)];
pub fn migration(root: &Path, stored: &Value) -> Result<Option<Vec<Edit>>> {
    script_updates(root, stored, false)
}
fn script_updates(root: &Path, stored: &Value, enabling_rules: bool) -> Result<Option<Vec<Edit>>> {
    let starter = stored["starter"].as_str();
    if matches!(starter, Some("adventure" | "empty-2d")) {
        return Ok(Some(vec![]));
    }
    if let Some(expected) = match starter {
        Some("sideview") => Some(include_str!("../../../engine/example/sideview/main.py")),
        Some("sideview-action") => Some(include_str!(
            "../../../engine/example/sideview_action/main.py"
        )),
        Some("platformfighter") => Some(include_str!(
            "../../../engine/example/platformfighter/main.py"
        )),
        _ => None,
    } {
        let current = fs::read_to_string(inside(root, "main.py")?).ok();
        return Ok(current
            .filter(|v| v.replace("\r\n", "\n") == expected.replace("\r\n", "\n"))
            .map(|_| vec![]));
    }
    if !enabling_rules
        && starter.is_some()
        && stored["movementPresets"].is_object()
        && stored["settings"].get("speed").is_none()
    {
        return Ok(Some(vec![]));
    }
    let mut edits = Vec::new();
    for &(name, expected, known) in if starter == Some("depot") {
        DEPOT
    } else {
        BELLHOP
    } {
        let path = inside(root, name)?;
        if !path.is_file() {
            return Ok(None);
        }
        let old = fs::read_to_string(path)?;
        let normalized = old.replace("\r\n", "\n");
        if normalized == expected.replace("\r\n", "\n") {
            continue;
        }
        let hash = format!("{:x}", Sha256::digest(normalized.as_bytes()));
        if !known.contains(&hash.as_str()) {
            return Ok(None);
        }
        edits.push(Edit {
            name: name.into(),
            before: Some(old),
            after: Some(expected.into()),
        });
    }
    Ok(Some(edits))
}
pub fn saved_config(root: &Path, stored: &Value, next: &Value) -> Result<(Value, Vec<Edit>)> {
    let mut out = config(root, next)?;
    ensure!(
        out["starter"].as_str() == Some(stored["starter"].as_str().unwrap_or("bellhop")),
        "Cannot change the runtime of an existing project"
    );
    let enabling_rules = stored["rules"].is_null() && out["rules"] == "rules.json";
    if let Some(edits) = script_updates(root, stored, enabling_rules)? {
        if enabling_rules {
            out["rulesAdapter"] = json!(1);
        }
        return Ok((out, edits));
    }
    let active = out["movementPresets"][field(&out, "movementPreset")?].clone();
    for key in LEGACY_FIELDS {
        if let Some(value) = active.get(key) {
            out["settings"][key] = value.clone();
        }
    }
    Ok((out, vec![]))
}

// These controller bindings were introduced after the first movement presets.
// Upgrade only identified stock tick loops when a room actually uses a controller.
pub fn controller_adapters<'a>(
    root: &Path,
    starter: &str,
    documents: impl Iterator<Item = &'a Value>,
    edits: &mut Vec<Edit>,
) -> Result<()> {
    let bound = documents
        .flat_map(|doc| doc["world2d"]["entities"].as_array().into_iter().flatten())
        .any(|actor| actor["animation_controller"].is_string());
    if !bound {
        return Ok(());
    }
    let candidates: &[(&str, &str, &str)] = match starter {
        "bellhop" => &[
            (
                "game.py",
                BELLHOP[1].1,
                "7152707266d62d6fb7dffb9434a70b63bddb0879ac8a55067b60cfa3196b4169",
            ),
            (
                "main.py",
                BELLHOP[2].1,
                "de3578fd4fe93c6890961754a8e79d465cebb21b8d838ec14c9e8478537482d3",
            ),
            (
                "presentation.py",
                BELLHOP[3].1,
                "5e759ea51178ba9d0ce59c1e33eadb397a1e115fdc8a47753496924853932e7d",
            ),
        ],
        "depot" => &[(
            "main.py",
            DEPOT[0].1,
            "12cd23032cfc9f0b9c70f5148954494c7f17f14ff5d8b60d42eb34d61760ef7d",
        )],
        _ => return Ok(()),
    };
    let mut adapters = vec![];
    for &(name, current, known) in candidates {
        if edits.iter().any(|e| e.name == name) {
            continue;
        }
        let path = inside(root, name)?;
        if !path.is_file() {
            return Ok(());
        }
        let old = fs::read_to_string(path)?;
        let lf = old.replace("\r\n", "\n");
        if lf == current.replace("\r\n", "\n") {
            continue;
        }
        if format!("{:x}", Sha256::digest(lf.as_bytes())) != known {
            return Ok(());
        }
        adapters.push(Edit {
            name: name.into(),
            before: Some(old),
            after: Some(current.into()),
        });
    }
    edits.extend(adapters);
    Ok(())
}
