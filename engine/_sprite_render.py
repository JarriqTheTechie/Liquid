"""Ordered world sprite batches. Each visible sprite supplies one instance of the unit quad."""

from array import array
from collections.abc import Sequence
from collections import OrderedDict
from contextlib import ExitStack
import ctypes as c
from dataclasses import dataclass
from math import ceil, hypot, log2
from time import monotonic

from . import _gpu_types as t, _handles as h, _mesh as mesh
from .assets import TextureData
from .assets import load_png
from pathlib import Path
from .input import Viewport
from .material2d import Material2D
from .sdl import SDL
from .world2d import MAX_LIGHTS_2D, MAX_OCCLUDER_EDGES, ArtProfile, Camera2D, Lighting2D, _ResolvedSprite
from .tiles import TileLayer
from .vector import VectorArtwork

type _Artwork = TextureData | VectorArtwork
_FLAT_NORMAL = TextureData(width=1,height=1,rgba=bytes((128,128,255,0)))


@dataclass(slots=True)
class _VectorMesh:
    owner: ExitStack
    binding: t.BufferBinding | None
    count: int


@dataclass(slots=True)
class _ChunkBuffer:
    revision: int
    linear: bool
    pixels: _Artwork
    owner: ExitStack
    binding: t.BufferBinding | None
    count: int


@dataclass(slots=True)
class _Batch:
    pixels: _Artwork
    offset: int
    count: int
    linear: bool
    binding: t.BufferBinding | None = None
    origin: tuple[float, float] = (0., 0.)
    zoom_band: int = 0
    material: Material2D | None = None
    parameters: tuple[float,...] = ()
    polygon: tuple[int,int] | None = None
    normal: TextureData | None = None


