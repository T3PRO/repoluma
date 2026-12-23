// Workspace window entry: source picker, files from anywhere (selector, drop, recent list), analysis progress, the shared
// graph views (map, sky, city), the timeline and insights panes, document tabs (DOCS), data models (MODELS), the
// inspector, highlights, palette, settings, keyboard.
import '../fonts.js';
import '../hud.css';
import '../source.css';
import './code.css';
import { createGraph } from '../graph.js';
import { setupWorkspace } from '../workspace.js';
import { createSettings } from '../settings.js';
import { createPalette } from '../palette.js';
import { createFx } from '../fx.js';
import { FONTS, THEMES } from '../prefs.js';
import { esc } from '../model.js';
import { createCodeLens, MODES } from './lens.js';
import { createCodeHud } from './hud.js';
import { createCodePanel } from './panel.js';
import { createTimeline } from './timeline.js';
import { createInsights } from './insights.js';
import { createDocsPane } from './docs.js';
import { createModelsPane } from '../models/pane.js';
import { createDropzone } from '../dropzone.js';
import { mountAiChip, aiStatus, setAi } from '../ai.js';
import { ago, num, plural, shortSha, day } from './format.js';

const api = window.api;
const $ = id => document.getElementById(id);
const GRAPH_VIEWS = ['map', 'skills', 'city'];
const VIEWS = ['map', 'skills', 'city', 'timeline', 'insights', 'docs', 'models'];
const REPO_VIEWS = ['map', 'skills', 'city', 'timeline', 'insights']; // the others also show files opened without a repository
const HINTS = {
  map: 'Drag to pan · scroll to zoom · arrow keys walk folders · the hexagon opens a folder',
  skills: 'Each top-level folder is a constellation · bright = busy · red spark = high change risk · ← → change module',
  city: 'Drag to orbit · right-drag to pan · scroll to zoom · height = lines of code · beacons mark high change risk',
  timeline: 'Click a commit to inspect it · drag on the chart to pick a date range · versions and branches on the right',
  insights: 'Click any row to inspect it',
  docs: 'Every document in the repository · drop files here to open them · DETACH moves a tab into its own window',
  models: 'Drag to pan · scroll to zoom · click a model for every field · double-click to orbit its relations',
};
const PHASES = [['clone', 'DOWNLOAD'], ['fetch', 'UPDATE'], ['checkout', 'FETCH FILES'], ['scan', 'SCAN FILES'], ['history', 'READ HISTORY'], ['analyze', 'ANALYZE']];

const clean = e => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
let repo = null, input = null, view = 'map', colorBy = 'activity', highlight = { ids: [], label: '' }, readySent = false, busy = false;
let graph = null;
let choosing = false; // the start screen is shown on purpose, over what is open

// The first call comes from createSettings itself, before the graph exists.
const settings = createSettings($('settings'), { onChange: () => { if (!graph) return; graph.refresh(); paintLegend(); models.refresh(); } });
const fx = createFx({ prefs: settings.get });
const workspace = setupWorkspace();
const openAiSettings = () => settings.open({ section: 'ai' });
mountAiChip($('btn-ai'), { onOpen: openAiSettings });
// A document tab asks this window to show its AI settings, or says that files are dragged over it.
window.addEventListener('message', e => {
  if (!['atlas-settings', 'atlas-drag'].includes(e.data?.type) || ![...document.querySelectorAll('iframe[data-loaded]')].some(f => f.contentWindow === e.source)) return;
  if (e.data.type === 'atlas-settings') settings.open({ section: e.data.section === 'ai' ? 'ai' : 'look' });
  else if (e.data.over) dropzone.show();
  else dropzone.hide();
});
// `light` is read when a lens is made, so a refresh after a theme change picks the matching colour ramps.
const lensState = () => ({ repo, colorBy, now: Date.now() / 1000, get light() { return document.documentElement.dataset.mode === 'light'; } });

function select(id) {
  panel.show(id);
  if (GRAPH_VIEWS.includes(view)) graph.focus(id);
}
function showCommit(sha) { panel.showCommit(sha); if (view === 'timeline') timeline.select(sha); }
function showVersion(name) { panel.showVersion(name); }
function showPerson(email) { panel.showPerson(email); }

