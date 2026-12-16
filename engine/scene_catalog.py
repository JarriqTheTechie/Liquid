"""Project scene catalog and native travel between room, campaign and arena scenes."""

from __future__ import annotations

import argparse
import builtins
from contextlib import nullcontext
from dataclasses import dataclass, field
from hashlib import sha256
from importlib import import_module
from importlib.machinery import PathFinder, SourceFileLoader
import json
from math import hypot, isfinite
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import ModuleType

from .assets import AssetDirectory
from .input import Controls
from .persistence import SaveSlots, game_save_directory
from .scene import SceneFile, SceneManager
from .world2d import Vec2


CATALOG = "scene-catalog.json"


def scene_catalog(root: Path) -> dict:
    data = json.loads((root / CATALOG).read_bytes())
    rows = data["scenes"]
    if data.get("version") != 1 or not isinstance(rows, list) or not rows:
        raise ValueError("Expected a version 1 scene catalog with a starting scene")
    ids = set()
    for row in rows:
        key, relative = row["id"], Path(row["project"])
        if (
            not isinstance(key, str)
            or not key.strip()
            or key in ids
            or key in (".", "..")
            or Path(key).name != key
        ):
            raise ValueError(f"Duplicate or missing catalog scene ID {key!r}")
        folder = (root / relative).resolve()
        if (
            relative.anchor
            or not folder.is_relative_to(root.resolve())
            or not (folder / "game.json").is_file()
        ):
            raise ValueError(f"Scene {key} needs a project inside this game")
        ids.add(key)
    if data["start"] not in ids:
        raise ValueError("Choose a catalog start scene")
    for row in rows:
        for portal in row.get("portals", []):
            if portal.get("to") not in ids:
                raise ValueError(f"{row['id']}: unknown portal destination")
            rectangle = "width" in portal or "height" in portal or portal.get("shape") == "rectangle"
            for field_name in (
                "x",
                "y",
                "arrivalX",
                "arrivalY",
                *(("width", "height") if rectangle else ("radius",)),
            ):
                value = portal.get(field_name)
                if (
                    type(value) not in (float, int)
                    or not isfinite(value)
                    or field_name in ("radius", "width", "height")
                    and value <= 0
                ):
                    raise ValueError(f"{row['id']}: invalid portal {field_name}")
            for name in ("level", "arrivalLevel"):
                if name in portal and not isinstance(portal[name], str):
                    raise ValueError(f"{row['id']}: invalid portal {name}")
    return data


@dataclass
class TravelState:
    player_id: str = "player"
    inventory: dict = field(default_factory=dict)
    visited: set[str] = field(default_factory=set)
    progress: dict = field(default_factory=dict)


class _ProjectLoader(SourceFileLoader):
    """Resolve a game's ordinary sibling imports under its private package, including deferred imports."""

    def exec_module(self, module):
        package = module.__name__.partition(".")[0]
        root = _scene_imports.roots[package]

        def local_import(name, globals=None, locals=None, fromlist=(), level=0):
            first = name.partition(".")[0]
            if not level and ((root / (first + ".py")).is_file() or (root / first / "__init__.py").is_file()):
                result = builtins.__import__(
                    package + "." + name, globals, locals, fromlist or ("__name__",), 0
                )
                return result if fromlist else sys.modules[package + "." + first]
            return builtins.__import__(name, globals, locals, fromlist, level)

        module.__dict__["__builtins__"] = {**vars(builtins), "__import__": local_import}
        super().exec_module(module)


class _SceneImports:
    def __init__(self):
        self.roots = {}

    def find_spec(self, fullname, path, target=None):
        if fullname.partition(".")[0] not in self.roots or path is None:
            return None
        spec = PathFinder.find_spec(fullname, path, target)
        if spec and isinstance(spec.loader, SourceFileLoader):
            spec.loader = _ProjectLoader(fullname, spec.origin)
        return spec


_scene_imports = _SceneImports()


def _project_module(root):
    package = "_studio_scene_" + sha256(str(root).encode()).hexdigest()[:20]
    if package not in sys.modules:
        namespace = ModuleType(package)
        namespace.__path__ = [str(root)]
        sys.modules[package] = namespace
        _scene_imports.roots[package] = root
        if _scene_imports not in sys.meta_path:
            sys.meta_path.insert(0, _scene_imports)
    return import_module(package + ".main")


