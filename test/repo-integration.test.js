// End-to-end checks against real repositories built here: local, a sub-folder, a plain folder and a partial clone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

process.env.GIT_CONFIG_GLOBAL = '/dev/null'; // keep the developer's own git settings out of these runs
process.env.GIT_CONFIG_NOSYSTEM = '1';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdgraph-repo-'));
process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
const { openRepo, commitDetails, fileDiff, fileText, blame, compare, grep } = require('../src/repo/index');
const { briefing } = require('../src/repo/explain');

const repo = path.join(tmp, 'demo');
let clock = 1_700_000_000;
function git(args, who = 'Asha') {
  clock += 86400;
  return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: repo, encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: `${who.toLowerCase()}@x.io`, GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: `${who.toLowerCase()}@x.io`,
      GIT_AUTHOR_DATE: `${clock} +0530`, GIT_COMMITTER_DATE: `${clock} +0530` },
  });
}
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
const lines = (n, word) => Array.from({ length: n }, (_, i) => `${word}(${i}); // line ${i}`).join('\n') + '\n';

test.before(() => {
  fs.mkdirSync(repo);
  execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q'], { cwd: repo });
  write('src/app.js', lines(60, 'start'));
  write('src/util.js', lines(10, 'help'));
  write('README.md', '# Demo\n\nA small project.\n');
  write('tests/app.test.js', lines(8, 'check'));
  git(['add', '-A']); git(['commit', '-qm', 'Initial commit']);
  git(['tag', 'v0.1.0']);
  write('src/app.js', lines(70, 'start') + '// TODO tidy\n');
  write('src/util.js', lines(12, 'help'));
  git(['commit', '-qam', 'Grow the app']);
  fs.mkdirSync(path.join(repo, 'src/helpers'));
  git(['mv', 'src/util.js', 'src/helpers/util.js']); git(['commit', '-qm', 'Move util into helpers']);
  git(['checkout', '-qb', 'feature']);
  write('src/feature.js', lines(20, 'feature'));
  git(['add', '-A']); git(['commit', '-qm', 'Add feature'], 'Ravi');
  git(['checkout', '-q', 'main']);
  git(['merge', '-q', '--no-ff', '-m', 'Merge feature', 'feature']);
  git(['tag', '-a', 'v0.2.0', '-m', 'Second release']);
  write('src/app.js', lines(75, 'start') + '// TODO tidy\n');
  git(['commit', '-qam', 'Polish the app'], 'Ravi');
  write('README.md', '# Demo\n\nChanged locally.\n');
  write('notes.txt', 'scratch\n');
  fs.symlinkSync('/etc/hostname', path.join(repo, 'link-out'));
});
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('a local repository: files, history, refs, versions, renames and working changes', async () => {
  const phases = [];
  const session = await openRepo(repo, { onProgress: p => phases.push(p.phase) });
  const d = session.data;
  assert.ok(['scan', 'history', 'analyze'].every(p => phases.includes(p)));
  assert.equal(d.source.kind, 'local');
  assert.equal(d.source.git, true);
  assert.equal(d.head.branch, 'main');
  assert.equal(d.head.subject, 'Polish the app');
  assert.equal(d.commits.length, 6);
  assert.equal(d.commits.filter(c => c.head).length, 6);
  assert.deepEqual(d.refs.branches.map(b => b.name).sort(), ['feature', 'main']);
  assert.deepEqual(d.refs.tags.map(t => t.name).sort(), ['v0.1.0', 'v0.2.0']);
  assert.deepEqual(d.versions.map(v => [v.name, v.commits]), [['Unreleased', 1], ['v0.2.0', 4], ['v0.1.0', 1]]);
  assert.equal(d.alias['src/util.js'], 'src/helpers/util.js');
  const byId = new Map(d.nodes.map(n => [n.id, n]));
  const util = byId.get('src/helpers/util.js');
  assert.equal(util.commits, 3, 'the moved file keeps its history');
  assert.equal(byId.get('src/app.js').todo, 1);
  assert.equal(byId.get('src/app.js').authors, 2);
  assert.ok(byId.has('notes.txt'), 'untracked files that are not ignored are listed');
  assert.ok(byId.get('link-out').link, 'symlinks are listed but never followed');
  assert.deepEqual(d.changes.map(c => [c.path, c.x + c.y]).sort(), [['README.md', ' M'], ['link-out', '??'], ['notes.txt', '??']]);
  assert.deepEqual(d.contributors.map(c => [c.name, c.commits]), [['Asha', 4], ['Ravi', 2]]);
  assert.equal(d.stats.tests, 1);
  assert.ok(d.activity.weeks.reduce((a, b) => a + b, 0) === 6);

  const merge = d.commits.find(c => c.p.length === 2);
  const details = await commitDetails(session, merge.h);
  assert.equal(details.message, 'Merge feature');
  assert.deepEqual(details.files.map(f => [f.st, f.path, f.add]), [['A', 'src/feature.js', 20]]);
  const grow = d.commits.find(c => c.s === 'Grow the app');
  const diff = await fileDiff(session, grow.h, 'src/app.js');
  assert.match(diff, /^\+\/\/ TODO tidy$/m);
  assert.match(diff, /^@@ /m);
  assert.equal((await fileText(session, 'src/app.js')).text.split('\n').length, 77);
  assert.equal((await fileText(session, 'src/app.js', 'v0.1.0')).text.split('\n').length, 61);
  assert.deepEqual(await fileText(session, 'link-out'), { text: '', binary: true, size: fs.lstatSync(path.join(repo, 'link-out')).size });
  const who = await blame(session, 'src/app.js');
  assert.equal(who.length, 76);
  assert.deepEqual([...new Set(who.map(l => l.author))].sort(), ['Asha', 'Ravi']);
  const changed = await compare(session, 'v0.1.0', 'v0.2.0');
  assert.deepEqual(changed.map(c => [c.st, c.path, c.old || '']).sort(), [['A', 'src/feature.js', ''], ['M', 'src/app.js', ''], ['R', 'src/helpers/util.js', 'src/util.js']]);

  await assert.rejects(commitDetails(session, '--output=/tmp/x'), /Bad commit/);
  await assert.rejects(fileText(session, '../../etc/passwd'), /Bad path/);
  await assert.rejects(fileText(session, 'src/app.js', '--evil'), /Bad revision/);
  await assert.rejects(blame(session, 'not/listed.js'), /Bad path/);
  await assert.rejects(fileDiff(session, grow.h, '-x'), /Bad diff/);
});

