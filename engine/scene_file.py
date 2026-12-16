"""Versioned JSON scenes. Asset roots are relative to the file, model paths to that root."""

from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
import json
from math import isfinite
from os.path import relpath
from pathlib import Path
from tempfile import NamedTemporaryFile

from .assets import AssetDirectory
from .animation2d import AnimationController2D, _read as _read_animation_controller
from .collision import Bounds, BoxCollider, ColliderRegistration, CollisionWorld, MeshCollider, TriggerVolume, Wall
from .geometry import WHITE, Color, MeshInstance, Position, Scale, Shear, Transform
from .navmesh import NavigationMesh, NavigationProfile
from .lighting import PointLight, SpotLight
from .mesh_builder import AtlasRegion
from .collision2d import Box2D, Circle2D, CollisionWorld2D, _world_shape
from .polygon2d import Capsule2D, ConvexPolygon2D, Polygon2D
from .dynamics2d import DynamicBody2D
from .world2d import Camera2D, Sprite, SpriteClip, SpriteFrame, Transform2D, Vec2, art_profile, sprite_sampling
from .actor_motion2d import ActorMotion2D
from .property_animation2d import PropertyAnimation2D
from .navigation2d import Navigation2D
from .rendering2d import Rendering2D
from .cutout import CutoutRig
from .tiles import Tile, TileLayer, TileSet
from .polygon_art import PolygonArt
from .scene import Camera, Material, Model, ModelLOD, Orthographic, Perspective, PrefabInstance, Scene, SceneFile as SceneFile, _PartMesh


@contextmanager
def _field(label: str) -> Iterator[None]:
    try:
        yield
    except (KeyError, ValueError, OSError, OverflowError) as error:
        raise ValueError(f"{label}: {error}") from error


def _xyz(value: Position | Scale) -> dict[str, float]:
    return {"x": value.x, "y": value.y, "z": value.z}


def _placement(value: Transform | MeshInstance) -> dict[str, object]:
    return {"position": _xyz(value.position), "scale": _xyz(value.scale),
            "yaw": value.rotation_y_degrees, "pitch": value.pitch_degrees, "roll": value.roll_degrees}


def _lens(value: Perspective | Orthographic) -> dict[str, object]:
    settings: dict[str, object] = {"near": value.near, "far": value.far}
    if isinstance(value, Perspective):
        settings.update(kind="perspective", vertical_fov_degrees=value.vertical_fov_degrees)
    else:
        settings.update(kind="orthographic", view_height=value.view_height)
    return settings


