// Skill tree in the style of a constellation sky: stars light up as work is finished.
// Markup is pure string building; a lens (doclens.js or code/lens.js) says how bright each star is.
// The backdrop and overlay are small DOM helpers. graph.js owns events and camera.
import { esc } from './model.js';
import { mulberry32, paintNebula, paintStars } from './starfield.js';

export const FLARE = 'M0,-22 C1,-6 6,-1 22,0 C6,1 1,6 0,22 C-1,6 -6,1 -22,0 C-6,-1 -1,-6 0,-22 Z';
const DEFS = `<defs>
  <radialGradient id="sg-glow"><stop offset="0" stop-color="#fff" stop-opacity="1"/><stop offset=".1" stop-color="#eef5ff" stop-opacity=".9"/><stop offset=".28" stop-color="#bfd5ff" stop-opacity=".34"/><stop offset=".6" stop-color="#7fa6e6" stop-opacity=".08"/><stop offset="1" stop-color="#5c7fc0" stop-opacity="0"/></radialGradient>
  <radialGradient id="sg-pillar" cx=".5" cy=".6" r=".5"><stop offset="0" stop-color="#a4bce4" stop-opacity=".15"/><stop offset=".5" stop-color="#6f88b6" stop-opacity=".06"/><stop offset="1" stop-color="#4b6290" stop-opacity="0"/></radialGradient>
  <radialGradient id="sg-base"><stop offset="0" stop-color="#dbe7ff" stop-opacity=".2"/><stop offset=".5" stop-color="#9fb6e0" stop-opacity=".07"/><stop offset="1" stop-color="#9fb6e0" stop-opacity="0"/></radialGradient>
</defs>`;

const trunc = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// Star labels: at most two short lines, so neighbours on a ring do not collide.
function labelLines(title, max = 18) {
  const lines = [''];
  for (const word of title.split(/\s+/).filter(Boolean)) {
    const i = lines.length - 1;
    if (lines[i] && lines[i].length + word.length + 1 > max) {
      if (i === 1) { lines[1] += ` ${word}`; continue; }
      lines.push(word);
    } else lines[i] += `${lines[i] ? ' ' : ''}${word}`;
  }
  return lines.map(l => trunc(l, max + 2));
}
const r1 = v => Math.round(v * 10) / 10;

function label(n) {
  const lines = labelLines(n.title);
  const y0 = n.labelUp ? -30 - (lines.length - 1) * 13 : 34;
  return `<text class="star-label" y="${y0}">${lines.map((l, i) => `<tspan x="0" dy="${i ? 13 : 0}">${esc(l)}</tspan>`).join('')}</text>`;
}

