// Codebase sessions: resolve a folder or Git URL, download remote repos into a cache, scan, read history,
// analyze, and answer on-demand questions (commit details, diffs, file text, blame, version compare).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { runGit, parseProgress } = require('./git');
const { scanFiles } = require('./scan');
const { LOG_ARGS, REF_FORMAT, parseLog, parseRefs, parseBlame, parseNameStatus, parseNumstat } = require('./parse');
const { analyze } = require('./model');
const { webUrl } = require('./web');
const { detectStack, isManifest } = require('./stack');

const MAX_COMMITS = 20_000;
const MAX_TEXT = 1536 * 1024;
const sha1 = s => crypto.createHash('sha1').update(s).digest('hex');
const cacheRoot = () => path.join(require('../paths').cacheDir(), 'repos');
const expandHome = p => (p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p);

// "https://user:token@host/x" → "https://host/x", for anything shown or remembered.
const redact = url => String(url).replace(/^([a-z+]+:\/\/)[^@/]+@/i, '$1');

// Decides whether the input is a remote Git URL or a local folder. Browser links to a GitHub or GitLab
// folder ("…/tree/main/src") become the repository URL plus a branch and a folder scope.
function classify(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  if (s.startsWith('-')) return { error: 'A source cannot start with "-".' };
  const short = /^(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)\/[\w.-]+\/[\w.-]+(\/.*)?$/i.test(s);
  const remote = short || /^(https?|ssh|git|file):\/\//i.test(s) || /^[\w.-]+@[\w.-]+:[\w./~-]+$/.test(s);
  if (!remote) return { kind: 'local', path: s };
  let url = short ? `https://${s}` : s, branch = null, scope = '';
  const web = /^(https?:\/\/(?:www\.)?(?:github\.com|codeberg\.org)\/[^/]+\/[^/#?]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/#?]+)(?:\/([^#?]*))?)?\/?(?:[#?].*)?$/i.exec(url);
  const lab = /^(https?:\/\/[^/]*gitlab[^/]*\/.+?)(?:\.git)?\/-\/(?:tree|blob)\/([^/#?]+)(?:\/([^#?]*))?\/?(?:[#?].*)?$/i.exec(url);
  const m = lab || web;
  if (m) {
    url = `${m[1]}.git`;
    branch = m[2] ? decodeURIComponent(m[2]) : null;
    scope = m[3] ? decodeURIComponent(m[3]).replace(/\/+$/, '') : '';
    if (/\/blob\//.test(s)) scope = scope.includes('/') ? scope.slice(0, scope.lastIndexOf('/')) : '';
  }
  if (branch && !/^[\w./-]+$/.test(branch)) branch = null;
  if (scope && (scope.split('/').includes('..') || scope.startsWith('/'))) scope = '';
  const name = url.replace(/[#?].*$/, '').replace(/\/+$/, '').replace(/\.git$/i, '').split(/[/:]/).pop() || 'repository';
  return { kind: 'remote', url, branch, scope, name };
}

const slug = s => String(s).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'repo';

// Clones (partial: commits and trees now, file contents only when needed) or updates the cached copy.
async function syncRemote(src, { onProgress, notices }) {
  const root = cacheRoot();
  const dir = path.join(root, `${slug(src.name)}-${sha1(`${src.url}#${src.branch || ''}`).slice(0, 10)}`);
  const progress = phase => text => {
    const p = parseProgress(text);
    if (p) onProgress?.({ phase, label: p.phase, pct: p.pct });
  };
  if (!fs.existsSync(path.join(dir, '.git'))) {
    fs.mkdirSync(root, { recursive: true });
    const tmp = `${dir}.partial-${process.pid}`;
    fs.rmSync(tmp, { recursive: true, force: true });
    onProgress?.({ phase: 'clone', label: 'Connecting', pct: 0 });
    try {
      await runGit(['clone', '--filter=blob:none', '--no-checkout', '--progress', ...(src.branch ? ['--branch', src.branch] : []), '--', src.url, tmp],
        { timeout: 30 * 60_000, onStderr: progress('clone') });
    } catch (e) {
      fs.rmSync(tmp, { recursive: true, force: true });
      throw new Error(`Couldn't download ${redact(src.url)}: ${e.message}`);
    }
    fs.renameSync(tmp, dir);
    onProgress?.({ phase: 'checkout', label: 'Fetching files', pct: 0 });
    await runGit(['checkout', '-q', '--progress'], { cwd: dir, timeout: 30 * 60_000, onStderr: progress('checkout') });
  } else {
    onProgress?.({ phase: 'fetch', label: 'Checking for updates', pct: 0 });
    try {
      await runGit(['fetch', '--prune', '--tags', '--force', '--progress', 'origin'], { cwd: dir, timeout: 10 * 60_000, onStderr: progress('fetch') });
      const branch = src.branch || (await runGit(['symbolic-ref', '-q', '--short', 'HEAD'], { cwd: dir })).trim();
      if (branch) await runGit(['checkout', '-q', '-f', '-B', branch, `origin/${branch}`], { cwd: dir, timeout: 30 * 60_000 });
    } catch (e) {
      notices.push(`Couldn't update the downloaded copy (${e.message}). Showing the last download.`);
    }
  }
  return dir;
}

async function resolveSource(input, { onProgress } = {}) {
  const c = classify(input);
  if (!c) throw new Error('Enter a folder or a Git URL.');
  if (c.error) throw new Error(c.error);
  const notices = [];
  if (c.kind === 'remote') {
    const dir = await syncRemote(c, { onProgress, notices });
    const scope = c.scope && fs.existsSync(path.join(dir, c.scope)) ? c.scope : '';
    if (c.scope && !scope) notices.push(`The folder "${c.scope}" doesn't exist on this branch; showing the whole repository.`);
    return { kind: 'remote', input: redact(String(input).trim()), url: c.url, name: scope ? `${c.name}/${scope}` : c.name, dir: scope ? path.join(dir, scope) : dir, gitRoot: dir, scope, partial: true, notices };
  }
  const abs = path.resolve(expandHome(c.path));
  let st;
  try { st = fs.statSync(abs); } catch { throw new Error(`Folder not found: ${abs}`); }
  if (!st.isDirectory()) throw new Error('Choose a folder, not a file.');
  let gitRoot = null;
  try {
    if ((await runGit(['rev-parse', '--is-bare-repository'], { cwd: abs, timeout: 15_000 })).trim() === 'true') throw new Error('This is a bare repository. Open a checkout of it, or paste its URL.');
    gitRoot = (await runGit(['rev-parse', '--show-toplevel'], { cwd: abs, timeout: 15_000 })).trim();
  } catch (e) {
    if (/bare repository/.test(e.message)) throw e;
    if (/dubious ownership/.test(e.message)) notices.push('Git refused this folder because another user owns it, so history is not shown. Run "git config --global --add safe.directory <path>" if you trust it.');
    gitRoot = null;
  }
  const real = fs.realpathSync(abs);
  const scope = gitRoot ? path.relative(fs.realpathSync(gitRoot), real).split(path.sep).join('/') : '';
  let partial = false;
  if (gitRoot) partial = !!(await runGit(['config', '--get', 'remote.origin.partialclonefilter'], { cwd: gitRoot }).catch(() => '')).trim();
  return { kind: 'local', input: abs, name: path.basename(real), dir: real, gitRoot, scope: scope.startsWith('..') ? '' : scope, partial, notices };
}

// Partial clones only detect exact renames, which never needs file contents; full repos use git's similarity check.
const renames = src => (src.partial ? '-M100%' : '-M');

// Git history, refs and HEAD for a source; empty when the folder is not a repository or has no commits.
async function readHistory(src, notices) {
  if (!src.gitRoot) return { commits: [], refs: { branches: [], remotes: [], tags: [], head: null }, headSha: null, headSet: new Set(), branch: null };
  const run = (args, o = {}) => runGit(args, { cwd: src.gitRoot, timeout: 5 * 60_000, ...o });
  const headSha = (await run(['rev-parse', '-q', '--verify', 'HEAD']).catch(() => '')).trim() || null;
  if (!headSha) return { commits: [], refs: { branches: [], remotes: [], tags: [], head: null }, headSha: null, headSet: new Set(), branch: null };
  const scopeArgs = src.scope ? ['--parents', '--', src.scope] : [];
  const logArgs = LOG_ARGS.map(a => (a === '-M100%' ? renames(src) : a));
  const [rawLog, rawRefs, rawHead, branch] = await Promise.all([
    run([...logArgs, `-n${MAX_COMMITS}`, '--branches', '--tags', '--remotes', 'HEAD', ...scopeArgs]),
    run(['for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags']),
    run(['rev-list', `-n${MAX_COMMITS}`, 'HEAD', ...(src.scope ? ['--', src.scope] : [])]),
    run(['symbolic-ref', '-q', '--short', 'HEAD']).then(s => s.trim()).catch(() => ''),
  ]);
  let commits = parseLog(rawLog);
  if (commits.length >= MAX_COMMITS) notices.push(`Showing the newest ${MAX_COMMITS.toLocaleString()} commits.`);
  if (src.scope) {
    const prefix = `${src.scope}/`;
    const strip = p => (p && p.startsWith(prefix) ? p.slice(prefix.length) : null);
    commits = commits.map(c => ({ ...c, f: c.f.map(([st, p, old]) => (old ? [st, strip(p), strip(old)] : [st, strip(p)])).filter(e => e[1]) }));
  }
  return { commits, refs: parseRefs(rawRefs), headSha, headSet: new Set(rawHead.split('\n').filter(Boolean)), branch: branch || null };
}

async function workingChanges(src) {
  if (!src.gitRoot || src.kind !== 'local') return [];
  const raw = await runGit(['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--', src.scope || '.'], { cwd: src.gitRoot, timeout: 60_000 }).catch(() => '');
  const out = [];
  const parts = raw.split('\0');
  const prefix = src.scope ? `${src.scope}/` : '';
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (rec.length < 4) continue;
    const xy = rec.slice(0, 2), p = rec.slice(3);
    if (xy[0] === 'R' || xy[0] === 'C') i++; // the next part is the old path
    if (!prefix || p.startsWith(prefix)) out.push({ path: p.slice(prefix.length), x: xy[0], y: xy[1] });
  }
  return out;
}

// A whole analysis. onProgress({ phase, label, pct }) drives the loading HUD.
async function openRepo(input, { onProgress } = {}) {
  const src = await resolveSource(input, { onProgress });
  onProgress?.({ phase: 'scan', label: 'Scanning files', pct: 0 });
  const scan = await scanFiles(src, { onProgress: (done, total) => onProgress?.({ phase: 'scan', label: `Scanning files ${done.toLocaleString()} / ${total.toLocaleString()}`, pct: total ? Math.round((done / total) * 100) : 100 }) });
  const notices = [...src.notices];
  if (scan.truncated) notices.push(`This project has ${scan.listed.toLocaleString()} files; the first ${scan.files.length.toLocaleString()} are analyzed.`);
  if (!src.gitRoot) notices.push('This folder is not a Git repository, so history, versions and ownership are not available.');
  onProgress?.({ phase: 'history', label: 'Reading history', pct: 0 });
  const history = await readHistory(src, notices);
  const changes = await workingChanges(src);
  onProgress?.({ phase: 'analyze', label: 'Analyzing', pct: 0 });
  const result = analyze({ name: src.name, files: scan.files, commits: history.commits, refs: history.refs, headSha: history.headSha, headSet: history.headSet, notices });
  const head = history.commits.find(c => c.h === history.headSha);
  result.stack = detectStack(readManifests(src, scan.files), scan.files.map(f => f.path));
  result.source = { kind: src.kind, input: src.input, name: src.name, scope: src.scope, partial: src.partial, git: !!src.gitRoot, remote: await remoteUrl(src) };
  result.head = history.headSha ? { sha: history.headSha, branch: history.branch, subject: head?.s || '', t: head?.at || 0 } : null;
  result.changes = changes;
  return { src, data: result, files: new Set(scan.files.map(f => f.path)) };
}

// Small package manifests (package.json, requirements.txt, go.mod …) for the tech stack radar.
function readManifests(src, files) {
  const out = [];
  for (const f of files) {
    if (out.length >= 60) break;
    if (f.link || f.binary || f.bytes > 512 * 1024 || !isManifest(f.path)) continue;
    try { out.push({ path: f.path, text: fs.readFileSync(path.join(src.dir, f.path), 'utf8') }); } catch {}
  }
  return out;
}

async function remoteUrl(src) {
  if (!src.gitRoot) return null;
  const url = (await runGit(['config', '--get', 'remote.origin.url'], { cwd: src.gitRoot }).catch(() => '')).trim();
  return url ? redact(url) : null;
}

// ── On-demand queries. Every argument from the window is checked before it reaches git. ──
const SHA = /^[0-9a-f]{4,64}$/i;
const REF = /^(?!-)[\w./@{}^~-]{1,200}$/;
const safePath = p => typeof p === 'string' && p.length > 0 && p.length < 4096 && !p.startsWith('/') && !p.startsWith('-') && !p.split('/').includes('..') && !p.includes('\0');
const scoped = (src, p) => (src.scope ? `${src.scope}/${p}` : p);

async function commitDetails(session, sha) {
  if (!SHA.test(sha)) throw new Error('Bad commit id');
  const { src } = session;
  const run = args => runGit(args, { cwd: src.gitRoot, timeout: 60_000 });
  const [meta, files] = await Promise.all([
    run(['show', '-s', '--format=%H%x1f%P%x1f%aN%x1f%aE%x1f%at%x1f%cN%x1f%cE%x1f%ct%x1f%D%x1f%B', sha]),
    run(['show', '--format=', '--name-status', '-z', renames(src), '--first-parent', sha, ...(src.scope ? ['--', src.scope] : [])]),
  ]);
  const [h, p, an, ae, at, cn, ce, ct, refs, ...body] = meta.split('\x1f');
  let stats = null;
  if (!src.partial) {
    const raw = await run(['show', '--format=', '--numstat', '-z', '--no-renames', '--first-parent', sha, ...(src.scope ? ['--', src.scope] : [])]).catch(() => '');
    stats = Object.fromEntries(parseNumstat(raw));
  }
  const strip = q => (src.scope && q?.startsWith(`${src.scope}/`) ? q.slice(src.scope.length + 1) : q);
  return {
    h, p: p ? p.split(' ') : [], an, ae: ae.toLowerCase(), at: Number(at), cn, ce: ce.toLowerCase(), ct: Number(ct), refs, message: body.join('\x1f').trim(),
    files: parseNameStatus(files).map(([st, q, old]) => ({ st, path: strip(q), old: strip(old), add: stats?.[q]?.[0], del: stats?.[q]?.[1] })),
    web: webUrl(session.data.source.remote, { sha: h }),
  };
}

async function fileDiff(session, sha, file, old) {
  if (!SHA.test(sha) || !safePath(file) || (old && !safePath(old))) throw new Error('Bad diff request');
  const { src } = session;
  const paths = [scoped(src, file), ...(old ? [scoped(src, old)] : [])];
  const out = await runGit(['show', '--format=', '--first-parent', renames(src), '--no-ext-diff', '--no-textconv', sha, '--', ...paths], { cwd: src.gitRoot, timeout: 90_000, maxBytes: 8 * 1024 * 1024 });
  return out.length > MAX_TEXT ? `${out.slice(0, MAX_TEXT)}\n… diff truncated …\n` : out;
}

async function fileText(session, file, rev) {
  if (!safePath(file)) throw new Error('Bad path');
  const { src, files } = session;
  if (!rev && files.has(file)) {
    const abs = path.join(src.dir, file);
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink() || !st.isFile()) return { text: '', binary: true, size: st.size };
    if (st.size > MAX_TEXT) return { text: '', tooLarge: true, size: st.size };
    const buf = fs.readFileSync(abs);
    return buf.subarray(0, 8000).includes(0) ? { text: '', binary: true, size: st.size } : { text: buf.toString('utf8'), size: st.size };
  }
  if (!rev || !(SHA.test(rev) || REF.test(rev))) throw new Error('Bad revision');
  const out = await runGit(['show', '--no-textconv', `${rev}:${scoped(src, file)}`], { cwd: src.gitRoot, timeout: 90_000, maxBytes: MAX_TEXT + 1 });
  return out.includes('\0') ? { text: '', binary: true, size: out.length } : { text: out, size: out.length };
}

async function blame(session, file) {
  if (!safePath(file) || !session.files.has(file)) throw new Error('Bad path');
  const { src } = session;
  const out = await runGit(['blame', '--line-porcelain', '-w', 'HEAD', '--', scoped(src, file)], { cwd: src.gitRoot, timeout: 180_000, maxBytes: 64 * 1024 * 1024 });
  return parseBlame(out).slice(0, 6000);
}

async function compare(session, a, b) {
  if (![a, b].every(r => SHA.test(r) || REF.test(r))) throw new Error('Bad revisions');
  const { src } = session;
  const scopeArgs = src.scope ? ['--', src.scope] : [];
  const names = await runGit(['diff', '--name-status', '-z', renames(src), a, b, ...scopeArgs], { cwd: src.gitRoot, timeout: 90_000 });
  let stats = null;
  if (!src.partial) stats = Object.fromEntries(parseNumstat(await runGit(['diff', '--numstat', '-z', '--no-renames', a, b, ...scopeArgs], { cwd: src.gitRoot, timeout: 90_000 }).catch(() => '')));
  const strip = q => (src.scope && q?.startsWith(`${src.scope}/`) ? q.slice(src.scope.length + 1) : q);
  return parseNameStatus(names).map(([st, q, old]) => ({ st, path: strip(q), old: strip(old), add: stats?.[q]?.[0], del: stats?.[q]?.[1] }));
}

// Text search across the codebase: git grep in repositories, a plain scan in other folders.
const MAX_MATCHES = 1000;
async function grep(session, pattern, { regex = false, ignoreCase = true } = {}) {
  if (typeof pattern !== 'string' || !pattern.trim() || pattern.length > 300 || pattern.includes('\0')) throw new Error('Enter something to search for.');
  const { src, files } = session;
  const matches = [];
  if (src.gitRoot) {
    let out = '';
    try {
      out = await runGit(['grep', '-n', '-I', '-z', '--full-name', '--no-color', '--untracked', regex ? '-E' : '-F', ...(ignoreCase ? ['-i'] : []), '-e', pattern, '--', src.scope || '.'],
        { cwd: src.gitRoot, timeout: 60_000, maxBytes: 12 * 1024 * 1024 });
    } catch (e) {
      if (/exited with code 1$/.test(e.message)) return { matches, truncated: false };
      if (/produced more than/.test(e.message)) throw new Error('Too many matches. Make the search more specific.');
      throw e;
    }
    const prefix = src.scope ? `${src.scope}/` : '';
    for (const rec of out.split('\n')) {
      const [p, line, ...rest] = rec.split('\0');
      if (!p || !line) continue;
      matches.push({ path: prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p, line: Number(line), text: rest.join(' ').slice(0, 400) });
      if (matches.length >= MAX_MATCHES) return { matches, truncated: true };
    }
    return { matches, truncated: false };
  }
  let test;
  try { test = regex ? new RegExp(pattern, ignoreCase ? 'i' : '') : null; } catch { throw new Error('That is not a valid regular expression.'); }
  const needle = ignoreCase ? pattern.toLowerCase() : pattern;
  for (const rel of files) {
    const abs = path.join(src.dir, rel);
    let st;
    try { st = fs.lstatSync(abs); } catch { continue; }
    if (!st.isFile() || st.size > 1024 * 1024) continue;
    const buf = fs.readFileSync(abs);
    if (buf.subarray(0, 8000).includes(0)) continue;
    const lines = buf.toString('utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const hit = test ? test.test(lines[i]) : (ignoreCase ? lines[i].toLowerCase() : lines[i]).includes(needle);
      if (!hit) continue;
      matches.push({ path: rel, line: i + 1, text: lines[i].slice(0, 400) });
      if (matches.length >= MAX_MATCHES) return { matches, truncated: true };
    }
  }
  return { matches, truncated: false };
}

module.exports = { grep, classify, redact, resolveSource, openRepo, readHistory, workingChanges, commitDetails, fileDiff, fileText, blame, compare, webUrl, cacheRoot, MAX_COMMITS };
