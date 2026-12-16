// Exercise image generation through the packaged native bridge. --real uses the signed-in account.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PNG } = require('./verification/images.cjs');
const { launchDesktop } = require('./verification/desktop.cjs');
const { buildFixture } = require('./verification/codex_fixture.cjs');
const { parseArgs } = require('node:util');
const { values } = parseArgs({options:{exe:{type:'string'},fixture:{type:'boolean'},real:{type:'boolean'},vector:{type:'boolean'},'reuse-art':{type:'string'}}});
function inspect(file) {
  const image=PNG.sync.read(fs.readFileSync(file));
  assert.deepEqual([image.width,image.height],[32,32]);
  const bytes=image.data;
  let visible = 0, warm = 0, cool = 0, transparent = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    const [red, green, blue, alpha] = bytes.subarray(i, i + 4);
    if (alpha < 16) transparent++;
    if (alpha < 160) continue;
    visible++;
    if (red > blue * 1.2 && red > 45) warm++;
    if (blue > red * 1.2 && Math.max(blue, green) > 45) cool++;
  }
  assert.ok(visible && transparent, 'Expected a visible sprite with transparent background pixels');
  return { visible, transparent, warm, cool };
}

async function verify(root, call, reopen, configure, directory) {
  const resolve = file => path.join(root, file);
  const bytes = file => fs.readFileSync(resolve(file));
  console.log('Editable project:', root);

  const { models, issue } = await call("authorModels");
  assert.ifError(issue ? new Error(issue) : null);
  const model = process.env.STUDIO_VERIFY_ART_MODEL
    ? models.find(entry => entry.id === process.env.STUDIO_VERIFY_ART_MODEL)
    : models.find(entry => entry.isDefault) || models[0];
  assert.ok(model, 'Requested Codex model is unavailable');
  const effort = process.env.STUDIO_VERIFY_ART_EFFORT || model.defaultEffort;
  assert.ok(model.efforts.includes(effort), 'Requested reasoning effort is unavailable');

  const target = 'art/harbor_chime.png';
  const ref = 'art/chime.png';
  const styleRef = 'art/courier.png';
  const style = await call('saveStyle',{style:{
    id: 'harbor-pixel', name: 'Harbor pixel', direction: 'A single readable collectible for a rooftop courier.',
    palette: 'Deep ink outlines with brass, rust and ivory highlights.', scale: '32 by 32 pixel icon.',
    outline: 'One dark pixel around the silhouette.', shading: 'Light from the upper left.',
    references: [styleRef]
  }});
  const pinnedStyle = style.references[0];
  assert.ok(pinnedStyle.startsWith('.studio/style-refs/'));
  assert.deepEqual(bytes(pinnedStyle), bytes(styleRef));
  const defaults = await call('saveArtDefaults',{ model: model.id, effort, styleId: style.id });
  await reopen();
  assert.deepEqual((await call('artCatalog')).defaults, defaults);
  assert.deepEqual((await call('artCatalog')).styles.find(entry => entry.id === style.id), style);
  const original = bytes(ref);
  fs.writeFileSync(resolve(target), original);

  console.log('Generating original with', model.id, effort);
  const request = { target, kind: 'sprite', width: 32, height: 32, transparent: true };
  configure('warm');
  const first = await call('generateArt',{
    ...request, references: [ref],
    prompt: 'Draw a single ORIGINAL amber brass harbor wind chime collectible, shaped like a tiny hanging lighthouse bell. Front view, complete centered silhouette with margin, bright amber body and a little ivory glint. Use real transparency around it. One bell only, no labels, no text, no atlas. The references suggest the game palette and pixel style.'
  });
  const warm = inspect(resolve(first.file));
  assert.deepEqual(bytes(target), original, 'Generation must leave the project artwork intact');
  const pinnedRef = first.projectReferences[0];
  assert.deepEqual(bytes(pinnedRef), bytes(ref));
  assert.ok(first.references.includes(pinnedRef) && first.references.includes(pinnedStyle));
  assert.deepEqual(first.styleSnapshot, style);
  assert.equal(first.model, model.id);
  assert.equal(first.effort, effort);
  assert.equal(first.parentId, null);
  assert.ok(fs.existsSync(resolve(first.sourceFile)));

  console.log('Revising', first.id);
  configure('cool');
  const next = await call('generateArt',{
    ...request, versionId: first.id,
    prompt: 'Recolor the SAME bell in the first image. Keep its hanging loop, lighthouse bell silhouette, composition and transparent background. Change the dominant amber brass body to vivid sapphire blue with bright cyan highlights. One isolated blue game sprite only, no text, no atlas.'
  });
  const blue = inspect(resolve(next.file));
  assert.equal(next.parentId, first.id);
  assert.equal(next.references[0], first.file);
  assert.deepEqual(next.styleSnapshot, first.styleSnapshot);
  assert.notDeepEqual(bytes(first.sourceFile), bytes(next.sourceFile));
  assert.ok(blue.cool > warm.cool, 'The edited icon should contain more blue pixels than the original');
  assert.deepEqual(bytes(target), original);

  await call('adoptArt',{ versionId: next.id });
  await reopen();
  const history = (await call('artCatalog'));
  const preserved = history.versions.find(entry => entry.prompt === 'Original project artwork');
  assert.ok(preserved);
  assert.equal(history.versions.length, 3);
  assert.equal(history.active[target], next.id);
  assert.deepEqual(bytes(target), bytes(next.file));
  await call('adoptArt',{ versionId: preserved.id });
  assert.deepEqual(bytes(target), original);
  await call('adoptArt',{ versionId: first.id });
  assert.deepEqual(bytes(target), bytes(first.file));
  await call('adoptArt',{ versionId: next.id });
  assert.deepEqual(bytes(target), bytes(next.file));
  assert.deepEqual((await call('artCatalog')).defaults, defaults);
  assert.equal((await call('artCatalog')).versions.length, 3);
  const sourceSizes = [first, next].map(v => (({width,height})=>({width,height}))(PNG.sync.read(bytes(v.sourceFile))));
  const report = { project: root, model: model.id, effort, original: first.id,
    revision: next.id, sourceSizes, normalizedSize: [32, 32], warm, blue, promoted: target };
  fs.writeFileSync(path.join(directory, 'verification.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}

async function verifyVector(root,call,app,configure) {
  app.files.open=async()=>({canceled:false,filePaths:[path.join(root,'art/chime.png')]});
  const [reference]=await call('importArtReferences');
  const target='art/vector-seed.svg';
  const request={target,width:96,height:96,requestReferenceIds:[reference.id],
    prompt:'Draw a small Art Deco seed token for an orbital station. Brass and jade. Use three named layers, a strong silhouette, and simple paths.'};
  configure('warm');
  const first=await call('generateArt',request);
  assert(!fs.existsSync(path.join(root,target)));
  assert(fs.readFileSync(path.join(root,first.file),'utf8').includes('<path id='));
  await call('adoptArt',{versionId:first.id});
  configure('cool');
  const next=await call('generateArt',{...request,versionId:first.id,prompt:'Revise this same token with a scarlet inset. Keep its distinctive silhouette and named layers.'});
  assert.equal(next.parentId,first.id);
  assert.equal(next.requestReferences[0].id,reference.id);
  assert.notEqual(fs.readFileSync(path.join(root,next.file),'utf8'),(await call('readVector',{target})).source);
  await call('adoptArt',{versionId:next.id});
  assert.equal((await call('artCatalog')).active[target],next.id);
  console.log('Reference-based SVG generation, revision and adoption passed for',root);
}
async function checkCancellation(call,directory,settings,configure) {
  const receipt=path.join(directory,'cancel-receipt.json');
  const waitFor=path.join(directory,'cancel-gate');
  configure('warm');
  const config=JSON.parse(fs.readFileSync(settings,'utf8'));
  fs.writeFileSync(settings,JSON.stringify({...config,receipt,waitFor}));
  const before=(await call('artCatalog')).versions;
  const outcome=call('generateArt',{target:'art/cancel.png',width:32,height:32,prompt:'Draw a bell'}).then(()=>null,error=>String(error));
  const limit=Date.now()+30000;
  while(!fs.existsSync(receipt) && Date.now()<limit)await new Promise(resolve=>setTimeout(resolve,100));
  assert(fs.existsSync(receipt),'The provider must have accepted the turn before it can be cancelled.');
  assert.equal(await call('cancelProposal',{requestId:'different-job'}),false);
  assert.equal(await call('cancelArt'),true);
  assert.match(await outcome,/cancel/i);
  assert.equal((await call('artGenerationProgress')).status,'cancelled');
  assert.deepEqual((await call('artCatalog')).versions,before);
  configure('warm');
}
// --reuse-art=<Moonbase project> verifies adoption of archived artwork offline.
async function verifyReusedArt(root,call,source) {
  for (const entry of ['revisions', 'sources', 'art.json']) {
    fs.cpSync(path.join(source, '.studio', entry), path.join(root, '.studio', entry), {recursive:true});
  }
  const target = 'art/parcel.png';
  const revision = (await call('artCatalog')).versions.find(row => row.target === target && row.sourceFile);
  assert.ok(revision, 'Expected a generated Moonbase parcel revision');
  await call('adoptArt',{versionId:revision.id});
  assert.deepEqual(fs.readFileSync(path.join(root, target)), fs.readFileSync(path.join(source, revision.file)));
  assert.equal((await call('artCatalog')).active[target], revision.id);
  console.log('Adopted archived Moonbase parcel artwork in', root);
}

async function run(){
  if(!values.fixture && !values.real && !values['reuse-art'])throw Error('Choose --fixture, --real, or --reuse-art.');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'native-studio-art-'));
  const root=path.join(directory,'project');
  fs.cpSync(path.join(__dirname,'../engine/example',values['reuse-art']?'depot':'bellhop'),root,{recursive:true});
  const config=JSON.parse(fs.readFileSync(path.join(root,'game.json'),'utf8'));
  config.artProfile=values.vector?'vector':'pixel-art';
  fs.writeFileSync(path.join(root,'game.json'),JSON.stringify(config,null,2));
  const file=path.join(directory,'provider.json');
  const configure=color=>{
    if(!values.fixture)return;
    const input=new PNG({width:64,height:64});
    for(let y=12;y<52;y++)for(let x=19;x<45;x++){
      const i=(y*64+x)*4;
      input.data.set(color==='warm'?[240,130,20,255]:[20,150,245,255],i);
    }
    const image=path.join(directory,color+'.png');
    fs.writeFileSync(image,PNG.sync.write(input));
    const fill=color==='warm'?'#cc8833':'#3366cc';
    const source='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><g id="shape"><path id="seed" fill="'+fill+'" d="M 30 18 L 60 48 L 30 78 Z"/></g></svg>';
    fs.writeFileSync(file,JSON.stringify({image,response:{source}}));
  };
  configure('warm');
  const provider=values.real?process.env.STUDIO_CODEX || path.join(process.env.LOCALAPPDATA,'Programs/OpenAI/Codex/bin/codex.exe'):buildFixture();
  const profile=path.join(directory,'profile');
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile,'projects.json'),JSON.stringify([{path:root,name:'Artwork test'}]));
  const app=await launchDesktop({executablePath:values.exe,args:['--user-data-dir='+profile],env:{STUDIO_CODEX:provider,STUDIO_CODEX_FIXTURE:file}});
  const call=(cmd,q={})=>app.page.evaluate(([cmd,q])=>window.studio.invoke(cmd,q),[cmd,q]);
  const reopen=()=>call('openProject',{path:root});
  try{
    app.files.open=async()=>({canceled:false,filePaths:[root]});
    await reopen();
    if(values['reuse-art'])await verifyReusedArt(root,call,values['reuse-art']);
    else if(values.vector)await verifyVector(root,call,app,configure);
    else {
      if(values.fixture) await checkCancellation(call,directory,file,configure);
      await verify(root,call,reopen,configure,directory);
    }
  }finally{await app.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
