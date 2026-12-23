// Word documents → sections. mammoth turns .docx into clean HTML; its headings split the document into sections that
// keep their HTML (tables, lists, images) for the reader and a plain-text body for search and analysis.
// Review comments are kept with the section they point at. .doc, .odt and .rtf go through LibreOffice first.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { buildTree, words } = require('./tree');

const MAX_IMAGE = 2.5 * 1024 * 1024;
const MAX_IMAGES = 16 * 1024 * 1024;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m));

// HTML from mammoth → readable text with paragraphs, list items and table rows.
function htmlToText(html) {
  const cellText = c => decode(c.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().replace(/\|/g, '/');
  return decode(String(html)
    .replace(/<sup><a[^>]*id="comment-ref-[^"]*"[^>]*>[^<]*<\/a><\/sup>/gi, '')
    .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (m, row) => `\n| ${[...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => cellText(c[1])).join(' | ')} |\n`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|h[1-6]|li|tr|table|ul|ol|dd|dt|div)>/gi, '\n')
    .replace(/<img[^>]*alt="([^"]*)"[^>]*>/gi, (m, alt) => (alt ? `[image: ${alt}]` : '[image]'))
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n /g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^(- .*)\n\n(?=- )/gm, '$1\n').replace(/^(- .*)\n\n(?=- )/gm, '$1\n')
    .replace(/^(\|.*\|)\n\n(?=\|)/gm, '$1\n').replace(/^(\|.*\|)\n\n(?=\|)/gm, '$1\n')
    .trim();
}

const xmlText = (xml, tag) => { const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml || ''); return m ? decode(m[1].trim()) : null; };

async function docProps(zip) {
  const core = await zip.file('docProps/core.xml')?.async('string').catch(() => null);
  const app = await zip.file('docProps/app.xml')?.async('string').catch(() => null);
  return {
    title: xmlText(core, 'dc:title'), author: xmlText(core, 'dc:creator'), lastAuthor: xmlText(core, 'cp:lastModifiedBy'),
    created: xmlText(core, 'dcterms:created'), modified: xmlText(core, 'dcterms:modified'), revision: xmlText(core, 'cp:revision'),
    pages: Number(xmlText(app, 'Pages')) || null, application: xmlText(app, 'Application'),
  };
}

// Comment id → { author, date, text } straight from word/comments.xml (mammoth only keeps initials).
async function commentsOf(zip) {
  const xml = await zip.file('word/comments.xml')?.async('string').catch(() => null);
  const out = new Map();
  if (!xml) return out;
  for (const m of xml.matchAll(/<w:comment\b([^>]*)>([\s\S]*?)<\/w:comment>/g)) {
    const attr = name => (new RegExp(`w:${name}="([^"]*)"`).exec(m[1]) || [])[1] || '';
    const text = decode([...m[2].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>|<w:p[ >]/g)].map(t => (t[1] !== undefined ? t[1] : '\n')).join('')).trim();
    out.set(attr('id'), { author: decode(attr('author')) || attr('initials') || 'Reviewer', date: attr('date') || null, text });
  }
  return out;
}

