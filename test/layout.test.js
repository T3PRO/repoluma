const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../src/parse');
const { visibleTree, layoutTree, layoutSky, MAX_VISIBLE, SKY } = require('../src/renderer/layout');

const { nodes } = parse('# Notes\n## First\n### Leaf\n### Branch\n#### Deep\n## Second\n### Other\n', 'notes.md');

test('detail, collapsed branches, expansion and branch isolation keep a connected hierarchy', () => {
  const shallow = visibleTree(nodes, { depth: 1 });
  assert.deepEqual(shallow.nodes.map(n => n.id), ['#root', 'first', 'second']);
  assert.equal(shallow.hidden, 4);
  const expanded = visibleTree(nodes, { depth: 1, expanded: new Set(['first']) });
  assert(expanded.nodes.some(n => n.id === 'first/branch'));
  assert(!expanded.nodes.some(n => n.id === 'first/branch/deep'));
  const collapsed = visibleTree(nodes, { depth: 6, collapsed: new Set(['first']) });
  assert(!collapsed.nodes.some(n => n.id === 'first/leaf'));
  const branch = visibleTree(nodes, { rootId: 'first/branch' });
  assert.deepEqual(branch.nodes.map(n => n.id), ['first/branch', 'first/branch/deep']);
  assert.equal(branch.links.length, 1);
  assert.equal(visibleTree(nodes, { rootId: 'gone' }).nodes.length, 0);
});

test('the map separates siblings, keeps document order and grows to the right', () => {
  const tree = visibleTree(nodes, { depth: 6 });
  const placed = layoutTree(tree);
  const byId = new Map(placed.nodes.map(n => [n.id, n]));
  for (const l of placed.links) assert(byId.get(l.target).x > byId.get(l.source).x);
  for (const a of placed.nodes) for (const b of placed.nodes) {
    if (a.id >= b.id || a.level !== b.level) continue;
    assert(Math.abs(a.y - b.y) >= 110);
  }
  assert(byId.get('first').y < byId.get('second').y);
  assert(placed.width > 0 && placed.height > 0);
  assert.deepEqual([placed.minX, placed.minY], [-125, -50]);
  assert.deepEqual(placed, layoutTree(tree));
  assert.equal(layoutTree(visibleTree([])).nodes.length, 0);
});

test('the sky makes one upward constellation per topic, side by side and without crowded stars', () => {
  const doc = parse('# Sky\n' + ['A', 'B', 'C'].map(t => `## ${t}\n` + [1, 2, 3, 4].map(i => `### ${t}${i}\n#### ${t}${i}x\n#### ${t}${i}y\n`).join('')).join(''), 'sky.md').nodes;
  const tree = visibleTree(doc, { depth: 6 });
  const sky = layoutSky(tree);
  assert.deepEqual(sky.skills.map(s => s.id), ['a', 'b', 'c']);
  assert(!sky.nodes.some(n => n.id === '#root'), 'the document itself is not a star');
  assert.equal(sky.nodes.length, doc.length - 1);
  const byId = new Map(sky.nodes.map(n => [n.id, n]));
  for (const s of sky.skills) assert.deepEqual([byId.get(s.id).x, byId.get(s.id).y], [s.x, 0]);
  for (let i = 1; i < sky.skills.length; i++) assert(sky.skills[i].left - sky.skills[i - 1].right >= SKY.gap - 1e-9);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  for (const l of sky.links) {
    const a = byId.get(l.source), b = byId.get(l.target), base = byId.get(a.base);
    assert(dist(b, base) > dist(a, base), `${l.target} lies further out than ${l.source}`);
  }
  for (const a of sky.nodes) {
    assert(a.y <= 0 && a.x >= sky.minX && a.x <= sky.minX + sky.width && a.y >= sky.minY);
    for (const b of sky.nodes) if (a.id < b.id) assert(dist(a, b) >= 60, `${a.id} and ${b.id} overlap`);
  }
  assert.deepEqual(sky, layoutSky(tree));
});

test('the sky handles single stars, isolated branches and empty trees', () => {
  const preamble = layoutSky(visibleTree(parse('just text', 'lone.md').nodes));
  assert.deepEqual(preamble.nodes.map(n => n.id), ['#preamble']);
  const empty = layoutSky(visibleTree(parse('', 'empty.md').nodes));
  assert.deepEqual(empty.nodes.map(n => n.id), ['#root']);
  assert.deepEqual(empty.skills.map(s => s.id), ['#root']);
  const branch = layoutSky(visibleTree(nodes, { rootId: 'first', depth: 6 }));
  assert.deepEqual(branch.skills.map(s => s.id), ['first']);
  assert.equal(branch.nodes.length, 4);
  assert.equal(branch.links.length, 3);
  const topicsOnly = layoutSky(visibleTree(nodes, { depth: 1 }));
  assert.deepEqual(topicsOnly.nodes.map(n => n.id), ['first', 'second']);
  assert.equal(topicsOnly.links.length, 0);
  assert.equal(layoutSky(visibleTree([])).nodes.length, 0);
});

test('large documents obey the render cap and retain access through branch isolation', () => {
  const big = parse('# Large\n' + Array.from({ length: 2000 }, (_, i) => `## Topic ${i}\n### Child\n`).join(''), 'large.md').nodes;
  const visible = visibleTree(big, { depth: 6 });
  assert.equal(visible.nodes.length, MAX_VISIBLE);
  assert.equal(visible.links.length, MAX_VISIBLE - 1);
  assert.equal(visible.hidden, big.length - MAX_VISIBLE);
  const last = visibleTree(big, { rootId: 'topic-1999' });
  assert.equal(last.nodes.length, 2);
});
