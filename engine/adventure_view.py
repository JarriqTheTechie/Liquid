"""Playable presentation for standalone, data-authored Adventure projects."""

from __future__ import annotations

import argparse
from contextlib import nullcontext
from hashlib import sha256
import json
from math import atan2, cos, degrees, dist, isfinite, sin
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import engine

from .adventure import AdventureCampaign, AdventureGame
from .adventure_data import Row
from .adventure_rules import AdventureRules
from .adventure_ui import ScreenCanvas, color
from .assets import AssetDirectory, TextureData
from .control_prompts import ControlPrompt, PromptRow
from .cutout import CutoutRig
from .geometry import Color, WHITE
from .input import Controls, GamepadButton as Pad, Key, StickSource
from .mechanic_bindings import MechanicBindings
from .mesh_builder import AtlasRegion
from .ui import _default_font
from .world2d import Sprite, Transform2D, Vec2, art_profile
from .rendering2d import Rendering2D
from .property_animation2d import PropertyAnimation2D
from .persistence import game_save_directory


_PIXEL = TextureData(width=1, height=1, rgba=b"\xff" * 4)
_DISC = TextureData(width=40, height=40, rgba=b"".join(
    bytes((255, 255, 255, max(0, min(255, round((20 - dist((x + .5, y + .5), (20, 20))) * 255)))))
    for y in range(40) for x in range(40)
))
_SURFACE = "#192e31"
_INK = "#f8ead4"
_ACCENT = "#f4c98e"


def _color(value: object, fallback: str) -> Color:
    if isinstance(value, str):
        try:
            return color(value)
        except ValueError:
            pass
    return color(fallback)


