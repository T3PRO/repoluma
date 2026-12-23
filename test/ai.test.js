const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAi, normalize, DEFAULTS } = require('../src/ai');
const { ANALYSIS_SCHEMA } = require('../src/ai/prompts');
const { parse } = require('../src/parse');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'repoluma-ai-'));
const { nodes } = parse('# Plan\nintro\n## Goals\nShip in May.\n## Risks\nThe vendor may be late.\n', 'plan.md');

// Stand-in tools. Each is "installed" through its override variable, so nothing real on this computer is found or run.
function fake(id, over = {}) {
  const calls = [];
  const p = {
    id, label: id.toUpperCase(), vendor: 'test', bins: [`zz-not-installed-${id}`], override: `FAKE_${id.toUpperCase()}`, canWrite: true, contextChars: 100_000, calls,
    async detect() {
      return { version: '1.0', ready: true, note: '', efforts: ['low', 'medium', 'high'], recommended: {},
        models: [{ id: '', label: 'Default' }, { id: 'small', label: 'Small · fast', efforts: ['low'] }, { id: 'big', label: 'Big' }] };
    },
    async run(bin, o) {
      calls.push(o);
      if (o.schema === ANALYSIS_SCHEMA) return { data: { nodes: [{ id: 'goals', summary: 'Ship in May.', status: 'open', questions: [{ text: 'Which May?', why: 'Dates', kind: 'gap' }] }], links: [{ from: 'goals', to: 'risks', reason: 'Both about time' }] }, text: '', raw: '' };
      if (o.schema) return { data: { ok: true, model: 'fake-model' }, text: '', raw: '' };
      return { data: null, text: '## Purpose\nA brief.', raw: '' };
    },
    ...over,
  };
  return p;
}
const env = ids => Object.fromEntries(ids.map(id => [`FAKE_${id.toUpperCase()}`, `/fake/${id}`]));
const make = (providers, extra = {}) => {
  const file = path.join(tmp(), 'ai.json');
  return { file, ai: createAi({ file, providers, env: { PATH: '', HOME: tmp(), ...env(providers.map(p => p.id)) }, ...extra }) };
};

test('AI is off until the user turns it on: nothing is looked for and nothing runs', async () => {
  const claude = fake('claude', { detect: async () => { throw new Error('must not run while off'); } });
  const { ai } = make([claude]);
  const s = await ai.status();
  assert.equal(s.enabled, false);
  assert.equal(s.providers, null, 'no tool is probed while AI is off');
  assert.equal(s.active, null);
  assert.equal(ai.autoAnalyze(), false);
  await assert.rejects(ai.analyze(nodes, { title: 'Plan' }), { code: 'AI_OFF' });
  await assert.rejects(ai.explain('explain-file', 'x', { key: 'k' }), { code: 'AI_OFF' });
  assert.equal(claude.calls.length, 0);
  assert.deepEqual(normalize(undefined), { ...DEFAULTS, model: {}, effort: {} });
});

test('turning AI on finds the tools and picks a ready one that writes; the choice is saved', async () => {
  const jev = fake('jev', { canWrite: false, canRate: true });
  const claude = fake('claude', { detect: async () => ({ version: '2', ready: false, note: 'Not signed in', efforts: [], models: [{ id: '', label: 'Default' }] }) });
  const codex = fake('codex');
  const changes = [];
  const { ai, file } = make([jev, claude, codex], { onChange: s => changes.push(s) });
  const s = await ai.set({ enabled: true });
  assert.equal(s.enabled, true);
  assert.deepEqual(s.providers.map(p => p.id), ['jev', 'claude', 'codex']);
  assert.equal(s.provider, 'codex', 'the first tool that is signed in and writes');
  assert.equal(s.active.by, 'CODEX');
  assert.ok(changes.length >= 1, 'every page hears about the change');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { enabled: true, provider: 'codex', model: {}, effort: {}, autoAnalyze: true });
  const again = createAi({ file, providers: [jev, claude, codex], env: env(['jev', 'claude', 'codex']) });
  const s2 = await again.status();
  assert.equal(s2.provider, 'codex');
  assert.equal(s2.enabled, true);
  assert.equal(again.autoAnalyze(), true);
});

