// Codebase analytics from a file scan and a parsed git history. Pure functions; unit tested.
const DAY = 86400;
const WEEK = 7 * DAY;
const MONDAY = 4 * DAY; // 1970-01-05 00:00 UTC was a Monday
const RECENT = 90 * DAY;
const PALETTE = ['#3fd8ff', '#a58bff', '#ffc65c', '#ff74b8', '#7fe08a', '#5c9dff', '#ff9b57', '#36e7c4', '#ff7b7b', '#c9a6ff'];

const weekOf = t => Math.floor((t - MONDAY) / WEEK);
const weekStart = w => w * WEEK + MONDAY;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const maxOf = (list, f, start = -Infinity) => list.reduce((m, x) => Math.max(m, f(x)), start);
const minOf = (list, f, start = Infinity) => list.reduce((m, x) => Math.min(m, f(x)), start);
const ancestorsOf = p => {
  const out = [];
  for (let i = p.indexOf('/'); i >= 0; i = p.indexOf('/', i + 1)) out.push(p.slice(0, i));
  return out;
};

// Commits reachable from `tip` through parent links (only commits present in the list).
function reachable(commits, tip) {
  const index = new Map(commits.map((c, i) => [c.h, i]));
  const seen = new Set();
  const stack = tip && index.has(tip) ? [tip] : [];
  while (stack.length) {
    const h = stack.pop();
    if (seen.has(h)) continue;
    seen.add(h);
    for (const p of commits[index.get(h)].p) if (index.has(p) && !seen.has(p)) stack.push(p);
  }
  return seen;
}

// Walks history newest → oldest. Renames map older paths to today's path, so a moved file keeps its past.
// Returns per-file stats, the alias map, and file pairs that changed together.
function fileHistory(commits, { head, existing, now }) {
  const alias = new Map();
  const stats = new Map();
  const pairs = new Map();
  const current = p => alias.get(p) || p;
  for (const c of commits) {
    const touched = new Set();
    for (const [st, p, old] of c.f) {
      const cur = current(p);
      if (st === 'R' && old) alias.set(old, cur);
      touched.add(cur);
    }
    if (!head.has(c.h)) continue;
    const live = [...touched].filter(p => existing.has(p));
    for (const p of live) {
      let s = stats.get(p);
      if (!s) stats.set(p, (s = { commits: 0, authors: new Map(), first: c.at, last: c.at, recent: 0 }));
      s.commits++;
      s.authors.set(c.ae, (s.authors.get(c.ae) || 0) + 1);
      s.first = Math.min(s.first, c.at);
      s.last = Math.max(s.last, c.at);
      if (c.at > now - RECENT) s.recent++;
    }
    // Bulk commits (formatting, moves) say little about real coupling.
    if (live.length >= 2 && live.length <= 24) {
      live.sort();
      for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
        const key = `${live[i]}\0${live[j]}`;
        pairs.set(key, (pairs.get(key) || 0) + 1);
      }
    }
  }
  return { stats, alias, pairs };
}

// Change coupling: pairs that changed together in at least `min` commits with a Jaccard degree ≥ `degree`.
function couplings(pairs, stats, { min = 3, degree = 0.3, limit = 300 } = {}) {
  const out = [];
  for (const [key, shared] of pairs) {
    if (shared < min) continue;
    const [a, b] = key.split('\0');
    const ca = stats.get(a)?.commits || shared, cb = stats.get(b)?.commits || shared;
    const j = shared / (ca + cb - shared);
    if (j >= degree) out.push({ a, b, shared, degree: Math.round(j * 100) / 100 });
  }
  return out.sort((x, y) => y.shared * y.degree - x.shared * x.degree || (x.a < y.a ? -1 : 1)).slice(0, limit);
}

function quantile(values, q) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

