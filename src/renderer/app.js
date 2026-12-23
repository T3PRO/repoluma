// Document page entry. The same page runs as a document window or as a document tab inside a workspace window
// (embed mode, in an iframe). It wires main-process events to the graph, reader, HUD, palette and settings,
// plus keyboard, drag-and-drop, detach / dock, and pausing while its tab is hidden.
import './fonts.js';
import './hud.css';
import './source.css';
import './docs.css';
import { createGraph } from './graph.js';
import { createPanel } from './panel.js';
import { createHud } from './hud.js';
import { setupWorkspace } from './workspace.js';
import { createSettings } from './settings.js';
import { createPalette } from './palette.js';
import { createFx } from './fx.js';
import { FONTS, THEMES } from './prefs.js';
import { esc, neighbors, nodePath } from './model.js';
import { createDocLens } from './doclens.js';
import { createDropzone } from './dropzone.js';
import { mountAiChip, onAi, aiStatus, setAi } from './ai.js';

const api = window.api;
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const token = params.get('token');
const embed = params.get('embed') === '1';
document.body.classList.toggle('embed', embed);
let doc = null;
let state = null;
let readySent = false;
let recent = [];
let graph = null;
let pendingView = null;
let lastStatus = null;

// Characters per card line for the current interface font, measured once fonts have loaded.
async function measureFont() {
  const stack = getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim();
  try { await document.fonts.load(`650 12.5px ${stack}`); } catch {}
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = `650 12.5px ${stack}`;
  const sample = 'Architecture data migration rollout risks';
  const avg = ctx.measureText(sample).width / sample.length;
  return { cpl: Math.max(14, Math.min(34, Math.floor(184 / avg))) };
}

let shownTheme = null;
const settings = createSettings($('settings'), {
  onChange: () => {
    // The map follows CSS on its own; the WebGL view needs a redraw for a new theme.
    const theme = document.documentElement.dataset.theme;
    const newTheme = shownTheme !== null && theme !== shownTheme;
    shownTheme = theme;
    if (!graph) return;
    measureFont().then(m => graph.setMetrics(m));
    if (newTheme) graph.refresh();
  },
});
const fx = createFx({ prefs: settings.get });
// AI settings: in a document tab they open in the repository window around it.
const openAiSettings = () => (embed ? parent.postMessage({ type: 'atlas-settings', section: 'ai' }, '*') : settings.open({ section: 'ai' }));
// ANALYZE runs with the AI tool in use; with AI off it opens the AI settings instead.
function analyze() {
  const s = aiStatus();
  if (s?.enabled && s.active) api.analyze();
  else openAiSettings();
}
const select = id => {
  panel.show(id);
  graph.focus(id);
};
// Local relations (found in the file itself, like matching keys between sheets) join the AI's relations.
const lensFor = (nodes, s) => createDocLens(nodes, s, doc?.links || []);
graph = createGraph($('graph'), { onSelect: select, onProgress: celebrate, prefs: settings.get, lensFor, webgl: { '3d': () => import('./graph3d.js') } });
document.querySelectorAll('#view-switch [data-view]').forEach(b => { b.onclick = () => { if (b.dataset.view !== graph.getView()) graph.setView(b.dataset.view); }; });
// Start without WebGL; the heavier 3D view is opened explicitly each session.
graph.setView(graph.savedView() === 'skills' ? 'skills' : 'map');
const panel = createPanel($('panel-content'), {
  api,
  onFly: select,
  onBranch: id => graph.focusTopic(id),
  onClose: () => graph.clearSelection(),
  onChange: () => {
    graph.setState(state);
    hud.setState(state);
    relay();
  },
  onReadSize: d => settings.set({ readSize: settings.get().readSize + d }),
  aiInfo: () => { const s = aiStatus(); return s?.enabled && s.active ? { on: true, by: s.active.by } : { on: false }; },
  onAiSettings: openAiSettings,
});
const workspace = setupWorkspace();
$('btn-overview').onclick = () => graph.overview();
const hud = createHud({
  onOpen: () => api.openDialog(),
  onAnalyze: analyze,
  onStop: () => api.analyzeCancel(),
  onPick: select,
  onTopic: id => graph.focusTopic(id),
  onOrphans: list => panel.showOrphans(list),
  onSearch: ids => graph.highlight(ids),
});
const palette = createPalette($('palette'), { items: paletteItems });
mountAiChip($('btn-ai'), { onOpen: openAiSettings });
onAi(s => { hud.setAi(s); panel.aiChanged(); });
measureFont().then(m => graph.setMetrics(m));

