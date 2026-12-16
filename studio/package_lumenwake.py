"""Build and exercise the Lumenwake Windows game and its editable Studio project."""

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from engine.project import project_manifest
from engine.windows_export import export_windows
from studio.package_rule_examples import archive
from studio.service import run
from studio.verify_rules_release import archive_matches

SOURCE = ROOT / "engine/example/lumenwake"
RUNTIME = ROOT / "studio/.pack/python-3.14.10-embed-amd64.zip"
STUDIO = ROOT / "dist/Liquid-Windows-x64/Liquid.exe"


def read(file: Path) -> Any:
    return json.loads(file.read_bytes())


def png_size(file: Path) -> tuple[int, int]:
    with file.open("rb") as stream:
        header = stream.read(24)
    if len(header) != 24 or not header.startswith(b"\x89PNG\r\n\x1a\n") or header[12:16] != b"IHDR":
        raise ValueError(f"Invalid PNG: {file}")
    return struct.unpack(">II", header[16:24])


def validate_art(project: Path) -> None:
    state = read(project / ".studio/art.json")
    provenance = {r["referenceId"]: r for r in read(project / ".studio/reference-sources.json")["images"]}
    versions = {v["id"]: v for v in state["versions"]}
    refs = {r["id"]: r for r in state["requestReferences"]}
    if not refs or set(provenance) != set(refs):
        raise ValueError("The Studio reference library and source manifest disagree.")
    for key, row in refs.items():
        file = project / row["file"]
        origin = provenance[key]
        if not origin["source_page"] or not origin["direct_url"] or origin["studioFile"] != row["file"]:
            raise ValueError(f"Incomplete reference attribution: {row['name']}")
        if png_size(file) != (row["width"], row["height"]) or sha256(file.read_bytes()).hexdigest() != key:
            raise ValueError(f"Damaged reference snapshot: {row['name']}")
    paint_sources = read(project / ".studio/painted-sources.json")
    for source in paint_sources.values():
        if not source["prompt"] or not source["generationId"]:
            raise ValueError("A painted source is missing its prompt or generation identifier.")
        for field in ("sourceFile", "projectReference"):
            file = project / source[field]
            if sha256(file.read_bytes()).hexdigest() != file.stem:
                raise ValueError(f"Damaged painted source or reference: {file.name}")
    targets = {file.relative_to(project).as_posix() for file in (project / "art").glob("*.png")}
    if targets != set(state["active"]):
        raise ValueError(f"Runtime art and active revisions disagree: {targets ^ set(state['active'])}")
    for target in sorted(targets):
        row = versions.get(state["active"].get(target))
        if not row or row["target"] != target:
            raise ValueError(f"No active Studio revision for {target}")
        revision = project / row["file"]
        if revision.read_bytes() != (project / target).read_bytes() or png_size(revision) != (row["width"], row["height"]):
            raise ValueError(f"Active revision differs from the runtime image: {target}")
        seen = set()
        while not row.get("generationId") and row.get("parentId") in versions and row["id"] not in seen:
            seen.add(row["id"])
            row = versions[row["parentId"]]
        if not row.get("generationId") or not row.get("sourceFile") or not (
                row.get("projectReferences") or row.get("requestReferences")):
            raise ValueError(f"Missing generated source or request references for {target}")
        source = project / row["sourceFile"]
        if sha256(source.read_bytes()).hexdigest() != source.stem:
            raise ValueError(f"Original generator output differs for {target}")
        for key in row.get("generationRequests", []):
            if paint_sources[key]["sourceFile"] not in row["sources"]:
                raise ValueError(f"Missing source sheet for {target}: {key}")
        for ref in row.get("requestReferences", []):
            if ref["id"] not in refs or ref["file"] != refs[ref["id"]]["file"]:
                raise ValueError(f"Unresolved reference in {target}")


def validate_rules(project: Path) -> list[str]:
    run("validate", project, [])
    scenarios = read(project / ".studio/rule-tests.json")
    report = run("rule-scenarios", project, [], {"scenarios": scenarios})
    if not isinstance(report, dict) or not isinstance(report.get("results"), list):
        raise ValueError("The scenario runner returned an invalid result.")
    results = report["results"]
    if not scenarios or len(results) != len(scenarios) or any(not r["passed"] for r in results):
        errors = [{"id": r["id"], "steps": r["steps"]} for r in results if not r["passed"]]
        raise ValueError(f"Incomplete or failing Lumenwake scenarios: {errors}")
    print(f"{len(results)} editable rule scenarios passed.")
    return [room["id"] for room in read(project / "game.json")["levels"]]


