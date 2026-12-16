"""Authored framing, lighting, and weather for a side-view room."""

from collections.abc import Collection, Mapping
from dataclasses import dataclass, replace
from math import atan, cos, degrees, exp, isfinite, radians, sin, tau
from random import Random
from typing import Any

from .assets import TextureData
from .geometry import Color
from .scene import Scene
from .starting_camera import StartingCamera
from .ui import FilledRect, ScreenLayout
from .world2d import MAX_LIGHTS_2D, Lighting2D, PointLight2D, Sprite, Transform2D, Vec2


type Record = Mapping[str, Any]

_WEATHER_RANGES = {"density": (0., 1.), "speed": (1., 5000.), "slant": (-4., 4.),
                   "opacity": (0., 1.), "wind": (-4., 4.)}
_WEATHER_DEFAULTS = {"density": 0., "speed": 720., "slant": -.16, "opacity": .55, "wind": 0.}
_RAIN_LAYERS = ((0, 128, .78, .55), (200, 96, 1.18, 1.))
_RAIN_TEXTURE = TextureData(width=1, height=8, rgba=bytes(
    channel for alpha in (20, 46, 76, 117, 177, 224, 255, 185) for channel in (174, 207, 236, alpha)))


def _object(value: object, scope: str) -> Record:
    if not isinstance(value, dict):
        raise ValueError(f"{scope} must be an object")
    return value


def _rows(value: object, scope: str) -> list[Record]:
    if not isinstance(value, list):
        raise ValueError(f"{scope} must be a list")
    return [_object(row, f"{scope}[{index}]") for index, row in enumerate(value)]


def _number(value: object, scope: str, minimum: float = -float("inf"), maximum: float = float("inf")) -> float:
    if (isinstance(value, bool) or not isinstance(value, (int, float)) or not isfinite(value)
            or not minimum <= value <= maximum):
        raise ValueError(f"{scope} must be a finite number in [{minimum:g}, {maximum:g}]")
    return float(value)


def _color(value: object, scope: str) -> Color:
    if not isinstance(value, list) or len(value) != 3:
        raise ValueError(f"{scope} must have three color channels")
    return Color(*(_number(part, scope, 0, 1) for part in value))


