const test = require('node:test');
const assert = require('node:assert/strict');
const { parseText, pattern } = require('../src/docs/text');
const { formatOf, isDocument } = require('../src/docs/formats');

const outline = r => r.nodes.map(n => `${'  '.repeat(n.depth)}${n.title}`);

test('formats are known by extension, case-insensitive', () => {
  assert.equal(formatOf('a/b/Plan.PDF').id, 'pdf');
  assert.equal(formatOf('notes.markdown').id, 'md');
  assert.equal(formatOf('data.tsv').id, 'csv');
  assert.equal(formatOf('old.doc').id, 'docx');
  assert.equal(formatOf('book.xls').id, 'sheet');
  assert.equal(formatOf('server.log').id, 'txt');
  assert.equal(formatOf('image.png'), null);
  assert.ok(isDocument('x.rst') && !isDocument('Makefile'));
});

test('underlined headings: the level follows the order each underline style first appears', () => {
  const r = parseText('Project Plan\n============\n\nIntro.\n\nGoals\n-----\n\nShip.\n\nAppendix\n========\n\nMore.', 'plan.txt');
  assert.equal(r.meta.style, 'underlined');
  assert.deepEqual(outline(r), ['plan.txt', '  Project Plan', '    Goals', '  Appendix']);
  const goals = r.nodes.find(n => n.title === 'Goals');
  assert.equal(goals.body, 'Ship.');
  assert.equal(goals.lineStart, 6);
});

test('numbered headings keep their numbers and nest by depth; numbered lists are not headings', () => {
  const r = parseText('1. Introduction\nIntro text.\n\n1.1 Scope\nScope.\n\n2. Design\nText.\n\n2.1 Data\nData.\n\n3. Rollout\nGo.', 'spec.txt');
  assert.equal(r.meta.style, 'numbered');
  assert.deepEqual(outline(r).slice(1), ['  1. Introduction', '    1.1 Scope', '  2. Design', '    2.1 Data', '  3. Rollout']);
  const list = parseText('Steps:\n\n3. Mix it.\n\n1. Then this.\n\n2. And that.', 'l.txt');
  assert.notEqual(list.meta.style, 'numbered');
});

test('ALL-CAPS lines, AsciiDoc and Org headings', () => {
  assert.deepEqual(outline(parseText('OVERVIEW\nWords.\n\nREQUIREMENTS\nMore.', 'c.txt')).slice(1), ['  OVERVIEW', '  REQUIREMENTS']);
  const a = parseText('= Guide\n\nIntro.\n\n== Install\n\nRun.\n\n=== Linux\n\napt.\n\n== Use\n\nClick.', 'g.adoc', { ext: 'adoc' });
  assert.deepEqual(outline(a), ['Guide', '  Install', '    Linux', '  Use']);
  const o = parseText('* Tasks\n** Write tests  :work:\nSoon.\n* Ideas', 'todo.org', { ext: 'org' });
  assert.deepEqual(outline(o).slice(1), ['  Tasks', '    Write tests', '  Ideas']);
});

test('Markdown headings in a .txt file are read as Markdown', () => {
  const r = parseText('# Notes\n\nIntro\n\n## A\n\nText\n\n## B\n\nText', 'notes.txt');
  assert.equal(r.meta.style, 'markdown');
  assert.deepEqual(outline(r), ['Notes', '  A', '  B']);
});

test('text without headings is split into parts named by their first words', () => {
  const para = n => `${'word '.repeat(140)}end ${n}.`;
  const r = parseText([para(1), para(2), para(3), para(4)].join('\n\n'), 'essay.txt');
  assert.equal(r.meta.style, 'parts');
  assert.ok(r.warning && r.nodes.length >= 3);
  assert.ok(r.nodes.slice(1).every(n => n.title.endsWith('…') && n.body.trim()));
});

test('log files group by level and message pattern, with counts and first and last lines', () => {
  const log = [
    '2026-10-14 10:00:01 INFO Server started on port 8080',
    '2026-10-14 10:00:02 ERROR Failed to connect to db 10.0.0.5:5432 after 3 tries',
    '  at Pool.connect (pool.js:10)',
    '2026-10-14 10:00:03 ERROR Failed to connect to db 10.0.0.6:5432 after 4 tries',
    '2026-10-14 10:00:04 WARN Slow query took 1203 ms',
  ].join('\n');
  const r = parseText(log, 'app.log', { ext: 'log' });
  assert.equal(r.meta.kind, 'log');
  assert.deepEqual(r.meta.levels, { INFO: 1, ERROR: 2, WARN: 1 });
  assert.deepEqual(outline(r).slice(1, 3), ['  ERROR · 2', '    Failed to connect to db <ip> after <n> tries']);
  const err = r.nodes.find(n => n.count === 2);
  assert.match(err.body, /\*\*2×\*\* · first at line 2/);
  assert.match(err.body, /at Pool\.connect/, 'continuation lines stay with their entry');
  assert.equal(pattern('user 42 "bob" from 10.1.2.3 id 0x1f2e3d4c5b'), 'user <n> "…" from <ip> id <hex>');
});
