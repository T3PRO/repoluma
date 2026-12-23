// Repository sidebar: identity, health gauge, key numbers, languages, file search, modules and local changes.
import { esc, fuzzyScore } from '../model.js';
import { num, ago, plural, shortSha } from './format.js';

const RING = 2 * Math.PI * 60; // circumference of the gauge's progress ring (r = 60)
const GAUGE = `<div class="progress" role="img" aria-label="Repository health">
  <svg class="g-ticks fx-spin-slow" viewBox="0 0 160 160" aria-hidden="true"><circle cx="80" cy="80" r="76"/></svg>
  <svg class="g-main" viewBox="0 0 160 160" aria-hidden="true"><circle class="g-ring" cx="80" cy="80" r="68"/><circle class="ring-bg" cx="80" cy="80" r="60"/><circle class="ring-fg" cx="80" cy="80" r="60"/><circle class="g-core" cx="80" cy="80" r="40"/></svg>
  <svg class="g-seg fx-spin-rev" viewBox="0 0 160 160" aria-hidden="true"><circle cx="80" cy="80" r="49"/></svg>
  <div class="ring-label"><b class="ring-pct">—</b><small class="ring-count">HEALTH</small></div>
</div>`;
const STATUS = { M: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', '?': 'untracked', U: 'conflict' };

export function createCodeHud(el, { onPick, onTopic, onOverview, onSearch, onChangeClick, onCodeSearch }) {
  let repo = null, results = [], mode = 'files';

  function search(q) {
    const files = repo ? repo.nodes.filter(n => n.id !== '#root') : [];
    if (!q.trim()) { results = []; onSearch?.([]); return paintResults(); }
    const scored = files.map(n => ({ n, s: Math.max(fuzzyScore(q, n.title) + 200, fuzzyScore(q, n.path)) })).filter(r => r.s > 0)
      .sort((a, b) => b.s - a.s || a.n.path.length - b.n.path.length);
    results = scored.slice(0, 14).map(r => r.n);
    onSearch?.(scored.slice(0, 400).map(r => r.n.id));
    paintResults();
  }

  function paintResults() {
    const list = el.querySelector('#results');
    if (list) list.innerHTML = results.map(n => `<li><button data-pick="${esc(n.id)}"><span>${n.kind === 'dir' ? '▸ ' : ''}${esc(n.title)}</span><small>${esc(n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : 'top level')}</small></button></li>`).join('');
  }

  function render() {
    const s = repo.stats, src = repo.source;
    const head = repo.head;
    const where = src.remote || src.input;
    const total = repo.languages.reduce((a, l) => a + l.loc, 0) || 1;
    const langs = repo.languages.filter(l => l.loc > 0);
    const modules = repo.nodes.filter(n => n.parentId === '#root');
    const changes = repo.changes || [];
    el.innerHTML = `
      <h3>REPOSITORY</h3>
      <div class="repo-id">
        <div class="repo-name" title="${esc(repo.name)}">${esc(repo.name)}</div>
        <div class="repo-src" title="${esc(where)}">${src.kind === 'remote' ? '☁ ' : '⌂ '}${esc(where)}</div>
        ${head ? `<div class="repo-head"><span class="chip branch" title="Checked-out branch">⎇ ${esc(head.branch || 'detached')}</span><span class="chip sha" title="${esc(head.sha)}">${shortSha(head.sha)}</span><span class="muted">${ago(head.t)}</span></div>
        <div class="repo-subject" title="${esc(head.subject)}">${esc(head.subject)}</div>` : `<div class="repo-head"><span class="chip">NO GIT HISTORY</span></div>`}
      </div>
      ${GAUGE}
      <ul id="counts">
        <li style="--c:var(--accent)" title="Files (generated or vendored files included)"><i></i>FILES<b>${num(s.files)}</b></li>
        <li style="--c:#7fe08a" title="Lines of code, without blank lines and generated files"><i></i>LOC<b>${num(s.loc)}</b></li>
        <li style="--c:#ffc65c" title="Commits read from history"><i></i>COMMITS<b>${num(s.commits)}</b></li>
        <li style="--c:#c9a6ff" title="People who committed to this branch"><i></i>PEOPLE<b>${num(s.contributors)}</b></li>
      </ul>
      ${langs.length ? `<h3>LANGUAGES</h3>
      <div class="langbar" aria-hidden="true">${langs.slice(0, 10).map(l => `<i style="--c:${l.color};flex:${l.loc}" title="${esc(l.name)} ${Math.round((l.loc / total) * 100)}%"></i>`).join('')}</div>
      <ul class="langlist">${langs.slice(0, 5).map(l => `<li><i style="--c:${l.color}"></i>${esc(l.name)}<b>${l.loc / total < 0.001 ? '<0.1' : Math.round((l.loc / total) * 1000) / 10}%</b></li>`).join('')}</ul>` : ''}
      <div class="search-box"><input id="search" type="search" aria-label="Search files and folders" placeholder="FIND FILES   /" autocomplete="off" spellcheck="false"></div>
      <div class="seg search-mode" role="radiogroup" aria-label="Search in"><button role="radio" data-mode="files" aria-checked="true" title="Search file and folder names">FILES</button><button role="radio" data-mode="code" aria-checked="false" title="Search inside the code (Enter to run)">CODE</button></div>
      <ul id="results"></ul>
      <h3>MODULES</h3>
      <button id="btn-overview" class="link">Whole repository</button>
      <ul id="legend">${modules.map(n => `<li><button data-topic="${esc(n.id)}" aria-pressed="false" style="--topic:${n.topicColor}" title="${esc(n.kind === 'dir' ? `Health ${n.health}${n.healthNotes?.length ? ` · ${n.healthNotes.join(', ')}` : ''}` : n.path)}"><i></i><span>${esc(n.title)}${n.kind === 'dir' ? '/' : ''}</span><span class="lv">${n.kind === 'dir' ? n.health : ''}</span><span class="bar"><b style="width:${n.kind === 'dir' ? Math.round(((n.health - 15) / 85) * 100) : 0}%"></b></span></button></li>`).join('')}</ul>
      ${changes.length ? `<h3>LOCAL CHANGES</h3><ul class="changes">${changes.slice(0, 30).map(c => `<li><button data-change="${esc(c.path)}" title="${STATUS[(c.x.trim() || c.y.trim() || '?')[0]] || 'changed'}"><code>${esc((c.x + c.y).replace(/ /g, '·'))}</code><span>${esc(c.path)}</span></button></li>`).join('')}</ul>${changes.length > 30 ? `<p class="muted small">…and ${changes.length - 30} more</p>` : ''}` : ''}
      ${repo.notices.length ? `<div class="notices">${repo.notices.map(n => `<p>⚠ ${esc(n)}</p>`).join('')}</div>` : ''}`;
    const score = repo.health.score;
    el.querySelector('.ring-fg').style.strokeDasharray = `${(RING * score) / 100} ${RING}`;
    el.querySelector('.ring-pct').textContent = score;
    el.querySelector('.ring-count').textContent = repo.health.notes.length ? repo.health.notes[0].toUpperCase() : 'HEALTH · STABLE';
    el.querySelector('.progress').title = `Health ${score}/100${repo.health.notes.length ? ` — ${repo.health.notes.join(', ')}` : ''}`;
    const input = el.querySelector('#search');
    input.oninput = () => { if (mode === 'files') search(input.value); };
    input.onkeydown = e => {
      if (e.key !== 'Enter') return;
      if (mode === 'code') { if (input.value.trim()) onCodeSearch?.(input.value); }
      else if (results[0]) onPick(results[0].id);
    };
    setMode(mode);
  }

  function setMode(next) {
    mode = next;
    const input = el.querySelector('#search');
    el.querySelectorAll('.search-mode [data-mode]').forEach(b => b.setAttribute('aria-checked', b.dataset.mode === mode));
    input.placeholder = mode === 'code' ? 'SEARCH IN CODE · ENTER' : 'FIND FILES   /';
    input.setAttribute('aria-label', mode === 'code' ? 'Search inside the code' : 'Search files and folders');
    if (mode === 'code') { results = []; paintResults(); onSearch?.([]); }
    else search(input.value);
  }

  el.addEventListener('click', e => {
    const pick = e.target.closest('[data-pick]');
    if (pick) return onPick(pick.dataset.pick);
    const topic = e.target.closest('[data-topic]');
    if (topic) return onTopic(topic.dataset.topic);
    const change = e.target.closest('[data-change]');
    if (change) return onChangeClick?.(change.dataset.change);
    const m = e.target.closest('.search-mode [data-mode]');
    if (m) { setMode(m.dataset.mode); return el.querySelector('#search').focus(); }
    if (e.target.closest('#btn-overview')) onOverview();
  });

  return {
    setRepo(next) { repo = next; results = []; render(); },
    focusSearch(codeMode) { if (codeMode !== undefined && repo) setMode(codeMode ? 'code' : 'files'); const i = el.querySelector('#search'); i?.focus(); i?.select(); },
    clearSearch() { const i = el.querySelector('#search'); if (i) { i.value = ''; search(''); } },
    hasSearch: () => !!el.querySelector('#search')?.value,
  };
}
