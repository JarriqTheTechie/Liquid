use crate::{files::write_json, project::field};
use anyhow::{ensure, Result};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{
    webview::{NewWindowFeatures, NewWindowResponse},
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use uuid::Uuid;

fn bounds(window: &tauri::WebviewWindow, open: bool) -> Result<Value> {
    let pos = window.outer_position()?;
    let inner = window.inner_size()?;
    let outer = window.outer_size()?;
    let dpi = window.scale_factor()?;
    Ok(
        json!({"open":open,"x":pos.x,"y":pos.y,"width":inner.width as f64/dpi,
        "height":inner.height as f64/dpi,"outerWidth":outer.width as f64/dpi,"outerHeight":outer.height as f64/dpi}),
    )
}

fn restore_size(window: &tauri::WebviewWindow, row: &Value) -> Result<()> {
    // WebView2 applies requested popup features while attaching the new document.
    // Restore the frame after it attaches, using the destination monitor's scale.
    let size = row["outerWidth"]
        .as_f64()
        .zip(row["outerHeight"].as_f64())
        .or_else(|| {
            row["bounds"]["width"]
                .as_f64()
                .zip(row["bounds"]["height"].as_f64())
        });
    if let Some((width, height)) = size {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOZORDER,
        };
        let dpi = window.scale_factor()?;
        let ok = unsafe {
            SetWindowPos(
                window.hwnd()?.0 as _,
                std::ptr::null_mut(),
                0,
                0,
                (width * dpi).round() as i32,
                (height * dpi).round() as i32,
                SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOZORDER,
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
    } else if let (Some(w), Some(h)) = (row["width"].as_f64(), row["height"].as_f64()) {
        window.set_size(tauri::LogicalSize::new(w, h))?;
    }
    Ok(())
}

const IDS: &[&str] = &[
    "tree",
    "assets",
    "inspector",
    "animation-preview",
    "animation",
    "hud",
    "shaders",
    "rendering",
    "game-scenes",
    "gameplay",
    "playtest",
    "art",
    "build",
    "settings",
    "screens",
];
pub struct Docks {
    layout: Mutex<Value>,
    file: PathBuf,
    tickets: Mutex<HashMap<String, (String, Instant, bool)>>,
}
impl Docks {
    pub fn new(file: PathBuf, layout: Value) -> Self {
        Self {
            file,
            layout: Mutex::new(layout),
            tickets: Default::default(),
        }
    }
    pub fn remember(&self, app: &AppHandle) {
        let mut layout = self.layout.lock().unwrap();
        for id in IDS {
            if let Some(w) = app.get_webview_window(&format!("dock-{id}")) {
                if let Ok(row) = bounds(&w, true) {
                    layout[*id] = row;
                }
            }
        }
        let _ = write_json(&self.file, &layout);
    }
    fn update(&self, id: &str, operation: impl FnOnce(&mut Value)) -> Result<()> {
        let mut layout = self.layout.lock().unwrap();
        operation(&mut layout[id]);
        write_json(&self.file, &layout)
    }
    pub fn command(&self, app: &AppHandle, cmd: &str, payload: &Value) -> Result<Value> {
        if cmd == "getDockLayout" {
            let layout = self.layout.lock().unwrap();
            return Ok(json!(IDS
                .iter()
                .filter(|id| layout[**id]["open"] == true)
                .collect::<Vec<_>>()));
        }
        if cmd == "resetDockLayout" {
            self.tickets.lock().unwrap().clear();
            let mut layout = self.layout.lock().unwrap();
            *layout = json!({});
            write_json(&self.file, &layout)?;
            return Ok(Value::Null);
        }
        let id = field(payload, "id")?;
        ensure!(IDS.contains(&id), "Unknown Studio panel");
        let win = app.get_webview_window(&format!("dock-{id}"));
        match cmd {
            "prepareDock" => {
                if win.is_some() {
                    return Ok(Value::Null);
                }
                let token = Uuid::new_v4().to_string();
                let mut tickets = self.tickets.lock().unwrap();
                tickets.retain(|_, (dock, time, _)| {
                    dock != id && time.elapsed() < Duration::from_secs(10)
                });
                tickets.insert(
                    token.clone(),
                    (id.into(), Instant::now(), payload["atPointer"] == true),
                );
                Ok(json!(token))
            }
            "getDockState" => Ok(json!({"open":self.layout.lock().unwrap()[id]["open"]==true})),
            "showDock" | "focusDock" => {
                if let Some(win) = win {
                    if cmd == "showDock" {
                        restore_size(&win, &self.layout.lock().unwrap()[id])?;
                    }
                    win.show()?;
                    win.unminimize()?;
                    win.set_focus()?;
                    self.update(id, |row| row["open"] = json!(true))?;
                }
                Ok(Value::Null)
            }
            "closeDock" => {
                if let Some(win) = win {
                    let saved = bounds(&win, payload["preserve"] == true)?;
                    self.update(id, |row| *row = saved)?;
                    win.destroy()?;
                }
                Ok(Value::Null)
            }
            _ => anyhow::bail!("Unknown dock operation"),
        }
    }
    pub fn popup(
        app: &AppHandle,
        url: url::Url,
        features: NewWindowFeatures,
    ) -> NewWindowResponse<tauri::Wry> {
        let docks = app.state::<Self>();
        if url.host_str() != Some("tauri.localhost") || url.path() != "/dock.html" {
            return NewWindowResponse::Deny;
        }
        let ticket = docks
            .tickets
            .lock()
            .unwrap()
            .remove(url.fragment().unwrap_or(""));
        let Some((id, created, at_pointer)) = ticket else {
            return NewWindowResponse::Deny;
        };
        if created.elapsed() > Duration::from_secs(10) {
            return NewWindowResponse::Deny;
        }
        let create = || -> Result<_> {
            let row = docks.layout.lock().unwrap()[&id].clone();
            let layout = row.get("bounds").unwrap_or(&row);
            let wide = !matches!(id.as_str(), "inspector" | "tree" | "assets");
            let width = layout["width"]
                .as_f64()
                .unwrap_or(if wide { 980.0 } else { 480.0 });
            let height = layout["height"].as_f64().unwrap_or(680.0);
            let win = WebviewWindowBuilder::new(
                app,
                format!("dock-{id}"),
                WebviewUrl::External("about:blank".parse()?),
            )
            .window_features(features)
            .inner_size(width.max(300.0), height.max(220.0))
            .min_inner_size(300.0, 220.0)
            .title("Liquid")
            .visible(false)
            .on_navigation(|url| {
                (url.scheme() == "about" && url.path() == "blank")
                    || (url.host_str() == Some("tauri.localhost") && url.path() == "/dock.html")
            })
            .on_document_title_changed(|win, title| {
                let _ = win.set_title(&title);
            })
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .build()?;
            if at_pointer {
                if let Ok(cursor) = win.cursor_position() {
                    win.set_position(tauri::PhysicalPosition::new(
                        cursor.x as i32 - 80,
                        cursor.y as i32 - 16,
                    ))?;
                }
            } else if let (Some(x), Some(y)) = (layout["x"].as_i64(), layout["y"].as_i64()) {
                if win.available_monitors()?.iter().any(|m| {
                    let p = m.position();
                    let s = m.size();
                    x >= p.x as i64
                        && y >= p.y as i64
                        && x < (p.x as i64 + s.width as i64)
                        && y < (p.y as i64 + s.height as i64)
                }) {
                    win.set_position(tauri::PhysicalPosition::new(x as i32, y as i32))?;
                }
            }
            let handle = app.clone();
            win.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = handle.emit_to(
                        "main",
                        "studio-dock-event",
                        json!({"id":id,"kind":"redock"}),
                    );
                }
            });
            Ok(win)
        };
        match create() {
            Ok(window) => NewWindowResponse::Create { window },
            Err(e) => {
                let _ = app.emit("studio-status", e.to_string());
                NewWindowResponse::Deny
            }
        }
    }
}
