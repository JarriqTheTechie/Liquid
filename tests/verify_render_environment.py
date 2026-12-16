"""Native readback for authored canvas space, scrolling, light occlusion and deterministic particles."""

from base64 import b64decode
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from zlib import decompress

import engine
from engine import AssetDirectory
from engine.assets import TextureData
from engine.geometry import Color
from engine.input import Viewport
from engine.mechanic_artwork import _png
from engine.project import project_manifest
from engine.rendering2d import Rendering2D
from tests.verify_shader_materials import STUDIO
from material_preview import _capture
from material_compiler import compile_material


def samples(root, scene, driver, coords):
    w,h=128,96
    scene.viewport=Viewport(window_size=(w,h))
    capture=_capture(AssetDirectory(root),engine.SceneManager(scene),w,h,driver,[])
    png=b64decode(capture["image"].split(",")[1])
    pos=png.index(b"IDAT")
    length=int.from_bytes(png[pos-4:pos],"big")
    data=decompress(png[pos+4:pos+4+length])
    return [tuple(data[(4*w+1)*y+1+4*x:][:3]) for x,y in coords]


def verify():
    environment={
        "layers":[{"name":"Far","order":-1,"space":"world","scroll":{"x":.5,"y":1}},
                  {"name":"Front","order":3,"space":"world"},{"name":"HUD","space":"screen"}],
        "emitters":[{"name":"Sparks","position":{"x":25,"y":80},"rate":1,"lifetime":2,
                     "speed":10,"angle":0,"spread":0,"gravity":0,"size":4,"texture":"spark.png","color":"#ff0000"}],
    }
    with TemporaryDirectory() as tmp:
        root=Path(tmp)
        white=TextureData(width=1,height=1,rgba=bytes([255]*4))
        (root/"spark.png").write_bytes(b64decode(_png(white).split(",")[1]))
        # Independent placements of one texture must still batch and cull correctly after a pan.
        depth=engine.Scene()
        depth.camera2d.position=engine.Vec2(100,40)
        factors=(0,.05,.2,.5,1,1.15)
        points=[]
        for i,factor in enumerate(factors):
            x,y=12+i*18,10+i*12
            points.append((x,y))
            depth.add(engine.Sprite("spark.png",size=engine.Vec2(4,4),parallax=factor,tint=Color(0,1,0),
                transform=engine.Transform2D(position=engine.Vec2(x+100*factor,y+40*factor))))
        tiles=engine.TileLayer(engine.TileSet("spark.png",8,8,[engine.Tile(engine.AtlasRegion(0,0,1,1))]),[[1]],
            transform=engine.Transform2D(position=engine.Vec2(29,90)))
        tiles.parallax=.25
        depth.add(tiles)
        engine.save_scene(root/"depth.json",engine.SceneFile(scene=depth,assets=AssetDirectory(root)))
        restored=engine.load_scene(root/"depth.json").scene
        for driver in ("direct3d12","vulkan"):
            colors=samples(root,restored,driver,[*points,(8,84)])
            assert colors==[(0,255,0)]*len(points)+[(255,255,255)],(driver,colors)
        scene=engine.Scene(rendering2d=Rendering2D(environment))
        scene.camera2d.position=engine.Vec2(20,0)
        def sprite(canvas,x,y,color):
            scene.add(engine.Sprite("spark.png",canvas_layer=canvas,size=engine.Vec2(10,10),tint=Color(*color),
                transform=engine.Transform2D(position=engine.Vec2(x,y))))
        sprite("Far",40,24,(0,1,0));sprite("Front",70,24,(0,0,1));sprite("HUD",75,50,(1,1,0))
        scene.rendering2d.seek(1)
        for driver in ("direct3d12","vulkan"):
            colors=samples(root,scene,driver,[(30,24),(50,24),(75,50),(15,80)])
            assert colors==[(0,255,0),(0,0,255),(255,255,0),(255,0,0)],(driver,colors)
            light=engine.Scene(rendering2d=Rendering2D({
                "ambient":"#101010","lights":[{"position":{"x":22,"y":40},"radius":120}],
                "occluders":[{"points":[{"x":38,"y":10},{"x":38,"y":65}]}]}))
            light.add(engine.Sprite(white,pivot=engine.Vec2(),size=engine.Vec2(100,80)))
            center,shadow,open_area=samples(root,light,driver,[(22,40),(50,40),(24,61)])
            assert center[0]>240 and shadow[0]==16 and open_area[0]>150,(driver,center,shadow,open_area)
            normal=TextureData(width=1,height=1,rgba=bytes((255,128,128,255)))
            (root/"normal.png").write_bytes(b64decode(_png(normal).split(",")[1]))
            sun=engine.Scene(rendering2d=Rendering2D({"ambient":"#000000","directional":[{"direction":{"x":1,"y":0},"elevation":.1}]}))
            for x,flip in ((20,False),(40,True)):
                sun.add(engine.Sprite("spark.png",size=engine.Vec2(14,14),normal_map="normal.png",flip_x=flip,
                    transform=engine.Transform2D(position=engine.Vec2(x,20))))
            lit,unlit=samples(root,sun,driver,[(20,20),(40,20)])
            assert lit[0]>240 and unlit[0]<10,(driver,lit,unlit)
        folder=root/"materials";folder.mkdir()
        # A shifted sample on the left must clamp to that view, including its HUD.
        source="return sample_at(float2(1, uv.y));"
        shifted=compile_material(root,{"source":source})
        (folder/"edge.material.json").write_text(json.dumps(shifted),encoding="utf8")
        blue=compile_material(root,{"source":"return float4(0,0,color.b,1);"})
        (folder/"blue.material.json").write_text(json.dumps(blue),encoding="utf8")
        env=engine.Scene()
        env.add(engine.Sprite(white,pivot=engine.Vec2(),size=engine.Vec2(64,96),tint=Color(1,0,0)))
        env.add(engine.Sprite(white,pivot=engine.Vec2(),size=engine.Vec2(64,96),tint=Color(0,1,0),
                              transform=engine.Transform2D(position=engine.Vec2(64,0))))
        env.add(engine.FilledRect(layout=engine.ScreenLayout(width=12,height=12,tint=Color(1,1,1))))
        env.split_cameras=(engine.Camera2D(),engine.Camera2D(position=engine.Vec2(64,0)))
        env.camera2d.load_effects({"view_effects":{"left":{"effects":["materials/edge.material.json"],
            "after_hud_effects":["materials/blue.material.json"]}}})
        # White HUD becomes blue, red world becomes black, untouched right stays green.
        for driver in ("direct3d12","vulkan"):
            assert samples(root,env,driver,[(4,4),(63,48),(64,48)])==[(0,0,255),(0,0,0),(0,255,0)]
        fields=[{"name":"gain","type":"float"}]
        doc=compile_material(root,{"source":"return float4(sample_a(uv).rgb * gain, color.a);","uniforms":fields})
        doc.update(textures=["normal.png",None],parameters=[.5,0,0,0])
        (folder/"detail.material.json").write_text(json.dumps(doc),encoding="utf8")
        look=engine.Scene([engine.Sprite(white,size=engine.Vec2(30,30),pivot=engine.Vec2(),material="materials/detail.material.json")])
        for driver in ("direct3d12","vulkan"):
            value=samples(root,look,driver,[(10,10)])[0]
            assert all(abs(a-b)<=1 for a,b in zip(value,(128,64,64))),(driver,value)
        (root/"bands.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">'
            '<rect width="10" height="10" fill="#00ff00"/><rect width="5" height="10" fill="#ff0000"/></svg>',encoding="utf8")
        look=engine.Scene([engine.Sprite("bands.svg",size=engine.Vec2(30,30),pivot=engine.Vec2(),material="materials/edge.material.json")])
        for driver in ("direct3d12","vulkan"):
            assert samples(root,look,driver,[(4,12),(24,12)])==[(0,255,0),(0,255,0)]
        rigfile={"version":1,"bones":[{"id":"root"}],"parts":[{"id":"piece","bone":"root","texture":"spark.png",
            "size":{"x":12,"y":12},"material":"materials/blue.material.json"}],"clips":{}}
        (root/"cutout.json").write_text(json.dumps(rigfile),encoding="utf8")
        assigned=engine.Scene(rendering2d=Rendering2D({"hud":[{"texture":"spark.png","material":"materials/detail.material.json",
            "anchor":"BOTTOM_RIGHT","width":12,"height":12}]}))
        assigned.add(engine.CutoutRig(AssetDirectory(root),"cutout.json",transform=engine.Transform2D(position=engine.Vec2(48,45))))
        assigned.add(engine.TileLayer(engine.TileSet("spark.png",12,12,[engine.Tile(engine.AtlasRegion(0,0,1,1))]),[[1]],
                                      material="materials/blue.material.json",transform=engine.Transform2D(position=engine.Vec2(8,12))))
        for driver in ("direct3d12","vulkan"):
            values=samples(root,assigned,driver,[(14,18),(48,45),(122,90)])
            assert values[:2]==[(0,0,255),(0,0,255)] and all(abs(a-b)<=1 for a,b in zip(values[2],(128,64,64))), (driver,values)
        engine.save_scene(root/"assigned.json",engine.SceneFile(scene=assigned,assets=AssetDirectory(root)))
        assigned_again=engine.load_scene(root/"assigned.json")
        assert assigned_again.scene.rendering2d.hud[0].material=="materials/detail.material.json"
        level=engine.SceneFile(scene=scene,assets=AssetDirectory(root))
        engine.save_scene(root/"scene.json",level)
        loaded=engine.load_scene(root/"scene.json")
        assert loaded.scene.rendering2d.document==environment
        (root/"project.toml").write_text('scenes=["scene.json","assigned.json"]\nfiles=[]',encoding="utf8")
        assert {root/"spark.png",root/"normal.png",root/"cutout.json",folder/"detail.material.json",folder/"blue.material.json"} <= {
            entry.path for entry in project_manifest(root).files}
    print("Native parallax, screen canvas, occluder shadows, deterministic emitters and scene round-trip passed.")


if __name__=="__main__":
    verify()
