// Exercise reference selection through the renderer and real file picker boundary.
// --real replaces the deterministic test provider with the signed-in local provider.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { parseArgs } = require('node:util');
const {workflow} = require('./verify_navigation.cjs');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const { values } = parseArgs({
  options: { exe: { type: 'string' }, dev: { type: 'boolean' }, real: { type: 'boolean' } },
});
const exe = path.resolve(
  values.exe ??
    (values.dev
      ? developmentExecutable()
      : path.join(__dirname, '../dist/Liquid-Windows-x64/Liquid.exe')),
);

async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-art-controls-'));
  const env = { ...process.env };
  const source=path.join(__dirname,'../engine/example/depot/art/door.png');
  const gate=path.join(work,'continue');
  if (!values.real) {
    env.STUDIO_CODEX=require('./verification/codex_fixture.cjs').buildFixture();
    env.STUDIO_CODEX_FIXTURE=path.join(work,'fixture.json');
    fs.writeFileSync(env.STUDIO_CODEX_FIXTURE,JSON.stringify({image:source,waitFor:gate,model:'fixture',effort:'low'}));
  }
  const args = ['--user-data-dir=' + path.join(work, 'profile')];
  const app = await launchDesktop({ executablePath: exe, args, env });
  try {
    const ref = path.join(work, 'Door reference.jpg');
    const jpeg = await app.page.evaluate(async encoded=>{
      const image=new Image();image.src='data:image/png;base64,'+encoded;await image.decode();
      const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
      canvas.getContext('2d').drawImage(image,0,0);return canvas.toDataURL('image/jpeg',.9).split(',')[1];
    },fs.readFileSync(source).toString('base64'));
    fs.writeFileSync(ref,Buffer.from(jpeg,'base64'));
    await app.configure(async ({files, window}, { ref, work }) => {
        files.open = async (...args) => ({
          canceled: false,
          filePaths: /folder|directory/i.test(args.at(-1).title) ? [work] : [ref],
        });
      },
      { ref, work },
    );
    const page = await app.firstWindow(),
      btn = (name) => page.getByRole('button', { name, exact: true });
    const purpose = (name) => page.getByRole('tablist', { name: 'Art purposes' }).getByRole('tab', { name, exact: true });
    const disclosure = (label) => page.locator('.art-form summary:visible').filter({ hasText: label });

    const issues = [];
    page.on('pageerror', (err) => issues.push(err.message));
    await page.getByRole('tab', {name: 'New', exact: true}).click();
    await btn('Create from Depot').click();
    await page.getByLabel('Project name').fill('Art proof');
    await btn('Choose folder').click();
    await page.getByLabel('Room canvas').waitFor();
    await workflow(page, 'Animation');
    await page.getByRole('tablist',{name:'Animation purposes'}).getByRole('tab',{name:'Simulate',exact:true}).click();
    await page.getByLabel('Animation clip',{exact:true}).selectOption('walk');
    assert.equal(await page.locator('summary[aria-label="Controller simulation"]').count(),0);
    await btn('Play clip').click();
    await page.waitForFunction(()=>Number(document.querySelector('[aria-label="Preview playhead"]').value)>0);
    await btn('Pause clip').click();
    await btn('Edit clip').click();
    assert.equal(await page.getByRole('button',{name:'walk',exact:true}).getAttribute('class'),'on');
    await workflow(page, 'Art');
    await purpose('Create & Revise').click();
    assert.equal(await page.getByLabel('Reasoning effort', {exact:true}).isVisible(), false);
    assert.equal(await page.getByLabel('Artwork format', {exact:true}).isVisible(), false);
    await page.getByLabel('Art direction', {exact:true}).fill('Keeper prompt');
    assert(await btn('Add reference images…').isVisible());
    await btn('Add reference images…').click();
    const remove = btn('Remove reference Door reference.jpg');
    await remove.waitFor();
    const picture = page.locator('.asset-refs li img').first();
    assert(
      await picture.evaluate(
        (img) =>
          (img.complete && img.naturalWidth > 0) ||
          new Promise((resolve) => {
            img.onload = () => resolve(img.naturalWidth > 0);
            img.onerror = () => resolve(false);
          }),
      ),
    );
    await remove.click();
    assert.equal(await remove.count(), 0);
    await btn('Add reference images…').click();
    await remove.waitFor();
    const catalog = () => page.evaluate(() => window.studio.invoke('artCatalog'));
    const library = (await catalog()).requestReferences;
    assert.equal(library.length, 1);
    assert(!library[0].file.includes(work) && library[0].file.startsWith('.studio/'));
    fs.unlinkSync(ref);
    assert(fs.existsSync(path.join(work, 'Art proof', library[0].file)));
    await purpose('Create & Revise').focus();
    await page.keyboard.press('End');
    await page.getByRole('tabpanel', { name: 'Batch Art Queue', exact: true }).waitFor();
    await page.keyboard.press('ArrowLeft');
    await page.getByRole('tabpanel', { name: 'Styles & References', exact: true }).waitFor();
    assert.equal(await btn('Save preset').isVisible(), false);
    await page.keyboard.press('Home');
    await page.getByRole('tabpanel', { name: 'Library', exact: true }).waitFor();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.getByLabel('Art direction', {exact:true}).inputValue(), 'Keeper prompt');
    await page.getByRole('group',{name:'Request references (1)',exact:true}).waitFor();
    for (const size of [[980,650],[1440,930]]) {
      await app.configure(async ({files, window}, wh) => await window.resizeContent(...wh), size);
      const bounds = await page.locator('.art-layout').evaluate(root => {
        const form=[...document.querySelectorAll('.art-form')].find(form=>form.checkVisibility());
        const controls=form.getBoundingClientRect(),stage=root.querySelector('.art-stage').getBoundingClientRect();
        const left=Math.min(controls.left,stage.left),right=Math.max(controls.right,stage.right);
        return {width:right-left,left,right,viewport:innerWidth,stage:stage.width,controls:controls.width};
      });
      assert(bounds.width > 600 && bounds.left >= 0 && bounds.right <= bounds.viewport + 1 && bounds.controls >= 200 && bounds.stage >= 250,
        'Art controls and preview fit the window: ' + JSON.stringify(bounds));
      assert(await page.locator('.art-submit button.primary').evaluate(button=>{
        const b=button.getBoundingClientRect();
        const point=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
        return b.top>=0 && b.bottom<=innerHeight && button.contains(point);
      }), 'The generation action fits above the fold');
    }
    console.log(
      'External JPEG imported, previewed, removed, reused and pinned once inside the private project library.',
    );
    {
      await btn('New artwork').click();
      await page.getByLabel('Artwork name', {exact:true}).fill('Door');
      await disclosure('Output settings').click();
      assert.equal(await page.getByLabel('Target PNG', {exact:true}).inputValue(),'art/door-2.png');
      await page.getByLabel('Artwork name', {exact:true}).fill('Test Vault');
      assert.equal(await page.getByLabel('Target PNG', {exact:true}).inputValue(),'art/test-vault.png');
      await page
        .getByLabel('Art direction')
        .fill(
          'Use the attached reference for the upright silhouette. Draw a small closed teal vault door with a round brass handle, centered with a transparent background, for a top-down pixel art game.',
        );
      await disclosure('Generation settings').click();
      await page.getByLabel('Reasoning effort', { exact: true }).selectOption('low');
      await page.evaluate(() => {
        window.__artStages = [];
        window.studio.onArtProgress((p) => window.__artStages.push(p));
      });
      await btn('Generate image').click();
      await page.getByRole('progressbar', { name: 'Asset generation progress', exact: true }).waitFor();
      await workflow(page, 'Room');
      await page.getByRole('progressbar', { name: 'Current asset progress', exact: true }).waitFor();
      if (!values.real) {
        await workflow(page,'Build');
        await page.getByRole('tab',{name:'Objects',exact:true}).click();
        await page.getByLabel('Selected object',{exact:true}).selectOption('to-sorting');
        const section=page.locator('details[data-task-section="Placement"]:visible');
        if (!await section.evaluate(el=>el.open)) await section.locator('summary').click();
        const x=page.getByLabel('x',{exact:true});
        const next=Number(await x.inputValue())+1;
        await x.fill(String(next));
        await page.getByTitle('Save changes (Ctrl+S)',{exact:true}).click();
        await page.getByTitle('Save project (Ctrl+S)',{exact:true}).waitFor();
        const room=JSON.parse(fs.readFileSync(path.join(work,'Art proof/levels/dispatch.json'),'utf8'));
        assert.equal(room.objects.find(row=>row.id==='to-sorting').x,next);
        await page.evaluate(()=>window.studio.invoke('saveArtDefaults',{styleId:'prompt-driven',model:'fixture',effort:'low'}));
        assert(!fs.existsSync(gate));
      }
      await workflow(page, 'Art');
      if (!values.real) {
        await purpose('Styles & References').click();
        await page.getByRole('progressbar', {name:'Asset generation progress'}).waitFor();
        fs.writeFileSync(gate,"continue");
      }
      await page.waitForFunction(
        () => window.__artStages.some((p) => p.status !== 'running'),
        {},
        { timeout: 540000 },
      );
      const records = await page.evaluate(() => window.__artStages);
      assert.equal(records.at(-1).status, 'ready', records.at(-1).label);
      assert(records.some((p) => p.provider?.name === 'Codex') && records.every((p) => p.elapsedMs >= 0));
      const v = (await catalog()).versions.find((v) => v.target === 'art/test-vault.png');
      if (!values.real) assert.equal((await catalog()).defaults.styleId,'prompt-driven');
      assert.equal(v.requestReferences[0].id, library[0].id);
      assert(!fs.existsSync(path.join(work, 'Art proof/art/test-vault.png')));
      if (!values.real) assert.equal(await purpose('Styles & References').getAttribute('aria-selected'), 'true');
      await workflow(page, 'Room');
      await btn('Review draft').click();
      assert.equal(await purpose('History').getAttribute('aria-selected'),'true');
      await btn('Use in game').click();
      await btn('Active revision').waitFor();
      console.log(
        'Generated a draft with its external reference. The stage and progress bar stayed visible after leaving Art.',
      );
    }
    // Exercise a real draft, compare and adopt without requiring a provider session.
    await purpose('Adjust').click();
    await page.getByLabel('Project artwork', {exact:true}).selectOption('art/door.png');
    await page.getByRole('spinbutton', {name:'width', exact:true}).fill('10');
    await page.getByRole('spinbutton', {name:'height', exact:true}).fill('12');
    await page.getByLabel('Crop destination').fill('art/crop-proof.png');
    await btn('Create cropped revision').click();
    await page.getByRole('tabpanel', {name:'History', exact:true}).waitFor();
    await btn('Use in game').waitFor();
    await btn('Compare').click();
    await page.getByLabel('Comparison revision').selectOption({label:'Revision 1'});
    await page.getByRole('img', {name:'Comparison artwork'}).waitFor();
    await btn('Use in game').click();
    await btn('Active revision').waitFor();
    assert(fs.existsSync(path.join(work, 'Art proof/art/crop-proof.png')));
    await purpose('Create & Revise').click();
    const format=page.getByLabel('Artwork format',{exact:true});
    if(await format.isVisible())await disclosure('Output settings').click();
    await workflow(page, 'Room');
    await page.keyboard.press('Control+k');
    const search=page.getByRole('combobox',{name:'Find a command'});
    await search.fill('Artwork format');await search.press('Enter');
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Artwork format');
    assert(await format.isVisible());
    const imported=path.join(work,'external-door.png');
    fs.copyFileSync(source,imported);
    await app.configure(async ({files, window},file)=>{files.open=async()=>({canceled:false,filePaths:[file]});},imported);
    await btn('Import artwork…').click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="Project artwork"]')?.value==='art/external-door.png');
    assert(fs.readFileSync(path.join(work,'Art proof/art/external-door.png')).equals(fs.readFileSync(source)));
    if (!values.real) {
      const original=path.join(work,'Art proof');
      const next=path.join(work,'Other project');
      fs.cpSync(path.join(__dirname,'../engine/example/depot'),next,{recursive:true});
      const receipt=path.join(work,'switch-request'),release=path.join(work,'switch-release');
      fs.writeFileSync(env.STUDIO_CODEX_FIXTURE,JSON.stringify({image:source,waitFor:release,receipt,model:'fixture',effort:'low'}));
      const originalState=fs.readFileSync(path.join(original,'.studio/art.json'),'utf8');
      await page.evaluate(projectPath=>{
        window.__pendingArtwork=window.studio.invoke('generateArt',{projectPath,target:'art/during-switch.png',
          prompt:'Draw a door.',styleId:'prompt-driven',model:'fixture',effort:'low'}).then(()=>'',error=>String(error));
      },original);
      const deadline=Date.now()+30000;
      while (!fs.existsSync(receipt) && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,50));
      assert(fs.existsSync(receipt),'The provider received the request before switching projects.');
      app.files.open=async()=>({canceled:false,filePaths:[next]});
      await page.getByTitle('Project browser',{exact:true}).click();
      await btn('Open project').click();
      await page.getByLabel('Room canvas').waitFor();
      fs.writeFileSync(release,'continue');
      assert.match(await page.evaluate(()=>window.__pendingArtwork),/active project changed/i);
      assert.equal(fs.readFileSync(path.join(original,'.studio/art.json'),'utf8'),originalState);
      assert(!(await catalog()).versions.some(row=>row.target==='art/during-switch.png'));
      console.log('While generating, a scene save and art defaults persisted; switching projects discarded the stale provider result.');
    }
    console.log('Verified clip playback without a controller, keyboard access to output settings, reference-guided drafts, offline artwork import, crop, comparison and adoption.');
    assert.deepEqual(issues, []);
  } finally {
    await app.close();
    if (path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir()))
      fs.rmSync(work, { recursive: true, maxRetries: 4 });
  }
}
verify().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
