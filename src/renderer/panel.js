// Right-hand reader for one node: breadcrumb, summary, the node's own view, questions to tick and answer, reviewed flag,
// related nodes and previous/next. The own view follows the format: text (Markdown, plain text, Word, PDF with its
// pages), numbered source lines (SQL, data and code files), a column profile, or a table with its data grid.
import { entryOf, esc, haloState, openCount, relatedLinks, readingMinutes, neighbors } from './model.js';
import { renderBody } from './markdown.js';
import { createGrid } from './grid.js';
import { mountSource } from './sourceview.js';

const STATUS_LABEL = { clear: 'CLEAR', open: 'OPEN', risk: 'RISK' };
const TAG = { column: 'COLUMN PROFILE', sheet: 'SHEET', table: 'TABLE', workbook: 'WORKBOOK' };
const fmt = n => Number(n || 0).toLocaleString('en');
const compact = v => {
  if (v === null || v === undefined) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2).replace(/\.?0+$/, '')}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2).replace(/\.?0+$/, '')}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(v * 1000) / 1000);
};
const day = t => new Date(t).toISOString().slice(0, 10);
const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '0%');

function badge(entry) {
  const h = haloState(entry);
  const text = { grey: 'NOT ANALYZED', red: `${openCount(entry)} OPEN`, amber: `${openCount(entry)} OPEN`, green: entry?.reviewed ? 'REVIEWED' : 'DONE' }[h];
  return `<span class="badge badge-${h}">${text}</span>`;
}

const questionsHtml = entry =>
  !entry?.questions?.length
    ? ''
    : `<h3>QUESTIONS</h3><ol class="questions">${entry.questions
        .map(
          q => `<li class="q q-${esc(q.kind)}${q.done ? ' done' : ''}" data-q="${esc(q.id)}">
            <label><input type="checkbox" data-act="done"${q.done ? ' checked' : ''}><span class="kind">${esc(q.kind).toUpperCase()}</span><span class="qtext">${esc(q.text)}</span></label>
            ${q.why ? `<p class="why">${esc(q.why)}</p>` : ''}
            <textarea data-act="answer" rows="2" placeholder="Answer or decision…">${esc(q.answer)}</textarea>
          </li>`,
        )
        .join('')}</ol>`;

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;left:-9999px';
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}

// ── Column profiles ──
function histogramSvg(hist) {
  if (!hist?.counts?.length) return '';
  const W = 320, H = 70, n = hist.counts.length, max = Math.max(...hist.counts) || 1;
  const bw = W / n;
  const bars = hist.counts.map((c, i) => `<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - (c / max) * (H - 4)).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${((c / max) * (H - 4)).toFixed(1)}"><title>${fmt(c)}</title></rect>`).join('');
  const label = v => (hist.time ? day(v) : compact(v));
  return `<figure class="hist"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Distribution">${bars}</svg><figcaption><span>${label(hist.min)}</span><span>${label(hist.max)}</span></figcaption></figure>`;
}

