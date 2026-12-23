// Timeline view: activity chart with versions and a drag-to-filter range, the commit graph with lanes
// (virtualized), and the versions and branches lists.
import { esc } from '../model.js';
import { layoutLanes } from './lanes.js';
import { ago, day, num, plural, shortSha } from './format.js';

const ROW = 30;
const LANE = 14;
const MAX_LANES = 18;
const WEEK = 7 * 86400;
const COLORS = ['#3fd8ff', '#ffc65c', '#ff74b8', '#7fe08a', '#a58bff', '#ff9b57', '#36e7c4', '#5c9dff', '#ff7b7b', '#c9a6ff'];
const laneColor = k => COLORS[k % COLORS.length];

export function createTimeline(el, { onCommit, onVersion, onBranch }) {
  let repo = null, lanes = null, rows = [], visible = [], selected = null, frame = null;
  let filter = { q: '', author: '', path: null, from: 0, to: 0 };
  el.innerHTML = `
    <div class="tl-head">
      <div class="tl-title"><b>HISTORY</b><span class="tl-stats"></span></div>
      <div class="tl-filters">
        <input class="tl-search" type="search" placeholder="FILTER · message, author or hash" aria-label="Filter commits" spellcheck="false">
        <select class="tl-author" aria-label="Author"></select>
        <button class="tl-chip tl-path" hidden title="Remove the file filter"></button>
        <button class="tl-chip tl-range" hidden title="Remove the date range"></button>
      </div>
    </div>
    <div class="tl-chart" title="Drag to choose a date range · double-click to clear"></div>
    <div class="tl-body">
      <div class="tl-list" tabindex="0" aria-label="Commits"><div class="tl-spacer"></div><div class="tl-rows"></div><p class="tl-empty" hidden>No commits match.</p></div>
      <aside class="tl-side"><h3>VERSIONS</h3><ul class="tl-versions"></ul><h3>BRANCHES</h3><ul class="tl-branches"></ul></aside>
    </div>`;
  const q = s => el.querySelector(s);
  const list = q('.tl-list'), spacer = q('.tl-spacer'), rowsEl = q('.tl-rows'), chart = q('.tl-chart');

  const filtered = () => !!(filter.q || filter.author || filter.path || filter.from);

  function applyFilter() {
    const text = filter.q.trim().toLowerCase();
    const who = filter.author === '' ? -1 : Number(filter.author);
    const pathSet = filter.path ? pathCommits(filter.path) : null;
    visible = [];
    repo.commits.forEach((c, i) => {
      if (who >= 0 && c.a !== who) return;
      if (filter.from && (c.t < filter.from || c.t > filter.to)) return;
      if (pathSet && !pathSet.has(i)) return;
      if (text && !(c.s.toLowerCase().includes(text) || c.h.startsWith(text) || (repo.contributors[c.a]?.name || '').toLowerCase().includes(text))) return;
      visible.push(i);
    });
    spacer.style.height = `${visible.length * ROW}px`;
    q('.tl-empty').hidden = visible.length > 0;
    q('.tl-path').hidden = !filter.path;
    q('.tl-path').textContent = filter.path ? `FILE: ${filter.path} ✕` : '';
    q('.tl-range').hidden = !filter.from;
    q('.tl-range').textContent = filter.from ? `${day(filter.from)} → ${day(filter.to)} ✕` : '';
    list.scrollTop = 0;
    paintRows(true);
    paintChartRange();
  }

  // Commits that touched a file, or anything under a folder; renamed paths count as their current path.
  function pathCommits(path) {
    const set = new Set();
    const prefix = `${path}/`;
    repo.commits.forEach((c, i) => {
      for (const [, p] of c.f) {
        const cur = repo.alias[p] || p;
        if (cur === path || cur.startsWith(prefix) || path === '#root') { set.add(i); break; }
      }
    });
    return set;
  }

  function gutter(r) {
    const x = k => 10 + Math.min(k, MAX_LANES) * LANE;
    const mid = ROW / 2;
    let out = '';
    const n = Math.max(r.above.length, r.below.length);
    for (let k = 0; k < n; k++) {
      if (k === r.col || k > MAX_LANES) continue;
      if (r.above[k] && r.below[k]) out += `<path d="M${x(k)},0 V${ROW}" stroke="${laneColor(k)}"/>`;
    }
    if (r.above[r.col]) out += `<path d="M${x(r.col)},0 V${mid}" stroke="${laneColor(r.col)}"/>`;
    if (r.below[r.col]) out += `<path d="M${x(r.col)},${mid} V${ROW}" stroke="${laneColor(r.col)}"/>`;
    for (const k of r.joins) out += `<path d="M${x(k)},0 C${x(k)},${mid} ${x(r.col)},${mid * 0.4} ${x(r.col)},${mid}" stroke="${laneColor(k)}"/>`;
    for (const k of r.forks) out += `<path d="M${x(r.col)},${mid} C${x(r.col)},${ROW * 0.85} ${x(k)},${mid} ${x(k)},${ROW}" stroke="${laneColor(k)}"/>`;
    const c = laneColor(r.col);
    out += r.merge ? `<circle cx="${x(r.col)}" cy="${mid}" r="4.6" fill="var(--bg0)" stroke="${c}" stroke-width="2"/>` : `<circle cx="${x(r.col)}" cy="${mid}" r="4.2" fill="${c}" class="tl-dot"/>`;
    return out;
  }

  function refBadges(refs) {
    if (!refs) return '';
    return refs.split(',').map(s => s.trim()).filter(Boolean).slice(0, 4).map(r => {
      const kind = r.startsWith('tag: ') ? 'tag' : r.startsWith('HEAD') ? 'head' : r.includes('/') ? 'remote' : 'branch';
      return `<span class="ref ref-${kind}">${esc(r.replace(/^tag: /, '◆ ').replace(/^HEAD -> /, '★ '))}</span>`;
    }).join('');
  }

  function paintRows(force = false) {
    frame = null;
    if (!repo) return;
    const top = list.scrollTop, height = list.clientHeight || 600;
    const start = Math.max(0, Math.floor(top / ROW) - 8), end = Math.min(visible.length, Math.ceil((top + height) / ROW) + 8);
    if (!force && rowsEl.dataset.range === `${start}:${end}:${selected}`) return;
    rowsEl.dataset.range = `${start}:${end}:${selected}`;
    const width = 20 + Math.min(lanes.width, MAX_LANES + 1) * LANE;
    const graph = !filtered();
    let html = '';
    for (let v = start; v < end; v++) {
      const i = visible[v], c = repo.commits[i];
      const who = repo.contributors[c.a];
      html += `<div class="tl-row${c.h === selected ? ' selected' : ''}${c.head ? '' : ' off-head'}" data-sha="${c.h}" style="top:${v * ROW}px" role="button" tabindex="-1">
        <svg class="tl-gutter" width="${graph ? width : 26}" height="${ROW}" aria-hidden="true">${graph ? gutter(rows[i]) : `<circle cx="13" cy="${ROW / 2}" r="4" fill="var(--accent)"/>`}</svg>
        <span class="tl-msg">${refBadges(c.refs)}<span>${esc(c.s)}</span></span>
        <span class="tl-author" title="${esc(who?.email || '')}">${esc(who?.name || '')}</span>
        <span class="tl-date" title="${day(c.t, true)}">${ago(c.t)}</span>
        <span class="tl-sha">${shortSha(c.h)}</span>
      </div>`;
    }
    rowsEl.innerHTML = html;
  }

  // Weekly commits as bars, tracked files as a line, tags as markers.
  function paintChart() {
    const a = repo.activity, g = repo.growth;
    const W = Math.max(200, chart.clientWidth || 800), H = 118, top = 18, base = H - 16;
    if (!a.weeks.length) { chart.innerHTML = '<p class="muted tl-nochart">No history to chart.</p>'; return; }
    const n = a.weeks.length;
    const xw = i => (n === 1 ? W / 2 : (i / (n - 1)) * (W - 20) + 10);
    const maxC = Math.max(1, ...a.weeks);
    const barW = Math.max(1, (W - 20) / n - 1);
    let bars = '';
    a.weeks.forEach((v, i) => { if (v) bars += `<rect x="${(xw(i) - barW / 2).toFixed(1)}" y="${(base - (v / maxC) * (base - top)).toFixed(1)}" width="${barW.toFixed(1)}" height="${((v / maxC) * (base - top)).toFixed(1)}"><title>Week of ${day(a.start + i * WEEK)}: ${plural(v, 'commit')}</title></rect>`; });
    let line = '';
    if (g.weeks.length) {
      const off = Math.round((g.start - a.start) / WEEK);
      const maxF = Math.max(1, ...g.weeks);
      line = `<polyline class="tl-growth" points="${g.weeks.map((v, i) => `${xw(i + off).toFixed(1)},${(base - (v / maxF) * (base - top)).toFixed(1)}`).join(' ')}"><title>Files on this branch over time (now ${num(g.weeks[g.weeks.length - 1])})</title></polyline>`;
    }
    let marks = '', lastLabel = -Infinity;
    for (const v of [...repo.versions].filter(x => x.tag).sort((p, q2) => p.at - q2.at)) {
      const x = xw(Math.round((v.at - a.start) / WEEK));
      const label = x - lastLabel > 70;
      if (label) lastLabel = x;
      marks += `<g class="tl-mark" data-version="${esc(v.name)}"><line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${top - 6}" y2="${base}"/>${label ? `<text x="${(x + 3).toFixed(1)}" y="${top - 8}">${esc(v.name)}</text>` : ''}<title>${esc(v.name)} · ${day(v.at)} · ${plural(v.commits, 'commit')}</title></g>`;
    }
    const years = [];
    for (let y = new Date(a.start * 1000).getFullYear() + 1; ; y++) {
      const t = Date.UTC(y, 0, 1) / 1000;
      if (t > a.start + n * WEEK) break;
      years.push(`<text class="tl-year" x="${xw((t - a.start) / WEEK).toFixed(1)}" y="${H - 3}">${y}</text>`);
    }
    chart.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><line class="tl-axis" x1="10" x2="${W - 10}" y1="${base}" y2="${base}"/><g class="tl-bars">${bars}</g>${line}<g>${marks}</g>${years.join('')}<rect class="tl-brush" x="0" y="${top - 6}" width="0" height="${base - top + 6}" hidden/></svg>`;
    chart.dataset.w = W;
    paintChartRange();
  }

  function paintChartRange() {
    const brush = chart.querySelector('.tl-brush');
    if (!brush || !repo.activity.weeks.length) return;
    if (!filter.from) { brush.setAttribute('hidden', ''); return; }
    const W = Number(chart.dataset.w), n = repo.activity.weeks.length;
    const x = t => ((t - repo.activity.start) / WEEK / Math.max(1, n - 1)) * (W - 20) + 10;
    brush.removeAttribute('hidden');
    brush.setAttribute('x', Math.max(0, x(filter.from)).toFixed(1));
    brush.setAttribute('width', Math.max(2, x(filter.to) - x(filter.from)).toFixed(1));
  }

  function sideLists() {
    q('.tl-versions').innerHTML = repo.versions.length ? repo.versions.slice(0, 200).map(v => `<li><button data-version="${esc(v.name)}"><b>${v.tag ? '◆ ' : ''}${esc(v.name)}</b><span>${plural(v.commits, 'commit')} · ${plural(Object.values(v.counts).reduce((s, x) => s + x, 0), 'change')}</span><small>${ago(v.at)}</small></button></li>`).join('') : '<li class="muted">No tags yet.</li>';
    const local = repo.refs.branches.map(b => `<li><button data-tip="${b.sha}" data-branch="${esc(b.name)}" title="${esc(b.upstream ? `Tracks ${b.upstream}` : 'No upstream')}"><b>${b.current ? '★ ' : ''}${esc(b.name)}</b><span>${b.ahead ? `↑${b.ahead} ` : ''}${b.behind ? `↓${b.behind} ` : ''}${b.gone ? 'upstream gone ' : ''}</span><small>${ago(b.ts)}</small></button></li>`).join('');
    const remote = repo.refs.remotes.slice(0, 60).map(b => `<li><button data-tip="${b.sha}" data-branch="${esc(b.name)}" class="remote"><b>${esc(b.name)}</b><span></span><small>${ago(b.ts)}</small></button></li>`).join('');
    q('.tl-branches').innerHTML = local + remote + (repo.refs.remotes.length > 60 ? `<li class="muted">…and ${repo.refs.remotes.length - 60} more remote branches</li>` : '') || '<li class="muted">No branches.</li>';
  }

  function scrollTo(sha) {
    const i = repo.commits.findIndex(c => c.h === sha);
    if (i < 0) return false;
    let v = visible.indexOf(i);
    if (v < 0) { filter = { q: '', author: '', path: null, from: 0, to: 0 }; q('.tl-search').value = ''; q('.tl-author').value = ''; applyFilter(); v = visible.indexOf(i); }
    selected = sha;
    const target = v * ROW - list.clientHeight / 3;
    list.scrollTop = Math.max(0, target);
    paintRows(true);
    return true;
  }

  // Chart brush: drag to choose a date range, double-click to clear.
  let brushStart = null;
  chart.addEventListener('pointerdown', e => {
    if (!repo?.activity.weeks.length || e.button !== 0 || e.target.closest('.tl-mark')) return;
    brushStart = e.clientX - chart.getBoundingClientRect().left;
    chart.setPointerCapture(e.pointerId);
  });
  chart.addEventListener('pointermove', e => {
    if (brushStart === null) return;
    const brush = chart.querySelector('.tl-brush');
    const x = e.clientX - chart.getBoundingClientRect().left;
    brush.removeAttribute('hidden');
    brush.setAttribute('x', Math.min(x, brushStart));
    brush.setAttribute('width', Math.abs(x - brushStart));
  });
  chart.addEventListener('pointerup', e => {
    if (brushStart === null) return;
    const x = e.clientX - chart.getBoundingClientRect().left;
    const W = Number(chart.dataset.w), n = repo.activity.weeks.length;
    const t = px => repo.activity.start + ((Math.max(10, Math.min(W - 10, px)) - 10) / (W - 20)) * Math.max(1, n - 1) * WEEK;
    const [a, b] = [Math.min(x, brushStart), Math.max(x, brushStart)];
    brushStart = null;
    if (b - a < 4) return paintChartRange();
    filter.from = Math.floor(t(a));
    filter.to = Math.ceil(t(b) + WEEK);
    applyFilter();
  });
  chart.addEventListener('dblclick', () => { filter.from = filter.to = 0; applyFilter(); });
  chart.addEventListener('click', e => { const m = e.target.closest('.tl-mark'); if (m) onVersion(m.dataset.version); });

  list.addEventListener('scroll', () => { if (!frame) frame = requestAnimationFrame(() => paintRows()); }, { passive: true });
  list.addEventListener('click', e => {
    const row = e.target.closest('[data-sha]');
    if (!row) return;
    selected = row.dataset.sha;
    paintRows(true);
    onCommit(selected);
  });
  list.addEventListener('keydown', e => {
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) || !visible.length) return;
    e.preventDefault();
    let v = visible.findIndex(i => repo.commits[i].h === selected);
    if (e.key === 'Enter') return selected && onCommit(selected);
    v = Math.max(0, Math.min(visible.length - 1, v + (e.key === 'ArrowDown' ? 1 : -1)));
    selected = repo.commits[visible[v]].h;
    if (v * ROW < list.scrollTop || (v + 1) * ROW > list.scrollTop + list.clientHeight) list.scrollTop = v * ROW - list.clientHeight / 2;
    paintRows(true);
    onCommit(selected);
  });
  q('.tl-side').addEventListener('click', e => {
    const v = e.target.closest('[data-version]');
    if (v) return onVersion(v.dataset.version);
    const tip = e.target.closest('[data-tip]');
    if (!tip) return;
    scrollTo(tip.dataset.tip);
    if (onBranch) onBranch(tip.dataset.branch);
    else onCommit(tip.dataset.tip);
  });
  let searchTimer = null;
  q('.tl-search').addEventListener('input', e => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { filter.q = e.target.value; applyFilter(); }, 120); });
  q('.tl-author').addEventListener('change', e => { filter.author = e.target.value; applyFilter(); });
  q('.tl-path').addEventListener('click', () => { filter.path = null; applyFilter(); });
  q('.tl-range').addEventListener('click', () => { filter.from = filter.to = 0; applyFilter(); });
  new ResizeObserver(() => { if (repo && !el.hidden) { paintChart(); paintRows(true); } }).observe(el);

  return {
    setRepo(next) {
      repo = next;
      lanes = layoutLanes(repo.commits);
      rows = lanes.rows;
      selected = null;
      filter = { q: '', author: '', path: null, from: 0, to: 0 };
      q('.tl-search').value = '';
      const s = repo.stats;
      q('.tl-stats').textContent = s.commits ? `${plural(s.commits, 'commit')} · ${plural(s.branches + s.remotes, 'branch', 'branches')} · ${plural(s.tags, 'tag')} · ${plural(s.allContributors, 'person', 'people')} · ${day(s.firstTs)} → ${day(s.lastTs)}` : 'No Git history for this folder.';
      q('.tl-author').innerHTML = `<option value="">Everyone</option>${repo.contributors.slice(0, 200).map((c, i) => `<option value="${i}">${esc(c.name)} (${c.commits})</option>`).join('')}`;
      sideLists();
      applyFilter();
      requestAnimationFrame(() => { paintChart(); paintRows(true); });
    },
    setPath(path) { filter.path = path; applyFilter(); },
    select(sha) { if (repo && sha !== selected) scrollTo(sha); },
    shown() { if (repo) { paintChart(); paintRows(true); } },
    focusSearch() { q('.tl-search').focus(); },
  };
}
