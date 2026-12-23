// Electron main process. Workspace windows hold a repository (folder or Git URL), any number of document tabs, and data
// model files opened on their own; a document can also be detached into its own window and docked back. Every way to
// open files (dialog, drop, recent list, command line, "Open with") goes through sortOut(). Documents are shared
// sessions (src/docs/hub.js); repositories are analysis sessions (src/repo). The AI assistant (src/ai) is off until the
// user turns it on and picks a tool. Also menus and smoke-check hooks.
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fileURLToPath } = require('url');
const { NAME, migrateFromOldName, cacheDir } = require('./src/paths');
const { createAi } = require('./src/ai');
const { PROVIDERS } = require('./src/ai/providers');
const { modelBriefing } = require('./src/ai/prompts');
const { decisionsReport } = require('./src/report');
const { createHub } = require('./src/docs/hub');
const { loadDocument, tableRows, dropDocument, readSchemas, kindOf, linesAround, stopWorker } = require('./src/docs/load');
const { formatOf, badgeOf, GROUPS, ALL_EXTENSIONS } = require('./src/docs/formats');

const SMOKE = process.env.REPOLUMA_SMOKE === '1'; // scripted check: render, report, quit (AI tools only from REPOLUMA_AI_TOOLS)
const SMOKE_AI = process.env.REPOLUMA_SMOKE_AI === '1';
const SMOKE_FRAMES = SMOKE && process.env.REPOLUMA_SMOKE_FRAMES === '1';
if (SMOKE) app.setPath('userData', process.env.REPOLUMA_SMOKE_PROFILE || path.join(app.getPath('temp'), 'repoluma-smoke-profile'));
else migrateFromOldName(app.getPath('userData'), msg => console.log(`[migrate] ${msg}`));

const args = process.argv.slice(app.isPackaged ? 1 : 2);
const OWN_WINDOW = args.includes('--window'); // documents open in their own window instead of a tab
const positional = args.filter(a => !a.startsWith('-') && a !== '.');

// OWD: AppImage's original working dir.
const resolveLocal = arg => path.resolve(process.env.OWD || process.cwd(), arg.startsWith('file://') ? fileURLToPath(arg) : arg.replace(/^~(?=$|[\\/])/, app.getPath('home')));
// A folder or a Git URL opens as a repository; everything else is a file.
function repoArg(arg) {
  if (!arg) return null;
  if (/^(https?|ssh|git):\/\//i.test(arg) || /^[\w.-]+@[\w.-]+:[\w./~-]+$/.test(arg)) return arg;
  try {
    const abs = resolveLocal(arg);
    return fs.statSync(abs).isDirectory() ? abs : null;
  } catch {
    return null;
  }
}
const localPath = arg => { try { return resolveLocal(arg); } catch { return null; } }; // null: a file:// link that names no local file
const isFile = abs => { try { return fs.statSync(abs).isFile(); } catch { return false; } };

let consoleErrors = 0;
const workspaces = new Map(); // webContents id → { win, input, session, pending: [files to open], schema, opened: Map(path → stop watching) }
const docWindows = new Map(); // webContents id → { win, token, host }
const tokens = new Map(); // token → { file, embed, host, view }
const newToken = info => { const t = crypto.randomBytes(12).toString('hex'); tokens.set(t, info); return t; };
const frameKey = f => `${f.processId}:${f.routingId}`;
const alive = w => w && !w.isDestroyed();

// ── Recent lists, kept in the app's own profile. ──
const listFile = name => path.join(app.getPath('userData'), name);
function readList(name, valid) {
  try { const list = JSON.parse(fs.readFileSync(listFile(name), 'utf8')); return Array.isArray(list) ? list.filter(valid) : []; } catch { return []; }
}
function writeList(name, list) {
  try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.writeFileSync(listFile(name), JSON.stringify(list, null, 2)); } catch {}
  buildMenu();
}
const loadRecent = () => readList('recent.json', p => typeof p === 'string');
const pushRecent = file => writeList('recent.json', [file, ...loadRecent().filter(p => p !== file)].slice(0, 14));
const existingRecent = () => loadRecent().filter(isFile);
const loadRecentRepos = () => readList('recent-repos.json', r => r && typeof r.input === 'string');
const pushRecentRepo = item => writeList('recent-repos.json', [item, ...loadRecentRepos().filter(r => r.input !== item.input)].slice(0, 12));

