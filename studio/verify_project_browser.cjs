const {PNG, pngFromBgra, cropPng} = require('./verification/images.cjs');
// Verify first launch and a returning user's library against the real Studio renderer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');

const { values } = parseArgs({ options: { dev: { type: 'boolean' }, exe: { type: 'string' }, screenshots: { type: 'string' } } });
const executablePath = path.resolve(values.exe ?? (values.dev ? developmentExecutable() : path.join(__dirname,'../dist/Liquid-Windows-x64/Liquid.exe')));
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });
const firstProject = page => page.getByRole('button', {name:/^Create a platformer/});
const tab = (page, name) => page.getByRole('tab', { name, exact: true });

async function resize(app, page, width, height) {
  await app.configure(async ({files, window}, {width, height}) => {
    await window.resizeContent(width, height);
  }, {width, height});
  await page.waitForFunction(size => innerWidth === size.width && innerHeight === size.height, {width, height});
}

async function appearance(page, mode) {
  await button(page, 'Appearance').click();
  const dialog = page.getByRole('dialog', {name: 'Appearance'});
  await dialog.getByRole('radio', {name: mode, exact: true}).check();
  await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, mode.toLowerCase());
  await button(dialog, 'Done').click();
  await dialog.waitFor({state: 'detached'});
}

async function shot(page, name) {
  if (!values.screenshots) return;
  fs.mkdirSync(values.screenshots, {recursive: true});
  await page.screenshot({path: path.join(values.screenshots, name + '.png')});
}

async function expectPreview(page, project, kind) {
  const figure = page.getByTitle(project.path,{exact:true});
  await figure.waitFor();
  assert.equal((await figure.locator('strong').innerText()).trim(), project.name);
  assert.equal(await figure.getAttribute('aria-description'), project.path);
  await figure.locator('[data-cover-kind="' + kind + '"]').waitFor();
  if (kind === 'title') {
    assert.equal(await figure.locator('img:visible').count(), 0, 'The title card should replace missing or invalid artwork');
  } else {
    await figure.locator('img').evaluate(image => image.decode());
  }
  return figure;
}

async function checkFrame(page, state) {
  const primary = state === 'new' ? button(page, 'Create from starter') :
    state === 'fresh' ? firstProject(page) : page.getByRole('region', {name: 'Recent projects'}).locator('.project-row').first();
  const size = await page.evaluate(async () => {
    await document.fonts.ready;
    const home = document.querySelector('.home');
    return {w:innerWidth, h:innerHeight, browserBottom: home.getBoundingClientRect().bottom,
      overflow:[document.documentElement, home].some(el => el.scrollWidth > el.clientWidth + 1)};
  });
  assert(!size.overflow, 'Browser content overflows horizontally');
  for (const control of [primary,button(page,'Open project'),button(page,'Appearance'),tab(page,'Open'),tab(page,'New')]) {
    const rect = await control.boundingBox();
    assert(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= size.w + 1 && rect.y + rect.height <= size.h + 1,
      state + ' control is off screen: ' + JSON.stringify(rect));
  }
  if (state === 'new') {
    const left = await button(page, 'Create from starter').boundingBox(), right = await button(page, 'Create from Depot').boundingBox();
    assert(right && right.x >= left.x + left.width && Math.abs(left.y - right.y) < 3, 'Starter actions should align side by side');
    assert(await button(page, 'Create from idea').isVisible());
  } else {
    const cover=state==='fresh'?page.locator('.first-project .project-cover'):primary.locator('.project-cover');
    const panel=await cover.boundingBox();
    assert(panel && panel.x>=0 && panel.width>=32 && panel.height>=32,'The project choice needs a visible cover');
    assert(panel.x + panel.width <= size.w + 1 && panel.y >= 0 && panel.y + panel.height <= size.browserBottom + 1,
      'The preview must fit above the status bar');
  }
}

async function checkSizes(app, page, state) {
  for (const mode of ['Light', 'Dark']) {
    await appearance(page, mode);
    for (const [width,height] of [[980,650],[1440,930]]) {
      await resize(app,page,width,height);
      await checkFrame(page,state);
      await page.locator('.home img:visible').evaluateAll(images => Promise.all(images.map(im => im.decode())));
      await shot(page, state + '-' + mode.toLowerCase() + '-' + width + 'x' + height);
    }
  }
}

