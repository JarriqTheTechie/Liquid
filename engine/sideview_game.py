"""Run a Side-view Adventure or Side-view Action Adventure."""

from __future__ import annotations

from argparse import ArgumentParser
from dataclasses import dataclass
import json
from math import hypot
import os
from pathlib import Path
from typing import Any

import engine
from engine import Vec2
from engine.control_prompts import ControlPrompt, PromptRow
from engine.geometry import Color
from engine.input import Controls, GamepadButton, Key
from engine.rule_menu import RulePauseMenu
from engine.rule_play import StarterRulePlay
from engine.sideview_battle import Battle, FIGHTER_SIZE, add_stage, battle_input
from engine.sideview_shooter import Shooter
from engine.combat2d import CombatEvent
from engine.game_ui import (
    ControlsScreenOverlay,
    GameUiConfig,
    GameUiPauseMenu,
    MenuScreenOverlay,
    ProjectHudRuntime,
    parse_hex_color,
)
from engine.starters import RoomSession, StarterProject, SIDEVIEW_ADVENTURE_STARTERS
from engine.story import Story, StoryPlayer, dialogue_text
from engine.story_view import StoryView


PLAYER_SIZE = FIGHTER_SIZE
WINDOW_SIZE = (1120, 640)
_ROOM_MUSIC_CHANNEL = "__room_music__"


@dataclass(slots=True)
class ActorMotion:
    transform: engine.Transform2D
    start: Vec2
    end: Vec2
    duration: float
    elapsed: float = 0.

    def step(self, seconds: float) -> bool:
        self.elapsed = min(self.duration, self.elapsed + seconds)
        self.transform.position = self.start + (self.end - self.start) * (self.elapsed / self.duration)
        return self.elapsed == self.duration


@dataclass(slots=True)
class PathCrossing:
    id: str
    path: str
    motion: ActorMotion


