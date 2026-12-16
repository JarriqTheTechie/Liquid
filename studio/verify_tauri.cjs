const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { parseArgs } = require('node:util');
const { launch, until, processAt } = require('./verification/tauri.cjs');
const { ClassicLevel } = require('classic-level');
const { createHash } = require('node:crypto');
const { workflow } = require('./verify_navigation.cjs');

const options = parseArgs({options:{folder:{type:'string'},only:{type:'string'}}}).values;
const folder = path.resolve(options.folder || path.join(__dirname,'..','dist','Liquid-Windows-x64'));
const pack = path.join(__dirname,'.pack');
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
const write = (file,value) => fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
const button = (page,name) => page.getByRole('button',{name,exact:true});
const call = (page,cmd,payload = {}) => page.evaluate(([cmd,payload])=>window.studio.invoke(cmd,payload),[cmd,payload]);

async function openRecent(page,name) {
  await button(page,name).click();
  await button(page,'Project sidebar').waitFor();
}
async function getProject(page,name) {
  const home = await call(page,'home');
  const row = home.recent.find(r=>r.name===name);
  assert(row,'Missing recent fixture '+name);
  return call(page,'openProject',{path:row.path});
}
async function theme(page,mode) {
  await page.keyboard.press('Control+k');
  const finder = page.getByRole('combobox',{name:'Find a command'});
  await finder.fill('Appearance');
  await finder.press('Enter');
  const appearance=page.getByRole('dialog',{name:'Appearance'});
  await appearance.getByRole('radio',{name:mode,exact:true}).check();
  await page.waitForFunction(expected=>document.documentElement.dataset.theme===expected,mode.toLowerCase());
  await button(appearance,'Done').click();
}

async function moveAndReopen({app,roomPath,roomName,restart}) {
  let {page}=app;
  await openRecent(page,roomName);
  await page.getByLabel('Room canvas',{exact:true}).waitFor();
  await button(page,'station-sign').click();
  const config=read(path.join(roomPath,'game.json'));
  const file=path.join(roomPath,config.levels.find(row=>row.id===config.startLevel).path);
  const x=()=>{const world=read(file).world2d;
    return world.transforms[world.entities.find(e=>e.name==='station-sign').transform].position.x;};
  const start=x();
  await button(page,'Pop out Inspector').click();
  const child=await app.detached('Inspector \u00b7 '+await page.title());
  const position='document.querySelector(\'[aria-label="Position X"]\')';
  const value=()=>child.evaluate(position+'.valueAsNumber');
  try {
    assert.equal(await value(),start);
    await child.evaluate(position+'.focus();'+position+'.select()');
    await child.insert(String(start+19));
    await child.key('Enter');
    assert.equal(await value(),start+19);
    await child.key('z',true);
    await until(async()=>await value()===start,'Detached undo failed');
    await child.key('y',true);
    await until(async()=>await value()===start+19,'Detached redo failed');
    await child.key('s',true);
    await until(()=>x()===start+19,'The detached edit was not saved to the room');
    await child.evaluate('setTimeout(()=>document.querySelector(\'[aria-label="Dock back Inspector"]\').click(),0)');
  } finally {child.disconnect();}
  await button(page,'Pop out Inspector').waitFor();
  assert.equal(Number(await page.getByLabel('Position X',{exact:true}).inputValue()),start+19);
  // Reopen through a fresh native session. This also catches a save accidentally held in memory.
  app = await restart();
  page = app.page;
  await openRecent(page,roomName);
  await button(page,'station-sign').click();
  assert.equal(Number(await page.getByLabel('Position X',{exact:true}).inputValue()),start+19);
  const python=path.join(folder,'resources','runtime','python.exe');
  await button(page,'Play').click();
  await until(async()=>(await processAt(python,app.pid)).length>0,'Packaged Python did not launch the game');
  await button(page,'Stop').click();
  await until(async()=>(await processAt(python,app.pid)).length===0,'Playtest did not shut down');
}

