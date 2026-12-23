// Plain text → sections. Finds headings written in common plain-text styles (Markdown, AsciiDoc, Org, RST or
// setext underlines, numbered headings, ALL-CAPS titles, "Label:" lines) and falls back to parts of a few
// paragraphs. Log files are grouped by level and by message pattern instead.
const { parse: parseMarkdown } = require('../parse');
const { buildTree, words } = require('./tree');

const UNDERLINE = /^([=\-~^"'`#*+:._])\1{2,}\s*$/;
const NUMBERED = /^(?:(?:chapter|section|part|appendix|article)\s+)?((?:\d{1,3}|[A-Z]|[IVXLC]{1,6})(?:\.\d{1,3}){0,4})(?:[.)]|\s*[:–—-])?\s+(\S.{0,110})$/i;
const blank = l => !l.trim();

function lettersOf(s) {
  const all = s.match(/\p{L}/gu) || [];
  const upper = s.match(/\p{Lu}/gu) || [];
  return { letters: all.length, upper: upper.length };
}

// Candidate heading finders. Each returns [{ line (0-based), skip (lines the heading uses), level, title }].
function asciidocHeads(lines) {
  const out = [];
  lines.forEach((l, i) => { const m = /^(={1,6})\s+(\S.*?)\s*=*\s*$/.exec(l); if (m) out.push({ line: i, skip: 1, level: m[1].length, title: m[2] }); });
  return out;
}

function orgHeads(lines) {
  const out = [];
  lines.forEach((l, i) => { const m = /^(\*{1,6})\s+(\S.*)$/.exec(l); if (m) out.push({ line: i, skip: 1, level: m[1].length, title: m[2].replace(/\s+:[\w:]+:\s*$/, '') }); });
  return out;
}

// RST / setext: a text line with an underline (and optional overline) of one repeated punctuation mark.
// The level follows the order in which each style first appears, as RST does.
function underlineHeads(lines) {
  const styles = [];
  const out = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const text = lines[i].trim();
    const under = lines[i + 1];
    if (!text || UNDERLINE.test(lines[i]) || !UNDERLINE.test(under)) continue;
    if (under.trim().length < Math.max(3, Math.floor(text.length * 0.7))) continue;
    if (i > 0 && !blank(lines[i - 1]) && !UNDERLINE.test(lines[i - 1])) continue; // a paragraph line, not a title
    const over = i > 0 && UNDERLINE.test(lines[i - 1]) && lines[i - 1].trim()[0] === under.trim()[0];
    const style = `${under.trim()[0]}${over ? '^' : ''}`;
    if (!styles.includes(style)) styles.push(style);
    out.push({ line: over ? i - 1 : i, skip: over ? 3 : 2, level: styles.indexOf(style) + 1, title: text });
    i++;
  }
  return out;
}

function numberedHeads(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || l.length > 110 || (i > 0 && !blank(lines[i - 1]))) continue;
    const m = NUMBERED.exec(l);
    if (!m) continue;
    const title = m[2].trim();
    if (/[.,;]$/.test(title) || !/^[\p{Lu}\d"'(]/u.test(title) || words(title) > 14) continue;
    const next = lines.slice(i + 1).find(x => x.trim());
    if (next === undefined) continue;
    const level = m[1].split('.').length;
    out.push({ line: i, skip: 1, level, title: l, number: m[1] });
  }
  // Mostly increasing numbers at the top level, or it is a numbered list rather than headings.
  const tops = out.filter(h => h.level === 1 && /^\d+$/.test(h.number)).map(h => Number(h.number));
  let rising = 0;
  for (let k = 1; k < tops.length; k++) if (tops[k] > tops[k - 1]) rising++;
  if (tops.length >= 2 && rising < (tops.length - 1) * 0.6) return [];
  return out.length >= 2 ? out : [];
}

function capsHeads(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (l.length < 3 || l.length > 72 || /[.,;]$/.test(l) || words(l) > 10) continue;
    if (i > 0 && !blank(lines[i - 1])) continue;
    const { letters, upper } = lettersOf(l);
    if (letters < 3 || upper / letters < 0.85) continue;
    if (!lines.slice(i + 1, i + 3).some(x => x.trim())) continue;
    out.push({ line: i, skip: 1, level: 1, title: l.replace(/:$/, '') });
  }
  return out.length >= 2 ? out : [];
}

function colonHeads(lines) {
  const out = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const l = lines[i].trim();
    if (!/^\p{Lu}[^:]{1,58}:$/u.test(l) || words(l) > 8 || (i > 0 && !blank(lines[i - 1])) || blank(lines[i + 1])) continue;
    out.push({ line: i, skip: 1, level: 1, title: l.slice(0, -1) });
  }
  return out.length >= 3 ? out : [];
}

