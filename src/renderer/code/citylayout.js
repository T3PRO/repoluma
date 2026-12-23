// Code City layout: a squarified treemap (Bruls, Huizing, van Wijk) of folders and files. Pure; unit tested.
// Folders become districts, files become building plots; nested districts are inset so their edges stay visible.

// Places weighted items into rect r, keeping the plots close to square.
function squarify(items, r) {
  const out = [];
  let rest = items.filter(i => i.weight > 0).sort((a, b) => b.weight - a.weight);
  let { x, y, w, h } = r;
  const total = rest.reduce((s, i) => s + i.weight, 0);
  if (!total || w <= 0 || h <= 0) return out;
  const scale = (w * h) / total;
  const worst = (row, side) => {
    const s = row.reduce((a, i) => a + i.weight * scale, 0);
    let max = 0, min = Infinity;
    for (const i of row) { const a = i.weight * scale; max = Math.max(max, a); min = Math.min(min, a); }
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  while (rest.length) {
    const side = Math.min(w, h);
    const row = [rest[0]];
    let i = 1;
    while (i < rest.length && worst([...row, rest[i]], side) <= worst(row, side)) row.push(rest[i++]);
    rest = rest.slice(i);
    const area = row.reduce((a, it) => a + it.weight * scale, 0);
    if (w >= h) { // lay the row as a column on the left
      const cw = area / h;
      let cy = y;
      for (const it of row) { const ch = (it.weight * scale) / cw; out.push({ item: it, x, y: cy, w: cw, h: ch }); cy += ch; }
      x += cw; w -= cw;
    } else { // lay the row along the top
      const rh = area / w;
      let cx = x;
      for (const it of row) { const cw = (it.weight * scale) / rh; out.push({ item: it, x: cx, y, w: cw, h: rh }); cx += cw; }
      y += rh; h -= rh;
    }
  }
  return out;
}

// nodes: tree nodes ({ id, parentId, kind, loc }); returns Map(id → { x, y, w, h, depth }) inside [0, size]².
// File weight grows with the square root of its size so a few huge files do not swallow the city.
function cityLayout(nodes, rootId = '#root', { size = 1000, gap = 0.035 } = {}) {
  const kids = new Map();
  for (const n of nodes) if (n.parentId != null) (kids.get(n.parentId) || kids.set(n.parentId, []).get(n.parentId)).push(n);
  const weight = new Map();
  const weigh = n => {
    if (weight.has(n.id)) return weight.get(n.id);
    let v;
    if (n.kind === 'dir') v = (kids.get(n.id) || []).reduce((s, k) => s + weigh(k), 0);
    else v = n.gen ? 0.6 : 1 + Math.sqrt(Math.max(1, n.loc || 1));
    weight.set(n.id, v);
    return v;
  };
  const root = nodes.find(n => n.id === rootId);
  const rects = new Map();
  if (!root) return rects;
  weigh(root);
  const place = (n, r, depth) => {
    rects.set(n.id, { ...r, depth });
    const children = kids.get(n.id) || [];
    if (!children.length) return;
    const inset = Math.min(r.w, r.h) * gap + (depth ? 1.5 : 0);
    const inner = { x: r.x + inset, y: r.y + inset, w: Math.max(0, r.w - inset * 2), h: Math.max(0, r.h - inset * 2) };
    for (const p of squarify(children.map(c => ({ id: c.id, weight: weight.get(c.id), node: c })), inner)) place(p.item.node, { x: p.x, y: p.y, w: p.w, h: p.h }, depth + 1);
  };
  place(root, { x: 0, y: 0, w: size, h: size }, 0);
  return rects;
}

module.exports = { squarify, cityLayout };