def save_scene(path: str | Path, level: SceneFile) -> None:
    """Save file-backed models, shared transforms, camera and collision registrations."""
    target = Path(path).resolve()
    indices = {id(level.camera): 0}
    transforms: list[dict[str, object]] = []

    version = 1

    def transform_record(pose: Transform) -> dict[str, object]:
        nonlocal version
        data = {**_placement(pose), "visible": pose.visible}
        if pose.parent is not None:
            version = 2
            data["parent"] = reference(pose.parent)
        if pose.shear != Shear():
            version = 2
            data["shear"] = {"xy": pose.shear.xy, "xz": pose.shear.xz, "yz": pose.shear.yz}
        return data

    def reference(pose: Transform) -> int:
        if id(pose) not in indices:
            record = transform_record(pose)
            indices[id(pose)] = len(transforms) + 1
            transforms.append(record)
        return indices[id(pose)]

    def asset_name(name: str | Path) -> str:
        return level.assets._path(name).relative_to(level.assets.root).as_posix()

    models: list[dict[str, object]] = []
    markers_from_prefabs = set[str]()
    owners: dict[ColliderRegistration, dict[str, object]] = {}
    has_part_boxes = False
    has_meshes = False
    has_surfaces = False
    members = tuple(member for member in level.collision.registrations if not member.dynamic)
    registrations = set(members)
    for entity in level.scene.entities:
        model = level.scene.get(entity)
        if isinstance(model, (Transform2D, Sprite, TileLayer, CutoutRig)):
            continue
        if not isinstance(model, Model):
            raise ValueError("Saving a scene requires file-backed Model placements")
        instance = level._instances.get(entity)
        if instance is not None:
            assert entity.name is not None
            record: dict[str, object] = {"name": entity.name, "prefab": instance.source.as_posix(),
                                         "transform": reference(instance.transform), "tint": model.tint._asdict()}
            if instance.trigger is not None and instance.trigger in registrations:
                owners[instance.trigger] = {"instance": entity.name}
            elif instance.trigger is not None or not instance._trigger_enabled:
                record["trigger_enabled"] = False
            if instance.marker is not None and level.markers.get(entity.name) is instance.marker:
                markers_from_prefabs.add(entity.name)
            elif instance.marker is not None or not instance._marker_enabled:
                record["marker_enabled"] = False
        else:
            record = {**({"name": entity.name} if entity.name is not None else {}), "path": asset_name(model.path),
                      "texture": asset_name(model.texture) if model.texture else None, "lit": model.material.lit,
                      "tint": model.tint._asdict(), "placement": _placement(model),
                      "parent": reference(model.transform) if model.transform is not None else None}
            if model.lods:
                record["lods"] = [{"below_fraction": lod.below_fraction, "path": asset_name(lod.path)} for lod in model.lods]
            if model.material.blend:
                record.update(blend=True, opacity=model.material.opacity)
            if model.material.sampling != "auto":
                record["sampling"] = model.material.sampling
            if model.material.alpha_cutoff is not None:
                record["alpha_cutoff"] = model.material.alpha_cutoff
            if not model.material.casts_shadow:
                record["casts_shadow"] = False
            if not model.material.receives_shadow:
                record["receives_shadow"] = False
        group = level._part_boxes.get(entity)
        active = {name: item for name, item in group.boxes.items() if item.registration in registrations} if group else {}
        inherited = {name: item for name, item in active.items() if item.inherited}
        custom = {name: item for name, item in active.items() if not item.inherited}
        for name, item in (*inherited.items(), *custom.items()):
            owners[item.registration] = {"instance": entity.name, "collider": name}
        if custom:
            part_records: dict[str, dict[str, object]] = {
                name: ({"part": item.part, "source_part": item.source, "layer": item.registration.layer}
                       if isinstance(item, _PartMesh) else {"part": item.part, "bounds": {"width": item.box.bounds.width, "height": item.box.bounds.height,
                                                      "depth": item.box.bounds.depth},
                       "center": _xyz(item.box.center), "layer": item.registration.layer})
                for name, item in custom.items()}
            for name, item in custom.items():
                if item.registration.collider.surface is not None:
                    part_records[name]["surface"] = item.registration.collider.surface
                    has_surfaces = True
            record["part_colliders"] = part_records
        has_meshes |= any(isinstance(item, _PartMesh) for item in custom.values())
        disabled = instance._collider_names - inherited.keys() if instance else set()
        if disabled:
            record["disabled_colliders"] = sorted(disabled)
        has_part_boxes = has_part_boxes or bool(active or disabled)
        models.append(record)
    colliders: list[dict[str, object]] = []
    ordinary = [member for member in members if member not in owners]
    preserve_order = members != (*ordinary, *owners)
    for member in members:
        if member in owners:
            if preserve_order:
                colliders.append(owners[member])
            continue
        obj = member.collider
        if isinstance(obj, MeshCollider):
            raise ValueError("Saving a mesh collider requires a named file-backed model attachment")
        colliders.append({**({"trigger": member.name} if isinstance(member, TriggerVolume) else {}), "center": _xyz(obj.center), "layer": member.layer,
                          "bounds": {"width": obj.bounds.width, "height": obj.bounds.height, "depth": obj.bounds.depth},
                          "parent": reference(obj.transform) if isinstance(obj, BoxCollider) else None})
        if obj.surface is not None:
            colliders[-1]["surface"] = obj.surface
            has_surfaces = True
    camera = level.camera
    camera_record = transform_record(camera)
    markers = [{"name": name, "transform": reference(pose)} for name, pose in level.markers.items()
               if name not in markers_from_prefabs]
    if any(not name.strip() for name in level.markers):
        raise ValueError("marker name must contain text")
    if markers or any("trigger" in collider for collider in colliders):
        version = 3
    if any("name" in model for model in models):
        version = 4
    if has_part_boxes:
        version = 5
    if any("casts_shadow" in record or "receives_shadow" in record for record in models):
        version = 6
    lights: list[dict[str, object]] = []
    for lamp in level.lights:
        row: dict[str, object] = dict(kind="point", transform=reference(lamp.transform), color=lamp.color._asdict(),
                                      intensity=lamp.intensity, range=lamp.range)
        if isinstance(lamp, SpotLight):
            row.update(kind="spot", inner=lamp.inner_degrees, outer=lamp.outer_degrees)
        lights.append(row)
    if has_meshes:
        version = 7
    if lights or any("alpha_cutoff" in model for model in models):
        version = 8
    links = level.navigation.connections
    if links:
        version = 9
        for link in links:
            if link.start not in level.markers or link.end not in level.markers:
                raise ValueError(f"Missing scene marker for navigation link {link.start!r} to {link.end!r}")
    if has_surfaces:
        version = 11
    if any(any(k in model for k in ("blend", "sampling", "lods")) for model in models):
        version = 12
    world2d = _save_world2d(level)
    if world2d is not None:
        scene = level.scene
        has_tiles = any(isinstance(item, TileLayer) for item in scene.objects)
        has_platforms = scene.collision2d is not None and any(c.one_way for c in scene.collision2d.colliders)
        version = 14 if has_tiles or has_platforms or scene._animated else 13
        if scene.art_profile != "pixel-art" or any(isinstance(n, CutoutRig) or
                isinstance(n, (Sprite, TileLayer)) and n.sampling != "inherit" for n in scene.objects):
            version = 15
        if any(isinstance(n, (Sprite, CutoutRig)) and n.animation_controller is not None for n in scene.objects):
            version = 16
    document: dict[str, object] = {**({"lights": lights} if lights else {}), **({"markers": markers} if version >= 3 else {}), "version": version, "asset_root": Path(relpath(level.assets.root, target.parent)).as_posix(),
                "camera": {**camera_record, "projection": _lens(camera.projection)},
                "transforms": transforms, "models": models, "colliders": colliders}
    if world2d is not None:
        document["world2d"] = world2d
    if links:
        document["navigation"] = [
            {"start": link.start, "end": link.end, "cost": link.cost, "enabled": link.enabled} for link in links
        ]
    encoded = json.dumps(document, indent=2, allow_nan=False) + "\n"
    with NamedTemporaryFile(dir=target.parent, delete=False) as stream:
        temporary = Path(stream.name)
    try:
        temporary.write_text(encoded, encoding="utf-8")
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)


def _record(value: object) -> Mapping[str, object]:
    if not isinstance(value, dict):
        raise ValueError("expected a JSON object")
    return value


def _records(value: object, field: str) -> list[Mapping[str, object]]:
    if not isinstance(value, list):
        raise ValueError(f"{field}: expected an array")
    records = []
    for index, item in enumerate(value):
        with _field(f"{field}[{index}]"):
            records.append(_record(item))
    return records


def _string(value: object) -> str:
    if not isinstance(value, str) or not value:
        raise ValueError("expected a nonempty path or name")
    return value


def _number(data: Mapping[str, object], key: str) -> float:
    value = data[key]
    if isinstance(value, bool) or not isinstance(value, (float, int)) or not isfinite(value):
        raise ValueError(f"{key} must be a finite number")
    return float(value)


def _boolean(value: object) -> bool:
    if not isinstance(value, bool):
        raise ValueError("expected a boolean")
    return value


def _position(value: object) -> Position:
    data = _record(value)
    return Position(x=_number(data, "x"), y=_number(data, "y"), z=_number(data, "z"))


def _pose(data: Mapping[str, object]) -> Transform:
    size = _position(data["scale"])
    return Transform(position=_position(data["position"]), scale=Scale(x=size.x, y=size.y, z=size.z),
                     rotation_y_degrees=_number(data, "yaw"), pitch_degrees=_number(data, "pitch"),
                     roll_degrees=_number(data, "roll"), visible=_boolean(data.get("visible", True)))


