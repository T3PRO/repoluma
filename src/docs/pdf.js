// PDF → sections. The outline (bookmarks) gives the structure when the file has one; otherwise headings are found
// by font size, then by numbering; a PDF without either becomes one section per page. Running headers, footers and
// page numbers are removed; lines are joined into paragraphs and lists, hyphenated words are rejoined.
const { buildTree } = require('./tree');

const NUMBERED = /^((?:\d{1,3})(?:\.\d{1,3}){0,3})[.)]?\s+(\p{Lu}.{1,100})$/u;
const BULLET = /^[•◦▪‣∙·●○■□➢➤►✓✔]\s*/;
const round = (v, step = 0.5) => Math.round(v / step) * step;

function pdfDate(raw) {
  const m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(String(raw || ''));
  if (!m) return null;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00'] = m;
  return `${y}-${mo}-${d}T${h}:${mi}:${s}`;
}

// Text items → lines (top to bottom), with two-column pages read column by column.
function linesOf(items, height, width) {
  const segs = [];
  const sorted = items.filter(it => it.str && it.str.trim()).map(it => {
    const size = Math.hypot(it.transform[0], it.transform[1]) || Math.abs(it.transform[3]) || 10;
    return { x: it.transform[4], y: it.transform[5], w: it.width, size, str: it.str };
  }).sort((a, b) => b.y - a.y || a.x - b.x);
  let line = null;
  const flush = () => { if (line) segs.push(...splitWide(line)); line = null; };
  for (const it of sorted) {
    if (line && Math.abs(it.y - line.y) <= Math.max(2, 0.45 * Math.max(line.size, it.size))) line.items.push(it);
    else { flush(); line = { y: it.y, size: it.size, items: [it] }; }
  }
  flush();
  // Two columns: many lines start near the middle of the page and many near the left margin.
  const mid = width / 2;
  const right = segs.filter(s => s.x > mid * 0.92 && s.x < width * 0.75).length;
  const left = segs.filter(s => s.x < width * 0.2).length;
  const twoCols = segs.length > 20 && right > segs.length * 0.25 && left > segs.length * 0.25 && segs.every(s => s.x > mid * 0.92 || s.x + s.width < mid * 1.08 || s.width > width * 0.6);
  const ordered = twoCols
    ? [...segs.filter(s => s.width > width * 0.6 && s.top < height * 0.2), ...segs.filter(s => s.x < mid * 0.92 && !(s.width > width * 0.6 && s.top < height * 0.2)), ...segs.filter(s => s.x >= mid * 0.92)]
    : segs;
  return ordered.map(s => ({ ...s, top: height - s.y }));
}

// One line, split where items sit far apart (columns or table cells), with spaces restored between items.
function splitWide(line) {
  const items = line.items.sort((a, b) => a.x - b.x);
  const out = [];
  let cur = null;
  for (const it of items) {
    const gap = cur ? it.x - cur.end : 0;
    if (cur && gap > Math.max(3.2 * it.size, 40)) { out.push(cur); cur = null; }
    if (!cur) cur = { x: it.x, y: line.y, end: it.x + it.w, text: it.str, size: it.size, chars: it.str.length };
    else {
      const space = gap > 0.18 * it.size && !/\s$/.test(cur.text) && !/^\s/.test(it.str);
      cur.text += (space ? ' ' : '') + it.str;
      cur.end = Math.max(cur.end, it.x + it.w);
      cur.size = cur.chars + it.str.length ? (cur.size * cur.chars + it.size * it.str.length) / (cur.chars + it.str.length) : cur.size;
      cur.chars += it.str.length;
    }
  }
  if (cur) out.push(cur);
  return out.map(s => ({ x: s.x, y: s.y, width: s.end - s.x, text: s.text.replace(/\s+/g, ' ').trim(), size: s.size, chars: s.chars })).filter(s => s.text);
}