function setHighlight(ids, label = '') {
  highlight = { ids: ids || [], label };
  graph.highlight(highlight.ids);
  const chip = $('highlight-chip');
  chip.hidden = !highlight.ids.length;
  chip.innerHTML = highlight.ids.length ? `<button title="Clear the highlight (Esc)">✦ ${esc(plural(highlight.ids.length, 'file'))}${label ? ` · ${esc(label)}` : ''} ✕</button>` : '';
}
$('highlight-chip').onclick = () => setHighlight([]);

graph = createGraph($('graph'), {
  onSelect: id => panel.show(id) || graph.focus(id),
  prefs: settings.get,
  lensFor: createCodeLens,
  webgl: { city: () => import('./city.js') },
  key: 'mdgraph-code',
  hints: HINTS,
  depths: { map: 2, skills: 2, city: 6 },
  rootLabel: 'Whole repository',
  unit: 'items',
});
const hud = createCodeHud($('code-hud'), {
  onPick: select,
  onTopic: id => graph.focusTopic(id),
  onOverview: () => graph.overview(),
  onSearch: ids => graph.highlight(ids.length ? ids : highlight.ids),
  onChangeClick: path => (repo.nodes.some(n => n.id === path) ? select(path) : fx.toast('UNTRACKED', `${path} is not part of the scan.`)),
  onCodeSearch: query => panel.showSearch(query, () => api.repoGrep(query, { regex: false, ignoreCase: true })),
});
const panel = createCodePanel($('panel-content'), {
  api,
  onSelect: select,
  onCommit: showCommit,
  onVersion: showVersion,
  onPerson: showPerson,
  onHighlight: setHighlight,
  onTopic: id => graph.focusTopic(id),
  onHistory: id => { timeline.setPath(id); setView('timeline'); },
  onDoc: rel => openDoc(rel),
  toast: (t, s) => fx.toast(t, s),
  onAiSettings: openAiSettings,
});
const timeline = createTimeline($('timeline'), { onCommit: sha => panel.showCommit(sha), onVersion: showVersion, onBranch: name => panel.showBranch(name) });
const insights = createInsights($('insights'), { onSelect: select, onPerson: showPerson, onVersion: showVersion });
const docs = createDocsPane($('docs'), {
  api,
  toast: (t, m) => fx.toast(t, m, 'amber'),
  onCount: n => { $('docs-count').textContent = n ? String(n) : ''; },
  onTabs: () => paintShell(),
  onOpenFiles: () => chooseFiles(),
});
const models = createModelsPane($('models'), $('models-hud'), {
  api,
  panel: $('panel-content'),
  takePanel: () => panel.hide(),
  toast: (t, m, tone) => fx.toast(t, m, tone),
  prefs: settings.get,
  onCount: n => { $('models-count').textContent = n ? String(n) : ''; },
  onSource: (file, line) => (models.isOpened(file) ? panel.showFile(file, line) : panel.showAt(file, line)),
  onOpenFiles: () => chooseFiles(),
  onFiles: () => paintShell(),
  onAiSettings: openAiSettings,
});
function openDoc(rel) {
  setView('docs');
  docs.openRel(rel);
}

// Views: the graph draws map, sky and city; timeline and insights are their own panes.
function setView(next) {
  if (!VIEWS.includes(next)) return;
  if (!repo && REPO_VIEWS.includes(next)) next = models.files().length && !docs.tabs().length ? 'models' : 'docs'; // a window with files only
  const was = view;
  view = next;
  try { if (repo) localStorage.setItem('mdgraph-code-pane', next); } catch {}
  const pane = !GRAPH_VIEWS.includes(next);
  document.body.classList.toggle('view-docs', next === 'docs');
  document.body.classList.toggle('view-models', next === 'models');
  $('graph').hidden = pane;
  $('timeline').hidden = next !== 'timeline';
  $('insights').hidden = next !== 'insights';
  $('docs').hidden = next !== 'docs';
  $('models').hidden = next !== 'models';
  $('code-hud').hidden = next === 'models';
  $('models-hud').hidden = next !== 'models';
  document.querySelectorAll('.graph-only, #btn-zoom-in, #btn-zoom-out, #zoom-value, #btn-fit').forEach(e => { e.hidden = pane && next !== 'models'; });
  document.querySelectorAll('.graph-only').forEach(e => { e.hidden = pane; });
  $('branch-bar').hidden = pane;
  $('graph-footer').hidden = next === 'docs';
  graph.setView(next);
  $('view-hint').textContent = HINTS[next];
  if (next === 'timeline') timeline.shown();
  if (next !== 'city') $('tooltip').hidden = true;
  if (was === 'docs' && next !== 'docs') docs.hidden();
  if (next === 'docs') docs.shown();
  if (was === 'models' && next !== 'models') models.hidden();
  if (next === 'models') models.shown();
  if (was === 'models' && next !== 'models' && panel.isOpen() && !panel.current()) panel.hide();
}
document.querySelectorAll('#view-switch [data-view]').forEach(b => { b.onclick = () => { if (b.dataset.view !== view) setView(b.dataset.view); }; });

