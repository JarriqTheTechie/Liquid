// Run with --dev after building Studio, or pass the unpacked release using --exe PATH.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {setTimeout: delay} = require('node:timers/promises');
const {parseArgs} = require('node:util');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {projectAction, tab, workflow, sidebarTab} = require('./verify_navigation.cjs');

const {values} = parseArgs({options: {
  dev: {type: 'boolean'},
  exe: {type: 'string'},
  'button-layout-only': {type: 'boolean'},
  'button-layout-screenshots': {type: 'string'},
  'tree-layout-only': {type: 'boolean'},
  'asset-folders-only': {type: 'boolean'},
  'object-clipboard-only': {type: 'boolean'},
  'rename-only': {type: 'boolean'},
  'trigger-fade-only': {type: 'boolean'},
  'use-system-clipboard': {type: 'boolean'},
  'rotation-only': {type: 'boolean'},
  'delete-only': {type: 'boolean'},
  'animation-link-only': {type: 'boolean'},
  'animation-project': {type: 'string'},
}});
const repo = path.resolve(__dirname, '..');
const executable = values.dev ? developmentExecutable() : path.resolve(values.exe ?? path.join(
  repo, 'dist/Liquid-Windows-x64/Liquid.exe',
));
const button = (scope, name) => scope.getByRole('button', {name, exact: true});
const field = (scope, name) => scope.getByLabel(name, {exact: true});
const read = (root, file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

async function persisted(condition, description) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = condition();
    if (value) return value;
    await delay(50);
  }
  assert.fail(description);
}

async function reveal(control) {
  await control.waitFor({state: 'attached'});
  while (!await control.isVisible()) {
    const handle = await control.evaluateHandle(input => {
      let summary;
      for (let row = input.parentElement; row; row = row.parentElement) {
        if (row instanceof HTMLDetailsElement && !row.open) summary = row.querySelector(':scope > summary');
      }
      return summary;
    });
    const summary = handle.asElement();
    try {
      assert(summary, 'The inspector control should be visible or inside a disclosure.');
      await summary.click();
    } finally { await handle.dispose(); }
  }
}

async function verifyButtonGaps(controls, minimum, context) {
  const bounds = await controls.evaluateAll(elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    return {name: element.getAttribute('aria-label') || element.textContent.trim() || element.title,
      left: box.left, right: box.right, top: box.top, bottom: box.bottom};
  }));
  assert(bounds.length > 1, context + ' should have multiple buttons.');
  for (const [i, a] of bounds.entries()) {
    for (const b of bounds.slice(i + 1)) {
      const x = Math.max(a.left - b.right, b.left - a.right);
      const y = Math.max(a.top - b.bottom, b.top - a.bottom);
      assert(Math.max(x, y) >= minimum - 0.5, `${context}: ${a.name} and ${b.name} need at least ${minimum}px between buttons.`);
    }
  }
}

async function verifyButtonHover(control) {
  await control.hover();
  assert(await control.evaluate(element => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return element.matches(':hover') && element.contains(hit);
  }), 'The hovered button should own its pointer target.');
}

async function verifyToolbarSpacing(toolbar, canvas) {
  const controls = toolbar.getByRole('button');
  assert(await controls.count() >= 15, 'Expected the scene, snapping, history, and layer tools.');
  await verifyButtonGaps(controls, 5, 'Viewport toolbar');
  const viewport = await toolbar.evaluate(bar => ({
    width: bar.clientWidth, innerWidth: bar.scrollWidth, bottom: bar.getBoundingClientRect().bottom,
  }));
  assert(viewport.innerWidth <= viewport.width + 1, 'The toolbar must fit without horizontal scrolling.');
  assert((await canvas.boundingBox()).y >= viewport.bottom - 1, 'The toolbar must end before the scene canvas begins.');
  const snap = button(toolbar, 'Snapping settings');
  await verifyButtonHover(snap);
  assert(await snap.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const label = range.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return label.left >= box.left + 3 && label.right <= box.right - 3 &&
      label.top >= box.top && label.bottom <= box.bottom;
  }), 'The hovered Snap text needs padding inside its own button.');
  await verifyButtonHover(button(toolbar, 'Show room tree'));
  await verifyButtonHover(button(toolbar, 'Toggle tile grid'));
  await verifyButtonGaps(controls, 5, 'Hovered viewport toolbar');
}

async function verifyInspectorSpacing(inspector) {
  const names = ['Open artwork', 'Open registered hooks', 'Add collider', 'Add trigger',
    'Play with contact overlay', 'Save branch as reusable scene', 'Scenery motion for harbor', 'Delete sprite'];
  for (const name of names) await button(inspector, name).waitFor();
  const controls = names.map(name => button(inspector, name)).reduce((group, control) => group.or(control));
  await verifyButtonGaps(controls, 6, 'Room inspector');
  const panel = await inspector.boundingBox();
  const play = await button(inspector, 'Play with contact overlay').boundingBox();
  const add = await button(inspector, 'Add trigger').boundingBox();
  const reusable = await button(inspector, 'Save branch as reusable scene').boundingBox();
  const deletion = await button(inspector, 'Delete sprite').boundingBox();
  assert(play.y - add.y - add.height >= 5.5, 'The contact playtest needs its own row below collision editing.');
  assert(reusable.y + reusable.height < deletion.y, 'Reusable scene actions should precede deletion.');
  for (const control of await controls.all()) {
    const box = await control.boundingBox();
    assert(box.x >= panel.x + 4 && box.x + box.width <= panel.x + panel.width - 4,
      'Inspector actions should stay inside the panel padding.');
    if (await control.isEnabled()) await verifyButtonHover(control);
  }
  await verifyButtonGaps(controls, 6, 'Hovered scene inspector');
}

