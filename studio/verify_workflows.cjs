// Exercise the same navigation and focus contracts on the two project formats in a real Studio window.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {parseArgs} = require('node:util');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');

const {values} = parseArgs({options:{
  dev:{type:'boolean'}, exe:{type:'string'}, screenshots:{type:'string'}, 'header-only':{type:'boolean'},
}});
const root = path.resolve(__dirname, '..');
const workflows = map => [map, 'Art', 'Animation', 'Gameplay', 'Playtest'];
async function showNavigation(page,nav){
  if(!await nav.isVisible())await page.getByRole('button',{name:'Project sidebar',exact:true}).click();
}

async function resize(app, page, width, height) {
  const client = await app.configure(async ({files, window}, size) => {
    await window.resizeContent(...size);
    return window.size();
  }, [width, height]);
  await page.waitForFunction(([w, h]) => Math.abs(innerWidth-w)<=2 && Math.abs(innerHeight-h)<=2, client);
}

async function verifyHeader(app, page, temp) {
  const button = (name, scope = page) => scope.getByRole('button', {name, exact:true});
  await app.configure(async ({files, window}, folder) => {
    files.open = async () => ({canceled:false, filePaths:[folder]});
  }, temp);
  const sizes = [[1460, 875], [980, 650]];
  for (const [width, height] of sizes) {
    await resize(app, page, width, height);
    await button('Appearance').click();
    await button('Done', page.getByRole('dialog', {name:'Appearance', exact:true})).click();
  }
  await page.getByRole('tab', {name:'New', exact:true}).click();
  await button('Create side-view adventure').click();
  await page.getByLabel('Project name', {exact:true}).fill('Header layout proof');
  await button('Choose folder').click();
  await button('Play').waitFor();
  const nav = page.getByRole('navigation', {name:'Studio workspaces'});
  for (const [width, height] of sizes) {
    await resize(app, page, width, height);
    await showNavigation(page,nav);
    assert.deepEqual((await nav.getByRole('button').allTextContents()).slice(0,5),workflows('Room'));
    await checkLayout(page, 'Studio toolbar at ' + width);
    await button('Art',nav).focus();
    await page.keyboard.press('Enter');
    await showNavigation(page,nav);
    assert.equal(await button('Art',nav).getAttribute('aria-current'), 'page');
    await button('Room',nav).click();
  }
  await button('Project Settings').click();
  await page.getByRole('tablist', {name:'Settings categories'}).waitFor();
}

async function checkLayout(page, label) {
  const issues = await page.evaluate(()=>{
    const viewport = document.documentElement.clientWidth;
    const result = [];
    if(document.documentElement.scrollWidth > viewport+1) result.push('Window scrolls horizontally');
    // These controls must remain reachable without scrolling or overlapping another action.
    const surface = document.querySelector('.workflow-shell');
    const visible = b=>b.getClientRects().length && !b.closest('[hidden],[inert]');
    for(const selector of ['.animation-workspace','.rules-workspace']) {
      if([...document.querySelectorAll(selector)].filter(visible).length>1) result.push('Repeated editor panel: '+selector);
    }
    for(const button of surface.querySelectorAll('button')) {
      if(!visible(button)) continue;
      const box = button.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
      if(box.left<0 || box.right>viewport+1 || !button.contains(hit))
        result.push('Covered top-bar control: '+(button.getAttribute('aria-label')||button.textContent));
    }
    for(const tab of document.querySelectorAll('[role="tab"]')) {
      if(!visible(tab)) continue;
      const box=tab.getBoundingClientRect();
      if(box.x < -1 || box.right > viewport+1) result.push('Clipped purpose tab: '+tab.textContent);
    }
    return result;
  });
  assert.deepEqual(issues,[],label);
}