function title(id) {
  return doc?.nodes.find(n => n.id === id)?.title || id;
}

// Unlock and level-up notices: Skyrim-style lines in the sky, HUD toasts elsewhere.
function celebrate({ unlocked, ups, levelUp, view }) {
  const sky = view === 'skills';
  if (unlocked.length === 1) sky ? graph.note(`Perk unlocked · ${title(unlocked[0])}`) : fx.toast('SECTION COMPLETE', title(unlocked[0]), 'green');
  else if (unlocked.length > 1) sky ? graph.note(`${unlocked.length} perks unlocked`) : fx.toast('SECTIONS COMPLETE', `${unlocked.length} sections finished`, 'green');
  if (sky) for (const u of ups.slice(0, 2)) graph.note(`${title(u.id)} increased to ${u.to}`);
  if (levelUp) sky ? graph.note(`Level up · ${levelUp}`) : fx.toast('LEVEL UP', `Document level ${levelUp}`, 'accent');
}

function stepSection(d) {
  if (!doc) return;
  const current = panel.current() || doc.nodes[0].id;
  const n = neighbors(doc.nodes, current)[d > 0 ? 'next' : 'prev'];
  if (n) select(n.id);
  else if (!panel.current()) select(current);
}

async function exportDecisions() {
  if (!doc) return;
  const file = await api.exportDecisions();
  if (file) fx.toast('REPORT SAVED', file, 'green');
}

function exportImage() {
  if (graph.exportSvg()) fx.toast('IMAGE EXPORTED', 'Choose where to save the SVG.');
}

// What a detach or dock carries over: the view, the open item and the isolated branch.
const viewState = () => ({ view: graph.getView(), selected: panel.current(), root: graph.getRoot() });
async function detach() {
  const r = await api.docDetach(viewState());
  if (!r?.ok) fx.toast('NOT DETACHED', 'This document is not in a repository window.', 'amber');
}
async function dock() {
  const r = await api.docDock(viewState());
  if (!r?.ok) { $('btn-dock').hidden = true; fx.toast('NOT DOCKED', 'Its repository window was closed.', 'amber'); }
}
$('btn-detach').hidden = !embed;
$('btn-detach').onclick = detach;
$('btn-dock').onclick = dock;

// AI commands: analyze or stop, turn AI on or off, choose the tool.
function aiCommands(cmd) {
  const s = aiStatus();
  const on = !!(s?.enabled && s.active);
  const out = [];
  if (lastStatus?.running) out.push(cmd('AI: Stop the analysis', '', () => api.analyzeCancel()));
  else if (on && doc) out.push(cmd(`AI: ${lastStatus?.analyzed ? 'Analyze this document again' : 'Analyze this document'} (${s.active.by})`, 'Ctrl Shift A', () => api.analyze()));
  out.push(cmd('AI: Settings…', '', openAiSettings));
  out.push(s?.enabled ? cmd('AI: Turn off', '', () => setAi({ enabled: false })) : cmd('AI: Turn on', '', () => setAi({ enabled: true }).then(() => openAiSettings())));
  if (s?.enabled) for (const p of s.providers || []) out.push(cmd(`AI: Use ${p.label}`, p.id === s.provider ? 'active' : '', () => setAi({ provider: p.id })));
  return out;
}

