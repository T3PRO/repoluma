// Spreadsheets (xlsx, xlsm, xls, ods) and CSV files → tables → the node tree: workbook → sheets → tables → columns.
// Each table gets a header row (found or made up), column profiles, a quality score and relations to other tables.
const { slugify } = require('../parse');
const { profileTable, relateTables, describeColumn } = require('./profile');

const MAX_ROWS = 200_000;
const MAX_COLS = 400;
const MAX_CSV_CHARS = 256 * 1024 * 1024;

const filled = v => v !== null && v !== undefined && !(typeof v === 'string' && v.trim() === '');
const looksNumeric = v => typeof v === 'number' || (typeof v === 'string' && /^[+-]?[\d,]*\.?\d+%?$/.test(v.trim()));
const looksDate = v => v instanceof Date || (typeof v === 'string' && /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/.test(v.trim()));
const colName = i => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const fmt = n => n.toLocaleString('en');

// Is this row a header? Mostly distinct labels (not numbers or dates), and the next rows look different.
function isHeader(row, next) {
  const cells = row.filter(filled);
  if (cells.length < 1) return false;
  const labels = cells.filter(v => typeof v === 'string' && !looksNumeric(v) && !looksDate(v));
  if (labels.length < Math.max(1, Math.ceil(cells.length * 0.8))) return false;
  if (new Set(cells.map(v => String(v).trim().toLowerCase())).size !== cells.length) return false;
  if (!next) return true;
  const typed = next.filter(v => looksNumeric(v) || looksDate(v) || typeof v === 'boolean').length;
  const avg = cells.reduce((s, v) => s + String(v).length, 0) / cells.length;
  return typed > 0 || avg < 40;
}

// Splits a sheet's rows into blocks separated by two or more empty rows; each block with data becomes a table.
function tablesOf(rows, sheetName) {
  const blocks = [];
  let start = -1, gap = 0;
  rows.forEach((r, i) => {
    const any = r && r.some(filled);
    if (any) { if (start < 0) start = i; gap = 0; }
    else if (start >= 0 && ++gap >= 2) { blocks.push([start, i - gap + 1]); start = -1; gap = 0; }
  });
  if (start >= 0) blocks.push([start, rows.length - gap]);
  const tables = [];
  const notes = [];
  for (const [a, b] of blocks) {
    let body = rows.slice(a, b);
    let title = null;
    const firstCells = (body[0] || []).filter(filled);
    if (firstCells.length === 1 && body.length > 2 && (body[1] || []).filter(filled).length >= 2) { title = String(firstCells[0]).trim(); body = body.slice(1); }
    if (body.length < 2) { notes.push((body[0] || []).filter(filled).map(v => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v))).join(': ')); continue; }
    const width = Math.min(MAX_COLS, Math.max(...body.map(r => r.length)));
    const header = isHeader(body[0], body[1]);
    let names = header ? body[0].slice(0, width).map((v, i) => (filled(v) ? String(v).trim().replace(/\s+/g, ' ') : `Column ${colName(i)}`)) : Array.from({ length: width }, (_, i) => `Column ${colName(i)}`);
    let data = header ? body.slice(1) : body;
    // Drop columns that are empty everywhere, header included.
    const keep = names.map((n, i) => (header && filled(body[0][i])) || data.some(r => filled(r[i])));
    names = names.filter((_, i) => keep[i]);
    const index = keep.map((k, i) => (k ? i : -1)).filter(i => i >= 0);
    const truncated = data.length > MAX_ROWS;
    data = data.slice(0, MAX_ROWS).map(r => index.map(i => (r[i] === undefined ? null : r[i])));
    // Unique, readable column names.
    const seen = new Map();
    names = names.map(n => { const k = n.toLowerCase(); const c = (seen.get(k) || 0) + 1; seen.set(k, c); return c > 1 ? `${n} (${c})` : n; });
    tables.push({ title, header: names, rows: data, hasHeader: header, firstRow: a + 1 + (title ? 1 : 0), truncated, width: names.length, sheet: sheetName });
  }
  return { tables, notes };
}

const tableMd = (header, rows, n = 5) => {
  const cell = v => (v instanceof Date ? v.toISOString().slice(0, 10) : v === null || v === undefined ? '' : String(v)).replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 40);
  const cols = header.slice(0, 12);
  return [`| ${cols.map(cell).join(' | ')} |`, `| ${cols.map(() => '---').join(' | ')} |`, ...rows.slice(0, n).map(r => `| ${cols.map((_, i) => cell(r[i])).join(' | ')} |`)].join('\n');
};