async function formats({app,roomName,worldName,roomPath}) {
  const sound='sound/acceptance-bell.wav';
  const wave=fs.readFileSync(path.join(folder,'resources/templates/sideview/sound/harbor-bell.wav'));
  fs.mkdirSync(path.join(roomPath,'sound'),{recursive:true});
  fs.writeFileSync(path.join(roomPath,sound),wave);
  const room=await getProject(app.page,roomName);
  assert(room.levels.length>0 && room.documents[room.activeLevel]);
  assert(room.assetURLs[room.assets[0]].startsWith('http://studio-asset.localhost/'));
  assert(await app.page.evaluate(async url=>{const image=new Image();image.src=url;await image.decode();return image.naturalWidth>0;},room.assetURLs[room.assets[0]]));
  const sample=await app.page.evaluate(async url=>{
    const res=await fetch(url,{headers:{Range:'bytes=8-11'}});
    return {status:res.status,bytes:[...new Uint8Array(await res.arrayBuffer())]};
  },room.assetURLs[sound]);
  assert.equal(sample.status,206);
  assert.deepEqual(sample.bytes,[...wave.subarray(8,12)]);
  await app.page.evaluate(()=>{
    window.__changedProject=null;
    window.studio.onProjectArtworkChanged(event=>{window.__changedProject=event.projectPath;});
  });
  assert((await call(app.page,'validate')).valid);
  const fresh='art/externally-added.png';
  fs.copyFileSync(path.join(roomPath,'art/door.png'),path.join(roomPath,fresh));
  await app.page.waitForFunction(expected=>window.__changedProject===expected,room.path);
  const artwork=await call(app.page,'projectArtwork');
  assert(artwork.assetURLs[fresh],'Refreshed artwork did not include the external image');
  const addedDir=path.join(roomPath,'art','incoming');
  fs.mkdirSync(addedDir);fs.copyFileSync(path.join(roomPath,fresh),path.join(addedDir,'nested.png'));
  await app.page.waitForFunction(async()=>!!(await window.studio.invoke('projectArtwork')).assetURLs['art/incoming/nested.png']);
  await app.page.evaluate(()=>{window.__changedProject=null;});
  fs.renameSync(addedDir,path.join(roomPath,'art','renamed'));
  await app.page.waitForFunction(expected=>window.__changedProject===expected,room.path);
  assert((await call(app.page,'projectArtwork')).assetURLs['art/renamed/nested.png']);
  const unavailable=await call(app.page,'authorModels');
  assert(Array.isArray(unavailable.models)&&unavailable.models.length===0&&unavailable.issue,
    'Unavailable providers must leave the editor operable and explain the failure');
  const world=await getProject(app.page,worldName);
  assert(world.adventure.data && world.config.starter==='adventure');
  assert((await call(app.page,'validate')).valid);
}

async function createProject({app,root}){
  const {page}=app;
  await page.getByRole('tab',{name:'New',exact:true}).click();
  await button(page,'Create empty 2D project').click();
  await page.getByLabel('Project name',{exact:true}).fill('Empty framing test');
  await page.getByRole('combobox',{name:/^Camera framing/}).selectOption('720');
  await page.getByRole('combobox',{name:/^Player movement/}).selectOption('topdown');
  await Promise.all([app.select('Choose a parent folder for your project',root),button(page,'Choose folder').click()]);
  await page.getByLabel('Room canvas',{exact:true}).waitFor();
  const created=path.join(root,'Empty framing test');
  const config=read(path.join(created,'game.json'));
  assert.equal(config.starter,'empty-2d');
  assert.equal(config.title,'Empty framing test');
  assert.equal(config.levels.length,1);
  assert.equal(config.settings.cameraViewHeight,720);
  assert((await call(page,'validate')).valid);
}

