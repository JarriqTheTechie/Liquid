"""Verify the Adventure starter variants through the native game's input path."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import engine
from engine.adventure import AdventureCampaign, AdventureGame
from engine.adventure_playtest import CampaignPilot
from engine.adventure_scenarios import run_scenarios
from engine.adventure_view import AdventureView
from engine.input import InputFrame, Key


SOURCE = Path(__file__).resolve().parents[1] / "engine" / "example" / "adventure"


def press(view: AdventureView, *keys: Key) -> None:
    frames = [InputFrame(held=frozenset({key})) if key else InputFrame()
              for pressed in keys for key in (pressed, None)]
    engine.run_headless(scene=view.scene, controls=view.controls, ticks=len(frames), inputs=frames.__getitem__)


class TestAdventureStarter(TestCase):
    def test_starting_view_lasts_until_movement_and_skips_checkpoints(self) -> None:
        data = json.loads((SOURCE / "campaign.json").read_bytes())
        data["presentation"]["startingCamera"] = {"x": 50, "y": 200, "height": 150}
        campaign = AdventureCampaign(data, SOURCE)
        with TemporaryDirectory() as directory:
            view = AdventureView(campaign, engine.AssetDirectory(SOURCE), {}, Path(directory))
            view.scene.viewport = engine.Viewport(window_size=(800, 600))
            view.update_view()
            self.assertEqual(view.scene.camera2d.position, engine.Vec2(-50, 125))
            self.assertEqual(view.scene.camera2d.zoom, 4)
            self.assertEqual((view.game.state["x"], view.game.state["y"]), campaign.start)
            self.assertTrue(view.game.save())
            press(view, Key.RIGHT)
            self.assertIsNone(view.game.opening_view())
            view.game.state["x"], view.game.state["y"] = campaign.start
            view.update_view()
            self.assertIsNone(view.game.opening_view())
            restored = AdventureView(campaign, engine.AssetDirectory(SOURCE), {}, Path(directory))
            self.assertIsNone(restored.game.opening_view())
            self.assertEqual(restored.scene.camera2d.zoom,
                             restored.scene.viewport.window_size[1] / data["presentation"]["cameraHeight"])

    def test_invalid_starting_view_reports_the_field(self) -> None:
        data = json.loads((SOURCE / "campaign.json").read_bytes())
        for field, invalid in (("x", True), ("y", None), ("height", 0), ("height", float("nan"))):
            with self.subTest(field=field, invalid=invalid):
                data["presentation"]["startingCamera"] = {"x": 0, "y": 0, "height": 50, field: invalid}
                with self.assertRaisesRegex(ValueError, f"presentation.startingCamera.{field}"):
                    AdventureCampaign(data, SOURCE)

    def test_nassau_uses_the_opening_frame_before_its_custom_follow_camera(self) -> None:
        from proj.world import CityView

        root = Path(__file__).resolve().parents[1] / "proj"
        data = json.loads((root / "campaign.json").read_bytes())
        data["presentation"]["startingCamera"] = {"x": 505, "y": 320, "height": 250}
        game = AdventureGame(AdventureCampaign(data, root))
        scene = engine.Scene()
        scene.viewport = engine.Viewport(window_size=(1000, 500))
        view = CityView(scene, engine.AssetDirectory(root), game)
        game.step(1 / 60)
        view.update(1 / 60)
        self.assertEqual(scene.camera2d.position, engine.Vec2(255, 195))
        self.assertEqual(scene.camera2d.zoom, 2)
        self.assertEqual((game.state["x"], game.state["y"]), game.campaign.start)
        game.step(1 / 60, 1, 0)
        view.update(1 / 60)
        self.assertEqual(scene.camera2d.zoom, 500 / data["presentation"]["cameraHeight"])
        self.assertNotEqual(scene.camera2d.position, engine.Vec2(255, 195))

    def test_original_campaign_dialogue_mission_and_checkpoint(self) -> None:
        campaign = AdventureCampaign.load(SOURCE)
        config = json.loads((SOURCE / "game.json").read_bytes())
        with TemporaryDirectory() as tmp:
            app = AdventureView(campaign, engine.AssetDirectory(SOURCE), config, Path(tmp))
            game = app.game
            pilot = CampaignPilot(game)
            pilot.visit("rowan-at-dispatch")
            press(app, Key.E, Key.DOWN, Key.E)
            self.assertIn("evening boats", game.state["message"])
            press(app, Key.E, Key.E)
            self.assertEqual(game.state["activeMission"], "check-signal")
            pilot.visit("signal-beacon")
            self.assertEqual(game.district(), "beacon-head")
            press(app, Key.E, Key.E)
            self.assertEqual(game.state["completed"], ["check-signal"])
            pilot.visit("rowan-at-dispatch")
            self.assertEqual(game.district(), "dispatch-yard")
            press(app, Key.E, Key.E, Key.E, Key.E)
            self.assertEqual(game.state["completed"], ["check-signal", "report-signal"])

            press(app, Key.G)
            position = game.state["x"], game.state["y"]
            press(app, Key.LEFT)
            self.assertNotEqual((game.state["x"], game.state["y"]), position)
            press(app, Key.L)
            self.assertEqual((game.state["x"], game.state["y"]), position)
            self.assertEqual(game.state["completed"], ["check-signal", "report-signal"])

    def test_blank_district_starts_walks_and_saves_without_authored_gameplay(self) -> None:
        campaign = AdventureCampaign(json.loads((SOURCE / ".blank" / "campaign.json").read_bytes()), SOURCE)
        self.assertEqual(len(campaign.districts), 1)
        self.assertFalse(campaign.instances)
        self.assertFalse(campaign.tables["missions"])
        results = run_scenarios(campaign)
        self.assertEqual([row["id"] for row in results], ["player-spawn", "player-checkpoint"])
        self.assertTrue(all(row["passed"] for row in results), results)
        with TemporaryDirectory() as tmp:
            app = AdventureView(campaign, engine.AssetDirectory(SOURCE), {}, Path(tmp))
            press(app, Key.RIGHT, Key.G, Key.RIGHT, Key.L)
            self.assertGreater(app.game.state["x"], campaign.start[0])
            self.assertEqual(app.game.state["message"], "Checkpoint loaded.")
