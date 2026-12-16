const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {parseArgs} = require('node:util');
const {launchDesktop} = require('./verification/desktop.cjs');

const {values} = parseArgs({options:{exe:{type:'string'}}});
const exe=path.resolve(values.exe || path.join(__dirname,'../dist/Liquid-Windows-x64/Liquid.exe'));
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const button=(page,name)=>page.getByRole('button',{name,exact:true});

async function main() {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'liquid-opening-view-'));
  const app=await launchDesktop({executablePath:exe,args:['--user-data-dir='+path.join(temp,'profile')]});
  let passed=false;
  try {
    const page=await app.firstWindow();
    const canvas=page.getByLabel('Room canvas',{exact:true});
    const set=button(page,'Set starting view'),reset=button(page,'Reset starting view');
    async function open(root) {
      if(await page.getByTitle('Project browser',{exact:true}).isVisible())await page.getByTitle('Project browser',{exact:true}).click();
      app.files.open=async()=>({canceled:false,filePaths:[root]});
      await button(page,'Open project').click();
      await canvas.waitFor();
    }
    async function save() {
      await page.getByTitle('Save changes (Ctrl+S)',{exact:true}).click();
      await page.getByTitle('Save project (Ctrl+S)',{exact:true}).waitFor();
    }
    for(const starter of ['empty_2d','sideview','sideview_action','depot']){
      const root=path.join(temp,starter);
      fs.cpSync(path.join(__dirname,'../engine/example',starter),root,{recursive:true});
      const config=json(path.join(root,'game.json'));
      const levelFile=path.join(root,config.levels.find(room=>room.id===config.startLevel).path);
      const free=starter==='empty_2d';
      if(free){
        const level=json(levelFile);
        level.world2d.camera={effects:[]};
        fs.writeFileSync(levelFile,JSON.stringify(level));
      }
      const level=json(levelFile);
      const storyFile=path.join(root,'story.json');
      const originalStory=fs.existsSync(storyFile)?json(storyFile):null;
      await open(root);
      if(starter==='depot'){
        assert.equal(await set.count(),0,'The player-following Depot camera must not advertise an authored start.');
        continue;
      }
      await set.waitFor();
      for(let i=0;i<4;i++)await button(page,'Zoom in').click();
      const rect=await canvas.boundingBox();
      for(let i=0;i<3;i++){
        await page.mouse.move(rect.x+rect.width*.15,rect.y+rect.height*.45);
        await page.mouse.down({button:'middle'});
        await page.mouse.move(rect.x+rect.width*.85,rect.y+rect.height*.60,{steps:5});
        await page.mouse.up({button:'middle'});
      }
      const guide=page.getByRole('img',{name:(free?'16:9':'7:4')+' starting view guide'});
      await set.hover();
      await guide.waitFor();
      const guideBox=await guide.boundingBox();
      assert(Math.abs(guideBox.width/guideBox.height-(free?16/9:7/4))<.001);
      await page.mouse.move(rect.x+3,rect.y+3);
      await set.focus();
      await set.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await guide.waitFor();
      const expected=await canvas.evaluate((node,{free})=>{
        const {width:w,height:h}=node.getBoundingClientRect();
        const z=Number(node.dataset.viewZoom),aspect=free?16/9:1120/640;
        const height=Math.min(h,w/aspect)/z;
        const width=height*aspect;
        const x=(w/2-Number(node.dataset.viewX))/z-width/2,y=(h/2-Number(node.dataset.viewY))/z-height/2;
        return free?{x,y,zoom:540/height}:{x:x+width/2,y:y+height/2,height};
      },{free});
      assert(expected.x<0,'The panned camera extends beyond the room edge.');
      await set.click();
      await reset.waitFor();
      await button(page,'Undo').click();
      await reset.waitFor({state:'hidden'});
      await button(page,'Redo').click();
      await reset.waitFor();
      await save();
      const saved=json(levelFile);
      assert.deepEqual(saved.objects,level.objects);
      let actual;
      if(free){
        const camera=saved.world2d.camera;
        actual={...camera.position,zoom:camera.zoom};
        assert.deepEqual(camera.effects,[]);
      }else{
        const story=json(storyFile);
        actual=story.rooms[level.id].startingCamera;
        delete story.rooms[level.id].startingCamera;
        assert.deepEqual(story,originalStory,'All authored shots and follow settings must coexist with the opening.');
      }
      for(const key of Object.keys(expected))assert(Math.abs(actual[key]-expected[key])<.01,starter+' '+key+' does not match the canvas framing');
      await open(root);
      await reset.click();
      await save();
      if(free)assert.deepEqual(json(levelFile).world2d.camera,level.world2d.camera);
      else assert.deepEqual(json(storyFile),originalStory);
    }
    passed=true;
    console.log('Captured and reset the opening camera for empty, sideview and sideview-action rooms; verified undo, redo, save and reopen.');
  }finally{
    await app.close();
    if(passed)fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});
    else console.log('Starting view test workspace:',temp);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