test('a sub-folder of a repository is analysed with its own paths and connected history', async () => {
  const { data } = await openRepo(path.join(repo, 'src'));
  assert.equal(data.source.scope, 'src');
  assert.ok(data.nodes.some(n => n.id === 'helpers/util.js') && !data.nodes.some(n => n.id === 'README.md'));
  assert.equal(data.commits.length, 5);
  assert.ok(data.commits.every(c => c.f.every(([, p]) => !p.startsWith('src/'))));
  const byH = new Set(data.commits.map(c => c.h));
  assert.ok(data.commits.slice(0, -1).every(c => c.p.some(p => byH.has(p))), 'parents are rewritten to the previous commit in the folder');
  assert.equal(data.alias['util.js'], 'helpers/util.js');
});

test('a plain folder without git still gets a structure analysis', async () => {
  const plain = path.join(tmp, 'plain');
  fs.mkdirSync(path.join(plain, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(plain, 'lib/a.py'), 'print(1)\n');
  fs.mkdirSync(path.join(plain, 'node_modules/x'), { recursive: true });
  fs.writeFileSync(path.join(plain, 'node_modules/x/i.js'), 'x\n');
  const { data } = await openRepo(plain);
  assert.equal(data.source.git, false);
  assert.equal(data.head, null);
  assert.deepEqual(data.nodes.map(n => n.id), ['#root', 'lib', 'lib/a.py']);
  assert.ok(data.notices.some(n => /not a Git repository/.test(n)));
});

test('a Git URL is downloaded as a partial clone into the cache and updated on the next open', async () => {
  const bare = path.join(tmp, 'remote.git');
  execFileSync('git', ['clone', '-q', '--bare', repo, bare]);
  execFileSync('git', ['config', 'uploadpack.allowFilter', 'true'], { cwd: bare });
  const phases = [];
  const first = await openRepo(`file://${bare}`, { onProgress: p => phases.push(p.phase) });
  assert.ok(phases.includes('clone') && phases.includes('checkout'));
  assert.equal(first.data.source.kind, 'remote');
  assert.equal(first.data.source.partial, true);
  assert.equal(first.data.head.subject, 'Polish the app');
  assert.ok(first.src.gitRoot.startsWith(process.env.XDG_CACHE_HOME));
  assert.equal(first.data.nodes.filter(n => n.kind === 'file').length, 5, 'only committed files exist in a clone');
  const again = [];
  const second = await openRepo(`file://${bare}`, { onProgress: p => again.push(p.phase) });
  assert.ok(again.includes('fetch') && !again.includes('clone'));
  assert.deepEqual(second.data.notices, []);
  const details = await commitDetails(second, second.data.head.sha);
  assert.equal(details.files[0].add, undefined, 'line counts are skipped for partial clones');
  await assert.rejects(openRepo('file:///nonexistent/repo.git'), /Couldn't download/);
});

test('code search finds text with git grep, case-insensitively, by regex, and in plain folders', async () => {
  const session = await openRepo(repo);
  const todo = await grep(session, 'todo TIDY');
  assert.deepEqual(todo.matches.map(m => [m.path, m.line]), [['src/app.js', 76]]);
  assert.equal(todo.matches[0].text, '// TODO tidy');
  assert.equal((await grep(session, 'TODO tidy', { ignoreCase: false })).matches.length, 1);
  assert.equal((await grep(session, 'todo tidy', { ignoreCase: false })).matches.length, 0);
  assert.equal((await grep(session, '^help\\([0-9]+\\)', { regex: true })).matches.length, 12);
  assert.ok((await grep(session, 'scratch')).matches.some(m => m.path === 'notes.txt'), 'untracked files are searched');
  assert.deepEqual(await grep(session, 'nothing-like-this-anywhere'), { matches: [], truncated: false });
  await assert.rejects(grep(session, '   '), /Enter something/);
  const sub = await openRepo(path.join(repo, 'src'));
  assert.deepEqual((await grep(sub, 'TODO')).matches.map(m => m.path), ['app.js'], 'paths stay relative to the opened folder');
  const plain = path.join(tmp, 'plain-grep');
  fs.mkdirSync(plain);
  fs.writeFileSync(path.join(plain, 'a.txt'), 'alpha\nBeta gamma\n');
  const p = await openRepo(plain);
  assert.deepEqual((await grep(p, 'beta')).matches, [{ path: 'a.txt', line: 2, text: 'Beta gamma' }]);
  await assert.rejects(grep(p, '([', { regex: true }), /not a valid regular expression/);
});

test('the Claude briefing carries the file text or the folder outline, never more than asked', async () => {
  const session = await openRepo(repo);
  const read = rel => fs.readFileSync(path.join(repo, rel), 'utf8');
  const file = briefing(session, 'src/app.js', read);
  assert.match(file, /^Repository: demo\nPath: src\/app.js\nLanguage: JavaScript · Lines: 76 · Commits: 3 by 2 people/);
  assert.match(file, /<file>\nstart\(0\);/);
  const dir = briefing(session, 'src', read);
  assert.match(dir, /\(folder\)/);
  assert.match(dir, /^Repository: demo\nPath: src \(folder\)\nLines: 108 · Commits: 5 by 2 people · 1 high-risk file inside · Health 70: 1 high-risk file\n/);
  assert.match(dir, /<contents>\nhelpers\/  \(1 files, 12 lines\)\napp.js  \(JavaScript, 76 lines, high change risk\)\nfeature.js/);
  assert.throws(() => briefing(session, 'nope.js', read), /Unknown/);
});
