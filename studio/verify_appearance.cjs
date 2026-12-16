// Exercise theme choice, contrast, and persistence through the installed desktop UI.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {until} = require('./verification/tauri.cjs');
const { workflow, projectAction } = require('./verify_navigation.cjs');
const { values } = parseArgs({ options: { dev: { type: 'boolean' }, exe: { type: 'string' }, screenshots: { type: 'string' } } });
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function checkTypeface(page, selectors) {
  await page.evaluate(async () => { await document.fonts.ready; });
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const { root } = await session.send('DOM.getDocument');
    for (const selector of selectors) {
      const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId });
      assert(fonts.some(font => font.isCustomFont && font.glyphCount > 0 && /Inter/.test(font.familyName)),
        selector + ' should render with the bundled Inter font. Actual fonts ' + JSON.stringify(fonts));
    }
  } finally {
    await session.detach();
  }
}

async function checkText(page, selectors) {
  const failures = await page.locator(selectors).evaluateAll(elements => {
    function rgb(color) { return (color.match(/[.\d]+/g) || []).map(Number); }
    function luminance(rgb) {
      const channels = rgb.slice(0, 3).map(n => n / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    }
    const failures = [];
    for (const el of elements) {
      if (!el.checkVisibility() || el.closest(':disabled,[inert],[hidden]') || !el.textContent.trim()) continue;
      const surfaces = [];
      for (let p = el; p; p = p.parentElement) {
        const color = rgb(getComputedStyle(p).backgroundColor);
        surfaces.push(color);
        if ((color[3] ?? 1) === 1) break;
      }
      const background = surfaces.reverse().reduce((base, color) =>
        base.map((v, i) => v + ((color[i] ?? 0) - v) * (color[3] ?? 1)), [255, 255, 255]);
      const foreground = rgb(getComputedStyle(el).color);
      const a = luminance(foreground), b = luminance(background);
      const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (contrast < 4.5) failures.push([el.textContent.trim().slice(0, 42), contrast.toFixed(2)]);
    }
    return failures;
  });
  assert.deepEqual(failures, [], 'Text contrast in ' + selectors);
}

async function chooseTheme(app, page, mode) {
  const dialog = page.getByRole('dialog', { name: 'Appearance', exact: true });
  await dialog.getByRole('radio', { name: mode, exact: true }).check();
  await until(async () => (await page.evaluate(() => window.studio.invoke('getAppearance'))).mode === mode.toLowerCase(), 'The native theme preference did not change to ' + mode);
  const expected = await page.evaluate(async()=>(await window.studio.invoke('getAppearance')).resolved);
  if (mode !== 'System') assert.equal(expected, mode.toLowerCase());
  await page.waitForFunction(mode => document.documentElement.dataset.theme === mode && getComputedStyle(document.documentElement).colorScheme === mode, expected);
  await checkText(page, '.appearance-dialog h2,.appearance-dialog legend,.appearance-choices label,.appearance-dialog p');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await dialog.waitFor({ state: 'detached' });
}

async function verify() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-theme-'));
  const profile = path.join(root, 'profile');
  const env = { ...process.env, STUDIO_CODEX: path.join(root, 'offline.exe') };

  const executablePath = values.dev ? developmentExecutable() : path.resolve(values.exe ?? path.join(__dirname, '../dist/Liquid-Windows-x64/Liquid.exe'));
  const args = ['--user-data-dir=' + profile];
  const errors = [];
  let app;
  async function launch() {
    app = await launchDesktop({ executablePath, args, env });
    const page = await app.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    await app.configure(async ({files, window}) => await window.resizeContent(1320, 790));
    await button(page, 'Open project').waitFor();
    return page;
  }
  async function shot(page, name) {
    if (!values.screenshots) return;
    fs.mkdirSync(values.screenshots, { recursive: true });
    await page.screenshot({ path: path.join(values.screenshots, name + '.png') });
  }
  try {
    let page = await launch();
    assert.equal(await page.evaluate(async()=>(await window.studio.invoke('getAppearance')).mode), 'system');
    for (const mode of ['Dark', 'Light']) {
      await button(page, 'Appearance').click();
      await chooseTheme(app, page, mode);
      await page.getByRole('region',{name:'Start a project'}).waitFor();
      await checkTypeface(page, ['.library-heading h1', '.first-project-action strong', '.library-heading > button']);
      await checkText(page, '.home h1,.home h2,.home p,.home .primary,.appbar button');
      await shot(page, 'browser-' + mode.toLowerCase());
    }
    await app.close(); app = null;
    page = await launch();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    assert.equal(await page.evaluate(async()=>(await window.studio.invoke('getAppearance')).mode), 'light');
    for (const [format, source] of [['classic', '../engine/example/bellhop'], ['adventure', '../proj']]) {
      const copy = path.join(root, format);
      fs.cpSync(path.resolve(__dirname, source), copy, { recursive: true });
      await app.configure(async ({files, window}, copy) => { files.open = async () => ({ canceled: false, filePaths: [copy] }); }, copy);
      await button(page, 'Open project').click();
      await page.locator('.workflow-shell').waitFor();
      await checkTypeface(page, ['.wf-surface-name', '.studio-workspace-list button']);
      for (const mode of ['Light', 'Dark']) {
        await projectAction(page, 'Appearance');
        await chooseTheme(app, page, mode);
        for (const flow of [format === 'classic' ? 'Room' : 'World', 'Gameplay', 'Art', 'Animation', 'Playtest']) {
          await workflow(page, flow);
          await checkText(page, '.workflow-shell button,.studio-workspace-list button,.wf-purpose-tabs [role=tab],.task-disclosure > summary,.art-submit .primary');
          if (values.screenshots && (flow === 'Room' || flow === 'World')) {
            if (format === 'classic') await page.getByLabel('Room canvas', { exact: true }).waitFor();
            await shot(page, format + '-' + mode.toLowerCase());
          }
        }
        await page.keyboard.press('Control+k');
        const finder = page.getByRole('combobox', { name: 'Find a command' });
        await finder.fill('light mode');
        await checkText(page, '.wf-results [role=option],.wf-results small');
        await finder.press('Enter');
        await page.getByRole('dialog', { name: 'Appearance' }).waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('dialog', { name: 'Appearance' }).waitFor({ state: 'detached' });
      }
      await button(page, 'Project browser').click();
      await button(page, 'Open project').waitFor();
    }
    await button(page, 'Appearance').click();
    await chooseTheme(app, page, 'System');
    const other = await page.evaluate(()=>document.documentElement.dataset.theme==='dark'?'light':'dark');
    // Change the native theme through the bridge and observe the event in the renderer.
    await page.evaluate(mode=>window.studio.invoke('setAppearance',{mode}),other);
    await page.waitForFunction(mode => document.documentElement.dataset.theme === mode, other);
    assert.deepEqual(errors, []);
    console.log('Verified bundled Inter, Light and Dark themes, restart persistence, keyboard access and text contrast in both project formats.');
  } finally {
    if (app) await app.close();
    if (path.dirname(fs.realpathSync(root)) === fs.realpathSync(os.tmpdir())) fs.rmSync(root, { recursive: true, maxRetries: 5 });
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
