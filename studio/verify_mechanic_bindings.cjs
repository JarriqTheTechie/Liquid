// Verify project-wide mechanic controls from the picker through save, reopen, and reset.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { isDeepStrictEqual, parseArgs } = require("node:util");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const { settings, tab, workflow } = require("./verify_navigation.cjs");

const { values } = parseArgs({ options: { exe: { type: "string" }, dev: { type: "boolean" } } });
const executablePath = values.dev ? developmentExecutable() : path.resolve(values.exe ??
  path.join(__dirname, "../dist/Liquid-Windows-x64/Liquid.exe"));
const sandbox = path.join(__dirname, ".pack");
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const input = (scope, name) => scope.getByLabel(name, { exact: true });
const keyboard = scope => input(scope, "Grapple keyboard binding 1");
const gamepad = scope => input(scope, "Grapple gamepad binding 1");

async function persist(page, project, action, expected) {
  await button(page, "Save project").click();
  const file = path.join(project, "game.json");
  const deadline = Date.now() + 12000;
  let actual;
  while (Date.now() < deadline) {
    actual = JSON.parse(fs.readFileSync(file, "utf8")).mechanicBindings?.[action];
    if (isDeepStrictEqual(actual, expected)) return;
    await delay(60);
  }
  const status = await page.locator("footer.statusbar").innerText();
  assert.deepEqual(actual, expected, action + " controls did not save. Studio status: " + status);
}

async function openMechanic(page, mechanic, action) {
  await workflow(page, "Gameplay");
  await tab(page, "Mechanics", "Gameplay purposes").click();
  const picker = page.locator(".rule-wide").filter({has: input(page, "Find mechanics")});
  await input(picker, "Find mechanics").fill(mechanic);
  await picker.locator(".rule-list").getByRole("button", { name: new RegExp("^" + mechanic + "\\b") }).click();
  await picker.getByRole("heading", { name: mechanic, exact: true }).waitFor();
  const disclosure = picker.locator('details[data-task-section="Controls"]');
  await disclosure.waitFor();
  if (await disclosure.getAttribute("open") === null) await disclosure.locator("summary").click();
  return picker.getByRole("region", { name: action, exact: true });
}

async function openControls(page) {
  await settings(page, "Controls");
  await input(page, "Find a control").fill("Grapple");
  const action = page.getByRole("region", { name: "Grapple", exact: true });
  await action.waitFor();
  return action;
}

async function checkBindings() {
  fs.mkdirSync(sandbox, { recursive: true });
  const work = fs.mkdtempSync(path.join(sandbox, "verify-mechanic-bindings-"));
  const project = path.join(work, "Mechanic bindings proof");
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
    page.setDefaultTimeout(18000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await tab(page, "New").click();
    await button(page, "Create from starter").click();
    await input(page, "Project name").fill(path.basename(project));
    await button(page, "Choose folder").click();
    await input(page, "Room canvas").waitFor();

    const catalog = await page.evaluate(() => window.studio.invoke("mechanicBindingCatalog"));
    const defaults = catalog.actions.find(action => action.id === "grapple");
    assert.deepEqual(defaults?.keys, ["Q"]);
    assert(catalog.byMechanic?.grapple?.includes("grapple"), "Grappling Swing should expose the Grapple action.");
    assert(catalog.keys.some(choice => choice.id === "H"));
    assert(catalog.gamepad.some(choice => choice.id === "EAST"));

    const dodge = await openMechanic(page, "Dodge", "Dodge");
    const firstPad = input(dodge, "Dodge gamepad binding 1");
    const available = await firstPad.locator("option").evaluateAll(options => options.map(option => option.value));
    for (const id of ["LEFT_SHOULDER", "RIGHT_SHOULDER", "LEFT_TRIGGER", "RIGHT_TRIGGER", "GUIDE", "TOUCHPAD",
      "LEFT_PADDLE1", "RIGHT_PADDLE1", "LEFT_PADDLE2", "RIGHT_PADDLE2", "MISC1", "MISC2", "MISC3", "MISC4", "MISC5", "MISC6"]) {
      assert(available.includes(id), "Missing gamepad choice for Dodge: " + id);
    }
    await firstPad.selectOption({label: "Right trigger (RT / R2)"});
    await input(dodge, "Add gamepad binding for Dodge").selectOption({label: "Left trigger (LT / L2)"});
    await persist(page, project, "dodge", {gamepad: ["RIGHT_TRIGGER", "LEFT_TRIGGER"]});

    const grapple = await openMechanic(page, "Grappling swing", "Grapple");
    assert.equal(await keyboard(grapple).inputValue(), "Q");
    assert.equal(await gamepad(grapple).inputValue(), defaults.gamepad[0] ?? "");
    await button(grapple, "Press a key or button").click();
    await page.keyboard.press("Escape");
    assert.equal(await keyboard(grapple).inputValue(), "Q");
    await button(grapple, "Press a key or button").click();
    await page.keyboard.press("h");
    assert.equal(await keyboard(grapple).inputValue(), "H");
    await gamepad(grapple).selectOption("EAST");
    const shared = catalog.actions.filter(action => action.id !== "grapple" && action.keys.includes("H"));
    if (shared.length) await grapple.getByText(/Also used by/).first().waitFor();
    await persist(page, project, "grapple", { keys: ["H"], gamepad: ["EAST"] });

    const controls = await openControls(page);
    assert.equal(await keyboard(controls).inputValue(), "H");
    assert.equal(await gamepad(controls).inputValue(), "EAST");
    await app.configure(async ({files, window}, directory) => {
      files.open = async () => ({ canceled: false, filePaths: [directory] });
    }, project);
    await button(page, "Project browser").click();
    await button(page, "Open project").click();
    await page.getByRole("button",{name:"Project sidebar",exact:true}).waitFor();
    const reopenedDodge = await openMechanic(page, "Dodge", "Dodge");
    assert.equal(await input(reopenedDodge, "Dodge gamepad binding 1").inputValue(), "RIGHT_TRIGGER");
    assert.equal(await input(reopenedDodge, "Dodge gamepad binding 2").inputValue(), "LEFT_TRIGGER");
    const reopened = await openMechanic(page, "Grappling swing", "Grapple");
    assert.equal(await keyboard(reopened).inputValue(), "H");
    assert.equal(await gamepad(reopened).inputValue(), "EAST");

    await keyboard(reopened).selectOption("");
    assert.equal(await keyboard(reopened).locator("option:checked").innerText(), "Unbound");
    await persist(page, project, "grapple", { keys: [], gamepad: ["EAST"] });
    await button(reopened, "Reset Grapple controls").click();
    assert.equal(await keyboard(reopened).inputValue(), "Q");
    assert.equal(await gamepad(reopened).inputValue(), defaults.gamepad[0] ?? "");
    await persist(page, project, "grapple", undefined);

    await settings(page, "Movement");
    await input(page,"Jump speed (px/s)").fill("480");
    assert.match(await input(page,"Jump height").innerText(),/124 px · 7\.8 tiles/);

    assert.deepEqual(errors, []);
    passed = true;
    console.log("Dodge triggers persisted across reopen. Grapple keyboard and gamepad mappings saved, reopened, unbound, and reset.");
  } finally {
    await app?.close();
    if (passed && path.dirname(fs.realpathSync(work)) === fs.realpathSync(sandbox))
      fs.rmSync(work, { recursive: true, maxRetries: 4 });
    else console.log("Verification workspace:", work);
  }
}

checkBindings().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
