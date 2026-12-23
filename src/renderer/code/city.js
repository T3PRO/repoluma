// 3D code city: folders are raised districts, files are buildings. Height follows lines of code, colour follows
// the lens, and files with high change risk carry a glowing beacon. Instanced meshes keep large repositories smooth; the scene
// renders only while something moves.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import SpriteText from 'three-spritetext';
import { cityLayout } from './citylayout.js';

const SIZE = 1000;
const SLAB = 5; // height of one district level
const ease = t => 1 - Math.pow(1 - t, 3);

const VERT = `
  attribute float aState;
  varying vec2 vUv; varying vec3 vColor; varying float vState; varying float vRoof; varying float vY;
  void main() {
    vUv = uv;
    #ifdef USE_INSTANCING_COLOR
      vColor = instanceColor;
    #else
      vColor = vec3(0.4);
    #endif
    vState = aState;
    vRoof = step(0.5, normal.y);
    vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vY = world.y;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;
// One-pixel edges, walls with faint scan lines and a lighter roof. Dark themes glow (bright edges); light themes read
// like an architect's model (darker edges). Dimmed buildings fade toward the background, highlights toward uHi.
const FRAG = `
  uniform float uBody; uniform float uRoof; uniform float uEdge; uniform float uLift; uniform float uScan; uniform float uOut;
  uniform vec3 uBg; uniform vec3 uHi; uniform vec3 uSel;
  varying vec2 vUv; varying vec3 vColor; varying float vState; varying float vRoof; varying float vY;
  void main() {
    vec2 e = min(vUv, 1.0 - vUv);
    vec2 w = fwidth(vUv);
    float d = min(e.x / max(w.x, 1e-4), e.y / max(w.y, 1e-4));
    float edge = 1.0 - smoothstep(0.6, 1.8, d);
    vec3 col = vColor * (uBody + uRoof * vRoof);
    col += vColor * uScan * (1.0 - vRoof) * step(0.55, fract(vY * 0.16));
    col = mix(col, vColor * uEdge + uLift, edge);
    if (vState > 1.5 && vState < 2.5) col = mix(col, uBg, 0.8);
    else if (vState > 0.5 && vState < 1.5) col = mix(col, uHi, 0.3 + 0.4 * edge);
    else if (vState > 2.5) col = mix(col, uSel, 0.5 + 0.3 * edge);
    gl_FragColor = vec4(pow(max(col, 0.0), vec3(uOut)), 1.0);
  }`;
// Colours reach the shader in linear space and are not converted back. The dark looks were tuned that way (deep and
// rich); light looks set uOut (the last value) to 1/2.2 so pale colours stay pale.
const LOOKS = {
  dark: { building: [0.42, 0.3, 1.55, 0.08, 0.07, 1], district: [0.16, 0.3, 0.9, 0.08, 0.07, 1], hi: [1, 0.94, 0.72], sel: [1, 1, 1], hover: 0xffffff,
    label: ['#eafaff', 'rgba(3, 12, 20, 0.6)'] },
  light: { building: [0.78, 0.16, 0.42, 0.0, 0.03, 1 / 2.2], district: [0.5, 0.1, 0.4, 0.0, 0.02, 1 / 2.2], hi: [0.86, 0.46, 0.0], sel: [0.04, 0.1, 0.17], hover: 0x0b141c,
    label: ['#0e1a24', 'rgba(255, 255, 255, 0.84)'] },
};

export function create(el, { onSelect, prefs }) {
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const accent = new THREE.Color(css('--accent') || '#38e6ff');
  const bg = new THREE.Color(css('--city-bg') || '#02060b');
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  renderer.setSize(Math.max(1, el.clientWidth), Math.max(1, el.clientHeight));
  el.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(bg.clone(), SIZE * 1.6, SIZE * 4.2);
  const camera = new THREE.PerspectiveCamera(40, Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight), 1, 20000);
  const HOME = { pos: new THREE.Vector3(SIZE * 0.78, SIZE * 0.72, SIZE * 0.98), target: new THREE.Vector3(0, 0, 40) };
  camera.position.copy(HOME.pos);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minDistance = 30;
  controls.maxDistance = SIZE * 3.5;
  controls.target.copy(HOME.target);
  controls.screenSpacePanning = false;

  // Holo-table ground: a fading grid under the city.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(SIZE * 3, SIZE * 3), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uColor: { value: accent } },
    vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uColor; varying vec2 vP;
      void main() {
        vec2 g = abs(fract(vP / 40.0 - 0.5) - 0.5) / fwidth(vP / 40.0);
        float line = 1.0 - min(min(g.x, g.y), 1.0);
        vec2 g2 = abs(fract(vP / 200.0 - 0.5) - 0.5) / fwidth(vP / 200.0);
        float major = 1.0 - min(min(g2.x, g2.y), 1.0);
        float fade = 1.0 - smoothstep(${(SIZE * 0.45).toFixed(1)}, ${(SIZE * 1.4).toFixed(1)}, length(vP));
        gl_FragColor = vec4(uColor, (line * 0.1 + major * 0.22) * fade);
      }`,
  }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.6;
  scene.add(ground);
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(SIZE + 24, 0.1, SIZE + 24)), new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.55 }));
  outline.position.y = 0;
  scene.add(outline);

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  unitBox.translate(0, 0.5, 0); // base at y = 0, so scaling the height grows upward
  const material = () => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: {
    uBody: { value: 0 }, uRoof: { value: 0 }, uEdge: { value: 0 }, uLift: { value: 0 }, uScan: { value: 0 }, uOut: { value: 1 },
    uBg: { value: new THREE.Color() }, uHi: { value: new THREE.Color() }, uSel: { value: new THREE.Color() } } });
  const buildingMat = material();
  const districtMat = material();
  const hover = new THREE.LineSegments(new THREE.EdgesGeometry(unitBox), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }));
  let mode = null, look = LOOKS.dark;
  // Reads the current theme and restyles everything that depends on it; cheap enough to call on every update.
  function retheme() {
    const next = document.documentElement.dataset.mode === 'light' ? 'light' : 'dark';
    const a = css('--accent') || '#38e6ff', b = css('--city-bg') || '#02060b';
    const key = `${next}|${a}|${b}`;
    if (key === mode) return false;
    mode = key;
    look = LOOKS[next];
    accent.set(a);
    bg.set(b);
    scene.fog.color.copy(bg);
    for (const [mat, values] of [[buildingMat, look.building], [districtMat, look.district]]) {
      const u = mat.uniforms;
      [u.uBody.value, u.uRoof.value, u.uEdge.value, u.uLift.value, u.uScan.value, u.uOut.value] = values;
      u.uBg.value.copy(bg);
      u.uHi.value.setRGB(...look.hi);
      u.uSel.value.setRGB(...look.sel);
    }
    ground.material.uniforms.uColor.value.copy(accent);
    outline.material.color.copy(accent);
    hover.material.color.setHex(look.hover);
    for (const s of labels) { s.color = look.label[0]; s.backgroundColor = look.label[1]; }
    if (beacons) styleBeacons();
    return true;
  }
  function styleBeacons() {
    const light = mode?.startsWith('light');
    beacons.material.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
    beacons.material.uniforms.uSolid.value = light ? 1 : 0;
    beacons.material.needsUpdate = true;
  }
  hover.visible = false;
  scene.add(hover);

  let buildings = null, districts = null, beacons = null, labels = [];
  let ids = [], dIds = [], index = new Map(), dIndex = new Map(), placed = new Map();
  let key = '', lens = null, selected = null, highlight = new Set(), hovered = -1, hoveredD = -1;
  let raf = null, rise = null, flight = null, destroyed = false;
  const tooltip = document.getElementById('tooltip');

  function loop() {
    raf = null;
    if (destroyed) return;
    const now = performance.now();
    let busy = controls.update();
    if (rise) {
      const t = Math.min(1, (now - rise.start) / rise.ms);
      setHeights(ease(t));
      if (t >= 1) rise = null;
      busy = true;
    }
    if (flight) {
      const t = Math.min(1, (now - flight.start) / flight.ms), e = ease(t);
      camera.position.lerpVectors(flight.fromPos, flight.toPos, e);
      controls.target.lerpVectors(flight.fromTarget, flight.toTarget, e);
      if (t >= 1) flight = null;
      busy = true;
    }
    renderer.render(scene, camera);
    if (busy) raf = requestAnimationFrame(loop);
  }
  const wake = () => { if (!raf && !destroyed) raf = requestAnimationFrame(loop); };
  controls.addEventListener('change', wake);

  const matrix = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scale = new THREE.Vector3();
  function setHeights(k) {
    if (!buildings) return;
    ids.forEach((id, i) => {
      const p = placed.get(id);
      matrix.compose(pos.set(p.cx, p.base, p.cz), quat, scale.set(p.w, Math.max(0.05, p.h * k), p.d));
      buildings.setMatrixAt(i, matrix);
    });
    buildings.instanceMatrix.needsUpdate = true;
    if (beacons) beacons.visible = k >= 1;
  }

  function dispose(obj) {
    if (!obj) return;
    scene.remove(obj);
    obj.geometry?.dispose?.();
    if (obj.material?.map) obj.material.map.dispose();
    if (obj.material && obj.material !== buildingMat && obj.material !== districtMat) obj.material.dispose?.();
  }

  function build(all, rootId) {
    for (const o of [buildings, districts, beacons, ...labels]) dispose(o);
    labels = [];
    const rects = cityLayout(all, rootId, { size: SIZE });
    const byId = new Map(all.map(n => [n.id, n]));
    const files = [], dirs = [];
    for (const [id, r] of rects) {
      const n = byId.get(id);
      if (!n) continue;
      if (n.kind === 'file') files.push(n);
      else if (id !== rootId) dirs.push(n);
    }
    const maxLoc = files.reduce((m, f) => Math.max(m, f.loc || 0), 1);
    const k = (SIZE * 0.3 - 6) / Math.sqrt(maxLoc);
    placed = new Map();
    const level = d => Math.max(0, d - 1) * SLAB;
    for (const n of dirs) {
      const r = rects.get(n.id);
      placed.set(n.id, { cx: r.x + r.w / 2 - SIZE / 2, cz: r.y + r.h / 2 - SIZE / 2, w: r.w, d: r.h, base: level(r.depth), h: SLAB, depth: r.depth });
    }
    for (const n of files) {
      const r = rects.get(n.id);
      const m = Math.max(0.35, Math.min(r.w, r.h) * 0.12);
      placed.set(n.id, { cx: r.x + r.w / 2 - SIZE / 2, cz: r.y + r.h / 2 - SIZE / 2, w: Math.max(0.6, r.w - m * 2), d: Math.max(0.6, r.h - m * 2),
        base: level(r.depth - 1) + (r.depth > 1 ? SLAB : 0), h: n.gen || n.binary || !n.loc ? 2.5 : 5 + Math.sqrt(n.loc) * k, depth: r.depth });
    }
    ids = files.map(f => f.id);
    dIds = dirs.map(d => d.id);
    index = new Map(ids.map((id, i) => [id, i]));
    dIndex = new Map(dIds.map((id, i) => [id, i]));
    buildings = new THREE.InstancedMesh(unitBox, buildingMat, Math.max(1, ids.length));
    buildings.count = ids.length;
    buildings.geometry = unitBox.clone();
    buildings.geometry.setAttribute('aState', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, ids.length)), 1));
    buildings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, ids.length) * 3), 3);
    buildings.frustumCulled = false;
    scene.add(buildings);
    districts = new THREE.InstancedMesh(unitBox, districtMat, Math.max(1, dIds.length));
    districts.count = dIds.length;
    districts.geometry = unitBox.clone();
    districts.geometry.setAttribute('aState', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, dIds.length)), 1));
    districts.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, dIds.length) * 3), 3);
    districts.frustumCulled = false;
    dIds.forEach((id, i) => {
      const p = placed.get(id);
      matrix.compose(pos.set(p.cx, p.base, p.cz), quat, scale.set(p.w, p.h, p.d));
      districts.setMatrixAt(i, matrix);
      districts.setColorAt(i, new THREE.Color(byId.get(id).topicColor || '#3fd8ff'));
    });
    districts.instanceMatrix.needsUpdate = true;
    districts.instanceColor.needsUpdate = true;
    scene.add(districts);
    // Beacons above files with high change risk.
    const hot = files.filter(f => f.hot);
    if (hot.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(hot.flatMap(f => { const p = placed.get(f.id); return [p.cx, p.base + p.h + 8, p.cz]; }), 3));
      beacons = new THREE.Points(geo, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uSolid: { value: 0 } },
        vertexShader: 'void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = clamp(5200.0 / -mv.z, 6.0, 48.0); gl_Position = projectionMatrix * mv; }',
        // Glow on dark themes; a solid red marker with a soft edge on light ones, where additive light would vanish.
        fragmentShader: `uniform float uSolid; void main() { float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d);
          if (uSolid > 0.5) { float core = smoothstep(0.5, 0.36, d); gl_FragColor = vec4(mix(vec3(1.0, 0.55, 0.45), vec3(0.82, 0.12, 0.16), core), core * 0.95 + a * 0.2); }
          else gl_FragColor = vec4(1.0, 0.36 + 0.4 * a, 0.28, a * a); }`,
      }));
      scene.add(beacons);
      styleBeacons();
    }
    // Names of the biggest districts.
    const font = css('--font-ui') || 'monospace';
    const named = dirs.filter(d => rects.get(d.id).depth === 1).sort((a, b) => rects.get(b.id).w * rects.get(b.id).h - rects.get(a.id).w * rects.get(a.id).h).slice(0, 24);
    for (const d of named) {
      const p = placed.get(d.id);
      const s = new SpriteText(d.title, Math.max(9, Math.min(34, Math.sqrt(p.w * p.d) / 9)), look.label[0]);
      s.fontFace = font;
      s.fontWeight = '700';
      s.backgroundColor = look.label[1];
      s.borderColor = d.topicColor || '#3fd8ff';
      s.borderWidth = 0.3;
      s.padding = [4, 2];
      s.material.depthTest = false;
      s.position.set(p.cx, p.base + p.h + Math.max(26, s.textHeight * 2), p.cz);
      s.renderOrder = 10;
      scene.add(s);
      labels.push(s);
    }
    const animate = prefs?.().fx !== 'off';
    setHeights(animate ? 0.02 : 1);
    rise = animate ? { start: performance.now(), ms: 1300 } : null;
  }

  function paint() {
    if (!buildings || !lens) return;
    const c = new THREE.Color();
    const states = buildings.geometry.getAttribute('aState');
    ids.forEach((id, i) => {
      buildings.setColorAt(i, c.set(lens.led(id)));
      states.array[i] = id === selected ? 3 : i === hovered ? 4 : highlight.size ? (highlight.has(id) ? 1 : 2) : 0;
    });
    buildings.instanceColor.needsUpdate = true;
    states.needsUpdate = true;
    const dStates = districts.geometry.getAttribute('aState');
    dIds.forEach((id, i) => { dStates.array[i] = id === selected ? 3 : i === hoveredD ? 4 : 0; });
    dStates.needsUpdate = true;
    wake();
  }

  // Pointer: hover shows a tooltip and an outline; a click (not a drag) selects.
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let moveFrame = null, down = null;
  function pick(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects([buildings, districts].filter(Boolean), false)[0];
    if (!hit) return null;
    return hit.object === buildings ? { kind: 'file', i: hit.instanceId, id: ids[hit.instanceId] } : { kind: 'dir', i: hit.instanceId, id: dIds[hit.instanceId] };
  }
  function onMove(ev) {
    if (moveFrame) return;
    moveFrame = requestAnimationFrame(() => {
      moveFrame = null;
      if (!buildings || down?.moved) return;
      const hit = pick(ev);
      const nf = hit?.kind === 'file' ? hit.i : -1, nd = hit?.kind === 'dir' ? hit.i : -1;
      if (nf !== hovered || nd !== hoveredD) { hovered = nf; hoveredD = nd; paint(); }
      const p = hit && placed.get(hit.id);
      hover.visible = !!p;
      if (p) { hover.position.set(p.cx, p.base, p.cz); hover.scale.set(p.w + 0.6, (hit.kind === 'file' ? p.h : SLAB) + 0.4, p.d + 0.6); }
      if (tooltip) {
        const n = hit && lens?.node?.(hit.id);
        tooltip.hidden = !hit;
        if (hit) {
          tooltip.innerHTML = `<b>${escape(hit.id.split('/').pop())}</b><span>${escape(hit.id)}</span>${n ? `<span>${escape(lens.meta(n))}</span>` : ''}`;
          tooltip.style.left = `${ev.clientX + 16}px`;
          tooltip.style.top = `${ev.clientY + 14}px`;
        }
      }
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      wake();
    });
  }
  const escape = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const onDown = ev => { down = { x: ev.clientX, y: ev.clientY, moved: false }; };
  const onUp = ev => {
    if (down && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) < 5) {
      const hit = pick(ev);
      if (hit) onSelect(hit.id);
    }
    down = null;
  };
  const onLeave = () => { if (tooltip) tooltip.hidden = true; hover.visible = false; if (hovered >= 0 || hoveredD >= 0) { hovered = hoveredD = -1; paint(); } };
  const onDrag = ev => { if (down && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) >= 5) down.moved = true; };
  const canvas = renderer.domElement;
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointermove', onDrag);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointerleave', onLeave);

  const resize = new ResizeObserver(() => {
    const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    wake();
  });
  resize.observe(el);

  function fly(toPos, toTarget, ms = 750) {
    if (prefs?.().fx === 'off') { camera.position.copy(toPos); controls.target.copy(toTarget); return wake(); }
    flight = { start: performance.now(), ms, fromPos: camera.position.clone(), toPos, fromTarget: controls.target.clone(), toTarget };
    wake();
  }

  return {
    setData({ all, rootId, lens: next, selected: sel, highlight: hl, fresh }) {
      retheme();
      const k = `${rootId}|${all.length}|${all[all.length - 1]?.id}`;
      lens = { ...next, node: id => all.find(n => n.id === id) };
      selected = sel;
      highlight = hl || new Set();
      if (k !== key || fresh) {
        const first = !key;
        key = k;
        build(all, rootId);
        if (first || fresh) { camera.position.copy(HOME.pos); controls.target.copy(HOME.target); }
      }
      paint();
    },
    setHighlight(set) { highlight = set; paint(); },
    drawsAll: () => ids.length + dIds.length,
    focus(id) {
      selected = id;
      paint();
      const p = placed.get(id);
      if (!p) return;
      const top = new THREE.Vector3(p.cx, p.base + p.h * 0.6, p.cz);
      const span = Math.max(80, Math.max(p.w, p.d) * 2.6, p.h * 1.8);
      const dir = camera.position.clone().sub(controls.target).normalize();
      fly(top.clone().add(dir.multiplyScalar(span * 2.2)), top);
    },
    resetCamera() { fly(HOME.pos.clone(), HOME.target.clone()); },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(moveFrame);
      resize.disconnect();
      controls.dispose();
      for (const o of [buildings, districts, beacons, ...labels, ground, outline, hover]) dispose(o);
      unitBox.dispose(); buildingMat.dispose(); districtMat.dispose();
      if (tooltip) tooltip.hidden = true;
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
