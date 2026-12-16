// Exercise artwork selection and adoption with a local PNG fixture and isolated Studio profile.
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
const initial = "art/parcel.png";
const replacement = "art/crate.png";
const fixture = path.resolve(__dirname, "../engine/example/depot/art/dispatch-sign.png");

function read(root, file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

async function saved(page, root, matches) {
  const deadline = Date.now() + 18000;
  while (Date.now() < deadline) {
    const config = read(root, "game.json");
    const roomFile = config?.levels.find(level => level.id === config.startLevel)?.path;
    const mechanics = roomFile && read(root, roomFile)?.mechanics;
    if (mechanics && matches(mechanics)) return mechanics;
    await delay(75);
  }
  assert.fail("The mechanic graphic did not save. Studio status: " + await page.locator("footer.statusbar").innerText());
}

async function createProp(page) {
  await workflow(page, "Gameplay");
  await tab(page, "Mechanics", "Gameplay purposes").click();
  const picker = page.locator(".rule-wide").filter({has:page.getByRole("searchbox",{name:"Find mechanics"})});
  const name = "Push or pull an object";
  await field(picker, "Find mechanics").fill(name);
  await picker.locator(".rule-list").getByRole("button", { name }).click();
  await picker.getByRole("heading", { name, exact: true }).waitFor();
  const graphic = field(picker, "Graphic");
  assert.equal(await graphic.locator("option:checked").innerText(), "Built-in graphic");
  const builtIn = await crateArtworkSignature(picker);
  await inspectExpandedGraphic(page, picker, "Built-in graphic preview", { larger: true });
  await graphic.selectOption(initial);
  await picker.getByRole("img", { name: "Graphic preview", exact: true }).waitFor();
  await picker.getByRole("img", { name: "Built-in graphic preview", exact: true }).waitFor({ state: "hidden" });
  await button(picker, "Apply mechanic").click();
  return builtIn;
}

async function crateArtworkSignature(scope) {
  const preview = scope.getByRole("img", { name: "Built-in graphic preview", exact: true });
  await preview.waitFor();
  const signature = await preview.evaluate(async image => {
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    let checksum = 2166136261;
    let warmBoard = false;
    let darkOutline = false;
    for (let offset = 0; offset < pixels.length; offset++) checksum = Math.imul(checksum ^ pixels[offset], 16777619);
    for (let offset = 0; offset < pixels.length; offset += 4) {
      const [r, g, b, a] = pixels.subarray(offset, offset + 4);
      if (a !== 255) continue;
      warmBoard ||= r === 240 && g === 170 && b === 99;
      darkOutline ||= r === 48 && g === 30 && b === 25;
    }
    return {width, height, checksum, warmBoard, darkOutline};
  });
  assert(signature.warmBoard && signature.darkOutline, "The thumbnail contains the runtime crate's board and outline colors.");
  return signature;
}

async function propInspector(page, identity) {
  const tree = page.getByRole("navigation", { name: "Room tree", exact: true });
  if (!await tree.isVisible()) await button(page, "Show room tree").click();
  await button(tree, identity).click();
  const inspector = page.getByRole("complementary", { name: "Room inspector", exact: true });
  await field(inspector, "Graphic").waitFor();
  return inspector;
}

async function previewGeometry(image) {
  return image.evaluate(async node => {
    await node.decode();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const bounds = element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return {x, y, width, height};
    };
    return {image: bounds(node), surface: bounds(node.closest(".art-image-surface")), nativeWidth: node.naturalWidth};
  });
}

async function inspectExpandedGraphic(page, owner, alt, { escape = false, larger = false } = {}) {
  const thumbnail = owner.getByRole("img", { name: alt, exact: true });
  const thumbnailBounds = await thumbnail.boundingBox();
  assert.ok(thumbnailBounds, "The starting preview is visible.");
  await button(owner, "Open graphic preview").click();
  const expanded = page.getByRole("dialog", { name: "Mechanic graphic preview", exact: true });
  const canvas = expanded.getByRole("img", { name: "Full-size graphic", exact: true });
  await canvas.waitFor();
  const fitted = await previewGeometry(canvas);
  assert(fitted.surface.width > 250 && fitted.surface.height > 200, "The expanded preview provides a usable viewing area.");
  assert(fitted.image.x >= fitted.surface.x - 1 && fitted.image.y >= fitted.surface.y - 1 &&
    fitted.image.x + fitted.image.width <= fitted.surface.x + fitted.surface.width + 1 &&
    fitted.image.y + fitted.image.height <= fitted.surface.y + fitted.surface.height + 1,
  "The expanded preview initially frames the whole image.");
  if (larger) assert(fitted.image.width > thumbnailBounds.width * 2, "The artwork grows beyond the inspector thumbnail.");

  const actualSize = button(expanded, "Actual size");
  await actualSize.click();
  const actual = await previewGeometry(canvas);
  assert.equal(await actualSize.innerText(), "100%");
  assert(Math.abs(actual.image.width - actual.nativeWidth) < 1, "Actual size uses the original pixel width.");
  await button(expanded, "Zoom in").click();
  const enlarged = await previewGeometry(canvas);
  assert(enlarged.image.width > actual.image.width * 1.15, "Zoom in enlarges the artwork.");
  await expanded.getByRole("group", { name: "Full-size graphic preview", exact: true }).press("ArrowRight");
  assert((await previewGeometry(canvas)).image.x > enlarged.image.x + 10, "Arrow keys pan the artwork.");
  await button(expanded, "Center").click();
  const centered = await previewGeometry(canvas);
  assert(Math.abs(centered.image.x - enlarged.image.x) < 1, "Center recenters at the same zoom.");
  assert(Math.abs(centered.image.width - enlarged.image.width) < 1, "Center preserves the current scale.");
  await button(expanded, "Zoom out").click();
  const reduced = await previewGeometry(canvas);
  assert(Math.abs(reduced.image.width - actual.image.width) < 1, "Zoom out restores the previous scale.");
  await button(expanded, "Fit").click();
  assert(Math.abs((await previewGeometry(canvas)).image.width - fitted.image.width) < 1, "Fit restores the framed view.");

  if (escape) await page.keyboard.press("Escape");
  else await button(expanded, "Close graphic preview").click();
  await expanded.waitFor({ state: "hidden" });
  await thumbnail.waitFor();
}

