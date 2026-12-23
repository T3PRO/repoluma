// Document sessions: one per open file, shared by every page that shows it (a document window, or a document tab
// inside a repository window). A session loads and watches the file, keeps the analysis state, runs the AI analysis
// (when the user has turned AI on) once for all its pages, and sends 'doc', 'state' and 'status' to each page.
const fs = require('fs');
const path = require('path');
const { loadState, mergeAnalysis, setQuestion, setReviewed, createSaver } = require('../state');

const CLOSE_AFTER_MS = 45_000; // a session with no pages waits a little, so a detach or reload does not reload the file

// analyzer: { analyze(nodes, { format, title, key }) → { nodes, links, by }, cancel(key), by() }; autoAnalyze() decides
// whether a never-analyzed document is analyzed as soon as it opens.
function createHub({ loadDocument, dropDocument, analyzer, autoAnalyze = () => false, onOpened = () => {}, closeAfterMs = CLOSE_AFTER_MS, watch = true }) {
  const sessions = new Map(); // abs path → session
  const targets = new Map(); // target key → { target, file }
  const saver = createSaver();

  const doc = s => ({ path: s.path, name: path.basename(s.path), format: s.format, nodes: s.nodes, warning: s.warning, meta: s.meta, links: s.links });
  const status = (s, extra = {}) => ({
    hasDoc: !!s.nodes, loading: s.loading ? s.progress || {} : null, running: !!s.analysis, startedAt: s.analysis?.startedAt ?? null, by: s.analysis?.by || null,
    analyzed: !!s.state?.analyzedHash, stale: !!s.state?.analyzedHash && !!s.hash && s.state.analyzedHash !== s.hash, error: null, notice: null, ...extra,
  });
  const keysOf = s => [...targets].filter(([, t]) => t.file === s.path).map(([k]) => k);
  function deliver(key, channel, payload) {
    const t = targets.get(key);
    if (!t) return;
    if (!t.target.alive()) { detach(key); return; }
    try { t.target.send(channel, channel === 'doc' ? { ...payload, ...t.target.info } : payload); } catch { detach(key); }
  }
  const broadcast = (s, channel, payload, except = null) => { for (const k of keysOf(s)) if (k !== except) deliver(k, channel, payload); };
  const sendAll = (s, key, extra) => {
    if (s.nodes) { deliver(key, 'doc', doc(s)); deliver(key, 'state', s.state); }
    deliver(key, 'status', status(s, extra));
  };

  async function load(s, { first }) {
    s.loading = true;
    s.progress = null;
    broadcast(s, 'status', status(s));
    try {
      const r = await loadDocument(s.path, { onProgress: p => { s.progress = p; broadcast(s, 'status', status(s)); } });
      if (s.closed) return;
      Object.assign(s, { format: r.format, nodes: r.nodes, warning: r.warning, meta: r.meta || {}, links: r.links || [], hash: r.hash, error: null });
      s.loading = false;
      for (const k of keysOf(s)) sendAll(s, k);
      // Code and configuration may hold secrets: they are analyzed only when the user asks.
      if (first && r.format !== 'code' && !s.state.analyzedHash && autoAnalyze()) analyze(s.path);
    } catch (e) {
      s.loading = false;
      s.error = e.message;
      broadcast(s, 'status', status(s, { notice: `Couldn't read ${path.basename(s.path)}: ${e.message}` }));
    }
  }

  function session(file) {
    let s = sessions.get(file);
    if (s) { clearTimeout(s.closer); s.closer = null; return s; }
    const { state, recovered } = loadState(file);
    s = { path: file, state, nodes: null, analysis: null, loading: false, closer: null, recovered };
    sessions.set(file, s);
    let timer = null;
    s.watch = (now, before) => {
      if (now.mtimeMs === before.mtimeMs) return;
      clearTimeout(timer);
      timer = setTimeout(() => { if (!s.closed && fs.existsSync(file)) load(s, { first: false }); }, 250);
    };
    if (watch) fs.watchFile(file, { interval: 1000 }, s.watch);
    load(s, { first: true });
    onOpened(file);
    return s;
  }

  function close(s) {
    s.closed = true;
    fs.unwatchFile(s.path, s.watch);
    sessions.delete(s.path);
    dropDocument?.(s.path);
  }

  // target: { key, send(channel, payload), alive(), info: extra fields for 'doc' }.
  function attach(target, file) {
    const abs = path.resolve(file);
    const old = targets.get(target.key);
    if (old && old.file !== abs) detach(target.key);
    saver.flush(); // pending edits must be on disk before another page reads the same state
    const s = session(abs);
    targets.set(target.key, { target, file: abs });
    sendAll(s, target.key, s.recovered ? { notice: 'Saved progress was unreadable; it was backed up and a fresh copy started.' } : {});
    return s;
  }

  function detach(key) {
    const t = targets.get(key);
    if (!t) return;
    targets.delete(key);
    const s = sessions.get(t.file);
    if (s && !keysOf(s).length && !s.closer) s.closer = setTimeout(() => { if (!keysOf(s).length) close(s); }, closeAfterMs);
  }

  const sessionOf = key => { const t = targets.get(key); return t ? sessions.get(t.file) : null; };

  async function analyze(file) {
    const s = sessions.get(file);
    if (!s || !s.nodes || s.analysis) return;
    const { nodes, hash, format } = s;
    s.analysis = { startedAt: Date.now(), by: analyzer.by?.() || null };
    broadcast(s, 'status', status(s));
    let error = null, notice = null;
    try {
      const result = await analyzer.analyze(nodes, { format, title: nodes[0]?.title || path.basename(file), key: `analyze:${file}` });
      const titles = Object.fromEntries(nodes.map(n => [n.id, n.title]));
      s.state = mergeAnalysis(s.state, result, { titles, hash, model: result.by || null });
      saver.queue(s.state);
      saver.flush();
      broadcast(s, 'state', s.state);
    } catch (e) {
      // Turning AI off, or stopping a run, is not an error to show in red.
      if (e.code === 'AI_OFF' || e.code === 'AI_NONE' || e.code === 'ABORTED') notice = e.code === 'ABORTED' ? 'Analysis stopped.' : e.message;
      else error = e.message;
    }
    s.analysis = null;
    broadcast(s, 'status', status(s, { error, notice }));
  }

  return {
    attach, detach, sessionOf, analyze, reload: file => { const s = sessions.get(path.resolve(file)); if (s) return load(s, { first: false }); },
    sessions: () => [...sessions.keys()],
    analyzeFor(key) { const s = sessionOf(key); if (s) analyze(s.path); },
    cancelFor(key) { const s = sessionOf(key); if (s?.analysis) analyzer.cancel?.(`analyze:${s.path}`); },
    // Every page of every session gets a fresh status (for example after the AI settings changed).
    refreshStatus() { for (const s of sessions.values()) broadcast(s, 'status', status(s)); },
    setQuestion(key, nodeId, qId, patch) {
      const s = sessionOf(key);
      if (s && setQuestion(s.state, nodeId, qId, patch)) { saver.queue(s.state); broadcast(s, 'state', s.state, key); }
    },
    setReviewed(key, nodeId, value) {
      const s = sessionOf(key);
      const node = s?.nodes?.find(n => n.id === nodeId);
      if (node && setReviewed(s.state, nodeId, value, node.title)) { saver.queue(s.state); broadcast(s, 'state', s.state, key); }
    },
    resend(key) { const s = sessionOf(key); if (s) sendAll(s, key); },
    keys: () => [...targets.keys()],
    target: key => targets.get(key)?.target || null,
    fileOf: key => targets.get(key)?.file || null,
    flush: () => saver.flush(),
  };
}

module.exports = { createHub };