// ── Documents ──
// The AI assistant: settings in the profile; every window and document tab hears about changes at once.
// REPOLUMA_AI_TOOLS (for example "claude,codex") limits the tools RepoLuma looks for; smoke checks use only the ones they name.
const toolIds = process.env.REPOLUMA_AI_TOOLS ? process.env.REPOLUMA_AI_TOOLS.split(',').map(s => s.trim()) : SMOKE ? [] : null;
const ai = createAi({
  file: path.join(app.getPath('userData'), 'ai.json'),
  errorFile: path.join(cacheDir(), 'last-ai-answer.txt'),
  providers: toolIds ? PROVIDERS.filter(p => toolIds.includes(p.id)) : PROVIDERS,
  onChange: status => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed()) continue;
      for (const f of w.webContents.mainFrame.framesInSubtree) { try { if (!f.isDestroyed() && !f.detached) f.send('ai-changed', status); } catch {} }
    }
    hub?.refreshStatus();
  },
});
const hub = createHub({
  loadDocument, dropDocument, analyzer: ai, autoAnalyze: () => (!SMOKE || SMOKE_AI) && ai.autoAnalyze(),
  onOpened: file => remember(file),
});
const remember = file => { if (!SMOKE || process.env.REPOLUMA_SMOKE_RECENT) pushRecent(file); };
function frameTarget(frame, info) {
  return { key: frameKey(frame), send: (channel, payload) => frame.send(channel, payload), alive: () => !frame.isDestroyed() && !frame.detached, info };
}
const keyOf = e => (e.senderFrame ? frameKey(e.senderFrame) : null);
function sessionFor(e) {
  const s = hub.sessionOf(keyOf(e));
  if (!s?.nodes) throw new Error('No document is open here.');
  return s;
}
const docInfo = file => ({ path: file, name: path.basename(file), format: formatOf(file)?.id || 'code' });

// Dialogs attach to a window when there is one.
const showDialog = (kind, parent, options) => (alive(parent) ? dialog[kind](parent, options) : dialog[kind](options));
// The dialog starts on the first filter and always puts "All files" last, so the first one holds every known type.
const FILE_FILTERS = [{ name: 'All supported files', extensions: [...GROUPS.flatMap(g => g.extensions), ...ALL_EXTENSIONS] }, GROUPS[0], { name: 'Documents', extensions: ALL_EXTENSIONS }, ...GROUPS.slice(1), { name: 'All files', extensions: ['*'] }];
// The one file selector: any file, from anywhere. Smoke checks never open a dialog; they name the files instead.
// The start folder works with desktop portals from version 4 on; older ones start in "Recent".
async function chooseFiles(parent, multi = true) {
  if (SMOKE) return (process.env.REPOLUMA_OPEN_FILES || '').split(path.delimiter).filter(Boolean);
  const last = existingRecent()[0];
  const r = await showDialog('showOpenDialog', parent, { title: multi ? 'Open files: SQL, documents, data, code' : 'Open a file', properties: ['openFile', ...(multi ? ['multiSelections'] : [])], filters: FILE_FILTERS, ...(last ? { defaultPath: path.dirname(last) } : {}) });
  return r.canceled ? [] : r.filePaths;
}
async function chooseFolder(parent) {
  const r = await showDialog('showOpenDialog', parent, { title: 'Analyze a repository folder', properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0] || null;
}

// New windows open in the last theme's background, so a light theme does not flash dark while the page loads.
const backgroundFile = () => listFile('window-background');
const HEX = /^#[0-9a-f]{6}$/i;
let background = null;
function windowBackground() {
  if (!background) {
    try { const saved = fs.readFileSync(backgroundFile(), 'utf8').trim(); if (HEX.test(saved)) background = saved; } catch {}
  }
  return background || '#02060b';
}

// Shared window setup: sandboxed renderer (also in document frames), links open in the browser, renderer errors are logged.
function makeWindow(page, title, query) {
  const w = new BrowserWindow({
    show: !SMOKE, width: 1440, height: 900, minWidth: 720, minHeight: 520, backgroundColor: windowBackground(), title, autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, nodeIntegrationInSubFrames: true, backgroundThrottling: !SMOKE, offscreen: SMOKE_FRAMES },
  });
  if (SMOKE_FRAMES) w.webContents.setFrameRate(60); // checks that measure frame timing render offscreen at full speed
  const external = url => /^https?:\/\//i.test(url) && shell.openExternal(url);
  w.webContents.on('will-navigate', (e, url) => { e.preventDefault(); external(url); });
  w.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' }; });
  w.webContents.on('console-message', (e, ...legacy) => {
    const level = e.level ?? legacy[0];
    const message = e.message ?? legacy[1];
    if (level === 'error' || level === 3) consoleErrors++;
    if (['error', 'warning', 2, 3].includes(level)) console.log(`[renderer ${level}] ${message}`);
  });
  w.webContents.on('preload-error', (_e, file, error) => { consoleErrors++; console.log(`[preload error] ${file}: ${error?.message || error}`); });
  w.webContents.on('render-process-gone', (_e, details) => { console.log(`[renderer gone] ${details.reason}`); if (SMOKE) app.exit(1); });
  w.loadFile(path.join(__dirname, 'src', 'renderer', page), query ? { query } : undefined);
  return w;
}