async function legacyRoom({app,root}){
  const source=path.join(root,'Legacy room project');
  fs.cpSync(path.join(folder,'resources','templates','bellhop'),source,{recursive:true});
  const game=path.join(source,'game.json'),config=read(game);
  const active=config.movementPresets[config.movementPreset];
  for(const key of ['speed','jump','gravity','acceleration','airAcceleration'])config.settings[key]=active[key];
  delete config.starter;delete config.movementPreset;delete config.movementPresets;
  config.settings.makersSetting=42;
  write(game,config);
  const script=path.join(source,'main.py');
  fs.appendFileSync(script,'\n# Custom project entry point\n');
  const original=fs.readFileSync(script);
  const [project]=await Promise.all([call(app.page,'openProject'),app.select('Open 2D project',source)]);
  assert.deepEqual(read(game),config);
  assert.equal(project.config.starter,'bellhop');
  assert.equal(project.config.movementPresets.Bellhop.speed,active.speed);
  const update=structuredClone(project.config);
  update.movementPresets.Bellhop.speed=active.speed+7;
  await call(app.page,'saveLevel',{config:update,level:project.activeLevel,document:project.document});
  const reopened=await call(app.page,'openProject',{path:source});
  assert.equal(reopened.config.movementPresets.Bellhop.speed,active.speed+7);
  assert.equal(read(game).settings.speed,active.speed+7);
  assert.equal(read(game).settings.makersSetting,42);
  assert.deepEqual(fs.readFileSync(script),original);
  assert((await call(app.page,'validate')).valid);
}

async function projectIdea({app,root}) {
  const {page}=app, title='Parcel lighthouse';
  const destination=path.join(root,title),receipt=path.join(root,'provider-receipt.json');
  const config=path.join(root,'provider.json');
  const response={summary:'Rename the two-room depot.',scenery:[],artRequests:[],changes:[
    {path:'/config/title',value:JSON.stringify(title),description:'Name the adventure '+title}
  ]};
  write(config,{receipt,waitFor:path.join(root,'held-turn'),response});
  await page.getByRole('tab',{name:'New',exact:true}).click();
  await button(page,'Create from idea').click();
  const dialog=page.getByRole('dialog',{name:'Create from idea'});
  await dialog.getByLabel('Starter and art style',{exact:true}).click();
  await dialog.getByLabel('Starter',{exact:true}).selectOption('depot');
  await dialog.getByLabel('Game idea',{exact:true}).fill('Rename this connected two-room delivery game '+title);
  await button(dialog,'Generate proposal').click();
  await until(()=>fs.existsSync(receipt),'The local provider did not receive the draft');
  assert.match(read(receipt).prompt,/Parcel lighthouse/);
  await button(dialog,'Cancel generation').click();
  await dialog.getByRole('alert').filter({hasText:/cancel/i}).waitFor();
  assert(!fs.existsSync(destination));
  write(config,{response});
  await button(dialog,'Generate proposal').click();
  await button(dialog,'Create project').waitFor();
  assert(!fs.existsSync(destination),'An idea was published before its review');
  await Promise.all([app.select('Choose a parent folder for your project',root),button(dialog,'Create project').click()]);
  await page.getByLabel('Room canvas',{exact:true}).waitFor();
  const game=read(path.join(destination,'game.json'));
  assert.equal(game.title,title);
  assert.equal(game.starter,'depot');
  assert.equal(game.levels.length,2);
  for(const level of game.levels) {
    const room=read(path.join(destination,level.path));
    assert(room.objects.some(o=>o.kind==='door' && game.levels.some(target=>target.id===o.targetLevel && target.id!==level.id)));
  }
  assert((await call(page,'validate')).valid);
}

async function interfaceFonts({app,root,roomName,roomPath}) {
  const {page}=app;
  await getProject(page,roomName);
  const starters=await call(page,'starterUiFonts');
  const preset=starters.find(row=>row.available);
  assert(preset,'An installed system font is required for the Windows atlas check');
  const source=await call(page,'readStarterFontSource',{starterId:preset.id});
  const original=fs.readFileSync(source.sourcePath);
  assert.deepEqual(Buffer.from(source.base64,'base64'),original);
  const chosen=path.join(root,'Imported typeface'+path.extname(source.sourcePath));
  fs.writeFileSync(chosen,original);
  const title='Import a TrueType or OpenType font';
  const [picked]=await Promise.all([call(page,'pickUiFontSource'),app.select(title,chosen)]);
  assert.deepEqual(Buffer.from(picked.base64,'base64'),original);
  const baked=await call(page,'bakeStarterFont',{starterId:preset.id,fontId:'test-starter',size:20});
  function atlas(id) {
    const meta=read(path.join(roomPath,'fonts',id+'.font.json'));
    assert.equal(meta.id,id);
    assert(Object.keys(meta.glyphs).length>=95);
    const bytes=fs.readFileSync(path.join(roomPath,meta.texture));
    assert.equal(bytes.subarray(1,4).toString(),'PNG');
    return {meta,bytes};
  }
  assert.equal(baked.font.id,'test-starter');
  const {meta,bytes}=atlas('test-starter');
  const saved=await call(page,'saveBakedUiFont',{fontId:meta.id,meta,pngBase64:bytes.toString('base64')});
  assert(saved.uiFonts.some(font=>font.id===meta.id));
  const [imported]=await Promise.all([
    call(page,'importUiFont',{fontId:'test-import',name:'Imported system font',size:19}),app.select(title,chosen)
  ]);
  assert.equal(imported.font.id,'test-import');
  const first=atlas('test-import');
  const existing=await call(page,'readExistingFontSource',{fontId:first.meta.id});
  assert.deepEqual(Buffer.from(existing.base64,'base64'),original);
  await call(page,'rebakeUiFont',{fontId:first.meta.id,size:31,outline:1});
  const changed=atlas('test-import');
  assert.notDeepEqual(changed.bytes,first.bytes);
  assert.equal(changed.meta.size,31);
  assert((await call(page,'validate')).valid);
}