async function run() {
  fs.mkdirSync(sandbox, { recursive: true });
  const work = fs.mkdtempSync(path.join(sandbox, "verify-mechanic-graphics-"));
  const env = { ...process.env, STUDIO_CODEX: path.join(work, "offline.exe") };
  const gate = path.join(work,'continue');
  const receipt = path.join(work,'request.json');
  env.STUDIO_CODEX=require('./verification/codex_fixture.cjs').buildFixture();
  env.STUDIO_CODEX_FIXTURE=path.join(work,'fixture.json');
  fs.writeFileSync(env.STUDIO_CODEX_FIXTURE,JSON.stringify({image:fixture,receipt,waitFor:gate,model:'fixture-model',effort:'high'}));
  const args = ["--user-data-dir=" + path.join(work, "profile")];
  const name = "Mechanic graphic proof";
  const project = path.join(work, name);
  let app, passed = false;
  try {
    app = await launchDesktop({ executablePath, env, args, timeout: 45000 });
    app.files.open=async()=>({canceled:false,filePaths:[work]});
    await app.window.resize(1440,900);
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(18000);
    await tab(page, "New").click();
    await button(page, "Create from Depot").click();
    await field(page, "Project name").fill(name);
    await button(page, "Choose folder").click();
    await field(page, "Room canvas").waitFor();

    const builtIn = await createProp(page);
    await button(page, "Save project").click();
    const placed = await saved(page, project, state =>
      state.props?.length === 1 && state.graphics?.[state.props[0].id] === initial);
    const identity = placed.props[0].id;
    const originalAsset = fs.readFileSync(path.join(project, initial));

    await app.configure(async ({files, window}, directory) => {
      files.open = async () => ({ canceled: false, filePaths: [directory] });
    }, project);
    await button(page, "Project browser").click();
    await button(page, "Open project").click();
    await workflow(page,"Room");
    await field(page, "Room canvas").waitFor();
    const inspector = await propInspector(page, identity);
    const graphic = field(inspector, "Graphic");
    assert.equal(await graphic.inputValue(), initial);
    await inspectExpandedGraphic(page, inspector, "Graphic preview", { larger: true });

    await graphic.selectOption(replacement);
    await button(page, "Save project").click();
    await saved(page, project, state => state.graphics?.[identity] === replacement);
    await graphic.selectOption({ label: "Built-in graphic" });
    await button(page, "Save project").click();
    await saved(page, project, state => !state.graphics?.[identity]);
    assert.deepEqual(await crateArtworkSignature(inspector), builtIn, "Reset should display the exact same built-in crate.");

    const artFolder = path.join(project, "art");
    const originalFiles = fs.readdirSync(artFolder);
    await button(inspector, "Generate graphic").click();
    const dialog = page.getByRole("dialog", { name: "Generate mechanic graphic", exact: true });
    await field(dialog, "Artwork prompt").fill("An orange storage crate with a clear outline and transparent background.");
    await button(dialog, "Generate draft").click();
    await dialog.getByRole("status").filter({ hasText: "Generating artwork" }).waitFor();
    assert(await dialog.getByRole("progressbar",{name:"Asset generation progress"}).isVisible());
    fs.writeFileSync(gate,"continue");
    const preview = dialog.getByRole("img", { name: "Generated graphic preview", exact: true });
    await preview.waitFor();
    await preview.evaluate(image => image.decode());
    await inspectExpandedGraphic(page, dialog, "Generated graphic preview", { escape: true });
    assert.deepEqual(fs.readdirSync(artFolder), originalFiles, "Preview should remain an unapplied draft.");
    assert.equal(await graphic.locator("option:checked").innerText(), "Built-in graphic");
    await button(dialog, "Use generated graphic").click();
    await dialog.waitFor({ state: "hidden" });
    const adoptedChoice = await graphic.inputValue();
    assert.match(adoptedChoice, /^art\/[^.].*\.png$/i);
    assert.notEqual(adoptedChoice, initial);
    assert.notEqual(adoptedChoice, replacement);
    await button(page, "Save project").click();
    await saved(page, project, state => state.graphics?.[identity] === adoptedChoice);
    assert.deepEqual(fs.readFileSync(path.join(project, adoptedChoice)).subarray(0, 8),
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    assert.deepEqual(fs.readFileSync(path.join(project, initial)), originalAsset);
    assert.equal(JSON.parse(fs.readFileSync(receipt,"utf8")).model,"fixture-model");
    assert.deepEqual(errors, []);
    passed = true;
    console.log("Built-in crate artwork, expanded preview, PNG selection and reset, save/reopen, and fixture adoption verified.");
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