function paletteItems() {
  const cmd = (title, keys, run) => ({ kind: 'command', title, keys, run });
  const p = settings.get();
  const items = [
    ...(embed ? [cmd('Detach: move this document into its own window', '', detach)] : [cmd('Open file: document, SQL, data, code…', 'Ctrl O', () => api.openDialog())]),
    ...(!embed && !$('btn-dock').hidden ? [cmd('Dock: back into the repository window', '', dock)] : []),
    cmd('Analyze a repository (folder or Git URL)…', 'Ctrl Shift O', () => api.openCodeWindow(null)),
    ...aiCommands(cmd),
    cmd('View: Document map', '1', () => graph.setView('map')),
    cmd('View: Skill tree (constellations)', '2', () => graph.setView('skills')),
    cmd('View: 3D explorer', '3', () => graph.setView('3d')),
    cmd('Fit graph to screen', 'R', () => graph.resetCamera()),
    cmd('Overview: entire document', '', () => graph.overview()),
    cmd('Next section', ']', () => stepSection(1)),
    cmd('Previous section', '[', () => stepSection(-1)),
    cmd('Toggle focus mode', 'F', () => workspace.toggleFocus()),
    cmd('Toggle topics sidebar', 'T', () => workspace.toggleSidebar()),
    cmd('Search sections', '/', () => hud.focusSearch()),
    cmd('Export graph image (SVG)', '', exportImage),
    cmd('Export decisions report (Markdown)', '', exportDecisions),
    cmd('Settings…', 'Ctrl ,', () => settings.open()),
    cmd('Text size: larger', 'Ctrl +', () => settings.set({ size: p.size + 1 })),
    cmd('Text size: smaller', 'Ctrl −', () => settings.set({ size: p.size - 1 })),
    cmd('Reading text: larger', '', () => settings.set({ readSize: p.readSize + 1 })),
    cmd('Reading text: smaller', '', () => settings.set({ readSize: p.readSize - 1 })),
    cmd('Theme: Auto (follow the system)', p.theme === 'auto' ? 'active' : '', () => settings.set({ theme: 'auto' })),
    ...THEMES.map(t => cmd(`Theme: ${t.name} (${t.mode})`, p.theme === t.id ? 'active' : '', () => settings.set({ theme: t.id }))),
    ...FONTS.map(f => cmd(`Font: ${f.name}`, p.font === f.id ? 'active' : '', () => settings.set({ font: f.id }))),
    ...[['full', 'Full'], ['light', 'Light'], ['off', 'Off']].map(([v, name]) => cmd(`Effects: ${name}`, p.fx === v ? 'active' : '', () => settings.set({ fx: v }))),
    ...(embed ? [] : recent.filter(r => r.path !== doc?.path).map(r => ({ kind: 'recent', title: `Open recent: ${r.name}`, hint: r.dir, run: () => api.openPath(r.path) }))),
  ];
  if (doc) items.push(...doc.nodes.map(n => ({ kind: 'section', title: n.title, hint: nodePath(doc.nodes, n.id).slice(0, -1).join(' › '), run: () => select(n.id) })));
  return items;
}

async function loadRecent() {
  if (embed) return;
  recent = (await api.recent().catch(() => [])) || [];
  $('recent').innerHTML = recent.length
    ? `<h3>RECENT FILES</h3>${recent.slice(0, 6).map(r => `<button data-path="${esc(r.path)}"><b>${esc(r.name)}</b><small>${esc(r.dir)}</small></button>`).join('')}`
    : '';
}
$('recent').onclick = e => {
  const b = e.target.closest('[data-path]');
  if (b) api.openPath(b.dataset.path);
};
loadRecent();

$('btn-command').onclick = () => palette.open();
$('btn-code').onclick = () => api.openCodeWindow(null);
$('code-form').onsubmit = e => { e.preventDefault(); api.openCodeWindow($('code-input').value.trim() || null); $('code-input').value = ''; };
$('btn-settings').onclick = () => settings.open();
$('btn-export').onclick = () => { $('export-menu').open = false; exportImage(); };
$('btn-export-md').onclick = () => { $('export-menu').open = false; exportDecisions(); };
document.addEventListener('click', e => { if (!e.target.closest('#export-menu')) $('export-menu').open = false; });

// A document tab tells its workspace window what to show on the tab: title, analysis and change state.
function relay() {
  if (!embed || !doc) return;
  const s = lastStatus || {};
  let open = 0;
  for (const e of Object.values(state?.nodes || {})) for (const q of e.questions || []) if (!q.done) open++;
  parent.postMessage({ type: 'atlas-doc-status', path: doc.path, title: doc.nodes[0]?.title || doc.name, running: !!s.running, loading: !!s.loading, stale: !!s.stale, analyzed: !!s.analyzed, open }, '*');
}

function applyView(v) {
  if (!v || !doc) return;
  if (v.view && v.view !== graph.getView()) graph.setView(v.view);
  if (v.root && v.root !== '#root' && doc.nodes.some(n => n.id === v.root)) graph.focusTopic(v.root);
  if (v.selected && doc.nodes.some(n => n.id === v.selected)) select(v.selected);
}