// Change risk (Tornhill's "hotspots"): change frequency × size. Score 0..1 per file; the riskiest tail is flagged.
function changeRisk(files, stats) {
  const live = files.filter(f => !f.gen && !f.binary && f.lines > 0 && stats.get(f.path)?.commits);
  const maxC = maxOf(live, f => stats.get(f.path).commits, 1);
  const maxL = maxOf(live, f => f.lines, 1);
  const heat = new Map(live.map(f => [f.path, Math.sqrt((stats.get(f.path).commits / maxC) * (Math.sqrt(f.lines) / Math.sqrt(maxL)))]));
  const bar = Math.max(0.3, quantile([...heat.values()], 0.9));
  const hot = new Set(live.filter(f => heat.get(f.path) >= bar && stats.get(f.path).commits >= 3 && f.lines >= 50).map(f => f.path));
  return { heat, hot };
}

const topOf = map => {
  let best = null, n = 0, total = 0;
  for (const [k, v] of map) { total += v; if (v > n || (v === n && k < best)) { best = k; n = v; } }
  return { key: best, share: total ? n / total : 0 };
};

// Module health 15..100 with plain reasons; 15 mirrors the lowest skill level in the sky view.
function health(d, { team }) {
  let score = 100;
  const notes = [];
  if (d.codeLoc > 0) {
    const hotShare = d.hotLoc / d.codeLoc;
    if (d.hot) { score -= Math.round(Math.min(30, 10 + hotShare * 40)); notes.push(`${d.hot} high-risk file${d.hot > 1 ? 's' : ''}`); }
    if (!d.tests && d.codeLoc > 300) { score -= 12; notes.push('no tests'); }
    if (d.big) { score -= Math.min(15, d.big * 5); notes.push(`${d.big} large file${d.big > 1 ? 's' : ''}`); }
    const todoDensity = d.todo / Math.max(1, d.codeLoc / 1000);
    if (d.todo >= 3 && todoDensity > 3) { score -= Math.min(12, Math.round(todoDensity)); notes.push(`${d.todo} TODO markers`); }
    if (team > 1 && d.commits >= 10 && d.ownerShare >= 0.85) { score -= 8; notes.push(`knowledge silo (${Math.round(d.ownerShare * 100)}% one author)`); }
  }
  return { score: clamp(Math.round(score), 15, 100), notes };
}

function contributorsOf(commits) {
  const by = new Map();
  for (const c of commits) {
    let p = by.get(c.ae);
    if (!p) by.set(c.ae, (p = { email: c.ae, names: new Map(), commits: 0, first: c.at, last: c.at, dirs: new Map() }));
    p.commits++;
    p.names.set(c.an, (p.names.get(c.an) || 0) + 1);
    p.first = Math.min(p.first, c.at);
    p.last = Math.max(p.last, c.at);
    const tops = new Set(c.f.map(([, path]) => (path.includes('/') ? path.slice(0, path.indexOf('/')) : '.')));
    for (const t of tops) p.dirs.set(t, (p.dirs.get(t) || 0) + 1);
  }
  return [...by.values()]
    .map(p => ({ email: p.email, name: topOf(p.names).key || p.email, commits: p.commits, first: p.first, last: p.last,
      top: [...p.dirs].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d]) => d) }))
    .sort((a, b) => b.commits - a.commits || (a.name < b.name ? -1 : 1));
}

// Commits per week across the whole history, and a weekday × hour punch card in each author's local time.
function activity(commits) {
  if (!commits.length) return { weeks: [], start: 0, punch: Array.from({ length: 7 }, () => Array(24).fill(0)) };
  const w0 = weekOf(minOf(commits, c => c.at)), w1 = weekOf(maxOf(commits, c => c.at));
  const weeks = Array(w1 - w0 + 1).fill(0);
  const punch = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const c of commits) {
    weeks[weekOf(c.at) - w0]++;
    const local = new Date((c.at + c.tz * 60) * 1000);
    punch[(local.getUTCDay() + 6) % 7][local.getUTCHours()]++; // Monday first
  }
  return { start: weekStart(w0), weeks, punch };
}

