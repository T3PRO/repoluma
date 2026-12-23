const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'repoluma-hub-'));
process.env.XDG_DATA_HOME = path.join(home, 'data');
const { createHub } = require('../src/docs/hub');

const file = path.join(home, 'plan.md');
fs.writeFileSync(file, '# Plan\n\n## Goals\n\nShip.\n');
const nodes = [{ id: '#root', title: 'Plan', parentId: null, body: '' }, { id: 'goals', title: 'Goals', parentId: '#root', body: 'Ship.' }];
const tick = () => new Promise(r => setTimeout(r, 10));

function target(key, embed = false) {
  const got = [];
  return { got, t: { key, send: (channel, payload) => got.push([channel, payload]), alive: () => true, info: { embed } } };
}

test('code and data files are never analyzed by themselves, even when documents are', async () => {
  let runs = 0;
  const make = format => createHub({
    watch: false, closeAfterMs: 30, autoAnalyze: () => true,
    loadDocument: async () => ({ format, nodes, warning: null, meta: { kind: 'code' }, links: [], hash: 'c1' }),
    analyzer: { by: () => 'x', analyze: async () => { runs++; return { nodes: [], links: [], by: 'x' }; } },
  });
  const secret = path.join(home, 'settings.yaml');
  fs.writeFileSync(secret, 'password: x\n');
  const code = make('code'), page = target('w1:1');
  await code.attach(page.t, secret);
  await tick();
  assert.equal(runs, 0);
  assert.ok(page.got.some(([channel]) => channel === 'doc'), 'the page gets the file');
  const doc = path.join(home, 'auto.md');
  fs.writeFileSync(doc, '# Auto\n');
  await make('md').attach(target('w2:1').t, doc);
  await tick();
  assert.equal(runs, 1, 'a document is analyzed');
});

test('one session per file: every page that shows it gets the document, its state and its status', async () => {
  let loads = 0, runs = 0;
  const hub = createHub({
    watch: false, closeAfterMs: 30, autoAnalyze: () => true,
    loadDocument: async () => { loads++; return { format: 'md', nodes, warning: null, meta: { kind: 'markdown' }, links: [], hash: 'h1' }; },
    analyzer: {
      by: () => 'Codex · GPT · low',
      analyze: async (_nodes, o) => { runs++; assert.equal(o.key, `analyze:${file}`); return { nodes: [{ id: 'goals', summary: 'Ship it.', status: 'open', questions: [{ text: 'When?', why: 'Dates', kind: 'gap' }] }], links: [], by: 'Codex · GPT · low' }; },
    },
  });
  const a = target('1:1', true), b = target('2:1');
  hub.attach(a.t, file);
  await tick();
  hub.attach(b.t, file);
  await tick();
  assert.equal(loads, 1, 'the file is read once');
  const docA = a.got.find(([c]) => c === 'doc')[1];
  assert.equal(docA.format, 'md');
  assert.equal(docA.embed, true, 'each page gets its own extra fields');
  assert.equal(b.got.find(([c]) => c === 'doc')[1].embed, false);
  // The first open of a never-analyzed document starts the analysis once.
  for (let i = 0; i < 20 && !a.got.some(([c, p]) => c === 'state' && p.analyzedHash); i++) await tick();
  assert.equal(runs, 1);
  const state = a.got.filter(([c]) => c === 'state').pop()[1];
  assert.equal(state.nodes.goals.questions[0].text, 'When?');
  assert.equal(state.model, 'Codex · GPT · low', 'the analysis says which AI wrote it');
  assert.ok(a.got.some(([c, p]) => c === 'status' && p.running && p.by === 'Codex · GPT · low'), 'pages see which AI is working');
  assert.ok(b.got.some(([c, p]) => c === 'state' && p.analyzedHash), 'both pages receive the analysis');
  // An answer in one page reaches the other page, not the sender.
  const qid = state.nodes.goals.questions[0].id;
  const before = [a.got.length, b.got.length];
  hub.setQuestion('1:1', 'goals', qid, { done: true });
  assert.equal(a.got.length, before[0]);
  assert.equal(b.got.length, before[1] + 1);
  assert.equal(b.got[b.got.length - 1][1].nodes.goals.questions[0].done, true);
  // With no pages left, the session closes after a short wait.
  hub.detach('1:1');
  hub.detach('2:1');
  assert.deepEqual(hub.sessions(), [file]);
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(hub.sessions(), []);
  hub.flush();
});

test('a read error is reported in the status, not thrown', async () => {
  const hub = createHub({ watch: false, loadDocument: async () => { throw new Error('broken file'); }, analyzer: { analyze: async () => ({}) } });
  const a = target('3:1');
  hub.attach(a.t, file);
  await tick();
  const st = a.got.filter(([c]) => c === 'status').pop()[1];
  assert.match(st.notice, /Couldn't read plan\.md: broken file/);
  assert.equal(st.hasDoc, false);
});

test('with AI off nothing is analyzed on open; asking anyway, or stopping, is a notice and not an error', async () => {
  const doc = path.join(home, 'notes.md');
  fs.writeFileSync(doc, '# Notes\n');
  let release = null, cancelled = null;
  const analyzer = {
    by: () => null,
    analyze: async () => {
      if (!release) throw Object.assign(new Error('AI is off. Turn it on in Settings › AI assistant.'), { code: 'AI_OFF' });
      await new Promise((resolve, reject) => { release.reject = reject; });
    },
    cancel: key => { cancelled = key; release.reject(Object.assign(new Error('Stopped.'), { code: 'ABORTED' })); },
  };
  const hub = createHub({ watch: false, closeAfterMs: 30, loadDocument: async () => ({ format: 'md', nodes, meta: {}, links: [], hash: 'h2' }), analyzer });
  const a = target('4:1');
  hub.attach(a.t, doc);
  await tick();
  assert.ok(!a.got.some(([c, p]) => c === 'status' && p.running), 'AI off: no analysis on open');
  hub.analyzeFor('4:1');
  await tick();
  let st = a.got.filter(([c]) => c === 'status').pop()[1];
  assert.equal(st.error, null);
  assert.match(st.notice, /AI is off/);
  release = {};
  hub.analyzeFor('4:1');
  await tick();
  assert.equal(a.got.filter(([c]) => c === 'status').pop()[1].running, true);
  hub.cancelFor('4:1');
  await tick();
  assert.equal(cancelled, `analyze:${doc}`);
  st = a.got.filter(([c]) => c === 'status').pop()[1];
  assert.deepEqual([st.running, st.error, st.notice], [false, null, 'Analysis stopped.']);
  hub.detach('4:1');
  hub.flush();
});