const FLAG = { pii: 'flag-pii', warn: 'flag-warn', info: 'flag-info', good: 'flag-good' };
function profileHtml(p) {
  const grid = (items) => `<div class="stat-grid">${items.filter(Boolean).map(([k, v, t = '']) => `<div title="${esc(t)}"><small>${k}</small><b>${v}</b></div>`).join('')}</div>`;
  const filledPct = p.count ? p.filled / p.count : 0;
  const top = p.top?.length && !p.unique ? `<h3>MOST COMMON</h3><ul class="topvals">${p.top.map(([v, c]) => `<li><span class="tv-name" title="${esc(v)}">${esc(v || '(empty)')}</span><span class="tv-val">${fmt(c)} · ${pct(c, p.filled)}</span><span class="bar"><b style="width:${Math.max(2, Math.round((c / (p.top[0][1] || 1)) * 100))}%"></b></span></li>`).join('')}</ul>` : '';
  return `<div class="prof">
    <div class="prof-type"><span class="chip fam-${esc(p.family)}">${esc(p.label.toUpperCase())}</span>${p.type !== 'mixed' && p.share < 1 ? `<span class="muted">${pct(p.share, 1)} of values</span>` : ''}${p.pii ? `<span class="chip flag-pii" title="May hold personal data">PERSONAL DATA</span>` : ''}</div>
    <div class="fill"><div class="fill-bar"><b style="width:${(filledPct * 100).toFixed(1)}%"></b></div><span>${pct(p.filled, p.count)} FILLED · ${fmt(p.empty)} EMPTY</span></div>
    ${grid([['ROWS', fmt(p.count)], ['DISTINCT', `${p.distinctCapped ? '>' : ''}${fmt(p.distinct)}`, p.unique ? 'Every value is different' : ''], ['UNIQUE', p.unique ? 'YES' : 'NO'],
      p.stats && ['MIN', compact(p.stats.min)], p.stats && ['MAX', compact(p.stats.max)], p.stats && ['MEAN', compact(p.stats.mean)], p.stats && ['MEDIAN', compact(p.stats.median)],
      p.stats && ['STD DEV', compact(p.stats.std)], p.stats && ['SUM', compact(p.stats.sum)], p.stats && ['ZEROS', fmt(p.stats.zeros)], p.stats && ['NEGATIVE', fmt(p.stats.negatives)],
      p.dates && ['FROM', day(p.dates.min)], p.dates && ['TO', day(p.dates.max)], p.dates && ['SPAN', `${fmt(Math.round(p.dates.span / 86400000))} days`],
      !p.stats && !p.dates && p.length && ['LENGTH', `${p.length.min}–${p.length.max}`, `Average ${p.length.mean} characters`]])}
    ${p.hist ? `<h3>DISTRIBUTION</h3>${histogramSvg(p.hist)}` : ''}
    ${top}
    ${p.flags.length ? `<h3>NOTES</h3><ul class="flags">${p.flags.map(f => `<li class="${FLAG[f.level] || 'flag-info'}">${esc(f.text)}</li>`).join('')}</ul>` : ''}
    ${p.unique && p.sample?.length ? `<h3>EXAMPLES</h3><div class="chips">${p.sample.map(v => `<span class="chip">${esc(v)}</span>`).join('')}</div>` : ''}
  </div>`;
}

function qualityHtml(q) {
  if (!q) return '';
  const tone = q.score >= 85 ? 'green' : q.score >= 60 ? 'amber' : 'red';
  return `<div class="quality q-${tone}"><div class="q-score"><b>${q.score}</b><small>QUALITY</small></div><ul>${q.notes.length ? q.notes.map(t => `<li>${esc(t)}</li>`).join('') : '<li>No problems found.</li>'}</ul></div>`;
}