async function seedLegacy(root,projects){
  const legacy=path.join(root,'previous profile');
  fs.mkdirSync(legacy);
  write(path.join(legacy,'projects.json'),projects);
  write(path.join(legacy,'appearance.json'),'dark');
  const config=read(path.join(projects[0].path,'game.json'));
  const level=config.levels.find(l=>l.id===config.startLevel);
  const doc=read(path.join(projects[0].path,level.path));
  doc.name='Recovered room title';
  const database=new ClassicLevel(path.join(legacy,'Local Storage','leveldb'),{keyEncoding:'buffer',valueEncoding:'buffer'});
  fs.mkdirSync(path.join(legacy,'Local Storage'),{recursive:true});
  // Chromium local storage uses a per-origin binary prefix, then an encoded DOMString.
  function entry(name,value) {
    return {type:'put',key:Buffer.concat([Buffer.from('_file://\x00\x01','latin1'),Buffer.from(name,'latin1')]),
      value:Buffer.concat([Buffer.from([0]),Buffer.from(value,'utf16le')])};
  }
  try {
    await database.batch([entry('liquidation-studio:recovery:'+projects[0].path+':'+level.id,JSON.stringify({doc,config})),
      entry('studio.mechanics.presets.v1','[]')]);
  }finally{await database.close();}
  const sessions=new ClassicLevel(path.join(legacy,'Session Storage'),{keyEncoding:'buffer',valueEncoding:'buffer'});
  const vector=JSON.stringify({revision:'old-source-revision',source:'<svg xmlns="http://www.w3.org/2000/svg"/>'});
  try{
    await sessions.batch([
      {type:'put',key:Buffer.from('namespace-a8f4978c-ef32-45f5-8f41-22ce3ed40710-file://'),value:Buffer.from('1')},
      {type:'put',key:Buffer.from('map-1-studio-vector-draft:'+projects[0].path+'/art/mark.svg'),value:Buffer.from(vector,'utf16le')},
    ]);
  }finally{await sessions.close();}
  return legacy;
}

function fingerprint(dir){
  return Object.fromEntries(fs.readdirSync(dir,{recursive:true}).map(s=>String(s)).filter(s=>fs.statSync(path.join(dir,s)).isFile())
    .map(s=>[s,createHash('sha256').update(fs.readFileSync(path.join(dir,s))).digest('hex')]));
}
async function recoverLegacy({app,legacy,roomName,roomPath,restart}){
  const original=fingerprint(legacy);
  const config=read(path.join(roomPath,'game.json'));
  const levelFile=path.join(roomPath,config.levels.find(l=>l.id===config.startLevel).path);
  const before=fs.readFileSync(levelFile,'utf8');
  // Leave before import and launch again. The original LevelDB and project must survive both attempts.
  await app.page.getByRole('dialog',{name:'Import previous Studio profile'}).waitFor();
  app=await restart();
  await button(app.page,'Import 3 items').click();
  await openRecent(app.page,roomName);
  await app.page.getByRole('heading',{name:'Recover unsaved changes?'}).waitFor();
  assert.equal(fs.readFileSync(levelFile,'utf8'),before);
  await button(app.page,'Recover draft').click();
  assert.equal(fs.readFileSync(levelFile,'utf8'),before);
  await button(app.page,'Save project').click();
  await until(()=>read(levelFile).name==='Recovered room title','Reviewed draft did not save');
  assert.deepEqual(fingerprint(legacy),original);
  assert.equal(await app.page.evaluate(()=>localStorage.getItem('studio.mechanics.presets.v1')),'[]');
  assert.equal(await app.page.evaluate(key=>JSON.parse(localStorage.getItem(key)).revision,'studio-vector-draft:'+roomPath+'/art/mark.svg'),'old-source-revision');
}

