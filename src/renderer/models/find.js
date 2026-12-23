// Table search in the MODELS toolbar: ranks the tables (models) of the diagram for what was typed and marks the letters
// that matched, for the suggestions under the search box. Spaces, underscores, dashes and dots are ignored, so
// `vehicle master`, `vehicle_master` and `VehicleMaster` find the same table. Pure; unit tested.
const SEP = /[\s_\-.]/;

// The letters of `text` without separators, in lower case, and where each one is in `text`.
function squeeze(text) {
  const s = String(text ?? '');
  let out = '';
  const at = [];
  for (let i = 0; i < s.length; i++) {
    if (SEP.test(s[i])) continue;
    const lc = s[i].toLowerCase();
    for (let k = 0; k < lc.length; k++) { out += lc[k]; at.push(i); }
  }
  return { s, out, at };
}

// A word starts at i: the first letter, a letter after a separator, or a capital after a small letter or digit.
const wordStart = (s, i) => i === 0 || SEP.test(s[i - 1]) || (/[A-Z]/.test(s[i]) && /[a-z0-9]/.test(s[i - 1]));

// Positions in `text` → [from, to) ranges, neighbours joined.
function ranges(list) {
  const out = [];
  for (const i of list) {
    const last = out[out.length - 1];
    if (last && last[1] === i) last[1] = i + 1;
    else out.push([i, i + 1]);
  }
  return out;
}

// How well the squeezed query `q` matches `text`: { score, marks } or null. A whole name scores 4000, the start of a name
// 2700–3000, the start of a word 2100–2400, any other place 1700–2000; letters in order (`vm` for VehicleMaster) score at
// most 1500, and only when they keep close together or start words.
function matchText(q, text) {
  const t = squeeze(text);
  if (!q || !t.out) return null;
  const at = t.out.indexOf(q);
  if (at >= 0) {
    const from = t.at[at], to = t.at[at + q.length - 1] + 1;
    const extra = Math.min(300, t.out.length - q.length);
    const score = !extra ? 4000
      : at === 0 ? 3000 - extra
        : (wordStart(t.s, from) ? 2400 : 2000) - Math.min(150, at) - extra / 2;
    return { score, marks: [[from, to]] };
  }
  let score = 0, from = 0, prev = -2;
  const hits = [];
  for (const ch of q) {
    const i = t.out.indexOf(ch, from);
    if (i < 0) return null;
    score += 10 + (i === prev + 1 ? 12 : 0) + (wordStart(t.s, t.at[i]) ? 20 : 0) - Math.min(12, i - from);
    hits.push(t.at[i]);
    prev = i;
    from = i + 1;
  }
  if (score < q.length * 6) return null;
  return { score: Math.min(1500, score * 10), marks: ranges(hits) };
}

// items: [{ name, table, ... }] → { total, list: [{ item, score, marks: { name, table } }] }, best first; ties go to the
// shorter name, then the alphabet. A table name equal to the name is not matched twice.
function findTables(query, items, { limit = 50 } = {}) {
  const q = squeeze(query).out;
  if (!q) return { total: 0, list: [] };
  const found = [];
  for (const item of items) {
    const a = matchText(q, item.name);
    const b = item.table && item.table !== item.name ? matchText(q, item.table) : null;
    if (!a && !b) continue;
    const best = Math.max(a?.score || 0, b?.score || 0);
    // Marks where the query was found as one piece, or else where it matched best.
    const keep = m => m && (m.score >= 1700 || m.score === best);
    found.push({ item, score: best, marks: { name: keep(a) ? a.marks : [], table: keep(b) ? b.marks : [] } });
  }
  found.sort((x, y) => y.score - x.score || String(x.item.name).length - String(y.item.name).length || String(x.item.name).localeCompare(String(y.item.name)));
  return { total: found.length, list: found.slice(0, limit) };
}

module.exports = { findTables, matchText, squeeze };
