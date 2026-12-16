const {tab, workflow, projectAction, animationAsset} = require("./verify_navigation.cjs");
// Exercise the shipped editor and standalone runtime on a disposable copy of Orbital Deco.
const assert = require("node:assert/strict");
const {execFile} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {promisify} = require("node:util");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');

async function verify(exe, original) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "orbital-studio-"));
  const project = path.join(work, "editable"), output = path.join(work, "export");
  const env = {...process.env, STUDIO_CODEX:path.join(work,"offline.exe")};

  fs.cpSync(original, project, {recursive:true});
  const hood = "art/keeper-hood.svg", rig = "rigs/seedkeeper.json";
  const sourceRig = () => JSON.parse(fs.readFileSync(path.join(project,rig),"utf8"));
  const tracks = sourceRig().clips.walk.tracks;
  const bone = Object.keys(tracks).find(name => /thigh|hip/i.test(name) && tracks[name][0].time === 0);
  assert(bone,"The keeper's walking cycle must animate its legs");
  const rotation = (tracks[bone][0].rotation_degrees || 0) + 9;
  let app;
  try {
    const args = ["--user-data-dir="+path.join(work,"profile")];
    app = await launchDesktop({executablePath:exe || developmentExecutable(),args,env});
    await app.configure(async ({files, window},{project,output}) => {
      files.open = async () => ({canceled:false,filePaths:[project]});
      files.save = async () => ({canceled:false,filePath:output});
    },{project,output});
    const page = await app.firstWindow(), errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    const button = name => page.getByRole("button",{name,exact:true});
    const field = name => page.getByLabel(name,{exact:true});
    async function open(){
      await button("Open project").click();
      await page.getByRole("button",{name:"Project sidebar",exact:true}).waitFor();
      await page.waitForFunction(()=>document.querySelector("main").dataset.artProfile==="vector");
    }
    async function hoodLayer(){
      await workflow(page, "Art");
      await tab(page, "Adjust").click();
      await page.getByRole("combobox",{name:"Project artwork",exact:true}).selectOption(hood);
      await page.getByRole("combobox",{name:/^SVG layer/}).selectOption({label:"hood-shell · path"});
    }
    await open();
    await hoodLayer();
    const transform = field("Layer transform");
    assert(!await transform.isVisible());
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox",{name:"Find a command"}).fill("Layer transform");
    await page.keyboard.press("Enter");
    assert(await transform.evaluate(el=>el===document.activeElement));
    const initial = await field("Fill").inputValue();
    await field("Fill").fill("#ff00ff");
    await field("Fill").press("Tab");
    await button("Undo layer edit").click();
    assert.equal(await field("Fill").inputValue(),initial);
    await button("Redo layer edit").click();
    await button("Save SVG").click();
    await page.waitForFunction(async hood => (await window.studio.invoke("readVector",{target:hood})).source.includes("#ff00ff"),hood);
    await workflow(page, "Build");
    await animationAsset(page,"courier");
    await tab(page,"Motion").click();
    await button("walk").click();
    await field("Bone").selectOption(bone);
    if(!await field("Edit pose").isVisible())await page.getByLabel("Pose transforms",{exact:true}).click();
    await field("Edit pose").selectOption("clip");
    await field("Rotation (degrees)").fill(String(rotation));
    await field("Rotation (degrees)").press("Tab");
    await page.keyboard.press("Control+s");
    await page.getByTitle("Save project (Ctrl+S)",{exact:true}).waitFor();
    assert.equal(sourceRig().clips.walk.tracks[bone][0].rotation_degrees,rotation);
    await page.getByTitle("Project browser").click();
    await open();
    await hoodLayer();
    assert.equal(await field("Fill").inputValue(),"#ff00ff");
    await workflow(page, "Build");
    await projectAction(page,"Check & Export");
    await page.getByRole("button",{name:"Export Windows game",exact:true}).click({timeout:120000});
    await page.locator(".studio-status-text").filter({hasText:/Game exported/}).waitFor({timeout:120000});
    assert(fs.existsSync(path.join(output,"Launch.cmd")) && !fs.existsSync(path.join(output,"game",".studio")));
    const runtime=path.join(output,"runtime","python.exe"), cwd=path.join(output,"game");
    const shot=path.join(work,"edited-keeper.png"), run=promisify(execFile);
    await run(runtime,["-B","main.py","--shot","intake","--capture",shot,"--capture-zoom","4","--frames","2","--mute"],{cwd,env,timeout:90000});
    const confirm = [
      "import sys, pathlib, engine",
      "from main import Lumenwake",
      "from engine.assets import load_png",
      "g=Lumenwake(save_directory=pathlib.Path(sys.argv[3]),resume=False)",
      "actor=g.game.player; assert isinstance(actor,engine.CutoutRig)",
      "actor.play('walk'); actor.seek(0)",
      "assert abs(actor.bones[sys.argv[1]].rotation_degrees-float(sys.argv[2])) < 1e-6",
      "buf=load_png(sys.argv[4]).rgba",
      "assert sum(r>228 and g<22 and b>228 for r,g,b in zip(buf[0::4],buf[1::4],buf[2::4]))>15, 'Recolored hood missing in GPU capture'",
    ].join("\n");
    await run(runtime,["-B","-c",confirm,bone,String(rotation),path.join(work,"saves"),shot],{cwd,env});
    assert.deepEqual(errors,[]);
    console.log("Packaged Studio recolored hood-shell, edited a walk key, reopened, and exported. Native rendering and playback verified both edits.");
  } finally {
    if(app) await app.close();
    fs.rmSync(work,{recursive:true,force:true,maxRetries:3});
  }
}
const [executable, project] = process.argv.slice(2);
assert(executable && project, "Pass a Studio executable or --dev and a vector project.");
verify(executable==="--dev" ? undefined : path.resolve(executable),path.resolve(project)).catch(e=>{console.error(e);process.exitCode=1;});
