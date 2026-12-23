const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../src/parse');
const {
  PALETTE, entryOf, esc, hexA, lighten, topicColors, haloState, openCount, progress, haloCounts, orphanList, searchNodes, nodePath, relatedLinks,
  subtreeIds, branchStats, playerLevel, readingMinutes, excerpt, neighbors, fuzzyScore,
} = require('../src/renderer/model');

const { nodes } = parse('note\n## Goals\ng mentions risks\n### Sub\ns\n#### Deep\nd\n## Risks\nrisky words\n', 'doc.md');
const ids = nodes.map(n => n.id);
const Q = (done, answer = '') => ({ id: Math.random().toString(36).slice(2), text: 't', why: '', kind: 'gap', done, answer });

test('topic colours give each topic an accent, stable through a branch', () => {
  const c = topicColors(nodes);
  assert.equal(c['#root'], '#d8f6ff');
  assert.equal(c['#preamble'], '#8fb4c8');
  assert.equal(c.goals, PALETTE[0]);
  assert.equal(c.risks, PALETTE[1]);
  assert.equal(c['goals/sub'], PALETTE[0]);
  assert.equal(c['goals/sub/deep'], PALETTE[0]);
});

test('colour helpers', () => {
  assert.equal(lighten('#000000', 0.5), '#808080');
  assert.equal(lighten('#000000', 5), lighten('#000000', 0.7));
  assert.equal(hexA('#ff8000', 0.5), 'rgba(255,128,0,0.5)');
});

test('halo states', () => {
  assert.equal(haloState(undefined), 'grey');
  assert.equal(haloState({ status: null, reviewed: false, questions: [] }), 'grey');
  assert.equal(haloState({ status: null, reviewed: true, questions: [] }), 'green');
  assert.equal(haloState({ status: 'clear', questions: [] }), 'green');
  assert.equal(haloState({ status: 'open', questions: [Q(false), Q(false)] }), 'red');
  assert.equal(haloState({ status: 'open', questions: [Q(true), Q(false, 'typed but not ticked')] }), 'amber');
  assert.equal(haloState({ status: 'risk', questions: [Q(true), Q(true)] }), 'green');
  assert.equal(haloState({ status: 'open', reviewed: true, questions: [Q(false)] }), 'green');
});

test('progress, counts and open count only use nodes in the doc', () => {
  const state = { nodes: {
    goals: { status: 'open', questions: [Q(true), Q(false)] },
    risks: { status: 'clear', questions: [] },
    gone: { status: 'open', questions: [Q(true)] },
  }, orphans: {}, links: [] };
  assert.deepEqual(progress(state, ids), { done: 1, total: 2 });
  assert.deepEqual(haloCounts(state, ids), { red: 0, amber: 1, green: 1, grey: 4 });
  assert.equal(openCount(state.nodes.goals), 1);
  assert.equal(openCount(undefined), 0);
});

test('entryOf ignores prototype keys like "constructor"', () => {
  assert.equal(entryOf({ nodes: {} }, 'constructor'), undefined);
  assert.equal(entryOf(null, 'goals'), undefined);
});

test('orphan list = saved orphans + answered entries whose node is gone', () => {
  const state = {
    nodes: { goals: { questions: [Q(true)] }, renamed: { title: 'Old name', questions: [Q(false, 'an answer'), Q(false)] }, plain: { questions: [Q(false)] } },
    orphans: { removed: { title: 'Removed', questions: [Q(true)] } },
    links: [],
  };
  const list = orphanList(state, ids);
  assert.deepEqual(list.map(o => [o.id, o.title, o.questions.length]), [['removed', 'Removed', 1], ['renamed', 'Old name', 1]]);
  assert.deepEqual(orphanList(null, ids), []);
});

test('search ranks title matches first', () => {
  assert.deepEqual(searchNodes(nodes, 'RISK').map(n => n.id), ['risks', 'goals']);
  assert.deepEqual(searchNodes(nodes, 'words').map(n => n.id), ['risks']);
  assert.deepEqual(searchNodes(nodes, '   '), []);
});

test('breadcrumb path and related links', () => {
  assert.deepEqual(nodePath(nodes, 'goals/sub/deep'), ['doc.md', 'Goals', 'Sub', 'Deep']);
  const state = { links: [{ from: 'goals', to: 'risks', reason: 'r' }] };
  assert.deepEqual(relatedLinks(state, 'risks'), [{ id: 'goals', reason: 'r' }]);
  assert.deepEqual(relatedLinks(null, 'risks'), []);
});