class Sideview:
    default_root: Path | None = None

    def __init__(self, root: Path | None = None, *, level_id: str | None = None,
                 audio: engine.Audio | None = None, save_directory: Path | None = None,
                 resume: bool = True, preset: dict[str, Any] | None = None,
                 show_start_menu: bool = True) -> None:
        root = root or self.default_root
        if root is None:
            raise ValueError("Choose a side-view project directory.")
        self.root = Path(root).resolve()
        self.project = StarterProject.load(self.root)
        if self.project.starter not in SIDEVIEW_ADVENTURE_STARTERS or not isinstance(self.project.movement, engine.PlatformerSettings2D):
            raise ValueError("Expected a Side-view Adventure project.")
        self.movement = self.project.movement
        self.session = RoomSession(self.project)
        self.story = Story.load(self.root, self.session.courses)
        self.game_ui = GameUiConfig.load(self.root)
        self.controls = Controls()
        self.view: StoryView | None = None
        self.battle: Battle | None = None
        self._return_level: engine.SceneFile | None = None
        self._return_menu: RulePauseMenu | GameUiPauseMenu | None = None
        self.hud_runtime: ProjectHudRuntime | None = None
        self.start_menu: MenuScreenOverlay | None = None
        self.controls_menu: ControlsScreenOverlay | None = None
        self.result_menu: MenuScreenOverlay | None = None
        self._start_menu_active = False
        self._controls_menu_active = False
        self._pending_restart = False
        self._pending_title = False
        self._room_music_track: str | None = None
        self._room_music_playing = False
        self._room_music_volume = 0.8
        self._room_music_loop = True
        self.rules = StarterRulePlay(self.session, root=self.root, starter=self.project.starter, audio=audio,
                                     save_directory=save_directory, resume=resume and level_id is None and preset is None,
                                     on_action=self._dispatch)
        self.rules.configure_controls(self.controls)
        self._has_save = self.rules.saved_start is not None
        if self.game_ui is not None:
            if self.rules.audio is not None:
                self.rules.audio.bus("default").volume = self.game_ui.audio.sfx_volume
                self.rules.audio.bus("music").volume = self.game_ui.audio.music_volume
            if self.game_ui.screens.start.enabled and level_id is None and preset is None and show_start_menu:
                self._start_menu_active = True
            if self.game_ui.screens.pause.enabled:
                self.rules.menu = GameUiPauseMenu(
                    self.game_ui.screens.pause, self.game_ui, self.root, self.rules.simulation, self.rules.audio,
                    can_open=lambda: not self._start_menu_active and not self._controls_menu_active and self.result_menu is None,
                    on_action=self._on_pause_menu_action,
                )
        self.story_player = StoryPlayer(self.story, self.rules, self._dispatch, self._checkpoint)
        extra = self.rules.saved_extra
        self.presentation: dict[str, dict[str, Any]] = extra.get("presentation", {})
        self.shooter = Shooter(self.story.shooter)
        self.shooter.restore(extra.get("shooter"))
        self._exploration_bindings = dict(self.rules.bindings)
        self.actor_motion: ActorMotion | None = None
        self.initial = level_id or self.project.start_level
        room, point = self.rules.saved_start or (self.initial, None)
        arrival_id = ""
        if preset is not None:
            room, point, arrival_id = self._preset(preset)
        self.manager = engine.SceneManager(self._open(room, point, arrival_id, path=extra.get("path")))

    def _preset(self, preset: dict[str, Any]) -> tuple[str, Vec2 | None, str]:
        room = preset.get("room") or self.initial
        arrival_id = preset.get("arrival") or ""
        if room not in self.session.courses:
            raise ValueError(f"Playtest preset refers to unknown room {room!r}.")
        flags = preset.get("flags", {})
        inventory = preset.get("inventory", {})
        if not isinstance(flags, dict) or not all(type(value) is bool for value in flags.values()):
            raise ValueError("Playtest preset flags must be boolean.")
        if not isinstance(inventory, dict) or not all(type(value) is int and value >= 0 for value in inventory.values()):
            raise ValueError("Playtest preset item counts must be nonnegative integers.")
        self.rules.runtime.restore({"variables": flags, "inventory": inventory})
        arrival = next((obj for obj in self.session.courses[room].matching("arrival") if obj.id == arrival_id), None)
        if arrival_id and arrival is None:
            raise ValueError(f"Playtest preset refers to unknown arrival {room}/{arrival_id}.")
        return room, arrival.position if arrival else None, arrival_id

    def _open(self, room_id: str, arrival: Vec2 | None, arrival_id: str = "", *, path: str | None = None) -> engine.SceneFile:
        level, self.room = self.project.open(room_id)
        self.scene = scene = level.scene
        scene.viewport = self.controls.viewport or engine.Viewport(window_size=WINDOW_SIZE)
        settings = self.story.rooms.get(room_id, {})
        self.can_jump = settings.get("jump", False)
        actor = scene.entity("player")
        player = scene.get(actor)
        if not isinstance(player, (engine.Sprite, engine.CutoutRig)):
            raise ValueError("The player needs a sprite or an articulated rig.")
        self.player = player
        self.actor_motion = None
        self.crossing: PathCrossing | None = None
        self.depth = settings.get("depth", {})
        object_paths = self.depth.get("objects", {})
        self.spawn_path = object_paths.get(self.room.matching("spawn")[0].id, "near")
        entry_path = object_paths.get(arrival_id, "near") if arrival_id else self.spawn_path
        self.active_path = path if self.depth and path in ("near", "far") else entry_path
        near_layer = self.depth.get("nearLayer", player.layer)
        self.path_layers = {"near": near_layer, "far": self.depth.get("farLayer", near_layer - 2)}
        self.rules.configure_paths(self.depth, self.active_path)
        if scene.collision2d is None:
            scene.collision2d = engine.CollisionWorld2D()
        collider = scene.character_collider(actor, engine.Box2D(PLAYER_SIZE.x, PLAYER_SIZE.y), layer=1, mask=2)
        world = scene.collision2d
        assert world is not None
        self.colliders, self.lifts = add_stage(scene, self.room)
        for stage_body, identity in self.colliders.items():
            if identity in object_paths:
                world.set_scope(stage_body.entity, object_paths[identity])
        for entity in scene.entities:
            if entity.name:
                membership = (self.depth.get("tiles", {}) if isinstance(scene.get(entity), engine.TileLayer)
                              else object_paths).get(entity.name)
                if membership:
                    world.set_scope(entity, membership)
        world.set_scope(actor, self.active_path if self.depth else None)
        player.layer = self.path_layers[self.active_path]
        self.controller = scene.character_motion(actor, engine.PlatformerController2D, collider, settings=self.movement,
                                                       mobility=self.project.mobility)
        self.controller.teleport(self.room.spawn if arrival is None else arrival)
        authored_follow = self.project.camera_follow_enabled
        self.view = StoryView(scene, settings, player.transform, Vec2(self.room.width, self.room.height),
                              self.presentation.setdefault(room_id, {}),
                              camera_view_height=self.project.camera_view_height if authored_follow is not None else 360.,
                              camera_follow=self.project.camera_follow if authored_follow is not None else 9.,
                              camera_follow_enabled=authored_follow is not False,
                              camera_bounds_enabled=self.project.camera_bounds_enabled is not False,
                              at_spawn=arrival is None)
        self._prompt_row = PromptRow(scene, engine.ScreenLayout(anchor=engine.Anchor.BOTTOM_LEFT,
            inset_x=12, inset_y=8, height=9, reference_height=300, tint=Color(1., .9, .73), fit=(.93, .03)))
        self.prompt = self._prompt_row.label
        self.story_player.open(room_id, scene)
        self.hud_runtime = None
        self.start_menu = None
        self.controls_menu = None
        self._controls_menu_active = False
        self.result_menu = None
        if self.game_ui is not None:
            self._apply_dialogue_theme()
            if self.game_ui.hud.enabled and self.game_ui.hud_mode_for_room(room_id) == "project":
                self.hud_runtime = ProjectHudRuntime(self.game_ui, scene, self.root)
        self.rules.bind_world(self.room, scene)
        self.rules.open(self.room, scene, player, arrival=arrival_id, colliders=self.colliders,
                        controller=self.controller)
        if self.game_ui is not None and not self.rules.active and isinstance(self.rules.menu, GameUiPauseMenu):
            self.rules.menu.bind(scene)
        if self.game_ui is not None:
            self.controls_menu = ControlsScreenOverlay(self.game_ui, scene, self.root)
            self.controls_menu.set_visible(False)
        if self.game_ui is not None and self._start_menu_active and self.game_ui.screens.start.enabled:
            self.start_menu = MenuScreenOverlay(self.game_ui.screens.start, self.game_ui, scene, self.root,
                                                audio=self.rules.audio)
            self.start_menu.set_visible(True, has_save=self._has_save)
        else:
            self._sync_room_music(room_id)
        self._update_hud()
        self.shooter.open(room_id, scene, collider, layers=self.path_layers)
        self.rules.bindings = dict(self._exploration_bindings)
        if self.shooter.room is not None and self.shooter.weapon is not None:
            self.rules.bindings.pop("restart", None)
            self.rules.bindings.update(fire=self.controls.action_buttons("fire"), reload=self.controls.action_buttons("reload"))
        if self.rules.active:
            for name, motion in self.lifts.items():
                self.rules.sources.bind_platform(name, motion)
        self.view.update(0., snap=True)
        scene.on_update = self.update
        return level

    def _apply_dialogue_theme(self) -> None:
        if self.game_ui is None:
            return
        theme = self.game_ui.theme
        font = self.game_ui.resolve_font(self.root, theme.dialogue_font or theme.ui_font)
        sp = self.story_player
        if font is not None:
            sp._speaker.font = font
            sp._body.font = font
            for option in sp._options:
                option.font = font
            sp._guide.label.font = font
        sp._panel.layout.tint = parse_hex_color(theme.panel_color, sp._panel.layout.tint)
        sp._panel.layout.opacity = theme.panel_opacity
        speaker_hex = theme.dialogue_box.speaker_color if (theme.dialogue_box and theme.dialogue_box.speaker_color) else theme.accent_color
        sp._speaker.layout.tint = parse_hex_color(speaker_hex, sp._speaker.layout.tint)
        text_color = parse_hex_color(theme.text_color)
        sp._body.layout.tint = text_color
        for option in sp._options:
            option.layout.tint = text_color
        sp._guide.label.layout.tint = parse_hex_color(theme.muted_color, sp._guide.label.layout.tint)

    def _update_hud(self) -> None:
        if self.hud_runtime is None:
            return
        should_show = (
            not self._start_menu_active
            and not self._controls_menu_active
            and not self.rules.menu.opened
            and self.battle is None
            and self.result_menu is None
        )
        if self.hud_runtime.visible != should_show:
            self.hud_runtime.set_visible(should_show)
        state = self.rules.runtime.state
        variables: dict[str, Any] = dict(state.get("inventory", {}))
        variables.update(state.get("variables", {}))

        def _num_var(*keys: str, default: float) -> float:
            for k in keys:
                val = variables.get(k)
                if isinstance(val, (int, float)) and not isinstance(val, bool):
                    return float(val)
            return default

        if self.rules.combat is not None:
            health = self.rules.combat.health
            max_health = self.rules.combat.spec.health
        else:
            health = _num_var("health", "hp", default=100.0)
            max_health = _num_var("max_health", "maxHealth", "max_hp", default=100.0)

        if (self.rules.combat is not None
                and self.rules.combat.player_systems is not None
                and self.rules.combat.player_systems.spec.stamina is not None):
            energy = self.rules.combat.player_systems.stamina
            max_energy = self.rules.combat.player_systems.spec.stamina.capacity
        else:
            energy = _num_var("energy", "stamina", "ashe", default=100.0)
            max_energy = _num_var("max_energy", "maxEnergy", "max_stamina", "max_ashe", default=100.0)

        self.hud_runtime.update(
            health=health,
            max_health=max_health,
            energy=energy,
            max_energy=max_energy,
            variables=variables,
            room_name=self.room.name or self.room.id,
        )

    def _restart_run(self) -> None:
        self.rules.restart()
        self.presentation.clear()
        self.shooter.reset()
        self.story_player = StoryPlayer(self.story, self.rules, self._dispatch, self._checkpoint)
        self._has_save = False
        self.manager.switch_to(self._open(self.initial, None))

    def _stop_room_music(self) -> None:
        if self._room_music_playing and self.rules.audio is not None:
            try:
                self.rules.audio.stop(channel=_ROOM_MUSIC_CHANNEL)
            except (RuntimeError, OSError):
                pass
        self._room_music_playing = False
        self._room_music_track = None

    def _try_start_room_music(self) -> None:
        if self._room_music_playing or not self._room_music_track or self.rules.audio is None:
            return
        wav_path = (self.root / self._room_music_track).resolve()
        if not wav_path.is_file():
            return
        try:
            bus = self.rules.audio.bus("music")
            bus.volume = self._room_music_volume
            self.rules.audio.play(
                self._room_music_track,
                loop=self._room_music_loop,
                channel=_ROOM_MUSIC_CHANNEL,
                bus=bus,
            )
            self._room_music_playing = True
        except (RuntimeError, OSError, ValueError):
            pass

    def _sync_room_music(self, room_id: str) -> None:
        if self.game_ui is None:
            return
        music_cfg = self.game_ui.room_music_for(room_id)
        if music_cfg is None:
            self._stop_room_music()
            return
        wav_file, effective_volume, loop = music_cfg
        norm_wav = wav_file.replace("\\", "/").strip()
        if self._room_music_track == norm_wav and self._room_music_playing:
            self._room_music_volume = effective_volume
            if self.rules.audio is not None:
                self.rules.audio.bus("music").volume = effective_volume
            return
        if self._room_music_track != norm_wav:
            self._stop_room_music()
        self._room_music_track = norm_wav
        self._room_music_volume = effective_volume
        self._room_music_loop = loop
        self._try_start_room_music()

    def _on_controls_menu_back(self) -> None:
        self._controls_menu_active = False
        if self.controls_menu is not None:
            self.controls_menu.set_visible(False)
        if self._start_menu_active and self.start_menu is not None:
            self.start_menu.set_visible(True, has_save=self._has_save)

    def _on_start_menu_action(self, action: str) -> None:
        if action in ("continue", "resume"):
            self._start_menu_active = False
            self._controls_menu_active = False
            if self.start_menu is not None:
                self.start_menu.set_visible(False)
            if self.controls_menu is not None:
                self.controls_menu.set_visible(False)
            self._sync_room_music(self.room.id)
            self._update_hud()
        elif action in ("new-game", "play", "start"):
            self._start_menu_active = False
            self._controls_menu_active = False
            if self.start_menu is not None:
                self.start_menu.set_visible(False)
            if self.controls_menu is not None:
                self.controls_menu.set_visible(False)
            if self._has_save:
                self._restart_run()
            else:
                self._sync_room_music(self.room.id)
                self._update_hud()
        elif action == "controls":
            if self.start_menu is not None:
                self.start_menu.set_visible(False)
            self._controls_menu_active = True
            if self.controls_menu is None and self.game_ui is not None:
                self.controls_menu = ControlsScreenOverlay(self.game_ui, self.scene, self.root)
            if self.controls_menu is not None:
                self.controls_menu.set_visible(True, controls=self.controls)
        elif action in ("quit", "exit"):
            engine.request_quit()

    def _on_pause_menu_action(self, action: str) -> None:
        if action == "restart":
            self._pending_restart = True
        elif action in ("title", "main-menu", "start-menu"):
            self._pending_title = True

    def _on_result_menu_action(self, action: str) -> None:
        if action in ("restart", "new-game", "retry", "play-again"):
            if self.result_menu is not None:
                self.result_menu.set_visible(False)
            self.result_menu = None
            self._restart_run()
        elif action in ("title", "main-menu", "start-menu"):
            if self.result_menu is not None:
                self.result_menu.set_visible(False)
            self.result_menu = None
            if self.game_ui is not None and self.game_ui.screens.start.enabled:
                self._start_menu_active = True
                self._restart_run()
        elif action in ("quit", "exit"):
            engine.request_quit()

    def _checkpoint(self) -> None:
        extra: dict[str, Any] = {"presentation": self.presentation}
        if self.depth:
            extra["path"] = self.active_path
        if self.shooter.project.weapons:
            extra["shooter"] = self.shooter.snapshot()
        self.rules.checkpoint(self.controller.position, extra=extra)

    def _near_crossing(self) -> dict[str, Any] | None:
        feet = self.controller.position + Vec2(0, PLAYER_SIZE.y * .5)
        nearest, best = None, float("inf")
        for row in self.depth.get("crossings", ()):
            point = row[self.active_path]
            distance = hypot(point["x"] - feet.x, point["y"] - feet.y)
            if distance <= row.get("radius", 40.) and distance < best and self.rules.visible(row["id"]):
                nearest, best = row, distance
        return nearest

    def _set_path(self, path: str, position: Vec2) -> None:
        self.active_path = self.rules.active_path = path
        self.player.layer = self.path_layers[path]
        self.controller.world.set_scope(self.controller.collider.entity, path if self.depth else None)
        self.controller.teleport(position)

    def _start_crossing(self, row: dict[str, Any]) -> None:
        path = "far" if self.active_path == "near" else "near"
        target = row[path]
        end = Vec2(target["x"], target["y"] - PLAYER_SIZE.y * .5)
        self.rules.emit("interaction.attempted", row["id"], actor="player")
        if not self.controller.world.can_place(self.controller.collider, end, scope=path):
            self._deny_crossing(row["id"])
            return
        start = self.controller.position
        pose = engine.Transform2D(position=start)
        self.crossing = PathCrossing(row["id"], path, ActorMotion(pose, start, end, row.get("seconds", .35)))
        assert self.view is not None
        self.view.end_starting_view()
        self.view.player = pose
        self.rules.emit("interaction.accepted", row["id"], actor="player")
        self._prompt_row.text("")

    def _deny_crossing(self, identity: str) -> None:
        self.rules.emit("interaction.denied", identity, actor="player", reason="blocked")
        self._prompt_row.text("Crossing blocked")

    def _advance_crossing(self, seconds: float) -> None:
        crossing = self.crossing
        assert crossing is not None and self.view is not None
        motion = crossing.motion
        finished = motion.step(seconds)
        offset = Vec2() if finished else motion.transform.position - motion.start
        parts = (self.player,) if isinstance(self.player, engine.Sprite) else self.player.parts.values()
        for sprite in parts:
            sprite.render_offset = offset
        if finished:
            source_path = self.active_path
            self.crossing = None
            self.view.player = self.player.transform
            if self.controller.world.can_place(self.controller.collider, motion.end, scope=crossing.path):
                self._set_path(crossing.path, motion.end)
                self.rules.emit("object.teleported", "player", x=motion.end.x, y=motion.end.y)
                self.rules.observe(self.room, self.scene, self.controller, motion.start, PLAYER_SIZE * .5,
                                   facing="left" if self.player.flip_x else "right", colliders=self.colliders,
                                   relocated_from=source_path)
                self._checkpoint()
            else:
                self.player.layer = self.path_layers[source_path]
                self._deny_crossing(crossing.id)
        elif motion.elapsed >= motion.duration * .5:
            self.player.layer = self.path_layers[crossing.path]
        self.view.update(seconds)

    def _dispatch(self, action: dict[str, Any]) -> None:
        kind = action["kind"]
        if kind == "sequence":
            if self.battle is None:
                self.story_player.play_sequence(action["target"], action["source"])
        elif kind == "battle":
            self.start_battle(action["target"])
        elif kind == "sound":
            self.rules.sound(action["target"])
        elif kind == "animation":
            drawable = self.scene.get(self.scene.entity(action["target"]))
            if isinstance(drawable, (engine.Sprite, engine.CutoutRig)):
                drawable.play(action["clip"], restart=True)
        elif kind == "move":
            drawable = self.scene.get(self.scene.entity(action["target"]))
            if isinstance(drawable, engine.Transform2D):
                transform = drawable
            elif isinstance(drawable, (engine.Sprite, engine.CutoutRig)):
                transform = drawable.transform
            else:
                raise ValueError(f"Cannot move sequence target {action['target']!r}.")
            destination = Vec2(action["x"], action["y"])
            if transform is self.player.transform and self.view is not None:
                self.view.end_starting_view()
            duration = action.get("seconds", 0.)
            if duration > 0:
                self.actor_motion = ActorMotion(transform, transform.position, destination, duration)
            else:
                transform.position = destination
                if transform is self.player.transform:
                    self.controller.teleport(destination)
        elif self.view is not None:
            room = action.get("room", self.room.id)
            if room == self.room.id:
                self.view.action(action)
            elif kind in ("light", "weather"):
                state = self.presentation.setdefault(room, {})
                channel = "lights" if kind == "light" else "weather"
                state.setdefault(channel, {})[action["target"]] = action["value"]

    def start_battle(self, identity: str) -> None:
        """Suspend the adventure and open a fresh instance of an authored arena."""
        if self.battle is not None:
            raise ValueError("A battle is already in progress.")
        if identity not in self.story.combat.encounters:
            raise ValueError(f"Unknown encounter {identity!r}.")
        spec = self.story.combat.encounters[identity]
        self.battle = battle = Battle(self.project, spec, self.story.rooms.get(spec.room, {}), self.scene.viewport,
                                      lambda obj: self.rules.runtime.is_enabled(spec.room, obj.id), dialogue_text,
                                      audio=self.rules.audio)
        self._return_level = self.manager.level
        self._return_menu = self.rules.menu
        if self.hud_runtime is not None:
            self.hud_runtime.set_visible(False)
        if self.game_ui is not None and self.game_ui.screens.pause.enabled:
            self.rules.menu = GameUiPauseMenu(
                self.game_ui.screens.pause, self.game_ui, self.root, self.rules.simulation, self.rules.audio,
                on_action=self._on_pause_menu_action,
            )
        else:
            self.rules.menu = RulePauseMenu(self.rules.simulation, self.rules.audio)
        self.rules.menu.bind(battle.scene)
        battle.scene.on_update = self._battle_tick
        self.manager.switch_to(battle.level)
        self.rules.emit("battle.started", id=identity, result="started")

    def _combat_event(self, battle: Battle, event: CombatEvent) -> None:
        if not self.rules.active or not self.rules.runtime.event_available(event.name):
            return
        names = {"player": battle.spec.player_entity, "rival": battle.spec.rival_entity}
        source = names[event.source]
        target = names.get(event.target, names["rival"] if event.source == "player" else names["player"])
        data: dict[str, Any]
        if event.name.startswith("projectile."):
            data = {"projectile": f"projectile-{event.projectile}", "owner": source}
            if event.name == "projectile.hit":
                data["target"] = target
        else:
            data = {"target": target, "amount": event.amount}
            if event.name.startswith(("attack.", "damage.")):
                origin = target if event.name in ("damage.received", "damage.blocked", "damage.parried") else source
                data.update(attack=event.move, sourceActor=origin)
        self.rules.runtime.emit(event.name, room=battle.spec.room, source=source, data=data)

    def _battle_tick(self, seconds: float) -> None:
        battle = self.battle
        assert battle is not None
        try:
            controls = self.controls
            battle.show_controls(controls)
            self.rules.begin(controls, battle.scene, battle.room, input_context="battle")
            for event in battle.step(seconds, battle_input(controls),
                                     retreat=controls.pressed(Key.ESCAPE, GamepadButton.BACK)):
                self._combat_event(battle, event)
            if battle.result and battle.result_time >= .85:
                self._end_battle(battle)
        finally:
            if self.rules.debug:
                self.rules.debug.tick_finished()

    def _end_battle(self, battle: Battle) -> None:
        assert self._return_level is not None and self._return_menu is not None
        self.manager.switch_to(self._return_level)
        self.rules.menu = self._return_menu
        self._return_level = self._return_menu = None
        self.battle = None
        won = battle.result == "player"
        flag = battle.spec.win_flag if won else battle.spec.loss_flag
        if flag:
            self.rules.runtime.set_flag(flag, True, room=self.room.id)
        result = {"player": "victory", "rival": "defeat", "draw": "draw", "retreat": "retreat"}[battle.result]
        self.rules.emit("battle.won" if won else "battle.lost", id=battle.spec.id, result=result)
        self._checkpoint()
        self._update_hud()

    def update(self, seconds: float) -> None:
        try:
            self._tick(seconds)
        finally:
            self._update_hud()
            if self.rules.debug:
                self.rules.debug.tick_finished()

    def _animate_player(self) -> None:
        if self.player.animation_controller is None:
            clip = ("jump" if not self.controller.grounded and self.can_jump
                    else "walk" if abs(self.controller.velocity.x) > 4 else "idle")
            if self.player.clip_name != clip:
                self.player.play(clip)

    def _tick(self, seconds: float) -> None:
        if self._pending_restart:
            self._pending_restart = False
            self._restart_run()
            return
        if self._pending_title:
            self._pending_title = False
            if self.game_ui is not None and self.game_ui.screens.start.enabled:
                self._stop_room_music()
                self._start_menu_active = True
                self._controls_menu_active = False
                if self.controls_menu is not None:
                    self.controls_menu.set_visible(False)
                if self.start_menu is None:
                    self.start_menu = MenuScreenOverlay(self.game_ui.screens.start, self.game_ui, self.scene, self.root,
                                                        audio=self.rules.audio)
                self.start_menu.set_visible(True, has_save=self._has_save)
                return
        if self._start_menu_active:
            if self._controls_menu_active and self.controls_menu is not None:
                self.controls_menu.frame(self.controls, self._on_controls_menu_back)
            elif self.start_menu is not None:
                self.start_menu.frame(self.controls, self._on_start_menu_action, has_save=self._has_save)
            return
        if self._room_music_track is not None and not self._room_music_playing:
            self._try_start_room_music()
        if self.rules.menu.opened:
            return
        if self.controls.action_pressed("quit") and not self.story_player.blocked:
            engine.request_quit()
            return
        assert self.view is not None
        self.rules.begin(self.controls, self.scene, self.room,
                         input_context="crossing" if self.crossing is not None else self.story_player.input_context,
                         seconds=seconds)
        if self.rules.restart_requested(self.controls):
            self._restart_run()
            return
        run_result = self.rules.runtime.state.get("runResult") if self.rules.active else None
        if run_result and self.game_ui is not None:
            screen_cfg = (self.game_ui.screens.victory if run_result.get("outcome") == "won"
                          else self.game_ui.screens.gameover)
            if screen_cfg.enabled:
                if self.result_menu is None:
                    self.result_menu = MenuScreenOverlay(screen_cfg, self.game_ui, self.scene, self.root,
                                                         audio=self.rules.audio)
                    self.result_menu.set_visible(True)
                self.result_menu.frame(self.controls, self._on_result_menu_action)
                return
        if self.rules.present_run_result(self.scene):
            return
        if self.crossing is not None:
            self._advance_crossing(seconds)
            return
        if self.actor_motion and self.actor_motion.step(seconds):
            if self.actor_motion.transform is self.player.transform:
                self.controller.teleport(self.actor_motion.end)
            self.actor_motion = None
        if self.story_player.step(seconds, self.controls):
            self._prompt_row.text("")
            self.view.update(seconds)
            return
        if self.rules.turn_input(self.controls, self.controller.position):
            return
        for motion in self.lifts.values():
            motion.step(seconds)
        controls = self.controls
        left = controls.action_held("move.left")
        right = controls.action_held("move.right")
        horizontal = int(right) - int(left) if left or right else controls.left_stick.x
        previous, grounded = self.controller.position, self.controller.grounded
        self.controller.step(seconds, horizontal=horizontal, jump_pressed=self.can_jump and controls.action_pressed("jump"),
                             jump_held=self.can_jump and controls.action_held("jump"),
                             sprint=controls.action_held("sprint") and self.rules.allow_sprint(seconds),
                             dodge_pressed=controls.action_pressed("dodge"))
        if horizontal or self.controller.jumped or self.controller.dodge_direction is not None:
            self.view.end_starting_view()
        old_path = None
        if self.controller.position.y > self.room.height + 72:
            old_path = self.active_path
            self._set_path(self.spawn_path, self.room.spawn)
            self.view.update(seconds, snap=True)
        facing_x = self.controller.dodge_direction.x if self.controller.dodge_direction is not None else horizontal
        if facing_x:
            self.player.flip_x = facing_x < 0.
        self._animate_player()
        self.rules.animate(self.controller.velocity, grounded=self.controller.grounded,
                           landed=self.controller.grounded and not grounded, jumped=self.controller.jumped)
        self.view.update(seconds)
        self.rules.observe(self.room, self.scene, self.controller, previous, PLAYER_SIZE * .5,
                           facing="left" if self.player.flip_x else "right", colliders=self.colliders,
                           jumped=self.controller.jumped, relocated_from=old_path, seconds=seconds)
        if self.story_player.blocked:
            self._prompt_row.text("")
            return
        position = self.controller.position
        pressed = controls.action_pressed("interact")
        interaction = self.story_player.interaction_at(position)
        crossing = self._near_crossing() if interaction is None else None
        pickup = self.shooter.pickup_near(position, self.active_path) if interaction is None and crossing is None else None
        mechanism = self.rules.interaction_target(self.room, position, PLAYER_SIZE)
        label = ""
        if interaction:
            label = interaction.get("label") or interaction["id"].replace("-", " ")
        elif crossing:
            label = crossing.get("label") or ("Cross to far path" if self.active_path == "near" else "Cross to near path")
        elif pickup:
            label = "Collect ammo"
        elif mechanism is not None:
            label = "Operate switch" if mechanism.kind == "switch" else "Use door"
        if self.rules.notice:
            self._prompt_row.text(dialogue_text(self.rules.notice))
        elif label:
            prompt = ControlPrompt.from_bindings(dialogue_text(label), controls.action_buttons("interact"))
            self._prompt_row.show(controls, (prompt,))
        else:
            prompts = [ControlPrompt.from_bindings("Left", controls.action_buttons("move.left")),
                       ControlPrompt.from_bindings("Right", controls.action_buttons("move.right"))]
            if self.can_jump:
                prompts.append(ControlPrompt.from_bindings("Jump", controls.action_buttons("jump")))
            if self.shooter.weapon is not None and self.shooter.room is not None:
                prompts.extend((ControlPrompt.from_bindings("Fire", controls.action_buttons("fire")),
                                ControlPrompt.from_bindings("Reload", controls.action_buttons("reload"))))
            self._prompt_row.show(controls, prompts)
        if interaction:
            if self.rules.active:
                identity = interaction.get("target") or interaction["id"]
                self.rules.sources.focus_target("player", f"{self.room.id}/{identity}")
            if pressed and self.story_player.interact(position):
                self._prompt_row.text("")
                return
        elif crossing is not None or pickup is not None:
            if crossing is not None:
                identity = crossing["id"]
            else:
                assert pickup is not None
                identity = pickup.id
            if self.rules.active:
                self.rules.sources.focus_target("player", f"{self.room.id}/{identity}")
            if pressed:
                if crossing:
                    self._start_crossing(crossing)
                elif pickup:
                    self.rules.emit("interaction.attempted", pickup.id, actor="player")
                    self.rules.emit("interaction.accepted", pickup.id, actor="player")
                    self.shooter.collect(pickup, self.rules.emit)
                    self._checkpoint()
                return
        else:
            target = self.rules.interaction(self.room, position, PLAYER_SIZE, pressed)
            if target:
                self.manager.switch_to(self._open(*self.session.destination(target), target.target_arrival))
                self._checkpoint()
                return
        self.shooter.step(seconds, controls, self.active_path, -1 if self.player.flip_x else 1, self.rules.emit)