// Nodes for one table's columns, under `parent`.
function columnNodes(t, parent, taken) {
  return t.profile.columns.map(c => {
    let id = `${parent.id === '#root' ? '' : `${parent.id}/`}${slugify(c.name)}`;
    for (let k = 2; taken.has(id); k++) id = `${id.replace(/-\d+$/, '')}-${k}`;
    taken.add(id);
    const empty = c.count ? Math.round((c.empty / c.count) * 100) : 0;
    return { id, title: c.name, depth: parent.depth + 1, parentId: parent.id, topicId: parent.id === '#root' ? id : parent.topicId, kind: 'column', table: t.key, col: c.index,
      profile: c, tag: `${c.label.toUpperCase()}${empty ? ` · ${empty}% EMPTY` : ''}${c.pii ? ' · PERSONAL' : ''}`, body: describeColumn(c, t.where), render: 'md' };
  });
}

function tableSummary(t) {
  const p = t.profile;
  return [`${fmt(p.rows)} rows${t.truncated ? ` (first ${fmt(MAX_ROWS)} analyzed)` : ''} and ${p.columns.length} columns${t.hasHeader ? '' : ' (no header row found; columns are named by letter)'}.`,
    `Data quality ${p.quality.score}/100${p.quality.notes.length ? `: ${p.quality.notes.join('; ')}` : ''}.`,
    '', 'Columns:', '', ...p.columns.map(c => `- **${c.name}**: ${c.label}${c.empty ? `, ${Math.round((c.empty / Math.max(1, c.count)) * 100)}% empty` : ''}${c.pii ? `, ${c.pii}` : ''}`),
    '', 'First rows:', '', tableMd(t.header, t.rows)].join('\n');
}

// tables: [{ key, name, where, header, rows, profile, ... }] grouped by sheet. Returns { nodes, links }.
function buildNodes({ fileName, title, sheets, single }) {
  const taken = new Set();
  const root = { id: '#root', title: title || fileName, depth: 0, parentId: null, topicId: null, kind: single ? 'table' : 'workbook', render: 'md' };
  const nodes = [root];
  const all = sheets.flatMap(s => s.tables);
  const colId = new Map();
  if (single) {
    const t = all[0];
    Object.assign(root, { table: t.key, stats: t.stats, quality: t.profile.quality, tag: `${fmt(t.profile.rows)} ROWS · ${t.profile.columns.length} COLUMNS`, body: tableSummary(t) });
    for (const n of columnNodes(t, root, taken)) { nodes.push(n); colId.set(`${t.key}/${n.col}`, n.id); }
  } else {
    for (const s of sheets) {
      let id = slugify(s.name);
      for (let k = 2; taken.has(id); k++) id = `${slugify(s.name)}-${k}`;
      taken.add(id);
      const sheet = { id, title: s.name, depth: 1, parentId: '#root', topicId: id, kind: 'sheet', render: 'md', hidden: s.hidden || 0, stats: s.stats };
      nodes.push(sheet);
      const rowsTotal = s.tables.reduce((a, t) => a + t.profile.rows, 0);
      sheet.tag = s.tables.length ? `${fmt(rowsTotal)} ROWS · ${s.tables.length > 1 ? `${s.tables.length} TABLES` : `${s.tables[0].profile.columns.length} COLUMNS`}${s.hidden ? ' · HIDDEN' : ''}` : `EMPTY${s.hidden ? ' · HIDDEN' : ''}`;
      const parts = [`Sheet "${s.name}"${s.hidden ? ' (hidden)' : ''}: ${s.stats.range ? `range ${s.stats.range}, ` : ''}${fmt(s.stats.formulas)} formulas${s.stats.merges ? `, ${s.stats.merges} merged cell areas` : ''}.`];
      if (s.refs.length) parts.push(`Formulas use values from: ${s.refs.join(', ')}.`);
      if (s.notes.length) parts.push(`Notes on the sheet: ${s.notes.slice(0, 12).map(n => `"${n.slice(0, 80)}"`).join(', ')}.`);
      if (s.tables.length === 1) {
        const t = s.tables[0];
        Object.assign(sheet, { table: t.key, quality: t.profile.quality });
        parts.push('', tableSummary(t));
        for (const n of columnNodes(t, sheet, taken)) { nodes.push(n); colId.set(`${t.key}/${n.col}`, n.id); }
      } else {
        if (!s.tables.length) parts.push('No table data.');
        s.tables.forEach((t, k) => {
          let tid = `${id}/${slugify(t.title || `table ${k + 1}`)}`;
          for (let j = 2; taken.has(tid); j++) tid = `${id}/${slugify(t.title || `table ${k + 1}`)}-${j}`;
          taken.add(tid);
          const tn = { id: tid, title: t.title || `Table ${k + 1} · row ${t.firstRow}`, depth: 2, parentId: id, topicId: id, kind: 'table', render: 'md', table: t.key, quality: t.profile.quality,
            tag: `${fmt(t.profile.rows)} ROWS · ${t.profile.columns.length} COLUMNS`, body: tableSummary(t) };
          nodes.push(tn);
          for (const n of columnNodes(t, tn, taken)) { nodes.push(n); colId.set(`${t.key}/${n.col}`, n.id); }
        });
        parts.push('', `${s.tables.length} tables: ${s.tables.map((t, k) => t.title || `Table ${k + 1}`).join(', ')}.`);
      }
      sheet.body = parts.join('\n');
    }
    const books = [`Workbook with ${sheets.length} sheet${sheets.length > 1 ? 's' : ''} and ${all.length} table${all.length !== 1 ? 's' : ''}.`, '',
      ...sheets.map(s => `- **${s.name}**${s.hidden ? ' (hidden)' : ''}: ${s.tables.length ? s.tables.map(t => `${fmt(t.profile.rows)} rows × ${t.profile.columns.length} columns, quality ${t.profile.quality.score}`).join('; ') : 'no table data'}`)];
    root.body = books.join('\n');
    root.tag = `${sheets.length} SHEETS · ${all.length} TABLES`;
  }
  const links = relateTables(all.map(t => ({ id: t.key, name: t.where, header: t.header, rows: t.rows, profile: t.profile })))
    .map(l => ({ from: colId.get(l.from), to: colId.get(l.to), reason: l.reason, kind: l.kind }))
    .filter(l => l.from && l.to);
  // Formula references between sheets.
  if (!single) {
    const bySheet = new Map(nodes.filter(n => n.kind === 'sheet').map(n => [n.title, n.id]));
    for (const s of sheets) for (const r of s.refs) {
      if (bySheet.has(r) && r !== s.name) links.push({ from: bySheet.get(s.name), to: bySheet.get(r), reason: `Formulas on ${s.name} read values from ${r}`, kind: 'formula' });
    }
  }
  for (const n of nodes) n.words = (n.body.match(/\S+/g) || []).length;
  return { nodes, links };
}

