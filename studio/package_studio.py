"""Bundle the desktop editor, its 2D starters and an offline Windows exporter."""

import argparse
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory, mkdtemp
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile


STUDIO = Path(__file__).resolve().parent
ROOT = STUDIO.parent
sys.path.insert(0, str(ROOT))
from engine.project import project_manifest
from engine.windows_export import _DIGEST, _RUNTIME, _URL, _install_engine, _install_runtime
from shader_tools import install as install_shader_tools
from engine.starters import starter_catalog

DIST_NAME = "Liquid-Windows-x64"
EXE_NAME = "Liquid.exe"
FORMER_DIST = "Liquidation-Studio-Windows-x64"
PACK = STUDIO / ".pack"
PILLOW_WHEEL = "pillow-13.0.0-cp314-cp314-win_amd64.whl"
PILLOW_URL = "https://files.pythonhosted.org/packages/50/e2/7ad17747517e4c813dca78257d6bb593466f8231baf1384bc98d92745edb/" + PILLOW_WHEEL
PILLOW_SHA256 = "f7cbb7a64e7ec664775195e4f81923bc8a93d9451b963f844e59118f63147a7a"


def install_font_baker(runtime: Path) -> None:
    cached = PACK / PILLOW_WHEEL
    if cached.is_file():
        data = cached.read_bytes()
    else:
        with urlopen(PILLOW_URL, timeout=60) as response:
            data = response.read()
    if sha256(data).hexdigest() != PILLOW_SHA256:
        raise ValueError(f"Font baking library checksum mismatch for {PILLOW_WHEEL}")
    if not cached.is_file():
        with TemporaryDirectory(dir=PACK) as temp:
            download = Path(temp) / PILLOW_WHEEL
            download.write_bytes(data)
            download.replace(cached)
    # Keep the wheel's native libraries, package metadata and redistribution notices.
    with ZipFile(BytesIO(data)) as wheel:
        wheel.extractall(runtime)


def _install_template(resources: Path, template: str, identity: str) -> None:
    source = ROOT / "engine" / "example" / template
    target_folder = resources / "templates" / identity
    manifest = project_manifest(source)
    if not manifest.complete:
        raise ValueError(manifest.describe(source))
    for item in [source / "project.toml", *(entry.path for entry in manifest.files)]:
        target = target_folder / item.relative_to(source)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(item, target)
    if (source / ".blank").is_dir():
        shutil.copytree(source / ".blank", target_folder / ".blank")
    subprocess.run([resources / "runtime" / "python.exe", "-B", resources / "service.py",
                    "validate", target_folder], cwd=resources, check=True)


def build_host() -> Path:
    npm, cargo = shutil.which("npm.cmd"), shutil.which("cargo")
    if not npm or not cargo:
        raise RuntimeError("Building Studio requires npm and the Windows MSVC Rust toolchain.")
    subprocess.run([npm, "run", "build"], cwd=STUDIO, check=True)
    args = [cargo, "build", "--locked", "--manifest-path", "src-tauri/Cargo.toml",
            "--release", "--target", "x86_64-pc-windows-msvc", "--message-format=json-render-diagnostics"]
    result = subprocess.run(args, cwd=STUDIO, check=True, stdout=subprocess.PIPE, encoding="utf-8")
    for line in result.stdout.splitlines():
        data = json.loads(line)
        if data.get("executable") and data["target"]["name"] in {"liquid", "liquid-studio", "liquidation-studio"}:
            return Path(data["executable"])
    raise RuntimeError("Cargo did not produce the Studio executable.")

def starter_templates():
    for starter in starter_catalog(include_empty=True):
        yield starter, starter["template"], starter["id"]
        for variant in starter.get("fighterRules", []):
            if "template" in variant:
                yield starter, variant["template"], variant["template"]


def make_blank(source: Path, kits: Path, identity: str, starter: dict) -> None:
    subprocess.run(["node", "-e",
        "const [src,parent,id,profile,mode,tutorial]=process.argv.slice(1);"
        "require('./desktop/project.cjs').create(src,parent,id,profile,mode,tutorial||undefined)",
        str(source), str(kits), identity, starter["defaultProfile"],
        "empty" if identity == "empty-2d" else "blank", starter["id"] if starter.get("tutorial") else ""],
        cwd=STUDIO, check=True)


