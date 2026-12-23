// Top bar, banners, empty state and the left HUD: format and facts, reactor gauge, status counts, search, topic levels, orphans.
import { HALO_COLORS, esc, haloCounts, orphanList, progress, searchNodes, topicColors, branchStats, subtreeIds, readingMinutes, nodePath } from './model.js';
import { FORMATS, CODE, badgeOf } from '../docs/formats.js';

const $ = id => document.getElementById(id);
const FORMAT = Object.fromEntries([...FORMATS, CODE].map(f => [f.id, { short: f.short, color: f.color, label: f.label,
  topics: { sheet: 'SHEETS', csv: 'COLUMNS', code: 'PARTS' }[f.id] || 'TOPICS', search: `SEARCH ${{ sheet: 'COLUMNS', csv: 'COLUMNS', code: 'PARTS' }[f.id] || 'SECTIONS'}   /` }]));
const n0 = v => Number(v || 0).toLocaleString('en');

// One line under the title: what kind of document and how big it is.
function metaLine(doc) {
  const m = doc.meta || {};
  const words = doc.nodes.reduce((sum, n) => sum + (n.words || 0), 0);
  const read = `${n0(words)} WORDS · ${readingMinutes(words)} MIN READ`;
  if (doc.format === 'pdf') return `PDF · ${n0(m.pages)} PAGE${m.pages === 1 ? '' : 'S'} · ${read}`;
  if (doc.format === 'docx') return `WORD · ${doc.nodes.length} SECTIONS · ${read}`;
  if (doc.format === 'sheet') return `WORKBOOK · ${n0(m.sheets)} SHEETS · ${n0(m.tables)} TABLES`;
  if (doc.format === 'csv') return `CSV · ${n0(m.rows)} ROWS · ${n0(m.columns)} COLUMNS`;
  if (m.kind === 'log') return `LOG · ${n0(m.entries)} ENTRIES`;
  if (doc.format === 'code') return `${m.lang} · ${n0(m.lines)} LINE${m.lines === 1 ? '' : 'S'}${m.sections ? ` · ${n0(m.sections)} ${m.sections === 1 ? String(m.unit).replace(/S$/, '') : m.unit}` : ''}`.toUpperCase();
  return `${doc.nodes.length} SECTIONS · ${read}`;
}

