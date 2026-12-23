// Codebase lens: how the shared map, sky and city views read a repository analysis.
// The colour mode decides brightness tiers (green brightest … grey dimmest) and status-light colours;
// light themes use the `light` ramps, where important means strong and quiet means pale.
// Skill levels are module health; the red spark always marks files with high change risk (large and changed often).
const { num, ago, plural } = require('./format');

const DAY = 86400;
const MODES = {
  activity: { label: 'Activity', legend: [['green', '#4fe9ff', 'Busy · 90 days'], ['amber', '#2c9fc4', 'Some recent work'], ['red', '#5d7690', 'Quiet'], ['grey', '#3a4a58', 'No history']],
    light: ['#0077c8', '#4fa3d8', '#9fb3c3', '#d5dde4'] },
  risk: { label: 'Change risk', legend: [['green', '#ff4d5e', 'High risk'], ['amber', '#ff9b57', 'Elevated'], ['red', '#e6c46a', 'Low'], ['grey', '#4a5a68', 'Calm']],
    light: ['#e0243a', '#f0782a', '#d9a52a', '#cfd6dd'] },
  age: { label: 'Code age', legend: [['green', '#7dffb3', 'Changed this month'], ['amber', '#3fcf9a', 'This half-year'], ['red', '#3b8f7a', 'Within 2 years'], ['grey', '#3e4f5c', 'Older or never']],
    light: ['#0c9e62', '#47bd8c', '#9bd3bc', '#d3dbe0'] },
  owners: { label: 'Ownership', legend: [['green', '#c7a2ff', '3+ authors'], ['amber', '#9b7ee6', 'Two authors'], ['red', '#ff7ab8', 'One author'], ['grey', '#4a4f68', 'No history']],
    light: ['#7448d8', '#a184e6', '#e04f97', '#d3d4e0'] },
  language: { label: 'Language', legend: [] },
};

