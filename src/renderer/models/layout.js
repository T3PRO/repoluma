// Layouts and relation lines for the data model view. Pure functions; unit tested.
// atlas: models grouped by app (or schema); inside a group, columns follow references (a referenced model sits left of
// the models that point at it), and cards line up with the cards they are linked to, so most lines run straight.
// Groups are packed next to the groups they share relations with.
// orbit: one model in the middle, its neighbours on a ring, their neighbours on an outer ring.
// routes: each relation runs from the source field's row to the target key's row; lines into the same row of a card
// join into one trunk just outside it.

const CARD_W = 268, HEAD_H = 48, ROW_H = 22, FOOT_H = 12;
const COL_GAP = 150, ROW_GAP = 30, GROUP_PAD = 52, GROUP_GAP = 190, MAX_COL_H = 2200;
const TRUNK = 38; // how far outside a card the lines into one row join

// Relations that place cards and draw lines by default. Abstract parents ("extends") and proxies only show for the model
// in focus: their fields are already inside the card, marked as inherited.
const LAYOUT_KINDS = new Set(['fk', 'o2o', 'm2m', 'inherit', 'view', 'generic']);
const isQuiet = r => r.kind === 'extends' || r.kind === 'proxy';

const isKey = f => f.pk || f.target || f.unique || f.rel;
// Keys first, then relations, then the model's own fields, then inherited ones; each group keeps the model's order.
const ordered = new WeakMap();
function orderedFields(e) {
  let list = ordered.get(e);
  if (!list) {
    const rank = f => (f.pk ? 0 : f.inherited ? (f.target || f.rel ? 3 : 4) : f.target || f.rel ? 1 : 2);
    list = e.fields.map((f, i) => [f, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(x => x[0]);
    ordered.set(e, list);
  }
  return list;
}
const keyed = new WeakMap();
function visibleFields(e, detail) {
  if (detail === 'names') return [];
  if (detail !== 'keys') return orderedFields(e);
  let list = keyed.get(e);
  if (!list) { list = orderedFields(e).filter(isKey); keyed.set(e, list); }
  return list;
}
function cardSize(e, detail) {
  const shown = visibleFields(e, detail).length;
  const more = e.fields.length - shown > 0 && detail !== 'names' ? 1 : 0;
  return { w: CARD_W, h: HEAD_H + (shown + more) * ROW_H + FOOT_H };
}
// Vertical offset of a field's row inside its card (the header's middle when the row is not shown).
function rowOffset(e, field, detail) {
  if (!field || !e) return HEAD_H / 2;
  const i = visibleFields(e, detail).findIndex(f => f.name === field);
  return i < 0 ? HEAD_H / 2 : HEAD_H + i * ROW_H + ROW_H / 2;
}
const pkName = e => e?.fields.find(f => f.pk)?.name || null;
const targetField = (r, byId) => r.toField || (r.kind === 'fk' || r.kind === 'o2o' || r.kind === 'm2m' ? pkName(byId.get(r.to)) : null);

// Columns inside one group: depth = 1 + the deepest model it points at (inside the group); cycles are cut.
function groupColumns(members, out) {
  const ids = new Set(members.map(e => e.id));
  const depth = new Map();
  const visiting = new Set();
  const dfs = id => {
    if (depth.has(id)) return depth.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let d = 0;
    for (const t of out.get(id) || []) if (t !== id && ids.has(t)) d = Math.max(d, dfs(t) + 1);
    visiting.delete(id);
    depth.set(id, d);
    return d;
  };
  for (const e of members) dfs(e.id);
  const cols = [];
  for (const e of members) (cols[depth.get(e.id)] ||= []).push(e);
  return cols.filter(Boolean);
}

// Tops for the cards of one column, in their order, as close as possible to the wanted tops (least squares) while
// keeping at least `gap` between cards: isotonic regression by pooling adjacent violators.
function placeColumn(heights, wanted, gap) {
  const off = [];
  let acc = 0;
  for (const h of heights) { off.push(acc); acc += h + gap; }
  const blocks = [];
  wanted.forEach((w, i) => {
    blocks.push({ sum: w - off[i], n: 1 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
      if (a.sum / a.n <= b.sum / b.n) break;
      a.sum += b.sum; a.n += b.n;
      blocks.pop();
    }
  });
  const tops = [];
  for (const b of blocks) { const z = b.sum / b.n; for (let k = 0; k < b.n; k++) tops.push(z + off[tops.length]); }
  return tops;
}

// Modules inside an app: groups of models that are linked more to each other than to the rest (Louvain modularity,
// in a fixed order so the same schema always gives the same picture). edges: Map "a\0b" → weight. Returns arrays of ids.
function modules(ids, edges, resolution = 1) {
  const index = new Map(ids.map((id, i) => [id, i]));
  let adj = ids.map(() => new Map());
  for (const [k, w] of edges) {
    const [a, b] = k.split('\u0000');
    const i = index.get(a), j = index.get(b);
    if (i === undefined || j === undefined || i === j) continue;
    adj[i].set(j, (adj[i].get(j) || 0) + w);
    adj[j].set(i, (adj[j].get(i) || 0) + w);
  }
  let members = ids.map(id => [id]);
  for (let level = 0; level < 6; level++) {
    const n = adj.length;
    const deg = adj.map(m => [...m.values()].reduce((s, w) => s + w, 0));
    const m2 = deg.reduce((s, d) => s + d, 0);
    if (!m2) break;
    const comm = [...Array(n).keys()];
    const tot = deg.slice();
    const order = [...Array(n).keys()].sort((a, b) => deg[b] - deg[a] || a - b);
    let movedAny = false;
    for (let pass = 0; pass < 24; pass++) {
      let moved = false;
      for (const i of order) {
        const ci = comm[i];
        const toward = new Map();
        for (const [j, w] of adj[i]) if (j !== i) toward.set(comm[j], (toward.get(comm[j]) || 0) + w);
        tot[ci] -= deg[i];
        let best = ci, bestGain = (toward.get(ci) || 0) - (resolution * tot[ci] * deg[i]) / m2;
        for (const [c, w] of toward) {
          const gain = w - (resolution * tot[c] * deg[i]) / m2;
          if (gain > bestGain + 1e-9) { best = c; bestGain = gain; }
        }
        tot[best] += deg[i];
        if (best !== ci) { comm[i] = best; moved = true; movedAny = true; }
      }
      if (!moved) break;
    }
    if (!movedAny) break;
    // Fold each module into one node and repeat.
    const ids2 = [...new Set(comm)];
    const at = new Map(ids2.map((c, k) => [c, k]));
    const next = ids2.map(() => new Map());
    const nextMembers = ids2.map(() => []);
    for (let i = 0; i < n; i++) {
      const a = at.get(comm[i]);
      nextMembers[a].push(...members[i]);
      for (const [j, w] of adj[i]) {
        const b = at.get(comm[j]);
        next[a].set(b, (next[a].get(b) || 0) + w);
      }
    }
    adj = next; // a module's inner links stay as a loop, so its degree is the sum of its members' degrees
    members = nextMembers;
  }
  return members;
}

// Packs boxes next to the boxes they are most linked with: the most linked first, then each at the free spot around
// the placed ones that keeps it close to its links and the whole picture compact and wider than tall.
function packBoxes(names, box, weight, gap, { last = () => false } = {}) {
  const total = g => names.reduce((s, o) => s + (o === g ? 0 : weight(g, o)), 0) + box(g).n * 0.01;
  const order = [];
  const left = new Set(names);
  const start = names.filter(g => !last(g)).sort((a, b) => total(b) - total(a) || String(a).localeCompare(String(b)))[0] || names[0];
  if (start !== undefined) { order.push(start); left.delete(start); }
  while (left.size) {
    const pick = [...left].sort((a, b) => (last(a) - last(b)) || order.reduce((s, g) => s + weight(b, g), 0) - order.reduce((s, g) => s + weight(a, g), 0) || box(b).n - box(a).n || String(a).localeCompare(String(b)))[0];
    order.push(pick);
    left.delete(pick);
  }
  const placed = new Map();
  const overlaps = r => [...placed.values()].some(o => r.x < o.x + o.w + gap && o.x < r.x + r.w + gap && r.y < o.y + o.h + gap && o.y < r.y + r.h + gap);
  for (const g of order) {
    const { w: W, h: H } = box(g);
    if (!placed.size) { placed.set(g, { x: 0, y: 0, w: W, h: H }); continue; }
    let best = null, bestCost = Infinity;
    for (const r of placed.values()) {
      const spots = [
        { x: r.x + r.w + gap, y: r.y }, { x: r.x + r.w + gap, y: r.y + r.h - H }, { x: r.x + r.w + gap, y: r.y + (r.h - H) / 2 },
        { x: r.x - W - gap, y: r.y }, { x: r.x - W - gap, y: r.y + (r.h - H) / 2 },
        { x: r.x, y: r.y + r.h + gap }, { x: r.x + r.w - W, y: r.y + r.h + gap }, { x: r.x + (r.w - W) / 2, y: r.y + r.h + gap },
        { x: r.x, y: r.y - H - gap }, { x: r.x + (r.w - W) / 2, y: r.y - H - gap },
      ];
      for (const s of spots) {
        const rect = { x: s.x, y: s.y, w: W, h: H };
        if (overlaps(rect)) continue;
        const cx = s.x + W / 2, cy = s.y + H / 2;
        let cost = 0;
        for (const [o2, r2] of placed) cost += (weight(g, o2) * 3 + 0.08) * Math.hypot(cx - (r2.x + r2.w / 2), cy - (r2.y + r2.h / 2));
        const all = [...placed.values(), rect];
        const minX = Math.min(...all.map(a => a.x)), maxX = Math.max(...all.map(a => a.x + a.w));
        const minY = Math.min(...all.map(a => a.y)), maxY = Math.max(...all.map(a => a.y + a.h));
        cost += ((maxX - minX) * 0.6 + (maxY - minY) * 1.1) * 0.5;
        if (cost < bestCost) { bestCost = cost; best = rect; }
      }
    }
    placed.set(g, best || { x: 0, y: [...placed.values()].reduce((m, r) => Math.max(m, r.y + r.h), 0) + gap, w: W, h: H });
  }
  return placed;
}

// One block of linked cards: columns follow references (a referenced card left of the cards that point at it),
// ordered to reduce crossings, wrapped when too tall, then lined up so linked rows face each other.
function layeredBlock(members, size, out, links) {
  const ids = new Set(members.map(e => e.id));
  const near = id => (links.get(id) || []).filter(l => ids.has(l.other));
  const deg = id => near(id).length;
  members = [...members].sort((a, b) => deg(b.id) - deg(a.id) || a.name.localeCompare(b.name));
  const cols = [];
  for (const col of groupColumns(members, out)) {
    let cur = [], h = 0;
    for (const e of col) {
      const eh = size.get(e.id).h;
      if (cur.length && h + eh > MAX_COL_H) { cols.push(cur); cur = []; h = 0; }
      cur.push(e); h += eh + ROW_GAP;
    }
    if (cur.length) cols.push(cur);
  }
  const colOf = new Map();
  cols.forEach((c, i) => c.forEach(e => colOf.set(e.id, i)));
  const rank = new Map();
  const reRank = () => cols.forEach(c => c.forEach((e, i) => rank.set(e.id, i / Math.max(1, c.length - 1))));
  reRank();
  for (let sweep = 0; sweep < 8; sweep++) {
    const order = sweep % 2 ? [...cols].reverse() : cols;
    for (const c of order) {
      const bary = new Map(c.map(e => {
        const ns = near(e.id);
        return [e.id, ns.length ? ns.reduce((s, l) => s + rank.get(l.other), 0) / ns.length : rank.get(e.id)];
      }));
      c.sort((a, b) => bary.get(a.id) - bary.get(b.id));
    }
    reRank();
  }
  const top = new Map();
  const heights = cols.map(c => c.reduce((s, e) => s + size.get(e.id).h, 0) + ROW_GAP * (c.length - 1));
  cols.forEach((c, i) => { let y = -heights[i] / 2; for (const e of c) { top.set(e.id, y); y += size.get(e.id).h + ROW_GAP; } });
  for (let pass = 0; pass < 10; pass++) {
    const order = pass % 2 ? [...cols].reverse() : cols;
    for (const c of order) {
      const ci = colOf.get(c[0].id);
      const wanted = c.map(e => {
        let sum = 0, weight = 0;
        for (const l of near(e.id)) {
          const w = Math.abs(colOf.get(l.other) - ci) === 1 ? 1 : 0.45;
          sum += (top.get(l.other) + l.theirs - l.mine) * w;
          weight += w;
        }
        return weight ? (sum / weight) * 0.85 + top.get(e.id) * 0.15 : top.get(e.id);
      });
      const tops = placeColumn(c.map(e => size.get(e.id).h), wanted, ROW_GAP);
      c.forEach((e, i) => top.set(e.id, tops[i]));
    }
  }
  let minY = Infinity, maxY = -Infinity;
  for (const e of members) { minY = Math.min(minY, top.get(e.id)); maxY = Math.max(maxY, top.get(e.id) + size.get(e.id).h); }
  const at = new Map();
  cols.forEach((c, i) => { for (const e of c) at.set(e.id, { x: i * (CARD_W + COL_GAP), y: top.get(e.id) - minY }); });
  return { at, w: cols.length * (CARD_W + COL_GAP) - COL_GAP, h: maxY - minY, n: members.length };
}

// Cards without relations: in columns, shortest column first.
function looseBlock(members, size) {
  const cols = Math.max(1, Math.round(Math.sqrt(members.length / 2)));
  const heights = Array(cols).fill(0);
  const at = new Map();
  for (const e of [...members].sort((a, b) => a.name.localeCompare(b.name))) {
    const i = heights.indexOf(Math.min(...heights));
    at.set(e.id, { x: i * (CARD_W + COL_GAP * 0.5), y: heights[i] });
    heights[i] += size.get(e.id).h + ROW_GAP;
  }
  return { at, w: cols * (CARD_W + COL_GAP * 0.5) - COL_GAP * 0.5, h: Math.max(...heights) - ROW_GAP, n: members.length };
}

const MODULE_MIN = 9; // apps with fewer models are one block
const MODULE_GAP = 120;

// The model most of a module points at: its name stands for the module in the overview.
function hubOf(ids, out, byId) {
  const inside = new Set(ids);
  const score = id => {
    let pointedAt = 0, linked = 0;
    for (const o of ids) if (o !== id && out.get(o)?.has(id)) pointedAt++;
    for (const t of out.get(id) || []) if (inside.has(t) && t !== id) linked++;
    return pointedAt * 10 + linked;
  };
  return [...ids].sort((a, b) => score(b) - score(a) || byId.get(a).name.localeCompare(byId.get(b).name))[0];
}

// One app: its modules, each laid out as a block, packed next to the modules they link to.
// Returns positions inside the app, its size and the modules (none when the app is one block).
function groupBlock(members, size, out, links) {
  if (members.length < MODULE_MIN) return { ...layeredBlock(members, size, out, links), mods: [] };
  const ids = members.map(e => e.id).sort();
  const inside = new Set(ids);
  const edges = new Map();
  for (const a of ids) for (const l of links.get(a) || []) {
    if (!inside.has(l.other) || a >= l.other) continue;
    const k = `${a}\u0000${l.other}`;
    edges.set(k, (edges.get(k) || 0) + 1);
  }
  const linked = new Set();
  for (const k of edges.keys()) for (const id of k.split('\u0000')) linked.add(id);
  let found = modules(ids.filter(id => linked.has(id)), edges);
  // Very large modules are split once more.
  found = found.flatMap(m => (m.length > 12 ? modules(m, new Map([...edges].filter(([k]) => { const [a, b] = k.split('\u0000'); return m.includes(a) && m.includes(b); })), 1.7) : [m]));
  const byId = new Map(members.map(e => [e.id, e]));
  const blocks = new Map();
  found.forEach((m, i) => blocks.set(`m${i}`, layeredBlock(m.map(id => byId.get(id)), size, out, links)));
  const loose = members.filter(e => !linked.has(e.id));
  if (loose.length) blocks.set('loose', looseBlock(loose, size));
  const moduleOf = new Map();
  for (const [k, b] of blocks) for (const id of b.at.keys()) moduleOf.set(id, k);
  const between = new Map();
  for (const [k, w] of edges) {
    const [a, b] = k.split('\u0000');
    const ma = moduleOf.get(a), mb = moduleOf.get(b);
    if (ma === mb) continue;
    const key = ma < mb ? `${ma}\u0000${mb}` : `${mb}\u0000${ma}`;
    between.set(key, (between.get(key) || 0) + w);
  }
  const weight = (a, b) => between.get(a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`) || 0;
  const placed = packBoxes([...blocks.keys()], k => blocks.get(k), weight, MODULE_GAP, { last: k => k === 'loose' });
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of placed.values()) { minX = Math.min(minX, r.x); minY = Math.min(minY, r.y); maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h); }
  const at = new Map();
  const mods = [];
  for (const [k, b] of blocks) {
    const r = placed.get(k);
    for (const [id, p] of b.at) at.set(id, { x: r.x - minX + p.x, y: r.y - minY + p.y });
    const ids = [...b.at.keys()];
    mods.push({ key: k, ids, loose: k === 'loose', hub: k === 'loose' ? null : hubOf(ids, out, byId) });
  }
  return { at, w: maxX - minX, h: maxY - minY, n: members.length, mods };
}

function atlasLayout(entities, relations, { detail = 'all', hidden = new Set() } = {}) {
  const list = entities.filter(e => !hidden.has(e.group));
  const byId = new Map(list.map(e => [e.id, e]));
  const size = new Map(list.map(e => [e.id, cardSize(e, detail)]));
  const out = new Map();
  const links = new Map(); // id → [{ other, mine, theirs }] port offsets, for lining cards up
  const link = (a, b, mine, theirs) => (links.get(a) || links.set(a, []).get(a)).push({ other: b, mine, theirs });
  for (const r of relations) {
    if (r.from === r.to || !LAYOUT_KINDS.has(r.kind) || !byId.has(r.from) || !byId.has(r.to)) continue;
    (out.get(r.from) || out.set(r.from, new Set()).get(r.from)).add(r.to);
    const ya = rowOffset(byId.get(r.from), r.fromField, detail), yb = rowOffset(byId.get(r.to), targetField(r, byId), detail);
    link(r.from, r.to, ya, yb);
    link(r.to, r.from, yb, ya);
  }
  const groups = new Map();
  for (const e of list) (groups.get(e.group) || groups.set(e.group, []).get(e.group)).push(e);

  // 1. Inside each group: modules of linked cards, each laid out in columns.
  const blocks = new Map();
  for (const [g, members] of groups) blocks.set(g, groupBlock(members, size, out, links));

  // 2. Groups: the most connected first, then each next to the groups it shares the most relations with.
  const weight = new Map();
  const groupOf = new Map(list.map(e => [e.id, e.group]));
  for (const r of relations) {
    const a = groupOf.get(r.from), b = groupOf.get(r.to);
    if (!a || !b || a === b || isQuiet(r)) continue;
    const k = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    weight.set(k, (weight.get(k) || 0) + 1);
  }
  const w = (a, b) => weight.get(a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`) || 0;
  const external = g => groups.get(g).every(e => e.kind === 'external');
  const padded = g => { const b = blocks.get(g); return { w: b.w + GROUP_PAD * 2, h: b.h + GROUP_PAD * 2, n: b.n }; };
  const placed = packBoxes([...groups.keys()], padded, w, GROUP_GAP, { last: external });

  const nodes = new Map();
  for (const e of list) {
    const r = placed.get(e.group), l = blocks.get(e.group).at.get(e.id), s = size.get(e.id);
    nodes.set(e.id, { x: Math.round(r.x + GROUP_PAD + l.x), y: Math.round(r.y + GROUP_PAD + l.y), w: s.w, h: s.h });
  }
  const regions = new Map([...placed].map(([g, r]) => [g, { x: r.x, y: r.y, w: r.w, h: r.h }]));
  // Modules: groups of linked models inside an app, for the overview.
  const mods = [];
  for (const [g, b] of blocks) for (const m of b.mods) mods.push({ id: `${g}\u0000${m.key}`, group: g, ids: m.ids, hub: m.hub, loose: m.loose });
  return { nodes, regions, modules: mods };
}

// Orbit: centre model, ring of direct neighbours (models it points at on the left, models pointing at it on the right),
// outer ring of their neighbours. Everything else is not placed.
function orbitLayout(center, entities, relations, { detail = 'all' } = {}) {
  const byId = new Map(entities.map(e => [e.id, e]));
  const out = new Set(), inn = new Set();
  for (const r of relations) {
    if (r.from === center && r.to !== center && byId.has(r.to)) out.add(r.to);
    if (r.to === center && r.from !== center && byId.has(r.from)) inn.add(r.from);
  }
  const first = [...new Set([...out, ...inn])];
  const second = new Map(); // id → the first-ring node it hangs from
  for (const r of relations) {
    for (const [a, b] of [[r.from, r.to], [r.to, r.from]]) {
      if (first.includes(a) && b !== center && !first.includes(b) && byId.has(b) && !second.has(b)) second.set(b, a);
    }
  }
  const nodes = new Map();
  const c = cardSize(byId.get(center), detail);
  nodes.set(center, { x: -c.w / 2, y: -c.h / 2, w: c.w, h: c.h, ring: 0 });
  // First ring: targets on the left half, sources on the right half; angle spacing by card height.
  const left = first.filter(id => out.has(id) && !inn.has(id)), both = first.filter(id => out.has(id) && inn.has(id)), right = first.filter(id => inn.has(id) && !out.has(id));
  const ring = [...left, ...both, ...right];
  const sizes = ring.map(id => cardSize(byId.get(id), detail));
  const circumference = sizes.reduce((s, z) => s + Math.max(z.h, 140) + 70, 0);
  const R1 = Math.max(460, c.h / 2 + 330, circumference / (2 * Math.PI) * 1.15);
  const angleOf = new Map();
  let acc = 0;
  ring.forEach((id, i) => {
    const step = (Math.max(sizes[i].h, 140) + 70) / circumference * Math.PI * 2;
    const a = Math.PI * 0.5 + acc + step / 2; // start at the top-left, go round counter-clockwise through the left
    acc += step;
    angleOf.set(id, a);
    const x = Math.cos(a) * R1 * 1.25, y = -Math.sin(a) * R1 * 0.85;
    nodes.set(id, { x: x - sizes[i].w / 2, y: y - sizes[i].h / 2, w: sizes[i].w, h: sizes[i].h, ring: 1 });
  });
  // Second ring: near the angle of the node they hang from, spread out evenly where they crowd.
  const R2 = R1 + 560;
  const outer = [...second.keys()].sort((a, b) => angleOf.get(second.get(a)) - angleOf.get(second.get(b)));
  const minStep = Math.min(Math.PI * 2 / Math.max(1, outer.length), 0.5);
  let prev = -Infinity;
  for (const id of outer) {
    let a = angleOf.get(second.get(id));
    if (a < prev + minStep) a = prev + minStep;
    prev = a;
    const z = cardSize(byId.get(id), detail);
    const x = Math.cos(a) * R2 * 1.25, y = -Math.sin(a) * R2 * 0.85;
    nodes.set(id, { x: x - z.w / 2, y: y - z.h / 2, w: z.w, h: z.h, ring: 2 });
  }
  return { nodes, first: ring, second: outer, r1: R1, r2: R2 };
}

// Lines for the relations between placed cards. Each route: { r, start: { x, y, side }, end: { x, y, side }, join, curve,
// box, pts }. A line leaves the source card on the side facing the target, at the row of its field, and enters the
// target at the row of the key it points at; cards stacked in one column are joined by a loop on their right.
// `join` is the shared point just outside the target where lines into the same row become one trunk.
function routeEdges(relations, pos, byId, { detail = 'all', only = null } = {}) {
  const routes = [];
  for (const r of relations) {
    if (only && !only(r)) continue;
    const a = pos.get(r.from), b = pos.get(r.to);
    if (!a || !b) continue;
    const ya = a.y + rowOffset(byId.get(r.from), r.fromField, detail);
    const yb = b.y + rowOffset(byId.get(r.to), targetField(r, byId), detail);
    if (r.from === r.to) {
      const x = a.x + a.w;
      routes.push({ r, start: { x, y: ya, side: 1 }, end: { x, y: yb, side: 1 }, join: null, self: true });
      continue;
    }
    const stacked = a.x < b.x + b.w + 60 && b.x < a.x + a.w + 60;
    const sa = stacked ? 1 : b.x + b.w / 2 > a.x + a.w / 2 ? 1 : -1;
    const sb = stacked ? 1 : -sa;
    routes.push({ r, start: { x: sa > 0 ? a.x + a.w : a.x, y: ya, side: sa }, end: { x: sb > 0 ? b.x + b.w : b.x, y: yb, side: sb }, join: null });
  }
  // Lines into the same row on the same side of a card, with the same end mark, share one trunk.
  const into = new Map();
  for (const rt of routes) {
    if (rt.self) continue;
    const k = `${rt.r.to}|${rt.end.side}|${Math.round(rt.end.y)}|${endClass(rt.r)}`;
    (into.get(k) || into.set(k, []).get(k)).push(rt);
  }
  for (const list of into.values()) {
    if (list.length < 2) continue;
    const e = list[0].end;
    const join = { x: e.x + e.side * TRUNK, y: e.y, count: list.length };
    for (const rt of list) rt.join = join;
  }
  for (const rt of routes) shape(rt);
  return routes;
}
// The mark a trunk ends with: lines that share a trunk share its mark (dashed lines already say "may be empty").
const endClass = r => (r.kind === 'm2m' ? 'many' : r.kind === 'inherit' || r.kind === 'extends' ? 'tri' : r.kind === 'fk' || r.kind === 'o2o' ? 'one' : 'arrow');

// The curve of one route (a cubic Bézier into the card, or into its trunk's join), its bounding box and a few points
// along it (for hit testing and for the light that flows along it).
function shape(rt) {
  const S = rt.start;
  const E = rt.join || rt.end;
  let c1, c2;
  if (rt.self) {
    c1 = { x: S.x + 90, y: S.y }; c2 = { x: E.x + 90, y: E.y };
  } else if (S.side === E.side && !rt.join && S.side === rt.end.side && Math.abs(S.x - E.x) < 200) {
    const bulge = 60 + Math.min(160, Math.abs(E.y - S.y) * 0.12);
    c1 = { x: S.x + S.side * bulge, y: S.y }; c2 = { x: E.x + E.side * bulge, y: E.y };
  } else {
    const dx = Math.max(36, Math.min(260, Math.abs(E.x - S.x) * 0.5));
    const endSide = rt.end.side;
    c1 = { x: S.x + S.side * dx, y: S.y };
    c2 = { x: E.x + endSide * Math.min(dx, rt.join ? Math.max(30, Math.abs(E.x - S.x) * 0.4) : dx), y: E.y };
  }
  rt.curve = [S, c1, c2, E];
  const pts = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16, u = 1 - t;
    pts.push({ x: u * u * u * S.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * E.x, y: u * u * u * S.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * E.y });
  }
  if (rt.join) pts.push({ x: rt.end.x, y: rt.end.y });
  rt.pts = pts;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of [...rt.curve, rt.end]) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
  rt.box = { x0: x0 - 30, y0: y0 - 30, x1: x1 + 30, y1: y1 + 30 };
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  rt.len = len;
  return rt;
}

// Links between groups (apps or schemas) for the overview: how many relations go from one group to another.
function groupLinks(relations, groupOf) {
  const out = new Map();
  for (const r of relations) {
    if (isQuiet(r)) continue;
    const a = groupOf.get(r.from), b = groupOf.get(r.to);
    if (!a || !b || a === b) continue;
    const k = `${a}\u0000${b}`;
    const l = out.get(k) || out.set(k, { from: a, to: b, count: 0 }).get(k);
    l.count++;
  }
  return [...out.values()];
}

// Shortest chain of relations between two models (either direction), as [{ rel, from, to }].
function relationPath(a, b, relations) {
  if (a === b) return [];
  const adj = new Map();
  for (const r of relations) {
    if (r.kind === 'view' || r.kind === 'extends' || r.kind === 'proxy') continue;
    (adj.get(r.from) || adj.set(r.from, []).get(r.from)).push({ rel: r, next: r.to, forward: true });
    (adj.get(r.to) || adj.set(r.to, []).get(r.to)).push({ rel: r, next: r.from, forward: false });
  }
  const prev = new Map([[a, null]]);
  const queue = [a];
  while (queue.length) {
    const cur = queue.shift();
    if (cur === b) break;
    for (const step of adj.get(cur) || []) if (!prev.has(step.next)) { prev.set(step.next, { from: cur, ...step }); queue.push(step.next); }
  }
  if (!prev.has(b)) return null;
  const path = [];
  for (let cur = b; prev.get(cur); cur = prev.get(cur).from) path.unshift({ rel: prev.get(cur).rel, from: prev.get(cur).from, to: cur, forward: prev.get(cur).forward });
  return path;
}

module.exports = {
  atlasLayout, orbitLayout, routeEdges, groupLinks, relationPath, cardSize, visibleFields, orderedFields, rowOffset, placeColumn, modules, packBoxes, isQuiet, endClass,
  CARD_W, HEAD_H, ROW_H, FOOT_H, TRUNK,
};