// Short facts about the file: author, dates, structure, encodings, data quality.
function factsHtml(doc) {
  const m = doc.meta || {};
  const day = v => (v ? String(v).slice(0, 10) : null);
  const rows = [];
  const add = (k, v) => { if (v !== null && v !== undefined && v !== '') rows.push([k, v]); };
  if (doc.format === 'pdf') { add('AUTHOR', m.author); add('CREATED', day(m.created)); add('STRUCTURE', m.structure ? String(m.structure).toUpperCase() : null); add('MADE WITH', m.producer || m.creator); }
  else if (doc.format === 'docx') { add('AUTHOR', m.author); add('EDITED BY', m.lastAuthor); add('MODIFIED', day(m.modified)); add('COMMENTS', m.comments ? n0(m.comments) : null); }
  else if (doc.format === 'sheet') {
    add('AUTHOR', m.author); add('MODIFIED', day(m.modified));
    const q = doc.nodes.filter(n => n.quality).map(n => n.quality.score);
    add('QUALITY', q.length ? `${Math.round(q.reduce((a, b) => a + b, 0) / q.length)} / 100` : null);
    add('PERSONAL DATA', n0(doc.nodes.filter(n => n.profile?.pii).length) + ' COLUMNS');
  } else if (doc.format === 'csv') {
    add('DELIMITER', m.delimiter === ',' ? 'COMMA' : m.delimiter === ';' ? 'SEMICOLON' : m.delimiter === '|' ? 'PIPE' : String(m.delimiter || '').toUpperCase());
    add('ENCODING', m.encoding); add('QUALITY', doc.nodes[0]?.quality ? `${doc.nodes[0].quality.score} / 100` : null);
    add('PERSONAL DATA', n0(doc.nodes.filter(n => n.profile?.pii).length) + ' COLUMNS');
  } else if (m.kind === 'log') {
    for (const [lv, c] of Object.entries(m.levels || {})) add(lv, n0(c));
  } else if (doc.format === 'code') {
    add('LINE BREAKS', m.formatted ? 'ADDED (THE FILE HAS NONE)' : null);
    add('NOT VALID', m.invalid ? `LINE ${n0(m.invalid.line)}` : null);
  } else if (m.style && m.style !== 'markdown') add('HEADINGS', m.style === 'parts' ? 'NONE (SPLIT INTO PARTS)' : String(m.style).toUpperCase());
  return rows.length ? `<dl class="facts">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '';
}
const RING = 2 * Math.PI * 60; // circumference of the gauge's progress ring (r = 60)

export function createHud({ onOpen, onAnalyze, onStop, onPick, onTopic, onOrphans, onSearch }) {
  let nodes = [];
  let state = null;
  let results = [];
  let timer = null;
  let last = null; // the document's last status
  let ai = null; // the AI assistant's last status

  $('btn-open').onclick = onOpen;
  $('btn-open-empty').onclick = onOpen;
  $('btn-reanalyze').onclick = onAnalyze;
  $('btn-stop').onclick = () => { $('btn-stop').disabled = true; onStop?.(); };
  $('search').oninput = search;
  $('search').onkeydown = e => e.key === 'Enter' && results[0] && onPick(results[0].id);
  $('results').onclick = e => {
    const b = e.target.closest('[data-pick]');
    if (b) onPick(b.dataset.pick);
  };
  $('legend').onclick = e => {
    const b = e.target.closest('[data-topic]');
    if (b) onTopic(b.dataset.topic);
  };

  const tick = () => { $('clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); };
  tick();
  setInterval(tick, 1000);

  function banner(kind, text, retry) {
    if ([...$('banners').children].some(b => b.dataset.text === text)) return;
    const b = document.createElement('div');
    b.className = `banner banner-${kind}`;
    b.dataset.text = text;
    b.innerHTML = `<span>${esc(text)}</span>${retry ? '<button data-retry>RETRY</button>' : ''}<button title="Dismiss" aria-label="Dismiss">×</button>`;
    b.onclick = e => {
      if (!e.target.closest('button')) return;
      if (e.target.hasAttribute('data-retry')) onAnalyze();
      b.remove();
    };
    $('banners').append(b);
  }

  function search() {
    const q = $('search').value;
    results = searchNodes(nodes, q);
    $('results').innerHTML = results.map(n => {
      const where = nodePath(nodes, n.id).slice(1, -1).join(' › ');
      return `<li><button data-pick="${esc(n.id)}">${esc(n.title)}${where ? `<small>${esc(where)}</small>` : ''}</button></li>`;
    }).join('');
    onSearch?.(q.trim() ? searchNodes(nodes, q, 500).map(n => n.id) : []);
  }

  function renderLegend() {
    const colors = topicColors(nodes);
    const pressed = $('legend').querySelector('[aria-pressed="true"]')?.dataset.topic;
    $('legend').innerHTML = nodes
      .filter(n => n.parentId === '#root')
      .map(n => {
        const s = branchStats(state, subtreeIds(nodes, n.id));
        return `<li><button data-topic="${esc(n.id)}" aria-pressed="${pressed === n.id}" style="--topic:${colors[n.id]}" title="Skill level ${s.level} · ${s.answered}/${s.questions} answered"><i></i><span>${esc(n.title)}</span><span class="lv">${s.level}</span><span class="bar"><b style="width:${(s.completion * 100).toFixed(1)}%"></b></span></button></li>`;
      })
      .join('');
  }

  function renderStats() {
    const ids = nodes.map(n => n.id);
    const { done, total } = progress(state, ids);
    const pct = total ? Math.round((done / total) * 100) : 0;
    $('ring-fg').style.strokeDasharray = `${(RING * pct) / 100} ${RING}`;
    $('ring-pct').textContent = `${pct}%`;
    $('ring-count').textContent = `${done} / ${total} ANSWERED`;
    const c = haloCounts(state, ids);
    $('counts').innerHTML = [['red', 'OPEN'], ['amber', 'ACTIVE'], ['green', 'DONE'], ['grey', 'NEW']]
      .map(([k, label]) => `<li title="${{ red: 'Open', amber: 'In progress', green: 'Done', grey: 'Not analyzed' }[k]}" style="--c:${HALO_COLORS[k]}"><i></i>${label}<b>${c[k]}</b></li>`)
      .join('');
    const orphans = orphanList(state, ids);
    $('orphans').hidden = !orphans.length;
    $('orphans').textContent = `${orphans.reduce((sum, o) => sum + o.questions.length, 0)} answers from removed sections`;
    $('orphans').onclick = () => onOrphans(orphans);
  }

  function paintStatus() {
    const s = last || {};
    const on = !!(ai?.enabled && ai.active);
    $('analyzing').hidden = !s.running;
    $('loading').hidden = !s.loading;
    if (s.loading) $('loading-text').textContent = s.loading.total ? `READING ${s.loading.done} / ${s.loading.total} ${String(s.loading.unit || '').toUpperCase()}` : (s.loading.label || 'READING').toUpperCase();
    if (s.running) {
      $('analyzing-text').textContent = `ANALYZING${s.by ? ` · ${s.by.split(' · ')[0].toUpperCase()}` : ''}`;
      $('analyzing').title = s.by ? `Analysis by ${s.by}` : 'Analysis';
    }
    const btn = $('btn-reanalyze');
    btn.hidden = s.running || !s.hasDoc || !on;
    btn.textContent = s.analyzed ? 'RE-ANALYZE' : 'ANALYZE';
    btn.title = on ? `${s.analyzed ? 'Analyze again' : 'Analyze'} with ${ai.active.by} (Ctrl+Shift+A)` : 'Turn on AI in Settings to analyze';
    btn.classList.toggle('pulse', on && (!s.analyzed || s.stale));
    $('stale').hidden = !s.stale || s.running;
    const sys = s.running ? ['busy', 'ANALYZING'] : s.loading ? ['busy', 'READING'] : !s.hasDoc ? ['idle', 'STANDBY'] : s.stale ? ['stale', 'OUT OF DATE']
      : s.analyzed ? ['online', 'ONLINE'] : on ? ['local', 'NOT ANALYZED'] : ['idle', 'AI OFF'];
    $('sys').dataset.state = sys[0];
    $('sys-status').textContent = sys[1];
  }

  // Who analyzed the document, and when.
  function paintProvenance() {
    const by = state?.analyzedHash && state.model ? String(state.model) : '';
    const when = state?.analyzedAt ? new Date(state.analyzedAt) : null;
    $('doc-ai').hidden = !by;
    if (!by) return;
    $('doc-ai').textContent = `AI · ${by.toUpperCase()}${when && !Number.isNaN(+when) ? ` · ${when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }).toUpperCase()}` : ''}`;
    $('doc-ai').title = `Analyzed by ${by}${when ? ` on ${when.toLocaleString()}` : ''}`;
  }

  return {
    setDoc(doc) {
      nodes = doc.nodes;
      document.body.classList.add('has-doc');
      const fmtInfo = { ...(FORMAT[doc.format] || FORMAT.md), ...(doc.format === 'code' ? badgeOf(doc.path) : {}) };
      $('file-name').textContent = doc.name || doc.path.split('/').pop();
      $('file-name').title = doc.path;
      $('file-format').hidden = false;
      $('file-format').textContent = fmtInfo.short;
      $('file-format').style.setProperty('--c', fmtInfo.color);
      $('doc-title').textContent = nodes[0].title;
      $('doc-meta').textContent = metaLine(doc);
      $('doc-facts').innerHTML = factsHtml(doc);
      $('topics-title').textContent = fmtInfo.topics;
      $('search').placeholder = fmtInfo.search;
      if (doc.warning) banner('info', doc.warning, false);
      renderLegend();
      renderStats();
      search();
    },
    setState(next) {
      state = next;
      renderStats();
      renderLegend();
      paintProvenance();
    },
    setStatus(s) {
      const wasRunning = !!last?.running;
      last = s;
      paintStatus();
      clearInterval(timer);
      if (s.running) {
        if (!wasRunning) $('btn-stop').disabled = false;
        document.querySelectorAll('.banner-error').forEach(b => b.remove());
        const tickElapsed = () => ($('elapsed').textContent = Math.floor((Date.now() - s.startedAt) / 1000));
        tickElapsed();
        timer = setInterval(tickElapsed, 1000);
      }
      if (s.error) banner('error', s.error, s.hasDoc);
      if (s.notice) banner('info', s.notice, false);
    },
    // AI on or off and the tool in use change the ANALYZE button, the status words and the reader's hints.
    setAi(next) {
      ai = next;
      if (!ai?.enabled) document.querySelectorAll('.banner-error').forEach(b => b.remove()); // analysis errors only
      paintStatus();
    },
    notice(text) { banner('info', text, false); },
    focusSearch() {
      $('search').focus();
      $('search').select();
    },
    clearSearch() {
      $('search').value = '';
      search();
    },
  };
}
