// PDF pages in the reader. pdf.js draws each page of a section into a canvas when it scrolls into view;
// the parsed document is kept while the same file stays open, so moving between sections is instant.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const base = new URL('../../bundle/pdfjs/', location.href).href;
pdfjs.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.mjs`;
let cached = null; // { key, task, doc }

async function openDoc(key, getBytes) {
  if (cached?.key === key) return cached.doc;
  const old = cached;
  cached = null;
  old?.task.destroy();
  const data = await getBytes();
  const task = pdfjs.getDocument({ data, cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/`, wasmUrl: `${base}wasm/`, isEvalSupported: false });
  cached = { key, task, doc: null };
  cached.doc = await task.promise;
  return cached.doc;
}

// el: container; pages [from, to] (1-based). Returns { destroy }.
export function create(el, { key, getBytes, pages: [from, to], max = 24 }) {
  let destroyed = false;
  const tasks = new Set();
  const last = Math.min(to, from + max - 1);
  el.innerHTML = `<p class="loading"><i class="spinner"></i> Opening the PDF…</p>`;
  const observer = new IntersectionObserver(entries => {
    for (const en of entries) if (en.isIntersecting) { observer.unobserve(en.target); draw(en.target); }
  }, { root: el.closest('#panel-content') || null, rootMargin: '400px 0px' });
  let doc = null;

  async function draw(box) {
    if (destroyed || !doc) return;
    const n = Number(box.dataset.page);
    try {
      const page = await doc.getPage(n);
      const width = Math.max(200, box.clientWidth);
      const scale = (width / page.getViewport({ scale: 1 }).width) * Math.min(2, window.devicePixelRatio || 1);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      const task = page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: vp });
      tasks.add(task);
      await task.promise;
      tasks.delete(task);
      if (destroyed) return;
      box.replaceChildren(canvas);
      box.classList.add('drawn');
    } catch (e) {
      if (!destroyed && e?.name !== 'RenderingCancelledException') box.innerHTML = `<p class="warn">Page ${n} could not be drawn.</p>`;
    }
  }

  (async () => {
    try {
      doc = await openDoc(key, getBytes);
      if (destroyed) return;
      const first = await doc.getPage(from);
      const vp = first.getViewport({ scale: 1 });
      const ratio = vp.height / vp.width;
      el.innerHTML = '';
      for (let p = from; p <= last; p++) {
        const box = document.createElement('div');
        box.className = 'pdf-page';
        box.dataset.page = p;
        box.style.aspectRatio = `${1 / ratio}`;
        box.innerHTML = `<span class="pdf-no">PAGE ${p}</span>`;
        el.append(box);
        observer.observe(box);
      }
      if (to > last) el.insertAdjacentHTML('beforeend', `<p class="muted small">Showing pages ${from}–${last} of this section (${to - from + 1} pages).</p>`);
    } catch (e) {
      if (!destroyed) el.innerHTML = `<p class="warn">${String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}</p>`;
    }
  })();

  return {
    destroy() {
      destroyed = true;
      observer.disconnect();
      for (const t of tasks) t.cancel();
    },
  };
}

export function forget() {
  cached?.task.destroy();
  cached = null;
}