function paintLegend() {
  const lens = createCodeLens(repo?.nodes || [], lensState());
  $('lens-legend').innerHTML = lens.legend().map(([c, t]) => `<span><i style="--c:${c}"></i>${esc(t)}</span>`).join('');
}
$('color-select').innerHTML = Object.entries(MODES).map(([k, m]) => `<option value="${k}">${m.label}</option>`).join('');
$('color-select').onchange = e => {
  colorBy = e.target.value;
  try { localStorage.setItem('mdgraph-code-color', colorBy); } catch {}
  graph.setState(lensState(), { quiet: true });
  paintLegend();
};

// ── Analysis ──
function showLoader(text) {
  $('loader').hidden = false;
  $('loader').innerHTML = `<div class="ld-box hud-frame"><div class="boot-core"><i></i><i></i><i></i></div>
    <div class="ld-text"><small>ANALYZING</small><b>${esc(text)}</b></div>
    <ul class="ld-phases">${PHASES.map(([k, label]) => `<li data-phase="${k}" hidden><span class="ld-dot"></span><span class="ld-label">${label}</span><span class="ld-note"></span><span class="ld-bar"><b></b></span></li>`).join('')}</ul></div>`;
}
let lastPhase = null;
api.onRepoProgress(p => {
  const row = $('loader').querySelector(`[data-phase="${p.phase}"]`);
  if (!row) return;
  if (lastPhase && lastPhase !== p.phase) {
    const prev = $('loader').querySelector(`[data-phase="${lastPhase}"]`);
    prev?.classList.add('done');
    prev?.querySelector('.ld-bar b')?.style.setProperty('width', '100%');
  }
  lastPhase = p.phase;
  row.hidden = false;
  row.classList.add('active');
  row.querySelector('.ld-note').textContent = p.label || '';
  row.querySelector('.ld-bar b').style.width = `${Math.max(3, p.pct || 0)}%`;
});

async function analyze(source) {
  const text = String(source || '').trim();
  if (!text || busy) return;
  busy = true;
  input = text;
  lastPhase = null;
  showLoader(text);
  $('analyzing').hidden = false;
  $('analyzing-text').textContent = 'ANALYZING';
  $('sys').dataset.state = 'busy';
  $('sys-status').textContent = 'ANALYZING';
  $('graph').classList.add('scanning');
  try {
    const data = await api.repoOpen(text);
    load(data);
  } catch (e) {
    banner(clean(e));
    $('sys').dataset.state = repo ? 'online' : 'idle';
    $('sys-status').textContent = repo ? 'ONLINE' : 'STANDBY';
    paintShell();
  } finally {
    busy = false;
    $('loader').hidden = true;
    $('analyzing').hidden = true;
    $('graph').classList.remove('scanning');
  }
}

function banner(text) {
  const b = document.createElement('div');
  b.className = 'banner banner-error';
  b.innerHTML = `<span>${esc(text)}</span><button title="Dismiss" aria-label="Dismiss">×</button>`;
  b.onclick = e => { if (e.target.closest('button')) b.remove(); };
  $('banners').append(b);
}

