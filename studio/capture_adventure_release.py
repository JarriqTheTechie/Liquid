"""Capture the shipped Windows game at native 1080p and verify the actual framebuffer output."""
from __future__ import annotations

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops, ImageStat


ROOT = Path(__file__).resolve().parents[1]
LOCATIONS = ("opening", "resort", "downtown", "financial", "harbour", "residential", "commercial",
             "industrial", "waterfront", "bank", "safehouse", "shop", "drive", "boating", "pursuit",
             "night-street", "journal", "opening-replay")

# Start each street photograph at an actual venue and take a few steps along the sidewalk.
STREETS = {"resort":("garden-suite","RIGHT",26), "downtown":("jules","LEFT",21),
           "financial":("archive","DOWN",18), "harbour":("inez","RIGHT",31),
           "residential":("coral-house","LEFT",24), "commercial":("grocery","LEFT",19),
           "industrial":("sol","LEFT",27)}


def scene_arguments(export, scratch, shot):
    if shot in STREETS or shot=="boating":
        if shot=="boating":
            prefix,direction,ticks=["--shot","boating"],"RIGHT",75
        else:
            venue,direction,ticks=STREETS[shot]
            prefix=["--level",venue]
        reference=json.loads((export/"game/replays/opening.json").read_bytes())
        frame={**reference["frames"][0],"held":["Key."+direction]}
        reference["frames"]=[frame]*ticks
        recording=scratch/(shot+"-walk.json")
        recording.write_text(json.dumps(reference),encoding="utf-8")
        return [*prefix,"--replay",str(recording)]
    return ["--replay","replays/opening.json"] if shot=="opening-replay" else ["--shot",shot]


def audit(path: Path):
    with Image.open(path) as frame:
        frame.load()
        if frame.size != (1920, 1080):
            raise ValueError(f"{path.name} rendered at {frame.size}, expected 1920 x 1080")
        view = frame.convert("RGB").resize((120, 68), Image.Resampling.BOX)
    # Inspect the part of the viewport used for the world. Corner HUD text alone must not pass this check.
    world = view.crop((12, 17, 105, 53))
    rgb = ImageStat.Stat(world)
    if max(rgb.stddev) < 12 or max(rgb.mean) < 18 or min(rgb.mean) > 246:
        raise ValueError(f"{path.name} has an empty world viewport")
    return view, {"file":path.name, "width":1920, "height":1080,
                  "sha256":sha256(path.read_bytes()).hexdigest(), "size":path.stat().st_size}


def capture(export: Path, output: Path, shots, frames: int, resume: bool):
    export, output = export.resolve(), output.resolve()
    launcher = export/"Launch.cmd"
    if not launcher.is_file():
        raise FileNotFoundError(launcher)
    output.mkdir(parents=True, exist_ok=True)
    previews = {}
    report = []
    with TemporaryDirectory(prefix="nassau-release-captures-") as directory:
        for index,shot in enumerate(shots,1):
            path=output/(shot+".png")
            if not (resume and path.is_file()):
                args = scene_arguments(export,Path(directory),shot)
                # Capture to a temporary file so an interruption never replaces a verified screenshot.
                frame_path=path.with_suffix(".part.png")
                try:
                    result=subprocess.run([os.environ["COMSPEC"],"/d","/c","Launch.cmd",*args,"--capture",str(frame_path),
                                           "--frames",str(frames),"--mute","--save-dir",str(Path(directory)/shot)],
                                          cwd=export,capture_output=True,text=True,timeout=300,check=True)
                    if shot in STREETS or shot=="opening-replay":
                        snapshots=[json.loads(line) for line in result.stdout.splitlines() if line.startswith("{")]
                        state=snapshots[-1]
                        if shot in STREETS and state["district"]!=shot:
                            raise ValueError(f"Walk from {STREETS[shot][0]} ended in {state['district']}")
                        if shot=="opening-replay" and (state["district"]!="financial" or state["mission"]!="closing-bell"
                                or state["pending"]["id"]!="a" or state["page"]!="journal" or state["vehicle"]!="bank-car"):
                            raise ValueError(f"Unexpected outcome of exported control recording: {state}")
                    audit(frame_path)
                    frame_path.replace(path)
                except subprocess.CalledProcessError as exc:
                    raise RuntimeError(f"{shot}: {exc.stdout}\n{exc.stderr}") from exc
                finally:
                    frame_path.unlink(missing_ok=True)
            view,row=audit(path)
            for other,previous in previews.items():
                error=ImageStat.Stat(ImageChops.difference(view,previous)).mean
                if max(error)<.7: raise ValueError(f"{shot} repeats {other}")
            previews[shot]=view
            report.append(row)
            print(f"[{index}/{len(shots)}] {path.name}  {row['size']:,} bytes",flush=True)
    if set(shots)==set(LOCATIONS):
        (output/"captures.json").write_text(json.dumps({"source":export.name,"screenshots":report},indent=2)+"\n",
                                            encoding="utf-8")
    return report


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--export", type=Path, default=ROOT/"dist/Liquid-Game-Windows-x64")
    p.add_argument("--output", type=Path, default=ROOT/"dist/Liquid-Game-Captures")
    p.add_argument("--shot", action="append", choices=LOCATIONS, help="capture individual shots for rapid iteration")
    p.add_argument("--frames", type=int, default=8)
    p.add_argument("--resume", action="store_true", help="audit and reuse existing completed captures")
    a=p.parse_args()
    if a.frames<1: p.error("--frames must be positive")
    capture(a.export,a.output,tuple(a.shot or LOCATIONS),a.frames,a.resume)