// Tracked-file count over time, replayed from adds and deletes and anchored to today's count.
function growth(commits, head, today) {
  const ordered = commits.filter(c => head.has(c.h)).sort((a, b) => a.at - b.at);
  if (!ordered.length) return { start: 0, weeks: [] };
  let count = 0;
  const points = new Map();
  for (const c of ordered) {
    for (const [st] of c.f) count += st === 'A' || st === 'C' ? 1 : st === 'D' ? -1 : 0;
    points.set(weekOf(c.at), count);
  }
  const offset = today - count;
  const w0 = weekOf(ordered[0].at), w1 = weekOf(ordered[ordered.length - 1].at);
  const weeks = [];
  let last = offset;
  for (let w = w0; w <= w1; w++) { if (points.has(w)) last = points.get(w) + offset; weeks.push(Math.max(0, last)); }
  return { start: weekStart(w0), weeks };
}

// Which version first shipped each commit: the earliest tag that contains it; newer work on HEAD is "" (unreleased).
function claimVersions(commits, tags, tip) {
  const index = new Map(commits.map((c, i) => [c.h, i]));
  const owner = new Map();
  const list = tags.filter(t => index.has(t.sha)).map(t => ({ ...t, at: commits[index.get(t.sha)].at }))
    .sort((a, b) => a.at - b.at || (a.name < b.name ? -1 : 1));
  const claim = (from, label) => {
    const stack = [from];
    while (stack.length) {
      const h = stack.pop();
      if (owner.has(h) || !index.has(h)) continue;
      owner.set(h, label);
      stack.push(...commits[index.get(h)].p);
    }
  };
  for (const t of list) claim(t.sha, t.name);
  if (tip && index.has(tip) && !owner.has(tip)) claim(tip, '');
  return { owner, list, index };
}

// Versions from tags, newest first, with their commit counts, authors and changed files.
function versions(commits, tags, { tip, alias, existing }) {
  const { owner, list, index } = claimVersions(commits, tags, tip);
  const summary = new Map();
  for (const c of commits) {
    const label = owner.get(c.h);
    if (label === undefined) continue;
    let v = summary.get(label);
    if (!v) summary.set(label, (v = { commits: 0, authors: new Set(), counts: { A: 0, M: 0, D: 0, R: 0 }, changed: new Set() }));
    v.commits++;
    v.authors.add(c.ae);
    for (const [st, p] of c.f) {
      v.counts[st] = (v.counts[st] || 0) + 1;
      const cur = alias.get(p) || p;
      if (existing.has(cur)) v.changed.add(cur);
    }
  }
  const shape = (name, sha, at, prev) => {
    const v = summary.get(name) || { commits: 0, authors: new Set(), counts: { A: 0, M: 0, D: 0, R: 0 }, changed: new Set() };
    return { name: name || 'Unreleased', tag: !!name, sha, at, prev, commits: v.commits, authors: v.authors.size, counts: v.counts, changed: [...v.changed].sort().slice(0, 3000) };
  };
  const out = list.map((t, i) => shape(t.name, t.sha, t.at, i ? list[i - 1].name : null));
  if (summary.has('')) out.push(shape('', tip, commits[index.get(tip)].at, list.length ? list[list.length - 1].name : null));
  return out.reverse();
}

function languages(files) {
  const by = new Map();
  for (const f of files) {
    if (f.gen) continue;
    let l = by.get(f.lang);
    if (!l) by.set(f.lang, (l = { name: f.lang, color: f.color, kind: f.kind, files: 0, loc: 0, bytes: 0 }));
    l.files++;
    l.loc += f.binary ? 0 : f.lines - f.blank;
    l.bytes += f.bytes;
  }
  return [...by.values()].sort((a, b) => b.loc - a.loc || b.files - a.files);
}

