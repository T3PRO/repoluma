// Insights dashboard: health, languages, change risk, change coupling, knowledge, people, work rhythm, size and age.
import { esc } from '../model.js';
import { ago, day, num, bytes, plural, pct, initials } from './format.js';

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

function donut(langs) {
  const total = langs.reduce((s, l) => s + l.loc, 0) || 1;
  const R = 54, C = 2 * Math.PI * R;
  let off = 0;
  const arcs = langs.slice(0, 8).map(l => {
    const len = (l.loc / total) * C;
    const arc = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${l.color}" stroke-width="16" stroke-dasharray="${Math.max(0, len - 1.5).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"><title>${esc(l.name)} ${pct(l.loc / total)}</title></circle>`;
    off += len;
    return arc;
  }).join('');
  return `<svg class="donut" viewBox="0 0 140 140" aria-hidden="true"><g transform="rotate(-90 70 70)">${arcs}</g><text x="70" y="66" text-anchor="middle" class="donut-n">${langs.length}</text><text x="70" y="84" text-anchor="middle" class="donut-l">LANGUAGES</text></svg>`;
}

function gauge(score) {
  const R = 58, C = 2 * Math.PI * R * 0.75;
  const tone = score >= 75 ? 'var(--green)' : score >= 50 ? 'var(--amber)' : 'var(--red)';
  return `<svg class="gauge" viewBox="0 0 160 140" aria-hidden="true"><g transform="rotate(135 80 80)"><circle r="${R}" cx="80" cy="80" fill="none" class="gauge-track" stroke-dasharray="${C.toFixed(1)} 999"/>
    <circle r="${R}" cx="80" cy="80" fill="none" stroke="${tone}" class="gauge-fill" stroke-dasharray="${((C * score) / 100).toFixed(1)} 999"/></g>
    <text x="80" y="88" text-anchor="middle" class="gauge-n">${score}</text><text x="80" y="108" text-anchor="middle" class="gauge-l">HEALTH</text></svg>`;
}

const CATS = { framework: 'FRAMEWORKS', data: 'DATA', ai: 'AI · ML', testing: 'TESTING', cloud: 'CLOUD · SERVICES', infra: 'DELIVERY', tooling: 'TOOLING' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Daily commits for the 53 weeks that end with the newest commit, Monday-first columns, in local time.
function calendar(commits, lastTs) {
  if (!commits.length) return '<p class="muted">No commits yet.</p>';
  const end = new Date(lastTs * 1000);
  end.setHours(0, 0, 0, 0);
  const start = new Date(end);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - 52 * 7); // Monday, 52 weeks before the last week
  const key = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const counts = new Map();
  for (const c of commits) { const d = new Date(c.t * 1000); if (d >= start) counts.set(key(d), (counts.get(key(d)) || 0) + 1); }
  const max = Math.max(1, ...counts.values());
  let cells = '', months = '', lastMonth = -1, total = 0, active = 0;
  for (let w = 0; w < 53; w++) {
    for (let d = 0; d < 7; d++) {
      const date = new Date(start);
      date.setDate(start.getDate() + w * 7 + d);
      if (d === 0 && date.getMonth() !== lastMonth) { lastMonth = date.getMonth(); months += `<span style="grid-column:${w + 1}">${MONTHS[lastMonth]}</span>`; }
      if (date > end) { cells += '<i class="cal-out"></i>'; continue; }
      const n = counts.get(key(date)) || 0;
      total += n;
      if (n) active++;
      const level = n === 0 ? 0 : Math.min(4, Math.ceil((n / max) * 4));
      cells += `<i class="cal-${level}" style="grid-column:${w + 1};grid-row:${d + 1}" title="${date.toDateString()} · ${plural(n, 'commit')}"></i>`;
    }
  }
  return `<div class="cal-months">${months}</div><div class="cal">${cells}</div>
    <p class="muted small">${plural(total, 'commit')} on ${plural(active, 'day')} in the year up to ${day(lastTs)}.</p>`;
}

const card = (title, body, cls = '') => `<section class="ins-card hud-frame ${cls}"><h3>${title}</h3>${body}</section>`;
const rowsOf = (items, render, empty = 'Nothing to show.') => (items.length ? `<ul class="ins-list">${items.map(render).join('')}</ul>` : `<p class="muted">${empty}</p>`);

export function createInsights(el, { onSelect, onPerson, onVersion }) {
  let repo = null;

  function render() {
    const s = repo.stats;
    const files = repo.nodes.filter(n => n.kind === 'file' && !n.gen);
    const modules = repo.nodes.filter(n => n.parentId === '#root' && n.kind === 'dir');
    const hot = files.filter(f => f.heat > 0).sort((a, b) => b.heat - a.heat).slice(0, 10);
    const big = [...files].sort((a, b) => b.loc - a.loc).slice(0, 8);
    const stale = files.filter(f => f.last && f.langKind === 'code').sort((a, b) => a.last - b.last).slice(0, 8);
    const fresh = files.filter(f => f.last).sort((a, b) => b.last - a.last).slice(0, 8);
    const todos = files.filter(f => f.todo).sort((a, b) => b.todo - a.todo).slice(0, 8);
    const langs = repo.languages.filter(l => l.loc > 0);
    const total = langs.reduce((a, l) => a + l.loc, 0) || 1;
    const team = s.contributors > 1;
    const merges = repo.commits.filter(c => c.p.length > 1).length;
    const ageDays = s.firstTs ? (s.lastTs - s.firstTs) / 86400 : 0;
    const perWeek = ageDays > 0 ? s.commits / Math.max(1, ageDays / 7) : 0;
    const codeFiles = files.filter(f => f.langKind === 'code');
    const testRatio = codeFiles.length ? codeFiles.filter(f => f.test).length / codeFiles.length : 0;
    const punch = repo.activity.punch;
    const pmax = Math.max(1, ...punch.flat());
    const fileBtn = (f, value, share) => `<li><button data-node="${esc(f.id)}"><span class="ins-name"><i style="--c:${f.color}"></i>${esc(f.title)}<small>${esc(f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '')}</small></span><span class="ins-val">${value}</span>${share !== undefined ? `<span class="bar"><b style="width:${Math.max(2, Math.round(share * 100))}%"></b></span>` : ''}</button></li>`;
    el.innerHTML = `<div class="ins-grid">
      ${card('HEALTH', `<div class="ins-health">${gauge(repo.health.score)}<div>${repo.health.notes.length ? `<ul class="notes">${repo.health.notes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="ok">No warning signs.</p>'}
        <p class="muted">Health starts at 100 and loses points for high change risk, missing tests, very large files, many TODOs and one-person modules.</p></div></div>`, 'span2')}
      ${card('LANGUAGES', `<div class="ins-langs">${donut(langs)}<ul class="langlist">${langs.slice(0, 7).map(l => `<li><i style="--c:${l.color}"></i>${esc(l.name)}<b>${l.loc / total < 0.01 ? '<1%' : pct(l.loc / total)}</b><small>${num(l.loc)}</small></li>`).join('')}</ul></div>`)}
      ${card('REPOSITORY FACTS', `<dl class="facts">
        <dt>Files</dt><dd>${num(s.files)}${s.generated ? ` <small>(${num(s.generated)} generated)</small>` : ''}</dd>
        <dt>Lines of code</dt><dd>${num(s.loc)}</dd>
        <dt>Size on disk</dt><dd>${bytes(s.bytes)}</dd>
        ${repo.source.git ? `<dt>First commit</dt><dd>${day(s.firstTs)} <small>${ago(s.firstTs)}</small></dd>
        <dt>Commits per week</dt><dd>${perWeek.toFixed(1)}</dd>
        <dt>Merge commits</dt><dd>${pct(merges / Math.max(1, s.commits))}</dd>
        <dt>Branches · tags</dt><dd>${num(s.branches + s.remotes)} · ${num(s.tags)}</dd>` : ''}
        <dt>Test files</dt><dd>${pct(testRatio)} <small>of code files</small></dd>
        <dt>TODO markers</dt><dd>${num(s.todo)}</dd></dl>`)}
      ${card('CHANGE RISK', `<p class="muted">Large files that change often: where bugs gather and refactoring pays most.</p>${rowsOf(hot, f => fileBtn(f, `${f.commits}× · ${num(f.loc)}`, f.heat), 'Low risk everywhere: nothing is both large and changed often.')}`, 'span2')}
      ${card('CHANGE COUPLING', `<p class="muted">Files that keep changing together. Pairs in different folders often hide a dependency.</p>${rowsOf(repo.couplings.slice(0, 10), c => `<li><button data-node="${esc(c.a)}"><span class="ins-name">${esc(c.a.split('/').pop())} <em>⇄</em> ${esc(c.b.split('/').pop())}<small>${esc(c.a)} · ${esc(c.b)}</small></span><span class="ins-val">${c.shared}× · ${pct(c.degree)}</span><span class="bar"><b style="width:${Math.round(c.degree * 100)}%"></b></span></button></li>`, 'No strong pairs yet.')}`, 'span2')}
      ${repo.source.git ? card('KNOWLEDGE', `<p class="muted">${team ? 'Who knows each module best. One author with most of the commits is a knowledge silo.' : 'One person wrote everything, so ownership risk does not apply yet.'}</p>${rowsOf(modules.filter(m => m.commits).sort((a, b) => b.commits - a.commits).slice(0, 10), m => `<li><button data-node="${esc(m.id)}"><span class="ins-name"><i style="--c:${m.topicColor}"></i>${esc(m.title)}/<small>${esc(m.ownerName || '—')}</small></span><span class="ins-val">${pct(m.ownerShare)}${team && m.commits >= 10 && m.ownerShare >= 0.85 ? ' <b class="silo">SILO</b>' : ''}</span><span class="bar"><b style="width:${Math.round(m.ownerShare * 100)}%"></b></span></button></li>`)}`) : ''}
      ${repo.source.git ? card('PEOPLE', rowsOf(repo.contributors.slice(0, 10), c => `<li><button data-person="${esc(c.email)}"><span class="ins-name"><span class="avatar">${esc(initials(c.name))}</span>${esc(c.name)}<small>${day(c.first)} → ${ago(c.last)}</small></span><span class="ins-val">${num(c.commits)}</span><span class="bar"><b style="width:${Math.round((c.commits / Math.max(1, repo.contributors[0].commits)) * 100)}%"></b></span></button></li>`)) : ''}
      ${repo.source.git ? card('ACTIVITY CALENDAR', calendar(repo.commits, s.lastTs), 'span2') : ''}
      ${repo.stack?.items.length ? card('TECH STACK', `<p class="muted">Read from ${plural(repo.stack.manifests, 'manifest')} and infrastructure files.</p>${Object.entries(CATS).map(([cat, label]) => {
        const items = repo.stack.items.filter(i => i.cat === cat);
        return items.length ? `<div class="stack-row"><small>${label}</small><div class="chips">${items.map(i => `<span class="chip stack-${cat}" title="Found in ${esc(i.from)}">${esc(i.name)}</span>`).join('')}</div></div>` : '';
      }).join('')}`, 'span2') : ''}
      ${repo.source.git ? card('WORK RHYTHM', `<p class="muted">Commits by weekday and hour, in each author's own time zone.</p><div class="punch">${punch.map((row, d) => `<span class="pd">${DAYS[d]}</span>${row.map((v, h) => `<i style="--v:${(v / pmax).toFixed(2)}" title="${DAYS[d]} ${String(h).padStart(2, '0')}:00 · ${plural(v, 'commit')}"></i>`).join('')}`).join('')}<span></span>${[0, 6, 12, 18].map(h => `<span class="ph" style="grid-column:${h + 2}">${String(h).padStart(2, '0')}</span>`).join('')}</div>`, 'span2') : ''}
      ${repo.versions.length ? card('VERSIONS', rowsOf(repo.versions.slice(0, 8), v => `<li><button data-version="${esc(v.name)}"><span class="ins-name">${v.tag ? '◆ ' : ''}${esc(v.name)}<small>${day(v.at)}</small></span><span class="ins-val">${plural(v.commits, 'commit')}</span></button></li>`)) : ''}
      ${card('LARGEST FILES', rowsOf(big, f => fileBtn(f, num(f.loc), f.loc / Math.max(1, big[0]?.loc))))}
      ${repo.source.git ? card('QUIET CORNERS', `<p class="muted">Code nobody changed for the longest time.</p>${rowsOf(stale, f => fileBtn(f, ago(f.last)))}`) : ''}
      ${repo.source.git ? card('RECENTLY CHANGED', rowsOf(fresh, f => fileBtn(f, ago(f.last)))) : ''}
      ${card('TODO RADAR', `<p class="big-n">${num(s.todo)}<small> markers</small></p>${rowsOf(todos, f => fileBtn(f, num(f.todo)), 'No TODO, FIXME, HACK or XXX markers.')}`)}
    </div>`;
  }

  el.addEventListener('click', e => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.node) onSelect(t.dataset.node);
    else if (t.dataset.person) onPerson(t.dataset.person);
    else if (t.dataset.version) onVersion(t.dataset.version);
  });

  return { setRepo(next) { repo = next; render(); } };
}
