// Exercise the HUD editor through the packaged Windows app and a disposable room project.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {setTimeout: delay} = require("node:timers/promises");
const {parseArgs} = require("node:util");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {workflow} = require("./verify_navigation.cjs");

const {values} = parseArgs({options: {
  exe: {type: "string"}, dev: {type: "boolean"}, screenshots: {type: "string"},
}});
const button = (scope, name) => scope.getByRole("button", {name, exact: true});
const field = (scope, name) => scope.getByLabel(name, {exact: true});
const select = (scope, name) => scope.getByRole("combobox", {name: new RegExp("^" + name + "(?:\\s|$)")});
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2));

function createProject(folder) {
  fs.cpSync(path.join(__dirname, "../engine/example/depot"), folder, {recursive: true});
  const config = path.join(folder, "game.json");
  write(config, {...read(config), rules: "rules.json"});
  write(path.join(folder, "rules.json"), {
    version: 1, persistence: "session", groups: [], initial: {}, hooks: [], capabilities: [], rules: [],
    variables: [{id: "wood", name: "Wood", type: "int", scope: "project", default: 17}],
  });
  const file = path.join(folder, "levels/dispatch.json");
  const room = read(file);
  room.mechanics = {...room.mechanics, combat: {health: 5}};
  room.world2d.rendering = {
    ...room.world2d.rendering,
    ambient: "#e8ecef",
    hud: [{name: "Original", texture: "art/crate.png", anchor: "TOP_LEFT", position: {x: 32, y: 24},
      width: 35, height: 24, opacity: 0.75}],
  };
  write(file, room);
  return file;
}

async function openProject(folder, profile, errors) {
  const args = ["--user-data-dir=" + profile];
  const executablePath = values.dev ? developmentExecutable() :
    path.resolve(values.exe || path.join(__dirname, "../dist/Liquid-Windows-x64/Liquid.exe"));
  const env = {...process.env, STUDIO_CODEX: path.join(profile, "offline.exe")};

  const app = await launchDesktop({executablePath, args, env, timeout: 45000});
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => errors.push(error.message));
    await app.configure(async ({files, window}, projectPath) => {
      files.open = async () => ({canceled: false, filePaths: [projectPath]});
      await window.resizeContent(1440, 840);
    }, folder);
    await button(page, "Open project").click();
    await workflow(page,"HUD (Game Interface)");
    const editor = page.getByRole("region", {name: "HUD editor", exact: true});
    await editor.waitFor();
    return {app, editor, page};
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function addElement(editor, type, choice) {
  await button(editor, "Add element").click();
  await select(editor, "Element type").selectOption({label: type});
  if (choice) await select(editor, choice.field).selectOption(choice.value);
  await button(editor, "Add to HUD").click();
}

async function setValue(editor, name, value) {
  const input = field(editor, name);
  await input.fill(String(value));
  await input.press("Tab");
}

async function previewImage(page) {
  await button(page, "Preview camera in viewport").click();
  const image = page.getByRole("img", {name: "Rendered game camera", exact: true});
  await image.waitFor();
  await image.evaluate(img => img.decode());
  const source = await image.getAttribute("src");
  assert.match(source, /^data:image\/png/);
  await button(page, "Return to editing").click();
  await image.waitFor({state: "detached"});
  return source;
}

async function changeSize(app, page, width, height) {
  await app.configure(async ({files, window}, size) => await window.resizeContent(...size), [width, height]);
  // Windows can round a requested size by a CSS pixel at fractional display scale.
  await page.waitForFunction(([w,h]) => Math.abs(innerWidth-w)<=1 && Math.abs(innerHeight-h)<=1, [width,height]);
}

async function checkLayout(app, page, editor) {
  for (const [width, height] of [[1024, 720], [2213, 650]]) {
    await changeSize(app, page, width, height);
    const layout = await editor.evaluate(root => {
      const body = root.closest(".editor-task-body");
      body.scrollTo(0, 0);
      const frame = root.querySelector('[aria-label="HUD layout preview"]').getBoundingClientRect();
      return {
        overflow: Math.max(root.scrollWidth - root.clientWidth, body.scrollWidth - body.clientWidth),
        previewFits: frame.top >= body.getBoundingClientRect().top - 1 && frame.bottom <= body.getBoundingClientRect().bottom + 1,
      };
    });
    assert(layout.overflow <= 1, "HUD editor has horizontal overflow at " + width);
    assert(layout.previewFits, "All four corners of the HUD preview should fit in the dock at " + width);
    assert(await button(editor, "Add element").isVisible(), "Add element must remain available");
    if (values.screenshots) {
      fs.mkdirSync(values.screenshots, {recursive: true});
      await page.screenshot({path: path.join(values.screenshots, "hud-" + width + ".png")});
    }
  }
  await changeSize(app, page, 1440, 840);
}

