const { app, BrowserWindow, dialog, ipcMain, protocol, nativeImage, nativeTheme, Menu, screen, shell } = require('electron');
const fs = require('node:fs');
const {installDockWindows} = require('./dock-windows.cjs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { Project, create, listImages, listSounds } = require('./project.cjs');
const { watchProjectArtwork } = require('./artwork-watch.cjs');
const { readArtQueue, saveArtQueue } = require('./art-queue.cjs');
const { projectPreviews, serveProjectCover } = require('./project-covers.cjs');
const { AdventureProject, draftAdventure } = require('./adventure.cjs');
const { Authoring } = require('./authoring.cjs');
const { inspectRoomDeletion, deleteRoom } = require('./room-deletion.cjs');
const { RuleDebugger } = require('./rule-debug.cjs');
const {controllerPath,validateEdits,draftController} = require('./controllers.cjs');
const {controllerManager} = require('./controller-settings.cjs');
const { inside, read, json, artwork } = require('./files.cjs');
const { isVector, inspectVectors } = require('./vector.cjs');
const { CodexClient } = require('./codex.cjs');
const { presetDocument } = require('./movement.cjs');
const { hasStory, storyEdits, storyFiles, presetData, draftStoryText, storyRevision, importStorySound } = require('./story.cjs');
const { fontPreviewURLs, importUiMusicFile, listUiFonts, readUiFontMeta, slugFontId, uiEdits } = require('./ui.cjs');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'studio-asset',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);
const root = path.resolve(__dirname, '../..');
const packed = app.isPackaged;
const resources = packed ? process.resourcesPath : path.join(root, 'studio');
const templates = packed ? path.join(resources, 'templates') : path.join(root, 'engine', 'example');
const python = packed
  ? path.join(resources, 'runtime', 'python.exe')
  : path.join(root, '.venv', 'Scripts', 'python.exe');
const service = path.join(resources, 'service.py');
const codex = new CodexClient();
const exportedGames = new Map();
const controllerSettings = controllerManager(() => path.join(app.getPath('userData'), 'controllers.json'),
  python, resources, environment);
let catalog;
let starterUiFontsCache;
async function starterUiFonts() {
  if (!starterUiFontsCache) {
    starterUiFontsCache = run([service, 'starter-fonts', resources], resources)
      .then((output) => JSON.parse(output))
      .catch((error) => {
        starterUiFontsCache = undefined;
        throw error;
      });
  }
  return starterUiFontsCache;
}
function fontBakeResult(p, font) {
  const uiFonts = listUiFonts(p.root);
  const artworkSnap = p.artworkSnapshot();
  const fontURLs = fontPreviewURLs(p.root, (f, v) => p.url(f, v));
  return {
    font,
    uiFonts,
    assetURLs: { ...artworkSnap.assetURLs, ...fontURLs },
  };
}
function starterPath(def, fighterRules) {
  const variant = def.fighterRules?.find(item => item.id === fighterRules);
  if (fighterRules !== undefined && !variant) throw new Error('Choose Platform or Grounded for a fighter project.');
  if (variant?.template) return path.join(templates, variant.template);
  return path.join(templates, packed ? def.id : def.template);
}
async function starters(includeEmpty = false) {
  if (!catalog)
    catalog = run([service, 'starters', resources, '--include-empty'], resources)
      .then((output) =>
        JSON.parse(output).map((def) => {
          const assets = listImages(starterPath(def)).sort();
          const assetURLs = Object.fromEntries(
            assets.map((file) => [
              file,
              'studio-asset://starter-' + def.id + '/' + file.split('/').map(encodeURIComponent).join('/'),
            ]),
          );
          const coverURL = def.tutorial ? assetURLs['art/cover.png'] ?? assetURLs['art/backdrop.png'] : undefined;
          return { ...def, assets, assetURLs, coverURL };
        }),
      )
      .catch((error) => {
        catalog = undefined;
        throw error;
      });
  const definitions = await catalog;
  return includeEmpty ? definitions : definitions.filter(item => item.id !== 'empty-2d');
}
async function definition(id) {
  const def = (await starters(true)).find((item) => item.id === id);
  if (!def) throw new Error('Unknown project starter.');
  return def;
}
async function templateFor(id) {
  return starterPath(await definition(id));
}
async function projectAt(folder) {
  require('./edits.cjs').recover(folder);
  const config = read(path.join(folder, 'game.json'));
  if (config.starter === 'adventure')
    return new AdventureProject(folder,path.join(app.getPath('userData'),'style-library'),codex,undefined,await definition('adventure'));
  const def = await definition(config.starter ?? 'bellhop');
  const tutorial = config.tutorialStarter && (await starters()).find(item => item.id === config.tutorialStarter &&
    item.tutorial && item.runtimeStarter === def.id);
  return new Project(
    folder,
    path.join(app.getPath('userData'), 'style-library'),
    codex,
    starterPath(tutorial || def, config.fighterRules),
    def.id === 'empty-2d' ? {...def, movementFamily: config.movementFamily ?? def.movementFamily} : def,
  );
}
const ruleDebugger = new RuleDebugger();
const ruleService = async (command, root, payload) =>
  JSON.parse(await run([service, command, root], root, payload));
const authoring = new Authoring({
  client: codex,
  template: templateFor,
  projectAt,
  validate: (root) => validate({ root }),
  ruleService,
});
let win,
  project,
  artworkWatch,
  playing,
  generation,
  exporting = false;
async function generate(kind, task) {
  if (generation) throw new Error('Another generation is running.');
  const job = { kind, cancelled: false };
  generation = job;
  try {
    return await task(job);
  } finally {
    if (generation === job) generation = undefined;
  }
}
let artProgress = null,
  artSequence = 0;
