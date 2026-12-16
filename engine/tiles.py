"""Orthogonal atlas maps with 16 by 16 cell render and collision chunks."""

from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from math import ceil, floor
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from .assets import TextureData
from .vector import VectorArtwork
from .collision2d import Box2D, Collider2D, CollisionWorld2D
from .mesh_builder import AtlasRegion
from .world2d import SpriteSampling, Transform2D, Vec2, sprite_sampling

if TYPE_CHECKING:
    from .scene import Entity


type TileCollision = Literal["empty", "solid", "top"]
CHUNK_SIZE = 16


@dataclass(frozen=True, slots=True)
class Tile:
    region: AtlasRegion
    collision: TileCollision = "empty"
    terrain: str = ""
    connections: int = 0
    id: int | None = None
    collision_polygon: tuple[Vec2, ...] = ()

    def __post_init__(self) -> None:
        if self.collision not in ("empty", "solid", "top"):
            raise ValueError(f"Unknown tile collision {self.collision!r}")
        if not isinstance(self.terrain, str) or type(self.connections) is not int or not 0 <= self.connections <= 15:
            raise ValueError("Tile terrain needs a name and a four-neighbor connection mask (0–15)")
        if self.id is not None and (type(self.id) is not int or self.id <= 0):
            raise ValueError("Tile IDs must be positive integers")
        if self.collision_polygon:
            from .collision2d import ConvexPolygon2D
            if self.collision != "solid":
                raise ValueError("Tile collision polygons require solid collision")
            ConvexPolygon2D(self.collision_polygon)