// ── Readers ──
function readWorkbook(buffer, XLSX, fileName) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true, cellFormula: true, cellNF: false, cellStyles: false, dense: true, UTC: true });
  const info = wb.Workbook || {};
  const sheets = [];
  const tablesFlat = [];
  let truncated = false;
  wb.SheetNames.forEach((name, si) => {
    const ws = wb.Sheets[name];
    const hidden = info.Sheets?.[si]?.Hidden || 0;
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true, UTC: true });
    let formulas = 0;
    const refs = new Set();
    const REF = /(?:'((?:[^']|'')+)'|([A-Za-z_À-￿][\w.À-￿]*))!\$?[A-Z]{1,3}\$?\d+/g;
    const data = ws['!data'];
    if (data) for (const row of data) if (row) for (const cell of row) if (cell?.f) {
      formulas++;
      for (const m of cell.f.matchAll(REF)) refs.add((m[1] || m[2]).replace(/''/g, "'"));
    }
    const { tables, notes } = tablesOf(rows, name);
    tables.forEach((t, k) => {
      t.key = `${si}:${k}`;
      t.where = tables.length > 1 ? `${name} › ${t.title || `table ${k + 1}`}` : name;
      t.profile = profileTable(t.header, t.rows);
      if (t.truncated) truncated = true;
      tablesFlat.push(t);
    });
    sheets.push({ name, hidden, tables, notes, refs: [...refs].filter(r => r !== name), stats: { range: ws['!ref'] || '', formulas, merges: (ws['!merges'] || []).length, rows: rows.length } });
  });
  const props = wb.Props || {};
  const meta = { kind: 'workbook', sheets: sheets.length, tables: tablesFlat.length, title: props.Title || null, author: props.Author || null, lastAuthor: props.LastAuthor || null,
    created: props.CreatedDate ? new Date(props.CreatedDate).toISOString() : null, modified: props.ModifiedDate ? new Date(props.ModifiedDate).toISOString() : null,
    names: (info.Names || []).filter(n => !n.Hidden).slice(0, 50).map(n => ({ name: n.Name, ref: n.Ref })) };
  const { nodes, links } = buildNodes({ fileName, title: props.Title, sheets, single: false });
  return { nodes, links, meta, tables: tablesFlat, warning: truncated ? `Large sheets: only the first ${fmt(MAX_ROWS)} rows of each table are analyzed.` : null };
}