def _projection(data: Mapping[str, object]) -> Perspective | Orthographic:
    near, far = _number(data, "near"), _number(data, "far")
    if data["kind"] == "perspective":
        return Perspective(near=near, far=far, vertical_fov_degrees=_number(data, "vertical_fov_degrees"))
    if data["kind"] == "orthographic":
        return Orthographic(near=near, far=far, view_height=_number(data, "view_height"))
    raise ValueError("unknown camera projection")


def _color(value: object) -> Color:
    data = _record(value)
    return Color(*(_number(data, channel) for channel in Color._fields))


def _bounds(value: object) -> Bounds:
    data = _record(value)
    return Bounds(width=_number(data, "width"), height=_number(data, "height"), depth=_number(data, "depth"))


def _layer(value: object) -> int:
    if type(value) is not int or value <= 0:
        raise ValueError("expected a positive integer collision layer")
    return value


def _xy(value: Vec2) -> dict[str, float]:
    return {"x": value.x, "y": value.y}


def _vec2(value: object) -> Vec2:
    data = _record(value)
    return Vec2(_number(data, "x"), _number(data, "y"))


def _integer(value: object, label: str) -> int:
    if type(value) is not int:
        raise ValueError(f"{label} must be an integer")
    return value


def _reference(value: object, count: int, label: str) -> int:
    if type(value) is not int or not 0 <= value < count:
        raise ValueError(f"unknown {label} reference {value!r}")
    return value


def _region_record(region: AtlasRegion) -> dict[str, int]:
    return {"x": region.x, "y": region.y, "width": region.width, "height": region.height}


def _region(value: object) -> AtlasRegion:
    row = _record(value)
    return AtlasRegion(*(_integer(row[k], k) for k in ("x", "y", "width", "height")))


def _tile_layer(row: Mapping[str, object], pose: Transform2D, assets: AssetDirectory) -> TileLayer:
    name = _string(row["tileset_source"]) if "tileset_source" in row else None
    if name is not None:
        source = _record(json.loads(assets._path(name).read_text(encoding="utf-8")))
        if source.get("version") != 1:
            raise ValueError(f"Unsupported TileSet version in {name!r}")
    else:
        source = _record(row["tileset"])
    tiles = []
    for entry in _records(source["tiles"], "tiles"):
        kind = entry.get("collision", "empty")
        if kind != "empty" and kind != "solid" and kind != "top":
            raise ValueError(f"unknown tile collision {kind!r}")
        terrain = _string(entry["terrain"]) if "terrain" in entry else ""
        polygon = entry.get("collision_polygon", [])
        if not isinstance(polygon,list) or any(not isinstance(p,list) or len(p)!=2 or
                any(type(n) not in (float,int) or not isfinite(n) for n in p) for p in polygon):
            raise ValueError("Expected tile collision outline points [x,y]")
        tiles.append(Tile(_region(entry["region"]), kind, terrain, _integer(entry.get("connections", 0), "connections"),
                          _integer(entry["id"],"tile ID") if "id" in entry else None,
                          tuple(Vec2(*p) for p in polygon)))
    tileset = TileSet(_string(source["texture"]), _integer(source["tile_width"], "tile_width"),
                      _integer(source["tile_height"], "tile_height"), tiles, source=name,
                      atlas_margin=source.get("atlas_margin",(0,0)),atlas_spacing=source.get("atlas_spacing",(0,0)),
                      stamps=_record(source.get("stamps",{})))
    raw = row["rows"]
    if not isinstance(raw, list) or not all(isinstance(line, list) for line in raw):
        raise ValueError("Expected an array of tile rows")
    cells = [[_integer(i, "tile ID") for i in line] for line in raw]
    return TileLayer(tileset, cells, transform=pose, layer=_integer(row.get("layer", 0), "layer"),
                     collision_layer=_integer(row.get("collision_layer", 1), "collision_layer"),
                     collision_mask=_integer(row.get("collision_mask", -1), "collision_mask"),
                     visible=_boolean(row.get("visible", True)), sampling=sprite_sampling(row.get("sampling", "inherit")))


def _sprite_clips(value: object) -> dict[str, SpriteClip]:
    clips = {}
    for name, definition in _record(value).items():
        with _field(f"clip {name!r}"):
            row = _record(definition)
            frames = [SpriteFrame(_region(frame["region"]), _number(frame, "seconds"), _string(frame["marker"]) if "marker" in frame else "",
                                  _string(frame["texture"]) if "texture" in frame else None,
                                  _vec2(frame["pivot"]) if "pivot" in frame else None)
                      for frame in _records(row["frames"], "frames")]
            clips[name] = SpriteClip(frames, _boolean(row.get("loop", True)))
    return clips