async function exportAndLaunch({app,roomName,root}) {
  await getProject(app.page,roomName);
  const cancelled=path.join(root,'Cancelled game export');
  const pending=call(app.page,'exportProject').then(()=>null,error=>String(error));
  await app.select('Export to a new Windows game folder',cancelled);
  await until(()=>call(app.page,'cancelExport'),'The ongoing export could not be cancelled');
  assert.match(await pending,/cancelled/i);
  assert(!fs.existsSync(cancelled),'Cancellation left a partial exported game');
  assert(!fs.readdirSync(root).some(name=>name.startsWith('.studio-export-')),'A cancelled export left its staging folder');
  const destination=path.join(root,'Offline exported game');
  const [launcher]=await Promise.all([call(app.page,'exportProject'),app.select('Export to a new Windows game folder',destination)]);
  assert.equal(path.resolve(launcher),path.join(destination,'Launch.cmd'));
  const command=path.join(process.env.SystemRoot,'System32','cmd.exe');
  const env={...process.env};
  const pathKey=Object.keys(env).find(key=>key.toLowerCase()==='path');
  env[pathKey]=path.join(process.env.SystemRoot,'System32');
  delete env.PYTHONPATH;
  const game=spawn(command,['/d','/c','Launch.cmd'],{cwd:destination,env,windowsHide:true,stdio:'ignore'});
  let pid;
  try {
    const python=path.join(destination,'runtime','python.exe');
    pid=await until(async()=>(await processAt(python))[0],'Exported game did not start its own runtime');
    await new Promise(r=>setTimeout(r,1500));
    assert((await processAt(python)).includes(pid),'The exported game exited during initialization');
  } finally {if(pid)process.kill(pid);if(game.exitCode===null)game.kill();}
}

async function allWorkspaces({app,storyName,worldName,root}) {
  for(const name of [storyName,worldName]){
    await openRecent(app.page,name);
    for(const [width,height] of [[1440,930],[980,650]]){
      await app.resize(width,height);
      for(const mode of ['Light','Dark']){
        await theme(app.page,mode);
        const navigation=app.page.getByRole('navigation',{name:'Studio workspaces'});
        if(!await navigation.isVisible()) await button(app.page,'Project sidebar').click();
        const routes=await navigation.getByRole('button').allTextContents();
        assert(routes.length>=5,'Missing workspace destinations');
        for(const route of routes.map(label=>label.trim())){
          await workflow(app.page,route);
          assert(await button(app.page,'Find command').isVisible());
          assert(await button(app.page,'Play').isVisible());
          const key=[name,width,mode,route].join('-');
          await app.page.screenshot({path:path.join(root,key+'.png')});
        }
      }
    }
    await button(app.page,'Project browser').click();
  }
}

