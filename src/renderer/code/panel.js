// Inspector for the codebase window: files (of the repository, and data model files opened on their own), folders,
// commits, versions and people, in the shared reader panel.
import { esc } from '../model.js';
import { renderMd } from '../markdown.js';
import { highlightLines, highlightLine } from './highlight.js';
import { ago, day, num, bytes, plural, pct, shortSha, initials } from './format.js';
import { webUrl } from '../../repo/web.js';
import { sourceRows } from '../sourceview.js';
import { formatOf, badgeOf } from '../../docs/formats.js';
import { explainInto } from '../ai.js';

const STATUS = { A: ['ADD', 'added'], M: ['MOD', 'modified'], D: ['DEL', 'deleted'], R: ['REN', 'renamed'], C: ['CPY', 'copied'], T: ['TYP', 'type changed'] };
const AUTHOR_COLORS = ['#3fd8ff', '#ffc65c', '#a58bff', '#7fe08a', '#ff74b8', '#5c9dff', '#ff9b57', '#36e7c4', '#ff7b7b', '#c9a6ff'];
const MAX_LINES = 6000;
const exact = n => Number(n).toLocaleString('en');
const MAP_BUTTON = '<button data-act="doc" title="Show the parts of this file (statements, classes, keys) as a map, in a DOCS tab">MAP</button>';

// Per-repository lookups: nodes by id, commits by hash, and which commits touched each current path.
function indexRepo(repo) {
  const byId = new Map(repo.nodes.map(n => [n.id, n]));
  const bySha = new Map(repo.commits.map((c, i) => [c.h, i]));
  const touches = new Map();
  repo.commits.forEach((c, i) => {
    const seen = new Set();
    for (const [, p] of c.f) {
      const cur = repo.alias[p] || p;
      if (seen.has(cur)) continue;
      seen.add(cur);
      (touches.get(cur) || touches.set(cur, []).get(cur)).push(i);
    }
  });
  return { byId, bySha, touches };
}

