"""An authored opening shot, centered in world space at any window aspect ratio."""

from collections.abc import Mapping
from dataclasses import dataclass
from math import isfinite
from typing import Self

from .world2d import Camera2D, Vec2


@dataclass(frozen=True, slots=True)
class StartingCamera:
    x: float
    y: float
    height: float

    @classmethod
    def read(cls, settings: Mapping[str, object], scope: str) -> Self | None:
        if "startingCamera" not in settings:
            return None
        value = settings["startingCamera"]
        if not isinstance(value, dict):
            raise ValueError(f"{scope}.startingCamera must be an object")
        for field in ("x", "y", "height"):
            n = value.get(field)
            if isinstance(n, bool) or not isinstance(n, (float, int)) or not isfinite(n):
                raise ValueError(f"{scope}.startingCamera.{field} must be a finite number")
        if value["height"] <= 0:
            raise ValueError(f"{scope}.startingCamera.height must be positive")
        return cls(value["x"], value["y"], value["height"])

    def apply(self, camera: Camera2D, window_size: tuple[int, int]) -> tuple[float, float]:
        window_w, window_h = window_size
        width = self.height * window_w / window_h
        camera.zoom = window_h / self.height
        camera.position = Vec2(self.x - width / 2, self.y - self.height / 2)
        return width, self.height
