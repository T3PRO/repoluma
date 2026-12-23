// Column profiles for tables (CSV files and spreadsheet sheets): type, completeness, distinct values, statistics,
// distribution, top values, data-quality flags and possible personal data. Also finds relations between columns
// (values that match a key in another table, numbers that move together). Pure; unit tested.

const NULLISH = new Set(['null', 'nil', 'none', 'n/a', 'na', '#n/a', 'nan', '-', '—', '–', '?', 'undefined', '(blank)', '#null!']);
const BOOL = new Set(['true', 'false', 'yes', 'no', 'y', 'n', 't', 'f']);
const INT = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)$/;
const DEC = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d*)\.\d+(?:[eE][+-]?\d+)?$|^[+-]?\d+(?:\.\d*)?[eE][+-]?\d+$/;
const PCT = /^[+-]?\d+(?:\.\d+)?\s?%$/;
const MONEY = /^(?:[₹$€£¥]|rs\.?|inr|usd|eur)\s?[+-]?[\d,]+(?:\.\d+)?$|^[+-]?[\d,]+(?:\.\d+)?\s?(?:[₹$€£¥]|inr|usd|eur)$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
const SLASH_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const MON_DATE = /^(\d{1,2})[ -]([A-Za-z]{3,9})[ -,]*(\d{2,4})$|^([A-Za-z]{3,9})[ .-](\d{1,2}),?\s+(\d{4})$/;
const TIME = /^\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]\.?m\.?)?$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const URL = /^(?:https?|ftp):\/\/\S+$/i;
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const IPV4 = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const CODE = /^[A-Za-z]{1,6}[-_/]?\d{2,}$/;
const PII_NAME = /(?:^|[_\s-])(dob|date[_\s-]?of[_\s-]?birth|birth|ssn|passport|aadhaa?r|pan|salary|password|passwd|phone|mobile|email|e-mail|address|first[_\s-]?name|last[_\s-]?name|full[_\s-]?name|ifsc|account[_\s-]?(?:no|number))(?:$|[_\s-])/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const LABEL = {
  integer: 'Whole number', decimal: 'Decimal number', percent: 'Percentage', money: 'Money', boolean: 'Yes / no', date: 'Date', datetime: 'Date and time',
  time: 'Time', email: 'Email address', url: 'Web address', uuid: 'UUID', ip: 'IP address', category: 'Category', id: 'Code / id', text: 'Text', mixed: 'Mixed', empty: 'Empty',
};
const FAMILY = { integer: 'number', decimal: 'number', percent: 'number', money: 'number', date: 'date', datetime: 'date', time: 'text', boolean: 'bool' };

function luhn(digits) {
  let sum = 0, alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    alt = !alt;
  }
  return sum % 10 === 0;
}

const pad = n => String(n).padStart(2, '0');
function dateFrom(day, month, year, h = 0, m = 0, s = 0) {
  const y = year < 100 ? (year < 50 ? 2000 + year : 1900 + year) : year;
  if (month < 1 || month > 12 || day < 1 || day > 31) return NaN;
  return Date.UTC(y, month - 1, day, h, m, s);
}