function load(data) {
  const fresh = !repo || repo.name !== data.name;
  repo = data;
  choosing = false;
  paintShell();
  $('file-name').textContent = repo.name;
  $('file-name').title = repo.source.remote || repo.source.input;
  const ref = $('repo-ref');
  ref.hidden = !repo.head;
  ref.textContent = repo.head ? `⎇ ${repo.head.branch || 'detached'} · ${shortSha(repo.head.sha)}` : '';
  $('btn-refresh').hidden = false;
  $('sys').dataset.state = 'online';
  $('sys-status').textContent = repo.source.kind === 'remote' ? 'ONLINE · REMOTE' : 'ONLINE · LOCAL';
  document.title = `RepoLuma — ${repo.name}`;
  document.body.classList.add('has-repo');
  if (!repo.source.git && colorBy !== 'language' && colorBy !== 'risk') { colorBy = 'language'; $('color-select').value = 'language'; }
  graph.setDoc(repo.nodes, { fresh }); // a fresh document clears the graph's state, so the lens state comes after
  graph.setState(lensState(), { quiet: true });
  hud.setRepo(repo);
  panel.setRepo(repo);
  timeline.setRepo(repo);
  insights.setRepo(repo);
  docs.setRepo(repo);
  models.setRepo(repo);
  // A window that showed only files switches to the view the user last used for repositories.
  if (view === 'docs' && !docs.tabs().length && !models.files().length && wantedView !== 'docs') setView(wantedView);
  setHighlight([]);
  paintLegend();
  for (const n of repo.notices) fx.toast('NOTE', n, 'amber');
  fx.toast('ANALYSIS COMPLETE', `${plural(repo.stats.files, 'file')} · ${plural(repo.stats.commits, 'commit')} · health ${repo.health.score}`, 'green');
  if (!readySent) { readySent = true; api.ready({ nodes: repo.nodes.length }); }
}

// ── Files from anywhere ── Every way in (selector, drop, recent list, typed path, menu, "Open with") ends in showOpened.
const fileName = p => String(p).split(/[\\/]/).filter(Boolean).pop() || String(p);
// What is open besides a repository. With nothing open the start screen shows.
function paintShell() {
  const names = [...models.files().map(f => f.name), ...docs.tabs().map(t => t.file)];
  const any = !!repo || names.length > 0;
  if (!any) choosing = false;
  document.body.classList.toggle('has-doc', any && !choosing);
  $('empty').classList.toggle('as-dialog', any && choosing);
  $('btn-back-open').hidden = !any;
  document.querySelectorAll('#view-switch [data-view]').forEach(b => { b.disabled = !repo && REPO_VIEWS.includes(b.dataset.view); });
  if (repo) return;
  $('file-name').textContent = names.length === 1 ? names[0] : names.length ? `${names.length} files` : '';
  $('file-name').title = names.join('\n');
  $('sys').dataset.state = any ? 'online' : 'idle';
  $('sys-status').textContent = any ? 'ONLINE · FILES' : 'STANDBY';
  document.title = names.length ? `RepoLuma — ${names.length === 1 ? names[0] : `${names.length} files`}` : 'RepoLuma';
}
// Large files (a database dump) take a few seconds: the top bar and the start screen say what is read.
function showReading(names) {
  const what = names?.length ? (names.length === 1 ? names[0] : `${names.length} files`) : null;
  $('start-drop').classList.toggle('busy', !!what);
  $('start-drop-title').textContent = what ? `READING ${what}…` : 'DROP FILES HERE';
  if (busy) return; // an analysis shows its own progress
  $('analyzing').hidden = !what;
  $('analyzing-text').textContent = what ? `READING ${what}` : 'ANALYZING';
}
async function openPaths(paths) {
  if (!paths?.length) return;
  showReading(paths.map(fileName));
  try { await showOpened(await api.filesOpen(paths)); } catch (e) { banner(clean(e)); } finally { showReading(null); }
}
async function chooseFiles() {
  try { const found = await api.filesDialog(); if (found) await showOpened(found); } catch (e) { banner(clean(e)); } finally { showReading(null); }
}
// found: what the files are, from the main process: { folders, docs, models, failed }.
async function showOpened({ folders = [], docs: tabs = [], models: schemas = [], failed = [] }) {
  showReading(null);
  failed.slice(0, 4).forEach(banner);
  if (failed.length > 4) banner(`${failed.length - 4} more files could not be opened.`);
  // The first folder is analyzed here when this window has no repository yet; every other one gets its own window.
  const [first, ...rest] = folders;
  if (first && !repo && !busy) { $('source-input').value = first; analyze(first); } else if (first) api.openCodeWindow(first);
  rest.forEach(dir => api.openCodeWindow(dir));
  if (tabs.length || schemas.length) {
    choosing = false;
    if (tabs.length) docs.openAll(tabs, { show: !schemas.length });
    const read = schemas.length ? models.add(schemas) : null;
    paintShell();
    setView(schemas.length ? 'models' : 'docs');
    paintRecent();
    await read;
    if (tabs.length && schemas.length) fx.toast('ALSO OPENED', `${plural(tabs.length, 'file')} in DOCS.`);
  }
  if (!readySent && !repo && !busy) { readySent = true; api.ready({ nodes: 0 }); }
}
api.onFilesReading(showReading);
api.onFilesOpen(showOpened);
api.onOpenedChanged(file => models.changed(file));
api.onDocsOpen(info => showOpened({ docs: [info] })); // a document window that docks
api.onDocsDetached(({ path }) => docs.removed(path));
const dropzone = createDropzone({
  api,
  lines: [['SQL, database, Python models', 'tables and relations'], ['Document, data or code file', 'a map in a tab'], ['Folder', 'repository analysis']],
  onPaths: openPaths,
  onMissing: () => banner('What you dropped is not a file on this computer. Save it first, then drop the file.'),
});

