const {tab, workflow, projectAction, settings, animationAsset, sidebarTab} = require("./verify_navigation.cjs");
// Run after npm install in studio/. Pass --exe PATH for another portable build,
// --dev for a local build, or --screenshot PATH to save the live editor window.
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {parseArgs} = require('node:util');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');

const {values} = parseArgs({options: {
  exe: {type: 'string'}, dev: {type: 'boolean'}, screenshot: {type: 'string'},
  keep: {type: 'boolean'},
}});
const repo = path.resolve(__dirname, '..');
const executablePath = values.exe ? path.resolve(values.exe) : values.dev
  ? developmentExecutable()
  : path.join(repo, 'dist/Liquid-Windows-x64/Liquid.exe');
const projectName = 'Bellhop on the Breeze';
const button = (page, name) => page.getByRole('button', {name, exact: true});
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

async function launch(paths, errors) {
  const args = ['--user-data-dir=' + paths.user];
  const env = {...process.env};

  const app = await launchDesktop({executablePath, cwd: paths.work, args, env, timeout: 45000});
  // Select isolated fixtures through the native dialogs. Renderer interactions,
  // IPC, file IO, the Python runtime, art revisions and export all run normally.
  await app.configure(async ({files, window}, options) => {
    files.open = async (...args) => {
      const title = args.at(-1).title;
      const file = /^import movement preset$/i.test(title) ? options.preset
        : title.includes('parent') ? options.work : title.includes('Import') ? options.png : options.project;
      return {canceled: false, filePaths: [file]};
    };
    files.save = async (...args) => ({canceled: false,
      filePath: /^export movement preset$/i.test(args.at(-1).title) ? options.preset : options.export});
  }, paths);
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  return {app, page};
}

async function save(page) {
  await page.keyboard.press('Control+s');
  await page.getByTitle("Save project (Ctrl+S)",{exact:true}).waitFor();
}

