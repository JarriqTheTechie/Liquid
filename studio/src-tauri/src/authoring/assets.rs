use super::*;
use base64::{engine::general_purpose::STANDARD, Engine as Base64};
pub fn command(engine: &Engine, p: &mut Project, cmd: &str, q: &Value) -> Result<Value> {
    match cmd {
        "importRuleTemplate"
        | "exportRuleTemplate"
        | "importController"
        | "exportController"
        | "importMovementPreset"
        | "exportMovementPreset" => {
            let (label, key) = if cmd.ends_with("Controller") {
                ("Animation controller", "graph")
            } else if cmd.ends_with("MovementPreset") {
                ("Movement preset", "preset")
            } else {
                ("Rule template", "template")
            };
            let dialog = rfd::FileDialog::new().add_filter(label, &["json"]);
            let imported = cmd.starts_with("import");
            let path = if imported {
                dialog.set_title(format!("Import {label}")).pick_file()
            } else {
                dialog
                    .set_title(format!("Export {label}"))
                    .set_file_name(format!("{}.json", q[key]["name"].as_str().unwrap_or(label)))
                    .save_file()
            };
            let Some(path) = path else {
                return Ok(Value::Null);
            };
            let data = if imported {
                read(&path)?
            } else {
                q[key].clone()
            };
            if key == "graph" {
                engine.service(
                    "animation-validate",
                    &p.root,
                    Some(&json!({"items":[{"name":label,"graph":data,"clips":q["clips"]}]})),
                    &[],
                )?;
            }
            if key == "preset" {
                ensure!(
                    data["name"].as_str().is_some_and(|s| !s.trim().is_empty())
                        && data["values"]
                            .as_object()
                            .is_some_and(|m| m.values().all(Value::is_number)),
                    "Invalid movement preset"
                );
            }
            if key == "template" {
                ensure!(data.is_object(), "Invalid rule template");
            }
            if imported {
                Ok(data)
            } else {
                write_json(&path, &data)?;
                Ok(json!(path))
            }
        }
        "readStarterFontSource"
        | "pickUiFontSource"
        | "readExistingFontSource"
        | "saveBakedUiFont"
        | "bakeStarterFont"
        | "importUiFont"
        | "rebakeUiFont" => font(engine, p, cmd, q),
        "shareController" => share_controller(engine, p, q),
        _ => bail!("Unknown Studio authoring operation: {cmd}"),
    }
}
fn slug(p: &Project, stem: &str) -> String {
    let mut base = stem
        .to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    base.truncate(50);
    if base.is_empty() {
        base = "font".into();
    }
    let mut id = base.clone();
    let mut suffix = 2;
    while p.snapshot["uiFonts"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|f| f["id"] == id)
    {
        id = format!("{base}-{suffix}");
        suffix += 1;
    }
    id
}
fn font_source(path: &Path) -> Result<Vec<u8>> {
    ensure!(
        path.extension()
            .and_then(|s| s.to_str())
            .is_some_and(|s| matches!(s.to_lowercase().as_str(), "ttf" | "otf" | "ttc")),
        "Choose a TrueType or OpenType font"
    );
    let data = fs::read(path)?;
    ensure!(
        data.starts_with(&[0, 1, 0, 0])
            || data.starts_with(b"OTTO")
            || data.starts_with(b"ttcf")
            || data.starts_with(b"true"),
        "Invalid font source"
    );
    Ok(data)
}
fn font(engine: &Engine, p: &mut Project, cmd: &str, q: &Value) -> Result<Value> {
    let fonts_dir =
        PathBuf::from(std::env::var_os("WINDIR").unwrap_or("C:\\Windows".into())).join("Fonts");
    let mut params = q.clone();
    let mut id = q["fontId"].as_str().unwrap_or("").to_owned();
    if !id.is_empty() {
        ensure!(safe_name(&id), "Invalid font identifier");
    }
    let with_atlas = |p: &mut Project, font: Value| -> Result<Value> {
        p.refresh_assets()?;
        Ok(json!({"font":font,"uiFonts":p.snapshot["uiFonts"],"assetURLs":p.snapshot["assetURLs"]}))
    };
    if cmd == "saveBakedUiFont" {
        ensure!(safe_name(&id), "Choose a font identifier");
        let name = format!("fonts/{id}.png");
        let meta_name = format!("fonts/{id}.font.json");
        let meta = &q["meta"];
        ensure!(
            meta["id"] == id && meta["texture"] == name && meta["glyphs"].is_object(),
            "Invalid font atlas metadata."
        );
        let bytes = STANDARD.decode(field(q, "pngBase64")?)?;
        image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)?;
        let target = inside(&p.root, &name)?;
        let old = if target.try_exists()? {
            Some(fs::read(target)?)
        } else {
            None
        };
        let mut edits = vec![];
        edits.extend(files::binary_edit(
            &p.root,
            &name,
            old.as_deref(),
            Some(&bytes),
        )?);
        add_json(
            &p.root,
            &mut edits,
            &meta_name,
            &optional(&p.root, &meta_name, Value::Null)?,
            meta,
        )?;
        files::commit(&p.root, edits)?;
        let mut row = meta.clone();
        row["file"] = json!(meta_name);
        row.as_object_mut().unwrap().remove("glyphs");
        return with_atlas(p, row);
    }
    let file = match cmd {
        "importUiFont" | "pickUiFontSource" => {
            let Some(path) = rfd::FileDialog::new()
                .set_title("Import a TrueType or OpenType font")
                .add_filter("Font", &["ttf", "otf"])
                .pick_file()
            else {
                return Ok(Value::Null);
            };
            let stem = path
                .file_stem()
                .and_then(|s| s.to_str())
                .context("Missing font name")?;
            if id.is_empty() {
                id = slug(p, stem);
            }
            if params["name"].is_null() {
                params["name"] = json!(stem.replace(['_', '-'], " "));
            }
            path
        }
        "readStarterFontSource" | "bakeStarterFont" => {
            let starter = field(q, "starterId")?;
            let (name, candidates, size, outline, shadow): (&str, &[&str], u32, u32, bool) =
                match starter {
                    "clean-sans" => (
                        "Clean Sans",
                        &["segoeui.ttf", "arial.ttf", "calibri.ttf"],
                        28,
                        0,
                        true,
                    ),
                    "editorial-serif" => (
                        "Editorial Serif",
                        &["georgia.ttf", "times.ttf", "palatino.ttf"],
                        32,
                        1,
                        true,
                    ),
                    "carved-display" => (
                        "Carved Display",
                        &["georgiab.ttf", "palab.ttf", "cambriab.ttf", "timesbd.ttf"],
                        44,
                        2,
                        true,
                    ),
                    "tactile-mono" => (
                        "Tactile Mono",
                        &["consola.ttf", "lucon.ttf", "cour.ttf"],
                        24,
                        0,
                        false,
                    ),
                    _ => bail!("Unknown starter font"),
                };
            if id.is_empty() {
                id = slug(p, starter);
            }
            for (k, v) in [
                ("name", json!(name)),
                ("size", json!(size)),
                ("outline", json!(outline)),
                ("shadow", json!(shadow)),
                ("outlineColor", json!("#141412")),
            ] {
                if params[k].is_null() {
                    params[k] = v;
                }
            }
            candidates
                .iter()
                .map(|n| fonts_dir.join(n))
                .find(|f| f.is_file())
                .context("This system font is unavailable.")?
        }
        _ => {
            ensure!(safe_name(&id), "Choose a saved font");
            let mut old = read(&inside(&p.root, &format!("fonts/{id}.font.json"))?)?;
            for (k, v) in q.as_object().context("Invalid font settings")? {
                old[k] = v.clone();
            }
            params = old;
            let source = params["sourcePath"]
                .as_str()
                .map(PathBuf::from)
                .filter(|p| p.is_file())
                .or_else(|| {
                    params["source"]
                        .as_str()
                        .and_then(|s| Path::new(s).file_name())
                        .map(|s| fonts_dir.join(s))
                        .filter(|f| f.is_file())
                });
            source.context(
                "The original font file could not be found. Re-import the font to rebake it.",
            )?
        }
    };
    let bytes = font_source(&file)?;
    params["fontId"] = json!(id);
    params["sourcePath"] = json!(file);
    params["source"] = json!(file.file_name().unwrap_or_default().to_string_lossy());
    if matches!(
        cmd,
        "readStarterFontSource" | "pickUiFontSource" | "readExistingFontSource"
    ) {
        params["base64"] = json!(STANDARD.encode(bytes));
        return Ok(params);
    }
    params["ttfPath"] = json!(file);
    // The engine's baker writes two files. Commit both outputs only after the bake succeeds.
    let stage = tempfile::tempdir()?;
    let stage_root = dunce::canonicalize(stage.path())?;
    let result = engine.service("bake-font", &stage_root, Some(&params), &[])?;
    let name = format!("fonts/{id}.png");
    let meta_name = format!("fonts/{id}.font.json");
    let bytes = fs::read(inside(&stage_root, &name)?)?;
    let path = inside(&p.root, &name)?;
    let old = if path.try_exists()? {
        Some(fs::read(path)?)
    } else {
        None
    };
    let mut edits = vec![];
    edits.extend(files::binary_edit(
        &p.root,
        &name,
        old.as_deref(),
        Some(&bytes),
    )?);
    add_json(
        &p.root,
        &mut edits,
        &meta_name,
        &optional(&p.root, &meta_name, Value::Null)?,
        &read(&inside(&stage_root, &meta_name)?)?,
    )?;
    files::commit(&p.root, edits)?;
    with_atlas(p, result)
}
fn share_controller(engine: &Engine, p: &Project, q: &Value) -> Result<Value> {
    let name = field(q, "path")?;
    ensure!(
        name.starts_with("controllers/") && name.ends_with(".json"),
        "Choose a saved animation controller"
    );
    let graph = read(&inside(&p.root, name)?)?;
    ensure!(
        q["graph"] == graph,
        "Save the controller before sharing it."
    );
    let Some(folder) = rfd::FileDialog::new()
        .set_title("Apply this controller to another editable project")
        .pick_folder()
    else {
        return Ok(Value::Null);
    };
    let root = dunce::canonicalize(folder)?;
    ensure!(root != p.root, "Choose a different project.");
    let catalog = engine.service("starters", &engine.resources, None, &["--include-empty"])?;
    let target = Project::open(&root, &catalog)?;
    let before = target.snapshot["controllers"]
        .get(name)
        .context("The destination needs a matching controller.")?;
    let mut items = vec![];
    for (id, room) in target.snapshot["documents"]
        .as_object()
        .into_iter()
        .flatten()
    {
        for node in room["world2d"]["entities"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|n| n["animation_controller"] == name)
        {
            let clips = node["rig"]
                .as_str()
                .map(|f| &target.snapshot["rigs"][f]["clips"])
                .unwrap_or(&node["clips"]);
            items.push(json!({"name":id,"graph":graph,"clips":clips.as_object().into_iter().flat_map(|o|o.keys()).collect::<Vec<_>>() }));
        }
    }
    ensure!(
        !items.is_empty(),
        "The destination has no actors bound to this controller"
    );
    engine.service(
        "animation-validate",
        &root,
        Some(&json!({"items":items})),
        &[],
    )?;
    files::commit(
        &root,
        Edit::json(&root, name, before, &graph)?
            .into_iter()
            .collect(),
    )?;
    Ok(json!(inside(&root, name)?))
}