export function skyMarkup({ placed, lens, selected, path, highlight, related, shown, current, gap = 200 }) {
  const byId = new Map(placed.nodes.map(n => [n.id, n]));
  const tone = new Map(placed.nodes.map(n => [n.id, lens.tone(n.id)]));
  const pillars = placed.skills.map(s => {
    const half = Math.max(130, (s.right - s.left) / 2 - 30);
    const top = s.top - 80, bottom = 170;
    return `<ellipse class="sky-pillar" cx="${r1(s.x)}" cy="${r1((top + bottom) / 2)}" rx="${r1(half)}" ry="${r1((bottom - top) / 2)}"/><ellipse class="sky-base" cx="${r1(s.x)}" cy="36" rx="190" ry="54"/>`;
  }).join('');
  const edges = placed.links.map(l => {
    const a = byId.get(l.source), b = byId.get(l.target);
    const lit = tone.get(a.id) === 'green' && tone.get(b.id) === 'green';
    const onPath = path.has(a.id) && path.has(b.id);
    const xy = `x1="${r1(a.x)}" y1="${r1(a.y)}" x2="${r1(b.x)}" y2="${r1(b.y)}"`;
    return `${lit || onPath ? `<line class="sky-edge-glow" ${xy}/>` : ''}<line class="sky-edge${lit ? ' lit' : ''}${onPath ? ' path' : ''}" ${xy}/>`;
  }).join('');
  const cross = !related || !selected ? '' : lens.links().filter(l => l.from === selected || l.to === selected).map(l => {
    const a = byId.get(l.from), b = byId.get(l.to);
    return a && b ? `<path class="sky-related" d="M${r1(a.x)},${r1(a.y)} Q${r1((a.x + b.x) / 2)},${r1(Math.min(a.y, b.y) - 160)} ${r1(b.x)},${r1(b.y)}"><title>${esc(l.reason)}</title></path>` : '';
  }).join('');
  const stars = placed.nodes.map(n => {
    const h = tone.get(n.id);
    const ember = lens.ember(n.id);
    const base = n.id === n.base;
    const sel = selected === n.id;
    const visibleKids = shown.get(n.id) || 0;
    const hiddenKids = n.childCount - visibleKids;
    const tint = lens.tint?.(n.id);
    const toggle = !n.childCount ? '' : hiddenKids > 0
      ? `<g class="star-more" data-toggle="${esc(n.id)}" role="button" tabindex="0" aria-label="Show ${hiddenKids} more under ${esc(n.title)}" aria-expanded="false" transform="translate(${base ? 22 : 16} ${base ? -22 : -16})"><circle r="9"/><text dy="3">+${hiddenKids}</text></g>`
      : `<g class="star-more collapse" data-toggle="${esc(n.id)}" role="button" tabindex="0" aria-label="Hide the branch under ${esc(n.title)}" aria-expanded="true" transform="translate(${base ? 22 : 16} ${base ? -22 : -16})"><circle r="9"/><text dy="3">−</text></g>`;
    const cls = `star st-${h}${base ? ' base' : ''}${sel ? ' selected' : ''}${path.has(n.id) ? ' on-path' : ''}${highlight.has(n.id) ? ' match' : ''}${tint ? ' tinted' : ''}`;
    return `<g class="${cls}" data-node="${esc(n.id)}" transform="translate(${r1(n.x)} ${r1(n.y)})"${tint ? ` style="--tint:${tint}"` : ''} tabindex="0" role="button" aria-label="${esc(lens.aria(n))}" aria-pressed="${sel}">
      <title>${esc(lens.tip(n))}</title>
      <circle class="star-hit" r="${base ? 30 : 22}"/>
      <g class="star-body">
        <circle class="star-glow" r="${base ? 46 : 30}"/>${tint ? `<circle class="star-tint" r="${base ? 20 : 13}"/>` : ''}
        <path class="star-flare" d="${FLARE}"${base ? ' transform="scale(1.4)"' : ''}/>
        <path class="star-flare2" d="${FLARE}" transform="rotate(45) scale(${base ? 0.7 : 0.5})"/>
        <circle class="star-core" r="${base ? 4.6 : 3.1}"/>
        ${ember ? '<circle class="star-ember" cx="9" cy="-9" r="2.3"/>' : ''}
        <circle class="star-ring" r="${base ? 18 : 13}"/>
      </g>
      ${base ? '' : label(n)}
      ${toggle}
    </g>`;
  }).join('');
  const names = placed.skills.map(s => {
    const st = lens.skill(s.id);
    const fill = -96 + 192 * st.completion;
    const name = trunc(s.title, 30);
    const maxk = (s.right - s.left + gap * 0.8) / ((name.length + 3) * 18); // how far the name may grow before it meets a neighbour
    return `<g class="skill${current === s.id ? ' current' : ''}" data-skill="${esc(s.id)}" transform="translate(${r1(s.x)} 0)"><g class="skill-body" data-maxk="${maxk.toFixed(2)}">
      <text class="skill-name" y="76">${esc(name.toUpperCase())}<tspan class="skill-lvl" dx="16">${st.level}</tspan></text>
      <g class="skill-bar" transform="translate(0 96)"><path class="sb-track" d="M-96,0 H96"/>${st.completion > 0 ? `<path class="sb-fill" d="M-96,0 H${r1(fill)}"/>` : ''}<path class="sb-cap" d="M-106,0 l5,-5 l5,5 l-5,5 Z M106,0 l-5,-5 l-5,5 l5,5 Z"/></g>
    </g></g>`;
  }).join('');
  return `${DEFS}<g class="viewport"><g aria-hidden="true">${pillars}${edges}${cross}</g>${stars}${names}<g class="sky-fx"></g></g>`;
}

// Nebula and starfield canvases behind the SVG, moved a little with the camera for depth.
export function createSkyBackdrop(host) {
  const el = document.createElement('div');
  el.className = 'sky-bg';
  el.hidden = true;
  el.setAttribute('aria-hidden', 'true');
  const rand = mulberry32(42);
  const twinkles = Array.from({ length: 36 }, () =>
    `<i style="left:${(rand() * 100).toFixed(2)}%;top:${(rand() * 92).toFixed(2)}%;--s:${(1.4 + rand() * 1.8).toFixed(2)}px;--t:${(3 + rand() * 5).toFixed(2)}s;--d:${(-rand() * 8).toFixed(2)}s"></i>`).join('');
  el.innerHTML = `<div class="sky-layer sky-l1"><canvas class="sky-neb fx-drift"></canvas></div><div class="sky-layer sky-l2"><canvas class="sky-stars"></canvas></div><div class="sky-twinkle">${twinkles}</div><div class="sky-vignette"></div>`;
  host.prepend(el);
  const [l1, l2] = el.querySelectorAll('.sky-layer');
  const neb = el.querySelector('.sky-neb'), stars = el.querySelector('.sky-stars');
  let nebDone = false, starsKey = '', timer = null;

  function paint() {
    if (el.hidden || !host.clientWidth) return;
    if (!nebDone) { paintNebula(neb); nebDone = true; }
    const w = Math.round(l2.clientWidth), h = Math.round(l2.clientHeight);
    const key = `${w}x${h}`;
    if (w && h && key !== starsKey) {
      starsKey = key;
      paintStars(stars, { width: w, height: h, dpr: Math.min(2, window.devicePixelRatio || 1) });
    }
  }
  const schedule = (ms = 0) => { clearTimeout(timer); timer = setTimeout(paint, ms); };
  return {
    show(on) { el.hidden = !on; if (on) schedule(); },
    resize() { if (!el.hidden) schedule(250); },
    parallax(camera) {
      const lim = 0.12;
      const x = Math.max(-lim, Math.min(lim, camera.x / 9000)), y = Math.max(-lim, Math.min(lim, camera.y / 9000));
      l1.style.transform = `translate3d(${(x * 40).toFixed(2)}%, ${(y * 40).toFixed(2)}%, 0)`;
      l2.style.transform = `translate3d(${(x * 80).toFixed(2)}%, ${(y * 80).toFixed(2)}%, 0)`;
    },
    canvases: () => (nebDone ? { neb, stars } : null),
  };
}

