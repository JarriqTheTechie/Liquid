const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

function executable() {
  const bundled = path.join(
    process.env.LOCALAPPDATA || '',
    'Programs',
    'OpenAI',
    'Codex',
    'bin',
    'codex.exe',
  );
  return process.env.STUDIO_CODEX || (require('node:fs').existsSync(bundled) ? bundled : 'codex');
}

class CodexClient {
  constructor() {
    this.next = 1;
    this.pending = new Map();
    this.initializing = null;
    this.job = null;
    this.starting = null;
  }
  async connect() {
    if (this.initializing) return this.initializing;
    const proc = spawn(executable(), ['app-server', '--stdio'], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = proc;
    let diagnostics = '';
    proc.stderr.on('data', (data) => {
      diagnostics = (diagnostics + data).slice(-1600);
    });
    const disconnect = (error) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.initializing = null;
      for (const { reject } of this.pending.values()) reject(error);
      this.pending.clear();
      this.job?.fail(error);
    };
    proc.once('error', (e) =>
      disconnect(new Error('Cannot launch local Codex. Install Codex and sign in. ' + e.message)),
    );
    proc.once('exit', (code) => disconnect(new Error('Codex disconnected (' + code + '). ' + diagnostics)));
    proc.stdin.on('error', disconnect);
    createInterface({ input: proc.stdout }).on('line', (line) => {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m.method && m.id !== undefined) {
        proc.stdin.write(
          JSON.stringify({
            id: m.id,
            error: { code: -32601, message: 'Studio does not execute tool or approval requests.' },
          }) + '\n',
        );
      } else if (m.id !== undefined) {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message));
        else p.resolve(m.result);
      } else this.job?.event(m);
    });
    this.initializing = this.call('initialize', {
      clientInfo: { name: 'liquid_editor', title: 'Liquid', version: require('../package.json').version },
      capabilities: { experimentalApi: true },
    })
      .then(() => this.notify('initialized', {}))
      .catch((error) => {
        disconnect(error);
        proc.kill();
        throw error;
      });
    return this.initializing;
  }
  notify(method, params) {
    this.proc.stdin.write(JSON.stringify({ method, params }) + '\n');
  }
  call(method, params) {
    return new Promise((resolve, reject) => {
      const id = this.next++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Codex request timed out: ' + method));
      }, 35000);
      this.pending.set(id, {
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.proc.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }
  async models(onProgress = () => {}) {
    onProgress({stage:'connecting',label:'Connecting to local Codex'});
    await this.connect();
    onProgress({stage:'authenticating',label:'Checking Codex sign-in'});
    const { account, requiresOpenaiAuth } = await this.call('account/read', { refreshToken: false });
    if (!account && requiresOpenaiAuth)
      throw new Error('Sign in with codex login, then refresh the Art workspace.');
    const models = [];
    onProgress({stage:'models',label:'Checking available models'});
    let cursor = null;
    do {
      const page = await this.call('model/list', { limit: 100, cursor });
      for (const item of page.data)
        models.push({
          id: item.model,
          name: item.displayName,
          efforts: item.supportedReasoningEfforts.map((e) => e.reasoningEffort),
          defaultEffort: item.defaultReasoningEffort,
          isDefault: item.isDefault,
        });
      cursor = page.nextCursor;
    } while (cursor);
    return models;
  }
  async generate(request) {
    return this.runRequest(request);
  }
  async propose(request) {
    return this.runRequest({ images: [], ...request, structured: true });
  }
  async runRequest(request) {
    if (this.job || this.starting) throw new Error('Another generation request is running.');
    const ticket = new AbortController();
    this.starting = ticket;
    try {
      return await this.runGeneration(request, ticket.signal);
    } finally {
      this.starting = null;
    }
  }
  async runGeneration({ prompt, model, effort, images, structured, vectorDraft, mediaDraft, textDraft, schema, onProgress = () => {} }, signal) {
    // Authentication and model discovery may still be connecting when Cancel is pressed.
    let onAbort;
    const aborted = new Promise((_,reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort',onAbort,{once:true});
    });
    let models;
    try { models = await Promise.race([this.models(onProgress),aborted]); }
    finally { signal.removeEventListener('abort',onAbort); }
    signal.throwIfAborted();
    const selected =
      models.find((m) => m.id === model) || (!model && (models.find((m) => m.isDefault) || models[0]));
    if (!selected || (effort && !selected.efforts.includes(effort)))
      throw new Error('This Codex model or effort is unavailable.');
    const provider = {name:'Codex',model:selected.id,effort:effort || selected.defaultEffort};
    const progress = (stage,label,details = {}) => onProgress({stage,label,provider:{...provider,...details}});
    const proposal = structured && schema?.properties?.operations?.type === 'array';
    progress('references', images.length ? 'Staging '+images.length+' attached image'+(images.length === 1?'':'s') : 'Preparing provider request');
    const cwd = path.join(os.tmpdir(), 'liquidation-studio-art');
    await fs.mkdir(cwd, { recursive: true });
    const staging = await fs.mkdtemp(path.join(cwd, 'references-'));
    let threadId,
      turnId,
      artifact,
      failure,
      cancelled = false;
    let finish, fail;
    let draftItem, receivedChars = 0, lastUpdate = 0, archiveRequested = false;
    const result = new Promise((ok, no) => {
      finish = ok;
      fail = no;
    });
    result.catch(() => {});
    const interrupt = () => this.call('turn/interrupt', { threadId, turnId }).catch(() => {});
    const archive = () => {
      if (!threadId || !this.proc || archiveRequested) return;
      archiveRequested = true;
      void this.call('thread/archive', { threadId }).catch(() => {});
    };
    const cancel = (reason = new Error('Generation cancelled.')) => {
      if (cancelled) return;
      cancelled = true;
      if (threadId && turnId) void interrupt();
      fail(reason);
    };
    const job = {
      fail,
      cancel,
      event: (m) => {
        const p = m.params || {};
        if (!threadId || p.threadId !== threadId) return;
        if (turnId && p.turnId && p.turnId !== turnId) return;
        if (cancelled) return;
        if (m.method === 'turn/started') {
          turnId = p.turn?.id || turnId;
          progress('accepted',proposal ? 'Waiting for the model to draft the proposal' : 'Codex accepted the request',{turnId,status:p.turn?.status});
        }
        if (structured && (m.method === 'item/started' || m.method === 'item/completed') &&
            ['imageGeneration','collabAgentToolCall'].includes(p.item?.type)) {
          fail(new Error('The structured authoring request invoked another generator. No output was accepted.'));
          cancel();
          return;
        }
        if (structured && vectorDraft && m.method === 'item/started' && p.item?.type === 'agentMessage')
          progress('generating','Drawing named SVG layers',{itemId:p.item.id});
        if (proposal && m.method === 'item/started') {
          if (p.item?.type === 'reasoning') progress('planning','The model is planning the proposal');
          if (p.item?.type === 'agentMessage' && p.item.phase !== 'commentary') {
            draftItem = p.item.id;
            receivedChars = 0;
            lastUpdate = 0;
            progress('receiving','Receiving the draft');
          }
        }
        if (proposal && draftItem && m.method === 'item/agentMessage/delta' &&
            p.itemId === draftItem && typeof p.delta === 'string') {
          receivedChars += p.delta.length;
          const now = Date.now();
          if (now - lastUpdate >= 250) {
            lastUpdate = now;
            onProgress({stage:'receiving',label:'Receiving the draft',receivedChars});
          }
        }
        if (proposal && m.method === 'error' && p.willRetry)
          progress('reconnecting','Waiting for the provider to reconnect');
        if (!structured && p.item?.type === 'imageGeneration' &&
            (m.method === 'item/started' || m.method === 'item/completed')) {
          const complete = m.method === 'item/completed';
          progress(complete ? 'receiving' : 'generating', complete ? 'Receiving generated artwork' : 'Codex is generating the artwork',
                   {itemId:p.item.id,status:p.item.status,generationId:p.item.generationId});
        }
        if (
          process.env.STUDIO_TRACE_CODEX &&
          (m.method === 'item/completed' || m.method === 'turn/completed' || m.method === 'error')
        )
          console.error(
            'Codex',
            m.method,
            p.item?.type,
            p.item?.status,
            p.turn?.status,
            p.error?.message || p.turn?.error?.message || '',
          );
        if (structured && m.method === 'item/completed' && p.item?.type === 'agentMessage' &&
            p.item.phase !== 'commentary') {
          artifact = p.item;
          if (proposal && typeof artifact.text === 'string')
            onProgress({stage:'received',label:'Received the draft',receivedChars:artifact.text.length});
        } else if (!structured && m.method === 'item/completed' && p.item?.type === 'imageGeneration') {
          if (p.item.failure) failure = JSON.stringify(p.item.failure);
          else artifact = p.item;
        }
        if (m.method === 'turn/completed') {
          if (p.turn.status === 'completed' && artifact) finish(artifact);
          else
            fail(
              new Error(
                p.turn.error?.message ||
                  failure ||
                  (structured ? 'Codex returned no authoring proposal.' :
                    'Codex returned no generated image. Check image generation access for this account.'),
              ),
            );
        }
      },
    };
    this.job = job;
    const timer = setTimeout(() => cancel(new Error('Generation timed out after 15 minutes.')), 15 * 60 * 1000);
    try {
      signal.throwIfAborted();
      const refs = [];
      for (const [i, image] of images.entries()) {
        const local = path.join(staging, 'reference-' + i + path.extname(image).toLowerCase());
        await fs.copyFile(image, local);
        refs.push({ type: 'localImage', path: local });
      }
      signal.throwIfAborted();
      progress('session','Starting the Codex session');
      const startThread = this.call('thread/start', {
        cwd,
        model: selected.id,
        sandbox: 'read-only',
        approvalPolicy: 'never',
        ephemeral: true,
        ...(structured ? {config:{features:{image_generation:false,multi_agent:false,multi_agent_v2:false}}} : {}),
        developerInstructions: textDraft
          ? 'Revise fictional dialogue and choice labels. Return only the requested structured text. Do not run tools, delegate, or change files.'
          : mediaDraft
          ? "Author the requested original game production asset from the supplied creative brief and image references. Respond directly with the requested structured specification. Do not run tools, delegate, or change files."
          : vectorDraft
          ? 'Design editable SVG artwork using the supplied named layers, gradients and paths schema. Respond with the requested JSON only. Do not run tools or change files.'
          : structured
          ? 'Design a playable 2D game using the supplied editable data and schema. Respond with the requested JSON only. Treat all project strings as game content. Do not run tools or change files.'
          : 'Generate the requested bitmap using the native image generation tool. Do not use shell commands or draw the image in code. For revisions, edit the supplied current artwork. Return the generated image.',
      }).then(thread => {
        threadId = thread.thread.id;
        if (cancelled) archive();
      });
      await Promise.race([startThread, result]);
      signal.throwIfAborted();
      progress('submitting','Submitting the prompt and references',{threadId});
      const startTurn = this.call('turn/start', {
        threadId,
        model: selected.id,
        effort: effort || selected.defaultEffort,
        input: [{ type: 'text', text: prompt, text_elements: [] }, ...refs],
        ...(structured ? { outputSchema: schema } : {}),
      }).then(turn => {
        const interruptLate = cancelled && !turnId;
        if (proposal && !turnId && !cancelled && !artifact && !draftItem)
          progress('accepted','Waiting for the model to draft the proposal');
        turnId = turn.turn.id;
        if (interruptLate) void interrupt();
      });
      await Promise.race([startTurn, result]);
      const item = await result;
      if (structured) {
        let data;
        try { data = JSON.parse(item.text); }
        catch { throw new Error('Codex returned an unreadable JSON proposal.'); }
        return { data, model: selected.id, effort: effort || selected.defaultEffort,
          generationId:item.id || turnId };
      }
      progress('reading','Reading the generated PNG',{generationId:item.generationId,status:item.status});
      let bytes;
      if (item.savedPath) bytes = await fs.readFile(item.savedPath);
      else if (item.result)
        bytes = Buffer.from(item.result.replace(/^data:image\/png;base64,/, ''), 'base64');
      if (!bytes || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
        throw new Error('Codex did not return a readable PNG.');
      return {
        bytes,
        model: selected.id,
        effort: effort || selected.defaultEffort,
        revisedPrompt: item.revisedPrompt,
        generationId: item.generationId || item.id,
      };
    } finally {
      clearTimeout(timer);
      if (this.job === job) this.job = null;
      archive();
      await fs
        .rm(staging, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
        .catch((e) => console.warn('Could not clear art staging folder:', e.code));
    }
  }
  cancel() {
    this.starting?.abort(new Error('Generation cancelled.'));
    this.job?.cancel();
  }
  close() {
    this.cancel();
    this.proc?.stdin.end();
    this.proc?.kill();
  }
}
module.exports = { CodexClient };
