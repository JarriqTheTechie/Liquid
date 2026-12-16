"""Launch Liquid from the same editable campaign the editor opens."""
from __future__ import annotations

import argparse
from contextlib import nullcontext
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import engine
from engine.adventure import AdventureCampaign, AdventureGame
from engine.adventure_rules import AdventureRules
from engine.input import Controls, GamepadButton as Pad, Key

if __package__:
    from .interface import Interface
    from .world import CityView
else:
    from interface import Interface
    from world import CityView


ROOT = Path(__file__).resolve().parent


class CityAudio:
    def __init__(self, audio, campaign):
        self.audio = audio
        self.sounds = {r["id"]:r["sound"] for r in campaign.data["presentation"]["audio"]}
        self.foot_delay = 0.
        self.loops = set()
        self.queue = []
        if audio:
            for bus,volume in (("city",.34), ("shoes",.3), ("motor",.38), ("feedback",.7)):
                audio.bus(bus).volume = volume

    def observe(self, row):
        cue = {"holding.settled":"payout","player.damaged":"impact","player.struck":"impact",
               "encounter.started":"alert","ending.reached":"alert","mission.started":"ui",
               "mission.completed":"payout","holding.started":"ui","item.purchased":"ui",
               "fund.deposited":"ui","safehouse.saved":"ui"}.get(row["id"])
        if cue and self.audio:
            self.queue.append(cue)

    def update(self, dt, game, paused):
        if not self.audio: return
        for cue in self.queue:
            self.audio.play(self.sounds[cue], channel=cue, bus="feedback")
        self.queue.clear()
        s=game.state
        ambient=game.district() in ("harbour","resort","industrial") and not s["interior"] and not paused
        rolling=bool(s["vehicle"] and s["speed"]>8 and not paused)
        for cue,bus,active in (("harbour","city",ambient),("drive","motor",rolling)):
            if active and cue not in self.loops:
                self.audio.play(self.sounds[cue],loop=True,channel=cue,bus=bus)
                self.loops.add(cue)
            if not active and cue in self.loops:
                self.audio.stop(channel=cue)
                self.loops.remove(cue)
        self.foot_delay=max(0,self.foot_delay-dt)
        if not s["vehicle"] and not s["interior"] and not paused and s["speed"]>4 and self.foot_delay<=0:
            self.audio.play(self.sounds["footstep"],channel="shoes",bus="shoes")
            self.foot_delay=.24 if s["speed"]>100 else .37


