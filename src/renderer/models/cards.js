// Drawing of one model card, at the origin, in world units. The view draws each card once into its own small picture
// (a sprite) at the scale it is shown at, so panning and zooming only place pictures. `s` is the scale the picture is
// for: it decides line widths and the level of detail.
//   level 1 (compact): frame, coloured header and one bar per field; the name is drawn on top by the view, at a fixed
//   screen size, so it stays readable.
//   level 2 (full): name, table, badges and every field with its icon and type.
import { visibleFields, HEAD_H, ROW_H } from './layout.js';

const KIND_BADGE = { abstract: 'ABSTRACT', proxy: 'PROXY', external: 'BUILT-IN', view: 'VIEW', 'materialized view': 'MAT. VIEW' };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };
export const mix = (hex, toward, t) => { const a = hexToRgb(hex), b = hexToRgb(toward); return `#${a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('')}`; };

export function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r); c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
}

// Text measuring with a cache, and shortening with an ellipsis.
export function createText() {
  const measure = new Map();
  const width = (c, f, text) => {
    const k = `${f}|${text}`;
    let w = measure.get(k);
    if (w === undefined) { c.font = f; w = c.measureText(text).width; if (measure.size > 30000) measure.clear(); measure.set(k, w); }
    return w;
  };
  const fit = (c, f, text, max) => {
    if (width(c, f, text) <= max) return text;
    let lo = 0, hi = text.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (width(c, f, `${text.slice(0, mid)}…`) <= max) lo = mid; else hi = mid - 1; }
    return `${text.slice(0, lo)}…`;
  };
  return { width, fit, clear: () => measure.clear() };
}

// A small icon in front of a field: key (primary key), link (relation), U (unique), dot (other).
function icon(c, f, x, y, s, theme, font) {
  if (f.pk) {
    c.strokeStyle = theme.gold; c.lineWidth = 1.5 / s;
    c.beginPath(); c.arc(x + 4, y, 3.4, 0, Math.PI * 2); c.moveTo(x + 7.4, y); c.lineTo(x + 13, y); c.moveTo(x + 11, y); c.lineTo(x + 11, y + 3); c.stroke();
  } else if (f.target || f.rel) {
    c.strokeStyle = f.rel === 'm2m' ? theme.violet : f.rel === 'o2o' ? theme.green : theme.accent2; c.lineWidth = 1.5 / s;
    roundRect(c, x, y - 3, 7, 6, 3); c.stroke(); roundRect(c, x + 5, y - 3, 7, 6, 3); c.stroke();
  } else if (f.unique) {
    c.fillStyle = theme.green; c.font = font(800, 9); c.fillText('U', x + 2, y + 3.5);
  } else {
    c.fillStyle = rgba(theme.muted, 0.6); c.beginPath(); c.arc(x + 5, y, 1.6, 0, Math.PI * 2); c.fill();
  }
}

