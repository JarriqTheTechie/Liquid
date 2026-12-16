"""Native starter integration for authored 2D rules, effects, progress and Studio debugging."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from hashlib import sha256
import json
import math
import os
from pathlib import Path
from random import Random
from typing import Any, cast
import wave

import engine
from .advanced_mechanics import RoomFeatures
from .coop_mechanics import RoomCoop
from .geometry import Color
from .input import Button, Controls, GamepadButton, Key
from .interaction_mechanics import RoomProps
from .mechanic_bindings import ACTIONS, RULE_INPUT_ALIASES, MechanicBindings, button_label
from .object_mechanics import RoomObjects
from .puzzle_mechanics import RoomPuzzles
from .persistence import SaveSlots, game_save_directory
from .rendering2d import HudLabel2D
from .rule_debug import RuleDebugger
from .rule_menu import RulePauseMenu
from .rule_sources import RuleSources
from .room_mechanics import RoomCombat
from .route_mechanics import RoomRoutes
from .rule_assets import load_rule_rooms
from .rules import RuleRuntime, empty_rules
from .starters import Course, Placement, RoomProgress, RoomSession, STORY_STARTERS
from .turn_mechanics import RoomTurns
from .world_mechanics import RoomWorld, WorldState
from .world2d import Vec2
from .assets import TextureData
from .vector import VectorArtwork


_BINDINGS: dict[str, tuple[Button, ...]] = {
    "left": (Key.LEFT, Key.A, GamepadButton.DPAD_LEFT), "right": (Key.RIGHT, Key.D, GamepadButton.DPAD_RIGHT),
    "up": (Key.UP, Key.W, GamepadButton.DPAD_UP), "down": (Key.DOWN, Key.S, GamepadButton.DPAD_DOWN),
    "interact": (Key.E, GamepadButton.WEST), "restart": (Key.R, GamepadButton.START), "quit": (Key.ESCAPE,),
    "pause": (Key.P,),
}

_PRESENTATION_ACTIONS = {
    "light.set": ("light", None),
    "weather.rain": ("weather", "density"),
    "wind.gust": ("gust", ""),
    "prop.shake": ("shake", None),
}


def presentation_step(action: dict[str, Any]) -> dict[str, Any] | None:
    """Translate a presentation Rule action to the room's authored sequence format."""
    conversion = _PRESENTATION_ACTIONS.get(action["type"])
    if conversion is None:
        return None
    kind, target = conversion
    room, _, local = action["target"].partition("/")
    return {"kind": kind, "room": room, "target": local if target is None else target,
            "value": action["value"], "seconds": min(60., action.get("ticks", 32) / 64.)}


@dataclass(slots=True)
class _SpriteFade:
    original_opacity: float
    original_layer: int | None = None
    target: float = 1.
    remaining: float = 0.

    def advance(self, sprite: engine.Sprite, seconds: float) -> None:
        if seconds >= self.remaining:
            sprite.opacity = self.target
            self.remaining = 0.
            if self.target == 1. and self.original_layer is not None:
                sprite.layer = self.original_layer
                self.original_layer = None
        else:
            sprite.opacity += (self.target - sprite.opacity) * (seconds / self.remaining)
            self.remaining -= seconds


