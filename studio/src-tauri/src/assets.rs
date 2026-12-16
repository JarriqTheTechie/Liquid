use crate::{
    engine::Engine,
    files::{binary_edit, commit, inside, Edit},
    project::Project,
};
use anyhow::{ensure, Context, Result};
use image::RgbaImage;
use rfd::FileDialog;
use serde_json::{json, Value};
use std::{
    fs,
    io::Cursor,
    path::{Path, PathBuf},
};
use tauri::WebviewWindow;

mod sequence;

struct ImportBatch<'a> {
    root: &'a Path,
    writes: Vec<(String, Vec<u8>)>,
}

impl ImportBatch<'_> {
    fn add(&mut self, folder: &str, stem: &str, extension: &str, bytes: Vec<u8>) -> Result<String> {
        for number in 1.. {
            let suffix = if number == 1 {
                String::new()
            } else {
                format!("-{number}")
            };
            let name = format!("{folder}/{stem}{suffix}.{extension}");
            let path = inside(self.root, &name)?;
            if let Some((staged, existing)) = self
                .writes
                .iter()
                .find(|(key, _)| key.to_lowercase() == name.to_lowercase())
            {
                if existing == &bytes {
                    return Ok(staged.clone());
                }
            } else if path.try_exists()? {
                if fs::read(path)? == bytes {
                    return Ok(name);
                }
            } else {
                self.writes.push((name.clone(), bytes));
                return Ok(name);
            }
        }
        unreachable!()
    }

    fn commit(self) -> Result<()> {
        let edits: Vec<Edit> = self
            .writes
            .into_iter()
            .map(|(name, bytes)| binary_edit(self.root, &name, None, Some(&bytes)))
            .collect::<Result<Vec<_>>>()?
            .into_iter()
            .flatten()
            .collect();
        commit(self.root, edits)
    }
}

fn numbered(name: &Path) -> Vec<(String, u128)> {
    let mut groups = Vec::new();
    let mut text = String::new();
    let mut digits = String::new();
    for c in name
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .chars()
    {
        if c.is_ascii_digit() {
            digits.push(c);
        } else {
            if !digits.is_empty() {
                groups.push((
                    std::mem::take(&mut text),
                    digits.parse().unwrap_or(u128::MAX),
                ));
                digits.clear();
            }
            text.extend(c.to_lowercase());
        }
    }
    groups.push((text, digits.parse().unwrap_or_default()));
    groups
}

fn active_snapshot(p: &Project, q: &Value) -> Value {
    let mut snapshot = p.snapshot.clone();
    if let Some(id) = q["level"]
        .as_str()
        .filter(|id| p.snapshot["documents"].get(id).is_some())
    {
        snapshot["activeLevel"] = json!(id);
        snapshot["document"] = p.snapshot["documents"][id].clone();
    }
    snapshot
}

fn png(bytes: &[u8]) -> Result<RgbaImage> {
    let decoder = image::ImageReader::with_format(Cursor::new(bytes), image::ImageFormat::Png);
    let (w, h) = decoder.into_dimensions()?;
    ensure!(
        w > 0 && h > 0 && w <= 8192 && h <= 8192,
        "Images must fit within 8192 pixels per side"
    );
    Ok(image::load_from_memory_with_format(bytes, image::ImageFormat::Png)?.into_rgba8())
}

struct Source {
    stem: String,
    extension: String,
    bytes: Vec<u8>,
    dimensions: (u32, u32),
}

fn prepare_source(
    path: &Path,
    engine: &Engine,
    root: &Path,
    frames: bool,
    sound: Option<&str>,
) -> Result<Source> {
    let bytes = fs::read(path)?;
    let extension = path
        .extension()
        .and_then(|p| p.to_str())
        .unwrap_or_default()
        .to_lowercase();
    let mut stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .context("Invalid asset name")?
        .to_owned();
    let dimensions = if let Some(fallback) = sound {
        ensure!(
            extension == "wav"
                && bytes.len() >= 44
                && &bytes[..4] == b"RIFF"
                && &bytes[8..12] == b"WAVE",
            "Choose a readable WAV file"
        );
        let mut cleaned = String::new();
        let mut separator = false;
        for c in stem.chars() {
            if c.is_ascii_alphanumeric() || matches!(c, '_' | '-') {
                if separator {
                    cleaned.push('-');
                    separator = false;
                }
                cleaned.push(c);
            } else {
                separator = true;
            }
        }
        stem = cleaned.trim_matches('-').chars().take(80).collect();
        if stem.is_empty() {
            stem = fallback.to_owned();
        }
        (0, 0)
    } else if extension == "svg" && !frames {
        ensure!(bytes.len() <= 4 * 1024 * 1024, "SVG source exceeds 4 MiB");
        let body =
            json!({"files":[{"name":format!("{stem}.svg"),"source":std::str::from_utf8(&bytes)?}]});
        engine.service("vector-inspect", root, Some(&body), &[])?;
        (0, 0)
    } else {
        ensure!(extension == "png", "Choose a PNG file");
        png(&bytes)?.dimensions()
    };
    Ok(Source {
        stem,
        extension,
        bytes,
        dimensions,
    })
}