// What one cell looks like. Strings are read the way a person would read them; spreadsheets give typed values.
function kindOf(v, dayFirst = true) {
  if (v === null || v === undefined) return ['empty'];
  if (typeof v === 'number') return Number.isFinite(v) ? [Number.isInteger(v) ? 'integer' : 'decimal', v] : ['text'];
  if (typeof v === 'boolean') return ['boolean', v ? 1 : 0];
  if (v instanceof Date) {
    const t = v.getTime();
    if (!Number.isFinite(t)) return ['text'];
    return [v.getUTCHours() || v.getUTCMinutes() || v.getUTCSeconds() ? 'datetime' : 'date', t];
  }
  const s = String(v).trim();
  if (!s) return ['empty'];
  const low = s.toLowerCase();
  if (NULLISH.has(low)) return ['null'];
  if (INT.test(s)) return ['integer', Number(s.replace(/,/g, ''))];
  if (DEC.test(s)) return ['decimal', Number(s.replace(/,/g, ''))];
  if (PCT.test(s)) return ['percent', parseFloat(s)];
  if (MONEY.test(s)) return ['money', Number(s.replace(/[^\d.+-]/g, ''))];
  if (BOOL.has(low)) return ['boolean', ['true', 'yes', 'y', 't'].includes(low) ? 1 : 0];
  if (ISO_DATE.test(s)) { const t = Date.parse(`${s}T00:00:00Z`); return Number.isFinite(t) ? ['date', t] : ['text']; }
  if (ISO_TIME.test(s)) { const t = Date.parse(s.replace(' ', 'T') + (/[Z+-]\d*:?\d*$/.test(s.slice(10)) ? '' : 'Z')); return Number.isFinite(t) ? ['datetime', t] : ['text']; }
  let m = SLASH_DATE.exec(s);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    const [d, mo] = a > 12 ? [a, b] : b > 12 ? [b, a] : dayFirst ? [a, b] : [b, a];
    const t = dateFrom(d, mo, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
    if (Number.isFinite(t)) return [m[4] ? 'datetime' : 'date', t, a > 12 ? 'dmy' : b > 12 ? 'mdy' : ''];
  }
  m = MON_DATE.exec(s);
  if (m) {
    const mon = MONTHS.indexOf((m[2] || m[4]).slice(0, 3).toLowerCase()) + 1;
    const t = mon ? (m[1] ? dateFrom(Number(m[1]), mon, Number(m[3])) : dateFrom(Number(m[5]), mon, Number(m[6]))) : NaN;
    if (Number.isFinite(t)) return ['date', t];
  }
  if (TIME.test(s)) return ['time'];
  if (EMAIL.test(s)) return ['email'];
  if (URL.test(s)) return ['url'];
  if (UUID.test(s)) return ['uuid'];
  if (IPV4.test(s)) return ['ip'];
  return ['text'];
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function histogram(values, bins = 20) {
  if (!values.length) return null;
  let min = Infinity, max = -Infinity;
  for (const v of values) { if (v < min) min = v; if (v > max) max = v; }
  if (min === max) return { min, max, counts: [values.length] };
  const counts = new Array(bins).fill(0);
  const w = (max - min) / bins;
  for (const v of values) counts[Math.min(bins - 1, Math.floor((v - min) / w))]++;
  return { min, max, counts };
}

const short = (v, n = 80) => { const s = v instanceof Date ? v.toISOString().slice(0, 19).replace('T', ' ').replace(/ 00:00:00$/, '') : String(v); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const round = (v, d = 4) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

// values: one column's cells, in row order. Returns a JSON-friendly profile.
function profileColumn(values, { name = '', index = 0, dayFirst = true, maxDistinct = 100000 } = {}) {
  const n = values.length;
  const kinds = new Map();
  const counts = new Map();
  let empty = 0, nullMarkers = 0, spaces = 0, distinctCapped = false;
  const markerSeen = new Map();
  const nums = [], times = [], lens = [];
  const order = { dmy: 0, mdy: 0 };
  let digitsOnly = 0, phoneLike = 0, cardLike = 0, panLike = 0, aadhaarLike = 0, codeLike = 0;
  for (const v of values) {
    const [k, num, hint] = kindOf(v, dayFirst);
    if (k === 'empty') { empty++; continue; }
    if (k === 'null') { nullMarkers++; const key = String(v).trim(); markerSeen.set(key, (markerSeen.get(key) || 0) + 1); continue; }
    kinds.set(k, (kinds.get(k) || 0) + 1);
    if (hint) order[hint]++;
    if (num !== undefined && Number.isFinite(num)) (k === 'date' || k === 'datetime' ? times : nums).push(num);
    const s = typeof v === 'string' ? v : v instanceof Date ? short(v) : String(v);
    if (typeof v === 'string' && v !== v.trim()) spaces++;
    lens.push(s.length);
    const key = s.length > 200 ? s.slice(0, 200) : s;
    if (counts.has(key)) counts.set(key, counts.get(key) + 1);
    else if (counts.size < maxDistinct) counts.set(key, 1);
    else distinctCapped = true;
    const digits = s.replace(/[\s()+-]/g, '');
    if (/^\d+$/.test(digits)) {
      digitsOnly++;
      if ((digits.length === 10 && /^[6-9]/.test(digits)) || (/^\+/.test(s.trim()) && digits.length >= 10 && digits.length <= 15) || (digits.length === 12 && /^91[6-9]/.test(digits))) phoneLike++;
      if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) cardLike++;
      if (digits.length === 12 && /^[2-9]/.test(digits) && (/^\d{4}\s\d{4}\s\d{4}$/.test(s.trim()) || /aadhaa?r|uid/i.test(name))) aadhaarLike++;
    }
    if (PAN.test(s.trim())) panLike++;
    if (CODE.test(s.trim())) codeLike++;
  }
  const filled = n - empty - nullMarkers;
  const ranked = [...kinds].sort((a, b) => b[1] - a[1]);
  let type = ranked.length ? ranked[0][0] : 'empty';
  let share = ranked.length ? ranked[0][1] / filled : 0;
  // Whole and decimal numbers together are decimal numbers; dates with and without time are dates and times.
  const merge = (a, b, into) => {
    if (kinds.has(a) && kinds.has(b) && (type === a || type === b)) { type = into; share = (kinds.get(a) + kinds.get(b)) / filled; }
  };
  merge('integer', 'decimal', 'decimal');
  merge('date', 'datetime', 'datetime');
  if (type === 'integer' && kinds.get('integer') === filled && counts.size === 2 && counts.has('0') && counts.has('1')) type = 'boolean';
  const distinct = counts.size;
  const unique = filled > 0 && !distinctCapped && distinct === filled;
  if (share < 0.9 && filled > 0) type = 'mixed';
  else if (type === 'text') {
    if (distinct <= 50 && distinct / Math.max(1, filled) <= 0.5) type = 'category';
    else if (unique && codeLike / filled >= 0.9) type = 'id';
  }
  const profile = {
    name, index, type, label: LABEL[type] || type, family: FAMILY[type] || (type === 'mixed' ? 'mixed' : 'text'),
    share: round(share, 3), kinds: Object.fromEntries(ranked.slice(0, 4).map(([k, c]) => [k, c])),
    count: n, filled, empty: empty + nullMarkers, distinct, distinctCapped, unique,
    top: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([v, c]) => [short(v), c]),
    flags: [], pii: null,
  };
  if (nums.length && (FAMILY[type] === 'number' || type === 'mixed')) {
    let sum = 0, mean = 0, m2 = 0, k = 0, zeros = 0, neg = 0;
    for (const x of nums) { k++; sum += x; const d = x - mean; mean += d / k; m2 += d * (x - mean); if (x === 0) zeros++; if (x < 0) neg++; }
    const sample = nums.length > 50000 ? nums.filter((_, i) => i % Math.ceil(nums.length / 50000) === 0) : nums.slice();
    sample.sort((a, b) => a - b);
    const q1 = quantile(sample, 0.25), q3 = quantile(sample, 0.75), iqr = q3 - q1;
    const lo = q1 - 3 * iqr, hi = q3 + 3 * iqr;
    const outliers = iqr > 0 ? nums.filter(x => x < lo || x > hi).length : 0;
    profile.stats = { min: round(sample[0]), max: round(sample[sample.length - 1]), mean: round(mean), median: round(quantile(sample, 0.5)), p25: round(q1), p75: round(q3),
      std: round(k > 1 ? Math.sqrt(m2 / (k - 1)) : 0), sum: round(sum), zeros, negatives: neg, outliers };
    profile.hist = histogram(nums.length > 200000 ? sample : nums);
    if (outliers) profile.flags.push({ level: 'info', text: `${outliers.toLocaleString('en')} outlier${outliers > 1 ? 's' : ''}` });
  }
  if (times.length) {
    times.sort((a, b) => a - b);
    profile.dates = { min: times[0], max: times[times.length - 1], span: times[times.length - 1] - times[0] };
    profile.hist = histogram(times);
    profile.hist.time = true;
    const future = times.filter(t => t > Date.now() + 86400000).length;
    if (future) profile.flags.push({ level: 'warn', text: `${future.toLocaleString('en')} date${future > 1 ? 's' : ''} in the future` });
    if (order.dmy && order.mdy) profile.flags.push({ level: 'warn', text: 'Day-month order is inconsistent' });
  }
  if (lens.length) {
    let min = Infinity, max = 0, total = 0;
    for (const l of lens) { if (l < min) min = l; if (l > max) max = l; total += l; }
    profile.length = { min, max, mean: round(total / lens.length, 1) };
  }
  // Quality notes.
  if (filled === 0) profile.flags.push({ level: 'warn', text: 'No values' });
  else {
    if (profile.empty / n > 0.5) profile.flags.push({ level: 'warn', text: `${Math.round((profile.empty / n) * 100)}% empty` });
    if (distinct === 1 && n > 1) profile.flags.push({ level: 'info', text: 'Same value in every row' });
    if (type === 'mixed') profile.flags.push({ level: 'warn', text: `Mixed types: ${ranked.slice(0, 3).map(([k2, c]) => `${LABEL[k2] || k2} ${Math.round((c / filled) * 100)}%`).join(', ')}` });
    if (nullMarkers) profile.flags.push({ level: 'info', text: `Missing values written as ${[...markerSeen.keys()].slice(0, 3).map(x => `"${x}"`).join(', ')}` });
    if (spaces) profile.flags.push({ level: 'info', text: `${spaces.toLocaleString('en')} value${spaces > 1 ? 's' : ''} with extra spaces` });
    if (type === 'category' || (type === 'boolean' && values.some(v => typeof v === 'string'))) {
      const lower = new Set([...counts.keys()].map(x => x.trim().toLowerCase()));
      if (lower.size < distinct) profile.flags.push({ level: 'warn', text: 'Same category written in different ways (case or spaces)' });
    }
    if (unique && filled === n && n > 1) profile.flags.push({ level: 'good', text: 'Possible key: every row has its own value' });
    if (!unique && /(^|[_\s-])(id|code|key|no|number)$/i.test(name.trim()) && distinct < filled && filled > 1 && type !== 'boolean' && type !== 'category') profile.flags.push({ level: 'warn', text: `${(filled - distinct).toLocaleString('en')} repeated ${name.trim()} values` });
  }
  // Possible personal data, from the values first and the column name second.
  const most = x => filled > 0 && x / filled >= 0.8;
  profile.pii = type === 'email' ? 'Email addresses' : most(phoneLike) ? 'Phone numbers' : most(cardLike) ? 'Card numbers' : most(panLike) ? 'PAN numbers'
    : most(aadhaarLike) ? 'Aadhaar-like numbers' : type === 'ip' ? 'IP addresses' : PII_NAME.test(name) && filled ? `Personal data? (${name.trim()})` : null;
  if (profile.pii) profile.flags.unshift({ level: 'pii', text: profile.pii });
  profile.sample = profile.top.slice(0, 5).map(t => t[0]);
  return profile;
}

