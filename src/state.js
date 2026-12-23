// Per-document analysis + progress, stored under ~/.local/share/repoluma. The document itself is never written.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const paths = require('./paths');

const sha1 = s => crypto.createHash('sha1').update(s).digest('hex');
const norm = s => s.trim().toLowerCase();
const questionId = text => sha1(norm(text)).slice(0, 10);
const isKept = q => q.done || (q.answer || '').trim() !== '';
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const dataDir = () => paths.dataDir();
const statePath = (absPath, dir = dataDir()) => path.join(dir, `${sha1(absPath)}.json`);

function emptyState(absPath) {
  return { version: 1, path: absPath, analyzedHash: null, analyzedAt: null, model: null, nodes: {}, links: [], orphans: {} };
}

// A corrupt file is moved aside (never deleted) and a fresh state is returned.
function loadState(absPath, dir = dataDir()) {
  const file = statePath(absPath, dir);
  if (!fs.existsSync(file)) return { state: emptyState(absPath), recovered: false };
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (s.version !== 1 || !s.nodes || typeof s.nodes !== 'object' || !Array.isArray(s.links)) throw new Error('bad shape');
    return { state: { orphans: {}, ...s, path: absPath }, recovered: false };
  } catch {
    fs.renameSync(file, `${file}.bak-${Date.now()}`);
    return { state: emptyState(absPath), recovered: true };
  }
}

function saveState(state, dir = dataDir()) {
  fs.mkdirSync(dir, { recursive: true });
  const file = statePath(state.path, dir);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

// Debounced saves keyed by file path, so edits to two docs inside the delay are both written.
function createSaver(save = saveState, delayMs = 300) {
  const pending = new Map();
  let timer = null;
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    for (const s of pending.values()) save(s);
    pending.clear();
  };
  const queue = state => {
    pending.set(state.path, state);
    clearTimeout(timer);
    timer = setTimeout(flush, delayMs);
  };
  return { queue, flush };
}

// Fold a fresh analysis into the old state without losing anything the user ticked or wrote.
function mergeAnalysis(old, result, { titles, hash, model, now = new Date().toISOString() }) {
  const nodes = {};
  const orphans = structuredClone(old.orphans || {});
  for (const r of result.nodes) {
    const prev = has(old.nodes, r.id) ? old.nodes[r.id] : {};
    const questions = (prev.questions || []).filter(isKept);
    const seen = new Set(questions.map(q => norm(q.text)));
    for (const q of r.questions) {
      if (seen.has(norm(q.text))) continue;
      seen.add(norm(q.text));
      questions.push({ id: questionId(q.text), text: q.text, why: q.why, kind: q.kind, done: false, answer: '' });
    }
    nodes[r.id] = { title: titles[r.id], summary: r.summary, status: r.status, reviewed: !!prev.reviewed, questions };
  }
  for (const [id, prev] of Object.entries(old.nodes)) {
    if (has(nodes, id)) continue;
    if (has(titles, id)) { nodes[id] = prev; continue; } // still in the doc but the AI skipped it: keep as-is
    const answered = (prev.questions || []).filter(isKept);
    if (!answered.length) continue; // removed from the doc and nothing to lose
    const o = has(orphans, id) ? orphans[id] : { title: prev.title || id, questions: [] };
    const known = new Set(o.questions.map(q => q.id));
    o.questions.push(...answered.filter(q => !known.has(q.id)));
    orphans[id] = o;
  }
  return { ...old, version: 1, analyzedHash: hash, analyzedAt: now, model, nodes, links: result.links, orphans };
}

function setQuestion(state, nodeId, qId, patch) {
  const q = has(state.nodes, nodeId) && state.nodes[nodeId].questions.find(x => x.id === qId);
  if (!q || !patch || typeof patch !== 'object') return false;
  if (typeof patch.done === 'boolean') q.done = patch.done;
  if (typeof patch.answer === 'string') q.answer = patch.answer.slice(0, 10000);
  return true;
}

function setReviewed(state, nodeId, value, title) {
  if (typeof value !== 'boolean') return false;
  if (!has(state.nodes, nodeId)) state.nodes[nodeId] = { title, summary: '', status: null, reviewed: false, questions: [] };
  state.nodes[nodeId].reviewed = value;
  return true;
}

module.exports = { sha1, questionId, statePath, emptyState, loadState, saveState, createSaver, mergeAnalysis, setQuestion, setReviewed };
