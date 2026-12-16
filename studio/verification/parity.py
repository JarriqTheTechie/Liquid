"""Print the release command/event inventory alongside its source and acceptance coverage."""
import argparse
import json
from pathlib import Path
import re

STUDIO = Path(__file__).resolve().parents[1]
# Verification scripts describe the behavioral assertions for each command family.
# Source coverage is only a reference. The release still needs a passing packaged run.
FAMILIES = [
    ("Projects", "verify_project_browser verify_blank_starters verify_empty_project", "home openProject newProject saveConfig"),
    ("Room editing", "verify_editor verify_scenery_resize verify_room_deletion", "readLevel saveLevel inspectRoomDeletion deleteRoom"),
    ("Continuous worlds", "verify_campaign_spatial verify_adventure_editor", "inspectAdventure saveAdventure draftAdventure adventureScenarios adventureTrace exportEditableAdventure"),
    ("Linked scenes", "verify_game_catalog verify_scene_workspace", "sceneCatalog saveSceneAsset"),
    ("Preferences", "verify_appearance verify_mechanic_bindings", "getAppearance setAppearance getControllerSettings setControllerSettings controllerStatus"),
    ("Detached panels", "verify_floating_docks verify_window", "prepareDock showDock focusDock closeDock getDockState getDockLayout resetDockLayout"),
    ("Movement", "verify_editor verify_mechanic_bindings verify_mechanic_graphics", "importMovementPreset exportMovementPreset mechanicBindingCatalog mechanicPreview"),
    ("Animation", "verify_sprite_sheet verify_controller_graph verify_animation_authoring", "importFrameSequence renameAnimationClip importController exportController shareController previewController draftController controllerTrace"),
    ("Gameplay", "verify_rules_editor verify_mechanics", "rulesWorkspace inspectRules saveRules retargetRuleObject importRuleTemplate exportRuleTemplate instantiateRuleTemplate"),
    ("Story and combat", "verify_sideview verify_combat_timeline verify_combat", "draftStoryText checkStoryDraft"),
    ("Audio", "verify_sideview verify_hud", "importStorySound importUiMusic"),
    ("Game interface", "verify_hud", "starterUiFonts readStarterFontSource readExistingFontSource pickUiFontSource saveBakedUiFont bakeStarterFont importUiFont rebakeUiFont"),
    ("Rendering", "verify_materials verify_emitter_resources verify_render_authoring", "draftShader emitterLibrary saveEmitter materialLibrary materialSourceRead materialIncludeSave materialSave materialUndo materialUnique materialPreview materialCamera"),
    ("Art library", "verify_asset_controls verify_art_viewer verify_polygon_art", "projectArtwork importAsset artState artCatalog inspectArtworkDeletion deleteArtwork readVector saveVector reloadVector cropArt"),
    ("Art generation", "verify_asset_generation verify_art verify_painted_authoring", "artGenerationProgress artQueue saveArtQueue importArtReferences addArtDirection removeArtDirection saveStyle useStyle saveArtDefaults generateArt cancelArt adoptArt restoreArt"),
    ("Assisted edits", "verify_painted_authoring verify_editor", "authorModels generateProposal cancelProposal createIdea applyProposal undoProposal"),
    ("Playtest and export", "verify_editor verify_rules_editor verify_adventure_editor", "validate inspectProjectDraft runRuleScenarios ruleDebugCommand ruleDebugState explainRuleTrace play stopPlay openExportFolder exportProject"),
]
EVENT_CHECKS = {
    "studio-dock-event": "verify_floating_docks", "studio-status": "verify_editor",
    "studio-project-artwork-changed": "verify_tauri --only formats", "studio-proposal-progress": "verify_tauri --only projectIdea",
    "studio-art-progress": "verify_art --fixture", "studio-appearance": "verify_appearance",
}
COMMAND_CHECKS = {
    "createIdea": ["verify_tauri --only projectIdea"],
    "cancelProposal": ["verify_tauri --only projectIdea"],
    "generateProposal": ["verify_tauri --only projectIdea", "verify_rules --fixture"],
    "applyProposal": ["verify_rules --fixture"],
    "undoProposal": ["verify_rules --fixture", "verify_tauri --only clipTransaction"],
    "explainRuleTrace": ["verify_rules --fixture"],
    "projectArtwork": ["verify_tauri --only formats"],
    "authorModels": ["verify_tauri --only formats", "verify_rules --fixture"],
    "importFrameSequence": ["verify_tauri --only atlasImports", "verify_painted_authoring"],
    "renameAnimationClip": ["verify_sprite_sheet", "verify_tauri --only clipTransaction"],
    "importUiMusic": ["verify_tauri --only campaignAudioDialogue"],
    "openExportFolder": ["verify_signal_workshop"],
    "exportProject": ["verify_tauri --only exportAndLaunch"],
    "play": ["verify_tauri --only moveAndReopen"],
    "stopPlay": ["verify_tauri --only moveAndReopen"],
    **{cmd: ["verify_tauri --only interfaceFonts"] for cmd in
       "starterUiFonts readStarterFontSource pickUiFontSource readExistingFontSource saveBakedUiFont bakeStarterFont importUiFont rebakeUiFont".split()},
}