async function verifyTreeGeometry(page, tree, longName, longAsset) {
  await sidebarTab(page,"Files");
  const assetMetrics=await page.getByRole("region",{name:"Files & Sprites",exact:true}).evaluate((assets,assetFile)=>{
    const dock=assets.closest('.editor-left');
    const dockRight=dock.getBoundingClientRect().left+dock.clientLeft+dock.clientWidth;
    const list=assets.querySelector('.editor-asset-files');
    const label=[...list.querySelectorAll('button')].find(row=>row.title===assetFile)?.lastElementChild;
    return {edges:[assets,assets.querySelector('header')].map(pane=>dockRight-pane.getBoundingClientRect().right),
      overflow:list.scrollWidth-list.clientWidth,
      truncated:!!label && label.scrollWidth>label.clientWidth && getComputedStyle(label).textOverflow==='ellipsis'};
  },longAsset);
  await sidebarTab(page,"Hierarchy");
  const metrics = await tree.evaluate(nav => {
    const bounds = nav.getBoundingClientRect();
    const dock = nav.closest('.editor-left');
    const dockRight = dock.getBoundingClientRect().left + dock.clientLeft + dock.clientWidth;
    const heading = nav.querySelector('.scene-pane-heading');
    const rows = Array.from(nav.querySelectorAll('.scene-tree-row'), row => {
      const icon = row.firstElementChild.getBoundingClientRect();
      const label = row.lastElementChild;
      const text = document.createRange();
      text.selectNodeContents(label);
      const visibility = row.parentElement.querySelector(':scope > .room-tree-visibility');
      const control = visibility?.getBoundingClientRect();
      return {
        group: row.closest('details')?.dataset.taskSection ?? 'Rooms',
        name: label.textContent,
        iconCenter: icon.left + icon.width / 2 - bounds.left,
        textStart: text.getBoundingClientRect().left - bounds.left,
        truncated: label.scrollWidth > label.clientWidth && getComputedStyle(label).textOverflow === 'ellipsis',
        rightMargin: control && bounds.right - control.right,
        controlGap: control && control.left - label.getBoundingClientRect().right,
      };
    });
    const actions = nav.closest('[data-floating-dock]').querySelectorAll(':scope > .floating-dock-header .floating-dock-actions button');
    return {rows, headingMargin: dockRight - actions[actions.length - 1].getBoundingClientRect().right,
      rightEdges: [nav, heading].map(pane => dockRight - pane.getBoundingClientRect().right),
      overflow: nav.parentElement.scrollWidth - nav.parentElement.clientWidth};
  });
  assert([...assetMetrics.edges,...metrics.rightEdges].every(inset => inset >= -1 && inset <= 20),
    'The tree, assets and their headers must fit the visible left dock, allowing room for a scrollbar. Right insets: ' + metrics.rightEdges);
  assert(assetMetrics.overflow <= 1, 'The project asset list should fit the dock without horizontal scrolling.');
  if (longAsset) assert(assetMetrics.truncated, 'The long project filename should ellipsize inside the asset dock.');
  assert(metrics.overflow <= 1, 'The tree should fit the dock without horizontal scrolling.');
  assert(metrics.headingMargin >= 0 && metrics.headingMargin <= 18, 'Header actions should sit at the right edge.');
  const groups = ['Rooms', 'Artwork', 'Gameplay objects'].map(group => {
    const rows = metrics.rows.filter(row => row.group === group);
    assert(rows.length >= 2, 'Expected multiple visible rows in ' + group);
    const first = rows[0];
    for (const row of rows) {
      assert(Math.abs(row.iconCenter - first.iconCenter) <= 2, `${group} icon moves with label length: ${row.name}`);
      assert(Math.abs(row.textStart - first.textStart) <= 2, `${group} label is out of alignment: ${row.name}`);
      if (group === 'Artwork') {
        assert(row.rightMargin != null && row.rightMargin >= 0 && row.rightMargin <= 16,
          `Visibility button should sit inside the right margin: ${row.name}`);
        assert(row.controlGap >= -1, `Artwork label overlaps its visibility button: ${row.name}`);
      }
    }
    return first;
  });
  const [room, art, gameplay] = groups;
  assert(room.iconCenter >= 8 && room.iconCenter <= 24, 'Room icons should start near the left edge.');
  assert(art.iconCenter - room.iconCenter >= 5 && art.iconCenter - room.iconCenter <= 18, 'Child rows should have a single shallow indent.');
  assert(Math.abs(art.iconCenter - gameplay.iconCenter) <= 2 && Math.abs(art.textStart - gameplay.textStart) <= 2,
    'Artwork and gameplay should share their icon and label columns.');
  if (longName) assert(metrics.rows.find(row => row.name === longName)?.truncated, 'The long artwork name should ellipsize.');
}

function verifyNative(project, env, door, zone) {
  const python = values.dev ? path.join(repo, '.venv/Scripts/python.exe') :
    path.join(path.dirname(executable), 'resources/runtime/python.exe');
  const result = spawnSync(python, ['-B', '-c', `
import os, sys
sys.path.insert(0, os.getcwd())
if sys.argv[1]:
    sys.path.insert(1, sys.argv[1])
import engine
from engine.input import Key
from main import Sideview

game = Sideview(resume=False)
door_id, zone_id = sys.argv[2:]
room = game.room.id
door = next(row for row in game.room.objects if row.id == door_id)
zone = next(row for row in game.room.objects if row.id == zone_id)
key = f"{room}/{door_id}"
runtime = game.rules.runtime
runtime.state["doors"][key] = False
assert not runtime.is_unlocked(room, door_id)
assert game.controller.position.x < zone.position.x

def tick(key, count=1):
    frame = engine.InputFrame(held=frozenset([key]))
    engine.run_headless(scene=game.manager, controls=game.controls, ticks=count, inputs=lambda _: frame)

tick(Key.D, 70)
assert runtime.is_unlocked(room, door_id), runtime.state["doors"]
game.controller.teleport(engine.Vec2(door.position.x + door.size.x / 2, game.room.spawn.y))
tick(Key.E)
assert game.room.id == door.target_level, game.room.id
`, values.dev ? repo : '', door, zone], {cwd: project, env, encoding: 'utf8', windowsHide: true, timeout: 30000});
  assert.equal(result.status, 0, result.stderr || result.error?.message || result.stdout);
}

async function verifyObjectClipboard(page, app, work, project, levelFile, tree, canvas) {
  // Chromium's clipboard is shared with other Windows applications, even in a fresh profile.
  // Use --use-system-clipboard on a disposable desktop to exercise the OS shortcuts.
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  const clipboard = async type => {
    if (values['use-system-clipboard']) {
      await page.keyboard.press(type === 'copy' ? 'Control+c' : 'Control+v');
    } else if (type === 'paste') {
      // Exercise Chromium's actual paste accelerator. Substitute only our test payload.
      const observed = await page.evaluateHandle(transfer => {
        const result = {trusted: false};
        window.addEventListener('paste', event => {
          Object.defineProperty(event, 'clipboardData', {value: transfer});
          result.trusted = event.isTrusted;
        }, {capture: true, once: true});
        return result;
      }, transfer);
      await page.keyboard.press('Control+v');
      assert(await observed.evaluate(result => result.trusted), 'Ctrl+V should deliver a native paste event.');
      await observed.dispose();
    } else {
      const handled = await page.evaluate(transfer => {
        transfer.clearData();
        const event = new ClipboardEvent('copy', {clipboardData: transfer, cancelable: true, bubbles: true});
        return !document.activeElement.dispatchEvent(event);
      }, transfer);
      assert(handled, 'The scene should copy the selected object from the focused control.');
    }
  };
  const save = async () => {
    await button(page, 'Save project').click();
    await page.getByTitle('Save project (Ctrl+S)', {exact: true}).waitFor();
  };
  const checkTextShortcuts = async () => {
    const search = field(page, 'Filter project assets');
    await search.focus();
    for (const type of ['copy', 'paste']) {
      const acceptsNativeEdit = await search.evaluate((input, {type, transfer}) => input.dispatchEvent(
        new ClipboardEvent(type, {clipboardData: transfer, cancelable: true, bubbles: true})), {type, transfer});
      assert(acceptsNativeEdit, `${type} in a text field should retain its native behavior.`);
    }
  };
  const original = read(project, levelFile);
  const source = original.world2d.entities.find(row => row.name === 'pier');
  const additions = (before, after, key) => after.filter(row => !before.some(old => old[key] === row[key]));
  await button(tree, source.name).click();
  await clipboard('copy');
  const oldPosition = original.world2d.transforms[source.transform].position;
  const position = field(page.getByRole('complementary', {name: 'Room inspector'}), 'Position X');
  await reveal(position);
  await position.fill(String(oldPosition.x + 75));
  await position.press('Tab');
  await checkTextShortcuts();
  await button(tree, 'harbor').click();
  await clipboard('paste');
  await clipboard('paste');
  await save();
  const pasted = read(project, levelFile).world2d;
  const copies = additions(original.world2d.entities, pasted.entities, 'name');
  assert.equal(copies.length, 2);
  assert.equal(new Set(copies.map(row => row.name)).size, 2);
  assert.equal(new Set([source.transform, ...copies.map(row => row.transform)]).size, 3);
  for (const copy of copies) {
    assert.deepEqual({...copy, name: source.name, transform: source.transform}, source);
  }
  assert.equal(pasted.transforms[source.transform].position.x, oldPosition.x + 75);
  assert.deepEqual(pasted.transforms[copies[0].transform].position, {x: oldPosition.x + 12, y: oldPosition.y + 12});
  assert.notDeepEqual(pasted.transforms[copies[0].transform].position, pasted.transforms[copies[1].transform].position);
  assert.equal(await button(tree, copies[1].name).getAttribute('aria-current'), 'true');
  await canvas.press('Control+z');
  await save();
  assert.deepEqual(additions(original.world2d.entities, read(project, levelFile).world2d.entities, 'name'), copies.slice(0, 1));
  const door = original.objects.find(row => row.kind === 'door');
  await button(tree, door.id).click();
  await clipboard('copy');
  const targetFile = 'levels/waiting.json';
  const target = read(project, targetFile);
  await button(tree, target.name).click();
  await button(tree, 'from-platform').waitFor();
  await canvas.focus();
  await clipboard('paste');
  await save();
  const doors = additions(target.objects, read(project, targetFile).objects, 'id');
  assert.equal(doors.length, 1);
  assert.deepEqual({...doors[0], id: door.id, x: door.x, y: door.y}, door);

  const adventure = path.join(work, 'Adventure');
  fs.cpSync(path.join(repo, 'engine/example/adventure'), adventure, {recursive: true});
  const campaign = () => read(adventure, 'campaign.json');
  const routes = campaign().routes;
  await button(page, 'Project browser').click();
  await app.configure(async ({files, window}, folder) => {
    files.open = async () => ({canceled: false, filePaths: [folder]});
  }, adventure);
  await button(page, 'Open project').click();
  const map = field(page, 'Adventure world map');
  await map.waitFor();
  await page.getByRole('navigation', {name: 'World collections'}).getByRole('button', {name: /Routes/}).click();
  await button(tree, routes[0].name).click();
  await clipboard('copy');
  await checkTextShortcuts();
  await button(tree, routes[1].name).click();
  await clipboard('paste');
  await clipboard('paste');
  await save();
  const after = campaign().routes;
  const routeCopies = additions(routes, after, 'id');
  assert.equal(routeCopies.length, 2);
  assert.notEqual(routeCopies[0].id, routeCopies[1].id);
  for (const row of routeCopies) {
    assert.equal(row.kind, routes[0].kind);
    assert.equal(row.width, routes[0].width);
    const delta = row.points[0][0] - routes[0].points[0][0];
    assert(delta > 0);
    assert.deepEqual(row.points, routes[0].points.map(point => point.map(value => value + delta)));
  }
  assert.notDeepEqual(routeCopies[0].points, routeCopies[1].points);
  await map.press('Control+z');
  await save();
  assert.deepEqual(campaign().routes, [...routes, routeCopies[0]]);
  await transfer.dispose();
}

