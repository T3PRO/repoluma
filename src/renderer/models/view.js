// Data model canvas: every model or table as a holographic card with its fields, relations as curved beams with
// crow's-foot ends (many, one, optional) that join into one trunk before a shared key, apps or schemas as glowing
// regions with their name on a tab. Pan, zoom, hover spotlight, flowing data along the relations of the focused model,
// ORBIT (one model in the middle with its neighbours around it) and PATH (the chain of relations between two models).
// Smoothness: each card is drawn once into its own picture (a sprite) at the scale it is shown at; a frame only places
// those pictures, the lines and the labels, so panning never waits for drawing. Sharper pictures for a new zoom, and
// pictures for cards just outside the window, are made in the background within a small time budget per frame.
import { atlasLayout, orbitLayout, routeEdges, groupLinks, relationPath, visibleFields, cardSize, isQuiet, endClass, CARD_W, HEAD_H, ROW_H } from './layout.js';
import { paintCard, createText, roundRect, rgba, mix } from './cards.js';

const PALETTE = ['#3fd8ff', '#a58bff', '#ffc65c', '#ff74b8', '#7fe08a', '#5c9dff', '#ff9b57', '#36e7c4', '#ff7b7b', '#c9a6ff', '#9fe870', '#ffd36e'];
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ramp = (v, a, b) => clamp((v - a) / (b - a), 0, 1); // 0 at a, 1 at b
const PAD = 8; // room around a card in its sprite (HUD brackets)
const TILE_W = 72; // below this many pixels of card width, cards are tiles
const TEXT_S = 0.58; // from this zoom, cards show their text
const LABEL_FONT = 11.5;