def _identifier(value: object, scope: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{scope} needs an id")
    return value


def _bounds(row: Record, room: Vec2) -> tuple[float, float, float, float]:
    x, y = row.get("x", 0.), row.get("y", 0.)
    return x, y, row.get("width", room.x - x), row.get("height", room.y - y)


def _clamp_camera(position: Vec2, visible: Vec2, bounds: tuple[float, float, float, float]) -> Vec2:
    x, y, width, height = bounds
    return Vec2(x + (width - visible.x) / 2 if visible.x > width else max(x, min(x + width - visible.x, position.x)),
                y + (height - visible.y) / 2 if visible.y > height else max(y, min(y + height - visible.y, position.y)))


def _inside_room(row: Record, scope: str, room: Vec2) -> None:
    x, y, width, height = _bounds(row, room)
    if x < 0 or y < 0 or width <= 0 or height <= 0 or x + width > room.x or y + height > room.y:
        raise ValueError(f"{scope} bounds must fit inside the room ({room.x:g} × {room.y:g})")


def _frame(row: Record, scope: str, room: Vec2 | None) -> None:
    if row.get("mode", "follow") not in ("fixed", "follow"):
        raise ValueError(f"{scope}.mode must be fixed or follow")
    for name in ("x", "y"):
        _number(row.get(name, 0.), f"{scope}.{name}")
    for name in ("width", "height", "viewHeight", "zoom"):
        if name in row:
            _number(row[name], f"{scope}.{name}", 1. if name == "zoom" else .001)
    if room is not None:
        _inside_room(row, scope, room)


def validate_view(settings: Record, scope: str, entities: Collection[str] | None = None,
                  room_size: Vec2 | None = None) -> None:
    """Validate optional view settings with room-qualified diagnostics."""
    StartingCamera.read(settings, scope)
    camera = _object(settings.get("camera", {}), f"{scope}.camera")
    _frame(camera, f"{scope}.camera", room_size)
    seen: set[str] = set()
    for shot in _rows(camera.get("shots", []), f"{scope}.camera.shots"):
        name = _identifier(shot.get("id"), f"{scope}.camera.shot")
        target = f"{scope}.camera.{name}"
        if name in seen:
            raise ValueError(f"{target} has a duplicate id")
        seen.add(name)
        for key in ("x", "y", "width", "height"):
            _number(shot.get(key), f"{target}.{key}", .001 if key in ("width", "height") else -float("inf"))
        if room_size is not None:
            _inside_room(shot, target, room_size)
        _number(shot.get("priority", 0), f"{target}.priority")
        _number(shot.get("duration", 0), f"{target}.duration", 0, 60)
        _frame(_object(shot.get("camera"), f"{target}.camera"), f"{target}.camera", room_size)

    lighting = _object(settings.get("lighting", {}), f"{scope}.lighting")
    ambient = _object(lighting.get("ambient", {}), f"{scope}.lighting.ambient")
    _color(ambient.get("color", [1., 1., 1.]), f"{scope}.lighting.ambient.color")
    _number(ambient.get("intensity", 1.), f"{scope}.lighting.ambient.intensity", 0, 1)
    lights = _rows(lighting.get("lights", []), f"{scope}.lighting.lights")
    if len(lights) > MAX_LIGHTS_2D:
        raise ValueError(f"{scope}.lighting supports at most {MAX_LIGHTS_2D} lights")
    seen.clear()
    for light in lights:
        name = _identifier(light.get("id"), f"{scope}.light")
        target = f"{scope}.light.{name}"
        if name in seen:
            raise ValueError(f"{target} has a duplicate id")
        seen.add(name)
        _number(light.get("x"), f"{target}.x")
        _number(light.get("y"), f"{target}.y")
        _number(light.get("radius"), f"{target}.radius", .001)
        _color(light.get("color", [1., 1., 1.]), f"{target}.color")
        _number(light.get("intensity", 1.), f"{target}.intensity", 0, 1)
        if not isinstance(light.get("enabled", True), bool):
            raise ValueError(f"{target}.enabled must be true or false")

    weather = _object(settings.get("weather", {}), f"{scope}.weather")
    for key, limits in _WEATHER_RANGES.items():
        if key in weather:
            _number(weather[key], f"{scope}.weather.{key}", *limits)

    seen.clear()
    for prop in _rows(settings.get("scenery", []), f"{scope}.scenery"):
        name = _identifier(prop.get("entity"), f"{scope}.scenery.entity")
        target = f"{scope}.scenery.{name}"
        if name in seen or (entities is not None and name not in entities):
            raise ValueError(f"{target} must target a distinct scene sprite")
        seen.add(name)
        for key in ("parallaxX", "parallaxY", "pivotX", "pivotY"):
            _number(prop.get(key, 0.), f"{target}.{key}")
        _number(prop.get("sway", 0.), f"{target}.sway", 0, 90)
        _number(prop.get("swaySpeed", .6), f"{target}.swaySpeed", 0, 20)


def validate_view_action(step: Record, settings: Record, scope: str) -> None:
    kind = step.get("kind", step.get("type"))
    target = step.get("target")
    _number(step.get("seconds", 0), f"{scope}.seconds", 0, 60)
    if kind == "camera":
        if target not in (None, "") and not any(target == shot["id"] for shot in settings.get("camera", {}).get("shots", [])):
            raise ValueError(f"{scope} references unknown camera shot {target!r}")
        return
    ranges = (0., 1.)
    if kind == "light":
        if not any(target == light["id"] for light in settings.get("lighting", {}).get("lights", [])):
            raise ValueError(f"{scope} references unknown light {target!r}")
    elif kind == "weather":
        if not isinstance(target, str) or target not in _WEATHER_RANGES:
            raise ValueError(f"{scope} references unknown weather property {target!r}")
        ranges = _WEATHER_RANGES[target]
    elif kind == "gust":
        ranges = (-4., 4.)
    elif kind == "shake":
        if not any(target == prop["entity"] for prop in settings.get("scenery", [])):
            raise ValueError(f"{scope} references unknown scenery {target!r}")
        ranges = (0., 90.)
    elif kind != "fade":
        raise ValueError(f"{scope} has unknown view action {kind!r}")
    _number(step.get("value"), f"{scope}.value", *ranges)


@dataclass(slots=True)
class _Tween:
    start: float
    end: float
    seconds: float
    elapsed: float = 0.

    def advance(self, seconds: float) -> float:
        self.elapsed = min(self.seconds, self.elapsed + seconds)
        fraction = self.elapsed / self.seconds
        return self.start + (self.end - self.start) * fraction


@dataclass(slots=True)
class _Rain:
    sprite: Sprite
    origin: Vec2
    pace: float
    alpha: float
    travel: Vec2 = Vec2()


@dataclass(slots=True)
class _Prop:
    sprite: Sprite
    parallax: Vec2
    pivot: Vec2
    sway: float
    speed: float
    phase: float


class StoryView:
    """Render one side-view room while recording durable lighting and weather changes."""

    def __init__(self, scene: Scene, settings: Record, player: Transform2D, room_size: Vec2,
                 state: dict[str, Any], *, camera_view_height: float = 360., camera_follow: float = 9.,
                 camera_follow_enabled: bool = True, camera_bounds_enabled: bool = True,
                 at_spawn: bool = False) -> None:
        self.scene, self.settings, self.player, self.room_size = scene, settings, player, room_size
        self.camera_view_height = camera_view_height
        self.camera_follow = camera_follow
        self.camera_follow_enabled = camera_follow_enabled
        self.camera_bounds_enabled = camera_bounds_enabled
        self.starting_camera = StartingCamera.read(settings, "room") if at_spawn else None
        self.follow_points: tuple[Vec2, ...] = ()
        self.camera: Record = settings.get("camera", {})
        self.shots: dict[str, Record] = {shot["id"]: shot for shot in self.camera.get("shots", [])}
        self._active_shot = ""
        self._locked_shot: str | None = None
        self._shot_duration: float | None = None
        self._transition: tuple[Vec2, float, _Tween] | None = None
        self._first = True
        lighting = settings.get("lighting", {})
        ambient = lighting.get("ambient", {})
        self.ambient = Color(*(channel * float(ambient.get("intensity", 1.))
                               for channel in _color(ambient.get("color", [1., 1., 1.]), "ambient")))
        self.lights: dict[str, Record] = {light["id"]: light for light in lighting.get("lights", [])}
        self._light_specs = {
            name: PointLight2D(Vec2(light["x"], light["y"]), light["radius"],
                               _color(light.get("color", [1., 1., 1.]), "light"))
            for name, light in self.lights.items()
        }
        self._light_values: tuple[float, ...] | None = None
        self.light_state: dict[str, float] = state.setdefault("lights", {})
        self.weather_state: dict[str, float] = state.setdefault("weather", {})
        self.values: dict[tuple[str, str], float] = {
            ("light", name): self.light_state.get(name, light.get("intensity", 1.) if light.get("enabled", True) else 0.)
            for name, light in self.lights.items()
        }
        self.values.update({("weather", key): self.weather_state.get(key, settings.get("weather", {}).get(key, default))
                            for key, default in _WEATHER_DEFAULTS.items()})
        self.values[("fade", "")] = 0.
        self._tweens: dict[tuple[str, str], _Tween] = {}
        self._fade = ScreenLayout(tint=Color(0, 0, 0), opacity=0., visible=False)
        self.scene.add(FilledRect(layout=self._fade))
        self._gust: _Tween | None = None
        self._gust_value = 0.
        self._shakes: dict[str, _Tween] = {}
        self._elapsed = 0.
        self._rain: list[list[_Rain]] = []
        self._props: dict[str, _Prop] = {}
        for index, binding in enumerate(settings.get("scenery", [])):
            name = binding["entity"]
            sprite = scene.get(scene.entity(name))
            if not isinstance(sprite, Sprite):
                raise ValueError(f"Scenery {name!r} must target a scene sprite")
            self._props[name] = _Prop(sprite, Vec2(binding.get("parallaxX", 0.), binding.get("parallaxY", 0.)),
                                       Vec2(binding.get("pivotX", 0.), binding.get("pivotY", 0.)),
                                       binding.get("sway", 0.), binding.get("swaySpeed", .6), index * 2.3)
        self.update(0., snap=True)

    def _target(self, frame: Record, *, room_default: bool) -> tuple[Vec2, float]:
        window_w, window_h = self.scene.viewport.window_size
        bounds = _bounds(frame, self.room_size)
        x, y, width, height = bounds
        fixed = frame.get("mode", "follow") == "fixed"
        bounded = fixed or not room_default or self.camera_bounds_enabled
        view_height = height if fixed else frame.get("viewHeight", self.camera_view_height if room_default else 360.)
        zoom = max(window_w / width, window_h / min(height, view_height)) if bounded else window_h / view_height
        zoom *= frame.get("zoom", 1.)
        points = self.follow_points
        if not fixed and points:
            low = Vec2(min(p.x for p in points), min(p.y for p in points))
            high = Vec2(max(p.x for p in points), max(p.y for p in points))
            zoom = min(zoom, window_w / (high.x - low.x + 124.), window_h / (high.y - low.y + 128.))
        visible_w, visible_h = window_w / zoom, window_h / zoom
        if fixed:
            return Vec2(x + (width - visible_w) / 2, y + (height - visible_h) / 2), zoom
        target = self.player.transform_point(Vec2()) - Vec2(visible_w / 2, visible_h * .64)
        return (_clamp_camera(target, Vec2(visible_w, visible_h), bounds) if bounded else target), zoom

    def _shot(self) -> str:
        if self._locked_shot is not None:
            return self._locked_shot
        point = self.player.transform_point(Vec2())
        matches = (row for row in self.shots.values() if row["x"] <= point.x < row["x"] + row["width"]
                   and row["y"] <= point.y < row["y"] + row["height"])
        return str(max(matches, key=lambda row: row.get("priority", 0), default={}).get("id", ""))

    def _update_camera(self, seconds: float, snap: bool) -> None:
        camera = self.scene.camera2d
        if self.starting_camera:
            self.starting_camera.apply(camera, self.scene.viewport.window_size)
            return
        identity = self._shot()
        shot = self.shots.get(identity)
        frame = shot["camera"] if shot is not None else self.camera
        room_default = shot is None
        position, zoom = self._target(frame, room_default=room_default)
        changed = identity != self._active_shot or self._shot_duration is not None
        if changed:
            settings = shot or self.shots.get(self._active_shot, {})
            seconds_to_shot = self._shot_duration if self._shot_duration is not None else settings.get("duration", 0.)
            self._active_shot = identity
            self._shot_duration = None
            if seconds_to_shot > 0 and not snap:
                self._transition = camera.position, camera.zoom, _Tween(0., 1., seconds_to_shot)
            else:
                snap = True
        if snap:
            self._transition = None
            camera.position, camera.zoom = position, zoom
        elif self._transition is not None:
            origin, initial_zoom, easing = self._transition
            ratio = easing.advance(seconds)
            blend = ratio * ratio * (3 - 2 * ratio)
            camera.position = origin + (position - origin) * blend
            camera.zoom = initial_zoom + (zoom - initial_zoom) * blend
            if ratio == 1.:
                self._transition = None
        elif frame.get("mode", "follow") == "fixed":
            camera.position, camera.zoom = position, zoom
        elif room_default and not self.camera_follow_enabled:
            if zoom != camera.zoom and self.camera_bounds_enabled:
                window_w, window_h = self.scene.viewport.window_size
                camera.position = _clamp_camera(camera.position, Vec2(window_w / zoom, window_h / zoom),
                                                _bounds(frame, self.room_size))
            camera.zoom = zoom
        elif zoom != camera.zoom:
            camera.position, camera.zoom = position, zoom
        else:
            response = self.camera_follow if room_default else 9.
            blend = 1. - exp(-response * seconds)
            camera.position = camera.position + (position - camera.position) * blend
            camera.zoom = zoom

    def _update_lighting(self) -> None:
        levels = tuple(self.values["light", name] for name in self._light_specs)
        if self._light_values != levels:
            lights = tuple(replace(light, intensity=intensity)
                           for light, intensity in zip(self._light_specs.values(), levels, strict=True))
            self.scene.lighting2d = Lighting2D(self.ambient, lights)
            self._light_values = levels

    def _rain_pool(self) -> list[list[_Rain]]:
        random = Random(173)
        layers: list[list[_Rain]] = []
        for depth, count, speed, alpha in _RAIN_LAYERS:
            layer = []
            for _ in range(count):
                size = random.uniform(12., 28.) * speed
                sprite = Sprite(_RAIN_TEXTURE, size=Vec2(max(1.3, speed * 2.), size), layer=depth,
                                sampling="linear", visible=False)
                self.scene.add(sprite)
                layer.append(_Rain(sprite, Vec2(random.random(), random.random()),
                                   speed * random.uniform(.88, 1.12), alpha * random.uniform(.5, 1.)))
            layers.append(layer)
        return layers

    def _update_weather(self, seconds: float) -> None:
        density = self.values["weather", "density"]
        if density and not self._rain:
            self._rain = self._rain_pool()
        wind = self.values["weather", "wind"] + self._gust_value
        slant = self.values["weather", "slant"] + wind
        speed = self.values["weather", "speed"]
        opacity = self.values["weather", "opacity"]
        camera = self.scene.camera2d
        view_w, view_h = self.scene.viewport.window_size
        width, height = view_w / camera.zoom + 64., view_h / camera.zoom + 64.
        for layer in self._rain:
            for index, rain in enumerate(layer):
                rain.sprite.visible = index < round(density * len(layer))
                if rain.sprite.visible:
                    fall = speed * rain.pace * seconds
                    rain.travel += Vec2(fall * slant, fall)
                    rain.sprite.opacity = opacity * rain.alpha
                    rain.sprite.transform.rotation_degrees = -degrees(atan(slant))
                    x = (rain.origin.x * width + rain.travel.x - camera.position.x) % width
                    y = (rain.origin.y * height + rain.travel.y - camera.position.y) % height
                    rain.sprite.transform.position = camera.position + Vec2(x - 32., y - 32.)
        for name, prop in self._props.items():
            shake = self._shakes.get(name)
            amplitude = shake.advance(seconds) if shake is not None else 0.
            if shake is not None and not amplitude:
                del self._shakes[name]
            pivot = prop.sprite.transform.transform_point(prop.pivot)
            angle = radians(prop.sway * max(-1., min(1., wind)) *
                            (.42 + .58 * sin(self._elapsed * tau * prop.speed + prop.phase)) +
                            amplitude * sin(self._elapsed * tau * 11.))
            co, si = cos(angle), sin(angle)
            px = camera.position.x * prop.parallax.x
            py = camera.position.y * prop.parallax.y
            prop.sprite._presentation = (co, si, -si, co, px + pivot.x - co * pivot.x + si * pivot.y,
                                         py + pivot.y - si * pivot.x - co * pivot.y)

    def update(self, seconds: float, snap: bool = False) -> None:
        self._elapsed += seconds
        for key, tween in tuple(self._tweens.items()):
            self.values[key] = tween.advance(seconds)
            if tween.elapsed == tween.seconds:
                del self._tweens[key]
        if self._gust is not None:
            self._gust_value = self._gust.advance(seconds)
            if self._gust.elapsed == self._gust.seconds:
                self._gust = None
        self._update_camera(seconds, snap or self._first)
        self._first = False
        self._update_lighting()
        self._update_weather(seconds)
        self._fade.width, self._fade.height = self.scene.viewport.drawable_size or self.scene.viewport.window_size
        self._fade.opacity = self.values["fade", ""]
        self._fade.visible = self._fade.opacity > 0.

    def end_starting_view(self) -> None:
        if self.starting_camera:
            self.starting_camera = None
            self._first = True

    def release_camera(self, seconds: float = 0.) -> None:
        if self._locked_shot is not None:
            self._locked_shot = None
            self._shot_duration = seconds

    def action(self, step: Record) -> None:
        kind = step.get("kind", step.get("type"))
        target = step.get("target") or ""
        seconds = float(step.get("seconds", .5 if kind in ("gust", "shake") else 0.))
        if kind == "camera":
            if step.get("release"):
                self.release_camera(seconds)
            else:
                self.end_starting_view()
                self._locked_shot, self._shot_duration = target, seconds
            return
        value = float(step["value"])
        if kind == "gust":
            self._gust_value = value
            self._gust = _Tween(value, 0., max(.001, seconds))
            return
        if kind == "shake":
            self._shakes[target] = _Tween(value, 0., max(.001, seconds))
            return
        key = str(kind), target if kind != "fade" else ""
        if seconds > 0:
            self._tweens[key] = _Tween(self.values[key], value, seconds)
        else:
            self._tweens.pop(key, None)
            self.values[key] = value
        if kind == "light":
            self.light_state[target] = value
        elif kind == "weather":
            self.weather_state[target] = value
