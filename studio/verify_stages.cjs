// Verify stage authoring through the packaged editor with an isolated project and profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { parseArgs } = require("node:util");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const { tab, workflow } = require("./verify_navigation.cjs");

const { values } = parseArgs({ options: { exe: { type: "string" }, dev: { type: "boolean" } } });
const executablePath = values.dev ? developmentExecutable() : path.resolve(values.exe ??
  path.join(__dirname, "../dist/Liquid-Windows-x64/Liquid.exe"));
const sandbox = path.join(__dirname, ".pack");
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });
const waypoints = "0,0,.25,2/3;72,0,.4;0,36,.2";
const definitions = [
  {name: "Waypoint route", kind: "waypoint-route", fields: [
    ["Position X", "x", 100], ["Position Y", "y", 70],
    ["Travel speed", "speed", 91], ["Waypoints", "waypoints", waypoints],
  ]},
  {name: "Circuit switch", kind: "puzzle-switch", fields: [
    ["Position X", "x", 96], ["Position Y", "y", 140],
  ]},
  {name: "Powered gate", kind: "puzzle-device", fields: [
    ["Position X", "x", 185], ["Position Y", "y", 128], ["Power input mode", "signalMode", "any"],
  ]},
  {name: "Turn-based tactics board", kind: "tactics-board", fields: [
    ["Position X", "x", 220], ["Position Y", "y", 45], ["Action points per turn", "actionPoints", 4],
  ]},
  {name: "Unit and initiative", kind: "tactics-unit", fields: [
    ["Position X", "x", 244], ["Position Y", "y", 60], ["Initiative", "initiative", 14],
  ]},
  {name: "Game clock and day/night", kind: "world-clock", fields: [
    ["Real seconds per game day", "daySeconds", 80],
  ]},
  {name: "Shop with stock and prices", kind: "shop", fields: [
    ["Position X", "x", 265], ["Position Y", "y", 170], ["Sales before restock", "stock", 7],
  ]},
  {name: "Timed restock", kind: "restock", fields: [["Days between restocks", "everyDays", 2]]},
  {name: "Drop-in local co-op", kind: "local-coop", fields: [["Camera (shared or split)", "camera", "split"]]},
];

function read(root, file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

async function saved(page, root, matches) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const config = read(root, "game.json");
    const roomFile = config?.levels.find(level => level.id === config.startLevel)?.path;
    const rows = roomFile && read(root, roomFile)?.mechanics?.stages;
    if (rows && matches(rows)) return rows;
    await delay(75);
  }
  assert.fail("Stage edits did not save. Studio status: " + await page.locator("footer.statusbar").innerText());
}

async function createStages(page) {
  await workflow(page, "Gameplay");
  await tab(page, "Mechanics", "Gameplay purposes").click();
  const search = field(page, "Find mechanics");
  const picker=page.locator(".rule-wide").filter({has:search});
  await search.waitFor();
  for (const definition of definitions) {
    await search.fill(definition.name);
    await picker.locator(".rule-list").getByRole("button", { name: definition.name }).click();
    await picker.getByRole("heading", { name: definition.name, exact: true }).waitFor();
    for (const [label, , value] of definition.fields) await field(picker, label).fill(String(value));
    await button(picker, "Apply mechanic").click();
  }
}

