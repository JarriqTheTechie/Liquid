const {PNG, cropPng} = require('./verification/images.cjs');
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const { tab, workflow, dragBy } = require("./verify_navigation.cjs");

const dev = process.argv[2] === "--dev";
const executablePath = dev ? developmentExecutable() : process.argv[2] ? path.resolve(process.argv[2]) :
  path.join(__dirname, "../dist/Liquid-Windows-x64/Liquid.exe");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));

async function main() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "studio-drawn-move-"));
  const env = {...process.env};
  const app = await launchDesktop({ executablePath, env,
    args: ["--user-data-dir=" + path.join(work, "profile")], timeout: 45000 });
  let passed = false;
  try {
    await app.configure(async ({files, window}, parent) => {
      files.open = async () => ({ canceled: false, filePaths: [parent] });
    }, work);
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await tab(page,"New").click();
    await button(page,"Create platform fighter").click();
    await field(page,"Fighter rules").selectOption("grounded");
    await field(page,"Project name").fill("Drawn move QA");
    await button(page,"Choose folder").click({timeout:90000});
    await field(page,"Room canvas").waitFor();
    const root = path.join(work,"Drawn move QA");
    const levelFile = path.join(root,"levels/kiln-yard.json");
    const player = () => read(levelFile).world2d.entities.find(node => node.name === "player");
    const palm = () => read(path.join(root,"story.json")).combat.fighters.tess.moves.palm;
    const source = player();
    const oldFrames = source.clips.palm.frames;
    const sheet = PNG.sync.read(fs.readFileSync(path.join(root,source.texture)));
    const frames = oldFrames.map(({region},index)=>{
      const name=path.join(work,'test-frame-'+(index+1)+'.png');
      fs.writeFileSync(name,PNG.sync.write(cropPng(sheet,region)));
      return name;
    });
    await workflow(page,"Gameplay");
    await tab(page,"Combat","Gameplay purposes").click();
    await field(page,"Fighter").selectOption("tess");
    await field(page,"Move").selectOption("palm");
    await field(page,"Timeline segment").selectOption("1");
    await field(page,"Hold frames").fill("6");
    await button(page,"Face left").click();
    await page.getByRole("img",{name:/pose 2 facing left with combat boxes/}).waitFor();
    const before=palm().timeline[1];
    await dragBy(page,field(page,"Move Hitbox 1"),20,0);
    await dragBy(page,field(page,"Resize Hurtbox 1"),-15,5);
    await button(page,"Save project").click();
    await page.getByTitle("Save project (Ctrl+S)",{exact:true}).waitFor();
    assert.equal(palm().timeline[1].ticks,6);
    assert(palm().timeline[1].hitboxes[0].x<before.hitboxes[0].x);
    assert(palm().timeline[1].hurtboxes[0].width>(before.hurtboxes?.[0].width??18));
    const authored = palm();
    await button(page,"Open animation clip").click();
    assert.equal(await field(page,"Scrub clip").inputValue(), "1");
    assert(await button(page,"Remove frame").isDisabled());
    await page.getByRole("button",{name:"Back to combat move",exact:true}).click();
    assert.equal(await field(page,"Fighter").inputValue(), "tess");
    assert.equal(await field(page,"Move").inputValue(), "palm");
    assert.equal(await field(page,"Timeline segment").inputValue(), "1");
    await button(page,"Open animation clip").click();
    await button(page,"Train this move").click();
    await page.getByRole("status").getByText(/Training Tess.*F4 to practice/).waitFor();
    await button(page,"Stop").click();
    await field(page,"Scrub clip").waitFor();
    const disclose = page.getByLabel("Import drawn frames", { exact: true });
    await disclose.click();
    async function reimport(files) {
      await app.configure(async ({files, window}, choices) => {
        files.open = async () => ({canceled:false,filePaths:choices});
      },files);
      await button(page,"Import PNG frames").click();
      await page.getByTitle("Save changes (Ctrl+S)",{exact:true}).waitFor();
      await button(page,"Save project").click();
      await page.getByTitle("Save project (Ctrl+S)",{exact:true}).waitFor();
      assert.deepEqual(palm(),authored);
    }
    await reimport(frames);
    assert.deepEqual(player().clips.palm.frames.map(row=>row.seconds),oldFrames.map(row=>row.seconds));
    assert.equal(player().texture,source.texture);
    assert(player().clips.palm.frames.every(row=>row.texture && fs.existsSync(path.join(root,row.texture))));
    const replacement = player().clips.palm;
    await reimport(frames.slice(0,2));
    assert.deepEqual(player().clips.palm,replacement);
    const revision = Object.entries(player().clips).find(([name])=>name.startsWith("palm-revision-"));
    assert.equal(revision?.[1].frames.length,2);
    const validation = await page.evaluate(() => window.studio.invoke("validate"));
    assert.equal(validation.valid,true);
    assert.deepEqual(errors,[]);
    passed = true;
    console.log("Verified grounded move preview, timeline edit, clip and training handoffs, and both frame reimport workflows.");
  } finally {
    await app.close();
    if (passed && path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir()))
      fs.rmSync(work,{recursive:true,maxRetries:3});
    else console.log("Verification workspace:",work);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