async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-project-browser-'));
  const profile = path.join(work, 'profile');
  const env = { ...process.env, STUDIO_CODEX: path.join(work, 'offline.exe') };

  const args = ['--user-data-dir=' + profile];
  const errors = [];
  let app;
  async function launch() {
    app = await launchDesktop({ executablePath, args, env });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    return page;
  }

  try {
    let page = await launch();
    await app.configure(async ({files, window}, work) => {
      await window.resizeContent(980, 650);
      let first = true;
      files.open = async () => {
        if (first) { first = false; return { canceled: true, filePaths: [] }; }
        return { canceled: false, filePaths: [work] };
      };
    }, work);
    const start = firstProject(page);
    await start.waitFor();
    const box = await start.boundingBox();
    assert(box && box.y >= 0 && box.y + box.height <= 650, 'The first-run action must fit in the smallest window');
    assert(await button(page, 'Open project').isVisible());
    const examples = page.getByRole('region',{name:'Example projects'});
    if (await examples.count()) {
      const example=examples.getByRole('button').first();
      await example.focus();
      assert(await example.locator('.project-cover').isVisible());
      assert(await example.evaluate(el=>el===document.activeElement));
    }
    await page.locator('.first-project img').evaluate(image => image.decode());
    await checkSizes(app, page, 'fresh');
    await tab(page, 'Open').focus();
    await page.keyboard.press('End');
    assert.equal(await tab(page, 'New').getAttribute('aria-selected'), 'true');
    await checkSizes(app, page, 'new');
    await tab(page, 'New').focus();
    await page.keyboard.press('Home');
    assert.equal(await tab(page, 'Open').getAttribute('aria-selected'), 'true');
    await start.click();
    const dialog = page.getByRole('dialog', { name: 'Create project' });
    const name = field(dialog, 'Project name');
    assert(await name.evaluate(el => el === document.activeElement));
    const starter=field(dialog,'Starter');
    await starter.press('Shift+Tab');
    assert(await button(dialog, 'Choose folder').evaluate(el => el === document.activeElement));
    await page.keyboard.press('Tab');
    assert(await starter.evaluate(el => el === document.activeElement));
    assert(await starter.isVisible());
    await name.fill('First platformer');
    await button(dialog, 'Choose folder').click();
    assert.equal(await name.inputValue(), 'First platformer', 'Cancelling the directory picker should preserve the draft');
    await button(dialog, 'Choose folder').click();
    await field(page, 'Room canvas').waitFor();
    const created = path.join(work, 'First platformer');
    const config = JSON.parse(fs.readFileSync(path.join(created, 'game.json'), 'utf8'));
    assert.equal(config.starter, 'bellhop');
    assert.equal(config.artProfile, 'pixel-art');
    await button(page, 'Play').click();
    await button(page, 'Stop').click();
    await button(page, 'Play').waitFor();
    await button(page, 'Project browser').click();
    await page.getByRole('heading', {name: 'Recent projects'}).waitFor();
    assert.equal(await firstProject(page).count(), 0);
    await page.getByRole('tab', { name: 'New', exact: true }).click();
    await button(page, 'Create from Depot').click();
    assert.equal(await field(dialog, 'Starter').inputValue(), 'depot');
    await field(dialog, 'Art profile').selectOption('vector');
    await button(dialog, 'Cancel').click();
    assert(await button(page, 'Create from Depot').evaluate(el => el === document.activeElement));
    await button(page, 'Create from idea').click();
    const idea = page.getByRole('dialog', { name: 'Create from idea' });
    assert(await field(idea, 'Game idea').isVisible());
    assert.equal(await field(idea, 'Starter').isVisible(), false);
    await field(idea, 'Starter and art style').press('Space');
    await field(idea, 'Starter').selectOption('depot');
    await field(idea, 'Art profile').selectOption('hand-painted');
    await button(idea, 'Close authoring').click();
    await app.close();
    app = null;

    const recent = [{ path: created, name: config.title }];
    for (let index = 2; index <= 6; index++) {
      const name = index === 4 ? 'The Cartographer and the Lighthouse at the Edge of the Archipelago — An Illustrated Adventure Across the Islands' : 'Recent game ' + index;
      const folder = index === 4 ? path.join(work, 'Independent games and prototypes', 'Work in progress', 'The cartographer and the lighthouse', 'Long path project') : path.join(work, name);
      fs.cpSync(created, folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'game.json'), JSON.stringify({ ...config, title: name }));
      recent.push({ path: folder, name });
    }
    const cover = path.join(created, 'cover.png');
    const originalCover = fs.readFileSync(path.join(__dirname,'src/assets/depot.png'));
    fs.writeFileSync(cover, originalCover);
    fs.writeFileSync(path.join(recent[2].path,'cover.png'), 'This is not a PNG.');
    fs.writeFileSync(path.join(profile, 'projects.json'), JSON.stringify(recent));
    page = await launch();
    await page.getByRole('heading', {name: 'Recent projects'}).waitFor();
    const list = page.getByRole('region', {name: 'Recent projects'});
    assert.equal(await list.locator('.project-row:visible').count(), 6);
    const rows = list.locator('.project-row');
    const first = await expectPreview(page,recent[0],'custom');
    const originalSize = await first.locator('img').evaluate(im => [im.naturalWidth,im.naturalHeight]);
    assert.deepEqual(originalSize, [originalCover.readUInt32BE(16),originalCover.readUInt32BE(20)]);
    await checkSizes(app,page,'returning');
    const exampleSection=page.getByRole('region',{name:'Example projects'});
    if (await exampleSection.count()) {
      for (const row of await exampleSection.locator('.project-row').all()) {
        const folder = await row.getAttribute('title');
        if (fs.existsSync(path.join(folder,'cover.png'))) continue;
        await row.focus();
        await expectPreview(page, {path:folder, name:await row.locator('strong').innerText()}, 'example');
        break;
      }
    }
    await rows.nth(0).focus();
    await page.keyboard.press('Tab');
    assert(await rows.nth(1).evaluate(el => el === document.activeElement), 'Tab should focus the next recent project');
    await expectPreview(page,recent[1],'title');
    await rows.nth(2).hover();
    await expectPreview(page,recent[2],'title');
    await rows.nth(3).hover();
    await expectPreview(page,recent[3],'title');
    assert.equal(await rows.nth(3).getAttribute('title'),recent[3].path,'The complete project path should remain available on hover');
    await appearance(page,'Light');
    await resize(app,page,980,650);
    await rows.nth(3).hover();
    await expectPreview(page,recent[3],'title');
    await checkFrame(page,'returning');
    await shot(page,'returning-title-card-light-980x650');

    // Opening is a single activation. Refresh the exact same filename while an editor is open.
    await rows.nth(0).click();
    await field(page,'Room canvas').waitFor();
    assert.equal(await button(page,'Project').innerText(),recent[0].name);
    const replacement = pngFromBgra(Buffer.alloc(71 * 193 * 4, Buffer.from([34,112,205,255])),71,193);
    fs.writeFileSync(cover,replacement);
    await button(page,'Project browser').click();
    const updated = await expectPreview(page,recent[0],'custom');
    const artwork = updated.locator('img');
    const geometry = await artwork.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return {w:el.naturalWidth, h:el.naturalHeight, ratio:rect.width/rect.height, fit:getComputedStyle(el).objectFit};
    });
    assert.deepEqual([geometry.w,geometry.h],[71,193], 'Returning must load the replacement cover');
    assert(geometry.fit === 'contain' || Math.abs(geometry.ratio - 71/193) < .01, 'Portrait covers must preserve their proportions and fit in the panel');
    const rendered = PNG.sync.read(await updated.locator('.project-cover').screenshot({scale:'css'}));
    const pixel=(png,x)=>[...cropPng(png,{x,y:Math.floor(png.height/2),width:1,height:1}).data];
    const source=PNG.sync.read(replacement),sourcePixel=pixel(source,Math.floor(source.width/2));
    const renderedPixel=pixel(rendered,Math.floor(rendered.width/2));
    assert.deepEqual(renderedPixel,sourcePixel,'The preview should display the replacement artwork');
    assert.notDeepEqual(pixel(rendered,Math.floor(rendered.width/5)),sourcePixel,
      'A portrait cover must fit fully inside a landscape project row');

    await page.getByRole('searchbox',{name:'Find a project'}).fill('Recent game 6');
    assert.equal(await list.locator('.project-row:visible').count(), 1);
    const older = list.getByRole('button', { name: /Recent game 6/ });
    await older.focus();
    await expectPreview(page,recent[5],'title');
    await older.press('Enter');
    await field(page, 'Room canvas').waitFor();
    assert.equal(await button(page, 'Project').innerText(), 'Recent game 6');
    assert.deepEqual(errors, []);
    console.log('Verified browser layout in both themes at 980×650 and 1440×930, keyboard and single-click opening, cover refresh and fallbacks, project creation, playtesting and AI options.');
  } finally {
    if (app) await app.close();
    if (path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir())) fs.rmSync(work, { recursive: true, maxRetries: 4 });
  }
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