def _save_world2d(level: SceneFile) -> dict[str, object] | None:
    scene = level.scene
    transforms: list[dict[str, object]] = []
    refs: dict[Transform2D, int] = {}

    def reference(pose: Transform2D) -> int:
        if pose in refs:
            return refs[pose]
        pose.world_matrix()  # Validate the hierarchy before following parent links.
        chain: list[Transform2D] = []
        current: Transform2D | None = pose
        while current is not None and current not in refs:
            chain.append(current)
            current = current.parent
        for node in reversed(chain):
            record: dict[str, object] = {"position": _xy(node.position), "rotation_degrees": node.rotation_degrees,
                                         "scale": _xy(node.scale)}
            if node.parent is not None:
                record["parent"] = refs[node.parent]
            refs[node] = len(transforms)
            transforms.append(record)
        return refs[pose]

    nodes: list[dict[str, object]] = []
    indices = {entity: i for i, entity in enumerate(scene.entities)}
    for entity, i in indices.items():
        node = scene.get(entity)
        if not isinstance(node, (Sprite, TileLayer, Transform2D, CutoutRig)):
            continue
        row: dict[str, object] = {"scene_index": i}
        if entity in scene.actor_motion:
            row["motion"] = scene.actor_motion[entity].document()
        if entity.name is not None:
            row["name"] = entity.name
        if isinstance(node, (Sprite, TileLayer, CutoutRig)) and node.sampling != "inherit":
            row["sampling"] = sprite_sampling(node.sampling)
        if isinstance(node, (Sprite, CutoutRig)) and node.animation_controller is not None:
            controller = node.animation_controller
            if controller.path is None:
                raise ValueError(f"Saving {entity.name or i!r} requires a file-backed animation controller")
            _read_animation_controller(level.assets, controller.path, node.clips)
            row["animation_controller"] = controller.path.as_posix()
        if isinstance(node, CutoutRig):
            for part in node.parts.values():
                scene._sprite_pixels(part, level.assets)
            row.update(kind="rig", rig=node.path.as_posix(), transform=reference(node.transform),
                       layer=node.layer, visible=node.visible)
            if node.flip_x or node.flip_y:
                row.update(flip_x=node.flip_x, flip_y=node.flip_y)
            if node.initial_clip is not None:
                row["initial_clip"] = node.initial_clip
            nodes.append(row)
            continue
        if isinstance(node, (Sprite, TileLayer)):
            if node.parallax != 1.:
                row["parallax"] = node.parallax
            if node.canvas_layer:
                row["canvas_layer"] = node.canvas_layer
            if node.material:
                level.assets.material(node.material)
                row["material"]=Path(node.material).as_posix()
            if node.normal_map:
                level.assets.artwork(node.normal_map)
                row["normal_map"]=node.normal_map
            if not isinstance(node.texture, (Path, str)):
                raise ValueError(f"Saving sprite {entity.name or i!r} requires a file-backed texture")
            with _field(f"sprite {entity.name or i!r}"):
                scene._sprite_pixels(node, level.assets)
            texture = level.assets._path(node.texture).relative_to(level.assets.root)
            if isinstance(node, TileLayer):
                ts = node.tileset
                row.update(kind="tile_layer", transform=reference(node.transform), rows=node.rows, layer=node.layer,
                           collision_layer=node.collision_layer, collision_mask=node.collision_mask, visible=node.visible,
                           tileset={"texture": texture.as_posix(), "tile_width": ts.tile_width, "tile_height": ts.tile_height,
                                    **({"atlas_margin": ts.atlas_margin} if any(ts.atlas_margin) else {}),
                                    **({"atlas_spacing": ts.atlas_spacing} if any(ts.atlas_spacing) else {}),
                                    **({"stamps": ts.stamps} if ts.stamps else {}),
                                    "tiles": [{"region": _region_record(t.region), "collision": t.collision,
                                               **({"id": t.id} if t.id is not None else {}),
                                               **({"collision_polygon": [[p.x,p.y] for p in t.collision_polygon]} if t.collision_polygon else {}),
                                               **({"terrain": t.terrain, "connections": t.connections} if t.terrain else {})}
                                              for t in ts.tiles]})
                if ts.source is not None:
                    row["tileset_source"] = ts.source
                nodes.append(row)
                continue
            row.update(kind="sprite", texture=texture.as_posix(), transform=reference(node.transform),
                       pivot=_xy(node.pivot), flip_x=node.flip_x, flip_y=node.flip_y, tint=node.tint._asdict(),
                       opacity=node.opacity, visible=node.visible, layer=node.layer)
            if node.polygon is not None:
                row["polygon"]=node.polygon.record()
            if node.size is not None:
                row["size"] = _xy(node.size)
            rest_region = node.region if node.clip_name is None else node._rest_region
            if rest_region is not None:
                row["region"] = _region_record(rest_region)
            if node.clips:
                row["clips"] = {name: {"loop": clip.loop, "frames": [
                    {"region": _region_record(f.region), "seconds": f.seconds, **({"marker":f.marker} if f.marker else {}),
                     **({"texture":f.texture} if f.texture else {}), **({"pivot":_xy(f.pivot)} if f.pivot else {})} for f in clip.frames]}
                    for name, clip in node.clips.items()}
                if node.initial_clip is not None:
                    row["initial_clip"] = node.initial_clip
        else:
            row.update(kind="transform", transform=reference(node))
        nodes.append(row)
    camera = scene.camera2d
    camera._check_zoom()
    if not (nodes or camera.effect_paths() or scene.rendering2d) and scene.collision2d is None and camera.position == Vec2() and camera.zoom == 1 and scene.art_profile == "pixel-art":
        return None
    camera_data: dict[str, object] = {"position": _xy(camera.position), "zoom": camera.zoom}
    for name in camera.effect_paths():
        level.assets.material(name)
    camera_data.update(camera.effect_document())
    section: dict[str, object] = {"camera": camera_data,
                                  "transforms": transforms, "entities": nodes}
    if scene.property_animation is not None:
        section["timeline"]=scene.property_animation.document
    if scene.navigation2d is not None:
        section["navigation"]=scene.navigation2d.document
    if scene.art_profile != "pixel-art":
        section["art_profile"] = art_profile(scene.art_profile)
    if scene.rendering2d is not None:
        section["rendering"] = scene.rendering2d.document
    if scene.collision2d is not None:
        colliders: list[dict[str, object]] = []
        for i, member in enumerate(scene.collision2d.colliders):
            if member.entity not in indices:
                raise ValueError("Saving a 2D collider requires an entity in the scene")
            owner = scene.get(member.entity)
            if isinstance(owner, TileLayer) and member in owner._generated:
                continue
            with _field(f"world2d.colliders[{i}]"):
                _world_shape(member)
            shape = member.shape
            if isinstance(shape,Box2D):
                shape_data={"kind":"box","width":shape.width,"height":shape.height}
            elif isinstance(shape,Circle2D):
                shape_data={"kind":"circle","radius":shape.radius}
            elif isinstance(shape,Capsule2D):
                shape_data={"kind":"capsule","radius":shape.radius,"height":shape.height}
            else:
                shape_data={"kind":"convex" if isinstance(shape,ConvexPolygon2D) else "polygon",
                            "points":[{"x":p.x,"y":p.y} for p in shape.points]}
            colliders.append({"entity": indices[member.entity], "transform": reference(member.transform),
                              "shape": shape_data, "sensor": member.sensor, "layer": member.layer, "mask": member.mask,
                              **({"one_way": True} if member.one_way else {}),
                              **({"role": "character"} if member.character_root is not None else {})})
            if body:=scene.collision2d.bodies.get(member):
                colliders[-1]["body"]={"mass":body.mass,"restitution":body.restitution,"friction":body.friction,
                    "gravity":{"x":body.gravity.x,"y":body.gravity.y},"velocity":{"x":body.velocity.x,"y":body.velocity.y}}
        section["colliders"] = colliders
    return section


