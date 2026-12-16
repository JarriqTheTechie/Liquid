// Test fixtures drive the same Windows file pickers the user sees. The attached
// debugger controls only WebView2 rendering and observes the production bridge.
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const {chromium} = require('playwright-core');
const {spawn} = require('node:child_process');
const {launch, native, shell, until} = require('./tauri.cjs');
const standard = path.resolve(__dirname,'../../dist/Liquid-Windows-x64/Liquid.exe');

function developmentExecutable() {
  if (process.env.STUDIO_TEST_EXE) return path.resolve(process.env.STUDIO_TEST_EXE);
  throw Error('Set STUDIO_TEST_EXE to the staged Liquid.exe when testing a development build.');
}

async function launchDesktop({executablePath = standard, args = [], env = {}}) {
  const profile = args.find(arg=>arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length);
  if (!profile || !path.isAbsolute(profile)) throw Error('Desktop tests require an isolated absolute profile directory.');
  const folder = path.dirname(path.resolve(process.env.STUDIO_TEST_EXE || executablePath));
  fs.mkdirSync(profile,{recursive:true});
  const app = await launch(folder,profile,undefined,env);
  const files = {};
  const popouts = new Map();
  const connections = [];
  const listeners = [];
  let failure;
  const watcher = spawn(shell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
    path.join(__dirname,'native_window.ps1'),'-Action','watch','-StudioProcessId',String(app.pid)],
    {windowsHide:true,stdio:['ignore','pipe','pipe']});
  let diagnostics = '';
  watcher.stderr.on('data',bytes=>{diagnostics += bytes;});
  const requests = readline.createInterface({input:watcher.stdout,crlfDelay:Infinity});
  async function choose(line) {
    const {title,button} = JSON.parse(line);
    // Windows can show IFileSaveDialog's title before its localized accept
    // button is populated. Liquid names all its save-file pickers "Export …".
    const choose = /^Export\b/i.test(title) || /save/i.test(button) ? files.save : files.open;
    if (!choose) throw Error('Unexpected native dialog "'+title+'" with button "'+button+'"');
    const answer = await choose(null,{title});
    if (answer.canceled) {
      await native('cancel',app.pid,['-DialogTitle',title]);
      return;
    }
    const paths = answer.filePaths || [answer.filePath];
    if (!paths.length || paths.some(file=>!file || !path.isAbsolute(file))) {
      throw Error('An absolute fixture path is required for '+title);
    }
    const absolute=paths.map(file=>path.normalize(file));
    const selection = absolute.length===1 ? absolute[0] : absolute.map(file=>'"'+file+'"').join(' ');
    await app.select(title,selection);
  }
  requests.on('line',line=>{
    choose(line).catch(error=>{failure=error;console.error(error.message);});
  });
  const window = {
    resize: app.resize,
    async resizeContent(width,height) {
      await native('resizeClient',app.pid,['-Width',String(width),'-Height',String(height)]);
      await until(()=>app.page.evaluate(([w,h])=>Math.abs(innerWidth-w)<3 && Math.abs(innerHeight-h)<3,[width,height]),
        'The native client area did not reach '+width+' × '+height,5000);
    },
    size:()=>app.page.evaluate(()=>[innerWidth,innerHeight])
  };
  async function nextWindow() {
    const target=await until(async()=>{
      const rows=await (await fetch(app.endpoint+'/json/list')).json();
      return rows.find(row=>row.type==='page' && /\/dock\.html#/.test(row.url) &&
        row.title && !popouts.has(row.id));
    },'The requested native dock window did not open');
    // The transient about:blank disappears. A fresh connection enumerates the committed target.
    const browser=await chromium.connectOverCDP(app.endpoint);
    connections.push(browser);
    const page=await until(()=>browser.contexts()[0].pages().find(p=>p.url()===target.url),'WebView2 did not attach its dock');
    popouts.set(target.id,page);
    page.once('close',()=>popouts.delete(target.id));
    for(const listener of listeners)listener(page);
    return page;
  }
  const forWindow=async(action,page,args=[])=>native(action,app.pid,page===app.page?args:['-WindowTitle',await page.title(),...args]);
  return {...app, files, window, firstWindow:()=>app.page, windows:()=>[app.page,...popouts.values()].filter(p=>!p.isClosed()),
    nextWindow,onWindow:listener=>listeners.push(listener),
    state:page=>forWindow('state',page),screens:()=>native('screens',app.pid),
    closeWindow:page=>forWindow('close',page),
    topmost:(page,value)=>forWindow('topmost',page,['-Selection',value?'on':'off']),
    setBounds:(page,rect)=>forWindow('bounds',page,['-Left',String(rect.x),'-Top',String(rect.y),
      '-Width',String(rect.width),'-Height',String(rect.height)]),
    async configure(callback, value) { return callback({files,window},value); },
    async close() {
      requests.close();
      watcher.kill();
      const artifacts=env.STUDIO_TEST_ARTIFACTS;
      if (artifacts && !app.page.isClosed()) {
        fs.mkdirSync(artifacts,{recursive:true});
        await app.page.screenshot({path:path.join(artifacts,'last-screen.png'),timeout:3000}).catch(()=>{});
        const ui=await app.page.locator('body').innerText({timeout:2000}).catch(()=>'');
        fs.writeFileSync(path.join(artifacts,'last-screen.txt'),ui);
      }
      await app.close();
      await Promise.all(connections.map(browser=>browser.close().catch(()=>{})));
      if (failure) throw failure;
      if (diagnostics.trim()) throw Error(diagnostics.trim());
    }
  };
}
module.exports = {launchDesktop, developmentExecutable};