api.onDoc(d => {
  const fresh = d.path !== doc?.path;
  doc = d;
  hud.setDoc(d);
  graph.setDoc(d.nodes, { fresh });
  panel.setDoc(d.nodes, { fresh, meta: d });
  $('btn-dock').hidden = embed || !d.dockable;
  if (fresh) {
    if (!embed) document.title = `RepoLuma — ${d.name}`;
    fx.boot({ name: d.name, sections: d.nodes.length, words: d.nodes.reduce((s, n) => s + n.words, 0), format: d.format, meta: d.meta });
    loadRecent();
    if (pendingView) { const v = pendingView; pendingView = null; setTimeout(() => applyView(v), 0); }
  }
  relay();
  if (!readySent) {
    readySent = true;
    api.ready({ nodes: d.nodes.length });
  }
});
api.onState(s => {
  state = s;
  graph.setState(s, { quiet: true });
  panel.setState(s);
  hud.setState(s);
  relay();
});
api.onStatus(s => {
  lastStatus = s;
  graph.setScanning(s.running || !!s.loading);
  hud.setStatus(s);
  relay();
});
api.onDockable(on => { $('btn-dock').hidden = embed || !on; });
api.onNotice(text => hud.notice(text));

// A hidden tab stops its animations; the workspace window says when it shows again.
window.addEventListener('message', e => {
  if (e.source !== parent || !e.data || typeof e.data !== 'object') return;
  if (e.data.type === 'atlas-visibility') {
    document.documentElement.toggleAttribute('data-paused', !e.data.visible);
    if (e.data.visible) graph.refresh();
  } else if (e.data.type === 'atlas-view' && e.data.view) applyView(e.data.view);
});
window.addEventListener('pagehide', () => api.docRelease());

window.addEventListener('keydown', e => {
  if (palette.isOpen() || settings.isOpen()) return;
  const typing = e.target.closest?.('input, textarea, select, [contenteditable="true"]');
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && !e.altKey && ['k', 'K', 'p', 'P'].includes(e.key)) { e.preventDefault(); return palette.open(); }
  if (ctrl && e.key === ',') { e.preventDefault(); return settings.open(); }
  if (ctrl && e.shiftKey && (e.key === 'A' || e.key === 'a')) { e.preventDefault(); return analyze(); }
  if (ctrl && e.shiftKey && (e.key === 'O' || e.key === 'o')) { e.preventDefault(); return api.openCodeWindow(null); }
  if (ctrl && !e.shiftKey && (e.key === 'o' || e.key === 'O') && !embed) { e.preventDefault(); return api.openDialog(); }
  if (ctrl && !typing && (e.key === '=' || e.key === '+')) { e.preventDefault(); return settings.set({ size: settings.get().size + 1 }); }
  if (ctrl && !typing && e.key === '-') { e.preventDefault(); return settings.set({ size: settings.get().size - 1 }); }
  if (ctrl && !typing && e.key === '0') { e.preventDefault(); return settings.set({ size: 13, readSize: 15 }); }
  if (e.key === 'Escape') {
    if ($('export-menu').open) return ($('export-menu').open = false);
    if (e.target.id === 'search' && e.target.value) return hud.clearSearch();
    if (typing) return e.target.blur(); // first Esc leaves the answer box; the next one closes the reader
    if (workspace.isFocus()) return workspace.toggleFocus();
    return panel.hide();
  }
  if (typing || ctrl || e.altKey) return;
  const inPanel = e.target.closest?.('#panel, #hud, #palette, #settings');
  const arrows = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  if (arrows[e.key] && !inPanel) {
    if (graph.getView() === 'skills' && !panel.current() && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.target.closest?.('[data-node]')) {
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
    '+': () => graph.zoom(1.25),
    '=': () => graph.zoom(1.25),
    '-': () => graph.zoom(0.8),
    o: () => api.openDialog(),
    1: () => graph.setView('map'),
    2: () => graph.setView('skills'),
    3: () => graph.setView('3d'),
    ']': () => stepSection(1),
    '[': () => stepSection(-1),
  };
  if (actions[key] && doc) {
    e.preventDefault();
    actions[key]();
  }
});

// Files dropped on a document: its window opens them (a document tab lets the workspace window around it show the overlay).
createDropzone({
  api,
  host: embed ? parent : null,
  lines: [['Document, data or code file', 'opens here'], ['SQL with tables, data models, folder', 'opens in a repository window']],
  onPaths: paths => api.openPath(paths),
  onMissing: () => hud.notice('What you dropped is not a file on this computer. Save it first, then drop the file.'),
});

// Join the document this page was opened for.
if (token) {
  api.docHello(token).then(r => {
    if (!r?.ok) return;
    $('btn-dock').hidden = embed || !r.dockable;
    // A document that was already loaded arrives before this reply; a new one arrives after it.
    if (doc) applyView(r.view);
    else pendingView = r.view || null;
  });
}
