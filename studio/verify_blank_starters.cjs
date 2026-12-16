const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {parseArgs} = require("node:util");
const { spawnSync } = require("node:child_process");
const {launchDesktop} = require('./verification/desktop.cjs');
const { tab } = require("./verify_navigation.cjs");

const {values, positionals} = parseArgs({options:{"editor-only":{type:"boolean"}}, allowPositionals:true});
if (positionals.length > 1) throw new Error("Expected at most one Studio executable path.");
const executablePath = positionals[0] ? path.resolve(positionals[0]) :
  path.join(__dirname, "../dist/Liquid-Windows-x64/Liquid.exe");
const checkExports = !values["editor-only"];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const invoke = (page, command, payload) =>
  page.evaluate(([cmd, data]) => window.studio.invoke(cmd, data), [command, payload]);
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const roomBlank = {
  bellhop: {objects: ["goal", "solid", "spawn"], runner: "Bellhop"},
  depot: {objects: ["spawn"], runner: "Depot"},
  sideview: {objects: ["solid", "spawn"], runner: "Sideview"},
  'sideview-action': {objects: ["arrival", "solid", "spawn"], runner: "Sideview"},
  platformfighter: {objects: ["arrival", "solid", "spawn"]},
};

function verifyGame(destination, runner, env, match) {
  const python = path.join(destination, "runtime", "python.exe");
  const options = { env, encoding: "utf8", windowsHide: true, timeout: 45000 };
  const boot = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/c", "Launch.cmd", "--smoke", "--mute"],
    {...options, cwd: destination});
  assert.equal(boot.status, 0, boot.stderr || boot.error?.message);
  if (match) {
    const training = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/c", "Launch.cmd", "--smoke", "--mute",
      "--match", match, "--mode", "training"], {...options, cwd: destination});
    assert.equal(training.status, 0, training.stderr || training.error?.message);
  }
  if (!runner) return;
  const movement = spawnSync(python, ["-B", "-c", `
import engine
from engine.input import Key
from main import ${runner}

game = ${runner}()
controller = game.game.controller if hasattr(game, "game") else game.controller
before = controller.position
frame = engine.InputFrame(held=frozenset({Key.RIGHT}))
engine.run_headless(scene=game.manager, controls=game.controls, ticks=15, inputs=lambda _: frame)
assert controller.position.x > before.x, "The player could not move in the blank room."
`], {...options, cwd: path.join(destination, "game")});
  assert.equal(movement.status, 0, movement.stderr || movement.error?.message);
}