// A table's columns, duplicate and empty rows, and a 15..100 quality score with plain reasons.
function profileTable(header, rows, { dayFirst = true } = {}) {
  const width = header.length;
  const columns = header.map((name, i) => profileColumn(rows.map(r => r[i]), { name, index: i, dayFirst }));
  const seen = new Set();
  let duplicates = 0, emptyRows = 0, cells = 0, emptyCells = 0;
  for (const r of rows) {
    let filled = 0;
    for (let i = 0; i < width; i++) { const v = r[i]; if (v !== null && v !== undefined && String(v).trim() !== '') filled++; }
    cells += width;
    emptyCells += width - filled;
    if (!filled) { emptyRows++; continue; }
    const key = r.map(v => (v instanceof Date ? v.getTime() : v ?? '')).join('\u001f');
    if (seen.has(key)) duplicates++;
    else if (seen.size < 500000) seen.add(key);
  }
  let score = 100;
  const notes = [];
  const emptyShare = cells ? emptyCells / cells : 0;
  if (emptyShare > 0.05) { score -= Math.min(30, Math.round(emptyShare * 60)); notes.push(`${Math.round(emptyShare * 100)}% of cells are empty`); }
  if (duplicates) { score -= Math.min(20, 5 + Math.round((duplicates / Math.max(1, rows.length)) * 100)); notes.push(`${duplicates.toLocaleString('en')} duplicate row${duplicates > 1 ? 's' : ''}`); }
  const mixed = columns.filter(c => c.type === 'mixed').length;
  if (mixed) { score -= Math.min(20, mixed * 5); notes.push(`${mixed} column${mixed > 1 ? 's' : ''} with mixed types`); }
  const constant = columns.filter(c => c.flags.some(f => f.text === 'Same value in every row')).length;
  if (constant) { score -= Math.min(10, constant * 3); notes.push(`${constant} constant column${constant > 1 ? 's' : ''}`); }
  const pii = columns.filter(c => c.pii).length;
  if (pii) notes.push(`${pii} column${pii > 1 ? 's' : ''} may hold personal data`);
  if (!columns.some(c => c.unique && c.filled === rows.length)) notes.push('No column identifies each row');
  return { columns, rows: rows.length, duplicates, emptyRows, emptyShare: round(emptyShare, 3), quality: { score: Math.max(15, Math.min(100, score)), notes } };
}

