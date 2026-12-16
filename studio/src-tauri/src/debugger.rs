use serde_json::{json, Value};
use std::collections::VecDeque;
use uuid::Uuid;

#[derive(Default)]
pub struct Trace {
    pub session: Option<String>,
    pub live: bool,
    serial: u64,
    rows: VecDeque<(Value, usize)>,
    bytes: usize,
    paused: bool,
    state: Value,
}
impl Trace {
    pub fn reset(&mut self, debug: bool) {
        *self = Self {
            serial: self.serial,
            ..Default::default()
        };
        self.live = debug;
        if debug {
            self.session = Some(Uuid::new_v4().to_string());
        }
    }
    pub fn push(&mut self, session: &Option<String>, line: &str) {
        if !self.live || session != &self.session || line.len() > 1_048_576 {
            return;
        }
        let Some(source) = line.strip_prefix("STUDIO_RULE ") else {
            return;
        };
        let Ok(mut packet) = serde_json::from_str::<Value>(source) else {
            return;
        };
        match packet["type"].as_str() {
            Some("trace" | "debug") => {
                if let Some(paused) = packet["paused"].as_bool() {
                    self.paused = paused;
                }
                if let Some(state) = packet.get("state") {
                    self.state = state.clone();
                }
            }
            Some("animation") => packet["transition"] = packet["id"].clone(),
            Some("adventure") => {}
            _ => return,
        }
        self.serial += 1;
        packet["serial"] = json!(self.serial);
        self.rows.push_back((packet, line.len()));
        self.bytes += line.len();
        while self.rows.len() > 1536 || self.bytes > 14 * 1024 * 1024 {
            self.bytes -= self.rows.pop_front().unwrap().1;
        }
    }
    pub fn snapshot(&self, cmd: &str, req: &Value) -> Value {
        let after = req["after"].as_u64().unwrap_or(0);
        let entries: Vec<_> = self
            .rows
            .iter()
            .map(|r| &r.0)
            .filter(|row| {
                row["serial"].as_u64().unwrap_or(0) > after
                    && match cmd {
                        "controllerTrace" => row["type"] == "animation",
                        "adventureTrace" => row["type"] == "adventure",
                        _ => row["type"] == "trace" || row["type"] == "debug",
                    }
            })
            .collect();
        json!({"entries":entries,"session":self.session,"serial":self.serial,"live":self.live,"paused":self.live && self.paused,
            "state":if self.state.is_null(){json!({})}else{self.state.clone()}})
    }
}
