// Bounded, deterministic layouts shared by the SVG and optional 3D views.
const MAX_VISIBLE = 250;

function visibleTree(nodes, { rootId = '#root', depth = 2, collapsed = new Set(), expanded = new Set(), limit = MAX_VISIBLE } = {}) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const children = new Map(nodes.map(n => [n.id, []]));
  for (const n of nodes) children.get(n.parentId)?.push(n.id);
  if (!byId.has(rootId)) return { nodes: [], links: [], children, total: 0, hidden: 0 };
  const all = [rootId];
  for (let i = 0; i < all.length; i++) all.push(...children.get(all[i]));
  const queue = [{ id: rootId, level: 0 }];
  const visible = [];
  // ponytail: cap rendered nodes at 250; drill into a branch to explore larger documents.
  for (let i = 0; i < queue.length && visible.length < limit; i++) {
    const { id, level } = queue[i];
    visible.push({ ...byId.get(id), level, childCount: children.get(id).length });
    if (!collapsed.has(id) && (level < depth || expanded.has(id))) {
      for (const child of children.get(id)) queue.push({ id: child, level: level + 1 });
    }
  }
  const ids = new Set(visible.map(n => n.id));
  const links = visible.filter(n => ids.has(n.parentId)).map(n => ({ source: n.parentId, target: n.id }));
  return { nodes: visible, links, children, total: all.length, hidden: all.length - visible.length };
}

// Left-to-right document map. Cards are 216 x 72 around each point, so the scene starts at (-125, -50).
function layoutTree(tree) {
  const byId = new Map(tree.nodes.map(n => [n.id, { ...n }]));
  const children = new Map(tree.nodes.map(n => [n.id, []]));
  for (const n of tree.nodes) children.get(n.parentId)?.push(n.id);
  let leaf = 0;
  function place(id) {
    const cs = children.get(id);
    const p = byId.get(id);
    if (!cs.length) p.slot = leaf++;
    else {
      for (const child of cs) place(child);
      p.slot = (byId.get(cs[0]).slot + byId.get(cs[cs.length - 1]).slot) / 2;
    }
  }
  if (tree.nodes.length) place(tree.nodes[0].id);
  const maxLevel = Math.max(0, ...tree.nodes.map(n => n.level));
  const placed = tree.nodes.map(n => {
    const p = byId.get(n.id);
    return { ...p, x: n.level * 300, y: p.slot * 110 };
  });
  return { nodes: placed, links: tree.links, minX: -125, minY: -50, width: maxLevel * 300 + 250, height: Math.max(0, leaf - 1) * 110 + 120 };
}

// Stable 0..1 value per id (FNV-1a), so the hand-placed look of a constellation never changes between renders.
function hash01(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100003) / 100003;
}

const SKY = { step: 150, chord: 140, stagger: 46, gap: 200, halfWidth: 130, jitter: 12 };

// Skill-tree sky: every top-level branch becomes a constellation that fans upward from its base star,
// and the constellations stand side by side on one baseline (y = 0), like a row of skills.
function layoutSky(tree) {
  const root = tree.nodes[0];
  if (!root) return { nodes: [], links: [], skills: [], minX: 0, minY: 0, width: 0, height: 0 };
  const byId = new Map(tree.nodes.map(n => [n.id, n]));
  const kids = new Map(tree.nodes.map(n => [n.id, []]));
  for (const n of tree.nodes) kids.get(n.parentId)?.push(n.id);
  const bases = !root.parentId && kids.get(root.id).length ? kids.get(root.id) : [root.id]; // the true root is the sky, not a star

  const leaves = new Map();
  const countLeaves = id => {
    const cs = kids.get(id);
    const v = cs.length ? cs.reduce((sum, c) => sum + countLeaves(c), 0) : 1;
    leaves.set(id, v);
    return v;
  };

  const stars = [];
  const skills = [];
  let cursor = 0;
  for (const baseId of bases) {
    const total = countLeaves(baseId);
    const span = Math.min(Math.PI * 0.82, (Math.PI / 180) * (26 + 17 * (total - 1)));
    const local = [];
    const assign = (id, depth, a0, a1) => {
      local.push({ id, depth, angle: (a0 + a1) / 2 });
      let a = a0;
      for (const c of kids.get(id)) {
        const w = ((a1 - a0) * leaves.get(c)) / leaves.get(id);
        assign(c, depth + 1, a, a + w);
        a += w;
      }
    };
    assign(baseId, 0, -span / 2, span / 2);

    // One radius per ring, large enough that neighbours on the ring keep a minimum chord apart.
    const maxDepth = Math.max(...local.map(s => s.depth));
    const radius = [0];
    const parity = new Map();
    for (let d = 1; d <= maxDepth; d++) {
      const ring = local.filter(s => s.depth === d).sort((a, b) => a.angle - b.angle);
      ring.forEach((s, i) => parity.set(s.id, i % 2));
      let gap = Infinity;
      for (let i = 1; i < ring.length; i++) gap = Math.min(gap, ring[i].angle - ring[i - 1].angle);
      const spread = gap < Infinity && gap > 0 ? SKY.chord / (2 * Math.sin(Math.min(gap, Math.PI) / 2)) : 0;
      radius[d] = Math.max(radius[d - 1] + SKY.step * (d === 1 ? 1 : 0.92), spread);
    }

    const pos = local.map(s => {
      if (!s.depth) return { ...s, x: 0, y: 0, labelUp: false };
      const h = hash01(s.id);
      const r = radius[s.depth] + (parity.get(s.id) ? SKY.stagger : 0) + (h - 0.5) * 2 * SKY.jitter;
      const angle = s.angle + (hash01(`${s.id}~`) - 0.5) * 0.06;
      return { ...s, x: r * Math.sin(angle), y: -r * Math.cos(angle), labelUp: !!parity.get(s.id) };
    });
    const minX = Math.min(-SKY.halfWidth, ...pos.map(p => p.x - 70));
    const maxX = Math.max(SKY.halfWidth, ...pos.map(p => p.x + 70));
    const top = Math.min(0, ...pos.map(p => p.y));
    const offset = cursor - minX;
    for (const p of pos) stars.push({ ...byId.get(p.id), x: p.x + offset, y: p.y, depth: p.depth, base: baseId, labelUp: p.labelUp });
    skills.push({ id: baseId, title: byId.get(baseId).title, x: offset, left: minX + offset, right: maxX + offset, top });
    cursor = offset + maxX + SKY.gap;
  }
  const drawn = new Set(stars.map(s => s.id));
  const links = tree.links.filter(l => drawn.has(l.source) && drawn.has(l.target));
  const minX = skills[0].left;
  const minY = Math.min(...skills.map(s => s.top)) - 90;
  const maxY = 150;
  return { nodes: stars, links, skills, minX, minY, width: skills[skills.length - 1].right - minX, height: maxY - minY };
}

module.exports = { MAX_VISIBLE, SKY, visibleTree, layoutTree, layoutSky, hash01 };