// Tree nodes in path order (folders first), shaped like document nodes so the map and sky views can draw them.
function buildTree(name, files, { stats, heat, hot, now, team, contributors }) {
  const nameOf = new Map(contributors.map(c => [c.email, c.name]));
  const nodes = new Map();
  const root = { id: '#root', title: name, parentId: null, topicId: null, depth: 0, kind: 'dir', path: '' };
  nodes.set('#root', root);
  const dirOf = p => {
    if (!p) return root;
    if (nodes.has(p)) return nodes.get(p);
    const slash = p.lastIndexOf('/');
    const parent = dirOf(slash < 0 ? '' : p.slice(0, slash));
    const d = { id: p, title: p.slice(slash + 1), parentId: parent.id, depth: parent.depth + 1, kind: 'dir', path: p };
    d.topicId = parent === root ? d.id : parent.topicId;
    nodes.set(p, d);
    return d;
  };
  for (const f of files) {
    const slash = f.path.lastIndexOf('/');
    const parent = dirOf(slash < 0 ? '' : f.path.slice(0, slash));
    const s = stats.get(f.path);
    const own = s ? topOf(s.authors) : { key: null, share: 0 };
    const loc = f.binary ? 0 : f.lines - f.blank;
    nodes.set(f.path, {
      id: f.path, title: f.path.slice(slash + 1), parentId: parent.id, depth: parent.depth + 1, kind: 'file', path: f.path,
      topicId: parent === root ? f.path : parent.topicId,
      lang: f.lang, color: f.color, langKind: f.kind, hl: f.hl || null, loc, lines: f.lines, bytes: f.bytes, todo: f.todo, gen: f.gen, test: f.test, binary: f.binary, link: f.link,
      commits: s?.commits || 0, authors: s?.authors.size || 0, owner: own.key, ownerName: own.key ? nameOf.get(own.key) || own.key : null,
      ownerShare: Math.round(own.share * 100) / 100, first: s?.first || 0, last: s?.last || 0, recent: s?.recent || 0,
      heat: Math.round((heat.get(f.path) || 0) * 1000) / 1000, hot: hot.has(f.path),
    });
  }
  // Folder totals, bottom-up.
  const dirs = [...nodes.values()].filter(n => n.kind === 'dir');
  for (const d of dirs) Object.assign(d, { files: 0, loc: 0, codeLoc: 0, bytes: 0, todo: 0, hot: 0, hotLoc: 0, tests: 0, big: 0, langs: {}, commits: 0, authorsMap: new Map(), first: 0, last: 0, recent: 0, heat: 0 });
  for (const n of nodes.values()) {
    if (n.kind !== 'file') continue;
    for (let d = nodes.get(n.parentId); d; d = nodes.get(d.parentId)) {
      d.files++;
      d.bytes += n.bytes;
      if (n.gen) continue;
      d.loc += n.loc;
      d.todo += n.todo;
      if (n.langKind === 'code') { d.codeLoc += n.loc; if (n.loc > 800) d.big++; }
      if (n.hot) { d.hot++; d.hotLoc += n.loc; }
      if (n.test) d.tests++;
      d.heat = Math.max(d.heat, n.heat);
      if (n.loc) d.langs[n.lang] = (d.langs[n.lang] || 0) + n.loc;
    }
  }
  return { nodes, root, dirs, nameOf, team, now };
}

// Folder commit counts, authors and recency from each commit's touched files (a commit counts once per folder).
function folderHistory(tree, commits, { head, alias, existing, now }) {
  const { nodes, dirs, nameOf } = tree;
  for (const c of commits) {
    if (!head.has(c.h)) continue;
    const touched = new Set();
    for (const [, p] of c.f) {
      const cur = alias.get(p) || p;
      if (!existing.has(cur)) continue;
      touched.add('#root');
      for (const a of ancestorsOf(cur)) touched.add(a);
    }
    for (const id of touched) {
      const d = nodes.get(id);
      if (!d) continue;
      d.commits++;
      d.authorsMap.set(c.ae, (d.authorsMap.get(c.ae) || 0) + 1);
      d.first = d.first ? Math.min(d.first, c.at) : c.at;
      d.last = Math.max(d.last, c.at);
      if (c.at > now - RECENT) d.recent++;
    }
  }
  for (const d of dirs) {
    const own = topOf(d.authorsMap);
    Object.assign(d, { authors: d.authorsMap.size, owner: own.key, ownerName: own.key ? nameOf.get(own.key) || own.key : null, ownerShare: Math.round(own.share * 100) / 100 });
    delete d.authorsMap;
    const h = health(d, { team: tree.team });
    d.health = h.score;
    d.healthNotes = h.notes;
  }
}

