const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  questionId, statePath, emptyState, loadState, saveState, createSaver, mergeAnalysis, setQuestion, setReviewed,
} = require('../src/state');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mdgraph-test-'));
const q = (text, kind = 'gap') => ({ text, why: `why ${text}`, kind });
const opts = { titles: { goals: 'Goals', risks: 'Risks' }, hash: 'h1', model: 'sonnet', now: 'T' };

test('first merge creates questions with ids, all open', () => {
  const s = mergeAnalysis(emptyState('/d.md'), {
    nodes: [{ id: 'goals', summary: 'S', status: 'open', questions: [q('Who owns QA?')] }],
    links: [{ from: 'goals', to: 'risks', reason: 'r' }],
  }, opts);
  assert.equal(s.analyzedHash, 'h1');
  assert.equal(s.model, 'sonnet');
  assert.deepEqual(s.nodes.goals, {
    title: 'Goals', summary: 'S', status: 'open', reviewed: false,
    questions: [{ id: questionId('Who owns QA?'), text: 'Who owns QA?', why: 'why Who owns QA?', kind: 'gap', done: false, answer: '' }],
  });
  assert.equal(s.links.length, 1);
});

test('re-merge keeps ticked and answered questions, drops untouched ones, dedupes re-asked', () => {
  const first = mergeAnalysis(emptyState('/d.md'), {
    nodes: [{ id: 'goals', summary: 'S', status: 'open', questions: [q('Ticked?'), q('Answered?'), q('Untouched?')] }], links: [],
  }, opts);
  const [a, b] = first.nodes.goals.questions;
  setQuestion(first, 'goals', a.id, { done: true });
  setQuestion(first, 'goals', b.id, { answer: 'yes' });
  setReviewed(first, 'goals', true);
  const second = mergeAnalysis(first, {
    nodes: [{ id: 'goals', summary: 'S2', status: 'risk', questions: [q('  ticked?  '), q('Brand new?')] }], links: [],
  }, { ...opts, hash: 'h2' });
  const g = second.nodes.goals;
  assert.deepEqual(g.questions.map(x => x.text), ['Ticked?', 'Answered?', 'Brand new?']);
  assert.equal(g.questions[0].done, true);
  assert.equal(g.questions[1].answer, 'yes');
  assert.equal(g.reviewed, true);
  assert.equal(g.summary, 'S2');
  assert.equal(g.status, 'risk');
  assert.equal(second.analyzedHash, 'h2');
});

test('a node Claude skipped but still in the doc keeps its old entry', () => {
  const first = mergeAnalysis(emptyState('/d.md'), {
    nodes: [{ id: 'risks', summary: 'R', status: 'open', questions: [q('Q?')] }], links: [],
  }, opts);
  setQuestion(first, 'risks', first.nodes.risks.questions[0].id, { done: true });
  const second = mergeAnalysis(first, { nodes: [], links: [] }, opts);
  assert.equal(second.nodes.risks.questions[0].done, true);
});

test('a removed node with answers moves to orphans; without answers it is dropped', () => {
  const first = mergeAnalysis(emptyState('/d.md'), {
    nodes: [
      { id: 'goals', summary: '', status: 'open', questions: [q('A?')] },
      { id: 'risks', summary: '', status: 'open', questions: [q('B?')] },
    ], links: [],
  }, opts);
  setQuestion(first, 'goals', first.nodes.goals.questions[0].id, { answer: 'kept' });
  const second = mergeAnalysis(first, { nodes: [], links: [] }, { ...opts, titles: {} });
  assert.deepEqual(Object.keys(second.nodes), []);
  assert.deepEqual(Object.keys(second.orphans), ['goals']);
  assert.equal(second.orphans.goals.title, 'Goals');
  assert.equal(second.orphans.goals.questions[0].answer, 'kept');
  const third = mergeAnalysis(second, { nodes: [], links: [] }, { ...opts, titles: {} });
  assert.equal(third.orphans.goals.questions.length, 1, 'no duplicates on repeat');
});

test('a heading slugged "constructor" is handled like any other id', () => {
  const s = mergeAnalysis(emptyState('/d.md'), {
    nodes: [{ id: 'constructor', summary: 'C', status: 'open', questions: [q('X?')] }], links: [],
  }, { ...opts, titles: { constructor: 'Constructor' } });
  assert.equal(s.nodes.constructor.questions.length, 1);
  assert.equal(setReviewed(emptyState('/d.md'), 'constructor', true, 'Constructor'), true);
});

test('setQuestion and setReviewed reject bad input', () => {
  const s = mergeAnalysis(emptyState('/d.md'), {
    nodes: [{ id: 'goals', summary: '', status: 'open', questions: [q('A?')] }], links: [],
  }, opts);
  const id = s.nodes.goals.questions[0].id;
  assert.equal(setQuestion(s, 'nope', id, { done: true }), false);
  assert.equal(setQuestion(s, 'goals', 'nope', { done: true }), false);
  assert.equal(setQuestion(s, 'goals', id, null), false);
  setQuestion(s, 'goals', id, { done: 'yes', answer: 42 });
  assert.equal(s.nodes.goals.questions[0].done, false);
  assert.equal(s.nodes.goals.questions[0].answer, '');
  assert.equal(setReviewed(s, 'goals', 'true'), false);
  assert.equal(setReviewed(s, 'new', true, 'New'), true);
  assert.deepEqual(s.nodes.new, { title: 'New', summary: '', status: null, reviewed: true, questions: [] });
});

test('save + load round-trips atomically', () => {
  const dir = tmp();
  const s = emptyState('/abs/doc.md');
  s.nodes.goals = { title: 'Goals', summary: 'S', status: 'open', reviewed: true, questions: [] };
  saveState(s, dir);
  assert.deepEqual(fs.readdirSync(dir), [path.basename(statePath('/abs/doc.md', dir))]);
  assert.deepEqual(loadState('/abs/doc.md', dir), { state: s, recovered: false });
});

test('missing file gives an empty state', () => {
  assert.deepEqual(loadState('/abs/none.md', tmp()), { state: emptyState('/abs/none.md'), recovered: false });
});

test('corrupt file is backed up, not lost', () => {
  const dir = tmp();
  fs.writeFileSync(statePath('/abs/doc.md', dir), '{not json');
  const { state, recovered } = loadState('/abs/doc.md', dir);
  assert.equal(recovered, true);
  assert.deepEqual(state, emptyState('/abs/doc.md'));
  const bak = fs.readdirSync(dir).filter(f => f.includes('.bak-'));
  assert.equal(bak.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, bak[0]), 'utf8'), '{not json');
});

test('saver writes every queued file once on flush', () => {
  const saved = [];
  const saver = createSaver(s => saved.push(s.path), 10_000);
  saver.queue({ path: '/a.md' });
  saver.queue({ path: '/b.md' });
  saver.queue({ path: '/a.md' });
  saver.flush();
  assert.deepEqual(saved.sort(), ['/a.md', '/b.md']);
  saver.flush();
  assert.equal(saved.length, 2);
});

test('saver flushes by itself after the delay', async () => {
  const saved = [];
  const saver = createSaver(s => saved.push(s.path), 20);
  saver.queue({ path: '/a.md' });
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(saved, ['/a.md']);
});