function decodeText(buffer) {
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return { text: buffer.subarray(3).toString('utf8'), encoding: 'UTF-8 (BOM)' };
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buffer.subarray(2)), encoding: 'UTF-16 LE' };
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(buffer.subarray(2)), encoding: 'UTF-16 BE' };
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'UTF-8' }; } catch {}
  return { text: new TextDecoder('windows-1252').decode(buffer), encoding: 'Windows-1252' };
}

function readCsv(buffer, Papa, fileName, ext = 'csv') {
  let { text, encoding } = decodeText(buffer);
  let warning = null;
  if (text.length > MAX_CSV_CHARS) { text = text.slice(0, text.lastIndexOf('\n', MAX_CSV_CHARS)); warning = 'Very large file: only the first 256 MB are analyzed.'; }
  const res = Papa.parse(text, { delimiter: ext === 'tsv' || ext === 'tab' ? '\t' : '', skipEmptyLines: false, dynamicTyping: false });
  const rows = res.data;
  while (rows.length && !rows[rows.length - 1].some(filled)) rows.pop();
  const { tables } = tablesOf(rows.length > 2 ? rows : [...rows, []], fileName);
  // A CSV file is one table: join blocks that blank lines split apart.
  let t = tables[0];
  if (!t) t = { title: null, header: ['Column A'], rows: [], hasHeader: false, firstRow: 1, truncated: false, width: 1 };
  if (tables.length > 1) {
    const width = t.header.length;
    for (const extra of tables.slice(1)) t.rows.push(...(extra.hasHeader ? [extra.header] : []), ...extra.rows.map(r => r.slice(0, width)));
  }
  t.key = '#root';
  t.where = fileName;
  t.profile = profileTable(t.header, t.rows);
  if (t.truncated) warning = `Large file: only the first ${fmt(MAX_ROWS)} rows are analyzed.`;
  const delimiter = res.meta.delimiter === '\t' ? 'tab' : res.meta.delimiter;
  t.stats = { delimiter, encoding, rows: t.profile.rows, columns: t.header.length };
  const { nodes, links } = buildNodes({ fileName, sheets: [{ name: fileName, tables: [t] }], single: true });
  const badRows = (res.errors || []).filter(e => e.type === 'FieldMismatch').length;
  const meta = { kind: 'csv', delimiter, encoding, rows: t.profile.rows, columns: t.header.length, hasHeader: t.hasHeader, parseIssues: badRows };
  if (badRows && !warning) warning = `${fmt(badRows)} rows have a different number of fields than the header.`;
  return { nodes, links, meta, tables: [t], warning };
}

// Display text for one cell in the data grid.
function cellText(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const iso = v.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' ');
  }
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  return String(v);
}

// Rows for the grid: optional filter (text contained in any cell) and sort (column, direction; numbers numerically).
function pageRows(table, { offset = 0, limit = 200, sort = null, filter = '' } = {}) {
  let order = null;
  const q = String(filter || '').trim().toLowerCase();
  if (q || sort) {
    order = [];
    for (let i = 0; i < table.rows.length; i++) if (!q || table.rows[i].some(v => cellText(v).toLowerCase().includes(q))) order.push(i);
    if (sort && Number.isInteger(sort.col) && sort.col >= 0 && sort.col < table.header.length) {
      const NULLISH = /^(n\/?a|null|none|nil|-|—|nan|#n\/a)$/i;
      const key = v => {
        if (v === null || v === undefined) return null;
        if (v instanceof Date) return v.getTime();
        if (typeof v === 'number') return v;
        const t = String(v).trim();
        if (!t || NULLISH.test(t)) return null;
        const n = Number(t.replace(/,/g, ''));
        return Number.isFinite(n) ? n : t.toLowerCase();
      };
      const dir = sort.desc ? -1 : 1;
      // Empty values last, then numbers before text, in either direction.
      order.sort((a, b) => {
        const x = key(table.rows[a][sort.col]), y = key(table.rows[b][sort.col]);
        if (x === null || y === null) return x === y ? a - b : x === null ? 1 : -1;
        if (typeof x === typeof y) return (x < y ? -1 : x > y ? 1 : 0) * dir || a - b;
        return typeof x === 'number' ? -1 : 1;
      });
    }
  }
  const total = order ? order.length : table.rows.length;
  const pick = order ? order.slice(offset, offset + limit) : Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, k) => offset + k);
  return { total, all: table.rows.length, offset, header: table.header, rows: pick.map(i => ({ n: i + 1, cells: table.rows[i].map(cellText) })) };
}

module.exports = { readWorkbook, readCsv, tablesOf, isHeader, decodeText, pageRows, cellText, buildNodes, MAX_ROWS };
