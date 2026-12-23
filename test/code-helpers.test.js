const test = require('node:test');
const assert = require('node:assert/strict');
const { ago, day, num, bytes, plural, pct, shortSha, initials } = require('../src/renderer/code/format');
const { layoutLanes } = require('../src/renderer/code/lanes');
const { squarify, cityLayout } = require('../src/renderer/code/citylayout');

test('formatting: relative times, dates, compact numbers and sizes', () => {
  const now = 1_800_000_000;
  assert.equal(ago(now - 30, now), 'just now');
  assert.equal(ago(now - 3 * 86400, now), '3 days ago');
  assert.equal(ago(now - 86400, now), '1 day ago');
  assert.equal(ago(now - 400 * 86400, now), '1 year ago');
  assert.equal(ago(now + 7200, now), 'in 2 hours');
  assert.equal(ago(0, now), 'never');
  assert.match(day(now), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(day(now, true), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(day(0), '—');
  assert.deepEqual([num(999), num(1234), num(12345), num(2_500_000), num(NaN)], ['999', '1.2k', '12k', '2.5M', '0']);
  assert.deepEqual([bytes(0), bytes(900), bytes(2048), bytes(5 * 1048576)], ['0 B', '900 B', '2.0 KB', '5.0 MB']);
  assert.equal(plural(1, 'file'), '1 file');
  assert.equal(plural(3, 'person', 'people'), '3 people');
  assert.equal(pct(0.456), '46%');
  assert.equal(shortSha('abcdef1234'), 'abcdef1');
  assert.deepEqual([initials('Asha Rao'), initials('dev-bot'), initials(''), initials('Élise')], ['AR', 'DB', '?', 'ÉL']);
});

const C = (h, ...p) => ({ h, p });

test('lanes: a straight history stays in one column', () => {
  const { rows, width } = layoutLanes([C('c', 'b'), C('b', 'a'), C('a')]);
  assert.equal(width, 1);
  assert.deepEqual(rows.map(r => r.col), [0, 0, 0]);
  assert.equal(rows[0].tip, true);
  assert.deepEqual(rows[2].below, []);
});

test('lanes: a merge forks into a second lane and the branch joins back at its base', () => {
  // m merges f into b; f branched from a.
  const { rows, width } = layoutLanes([C('m', 'b', 'f'), C('f', 'a'), C('b', 'a'), C('a')]);
  assert.equal(width, 2);
  assert.deepEqual(rows[0], { col: 0, tip: true, above: [], below: [true, true], joins: [], forks: [1], merge: true });
  assert.equal(rows[1].col, 1, 'the merged branch runs in its own lane');
  assert.equal(rows[2].col, 0);
  assert.deepEqual(rows[2].below, [true, true]);
  assert.deepEqual(rows[3].joins, [1], 'both lanes meet at the common ancestor');
  assert.equal(rows[3].col, 0);
});

test('lanes: separate branch tips get their own columns and missing parents end lanes', () => {
  const { rows } = layoutLanes([C('x', 'gone'), C('y', 'z'), C('z')]);
  assert.deepEqual(rows.map(r => [r.col, r.tip]), [[0, true], [1, true], [1, false]]);
});

test('squarify fills the rectangle with plots proportional to weight', () => {
  const plots = squarify([{ weight: 6 }, { weight: 3 }, { weight: 1 }, { weight: 0 }], { x: 0, y: 0, w: 10, h: 10 });
  assert.equal(plots.length, 3);
  const area = plots.reduce((s, p) => s + p.w * p.h, 0);
  assert.ok(Math.abs(area - 100) < 1e-9);
  assert.ok(Math.abs(plots[0].w * plots[0].h - 60) < 1e-9);
  assert.deepEqual(squarify([], { x: 0, y: 0, w: 1, h: 1 }), []);
});

test('the city layout nests districts and never overlaps neighbours', () => {
  const nodes = [{ id: '#root', kind: 'dir', parentId: null }];
  for (let d = 0; d < 4; d++) {
    nodes.push({ id: `d${d}`, kind: 'dir', parentId: '#root' });
    for (let f = 0; f < 6; f++) nodes.push({ id: `d${d}/f${f}`, kind: 'file', parentId: `d${d}`, loc: (d + 1) * (f + 1) * 40 });
  }
  nodes.push({ id: 'top.js', kind: 'file', parentId: '#root', loc: 10 });
  const rects = cityLayout(nodes, '#root', { size: 1000 });
  assert.equal(rects.size, nodes.length);
  const inside = (a, b) => a.x >= b.x - 1e-6 && a.y >= b.y - 1e-6 && a.x + a.w <= b.x + b.w + 1e-6 && a.y + a.h <= b.y + b.h + 1e-6;
  for (const n of nodes) if (n.parentId) assert.ok(inside(rects.get(n.id), rects.get(n.parentId)), `${n.id} inside its district`);
  const overlap = (a, b) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;
  const siblings = nodes.filter(n => n.parentId === 'd2').map(n => rects.get(n.id));
  for (let i = 0; i < siblings.length; i++) for (let j = i + 1; j < siblings.length; j++) assert.ok(!overlap(siblings[i], siblings[j]));
  assert.equal(rects.get('d1/f0').depth, 2);
  assert.deepEqual(cityLayout(nodes, 'd3').get('d3'), { x: 0, y: 0, w: 1000, h: 1000, depth: 0 });
  assert.equal(cityLayout(nodes, 'missing').size, 0);
});

test('the code lens turns analysis numbers into tiers, colours, labels, health and perk cards', () => {
  const { createCodeLens, MODES } = require('../src/renderer/code/lens');
  const now = 1_800_000_000, DAY = 86400;
  const nodes = [
    { id: '#root', kind: 'dir', title: 'repo', path: '', parentId: null, files: 3, loc: 900, commits: 12, recent: 6, health: 70, hot: 1, heat: 1, authors: 2, last: now - DAY, topicColor: '#d8f6ff', langs: { Go: 800, Python: 100 } },
    { id: 'src', kind: 'dir', title: 'src', path: 'src', parentId: '#root', files: 2, loc: 850, commits: 10, recent: 6, health: 62, healthNotes: ['1 high-risk file'], hot: 1, heat: 1, authors: 2, last: now - DAY, topicColor: '#3fd8ff', langs: { Go: 800, Python: 50 } },
    { id: 'src/a.go', kind: 'file', title: 'a.go', path: 'src/a.go', parentId: 'src', lang: 'Go', color: '#00add8', loc: 800, commits: 9, recent: 6, hot: true, heat: 1, authors: 2, owner: 'x@y', ownerName: 'Asha', ownerShare: 0.75, last: now - DAY, topicColor: '#3fd8ff' },
    { id: 'src/b.py', kind: 'file', title: 'b.py', path: 'src/b.py', parentId: 'src', lang: 'Python', color: '#4b8bd6', loc: 50, commits: 1, recent: 0, hot: false, heat: 0.2, authors: 1, last: now - 400 * DAY, topicColor: '#3fd8ff' },
    { id: 'notes.txt', kind: 'file', title: 'notes.txt', path: 'notes.txt', parentId: '#root', lang: 'Text', color: '#9aa8b3', loc: 50, commits: 0, recent: 0, heat: 0, authors: 0, last: 0, topicColor: '#a58bff' },
  ];
  const repo = { name: 'repo', health: { score: 70 }, stats: { hot: 1, commits: 12, contributors: 2, files: 3 }, source: { git: true }, languages: [{ name: 'Go', color: '#00add8' }, { name: 'Python', color: '#4b8bd6' }],
    couplings: [{ a: 'src/a.go', b: 'src/b.py', shared: 4, degree: 0.5 }, { a: 'src/a.go', b: 'gone.go', shared: 9, degree: 0.9 }] };
  const lens = createCodeLens(nodes, { repo, colorBy: 'activity', now });
  assert.deepEqual(['src/a.go', 'src/b.py', 'notes.txt'].map(lens.tone), ['green', 'red', 'grey']);
  assert.equal(lens.led('src/a.go'), MODES.activity.legend[0][1]);
  assert.ok(lens.ember('src/a.go') && lens.ember('src') && !lens.ember('src/b.py'));
  assert.equal(lens.meta(nodes[2]), 'GO · 800 LOC · 9 COMMITS');
  assert.equal(lens.meta(nodes[1]), '2 FILES · 850 LOC · 10 COMMITS');
  assert.deepEqual(lens.skill('src'), { level: 62, completion: (62 - 15) / 85 });
  assert.equal(lens.skill('src/a.go').level, 65, 'a file with high change risk loses health');
  assert.equal(lens.skill('#root').level, 70);
  assert.equal(lens.perk('src/a.go').state, 'HIGH CHANGE RISK');
  assert.match(lens.perk('src/a.go').desc, /9 commits by 2 people · changed 1 day ago · Asha 75%/);
  assert.equal(lens.perk('src').req, 'Top level');
  assert.equal(lens.perk('src/b.py').req, 'In src');
  assert.equal(lens.hud().right, '12 commits · 2 people');
  assert.deepEqual(lens.links().map(l => [l.from, l.to]), [['src/a.go', 'src/b.py']], 'links to files outside the tree are dropped');
  assert.equal(lens.tint('src/a.go'), null);
  const hot = createCodeLens(nodes, { repo, colorBy: 'risk', now });
  assert.deepEqual(['src/a.go', 'src/b.py', 'notes.txt'].map(hot.tone), ['green', 'red', 'grey']);
  const age = createCodeLens(nodes, { repo, colorBy: 'age', now });
  assert.deepEqual(['src/a.go', 'src/b.py', 'notes.txt'].map(age.tone), ['green', 'red', 'grey']);
  const own = createCodeLens(nodes, { repo, colorBy: 'owners', now });
  assert.deepEqual(['src/a.go', 'src/b.py', 'notes.txt'].map(own.tone), ['amber', 'red', 'grey']);
  const lang = createCodeLens(nodes, { repo, colorBy: 'language', now });
  assert.equal(lang.led('src/b.py'), '#4b8bd6');
  assert.equal(lang.led('src'), '#00add8', 'a folder takes its main language colour');
  assert.equal(lang.tint('src/b.py'), '#4b8bd6');
  assert.deepEqual(lang.legend()[0], ['#00add8', 'Go']);
  assert.equal(createCodeLens(nodes, { repo, colorBy: 'nonsense', now }).mode, 'activity');
});