async function verify() {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-workflows-'));
  const env={...process.env,STUDIO_CODEX:path.join(temp,'offline.exe')};

  const args=['--user-data-dir='+path.join(temp,'profile')];
  const executablePath=values.dev ? developmentExecutable() : path.resolve(values.exe ??
    path.join(root,'dist/Liquid-Windows-x64/Liquid.exe'));
  let app;
  try {
    app=await launchDesktop({executablePath,args,env});
    const page=await app.firstWindow();
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',error=>{errors.push(error.message);console.error(error);});
    if (values['header-only']) {
      await verifyHeader(app, page, temp);
      assert.deepEqual(errors, []);
      console.log('Verified keyboard and pointer access to Studio header actions at wide and minimum window sizes.');
      return;
    }
    const button=name=>page.getByRole('button',{name,exact:true});
    const nav=page.getByRole('navigation',{name:'Studio workspaces'});
    async function navigate(name) {
      await showNavigation(page,nav);
      const entry=nav.getByRole('button',{name,exact:true});
      await entry.click();
      await page.waitForFunction(name=>Array.from(document.querySelectorAll('.studio-workspace-list button')).some(b=>b.textContent.trim()===name&&b.getAttribute('aria-current')==='page'),name);
    }
    const samples=[['adventure','engine/example/adventure'],['classic','engine/example/depot']];
    for(const [format,source] of samples) {
      const map = format==='adventure' ? 'World' : 'Room';
      const sample=path.join(temp,format);
      fs.cpSync(path.join(root,source),sample,{recursive:true,filter:f=>path.basename(f)!=='__pycache__'});
      await app.configure(async ({files, window},folder)=>{
        files.open=async()=>({canceled:false,filePaths:[folder]});
      },sample);
      await button('Open project').click();
      await page.locator('.workflow-shell').waitFor({timeout:30000});
      await page.locator('canvas[data-studio-viewport="2d"]').press('Escape');
      assert.equal(await nav.getByRole('button',{name:map,exact:true}).getAttribute('aria-current'),'page');
      await button('Project').click();
      await page.getByRole('menuitem',{name:'Check & Export',exact:true}).click();
      await page.getByText(/All \d+ checks passed/).waitFor();
      assert(await button('Export Windows game').isEnabled());
      await navigate(map);
      for(const label of ['Lighting & Particles','Effects & Shaders']) {
        await navigate(label);
        await page.getByRole('region',{name:label+' task'}).waitFor();
      }
      await navigate('Gameplay');
      await navigate('HUD (Game Interface)');
      await page.getByRole('region',{name:'HUD (Game Interface) task'}).waitFor();
      await button('Project Settings').click();
      await button('Gamepads & Input').click();
      await page.getByRole('dialog',{name:'Gamepads & Input'}).press('Escape');
      const settingsDialog = page.locator('.settings-modal-back');
      if (await settingsDialog.isVisible()) await settingsDialog.getByRole('button',{name:'Done',exact:true}).click();
      await navigate('Art');
      assert.equal(await page.getByRole('tab',{name:'Library',exact:true}).getAttribute('aria-selected'),'true');
      await navigate(map);
      const surface=await page.locator('canvas[data-studio-viewport="2d"]').elementHandle();
      assert(surface,'The starter must open the shared 2D surface.');
      for(const [width,height] of [[980,650],[1200,720],[1280,720],[1440,930]]) {
        await resize(app,page,width,height);
        await showNavigation(page,nav);
        assert.deepEqual((await nav.getByRole('button').allTextContents()).slice(0,5),workflows(map));
        for(const name of workflows(map)) {
          await navigate(name);
          assert(await surface.evaluate(canvas=>canvas.isConnected && canvas===document.querySelector('canvas[data-studio-viewport="2d"]')),
            'Switching to '+name+' replaced the scene viewport.');
          await checkLayout(page,format+' '+name+' '+width);
          const viewport=page.locator('.editor-viewport');
          const fullWorkspace=['Art','Animation','Gameplay','Playtest'].includes(name);
          const view=await (fullWorkspace ? page.getByRole('region',{name:name+' task'}) : viewport).boundingBox();
          assert(view && view.width>180 && view.height>85, 'Editing surface must stay visible in '+name);
          if(fullWorkspace) {
            assert(await viewport.isHidden());
            await page.getByRole('button',{name:name==='Animation'?'Return to map':'Collapse task panel'}).waitFor();
          }
          if(name==='Art' && width===980){
            await page.getByRole('button',{name:'Split view',exact:true}).click();
            const splitView=await viewport.boundingBox();
            assert(splitView);
            const task=page.getByRole('region',{name:/ task$/i});
            const box=await task.boundingBox();
            assert(box && box.y>=splitView.y+splitView.height-1 && box.height>80, 'Split task must open below the viewport');
            const splitter=page.getByRole('separator',{name:'Resize task panel'});
            await splitter.waitFor();
            await page.getByRole('button',{name:'Collapse task panel'}).waitFor();
              const original=await splitter.getAttribute('aria-valuenow');
              await splitter.press('ArrowUp');
              assert(Number(await splitter.getAttribute('aria-valuenow'))>Number(original));
              assert((await viewport.boundingBox()).height<splitView.height);
              await splitter.press('ArrowDown');
              assert.equal(await splitter.getAttribute('aria-valuenow'),original);
              await page.getByRole('button',{name:'Collapse task panel'}).click();
              const focused=await viewport.evaluate(el=>new Promise(resolve=>{
                requestAnimationFrame(()=>resolve(el===document.activeElement));
              }));
              assert(focused,format+' must return focus to the scene viewport after collapsing '+name);
              await navigate(name);
              await page.getByRole('button',{name:'Full view',exact:true}).click();
          }
          const purpose={Art:'Create & Revise',Animation:'Clips & Poses',Gameplay:'Rules',Playtest:'Run'}[name];
          if(purpose) await page.getByRole('tab',{name:purpose,exact:true}).first().waitFor();
          if(width>=1200) {
            const left=await page.locator('.editor-tree').boundingBox();
            const right=await page.locator('.editor-right').boundingBox();
            assert(left && right && left.x+left.width<=view.x+1 && right.x>=view.x+view.width-1);
            await page.getByRole('tab',{name:'Files',exact:true}).click();
            await page.getByRole('region',{name:'Files & Sprites',exact:true}).waitFor();
            await page.getByRole('tab',{name:'Hierarchy',exact:true}).click();
          } else {
            await button('Project sidebar').waitFor();
          }
          if(values.screenshots && (width===980||width===1440)) {
            fs.mkdirSync(values.screenshots,{recursive:true});
            await page.screenshot({path:path.join(values.screenshots,[format,name,width].join('-')+'.png')});
          }
        }
        await button('Project').click();
        const first=page.getByRole('menuitem').first();
        await first.waitFor();
        assert(await first.evaluate(el=>el===document.activeElement));
        await page.keyboard.press('End');
        await page.keyboard.press('Escape');
        assert(await button('Project').evaluate(el=>el===document.activeElement));
        await button('Find command').click();
        const input=page.getByRole('combobox',{name:'Find a command'});
        assert(await input.evaluate(el=>el===document.activeElement));
        await input.fill('no-matching-command-xyz');
        await page.getByText('No matching commands',{exact:true}).waitFor();
        await page.keyboard.press('Escape');
        assert(await button('Find command').evaluate(el=>el===document.activeElement));
        await page.keyboard.press('Control+k');
        await input.fill('Assets');
        await page.keyboard.press('Enter');
        await page.getByRole('tab',{name:'Create & Revise',exact:true}).click();
        const tabs=page.getByRole('tablist',{name:'Art purposes'});
        await tabs.getByRole('tab',{name:'Create & Revise'}).focus();
        await page.keyboard.press('End');
        assert.equal(await tabs.getByRole('tab').last().getAttribute('aria-selected'),'true');
        await page.keyboard.press('Home');
        assert.equal(await tabs.getByRole('tab').first().getAttribute('aria-selected'),'true');
        await tabs.getByRole('tab',{name:'Create & Revise'}).click();
      }
      // The same real disclosure can be reached by sight or by keyboard search.
      const generate=page.getByRole('complementary',{name:'Art controls'});
      const output=generate.locator('details[data-task-section="Output settings"]');
      const summary=output.locator('summary').first();
      await summary.click();
      await generate.getByLabel('Artwork format',{exact:true}).waitFor();
      await navigate('Gameplay');
      await navigate('Art');
      await page.getByRole('tab',{name:'Create & Revise',exact:true}).click();
      assert(await output.evaluate(el=>el.open),'Returning to Art should preserve expanded settings');
      await summary.click();
      await page.keyboard.press('Control+k');
      await page.getByRole('combobox',{name:'Find a command'}).fill('Artwork format');
      await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Artwork format');
      assert(await output.evaluate(el=>el.open),'Finding a field opens its named disclosure');
      await button('Project browser').click();
      await button('Open project').waitFor();
      const headings=await page.locator('.home-wrap h2').allTextContents();
      assert.equal(headings[0],'Recent projects');
      await button('Open project').click();
      await page.locator('.workflow-shell').waitFor({timeout:30000});
      await navigate('Art');
      await page.getByRole('tab',{name:'Create & Revise',exact:true}).click();
      await output.waitFor();
      assert(await output.evaluate(el=>el.open),'Advanced display preference should survive reopening the project');
      await button('Project browser').click();
      await button('Open project').waitFor();
    }
    assert.deepEqual(errors,[]);
    console.log('Both project formats passed the shared workspace navigation, command search, keyboard focus, and layout checks.');
  } catch(error) {
    const page=app?.windows()[0];
    console.error(error);
    if(page)console.error((await page.locator("body").innerText()).slice(-1200));
    throw error;
  } finally {
    if(app) await app.close();
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:18,retryDelay:200});
  }
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