class AdventureView:
    """Connect the common Adventure simulation and rules to native controls and 2D rendering."""

    def __init__(self, campaign: AdventureCampaign, assets: AssetDirectory, config: Row,
                 storage: Path | None, *, resume: bool = True) -> None:
        self.game = AdventureGame(campaign, storage)
        self.controls = Controls()
        self.controls.mechanic_bindings = MechanicBindings.read(config.get("mechanicBindings"), "adventure")
        self.title = str(config.get("title", "Top-down Adventure"))
        self.scene = self.game.spatial.scene if self.game.spatial else engine.Scene()
        if self.game.spatial:self.game.spatial.native_ticks=True
        self.scene.art_profile=art_profile(config.get("artProfile","vector"))
        self.scene.on_update=self.tick
        self.scene.camera2d.load_effects({"effects":campaign.data.get("cameraEffects",[]),
            "after_hud_effects":campaign.data.get("cameraAfterHudEffects",[]),"view_effects":campaign.data.get("cameraViewEffects",{})})
        if "rendering" in campaign.data and not self.game.spatial:
            self.scene.rendering2d = Rendering2D(campaign.data["rendering"],assets)
        self.canvas = ScreenCanvas(self.scene, _default_font())
        self.guide: PromptRow | None = None
        self.selected = 0
        self.menu_open = False
        self.profile = campaign.data.get("presentation", {})
        self.timeline = PropertyAnimation2D(campaign.data["timeline"]) if "timeline" in campaign.data else None
        self.placements: dict[str, Sprite] = {}
        self.interior = self._sprite(layer=-800)
        self.marker = self._sprite(_DISC, tint=color(_ACCENT), layer=-700)
        self.marker.opacity = .7
        self.heading = self._sprite(_DISC, tint=color("#466963"))
        self.controller: engine.AnimationController2D | None = None
        self.avatar: Sprite | CutoutRig
        if rig := self.profile.get("rig"):
            self.avatar = CutoutRig(assets, rig)
            self.scene.add(self.avatar)
            if graph := self.profile.get("controller"):
                self.controller = engine.AnimationController2D.load(assets, graph, self.avatar)
        else:
            art = self.profile.get("art")
            self.avatar = self._sprite(art or _DISC, tint=WHITE if art else color("#ffefd2"))
            self.avatar.size = Vec2(22, 22)
        districts = campaign.districts
        self.bounds = (
            min(row["x"] for row in districts), min(row["y"] for row in districts),
            max(row["x"] + row["width"] for row in districts), max(row["y"] + row["height"] for row in districts),
        )
        for row in districts:
            w, h = row["width"], row["height"]
            art = row.get("art")
            tint = WHITE if art else _color(row.get("color"), "#49655c")
            self._sprite(art or _PIXEL, tint=tint, layer=-1000, x=row["x"] + w / 2, y=row["y"] + h / 2, w=w, h=h)
        for route in campaign.routes:
            paint, width, layer = {
                "walk": ("#8c8e70", 15, -900), "road": ("#687374", 32, -910), "water": ("#345963", 64, -920)
            }[route.row["kind"]]
            width = route.row.get("width", width)
            painted = _color(route.row.get("color"), paint)
            for x, y in dict.fromkeys(route.points):
                self._sprite(_DISC, tint=painted, layer=layer, x=x, y=y, w=width, h=width)
            segments = {(min(a, b), max(a, b)) for a, b in zip(route.points, route.points[1:])}
            for (x, y), (nx, ny) in sorted(segments):
                self._sprite(tint=painted, layer=layer, x=(x + nx) / 2, y=(y + ny) / 2,
                             w=dist((x, y), (nx, ny)), h=width, angle=degrees(atan2(ny - y, nx - x)))
        if not resume or not self._load(report_missing=False):
            if not self.game.state["message"]:
                self.game.notice(str(campaign.settings.get("openingText", "")))
        self.rules = AdventureRules(self.game, campaign.data)
        self.update_view()

    def _sprite(self, texture: str | TextureData = _PIXEL, *, x: float = 0., y: float = 0.,
                w: float = 1., h: float = 1., angle: float = 0., tint: Color = WHITE, layer: int = 0) -> Sprite:
        sprite = Sprite(texture, transform=Transform2D(position=Vec2(x, y), rotation_degrees=angle),
                        size=Vec2(w, h), tint=tint, layer=layer)
        self.scene.add(sprite)
        return sprite

    def _load(self, *, report_missing: bool = True) -> bool:
        try:
            if self.game.load():
                self.game.notice("Checkpoint loaded.")
                return True
            if report_missing:
                self.game.notice("No checkpoint has been saved.")
        except (OSError, ValueError) as error:
            self.game.notice(f"Could not load checkpoint. {error}")
        return False

    def place(self, key: str) -> None:
        if row := self.game.campaign.instances.get(key):
            x, y = row["x"], row["y"]
        elif district := self.game.tables["districts"].get(key):
            x, y = district["x"] + district["width"] / 2, district["y"] + district["height"] / 2
        else:
            raise ValueError(f"Unknown Adventure district or placement {key}")
        self.game.state.update(x=x, y=y, interior="")
        self.game.starting_camera = None
        self.update_view()

    def _actions(self) -> list[Row]:
        return [option for option in self.game.options() if not option["id"].startswith("info:")]

    def tick(self, dt: float) -> None:
        g, c = self.game, self.controls
        interact = c.pressed(Key.E, Key.ENTER, Pad.SOUTH)
        triggers = []
        if self.menu_open:
            actions = self._actions()
            if not actions or c.pressed(Key.BACKSPACE, Pad.EAST):
                self.menu_open = False
            else:
                direction = int(c.pressed(Key.DOWN, Key.S, Pad.DPAD_DOWN)) - int(c.pressed(Key.UP, Key.W, Pad.DPAD_UP))
                self.selected = (self.selected + direction) % len(actions)
                if interact:
                    picked = actions[self.selected]
                    try:
                        g.act(picked["id"], picked["source"] or None)
                        triggers.append("interact")
                    except (OSError, ValueError) as error:
                        g.notice(str(error))
                    self.menu_open = False
        elif interact and self._actions():
            self.menu_open, self.selected = True, 0
        elif c.pressed(Key.G, Pad.BACK):
            try:
                if g.save():
                    g.notice("Checkpoint saved.")
            except (OSError, ValueError) as error:
                g.notice(str(error))
        elif c.pressed(Key.L, Pad.START):
            self._load()
        else:
            x = c.left_stick.x + int(c.held(Key.D, Key.RIGHT, Pad.DPAD_RIGHT)) - int(c.held(Key.A, Key.LEFT, Pad.DPAD_LEFT))
            for action in c.mechanic_bindings.project_actions:
                if c.action_pressed(action):
                    g.emit("input.pressed", action)
                if c.action_released(action):
                    g.emit("input.released", action)
            y = -c.left_stick.y + int(c.held(Key.S, Key.DOWN, Pad.DPAD_DOWN)) - int(c.held(Key.W, Key.UP, Pad.DPAD_UP))
            sprint = c.held(Key.LEFT_SHIFT, Key.RIGHT_SHIFT, Pad.LEFT_SHOULDER)
            dodge = c.pressed(Key.SPACE, Pad.EAST)
            attack = c.pressed(Key.X, Pad.WEST)
            g.step(dt, x, y, sprint, dodge, attack)
            if dodge:
                triggers.append("dodge")
            if attack:
                triggers.append("strike")
        self._advance_rules(triggers)
        self.update_view()

    def _advance_rules(self,triggers):
        g=self.game
        self.rules.advance()
        if self.controller:
            inputs = {"speed": g.state["speed"]} if "speed" in self.controller.inputs else {}
            self.controller.step(inputs, (event for event in triggers if event in self.controller.events))

    def advance_preview(self, seconds:float) -> None:
        """Sample the game with neutral input in the same order as native fixed updates."""
        from .actor_motion2d import step_actors
        step=1/60
        for _ in range(round(seconds/step)):
            if self.scene.actor_motion:
                step_actors(self.scene,step,None)
            self.scene._advance_animations(step)
            self.game.step(step)
            self._advance_rules(())
            # A track on a branched actor can affect collision or pathfinding on its next tick.
            if self.timeline:
                self._world(self.game.objective())
            if self.scene.collision2d:
                self.scene.collision2d.step_dynamics(step)
                self.scene.collision2d.step_sensors()
        self.update_view()

    def _camera(self) -> tuple[float, float]:
        camera = self.scene.camera2d
        ww, wh = self.scene.viewport.window_size
        if opening := self.game.opening_view():
            return opening.apply(camera, (ww, wh))
        height = self.profile.get("cameraHeight", 360)
        if type(height) not in (int, float) or not isfinite(height) or height <= 0:
            height = 360
        width = height * ww / wh
        l, t, r, b = self.bounds
        state = self.game.state
        cx = (l + r) / 2 if width >= r - l else min(max(state["x"], l + width / 2), r - width / 2)
        cy = (t + b) / 2 if height >= b - t else min(max(state["y"], t + height / 2), b - height / 2)
        camera.zoom = wh / height
        camera.position = Vec2(cx - width / 2, cy - height / 2)
        return width, height

    def _world(self, objective: Row | None) -> None:
        g, s = self.game, self.game.state
        w, h = self._camera()
        inside = g.campaign.instances.get(s["interior"], {}).get("interiorArt")
        self.interior.visible = bool(inside)
        if inside:
            self.interior.texture = inside
            self.interior.size = Vec2(w, h)
            self.interior.transform.position = self.scene.camera2d.position + Vec2(w / 2, h / 2)
        rows = g.world_instances()
        rows.extend({**foe, "id": "@" + foe["id"], "kind": "foe", "width": 20, "height": 20}
                    for foe in g.enemies())
        for actor in g.traffic():
            if actor["art"] or actor["vehicle"]:
                vehicle = g.tables["vehicles"].get(actor["vehicle"], {})
                rows.append({**actor, "id": "@traffic-" + actor["id"], "kind": "vehicle",
                             "width": vehicle.get("width", 28), "height": vehicle.get("height", 16)})
        active = set()
        shown_branches=set()
        for row in rows:
            key, kind = row["id"], row["kind"]
            order=max(0,round((row["y"]-self.bounds[1])*10)) if kind!="water" else -915
            if g.spatial and g.spatial.show(key,row["x"],row["y"],not inside,order):
                shown_branches.add(key);continue
            is_actor = kind in {"contact", "foe"}
            art = row.get("art")
            spr = self.placements.get(key)
            if spr is None:
                self.placements[key] = spr = self._sprite()
            active.add(key)
            spr.texture = art or (_DISC if is_actor else _PIXEL)
            spr.material = row.get("material")
            spr.canvas_layer = row.get("canvas_layer", "")
            spr.normal_map = row.get("normal_map")
            spr.region = AtlasRegion(*row["sourceRegion"]) if art and row.get("sourceRegion") else None
            fallback = {"contact": "#afded1", "foe": "#d68573", "water": "#345963"}.get(kind, "#667f72")
            spr.tint = WHITE if art else _color(row.get("color"), fallback)
            spr.transform.position = Vec2(row["x"], row["y"])
            spr.transform.rotation_degrees = degrees(row.get("angle", 0)) if kind == "vehicle" else row.get("angle", 0)
            spr.size = Vec2(row["width"], row["height"])
            spr.layer = order
            spr.visible = not inside
        for key in self.placements.keys() - active:
            self.scene.remove(self.placements.pop(key))
        if g.spatial:
            for key in g.spatial.branches.keys()-shown_branches-{"player"}:
                for drawable,_,_ in g.spatial.branches[key]:drawable.visible=False
        self.avatar.transform.position = Vec2(s["x"], s["y"])
        self.avatar.layer = max(0, round((s["y"] - self.bounds[1]) * 10)) + 1
        self.avatar.visible = not (inside or s["vehicle"])
        if g.spatial and g.spatial.show("player",s["x"],s["y"],self.avatar.visible,self.avatar.layer):
            self.avatar.visible=False
        self.heading.visible = self.avatar.visible and isinstance(self.avatar, Sprite) and not self.profile.get("art")
        self.heading.layer = self.avatar.layer + 1
        self.heading.size = Vec2(8, 8)
        self.heading.transform.position = self.avatar.transform.position + Vec2(cos(s["facing"]) * 7,
                                                                                sin(s["facing"]) * 7)
        self.marker.visible = bool(objective and not inside)
        if objective:
            self.marker.transform.position = Vec2(objective["x"], objective["y"])
            size = 40 + 6 * sin(s["clock"] * 4)
            self.marker.size = Vec2(size, size)
        if self.timeline:
            branches=g.spatial.branches if g.spatial else {}
            targets={key:self.placements.get(key) for key in g.campaign.instances if key not in branches}
            if "player" not in branches:
                targets["player"]=self.avatar
            self.timeline.apply(self.scene,self.scene.elapsed_seconds,targets)

    def update_view(self) -> None:
        g, c = self.game, self.canvas
        district = g.tables["districts"].get(g.district(), {})
        objective = g.objective()
        self._world(objective)
        c.begin()
        c.rect("area", 20, 20, 520, 82 if objective else 56, _SURFACE, .94)
        c.text("title", district.get("name", self.title), 34, 32, 24, _INK, 486)
        if objective:
            c.text("objective", objective["description"], 34, 67, 15, _ACCENT, 486)
        s = g.state
        message = s.get("ruleNotice", "") if s.get("ruleNoticeUntil", 0) > s["clock"] else s["message"]
        if s["ending"]:
            message = s["epilogue"]
        if message:
            c.rect("notice", 20, 591, 1240, 47, _SURFACE, .94)
            c.text("message", message, 34, 606, 17, _INK, 1202)
        actions = self._actions()
        c.rect("help", 20, 650, 1240, 50, _SURFACE, .94)
        if self.menu_open:
            prompts = [ControlPrompt("Select", (Key.UP, Key.DOWN), (Pad.DPAD_UP, Pad.DPAD_DOWN)),
                       ControlPrompt("Confirm", Key.E, Pad.SOUTH), ControlPrompt("Close", Key.BACKSPACE, Pad.EAST)]
        else:
            prompts = [ControlPrompt("Move", "WASD", StickSource.LEFT),
                       ControlPrompt("Actions available" if actions else "Interact", Key.E, Pad.SOUTH),
                       ControlPrompt("Save", Key.G, Pad.BACK), ControlPrompt("Load", Key.L, Pad.START)]
            if s["encounter"]:
                prompts.extend((ControlPrompt("Strike", Key.X, Pad.WEST), ControlPrompt("Dodge", Key.SPACE, Pad.EAST)))
        if self.menu_open and actions:
            start = min(max(0, self.selected - 2), max(0, len(actions) - 6))
            visible = actions[start:start + 6]
            c.rect("actions", 327, 224, 626, 56 + len(visible) * 37, _SURFACE, .97)
            c.text("heading", f"Actions   {self.selected + 1}/{len(actions)}", 350, 244, 19, _INK, 577)
            for index, option in enumerate(visible):
                y = 278 + index * 37
                selected = start + index == self.selected
                if selected:
                    c.rect("selection", 345, y - 6, 590, 32, "#395858")
                c.text(f"action-{index}", option["label"], 357, y, 17, _ACCENT if selected else _INK, 550)
        c.end()
        if self.guide is None:
            self.guide = PromptRow(self.scene, engine.ScreenLayout(inset_y=667, height=17, reference_height=720,
                                                                  tint=color(_INK), fit=(.91, 17 / 720)))
        self.guide.label.layout.inset_x = 34 * c.scale_x
        self.guide.show(self.controls, prompts)


