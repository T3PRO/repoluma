// Files dragged from the file manager (or an editor) over the window: an overlay says what a drop does, and the drop
// hands over every path at once. A document tab is a page of its own inside the window: it tells the window that a drag
// is over it, and the window shows the overlay above it, so a drop works everywhere.
import { esc } from './model.js';

const FILES = ['Files', 'text/uri-list'];
const STILL = 4000; // a drag that sends nothing for this long has ended elsewhere

// The paths of a drop. Some programs give links to files instead of files.
export function pathsOf(data, pathForFile) {
  const files = [...(data?.files || [])];
  const paths = files.map(f => { try { return pathForFile(f); } catch { return ''; } }).filter(Boolean);
  if (paths.length) return { paths, missing: files.length - paths.length };
  const links = String(data?.getData?.('text/uri-list') || '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const local = links.filter(l => /^file:\/\//i.test(l) || /^(https?|ssh|git):\/\/.+/i.test(l));
  return { paths: local, missing: Math.max(files.length, links.length) - local.length };
}

// lines: [[what, result]]. host: the window around this page (for document tabs), which shows the overlay instead.
export function createDropzone({ api, onPaths, onMissing, title = 'DROP TO OPEN', lines = [], host = null }) {
  const el = document.createElement('div');
  el.id = 'dropzone';
  el.hidden = true;
  el.innerHTML = `<div class="dz-box hud-frame"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 6v24M14 21l10 10 10-10M8 34v8h32v-8"/></svg><b>${esc(title)}</b>${lines.length ? `<ul>${lines.map(([a, b]) => `<li><span>${esc(a)}</span><i>→</i><span>${esc(b)}</span></li>`).join('')}</ul>` : ''}</div>`;
  document.body.append(el);
  let own = false, timer = null; // own: a link of this page is dragged, not a file

  // Dragged text is left to the text fields.
  const carries = e => FILES.some(t => [...(e.dataTransfer?.types || [])].includes(t));
  const tellHost = over => host.postMessage({ type: 'atlas-drag', over }, '*');
  function hide() { clearTimeout(timer); el.hidden = true; }
  function show() {
    if (host) return tellHost(true);
    el.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(hide, STILL);
  }
  const over = e => {
    if (!carries(e)) return;
    e.preventDefault(); // without this the page would open the file itself
    e.dataTransfer.dropEffect = own ? 'none' : 'copy';
    if (!own) show();
  };
  const on = (type, run) => window.addEventListener(type, run, true);
  on('dragstart', () => { own = true; });
  on('dragend', () => { own = false; hide(); });
  on('dragenter', over);
  on('dragover', over);
  on('dragleave', e => { if (!e.relatedTarget) hide(); });
  on('drop', e => {
    if (!carries(e)) return;
    e.preventDefault();
    hide();
    if (host) tellHost(false);
    if (own) return;
    const { paths, missing } = pathsOf(e.dataTransfer, f => api.pathForFile(f));
    if (paths.length) onPaths(paths);
    if (missing > 0 || !paths.length) onMissing?.(paths.length);
  });
  // The pointer moves again only after a drag has ended, also when it ended outside the window.
  for (const type of ['pointermove', 'pointerdown', 'keydown']) on(type, () => { own = false; if (!el.hidden) hide(); });

  return { show, hide, isOpen: () => !el.hidden };
}