def compare_runtime(project: Path, game: Path) -> None:
    manifest = project_manifest(project)
    entries = {f.path.relative_to(project) for f in manifest.files}
    actual = {f.relative_to(game / "game") for f in (game / "game").rglob("*") if f.is_file()}
    required = {Path("rules.json"), *(file.relative_to(project) for directory in ("art", "rigs", "controllers")
                                     for file in (project / directory).rglob("*") if file.is_file())}
    if not manifest.complete or entries != actual or not required <= actual:
        raise ValueError(f"Export differs from runtime manifest: {(entries ^ actual) | (required - actual)}")
    for path in actual:
        if any(part.startswith(".") or part == "__pycache__" for part in path.parts):
            raise ValueError(f"Editor data in standalone game: {path}")
        if (project / path).read_bytes() != (game / "game" / path).read_bytes():
            raise ValueError(f"Standalone file differs from the editable source: {path}")


REPLAY = """
import json, pathlib, sys
import engine
from engine.input import Key
from main import Lumenwake
root = pathlib.Path(sys.executable).resolve().parent
assert pathlib.Path(engine.__file__).resolve().is_relative_to(root), engine.__file__
tape = json.loads(pathlib.Path(sys.argv[1]).read_bytes())
game = Lumenwake(save_directory=pathlib.Path(sys.argv[2]), resume=False)
frames = [engine.InputFrame(held=frozenset(Key[key] for key in span['keys']))
          for span in tape['frames'] for _ in range(span['ticks'])]
visited = []
deaths = []
def held(tick):
    room = game.game.course.id
    if not visited or room != visited[-1]:
        visited.append(room)
    deaths.append(game.game.deaths)
    return frames[tick]
engine.run_headless(scene=game.manager, controls=game.controls, ticks=len(frames), inputs=held)
state = game.rules.runtime.state
expected = tape['expected']
result = {'won':game.game.won, 'collected':len(state['collected']), 'deaths':max([*deaths,game.game.deaths])}
assert result == expected, (result,expected)
assert state['objectives']['wake-lens'] == 'complete', state['objectives']
assert visited == ['intake','arboretum','intake','arboretum','lens'], visited
print(f'Packaged input replay: {len(frames)} ticks, {visited}, {result}, lens objective complete.')
"""


def check_standalone(game: Path, rooms: list[str], captures: Path, replay: Path, *, orbital: bool = False) -> None:
    captures.mkdir()
    with TemporaryDirectory() as tmp:
        env = {**os.environ, "STUDIO_RULE_SAVE_DIR": tmp, "STUDIO_RULE_DEBUG": "0", "PYTHONDONTWRITEBYTECODE": "1"}
        def launch(*args: str) -> None:
            result = subprocess.run([os.environ["COMSPEC"], "/d", "/c", "Launch.cmd", *args],
                                    cwd=game, env=env, capture_output=True, text=True, timeout=90)
            if result.returncode:
                raise RuntimeError(f"Launch {args}: {result.stdout}\n{result.stderr}")
        for room in rooms:
            launch("--level", room, "--smoke", "--mute")
        subprocess.run([game / "runtime/python.exe", "-B", "-c", REPLAY, replay, tmp],
                       cwd=tmp, env=env, check=True, timeout=90)
        for room, shot in [("intake", "intake"), ("arboretum", "bloom"), ("lens", "observatory"), ("lens", "ending")]:
            output = captures / (shot + ".png")
            if shot == "ending":
                launch("--replay", str(replay), "--capture", str(output), "--frames", "5", "--mute")
            else:
                launch("--level", room, "--shot", shot, "--capture", str(output), "--mute")
            width, height = png_size(output)
            print(f"Captured {shot} in the standalone renderer at {width}×{height}.")
        motion = captures / ("Orbital-Deco-in-motion.png" if orbital else "Lumenwake-in-motion.png")
        launch("--mute", "--replay", str(replay), "--motion", str(motion),
               "--segment", "52:151", "--segment", "438:529", "--segment", "555:626",
               "--segment", "1164:1272")
        data = motion.read_bytes()
        control = data.index(b"acTL")
        if png_size(motion) != (640, 360) or int.from_bytes(data[control + 4:control + 8], "big") < 60:
            raise ValueError("Gameplay motion capture is incomplete.")
        if orbital:
            close = captures / "keeper-closeup.png"
            launch("--mute", "--replay", str(replay), "--capture-zoom", "4", "--motion", str(close),
                   "--segment", "52:151")
            if png_size(close) != (640, 360):
                raise ValueError("Missing 4x gameplay close-up")
            encoder = shutil.which("ffmpeg")
            if encoder is None:
                try:
                    from imageio_ffmpeg import get_ffmpeg_exe
                except ImportError as error:
                    raise RuntimeError("Encoding the Orbital Deco gameplay reel requires ffmpeg or imageio-ffmpeg.") from error
                encoder = get_ffmpeg_exe()
            subprocess.run([encoder, "-hide_banner", "-loglevel", "error", "-ignore_loop", "1", "-i", motion,
                            "-ignore_loop", "1", "-i", close, "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0",
                            "-an", "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags",
                            "+faststart", captures / "Orbital-Deco-in-motion.mp4"], check=True)


