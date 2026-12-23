// HUD notifications and the short boot sequence shown when a file opens.
import { esc } from './model.js';

export function createFx({ prefs }) {
  const toasts = document.getElementById('toasts');
  const boot = document.getElementById('boot');
  let bootTimer = null;

  function toast(title, text = '', tone = 'accent') {
    const t = document.createElement('div');
    t.className = `toast tone-${tone}`;
    t.innerHTML = `<b>${esc(title)}</b>${text ? `<span>${esc(text)}</span>` : ''}`;
    toasts.append(t);
    while (toasts.children.length > 3) toasts.firstElementChild.remove();
    setTimeout(() => {
      t.classList.add('out');
      setTimeout(() => t.remove(), 320);
    }, 3800);
  }

  function bootSequence({ name, sections, words, format = 'md', meta = {} }) {
    const p = prefs();
    if (!p.boot || p.fx !== 'full' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const lines = [
      'REPOLUMA // HOLOGRAPHIC DOCUMENT INTERFACE',
      `LINK       ${name}`,
      format === 'sheet' || format === 'csv' ? `PROFILE    ${sections} NODES · COLUMNS TYPED` : format === 'code' ? `PARSE      ${sections} PARTS · ${meta.lines} LINES` : `PARSE      ${sections} SECTIONS · ${words} WORDS`,
      'TOPOLOGY   MAPPED',
      'SYSTEMS    ONLINE',
    ];
    boot.innerHTML = `<div class="boot-core"><i></i><i></i><i></i></div><pre>${lines.map((l, i) => `<span style="--i:${i}">${esc(l)}</span>`).join('')}</pre>`;
    boot.classList.remove('done');
    boot.hidden = false;
    clearTimeout(bootTimer);
    bootTimer = setTimeout(() => {
      boot.classList.add('done');
      bootTimer = setTimeout(() => { boot.hidden = true; }, 460);
    }, 1350);
  }

  return { toast, boot: bootSequence };
}