async function main() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "studio-blank-starters-"));
  const env = { ...process.env };

  const app = await launchDesktop({
    executablePath, env, args: ["--user-data-dir=" + path.join(work, "profile")], timeout: 45000,
  });
  let passed = false;
  try {
    await app.configure(async ({files, window}, folder) => {
      const path = require("node:path");
      let exportIndex = 0;
      files.open = async () => ({ canceled: false, filePaths: [folder] });
      files.save = async () => ({ canceled: false, filePath: path.join(folder, "export-" + ++exportIndex) });
    }, work);
    const page = await app.firstWindow();
    const studioPid = app.pid;
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const starters = (await invoke(page, "home")).starters.filter(genre => !genre.tutorial);
    assert.deepEqual(starters.map(genre => genre.id).sort(), [...Object.keys(roomBlank), "adventure"].sort());
    for (const genre of starters) {
      assert.deepEqual(genre.modes, ["blank", "example"]);
      const configurations = (genre.fighterRules ?? [null]).flatMap(variant =>
        genre.modes.map(mode => ({mode, variant})));
      for (const {mode, variant} of configurations) {
        const grounded = variant?.id === "grounded";
        const blank = mode === "blank";
        const continuous = genre.format === "continuous";
        await tab(page, "New").click();
        await button(page, genre.createLabel).click();
        const name = `${genre.id} ${grounded ? "grounded " : ""}${mode}`;
        if (variant) {
          const rules = page.getByLabel("Fighter rules", {exact: true});
          await rules.selectOption(variant.id);
          assert.match(await rules.locator("option:checked").textContent(), /Knockback and ring-outs|Health and rounds/);
        }
        await page.getByLabel("Project name", { exact: true }).fill(name);
        const startWith = page.getByLabel("Start with", { exact: true });
        await startWith.selectOption(mode);
        assert.equal(await startWith.inputValue(), mode);
        assert.equal(await startWith.locator("option:checked").textContent(), blank ? "Blank project" :
          "Playable example · " + (variant?.exampleName ?? genre.exampleName));
        await button(page, "Choose folder").click();
        await page.getByLabel(continuous ? "Adventure world map" : "Room canvas").waitFor();
        const root = path.join(work, name);
        const config = read(path.join(root, "game.json"));
        assert.equal(config.starter, genre.id);
        assert.equal(!!config.blank, blank);
        if (grounded) {
          assert.equal(config.fighterRules, "grounded");
          const {combat} = read(path.join(root, "story.json"));
          assert.equal(Object.values(combat.encounters)[0].style, "grounded");
          assert.equal(combat.matches.solo.roundsToWin, 2);
        }
        if (continuous) {
          const campaign = read(path.join(root, config.adventure));
          assert.equal(campaign.districts.length === 1, blank);
          assert.equal(campaign.missions.length === 0, blank);
        } else if (blank) {
          assert.equal(config.levels.length, 1);
          const level = read(path.join(root, config.levels[0].path));
          assert.equal(level.id, config.startLevel);
          assert.deepEqual(level.objects.map(item => item.kind).sort(), roomBlank[genre.id].objects);
          if (genre.id === "sideview") {
            const story = read(path.join(root, "story.json"));
            assert.deepEqual(story.conversations, {});
            assert.deepEqual(story.sequences, {});
          }
        }
        assert.equal((await invoke(page, "validate")).valid, true);
        const playTarget = variant ? "match" : blank && !continuous ? "room" : "game";
        const play = button(page, "Play");
        const firstPlay = variant ? "Play first match" : !blank ? "Play example" :
          continuous ? "Play new game" : "Play starting room";
        assert((await play.getAttribute("title")).startsWith(firstPlay),name+" first play target");
        await play.click();
        await page.getByTitle("Stop playtest", { exact: true }).waitFor();
        await new Promise(resolve => setTimeout(resolve, 750));
        assert(await page.getByTitle("Stop playtest", { exact: true }).isVisible(), `${name} playtest exited`);
        if (variant) {
          const matches = read(path.join(root, "story.json")).combat.matches;
          const [expected] = Object.entries(matches).find(([, match]) => match.mode === "solo");
          const native = spawnSync("powershell.exe", ["-NoProfile", "-Command",
            `(Get-CimInstance Win32_Process -Filter "ParentProcessId = ${studioPid} AND Name = 'python.exe'").CommandLine`],
            {encoding:"utf8",windowsHide:true,timeout:20000});
          assert.equal(native.status, 0, native.stderr || native.error?.message);
          const args = native.stdout.split(/\s+/);
          assert(args.includes("--match"), name+" native process has a match target");
          assert.equal(args[args.indexOf("--match")+1],expected,name+" native match preset");
        }
        await button(page, "Stop").click();
        await play.waitFor();
        assert((await play.getAttribute("title")).startsWith("Play " + playTarget),name+" play target after the first run");
        if (checkExports) {
          const destination = path.dirname(await invoke(page, "exportProject"));
          verifyGame(destination, blank ? roomBlank[genre.id]?.runner : undefined,
            { ...env, STUDIO_RULE_SAVE_DIR: path.join(work, "saves-" + name) }, grounded ? "training" : undefined);
        }
        console.log(`Passed ${name} workspace, validation and native playtest${checkExports ? " with Windows export" : ""}.`);
        await page.getByTitle("Project browser", { exact: true }).click();
      }
    }
    assert.deepEqual(errors, []);
    passed = true;
  } finally {
    await app.close();
    if (passed && path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir()))
      fs.rmSync(work, { recursive: true, maxRetries: 3 });
    else console.log("Verification workspace:", work);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
