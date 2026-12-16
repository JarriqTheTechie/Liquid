// Create a reusable emitter in a room and place that resource in a campaign of the same catalog.
const assert=require("node:assert/strict"), fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
const {values}=require("node:util").parseArgs({options:{dev:{type:"boolean"},exe:{type:"string"}}});
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {workflow}=require('./verify_navigation.cjs');
const repo=path.resolve(__dirname,".."), exe=values.dev?developmentExecutable():path.resolve(values.exe??path.join(repo,"dist/Liquid-Windows-x64/Liquid.exe"));
const templates=values.dev?path.join(repo,"engine/example"):path.join(path.dirname(exe),"resources/templates");
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),"studio-emitter-resource-"));
const root=path.join(scratch,"game"),world=path.join(root,"scene-projects/world");
const read=file=>JSON.parse(fs.readFileSync(file));
async function verify(){
  fs.cpSync(path.join(templates,"depot"),root,{recursive:true});fs.cpSync(path.join(templates,"adventure"),world,{recursive:true});
  fs.writeFileSync(path.join(root,"scene-catalog.json"),JSON.stringify({version:1,start:"home",scenes:[
    {id:"home",name:"Depot",project:".",starter:"depot"},{id:"world",name:"Campaign",project:"scene-projects/world",starter:"adventure"}]}));
  const env={...process.env};
  const app=await launchDesktop({executablePath:exe,args:["--user-data-dir="+path.join(scratch,"profile")],env});
  let passed=false;
  try{
    const page=await app.firstWindow();page.setDefaultTimeout(20000);
    const button=name=>page.getByRole("button",{name,exact:true});
    const field=name=>page.getByLabel(name,{exact:true});
    async function open(folder){
      await app.configure(async ({files, window},target)=>{
        files.open=async()=>({canceled:false,filePaths:[target]});
        await window.resizeContent(1440,860);
      },folder);
      await button("Open project").click();await workflow(page,"Lighting & Particles");
      await page.getByLabel("Rendering object").selectOption("emitters");await button("Add particle emitter").click();
    }
    await open(root);await field("Emission").selectOption("burst");await field("Particles in burst").fill("7");
    await field("Emitter resource name").fill("warm-sparks");await button("Save emitter resource").click();
    const file="emitters/warm-sparks.emitter.json",shared="emitters/catalog-shared/home/warm-sparks.emitter.json";
    await button("Edit shared settings").waitFor();await button("Edit shared settings").click();
    await field("Particles in burst").fill("11");await button("Save shared settings").click();
    await button("Edit shared settings").waitFor();
    await button("Save project").click();
    assert.equal(read(path.join(root,file)).emitter.count,11);
    assert.equal(read(path.join(world,shared)).emitter.count,11);
    const room=path.join(root,"levels/dispatch.json");
    for(let i=0;i<100&&!read(room).world2d.rendering?.emitters?.length;i++)await delay(100);
    assert.equal(read(room).world2d.rendering.emitters[0].resource,file);
    await button("Project browser").click();await open(world);
    await field("Emitter resource").selectOption(shared);
    assert.equal(await field("Particles in burst").inputValue(),"11");
    assert.equal(await field("Particles in burst").isDisabled(),true);
    await field("Position X").fill("258");
    await button("Save project").click();
    const data=()=>read(path.join(world,"campaign.json")).rendering?.emitters?.[0];
    for(let i=0;i<100&&!data();i++)await delay(100);
    assert.equal(data()?.resource,shared);assert.equal(data().position.x,258);
    passed=true;console.log("Shared particle resource created, updated, saved in a room and placed independently in a continuous campaign.");
  }finally{await app.close();if(passed)fs.rmSync(scratch,{recursive:true,force:true});else console.error("Fixture:",scratch);}
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
