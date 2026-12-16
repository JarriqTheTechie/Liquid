const {pngFromBgra} = require('./verification/images.cjs');
// Run against a built renderer with --dev, or pass --exe for a packaged Studio.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const { workflow, tab } = require('./verify_navigation.cjs');

const { values } = parseArgs({ options: { dev: { type: 'boolean' }, exe: { type: 'string' } } });
const executablePath = path.resolve(values.exe ?? (values.dev ? developmentExecutable() : path.join(__dirname,'../dist/Liquid-Windows-x64/Liquid.exe')));
// ViewBox-only SVGs with this ratio have fractional default dimensions in Chromium.
const shapes = [{ name: 'wide', width: 3072, height: 192 }, { name: 'tall', width: 192, height: 3072 }];
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function addFixtures(app, project) {
  fs.mkdirSync(path.join(project,'art'),{recursive:true});
  for (const { name, width, height } of shapes) {
    const base = path.join(project, 'art', 'viewer-' + name);
    fs.writeFileSync(base + '.png', pngFromBgra(Buffer.alloc(width * height * 4, 255), width, height));
    fs.writeFileSync(base + '.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#326fa9"/></svg>`);
  }
}

async function geometry(figure) {
  return figure.locator('.art-image-surface img').evaluate(async img => {
    await img.decode();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const rect = el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height, cx: x + width / 2, cy: y + height / 2 };
    };
    return { image: rect(img), intrinsicWidth: img.naturalWidth, surface: rect(img.closest('.art-image-surface')), width: innerWidth, height: innerHeight };
  });
}

function close(value, expected, message) {
  assert(Math.abs(value - expected) < 2, `${message}: got ${value}, expected ${expected}`);
}
function framed({ image, surface, width, height }, ratio) {
  assert(surface.width > 40 && surface.height > 40, `Unusable viewport: ${JSON.stringify(surface)}`);
  assert(surface.x >= -1 && surface.y >= -1 && surface.x + surface.width <= width + 1 && surface.y + surface.height <= height + 1,
    `Viewport extends outside the ${width} × ${height} window: ${JSON.stringify(surface)}`);
  assert(image.width > 0 && image.height > 0 && image.width <= surface.width + 1 && image.height <= surface.height + 1,
    `Artwork clipped: image ${JSON.stringify(image)}, viewport ${JSON.stringify(surface)}`);
  assert(Math.abs(image.width / image.height / ratio - 1) < 0.02, `Artwork aspect ratio changed: ${JSON.stringify(image)}`);
  close(image.cx, surface.cx, 'Image horizontal center');
  close(image.cy, surface.cy, 'Image vertical center');
}

async function checkScale(figure, { image, intrinsicWidth }) {
  const scale = await figure.locator('.art-view-scale').innerText();
  assert.match(scale, /^\d+%$/);
  const expected = Math.max(1, 100 * image.width / intrinsicWidth);
  // Layout rounds to subpixels and the displayed scale rounds to an integer.
  assert(Math.abs(parseInt(scale, 10) - expected) <= 0.5 + 100 / (64 * intrinsicWidth), `Scale ${scale} should reflect ${expected}%`);
}

async function pan(page, figure) {
  const { surface } = await geometry(figure);
  await page.mouse.move(surface.cx, surface.cy);
  await page.mouse.down();
  try {
    await page.mouse.move(surface.cx + 45, surface.cy + 18, { steps: 5 });
  } finally {
    await page.mouse.up();
  }
}

async function resize(app, page, width, height) {
  await app.configure(async ({files, window}, { width, height }) => {
    await window.resizeContent(width, height);
  }, { width, height });
  await page.waitForFunction(({ width, height }) => Math.abs(innerWidth - width) < 3 && Math.abs(innerHeight - height) < 3, { width, height });
}

