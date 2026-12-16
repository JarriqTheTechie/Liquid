const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {launchDesktop} = require('./verification/desktop.cjs');
const {tab, sidebarTab} = require('./verify_navigation.cjs');

async function verify() {
  const executablePath = path.resolve(process.argv[2] || path.join(__dirname,'../dist/Liquid-Windows-x64/Liquid.exe'));
  const work = fs.mkdtempSync(path.join(__dirname, '.pack', 'parallax-test-'));
  const app = await launchDesktop({executablePath,args:['--user-data-dir='+path.join(work,'profile')]});
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error=>errors.push(error.message));
  const button = (name,scope=page)=>scope.getByRole('button',{name,exact:true});
  const field = name=>page.getByLabel(name,{exact:true});
  const inspector = page.getByRole('complementary',{name:'Room inspector'});
  const preset = field('Parallax preset'), speed = field('Parallax speed (%)');
  const project = path.join(work,'Depth');
  const read = file=>JSON.parse(fs.readFileSync(path.join(project,file),'utf8'));
  const entities = ()=>read('levels/platform.json').world2d.entities;
  const props = ()=>read('story.json').rooms.platform.scenery;
  const save = async()=>{
    await button('Save project').click();
    await page.getByTitle('Save project (Ctrl+S)',{exact:true}).waitFor();
  };
  try {
    page.setDefaultTimeout(20000);
    app.files.open = async()=>({canceled:false,filePaths:[work]});
    await app.window.resize(1440,930);
    await tab(page,'New').click();
    await button('Create side-view adventure').click();
    await field('Project name').fill('Depth');
    await button('Choose folder').click({timeout:60000});
    const canvas = field('Room canvas');
    await canvas.waitFor({timeout:60000});
    const original = entities(), motion = props();
    await sidebarTab(page,'Files');
    const files = page.getByRole('region',{name:'Files & Sprites',exact:true});
    const box = await canvas.boundingBox();
    await button('art/tree.svg',files).dragTo(canvas,{targetPosition:{x:box.width*.4,y:box.height*.4}});
    await preset.waitFor();
    assert.equal(await speed.inputValue(),'100');
    const orders = [];
    for(const value of ['0','5','20','50','100','115']) {
      await preset.selectOption(value);
      assert.equal(await speed.inputValue(),value);
      orders.push(Number(await field('Draw order').inputValue()));
    }
    assert(orders.every((v,i)=>!i || v>orders[i-1]));
    await preset.selectOption('20');
    assert(await preset.evaluate(el=>{
      const group=el.closest('.scene-parallax'), style=getComputedStyle(el);
      const textHeight=el.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom);
      // Native select controls can report "normal" instead of a pixel line height.
      const line=style.lineHeight==='normal'?parseFloat(style.fontSize)*1.2:parseFloat(style.lineHeight);
      return group.scrollWidth<=group.clientWidth+1 && textHeight>=Math.floor(line);
    }), 'The preset must fit the inspector with room for a full line of text');
    await inspector.screenshot({path:path.join(work,'inspector.png')});
    await speed.fill('37.5');
    await speed.press('Enter');
    assert.equal(await preset.inputValue(),'');
    await button('Undo').click();
    assert.equal(await speed.inputValue(),'20');
    await button('Redo').click();
    assert.equal(await speed.inputValue(),'37.5');
    await save();
    const after = entities();
    assert.equal(after.length,original.length+1);
    assert.equal(after.at(-1).parallax,.375);
    assert.equal(after.at(-1).layer,orders[2]);
    assert.equal(after.find(n=>n.name==='wind-tree').parallax,undefined);
    await sidebarTab(page,'Hierarchy');
    const tree = page.getByRole('navigation',{name:'Room tree'}).or(field('Room tree'));
    await button('wind-tree',tree).click();
    await preset.selectOption('115');
    await button('harbor',tree).click();
    assert.equal(await speed.inputValue(),'68');
    await preset.selectOption('5');
    await button('Undo').click();
    assert.equal(await speed.inputValue(),'68');
    await button('Redo').click();
    await save();
    assert.equal(entities().find(n=>n.name==='harbor').parallax,.05);
    assert.equal(entities().find(n=>n.name==='wind-tree').parallax,1.15);
    assert.equal(props().find(s=>s.entity==='harbor').parallaxX,undefined);
    assert.deepEqual(props().find(s=>s.entity==='wind-tree'),motion.find(s=>s.entity==='wind-tree'));
    const resources=path.join(path.dirname(executablePath),'resources');
    execFileSync(path.join(resources,'runtime/python.exe'),['-B',path.join(resources,'service.py'),'validate',project],{cwd:resources});
    assert.deepEqual(errors,[]);
    console.log('Verified drag, all presets, custom speed, undo/redo, saved scenery and packaged validation.',work);
  } catch(error) {
    await page.screenshot({path:path.join(work,'failure.png')}).catch(()=>{});
    console.error(work);
    throw error;
  } finally {await app.close();}
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