async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "studio-hud-"));
  const folder = path.join(work, "game");
  let app;
  try {
    const file = createProject(folder);
    const originalFile = fs.readFileSync(file, "utf8");
    const original = read(file).world2d.rendering.hud[0];
    const errors = [];
    let session = await openProject(folder, path.join(work, "first-profile"), errors);
    app = session.app;
    const {page, editor} = session;
    const tree = page.getByRole("navigation", {name: "Room tree", exact: true});
    await button(tree, "station-sign").click();
    const sceneRows = await tree.getByRole("button").count();
    await button(page, "Room").click();
    await button(page.getByRole("navigation",{name:"Studio workspaces"}),"Lighting & Particles").click();
    await select(page, "Rendering object").selectOption("hud");
    await editor.waitFor();
    await button(editor, "Select Original").click();
    await button(editor, "Add element").focus();
    await page.keyboard.press("Control+d");
    assert.equal(await tree.getByRole("button").count(), sceneRows, "HUD focus must isolate world duplication");
    await page.keyboard.press("Delete");
    assert.equal(await tree.getByRole("button").count(), sceneRows, "HUD focus must isolate world deletion");
    assert.equal(await select(editor, "HUD artwork").inputValue(), original.texture);
    assert.equal(await field(editor, "Width").inputValue(), String(original.width));
    assert.equal(fs.readFileSync(file, "utf8"), originalFile, "Opening the editor must preserve existing room data");
    const originalFrame = await previewImage(page);

    await addElement(editor, "Graphic", {field: "New artwork", value: "art/parcel.png"});
    await setValue(editor, "Name", "Parcel icon");
    await select(editor, "Anchor").selectOption({label: "Top right"});
    await setValue(editor, "Inset X", 32);
    await setValue(editor, "Inset Y", 24);
    await setValue(editor, "Width", 40);
    await setValue(editor, "Height", 36);
    await setValue(editor, "Rotation", 0);
    await setValue(editor, "Opacity", 0.8);

    const handle = field(editor, "Move Parcel icon");
    await handle.locator("img").evaluate(img => img.decode());
    await handle.scrollIntoViewIfNeeded();
    const start = await handle.boundingBox();
    assert(start && start.width > 0 && start.height > 0, "Graphic must appear on the preview");
    const center = {x: start.x + start.width / 2, y: start.y + start.height / 2};
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x - 18, center.y + 12, {steps: 6});
    await page.mouse.up();
    const layout = {x: Number(await field(editor, "Inset X").inputValue()), y: Number(await field(editor, "Inset Y").inputValue())};
    assert(layout.x > 32 && layout.y > 24, "Dragging left and down increases top-right insets");

    await button(editor, "Duplicate element").click();
    await setValue(editor, "Name", "Temporary duplicate");
    await button(editor, "Select Temporary duplicate").waitFor();
    await button(editor, "Delete element").click();
    await button(editor, "Select Temporary duplicate").waitFor({state: "detached"});
    await button(editor, "Select Parcel icon").waitFor();
    await button(editor, "Select Parcel icon").focus();
    await page.keyboard.press("Control+z");
    await button(editor, "Select Temporary duplicate").waitFor();
    await page.keyboard.press("Control+Shift+z");
    await button(editor, "Select Temporary duplicate").waitFor({state: "detached"});

    await addElement(editor, "Variable counter", {field: "New variable", value: "wood"});
    await setValue(editor, "Name", "Stockpile");
    await setValue(editor, "Label", "Timber");
    assert.equal(await field(editor, "Move Stockpile").textContent(), "Timber 17");
    await button(editor, "Customize player health").click();
    await setValue(editor, "Name", "Player health");
    await setValue(editor, "Label", "Vitals");
    assert.equal(await field(editor, "Move Player health").textContent(), "Vitals 5/5");
    assert.notEqual(await previewImage(page), originalFrame, "Editing HUD elements must change the rendered camera image");
    await checkLayout(app, page, editor);
    await field(editor, "Height").fill("27");
    await page.keyboard.press("Control+s");
    for (let retry = 0; retry < 75 && !read(file).world2d.rendering.hud.some(row => row.name === "Parcel icon"); retry++)
      await delay(80);
    const saved = read(file).world2d.rendering;
    assert.equal(saved.ambient, "#e8ecef");
    assert.deepEqual(saved.hud.find(row => row.name === "Original"), original);
    const graphic = saved.hud.find(row => row.name === "Parcel icon");
    assert(graphic, "Saving via the toolbar must persist HUD changes");
    assert.deepEqual(graphic.position, layout);
    assert.equal(graphic.texture, "art/parcel.png");
    assert.equal(graphic.opacity, 0.8);
    assert.deepEqual(saved.hud.map(row => row.name), ["Original", "Parcel icon"]);
    const counter = saved.hud_labels.find(row => row.name === "Stockpile");
    const health = saved.hud_labels.find(row => row.name === "Player health");
    assert.equal(counter?.binding, "variable");
    assert.equal(counter.variable, "wood");
    assert.equal(health?.binding, "health");
    assert.equal(health.height, 27, "Ctrl+S must include the currently focused numeric edit");
    await app.close();
    app = null;

    session = await openProject(folder, path.join(work, "reopen-profile"), errors);
    app = session.app;
    await button(session.editor, "Select Stockpile").click();
    assert.equal(await select(session.editor, "Variable").inputValue(), "wood");
    assert.equal(await field(session.editor, "Label").inputValue(), "Timber");
    await button(session.editor, "Select Player health").click();
    assert.equal(await field(session.editor, "Label").inputValue(), "Vitals");
    assert.equal(await button(session.editor, "Select Temporary duplicate").count(), 0);
    await app.close();
    app = null;

    // A new project can create its first counter without a separate trip to the Rules workspace.
    const fresh = path.join(work, "fresh");
    fs.cpSync(path.join(__dirname, "../engine/example/depot"), fresh, {recursive: true});
    assert(!fs.existsSync(path.join(fresh, "rules.json")));
    session = await openProject(fresh, path.join(work, "fresh-profile"), errors);
    app = session.app;
    await button(session.editor, "Add element").click();
    await select(session.editor, "Element type").selectOption({label: "Variable counter"});
    await field(session.editor, "Variable name").fill("Iron");
    await button(session.editor, "Create and add counter").click();
    await button(session.editor, "Select Iron").waitFor();
    assert.equal(await field(session.editor, "Move Iron").textContent(), "Iron 0");
    await button(session.page, "Save project").click();
    const readLabel = () => read(path.join(fresh, "levels/dispatch.json")).world2d.rendering?.hud_labels?.find(row => row.name === "Iron");
    const rulesFile = path.join(fresh, "rules.json");
    for (let retry = 0; retry < 150 && (!fs.existsSync(rulesFile) || !readLabel()); retry++) await delay(100);
    assert(fs.existsSync(rulesFile), "The HUD variable was not saved. " + (await session.page.locator("body").innerText()).slice(-1400));
    const definition = read(rulesFile).variables.find(v => v.name === "Iron");
    assert.equal(definition?.scope, "project");
    assert.equal(definition.type, "int");
    assert.equal(definition.default, 0);
    assert.equal(readLabel()?.variable, definition.id);
    assert.equal(read(path.join(fresh, "game.json")).rules, "rules.json");
    await app.close();
    app = null;
    session = await openProject(fresh, path.join(work, "new-counter-profile"), errors);
    app = session.app;
    await button(session.editor, "Select Iron").click();
    assert.equal(await select(session.editor, "Variable").inputValue(), definition.id);
    await app.close();
    app = null;

    const campaign = path.join(work, "campaign");
    fs.cpSync(path.join(__dirname, "../engine/example/adventure"), campaign, {recursive: true});
    fs.mkdirSync(path.join(campaign, "art"), {recursive: true});
    fs.copyFileSync(path.join(folder, "art/parcel.png"), path.join(campaign, "art/emblem.png"));
    session = await openProject(campaign, path.join(work, "campaign-profile"), errors);
    app = session.app;
    await addElement(session.editor, "Graphic");
    await setValue(session.editor, "Name", "Campaign emblem");
    await button(session.page, "Save project").click();
    const campaignFile = path.join(campaign, "campaign.json");
    for (let retry = 0; retry < 75 && !read(campaignFile).rendering?.hud?.some(row => row.name === "Campaign emblem"); retry++)
      await delay(80);
    assert(read(campaignFile).rendering?.hud?.some(row => row.name === "Campaign emblem"));
    await button(session.editor, "Edit campaign screens").click();
    await field(session.page, "Screen layout").waitFor();
    assert.deepEqual(errors, []);
    console.log("HUD authoring, drag placement, undo/redo, counters, health, responsive layout, reopening and campaign screens passed.");
  } catch (error) {
    if (values.screenshots && app && app.windows().length) {
      fs.mkdirSync(values.screenshots, {recursive: true});
      const page = app.windows()[0];
      await page.screenshot({path: path.join(values.screenshots, "hud-failure.png")}).catch(() => {});
      console.error((await page.locator(".editor-task").innerText().catch(() => "")).slice(0, 1100));
    }
    throw error;
  } finally {
    if (app) await app.close();
    fs.rmSync(work, {recursive: true, force: true, maxRetries: 5});
  }
}

verify().catch(error => {console.error(error); process.exitCode = 1;});
