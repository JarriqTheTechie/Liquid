const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const { animationAsset, tab, workflow, sidebarTab } = require("./verify_navigation.cjs");

async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "studio-scenery-deletion-"));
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
    }, work);
    const page = await app.firstWindow();
    const button = name => page.getByRole("button", { name, exact: true });
    const save = async () => {
      await button("Save project").click();
      await page.getByTitle("Save project (Ctrl+S)",{exact:true}).waitFor();
    };
    await tab(page, "New").click();
    await button("Create platform fighter").click();
    await page.getByLabel("Fighter rules", { exact: true }).selectOption("grounded");
    await page.getByLabel("Project name", { exact: true }).fill("Scenery test");
    await button("Choose folder").click();

    const project = path.join(work, "Scenery test");
    const doc = () => JSON.parse(fs.readFileSync(path.join(project, "levels", "kiln-yard.json"), "utf8"));
    const image = "art/kiln-yard.png";
    const background = page.getByRole("combobox", { name: "Room background image" });
    await page.locator('details[data-task-section="Background"] > summary').click();
    await background.waitFor();
    assert.equal(await background.inputValue(), image);
    await button("Remove background").click();
    assert.equal(await background.inputValue(), "");
    await button("Undo").click();
    assert.equal(await background.inputValue(), image);
    await button("Redo").click();
    await save();
    assert(!doc().world2d.entities.some(entity => entity.texture === image));
    assert(fs.existsSync(path.join(project, image)));

    await workflow(page, "Room");
    await sidebarTab(page,"Files");
    const files = page.getByRole("region", {name:"Files & Sprites", exact:true});
    await files.getByRole("button", {name:image, exact:true}).click();
    await files.getByRole("button", {name:"Place", exact:true}).click();
    await page.getByLabel("Room canvas", {exact:true}).click();
    await button("Delete sprite").click();
    await save();
    assert(!doc().world2d.entities.some(entity => entity.texture === image));
    const roomTree=page.getByRole("navigation",{name:"Room tree",exact:true});
    await sidebarTab(page,"Hierarchy");
    if(!await roomTree.isVisible())await button("Show room tree").click();
    await roomTree.getByRole("button",{name:"Player",exact:true}).click();
    assert(await button("Delete sprite").isDisabled());
    await page.getByText("Player artwork", { exact: true }).waitFor();
    await animationAsset(page,"player");
    await button("palm").click();
    await button("Delete clip").click();
    const clipReview = page.getByRole("dialog", { name: "Delete clip" });
    assert(await clipReview.getByRole("button", { name: "Delete", exact: true }).isDisabled());
    await clipReview.getByRole("button", { name: /Tess/ }).first().click();
    await page.getByLabel("Fighter", { exact: true }).waitFor();
    assert(await button("Remove fighter").isDisabled());
    await page.getByText(/Used by \d+ reference/).first().click();
    await page.getByRole("button", { name: /^Encounter / }).first().click();
    await page.getByLabel("Encounter", { exact: true }).waitFor();

    await page.getByTitle("Project browser", { exact: true }).click();
    await tab(page, "New").click();
    await button("Create from starter").click();
    await page.getByLabel("Project name", { exact: true }).fill("Tile test");
    await button("Choose folder").click();
    await page.getByLabel("Room canvas").waitFor();
    await workflow(page, "Build");
    await tab(page, "Edit tileset", "Room purposes").click();
    const tileDoc = path.join(work, "Tile test", "levels", "rooftops.json");
    const countLayers = () => JSON.parse(fs.readFileSync(tileDoc, "utf8")).world2d.entities
      .filter(entity => entity.kind === "tile_layer").length;
    const originalLayers = countLayers();
    await button("Delete tile layer").click();
    await save();
    assert.equal(countLayers(), originalLayers - 1);
    await button("Undo").click();
    await save();
    assert.equal(countLayers(), originalLayers);

    await page.getByTitle("Project browser", { exact: true }).click();
    await tab(page, "New").click();
    await button("Create continuous adventure").click();
    await page.getByLabel("Project name", { exact: true }).fill("Reference test");
    await button("Choose folder").click();
    await page.getByLabel("Adventure world map").waitFor();
    await app.configure(async ({files, window}) => {
      await window.resize(1000, 720);
    });
    const tree = page.getByRole("navigation", { name:"World tree" });
    await sidebarTab(page,"Hierarchy");
    await tree.waitFor();
    await page.getByRole("navigation", { name: "World collections" })
      .getByRole("button", { name: /^Prefabs/ }).click();
    if (!await tree.isVisible()) await sidebarTab(page,"Hierarchy");
    await button("Dispatcher").click();
    const inspector = page.getByRole("complementary", { name: "World inspector" });
    if (!await inspector.isVisible()) await button("Toggle inspector").click();
    await inspector.getByText("Record options", { exact: true }).click();
    await inspector.getByRole("button", { name: "Remove", exact: true }).click();
    const prefabReview = page.getByRole("dialog", { name: "Remove Dispatcher?" });
    assert(await prefabReview.getByRole("button", { name: "Remove record", exact: true }).isDisabled());
    await prefabReview.getByRole("button", { name: /Rowan.*Prefab/i }).click();
    await inspector.getByText("Rowan",{exact:true}).waitFor();
    passed = true;
    console.log("Verified scenery removal and Undo/Redo, linked animation and Gameplay blockers, and compact Adventure reference navigation.");
  } finally {
    await app.close();
    if (passed && path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir()))
      fs.rmSync(work, { recursive: true, maxRetries: 3 });
    else console.log("Verification workspace:", work);
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