class _SpriteRenderer:
    def __init__(self, api: SDL, device: h.Device, window: h.Window, resources: ExitStack) -> None:
        self.api = api
        self.device = device
        self.window = window
        self.pipeline = mesh.create_pipeline(api, device, window, program="sprite", blend=True)
        resources.callback(api.SDL_ReleaseGPUGraphicsPipeline, device, self.pipeline)
        self.samplers = {}
        for linear in (False, True):
            sampler = api.SDL_CreateGPUSampler(device, t.SamplerCreateInfo(
                min_filter=int(linear), mag_filter=int(linear), address_mode_u=2, address_mode_v=2))
            resources.callback(api.SDL_ReleaseGPUSampler, device, sampler)
            self.samplers[linear] = sampler
        self._bytes = b""
        self._buffer: t.BufferBinding | None = None
        self._capacity = 0
        self._owner = ExitStack()
        self._polygon_owner=ExitStack()
        self._polygon_buffer=None
        self._polygon_bytes=b""
        self._polygon_capacity=0
        self._chunks: dict[tuple[TileLayer, int, int], _ChunkBuffer] = {}
        self._vector_pipeline: h.Pipeline | None = None
        self._program_owner = ExitStack()
        self._materials: dict[tuple[str, Material2D], h.Pipeline] = {}
        self._material_images: dict[TextureData,tuple[ExitStack,h.Texture]] = {}
        self._start_time = monotonic()
        self._vectors: dict[VectorArtwork, OrderedDict[int,_VectorMesh]] = {}
        self._frame_textures: OrderedDict[Path, tuple[TextureData,h.Texture,ExitStack]] = OrderedDict()
        self._frame_bytes = 0
        self.tessellations = 0
        resources.callback(self.close)

    def close(self) -> None:
        self._polygon_owner.close()
        self._polygon_buffer=None
        self._polygon_capacity=0
        self._polygon_bytes=b""
        for _, _, owner in self._frame_textures.values():
            owner.close()
        self._frame_textures.clear()
        self._frame_bytes = 0
        self._owner.close()
        self._bytes = b""
        self._buffer = None
        self._capacity = 0
        for chunk in self._chunks.values():
            chunk.owner.close()
        self._chunks.clear()
        for cache in self._vectors.values():
            for geom in cache.values():
                geom.owner.close()
        self._vectors.clear()
        self._program_owner.close()
        self._vector_pipeline = None
        for pipeline in self._materials.values():
            self.api.SDL_ReleaseGPUGraphicsPipeline(self.device, pipeline)
        self._materials.clear()
        for owner,_ in self._material_images.values():
            owner.close()
        self._material_images.clear()

    def retain(self, sprites: Sequence[_ResolvedSprite]) -> None:
        materials = {s.material for s in sprites if s.material}
        images = {image for material in materials for image in material.images}
        images.update(s.normal for s in sprites if s.normal)
        images.add(_FLAT_NORMAL)
        for image in self._material_images.keys()-images:
            self._material_images.pop(image)[0].close()
        for key in tuple(self._materials):
            if key[1] not in materials:
                self.api.SDL_ReleaseGPUGraphicsPipeline(self.device, self._materials.pop(key))
        layers = {s.sprite: s.pixels for s in sprites if isinstance(s.sprite, TileLayer)}
        for key, chunk in tuple(self._chunks.items()):
            if layers.get(key[0]) is not chunk.pixels:
                chunk.owner.close()
                del self._chunks[key]
        active = {s.pixels for s in sprites if isinstance(s.pixels,VectorArtwork)}
        for art in self._vectors.keys() - active:
            for geom in self._vectors.pop(art).values():
                geom.owner.close()

    def _vector(self, art: VectorArtwork, band: int) -> _VectorMesh:
        cache = self._vectors.setdefault(art,OrderedDict())
        if band not in cache:
            data = art.triangles(2**(band/2))
            with ExitStack() as pending:
                binding = mesh.upload_buffer(self.api,self.device,mesh.BUFFER_VERTEX,data,pending) if data else None
                cache[band] = _VectorMesh(pending.pop_all(),binding,len(data)//24)
            self.tessellations += 1
            if len(cache)>16:
                cache.popitem(last=False)[1].owner.close()
        cache.move_to_end(band)
        return cache[band]

    def _bind_image(self, render_pass, slot: int, image: TextureData, linear: bool) -> None:
        if image not in self._material_images:
            with ExitStack() as pending:
                texture = mesh.upload_texture(self.api,self.device,image,pending)
                self._material_images[image] = pending.pop_all(),texture
        binding = t.TextureSamplerBinding(texture=self._material_images[image][1],sampler=self.samplers[linear])
        self.api.SDL_BindGPUFragmentSamplers(render_pass,slot,binding,1)

    def _chunk(self, layer: TileLayer, cx: int, cy: int, pixels: _Artwork, linear: bool) -> _ChunkBuffer:
        key = layer, cx, cy
        revision = layer._revision.get((cx, cy), 0)
        old = self._chunks.get(key)
        if old is not None and old.revision == revision and old.pixels is pixels and old.linear == linear:
            return old
        packed = array("f")
        w, hgt = layer.tileset.tile_width, layer.tileset.tile_height
        for col, row, tile in layer._cells(cx, cy):
            r = tile.region
            uv = (r.x,r.y,r.x+r.width,r.y+r.height) if isinstance(pixels,VectorArtwork) else r.uv_bounds(pixels.width,pixels.height)
            packed.extend((w, 0, col*w, linear, 0, hgt, row*hgt, 0, *uv, 1, 1, 1, 1))
        with ExitStack() as pending:
            binding = mesh.upload_buffer(self.api, self.device, mesh.BUFFER_VERTEX, packed.tobytes(), pending) if packed else None
            chunk = _ChunkBuffer(revision, linear, pixels, pending.pop_all(), binding, len(packed)//16)
        if old is not None:
            old.owner.close()
        self._chunks[key] = chunk
        return chunk

    def draw(self, command: h.CommandBuffer, render_pass: h.RenderPass, camera: Camera2D, viewport: Viewport,
             sprites: Sequence[_ResolvedSprite], bindings: dict[TextureData, h.Texture],
             vertices: t.BufferBinding, indices: t.BufferBinding, profile: ArtProfile = "pixel-art",
             lighting: Lighting2D | None = None, *, seconds: float | None = None) -> None:
        camera._check_zoom()
        x, y = camera.position.x, camera.position.y
        w, hgt = viewport.window_size
        dw, dh = viewport.drawable_size or viewport.window_size
        screen_scale = camera.zoom * max(dw/w,dh/hgt)
        def band(scale: float) -> int:
            # Half-octave bands bound curve error and avoid rebuilding geometry during a gentle zoom.
            return max(-24,min(24,ceil(2*log2(max(scale,1e-5)) - 1e-9)))
        right, bottom = x + w/camera.zoom, y + hgt/camera.zoom
        packed = array("f")
        polygon_data=array("f")
        # Python's stable sort preserves insertion order at equal layers. Culled items never split a batch.
        batches: list[_Batch] = []
        frame_bindings: dict[TextureData,h.Texture] = {}
        for resolved in sorted(sprites, key=lambda item: item.sprite.layer):
            sprite, pixels = resolved.sprite, resolved.pixels
            linear = sprite.sampling == "linear" or (sprite.sampling == "inherit" and profile != "pixel-art")
            vector = isinstance(pixels,VectorArtwork)
            zoom_band = 0
            if isinstance(sprite, TileLayer):
                if sprite.visible:
                    origin = sprite._origin()
                    if sprite.parallax != 1.:
                        origin = origin + camera.position * (1. - sprite.parallax)
                    if vector:
                        ts = sprite.tileset
                        zoom_band=band(screen_scale*max(max(ts.tile_width/t.region.width,ts.tile_height/t.region.height) for t in ts.tiles))
                    for cx, cy in sprite._visible(x-origin.x, y-origin.y, right-origin.x, bottom-origin.y):
                        chunk = self._chunk(sprite, cx, cy, pixels, linear)
                        if chunk.binding is not None:
                            batches.append(_Batch(pixels,0,chunk.count,linear,chunk.binding,(origin.x,origin.y),zoom_band,
                                                  material=resolved.material,normal=resolved.normal))
                continue
            sprite._validate()
            if not sprite.visible or sprite.opacity == 0:
                continue
            frame = sprite.current_frame
            parameters = (tuple(sprite.animated_parameters.get(i, value) for i,value in enumerate(resolved.material.parameters))
                          if resolved.material and sprite.animated_parameters else ())
            if frame is not None and frame.texture:
                source = resolved.frame_files[frame.texture]
                if source not in self._frame_textures:
                    pixels = load_png(source)
                    with ExitStack() as pending:
                        texture = mesh.upload_texture(self.api, self.device, pixels, pending)
                        self._frame_textures[source] = pixels, texture, pending.pop_all()
                    self._frame_bytes += len(pixels.rgba)
                pixels, texture, _ = self._frame_textures[source]
                self._frame_textures.move_to_end(source)
                frame_bindings[pixels] = texture
                vector = False
            region = sprite.region
            if region is None:
                width, height = float(pixels.width), float(pixels.height)
                u, v, u1, v1 = (0.,0.,width,height) if vector else (0.,0.,1.,1.)
            else:
                u,v,u1,v1 = ((region.x,region.y,region.x+region.width,region.y+region.height)
                             if vector else region.uv_bounds(pixels.width, pixels.height))
                width, height = float(region.width), float(region.height)
            source_width,source_height=width,height
            if sprite.size is not None:
                width, height = sprite.size.x, sprite.size.y
                if frame is not None and frame.texture:
                    basis=sprite.clips[sprite.clip_name].drawing_extent
                    width*=source_width/basis.x
                    height*=source_height/basis.y
            a, b, c1, d, tx, ty = sprite.transform.world_matrix()
            if sprite._presentation is not None:
                p, q, r, s, ox, oy = sprite._presentation
                a, b, c1, d, tx, ty = (p*a+r*b, q*a+s*b, p*c1+r*d, q*c1+s*d,
                                       p*tx+r*ty+ox, q*tx+s*ty+oy)
            tx += sprite.render_offset.x
            ty += sprite.render_offset.y
            # Offset before culling, independently for each camera. Physics stays in world space.
            if sprite.parallax != 1.:
                tx += x * (1. - sprite.parallax)
                ty += y * (1. - sprite.parallax)
            a, b, c1, d = a*width, b*width, c1*height, d*height
            if vector:
                zoom_band=band(screen_scale*max(hypot(a,b)/source_width,hypot(c1,d)/source_height))
            pivot = frame.pivot if frame is not None and frame.pivot is not None else sprite.pivot
            tx -= a*pivot.x + c1*pivot.y
            ty -= b*pivot.x + d*pivot.y
            # Extremes of the transformed unit square, including parent rotation and negative scale.
            if sprite.polygon is None and (tx + max(0., a) + max(0., c1) <= x or tx + min(0., a) + min(0., c1) >= right or
                    ty + max(0., b) + max(0., d) <= y or ty + min(0., b) + min(0., d) >= bottom):
                continue
            if sprite.polygon is not None:
                if sprite.flip_x:
                    tx+=a;ty+=b;a=-a;b=-b
                if sprite.flip_y:
                    tx+=c1;ty+=d;c1=-c1;d=-d
                start=len(polygon_data)//11
                for vertex in sprite.polygon.vertex_data(sprite._mesh_pose):
                    polygon_data.extend(vertex)
                packed.extend((a,c1,tx,linear,b,d,ty,1,u,v,u1,v1,*sprite.tint,sprite.opacity))
                batches.append(_Batch(pixels,(len(packed)-16)*4,1,linear,material=resolved.material,parameters=parameters,
                                        polygon=(start,len(polygon_data)//11-start),normal=resolved.normal))
                continue
            if sprite.flip_x:
                u, u1 = u1, u
            if sprite.flip_y:
                v, v1 = v1, v
            packed.extend((a, c1, tx, linear, b, d, ty, 0, u, v, u1, v1, *sprite.tint, sprite.opacity))
            if (batches and batches[-1].binding is None and batches[-1].polygon is None and pixels is batches[-1].pixels
                    and linear == batches[-1].linear and zoom_band==batches[-1].zoom_band
                    and batches[-1].material == resolved.material and batches[-1].parameters == parameters and batches[-1].normal is resolved.normal):
                batches[-1].count += 1
            else:
                batches.append(_Batch(pixels, (len(packed)-16)*4, 1, linear, zoom_band=zoom_band, material=resolved.material, parameters=parameters,normal=resolved.normal))
        # Keep a bounded set of recently displayed drawings. SDL defers releasing
        # textures still referenced by an earlier GPU command buffer.
        if self._frame_bytes > 64 * 1024 * 1024:
            for key in tuple(self._frame_textures):
                old_pixels, _, owner = self._frame_textures[key]
                if old_pixels in frame_bindings:
                    continue
                self._frame_bytes -= len(old_pixels.rgba)
                del self._frame_textures[key]
                owner.close()
                if self._frame_bytes <= 64 * 1024 * 1024:
                    break
        if not batches:
            return
        polygons=polygon_data.tobytes()
        if polygons and len(polygons)>self._polygon_capacity:
            with ExitStack() as pending:
                binding=mesh.upload_buffer(self.api,self.device,mesh.BUFFER_VERTEX,polygons,pending)
                self._polygon_owner.close()
                self._polygon_owner=pending.pop_all()
                self._polygon_buffer=binding
                self._polygon_bytes=polygons
                self._polygon_capacity=len(polygons)
        elif polygons and polygons!=self._polygon_bytes:
            mesh.write_buffer(self.api,self.device,self._polygon_buffer.buffer,polygons,cycle=True)
            self._polygon_bytes=polygons
        data = packed.tobytes()
        if data and (self._buffer is None or len(data) > self._capacity):
            with ExitStack() as pending:
                binding = mesh.upload_buffer(self.api, self.device, mesh.BUFFER_VERTEX, data, pending)
                self._owner.close()
                self._buffer, self._owner, self._bytes = binding, pending.pop_all(), data
                self._capacity = len(data)
        elif data and data != self._bytes and self._buffer is not None:
            mesh.write_buffer(self.api, self.device, self._buffer.buffer, data, cycle=True)
            self._bytes = data
        api = self.api
        lights = tuple(light for light in lighting.lights if light.intensity) if lighting is not None else ()
        ambient = tuple(lighting.ambient) if lighting is not None else (1., 1., 1.)
        values = [*ambient, float(len(lights))]
        for light in lights:
            values.extend((light.position.x - x, light.position.y - y, 1 / light.radius, light.height))
            values.extend(channel * light.intensity for channel in light.color)
            values.append(0.)
        edges = lighting.occluders if lighting else ()
        values.extend([0.] * ((MAX_LIGHTS_2D-len(lights)) * 8))
        values.extend((len(edges), 0., 0., 0.))
        for a, b in edges:
            values.extend((a.x-x, a.y-y, b.x-x, b.y-y))
        values.extend([0.] * ((MAX_OCCLUDER_EDGES-len(edges))*4))
        directional=lighting.directional if lighting else ()
        values.extend((len(directional),0.,0.,0.))
        for sun in directional:
            values.extend((sun.direction.x,sun.direction.y,sun.elevation,0.))
            values.extend(v*sun.intensity for v in sun.color)
            values.append(0.)
        light_uniform = (c.c_float * (12 + MAX_LIGHTS_2D * 8 + MAX_OCCLUDER_EDGES * 4 + 32))(*values)
        api.SDL_PushGPUFragmentUniformData(command, 0, light_uniform, c.sizeof(light_uniform))
        previous_program = previous_origin = None
        elapsed = monotonic() - self._start_time if seconds is None else seconds
        for batch in batches:
            geometry = None
            if isinstance(batch.pixels,VectorArtwork):
                geometry = self._vector(batch.pixels,batch.zoom_band)
                if geometry.binding is None:
                    continue
                if self._vector_pipeline is None and batch.material is None:
                    self._vector_pipeline=mesh.create_pipeline(api,self.device,self.window,program="vector",blend=True)
                    self._program_owner.callback(api.SDL_ReleaseGPUGraphicsPipeline,self.device,self._vector_pipeline)
                program=self._vector_pipeline
            else:
                program=self.pipeline
            if batch.material:
                key = ("vector" if geometry else "sprite", batch.material)
                if key not in self._materials:
                    self._materials[key] = mesh.create_pipeline(api, self.device, self.window,
                        program=key[0], blend=True, material=batch.material)
                program = self._materials[key]
                uniform = (c.c_float * 8)(*(batch.parameters or batch.material.parameters), elapsed, 0, 0, 0)
                api.SDL_PushGPUFragmentUniformData(command, 1, uniform, c.sizeof(uniform))
            if program != previous_program:
                api.SDL_BindGPUGraphicsPipeline(render_pass,program)
                if geometry is None:
                    api.SDL_BindGPUVertexBuffers(render_pass,0,vertices,1)
                    api.SDL_BindGPUIndexBuffer(render_pass,indices,0)
                previous_program,previous_origin=program,None
            normal_slot = geometry is None and (not batch.material or batch.material.normal_slot)
            if normal_slot:
                self._bind_image(render_pass,1,batch.normal or _FLAT_NORMAL,batch.linear)
            if batch.material:
                for slot,image in enumerate(batch.material.images,start=0 if geometry else 1+int(normal_slot)):
                    self._bind_image(render_pass,slot,image,True)
            if batch.origin != previous_origin:
                ox, oy = batch.origin
                camera_uniform = (c.c_float * 4)(x-ox, y-oy, 2*camera.zoom/w, -2*camera.zoom/hgt)
                api.SDL_PushGPUVertexUniformData(command, 0, camera_uniform, c.sizeof(camera_uniform))
                previous_origin = batch.origin
            source = batch.binding if batch.binding is not None else self._buffer
            assert source is not None
            instances = t.BufferBinding(buffer=source.buffer, offset=batch.offset)
            api.SDL_BindGPUVertexBuffers(render_pass, 1, instances, 1)
            if geometry is not None:
                assert geometry.binding is not None
                api.SDL_BindGPUVertexBuffers(render_pass,0,geometry.binding,1)
                api.SDL_DrawGPUPrimitives(render_pass,geometry.count,batch.count,0,0)
            else:
                assert isinstance(batch.pixels,TextureData)
                handle = frame_bindings[batch.pixels] if batch.pixels in frame_bindings else bindings[batch.pixels]
                texture = t.TextureSamplerBinding(texture=handle, sampler=self.samplers[batch.linear])
                api.SDL_BindGPUFragmentSamplers(render_pass, 0, texture, 1)
                if batch.polygon is not None:
                    api.SDL_BindGPUVertexBuffers(render_pass,0,self._polygon_buffer,1)
                    start,count=batch.polygon
                    api.SDL_DrawGPUPrimitives(render_pass,count,1,start,0)
                    api.SDL_BindGPUVertexBuffers(render_pass,0,vertices,1)
                else:
                    api.SDL_DrawGPUIndexedPrimitives(render_pass, 6, batch.count, 0, 0, 0)
