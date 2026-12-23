// Map markup: holo cards wired by circuit traces. Pure string building; graph.js owns events and camera,
// and a lens (doclens.js or code/lens.js) says what each card shows.
import { esc } from './model.js';

const CARD = 'M-108,-36 H94 L108,-22 V36 H-94 L-108,22 Z';
const RETICLE = 'M-120,-30 V-48 H-102 M102,-48 H120 V-30 M120,30 V48 H102 M-102,48 H-120 V30';
const HEX = 'M0,-12 L10.4,-6 L10.4,6 L0,12 L-10.4,6 L-10.4,-6 Z';
const DEFS = `<defs><linearGradient id="card-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="cf1"/><stop offset=".55" class="cf0"/></linearGradient></defs>`;

// Two lines at most; long words are cut so text never leaves the card.
function wrap(title, cpl) {
  const words = title.split(/\s+/).filter(Boolean);
  const lines = [''];
  for (const word of words) {
    const i = lines.length - 1;
    if (lines[i] && lines[i].length + word.length + 1 > cpl) {
      if (i === 1) { lines[1] += ` ${word}`; continue; }
      lines.push(word);
    } else lines[i] += `${lines[i] ? ' ' : ''}${word}`;
  }
  return lines.map(l => (l.length > cpl ? `${l.slice(0, cpl - 1)}…` : l));
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// Orthogonal trace from the parent's right port to the child's left port, with rounded bends.
function trace(a, b) {
  const ax = a.x + 108, bx = b.x - 108, mx = (ax + bx) / 2;
  if (Math.abs(b.y - a.y) < 1) return `M${ax},${a.y} H${bx}`;
  const s = Math.sign(b.y - a.y), r = Math.min(10, Math.abs(b.y - a.y) / 2);
  return `M${ax},${a.y} H${mx - r} Q${mx},${a.y} ${mx},${a.y + s * r} V${b.y - s * r} Q${mx},${b.y} ${mx + r},${b.y} H${bx}`;
}

export function mapMarkup({ placed, lens, selected, path, highlight, related, shown, metrics, index }) {
  const byId = new Map(placed.nodes.map(n => [n.id, n]));
  const colors = lens.colors();
  const edges = placed.links.map(l => {
    const a = byId.get(l.source), b = byId.get(l.target);
    const d = trace(a, b);
    const active = path.has(a.id) && path.has(b.id);
    return `<path class="tree-edge${active ? ' active' : ''}" d="${d}"/>${active ? `<path class="edge-flow" d="${d}"/>` : ''}<circle class="edge-port" cx="${b.x - 108}" cy="${b.y}" r="3"/>`;
  }).join('');
  const cross = !related || !selected ? '' : lens.links().filter(l => l.from === selected || l.to === selected).map(l => {
    const a = byId.get(l.from), b = byId.get(l.to);
    return a && b ? `<path class="related-edge" d="M${a.x},${a.y} Q${(a.x + b.x) / 2 + 70},${(a.y + b.y) / 2 - 80} ${b.x},${b.y}"><title>${esc(l.reason)}</title></path>` : '';
  }).join('');
  const cards = placed.nodes.map(n => {
    const tone = lens.tone(n.id);
    const lines = wrap(n.title, metrics.cpl);
    const sel = selected === n.id;
    const childOpen = shown.has(n.id);
    const titleY = lines.length > 1 ? -13 : -4;
    const num = String((index.get(n.id) ?? 0) + 1).padStart(2, '0');
    const cls = `tree-node st-${tone}${n.kind === 'dir' ? ' is-dir' : n.kind === 'file' ? ' is-file' : ''}${sel ? ' selected' : ''}${path.has(n.id) ? ' on-path' : ''}${highlight.has(n.id) ? ' match' : ''}${lens.ember(n.id) ? ' ember' : ''}`;
    return `<g class="${cls}" data-node="${esc(n.id)}" transform="translate(${n.x} ${n.y})" style="--topic:${colors[n.id] || '#8fb4c8'};--status:${lens.led(n.id)}" tabindex="0" role="button" aria-label="${esc(lens.aria(n))}" aria-pressed="${sel}">
      <title>${esc(lens.tip(n))}</title>
      <path class="card-glow" d="${CARD}"/><path class="node-card" d="${CARD}"/>
      <path class="card-corner" d="M-108,-8 V-36 H-74"/><rect class="topic-stripe" x="-103" y="-24" width="2.5" height="48"/>
      <text class="node-index" x="86" y="-22" text-anchor="end">§${num}</text>
      <text class="node-title" x="-92" y="${titleY}">${lines.map((l, i) => `<tspan x="-92" dy="${i ? 16 : 0}">${esc(l)}</tspan>`).join('')}</text>
      <circle class="status-halo" cx="-88" cy="21" r="6"/><circle class="status-led" cx="-88" cy="21" r="2.8"/>
      <text class="node-meta" x="-78" y="24.5">${esc(clip(lens.meta(n), 34))}</text>
      <path class="reticle" d="${RETICLE}"/>
      ${n.childCount ? `<g data-toggle="${esc(n.id)}" class="branch-toggle" role="button" tabindex="0" aria-label="${childOpen ? 'Collapse' : 'Expand'} ${esc(n.title)}" aria-expanded="${childOpen}" transform="translate(108 0)"><path d="${HEX}"/><text text-anchor="middle" dy="4.5">${childOpen ? '−' : '+'}</text></g>` : ''}
    </g>`;
  }).join('');
  return `${DEFS}<g class="viewport"><g aria-hidden="true">${edges}${cross}</g>${cards}</g>`;
}