@dataclass(frozen=True, slots=True)
class TileSet:
    texture: str | Path | TextureData | VectorArtwork
    tile_width: int
    tile_height: int
    tiles: Sequence[Tile]
    source: str | None = None
    atlas_margin: tuple[int,int] = (0,0)
    atlas_spacing: tuple[int,int] = (0,0)
    stamps: Mapping[str, Sequence[Sequence[int]]] = field(default_factory=dict)
    _palette: dict[int,Tile] = field(init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        if any(type(n) is not int or n <= 0 for n in (self.tile_width, self.tile_height)):
            raise ValueError("Tile dimensions must be positive integers")
        if not self.tiles:
            raise ValueError("A tileset requires at least one tile")
        object.__setattr__(self, "tiles", tuple(self.tiles))
        palette = {tile.id if tile.id is not None else index: tile for index, tile in enumerate(self.tiles, 1)}
        if len(palette) != len(self.tiles):
            raise ValueError("Tile IDs must be unique")
        object.__setattr__(self, "_palette", palette)
        for pair in (self.atlas_margin,self.atlas_spacing):
            if len(pair)!=2 or any(type(n) is not int or n<0 for n in pair):
                raise ValueError("Atlas margins and spacing require two nonnegative integers")
        for tile in self.tiles:
            if any(not (0 <= p.x <= self.tile_width and 0 <= p.y <= self.tile_height) for p in tile.collision_polygon):
                raise ValueError("Tile collision outline exceeds the cell")
        for label,rows in self.stamps.items():
            if not isinstance(label,str) or not label.strip() or not rows or not rows[0] or any(len(row)!=len(rows[0]) for row in rows):
                raise ValueError("Tile stamps require a name and a rectangle of cells")
            if any(type(n) is not int or n != 0 and n not in palette for row in rows for n in row):
                raise ValueError("Tile stamp contains an unknown tile ID")

    def _check_texture(self, pixels: TextureData | VectorArtwork) -> None:
        for tile in self.tiles:
            tile.region.uv_bounds(pixels.width, pixels.height)


class TileLayer:
    """Map IDs are one-based. Zero clears a cell. The origin is the top-left pixel."""

    def __init__(self, tileset: TileSet, rows: Sequence[Sequence[int]], *, transform: Transform2D | None = None,
                 layer: int = 0, collision_layer: int = 1, collision_mask: int = -1, visible: bool = True,
                 sampling: SpriteSampling = "inherit", material: str | None = None, normal_map: str | None = None) -> None:
        if not rows or not rows[0] or any(len(row) != len(rows[0]) for row in rows):
            raise ValueError("Tile rows must form a nonempty rectangle")
        if type(layer) is not int or type(collision_layer) is not int or collision_layer < 0 or type(collision_mask) is not int:
            raise ValueError("Expected integer draw layer, nonnegative collision layer and integer mask")
        self._tileset = tileset
        self._transform = transform if transform is not None else Transform2D()
        self._origin()
        self.layer, self.visible = layer, visible
        self.canvas_layer = ""
        self.parallax = 1.
        self.material,self.normal_map=material,normal_map
        self.sampling = sprite_sampling(sampling)
        self._collision_layer, self._collision_mask = collision_layer, collision_mask
        self._rows = [list(row) for row in rows]
        for row in self._rows:
            for tile in row:
                self._check_id(tile)
        self._revision: dict[tuple[int, int], int] = {}
        self._listeners: set[Callable[[int, int], None]] = set()
        self.on_tile_changed: Callable[[int, int, int, int], None] | None = None
        self._generated: set[Collider2D] = set()

    @property
    def tileset(self) -> TileSet:
        return self._tileset

    @property
    def width(self) -> int:
        return len(self._rows[0])

    @property
    def height(self) -> int:
        return len(self._rows)

    @property
    def transform(self) -> Transform2D:
        return self._transform

    @property
    def texture(self) -> str | Path | TextureData | VectorArtwork:
        return self.tileset.texture

    @property
    def collision_layer(self) -> int:
        return self._collision_layer

    @property
    def collision_mask(self) -> int:
        return self._collision_mask

    @property
    def rows(self) -> tuple[tuple[int, ...], ...]:
        return tuple(tuple(row) for row in self._rows)

    def _origin(self) -> Vec2:
        a, b, c, d, x, y = self.transform.world_matrix()
        if (a, b, c, d) != (1., 0., 0., 1.):
            raise ValueError("Tile layers support translation only")
        return Vec2(x, y)

    def _check_id(self, tile: int) -> None:
        if type(tile) is not int or tile != 0 and tile not in self.tileset._palette:
            raise ValueError(f"Unknown tile ID {tile!r}")

    def cell(self, x: int, y: int) -> int:
        if type(x) is not int or type(y) is not int or not (0 <= x < self.width and 0 <= y < self.height):
            raise IndexError(f"Cell ({x}, {y}) outside tile layer")
        return self._rows[y][x]

    def set_cell(self, x: int, y: int, tile: int) -> None:
        old = self.cell(x, y)
        self._check_id(tile)
        if tile != old:
            self._origin()
            self._rows[y][x] = tile
            key = x // CHUNK_SIZE, y // CHUNK_SIZE
            self._revision[key] = self._revision.get(key, 0) + 1
            for changed in self._listeners:
                changed(*key)
            if self.on_tile_changed is not None:
                self.on_tile_changed(x, y, old, tile)

    def _visible(self, left: float, top: float, right: float, bottom: float) -> Iterator[tuple[int, int]]:
        w, h = CHUNK_SIZE*self.tileset.tile_width, CHUNK_SIZE*self.tileset.tile_height
        for cy in range(max(0, floor(top/h)), min(ceil(self.height/CHUNK_SIZE), ceil(bottom/h))):
            for cx in range(max(0, floor(left/w)), min(ceil(self.width/CHUNK_SIZE), ceil(right/w))):
                yield cx, cy

    def _cells(self, cx: int, cy: int) -> Iterator[tuple[int, int, Tile]]:
        for y in range(cy*CHUNK_SIZE, min(self.height, (cy+1)*CHUNK_SIZE)):
            for x in range(cx*CHUNK_SIZE, min(self.width, (cx+1)*CHUNK_SIZE)):
                tile = self._rows[y][x]
                if tile:
                    yield x, y, self.tileset._palette[tile]

    def _rectangles(self, cx: int, cy: int) -> Iterator[tuple[int, int, int, int, TileCollision]]:
        # Join identical horizontal runs vertically. Top faces never merge vertically.
        cells = {(x, y): t.collision for x, y, t in self._cells(cx, cy) if t.collision != "empty" and not t.collision_polygon}
        for x, y in tuple(cells):
            kind = cells.get((x, y))
            if kind is None:
                continue
            right, end = x+1, y+1
            while cells.get((right, y)) == kind:
                right += 1
            if kind == "solid":
                while all(cells.get((i, end)) == kind for i in range(x, right)):
                    end += 1
            for j in range(y, end):
                for i in range(x, right):
                    del cells[i, j]
            yield x, y, right-x, end-y, kind

    def _attach(self, world: CollisionWorld2D, entity: "Entity") -> Callable[[], None]:
        parts: dict[tuple[int, int], list[Collider2D]] = {}
        tw, th = self.tileset.tile_width, self.tileset.tile_height

        def rebuild(cx: int, cy: int) -> None:
            old = parts.pop((cx, cy), [])
            for collider in old:
                world.remove(collider)
                self._generated.discard(collider)
            replacement = []
            for x, y, width, height, kind in self._rectangles(cx, cy):
                pose = Transform2D(parent=self.transform, position=Vec2((x + width/2)*tw, (y + height/2)*th))
                replacement.append(world.add(entity, pose, Box2D(width*tw, height*th), one_way=kind == "top",
                                             layer=self.collision_layer, mask=self.collision_mask))
            for x,y,tile in self._cells(cx,cy):
                if tile.collision_polygon:
                    from .collision2d import ConvexPolygon2D
                    pose = Transform2D(parent=self.transform, position=Vec2(x*tw,y*th))
                    replacement.append(world.add(entity,pose,ConvexPolygon2D(tile.collision_polygon),
                                                 layer=self.collision_layer,mask=self.collision_mask))
            if replacement:
                parts[cx, cy] = replacement
                self._generated.update(replacement)

        def detach() -> None:
            self._listeners.discard(rebuild)
            for group in parts.values():
                self._generated.difference_update(group)
            world.remove(entity)

        try:
            for cy in range(ceil(self.height/CHUNK_SIZE)):
                for cx in range(ceil(self.width/CHUNK_SIZE)):
                    rebuild(cx, cy)
            self._listeners.add(rebuild)
        except BaseException:
            detach()
            raise
        return detach