export function createPanel(el, { api, onFly, onBranch, onClose, onChange, onReadSize, aiInfo = () => null, onAiSettings }) {
  const shell = el.parentElement;
  let nodes = [];
  let state = null;
  let openId = null;
  let doc = { format: 'md', meta: {}, links: [], path: '' };
  let grid = null, pdf = null, src = null, pagesMode = false;
  const byId = id => nodes.find(n => n.id === id);
  const links = () => ({ links: [...(doc.links || []), ...(state?.links || [])] });

  function teardown() {
    grid?.destroy(); grid = null;
    pdf?.destroy(); pdf = null;
    src?.destroy(); src = null;
  }

  function metaLine(n) {
    const parts = [];
    if (n.kind === 'column') parts.push(`${fmt(n.profile.count)} ROWS`, `${fmt(n.profile.distinct)} DISTINCT`);
    else if (n.table && n.tag) parts.push(n.tag);
    else if (n.kind === 'workbook') parts.push(n.tag || '');
    else if (n.render === 'code') parts.push(n.lineEnd > n.lineStart ? `LINES ${fmt(n.lineStart)}–${fmt(n.lineEnd)}` : `LINE ${fmt(n.lineStart)}`, n.tag);
    else {
      parts.push(`~${readingMinutes(n.words) || 1} MIN`, `${fmt(n.words)} WORDS`);
      if (n.loc) parts.push(n.loc.toUpperCase());
      else if (n.lineEnd >= n.lineStart && n.lineStart) parts.push(`L${n.lineStart}–${n.lineEnd}`);
    }
    return parts.filter(Boolean).map(p => `<span class="sep">/</span><span>${esc(p)}</span>`).join('');
  }

  function ownView(n) {
    if (n.kind === 'column') {
      return `${profileHtml(n.profile)}<h3>DATA · ${esc(n.title.toUpperCase())}</h3><div class="grid-host" data-table="${esc(n.table)}" data-col="${n.col}"></div>`;
    }
    if (n.table) {
      const cols = nodes.filter(c => c.parentId === n.id && c.kind === 'column');
      return `${qualityHtml(n.quality)}
        ${cols.length ? `<h3>COLUMNS · ${cols.length}</h3><ul class="colchips">${cols.map(c => `<li><button data-fly="${esc(c.id)}" title="${esc(c.profile.label)}${c.profile.pii ? ` · ${esc(c.profile.pii)}` : ''}"><i class="fam fam-${esc(c.profile.family)}"></i><span>${esc(c.title)}</span><small>${esc(c.profile.label)}</small><span class="mini-fill"><b style="width:${c.profile.count ? Math.round((c.profile.filled / c.profile.count) * 100) : 0}%"></b></span>${c.profile.pii ? '<em>PII</em>' : ''}</button></li>`).join('')}</ul>` : ''}
        <h3>DATA</h3><div class="grid-host" data-table="${esc(n.table)}"></div>`;
    }
    if (n.kind === 'workbook') {
      const sheets = nodes.filter(c => c.parentId === n.id);
      return `<h3>SHEETS · ${sheets.length}</h3><ul class="related">${sheets.map(s => `<li><button data-fly="${esc(s.id)}"><span>${esc(s.title)}${s.hidden ? ' <em class="muted">(hidden)</em>' : ''}</span><span class="muted">${esc(s.tag || '')}</span></button></li>`).join('')}</ul>
        ${doc.meta?.names?.length ? `<h3>NAMED RANGES</h3><ul class="flags">${doc.meta.names.slice(0, 20).map(x => `<li class="flag-info"><b>${esc(x.name)}</b> = ${esc(x.ref)}</li>`).join('')}</ul>` : ''}`;
    }
    if (n.render === 'code') return '<details class="source" open><summary>SOURCE</summary><div class="src-host"></div></details>';
    const comments = n.comments?.length ? `<h3>REVIEW COMMENTS · ${n.comments.length}</h3><ul class="comments">${n.comments.map(c => `<li><b>${esc(c.author)}</b>${c.date ? `<small>${esc(c.date.slice(0, 10))}</small>` : ''}<p>${esc(c.text)}</p></li>`).join('')}</ul>` : '';
    const pages = doc.format === 'pdf' && n.pages;
    const body = n.render === 'html' ? (n.html || '') : n.body;
    const label = doc.format === 'pdf' ? 'TEXT' : 'SOURCE';
    return `${comments}${pages ? `<div class="code-tabs src-tabs" role="tablist"><button data-src="text" aria-pressed="${!pagesMode}">TEXT</button><button data-src="pages" aria-pressed="${pagesMode}" title="The real pages of this section">PAGES ${esc(n.pages[0] === n.pages[1] ? String(n.pages[0]) : `${n.pages[0]}–${n.pages[1]}`)}</button></div>` : ''}
      <div class="src-body"${pagesMode && pages ? ' hidden' : ''}>${body && String(body).trim() ? `<details class="source" open><summary>${label} · ${fmt(n.words)} WORDS</summary><div class="md${n.render === 'text' ? ' plain' : ''}">${renderBody(n)}</div></details>` : '<p class="muted">No text in this section.</p>'}</div>
      ${pages ? `<div class="pdf-pages"${pagesMode ? '' : ' hidden'}></div>` : ''}`;
  }

  function mountViews(n) {
    for (const host of el.querySelectorAll('.grid-host')) {
      const col = host.dataset.col !== undefined ? Number(host.dataset.col) : null;
      grid = createGrid(host, { load: o => api.docRows(host.dataset.table, o), focusCol: col, height: shell.classList.contains('wide') ? Math.max(320, window.innerHeight - 420) : 380 });
    }
    if (pagesMode && n.pages && doc.format === 'pdf') showPages(n);
    const host = el.querySelector('.src-host');
    if (host) src = mountSource(host, { node: n, kids: nodes.filter(c => c.parentId === n.id), lang: doc.meta?.hl, highlighter: () => import('./highlight.js') });
  }

  async function showPages(n) {
    const box = el.querySelector('.pdf-pages');
    if (!box || pdf) return;
    try {
      const mod = await import('./pdfview.js');
      if (openId !== n.id || !box.isConnected) return;
      pdf = mod.create(box, { key: doc.path, getBytes: () => api.docBytes(), pages: n.pages });
    } catch (e) {
      box.innerHTML = `<p class="warn">Pages are not available (${esc(e.message)}).</p>`;
    }
  }

  // What to do when a node has no analysis yet: analyze with the AI in use, or turn on AI first.
  function hint(textual) {
    const ai = aiInfo();
    const what = textual ? 'a summary, questions and related sections' : 'a summary, questions and related items';
    if (ai?.on) return `<p class="summary muted">${textual ? 'Read the section below. ' : ''}Press ANALYZE to add ${what} (${esc(ai.by)}).</p>`;
    return `<div class="summary muted ai-off-hint"><p>${textual ? 'Read the section below. ' : ''}AI is off: turn it on to add ${what}.</p><button data-act="ai-settings">TURN ON AI</button></div>`;
  }

  function render(resetScroll) {
    const n = byId(openId);
    if (!n) return hide();
    teardown();
    const e = entryOf(state, n.id);
    const related = relatedLinks(links(), n.id).filter(r => byId(r.id));
    const chain = [];
    for (let p = byId(n.parentId); p; p = byId(p.parentId)) chain.unshift(p);
    const kids = n.kind === 'sheet' || n.kind === 'table' || (n.id === '#root' && n.table) ? [] : nodes.filter(c => c.parentId === n.id);
    const { prev, next } = neighbors(nodes, n.id);
    const wide = shell.classList.contains('wide');
    const textual = !n.kind || n.kind === 'section';
    const tag = TAG[n.kind] || (n.id === '#root' && n.table ? 'DATA FILE' : n.render === 'code' ? 'SOURCE READER' : 'SECTION READER');
    const scrollTop = el.scrollTop;
    el.innerHTML = `
      <div class="reader-toolbar"><span class="tag">${tag}</span>
        ${textual ? '<button data-act="smaller" title="Smaller reading text" aria-label="Smaller reading text">A−</button><button data-act="larger" title="Larger reading text" aria-label="Larger reading text">A+</button>' : ''}
        <button data-act="copy" title="Copy this ${textual ? 'section' : 'profile'} as text">COPY</button>
        <button data-act="wide" aria-pressed="${wide}" title="Expand or restore the reading panel">${wide ? 'RESTORE' : 'EXPAND'}</button>
        <button class="close" data-act="close" title="Close (Esc)" aria-label="Close the reader">×</button></div>
      <nav class="crumbs" aria-label="Path">${chain.map(p => `<button data-fly="${esc(p.id)}">${esc(p.title)}</button><i>›</i>`).join('')}<span>${esc(n.title)}</span></nav>
      <h2>${esc(n.title)}${e?.status === 'risk' ? ' <span class="warn" title="Serious risk">⚠</span>' : ''}</h2>
      <div class="meta"><span class="badge-slot">${badge(e)}</span>${e?.status ? `<span class="status">${STATUS_LABEL[e.status] || ''}</span>` : ''}${metaLine(n)}</div>
      ${e?.summary ? `<p class="summary">${esc(e.summary)}</p>` : e?.status ? '' : hint(textual)}
      ${n.childCount || nodes.some(c => c.parentId === n.id) ? '<button data-act="branch" class="link">Isolate this branch ↗</button>' : ''}
      ${ownView(n)}
      ${questionsHtml(e)}
      ${kids.length ? `<h3>${n.kind === 'workbook' ? 'CONTENTS' : n.render === 'code' ? 'PARTS' : 'CHILD SECTIONS'}</h3><ul class="related">${kids.map(c => `<li><button data-fly="${esc(c.id)}"><span>${esc(c.title)}</span><span class="muted">→</span></button></li>`).join('')}</ul>` : ''}
      <label class="reviewed"><input type="checkbox" data-act="reviewed"${e?.reviewed ? ' checked' : ''}> MARK REVIEWED</label>
      ${related.length ? `<h3>RELATED</h3><ul class="related">${related.map(r => `<li><button data-fly="${esc(r.id)}"><span>${esc(byId(r.id).title)}</span><span class="muted">↗</span></button><small>${esc(r.reason)}</small></li>`).join('')}</ul>` : ''}
      <nav class="pager" aria-label="Document order">${prev ? `<button data-fly="${esc(prev.id)}" title="Previous ([)"><small>◂ PREVIOUS</small><span>${esc(prev.title)}</span></button>` : '<span></span>'}${next ? `<button data-fly="${esc(next.id)}" title="Next (])"><small>NEXT ▸</small><span>${esc(next.title)}</span></button>` : ''}</nav>`;
    shell.classList.add('open');
    shell.inert = false;
    window.dispatchEvent(new Event('atlas-reader-open'));
    el.scrollTop = resetScroll ? 0 : scrollTop;
    mountViews(n);
  }

  function hide() {
    teardown();
    openId = null;
    shell.classList.remove('open', 'wide');
    shell.inert = true;
    onClose?.();
  }

  el.addEventListener('click', async ev => {
    const t = ev.target.closest('[data-act="close"], [data-act="wide"], [data-act="branch"], [data-act="smaller"], [data-act="larger"], [data-act="copy"], [data-act="ai-settings"], [data-fly], [data-src]');
    if (!t) return;
    if (t.dataset.act === 'ai-settings') onAiSettings?.();
    else if (t.dataset.fly) onFly(t.dataset.fly);
    else if (t.dataset.src) {
      pagesMode = t.dataset.src === 'pages';
      el.querySelectorAll('[data-src]').forEach(b => b.setAttribute('aria-pressed', b.dataset.src === t.dataset.src));
      el.querySelector('.src-body').hidden = pagesMode;
      el.querySelector('.pdf-pages').hidden = !pagesMode;
      if (pagesMode) showPages(byId(openId));
    } else if (t.dataset.act === 'wide') {
      shell.classList.toggle('wide');
      t.textContent = shell.classList.contains('wide') ? 'RESTORE' : 'EXPAND';
      t.setAttribute('aria-pressed', shell.classList.contains('wide'));
      grid?.setHeight(shell.classList.contains('wide') ? Math.max(320, window.innerHeight - 420) : 380);
    }
    else if (t.dataset.act === 'branch') onBranch(openId);
    else if (t.dataset.act === 'smaller' || t.dataset.act === 'larger') onReadSize?.(t.dataset.act === 'larger' ? 1 : -1);
    else if (t.dataset.act === 'copy') {
      const ok = await copyText(byId(openId)?.body || '');
      t.textContent = ok ? 'COPIED ✓' : 'COPY FAILED';
      setTimeout(() => { t.textContent = 'COPY'; }, 1400);
    }
    else hide();
  });

  el.addEventListener('change', ev => {
    const t = ev.target;
    if (!state || !openId) return;
    if (t.dataset.act === 'done') {
      const li = t.closest('.q');
      const q = entryOf(state, openId)?.questions.find(x => x.id === li.dataset.q);
      if (!q) return;
      q.done = t.checked;
      li.classList.toggle('done', q.done);
      api.setQuestion(openId, q.id, { done: q.done });
    } else if (t.dataset.act === 'reviewed') {
      if (!entryOf(state, openId)) state.nodes[openId] = { title: byId(openId).title, summary: '', status: null, reviewed: false, questions: [] };
      entryOf(state, openId).reviewed = t.checked;
      api.setReviewed(openId, t.checked);
    } else {
      return;
    }
    el.querySelector('.badge-slot').innerHTML = badge(entryOf(state, openId));
    onChange();
  });

  el.addEventListener('input', ev => {
    const t = ev.target;
    if (t.dataset.act !== 'answer' || !openId) return;
    const q = entryOf(state, openId)?.questions.find(x => x.id === t.closest('.q').dataset.q);
    if (!q) return;
    q.answer = t.value;
    api.setQuestion(openId, q.id, { answer: q.answer });
  });

  // Typing in an answer must not re-render the reader under the cursor.
  const typing = () => el.contains(document.activeElement) && document.activeElement.matches('textarea, input[type="search"]');

  return {
    show(id) {
      const switching = id !== openId;
      openId = id;
      render(switching);
    },
    hide,
    isOpen: () => shell.classList.contains('open'),
    current: () => openId,
    setDoc(next, { fresh = false, meta = {} } = {}) {
      nodes = next;
      doc = { format: meta.format || 'md', meta: meta.meta || {}, links: meta.links || [], path: meta.path || '' };
      if (fresh) { pagesMode = false; hide(); import('./pdfview.js').then(m => m.forget()).catch(() => {}); }
      else if (openId && !typing()) render(false);
    },
    setState(next) {
      state = next;
      if (openId && !typing()) render(false);
    },
    aiChanged() { if (openId && !typing() && !entryOf(state, openId)?.summary) render(false); },
    showOrphans(list) {
      teardown();
      openId = null;
      el.innerHTML = `<div class="reader-toolbar"><span class="tag">REMOVED SECTIONS</span><button class="close" data-act="close" title="Close (Esc)" aria-label="Close">×</button></div>
        <h2>Answers from removed sections</h2>
        <p class="summary muted">These sections were renamed or removed from the document. Your answers are kept here.</p>
        ${list
          .map(
            o => `<h3>${esc(o.title)}</h3><ol class="questions">${o.questions
              .map(q => `<li class="q q-${esc(q.kind)}${q.done ? ' done' : ''}"><span class="qtext">${esc(q.text)}</span>${q.answer ? `<p class="answer">${esc(q.answer)}</p>` : ''}</li>`)
              .join('')}</ol>`,
          )
          .join('')}`;
      shell.classList.add('open');
      shell.inert = false;
      el.scrollTop = 0;
    },
  };
}
