"""Present the campaign's editable placements in the engine's native vector scene."""
from __future__ import annotations

from math import cos, degrees, exp, hypot, sin

import engine
from engine.adventure import AdventureGame
from engine.geometry import Color
from engine.world2d import Vec2


def depth(foot: float) -> int:
    return round(foot * 10)


class CityView:
    def __init__(self, scene: engine.Scene, assets: engine.AssetDirectory, game: AdventureGame):
        self.scene = scene
        self.game = game
        self.campaign = game.campaign
        self.fixed = {}
        self.moving = {}
        self.actors = set()
        self.interior_sprites = {}
        self.last_inside = None
        self.center = None
        self.outfit = False
        self.profile = self.campaign.data.get("presentation", {})
        self.bounds = (min(r["x"] for r in self.campaign.districts),
                       min(r["y"] for r in self.campaign.districts),
                       max(r["x"] + r["width"] for r in self.campaign.districts),
                       max(r["y"] + r["height"] for r in self.campaign.districts))
        for row in self.campaign.instances.values():
            if row["kind"] not in ("contact", "vehicle") and row.get("art"):
                sprite = self._sprite(row["art"])
                if region := row.get("sourceRegion"):
                    sprite.region = engine.AtlasRegion(*region)
                self.fixed[row["id"]] = (row, sprite)
            if art := row.get("interiorArt"):
                if art not in self.interior_sprites:
                    self.interior_sprites[art] = self._sprite(art)
        self.hero = engine.CutoutRig(assets, self.profile.get("rig", "rigs/banker.json"))
        self.controller = engine.AnimationController2D.load(
            assets, self.profile.get("controller", "controllers/banker.json"), self.hero)
        self.scene.add(self.hero)
        self.update(0)

    def _sprite(self, art):
        sprite = engine.Sprite(art, visible=False)
        self.scene.add(sprite)
        return sprite

    def _camera(self, x, y, dt, inside):
        viewport = self.scene.viewport
        w, h = viewport.window_size
        height = self.profile.get("cameraHeight", 280)
        span = height * w / h
        if opening := self.game.opening_view():
            span, height = opening.apply(self.scene.camera2d, (w, h))
        elif inside:
            self.scene.camera2d.zoom = h / 540
            self.scene.camera2d.position = Vec2(0, 0)
        else:
            left, top, right, bottom = self.bounds
            target = Vec2(min(max(x, left + span/2), right - span/2),
                          min(max(y - height * .05, top + height/2), bottom - height/2))
            if self.center is None or self.last_inside or hypot(target.x-self.center.x, target.y-self.center.y)>height:
                self.center = target
            else:
                t = 1 - exp(-9 * dt)
                self.center = Vec2(self.center.x + (target.x-self.center.x)*t,
                                   self.center.y + (target.y-self.center.y)*t)
            self.scene.camera2d.zoom = h / height
            self.scene.camera2d.position = Vec2(self.center.x - span/2, self.center.y - height/2)
        self.rect = (self.scene.camera2d.position.x, self.scene.camera2d.position.y, span, height)
        self.last_inside = inside

    def _visible(self, x, y, width, height):
        left, top, span, tall = self.rect
        return left-width*.65 < x < left+span+width*.65 and top-height < y < top+tall+height

    def _place(self, sprite, x, y, w, h, foot, *, angle=0, flip=False):
        sprite.visible = self._visible(x, y, w, h)
        if sprite.visible:
            sprite.transform.position = Vec2(x, y)
            sprite.transform.rotation_degrees = angle
            sprite.size, sprite.layer = Vec2(w, h), depth(foot)
            sprite.flip_x = flip
            sprite.tint = self.light

    def _actor(self, key, art):
        if key not in self.moving or self.moving[key].texture != art:
            if key in self.moving:
                self.scene.remove(self.moving[key])
            self.moving[key] = self._sprite(art)
        self.actors.add(key)
        return self.moving[key]

    def update(self, dt: float, events=()) -> None:
        s = self.game.state
        venue = self.campaign.instances.get(s["interior"], {})
        inside = venue.get("interiorArt", "")
        self._camera(s["x"], s["y"], dt, inside)
        for art, sprite in self.interior_sprites.items():
            sprite.visible = art == inside
            if sprite.visible:
                span = self.scene.viewport.aspect * 540
                sprite.size = Vec2(max(960, span), max(540, span * 9/16))
                sprite.transform.position = Vec2(span/2, 270)
                sprite.layer = 0
        self.hero.visible = not s["vehicle"]
        dressed = bool(s.get("outfit"))
        if dressed != self.outfit:
            self.outfit = dressed
            for key, stem in (("body", "body"), ("arm-left", "arm"), ("arm-right", "arm")):
                if key in self.hero.parts:
                    self.hero.parts[key].texture = f"art/banker-{stem}{'-casual' if dressed else ''}.svg"
            self.scene.remove(self.hero)
            self.scene.add(self.hero)
        if inside:
            for _, sprite in self.fixed.values():
                sprite.visible = False
            for sprite in self.moving.values():
                sprite.visible = False
            placement = venue.get("interiorActor", {"x":365,"y":365,"scale":1.8})
            backdrop = self.interior_sprites[inside]
            scale = backdrop.size.x/960
            actor_scale = placement["scale"]*scale
            origin = backdrop.transform.position
            self.hero.transform.position = Vec2(origin.x+(placement["x"]-480)*scale,
                                               origin.y+(placement["y"]-270)*scale-18*actor_scale)
            self.hero.transform.scale = Vec2(actor_scale,actor_scale)
            self.hero.flip_x = bool(placement.get("flip",False))
            self.hero.layer = 10
            self.controller.step({"speed":0.},events)
            return
        hour = self.game.hour()
        night = max(0, -cos((hour - 12) * 3.14159 / 12))
        self.light = Color(1 - .28*night, 1 - .24*night, 1 - .12*night)
        for row, sprite in self.fixed.values():
            x, y, w, h = row["x"], row["y"], row["width"], row["height"]
            foot = -10000 if row.get("layer", 0)<0 else y+h*.43
            if row.get("waterOverpass"):
                foot = -5000
            if row["kind"] not in ("decoration", "water"):
                # Placement icons inhabit the pavement. Hide distant interaction markers.
                if hypot(s["x"]-x, s["y"]-y)>100:
                    sprite.visible = False
                    continue
                foot = y-15
                w, h = w*.62, h*.62
            self._place(sprite, x, y, w, h, foot)
        self.actors.clear()
        for row in self.game.world_instances():
            if row["kind"] not in ("contact", "vehicle") or not row.get("art"):
                continue
            x, y = row["x"], row["y"]
            w, h = row["width"], row["height"]
            pedestrian = row["kind"] == "contact"
            water = self.game.tables["vehicles"].get(row.get("vehicle",""),{}).get("water",False)
            self._place(self._actor(row["id"], row["art"]), x, y-h*.42 if pedestrian else y,
                        w, h, -6000 if water else y+1, angle=0 if pedestrian else degrees(row.get("angle", 0)))
        for i, row in enumerate(self.game.traffic()):
            if not row["art"]:
                continue
            pedestrian = row["kind"] == "walk"
            size = self.campaign.tables["prefabs"].get("parked-"+row.get("vehicle", ""), {})
            w, h = (17, 26) if pedestrian else (size.get("width", 50), size.get("height", 22))
            bob = .55*sin(s["clock"] * 7+i) if pedestrian else 0
            self._place(self._actor(row["id"], row["art"]), row["x"], row["y"]-h*.42+bob if pedestrian else row["y"],
                        w, h, -6000 if row["kind"]=="water" else row["y"], angle=0 if pedestrian else degrees(row["angle"]),
                        flip=pedestrian and cos(row["angle"])<0)
        for row in self.game.enemies():
            if row["health"]<=0:
                continue
            art = row.get("art") or self.profile.get("pursuer", "art/person-pursuer.svg")
            actor = self._actor(row["id"], art)
            boss = s["encounter"]["kind"] == "boss"
            w, h = (29, 41) if boss else (21, 33)
            self._place(actor, row["x"], row["y"]-h*.42, w, h, row["y"], flip=s["x"]<row["x"])
            if row["phase"] in ("windup", "strike"):
                actor.tint = Color(1, .62, .40)
        for key in self.moving.keys()-self.actors:
            self.moving[key].visible = False
        if self.hero.visible:
            self.hero.transform.position = Vec2(s["x"], s["y"]-18)
            self.hero.transform.scale = Vec2(1,1)
            self.hero.layer = depth(s["y"]) + 2
            if abs(cos(s["facing"]))>.12:
                self.hero.flip_x = cos(s["facing"]) < 0
            self.controller.step({"speed":s["speed"]}, events)