// ctx: { theme, fonts, text, detail, drift, source, typeLabel, color(e) }
export function paintCard(c, e, w, h, s, level, ctx) {
  const { theme, text, detail } = ctx;
  const font = (weight, size, fam = ctx.fonts.ui) => `${weight} ${size}px ${fam}`;
  const col = ctx.color(e);
  const ext = e.kind === 'external';
  // Body and frame.
  roundRect(c, 0, 0, w, h, 7);
  c.fillStyle = theme.light ? (ext ? '#f3f5f7' : '#ffffff') : mix(theme.bg2, '#000000', ext ? 0.25 : 0);
  c.fill();
  c.lineWidth = 1 / s;
  c.strokeStyle = rgba(col, theme.light ? 0.65 : 0.55);
  if (ext || e.kind === 'abstract') c.setLineDash([6 / s, 4 / s]);
  c.stroke();
  c.setLineDash([]);
  // Header band.
  c.save();
  roundRect(c, 0, 0, w, h, 7);
  c.clip();
  const g = c.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, rgba(col, theme.light ? 0.22 : 0.3));
  g.addColorStop(1, rgba(col, 0.03));
  c.fillStyle = g;
  c.fillRect(0, 0, w, HEAD_H);
  c.fillStyle = col;
  c.fillRect(0, 0, 3.2, HEAD_H);
  c.fillStyle = rgba(col, theme.light ? 0.4 : 0.35);
  c.fillRect(0, HEAD_H - 1, w, 1);
  c.restore();
  // HUD brackets.
  c.strokeStyle = rgba(theme.accent, 0.7);
  c.lineWidth = 1.6 / s;
  c.beginPath(); c.moveTo(-4, 12); c.lineTo(-4, -4); c.lineTo(12, -4); c.moveTo(w - 12, h + 4); c.lineTo(w + 4, h + 4); c.lineTo(w + 4, h - 12); c.stroke();

  const list = visibleFields(e, detail);
  const d = ctx.drift?.get(e.id);
  const firstInherited = list.findIndex(f => f.inherited);
  if (level < 2) {
    // Compact: drift and kind as small marks, each field as a bar.
    if (d && (d.count || d.missingTable)) { c.fillStyle = d.count ? theme.red : theme.amber; c.beginPath(); c.arc(w - 14, 14, 5, 0, Math.PI * 2); c.fill(); }
    list.forEach((f, i) => {
      const ry = HEAD_H + i * ROW_H;
      if (ry > h) return;
      const st = d?.fields.get(f.name);
      if (st && st !== 'ok') { c.fillStyle = rgba(st === 'missing' ? theme.red : st === 'extra' ? theme.violet : theme.amber, 0.22); c.fillRect(1, ry, w - 2, ROW_H); }
      const tone = f.pk ? theme.gold : f.target || f.rel ? theme.accent2 : f.inherited ? theme.dim : theme.text;
      c.fillStyle = rgba(tone, f.inherited ? 0.35 : 0.55);
      roundRect(c, 14, ry + ROW_H / 2 - 3, clamp(f.name.length * 7.2, 24, w * 0.55), 6, 3);
      c.fill();
      c.fillStyle = rgba(theme.family[f.family] || theme.muted, 0.5);
      roundRect(c, w - 14 - 46, ry + ROW_H / 2 - 2.5, 46, 5, 2.5);
      c.fill();
    });
    if (firstInherited > 0) { c.fillStyle = rgba(theme.muted, 0.35); c.fillRect(10, HEAD_H + firstInherited * ROW_H, w - 20, 1 / s); }
    return;
  }

  // Full: title, table and badges.
  c.textBaseline = 'alphabetic';
  const kind = e.join ? 'JOIN' : KIND_BADGE[e.kind] || null;
  let right = w - 12;
  const badge = (label, color, fill) => {
    const f = font(700, 8.5);
    const bw = text.width(c, f, label) + 10;
    if (fill) { c.fillStyle = rgba(color, 0.18); c.fillRect(right - bw, 9, bw, 14); }
    c.strokeStyle = color; c.lineWidth = 1 / s; c.strokeRect(right - bw, 9, bw, 14);
    c.fillStyle = color; c.font = f; c.fillText(label, right - bw + 5, 19.5);
    right -= bw + 8;
  };
  if (kind) badge(kind, e.kind === 'external' ? theme.muted : theme.violet, false);
  if (d && d.count) badge(`${d.count} DRIFT`, theme.red, true);
  else if (d && d.missingTable) badge(ctx.source === 'sql' ? 'NO MODEL' : 'NO TABLE', theme.amber, false);
  const tf = font(700, 15);
  c.font = tf;
  c.fillStyle = theme.strong;
  c.fillText(text.fit(c, tf, e.name, right - 16), 14, 23);
  const sf = font(500, 10.5, ctx.fonts.code);
  c.font = sf;
  c.fillStyle = theme.muted;
  const sub = ctx.source === 'sql' ? `${e.schema ? `${e.schema}.` : ''}${e.table}${e.join ? '  ·  many-to-many' : ''}` : e.table ? `${e.app} · ${e.table}` : `${e.app} · no table`;
  c.fillText(text.fit(c, sf, sub, w - 28), 14, 39);

  // Rows.
  if (list.length) {
    const nf = font(500, 12.5), pf = font(700, 12.5), tf2 = font(500, 11, ctx.fonts.code);
    list.forEach((f, i) => {
      const ry = HEAD_H + i * ROW_H;
      if (ry > h) return;
      const st = d?.fields.get(f.name);
      if (st && st !== 'ok') {
        const tone = st === 'missing' ? theme.red : st === 'extra' ? theme.violet : theme.amber;
        c.fillStyle = rgba(tone, 0.14); c.fillRect(1, ry, w - 2, ROW_H);
        c.fillStyle = tone; c.fillRect(1, ry + 3, 2.4, ROW_H - 6);
      } else if (i % 2) { c.fillStyle = rgba(theme.accent, theme.light ? 0.035 : 0.025); c.fillRect(1, ry, w - 2, ROW_H); }
      if (i === firstInherited && i > 0) { c.fillStyle = rgba(theme.muted, 0.4); c.fillRect(10, ry, w - 20, 1 / s); }
      c.globalAlpha = f.inherited ? 0.62 : 1;
      icon(c, f, 10, ry + ROW_H / 2, s, theme, font);
      const type = ctx.typeLabel(f);
      const tw = Math.min(w * 0.52, text.width(c, tf2, type));
      c.font = tf2;
      c.fillStyle = theme.family[f.family] || theme.muted;
      c.textBaseline = 'middle';
      c.fillText(text.fit(c, tf2, type, w * 0.52), w - 12 - tw, ry + ROW_H / 2 + 0.5);
      const flags = `${f.null ? '?' : ''}${f.choices?.length ? ' ◆' : ''}`;
      const nameMax = w - 44 - tw - 12;
      c.font = f.pk ? pf : nf;
      c.fillStyle = f.pk ? (theme.light ? mix(theme.gold, '#000', 0.25) : theme.gold) : f.inherited ? theme.muted : theme.text;
      const nm = text.fit(c, f.pk ? pf : nf, f.name, nameMax - text.width(c, nf, flags));
      c.fillText(nm, 30, ry + ROW_H / 2 + 0.5);
      if (flags) { c.fillStyle = theme.dim; c.font = nf; c.fillText(flags, 30 + text.width(c, f.pk ? pf : nf, nm) + 2, ry + ROW_H / 2 + 0.5); }
      c.textBaseline = 'alphabetic';
      c.globalAlpha = 1;
    });
    const more = e.fields.length - list.length;
    if (more > 0) {
      c.font = font(600, 10.5);
      c.fillStyle = theme.dim;
      c.fillText(`+ ${more} more field${more > 1 ? 's' : ''}`, 30, HEAD_H + list.length * ROW_H + 15);
    }
  } else if (detail === 'names') {
    c.font = font(600, 10);
    c.fillStyle = theme.dim;
    c.fillText(`${e.fields.length} FIELDS`, w - 70, HEAD_H - 6);
  }
}