// Everything the code views need, from a scan and a parsed log.
// headSet: commits on the checked-out branch (from rev-list); falls back to parent links from headSha.
function analyze({ name, files, commits, refs = { branches: [], remotes: [], tags: [], head: null }, headSha, headSet, now = Math.floor(Date.now() / 1000), notices = [] }) {
  const existing = new Set(files.map(f => f.path));
  const head = headSet?.size ? headSet : headSha ? reachable(commits, headSha) : new Set(commits.map(c => c.h));
  const { stats, alias, pairs } = fileHistory(commits, { head, existing, now });
  const { heat, hot } = changeRisk(files, stats);
  const people = contributorsOf(commits.filter(c => head.has(c.h)));
  const team = people.length;
  const tree = buildTree(name, files, { stats, heat, hot, now, team, contributors: contributorsOf(commits) });
  folderHistory(tree, commits, { head, alias, existing, now });
  const topics = [...tree.nodes.values()].filter(n => n.parentId === '#root');
  const colors = new Map(topics.map((n, i) => [n.id, PALETTE[i % PALETTE.length]]));
  const nodes = [];
  const children = new Map();
  for (const n of tree.nodes.values()) if (n.parentId) (children.get(n.parentId) || children.set(n.parentId, []).get(n.parentId)).push(n);
  const order = (a, b) => (a.kind === b.kind ? a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || (a.title < b.title ? -1 : 1) : a.kind === 'dir' ? -1 : 1);
  const stack = [tree.root];
  while (stack.length) {
    const n = stack.pop();
    n.topicColor = n.id === '#root' ? '#d8f6ff' : colors.get(n.topicId) || '#8fb4c8';
    n.body = n.path;
    n.words = 0;
    nodes.push(n);
    const kids = (children.get(n.id) || []).sort(order);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  const all = contributorsOf(commits);
  const firstTs = commits.length ? minOf(commits, c => c.at) : 0;
  const lastTs = commits.length ? maxOf(commits, c => c.at) : 0;
  const index = new Map(all.map((p, i) => [p.email, i]));
  const root = tree.root;
  const shipped = claimVersions(commits, refs.tags, headSha || commits[0]?.h).owner;
  return {
    name,
    nodes,
    commits: commits.map(c => ({ h: c.h, p: c.p, a: index.get(c.ae), t: c.at, tz: c.tz, s: c.s, refs: c.refs, f: c.f, head: head.has(c.h), v: shipped.get(c.h) ?? null })),
    contributors: all,
    alias: Object.fromEntries(alias),
    couplings: couplings(pairs, stats),
    languages: languages(files),
    activity: activity(commits),
    growth: growth(commits, head, files.filter(f => !f.link).length),
    versions: versions(commits, refs.tags, { tip: headSha || commits[0]?.h, alias, existing }),
    refs,
    health: { score: root.health, notes: root.healthNotes },
    stats: {
      files: root.files, dirs: tree.dirs.length - 1, loc: root.loc, codeLoc: root.codeLoc, bytes: root.bytes, todo: root.todo, hot: root.hot, tests: root.tests,
      commits: commits.length, headCommits: head.size, contributors: team, allContributors: all.length, firstTs, lastTs,
      branches: refs.branches.length, remotes: refs.remotes.length, tags: refs.tags.length,
      generated: files.filter(f => f.gen).length, binary: files.filter(f => f.binary).length,
    },
    notices,
  };
}

module.exports = { analyze, reachable, fileHistory, couplings, changeRisk, health, contributorsOf, activity, growth, versions, claimVersions, languages, weekOf, weekStart, ancestorsOf, PALETTE };