class StarterRulePlay:
    """Attach once per play session. Room objects keep their authored names across visits and saves."""

    def __init__(self, session: RoomSession, *, root: Path, starter: str, audio: engine.Audio | None = None,
                 save_directory: Path | None = None, resume: bool = True,
                 on_action: Callable[[dict[str, Any]], None] | None = None) -> None:
        self.session, self.root, self.starter, self.audio = session, root.resolve(), starter, audio
        self._mechanic_assets = engine.AssetDirectory(self.root)
        self.graphics: dict[str, TextureData | VectorArtwork] = {}
        self.on_action = on_action
        config = json.loads((root / "game.json").read_bytes())
        self.top_down = starter == "depot" or (starter == "empty-2d" and config.get("movementFamily", "topdown") == "topdown")
        self.mechanic_bindings = MechanicBindings.read(config.get("mechanicBindings"), starter)
        rule_path = config.get("rules")
        self.active = rule_path is not None or os.environ.get("STUDIO_RULE_DEBUG") == "1"
        self.document = empty_rules()
        rooms: dict[str, Any] = {}
        if rule_path is not None:
            if not isinstance(rule_path, str) or Path(rule_path).is_absolute():
                raise ValueError("Rules must refer to a project-relative JSON document")
            path = (self.root / rule_path).resolve()
            if path.suffix.lower() != ".json" or not path.is_relative_to(self.root):
                raise ValueError("Rules must refer to a JSON file inside the project")
            self.document = json.loads(path.read_bytes())
        if self.active:
            rooms = load_rule_rooms(root, config)
        self.simulation = engine.Simulation()
        self.menu = RulePauseMenu(self.simulation, self.audio)
        self._ended = False
        self._result_scene: engine.Scene | None = None
        self._hud_scene: engine.Scene | None = None
        self._hud_labels: list[engine.Label] = []
        self._variable_labels: dict[str, list[HudLabel2D]] = {}
        self._audio_ready = False
        self._queued_audio: dict[str, None] = {}
        self.debug = RuleDebugger.from_environment(self.simulation, lambda: self.runtime.snapshot())
        self.runtime = RuleRuntime(self.document, rooms, starter=starter, on_action=self._action,
                                   on_trace=self.debug.trace if self.debug else None,
                                   before_rule=self.debug.before_rule if self.debug else None)
        self.sources = RuleSources(self.runtime)
        self.bindings = dict(_BINDINGS)
        if starter == "bellhop" or starter in STORY_STARTERS:
            self.bindings["jump"] = (Key.SPACE, Key.W, Key.UP, GamepadButton.SOUTH)
        self.sprites: dict[str, engine.Sprite | engine.CutoutRig] = {}
        self._sprite_fades: dict[engine.Sprite, _SpriteFade] = {}
        self.actor_id = "courier" if starter == "bellhop" else "player"
        self.active_path = "near"
        self._object_paths: dict[str, str] = {}
        self._interaction_paths: dict[str, str] = {}
        self._animation: engine.AnimationController2D | None = None
        self._mobility_body: engine.CharacterController2D | None = None
        self._base_mobility = engine.MobilitySettings2D()
        self._ability_flags: tuple[bool | None, bool | None] = (None, None)
        self.combat: RoomCombat | None = None
        self._combat_rooms: dict[str, dict[str, Any]] = {}
        self._combat_controls: Controls | None = None
        self._combat_checkpoint: tuple[str, Vec2] | None = None
        self.props: RoomProps | None = None
        self._saved_props: dict[str, Mapping[str, object]] = {}
        self.room_objects: RoomObjects | None = None
        self.room_features: RoomFeatures | None = None
        self._saved_objects: dict[str, Mapping[str, object]] = {}
        self._saved_features: dict[str, list[str]] = {}
        self._room_rng = Random()
        self.routes: RoomRoutes | None = None
        self.puzzles: RoomPuzzles | None = None
        self.turns: RoomTurns | None = None
        self.room_world: RoomWorld | None = None
        self.coop: RoomCoop | None = None
        self.world_state = WorldState()
        self._coop_joined = False
        self._stage_progress: dict[str, dict[str, Any]] = {}
        self.room = ""
        self.notice = ""
        self._notice_until = 0
        self._sounds: dict[str, int] = {}
        self._durations: dict[str, int] = {}
        for rule in self.document.get("rules", []):
            if rule.get("enabled", True):
                for act in (*rule.get("then", ()), *rule.get("else", ())):
                    if act["type"] == "sound.play":
                        self.runtime.sound_ticks[act["target"]] = self._duration(act["target"])
        self._plates: set[str] = set()
        self._trigger_owners: dict[engine.Collider2D, str] = {}
        self._inside_triggers: set[str] = set()
        self._world: engine.CollisionWorld2D | None = None
        self._colliders: dict[str, engine.Collider2D] = {}
        self._rooms_started = False
        self._restoring = False
        self.saved_start: tuple[str, Vec2] | None = None
        self.saved_extra: dict[str, Any] = {}
        self.slots: SaveSlots | None = None
        self._loaded = False
        if self.document.get("persistence") == "checkpoint":
            identity = str(config.get("saveId") or self.root)
            key = sha256(identity.encode()).hexdigest()[:20]
            override = save_directory or os.environ.get("STUDIO_RULE_SAVE_DIR")
            directory = Path(override) / key if override else game_save_directory(
                Path(os.environ.get("LOCALAPPDATA") or Path.home()), key)
            self.slots = SaveSlots(directory, schema_version=1)
            if resume:
                self._read_checkpoint()

    def _read_checkpoint(self) -> None:
        assert self.slots is not None
        try:
            data = self.slots.load("checkpoint")
            if not isinstance(data, dict):
                raise ValueError("Expected checkpoint data")
            room, xy = data.get("room"), data.get("position")
            if not isinstance(room, str) or room not in self.session.courses or not isinstance(xy, list) or len(xy) != 2:
                raise ValueError("The checkpoint room or spawn no longer exists")
            if not all(type(v) in (int, float) and math.isfinite(cast(float, v)) for v in xy):
                raise ValueError("Invalid checkpoint position")
            restored: dict[str, RoomProgress] = {}
            progress = data.get("progress")
            if not isinstance(progress, dict) or not isinstance(data.get("rules"), dict):
                raise ValueError("Missing checkpoint state")
            extra = data.get("extra", {})
            if not isinstance(extra, dict):
                raise ValueError("Invalid extra checkpoint state")
            for key, record in progress.items():
                if key not in self.session.courses or not isinstance(record, dict):
                    continue
                course = self.session.courses[key]
                aliases = self.document.get("aliases", {})
                def renamed(local: str) -> str:
                    qualified = f"{key}/{local}"
                    while qualified in aliases:
                        qualified = aliases[qualified]
                    return qualified.split("/", 1)[-1]
                def indexes(kind: str, name: str) -> set[int]:
                    ids = record.get(name) if isinstance(record, dict) else None
                    if not isinstance(ids, list):
                        raise ValueError("Invalid saved object list")
                    names = {renamed(s) for s in ids if isinstance(s, str)}
                    return {i for i, obj in enumerate(course.matching(kind)) if obj.id in names}
                flags = [p.id for p in course.matching("checkpoint")]
                flag = record.get("checkpoint")
                flag = renamed(flag) if isinstance(flag, str) else None
                goals = record.get("goals", [])
                if not isinstance(goals, list):
                    raise ValueError("Invalid saved goals")
                restored[key] = RoomProgress(indexes("chime" if self.starter == "bellhop" else "pickup", "collected"),
                    indexes("beetle", "defeated"), flags.index(flag) if isinstance(flag, str) and flag in flags else -1,
                    {renamed(s) for s in goals if isinstance(s,str)})
            self.runtime.restore(cast(dict[str, Any], data["rules"]))
            if self.runtime.room != room:
                raise ValueError("Checkpoint progress and rules disagree on the current room")
            self.session.progress.update(restored)
            combat = data.get("roomCombat")
            if isinstance(combat, dict):
                self._combat_rooms = {k: v for k, v in combat.items() if k in self.session.courses and isinstance(v, dict)}
            prop_positions = data.get("roomProps")
            if isinstance(prop_positions, dict):
                self._saved_props = {k: v for k, v in prop_positions.items()
                                     if k in self.session.courses and isinstance(v, dict)}
            objects, features = data.get("roomObjects"), data.get("roomFeatures")
            if isinstance(objects, dict):
                self._saved_objects = {k: v for k, v in objects.items() if k in self.session.courses and isinstance(v, dict)}
            if isinstance(features, dict):
                self._saved_features = {k: [identity for identity in v if isinstance(identity, str)]
                                        for k, v in features.items() if k in self.session.courses and isinstance(v, list)}
            stages = data.get("stageProgress")
            if isinstance(stages, dict):
                self._stage_progress = {k: v for k, v in stages.items() if k in self.session.courses and isinstance(v, dict)}
            self.world_state.restore(data.get("worldState"))
            self._coop_joined = data.get("coopJoined") is True
            self.saved_start = (room, Vec2(cast(float, xy[0]), cast(float, xy[1])))
            self._combat_checkpoint = self.saved_start
            self.saved_extra = extra
            self._loaded = self._restoring = True
        except FileNotFoundError:
            pass
        except (OSError, TypeError, ValueError, KeyError) as error:
            self.runtime.reset()
            self.emit("load.failed", slot="checkpoint", reason=str(error))

    def checkpoint(self, position: Vec2, *, extra: dict[str, Any] | None = None) -> None:
        self._combat_checkpoint = (self.room, position)
        if self.slots is None:
            return
        progress: dict[str, Any] = {}
        for key, saved in self.session.progress.items():
            room = self.session.courses[key]
            pickups = room.matching("chime" if self.starter == "bellhop" else "pickup")
            flags = room.matching("checkpoint")
            progress[key] = {"collected": [p.id for i, p in enumerate(pickups) if i in saved.collected],
                "defeated": [p.id for i, p in enumerate(room.matching("beetle")) if i in saved.defeated],
                "checkpoint": flags[saved.checkpoint].id if 0 <= saved.checkpoint < len(flags) else None,
                "goals": sorted(saved.goals)}
        try:
            data: dict[str, Any] = {"room": self.room, "position": [position.x, position.y],
                                    "progress": progress, "rules": self.runtime.snapshot()}
            if self.combat is not None:
                self._combat_rooms[self.room] = self.combat.snapshot()
            if self._combat_rooms:
                data["roomCombat"] = self._combat_rooms
            if self.props is not None:
                self._saved_props[self.room] = self.props.snapshot()
            if self._saved_props:
                data["roomProps"] = self._saved_props
            if self.room_objects is not None:
                self._saved_objects[self.room] = self.room_objects.snapshot()
            if self.room_features is not None:
                self._saved_features[self.room] = self.room_features.snapshot()
            if self._saved_objects:
                data["roomObjects"] = self._saved_objects
            if self._saved_features:
                data["roomFeatures"] = self._saved_features
            self._remember_stages()
            if self._stage_progress:
                data["stageProgress"] = self._stage_progress
            if self.world_state.hours is not None:
                data["worldState"] = self.world_state.snapshot()
            if self.coop is not None:
                self._coop_joined = self.coop.joined
            if self._coop_joined:
                data["coopJoined"] = True
            if extra is not None:
                data["extra"] = extra
            self.slots.save("checkpoint", data)
        except (OSError, ValueError) as error:
            self.emit("save.failed", slot="checkpoint", reason=str(error))
        else:
            self.emit("save.completed", slot="checkpoint")

    def restart(self) -> None:
        if self.routes is not None:
            self.routes.close()
        self.routes = self.puzzles = self.turns = self.room_world = self.coop = None
        self._stage_progress.clear()
        self.world_state = WorldState()
        self._coop_joined = False
        self.combat = None
        self._combat_rooms.clear()
        self._combat_checkpoint = None
        if self.props is not None:
            self.props.close()
            self.props = None
        self._saved_props.clear()
        if self.room_objects is not None:
            self.room_objects.close()
            self.room_objects = None
        self.room_features = None
        self._saved_objects.clear()
        self._saved_features.clear()
        self.session.progress.clear()
        self.runtime.reset()
        self._loaded = self._restoring = False
        self.saved_start = None
        self.saved_extra = {}
        self.notice = ""
        self._notice_until = 0
        self._sounds.clear()
        self._queued_audio.clear()
        self._reset_sprite_fades()
        self._ended = False
        self._result_scene = None
        self.room = ""
        if self.slots:
            try:
                self.slots.clear("checkpoint")
            except OSError as error:
                self.emit("save.failed", slot="checkpoint", reason=str(error))
        self.emit("run.restarted")

    def _action(self, action: dict[str, Any]) -> None:
        kind = action["type"]
        target = str(action.get("target", ""))
        if kind == "message.show":
            self.notice = str(action.get("value", ""))
            self._notice_until = self.runtime.tick + 140
        elif kind in ("ability.enable", "ability.disable"):
            self._apply_abilities()
        elif self.combat is not None and kind in ("player.heal", "player.restore_stamina", "player.restore_shield", "player.effect"):
            if kind == "player.effect":
                self.combat.apply_effect(target)
            else:
                operation = {"player.heal": self.combat.heal, "player.restore_stamina": self.combat.restore_stamina,
                             "player.restore_shield": self.combat.restore_shield}
                operation[kind](action["value"])
        elif kind == "message.dismiss":
            self.notice = ""
        elif kind == "sound.play":
            self._play_audio(target)
        elif kind == "sound.stop":
            self._queued_audio.pop(target, None)
            if self.audio is not None and self._audio_ready:
                self.audio.stop(channel=target)
            self._sounds.pop(target, None)
        elif kind in ("object.enable", "object.disable", "object.show", "object.hide"):
            local = target.removeprefix(self.room + "/")
            enabled = self.runtime.is_enabled(self.room, target)
            managed = (self.room_objects is not None and target.startswith(self.room + "/")
                       and self.room_objects.set_object_enabled(local, enabled))
            if not managed and target in self.sprites:
                self.sprites[target].visible = self.visible(target)
            if not managed and target in self._colliders and self._world is not None and kind in ("object.enable", "object.disable"):
                self._world.set_enabled(self._colliders[target], enabled)
            if (self.room_features is not None and target.startswith(self.room + "/")
                    and kind in ("object.enable", "object.disable")):
                barrier = self.room_features.barriers.get(local)
                if barrier is not None:
                    self.room_features.body.world.set_enabled(barrier, enabled)
        elif kind == "clip.play" and target in self.sprites:
            self.sprites[target].play(str(action["value"]), restart=True)
        elif kind == "sprite.fade":
            sprite = self.sprites.get(target)
            if isinstance(sprite, engine.Sprite):
                options = action.get("data", {})
                self._fade_sprite(sprite, action["value"], options.get("seconds", .2), options.get("abovePlayer", False))
        elif kind == "sequence.play" and self.on_action and self.room == action["room"]:
            self.on_action({"kind": "sequence", "target": target, "source": action["source"]})
        elif self.on_action and (step := presentation_step(action)) is not None:
            self.on_action(step)

    def _fade_sprite(self, sprite: engine.Sprite, opacity: float, seconds: float, above_player: bool) -> None:
        fade = self._sprite_fades.get(sprite)
        if fade is None:
            self._sprite_fades[sprite] = fade = _SpriteFade(sprite.opacity)
        player = self.sprites.get(f"{self.room}/{self.actor_id}")
        if above_player and opacity < 1. and player is not None and player is not sprite:
            if fade.original_layer is None:
                fade.original_layer = sprite.layer
            sprite.layer = max(fade.original_layer, player.layer + 1)
        fade.target = opacity
        fade.remaining = seconds if sprite.opacity != opacity else 0.
        if not fade.remaining:
            fade.advance(sprite, 0.)

    def _reset_sprite_fades(self) -> None:
        for sprite, fade in self._sprite_fades.items():
            sprite.opacity = fade.original_opacity
            if fade.original_layer is not None:
                sprite.layer = fade.original_layer
        self._sprite_fades.clear()

    def _duration(self, relative: str) -> int:
        filename = (self.root / relative).resolve()
        if Path(relative).is_absolute() or not filename.is_relative_to(self.root) or filename.suffix.lower() != ".wav":
            raise ValueError(f"Expected project WAV: {relative}")
        if relative not in self._durations:
            with wave.open(str(filename), "rb") as wav:
                self._durations[relative] = max(1, math.ceil(64 * wav.getnframes() / wav.getframerate()))
        return self._durations[relative]

    def sound(self, relative: str) -> None:
        duration = self._duration(relative)
        self._play_audio(relative)
        self._sounds[relative] = self.runtime.tick + duration
        self.emit("sound.started", cue=relative)

    def _play_audio(self, relative: str) -> None:
        if self.audio is not None:
            if self._audio_ready:
                self.audio.play(relative, channel=relative)
            else:
                self._queued_audio[relative] = None

    def emit(self, event: str, source: str = "", **data: Any) -> None:
        if self.active:
            if "actor" in data and self.room and "/" not in data["actor"]:
                data["actor"] = self.room + "/" + data["actor"]
            if event.startswith("interaction.") and source:
                data.setdefault("target", self.room + "/" + source)
            if event == "pickup.collected":
                data.setdefault("item", source)
                data.setdefault("amount", 1)
            if event in ("run.won", "run.lost"):
                self._ended = True
            self.runtime.emit(event, room=self.room, source=source, data=data)

    def _bind_mobility(self, body: engine.CharacterController2D | None) -> None:
        if self._mobility_body is not body:
            self._mobility_body = body
            if body is not None:
                self._base_mobility = body.mobility
                self._ability_flags = (None, None)
                self._apply_abilities()

    def _apply_abilities(self) -> None:
        body = self._mobility_body
        if body is None:
            return
        overrides = self.runtime.state["abilities"]
        flags = (overrides.get("sprint"), overrides.get("dodge"))
        if flags == self._ability_flags:
            return
        self._ability_flags = flags
        base = self._base_mobility
        sprint, dodge = base.sprint_multiplier, base.dodge_speed
        if "sprint" in overrides:
            sprint = (sprint if sprint > 1 else 1.55) if overrides["sprint"] else 1.
        if "dodge" in overrides:
            dodge = (dodge or 380.) if overrides["dodge"] else 0.
        if (sprint, dodge) != (body.mobility.sprint_multiplier, body.mobility.dodge_speed):
            body.mobility = replace(base, sprint_multiplier=sprint, dodge_speed=dodge)

    def restart_requested(self, controls: Controls) -> bool:
        self.configure_controls(controls)
        return self.active and (self.runtime.state["restartRequested"] or
            bool(self.runtime.state["runResult"] and controls.action_pressed("restart")))

    def _draw_rule_hud(self, scene: engine.Scene) -> None:
        state = self.runtime.state
        if scene is not self._hud_scene:
            self._hud_scene = scene
            self._hud_labels.clear()
        for key, rows in self._variable_labels.items():
            text = str(self.runtime.variable_value(key, self.room))
            for row in rows:
                row.display(text)
        lines: list[str] = []
        for entry in state["hud"].values():
            if entry["room"] and entry["room"] != self.room:
                continue
            target = entry["target"]
            if entry["kind"] == "timer":
                remaining = state["timers"].get(target, {}).get("remaining", 0)
                value: object = f"{math.ceil(remaining / 64)}s"
            else:
                if target in self._variable_labels:
                    continue
                value = self.runtime.variable_value(target, self.room)
            lines.append(f"{entry['label']} {value}")
        while len(self._hud_labels) < len(lines):
            row = len(self._hud_labels)
            label = engine.Label("", layout=engine.ScreenLayout(
                anchor=engine.Anchor.TOP_RIGHT, inset_x=10, inset_y=29 + row*11, height=8, reference_height=240))
            scene.add(label)
            self._hud_labels.append(label)
        for index, label in enumerate(self._hud_labels):
            label.layout.visible = index < len(lines)
            if index < len(lines) and label.text != lines[index]:
                label.text = lines[index]

    def present_run_result(self, scene: engine.Scene) -> bool:
        result = self.runtime.state["runResult"]
        if not self.active or not result:
            return False
        self._ended = True
        if scene is not self._result_scene:
            self._result_scene = scene
            scene.add(engine.FilledRect(layout=engine.ScreenLayout(
                anchor=engine.Anchor.CENTER, width=222, height=61, reference_height=240,
                tint=Color(.075, .11, .15))))
            scene.add(engine.Label(result["message"] or ("Victory" if result["outcome"] == "won" else "Game over"),
                layout=engine.ScreenLayout(anchor=engine.Anchor.CENTER, inset_y=-9, height=11,
                                           reference_height=240, fit=(.78, 11 / 240))))
            restart = " / ".join(button_label(button) for button in self.mechanic_bindings.buttons("restart"))
            scene.add(engine.Label(f"{restart} to restart" if restart else "Restart is unbound", layout=engine.ScreenLayout(
                anchor=engine.Anchor.CENTER, inset_y=14, height=6, reference_height=240)))
        return True

    def enabled(self, obj: Placement) -> bool:
        return not self.active or self.runtime.is_enabled(self.room, obj.id)

    def configure_paths(self, depth: dict[str, Any], path: str) -> None:
        self._object_paths = depth.get("objects", {})
        self._interaction_paths = depth.get("interactions", {})
        self.active_path = path

    def in_scope(self, identity: str, *, interaction: bool = False, path: str | None = None) -> bool:
        memberships = self._interaction_paths if interaction else self._object_paths
        scope = memberships.get(identity.removeprefix(self.room + "/"))
        return scope is None or scope == (path or self.active_path)

    def visible(self, identity: str) -> bool:
        key = identity if "/" in identity else f"{self.room}/{identity}"
        return not self.active or (self.runtime.is_enabled(self.room, key) and self.runtime.state["visible"].get(key, True) is True)

    def _animation_trace(self, record: dict[str, Any]) -> None:
        if self.debug and self._animation:
            path = self._animation.path
            self.debug.send({**record, "type": "animation", "actor": self.actor_id, "room": self.room,
                             "controller": path.as_posix() if path else "", "tick": self.runtime.tick})

    def animate(self, velocity: Vec2, *, grounded: bool = True, landed: bool = False,
                jumped: bool = False, air_bloom: bool = False, respawned: bool = False) -> None:
        """Feed the attached player controller once, after this tick's movement resolves."""
        controller = self._animation
        if controller is None:
            return
        speed = math.hypot(velocity.x, velocity.y) if self.top_down else abs(velocity.x)
        values = {"speed": speed, "verticalSpeed": velocity.y, "grounded": grounded}
        pulses = {"landed": landed, "jumped": jumped, "airBloom": air_bloom, "respawned": respawned}
        record = controller.step({name: value for name, value in values.items() if name in controller.inputs},
                                 events=[name for name, active in pulses.items() if active and name in controller.events])
        if record and self.debug:
            self._animation_trace(record)

    def open(self, room: Course, scene: engine.Scene, actor: engine.Sprite | engine.CutoutRig | None, *, arrival: str = "",
             colliders: dict[engine.Collider2D, str] | None = None,
             controller: engine.CharacterController2D | None = None) -> None:
        previous = self.room
        self._remember_stages()
        if self.routes is not None:
            self.routes.close()
        if self.coop is not None:
            self._coop_joined = self.coop.joined
        self.routes = self.puzzles = self.turns = self.room_world = self.coop = None
        self._bind_mobility(controller)
        if self.props is not None:
            self._saved_props[previous] = self.props.snapshot()
            self.props.close()
            self.props = None
        if self.combat is not None:
            self._combat_rooms[previous] = self.combat.snapshot()
        if self.room_objects is not None:
            self._saved_objects[previous] = self.room_objects.snapshot()
            self.room_objects.close()
            self.room_objects = None
        if self.room_features is not None:
            self._saved_features[previous] = self.room_features.snapshot()
            self.room_features = None
        if previous and self.active:
            self.sources.objects({})
        self.room = room.id
        self._variable_labels.clear()
        if scene.rendering2d is not None:
            for row in scene.rendering2d.hud_labels:
                if row.binding == "variable":
                    self._variable_labels.setdefault(row.variable, []).append(row)
        self.graphics = {key: self._mechanic_assets.artwork(file) for key, file in room.graphics.items()}
        self.combat = None
        if room.combat is not None and actor is not None:
            room.combat.validate_scene(scene, self.actor_id)
            self.combat = RoomCombat(room.combat, scene, actor, self.actor_id, Vec2(room.width, room.height),
                                     top_down=self.top_down, emit=self._combat_event,
                                     saved=self._combat_rooms.get(room.id), visible=lambda key: self.visible(key)
                                     and (self.room_world is None or self.room_world.is_on_duty(key)),
                                     enabled=lambda key: self.runtime.is_enabled(room.id, key)
                                     and (self.room_world is None or self.room_world.is_on_duty(key)),
                                     health_changed=self._combat_health,
                                     inventory=lambda key: self.runtime.state["inventory"].get(key, 0),
                                     suspicion_thresholds=self.runtime.thresholds("suspicion.crossed") if self.active else (),
                                     graphics=self.graphics)
        self._animation = actor.animation_controller if actor is not None else None
        if self._animation and self.debug:
            animation = self._animation
            self._animation_trace({"id": "initial", "from": "", "to": animation.state, "clip": animation.clip,
                                   "inputs": dict(animation.inputs), "events": [], "finished": False,
                                   "reason": "Entered room with the controller's initial state"})
        self._plates.clear()
        self._reset_sprite_fades()
        self.sprites.clear()
        self._world = scene.collision2d
        self._inside_triggers.clear()
        self._trigger_owners.clear()
        if self._world is not None and self.active and (
            self.runtime.watches("trigger.entered") or self.runtime.watches("trigger.exited")
        ):
            self._trigger_owners = {shape: shape.entity.name for shape in self._world.colliders
                                    if shape.sensor and shape.entity.name}
        self._colliders = {f"{room.id}/{name}": c for c, name in (colliders or {}).items()}
        if self._world is not None and self.active:
            for key, collider in self._colliders.items():
                self._world.set_enabled(collider, self.runtime.is_enabled(room.id, key))
        if controller is not None and actor is not None and room.props:
            self._attach_props(room, scene, controller, actor.layer)
        if controller is not None and actor is not None:
            spawns = [feature for feature in room.features if feature.kind == "spawn"]
            if spawns and not (arrival or self._restoring) and controller.position == room.spawn:
                spawn = self._room_rng.choices(spawns, [feature.options["weight"] for feature in spawns])[0]
                controller.teleport(spawn.position + spawn.size * .5)
            self._attach_advanced(room, scene, controller, actor.layer)
            self._attach_stages(room, scene, controller, actor)
        if not self.active:
            return
        self.menu.bind(scene)
        self.sources = RuleSources(self.runtime)
        self.sprites = {f"{room.id}/{e.name}": sprite for e in scene.entities if e.name and
                        isinstance(sprite := scene.get(e), (engine.Sprite, engine.CutoutRig))}
        if actor is not None:
            self.sprites[f"{room.id}/{self.actor_id}"] = actor
        for identity, sprite in self.sprites.items():
            self.sources.bind_sprite(identity, sprite)
            sprite.visible = sprite.visible and self.visible(identity)
        for index, entity in enumerate(scene.entities):
            drawable = scene.get(entity)
            if isinstance(drawable, engine.TileLayer):
                self.sources.bind_tile(entity.name or f"layer-{index}", drawable)
        if not self._rooms_started:
            self.emit("game.ready")
            self.emit("run.resumed" if self._loaded else "run.started")
            self._rooms_started = True
        if self._restoring:
            self._restoring = False
            self.emit("load.completed", slot="checkpoint")
            self.emit("checkpoint.restored", self.actor_id)
        else:
            self.runtime.enter_room(room.id)
            if previous:
                self.emit("travel.completed", previous=previous)
            if arrival:
                self.emit("arrival.reached", arrival)
        if actor is not None:
            self.emit("object.teleported", self.actor_id, x=actor.transform.position.x, y=actor.transform.position.y)
        self.sources.objects({})
        self.sources.objects({p.id: self.visible(p.id) for p in room.objects})
        if controller is not None:
            self._observe_triggers(controller)
        if self._variable_labels:
            self._draw_rule_hud(scene)

    def _observe_triggers(self, body: engine.CharacterController2D) -> None:
        if not self._trigger_owners:
            return
        inside = {owner for shape in body.world.overlap(body.collider)
                  if (owner := self._trigger_owners.get(shape)) is not None
                  and self.runtime.is_enabled(self.room, owner)}
        previous, self._inside_triggers = self._inside_triggers, inside
        for owner in sorted(previous - inside):
            self.emit("trigger.exited", owner, actor=self.actor_id)
        for owner in sorted(inside - previous):
            self.emit("trigger.entered", owner, actor=self.actor_id)

    def configure_controls(self, controls: Controls) -> None:
        controls.mechanic_bindings = self.mechanic_bindings

    def begin(self, controls: Controls, scene: engine.Scene, course: Course, *,
              input_context: str = "gameplay", seconds: float = 1 / 64) -> None:
        self.configure_controls(controls)
        if self.turns is not None and self.turns.open and input_context == "gameplay":
            input_context = "tactics"
        controls.separate_players = self.coop is not None
        self._combat_controls = controls if input_context == "gameplay" else None
        if self.props is not None:
            self.props.begin(input_context == "gameplay" and controls.action_held("grab"))
        if self.room_objects is not None:
            self.room_objects.begin(self._combat_controls)
        if self.puzzles is not None:
            position = self.puzzles.body.position
            station_has_priority = (self.room_world is not None and self.room_world.station_at(position) is not None
                                    or self.room_features is not None and self.room_features.station_at(position) is not None)
            self.puzzles.begin(None if station_has_priority else self._combat_controls, seconds)
        if self.routes is not None:
            self.routes.begin(seconds, self._combat_controls)
        if not self.active:
            return
        for sprite, fade in self._sprite_fades.items():
            if fade.remaining:
                fade.advance(sprite, seconds)
        self._apply_abilities()
        self.runtime.advance()
        gameplay = input_context == "gameplay"
        point = scene.camera2d.screen_to_world(controls.pointer, scene.viewport) if gameplay and controls.pointer else None
        pointed = ""
        if point is not None:
            pointed = next((p.id for p in reversed(course.objects)
                            if self.in_scope(p.id) and self.contains(p, point, Vec2())), "")
        bindings = {}
        if gameplay or input_context=="battle":
            bindings.update(self.mechanic_bindings.project_actions)
        if gameplay:
            for name, fallback in self.bindings.items():
                action = RULE_INPUT_ALIASES.get(name, name)
                bindings[name] = controls.action_buttons(action) if action in ACTIONS else fallback
        self.sources.input(controls, bindings, context=input_context, pointer_target=pointed,
                           spatial_inputs=gameplay)
        if self._variable_labels or self.runtime.state["hud"] or self._hud_labels:
            self._draw_rule_hud(scene)
        if self.notice and self.runtime.tick >= self._notice_until:
            previous = self.notice
            self.notice = ""
            if self.runtime.state["message"] == previous:
                self.runtime.state["message"] = ""
                self.emit("message.dismissed", text=previous)
        for sound in tuple(self._sounds):
            if self._sounds[sound] <= self.runtime.tick:
                del self._sounds[sound]
                self.emit("sound.finished", cue=sound)

    @staticmethod
    def contains(obj: Placement, point: Vec2, half: Vec2) -> bool:
        pos, size = obj.position, obj.size
        if size == Vec2():
            return abs(pos.x-point.x) <= 8 + half.x and abs(pos.y-point.y) <= 8 + half.y
        return (pos.x-half.x <= point.x <= pos.x+size.x+half.x and
                pos.y-half.y <= point.y <= pos.y+size.y+half.y)

    def _combat_event(self, event: str, source: str = "", **data: Any) -> None:
        if self.active and self.runtime.event_available(event):
            self.emit(event, source, **data)

    def allow_sprint(self, seconds: float) -> bool:
        return self.combat is None or self.combat.allow_sprint(seconds)

    def turn_input(self, controls: Controls, position: Vec2) -> bool:
        return self.turns is not None and self.turns.step(controls, position)

    def _combat_health(self, target: str, before: float, after: float) -> None:
        if self.active and self.runtime.event_available("health.crossed"):
            self.sources.health(target, before, after)

    def observe(self, course: Course, scene: engine.Scene, body: engine.CharacterController2D,
                previous: Vec2, half: Vec2, *, facing: str, colliders: dict[engine.Collider2D, str] | None = None,
                jumped: bool = False, bounced: bool = False, relocated_from: str | None = None,
                seconds: float = 1 / 64) -> None:
        if self._mobility_body is None:
            self._bind_mobility(body)
        if self.props is None and course.props:
            actor = scene.get(body.collider.entity)
            self._attach_props(course, scene, body, actor.layer if isinstance(actor, (engine.Sprite, engine.CutoutRig)) else 0)
        if self.routes is None and course.routes is not None:
            actor = scene.get(body.collider.entity)
            layer = actor.layer if isinstance(actor, (engine.Sprite, engine.CutoutRig)) else 0
            self._attach_routes(course, scene, body, layer)
            if self.active and self.routes is not None:
                for name, sprite in self.routes.sprites.items():
                    identity = f"{course.id}/{name}"
                    self.sprites[identity] = sprite
                    self.sources.bind_sprite(identity, sprite)
        if self.props is not None and self._combat_controls is not None:
            self.props.finish(seconds)
        if self.room_objects is not None:
            self.room_objects.finish(seconds)
        controls = self._combat_controls
        if self.routes is not None:
            self.routes.finish(seconds, controls)
            self.routes.camera()
        if self.puzzles is not None:
            self.puzzles.finish()
        if controls is not None:
            world = self.room_world
            if world is not None:
                world.step(seconds, body.position, controls)
            else:
                self.world_state.elapsed += seconds
                if self.world_state.hours is not None:
                    self.world_state.hours += 24*seconds/self.world_state.day_seconds
            if self.room_features is not None:
                self.room_features.step(seconds, controls,
                    allow_station=world is None or world.station_at(body.position) is None)
        if controls is not None:
            checkpoint = self._combat_checkpoint
            spawn = checkpoint[1] if checkpoint and checkpoint[0] == course.id else course.spawn
            if self.coop is not None:
                first_down = self.combat is not None and self.combat.dead
                wait, revived = self.coop.step(seconds, controls, first_down=first_down, first_safe=spawn,
                    danger=lambda point: any(self.enabled(row) and self.in_scope(row.id)
                                            and self.contains(row, point, half) for row in course.matching("hazard")))
                if first_down and self.combat is not None:
                    if wait:
                        body.teleport(previous)
                        self.combat.respawn = max(self.combat.respawn, seconds*2)
                    elif revived is not None:
                        self.combat.respawn = 0.
                        spawn = revived
                self.coop.frame_camera()
            if self.combat is not None:
                self.combat.step(seconds, controls, body, half, facing=facing, spawn=spawn, path=self.active_path)
        if not self.active:
            return
        self.sources.motion(self.actor_id, body, facing=facing, collider_ids=colliders,
            platforms=[p.id for p in course.matching("lift")], jumped=jumped, bounced=bounced)
        position = body.position
        self.sources.spatial(self.actor_id, position, (course.width, course.height), self.tile_size)
        self._observe_triggers(body)
        plates: set[str] = set()
        partner_plates: set[str] = set()
        partner = self.coop.position if self.coop is not None else None
        for obj in course.matching("zone", "switch", "plate", "door", "hazard"):
            eligible = self.in_scope(obj.id)
            was_eligible = self.in_scope(obj.id, path=relocated_from) if relocated_from is not None else eligible
            if not self.enabled(obj) or not (eligible or was_eligible):
                continue
            self.sources.zone(obj.id, f"{self.room}/{self.actor_id}", previous, position,
                              (obj.position.x, obj.position.y, obj.size.x, obj.size.y), half,
                              was_eligible=was_eligible, eligible=eligible, continuous=relocated_from is None)
            center = obj.position + obj.size * .5
            self.sources.proximity(self.actor_id, f"{self.room}/{obj.id}", math.hypot(center.x-position.x, center.y-position.y),
                                   32., eligible=eligible, previously_eligible=was_eligible)
            if eligible and obj.kind == "plate" and self.contains(obj, position, half):
                plates.add(obj.id)
            if eligible and obj.kind == "plate" and partner is not None and self.contains(obj, partner, half):
                plates.add(obj.id)
                partner_plates.add(obj.id)
        for added in sorted(plates - self._plates):
            self.emit("plate.pressed", added, actor="player-two" if added in partner_plates else self.actor_id)
        for removed in sorted(self._plates - plates):
            self.emit("plate.released", removed, actor=self.actor_id)
        self._plates = plates
        camera = scene.camera2d
        w, h = scene.viewport.window_size
        self.sources.camera(self.actor_id, (camera.position.x, camera.position.y, w/camera.zoom, h/camera.zoom),
                            self.object_bounds)

    def _attach_props(self, room: Course, scene: engine.Scene, body: engine.CharacterController2D, layer: int) -> None:
        self.props = RoomProps(room.props, scene, body, Vec2(room.width, room.height), layer,
                              emit=self._prop_event, saved=self._saved_props.get(room.id), graphics=self.graphics)
        for crate in self.props.crates:
            qualified = f"{room.id}/{crate.spec.id}"
            self._colliders[qualified] = crate.body
            self.sprites[qualified] = crate.art
            if self.active:
                body.world.set_enabled(crate.body, self.runtime.is_enabled(room.id, qualified))
                crate.art.visible = self.visible(qualified)

    def _prop_event(self, event: str, identity: str) -> None:
        self.emit(event, identity, actor=self.actor_id)

    def _attach_advanced(self, room: Course, scene: engine.Scene, body: engine.CharacterController2D, layer: int) -> None:
        if room.room_objects is not None:
            self.room_objects = RoomObjects(room.room_objects, scene, body, Vec2(room.width, room.height), layer,
                emit=self._advanced_event, saved=self._saved_objects.get(room.id),
                enabled=lambda key: self.runtime.is_enabled(room.id, key), visible=self.visible, graphics=self.graphics)
            for identity, collider in self.room_objects.colliders.items():
                self._colliders[f"{room.id}/{identity}"] = collider
                if not self.runtime.is_enabled(room.id, identity):
                    body.world.set_enabled(collider, False)
        if any(row.kind != "spawn" for row in room.features):
            self.room_features = RoomFeatures(room.features, scene, body, room.id, layer,
                emit=self._advanced_event,
                exchange=lambda costs, rewards, key: self.runtime.exchange_inventory(costs, rewards, room=room.id, source=key),
                enabled=lambda key: self.runtime.is_enabled(room.id, key),
                rng=self._room_rng, saved=self._saved_features.get(room.id), graphics=self.graphics)

    def _advanced_event(self, event: str, identity: str, **data: Any) -> None:
        self._combat_event(event, identity, actor=self.actor_id, **data)

    def _remember_stages(self) -> None:
        data = {name: runtime.snapshot() for name, runtime in
                (("routes", self.routes), ("puzzles", self.puzzles), ("turns", self.turns)) if runtime is not None}
        if data:
            self._stage_progress[self.room] = data

    def _restock_room_feature(self, identity: str) -> bool:
        features = self.room_features
        if features is None or not any(row.id == identity and row.kind in ("resource", "loot") for row in features.rows):
            return False
        features.completed.discard(identity)
        return True

    def _attach_routes(self, course: Course, scene: engine.Scene, body: engine.CharacterController2D, layer: int) -> None:
        if course.routes is not None:
            self.routes = RoomRoutes(course.routes, scene, body, layer, self._advanced_event,
                top_down=self.top_down, graphics=self.graphics,
                enabled=lambda key: self.runtime.is_enabled(course.id, key) and self.in_scope(key),
                saved=self._stage_progress.get(course.id, {}).get("routes"))

    def _attach_stages(self, course: Course, scene: engine.Scene, body: engine.CharacterController2D,
                       actor: engine.Sprite | engine.CutoutRig) -> None:
        saved = self._stage_progress.get(course.id, {})
        def enabled(key: str) -> bool:
            return self.runtime.is_enabled(course.id, key) and self.in_scope(key)
        if course.world is not None:
            self.room_world = RoomWorld(course.world, scene, course.id, actor.layer, self.world_state,
                emit=self._advanced_event, enabled=enabled,
                exchange=lambda costs, rewards, key: self.runtime.exchange_inventory(costs, rewards, room=course.id, source=key),
                quantity=lambda item: self.runtime.state["inventory"].get(item, 0), restock=self._restock_room_feature,
                graphics=self.graphics)
        self._attach_routes(course, scene, body, actor.layer)
        if course.puzzles:
            self.puzzles = RoomPuzzles(course.puzzles, scene, body, actor.layer, emit=self._advanced_event,
                enabled=enabled, read_switch=lambda key: self.runtime.state["switches"].get(f"{course.id}/{key}", False),
                saved=saved.get("puzzles"), graphics=self.graphics)
        if course.turns is not None:
            self.turns = RoomTurns(course.turns, scene, self._advanced_event, saved=saved.get("turns"), graphics=self.graphics)
        if course.coop is not None:
            self.coop = RoomCoop(course.coop, scene, body, actor, actor.layer, Vec2(course.width, course.height),
                               self._advanced_event, joined=self._coop_joined, graphics=self.graphics)

    def bind_world(self, course: Course, scene: engine.Scene) -> None:
        self.tile_size = next((Vec2(n.tileset.tile_width, n.tileset.tile_height) for n in scene.objects
                               if isinstance(n, engine.TileLayer)), Vec2(16, 16))
        self.object_bounds = {p.id: (p.position.x, p.position.y, p.size.x or 1., p.size.y or 1.) for p in course.objects}

    def interaction_target(self, course: Course, point: Vec2, size: Vec2) -> Placement | None:
        return next((p for p in course.objects if p.kind in ("switch", "door") and self.in_scope(p.id) and self.enabled(p) and
                     self.contains(p, point, size*.5)), None)

    def interaction(self, course: Course, point: Vec2, size: Vec2, pressed: bool) -> Placement | None:
        if (self.room_features is not None and self.room_features.station_at(point) is not None
                or self.room_world is not None and self.room_world.station_at(point) is not None
                or self.puzzles is not None and self.puzzles.interaction_used):
            return None
        target = self.interaction_target(course, point, size)
        identity = target.id if target is not None else ""
        if self.active:
            self.sources.focus_target(self.actor_id, f"{self.room}/{identity}" if identity else "")
        if not pressed:
            return None
        self.emit("interaction.attempted", identity, actor=self.actor_id)
        if target is None:
            self.emit("interaction.denied", reason="no_target", actor=self.actor_id)
            return None
        if target.kind == "door":
            self.emit("travel.requested", identity, target=target.target_level)
            if self.active and not self.runtime.is_unlocked(course.id, identity):
                self.notice = "Door locked"
                self._notice_until = self.runtime.tick + 100
                self.emit("interaction.denied", identity, reason="locked", actor=self.actor_id)
                self.emit("travel.blocked", identity, reason="locked", target=target.target_level)
                return None
            self.emit("interaction.accepted", identity, actor=self.actor_id)
            self.emit("door.traversed", identity, target=f"{target.target_level}/{target.target_arrival}")
            return target
        self.emit("interaction.accepted", identity, actor=self.actor_id)
        key = f"{course.id}/{identity}"
        switched = self.runtime.state.get("switches", {}).get(key, False)
        self.emit("switch.off" if switched else "switch.on", identity, value=not switched)
        return None

    def frame(self, seconds: float) -> None:
        if not self._audio_ready:
            self._audio_ready = True
            for name in self._queued_audio:
                self._play_audio(name)
            self._queued_audio.clear()
        if self.debug:
            self.debug.frame(seconds)

    def abandon(self) -> None:
        if self.slots:
            try:
                self.slots.clear("checkpoint")
            except OSError as error:
                self.emit("save.failed", slot="checkpoint", reason=str(error))
        if not self._ended:
            self.emit("run.lost", reason="abandoned")
        engine.request_quit()

    def run_frame(self, smoke: Callable[[float], None] | None = None, *, controls: Controls | None = None) -> Callable[[float], None]:
        if controls is not None:
            self.configure_controls(controls)
        if self.debug:
            from . import sdl
            def pump() -> bool:
                api = sdl.load()
                api.SDL_PumpEvents()
                return api.SDL_HasEvent(sdl.EVENT_QUIT) or api.SDL_HasEvent(sdl.EVENT_WINDOW_CLOSE_REQUESTED)
            self.debug.pump = pump
        def frame(seconds: float) -> None:
            self.frame(seconds)
            if controls is not None and self.active:
                paused = self.simulation.paused
                self.menu.frame(controls, self.sources, self.abandon, self.actor_id)
                if self.debug and paused != self.simulation.paused:
                    self.debug.status("game pause")
            if smoke:
                smoke(seconds)
        return frame