test('model and effort: chosen per tool, checked against the model, recommended until chosen', async () => {
  const codex = fake('codex', { detect: async () => ({ ready: true, efforts: ['low', 'medium', 'high'], recommended: { model: 'big', effort: 'medium' },
    models: [{ id: '', label: 'Default' }, { id: 'small', label: 'Small · fast', efforts: ['low'] }, { id: 'big', label: 'Big' }] }) });
  const { ai } = make([codex]);
  let s = await ai.set({ enabled: true });
  assert.deepEqual([s.active.model, s.active.effort, s.active.by], ['big', 'medium', 'CODEX · Big · medium'], 'recommended before the user chooses');
  s = await ai.set({ model: { codex: 'small' }, effort: { codex: 'high' } });
  assert.deepEqual([s.active.model, s.active.effort], ['small', ''], 'an effort the model does not have falls back to the default');
  assert.equal(s.active.by, 'CODEX · Small');
  s = await ai.set({ model: { codex: '' }, effort: { codex: '' } });
  assert.deepEqual([s.active.model, s.active.effort, s.active.by], ['', '', 'CODEX'], 'an explicit default is kept');
  s = await ai.set({ model: { codex: 'my-own-model' } });
  assert.equal(s.active.model, 'my-own-model', 'a model name typed by the user');
  s = await ai.set({ model: { codex: 'bad "quote"', nosuchtool: 'x' }, provider: 'nosuchtool' });
  assert.equal(s.model.codex, 'my-own-model', 'unsafe names are not saved');
  assert.equal(s.model.nosuchtool, undefined);
  assert.equal(s.provider, 'codex');
});

test('analyze: the app-aware prompt, the schema and the document go to the tool; the answer is cleaned and signed', async () => {
  const claude = fake('claude');
  const { ai } = make([claude]);
  await ai.set({ enabled: true, model: { claude: 'big' }, effort: { claude: 'low' } });
  const r = await ai.analyze(nodes, { format: 'md', title: 'Plan', key: 'analyze:plan' });
  const call = claude.calls[0];
  assert.match(call.system, /RepoLuma/);
  assert.match(call.system, /Plan/);
  assert.equal(call.schema, ANALYSIS_SCHEMA);
  assert.match(call.input, /<node id="goals" path="Goals">/);
  assert.deepEqual([call.model, call.effort], ['big', 'low']);
  assert.equal(r.by, 'CLAUDE · Big · low');
  assert.deepEqual(r.nodes[0].questions[0], { text: 'Which May?', why: 'Dates', kind: 'gap' });
  assert.equal(r.links.length, 1);
});

test('analyze: an answer in the wrong shape is kept for debugging and reported', async () => {
  const errorFile = path.join(tmp(), 'last.txt');
  const bad = fake('codex', { run: async () => ({ data: { nope: 1 }, text: 'garbage', raw: 'RAW ANSWER' }) });
  const { ai } = make([bad], { errorFile });
  await ai.set({ enabled: true });
  await assert.rejects(ai.analyze(nodes, { title: 'Plan' }), /did not return the analysis in the expected shape/);
  assert.equal(fs.readFileSync(errorFile, 'utf8'), 'RAW ANSWER');
});

