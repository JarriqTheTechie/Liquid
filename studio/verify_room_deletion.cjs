const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const { tab } = require('./verify_navigation.cjs');

const argument = process.argv[2];
const dev = argument === '--dev';
const executablePath = dev ? developmentExecutable() : path.resolve(argument ??
  path.join(__dirname, '../dist/Liquid-Windows-x64/Liquid.exe'));
const button = (page, name) => page.getByRole('button', { name, exact: true });
const relativeRoom = 'levels/disused-store.json';

async function main() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-verify-delete-room-'));
  const root = path.join(work, 'game');
  fs.cpSync(path.join(__dirname, '../engine/example/sideview_action'), root, { recursive: true });
  const read = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
  const put = (name, data) => fs.writeFileSync(path.join(root, name), JSON.stringify(data, null, 2) + '\n');
  const config = read('game.json');
  config.levels.splice(2, 0, {id: 'disused-store', path: relativeRoom});
  put('game.json', config);
  put(relativeRoom, { ...read('levels/signal-workshop.json'), id: 'disused-store', name: 'Disused store' });
  const story = read('story.json');
  story.rooms['disused-store'] = { jump: true };
  put('story.json', story);
  const env = {...process.env};
  let app;
  try {
    app = await launchDesktop({ executablePath, env,
      args: ['--user-data-dir=' + path.join(work, 'profile')] });
    await app.configure(async ({files, window}, folder) => {
      await window.resizeContent(1400,850);
      files.open = async () => ({ canceled: false, filePaths: [folder] });
    }, root);
    const page = await app.firstWindow();
    await button(page, 'Open project').click();
    const dialog = page.getByRole('dialog', { name: /Delete .*\?/ });
    const open = () => button(page, 'Delete room').click();
    const tree=page.getByRole('navigation',{name:'Room tree'});
    const room = name => page.locator('.scene-room-button').filter({hasText:name});
    await page.getByLabel('Room canvas',{exact:true}).waitFor();
    if(!await tree.isVisible())await button(page,'Show room tree').click();
    await tree.getByText('Signal House',{exact:true}).click();
    await room('Signal House').waitFor();
    await open();
    await dialog.getByRole('button', { name: /Signal Pier.*Door/ }).click();
    await room('Signal Pier').waitFor();
    assert.equal(await tab(page, 'Objects', 'Room purposes').getAttribute('aria-selected'), 'true');
    await tab(page, 'Rooms', 'Room purposes').click();
    await button(tree,'Disused store').click();
    await room('Disused store').waitFor();
    const width=page.getByLabel('Room width (px)'),height=page.getByLabel('Room height (px)');
    const before=Number(await width.inputValue()),oldHeight=await height.inputValue();
    await width.fill(String(before+64));await button(page,'Apply room size').click();
    await button(page,'Undo').click();
    assert.equal(Number(await width.inputValue()),before);
    await button(page,'Redo').click();
    assert.equal(Number(await width.inputValue()),before+64);
    assert.equal(await height.inputValue(),oldHeight);
    await open();
    await button(dialog, 'Delete room').click();
    await room('Trial Yard').waitFor();
    assert(!fs.existsSync(path.join(root, relativeRoom)));
    assert.equal(read('story.json').rooms['disused-store'], undefined);

    await button(page, 'Undo').click();
    await room('Disused store').waitFor();
    assert.equal(read(relativeRoom).id, 'disused-store');
    assert.equal(read('story.json').rooms['disused-store'].jump, true);
    await button(page, 'Redo').click();
    await room('Trial Yard').waitFor();
    assert(!fs.existsSync(path.join(root, relativeRoom)));
    await button(page, 'Project browser').click();
    await button(page, 'Open project').click();
    await room('Trial Yard').waitFor();
    assert.equal(await button(tree,'Disused store').count(), 0);

    await app.configure(async ({files, window}) => await window.resizeContent(1000,720));
    const docks=page.getByRole('group',{name:'Editor docks'});
    if(!await tree.isVisible()) {
      const files=docks.locator('[aria-controls$="-left"][aria-expanded=false]');
      if(await files.isVisible()) await files.click();
      else await button(page,'Project sidebar').click();
    }
    await button(tree,'Signal Pier').click();
    await room('Signal Pier').waitFor();
    if(!await button(page,'Delete room').isVisible())await button(docks,'Inspector').click();
    await open();
    await button(dialog, 'Campaign starting room').click();
    assert.equal(await page.getByLabel('Starting room').inputValue(), 'platform');
    console.log('Verified room reference links, transactional deletion, Undo, Redo, and reopen at wide and compact widths.');
  } finally {
    await app?.close();
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
