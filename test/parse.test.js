const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parse } = require('../src/parse');

// Every line 1..N must belong to exactly one node.
function assertCoverage(src, nodes) {
  const n = src.replace(/\r\n?/g, '\n').split('\n').length;
  const count = new Array(n + 1).fill(0);
  for (const node of nodes) for (let l = node.lineStart; l <= node.lineEnd; l++) count[l]++;
  assert.deepEqual(count.slice(1), new Array(n).fill(1), 'each line owned exactly once');
}
const ids = src => parse(src, 'doc.md').nodes.map(n => n.id);

const PLAN = '# Plan\nintro\n\n## Goals\ng\n### Sub\ns\n## Risks\nr\n';

test('builds the heading tree under a single-H1 root', () => {
  const { nodes, warning } = parse(PLAN, 'doc.md');
  assert.equal(warning, null);
  assert.deepEqual(nodes.map(n => n.id), ['#root', 'goals', 'goals/sub', 'risks']);
  const by = Object.fromEntries(nodes.map(n => [n.id, n]));
  assert.equal(by['#root'].title, 'Plan');
  assert.equal(by['#root'].body, '# Plan\nintro\n');
  assert.equal(by['goals/sub'].parentId, 'goals');
  assert.equal(by['goals/sub'].topicId, 'goals');
  assert.equal(by['goals/sub'].depth, 2);
  assert.equal(by['risks'].body, '## Risks\nr\n');
  assert.equal(by['risks'].words, 3);
  assertCoverage(PLAN, nodes);
});

test('ids stay stable when body text changes', () => {
  assert.deepEqual(ids(PLAN), ids(PLAN.replace('intro', 'a much longer intro\n\nparagraph').replace('\ns\n', '\nchanged\n')));
});

test('duplicate slugs get -2, -3 and never collide', () => {
  assert.deepEqual(ids('## A\n## A\n## A 2\n'), ['#root', 'a', 'a-2', 'a-2-2']);
  assert.deepEqual(ids('## A\n### Risks\n## B\n### Risks\n'), ['#root', 'a', 'a/risks', 'b', 'b/risks']);
});

test('# inside fenced code is not a heading', () => {
  const src = '## Real\n```\n# not a heading\n```\n';
  const { nodes } = parse(src, 'doc.md');
  assert.deepEqual(nodes.map(n => n.id), ['#root', 'real']);
  assertCoverage(src, nodes);
});

test('text before the first heading becomes a preamble node', () => {
  const src = 'note\n\n## A\nx';
  const { nodes } = parse(src, 'doc.md');
  assert.deepEqual(nodes.map(n => n.id), ['#root', '#preamble', 'a']);
  assert.equal(nodes[0].title, 'doc.md');
  assert.ok(nodes[0].lineStart > nodes[0].lineEnd, 'root owns no lines');
  assert.equal(nodes[1].body, 'note\n');
  assertCoverage(src, nodes);
});

test('blank leading lines belong to root, no preamble', () => {
  const src = '\n\n## A\n';
  assert.deepEqual(ids(src), ['#root', 'a']);
  assertCoverage(src, parse(src, 'doc.md').nodes);
});

test('a doc with no headings is root + preamble', () => {
  const src = 'just\nsome notes';
  const { nodes } = parse(src, 'doc.md');
  assert.deepEqual(nodes.map(n => n.id), ['#root', '#preamble']);
  assertCoverage(src, nodes);
});

test('setext headings count', () => {
  const src = 'Title\n=====\n\nSub\n---\ntext';
  const { nodes } = parse(src, 'doc.md');
  assert.deepEqual(nodes.map(n => n.id), ['#root', 'sub']);
  assert.equal(nodes[0].title, 'Title');
  assertCoverage(src, nodes);
});

test('several H1s: root is the file name and H1s are topics', () => {
  const { nodes } = parse('# One\n# Two\n', 'doc.md');
  assert.deepEqual(nodes.map(n => [n.id, n.depth, n.parentId]), [['#root', 0, null], ['one', 1, '#root'], ['two', 1, '#root']]);
  assert.equal(nodes[0].title, 'doc.md');
});

test('empty file is just the root', () => {
  const { nodes } = parse('', 'doc.md');
  assert.deepEqual(nodes.map(n => n.id), ['#root']);
  assertCoverage('', nodes);
});

test('YAML front matter is not mistaken for a setext heading', () => {
  const src = '---\ntitle: x\nowner: me\n---\n# T\n## A\n';
  const { nodes } = parse(src, 'doc.md');
  assert.deepEqual(nodes.map(n => n.id), ['#root', 'a']);
  assert.equal(nodes[0].title, 'T');
  assert.match(nodes[0].body, /^---\ntitle: x/);
  assertCoverage(src, nodes);
});

test('CRLF input is normalised', () => {
  const src = '# T\r\n## A\r\nx';
  const { nodes } = parse(src, 'doc.md');
  assert.deepEqual(nodes.map(n => n.id), ['#root', 'a']);
  assert.equal(nodes[1].body, '## A\nx');
  assertCoverage(src, nodes);
});

test('titles are plain text; slugs keep unicode letters', () => {
  const { nodes } = parse('## **Bold** `code` [link](http://x)\n## Décisions\n## निर्णय\n', 'doc.md');
  assert.equal(nodes[1].title, 'Bold code link');
  assert.deepEqual(nodes.slice(1).map(n => n.id), ['bold-code-link', 'décisions', 'निर्णय']);
});

test('every markdown file in the repo is fully covered', () => {
  const root = path.join(__dirname, '..');
  const files = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.md')) files.push(p);
    }
  };
  walk(root);
  assert.ok(files.length > 0);
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    const { nodes, warning } = parse(src, path.basename(f));
    assert.equal(warning, null, f);
    assertCoverage(src, nodes);
  }
});
