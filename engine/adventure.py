"""Fixed-tick, data-authored 2D city adventures. Rendering is independent of simulation."""

from __future__ import annotations

import math
from collections.abc import Callable
from copy import deepcopy
from pathlib import Path
from typing import Any, cast

from .adventure_data import AdventureCampaign, Row, contains, number
from .adventure_interactions import AdventureInteractions
from .persistence import SaveSlots
from .starting_camera import StartingCamera

__all__ = ["AdventureCampaign", "AdventureGame"]


class AdventureGame(AdventureInteractions):
    """One campaign session; positions and velocities are in world units and seconds."""

    def __init__(
        self,
        campaign: AdventureCampaign,
        save_directory: Path | str | None = None,
        *,
        on_event: Callable[[Row], None] | None = None,
    ) -> None:
        self.campaign = campaign
        self.tables = campaign.tables
        self.settings = campaign.settings
        self.slots = SaveSlots(save_directory, schema_version=1) if save_directory is not None else None
        self.events: list[Row] = []
        self.on_event = on_event
        self.paused = False
        self.state: Row = {}
        self._start()
        self.starting_camera = campaign.starting_camera
        from .adventure_spatial import AdventureSpatial,spatial_section
        section=spatial_section(campaign)
        self.spatial=AdventureSpatial(campaign,section) if section else None

    def opening_view(self) -> StartingCamera | None:
        if self.starting_camera and (self.state["interior"] or
                (self.state["x"], self.state["y"]) != self.campaign.start):
            self.starting_camera = None
        return self.starting_camera

    def _start(self) -> None:
        x, y = self.campaign.start
        vehicles = {
            r["id"]: {
                "x": r["x"],
                "y": r["y"],
                "angle": r.get("angle", 0.0),
                "type": r["vehicle"],
                "stored": "",
                "durability": self.tables["vehicles"][r["vehicle"]]["durability"],
            }
            for r in self.campaign.instances.values()
            if r["kind"] == "vehicle" and r.get("vehicle")
        }
        owned = [
            r["id"] for r in self.campaign.instances.values() if r["kind"] == "vehicle" and r.get("owned", True)
        ]
        homes = [
            r["id"] for r in self.campaign.instances.values() if r["kind"] == "safehouse" and not r.get("price", 0)
        ]
        self.state = {
            "version": 1,
            "clock": 0.0,
            "tick": 0,
            "x": x,
            "y": y,
            "facing": math.pi / 2,
            "health": 100.0,
            "stamina": 100.0,
            "cash": self.settings.get("startCash", 8400),
            "fund": 0,
            "pending": None,
            "settled": [],
            "stage": 1,
            "investigation": 0.0,
            "bounty": 0.0,
            "deadline": None,
            "nextEncounter": self.settings.get("encounterInterval", 100),
            "encounter": None,
            "encounterCount": 0,
            "wins": 0,
            "dash": 0.0,
            "dodgeCooldown": 0.0,
            "attackCooldown": 0.0,
            "speed": 0.0,
            "vehicle": "",
            "vehicles": vehicles,
            "ownedVehicles": owned,
            "properties": homes,
            "upgrades": {},
            "stash": {},
            "inventory": {},
            "equipped": "",
            "outfit": "",
            "interior": "",
            "relationships": {},
            "choices": [],
            "activeMission": "",
            "completed": [],
            "missionWins": 0,
            "ending": "",
            "epilogue": "",
            "endingWealth": 0,
            "escapeRun": None,
            "message": "",
            "history": [],
            "day": 1,
            "period": "morning",
            "paused": False,
        }
        self.state["period"] = self.period()
        self.paused = False
        self.events.clear()
        self.emit("campaign.started", "campaign", stage=1)

    def emit(self, event: str, source: str, **payload: Any) -> None:
        row = {
            "id": event,
            "source": source,
            "room": self.district(),
            "tick": self.state["tick"],
            "payload": payload,
        }
        self.events.append(row)
        if len(self.events) > 256:
            del self.events[:32]
        if self.on_event is not None:
            self.on_event(row)

    def notice(self, text: str) -> str:
        self.state["message"] = text
        return text

    def hour(self) -> float:
        return float(
            (
                self.settings.get("openingHour", 8)
                + 24 * self.state["clock"] / self.settings.get("daySeconds", 1200)
            )
            % 24
        )

    def period(self) -> str:
        hour = self.hour()
        return (
            "morning"
            if 6 <= hour < 12
            else "afternoon"
            if 12 <= hour < 17
            else "evening"
            if 17 <= hour < 21
            else "night"
        )

    def district(self) -> str:
        return self.campaign.district_at(self.state["x"], self.state["y"])

    def current_vehicle(self) -> Row | None:
        vehicle = self.state["vehicles"].get(self.state["vehicle"])
        return self.tables["vehicles"][vehicle["type"]] if vehicle else None

    def pending_seconds(self) -> float:
        pending = self.state["pending"]
        return float(max(0, pending["due"] - self.state["clock"])) if pending else 0.0

    def balances(self) -> dict[str, int]:
        s = self.state
        pending = s["pending"]
        unallocated = sum(
            r["value"]
            for r in self.tables["holdings"].values()
            if r["id"] not in s["settled"] and (not pending or pending["id"] != r["id"])
        )
        return {
            "portfolio": unallocated,
            "pending": pending["amount"] if pending else 0,
            "cash": s["cash"],
            "fund": s["fund"],
        }

    def portfolio(self) -> list[Row]:
        s = self.state
        pending = s["pending"]
        return [
            {
                **r,
                "status": (
                    "settled"
                    if r["id"] in s["settled"]
                    else "pending"
                    if pending and r["id"] == pending["id"]
                    else "locked"
                    if r.get("stage", 1) > s["stage"]
                    else "available"
                ),
            }
            for r in self.tables["holdings"].values()
        ]

    def objective(self) -> Row | None:
        s = self.state
        mission = self.tables["missions"].get(s["activeMission"])
        if s["ending"]:
            return None
        if s["escapeRun"]:
            escape = s["escapeRun"]
            return {
                "id": "departure",
                "name": "Departure rendezvous",
                "x": escape["x"],
                "y": escape["y"],
                "description": "Reach the departure marker to finish the escape.",
            }
        encounter = s["encounter"]
        if encounter and encounter["kind"] == "pursuit" and encounter.get("target"):
            checkpoint = self.campaign.instances[encounter["target"]]
            return {
                "id": encounter["id"],
                "name": encounter["name"],
                "x": checkpoint["x"],
                "y": checkpoint["y"],
                "instance": checkpoint["id"],
                "description": "Reach " + checkpoint["name"] + " before the pursuit expires.",
            }
        if mission:
            place = self._scheduled_place(self.campaign.instances[mission["target"]])
            description = str(mission.get("description", place.get("name", place["id"])))
            if mission.get("objective") in ("drive", "boat") and not self._objective_ready(mission):
                remaining = math.ceil(mission.get("distance", 35) - s.get("missionTravel", 0))
                description += f" Travel {remaining} more units by " + (
                    "boat." if mission["objective"] == "boat" else "road vehicle."
                )
            return {
                "id": mission["id"],
                "name": mission["name"],
                "x": place["x"],
                "y": place["y"],
                "instance": place["id"],
                "description": description,
            }
        for row in self.tables["missions"].values():
            if row.get("kind") == "story" and self.mission_available(row):
                place = self._scheduled_place(self.campaign.instances[row["source"]])
                return {
                    "id": row["id"],
                    "name": row["name"],
                    "x": place["x"],
                    "y": place["y"],
                    "instance": place["id"],
                    "description": row.get("description", "Meet your contact."),
                }
        for row in self.tables["missions"].values():
            holding = self.tables["holdings"].get(row.get("requiresHolding", ""))
            if (
                not holding
                or row.get("kind") != "story"
                or row["id"] in s["completed"]
                or row.get("stage", 1) > s["stage"]
                or holding["id"] in s["settled"]
                or not all(key in s["completed"] for key in row.get("requires", []))
            ):
                continue
            desks = [
                p
                for p in self.campaign.interactions
                if self.open_at(p) and (p["kind"] == "bank" or p["id"] in s["properties"])
            ]
            if desks:
                place = min(desks, key=lambda p: math.hypot(p["x"] - s["x"], p["y"] - s["y"]))
                pending = s["pending"]
                text = (
                    f"Await settlement of {holding['name']}."
                    if pending and pending["id"] == holding["id"]
                    else f"Release {holding['name']} at a bank or safehouse to unlock {row['name']}."
                )
                return {
                    "id": row["id"],
                    "name": holding["name"],
                    "x": place["x"],
                    "y": place["y"],
                    "instance": place["id"],
                    "description": text,
                }
        return None

    def step(
        self,
        dt: float,
        x: float = 0.0,
        y: float = 0.0,
        sprint: bool = False,
        dodge: bool = False,
        attack: bool = False,
    ) -> None:
        """Advance simulation. Direction is a desired heading for arcade driving."""
        number(dt, "step seconds", 0)
        number(x, "horizontal input")
        number(y, "vertical input")
        if self.paused or self.state["ending"] or not dt:
            return
        # Divide large presentation frames at the same collision/interaction tolerance as fixed-step callers.
        steps = max(1, math.ceil(dt * 30 - 1e-9))
        for i in range(steps):
            if self.state["ending"]:
                break
            self._step(dt / steps, x, y, sprint, dodge and i == 0, attack)

    def _step(self, dt: float, x: float, y: float, sprint: bool, dodge: bool, attack: bool) -> None:
        s = self.state
        s["tick"] += 1
        district = self.district()
        self._clock(dt)
        if s["ending"]:
            return
        for key in ("dodgeCooldown", "attackCooldown", "dash"):
            s[key] = max(0.0, s[key] - dt)
        length = math.hypot(x, y)
        if length > 1:
            x, y, length = x / length, y / length, 1.0
        if self.spatial:
            self.spatial.step(s,dt,x,y,sprint,dodge)
        if not s["interior"]:
            car = self.current_vehicle()
            if car:
                self._drive(dt, x, y, length, car)
            else:
                self._walk(dt, x, y, length, sprint, dodge)
            self._action(dt, attack)
            if (escape := s["escapeRun"]) and math.hypot(s["x"] - escape["x"], s["y"] - escape["y"]) < escape[
                "radius"
            ]:
                self.finish_escape()
        if district != self.district():
            self.emit("district.entered", self.district(), previous=district)

    def _clock(self, seconds: float) -> None:
        s = self.state
        old_period = s["period"]
        old_ranks = int(s["investigation"] // 20), int(s["bounty"] // 20)
        s["clock"] += seconds
        s["day"] = (
            int(self.settings.get("openingHour", 8) / 24 + s["clock"] / self.settings.get("daySeconds", 1200))
            + 1
        )
        s["period"] = self.period()
        if s["period"] != old_period:
            self.emit("clock.period_changed", "clock", value=s["period"], day=s["day"])
        s["investigation"] = min(
            100.0, s["investigation"] + seconds * self.settings.get("investigationPerMinute", 0.72) / 60
        )
        s["bounty"] = min(100.0, s["bounty"] + seconds * self.settings.get("bountyPerMinute", 0.62) / 60)
        for index, key in enumerate(("investigation", "bounty")):
            rank = self.threat_level(key)
            if min(4, old_ranks[index]) + 1 != rank:
                self.emit("threat.changed", key, value=s[key], tier=rank)
        self._settle()
        if s["investigation"] >= 100:
            if s["deadline"] is None:
                s["deadline"] = s["clock"] + self.settings.get("apprehensionSeconds", 75)
                self.notice("Final investigation notice. Make your departure.")
            elif s["clock"] >= s["deadline"]:
                self.finish("apprehended")

    def threat_level(self, key: str) -> int:
        return 1 + min(4, int(self.state[key] // 20))

    def raise_threat(self, key: str, amount: float) -> None:
        before = self.threat_level(key)
        self.state[key] = max(0.0, min(100.0, self.state[key] + amount))
        after = self.threat_level(key)
        if after != before:
            self.emit("threat.changed", key, value=self.state[key], tier=after)

    def _settle(self) -> None:
        s = self.state
        pending = s["pending"]
        if pending and s["clock"] + 1e-8 >= pending["due"]:
            key = pending["id"]
            s["pending"] = None
            if key not in s["settled"]:
                s["settled"].append(key)
                s["cash"] += pending["amount"]
                self.notice(f"{self.tables['holdings'][key]['name']} settled. ${pending['amount']:,} available.")
                self.emit("holding.settled", key, amount=pending["amount"], cash=s["cash"])
                self.emit("cash.earned", key, amount=pending["amount"], cash=s["cash"])
                holding = self.tables["holdings"][key]
                self.raise_threat("investigation", holding.get("investigationCost", 1.8))
                self.raise_threat("bounty", holding.get("bountyCost", 2.1))

    def _can_move(self, x: float, y: float, mode: str) -> bool:
        if not self.campaign.district_at(x, y):
            return False
        wet = self.campaign.water_at(x, y)
        if (mode == "water") != wet:
            return False
        candidates = self.campaign.collision_cells.get((math.floor(x / 96), math.floor(y / 96)), ())
        if self.spatial and self.spatial.scene.collision2d:
            from .world2d import Vec2
            if any(not hit.sensor and hit.entity.name!="player" for hit in self.spatial.scene.collision2d.point(Vec2(x,y),layers=2)):
                return False
        return not any(contains(row, x, y, -min(2.0, row["width"] / 4, row["height"] / 4)) for row in candidates
                       if not (self.spatial and (row.get("physics") or row.get("scene_asset") or row.get("motion"))))

    def _move(self, dx: float, dy: float, mode: str) -> bool:
        s = self.state
        old = s["x"], s["y"]
        if self._can_move(old[0] + dx, old[1], mode):
            s["x"] += dx
        if self._can_move(s["x"], old[1] + dy, mode):
            s["y"] += dy
        return bool(abs(s["x"] - old[0] - dx) + abs(s["y"] - old[1] - dy) > 0.1)

    def _walk(self, dt: float, x: float, y: float, length: float, sprint: bool, dodge: bool) -> None:
        s = self.state
        if length > 0.02:
            s["facing"] = math.atan2(y, x)
        if dodge and s["stamina"] >= 18 and not s["dodgeCooldown"]:
            s["dash"], s["dodgeCooldown"] = 0.24, 0.7
            s["stamina"] -= 18
            self.emit("player.dodged", "player")
        moving_fast = bool(sprint and length > 0.05 and s["stamina"] >= 1)
        endurance = min(5.0, s.get("runningTime", 0.0) / 100)
        if moving_fast:
            s["runningTime"] = s.get("runningTime", 0.0) + dt
        s["stamina"] = max(
            0.0, min(100.0, s["stamina"] + dt * (-10 + endurance * 0.6 if moving_fast else 7 + endurance * 0.4))
        )
        if self.spatial and ("player" in self.spatial.controllers or "player" in self.spatial.dynamic):
            return
        speed = self.settings.get("walkSpeed", 77) * (1.65 if moving_fast else 1.0)
        if s["dash"]:
            x, y = math.cos(s["facing"]), math.sin(s["facing"])
            speed *= 2.7
        s["speed"] = speed * (1 if s["dash"] else length)
        if x or y:
            self._move(x * speed * dt, y * speed * dt, "land")

    def _drive(self, dt: float, x: float, y: float, length: float, car: Row) -> None:
        s = self.state
        parked = s["vehicles"][s["vehicle"]]
        target = car["speed"] * length if parked["durability"] > 0 else 0.0
        if length > 0.05:
            wanted = math.atan2(y, x)
            delta = (wanted - s["facing"] + math.pi) % (2 * math.pi) - math.pi
            practice = min(0.2, s.get("drivingDistance", 0.0) / 100000)
            turn = math.radians(car["handling"]) * (1 + practice) * dt
            s["facing"] += max(-turn, min(turn, delta))
        change = car["acceleration"] * dt * (1.6 if target < s["speed"] else 1)
        s["speed"] += max(-change, min(change, target - s["speed"]))
        dx, dy = math.cos(s["facing"]) * s["speed"] * dt, math.sin(s["facing"]) * s["speed"] * dt
        old = s["x"], s["y"]
        if (dx or dy) and self._move(dx, dy, "water" if car.get("water") else "land"):
            if s["speed"] > car["speed"] * 0.42:
                parked["durability"] = max(0.0, parked["durability"] - dt * s["speed"] * 0.12)
            s["speed"] *= 0.85
        moved = math.dist(old, (s["x"], s["y"]))
        s["drivingDistance"] = s.get("drivingDistance", 0.0) + moved
        mission = self.tables["missions"].get(s["activeMission"], {})
        if mission.get("objective") == ("boat" if car.get("water") else "drive"):
            s["missionTravel"] = s.get("missionTravel", 0.0) + moved
        parked.update(x=s["x"], y=s["y"], angle=s["facing"])
        s["stamina"] = min(100.0, s["stamina"] + dt * 5)

    def traffic(self) -> list[Row]:
        actors: list[Row] = []
        for route in self.campaign.routes:
            r = route.row
            if not self.open_at(r):
                continue
            if self.state["stage"] < r.get("minStage", 1) or self.state["investigation"] > r.get(
                "closeAtInvestigation", 101
            ):
                continue
            count = r.get("count", 1)
            for i in range(count):
                distance = self.state["clock"] * r.get("speed", 32) + route.lengths[-1] * (
                    i / max(count, 1) + r.get("phase", 0)
                )
                x, y, angle = route.at(distance)
                car = self.tables["vehicles"].get(r.get("vehicle", ""), {})
                actors.append(
                    {
                        "id": f"{r['id']}-{i}",
                        "kind": r["kind"],
                        "x": x,
                        "y": y,
                        "angle": angle,
                        "art": r.get("art", car.get("art", "")),
                        "vehicle": r.get("vehicle", ""),
                    }
                )
        return actors

    def enemies(self) -> list[Row]:
        encounter = self.state["encounter"]
        return encounter["foes"] if encounter else []

    def _action(self, dt: float, attack: bool) -> None:
        s = self.state
        mission = self.tables["missions"].get(s["activeMission"], {})
        if (
            mission.get("objective") == "fight"
            and not self._objective_ready(mission)
            and not (s["encounter"] or {}).get("mission")
        ):
            destination = self._scheduled_place(self.campaign.instances[mission["target"]])
            if (
                math.hypot(s["x"] - destination["x"], s["y"] - destination["y"])
                < self.settings.get("interactionRadius", 44) + 20
            ):
                if s["encounter"]:
                    self._end_encounter(False)
                self.start_encounter("boss" if mission.get("boss") else "combat", mission=True)
        if s["encounter"] is None and not s["escapeRun"] and s["clock"] >= s["nextEncounter"]:
            self.start_encounter()
        encounter = s["encounter"]
        if not encounter:
            return
        car = self.current_vehicle()
        if attack and not s["attackCooldown"] and s["stamina"] >= 5 and not car:
            s["attackCooldown"] = 0.36
            s["stamina"] -= 5
            near = [f for f in encounter["foes"] if math.hypot(s["x"] - f["x"], s["y"] - f["y"]) < 39]
            if near:
                foe = min(near, key=lambda f: math.hypot(s["x"] - f["x"], s["y"] - f["y"]))
                equipment = self.tables["items"].get(s["equipped"], {})
                foe["health"] -= 23 + min(6, s["wins"] // 3) + equipment.get("power", 0)
                if not foe.get("boss"):
                    foe["phase"], foe["timer"] = "recover", 0.42
                self.emit("player.struck", foe["id"], value=max(0, foe["health"]))
                if foe["health"] <= 0:
                    encounter["foes"].remove(foe)
        for foe in encounter["foes"]:
            dx, dy = s["x"] - foe["x"], s["y"] - foe["y"]
            dist = math.hypot(dx, dy)
            foe["angle"] = math.atan2(dy, dx)
            phase = foe["phase"]
            foe["timer"] -= dt
            if phase == "approach":
                if foe.get("boss") and dist < 100 and foe.get("combo", 0) % 2 == 0:
                    # The boss telegraphs a committed straight dash. A sidestep
                    # moves the player out of the lane once its direction locks.
                    foe.update(phase="windup", timer=0.85, chargeAngle=foe["angle"], charged=False)
                elif dist > 19:
                    step = min(dist - 14, dt * foe["speed"])
                    turn = foe.get("flank", 0.0) if dist > 38 else 0.0
                    angle = foe["angle"] + turn
                    nx, ny = foe["x"] + math.cos(angle) * step, foe["y"] + math.sin(angle) * step
                    if self._can_move(nx, foe["y"], "land"):
                        foe["x"] = nx
                    if self._can_move(foe["x"], ny, "land"):
                        foe["y"] = ny
                if dist < 30 and foe["phase"] == "approach":
                    foe.update(phase="windup", timer=foe["windup"])
            elif phase == "windup" and foe["timer"] <= 0:
                if foe.get("boss") and foe.get("combo", 0) % 2 == 0:
                    foe.update(phase="charge", timer=0.4)
                else:
                    if dist < 36 and not s["dash"]:
                        self._damage(foe["damage"], car)
                    foe.update(phase="recover", timer=1.15, combo=foe.get("combo", 0) + 1)
            elif phase == "charge":
                angle = foe["chargeAngle"]
                nx = foe["x"] + math.cos(angle) * 215 * dt
                ny = foe["y"] + math.sin(angle) * 215 * dt
                if self._can_move(nx, ny, "land"):
                    foe.update(x=nx, y=ny)
                else:
                    foe["timer"] = 0
                if dist < 24 and not s["dash"] and not foe["charged"]:
                    foe["charged"] = True
                    self._damage(foe["damage"] * 1.35, car)
                if foe["timer"] <= 0:
                    foe.update(phase="recover", timer=1.3, combo=foe.get("combo", 0) + 1)
            elif phase == "recover" and foe["timer"] <= 0:
                foe["phase"] = "approach"
            if s["ending"]:
                return
        target = encounter.get("target")
        at_target = bool(
            target
            and math.hypot(
                s["x"] - self.campaign.instances[target]["x"], s["y"] - self.campaign.instances[target]["y"]
            )
            < self.settings.get("interactionRadius", 44)
        )
        survived = encounter["kind"] == "pursuit" and not target and s["clock"] >= encounter["due"]
        if not encounter["foes"] or (encounter["kind"] == "pursuit" and at_target) or survived:
            self._end_encounter(True)
        elif s["clock"] >= encounter["due"] and not encounter["mission"]:
            self._end_encounter(False)

    def _damage(self, amount: float, car: Row | None) -> None:
        s = self.state
        if car:
            v = s["vehicles"][s["vehicle"]]
            if v["durability"] > 0:
                v["durability"] = max(0.0, v["durability"] - amount)
                if not v["durability"]:
                    self.notice("Vehicle disabled. Leave it or arrange a repair.")
                return
        s["health"] = max(0.0, s["health"] - amount)
        self.emit("player.damaged", "player", health=s["health"], amount=amount)
        if s["health"] <= 0:
            self.finish("eliminated")

    def start_encounter(self, kind: str = "", *, mission: bool = False) -> None:
        s = self.state
        if s["encounter"]:
            return
        rows = [
            r
            for r in self.tables["encounters"].values()
            if (not kind or r["kind"] == kind)
            and r.get("minStage", r.get("stage", 1)) <= s["stage"]
            and r.get("minBounty", 0) <= s["bounty"]
            and (not r.get("districts") or self.district() in r["districts"])
        ]
        if not rows:
            if mission:
                rows = [{"id": "street-encounter", "kind": kind or "combat", "name": "Street encounter"}]
            else:
                s["nextEncounter"] = s["clock"] + self.settings.get("encounterInterval", 100)
                return
        serial = s["encounterCount"]
        r = rows[serial % len(rows)]
        s["encounterCount"] += 1
        self.raise_threat("bounty", r.get("bountyCost", 0.3))
        boss = r["kind"] == "boss"
        count = int(r.get("count", 1 + int(s["bounty"] // 40)))
        foes = []
        for i in range(max(1, min(12, count))):
            angle = (serial * 2.39996 + i * 2 * math.pi / max(1, count)) % (2 * math.pi)
            fx, fy = s["x"], s["y"]
            for offset in range(8):
                a = angle + offset * math.pi / 4
                nx, ny = s["x"] + 70 * math.cos(a), s["y"] + 70 * math.sin(a)
                if self._can_move(nx, ny, "land"):
                    fx, fy = nx, ny
                    break
            foes.append(
                {
                    "id": f"foe-{serial}-{i}",
                    "x": fx,
                    "y": fy,
                    "angle": angle,
                    "phase": "approach",
                    "timer": 0.0,
                    "health": r.get("health", 110 if boss else 38),
                    "speed": r.get("speed", 71 if boss else 53),
                    "windup": r.get("windup", 0.52 if boss else 0.75),
                    "damage": r.get("damage", 14 if boss else 8),
                    "boss": boss and i == 0,
                    "flank": (0.42 if i % 2 else -0.42) if i else 0.0,
                    "art": r.get("art", ""),
                }
            )
        s["encounter"] = {
            "id": r["id"],
            "name": r.get("name", r["id"]),
            "kind": r["kind"],
            "started": s["clock"],
            "due": s["clock"] + r.get("duration", 33),
            "target": r.get("target", ""),
            "mission": mission,
            "foes": foes,
        }
        self.notice(s["encounter"]["name"])
        self.emit("encounter.started", r["id"], kind=r["kind"])

    def _end_encounter(self, victory: bool) -> None:
        s = self.state
        encounter = s["encounter"]
        s["encounter"] = None
        s["nextEncounter"] = s["clock"] + self.settings.get("encounterInterval", 100) * (
            1.15 - 0.1 * self.threat_level("bounty")
        )
        if victory:
            s["wins"] += 1
            if encounter["mission"]:
                s["missionCleared"] = True
        elif encounter.get("target"):
            self.raise_threat("investigation", 2.0)
        self.notice(
            "Encounter cleared."
            if victory
            else (
                "Checkpoint missed. Investigation increased."
                if encounter.get("target")
                else "The street quiets down."
            )
        )
        self.emit("encounter.completed", encounter["id"], kind=encounter["kind"], won=victory)

    def finish(self, ending: str) -> None:
        s = self.state
        if s["ending"]:
            return
        trigger = "escape" if ending in {"desperate", "comfortable", "millionaire", "complete"} else ending
        wealth = s["cash"] + s["fund"]
        alternatives = (
            row
            for row in self.tables["endings"].values()
            if row.get("trigger") == trigger
            and row.get("minWealth", 0) <= wealth <= row.get("maxWealth", math.inf)
            and row.get("minStage", 1) <= s["stage"]
            and row.get("minSettled", 0) <= len(s["settled"])
            and (not row.get("requiresChoice") or row["requiresChoice"] in s["choices"])
        )
        selected = max(
            alternatives, key=lambda row: (row.get("priority", 0), row.get("minWealth", 0)), default=None
        )
        if selected:
            ending = selected["id"]
        row = self.tables["endings"].get(ending, {})
        s["ending"] = ending
        s["escapeRun"] = None
        s["endingWealth"] = s["cash"] + s["fund"]
        texts = [str(row.get("text", row.get("name", ending)))]
        for variant in row.get("variations", []):
            if self.relationship(variant.get("contact", "")) >= variant.get("minimum", 0) and (
                not variant.get("flag") or variant["flag"] in s["choices"]
            ):
                texts.append(variant["text"])
        s["epilogue"] = " ".join(texts)
        s["message"] = s["epilogue"]
        self.emit("ending.reached", ending, value=s["endingWealth"], stage=s["stage"])
        record = {"id": ending, "wealth": s["endingWealth"], "day": s["day"], "stage": s["stage"]}
        s["history"].append(record)
        if self.slots:
            try:
                history = self.slots.load("endings")
            except FileNotFoundError:
                history = []
            if not isinstance(history, list):
                raise ValueError("Invalid ending history")
            history.append(record)
            self.slots.save("endings", history)

    def save(self) -> bool:
        if not self.slots:
            return False
        if self.state["ending"]:
            raise ValueError("An ended run cannot replace a safehouse save.")
        safehouse = next(
            (p for p in self.nearby() if p["id"] in self.state["properties"] and self.open_at(p)), None
        )
        if self.state["encounter"] or (not safehouse and not self.settings.get("saveAnywhere")):
            raise ValueError("Reach an owned safehouse after the encounter to save.")
        if self.spatial:self.spatial.capture(self.state)
        self.emit("safehouse.saved", safehouse["id"] if safehouse else "player")
        self.slots.save("safehouse", deepcopy(self.state))
        return True

    def load(self) -> bool:
        if not self.slots:
            return False
        try:
            restored = self.slots.load("safehouse")
        except FileNotFoundError:
            return False
        if not isinstance(restored, dict):
            raise ValueError("Invalid adventure save")
        value = cast(Row, restored)
        for field in (
            "version",
            "clock",
            "x",
            "y",
            "cash",
            "fund",
            "vehicles",
            "inventory",
            "relationships",
            "stage",
            "health",
            "stamina",
            "tick",
            "pending",
            "settled",
            "activeMission",
            "completed",
            "ending",
        ):
            if field not in value:
                raise ValueError(f"Adventure save is missing {field}")
        for key in ("cash", "fund", "clock", "health", "stamina", "tick"):
            number(value[key], key, 0)
        if not self.campaign.district_at(value["x"], value["y"]):
            raise ValueError("Saved district is unavailable")
        if any(key not in self.tables["holdings"] for key in value["settled"]):
            raise ValueError("Saved holding is unavailable")
        pending = value["pending"]
        if pending and (pending["id"] not in self.tables["holdings"] or pending["id"] in value["settled"]):
            raise ValueError("Saved pending holding is unavailable")
        if value["activeMission"] and value["activeMission"] not in self.tables["missions"]:
            raise ValueError("Saved mission is unavailable")
        positions=value.get("actorPositions",{})
        if not isinstance(positions,dict):raise ValueError("Saved actor positions must be keyed by instance")
        for key,row in positions.items():
            if key not in self.campaign.instances or not isinstance(row,dict):raise ValueError("Saved actor is unavailable")
            for axis in ("x","y"):number(row.get(axis),"actor "+axis)
            if "velocity" in row:
                for axis in ("x","y"):number(row["velocity"].get(axis),"actor velocity "+axis)
        self.state = value
        self.starting_camera = None
        if self.spatial:self.spatial.sync(value,restore=True)
        self.events.clear()
        self.paused = False
        self.emit("safehouse.loaded", self.state["interior"] or "safehouse")
        return True
