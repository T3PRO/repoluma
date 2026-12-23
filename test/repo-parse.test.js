const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLog, parseRefs, parseBlame, parseNameStatus, parseNumstat, tzMinutes } = require('../src/repo/parse');
const { parseProgress } = require('../src/repo/git');
const { classify, redact, webUrl } = require('../src/repo/index');
const { langOf, isGenerated, isTest } = require('../src/repo/langs');
const { measureText } = require('../src/repo/scan');

const H = c => c.repeat(40);
const rec = (h, p, an, ae, ad, ct, refs, s) => `\x1e${[h, p, an, ae, ad, ct, refs, s].join('\x1f')}`;

test('git log -z --name-status records parse into commits with file changes', () => {
  const raw = rec(H('a'), H('b'), 'Asha', 'Asha@X.io', '1700000000 +0530', '1700000100', 'HEAD -> main, tag: v1.0', 'Add parser')
    + '\nM\0src/a.js\0A\0src/new file.js\0R100\0old/x.js\0src/x.js\0\0'
    + rec(H('b'), `${H('c')} ${H('d')}`, 'Ravi', 'ravi@x.io', '1690000000 -0700', '1690000000', '', 'Merge branch') + '\0'
    + rec(H('c'), '', 'Ravi', 'ravi@x.io', '1680000000 +0000', '1680000000', '', 'Initial');
  const commits = parseLog(raw);
  assert.equal(commits.length, 3);
  assert.deepEqual(commits[0], { h: H('a'), p: [H('b')], an: 'Asha', ae: 'asha@x.io', at: 1700000000, tz: 330, ct: 1700000100, refs: 'HEAD -> main, tag: v1.0', s: 'Add parser',
    f: [['M', 'src/a.js'], ['A', 'src/new file.js'], ['R', 'src/x.js', 'old/x.js']] });
  assert.deepEqual(commits[1].p, [H('c'), H('d')]);
  assert.deepEqual(commits[1].f, []);
  assert.equal(commits[1].tz, -420);
  assert.deepEqual(commits[2].p, []);
  assert.deepEqual(parseLog('garbage\x1enot-a-sha\x1fx'), []);
  assert.equal(tzMinutes('bad'), 0);
});

test('refs split into branches with tracking, remotes and peeled tags', () => {
  const raw = [
    ['refs/heads/main', H('a'), '', '1700000000', 'origin/main', '[ahead 2, behind 1]', '*'],
    ['refs/heads/old', H('b'), '', '1600000000', 'origin/old', '[gone]', ' '],
    ['refs/remotes/origin/HEAD', H('a'), '', '0', '', '', ' '],
    ['refs/remotes/origin/main', H('a'), '', '1700000000', '', '', ' '],
    ['refs/tags/v1.0', H('e'), H('a'), '1700000000', '', '', ' '],
    ['refs/tags/v0.9', H('c'), '', '1650000000', '', '', ' '],
  ].map(r => r.join('\x1f')).join('\n');
  const refs = parseRefs(raw);
  assert.equal(refs.head, 'main');
  assert.deepEqual(refs.branches.map(b => [b.name, b.ahead, b.behind, b.gone, b.current]), [['main', 2, 1, false, true], ['old', 0, 0, true, false]]);
  assert.deepEqual(refs.remotes.map(r => r.name), ['origin/main']);
  assert.deepEqual(refs.tags.map(t => [t.name, t.sha]), [['v1.0', H('a')], ['v0.9', H('c')]]);
});

test('blame porcelain gives one entry per line with author and time', () => {
  const raw = [
    `${H('a')} 1 1 2`, 'author Asha', 'author-mail <ASHA@x.io>', 'author-time 1700000000', 'summary First', 'filename a.js', '\tconst a = 1;',
    `${H('b')} 2 2`, 'author Ravi', 'author-mail <ravi@x.io>', 'author-time 1700001000', 'summary Second', 'filename a.js', '\t\treturn a;',
  ].join('\n');
  assert.deepEqual(parseBlame(raw).map(l => [l.line, l.author, l.mail, l.time, l.summary, l.text]), [
    [1, 'Asha', 'asha@x.io', 1700000000, 'First', 'const a = 1;'],
    [2, 'Ravi', 'ravi@x.io', 1700001000, 'Second', '\treturn a;'],
  ]);
});