async function characterSheet({app,roomName,roomPath,root,restart}) {
  let {page}=app;
  await app.resize(1440,930);
  await openRecent(page,roomName);
  const nav=page.getByRole('navigation',{name:'Studio workspaces'});
  async function tabTo(control) {
    for(let index=0;index<150;index++){
      if(await control.evaluate(el=>el===el.ownerDocument.activeElement))return;
      await page.keyboard.press('Tab');
    }
    throw Error('Tab did not reach '+await control.getAttribute('aria-label'));
  }
  await tabTo(button(nav,'Art'));
  await page.keyboard.press('Enter');
  const ask=button(page,'Ask Studio');
  await tabTo(ask);
  await page.keyboard.press('Enter');
  await page.getByRole('dialog',{name:'Ask Studio'}).waitFor();
  await page.keyboard.press('Escape');
  await until(()=>ask.evaluate(el=>el===el.ownerDocument.activeElement),'Ask Studio did not restore keyboard focus');

  const source=path.join(root,'commuter.png');
  fs.copyFileSync(path.join(folder,'resources','templates','sideview','art','clerk.png'),source);
  await Promise.all([app.select('Import artwork',source),button(page,'Import artwork').click()]);
  await page.getByRole('button',{name:/commuter\.png$/}).first().waitFor();
  await page.getByText('Slice sprite sheet',{exact:true}).click();
  await page.getByLabel('Frame width',{exact:true}).fill('32');
  await page.getByLabel('Frame height',{exact:true}).fill('56');
  await page.getByLabel('Clip name',{exact:true}).fill('Commuter walk');
  await button(page,'Create animated sprite').click();
  const clips=page.getByRole('group',{name:'Animation clips'});
  assert.equal(await button(clips,'Commuter walk').getAttribute('aria-pressed'),'true');
  assert.equal(await page.getByRole('group',{name:'Clip frames'}).getByRole('button').count(),4);
  await button(page,'Play clip').click();
  await until(async()=>Number(await page.getByLabel('Scrub clip').inputValue())>0,'Clip playback did not advance');
  await button(page,'Pause clip').click();
  const actor=await page.getByLabel('Actor',{exact:true}).locator('option:checked').innerText();
  await button(page,'Place actor in room').click();
  const canvas=page.getByLabel('Room canvas',{exact:true});
  await canvas.click();
  const selected=()=>page.locator('.scene-tree-row[aria-current=true]').filter({hasText:actor});
  await selected().waitFor();
  await page.keyboard.press('Control+s');
  const config=read(path.join(roomPath,'game.json'));
  const docFile=path.join(roomPath,config.levels.find(level=>level.id===config.startLevel).path);
  const saved=()=>read(docFile).world2d.entities.filter(node=>node.name===actor);
  await until(()=>saved().length===1,'Actor placement did not save');
  const frames=saved()[0].clips['Commuter walk'].frames;
  assert.deepEqual(frames.map(frame=>frame.region),[0,32,64,96].map(x=>({x,y:0,width:32,height:56})));
  const runtime=path.join(folder,'resources','runtime','python.exe');
  await button(page,'Play').click();
  await until(async()=>(await processAt(runtime,app.pid)).length>0,'Character game did not launch');
  await button(page,'Stop').click();
  await until(async()=>(await processAt(runtime,app.pid)).length===0,'Playtest process remained open');
  await selected().waitFor();
  await workflow(page,'Animation');
  assert.equal(await page.getByLabel('Actor',{exact:true}).locator('option:checked').innerText(),actor);
  assert.equal(await button(clips,'Commuter walk').getAttribute('aria-pressed'),'true');
  app=await restart();
  page=app.page;
  await openRecent(page,roomName);
  assert.equal(await page.getByLabel('Actor',{exact:true}).locator('option:checked').innerText(),actor);
  await workflow(page,'Room');
  await selected().waitFor();
}

async function campaignAudioDialogue({app,worldName,root,restart}) {
  let {page}=app;
  await app.resize(1440,930);
  await openRecent(page,worldName);
  await workflow(page,'Dialogue');
  const dialogue=page.getByLabel('Dialogue preview');
  await dialogue.getByRole('heading',{name:'Rowan'}).waitFor();
  assert((await dialogue.innerText()).includes('evening boats'));
  await workflow(page,'Audio');
  const source=path.join(folder,'resources','templates','bellhop','sound','checkpoint.wav');
  await Promise.all([app.select('Import a WAV for the sequence',source),button(page,'Import WAV').click()]);
  const music=page.locator('.adv-sound-library').getByRole('combobox');
  await music.locator('option').filter({hasText:'checkpoint.wav'}).waitFor({state:'attached'});
  const file=await music.locator('option').filter({hasText:'checkpoint.wav'}).textContent();
  await music.selectOption(file);
  const audio=page.getByLabel('Audition '+file,{exact:true});
  const url=await audio.getAttribute('src');
  assert(url.startsWith('http://studio-asset.localhost/'));
  const duration=await audio.evaluate(async player=>{
    player.volume=0;
    await player.play();
    player.pause();
    return player.duration;
  });
  assert(duration>0,'The packaged WebView could not decode the imported WAV');
  await page.keyboard.press('Control+s');
  const campaign=path.join(root,'adventure game','campaign.json');
  await until(()=>read(campaign).presentation.music===file,'The soundtrack was not saved');
  assert((await call(page,'validate')).valid);
  app=await restart();
  page=app.page;
  await openRecent(page,worldName);
  assert.equal(await page.locator('.adv-sound-library').getByRole('combobox').inputValue(),file);
}

