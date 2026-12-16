const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const {createHash,randomUUID} = require('node:crypto');
const { execFile, execFileSync, spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { chromium } = require('playwright-core');
const WebSocket = require('ws');
const execute = promisify(execFile);
const shell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const desktopNames=['Liquid.exe','Liquidation Studio.exe'];

async function until(probe, description, timeout = 30000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) { last = error; }
    await delay(120);
  }
  throw Error(description + (last ? ' (' + last.message + ')' : ''));
}

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function native(action, pid, args = []) {
  const {stdout} = await execute(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(__dirname, 'native_window.ps1'), '-Action', action, '-StudioProcessId', String(pid), ...args],
    { windowsHide: true, timeout: 40000 });
  return stdout.trim() ? JSON.parse(stdout) : undefined;
}

async function processAt(executable, parentId, marker) {
  const statement = parentId
    ? 'Get-CimInstance Win32_Process -Filter ("ParentProcessId=" + $env:STUDIO_PARENT_PID) | Where-Object ExecutablePath -eq $env:STUDIO_PROBE_FILE'
    : 'Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($env:STUDIO_PROBE_FILE)) -ErrorAction SilentlyContinue | Where-Object Path -eq $env:STUDIO_PROBE_FILE';
  const property = parentId ? 'ProcessId' : 'Id';
  const matchingMarker=marker?' | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:STUDIO_LAUNCH_MARKER) }':'';
  const { stdout } = await execute(shell, ['-NoProfile', '-NonInteractive', '-Command',
    '$ids = @(' + statement + matchingMarker + ' | Select-Object -ExpandProperty ' + property + '); ConvertTo-Json -Compress -InputObject $ids'],
  {windowsHide:true, env:{...process.env, STUDIO_PROBE_FILE:executable,
    STUDIO_PARENT_PID:String(parentId ?? ''),STUDIO_LAUNCH_MARKER:marker||''}});
  return JSON.parse(stdout);
}

// Named pipes are exclusive across Windows processes and are released by the OS
// if the test process crashes. The slot file identifies its own orphaned launch.
async function guiLease() {
  const locks=path.resolve(__dirname,'../.pack/gui-capacity');
  fs.mkdirSync(locks,{recursive:true});
  const scope=createHash('sha256').update(locks.toLowerCase()).digest('hex').slice(0,16);
  const capacity=Number(process.env.STUDIO_TEST_JOBS || 3);
  if(!Number.isInteger(capacity) || capacity<1 || capacity>3) throw Error('STUDIO_TEST_JOBS must be 1, 2 or 3.');
  for (;;) {
    for (let index=0;index<capacity;index++) {
      const pipe=net.createServer(socket=>socket.end());
      const name='\\\\.\\pipe\\liquidation-tests-'+scope+'-'+index;
      const acquired=await new Promise((resolve,reject)=>{
        pipe.once('error',error=>error.code==='EADDRINUSE'?resolve(false):reject(error));
        pipe.listen(name,()=>resolve(true));
      });
      if (!acquired)continue;
      pipe.unref();
      const record=path.join(locks,index+'.json');
      const update=state=>fs.writeFileSync(record,JSON.stringify(state));
      async function release(forget=true) {
        if(forget) fs.rmSync(record,{force:true});
        await new Promise(resolve=>pipe.close(resolve));
      }
      try {
        if (fs.existsSync(record)) {
          const prev=JSON.parse(fs.readFileSync(record,'utf8'));
          if (prev.parent && (prev.pid || prev.marker) && desktopNames.includes(path.basename(prev.exe))) {
            for (const id of await processAt(prev.exe,prev.parent,prev.marker)) {
              if (!prev.pid || id===prev.pid) {try { process.kill(id); } catch {}}
            }
          }
        }
        update({owner:process.pid});
        return {update,release};
      } catch(error) {await release();throw error;}
    }
    await delay(650+Math.floor(Math.random()*200));
  }
}

