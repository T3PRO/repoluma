// Code and data files → sections: the statements of a SQL script, the keys of JSON and YAML, the headers of
// configuration files, the elements of XML, the classes and functions of source code; other text in blocks.
// An outline is a list of ranges { title, from, to, at, kids } (1-based lines; `at` is the line that names the range).
// A section shows its own lines; each section inside it is folded into one line, so every line is shown once.
const { buildTree } = require('./tree');
const { statements } = require('../schema/sql');
const { MARKS } = require('../schema/read');
const { langOf } = require('../repo/langs');

const MAX_SECTIONS = 2500;
const MAX_BODY = 400 * 1024; // the most text one section shows
const MAX_ITEMS = 120; // list items that get a section of their own; the rest share one
const DEPTH = 3;
const n0 = n => Number(n).toLocaleString('en');
const linesTag = n => `${n0(n)} LINE${n === 1 ? '' : 'S'}`;
const blank = l => !l || !l.trim();
const cut = (s, max = 76) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
const COMMENT = /^\s*(--|#(?!!)|\/\/|\/\*|\*|;|<!--|rem\b)/i;
// The words of a comment, without its marks and rulers.
const commentText = l => l.replace(/^\s*(--+|#+|\/\/+|\/\*+|\*+(?!\/)|;+|<!--|rem\b)/i, '').replace(/(\*+\/|-->)\s*$/, '').replace(/^[\s=\-*#~_+|]+|[\s=\-*#~_+|]+$/g, '').trim();
const firstWords = (lines, from, to) => { for (let i = from; i <= to; i++) { const t = commentText(lines[i - 1]); if (/\p{L}/u.test(t)) return t; } return ''; };

// Comment lines just above a range belong to it.
function above(lines, from, floor) {
  let i = from;
  while (i - 1 > floor && COMMENT.test(lines[i - 2])) i--;
  return i;
}

// A line belongs to one range: of ranges that share a line, the later one is dropped. A group has no line of its own.
function clean(ranges, floor = 0, last = Infinity) {
  const out = [];
  let end = floor;
  for (const r of ranges) {
    if (r.from <= end || r.to < r.from || r.to > last) continue;
    end = r.to;
    out.push({ ...r, kids: clean(r.kids || [], r.group ? r.from - 1 : r.at, r.to) });
  }
  return out;
}

// Ranges that begin where `find(line)` gives a title and run to the next one.
function byStarts(lines, find) {
  const out = [];
  lines.forEach((l, i) => {
    const title = find(l, i);
    if (!title) return;
    const at = i + 1, from = above(lines, at, out.length ? out[out.length - 1].at : 0);
    if (out.length) out[out.length - 1].to = from - 1;
    out.push({ title: cut(title), from, at, to: lines.length, kids: [] });
  });
  for (const r of out) while (r.to > r.at && blank(lines[r.to - 1])) r.to--;
  return out;
}

// Paragraphs with a comment as their title; without such comments, blocks of a readable size.
function blocks(lines) {
  const paras = [];
  for (let i = 1; i <= lines.length; i++) {
    if (blank(lines[i - 1])) continue;
    const from = i;
    while (i < lines.length && !blank(lines[i])) i++;
    paras.push({ from, to: i, titled: COMMENT.test(lines[from - 1]) && firstWords(lines, from, i) });
  }
  if (paras.filter(p => p.titled).length >= 2) {
    const out = [];
    for (const p of paras) {
      if (p.titled) out.push({ title: cut(p.titled), from: p.from, at: p.from, to: p.to, kids: [] });
      else if (out.length) out[out.length - 1].to = p.to;
    }
    return out;
  }
  if (lines.length <= 80) return [];
  const out = [];
  for (const p of paras) {
    const last = out[out.length - 1];
    if (last && last.to - last.from < 40 && p.to - last.from < 120) last.to = p.to;
    else out.push({ title: cut(p.titled || lines[p.from - 1], 60), from: p.from, at: p.from, to: p.to, kids: [] });
  }
  return out.length > 1 ? out : [];
}

// ── SQL ──
const MODIFIERS = new Set(['or', 'replace', 'unique', 'temporary', 'temp', 'global', 'local', 'unlogged', 'if', 'not', 'exists', 'concurrently', 'only', 'recursive', 'clustered', 'nonclustered']);
const KINDS = new Set(['table', 'view', 'index', 'function', 'procedure', 'trigger', 'type', 'schema', 'sequence', 'extension', 'database', 'role', 'user', 'policy', 'domain', 'materialized', 'foreign']);
function nameAt(tk, i) {
  let out = '';
  for (; i < tk.length; i++) {
    if (tk[i].t === 'id' || tk[i].t === 'qid') out += tk[i].v;
    else if (tk[i].v === '.' && out) { out += '.'; continue; } else break;
    if (tk[i + 1]?.v !== '.') break;
  }
  return out;
}
const lower = t => (t?.t === 'id' ? t.v.toLowerCase() : '');
const phrase = tk => tk.map(t => t.v).join(' ').replace(/ ?([.()]) ?/g, '$1').replace(/ ,/g, ',');
function sqlTitle(tk) {
  const verb = lower(tk[0]);
  const V = verb.toUpperCase();
  const next = word => { let d = 0; for (let i = 1; i < tk.length; i++) { if (tk[i].v === '(' && tk[i].t === 'op') d++; else if (tk[i].v === ')' && tk[i].t === 'op') d--; else if (!d && lower(tk[i]) === word) return i; } return -1; };
  if (['create', 'alter', 'drop', 'comment', 'refresh'].includes(verb)) {
    let i = 1;
    const kind = [];
    while (i < tk.length && (MODIFIERS.has(lower(tk[i])) || lower(tk[i]) === 'on')) i++;
    while (KINDS.has(lower(tk[i]))) kind.push(tk[i++].v.toUpperCase());
    while (MODIFIERS.has(lower(tk[i]))) i++;
    if (kind.length) return `${V} ${kind.join(' ')} ${nameAt(tk, i)}`;
  }
  if (['insert', 'merge', 'replace'].includes(verb)) return `${V} INTO ${nameAt(tk, lower(tk[1]) === 'into' ? 2 : 1)}`;
  if (verb === 'update' || verb === 'truncate' || verb === 'copy') return `${V} ${nameAt(tk, ['table', 'only'].includes(lower(tk[1])) ? 2 : 1)}`;
  if (verb === 'delete') return `DELETE FROM ${nameAt(tk, lower(tk[1]) === 'from' ? 2 : 1)}`;
  if (verb === 'select' || verb === 'with') {
    const main = verb === 'with' ? ['select', 'insert', 'update', 'delete'].map(next).filter(i => i > 0).sort((a, b) => a - b)[0] : 0;
    if (main) return sqlTitle(tk.slice(main));
    const f = next('from');
    const from = f > 0 ? nameAt(tk, f + 1) : '';
    return from ? `SELECT FROM ${from}` : `SELECT ${phrase(tk.slice(1, 7))}`;
  }
  return `${V} ${phrase(tk.slice(1, 7))}`.trim();
}

// Dump tools write a comment above every object: pg_dump ("Name: users; Type: TABLE; …") and mysqldump ("Table structure
// for table `users`"). → { name, type } or null.
function dumpHead(comment) {
  const pg = /^(?:Data for )?Name: (.+?); Type: ([A-Z ]+);/.exec(comment);
  if (pg) return { name: pg[1], type: pg[2] };
  const my = /^(Table structure|Dumping data|Temporary (?:table|view) structure|Final view structure) for (?:table|view) [`'"]?([^`'"]+)/i.exec(comment);
  return my ? { name: my[2], type: /data/i.test(my[1]) ? 'TABLE DATA' : /view/i.test(my[1]) ? 'VIEW' : 'TABLE' } : null;
}
const DUMP_GROUPS = { TABLE: 'Tables', SEQUENCE: 'Tables', 'SEQUENCE OWNED BY': 'Tables', 'TABLE ATTACH': 'Tables', VIEW: 'Views', 'MATERIALIZED VIEW': 'Views', 'TABLE DATA': 'Table data', 'SEQUENCE SET': 'Sequence values',
  DEFAULT: 'Defaults', CONSTRAINT: 'Keys and constraints', 'CHECK CONSTRAINT': 'Keys and constraints', INDEX: 'Indexes', 'FK CONSTRAINT': 'Foreign keys', TYPE: 'Types', FUNCTION: 'Functions', TRIGGER: 'Triggers', EXTENSION: 'Extensions', COMMENT: 'Comments', ACL: 'Access rights', 'DEFAULT ACL': 'Access rights' };
// A dump: one section per object with the statements that belong to it, and the objects of one kind together.
function dumpOutline(list) {
  const objects = [];
  for (const s of list) {
    const last = objects[objects.length - 1];
    if (!s.dump && !last) objects.push({ title: 'Settings', from: s.from, at: s.at, to: s.to, kids: [] });
    else if (!s.dump || (last?.type === 'TABLE' && (/^SEQUENCE( OWNED BY)?$/.test(s.dump.type) ? s.dump.name.startsWith(last.title) : s.dump.type === 'TABLE DATA' && s.dump.name === last.title))) last.to = s.to;
    else objects.push({ title: cut(s.dump.name), type: s.dump.type, from: s.from, at: s.at, to: s.to, kids: [] });
  }
  const groups = [];
  for (const o of objects) {
    const name = o.type ? DUMP_GROUPS[o.type] || cut(o.type.toLowerCase().replace(/^./, c => c.toUpperCase())) : null;
    const g = groups[groups.length - 1];
    if (g && name && g.name === name) g.kids.push(o); else groups.push({ name, kids: [o] });
  }
  return groups.map(({ name, kids }) => (kids.length === 1 ? { ...kids[0], title: cut(name ? `${kids[0].type} ${kids[0].title}` : kids[0].title) } : { title: `${name} · ${n0(kids.length)}`, group: true, from: kids[0].from, at: kids[0].at, to: kids[kids.length - 1].to, kids }));
}

function sqlOutline(text, lines) {
  const list = [];
  let end = 0;
  for (const st of statements(text)) {
    const at = st.tokens[0].line;
    let to = Math.max(at, st.tokens[st.tokens.length - 1].line);
    while (to < lines.length && /^\s*;/.test(lines[to])) to++;
    // The rows after COPY … FROM stdin belong to it, up to the line that ends them.
    if (lower(st.tokens[0]) === 'copy' && st.tokens.some(t => lower(t) === 'stdin')) { const stop = lines.indexOf('\\.', to); if (stop >= 0) to = stop + 1; }
    const plain = cut(sqlTitle(st.tokens));
    // The comment right above names the statement: up to one blank line may stand between them.
    let c = at - 1;
    while (c > end && blank(lines[c - 1])) c--;
    let from = at, named = '';
    if (c > end && at - c <= 2 && (COMMENT.test(lines[c - 1]) || /\*\/\s*$/.test(lines[c - 1]))) {
      from = c;
      if (/\*\/\s*$/.test(lines[c - 1])) while (from > end + 1 && !/^\s*\/\*/.test(lines[from - 1])) from--;
      while (from - 1 > end && COMMENT.test(lines[from - 2])) from--;
      named = firstWords(lines, from, c);
    }
    const last = list[list.length - 1];
    if (at <= end && last) last.to = Math.max(last.to, to); // two statements on one line
    else list.push({ plain, named, dump: dumpHead(named), from, at, to });
    end = Math.max(end, to);
  }
  if (list.filter(s => s.dump).length > 2) return { ranges: dumpOutline(list), unit: 'PARTS' };
  const out = [];
  for (const { plain, named, from, at, to } of list) {
    const last = out[out.length - 1];
    if (last && !named && !last.named && last.plain === plain) { last.to = to; last.count++; } // a run of the same statement
    else out.push({ title: cut(named) || plain, plain, named: !!named, verb: /^(SET|SELECT|GRANT|REVOKE)\b/.exec(plain)?.[0] || plain.split(' ').slice(0, 2).join(' '), count: 1, from, at, to, kids: [] });
  }
  for (const r of out) if (r.count > 1) r.title = `${r.plain} × ${n0(r.count)}`;
  if (out.length <= 40) return { ranges: out, unit: 'STATEMENTS' };
  // Many statements: a run of the same kind becomes one section that holds them.
  const groups = [];
  for (const r of out) {
    const g = groups[groups.length - 1];
    if (g?.verb === r.verb) g.kids.push(r);
    else groups.push({ verb: r.verb, kids: [r] });
  }
  return { ranges: groups.flatMap(g => (g.kids.length < 4 ? g.kids : [{ title: `${g.verb} × ${n0(g.kids.length)}`, group: true, from: g.kids[0].from, at: g.kids[0].at, to: g.kids[g.kids.length - 1].to, kids: g.kids }])), unit: 'PARTS' };
}

// ── JSON ── A reader that keeps line numbers and accepts comments, trailing commas and unquoted keys.
const LABELS = ['name', 'title', 'id', 'key', 'label', 'displayName', 'type', 'path', 'url'];
function jsonOutline(text) {
  let i = 0, line = 1, count = 0;
  const fail = what => { const e = new Error(what); e.line = line; throw e; };
  const space = () => {
    for (;;) {
      const c = text[i];
      if (c === '\n') { line++; i++; } else if (c === ' ' || c === '\t' || c === '\r' || c === '\uFEFF') i++;
      else if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; } else if (c === '/' && text[i + 1] === '*') {
        const j = text.indexOf('*/', i + 2);
        if (j < 0) fail('a comment is never closed');
        for (; i < j + 2; i++) if (text[i] === '\n') line++;
      } else return c;
    }
  };
  const string = () => {
    const q = text[i], from = ++i;
    for (; i < text.length && text[i] !== q; i++) { if (text[i] === '\\') i++; else if (text[i] === '\n') fail('a text in quotes is never closed'); }
    if (i >= text.length) fail('a text in quotes is never closed');
    return text.slice(from, i++);
  };
  const scalar = () => { if (text[i] === '"' || text[i] === "'") return string(); const m = /^[^\s,\]}:/]+/.exec(text.slice(i, i + 400)); if (!m) fail(text[i] === undefined ? 'the file ends too early' : `“${text[i]}” is not expected here`); i += m[0].length; return m[0]; };
  function value(depth) {
    const c = space();
    const node = { from: line, to: line, type: 'scalar', kids: [], size: 0, label: null };
    if (c !== '{' && c !== '[') { node.value = scalar(); return node; }
    const object = c === '{';
    node.type = object ? 'object' : 'array';
    i++;
    const labels = {};
    for (;;) {
      const d = space();
      if (d === undefined) fail(`the ${node.type} from line ${node.from} is never closed`);
      if (d === (object ? '}' : ']')) { i++; break; }
      const at = line;
      let key = null;
      if (object) { key = scalar(); if (space() !== ':') fail(`a colon is missing after “${cut(key, 30)}”`); i++; }
      const kid = value(depth + 1);
      node.size++;
      if (kid.type === 'scalar') { if (object && LABELS.includes(key)) labels[key] = kid.value; } else if (depth < DEPTH && count < MAX_SECTIONS) { count++; node.kids.push({ ...kid, from: at, at, key: key ?? node.size - 1 }); }
      const e = space();
      if (e === ',') i++;
      else if (e !== (object ? '}' : ']')) fail(e === undefined ? `the ${node.type} from line ${node.from} is never closed` : 'a comma is missing');
    }
    node.to = line;
    const k = LABELS.find(x => labels[x]);
    node.label = k ? labels[k] : null;
    return node;
  }
  const root = value(0);
  if (space() !== undefined) fail('there is more text after the end of the data');
  const shape = (node, level) => {
    const list = node.type === 'array';
    let kids = node.kids.filter(k => k.to > k.from && (level === 1 || k.size && (k.kids.length || k.to - k.from >= 7)));
    const rest = list && kids.length > MAX_ITEMS ? kids.slice(MAX_ITEMS) : [];
    if (rest.length) kids = kids.slice(0, MAX_ITEMS);
    const out = kids.map(k => ({ title: cut(list ? `${k.label ? `${k.label} ` : ''}[${k.key}]` : `${k.key}${k.type === 'array' ? ` [${n0(k.size)}]` : ''}`), from: k.from, at: k.at, to: k.to, kids: level < DEPTH ? shape(k, level + 1) : [] }));
    if (rest.length) out.push({ title: `${n0(rest.length)} more items`, from: rest[0].from, at: rest[0].from, to: rest[rest.length - 1].to, kids: [] });
    return out;
  };
  return { ranges: shape(root, 1), type: root.type, size: root.size };
}

// ── YAML ── Keys and list items by their indentation; a value of one line stays with its parent.
function yamlOutline(lines) {
  const indent = l => /^ */.exec(l)[0].length;
  const skip = new Set(); // lines inside | and > texts
  for (let i = 0; i < lines.length; i++) {
    if (skip.has(i) || !/(:|-)\s*[|>][+-]?\d*\s*(#.*)?$/.test(lines[i])) continue;
    const base = indent(lines[i]);
    for (let j = i + 1; j < lines.length && (blank(lines[j]) || indent(lines[j]) > base); j++) skip.add(j);
  }
  const live = i => !blank(lines[i - 1]) && !/^\s*#/.test(lines[i - 1]) && !skip.has(i - 1) && !/^(---|\.\.\.)/.test(lines[i - 1]);
  const labelOf = (from, to, min) => {
    for (let i = from; i <= Math.min(to, from + 40); i++) {
      const m = /^\s*(?:-\s+)?["']?(name|id|title|key|uses|image|alert|record|path|kind)["']?\s*:\s*(\S.*?)\s*$/.exec(lines[i - 1]);
      if (m && (i === from || indent(lines[i - 1]) <= min + 4) && !/^[|>&*{[]/.test(m[2])) return m[2].replace(/^["']|["']$/g, '').replace(/\s+#.*$/, '');
    }
    return '';
  };
  function items(from, to, level) {
    let min = Infinity;
    for (let i = from; i <= to; i++) if (live(i)) min = Math.min(min, indent(lines[i - 1]));
    const starts = [];
    for (let i = from; i <= to; i++) if (live(i) && indent(lines[i - 1]) === min) starts.push(i);
    const list = starts.length > 0 && starts.every(s => /^\s*-(\s|$)/.test(lines[s - 1]));
    const out = [];
    starts.forEach((s, k) => {
      let end = (starts[k + 1] || to + 1) - 1;
      while (end > s && !live(end) && !skip.has(end - 1)) end--;
      while (end > s && blank(lines[end - 1])) end--;
      if (end <= s) return;
      // A list may start at the indentation of its key.
      const key = /^\s*["']?([^"'#][^:]*?)["']?\s*:(\s|$)/.exec(lines[s - 1])?.[1];
      const title = list ? labelOf(s, end, min) || `[${k}]` : key;
      if (!title || (level > 1 && end - s < 3)) return;
      const first = list ? s : s + 1;
      out.push({ title: cut(title), from: above(lines, s, out.length ? out[out.length - 1].to : from - 1), at: s, to: end, kids: level < DEPTH && end - s > 5 ? (list ? inside(s, end, min, level) : items(first, end, level + 1)) : [] });
    });
    if (out.length <= MAX_ITEMS) return out;
    return [...out.slice(0, MAX_ITEMS), { title: `${n0(out.length - MAX_ITEMS)} more items`, from: out[MAX_ITEMS].from, at: out[MAX_ITEMS].at, to: out[out.length - 1].to, kids: [] }];
  }
  // The keys of a list item, below its first line.
  const inside = (s, end, min, level) => items(s + 1, end, level + 1);
  // Several documents in one file (Kubernetes): one section each, named by its kind and name.
  const seps = lines.map((l, i) => (/^---(\s|$)/.test(l) ? i + 1 : 0)).filter(Boolean);
  const cuts = [0, ...seps, lines.length + 1];
  const docs = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    let from = cuts[k] + 1, to = cuts[k + 1] - 1;
    while (from <= to && blank(lines[from - 1])) from++;
    while (to > from && blank(lines[to - 1])) to--;
    if (from <= to && lines.slice(from - 1, to).some((l, j) => live(from + j))) docs.push([from, to]);
  }
  if (docs.length < 2) return items(1, lines.length, 1);
  return docs.map(([from, to], k) => {
    const part = lines.slice(from - 1, to);
    const kind = part.map(l => /^kind:\s*(\S+)/.exec(l)?.[1]).find(Boolean);
    const at = part.findIndex(l => /^metadata:/.test(l));
    const name = at >= 0 ? part.slice(at + 1, at + 12).map(l => /^\s+name:\s*(\S+)/.exec(l)?.[1]).find(Boolean) : null;
    return { title: cut([kind, name].filter(Boolean).join(' ') || `Document ${k + 1}`), from, at: from, to, kids: items(from, to, 2) };
  });
}

// ── XML ── Elements inside the root element, named by their tag and a name-like attribute or child.
function xmlOutline(text) {
  const root = { kids: [], from: 1, to: 1 };
  const stack = [root];
  let line = 1, at = 0, count = 0;
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
  const lines = s => (s.match(/\n/g) || []).length;
  for (const m of text.matchAll(re)) {
    line += lines(text.slice(at, m.index));
    const from = line;
    line += lines(m[0]);
    at = m.index + m[0].length;
    if (!m[2]) continue;
    const top = stack[stack.length - 1];
    if (m[1]) {
      const k = stack.map(x => x.tag).lastIndexOf(m[2]);
      if (k > 0) { stack[k].to = line; if (!stack[k].label && stack[k].kids.length === 0 && /name|id|title|artifactId/i.test(m[2]) && k > 0) stack[k - 1].label ||= cut(text.slice(stack[k].open, m.index), 40); stack.length = k; }
      continue;
    }
    const attr = /\s(?:name|id|key|title|type|ref|path)\s*=\s*["']([^"']+)["']/i.exec(m[3])?.[1];
    const node = { tag: m[2], label: attr || '', from, to: line, kids: [], open: at };
    if (stack.length <= DEPTH + 1 && count < MAX_SECTIONS * 4) { top.kids.push(node); count++; }
    if (!m[4]) stack.push(node);
  }
  const shape = (node, level) => {
    const kids = node.kids.filter(k => k.to > k.from && (level === 1 || k.to - k.from >= 5));
    const out = kids.slice(0, MAX_ITEMS).map(k => ({ title: cut(k.label ? `${k.tag} ${k.label}` : k.tag), from: k.from, at: k.from, to: k.to, kids: level < DEPTH ? shape(k, level + 1) : [] }));
    if (kids.length > MAX_ITEMS) out.push({ title: `${n0(kids.length - MAX_ITEMS)} more elements`, from: kids[MAX_ITEMS].from, at: kids[MAX_ITEMS].from, to: kids[kids.length - 1].to, kids: [] });
    return out;
  };
  return shape(root.kids.length === 1 ? root.kids[0] : root, 1);
}

// ── Source code ──
function pythonOutline(lines) {
  const HEAD = /^(\s*)(?:async\s+)?(def|class)\s+(\w+)/;
  const find = (from, to, indent, level) => {
    const out = [];
    for (let i = from; i <= to; i++) {
      const m = HEAD.exec(lines[i - 1]);
      if (!m || m[1].length !== indent) continue;
      let start = i;
      while (start - 1 >= from && start - 1 > (out[out.length - 1]?.to || 0) && (COMMENT.test(lines[start - 2]) || /^\s*@/.test(lines[start - 2])) && /^\s*/.exec(lines[start - 2])[0].length === indent) start--;
      let end = i, open = true;
      for (let j = i + 1; j <= to; j++) {
        const l = lines[j - 1];
        if (blank(l)) continue;
        const d = /^\s*/.exec(l)[0].length;
        if (d <= indent && !(open && /^\s*[)\]}]/.test(l)) && !/^\s*#/.test(l)) break;
        if (d > indent) open = open && !/:\s*(#.*)?$/.test(lines[i - 1]);
        if (d > indent || /^\s*[)\]}]/.test(l)) end = j;
      }
      const inner = m[2] === 'class' && level < 2 ? lines.slice(i, end).map(l => HEAD.exec(l)?.[1].length).filter(d => d > indent) : [];
      out.push({ title: m[2] === 'class' ? `class ${m[3]}` : `${m[3]}()`, from: start, at: i, to: end, kids: inner.length && end - i > 12 ? find(i + 1, end, Math.min(...inner), level + 1) : [] });
      i = end;
    }
    return out;
  };
  return find(1, lines.length, 0, 1);
}

const CALL = [/^\s*(?:await\s+|return\s+)?([\w$.]+)\(\s*(['"`])(.+?)\2/, m => `${m[1]} ${m[3]}`]; // test('…'), app.get('…')
const NAMED = [
  [/\b(class|interface|enum|struct|trait|namespace|module|record|object|union|protocol|extension|package|message|service|input|scalar)\s+([\w.$<>:-]+)/, m => `${m[1]} ${m[2]}`],
  [/\bimpl\b\s*(?:<[^>]*>)?\s*(.+)$/, m => `impl ${m[1]}`], [/\b(?:function\*?|func|fn|fun|sub)\s+(?:\([^)]*\)\s*)?([\w$.]+)/, m => `${m[1]}()`],
  [/^\s*(?:export\s+)?(?:default\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=/, m => m[1]], [/^\s*(?:module\.)?exports(?:\.([\w$]+))?\s*=/, m => `exports${m[1] ? `.${m[1]}` : ''}`],
  [/^\s*(?:(?:public|private|protected|static|final|abstract|async|override|virtual|readonly|get|set|export|inline|const|unsigned|extern)\s+)*(?:[\w$<>[\],.?*&:]+\s+)*?[*&]?([\w$~]+)\s*\([^)]*\)?[^;=]*$/, m => (/^(if|for|while|switch|catch|return|with|do|else|try)$/.test(m[1]) ? '' : `${m[1]}()`)],
];
const HOLDS = /\b(class|interface|namespace|module|impl|trait|struct|object|extension|protocol|service|package|describe|suite|enum)\b/;
// Blocks in braces, for the C family, JavaScript, Go, Rust, CSS, Terraform, nginx and similar files.
function braceOutline(lines, { hash = false } = {}) {
  const root = { kids: [] };
  const stack = [root];
  let state = null; // the open quote, or '/*'
  let head = 0, text = '';
  for (let n = 1; n <= lines.length; n++) {
    const l = lines[n - 1];
    if (state !== '/*' && state !== '`') state = null;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (state === '/*') { if (c === '*' && l[i + 1] === '/') { state = null; i++; } continue; }
      if (state) { if (c === '\\') i++; else if (c === state) state = null; continue; }
      if (c === '/' && l[i + 1] === '*') { state = '/*'; i++; continue; }
      if ((c === '/' && l[i + 1] === '/' && l[i - 1] !== ':') || (c === '#' && hash)) break;
      if (c === '"' || c === '`' || (c === "'" && /'(?:[^'\\]|\\.)*'/.test(l.slice(i)))) { state = c; if (!text.trim()) head = n; text += c === '"' ? '"' : ''; continue; }
      if (c === '{') {
        const node = { title: text.trim(), at: head || n, from: head || n, to: n, kids: [] };
        if (stack.length <= DEPTH) stack[stack.length - 1].kids.push(node);
        stack.push(node);
        text = '';
      } else if (c === '}') {
        if (stack.length > 1) stack.pop().to = n;
        text = '';
      } else if (c === ';') text = '';
      else { if (!text.trim() && c.trim()) head = n; if (text.length < 400) text += c; }
    }
    if (text && text.length < 400) text += ' ';
  }
  const inQuotes = node => /"([^"]*)$/.test(node.title) || node.title.includes('""');
  const shape = (kids, level, floor) => {
    const out = [];
    for (const k of kids) {
      const head = lines.slice(k.at - 1, Math.min(k.to, k.at + 3)).join(' ').split('{')[0].trim();
      if (k.to <= k.from) continue;
      let title = '';
      for (const [t, rules] of [[head, [CALL]], [inQuotes(k) ? '' : k.title, NAMED], [head, NAMED]]) for (const [re, name] of rules) { const m = !title && re.exec(t); if (m) title = name(m); }
      title ||= (head || k.title).replace(/\s*=>$/, '');
      if (!title) continue;
      const holds = HOLDS.test(k.title) || /^\s*(server|http|stream|describe|location|resource|module)\b/.test(head);
      out.push({ title: cut(title.replace(/[=(]\s*$/, '')), from: above(lines, k.from, out[out.length - 1]?.to || floor), at: k.at, to: k.to, kids: holds && level < DEPTH && k.to - k.from > 12 ? shape(k.kids, level + 1, k.at) : [] });
    }
    return out;
  };
  return shape(root.kids, 1, 0);
}

const INI_HEAD = l => /^\s*\[+\s*([^\][]+?)\s*\]+\s*([#;].*)?$/.exec(l)?.[1];
const BRACES = new Set(['javascript', 'typescript', 'java', 'kotlin', 'scala', 'groovy', 'go', 'rust', 'c', 'cpp', 'csharp', 'fsharp', 'php', 'swift', 'objectivec', 'dart', 'css', 'scss', 'less', 'stylus', 'protobuf', 'graphql', 'r', 'perl', 'powershell', 'bash', 'nix']);

function outlineOf(text, lines, { ext, lang }) {
  const hl = lang.hl;
  if (hl === 'sql' || ['ddl', 'psql', 'pgsql', 'mysql', 'dump', 'backup'].includes(ext)) return sqlOutline(text, lines);
  if (hl === 'json') return { ...jsonOutline(text), unit: 'KEYS' };
  if (hl === 'yaml') return { ranges: yamlOutline(lines), unit: 'KEYS' };
  if (hl === 'xml') return { ranges: xmlOutline(text), unit: 'ELEMENTS' };
  if (hl === 'python') return { ranges: pythonOutline(lines), unit: 'DEFINITIONS' };
  if (hl === 'dockerfile') return { ranges: byStarts(lines, l => /^\s*FROM\s+(.+)$/i.exec(l)?.[1]), unit: 'STAGES' };
  if (hl === 'makefile') return { ranges: byStarts(lines, l => /^([\w./%$() -]+?)\s*:(?![=:])/.exec(l)?.[1]), unit: 'TARGETS' };
  if (hl === 'ini' || hl === 'properties') {
    const heads = byStarts(lines, INI_HEAD);
    if (heads.length) return { ranges: heads, unit: 'SECTIONS' };
    if (lines.some(l => /\{\s*(#.*)?$/.test(l))) return { ranges: braceOutline(lines, { hash: true }), unit: 'BLOCKS' };
  }
  if (BRACES.has(hl)) {
    let ranges = braceOutline(lines, { hash: ['bash', 'r', 'perl', 'powershell', 'nix', 'graphql'].includes(hl) });
    if (hl === 'bash') ranges = ranges.filter(r => /\(\)$/.test(r.title));
    // A script with little inside braces reads better in blocks.
    const inside = ranges.reduce((n, r) => n + r.to - r.from + 1, 0);
    const other = inside < lines.length * 0.3 ? blocks(lines) : [];
    if (ranges.length && other.length < 2) return { ranges, unit: 'DEFINITIONS' };
    return { ranges: other.length ? other : blocks(lines), unit: 'BLOCKS' };
  }
  return { ranges: blocks(lines), unit: 'BLOCKS' };
}

// partial: the text is only the start of a file, so its data cannot be complete.
function parseSource(source, name, { ext = '', partial = null } = {}) {
  const lang = langOf(name);
  let text = String(source).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const warnings = partial ? [partial] : [];
  let formatted = false;
  // Data on one long line is shown with line breaks, so it can be read.
  if ((lang.hl === 'json' || lang.hl === 'xml') && text.length > 300 && text.length / (text.split('\n').length || 1) > 400) {
    if (lang.hl === 'xml') { text = text.replace(/>\s*</g, '>\n<'); formatted = true; } else { try { text = JSON.stringify(JSON.parse(text), null, 2); formatted = true; } catch {} }
  }
  // Rows left out of a large SQL file: one comment line stands for them, and the line numbers of the file are kept.
  let real = null, count = 0, marked = null; // marked: the text for the SQL reader, which must know where rows are left out
  if (text.includes('\u0001')) {
    marked = text.replace(MARKS, '\u00010\u0001');
    const shown = text.replace(MARKS, (m, n) => ` -- ${n0(n)} lines of rows are not shown \u0002${n}\u0002`).split('\n');
    real = [];
    let line = 1;
    text = shown.map(l => { real.push(line); let more = 0; const t = l.replace(/\u0002(\d+)\u0002/g, (m, n) => { more += Number(n); return ''; }); line += 1 + more; return t.trimEnd(); }).join('\n');
    count = line - 1;
  }
  const lines = text.replace(/\n+$/, '').split('\n');
  const lineOf = n => (real ? real[n - 1] : n);
  const endOf = n => (real ? (n < real.length ? real[n] - 1 : count) : n); // the last line of the file that line n stands for
  let outline;
  try { outline = partial && lang.hl === 'json' ? { ranges: blocks(lines), unit: 'BLOCKS' } : outlineOf(marked ?? text, lines, { ext, lang }); } catch (e) {
    if (!e.line) throw e;
    warnings.unshift(`Line ${lineOf(e.line)}: ${e.message}. This is not valid ${lang.name}.`);
    outline = { ranges: blocks(lines), unit: 'BLOCKS', invalid: { line: lineOf(e.line), text: e.message } };
  }
  const heads = [];
  let total = 0;
  // The text of one section, with where its line numbers do not run on (jumps: [index, line]) and which of its lines
  // stand for a section inside it (folds: indexes, in the order of those sections).
  const own = (from, to, kids) => {
    const out = [], nums = [], folds = [];
    let at = from;
    const add = () => { nums.push(lineOf(at)); out.push(lines[at++ - 1]); };
    for (const k of kids) {
      while (at < k.from) add();
      folds.push(out.length);
      nums.push(lineOf(k.at));
      out.push(`${lines[k.at - 1].trimEnd()}  … ${n0(endOf(k.to) - lineOf(k.from) + 1)} lines`);
      at = k.to + 1;
    }
    while (at <= to) add();
    let body = out.join('\n'), shown = out.length;
    if (body.length > MAX_BODY) {
      body = body.slice(0, Math.max(body.lastIndexOf('\n', MAX_BODY), 0) || MAX_BODY);
      shown = body.split('\n').length;
      body += `\n… ${n0(Math.max(1, out.length - shown))} more lines are not shown here`;
    }
    const jumps = [];
    for (let i = 0, want = lineOf(from); i < shown; want = nums[i++] + 1) if (nums[i] !== want) jumps.push([i, nums[i]]);
    return { body, ...(jumps.length ? { jumps } : {}), ...(folds.length ? { folds: folds.filter(i => i < shown) } : {}) };
  };
  const walk = (ranges, level) => {
    const list = ranges.filter(() => total++ < MAX_SECTIONS);
    for (const r of list) {
      const slot = heads.push(null) - 1;
      const kids = walk(r.kids || [], level + 1);
      heads[slot] = { level, title: r.title, render: 'code', ...own(r.from, r.to, kids), lineStart: lineOf(r.from), lineEnd: endOf(r.to), tag: linesTag(endOf(r.to) - lineOf(r.from) + 1) };
    }
    return list;
  };
  outline.ranges = clean(outline.ranges);
  const top = walk(outline.ranges, 1);
  if (total > MAX_SECTIONS) warnings.push(`Only the first ${n0(MAX_SECTIONS)} sections are on the map.`);
  const last = endOf(lines.length);
  const nodes = buildTree({ fileName: name, heads, titleFromHeading: false, root: { render: 'code', ...own(1, lines.length, top), lineStart: 1, lineEnd: last, tag: linesTag(last) } });
  const meta = { kind: 'code', lang: lang.name === 'Other' ? 'Text' : lang.name, hl: lang.hl, lines: last, unit: outline.unit, sections: outline.ranges.length, formatted, invalid: outline.invalid || null };
  return { nodes, meta, warning: warnings.join(' ') || null };
}

module.exports = { parseSource };
