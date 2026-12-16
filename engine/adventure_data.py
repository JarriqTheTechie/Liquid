"""Validate and resolve data-authored continuous 2D adventure campaigns."""

from __future__ import annotations

import json
import math
from bisect import bisect_right
from collections.abc import Iterable
from copy import deepcopy
from dataclasses import dataclass
from pathlib import Path, PureWindowsPath
from typing import Any, Self

from .starting_camera import StartingCamera

type Row = dict[str, Any]
TABLES = (
    "districts",
    "prefabs",
    "instances",
    "routes",
    "vehicles",
    "holdings",
    "items",
    "contacts",
    "missions",
    "encounters",
    "endings",
    "screens",
)
INTERACTIVE = frozenset(
    {"bank", "safehouse", "shop", "garage", "contact", "escape", "surrender", "vehicle", "dock"}
)
_GRAPHICS = (".png", ".svg")
_ASSET_TYPES = {
    "scene_asset":(".json",),"hudscene":(".json",),"tileset_source":(".json",),
    "normal_map": _GRAPHICS,
    "material": (".json",),
    "art": _GRAPHICS,
    "texture": _GRAPHICS,
    "icon": _GRAPHICS,
    "interiorart": _GRAPHICS,
    "pursuer": _GRAPHICS,
    "rig": (".json",),
    "controller": (".json",),
    "animation_controller": (".json",),
    "metrics": (".json",),
    "sound": (".wav",),
    "music": (".wav",),
}


def number(value: object, label: str, minimum: float | None = None, *, integer: bool = False) -> float:
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
        or (integer and not isinstance(value, int))
        or (minimum is not None and value < minimum)
    ):
        raise ValueError(
            f"{label} must be a finite {'integer' if integer else 'number'}"
            + (f" of at least {minimum:g}" if minimum is not None else "")
        )
    return value


def point(value: object, label: str) -> tuple[float, float]:
    if not isinstance(value, list) or len(value) != 2:
        raise ValueError(f"{label} needs an [x, y] coordinate")
    return number(value[0], label), number(value[1], label)


def relative_file(root: Path | None, name: str) -> str:
    win = PureWindowsPath(name)
    if not name or win.drive or win.root or ".." in win.parts or any(i.startswith(".") for i in win.parts):
        raise ValueError(f"Expected a project-relative asset path, got {name!r}")
    if root is not None:
        path = (root / name).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            raise ValueError(f"Missing project asset: {name}")
    return name


