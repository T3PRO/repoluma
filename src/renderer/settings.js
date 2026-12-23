// Settings dialog with two pages. APPEARANCE: fonts, text sizes, colour theme, effects and skill-tree labels, saved per
// user in localStorage and shared live by every open window and document tab. AI ASSISTANT: off or on, the AI tool,
// model and effort, saved by the main process (src/ai) and shared the same way.
import { FONTS, THEMES, DEFAULTS, SIZE, READ_SIZE, normalizePrefs, fontStack, readStack, resolveTheme } from './prefs.js';
import { esc } from './model.js';
import { aiSectionHtml } from './aiset.js';
import { aiStatus, aiWords, loadAi, onAi, setAi, testAi, cleanError } from './ai.js';

const KEY = 'mdgraph-prefs';
const lightQuery = matchMedia('(prefers-color-scheme: light)');

export function createSettings(el, { onChange }) {
  let prefs = load();
  let lastFocus = null;
  let tab = 'look';
  const ui = { loading: false, testing: false, test: null, custom: false }; // AI page state that is not saved

  function load() {
    try { return normalizePrefs(JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { return { ...DEFAULTS }; }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch {}
  }
  function apply() {
    const root = document.documentElement;
    root.style.setProperty('--font-ui', fontStack(prefs.font));
    root.style.setProperty('--font-read', readStack(prefs));
    root.style.setProperty('--fs', `${prefs.size}px`);
    root.style.setProperty('--fs-read', `${prefs.readSize}px`);
    const theme = resolveTheme(prefs.theme, lightQuery.matches);
    root.dataset.theme = theme.id;
    root.dataset.mode = theme.mode;
    window.api?.themeBackground?.(getComputedStyle(root).getPropertyValue('--bg0').trim());
    root.dataset.fx = prefs.fx;
    root.dataset.labels = prefs.labels;
    onChange?.(prefs);
  }
  function set(patch, { rerender = true } = {}) {
    prefs = normalizePrefs({ ...prefs, ...patch });
    save();
    apply();
    if (rerender && !el.hidden) render();
  }

  const pct = (v, [lo, hi]) => `${((v - lo) / (hi - lo)) * 100}%`;
  const seg = (key, options) => `<div class="seg" role="radiogroup">${options.map(([v, label]) => `<button role="radio" data-seg="${key}" data-v="${v}" aria-checked="${prefs[key] === v}">${label}</button>`).join('')}</div>`;

  // A selector for the focused control, so focus survives a re-render.
  function keyOf(t) {
    if (!t?.closest?.('#settings')) return null;
    const d = t.dataset;
    if (d.font) return `[data-font="${d.font}"]`;
    if (d.themePick) return `[data-theme-pick="${d.themePick}"]`;
    if (d.seg) return `[data-seg="${d.seg}"][data-v="${d.v}"]`;
    if (d.pref) return `[data-pref="${d.pref}"]`;
    if (d.act) return `[data-act="${d.act}"]`;
    if (d.tab) return `[data-tab="${d.tab}"]`;
    if (d.aiOn) return `[data-ai-on="${d.aiOn}"]`;
    if (d.aiTool) return `[data-ai-tool="${d.aiTool}"]`;
    if (d.aiEffort !== undefined) return `[data-ai-effort="${d.aiEffort}"]`;
    if (d.aiAct) return `[data-ai-act="${d.aiAct}"]`;
    for (const k of ['aiModel', 'aiCustom', 'aiAuto']) if (d[k] !== undefined) return `[data-${k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}]`;
    return null;
  }

  function lookHtml() {
    return `<h3>THEME</h3>
        <div class="theme-groups">
          <div class="swatches"><button data-theme-pick="auto" aria-pressed="${prefs.theme === 'auto'}" title="White when the desktop is light, Arc Reactor when it is dark"><i class="auto-sw"></i>Auto · follow system</button></div>
          ${['dark', 'light'].map(mode => `<div class="theme-group"><small>${mode.toUpperCase()}</small><div class="swatches">${THEMES.filter(t => t.mode === mode).map(t => `<button data-theme-pick="${t.id}" aria-pressed="${prefs.theme === t.id}" style="--sw:${t.accent};--sb:${t.bg}"><i></i>${esc(t.name)}</button>`).join('')}</div></div>`).join('')}
        </div>
        <h3>INTERFACE FONT</h3>
        <div class="font-grid">${FONTS.map(f => `<button data-font="${f.id}" aria-pressed="${prefs.font === f.id}" style="font-family:${f.stack}"><b>Aa 01</b><span>${esc(f.name)}${f.id === DEFAULTS.font ? ' · default' : ''}</span></button>`).join('')}</div>
        <div class="set-row">
          <label><span class="with-out">TEXT SIZE <output>${prefs.size} PX</output></span><input type="range" data-pref="size" min="${SIZE[0]}" max="${SIZE[1]}" step="1" value="${prefs.size}" style="--pct:${pct(prefs.size, SIZE)}"></label>
          <label>READING FONT <select data-pref="readFont"><option value="same"${prefs.readFont === 'same' ? ' selected' : ''}>Same as interface</option>${FONTS.map(f => `<option value="${f.id}"${prefs.readFont === f.id ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>
          <label><span class="with-out">READING SIZE <output>${prefs.readSize} PX</output></span><input type="range" data-pref="readSize" min="${READ_SIZE[0]}" max="${READ_SIZE[1]}" step="1" value="${prefs.readSize}" style="--pct:${pct(prefs.readSize, READ_SIZE)}"></label>
        </div>
        <p class="sample">The quick brown fox jumps over the lazy dog. 0123456789 — {} [] () =&gt; ✓</p>
        <h3>EFFECTS</h3>
        ${seg('fx', [['full', 'Full'], ['light', 'Light'], ['off', 'Off']])}
        <p class="set-note">Full: animated HUD rings, drifting sky and boot sequence. Light: no looping animation. Off: no motion and no glow.</p>
        <h3>SKILL TREE LABELS</h3>
        ${seg('labels', [['always', 'Always'], ['hover', 'On hover']])}
        <label class="set-check"><input type="checkbox" data-pref="boot"${prefs.boot ? ' checked' : ''}> Play the boot sequence when a file opens</label>`;
  }

  function render() {
    const focusKey = keyOf(document.activeElement);
    const scroll = el.querySelector('.set-body')?.scrollTop || 0;
    const w = aiWords(aiStatus());
    el.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true" aria-label="Settings">
      <div class="set-head"><h2>SYSTEM SETTINGS</h2><button class="icon" data-act="close" aria-label="Close settings" title="Close (Esc)">×</button></div>
      <div class="set-tabs" role="tablist" aria-label="Settings pages">
        <button role="tab" data-tab="look" aria-selected="${tab === 'look'}">APPEARANCE</button>
        <button role="tab" data-tab="ai" aria-selected="${tab === 'ai'}">AI ASSISTANT <span class="tab-state" data-state="${w.state}">${esc(w.text.replace(/^AI(\s·\s|\s)?/, '') || '…')}</span></button>
      </div>
      <div class="set-body" role="tabpanel">${tab === 'ai' ? `<div class="ai-set">${aiSectionHtml(aiStatus(), ui)}</div>` : lookHtml()}</div>
      <div class="set-foot">${tab === 'look' ? '<button data-act="reset">Reset to defaults</button>' : '<span class="muted small">AI settings are saved for every RepoLuma window.</span>'}<button class="primary" data-act="close">Done</button></div>
    </div>`;
    el.querySelector('.set-body').scrollTop = scroll;
    if (focusKey) el.querySelector(focusKey)?.focus();
  }
  const rerender = () => { if (!el.hidden) render(); };

  // AI changes go to the main process; every page hears the new status and re-renders.
  async function ai(patch, { busy = false } = {}) {
    if (busy) { ui.loading = true; rerender(); }
    try { await setAi(patch); } catch (e) { ui.test = { ok: false, error: cleanError(e) }; }
    ui.loading = false;
    rerender();
  }
  function aiClick(b) {
    const d = b.dataset;
    const s = aiStatus();
    const id = s?.provider;
    if (d.aiOn !== undefined) { ui.test = null; return ai({ enabled: d.aiOn === '1' }, { busy: d.aiOn === '1' }); }
    if (d.aiTool) { if (d.aiTool !== id) { ui.test = null; ui.custom = false; } return ai({ provider: d.aiTool }); }
    if (d.aiEffort !== undefined && id) return ai({ effort: { [id]: d.aiEffort } });
    if (d.aiAct === 'refresh') {
      ui.loading = true;
      rerender();
      return loadAi(true).finally(() => { ui.loading = false; rerender(); });
    }
    if (d.aiAct === 'test') {
      ui.testing = true;
      ui.test = null;
      rerender();
      return testAi().then(r => { ui.test = r; }, e => { ui.test = { ok: false, error: cleanError(e) }; }).finally(() => { ui.testing = false; rerender(); });
    }
  }

  el.addEventListener('click', e => {
    if (e.target === el) return close();
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tab) { tab = b.dataset.tab; render(); if (tab === 'ai') loadAi(); return; }
    if (b.closest('.ai-set')) return aiClick(b);
    if (b.dataset.font) set({ font: b.dataset.font });
    else if (b.dataset.themePick) set({ theme: b.dataset.themePick });
    else if (b.dataset.seg) set({ [b.dataset.seg]: b.dataset.v });
    else if (b.dataset.act === 'reset') set({ ...DEFAULTS });
    else if (b.dataset.act === 'close') close();
  });
  el.addEventListener('input', e => {
    const key = e.target.dataset.pref;
    if (key !== 'size' && key !== 'readSize') return;
    set({ [key]: Number(e.target.value) }, { rerender: false });
    e.target.style.setProperty('--pct', pct(prefs[key], key === 'size' ? SIZE : READ_SIZE));
    e.target.closest('label').querySelector('output').textContent = `${prefs[key]} PX`;
  });
  el.addEventListener('change', e => {
    const t = e.target;
    const id = aiStatus()?.provider;
    if (t.dataset.aiModel !== undefined && id) {
      if (t.value === '__other') { ui.custom = true; render(); el.querySelector('[data-ai-custom]')?.focus(); return; }
      ui.custom = false;
      return ai({ model: { [id]: t.value } });
    }
    if (t.dataset.aiCustom !== undefined && id) return ai({ model: { [id]: t.value.trim() } });
    if (t.dataset.aiAuto !== undefined) return ai({ autoAnalyze: t.checked });
    const key = t.dataset.pref;
    if (key === 'readFont') set({ readFont: t.value });
    else if (key === 'boot') set({ boot: t.checked });
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Enter' && e.target.dataset.aiCustom !== undefined) { e.preventDefault(); e.target.blur(); }
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target.dataset.tab) {
      tab = tab === 'ai' ? 'look' : 'ai';
      render();
      el.querySelector(`[data-tab="${tab}"]`)?.focus();
      if (tab === 'ai') loadAi();
    }
  });

  // open({ section: 'ai' }) shows the AI ASSISTANT page.
  function open(options) {
    if (el.hidden) lastFocus = document.activeElement;
    tab = options?.section === 'ai' ? 'ai' : options?.section === 'look' ? 'look' : el.hidden ? 'look' : tab;
    el.hidden = false;
    render();
    (el.querySelector('.set-body [aria-pressed="true"], .set-body [aria-checked="true"]') || el.querySelector(`[data-tab="${tab}"]`))?.focus();
    loadAi();
  }
  function close() {
    if (el.hidden) return;
    el.hidden = true;
    el.innerHTML = '';
    lastFocus?.focus?.();
  }

  lightQuery.addEventListener('change', () => { if (prefs.theme === 'auto') apply(); });
  // Another window or document tab changed the settings: follow it at once.
  window.addEventListener('storage', e => {
    if (e.key !== KEY) return;
    prefs = load();
    apply();
    if (!el.hidden) render();
  });
  // A new AI status (from this page or another) re-renders the open dialog, unless a model name is being typed.
  onAi(() => { if (!el.hidden && document.activeElement?.dataset?.aiCustom === undefined) render(); });
  apply();
  return { get: () => prefs, set, open, close, toggle: () => (el.hidden ? open() : close()), isOpen: () => !el.hidden };
}