def _load_world2d(level: SceneFile, section: Mapping[str, object], version: int) -> None:
    scene = level.scene
    from .scene_branches import expand_scene_branches
    section = expand_scene_branches(dict(section),level.assets,len(scene.entities))
    scene.art_profile = art_profile(section.get("art_profile", "pixel-art"))
    if "navigation" in section:
        scene.navigation2d=Navigation2D(_record(section["navigation"]))
    if "rendering" in section:
        scene.rendering2d = Rendering2D(section["rendering"],level.assets)
    camera = _record(section.get("camera", {}))
    scene.camera2d = Camera2D(position=_vec2(camera["position"]) if "position" in camera else Vec2(),
                              zoom=_number(camera, "zoom") if "zoom" in camera else 1.)
    scene.camera2d.load_effects(camera)
    for effect in scene.camera2d.effect_paths():
        level.assets.material(effect)
    records = _records(section.get("transforms", []), "transforms")
    poses: list[Transform2D] = []
    for i, row in enumerate(records):
        with _field(f"transforms[{i}]"):
            poses.append(Transform2D(position=_vec2(row["position"]) if "position" in row else Vec2(),
                                     rotation_degrees=_number(row, "rotation_degrees") if "rotation_degrees" in row else 0.,
                                     scale=_vec2(row["scale"]) if "scale" in row else Vec2(1., 1.)))

    def transform(ref: object) -> Transform2D:
        return poses[_reference(ref, len(poses), "2D transform")]

    for i, row in enumerate(records):
        if row.get("parent") is not None:
            with _field(f"transforms[{i}].parent"):
                poses[i].parent = transform(row["parent"])
    for i, transform_pose in enumerate(poses):
        with _field(f"transforms[{i}]"):
            transform_pose.world_matrix()

    models = scene.entities
    entities = _records(section.get("entities", []), "entities")
    total = len(models) + len(entities)
    slots = {}
    for i, row in enumerate(entities):
        name = _string(row["name"]) if "name" in row else None
        with _field(f"entities[{i}] {name or '<unnamed>'!r}"):
            slot = _reference(row.get("scene_index", len(models) + i), total, "scene index")
            if slot in slots:
                raise ValueError(f"duplicate scene index {slot}")
            pose = transform(row["transform"])
            if row["kind"] == "transform":
                slots[slot] = scene.add(pose, name=name)
            elif row["kind"] == "rig":
                rig = CutoutRig(level.assets, _string(row["rig"]), transform=pose,
                    layer=_integer(row.get("layer", 0), "layer"), visible=_boolean(row.get("visible", True)),
                    flip_x=_boolean(row.get("flip_x", False)), flip_y=_boolean(row.get("flip_y", False)),
                    sampling=sprite_sampling(row.get("sampling", "inherit")),
                    initial_clip=_string(row["initial_clip"]) if "initial_clip" in row else None)
                for part in rig.parts.values():
                    scene._sprite_pixels(part, level.assets)
                slots[slot] = scene.add(rig, name=name)
            elif row["kind"] == "tile_layer":
                if version < 14:
                    raise ValueError("Tile layers require scene format 14")
                tile_layer = _tile_layer(row, pose, level.assets)
                tile_layer.material=_string(row["material"]) if row.get("material") else None
                tile_layer.normal_map=_string(row["normal_map"]) if row.get("normal_map") else None
                scene._sprite_pixels(tile_layer, level.assets)
                slots[slot] = scene.add(tile_layer, name=name)
            elif row["kind"] == "sprite":
                path = _string(row["texture"])
                if version < 14 and ("clips" in row or "initial_clip" in row):
                    raise ValueError("Sprite clips require scene format 14")
                sprite = Sprite(path, transform=pose, region=_region(row["region"]) if "region" in row else None,
                                polygon=PolygonArt.read(row["polygon"]) if "polygon" in row else None,
                                material=_string(row["material"]) if "material" in row else None,
                                normal_map=_string(row["normal_map"]) if "normal_map" in row else None,
                                clips=_sprite_clips(row.get("clips", {})),
                                sampling=sprite_sampling(row.get("sampling", "inherit")),
                                initial_clip=_string(row["initial_clip"]) if "initial_clip" in row else None,
                                pivot=_vec2(row["pivot"]) if "pivot" in row else Vec2(.5, .5),
                                size=_vec2(row["size"]) if "size" in row else None,
                                flip_x=_boolean(row.get("flip_x", False)), flip_y=_boolean(row.get("flip_y", False)),
                                tint=_color(row["tint"]) if "tint" in row else WHITE,
                                opacity=_number(row, "opacity") if "opacity" in row else 1.,
                                visible=_boolean(row.get("visible", True)), layer=_integer(row.get("layer", 0), "layer"))
                scene._sprite_pixels(sprite, level.assets)
                if sprite.material:
                    level.assets.material(sprite.material)
                slots[slot] = scene.add(sprite, name=name)
            else:
                raise ValueError(f"unknown 2D entity kind {row['kind']!r}")
            if "motion" in row:
                if row["kind"] not in ("sprite", "rig"):
                    raise ValueError("Movement controllers require a sprite or rig")
                scene.actor_motion[slots[slot]] = ActorMotion2D(**_record(row["motion"]))
            if "animation_controller" in row:
                actor = scene.get(slots[slot])
                if not isinstance(actor, (Sprite, CutoutRig)):
                    raise ValueError("An animation controller requires a sprite or a rig")
                AnimationController2D.load(level.assets, _string(row["animation_controller"]), actor)
            if "parallax" in row:
                node = scene.get(slots[slot])
                if not isinstance(node, (TileLayer, Sprite)):
                    raise ValueError("Parallax requires a sprite or tile layer")
                node.parallax = _number(row, "parallax")
            if "canvas_layer" in row:
                node = scene.get(slots[slot])
                if not isinstance(node, (TileLayer, Sprite)) or scene.rendering2d is None:
                    raise ValueError("Choose a defined canvas layer for this sprite or tile layer")
                node.canvas_layer = scene.rendering2d.layer(_string(row["canvas_layer"])).name
    remaining = iter(models)
    ordered = tuple(slots[i] if i in slots else next(remaining) for i in range(total))
    scene._entities = {entity: scene.get(entity) for entity in ordered}
    scene._objects = None
    if "timeline" in section:
        scene.property_animation=PropertyAnimation2D(_record(section["timeline"]))
        scene.property_animation.apply(scene,0)

    if "colliders" in section:
        world = scene.collision2d if scene.collision2d is not None else CollisionWorld2D()
        for i, row in enumerate(_records(section["colliders"], "colliders")):
            with _field(f"colliders[{i}]"):
                data = _record(row["shape"])
                if data["kind"] == "box":
                    shape = Box2D(_number(data, "width"), _number(data, "height"))
                elif data["kind"] == "circle":
                    shape = Circle2D(_number(data, "radius"))
                elif data["kind"] == "capsule":
                    shape = Capsule2D(_number(data,"radius"),_number(data,"height"))
                elif data["kind"] in ("convex","polygon"):
                    ctor=ConvexPolygon2D if data["kind"]=="convex" else Polygon2D
                    shape=ctor(tuple(_vec2(p) for p in _records(data["points"],"points")))
                else:
                    raise ValueError(f"unknown 2D collider shape {data['kind']!r}")
                owner = ordered[_reference(row["entity"], total, "collider entity")]
                character_root = None
                if "role" in row:
                    actor = scene.get(owner)
                    if row["role"] != "character" or not isinstance(actor, (Sprite, CutoutRig)):
                        raise ValueError("The character body role requires a sprite or rig owner")
                    character_root = actor.transform
                if "one_way" in row and version < 14:
                    raise ValueError("One-way platforms require scene format 14")
                collider=world.add(owner, transform(row["transform"]), shape, sensor=_boolean(row.get("sensor", False)), character_root=character_root,
                          one_way=_boolean(row.get("one_way", False)),
                          layer=_integer(row.get("layer", 1), "layer"), mask=_integer(row.get("mask", -1), "mask"))
                if "body" in row:
                    definition=_record(row["body"])
                    actor=scene.get(owner)
                    if not isinstance(actor,(Transform2D,Sprite,CutoutRig)):
                        raise ValueError("A dynamic body needs a 2D placement, sprite or rig")
                    root=actor if isinstance(actor,Transform2D) else actor.transform
                    world.add_dynamic(collider,DynamicBody2D(root,
                        mass=_number(definition,"mass") if "mass" in definition else 1.,
                        gravity=_vec2(definition["gravity"]) if "gravity" in definition else Vec2(0,980),
                        velocity=_vec2(definition["velocity"]) if "velocity" in definition else Vec2(),
                        restitution=_number(definition,"restitution") if "restitution" in definition else 0.,
                        friction=_number(definition,"friction") if "friction" in definition else .4))
        scene.collision2d = world