@dataclass(frozen=True, slots=True)
class AdventureRoute:
    row: Row
    points: tuple[tuple[float, float], ...]
    lengths: tuple[float, ...]

    @classmethod
    def read(cls, row: Row) -> Self:
        raw = row.get("points")
        if not isinstance(raw, list) or len(raw) < 2:
            raise ValueError(f"Route {row['id']} needs at least two points")
        points = [point(p, row["id"]) for p in raw]
        if points[-1] != points[0]:
            points += [points[0]] if row.get("loop", True) else list(reversed(points[:-1]))
        lengths = [0.0]
        cleaned = [points[0]]
        for p in points[1:]:
            distance = math.dist(cleaned[-1], p)
            if distance:
                lengths.append(lengths[-1] + distance)
                cleaned.append(p)
        if len(cleaned) < 2:
            raise ValueError(f"Route {row['id']} needs distinct points")
        return cls(row, tuple(cleaned), tuple(lengths))

    def at(self, distance: float) -> tuple[float, float, float]:
        d = distance % self.lengths[-1]
        i = min(bisect_right(self.lengths, d) - 1, len(self.points) - 2)
        x, y = self.points[i]
        dx, dy = self.points[i + 1][0] - x, self.points[i + 1][1] - y
        fraction = (d - self.lengths[i]) / (self.lengths[i + 1] - self.lengths[i])
        return x + dx * fraction, y + dy * fraction, math.atan2(dy, dx)

    def within(self, x: float, y: float, radius: float) -> bool:
        for (ax, ay), (bx, by) in zip(self.points, self.points[1:]):
            dx, dy = bx - ax, by - ay
            t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
            if (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 <= radius**2:
                return True
        return False


def contains(row: Row, x: float, y: float, margin: float = 0.0) -> bool:
    return bool(abs(x - row["x"]) < row["width"] / 2 + margin and abs(y - row["y"]) < row["height"] / 2 + margin)


class AdventureCampaign:
    """An immutable-by-convention project definition shared by simulation, Studio and export."""

    def __init__(self, data: Row, root: Path | str | None = None) -> None:
        if not isinstance(data, dict) or type(data.get("version")) is not int or data["version"] != 1:
            raise ValueError("Expected adventure campaign version 1")
        self.root = Path(root).resolve() if root is not None else None
        self.data = deepcopy(data)
        presentation = self.data.get("presentation", {})
        if not isinstance(presentation, dict):
            raise ValueError("presentation must be an object")
        self.starting_camera = StartingCamera.read(presentation, "presentation")
        self.settings: Row = self.data.get("settings", {})
        if not isinstance(self.settings, dict):
            raise ValueError("settings must be an object")
        self.tables: dict[str, dict[str, Row]] = {}
        for table in TABLES:
            rows = self.data.get(table, [])
            if not isinstance(rows, list):
                raise ValueError(f"{table} must be an array")
            index: dict[str, Row] = {}
            for row in rows:
                if not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row["id"].strip():
                    raise ValueError(f"Each {table} entry needs a stable ID")
                key = row["id"]
                if key.startswith("@") or ":" in key or key in index:
                    raise ValueError(f"Duplicate or reserved {table} ID {key!r}")
                index[key] = row
            self.tables[table] = index
        self._validate()
        self.instances: dict[str, Row] = {}
        for key, row in self.tables["instances"].items():
            resolved = {**self.tables["prefabs"][row["prefab"]], **row, **row.get("overrides", {}), "id": key}
            self.instances[key] = resolved
        self.interactions = [r for r in self.instances.values() if r["kind"] in INTERACTIVE]
        self.obstacles = [r for r in self.instances.values() if r.get("solid")]
        self.collision_cells: dict[tuple[int, int], list[Row]] = {}
        for obstacle in self.obstacles:
            x, y, w, h = (obstacle[k] for k in ("x", "y", "width", "height"))
            for cx in range(math.floor((x - w / 2) / 96), math.floor((x + w / 2) / 96) + 1):
                for cy in range(math.floor((y - h / 2) / 96), math.floor((y + h / 2) / 96) + 1):
                    self.collision_cells.setdefault((cx, cy), []).append(obstacle)
        self.waters = [r for r in self.instances.values() if r["kind"] == "water"]
        self.routes = [AdventureRoute.read(r) for r in self.tables["routes"].values()]
        self.water_routes = [r for r in self.routes if r.row["kind"] == "water"]
        self.water_bounds = [
            (
                min(x for x, _ in r.points) - r.row.get("width", 64) / 2,
                min(y for _, y in r.points) - r.row.get("width", 64) / 2,
                max(x for x, _ in r.points) + r.row.get("width", 64) / 2,
                max(y for _, y in r.points) + r.row.get("width", 64) / 2,
                r,
            )
            for r in self.water_routes
        ]
        self.districts = list(self.tables["districts"].values())
        if not self.districts:
            raise ValueError("Add at least one playable district")
        sx = float(self.settings.get("startX", self.districts[0]["x"] + self.districts[0]["width"] / 2))
        sy = float(self.settings.get("startY", self.districts[0]["y"] + self.districts[0]["height"] / 2))
        if not self.district_at(sx, sy):
            raise ValueError("Player start must be inside a district")
        self.start = sx, sy
        for asset in self.dependencies():
            relative_file(self.root, asset)

    @classmethod
    def load(cls, root: Path | str) -> Self:
        root = Path(root).resolve()
        config = json.loads((root / "game.json").read_text(encoding="utf-8-sig"))
        name = relative_file(root, config.get("adventure", "campaign.json"))
        return cls(json.loads((root / name).read_text(encoding="utf-8-sig")), root)

    def district_at(self, x: float, y: float) -> str:
        for row in self.districts:
            if row["x"] <= x < row["x"] + row["width"] and row["y"] <= y < row["y"] + row["height"]:
                return str(row["id"])
        return ""

    def water_at(self, x: float, y: float) -> bool:
        return any(contains(row, x, y) for row in self.waters) or any(
            left <= x <= right and top <= y <= bottom and route.within(x, y, route.row.get("width", 64) / 2)
            for left, top, right, bottom, route in self.water_bounds
        )

    def dependencies(self) -> set[str]:
        result: set[str] = set()
        if "rendering" in self.data:
            from .assets import AssetDirectory
            from .rendering2d import Rendering2D
            result.update(Rendering2D(self.data["rendering"],AssetDirectory(self.root) if self.root else None,dependency=result.add).dependencies())

        def visit(value: object) -> None:
            if isinstance(value, dict):
                for key, item in value.items():
                    if key.lower() in _ASSET_TYPES and item:
                        formats = _ASSET_TYPES[key.lower()]
                        if not isinstance(item, str) or Path(item).suffix.lower() not in formats:
                            raise ValueError(f"{key} needs a project asset with extension {' or '.join(formats)}")
                        result.add(item)
                    else:
                        visit(item)
            elif isinstance(value, list):
                for item in value:
                    visit(item)

        visit(self.data)
        from .adventure_spatial import spatial_section
        section=spatial_section(self)
        if section and self.root:
            from .scene_branches import expand_scene_branches
            from .assets import AssetDirectory
            expanded=expand_scene_branches(section,AssetDirectory(self.root),dependency=result.add)
            visit(expanded)
            for node in expanded["entities"]:
                if node.get("tileset_source"):
                    path=self.root/relative_file(self.root,node["tileset_source"])
                    if path.is_file():visit(json.loads(path.read_bytes()))
        from .world2d import Camera2D
        camera = Camera2D()
        camera.load_effects({"effects":self.data.get("cameraEffects",[]),"after_hud_effects":self.data.get("cameraAfterHudEffects",[]),
                             "view_effects":self.data.get("cameraViewEffects",{})})
        effects = camera.effect_paths()
        if not all(effect.endswith(".material.json") for effect in effects):
            raise ValueError("Camera effects must be a list of project material files")
        result.update(effects)
        if self.root:
            from .assets import AssetDirectory
            from .material2d import Material2D
            assets = AssetDirectory(self.root)
            for name in tuple(result):
                if name.endswith(".material.json") and (path:=assets._path(name)).is_file():
                    material=Material2D.load(path)
                    result.update(t for t in material.textures if t)
                    for shader,expected in material.source_hashes:
                        material.check_source(shader,assets._path(shader),expected)
                        result.add(shader)
        return result

    def _ref(self, row: Row, field: str, table: str, *, many: bool = False) -> None:
        if field not in row or row[field] in (None, ""):
            return
        values = row[field] if many else [row[field]]
        if not isinstance(values, list) or any(
            not isinstance(v, str) or v not in self.tables[table] for v in values
        ):
            raise ValueError(f"{row.get('id', 'settings')}.{field} must reference {table}")

    def _validate(self) -> None:
        if "saveAnywhere" in self.settings and not isinstance(self.settings["saveAnywhere"], bool):
            raise ValueError("saveAnywhere must be a boolean")
        for name in ("startCash", "escapeFare", "comfortable", "millionaire"):
            if name in self.settings:
                number(self.settings[name], name, 0, integer=True)
        for name in (
            "daySeconds",
            "interactionRadius",
            "encounterInterval",
            "walkSpeed",
            "escapeRadius",
            "apprehensionSeconds",
        ):
            if name in self.settings:
                number(self.settings[name], name, 0.001)
        for name in (
            "investigationPerMinute",
            "bountyPerMinute",
            "restSeconds",
            "repairPerPoint",
            "inventoryCapacity",
        ):
            if name in self.settings:
                number(self.settings[name], name, 0)
        for name in ("startX", "startY", "openingHour"):
            if name in self.settings:
                number(self.settings[name], name)
        self._ref(self.settings, "escapeMission", "missions")
        self._ref(self.settings, "escapeTarget", "instances")

        def fields(table: str, keys: Iterable[str], minima: tuple[float | None, ...]) -> None:
            for row in self.tables[table].values():
                for key, limit in zip(keys, minima):
                    number(row.get(key), f"{row['id']}.{key}", limit)

        fields("districts", ("x", "y", "width", "height"), (None, None, 0.001, 0.001))
        fields("instances", ("x", "y"), (None, None))
        fields("prefabs", ("width", "height"), (0.001, 0.001))
        fields("holdings", ("seconds",), (0.001,))
        fields(
            "vehicles",
            ("speed", "acceleration", "handling", "durability", "capacity"),
            (0.001, 0.001, 0.001, 0.001, 0),
        )
        for table in ("vehicles", "items", "contacts", "missions", "holdings"):
            for row in self.tables[table].values():
                if not isinstance(row.get("name"), str) or not row["name"].strip():
                    raise ValueError(f"{row['id']} needs a display name")
        for row in self.tables["items"].values():
            if row.get("kind", "food") not in ("food", "medical", "clothing", "recovery", "equipment", "capacity"):
                raise ValueError(f"Unknown item kind on {row['id']}")
            number(row.get("power", 0), row["id"], 0)
        for table, key in (
            ("items", "price"),
            ("vehicles", "price"),
            ("holdings", "value"),
            ("missions", "reward"),
        ):
            for row in self.tables[table].values():
                number(row.get(key, 0), f"{row['id']}.{key}", 0, integer=True)
        for table in ("holdings", "missions"):
            for row in self.tables[table].values():
                if number(row.get("stage", 1), f"{row['id']}.stage", 1, integer=True) > 5:
                    raise ValueError(f"{row['id']}.stage must be between 1 and 5")
        for row in self.tables["prefabs"].values():
            if not isinstance(row.get("kind"), str):
                raise ValueError(f"{row['id']} needs a prefab kind")
        for row in self.tables["instances"].values():
            if not isinstance(row.get("prefab"), str) or row["prefab"] not in self.tables["prefabs"]:
                raise ValueError(f"{row['id']} needs a valid prefab")
            overrides = row.get("overrides", {})
            if not isinstance(overrides, dict) or overrides.keys() & {"id", "prefab", "x", "y"}:
                raise ValueError(f"{row['id']} has invalid instance overrides")
            merged = {**self.tables["prefabs"][row["prefab"]], **row, **overrides}
            if not isinstance(merged.get("name"), str) or not merged["name"].strip():
                raise ValueError(f"{row['id']} needs a placement or prefab display name")
            number(merged["width"], row["id"], 0.001)
            number(merged["height"], row["id"], 0.001)
            for key, table, many in (
                ("items", "items", True),
                ("vehicle", "vehicles", False),
                ("contact", "contacts", False),
            ):
                self._ref(merged, key, table, many=many)
            self._ref(merged, "escapeTarget", "instances")
            if merged["kind"] == "vehicle" and not merged.get("vehicle"):
                raise ValueError(f"{row['id']} needs a vehicle model")
            for key in ("price", "upgradePrice", "storageCapacity"):
                if key in merged:
                    number(merged[key], f"{row['id']}.{key}", 0, integer=True)
            for key in ("openHour", "closeHour"):
                if key in merged and number(merged[key], key, 0) > 24:
                    raise ValueError(f"{row['id']}.{key} exceeds 24")
            for key in ("radius", "restSeconds"):
                if key in merged:
                    number(merged[key], key, 0)
        for row in self.tables["routes"].values():
            if row.get("kind") not in ("road", "water", "walk"):
                raise ValueError(f"{row['id']} needs a road, water or walk route")
            self._ref(row, "vehicle", "vehicles")
            number(row.get("speed", 35), row["id"], 0)
            number(row.get("count", 1), row["id"], 0, integer=True)
        flags: set[str] = set()
        for row in self.tables["contacts"].values():
            self._ref(row, "instance", "instances")
            if not isinstance(row.get("dialogue"), str):
                raise ValueError(f"{row['id']} needs dialogue")
            labels: set[str] = set()
            for choice in row.get("choices", []):
                cid = choice.get("id")
                if not isinstance(cid, str) or not cid.strip() or ":" in cid or "/" in cid or cid in labels:
                    raise ValueError(f"{row['id']} needs unique choice IDs")
                if not isinstance(choice.get("label"), str):
                    raise ValueError(f"{cid} needs a choice label")
                number(choice.get("price", 0), cid, 0, integer=True)
                number(choice.get("relationship", 0), cid, integer=True)
                labels.add(cid)
                flags.add(row["id"] + "/" + cid)
                if flag := choice.get("flag"):
                    if not isinstance(flag, str):
                        raise ValueError(f"{cid} needs a valid choice flag")
                    flags.add(flag)
            for window in row.get("schedule", []):
                if not window.get("instance"):
                    raise ValueError(f"{row['id']}: a schedule needs an instance")
                self._ref(window, "instance", "instances")
                for key in ("from", "to"):
                    if number(window.get(key), row["id"], 0) > 24:
                        raise ValueError(f"{row['id']}: invalid schedule hour")
        for row in self.tables["missions"].values():
            for key, table, many in (
                ("source", "instances", False),
                ("target", "instances", False),
                ("requires", "missions", True),
                ("relationship", "contacts", False),
                ("requiresHolding", "holdings", False),
            ):
                self._ref(row, key, table, many=many)
            if not row.get("source") or not row.get("target"):
                raise ValueError(f"Mission {row['id']} needs a source and target")
            if row.get("objective", "visit") not in ("visit", "drive", "boat", "fight"):
                raise ValueError(f"Unknown objective for {row['id']}")
            if row.get("requiresChoice") and row["requiresChoice"] not in flags:
                raise ValueError(f"{row['id']}.requiresChoice references an unknown dialogue decision")
            if "distance" in row:
                number(row["distance"], row["id"], 0)
            if abs(number(row.get("minRelationship", -2), row["id"], integer=True)) > 2:
                raise ValueError(f"{row['id']}: relationship thresholds range from -2 to 2")
        visited: set[str] = set()

        def check_mission(key: str, trail: set[str]) -> None:
            if key in trail:
                raise ValueError(f"Mission prerequisites contain a cycle at {key}")
            if key not in visited:
                for parent in self.tables["missions"][key].get("requires", []):
                    check_mission(parent, trail | {key})
                visited.add(key)

        for key in self.tables["missions"]:
            check_mission(key, set())
        for row in self.tables["encounters"].values():
            if row.get("kind") not in ("combat", "boss", "pursuit"):
                raise ValueError(f"Unknown encounter kind for {row['id']}")
            number(row.get("duration", 30), row["id"], 1)
            number(row.get("damage", 10), row["id"], 0)
            self._ref(row, "target", "instances")
            self._ref(row, "districts", "districts", many=True)
        for row in self.tables["endings"].values():
            if "trigger" in row and row["trigger"] not in ("escape", "apprehended", "eliminated", "surrender"):
                raise ValueError(f"{row['id']} has an unknown ending trigger")
            for field in ("minWealth", "maxWealth", "minStage", "minSettled", "priority"):
                if field in row:
                    number(row[field], field, 0, integer=True)
            if row.get("minWealth", 0) > row.get("maxWealth", math.inf):
                raise ValueError(f"{row['id']} has an invalid wealth range")
            if row.get("requiresChoice") and row["requiresChoice"] not in flags:
                raise ValueError(f"{row['id']} references an unknown dialogue decision")
            for variant in row.get("variations", []):
                self._ref(variant, "contact", "contacts")
                if not isinstance(variant.get("text"), str):
                    raise ValueError(f"{row['id']} needs variation text")
                if variant.get("flag") and variant["flag"] not in flags:
                    raise ValueError(f"{row['id']} variation references an unknown decision")