// No headings: parts of a few paragraphs, titled by their first words.
function paragraphParts(lines, target = 260) {
  const out = [];
  let start = -1, count = 0;
  const flush = end => {
    if (start < 0) return;
    const first = lines.slice(start, end).join(' ').replace(/\s+/g, ' ').trim();
    const sentence = (first.match(/^.{1,90}?[.!?](?=\s|$)/) || [first.slice(0, 70)])[0];
    const w = sentence.split(' ');
    out.push({ line: start, skip: 0, level: 1, title: w.length > 9 ? `${w.slice(0, 9).join(' ')}…` : sentence.replace(/[.!?]$/, '') });
    start = -1; count = 0;
  };
  for (let i = 0; i <= lines.length; i++) {
    if (i === lines.length) { flush(i); break; }
    if (start < 0 && lines[i].trim()) start = i;
    if (start >= 0) count += words(lines[i]);
    if (count >= target && blank(lines[i]) ) flush(i);
  }
  return out.length >= 2 ? out : [];
}

function sectionsFrom(lines, heads, fileName, extra = {}) {
  heads.sort((a, b) => a.line - b.line);
  const N = lines.length;
  const text = (a, b) => lines.slice(a, b).join('\n').replace(/^\n+|\s+$/g, '');
  const firstLine = heads.length ? heads[0].line : N;
  const preamble = { body: text(0, firstLine), lineStart: 1, lineEnd: firstLine, render: 'text' };
  const list = heads.map((h, k) => {
    const end = k + 1 < heads.length ? heads[k + 1].line : N;
    return { level: h.level, title: h.title.trim() || 'Untitled', body: text(h.line + h.skip, end), lineStart: h.line + 1, lineEnd: end, render: 'text' };
  });
  return buildTree({ fileName, heads: list, preamble, root: { lineStart: 1, lineEnd: 0, render: 'text', ...extra.root }, titleFromHeading: extra.titleFromHeading !== false });
}

// ── Logs ──
const STAMP = String.raw`(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?|[A-Z][a-z]{2}\s+\d{1,2}\s\d{2}:\d{2}:\d{2}|\[?\d{2}\/[A-Z][a-z]{2}\/\d{4}:\d{2}:\d{2}:\d{2}[^\]]*\]?|\d{2}:\d{2}:\d{2}(?:[.,]\d+)?)`;
const LEVEL = /\b(TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|ERR|SEVERE|FATAL|CRIT(?:ICAL)?|EMERG|ALERT)\b/;
const START = new RegExp(`^\\s*\\[?${STAMP}`);
const SEVERITY = ['FATAL', 'ERROR', 'WARN', 'NOTICE', 'INFO', 'DEBUG', 'TRACE'];
const levelName = raw => {
  const l = raw.toUpperCase();
  if (/^(FATAL|EMERG|ALERT|CRIT)/.test(l)) return 'FATAL';
  if (/^(ERR|SEVERE)/.test(l)) return 'ERROR';
  if (l.startsWith('WARN')) return 'WARN';
  return SEVERITY.includes(l) ? l : 'INFO';
};

function looksLikeLog(lines, ext) {
  const sample = lines.filter(l => l.trim()).slice(0, 300);
  if (!sample.length) return false;
  const hits = sample.filter(l => START.test(l) && LEVEL.test(l.slice(0, 120))).length;
  return hits / sample.length >= (ext === 'log' ? 0.2 : 0.4);
}