// ── Workspace windows: one repository session each, plus document tabs. ──
const repo = () => require('./src/repo'); // loaded on first use

// The repository-relative path of a file, when the window's repository listed it.
function relIn(entry, file) {
  const dir = entry?.session?.src.dir;
  if (!dir) return null;
  const rel = path.relative(dir, file).split(path.sep).join('/');
  return rel && !rel.startsWith('..') && entry.session.files.has(rel) ? rel : null;
}

// A document tab for a workspace window: its token lets one page load join the document.
const docTab = (entry, file, view = null) => ({ ...docInfo(file), rel: relIn(entry, file), token: newToken({ file, embed: true, host: entry.win.webContents.id, view }), view });

const forgetSchema = entry => { entry.schema = null; entry.modelBriefs = null; };
// Data model files opened on their own stay with their window. A changed file is read again.
function keepOpened(entry, file) {
  if (entry.opened.has(file)) return;
  let timer = null;
  const changed = (now, before) => {
    if (!now.mtimeMs || now.mtimeMs === before.mtimeMs) return; // a deleted file keeps its last diagram
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!entry.opened.has(file) || !alive(entry.win)) return;
      forgetSchema(entry);
      entry.win.webContents.send('opened-changed', file);
    }, 900);
  };
  fs.watchFile(file, { interval: 1000 }, changed);
  entry.opened.set(file, () => { clearTimeout(timer); fs.unwatchFile(file, changed); });
}
function dropOpened(entry, file) {
  entry.opened.get(file)?.();
  if (entry.opened.delete(file)) forgetSchema(entry);
}

// What opening these paths gives: folders to analyze, document tabs, data model files for MODELS, and why others fail.
const MAX_OPEN = 60;
async function sortOut(entry, paths) {
  const out = { folders: [], docs: [], models: [], failed: [], missing: false };
  const list = [...new Set(paths)];
  for (const p of list.slice(0, MAX_OPEN)) {
    const dir = repoArg(p);
    if (dir) { out.folders.push(dir); continue; }
    let file = p, kind;
    try { file = resolveLocal(p); kind = await kindOf(file); } catch (e) {
      const name = path.basename(file);
      const missing = /ENOENT|ENOTDIR|Invalid URL|File URL/.test(e.message);
      out.missing ||= missing;
      kind = { as: null, reason: missing ? `${name} was not found.` : /EACCES|EPERM/.test(e.message) ? `${name} cannot be read: permission denied.` : `${name} could not be read: ${e.message}` };
    }
    if (kind.as === 'models') {
      const rel = relIn(entry, file);
      if (!rel) keepOpened(entry, file);
      remember(file);
      out.models.push({ path: rel || file, name: path.basename(file), tables: kind.tables, models: kind.models });
    } else if (kind.as) {
      remember(file); // a tab is read when it is shown first, which may be never
      out.docs.push(docTab(entry, file));
    }
    else out.failed.push(kind.reason);
  }
  if (list.length > MAX_OPEN) out.failed.push(`Only the first ${MAX_OPEN} files were opened. To see all of them, open their folder.`);
  return out;
}
async function deliver(entry, files) {
  entry.win.webContents.send('files-reading', files.map(f => path.basename(f)));
  const found = await sortOut(entry, files);
  if (alive(entry.win)) entry.win.webContents.send('files-open', found);
}

