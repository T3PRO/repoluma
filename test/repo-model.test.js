const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze, couplings, fileHistory, health, versions, growth, activity, weekStart, weekOf } = require('../src/repo/model');

const DAY = 86400;
const NOW = 1_800_000_000;
const file = (path, lines, extra = {}) => ({ path, bytes: lines * 30, lines, blank: Math.floor(lines / 10), todo: 0, lang: path.endsWith('.py') ? 'Python' : 'JavaScript', color: '#fff', kind: 'code', gen: false, test: /test/.test(path), binary: false, link: false, ...extra });
let n = 0;
const sha = () => (++n).toString(16).padStart(40, '0');
// Newest first, like git log.
function history(spec) {
  const list = spec.map(([daysAgo, author, files, extra = {}]) => ({ h: sha(), p: [], an: author, ae: `${author.toLowerCase()}@x.io`, at: NOW - daysAgo * DAY, tz: 330, ct: 0, refs: '', s: `work ${daysAgo}`, f: files, ...extra }));
  for (let i = 0; i < list.length - 1; i++) if (!list[i].p.length) list[i].p = [list[i + 1].h];
  return list;
}

const files = [file('src/core.js', 900), file('src/util.js', 120), file('src/api/routes.js', 300), file('tests/core.test.js', 80), file('README.md', 40, { kind: 'docs', lang: 'Markdown' }), file('dist/bundle.js', 5000, { gen: true })];
const commits = history([
  [1, 'Asha', [['M', 'src/core.js'], ['M', 'src/util.js']]],
  [3, 'Asha', [['M', 'src/core.js'], ['M', 'src/util.js']]],
  [5, 'Ravi', [['M', 'src/core.js'], ['M', 'src/util.js'], ['M', 'tests/core.test.js']]],
  [10, 'Asha', [['M', 'src/core.js']]],
  [40, 'Asha', [['R', 'src/core.js', 'lib/core.js']]],
  [100, 'Asha', [['M', 'lib/core.js'], ['A', 'src/api/routes.js']]],
  [200, 'Asha', [['A', 'lib/core.js'], ['A', 'src/util.js'], ['A', 'tests/core.test.js'], ['A', 'README.md']]],
]);

test('history follows renames, finds change risk, coupling and ownership', () => {
  const r = analyze({ name: 'demo', files, commits, now: NOW });
  const byId = new Map(r.nodes.map(x => [x.id, x]));
  const core = byId.get('src/core.js');
  assert.equal(core.commits, 7, 'renamed file keeps the commits made under its old path');
  assert.equal(core.first, NOW - 200 * DAY);
  assert.equal(core.owner, 'asha@x.io');
  assert.equal(core.ownerName, 'Asha');
  assert.equal(core.recent, 5);
  assert.ok(core.hot && core.heat === 1, 'the big, often-changed file has high change risk');
  assert.ok(!byId.get('src/util.js').hot, 'small files are not high risk');
  assert.ok(!byId.get('dist/bundle.js').hot && byId.get('dist/bundle.js').gen, 'generated files are never high risk');
  assert.equal(r.alias['lib/core.js'], 'src/core.js');
  assert.deepEqual(r.couplings.map(c => [c.a, c.b, c.shared]), [['src/core.js', 'src/util.js', 4]]);
  assert.deepEqual(r.contributors.map(c => [c.name, c.commits]), [['Asha', 6], ['Ravi', 1]]);
  assert.equal(r.commits[0].a, 0);
});

test('tree nodes come in path order with folder totals, folders first', () => {
  const r = analyze({ name: 'demo', files, commits, now: NOW });
  assert.deepEqual(r.nodes.map(x => x.id), ['#root', 'dist', 'dist/bundle.js', 'src', 'src/api', 'src/api/routes.js', 'src/core.js', 'src/util.js', 'tests', 'tests/core.test.js', 'README.md']);
  const byId = new Map(r.nodes.map(x => [x.id, x]));
  const src = byId.get('src');
  assert.equal(src.files, 3);
  assert.equal(src.loc, (900 - 90) + (120 - 12) + (300 - 30));
  assert.equal(src.hot, 1);
  assert.equal(src.parentId, '#root');
  assert.equal(byId.get('src/api/routes.js').topicId, 'src');
  assert.equal(byId.get('dist').loc, 0, 'generated code is left out of size');
  assert.equal(byId.get('#root').commits, 7);
  assert.equal(src.commits, 7);
  assert.equal(src.topicColor, byId.get('src/core.js').topicColor);
  assert.ok(typeof src.health === 'number' && src.health >= 15 && src.health <= 100);
  assert.equal(r.stats.files, 6);
  assert.equal(r.stats.generated, 1);
  assert.equal(r.languages[0].name, 'JavaScript');
});

test('health explains its deductions and never drops below 15', () => {
  assert.deepEqual(health({ codeLoc: 0 }, { team: 1 }), { score: 100, notes: [] });
  const bad = health({ codeLoc: 5000, hot: 4, hotLoc: 4000, tests: 0, big: 5, todo: 80, commits: 50, ownerShare: 0.95 }, { team: 3 });
  assert.equal(bad.score, 23);
  assert.deepEqual(bad.notes, ['4 high-risk files', 'no tests', '5 large files', '80 TODO markers', 'knowledge silo (95% one author)']);
  assert.equal(health({ codeLoc: 9e9, hot: 99, hotLoc: 9e9, tests: 0, big: 99, todo: 9e9, commits: 99, ownerShare: 1 }, { team: 2 }).score, 23);
  const solo = health({ codeLoc: 1000, hot: 0, hotLoc: 0, tests: 2, big: 0, todo: 0, commits: 50, ownerShare: 1 }, { team: 1 });
  assert.equal(solo.score, 100, 'a one-person repo is not a knowledge silo');
});

