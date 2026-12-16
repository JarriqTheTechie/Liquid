const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');

async function verify(){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-weighted-art-')),root=path.join(temp,'Depot');
  const read=name=>JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));
  const write=(name,value)=>fs.writeFileSync(path.join(root,name),JSON.stringify(value));
  let app;
  try{
    fs.cpSync(path.join(__dirname,'../engine/example/depot'),root,{recursive:true,filter:file=>path.basename(file)!=='__pycache__'});
    const level=read('levels/dispatch.json'),rigFile='rigs/cloth.json',texture='art/dispatch-sign.png';
    fs.mkdirSync(path.join(root,'rigs'),{recursive:true});
    write(rigFile,{version:1,bones:[{id:'shoulder'},{id:'hem',parent:'shoulder'}],parts:[
      {id:'cloth',bone:'shoulder',texture,size:{x:48,y:32},pivot:{x:.5,y:.5},layer:0}],
      clips:{wave:{duration:1,loop:true,tracks:{hem:[{time:0},{time:1,position:{x:12,y:0}}]}}}});
    level.version=Math.max(level.version,15);
    const transform=level.world2d.transforms.push({position:{x:100,y:90}})-1;
    level.world2d.entities.push({kind:'rig',name:'Painted cloth',rig:rigFile,transform,initial_clip:'wave'});
    write('levels/dispatch.json',level);
    const dev=process.argv[2]==='--dev',env={...process.env,STUDIO_CODEX:path.join(temp,'offline.exe')};
    app=await launchDesktop({executablePath:dev?developmentExecutable():path.resolve(process.argv[2]||'dist/Liquid-Windows-x64/Liquid.exe'),
      args:['--user-data-dir='+path.join(temp,'profile')],env});
    await app.configure(async ({files, window},dir)=>{files.open=async()=>({canceled:false,filePaths:[dir]});
      await window.resizeContent(1520,1060);},root);
    const page=await app.firstWindow();page.setDefaultTimeout(12000);
    const button=(name,root=page)=>root.getByRole('button',{name,exact:true}),tree=page.getByRole('navigation',{name:'Room tree',exact:true});
    const save=async()=>{await button('Save project').click();await page.getByTitle('Save project (Ctrl+S)',{exact:true}).waitFor();};
    const expand=async name=>{const d=page.locator('details[data-task-section="'+name+'"]:visible');
      if(!await d.evaluate(el=>el.open))await d.locator('summary').click();return d;};
    const point=async(c,x,y)=>{await c.scrollIntoViewIfNeeded();const b=await c.boundingBox();await c.click({position:{x:b.width*x,y:b.height*y}});};
    await button('Open project').click();const sign=level.world2d.entities.find(e=>e.texture===texture);await button(sign.name,tree).click();
    const sprite=await expand('Textured polygon');await button('Draw outline',sprite).click();
    const canvas=sprite.getByLabel('Textured polygon editor');
    for(const [x,y] of [[.05,.05],[.92,.07],[.1,.9]])await point(canvas,x,y);
    await button('Create mesh',sprite).click();await sprite.getByLabel('Mesh tool').selectOption('UV');
    await sprite.getByLabel('Texture U').fill('0.2');await sprite.getByLabel('Texture U').press('Tab');await save();
    const shape=read('levels/dispatch.json').world2d.entities.find(e=>e.name===sign.name).polygon;
    assert.equal(shape.vertices[0].u,.2);assert.equal(shape.triangles.length,1);
    await button('Painted cloth',tree).click();await button('Open rig').click();
    await page.getByRole('tablist',{name:'Rig properties'}).getByRole('tab',{name:'Parts',exact:true}).click();
    const editor=await expand('Painted mesh and weights');
    await button('Trace image outline',editor).click();await button('Subdivide triangles',editor).click();
    await editor.getByLabel('Mesh tool').selectOption('Weights');await editor.getByLabel('Paint bone').selectOption('hem');
    await editor.getByLabel('Brush radius').fill('1');await editor.getByLabel('Brush radius').press('Tab');
    await point(editor.getByLabel('Textured polygon editor'),.55,.5);await save();
    const mesh=read(rigFile).parts[0].polygon;
    assert.ok(mesh.triangles.length>=4);assert.ok(mesh.vertices.some(v=>v.weights?.hem>0 && v.weights?.shoulder>0));
    for(const v of mesh.vertices)if(v.weights)assert.ok(Math.abs(Object.values(v.weights).reduce((s,w)=>s+w,0)-1)<1e-6);
    console.log('Verified authored sprite polygon and independent UVs, alpha outline triangulation, subdivision, and painted multi-bone weights from the Studio inspector.');
  }finally{if(app)await app.close();fs.rmSync(temp,{recursive:true,force:true,maxRetries:5});}
}
verify().catch(e=>{console.error(e);process.exitCode=1;});
