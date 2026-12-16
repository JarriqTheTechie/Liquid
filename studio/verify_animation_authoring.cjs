const {tab, workflow, projectAction} = require("./verify_navigation.cjs");
// Exercise the packaged editor on isolated copies, then replay both exported games.
const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {promisify} = require('node:util');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');

const route = `
import hashlib,json,sys
from pathlib import Path
import engine
from main import Lumenwake,recorded_inputs
root,save,tape=map(Path,sys.argv[1:])
game=Lumenwake(root=root,save_directory=save,resume=False)
frames=recorded_inputs(tape)
samples=[]
landings=[]
last=None
previous_controller=None
previous_state=None
held_moving_landings=0
def held(tick):
    global last,previous_controller,previous_state,held_moving_landings
    g=game.game
    xy=g.controller.position
    samples.append((g.course.id,xy.x,xy.y,g.velocity.x,g.velocity.y,g.grounded,g.deaths,g.checkpoint))
    controller=g.player.animation_controller
    record=controller.last_transition
    if (previous_controller is controller and previous_state=='land' and controller.state=='land'
            and controller.inputs['grounded'] and controller.inputs['speed']>5 and record is last):
        held_moving_landings+=1
    previous_controller,previous_state=controller,controller.state
    if record is not None and record is not last:
        if record['id']=='land-walking' and last and last['id']=='touchdown':
            landings.append(record['tick']-last['tick'])
        last=record
    return frames[tick]
engine.run_headless(scene=game.manager,controls=game.controls,ticks=len(frames),inputs=held)
assert len(frames)==1273 and game.game.won and max(r[6] for r in samples)==0
assert len(game.rules.runtime.state['collected'])==5
print(json.dumps({'movement':hashlib.sha256(json.dumps(samples).encode()).hexdigest(),'landings':landings,
                  'heldMovingLandings':held_moving_landings}))
`;

