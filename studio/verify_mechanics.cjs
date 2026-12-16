// Drive the packaged Mechanics picker on a disposable project and Studio profile.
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

function read(root, file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

async function saved(root) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const config = read(root, "game.json");
    const roomFile = config?.levels.find(level => level.id === config.startLevel)?.path;
    const room = roomFile && read(root, roomFile);
    const rules = read(root, config?.rules ?? "rules.json");
    const recipe = rules?.rules.find(rule => rule.name === "Confirm the restart");
    if (config?.settings.sprintMultiplier === 1.8 && room?.mechanics?.enemies?.length === 2 &&
        room.mechanics.props?.length === 1 && room.mechanics.features?.length === 5 && recipe) return { room, recipe };
    await delay(75);
  }
  assert.fail("Saving did not persist the authored mechanics and Restart feedback.");
}

async function openMechanics(page) {
  await workflow(page, "Gameplay");
  await tab(page, "Mechanics", "Gameplay purposes").click();
  await field(page, "Find mechanics").waitFor();
}

async function selectMechanic(page, name) {
  await field(page, "Find mechanics").fill(name);
  await page.locator(".rule-list").getByRole("button", { name: new RegExp("^" + name + "(?:\\s|$)") }).click();
  await page.getByRole("heading", { name, exact: true }).waitFor();
}

async function findSetting(page, label) {
  await button(page, "Find command").click();
  const finder = field(page, "Find a command");
  await finder.fill(label);
  await finder.press("Enter");
  const control = field(page, label);
  await control.waitFor();
  assert.equal(await control.evaluate(element => element.ownerDocument.activeElement === element), true,
    "The finder should focus " + label + ".");
  return control;
}

async function run() {
  fs.mkdirSync(sandbox, { recursive: true });
  const work = fs.mkdtempSync(path.join(sandbox, "verify-mechanics-"));
  const env = { ...process.env, STUDIO_CODEX: path.join(work, "offline.exe") };

  const args = ["--user-data-dir=" + path.join(work, "profile")];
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
    page.setDefaultTimeout(20000);
    await tab(page, "New").click();
    await button(page, "Create from Depot").click();
    const name = "Mechanics proof";
    const project = path.join(work, name);
    await field(page, "Project name").fill(name);
    await button(page, "Choose folder").click();
    await field(page, "Room canvas").waitFor();
    await openMechanics(page);

    const apply = () => button(page, "Apply mechanic").click();
    const multiplier = field(page, "Speed multiplier");
    await selectMechanic(page, "Sprint");
    await multiplier.fill("1.8");
    await apply();
    await page.locator('details[data-task-section="Save settings as preset"] > summary').click();
    await field(page, "Preset name").fill("Quick courier");
    await button(page, "Save preset").click();
    await selectMechanic(page, "Sprint");
    await multiplier.fill("1.2");
    await apply();
    await selectMechanic(page, "Quick courier");
    assert.equal(await multiplier.inputValue(), "1.8");
    await apply();

    await selectMechanic(page, "Patrol enemy");
    await field(page, "Speed (px/s)").fill("63");
    await apply();
    await selectMechanic(page, "Push or pull an object");
    await field(page, "Push speed (px/s)").fill("82");
    await apply();
    for (const name of ["Carry and drop objects", "Conveyor belt", "Hold to interact", "Stamina",
      "Escort to destination", "Gather resources", "Lap race start and finish", "Race split gate", "Seeded room variant"]) {
      await selectMechanic(page, name);
      if (name === "Stamina") await field(page, "Stamina capacity").fill("88");
      await apply();
    }
    await selectMechanic(page, "Restart feedback");
    await apply();
    // Saving must include the recipe even while template application is still pending.
    await button(page, "Save project").click();
    const { room, recipe } = await saved(project).catch(async error => {
      const status = await page.locator("footer.statusbar").innerText();
      throw Error(error.message + " Studio status: " + status, { cause: error });
    });
    assert.equal(room.mechanics.enemies[0].behavior, "patrol");
    assert.equal(room.mechanics.enemies[0].speed, 63);
    assert.equal(room.mechanics.props[0].speed, 82);
    assert.equal(room.mechanics.enemies[1].behavior, "escort");
    assert.equal(room.mechanics.objects[0].carryable, true);
    assert.equal(room.mechanics.surfaces[0].kind, "conveyor");
    assert.equal(room.mechanics.player.stamina.capacity, 88);
    assert.deepEqual(room.mechanics.features.map(feature => feature.kind), ["hold", "resource", "race-start", "race-split", "variant"]);
    assert.equal(recipe.when.event, "run.restarted");

    await app.configure(async ({files, window}, directory) => {
      files.open = async () => ({ canceled: false, filePaths: [directory] });
    }, project);
    await button(page, "Project browser").click();
    await button(page, "Open project").click();
    await workflow(page,"Room");
    await field(page, "Room canvas").waitFor();
    const sceneTree = page.getByRole("navigation", { name: "Room tree", exact: true });
    if (!await sceneTree.isVisible()) await button(page, "Show room tree").click();
    await button(sceneTree, room.mechanics.objects[0].id).click();
    const inspector = page.getByRole("complementary", { name: "Room inspector", exact: true });
    assert.equal(await field(inspector, "Carryable").isChecked(), true);
    assert.equal(await field(inspector, "Stackable").isChecked(), false);
    await openMechanics(page);
    await selectMechanic(page, "Quick courier");
    assert.equal(await multiplier.inputValue(), "1.8", "Saved preset survives reopening.");
    const sprint = await findSetting(page, "Sprint speed multiplier");
    assert.equal(await sprint.inputValue(), "1.8", "Applied multiplier is loaded from the saved project.");
    const bounds = await findSetting(page, "Camera bounds");
    await bounds.selectOption("0");
    assert.equal(await bounds.inputValue(), "0");
    await bounds.selectOption("default");
    assert.equal(await bounds.inputValue(), "default");
    assert.deepEqual(errors, []);
    passed = true;
    console.log("Mechanics picker, custom preset reuse, and persisted room/rule data verified.");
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