const valueSet = (rows, i, cap = 50000) => {
  const s = new Set();
  for (const r of rows) {
    const v = r[i];
    if (v === null || v === undefined) continue;
    const k = (v instanceof Date ? String(v.getTime()) : String(v)).trim();
    if (k) s.add(k);
    if (s.size >= cap) break;
  }
  return s;
};

function pearson(rows, a, b, cap = 20000) {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  const step = Math.max(1, Math.ceil(rows.length / cap));
  for (let r = 0; r < rows.length; r += step) {
    const x = Number(String(rows[r][a]).replace(/,/g, '')), y = Number(String(rows[r][b]).replace(/,/g, ''));
    if (!Number.isFinite(x) || !Number.isFinite(y) || rows[r][a] === null || rows[r][b] === null || rows[r][a] === '' || rows[r][b] === '') continue;
    n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
  }
  if (n < 8) return null;
  const den = Math.sqrt((n * saa - sa * sa) * (n * sbb - sb * sb));
  return den ? (n * sab - sa * sb) / den : null;
}

const stem = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '').replace(/(ies)$/, 'y').replace(/s$/, '');

// tables: [{ id, name, header, rows, profile }]. Returns links between column node ids "<tableId>/<column index>".
function relateTables(tables, { maxLinks = 40 } = {}) {
  const links = [];
  const keys = [];
  for (const t of tables) for (const c of t.profile.columns) {
    if (c.unique && c.filled >= 2 && ['integer', 'id', 'uuid', 'text', 'category', 'email'].includes(c.type)) keys.push({ t, c, values: valueSet(t.rows, c.index) });
  }
  for (const t of tables) for (const c of t.profile.columns) {
    if (c.distinct < 3 || !['integer', 'id', 'uuid', 'text', 'category', 'email', 'mixed'].includes(c.type)) continue;
    const mine = valueSet(t.rows, c.index, 20000);
    for (const k of keys) {
      if (k.t === t && k.c.index === c.index) continue;
      if (k.t === t && !/parent|manager|ref|of$/i.test(c.name)) continue;
      let hit = 0;
      for (const v of mine) if (k.values.has(v)) hit++;
      const share = hit / mine.size;
      const named = stem(c.name).includes(stem(k.t.name)) || stem(c.name) === stem(k.c.name) || stem(c.name) === `${stem(k.t.name)}${stem(k.c.name)}`;
      if (share >= 0.9 || (named && share >= 0.6)) {
        links.push({ from: `${t.id}/${c.index}`, to: `${k.t.id}/${k.c.index}`, kind: 'key', score: share + (named ? 0.5 : 0),
          reason: `${Math.round(share * 100)}% of ${c.name} values are ${k.c.name} values in ${k.t.name}` });
      }
    }
  }
  for (const t of tables) {
    const numeric = t.profile.columns.filter(c => c.family === 'number' && c.distinct > 4).slice(0, 25);
    for (let i = 0; i < numeric.length; i++) for (let j = i + 1; j < numeric.length; j++) {
      const r = pearson(t.rows, numeric[i].index, numeric[j].index);
      if (r !== null && Math.abs(r) >= 0.8) links.push({ from: `${t.id}/${numeric[i].index}`, to: `${t.id}/${numeric[j].index}`, kind: 'correlation', score: Math.abs(r),
        reason: r > 0 ? `${numeric[i].name} and ${numeric[j].name} rise together (r = ${r.toFixed(2)})` : `${numeric[i].name} falls as ${numeric[j].name} rises (r = ${r.toFixed(2)})` });
    }
  }
  const seen = new Set();
  return links.sort((a, b) => b.score - a.score).filter(l => { const key = [l.from, l.to].sort().join('|'); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, maxLinks);
}

// A plain-language summary of one column, for search, the AI and the perk card.
function describeColumn(c, where = '') {
  const pct = x => `${Math.round(x * 1000) / 10}%`;
  const parts = [`Column "${c.name}"${where ? ` in ${where}` : ''}: ${c.label}${c.type !== 'mixed' && c.share < 1 ? ` (${pct(c.share)} of values)` : ''}.`];
  parts.push(`${c.filled.toLocaleString('en')} filled, ${c.empty.toLocaleString('en')} empty (${pct(c.count ? c.empty / c.count : 0)}), ${c.distinctCapped ? 'over ' : ''}${c.distinct.toLocaleString('en')} distinct values${c.unique ? ' (all different)' : ''}.`);
  if (c.stats) parts.push(`Min ${c.stats.min}, max ${c.stats.max}, mean ${c.stats.mean}, median ${c.stats.median}.`);
  if (c.dates) parts.push(`From ${new Date(c.dates.min).toISOString().slice(0, 10)} to ${new Date(c.dates.max).toISOString().slice(0, 10)}.`);
  if (c.top.length && !c.unique) parts.push(`Most common: ${c.top.slice(0, 5).map(([v, n]) => `"${v}" (${n})`).join(', ')}.`);
  else if (c.sample.length) parts.push(`Examples: ${c.sample.slice(0, 4).map(v => `"${v}"`).join(', ')}.`);
  if (c.flags.length) parts.push(`Notes: ${c.flags.map(f => f.text).join('; ')}.`);
  return parts.join(' ');
}

module.exports = { kindOf, profileColumn, profileTable, relateTables, describeColumn, histogram, quantile, luhn, LABEL };