test('esc neutralises HTML', () => {
  assert.equal(esc('<img src=x onerror="a()">&\''), '&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;');
  assert.equal(esc(undefined), '');
});

test('subtree ids list a branch breadth-first and nothing for unknown ids', () => {
  assert.deepEqual(subtreeIds(nodes, 'goals'), ['goals', 'goals/sub', 'goals/sub/deep']);
  assert.deepEqual(subtreeIds(nodes, 'risks'), ['risks']);
  assert.deepEqual(subtreeIds(nodes, 'nope'), []);
});

test('branch stats turn answers and finished sections into a 15..100 skill level', () => {
  const state = { nodes: {
    goals: { status: 'open', questions: [Q(true), Q(false)] },
    'goals/sub': { status: 'clear', questions: [] },
    'goals/sub/deep': { status: 'open', questions: [Q(false), Q(false)] },
  } };
  const s = branchStats(state, subtreeIds(nodes, 'goals'));
  assert.equal(s.sections, 3);
  assert.equal(s.green, 1);
  assert.deepEqual([s.questions, s.answered, s.open], [4, 1, 3]);
  assert.equal(s.level, Math.round(15 + 85 * (0.25 * 0.7 + (1 / 3) * 0.3)));
  assert.equal(branchStats(null, ['goals']).level, 15);
  assert.equal(branchStats(null, []).level, 15);
  const all = { nodes: { risks: { status: 'open', questions: [Q(true)] } } };
  assert.equal(branchStats(all, ['risks']).level, 100);
  assert.equal(branchStats({ nodes: { risks: { reviewed: true, questions: [] } } }, ['risks']).level, 100);
});

test('player level runs 1..50 with the fraction to the next level', () => {
  assert.deepEqual(playerLevel(0), { level: 1, next: 0 });
  assert.deepEqual(playerLevel(1), { level: 50, next: 1 });
  assert.equal(playerLevel(0.5).level, 25);
  assert(Math.abs(playerLevel(0.5).next - 0.5) < 1e-9);
  assert.equal(playerLevel(7).level, 50);
  assert.equal(playerLevel(-1).level, 1);
});

test('reading minutes round to whole minutes and never show 0 for real text', () => {
  assert.equal(readingMinutes(0), 0);
  assert.equal(readingMinutes(12), 1);
  assert.equal(readingMinutes(660), 3);
});

test('excerpt drops the heading, code and markup and cuts on a word', () => {
  const md = '## Title\nSome **bold** and [a link](http://x) text.\n\n```js\nconst secret = 1;\n```\n- [ ] item one\n> quoted';
  assert.equal(excerpt(md), 'Some bold and a link text. item one quoted');
  const long = excerpt('word '.repeat(100), 30);
  assert(long.endsWith('…') && long.length <= 31 && !long.includes('  '));
  assert.equal(excerpt(''), '');
  assert.equal(excerpt('Uses `child_process.spawn` and *care* with __init__ and _names_.'), 'Uses child_process.spawn and care with init and names.');
  assert.equal(excerpt('snake_case_word stays'), 'snake_case_word stays');
});

test('neighbors follow document order', () => {
  assert.deepEqual([neighbors(nodes, '#root').prev, neighbors(nodes, '#root').next.id], [null, '#preamble']);
  assert.deepEqual([neighbors(nodes, 'goals').prev.id, neighbors(nodes, 'goals').next.id], ['#preamble', 'goals/sub']);
  assert.equal(neighbors(nodes, 'risks').next, null);
  assert.deepEqual(neighbors(nodes, 'gone'), { prev: null, next: null });
});

test('fuzzy score prefers substrings, then word starts and runs; -1 when letters are missing', () => {
  assert.equal(fuzzyScore('', 'anything'), 0);
  assert.equal(fuzzyScore('xyz', 'View: Skill tree'), -1);
  assert(fuzzyScore('skill', 'View: Skill tree') > fuzzyScore('vst', 'View: Skill tree'));
  assert(fuzzyScore('vst', 'View: Skill tree') > 0);
  assert(fuzzyScore('view skill', 'View: Skill tree') > 0);
  assert(fuzzyScore('tree', 'Tree view') > fuzzyScore('tree', 'View: Skill tree'));
  assert(fuzzyScore('sk', 'Skill tree') > fuzzyScore('sk', 'Risk register'));
  const ranked = ['Rollout', 'Risks', 'Architecture'].sort((a, b) => fuzzyScore('ri', b) - fuzzyScore('ri', a));
  assert.equal(ranked[0], 'Risks');
});