// WebView2 replaces the initial blank target when it attaches a native pop-out. The
// replacement is visible to the browser debugger even when Playwright loses its page.
async function detached(endpoint,title) {
  const target=await until(async()=>{
    const targets=await (await fetch(endpoint+'/json/list')).json();
    return targets.find(t=>t.type==='page'&&t.title===title);
  },'Missing native window '+title);
  const socket=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
  const pending=new Map();
  let serial=0;
  socket.on('message',bytes=>{
    const packet=JSON.parse(bytes);
    const request=pending.get(packet.id);
    if(!request)return;
    pending.delete(packet.id);
    clearTimeout(request.timer);
    if(packet.error)request.reject(Error(packet.error.message));else request.resolve(packet.result);
  });
  function send(method,params){
    return new Promise((resolve,reject)=>{
      const id=++serial;
      const timer=setTimeout(()=>{pending.delete(id);reject(Error('Native window timed out on '+method));},5000);
      pending.set(id,{resolve,reject,timer});
      socket.send(JSON.stringify({id,method,params}));
    });
  }
  async function evaluate(expression) {
    const packet=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(packet.exceptionDetails)throw Error(packet.exceptionDetails.exception?.description??packet.exceptionDetails.text);
    return packet.result.value;
  }
  async function key(value,ctrl=false){
    const code=value==='Enter'?'Enter':'Key'+value.toUpperCase();
    const virtual=value==='Enter'?13:value.toUpperCase().charCodeAt(0);
    for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{
      type,key:value,code,windowsVirtualKeyCode:virtual,modifiers:ctrl?2:0});
  }
  return {evaluate,key,insert:text=>send('Input.insertText',{text}),disconnect:()=>socket.close()};
}