class Nassau:
    def __init__(self, campaign, save_directory, audio=None, *, resume=True, location="", shot="", root=ROOT):
        self.controls = Controls()
        self.campaign = campaign
        self.sound = CityAudio(audio,campaign)
        self.game = AdventureGame(campaign,save_directory,on_event=self.sound.observe)
        if resume:
            self.game.load()
        if location:
            self.place(location)
        if shot:
            self.set_shot(shot)
        self.rules = AdventureRules(self.game, campaign.data)
        self.assets = engine.AssetDirectory(root)
        self.scene = engine.Scene(art_profile="vector")
        self.world = CityView(self.scene,self.assets,self.game)
        self.ui = Interface(self.scene,self.assets,campaign,self.game)
        if shot=="journal":
            self.ui._open("journal")
            self.ui.refresh(0)
        self.manager = engine.SceneManager(engine.SceneFile(scene=self.scene,assets=self.assets))
        self.scene.on_update = self.tick

    def place(self, location):
        """A Studio playtest may start at a district, a named object or inside a venue."""
        interior = location.startswith("inside:")
        location = location.removeprefix("inside:")
        if place:=self.campaign.instances.get(location):
            x,y=place["x"],place["y"]
        elif district:=self.campaign.tables["districts"].get(location):
            x=district["x"]+district["width"]*.5
            y=district["y"]+district["height"]*.5
        else:
            raise ValueError("Unknown campaign location "+location)
        self.game.state.update(x=x,y=y,interior="")
        self.game.starting_camera = None
        if interior:
            self.game.act("inside:"+location,location)

    def set_shot(self, shot):
        """Set up a named Studio preview using the same placements and gameplay actions as a live run."""
        if shot in ("bank","shop","safehouse"):
            self.place("inside:"+{"bank":"bank","shop":"grocery","safehouse":"safehouse"}[shot])
        elif shot=="waterfront":
            self.place("dock")
        elif shot=="drive":
            self.place("bank-car")
            self.game.act("enter:bank-car","bank-car")
            for _ in range(30): self.game.step(1/60,1,0)
        elif shot=="boating":
            self.place("mail-launch")
            self.game.act("enter:mail-launch","mail-launch")
            for _ in range(60): self.game.step(1/60,1,0)
        elif shot=="pursuit":
            self.place("bank-car")
            self.game.act("enter:bank-car","bank-car")
            self.game.start_encounter("pursuit")
            for _ in range(36): self.game.step(1/60,1,.25)
        elif shot=="night-street":
            self.place("inside:safehouse")
            self.game.step(self.campaign.settings["daySeconds"]*.52)
            self.game.act("outside")
            self.place("night-shop")
        elif shot=="journal":
            self.game.act("mission:closing-bell","bank")
        elif shot not in ("opening","on-foot"):
            self.place(shot)

    def tick(self, dt):
        g,c = self.game,self.controls
        consumed = self.ui.update(dt,c)
        triggers=[]
        if not self.ui.paused:
            if consumed:
                g.step(dt)
            else:
                x=c.left_stick.x+int(c.held(Key.D,Key.RIGHT,Pad.DPAD_RIGHT))-int(c.held(Key.A,Key.LEFT,Pad.DPAD_LEFT))
                y=-c.left_stick.y+int(c.held(Key.S,Key.DOWN,Pad.DPAD_DOWN))-int(c.held(Key.W,Key.UP,Pad.DPAD_UP))
                sprint=c.held(Key.LEFT_CTRL,Key.RIGHT_CTRL,Pad.LEFT_SHOULDER)
                dodge=c.pressed(Key.SPACE,Pad.SOUTH)
                attack=c.pressed(Key.X,Pad.EAST)
                g.step(dt,x,y,sprint,dodge,attack)
                if dodge: triggers.append("dodge")
                if attack: triggers.append("strike")
            self.rules.advance()
        if consumed and c.pressed(Key.E,Key.ENTER,Pad.SOUTH,Pad.WEST): triggers.append("interact")
        self.world.update(dt,triggers)
        self.ui.refresh(dt)
        self.sound.update(dt,g,self.ui.paused)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--level",help="Studio district, placement or inside:<venue> for a playtest")
    parser.add_argument("--shot",help="opening, waterfront, bank, safehouse, shop, drive, boating, pursuit, night-street, journal or a district")
    parser.add_argument("--new-game",action="store_true",help="start fresh without loading the current checkpoint")
    parser.add_argument("--mute",action="store_true")
    parser.add_argument("--save-dir",type=Path)
    parser.add_argument("--capture",type=Path,help="save an actual native framebuffer as a PNG")
    parser.add_argument("--frames",type=int,default=8,help="rendered frame to capture")
    parser.add_argument("--smoke",action="store_true",help="open the game, render six frames and exit")
    parser.add_argument("--replay",type=Path,help="run a recorded engine InputReplay through the actual game")
    args=parser.parse_args()
    if args.frames<1: parser.error("--frames must be positive")
    config=json.loads((ROOT/"game.json").read_bytes())
    campaign=AdventureCampaign.load(ROOT)
    audition=bool(args.smoke or args.capture or args.replay or args.level or args.shot)
    temporary=TemporaryDirectory() if audition and not args.save_dir else nullcontext(None)
    with temporary as scratch:
        storage=args.save_dir or (Path(scratch) if scratch else None)
        if storage is None:
            default=Path(os.environ.get("LOCALAPPDATA") or os.environ.get("XDG_DATA_HOME") or Path.home()/".local/share")
            storage=Path(os.environ.get("STUDIO_RULE_SAVE_DIR") or default/config["saveId"])
        audio=None if args.mute or args.replay else engine.Audio()
        app=Nassau(campaign,storage,audio,resume=not (audition or args.new_game),location=args.level,shot=args.shot)
        if args.replay:
            replay=engine.InputReplay.load(args.replay)
            for frame in replay.frames:
                frame.apply(app.controls)
                app.scene._advance_animations(1/replay.fixed_step.hz)
                app.tick(1/replay.fixed_step.hz)
                app.controls._finish_frame()
            print(json.dumps({"ticks":len(replay.frames),"district":app.game.district(),
                              "position":[app.game.state["x"],app.game.state["y"]],"mission":app.game.state["activeMission"],
                              "vehicle":app.game.state["vehicle"],"pending":app.game.state["pending"],
                              "page":app.ui.page},ensure_ascii=True))
            if not args.capture: return
        rendered=0
        def frame(_):
            nonlocal rendered
            rendered+=1
            if args.smoke and not args.capture and rendered>6: engine.request_quit()
        if args.capture:
            if __package__:
                from .capture import capture_frame
            else:
                from capture import capture_frame
            capture=capture_frame(args.capture,args.frames)
        else:
            capture=nullcontext()
        with capture:
            engine.run(config["title"],scene=app.manager,controls=app.controls,audio=audio,asset_dir=app.assets,
                       fixed_step=engine.FixedStep(hz=60),window_size=(1920,1080) if args.capture else (1152,648),on_frame=frame)


if __name__=="__main__":
    main()
