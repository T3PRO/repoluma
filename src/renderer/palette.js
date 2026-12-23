// Command palette (Ctrl+K): fuzzy search over commands and every section of the document.
import { esc, fuzzyScore } from './model.js';

const LIMIT = 60;

export function createPalette(el, { items }) {
  let all = [], shown = [], index = 0, lastFocus = null;
  el.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true" aria-label="Command palette">
    <div class="palette-head"><span aria-hidden="true">❯</span><input id="palette-input" type="text" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list" placeholder="Type a command or a section name…" autocomplete="off" spellcheck="false"></div>
    <ul id="palette-list" role="listbox"></ul>
    <div class="palette-foot"><span>↑ ↓ SELECT</span><span>↵ RUN</span><span>ESC CLOSE</span></div>
  </div>`;
  const input = el.querySelector('#palette-input');
  const list = el.querySelector('#palette-list');

  function filter() {
    const q = input.value.trim();
    if (!q) shown = [...all.filter(i => i.kind !== 'section'), ...all.filter(i => i.kind === 'section')].slice(0, LIMIT);
    else {
      shown = all
        .map(item => {
          const title = fuzzyScore(q, item.title);
          const hint = item.hint ? fuzzyScore(q, item.hint) - 400 : -1;
          const best = Math.max(title, hint);
          return { item, score: best > 0 ? best + (item.kind === 'command' ? 30 : 0) : -1 };
        })
        .filter(r => r.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, LIMIT)
        .map(r => r.item);
    }
    index = 0;
    paint();
  }

  const icon = { command: '›', section: '§', recent: '↺' };
  function paint() {
    list.innerHTML = shown.length
      ? shown.map((it, i) => `<li role="option" id="pi-${i}" data-i="${i}" class="${i === index ? 'active' : ''}" aria-selected="${i === index}"><span class="pi">${icon[it.kind] || '›'}</span><span class="pt">${esc(it.title)}</span>${it.keys ? `<kbd>${esc(it.keys)}</kbd>` : ''}${it.hint ? `<span class="ph">${esc(it.hint)}</span>` : ''}</li>`).join('')
      : '<li class="none">No match</li>';
    input.setAttribute('aria-activedescendant', shown.length ? `pi-${index}` : '');
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }

  function move(d) {
    if (!shown.length) return;
    index = (index + d + shown.length) % shown.length;
    paint();
  }

  function run(i = index) {
    const it = shown[i];
    if (!it) return;
    close();
    it.run();
  }

  input.addEventListener('input', filter);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); run(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  list.addEventListener('mousemove', e => {
    const li = e.target.closest('[data-i]');
    if (li && Number(li.dataset.i) !== index) { index = Number(li.dataset.i); paint(); }
  });
  list.addEventListener('click', e => {
    const li = e.target.closest('[data-i]');
    if (li) run(Number(li.dataset.i));
  });
  el.addEventListener('mousedown', e => { if (e.target === el) close(); });

  function open(prefix = '') {
    lastFocus = document.activeElement;
    all = items();
    el.hidden = false;
    input.value = prefix;
    filter();
    input.focus();
  }
  function close() {
    if (el.hidden) return;
    el.hidden = true;
    lastFocus?.focus?.();
  }
  return { open, close, isOpen: () => !el.hidden };
}
