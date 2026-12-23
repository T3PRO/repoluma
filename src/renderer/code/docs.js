// DOCS view of a workspace window: a library of every document in the repository (Markdown, PDF, Word, Excel,
// CSV, text), and tabs for documents, data and code files from anywhere. Each tab is the full document analyzer
// (index.html in embed mode) in an iframe. Hidden tabs are paused; only a few stay loaded, the rest reload when shown.
import { esc } from '../model.js';
import { FORMATS, CODE, formatOf, badgeOf } from '../../docs/formats.js';
import { ago, bytes, num, plural } from './format.js';

const MAX_LIVE = 5;
const badge = file => { const f = badgeOf(file); return `<span class="fmt" style="--c:${f.color}" title="${esc(f.label)}">${esc(f.short)}</span>`; };
const clean = e => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function createDocsPane(el, { api, toast, onCount, onTabs, onOpenFiles }) {
  let repo = null, filter = '', kind = 'all', active = 'library', visible = false, peek = {};
  const tabs = []; // { path, rel, name, format, token, frame, title, status, used, view }
  const loose = []; // files opened without being part of the repository

  el.innerHTML = `<div class="doc-tabs" role="tablist" aria-label="Documents"><button class="doc-tab lib" data-tab="library" role="tab" aria-selected="true" title="Every document in this repository">▦ LIBRARY <b class="lib-count">0</b></button><div class="doc-tab-list"></div>
      <span class="spacer"></span><button class="doc-open" title="Open files from anywhere (O), or drop them here">OPEN FILE</button></div>
    <div class="doc-library"></div>
    <div class="doc-frames"></div>`;
  const tabList = el.querySelector('.doc-tab-list');
  const library = el.querySelector('.doc-library');
  const frames = el.querySelector('.doc-frames');

  const docsOf = () => {
    const files = repo ? repo.nodes.filter(n => n.kind === 'file' && formatOf(n.id)) : [];
    return [...files.map(n => ({ rel: n.id, path: n.id, name: n.title, dir: n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : '', format: formatOf(n.id).id, size: n.bytes, last: n.last, lines: n.lines })),
      ...loose.filter(l => !files.some(f => f.id === l.rel))];
  };

  function paintLibrary() {
    const all = docsOf();
    el.querySelector('.lib-count').textContent = num(all.length);
    onCount?.(all.length);
    const counts = {};
    for (const d of all) counts[d.format] = (counts[d.format] || 0) + 1;
    const q = filter.trim().toLowerCase();
    const shown = all.filter(d => (kind === 'all' || d.format === kind) && (!q || d.name.toLowerCase().includes(q) || d.dir.toLowerCase().includes(q)));
    const limit = 400;
    library.innerHTML = `<div class="lib-head">
        <div class="search-box"><input class="lib-search" type="search" placeholder="FIND DOCUMENTS" aria-label="Find documents" value="${esc(filter)}" spellcheck="false"></div>
        <div class="seg lib-kinds" role="radiogroup" aria-label="Format"><button role="radio" data-kind="all" aria-checked="${kind === 'all'}">ALL ${num(all.length)}</button>${[...FORMATS, CODE].filter(f => counts[f.id]).map(f => `<button role="radio" data-kind="${f.id}" aria-checked="${kind === f.id}">${f.short} ${num(counts[f.id])}</button>`).join('')}</div>
      </div>
      ${!all.length ? `<div class="lib-empty"><p>${repo ? 'This repository has no documents RepoLuma can analyze.' : 'No documents yet.'}</p><p class="muted">Drop files here. Markdown, PDF, Word, Excel, CSV, text, JSON, YAML, SQL scripts and code open as tabs.</p><button class="primary doc-open">OPEN FILE</button></div>` : ''}
      <div class="lib-grid">${shown.slice(0, limit).map(d => {
        const p = peek[d.rel];
        const progress = p?.total ? `<span class="lib-prog" title="${p.done} of ${p.total} questions answered"><i style="width:${Math.round((p.done / p.total) * 100)}%"></i></span><small>${p.done}/${p.total} ANSWERED</small>` : p?.analyzed ? '<small>ANALYZED</small>' : '';
        const open = tabs.some(t => t.path === d.path || t.rel === d.rel);
        return `<button class="lib-card hud-frame${open ? ' is-open' : ''}" data-rel="${esc(d.rel)}" title="${esc(d.rel)}">${badge(d.name)}<b>${esc(d.name)}</b><span class="lib-dir">${esc(d.dir || (repo && !d.loose ? 'top level' : d.loose ? 'opened from outside' : ''))}</span>
          <span class="lib-meta">${d.size ? bytes(d.size) : ''}${d.last ? ` · changed ${ago(d.last)}` : ''}</span>${progress}</button>`;
      }).join('')}</div>
      ${shown.length > limit ? `<p class="muted lib-more">Showing ${num(limit)} of ${num(shown.length)}. Type to narrow the list.</p>` : ''}`;
    const input = library.querySelector('.lib-search');
    input.oninput = () => { filter = input.value; const pos = input.selectionStart; paintLibrary(); const again = library.querySelector('.lib-search'); again.focus(); again.setSelectionRange(pos, pos); };
  }

  async function refreshPeek() {
    const rels = docsOf().map(d => d.rel);
    if (!rels.length) return;
    peek = (await api.docsPeek(rels).catch(() => ({}))) || {};
    if (active === 'library') paintLibrary();
  }

  function paintTabs() {
    tabList.innerHTML = tabs.map(t => {
      const s = t.status || {};
      const dot = s.running || s.loading ? '<i class="spinner"></i>' : s.stale ? '<i class="dot amber" title="Changed since analysis"></i>' : s.open ? `<i class="qcount" title="${s.open} open questions">${s.open}</i>` : s.analyzed ? '<i class="dot green" title="Analyzed"></i>' : '';
      return `<button class="doc-tab${active === t.path ? ' on' : ''}" data-tab="${esc(t.path)}" role="tab" aria-selected="${active === t.path}" title="${esc(t.title && t.title !== t.name ? `${t.title}\n${t.path}` : t.path)}">${badge(t.path)}<span>${esc(t.name)}</span>${dot}<i class="x" data-close="${esc(t.path)}" title="Close (middle-click)" role="button" aria-label="Close ${esc(t.name)}">×</i></button>`;
    }).join('');
    el.querySelector('[data-tab="library"]').setAttribute('aria-selected', active === 'library');
    el.querySelector('[data-tab="library"]').classList.toggle('on', active === 'library');
    onTabs?.(tabs.length);
  }

  // Never touch a frame's window before its page has loaded: Electron then skips the preload bridge for the page.
  const post = (t, msg) => { if (!t.loaded) return; try { t.frame?.contentWindow?.postMessage(msg, '*'); } catch {} };
  function visibility() {
    for (const t of tabs) post(t, { type: 'atlas-visibility', visible: visible && active === t.path });
  }

  // Loads (or reloads) a tab's frame. Tokens are single-use per page load, so a reload asks for a new one.
  async function mount(t) {
    if (t.frame) return;
    if (!t.token) {
      try { Object.assign(t, await api.docsEmbed(t.rel || t.path)); } catch (e) { toast?.('CANNOT OPEN', clean(e)); close(t.path); return; }
    }
    const f = document.createElement('iframe');
    f.className = 'doc-frame';
    f.title = t.name;
    f.src = `index.html?embed=1&token=${encodeURIComponent(t.token)}`;
    t.token = null;
    t.frame = f;
    t.loaded = false;
    f.addEventListener('load', () => {
      t.loaded = true;
      f.dataset.loaded = '1'; // from now on its window may be read
      post(t, { type: 'atlas-visibility', visible: visible && active === t.path });
      if (active === t.path) f.focus();
    });
    frames.append(f);
    // Keep only a few tabs loaded: the least recently used hidden one unloads.
    const live = tabs.filter(x => x.frame);
    if (live.length > MAX_LIVE) {
      const old = live.filter(x => x !== t && x.path !== active).sort((a, b) => a.used - b.used)[0];
      if (old) { old.frame.remove(); old.frame = null; old.loaded = false; }
    }
  }

  function show(id) {
    active = id;
    library.hidden = id !== 'library';
    frames.hidden = id === 'library';
    const t = tabs.find(x => x.path === id);
    if (t) {
      t.used = performance.now();
      mount(t);
    }
    for (const x of tabs) if (x.frame) x.frame.hidden = x.path !== id;
    if (id === 'library') { paintLibrary(); refreshPeek(); }
    paintTabs();
    visibility();
    if (t?.frame && t.loaded) setTimeout(() => t.frame?.focus(), 0);
  }

  // info: { path (absolute), name, format, token, view, rel? }
  function add(info) {
    let t = tabs.find(x => x.path === info.path);
    if (!t) {
      t = { path: info.path, rel: info.rel || null, name: info.name, format: info.format, token: info.token, frame: null, title: null, status: null, used: 0 };
      tabs.push(t);
      if (!t.rel && !loose.some(l => l.path === info.path)) loose.push({ rel: info.path, path: info.path, name: info.name, dir: info.path.slice(0, info.path.lastIndexOf('/')), format: info.format, loose: true });
    } else if (info.token && !t.frame) t.token = info.token;
    else if (info.view && t.frame) post(t, { type: 'atlas-view', view: info.view });
    return t;
  }
  function open(info) { show(add(info).path); }
  // Several files at once: a tab for each, and only the first one is loaded and shown: now, or when DOCS is opened next.
  let waiting = null;
  function openAll(list, { show: front = true } = {}) {
    const added = list.map(add);
    if (front && added.length) return show(added[0].path);
    if (added.length) waiting = added[0].path;
    paintTabs();
    paintLibrary();
  }

  async function openRel(rel) {
    const existing = tabs.find(x => x.rel === rel || x.path === rel);
    if (existing) return show(existing.path);
    try {
      const info = await api.docsEmbed(rel);
      open(info);
    } catch (e) {
      toast?.('CANNOT OPEN', clean(e));
    }
  }

  function close(path) {
    const i = tabs.findIndex(x => x.path === path);
    if (i < 0) return;
    const [t] = tabs.splice(i, 1);
    t.frame?.remove();
    if (active === path) show(tabs[Math.min(i, tabs.length - 1)]?.path || 'library');
    else paintTabs();
  }

  el.addEventListener('click', async e => {
    const x = e.target.closest('[data-close]');
    if (x) { e.stopPropagation(); return close(x.dataset.close); }
    const tab = e.target.closest('[data-tab]');
    if (tab) return show(tab.dataset.tab);
    const card = e.target.closest('[data-rel]');
    if (card) {
      const d = docsOf().find(z => z.rel === card.dataset.rel);
      return d?.loose ? openRel(d.path) : openRel(card.dataset.rel);
    }
    const k = e.target.closest('[data-kind]');
    if (k) { kind = k.dataset.kind; return paintLibrary(); }
    if (e.target.closest('.doc-open')) onOpenFiles?.();
  });
  el.addEventListener('auxclick', e => { const tab = e.target.closest('.doc-tab[data-tab]'); if (e.button === 1 && tab && tab.dataset.tab !== 'library') close(tab.dataset.tab); });
  // Tabs report their title and analysis state.
  window.addEventListener('message', e => {
    if (!e.data || e.data.type !== 'atlas-doc-status') return;
    const t = tabs.find(x => x.loaded && x.frame && x.frame.contentWindow === e.source);
    if (!t) return;
    t.title = e.data.title;
    t.status = e.data;
    paintTabs();
  });

  return {
    setRepo(next) {
      repo = next;
      // Tabs from an earlier repository stay open; library cards follow the new one.
      paintLibrary();
      if (visible && active === 'library') refreshPeek();
    },
    openAll, openRel, close,
    removed(path) { close(path); },
    shown() { visible = true; const next = tabs.find(x => x.path === waiting); waiting = null; if (next) return show(next.path); if (active === 'library') { paintLibrary(); refreshPeek(); } visibility(); const t = tabs.find(x => x.path === active); if (t) mount(t).then(() => { if (t.frame) t.frame.hidden = false; }); },
    hidden() { visible = false; visibility(); },
    count: () => docsOf().length,
    tabs: () => tabs.map(t => ({ path: t.path, name: t.title || t.name, file: t.name })),
    focusLibrary() { show('library'); setTimeout(() => library.querySelector('.lib-search')?.focus(), 0); },
    activeTab: () => tabs.find(x => x.path === active) || null,
    docs: docsOf,
  };
}
