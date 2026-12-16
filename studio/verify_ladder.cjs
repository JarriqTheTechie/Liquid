// Verify Bellhop's built-in ladder in the picker, expanded preview, inspector, and Scene.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { parseArgs } = require("node:util");
const {launchDesktop} = require('./verification/desktop.cjs');
const { tab, workflow } = require("./verify_navigation.cjs");

const { values } = parseArgs({ options: { exe: { type: "string" } } });
const executablePath = path.resolve(values.exe ??
  path.join(__dirname, "../dist/Liquid-Windows-x64/Liquid.exe"));
const sandbox = path.join(__dirname, ".pack");
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });
const read = (root, file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const placement = { x: 74, y: 96, width: 18, height: 96, speed: 91 };

async function savedLadder(page, project, file, stageCount) {
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    const room = read(project, file);
    const ladder = room.mechanics?.stages?.find(row => row.kind === "ladder");
    if (ladder && (stageCount === undefined || room.mechanics.stages.length === stageCount)) return {room, ladder};
    await delay(50);
  }
  assert.fail("Climbable ladder did not save. Studio status: " + await page.locator("footer.statusbar").innerText());
}

async function verifyGraphic(scope) {
  const thumb = scope.getByRole("img", { name: "Built-in graphic preview", exact: true });
  await thumb.waitFor();
  const source = await thumb.evaluate(async element => {
    await element.decode();
    return element.currentSrc;
  });
  await button(scope, "Open graphic preview").click();
  const dialog = scope.getByRole("dialog", { name: "Mechanic graphic preview", exact: true });
  await dialog.waitFor();
  const full = dialog.getByRole("img", { name: "Full-size graphic", exact: true });
  await full.waitFor();
  const pixels = await full.evaluate(async image => {
    await image.decode();
    const {naturalWidth, naturalHeight} = image;
    const canvas = document.createElement("canvas");
    canvas.width = 4 * naturalWidth;
    canvas.height = 4 * naturalHeight;
    const context = canvas.getContext("2d");
    context.imageSmoothingEnabled = false;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const amber = (x, y) => {
      const i = 4 * (y * canvas.width + Math.floor(x * canvas.width));
      return data[i + 3] > 240 && data[i] > 190 && data[i + 1] > 110 && data[i + 2] < 170;
    };
    let rungs = 0, previous = false, left = 0, right = 0;
    for (let y = 0; y < canvas.height; y++) {
      const current = amber(.5, y);
      if (current && !previous) rungs++;
      previous = current;
      if (amber(.18, y)) left++;
      if (amber(.79, y)) right++;
    }
    return {src: image.currentSrc, width: naturalWidth, height: naturalHeight, rungs,
      left: left / canvas.height, right: right / canvas.height};
  });
  assert.equal(pixels.src, source, "Expanded preview should use the thumbnail artwork.");
  assert.deepEqual([pixels.width, pixels.height], [placement.width, placement.height]);
  assert(pixels.rungs >= 7 && pixels.rungs <= 9 && pixels.left >= .8 && pixels.right >= .8,
    "The decoded built-in image should have continuous rails and distinct rungs. " +
    JSON.stringify({rungs: pixels.rungs, left: pixels.left, right: pixels.right}));
  await button(dialog, "Close graphic preview").click();
  await dialog.waitFor({ state: "detached" });
  return source;
}

async function ladderPixels(canvas, room, ladder) {
  return canvas.evaluate(async (element, geometry) => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const {width, height} = element.getBoundingClientRect();
    const {roomWidth, roomHeight, x, y, ladderWidth, ladderHeight} = geometry;
    // Match the normal room-fit projection so we sample the authored world position.
    const scale = Math.max(.08, Math.min((width - 38) / roomWidth, (height - 48) / roomHeight, 3));
    const originX = (width - roomWidth * scale) / 2;
    const originY = (height - roomHeight * scale) / 2;
    const dpr = devicePixelRatio;
    const ctx = element.getContext("2d");
    const left = Math.floor((originX + x * scale) * dpr) - 2;
    const top = Math.floor((originY + y * scale) * dpr) - 2;
    const span = Math.ceil(ladderWidth * scale * dpr) + 4;
    const length = Math.ceil(ladderHeight * scale * dpr) + 4;
    const pixels = ctx.getImageData(left, top, span, length).data;
    const amberAt = (offsetX, offsetY) => {
      const px = Math.floor((originX + (x + offsetX) * scale) * dpr) - left;
      const py = Math.floor((originY + (y + offsetY) * scale) * dpr) - top;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const index = 4 * ((py + dy) * span + px + dx);
          if (Math.abs(pixels[index] - 215) < 6 && Math.abs(pixels[index + 1] - 160) < 6 &&
              Math.abs(pixels[index + 2] - 91) < 6 && pixels[index + 3] > 249) return true;
        }
      }
      return false;
    };
    const centers = Array.from({length: 8}, (_, index) => index * 12 + 6);
    const gaps = centers.slice(0, -1).map(center => center + 6);
    return {
      rungs: centers.filter(offsetY => amberAt(ladderWidth / 2, offsetY)).length,
      gaps: gaps.filter(offsetY => !amberAt(ladderWidth / 2, offsetY)).length,
      leftRail: gaps.filter(offsetY => amberAt(2.5, offsetY)).length,
      rightRail: gaps.filter(offsetY => amberAt(ladderWidth - 2.5, offsetY)).length,
    };
  }, {roomWidth: room.width, roomHeight: room.height, x: ladder.x, y: ladder.y,
    ladderWidth: ladder.width, ladderHeight: ladder.height});
}