export function create(host, { onSelect, onHover, onOrbit, onPath, onEmpty, prefs = () => ({ fx: 'full' }), label = '' } = {}) {
  host.classList.add('mv-host');
  host.innerHTML = `<canvas class="mv-canvas" tabindex="0" aria-label="Data model diagram. Drag to pan, scroll to zoom, click a model to inspect it, double-click to orbit it."></canvas>
    <canvas class="mv-fx" aria-hidden="true"></canvas>
    ${label ? `<div class="mv-label">${label}</div>` : ''}
    <canvas class="mv-mini" width="200" height="130" aria-hidden="true"></canvas>
    <div class="mv-tip" hidden></div>`;
  const cv = host.querySelector('.mv-canvas');
  const ctx = cv.getContext('2d');
  const mini = host.querySelector('.mv-mini');
  const mctx = mini.getContext('2d');
  const tip = host.querySelector('.mv-tip');
  const fxc = host.querySelector('.mv-fx'); // moving lights, on their own canvas so the picture is not drawn again for them
  const fctx = fxc.getContext('2d');
  const lctx = new OffscreenCanvas(1, 1).getContext('2d'); // for measuring text
  const text = createText();
  // A finished picture as an ImageBitmap: drawing one is a plain copy, while drawing a canvas copies the canvas first.
  const freeze = (w, h, draw) => {
    const oc = new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
    draw(oc.getContext('2d'));
    return oc.transferToImageBitmap();
  };

  // ── State ──
  let schema = { entities: [], relations: [], groups: [] };
  let byId = new Map(), colorOf = new Map(), groupOf = new Map(), degree = new Map();
  let detail = 'all', hidden = new Set(), drift = null;
  let layout = { nodes: new Map(), regions: new Map() };
  const pos = new Map(); // id → { x, y, w, h, a } current (animated)
  let anim = null; // { from: Map, to: Map, start, ms }
  let mode = 'atlas', orbitId = null, orbitSet = null;
  let selected = null, selectedField = null, hoverId = null, hoverRow = null, hoverEdge = null, pathIds = null, pathRels = null, pathEnds = null, matchIds = null;
  let found = null, foundAt = 0; // the table chosen in the toolbar search, and when
  let cam = { x: 0, y: 0, s: 1 }, flight = null, inertia = null, lastZoom = 0;
  let intro = null;
  let routes = [], links = [];
  let mods = [], moduleOf = new Map(); // modules: groups of linked models inside an app
  let visible = true, destroyed = false, frame = null, idle = null;
  let W = 1, H = 1, dpr = 1;
  let theme = null, fonts = null;
  let dirty = true, composedCam = null;
  let focus = null, focusT = 0, focusKey = '';
  const stats = { compose: 0, sprites: 0, spriteMs: 0, frames: 0 };
  let skip = new Set(); // parts left out, to measure what each one costs

  // ── Theme ──
  function readTheme() {
    const css = getComputedStyle(document.documentElement);
    const v = n => css.getPropertyValue(n).trim();
    const light = document.documentElement.dataset.mode === 'light';
    theme = {
      light, accent: v('--accent') || '#38e6ff', accent2: v('--accent2') || '#ffb547', bg0: v('--bg0') || '#02060b', bg1: v('--bg1') || '#040b13', bg2: v('--bg2') || '#08141f',
      text: v('--text') || '#def5ff', strong: v('--strong') || '#fff', muted: v('--muted') || '#86a7b9', dim: v('--dim') || '#4c6a7b',
      red: v('--red') || '#ff5a6e', amber: v('--amber') || '#ffc04d', green: v('--green') || '#3cf0a6', violet: v('--violet') || '#c9a6ff', blue: v('--blue') || '#5c9dff', orange: v('--orange') || '#ff9b57', gold: v('--gold') || '#ffd27a',
    };
    theme.family = { number: theme.blue, text: theme.accent, date: theme.violet, bool: theme.green, json: theme.orange, uuid: theme.gold, relation: theme.accent2, file: '#ff74b8', binary: theme.muted, other: theme.muted, mixed: theme.amber };
    if (light) for (const k of Object.keys(theme.family)) theme.family[k] = mix(theme.family[k], '#000000', 0.25);
    const ui = v('--font-ui') || 'monospace', code = v('--font-code') || 'monospace', display = v('--font-display') || ui;
    fonts = { ui, code, display };
    text.clear();
    colorOf = new Map(schema.groups.map((g, i) => {
      const c = PALETTE[i % PALETTE.length];
      return [g.id, light ? mix(c, '#000000', 0.35) : c];
    }));
    dropPictures();
    dirty = true;
  }
  function dropPictures() {
    for (const sp of sprites.values()) sp.cv.close();
    sprites.clear(); spritePixels = 0;
    clearLabels();
    for (const g of glows.values()) g.close();
    glows.clear();
  }
  const font = (weight, size, fam = fonts.ui) => `${weight} ${size}px ${fam}`;
  const colorFor = e => colorOf.get(e.group) || theme.accent;
  const typeLabel = f => {
    if (schema.source === 'sql') return String(f.type || '').toLowerCase().replace('character varying', 'varchar').replace('timestamp with time zone', 'timestamptz').replace('timestamp without time zone', 'timestamp');
    if (f.rel && f.target) return `${f.rel === 'm2m' ? 'M2M' : f.rel === 'o2o' ? '1:1' : 'FK'} → ${byId.get(f.target)?.name || f.target.split('.').pop()}`;
    return String(f.type || '').replace(/Field$/, '');
  };
  const cardCtx = () => ({ theme, fonts, text, detail, drift, source: schema.source, typeLabel, color: colorFor });

  // ── Geometry ──
  const toWorld = (sx, sy) => ({ x: (sx - cam.x) / cam.s, y: (sy - cam.y) / cam.s });
  const shown = id => pos.has(id) && (pos.get(id).a ?? 1) > 0.02;
  function buildRoutes() {
    const live = schema.relations.filter(r => shown(r.from) && shown(r.to));
    routes = routeEdges(live, pos, byId, { detail });
    for (const rt of routes) rt.color = edgeColor(rt.r);
    links = mode === 'atlas' ? groupLinks(live, groupOf) : [];
  }
  const edgeColor = r => ({ fk: theme.accent, o2o: theme.green, m2m: theme.violet, inherit: theme.strong, extends: theme.muted, proxy: theme.muted, view: theme.dim, generic: theme.muted })[r.kind] || theme.accent;

  // ── Layout ──
  function computeLayout() {
    if (mode === 'orbit' && orbitId && byId.has(orbitId)) {
      const o = orbitLayout(orbitId, schema.entities.filter(e => !hidden.has(e.group) || e.id === orbitId), schema.relations, { detail });
      orbitSet = new Set(o.nodes.keys());
      return { nodes: o.nodes, regions: new Map(), rings: [o.r1, o.second.length ? o.r2 : 0] };
    }
    orbitSet = null;
    return atlasLayout(schema.entities, schema.relations, { detail, hidden });
  }
  function relayout(animate = true) {
    const next = computeLayout();
    const from = new Map([...pos].map(([id, p]) => [id, { ...p }]));
    const to = new Map();
    for (const e of schema.entities) {
      const n = next.nodes.get(e.id);
      if (n) to.set(e.id, { ...n, a: 1 });
      else if (pos.has(e.id)) to.set(e.id, { ...pos.get(e.id), a: 0 });
    }
    for (const [id, n] of to) if (!from.has(id)) from.set(id, { ...n, a: 0, y: n.y + 30 });
    layout = next;
    mods = next.modules || [];
    moduleOf = new Map(mods.flatMap(m => m.ids.map(id => [id, m])));
    if (!animate || reduced()) {
      pos.clear();
      for (const [id, n] of to) if (n.a > 0) pos.set(id, { ...n });
      anim = null;
      buildRoutes();
    } else anim = { from, to, start: performance.now(), ms: 640 };
    stepAnim(performance.now());
    dirty = true;
    paintMini();
    kick();
  }
  function stepAnim(now) {
    if (!anim) return false;
    const t = Math.min(1, (now - anim.start) / anim.ms), k = ease(t);
    for (const [id, b] of anim.to) {
      const a = anim.from.get(id) || b;
      const p = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, w: b.w, h: a.h + (b.h - a.h) * k, a: (a.a ?? 1) + ((b.a ?? 1) - (a.a ?? 1)) * k };
      if (p.a <= 0.001 && t >= 1) pos.delete(id); else pos.set(id, p);
    }
    buildRoutes();
    if (t >= 1) { anim = null; paintMini(); }
    dirty = true;
    return true;
  }
  const reduced = () => prefs().fx === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;

  function bounds(ids = null) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const list = ids ? ids.map(id => (anim?.to.get(id)) || pos.get(id)).filter(Boolean) : [...(anim ? anim.to.values() : pos.values())].filter(p => (p.a ?? 1) > 0);
    for (const p of list) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x + p.w); maxY = Math.max(maxY, p.y + p.h); }
    if (!ids) for (const r of layout.regions.values()) { minX = Math.min(minX, r.x); minY = Math.min(minY, r.y - 40); maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h); }
    return Number.isFinite(minX) ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : { x: 0, y: 0, w: 1, h: 1 };
  }
  function camFor(b, pad = 60, maxScale = 1.1) {
    const s = clamp(Math.min((W - pad * 2) / Math.max(1, b.w), (H - pad * 2) / Math.max(1, b.h)), 0.03, maxScale);
    return { s, x: W / 2 - (b.x + b.w / 2) * s, y: H / 2 - (b.y + b.h / 2) * s };
  }
  function flyTo(target, ms = 620) {
    inertia = null;
    if (reduced()) { cam = target; lastZoom = performance.now(); return kick(); }
    const from = { ...cam };
    const c0 = { x: (W / 2 - from.x) / from.s, y: (H / 2 - from.y) / from.s }, c1 = { x: (W / 2 - target.x) / target.s, y: (H / 2 - target.y) / target.s };
    flight = { start: performance.now(), ms, step: t => {
      const k = ease(t), s = from.s * Math.pow(target.s / from.s, k);
      const cx = c0.x + (c1.x - c0.x) * k, cy = c0.y + (c1.y - c0.y) * k;
      cam = { s, x: W / 2 - cx * s, y: H / 2 - cy * s };
      if (Math.abs(s - from.s) > 1e-6) lastZoom = performance.now();
    } };
    kick();
  }

  // ── Card pictures (sprites) ──
  // One picture per card, made at the scale it is shown at (device pixels per world unit), for the level of detail of
  // that scale. While zooming, pictures are made at steps of √2 and stretched in between; when the zoom rests they are
  // remade at the exact scale, so a pan just copies pixels. Least recently used pictures go first when memory is full.
  const sprites = new Map(); // id → { cv, raster, level, epoch, used, px }
  let spritePixels = 0, epoch = 0, frameNo = 0;
  const budgetPixels = () => clamp(W * H * dpr * dpr * 12, 16e6, 56e6);
  const levelFor = s => (s * CARD_W < TILE_W ? 0 : s < TEXT_S ? 1 : 2);
  function wantRaster(now) {
    const exact = cam.s * dpr;
    const zooming = now - lastZoom < 200 || !!flight;
    const r = zooming ? Math.pow(2, Math.ceil(Math.log2(exact) * 2) / 2) : Math.round(exact * 512) / 512;
    return clamp(r, 0.04, 2.6 * dpr);
  }
  // `want` is the scale asked for: a very large card is made smaller than asked and must not be asked for again.
  const good = (sp, r, level) => sp && sp.epoch === epoch && sp.level === level && Math.abs(Math.log2(sp.want / r)) < 0.003;
  function makeSprite(e, r, level) {
    const t0 = performance.now();
    const sz = cardSize(e, detail);
    let raster = r;
    const area = (sz.w + PAD * 2) * (sz.h + PAD * 2) * raster * raster;
    if (area > 9e6) raster *= Math.sqrt(9e6 / area);
    const c = freeze(Math.ceil((sz.w + PAD * 2) * raster), Math.ceil((sz.h + PAD * 2) * raster), g => {
      g.setTransform(raster, 0, 0, raster, PAD * raster, PAD * raster);
      paintCard(g, e, sz.w, sz.h, raster / dpr, level, cardCtx());
    });
    const old = sprites.get(e.id);
    if (old) { spritePixels -= old.px; old.cv.close(); }
    const sp = { cv: c, raster, want: r, level, epoch, used: frameNo, px: c.width * c.height, h: sz.h };
    sprites.set(e.id, sp);
    spritePixels += sp.px;
    stats.sprites++;
    stats.spriteMs += performance.now() - t0;
    return sp;
  }
  function evict(keep) {
    if (spritePixels <= budgetPixels()) return;
    const list = [...sprites].filter(([id]) => !keep.has(id)).sort((a, b) => a[1].used - b[1].used);
    for (const [id, sp] of list) {
      if (spritePixels <= budgetPixels() * 0.8) break;
      sprites.delete(id);
      spritePixels -= sp.px;
      sp.cv.close();
    }
  }

  // Screen-size labels (names on small cards, app tabs), drawn once each and copied.
  const labels = new Map();
  const clearLabels = () => { for (const lb of labels.values()) lb.cv.close(); labels.clear(); };
  function labelSprite(textValue, kind, color) {
    const k = `${kind}|${color}|${dpr}|${textValue}`;
    let lb = labels.get(k);
    if (lb) return lb;
    const size = kind === 'tab' ? 11 : kind === 'module' ? 10.5 : kind === 'plain-small' ? LABEL_FONT - 1.5 : LABEL_FONT;
    const f = font(kind === 'tab' || kind === 'module' ? 700 : 650, size, kind === 'tab' ? fonts.display : fonts.ui);
    const tw = text.width(lctx, f, textValue);
    const plain = kind.startsWith('plain');
    const padX = plain ? 0 : 7, h = kind === 'tab' ? 22 : plain ? 16 : kind === 'module' ? 18 : 19;
    const c = freeze(Math.ceil((tw + padX * 2 + 2) * dpr), Math.ceil(h * dpr), g => {
      g.scale(dpr, dpr);
      if (!plain) {
        roundRect(g, 0.5, 0.5, tw + padX * 2 + 1, h - 1, kind === 'tab' || kind === 'module' ? 3 : 9);
        g.fillStyle = theme.light ? 'rgba(255,255,255,0.96)' : rgba(theme.bg1, kind === 'module' ? 0.96 : 0.9);
        g.fill();
        g.lineWidth = 1;
        g.strokeStyle = rgba(color, kind === 'tab' ? 0.85 : kind === 'module' ? 0.5 : 0.6);
        g.stroke();
      }
      g.font = f;
      g.textBaseline = 'middle';
      g.fillStyle = kind === 'tab' || kind === 'module' ? (theme.light ? mix(color, '#000000', 0.25) : color) : theme.strong;
      g.fillText(textValue, padX + 1, h / 2 + 0.5);
    });
    lb = { cv: c, w: c.width / dpr, h };
    if (labels.size > 3000) clearLabels();
    labels.set(k, lb);
    return lb;
  }
  // A soft light for the data that flows along focused relations, one picture per colour.
  const glows = new Map();
  function glow(color) {
    let g = glows.get(color);
    if (g) return g;
    g = freeze(48, 48, c => {
      const grad = c.createRadialGradient(24, 24, 0, 24, 24, 24);
      grad.addColorStop(0, theme.light ? rgba(color, 0.95) : 'rgba(255,255,255,0.95)');
      grad.addColorStop(0.3, rgba(color, 0.75));
      grad.addColorStop(1, rgba(color, 0));
      c.fillStyle = grad;
      c.fillRect(0, 0, 48, 48);
    });
    glows.set(color, g);
    return g;
  }

  // ── Drawing ──
  const world = c => c.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
  const screen = c => c.setTransform(dpr, 0, 0, dpr, 0, 0);
  function drawGrid(c) {
    const s = cam.s;
    const step = s < 0.25 ? 200 : 40;
    const major = 200;
    const tl = toWorld(0, 0), br = toWorld(W, H);
    c.lineWidth = 1 / s;
    if (step * s > 7) {
      c.beginPath();
      for (let x = Math.floor(tl.x / step) * step; x < br.x; x += step) if (x % major) { c.moveTo(x, tl.y); c.lineTo(x, br.y); }
      for (let y = Math.floor(tl.y / step) * step; y < br.y; y += step) if (y % major) { c.moveTo(tl.x, y); c.lineTo(br.x, y); }
      c.strokeStyle = theme.light ? rgba(theme.accent, 0.07) : rgba(theme.accent, 0.05);
      c.stroke();
    }
    if (major * s > 6) {
      c.beginPath();
      for (let x = Math.floor(tl.x / major) * major; x < br.x; x += major) { c.moveTo(x, tl.y); c.lineTo(x, br.y); }
      for (let y = Math.floor(tl.y / major) * major; y < br.y; y += major) { c.moveTo(tl.x, y); c.lineTo(br.x, y); }
      c.strokeStyle = theme.light ? rgba(theme.accent, 0.13) : rgba(theme.accent, 0.1);
      c.stroke();
    }
  }
  // Orbit rings behind the cards: the inner ring holds direct relations, the outer ring their relations.
  function drawOrbits(c) {
    const center = pos.get(orbitId);
    if (!center || !layout.rings) return;
    const cx = center.x + center.w / 2, cy = center.y + center.h / 2;
    layout.rings.forEach((R, i) => {
      if (!R) return;
      c.beginPath();
      c.ellipse(cx, cy, R * 1.25, R * 0.85, 0, 0, Math.PI * 2);
      c.setLineDash(i ? [4 / cam.s, 10 / cam.s] : []);
      c.lineWidth = (i ? 1 : 1.5) / cam.s;
      c.strokeStyle = rgba(theme.accent, i ? 0.18 : 0.3);
      c.stroke();
    });
    c.setLineDash([]);
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, Math.max(center.w, center.h) * 1.4);
    g.addColorStop(0, rgba(theme.accent, theme.light ? 0.12 : 0.16));
    g.addColorStop(1, rgba(theme.accent, 0));
    c.fillStyle = g;
    c.fillRect(cx - center.w * 1.6, cy - center.h * 1.6, center.w * 3.2, center.h * 3.2);
  }
  function inView(b, margin = 0) {
    const tl = toWorld(-margin, -margin), br = toWorld(W + margin, H + margin);
    return b.x1 > tl.x && b.x0 < br.x && b.y1 > tl.y && b.y0 < br.y;
  }
  function drawRegions(c, alpha) {
    if (mode === 'orbit') return drawOrbits(c);
    if (mode !== 'atlas') return;
    const s = cam.s;
    for (const [g, r] of layout.regions) {
      if (!inView({ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h }, 40)) continue;
      const col = colorOf.get(g) || theme.accent;
      c.globalAlpha = alpha;
      roundRect(c, r.x, r.y, r.w, r.h, 18);
      c.fillStyle = rgba(col, theme.light ? 0.05 : 0.035);
      c.fill();
      c.setLineDash([10 / Math.max(s, 0.2), 8 / Math.max(s, 0.2)]);
      c.lineWidth = 1.2 / s;
      c.strokeStyle = rgba(col, theme.light ? 0.5 : 0.35);
      c.stroke();
      c.setLineDash([]);
      // Corner marks like the HUD frames.
      c.lineWidth = 2 / s;
      c.strokeStyle = rgba(col, 0.85);
      const m = 26;
      c.beginPath(); c.moveTo(r.x, r.y + m); c.lineTo(r.x, r.y); c.lineTo(r.x + m, r.y); c.moveTo(r.x + r.w - m, r.y + r.h); c.lineTo(r.x + r.w, r.y + r.h); c.lineTo(r.x + r.w, r.y + r.h - m); c.stroke();
    }
    c.globalAlpha = 1;
  }
  // Modules: a quiet frame around each group of linked models, measured from where its cards are now.
  const MOD_PAD = 26;
  function measureModules() {
    for (const m of mods) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const id of m.ids) { const p = pos.get(id); if (!p) continue; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + p.w); y1 = Math.max(y1, p.y + p.h); }
      m.box = Number.isFinite(x0) ? { x: x0 - MOD_PAD, y: y0 - MOD_PAD, w: x1 - x0 + MOD_PAD * 2, h: y1 - y0 + MOD_PAD * 2 } : null;
    }
  }
  function drawModules(c, alpha) {
    if (mode !== 'atlas' || alpha <= 0.01) return;
    for (const m of mods) {
      const b = m.box;
      if (!b || !inView({ x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h }, 20)) continue;
      const col = colorOf.get(m.group) || theme.accent;
      c.globalAlpha = alpha;
      roundRect(c, b.x, b.y, b.w, b.h, 16);
      c.fillStyle = rgba(col, theme.light ? 0.04 : 0.03);
      c.fill();
      c.lineWidth = 1 / cam.s;
      c.strokeStyle = rgba(col, m.loose ? 0.14 : theme.light ? 0.34 : 0.26);
      if (m.loose) c.setLineDash([4 / cam.s, 6 / cam.s]);
      c.stroke();
      c.setLineDash([]);
    }
    c.globalAlpha = 1;
  }
  // Overview beams: one per pair of apps, with an arrow toward the app pointed at, as thick as the number of relations
  // it stands for. Returns where its count goes.
  function beam(c, A, B, col, count, alpha) {
    const ca = { x: A.x + A.w / 2, y: A.y + A.h / 2 }, cb = { x: B.x + B.w / 2, y: B.y + B.h / 2 };
    const exit = (R, from, to) => { // where the line from `from` toward `to` leaves rectangle R
      const dx = to.x - from.x, dy = to.y - from.y;
      const t = Math.min(dx ? (dx > 0 ? R.x + R.w - from.x : R.x - from.x) / dx : Infinity, dy ? (dy > 0 ? R.y + R.h - from.y : R.y - from.y) / dy : Infinity);
      return { x: from.x + dx * t, y: from.y + dy * t };
    };
    const p0 = exit(A, ca, cb), p3 = exit(B, cb, ca);
    const nx = -(p3.y - p0.y), ny = p3.x - p0.x, nl = Math.hypot(nx, ny) || 1;
    const bend = Math.min(160, nl * 0.12);
    const mid = { x: (p0.x + p3.x) / 2 + (nx / nl) * bend, y: (p0.y + p3.y) / 2 + (ny / nl) * bend };
    const width = clamp(2.5 + count * 0.9, 3, 14);
    c.globalAlpha = alpha * 0.8;
    c.beginPath(); c.moveTo(p0.x, p0.y); c.quadraticCurveTo(mid.x, mid.y, p3.x, p3.y);
    c.strokeStyle = rgba(col, 0.55); c.lineWidth = width / cam.s; c.stroke();
    const ax = p3.x - mid.x, ay = p3.y - mid.y, al = Math.hypot(ax, ay) || 1, ux = ax / al, uy = ay / al, hw = (width + 6) / cam.s;
    c.beginPath(); c.moveTo(p3.x, p3.y); c.lineTo(p3.x - ux * hw * 1.6 - uy * hw, p3.y - uy * hw * 1.6 + ux * hw); c.lineTo(p3.x - ux * hw * 1.6 + uy * hw, p3.y - uy * hw * 1.6 - ux * hw); c.closePath();
    c.fillStyle = rgba(col, 0.85); c.fill();
    c.globalAlpha = 1;
    return { x: (p0.x + 2 * mid.x + p3.x) / 4, y: (p0.y + 2 * mid.y + p3.y) / 4 };
  }
  function drawBeams(c, alpha) {
    if (mode !== 'atlas') return;
    for (const l of links) {
      l.mid = null;
      const A = layout.regions.get(l.from), B = layout.regions.get(l.to);
      if (alpha > 0.01 && A && B) l.mid = beam(c, A, B, colorOf.get(l.from) || theme.accent, l.count, alpha);
    }
  }

  // Labels at screen size, placed in order of importance and never on top of each other: app tabs (above each app;
  // a tall app keeps its tab in view), module titles (on the top edge of their frame), link counts, card names.
  function drawLabels(c, { vis, level, fset, fade, appAlpha, linkAlpha, names = true }) {
    const placed = [];
    const put = (lb, x, y, a, force = false) => {
      const box = { x0: x - 2, y0: y - 1, x1: x + lb.w + 2, y1: y + lb.h + 1 };
      if (!force && placed.some(o => box.x0 < o.x1 && o.x0 < box.x1 && box.y0 < o.y1 && o.y0 < box.y1)) return false;
      placed.push(box);
      c.globalAlpha = a;
      c.drawImage(lb.cv, Math.round(x * dpr) / dpr, Math.round(y * dpr) / dpr, lb.w, lb.h);
      return true;
    };
    if (mode === 'atlas') {
      for (const [g, r] of layout.regions) {
        const x = cam.x + r.x * cam.s, y0 = cam.y + r.y * cam.s, y1 = cam.y + (r.y + r.h) * cam.s, w = r.w * cam.s;
        if (x > W || x + w < 0 || y1 < 0 || y0 > H) continue;
        const info = schema.groups.find(z => z.id === g);
        const count = schema.entities.filter(e => e.group === g && pos.has(e.id)).length;
        const unit = schema.source === 'sql' ? (count === 1 ? 'TABLE' : 'TABLES') : count === 1 ? 'MODEL' : 'MODELS';
        const name = `◆ ${String(info?.label || g).toUpperCase()}`;
        const full = `${name}  ·  ${count} ${unit}${info?.external ? '  ·  OUTSIDE THE PROJECT' : ''}`;
        const tf = font(700, 11, fonts.display);
        const room = Math.max(46, w - 16);
        // A narrow app drops its count before its name is cut.
        const lb = labelSprite(text.width(lctx, tf, full) <= room ? full : text.fit(lctx, tf, name, room), 'tab', colorOf.get(g) || theme.accent);
        put(lb, Math.max(x, 6), clamp(y0 - lb.h - 7, 6, Math.max(6, y1 - lb.h - 6)), appAlpha, true);
      }
      if (level < 2) {
        for (const m of mods) {
          const b = m.box;
          if (!b) continue;
          const x = cam.x + b.x * cam.s, y = cam.y + b.y * cam.s, w = b.w * cam.s;
          if (x > W || x + w < 0 || y > H || y + b.h * cam.s < 0) continue;
          const n = m.ids.filter(id => pos.has(id)).length;
          const title = m.loose ? `NOT LINKED · ${n}` : `${byId.get(m.hub)?.name || ''} · ${n} ${schema.source === 'sql' ? 'TABLES' : 'MODELS'}`;
          const lb = labelSprite(title, 'module', colorOf.get(m.group) || theme.accent);
          put(lb, x + 14, y - lb.h / 2, (fset && !m.ids.some(id => fset.ids.has(id)) ? fade : 1) * appAlpha);
        }
      }
      if (linkAlpha > 0.01) for (const l of links) {
        if (!l.mid) continue;
        const lb = labelSprite(`${l.count} RELATION${l.count > 1 ? 'S' : ''}`, 'pill', colorOf.get(l.from) || theme.accent);
        put(lb, cam.x + l.mid.x * cam.s - lb.w / 2, cam.y + l.mid.y * cam.s - lb.h / 2, linkAlpha);
      }
    }
    if (!names || level === 2) { c.globalAlpha = 1; return; }
    if (level === 1) {
      // Inside the head of each compact card: room is the card's own.
      for (const e of vis) {
        const p = pos.get(e.id);
        const io = introOf(e.id);
        const a = (p.a ?? 1) * io.a * (fset && !fset.ids.has(e.id) ? fade : 1);
        const room = p.w * cam.s - 18;
        if (a <= 0.05 || room < 24) continue;
        // Long names first get a smaller type, and only then an ellipsis.
        const small = text.width(lctx, font(650, LABEL_FONT), e.name) > room && text.width(lctx, font(650, LABEL_FONT - 1.5), e.name) <= room;
        const lb = small ? labelSprite(e.name, 'plain-small', colorFor(e)) : labelSprite(text.fit(lctx, font(650, LABEL_FONT), e.name, room), 'plain', colorFor(e));
        const hy = Math.min(HEAD_H * cam.s, p.h * cam.s);
        put(lb, cam.x + p.x * cam.s + 10, cam.y + p.y * cam.s + hy / 2 - lb.h / 2, a, true);
      }
    } else {
      // Tiles: centred on their head, the table found by the search first, then the most connected, where there is room.
      for (const e of [...vis].sort((a, b) => (b.id === found) - (a.id === found) || (degree.get(b.id) || 0) - (degree.get(a.id) || 0))) {
        const p = pos.get(e.id);
        const io = introOf(e.id);
        const a = (p.a ?? 1) * io.a * (fset && !fset.ids.has(e.id) ? fade : 1);
        if (a <= 0.05) continue;
        const lb = labelSprite(e.name, 'pill', e.id === found ? theme.gold : colorFor(e));
        const x = cam.x + p.x * cam.s, y = cam.y + p.y * cam.s, w = p.w * cam.s;
        put(lb, x + w / 2 - lb.w / 2, y + Math.min(HEAD_H * 1.3 * cam.s, p.h * cam.s) / 2 - lb.h / 2, a, e.id === found);
      }
    }
    c.globalAlpha = 1;
  }

  // Line ends: crow's foot (many), bar (one), circle (optional), triangle (inherits), arrow (reads).
  function drawEnd(c, p, dir, style, color, s) {
    const nx = -dir.y, ny = dir.x;
    const at = d => ({ x: p.x - dir.x * d, y: p.y - dir.y * d });
    c.strokeStyle = color;
    c.lineWidth = 1.6 / s;
    c.beginPath();
    const bar = d => { const q = at(d); c.moveTo(q.x + nx * 7, q.y + ny * 7); c.lineTo(q.x - nx * 7, q.y - ny * 7); };
    const crow = () => { const q = at(14); c.moveTo(q.x, q.y); c.lineTo(p.x + nx * 8, p.y + ny * 8); c.moveTo(q.x, q.y); c.lineTo(p.x, p.y); c.moveTo(q.x, q.y); c.lineTo(p.x - nx * 8, p.y - ny * 8); };
    if (style.includes('many')) crow();
    if (style.includes('one')) bar(style.includes('many') ? 18 : 6);
    if (style.includes('one2')) bar(12);
    c.stroke();
    if (style.includes('zero')) {
      const q = at(style.includes('many') ? 24 : 18);
      c.beginPath(); c.arc(q.x, q.y, 4.2, 0, Math.PI * 2);
      c.fillStyle = theme.bg1; c.fill(); c.stroke();
    }
    if (style.includes('triangle')) {
      const q = at(14);
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(q.x + nx * 8, q.y + ny * 8); c.lineTo(q.x - nx * 8, q.y - ny * 8); c.closePath();
      c.fillStyle = theme.bg1; c.fill(); c.stroke();
    }
    if (style.includes('arrow')) {
      const q = at(10);
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(q.x + nx * 5, q.y + ny * 5); c.lineTo(q.x - nx * 5, q.y - ny * 5); c.closePath();
      c.fillStyle = color; c.fill();
    }
  }
  const ends = r => {
    switch (r.kind) {
      case 'fk': return [['many', 'zero'], r.nullable ? ['one', 'zero'] : ['one', 'one2']];
      case 'o2o': return [['one', 'zero'], r.nullable ? ['one', 'zero'] : ['one', 'one2']];
      case 'm2m': return [['many', 'zero'], ['many', 'zero']];
      case 'inherit': case 'extends': return [[], ['triangle']];
      default: return [[], ['arrow']];
    }
  };
  const trunkEnd = r => ({ many: ['many'], tri: ['triangle'], one: ['one'], arrow: ['arrow'] })[endClass(r)];
  const dash = r => (r.kind === 'extends' || r.kind === 'proxy' ? [7, 5] : r.kind === 'view' ? [2, 4] : r.nullable && r.kind === 'fk' ? [9, 4] : null);

  // Lines, grouped by look so each group is one path.
  function drawRoutes(c, list, { alpha, width = 1.4, glowing = false, marks = true }) {
    if (!list.length || alpha <= 0.01) return;
    const s = cam.s;
    const groups = new Map();
    for (const rt of list) {
      const d = dash(rt.r);
      const k = `${rt.color}|${d ? d.join(',') : ''}|${rt.r.kind === 'inherit' ? 2.2 : width}`;
      (groups.get(k) || groups.set(k, { color: rt.color, dash: d, w: rt.r.kind === 'inherit' ? 2.2 : width, list: [] }).get(k)).list.push(rt);
    }
    const trunks = new Map();
    c.globalAlpha = alpha;
    for (const g of groups.values()) {
      const path = () => {
        c.beginPath();
        for (const rt of g.list) {
          const [p0, p1, p2, p3] = rt.curve;
          c.moveTo(p0.x, p0.y); c.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
          if (rt.join && !trunks.has(rt.join)) trunks.set(rt.join, rt);
        }
      };
      if (glowing && !theme.light) { path(); c.setLineDash([]); c.strokeStyle = rgba(g.color, 0.18); c.lineWidth = 7 / s; c.stroke(); }
      path();
      c.setLineDash(g.dash ? g.dash.map(v => v / s) : []);
      c.strokeStyle = g.color;
      c.lineWidth = g.w / s;
      c.stroke();
      if (g.list[0].r.kind === 'm2m') { // a second, thinner rail
        c.setLineDash([]);
        c.save(); c.translate(0, 3.2); path(); c.lineWidth = 0.8 / s; c.strokeStyle = rgba(g.color, 0.6); c.stroke(); c.restore();
      }
    }
    c.setLineDash([]);
    // Trunks: one line from the join into the card, with a dot where the lines meet.
    for (const [j, rt] of trunks) {
      c.beginPath(); c.moveTo(j.x, j.y); c.lineTo(rt.end.x, rt.end.y);
      c.strokeStyle = rt.color; c.lineWidth = (width + 0.6) / s; c.stroke();
      if (s > 0.2) { c.beginPath(); c.arc(j.x, j.y, 2.6 / Math.max(s, 0.5), 0, Math.PI * 2); c.fillStyle = rt.color; c.fill(); }
    }
    if (marks && s > 0.3) {
      for (const rt of list) {
        const [a, b] = ends(rt.r);
        const [p0, p1, p2, p3] = rt.curve;
        const d0 = norm(p1.x - p0.x, p1.y - p0.y), d1 = norm(p3.x - p2.x, p3.y - p2.y);
        if (a.length) drawEnd(c, p0, { x: -d0.x, y: -d0.y }, a, rt.color, s);
        if (!rt.join) drawEnd(c, p3, d1, b, rt.color, s);
      }
      for (const rt of trunks.values()) drawEnd(c, rt.end, { x: -rt.end.side, y: 0 }, trunkEnd(rt.r), rt.color, s);
    }
    c.globalAlpha = 1;
  }
  const norm = (x, y) => { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; };

  // A card's picture, placed for the camera; while its height animates, the picture is cut to the height shown.
  function placeSprite(c, sp, p, alpha, k = 1) {
    const scale = (cam.s * dpr) / sp.raster;
    let dx = (cam.x + (p.x - PAD) * cam.s) * dpr, dy = (cam.y + (p.y - PAD) * cam.s) * dpr;
    let sh = sp.cv.height;
    if (p.h + 1 < sp.h) sh = Math.min(sh, Math.ceil((p.h + PAD * 2) * sp.raster));
    let dw = sp.cv.width * scale, dh = sh * scale;
    if (k !== 1) { dx += (dw * (1 - k)) / 2; dy += (dh * (1 - k)) / 2; dw *= k; dh *= k; }
    c.globalAlpha = alpha;
    if (Math.abs(scale - 1) < 0.002 && k === 1) c.drawImage(sp.cv, 0, 0, sp.cv.width, sh, Math.round(dx), Math.round(dy), sp.cv.width, sh);
    else c.drawImage(sp.cv, 0, 0, sp.cv.width, sh, dx, dy, dw, dh);
  }
  // Until its picture is ready, a card is drawn as its frame and header.
  function placeholder(c, e, p, alpha) {
    const col = colorFor(e);
    c.globalAlpha = alpha;
    roundRect(c, p.x, p.y, p.w, p.h, 7);
    c.fillStyle = theme.light ? '#ffffff' : theme.bg2;
    c.fill();
    c.lineWidth = 1 / cam.s; c.strokeStyle = rgba(col, 0.5); c.stroke();
    c.fillStyle = rgba(col, theme.light ? 0.2 : 0.26);
    c.fillRect(p.x, p.y, p.w, Math.min(HEAD_H, p.h));
  }
  // Far away: a tile in the app's colour with a brighter head.
  function tile(c, e, p, alpha) {
    const col = colorFor(e);
    c.globalAlpha = alpha;
    roundRect(c, p.x, p.y, p.w, p.h, 10);
    c.fillStyle = rgba(col, theme.light ? 0.18 : 0.2);
    c.fill();
    c.fillStyle = rgba(col, theme.light ? 0.55 : 0.62);
    c.fillRect(p.x, p.y, p.w, Math.min(HEAD_H * 1.3, p.h));
  }
  // The table found by the search: a gold frame with a soft glow and HUD corners, a few pixels out at any zoom.
  const foundGap = () => Math.max(10, 7 / cam.s);
  function drawFound(c, p) {
    const s = cam.s, o = foundGap();
    const x = p.x - o, y = p.y - o, w = p.w + o * 2, h = p.h + o * 2;
    c.globalAlpha = clamp(p.a ?? 1, 0, 1);
    roundRect(c, x, y, w, h, Math.max(10, 6 / s));
    c.lineWidth = 9 / s; c.strokeStyle = rgba(theme.gold, theme.light ? 0.22 : 0.16); c.stroke();
    c.lineWidth = 2.5 / s; c.strokeStyle = theme.gold; c.stroke();
    const g = 6 / s, m = Math.min(16 / s, w / 3, h / 3);
    c.beginPath();
    c.moveTo(x - g, y - g + m); c.lineTo(x - g, y - g); c.lineTo(x - g + m, y - g);
    c.moveTo(x + w + g - m, y - g); c.lineTo(x + w + g, y - g); c.lineTo(x + w + g, y - g + m);
    c.moveTo(x + w + g, y + h + g - m); c.lineTo(x + w + g, y + h + g); c.lineTo(x + w + g - m, y + h + g);
    c.moveTo(x - g + m, y + h + g); c.lineTo(x - g, y + h + g); c.lineTo(x - g, y + h + g - m);
    c.lineWidth = 3 / s; c.stroke();
    c.globalAlpha = 1;
  }

  function introOf(id) {
    if (!intro) return { a: 1, k: 1 };
    const p = pos.get(id);
    const b = intro.bounds;
    const d = Math.hypot(p.x + p.w / 2 - (b.x + b.w / 2), p.y + p.h / 2 - (b.y + b.h / 2)) / (Math.hypot(b.w, b.h) / 2 || 1);
    const t = clamp((intro.t * 1.7 - d * 0.7) / 0.55, 0, 1);
    return { a: ease(t), k: 0.9 + 0.1 * ease(t) };
  }
  function focusOf() {
    if (pathIds) return { ids: pathIds, rels: pathRels, center: pathEnds?.[1] || null };
    const id = hoverId || (found && pos.has(found) ? found : null) || selected;
    if (!id || !pos.has(id)) return null;
    const ids = new Set([id]);
    const rels = new Set();
    for (const r of schema.relations) if ((r.from === id || r.to === id) && pos.has(r.from) && pos.has(r.to)) { ids.add(r.from); ids.add(r.to); rels.add(r.id); }
    return { ids, rels, center: id };
  }

  // The whole static picture for the current camera. Returns the cards that need a better picture.
  function compose(c, now, { budget = 6 } = {}) {
    const t0 = performance.now();
    frameNo++;
    const s = cam.s;
    const level = levelFor(s);
    const raster = wantRaster(now);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    world(c);
    if (!skip.has('grid')) drawGrid(c);
    const introAll = intro ? clamp((intro.t - 0.15) / 0.5, 0, 1) : 1;
    if (mode === 'atlas') measureModules();
    if (!skip.has('regions')) { drawRegions(c, introAll); drawModules(c, introAll); }
    // Overview: beams between apps stand in for their single lines.
    const linkAlpha = ramp(s, 0.26, 0.16) * introAll;
    if (!skip.has('lines')) drawBeams(c, linkAlpha);

    // Cards in view, nearest the middle first, and the pictures they need.
    const vis = [];
    const tl = toWorld(-60, -60), br = toWorld(W + 60, H + 60);
    for (const e of schema.entities) {
      const p = pos.get(e.id);
      if (!p || (p.a ?? 1) <= 0.01 || p.x + p.w < tl.x || p.x > br.x || p.y + p.h < tl.y || p.y > br.y) continue;
      vis.push(e);
    }
    const need = [];
    if (level > 0) {
      const mid = toWorld(W / 2, H / 2);
      for (const e of vis) {
        const sp = sprites.get(e.id);
        if (!good(sp, raster, level)) { const p = pos.get(e.id); need.push({ e, missing: !sp || sp.epoch !== epoch && sp.level !== level, d: Math.hypot(p.x + p.w / 2 - mid.x, p.y + p.h / 2 - mid.y) }); }
      }
      need.sort((a, b) => (b.missing - a.missing) || a.d - b.d);
      // Missing pictures first, within the time budget; the rest follow in the next frames.
      while (need.length && performance.now() - t0 < budget) { const n = need.shift(); makeSprite(n.e, raster, level); }
    }

    // Focus: everything outside it fades.
    const fset = focus;
    const fade = fset ? 1 - 0.8 * focusT : 1;
    const lineFade = fset ? 1 - 0.88 * focusT : 1;
    // Lines first, under the cards.
    const baseAlpha = (theme.light ? 0.85 : 0.78) * (intro ? clamp((intro.t - 0.5) / 0.45, 0, 1) : 1);
    const near = ramp(s, 0.15, 0.28); // single lines come in as the cards grow
    const inner = [], between = [], cross = [];
    for (const rt of routes) {
      if (!inView(rt.box)) continue;
      if (fset && fset.rels.has(rt.r.id)) continue;
      if (isQuiet(rt.r)) continue;
      const a = Math.min(pos.get(rt.r.from)?.a ?? 1, pos.get(rt.r.to)?.a ?? 1);
      if (a < 0.99) continue;
      const ma = moduleOf.get(rt.r.from), mb = moduleOf.get(rt.r.to);
      (groupOf.get(rt.r.from) !== groupOf.get(rt.r.to) ? cross : ma && mb && ma !== mb ? between : inner).push(rt);
    }
    if (!skip.has('lines')) {
      drawRoutes(c, inner, { alpha: baseAlpha * lineFade * (0.2 + 0.8 * near) });
      drawRoutes(c, between, { alpha: baseAlpha * lineFade * (0.16 + 0.84 * near) * 0.62 }); // dimmer: each module reads as one
      drawRoutes(c, cross, { alpha: baseAlpha * lineFade * (1 - 0.85 * linkAlpha) * (0.3 + 0.7 * near) });
    }

    // Cards.
    c.setTransform(1, 0, 0, 1, 0, 0);
    const drawCardAt = (e, alpha) => {
      const p = pos.get(e.id);
      const io = introOf(e.id);
      const a = (p.a ?? 1) * io.a * alpha;
      if (a <= 0.01) return;
      if (level === 0) { world(c); tile(c, e, p, a); c.setTransform(1, 0, 0, 1, 0, 0); return; }
      const sp = sprites.get(e.id);
      if (sp && (sp.epoch === epoch || sp.level === level)) { sp.used = frameNo; placeSprite(c, sp, p, a, io.k); }
      else { world(c); placeholder(c, e, p, a); c.setTransform(1, 0, 0, 1, 0, 0); }
    };
    if (!skip.has('cards')) for (const e of vis) if (!fset || !fset.ids.has(e.id)) drawCardAt(e, fade);
    // The focused model and its relations on top.
    if (fset) {
      world(c);
      const live = routes.filter(rt => fset.rels.has(rt.r.id));
      drawRoutes(c, live, { alpha: 1, width: 2.2, glowing: true });
      c.setTransform(1, 0, 0, 1, 0, 0);
      for (const id of fset.ids) { const e = byId.get(id); if (e && pos.has(id)) drawCardAt(e, 1); }
    }
    c.globalAlpha = 1;

    // Row and card highlights.
    world(c);
    if (level === 2 && selected && selectedField && pos.has(selected)) {
      const e = byId.get(selected), p = pos.get(selected);
      const i = visibleFields(e, detail).findIndex(f => f.name === selectedField);
      if (i >= 0) { c.fillStyle = rgba(theme.accent, 0.18); c.fillRect(p.x + 1, p.y + HEAD_H + i * ROW_H, p.w - 2, ROW_H); }
    }
    if (level === 2 && hoverId && hoverRow && pos.has(hoverId)) {
      const e = byId.get(hoverId), p = pos.get(hoverId);
      const i = visibleFields(e, detail).indexOf(hoverRow);
      if (i >= 0) { c.strokeStyle = rgba(theme.accent, 0.55); c.lineWidth = 1 / s; c.strokeRect(p.x + 1.5, p.y + HEAD_H + i * ROW_H + 0.5, p.w - 3, ROW_H - 1); }
    }
    for (const id of matchIds || []) {
      const p = pos.get(id);
      if (!p) continue;
      c.lineWidth = 2.5 / s; c.strokeStyle = theme.amber;
      roundRect(c, p.x - 6, p.y - 6, p.w + 12, p.h + 12, 10); c.stroke();
    }
    if (found && pos.has(found)) drawFound(c, pos.get(found));
    const focusCenter = fset?.center || selected;
    for (const id of new Set([selected, ...(pathEnds || []), focusCenter].filter(Boolean))) {
      const p = pos.get(id);
      if (!p) continue;
      c.lineWidth = 2 / s; c.strokeStyle = theme.accent;
      roundRect(c, p.x - 1, p.y - 1, p.w + 2, p.h + 2, 8); c.stroke();
    }

    // Labels at screen size: app tabs, link counts, and names of cards too small to show their own.
    screen(c);
    if (!skip.has('labels')) drawLabels(c, { vis, level, fset, fade, appAlpha: introAll, linkAlpha });
    c.globalAlpha = 1;
    composedCam = { ...cam };
    stats.compose = performance.now() - t0;
    stats.frames++;
    evict(new Set(vis.map(e => e.id)));
    return need;
  }
  // ── Lights that move (every frame while something is in focus) ──
  let particles = [], lit = false;
  function drawLights(c, now) {
    const fx = prefs().fx;
    const sel = selected && pos.get(selected);
    let moving = false;
    if (lit) { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, fxc.width, fxc.height); lit = false; }
    if (sel && fx === 'full') {
      world(c);
      const pulse = 0.5 + 0.5 * Math.sin(now / 420);
      c.lineWidth = (3 + pulse * 3) / cam.s;
      c.strokeStyle = rgba(theme.accent, 0.12 + pulse * 0.18);
      roundRect(c, sel.x - 8, sel.y - 8, sel.w + 16, sel.h + 16, 12);
      c.stroke();
      moving = true;
      lit = true;
    }
    if (fx === 'full' && !reduced() && drawPings(c, now)) moving = true;
    if (!focus || fx !== 'full' || anim || focusT < 1) { particles = []; return moving; }
    const live = routes.filter(rt => focus.rels.has(rt.r.id));
    const key = live.map(rt => rt.r.id).join('|');
    if (particles.key !== key) {
      particles = [];
      particles.key = key;
      for (const rt of live) {
        const n = clamp(Math.round(rt.len / 160), 1, 6);
        for (let k = 0; k < n; k++) particles.push({ rt, t: k / n, v: 0.18 + Math.random() * 0.06 });
      }
    }
    const dt = clamp((now - (drawLights.last || now)) / 1000, 0, 0.05); // a frame may carry an earlier time than the last one drawn
    drawLights.last = now;
    screen(c);
    for (const pt of particles) {
      pt.t = (pt.t + (pt.v * 260 / Math.max(120, pt.rt.len)) * dt) % 1;
      const pts = pt.rt.pts, fi = pt.t * (pts.length - 1), i0 = Math.floor(fi), i1 = Math.min(pts.length - 1, i0 + 1), k = fi - i0;
      const x = pts[i0].x + (pts[i1].x - pts[i0].x) * k, y = pts[i0].y + (pts[i1].y - pts[i0].y) * k;
      const r = 9 * Math.min(1, cam.s / 0.35) + 3;
      c.drawImage(glow(pt.rt.color), cam.x + x * cam.s - r, cam.y + y * cam.s - r, r * 2, r * 2);
    }
    lit = true;
    return true;
  }
  // The table found by the search pings three times as the camera reaches it. True while it pings.
  const PING_DELAY = 420, PING_MS = 760, PINGS = 3;
  function drawPings(c, now) {
    const p = found && pos.get(found);
    const t = p ? (now - foundAt - PING_DELAY) / PING_MS : PINGS;
    if (t >= PINGS) return false;
    if (t > 0) {
      const k = t % 1, s = cam.s, o = foundGap() + (6 + 44 * ease(k)) / s;
      world(c);
      c.globalAlpha = 0.85 * (1 - k) * clamp(p.a ?? 1, 0, 1);
      roundRect(c, p.x - o, p.y - o, p.w + o * 2, p.h + o * 2, Math.max(10, 6 / s) + o * 0.25);
      c.lineWidth = (3.2 - 2.2 * k) / s;
      c.strokeStyle = theme.gold;
      c.stroke();
      c.globalAlpha = 1;
      lit = true;
    }
    return true;
  }

  // ── Frame loop: runs only while something moves or pictures are still being made ──
  function kick() { if (!frame && visible && !destroyed) frame = requestAnimationFrame(tick); }
  let need = [];
  function tick(now) {
    frame = null;
    if (!visible || destroyed) return;
    let moving = false;
    if (anim) { stepAnim(now); moving = true; }
    if (intro) { intro.t = Math.min(1, (now - intro.start) / intro.ms); dirty = true; if (intro.t >= 1) intro = null; else moving = true; }
    if (flight) { const t = Math.min(1, (now - flight.start) / flight.ms); flight.step(t); if (t >= 1) flight = null; moving = true; }
    if (inertia) {
      const dt = Math.min(48, now - inertia.last);
      inertia.last = now;
      cam.x += inertia.vx * dt; cam.y += inertia.vy * dt;
      inertia.vx *= Math.pow(0.9, dt / 16); inertia.vy *= Math.pow(0.9, dt / 16);
      if (Math.hypot(inertia.vx, inertia.vy) < 0.02) inertia = null;
      moving = true;
    }
    // Focus fades in and out.
    const next = focusOf();
    const nextKey = next ? `${[...next.ids].join(',')}|${next.center}` : '';
    if (nextKey !== focusKey) { if (next) { if (!focus) focusT = 0; focus = next; } focusKey = nextKey; dirty = true; }
    if (next && focusT < 1) { focusT = Math.min(1, focusT + 0.16); dirty = true; moving = true; }
    if (!next && focus) { focusT = Math.max(0, focusT - 0.2); dirty = true; moving = true; if (focusT <= 0) focus = null; }
    if (reduced()) { focus = next; focusT = next ? 1 : 0; }

    const camChanged = !composedCam || composedCam.x !== cam.x || composedCam.y !== cam.y || composedCam.s !== cam.s;
    const better = need.length > 0; // pictures to improve for cards in view
    if (dirty || camChanged || better) {
      dirty = false;
      need = compose(ctx, now, { budget: moving || camChanged ? 5 : 14 });
      if (need.length) moving = true;
    }
    const lights = drawLights(fctx, now);
    paintViewport();
    if (moving || lights || camChanged) kick();
    else scheduleIdle();
  }

  // When nothing moves: make the pictures for cards just outside the window, and for the zoom levels next to this one.
  function scheduleIdle() {
    if (idle || destroyed || !visible) return;
    const run = deadline => {
      idle = null;
      if (destroyed || !visible || frame) return;
      const level = levelFor(cam.s);
      if (level === 0) return;
      const raster = wantRaster(performance.now());
      const tl = toWorld(-W * 0.6, -H * 0.6), br = toWorld(W * 1.6, H * 1.6);
      const mid = toWorld(W / 2, H / 2);
      const todo = [];
      for (const e of schema.entities) {
        const p = pos.get(e.id);
        if (!p || p.x + p.w < tl.x || p.x > br.x || p.y + p.h < tl.y || p.y > br.y) continue;
        if (!good(sprites.get(e.id), raster, level)) todo.push({ e, d: Math.hypot(p.x + p.w / 2 - mid.x, p.y + p.h / 2 - mid.y) });
      }
      if (!todo.length) return;
      todo.sort((a, b) => a.d - b.d);
      const keep = new Set(todo.map(t => t.e.id));
      while (todo.length && deadline.timeRemaining() > 3) makeSprite(todo.shift().e, raster, level).used = frameNo;
      evict(keep);
      if (todo.length) idle = requestIdleCallback(run, { timeout: 400 });
    };
    idle = requestIdleCallback(run, { timeout: 400 });
  }

  // ── Minimap ──
  let miniView = null;
  const miniBase = document.createElement('canvas');
  let miniReady = false;
  function paintMini() {
    const b = bounds();
    const mw = 200, mh = 130;
    const s = Math.min((mw - 12) / Math.max(1, b.w), (mh - 12) / Math.max(1, b.h));
    miniView = { s, x: (mw - b.w * s) / 2 - b.x * s, y: (mh - b.h * s) / 2 - b.y * s };
    mini.dataset.ready = '1';
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.clearRect(0, 0, mw, mh);
    mctx.fillStyle = theme.light ? 'rgba(255,255,255,0.85)' : rgba(theme.bg1, 0.85);
    mctx.fillRect(0, 0, mw, mh);
    for (const e of schema.entities) {
      const p = (anim?.to.get(e.id)) || pos.get(e.id);
      if (!p || (p.a ?? 1) <= 0) continue;
      mctx.fillStyle = colorOf.get(e.group) || theme.accent;
      mctx.globalAlpha = 0.85;
      mctx.fillRect(miniView.x + p.x * s, miniView.y + p.y * s, Math.max(1.5, p.w * s), Math.max(1.5, p.h * s));
    }
    mctx.globalAlpha = 1;
    miniBase.width = mw; miniBase.height = mh;
    miniBase.getContext('2d').drawImage(mini, 0, 0);
    miniReady = true;
    shownView = ''; // the window frame and the found table go on the new picture
  }
  let shownView = '';
  function paintViewport() {
    if (!miniView || !miniReady) return;
    const tl = toWorld(0, 0), br = toWorld(W, H);
    const key = `${tl.x.toFixed(1)},${tl.y.toFixed(1)},${br.x.toFixed(1)},${br.y.toFixed(1)}|${found || ''}`;
    if (key === shownView) return;
    shownView = key;
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.clearRect(0, 0, 200, 130);
    mctx.drawImage(miniBase, 0, 0);
    mctx.strokeStyle = theme.accent;
    mctx.lineWidth = 1.2;
    mctx.strokeRect(miniView.x + tl.x * miniView.s, miniView.y + tl.y * miniView.s, (br.x - tl.x) * miniView.s, (br.y - tl.y) * miniView.s);
    const f = found && ((anim?.to.get(found)) || pos.get(found));
    if (f) {
      mctx.beginPath();
      mctx.arc(miniView.x + (f.x + f.w / 2) * miniView.s, miniView.y + (f.y + f.h / 2) * miniView.s, 5, 0, Math.PI * 2);
      mctx.lineWidth = 2;
      mctx.strokeStyle = theme.gold;
      mctx.stroke();
    }
  }
  function miniJump(ev) {
    const r = mini.getBoundingClientRect();
    const wx = (ev.clientX - r.left - miniView.x) / miniView.s, wy = (ev.clientY - r.top - miniView.y) / miniView.s;
    cam = { ...cam, x: W / 2 - wx * cam.s, y: H / 2 - wy * cam.s };
    kick();
  }
  let miniDrag = false;
  mini.addEventListener('pointerdown', ev => { miniDrag = true; mini.setPointerCapture(ev.pointerId); miniJump(ev); });
  mini.addEventListener('pointermove', ev => { if (miniDrag) miniJump(ev); });
  mini.addEventListener('pointerup', () => { miniDrag = false; });

  // ── Hit testing ──
  function cardAt(sx, sy) {
    const w = toWorld(sx, sy);
    const list = schema.entities;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = pos.get(list[i].id);
      if (p && (p.a ?? 1) > 0.3 && w.x >= p.x - 4 && w.x <= p.x + p.w + 4 && w.y >= p.y - 4 && w.y <= p.y + p.h + 4) return { e: list[i], p, w };
    }
    return null;
  }
  function rowAt(hit) {
    const i = Math.floor((hit.w.y - hit.p.y - HEAD_H) / ROW_H);
    const list = visibleFields(hit.e, detail);
    return i >= 0 && i < list.length ? list[i] : null;
  }
  function edgeAt(sx, sy) {
    const w = toWorld(sx, sy);
    const lim = 7 / cam.s;
    let best = null, bd = lim;
    for (const rt of routes) {
      if (isQuiet(rt.r) && !(focus && focus.rels.has(rt.r.id))) continue;
      if (w.x < rt.box.x0 || w.x > rt.box.x1 || w.y < rt.box.y0 || w.y > rt.box.y1) continue;
      for (let i = 1; i < rt.pts.length; i++) {
        const a = rt.pts[i - 1], b = rt.pts[i];
        const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
        const t = clamp(((w.x - a.x) * dx + (w.y - a.y) * dy) / l2, 0, 1);
        const d = Math.hypot(w.x - (a.x + dx * t), w.y - (a.y + dy * t));
        if (d < bd) { bd = d; best = rt; }
      }
    }
    return best;
  }

  // ── Tooltip ──
  const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
  function showTip(sx, sy, html) {
    tip.innerHTML = html;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${clamp(sx + 16, 8, W - r.width - 8)}px`;
    tip.style.top = `${clamp(sy + 18, 8, H - r.height - 8)}px`;
  }
  const relText = r => {
    const a = byId.get(r.from), b = byId.get(r.to);
    const kind = { fk: 'many → one', o2o: 'one → one', m2m: 'many ↔ many', inherit: 'inherits (table per model)', extends: 'extends (abstract)', proxy: 'proxy of', view: 'view reads', generic: 'generic' }[r.kind] || r.kind;
    return `<b>${esc(a?.name)}${r.fromField ? `.${esc(r.fromField)}` : ''}</b> → <b>${esc(b?.name)}${r.toField ? `.${esc(r.toField)}` : ''}</b><br><span>${esc(kind)}${r.nullable ? ' · may be empty' : ''}${r.onDelete ? ` · ON DELETE ${esc(r.onDelete)}` : ''}${r.through ? ` · through ${esc(byId.get(r.through)?.name || r.through)}` : ''}${r.table ? ` · join table ${esc(r.table)}` : ''}${r.relatedName ? ` · reverse: ${esc(r.relatedName)}` : ''}</span>`;
  };
  const fieldTip = (e, f) => `<b>${esc(e.name)}.${esc(f.name)}</b><br><span>${esc(f.type)}${f.dbType && f.dbType !== f.type ? ` · ${esc(f.dbType)}` : ''}${f.column && f.column !== f.name ? ` · column ${esc(f.column)}` : ''}</span>
    <br><span>${[f.pk && 'primary key', f.target && `→ ${esc(byId.get(f.target)?.name || f.target)}`, f.unique && !f.pk && 'unique', f.null ? 'may be empty (NULL)' : 'required', f.default !== undefined && f.default !== null && `default ${esc(String(f.default).slice(0, 40))}`, f.inherited && `inherited from ${esc(f.inherited)}`].filter(Boolean).join(' · ')}</span>
    ${f.choices?.length ? `<br><span>choices: ${f.choices.slice(0, 6).map(ch => esc(ch[0])).join(', ')}${f.choices.length > 6 ? ' …' : ''}</span>` : ''}${f.kw?.help_text || f.comment ? `<br><em>${esc(f.kw?.help_text || f.comment)}</em>` : ''}`;

  // ── Pointer: pan with inertia, drag cards, hover, click, double-click ──
  let drag = null;
  let samples = [];
  cv.addEventListener('pointerdown', ev => {
    if (ev.button !== 0 && ev.button !== 1) return;
    cv.focus({ preventScroll: true });
    flight = null; inertia = null;
    const r = cv.getBoundingClientRect();
    const sx = ev.clientX - r.left, sy = ev.clientY - r.top;
    const hit = ev.button === 0 ? cardAt(sx, sy) : null;
    drag = { sx, sy, cam: { ...cam }, moved: false, card: hit && mode === 'atlas' ? hit : null, start: hit ? { x: hit.p.x, y: hit.p.y } : null, id: ev.pointerId };
    samples = [{ x: sx, y: sy, t: performance.now() }];
  });
  cv.addEventListener('pointermove', ev => {
    const r = cv.getBoundingClientRect();
    const sx = ev.clientX - r.left, sy = ev.clientY - r.top;
    if (drag) {
      const dx = sx - drag.sx, dy = sy - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) > 4) { drag.moved = true; cv.setPointerCapture(drag.id); tip.hidden = true; cv.classList.add('grabbing'); }
      if (!drag.moved) return;
      if (drag.card) {
        const p = pos.get(drag.card.e.id);
        p.x = drag.start.x + dx / cam.s; p.y = drag.start.y + dy / cam.s;
        buildRoutes(); dirty = true;
      } else {
        cam.x = drag.cam.x + dx; cam.y = drag.cam.y + dy;
      }
      samples.push({ x: sx, y: sy, t: performance.now() });
      if (samples.length > 5) samples.shift();
      return kick();
    }
    const hit = cardAt(sx, sy);
    let id = hit?.e.id || null;
    const row = hit ? rowAt(hit) : null;
    let ed = null;
    if (!hit) ed = edgeAt(sx, sy);
    if (orbitSet && id && !orbitSet.has(id)) id = null;
    if (id !== hoverId || row !== hoverRow || ed !== hoverEdge) {
      hoverId = id; hoverRow = row; hoverEdge = ed;
      onHover?.(id);
      dirty = true;
      kick();
    }
    if (row) showTip(sx, sy, fieldTip(hit.e, row));
    else if (ed) showTip(sx, sy, relText(ed.r));
    else if (hit && cam.s < TEXT_S) showTip(sx, sy, `<b>${esc(hit.e.name)}</b><br><span>${esc(hit.e.table || '')} · ${hit.e.fields.length} fields</span>`);
    else tip.hidden = true;
    cv.style.cursor = hit ? 'pointer' : ed ? 'help' : 'grab';
  });
  const endDrag = ev => {
    if (!drag) return;
    const d = drag;
    drag = null;
    cv.classList.remove('grabbing');
    if (d.moved && !d.card && samples.length > 1 && !reduced()) {
      const a = samples[0], b = samples[samples.length - 1], dt = Math.max(1, b.t - a.t);
      if (performance.now() - b.t < 60) inertia = { vx: (b.x - a.x) / dt, vy: (b.y - a.y) / dt, last: performance.now() };
    }
    if (d.moved && d.card) paintMini();
    if (!d.moved && ev.type === 'pointerup') {
      if (found) { found = null; dirty = true; } // a click in the diagram ends the search highlight
      const hit = cardAt(d.sx, d.sy);
      if (hit && (!orbitSet || orbitSet.has(hit.e.id))) {
        const row = rowAt(hit);
        if (ev.shiftKey && selected && selected !== hit.e.id) showPath(selected, hit.e.id);
        else { selected = hit.e.id; selectedField = row?.name || null; pathIds = null; pathRels = null; pathEnds = null; dirty = true; onSelect?.(hit.e.id, row?.name || null); }
      } else if (!hit) {
        const ed = edgeAt(d.sx, d.sy);
        if (ed) { selected = ed.r.from; selectedField = ed.r.fromField; dirty = true; onSelect?.(ed.r.from, ed.r.fromField); }
        else { selected = null; selectedField = null; pathIds = null; pathRels = null; pathEnds = null; dirty = true; onSelect?.(null); }
      }
    }
    kick();
  };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);
  cv.addEventListener('pointerleave', () => { if (!drag && (hoverId || hoverEdge)) { hoverId = null; hoverRow = null; hoverEdge = null; tip.hidden = true; onHover?.(null); dirty = true; kick(); } });
  cv.addEventListener('dblclick', ev => {
    const r = cv.getBoundingClientRect();
    const hit = cardAt(ev.clientX - r.left, ev.clientY - r.top);
    if (hit) { orbit(hit.e.id); onOrbit?.(hit.e.id); }
    else if (mode === 'orbit') { exitOrbit(); onOrbit?.(null); }
  });
  cv.addEventListener('wheel', ev => {
    ev.preventDefault();
    const r = cv.getBoundingClientRect();
    zoomAt(Math.exp(-clamp(ev.deltaY, -120, 120) * (ev.ctrlKey ? 0.012 : 0.0022)), ev.clientX - r.left, ev.clientY - r.top);
  }, { passive: false });
  cv.addEventListener('keydown', ev => {
    const step = 60;
    const k = ev.key;
    if (k === 'ArrowLeft') cam.x += step; else if (k === 'ArrowRight') cam.x -= step; else if (k === 'ArrowUp') cam.y += step; else if (k === 'ArrowDown') cam.y -= step;
    else if (k === '+' || k === '=') zoomAt(1.2, W / 2, H / 2); else if (k === '-') zoomAt(1 / 1.2, W / 2, H / 2);
    else if (k === 'Enter' && selected) { orbit(selected); onOrbit?.(selected); }
    else return;
    ev.preventDefault();
    ev.stopPropagation();
    kick();
  });

  function zoomAt(f, sx, sy) {
    flight = null; inertia = null;
    const s = clamp(cam.s * f, 0.03, 3);
    const k = s / cam.s;
    cam = { s, x: sx - (sx - cam.x) * k, y: sy - (sy - cam.y) * k };
    lastZoom = performance.now();
    kick();
  }

  // ── Size ──
  const ro = new ResizeObserver(() => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    const first = W <= 1;
    const newDpr = Math.min(2, window.devicePixelRatio || 1);
    if (newDpr !== dpr) { dpr = newDpr; dropPictures(); }
    if (!first) { cam.x += (w - W) / 2; cam.y += (h - H) / 2; }
    W = w; H = h;
    cv.width = fxc.width = Math.round(w * dpr); cv.height = fxc.height = Math.round(h * dpr);
    cv.style.width = fxc.style.width = `${w}px`; cv.style.height = fxc.style.height = `${h}px`;
    dirty = true;
    if (first && pos.size) cam = camFor(bounds());
    kick();
  });
  ro.observe(host);

  // ── Modes ──
  function orbit(id) {
    if (!byId.has(id)) return;
    mode = 'orbit'; orbitId = id; selected = id; selectedField = null; pathIds = null; pathRels = null; pathEnds = null; found = null;
    relayout(true);
    const ids = [...layout.nodes.keys()];
    flyTo(camFor(bounds(ids), 50, 0.95), 700);
    onSelect?.(id, null);
  }
  function exitOrbit() {
    if (mode !== 'orbit') return;
    const keep = orbitId;
    mode = 'atlas'; orbitId = null;
    relayout(true);
    const p = layout.nodes.get(keep);
    const s = Math.max(0.6, Math.min(1, cam.s));
    if (p) flyTo({ s, x: W / 2 - (p.x + p.w / 2) * s, y: H / 2 - (p.y + p.h / 2) * s }, 650);
  }
  function showPath(a, b) {
    found = null;
    const path = relationPath(a, b, schema.relations);
    if (!path) { pathIds = null; pathRels = null; pathEnds = null; onPath?.(a, b, null); return null; }
    pathIds = new Set([a, b, ...path.map(st => st.to)]);
    pathRels = new Set(path.map(st => st.rel.id));
    pathEnds = [a, b];
    selected = b;
    const ids = [...pathIds].filter(id => pos.has(id));
    flyTo(camFor(bounds(ids), 90, 1), 650);
    onPath?.(a, b, path);
    dirty = true;
    kick();
    return path;
  }
  // The table chosen in the toolbar search: the camera flies to it, and it stays marked (in focus, a gold frame, three
  // pings, a ring on the minimap) until another is chosen, the diagram is clicked or the search is cleared. An orbit
  // that does not hold the table is left. No id clears the mark.
  function reveal(id) {
    if (!id || !byId.has(id)) {
      if (found) { found = null; dirty = true; kick(); }
      return false;
    }
    if (mode === 'orbit' && !orbitSet?.has(id)) { mode = 'atlas'; orbitId = null; relayout(true); onOrbit?.(null); }
    found = id; foundAt = performance.now();
    pathIds = null; pathRels = null; pathEnds = null;
    if (hoverId || hoverEdge) { hoverId = null; hoverRow = null; hoverEdge = null; tip.hidden = true; onHover?.(null); }
    const p = (anim?.to.get(id)) || pos.get(id);
    if (p) {
      const s = Math.max(0.6, Math.min(1, cam.s));
      flyTo({ s, x: W / 2 - (p.x + p.w / 2) * s, y: H / 2 - (p.y + Math.min(p.h, (H / s) * 0.8) / 2) * s }, 700);
    }
    dirty = true;
    kick();
    return true;
  }

  // A picture of the whole diagram, with every field, for export.
  function snapshot(scale = 1.5) {
    const b = bounds();
    const pad = 80;
    const k = Math.min(scale, Math.sqrt(60e6 / ((b.w + pad * 2) * (b.h + pad * 2))), 16000 / (b.w + pad * 2), 16000 / (b.h + pad * 2));
    const out = document.createElement('canvas');
    out.width = Math.ceil((b.w + pad * 2) * k); out.height = Math.ceil((b.h + pad * 2) * k);
    const c = out.getContext('2d');
    c.fillStyle = theme.light ? '#ffffff' : theme.bg0;
    c.fillRect(0, 0, out.width, out.height);
    const saved = { cam, W, H, dpr };
    cam = { s: k, x: (pad - b.x) * k, y: (pad - b.y) * k }; W = out.width; H = out.height; dpr = 1;
    world(c);
    measureModules();
    drawGrid(c); drawRegions(c, 1); drawModules(c, 1);
    drawRoutes(c, routes.filter(rt => !isQuiet(rt.r)), { alpha: 0.85 });
    for (const e of schema.entities) {
      const p = pos.get(e.id);
      if (!p) continue;
      c.save(); c.translate(p.x, p.y);
      paintCard(c, e, p.w, p.h, Math.max(k, 0.6), 2, cardCtx());
      c.restore();
    }
    screen(c);
    drawLabels(c, { vis: [], level: 1, fset: null, fade: 1, appAlpha: 1, linkAlpha: 0, names: false });
    ({ cam, W, H, dpr } = saved);
    return out;
  }

  // Measures what a frame costs: `frames` pans of 6 px (and a zoom step every tenth frame), composed at once.
  let probe = null;
  function bench(frames = 60, { leaveOut = [], zoomEvery = 10 } = {}) {
    probe ||= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    skip = new Set(leaveOut);
    const saved = { ...cam };
    const times = [];
    const made = stats.sprites;
    for (let i = 0; i < frames; i++) {
      cam.x -= 6; cam.y -= 2;
      if (zoomEvery && i % zoomEvery === zoomEvery - 1) { const k = 1.08; cam = { s: cam.s * k, x: W / 2 - (W / 2 - cam.x) * k, y: H / 2 - (H / 2 - cam.y) * k }; lastZoom = performance.now(); }
      const t = performance.now();
      compose(ctx, performance.now(), { budget: 5 });
      // The canvas draws lazily: copying it into a 1-pixel canvas and reading that pixel makes it finish.
      probe.drawImage(cv, 0, 0, 1, 1);
      probe.getImageData(0, 0, 1, 1);
      times.push(performance.now() - t);
    }
    cam = saved;
    skip = new Set();
    dirty = true;
    kick();
    times.sort((a, b) => a - b);
    return { frames, median: times[Math.floor(frames / 2)], p95: times[Math.floor(frames * 0.95)], max: times[frames - 1], sprites: sprites.size, made: stats.sprites - made, megapixels: spritePixels / 1e6 };
  }
  // Hooks for the automated checks: measure, read the state, point the camera, draw a frame now (hidden windows get
  // few animation frames).
  host.__mv = {
    bench, stats: () => ({ ...stats, sprites: sprites.size, megapixels: spritePixels / 1e6, scale: cam.s, level: levelFor(cam.s), cards: pos.size, mode, modules: mods.length, found, focus: focus?.center || null }), camera: () => ({ ...cam }),
    // Where a card is on the screen now (for the checks): its box in CSS pixels, or null.
    screenBox(id) { const p = pos.get(id); return p ? { x: cam.x + p.x * cam.s, y: cam.y + p.y * cam.s, w: p.w * cam.s, h: p.h * cam.s, W, H } : null; },
    look(group, s) { const r = layout.regions.get(group); const b = r ? { x: r.x, y: r.y - 40, w: r.w, h: r.h + 40 } : bounds(); cam = s ? { s, x: W / 2 - (b.x + b.w / 2) * s, y: H / 2 - (b.y + b.h / 2) * s } : camFor(b, 30, 3); lastZoom = 0; dirty = true; },
    at(id, s) { const p = pos.get(id); if (p) { cam = { s, x: W / 2 - (p.x + p.w / 2) * s, y: H / 2 - (p.y + Math.min(p.h, 400) / 2) * s }; lastZoom = 0; dirty = true; } },
    hover(id) { hoverId = id; hoverRow = null; dirty = true; },
    center(s) { const b = bounds(); cam = { s, x: W / 2 - (b.x + b.w / 2) * s, y: H / 2 - (b.y + b.h / 2) * s }; lastZoom = 0; dirty = true; },
    snapshot,
    frame() { intro = null; anim && stepAnim(performance.now() + 1e4); for (let i = 0; i < 30; i++) { tick(performance.now()); if (!need.length) break; } },
    regions: () => [...layout.regions.keys()],
    // A real animated pan (and optional zoom) over `ms`, measured frame by frame as the user would see it.
    async glide({ ms = 2000, dx = -900, dy = -300, zoom = 1 } = {}) {
      const start = performance.now(), from = { ...cam };
      const times = [], work = [];
      let last = start;
      await new Promise(done => {
        const step = now => {
          const t = Math.min(1, (now - start) / ms);
          const k = Math.pow(zoom, t);
          cam = { s: from.s * k, x: W / 2 - (W / 2 - (from.x + dx * t)) * k, y: H / 2 - (H / 2 - (from.y + dy * t)) * k };
          if (zoom !== 1) lastZoom = performance.now();
          const w0 = performance.now();
          tick(now);
          work.push(performance.now() - w0);
          times.push(now - last); last = now;
          if (t < 1) requestAnimationFrame(step); else done();
        };
        requestAnimationFrame(step);
      });
      const pick = (v, q) => { const a = [...v].sort((x, y) => x - y); return +a[Math.min(a.length - 1, Math.floor(a.length * q))].toFixed(1); };
      return { frames: times.length, fps: +(1000 * times.length / (performance.now() - start)).toFixed(1), interval: { median: pick(times, 0.5), p95: pick(times, 0.95), max: pick(times, 1) }, work: { median: pick(work, 0.5), p95: pick(work, 0.95), max: pick(work, 1) } };
    },
  };

  return {
    setSchema(next, { detail: d = detail, hidden: hid = hidden, drift: dr = drift, fresh = true } = {}) {
      schema = next || { entities: [], relations: [], groups: [] };
      byId = new Map(schema.entities.map(e => [e.id, e]));
      groupOf = new Map(schema.entities.map(e => [e.id, e.group]));
      degree = new Map();
      for (const r of schema.relations) if (!isQuiet(r)) { degree.set(r.from, (degree.get(r.from) || 0) + 1); degree.set(r.to, (degree.get(r.to) || 0) + 1); }
      detail = d; hidden = hid; drift = dr;
      readTheme();
      epoch++;
      if (fresh) { pos.clear(); mode = 'atlas'; orbitId = null; selected = null; selectedField = null; pathIds = null; pathRels = null; pathEnds = null; focus = null; focusKey = ''; focusT = 0; }
      if (fresh || !byId.has(found)) found = null;
      relayout(!fresh);
      if (fresh) {
        cam = camFor(bounds());
        if (prefs().fx === 'full' && !reduced()) intro = { start: performance.now(), ms: 1100, t: 0, bounds: bounds() };
      }
      onEmpty?.(!schema.entities.length);
      dirty = true;
      kick();
    },
    setDetail(d) { if (d === detail) return; detail = d; epoch++; relayout(true); },
    setHidden(set) { hidden = set; relayout(true); },
    setDrift(map) { drift = map; epoch++; dirty = true; kick(); },
    select(id, { field = null, fly = true } = {}) {
      if (id && !byId.has(id)) return;
      selected = id; selectedField = field; found = null;
      dirty = true;
      if (id && fly && pos.has(id)) {
        const p = (anim?.to.get(id)) || pos.get(id);
        const s = Math.max(0.6, Math.min(1, cam.s));
        flyTo({ s, x: W / 2 - (p.x + p.w / 2) * s, y: H / 2 - (p.y + Math.min(p.h, H / s * 0.8) / 2) * s });
      }
      kick();
    },
    highlight(ids) { matchIds = ids?.length ? new Set(ids) : null; dirty = true; kick(); },
    reveal,
    found: () => found,
    orbit, exitOrbit, showPath,
    clearPath() { pathIds = null; pathRels = null; pathEnds = null; dirty = true; kick(); },
    fit() { flyTo(camFor(bounds())); },
    zoom(f) { zoomAt(f, W / 2, H / 2); },
    mode: () => mode,
    selected: () => selected,
    refresh() { readTheme(); epoch++; buildRoutes(); paintMini(); kick(); },
    show() { visible = true; dirty = true; kick(); },
    hide() { visible = false; tip.hidden = true; if (frame) cancelAnimationFrame(frame); frame = null; if (idle) cancelIdleCallback(idle); idle = null; },
    snapshot,
    destroy() { destroyed = true; ro.disconnect(); if (frame) cancelAnimationFrame(frame); if (idle) cancelIdleCallback(idle); dropPictures(); host.innerHTML = ''; host.classList.remove('mv-host'); delete host.__mv; },
  };
}