def prepare_dev_kits() -> None:
    resources = PACK / "dev-resources"
    resources.mkdir(parents=True, exist_ok=True)
    target = resources / "blank-templates"
    with TemporaryDirectory(dir=resources) as temp:
        kits = Path(temp) / "generated"
        kits.mkdir()
        for starter, template, identity in starter_templates():
            make_blank(ROOT / "engine/example" / template, kits, identity, starter)
        backup = Path(temp) / "previous"
        if target.exists():
            target.rename(backup)
        try:
            kits.rename(target)
        except OSError:
            if backup.exists():
                backup.rename(target)
            raise
    print(target)


def install_resources(resources: Path, runtime_zip: Path) -> None:
    resources.mkdir(parents=True)
    for name in ("service.py", "material_compiler.py", "material_preview.py", "shader_source.py"):
        shutil.copyfile(STUDIO / name, resources / name)
    install_shader_tools(resources / "shader-tools")
    _install_runtime(resources / "runtime", runtime_zip)
    install_font_baker(resources / "runtime")
    _install_engine(resources / "runtime" / "engine")
    shutil.copyfile(runtime_zip, resources / "python-runtime.zip")
    kits = resources / "blank-templates"
    kits.mkdir()
    for starter, template, identity in starter_templates():
        _install_template(resources, template, identity)
        make_blank(resources / "templates" / identity, kits, identity, starter)
        subprocess.run([resources / "runtime/python.exe", "-B", resources / "service.py",
                        "validate", kits / identity], cwd=resources, check=True)


def verify_pair(folder: Path, archive: Path, launch_extracted: bool = False) -> None:
    files = {p.relative_to(folder.parent).as_posix(): p for p in folder.rglob("*") if p.is_file()}
    with ZipFile(archive) as bundle, TemporaryDirectory(prefix="Extracted Studio ", dir=folder.parent) as extracted:
        names = bundle.namelist()
        if len(names) != len(files) or set(names) != set(files):
            raise ValueError("Archive file list differs from the staged distribution.")
        bundle.extractall(extracted)
        for name, source in files.items():
            if sha256((Path(extracted) / name).read_bytes()).digest() != sha256(source.read_bytes()).digest():
                raise ValueError(f"Extracted contents differ for {name}")
        if launch_extracted:
            # A real runtime is installed on the test workstation. Exercise the
            # launcher's absent-registry-value branch in a separate command process.
            registry = Path(extracted) / "empty registry fixture"
            registry.mkdir()
            (registry / "reg.cmd").write_text("@exit /b 1\r\n", encoding="ascii")
            shutil.copyfile(Path(extracted) / folder.name / "Launch.cmd", registry / "Launch.cmd")
            env = {**os.environ, "PATH": str(registry) + os.pathsep + os.environ["PATH"]}
            probe = subprocess.run([os.environ["ComSpec"], "/d", "/c", "Launch.cmd"],
                                   cwd=registry, stdin=subprocess.DEVNULL,
                                   env=env, text=True, capture_output=True, timeout=15)
            if probe.returncode != 1 or "Microsoft Edge WebView2 Runtime" not in probe.stdout:
                raise RuntimeError("The launcher did not explain the missing WebView2 prerequisite.")
            for case in ("moveAndReopen", "exportAndLaunch"):
                subprocess.run(["node", STUDIO / "verify_tauri.cjs", "--folder", Path(extracted) / folder.name,
                                "--only", case], cwd=STUDIO, check=True)


