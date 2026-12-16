const {pngFromBgra} = require('./verification/images.cjs');
const {tab, workflow, projectAction, animationAsset} = require("./verify_navigation.cjs");
// Exercise the native file chooser, canvas preview, level save and shared rig asset in the packaged editor.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');

async function main() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "studio-cutout-"));
  const env = { ...process.env };

  const exe = process.argv[2] && path.resolve(process.argv[2]),
    root = path.join(work, "Painted Workroom");
  const args = ["--user-data-dir=" + path.join(work, "profile")];
  let app;
  try {
    app = await launchDesktop({
      executablePath: exe || developmentExecutable(),
      cwd: work,
      args,
      env,
    });
    const page = await app.firstWindow(),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(18000);
    const button = (s) => page.getByRole("button", { name: s, exact: true }),
      field = (s) => page.getByLabel(s, { exact: true });
    const json = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
    async function save() {
      await page.keyboard.press("Control+s");
      await page.getByTitle("Save project (Ctrl+S)",{exact:true}).waitFor();
    }
    const paths = [];
    for (const [i, number] of [10, 2].entries()) {
      const file = path.join(work, "drawing-" + number + ".png");
      const pixels = Buffer.alloc(8 * 12 * 4);
      for (let j=0;j<pixels.length;j+=4) {
        pixels[j+i]=255;
        pixels[j+3]=255;
      }
      fs.writeFileSync(file,pngFromBgra(pixels,8,12));
      paths.push(file);
    }
    await app.configure(async ({files, window}, { work, root, paths }) => {
        files.open = async (...args) => ({
          canceled: false,
          filePaths: args.at(-1).title.includes("PNG frames")
            ? paths
            : [args.at(-1).title.includes("parent") ? work : root],
        });
      },
      { work, root, paths },
    );
    await tab(page, "New").click();
    await button("Create from idea").click();
    await page.getByLabel("Starter and art style", { exact: true }).click();
    await field("Art profile").selectOption("hand-painted");
    assert.equal(await field("Art profile").inputValue(),"hand-painted");
    await button("Close authoring").click();
    await tab(page, "New").click();
    await button("Create from starter").click();
    await field("Project name").fill("Painted Workroom");
    await field("Art profile").selectOption("hand-painted");
    await button("Choose folder").click();
    await field("Room canvas").waitFor();
    assert.equal(json("game.json").artProfile, "hand-painted");
    await animationAsset(page,"courier");
    await field("New clip name").fill("turn");
    await page.getByTitle("Create clip").click();
    await page.getByText("Import drawn frames",{exact:true}).click();
    await button("Import PNG frames").click();
    await page.getByText("1 / 2", { exact: true }).waitFor();
    await field("Onion skin").check();
    await field("Scrub clip").focus();
    await page.keyboard.press("End");
    await page.getByText("2 / 2", { exact: true }).waitFor();
    await save();
    const room = json("game.json").levels[0].path;
    const keeper = json(room).world2d.entities.find((n) => n.clips?.turn);
    assert.equal(keeper.clips.turn.frames.length, 2);
    assert.equal(keeper.clips.turn.frames[0].region.width, 8);
    assert(fs.existsSync(path.join(root, keeper.texture)));
    await animationAsset(page,-1);
    await field("New rig name").fill("observatory");
    await button("Create and place rig").click();
    await field("Cutout rig preview").waitFor();
    await tab(page,"Skeleton").click();
    await button("Add child bone").click();
    await tab(page,"Motion").click();
    await field("New rig clip name").fill("unfold");
    await button("Add clip").click();
    await button("Add key").click();
    await field("Scrub rig").focus();
    await page.keyboard.press("End");
    if(!await field("Rotation (degrees)").isVisible())await page.getByLabel("Pose transforms",{exact:true}).click();
    await field("Rotation (degrees)").fill("60");
    await field("Rotation (degrees)").press("Tab");
    await tab(page,"Parts").click();
    await field("Attached bone").selectOption("bone-1");
    await button("Place part pivot").click();
    await field("Cutout rig preview").click({ position: { x: 90, y: 60 } });
    await tab(page,"Motion").click();
    await button("Play rig").click();
    await page.waitForFunction(() => Number(document.querySelector('[aria-label="Scrub rig"]').value) > 0);
    if (await button("Stop rig").isVisible()) await button("Stop rig").click();
    await save();
    const rig = json("rigs/observatory.json");
    assert.deepEqual(
      rig.clips.unfold.tracks["bone-1"].map((k) => [k.time, k.rotation_degrees]),
      [
        [0, 0],
        [1, 60],
      ],
    );
    assert.equal(rig.parts[0].bone, "bone-1");
    assert.equal(json(room).world2d.entities.find((n) => n.rig === "rigs/observatory.json").kind, "rig");
    await page.getByTitle("Project browser").click();
    await button("Open project").click();
    await field("Cutout rig preview").waitFor();
    await animationAsset(page,json(room).world2d.entities.find(n=>n.rig==="rigs/observatory.json").name);
    await tab(page,"Motion").click();
    await button("unfold").click();
    await field("Bone").selectOption("bone-1");
    await button("bone-1 at 1 s").click();
    assert.equal(await field("Rotation (degrees)").inputValue(), "60");
    if (exe) {
      const {showcases} = await page.evaluate(() => window.studio.invoke("home"));
      for (const [name, profile] of [
        ["Bellhop", "pixel-art"],
        ["Lumenwake", "hand-painted"],
      ]) {
        const original = showcases.find(row => path.basename(row.path) === name + "-Studio-Project")?.path;
        assert(original, "Missing editable showcase: " + name);
        const copy = path.join(work, name);
        fs.cpSync(original, copy, { recursive: true });
        const destination=path.join(work,name+"-export");
        await app.configure(async ({files, window}, {copy,destination}) => {
          files.open = async () => ({ canceled: false, filePaths: [copy] });
          files.save = async () => ({canceled:false,filePath:destination});
        }, {copy,destination});
        await page.getByTitle("Project browser").click();
        await button("Open project").click();
        await field("Room canvas").waitFor();
        await page.waitForFunction(
          (profile) => document.querySelector("main").dataset.artProfile === profile,
          profile,
        );
        await animationAsset(page,"courier");
        await page.locator(".clip-list").getByRole("button", { name: "walk", exact: true }).click();
        await field("Frame duration (seconds)").fill("0.17");
        await field("Frame duration (seconds)").press("Tab");
        await save();
        const config = JSON.parse(fs.readFileSync(path.join(copy, "game.json"))),
          doc = JSON.parse(
            fs.readFileSync(path.join(copy, config.levels.find((l) => l.id === config.startLevel).path)),
          );
        const clips = doc.world2d.entities.find((e) => e.name === "courier").clips;
        assert.equal(clips.walk.frames[0].seconds, 0.17);
        assert.equal(clips.walk.frames.length, name === "Bellhop" ? 4 : 8);
        if (name === "Lumenwake") {
          const room = config.levels.find((l) =>
            JSON.parse(fs.readFileSync(path.join(copy, l.path))).world2d.entities.some(
              (n) => n.kind === "rig",
            ),
          );
          assert(room);
          await workflow(page,"Build");
          await tab(page,"Rooms").click();
          if (room.id !== config.startLevel) {
            const name=JSON.parse(fs.readFileSync(path.join(copy,room.path))).name;
            await page.getByRole("navigation",{name:"Room tree"}).getByRole("button",{name,exact:true}).click();
          }
          const rigActor=JSON.parse(fs.readFileSync(path.join(copy,room.path))).world2d.entities.find(n=>n.kind==="rig");
          await animationAsset(page,rigActor.displayName??rigActor.name);
          await field("Cutout rig preview").waitFor();
          await tab(page,"Motion").click();
          await button("open").click();
          await button("Play rig").click();
          await page.waitForFunction(
            () => Number(document.querySelector('[aria-label="Scrub rig"]').value) > 0,
          );
        }
        await projectAction(page,"Check & Export");
        await page.getByRole("button",{name:"Export Windows game",exact:true}).click({timeout:120000});
        await page.locator(".studio-status-text").filter({hasText:/Game exported/}).waitFor({timeout:120000});
        assert(fs.existsSync(path.join(destination,"Launch.cmd")));
        assert(!fs.existsSync(path.join(destination,"game",".studio")));
        const exported=JSON.parse(fs.readFileSync(path.join(destination,"game",config.levels.find(l=>l.id===config.startLevel).path)));
        assert.equal(exported.world2d.entities.find(n=>n.name==="courier").clips.walk.frames[0].seconds,.17);
        if(name==="Lumenwake")assert(fs.existsSync(path.join(destination,"game","rigs","observatory-iris.json")));
        console.log("Verified " + name + " edit, save, and Windows export in a disposable copy of the packaged showcase.");
      }
    }
    assert.deepEqual(errors, []);
    console.log(
      "Verified painted project creation, imported PNG sequence, onion skin, reusable rig, pivot, two-key playback, native file save, and reopen.",
    );
  } finally {
    if (app) await app.close();
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
