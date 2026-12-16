#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod assets;
mod authoring;
mod catalog;
mod children;
mod commands;
mod compatibility;
mod debugger;
mod docks;
mod engine;
mod files;
mod library;
mod profile;
mod project;
#[cfg(test)]
mod project_tests;
mod references;
use anyhow::{ensure, Context, Result};
use commands::Studio;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
include!(concat!(env!("OUT_DIR"), "/commands.rs"));

#[tauri::command]
async fn studio_command(
    window: WebviewWindow,
    app: AppHandle,
    command: StudioCommand,
    payload: Value,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Open this action from the editor session.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Studio>()
            .run(&app, &window, command.name(), &payload)
            .map_err(|error| format!("{error:#}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn media(
    app: &AppHandle,
    request: tauri::http::Request<Vec<u8>>,
) -> Result<tauri::http::Response<Vec<u8>>> {
    use tauri::http::Response;
    let (token, encoded) = request
        .uri()
        .path()
        .trim_start_matches('/')
        .split_once('/')
        .context("Invalid artwork URL")?;
    let name = percent_encoding::percent_decode_str(encoded).decode_utf8()?;
    let state = app.state::<Studio>();
    let root = state
        .scopes
        .read()
        .unwrap()
        .get(token)
        .cloned()
        .context("Project closed")?;
    let path = files::inside(&root, &name)?;
    let mime = project::media_type(&path)
        .or_else(|| {
            if !name.starts_with(".studio/asset-generation/references/") {
                return None;
            }
            match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
                "jpg" | "jpeg" => Some("image/jpeg"),
                "webp" => Some("image/webp"),
                _ => None,
            }
        })
        .context("Unsupported media")?;
    ensure!(
        request.method() == "GET" || request.method() == "HEAD",
        "Invalid media request"
    );
    use std::io::{Read, Seek, SeekFrom};
    let cover = token.starts_with("cover-");
    let mut file = if cover {
        library::open_cover(&root, &name)?
    } else {
        std::fs::File::open(path)?
    };
    let len = file.metadata()?.len();
    let mut response = Response::builder()
        .header("Content-Type", mime)
        .header(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'",
        )
        .header("Cache-Control", if cover { "no-store" } else { "no-cache" })
        .header("Access-Control-Allow-Origin", "*")
        .header("X-Content-Type-Options", "nosniff")
        .header("Accept-Ranges", "bytes");
    let (offset, count) =
        if let Some(range) = request.headers().get("Range").and_then(|r| r.to_str().ok()) {
            let (start, end) = range
                .strip_prefix("bytes=")
                .and_then(|s| s.split_once('-'))
                .context("Invalid range")?;
            let start = if start.is_empty() {
                len.saturating_sub(end.parse()?)
            } else {
                start.parse()?
            };
            let last = if end.is_empty() || range.starts_with("bytes=-") {
                len.saturating_sub(1)
            } else {
                end.parse::<u64>()?.min(len.saturating_sub(1))
            };
            if start > last || start >= len {
                return Ok(response
                    .status(416)
                    .header("Content-Range", format!("bytes */{len}"))
                    .body(vec![])?);
            }
            response = response
                .status(206)
                .header("Content-Range", format!("bytes {start}-{last}/{len}"));
            (start, last - start + 1)
        } else {
            (0, len)
        };
    let mut bytes = Vec::new();
    if request.method() != "HEAD" {
        file.seek(SeekFrom::Start(offset))?;
        file.take(count).read_to_end(&mut bytes)?;
        ensure!(
            bytes.len() as u64 == count,
            "Project media changed while reading"
        );
    }
    Ok(response.header("Content-Length", count).body(bytes)?)
}
fn main() {
    let app = tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("studio-asset", |context, request, responder| {
            let app = context.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let response = media(&app, request).unwrap_or_else(|_| {
                    tauri::http::Response::builder()
                        .status(404)
                        .body(vec![])
                        .unwrap()
                });
                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![studio_command])
        .setup(|app| {
            children::initialize()?;
            let studio = Studio::new(app.handle())?;
            let layout = studio.profile.get("dock-layout.json", json!({}))?;
            app.manage(docks::Docks::new(
                studio.profile.root.join("dock-layout.json"),
                layout,
            ));
            let webview_profile = studio.profile.root.join("WebView2");
            let mode = studio.profile.get("appearance.json", json!("system"))?;
            app.manage(studio);
            let handle = app.handle().clone();
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .data_directory(webview_profile)
                .title("Liquid")
                .inner_size(1440.0, 930.0)
                .min_inner_size(760.0, 520.0)
                .theme(match mode.as_str() {
                    Some("dark") => Some(tauri::Theme::Dark),
                    Some("light") => Some(tauri::Theme::Light),
                    _ => None,
                })
                .on_navigation(|url| {
                    matches!(url.host_str(), Some("tauri.localhost")) || url.scheme() == "tauri"
                })
                .on_new_window(move |url, features| docks::Docks::popup(&handle, url, features))
                .build()?;
            let handle = app.handle().clone();
            win.on_window_event(move |event| match event {
                tauri::WindowEvent::ThemeChanged(_) => {
                    if let Some(win) = handle.get_webview_window("main") {
                        if let Ok(value) = handle.state::<Studio>().appearance(&win) {
                            let _ = handle.emit("studio-appearance", value);
                        }
                    }
                }
                tauri::WindowEvent::CloseRequested { .. } => {
                    handle.state::<docks::Docks>().remember(&handle)
                }
                tauri::WindowEvent::Destroyed => handle.exit(0),
                _ => {}
            });
            Ok(())
        })
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<Studio>().engine.shutdown();
            }
        }),
        Err(error) => {
            rfd::MessageDialog::new()
                .set_title("Liquid")
                .set_description(format!("Studio could not start.\n{error}"))
                .show();
        }
    }
}
