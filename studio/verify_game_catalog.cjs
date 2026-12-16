// Exercise mixed scene creation and travel through the shipped editor and engine.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {tab, workflow}=require('./verify_navigation.cjs');
async function shareEnemy(page,root,repo){
  const bridge=path.join(root,'scene-projects','bridge');
  const file='scenes/rider.scene.json',texture='art/rider.png';
  fs.copyFileSync(process.env.STUDIO_RIDER_TEST_ART??path.join(repo,'engine/example/depot/art/dispatch-sign.png'),path.join(root,texture));
  function place(folder,source,opacity){
    const config=JSON.parse(fs.readFileSync(path.join(folder,'game.json')));
    const roomPath=config.levels.find(room=>room.id===config.startLevel).path;
    const absolute=path.join(folder,roomPath),doc=JSON.parse(fs.readFileSync(absolute));
    const world=doc.world2d,transform=world.transforms.push({position:{x:110,y:64}})-1;
    world.entities.push({kind:'scene_instance',scene_asset:source,transform,name:'Rider',overrides:{$root:{opacity}}});
    fs.writeFileSync(absolute,JSON.stringify(doc));
    return config.startLevel;
  }
  const room=place(root,file,.6);
  const source={version:1,source:{room,entity:'Rider'},world2d:{transforms:[{}],entities:[
    {kind:'sprite',name:'Drawing',transform:0,texture,size:{x:40,y:48},pivot:{x:.5,y:1}}]}};
  const invoke=(cmd,args)=>page.evaluate(([command,payload])=>window.studio.invoke(command,payload),[cmd,args]);
  await invoke('saveSceneAsset',{file,definition:source,previous:null});
  await invoke('sceneCatalog',{projectPath:root,id:'main',method:'share',file});
  place(bridge,'scenes/catalog-shared/main/rider.scene.json',.85);
  const updated=structuredClone(source);
  updated.world2d.entities[0].size.x=56;
  await invoke('saveSceneAsset',{file,definition:updated,previous:source});
}
async function verify(){
  const dev=process.argv[2]==='--dev',repo=path.resolve(__dirname,'..');
  const exe=dev?developmentExecutable():path.resolve(process.argv[2]??'dist/Liquid-Windows-x64/Liquid.exe');
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'studio-catalog-')),env={...process.env};

  const app=await launchDesktop({executablePath:exe,args:['--user-data-dir='+path.join(work,'profile')],env});
  let passed=false;
  try{
    await app.configure(async ({files, window},folder)=>{
      await window.resize(1480,940);
      files.open=async(_,options)=>{
        if(options.title!=='Choose a parent folder for your project')throw Error('Unexpected catalog folder picker: '+options.title);
        return {canceled:false,filePaths:[folder]};
      };
      files.save=async()=>({canceled:false,filePath:require('node:path').join(folder,'exported-game')});
    },work);
    const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    const button=name=>page.getByRole('button',{name,exact:true}), field=name=>page.getByLabel(name,{exact:true});
    await tab(page,'New').click();
    await button('Create empty 2D project').click();await field('Project name').fill('Mixed Game');
    await field('Player movement').selectOption('topdown');await button('Choose folder').click();
    await field('Room canvas').waitFor();
    const surface=await page.locator('canvas[data-studio-viewport="2d"]').elementHandle();
    await workflow(page,'Multi-Game Links');
    await page.getByText('Add scene',{exact:true}).click();
    for(const [name,type] of [['City','adventure'],['Bridge','sideview'],['Arena','platformfighter']]){
      await field('Scene name').fill(name);await field('Scene type').selectOption(type);await button('Create scene').click();
      await page.waitForFunction(label=>document.querySelector('.scene-catalog select')?.selectedOptions[0]?.textContent===label,name);
    }
    await shareEnemy(page,path.join(work,'Mixed Game'),repo);
    await field('Game scene').selectOption('city');await button('Start game here').click();
    await page.getByText('Travel portals',{exact:true}).click();await field('Destination').selectOption('bridge');
    await field('Portal shape').selectOption('rectangle');
    await field('Portal X').fill('100');await field('Portal Y').fill('100');await button('Add portal').click();
    await button('Remove portal').waitFor();await button('Edit scene').click();
    await field('Adventure world map').waitFor();
    assert(await surface.evaluate(el=>el.isConnected&&el.getAttribute('aria-label')==='Adventure world map'),'The original canvas must host the campaign adapter.');
    await workflow(page,'Multi-Game Links');await field('Game scene').selectOption('bridge');await button('Edit scene').click();
    await field('Room canvas').waitFor();assert(await surface.evaluate(el=>el.isConnected&&el.getAttribute('aria-label')==='Room canvas'));
    const root=path.join(work,'Mixed Game'),python=dev?path.join(repo,'.venv/Scripts/python.exe'):path.join(path.dirname(exe),'resources/runtime/python.exe');
    const result=spawnSync(python,['-B','-c',[
      'import sys,tempfile,pathlib','if sys.argv[1]: sys.path.insert(0,sys.argv[1])',
      'import json,engine','from engine.scene_catalog import CatalogGame','from engine.project import project_manifest',
      'for folder,opacity in [(".",.6),("scene-projects/bridge",.85)]:',
      '    base=pathlib.Path(folder); cfg=json.loads((base/"game.json").read_bytes()); room=next(l for l in cfg["levels"] if l["id"]==cfg["startLevel"])',
      '    scene=engine.load_scene(base/room["path"]).scene; enemy=scene.get(scene.entity("Rider")); assert enemy.size.x==56 and enemy.opacity==opacity',
      'game=CatalogGame(pathlib.Path.cwd(),pathlib.Path(tempfile.mkdtemp()))',
      'assert game.active=="city"','game.hosts["city"][0].game.state.update(x=100,y=100)','game.update(1/60)',
      'assert game.active=="bridge"','game.travel("arena")','assert game.hosts["arena"][0].session is not None',
      'game.travel("main")','assert project_manifest(pathlib.Path.cwd()).complete',
    ].join('\n'),dev?repo:''],{cwd:root,encoding:'utf8',windowsHide:true,timeout:60000});
    assert.equal(result.status,0,result.stderr);
    const launcher=await page.evaluate(()=>window.studio.invoke('exportProject'));
    const destination=path.dirname(launcher);
    assert(fs.existsSync(path.join(destination,'game','scene-catalog.json')));
    for(const id of ['city','bridge','arena']){
      const smoke=spawnSync(path.join(destination,'runtime','python.exe'),['-B','-m','engine.scene_catalog','--scene',id,'--smoke'],
        {cwd:path.join(destination,'game'),encoding:'utf8',windowsHide:true,timeout:45000});
      assert.equal(smoke.status,0,id+': '+smoke.stderr);
    }
    assert.deepEqual(errors,[]);passed=true;
    console.log('Empty 2D, world, room and arena shared one canvas; rectangular portal and all three exported game scenes passed.');
  }finally{await app.close();if(passed)fs.rmSync(work,{recursive:true,force:true});else console.error('Fixture:',work);}
}
verify().catch(e=>{console.error(e);process.exitCode=1;});
