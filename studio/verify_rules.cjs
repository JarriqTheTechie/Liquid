const {tab} = require("./verify_navigation.cjs");
// Run against the packaged Studio, or pass --dev. --real exercises optional signed-in generation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');
const {buildFixture} = require('./verification/codex_fixture.cjs');

const { values } = parseArgs({
  options: { dev: { type: 'boolean' }, fixture:{type:'boolean'}, real: { type: 'boolean' }, exe: { type: 'string' } },
});
const executablePath = path.resolve(
  values.exe ||
    (values.dev
      ? developmentExecutable()
      : path.join(__dirname, '../dist/Liquid-Windows-x64/Liquid.exe')),
);
const invoke = (page, command, payload = {}) =>
  page.evaluate(([name, body]) => window.studio.invoke(name, body), [command, payload]);

async function untilDebug(page, predicate) {
  const end = Date.now() + 30000;
  let view;
  do {
    view = await invoke(page, 'ruleDebugState');
    if (predicate(view)) return view;
    if (!view.live) throw Error('Native debugger exited before reaching its expected state.');
    await delay(100);
  } while (Date.now() < end);
  throw Error('Timed out waiting for native debugger: ' + JSON.stringify(view.entries.slice(-2)));
}

async function verify() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-native-rules-'));
  const env = { ...process.env };
  const settings=path.join(work,'provider.json');
  const configure=response=>fs.writeFileSync(settings,JSON.stringify({effort:'low',response}));
  if (values.fixture) {
    configure(null);
    env.STUDIO_CODEX=buildFixture();
    env.STUDIO_CODEX_FIXTURE=settings;
  } else if (!values.real) env.STUDIO_CODEX = path.join(work, 'offline.exe');
  const args = ['--user-data-dir=' + path.join(work, 'profile')];
  const app = await launchDesktop({ executablePath, args, env, timeout: 45000 });
  let processLog = '';
  app.page.on('console', message => { processLog = (processLog + message.text()).slice(-3000); });
  try {
    await app.configure(async ({files, window}, folder) => {
      files.open = async () => ({ canceled: false, filePaths: [folder] });
    }, work);
    const page = await app.firstWindow();
    await tab(page,'New').click();
    await page.getByRole('button', { name: 'Create from Depot', exact: true }).click();
    await page.getByLabel('Project name').fill('Native Rules');
    await page.getByRole('button', { name: 'Choose folder', exact: true }).click();
    await page.getByLabel('Room canvas').waitFor();
    const view = await invoke(page, 'rulesWorkspace');
    assert(view.catalog.filter((e) => e.available).length > 80 && view.catalog.length >= 300);
    const bindings = {
      pickups: [1, 2, 3].map((i) => 'dispatch/parcel-' + i),
      door: 'dispatch/to-sorting',
      hint: 'Vault is locked.',
    };
    const fragment = await invoke(page, 'instantiateRuleTemplate', {
      template: 'collectible-gate',
      bindings,
      prefix: 'vault',
    });
    const rules = {
      ...view.rules,
      rules: [
        {
          id: 'ready',
          name: 'Show welcome',
          when: { event: 'game.ready' },
          then: [{ type: 'message.show', value: 'Dispatch open' }],
        },
        ...fragment.rules,
      ],
      groups: fragment.groups,
      initial: fragment.initial,
    };
    const scenarios = [
      ...fragment.scenarios,
      {
        id: 'still-locked',
        name: 'One parcel keeps the vault locked',
        room: 'dispatch',
        when: [{ event: 'pickup.collected', source: bindings.pickups[0] }],
        then: [
          { op: 'eq', left: { kind: 'door', key: bindings.door }, right: { kind: 'literal', value: false } },
        ],
      },
    ];
    const saved = await invoke(page, 'saveRules', { rules, scenarios, revision: view.revision });
    assert(!saved.problems.some((p) => p.severity === 'error'), JSON.stringify(saved.problems));
    const { results } = await invoke(page, 'runRuleScenarios', { rules, scenarios });
    assert.equal(results.length, 2);
    assert(
      results.every((r) => r.passed),
      JSON.stringify(results),
    );
    await invoke(page, 'play', { level: 'dispatch', debug: true, breakpoints: ['ready'] });
    const stopped = await untilDebug(
      page,
      (v) => v.paused && v.entries.some((e) => e.reason === 'breakpoint' && e.rule === 'ready'),
    );
    await invoke(page, 'ruleDebugCommand', { session: stopped.session, command: 'stepTick' });
    const stepped = await untilDebug(page, (v) => v.paused && v.entries.some((e) => e.reason === 'tick'));
    const record = stepped.entries.find((e) => e.type === 'trace' && e.record.ruleId === 'ready')?.record;
    assert(
      record?.actions.some((a) => a.type === 'message.show'),
      JSON.stringify(stepped.entries.slice(-6)),
    );
    await invoke(page, 'ruleDebugCommand', { session: stopped.session, command: 'resume' });
    await untilDebug(page, (v) => !v.paused && v.entries.some((e) => e.reason === 'resume'));
    await invoke(page, 'stopPlay');
    console.log(
      'Native game reached the startup breakpoint, stepped, emitted the expected action and resumed. Both gate scenarios passed.',
    );
    if (values.real || values.fixture) {
      const file = path.join(work, 'Native Rules', 'rules.json');
      const before = fs.readFileSync(file, 'utf8');
      const prompt =
        'Add a mechanic to set a new project-wide bool variable named bonus-found to true the first time dispatch/parcel-1 is collected in a run. Also add two scenarios that assert its bool value after collecting parcel-1 and parcel-2 separately. Preserve all existing content.';
      if(values.fixture){
        const variable={id:'bonus-found',name:'Bonus found',type:'bool',scope:'project',default:false};
        const added={id:'bonus-found-rule',name:'Mark the first parcel',when:{event:'pickup.collected',source:bindings.pickups[0]},then:[{type:'variable.set',target:variable.id,value:true}]};
        const checks=bindings.pickups.slice(0,2).map((source,i)=>({id:'bonus-parcel-'+i,name:'Check bonus parcel '+i,room:'dispatch',
          when:[{event:'pickup.collected',source}],then:[{op:'eq',left:{kind:'variable',key:variable.id},right:{kind:'literal',value:i===0}}]}));
        configure({summary:'Mark the bonus parcel and check its variable.',artRequests:[],scenery:[],changes:[
          {path:'/rules/variables',value:JSON.stringify([...(rules.variables??[]),variable]),description:'Declare the bonus flag'},
          {path:'/rules/rules',value:JSON.stringify([...rules.rules,added]),description:'Mark the collected parcel'},
          {path:'/scenarios',value:JSON.stringify([...scenarios,...checks]),description:'Verify both pickups'},
        ]});
      }
      const proposal = await invoke(page, 'generateProposal', {
        kind: 'rules',
        level: 'dispatch',
        prompt,
        effort: 'low',
      });
      assert.equal(fs.readFileSync(file, 'utf8'), before);
      assert(
        proposal.rulesChanged &&
          proposal.ruleResults.length >= 4 &&
          proposal.ruleResults.every((r) => r.passed),
        JSON.stringify(proposal.ruleResults?.map((r) => [r.id, r.passed, r.steps.filter((s) => !s.passed)])),
      );
      const applied = await invoke(page, 'applyProposal', { id: proposal.id, level: 'dispatch' });
      assert(!applied.stale && fs.readFileSync(file, 'utf8') !== before);
      await invoke(page, 'undoProposal', { id: applied.undoId, level: 'dispatch' });
      assert.equal(fs.readFileSync(file, 'utf8'), before);
      if(values.fixture)configure({text:'The game.ready event ran the welcome rule and its message.show action displayed the dispatch message.'});
      const explanation = await invoke(page, 'explainRuleTrace', {
        trace: record,
        ruleId: 'ready',
        effort: 'low',
      });
      assert(typeof explanation.text === 'string' && explanation.text.trim().length > 30);
      console.log(
        'The native provider bridge generated rules and passing scenarios, previewed without writing, applied, undid and explained a native trace.',
      );
    }
  } catch (error) {
    console.error(processLog);
    throw error;
  } finally {
    await app.close();
    if (path.dirname(fs.realpathSync(work)) === fs.realpathSync(os.tmpdir()))
      fs.rmSync(work, { recursive: true, maxRetries: 3, retryDelay: 250 });
  }
}
verify().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