fn import_paths(
    engine: &Engine,
    p: &mut Project,
    cmd: &str,
    q: &Value,
    mut paths: Vec<PathBuf>,
) -> Result<Value> {
    let sound = matches!(cmd, "importStorySound" | "importUiMusic");
    let frames = cmd == "importFrameSequence";
    let packed = frames && (q["sheetCell"].is_object() || q["loose"] != true);
    ensure!(
        !paths.is_empty() && (!packed || paths.len() <= 256),
        "Choose 1 to 256 PNG frames"
    );
    if frames {
        paths.sort_by_key(|p| numbered(p));
    }
    let fallback = match cmd {
        "importUiMusic" => Some("music"),
        "importStorySound" => Some("sound"),
        _ => None,
    };
    let sources = paths
        .iter()
        .map(|path| prepare_source(path, engine, &p.root, frames, fallback))
        .collect::<Result<Vec<_>>>()?;
    let sheet = if packed {
        Some(sequence::assemble(engine, &p.root, q, &sources)?)
    } else {
        None
    };
    let folder = if cmd == "importStorySound" {
        "sound"
    } else if sound {
        "sounds"
    } else {
        "art"
    };
    let mut batch = ImportBatch {
        root: &p.root,
        writes: Vec::new(),
    };
    let mut imported = Vec::new();
    let mut regions = Vec::new();
    for source in sources {
        if frames && !packed {
            regions.push(
                json!({"x":0,"y":0,"width":source.dimensions.0,"height":source.dimensions.1}),
            );
        }
        imported.push(batch.add(folder, &source.stem, &source.extension, source.bytes)?);
    }
    let mut result = if let Some((stem, bytes, mut layout)) = sheet {
        layout["target"] = json!(batch.add("art", &stem, "png", bytes)?);
        layout
    } else {
        json!({"sources":imported,"regions":regions})
    };
    batch.commit()?;
    p.refresh_assets()?;
    if sound {
        return Ok(
            json!({"file":imported[0],"sounds":p.snapshot["storySounds"],"assetURLs":p.snapshot["assetURLs"]}),
        );
    }
    let mut snapshot = active_snapshot(p, q);
    if frames {
        result["project"] = snapshot;
        Ok(result)
    } else {
        snapshot["imported"] = json!(imported);
        Ok(snapshot)
    }
}

pub fn import(
    win: &WebviewWindow,
    engine: &Engine,
    p: &mut Project,
    cmd: &str,
    q: &Value,
) -> Result<Value> {
    let sound = matches!(cmd, "importStorySound" | "importUiMusic");
    let frames = cmd == "importFrameSequence";
    let title = match cmd {
        "importUiMusic" => "Import a WAV music track",
        "importStorySound" => "Import a WAV for the sequence",
        "importFrameSequence" if q["sheetCell"].is_object() => "Choose a PNG sprite sheet",
        "importFrameSequence" if q["single"] == true => "Replace frame drawing",
        "importFrameSequence" => "Choose PNG frames in numbered filename order",
        _ if q["background"] == true => "Import room background",
        _ => "Import artwork",
    };
    let dialog = FileDialog::new()
        .set_parent(win)
        .set_title(title)
        .add_filter(
            if sound { "WAV audio" } else { "Artwork" },
            if sound {
                &["wav"][..]
            } else if frames {
                &["png"]
            } else {
                &["png", "svg"]
            },
        );
    let chosen =
        if sound || q["background"] == true || q["single"] == true || q["sheetCell"].is_object() {
            dialog.pick_file().map(|p| vec![p])
        } else {
            dialog.pick_files()
        };
    match chosen {
        Some(paths) => import_paths(engine, p, cmd, q, paths),
        None => Ok(Value::Null),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn colliding_and_repeated_sources_commit_as_one_batch() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        fs::create_dir(root.join("art")).unwrap();
        fs::write(root.join("art/test.png"), b"original").unwrap();
        let mut batch = ImportBatch {
            root: &root,
            writes: vec![],
        };
        assert_eq!(
            batch
                .add("art", "test", "png", b"original".to_vec())
                .unwrap(),
            "art/test.png"
        );
        assert_eq!(
            batch.add("art", "test", "png", b"new".to_vec()).unwrap(),
            "art/test-2.png"
        );
        assert_eq!(
            batch.add("art", "test", "png", b"new".to_vec()).unwrap(),
            "art/test-2.png"
        );
        assert_eq!(
            batch.add("art", "test", "png", b"final".to_vec()).unwrap(),
            "art/test-3.png"
        );
        fs::write(root.join("art/test-3.png"), b"external").unwrap();
        assert!(batch.commit().is_err());
        assert!(!root.join("art/test-2.png").exists());
        assert_eq!(fs::read(root.join("art/test-3.png")).unwrap(), b"external");
    }
}