async function run() {
  fs.mkdirSync(sandbox, { recursive: true });
  const work = fs.mkdtempSync(path.join(sandbox, "verify-ladder-"));
  const env = { ...process.env, STUDIO_CODEX: path.join(work, "offline.exe") };

  const project = path.join(work, "Built-in ladder proof");
  let app, passed = false;
  try {
    app = await launchDesktop({ executablePath, env, args: ["--user-data-dir=" + path.join(work, "profile")], timeout: 45000 });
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
    await field(page, "Project name").fill(path.basename(project));
    await button(page, "Choose folder").click();
    const viewport = page.getByRole("region", { name: "Scene viewport", exact: true });
    const canvas = field(viewport, "Room canvas");
    await canvas.waitFor();
    const config = read(project, "game.json");
    assert.equal(config.starter, "bellhop");
    const roomFile = config.levels.find(level => level.id === config.startLevel).path;

    await workflow(page, "Gameplay");
    await tab(page, "Mechanics", "Gameplay purposes").click();
    const picker = page.locator(".rule-wide").filter({has:page.getByRole("searchbox",{name:"Find mechanics"})});
    await field(picker, "Find mechanics").fill("Climbable ladder");
    await picker.locator(".rule-list").getByRole("button", { name: "Climbable ladder" }).click();
    await picker.getByRole("heading", { name: "Climbable ladder", exact: true }).waitFor();
    for (const [label, key] of [
      ["Position X", "x"], ["Position Y", "y"], ["Width", "width"], ["Height", "height"], ["Climb speed", "speed"],
    ]) await field(picker, label).fill(String(placement[key]));
    assert.equal(await field(picker, "Graphic").locator("option:checked").innerText(), "Built-in graphic");
    const pickerGraphic = await verifyGraphic(picker);
    await button(picker, "Apply mechanic").click();
    await button(page, "Save project").click();
    const {room, ladder} = await savedLadder(page, project, roomFile);
    for (const [key, value] of Object.entries(placement)) assert.equal(ladder[key], value, key);
    assert.equal(room.mechanics.graphics?.[ladder.id], undefined);

    await app.configure(async ({files, window}, directory) => {
      files.open = async () => ({ canceled: false, filePaths: [directory] });
    }, project);
    await button(page, "Project browser").click();
    await button(page, "Open project").click();
    await workflow(page,"Room");
    await canvas.waitFor();
    const tree = page.getByRole("navigation", { name: "Room tree", exact: true });
    if (!await tree.isVisible()) await button(page, "Show room tree").click();
    await button(tree, ladder.label ?? ladder.id).click();
    const inspector = page.getByRole("complementary", { name: "Room inspector", exact: true });
    assert.equal(await verifyGraphic(inspector), pickerGraphic, "The placed ladder should preview the same built-in art.");
    await button(inspector, "Close room inspector").click();
    for (const [layer, enabled] of [["logic", false], ["collision", false], ["art", true]]) {
      const toggle = button(viewport, "Show " + layer + " layer");
      if (await toggle.getAttribute("aria-pressed") !== String(enabled)) await toggle.click();
      assert.equal(await toggle.getAttribute("aria-pressed"), String(enabled));
    }
    await viewport.getByTitle("Fit room", { exact: true }).click();
    const visible = await ladderPixels(canvas, room, ladder);
    assert(visible.rungs >= 6 && visible.gaps >= 6 && visible.leftRail >= 5 && visible.rightRail >= 5,
      "Before toggling artwork off, the saved ladder should have two rails and separated rungs. " + JSON.stringify(visible));

    // Right-click the artwork with Logic hidden, then duplicate the selected copy with the shortcut.
    const rect = await canvas.boundingBox();
    const scale = Math.max(.08, Math.min((rect.width - 38) / room.width, (rect.height - 48) / room.height, 3));
    await page.mouse.click(rect.x + (rect.width - room.width * scale) / 2 + (ladder.x + ladder.width / 2) * scale,
      rect.y + (rect.height - room.height * scale) / 2 + (ladder.y + ladder.height / 2) * scale, {button:"right"});
    await button(viewport, "Clone object").click();
    const copyId = ladder.id + "-1";
    if (!await inspector.isVisible()) await button(page,"Toggle inspector").click();
    await inspector.locator("code").filter({hasText:new RegExp("^"+copyId+"$")}).waitFor();
    await canvas.press("Control+d");
    const secondCopyId = copyId + "-1";
    await inspector.locator("code").filter({hasText:new RegExp("^"+secondCopyId+"$")}).waitFor();
    await button(page, "Save project").click();
    const originalStageCount = room.mechanics.stages.length;
    const savedStages = (await savedLadder(page, project, roomFile, originalStageCount + 2)).room.mechanics.stages;
    assert.deepEqual(savedStages.find(row => row.id === copyId),
      {...ladder, id:copyId, x:ladder.x+12, y:ladder.y+12});
    assert.deepEqual(savedStages.find(row => row.id === secondCopyId),
      {...ladder, id:secondCopyId, x:ladder.x+24, y:ladder.y+24});
    await button(page, "Undo").click();
    await button(page, "Undo").click();
    await button(page, "Save project").click();
    const undone = await savedLadder(page, project, roomFile, originalStageCount);
    assert.deepEqual(undone.room.mechanics.stages, room.mechanics.stages);
    await button(viewport, "Show logic layer").click();
    await button(viewport, "Show art layer").click();
    const hidden = await ladderPixels(canvas, room, ladder);
    assert.equal(hidden.rungs, 0, "The rung artwork should follow the Art layer.");
    assert.deepEqual(errors, []);
    passed = true;
    console.log("Verified ladder graphics, Art-only viewport cloning, Ctrl+D, saved settings, and Undo.");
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