WORKFLOWS = [
    ("Create and reopen projects", "StarterBrowser.tsx", "project_browser blank_starters empty_project"),
    ("Workspace navigation and appearance", "WorkflowShell.tsx Appearance.tsx", "workflows appearance"),
    ("Native frame and detached editing", "FloatingDock.tsx", "window floating_docks"),
    ("Room canvas, physics and reusable branches", "MapCanvas.tsx roomPhysics.ts", "scene_workspace room_physics scenery_resize"),
    ("Room and scenery deletion", "RoomDeletion.tsx", "room_deletion scenery_deletion"),
    ("Tile painting and shared TileSets", "TileTools.tsx", "editor tilesets"),
    ("Doors and campaign links", "AdventureWorkspace.tsx AdventureSpatial.tsx", "depot game_catalog adventure_editor campaign_spatial"),
    ("Artwork sources, references and generation", "Art.tsx ArtworkLibrary.tsx ArtGeneration.tsx", "art art_viewer asset_controls asset_generation"),
    ("Clips, rigs, sheets and controller graphs", "ClipWorkbench.tsx RigPanel.tsx ControllerGraph.tsx", "sprite_sheet animation_authoring controller_graph painted_authoring"),
    ("Vector art and polygon editing", "VectorLayers.tsx PolygonEditor.tsx", "polygon_art vector_showcase"),
    ("Object mechanics and controls", "RoomMechanicsInspector.tsx MechanicBindings.tsx", "mechanics mechanic_bindings mechanic_graphics project_actions grapple_rope ladder stages"),
    ("Rules, scenarios and debugger", "RulesWorkspace.tsx RuleDebugger.tsx", "rules rules_editor"),
    ("Story, combat and timelines", "StoryConversations.tsx CombatTimeline.tsx", "sideview signal_workshop hollowmere combat combat_timeline"),
    ("HUD, lighting and material authoring", "HudEditor.tsx Rendering2DPanel.tsx ShaderMaterials.tsx", "hud emitter_resources materials render_authoring"),
]