test('couplings ignore weak and rare pairs', () => {
  const stats = new Map([['a', { commits: 10 }], ['b', { commits: 10 }], ['c', { commits: 40 }]]);
  const pairs = new Map([['a\0b', 6], ['a\0c', 5], ['b\0c', 2]]);
  assert.deepEqual(couplings(pairs, stats), [{ a: 'a', b: 'b', shared: 6, degree: 0.43 }]);
});

test('bulk commits are not counted as coupling', () => {
  const many = Array.from({ length: 30 }, (_, i) => ['M', `f${i}.js`]);
  const list = history([[1, 'A', many], [2, 'A', many], [3, 'A', many]]);
  const { pairs } = fileHistory(list, { head: new Set(list.map(c => c.h)), existing: new Set(many.map(m => m[1])), now: NOW });
  assert.equal(pairs.size, 0);
});

test('versions: each commit belongs to the first tag that contains it; newer work is unreleased', () => {
  const list = history([[1, 'A', [['M', 'a.js']]], [2, 'B', [['A', 'b.js']]], [3, 'A', [['M', 'a.js']]], [4, 'A', [['A', 'a.js']]]]);
  const tags = [{ name: 'v2', sha: list[1].h, ts: 0 }, { name: 'v1', sha: list[3].h, ts: 0 }, { name: 'elsewhere', sha: 'f'.repeat(40), ts: 0 }];
  const v = versions(list, tags, { tip: list[0].h, alias: new Map(), existing: new Set(['a.js', 'b.js']) });
  assert.deepEqual(v.map(x => [x.name, x.tag, x.commits, x.authors, x.prev, x.changed.join(',')]), [
    ['Unreleased', false, 1, 1, 'v2', 'a.js'],
    ['v2', true, 2, 2, 'v1', 'a.js,b.js'],
    ['v1', true, 1, 1, null, 'a.js'],
  ]);
  assert.deepEqual(v[1].counts, { A: 1, M: 1, D: 0, R: 0 });
});

test('growth replays adds and deletes and ends at today\'s file count', () => {
  const list = history([[0, 'A', [['D', 'x.js']]], [8, 'A', [['A', 'y.js'], ['A', 'z.js']]], [16, 'A', [['A', 'x.js']]]]);
  const g = growth(list, new Set(list.map(c => c.h)), 2);
  assert.equal(g.weeks[g.weeks.length - 1], 2);
  assert.equal(g.weeks[0], 1);
  assert.ok(g.weeks.includes(3));
  assert.equal(g.start, weekStart(weekOf(NOW - 16 * DAY)));
});

test('activity counts commits per week and fills a Monday-first punch card in local time', () => {
  const t = 1_700_000_000; // Tuesday 2023-11-14 22:13 UTC → 03:43 Wednesday at +05:30
  const a = activity([{ at: t, tz: 330 }, { at: t + 7 * DAY, tz: 0 }]);
  assert.deepEqual(a.weeks, [1, 1]);
  assert.equal(a.punch[2][3], 1, 'Wednesday 03:00 in the author\'s time zone');
  assert.equal(a.punch[1][22], 1, 'Tuesday 22:00 UTC');
  assert.deepEqual(activity([]).weeks, []);
});

test('a folder without history still analyses its files', () => {
  const r = analyze({ name: 'plain', files: [file('a.py', 10), file('b/c.py', 20)], commits: [], now: NOW });
  assert.equal(r.nodes.length, 4);
  assert.equal(r.stats.commits, 0);
  assert.deepEqual(r.versions, []);
  assert.deepEqual(r.growth.weeks, []);
});

test('the repository report covers health, modules, change risk, coupling, knowledge and local changes', () => {
  const { codebaseReport } = require('../src/repo/report');
  const r = analyze({ name: 'demo', files, commits, now: NOW });
  r.source = { git: true, input: '/x/demo', remote: 'https://github.com/a/demo.git' };
  r.head = { sha: 'a'.repeat(40), branch: 'main' };
  r.changes = [{ path: 'README.md', x: ' ', y: 'M' }];
  const md = codebaseReport(r, { now: new Date(2026, 9, 14, 9, 30) });
  assert.match(md, /^# Codebase report: demo\n\nSource: https:\/\/github.com\/a\/demo.git · Branch: main @ aaaaaaa · Generated 2026-10-14 09:30\n/);
  assert.match(md, /## Change risk[\s\S]*\| src\/core.js \| 810 \| 7 \| 2 \|/);
  assert.match(md, /\| src\/core.js \| src\/util.js \| 4 \| \d+% \|/);
  assert.match(md, /## Knowledge/);
  assert.match(md, /\| src \| 3 \| [\d,]+ \| 7 \| \d+ \| 1 high-risk file/);
  assert.match(md, /## Uncommitted changes\n\n- ` M` README.md\n$/);
  assert.ok(!/\n{3,}/.test(md));
});
