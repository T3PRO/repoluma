// MODELS view of a workspace window: DB models (Django, SQLAlchemy) and SQL tables of the repository, and of files opened
// on their own (with or without a repository), as a canvas diagram (loaded on first use), with a source switch (DB
// models, SQL or both side by side with their differences), detail levels, the list of files to read, a schema sidebar
// (counts, search, apps, drift) and an inspector with every field, relation and Meta option.
import { esc, fuzzyScore } from '../model.js';
import { entityPage, pathPage, mermaid, dbml, ddlAll, djangoAll, ddlFor, djangoFor, fileLabel, isFullPath } from './inspect.js';
import { findTables } from './find.js';
import { explainInto } from '../ai.js';

const RING = 2 * Math.PI * 60;
const GROUP_COLORS = ['#3fd8ff', '#a58bff', '#ffc65c', '#ff74b8', '#7fe08a', '#5c9dff', '#ff9b57', '#36e7c4', '#ff7b7b', '#c9a6ff', '#9fe870', '#ffd36e'];
const fmt = n => Number(n || 0).toLocaleString('en');
const ORM_LABEL = { django: 'Django', sqlalchemy: 'SQLAlchemy', sqlmodel: 'SQLModel' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const clean = e => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
// Where the SQL side comes from: .sql files, Alembic migrations (and the head revision), or both.
const sqlSources = sch => {
  const a = sch.alembic;
  const files = sch.files.length - (a ? a.migrations : 0);
  if (!a && files === 1) return fileLabel(sch.files[0]);
  return [a && `${plural(a.migrations, 'Alembic migration')}${a.heads.length === 1 ? ` · head ${a.heads[0]}` : a.heads.length > 1 ? ` · ${a.heads.length} heads` : ''}`, files > 0 && plural(files, 'SQL file')].filter(Boolean).join(' · ');
};
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

export function createModelsPane(el, hudEl, { api, panel, takePanel, toast, prefs, onCount, onSource, onAiSettings, onOpenFiles, onFiles }) {
  let repo = null, data = null, loading = null, visible = false;
  const opened = new Map(); // files opened on their own: full path → name
  let source = store.get('mdgraph-models-source') || 'django';
  let detail = store.get('mdgraph-models-detail') || 'all';
  const hidden = { django: new Set(), sql: new Set() };
  let views = { django: null, sql: null }, viewMod = null, current = null; // current: { side, id } shown in the inspector
  let searchResults = [];
  let chosen, ticked = new Set(), repoKey = null; // chosen: the files to read; undefined or null = the default ones
  let turn = 0; // a newer read makes an older one that is still running void

  el.innerHTML = `<div class="mv-bar">
      <div class="seg mv-sources" role="radiogroup" aria-label="Source"><button role="radio" data-src="django" title="DB models: Django models, and SQLAlchemy or SQLModel classes (FastAPI, Flask)">DB MODELS<b></b></button><button role="radio" data-src="sql" title="Tables from .sql files (schema dumps and migrations) and from Alembic migrations">SQL<b></b></button><button role="radio" data-src="both" title="DB models and SQL tables side by side, with their differences">BOTH</button></div>
      <div class="seg mv-details" role="radiogroup" aria-label="Detail"><button role="radio" data-detail="names" title="Model names only">NAMES</button><button role="radio" data-detail="keys" title="Keys and relations only">KEYS</button><button role="radio" data-detail="all" title="Every field">ALL FIELDS</button></div>
      <button class="mv-atlas" hidden title="Back to all models (Esc)">◂ ALL MODELS</button>
      <span class="mv-status"></span>
      <div class="mv-files" hidden>
        <button class="btn mv-files-btn" type="button" aria-haspopup="dialog" aria-expanded="false" title="Choose the files to draw and check"><span>SQL FILES</span><b></b><em></em></button>
        <div class="mv-files-pop" role="dialog" aria-label="Choose files" hidden>
          <div class="mv-files-head"><input class="mv-files-filter" type="text" placeholder="FILTER FILES" aria-label="Filter the file list" autocomplete="off" spellcheck="false"><button type="button" data-files="all">ALL</button><button type="button" data-files="none">NONE</button></div>
          <ul class="mv-files-list"></ul>
          <div class="mv-files-foot"><button type="button" class="btn" data-files="add" title="Open a SQL, database or Python model file from anywhere">+ OPEN FILE</button><span></span><button type="button" class="btn" data-files="run">CHECK</button></div>
        </div>
      </div>
      <div class="mv-find" role="search" hidden>
        <input class="mv-find-input" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="mv-find-list" aria-label="Search tables in the diagram" placeholder="SEARCH TABLES" autocomplete="off" spellcheck="false" title="Search the tables in the diagram (Ctrl+F)">
        <kbd class="mv-find-key" aria-hidden="true">Ctrl F</kbd>
        <button class="mv-find-clear" type="button" hidden aria-label="Clear the table search" title="Clear the search (Esc)">×</button>
        <div class="mv-find-pop" hidden><ul class="mv-find-list" id="mv-find-list" role="listbox" aria-label="Matching tables"></ul><div class="mv-find-foot"></div></div>
      </div>
      <details class="mv-export"><summary class="btn" title="Export">EXPORT</summary><div class="menu">
        <button data-export="png" title="The whole diagram as a picture">Diagram image (PNG)</button>
        <button data-export="mermaid" title="An ER diagram for Markdown (GitHub, GitLab, Notion)">Mermaid ER diagram (.mmd)</button>
        <button data-export="dbml" title="For dbdiagram.io and other DBML tools">DBML (.dbml)</button>
        <button data-export="ddl" title="Approximate CREATE TABLE statements for the DB models">SQL from the DB models (.sql)</button>
        <button data-export="django" title="Django model classes for the SQL tables, like manage.py inspectdb">DB models from SQL (Django .py)</button>
      </div></details>
    </div>
    <div class="mv-stage"></div>
    <div class="mv-legend" aria-label="Legend"><button class="mv-legend-toggle" aria-expanded="false" title="What the lines and marks mean">LEGEND</button><div class="mv-legend-body" hidden>
      <svg viewBox="0 0 120 14"><path d="M4 7H100" class="lg-fk"/><path d="M4 2 L14 7 L4 12 M14 7 H4" class="lg-fk"/><path d="M104 2 V12 M110 2 V12" class="lg-fk"/></svg><span>many → one (foreign key)</span>
      <svg viewBox="0 0 120 14"><path d="M4 7H100" class="lg-o2o"/><path d="M10 2 V12" class="lg-o2o"/><path d="M104 2 V12 M110 2 V12" class="lg-o2o"/></svg><span>one → one</span>
      <svg viewBox="0 0 120 14"><path d="M4 6H116 M4 9H116" class="lg-m2m"/><path d="M4 2 L14 7 L4 12" class="lg-m2m"/><path d="M116 2 L106 7 L116 12" class="lg-m2m"/></svg><span>many ↔ many</span>
      <svg viewBox="0 0 120 14"><path d="M4 7H104" class="lg-in"/><path d="M116 7 L104 2 V12 Z" class="lg-in tri"/></svg><span>inherits from (abstract parents: hover the model)</span>
      <svg viewBox="0 0 120 14"><path d="M4 7H100" class="lg-fk" stroke-dasharray="7 4"/><circle cx="20" cy="7" r="3.5" class="lg-fk tri"/></svg><span>dashed: may be empty · ○ optional</span>
      <svg viewBox="0 0 120 14"><path d="M4 2 C40 2 50 7 86 7 M4 12 C40 12 50 7 86 7 M86 7 H116" class="lg-fk"/><circle cx="86" cy="7" r="2.4" class="lg-fk dot"/><path d="M110 2 V12" class="lg-fk"/></svg><span>lines that join: several models point at the same key</span>
      <svg viewBox="0 0 120 14"><rect x="3" y="2" width="114" height="10" rx="3" class="lg-mod"/></svg><span>module: models that are linked mostly to each other</span>
      <p><i class="lg-key">⚿</i> primary key <i class="lg-link">∞</i> relation <b class="lg-u">U</b> unique <b>?</b> may be empty <b>◆</b> choices · dim rows: inherited fields</p>
    </div></div>
    <div class="mv-empty" hidden></div>
    <div class="mv-loading" hidden><div class="boot-core"><i></i><i></i><i></i></div><b>READING MODELS</b><small>DB models (Django, SQLAlchemy, SQLModel), .sql schema files and Alembic migrations</small></div>`;
  const stage = el.querySelector('.mv-stage');
  const empty = el.querySelector('.mv-empty');
  const loader = el.querySelector('.mv-loading');
  const status = el.querySelector('.mv-status');
  const findBox = el.querySelector('.mv-find');
  const findInput = findBox.querySelector('.mv-find-input');
  const findClear = findBox.querySelector('.mv-find-clear');
  const findPop = findBox.querySelector('.mv-find-pop');
  const findList = findBox.querySelector('.mv-find-list');
  const findFoot = findBox.querySelector('.mv-find-foot');
  const filesBox = el.querySelector('.mv-files');
  const filesBtn = filesBox.querySelector('.mv-files-btn');
  const filesPop = filesBox.querySelector('.mv-files-pop');
  const filesFilter = filesBox.querySelector('.mv-files-filter');
  const filesList = filesBox.querySelector('.mv-files-list');
  const filesCount = filesBox.querySelector('.mv-files-foot > span');
  const filesRun = filesBox.querySelector('[data-files="run"]');

  const schemaOf = side => (side === 'sql' ? data?.sql : data?.django);
  const has = side => !!schemaOf(side);
  const pairs = () => data?.compare?.pairs || [];
  const counterpartOf = (side, id) => {
    const p = pairs().find(x => !x.m2m && (side === 'django' ? x.django === id : x.sql === id));
    return p ? { id: side === 'django' ? p.sql : p.django, pair: p } : null;
  };

  // Field status per entity for drift colouring in each diagram.
  function driftMaps() {
    if (!data?.compare) return { django: null, sql: null };
    const dj = new Map(), sq = new Map();
    for (const p of pairs()) {
      if (p.m2m) continue;
      const bad = p.fields.filter(f => f.status !== 'ok');
      dj.set(p.django, { count: bad.filter(f => f.field).length, fields: new Map(p.fields.filter(f => f.field).map(f => [f.field, f.status])) });
      sq.set(p.sql, { count: bad.filter(f => f.status !== 'missing').length, fields: new Map(p.fields.filter(f => f.column && f.status !== 'missing').map(f => [f.column, f.status === 'extra' ? 'extra' : f.status])) });
    }
    for (const id of data.compare.onlyDjango) dj.set(id, { count: 0, missingTable: true, fields: new Map() });
    for (const id of data.compare.onlySql) sq.set(id, { count: 0, missingTable: true, fields: new Map() });
    return { django: dj, sql: sq };
  }

  function paintBar() {
    const sources = el.querySelectorAll('[data-src]');
    sources.forEach(b => {
      const s = b.dataset.src;
      const ok = s === 'both' ? has('django') && has('sql') : has(s);
      b.disabled = !ok;
      b.setAttribute('aria-checked', s === source);
      const count = s === 'both' ? null : schemaOf(s)?.entities.filter(e => e.kind !== 'external').length;
      const bEl = b.querySelector('b');
      if (bEl) bEl.textContent = count ? ` ${count}` : '';
    });
    el.querySelectorAll('[data-detail]').forEach(b => b.setAttribute('aria-checked', b.dataset.detail === detail));
    const anyOrbit = Object.values(views).some(v => v?.mode() === 'orbit');
    el.querySelector('.mv-atlas').hidden = !anyOrbit;
    findBox.hidden = !has('django') && !has('sql');
    paintFilesButton();
    const sch = schemaOf(source === 'both' ? 'django' : source);
    if (source === 'both' && data?.compare) {
      const s = data.compare.summary;
      status.innerHTML = `<span class="ok">${s.matched - s.drift} IN SYNC</span>${s.drift ? `<span class="bad">${s.drift} DIFFER</span>` : ''}${s.onlyDjango ? `<span class="warn">${s.onlyDjango} WITHOUT TABLE</span>` : ''}${s.onlySql ? `<span class="warn">${s.onlySql} TABLES WITHOUT MODEL</span>` : ''}`;
    } else if (sch) {
      const ents = sch.entities.filter(e => e.kind !== 'external');
      const some = (n, word) => `${fmt(n)} ${word}${n === 1 ? '' : 'S'}`;
      status.textContent = [some(ents.length, sch.source === 'sql' ? 'TABLE' : 'MODEL'), some(ents.reduce((s, e) => s + e.fields.length, 0), 'FIELD'), some(sch.relations.filter(r => r.kind !== 'extends' && r.kind !== 'proxy').length, 'RELATION')].join(' · ');
    } else status.textContent = '';
    status.title = [...status.children].map(c => c.textContent).join(' · ') || status.textContent;
  }

  const count = () => (data?.django?.entities.filter(e => e.kind !== 'external').length || 0) + (data?.sql?.entities.length || 0);
  async function ensureLoaded() {
    if (data || !(repo || opened.size)) return data;
    if (!loading) {
      const mine = ++turn;
      loading = api.repoSchema(chosen).catch(e => ({ django: null, sql: null, error: clean(e) })).then(d => {
        if (mine !== turn) return loading; // a newer read took over
        data = d || { django: null, sql: null };
        if (!has(source === 'both' ? 'django' : source) || (source === 'both' && !(has('django') && has('sql')))) source = has('django') ? 'django' : has('sql') ? 'sql' : 'django';
        onCount?.(count());
        return data;
      });
    }
    return loading;
  }
  // Forget what was read, with its diagrams.
  function reset() {
    data = null; loading = null; current = null; turn++;
    for (const v of Object.values(views)) v?.destroy();
    views = { django: null, sql: null };
    stage.dataset.key = '';
    stage.innerHTML = '';
    resetFind();
  }

  async function mount() {
    loader.hidden = !!data;
    await ensureLoaded();
    if (!data && (repo || opened.size)) return; // another read has started: it mounts the result
    loader.hidden = true;
    if (!visible) return;
    paintBar();
    paintHud();
    if (!has('django') && !has('sql')) {
      stage.hidden = true;
      empty.hidden = false;
      const notes = [data?.error, ...(data?.warnings || [])].filter(Boolean).slice(0, 4).map(w => `<p class="warn">${esc(w)}</p>`).join('');
      const text = data?.picked ? ['NO TABLES IN THE TICKED FILES', '<p>Choose other files with the files button above.</p>']
        : repo ? ['NO DATA MODELS FOUND', '<p>RepoLuma looks for DB models (Django <code>models.py</code> files and <code>models/</code> packages; SQLAlchemy and SQLModel classes, as in FastAPI projects) and for SQL schemas (<code>.sql</code> dumps, schema files and migrations; Alembic migrations).</p>']
          : ['NO DATA MODELS OPEN', ''];
      empty.innerHTML = `<div class="mv-empty-box hud-frame"><b>${text[0]}</b>${text[1]}<p>Drop a SQL file, a database dump, a SQLite file or a Python model file here to see its tables and relations.</p>${notes}<button type="button" class="primary" data-open-files>OPEN FILE</button></div>`;
      return;
    }
    empty.hidden = true;
    stage.hidden = false;
    if (!viewMod) viewMod = await import('./models.js');
    const sides = source === 'both' ? ['django', 'sql'] : [source];
    const key = sides.join('+');
    if (stage.dataset.key !== key) {
      resetFind(); // the suggestions come from the diagrams shown
      for (const v of Object.values(views)) v?.destroy();
      views = { django: null, sql: null };
      stage.dataset.key = key;
      stage.classList.toggle('split', sides.length === 2);
      stage.innerHTML = sides.map(s => `<div class="mv-side" data-side="${s}"></div>`).join('');
      const drift = driftMaps();
      for (const s of sides) {
        const host = stage.querySelector(`[data-side="${s}"]`);
        views[s] = viewMod.create(host, {
          prefs,
          label: sides.length === 2 ? (s === 'django' ? 'DB MODELS' : 'SQL SCHEMA') : '',
          onSelect: (id, field) => select(s, id, field, { fromView: true }),
          onOrbit: () => paintBar(),
          onPath: (a, b, path) => showPath(s, a, b, path),
        });
        views[s].setSchema(schemaOf(s), { detail, hidden: hidden[s], drift: sides.length === 2 ? drift[s] : null, fresh: true });
      }
    } else for (const s of sides) views[s]?.show();
    paintBar();
  }

  // ── Inspector ──
  function open(html) {
    takePanel?.();
    const shell = panel.parentElement;
    panel.innerHTML = html;
    shell.classList.add('open');
    shell.inert = false;
    panel.scrollTop = 0;
    window.dispatchEvent(new Event('atlas-reader-open'));
  }
  function select(side, id, field, { fromView = false, fly = !fromView } = {}) {
    const sch = schemaOf(side);
    const e = sch?.entities.find(x => x.id === id);
    if (!id || !e) {
      current = null;
      if (fromView && panel.parentElement.classList.contains('open') && panel.querySelector('.mv-fields')) { panel.parentElement.classList.remove('open', 'wide'); panel.parentElement.inert = true; }
      return;
    }
    current = { side, id };
    if (!fromView) views[side]?.select(id, { field, fly });
    const other = side === 'django' ? 'sql' : 'django';
    const cp = data?.compare ? counterpartOf(side, id) : null;
    const counterpart = cp ? schemaOf(other)?.entities.find(x => x.id === cp.id) : null;
    // Both sides show the same model at once.
    if (source === 'both' && cp && views[other]) views[other].select(cp.id, { fly: true });
    open(entityPage(sch, e, { wide: panel.parentElement.classList.contains('wide'), counterpart, pair: cp?.pair, sources: { otherSide: !!data?.compare && has(other) } }));
    if (field) {
      const row = panel.querySelector(`.mv-field[data-field="${CSS.escape(field)}"]`);
      if (row) { row.classList.add('flash'); row.scrollIntoView({ block: 'center' }); }
    }
  }
  function showPath(side, a, b, path) {
    open(pathPage(schemaOf(side), a, b, path, { wide: panel.parentElement.classList.contains('wide') }));
  }

  panel.addEventListener('click', async e => {
    const problem = e.target.closest('[data-problem]');
    if (problem) {
      const p = data?.problems?.[Number(problem.dataset.problem)];
      if (!p) return;
      if (!e.target.closest('[data-show-table]')) return onSource?.(p.file, p.line);
      if (source !== 'sql') { source = 'sql'; await mount(); }
      return select('sql', p.table, null, { fly: true });
    }
    const t = e.target.closest('[data-mv]');
    if (!t || !current) return;
    const side = current.side;
    const act = t.dataset.mv;
    if (act === 'select') select(side, t.dataset.id, null);
    else if (act === 'counterpart') {
      const other = side === 'django' ? 'sql' : 'django';
      if (source !== 'both') { source = other; store.set('mdgraph-models-source', source); await mount(); }
      select(other, t.dataset.id, null);
    } else if (act === 'orbit') { views[side]?.orbit(t.dataset.id); paintBar(); }
    else if (act === 'source') onSource?.(t.dataset.file, Number(t.dataset.line) || 1);
    else if (act === 'explain') {
      const id = t.dataset.id;
      const name = schemaOf(side)?.entities.find(x => x.id === id)?.name || id;
      let box = panel.querySelector('.brief');
      if (!box) {
        panel.querySelector('.chips')?.insertAdjacentHTML('afterend', '<section class="brief hud-frame"><h3>AI BRIEF</h3><div class="brief-body"></div></section>');
        box = panel.querySelector('.brief');
      }
      t.disabled = true;
      await explainInto(box, { run: () => api.modelExplain(side, id), cancel: () => api.modelExplainCancel(side, id), onSettings: onAiSettings, what: `the ${side === 'sql' ? 'table' : 'model'} ${name}` });
      if (t.isConnected) t.disabled = false;
    }
    else if (act === 'copy') {
      const sch = schemaOf(side);
      const ent = sch.entities.find(x => x.id === t.dataset.id);
      const text = t.dataset.what === 'django' ? djangoFor(sch, ent) : ddlFor(sch, ent);
      try { await navigator.clipboard.writeText(text); t.textContent = 'COPIED ✓'; } catch { t.textContent = 'COPY FAILED'; }
      setTimeout(() => { t.textContent = t.dataset.what === 'django' ? 'COPY AS DJANGO' : 'COPY AS SQL'; }, 1400);
    }
  });

  // ── Sidebar ──
  function paintHud() {
    const side = source === 'both' ? 'django' : source;
    const sch = schemaOf(side);
    if (!sch) { hudEl.innerHTML = `<h3>DATA MODELS</h3><p class="muted small">${data ? (repo ? 'None found in this repository.' : 'None found in the files.') : repo || opened.size ? 'Reading…' : 'No file is open.'}</p>${checksButton()}`; return; }
    const ents = sch.entities.filter(e => e.kind !== 'external');
    const fields = ents.reduce((s, e) => s + e.fields.length, 0);
    const rels = sch.relations.filter(r => r.kind !== 'extends' && r.kind !== 'proxy' && r.kind !== 'view');
    const linked = new Set(rels.flatMap(r => [r.from, r.to]));
    const sync = data?.compare ? Math.round(((data.compare.summary.matched - data.compare.summary.drift) / Math.max(1, data.compare.summary.matched + data.compare.summary.onlyDjango)) * 100) : null;
    const pct = sync ?? Math.round((ents.filter(e => linked.has(e.id)).length / Math.max(1, ents.length)) * 100);
    const groups = sch.groups.filter(g => sch.entities.some(e => e.group === g.id));
    const isSql = sch.source === 'sql';
    hudEl.innerHTML = `
      <h3>DATA MODELS</h3>
      <div class="repo-name">${isSql ? `SQL · ${esc(String(sch.dialect || 'generic').toUpperCase())}` : 'DB MODELS'}</div>
      <div class="repo-src">${esc(isSql ? sqlSources(sch) : `${(sch.orms || ['django']).map(o => ORM_LABEL[o] || o).join(' + ')} · ${(sch.files || []).length} model file${(sch.files || []).length === 1 ? '' : 's'}`)}${!isSql && sch.settings?.authUserModel ? ` · users: ${esc(sch.settings.authUserModel)}` : ''}</div>
      <div class="progress" role="img" aria-label="${sync !== null ? 'Models in sync with the SQL tables' : 'Models with relations'}">
        <svg class="g-ticks fx-spin-slow" viewBox="0 0 160 160" aria-hidden="true"><circle cx="80" cy="80" r="76"/></svg>
        <svg class="g-main" viewBox="0 0 160 160" aria-hidden="true"><circle class="g-ring" cx="80" cy="80" r="68"/><circle class="ring-bg" cx="80" cy="80" r="60"/><circle class="ring-fg" cx="80" cy="80" r="60" style="stroke-dasharray:${(RING * pct) / 100} ${RING}"/><circle class="g-core" cx="80" cy="80" r="40"/></svg>
        <svg class="g-seg fx-spin-rev" viewBox="0 0 160 160" aria-hidden="true"><circle cx="80" cy="80" r="49"/></svg>
        <div class="ring-label"><b>${sync !== null ? `${pct}%` : fmt(ents.length)}</b><small>${sync !== null ? 'IN SYNC WITH SQL' : isSql ? 'TABLES' : 'MODELS'}</small></div>
      </div>
      <ul id="counts" class="mv-counts">
        <li style="--c:var(--accent)"><i></i>${isSql ? 'TABLES' : 'MODELS'}<b>${fmt(ents.length)}</b></li>
        <li style="--c:#7fe08a"><i></i>${isSql ? 'COLUMNS' : 'FIELDS'}<b>${fmt(fields)}</b></li>
        <li style="--c:#ffc65c"><i></i>RELATIONS<b>${fmt(rels.length)}</b></li>
        <li style="--c:#c9a6ff"><i></i>${isSql ? 'GROUPS' : 'APPS'}<b>${fmt(groups.filter(g => !g.external).length)}</b></li>
      </ul>
      <div class="search-box"><input class="mv-search" type="search" placeholder="FIND MODELS AND FIELDS" aria-label="Find models and fields" autocomplete="off" spellcheck="false"></div>
      <ul class="mv-results"></ul>
      <h3>${isSql ? 'GROUPS' : 'APPS'}</h3>
      <ul class="mv-groups">${groups.map((g, i) => {
        const n = sch.entities.filter(e => e.group === g.id).length;
        const off = hidden[side].has(g.id);
        return `<li><button data-group="${esc(g.id)}" aria-pressed="${!off}" title="${off ? 'Show' : 'Hide'} ${esc(g.label)}"><i style="--c:${['#3fd8ff', '#a58bff', '#ffc65c', '#ff74b8', '#7fe08a', '#5c9dff', '#ff9b57', '#36e7c4', '#ff7b7b', '#c9a6ff', '#9fe870', '#ffd36e'][sch.groups.indexOf(g) % 12]}"></i><span>${esc(g.label)}${g.external ? ' <em>built-in</em>' : ''}</span><small>${n}</small><b class="eye">${off ? '○' : '●'}</b></button></li>`;
        void i;
      }).join('')}</ul>
      ${data?.compare && source === 'both' ? driftHtml() : ''}
      ${checksButton()}
      ${(sch.warnings || []).length || (data?.warnings || []).length ? `<h3>NOTES</h3><div class="notices">${[...(data.warnings || []), ...(sch.warnings || [])].slice(0, 12).map(w => `<p>⚠ ${esc(w)}</p>`).join('')}</div>` : ''}
      <p class="muted small mv-tips">Click a model to read every field. Double-click to orbit it. Shift-click a second model to see how they connect. Drag a card to move it.</p>`;
    const input = hudEl.querySelector('.mv-search');
    input.oninput = () => search(input.value);
    input.onkeydown = e => { if (e.key === 'Enter' && searchResults[0]) pick(searchResults[0]); if (e.key === 'Escape') { input.value = ''; search(''); } };
  }
  function driftHtml() {
    const c = data.compare;
    const dj = data.django;
    const bad = c.pairs.filter(p => !p.ok && !p.m2m);
    return `<h3>DRIFT</h3>
      <p class="muted small">Where the DB models and the SQL files disagree. A missing column often means a migration was not applied or not exported.</p>
      <ul class="mv-drift-list">${bad.map(p => { const e = dj.entities.find(x => x.id === p.django); const n = p.fields.filter(f => f.status !== 'ok').length; return `<li><button data-drift="${esc(p.django)}"><span>${esc(e?.name || p.django)}</span><small>${n} difference${n > 1 ? 's' : ''}</small></button></li>`; }).join('')}
      ${c.onlyDjango.map(id => `<li><button data-drift="${esc(id)}"><span>${esc(dj.entities.find(x => x.id === id)?.name || id)}</span><small>no table</small></button></li>`).join('')}
      ${c.onlySql.map(id => `<li><button data-drift-sql="${esc(id)}"><span>${esc(data.sql.entities.find(x => x.id === id)?.name || id)}</span><small>no model</small></button></li>`).join('')}</ul>`;
  }
  function search(q) {
    const side = source === 'both' ? 'django' : source;
    const sch = schemaOf(side);
    const list = hudEl.querySelector('.mv-results');
    if (!q.trim() || !sch) { searchResults = []; list.innerHTML = ''; Object.values(views).forEach(v => v?.highlight([])); return; }
    const items = [];
    for (const e of sch.entities) {
      const s = fuzzyScore(q, e.name);
      if (s > 0) items.push({ s: s + 300, id: e.id, title: e.name, hint: e.table || e.group });
      for (const f of e.fields) { const fs = fuzzyScore(q, f.name); if (fs > 0) items.push({ s: fs, id: e.id, field: f.name, title: `${e.name}.${f.name}`, hint: f.type }); }
    }
    items.sort((a, b) => b.s - a.s);
    searchResults = items.slice(0, 14);
    list.innerHTML = searchResults.map((r, i) => `<li><button data-result="${i}"><span>${esc(r.title)}</span><small>${esc(r.hint || '')}</small></button></li>`).join('');
    views[side]?.highlight([...new Set(items.slice(0, 200).map(r => r.id))]);
  }
  const pick = r => select(source === 'both' ? 'django' : source, r.id, r.field || null);
  hudEl.addEventListener('click', e => {
    if (e.target.closest('[data-checks]')) return showChecks();
    const r = e.target.closest('[data-result]');
    if (r) return pick(searchResults[Number(r.dataset.result)]);
    const g = e.target.closest('[data-group]');
    if (g) {
      const side = source === 'both' ? 'django' : source;
      const set = hidden[side];
      if (set.has(g.dataset.group)) set.delete(g.dataset.group); else set.add(g.dataset.group);
      views[side]?.setHidden(new Set(set));
      return paintHud();
    }
    const d = e.target.closest('[data-drift]');
    if (d) return select('django', d.dataset.drift, null);
    const ds = e.target.closest('[data-drift-sql]');
    if (ds) select('sql', ds.dataset.driftSql, null);
  });

  // ── SQL files and checks ──
  const sqlFileList = () => data?.sqlFiles || [];
  const fileName = f => (f.path === 'alembic:' ? `Alembic migrations (${f.migrations})` : f.path);
  const megabytes = n => `${fmt(Math.round(n / (1024 * 1024)))} MB`;
  function paintFilesButton() {
    const files = sqlFileList();
    filesBox.hidden = !files.length;
    filesBtn.querySelector('span').textContent = files.some(f => f.models) ? 'FILES' : 'SQL FILES';
    const used = files.filter(f => f.used).length;
    filesBtn.querySelector('b').textContent = used === files.length ? ` ${used}` : ` ${used}/${files.length}`;
    const n = data?.problems?.length || 0;
    const badge = filesBtn.querySelector('em');
    badge.textContent = n ? fmt(n) : '';
    badge.className = data?.problems?.some(p => p.level === 'error') ? 'bad' : 'warn';
  }
  function checksButton() {
    if (!sqlFileList().length) return '';
    const errors = data.problems.filter(p => p.level === 'error').length;
    const warnings = data.problems.length - errors;
    return `<h3>CHECKS</h3><button type="button" class="btn mv-checks-open" data-checks>${data.problems.length ? [errors && plural(errors, 'error'), warnings && plural(warnings, 'warning')].filter(Boolean).join(' · ') : 'No problems found'}</button>`;
  }
  function showChecks() {
    current = null;
    const used = sqlFileList().filter(f => f.used);
    const rows = data.problems.map((p, i) => `<li class="${p.level}" data-problem="${i}"><button type="button" title="Open ${esc(p.file)} at line ${p.line}"><b>${p.level === 'error' ? 'ERROR' : 'WARNING'}</b><span>${esc(p.text)}</span><small>${esc(fileLabel(p.file))}:${p.line}</small></button>${p.table && data.sql?.entities.some(x => x.id === p.table) ? '<button type="button" class="tb" data-show-table title="Show the table in the diagram">TABLE</button>' : ''}</li>`).join('');
    open(`<h2>SQL CHECKS</h2><p class="muted small">${used.length === 1 ? esc(fileLabel(fileName(used[0]))) : plural(used.length, 'file')} checked · ${data.problems.length ? plural(data.problems.length, 'problem') : 'no problems found'}. These checks read the structure of the files. They do not run the SQL, so a database can still reject it.</p><ul class="mv-problems">${rows}</ul>`);
  }
  function fileRows() {
    const q = filesFilter.value.trim().toLowerCase();
    // Files opened on their own come first: a repository can list hundreds of others.
    const rows = sqlFileList().map((f, i) => ({ f, i })).filter(({ f }) => fileName(f).toLowerCase().includes(q)).sort((a, b) => !!b.f.opened - !!a.f.opened);
    filesList.innerHTML = rows.map(({ f, i }) => {
      const facts = f.failed ? '<em>cannot be read</em>' : f.large ? megabytes(f.large) : f.models !== undefined ? plural(f.models, 'model') : f.tables === null ? '' : plural(f.tables, 'table');
      return `<li${f.opened ? ' class="opened"' : ''}><label title="${esc(fileName(f))}"><input type="checkbox" data-file="${i}"${ticked.has(f.path) ? ' checked' : ''}><span>${esc(fileLabel(fileName(f)))}</span></label><small>${facts}${f.problems ? ` · <em>${plural(f.problems, 'problem')}</em>` : ''}</small><button type="button" data-only="${i}" title="Draw and check this file alone">ONLY</button>${f.opened ? `<button type="button" data-remove="${i}" title="Take this file off the list" aria-label="Take ${esc(fileLabel(f.path))} off the list">×</button>` : ''}</li>`;
    }).join('') || '<li class="none">No file matches.</li>';
    paintTicked();
  }
  function paintTicked() {
    filesCount.textContent = `${ticked.size} of ${sqlFileList().length} ticked`;
    filesRun.disabled = !ticked.size;
  }
  function openFiles(show) {
    filesPop.hidden = !show;
    filesBtn.setAttribute('aria-expanded', String(show));
    if (!show) return;
    ticked = new Set(sqlFileList().filter(f => f.used).map(f => f.path));
    filesFilter.value = '';
    fileRows();
    filesFilter.focus();
  }
  // The source that shows what the given files hold.
  const sourceFor = files => { const py = files.some(f => f.models), sql = files.some(f => f.models === undefined || f.tables); return py && sql ? 'both' : py ? 'django' : 'sql'; };
  async function runChecks() {
    const files = sqlFileList();
    const usual = files.every(f => !f.opened && !f.large); // "all" means the default files only when there are no others
    const picked = files.filter(f => ticked.has(f.path));
    chosen = usual && picked.length === files.length ? null : picked.map(f => f.path);
    openFiles(false);
    reset();
    hidden.sql.clear();
    if (picked.some(f => f.models !== undefined)) hidden.django.clear();
    const wanted = source = sourceFor(picked);
    await mount();
    if (!data || !visible) return;
    store.set('mdgraph-models-source', source);
    if (wanted !== 'django') showChecks();
  }

  // ── Files opened on their own ──
  // They are drawn at once, alone: files opened earlier stay in the list and can be ticked again.
  // list: [{ path (full path, or the path in the repository), name, tables, models }].
  async function add(list) {
    for (const f of list) if (isFullPath(f.path)) opened.set(f.path, f.name);
    chosen = list.map(f => f.path);
    openFiles(false);
    reset();
    hidden.sql.clear(); hidden.django.clear();
    source = sourceFor(list.map(f => ({ models: f.models || undefined, tables: f.tables })));
    if (visible) paintHud();
    await mount();
    const d = await ensureLoaded();
    if (!d) return;
    if (visible && d.problems?.length) return showChecks(); // the panel says what was opened, and what is wrong with it
    const what = [d.sql && plural(d.sql.entities.length, 'table'), d.django && list.some(f => f.models) && plural(count() - (d.sql?.entities.length || 0), 'model')].filter(Boolean).join(' · ');
    toast?.(list.length === 1 ? 'FILE OPENED' : `${list.length} FILES OPENED`, `${list.length === 1 ? `${list[0].name} · ` : ''}${what}`, 'green');
  }
  // Reads the same files again and keeps the diagram where it is.
  async function reread(say) {
    if (!(repo || opened.size)) return;
    const mine = ++turn;
    const next = await api.repoSchema(chosen ?? null).catch(e => ({ django: null, sql: null, error: clean(e) }));
    if (mine !== turn) return;
    const same = data && !!data.django === !!next?.django && !!data.sql === !!next?.sql;
    if (!same || !visible) { reset(); data = next; loading = Promise.resolve(next); if (visible) await mount(); onCount?.(count()); return; }
    data = next;
    loading = Promise.resolve(next);
    const drift = driftMaps();
    for (const s of ['django', 'sql']) views[s]?.setSchema(schemaOf(s), { detail, hidden: hidden[s], drift: source === 'both' ? drift[s] : null, fresh: false });
    onCount?.(count());
    paintBar();
    paintHud();
    if (current && schemaOf(current.side)?.entities.some(x => x.id === current.id)) select(current.side, current.id, null, { fromView: true });
    if (say) toast?.('READ AGAIN', say, data.problems?.some(p => p.level === 'error') ? 'amber' : 'green');
  }
  async function changed(path) {
    const row = sqlFileList().find(f => f.path === path);
    if (opened.has(path) && (!row || row.used)) await reread(`${opened.get(path)} has changed.`);
  }
  async function remove(path) {
    opened.delete(path);
    api.openedRemove(path);
    if (chosen) chosen = chosen.filter(p => p !== path);
    if (!chosen?.length) chosen = null;
    openFiles(false);
    reset();
    if (repo || opened.size) await mount();
    else { onCount?.(0); paintBar(); paintHud(); if (visible) mount(); }
    onFiles?.();
  }
  filesBtn.addEventListener('click', () => openFiles(filesPop.hidden));
  filesFilter.addEventListener('input', fileRows);
  filesList.addEventListener('change', e => {
    const box = e.target.closest('[data-file]');
    if (!box) return;
    const f = sqlFileList()[Number(box.dataset.file)];
    if (box.checked) ticked.add(f.path); else ticked.delete(f.path);
    paintTicked();
  });
  filesPop.addEventListener('click', e => {
    const off = e.target.closest('[data-remove]');
    if (off) return remove(sqlFileList()[Number(off.dataset.remove)].path);
    const only = e.target.closest('[data-only]');
    if (only) { ticked = new Set([sqlFileList()[Number(only.dataset.only)].path]); return runChecks(); }
    const act = e.target.closest('[data-files]')?.dataset.files;
    if (act === 'add') { openFiles(false); return onOpenFiles?.(); }
    if (act === 'run') return runChecks();
    if (act === 'all' || act === 'none') { ticked = new Set(act === 'all' ? sqlFileList().map(f => f.path) : []); fileRows(); }
  });
  filesBox.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !filesPop.hidden) { e.preventDefault(); e.stopPropagation(); openFiles(false); filesBtn.focus(); }
    else if (e.key === 'Enter' && e.target === filesFilter && ticked.size) { e.preventDefault(); runChecks(); }
  });
  document.addEventListener('mousedown', e => { if (!filesPop.hidden && !filesBox.contains(e.target)) openFiles(false); });

  // ── Table search (toolbar) ──
  // Suggestions from the tables (models) of the diagram while typing; choosing one flies the diagram to it and
  // highlights it. BOTH searches both diagrams and highlights the matching table on the other side too.
  let findHits = [], findAt = -1;
  const findItems = () => (source === 'both' ? ['django', 'sql'] : [source]).filter(has)
    .flatMap(side => schemaOf(side).entities.map(e => ({ side, e, name: e.name, table: e.table })));
  const marked = (text, marks) => {
    let out = '', at = 0;
    for (const [a, b] of marks) { out += `${esc(text.slice(at, a))}<mark>${esc(text.slice(a, b))}</mark>`; at = b; }
    return out + esc(text.slice(at));
  };
  function suggestion(h, i, both) {
    const { side, e } = h.item;
    const sch = schemaOf(side);
    const gi = sch.groups.findIndex(g => g.id === e.group);
    const isSql = sch.source === 'sql';
    const n = (e.fields || []).length;
    const what = isSql ? (e.kind && e.kind !== 'table' ? e.kind : '') : { abstract: 'abstract model', proxy: 'proxy model', external: 'built-in' }[e.kind] || '';
    const facts = [e.table && e.table !== e.name ? marked(String(e.table), h.marks.table) : '', esc(what), `${n} ${isSql ? 'column' : 'field'}${n === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
    return `<li role="option" id="mv-find-${i}" data-find="${i}" aria-selected="${i === findAt}"><i style="--c:${GROUP_COLORS[Math.max(0, gi) % GROUP_COLORS.length]}"></i>`
      + `<span class="nm">${marked(String(e.name ?? ''), h.marks.name)}</span>`
      + `<small class="grp">${esc(sch.groups[gi]?.label || e.group || '')}${both ? ` <b>${isSql ? 'SQL' : 'DB'}</b>` : ''}${hidden[side].has(e.group) ? ' <em>hidden</em>' : ''}</small>`
      + `<small class="tb">${facts}</small></li>`;
  }
  function suggest() {
    const q = findInput.value;
    findClear.hidden = !q;
    if (!q.trim()) { findHits = []; findAt = -1; return closeFind(); }
    const { total, list } = findTables(q, findItems(), { limit: 50 });
    findHits = list;
    findAt = list.length ? 0 : -1;
    findList.innerHTML = list.length ? list.map((h, i) => suggestion(h, i, source === 'both')).join('') : `<li class="none" aria-disabled="true">No table matches “${esc(q.trim())}”</li>`;
    findFoot.innerHTML = list.length ? `<span>${fmt(total)} ${total === 1 ? 'MATCH' : 'MATCHES'}${total > list.length ? ` · FIRST ${list.length}` : ''}</span><span>↑↓ · ENTER · ESC</span>` : '<span>ESC CLOSES</span>';
    findPop.hidden = false;
    findInput.setAttribute('aria-expanded', 'true');
    markFind();
  }
  function markFind(scroll = true) {
    for (const li of findList.querySelectorAll('[data-find]')) li.setAttribute('aria-selected', String(Number(li.dataset.find) === findAt));
    const li = findAt >= 0 ? findList.querySelector(`[data-find="${findAt}"]`) : null;
    if (li) { findInput.setAttribute('aria-activedescendant', li.id); if (scroll) li.scrollIntoView({ block: 'nearest' }); }
    else findInput.removeAttribute('aria-activedescendant');
  }
  function closeFind() {
    findPop.hidden = true;
    findInput.setAttribute('aria-expanded', 'false');
    findInput.removeAttribute('aria-activedescendant');
  }
  function resetFind() { findInput.value = ''; findClear.hidden = true; findHits = []; findAt = -1; closeFind(); }
  function clearFind() { resetFind(); for (const v of Object.values(views)) v?.reveal(null); }
  // A table of an app hidden in the sidebar is shown again, then found.
  function revealIn(side, id) {
    const v = views[side];
    const e = schemaOf(side)?.entities.find(x => x.id === id);
    if (!v || !e) return;
    if (hidden[side].has(e.group)) {
      hidden[side].delete(e.group);
      v.setHidden(new Set(hidden[side]));
      const b = (source === 'both' ? 'django' : source) === side ? hudEl.querySelector(`[data-group="${CSS.escape(e.group)}"]`) : null;
      if (b) {
        b.setAttribute('aria-pressed', 'true');
        b.title = `Hide ${schemaOf(side).groups.find(g => g.id === e.group)?.label || e.group}`;
        const eye = b.querySelector('.eye');
        if (eye) eye.textContent = '●';
      }
    }
    v.reveal(id);
  }
  function choose(h) {
    if (!h) return;
    const { side, e } = h.item;
    findInput.value = e.name;
    findClear.hidden = false;
    closeFind();
    revealIn(side, e.id);
    if (source === 'both') {
      const other = side === 'django' ? 'sql' : 'django';
      const cp = counterpartOf(side, e.id);
      if (cp) revealIn(other, cp.id);
      else views[other]?.reveal(null);
    }
  }
  findInput.addEventListener('input', suggest);
  findInput.addEventListener('focus', () => { if (findPop.hidden && findInput.value.trim()) suggest(); });
  findInput.addEventListener('click', () => { if (findPop.hidden && findInput.value.trim()) suggest(); });
  findInput.addEventListener('blur', closeFind);
  findInput.addEventListener('keydown', e => {
    if (e.isComposing) return;
    const open = !findPop.hidden;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return suggest();
      if (!findHits.length) return;
      findAt = (findAt + (e.key === 'ArrowDown' ? 1 : -1) + findHits.length) % findHits.length;
      markFind();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!open) suggest();
      choose(findHits[Math.max(0, findAt)]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (open) closeFind();
      else if (findInput.value) clearFind();
      else findInput.blur();
    } else if (e.key === 'Tab') closeFind();
  });
  // Pressing in the list keeps the focus in the box, so it stays open until a table is chosen.
  findPop.addEventListener('mousedown', e => {
    e.preventDefault();
    const li = e.target.closest('[data-find]');
    if (li && e.button === 0) choose(findHits[Number(li.dataset.find)]);
  });
  findList.addEventListener('mousemove', e => {
    const li = e.target.closest('[data-find]');
    if (li && Number(li.dataset.find) !== findAt) { findAt = Number(li.dataset.find); markFind(false); }
  });
  findClear.addEventListener('click', () => { clearFind(); findInput.focus(); });
  window.addEventListener('keydown', e => {
    if (!visible || findBox.hidden || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== 'f') return;
    if (document.querySelector('.modal:not([hidden])')) return;
    e.preventDefault();
    findInput.focus();
    findInput.select();
  });

  // ── Bar ──
  el.querySelector('.mv-bar').addEventListener('click', async e => {
    const s = e.target.closest('[data-src]');
    if (s && !s.disabled && s.dataset.src !== source) { source = s.dataset.src; store.set('mdgraph-models-source', source); current = null; return mount(); }
    const d = e.target.closest('[data-detail]');
    if (d && d.dataset.detail !== detail) { detail = d.dataset.detail; store.set('mdgraph-models-detail', detail); Object.values(views).forEach(v => v?.setDetail(detail)); return paintBar(); }
    if (e.target.closest('.mv-atlas')) { Object.values(views).forEach(v => v?.exitOrbit()); return setTimeout(paintBar, 0); }
    const x = e.target.closest('[data-export]');
    if (x) { el.querySelector('.mv-export').open = false; return exportAs(x.dataset.export); }
  });
  empty.addEventListener('click', e => { if (e.target.closest('[data-open-files]')) onOpenFiles?.(); });
  document.addEventListener('click', e => { if (!e.target.closest('.mv-export')) { const m = el.querySelector('.mv-export'); if (m) m.open = false; } });
  el.querySelector('.mv-legend-toggle').onclick = e => {
    const body = el.querySelector('.mv-legend-body');
    body.hidden = !body.hidden;
    e.currentTarget.setAttribute('aria-expanded', !body.hidden);
  };

  function download(name, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast?.('EXPORTED', `Choose where to save ${name}.`, 'green');
  }
  function exportAs(kind) {
    const side = source === 'both' ? (current?.side || 'django') : source;
    const sch = schemaOf(side);
    if (!sch) return;
    const used = sqlFileList().filter(f => f.used && f.opened);
    const base = (used.length === 1 ? fileLabel(used[0].path).replace(/\.[^.]+$/, '') : repo?.name || 'files').replace(/[^\w.-]+/g, '-');
    const tag = side === 'sql' ? 'sql' : 'db';
    if (kind === 'png') {
      const shot = views[side]?.snapshot(1.5);
      if (shot) shot.toBlob(b => b && download(`${base}-${tag}-models.png`, b), 'image/png');
    } else if (kind === 'mermaid') download(`${base}-${tag}-models.mmd`, new Blob([mermaid(sch)], { type: 'text/plain' }));
    else if (kind === 'dbml') download(`${base}-${tag}.dbml`, new Blob([dbml(sch)], { type: 'text/plain' }));
    else if (kind === 'ddl') { if (!data.django) return toast?.('NO DB MODELS', 'No DB models (Django, SQLAlchemy) are open here.', 'amber'); download(`${base}-db-models.sql`, new Blob([ddlAll(data.django)], { type: 'text/plain' })); }
    else if (kind === 'django') { if (!data.sql) return toast?.('NO SQL TABLES', 'No SQL tables are open here.', 'amber'); download(`${base}-models_from_sql.py`, new Blob([djangoAll(data.sql)], { type: 'text/plain' })); }
  }

  // Zoom and fit buttons in the footer act on the diagram while this view is shown.
  for (const [id, run] of [['btn-zoom-in', v => v.zoom(1.25)], ['btn-zoom-out', v => v.zoom(0.8)], ['btn-fit', v => v.fit()]]) {
    document.getElementById(id)?.addEventListener('click', () => { if (visible) Object.values(views).forEach(v => v && run(v)); });
  }

  return {
    setRepo(next) {
      repo = next;
      const key = next?.source?.input || next?.name || null;
      if (key !== repoKey) { chosen = chosen?.filter(p => opened.has(p)); if (!chosen?.length) chosen = undefined; } // files opened on their own stay
      repoKey = key;
      openFiles(false);
      filesBox.hidden = true;
      reset();
      hidden.django.clear(); hidden.sql.clear();
      findBox.hidden = true;
      // Count the models in the background, so the MODELS tab can show a number.
      setTimeout(() => ensureLoaded().then(() => { if (visible) mount(); else paintBar(); }), 1200);
    },
    shown() { visible = true; mount(); },
    hidden() { visible = false; for (const v of Object.values(views)) v?.hide(); },
    refresh() { for (const v of Object.values(views)) v?.refresh(); },
    // Esc: leave the orbit, then the table found by the search.
    escape() {
      if (!visible) return false;
      if (!filesPop.hidden) { openFiles(false); return true; }
      const v = Object.values(views).find(x => x?.mode() === 'orbit');
      if (v) { v.exitOrbit(); setTimeout(paintBar, 0); return true; }
      if (Object.values(views).some(x => x?.found())) { clearFind(); return true; }
      return false;
    },
    count,
    add, changed,
    reread: () => reread('The files are read again.'),
    isOpened: path => opened.has(path),
    files: () => [...opened].map(([path, name]) => ({ path, name })),
  };
}
