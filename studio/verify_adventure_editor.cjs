// Exercise editing, navigation and both project galleries on an isolated copy.
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {workflow: navigate,sidebarTab} = require('./verify_navigation.cjs');

async function verify(){
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'nassau-studio-'));
  const project=path.join(work,'project'), copy=path.join(work,'exported');
  const fixture=process.env.STUDIO_ADVENTURE_UI_FIXTURE==='1',viewportOnly=process.env.STUDIO_ADVENTURE_VIEWPORT_ONLY==='1';
  const originalProject=path.resolve(process.argv[3]||path.join(__dirname,'../proj'));
  // In the UI fixture every actor and map object points at one illustration.
  const fixtureArt=fixture&&fs.readdirSync(path.join(originalProject,'art')).find(n=>n.endsWith('.svg'));
  fs.cpSync(originalProject,project,{recursive:true,filter:file=>!fixtureArt||path.basename(path.dirname(file))!=='art'||
    !file.endsWith('.svg')||path.basename(file)===fixtureArt});
  const windows=path.join(work,'windows');
  const data=()=>JSON.parse(fs.readFileSync(path.join(project,'campaign.json'),'utf8'));
  if (fixture) {
    // A renderer smoke test can run while the production illustrations are still being generated.
    const art='art/'+fs.readdirSync(path.join(project,'art')).find(n=>n.endsWith('.svg'));
    function retarget(row){
      if(!row || typeof row!=='object')return;
      for(const [key,value] of Object.entries(row)){
        if(['art','interiorArt','pursuer','texture'].includes(key)&&typeof value==='string')row[key]=art;else retarget(value);
      }
    }
    const campaign=data();campaign.presentation={rig:'rigs/banker.json',controller:'controllers/banker.json'};retarget(campaign);
    fs.writeFileSync(path.join(project,'campaign.json'),JSON.stringify(campaign));
    const file=path.join(project,'rigs/banker.json'),rig=JSON.parse(fs.readFileSync(file));retarget(rig);fs.writeFileSync(file,JSON.stringify(rig));
  }
  const original=data(), exe=process.argv[2]||developmentExecutable();
  let boardSource=project;
  if(!viewportOnly){
    const referenceDir=path.join(project,'.studio/asset-generation/references');
    const firstBoard=fs.readdirSync(referenceDir).sort()[0];
    boardSource=path.join(work,firstBoard);fs.copyFileSync(path.join(referenceDir,firstBoard),boardSource);
  }
  const args=['--user-data-dir='+path.join(work,'profile')];
  const env={...process.env, STUDIO_CODEX:path.join(work,'offline.exe')};
  let app;
  try {
    app=await launchDesktop({executablePath:exe,args,env});
    await app.configure(async ({files, window},{project,copy,windows,boardSource})=>{
      files.open=async(win,opts)=>({canceled:false,filePaths:[opts.title==='Choose reference images'?boardSource:project]});
      files.save=async(win,opts)=>({canceled:false,filePath:opts.title.includes('editable')?copy:windows});
    },{project,copy,windows,boardSource});
    const page=await app.firstWindow(), errors=[];
    page.setDefaultTimeout(30000);
    page.on('pageerror',e=>errors.push(e.message));
    const button=(name)=>page.getByRole('button',{name,exact:true});
    const field=(name)=>page.getByLabel(name,{exact:true});
    const collection=name=>page.locator('#adventure-browse nav:visible,.adv-task-collections:visible').getByRole('button',{name:new RegExp('^'+name)});
    const tab=name=>page.getByRole('tab',{name,exact:true});
    async function workflow(name){
      await navigate(page,({Build:'World',Screens:'Interface'})[name]??name);
    }
    async function projectAction(name){
      await button('Project').click();
      await page.getByRole('menuitem',{name,exact:true}).click();
    }
    async function find(query){
      await page.keyboard.press('Control+k');await field('Find a command').fill(query);await field('Find a command').press('Enter');
    }
    async function resize(width,height){
      await app.window.resizeContent(width,height);
      await page.waitForFunction(()=>{
        const canvas=document.querySelector('canvas[data-studio-viewport="2d"]');
        if(!canvas||!canvas.getClientRects().length)return true;
        const bounds=canvas.getBoundingClientRect();
        return Math.abs(canvas.width-bounds.width*devicePixelRatio)<=1&&Math.abs(canvas.height-bounds.height*devicePixelRatio)<=1;
      });
    }
    await resize(1440,930);
    await button('Open project').click({noWaitAfter:true});
    const map=field('Adventure world map');
    await map.waitFor({timeout:90000});
    async function toolbarFits(){
      const toolbar=page.getByRole('toolbar',{name:'Viewport tools',exact:true});
      assert(await toolbar.evaluate(node=>node.scrollWidth<=node.clientWidth+1 &&
        [...node.querySelectorAll('button')].filter(b=>b.offsetWidth).every(b=>b.getBoundingClientRect().right<=node.getBoundingClientRect().right+1)),
        'Every world toolbar control fits the viewport');
    }
    await toolbarFits();
    assert.equal(await map.evaluate(node=>node.matches('canvas[data-studio-viewport="2d"]')),true);
    const tree=page.getByRole('navigation',{name:'World tree'});
    const projectFiles=page.getByRole('region',{name:'Files & Sprites'});
    assert(await tree.isVisible() && await field('World inspector').isVisible());
    await sidebarTab(page,'Files');await projectFiles.waitFor();
    await sidebarTab(page,'Hierarchy');await tree.waitFor();
    const mapBounds=await map.boundingBox(),treeBounds=await tree.boundingBox(),inspectorBounds=await field('World inspector').boundingBox();
    assert(treeBounds.x+treeBounds.width<=mapBounds.x+1 && mapBounds.x+mapBounds.width<=inspectorBounds.x+1);
    assert.deepEqual(await page.getByRole('navigation',{name:'Studio workspaces'}).getByRole('button').allTextContents(),
      ['World','Art','Animation','Gameplay','Playtest','Dialogue','Encounters','Interface','Audio','HUD (Game Interface)','Lighting & Particles','Effects & Shaders','Multi-Game Links']);
    const cityCenter=[['x','width'],['y','height']].map(([axis,size])=>
      (Math.min(...original.districts.map(d=>d[axis]))+Math.max(...original.districts.map(d=>d[axis]+d[size])))/2);
    async function camera(){
      return map.evaluate(canvas=>{
        const rect=canvas.getBoundingClientRect(),z=Number(canvas.dataset.viewZoom);
        return {x:Math.round((rect.width/2-Number(canvas.dataset.viewX))/z*100)/100,y:Math.round((rect.height/2-Number(canvas.dataset.viewY))/z*100)/100,z};
      });
    }
    async function assertCityCentered(){
      await page.waitForFunction(([x,y])=>{
        const canvas=document.querySelector('canvas[data-studio-viewport="2d"]'),bounds=canvas.getBoundingClientRect(),z=Number(canvas.dataset.viewZoom);
        return Math.hypot(Number(canvas.dataset.viewX)+x*z-bounds.width/2,Number(canvas.dataset.viewY)+y*z-bounds.height/2)<1;
      },cityCenter);
    }
    await page.waitForFunction(()=>Number(document.querySelector('canvas[data-studio-viewport]')?.dataset.viewZoom)>.001);
    await assertCityCentered();
    const fitted=await camera();
    await button('Pan').click();
    await page.mouse.move(mapBounds.x+mapBounds.width/2,mapBounds.y+mapBounds.height/2);
    await page.mouse.down();
    await page.mouse.move(mapBounds.x+mapBounds.width/2+60,mapBounds.y+mapBounds.height/2+40,{steps:4});
    await page.mouse.up();
    const panned=await camera();
    assert.notDeepEqual(panned,fitted);
    await resize(980,650);
    await toolbarFits();
    const resized=await camera();
    assert(Math.hypot(resized.x-panned.x,resized.y-panned.y)<1,'Resizing preserves the manually panned world center');
    await button('Frame scene').click();await assertCityCentered();
    await resize(1440,930);await assertCityCentered();
    await button('Select').click();
    await button('Duplicate selection').click();
    assert.equal(await page.locator('.adv-object-list button:visible').count(),original.districts.length+1);
    await button('Undo scene edit').click();
    assert.equal(await page.locator('.adv-object-list button:visible').count(),original.districts.length);
    const districtButton=page.locator('.adv-object-list button').first();
    await districtButton.click();
    const districtName=await districtButton.innerText();
    await districtButton.press('F2');
    const rename=page.getByRole('dialog',{name:'Rename object',exact:true});
    await rename.getByRole('textbox',{name:'Object name'}).fill('Harbor district');
    await rename.getByRole('button',{name:'Rename',exact:true}).click();
    assert.equal(await districtButton.innerText(),'Harbor district');
    await button('Undo scene edit').click();
    assert.equal(await districtButton.innerText(),districtName);
    await collection('Routes').click();
    await page.locator('.adv-object-list button').first().click();
    const routeSpeed=field('Route speed');
    assert(await routeSpeed.evaluate(input=>{
      const label=input.closest('label'),caption=label.querySelector('span');
      return Math.abs(input.getBoundingClientRect().top-caption.getBoundingClientRect().top)<input.offsetHeight&&input.offsetHeight<=30;
    }), 'Inspector values sit beside their captions in compact rows');
    await button('Zoom in').click();
    const zoomed=await camera();
    await workflow('Gameplay');
    const task=page.getByRole('region',{name:'Gameplay task',exact:true});
    await task.waitFor();
    await button('Split view').click();
    assert(await map.isVisible() && await tree.isVisible());
    await button('Frame selection').click();assert.notDeepEqual(await camera(),zoomed);
    await button('Frame scene').click();await button('Zoom in').click();
    await button('Collapse task panel').click();
    assert.deepEqual(await camera(),zoomed);
    assert.equal(await routeSpeed.inputValue(),String(original.routes[0].speed));
    const layers=page.getByRole('group',{name:'Map layers'});
    const toggle=name=>layers.getByRole('button',{name,exact:true});
    for(const name of ['Art','Routes','District guides']){
      const previousDrawing=await map.screenshot();
      const control=toggle(name);
      await control.focus();await page.keyboard.press('Space');
      assert.equal(await control.getAttribute('aria-pressed'),'false');
      const hiddenDrawing=await map.screenshot();
      assert(!previousDrawing.equals(hiddenDrawing),name+' changes the rendered canvas');
      assert.deepEqual(await camera(),zoomed);
      assert.equal(await routeSpeed.inputValue(),String(original.routes[0].speed));
      await control.click();
      assert.equal(await control.getAttribute('aria-pressed'),'true');
      assert(!hiddenDrawing.equals(await map.screenshot()),name+' is restored in the rendered canvas');
    }
    await toggle('Routes').click();
    await button('Add route point').click();
    assert.equal(await toggle('Routes').getAttribute('aria-pressed'),'true');
    await toggle('Routes').click();
    assert.equal(await button('Select').getAttribute('aria-pressed'),'true');
    await toggle('Routes').click();await button('Frame scene').click();
    await resize(980,650);
    await toggle('Art').click();await toggle('Routes').click();
    const district=original.districts[0];
    const districtPoint=await map.evaluate((canvas,d)=>{
      const z=Number(canvas.dataset.viewZoom);
      return {x:Number(canvas.dataset.viewX)+(d.x+d.width/2)*z,y:Number(canvas.dataset.viewY)+(d.y+d.height/2)*z};
    },district);
    await map.click({position:districtPoint});
    await page.locator('.adv-inspector').waitFor({state:'visible'});
    await page.keyboard.press('Escape');
    await toggle('Art').click();await toggle('Routes').click();
    await resize(1440,930);
    assert.deepEqual(data(),original,'Map layers, framing and selection leave the campaign unchanged');
    // A route and a district use different native records but must move and undo together.
    const route=original.routes.at(-1);
    const [start,end]=route.points;
    const middle={x:(start[0]+end[0])/2,y:(start[1]+end[1])/2};
    const routePosition=()=>map.evaluate((canvas,point)=>{
      const z=Number(canvas.dataset.viewZoom);
      return {x:Number(canvas.dataset.viewX)+z*point.x,y:Number(canvas.dataset.viewY)+z*point.y};
    },middle);
    await map.click({position:await routePosition(),modifiers:['Shift']});
    await page.getByText('2 selected',{exact:true}).waitFor();
    const area=await map.boundingBox(),handle=await routePosition();
    await page.mouse.move(area.x+handle.x,area.y+handle.y);await page.mouse.down();
    await page.mouse.move(area.x+handle.x+12,area.y+handle.y+10,{steps:4});await page.mouse.up();
    await button('Save project').click();
    await page.getByTitle('Save project (Ctrl+S)',{exact:true}).waitFor();
    const moved=data(), movedRoute=moved.routes.find(row=>row.id===route.id);
    const movedDistrict=moved.districts.find(row=>row.id===district.id);
    const dx=movedDistrict.x-district.x,dy=movedDistrict.y-district.y;
    assert(dx>0&&dy>0,'Group drag moves '+district.id+' with '+route.id+' (delta '+dx+', '+dy+')');
    for(const [index,point] of movedRoute.points.entries()){
      assert(Math.abs(point[0]-route.points[index][0]-dx)<.001 && Math.abs(point[1]-route.points[index][1]-dy)<.001,'The complete route follows the district');
    }
    await button('Undo scene edit').click();await button('Save project').click();
    await page.getByTitle('Save project (Ctrl+S)',{exact:true}).waitFor();
    assert.deepEqual(data().routes,original.routes);
    assert.deepEqual(data().districts,original.districts);
    if(viewportOnly){
      assert.deepEqual(errors,[]);
      console.log('Studio verified Adventure map layers, compact inspector, viewport selection and framing.');
      return;
    }
    if(process.env.STUDIO_ADVENTURE_CAPTURE){
      await page.evaluate(async()=>{const urls=[...new Set([...document.querySelectorAll('svg image')].map(i=>i.getAttribute('href')).filter(Boolean))];
        await Promise.all(urls.map(src=>{const image=new Image();image.src=src;return image.decode();}));});
      await page.screenshot({path:process.env.STUDIO_ADVENTURE_CAPTURE});
    }
    if(!fixture){
      await workflow('Playtest');await tab('Scenarios').click();await button('Run scenarios').click();
      await page.locator('summary').filter({hasText:/Passed scenarios/}).click({timeout:150000});
      await page.locator('.adv-test-row').first().waitFor({timeout:150000});
      const failed=page.locator('.adv-test-row').filter({has:page.locator('.fail')});assert.deepEqual(await failed.allTextContents(),[]);
      console.log('Packaged Studio passed '+await page.locator('.adv-test-row').count()+' authored campaign scenarios.');
      await workflow('Build');
    }
    await collection('Routes').click();
    await page.locator('.adv-object-list button').first().click();
    await field('Route speed').fill('23');await field('Route speed').press('Enter');
    await button('Add route point').click();
    await field('Adventure world map').click({position:{x:150,y:165}});
    await projectAction('Undo');await projectAction('Redo');
    await button('Add').click();
    await field('Find prefab').fill(original.prefabs.at(-1).name);
    await field('Placement prefab').selectOption(original.prefabs.at(-1).id);
    await field('Adventure world map').click({position:{x:220,y:175}});
    await collection('Prefabs').click();await field('Filter world records').fill('service-bank');
    await page.locator('.adv-object-list button').first().click();
    await tab('Appearance').click();
    const interior=page.locator('details.adv-nested').filter({has:page.locator('summary').filter({hasText:/^interior actor$/i})});
    await interior.locator(':scope > summary').click();await interior.getByLabel('Scale',{exact:true}).fill('1.75');
    await interior.getByLabel('Scale',{exact:true}).press('Enter');
    await workflow('Gameplay');await tab('Story').click();
    const recordIds=page.locator('.adv-record-table tbody td small');
    assert.equal(await recordIds.count(),0);
    await button('Show record IDs').click();
    assert(await recordIds.first().isVisible());
    await button('Show record IDs').click();
    await button('Add mission').click();
    assert(await field('Display name').evaluate(el=>el===document.activeElement));
    const temporaryMission=await field('Display name').inputValue();
    await page.keyboard.press('Control+k');await field('Find a command').fill('Requires choice');
    await page.getByRole('option').filter({hasText:'Missions'}).first().click();
    assert(await button('Add Requires Choice').evaluate(el=>el===document.activeElement));
    await projectAction('Undo');
    assert.equal(await page.locator('.adv-record-table').getByRole('button',{name:temporaryMission,exact:true}).count(),0,
      'Finding an unconfigured field must not edit the campaign');
    await tab('Economy').click();
    await field('Release duration (seconds)').fill('181');await field('Release duration (seconds)').press('Enter');
    await collection('Items & services').click();await field('Price').fill('2450');await field('Price').press('Enter');
    await tab('Rules').click();assert(await field('Event').locator('option').count()>=30);
    await button('Add rule').click();
    assert(await button('Create rule').isDisabled());
    await page.getByRole('combobox',{name:'When',exact:true}).selectOption('mission.completed');
    await button('Create rule').click();
    assert.equal(await field('Event').inputValue(),'mission.completed');
    await projectAction('Undo');
    await button('Save project').click();
    async function savedStatus(){
      await page.waitForFunction(()=>document.querySelector('.adv-status.warning')||document.querySelector('.adv-status')?.textContent.includes('Campaign saved.'));
      assert(!await page.locator('.adv-status.warning').count(),await page.locator('.adv-status').innerText());
    }
    await savedStatus();
    const saved=data();
    assert.equal(saved.routes[0].points.length,original.routes[0].points.length+1);
    assert.equal(saved.routes[0].speed,23);assert.equal(saved.instances.length,original.instances.length+1);
    assert.equal(saved.items[0].price,2450);assert.equal(saved.holdings[0].seconds,181);
    await workflow('Gameplay');await tab('Economy').click();await collection('Portfolio').click();
    const campaignFile=path.join(project,'campaign.json'),originalBytes=fs.readFileSync(campaignFile);
    const duration=field('Release duration (seconds)');
    await duration.fill('0');await duration.press('Enter');
    await workflow('Playtest');await tab('Run').click();await button('Run checks').click();
    await button('Open Campaign and assets').click({timeout:60000});
    assert.equal(await duration.inputValue(),'0');
    assert(await duration.evaluate(el=>el===document.activeElement));
    assert.deepEqual(fs.readFileSync(campaignFile),originalBytes);
    await duration.fill('181');await duration.press('Enter');
    assert.equal(saved.prefabs.find(p=>p.id==='service-bank').interiorActor.scale,1.75);
    await workflow('Screens');await field('Screen preview state').waitFor();
    await field('City chart preview').first().waitFor();
    const layout=page.getByRole('combobox',{name:'Layout',exact:true});
    const layouts=await layout.locator('option').allTextContents();assert(layouts.includes('map')&&layouts.includes('ledger')&&layouts.includes('pressures'));
    await layout.selectOption('pressures');await field('pressures layout preview').first().waitFor();
    await page.getByLabel('Precise placement',{exact:true}).click();
    await field('X').fill('27');await button('Save project').click();
    await page.getByText('Campaign saved.',{exact:true}).waitFor();assert.equal(data().screens[0].x,27);
    const encounter='encounters/'+original.encounters[0].id;
    await field('Screen preview state').selectOption(encounter);
    await tab('Bindings').click();await field('Selected Fields entry').waitFor();
    await field('Selected Fields entry').selectOption({index:1});
    await workflow('Gameplay');await page.keyboard.press('Alt+ArrowLeft');
    assert.equal(await field('Selected Fields entry').inputValue(),'1');
    await page.keyboard.press('Alt+ArrowLeft');
    await field('X').waitFor();assert.equal(await field('Screen preview state').inputValue(),encounter);
    await tab('Bindings').click();
    await button('Draft screen').click();
    await page.getByRole('dialog',{name:'Ask Studio'}).getByLabel('Generation settings',{exact:true}).click();
    await field('Draft effort').waitFor();
    assert(await field('Draft effort').isDisabled());await button('Close AI draft').click();
    await workflow('Animation');await page.getByRole('group',{name:'Animation clips'}).waitFor();
    await tab('Simulate').click();await field('Animation clip').waitFor();
    await resize(980,650);
    assert(await field('Cutout rig preview').evaluate(canvas=>{
      const pose=canvas.getBoundingClientRect(),controls=document.querySelector('.animation-transport').getBoundingClientRect();
      return pose.height>100 && pose.bottom<=controls.top+1 && controls.bottom<=innerHeight;
    }), 'The entire rig preview fits above its playback controls at the minimum size');
    await resize(1440,930);
    await button('Edit clip').click();await page.getByRole('group',{name:'Animation clips'}).waitFor();
    assert.equal(await field('Cutout rig preview').count(),1);
    await tab('Controller').click();await button('Add transition').waitFor();
    await tab('States & inputs').click();await field('New input name').fill('studio_test');
    await button('Add input').click();await button('Save project').click();await savedStatus();
    assert(Object.hasOwn(JSON.parse(fs.readFileSync(path.join(project,'controllers/banker.json'))).inputs,'studio_test'));
    await workflow('Art');await tab('Create & Revise').click();
    await page.getByRole('complementary',{name:'Art controls'}).getByLabel('Generation settings',{exact:true}).click();
    assert.equal(await field('Reasoning effort').inputValue(),'ultra');
    await page.getByText('HIGH-RESOLUTION, HIGH-FIDELITY ASSETS ONLY.',{exact:true}).waitFor();
    await tab('Styles & References').click();
    const gallery=page.getByRole('group',{name:'Project art direction'});
    await gallery.locator('li img').first().waitFor();
    const boardCount=await gallery.locator('li img').count();assert(boardCount>=1);
    await gallery.locator('li a').first().click();await gallery.getByRole('button',{name:'Remove from project direction'}).click();
    await page.waitForFunction(n=>document.querySelectorAll('.adv-direction li img').length===n,boardCount-1);
    await gallery.getByRole('button',{name:'Add project references…'}).click();
    await page.waitForFunction(n=>document.querySelectorAll('.adv-direction li img').length===n,boardCount);
    await projectAction('Export editable project');
    await page.getByTitle('Editable project exported to '+copy,{exact:true}).waitFor();
    const archive=JSON.parse(fs.readFileSync(path.join(copy,'campaign.json'),'utf8'));
    assert.deepEqual(archive,data());
    const refs='.studio/asset-generation/references';
    assert.deepEqual(fs.readdirSync(path.join(copy,refs)),fs.readdirSync(path.join(project,refs)));
    for(const name of fs.readdirSync(path.join(copy,refs)))
      assert(fs.readFileSync(path.join(copy,refs,name)).equals(fs.readFileSync(path.join(project,refs,name))));
    if(!fixture){
      await workflow('Playtest');await tab('Issues').click();await button('Run checks').click();
      await page.getByText(/All \d+ checks passed/).waitFor({timeout:180000});
      await tab('Live Trace').click();await button('Start inspected playtest').click();
      await page.locator('.adv-trace-row').first().waitFor({timeout:60000});await button('Stop').click();
      await projectAction('Check & Export');
      await page.getByRole("button",{name:"Export Windows game",exact:true}).click();
      await page.getByTitle('Game exported to '+path.join(windows,'Launch.cmd'),{exact:true}).waitFor({timeout:180000});
      assert(fs.existsSync(path.join(windows,'Launch.cmd')));assert(!fs.existsSync(path.join(windows,'game/.studio')));
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(windows,'game/campaign.json'))),archive);
    }
    await resize(980,650);
    await workflow('Build');
    assert(await map.isVisible());
    assert(!await field('Filter world records').isVisible());
    await sidebarTab(page,'Hierarchy');
    await collection('Routes').click();
    if(!await field('Route speed').isVisible())await button('Toggle inspector').click();
    await field('Route speed').waitFor();
    await page.keyboard.press('Escape');assert(!await field('Route speed').isVisible());
    await find('Release duration');await field('Release duration (seconds)').waitFor();
    assert.equal(await field('Release duration (seconds)').inputValue(),'181');
    assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Release duration (seconds)');
    assert.equal(await page.locator('.adv-inspector:visible').count(),1);
    await page.keyboard.press('Escape');await page.keyboard.press('Alt+ArrowLeft');
    assert(await field('Adventure world map').isVisible());
    await find('Crop sprite');
    if(await button('Import PNG').isVisible()){
      await app.configure(async ({files, window},file)=>{files.open=async()=>({canceled:false,filePaths:[file]});},boardSource);
      await button('Import PNG').click();
    }
    await page.getByText('Crop rectangle',{exact:true}).waitFor();
    assert.equal(await tab('Adjust').getAttribute('aria-selected'),'true');
    await app.configure(async ({files, window},project)=>{files.open=async()=>({canceled:false,filePaths:[project]});},project);
    await workflow('Gameplay');await tab('Settings').click();await button('Inspect game settings').click();
    assert.equal(await field('Starting cash').count(),1);assert(await field('Starting cash').isVisible());
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await resize(1440,930);
    await button('Project browser').click();await button('Open project').click();await button('Project sidebar').waitFor();
    await workflow('Gameplay');await tab('Economy').click();
    assert.equal(await field('Release duration (seconds)').inputValue(),'181');
    assert.deepEqual(errors,[]);
    console.log('Studio verified campaign edits, map placement, routes, screen layout, actor graph, history, event picker, provider lock, '+boardCount+' references and editable export.'+
      (fixture?' UI fixture artwork.':' Inspected play and Windows export verified.'));
  }finally{if(app)await app.close();fs.rmSync(work,{recursive:true,force:true,maxRetries:4});}
}
verify().catch(e=>{console.error(e);process.exitCode=1;});