// HTML overlay: open-question count, notifications, perk card, the row of skills and the level bar.
export function createSkyHud(host, { onSkill, onStep, onRoot }) {
  const el = document.createElement('div');
  el.className = 'sky-hud';
  el.hidden = true;
  el.innerHTML = `
    <div class="sky-top"><span data-k="top-label">OPEN QUESTIONS</span><b data-k="open">0</b></div>
    <div class="sky-notes" aria-live="polite"></div>
    <div class="perk-card" hidden><i class="perk-orn"></i><h4 class="perk-title"></h4><div class="perk-rank"></div><p class="perk-desc"></p><div class="perk-req"></div></div>
    <nav class="sky-strip" aria-label="Skills"><button class="sky-arrow" data-step="-1" aria-label="Previous skill" title="Previous skill (←)">‹</button><div class="sky-skills"></div><button class="sky-arrow" data-step="1" aria-label="Next skill" title="Next skill (→)">›</button></nav>
    <div class="sky-level"><button class="sky-doc" data-root title="Read the document introduction"></button><div class="sky-lv"><span data-k="level-label">LEVEL</span><b data-k="level">1</b><i class="sky-lvbar"><i data-k="bar"></i></i></div><span class="sky-rev" data-k="rev"></span></div>`;
  host.append(el);
  const q = s => el.querySelector(s);
  const card = q('.perk-card'), strip = q('.sky-skills'), notes = q('.sky-notes');
  let lastStrip = '', lastCurrent = null;
  el.addEventListener('click', e => {
    const skill = e.target.closest('[data-skill]');
    if (skill) return onSkill(skill.dataset.skill);
    const step = e.target.closest('[data-step]');
    if (step) return onStep(Number(step.dataset.step));
    if (e.target.closest('[data-root]')) onRoot();
  });
  return {
    show(on) { el.hidden = !on; },
    update({ skills, current, topLabel, top, levelLabel, level, next, right, title }) {
      q('[data-k="top-label"]').textContent = topLabel;
      q('[data-k="open"]').textContent = top;
      q('[data-k="level-label"]').textContent = levelLabel;
      q('[data-k="level"]').textContent = level;
      q('[data-k="bar"]').style.width = `calc(${(next * 100).toFixed(1)}% - 2px)`;
      q('[data-k="rev"]').textContent = right;
      q('[data-root]').textContent = title;
      const html = skills.map(s => `<button data-skill="${esc(s.id)}"${s.id === current ? ' class="current" aria-current="true"' : ''}>${esc(trunc(s.title, 28))}<b>${s.level}</b></button>`).join('');
      if (html !== lastStrip) { strip.innerHTML = html; lastStrip = html; lastCurrent = null; }
      if (current !== lastCurrent) {
        lastCurrent = current;
        const btn = [...strip.children].find(b => b.dataset.skill === current);
        btn?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
      }
      el.querySelector('.sky-strip').hidden = skills.length < 2;
    },
    perk(info) {
      el.classList.toggle('has-perk', !!info);
      if (!info) { card.hidden = true; return; }
      q('.perk-title').textContent = info.title;
      q('.perk-rank').innerHTML = `${info.rank} &nbsp;·&nbsp; ${esc(info.state)}`;
      q('.perk-desc').textContent = info.desc;
      q('.perk-req').textContent = info.req;
      card.hidden = false;
    },
    note(text) {
      const n = document.createElement('div');
      n.className = 'sky-note';
      n.textContent = text;
      notes.append(n);
      while (notes.children.length > 3) notes.firstElementChild.remove();
      setTimeout(() => n.remove(), 4500);
    },
  };
}