test('explain and test; a running job can be stopped; at most two jobs run at once', async () => {
  let running = 0, most = 0;
  const slow = fake('claude', {
    run: (bin, o) => new Promise((resolve, reject) => {
      running++; most = Math.max(most, running);
      const t = setTimeout(() => { running--; resolve({ data: null, text: `brief for ${o.input}`, raw: '' }); }, 80);
      o.signal.addEventListener('abort', () => { clearTimeout(t); running--; reject(Object.assign(new Error('Stopped.'), { code: 'ABORTED' })); });
    }),
  });
  const { ai } = make([slow]);
  await ai.set({ enabled: true });
  const jobs = ['a', 'b', 'c'].map(k => ai.explain('explain-file', k, { key: k, title: k }));
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual((await ai.status()).busy.map(j => j.key).sort(), ['a', 'b', 'c']);
  assert.equal(ai.cancel('b'), true);
  const [a, b, c] = await Promise.allSettled(jobs);
  assert.equal(a.value.text, 'brief for a');
  assert.equal(b.reason.code, 'ABORTED');
  assert.equal(c.value.text, 'brief for c');
  assert.equal(most, 2);
  assert.deepEqual((await ai.status()).busy, []);
  assert.equal(ai.cancel('a'), false, 'nothing left to stop');
  const ok = make([fake('codex')]).ai;
  await ok.set({ enabled: true });
  const t = await ok.test();
  assert.equal(t.ok, true);
  assert.equal(t.model, 'fake-model');
  assert.equal(t.by, 'CODEX');
});

test('a tool that rates but does not write (Jev): statuses and one question per section; no EXPLAIN', async () => {
  const asked = [];
  const jev = fake('jev', {
    canWrite: false, canRate: true,
    choose: async (bin, o) => { asked.push(o); return o.text.startsWith('Risks') ? 'risk' : o.text.startsWith('Goals') ? 'open' : 'clear'; },
  });
  const { ai } = make([jev]);
  const s = await ai.set({ enabled: true });
  assert.equal(s.provider, 'jev', 'used when it is the only tool');
  const r = await ai.analyze(nodes, { title: 'Plan' });
  const by = Object.fromEntries(r.nodes.map(n => [n.id, n]));
  assert.equal(by.risks.status, 'risk');
  assert.equal(by.risks.questions[0].kind, 'risk');
  assert.equal(by.goals.status, 'open');
  assert.equal(by['#root'].status, 'clear');
  assert.deepEqual(by['#root'].questions, []);
  assert.deepEqual(asked[0].options.map(o => o[0]), ['clear', 'open', 'risk']);
  await assert.rejects(ai.explain('explain-file', 'x', { key: 'k' }), { code: 'AI_CANNOT_WRITE' });
});

test('the chosen tool is gone: jobs ask the user to choose again', async () => {
  const { ai, file } = make([fake('codex')]);
  await ai.set({ enabled: true });
  const later = createAi({ file, providers: [fake('codex')], env: { PATH: '', HOME: tmp() } });
  const s = await later.status();
  assert.equal(s.active, null);
  await assert.rejects(later.analyze(nodes, { title: 'Plan' }), { code: 'AI_NONE' });
});

test('an old tool list is used at once and refreshed in the background; pages hear when it changed', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let searches = 0, signedIn = true;
  const codex = fake('codex', { detect: async () => { searches++; return { ready: signedIn, note: signedIn ? '' : 'Not signed in', efforts: [], models: [{ id: '', label: 'Default' }] }; } });
  const changes = [];
  const { ai } = make([codex], { onChange: s => changes.push(s) });
  await ai.set({ enabled: true });
  assert.equal(searches, 1);
  await ai.status();
  assert.equal(searches, 1, 'a fresh list is reused');
  t.mock.timers.tick(121_000);
  signedIn = false;
  const before = changes.length;
  const s = await ai.status();
  assert.equal(s.active.ready, true, 'the old list answers at once');
  assert.equal(searches, 2, 'a new search started in the background');
  for (let i = 0; i < 20 && changes.length === before; i++) await new Promise(r => setImmediate(r));
  assert.equal(changes.at(-1).active.ready, false, 'pages hear that the tool is no longer signed in');
});

test('turning AI off stops the requests that still run', async () => {
  const slow = fake('claude', { run: (bin, o) => new Promise((_, reject) => o.signal.addEventListener('abort', () => reject(Object.assign(new Error('Stopped.'), { code: 'ABORTED' })))) });
  const { ai } = make([slow]);
  await ai.set({ enabled: true });
  const job = ai.explain('explain-file', 'x', { key: 'k', title: 'x' });
  await new Promise(r => setTimeout(r, 10));
  await ai.set({ enabled: false });
  await assert.rejects(job, { code: 'ABORTED' });
  assert.deepEqual((await ai.status()).busy, []);
});
