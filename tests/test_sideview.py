from pathlib import Path
import json
import shutil
from tempfile import TemporaryDirectory
from unittest import TestCase

import engine
from engine.example.sideview.main import ROOT, Sideview
from engine.input import GamepadButton, Key
from engine.project import project_manifest


class SideviewTests(TestCase):
    @staticmethod
    def tick(game: Sideview, ticks: int, *buttons: Key | GamepadButton) -> None:
        frame = engine.InputFrame(held=frozenset(buttons))
        engine.run_headless(scene=game.manager, controls=game.controls, ticks=ticks, inputs=lambda _: frame,
                            fixed_step=engine.FixedStep(hz=64))

    def press(self, game: Sideview, button: Key | GamepadButton) -> None:
        self.tick(game, 1)
        self.tick(game, 1, button)

    def test_starting_view_survives_gravity_then_releases_to_the_room_camera(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory) / "game"
            shutil.copytree(ROOT, root)
            path = root / "story.json"
            story = json.loads(path.read_bytes())
            story["rooms"]["platform"]["startingCamera"] = {"x": 440, "y": 100, "height": 120}
            path.write_text(json.dumps(story), encoding="utf-8")
            game = Sideview(root, level_id="platform", save_directory=Path(directory), resume=False)
            self.tick(game, 12)
            w, h = game.scene.viewport.window_size
            self.assertEqual(game.scene.camera2d.position, engine.Vec2(440 - 60 * w / h, 40))
            self.assertEqual(game.scene.camera2d.zoom, h / 120)
            self.tick(game, 3, Key.RIGHT)
            self.assertNotEqual(game.scene.camera2d.zoom, h / 120)
            game.controller.teleport(game.room.spawn)
            self.tick(game, 3)
            self.assertNotEqual(game.scene.camera2d.zoom, h / 120)

    def test_branch_weather_and_room_state_persist(self) -> None:
        with TemporaryDirectory() as directory:
            save = Path(directory)
            game = Sideview(save_directory=save, resume=False)
            game.controller.teleport(engine.Vec2(697, 206))
            self.press(game, Key.E)
            self.assertTrue(game.story_player.blocked)
            self.tick(game, 230)
            self.assertFalse(game.story_player.blocked)
            self.assertEqual(game.presentation["platform"]["weather"]["density"], .68)
            self.assertEqual(game.presentation["platform"]["lights"]["pier-lamp"], .87)
            self.assertTrue(game.rules.runtime.state["variables"]["lamps-lit"])

            game.controller.teleport(engine.Vec2(881, 206))
            self.press(game, Key.E)
            self.assertEqual(game.room.id, "waiting")
            self.assertFalse(game.can_jump)
            game.controller.teleport(engine.Vec2(359, 206))
            self.press(game, GamepadButton.WEST)
            self.assertTrue(game.story_player.blocked)
            self.press(game, GamepadButton.SOUTH)
            self.press(game, Key.ENTER)
            self.assertTrue(game.rules.runtime.state["variables"]["invite-ada"])
            self.assertTrue(game.rules.visible("notice"))

            restored = Sideview(save_directory=save)
            self.assertEqual(restored.room.id, "waiting")
            self.assertTrue(restored.rules.visible("notice"))
            restored.controller.teleport(engine.Vec2(67, 206))
            self.press(restored, Key.E)
            self.assertEqual(restored.room.id, "platform")
            self.assertTrue(restored.can_jump)
            self.assertTrue(restored.rules.visible("ada"))
            self.assertEqual(restored.presentation["platform"]["weather"]["density"], .68)
            self.assertEqual(restored.presentation["platform"]["lights"]["pier-lamp"], .87)

    def test_quiet_choice_and_walking_room_input(self) -> None:
        with TemporaryDirectory() as directory:
            game = Sideview(level_id="waiting", save_directory=Path(directory))
            self.tick(game, 5)
            self.press(game, Key.SPACE)
            self.assertFalse(game.controller.jumped)
            game.controller.teleport(engine.Vec2(359, 206))
            self.press(game, Key.E)
            self.press(game, Key.DOWN)
            self.press(game, Key.ENTER)
            self.press(game, Key.ENTER)
            self.assertFalse(game.rules.runtime.state["variables"]["invite-ada"])
            self.assertFalse(game.rules.visible("notice"))

    def test_zone_plays_sequence(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory) / "game"
            shutil.copytree(ROOT, root)
            room_file = root / "levels/platform.json"
            room = json.loads(room_file.read_bytes())
            room["objects"].append({"id": "cue-zone", "kind": "zone", "x": 150, "y": 180, "width": 60, "height": 50})
            room_file.write_text(json.dumps(room), encoding="utf-8")
            rule_file = root / "rules.json"
            rules = json.loads(rule_file.read_bytes())
            start = {"id": "cue", "name": "Play the weather sequence", "when": {"event": "zone.entered", "source": "platform/cue-zone"},
                     "then": [{"type": "sequence.play", "target": "weather-turn"}]}
            rules["rules"].append(start)
            rule_file.write_text(json.dumps(rules), encoding="utf-8")
            game = Sideview(root, save_directory=Path(directory), resume=False)
            self.tick(game, 64, Key.RIGHT)
            self.assertTrue(game.story_player.blocked)
            self.tick(game, 230)
            self.assertFalse(game.story_player.blocked)
            self.assertAlmostEqual(game.presentation["platform"]["weather"]["density"], .68)
            start["then"][0]["target"] = "missing"
            rule_file.write_text(json.dumps(rules), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Rule cue.*missing sequence"):
                Sideview(root, save_directory=Path(directory), resume=False)

    def test_project_manifest_includes_story_and_assets(self) -> None:
        manifest = project_manifest(ROOT)
        self.assertTrue(manifest.complete, manifest.describe(ROOT))
        paths = {item.path.relative_to(ROOT).as_posix() for item in manifest.files}
        self.assertTrue({"story.json", "rules.json", "sound/harbor-bell.wav", "art/waiting-room.svg"} <= paths)

    def test_jump_reaches_catwalk_access(self) -> None:
        with TemporaryDirectory() as directory:
            game = Sideview(save_directory=Path(directory), resume=False)
            game.controller.teleport(engine.Vec2(550, 206))
            self.tick(game, 5)
            self.tick(game, 55, Key.SPACE)
            self.assertTrue(game.controller.grounded)
            self.assertAlmostEqual(game.controller.position.y, 152)