const quantile = (values, q) => {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

// "Busy" means the top quarter of recent activity, separately for files and folders.
const cache = new WeakMap();
function thresholds(nodes) {
  if (cache.has(nodes)) return cache.get(nodes);
  const files = nodes.filter(n => n.kind === 'file' && n.recent > 0).map(n => n.recent);
  const dirs = nodes.filter(n => n.kind === 'dir' && n.recent > 0).map(n => n.recent);
  const t = { file: Math.max(2, quantile(files, 0.75)), dir: Math.max(3, quantile(dirs, 0.75)) };
  cache.set(nodes, t);
  return t;
}

// Health for a single file, on the same 15..100 scale as folders.
const fileHealth = n => Math.max(15, 100 - (n.hot ? 35 : 0) - (n.loc > 800 ? 15 : 0) - (n.todo > 3 ? 10 : 0));

function createCodeLens(nodes, state) {
  const repo = state?.repo;
  const mode = MODES[state?.colorBy] ? state.colorBy : 'activity';
  const now = state?.now || Date.now() / 1000;
  const byId = new Map(nodes.map(n => [n.id, n]));
  const t = thresholds(nodes);
  const node = id => byId.get(id) || {};
  const dominant = n => {
    let best = null, loc = -1;
    for (const [lang, v] of Object.entries(n.langs || {})) if (v > loc) { best = lang; loc = v; }
    return repo?.languages.find(l => l.name === best)?.color || '#8fa3b5';
  };
  const tier = n => {
    const dir = n.kind === 'dir';
    if (mode === 'risk') return (dir ? n.hot > 0 : n.hot) ? 'green' : n.heat >= 0.35 ? 'amber' : n.heat > 0 ? 'red' : 'grey';
    if (mode === 'age') return !n.last ? 'grey' : n.last >= now - 30 * DAY ? 'green' : n.last >= now - 182 * DAY ? 'amber' : n.last >= now - 730 * DAY ? 'red' : 'grey';
    if (mode === 'owners') return n.authors >= 3 ? 'green' : n.authors === 2 ? 'amber' : n.authors === 1 ? 'red' : 'grey';
    return n.recent >= (dir ? t.dir : t.file) ? 'green' : n.recent > 0 ? 'amber' : n.commits > 0 ? 'red' : 'grey';
  };
  const legend = state?.light && MODES[mode].light ? MODES[mode].legend.map(([tone, , text], i) => [tone, MODES[mode].light[i], text]) : MODES[mode].legend;
  const color = (n, tone) => (mode === 'language' ? (n.kind === 'dir' ? dominant(n) : n.color || '#8fa3b5') : (legend.find(l => l[0] === tone) || legend[legend.length - 1])[1]);
  const word = tone => (mode === 'language' ? null : legend.find(l => l[0] === tone)?.[2]) || '';
  const health = n => (n.id === '#root' ? repo?.health.score ?? n.health : n.kind === 'dir' ? n.health : fileHealth(n));
  const lens = {
    mode,
    tone: id => tier(node(id)),
    led: id => { const n = node(id); return color(n, tier(n)); },
    ember: id => { const n = node(id); return n.kind === 'dir' ? n.hot > 0 : !!n.hot; },
    label: id => word(tier(node(id))) || node(id).lang || 'Folder',
    meta: n => (n.kind === 'dir'
      ? [`${num(n.files)} FILES`, `${num(n.loc)} LOC`, n.commits ? `${num(n.commits)} COMMITS` : ''].filter(Boolean).join(' · ')
      : [String(n.lang || 'FILE').toUpperCase(), `${num(n.loc)} LOC`, n.commits ? `${num(n.commits)} COMMITS` : ''].filter(Boolean).join(' · ')),
    tip: n => `${n.path || n.title} · ${num(n.loc)} lines${n.commits ? ` · ${plural(n.commits, 'commit')} · changed ${ago(n.last, now)}` : ''}${n.hot ? ' · high change risk' : ''}`,
    aria: n => `${n.kind === 'dir' ? 'Folder' : 'File'} ${n.title}. ${lens.label(n.id)}. ${num(n.loc)} lines${n.commits ? `, ${n.commits} commits` : ''}${n.hot ? ', high change risk' : ''}`,
    colors: () => Object.fromEntries(nodes.map(n => [n.id, n.topicColor])),
    skill: id => { const level = health(node(id)) ?? 100; return { level, completion: (level - 15) / 85 }; },
    perk: id => {
      const n = node(id);
      if (!n.id) return null;
      const parent = byId.get(n.parentId);
      const where = parent && parent.id !== '#root' ? `In ${parent.path}` : n.id === '#root' ? 'Whole repository' : 'Top level';
      if (n.kind === 'dir') {
        return { title: n.title, rank: `Health <b>${health(n)}</b>`, state: n.hot ? `${n.hot} HIGH-RISK FILE${n.hot > 1 ? 'S' : ''}` : 'STABLE',
          desc: n.healthNotes?.length ? `${n.healthNotes.join(' · ')}. ${num(n.files)} files, ${num(n.loc)} lines.` : `${num(n.files)} files · ${num(n.loc)} lines${n.commits ? ` · ${plural(n.commits, 'commit')}` : ''}`, req: where };
      }
      const owner = n.ownerName ? ` · ${n.ownerName} ${Math.round(n.ownerShare * 100)}%` : '';
      return { title: n.title, rank: `<b>${num(n.loc)}</b> lines`, state: n.hot ? 'HIGH CHANGE RISK' : (word(tier(n)) || n.lang || '').toUpperCase(),
        desc: n.commits ? `${plural(n.commits, 'commit')} by ${plural(n.authors, 'person', 'people')} · changed ${ago(n.last, now)}${owner}` : `${n.lang || 'File'} · no history`, req: where };
    },
    hud: () => ({
      topLabel: 'HIGH RISK', top: repo?.stats.hot ?? 0, levelLabel: 'HEALTH', level: repo?.health.score ?? 100, next: (repo?.health.score ?? 100) / 100,
      right: repo?.source.git ? `${num(repo.stats.commits)} commits · ${plural(repo.stats.contributors, 'person', 'people')}` : `${num(repo?.stats.files || 0)} files`,
      title: repo?.name || '',
    }),
    links: () => (repo?.couplings || []).filter(c => byId.has(c.a) && byId.has(c.b))
      .map(c => ({ from: c.a, to: c.b, reason: `Changed together in ${c.shared} commits (${Math.round(c.degree * 100)}%)` })),
    tint: id => (mode === 'language' ? lens.led(id) : null),
    legend: () => (mode === 'language' ? (repo?.languages || []).slice(0, 6).map(l => [l.color, l.name]) : legend.map(([, c, text]) => [c, text])),
  };
  return lens;
}

module.exports = { createCodeLens, MODES, fileHealth };
