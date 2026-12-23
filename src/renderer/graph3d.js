// Optional 3D explorer, loaded only on selection: hologram nodes over a polar grid. No bloom, particles or idle rotation.
// Colours come from the lens, so the same view works for any tree.
import ForceGraph3D from '3d-force-graph';
import * as THREE from 'three';
import SpriteText from 'three-spritetext';
import { esc } from './model.js';

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
// Labels and glows per theme brightness: additive glow vanishes on a light background, so light themes use a soft tint.
const look = () => (document.documentElement.dataset.mode === 'light'
  ? { text: '#0e1a24', plate: 'rgba(255, 255, 255, 0.86)', blending: THREE.NormalBlending, glow: 0.22 }
  : { text: '#e8f8ff', plate: 'rgba(3, 12, 20, 0.78)', blending: THREE.AdditiveBlending, glow: 0.55 });

// One soft round texture shared by every glow sprite.
function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function create(el, { onSelect }) {
  let nodes = [], lens = null, links = [], colors = {}, fitted = false, linksKey = '';
  let idle = null, settled = false, destroyed = false;
  let accent = css('--accent') || '#38e6ff', style = look(), theme = '';
  const font = css('--font-ui') || 'monospace';
  const texture = glowTexture();
  const shellGeo = new THREE.IcosahedronGeometry(1, 1);
  const refs = new Map();
  const fg = ForceGraph3D({ controlType: 'orbit', rendererConfig: { antialias: true, alpha: true } })(el)
    .width(el.clientWidth).height(el.clientHeight).backgroundColor('rgba(0,0,0,0)').showNavInfo(false)
    .nodeThreeObject(n => {
      const r = n.id === '#root' ? 7 : 4;
      const group = new THREE.Group();
      const color = lens ? lens.led(n.id) : accent;
      const core = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), new THREE.MeshBasicMaterial({ color }));
      const shell = new THREE.Mesh(shellGeo, new THREE.MeshBasicMaterial({ color: colors[n.id] || accent, wireframe: true, transparent: true, opacity: 0.35 }));
      shell.scale.setScalar(r * 2);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, color, transparent: true, opacity: style.glow, blending: style.blending, depthWrite: false }));
      glow.scale.setScalar(r * 7);
      const label = new SpriteText(n.title.length > 36 ? `${n.title.slice(0, 35)}…` : n.title, 4.6, style.text);
      label.fontFace = font;
      label.fontWeight = '600';
      label.backgroundColor = style.plate;
      label.borderColor = accent;
      label.borderWidth = 0.35;
      label.padding = [3, 2];
      label.position.y = r + 9;
      group.add(glow, core, shell, label);
      refs.set(n.id, { core, glow });
      return group;
    })
    .nodeLabel(n => `<div class="tip"><b>${esc(n.title)}</b></div>`)
    .linkLabel(l => (l.cross ? esc(l.reason) : ''))
    .linkColor(l => (l.cross ? css('--accent2') || '#ffb547' : accent))
    .linkWidth(l => (l.cross ? 0.35 : 0.55))
    .linkOpacity(0.38).linkDirectionalParticles(0)
    .onNodeClick(n => { focus(n.id); onSelect(n.id); })
    .cooldownTicks(70)
    .onEngineStop(() => {
      settled = true;
      placeFloor();
      if (!fitted) { fitted = true; fg.zoomToFit(500, 60); }
      wake();
    });
  fg.renderer().setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  fg.d3Force('link').distance(l => (l.cross ? 170 : 100)).strength(l => (l.cross ? 0 : 0.7));
  fg.d3Force('charge').strength(-220);
  fg.controls().autoRotate = false;

  // Holo-table floor under the settled graph.
  const floor = new THREE.PolarGridHelper(1, 16, 8, 64, new THREE.Color(accent), new THREE.Color(accent));
  floor.material.transparent = true;
  floor.material.opacity = 0.16;
  floor.visible = false;
  fg.scene().add(floor);
  function placeFloor() {
    const list = fg.graphData().nodes.filter(n => n.x !== undefined);
    if (!list.length) return;
    let minY = Infinity, cx = 0, cz = 0, radius = 0;
    for (const n of list) { minY = Math.min(minY, n.y); cx += n.x; cz += n.z; }
    cx /= list.length; cz /= list.length;
    for (const n of list) radius = Math.max(radius, Math.hypot(n.x - cx, n.z - cz));
    floor.position.set(cx, minY - 40, cz);
    floor.scale.setScalar(Math.max(120, radius * 1.25));
    floor.visible = true;
  }

  const resize = new ResizeObserver(() => fg.width(Math.max(1, el.clientWidth)).height(Math.max(1, el.clientHeight)));
  resize.observe(el);
  function wake() {
    if (destroyed || document.hidden) return;
    fg.resumeAnimation();
    clearTimeout(idle);
    idle = setTimeout(() => { if (settled) fg.pauseAnimation(); }, 1600);
  }
  for (const event of ['pointerdown', 'pointermove', 'wheel']) el.addEventListener(event, wake, { passive: true });
  fg.controls().addEventListener('change', wake);
  const visibility = () => (document.hidden ? fg.pauseAnimation() : wake());
  document.addEventListener('visibilitychange', visibility);

  function rebuild() {
    settled = false;
    wake();
    const prev = new Map(fg.graphData().nodes.map(n => [n.id, n]));
    const ids = new Set(nodes.map(n => n.id));
    const data = nodes.map(n => { const p = prev.get(n.id); return { ...n, x: p?.x, y: p?.y, z: p?.z }; });
    const all = nodes.filter(n => ids.has(n.parentId)).map(n => ({ source: n.parentId, target: n.id }));
    for (const l of links) if (ids.has(l.from) && ids.has(l.to)) all.push({ source: l.from, target: l.to, cross: true, reason: l.reason });
    refs.clear();
    fg.graphData({ nodes: data, links: all }).refresh();
  }
  // A theme change rebuilds the nodes and links with the new accent and label style.
  function retheme() {
    const next = `${document.documentElement.dataset.mode}|${css('--accent')}`;
    if (next === theme) return false;
    const first = !theme;
    theme = next;
    accent = css('--accent') || '#38e6ff';
    style = look();
    const c = new THREE.Color(accent), colors = floor.geometry.getAttribute('color');
    for (let i = 0; i < colors.count; i++) colors.setXYZ(i, c.r, c.g, c.b);
    colors.needsUpdate = true;
    return !first;
  }
  function focus(id) {
    const n = fg.graphData().nodes.find(x => x.id === id);
    if (n?.x === undefined) return;
    wake();
    fg.cameraPosition({ x: n.x, y: n.y + 40, z: n.z + 230 }, { x: n.x, y: n.y, z: n.z }, 600);
  }
  return {
    setData({ nodes: next, lens: nextLens, links: cross = [], fresh = false }) {
      const changed = JSON.stringify(next.map(n => [n.id, n.title, n.parentId])) !== JSON.stringify(nodes.map(n => [n.id, n.title, n.parentId]));
      const key = JSON.stringify(cross);
      nodes = next; lens = nextLens; colors = nextLens.colors();
      if (fresh) fitted = false;
      const restyled = retheme();
      if (changed || fresh || restyled || key !== linksKey) { linksKey = key; links = cross; rebuild(); }
      for (const [id, { core, glow }] of refs) {
        const color = lens.led(id);
        core.material.color.set(color);
        glow.material.color.set(color);
      }
      wake();
    },
    focus,
    resetCamera() { wake(); fg.zoomToFit(500, 60); },
    destroy() {
      destroyed = true; clearTimeout(idle);
      for (const event of ['pointerdown', 'pointermove', 'wheel']) el.removeEventListener(event, wake);
      fg.controls().removeEventListener('change', wake);
      resize.disconnect(); document.removeEventListener('visibilitychange', visibility);
      texture.dispose(); shellGeo.dispose(); floor.geometry.dispose(); floor.material.dispose();
      fg._destructor(); fg.renderer().forceContextLoss();
    },
  };
}
