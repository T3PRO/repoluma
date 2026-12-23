// Markdown report of a repository analysis: health, modules, change risk, coupling, knowledge, versions, people.
const pad = n => String(n).padStart(2, '0');
const day = ts => {
  if (!ts) return '—';
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const stamp = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const cell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const n = v => Number(v || 0).toLocaleString('en-US');
const table = (head, rows) => (rows.length ? [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map(r => `| ${r.map(cell).join(' | ')} |`)] : ['_None._']);

function codebaseReport(data, { now = new Date() } = {}) {
  const s = data.stats;
  const nodes = data.nodes;
  const byId = new Map(nodes.map(x => [x.id, x]));
  const modules = nodes.filter(x => x.parentId === '#root' && x.kind === 'dir');
  const files = nodes.filter(x => x.kind === 'file');
  const nameOf = new Map(data.contributors.map(c => [c.email, c.name]));
  const totalLoc = data.languages.reduce((a, l) => a + l.loc, 0) || 1;
  const head = data.head ? `${data.head.branch || 'detached HEAD'} @ ${data.head.sha.slice(0, 7)}` : 'no Git history';
  const out = [
    `# Codebase report: ${data.name}`,
    '',
    `Source: ${data.source.remote || data.source.input} · Branch: ${head} · Generated ${stamp(now)}`,
    '',
    '## Summary',
    '',
    `- Health: ${data.health.score} / 100${data.health.notes.length ? ` (${data.health.notes.join(', ')})` : ''}`,
    `- Files: ${n(s.files)}${s.generated ? ` (${n(s.generated)} generated or vendored)` : ''} · Lines of code: ${n(s.loc)} · Test files: ${n(s.tests)} · TODO markers: ${n(s.todo)}`,
    `- Languages: ${data.languages.filter(l => l.loc).slice(0, 6).map(l => `${l.name} ${l.loc / totalLoc < 0.01 ? '<1' : Math.round((l.loc / totalLoc) * 100)}%`).join(', ') || '—'}`,
  ];
  if (data.source.git) {
    out.push(`- Commits: ${n(s.commits)} · Contributors: ${n(s.contributors)} · First commit: ${day(s.firstTs)} · Last commit: ${day(s.lastTs)}`);
    out.push(`- Branches: ${n(s.branches)} local, ${n(s.remotes)} remote · Tags: ${n(s.tags)}`);
  }
  for (const note of data.notices) out.push(`- Note: ${note}`);
  out.push('', '## Modules', '', ...table(['Module', 'Files', 'Lines', 'Commits', 'Health', 'Notes'],
    modules.sort((a, b) => b.loc - a.loc).map(m => [m.title, n(m.files), n(m.loc), n(m.commits), m.health, m.healthNotes.join(', ') || 'healthy'])));
  const hot = files.filter(f => f.hot).sort((a, b) => b.heat - a.heat).slice(0, 15);
  out.push('', '## Change risk', '', 'Files that are both large and changed often. They are the most likely places for bugs and the best places to refactor.', '',
    ...table(['File', 'Lines', 'Commits', 'Authors', 'Last change'], hot.map(f => [f.path, n(f.loc), n(f.commits), n(f.authors), day(f.last)])));
  out.push('', '## Change coupling', '', 'Files that keep changing together. A pair in different modules can hide a dependency.', '',
    ...table(['File', 'Changes with', 'Shared commits', 'Degree'], data.couplings.slice(0, 15).map(c => [c.a, c.b, n(c.shared), `${Math.round(c.degree * 100)}%`])));
  if (s.contributors > 1) {
    const silos = modules.filter(m => m.commits >= 10 && m.ownerShare >= 0.85);
    out.push('', '## Knowledge', '', ...table(['Module', 'Main author', 'Share of commits', 'Risk'],
      modules.filter(m => m.commits).map(m => [m.title, nameOf.get(m.owner) || m.owner || '—', `${Math.round(m.ownerShare * 100)}%`, silos.includes(m) ? 'knowledge silo' : ''])));
  }
  if (data.versions.length) out.push('', '## Versions', '', ...table(['Version', 'Date', 'Commits', 'Files changed', 'Authors'],
    data.versions.slice(0, 25).map(v => [v.name, day(v.at), n(v.commits), n(Object.values(v.counts).reduce((a, b) => a + b, 0)), n(v.authors)])));
  if (data.contributors.length) out.push('', '## Contributors', '', ...table(['Name', 'Commits', 'First', 'Last', 'Main areas'],
    data.contributors.slice(0, 20).map(c => [c.name, n(c.commits), day(c.first), day(c.last), c.top.join(', ')])));
  if (data.changes?.length) out.push('', '## Uncommitted changes', '', ...data.changes.map(c => `- \`${c.x}${c.y}\` ${c.path}${byId.has(c.path) ? '' : ' (not tracked)'}`));
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

module.exports = { codebaseReport };