async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-scene-proof-'));
  const env = {...process.env, STUDIO_RULE_SAVE_DIR: path.join(work, 'saves')};

  const args = ['--user-data-dir=' + path.join(work, 'profile')];
  if (values['animation-link-only']) args.push('--force-device-scale-factor=1.25');
  let passed = false;
  let page;
  const app = await launchDesktop({executablePath: executable, env, args, timeout: 45000});
  try {
    await app.configure(async ({files, window}, folder) => {
      await window.resize(1460, 875);
      files.open = async () => ({canceled: false, filePaths: [folder]});
    }, work);
    page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await tab(page, 'New').click();
    await button(page, 'Create side-view adventure').click();
    const name = 'Scene workspace proof';
    await field(page, 'Project name').fill(name);
    await button(page, 'Choose folder').click({timeout: 60000});
    const project = path.join(work, name);
    const levelFile = 'levels/platform.json';
    const viewport = page.getByRole('region', {name: 'Scene viewport'});
    const inspector = page.getByRole('complementary', {name: 'Room inspector'});
    const tree = page.getByRole('navigation', {name: 'Room tree'}).or(page.getByLabel('Room tree', {exact: true}));
    const canvas = field(viewport, 'Room canvas');
    await canvas.waitFor({timeout: 60000});
    assert.equal(await inspector.isVisible(), true, 'Inspector is docked by default.');
    assert.equal(await tree.isVisible(), true, 'Room tree is docked by default.');
    if (values['trigger-fade-only']) {
      const events = inspector.locator('.scene-event-editor');
      const add = events.getByText('Add event', {exact: true});
      const event = field(events, 'Scene event');
      const savedRules = () => read(project, 'rules.json').rules;
      const ruleFor = (rules, kind) => rules.find(rule => rule.when.event === kind && rule.when.source === 'platform/pier');
      const pier = button(tree, 'pier');
      await pier.click();
      const addTrigger = inspector.getByText('Add trigger', {exact: true});
      await reveal(addTrigger);
      await addTrigger.click();

      async function create(trigger, percent, raised) {
        await reveal(add);
        await add.click();
        const form = events.locator('.scene-event-create');
        await field(form, 'When').selectOption(trigger);
        await field(form, 'Then').selectOption('sprite.fade');
        assert.equal(await field(form, 'Fade target').inputValue(), 'platform/pier');
        assert.equal(Number(await field(form, 'Opacity (%)').inputValue()), percent);
        assert.equal(Number(await field(form, 'Duration (seconds)').inputValue()), 0.2);
        assert.equal(await field(form, 'Draw above player while faded').isChecked(), raised);
        await button(form, 'Create event').click();
        return event.inputValue();
      }

      const enterId = await create('trigger.entered', 70, true);
      await pier.click();
      const exitId = await create('trigger.exited', 100, false);
      assert.notEqual(exitId, enterId);
      await button(page, 'Save project').click();
      const created = await persisted(() => {
        if (!fs.existsSync(path.join(project, 'rules.json'))) return false;
        const rows = savedRules();
        return ruleFor(rows, 'trigger.entered') && ruleFor(rows, 'trigger.exited') && rows;
      }, 'Both owner-triggered rules should be saved.');
      const enter = ruleFor(created, 'trigger.entered');
      assert.equal(enter.when.filters.actor, 'platform/player');
      assert.equal(enter.then[0].target, 'platform/pier');
      assert.equal(enter.then[0].value, 0.7);
      assert.equal(enter.then[0].data.seconds, 0.2);
      assert.equal(enter.then[0].data.abovePlayer, true);
      assert.equal(ruleFor(created, 'trigger.exited').then[0].value, 1);

      await event.selectOption(enterId);
      await button(events, 'Delete rule').click();
      assert.equal(await event.inputValue(), exitId);
      await button(page, 'Undo').click();
      await event.selectOption(enterId);
      await button(events, 'Edit event').click();
      await button(page, 'Edit actions').click();
      const percent = page.locator('.rule-flow-action:visible').getByLabel('Opacity (%)', {exact:true});
      await percent.fill('65');
      await percent.press('Tab');
      await button(page, 'Save project').click();
      await persisted(() => ruleFor(savedRules(), 'trigger.entered')?.then[0].value === 0.65, 'The edited fade should save.');
      await button(page.getByRole('region', {name: 'Gameplay task'}), 'Delete rule').click();
      await button(page, 'Save project').click();
      await persisted(() => !ruleFor(savedRules(), 'trigger.entered'), 'Deleting a rule in the event sheet should save.');
      assert(ruleFor(savedRules(), 'trigger.exited'));

      await tab(page, 'Event catalog').click();
      await field(page, 'Find events').fill('trigger.exited');
      const existing = page.getByRole('region', {name:'Existing rules', exact:true});
      await existing.getByRole('button', {name:/Delete/}).click();
      await button(page, 'Save project').click();
      await persisted(() => !ruleFor(savedRules(), 'trigger.exited'), 'Deleting the last attached event should save.');
      assert.deepEqual(savedRules(), created.filter(rule => rule.id !== enterId && rule.id !== exitId));
      assert.deepEqual(errors, []);
      passed = true;
      console.log('Verified attached trigger entry and exit, no-code fade editing, delete in all event views, undo, and saved rules.');
      return;
    }
    if (values['object-clipboard-only']) {
      await verifyObjectClipboard(page, app, work, project, levelFile, tree, canvas);
      assert.deepEqual(errors, []);
      passed = true;
      console.log('Verified room and Adventure copy/paste, repeated Ctrl+V, text focus, undo, and saved objects using ' +
        (values['use-system-clipboard'] ? 'the Windows clipboard.' : 'isolated clipboard data.'));
      return;
    }
    if (values['asset-folders-only']) {
      const left = 'art/east/sign.svg', right = 'art/west/sign.svg', root = 'dock-icon.svg';
      await button(page, 'Project browser').click();
      for (const file of [left, right, root]) {
        const dest = path.join(project, file);
        fs.mkdirSync(path.dirname(dest), {recursive: true});
        fs.copyFileSync(path.join(project, 'art/harbor.svg'), dest);
      }
      await app.configure(async ({files, window}, folder) => {
        files.open = async () => ({canceled: false, filePaths: [folder]});
      }, project);
      await button(page, 'Open project').click();
      const dock = page.getByRole('region', {name: 'Files & Sprites', exact: true});
      await sidebarTab(page,'Files');
      const folders = button(dock, 'Folders'), art = button(dock, 'art');
      const item = file => button(dock, file);
      const search = dock.getByRole('searchbox');
      await item(left).waitFor();
      assert(await item(right).isVisible(), 'The flat list includes both nested files.');
      await folders.click();
      await item(root).waitFor();
      assert.equal(await art.getAttribute('aria-expanded'), 'false');
      assert.equal(await item(left).isVisible(), false);
      await art.click();
      await item('art/east').press('Enter');
      await item(left).click();
      assert.equal(await item(left).getAttribute('aria-pressed'), 'true');
      assert(await button(dock, 'Place').isEnabled());
      assert.equal(await item(right).isVisible(), false);
      await search.fill('sign.svg');
      await item(left).waitFor();
      await item(right).waitFor();
      assert.equal(await item(root).isVisible(), false);
      await search.fill('no-such-project-asset');
      await dock.getByText('No matching assets.', {exact: true}).waitFor();
      await search.fill('');
      await item(left).waitFor();
      assert.equal(await item(right).isVisible(), false, 'Clearing the filter restores the collapsed west folder.');
      await folders.click();
      await item(right).waitFor();
      assert.equal(await item(left).getAttribute('aria-pressed'), 'true');
      await folders.click();
      await item('art/west').click();
      await item(right).dblclick();
      const artwork = page.getByRole('combobox', {name: 'Project artwork', exact: true});
      await artwork.waitFor({state: 'attached'});
      assert.equal(await artwork.inputValue(), right, 'Opening a same-named file should edit its exact path.');
      assert.deepEqual(errors, []);
      passed = true;
      console.log('Verified flat and folder views, nested assets with duplicate names, root files, filtering, selection and source editing.');
      return;
    }
    const workspaces=page.getByRole('navigation',{name:'Studio workspaces'});
    assert.deepEqual(await workspaces.getByRole('button').allTextContents(),['Room','Art','Animation','Gameplay','Playtest','World Map',
      'Interface','Audio','Dialogue','Sequences','Combat','HUD (Game Interface)','Lighting & Particles','Effects & Shaders','Multi-Game Links']);
    assert.deepEqual((await viewport.getByRole('toolbar',{name:'Viewport tools'}).getByRole('button').allTextContents()).slice(0,3),['Select','Pan','Add']);
    const openTree = async () => {
      if (!await tree.isVisible()) await button(page, 'Show room tree').click();
      await tree.waitFor();
    };
    const assertTreeSelection = async name => {
      await openTree();
      assert.equal(await button(tree, name).getAttribute('aria-current'), 'true');
      if (!await inspector.isVisible()) await button(page, 'Inspector').click();
      await inspector.waitFor();
    };
    if (values['rename-only']) {
      const dialog = page.getByRole('dialog', {name: 'Rename object', exact: true});
      const input = dialog.getByRole('textbox', {name: 'Object name', exact: true});
      const sprite = doc => doc.world2d.entities.find(node => node.name === 'pier');
      const arrival = doc => doc.objects.find(row => row.id === 'from-waiting');
      const oldDoc = read(project, levelFile);
      const oldSprite = sprite(oldDoc);
      const oldArrival = arrival(oldDoc);
      const waiting = 'levels/waiting.json';
      const oldDoor = read(project, waiting).objects.find(row => row.id === 'to-platform');
      assert.equal(oldDoor.targetArrival, oldArrival.id);
      const spriteName = 'Ferry Pier Sign';
      const arrivalName = 'West Platform Entrance';
      const save = async (find, expected) => {
        await button(page, 'Save project').click();
        await persisted(() => find(read(project, levelFile))?.displayName === expected,
          'The saved display name should be ' + expected);
      };

      await button(tree, oldSprite.name).click();
      const position = field(inspector, 'Position X');
      await reveal(position);
      await position.press('F2');
      assert.equal(await dialog.count(), 0, 'F2 should leave a focused property input alone.');
      await button(tree, oldSprite.name).press('F2');
      await input.fill('   ');
      assert(await button(dialog, 'Rename').isDisabled(), 'Whitespace alone cannot name a scene object.');
      await input.fill('Discard me');
      await input.press('Escape');
      await dialog.waitFor({state: 'hidden'});
      await assertTreeSelection(oldSprite.name);
      await button(tree, oldSprite.name).press('F2');
      await input.fill(spriteName);
      await input.press('Enter');
      await dialog.waitFor({state: 'hidden'});
      await assertTreeSelection(spriteName);
      await save(sprite, spriteName);
      assert.deepEqual(sprite(read(project, levelFile)), {...oldSprite, displayName: spriteName});

      await button(page, 'Undo').click();
      await button(tree, oldSprite.name).waitFor();
      await save(sprite, oldSprite.displayName);
      await button(page, 'Redo').click();
      await button(tree, spriteName).waitFor();
      await save(sprite, spriteName);

      await button(tree, oldArrival.id).click({button: 'right'});
      const contextMenu = page.getByRole('group', {name: 'Object actions', exact: true});
      await button(contextMenu, 'Rename object').click();
      await input.fill(arrivalName);
      await button(dialog, 'Rename').click();
      await dialog.waitFor({state: 'hidden'});
      await assertTreeSelection(arrivalName);
      await save(arrival, arrivalName);
      assert.deepEqual(arrival(read(project, levelFile)), {...oldArrival, displayName: arrivalName});
      assert.deepEqual(read(project, waiting).objects.find(row => row.id === oldDoor.id), oldDoor);

      await app.configure(async ({files, window}, folder) => {
        files.open = async () => ({canceled: false, filePaths: [folder]});
      }, project);
      await button(page, 'Project browser').click();
      await button(page, 'Open project').click();
      await canvas.waitFor();
      await button(tree, arrivalName).click();
      await assertTreeSelection(arrivalName);
      await button(tree, spriteName).click();
      await button(inspector, 'Rename object').click();
      assert.equal(await input.inputValue(), spriteName);
      await input.press('Escape');
      await button(tree, 'Player').click();
      await button(tree, 'Player').press('F2');
      await input.fill('Danny');
      await input.press('Enter');
      await assertTreeSelection('Danny');
      await save(doc => doc.world2d.entities.find(node => node.name === 'player'), 'Danny');
      await workflow(page, 'Gameplay');
      await tab(page, 'Event sheet').click();
      const references = button(page, 'Map and references');
      if (!await references.isVisible()) await page.locator('summary[aria-label="Rule settings"]').click();
      await references.click();
      const objects = field(page, 'Referenced object');
      await objects.selectOption('platform/pier');
      assert.match(await objects.locator('option:checked').innerText(), /Ferry Pier Sign/);
      assert.deepEqual(errors, []);
      passed = true;
      console.log('Verified scene object renaming, keyboard and context actions, undo/redo, stable door references, and names after reopening.');
      return;
    }
    if (values['button-layout-only']) {
      const toolbar = viewport.getByRole('toolbar', {name: 'Viewport tools'});
      const screenshots = values['button-layout-screenshots'];
      if (screenshots) fs.mkdirSync(screenshots, {recursive: true});
      const resize = async width => {
        await app.configure(async ({files, window}, size) => await window.resizeContent(size, 930), width);
        await page.waitForFunction(size => innerWidth === size, width);
      };
      const snapping = page.getByRole('dialog', {name: 'Snapping settings', exact: true});
      await button(toolbar, 'Snapping settings').click();
      await snapping.getByLabel('Enable snapping').check();
      await button(snapping, 'Done').click();
      for (const width of [1540, 1120, 1000]) {
        await resize(width);
        await verifyToolbarSpacing(toolbar, canvas);
        if (screenshots) await toolbar.screenshot({path: path.join(screenshots, `toolbar-${width}.png`)});
      }
      for (const width of [1540, 1000]) {
        await resize(width);
        await openTree();
        await button(tree, 'harbor').click();
        await inspector.waitFor();
        await reveal(inspector.getByText('Open registered hooks', {exact: true}));
        await reveal(inspector.getByText('Add collider', {exact: true}));
        await verifyInspectorSpacing(inspector);
        if (screenshots) await inspector.screenshot({path: path.join(screenshots, `inspector-${width}.png`)});
      }
      assert.deepEqual(errors, []);
      passed = true;
      console.log('Verified scene toolbar wrapping, button padding, and hover targets in the viewport and inspector.');
      return;
    }
    if (values['tree-layout-only']) {
      const longName = 'Ferry terminal passenger information sign with an exceptionally long artwork name';
      const fixture = read(project, levelFile);
      const graphic = fixture.world2d.entities.find(node => node.name === 'pier');
      assert(graphic, 'The example must contain a decorative sprite.');
      graphic.name = longName;
      const longAsset = 'art/FerryTerminalPassengerInformationSignArtworkReferenceForAllDeparturesAndArrivals' + path.extname(graphic.texture);
      await button(page, 'Project browser').click();
      fs.writeFileSync(path.join(project, levelFile), JSON.stringify(fixture, null, 2));
      fs.copyFileSync(path.join(project, graphic.texture), path.join(project, longAsset));
      await app.configure(async ({files, window}, folder) => {
        files.open = async () => ({canceled:false, filePaths:[folder]});
      }, project);
      await button(page, 'Open project').click();
      const label = button(tree, longName);
      const visibility = button(tree, 'Show ' + longName + ' in viewport');
      for (const width of [1460, 1000]) {
        await app.configure(async ({files, window}, size) => await window.resizeContent(size, 760), width);
        await page.waitForFunction(compact => matchMedia('(max-width:1099px)').matches === compact, width < 1100);
        await openTree();
        await label.waitFor();
        await verifyTreeGeometry(page, tree, longName, longAsset);
        await visibility.click();
        assert.equal(await visibility.getAttribute('aria-pressed'), 'false');
        await visibility.click();
        await label.click();
        await openTree();
        assert.equal(await label.getAttribute('aria-current'), 'true', 'The truncated row should select the artwork.');
      }
      assert.deepEqual(errors, []);
      passed = true;
      console.log('Verified room, artwork and gameplay tree gutters, icon columns, long names and right-side controls at desktop and compact widths.');
      return;
    }
    await verifyTreeGeometry(page,tree);
    if (values['delete-only']) {
      const objectId = 'step-up';
      const spriteName = 'pier';
      const mechanic = {kind: 'ladder', id: 'delete-test-ladder', x: 210, y: 120, width: 18, height: 96, speed: 84};
      await button(page, 'Project browser').click();
      const fixture = read(project, levelFile);
      fixture.mechanics ??= {};
      (fixture.mechanics.stages ??= []).push(mechanic);
      fs.writeFileSync(path.join(project, levelFile), JSON.stringify(fixture, null, 2));
      await app.configure(async ({files, window}, folder) => {
        files.open = async () => ({canceled: false, filePaths: [folder]});
      }, project);
      await button(page, 'Open project').click();
      await canvas.waitFor();

      const save = async () => {
        await button(page, 'Save project').click();
        await page.getByTitle('Save project (Ctrl+S)', {exact: true}).waitFor();
      };
      const select = async name => {
        await openTree();
        await button(tree, name).click();
        await inspector.waitFor();
      };
      const cases = [
        {name: objectId, find: room => room.objects.find(object => object.id === objectId)},
        {name: spriteName, find: room => room.world2d.entities.find(entity => entity.name === spriteName)},
        {name: mechanic.id, find: room => room.mechanics?.stages?.find(stage => stage.id === mechanic.id)},
      ];
      await select(spriteName);
      const position = field(inspector, 'Position X');
      await reveal(position);
      await position.press('Delete');
      await save();
      assert.deepEqual(cases[1].find(read(project, levelFile)), cases[1].find(fixture),
        'Delete inside a property input must leave the selected sprite in the room.');

      for (const {name, find} of cases) {
        const original = find(read(project, levelFile));
        assert(original, `Missing fixture item ${name}.`);
        await select(name);
        await canvas.press('Delete');
        await save();
        await persisted(() => !find(read(project, levelFile)), `Delete did not remove ${name}.`);
        await canvas.press('Control+z');
        await save();
        const restored = await persisted(() => find(read(project, levelFile)), `Undo did not restore ${name}.`);
        assert.deepEqual(restored, original, `Undo changed ${name}.`);
      }
      assert(fs.existsSync(path.join(project, cases[1].find(fixture).texture)), 'Removing a sprite must leave its art asset in the project.');
      await select('Player');
      await canvas.press('Delete');
      await page.locator('footer.statusbar').getByText(/artwork is in use/i).waitFor();
      await inspector.getByText('Used by', {exact: true}).waitFor();
      await save();
      assert(read(project, levelFile).world2d.entities.some(entity => entity.name === 'player'),
        'Delete must preserve the required player sprite.');
      assert.deepEqual(errors, []);
      passed = true;
      console.log('Verified scene Delete and Undo for objects, artwork, and mechanics, with text-entry and reference protection.');
      return;
    }
    if (values['animation-link-only']) {
      const animation = page.getByRole('region', {name:'Animation task',exact:true});
      const preview = page.locator('[data-floating-dock="animation-preview"]:visible');
      const selectedName = locator => locator.evaluate(select => select.selectedOptions[0]?.textContent.trim());
      const zoomTools = scope => scope.getByRole('group', {name: 'Preview zoom', exact: true});
      const zoomLevel = tools => field(tools, 'Preview zoom level').innerText();
      async function artworkPixels(canvas, minimumHeight = 1, maximumHeight = Number.MAX_SAFE_INTEGER) {
        const bounds = await page.waitForFunction(({element, minimumHeight, maximumHeight}) => {
          const {width, height} = element;
          const pixels = element.getContext('2d').getImageData(0, 0, width, height).data;
          let left = width, right = 0, top = height, bottom = 0;
          for (let y = 0; y < height; y += 4) for (let x = 0; x < width; x += 4) {
            if (pixels[(y * width + x) * 4 + 3] < 24) continue;
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
          }
          if (bottom - top < minimumHeight || bottom - top > maximumHeight) return false;
          return {width, height, drawnHeight: bottom - top, centerX: (left + right) / 2, centerY: (top + bottom) / 2};
        }, {element: await canvas.elementHandle(), minimumHeight, maximumHeight}, {polling: 100});
        const result = await bounds.jsonValue();
        await bounds.dispose();
        return result;
      }
      async function assertPreviewStage() {
        await preview.waitFor();
        const [stage, library, timeline] = await Promise.all([
          preview.boundingBox(),animation.getByRole('complementary',{name:'Clip library'}).boundingBox(),
          animation.getByRole('region',{name:'Timeline',exact:true}).boundingBox(),
        ]);
        assert(stage.height >= 100 && stage.width >= 120, 'The docked animation preview has usable space.');
        assert(stage.x >= library.x + library.width - 2, 'The clip library sits alongside the preview.');
        assert(timeline.y >= stage.y + stage.height - 2, 'The timeline sits below the preview.');
        return stage;
      }
      async function openAnimationFor(name,actorName=name) {
        await openTree();
        await button(tree, name).click();
        await button(inspector, 'Edit animation').click();
        await animation.waitFor();
        assert.equal(await tab(page, 'Clips & Poses', 'Animation purposes').getAttribute('aria-selected'), 'true');
        assert.equal(await selectedName(field(animation,'Actor')), actorName);
      }
      async function returnToSelection(name) {
        await button(page, 'Return to map').click();
        await canvas.waitFor();
        await assertTreeSelection(name);
      }
      await openAnimationFor('Player','player');
      await button(animation,'walk').click();
      const frames=page.getByRole('group',{name:'Clip frames'});
      await button(frames,'Frame 2').click();
      assert.equal(await button(frames,'Frame 2').getAttribute('aria-pressed'),'true');
      if (process.env.STUDIO_PLAYER_TASK_SCREENSHOT)
        await page.screenshot({path:process.env.STUDIO_PLAYER_TASK_SCREENSHOT});
      await returnToSelection('Player');
      await openAnimationFor('wind-tree');
      await field(animation, 'New clip name').waitFor();
      await assertPreviewStage();
      const spritePreview = field(preview, 'Sprite clip preview');
      const spriteArt = await artworkPixels(spritePreview.locator('canvas'));
      if (process.env.STUDIO_SPRITE_TASK_SCREENSHOT)
        await page.screenshot({path:process.env.STUDIO_SPRITE_TASK_SCREENSHOT});
      assert(spriteArt.drawnHeight > spriteArt.height * .2, 'The sprite preview should show the placed artwork.');
      assert(Math.abs(spriteArt.centerX - spriteArt.width / 2) < spriteArt.width * .1 &&
        Math.abs(spriteArt.centerY - spriteArt.height / 2) < spriteArt.height * .1, 'The sprite should be centered.');
      await tab(preview, 'In scene', 'Preview view').click();
      await field(preview,'Room canvas').waitFor();
      assert.equal(await page.getByLabel('Room canvas', {exact:true}).filter({visible:true}).count(), 1);
      await tab(preview, 'Artwork', 'Preview view').click();
      await spritePreview.waitFor();
      await returnToSelection('wind-tree');

      const fixture = path.resolve(values['animation-project'] ?? path.join(repo, 'dist', 'Lumenwake-Orbital-Deco-Studio-Project'));
      const lensFile = 'levels/lens.json';
      assert(fs.existsSync(path.join(fixture, lensFile)), 'Pass --animation-project with a Lumenwake Orbital Deco Studio project.');
      const vectorProject = path.join(work, 'Lumenwake');
      fs.cpSync(fixture, vectorProject, {recursive: true});
      const lens = read(vectorProject, lensFile);
      const crown = lens.world2d.entities.find(node => node.name === 'crown-mechanism');
      assert.equal(crown?.kind, 'rig', 'The Lens Crown fixture should contain its cutout rig.');
      await app.configure(async ({files, window}, project) => {
        files.open = async () => ({canceled: false, filePaths: [project]});
      }, vectorProject);
      await button(page, 'Project browser').click();
      await button(page, 'Open project').click({timeout:120000});
      await canvas.waitFor({timeout:90000});
      await openTree();
      await button(tree, lens.name).click();
      await openAnimationFor(crown.name);
      assert.equal(await button(animation,crown.initial_clip).getAttribute('aria-pressed'),'true');
      await field(animation, 'Scrub rig').waitFor();
      await page.waitForFunction(() => document.activeElement?.matches('.clip-library-list button[aria-pressed=true]'));
      const rigPreview = field(preview, 'Cutout rig preview');
      await rigPreview.waitFor();
      async function assertRigPreview(previousWidth) {
        const size = await page.waitForFunction(oldWidth => {
          const canvas = document.querySelector('[data-floating-dock="animation-preview"] canvas[aria-label="Cutout rig preview"]');
          const rect = canvas?.getBoundingClientRect();
          if (!rect || rect.width === oldWidth || devicePixelRatio <= 1) return false;
          if (Math.abs(canvas.width - Math.round(rect.width * devicePixelRatio)) > 1 ||
              Math.abs(canvas.height - Math.round(rect.height * devicePixelRatio)) > 1) return false;
          const stage = canvas.closest('[data-floating-dock="animation-preview"]').getBoundingClientRect();
          const offset = rect.x + rect.width / 2 - (stage.x + stage.width / 2);
          return {width: rect.width, height: rect.height, offset};
        }, previousWidth);
        const art = await size.jsonValue();
        await size.dispose();
        const stage = await assertPreviewStage();
        assert(art.width >= stage.width * .8 && art.height >= stage.height - 120, 'The rig canvas should fill the artwork area beneath its controls.');
        assert(Math.abs(art.offset) <= 2, `The rig canvas should be horizontally centered. Offset was ${art.offset}px.`);
        return art;
      }
      const initialRig = await assertRigPreview();
      const rigLibrary=animation.getByRole('complementary',{name:'Clip library'});
      await button(rigLibrary,'Duplicate').click();
      await button(rigLibrary,'Rename').click();
      await field(rigLibrary,'Rename clip').fill('studio-test-pose');
      await button(rigLibrary,'Save name').click();
      const poseKeys=animation.getByRole('group',{name:'Bone keyframes'}).locator('.pose-key');
      assert(await poseKeys.count()>0);
      await poseKeys.first().click();
      assert(await field(animation,'Key time (seconds)').isVisible());
      await button(rigLibrary,'Delete rig clip').click();
      await button(page.getByRole('dialog',{name:'Delete rig clip'}),'Delete').click();
      await button(rigLibrary,crown.initial_clip).click();
      const rigTools = zoomTools(preview);
      assert.equal(await zoomLevel(rigTools), '100%');
      const fittedArt = await artworkPixels(rigPreview);
      await button(rigTools, 'Zoom in').click();
      assert.equal(await zoomLevel(rigTools), '125%');
      const zoomedArt = await artworkPixels(rigPreview, fittedArt.drawnHeight * 1.15);
      assert.equal(zoomedArt.width, fittedArt.width, 'Preview zoom should preserve the canvas backing width.');
      assert.equal(zoomedArt.height, fittedArt.height, 'Preview zoom should preserve the canvas backing height.');
      const box = await rigPreview.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 40, y, {steps: 5});
      await page.mouse.up();
      assert((await artworkPixels(rigPreview)).centerX > zoomedArt.centerX + 20,
        'Dragging a zoomed preview should pan the artwork.');
      await button(rigTools, 'Fit preview').click();
      assert.equal(await zoomLevel(rigTools), '100%');
      const refit = await artworkPixels(rigPreview, fittedArt.drawnHeight - 4, fittedArt.drawnHeight + 4);
      assert(Math.abs(refit.centerX - fittedArt.centerX) <= 4, 'Fit should restore the original center.');
      await button(rigTools, 'Zoom in').click();
      await button(rigTools, 'Zoom out').click();
      assert.equal(await zoomLevel(rigTools), '100%');
      await page.mouse.move(x, y);
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, -80);
      await page.keyboard.up('Control');
      await page.waitForFunction(level => Number.parseInt(level.textContent, 10) > 100,
        await field(rigTools, 'Preview zoom level').elementHandle());
      await button(rigTools, 'Fit preview').click();
      const stageScreenshot = process.env.STUDIO_ANIMATION_STAGE_SCREENSHOT;
      if (stageScreenshot) await page.screenshot({path: stageScreenshot});
      await app.configure(async ({files, window}) => await window.resize(1320, 810));
      const resizedRig = await assertRigPreview(initialRig.width);
      assert(resizedRig.width < initialRig.width && resizedRig.height < initialRig.height, 'The rig preview should reflow on resize.');
      await tab(preview, 'In scene', 'Preview view').click();
      await field(preview,'Room canvas').waitFor();
      assert.equal(await page.getByLabel('Room canvas', {exact:true}).filter({visible:true}).count(), 1);
      assert.equal(await rigPreview.isVisible(), false);
      await tab(preview, 'Artwork', 'Preview view').click();
      await assertRigPreview();
      await tab(page, 'Simulate', 'Animation purposes').click();
      const playback = page.getByRole('region', {name: 'Animation playback', exact: true});
      const playbackRig = field(playback, 'Cutout rig preview');
      await playbackRig.waitFor();
      assert((await playbackRig.boundingBox()).height >= 100, 'The playback rig has usable space in the task panel.');
      assert.equal(await field(animation,'Animation actor').inputValue(),crown.name);
      const playbackTools = zoomTools(playback);
      await button(playbackTools, 'Zoom in').click();
      assert.equal(await zoomLevel(playbackTools), '125%');
      await returnToSelection(crown.name);
      assert.deepEqual(errors, []);
      passed = true;
      console.log('Verified central animation previews, zoom and fit, HiDPI resize, and return to the scene selection.');
      return;
    }
    const initialCanvas = await canvas.boundingBox();
    await button(page, 'Close room tree').click();
    await page.waitForFunction(width=>document.querySelector('.scene-viewport canvas').getBoundingClientRect().width>width,initialCanvas.width);
    await button(page, 'Room files').click();
    const projectAssets=page.getByRole('region',{name:'Files & Sprites',exact:false});
    await projectAssets.waitFor();
    assert.deepEqual(await canvas.boundingBox(), initialCanvas, 'Opening project assets restores the left dock.');
    await sidebarTab(page,'Hierarchy');
    assert(await tree.isVisible(), 'Returning to Hierarchy shows the scene tree in the same dock.');
    await button(page, 'Close room tree').click();
    const dimensions = read(project, levelFile);
    const doorId = 'door-1';
    const zoneId = 'zone-1';
    const object = id => read(project, levelFile).objects.find(item => item.id === id);
    const eventRule = () => read(project, 'rules.json').rules.find(row => row.when?.source === `platform/${zoneId}`);
    const logic = button(viewport, 'Show logic layer');
    const zoom = viewport.locator('.canvas-status .mono').last();
    const centerOfCanvas = async () => {
      const box = await canvas.boundingBox();
      return {x: box.x + box.width / 2, y: box.y + box.height / 2};
    };
    const cameraReadout = async () => {
      const center = await centerOfCanvas();
      await page.mouse.move(center.x - 1, center.y - 1);
      await page.mouse.move(center.x, center.y);
      const coordinate = await viewport.locator('.canvas-status .mono').first().textContent();
      return {point: coordinate.match(/-?\d+/g).map(Number), zoom: await zoom.textContent()};
    };
    const assertCentered = (actual, expected, description) => {
      assert.ok(actual.every((value, index) => Math.abs(value - expected[index]) <= 1),
        `${description} Expected ${expected}, got ${actual}.`);
    };
    const resize = async (width, height) => {
      const previousWidth = (await canvas.boundingBox()).width;
      await app.configure(async ({files, window}, size) => await window.resize(...size), [width, height]);
      await page.waitForFunction(oldWidth => {
        const node = document.querySelector('.scene-viewport canvas');
        const rect = node.getBoundingClientRect();
        return rect.width !== oldWidth && node.width === Math.round(rect.width * devicePixelRatio);
      }, previousWidth);
    };
    const roomCenter = [dimensions.width / 2, dimensions.height / 2];
    const firstFrame = await cameraReadout();
    assertCentered(firstFrame.point, roomCenter, 'The scene should open centered.');
    await resize(1050, 675);
    const narrowFrame = await cameraReadout();
    assertCentered(narrowFrame.point, roomCenter, 'The fitted scene should stay centered at smaller sizes.');
    assert.notEqual(narrowFrame.zoom, firstFrame.zoom, 'The fitted room should scale to the available viewport.');
    await resize(1460, 875);

    async function worldPoint(x, y) {
      const box = await canvas.boundingBox();
      const zoom = Math.max(.08, Math.min((box.width - 38) / dimensions.width, (box.height - 48) / dimensions.height, 3));
      return {x: box.x + (box.width - dimensions.width * zoom) / 2 + x * zoom,
        y: box.y + (box.height - dimensions.height * zoom) / 2 + y * zoom};
    }
    const fit = () => viewport.getByTitle('Fit room', {exact: true}).click();
    async function clickWorld(x, y) {
      const point = await worldPoint(x, y);
      await page.mouse.click(point.x, point.y);
    }
    async function dragWorld(x, y, endX, endY) {
      const a = await worldPoint(x, y), b = await worldPoint(endX, endY);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, {steps: 8});
      await page.mouse.up();
    }
    async function place(type) {
      await button(page, 'Add').click();
      const add = page.getByRole('dialog', {name:'Add to scene'});
      await field(add, 'Find something to add').fill(type);
      await button(add, type).click();
      await fit();
    }

    const artwork = dimensions.world2d.entities.find(item => item.name === 'wind-tree');
    const originalPose = dimensions.world2d.transforms[artwork.transform];
    const {x: treeX, y: treeY} = originalPose.position;
    if (await logic.getAttribute('aria-pressed') === 'true') await logic.click();
    await button(viewport, 'Rotate artwork').click();
    await fit();
    await dragWorld(treeX + 20, treeY, treeX, treeY + 20);
    const rotation = field(inspector, 'Rotation (°)');
    await reveal(rotation);
    const bodyRotation = Number(await rotation.inputValue());
    assert(Math.abs(bodyRotation - (originalPose.rotation_degrees ?? 0) - 90) < 3, `Rotation was ${bodyRotation}°`);
    await assertTreeSelection(artwork.name);

    const dial = viewport.locator('[data-rotation-dial]');
    await dial.waitFor();
    const centerOf = locator => locator.evaluate(element => {
      const {x, y, width, height} = element.getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2};
    });
    const [pivot, handle] = await Promise.all([
      centerOf(dial.locator('[data-rotation-ring]')),
      centerOf(dial.locator('[data-rotation-handle]')),
    ]);
    const moveAroundDial = async degrees => {
      const radians = degrees * Math.PI / 180;
      const dx = handle.x - pivot.x, dy = handle.y - pivot.y;
      await page.mouse.move(pivot.x + dx * Math.cos(radians) - dy * Math.sin(radians),
        pivot.y + dx * Math.sin(radians) + dy * Math.cos(radians), {steps: 5});
    };
    const travel = 107;
    const snappedRotation = Math.round((bodyRotation + travel) / 15) * 15;
    await page.mouse.move(handle.x, handle.y);
    await page.keyboard.down('Shift');
    await page.mouse.down();
    for (const angle of [35, 70, travel]) await moveAroundDial(angle);
    await page.waitForFunction(expected => Number.parseFloat(
      document.querySelector('[data-rotation-angle]')?.textContent,
    ) === expected, snappedRotation);
    const rotationPreview = process.env.STUDIO_SCENE_ROTATION_SCREENSHOT;
    if (rotationPreview) await page.screenshot({path: rotationPreview});
    await page.mouse.up();
    await page.keyboard.up('Shift');
    const rotated = Number(await rotation.inputValue());
    assert.equal(rotated, snappedRotation, 'The dial should apply the same snapped angle shown during the drag.');

    const treePoint = await worldPoint(treeX, treeY);
    await page.mouse.click(treePoint.x, treePoint.y, {button: 'right'});
    const cloneObject = button(viewport, 'Clone object');
    await cloneObject.waitFor();
    await page.keyboard.press('Escape');
    await cloneObject.waitFor({state: 'hidden'});
    await canvas.waitFor();
    await page.mouse.click(treePoint.x, treePoint.y, {button: 'right'});
    await cloneObject.click();
    const copyName = `${artwork.name}-1`;
    await assertTreeSelection(copyName);
    assert.equal(Number(await rotation.inputValue()), rotated);
    await button(page, 'Save project').click();
    const savedArt = await persisted(() => {
      const {world2d} = read(project, levelFile);
      return world2d.entities.some(item => item.name === copyName) && world2d;
    }, 'The duplicated artwork was not saved.');
    const original = savedArt.entities.find(item => item.name === artwork.name);
    const copy = savedArt.entities.find(item => item.name === copyName);
    assert.equal(copy.texture, original.texture);
    assert.notEqual(copy.transform, original.transform);
    assert.equal(savedArt.transforms[original.transform].rotation_degrees, rotated);
    assert.equal(savedArt.transforms[copy.transform].rotation_degrees, rotated);
    assert.deepEqual(savedArt.transforms[copy.transform].position, {x: treeX + 12, y: treeY + 12});
    if (values['rotation-only']) {
      assert.deepEqual(errors, []);
      passed = true;
      console.log('Verified artwork rotation from the sprite and dial, live snapped degrees, duplication, and save.');
      return;
    }

    const fittedZoom = await zoom.textContent();
    const center = await centerOfCanvas();
    await page.mouse.move(center.x, center.y);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -85);
    await page.keyboard.up('Control');
    await page.waitForFunction(value => document.querySelector('.scene-viewport .canvas-status .mono:last-of-type')?.textContent !== value, fittedZoom);
    const zoomed = await zoom.textContent();
    assert.notEqual(zoomed, fittedZoom);
    const unpanned = await cameraReadout();
    await page.mouse.down({button: 'middle'});
    await page.mouse.move(center.x + 37, center.y + 22, {steps: 4});
    await page.mouse.up({button: 'middle'});
    const panned = await cameraReadout();
    assert.notDeepEqual(panned, unpanned, 'Panning should change the world point under the cursor.');
    await resize(1050, 675);
    const resizedPan = await cameraReadout();
    assertCentered(resizedPan.point, panned.point, 'Resizing should preserve the world point at the center of a manual view.');
    assert.equal(resizedPan.zoom, panned.zoom);
    await resize(1460, 875);
    const appearance=inspector.locator('details[data-task-section="Appearance"]');
    if(!await appearance.evaluate(el=>el.open))await appearance.locator('summary').click();
    await appearance.getByRole('combobox',{name:/^Material/}).waitFor();
    assert(await canvas.isVisible() && await inspector.isVisible(), 'Task details preserve the viewport and Inspector.');
    await inspector.locator('details[data-task-section="Appearance"] > summary').click();
    await canvas.waitFor();
    assert.equal(await zoom.textContent(), zoomed);
    await assertTreeSelection(copyName);
    assert.deepEqual(await cameraReadout(), panned, 'Coming back from details should restore the same pan and zoom.');
    await fit();
    assertCentered((await cameraReadout()).point, roomCenter, 'Fit room should reset the camera to the room center.');

    const backgrounds = [];
    for (const mode of ['Light', 'Dark']) {
      await projectAction(page, 'Appearance');
      const dialog = page.getByRole('dialog', {name: 'Appearance', exact: true});
      await dialog.getByRole('radio', {name: mode, exact: true}).check();
      await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, mode.toLowerCase());
      await button(dialog, 'Done').click();
      await reveal(rotation);
      const compact = await rotation.evaluate(input => {
        const row = input.closest('.scene-property-row');
        const label = row.firstElementChild.getBoundingClientRect();
        const field = input.getBoundingClientRect();
        const css = getComputedStyle(input);
        return {height: row.getBoundingClientRect().height, labelEnd: label.right, fieldStart: field.left,
          fieldBg: css.backgroundColor, fieldFg: css.color};
      });
      assert(compact.height <= 30 && compact.labelEnd < compact.fieldStart, `Compact property row in ${mode} mode`);
      assert.notEqual(compact.fieldFg, compact.fieldBg);
      backgrounds.push(compact.fieldBg);
    }
    assert.notEqual(...backgrounds);
    await button(viewport, 'Select').click();

    if (await logic.getAttribute('aria-pressed') === 'false') await logic.click();
    await place('Door');
    await clickWorld(390, 190);
    await openTree();
    await button(tree, doorId).click();
    const destination = field(inspector, 'Destination room');
    await reveal(destination);
    await destination.selectOption('waiting');
    await field(inspector, 'Destination arrival').selectOption('from-platform');
    await button(viewport, 'Resize').click();
    await fit();
    await dragWorld(414, 222, 443, 228);
    await button(page, 'Save project').click();
    const door = await persisted(() => object(doorId)?.targetArrival === 'from-platform' && object(doorId), 'The door was not saved.');
    assert.equal(door.targetLevel, 'waiting');
    assert(door.width >= 48 && door.height >= 35, JSON.stringify(door));

    await openTree();
    await button(tree, copyName).click();
    await fit();
    const doorPoint = await worldPoint(door.x + door.width / 2, door.y + door.height / 2);
    await page.mouse.click(doorPoint.x, doorPoint.y, {button: 'right'});
    await cloneObject.waitFor();
    await page.keyboard.press('Enter');
    const doorCopyId = `${doorId}-1`;
    await assertTreeSelection(doorCopyId);
    await button(page, 'Save project').click();
    const doorCopy = await persisted(() => object(doorCopyId), 'The cloned door was not saved.');
    assert.deepEqual(doorCopy, {...door, id: doorCopyId, x: door.x + 12, y: door.y + 12});
    await button(page, 'Undo').click();
    await button(page, 'Save project').click();
    await persisted(() => !object(doorCopyId), 'Undo did not remove the cloned door.');

    await place('Trigger zone');
    await dragWorld(145, 190, 207, 223);
    await assertTreeSelection(zoneId);
    await button(viewport, 'Select').click();
    await fit();
    await logic.click();
    assert.equal(await logic.getAttribute('aria-pressed'), 'false');
    await clickWorld(170, 204);
    await button(inspector, 'Add event').waitFor({state: 'hidden'});
    await logic.click();
    assert.equal(await logic.getAttribute('aria-pressed'), 'true');
    await clickWorld(170, 204);
    const addEvent = button(inspector, 'Add event');
    await reveal(addEvent);
    await addEvent.click();
    await field(inspector, 'When').selectOption('zone.entered');
    await field(inspector, 'Then').selectOption('door.unlock');
    await field(inspector, 'Door').selectOption(`platform/${doorId}`);
    await button(inspector, 'Create event').click();
    await button(inspector, `Select ${doorId}`).waitFor();
    await button(page, 'Save project').click();

    await page.waitForFunction(()=>document.querySelector('.wf-save')?.matches(':enabled[title="Save project (Ctrl+S)"]'));
    const rule = await persisted(() => object(zoneId) && eventRule(), 'The new zone and rule were not saved together.');
    const zone = object(zoneId);
    assert(zone.width >= 58 && zone.height >= 28, JSON.stringify(zone));
    assert.equal(rule.room, 'platform');
    assert.deepEqual(rule.when, {event: 'zone.entered', source: `platform/${zoneId}`, filters: {actor: 'platform/player'}});
    assert.deepEqual(rule.then, [{type: 'door.unlock', target: `platform/${doorId}`}]);

    await button(page, 'Undo').click();
    await persisted(() => !object(zoneId) && !eventRule(), 'Undo should restore both the level and rules.');
    assert.deepEqual(object(doorId), door);
    await page.waitForFunction(()=>document.querySelector('.wf-save')?.matches(':enabled'));
    await button(page, 'Redo').click();
    await persisted(() => object(zoneId) && eventRule()?.id === rule.id, 'Redo should restore the same zone and rule.');
    assert.deepEqual(eventRule(), rule);

    await app.configure(async ({files, window}, folder) => {
      files.open = async () => ({canceled: false, filePaths: [folder]});
    }, project);
    await button(page, 'Project browser').click();
    await button(page, 'Open project').click();
    await canvas.waitFor();
    await openTree();
    await button(tree, zoneId).click();
    await reveal(field(inspector, 'Scene event'));
    assert.equal(await field(inspector, 'Scene event').inputValue(), rule.id);
    await button(page, 'Play').click();
    await page.getByTitle('Stop playtest', {exact: true}).waitFor();
    await button(page, 'Stop').click();
    assert.equal(await field(inspector, 'Scene event').inputValue(), rule.id);
    verifyNative(project, env, doorId, zoneId);
    assert.deepEqual(errors, []);
    passed = true;
    console.log('Verified viewport rotation, duplication and camera return, compact Light and Dark properties, door placement and resize, Logic hit-testing, contextual event editing, joint Undo/Redo, reopen, and native traversal.');
  } catch (error) {
    if (page && !page.isClosed()) {
      const status = await page.locator('.statusbar:visible, [role="alert"]:visible').allTextContents();
      if (status.length) console.log('Studio status:', status.map(message => message.trim()).join(' | '));
    }
    throw error;
  } finally {
    await app.close();
    if (passed && path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir()))
      fs.rmSync(work, {recursive: true, maxRetries: 4});
    else console.log('Verification workspace:', work);
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
