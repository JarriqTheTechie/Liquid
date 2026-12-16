// Run with --dev after building the renderer, or --exe PATH for an unpacked Studio release.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parseArgs } = require("node:util");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const { tab, workflow, projectAction } = require("./verify_navigation.cjs");

const { values } = parseArgs({options: {dev: {type:"boolean"}, exe: {type:"string"}}});
const roomID = "signal-workshop";
const button = (page, name) => page.getByRole("button", {name, exact:true});
const field = (page, name) => page.getByLabel(name, {exact:true});
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));

async function expand(page, name) {
  const summary = page.locator("summary").filter({hasText:name}).first();
  if (!await summary.evaluate(el => el.parentElement.open)) await summary.click();
}

async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "studio-signal-workshop-"));
  const destination = path.join(work, "exported");
  const env = {...process.env, STUDIO_RULE_SAVE_DIR: path.join(work, "saves")};
  const args = ["--user-data-dir=" + path.join(work, "profile")];
  const executablePath = values.dev ? developmentExecutable() : path.resolve(values.exe ||
    path.join(__dirname, "../dist/Liquid-Windows-x64/Liquid.exe"));
  const app = await launchDesktop({executablePath, env, args, timeout:45000});
  let passed = false;
  try {
    await app.configure(({files}, locations) => {
      files.open = async () => ({canceled:false, filePaths:[locations[0]]});
      files.save = async () => ({canceled:false, filePath:locations[1]});
    }, [work, destination]);
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const errors=[];
    page.on("pageerror", error=>{errors.push(error.message);console.error(error);});
    await tab(page,"New").click();
    await button(page, "Create action adventure").click();
    await field(page,"Start with").selectOption("example");
    const projectName = "Workshop proof";
    await field(page, "Project name").fill(projectName);
    await button(page, "Choose folder").click();
    const canvas = field(page, "Room canvas");
    await canvas.waitFor({timeout:45000});
    const project = path.join(work, projectName);
    const storyFile = path.join(project, "story.json");
    const original = read(storyFile);
    assert.equal(read(path.join(project,"game.json")).startLevel, "platform");

    // The isolated room can be playtested without editing the campaign's starting room.
    await workflow(page, "Playtest");
    await tab(page, "Run", "Playtest purposes").click();
    await field(page, "Play target").selectOption("room:" + roomID);
    await button(page, "Play Signal Workshop").click();
    await page.getByTitle("Stop playtest", {exact:true}).waitFor();
    await button(page, "Stop").click();
    await workflow(page, "Build");
    await tab(page, "Rooms", "Room purposes").click();
    await page.getByRole("navigation",{name:"Room tree"}).getByRole("button", {name:"Signal Workshop",exact:true}).click();
    const roomPlay = page.getByRole("complementary",{name:"Room inspector"}).getByRole("button",{name:"Play Signal Workshop",exact:true});
    await roomPlay.click();
    await page.getByTitle("Stop playtest", {exact:true}).waitFor();
    assert(await roomPlay.isDisabled());
    await button(page, "Stop").click();
    await tab(page, "Room settings", "Room purposes").click();
    await expand(page, "Path crossings");
    await page.getByTitle("Fit room", {exact:true}).click();
    const box = await canvas.boundingBox();
    const clickMap = (x, y) => canvas.click({position:{x: Math.round(box.width*x), y: Math.round(box.height*y)}});
    const crossings = field(page, "Crossing");
    const initialCrossings = await crossings.locator("option").count();
    await button(page, "Place crossing").click();
    await clickMap(.38, .59);
    await clickMap(.42, .49);
    assert.equal(await crossings.locator("option").count(), initialCrossings + 1);
    await button(page, "Undo").click();
    assert.equal(await crossings.locator("option").count(), initialCrossings);
    await button(page, "Redo").click();
    assert.equal(await crossings.locator("option").count(), initialCrossings + 1);
    await crossings.selectOption({index:initialCrossings});
    await field(page,"Crossing label").fill("Cross service stairs");
    await button(page,"Preview crossing").click();

    await expand(page,"Targets and pickups");
    await button(page,"Place target").click();
    await clickMap(.72,.40);
    const target = field(page, "Target");
    await target.selectOption({index:await target.locator("option").count()-1});
    await field(page,"Target health").fill("5");
    await field(page,"Target path").selectOption("far");
    await button(page,"Place ammo pickup").click();
    await clickMap(.57,.58);
    const pickup = field(page,"Ammo pickup");
    await pickup.selectOption({index:await pickup.locator("option").count()-1});
    await field(page,"Ammo amount").fill("4");
    await workflow(page,"Gameplay");
    await tab(page,"Combat","Gameplay purposes").click();
    await tab(page,"Weapons","Combat editors").click();
    await field(page,"Weapon").selectOption("signal-flash");
    await page.getByRole("spinbutton", {name:"Damage", exact:true}).fill("2");
    await button(page,"Save project").click();
    await require('./verification/tauri.cjs').until(
      ()=>read(storyFile).shooter.weapons["signal-flash"].damage===2,"Weapon edit was not saved");
    const saved = read(storyFile);
    const settings = saved.rooms[roomID];
    assert.equal(saved.shooter.weapons["signal-flash"].damage,2);
    assert.equal(settings.depth.crossings.length,original.rooms[roomID].depth.crossings.length+1);
    const added = settings.depth.crossings.find(c=>c.label==="Cross service stairs");
    assert(added && added.near.x!==added.far.x && added.near.y!==added.far.y);
    assert(settings.shooting.targets.some(t=>t.health===5 && t.path==="far"));
    assert(settings.shooting.pickups.some(p=>p.amount===4));

    await workflow(page,"Playtest");
    await tab(page,"Run","Playtest purposes").click();
    await button(page,"Run checks").click();
    await page.getByText(/All \d+ checks passed/).waitFor();
    await projectAction(page,"Check & Export");
    await page.getByRole("button",{name:"Export Windows game",exact:true}).click();
    await button(page,"Open exported folder").click({timeout:120000});
    await require("./verification/explorer.cjs").assertSelected(path.join(destination,"Launch.cmd"));
    assert.deepEqual(read(path.join(destination,"game","story.json")), saved);
    const smoke = spawnSync(process.env.ComSpec || "cmd.exe", ["/d","/c","Launch.cmd","--smoke","--mute","--level",roomID],
      {cwd:destination,env,windowsHide:true,encoding:"utf8",timeout:45000});
    assert.equal(smoke.status,0,smoke.stderr || smoke.error?.message);
    assert.deepEqual(errors,[]);
    passed = true;
    console.log("Verified Signal Workshop placement, undo/redo, saved weapon settings, room playtest and exported game launch.");
  } finally {
    await app.close();
    if (passed && path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir()))
      fs.rmSync(work, {recursive:true,maxRetries:4});
    else console.log("Verification workspace:", work);
  }
}

verify().catch(error=>{console.error(error);process.exitCode=1;});
