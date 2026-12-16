use super::{png, Source};
use crate::{engine::Engine, files::inside, project::field};
use anyhow::{ensure, Context, Result};
use base64::Engine as _;
use image::{GenericImage, GenericImageView, RgbaImage};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, fs, io::Cursor, path::Path};

const SIDE: u32 = 8192;

#[derive(Clone, Copy, Debug, Default, Eq, Hash, PartialEq, Serialize, Deserialize)]
struct Region {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

impl Region {
    fn full((width, height): (u32, u32)) -> Self {
        Self {
            x: 0,
            y: 0,
            width,
            height,
        }
    }
    fn key(self) -> String {
        format!("{},{},{},{}", self.x, self.y, self.width, self.height)
    }
    fn fits(self, sheet: Self) -> bool {
        self.width > 0
            && self.height > 0
            && self.x <= sheet.width.saturating_sub(self.width)
            && self.y <= sheet.height.saturating_sub(self.height)
            && self.width <= sheet.width
            && self.height <= sheet.height
    }
}

struct Layout {
    width: u32,
    height: u32,
    regions: Vec<Region>,
    retained: Vec<(Region, Region)>,
    original: Region,
    compact: bool,
}

fn appended(original: Region, cell: Region, count: u32) -> Option<Layout> {
    let (columns, width, height) = (1..=count.min(SIDE / cell.width))
        .filter_map(|columns| {
            let width = original.width.max(columns * cell.width);
            let height = original.height + count.div_ceil(columns) * cell.height;
            (height <= SIDE).then_some((columns, width, height))
        })
        .min_by_key(|(_, w, h)| (w * h, (*w).max(*h)))?;
    let regions = (0..count)
        .map(|i| Region {
            x: (i % columns) * cell.width,
            y: original.height + i / columns * cell.height,
            ..cell
        })
        .collect();
    Some(Layout {
        width,
        height,
        regions,
        retained: vec![(original, original)],
        original,
        compact: false,
    })
}

fn compact(original: Region, cells: &[Region], selection: &Value) -> Result<Layout> {
    let clips = selection["clips"]
        .as_object()
        .context("The new frames and original sheet exceed 8192 pixels. Choose smaller frames.")?;
    let clip = selection["clip"].as_str().unwrap_or("");
    let keep_selected = selection["keepClipOnCountChange"] == true
        && clips.get(clip).and_then(Value::as_array).map(Vec::len) != Some(cells.len());
    let original_region = if !selection["region"].is_null() {
        Some(serde_json::from_value(selection["region"].clone())?)
    } else if selection["initialClip"].as_str().unwrap_or("").is_empty() {
        Some(original)
    } else {
        None
    };
    let mut kept: Vec<Region> = original_region.into_iter().collect();
    let mut seen: HashSet<Region> = kept.iter().copied().collect();
    for (name, frames) in clips {
        if name == clip && !keep_selected {
            continue;
        }
        for value in frames.as_array().context("Invalid clip frames")? {
            let region: Region =
                serde_json::from_value(value.clone()).context("Invalid frame in another clip")?;
            if seen.insert(region) {
                kept.push(region);
            }
        }
    }
    ensure!(
        kept.iter().all(|r| r.fits(original)),
        "A frame in another clip is outside the existing sheet. Fix that clip before importing."
    );
    let mut items: Vec<_> = cells.iter().chain(&kept).enumerate().collect();
    items.sort_by_key(|(_, r)| std::cmp::Reverse((r.height, r.width)));
    let widest = items.iter().map(|(_, r)| r.width).max().unwrap();
    let pixel_count: u64 = items
        .iter()
        .map(|(_, r)| u64::from(r.width) * u64::from(r.height))
        .sum();
    ensure!(
        pixel_count <= u64::from(SIDE) * u64::from(SIDE),
        "The new frames and remaining clips exceed the maximum sheet area"
    );
    let mut widths = HashSet::new();
    let limits = [SIDE, original.width, widest]
        .into_iter()
        .chain((cells[0].width..=SIDE).step_by(cells[0].width as usize))
        .filter(|limit| *limit >= widest && widths.insert(*limit));
    let mut best = None;
    let mut best_area = u32::MAX;
    for limit in limits {
        let mut shelves: Vec<(u32, u32)> = Vec::new();
        let mut placed = vec![Region::default(); items.len()];
        let (mut width, mut height) = (0, 0);
        for &(index, item) in &items {
            let row = if let Some(i) = shelves
                .iter()
                .position(|(used, _)| used + item.width <= limit)
            {
                i
            } else {
                shelves.push((0, height));
                height += item.height;
                if height > SIDE {
                    break;
                }
                shelves.len() - 1
            };
            let (x, y) = shelves[row];
            placed[index] = Region {
                x,
                y,
                width: item.width,
                height: item.height,
            };
            shelves[row].0 += item.width;
            width = width.max(shelves[row].0);
        }
        if height <= SIDE && width * height < best_area {
            best_area = width * height;
            best = Some((width, height, placed));
            if u64::from(best_area) == pixel_count {
                break;
            }
        }
    }
    let (width, height, mut placed) =
        best.context("The new frames and remaining clips cannot fit on one 8192 × 8192 sheet.")?;
    let retained: Vec<_> = kept
        .into_iter()
        .zip(placed.split_off(cells.len()))
        .collect();
    let first = original_region
        .and_then(|r| {
            retained
                .iter()
                .find(|(from, _)| *from == r)
                .map(|(_, to)| *to)
        })
        .unwrap_or(placed[0]);
    Ok(Layout {
        width,
        height,
        regions: placed,
        retained,
        original: first,
        compact: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    fn encoded(image: &RgbaImage) -> Vec<u8> {
        let mut buffer = Cursor::new(Vec::new());
        image
            .write_to(&mut buffer, image::ImageFormat::Png)
            .unwrap();
        buffer.into_inner()
    }
    fn source(image: RgbaImage) -> Source {
        Source {
            stem: "drawing".into(),
            extension: "png".into(),
            dimensions: image.dimensions(),
            bytes: encoded(&image),
        }
    }
    #[test]
    fn compact_sheets_preserve_other_clips_and_bound_selected_clips() {
        let mut old = RgbaImage::new(2, SIDE);
        old.put_pixel(0, SIDE - 1, Rgba([20, 30, 40, 255]));
        old.put_pixel(1, SIDE - 1, Rgba([90, 80, 70, 255]));
        let new = source(RgbaImage::from_pixel(2, 1, Rgba([200, 30, 50, 255])));
        let first = json!({"x":0,"y":SIDE-1,"width":1,"height":1});
        let second = json!({"x":1,"y":SIDE-1,"width":1,"height":1});
        let payload = json!({"base":"art/actor-sequence-123456789abc.png","sheetCell":{"width":1,"height":1},
            "selection":{"initialClip":"idle","clip":"walk","region":first,"keepClipOnCountChange":true,
                "clips":{"idle":[first],"walk":[second]}}});
        let (name, bytes, result) = compose(
            Path::new("actor-sequence-123456789abc"),
            old,
            &payload,
            &[new],
        )
        .unwrap();
        assert_eq!(name.matches("-sequence-").count(), 1);
        let atlas = png(&bytes).unwrap();
        for (key, expected) in [
            ("0,8191,1,1", [20, 30, 40, 255]),
            ("1,8191,1,1", [90, 80, 70, 255]),
        ] {
            let place: Region = serde_json::from_value(result["relocations"][key].clone()).unwrap();
            assert_eq!(atlas.get_pixel(place.x, place.y).0, expected);
        }
        assert_eq!(result["original"], result["relocations"]["0,8191,1,1"]);
        assert_eq!(result["regions"].as_array().unwrap().len(), 2);
    }
    #[test]
    fn packed_drawings_append_and_preserve_pixels() {
        let old = RgbaImage::from_pixel(3, 1, Rgba([3, 4, 5, 255]));
        let sources = vec![
            source(RgbaImage::from_pixel(2, 1, Rgba([0, 1, 2, 255]))),
            source(RgbaImage::from_pixel(2, 1, Rgba([9, 8, 7, 255]))),
        ];
        let (_, bytes, layout) = compose(Path::new("actor"), old, &json!({}), &sources).unwrap();
        assert!(layout.get("relocations").is_none());
        let atlas = png(&bytes).unwrap();
        assert_eq!(atlas.get_pixel(2, 0).0, [3, 4, 5, 255]);
        for (index, expected) in [[0, 1, 2, 255], [9, 8, 7, 255]].into_iter().enumerate() {
            let r: Region = serde_json::from_value(layout["regions"][index].clone()).unwrap();
            assert_eq!(atlas.get_pixel(r.x, r.y).0, expected);
        }
    }
}

fn blit(
    atlas: &mut RgbaImage,
    source: &RgbaImage,
    crop: Region,
    destination: Region,
) -> Result<()> {
    let view = source.view(crop.x, crop.y, crop.width, crop.height);
    atlas.copy_from(&*view, destination.x, destination.y)?;
    Ok(())
}

pub(super) fn assemble(
    engine: &Engine,
    root: &Path,
    payload: &Value,
    sources: &[Source],
) -> Result<(String, Vec<u8>, Value)> {
    let base = field(payload, "base")?;
    let path = inside(root, base)?;
    let old = if path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("svg"))
    {
        ensure!(path.is_file(), "Missing original artwork");
        if let Some(raw) = payload["basePng"].as_str() {
            let data = raw
                .strip_prefix("data:image/png;base64,")
                .context("Invalid SVG sprite preview")?;
            png(&base64::engine::general_purpose::STANDARD.decode(data)?)?
        } else {
            let request =
                json!({"files":[{"name":base,"source":fs::read_to_string(&path)?,"raster":true}]});
            let result = engine.service("vector-inspect", root, Some(&request), &[])?;
            let row = &result[0];
            let width = row["width"]
                .as_u64()
                .filter(|v| *v > 0 && *v <= u64::from(SIDE))
                .context("Invalid base SVG width")? as u32;
            let height = row["height"]
                .as_u64()
                .filter(|v| *v > 0 && *v <= u64::from(SIDE))
                .context("Invalid base SVG height")? as u32;
            let rgba = base64::engine::general_purpose::STANDARD.decode(field(row, "rgba")?)?;
            RgbaImage::from_raw(width, height, rgba).context("Invalid base SVG pixels")?
        }
    } else {
        png(&fs::read(&path)?)?
    };
    compose(&path, old, payload, sources)
}

fn compose(
    path: &Path,
    old: RgbaImage,
    payload: &Value,
    sources: &[Source],
) -> Result<(String, Vec<u8>, Value)> {
    let original = Region::full(old.dimensions());
    let sliced = payload["sheetCell"].is_object();
    let cells: Vec<Region> = if sliced {
        let cell = &payload["sheetCell"];
        let (w, h) = sources[0].dimensions;
        let width = cell["width"]
            .as_u64()
            .filter(|v| (1..=u64::from(SIDE)).contains(v))
            .context("Invalid cell width")? as u32;
        let height = cell["height"]
            .as_u64()
            .filter(|v| (1..=u64::from(SIDE)).contains(v))
            .context("Invalid cell height")? as u32;
        ensure!(
            sources.len() == 1 && w % width == 0 && h % height == 0,
            "Choose whole cells that divide the sprite sheet"
        );
        let columns = w / width;
        let count = columns * (h / height);
        ensure!(
            (1..=256).contains(&count),
            "Choose a sheet containing 1 to 256 frames"
        );
        (0..count)
            .map(|i| Region {
                x: i % columns * width,
                y: i / columns * height,
                width,
                height,
            })
            .collect()
    } else {
        ensure!(
            sources
                .iter()
                .all(|s| s.dimensions == sources[0].dimensions),
            "Use a shared canvas size for all frames to preserve their registration."
        );
        sources.iter().map(|s| Region::full(s.dimensions)).collect()
    };
    let layout = match appended(original, cells[0], cells.len() as u32) {
        Some(layout) => layout,
        None => compact(original, &cells, &payload["selection"])?,
    };
    let mut atlas = RgbaImage::new(layout.width, layout.height);
    for &(from, to) in &layout.retained {
        blit(&mut atlas, &old, from, to)?;
    }
    drop(old);
    if sliced {
        let image = png(&sources[0].bytes)?;
        for (&cell, &to) in cells.iter().zip(&layout.regions) {
            blit(&mut atlas, &image, cell, to)?;
        }
    } else {
        for ((source, &cell), &to) in sources.iter().zip(&cells).zip(&layout.regions) {
            blit(&mut atlas, &png(&source.bytes)?, cell, to)?;
        }
    }
    let mut out = Cursor::new(Vec::new());
    atlas.write_to(&mut out, image::ImageFormat::Png)?;
    let bytes = out.into_inner();
    let base_stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .context("Invalid base image")?;
    let stem = base_stem
        .rsplit_once("-sequence-")
        .filter(|(_, suffix)| suffix.len() == 12 && suffix.bytes().all(|c| c.is_ascii_hexdigit()))
        .map_or(base_stem, |(stem, _)| stem);
    let digest = format!("{:x}", Sha256::digest(&bytes));
    let mut result = json!({"regions":layout.regions,"original":layout.original});
    if layout.compact {
        result["relocations"] = Value::Object(
            layout
                .retained
                .into_iter()
                .map(|(old, new)| (old.key(), json!(new)))
                .collect(),
        );
    }
    Ok((format!("{stem}-sequence-{}", &digest[..12]), bytes, result))
}