async function main(exe, originals) {
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'studio-animation-'));
  if (!originals.length) {
    const repo=path.resolve(__dirname,'..');
    const vector=path.join(work,'Orbital Deco source');
    await promisify(execFile)(path.join(repo,'.venv','Scripts','python.exe'),
      ['-B','-c','from pathlib import Path; import sys; from engine.example.lumenwake_orbital import materialize; materialize(Path(sys.argv[1]))',vector],
      {cwd:repo,windowsHide:true});
    originals=[path.join(repo,'engine','example','lumenwake'),vector];
  }
  const copies=originals.map((original,i)=>{
    const copy=path.join(work,'edition-'+i);
    fs.cpSync(original,copy,{recursive:true});
    return copy;
  });
  const exports=copies.map((_,i)=>path.join(work,'export-'+i));
  const graph='controllers/seedkeeper.json';
  const read=(folder)=>JSON.parse(fs.readFileSync(path.join(folder,graph),'utf8'));
  const edge=data=>data.transitions.find(t=>t.id==='land-walking');
  assert.deepEqual(read(copies[0]),read(copies[1]));
  assert.equal(edge(read(copies[0])).finished,true);
  const env={...process.env,STUDIO_CODEX:path.join(work,'offline.exe')};

  let app;
  try {
    const args = ['--user-data-dir='+path.join(work,'profile')];
    app=await launchDesktop({executablePath:exe || developmentExecutable(),args,env});
    const page=await app.firstWindow(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const button=name=>page.getByRole('button',{name,exact:true});
    for(const [i,copy] of copies.entries()) {
      await app.configure(async ({files, window},{copy,other,output})=>{
        files.open=async (...args)=>({canceled:false,filePaths:[args.at(-1).title.includes('another editable')?other:copy]});
        files.save=async ()=>({canceled:false,filePath:output});
      },{copy,other:copies[1],output:exports[i]});
      if(i) await page.getByTitle('Project browser').click();
      await button('Open project').click({noWaitAfter:true});
      await page.getByLabel('Room canvas').waitFor({timeout:180000});
      await workflow(page, 'Animation');
      await tab(page,'Simulate').click();
      await page.getByLabel('Animation actor',{exact:true}).selectOption('courier');
      await page.getByLabel('Animation clip',{exact:true}).selectOption('walk');
      await button('Play simulation').click();
      await page.waitForFunction(()=>Number(document.querySelector('[aria-label="Preview playhead"]').value)>0);
      await button('Pause simulation').click();
      await tab(page,'Controller').click();
      await page.getByRole('button',{name:/land-walking/}).click();
      const completion=page.getByLabel('Wait for clip to finish',{exact:true});
      if (!await completion.isVisible()) await page.locator('summary[aria-label="Playback timing"]').click();
      if(i===0) {
        await completion.uncheck();
        await page.keyboard.press('Control+s');
        await page.getByTitle('Save project (Ctrl+S)',{exact:true}).waitFor();
        assert(!edge(read(copy)).finished);
        await button('Manage controller').click();
        await button('Apply to another project…').click();
        await page.locator('.studio-status-text').filter({hasText:/Controller applied to/}).waitFor();
        assert.deepEqual(read(copies[0]),read(copies[1]));
      } else assert(!await completion.isChecked());
      await tab(page, 'Simulate').click();
      await page.getByLabel('Preview state',{exact:true}).selectOption('land');
      await page.getByLabel('Preview grounded',{exact:true}).check();
      await page.getByLabel('Preview speed',{exact:true}).fill('10');
      await page.getByLabel('Preview speed',{exact:true}).press('Tab');
      await button('Step controller').click();
      await page.locator('.animation-result').filter({hasText:/land-walking/}).waitFor();
      await workflow(page, 'Playtest');
      await tab(page, 'Live Trace').click();
      await tab(page, 'Animation').click();
      await button('Start inspected playtest').click();
      await page.waitForFunction(async()=> (await window.studio.invoke('controllerTrace')).entries.some(
        row=>row.actor==='courier' && row.room==='intake' && row.reason && row.to==='idle'),{},{timeout:45000});
      await page.evaluate(()=>window.studio.invoke('stopPlay'));
      await projectAction(page,"Check & Export");
      await page.getByRole("button",{name:"Export Windows game",exact:true}).click();
      await page.locator('.studio-status-text').filter({hasText:/Game exported/}).waitFor({timeout:120000});
    }
    const results=[];
    for(const [i,exported] of exports.entries()) {
      const game=path.join(exported,'game'),runtime=path.join(exported,'runtime','python.exe');
      assert.deepEqual(read(game),read(copies[i]));
      const replay=async(folder,suffix)=>{
        const {stdout}=await promisify(execFile)(runtime,['-B','-c',route,folder,path.join(work,'slot-'+i+suffix),
          path.join(originals[i],'.studio','route-replay.json')],{cwd:game,env,timeout:90000});
        return JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
      };
      const baseline=await replay(originals[i],'baseline'),edited=await replay(game,'edited');
      assert.equal(edited.movement,baseline.movement);
      assert(baseline.landings[0]>1 && baseline.heldMovingLandings>0);
      assert.equal(edited.landings[0],1);
      assert.equal(edited.heldMovingLandings,0);
      results.push(edited);
    }
    assert.equal(results[0].movement,results[1].movement);
    assert.deepEqual(errors,[]);
    console.log('Both exported keepers left land on the first eligible walking tick after one Studio edit. Both native traces were visible and all 1,273 motion samples matched each unchanged edition.');
  } finally {
    if(app) await app.close();
    fs.rmSync(work,{recursive:true,force:true,maxRetries:3});
  }
}
const [executable,...projects]=process.argv.slice(2);
assert(executable && [0,2].includes(projects.length),'Pass a Studio executable or --dev and optionally a painted project and its corresponding vector edition.');
main(executable==="--dev" ? undefined : path.resolve(executable),projects.map(p=>path.resolve(p))).catch(e=>{console.error(e);process.exitCode=1});