function publishArt(packet) {
  artProgress = { ...packet, serial: ++artSequence };
  if (win && !win.isDestroyed()) win.webContents.send('studio-art-progress', artProgress);
}
function generateAsset(p, payload) {
  return generate('art', async (job) => {
    const start = Date.now();
    const update = (info, status = 'running') => {
      if (generation !== job) return;
      publishArt({
        ...info,
        projectPath: p.root,
        target: payload.target,
        startedAt: start,
        status,
        elapsedMs: Date.now() - start,
      });
    };
    update({ stage: 'preparing', label: 'Preparing asset request' });
    try {
      const result = await p.art.generate(payload, nativeImage, (info) => update(info));
      update({ stage: 'ready', label: 'Draft ready', percent: 100 }, 'ready');
      return result;
    } catch (e) {
      update(
        { stage: 'ended', label: job.cancelled ? 'Generation cancelled' : e.message },
        job.cancelled ? 'cancelled' : 'failed',
      );
      throw e;
    }
  });
}
function cancelGeneration(kind, requestId) {
  if (generation?.kind === kind && (!requestId || requestId === generation.requestId)) {
    generation.cancelled = true;
    codex.cancel();
  }
  return true;
}
function recentFile() {
  return path.join(app.getPath('userData'), 'projects.json');
}
const themeSources = ['system', 'light', 'dark'];
function appearanceFile() {
  return path.join(app.getPath('userData'), 'appearance.json');
}
function windowBackground() {
  return nativeTheme.shouldUseDarkColors ? '#1b1d20' : '#e5e2d9';
}
function appearance() {
  return { mode: nativeTheme.themeSource, resolved: nativeTheme.shouldUseDarkColors ? 'dark' : 'light' };
}
function status(message) {
  if (win && !win.isDestroyed()) win.webContents.send('studio-status', message);
}
function recent() {
  return read(recentFile(), []).filter((p) => fs.existsSync(path.join(p.path, 'game.json')));
}
function showcases() {
  const release = packed ? path.dirname(path.dirname(process.execPath)) : path.join(root, 'dist');
  const profiles = {'hand-painted':'Hand Painted','pixel-art':'Pixel Art', vector:'Vector'};
  return ['Liquid','Lumenwake-Orbital-Deco', 'Lumenwake', 'Bellhop'].flatMap(name => {
    const projectName = name + '-Studio-Project';
    // An upgrade can keep the two editable projects from the painted release in place.
    const previous = path.join(release, 'Painted-2D', projectName);
    const canonical = path.join(release, projectName);
    const folder = name === 'Liquid' && !packed ? path.join(root,'proj') :
      name !== 'Lumenwake-Orbital-Deco' && fs.existsSync(path.join(previous,'game.json'))
      ? previous : name === 'Liquid' && !fs.existsSync(path.join(canonical,'game.json'))
      ? path.join(release,'Liquidation-Pending-Studio-Project') : canonical;
    const file = path.join(folder, 'game.json');
    if (!fs.existsSync(file)) return [];
    try {
      const config = read(file);
      return [{path: folder, name: config.title || name, profile: profiles[config.artProfile] || 'Pixel Art', example: name.toLowerCase()}];
    } catch { return []; }
  });
}
function stop() {
  if (playing && !playing.killed) playing.kill();
}
async function open(folder) {
  require('./scene-catalog.cjs').refresh(folder);
  const next = await projectAt(folder);
  const contents = next.snapshot();
  stop();
  ruleDebugger.reset();
  artworkWatch?.close();
  project = next;
  artworkWatch = watchProjectArtwork(next.root, () => {
    if (project === next && win && !win.isDestroyed())
      win.webContents.send('studio-project-artwork-changed', {projectPath:next.root});
  });
  json(
    recentFile(),
    [{ path: folder, name: contents.name }, ...recent().filter((p) => p.path !== folder)].slice(0, 15),
  );
  return contents;
}
function environment() {
  return {
    ...process.env,
    ...(!packed ? { PYTHONPATH: root } : {}),
    PYTHONIOENCODING: 'utf-8',
    PYTHONDONTWRITEBYTECODE: '1',
  };
}
function run(args, cwd, payload) {
  return new Promise((resolve, reject) => {
    const proc = spawn(python, ['-B', ...args], {
      cwd,
      env: environment(),
      windowsHide: true,
      stdio: [payload === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    let output = '',
      err = '';
    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', (b) => {
      output += b;
      if (output.length > 32 * 1024 * 1024) {
        proc.kill();
        reject(Error('Engine response exceeded 32 MiB. Run a smaller scenario group.'));
      }
    });
    if (payload !== undefined) {
      proc.stdin.on('error', () => {});
      proc.stdin.end(JSON.stringify(payload));
    }
    proc.stderr.on('data', (b) => (err = (err + b).slice(-32000)));
    proc.once('error', reject);
    proc.once('close', (code) =>
      code === 0
        ? resolve(output.trim())
        : reject(new Error(err.trim() || output || 'Engine exited with ' + code)),
    );
  });
}
async function validate(p) {
  return JSON.parse(await run([service, 'validate', p.root], p.root));
}
async function play(p, id, { debug = false, breakpoints = [], storyPreset, battle, fighterMatch, fighterMode, fighterTraining,contactActor } = {}) {
  if (p instanceof AdventureProject) id = undefined;
  if (battle !== undefined && (typeof battle !== 'string' || id || storyPreset || p.definition?.matches ||
      !Object.hasOwn(storyFiles(p).story?.combat?.encounters ?? {}, battle))) {
    throw new Error('Choose a combat encounter from this side-view project.');
  }
  if (p.definition?.matches) id = undefined;
  if (fighterMatch !== undefined && (!p.definition?.matches || typeof fighterMatch !== 'string' || storyPreset || battle ||
      !Object.hasOwn(storyFiles(p).story?.combat?.matches ?? {}, fighterMatch))) {
    throw new Error('Choose a match from this platform fighter.');
  }
  if (fighterMode !== undefined && (!p.definition?.matches || !['solo', 'local', 'training'].includes(fighterMode))) {
    throw new Error('Choose Solo, Local or Training for this platform fighter.');
  }
  if (fighterTraining !== undefined) {
    const combat = p.definition?.matches && storyFiles(p).story?.combat;
    const { fighter, move, encounter } = fighterTraining ?? {};
    const stage = typeof encounter === 'string' && Object.hasOwn(combat?.encounters ?? {}, encounter)
      ? combat.encounters[encounter] : null;
    if (fighterMode !== 'training' || storyPreset || battle || !stage ||
        typeof fighter !== 'string' || (stage.player !== fighter && stage.rival !== fighter) ||
        typeof move !== 'string' || !Object.hasOwn(combat.fighters?.[fighter]?.moves ?? {}, move) ||
        (fighterMatch && combat.matches[fighterMatch].encounter !== encounter)) {
      throw new Error('Choose a move and an encounter for this fighter before starting training.');
    }
  }
  const preparedPreset = storyPreset ? presetData(p, storyPreset) : undefined;
  if (preparedPreset) id = preparedPreset.room;
  if (id) p.level(id);
  await validate(p);
  if (project !== p) throw new Error('The selected project changed before the playtest started.');
  stop();
  const args = [
    '-B',
    '-c',
    "import os,runpy,sys; sys.path.insert(0,os.getcwd()); sys.argv[0]='main.py'; runpy.run_path('main.py',run_name='__main__')",
    ...(id ? ['--level', id] : []),
    ...(battle ? ['--battle', battle] : []),
    ...(fighterMatch ? ['--match', fighterMatch] : []),
    ...(fighterMode ? ['--mode', fighterMode] : []),
    ...(fighterTraining ? ['--train-encounter', fighterTraining.encounter,
      '--train-fighter', fighterTraining.fighter, '--train-move', fighterTraining.move] : []),
  ];
  const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-rule-play-'));
  const catalog=require('./scene-catalog.cjs').snapshot(p.root);
  const mixed=catalog.enabled && !battle && !fighterMatch && !fighterTraining && !storyPreset;
  if(mixed) args.splice(0,args.length,'-B','-m','engine.scene_catalog','--scene',id?catalog.active:catalog.catalog.start);
  ruleDebugger.reset();
  const proc = spawn(python, args, {
    cwd: mixed?catalog.root:p.root,
    env: {
      ...environment(),
      STUDIO_RULE_SAVE_DIR: saveDir,
      STUDIO_FOCUS_PLAYTEST: '1',
      STUDIO_PHYSICS_DEBUG_ACTOR: typeof contactActor==='string'?contactActor:'',
      STUDIO_CONTROLLER_SETTINGS: JSON.stringify(controllerSettings.settings()),
      STUDIO_RULE_DEBUG: debug ? '1' : '0',
      STUDIO_RULE_BREAKPOINTS: JSON.stringify(breakpoints),
      STUDIO_STORY_PRESET: preparedPreset ? JSON.stringify(preparedPreset) : '',
      PYTHONUNBUFFERED: '1',
    },
    windowsHide: true,
    stdio: [debug ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
  playing = proc;
  let err = '';
  proc.stderr.on('data', (b) => (err = (err + b).slice(-6000)));
  if (debug) ruleDebugger.attach(proc);
  else proc.stdout.resume();
  proc.on('close', (code) => {
    fs.promises.rm(saveDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    if (playing === proc) {
      playing = null;
      status(code && !proc.killed ? 'Engine exited: ' + (err.trim() || code) : 'Playtest closed.');
    }
  });
  return new Promise((resolve, reject) => {
    proc.once('spawn', () => resolve('Playtest started in a separate game window.'));
    proc.once('error', reject);
  });
}
async function chooseFolder(title) {
  const chosen = await dialog.showOpenDialog(win, {
    title,
    properties: ['openDirectory', 'createDirectory'],
  });
  return chosen.canceled ? null : chosen.filePaths[0];
}
async function invoke(command, payload) {
  if (command === 'getControllerSettings') return controllerSettings.settings();
  if (command === 'setControllerSettings') return controllerSettings.save(payload);
  if (command === 'controllerStatus') return controllerSettings.status();
  if (command === 'getAppearance') return appearance();
  if (command === 'starterUiFonts') return starterUiFonts();
  if (command === 'setAppearance') {
    if (!themeSources.includes(payload.mode)) throw new Error('Choose System, Light, or Dark.');
    json(appearanceFile(), payload.mode);
    nativeTheme.themeSource = payload.mode;
    return appearance();
  }
  if (command === 'home') {
    const catalog = await starters();
    return { ...projectPreviews(recent(), showcases()), project: project?.root, starters: catalog };
  }
  if (command === 'authorModels') {
    try {
      const models = await codex.models();
      const model = models.find((m) => m.isDefault) ?? models[0];
      const saved = project?.art.catalog().defaults;
      return {
        models,
        defaults: {
          model: saved?.model || model?.id || '',
          effort: saved?.effort || model?.defaultEffort || '',
        },
        issue: null,
      };
    } catch (error) {
      return { models: [], defaults: { model: '', effort: '' }, issue: error.message };
    }
  }
  if (command === 'generateProposal') {
    const proposal = await generate('proposal', job => {
      job.requestId = payload.requestId;
      job.onProgress = ({stage, label, attempt, receivedChars, operationCount}) => {
        if (generation !== job || job.cancelled || !job.requestId || !win || win.isDestroyed()) return;
        win.webContents.send('studio-proposal-progress', {requestId: job.requestId, stage, label, attempt, receivedChars, operationCount});
      };
      return authoring.generate(project, payload, job);
    });
    if (payload.kind !== 'idea') return proposal;
    const def = await definition(proposal.config.starter);
    return { ...proposal, definition: def, assets: def.assets, assetURLs: def.assetURLs };
  }
  if (command === 'cancelProposal') return cancelGeneration('proposal', payload.requestId);
  if (command === 'createIdea') {
    const parent = await chooseFolder('Choose a parent folder for your project');
    return parent ? open(await authoring.create(payload.id, parent, payload.name)) : null;
  }
  if (command === 'newProject') {
    const def = await definition(payload.mode === 'empty' ? 'empty-2d' : payload.preset ?? 'bellhop');
    const template = starterPath(def, payload.fighterRules);
    const defaults = def.fighterRules?.find(item => item.id === payload.fighterRules) ?? def;
    const parent = await chooseFolder('Choose a parent folder for your project');
    if (!parent) return null;
    return open(create(template, parent, payload.name || defaults.defaultName,
      payload.artProfile ?? defaults.defaultProfile, payload.mode, def.tutorial ? def.id : undefined, payload.movementFamily));
  }
  if (command === 'openProject') {
    const requested = payload.path;
    const known=project&&require('./scene-catalog.cjs').snapshot(project.root);
    const catalogMember=known?.enabled && known.catalog.scenes.some(row=>path.resolve(known.root,row.project)===requested);
    const folder =
      requested && (catalogMember || [...recent(), ...showcases()].some((r) => r.path === requested))
        ? requested
        : await chooseFolder('Open 2D project');
    return folder ? open(folder) : null;
  }
  const p = project;
  if (!p) throw new Error('Open a project first.');
  switch (command) {
    case 'projectArtwork':
      if (payload.projectPath !== p.root) throw Error('The active project changed.');
      return p.artworkSnapshot();
    case 'sceneCatalog': {
      if(payload.projectPath!==p.root) throw Error('Reopen the catalog for the current project.');
      const template=payload.method==='add'?starterPath(await definition(payload.starter)):undefined;
      return require('./scene-catalog.cjs').change(p.root,payload,template);
    }
    case 'saveSceneAsset':
      if(p instanceof AdventureProject) throw Error('Choose a room project.');
      {const result=await p.saveSceneAsset(payload,ruleService);require('./scene-catalog.cjs').refresh(p.root);return result;}
    case 'draftShader':
      if(payload.projectPath!==p.root || typeof payload.prompt!=='string'||!payload.prompt.trim()) throw Error('Describe the effect in the active shader editor.');
      return generate('proposal',async()=>{
        const {data}=await codex.propose({prompt:
          'Revise this native HLSL 2D fragment body. Return a float4. Available inputs: color, local uv, time, params.xyzw, texel_size, source_bounds, sample_at(uv), sample_a(uv), sample_b(uv). Preserve transparent edges and referenced project includes. Use only the supplied uniforms. Put new declarations inside the function. '+
          JSON.stringify({request:payload.prompt,source:payload.source,uniforms:payload.uniforms}),
          schema:{type:'object',properties:{source:{type:'string'},summary:{type:'string'}},required:['source','summary'],additionalProperties:false}});
        if(project!==p)throw Error('The project changed during shader drafting.');
        let diagnostics='';
        try {await ruleService('material-compile',p.root,{source:data.source,sourceFile:payload.sourceFile,uniforms:payload.uniforms??[]});}
        catch(error){diagnostics=error.message;}
        return {source:data.source,summary:data.summary,diagnostics};
      });
    case 'emitterLibrary':
    case 'saveEmitter':
      if(payload.projectPath!==p.root)throw Error('Reopen Rendering in the current project.');
      return command==='emitterLibrary'?require('./emitter-library.cjs').library(p.root):
        require('./emitter-library.cjs').save(p.root,payload,ruleService);
    case 'materialLibrary':
    case 'materialSourceRead':
    case 'materialIncludeSave':
    case 'materialSave':
    case 'materialUndo':
    case 'materialUnique':
    case 'materialPreview':
    case 'materialCamera':
      return require('./materials.cjs').materialCommand(command, p, payload, ruleService, () => project === p);
    case 'mechanicBindingCatalog':
      return JSON.parse(await run([service, 'mechanic-binding-catalog', p.root, p.config().starter], p.root));
    case 'mechanicPreview':
      if (payload.projectPath !== p.root) throw Error('Open the mechanic in the current project.');
      return JSON.parse(await run([service, 'mechanic-preview', p.root], p.root, payload));
    case 'importStorySound': {
      if (!hasStory(p.definition?.id)) throw Error('Open a side-view story project.');
      const selected = await dialog.showOpenDialog(win,{title:'Import a WAV for the sequence', properties:['openFile'],
        filters:[{name:'WAV audio', extensions:['wav']}]});
      if (selected.canceled) return null;
      if (project!==p) throw Error('The project changed before importing audio.');
      return {file:importStorySound(p,selected.filePaths[0]), sounds:listSounds(p.root)};
    }
    case 'importUiMusic': {
      const selected = await dialog.showOpenDialog(win, {
        title: 'Import a WAV music track',
        properties: ['openFile'],
        filters: [{ name: 'WAV audio', extensions: ['wav'] }],
      });
      if (selected.canceled) return null;
      if (project !== p) throw Error('The project changed before importing audio.');
      return { file: importUiMusicFile(p, selected.filePaths[0]), sounds: listSounds(p.root) };
    }
    case 'readStarterFontSource': {
      if (typeof payload.starterId !== 'string' || !payload.starterId.trim()) {
        throw Error('Choose a starter font to bake.');
      }
      const winFonts = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
      const starterDefs = {
        'clean-sans': { name: 'Clean Sans', candidates: ['segoeui.ttf', 'arial.ttf', 'calibri.ttf'], defaultSize: 28, defaultOutline: 0, defaultShadow: true },
        'editorial-serif': { name: 'Editorial Serif', candidates: ['georgia.ttf', 'times.ttf', 'palatino.ttf'], defaultSize: 32, defaultOutline: 1, defaultShadow: true },
        'carved-display': { name: 'Carved Display', candidates: ['georgiab.ttf', 'palab.ttf', 'cambriab.ttf', 'timesbd.ttf'], defaultSize: 44, defaultOutline: 2, defaultShadow: true },
        'tactile-mono': { name: 'Tactile Mono', candidates: ['consola.ttf', 'lucon.ttf', 'cour.ttf'], defaultSize: 24, defaultOutline: 0, defaultShadow: false },
      };
      const def = starterDefs[payload.starterId];
      if (!def) throw Error('Unknown starter font: ' + payload.starterId);
      const ttfPath = def.candidates.map((f) => path.join(winFonts, f)).find((f) => fs.existsSync(f));
      if (!ttfPath) throw Error('Could not locate a system TrueType font for ' + def.name + '.');
      const existingIds = listUiFonts(p.root).map((item) => item.id);
      const fontId =
        typeof payload.fontId === 'string' && payload.fontId.trim()
          ? payload.fontId.trim()
          : slugFontId(payload.starterId, existingIds);
      return {
        base64: fs.readFileSync(ttfPath).toString('base64'),
        fontId,
        name: (typeof payload.name === 'string' && payload.name.trim()) || def.name,
        source: path.basename(ttfPath),
        sourcePath: ttfPath,
        starterId: payload.starterId,
        size: payload.size ?? def.defaultSize,
        outline: payload.outline ?? def.defaultOutline,
        outlineColor: payload.outlineColor ?? '#141412',
        shadow: payload.shadow ?? def.defaultShadow,
      };
    }
    case 'pickUiFontSource': {
      const selected = await dialog.showOpenDialog(win, {
        title: 'Import a TrueType or OpenType font',
        properties: ['openFile'],
        filters: [{ name: 'Fonts', extensions: ['ttf', 'otf'] }],
      });
      if (selected.canceled || !selected.filePaths[0]) return null;
      if (project !== p) throw Error('The project changed before importing the font.');
      const ttfPath = selected.filePaths[0];
      const stem = path.parse(ttfPath).name;
      const existingIds = listUiFonts(p.root).map((item) => item.id);
      const fontId = slugFontId(stem, existingIds);
      return {
        base64: fs.readFileSync(ttfPath).toString('base64'),
        fontId,
        name: stem.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        source: path.basename(ttfPath),
        sourcePath: ttfPath,
      };
    }
    case 'readExistingFontSource': {
      if (typeof payload.fontId !== 'string' || !payload.fontId.trim()) {
        throw Error('Choose a font to re-bake.');
      }
      const fontId = payload.fontId.trim();
      const meta = readUiFontMeta(p.root, fontId);
      const winFonts = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
      let ttfPath = '';
      if (typeof meta?.sourcePath === 'string' && meta.sourcePath && fs.existsSync(meta.sourcePath)) {
        ttfPath = meta.sourcePath;
      } else if (typeof meta?.source === 'string' && meta.source) {
        const candidate = path.isAbsolute(meta.source) ? meta.source : path.join(winFonts, meta.source);
        if (fs.existsSync(candidate)) ttfPath = candidate;
      }
      if (!ttfPath) {
        throw Error('The original font file could not be found. Re-import the TTF/OTF font to re-bake it.');
      }
      return {
        base64: fs.readFileSync(ttfPath).toString('base64'),
        fontId,
        name: (typeof payload.name === 'string' && payload.name.trim()) || meta?.name || fontId,
        source: path.basename(ttfPath),
        sourcePath: ttfPath,
        starterId: meta?.starterId,
      };
    }
    case 'saveBakedUiFont': {
      const fontId = String(payload.fontId ?? '').trim();
      if (!/^[a-z0-9][a-z0-9_-]{0,59}$/i.test(fontId)) {
        throw Error('Invalid font id.');
      }
      if (typeof payload.pngBase64 !== 'string' || !payload.pngBase64 || !payload.meta) {
        throw Error('Invalid baked font atlas payload.');
      }
      const fontsDir = path.join(p.root, 'fonts');
      fs.mkdirSync(fontsDir, { recursive: true });
      fs.writeFileSync(path.join(fontsDir, fontId + '.png'), Buffer.from(payload.pngBase64, 'base64'));
      fs.writeFileSync(path.join(fontsDir, fontId + '.font.json'), JSON.stringify(payload.meta, null, 2) + '\n', 'utf8');
      const font = {
        id: fontId,
        name: payload.meta.name || fontId,
        file: `fonts/${fontId}.font.json`,
        size: payload.meta.size ?? 32,
        outline: payload.meta.outline ?? 0,
        outlineColor: payload.meta.outlineColor ?? '#141412',
        shadow: Boolean(payload.meta.shadow),
      };
      return fontBakeResult(p, font);
    }
    case 'bakeStarterFont': {
      if (typeof payload.starterId !== 'string' || !payload.starterId.trim()) {
        throw Error('Choose a starter font to bake.');
      }
      const starterList = await starterUiFonts();
      const starter = starterList.find((item) => item.id === payload.starterId);
      const existingIds = listUiFonts(p.root).map((item) => item.id);
      const fontId =
        typeof payload.fontId === 'string' && payload.fontId.trim()
          ? payload.fontId.trim()
          : slugFontId(payload.starterId, existingIds);
      const bakePayload = {
        starterId: payload.starterId,
        fontId,
        name: (typeof payload.name === 'string' && payload.name.trim()) || starter?.name || fontId,
        ...(payload.size !== undefined ? { size: payload.size } : starter ? { size: starter.defaultSize } : {}),
        ...(payload.outline !== undefined ? { outline: payload.outline } : starter ? { outline: starter.defaultOutline } : {}),
        ...(payload.outlineColor !== undefined ? { outlineColor: payload.outlineColor } : { outlineColor: '#000000' }),
        ...(payload.shadow !== undefined ? { shadow: payload.shadow } : starter ? { shadow: starter.defaultShadow } : {}),
      };
      const font = JSON.parse(await run([service, 'bake-font', p.root], p.root, bakePayload));
      if (project !== p) throw Error('The project changed before font baking finished.');
      return fontBakeResult(p, font);
    }
    case 'importUiFont': {
      const selected = await dialog.showOpenDialog(win, {
        title: 'Import a TrueType or OpenType font',
        properties: ['openFile'],
        filters: [{ name: 'Fonts', extensions: ['ttf', 'otf'] }],
      });
      if (selected.canceled) return null;
      if (project !== p) throw Error('The project changed before importing the font.');
      const ttfPath = selected.filePaths[0];
      const stem = path.parse(ttfPath).name;
      const existingIds = listUiFonts(p.root).map((item) => item.id);
      const fontId =
        typeof payload.fontId === 'string' && payload.fontId.trim()
          ? payload.fontId.trim()
          : slugFontId(stem, existingIds);
      const name = (typeof payload.name === 'string' && payload.name.trim()) || stem;
      const bakePayload = {
        ttfPath,
        fontId,
        name,
        ...(payload.size !== undefined ? { size: payload.size } : {}),
        ...(payload.outline !== undefined ? { outline: payload.outline } : {}),
        ...(payload.outlineColor !== undefined ? { outlineColor: payload.outlineColor } : {}),
        ...(payload.shadow !== undefined ? { shadow: payload.shadow } : {}),
      };
      const font = JSON.parse(await run([service, 'bake-font', p.root], p.root, bakePayload));
      if (project !== p) throw Error('The project changed before font baking finished.');
      return fontBakeResult(p, font);
    }
    case 'rebakeUiFont': {
      if (typeof payload.fontId !== 'string' || !payload.fontId.trim()) {
        throw Error('Choose a font to re-bake.');
      }
      const fontId = payload.fontId.trim();
      const meta = readUiFontMeta(p.root, fontId);
      const sourceSpec = {};
      if (typeof meta?.sourcePath === 'string' && meta.sourcePath && fs.existsSync(meta.sourcePath)) {
        sourceSpec.ttfPath = meta.sourcePath;
      } else if (typeof meta?.starterId === 'string' && meta.starterId) {
        sourceSpec.starterId = meta.starterId;
      } else if (typeof meta?.source === 'string' && meta.source.trim()) {
        sourceSpec.ttfPath = meta.source.trim();
      } else {
        const starterList = await starterUiFonts();
        const nameKey = String(payload.name ?? meta?.name ?? '').trim().toLowerCase();
        const matched = starterList.find(
          (item) => item.id === fontId || (nameKey && item.name.toLowerCase() === nameKey),
        );
        if (!matched) {
          throw Error('The original font file could not be found. Re-import the TTF/OTF font to re-bake it.');
        }
        sourceSpec.starterId = matched.id;
      }
      const bakePayload = {
        ...sourceSpec,
        fontId,
        name: (typeof payload.name === 'string' && payload.name.trim()) || meta?.name || fontId,
        size: payload.size ?? meta?.size ?? 32,
        outline: payload.outline ?? meta?.outline ?? 0,
        outlineColor: payload.outlineColor ?? meta?.outlineColor ?? meta?.outline_color ?? '#000000',
        shadow: payload.shadow ?? meta?.shadow ?? false,
      };
      const font = JSON.parse(await run([service, 'bake-font', p.root], p.root, bakePayload));
      if (project !== p) throw Error('The project changed before font baking finished.');
      return fontBakeResult(p, font);
    }
    case 'draftStoryText':
      return generate('proposal', async job => {
        const result = await draftStoryText(p, payload, codex);
        if (job.cancelled || project !== p) throw Error('The story draft is no longer active.');
        return result;
      });
    case 'checkStoryDraft':
      if (payload.revision !== storyRevision(p)) throw Error('The story changed on disk. Reopen the project before applying this draft.');
      return true;
    case 'saveAdventure':
    case 'inspectAdventure':
    case 'adventureScenarios':
    case 'adventureTrace':
    case 'draftAdventure': {
      if (!(p instanceof AdventureProject)) throw Error('Open a top-down adventure project.');
      if (command==='saveAdventure') return p.saveCampaign(payload,ruleService);
      if (command==='inspectAdventure') {
        const result=await ruleService('adventure-inspect',p.root,payload);
        if(payload.motion?.length) await ruleService('adventure-motion-inspect',p.root,{data:payload.data,edits:payload.motion});
        return result;
      }
      if (command==='adventureScenarios') return ruleService('adventure-scenarios',p.root,payload);
      if (command==='adventureTrace') return ruleDebugger.adventureSnapshot(payload);
      return generate('proposal',async job=>{
        const result=await draftAdventure(p,payload,codex,ruleService);
        if (job.cancelled || project!==p) throw Error('The adventure draft is no longer active.');
        return result;
      });
    }
    case 'controllerTrace':
      return ruleDebugger.animationSnapshot(payload);
    case 'previewController':
      return ruleService('animation-preview',p.root,payload);
    case 'draftController':
      return generate('proposal',async job => {
        const draft = await draftController(p,payload,codex,ruleService);
        if (p !== project || job.cancelled) throw Error('The animation draft is no longer active.');
        return draft;
      });
    case 'importController': {
      const d = await dialog.showOpenDialog(win,{title:'Import animation controller',properties:['openFile'],
        filters:[{name:'Animation controller',extensions:['json']}]});
      if (d.canceled) return null;
      const graph = read(d.filePaths[0]);
      await ruleService('animation-validate',p.root,{items:[{name:path.basename(d.filePaths[0]),graph,clips:payload.clips}]});
      return graph;
    }
    case 'exportController': {
      const graph = payload.graph;
      await ruleService('animation-validate',p.root,{items:[{name:'Animation controller',graph,clips:payload.clips}]});
      const d = await dialog.showSaveDialog(win,{title:'Export animation controller',
        defaultPath:path.join(app.getPath('documents'),path.basename(payload.path || 'animation-controller.json')),
        filters:[{name:'Animation controller',extensions:['json']}]});
      if (d.canceled) return null;
      json(d.filePath,graph);
      return d.filePath;
    }
    case 'shareController': {
      const name = payload.path;
      if (!controllerPath(name)) throw Error('Choose a saved controller in controllers/.');
      const graph = read(inside(p.root,name));
      if (JSON.stringify(graph) !== JSON.stringify(payload.graph)) throw Error('Save the controller before sharing it.');
      const d = await dialog.showOpenDialog(win,{title:'Apply this controller to another editable project',
        buttonLabel:'Apply controller here',properties:['openDirectory']});
      if (d.canceled) return null;
      if (p !== project) throw Error('The current project changed before sharing.');
      const target = await projectAt(d.filePaths[0]);
      if (p.root === target.root) throw Error('Choose a different editable project.');
      const before = read(inside(target.root,name),null);
      if (!before) throw Error('The destination must have a matching controller at '+name+'.');
      const change = {controllerChanges:[{name,before,after:graph}]};
      const bindings = await validateEdits(target,change,ruleService,name);
      if (!bindings.has(name)) throw Error('The destination has no actors bound to '+name+'.');
      target.save(change);
      return path.join(target.root,name);
    }
    case 'rulesWorkspace':
    case 'inspectRules': {
      if (payload.projectPath !== undefined && payload.projectPath !== p.root)
        throw Error('The active Rules project changed.');
      const snapshot = p.snapshot(payload.level);
      const rules = payload.rules ?? snapshot.rules,
        scenarios = payload.scenarios ?? snapshot.scenarios;
      const view = await ruleService('rule-inspect', p.root, {
        rules,
        scenarios, story: payload.story ?? snapshot.story,
        documents: payload.documents ?? snapshot.documents, rigs:payload.rigs??snapshot.rigs,
      });
      const { legacyScripts } = require('./movement.cjs');
      const custom = legacyScripts(p.root, p.template, read(path.join(p.root, 'game.json')), {
        rules: true,
      }).custom;
      const notice =
        custom && p.config().rulesAdapter !== 1
          ? 'Custom gameplay scripts: bind engine.rule_play.StarterRulePlay and declare rulesAdapter: 1 in game.json to enable rule playtests and export.'
          : undefined;
      return { ...view, rules, scenarios, revision: snapshot.ruleRevision, compatibilityNotice: notice };
    }
    case 'saveRules':
      return authoring.saveRules(p, payload);
    case 'inspectProjectDraft': {
      const {diffProject}=require('./edits.cjs');
      const {controllerEdits}=require('./controllers.cjs');
      const changes=diffProject(p,payload.config,payload.documents,[],payload.ruleDraft);
      changes.push(...p.rigEdits(payload.rigChanges),...p.tileSetEdits(payload.tileSetChanges),...controllerEdits(p.root,payload.controllerChanges),
        ...storyEdits(p,payload.storyChanges), ...uiEdits(p,payload.uiChanges));
      await validateEdits(p,payload,ruleService);
      // checkedChanges validates a disposable copy, including the manifest that validation regenerates.
      await authoring.checkedChanges(p,changes);
      return {valid:true};
    }
    case 'renameAnimationClip': {
      const {clipRenameEdits} = require('./clip-rename.cjs');
      const edits = clipRenameEdits(p,payload);
      return authoring.commitEdit(p,edits,payload.level,()=>{
        if (p !== project || JSON.stringify(clipRenameEdits(p,payload)) !== JSON.stringify(edits))
          throw Error('Animation references changed. Select the clip and retry.');
      });
    }
    case 'retargetRuleObject': {
      const snapshot = p.snapshot(payload.level);
      const { catalog, actions } = await ruleService('rule-inspect', p.root, {});
      const edit = require('./rule-objects.cjs').refactorObject(snapshot, payload, catalog, actions);
      return authoring.saveRules(p, { ...payload, ...edit }, !!snapshot.config.rules);
    }
    case 'runRuleScenarios':
      return ruleService('rule-scenarios', p.root, payload);
    case 'instantiateRuleTemplate':
      return ruleService('rule-template', p.root, payload);
    case 'importRuleTemplate': {
      const d = await dialog.showOpenDialog(win, {
        title: 'Import rule template',
        filters: [{ name: 'Rule template', extensions: ['json'] }],
        properties: ['openFile'],
      });
      return d.canceled ? null : read(d.filePaths[0]);
    }
    case 'exportRuleTemplate': {
      const d = await dialog.showSaveDialog(win, {
        title: 'Export rule template',
        defaultPath: 'mechanic.rules-template.json',
        filters: [{ name: 'Rule template', extensions: ['json'] }],
      });
      if (d.canceled) return null;
      json(d.filePath, payload.template);
      return d.filePath;
    }
    case 'ruleDebugCommand':
      return ruleDebugger.command(payload);
    case 'ruleDebugState':
      return ruleDebugger.snapshot(payload);
    case 'explainRuleTrace':
      return generate('proposal', async () => {
        const rules = p.snapshot().rules.rules;
        const rule = rules.find((r) => r.id === payload.ruleId);
        const trace = payload.trace;
        if (!trace) throw Error('Choose a recorded event to explain.');
        const { data } = await codex.propose({
          model: payload.model,
          effort: payload.effort,
          prompt:
            'Explain why this gameplay rule matched or failed, using the recorded values. Identify any missing evidence. ' +
            JSON.stringify({ rule, trace, question: payload.prompt }),
          schema: {
            type: 'object',
            properties: { text: { type: 'string' } },
            required: ['text'],
            additionalProperties: false,
          },
        });
        return { text: data.text };
      });
    case 'applyProposal':
      return authoring.apply(p, payload);
    case 'undoProposal':
      return authoring.undo(p, payload);
    case 'importMovementPreset': {
      const d = await dialog.showOpenDialog(win, {
        title: 'Import movement preset',
        properties: ['openFile'],
        filters: [{ name: 'Movement preset', extensions: ['json'] }],
      });
      return d.canceled ? null : presetDocument(read(d.filePaths[0]), p.config());
    }
    case 'exportMovementPreset': {
      const preset = presetDocument(payload.preset, p.config());
      const stem = preset.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/g, '') || 'movement';
      const d = await dialog.showSaveDialog(win, {
        title: 'Export movement preset',
        defaultPath: path.join(app.getPath('documents'), stem + '.json'),
        filters: [{ name: 'Movement preset', extensions: ['json'] }],
      });
      if (d.canceled) return null;
      json(d.filePath, preset);
      return d.filePath;
    }
    case 'readLevel':
      return p.readLevel(payload.level);
    case 'inspectRoomDeletion':
      if (!(p instanceof Project)) throw Error('Open a room-based project.');
      return inspectRoomDeletion(p, payload.room).review ?? null;
    case 'deleteRoom':
      if (!(p instanceof Project)) throw Error('Open a room-based project.');
      if (playing) throw Error('Stop the playtest before deleting the room.');
      return deleteRoom(p, authoring, payload, () => project === p && !playing);
    case 'saveConfig':
      p.save({ config: payload.config });
      return true;
    case 'saveLevel':
      await validateEdits(p,payload,ruleService);
      if (project !== p) throw Error('The project changed before saving.');
      const previousRuleRevision = p.ruleState().ruleRevision;
      p.save(payload);
      return {previousRuleRevision,ruleRevision:p.ruleState().ruleRevision};
    case 'play':
      return play(p, payload.level, payload);
    case 'stopPlay':
      stop();
      return true;
    case 'validate':
      return validate(p);
    case 'openExportFolder': {
      const launcher = exportedGames.get(p.root);
      if (!launcher || !fs.existsSync(launcher)) throw Error('The exported game could not be found.');
      shell.showItemInFolder(launcher);
      return;
    }
    case 'exportProject': {
      if (exporting) throw new Error('A game export is already running.');
      require('./scene-catalog.cjs').refresh(p.root);
      exporting = true;
      try {
        const d = await dialog.showSaveDialog(win, {
          title: 'Export to a new Windows game folder',
          defaultPath: path.join(app.getPath('documents'), p.config().title + ' Windows'),
          buttonLabel: 'Export game',
        });
        if (d.canceled) return null;
        const exportRoot=require('./scene-catalog.cjs').catalogRoot(p.root);
        const relative = path.relative(exportRoot, d.filePath);
        if (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
          throw new Error('Export to a folder outside the source project.');
        const launcher = JSON.parse(
          await run(
            [
              service,
              'export',
              exportRoot,
              d.filePath,
              ...(packed ? [path.join(resources, 'python-runtime.zip')] : []),
            ],
            exportRoot,
          ),
        );
        exportedGames.set(p.root, launcher);
        return launcher;
      } finally {
        exporting = false;
      }
    }
    case 'exportEditableAdventure': {
      if (!(p instanceof AdventureProject)) throw Error('Open an adventure project.');
      if (exporting) throw Error('A project export is already running.');
      exporting=true;
      try {
        const picked=await dialog.showSaveDialog(win,{title:'Export editable Studio project',
          defaultPath:path.join(app.getPath('documents'),p.config().title+' Studio Project'),buttonLabel:'Export project'});
        return picked.canceled?null:await p.exportEditable(picked.filePath);
      } finally { exporting=false; }
    }
    case 'importFrameSequence': {
      const chosen = await dialog.showOpenDialog(win,{
        title:payload.sheetCell?'Choose a PNG sprite sheet':payload.single?'Replace frame drawing':'Choose PNG frames in numbered filename order',
        filters:[{name:'PNG artwork',extensions:['png']}],properties:payload.sheetCell||payload.single?['openFile']:['openFile','multiSelections'],
      });
      if (chosen.canceled) return null;
      if (payload.loose && !payload.sheetCell) {
        if(p!==project) throw Error("Reopen the frame importer in the current project.");
        const frames=require("./sequence.cjs").importDrawings(p,chosen.filePaths,nativeImage);
        return {...frames,project:p.snapshot(payload.level)};
      }
      let basePng;
      if (isVector(payload.base)) {
        const bytes = fs.readFileSync(artwork(p.root,payload.base));
        const [{preview}] = inspectVectors([{name:payload.base,bytes}]);
        basePng = await require('./art-references.cjs').decodePreview(Buffer.from(preview),'image/svg+xml');
      }
      if (p !== project) throw Error('Reopen the frame importer in the current project.');
      const result = require('./sequence.cjs').assembleSequence(p,payload.base,chosen.filePaths,nativeImage,payload.selection,payload.sheetCell,basePng);
      return {...result,project:p.snapshot(payload.level)};
    }
    case 'importAsset': {
      const d = await dialog.showOpenDialog(win, {
        title: payload.background ? 'Import room background' : 'Import artwork',
        properties: payload.background ? ['openFile'] : ['openFile', 'multiSelections'],
        filters: [{ name: 'Game artwork', extensions: ['png','svg'] }],
      });
      if (d.canceled) return null;
      if (project !== p) throw Error('The project changed before artwork was imported.');
      const imported = p.import(d.filePaths, nativeImage);
      return { ...p.snapshot(payload.level), imported };
    }
    case 'artQueue':
      if (payload.projectPath !== undefined && payload.projectPath !== p.root)
        throw Error('Reopen the artwork queue in the current project.');
      return readArtQueue(p.root);
    case 'saveArtQueue':
      if (payload.projectPath !== p.root) throw Error('Reopen the artwork queue in the current project.');
      return saveArtQueue(p.root, payload);
    case 'artCatalog':
      return p.art.catalog();
    case 'inspectArtworkDeletion':
    case 'deleteArtwork': {
      if (generation || exporting) throw Error('Wait for the current project operation to finish.');
      const { artworkDeletion } = require('./art-deletion.cjs');
      const { contents } = require('./edits.cjs');
      const manifest = inside(p.root, 'project.toml'), savedManifest = contents(manifest);
      const declared = payload.kind === 'asset' &&
        JSON.parse(await run([service, 'declared-artwork', p.root, payload.file], p.root));
      const current = () => {
        if (project !== p || generation || exporting || contents(manifest) !== savedManifest)
          throw Error('The project changed. Review deletion again.');
        return artworkDeletion(p, payload, declared);
      };
      const {review, edits} = current();
      if (command === 'inspectArtworkDeletion' || review.uses.length || review.revision !== payload.revision)
        return {review};
      const result = await authoring.commitEdit(p, edits, payload.level, () => {
        if (current().review.revision !== review.revision) throw Error('The artwork changed. Review deletion again.');
      });
      return {...result, review};
    }
    case 'readVector':
      return p.art.readVector(payload.target);
    case 'saveVector':
      p.art.saveVector(payload);
      return p.snapshot(payload.level);
    case 'reloadVector':
      return p.snapshot(payload.level);
    case 'artGenerationProgress':
      return artProgress?.projectPath === p.root ? artProgress : null;
    case 'importArtReferences': {
      const chosen = await dialog.showOpenDialog(win, {
        title: 'Choose asset reference images',
        filters: [{ name: 'Reference images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
        properties: ['openFile', 'multiSelections'],
      });
      if (project !== p) throw Error('The project changed before reference images were imported.');
      return chosen.canceled ? [] : p.art.importReferences(chosen.filePaths, nativeImage);
    }
    case 'addArtDirection': {
      const chosen=await dialog.showOpenDialog(win,{title:'Add project art direction',
        filters:[{name:'Reference images',extensions:['png','jpg','jpeg','webp']}],properties:['openFile','multiSelections']});
      if (project!==p) throw Error('Reopen the gallery in the current project.');
      return chosen.canceled?p.art.gallery():p.art.addDirection(chosen.filePaths,nativeImage);
    }
    case 'removeArtDirection':
      return p.art.removeDirection(payload);
    case 'artState':
      return p.art.describe();
    case 'saveStyle':
      return p.art.saveStyle(payload.style);
    case 'useStyle':
      return p.art.useStyle(payload.id);
    case 'saveArtDefaults':
      return p.art.defaults(payload);
    case 'generateArt':
      if (payload.projectPath && payload.projectPath !== p.root) throw Error('Open the graphic in the current project.');
      return generateAsset(p, payload);
    case 'cancelArt':
      return cancelGeneration('art');
    case 'adoptArt':
    case 'restoreArt':
      if (payload.projectPath && payload.projectPath !== p.root) throw Error('Open the graphic in the current project.');
      if (payload.newAsset && fs.existsSync(artwork(p.root, payload.target))) throw Error('A graphic already uses that filename. Generate another draft.');
      p.art.adopt(payload);
      return p.snapshot(payload.level);
    case 'cropArt':
      return p.art.crop(payload, nativeImage);
    default:
      throw new Error('Unknown Studio operation: ' + command);
  }
}
let dockWindows;
app.whenReady().then(() => {
  try {
    const saved = read(appearanceFile(), 'system');
    nativeTheme.themeSource = themeSources.includes(saved) ? saved : 'system';
  } catch {
    nativeTheme.themeSource = 'system';
  }
  protocol.handle('studio-asset', async (request) => {
    try {
      const url = new URL(request.url);
      const name = decodeURIComponent(url.pathname.slice(1));
      if (url.hostname === 'project-cover') return await serveProjectCover(name);
      let folder = project?.token === url.hostname ? project.root : null;
      if (!folder && url.hostname.startsWith('starter-')) {
        const def = await definition(url.hostname.slice(8));
        if (def.assets.includes(name)) folder = starterPath(def);
      }
      if (!folder) throw new Error();
      const reference=name.startsWith('.studio/asset-generation/references/') && /\.(png|jpe?g|webp)$/i.test(name);
      const file = reference ? inside(folder,name) : artwork(folder, name), bytes=fs.readFileSync(file);
      const content = isVector(name) ? inspectVectors([{name,bytes}])[0].preview : bytes;
      return new Response(content, {
        headers: {
          'content-type': isVector(name) ? 'image/svg+xml' : /\.jpe?g$/i.test(name)?'image/jpeg':/\.webp$/i.test(name)?'image/webp':'image/png',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
          'cache-control': 'no-cache',
          'access-control-allow-origin': '*',
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  const index = path.resolve(__dirname, '../dist/index.html');
  ipcMain.handle('studio', (event, cmd, payload = {}) => {
    if (
      event.sender !== win.webContents ||
      event.senderFrame?.url.split(/[?#]/)[0] !== pathToFileURL(index).href
    )
      throw new Error('Invalid Studio client.');
    if (['getDockLayout','getDockState','prepareDock','showDock','focusDock','closeDock','resetDockLayout'].includes(cmd)) return dockWindows.command(cmd, payload);
    return invoke(cmd, payload);
  });
  win = new BrowserWindow({
    width: 1440,
    height: 930,
    minWidth: 980,
    minHeight: 650,
    backgroundColor: windowBackground(),
    title: 'Liquid',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  nativeTheme.on('updated', () => {
    if (!win.isDestroyed()) {
      win.setBackgroundColor(windowBackground());
      win.webContents.send('studio-appearance', appearance());
    }
  });
  Menu.setApplicationMenu(null);
  win.on('focus', () => artworkWatch?.refresh());
  dockWindows = installDockWindows(win, screen, path.join(app.getPath('userData'), 'dock-layout.json'), windowBackground);
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== pathToFileURL(index).href) e.preventDefault();
  });
  win.loadFile(index);
});
app.on('before-quit', () => {
  dockWindows?.shutdown();
  artworkWatch?.close();
  stop();
  controllerSettings.stop();
  codex.close();
});
app.on('window-all-closed', () => app.quit());