export function createCodePanel(el, { api, onSelect, onCommit, onVersion, onPerson, onHighlight, onTopic, onHistory, onDoc, onAiSettings }) {
  const shell = el.parentElement;
  let repo = null, ix = null, current = null, token = 0, pendingLine = 0;
  let source = null; // the text shown in the source view, when it is only a part of the file: { text, hl } or { file, hl }

  const person = i => repo.contributors[i] || { name: 'unknown', email: '' };
  const commitsOf = id => {
    if (id === '#root') return repo.commits.map((_, i) => i);
    const n = ix.byId.get(id);
    if (!n) return [];
    if (n.kind === 'file') return ix.touches.get(id) || [];
    const prefix = `${id}/`;
    const set = new Set();
    for (const [p, list] of ix.touches) if (p.startsWith(prefix)) for (const i of list) set.add(i);
    return [...set].sort((a, b) => a - b);
  };
  const owners = list => {
    const by = new Map();
    for (const i of list) { const a = repo.commits[i].a; by.set(a, (by.get(a) || 0) + 1); }
    return [...by].sort((a, b) => b[1] - a[1]).map(([a, n]) => ({ who: person(a), n, share: n / list.length }));
  };
  const colorOf = email => AUTHOR_COLORS[Math.abs([...String(email)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7)) % AUTHOR_COLORS.length];

  const bar = (label, share, extra = '', attrs = '') => `<li><button ${attrs}><span class="o-name">${label}</span><span class="o-val">${extra}</span><span class="bar"><b style="width:${Math.max(2, Math.round(share * 100))}%"></b></span></button></li>`;
  const grid = items => `<div class="stat-grid">${items.filter(Boolean).map(([k, v, t = '']) => `<div title="${esc(t)}"><small>${k}</small><b>${v}</b></div>`).join('')}</div>`;
  const commitRow = i => {
    const c = repo.commits[i];
    return `<li><button data-commit="${c.h}"><span class="c-sha">${shortSha(c.h)}</span><span class="c-msg">${esc(c.s)}</span><span class="c-meta">${esc(person(c.a).name)} · ${ago(c.t)}</span></button></li>`;
  };
  const toolbar = (tag, buttons = '') => `<div class="reader-toolbar"><span class="tag">${tag}</span>${buttons}
    <button data-act="wide" aria-pressed="${shell.classList.contains('wide')}" title="Expand or restore the panel">${shell.classList.contains('wide') ? 'RESTORE' : 'EXPAND'}</button>
    <button class="close" data-act="close" title="Close (Esc)" aria-label="Close">×</button></div>`;
  const crumbs = id => {
    const parts = [];
    for (let n = ix.byId.get(ix.byId.get(id)?.parentId); n; n = ix.byId.get(n.parentId)) parts.unshift(n);
    return `<nav class="crumbs" aria-label="Path">${parts.map(p => `<button data-node="${esc(p.id)}">${esc(p.id === '#root' ? repo.name : p.title)}</button><i>/</i>`).join('')}<span>${esc(ix.byId.get(id)?.title || '')}</span></nav>`;
  };

  function open() {
    shell.classList.add('open');
    shell.inert = false;
    window.dispatchEvent(new Event('atlas-reader-open'));
    el.scrollTop = 0;
  }

  // ── Files ──
  function fileView(n) {
    const list = commitsOf(n.id);
    const own = owners(list);
    const coupled = repo.couplings.filter(c => c.a === n.id || c.b === n.id).slice(0, 8);
    const change = repo.changes?.find(c => c.path === n.id);
    const web = webUrl(repo.source.remote, { path: (repo.source.scope ? `${repo.source.scope}/` : '') + n.id, ref: repo.head?.sha });
    const md = /\.(md|markdown|mdx)$/i.test(n.id);
    const docFormat = formatOf(n.id);
    el.innerHTML = `${toolbar('FILE INSPECTOR', `${docFormat ? `<button data-act="doc" class="primary" title="Analyze this ${esc(docFormat.label)} document in a DOCS tab: map, skill tree, reader and questions">ANALYZE DOC</button>` : n.lines ? MAP_BUTTON : ''}<button data-act="explain" title="A short brief from the AI tool chosen in Settings: purpose, flow, risks. Sends this file to that tool.">EXPLAIN</button>${repo.source.kind === 'local' ? '<button data-act="open-file" title="Open in your default editor">OPEN</button><button data-act="reveal" title="Show in the file manager">REVEAL</button>' : ''}<button data-act="copy-path" title="Copy the path">COPY PATH</button>${web ? `<a class="btn" href="${esc(web)}" target="_blank" rel="noopener" title="Open on the web">WEB ↗</a>` : ''}`)}
      ${crumbs(n.id)}
      <h2><i class="lang-dot" style="--c:${n.color}"></i>${esc(n.title)}</h2>
      <div class="chips"><span class="chip" style="--c:${n.color}">${esc(n.lang)}</span>${n.hot ? '<span class="chip hot" title="Large and changed often: bugs collect here">HIGH CHANGE RISK</span>' : ''}${n.test ? '<span class="chip">TEST</span>' : ''}${n.gen ? '<span class="chip dim">GENERATED</span>' : ''}${n.link ? '<span class="chip dim">SYMLINK</span>' : ''}${change ? `<span class="chip warn">UNCOMMITTED ${esc((change.x + change.y).trim())}</span>` : ''}</div>
      ${grid([['LINES', num(n.lines), `${num(n.loc)} without blank lines`], ['SIZE', bytes(n.bytes)], ['COMMITS', num(n.commits)], ['AUTHORS', num(n.authors)],
        ['FIRST SEEN', n.first ? day(n.first) : '—'], ['LAST CHANGE', n.last ? ago(n.last) : '—', n.last ? day(n.last, true) : ''], ['LAST 90 DAYS', num(n.recent), 'Commits in the last 90 days'], ['RISK', pct(n.heat), 'Change risk: change frequency × size, relative to the riskiest file'], ['TODO', num(n.todo)]])}
      ${own.length ? `<h3>OWNERS</h3><ul class="owners">${own.slice(0, 6).map(o => bar(esc(o.who.name), o.share, `${o.n} · ${pct(o.share)}`, `data-person="${esc(o.who.email)}"`)).join('')}</ul>` : ''}
      ${coupled.length ? `<h3>CHANGES WITH</h3><ul class="owners">${coupled.map(c => { const other = c.a === n.id ? c.b : c.a; return bar(esc(other), c.degree, `${c.shared}× · ${pct(c.degree)}`, `data-node="${esc(other)}"`); }).join('')}</ul>` : ''}
      ${list.length ? `<h3>HISTORY · ${num(list.filter(i => repo.commits[i].head).length)} ON ${esc(repo.head?.branch || 'HEAD')}${list.some(i => !repo.commits[i].head) ? ` · ${num(list.length)} ON ALL BRANCHES` : ''}</h3><ul class="commits">${list.slice(0, 40).map(commitRow).join('')}</ul><button class="link" data-act="history">Open this file's history in the timeline</button>` : ''}
      <h3>${md ? 'DOCUMENT' : 'SOURCE'}</h3>
      <div class="code-tabs" role="tablist">${md ? '<button data-mode="rendered" aria-pressed="true">RENDERED</button>' : ''}<button data-mode="source" aria-pressed="${!md}">SOURCE</button>${repo.source.git && n.commits ? '<button data-mode="blame" aria-pressed="false">BLAME</button>' : ''}</div>
      <div class="code-view" data-state="loading"></div>`;
    open();
    loadSource(n, md ? 'rendered' : 'source');
  }

  async function loadSource(n, mode) {
    const box = el.querySelector('.code-view');
    if (!box) return;
    el.querySelectorAll('.code-tabs [data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === mode));
    box.innerHTML = `<p class="loading"><i class="spinner"></i> ${mode === 'blame' ? 'Reading who wrote each line…' : 'Loading…'}</p>`;
    const mine = ++token;
    try {
      if (mode === 'blame') {
        const lines = await api.repoBlame(n.id);
        if (mine === token) box.innerHTML = blameHtml(lines, n.hl);
      } else {
        const res = await api.repoFile(n.id);
        if (mine !== token) return;
        if (res.binary) box.innerHTML = `<p class="muted">Binary file · ${bytes(res.size)}</p>`;
        else if (res.tooLarge && repo.source.kind === 'local') return loadLines(n.id, n.hl, pendingLine || 1, true);
        else if (res.tooLarge) box.innerHTML = `<p class="muted">Too large to show here (${bytes(res.size)}). Open it in your editor.</p>`;
        else if (mode === 'rendered') box.innerHTML = `<div class="md">${renderMd(res.text)}</div>`;
        else { source = { text: res.text.replace(/\n$/, '').split('\n'), hl: n.hl }; return showLines(box, windowOf(source.text, pendingLine || 1), n.hl); }
      }
      pendingLine = 0;
    } catch (e) {
      if (mine === token) box.innerHTML = `<p class="warn">${esc(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))}</p>`;
    }
  }

  // The lines around one line: a long file shows a part at a time.
  const windowOf = (all, line) => {
    const from = all.length <= MAX_LINES ? 1 : Math.max(1, Math.min(line - MAX_LINES / 2, all.length - MAX_LINES + 1));
    return { from, lines: all.slice(from - 1, from - 1 + MAX_LINES), total: all.length };
  };
  // part: { from, lines, total (null: not counted), restored }. The pending line flashes.
  function showLines(box, part, hl) {
    const to = part.from + part.lines.length - 1;
    const later = part.total === null ? part.lines.length > 0 : to < part.total;
    const note = part.from > 1 || later ? `<div class="src-more">${part.from > 1 ? `<button data-lines="${Math.max(1, part.from - 1)}">EARLIER LINES</button>` : ''}${later ? `<button data-lines="${to + 1}">LATER LINES</button>` : ''}<span>Lines ${exact(part.from)}–${exact(to)}${part.total ? ` of ${exact(part.total)}` : ''}</span></div>` : '';
    box.innerHTML = `${part.restored ? '<p class="muted small">This file is binary. The lines below are the SQL that RepoLuma read from it.</p>' : ''}${note}<div class="src">${sourceRows(highlightLines(part.lines.join('\n'), hl), part.from)}</div>${note}`;
    const row = pendingLine ? box.querySelectorAll('.sl')[pendingLine - part.from] : null;
    pendingLine = 0;
    if (row) { row.classList.add('flash'); row.scrollIntoView({ block: 'center' }); }
  }
  // Lines read from disk by the main process: files opened on their own, and large files.
  async function loadLines(file, hl, line, flash = false) {
    const box = el.querySelector('.code-view');
    if (!box) return;
    const mine = ++token;
    source = { file, hl };
    pendingLine = flash ? line : 0;
    try {
      const part = await api.fileLines(file, line);
      if (mine === token) showLines(box, part, hl);
    } catch (e) {
      if (mine === token) box.innerHTML = `<p class="warn">${esc(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))}</p>`;
    }
  }

  // A data model file opened on its own: its lines, without the repository's facts.
  function openedView(path, line) {
    const name = path.split(/[\\/]/).pop();
    const kind = badgeOf(path);
    el.innerHTML = `${toolbar('FILE INSPECTOR', `${MAP_BUTTON}<button data-act="open-file" title="Open in your default editor">OPEN</button><button data-act="reveal" title="Show in the file manager">REVEAL</button><button data-act="copy-path" title="Copy the path">COPY PATH</button>`)}
      <h2><i class="lang-dot" style="--c:${kind.color}"></i>${esc(name)}</h2>
      <div class="chips"><span class="chip" style="--c:${kind.color}">${esc(kind.label)}</span></div>
      <p class="muted small file-path">${esc(path)}</p>
      <h3>SOURCE</h3>
      <div class="code-view"><p class="loading"><i class="spinner"></i> Loading…</p></div>`;
    open();
    loadLines(path, /\.py$/i.test(name) ? 'python' : 'sql', line, line > 1);
  }

  function blameHtml(lines, hl) {
    if (!lines.length) return '<p class="muted">No lines to blame.</p>';
    const times = lines.map(l => l.time).sort((a, b) => a - b);
    const rank = t => { let lo = 0, hi = times.length; while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < t) lo = m + 1; else hi = m; } return lo / Math.max(1, times.length - 1); };
    const text = highlightLines(lines.map(l => l.text).join('\n'), hl);
    let prev = null;
    return `<div class="src blame">${lines.map((l, i) => {
      const first = l.sha !== prev;
      prev = l.sha;
      const who = first ? `<button class="bl-who" data-commit="${l.sha}" title="${esc(`${l.summary} — ${l.author}, ${day(l.time, true)}`)}"><b>${esc(initials(l.author))}</b><span>${esc(l.author)}</span><em>${ago(l.time)}</em></button>` : '';
      return `<div class="sl${first ? ' first' : ''}" style="--a:${colorOf(l.mail)};--heat:${(0.15 + 0.85 * rank(l.time)).toFixed(2)}"><span class="bl">${who}</span><span class="ln">${l.line}</span><code>${text[i] || ' '}</code></div>`;
    }).join('')}</div>`;
  }

  // ── Folders ──
  async function dirView(n) {
    const list = commitsOf(n.id);
    const own = owners(list);
    const kids = repo.nodes.filter(c => c.parentId === n.id);
    const under = n.id === '#root' ? repo.nodes : repo.nodes.filter(c => c.id.startsWith(`${n.id}/`));
    const hot = under.filter(c => c.kind === 'file' && c.heat > 0).sort((a, b) => b.heat - a.heat).slice(0, 8);
    const langs = Object.entries(n.langs || {}).sort((a, b) => b[1] - a[1]);
    const langTotal = langs.reduce((a, [, v]) => a + v, 0) || 1;
    const color = name => repo.languages.find(l => l.name === name)?.color || '#8fa3b5';
    const readme = kids.find(c => c.kind === 'file' && /^readme(\.(md|markdown|txt|rst))?$/i.test(c.title));
    el.innerHTML = `${toolbar(n.id === '#root' ? 'REPOSITORY' : 'FOLDER', `<button data-act="explain" title="A short brief from the AI tool chosen in Settings about this folder's role. Sends the folder outline and README to that tool.">EXPLAIN</button>${n.id !== '#root' ? '<button data-act="isolate" title="Show only this folder">ISOLATE</button>' : ''}${list.length ? '<button data-act="history" title="Every commit that touched this folder">HISTORY</button>' : ''}`)}
      ${n.id === '#root' ? '' : crumbs(n.id)}
      <h2><i class="dir-mark">▣</i>${esc(n.id === '#root' ? repo.name : n.title)}</h2>
      <div class="chips"><span class="chip ${n.health < 50 ? 'warn' : ''}">HEALTH ${n.id === '#root' ? repo.health.score : n.health}</span>${n.hot ? `<span class="chip hot">${plural(n.hot, 'high-risk file').toUpperCase()}</span>` : ''}${n.tests ? `<span class="chip">${plural(n.tests, 'test file').toUpperCase()}</span>` : ''}</div>
      ${(n.id === '#root' ? repo.health.notes : n.healthNotes)?.length ? `<ul class="notes">${(n.id === '#root' ? repo.health.notes : n.healthNotes).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${grid([['FILES', num(n.files)], ['LINES', num(n.loc), 'Lines of code without blank lines and generated files'], ['COMMITS', num(n.commits)], ['AUTHORS', num(n.authors)],
        ['LAST CHANGE', n.last ? ago(n.last) : '—', n.last ? day(n.last, true) : ''], ['LAST 90 DAYS', num(n.recent)], ['TODO', num(n.todo)], ['SIZE', bytes(n.bytes)]])}
      ${langs.length ? `<h3>LANGUAGES</h3><div class="langbar">${langs.slice(0, 10).map(([l, v]) => `<i style="--c:${color(l)};flex:${v}" title="${esc(l)} ${pct(v / langTotal)}"></i>`).join('')}</div><ul class="langlist">${langs.slice(0, 4).map(([l, v]) => `<li><i style="--c:${color(l)}"></i>${esc(l)}<b>${pct(v / langTotal)}</b></li>`).join('')}</ul>` : ''}
      ${own.length ? `<h3>OWNERS</h3><ul class="owners">${own.slice(0, 6).map(o => bar(esc(o.who.name), o.share, `${o.n} · ${pct(o.share)}`, `data-person="${esc(o.who.email)}"`)).join('')}</ul>` : ''}
      ${hot.length ? `<h3>RISKIEST FILES</h3><ul class="owners">${hot.map(f => bar(esc(f.path.slice(n.id === '#root' ? 0 : n.id.length + 1)), f.heat, `${f.commits}× · ${num(f.loc)}`, `data-node="${esc(f.id)}"`)).join('')}</ul>` : ''}
      ${list.length ? `<h3>RECENT COMMITS</h3><ul class="commits">${list.slice(0, 15).map(commitRow).join('')}</ul>` : ''}
      <h3>CONTENTS</h3><ul class="kids">${kids.slice(0, 200).map(k => `<li><button data-node="${esc(k.id)}"><i style="--c:${k.kind === 'dir' ? 'var(--accent)' : k.color}"></i><span>${esc(k.title)}${k.kind === 'dir' ? '/' : ''}</span><small>${k.kind === 'dir' ? `${num(k.files)} files` : `${num(k.loc)} lines`}</small></button></li>`).join('')}</ul>
      ${readme ? `<h3>${esc(readme.title.toUpperCase())}</h3><div class="code-view readme" data-state="loading"><p class="loading"><i class="spinner"></i> Loading…</p></div>` : ''}`;
    open();
    if (readme) {
      const mine = ++token;
      try {
        const res = await api.repoFile(readme.id);
        const box = el.querySelector('.readme');
        if (mine === token && box) box.innerHTML = res.text ? (/\.(md|markdown)$/i.test(readme.id) ? `<div class="md">${renderMd(res.text)}</div>` : `<pre class="plain">${esc(res.text.slice(0, 20000))}</pre>`) : '<p class="muted">Empty.</p>';
      } catch {}
    }
  }

  // ── Commits ──
  async function commitView(sha) {
    const i = ix.bySha.get(sha);
    const c = i === undefined ? null : repo.commits[i];
    const who = c ? person(c.a) : null;
    el.innerHTML = `${toolbar('COMMIT')}<h2>${esc(c?.s || shortSha(sha))}</h2><p class="loading"><i class="spinner"></i> Loading commit…</p>`;
    open();
    const mine = ++token;
    let d;
    try { d = await api.repoCommit(sha); } catch (e) { if (mine === token) el.querySelector('.loading').outerHTML = `<p class="warn">${esc(e.message)}</p>`; return; }
    if (mine !== token) return;
    const refs = (d.refs || '').split(',').map(s => s.trim()).filter(Boolean);
    const body = d.message.split('\n').slice(1).join('\n').trim();
    const changed = d.files.map(f => repo.alias[f.path] || f.path).filter(p => ix.byId.has(p));
    el.innerHTML = `${toolbar('COMMIT', `<button data-act="highlight" title="Light up the changed files in the map, sky and city">HIGHLIGHT</button>${d.web ? `<a class="btn" href="${esc(d.web)}" target="_blank" rel="noopener">WEB ↗</a>` : ''}`)}
      <h2>${esc(d.message.split('\n')[0])}</h2>
      <div class="chips"><button class="chip sha" data-act="copy-sha" title="Copy the full hash">${shortSha(d.h)}</button>${refs.map(r => `<span class="chip ${/^tag:/.test(r) ? 'tag' : /HEAD/.test(r) ? 'head' : 'branch'}">${esc(r.replace(/^tag: /, '◆ ').replace(/^HEAD -> /, '★ '))}</span>`).join('')}${c?.v !== undefined && c?.v !== null ? `<button class="chip" data-version="${esc(c.v)}">${c.v ? `IN ${esc(c.v)}` : 'UNRELEASED'}</button>` : ''}</div>
      <div class="byline"><button class="avatar" data-person="${esc(d.ae)}" style="--a:${colorOf(d.ae)}">${esc(initials(d.an))}</button><div><b>${esc(d.an)}</b> <span class="muted">${esc(d.ae)}</span><br><span class="muted">${day(d.at, true)} · ${ago(d.at)}${d.cn !== d.an ? ` · committed by ${esc(d.cn)}` : ''}</span></div></div>
      ${d.p.length ? `<div class="parents">${d.p.length > 1 ? 'MERGE OF' : 'PARENT'} ${d.p.map(p => `<button class="chip sha" data-commit="${p}">${shortSha(p)}</button>`).join(' ')}</div>` : '<div class="parents">ROOT COMMIT</div>'}
      ${body ? `<pre class="message">${esc(body)}</pre>` : ''}
      <h3>${plural(d.files.length, 'file').toUpperCase()} CHANGED${d.p.length > 1 ? ' · AGAINST FIRST PARENT' : ''}</h3>
      <ul class="files">${d.files.map(f => `<li><button data-diff="${esc(f.path)}" data-old="${esc(f.old || '')}" aria-expanded="false"><span class="st st-${f.st}" title="${STATUS[f.st]?.[1] || f.st}">${STATUS[f.st]?.[0] || f.st}</span><span class="f-path">${f.old ? `${esc(f.old)} → ` : ''}${esc(f.path)}</span>${f.add !== undefined ? `<span class="f-add">+${f.add}</span><span class="f-del">−${f.del}</span>` : ''}</button><div class="diff-box" hidden></div></li>`).join('')}</ul>`;
    el.dataset.sha = d.h;
    el.dataset.changed = JSON.stringify(changed);
    onHighlight?.(changed, `commit ${shortSha(d.h)}`);
  }

  function parseDiff(text, hl) {
    let oldNo = 0, newNo = 0;
    const rows = [];
    for (const line of text.split('\n')) {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
      if (hunk) { oldNo = Number(hunk[1]); newNo = Number(hunk[2]); rows.push(`<div class="dl hunk"><span class="ln"></span><span class="ln"></span><code>${esc(line)}</code></div>`); continue; }
      if (!oldNo && !newNo) continue; // file headers before the first hunk
      if (line.startsWith('\\')) continue;
      const kind = line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : 'ctx';
      const code = highlightLine(line.slice(1), hl);
      rows.push(`<div class="dl ${kind}"><span class="ln">${kind === 'add' ? '' : oldNo}</span><span class="ln">${kind === 'del' ? '' : newNo}</span><code><i>${kind === 'add' ? '+' : kind === 'del' ? '−' : ' '}</i>${code || ' '}</code></div>`);
      if (kind !== 'add') oldNo++;
      if (kind !== 'del') newNo++;
    }
    return rows.length ? `<div class="diff">${rows.join('')}</div>` : '<p class="muted">No text changes (binary file, mode change or rename only).</p>';
  }

  async function toggleDiff(btn) {
    const box = btn.nextElementSibling;
    const openNow = btn.getAttribute('aria-expanded') !== 'true';
    btn.setAttribute('aria-expanded', openNow);
    box.hidden = !openNow;
    if (!openNow || box.dataset.loaded) return;
    box.innerHTML = '<p class="loading"><i class="spinner"></i> Loading diff…</p>';
    const path = btn.dataset.diff, old = btn.dataset.old || undefined;
    const node = ix.byId.get(repo.alias[path] || path);
    try {
      const text = await api.repoDiff(el.dataset.sha, path, old);
      box.innerHTML = parseDiff(text, node?.hl);
      box.dataset.loaded = '1';
    } catch (e) {
      box.innerHTML = `<p class="warn">${esc(e.message)}</p>`;
    }
  }

  // ── Versions ──
  function versionView(name) {
    const v = repo.versions.find(x => x.name === name);
    if (!v) return;
    const label = v.tag ? v.name : '';
    const list = repo.commits.map((c, i) => [c, i]).filter(([c]) => c.v === label).map(([, i]) => i);
    const people = owners(list);
    el.innerHTML = `${toolbar(v.tag ? 'VERSION' : 'UNRELEASED WORK', '<button data-act="highlight" title="Light up the files this version changed">HIGHLIGHT</button>')}
      <h2>${v.tag ? '◆ ' : ''}${esc(v.name)}</h2>
      <div class="byline-plain muted">${day(v.at, true)} · ${ago(v.at)}${v.prev ? ` · after ${esc(v.prev)}` : ' · first version'}</div>
      ${grid([['COMMITS', num(v.commits)], ['AUTHORS', num(v.authors)], ['ADDED', num(v.counts.A || 0), 'File additions'], ['MODIFIED', num(v.counts.M || 0), 'File modifications'], ['DELETED', num(v.counts.D || 0), 'File deletions'], ['RENAMED', num(v.counts.R || 0), 'File renames']])}
      ${v.prev ? `<button class="wide-btn" data-act="compare" data-a="${esc(v.prev)}" data-b="${esc(v.tag ? v.name : 'HEAD')}">COMPARE WITH ${esc(v.prev)}</button><div class="compare-box"></div>` : ''}
      ${people.length ? `<h3>PEOPLE</h3><ul class="owners">${people.slice(0, 8).map(o => bar(esc(o.who.name), o.share, `${o.n} · ${pct(o.share)}`, `data-person="${esc(o.who.email)}"`)).join('')}</ul>` : ''}
      <h3>${plural(v.changed.length, 'file').toUpperCase()} STILL IN THE CODEBASE</h3><ul class="kids">${v.changed.slice(0, 150).map(p => { const f = ix.byId.get(p); return f ? `<li><button data-node="${esc(p)}"><i style="--c:${f.color}"></i><span>${esc(p)}</span><small>${num(f.loc)} lines</small></button></li>` : ''; }).join('')}</ul>
      ${list.length ? `<h3>COMMITS</h3><ul class="commits">${list.slice(0, 60).map(commitRow).join('')}</ul>` : ''}`;
    el.dataset.changed = JSON.stringify(v.changed);
    open();
    onHighlight?.(v.changed, v.tag ? v.name : 'unreleased work');
  }

  async function compare(btn) {
    const box = el.querySelector('.compare-box');
    box.innerHTML = '<p class="loading"><i class="spinner"></i> Comparing…</p>';
    try {
      const rows = await api.repoCompare(btn.dataset.a, btn.dataset.b);
      const sum = rows.reduce((s, r) => ({ add: s.add + (r.add || 0), del: s.del + (r.del || 0) }), { add: 0, del: 0 });
      box.innerHTML = `<p class="muted">${plural(rows.length, 'file')} changed${rows.some(r => r.add !== undefined) ? ` · <span class="f-add">+${num(sum.add)}</span> <span class="f-del">−${num(sum.del)}</span>` : ''}</p>
        <ul class="files">${rows.slice(0, 300).map(f => `<li><button data-node="${esc(repo.alias[f.path] || f.path)}"><span class="st st-${f.st}">${STATUS[f.st]?.[0] || f.st}</span><span class="f-path">${f.old ? `${esc(f.old)} → ` : ''}${esc(f.path)}</span>${f.add !== undefined ? `<span class="f-add">+${f.add}</span><span class="f-del">−${f.del}</span>` : ''}</button></li>`).join('')}</ul>`;
    } catch (e) {
      box.innerHTML = `<p class="warn">${esc(e.message)}</p>`;
    }
  }

  // ── Branches ──
  function reach(tip) {
    const seen = new Set();
    const stack = tip ? [tip] : [];
    while (stack.length) {
      const h = stack.pop();
      if (seen.has(h) || !ix.bySha.has(h)) continue;
      seen.add(h);
      stack.push(...repo.commits[ix.bySha.get(h)].p);
    }
    return seen;
  }
  function branchView(name) {
    const local = repo.refs.branches.find(b => b.name === name);
    const b = local || repo.refs.remotes.find(r => r.name === name);
    if (!b) return;
    const mine = reach(b.sha), head = reach(repo.head?.sha);
    const ahead = repo.commits.map((c, i) => [c, i]).filter(([c]) => mine.has(c.h) && !head.has(c.h)).map(([, i]) => i);
    const behind = repo.commits.filter(c => head.has(c.h) && !mine.has(c.h)).length;
    const tip = ix.bySha.get(b.sha);
    const headName = repo.head?.branch || 'HEAD';
    el.innerHTML = `${toolbar(local ? 'BRANCH' : 'REMOTE BRANCH')}
      <h2>⎇ ${esc(b.name)}${local?.current ? ' <span class="chip head">CHECKED OUT</span>' : ''}</h2>
      <div class="byline-plain muted">${local?.upstream ? `Tracks ${esc(local.upstream)}${local.ahead || local.behind ? ` · ↑${local.ahead} ↓${local.behind} against it` : ' · in sync'}${local.gone ? ' · upstream deleted' : ''} · ` : ''}updated ${ago(b.ts)}</div>
      ${grid([['AHEAD OF ' + esc(headName).toUpperCase(), num(ahead.length), `Commits on ${b.name} that ${headName} does not have (within the loaded history)`], ['BEHIND ' + esc(headName).toUpperCase(), num(behind), `Commits on ${headName} that ${b.name} does not have`]])}
      ${tip !== undefined ? `<h3>TIP</h3><ul class="commits">${commitRow(tip)}</ul>` : ''}
      ${b.sha !== repo.head?.sha ? `<button class="wide-btn" data-act="compare" data-a="${esc(repo.head?.sha || 'HEAD')}" data-b="${esc(b.sha)}">COMPARE WITH ${esc(headName).toUpperCase()}</button><div class="compare-box"></div>` : ''}
      ${ahead.length ? `<h3>ONLY ON THIS BRANCH</h3><ul class="commits">${ahead.slice(0, 40).map(commitRow).join('')}</ul>` : ''}`;
    open();
  }

  // ── Code search ──
  function searchView(query, res, error) {
    const byFile = new Map();
    for (const m of res?.matches || []) (byFile.get(m.path) || byFile.set(m.path, []).get(m.path)).push(m);
    const files = [...byFile.keys()];
    const needle = query.toLowerCase();
    const mark = text => {
      const i = text.toLowerCase().indexOf(needle);
      return i < 0 ? esc(text) : `${esc(text.slice(0, i))}<mark>${esc(text.slice(i, i + query.length))}</mark>${esc(text.slice(i + query.length))}`;
    };
    el.innerHTML = `${toolbar('CODE SEARCH', files.length ? '<button data-act="highlight" title="Light up the matching files">HIGHLIGHT</button>' : '')}
      <h2>“${esc(query)}”</h2>
      ${error ? `<p class="warn">${esc(error)}</p>` : `<div class="byline-plain muted">${plural(res.matches.length, 'match', 'matches')} in ${plural(files.length, 'file')}${res.truncated ? ' · showing the first 1,000' : ''}</div>`}
      ${files.map(p => { const f = ix.byId.get(p); return `<div class="hit-file"><button data-node="${esc(p)}"><i style="--c:${f?.color || 'var(--accent)'}"></i><span>${esc(p)}</span><small>${byFile.get(p).length}</small></button>
        <ul>${byFile.get(p).slice(0, 30).map(m => `<li><button data-hit="${esc(p)}" data-line="${m.line}"><span class="ln">${m.line}</span><code>${mark(m.text.trim())}</code></button></li>`).join('')}</ul></div>`; }).join('')}`;
    el.dataset.changed = JSON.stringify(files.filter(p => ix.byId.has(p)));
    open();
    if (files.length) onHighlight?.(JSON.parse(el.dataset.changed), `search “${query}”`);
  }

  // ── Explain with the AI tool in use ──
  async function explain(id, btn) {
    let box = el.querySelector('.brief');
    if (!box) {
      el.querySelector('.chips')?.insertAdjacentHTML('afterend', '<section class="brief hud-frame"><h3>AI BRIEF</h3><div class="brief-body"></div></section>');
      box = el.querySelector('.brief');
    }
    btn.disabled = true;
    await explainInto(box, { run: () => api.repoExplain(id), cancel: () => api.repoExplainCancel(id), onSettings: onAiSettings, what: id === '#root' ? 'this repository' : `“${id}”` });
    if (btn.isConnected) btn.disabled = false;
  }

  // ── People ──
  function personView(email) {
    const ci = repo.contributors.findIndex(c => c.email === email);
    if (ci < 0) return;
    const p = repo.contributors[ci];
    const list = repo.commits.map((c, i) => [c, i]).filter(([c]) => c.a === ci).map(([, i]) => i);
    const weeks = new Map();
    for (const i of list) { const w = Math.floor(repo.commits[i].t / 604800); weeks.set(w, (weeks.get(w) || 0) + 1); }
    const w0 = Math.floor(repo.stats.firstTs / 604800), w1 = Math.floor(repo.stats.lastTs / 604800);
    const series = [];
    for (let w = w0; w <= w1; w++) series.push(weeks.get(w) || 0);
    const max = Math.max(1, ...series);
    const W = 300, H = 46;
    const pts = series.map((v, i) => `${((i / Math.max(1, series.length - 1)) * W).toFixed(1)},${(H - (v / max) * (H - 4)).toFixed(1)}`).join(' ');
    el.innerHTML = `${toolbar('CONTRIBUTOR')}
      <h2 class="person"><span class="avatar big" style="--a:${colorOf(p.email)}">${esc(initials(p.name))}</span>${esc(p.name)}</h2>
      <div class="byline-plain muted">${esc(p.email)}</div>
      ${grid([['COMMITS', num(p.commits)], ['SHARE', pct(p.commits / Math.max(1, repo.commits.length))], ['FIRST', day(p.first)], ['LAST', ago(p.last)]])}
      <h3>ACTIVITY</h3><svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Commits per week"><polyline points="0,${H} ${pts} ${W},${H}" class="spark-fill"/><polyline points="${pts}" class="spark-line"/></svg>
      ${p.top.length ? `<h3>MAIN AREAS</h3><div class="chips">${p.top.map(t => `<button class="chip" data-node="${esc(t === '.' ? '#root' : t)}">${esc(t === '.' ? 'top level' : t)}</button>`).join('')}</div>` : ''}
      <h3>COMMITS</h3><ul class="commits">${list.slice(0, 50).map(commitRow).join('')}</ul>`;
    open();
  }

  function hide() {
    current = null;
    token++;
    shell.classList.remove('open', 'wide');
    shell.inert = true;
  }

  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); } catch {}
    if (btn) { const was = btn.textContent; btn.textContent = 'COPIED ✓'; setTimeout(() => { btn.textContent = was; }, 1200); }
  }

  el.addEventListener('click', e => {
    const t = e.target.closest('button, a');
    if (!t || t.tagName === 'A') return;
    const d = t.dataset;
    if (d.diff !== undefined) return toggleDiff(t);
    if (d.hit) { pendingLine = Number(d.line); return onSelect(d.hit); }
    if (d.commit) return onCommit(d.commit);
    if (d.node) return onSelect(d.node);
    if (d.person) return onPerson(d.person);
    if (d.version !== undefined) return onVersion(d.version || 'Unreleased');
    if (d.mode) return current?.type === 'node' && loadSource(ix.byId.get(current.id), d.mode);
    if (d.lines) return source?.text ? showLines(el.querySelector('.code-view'), windowOf(source.text, Number(d.lines)), source.hl) : source && loadLines(source.file, source.hl, Number(d.lines));
    if (d.act === 'close') return hide();
    if (d.act === 'wide') {
      shell.classList.toggle('wide');
      t.textContent = shell.classList.contains('wide') ? 'RESTORE' : 'EXPAND';
      return t.setAttribute('aria-pressed', shell.classList.contains('wide'));
    }
    if (d.act === 'copy-path') return copy(current.id, t);
    if (d.act === 'copy-sha') return copy(el.dataset.sha, t);
    if (d.act === 'reveal') return api.reveal(current.id);
    if (d.act === 'open-file') return api.repoOpenFile(current.id);
    if (d.act === 'explain') return explain(current.id, t);
    if (d.act === 'doc') return onDoc?.(current.id);
    if (d.act === 'isolate') return onTopic(current.id);
    if (d.act === 'history') return onHistory?.(current.id);
    if (d.act === 'highlight') return onHighlight?.(JSON.parse(el.dataset.changed || '[]'), current?.type === 'commit' ? `commit ${shortSha(current.id)}` : current?.type === 'search' ? `search “${current.id}”` : current?.id);
    if (d.act === 'compare') return compare(t);
  });

  return {
    setRepo(next) { repo = next; ix = indexRepo(next); hide(); },
    show(id) {
      const n = ix?.byId.get(id);
      if (!n) return;
      current = { type: 'node', id };
      if (n.kind === 'dir') dirView(n);
      else fileView(n);
    },
    // A file at a line (for example a model's class), shown in the inspector with that line flashing.
    showAt(id, line) {
      const n = ix?.byId.get(id);
      if (!n || n.kind === 'dir') return;
      pendingLine = Number(line) || 0;
      current = { type: 'node', id };
      fileView(n);
      if (pendingLine) loadSource(n, 'source');
    },
    showFile(path, line) { current = { type: 'file', id: path }; openedView(path, Number(line) || 1); },
    showCommit(sha) { current = { type: 'commit', id: sha }; commitView(sha); },
    showVersion(name) { current = { type: 'version', id: name }; versionView(name); },
    showPerson(email) { current = { type: 'person', id: email }; personView(email); },
    showBranch(name) { current = { type: 'branch', id: name }; branchView(name); },
    async showSearch(query, run) {
      current = { type: 'search', id: query };
      el.innerHTML = `${toolbar('CODE SEARCH')}<h2>“${esc(query)}”</h2><p class="loading"><i class="spinner"></i> Searching…</p>`;
      open();
      const mine = ++token;
      try { const res = await run(); if (mine === token) searchView(query, res); }
      catch (e) { if (mine === token) searchView(query, null, String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
    },
    hide,
    current: () => current,
    isOpen: () => shell.classList.contains('open'),
    commitsOf,
  };
}