EDITOR_CHECK = """
const { launchDesktop }=require('./verification/desktop.cjs');
const { workflow,tab }=require('./verify_navigation.cjs');
const assert=require('node:assert/strict');
(async()=>{
  const [exe,project,profile]=process.argv.slice(1);
  const env={...process.env,STUDIO_CODEX:profile+'/offline.exe'};
  const app=await launchDesktop({executablePath:exe,args:['--user-data-dir='+profile],env});
  try{
    await app.configure(({files},path)=>{files.open=async()=>({canceled:false,filePaths:[path]})},project);
    const page=await app.firstWindow(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const button=name=>page.getByRole('button',{name,exact:true});
    await button('Open project').click();
    await page.getByLabel('Room canvas').waitFor();
    await workflow(page,'Gameplay');
    await page.getByLabel('Find rules').waitFor();
    const rules=await page.evaluate(()=>window.studio.invoke('rulesWorkspace'));
    assert(rules.rules.rules.length>0 && rules.scenarios.length>0);
    const events=new Set(rules.catalog.filter(e=>e.available).map(e=>e.id));
    assert(rules.rules.rules.filter(r=>r.enabled!==false).every(r=>events.has(r.when.event)));
    assert.deepEqual(rules.problems.filter(p=>p.severity==='error'),[]);
    await workflow(page,'Art');
    await tab(page,'Create & Revise').click();
    const art=await page.evaluate(async()=>{
      const s=await window.studio.invoke('artState');
      const active=Object.entries(s.active).map(([target,id])=>s.versions.find(v=>v.id===id&&v.target===target));
      const previews=[...s.requestReferences,...active,...active.flatMap(v=>v.requestReferences??[])];
      for(const ref of previews){
        const im=new Image();im.src=ref.url;await im.decode();
        if(!im.naturalWidth || !im.naturalHeight)throw Error('Unreadable preview '+ref.file);
      }
      return {references:s.requestReferences.length,targets:active.map(v=>v.target),versions:s.versions.length};
    });
    await page.getByLabel('Target PNG').fill('art/intake.png');
    await tab(page,'History').click();
    await page.locator('.revision-grid img').first().waitFor();
    assert(art.targets.length>=7 && art.versions>=7 && art.references>0);
    assert.deepEqual(errors,[]);
    console.log('Packaged Studio opened the project and decoded its reference and version previews.',JSON.stringify(art));
  }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
"""


def check_editor(project: Path, studio: Path) -> None:
    with TemporaryDirectory() as profile:
        subprocess.run(["node", "-e", EDITOR_CHECK, str(studio), str(project), profile], cwd=ROOT / "studio",
                       check=True, timeout=120)


def package(output: Path, runtime: Path, studio: Path, *, orbital: bool = False) -> None:
    name = "Lumenwake-Orbital-Deco" if orbital else "Lumenwake"
    project_name, game_name, captures_name = (name + suffix for suffix in ("-Studio-Project", "-Windows-x64", "-Captures"))
    if not orbital:
        validate_art(SOURCE)
    output.mkdir(parents=True, exist_ok=True)
    targets = [project_name, game_name, project_name + ".zip", game_name + ".zip", captures_name]
    for name in targets:
        if (output / name).exists():
            raise FileExistsError(f"Choose an unused output directory for this release: {output / name}")
    with TemporaryDirectory(dir=output, prefix=".lumenwake-stage-") as tmp:
        stage = Path(tmp)
        project, game = stage / project_name, stage / game_name
        if orbital:
            from engine.example.lumenwake_orbital import materialize
            from engine.vector import load_svg
            materialize(project)
            for svg in (project / "art").rglob("*.svg"):
                if not load_svg(svg).triangles(1):
                    raise ValueError(f"No visible geometry in {svg.name}")
        else:
            shutil.copytree(SOURCE, project, ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "*.pyo", ".pytest_cache", ".ruff_cache"))
        rooms = validate_rules(project)
        export_windows(project, game, runtime_zip=runtime)
        compare_runtime(project, game)
        if orbital:
            subprocess.run(["node", ROOT / "studio/verify_vector_showcase.cjs", studio, project],
                           cwd=ROOT / "studio", check=True, timeout=240)
        else:
            check_editor(project, studio)
        check_standalone(game, rooms, stage / captures_name, project / ".studio/route-replay.json", orbital=orbital)
        for folder in (game, project):
            archive(folder)
            archive_matches(folder)
        for name in targets:
            (stage / name).rename(output / name)
            print(output / name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    parser.add_argument("--runtime-zip", type=Path, default=RUNTIME)
    parser.add_argument("--studio", type=Path, default=STUDIO)
    parser.add_argument("--edition", choices=["painted","orbital"], default="painted")
    args = parser.parse_args()
    package(args.output.resolve(), args.runtime_zip.resolve(), args.studio.resolve(), orbital=args.edition == "orbital")