// ── Start screen ──
let recentFiles = [];
async function paintRecent() {
  const list = (await api.repoRecent().catch(() => [])) || [];
  $('recent').innerHTML = list.length ? `<h3>RECENT REPOSITORIES</h3>${list.slice(0, 8).map(r => `<button data-source="${esc(r.input)}"><b>${r.kind === 'remote' ? '☁ ' : '⌂ '}${esc(r.name)}</b><small>${esc(r.input)}</small></button>`).join('')}` : '';
  recentFiles = (await api.recent().catch(() => [])) || [];
  $('recent-docs').innerHTML = recentFiles.length ? `<h3>RECENT FILES</h3>${recentFiles.slice(0, 8).map(r => `<button data-doc="${esc(r.path)}"><b><span class="fmt" style="--c:${r.badge.color}">${esc(r.badge.short)}</span> ${esc(r.name)}</b><small>${esc(r.dir)}</small></button>`).join('')}` : '';
  document.querySelector('.start-lists').classList.toggle('two', !!list.length && !!recentFiles.length);
}
$('btn-file').onclick = chooseFiles;
$('start-drop').onclick = chooseFiles; // the whole box, also its button
$('recent-docs').onclick = e => { const b = e.target.closest('[data-doc]'); if (b) openPaths([b.dataset.doc]); };
// The source box takes a folder, a Git URL, or the path of a file.
$('source-form').onsubmit = async e => {
  e.preventDefault();
  const text = $('source-input').value.trim();
  if (!text || busy) return;
  const url = /^(https?|ssh|git):\/\//i.test(text) || /^[\w.-]+@[\w.-]+:/.test(text);
  const found = url ? null : await api.filesOpen([text]).catch(() => null);
  if (found && !found.folders.length && !found.missing) showOpened(found);
  else analyze(text);
};
$('btn-folder').onclick = async () => { const dir = await api.repoChooseFolder(); if (dir) { $('source-input').value = dir; analyze(dir); } };
$('recent').onclick = e => { const b = e.target.closest('[data-source]'); if (b) { $('source-input').value = b.dataset.source; analyze(b.dataset.source); } };
function openSource() {
  choosing = true;
  paintShell();
  paintRecent();
  $('source-input').focus();
  $('source-input').select();
}
function closeSource() { choosing = false; paintShell(); }
$('btn-back-open').onclick = closeSource;
$('btn-open').onclick = openSource;
$('btn-refresh').onclick = () => input && analyze(input);
$('btn-command').onclick = () => palette.open();
$('btn-settings').onclick = () => settings.open();
$('btn-export').onclick = () => { $('export-menu').open = false; if (graph.exportSvg()) fx.toast('IMAGE EXPORTED', 'Choose where to save the SVG.'); };
$('btn-export-md').onclick = async () => { $('export-menu').open = false; const f = await api.repoExport(); if (f) fx.toast('REPORT SAVED', f, 'green'); };
document.addEventListener('click', e => { if (!e.target.closest('#export-menu')) $('export-menu').open = false; });

