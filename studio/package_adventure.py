"""Build the editable Nassau project and standalone game from the same approved files."""
from __future__ import annotations

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from engine.project import project_manifest
from engine.windows_export import export_windows
from engine.vector import load_svg

SOURCE = ROOT / "proj"
RUNTIME = ROOT / "studio/.pack/python-3.14.10-embed-amd64.zip"
STUDIO_PROJECT = "Liquid-Studio-Project"
STANDALONE = "Liquid-Game-Windows-x64"


def read(file: Path):
    return json.loads(file.read_text(encoding="utf-8-sig"))


def digest(file: Path) -> str:
    return sha256(file.read_bytes()).hexdigest()


def check_sources(project: Path) -> tuple[int, int]:
    store = project / ".studio/asset-generation"
    refs = {file.name:digest(file) for file in (store/"references").iterdir() if file.is_file()}
    expected = {str(p.relative_to(project).as_posix()) for folder in ("art","sound","ui","rigs","controllers")
                for p in (project / folder).rglob("*") if p.suffix.lower() in {".png",".svg",".json",".wav"}}
    drawings = read(store/"geometry.json")
    expected.update("art/"+filename for filename in drawings)
    expected.update("sound/"+name+".wav" for name in ("payout","ui","footstep","drive","alert","impact","harbour"))
    expected.update({"ui/advances.json","ui/letterforms.png","rigs/banker.json","controllers/banker.json"})
    seen = set()
    def provider(record):
        if record["model"] != "gpt-6.2-astra" or record["effort"] != "ultra" or not record["generationId"]:
            raise ValueError("Generation did not use the required model and reasoning effort")
        if "HIGH-RESOLUTION, HIGH-FIDELITY ASSETS ONLY." not in record["prompt"]:
            raise ValueError("Missing the requested quality direction")
        supplied = {item["name"]:item["sha256"] for item in record["references"]}
        if not refs or supplied != refs or len(record["references"]) != len(refs):
            raise ValueError("The generation inputs do not match the full reference gallery")
    for file in sorted([*(store/"svg").glob("*.json"), *(store/"outputs").glob("*.json")]):
        row = read(file)
        asset = row["asset"]
        if asset in seen or asset not in expected or digest(project / asset) != row["sha256"]:
            raise ValueError(f"Unexpected or changed generated asset: {asset}")
        seen.add(asset)
        if "source" in row:
            provider(row)
            artwork = load_svg(project/asset)
            geometry = drawings[Path(asset).name]
            if (artwork.width, artwork.height) != (geometry["width"], geometry["height"]) or not artwork.triangles(4):
                raise ValueError(f"Invalid drawing at production scale: {asset}")
            if digest(store / row["source"]) != row["sha256"]:
                raise ValueError(f"Edited or missing original output for {asset}")
        else:
            for original in row["sources"]:
                author = read(store / original["record"])
                provider(author)
                if original["generationId"] != author["generationId"]:
                    raise ValueError(f"Generation ID mismatch for {asset}")
    if expected != seen:
        raise ValueError(f"Assets awaiting approved generation: {sorted(expected-seen)}")
    return len(seen),len(refs)


def archive(folder: Path) -> Path:
    name = folder.with_suffix(".zip")
    with ZipFile(name,"x",compression=ZIP_DEFLATED,compresslevel=4,strict_timestamps=False) as output:
        for f in sorted(folder.rglob("*")):
            if f.is_file():
                output.write(f, Path(folder.name) / f.relative_to(folder))
    return name


def package(destination: Path) -> None:
    destination.mkdir(parents=True,exist_ok=True)
    names = (STUDIO_PROJECT, STANDALONE)
    for name in names:
        for target in (destination/name,destination/(name+".zip")):
            if target.exists():
                raise FileExistsError(target)
    report = check_sources(SOURCE)
    with TemporaryDirectory(dir=destination,prefix=".nassau-release-") as temp:
        stage = Path(temp)
        project, game = (stage / n for n in names)
        shutil.copytree(SOURCE,project,ignore=shutil.ignore_patterns("__pycache__","*.pyc","*.pending.json","*.tmp",".ruff_cache",".pytest_cache"))
        subprocess.run(["node", ROOT/"studio/index_adventure_art.cjs", project],check=True)
        check_sources(project)
        manifest = project_manifest(project)
        if not manifest.complete:
            raise ValueError(manifest.describe(project))
        subprocess.run([sys.executable, "-B", ROOT/"studio/service.py", "validate",project],cwd=ROOT,check=True,
                       env=dict(os.environ,PYTHONPATH=str(ROOT)))
        export_windows(project,game,runtime_zip=RUNTIME)
        packaged = {p.relative_to(game/"game") for p in (game/"game").rglob("*") if p.is_file()}
        dependencies = {f.path.relative_to(project) for f in manifest.files}
        if packaged != dependencies or any(".studio" in file.parts for file in packaged):
            raise ValueError("Standalone asset set differs from the runtime dependencies")
        for name in packaged:
            if digest(project/name) != digest(game/"game"/name):
                raise ValueError(f"Edited and playable versions disagree on {name}")
        subprocess.run([os.environ["COMSPEC"],"/d","/c","Launch.cmd","--smoke","--new-game"],
                       cwd=game,timeout=120,check=True)
        for folder in (game,project):
            archive(folder)
        for folder in (game,project):
            folder.rename(destination/folder.name)
            folder.with_suffix(".zip").rename(destination/(folder.name+".zip"))
    print(f"Released {report[0]} verified assets, created using {report[1]} unique references.")


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output",type=Path,default=ROOT/"dist")
    parser.add_argument("--check-only",action="store_true")
    args=parser.parse_args()
    if args.check_only:
        print(check_sources(SOURCE))
    else:
        package(args.output.resolve())