def promote_candidate(candidate: Path) -> None:
    candidate = candidate.resolve(strict=True)
    if not candidate.is_relative_to(PACK.resolve()) or candidate.name != DIST_NAME:
        raise ValueError(f"Choose the verified {DIST_NAME} folder in studio/.pack/.")
    staged = (candidate, candidate.with_suffix(".zip"))
    verify_pair(*staged)
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    published = tuple(dist / item.name for item in staged)
    former_pair = (dist / FORMER_DIST, dist / (FORMER_DIST + ".zip"))
    currents = [pair for pair in (former_pair, published) if any(item.exists() for item in pair)]
    for pair in currents:
        if not pair[0].is_dir() or not pair[1].is_file():
            raise ValueError(f"Both the published folder and ZIP must exist before replacing {pair[0].name}.")
    rollback = Path(mkdtemp(prefix="Studio rollback ", dir=PACK))
    moves: list[tuple[Path, Path]] = []
    try:
        for pair in currents:
            for item in pair:
                target = rollback / item.name
                item.rename(target)
                moves.append((item, target))
        for src, dst in zip(staged, published, strict=True):
            src.rename(dst)
            moves.append((src, dst))
    except OSError:
        for src, dst in reversed(moves):
            dst.rename(src)
        raise
    print(published[0] / "Launch.cmd")
    print(published[1])
    if any(rollback.iterdir()):
        print("Previous distribution:", rollback)
    else:
        rollback.rmdir()


def editor_package(destination: Path, runtime_zip: Path | None, executable: Path | None = None) -> None:
    destination = destination.resolve()
    archive = destination.with_name(destination.name + ".zip")
    if destination.exists() or archive.exists():
        raise FileExistsError(f"Choose a new package destination: {destination}")
    if sys.platform != "win32" or platform.machine().lower() not in ("amd64", "x86_64"):
        raise RuntimeError("Packaging requires Windows x64, Node.js and npm.")
    executable = executable.resolve(strict=True) if executable else build_host()
    if runtime_zip is None:
        runtime_zip = STUDIO / ".pack" / _RUNTIME
        if not runtime_zip.is_file():
            runtime_zip.parent.mkdir(exist_ok=True)
            with urlopen(_URL, timeout=60) as response:
                data = response.read()
            if sha256(data).hexdigest() != _DIGEST:
                raise ValueError("Downloaded Python runtime checksum mismatch")
            runtime_zip.write_bytes(data)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=destination.parent) as temporary:
        folder = Path(temporary) / destination.name
        folder.mkdir()
        shutil.copyfile(executable, folder / EXE_NAME)
        shutil.copyfile(STUDIO / "Launch.cmd", folder / "Launch.cmd")
        install_resources(folder / "resources", runtime_zip.resolve())
        zipped = Path(temporary) / archive.name
        with ZipFile(zipped, "w", compression=ZIP_DEFLATED, compresslevel=4, strict_timestamps=False) as bundle:
            for file in sorted(folder.rglob("*")):
                if file.is_file():
                    bundle.write(file, Path(folder.name) / file.relative_to(folder))
        verify_pair(folder, zipped)
        folder.rename(destination)
        try:
            zipped.rename(archive)
        except OSError:
            destination.rename(folder)
            raise
    print(destination / EXE_NAME)
    print(archive)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare-dev-kits", action="store_true", help="Generate blank starters for a development host")
    parser.add_argument("--output", type=Path, help="Empty destination for the candidate distribution")
    parser.add_argument("--native-exe", type=Path, help="Use an already built Tauri release executable")
    parser.add_argument("--promote", type=Path, help="Publish a staged folder and matching ZIP after acceptance")
    parser.add_argument("--verify-archive", type=Path, help="Compare the folder and ZIP, then launch Studio and an exported game from the extracted ZIP")
    parser.add_argument("--runtime-zip", type=Path, help="Official embeddable Windows x64 Python archive")
    options = parser.parse_args()
    PACK.mkdir(exist_ok=True)
    if options.verify_archive:
        if options.output or options.native_exe or options.runtime_zip or options.promote or options.prepare_dev_kits:
            parser.error("--verify-archive takes the staged folder as its only argument")
        folder = options.verify_archive.resolve(strict=True)
        verify_pair(folder, folder.with_suffix(".zip"), launch_extracted=True)
    elif options.prepare_dev_kits:
        if options.output or options.native_exe or options.runtime_zip or options.promote:
            parser.error("--prepare-dev-kits does not take packaging options")
        prepare_dev_kits()
    elif options.promote:
        if options.output or options.native_exe or options.runtime_zip:
            parser.error("--promote takes the verified candidate folder as its only argument")
        promote_candidate(options.promote)
    else:
        destination = options.output or Path(mkdtemp(prefix="Windows candidate ", dir=PACK)) / DIST_NAME
        editor_package(destination, options.runtime_zip, options.native_exe)