class CatalogGame:
    def __init__(self, root: Path, storage: Path, *, start: str | None = None, resume: bool = True):
        self.root = root.resolve()
        catalog = scene_catalog(self.root)
        self.rows = {row["id"]: row for row in catalog["scenes"]}
        self.state = TravelState(catalog.get("player", "player"))
        self.storage = storage
        self.slots = SaveSlots(storage, schema_version=1)
        self.saved = {}
        self.custom = set()
        self.arenas = set()
        previous = {}
        if resume and not start:
            try:
                previous = self.slots.load("catalog")
            except FileNotFoundError:
                pass
            if not isinstance(previous, dict):
                raise ValueError("Invalid catalog save")
            if previous.get("player", self.state.player_id) == self.state.player_id:
                self.state.inventory.update(previous.get("inventory", {}))
                self.state.progress.update(previous.get("progress", {}))
                self.state.visited.update(set(previous.get("visited", [])) & self.rows.keys())
                self.saved = {
                    key: value for key, value in previous.get("scenes", {}).items() if key in self.rows
                }
            else:
                previous = {}
        self.controls = Controls()
        self.hosts = {}
        self.active = ""
        self.manager = None
        self._latched = False
        self.travel(
            start or (previous.get("active") if previous.get("active") in self.rows else catalog["start"])
        )

    def _open(self, row):
        from .adventure_data import AdventureCampaign
        from .adventure_view import AdventureView
        from .platformfighter_game import FighterGame
        from .sideview_game import Sideview

        root = (self.root / row["project"]).resolve()
        config = json.loads((root / "game.json").read_bytes())
        starter = config["starter"]
        store = self.storage / row["id"]
        module = _project_module(root)
        factory = config.get("catalogFactory")
        if factory is not None or hasattr(module, "open_catalog_scene"):
            factory = "open_catalog_scene" if factory is None else factory
            if not isinstance(factory, str) or not factory.isidentifier():
                raise ValueError("catalogFactory must name a function in main.py")
            opener = getattr(module, factory, None)
            if not callable(opener):
                raise ValueError(f"{row['id']}: define {factory} in main.py")
            self.custom.add(row["id"])
            host = opener(row, self.state, store)
        elif starter == "adventure":
            host = AdventureView(
                AdventureCampaign.load(root), AssetDirectory(root), config, store, resume=False
            )
            host.manager = SceneManager(SceneFile(scene=host.scene, assets=AssetDirectory(root)))
        elif starter == "platformfighter":
            host = FighterGame(root, preset=row.get("match"), mode="solo")
            self.arenas.add(row["id"])
        elif starter in ("sideview", "sideview-action"):
            host = getattr(module, "Sideview", Sideview)(
                root, level_id=row.get("level"), save_directory=store, resume=False
            )
        else:
            host = getattr(module, {"depot": "Depot", "bellhop": "Bellhop"}[starter])(
                root=root, level_id=row.get("level"), save_directory=store, resume=False
            )
        if (
            hasattr(getattr(host, "rules", None), "checkpoint")
            and row["id"] not in self.custom
            and host.rules.slots is None
        ):
            host.rules.slots = SaveSlots(store / "catalog-room", schema_version=1)
        if record := self.saved.get(row["id"]):
            self._restore(row["id"], host, record)
        return host, host.controls.mechanic_bindings

    def _inventory(self, host):
        if hasattr(getattr(host, "game", None), "state"):
            return host.game.state.get("inventory")
        rules = getattr(host, "rules", None)
        runtime = getattr(rules, "runtime", None) or getattr(host, "input_rules", None)
        return runtime.state.get("inventory") if runtime else None

    def _save_inventory(self, host):
        inventory = self._inventory(host)
        if inventory is not None:
            known = getattr(getattr(host, "game", None), "tables", {}).get("items")
            retained = {k: v for k, v in self.state.inventory.items() if known is not None and k not in known}
            self.state.inventory = {**retained, **inventory}

    def _record_host(self):
        host = self.hosts[self.active][0]
        if self.active in self.custom:
            record = {"custom": host.save_catalog_state()} if hasattr(host, "save_catalog_state") else {}
        elif self.active in self.arenas:
            record = {}
            if s := host.session:
                combat = s.battle.combat
                record["round"] = {
                    k: getattr(s, k)
                    for k in (
                        "remaining",
                        "round_number",
                        "round_wins",
                        "intermission",
                        "result",
                        "timed_out",
                    )
                }
                record["winner"] = combat.winner
                record["fighters"] = {
                    role: [f.health, f.controller.position.x, f.controller.position.y]
                    for role, f in (("player", combat.player), ("rival", combat.rival))
                }
            if host.input_rules:
                record["rules"] = host.input_rules.snapshot()
        elif hasattr(getattr(host, "game", None), "state"):
            game = host.game
            if game.spatial:
                game.spatial.capture(game.state)
            SaveSlots(self.storage / self.active / "catalog-world", schema_version=1).save(
                "safehouse", game.state
            )
            record = {"world": True}
        else:
            if hasattr(host, "_store_progress"):
                host._store_progress()
            if not host.rules.active:
                # Projects without an authored rule sheet skip enter_room. Their catalog checkpoint
                # still uses the room session's stable identifier for its collected objects and goals.
                host.rules.runtime.state["room"] = host.rules.room
            if hasattr(host, "_checkpoint"):
                host._checkpoint()
            else:
                host.rules.checkpoint(self.position)
            record = {"room": True}
        point = self.position
        if point is not None:
            record["position"] = [point.x, point.y]
        self.saved[self.active] = record

    def _restore(self, identity, host, record):
        if identity in self.custom:
            if "custom" in record and hasattr(host, "restore_catalog_state"):
                host.restore_catalog_state(record["custom"])
            return
        if identity in self.arenas:
            if host.input_rules and "rules" in record:
                host.input_rules.restore(record["rules"])
            if (session := host.session) and "round" in record:
                for key, value in record["round"].items():
                    setattr(session, key, value)
                combat = session.battle.combat
                combat.winner = record.get("winner")
                for role, (health, x, y) in record["fighters"].items():
                    fighter = getattr(combat, role)
                    fighter.health = health
                    fighter.controller.teleport(Vec2(x, y))
            return
        if record.get("world"):
            game = host.game
            slots = game.slots
            try:
                game.slots = SaveSlots(self.storage / identity / "catalog-world", schema_version=1)
                game.load()
            finally:
                game.slots = slots
            host.update_view()
        elif record.get("room"):
            rules = host.rules
            rules._read_checkpoint()
            if rules.saved_start:
                extra = rules.saved_extra
                if hasattr(host, "shooter"):
                    host.shooter.restore(extra.get("shooter"))
                    host.presentation = extra.get("presentation", {})
                    level = host._open(*rules.saved_start, path=extra.get("path"))
                else:
                    level = host._open(*rules.saved_start)
                host.manager.switch_to(level)

    def _write(self):
        self.slots.save(
            "catalog",
            {
                "active": self.active,
                "player": self.state.player_id,
                "visited": sorted(self.state.visited),
                "inventory": self.state.inventory,
                "progress": self.state.progress,
                "scenes": self.saved,
            },
        )

    def save(self):
        self._save_inventory(self.hosts[self.active][0])
        self._record_host()
        self._write()

    def _body(self):
        host = self.hosts[self.active][0]
        if hasattr(getattr(host, "game", None), "state"):
            return host.game.state
        battle = getattr(getattr(host, "session", None), "battle", None)
        if battle:
            return battle.combat.player.controller
        return getattr(host, "controller", None) or getattr(getattr(host, "game", None), "controller", None)

    @property
    def position(self):
        host = self.hosts[self.active][0]
        if hasattr(host, "catalog_position"):
            return host.catalog_position()
        body = self._body()
        if isinstance(body, dict):
            return Vec2(body["x"], body["y"])
        return body.position if body is not None else None

    def travel(self, destination: str, arrival: Vec2 | None = None, level: str | None = None):
        if destination not in self.rows:
            raise ValueError(f"Unknown catalog scene {destination!r}")
        if self.active:
            outgoing = self.hosts[self.active][0]
            self._save_inventory(outgoing)
            self._record_host()
        if destination not in self.hosts:
            self.hosts[destination] = self._open(self.rows[destination])
        host, bindings = self.hosts[destination]
        inventory = self._inventory(host)
        if not self.state.visited and inventory is not None:
            self.state.inventory.update(inventory)
        elif inventory is not None:
            inventory.clear()
            known = getattr(getattr(host, "game", None), "tables", {}).get("items")
            inventory.update({k: v for k, v in self.state.inventory.items() if known is None or k in known})
        self.active = destination
        self.state.visited.add(destination)
        host.controls = self.controls
        self.controls.mechanic_bindings = bindings
        if destination in self.custom and hasattr(host, "catalog_arrive") and (arrival is not None or level):
            host.catalog_arrive(level, arrival)
        elif (
            level and hasattr(host, "_open") and getattr(getattr(host, "rules", None), "room", None) != level
        ):
            host.manager.switch_to(host._open(level, arrival))
        elif arrival is not None:
            body = self._body()
            if isinstance(body, dict):
                if level:
                    host.place(level)
                body.update(x=arrival.x, y=arrival.y)
                host.update_view()
            elif body is not None:
                body.teleport(arrival)
        current = host.manager.level or host.manager.current
        host.manager.current.travel_state = self.state
        host.manager.current.travel_to = self.travel
        if self.manager is None:
            self.manager = SceneManager(current)
        else:
            self.manager.switch_to(current)
        self._latched = arrival is not None or (destination in self.saved and len(self.hosts) == 1)
        if arrival is not None or level:
            self._record_host()
        self._write()

    def update(self, seconds):
        host = self.hosts[self.active][0]
        if self.active in self.arenas:
            host.update(seconds)
        current = host.manager.level or host.manager.current
        host.manager.current.travel_state = self.state
        host.manager.current.travel_to = self.travel
        self.manager.switch_to(current)
        point = self.position
        if point is None:
            return

        def contains(gate):
            if source := gate.get("level"):
                game = getattr(host, "game", None)
                local = getattr(getattr(host, "rules", None), "room", None)
                if hasattr(game, "state"):
                    local = game.state.get("interior") or game.campaign.district_at(point.x, point.y)
                if self.active in self.arenas:
                    local = host.stage.room
                if hasattr(host, "catalog_level"):
                    local = host.catalog_level()
                if source != local:
                    return False
            dx, dy = point.x - gate["x"], point.y - gate["y"]
            return (
                0 <= dx <= gate["width"] and 0 <= dy <= gate["height"]
                if "width" in gate
                else hypot(dx, dy) <= gate["radius"]
            )

        portal = next((gate for gate in self.rows[self.active].get("portals", []) if contains(gate)), None)
        if portal is None:
            self._latched = False
        elif not self._latched:
            self.travel(
                portal["to"], Vec2(portal["arrivalX"], portal["arrivalY"]), portal.get("arrivalLevel")
            )