// ── Command palette ──
// AI commands: explain what the inspector shows, turn AI on or off, choose the tool.
function aiCommands(cmd) {
  const s = aiStatus();
  const out = [];
  const cur = repo && panel.current();
  if (s?.enabled && s.active && cur?.type === 'node') out.push(cmd(`AI: Explain ${cur.id === '#root' ? 'this repository' : cur.id} (${s.active.by})`, '', () => { panel.show(cur.id); setTimeout(() => $('panel-content').querySelector('[data-act="explain"]')?.click(), 0); }));
  out.push(cmd('AI: Settings…', '', openAiSettings));
  out.push(s?.enabled ? cmd('AI: Turn off', '', () => setAi({ enabled: false })) : cmd('AI: Turn on', '', () => setAi({ enabled: true }).then(openAiSettings)));
  if (s?.enabled) for (const p of s.providers || []) out.push(cmd(`AI: Use ${p.label}`, p.id === s.provider ? 'active' : '', () => setAi({ provider: p.id })));
  return out;
}
function paletteItems() {
  const cmd = (title, keys, run) => ({ kind: 'command', title, keys, run });
  const p = settings.get();
  const items = [
    cmd('Open file: SQL, database, document, data, code…', 'O', chooseFiles),
    cmd('Open another folder or Git URL…', 'Ctrl O', openSource),
    cmd('Analyze in a new window…', '', () => api.openCodeWindow(null)),
    cmd('Show the downloaded repositories folder', '', () => api.repoCacheFolder()),
    cmd('Refresh: fetch and analyze again', 'Ctrl R', () => input && analyze(input)),
    cmd('View: Map', '1', () => setView('map')),
    cmd('View: Skill tree', '2', () => setView('skills')),
    cmd('View: Code city (3D)', '3', () => setView('city')),
    cmd('View: Timeline', '4', () => setView('timeline')),
    cmd('View: Insights', '5', () => setView('insights')),
    cmd('View: Documents', '6', () => setView('docs')),
    cmd('View: Data models', '7', () => setView('models')),
    cmd('Find a document in this repository', '', () => { setView('docs'); docs.focusLibrary(); }),
    ...Object.entries(MODES).map(([k, m]) => cmd(`Color by: ${m.label}`, colorBy === k ? 'active' : '', () => { $('color-select').value = k; $('color-select').onchange({ target: $('color-select') }); })),
    cmd('Clear highlight', 'Esc', () => setHighlight([])),
    cmd('Fit view', 'R', () => graph.resetCamera()),
    cmd('Toggle focus mode', 'F', () => workspace.toggleFocus()),
    cmd('Toggle repository panel', 'T', () => workspace.toggleSidebar()),
    cmd('Find files', '/', () => hud.focusSearch(false)),
    cmd('Search in code…', 'Ctrl Shift F', () => hud.focusSearch(true)),
    cmd('Export graph image (SVG)', '', () => $('btn-export').onclick()),
    cmd('Export codebase report (Markdown)', '', () => $('btn-export-md').onclick()),
    cmd('Settings…', 'Ctrl ,', () => settings.open()),
    ...aiCommands(cmd),
    cmd('Theme: Auto (follow the system)', p.theme === 'auto' ? 'active' : '', () => settings.set({ theme: 'auto' })),
    ...THEMES.map(t => cmd(`Theme: ${t.name} (${t.mode})`, p.theme === t.id ? 'active' : '', () => settings.set({ theme: t.id }))),
    ...FONTS.map(f => cmd(`Font: ${f.name}`, p.font === f.id ? 'active' : '', () => settings.set({ font: f.id }))),
    ...[['full', 'Full'], ['light', 'Light'], ['off', 'Off']].map(([v, name]) => cmd(`Effects: ${name}`, p.fx === v ? 'active' : '', () => settings.set({ fx: v }))),
  ];
  items.push(...recentFiles.map(r => ({ kind: 'recent', title: `Open recent: ${r.name}`, hint: r.dir, run: () => openPaths([r.path]) })));
  if (!repo) return items;
  const cur = panel.current();
  if (cur?.type === 'node') items.unshift(cmd(`Timeline of ${cur.id === '#root' ? 'the repository' : cur.id}`, '', () => { timeline.setPath(cur.id); setView('timeline'); }));
  items.push(...repo.nodes.filter(n => n.id !== '#root').map(n => ({ kind: 'section', title: n.title + (n.kind === 'dir' ? '/' : ''), hint: n.path, run: () => select(n.id) })));
  items.push(...repo.refs.branches.concat(repo.refs.remotes).slice(0, 150).map(b => ({ kind: 'recent', title: `Branch: ${b.name}`, hint: `updated ${ago(b.ts)}`, run: () => panel.showBranch(b.name) })));
  items.push(...repo.versions.slice(0, 100).map(v => ({ kind: 'recent', title: `Version ${v.name}`, hint: `${day(v.at)} · ${plural(v.commits, 'commit')}`, run: () => showVersion(v.name) })));
  items.push(...repo.contributors.slice(0, 100).map(c => ({ kind: 'recent', title: `Person: ${c.name}`, hint: `${plural(c.commits, 'commit')} · last ${ago(c.last)}`, run: () => showPerson(c.email) })));
  items.push(...repo.commits.slice(0, 400).map(c => ({ kind: 'recent', title: c.s, hint: `${shortSha(c.h)} · ${repo.contributors[c.a]?.name || ''} · ${ago(c.t)}`, run: () => showCommit(c.h) })));
  return items;
}
const palette = createPalette($('palette'), { items: paletteItems });

