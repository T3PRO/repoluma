const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/renderer/models/layout');

const field = (name, extra = {}) => ({ name, type: 'CharField', ...extra });
const model = (app, name, fields, extra = {}) => ({ id: `${app}.${name}`, name, group: app, app, table: `${app}_${name.toLowerCase()}`, kind: 'model', fields, ...extra });
const fk = (from, to, fromField, extra = {}) => ({ id: `${from}.${fromField}`, from, to, fromField, toField: null, kind: 'fk', ...extra });
const overlap = (a, b) => !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);

test('fields: key first, then relations, then own fields, inherited ones last; KEYS keeps the same order', () => {
  const e = model('a', 'Part', [
    field('created_at', { inherited: 'Audit' }), field('created_by', { inherited: 'Audit', target: 'a.User', rel: 'fk' }),
    field('name'), field('id', { pk: true }), field('maker', { target: 'a.Maker', rel: 'fk' }), field('code', { unique: true }),
  ]);
  assert.deepEqual(L.orderedFields(e).map(f => f.name), ['id', 'maker', 'name', 'code', 'created_by', 'created_at']);
  assert.deepEqual(L.visibleFields(e, 'keys').map(f => f.name), ['id', 'maker', 'code', 'created_by']);
  assert.deepEqual(L.visibleFields(e, 'names'), []);
  assert.equal(L.rowOffset(e, 'id', 'all'), L.HEAD_H + L.ROW_H / 2, 'the key is the first row');
  assert.equal(L.rowOffset(e, 'nope', 'all'), L.HEAD_H / 2, 'an unknown field points at the header');
});

test('placeColumn: cards stay in order with their gap, as close as possible to where they want to be', () => {
  assert.deepEqual(L.placeColumn([100, 100], [0, 500], 30), [0, 500], 'room enough: each where it wants');
  assert.deepEqual(L.placeColumn([100, 100], [200, 200], 30), [135, 265], 'both want one place: they share it evenly');
  const tops = L.placeColumn([50, 80, 60], [10, -40, 300], 20);
  assert.ok(tops[1] >= tops[0] + 50 + 20 && tops[2] >= tops[1] + 80 + 20, 'order and gaps are kept');
});

