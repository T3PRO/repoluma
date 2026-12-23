// The AI assistant. It is off until the user turns it on. Then it uses one AI tool, chosen by the user from the tools
// found on this computer, with a model and an effort. It saves that choice, finds the tools, runs jobs (document
// analysis, explanations, a connection test) at most two at a time, and lets a running job be stopped.
const fs = require('fs');
const path = require('path');
const { PROVIDERS, byId, findBin } = require('./providers');
const P = require('./prompts');
const { buildInput, cleanResult } = require('../analyze');

const DEFAULTS = { enabled: false, provider: null, model: {}, effort: {}, autoAnalyze: true };
const TIMEOUT = { analyze: 9 * 60_000, explain: 5 * 60_000, test: 2 * 60_000 };
const PARALLEL = 2;

const isMap = v => v && typeof v === 'object' && !Array.isArray(v);
const clean = map => Object.fromEntries(Object.entries(isMap(map) ? map : {}).filter(([k, v]) => byId(k) && typeof v === 'string' && v.length <= 120 && !/[\n\r"]/.test(v)));
function normalize(raw) {
  const r = isMap(raw) ? raw : {};
  return {
    enabled: r.enabled === true,
    provider: typeof r.provider === 'string' && byId(r.provider) ? r.provider : null,
    model: clean(r.model),
    effort: clean(r.effort),
    autoAnalyze: r.autoAnalyze !== false,
  };
}

// providers: the tool adapters (tests pass stand-ins).
function createAi({ file, env = process.env, onChange = () => {}, errorFile = null, providers = PROVIDERS }) {
  const adapter = id => providers.find(p => p.id === id) || null;
  let settings = load();
  let found = null, foundAt = 0, finding = null;
  const jobs = new Map(); // key → { controller, kind, title, by, startedAt }
  let running = 0;
  const waiting = [];

  function load() {
    try { return normalize(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return normalize(DEFAULTS); }
  }
  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(settings, null, 2));
      fs.renameSync(`${file}.tmp`, file);
    } catch {}
  }

  // Looks for every supported tool (in parallel). A list older than two minutes is still used at once, so a request
  // never waits for the search, and it is refreshed in the background; pages hear about it when something changed.
  function detect(force = false) {
    if (!force && found) {
      if (Date.now() - foundAt > 120_000 && !finding) {
        const before = JSON.stringify(found);
        search().then(list => { if (JSON.stringify(list) !== before) status().then(onChange); }).catch(() => {});
      }
      return Promise.resolve(found);
    }
    return finding || search();
  }
  function search() {
    finding = (async () => {
      try {
        return await searchAll();
      } finally {
        finding = null;
      }
    })();
    return finding;
  }
  async function searchAll() {
    const list = await Promise.all(providers.map(async p => {
      const bin = findBin(p.bins, env, p.override);
      if (!bin) return null;
      const base = { id: p.id, label: p.label, vendor: p.vendor, path: bin, canWrite: p.canWrite, canRate: !!p.canRate, local: !!p.local };
      try {
        let timer;
        const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('It did not answer in time.')), 35_000); });
        const d = await Promise.race([p.detect(bin), late]).finally(() => clearTimeout(timer));
        return { ...base, models: [{ id: '', label: 'Default' }], efforts: [], defaultModel: '', recommended: {}, ...d };
      } catch (e) {
        return { ...base, ready: null, note: e.message, models: [{ id: '', label: 'Default' }], efforts: [], defaultModel: '', recommended: {} };
      }
    }));
    found = list.filter(Boolean);
    foundAt = Date.now();
    return found;
  }

  // The tool to use when the user has not picked one: a ready writer first.
  const pick = list => list.find(f => f.ready && f.canWrite) || list.find(f => f.canWrite && f.ready !== false) || list.find(f => f.ready) || list[0] || null;

  function active() {
    if (!settings.enabled || !found) return null;
    const info = found.find(f => f.id === settings.provider);
    if (!info) return null;
    // Nothing chosen yet: the tool's recommended model and effort for RepoLuma; an explicit "" is the tool's own default.
    const model = settings.model[info.id] ?? info.recommended?.model ?? '';
    const m = info.models.find(x => x.id === model);
    const efforts = m?.efforts?.length ? m.efforts : info.efforts || [];
    let effort = settings.effort[info.id] ?? info.recommended?.effort ?? '';
    if (effort && !efforts.includes(effort)) effort = '';
    const modelLabel = model ? m?.label || model : '';
    return { ...info, model, effort, efforts, modelLabel, provider: adapter(info.id) };
  }
  const by = a => [a.label, a.model ? a.modelLabel.replace(/\s*·.*$/, '') : '', a.effort].filter(Boolean).join(' · ');
  const summary = a => (a ? { id: a.id, label: a.label, model: a.model, modelLabel: a.modelLabel, effort: a.effort, ready: a.ready, canWrite: a.canWrite, by: by(a) } : null);

  async function status(refresh = false) {
    if (settings.enabled || refresh || found) await detect(refresh);
    return { ...settings, providers: found, active: summary(active()), busy: [...jobs.entries()].map(([key, j]) => ({ key, kind: j.kind, title: j.title, by: j.by, startedAt: j.startedAt })) };
  }

  // Applies the valid parts of a change; an unknown tool or an unsafe model name changes nothing.
  async function set(patch = {}) {
    const p = isMap(patch) ? patch : {};
    const next = { ...settings, model: { ...settings.model, ...clean(p.model) }, effort: { ...settings.effort, ...clean(p.effort) } };
    if (typeof p.enabled === 'boolean') next.enabled = p.enabled;
    if (typeof p.autoAnalyze === 'boolean') next.autoAnalyze = p.autoAnalyze;
    if (typeof p.provider === 'string' && byId(p.provider)) next.provider = p.provider;
    const turningOff = settings.enabled && next.enabled === false;
    settings = normalize(next);
    // Off means off: requests that still run are stopped.
    if (turningOff) for (const j of jobs.values()) j.controller.abort();
    if (settings.enabled) {
      await detect();
      if (!found.some(f => f.id === settings.provider)) settings.provider = pick(found)?.id || null;
    }
    save();
    const s = await status();
    onChange(s);
    return s;
  }

  const slot = () => new Promise(resolve => { if (running < PARALLEL) { running++; resolve(); } else waiting.push(resolve); });
  const release = () => { const next = waiting.shift(); if (next) next(); else running--; };

  async function job(key, kind, title, work) {
    if (!settings.enabled) throw Object.assign(new Error('AI is off. Turn it on in Settings › AI assistant.'), { code: 'AI_OFF' });
    await detect();
    const a = active();
    if (!a) throw Object.assign(new Error('No AI tool is chosen, or the chosen one is no longer installed. Open Settings › AI assistant.'), { code: 'AI_NONE' });
    if (jobs.has(key)) throw new Error('This is already running.');
    const controller = new AbortController();
    jobs.set(key, { controller, kind, title, by: by(a), startedAt: Date.now() });
    onChange(await status());
    await slot();
    try {
      return await work(a, controller.signal, a.local ? 2.5 : 1);
    } catch (e) {
      if (e.code === 'ABORTED') throw Object.assign(new Error('Stopped.'), { code: 'ABORTED' });
      throw e;
    } finally {
      jobs.delete(key);
      release();
      status().then(onChange).catch(() => {});
    }
  }

  function keepRaw(text) {
    if (!errorFile) return;
    try { fs.mkdirSync(path.dirname(errorFile), { recursive: true }); fs.writeFileSync(errorFile, String(text || '')); } catch {}
  }

  // Jev rates text instead of writing it: each section gets clear, open or risk, and a question to look at when needed.
  async function rate(a, nodes, format, signal) {
    const data = format === 'sheet' || format === 'csv';
    const question = `How ready is this ${data ? 'part of a data file' : 'section of a document'} for a reader who must act on it?`;
    const options = [['clear', 'Complete and unambiguous; nothing needs answering'], ['open', 'Something is missing, undecided or unclear'], ['risk', 'It describes or hides a serious risk']];
    const list = nodes.filter(n => String(n.body || '').trim()).slice(0, 80);
    const out = [];
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const n = list[next++];
        const status = await a.provider.choose(a.path, { question, options, text: `${n.title}\n\n${String(n.body).slice(0, 6000)}`, model: a.model, timeoutMs: 90_000, signal });
        const q = status === 'risk' ? { text: 'Jev rates this as risky. What could go wrong here, and who owns it?', why: 'Rated by Jev from the text of this section.', kind: 'risk' }
          : status === 'open' ? { text: 'Jev rates this as not ready to act on. What is missing, undecided or unclear?', why: 'Rated by Jev from the text of this section.', kind: 'clarify' } : null;
        out.push({ id: n.id, summary: '', status, questions: q ? [q] : [] });
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, list.length) }, worker));
    return { nodes: out, links: [] };
  }

  return {
    status, set, detect, active: () => summary(active()),
    isOn: () => settings.enabled,
    // Analyze a document automatically on first open: only when the user turned that on and a tool is ready.
    autoAnalyze: () => settings.enabled && settings.autoAnalyze && !!found && !!active() && active().ready !== false,
    by: () => { const a = active(); return a ? by(a) : null; },
    async analyze(nodes, { format = 'md', title = '', key }) {
      return job(key || `analyze:${title}`, 'analyze', title, async (a, signal, slow) => {
        if (!a.canWrite) return { ...cleanResult(await rate(a, nodes, format, signal), nodes), by: by(a) };
        const r = await a.provider.run(a.path, { system: P.analysisPrompt(format, { title }), input: buildInput(nodes, a.provider.contextChars), schema: P.ANALYSIS_SCHEMA,
          model: a.model, effort: a.effort, timeoutMs: TIMEOUT.analyze * slow, signal });
        if (!r.data || !Array.isArray(r.data.nodes) || !Array.isArray(r.data.links)) {
          keepRaw(r.raw);
          throw new Error(`${a.label} did not return the analysis in the expected shape. Try again, or choose another model.`);
        }
        return { ...cleanResult(r.data, nodes), by: by(a) };
      });
    },
    async explain(kind, input, { key, title = '' }) {
      return job(key, kind, title, async (a, signal, slow) => {
        if (!a.canWrite) throw Object.assign(new Error(`${a.label} rates text but does not write explanations. Choose another AI tool in Settings › AI assistant.`), { code: 'AI_CANNOT_WRITE' });
        const r = await a.provider.run(a.path, { system: kind === 'explain-model' ? P.EXPLAIN_MODEL : P.EXPLAIN_FILE, input, model: a.model, effort: a.effort, timeoutMs: TIMEOUT.explain * slow, signal });
        const text = String(r.text || '').trim();
        if (!text) throw new Error(`${a.label} returned an empty answer.`);
        return { text, by: by(a) };
      });
    },
    async test() {
      const started = Date.now();
      return job('test', 'test', 'Connection check', async (a, signal, slow) => {
        if (!a.canWrite) {
          await a.provider.choose(a.path, { question: 'Is this a connection check?', options: [['yes', 'Yes'], ['no', 'No']], text: 'This is a connection check from RepoLuma.', model: a.model, timeoutMs: TIMEOUT.test, signal });
          return { ok: true, ms: Date.now() - started, by: by(a), model: a.model || 'default' };
        }
        const r = await a.provider.run(a.path, { system: P.TEST_PROMPT, input: 'Connection check.', schema: P.TEST_SCHEMA, model: a.model, effort: a.effort, timeoutMs: TIMEOUT.test * slow, signal });
        if (!r.data || r.data.ok !== true) { keepRaw(r.raw); throw new Error(`${a.label} answered, but not in the expected shape.`); }
        return { ok: true, ms: Date.now() - started, by: by(a), model: r.data.model || a.model || 'default' };
      });
    },
    cancel(key) { const j = jobs.get(key); if (j) j.controller.abort(); return !!j; },
    running: key => jobs.has(key),
  };
}

module.exports = { createAi, normalize, DEFAULTS };