async function atlasImports({app,roomName,roomPath,root}) {
  const {PNG,cropPng}=require('./verification/images.cjs');
  const {page}=app;
  function fixture(file,width,height,pixel) {
    const img=new PNG({width,height});
    for(let i=0;i<width*height;i++)img.data.set(pixel(i),4*i);
    fs.writeFileSync(file,PNG.sync.write(img));
    return file;
  }
  const old='art/tall-base.png';
  fixture(path.join(roomPath,old),2,8192,()=>[30,60,90,255]);
  const green=fixture(path.join(root,'frame2.png'),1,1,()=>[0,255,0,255]);
  const red=fixture(path.join(root,'frame11.png'),1,1,()=>[255,0,0,255]);
  const region={x:0,y:8191,width:1,height:1};
  await openRecent(page,roomName);
  const importDrawings=async(options,paths)=>{
    const title=options.sheetCell?'Choose a PNG sprite sheet':'Choose PNG frames in numbered filename order';
    const selection=paths.length===1?paths[0]:paths.map(file=>'"'+file+'"').join(' ');
    const [,reply]=await Promise.all([app.select(title,selection),call(page,'importFrameSequence',options)]);
    return reply;
  };
  const request={base:old,selection:{initialClip:'idle',clip:'walk',clips:{idle:[region],walk:[]}}};
  const compact=await importDrawings(request,[red,green]);
  const atlas=PNG.sync.read(fs.readFileSync(path.join(roomPath,compact.target)));
  assert.deepEqual(compact.regions.map(r=>[...cropPng(atlas,r).data]),[[0,255,0,255],[255,0,0,255]]);
  assert.deepEqual([...cropPng(atlas,compact.relocations['0,8191,1,1']).data],[30,60,90,255]);
  const loose=await importDrawings({base:old,loose:true},[red,green]);
  assert.deepEqual(loose.sources,['art/frame2.png','art/frame11.png']);
  assert.equal(loose.regions.length,2);
  const bad=fixture(path.join(root,'too-wide.png'),2,1,()=>[10,20,30,255]);
  await assert.rejects(importDrawings(request,[green,bad]),/shared canvas size/);
  assert(!fs.existsSync(path.join(roomPath,'art','too-wide.png')));
}

async function clipTransaction({app,root,storyName}) {
  const file=path.join(root,'sideview game','levels','service-yard.json');
  const room=read(file);
  const index=room.world2d.entities.findIndex(entity=>entity.name==='ivo');
  const actor=room.world2d.entities[index];
  const newClip='greeting';
  const renamed='wave';
  actor.clips[newClip]=structuredClone(actor.clips.attack);
  actor.initial_clip=newClip;
  write(file,room);
  const original=fs.readFileSync(file,'utf8');
  await getProject(app.page,storyName);
  const args={level:room.id,index,actor:actor.name,from:newClip,to:renamed};
  const result=await call(app.page,'renameAnimationClip',args);
  const changed=fs.readFileSync(file,'utf8');
  const saved=JSON.parse(changed).world2d.entities[index];
  assert.deepEqual(Object.keys(saved.clips),Object.keys(actor.clips).map(key=>key===newClip?renamed:key));
  assert.deepEqual(saved.clips[renamed],actor.clips[newClip]);
  assert.equal(saved.initial_clip,renamed);
  const undo=await call(app.page,'undoProposal',{id:result.undoId,level:room.id});
  assert.equal(fs.readFileSync(file,'utf8'),original);
  await call(app.page,'undoProposal',{id:undo.undoId,level:room.id});
  assert.equal(fs.readFileSync(file,'utf8'),changed);
}