async function run() {
  fs.mkdirSync(sandbox, { recursive: true });
  const work = fs.mkdtempSync(path.join(sandbox, "verify-stages-"));
  const env = { ...process.env, STUDIO_CODEX: path.join(work, "offline.exe") };

  const args = ["--user-data-dir=" + path.join(work, "profile")];
  const name = "Stage placement proof";
  const project = path.join(work, name);
  let app, passed = false;
  try {
    app = await launchDesktop({ executablePath, env, args, timeout: 45000 });
    await app.configure(async ({files, window}, directory) => {
      await window.resize(1440, 900);
      files.open = async () => ({ canceled: false, filePaths: [directory] });
    }, work);
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(18000);
    await tab(page, "New").click();
    await button(page, "Create from Depot").click();
    await field(page, "Project name").fill(name);
    await button(page, "Choose folder").click();
    await field(page, "Room canvas").waitFor();

    await createStages(page);
    await button(page, "Save project").click();
    const rows = await saved(page, project, stages => stages.length === definitions.length);
    assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
    const byKind = new Map(rows.map(row => [row.kind, row]));
    for (const definition of definitions) {
      const actual = byKind.get(definition.kind);
      assert.ok(actual, definition.name);
      for (const [label, key, value] of definition.fields)
        assert.equal(actual[key], value, definition.name + " " + label);
    }
    assert.equal(byKind.get("puzzle-device").powerInput, byKind.get("puzzle-switch").id);
    assert.equal(byKind.get("restock").target, byKind.get("shop").id);

    await app.configure(async ({files, window}, directory) => {
      files.open = async () => ({ canceled: false, filePaths: [directory] });
    }, project);
    await button(page, "Project browser").click();
    await button(page, "Open project").click();
    await workflow(page,"Room");
    await field(page, "Room canvas").waitFor();
    const tree = page.getByRole("navigation", { name: "Room tree", exact: true });
    if (!await tree.isVisible()) await button(page, "Show room tree").click();
    const inspector = page.getByRole("complementary", { name: "Room inspector", exact: true });
    async function pick(kind) {
      const row = byKind.get(kind);
      if (!await tree.isVisible()) await button(page, "Show room tree").click();
      await button(tree, row.label ?? row.id).click();
      await inspector.waitFor();
    }
    for (const [kind, label, expected] of [
      ["waypoint-route", "Waypoints", waypoints],
      ["puzzle-device", "Power input IDs", byKind.get("puzzle-switch").id],
      ["tactics-unit", "Initiative", "14"],
      ["world-clock", "Real seconds per game day", "80"],
      ["shop", "Sales before restock", "7"],
      ["local-coop", "Camera (shared or split)", "split"],
    ]) {
      await pick(kind);
      assert.equal(await field(inspector, label).inputValue(), expected);
    }
    await pick("waypoint-route");
    const route=byKind.get("waypoint-route");
    const stop=await field(page,"Room canvas").evaluate((el,row)=>{
      const rect=el.getBoundingClientRect(),z=Number(el.dataset.viewZoom);
      return {x:rect.x+Number(el.dataset.viewX)+(row.x+row.width/2+72)*z,
        y:rect.y+Number(el.dataset.viewY)+(row.y+row.height/2)*z,z};
    },route);
    await page.mouse.move(stop.x,stop.y);await page.mouse.down();
    await page.mouse.move(stop.x+14*stop.z,stop.y+12*stop.z,{steps:4});await page.mouse.up();
    const moved=(await field(inspector,"Waypoints").inputValue()).split(";");
    assert.equal(moved[0],"0,0,.25,2/3");assert.equal(moved[2],"0,36,.2");
    const [x,y,wait]=moved[1].split(",");
    assert(Math.abs(Number(x)-86)<=1 && Math.abs(Number(y)-12)<=1);assert.equal(wait,".4");
    const speed = field(inspector, "Travel speed");
    await speed.fill("103");
    await speed.press("Tab");
    await button(page, "Save project").click();
    const edited = await saved(page, project, stages => stages.some(row => row.kind === "waypoint-route" && row.speed === 103));
    assert.deepEqual(edited.map(row => row.id), rows.map(row => row.id));
    assert.equal(edited.find(row=>row.id===route.id).waypoints,moved.join(";"));
    assert.deepEqual(errors, []);
    passed = true;
    console.log("Placed route, puzzle, tactics, world, economy, and co-op presets survived save, reopen, and inspector edit.");
  } finally {
    await app?.close();
    if (passed && path.dirname(fs.realpathSync(work)) === fs.realpathSync(sandbox))
      fs.rmSync(work, { recursive: true, maxRetries: 4 });
    else console.log("Verification workspace:", work);
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
