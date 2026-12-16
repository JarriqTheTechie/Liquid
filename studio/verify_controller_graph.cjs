// Exercise the real engine evaluator and detached campaign editor on a disposable project.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');

async function verify(exe) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(),"studio-motion-"));
  const project = path.join(work,"campaign");
  fs.cpSync(path.join(__dirname,"../engine/example/adventure"),project,{recursive:true});
  const source=path.join(__dirname,"../proj");
  const campaignFile=path.join(project,"campaign.json"),campaign=JSON.parse(fs.readFileSync(campaignFile));
  campaign.presentation={...campaign.presentation,rig:"rigs/banker.json",controller:"controllers/banker.json"};
  fs.writeFileSync(campaignFile,JSON.stringify(campaign));
  const rig=JSON.parse(fs.readFileSync(path.join(source,campaign.presentation.rig)));
  for(const asset of [campaign.presentation.rig,campaign.presentation.controller,...new Set(rig.parts.map(part=>part.texture))]){
    const target=path.join(project,asset);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(source,asset),target);
  }
  const file = path.join(project,"controllers/banker.json");
  const read = () => JSON.parse(fs.readFileSync(file));
  const initial = read();
  const env = {...process.env};
  let app;
  try {
    const args = ["--user-data-dir="+path.join(work,"profile")];
    app = await launchDesktop({executablePath:exe||developmentExecutable(),args,env});
    await app.configure(async ({files, window},project)=>{files.open=async()=>({canceled:false,filePaths:[project]});},project);
    const page = await app.firstWindow(), errors=[];
    const watch = win=>{win.setDefaultTimeout(15000);win.on("pageerror",err=>{errors.push(err.message);console.error(err);});};
    watch(page);
    const button = (win,name)=>win.getByRole("button",{name,exact:true});
    const tab = (win,name)=>win.getByRole("tab",{name,exact:true});
    const field = (win,name)=>win.getByLabel(name,{exact:true});
    const workflow = name=>page.getByRole("navigation",{name:"Studio workspaces"}).getByRole("button",{name,exact:true}).click();
    await button(page,"Open project").click({noWaitAfter:true});
    await field(page,"Adventure world map").waitFor({timeout:90000});
    await workflow("Animation");
    await page.getByRole("group",{name:"Animation clips"}).waitFor();
    await tab(page,"Controller").click();
    const idle=button(page,"State idle");
    const before=await idle.evaluate(n=>n.style.left);
    await idle.focus();await idle.press("Alt+ArrowRight");
    assert.notEqual(await idle.evaluate(n=>n.style.left),before);
    await tab(page,"States & inputs").click();await tab(page,"State graph").click();
    assert.notEqual(await idle.evaluate(n=>n.style.left),before);
    assert.deepEqual(read(),initial);
    await button(page,"New state").click();
    await field(page,"New state name").fill("Recover");await button(page,"Add state").click();
    await field(page,"Bound clip").selectOption("walk");
    await button(page,"Connect states").click();
    await button(page,"State idle").click();await button(page,"State Recover").click();
    assert.equal(await field(page,"From state").inputValue(),"idle");
    assert.equal(await field(page,"To state").inputValue(),"Recover");
    await field(page,"Transition name").fill("enter-recovery");await field(page,"Transition name").press("Enter");
    await button(page,"Raise transition priority").click();
    await button(page,"State Recover").click();await field(page,"State name").fill("recovery");
    await field(page,"State name").press("Enter");
    const opened=app.nextWindow();await button(page,"Pop out Animation").click();
    const editor=await opened;watch(editor);
    await button(editor,"State recovery").waitFor();
    await workflow("Gameplay");
    await tab(editor,"Simulate").click();
    await field(editor,"Preview state").selectOption("idle");
    await field(editor,"Pulse dodge").check();await button(editor,"Step controller").click();
    await editor.locator(".animation-result").filter({hasText:"perform-dodge"}).waitFor();
    assert.equal(await field(editor,"Preview state").inputValue(),"dodge");
    assert.equal(await field(editor,"Pulse dodge").isChecked(),false);
    const popped=app.nextWindow();await button(editor,"Pop out Animation preview").click();
    const preview=await popped;watch(preview);
    await button(preview,"Play simulation").click();
    await editor.waitForFunction(()=>Number(document.querySelector(".simulation-readout small").textContent.split(" ").pop())>2);
    await button(preview,"Pause simulation").click();
    await preview.keyboard.press("Control+s");
    await page.locator(".studio-status-text").filter({hasText:"Campaign saved."}).waitFor();
    assert.equal(read().states.recovery,"walk");
    assert.equal(read().transitions.at(-2).id,"enter-recovery");
    assert.equal(read().transitions.at(-2).to,"recovery");
    assert.deepEqual(Object.keys(read()).sort(),Object.keys(initial).sort());
    await button(preview,"Dock back Animation preview").click();
    await tab(editor,"Controller").click();
    await button(editor,"State recovery").click();
    await editor.keyboard.press("Control+z");await button(editor,"State Recover").waitFor();
    await editor.keyboard.press("Control+y");await button(editor,"State recovery").waitFor();
    await button(editor,"Dock back Animation").click();
    await workflow("Animation");await button(page,"State recovery").waitFor();
    await button(page,"Return to map").click();await field(page,"Adventure world map").waitFor();
    assert.deepEqual(errors,[]);
    console.log("Campaign graph edits, priority, shared simulation, native preview controls, detached shortcuts and redocking passed.");
  } finally {
    if(app)await app.close();
    fs.rmSync(work,{recursive:true,force:true,maxRetries:5});
  }
}
const exe=process.argv[2];
verify(!exe||exe==="--dev"?undefined:path.resolve(exe)).catch(err=>{console.error(err);process.exitCode=1;});