def _known_fields(data: Mapping[str, object], *names: str) -> None:
    unknown = data.keys() - set(names)
    if unknown:
        raise ValueError(f"unknown prefab field {min(unknown)!r}")


def _attach_boxes(level: SceneFile, placement: str, definitions: Mapping[str, object], *,
                  inherited: bool, mesh_allowed: bool, surfaces_allowed: bool, disabled: frozenset[str] = frozenset()) -> None:
    for name, entry in definitions.items():
        with _field(f"collider {name!r}"):
            data = _record(entry)
            if "surface" in data and not surfaces_allowed:
                raise ValueError("collider surfaces require scene format 11 or prefab format 5")
            surface = _string(data["surface"]) if "surface" in data else None
            if "source_part" in data:
                if not mesh_allowed:
                    raise ValueError("mesh colliders require scene format 7 or prefab format 4")
                _known_fields(data, "part", "source_part", "layer", "surface")
                source, part, layer = _string(data["source_part"]), _string(data["part"]), _layer(data.get("layer", 1))
                if name not in disabled:
                    level._attach_mesh(placement, part, source, layer, name, inherited, surface)
                continue
            _known_fields(data, "part", "bounds", "center", "layer", "surface")
            part = _string(data["part"])
            bounds = _bounds(data["bounds"])
            center = _position(data["center"]) if "center" in data else Position()
            layer = _layer(data.get("layer", 1))
            if name not in disabled:
                level._attach_box(placement, part, bounds, center, layer, name, inherited, surface)


def _disabled_colliders(value: object) -> frozenset[str]:
    if not isinstance(value, list):
        raise ValueError("disabled_colliders must be an array of collider names")
    return frozenset(_string(name) for name in value)


def _model_material(record: Mapping[str, object], *, lit: bool | None = None) -> Material:
    sampling = record.get("sampling", "auto")
    if sampling != "auto" and sampling != "linear" and sampling != "sharp" and sampling != "mipmap":
        raise ValueError("Unknown texture sampling mode")
    return Material(blend=_boolean(record.get("blend", False)), sampling=sampling,
                    opacity=_number(record, "opacity") if "opacity" in record else 1., lit=_boolean(record.get("lit", False)) if lit is None else lit,
                    casts_shadow=_boolean(record.get("casts_shadow", True)),
                    receives_shadow=_boolean(record.get("receives_shadow", True)),
                    alpha_cutoff=_number(record, "alpha_cutoff") if "alpha_cutoff" in record else None)