def launch(root: Path, *, view: type[AdventureView] = AdventureView) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--level", help="Start at this district or placement for a playtest")
    parser.add_argument("--save-dir", type=Path)
    parser.add_argument("--new-game", action="store_true")
    parser.add_argument("--mute", action="store_true")
    parser.add_argument("--smoke", action="store_true", help="Render six frames and exit")
    args = parser.parse_args()
    config = json.loads((root / "game.json").read_bytes())
    campaign = AdventureCampaign.load(root)
    assets = AssetDirectory(root)
    base = Path(os.environ.get("LOCALAPPDATA") or os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")
    identity = sha256(str(config.get("saveId") or root).encode()).hexdigest()[:20]
    location = os.environ.get("STUDIO_RULE_SAVE_DIR")
    isolated = args.smoke or bool(args.level)
    scratch = TemporaryDirectory() if isolated and not location and args.save_dir is None else nullcontext(None)
    with scratch as temporary:
        storage = args.save_dir or Path(temporary or location or game_save_directory(base, identity))
        app = view(campaign, assets, config, storage, resume=not (isolated or args.new_game))
        if args.level:
            app.place(args.level)
        audio = None
        if (music := app.profile.get("music")) and not args.mute:
            audio = engine.Audio()
            app.scene.on_enter = lambda: audio.play(music, loop=True)
        frames = 0

        def smoke(_: float) -> None:
            nonlocal frames
            frames += 1
            if frames >= 6:
                engine.request_quit()

        engine.run(app.title, scene=app.scene, controls=app.controls, asset_dir=assets, audio=audio,
                   fixed_step=engine.FixedStep(hz=60), window_size=(1152, 648), on_frame=smoke if args.smoke else None)
