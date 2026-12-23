// Pure helpers for the renderer (no DOM, no three.js), shared by graph, panel and HUD. Unit tested.
const PALETTE = ['#3fd8ff', '#a58bff', '#ffc65c', '#ff74b8', '#7fe08a', '#5c9dff', '#ff9b57', '#36e7c4', '#ff7b7b', '#c9a6ff'];
const HALO_COLORS = { red: '#ff5a6e', amber: '#ffc04d', green: '#3cf0a6', grey: '#6f8797' };
const STATUS_LABEL = { grey: 'Unanalyzed', red: 'Open', amber: 'In progress', green: 'Done' };

const has = (obj, key) => !!obj && Object.prototype.hasOwnProperty.call(obj, key);
const entryOf = (state, id) => (state && has(state.nodes, id) ? state.nodes[id] : undefined);

const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const rgb = hex => [16, 8, 0].map(s => (parseInt(hex.slice(1), 16) >> s) & 255);
const hexA = (hex, a) => `rgba(${rgb(hex).join(',')},${a})`;
const lighten = (hex, t) =>
  '#' + rgb(hex).map(c => Math.round(c + (255 - c) * Math.min(t, 0.7)).toString(16).padStart(2, '0')).join('');

// One accent per top-level topic; every descendant inherits its topic's colour.
function topicColors(nodes) {
  const colors = {};
  let i = 0;
  for (const n of nodes) {
    if (n.id === '#root') colors[n.id] = '#d8f6ff';
    else if (n.id === '#preamble') colors[n.id] = '#8fb4c8';
    else if (n.parentId === '#root') colors[n.id] = PALETTE[i++ % PALETTE.length];
  }
  for (const n of nodes) if (!colors[n.id]) colors[n.id] = colors[n.topicId] || '#8fb4c8';
  return colors;
}

function haloState(entry) {
  if (!entry) return 'grey';
  if (entry.reviewed) return 'green';
  if (!entry.status) return 'grey';
  const qs = entry.questions || [];
  const done = qs.filter(q => q.done).length;
  if (done === qs.length) return 'green';
  return done === 0 ? 'red' : 'amber';
}

const openCount = entry => (entry?.questions || []).filter(q => !q.done).length;

function progress(state, nodeIds) {
  let done = 0;
  let total = 0;
  for (const id of nodeIds) for (const q of entryOf(state, id)?.questions || []) (total++, q.done && done++);
  return { done, total };
}

function haloCounts(state, nodeIds) {
  const counts = { red: 0, amber: 0, green: 0, grey: 0 };
  for (const id of nodeIds) counts[haloState(entryOf(state, id))]++;
  return counts;
}

// Answers that no longer have a node: saved orphans plus entries whose heading was renamed or removed since analysis.
function orphanList(state, nodeIds) {
  if (!state) return [];
  const live = new Set(nodeIds);
  const list = Object.entries(state.orphans || {}).map(([id, o]) => ({ id, title: o.title, questions: o.questions }));
  for (const [id, e] of Object.entries(state.nodes)) {
    if (live.has(id)) continue;
    const questions = (e.questions || []).filter(q => q.done || (q.answer || '').trim());
    if (questions.length) list.push({ id, title: e.title || id, questions });
  }
  return list;
}

function searchNodes(nodes, query, limit = 8) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const inTitle = n => n.title.toLowerCase().includes(q);
  return nodes
    .filter(n => inTitle(n) || n.body.toLowerCase().includes(q))
    .sort((a, b) => inTitle(b) - inTitle(a))
    .slice(0, limit);
}

function nodePath(nodes, id) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const titles = [];
  for (let n = byId.get(id); n; n = byId.get(n.parentId)) titles.unshift(n.title);
  return titles;
}

const relatedLinks = (state, id) =>
  (state?.links || []).filter(l => l.from === id || l.to === id).map(l => ({ id: l.from === id ? l.to : l.from, reason: l.reason }));

// The node and everything below it, in breadth-first order.
function subtreeIds(nodes, id) {
  const children = new Map();
  for (const n of nodes) {
    if (!children.has(n.parentId)) children.set(n.parentId, []);
    children.get(n.parentId).push(n.id);
  }
  if (!nodes.some(n => n.id === id)) return [];
  const out = [id];
  for (let i = 0; i < out.length; i++) out.push(...(children.get(out[i]) || []));
  return out;
}

// Progress of a branch as a skill level from 15 to 100: answered questions weigh 70 %, finished sections 30 %.
function branchStats(state, ids) {
  let questions = 0, answered = 0, green = 0;
  for (const id of ids) {
    const e = entryOf(state, id);
    for (const q of e?.questions || []) (questions++, q.done && answered++);
    if (haloState(e) === 'green') green++;
  }
  const sections = ids.length;
  const finished = sections ? green / sections : 0;
  const completion = questions ? (answered / questions) * 0.7 + finished * 0.3 : finished;
  return { sections, green, questions, answered, open: questions - answered, completion, level: Math.round(15 + 85 * completion) };
}

// Whole-document level from 1 to 50 and the fraction of the way to the next one.
function playerLevel(completion) {
  const raw = 1 + Math.max(0, Math.min(1, completion)) * 49;
  const level = Math.floor(raw + 1e-9);
  return { level, next: level >= 50 ? 1 : raw - level };
}

const readingMinutes = words => (words > 0 ? Math.max(1, Math.round(words / 220)) : 0);

// Plain-text preview of a section body: no heading line, code blocks, markup or link targets.
function excerpt(md, max = 220) {
  const text = String(md || '')
    .replace(/^```[\s\S]*?^```[^\n]*$/gm, ' ')
    .replace(/^#{1,6}\s.*$/gm, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s*(?:[-+*]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?![\w*])/g, '$1$2')
    .replace(/[`>|]/g, '')
    .replace(/^\s*[-*_]{3,}\s*$/gm, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, '')}…`;
}

// Previous and next section in document order.
function neighbors(nodes, id) {
  const i = nodes.findIndex(n => n.id === id);
  return { prev: i > 0 ? nodes[i - 1] : null, next: i >= 0 && i < nodes.length - 1 ? nodes[i + 1] : null };
}

const WORD_START = /[\s\-_/:›.([]/;

// Command-palette ranking: whole-substring matches first, then in-order letters with bonuses for runs and word starts.
// Returns -1 when the query does not match.
function fuzzyScore(query, text) {
  const q = String(query).trim().toLowerCase();
  if (!q) return 0;
  const t = String(text).toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) return 2000 - Math.min(direct, 500) * 2 - Math.min(t.length - q.length, 300) * 0.2 + (direct === 0 || WORD_START.test(t[direct - 1]) ? 300 : 0);
  let score = 0, from = 0, run = 0, first = -1;
  for (const ch of q) {
    if (ch === ' ') continue;
    const at = t.indexOf(ch, from);
    if (at < 0) return -1;
    if (first < 0) first = at;
    run = at === from && from > 0 ? run + 1 : 0;
    score += 10 + run * 12 + (at === 0 || WORD_START.test(t[at - 1]) ? 22 : 0) - Math.min(15, at - from);
    from = at + 1;
  }
  return Math.min(1500, Math.max(1, score - Math.min(first, 40)));
}

module.exports = {
  PALETTE, HALO_COLORS, STATUS_LABEL, entryOf, esc, hexA, lighten, topicColors, haloState, openCount,
  progress, haloCounts, orphanList, searchNodes, nodePath, relatedLinks,
  subtreeIds, branchStats, playerLevel, readingMinutes, excerpt, neighbors, fuzzyScore,
};