async function exercise(app, project) {
  await addFixtures(app, project);
  await app.configure(async ({files, window}, file) => { files.open = async () => ({ canceled: false, filePaths: [file] }); }, project);
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await resize(app, page, 1280, 800);
  await button(page, 'Open project').click();
  await workflow(page, 'Art');
  await tab(page, 'Create & Revise', 'Art purposes').click();
  const splitter=page.getByRole('separator',{name:'Resize task panel'});
  if(await splitter.isVisible()) await splitter.press('End');
  await button(page, 'Edit existing').click();
  const picker = page.getByLabel('Project artwork', { exact: true });
  const figures = page.locator('.art-canvases figure');
  const main = figures.last();
  const select = async name => {
    await picker.selectOption('art/viewer-' + name);
    await main.getByRole('img', { name: 'art/viewer-' + name, exact: true }).waitFor();
  };

  for (const ext of ['png', 'svg']) {
    for (const { name, width, height } of shapes) {
      await select(`${name}.${ext}`);
      const initial = await geometry(main);
      framed(initial, width / height);
      await checkScale(main, initial);
      if (ext === 'png') {
        const { image, surface } = initial;
        close(Math.min(surface.width-image.width,surface.height-image.height),24,'Fit leaves the frame inset on its limiting axis');
      }
      await button(main, 'Zoom in').click();
      const zoomed = await geometry(main);
      assert(zoomed.image.width > initial.image.width * 1.01, 'Zoom in should enlarge the artwork');
      await checkScale(main, zoomed);
      await pan(page, main);
      const moved = await geometry(main);
      assert(Math.abs(moved.image.cx - zoomed.image.cx) > 12, 'Dragging should move the artwork');
      await button(main, 'Center').click();
      const centered = await geometry(main);
      close(centered.image.cx, centered.surface.cx, 'Center after panning horizontally');
      close(centered.image.cy, centered.surface.cy, 'Center after panning vertically');
      close(centered.image.width, zoomed.image.width, 'Center preserves zoom');
      await button(main, 'Zoom out').click();
      await button(main, 'Zoom out').click();
      const reduced = await geometry(main);
      assert(reduced.image.width < initial.image.width * 0.99, 'Zoom out should shrink the artwork below its fitted size');
      await checkScale(main, reduced);
      await button(main, 'Frame').click();
      const restored = await geometry(main);
      framed(restored, width / height);
      close(restored.image.width, initial.image.width, 'Frame restores fitted width');
      if (name === 'wide' && ext === 'png') {
        const actualSize = button(main, 'Actual size');
        await actualSize.click();
        const full = await geometry(main);
        assert.equal(await actualSize.innerText(), '100%');
        close(full.image.width, width, 'Actual size shows the original pixel width');
        await resize(app, page, 1100, 710);
        close((await geometry(main)).image.width, width, 'Manual zoom survives a window resize');
        const surface = main.locator('.art-image-surface');
        await surface.focus();
        await surface.press('ArrowRight');
        const nudged = await geometry(main);
        assert(nudged.image.cx > nudged.surface.cx + 10, 'Arrow keys should pan the focused preview');
        await button(main, 'Frame').click();
        framed(await geometry(main), width / height);
        await resize(app, page, 1280, 800);
        const enlargedPane = await geometry(main);
        framed(enlargedPane, width / height);
        close(enlargedPane.image.width, initial.image.width, 'Framing follows subsequent resizes');
      }
      // Leave this asset displaced and enlarged to catch state leaking to the next asset.
      await button(main, 'Zoom in').click();
      await pan(page, main);
    }
  }

  await tab(page, 'Adjust', 'Art purposes').click();
  await select('wide.png');
  await button(main, 'Actual size').click();
  const {image}=await geometry(main), field=name=>page.getByRole('spinbutton',{name,exact:true});
  async function drag(x,y,dx,dy) {
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:4});await page.mouse.up();
  }
  await drag(image.cx+50,image.cy+30,-100,-60);
  assert.equal(await field('width').inputValue(),'100');
  assert.equal(await field('height').inputValue(),'60');
  const selected=main.getByRole('group',{name:'Crop selection'});
  const initialX=Number(await field('x').inputValue());
  await drag(image.cx,image.cy,20,5);
  assert.equal(Number(await field('x').inputValue()),initialX+20);
  const corner=await selected.locator('[data-crop-handle=se]').boundingBox();
  await drag(corner.x+corner.width/2,corner.y+corner.height/2,10,10);
  assert.equal(await field('width').inputValue(),'110');
  assert.equal(await field('height').inputValue(),'70');
  await field('y').fill('0');
  await field('width').fill('100');
  await field('height').fill('150');
  await button(page, 'Create cropped revision').click();
  await page.getByRole('tabpanel', { name: 'History', exact: true }).waitFor();
  await button(page, 'Compare').click();
  await page.getByLabel('Comparison revision').selectOption('');
  const comparison = figures.first();
  await comparison.getByRole('img', { name: 'Comparison artwork' }).waitFor();
  framed(await geometry(comparison), 16);
  framed(await geometry(main), 2 / 3);
  await resize(app, page, 980, 650);
  const compact = await geometry(comparison);
  framed(compact, 16);
  const originalRevision = await geometry(main);
  framed(originalRevision, 2 / 3);
  await button(comparison, 'Zoom in').click();
  await pan(page, comparison);
  const untouched = await geometry(main);
  close(untouched.image.width, originalRevision.image.width, 'Comparison zoom is independent');
  close(untouched.image.cx, originalRevision.image.cx, 'Comparison pan is independent');
  await page.getByLabel('Comparison revision').selectOption({ label: 'Revision 1' });
  framed(await geometry(comparison), 2 / 3);
  assert.deepEqual(errors, []);
}

async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-art-viewer-'));
  let passed=false;
  try {
    for (const [name, source] of [['platformer', '../engine/example/depot'], ['adventure', '../engine/example/adventure']]) {
      const project = path.join(work, name);
      fs.cpSync(path.resolve(__dirname, source), project, { recursive: true });
      const env = { ...process.env, STUDIO_CODEX: path.join(work, 'offline.exe') };

      const args = ['--user-data-dir=' + path.join(work, name + '-profile')];
      const app = await launchDesktop({ executablePath, args, env });
      try {
        await exercise(app, project);
        console.log(`Verified ${name} crop drawing, moving, resizing, saved revision, zoom and compact comparison.`);
      } finally {
        await app.close();
      }
    }
    passed=true;
  } finally {
    if (!passed) console.error("Retained verification project:",work);
    if (passed && path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir())) fs.rmSync(work, { recursive: true, maxRetries: 20 });
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