def inventory():
    cmds = {cmd: (family, checks.split()) for family, checks, names in FAMILIES for cmd in names.split()}
    baseline = (STUDIO / "desktop/main.cjs").read_text("utf-8") + (STUDIO / "desktop/dock-windows.cjs").read_text("utf-8")
    expected = set(re.findall(r"(?:case\s+|(?:command|cmd)\s*===\s*)'(\w+)'", baseline))
    if set(cmds) != expected:
        raise ValueError(f"Command map mismatch. Missing {expected - cmds.keys()}, extra {cmds.keys() - expected}")
    events = set(re.findall(r"ipcRenderer\.on\('(studio-[\w-]+)'", (STUDIO / "desktop/preload.cjs").read_text("utf-8")))
    if set(EVENT_CHECKS) != events:
        raise ValueError(f"Event map mismatch: {events ^ set(EVENT_CHECKS)}")
    sources = {p.relative_to(STUDIO).as_posix(): p.read_text("utf-8") for p in (STUDIO / "src-tauri/src").rglob("*.rs")}
    if not COMMAND_CHECKS.keys() <= expected:
        raise ValueError(f"Unknown mapped commands: {COMMAND_CHECKS.keys() - expected}")
    for name, (family, checks) in sorted(cmds.items()):
        checks = COMMAND_CHECKS.get(name, checks)
        # Look only for match arms and comparisons. Mentions elsewhere cannot implement a command.
        pattern = re.compile(r'"' + name + r'"(?:\s*\|\s*"[\w-]+")*\s*(?:=>|if\s|[!=]=)|[!=]=\s*"' + name + r'"')
        locations = [f"{path}:{src[:m.start()].count(chr(10))+1}" for path, src in sources.items() if (m := pattern.search(src))]
        for check in checks:
            if not (STUDIO / f"{check.split()[0]}.cjs").exists():
                raise FileNotFoundError(check)
        yield dict(kind="command", name=name, workspace=family, rust=locations, checks=checks)
    for name, check in sorted(EVENT_CHECKS.items()):
        pattern = re.compile(r'emit(?:_to)?\([^)]*?"' + name + r'"')
        locations = [f"{path}:{src[:m.start()].count(chr(10))+1}" for path, src in sources.items() if (m := pattern.search(src))]
        yield dict(kind="event", name=name, workspace="Editor notifications", rust=locations, checks=[check])
    remaining = {p.stem for p in STUDIO.glob("verify_*.cjs")} - {"verify_navigation", "verify_tauri"}
    for name, components, checks in WORKFLOWS:
        files = [f"src/{f}" for f in components.split()]
        tests = [f"verify_{check}" for check in checks.split()]
        for file in [*files, *(test + ".cjs" for test in tests)]:
            if not (STUDIO / file).is_file():
                raise FileNotFoundError(file)
        remaining.difference_update(tests)
        yield dict(kind="workflow", name=name, workspace=name, frontend=files, checks=tests)
    if remaining:
        raise ValueError(f"Unmapped editor workflow checks: {sorted(remaining)}")


def observed_in(runs: list[Path]) -> dict[tuple[str, str], set[str]]:
    observed: dict[tuple[str, str], set[str]] = {}
    for run in runs:
        results = json.loads((run / "results.json").read_text("utf-8-sig"))
        for name, result in results.items():
            if result != "passed":
                continue
            for log in (run / name).glob("bridge-*.json"):
                counts = json.loads(log.read_text("utf-8"))
                for kind in ("command", "event"):
                    for operation, count in counts[kind].items():
                        if count:
                            observed.setdefault((kind, operation), set()).add(f"{run.name}/{name}")
    return observed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--require-all", action="store_true", help="Fail when any command or event has no native handler")
    parser.add_argument("--run", type=Path, action="append", default=[],
                        help="Include bridge calls and events observed in passing packaged cases from this results folder")
    options = parser.parse_args()
    rows = list(inventory())
    if options.run:
        observations = observed_in(options.run)
        for row in rows:
            if row["kind"] != "workflow":
                row["observed_in"] = sorted(observations.get((row["kind"], row["name"]), ()))
    if options.json:
        print(json.dumps(rows, indent=2))
    else:
        for row in rows:
            location = ", ".join(row.get("frontend", row.get("rust", []))) or "native implementation pending"
            print(f'{row["workspace"]} | {row["name"]} | {location} | {", ".join(row["checks"])}')
            if row.get("observed_in"):
                print("  Observed in", ", ".join(row["observed_in"]))
    if options.require_all and any(not (row.get("frontend") or row.get("rust")) for row in rows):
        raise SystemExit(1)
