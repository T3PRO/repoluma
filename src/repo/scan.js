// Lists a project's files (respecting .gitignore when it is a git repo) and measures each one:
// size, lines, blank lines, TODO markers, language, generated/test flags. Symlinks are never followed.
const fs = require('fs');
const path = require('path');
const { runGit } = require('./git');
const { langOf, isGenerated, isTest } = require('./langs');

const MAX_FILES = 30_000;
const MAX_READ = 2 * 1024 * 1024; // larger files are listed but not read
const MAX_TOTAL_READ = 400 * 1024 * 1024;
const WALK_SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', 'target', '.cache', 'coverage', '.idea', '.gradle']);
const TODO = /\b(TODO|FIXME|HACK|XXX)\b/g;

// Paths relative to `dir`, using "/" separators.
async function listFiles({ dir, gitRoot, scope }) {
  if (gitRoot) {
    const out = await runGit(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', scope || '.'], { cwd: gitRoot, timeout: 60_000 });
    const prefix = scope ? `${scope}/` : '';
    const seen = new Set();
    for (const p of out.split('\0')) {
      if (!p || (prefix && !p.startsWith(prefix))) continue;
      seen.add(p.slice(prefix.length));
    }
    return [...seen];
  }
  const files = [];
  const walk = async rel => {
    if (files.length >= MAX_FILES + 1) return;
    let entries;
    try { entries = await fs.promises.readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!WALK_SKIP.has(e.name)) await walk(p); }
      else if (e.isFile()) files.push(p);
      if (files.length >= MAX_FILES + 1) return;
    }
  };
  await walk('');
  return files;
}

function measureText(buf) {
  const probe = buf.subarray(0, 8000);
  if (probe.includes(0)) return null; // binary
  const text = buf.toString('utf8');
  if (!text) return { lines: 0, blank: 0, todo: 0 };
  let lines = 0, blank = 0, start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text.charCodeAt(i) === 10) {
      if (i === text.length && start === i) break; // trailing newline
      lines++;
      if (!/\S/.test(text.slice(start, i))) blank++;
      start = i + 1;
    }
  }
  return { lines, blank, todo: (text.match(TODO) || []).length };
}

// Measures every listed file with a small pool of parallel reads; onProgress(done, total).
async function scanFiles(src, { onProgress } = {}) {
  const listed = await listFiles(src);
  const truncated = listed.length > MAX_FILES;
  const paths = listed.slice(0, MAX_FILES).sort();
  const files = [];
  let readTotal = 0, done = 0, next = 0;
  const one = async rel => {
    const abs = path.join(src.dir, rel);
    let st;
    try { st = await fs.promises.lstat(abs); } catch { return; }
    const lang = langOf(rel);
    const file = { path: rel, bytes: st.size, lines: 0, blank: 0, todo: 0, lang: lang.name, color: lang.color, kind: lang.kind, hl: lang.hl, gen: isGenerated(rel), test: isTest(rel), binary: false, link: false };
    if (st.isSymbolicLink()) { file.link = true; files.push(file); return; }
    if (!st.isFile()) return; // submodules and other special entries
    if (lang.kind === 'binary') file.binary = true;
    else if (st.size <= MAX_READ && readTotal + st.size <= MAX_TOTAL_READ) {
      readTotal += st.size;
      try {
        const m = measureText(await fs.promises.readFile(abs));
        if (m) Object.assign(file, m);
        else file.binary = true;
      } catch {}
    }
    files.push(file);
  };
  const worker = async () => {
    while (next < paths.length) {
      const rel = paths[next++];
      await one(rel);
      if (++done % 250 === 0) onProgress?.(done, paths.length);
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  onProgress?.(paths.length, paths.length);
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, truncated, listed: listed.length };
}

module.exports = { scanFiles, listFiles, measureText, MAX_FILES };
