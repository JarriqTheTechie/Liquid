const fs = require('node:fs');
const path = require('node:path');
const {spawn,spawnSync} = require('node:child_process');
const {parseArgs} = require('node:util');
const {createHash}=require('node:crypto');

const {values,positionals} = parseArgs({allowPositionals:true,options:{
  exe:{type:'string'},jobs:{type:'string',default:'1'},list:{type:'boolean'},sha256:{type:'string'}
}});
const studio = path.resolve(__dirname,'..');
const tests = fs.readdirSync(studio).filter(name=>/^verify_.*\.cjs$/.test(name)
  && /require\(['"]\.\/verification\/desktop\.cjs['"]\)/.test(fs.readFileSync(path.join(studio,name),'utf8')))
  .map(name=>name.slice(7,-4)).sort();
const pending = [...new Set(positionals.length ? positionals : tests)];
if(pending.some(name=>!tests.includes(name)))throw Error('Unknown test or test requires separate setup.');
if(values.list) {console.log(tests.join('\n'));process.exit(0);}
const exe = path.resolve(values.exe || process.env.STUDIO_TEST_EXE || path.join(studio,'../dist/Liquid-Windows-x64/Liquid.exe'));
if(!fs.existsSync(exe))throw Error('Missing test executable '+exe);
const jobs=Number(values.jobs);
if(!Number.isInteger(jobs)||jobs<1||jobs>6)throw Error('Use between one and six parallel test processes.');
fs.mkdirSync(path.join(studio,'.pack'),{recursive:true});
const logs=fs.mkdtempSync(path.join(studio,'.pack','Workspace verification '));
const plan=path.join(logs,'run.json');
fs.writeFileSync(plan,JSON.stringify({executable:exe,tests:pending},null,2));
console.log(logs);
const results={};
const launched={};
const receipts={};
const foregroundSuites=new Set(['floating_docks','window']);
function nextSuite(schedule) {
  const pending=schedule.tests.filter(name=>!Object.hasOwn(launched,name));
  if(jobs===1)return pending[0];
  const ordinary=pending.find(name=>!foregroundSuites.has(name));
  if(ordinary)return ordinary;
  // GetForegroundWindow reports one window for the entire interactive desktop.
  // Another test opening a picker between the UI action and the Win32 assertion
  // would change the answer. Drain this runner's other clients first.
  return Object.keys(launched).some(name=>!Object.hasOwn(results,name))?undefined:pending[0];
}
function testArguments(name,script,exe) {
  const namedOption=/\bexe\s*:\s*\{\s*type\s*:\s*["']string["']/.test(fs.readFileSync(script,'utf8'));
  const args=namedOption?['--exe',exe]:[exe];
  const dist=path.resolve(studio,'../dist');
  const vector=path.join(dist,'Lumenwake-Orbital-Deco-Studio-Project');
  if(name==='vector_showcase')args.push(vector);
  if(['art','rules'].includes(name))args.push('--fixture');
  if(name==='window')args.push('--no-pointer');
  return args;
}
async function worker(){
  for (;;) {
    // A long run can continue on a rebuilt candidate, or stop after its current
    // case. Record the executable separately for every case actually started.
    const schedule=JSON.parse(fs.readFileSync(plan,'utf8').replace(/^\uFEFF/,''));
    if(schedule.stopAfterCurrent)return;
    const name=nextSuite(schedule);
    if(!name)return;
    if(!tests.includes(name))throw Error('Unknown verification suite '+name);
    const executable=path.resolve(schedule.executable);
    if(!fs.existsSync(executable))throw Error('Missing candidate '+executable);
    const sha256=createHash('sha256').update(fs.readFileSync(executable)).digest('hex');
    if(values.sha256 && sha256!==values.sha256.toLowerCase())throw Error('Verification executable hash changed: '+executable);
    receipts[name]={sha256,startedAt:new Date().toISOString()};
    launched[name]=executable;
    fs.writeFileSync(path.join(logs,'candidates.json'),JSON.stringify(launched,null,2));
    const log=fs.openSync(path.join(logs,name+'.log'),'wx');
    const script=path.join(studio,'verify_'+name+'.cjs');
    const child=spawn(process.execPath,[script,...testArguments(name,script,executable)],{
      cwd:path.dirname(studio),env:{...process.env,STUDIO_TEST_EXE:executable,STUDIO_TEST_ARTIFACTS:path.join(logs,name),
        FORCE_COLOR:'0'},windowsHide:true,stdio:['ignore',log,log]});
    fs.closeSync(log);
    const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
    results[name]=code===0?'passed':'failed';
    Object.assign(receipts[name],{outcome:results[name],finishedAt:new Date().toISOString()});
    fs.writeFileSync(path.join(logs,'receipts.json'),JSON.stringify(receipts,null,2)+'\n');
    console.log(name,results[name]);
    fs.writeFileSync(path.join(logs,'results.json'),JSON.stringify(results,null,2)+'\n');
    const ledger=path.join(studio,'.pack','tauri-tools','ui-reports.json');
    if(fs.existsSync(ledger)) {
      const refresh=spawnSync('python',[path.join(__dirname,'status.py'),'--extra',ledger,'--output',
        path.join(path.dirname(ledger),'UI-acceptance.md')],{encoding:'utf8',windowsHide:true});
      if(refresh.status!==0)console.error('Could not refresh UI acceptance summary:',refresh.stderr||refresh.error);
    }
    if(values.sha256) {
      const exact=spawnSync('python',[path.join(__dirname,'status.py'),'--sha256',values.sha256,
        '--output',path.join(logs,'acceptance.md')],{encoding:'utf8',windowsHide:true});
      if(exact.status!==0)console.error('Could not refresh binary acceptance summary:',exact.stderr||exact.error);
    }
    if(code!==0)process.exitCode=1;
  }
}
Promise.all(Array.from({length:Math.min(jobs,pending.length)},worker)).catch(error=>{console.error(error);process.exitCode=1;});