def _place_prefab(level: SceneFile, path: str | Path, name: str, pose: Transform, tint: Color,
                  *, trigger_enabled: bool = True, marker_enabled: bool = True,
                  disabled: frozenset[str] = frozenset()) -> PrefabInstance:
    """Place the definition and unwind its components together if any attachment fails."""
    with _field(f"placement {name!r}, prefab {str(path)!r}"):
        source = level.assets._path(path)
        relative = source.relative_to(level.assets.root)
        definition = _record(json.loads(source.read_text(encoding="utf-8")))
        version = definition.get("version")
        if type(version) is not int or version not in (1, 2, 3, 4, 5):
            raise ValueError(f"unsupported prefab version {version!r}")
        _known_fields(definition, "version", "model", "texture", "lit", "marker", "trigger",
                      *(("colliders",) if version >= 2 else ()),
                      *(("casts_shadow", "receives_shadow") if version >= 3 else ()))
        boxes = _record(definition.get("colliders", {}))

        def asset(value: object) -> Path:
            child = Path(_string(value))
            if child.anchor:
                raise ValueError(f"expected a relative prefab asset path, got {child}")
            return level.assets._path(relative.parent / child).relative_to(level.assets.root)

        model = Model(asset(definition["model"]), transform=pose, tint=tint,
                      texture=asset(definition["texture"]) if definition.get("texture") is not None else None,
                      material=_model_material(definition))
        model._resources(level.assets)
        marker = pose if _boolean(definition.get("marker", False)) and marker_enabled else None
        if marker is not None and name in level.markers:
            raise ValueError(f"duplicate scene marker {name!r}")
        zone: TriggerVolume | None = None
        if "trigger" in definition:
            data = _record(definition["trigger"])
            _known_fields(data, "bounds", "center", "layer")
            box = BoxCollider(bounds=_bounds(data["bounds"]), transform=pose,
                              center=_position(data["center"]) if "center" in data else Position())
            layer = _layer(data.get("layer", 1))
            if trigger_enabled:
                zone = level.collision.add_trigger(name, box, layer=layer)
        try:
            entity = level.scene.add(model, name=name)
        except ValueError:
            if zone is not None:
                level.collision.remove(zone)
            raise
        if marker is not None:
            level.markers[name] = marker
        instance = PrefabInstance(entity, pose, zone, marker, relative, trigger_enabled, marker_enabled,
                                  frozenset(boxes) | disabled)
        level._instances[entity] = instance

        def detach() -> None:
            # Editing a shared mount can replace the instance's attachments.
            current = level._instances[entity]
            if current.trigger is not None and current.trigger in level.collision:
                level.collision.remove(current.trigger)
            if current.marker is not None and level.markers.get(name) is current.marker:
                del level.markers[name]
            del level._instances[entity]

        level.scene._on_remove.setdefault(entity, []).append(detach)
        try:
            _attach_boxes(level, name, boxes, inherited=True, mesh_allowed=version >= 4,
                          surfaces_allowed=version >= 5, disabled=disabled)
        except (ValueError, KeyError):
            level.scene.remove(entity)
            raise
        return instance


