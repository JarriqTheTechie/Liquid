const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {buildFixture}=require("./verification/codex_fixture.cjs");
const { projectAction, sidebarTab, tab, workflow } = require("./verify_navigation.cjs");

async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "studio-asset-generation-"));
  const profile = path.join(work, "profile");
  const dev = process.argv[2] === "--dev";
  const exe = dev ? developmentExecutable() : path.resolve(process.argv[2] ||
    path.join(__dirname, "../dist/Liquid-Windows-x64/Liquid.exe"));
  const fixtureFile=path.join(work,"provider.json");
  const env={...process.env,STUDIO_CODEX:buildFixture(),STUDIO_CODEX_FIXTURE:fixtureFile};
  const image = path.resolve(__dirname, "../engine/example/bellhop/art/chime.png");
  const vector = path.resolve(__dirname, "../engine/example/lumenwake_orbital/art/reeds.svg");
  const source='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 160"><g id="fog"><path id="bank" fill="#aabbcc" d="M 6 30 Q 35 4 64 30 L 64 44 L 6 44 Z"/></g></svg>';
  fs.writeFileSync(fixtureFile,JSON.stringify({model:"offline-fixture",effort:"low",image,response:{source}}));
  const pngTarget = "art/lantern-queue.png";
  const draftFile = project => path.join(project, ".studio", "art-requests.json");
  const artStore = project => JSON.parse(fs.readFileSync(path.join(project, ".studio", "art.json"), "utf8"));
  let app;
  let passed = false;
  async function launch() {
    app = await launchDesktop({
      executablePath: exe, env, args: ["--user-data-dir=" + profile],
    });
    app.files.open=async()=>({canceled:false,filePaths:[work]});
    const page = await app.firstWindow();
    page.setDefaultTimeout(45000);
    return page;
  }
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const field = (page, name) => page.getByLabel(name, { exact: true });
  const gallery = page => page.getByRole("region", { name: "Project artwork", exact: true });
  const read = (project, file) => JSON.parse(fs.readFileSync(path.join(project, file), "utf8"));
  function fixture(source, name) {
    const file = path.join(work, name);
    fs.copyFileSync(source, file);
    return file;
  }
  async function mockArtworkPicker(files) {
    await app.configure(async ({files, window}, filePaths) => {
      files.open = async (_window, options) => {
        return { canceled: false, filePaths };
      };
    }, files);
  }
  function assertImported(project, source) {
    const target = path.join(project, "art", path.basename(source));
    assert.deepEqual(fs.readFileSync(target), fs.readFileSync(source));
  }
  async function createProject(page, starter, title) {
    await tab(page, "New").click();
    await button(page, starter).click();
    await field(page, "Project name").fill(title);
    await button(page, "Choose folder").click();
    try {await button(page, "Project").waitFor();} catch(e){console.error(await page.locator("body").innerText());throw e;}
    return path.join(work, title);
  }
  async function openQueue(page) {
    await projectAction(page, "Batch Art Queue");
    assert.equal(await tab(page, "Batch Art Queue", "Art purposes").getAttribute("aria-selected"), "true");
  }
  async function openBrief(page, name, prompt) {
    await button(page, "New request").click();
    await field(page, "Asset name or path").fill(name);
    await field(page, "Prompt").fill(prompt);
  }
  async function selectArtwork(page, file) {
    const library = gallery(page);
    await library.getByRole("searchbox", { name: "Search project artwork" }).fill(path.basename(file));
    const artwork = button(library, file);
    await artwork.click();
    assert.equal(await artwork.getAttribute("aria-pressed"), "true");
    assert.equal(await library.getByRole("group", { name: "Artwork files" }).getByRole("button").count(), 1);
  }
  async function savePlacement(page, status) {
    await page.getByTitle("Save changes (Ctrl+S)", { exact: true }).click();
    await page.getByTitle("Save project (Ctrl+S)", { exact: true }).waitFor();
    await page.getByRole("status").getByText(status, { exact: true }).waitFor();
  }
  async function verifyScenePlacement(page, project, file) {
    const viewport = page.getByRole("region", { name: "Scene viewport", exact: true });
    const canvas = field(viewport, "Room canvas");
    const cancel = button(viewport, "Cancel artwork placement");
    const undo = button(page.getByRole("toolbar", { name: "Viewport tools" }), "Undo");
    const game = read(project, "game.json");
    const level = game.levels.find(row => row.id === game.startLevel).path;
    const previous = read(project, level).world2d;
    await selectArtwork(page, file);
    await button(gallery(page), "Place in scene").click();
    await cancel.waitFor();
    await page.keyboard.press("Escape");
    await cancel.waitFor({ state: "hidden" });
    assert(await undo.isDisabled(), "Cancelling placement must not add an undo step.");
    await openQueue(page);
    await selectArtwork(page, file);
    await button(gallery(page), "Place in scene").click();
    await cancel.waitFor();
    await canvas.click();
    const selected = button(page.getByRole("complementary", { name: "Room inspector" }), "Open artwork");
    await selected.waitFor();
    assert.equal(await selected.getAttribute("title"), file);
    await savePlacement(page, "Project saved.");
    const room = read(project, level);
    const placed = room.world2d.entities.find(row => row.texture === file);
    assert(placed, "The chosen artwork must become a sprite in the room.");
    const { x, y } = room.world2d.transforms[placed.transform].position;
    assert(Math.abs(x - room.width / 2) < 3 && Math.abs(y - room.height / 2) < 3,
      `Placing at the fitted canvas center must position the sprite near the room center, got ${x}, ${y}.`);
    await undo.click();
    await savePlacement(page, "Project saved.");
    assert.deepEqual(read(project, level).world2d, previous);
  }
  async function verifyWorldPlacement(page, project, file) {
    const map = page.getByRole("img", { name: "Adventure world map" });
    const instance=page.locator('.adv-object-list').getByRole('button',{name:'World import',exact:true});
    const armed = page.getByText("Click the map to place World import.", { exact: true });
    const before = read(project, "campaign.json");
    await selectArtwork(page, file);
    await button(gallery(page), "Place in scene").click();
    await armed.waitFor();
    await page.keyboard.press("Escape");
    await armed.waitFor({ state: "hidden" });
    assert.equal(await instance.count(), 0);
    assert.equal(await button(page, "Save project").getAttribute("aria-description"), null);
    await sidebarTab(page,"Files");
    const dock = page.getByRole("region", {name:"Files & Sprites", exact:true});
    await dock.getByRole("searchbox").fill(path.basename(file));
    await button(dock,file).click();
    await button(dock,"Place").click();
    await armed.waitFor();
    const point = await map.evaluate(canvas => {
      const bounds = canvas.getBoundingClientRect();
      const x = Math.round(bounds.left + bounds.width * .45);
      const y = Math.round(bounds.top + bounds.height * .55);
      const z=Number(canvas.dataset.viewZoom);
      return {x,y,mapX:Math.round((x-bounds.left-Number(canvas.dataset.viewX))/z),mapY:Math.round((y-bounds.top-Number(canvas.dataset.viewY))/z)};
    });
    await page.mouse.click(point.x, point.y);
    await sidebarTab(page,"Hierarchy");
    await instance.waitFor();
    await page.getByRole("complementary", { name: "World inspector", exact:true }).waitFor();
    await savePlacement(page, "Campaign saved.");
    const placed = read(project, "campaign.json");
    const prefab = placed.prefabs.find(row => row.art === file);
    assert(prefab, "The selected artwork must be available as a decorative prefab.");
    assert.equal(prefab.kind, "decoration");
    assert(placed.instances.some(row => row.prefab === prefab.id && row.x === point.mapX && row.y === point.mapY));
    await projectAction(page, "Undo");
    await instance.waitFor({ state: "detached" });
    await savePlacement(page, "Campaign saved.");
    const restored = read(project, "campaign.json");
    assert.deepEqual(restored.instances, before.instances);
    assert.deepEqual(restored.prefabs, before.prefabs);
    const mapBox=await map.boundingBox();
    await sidebarTab(page,"Files");
    await button(dock,file).dragTo(map,{targetPosition:{x:mapBox.width*.5,y:mapBox.height*.4}});
    await sidebarTab(page,"Hierarchy");
    await instance.waitFor();
    await projectAction(page, "Undo");
    await instance.waitFor({state:"detached"});
  }
  try {
    let page = await launch();
    const project = await createProject(page, "Create from starter", "Queue Platformer");
    await openQueue(page);
    const prompt = "A brass lantern for the scene";
    await openBrief(page, "lantern-queue", prompt);
    const imports = [fixture(image, "queue-import.png"), fixture(vector, "queue-import.svg")];
    await mockArtworkPicker(imports);
    await button(page, "Import artwork").click();
    await page.getByRole("status").getByText("Imported 2 artwork files.", { exact: true }).waitFor();
    for (const source of imports) assertImported(project, source);
    assert.equal(await button(gallery(page), "art/queue-import.png").getAttribute("aria-pressed"), "true");
    await button(gallery(page), "art/queue-import.svg").waitFor();
    assert.equal(await tab(page, "Batch Art Queue", "Art purposes").getAttribute("aria-selected"), "true");
    assert.equal(await field(page, "Asset name or path").inputValue(), "lantern-queue");
    assert.equal(await page.getByRole("textbox", {name: /^Prompt/}).inputValue(), prompt);
    await button(page, "Save request").click();
    await tab(page, "Create & Revise", "Art purposes").click();
    await button(page, "Edit existing").click();
    for (const source of imports)
      await field(page, "Project artwork").locator(`option[value="art/${path.basename(source)}"]`).waitFor({ state: "attached" });
    const existingImport = fixture(image, "create-revise-import.png");
    await mockArtworkPicker([existingImport]);
    await button(page, "Import artwork…").click();
    await page.getByRole("status").getByText("Imported art/create-revise-import.png.", { exact: true }).waitFor();
    assert.equal(await field(page, "Project artwork").inputValue(), "art/create-revise-import.png");
    assertImported(project, existingImport);
    await tab(page, "Batch Art Queue", "Art purposes").click();
    await verifyScenePlacement(page, project, "art/queue-import.png");
    await openQueue(page);
    const request = page.locator(".batch-item").filter({ hasText: pngTarget });
    await request.waitFor();
    assert.equal(JSON.parse(fs.readFileSync(draftFile(project), "utf8"))[0].target, pngTarget);
    await button(page, "Generate selected (1)").click();
    await button(request, "Review draft").click();
    assert.equal(await tab(page, "History", "Art purposes").getAttribute("aria-selected"), "true");
    const targetFile = path.join(project, pngTarget);
    assert(!fs.existsSync(targetFile), "A generated draft must stay separate until adopted.");
    await button(page, "Use in game").click();
    await page.getByRole("status").getByText("Project artwork updated.").waitFor();
    assert(fs.existsSync(targetFile), "Adoption must install the selected draft.");
    await app.close();
    app = undefined;

    page = await launch();
    await button(page, "Open project").waitFor();
    await app.configure(async ({files, window}, folder) => {
      files.open = async () => ({ canceled: false, filePaths: [folder] });
    }, project);
    await button(page, "Open project").click();
    try {await button(page, "Project").waitFor();} catch(e){console.error(await page.locator("body").innerText());throw e;}
    const classicImport = fixture(image, "scene-import.png");
    await workflow(page,"Room");
    await mockArtworkPicker([classicImport]);
    await projectAction(page, "Import artwork");
    await page.getByRole("status").getByText("Imported art/scene-import.png.", { exact: true }).waitFor();
    assertImported(project, classicImport);
    assert(await page.getByRole("region", { name: "Scene viewport", exact: true }).isVisible());
    await openQueue(page);
    await button(page.locator(".batch-item").filter({ hasText: pngTarget }), "Review draft").waitFor();

    await page.getByTitle("Project browser", { exact: true }).click();
    await app.configure(async ({files, window}, folder) => {
      files.open = async () => ({ canceled: false, filePaths: [folder] });
    }, work);
    const adventure = await createProject(page, "Create continuous adventure", "Queue Adventure");
    const adventureImport = fixture(vector, "world-import.svg");
    await mockArtworkPicker([adventureImport]);
    await projectAction(page, "Import artwork");
    await page.getByRole("status").getByText("Imported art/world-import.svg.", { exact: true }).waitFor();
    assertImported(adventure, adventureImport);
    assert(await page.locator(".adv-world-surface:not([inert])").isVisible());
    await openQueue(page);
    await gallery(page).getByRole("searchbox",{name:"Search project artwork"}).fill("world-import.svg");
    await button(gallery(page),"Edit source").click();
    assert.equal(await field(page,"Project artwork").inputValue(),"art/world-import.svg");
    await openQueue(page);
    await verifyWorldPlacement(page, adventure, "art/world-import.svg");
    await openQueue(page);
    assert.equal(artStore(adventure).defaults.styleId, "orbital-deco");
    const style = page.getByRole("combobox", {name: /Style preset/});
    await style.locator('option[value="prompt-driven"]').waitFor({state: "attached"});
    assert.equal(await style.inputValue(), "prompt-driven");
    await app.configure(async ({files, window}) => await window.resize(820, 740));
    await openBrief(page, "fog-queue", "Low fog for the far shoreline");
    await button(page, "Save request").click();
    const svgTarget = "art/fog-queue.svg";
    const fog = page.locator(".batch-item").filter({ hasText: svgTarget });
    await fog.waitFor();
    assert(!await page.locator(".batch-item").filter({ hasText: pngTarget }).count());
    await button(fog, "Edit request").click();
    await field(page, "Width").fill("480");
    await field(page, "Height").fill("160");
    await button(page, "Save request").click();
    await fog.getByText(/480 × 160 units/).waitFor();
    const [saved] = JSON.parse(fs.readFileSync(draftFile(adventure), "utf8"));
    assert.deepEqual([saved.target, saved.width, saved.height], [svgTarget, 480, 160]);
    await button(page, "Generate selected (1)").click();
    await button(fog, "Review draft").click();
    assert.equal(artStore(adventure).versions.findLast(row => row.target === svgTarget).styleId, "prompt-driven");
    const svgFile = path.join(adventure, svgTarget);
    assert(!fs.existsSync(svgFile));
    await button(page, "Use in game").click();
    await page.getByRole("status").getByText("Project artwork updated.").waitFor();
    assert.match(fs.readFileSync(svgFile, "utf8"), /viewBox="0 0 480 160"/);
    await openQueue(page);
    await fog.getByText(/In game/).waitFor();
    await style.selectOption("orbital-deco");
    await tab(page, "History", "Art purposes").click();
    await tab(page, "Batch Art Queue", "Art purposes").click();
    assert.equal(await style.inputValue(), "orbital-deco");
    await button(fog, "Generate again").click();
    await fog.getByText(/· Ready/).waitFor();
    assert.equal(artStore(adventure).versions.findLast(row => row.target === svgTarget).styleId, "orbital-deco");
    await button(fog, "Remove request " + svgTarget).click();
    await page.getByText("No asset requests yet", {exact: true}).waitFor();
    assert(fs.existsSync(svgFile), "Removing a brief must preserve the adopted artwork.");
    passed = true;
    console.log("Verified artwork search, PNG/SVG import, click-to-place with Escape and Undo in both editors, and the asset generation workflow.");
  } finally {
    await app?.close();
    if (passed && path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir()))
      fs.rmSync(work, { recursive: true, maxRetries: 3 });
    else console.log("Verification workspace:", work);
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
