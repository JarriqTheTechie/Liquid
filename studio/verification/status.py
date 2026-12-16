"""Summarize the migrated desktop suites from disposable verification results."""

import argparse
from datetime import datetime
import json
from pathlib import Path

from parity import STUDIO, WORKFLOWS

PACK = STUDIO / ".pack"
BASELINE = {name for _, _, names in WORKFLOWS for name in names.split()} - {"art", "materials"}


def read(file):
    return json.loads(file.read_text("utf-8-sig"))


def summary(extra, sha256=None):
    details = read(extra) if extra.exists() else {}
    runs = details.get("runs", {})
    verified = details.get("verifiedRuns", {})
    cases = {name: [] for name in BASELINE}
    for run in PACK.glob("Workspace verification *"):
        if not (run / "results.json").exists():
            continue
        metadata = read(run / "run.json") if (run / "run.json").is_file() else {}
        candidates = read(run / "candidates.json") if (run / "candidates.json").is_file() else {}
        receipts = read(run / "receipts.json") if (run / "receipts.json").is_file() else {}
        candidate = metadata.get("executable") or runs.get(run.name, "candidate unrecorded")
        for name, result in read(run / "results.json").items():
            if name not in cases:
                continue
            fingerprint = receipts.get(name, {}).get("sha256", verified.get(run.name, {}).get(name, ""))
            if sha256 and fingerprint.lower() != sha256.lower():
                continue
            log = run / (name + ".log")
            cases[name].append(dict(status=result, candidate=candidates.get(name, candidate), evidence=str(log.relative_to(PACK)),
                                    when=datetime.fromtimestamp(log.stat().st_mtime).isoformat(timespec="seconds")))
    for name, entries in details.get("external", {}).items():
        cases[name].extend(row for row in entries if not sha256 or row.get("sha256", "").lower() == sha256.lower())
    notes = details.get("notes", {})
    lines = ["# Packaged Windows workflow verification", "",
             "Each row represents an original Electron UI suite and its real Tauri verification.", "",
             "| Studio verifier | Latest result | Last passing candidate | Evidence for latest result | Follow-up |",
             "|---|---|---|---|---|"]
    counts = {"passed": [], "failed": [], "unrun": []}
    previous_passes = []
    for name, entries in sorted(cases.items()):
        ordered = sorted(entries, key=lambda entry: entry["when"])
        result = ordered[-1] if ordered else {}
        passing = next((entry for entry in reversed(ordered) if entry["status"] == "passed"), {})
        if passing:
            previous_passes.append(name)
        status = result.get("status", "unrun")
        counts[status].append(name)
        candidate = passing.get("candidate", "")
        if candidate.lower().endswith(".exe"):
            candidate = Path(candidate).parent.parent.name
        evidence = result.get("evidence", "")
        lines.append(f"| {name} | {status} | {candidate} | {evidence} | {notes.get(name, '')} |")
    totals = [f"{len(names)} {status}" for status, names in counts.items()]
    lines.insert(2, f"Updated {datetime.now().isoformat(timespec='seconds')}. {len(previous_passes)} of {len(BASELINE)} suites have passed on a Tauri candidate. Latest results have {', '.join(totals)}.\n")
    if sha256:
        lines.insert(3, f"Executable SHA-256 `{sha256.lower()}`\n")
    return "\n".join(lines) + "\n", counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--extra", type=Path, default=PACK / "tauri-tools/ui-reports.json")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--sha256", help="Only include test results for this verified binary digest")
    args = parser.parse_args()
    report, counts = summary(args.extra, args.sha256)
    if args.output:
        args.output.write_text(report, "utf-8")
        print(", ".join(f"{key} {len(values)}" for key, values in counts.items()))
    else:
        print(report, end="")
