// Data grid for spreadsheet and CSV tables: virtual scrolling (only visible rows exist in the page), rows fetched
// from the document worker in pages, sorting by a column header, and a text filter across all cells.
import { esc } from './model.js';

const ROW = 27;
const PAGE = 200;
const fmt = n => Number(n || 0).toLocaleString('en');

export function createGrid(host, { load, focusCol = null, height = 420, onRowCount }) {
  let header = [], widths = [], total = 0, all = 0, sort = null, filter = '', token = 0, destroyed = false;
  const pages = new Map(); // page index → rows
  const inflight = new Map();
  host.innerHTML = `<div class="grid-bar"><input type="search" class="grid-filter" placeholder="FILTER ROWS" aria-label="Filter rows" spellcheck="false"><span class="grid-count"></span></div>
    <div class="grid-scroll" tabindex="0" style="height:${height}px"><div class="grid-head"></div><div class="grid-space"><div class="grid-rows"></div></div></div>`;
  const scroll = host.querySelector('.grid-scroll');
  const head = host.querySelector('.grid-head');
  const space = host.querySelector('.grid-space');
  const rowsEl = host.querySelector('.grid-rows');
  const count = host.querySelector('.grid-count');
  const input = host.querySelector('.grid-filter');

  function measure(sample) {
    const ctx = document.createElement('canvas').getContext('2d');
    const css = getComputedStyle(host);
    ctx.font = `500 12px ${css.getPropertyValue('--font-code') || 'monospace'}`;
    widths = header.map((h, i) => {
      let w = ctx.measureText(String(h)).width + 34;
      for (const r of sample.slice(0, 60)) w = Math.max(w, ctx.measureText(String(r.cells[i] ?? '').slice(0, 60)).width + 22);
      return Math.round(Math.max(72, Math.min(300, w)));
    });
  }

  function template() {
    return `56px ${widths.map(w => `${w}px`).join(' ')}`;
  }

  function paintHead() {
    host.style.setProperty('--grid-cols', template());
    head.innerHTML = `<span class="gh rn">#</span>${header.map((h, i) => {
      const s = sort?.col === i ? (sort.desc ? ' ▾' : ' ▴') : '';
      return `<button class="gh${focusCol === i ? ' focus' : ''}" data-col="${i}" title="Sort by ${esc(h)}">${esc(h)}<b>${s}</b></button>`;
    }).join('')}`;
    const w = 56 + widths.reduce((a, b) => a + b, 0);
    head.style.width = rowsEl.style.width = `${w}px`;
  }

  function paintCount() {
    count.textContent = filter ? `${fmt(total)} OF ${fmt(all)} ROWS` : `${fmt(all)} ROWS`;
    onRowCount?.(total, all);
  }

  async function fetchPage(p) {
    if (pages.has(p)) return pages.get(p);
    if (inflight.has(p)) return inflight.get(p);
    const mine = token;
    const job = load({ offset: p * PAGE, limit: PAGE, sort, filter }).then(res => {
      inflight.delete(p);
      if (mine !== token || destroyed) return null;
      pages.set(p, res.rows);
      total = res.total; all = res.all;
      return res.rows;
    }).catch(e => { inflight.delete(p); if (mine === token) count.textContent = String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); return null; });
    inflight.set(p, job);
    return job;
  }

  let frame = null;
  function paint() {
    frame = null;
    if (destroyed) return;
    const top = scroll.scrollTop, h = scroll.clientHeight || height;
    const first = Math.max(0, Math.floor(top / ROW) - 8);
    const last = Math.min(total, Math.ceil((top + h) / ROW) + 8);
    const need = new Set();
    for (let i = first; i < last; i++) need.add(Math.floor(i / PAGE));
    const out = [];
    for (let i = first; i < last; i++) {
      const page = pages.get(Math.floor(i / PAGE));
      const r = page?.[i % PAGE];
      out.push(r
        ? `<div class="gr" style="top:${i * ROW}px"><span class="rn">${r.n}</span>${r.cells.map((c, k) => `<span class="gc${focusCol === k ? ' focus' : ''}" title="${esc(c.length > 40 ? c.slice(0, 400) : '')}">${esc(c.length > 200 ? `${c.slice(0, 199)}…` : c)}</span>`).join('')}</div>`
        : `<div class="gr loading" style="top:${i * ROW}px"><span class="rn">…</span></div>`);
    }
    rowsEl.innerHTML = out.join('');
    for (const p of need) if (!pages.has(p)) fetchPage(p).then(rows => rows && schedule());
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };

  async function reload(resetScroll = true) {
    token++;
    pages.clear();
    inflight.clear();
    const rows = await fetchPage(0);
    if (!rows) return;
    if (!widths.length) measure(rows);
    space.style.height = `${Math.max(ROW, total * ROW)}px`;
    paintHead();
    paintCount();
    if (resetScroll) scroll.scrollTop = 0;
    paint();
  }

  scroll.addEventListener('scroll', schedule, { passive: true });
  head.addEventListener('click', e => {
    const b = e.target.closest('[data-col]');
    if (!b) return;
    const col = Number(b.dataset.col);
    sort = sort?.col !== col ? { col, desc: false } : !sort.desc ? { col, desc: true } : null;
    reload();
  });
  let timer = null;
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { filter = input.value.trim(); reload(); }, 220); });
  input.addEventListener('keydown', e => { if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; filter = ''; reload(); } });

  (async () => {
    const first = await load({ offset: 0, limit: PAGE, sort: null, filter: '' }).catch(e => ({ error: e }));
    if (destroyed) return;
    if (first.error) { count.textContent = String(first.error.message || first.error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); return; }
    header = first.header;
    total = first.total; all = first.all;
    pages.set(0, first.rows);
    measure(first.rows);
    space.style.height = `${Math.max(ROW, total * ROW)}px`;
    paintHead();
    paintCount();
    paint();
    if (focusCol !== null) {
      const left = 56 + widths.slice(0, focusCol).reduce((a, b) => a + b, 0);
      scroll.scrollLeft = Math.max(0, left - 80);
    }
  })();

  return {
    setHeight(h) { scroll.style.height = `${h}px`; schedule(); },
    destroy() { destroyed = true; cancelAnimationFrame(frame); host.innerHTML = ''; },
  };
}
