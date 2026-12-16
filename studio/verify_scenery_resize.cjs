const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const { tab } = require("./verify_navigation.cjs");

async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "studio-scenery-resize-"));
  const dev = process.argv[2] === "--dev";
  const exe = dev ? developmentExecutable() : path.resolve(process.argv[2] ||
    path.join(__dirname, "../dist/Liquid-Windows-x64/Liquid.exe"));
  const env = { ...process.env };

  const app = await launchDesktop({
    executablePath: exe, env, args: ["--user-data-dir=" + path.join(work, "profile")],
  });
  let passed = false;
  try {
    await app.configure(async ({files, window}, parent) => {
      files.open = async () => ({ canceled: false, filePaths: [parent] });
      await window.resize(1440, 930);
    }, work);
    const page = await app.firstWindow();
    page.setDefaultTimeout(30000);
    const button = name => page.getByRole("button", { name, exact: true });
    const field = name => page.getByLabel(name, { exact: true });
    await tab(page, "New").click();
    await button("Create action adventure").click();
    await field("Project name").fill("Scenery resize");
    await button("Choose folder").click({timeout:90000,noWaitAfter:true});
    const canvas = field("Room canvas");
    await canvas.waitFor();
    const roomFile = path.join(work, "Scenery resize", "levels", "platform.json");
    const read = () => JSON.parse(fs.readFileSync(roomFile, "utf8"));
    const treeIn = room => room.world2d.entities.find(entity => entity.name === "wind-tree");
    const room = read();
    const tree = treeIn(room);
    const origin = room.world2d.transforms[tree.transform].position;
    async function fit() {
      await page.getByTitle("Fit room", { exact: true }).click();
      const box = await canvas.boundingBox();
      assert(box);
      const view=await canvas.evaluate(el=>({x:Number(el.dataset.viewX),y:Number(el.dataset.viewY),z:Number(el.dataset.viewZoom)}));
      return (x,y)=>({x:box.x+view.x+x*view.z,y:box.y+view.y+y*view.z});
    }
    const initial = await fit();
    const point = initial(origin.x, origin.y);
    await page.mouse.click(point.x, point.y);
    await page.locator(".scene-inspected-name").filter({hasText:"wind-tree"}).waitFor();
    const fitted = await fit();
    const cornerX = origin.x + tree.size.x * (1 - (tree.pivot?.x ?? 0.5));
    const cornerY = origin.y + tree.size.y * (1 - (tree.pivot?.y ?? 0.5));
    const corner = fitted(cornerX, cornerY);
    const larger = fitted(cornerX + tree.size.x / 4, cornerY + tree.size.y / 4);
    await page.mouse.move(corner.x, corner.y);
    await page.mouse.down();
    await page.mouse.move(larger.x, larger.y, { steps: 8 });
    await page.mouse.up();

    const width = field("World width");
    const height = field("World height");
    const resized = { x: Number(await width.inputValue()), y: Number(await height.inputValue()) };
    assert(resized.x > tree.size.x + 10 && resized.y > tree.size.y + 15);
    assert(Math.abs(resized.x / resized.y - tree.size.x / tree.size.y) < 0.01);
    await button("Undo").click();
    assert.equal(Number(await width.inputValue()), tree.size.x);
    assert.equal(Number(await height.inputValue()), tree.size.y);
    await button("Redo").click();
    assert.equal(Number(await width.inputValue()), resized.x);
    await button("Save project").click();
    await page.getByTitle("Save project (Ctrl+S)",{exact:true}).waitFor();
    assert.deepEqual(treeIn(read()).size, resized);
    passed = true;
    console.log("Selected a tree in Build, resized it by dragging, and verified aspect ratio, single-step Undo, Redo and save.");
  } finally {
    await app.close();
    if (passed && path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir()))
      fs.rmSync(work, { recursive: true, maxRetries: 3 });
    else console.log("Verification workspace:", work);
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
