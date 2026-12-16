// Drive the packaged editor, using a deterministic Codex text-draft response.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const {launchDesktop} = require('./verification/desktop.cjs');
const { tab, workflow } = require("./verify_navigation.cjs");

const executable = process.argv.slice(2).find(arg => arg !== "--real");
const real = process.argv.includes("--real");
const executablePath = executable ? path.resolve(executable) :
  path.join(__dirname, "../dist/Liquid-Windows-x64/Liquid.exe");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const invoke = (page, command, payload) =>
  page.evaluate(([cmd, data]) => window.studio.invoke(cmd, data), [command, payload]);
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const drafted = "One last ferry. Will you stay to see it go?";

function verifyGame(destination, env, saveDirectory) {
  const python = path.join(destination, "runtime", "python.exe");
  const options = {
    cwd: path.join(destination, "game"),
    env: { ...env, STUDIO_RULE_SAVE_DIR: saveDirectory },
    encoding: "utf8", windowsHide: true, timeout: 45000,
  };
  function run(args) {
    const result = spawnSync(python, ["-B", ...args], options);
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  }
  run(["main.py", "--smoke", "--mute"]);
  run(["-c", `
import engine
from engine.input import Key
from main import Sideview

game = Sideview(resume=False)

def tick(key=None, count=1):
    frame = engine.InputFrame(held=frozenset([key]) if key else frozenset())
    engine.run_headless(scene=game.manager, controls=game.controls, ticks=count, inputs=lambda _: frame)

game.controller.teleport(engine.Vec2(697, 206))
tick(Key.E)
tick(count=230)
game.controller.teleport(engine.Vec2(881, 206))
tick(Key.E)
assert game.room.id == "waiting"
game.controller.teleport(engine.Vec2(359, 206))
tick(Key.E)
tick(Key.ENTER)
tick(Key.ENTER)
assert game.rules.runtime.state["variables"]["invite-ada"]
`]);
  run(["-c", `
from main import Sideview

game = Sideview()
assert game.room.id == "waiting"
assert game.rules.visible("notice")
assert game.presentation["platform"]["weather"]["density"] == .68
assert game.presentation["platform"]["lights"]["pier-lamp"] == .87
`]);
}

async function main() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "studio-sideview-check-"));
  const env = { ...process.env };
  if (!real) {
    env.STUDIO_CODEX = require('./verification/codex_fixture.cjs').buildFixture();
    env.STUDIO_CODEX_FIXTURE = path.join(work,'codex-fixture.json');
    fs.writeFileSync(env.STUDIO_CODEX_FIXTURE,JSON.stringify({story:[drafted]}));
  }
  const app = await launchDesktop({
    executablePath, env, args: ["--user-data-dir=" + path.join(work, "profile")], timeout: 45000,
  });
  let passed = false;
  try {
    await app.configure(({files},folder) => {
      files.open = async () => ({ canceled: false, filePaths: [folder] });
      files.save = async () => ({ canceled: false, filePath: path.join(folder, "exported") });
    }, work);
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await tab(page, "New").click();
    await button(page, "Create side-view adventure").click();
    await page.getByLabel("Project name").fill("Crossing proof");
    await button(page, "Choose folder").click();
    await page.getByLabel("Room canvas").waitFor();
    const project = path.join(work, "Crossing proof");
    const storyPath = path.join(project, "story.json");
    const original = read(storyPath);

    await workflow(page, "Build");
    await tab(page, "Room settings").click();
    await page.getByLabel("Lighting", { exact: true }).click();
    await page.getByLabel("Ambient intensity", { exact: true }).fill("0.71");
    await page.getByLabel("Rain and wind", { exact: true }).click();
    await page.getByLabel("Rain density", { exact: true }).fill("0.32");
    await workflow(page, "Gameplay");
    await tab(page, "Conversations").click();
    await page.getByLabel("Select line for AI draft", { exact: true }).first().check();
    await page.getByLabel("Revision brief", { exact: true }).fill("Make the departure feel final.");
    await button(page, "Draft selected text (1)").click();
    const draftPanel = page.getByRole("region", { name: "Draft selected dialogue text" });
    const proposed = draftPanel.getByRole("textbox", { name: "Proposed text" });
    const failure = draftPanel.getByRole("alert");
    await proposed.or(failure).first().waitFor({ timeout: real ? 180000 : 20000 });
    if (await failure.isVisible()) throw Error(await failure.innerText());
    const replacement = await proposed.inputValue();
    if (real) {
      assert(replacement.trim());
      assert.notEqual(replacement, original.conversations.mara.nodes[original.conversations.mara.start].text);
    } else {
      assert.equal(replacement, drafted);
    }
    await button(page, "Apply selected text").click();
    const dialogue = page.getByRole("region", { name: original.conversations.mara.start }).getByRole("textbox", { name: "Dialogue line" });
    await page.waitForFunction(text => Array.from(document.querySelectorAll("textarea")).some(el => el.value === text), replacement);
    await button(page, "Undo").click();
    assert.equal(await dialogue.inputValue(), original.conversations.mara.nodes[original.conversations.mara.start].text);
    await button(page, "Redo").click();
    assert.equal(await dialogue.inputValue(), replacement);
    await button(page, "Save project").click();
    await require("./verification/tauri.cjs").until(
      ()=>read(storyPath).rooms.platform.lighting.ambient.intensity===0.71,"The edited lighting was not saved");
    const edited = read(storyPath);
    assert.equal(edited.rooms.platform.lighting.ambient.intensity, 0.71);
    assert.equal(edited.rooms.platform.weather.density, 0.32);
    const originalMara = original.conversations.mara;
    originalMara.nodes[originalMara.start].text = replacement;
    assert.deepEqual(edited.conversations, original.conversations);

    await workflow(page, "Build");
    await tab(page, "Rooms").click();
    await button(page, "New room").click();
    await page.getByLabel("Room name", { exact: true }).fill("Ticket office");
    await button(page, "Create room").click();
    await page.getByRole("dialog", { name: "New room" }).waitFor({ state: "hidden" });
    const addedRoom = read(path.join(project, "levels", "ticket-office.json"));
    assert.deepEqual(addedRoom.objects.map(item => item.kind), ["spawn", "arrival", "solid"]);

    await workflow(page, "Playtest");
    await tab(page, "Run").click();
    await button(page, "Run checks").click();
    await page.getByText(/All \d+ checks passed/).waitFor();
    assert.equal((await invoke(page, "validate")).valid, true);
    await button(page, "Add preset").click();
    await page.getByLabel("Preset name", { exact: true }).fill("Waiting room");
    await page.getByLabel("Start room", { exact: true }).selectOption("waiting");
    await page.getByLabel("Arrival", { exact: true }).selectOption("from-platform");
    await button(page, "Play preset “Waiting room”").click();
    await page.getByTitle("Stop playtest", { exact: true }).first().waitFor();
    await invoke(page, "stopPlay");

    const launch = await invoke(page, "exportProject");
    const destination = path.dirname(launch);
    assert.deepEqual(read(path.join(destination, "game", "story.json")), edited);
    assert(!fs.existsSync(path.join(destination, "game", ".studio")));
    verifyGame(destination, env, path.join(work, "game-save"));
    assert.deepEqual(errors, []);
    console.log("Passed packaged Side-view Adventure project and room creation, lighting and weather edits, " +
      (real ? "live" : "stubbed") + " AI dialogue draft, playtest preset, Windows export, and game save/reload.");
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