def load_scene(path: str | Path, *, required_markers: Sequence[str] = (),
               required_entities: Sequence[str] = (), required_parts: Sequence[tuple[str, str]] = (),
               required_clips: Sequence[tuple[str, str]] = (),
               required_routes: Sequence[tuple[NavigationProfile, str, str]] = ()) -> SceneFile:
    """Read and validate the entire file before the caller activates the returned scene."""
    source = Path(path).resolve()
    try:
        doc = _record(json.loads(source.read_text(encoding="utf-8")))
        version = doc.get("version")
        if type(version) is not int or version not in (1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16):
            raise ValueError(f"unsupported scene version {version!r}")
        if "world2d" in doc and version < 13:
            raise ValueError("2D scenes require scene format 13")
        root = Path(_string(doc["asset_root"]))
        if root.anchor:
            raise ValueError("asset_root must be relative to the scene file")
        assets = AssetDirectory(source.parent / root)
        data: Mapping[str, object] = {}
        if version >= 13 and "camera" not in doc:
            camera = Camera()
        else:
            data = _record(doc["camera"])
            pose = _pose(data)
            camera = Camera(position=pose.position, scale=pose.scale, rotation_y_degrees=pose.rotation_y_degrees,
                            pitch_degrees=pose.pitch_degrees, roll_degrees=pose.roll_degrees, visible=pose.visible,
                            projection=_projection(_record(data["projection"])))
        transforms = _records(doc.get("transforms", []) if version >= 13 else doc["transforms"], "transforms")
        poses: list[Transform] = [camera]
        for index, item in enumerate(transforms):
            with _field(f"transforms[{index}]"):
                poses.append(_pose(item))

        def parent(ref: object) -> Transform | None:
            if ref is None:
                return None
            if type(ref) is not int or not 0 <= ref < len(poses):
                raise ValueError(f"unknown transform reference {ref!r}")
            return poses[ref]

        if version >= 2:
            for ref, (node, record) in enumerate(zip(poses, [data, *transforms])):
                with _field("camera" if ref == 0 else f"transforms[{ref - 1}]"):
                    node.reparent(parent(record.get("parent")))
                    if "shear" in record:
                        shear = _record(record["shear"])
                        node.shear = Shear(xy=_number(shear, "xy"), xz=_number(shear, "xz"), yz=_number(shear, "yz"))

        markers: dict[str, Transform] = {}
        if version >= 3:
            for index, record in enumerate(_records(doc.get("markers", []), "markers")):
                with _field(f"markers[{index}] {record.get('name')!r}"):
                    marker_name = _string(record["name"])
                    marker = parent(record["transform"])
                    if marker is None or not marker_name.strip() or marker_name in markers:
                        raise ValueError(f"invalid or duplicate scene marker {marker_name!r}")
                    markers[marker_name] = marker
        level = SceneFile(scene=Scene(), assets=assets, camera=camera, collision=CollisionWorld(), markers=markers)
        if "lights" in doc and version < 8:
            raise ValueError("Local lights require scene format 8")
        for row in _records(doc.get("lights", []), "lights"):
            mount = parent(row["transform"])
            if mount is None:
                raise ValueError("A local light requires a transform")
            hue, power, radius = _color(row["color"]), _number(row, "intensity"), _number(row, "range")
            if row["kind"] == "spot":
                level.lights.append(SpotLight(transform=mount, color=hue, intensity=power, range=radius,
                                  inner_degrees=_number(row, "inner"), outer_degrees=_number(row, "outer")))
            elif row["kind"] == "point":
                level.lights.append(PointLight(transform=mount, color=hue, intensity=power, range=radius))
            else:
                raise ValueError("Unknown local light kind")
        order: list[tuple[str, str | None] | ColliderRegistration] = []
        for index, item in enumerate(_records(doc.get("colliders", []) if version >= 13 else doc["colliders"], "colliders")):
            with _field(f"colliders[{index}]"):
                if version >= 4 and "instance" in item:
                    if "collider" in item and version < 5:
                        raise ValueError("named part colliders require scene format 5")
                    order.append((_string(item["instance"]), _string(item["collider"]) if "collider" in item else None))
                    continue
                bounds = _bounds(item["bounds"])
                center = _position(item["center"])
                pose_ref = parent(item["parent"])
                layer = _layer(item["layer"])
                if "surface" in item and version < 11:
                    raise ValueError("collider surfaces require scene format 11")
                surface = _string(item["surface"]) if "surface" in item else None
                collider = (Wall(center=center, bounds=bounds, surface=surface) if pose_ref is None else
                            BoxCollider(center=center, bounds=bounds, transform=pose_ref, surface=surface))
                if version >= 3 and "trigger" in item:
                    order.append(level.collision.add_trigger(_string(item["trigger"]), collider, layer=layer))
                else:
                    order.append(level.collision.register(collider, layer=layer))

        for index, item in enumerate(_records(doc.get("models", []) if version >= 13 else doc["models"], "models")):
            with _field(f"models[{index}] placement {item.get('name', '<unnamed>')!r}"):
                if version < 4 and ("name" in item or "prefab" in item):
                    raise ValueError("named and prefab placements require scene format 4")
                name = _string(item["name"]) if "name" in item else None
                if version < 5 and ("part_colliders" in item or "disabled_colliders" in item):
                    raise ValueError("part colliders require scene format 5")
                if "alpha_cutoff" in item and (version < 8 or "prefab" in item):
                    raise ValueError("A material cutoff requires a model in scene format 8")
                if any(k in item for k in ("blend", "opacity", "sampling", "lods")) and (version < 12 or "prefab" in item):
                    raise ValueError("Distance rendering fields require a direct model in scene format 12")
                shadow_flags = "casts_shadow" in item or "receives_shadow" in item
                if shadow_flags and version < 6:
                    raise ValueError("shadow flags require scene format 6")
                if "prefab" in item:
                    if shadow_flags:
                        raise ValueError("set shadow flags in the prefab definition")
                    if name is None:
                        raise ValueError("a prefab placement requires a name")
                    root_pose = parent(item["transform"])
                    if root_pose is None:
                        raise ValueError("a prefab placement requires a transform")
                    _place_prefab(level, _string(item["prefab"]), name, root_pose,
                                  _color(item["tint"]) if "tint" in item else WHITE,
                                  trigger_enabled=_boolean(item.get("trigger_enabled", True)),
                                  marker_enabled=_boolean(item.get("marker_enabled", True)),
                                  disabled=_disabled_colliders(item.get("disabled_colliders", [])))
                else:
                    if "disabled_colliders" in item:
                        raise ValueError("disabled_colliders requires a prefab placement")
                    local = _pose(_record(item["placement"]))
                    texture = None if item["texture"] is None else _string(item["texture"])
                    lods = tuple(ModelLOD(_number(row, "below_fraction"), _string(row["path"]))
                                 for row in _records(item.get("lods", []), "lods"))
                    model = Model(_string(item["path"]), lods=lods, texture=texture, transform=parent(item["parent"]),
                                  tint=_color(item["tint"]), position=local.position, scale=local.scale,
                                  rotation_y_degrees=local.rotation_y_degrees, pitch_degrees=local.pitch_degrees,
                                  roll_degrees=local.roll_degrees, material=_model_material(item, lit=_boolean(item["lit"])))
                    model._resources(assets)
                    level.scene.add(model, name=name)
                if "part_colliders" in item:
                    if name is None:
                        raise ValueError("part colliders require a named model placement")
                    _attach_boxes(level, name, _record(item["part_colliders"]), inherited=False, mesh_allowed=version >= 7,
                                  surfaces_allowed=version >= 11)

        if "world2d" in doc:
            with _field("world2d"):
                _load_world2d(level, _record(doc["world2d"]), version)
        # Prefabs can contribute named markers, so bind links after placing the models.
        if "navigation" in doc and version < 9:
            raise ValueError("Waypoint connections require scene format 9")
        for index, row in enumerate(_records(doc.get("navigation", []), "navigation")):
            with _field(f"navigation[{index}]"):
                level.navigation.connect(_string(row["start"]), _string(row["end"]),
                                         cost=_number(row, "cost") if "cost" in row else 1.,
                                         enabled=_boolean(row.get("enabled", True)))
        if any(isinstance(member, tuple) for member in order):
            resolved: list[ColliderRegistration] = []
            used: set[ColliderRegistration] = set()
            for index, member in enumerate(order):
                if isinstance(member, tuple):
                    placement, collider_name = member
                    with _field(f"colliders[{index}] placement {placement!r}"):
                        handle = (level.instance(placement).trigger if collider_name is None else
                                  level.part_collider(placement, collider_name))
                        if handle is None or handle in used:
                            raise ValueError(f"missing or duplicate collider reference on {placement!r}")
                        used.add(handle)
                        resolved.append(handle)
                else:
                    resolved.append(member)
            level.collision._restore_registration_order(resolved)
        for marker_name in (required_markers,) if isinstance(required_markers, str) else required_markers:
            if marker_name not in markers:
                raise ValueError(f"missing scene marker {marker_name!r}")
        for entity_name in (required_entities,) if isinstance(required_entities, str) else required_entities:
            level.scene.entity(entity_name)
        for placement, part in required_parts:
            with _field(f"placement {placement!r}, required part {part!r}"):
                placement_model = level.scene.get(level.scene.entity(placement))
                if not isinstance(placement_model, Model):
                    raise ValueError("expected a model placement")
                with _field(str(placement_model.path)):
                    level.model(placement).part(part)
        for placement, clip in required_clips:
            with _field(f"placement {placement!r}, required clip {clip!r}"):
                drawable = level.scene.get(level.scene.entity(placement))
                if isinstance(drawable, (Sprite, CutoutRig)):
                    if clip not in drawable.clips:
                        raise ValueError(f"Unknown {'rig' if isinstance(drawable, CutoutRig) else 'sprite'} clip {clip!r}")
                    continue
                if not isinstance(drawable, Model):
                    raise ValueError("expected a model placement")
                with _field(str(drawable.path)):
                    level.model(placement)._clip(clip)
        bakes: dict[NavigationProfile, NavigationMesh] = {}
        for profile, start, end in required_routes:
            with _field(f"route {start!r} to {end!r} for profile {profile.name!r}"):
                if profile not in bakes:
                    bakes[profile] = level.bake_navigation(profile)
                if bakes[profile].find_path(start, end) is None:
                    raise ValueError("unreachable")
        return level
    except (KeyError, ValueError, OverflowError, OSError) as error:
        raise ValueError(f"{source}: {error}") from error