function createWorkspace({ input = null, files = [] } = {}) {
  const w = makeWindow('code.html', NAME);
  const id = w.webContents.id;
  const entry = { win: w, input, session: null, pending: [...files], schema: null, opened: new Map() };
  workspaces.set(id, entry);
  w.on('closed', () => {
    for (const file of [...entry.opened.keys()]) dropOpened(entry, file);
    workspaces.delete(id);
    for (const d of docWindows.values()) if (d.host === id) { d.host = null; if (alive(d.win)) d.win.webContents.send('doc-dockable', false); }
  });
  w.webContents.on('did-finish-load', () => {
    if (entry.input) w.webContents.send('repo-start', entry.input);
    const wanted = [...entry.pending.splice(0), ...entry.opened.keys()]; // a reloaded page gets its data model files back
    if (wanted.length) deliver(entry, wanted);
  });
  return entry;
}

function createDocWindow(file, { host = null, view = null } = {}) {
  const token = newToken({ file, embed: false, host, view });
  const w = makeWindow('index.html', `${NAME} — ${path.basename(file)}`, { token });
  const id = w.webContents.id;
  docWindows.set(id, { win: w, token, host });
  w.on('closed', () => { docWindows.delete(id); tokens.delete(token); });
  return w;
}

// Opens files where the user is: in the focused workspace window, or the one a document window belongs to; else in a new one.
async function openFiles(paths, from = BrowserWindow.getFocusedWindow()) {
  if (!paths.length) return;
  const id = from?.webContents.id;
  const entry = workspaces.get(id) || workspaces.get(docWindows.get(id)?.host);
  if (!entry) { createWorkspace({ files: paths }); return; }
  await deliver(entry, paths);
  if (!SMOKE && alive(entry.win)) entry.win.focus();
}
// Documents in windows of their own (--window); data models still need a workspace window.
async function openInWindows(paths) {
  const rest = [];
  for (const p of paths) {
    const file = localPath(p);
    const as = file && (await kindOf(file).catch(() => null))?.as;
    if (as === 'document' || as === 'text') createDocWindow(file); else rest.push(p);
  }
  if (rest.length) createWorkspace({ files: rest });
}

const codeOf = e => workspaces.get(e.sender.id);
function sessionOf(e) {
  const c = codeOf(e);
  if (!c?.session) throw new Error('No repository is open in this window.');
  return c.session;
}
// A path inside the open repository that the scan listed; nothing else may be opened or revealed.
function listedFile(e, rel) {
  const s = sessionOf(e);
  if (typeof rel !== 'string' || !s.files.has(rel)) throw new Error('That file is not part of this repository.');
  return path.join(s.src.dir, rel);
}

function buildMenu() {
  const recent = existingRecent();
  const repos = loadRecentRepos();
  const focused = () => BrowserWindow.getFocusedWindow();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => createWorkspace() },
        { label: 'Open Repository or Git URL…', accelerator: 'CmdOrCtrl+Shift+O', click: () => createWorkspace() },
        { label: 'Open Folder…', click: async () => { const dir = await chooseFolder(focused()); if (dir) createWorkspace({ input: dir }); } },
        { label: 'Open File…', accelerator: 'CmdOrCtrl+Alt+O', click: async () => { const from = focused(); openFiles(await chooseFiles(from), from); } },
        { type: 'separator' },
        { label: 'Recent Repositories', enabled: repos.length > 0, submenu: repos.length ? repos.map(r => ({ label: `${r.name}  —  ${r.input}`, click: () => createWorkspace({ input: r.input }) })) : [{ label: 'None', enabled: false }] },
        { label: 'Recent Files', enabled: recent.length > 0, submenu: recent.length ? recent.map(p => ({ label: `${path.basename(p)}  —  ${path.dirname(p)}`, click: () => openFiles([p], focused()) })) : [{ label: 'None', enabled: false }] },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { role: 'togglefullscreen' }] },
  ]));
}
buildMenu();