// ── Keyboard ──
window.addEventListener('keydown', e => {
  if (palette.isOpen() || settings.isOpen()) return;
  const typing = e.target.closest?.('input, textarea, select, [contenteditable="true"]');
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && ['k', 'K', 'p', 'P'].includes(e.key)) { e.preventDefault(); return palette.open(); }
  if (ctrl && e.key === ',') { e.preventDefault(); return settings.open(); }
  if (ctrl && !e.altKey && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); return openSource(); } // Ctrl+Alt+O is the menu's Open File
  if (ctrl && (e.key === 'r' || e.key === 'R')) { e.preventDefault(); return repo ? analyze(input) : models.reread(); }
  if (ctrl && e.shiftKey && (e.key === 'F' || e.key === 'f') && repo) { e.preventDefault(); return hud.focusSearch(true); }
  if (e.key === 'Escape') {
    if (choosing) return closeSource();
    if ($('export-menu').open) return ($('export-menu').open = false);
    if (view === 'models' && !typing && models.escape()) return;
    if (typing && e.target.id === 'search' && e.target.value) return hud.clearSearch();
    if (typing) return e.target.blur();
    if (workspace.isFocus()) return workspace.toggleFocus();
    if (panel.isOpen()) return panel.hide();
    if (highlight.ids.length) return setHighlight([]);
    return;
  }
  if (typing || ctrl || e.altKey) return;
  if (e.key === 'o' || e.key === 'O') { e.preventDefault(); return chooseFiles(); }
  if (!document.body.classList.contains('has-doc')) return;
  if (!repo) {
    const run = { 6: () => setView('docs'), 7: () => setView('models'), f: () => workspace.toggleFocus(), t: () => workspace.toggleSidebar() }[e.key.toLowerCase()];
    if (run) { e.preventDefault(); run(); }
    return;
  }
  const arrows = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  if (arrows[e.key] && !e.target.closest?.('#panel, #hud, .tl-list') && (view === 'map' || view === 'skills')) {
    if (view === 'skills' && !panel.isOpen() && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.target.closest?.('[data-node]')) {
      e.preventDefault();
      return graph.stepSkill(e.key === 'ArrowLeft' ? -1 : 1);
    }
    if (graph.navigate(arrows[e.key])) e.preventDefault();
    return;
  }
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const actions = {
    '/': () => hud.focusSearch(),
    r: () => graph.resetCamera(),
    f: () => workspace.toggleFocus(),
    t: () => workspace.toggleSidebar(),
    '+': () => graph.zoom(1.25), '=': () => graph.zoom(1.25), '-': () => graph.zoom(0.8),
    1: () => setView('map'), 2: () => setView('skills'), 3: () => setView('city'), 4: () => setView('timeline'), 5: () => setView('insights'), 6: () => setView('docs'), 7: () => setView('models'),
  };
  if (actions[key]) { e.preventDefault(); actions[key](); }
});

// ── Start ──
try {
  const saved = localStorage.getItem('mdgraph-code-color');
  if (MODES[saved]) colorBy = saved;
  else if (saved === 'hotspots') colorBy = 'risk'; // the mode's name before 0.5
  const pane = localStorage.getItem('mdgraph-code-pane');
  view = VIEWS.includes(pane) && pane !== 'city' ? pane : 'map'; // never open WebGL by itself
} catch {}
const wantedView = view;
$('color-select').value = colorBy;
setView(view);
paintShell();
paintRecent();
api.onRepoStart(source => { $('source-input').value = source; analyze(source); });
setTimeout(() => { if (!repo && !busy) $('source-input').focus(); }, 50);
// A window that stays on the start screen still reports that it is ready (used by the automated checks).
setTimeout(() => { if (!repo && !busy && !docs.tabs().length && !models.files().length && $('analyzing').hidden && !readySent) { readySent = true; api.ready({ nodes: 0 }); } }, 2500);
