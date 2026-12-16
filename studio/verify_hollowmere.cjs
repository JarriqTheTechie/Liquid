// Create each tutorial build kit and finished game through the regular project browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {projectAction, tab} = require('./verify_navigation.cjs');

const dev = process.argv[2] === '--dev';
const executablePath = dev ? developmentExecutable() : path.resolve(process.argv[2] ??
  path.join(__dirname, '../dist/Liquid-Windows-x64/Liquid.exe'));
const games = [
  ['hollowmere-lantern-post', 'The Lantern Post', 'bellhop', 1],
  ['hollowmere-underbriar', 'Underbriar', 'sideview', 2],
  ['hollowmere-ashwake', 'Ashwake', 'sideview-action', 2],
  ['hollowmere-crooked-ferry', 'The Crooked Ferry', 'sideview-action', 2],
  ['hollowmere-ledger', 'The Hollowmere Ledger', 'adventure', 1],
];
const read = filename => JSON.parse(fs.readFileSync(filename, 'utf8'));
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-hollowmere-'));
  const userData = path.join(work, 'profile');
  const env = {...process.env, STUDIO_CODEX: path.join(work, 'offline.exe')};

  const app = await launchDesktop({
    executablePath,
    args: ['--user-data-dir=' + userData],
    env,
  });
  let passed = false;
  try {
    await app.configure(async ({files, window}, folder) => {
      await window.resize(1460, 940);
      files.open = async () => ({canceled: false, filePaths: [folder]});
    }, work);
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', error => {errors.push(error.message);console.error(error.stack||error.message);});
    const tutorial = page.getByRole('region', {name: 'Build tutorial', exact: true});
    const newTab = tab(page, 'New');
    const openTab = tab(page, 'Open');
    async function closeProject() {
      await button(page, 'Project browser').click();
      await newTab.waitFor();
    }
    for (const [identity, title, starter, scenes] of games) {
      for (const mode of ['blank', 'example']) {
        const name = title + (mode === 'blank' ? ' Kit' : ' Finished');
        const root = path.join(work, name);
        await newTab.click();
        const card = button(page, 'Create ' + title);
        await card.waitFor();
        await page.waitForFunction(title => {
          const element = Array.from(document.querySelectorAll('.starter-tile')).find(
            element => element.getAttribute('aria-label') === 'Create ' + title,
          )?.querySelector('img');
          return element?.complete && element.naturalWidth > 0;
        }, title);
        await card.click();
        const start = page.getByLabel('Start with', {exact: true});
        assert.equal(await start.inputValue(), 'blank');
        await start.selectOption({label: mode === 'blank' ? 'Build kit' : 'Finished game'});
        await page.getByLabel('Project name', {exact: true}).fill(name);
        await button(page, 'Choose folder').click();
        const canvasName = starter === 'adventure' ? 'Adventure world map' : 'Room canvas';
        await page.getByLabel(canvasName, {exact: true}).waitFor();

        const config = read(path.join(root, 'game.json'));
        assert.equal(config.starter, starter);
        assert.equal(config.tutorialStarter, identity);
        assert.equal(config.artProfile, 'hand-painted');
        assert.equal(Boolean(config.blank), mode === 'blank');
        assert(fs.existsSync(path.join(root, 'project.toml')));
        const painted = fs.readdirSync(path.join(root, 'art'), {recursive: true}).filter(file => file.endsWith('.png'));
        assert(painted.length >= 2, title + ' should include a painted scene and character.');
        if (starter === 'adventure') {
          const campaign = read(path.join(root, 'campaign.json'));
          assert.equal(campaign.districts.length, mode === 'blank' ? 1 : 2);
        } else {
          assert.equal(config.levels.length, mode === 'blank' ? 1 : scenes);
        }

        if (mode === 'example') {
          assert.equal(await tutorial.count(), 0);
          await projectAction(page, 'Build tutorial');
        }
        await tutorial.waitFor();
        await page.getByRole("navigation", {name: starter==="adventure" ? "World tree" : "Room tree", exact:true}).waitFor();
        await tutorial.getByText(title, {exact: true}).waitFor();
        const lesson = tutorial.getByRole('combobox', {name: /Lesson/});
        assert.equal(await lesson.inputValue(), '0');
        await tutorial.getByRole('checkbox', {name: 'Lesson complete'}).check();
        await button(tutorial, 'Next').click();
        assert.equal(await lesson.inputValue(), '1');
        assert.equal(await tutorial.getByRole('progressbar').getAttribute('value'), '1');
        if (mode === 'blank') {
          await closeProject();
          await openTab.click();
          await button(page, name).click();
          await page.getByLabel(canvasName, {exact: true}).waitFor();
          await projectAction(page, 'Build tutorial');
          assert.equal(await lesson.inputValue(), '1');
          assert.equal(await tutorial.getByRole('progressbar').getAttribute('value'), '1');
        }
        if (identity === 'hollowmere-ledger' && mode === 'blank') {
          await app.configure(async ({files, window}) => await window.resize(900, 760));
          await tutorial.waitFor({state: 'visible'});
          await button(tutorial, 'Close build tutorial').click();
          assert.equal(await tutorial.count(), 0);
          await projectAction(page, 'Build tutorial');
          assert.equal(await lesson.inputValue(), '1');
          await app.configure(async ({files, window}) => await window.resize(1460, 940));
        }
        await closeProject();
      }
    }
    assert.deepEqual(errors, []);
    console.log('Five Hollowmere cards created painted build kits and finished games with persistent guides.');
    passed = true;
  } finally {
    await app.close();
    if (passed && path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir()))
      fs.rmSync(work, {recursive: true, force: true});
    else if (!passed) console.error('Hollowmere fixtures retained in', work);
  }
}

verify().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