// One message pattern per distinct shape: numbers, ids, hashes, addresses and quoted values become placeholders.
function pattern(message) {
  return message
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '<email>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<ip>')
    .replace(/\b0x[0-9a-f]+\b|\b[0-9a-f]{12,}\b/gi, '<hex>')
    .replace(/"[^"]{0,200}"|'[^']{0,200}'/g, '"…"')
    .replace(/\b\d+(?:[.,:]\d+)*\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

function parseLog(lines, fileName) {
  const entries = [];
  lines.forEach((l, i) => {
    if (START.test(l)) {
      const head = l.slice(0, 160);
      const lv = LEVEL.exec(head);
      const stamp = new RegExp(`^\\s*\\[?(${STAMP})`).exec(l)?.[1] || '';
      const msg = lv ? l.slice(l.indexOf(lv[0]) + lv[0].length).replace(/^[\]\s:|-]+/, '') : l.replace(START, '');
      entries.push({ line: i + 1, level: lv ? levelName(lv[1]) : 'INFO', stamp, msg, text: [l] });
    } else if (entries.length && l.trim()) {
      const e = entries[entries.length - 1];
      if (e.text.length < 30) e.text.push(l);
    }
  });
  const byLevel = new Map();
  for (const e of entries) {
    if (!byLevel.has(e.level)) byLevel.set(e.level, new Map());
    const groups = byLevel.get(e.level);
    const key = pattern(e.msg) || '(empty message)';
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, count: 0, first: e, last: e, examples: [] }));
    g.count++;
    g.last = e;
    if (g.examples.length < 3) g.examples.push(e);
  }
  const counts = Object.fromEntries([...byLevel].map(([lv, groups]) => [lv, [...groups.values()].reduce((s, g) => s + g.count, 0)]));
  const first = entries[0]?.stamp || '', last = entries[entries.length - 1]?.stamp || '';
  const levels = SEVERITY.filter(lv => byLevel.has(lv));
  const summary = `${entries.length.toLocaleString('en')} log entries${first ? ` from ${first} to ${last}` : ''}.\n\n${levels.map(lv => `- **${lv}**: ${counts[lv].toLocaleString('en')}`).join('\n')}`;
  const heads = [];
  for (const lv of levels) {
    const groups = [...byLevel.get(lv).values()].sort((a, b) => b.count - a.count);
    const shown = groups.slice(0, 40);
    const rest = groups.slice(40);
    heads.push({ level: 1, title: `${lv} · ${counts[lv].toLocaleString('en')}`, body: `${counts[lv].toLocaleString('en')} ${lv} entries in ${groups.length.toLocaleString('en')} message patterns.\n\nMost frequent:\n\n${shown.slice(0, 8).map(g => `- ${g.count}× \`${g.key.replace(/`/g, "'")}\``).join('\n')}`,
      lineStart: groups[0].first.line, lineEnd: groups[0].first.line, render: 'md', tag: `${lv} · ${groups.length} PATTERNS` });
    for (const g of shown) {
      const sample = g.examples.map(e => e.text.join('\n')).join('\n');
      heads.push({ level: 2, title: g.key.length > 70 ? `${g.key.slice(0, 69)}…` : g.key,
        body: `**${g.count.toLocaleString('en')}×** · first at line ${g.first.line}${g.first.stamp ? ` (${g.first.stamp})` : ''} · last at line ${g.last.line}${g.last.stamp ? ` (${g.last.stamp})` : ''}\n\nPattern: \`${g.key.replace(/`/g, "'")}\`\n\n\`\`\`\n${sample.slice(0, 2400)}\n\`\`\``,
        lineStart: g.first.line, lineEnd: g.first.line, render: 'md', tag: `${g.count.toLocaleString('en')}× ${lv}`, count: g.count });
    }
    if (rest.length) heads.push({ level: 2, title: `${rest.length} rarer patterns`, body: rest.slice(0, 200).map(g => `- ${g.count}× \`${g.key.replace(/`/g, "'")}\` (line ${g.first.line})`).join('\n'), lineStart: rest[0].first.line, lineEnd: rest[0].first.line, render: 'md' });
  }
  const nodes = buildTree({ fileName, heads, root: { body: summary, render: 'md', lineStart: 1, lineEnd: 0 }, titleFromHeading: false });
  return { nodes, warning: null, meta: { kind: 'log', entries: entries.length, levels: counts, first, last } };
}

function parseText(content, fileName, { ext = '' } = {}) {
  const text = String(content).replace(/\r\n?/g, '\n').replace(/\f/g, '\n');
  const lines = text.split('\n');
  const meta = { kind: 'text', lines: lines.length, words: words(text), chars: text.length };
  if (looksLikeLog(lines, ext)) return parseLog(lines, fileName);
  const atx = lines.filter(l => /^#{1,6}\s+\S/.test(l) && !/^#!/.test(l)).length;
  if (atx >= 2 && !['rst', 'adoc', 'asciidoc', 'org'].includes(ext)) {
    const md = parseMarkdown(text, fileName);
    return { nodes: md.nodes, warning: md.warning, meta: { ...meta, style: 'markdown' } };
  }
  const finders = [
    ['asciidoc', () => (['adoc', 'asciidoc'].includes(ext) || lines.filter(l => /^={1,6}\s+\S/.test(l)).length >= 2 ? asciidocHeads(lines) : [])],
    ['org', () => (ext === 'org' ? orgHeads(lines) : [])],
    ['underlined', () => underlineHeads(lines)],
    ['numbered', () => numberedHeads(lines)],
    ['capitals', () => capsHeads(lines)],
    ['labels', () => colonHeads(lines)],
  ];
  for (const [style, find] of finders) {
    const heads = find();
    if (heads.length >= (style === 'underlined' || style === 'asciidoc' || style === 'org' ? 1 : 2)) {
      return { nodes: sectionsFrom(lines, heads, fileName, { titleFromHeading: style !== 'numbered' && style !== 'labels' }), warning: null, meta: { ...meta, style } };
    }
  }
  const parts = paragraphParts(lines);
  if (parts.length) return { nodes: sectionsFrom(lines, parts, fileName, { titleFromHeading: false }), warning: 'No headings found, so the text is split into parts of a few paragraphs.', meta: { ...meta, style: 'parts' } };
  return { nodes: sectionsFrom(lines, [], fileName), warning: null, meta: { ...meta, style: 'single' } };
}

module.exports = { parseText, parseLog, looksLikeLog, pattern, underlineHeads, numberedHeads, capsHeads };
