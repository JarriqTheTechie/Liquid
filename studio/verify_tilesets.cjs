const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {sidebarTab} = require('./verify_navigation.cjs');

async function verify(){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-tileset-'));
  const root=path.join(temp,'Depot');
  const read=name=>JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));
  const write=(name,value)=>fs.writeFileSync(path.join(root,name),JSON.stringify(value));
  let app;
  try {
    fs.cpSync(path.join(__dirname,'../engine/example/depot'),root,{recursive:true,filter:file=>path.basename(file)!=='__pycache__'});
    const level=read('levels/dispatch.json'),floor=level.world2d.entities.find(node=>node.kind==='tile_layer');
    for(let y=1;y<=3;y++)for(let x=1;x<=5;x++)floor.rows[y][x]=0;
    write('levels/dispatch.json',level);
    const dev=process.argv[2]==='--dev';
    const executablePath=dev?developmentExecutable():path.resolve(process.argv[2]||'dist/Liquid-Windows-x64/Liquid.exe');
    const env={...process.env,STUDIO_CODEX:path.join(temp,'offline.exe')};
    app=await launchDesktop({executablePath,args:['--user-data-dir='+path.join(temp,'profile')],env});
    await app.configure(async ({files, window},dir)=>{
      files.open=async()=>({canceled:false,filePaths:[dir]});
      await window.resizeContent(1500,1050);
    },root);
    const page=await app.firstWindow();page.setDefaultTimeout(18000);
    const button=(name,within=page)=>within.getByRole('button',{name,exact:true});
    const tree=page.getByRole('navigation',{name:'Room tree',exact:true});
    async function save(){await button('Save project').click();await page.getByTitle('Save project (Ctrl+S)',{exact:true}).waitFor();}
    async function expand(name){
      const details=page.locator('details[data-task-section="'+name+'"]:visible');
      if(!await details.evaluate(element=>element.open))await details.locator('summary').click();
      return details;
    }
    await button('Open project').click();await button(floor.name,tree).click();
    const terrain=await expand('Terrain connections'),collision=await expand('Tile collision');
    const masks=[['East'],['West'],['East','West'],[]];
    for(let i=0;i<masks.length;i++){
      await button('Tile '+(i+1)).click();
      const name=terrain.getByRole('textbox',{name:'Terrain name'});
      await name.fill('walkway');await name.press('Tab');
      for(const side of masks[i])await terrain.getByRole('checkbox',{name:side,exact:true}).check();
      await collision.getByRole('combobox',{name:'Collision',exact:true}).selectOption('solid');
    }
    await terrain.getByRole('checkbox',{name:'Connect terrain while painting'}).check();
    const resource=await expand('Reusable TileSet');
    await resource.getByLabel('TileSet name').fill('Walkway');await button('Save as shared TileSet',resource).click();
    await save();
    const file='tilesets/walkway.json';
    assert.deepEqual(read(file).tiles.slice(0,4).map(t=>t.connections),[2,8,10,0]);
    await button(floor.name,tree).click();
    await button('Tile 4').click();
    const canvas=page.getByLabel('Room canvas',{exact:true});
    const cell=(x,y)=>canvas.evaluate((canvas,pos)=>{
      const b=canvas.getBoundingClientRect(),z=Number(canvas.dataset.viewZoom);
      return {x:b.x+Number(canvas.dataset.viewX)+z*pos.x,y:b.y+Number(canvas.dataset.viewY)+z*pos.y};
    },{x:(x+.5)*floor.tileset.tile_width,y:(y+.5)*floor.tileset.tile_height});
    const a=await cell(2,2),b=await cell(4,2);
    await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:5});await page.mouse.up();
    await save();
    assert.deepEqual(read('levels/dispatch.json').world2d.entities.find(e=>e.name===floor.name).rows[2].slice(2,5),[1,3,2]);
    await button('Sorting Office',tree).click();
    await page.getByTitle('Room tree · Sorting Office',{exact:true}).waitFor({state:'attached'});
    await sidebarTab(page,'Files');
    const asset=page.getByRole('region',{name:'Files & Sprites'}).getByRole('button',{name:file,exact:true});
    await asset.dblclick();await page.getByLabel('Layer name').fill('Shared walkway');await button('Add layer').click();
    await save();
    const other=read('levels/sorting.json').world2d.entities.find(e=>e.name==='Shared walkway');
    assert.equal(other.tileset_source,file);assert.equal(other.tileset.tiles[0].collision,'solid');
    await sidebarTab(page,'Hierarchy');
    await button('Shared walkway',tree).click();
    await button('Tile 1').click();await (await expand('Tile collision')).getByRole('combobox',{name:'Collision',exact:true}).selectOption('top');
    await save();assert.equal(read(file).tiles[0].collision,'top');
    assert.equal(read('levels/dispatch.json').world2d.entities.find(e=>e.name===floor.name).tileset.tiles[0].collision,'top');
    await button(level.name,tree).click();
    await page.getByTitle('Room tree · '+level.name,{exact:true}).waitFor({state:'attached'});
    await button(floor.name,tree).click();
    await button('Tile 3').click();await button('Move tile earlier',await expand('Reusable TileSet')).click();
    const stamp=await expand('Tile stamps');
    await stamp.getByLabel('Stamp name').fill('walkway strip');
    await button('Select tiles on map',stamp).click();
    const last=await cell(4,2),first=await cell(2,2);
    await page.mouse.move(last.x,last.y);await page.mouse.down();await page.mouse.move(first.x,first.y,{steps:4});await page.mouse.up();
    assert.equal(await stamp.getByLabel('Columns',{exact:true}).inputValue(),'3');
    await button('Capture stamp',stamp).click();await save();
    assert.deepEqual(read(file).tiles.slice(0,4).map(t=>t.id),[1,3,2,4]);
    assert.deepEqual(read(file).stamps['walkway strip'],[[1,3,2]]);
    await button(floor.name,tree).click();
    await page.getByLabel('Paint brush').selectOption('walkway strip');
    const target=await cell(2,3);await page.mouse.click(target.x,target.y);await save();
    assert.deepEqual(read('levels/dispatch.json').world2d.entities.find(e=>e.name===floor.name).rows[3].slice(2,5),[1,3,2]);
    await button('Tile 3').click();
    const outline=(await expand('Tile collision')).getByLabel('Tile collision outline');
    const bounds=await outline.boundingBox();assert.ok(bounds);
    for(const [x,y] of [[.1,.1],[.9,.9],[.1,.9]])await outline.click({position:{x:x*bounds.width,y:y*bounds.height}});
    await button('Apply outline').click();await save();
    const triangle=read(file).tiles.find(t=>t.id===3).collision_polygon;
    assert.equal(triangle.length,3);
    console.log('Verified linked TileSets, terrain and stable IDs, cross-room collision edits, stamp capture and placement, and polygon authoring.');
  } finally {
    if(app)await app.close();
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:5});
  }
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