def run_sideview(root: Path) -> None:
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--level", metavar="ID", help="start in this room")
    parser.add_argument("--smoke", action="store_true", help="render six frames and exit")
    parser.add_argument("--mute", action="store_true", help="disable sound")
    parser.add_argument("--new-game", action="store_true", help="start a fresh story")
    parser.add_argument("--battle", metavar="ID", help="playtest a battle directly")
    args = parser.parse_args()
    audio = None if args.mute else engine.Audio()
    try:
        preset_text = os.environ.get("STUDIO_STORY_PRESET") if os.environ.get("STUDIO_RULE_SAVE_DIR") else None
        preset = json.loads(preset_text) if preset_text else None
        if preset is not None and not isinstance(preset, dict):
            raise ValueError("Expected a playtest preset object.")
        game = Sideview(root, level_id=args.level, audio=audio, resume=not args.new_game and args.battle is None,
                        preset=preset, show_start_menu=not args.new_game and args.battle is None)
        if args.new_game:
            game.rules.restart()
            game.presentation.clear()
            game.shooter.reset()
            game.manager.switch_to(game._open(game.initial, None))
        elif not args.smoke and game.rules.saved_start is None and preset is None and args.level is None and args.battle is None:
            game._checkpoint()
        if args.battle:
            game.start_battle(args.battle)
    except (OSError, ValueError) as error:
        parser.error(str(error))
    frames = 0

    def smoke(_: float) -> None:
        nonlocal frames
        frames += 1
        if frames == 6:
            engine.request_quit()

    base_on_frame = game.rules.run_frame(smoke if args.smoke else None, controls=game.controls)

    def on_frame(seconds: float) -> None:
        base_on_frame(seconds)
        if not game.rules.active and isinstance(game.rules.menu, GameUiPauseMenu):
            game.rules.menu.frame(game.controls, None, game.rules.abandon, game.rules.actor_id)
        if game.hud_runtime is not None:
            should_show = (not game._start_menu_active and not game._controls_menu_active
                           and not game.rules.menu.opened
                           and game.battle is None and game.result_menu is None)
            if game.hud_runtime.visible != should_show:
                game.hud_runtime.set_visible(should_show)

    engine.run(game.project.title, scene=game.manager, controls=game.controls, audio=audio, asset_dir=root,
               fixed_step=engine.FixedStep(hz=64), window_size=WINDOW_SIZE, simulation=game.rules.simulation,
               on_frame=on_frame)
