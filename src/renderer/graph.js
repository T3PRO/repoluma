// Graph controller: one SVG scene (map or skill-tree sky) or a pluggable WebGL view, plus camera and input.
// A lens (doclens.js, code/lens.js) says what each node shows; the controller only knows the tree's shape.
import { visibleTree, layoutTree, layoutSky } from './layout.js';
import { mapMarkup } from './mapview.js';
import { FLARE, skyMarkup, createSkyBackdrop, createSkyHud } from './skyview.js';

const $ = id => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';
const DEPTHS = [1, 2, 3, 6];
const HINTS = {
  map: 'Drag to pan · scroll to zoom · arrow keys walk the tree · the hexagon on a card opens its branch',
  skills: 'Bright star = done · glowing = in progress · dim = open · red spark = open questions · ← → change skill',
  '3d': 'Drag to orbit · scroll to zoom · right-drag to pan',
};
const EXPORT_VARS = ['--accent', '--accent-rgb', '--accent2', '--accent2-rgb', '--bg0', '--bg1', '--bg2', '--bg-rgb', '--text', '--strong', '--muted', '--dim',
  '--red', '--amber', '--green', '--grey', '--font-ui', '--font-code', '--font-sky', '--font-sky-title'];
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// webgl: { view: () => import(module) } for WebGL views; their module exports create(el, { onSelect }).
export function createGraph(el, { onSelect, onProgress, prefs, lensFor, webgl = {}, key = 'mdgraph', hints = HINTS, depths = { map: 2, skills: 6 }, rootLabel = 'Entire document', unit = 'sections' }) {
  let nodes = [], state = null, tree = null, placed = null, lens = lensFor([], null);
  let selected = null, rootId = '#root';
  const depth = { ...depths };
  for (const v of Object.keys(webgl)) depth[v] ??= 2;
  for (const v of Object.keys(depth)) {
    const saved = Number(store.get(`${key}-depth-${v}`));
    if (DEPTHS.includes(saved)) depth[v] = saved;
  }
  let collapsed = new Set(), expanded = new Set();
  let view = 'map', related = false, camera = { x: 0, y: 0, scale: 1 };
  let three = null, loading = 0, frame = null, flight = null;
  let highlight = new Set(), hoverId = null, currentSkill = null, starK = null;
  let halos = new Map(), levels = new Map(), docLevel = null;
  let metrics = { cpl: 24 };
  let viewport = { width: el.clientWidth, height: el.clientHeight };

  const backdrop = createSkyBackdrop(el);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.classList.add('tree-svg');
  svg.setAttribute('aria-label', 'Document graph. Drag to pan, scroll to zoom, arrow keys move between sections, select a section to read it.');
  el.append(svg);
  const webglEl = document.createElement('div');
  webglEl.className = 'webgl-view';
  webglEl.hidden = true;
  el.append(webglEl);
  const hud = createSkyHud(el, { onSkill: id => flySkill(id), onStep: step => stepSkill(step), onRoot: () => onSelect('#root') });

  const reduced = () => prefs().fx === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;

  function transform() {
    svg.querySelector('.viewport')?.setAttribute('transform', `translate(${camera.x} ${camera.y}) scale(${camera.scale})`);
    $('zoom-value').textContent = `${Math.round(camera.scale * 100)}%`;
    if (view !== 'skills') return;
    backdrop.parallax(camera);
    // Zoomed far out, stars and skill names keep a readable size on screen instead of shrinking to dots.
    const k = Math.min(3, Math.max(1, 0.55 / camera.scale)).toFixed(2);
    if (k !== starK) {
      starK = k;
      const nk = Math.min(4, Math.max(1, 0.6 / camera.scale)).toFixed(2);
      const star = k === '1.00' ? null : `scale(${k})`;
      for (const b of svg.querySelectorAll('.star-body')) star ? b.setAttribute('transform', star) : b.removeAttribute('transform');
      for (const b of svg.querySelectorAll('.skill-body')) {
        const fit = Math.max(1, Math.min(Number(nk), Number(b.dataset.maxk) || 4)); // never wider than the room under its constellation
        fit > 1.001 ? b.setAttribute('transform', `scale(${fit.toFixed(2)})`) : b.removeAttribute('transform');
      }
    }
    svg.classList.toggle('far', camera.scale < 0.42);
  }

  // Camera moves keep the scene point at the view centre on a straight line while the zoom changes smoothly.
  function moveTo(target, animate = true) {
    if (flight) cancelAnimationFrame(flight);
    flight = null;
    if (!animate || reduced()) { camera = { ...target }; transform(); return settle(); }
    const W = el.clientWidth / 2, H = el.clientHeight / 2;
    const from = { ...camera };
    const c0 = { x: (W - from.x) / from.scale, y: (H - from.y) / from.scale };
    const c1 = { x: (W - target.x) / target.scale, y: (H - target.y) / target.scale };
    const start = performance.now(), ms = 560;
    const step = now => {
      const t = Math.min(1, (now - start) / ms), e = ease(t);
      const scale = from.scale * Math.pow(target.scale / from.scale, e);
      const cx = c0.x + (c1.x - c0.x) * e, cy = c0.y + (c1.y - c0.y) * e;
      camera = { scale, x: W - cx * scale, y: H - cy * scale };
      transform();
      if (t < 1) flight = requestAnimationFrame(step);
      else { flight = null; camera = { ...target }; transform(); settle(); }
    };
    flight = requestAnimationFrame(step);
  }

  // After the camera stops in the sky, the skill nearest the view centre becomes the current one.
  function settle() {
    if (view !== 'skills' || !placed?.skills?.length) return;
    const cx = (el.clientWidth / 2 - camera.x) / camera.scale;
    let best = placed.skills[0];
    for (const s of placed.skills) if (Math.abs(s.x - cx) < Math.abs(best.x - cx)) best = s;
    if (best.id !== currentSkill) {
      currentSkill = best.id;
      svg.querySelectorAll('.skill').forEach(g => g.classList.toggle('current', g.dataset.skill === currentSkill));
      updateHud();
    }
  }

  function fitTarget(readable) {
    const sky = view === 'skills';
    const pad = sky ? { l: 50, r: 50, t: 58, b: 205 } : { l: 36, r: 36, t: 36, b: 36 };
    const aw = Math.max(60, el.clientWidth - pad.l - pad.r), ah = Math.max(60, el.clientHeight - pad.t - pad.b);
    let scale = Math.min(1.1, aw / placed.width, ah / placed.height);
    if (readable) scale = Math.max(sky ? 0.5 : 0.85, scale);
    scale = Math.max(0.02, scale);
    const w = placed.width * scale, h = placed.height * scale;
    const x = !sky && w > aw ? pad.l - placed.minX * scale : pad.l + (aw - w) / 2 - placed.minX * scale;
    return { scale, x, y: pad.t + (ah - h) / 2 - placed.minY * scale };
  }

  function fit(readable = false, animate = false) {
    if (three) return three.resetCamera();
    if (!placed?.nodes.length || !el.clientWidth || !el.clientHeight) return;
    viewport = { width: el.clientWidth, height: el.clientHeight };
    // Opening the sky starts at one readable constellation; an explicit Fit shows the whole sky.
    if (view === 'skills' && readable && placed.skills.length > 1 && fitTarget(false).scale < 0.42) {
      return flySkill(placed.skills.some(s => s.id === currentSkill) ? currentSkill : placed.skills[0].id, animate);
    }
    moveTo(fitTarget(readable && view !== 'skills'), animate);
  }

  function skillTarget(s) {
    const pad = { l: 40, r: 40, t: 54, b: 215 };
    const aw = Math.max(60, el.clientWidth - pad.l - pad.r), ah = Math.max(60, el.clientHeight - pad.t - pad.b);
    const top = s.top - 64, bottom = 106;
    const w = s.right - s.left, h = bottom - top;
    const scale = Math.max(0.12, Math.min(0.9, aw / w, ah / h));
    return { scale, x: pad.l + aw / 2 - ((s.left + s.right) / 2) * scale, y: pad.t + (ah - h * scale) / 2 - top * scale };
  }

  function flySkill(id, animate = true) {
    const s = placed?.skills?.find(k => k.id === id);
    if (!s) return;
    currentSkill = id;
    svg.querySelectorAll('.skill').forEach(g => g.classList.toggle('current', g.dataset.skill === id));
    updateHud();
    moveTo(skillTarget(s), animate);
  }

  function stepSkill(step) {
    const list = placed?.skills || [];
    if (list.length < 2) return;
    const i = Math.max(0, list.findIndex(s => s.id === currentSkill));
    flySkill(list[(i + step + list.length) % list.length].id);
  }

  function zoom(factor, x = el.clientWidth / 2, y = el.clientHeight / 2) {
    if (!isSvgView(view)) return;
    if (flight) { cancelAnimationFrame(flight); flight = null; }
    const scale = Math.max(0.02, Math.min(2.5, camera.scale * factor));
    const k = scale / camera.scale;
    camera = { scale, x: x - (x - camera.x) * k, y: y - (y - camera.y) * k };
    transform();
    settle();
  }

  function updateHud() {
    if (view !== 'skills' || !placed?.skills) return;
    hud.update({ ...lens.hud(), skills: placed.skills.map(s => ({ id: s.id, title: s.title, level: lens.skill(s.id).level })), current: currentSkill });
    showPerk();
  }

  // The perk card follows the pointer or keyboard focus, like highlighting a perk; the reader covers the selection.
  function showPerk() {
    if (view !== 'skills') return;
    hud.perk(hoverId && placed?.nodes.some(n => n.id === hoverId) ? lens.perk(hoverId) : null);
  }

  function ancestorsOf(id) {
    const byId = new Map(nodes.map(n => [n.id, n]));
    const out = new Set();
    for (let n = byId.get(id); n; n = byId.get(n.parentId)) out.add(n.id);
    return out;
  }

  function render(reset = false) {
    const active = document.activeElement;
    const focusedId = active?.dataset?.toggle || active?.dataset?.node;
    const focusedToggle = !!active?.dataset?.toggle;
    lens = lensFor(nodes, state);
    tree = visibleTree(nodes, { rootId, depth: depth[view] ?? 2, collapsed, expanded });
    placed = view === 'skills' ? layoutSky(tree) : layoutTree(tree);
    const root = nodes.find(n => n.id === rootId);
    $('branch-name').textContent = rootId === '#root' ? rootLabel : root?.title || 'Branch';
    $('btn-back').hidden = rootId === '#root';
    $('graph-count').textContent = `${tree.nodes.length} / ${tree.total} ${unit}${tree.hidden ? ' · expand a node or choose a topic for more' : ''}`;
    $('graph-count').title = `${tree.hidden} ${unit} hidden by detail, collapsed branches or the 250-node render limit.`;
    if (three) {
      three.setData({ nodes: tree.nodes, all: nodes, rootId, lens, selected, highlight, fresh: reset,
        links: related ? lens.links().filter(l => l.from === selected || l.to === selected) : [] });
      if (three.drawsAll) $('graph-count').textContent = `${three.drawsAll()} ${unit} in 3D`;
      return;
    }
    if (!isSvgView(view)) return;
    const path = ancestorsOf(selected);
    const shown = new Map();
    for (const l of tree.links) shown.set(l.source, (shown.get(l.source) || 0) + 1);
    const index = new Map(nodes.map((n, i) => [n.id, i]));
    if (view === 'skills') {
      if (!placed.skills.some(s => s.id === currentSkill)) currentSkill = placed.skills[0]?.id ?? null;
      svg.innerHTML = skyMarkup({ placed, lens, selected, path, highlight, related, shown, current: currentSkill });
    } else {
      svg.innerHTML = mapMarkup({ placed, lens, selected, path, highlight, related, shown, metrics, index });
    }
    svg.classList.toggle('sky-svg', view === 'skills');
    starK = null;
    transform();
    if (focusedId) svg.querySelectorAll(focusedToggle ? '[data-toggle]' : '[data-node]').forEach(n => {
      if ((focusedToggle ? n.dataset.toggle : n.dataset.node) === focusedId) n.focus({ preventScroll: true });
    });
    updateHud();
    if (reset) fit(true);
  }

  function toggle(id) {
    const open = tree.links.some(l => l.source === id);
    if (open) { collapsed.add(id); expanded.delete(id); }
    else { collapsed.delete(id); expanded.add(id); }
    render();
  }

  // Bring a section into view: open its ancestors, isolate a topic if needed, then fly the camera to it.
  function focus(id, animate = true) {
    const n = nodes.find(x => x.id === id);
    if (!n) return;
    selected = id;
    if (view === 'skills' && id === '#root' && rootId === '#root') { render(); return; }
    const anc = [...ancestorsOf(id)].slice(1);
    if (!anc.includes(rootId) && rootId !== id) rootId = n.topicId || '#root';
    for (const p of anc) { collapsed.delete(p); expanded.add(p); }
    render();
    if (!placed.nodes.some(p => p.id === id)) { rootId = id; render(true); }
    if (three) return three.focus(id);
    const p = placed.nodes.find(q => q.id === id);
    if (!p) return;
    viewport = { width: el.clientWidth, height: el.clientHeight };
    if (view === 'skills') {
      // Like browsing perks: the camera holds the whole constellation and only re-centres for very large ones.
      const s = placed.skills.find(k => k.id === p.base);
      const frame = skillTarget(s);
      if (p.id === p.base || frame.scale >= 0.5) return flySkill(p.base, animate);
      if (p.base !== currentSkill) { currentSkill = p.base; svg.querySelectorAll('.skill').forEach(g => g.classList.toggle('current', g.dataset.skill === currentSkill)); updateHud(); }
      const scale = Math.max(0.6, camera.scale);
      return moveTo({ scale, x: el.clientWidth / 2 - p.x * scale, y: 54 + (el.clientHeight - 54 - 215) / 2 - p.y * scale }, animate);
    }
    const scale = Math.max(0.85, camera.scale);
    moveTo({ scale, x: el.clientWidth / 2 - p.x * scale, y: el.clientHeight / 2 - p.y * scale }, animate);
  }

  function focusTopic(id) {
    rootId = id;
    collapsed.clear(); expanded.clear();
    render(true);
    $('legend').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.topic === id));
  }

  // Arrow-key walk. Map: → child, ← parent, ↑ ↓ siblings. Sky: ↑ outward star, ↓ inward, ← → neighbours or skills.
  function navigate(dir, retry = true) {
    if (!isSvgView(view) || !placed?.nodes.length) return false;
    const vis = new Map(placed.nodes.map(n => [n.id, n]));
    const kids = id => tree.links.filter(l => l.source === id && vis.has(l.target)).map(l => l.target);
    const parent = id => (vis.has(vis.get(id)?.parentId) ? vis.get(id).parentId : null);
    if (!vis.has(selected)) {
      const first = view === 'skills' ? (currentSkill || placed.skills[0]?.id) : placed.nodes[0].id;
      if (first) onSelect(first);
      return !!first;
    }
    const cur = vis.get(selected);
    const siblings = id => (parent(id) ? kids(parent(id)) : view === 'skills' ? placed.skills.map(s => s.id) : [id]);
    const beside = d => { const list = siblings(selected); const i = list.indexOf(selected); return list[i + d] ?? null; };
    let next = null;
    if (view === 'skills') {
      if (dir === 'up') {
        if (!kids(selected).length && cur.childCount && retry) { toggle(selected); return navigate(dir, false); }
        next = kids(selected).sort((a, b) => Math.abs(vis.get(a).x - cur.x) - Math.abs(vis.get(b).x - cur.x))[0] ?? null;
      } else if (dir === 'down') next = parent(selected);
      else next = beside(dir === 'left' ? -1 : 1);
    } else {
      if (dir === 'right') {
        if (!kids(selected).length && cur.childCount && retry) { toggle(selected); return navigate(dir, false); }
        next = kids(selected)[0] ?? null;
      } else if (dir === 'left') next = parent(selected);
      else next = beside(dir === 'up' ? -1 : 1);
    }
    if (next) onSelect(next);
    return !!next;
  }

  // Short light effects when a section turns done; nothing on load or after an analysis run.
  function burst(id) {
    if (prefs().fx === 'off') return;
    const g = [...svg.querySelectorAll('[data-node]')].find(n => n.dataset.node === id);
    const layer = svg.querySelector('.viewport');
    if (!g || !layer) return;
    const fx = document.createElementNS(SVG_NS, 'g');
    fx.setAttribute('class', 'burst');
    fx.setAttribute('transform', g.getAttribute('transform'));
    fx.innerHTML = view === 'skills'
      ? `<circle class="burst-ring" r="12"/><circle class="burst-ring b2" r="12"/><path class="burst-flare" d="${FLARE}"/>`
      : '<rect class="burst-box" x="-108" y="-36" width="216" height="72"/>';
    layer.append(fx);
    setTimeout(() => fx.remove(), 1500);
  }

  function snapshot() {
    const l = lensFor(nodes, state);
    halos = new Map(nodes.map(n => [n.id, l.tone(n.id)]));
    levels = new Map(nodes.filter(n => n.parentId === '#root').map(n => [n.id, l.skill(n.id).level]));
    docLevel = l.hud().level;
  }

  const isSvgView = v => v === 'map' || v === 'skills';

  // Views other than map, sky and the WebGL ones (for example a timeline pane) belong to the app;
  // the graph then hides itself and releases WebGL.
  async function setView(next) {
    const token = ++loading;
    three?.destroy(); three = null; webglEl.replaceChildren();
    if (flight) { cancelAnimationFrame(flight); flight = null; }
    view = next;
    document.querySelectorAll('#view-switch [data-view]').forEach(b => b.setAttribute('aria-checked', b.dataset.view === next));
    const gl = !!webgl[next];
    if (isSvgView(next) || gl) store.set(`${key}-view`, gl ? 'map' : next);
    if (depth[next] !== undefined) $('detail-select').value = String(depth[next]);
    svg.toggleAttribute('hidden', !isSvgView(next)); // SVG elements have no .hidden property
    webglEl.hidden = !gl;
    $('btn-export').disabled = !isSvgView(next);
    $('btn-zoom-in').disabled = $('btn-zoom-out').disabled = !isSvgView(next);
    $('zoom-value').hidden = !isSvgView(next);
    $('view-hint').textContent = hints[next] || '';
    el.classList.toggle('skill-view', next === 'skills');
    el.classList.toggle('three-view', gl);
    backdrop.show(next === 'skills');
    hud.show(next === 'skills');
    hoverId = null;
    if (gl) {
      $('graph-count').textContent = 'Loading 3D…';
      try {
        const mod = await webgl[next]();
        if (token !== loading) return;
        three = mod.create(webglEl, { onSelect: id => { selected = id; onSelect(id); }, prefs });
      } catch (e) {
        await setView('map');
        $('graph-count').textContent = `3D unavailable (${e.message}). Map view is ready.`;
        return;
      }
    }
    if (isSvgView(next) || gl) render(true);
  }

  function exportSvg() {
    if (!placed?.nodes.length || !isSvgView(view)) return null;
    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', SVG_NS);
    const pad = 40;
    const box = [placed.minX - pad, placed.minY - pad, placed.width + pad * 2, placed.height + pad * 2].map(v => Math.round(v));
    clone.setAttribute('viewBox', box.join(' '));
    clone.setAttribute('width', box[2]);
    clone.setAttribute('height', box[3]);
    clone.removeAttribute('style');
    clone.classList.remove('far');
    clone.querySelector('.viewport').removeAttribute('transform');
    clone.querySelectorAll('.burst').forEach(b => b.remove());
    const css = getComputedStyle(document.documentElement);
    for (const v of EXPORT_VARS) clone.style.setProperty(v, css.getPropertyValue(v).trim());
    clone.querySelectorAll('.star-body, .skill-body').forEach(b => b.removeAttribute('transform'));
    const bg = document.createElementNS(SVG_NS, 'g');
    const rect = `x="${box[0]}" y="${box[1]}" width="${box[2]}" height="${box[3]}"`;
    const sky = view === 'skills' && backdrop.canvases();
    bg.innerHTML = `<rect ${rect} fill="${view === 'skills' ? '#02050a' : css.getPropertyValue('--bg0').trim()}"/>`
      + (sky ? `<image ${rect} preserveAspectRatio="xMidYMid slice" href="${sky.neb.toDataURL('image/png')}"/><image ${rect} preserveAspectRatio="xMidYMid slice" href="${sky.stars.toDataURL('image/png')}"/>` : '');
    clone.insertBefore(bg, clone.querySelector('.viewport'));
    const style = document.createElementNS(SVG_NS, 'style');
    style.textContent = [...document.styleSheets].flatMap(s => [...s.cssRules]).filter(r => r.type !== 5).map(r => r.cssText).join('\n');
    clone.prepend(style);
    const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `repoluma-${view === 'skills' ? 'skill-tree' : 'map'}.svg`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return blob;
  }

  // Pointer: drag pans (with a small dead zone so clicks stay clicks), wheel zooms at the cursor.
  let gesture = null, suppressClick = false;
  svg.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('[data-toggle]')) return;
    if (flight) { cancelAnimationFrame(flight); flight = null; }
    gesture = { x: e.clientX, y: e.clientY, camera: { ...camera }, moved: false };
    suppressClick = false;
  });
  svg.addEventListener('pointermove', e => {
    if (!gesture) return;
    const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
    if (Math.hypot(dx, dy) > 4 && !gesture.moved) { gesture.moved = true; svg.setPointerCapture(e.pointerId); }
    if (!gesture.moved) return;
    camera.x = gesture.camera.x + dx; camera.y = gesture.camera.y + dy;
    if (!frame) frame = requestAnimationFrame(() => { frame = null; transform(); });
  });
  const endGesture = () => {
    if (gesture) { suppressClick = gesture.moved; if (gesture.moved) { transform(); settle(); } }
    if (frame) { cancelAnimationFrame(frame); frame = null; }
    gesture = null;
  };
  svg.addEventListener('pointerup', endGesture);
  svg.addEventListener('pointercancel', endGesture);
  svg.addEventListener('click', e => {
    if (suppressClick) { suppressClick = false; return; }
    const t = e.target.closest('[data-toggle]');
    if (t) return toggle(t.dataset.toggle);
    const n = e.target.closest('[data-node]');
    if (n) return onSelect(n.dataset.node);
    const s = e.target.closest('[data-skill]');
    if (s) flySkill(s.dataset.skill);
  });
  svg.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target.closest('[data-toggle]');
    const n = e.target.closest('[data-node]');
    if (!t && !n) return;
    e.preventDefault();
    if (t) {
      const id = t.dataset.toggle;
      toggle(id);
      svg.querySelectorAll('[data-toggle]').forEach(b => { if (b.dataset.toggle === id) b.focus(); });
    } else onSelect(n.dataset.node);
  });
  svg.addEventListener('pointerover', e => {
    if (view !== 'skills') return;
    const id = e.target.closest?.('[data-node]')?.dataset.node || null;
    if (id !== hoverId) { hoverId = id; showPerk(); }
  });
  svg.addEventListener('pointerleave', () => { if (hoverId) { hoverId = null; showPerk(); } });
  svg.addEventListener('focusin', e => {
    const id = view === 'skills' && e.target.matches?.('[data-node]') ? e.target.dataset.node : null;
    if (id && id !== hoverId) { hoverId = id; showPerk(); }
  });
  svg.addEventListener('focusout', () => { if (hoverId && !svg.matches(':hover')) { hoverId = null; showPerk(); } });
  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    zoom(Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.004), e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });
  new ResizeObserver(() => {
    const width = el.clientWidth, height = el.clientHeight;
    if (!width || !height) return;
    if (viewport.width && viewport.height) { camera.x += (width - viewport.width) / 2; camera.y += (height - viewport.height) / 2; }
    viewport = { width, height };
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    transform();
    backdrop.resize();
  }).observe(el);

  $('detail-select').onchange = e => {
    depth[view] = Number(e.target.value);
    store.set(`mdgraph-depth-${view}`, depth[view]);
    collapsed.clear(); expanded.clear();
    render(true);
  };
  $('related-toggle').onchange = e => { related = e.target.checked; render(); };
  $('btn-fit').onclick = () => fit(false, true);
  $('btn-back').onclick = () => focusTopic('#root');
  $('btn-zoom-in').onclick = () => zoom(1.25);
  $('btn-zoom-out').onclick = () => zoom(0.8);

  return {
    setDoc(next, { fresh = false } = {}) {
      nodes = next;
      if (fresh) {
        state = null; selected = null; rootId = '#root'; currentSkill = null; hoverId = null;
        collapsed.clear(); expanded.clear();
        halos = new Map(); levels = new Map(); docLevel = null;
      }
      if (!nodes.some(n => n.id === rootId)) rootId = '#root';
      render(fresh);
    },
    // quiet: the state came from disk or an analysis run, so no unlock effects.
    setState(next, { quiet = false } = {}) {
      const before = halos, beforeLevels = levels, beforeDoc = docLevel;
      state = next;
      snapshot();
      render();
      if (quiet || !before.size) return;
      const unlocked = nodes.filter(n => halos.get(n.id) === 'green' && before.has(n.id) && before.get(n.id) !== 'green').map(n => n.id);
      const ups = [...levels].filter(([id, lv]) => beforeLevels.has(id) && lv > beforeLevels.get(id)).map(([id, to]) => ({ id, from: beforeLevels.get(id), to }));
      if (unlocked.length <= 3) unlocked.forEach(burst);
      if (unlocked.length || ups.length || docLevel > beforeDoc) onProgress?.({ unlocked, ups, levelUp: docLevel > beforeDoc ? docLevel : null, view });
    },
    setScanning(on) { el.classList.toggle('scanning', !!on); },
    focus, focusTopic, navigate, setView, flySkill, stepSkill, zoom,
    getView: () => view,
    getRoot: () => rootId,
    refresh: () => render(),
    savedView: () => store.get(`${key}-view`),
    clearSelection() { selected = null; render(); },
    resetCamera: () => fit(false, true),
    overview: () => focusTopic('#root'),
    highlight(ids) {
      highlight = new Set(ids);
      svg.querySelectorAll('[data-node]').forEach(n => n.classList.toggle('match', highlight.has(n.dataset.node)));
      three?.setHighlight?.(highlight);
    },
    setMetrics(next) {
      if (next.cpl === metrics.cpl) return;
      metrics = next;
      if (view === 'map') render();
    },
    note: text => hud.note(text),
    exportSvg,
  };
}
