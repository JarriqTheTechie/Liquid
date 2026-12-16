fn main() {
    let manifest = "../src/desktopCommands.json";
    println!("cargo:rerun-if-changed={manifest}");
    let names: std::collections::BTreeMap<String, Option<()>> =
        serde_json::from_slice(&std::fs::read(manifest).unwrap()).unwrap();
    let mut variants = String::new();
    let mut arms = String::new();
    for name in names.keys() {
        let variant = format!("{}{}", name[..1].to_uppercase(), &name[1..]);
        variants.push_str(&format!("#[serde(rename={name:?})] {variant},\n"));
        arms.push_str(&format!("Self::{variant} => {name:?},\n"));
    }
    let source = format!(
        "#[derive(serde::Deserialize)] pub enum StudioCommand {{ {variants} }}
        impl StudioCommand {{ pub fn name(&self) -> &'static str {{ match self {{ {arms} }} }} }}"
    );
    std::fs::write(
        std::path::Path::new(&std::env::var_os("OUT_DIR").unwrap()).join("commands.rs"),
        source,
    )
    .unwrap();
    tauri_build::build();
}