// ── IPC: document pages (document windows and document tabs) ──
ipcMain.handle('doc-hello', (e, token) => {
  const info = typeof token === 'string' ? tokens.get(token) : null;
  if (!info || !e.senderFrame) return { ok: false };
  const host = info.host && workspaces.has(info.host) ? info.host : null;
  hub.attach(frameTarget(e.senderFrame, { embed: !!info.embed, dockable: !info.embed && !!host }), info.file);
  const view = info.view;
  info.view = null; // a reload starts from the saved view, not the detach-time one
  const d = docWindows.get(e.sender.id);
  if (d && alive(d.win)) d.win.setTitle(`${NAME} — ${path.basename(info.file)}`);
  return { ok: true, embed: !!info.embed, view, dockable: !info.embed && !!host };
});
ipcMain.on('doc-release', e => { const k = keyOf(e); if (k) hub.detach(k); });
ipcMain.on('analyze', e => { const k = keyOf(e); if (k) hub.analyzeFor(k); });
ipcMain.on('analyze-cancel', e => { const k = keyOf(e); if (k) hub.cancelFor(k); });
// AI settings: status (with the tools found on this computer), changes, a connection test.
ipcMain.handle('ai-status', (_e, refresh) => ai.status(!!refresh));
ipcMain.handle('ai-set', (_e, patch) => ai.set(patch));
ipcMain.handle('ai-test', () => ai.test());
ipcMain.on('set-question', (e, nodeId, qId, patch) => hub.setQuestion(keyOf(e), nodeId, qId, patch));
ipcMain.on('set-reviewed', (e, nodeId, value) => hub.setReviewed(keyOf(e), nodeId, value));
ipcMain.handle('export-decisions', async e => {
  const s = sessionFor(e);
  const base = path.basename(s.path).replace(/\.[^.]+$/, '');
  let file = SMOKE ? process.env.REPOLUMA_EXPORT_TO || path.join(app.getPath('temp'), 'repoluma-smoke-decisions.md') : null;
  if (!file) {
    const r = await showDialog('showSaveDialog', BrowserWindow.fromWebContents(e.sender), { title: 'Save decisions report', defaultPath: path.join(path.dirname(s.path), `${base}-decisions.md`), filters: [{ name: 'Markdown', extensions: ['md'] }] });
    if (r.canceled || !r.filePath) return null;
    file = r.filePath;
  }
  fs.writeFileSync(file, decisionsReport(s.nodes, s.state, { fileName: path.basename(s.path) }));
  return file;
});
ipcMain.handle('doc-rows', (e, table, options = {}) => {
  const s = sessionFor(e);
  if (typeof table !== 'string' || table.length > 64 || !s.nodes.some(n => n.table === table)) throw new Error('Unknown table.');
  const o = options && typeof options === 'object' ? options : {};
  const sort = o.sort && Number.isInteger(o.sort.col) ? { col: o.sort.col, desc: !!o.sort.desc } : null;
  return tableRows(s.path, table, { offset: Math.max(0, Number(o.offset) | 0), limit: Math.min(1000, Math.max(1, Number(o.limit) | 0 || 200)), sort, filter: typeof o.filter === 'string' ? o.filter.slice(0, 200) : '' });
});
ipcMain.handle('doc-bytes', async e => {
  const s = sessionFor(e);
  if (s.format !== 'pdf') throw new Error('Only PDF pages can be shown.');
  const st = await fs.promises.stat(s.path);
  if (st.size > 300 * 1024 * 1024) throw new Error('This PDF is too large to show its pages.');
  return new Uint8Array(await fs.promises.readFile(s.path));
});
// Detach: the tab becomes its own window, with the same view.
ipcMain.handle('doc-detach', (e, view) => {
  const key = keyOf(e);
  const file = hub.fileOf(key);
  const host = workspaces.get(e.sender.id);
  if (!file || !host) return { ok: false };
  createDocWindow(file, { host: e.sender.id, view: view && typeof view === 'object' ? view : null });
  e.sender.send('docs-detached', { path: file });
  return { ok: true };
});
// Dock: the window goes back into its repository window as a tab.
ipcMain.handle('doc-dock', (e, view) => {
  const d = docWindows.get(e.sender.id);
  const file = hub.fileOf(keyOf(e));
  const host = d?.host ? workspaces.get(d.host) : null;
  if (!file || !host || !alive(host.win)) return { ok: false };
  host.win.webContents.send('docs-open', docTab(host, file, view && typeof view === 'object' ? view : null));
  host.win.show();
  host.win.focus();
  setImmediate(() => alive(d.win) && d.win.close());
  return { ok: true };
});
// Files for a page: a document window shows the first document in place of its own; the rest goes to a workspace window.
async function openFrom(e, paths) {
  const from = BrowserWindow.fromWebContents(e.sender);
  const d = docWindows.get(e.sender.id);
  let rest = paths;
  if (d && e.senderFrame === e.sender.mainFrame && paths.length && !repoArg(paths[0])) {
    const file = localPath(paths[0]);
    const kind = await (file ? kindOf(file) : Promise.reject(new Error('no local file'))).catch(() => ({ as: null, reason: `${path.basename(file || paths[0])} was not found.` }));
    if (!kind.as) { e.sender.send('notice', kind.reason); rest = paths.slice(1); }
    else if (kind.as !== 'models' && !e.senderFrame.isDestroyed()) {
      tokens.get(d.token).file = file;
      hub.attach(frameTarget(e.senderFrame, { embed: false, dockable: !!(d.host && workspaces.has(d.host)) }), file);
      d.win.setTitle(`${NAME} — ${path.basename(file)}`);
      rest = paths.slice(1);
    }
  }
  await openFiles(rest, from);
}
const pathList = input => (Array.isArray(input) ? input : [input]).filter(p => typeof p === 'string' && p && p.length <= 4096);
// A document window shows one file; from a tab, several files can be opened in the workspace around it.
ipcMain.handle('open-dialog', async e => { const files = await chooseFiles(BrowserWindow.fromWebContents(e.sender), e.senderFrame !== e.sender.mainFrame); if (files.length) await openFrom(e, files); });
ipcMain.on('open-path', (e, paths) => { openFrom(e, pathList(paths)); });
ipcMain.handle('recent', () => existingRecent().map(p => ({ path: p, name: path.basename(p), dir: path.dirname(p), badge: badgeOf(p) })));
ipcMain.on('theme-background', (e, color) => {
  if (typeof color !== 'string' || !HEX.test(color)) return;
  if (e.senderFrame === e.sender.mainFrame) BrowserWindow.fromWebContents(e.sender)?.setBackgroundColor(color);
  if (color === background) return;
  background = color;
  fs.writeFile(backgroundFile(), color, () => {});
});