async function launch(folder, profile, legacyProfile, overrides = {}) {
  const executable=desktopNames.map(name=>path.join(folder,name)).find(file=>fs.existsSync(file));
  assert(executable,'Missing Liquid executable in '+folder);
  let endpoint;
  const env = {...process.env, ...overrides, LIQUIDATION_STUDIO_PROFILE:profile, WEBVIEW2_USER_DATA_FOLDER:path.join(profile, 'webview'),
    STUDIO_CODEX:overrides.STUDIO_CODEX ?? path.join(profile, 'offline.exe')};
  if (process.argv.includes('--real') && !overrides.STUDIO_CODEX) delete env.STUDIO_CODEX;
  env.LIQUIDATION_STUDIO_LEGACY_PROFILE = legacyProfile || path.join(profile,'unused-legacy-profile');
  env.LIQUID_PROFILE=profile;
  env.LIQUID_LEGACY_PROFILE=env.LIQUIDATION_STUDIO_LEGACY_PROFILE;
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'Path';
  env[pathKey] = [process.env.SystemRoot, path.join(process.env.SystemRoot,'System32')].join(';');
  for (const key of ['PYTHONPATH','PYTHONHOME','VIRTUAL_ENV','CARGO_HOME','RUSTUP_HOME','NODE_PATH']) delete env[key];
  const command = path.join(process.env.SystemRoot,'System32','cmd.exe');
  const lease=await guiLease();
  // Launch.cmd exits immediately. Its PID may be reused while the launched
  // window is still open. Match the unique argument on the actual executable.
  const marker='--studio-verification-id='+randomUUID();
  let launcher,pid,browser,page,closing,discoveryComplete=false;
  const isRunning = () => {if(!pid)return false;try {process.kill(pid,0);return true;}catch{return false;}};
  function emergencyClose() {
    if(!isRunning())return;
    const verify='$hostProcess=Get-CimInstance Win32_Process -Filter ("ProcessId="+$env:STUDIO_TEST_HOST_PID); '+
      'if($hostProcess -and $hostProcess.ExecutablePath -eq $env:STUDIO_PROBE_FILE -and '+
      '$hostProcess.CommandLine -and $hostProcess.CommandLine.Contains($env:STUDIO_LAUNCH_MARKER)) '+
      '{ Invoke-CimMethod -InputObject $hostProcess -MethodName Terminate | Out-Null }';
    try { execFileSync(shell,['-NoProfile','-NonInteractive','-Command',verify],{windowsHide:true,
      timeout:8000,stdio:'ignore',env:{...process.env,STUDIO_TEST_HOST_PID:String(pid),
        STUDIO_PROBE_FILE:executable,STUDIO_LAUNCH_MARKER:marker}}); } catch {}
  }
  process.once('exit',emergencyClose);
  async function cleanup() {
    const artifacts=overrides.STUDIO_TEST_ARTIFACTS;
    if (artifacts && page && !page.isClosed()) {
      const coverage=await page.evaluate(()=>window.__studioVerificationCoverage).catch(()=>null);
      if(coverage){
        fs.mkdirSync(artifacts,{recursive:true});
        fs.writeFileSync(path.join(artifacts,'bridge-'+pid+'.json'),JSON.stringify(coverage,null,2));
      }
    }
    if(launcher?.pid && (!pid || isRunning())) {
      const own=await processAt(executable,launcher.pid,marker);
      pid=pid?(own.includes(pid)?pid:undefined):own[0];
      discoveryComplete=true;
    }
    if (isRunning()) {
      try {
        try { await native('close',pid); }
        catch(error) {if(isRunning())throw error;}
        await until(() => !isRunning(), 'Studio did not shut down', 10000);
      }
      finally {emergencyClose();}
    }
    if (browser) await browser.close().catch(() => {});
    const data=env.WEBVIEW2_USER_DATA_FOLDER;
    if (fs.existsSync(data)) {
      // WebView2 flushes its profile after the host exits. A successful directory
      // rename confirms Windows released it before the test reopens or removes it.
      const released=data+'.closed-'+pid;
      await until(async()=>{await fs.promises.rename(data,released);return true;},'WebView2 still holds the test profile',30000);
      await fs.promises.rename(released,data);
    }
  }
  function close() {
    if(!closing) closing=cleanup().finally(async()=>{
      emergencyClose();
      process.off('exit',emergencyClose);
      await lease.release(!launcher || discoveryComplete || Boolean(pid));
    });
    return closing;
  }
  try {
    const port=await availablePort();
    endpoint='http://127.0.0.1:'+port;
    env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1';
    launcher=spawn(command,['/d','/c','Launch.cmd',marker],{cwd:folder,env,windowsHide:true,stdio:'ignore'});
    lease.update({owner:process.pid,parent:launcher.pid,exe:executable,marker});
    await new Promise((resolve,reject)=>{
      launcher.once('error',reject);
      launcher.once('exit',code=>code===0?resolve():reject(Error('Launch.cmd exited with '+code)));
    });
    pid=await until(async()=>(await processAt(executable,launcher.pid,marker))[0],'Launch.cmd did not start Studio');
    lease.update({owner:process.pid,parent:launcher.pid,pid,exe:executable,marker});
    await until(async () => (await fetch(endpoint + '/json/version')).ok, 'The local WebView2 test endpoint did not start');
    browser = await chromium.connectOverCDP(endpoint);
    const context = browser.contexts()[0];
    page = await until(() => context.pages().find(p => /^https?:\/\/tauri\.localhost/.test(p.url())), 'The Tauri editor did not load');
    page.setDefaultTimeout(15000);
    if(overrides.STUDIO_TEST_ARTIFACTS) {
      fs.mkdirSync(overrides.STUDIO_TEST_ARTIFACTS,{recursive:true});
      function captureErrors(view) {
        view.on('pageerror',error=>{
          const message='WebView2 '+view.url()+'\n'+String(error.stack||error)+'\n';
          fs.appendFileSync(path.join(overrides.STUDIO_TEST_ARTIFACTS,'renderer-errors.log'),message);
          console.error(message);
        });
      }
      captureErrors(page);
      context.on('page',captureErrors);
    }
    await page.waitForFunction(() => window.studio?.nativeHost === 'tauri');
    if(overrides.STUDIO_TEST_ARTIFACTS) await page.evaluate(()=>{
      const counts={command:{},event:{}};
      window.__studioVerificationCoverage=counts;
      const increment=(kind,name)=>{counts[kind][name]=(counts[kind][name]||0)+1;};
      const invoke=window.studio.invoke;
      window.studio.invoke=(name,...args)=>{increment('command',name);return invoke(name,...args);};
      const events={onStatus:'studio-status',onAppearance:'studio-appearance',onProjectArtworkChanged:'studio-project-artwork-changed',
        onDockEvent:'studio-dock-event',onArtProgress:'studio-art-progress',onProposalProgress:'studio-proposal-progress'};
      for(const [subscribe,name] of Object.entries(events))window.studio[subscribe](()=>increment('event',name));
    });
    return {page,context,pid,endpoint,close,detached:title=>detached(endpoint,title),
      resize:(width,height)=>native('resize',pid,['-Width',String(width),'-Height',String(height)]),
      select:(title,selection)=>native('dialog',pid,['-DialogTitle',title,'-Selection',selection])};
  } catch (error) {
    try {await close();} catch(cleanupError){throw new AggregateError([error,cleanupError],error.message+'; '+cleanupError.message);}
    throw error;
  }
}

module.exports = {launch, until, processAt, native, shell};
