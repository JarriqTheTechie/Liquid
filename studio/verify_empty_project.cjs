// Verify both creation paths from the project browser with isolated native dialog destinations.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {parseArgs} = require('node:util');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {tab} = require('./verify_navigation.cjs');
const {values} = parseArgs({options:{dev:{type:'boolean'},exe:{type:'string'}}});
const button = (scope, name) => scope.getByRole('button', {name,exact:true});
const field = (scope, name) => scope.getByLabel(name, {exact:true});

async function verifyEmptyProject(page, work, family) {
  await button(page, 'Create empty 2D project').click();
  const form = page.getByRole('dialog');
  await field(form, 'Project name').waitFor();
  assert.equal(await form.getByRole('combobox', {name:/starter|start with|fighter rules/i}).count(), 0);
  assert.equal(await field(form, 'Starter and art style').count(), 0);
  assert.doesNotMatch(await form.innerText(), /depot|build kit|playable example|fighter rules/i);
  assert(await form.getByRole('combobox', {name:/^Camera framing/}).isVisible());
  const movement = form.getByRole('combobox', {name:/^Player movement/});
  assert.equal(await movement.inputValue(), '');
  await movement.selectOption(family);
  const name = 'Empty ' + family;
  await field(form, 'Project name').fill(name);
  await button(form, 'Choose folder').click();
  await field(page, 'Room canvas').waitFor();
  const folder = path.join(work, name);
  function checkBlank(expectedTitle) {
    const config = JSON.parse(fs.readFileSync(path.join(folder, 'game.json'), 'utf8'));
    assert.equal(config.title, expectedTitle);
    assert.equal(config.starter, 'empty-2d');
    assert.equal(config.workspace, '2d');
    assert.equal(config.movementFamily, family);
    assert.equal('jump' in config.movementPresets[config.movementPreset], family === 'platformer');
    assert.equal(config.levels.length, 1);
    const scene = JSON.parse(fs.readFileSync(path.join(folder, config.levels[0].path), 'utf8'));
    assert.deepEqual(scene.objects, []);
    assert.deepEqual(scene.world2d.entities, []);
    assert.deepEqual(scene.world2d.transforms, []);
    assert.equal(scene.world2d.rendering?.hud?.length ?? 0, 0);
    assert.equal(scene.world2d.rendering?.hud_labels?.length ?? 0, 0);
    const projectArt = path.join(folder, 'art');
    if (fs.existsSync(projectArt)) {
      const art = fs.readdirSync(projectArt, {recursive: true, withFileTypes: true});
      assert(!art.some(entry => entry.isFile()), 'An empty project should start without authored artwork');
    }
  }
  checkBlank(name);
  await button(page, 'Find command').click();
  const finder = field(page, 'Find a command');
  await finder.fill('Game title');
  await finder.press('Enter');
  const title = field(page, 'Game title');
  const renamed = 'Empty scene saved';
  await title.fill(renamed);
  await button(page, 'Save project').click();
  await page.locator('.save-state:visible').filter({hasText:/^Saved$/}).first().waitFor();
  checkBlank(renamed);
  await button(page, 'Project browser').click();
  const recent = page.getByRole('region', {name:'Recent projects'});
  await recent.getByTitle(folder, {exact:true}).click();
  await field(page, 'Room canvas').waitFor();
  checkBlank(renamed);
  assert.equal(await button(page, 'Project').innerText(), renamed);
  await button(page, 'Project browser').click();
  await tab(page, 'New').click();
}
async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-empty-project-'));
  const profile = path.join(work, 'profile');
  const env = {...process.env, STUDIO_CODEX: path.join(profile, 'offline.exe')};

  const standard = path.join(__dirname, '../dist/Liquid-Windows-x64/Liquid.exe');
  const executablePath = values.dev ? developmentExecutable() : path.resolve(values.exe ?? standard);
  const args = ['--user-data-dir=' + profile];
  let app;
  try {
    app = await launchDesktop({executablePath, args, env, timeout: 45000});
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await app.configure(async ({files, window}, parent) => {
      files.open = async () => ({canceled: false, filePaths: [parent]});
    }, work);
    await tab(page, 'New').click();
    for (const family of ['platformer', 'topdown']) await verifyEmptyProject(page, work, family);
    console.log('Both empty movement styles created, saved and reopened with an empty room.');

    await button(page, 'Create from Depot').click();
    const dialog = page.getByRole('dialog', {name: 'Create project'});
    const startingMode = field(dialog, 'Start with');
    assert.equal(await startingMode.getByRole('option', {name:/empty 2d/i}).count(), 0);
    await startingMode.selectOption('example');
    assert.equal(await field(dialog,'Starter').inputValue(), 'depot');
    const name = 'Named starter smoke';
    await field(dialog, 'Project name').fill(name);
    await button(dialog, 'Choose folder').click();
    await field(page, 'Room canvas').waitFor();
    const folder = path.join(work, name);
    const config = JSON.parse(fs.readFileSync(path.join(folder, 'game.json'), 'utf8'));
    assert.equal(config.starter, 'depot');
    assert(config.levels.length > 1);
    const first = JSON.parse(fs.readFileSync(path.join(folder, config.levels[0].path), 'utf8'));
    assert(first.world2d.entities.some(entity => entity.name === 'player'));
    assert(first.objects.length > 0);
    assert.deepEqual(errors, []);
    console.log('Named Depot example retains its starter options and authored scene content.');
  } finally {
    if (app) await app.close();
    fs.rmSync(work, {recursive: true, force: true, maxRetries: 4, retryDelay: 100});
  }
}
verify().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