test('name-status and numstat with -z', () => {
  assert.deepEqual(parseNameStatus('M\0a.js\0R100\0b.js\0c.js\0D\0d.js\0'), [['M', 'a.js'], ['R', 'c.js', 'b.js'], ['D', 'd.js']]);
  const num = parseNumstat('3\t1\ta.js\0-\t-\timg.png\0\n10\t0\tsrc/b c.ts\0');
  assert.deepEqual([...num], [['a.js', [3, 1]], ['img.png', [0, 0]], ['src/b c.ts', [10, 0]]]);
});

test('clone progress lines give a phase and percentage', () => {
  assert.deepEqual(parseProgress('Receiving objects:  45% (1072/2381)\rReceiving objects:  46% (1096/2381)'), { phase: 'Receiving objects', pct: 46 });
  assert.deepEqual(parseProgress('remote: Compressing objects: 100% (12/12), done.\n'), { phase: 'Compressing objects', pct: 100 });
  assert.equal(parseProgress('Cloning into x...'), null);
});

test('sources: URLs, browser links with branch and folder, local paths, and unsafe input', () => {
  assert.deepEqual(classify('https://github.com/owner/repo'), { kind: 'remote', url: 'https://github.com/owner/repo.git', branch: null, scope: '', name: 'repo' });
  assert.deepEqual(classify('https://github.com/owner/repo/tree/dev/src/core'), { kind: 'remote', url: 'https://github.com/owner/repo.git', branch: 'dev', scope: 'src/core', name: 'repo' });
  assert.deepEqual(classify('https://github.com/owner/repo/blob/main/src/a.ts'), { kind: 'remote', url: 'https://github.com/owner/repo.git', branch: 'main', scope: 'src', name: 'repo' });
  assert.deepEqual(classify('github.com/owner/repo'), { kind: 'remote', url: 'https://github.com/owner/repo.git', branch: null, scope: '', name: 'repo' });
  assert.deepEqual(classify('https://gitlab.com/group/sub/proj/-/tree/main/lib'), { kind: 'remote', url: 'https://gitlab.com/group/sub/proj.git', branch: 'main', scope: 'lib', name: 'proj' });
  assert.equal(classify('git@github.com:owner/repo.git').name, 'repo');
  assert.equal(classify('ssh://git@host.example/x/y.git').kind, 'remote');
  assert.deepEqual(classify('~/Documents/my project'), { kind: 'local', path: '~/Documents/my project' });
  assert.ok(classify('--upload-pack=evil').error);
  assert.equal(classify('   '), null);
  assert.equal(classify('https://github.com/a/b/tree/main/../../etc').scope, '');
  assert.equal(redact('https://user:token@github.com/a/b.git'), 'https://github.com/a/b.git');
});

test('web links for commits and files on known hosts', () => {
  assert.equal(webUrl('git@github.com:owner/repo.git', { sha: 'abc' }), 'https://github.com/owner/repo/commit/abc');
  assert.equal(webUrl('https://gitlab.com/g/p.git', { path: 'src/a b.js', ref: 'main' }), 'https://gitlab.com/g/p/-/blob/main/src/a%20b.js');
  assert.equal(webUrl('https://example.com/x.git', { sha: 'abc' }), null);
  assert.equal(webUrl(null), null);
});

test('languages, generated files and tests are recognised', () => {
  assert.equal(langOf('src/App.tsx').name, 'TypeScript');
  assert.equal(langOf('Dockerfile.prod').name, 'Dockerfile');
  assert.equal(langOf('package-lock.json').name, 'Lockfile');
  assert.equal(langOf('weird.zzz').name, 'Other');
  assert.ok(isGenerated('node_modules/x/index.js') && isGenerated('static/app.min.js') && isGenerated('yarn.lock'));
  assert.ok(!isGenerated('src/build.js'));
  assert.ok(isTest('tests/test_api.py') && isTest('src/a.spec.ts') && isTest('pkg/x_test.go') && isTest('src/__tests__/a.js'));
  assert.ok(!isTest('src/contest.js') && !isTest('src/testimony.md'));
});

test('line counting handles blank lines, trailing newlines and binary data', () => {
  assert.deepEqual(measureText(Buffer.from('a\n\n  \nb // TODO fix\n')), { lines: 4, blank: 2, todo: 1 });
  assert.deepEqual(measureText(Buffer.from('one line')), { lines: 1, blank: 0, todo: 0 });
  assert.deepEqual(measureText(Buffer.from('')), { lines: 0, blank: 0, todo: 0 });
  assert.equal(measureText(Buffer.from([1, 2, 0, 3])), null);
});