async function parseDocx(buffer, fileName, { mammoth, JSZip }) {
  let imageBytes = 0, skipped = 0;
  const result = await mammoth.convertToHtml({ buffer }, {
    styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => p.subtitle:fresh", 'comment-reference => sup'],
    convertImage: mammoth.images.imgElement(async image => {
      const b64 = await image.read('base64');
      const size = b64.length * 0.75;
      if (size > MAX_IMAGE || imageBytes + size > MAX_IMAGES || !/^image\/(png|jpe?g|gif|webp|bmp|svg\+xml)$/.test(image.contentType || '')) { skipped++; return { src: '', alt: 'image not shown (too large or unsupported)' }; }
      imageBytes += size;
      return { src: `data:${image.contentType};base64,${b64}` };
    }),
  });
  let html = result.value;
  const zip = await JSZip.loadAsync(buffer);
  const props = await docProps(zip);
  const notes = await commentsOf(zip);
  // mammoth appends the comment bodies as <dl> at the end; take them out and keep each with its section.
  html = html.replace(/<dl>(?:<dt id="comment-[^"]*">[\s\S]*?<\/dd>)+<\/dl>\s*$/, '');
  const heads = [];
  const re = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/g;
  let m, preambleHtml = '';
  const cut = [];
  while ((m = re.exec(html))) cut.push({ level: Number(m[1]), title: htmlToText(m[2]).replace(/\s+/g, ' ').trim(), start: m.index, end: m.index + m[0].length });
  preambleHtml = html.slice(0, cut.length ? cut[0].start : html.length);
  cut.forEach((c, i) => {
    const part = html.slice(c.end, i + 1 < cut.length ? cut[i + 1].start : html.length);
    heads.push({ level: c.level, title: c.title || 'Untitled', ...section(part) });
  });
  function section(part) {
    const ids = [...part.matchAll(/id="comment-ref-([^"]+)"/g)].map(x => x[1]);
    const comments = ids.map(id => notes.get(id)).filter(Boolean);
    const clean = part.replace(/<sup><a[^>]*id="comment-ref-[^"]*"[^>]*>([^<]*)<\/a><\/sup>/g, '<sup class="comment-mark">$1</sup>');
    const body = htmlToText(part);
    return { html: clean, body, render: 'html', ...(comments.length ? { comments, tag: `${comments.length} COMMENT${comments.length > 1 ? 'S' : ''}` } : {}) };
  }
  const pre = section(preambleHtml);
  const nodes = buildTree({ fileName, heads, preamble: pre.body ? pre : null, root: { title: props.title || fileName, render: 'html', html: '' } });
  const allComments = nodes.reduce((s, n) => s + (n.comments?.length || 0), 0);
  const meta = { kind: 'docx', ...props, words: nodes.reduce((s, n) => s + n.words, 0), comments: notes.size, images: Math.round(imageBytes / 1024) };
  const warnings = [];
  if (!cut.length) warnings.push('No headings found (Word "Heading" styles), so the document is one section.');
  if (skipped) warnings.push(`${skipped} image${skipped > 1 ? 's were' : ' was'} too large to show.`);
  if (notes.size > allComments) meta.unplacedComments = [...notes.values()].slice(0, 50);
  return { nodes, meta, warning: warnings.join(' ') || null };
}

// LibreOffice for .doc, .odt and .rtf: convert into a temporary folder with a private profile, so a running
// LibreOffice window does not block it.
function findSoffice(env = process.env) {
  const dirs = [...(env.PATH || '').split(path.delimiter), '/usr/bin', '/usr/local/bin', '/usr/lib/libreoffice/program', '/opt/libreoffice/program', '/snap/bin'];
  for (const d of dirs.filter(Boolean)) for (const name of ['soffice', 'libreoffice']) {
    const p = path.join(d, name);
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch {}
  }
  return null;
}

function convertToDocx(file, { timeoutMs = 90_000 } = {}) {
  return new Promise((resolve, reject) => {
    const bin = findSoffice();
    if (!bin) return reject(new Error('Opening .doc, .odt and .rtf files needs LibreOffice. Install it (sudo apt install libreoffice-writer) or save the file as .docx.'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repoluma-convert-'));
    const profile = `file://${path.join(dir, 'profile')}`;
    const child = spawn(bin, [`-env:UserInstallation=${profile}`, '--headless', '--norestore', '--nolockcheck', '--convert-to', 'docx', '--outdir', dir, file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', d => (err += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    const done = (e, value) => { clearTimeout(timer); if (e) { fs.rmSync(dir, { recursive: true, force: true }); reject(e); } else resolve(value); };
    child.on('error', e => done(e));
    child.on('close', () => {
      const out = path.join(dir, `${path.basename(file).replace(/\.[^.]+$/, '')}.docx`);
      if (!fs.existsSync(out)) return done(new Error(`LibreOffice could not convert ${path.basename(file)}${err.trim() ? `: ${err.trim().split('\n')[0]}` : ''}`));
      const buffer = fs.readFileSync(out);
      fs.rmSync(dir, { recursive: true, force: true });
      done(null, buffer);
    });
  });
}

module.exports = { parseDocx, htmlToText, convertToDocx, findSoffice, commentsOf };