def launch(root):
    import engine

    parser = argparse.ArgumentParser()
    parser.add_argument("--scene")
    parser.add_argument("--smoke", action="store_true")
    parser.add_argument("--save-dir", type=Path)
    parser.add_argument("--new-game", action="store_true")
    args = parser.parse_args()
    root = Path(root).resolve()
    config = json.loads((root / "game.json").read_bytes())
    base = Path(os.getenv("LOCALAPPDATA") or os.getenv("XDG_DATA_HOME") or Path.home() / ".local/share")
    identity = sha256(str(config.get("saveId") or root).encode()).hexdigest()[:20]
    isolated = args.smoke or bool(args.scene)
    explicit = args.save_dir or os.getenv("STUDIO_RULE_SAVE_DIR")
    with TemporaryDirectory() if isolated and not explicit else nullcontext(None) as scratch:
        directory = Path(explicit or scratch or game_save_directory(base, identity) / "catalog")
        game = CatalogGame(root, directory, start=args.scene, resume=not (isolated or args.new_game))
        frames = 0

        def frame(_):
            nonlocal frames
            frames += 1
            if args.smoke and frames >= 6:
                engine.request_quit()

        engine.run(
            config["title"],
            scene=game.manager,
            asset_dir=root,
            controls=game.controls,
            fixed_step=engine.FixedStep(hz=64),
            on_update=game.update,
            on_frame=frame,
        )
        game.save()


if __name__ == "__main__":
    launch(Path.cwd())