// Lines that repeat at the top or bottom of many pages (running headers, footers, page numbers).
function chrome(pages) {
  const count = new Map();
  const norm = t => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
  for (const p of pages) {
    const seen = new Set();
    for (const l of p.lines) if (l.top < p.height * 0.08 || l.top > p.height * 0.92) seen.add(norm(l.text));
    for (const k of seen) count.set(k, (count.get(k) || 0) + 1);
  }
  const min = Math.max(3, Math.ceil(pages.length * 0.4));
  const repeated = new Set([...count].filter(([, c]) => c >= min).map(([k]) => k));
  const pageNo = /^(?:page\s*)?[-–(]?\s*#\s*[-–)]?(?:\s*(?:of|\/)\s*#)?$/;
  for (const p of pages) {
    p.lines = p.lines.filter(l => {
      if (!(l.top < p.height * 0.08 || l.top > p.height * 0.92)) return true;
      const k = norm(l.text);
      return !repeated.has(k) && !pageNo.test(k);
    });
  }
}

// Lines → Markdown: paragraphs, bullet and numbered lists, rejoined hyphenation.
function toMarkdown(lines) {
  const out = [];
  let para = '';
  let prev = null;
  const push = () => { if (para.trim()) out.push(para.trim()); para = ''; };
  for (const l of lines) {
    let text = l.text;
    const bullet = BULLET.test(text);
    const numbered = /^(\d{1,3}[.)]|[a-z][.)])\s+\S/.test(text);
    const gap = prev && prev.page === l.page ? l.top - prev.top : Infinity;
    const newPara = !prev || bullet || numbered || gap > 1.6 * Math.max(prev.size, l.size) || gap < 0 || (/[.:!?]$/.test(prev.text) && l.x > prev.x + l.size * 1.5);
    if (newPara) {
      push();
      if (bullet) text = `- ${text.replace(BULLET, '')}`;
      else text = text.replace(/^([#>*+|])/, '\\$1');
      para = text;
    } else if (/\p{L}-$/u.test(para) && /^\p{Ll}/u.test(text)) para = para.slice(0, -1) + text;
    else para += ` ${text}`;
    prev = l;
  }
  push();
  // Consecutive list items stay one list.
  return out.reduce((acc, p, i) => acc + (i ? (/^- /.test(p) && /^- /.test(out[i - 1]) ? '\n' : '\n\n') : '') + p, '');
}

function flattenOutline(items, depth = 1, out = []) {
  for (const it of items || []) {
    out.push({ title: String(it.title || '').replace(/\s+/g, ' ').trim(), depth, dest: it.dest });
    flattenOutline(it.items, depth + 1, out);
  }
  return out;
}

async function resolveDest(doc, dest) {
  try {
    const d = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(d)) return null;
    const ref = d[0];
    const page = typeof ref === 'object' && ref ? await doc.getPageIndex(ref) : Number.isInteger(ref) ? ref : null;
    if (page === null) return null;
    const kind = d[1]?.name;
    const y = kind === 'XYZ' ? d[3] : kind === 'FitH' || kind === 'FitBH' ? d[2] : null;
    return { page: page + 1, y: typeof y === 'number' ? y : null };
  } catch {
    return null;
  }
}

async function parsePdf(data, fileName, pdfjs, { onProgress, assets = {} } = {}) {
  const task = pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0, stopAtErrors: false, ...assets });
  const doc = await task.promise;
  try {
    const info = (await doc.getMetadata().catch(() => null))?.info || {};
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      pages.push({ n: p, height: vp.height, width: vp.width, lines: linesOf(tc.items, vp.height, vp.width).map(l => ({ ...l, page: p })) });
      page.cleanup();
      if (onProgress && (p % 10 === 0 || p === doc.numPages)) onProgress(p, doc.numPages);
    }
    chrome(pages);
    const all = pages.flatMap(p => p.lines);
    const chars = all.reduce((s, l) => s + l.text.length, 0);
    const meta = { kind: 'pdf', pages: doc.numPages, title: info.Title || null, author: info.Author || null, subject: info.Subject || null, keywords: info.Keywords || null,
      creator: info.Creator || null, producer: info.Producer || null, created: pdfDate(info.CreationDate), modified: pdfDate(info.ModDate), structure: 'pages' };
    const pageLoc = (a, b) => (a === b ? `p. ${a}` : `p. ${a}–${b}`);
    const sectionOf = (list, extra) => {
      const first = list[0]?.page ?? extra.page ?? 1, last = list[list.length - 1]?.page ?? first;
      return { body: toMarkdown(list), pages: [first, last], loc: pageLoc(first, last), render: 'md', ...extra };
    };
    // Scanned pages: little or no text. One section per page; the reader shows the page images.
    if (chars < doc.numPages * 25) {
      const heads = pages.map(p => ({ level: 1, title: `Page ${p.n}`, ...sectionOf(p.lines, { page: p.n }), pages: [p.n, p.n], loc: `p. ${p.n}` }));
      return { nodes: buildTree({ fileName, heads, root: { title: meta.title || fileName, pages: [1, doc.numPages], loc: pageLoc(1, doc.numPages), render: 'md' }, titleFromHeading: false }),
        meta: { ...meta, scanned: true }, warning: 'This PDF has little or no text (it may be scanned), so sections follow its pages. Use PAGES in the reader to see them.' };
    }
    // Body text size: the most common size, weighted by characters.
    const sizes = new Map();
    for (const l of all) sizes.set(round(l.size), (sizes.get(round(l.size)) || 0) + l.chars);
    const body = [...sizes].sort((a, b) => b[1] - a[1])[0][0];
    const before = (l, at) => l.page < at.page || (l.page === at.page && l.top < at.top - 1);
    const split = marks => {
      // marks: [{ level, title, page, top }] in reading order → heads with the lines between them.
      const heads = [];
      const preamble = all.filter(l => !marks.length || before(l, marks[0]));
      marks.forEach((m, k) => {
        const next = marks[k + 1];
        const lines = all.filter(l => !before(l, m) && (!next || before(l, next)) && !(m.skip && m.skip.has(l)));
        heads.push({ level: m.level, title: m.title, ...sectionOf(lines, { page: m.page }) });
      });
      return { heads, preamble: preamble.length ? sectionOf(preamble, {}) : null };
    };
    // 1. Outline.
    const outline = flattenOutline(await doc.getOutline().catch(() => null)).filter(o => o.title);
    if (outline.length >= 2) {
      const marks = [];
      for (const o of outline) {
        const at = await resolveDest(doc, o.dest);
        let mark = null;
        if (at) {
          const p = pages[at.page - 1];
          const top = at.y === null ? 0 : p.height - at.y;
          // The heading line itself sits just below the destination; skip it in the body.
          const own = p.lines.find(l => l.top >= top - 4 && l.top <= top + 3 * l.size && l.text.toLowerCase().startsWith(o.title.toLowerCase().slice(0, 12)));
          mark = { level: o.depth, title: o.title, page: at.page, top: own ? own.top : top, skip: own ? new Set([own]) : null };
        } else {
          const own = all.find(l => l.text.toLowerCase() === o.title.toLowerCase() && (!marks.length || !before(l, marks[marks.length - 1])));
          if (own) mark = { level: o.depth, title: o.title, page: own.page, top: own.top, skip: new Set([own]) };
        }
        if (mark) marks.push(mark);
      }
      marks.sort((a, b) => a.page - b.page || a.top - b.top);
      if (marks.length >= 2) {
        const { heads, preamble } = split(marks);
        return { nodes: buildTree({ fileName, heads, preamble, root: { title: meta.title || fileName, pages: [1, doc.numPages], loc: pageLoc(1, doc.numPages), render: 'md' } }), meta: { ...meta, structure: 'outline' }, warning: null };
      }
    }
    // 2. Bigger type than the body text.
    let cands = all.filter(l => round(l.size) >= body * 1.12 && l.text.length >= 2 && l.text.length <= 160 && /\p{L}/u.test(l.text) && !/,$/.test(l.text));
    const merged = [];
    for (const l of cands) {
      const last = merged[merged.length - 1];
      if (last && last.page === l.page && Math.abs(round(last.size) - round(l.size)) < 0.6 && l.top - last.bottom < 2 * l.size && l.top >= last.top) {
        last.title += ` ${l.text}`; last.bottom = l.top; last.lines.add(l);
      } else merged.push({ title: l.text, page: l.page, top: l.top, bottom: l.top, size: l.size, lines: new Set([l]) });
    }
    if (merged.length >= 2 && merged.length <= all.length * 0.4) {
      const levels = [...new Set(merged.map(m => round(m.size)))].sort((a, b) => b - a);
      const marks = merged.map(m => ({ level: Math.min(4, levels.indexOf(round(m.size)) + 1), title: m.title.trim(), page: m.page, top: m.top, skip: m.lines }));
      const { heads, preamble } = split(marks);
      return { nodes: buildTree({ fileName, heads, preamble, root: { title: meta.title || fileName, pages: [1, doc.numPages], loc: pageLoc(1, doc.numPages), render: 'md' } }), meta: { ...meta, structure: 'font sizes' }, warning: null };
    }
    // 3. Numbered headings at body size ("2.1 Scope").
    cands = all.filter((l, i) => NUMBERED.test(l.text) && l.text.length <= 110 && !/[.,;]$/.test(l.text) && all[i + 1]);
    if (cands.length >= 3) {
      const marks = cands.map(l => ({ level: NUMBERED.exec(l.text)[1].split('.').length, title: l.text, page: l.page, top: l.top, skip: new Set([l]) }));
      const { heads, preamble } = split(marks);
      return { nodes: buildTree({ fileName, heads, preamble, root: { title: meta.title || fileName, pages: [1, doc.numPages], loc: pageLoc(1, doc.numPages), render: 'md' }, titleFromHeading: false }), meta: { ...meta, structure: 'numbering' }, warning: null };
    }
    // 4. One section per page.
    const heads = pages.map(p => ({ level: 1, title: `Page ${p.n}`, ...sectionOf(p.lines, { page: p.n }) }));
    return { nodes: buildTree({ fileName, heads, root: { title: meta.title || fileName, pages: [1, doc.numPages], loc: pageLoc(1, doc.numPages), render: 'md' }, titleFromHeading: false }), meta,
      warning: doc.numPages > 1 ? 'No headings or bookmarks found, so sections follow the pages.' : null };
  } finally {
    await task.destroy();
  }
}

module.exports = { parsePdf, toMarkdown, linesOf, chrome, pdfDate };