async function editLevel(page, paths) {
  const tower = path.join(paths.project, 'levels/tower.json');
  await page.getByRole('navigation',{name:'Room tree'}).getByRole('button',{name:'Clocktower Climb',exact:true}).click();
  await workflow(page,'Build');
  await tab(page,'Edit tileset').click();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox',{name:'Find a command'}).fill('Add tile layer');
  await page.keyboard.press('Enter');
  const dimensions=page.locator('summary[aria-label="Tile dimensions"]');
  await dimensions.waitFor();
  assert(!await page.getByLabel('Source tile width (px)',{exact:true}).isVisible());
  await dimensions.click();
  assert(await page.getByLabel('Source tile width (px)',{exact:true}).isVisible());
  await page.locator('.modal').getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByTitle('Fit room').click();
  const canvas = page.getByLabel('Room canvas');
  // Locate an empty cell near the top-left of the fitted level regardless of
  // screen size, display density, or the canvas alignment.
  await canvas.hover({position: {x: 35, y: 35}});
  const statusValues = await page.locator('.canvas-status .mono').allTextContents();
  const [worldX, worldY] = statusValues[0].split(',').map(s => parseFloat(s));
  const zoom = parseFloat(statusValues[1]) / 100;
  const pixel = {x: 35 + (40 - worldX) * zoom, y: 35 + (40 - worldY) * zoom};
  if (values.screenshot) {
    await page.waitForFunction(() => [...document.querySelectorAll('.asset-tray img')].every(i => i.complete && i.naturalWidth));
    await page.screenshot({path: path.resolve(values.screenshot)});
  }
  const originalRows = readJson(tower).world2d.entities[0].rows;
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox',{name:'Find a command'}).fill('Paint tiles');
  await page.keyboard.press('Enter');
  await canvas.click({position: pixel});
  await page.getByTitle('Save changes (Ctrl+S)',{exact:true}).waitFor();
  await button(page, 'Undo').click();
  await page.getByTitle('Save project (Ctrl+S)',{exact:true}).waitFor();
  await button(page, 'Redo').click();
  await save(page);
  assert.notDeepEqual(readJson(tower).world2d.entities[0].rows, originalRows);

  await tab(page, 'Objects').click();
  await page.getByLabel('Selected object').selectOption('chime-1');
  const placement=page.locator('details[data-task-section="Placement"]:visible');
  if(!await placement.evaluate(e=>e.open))await placement.locator('summary').click();
  await page.getByLabel('x', {exact: true}).fill('169');
  await save(page);
  assert.equal(readJson(tower).objects.find(o => o.id === 'chime-1').x, 169);

  const place=page.locator('details[data-task-section="Place an object"]:visible');
  if(!await place.evaluate(e=>e.open))await place.locator('summary').click();
  await page.getByLabel('Object type to place',{exact:true}).selectOption('lift');
  const previous = new Set(readJson(tower).objects.map(o => o.id));
  await canvas.click({position: pixel});
  await page.getByLabel('Travel X (px)', {exact: true}).fill('48');
  await page.getByLabel('Speed (px/s)', {exact: true}).fill('55');
  await save(page);
  const lift = readJson(tower).objects.find(o => o.kind === 'lift' && !previous.has(o.id));
  assert(lift && lift.travelX === 48 && lift.speed === 55);
  const savedRoom=fs.readFileSync(tower);
  const manifest=path.join(paths.project,'project.toml'),savedManifest=fs.readFileSync(manifest);
  await page.getByLabel('Travel X (px)',{exact:true}).fill('0');
  await page.getByLabel('Travel Y (px)',{exact:true}).fill('0');
  await page.getByLabel('Travel Y (px)',{exact:true}).press('Tab');
  await workflow(page,'Playtest');
  await tab(page,'Run').click();
  await button(page,'Run checks').click();
  await page.getByRole('button',{name:'Open Project and assets',exact:true}).click({timeout:60000});
  assert.equal(await page.getByLabel('Selected object',{exact:true}).inputValue(),lift.id);
  assert.equal(await page.getByLabel('Travel X (px)',{exact:true}).inputValue(),'0');
  await page.getByTitle('Save changes (Ctrl+S)',{exact:true}).waitFor();
  assert.deepEqual(fs.readFileSync(tower),savedRoom);
  assert.deepEqual(fs.readFileSync(manifest),savedManifest);
  await page.getByLabel('Travel X (px)',{exact:true}).fill('48');
  await page.getByLabel('Travel Y (px)',{exact:true}).fill(String(lift.travelY));
  await save(page);
  console.log('A failing draft check opened the affected lift and preserved unsaved edits and saved project bytes.');

  await animationAsset(page,'courier');
  await page.getByLabel('New clip name').fill('delivery');
  await page.getByTitle('Create clip').click();
  await page.getByText("Slice sprite sheet",{exact:true}).click();
  await button(page, 'Slice grid').click();
  await button(page, 'Use full sequence').click();
  await page.getByLabel('Scrub clip').press('End');
  await button(page, 'Play clip').click();
  await button(page, 'Pause clip').click();
  await save(page);
  assert.equal(readJson(tower).world2d.entities.find(e => e.name === 'courier').clips.delivery.frames.length, 6);
  await settings(page, 'Movement');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox',{name:'Find a command'}).fill('Duplicate preset');
  await page.keyboard.press('Enter');
  assert(await button(page,'Duplicate preset').evaluate(el=>el===document.activeElement));
  assert(!await page.getByLabel('Preset name',{exact:true}).isVisible());
  await button(page, 'Duplicate preset').click();
  await page.getByLabel('Preset name').fill('High Jump');
  await button(page, 'Duplicate').click();
  await page.getByLabel('Jump speed (px/s)', {exact: true}).fill('480');
  const activate = button(page, 'Use preset');
  if (await activate.isEnabled()) await activate.click();
  await save(page);
  const config = readJson(path.join(paths.project, 'game.json'));
  assert.equal(config.movementPreset, 'High Jump');
  assert.equal(config.movementPresets.Bellhop.jump, 366);
  assert.equal(config.movementPresets['High Jump'].jump, 480);
  await button(page, 'Export preset').click();
  await page.locator('footer[role="status"] .studio-status-text').filter({hasText:/exported/i}).waitFor();
  assert.deepEqual(readJson(paths.preset), {name: 'High Jump', values: config.movementPresets['High Jump']});
  await button(page.getByRole('dialog',{name:'Project Settings'}),'Done').click();
}

