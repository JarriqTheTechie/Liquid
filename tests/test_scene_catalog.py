import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from engine.project import project_manifest
from engine.persistence import game_save_directory
from engine.scene_catalog import CatalogGame, launch
from engine.world2d import Vec2


class CatalogTravelTests(unittest.TestCase):
    def test_existing_checkpoint_folder_survives_rename(self):
        with TemporaryDirectory() as folder:
            base = Path(folder)
            previous = base / "Liquidation Games/saves/returning"
            previous.mkdir(parents=True)
            self.assertEqual(game_save_directory(base, "returning"), previous)
            self.assertEqual(game_save_directory(base, "new"), base / "Liquid Games/saves/new")

    def test_world_room_arena_return_with_same_inventory(self):
        fixtures = Path(__file__).resolve().parents[1] / "engine/example"
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "game"
            shutil.copytree(fixtures / "adventure", root)
            campaign_file = root / "campaign.json"
            campaign = json.loads(campaign_file.read_bytes())
            campaign["items"] = [{"id": "pass", "name": "Travel pass", "price": 1}]
            campaign_file.write_text(json.dumps(campaign))
            rows = []
            for i, kind in enumerate(("adventure", "sideview", "platformfighter")):
                relative = "." if not i else "scene-projects/" + kind
                if i:
                    shutil.copytree(fixtures / kind, root / relative)
                rows.append(dict(id=kind, project=relative, starter=kind, portals=[]))
            rows[0]["portals"] = [dict(x=100, y=100, radius=4, to="sideview", arrivalX=110, arrivalY=125)]
            (root / "scene-catalog.json").write_text(
                json.dumps(dict(version=1, start="adventure", scenes=rows))
            )
            play = CatalogGame(root, Path(tmp) / "saves")
            world = play.hosts["adventure"][0]
            item = next(iter(world.game.tables["items"]))
            world.game.state.update(x=100, y=100, inventory={item: 1})
            play.update(1 / 60)
            self.assertEqual(play.active, "sideview")
            self.assertEqual(play.position, Vec2(110, 125))
            play.hosts["sideview"][0].rules.runtime.state["inventory"]["coin"] = 3
            play.hosts["sideview"][0].rules.runtime.set_flag("invite-ada", True)
            play.state.progress["gate"] = "open"
            world.game.state["cash"] = 763
            play.travel("platformfighter")
            self.assertIsNotNone(play.hosts["platformfighter"][0].session)
            play.update(1 / 60)
            duel = play.hosts["platformfighter"][0].session
            duel.battle.combat.player.health = 37
            duel.round_wins["player"] = 1
            play.travel("adventure", Vec2(50, 60))
            self.assertIs(world, play.hosts["adventure"][0])
            self.assertEqual(world.game.state["inventory"][item], 1)
            self.assertEqual(play.state.inventory, {item: 1, "coin": 3})
            self.assertEqual(play.state.visited, {"sideview", "adventure", "platformfighter"})
            play.save()
            resumed = CatalogGame(root, Path(tmp) / "saves")
            self.assertEqual(resumed.active, "adventure")
            self.assertEqual(resumed.position, Vec2(50, 60))
            self.assertEqual(resumed.state.inventory, {item: 1, "coin": 3})
            self.assertEqual(resumed.state.visited, play.state.visited)
            self.assertEqual(resumed.hosts["adventure"][0].game.state["cash"], 763)
            self.assertEqual(resumed.state.progress, {"gate": "open"})
            resumed.travel("sideview")
            self.assertEqual(resumed.position, Vec2(110, 125))
            self.assertTrue(resumed.hosts["sideview"][0].rules.runtime.state["variables"]["invite-ada"])
            resumed.travel("platformfighter")
            resumed_duel = resumed.hosts["platformfighter"][0].session
            self.assertEqual(resumed_duel.battle.combat.player.health, 37)
            self.assertEqual(resumed_duel.round_wins["player"], 1)
            manifest = project_manifest(root)
            self.assertTrue(manifest.complete)
            files = {item.path.relative_to(root).as_posix() for item in manifest.files}
            self.assertIn("scene-projects/platformfighter/game.json", files)
            self.assertIn("scene-catalog.json", files)

    def test_standalone_launch_saves_on_close_and_resumes_in_player_storage(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "game"
            shutil.copytree(Path(__file__).resolve().parents[1] / "engine/example/depot", root)
            (root / "scene-catalog.json").write_text(
                json.dumps(
                    {
                        "version": 1,
                        "start": "home",
                        "scenes": [{"id": "home", "project": ".", "starter": "depot"}],
                    }
                )
            )
            starts = []

            def simulate_close(title, *, on_update, **kwargs):
                play = on_update.__self__
                starts.append(play.position)
                play.hosts["home"][0].controller.teleport(Vec2(134, 91))

            with (
                patch.dict("os.environ", {"LOCALAPPDATA": tmp, "STUDIO_RULE_SAVE_DIR": ""}),
                patch("sys.argv", ["game"]),
                patch("engine.run", simulate_close),
            ):
                launch(root)
                launch(root)
            self.assertNotEqual(starts[0], Vec2(134, 91))
            self.assertEqual(starts[1], Vec2(134, 91))
            self.assertEqual(
                len(list((Path(tmp) / "Liquid Games/saves").glob("*/catalog/slot-catalog.json"))), 1
            )

    def test_region_portal_checks_source_room_and_preserves_custom_factory(self):
        fixtures = Path(__file__).resolve().parents[1] / "engine/example"
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "game"
            shutil.copytree(fixtures / "depot", root)
            area = root / "scene-projects" / "world"
            shutil.copytree(fixtures / "adventure", area)
            (area / "scene_label.py").write_text("TITLE='Custom campaign'")
            (area / "main.py").write_text("""
from types import SimpleNamespace
from engine import Scene, SceneManager, Vec2
from engine.input import Controls
def open_catalog_scene(row, state, storage):
    from scene_label import TITLE
    host=SimpleNamespace(manager=SceneManager(Scene()),controls=Controls(),title=TITLE,point=Vec2(),calls=0)
    def arrive(level, point):
        host.calls+=1
        host.point=point
    host.catalog_arrive=arrive
    host.catalog_position=lambda:host.point
    host.save_catalog_state=lambda:dict(calls=host.calls,xy=[host.point.x,host.point.y])
    def restore(data):
        host.calls=data["calls"]
        host.point=Vec2(*data["xy"])
    host.restore_catalog_state=restore
    state.progress["factoryInventory"]=dict(state.inventory)
    return host
""")
            portal = dict(
                x=95, y=95, width=12, height=12, to="world", level="sorting", arrivalX=14, arrivalY=17
            )
            rows = [
                dict(id="depot", project=".", starter="depot", portals=[portal]),
                dict(id="world", project="scene-projects/world", starter="adventure", portals=[]),
            ]
            (root / "scene-catalog.json").write_text(json.dumps(dict(version=1, start="depot", scenes=rows)))
            store = Path(tmp) / "saves"
            play = CatalogGame(root, store)
            depot = play.hosts["depot"][0]
            depot.controller.teleport(Vec2(100, 100))
            play.update(1 / 60)
            self.assertEqual(play.active, "depot")
            play.travel("depot", Vec2(132, 130), "sorting")
            play.update(1 / 60)
            depot.rules.runtime.state["inventory"]["coin"] = 3
            depot.controller.teleport(Vec2(100, 100))
            play.update(1 / 60)
            self.assertEqual(play.active, "world")
            self.assertEqual(play.position, Vec2(14, 17))
            self.assertEqual(play.state.progress["factoryInventory"], {"coin": 3})
            self.assertEqual(play.hosts["world"][0].title, "Custom campaign")
            play.save()
            restored = CatalogGame(root, store)
            self.assertEqual(restored.active, "world")
            self.assertEqual(restored.position, Vec2(14, 17))
            self.assertEqual(restored.hosts["world"][0].calls, 1)
            restored.travel("depot")
            self.assertEqual(restored.hosts["depot"][0].room.id, "sorting")
