// AI tools RepoLuma can use: command-line AI tools (and the Ollama service) that are already installed and signed in on
// this computer. RepoLuma never stores keys. Every run is read-only: an empty working folder, the whole input on stdin,
// tools switched off where the tool allows it, plan or read-only sandbox modes where it has them.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const home = () => process.env.HOME || os.homedir();
// PATH first, then the places installers use when the PATH of a desktop launcher does not include them.
const SEARCH = env => {
  const h = env.HOME || home();
  return [...String(env.PATH || '').split(path.delimiter), path.join(h, '.local', 'bin'), path.join(h, '.npm-global', 'bin'), path.join(h, '.bun', 'bin'),
    path.join(h, '.cargo', 'bin'), path.join(h, '.claude', 'local'), '/usr/local/bin', '/usr/bin', '/snap/bin'].filter(Boolean);
};

// The first executable with one of these names; an environment variable can point at a specific one.
function findBin(names, env = process.env, override = null) {
  if (override && env[override]) return env[override];
  for (const d of SEARCH(env)) for (const n of names) {
    const p = path.join(d, n);
    try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p; } catch {}
  }
  return null;
}

// Runs a command with input on stdin. Resolves { code, stdout, stderr }; rejects on timeout, abort or a missing binary.
function runProcess(bin, args, { input = '', cwd, timeoutMs = 60_000, signal, maxBytes = 48 * 1024 * 1024, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { reject(e); return; }
    let out = '', err = '', done = false, killer = null;
    const stop = () => { try { child.kill('SIGTERM'); } catch {} killer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 3000); };
    const finish = (e, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (e) reject(e); else resolve(v);
    };
    const onAbort = () => { stop(); finish(Object.assign(new Error('Stopped.'), { code: 'ABORTED' })); };
    const timer = setTimeout(() => { stop(); finish(Object.assign(new Error(`No answer after ${Math.round(timeoutMs / 1000)} seconds.`), { code: 'TIMEOUT' })); }, timeoutMs);
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort);
    child.stdout.on('data', d => { out += d; if (out.length > maxBytes) { stop(); finish(new Error('The answer was too large.')); } });
    child.stderr.on('data', d => { if (err.length < 200_000) err += d; });
    child.on('error', e => finish(e.code === 'ENOENT' ? Object.assign(new Error(`${path.basename(bin)} is not installed.`), { code: 'ENOENT' }) : e));
    child.on('close', code => { clearTimeout(killer); finish(null, { code, stdout: out, stderr: err }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// A quick probe (version, sign-in status, help): its output, or null when it fails.
async function probe(bin, args, timeoutMs = 10_000) {
  try {
    const r = await runProcess(bin, args, { timeoutMs, cwd: os.tmpdir() });
    return { ok: r.code === 0, text: `${r.stdout}\n${r.stderr}`.trim() };
  } catch { return null; }
}

const firstLine = s => String(s || '').split('\n').map(l => l.trim()).find(Boolean) || '';
const lastLines = (s, n = 3) => String(s || '').split('\n').map(l => l.trim()).filter(l => l && !/^(warning|hook)/i.test(l)).slice(-n).join(' ');
// The text between parentheses after a flag in --help output, as a list: "(low, medium, high)" or "(low|medium)".
function choicesInHelp(help, flag) {
  const i = String(help || '').indexOf(flag);
  if (i < 0) return [];
  const m = /\(([a-z]+(?:\s*[,|]\s*[a-z]+)+)\)/i.exec(help.slice(i, i + 400));
  return m ? m[1].split(/\s*[,|]\s*/).map(s => s.trim().toLowerCase()) : [];
}

// JSON from a model's text answer: the whole text, a fenced block, or the first balanced object in it.
function extractJson(text) {
  const s = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  try { return JSON.parse(s); } catch {}
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (fence) { try { return JSON.parse(fence[1]); } catch {} }
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}
const stripThinking = s => String(s || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'repoluma-ai-'));
// A failed run's message: a JSON {"error": …} answer, else the last lines of stderr, else stdout.
function fail(label, r) {
  for (const text of [r.stdout, r.stderr]) {
    try { const j = JSON.parse(String(text).trim()); const m = j.error?.message || j.error || j.message; if (m) return new Error(`${label}: ${firstLine(m)}`); } catch {}
  }
  return new Error(lastLines(r.stderr) || firstLine(r.stdout) || `${label} stopped with code ${r.code}.`);
}

// ── Claude Code ──
const claude = {
  id: 'claude', label: 'Claude Code', vendor: 'Anthropic', bins: ['claude'], override: 'REPOLUMA_CLAUDE', canWrite: true, contextChars: 320_000,
  async detect(bin) {
    const [v, help, auth] = await Promise.all([probe(bin, ['--version']), probe(bin, ['--help']), probe(bin, ['auth', 'status'], 15_000)]);
    let ready = null, note = '';
    try { const a = JSON.parse(auth?.text || ''); ready = !!a.loggedIn; note = a.loggedIn ? `Signed in${a.email ? ` as ${a.email}` : ''}` : 'Not signed in. Run: claude (then /login)'; } catch {}
    const efforts = choicesInHelp(help?.text, '--effort');
    // Sonnet is what RepoLuma used before the choice of AI existed: quick and good at documents.
    return { version: firstLine(v?.text).replace(/\s*\(Claude Code\)/, ''), ready, note, efforts, recommended: { model: 'sonnet' },
      models: [{ id: '', label: 'Default (Claude Code settings)' }, { id: 'fable', label: 'Fable · most capable' }, { id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet · balanced' }, { id: 'haiku', label: 'Haiku · fastest' }] };
  },
  async run(bin, { system, input, schema, model, effort, timeoutMs, signal }) {
    const cwd = tempDir();
    try {
      const args = ['-p', '--output-format', 'json', '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '--system-prompt', system];
      if (model) args.push('--model', model);
      if (effort) args.push('--effort', effort);
      if (schema) args.push('--json-schema', JSON.stringify(schema));
      const r = await runProcess(bin, args, { input, cwd, timeoutMs, signal });
      let env = null;
      try { env = JSON.parse(r.stdout); } catch {}
      if (!env) throw r.code ? fail('Claude Code', r) : new Error('Claude Code returned something that is not JSON.');
      if (env.is_error) throw new Error(firstLine(env.result) || 'Claude Code reported an error.');
      return { data: schema ? env.structured_output ?? extractJson(env.result) : null, text: String(env.result || ''), raw: r.stdout };
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
  },
};

// ── Codex (OpenAI) ──
function codexHome() { return process.env.CODEX_HOME || path.join(home(), '.codex'); }
const codex = {
  id: 'codex', label: 'Codex', vendor: 'OpenAI', bins: ['codex'], override: 'REPOLUMA_CODEX', canWrite: true, contextChars: 320_000,
  async detect(bin) {
    const [v, login] = await Promise.all([probe(bin, ['--version']), probe(bin, ['login', 'status'], 15_000)]);
    const ready = login ? /logged in/i.test(login.text) && !/not logged in/i.test(login.text) : null;
    const models = [{ id: '', label: 'Default (Codex settings)' }];
    let defaultModel = '';
    try { defaultModel = (/^\s*model\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.join(codexHome(), 'config.toml'), 'utf8')) || [])[1] || ''; } catch {}
    try {
      const cache = JSON.parse(fs.readFileSync(path.join(codexHome(), 'models_cache.json'), 'utf8'));
      for (const m of cache.models || []) {
        if (m.visibility && m.visibility !== 'list') continue;
        // "ultra" hands work to sub-agents; RepoLuma runs one read-only answer, so it is not offered.
        const efforts = (m.supported_reasoning_levels || []).map(x => x.effort).filter(e => e && e !== 'ultra');
        models.push({ id: m.slug, label: m.display_name || m.slug, efforts, defaultEffort: m.default_reasoning_level || null });
      }
    } catch {}
    if (models.length === 1) for (const id of ['gpt-5-codex', 'gpt-5']) models.push({ id, label: id });
    if (defaultModel) models[0].label = `Default (${defaultModel})`;
    const efforts = [...new Set(models.flatMap(m => m.efforts || []))];
    const all = efforts.length ? efforts : ['low', 'medium', 'high'];
    // Codex's own default effort is often set high for coding; reading documents needs less, and medium answers sooner.
    return { version: firstLine(v?.text).replace(/^codex-cli\s*/i, ''), ready, note: ready ? firstLine(login.text) : ready === false ? 'Not signed in. Run: codex login' : '', models, efforts: all, defaultModel,
      recommended: { effort: all.includes('medium') ? 'medium' : '' } };
  },
  async run(bin, { system, input, schema, model, effort, timeoutMs, signal }) {
    const cwd = tempDir();
    try {
      const out = path.join(cwd, 'answer.txt');
      const args = ['exec', '-', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '--cd', cwd, '--color', 'never', '-o', out];
      if (model) args.push('--model', model);
      if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
      if (schema) { fs.writeFileSync(path.join(cwd, 'schema.json'), JSON.stringify(strictSchema(schema))); args.push('--output-schema', path.join(cwd, 'schema.json')); }
      const r = await runProcess(bin, args, { input: `${system}\n\n${input}`, cwd, timeoutMs, signal });
      let text = '';
      try { text = fs.readFileSync(out, 'utf8'); } catch {}
      if (r.code !== 0 && !text) throw fail('Codex', r);
      return { data: schema ? extractJson(text) : null, text: text.trim(), raw: text };
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
  },
};
// OpenAI structured output needs every property required and no extra properties.
function strictSchema(s) {
  if (!s || typeof s !== 'object') return s;
  const out = Array.isArray(s) ? s.map(strictSchema) : { ...s };
  if (out.type === 'object' && out.properties) {
    out.required = Object.keys(out.properties);
    out.additionalProperties = false;
    out.properties = Object.fromEntries(Object.entries(out.properties).map(([k, v]) => [k, strictSchema(v)]));
  }
  if (out.items) out.items = strictSchema(out.items);
  if (out.enum && !out.type) out.type = 'string';
  return out;
}

// ── agy (Antigravity CLI) ──
const agy = {
  id: 'agy', label: 'Antigravity (agy)', vendor: 'Google', bins: ['agy'], override: 'REPOLUMA_AGY', canWrite: true, contextChars: 320_000,
  async detect(bin) {
    const [v, help, list] = await Promise.all([probe(bin, ['--version']), probe(bin, ['--help']), probe(bin, ['models'], 25_000)]);
    const models = [{ id: '', label: 'Default (agy settings)' }];
    for (const line of String(list?.text || '').split('\n')) {
      const m = /^([a-z0-9][\w.:-]+)\t+(.+)$/i.exec(line.trim());
      if (m) models.push({ id: m[1], label: m[2].trim() });
    }
    const ready = list ? list.ok && models.length > 1 : null;
    return { version: firstLine(v?.text), ready, note: ready ? `${models.length - 1} models available` : list ? lastLines(list.text, 1) || 'Not signed in. Run: agy' : '', models, efforts: choicesInHelp(help?.text, '--effort') };
  },
  async run(bin, { system, input, schema, model, effort, timeoutMs, signal }) {
    const cwd = tempDir();
    try {
      // Plan mode and the sandbox keep it read-only; the prompt goes in as one stream-json user message on stdin.
      const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--mode', 'plan', '--sandbox', '-p='];
      if (model) args.push('--model', model);
      if (effort) args.push('--effort', effort);
      if (schema) args.push('--json-schema', JSON.stringify(schema));
      const message = JSON.stringify({ event: 'user', message: { content: [{ type: 'text', text: `${system}\n\n${input}` }] } });
      const r = await runProcess(bin, args, { input: `${message}\n`, cwd, timeoutMs, signal });
      let result = null;
      for (const line of r.stdout.split('\n')) { try { const e = JSON.parse(line); if (e.event === 'result') result = e.result; } catch {} }
      if (!result) throw fail('agy', r);
      if (result.status !== 'SUCCESS') throw new Error(firstLine(result.error) || 'agy reported an error.');
      return { data: schema ? result.structured_output ?? extractJson(result.response) : null, text: String(result.response || '').trim(), raw: r.stdout };
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
  },
};

// ── Gemini CLI ──
const gemini = {
  id: 'gemini', label: 'Gemini CLI', vendor: 'Google', bins: ['gemini'], override: 'REPOLUMA_GEMINI', canWrite: true, contextChars: 320_000,
  async detect(bin) {
    const [v, help] = await Promise.all([probe(bin, ['--version']), probe(bin, ['--help'])]);
    this.flags = String(help?.text || '');
    return { version: firstLine(v?.text), ready: null, note: 'Sign-in is checked on the first run.', efforts: [],
      models: [{ id: '', label: 'Default (Gemini CLI settings)' }, { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' }, { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' }, { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite' }] };
  },
  async run(bin, { system, input, schema, model, timeoutMs, signal }) {
    const cwd = tempDir();
    try {
      const flags = this.flags || '';
      const ask = schema ? `Answer with JSON only, matching this JSON Schema:\n${JSON.stringify(schema)}` : 'Answer in Markdown as instructed.';
      const args = ['-p', 'Follow the instructions in the text above.'];
      if (model) args.push('-m', model);
      if (flags.includes('--output-format')) args.push('--output-format', 'json');
      if (flags.includes('--approval-mode')) args.push('--approval-mode', 'default');
      const r = await runProcess(bin, args, { input: `${system}\n\n${ask}\n\n${input}`, cwd, timeoutMs, signal });
      let text = r.stdout;
      try { const env = JSON.parse(r.stdout); if (env.error) throw new Error(firstLine(env.error.message || env.error)); text = env.response ?? text; } catch (e) { if (e.message && !/JSON/.test(e.message)) throw e; }
      if (r.code !== 0 && !text.trim()) throw fail('Gemini CLI', r);
      return { data: schema ? extractJson(text) : null, text: stripThinking(text), raw: r.stdout };
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
  },
};

// ── Ollama (models on this computer) ──
function ollamaUrl(p) {
  const host = process.env.OLLAMA_HOST || '127.0.0.1:11434';
  const base = /^https?:\/\//.test(host) ? host : `http://${host}`;
  return new URL(p, base);
}
function request(url, { method = 'GET', body = null, timeoutMs = 5000, signal } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, timeout: timeoutMs }, res => {
      let data = '';
      res.on('data', d => (data += d));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error(`No answer after ${Math.round(timeoutMs / 1000)} seconds.`), { code: 'TIMEOUT' })));
    req.on('error', reject);
    const onAbort = () => req.destroy(Object.assign(new Error('Stopped.'), { code: 'ABORTED' }));
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}
const ollama = {
  id: 'ollama', label: 'Ollama', vendor: 'local models', bins: ['ollama'], override: 'REPOLUMA_OLLAMA', canWrite: true, contextChars: 40_000, local: true,
  async detect(bin) {
    const v = await probe(bin, ['--version']);
    let ready = false, note = 'The Ollama service is not running. Start it with: ollama serve', models = [];
    try {
      const r = await request(ollamaUrl('/api/tags'), { timeoutMs: 3000 });
      const list = JSON.parse(r.body).models || [];
      models = list.map(m => ({ id: m.name, label: `${m.name}${m.details?.parameter_size ? ` · ${m.details.parameter_size}` : ''}` }));
      ready = models.length > 0;
      note = ready ? `${models.length} local model${models.length > 1 ? 's' : ''} · slower, stays offline` : 'No models yet. Run: ollama pull <model>';
    } catch {}
    return { version: firstLine(v?.text).replace(/^ollama version is\s*/i, ''), ready, note, models, efforts: [], defaultModel: models[0]?.id || '', recommended: { model: models[0]?.id || '' } };
  },
  async run(bin, { system, input, schema, model, timeoutMs, signal }) {
    if (!model) {
      const r = await request(ollamaUrl('/api/tags'), { timeoutMs: 3000 });
      model = (JSON.parse(r.body).models || [])[0]?.name;
      if (!model) throw new Error('Ollama has no models. Run: ollama pull <model>');
    }
    const tokens = Math.ceil((system.length + input.length) / 3.2) + 2500;
    const body = { model, stream: false, messages: [{ role: 'system', content: system }, { role: 'user', content: input }], options: { num_ctx: Math.min(32768, Math.max(4096, 2 ** Math.ceil(Math.log2(tokens)))) } };
    if (schema) body.format = schema;
    const r = await request(ollamaUrl('/api/chat'), { method: 'POST', body, timeoutMs, signal });
    let env = null;
    try { env = JSON.parse(r.body); } catch {}
    if (r.status !== 200 || !env) throw new Error(firstLine(env?.error) || `Ollama answered with status ${r.status}.`);
    const text = env.message?.content || '';
    return { data: schema ? extractJson(text) : null, text: stripThinking(text), raw: r.body };
  },
};

// ── Jev (an evaluator: it rates text, it does not write) ──
const jev = {
  id: 'jev', label: 'Jev', vendor: 'TypeSafe', bins: ['jev'], override: 'REPOLUMA_JEV', canWrite: false, canRate: true, contextChars: 60_000,
  async detect(bin) {
    const [v, auth] = await Promise.all([probe(bin, ['--version']), probe(bin, ['auth', 'status'], 15_000)]);
    let ready = null, note = '';
    try { const a = JSON.parse(auth?.text || ''); ready = !!a.ok; note = a.ok ? 'API key stored' : 'No API key. Run: jev auth set --provider official'; } catch {}
    return { version: firstLine(v?.text).replace(/^jev\s*/i, ''), ready, note: `${note}${note ? ' · ' : ''}rates sections; does not write summaries or questions`, models: [{ id: '', label: 'Default (Jev settings)' }], efforts: [] };
  },
  // One choice among options for a piece of text; returns the chosen option key.
  async choose(bin, { question, options, text, model, timeoutMs, signal }) {
    const args = ['choice', '-q', question, '-s', '-', '--value', ...options.flatMap(([k, d]) => ['-o', `${k}=${d}`])];
    if (model) args.push('--model', model);
    const r = await runProcess(bin, args, { input: text, cwd: os.tmpdir(), timeoutMs, signal });
    if (r.code !== 0) throw fail('Jev', r);
    const value = firstLine(r.stdout).replace(/^"|"$/g, '');
    const hit = options.find(([k]) => k === value) || options.find(([k]) => value.includes(k));
    if (!hit) throw new Error(`Jev answered "${value}", which is not one of the options.`);
    return hit[0];
  },
};

const PROVIDERS = [claude, codex, agy, gemini, ollama, jev];
const byId = id => PROVIDERS.find(p => p.id === id) || null;

module.exports = { PROVIDERS, byId, findBin, runProcess, probe, extractJson, stripThinking, choicesInHelp, strictSchema, request };