async function editArt(page, paths) {
  await workflow(page,'Room');
  await sidebarTab(page,'Files');
  const files = page.getByRole('region', {name:'Files & Sprites',exact:true});
  await button(files,'Import').click();
  await button(files,'art/Delivery.png').click();
  await button(files,'Edit source').click();
  await tab(page, 'Adjust').click();
  await page.getByLabel('width', {exact: true}).fill('20');
  await page.getByLabel('height', {exact: true}).fill('16');
  await button(page, 'Create cropped revision').click();
  await tab(page,'History').click();
  await button(page, 'Compare').click();
  await page.getByLabel('Comparison revision').waitFor();
  await button(page, 'Use in game').click({timeout: 60000});
  await page.locator('footer[role="status"] .studio-status-text').filter({hasText:'Project artwork updated.'}).waitFor({timeout: 60000});
  const cropped = fs.readFileSync(path.join(paths.project, 'art/Delivery.png'));
  assert.equal(cropped.readUInt32BE(16), 20);
  assert.equal(cropped.readUInt32BE(20), 16);
  await workflow(page, 'Room');
  await sidebarTab(page,'Files');
  await button(files,'art/Delivery.png').click();
  await button(files,'Place').click();
  await page.getByLabel('Room canvas', {exact:true}).click();
  await page.getByTitle('Save changes (Ctrl+S)',{exact:true}).waitFor();
  await save(page);
  assert(readJson(path.join(paths.project, 'levels/tower.json')).world2d.entities.some(e => e.texture === 'art/Delivery.png'));
  return cropped;
}

async function validateAndExport(page, paths, cropped) {
  const status = page.locator('footer[role="status"] .studio-status-text');
  await projectAction(page,"Check & Export");
  await page.locator('.draft-checks [role="status"]').filter({hasText:/All \d+ checks passed/}).waitFor({timeout: 120000});
  for (const level of [true, false]) {
    if (level) await button(page,'Play').click();
    else {
      await workflow(page,'Playtest');
      await tab(page,'Run').click();
      await page.getByLabel('Play target').selectOption('campaign');
      await button(page,'Play').click();
    }
    await status.filter({hasText:/^Playtest started\b/}).waitFor({timeout: 30000});
    // The playtest must stay open through startup until explicitly stopped.
    await page.waitForTimeout(1800);
    assert(!(await status.innerText()).includes('Engine exited'));
    await button(page,'Stop').click();
  }
  await projectAction(page,"Check & Export");
  await page.getByRole("button",{name:"Export Windows game",exact:true}).click({timeout:120000});
  await status.filter({hasText:/Game exported/}).waitFor({timeout: 120000});
  assert(fs.readFileSync(path.join(paths.export, 'game/art/Delivery.png')).equals(cropped));
  const env = {SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: os.tmpdir(), TMP: os.tmpdir(),
    PATH: '', PYTHONHOME: 'X:/absent', PYTHONPATH: 'X:/absent', SDL_GPU_DRIVER: 'vulkan'};
  const launch = spawnSync(path.join(env.SystemRoot, 'System32/cmd.exe'),
    ['/d', '/c', '"' + path.join(paths.export, 'Launch.cmd') + '" --level tower --smoke'],
    {cwd: paths.work, env, encoding: 'utf8', timeout: 45000, windowsVerbatimArguments: true, windowsHide: true});
  assert.equal(launch.status, 0, launch.stderr || launch.error?.message);
  assert(launch.stdout.includes('SDL GPU driver: vulkan'));
  const exported = readJson(path.join(paths.export, 'game/game.json'));
  assert.equal(exported.movementPreset, 'High Jump');
  assert(readJson(path.join(paths.export, 'game/levels/tower.json')).objects.some(
    obj => obj.kind === 'lift' && obj.travelX === 48 && obj.speed === 55));

  // Run both presets through the exported Bellhop and its shipped engine.
  // The comparison uses disposable game data and leaves the export untouched.
  const trajectory = `
from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory
import json
from main import Bellhop
with TemporaryDirectory() as temporary:
    root = Path(temporary) / "game"
    copytree(Path.cwd(), root)
    config = root / "game.json"
    data = json.loads(config.read_text("utf-8"))
    peaks = []
    for name in ("Bellhop", "High Jump"):
        data["movementPreset"] = name
        config.write_text(json.dumps(data), encoding="utf-8")
        game = Bellhop(root=root, level_id="rooftops").game
        start = game.player.transform.position.y
        peak = 0.0
        for tick in range(90):
            game.update(1/64, jump_pressed=tick==0, jump_held=True)
            peak = max(peak, start - game.player.transform.position.y)
        peaks.append(peak)
    assert peaks[1] > peaks[0] + 30, peaks
    print("Held jump heights (Bellhop / High Jump): %.2f / %.2f px" % tuple(peaks))
`;
  const trace = spawnSync(path.join(paths.export, 'runtime/python.exe'), ['-B','-c',trajectory], {
    cwd: path.join(paths.export, 'game'), env, encoding: 'utf8', timeout: 30000, windowsHide: true});
  assert.equal(trace.status, 0, trace.stderr || trace.error?.message);
  console.log(trace.stdout.trim());
}

