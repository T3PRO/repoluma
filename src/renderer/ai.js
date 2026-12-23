// The AI assistant as a page sees it: the last status from the main process (shared by every part of the page), the
// AI chip in the top bar, and the brief box that EXPLAIN fills in the file and model inspectors. The AI is off until
// the user turns it on in Settings › AI assistant.
import { esc } from './model.js';
import { renderMd } from './markdown.js';

const api = window.api;
let status = null;
let loading = null;
const listeners = new Set();

export const cleanError = e => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function update(s) {
  if (!s) return;
  status = s;
  for (const fn of listeners) { try { fn(s); } catch (e) { console.error(e); } }
}
api?.onAiChanged?.(update);

export const aiStatus = () => status;
export const aiReady = () => !!(status?.enabled && status.active && status.active.ready !== false);
export function loadAi(refresh = false) {
  if (!api?.aiStatus) return Promise.resolve(null);
  if (loading && !refresh) return loading;
  loading = api.aiStatus(refresh).then(s => { update(s); return s; }, () => status).finally(() => { loading = null; });
  return loading;
}
export function onAi(fn) {
  listeners.add(fn);
  if (status) fn(status);
  return () => listeners.delete(fn);
}
export async function setAi(patch) {
  const s = await api.aiSet(patch);
  update(s);
  return s;
}
export const testAi = () => api.aiTest();

// Short words for the top bar.
export const aiName = a => (a ? a.id.toUpperCase() : '');
export function aiWords(s) {
  if (!s) return { state: 'idle', text: 'AI', title: 'AI assistant' };
  if (!s.enabled) return { state: 'off', text: 'AI OFF', title: 'AI assistant: off. RepoLuma sends nothing to any AI. Click to choose an AI tool.' };
  const a = s.active;
  if (!a) return { state: 'warn', text: 'AI · CHOOSE', title: 'AI assistant: on, but no AI tool is chosen or found. Click to choose one.' };
  const busy = s.busy?.filter(j => j.kind !== 'test').length || 0;
  if (a.ready === false) return { state: 'warn', text: `AI · ${aiName(a)}`, title: `${a.by}: not ready (sign in first). Click to open the AI settings.` };
  return { state: busy ? 'busy' : 'on', text: `AI · ${aiName(a)}`, busy, title: `AI assistant: ${a.by}${busy ? ` · ${busy} job${busy > 1 ? 's' : ''} running` : ''}. Click to change.` };
}

// The AI chip in the top bar: off, the tool in use, or how many AI jobs run.
export function mountAiChip(btn, { onOpen }) {
  if (!btn) return;
  btn.onclick = () => onOpen();
  const paint = s => {
    const w = aiWords(s);
    btn.dataset.state = w.state;
    btn.title = w.title;
    btn.setAttribute('aria-label', w.title);
    btn.innerHTML = `<i class="ai-led" aria-hidden="true"></i><span>${esc(w.text)}</span>${w.busy ? `<b class="ai-busy">${w.busy}</b>` : ''}`;
  };
  paint(status);
  onAi(paint);
  loadAi();
}

// EXPLAIN: fills a brief box (<section class="brief"><h3/><div class="brief-body"/></section>) with the AI's answer.
// While it runs the box shows who is reading and for how long, with STOP; when AI is off it offers to turn it on.
export async function explainInto(box, { run, cancel, onSettings, what = 'this' }) {
  const head = box.querySelector('h3');
  const body = box.querySelector('.brief-body');
  const s = status || (await loadAi());
  if (!box.isConnected) return;
  if (!s?.enabled || !s.active || !s.active.canWrite) {
    head.textContent = 'AI BRIEF';
    const why = !s?.enabled ? `AI is off. Turn it on to get a short brief about ${esc(what)}: what it does, how it fits, what to look at.`
      : !s.active ? 'AI is on, but no AI tool is chosen. Choose one in Settings.'
        : `${esc(s.active.label)} rates text but does not write briefs. Choose another AI tool in Settings.`;
    body.innerHTML = `<p class="muted">${why}</p><button class="primary" data-ai-open>${!s?.enabled ? 'TURN ON AI' : 'AI SETTINGS'}</button>`;
    body.querySelector('[data-ai-open]').onclick = () => onSettings?.();
    return;
  }
  const a = s.active;
  head.textContent = `AI BRIEF · ${a.by.toUpperCase()}`;
  const started = Date.now();
  body.innerHTML = `<p class="loading ai-wait"><i class="spinner"></i><span>${esc(a.label)} is reading… <b class="ai-elapsed">0</b> s</span><button data-ai-stop title="Stop this request">STOP</button></p>${a.local ? '<p class="muted small">Local models can take a few minutes.</p>' : ''}`;
  const tick = setInterval(() => {
    const el = body.querySelector('.ai-elapsed');
    if (!el || !box.isConnected) return clearInterval(tick);
    el.textContent = Math.floor((Date.now() - started) / 1000);
  }, 1000);
  body.querySelector('[data-ai-stop]').onclick = e => { e.currentTarget.disabled = true; e.currentTarget.textContent = 'STOPPING…'; cancel?.(); };
  try {
    const res = await run();
    if (!box.isConnected) return;
    head.textContent = `AI BRIEF · ${String(res.by || a.by).toUpperCase()}`;
    body.innerHTML = `<div class="md">${renderMd(res.text)}</div><p class="muted small ai-by">${res.cached ? 'From this session’s cache · ' : ''}Written by ${esc(res.by || a.by)}. AI can be wrong: check what matters.</p>`;
  } catch (e) {
    if (!box.isConnected) return;
    const msg = cleanError(e);
    body.innerHTML = /^Stopped\.?$/.test(msg) ? '<p class="muted">Stopped.</p>' : `<p class="warn">${esc(msg)}</p><button data-ai-open>AI SETTINGS</button>`;
    body.querySelector('[data-ai-open]')?.addEventListener('click', () => onSettings?.());
  } finally {
    clearInterval(tick);
  }
}