test('modules: tightly linked groups are found, the same way every time', () => {
  const ids = ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4'];
  const edges = new Map();
  const link = (a, b) => edges.set(a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`, 1);
  for (const g of ['a', 'b']) for (let i = 1; i <= 4; i++) for (let j = i + 1; j <= 4; j++) link(`${g}${i}`, `${g}${j}`);
  link('a1', 'b1');
  const found = L.modules(ids, edges).map(m => [...m].sort()).sort();
  assert.deepEqual(found, [['a1', 'a2', 'a3', 'a4'], ['b1', 'b2', 'b3', 'b4']]);
  assert.deepEqual(L.modules(ids, edges).map(m => [...m].sort()).sort(), found, 'deterministic');
});

// An app of 13 models: two hubs with their satellites, and two models without relations.
function twoHubs() {
  const pk = field('id', { pk: true, type: 'BigAutoField' });
  const entities = [model('shop', 'Part', [pk]), model('shop', 'Vehicle', [pk]), model('shop', 'Lonely', [pk]), model('shop', 'Alone', [pk])];
  const relations = [];
  for (const [hub, sats] of [['Part', ['PartPrice', 'PartImage', 'PartAlias', 'PartNote', 'PartStock']], ['Vehicle', ['VehicleTrim', 'VehicleColor', 'VehicleNote', 'VehicleStatus']]]) {
    for (const s of sats) {
      entities.push(model('shop', s, [pk, field(hub.toLowerCase(), { target: `shop.${hub}`, rel: 'fk' }), field('label')]));
      relations.push(fk(`shop.${s}`, `shop.${hub}`, hub.toLowerCase()));
    }
  }
  entities.find(e => e.name === 'VehicleTrim').fields.push(field('part', { target: 'shop.Part', rel: 'fk' }));
  relations.push(fk('shop.VehicleTrim', 'shop.Part', 'part'));
  return { entities, relations };
}

test('atlas: a large app is split into modules around its hubs; nothing overlaps; models point left', () => {
  const { entities, relations } = twoHubs();
  const out = L.atlasLayout(entities, relations, { detail: 'all' });
  const rects = [...out.nodes.values()];
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) assert.ok(!overlap(rects[i], rects[j]), 'cards never overlap');
  const mods = out.modules;
  const linked = mods.filter(m => !m.loose);
  assert.deepEqual(linked.map(m => m.hub).sort(), ['shop.Part', 'shop.Vehicle'], 'each module is named after its hub');
  assert.deepEqual(mods.find(m => m.loose).ids.sort(), ['shop.Alone', 'shop.Lonely'], 'models without relations sit together');
  const of = id => mods.find(m => m.ids.includes(id));
  assert.equal(of('shop.PartPrice'), of('shop.Part'));
  assert.equal(of('shop.VehicleColor'), of('shop.Vehicle'));
  const box = m => { const ps = m.ids.map(id => out.nodes.get(id)); const x = Math.min(...ps.map(p => p.x)), y = Math.min(...ps.map(p => p.y)); return { x, y, w: Math.max(...ps.map(p => p.x + p.w)) - x, h: Math.max(...ps.map(p => p.y + p.h)) - y }; };
  for (let i = 0; i < mods.length; i++) for (let j = i + 1; j < mods.length; j++) assert.ok(!overlap(box(mods[i]), box(mods[j])), 'modules do not overlap');
  for (const r of relations) assert.ok(out.nodes.get(r.to).x < out.nodes.get(r.from).x || of(r.to) !== of(r.from), 'inside a module, a referenced model sits left of the models that point at it');
  assert.deepEqual(L.atlasLayout(entities, relations, { detail: 'all' }).nodes, out.nodes, 'the same schema always gives the same picture');
  // Small apps stay one block.
  const small = L.atlasLayout(entities.slice(0, 6), relations, { detail: 'all' });
  assert.deepEqual(small.modules, []);
});

test('routes: from the field row to the key row; lines into one key share a trunk outside the card', () => {
  const { entities, relations } = twoHubs();
  const byId = new Map(entities.map(e => [e.id, e]));
  const out = L.atlasLayout(entities, relations, { detail: 'all' });
  const routes = L.routeEdges(relations, out.nodes, byId, { detail: 'all' });
  assert.equal(routes.length, relations.length);
  const into = routes.filter(rt => rt.r.to === 'shop.Part');
  const part = out.nodes.get('shop.Part');
  const keyRow = part.y + L.HEAD_H + L.ROW_H / 2;
  for (const rt of into) {
    assert.equal(rt.end.y, keyRow, 'lines enter at the key row');
    const src = out.nodes.get(rt.r.from);
    assert.equal(rt.start.y, src.y + L.rowOffset(byId.get(rt.r.from), rt.r.fromField, 'all'), 'lines leave at their field row');
    assert.equal(rt.curve[0], rt.start);
  }
  const sameSide = into.filter(rt => rt.end.side === into[0].end.side);
  assert.ok(sameSide.length >= 3, 'the hub has several lines on one side');
  assert.ok(sameSide.every(rt => rt.join === sameSide[0].join), 'one trunk per key row and side');
  const j = sameSide[0].join;
  assert.equal(j.x, sameSide[0].end.x + sameSide[0].end.side * L.TRUNK, 'the trunk starts just outside the card');
  assert.equal(sameSide[0].curve[3], j, 'each line ends where the trunk starts');
  const lone = L.routeEdges([relations[0]], out.nodes, byId, { detail: 'all' })[0];
  assert.equal(lone.join, null, 'a single line needs no trunk');
  assert.deepEqual(lone.curve[3], lone.end);
  for (const rt of routes) assert.ok(rt.box.x0 < rt.box.x1 && rt.pts.length > 10 && rt.len > 0);
  // A model that points at itself: a loop on its right side.
  const self = L.routeEdges([fk('shop.Part', 'shop.Part', 'id')], out.nodes, byId)[0];
  assert.equal(self.self, true);
  assert.equal(self.start.x, part.x + part.w);
});

test('overview links count relations between apps, without abstract parents', () => {
  const groupOf = new Map([['a.X', 'a'], ['a.Y', 'a'], ['b.Z', 'b']]);
  const links = L.groupLinks([fk('a.X', 'b.Z', 'z'), fk('a.Y', 'b.Z', 'z'), fk('a.X', 'a.Y', 'y'), { id: 'e', from: 'b.Z', to: 'a.X', kind: 'extends' }], groupOf);
  assert.deepEqual(links, [{ from: 'a', to: 'b', count: 2 }]);
  assert.ok(L.isQuiet({ kind: 'extends' }) && L.isQuiet({ kind: 'proxy' }) && !L.isQuiet({ kind: 'fk' }));
});
