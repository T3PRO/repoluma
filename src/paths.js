// Where RepoLuma keeps its files, and the one-time move of data saved by the app under its earlier names
// (RepoAtlas in 0.5, mdgraph before that). The newest earlier name that has data wins.
const fs = require('fs');
const os = require('os');
const path = require('path');

const NAME = 'RepoLuma';
const SLUG = 'repoluma';
const OLDER = ['repoatlas', 'RepoAtlas', 'mdgraph']; // newest first

const xdg = (variable, ...fallback) => process.env[variable] || path.join(os.homedir(), ...fallback);
const dataDir = () => path.join(xdg('XDG_DATA_HOME', '.local', 'share'), SLUG); // analysis state per document
const cacheDir = () => path.join(xdg('XDG_CACHE_HOME', '.cache'), SLUG); // downloaded repositories, debug output

const exists = p => { try { fs.accessSync(p); return true; } catch { return false; } };
const firstExisting = list => list.find(exists) || null;

// Copies (or, for the large repository cache, moves) what an earlier version saved, once, and never overwrites.
// userData is Electron's profile folder for the new name; the earlier ones sit next to it.
function migrateFromOldName(userData, log = () => {}) {
  const marker = path.join(userData, '.moved-from-older-name');
  if (exists(marker)) return [];
  const moved = [];
  const copy = (from, to) => {
    if (!from || !exists(from) || exists(to)) return;
    try { fs.cpSync(from, to, { recursive: true, errorOnExist: false, force: false }); moved.push(to); } catch (e) { log(`copy ${from}: ${e.message}`); }
  };
  const oldUser = firstExisting(OLDER.map(n => path.join(path.dirname(userData), n)).filter(p => p !== userData));
  if (oldUser) {
    for (const name of ['Local Storage', 'recent.json', 'recent-repos.json', 'window-background', 'ai.json']) copy(path.join(oldUser, name), path.join(userData, name));
  }
  const share = xdg('XDG_DATA_HOME', '.local', 'share');
  copy(firstExisting(OLDER.map(n => path.join(share, n))), dataDir());
  const cache = xdg('XDG_CACHE_HOME', '.cache');
  const oldRepos = firstExisting(OLDER.map(n => path.join(cache, n, 'repos')));
  const newRepos = path.join(cacheDir(), 'repos');
  if (oldRepos && !exists(newRepos)) {
    try {
      fs.mkdirSync(cacheDir(), { recursive: true });
      fs.renameSync(oldRepos, newRepos);
      moved.push(newRepos);
    } catch (e) { log(`move ${oldRepos}: ${e.message}`); }
  }
  try { fs.mkdirSync(userData, { recursive: true }); fs.writeFileSync(marker, new Date().toISOString()); } catch {}
  return moved;
}

module.exports = { NAME, SLUG, OLDER, dataDir, cacheDir, migrateFromOldName };
