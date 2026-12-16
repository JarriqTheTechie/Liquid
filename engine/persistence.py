"""Versioned project progress and portable controller and mixer preferences."""

from collections.abc import Callable, Mapping
from enum import Enum
from pathlib import Path
import re
from typing import Protocol

from ._storage import JSONValue as JSONValue, boolean, items, mapping, number, read_json, version, write_json
from .input import ActionMap, AxisBinding, Button, GamepadButton, Key, MouseButton, StickSource, _buttons


def game_save_directory(base: Path, identity: str) -> Path:
    """Use the existing checkpoint directory across the Liquid rename."""
    current = base / "Liquid Games" / "saves" / identity
    legacy = base / "Liquidation Games" / "saves" / identity
    return legacy if legacy.is_dir() and not current.exists() else current


def _button_name(button: Button) -> str:
    return f"{type(button).__name__}.{button.name}"


def _button(value: JSONValue) -> Button:
    if isinstance(value, str):
        device, _, name = value.partition(".")
        for kind in (Key, MouseButton, GamepadButton):
            if device == kind.__name__ and name in kind.__members__:
                return kind[name]
    raise ValueError(f"Unknown input button {value!r}")


def _binding(value: JSONValue) -> tuple[Button, ...]:
    return tuple(_button(item) for item in items(value))


class SaveSlots:
    """The project migrates one version at a time. Loading never rewrites a save."""

    def __init__(self, directory: str | Path, *, schema_version: int,
                 migrate: Callable[[int, JSONValue], JSONValue] | None = None) -> None:
        if type(schema_version) is not int or schema_version < 1:
            raise ValueError("Expected a positive integer schema version")
        self.directory = Path(directory)
        self.schema_version = schema_version
        self.migrate = migrate

    def _path(self, slot: str) -> Path:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", slot):
            raise ValueError("Slot names use 1 to 100 letters, digits, underscores or hyphens")
        return self.directory / f"slot-{slot}.json"

    def save(self, slot: str, progress: JSONValue) -> None:
        write_json(self._path(slot), {"version": self.schema_version, "progress": progress})

    def clear(self, slot: str) -> None:
        """Start a new run by removing just this named slot."""
        self._path(slot).unlink(missing_ok=True)

    def load(self, slot: str) -> JSONValue:
        document = read_json(self._path(slot))
        saved = version(document)
        progress = document["progress"]
        if saved > self.schema_version:
            raise ValueError(f"Save version {saved} is newer than {self.schema_version}")
        for old in range(saved, self.schema_version):
            if self.migrate is None:
                raise ValueError(f"Missing save migration from version {old}")
            progress = self.migrate(old, progress)
        return progress


class BusPreferences(Protocol):
    @property
    def volume(self) -> float: ...
    @volume.setter
    def volume(self, value: float) -> None: ...
    @property
    def muted(self) -> bool: ...
    @muted.setter
    def muted(self, value: bool) -> None: ...


class PlayerSettings:
    """Store bindings by project action name and preferences by project mixer bus name."""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)

    def save[A: Enum](self, actions: ActionMap[A], buses: Mapping[str, BusPreferences]) -> None:
        buttons = {action.name: [_button_name(key) for key in keys] for action, keys in actions.bindings.items()}
        axes: dict[str, object] = {}
        for action, axis in actions.axes.items():
            directions = {name: [_button_name(key) for key in _buttons(binding)] for name, binding in
                          (("left", axis.left), ("right", axis.right), ("down", axis.down), ("up", axis.up))}
            axes[action.name] = {**directions, "stick": axis.stick.value if axis.stick else None}
        audio = {name: {"volume": bus.volume, "muted": bus.muted} for name, bus in buses.items()}
        write_json(self.path, {"version": 1, "bindings": buttons, "axes": axes, "audio": audio})

    def restore[A: Enum](self, actions: ActionMap[A], buses: Mapping[str, BusPreferences]) -> bool:
        """Use current defaults for new actions and buses. A missing file is a first launch."""
        try:
            document = read_json(self.path)
        except FileNotFoundError:
            return False
        if version(document) != 1:
            raise ValueError("Unsupported settings version")
        bindings = mapping(document["bindings"])
        buttons = {a: _binding(bindings[a.name]) for a in actions.bindings if a.name in bindings}
        axes: dict[A, AxisBinding] = {}
        stored_axes = mapping(document["axes"])
        for action in actions.axes:
            if action.name in stored_axes:
                axis = mapping(stored_axes[action.name])
                stick = axis["stick"]
                if stick is not None and not isinstance(stick, str):
                    raise ValueError("Expected a stick name")
                axes[action] = AxisBinding(left=_binding(axis["left"]), right=_binding(axis["right"]),
                                           down=_binding(axis["down"]), up=_binding(axis["up"]),
                                           stick=StickSource(stick) if stick is not None else None)
        audio = mapping(document["audio"])
        levels: list[tuple[BusPreferences, float, bool]] = []
        for name, bus in buses.items():
            if name in audio:
                preferences = mapping(audio[name])
                volume = number(preferences["volume"])
                if not 0 <= volume <= 1:
                    raise ValueError(f"Volume for {name!r} must be between zero and one")
                levels.append((bus, volume, boolean(preferences["muted"])))
        for action, keys in buttons.items():
            actions.rebind(action, keys)
        for action, binding in axes.items():
            actions.rebind_axis(action, binding)
        for bus, volume, muted in levels:
            bus.volume = volume
            bus.muted = muted
        return True