// ── IPC: workspace windows ──
// The page asks for files (dropped, from the recent list, or typed) or for the file selector, and gets what they are.
ipcMain.handle('files-open', (e, paths) => {
  const c = codeOf(e);
  if (!c) throw new Error('This window cannot open files.');
  return sortOut(c, pathList(paths));
});
ipcMain.handle('files-dialog', async e => {
  const c = codeOf(e);
  const files = c ? await chooseFiles(c.win) : [];
  if (!files.length) return null;
  e.sender.send('files-reading', files.map(f => path.basename(f)));
  return sortOut(c, files);
});
// The lines of a file around one line, for files opened on their own and for large files of a local repository.
ipcMain.handle('file-lines', (e, file, line) => {
  const abs = reachable(e, file);
  if (!abs) throw new Error('That file is not on this computer.');
  return linesAround(abs, line);
});
ipcMain.on('opened-remove', (e, file) => { const c = codeOf(e); if (c) dropOpened(c, file); });
// A document tab for one file: of the repository, or anywhere else (any text file can be shown as a document).
ipcMain.handle('docs-embed', async (e, file) => {
  const c = codeOf(e);
  if (!c || typeof file !== 'string') throw new Error('This window cannot show documents.');
  const abs = c.session?.files.has(file) ? path.join(c.session.src.dir, file) : path.isAbsolute(file) ? file : null;
  if (!abs || !isFile(abs)) throw new Error(`${path.basename(file)} was not found.`);
  if (!formatOf(abs)) { const kind = await kindOf(abs); if (!kind.as) throw new Error(kind.reason); }
  return docTab(c, abs);
});
// Saved progress for documents in the library, read without touching the files.
ipcMain.handle('docs-peek', (e, files) => {
  const c = codeOf(e);
  if (!c || !Array.isArray(files)) return {};
  const { statePath } = require('./src/state');
  const out = {};
  for (const rel of files.slice(0, 3000)) {
    if (typeof rel !== 'string') continue;
    const abs = c.session?.files.has(rel) ? path.join(c.session.src.dir, rel) : path.isAbsolute(rel) ? rel : null;
    if (!abs) continue;
    try {
      const s = JSON.parse(fs.readFileSync(statePath(abs), 'utf8'));
      let total = 0, done = 0;
      for (const n of Object.values(s.nodes || {})) for (const q of n.questions || []) { total++; if (q.done) done++; }
      out[rel] = { analyzed: !!s.analyzedHash, total, done };
    } catch {}
  }
  return out;
});
ipcMain.handle('repo-open', async (e, input) => {
  const c = codeOf(e);
  if (!c) throw new Error('This window cannot analyze a repository.');
  if (typeof input !== 'string' || !input.trim() || input.length > 4096) throw new Error('Enter a folder or a Git URL.');
  const session = await repo().openRepo(input.trim(), { onProgress: p => !e.sender.isDestroyed() && e.sender.send('repo-progress', p) });
  c.session = session;
  c.input = input;
  c.schema = null;
  if (alive(c.win)) c.win.setTitle(`${NAME} — ${session.data.name}`);
  pushRecentRepo({ input: session.data.source.input, name: session.data.name, kind: session.data.source.kind });
  return session.data;
});
ipcMain.handle('repo-commit', (e, sha) => repo().commitDetails(sessionOf(e), sha));
ipcMain.handle('repo-diff', (e, sha, file, old) => repo().fileDiff(sessionOf(e), sha, file, old));
ipcMain.handle('repo-file', (e, file, rev) => repo().fileText(sessionOf(e), file, rev));
ipcMain.handle('repo-blame', (e, file) => repo().blame(sessionOf(e), file));
ipcMain.handle('repo-compare', (e, a, b) => repo().compare(sessionOf(e), a, b));
ipcMain.handle('repo-recent', () => loadRecentRepos());
ipcMain.handle('repo-choose-folder', e => chooseFolder(BrowserWindow.fromWebContents(e.sender)));
ipcMain.handle('repo-export', async e => {
  const s = sessionOf(e);
  const { codebaseReport } = require('./src/repo/report');
  let file = SMOKE ? process.env.REPOLUMA_EXPORT_TO || path.join(app.getPath('temp'), 'repoluma-smoke-codebase.md') : null;
  if (!file) {
    const r = await showDialog('showSaveDialog', BrowserWindow.fromWebContents(e.sender), {
      title: 'Save repository report', defaultPath: path.join(app.getPath('documents'), `${s.data.name.replace(/[\\/:]+/g, '-')}-repository-report.md`), filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (r.canceled || !r.filePath) return null;
    file = r.filePath;
  }
  fs.writeFileSync(file, codebaseReport(s.data));
  return file;
});
ipcMain.handle('repo-grep', (e, pattern, options) => repo().grep(sessionOf(e), pattern, { regex: !!options?.regex, ignoreCase: options?.ignoreCase !== false }));
// Explain a file or folder (file inspector) or a data model (MODELS inspector) with the chosen AI tool.
// Answers are kept for the session, per item and per tool, so opening it again is instant; asking again while the
// first request still runs waits for that request instead of starting a second one.
async function explained(cache, key, run) {
  const k = `${key}|${ai.by() || ''}`;
  let entry = cache.get(k);
  if (!entry) {
    entry = { promise: run(), done: false };
    cache.set(k, entry);
    entry.promise.then(() => { entry.done = true; }, () => { if (cache.get(k) === entry) cache.delete(k); });
  }
  const cached = entry.done;
  return { ...(await entry.promise), cached };
}
ipcMain.handle('repo-explain', async (e, id) => {
  const s = sessionOf(e);
  if (typeof id !== 'string' || !s.data.nodes.some(n => n.id === id)) throw new Error('Unknown file or folder.');
  const readText = rel => { try { return fs.readFileSync(listedFile(e, rel), 'utf8'); } catch { return ''; } };
  s.explained ||= new Map();
  return explained(s.explained, `${id}@${s.data.head?.sha || ''}`, () => ai.explain('explain-file', require('./src/repo/explain').briefing(s, id, readText), { key: `explain:${e.sender.id}:${id}`, title: id }));
});
ipcMain.on('repo-explain-cancel', (e, id) => ai.cancel(`explain:${e.sender.id}:${id}`));
ipcMain.handle('model-explain', async (e, side, id) => {
  const c = codeOf(e);
  if (!c?.schema || (side !== 'django' && side !== 'sql') || typeof id !== 'string') throw new Error('No data model is open here.');
  const data = await c.schema;
  const schema = data[side];
  const entity = schema?.entities.find(x => x.id === id);
  if (!entity) throw new Error('Unknown model.');
  const other = side === 'django' ? 'sql' : 'django';
  const pair = data.compare?.pairs.find(p => !p.m2m && (side === 'django' ? p.django === id : p.sql === id)) || null;
  const counterpart = pair ? data[other]?.entities.find(x => x.id === (side === 'django' ? pair.sql : pair.django)) : null;
  c.modelBriefs ||= new Map();
  return explained(c.modelBriefs, `${side}:${id}`, () => ai.explain('explain-model', modelBriefing(schema, entity, { counterpart, pair, other }), { key: `model:${e.sender.id}:${side}:${id}`, title: entity.name }));
});
ipcMain.on('model-explain-cancel', (e, side, id) => ai.cancel(`model:${e.sender.id}:${side}:${id}`));
// Data models of the repository and of the files opened on their own. pick: undefined = as before, null = the default files.
ipcMain.handle('repo-schema', (e, pick) => {
  const c = codeOf(e);
  if (!c?.session && !c?.opened.size) return null;
  const list = Array.isArray(pick) ? pick.filter(p => typeof p === 'string') : null;
  if (pick !== undefined) forgetSchema(c);
  if (!c.schema) {
    const read = readSchemas({ dir: c.session?.src.dir || null, files: c.session?.files || [], pick: list, extra: [...c.opened.keys()] }).catch(err => { if (c.schema === read) c.schema = null; throw err; });
    c.schema = read;
  }
  return c.schema;
});
// Only files of the open repository, and data model files opened in this window, may be opened or revealed.
const reachable = (e, file) => (codeOf(e)?.opened.has(file) ? file : sessionOf(e).src.kind === 'local' ? listedFile(e, file) : null);
ipcMain.on('repo-open-file', (e, file) => { try { const abs = reachable(e, file); if (abs) shell.openPath(abs); } catch {} });
ipcMain.on('repo-reveal', (e, file) => { try { const abs = reachable(e, file); if (abs) shell.showItemInFolder(abs); } catch {} });
ipcMain.on('repo-cache-folder', () => {
  const dir = repo().cacheRoot();
  fs.mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
});
ipcMain.on('open-code-window', (_e, input) => createWorkspace({ input: typeof input === 'string' && input.trim() ? input.trim() : null }));

// ── Smoke checks: the page that reports ready runs the check script, then the app exits with its result. ──
let smokeRan = false;
ipcMain.on('ready', async (e, info) => {
  if (!SMOKE || smokeRan) return;
  smokeRan = true;
  const frame = e.senderFrame;
  const wc = e.sender;
  await new Promise(r => setTimeout(r, Number(process.env.REPOLUMA_SMOKE_SETTLE || 4000))); // let the layout settle and late errors surface
  if (process.env.REPOLUMA_SMOKE_SCRIPT) {
    const script = fs.readFileSync(process.env.REPOLUMA_SMOKE_SCRIPT, 'utf8');
    // The check's own failure text survives the trip back from the page.
    const wrapped = `Promise.resolve().then(() => ${script.trim().replace(/;$/, '')}).catch(e => ({ __failed: String(e && e.stack || e) }))`;
    try {
      const out = await frame.executeJavaScript(wrapped);
      if (out && out.__failed) { consoleErrors++; console.log(`[smoke script] ${out.__failed}`); } else console.log(out);
    } catch (err) { consoleErrors++; console.log(`[smoke script] ${err?.message || err}`); }
  }
  if (process.env.REPOLUMA_SMOKE_JS) await frame.executeJavaScript(process.env.REPOLUMA_SMOKE_JS).catch(err => (consoleErrors++, console.log(`[smoke js] ${err.message}`)));
  await new Promise(r => setTimeout(r, 1500));
  if (process.env.REPOLUMA_SHOT) {
    // A hidden window paints lazily and leaves transitions mid-way: finish them, wake it with a first capture, then take the real one.
    await wc.executeJavaScript('document.getAnimations().forEach(a => a.effect?.getTiming().iterations !== Infinity && a.finish()); 1');
    wc.invalidate();
    await wc.capturePage();
    await new Promise(r => setTimeout(r, 400));
    fs.writeFileSync(process.env.REPOLUMA_SHOT, (await wc.capturePage()).toPNG());
  }
  console.log(`SMOKE ready nodes=${info?.nodes} errors=${consoleErrors}`);
  app.exit(consoleErrors ? 1 : 0);
});

app.on('before-quit', () => { hub.flush(); stopWorker(); });
app.on('window-all-closed', () => app.quit());
app.whenReady().then(() => {
  const input = positional.map(repoArg).find(Boolean) || null;
  const files = positional.filter(a => !repoArg(a));
  if (OWN_WINDOW && files.length && !input) openInWindows(files);
  else createWorkspace({ input, files });
});
