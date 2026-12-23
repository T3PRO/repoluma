// Builds a small git repository (code, documents, Django models and an SQL schema) and opens it in a hidden workspace
// window; run with REPOLUMA_SMOKE=1 and REPOLUMA_SMOKE_SCRIPT=scripts/code-check.js. Git runs without the developer's
// own settings. A document window that the check detaches docks itself back, so the round trip is tested too.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

process.env.GIT_CONFIG_GLOBAL = '/dev/null';
// EXPLAIN talks to a stand-in Claude, never to a real AI.
process.env.REPOLUMA_AI_TOOLS = 'claude';
process.env.REPOLUMA_CLAUDE = path.join(__dirname, 'fake-ai', 'claude');
process.env.GIT_CONFIG_NOSYSTEM = '1';
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'repoluma-code-smoke-'));
let clock = 1_760_000_000;
const git = (args, who = 'Asha') => {
  clock += 3 * 86400;
  execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, env: { ...process.env,
    GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: `${who.toLowerCase()}@x.io`, GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: `${who.toLowerCase()}@x.io`,
    GIT_AUTHOR_DATE: `${clock} +0530`, GIT_COMMITTER_DATE: `${clock} +0530` } });
};
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
const code = (n, name) => Array.from({ length: n }, (_, i) => `export function ${name}${i}(x) {\n  // step ${i}\n  return x + ${i};\n}\n`).join('\n');
execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q'], { cwd: repo });
write('README.md', '# Smoke\n\nA tiny project for the codebase check.\n');
write('src/core/engine.js', code(40, 'engine'));
write('src/core/parser.js', code(12, 'parse'));
write('src/ui/view.js', code(10, 'view'));
write('tests/engine.test.js', code(4, 'check'));
const fixtures = path.join(__dirname, '..', 'test', 'fixtures');
for (const rel of ['django/config/settings.py', 'django/accounts/models.py', 'django/shop/models.py']) write(rel.replace(/^django\//, 'backend/'), fs.readFileSync(path.join(fixtures, rel), 'utf8'));
write('db/schema.sql', fs.readFileSync(path.join(fixtures, 'sql/db/schema.sql'), 'utf8'));
write('docs/people.csv', fs.readFileSync(path.join(fixtures, 'docs/people.csv'), 'utf8'));
write('docs/release-notes.txt', fs.readFileSync(path.join(fixtures, 'docs/notes.txt'), 'utf8'));
git(['add', '-A']); git(['commit', '-qm', 'Initial structure']); git(['tag', 'v1.0.0']);
for (let i = 0; i < 6; i++) {
  write('src/core/engine.js', code(42 + i * 3, 'engine') + `// TODO round ${i}\n`);
  write('src/core/parser.js', code(13 + i, 'parse'));
  git(['commit', '-qam', `Tune the engine, round ${i + 1}`], i % 2 ? 'Ravi' : 'Asha');
}
git(['checkout', '-qb', 'feature/ui']);
write('src/ui/panel.js', code(8, 'panel'));
git(['add', '-A']); git(['commit', '-qm', 'Add the UI panel'], 'Mei');
git(['checkout', '-q', 'main']);
git(['merge', '-q', '--no-ff', '-m', 'Merge the UI panel', 'feature/ui']);
git(['tag', '-a', 'v1.1.0', '-m', 'UI release']);
write('src/core/engine.js', code(60, 'engine'));
git(['commit', '-qam', 'Grow the engine'], 'Ravi');
process.argv.push(repo);
process.on('exit', () => fs.rmSync(repo, { recursive: true, force: true }));
// A detached document window docks itself back after it has loaded its document.
const { app } = require('electron');
let windows = 0;
app.on('browser-window-created', (_e, win) => {
  if (++windows < 2) return;
  win.webContents.once('did-finish-load', async () => {
    for (let i = 0; i < 200; i++) { // up to 20 s: a cold start can be slow
      const ready = await win.webContents.executeJavaScript("!document.getElementById('btn-dock').hidden && document.body.classList.contains('has-doc')").catch(() => false);
      if (ready) break;
      await new Promise(r => setTimeout(r, 100));
    }
    console.log(`[smoke] detached window: ${win.getTitle()}`);
    win.webContents.executeJavaScript("document.getElementById('btn-dock').click()").catch(e => console.log(`[smoke] dock failed: ${e.message}`));
  });
});
require('../main');
