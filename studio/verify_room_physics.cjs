// Open a disposable Depot in the installed Studio (use --dev for the development renderer).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {setTimeout:delay} = require("node:timers/promises");
const {parseArgs} = require("node:util");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {sidebarTab} = require('./verify_navigation.cjs');

const {values}=parseArgs({options:{dev:{type:"boolean"},exe:{type:"string"}}});
const repo=path.resolve(__dirname,"..");
const executable=values.dev?developmentExecutable():path.resolve(values.exe??path.join(repo,"dist/Liquid-Windows-x64/Liquid.exe"));
const button=(scope,name)=>scope.getByRole("button",{name,exact:true});
const field=(scope,name)=>scope.getByLabel(name,{exact:true});

async function verify() {
  const work=fs.mkdtempSync(path.join(os.tmpdir(),"studio-room-physics-"));
  const project=path.join(work,"Depot");
  const resources=path.join(path.dirname(executable),"resources");
  fs.cpSync(values.dev?path.join(repo,"engine/example/depot"):path.join(resources,"templates/depot"),project,{recursive:true});
  const file=path.join(project,"levels/dispatch.json"), read=()=>JSON.parse(fs.readFileSync(file,"utf8"));
  const fixture=read(), world=fixture.world2d;
  const node=(doc,name)=>doc.world2d.entities.find(entity=>entity.name===name);
  const parent=node(fixture,"station-sign"), child=node(fixture,"fixture-1");
  world.transforms[parent.transform]={position:{x:80,y:44}};
  world.transforms[child.transform]={parent:parent.transform,position:{x:12,y:24}};
  node(fixture,"fixture-3").transform=node(fixture,"fixture-2").transform;
  fs.writeFileSync(file,JSON.stringify(fixture));
  const env={...process.env,STUDIO_RULE_SAVE_DIR:path.join(work,"saves")};

  const args=["--user-data-dir="+path.join(work,"profile")];
  const app=await launchDesktop({executablePath:executable,env,args});
  let passed=false;
  try {
    await app.configure(async ({files, window},root)=>{
      await window.resizeContent(1400,820);
      files.open=async()=>({canceled:false,filePaths:[root]});
    },project);
    const page=await app.firstWindow(),errors=[];
    page.setDefaultTimeout(15000);
    page.on("pageerror",error=>errors.push(error.message));
    const tree=page.getByRole("navigation",{name:"Room tree"});
    const inspector=page.getByRole("complementary",{name:"Room inspector"});
    const canvas=field(page,"Room canvas");
    const select=async name=>{await sidebarTab(page,"Hierarchy");await button(tree,name).click();};
    const open=async()=>{await button(page,"Open project").click();await canvas.waitFor();};
    const reopen=async()=>{await button(page,"Project browser").click();await open();};
    const change=async(name,value)=>{const input=field(inspector,name);await input.fill(String(value));await input.press("Enter");};
    const save=async predicate=>{
      await button(page,"Save project").click();
      for(let attempt=0;attempt<80;attempt++) {if(predicate(read())) return;await delay(100);}
      assert.fail("Expected edit was not saved to "+file);
    };
    const hierarchy=(doc,x)=>{
      const p=node(doc,"station-sign"), c=node(doc,"fixture-1"),t=doc.world2d.transforms;
      return t[c.transform].parent===p.transform && Math.abs(t[p.transform].position.x-x)<.6 &&
        t[c.transform].position.x===12 && Math.abs(t[p.transform].position.x+t[c.transform].position.x-(x+12))<.6;
    };
    await open();
    await select("station-sign");await change("Position X",120);
    await save(doc=>hierarchy(doc,120));await reopen();
    await select("fixture-1");assert.equal(await field(inspector,"Position X").inputValue(),"12");
    await select("station-sign");await change("Position X",80);await save(doc=>hierarchy(doc,80));
    await page.getByTitle("Fit room",{exact:true}).click();
    const bounds=await canvas.boundingBox();
    const zoom=Math.min(3,(bounds.width-38)/fixture.width,(bounds.height-48)/fixture.height);
    // The sign's left half is clear of the child and the station furniture.
    const x=bounds.x+(bounds.width-fixture.width*zoom)/2+64*zoom;
    const y=bounds.y+(bounds.height-fixture.height*zoom)/2+44*zoom;
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+40*zoom,y,{steps:8});await page.mouse.up();
    await save(doc=>hierarchy(doc,120));await reopen();
    await select("station-sign");await select("fixture-2");await change("Position X",100);
    await save(doc=>node(doc,"fixture-2").transform!==node(doc,"fixture-3").transform &&
      doc.world2d.transforms[node(doc,"fixture-3").transform].position.x===world.transforms[node(fixture,"fixture-3").transform].position.x);
    const collision=inspector.locator('details[data-task-section="Collision"]');
    const showCollision=async()=>{if(!await collision.evaluate(el=>el.open)) await collision.locator("summary").click();};
    await select("Player");await showCollision();await button(inspector,"Edit character body").click();
    await change("Width",16);await change("Collider X",3);
    await select("station-sign");await showCollision();await button(inspector,"Add trigger").click();
    await field(inspector,"Collision shape").selectOption("circle");await change("Radius",10);
    await inspector.getByText("Advanced collision settings",{exact:true}).click();
    await change("Collision layer",2**40+2);await change("Collision mask",-1);
    await inspector.getByRole("group",{name:"Object belongs to"}).getByLabel("Triggers").check();
    await inspector.getByRole("group",{name:"Collides with"}).getByLabel("Triggers").uncheck();
    await save(doc=>doc.world2d.colliders?.some(row=>row.sensor && row.shape.radius===10 && row.layer===2**40+6 && row.mask===-5));
    await reopen();await select("station-sign · Trigger 2");
    assert.equal(await field(inspector,"Radius").inputValue(),"10");
    await page.getByTitle("Fit room",{exact:true}).click();
    {
      const b=await canvas.boundingBox(), scale=Math.min(3,(b.width-38)/fixture.width,(b.height-48)/fixture.height);
      const x=b.x+b.width/2+(120-fixture.width/2)*scale, y=b.y+b.height/2+(44-fixture.height/2)*scale;
      await page.mouse.move(x+10*scale,y+10*scale);await page.mouse.down();
      await page.mouse.move(x+20*scale,y+20*scale,{steps:5});await page.mouse.up();
      assert(Math.abs(Number(await field(inspector,"Radius").inputValue())-15)<1);
      await button(page,"Undo").click();
      assert.equal(await field(inspector,"Radius").inputValue(),"10");
      await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+8*scale,y,{steps:6});await page.mouse.up();
      await save(doc=>{
        const collider=doc.world2d.colliders.find(c=>c.sensor);
        if(!collider)return false;
        const pose=doc.world2d.transforms[collider.transform];
        return hierarchy(doc,120)&&pose.parent===node(doc,"station-sign").transform&&Math.abs((pose.position?.x??0)-8)<.6;
      });
      await reopen();await select("station-sign · Trigger 2");
      assert.ok(Math.abs(Number(await field(inspector,"Collider X").inputValue())-8)<.6);
    }
    await select("station-sign");await button(inspector,"Save branch as reusable scene").click();
    await sidebarTab(page,"Files");
    const assetFile="scenes/station-sign.scene.json",asset=page.getByRole("region",{name:"Files & Sprites"});
    await button(asset,assetFile).waitFor();
    const branch=readBranch();
    function readBranch(){return JSON.parse(fs.readFileSync(path.join(project,assetFile),"utf8"));}
    assert.deepEqual(branch.world2d.entities.map(node=>node.name),["station-sign","fixture-1"]);
    assert.equal(branch.world2d.colliders.length,1);
    await select("Sorting Office");await sidebarTab(page,"Files");await button(asset,assetFile).click();await button(asset,"Place").click();
    await canvas.click({position:{x:(await canvas.boundingBox()).width/2,y:(await canvas.boundingBox()).height/2}});
    await field(inspector,"Instance member").selectOption("fixture-1");
    await change("Instance opacity",.6);
    await button(page,"Save project").click();
    const roomFile=path.join(project,"levels/sorting.json");
    const placed=()=>JSON.parse(fs.readFileSync(roomFile)).world2d.entities.find(node=>node.kind==="scene_instance");
    for(let i=0;i<60&&!placed();i++)await delay(100);
    const instance=placed();assert.equal(instance?.scene_asset,assetFile);
    assert.equal(instance.overrides["fixture-1"].opacity,.6);
    await button(inspector,"Edit reusable scene source").click();
    await field(inspector,"Position X").waitFor();
    await change("World width",122);await save(doc=>node(doc,"station-sign").size.x===122);
    await button(inspector,"Update reusable scene").click();
    for(let i=0;i<60&&readBranch().world2d.entities[0].size.x!==122;i++)await delay(100);
    assert.equal(readBranch().world2d.entities[0].size.x,122);
    // The disposable game's update supplies deterministic movement. Observe the actual Studio-spawned native
    // window for several fixed ticks, including the production contact label and submitted scene geometry.
    const entry=path.join(project,"main.py"), witness=path.join(project,"contact-playtest.json");
    const mainSource=fs.readFileSync(entry,"utf8"), guard='if __name__ == "__main__":';
    assert.ok(mainSource.includes(guard));
    fs.writeFileSync(entry,mainSource.replace(guard,`if __name__ == "__main__":
    import os, json
    from engine.physics_debug2d import ContactInspector
    if os.environ.get("STUDIO_PHYSICS_DEBUG_ACTOR") == "player":
        real_open, real_draw = Depot._open, ContactInspector.draw
        def open_probe(self, *args, **kwargs):
            room = real_open(self, *args, **kwargs)
            scene = room.scene
            area = next(c for c in scene.collision2d.colliders if c.sensor and c.entity.name == "station-sign")
            center = area.transform.transform_point(Vec2())
            wall = scene.add(engine.Transform2D(position=center+Vec2(18,0)), name="Probe wall")
            scene.add_collider(wall, engine.Box2D(4,32), layer=2, mask=1)
            self.controller.teleport(center)
            update = scene.on_update
            def move_into_wall(seconds):
                update(seconds)
                self.controller.move(Vec2(600,0), seconds)
            scene.on_update = move_into_wall
            return room
        def inspect_frame(self):
            real_draw(self)
            if "Probe wall" in self.label.text and "Trigger station-sign" in self.label.text:
                self.probe_frames = getattr(self,"probe_frames",0)+1
                if self.probe_frames == 4:
                    assert self.label in self.scene.objects and self.lines[0] in self.scene.objects
                    Path("contact-playtest.json").write_text(json.dumps({"text":self.label.text,"lines":self.count}))
                    engine.request_quit()
        Depot._open, ContactInspector.draw = open_probe, inspect_frame
`));
    await select("Player");await showCollision();await button(inspector,"Play with contact overlay").click();
    for(let i=0;i<250&&!fs.existsSync(witness);i++)await delay(100);
    assert.ok(fs.existsSync(witness),"Native contact overlay did not reach its collision witness: "+(await page.locator("body").innerText()).slice(-1500));
    const contact=JSON.parse(fs.readFileSync(witness));
    assert.match(contact.text,/player.*Layer\/mask.*Probe wall \(-1\.00/);assert.ok(contact.lines>12);
    fs.writeFileSync(entry,mainSource);
    const python=values.dev?path.join(repo,".venv/Scripts/python.exe"):path.join(resources,"runtime/python.exe");
    const check=spawnSync(python,["-B","-c",`
import os,sys
sys.path.insert(0,os.getcwd())
if sys.argv[1]: sys.path.insert(0,sys.argv[1])
import engine
from main import Depot
game=Depot(resume=False)
body=game.controller.collider
assert body.character_root is game.player.transform and body.shape.width==16
sign=game.scene.get(game.scene.entity("station-sign"))
child=game.scene.get(game.scene.entity("fixture-1"))
assert abs(sign.transform.transform_point(engine.Vec2()).x-120)<.6
assert abs(child.transform.transform_point(engine.Vec2()).x-132)<.6
where=sign.transform.transform_point(engine.Vec2())
game.controller.teleport(where)
assert game.player.transform.transform_point(engine.Vec2())==where
assert body.transform.transform_point(engine.Vec2())==where+engine.Vec2(3,0)
events=game.scene.collision2d.step_sensors()
assert any(e.sensor.entity.name=="station-sign" and e.other is body and e.entered for e in events), events
game.controller.teleport(game.room.spawn)
assert any(not e.entered and e.sensor.entity.name=="station-sign" for e in game.scene.collision2d.step_sensors())
game.controller.move(engine.Vec2(30,0),.1)
assert game.player.transform.transform_point(engine.Vec2())==game.room.spawn+engine.Vec2(3,0)
assert body.transform.transform_point(engine.Vec2())==game.room.spawn+engine.Vec2(6,0)
room,_=game.project.open("sorting")
root=room.scene.get(room.scene.entity(sys.argv[2]))
child=room.scene.get(room.scene.entity(sys.argv[2]+".fixture-1"))
assert root.size.x==122 and child.transform.parent is root.transform and child.opacity==.6
assert game.scene.get(game.scene.entity("fixture-1")).opacity!=.6
assert child.transform.transform_point(engine.Vec2())==root.transform.transform_point(engine.Vec2())+engine.Vec2(12,24)
assert any(c.entity.name==sys.argv[2] and c.sensor for c in room.scene.collision2d.colliders)
from pathlib import Path
from engine.project import project_manifest
m=project_manifest(Path.cwd())
assert m.complete and any(f.path.name=="station-sign.scene.json" for f in m.files)
`,values.dev?repo:"",instance.name],{cwd:project,env,encoding:"utf8",windowsHide:true,timeout:30000});
    assert.equal(check.status,0,check.stderr||check.error?.message);
    assert.deepEqual(errors,[]);passed=true;
    console.log("Depot parent and trigger drags, save/reopen, native contact playtest normals and overlaps, and cross-room reusable scenes with local overrides verified.");
  }finally{await app.close();if(passed)fs.rmSync(work,{recursive:true,force:true});else console.error("Fixture:",work);}
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
