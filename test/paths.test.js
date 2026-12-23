const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'repoluma-paths-'));
  process.env.XDG_DATA_HOME = path.join(home, 'share');
  process.env.XDG_CACHE_HOME = path.join(home, 'cache');
  delete require.cache[require.resolve('../src/paths')];
  const put = (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
  return { home, config: path.join(home, 'config'), put, ...require('../src/paths') };
}

test('data saved under the RepoAtlas name moves over once, and is never overwritten', () => {
  const { home, config, put, migrateFromOldName, dataDir, cacheDir, NAME } = setup();
  assert.equal(NAME, 'RepoLuma');
  put(path.join(config, 'repoatlas', 'recent.json'), '["/a.md"]');
  put(path.join(config, 'repoatlas', 'ai.json'), '{"enabled":true}');
  put(path.join(config, 'repoatlas', 'Local Storage', 'leveldb', '000003.log'), 'prefs');
  put(path.join(config, 'mdgraph', 'recent.json'), '["/older.md"]');
  put(path.join(home, 'share', 'repoatlas', 'abc.json'), '{}');
  put(path.join(home, 'cache', 'repoatlas', 'repos', 'demo', 'HEAD'), 'ref');
  const userData = path.join(config, 'repoluma');
  const moved = migrateFromOldName(userData);
  assert.equal(moved.length, 5);
  assert.equal(fs.readFileSync(path.join(userData, 'recent.json'), 'utf8'), '["/a.md"]', 'the newest earlier name wins');
  assert.equal(fs.readFileSync(path.join(userData, 'ai.json'), 'utf8'), '{"enabled":true}');
  assert.ok(fs.existsSync(path.join(userData, 'Local Storage', 'leveldb', '000003.log')), 'settings and theme come along');
  assert.ok(fs.existsSync(path.join(dataDir(), 'abc.json')), 'document answers come along');
  assert.ok(fs.existsSync(path.join(cacheDir(), 'repos', 'demo', 'HEAD')) && !fs.existsSync(path.join(home, 'cache', 'repoatlas', 'repos')), 'downloaded repositories are moved, not copied');
  assert.ok(fs.existsSync(path.join(config, 'repoatlas', 'recent.json')), 'the old profile is left in place');
  fs.writeFileSync(path.join(userData, 'recent.json'), '["/new.md"]');
  assert.deepEqual(migrateFromOldName(userData), [], 'only once');
  assert.equal(fs.readFileSync(path.join(userData, 'recent.json'), 'utf8'), '["/new.md"]');
});

test('a profile from before RepoAtlas (mdgraph) still moves over', () => {
  const { home, config, put, migrateFromOldName, dataDir, cacheDir } = setup();
  put(path.join(config, 'mdgraph', 'recent.json'), '["/a.md"]');
  put(path.join(home, 'share', 'mdgraph', 'abc.json'), '{}');
  put(path.join(home, 'cache', 'mdgraph', 'repos', 'demo', 'HEAD'), 'ref');
  const userData = path.join(config, 'RepoLuma');
  assert.equal(migrateFromOldName(userData).length, 3);
  assert.equal(fs.readFileSync(path.join(userData, 'recent.json'), 'utf8'), '["/a.md"]');
  assert.ok(fs.existsSync(path.join(dataDir(), 'abc.json')));
  assert.ok(fs.existsSync(path.join(cacheDir(), 'repos', 'demo', 'HEAD')));
  assert.match(dataDir(), /repoluma$/);
  assert.match(cacheDir(), /repoluma$/);
});

test('a new user with no earlier data gets nothing moved', () => {
  const { config, migrateFromOldName } = setup();
  assert.deepEqual(migrateFromOldName(path.join(config, 'repoluma')), []);
});