async function brandIdentity({app,root,roomName}) {
  const {page}=app;
  assert.equal(await page.title(),'Liquid');
  const logo=page.locator('.liquid-wordmark[aria-label="Liquid"]');
  for(const surface of ['picker','editor']) {
    if(surface==='editor')await openRecent(page,roomName);
    for(const mode of ['light','dark']) {
      await call(page,'setAppearance',{mode});
      await page.waitForFunction(mode=>document.documentElement.dataset.theme===mode,mode);
      for(const size of [[1440,930],[980,650]]) {
        await app.resize(...size);
        if(surface==='editor'&&size[0]===980) {
          const mark=button(page,'Project browser').locator('img.brandmark');
          await mark.waitFor();
          await mark.evaluate(image=>image.decode());
          assert(await logo.isHidden());
        } else {
          const wordmark=logo.locator('img:visible');
          await wordmark.waitFor();
          assert.equal(await wordmark.count(),1);
          assert((await wordmark.getAttribute('src')).endsWith('liquid-on-'+mode+'.webp'));
          await wordmark.evaluate(image=>image.decode());
          const {width,height}=await wordmark.boundingBox();
          assert(width>=56&&height>=28);
        }
        await page.screenshot({path:path.join(root,[surface,mode,size[0]].join('-')+'.png')});
      }
    }
  }
  assert((await page.locator('link[rel="icon"]').getAttribute('href')).endsWith('brand/liquid.png'));
}

const cases = {moveAndReopen,formats,createProject,projectIdea,interfaceFonts,legacyRoom,recoverLegacy,exportAndLaunch,allWorkspaces,characterSheet,campaignAudioDialogue,atlasImports,clipTransaction,brandIdentity};
async function run(){
  if(options.only&&!Object.hasOwn(cases,options.only)) throw Error('Unknown acceptance case '+options.only);
  fs.mkdirSync(pack,{recursive:true});
  const root=fs.mkdtempSync(path.join(pack,'Studio acceptance '));
  console.log('Acceptance artifacts',root);
  const results={};
  for(const [name,test] of Object.entries(cases)){
    if(options.only && options.only!==name)continue;
    const caseRoot=path.join(root,name);
    const profile=path.join(caseRoot,'profile');
    fs.mkdirSync(profile,{recursive:true});
    const projects=['depot','adventure','sideview'].map(id=>{
      const src=path.join(folder,'resources','templates',id),dest=path.join(caseRoot,id+' game');
      fs.cpSync(src,dest,{recursive:true});
      return {path:dest,name:read(path.join(dest,'game.json')).title};
    });
    const legacy=name==='recoverLegacy'?await seedLegacy(caseRoot,projects):undefined;
    if(!legacy)write(path.join(profile,'projects.json'),projects);
    const errors=[];
    let app;
    async function restart(){
      if(app) await app.close();
      const env={STUDIO_TEST_ARTIFACTS:caseRoot};
      if(name==='projectIdea') {
        env.STUDIO_CODEX=require('./verification/codex_fixture.cjs').buildFixture();
        env.STUDIO_CODEX_FIXTURE=path.join(caseRoot,'provider.json');
        if(!fs.existsSync(env.STUDIO_CODEX_FIXTURE))write(env.STUDIO_CODEX_FIXTURE,{});
      }
      app=await launch(folder,profile,legacy,env);
      app.page.on('pageerror',err=>errors.push(err.message));
      app.context.on('page',page=>page.on('pageerror',err=>errors.push(err.message)));
      return app;
    }
    try {
      await restart();
      await test({app,root:caseRoot,legacy,roomName:projects[0].name,worldName:projects[1].name,storyName:projects[2].name,roomPath:projects[0].path,restart});
      assert.deepEqual(errors,[]);
      results[name]='passed';
    } catch(error){
      results[name]=String(error.stack||error);
      console.error(name,results[name]);
      if(app) await app.page.screenshot({path:path.join(caseRoot,'failure.png'),timeout:3000}).catch(()=>{});
      process.exitCode=1;
    } finally {
      if(app) try {await app.close();}catch(error){
        results[name]+='\nCleanup: '+String(error);process.exitCode=1;
      }
    }
    console.log(name,results[name]==='passed'?'passed':'failed');
    write(path.join(root,'results.json'),results);
  }
}
run().catch(err=>{console.error(err);process.exitCode=1;});