async function importInSecondProject(page, paths) {
  await page.getByTitle('Project browser').click();
  await tab(page, 'New').click();
    await button(page, 'Create from starter').click();
  await page.getByLabel('Project name').fill('Preset import check');
  await button(page, 'Choose folder').click();
  await page.getByLabel('Room canvas').waitFor();
  await settings(page, 'Movement');
  await button(page, 'Import preset').click();
  await page.getByLabel('Movement preset', {exact:true}).selectOption('High Jump');
  const activate = button(page, 'Use preset');
  if (await activate.isEnabled()) await activate.click();
  await save(page);
  const imported = readJson(path.join(paths.work, 'Preset import check/game.json'));
  assert.equal(imported.movementPreset, 'High Jump');
  assert.deepEqual(imported.movementPresets['High Jump'], readJson(paths.preset).values);
}

async function main() {
  assert(fs.existsSync(executablePath), 'Studio executable missing: ' + executablePath);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'liquidation-editor-check-'));
  const paths = {work, project: path.join(work, projectName), user: path.join(work, 'profile'),
    export: path.join(work, 'Exported game'), png: path.join(work, 'Delivery.png'), preset: path.join(work, 'High Jump.json')};
  fs.copyFileSync(path.join(repo, 'engine/example/bellhop/art/sky.png'), paths.png);
  const errors = [];
  let app, page, passed = false;
  try {
    ({app, page} = await launch(paths, errors));
    await tab(page, 'New').click();
    await button(page, 'Create from starter').click();
    await page.getByLabel('Project name').fill(projectName);
    await button(page, 'Choose folder').click();
    await page.getByLabel('Room canvas').waitFor();
    await editLevel(page, paths);
    const cropped = await editArt(page, paths);
    await app.close();
    ({app, page} = await launch(paths, errors));
    await button(page, 'Open project').click();
    await page.getByTitle('Room tree · Clocktower Climb',{exact:true}).waitFor({state:'attached'});
    await validateAndExport(page, paths, cropped);
    await importInSecondProject(page, paths);
    assert.deepEqual(errors, []);
    passed = true;
    console.log('Passed project edits, lift placement, named preset export/import, reopen, jump comparison and Windows export.');
  } finally {
    if (!passed && page) {
      console.error(await page.getByRole('status').innerText().catch(() => ''));
      await page.screenshot({path: path.join(work, 'failure.png')}).catch(() => {});
    }
    if (app) await app.close().catch(() => {});
    if (passed && !values.keep && path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir())) {
      fs.rmSync(work, {recursive: true, maxRetries: 3});
    } else console.log('Workspace:', work);
  }
}

main().catch(error => {console.error(error); process.exitCode = 1;});
