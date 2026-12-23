const test = require('node:test');
const assert = require('node:assert/strict');
const { findTables, matchText, squeeze } = require('../src/renderer/models/find');

const t = (name, table = null, extra = {}) => ({ name, table, ...extra });
const names = r => r.list.map(x => x.item.name);

test('separators and case do not matter: spaces, underscores, dashes and dots are skipped', () => {
  assert.deepEqual(squeeze('Vehicle_App.Part-Master x').out, 'vehicleapppartmasterx');
  for (const q of ['VehicleMaster', 'vehicle master', 'vehicle_master', 'VEHICLE-MASTER']) {
    assert.deepEqual(names(findTables(q, [t('VehicleMaster', 'vehicle_app_vehiclemaster'), t('Vehicle')])), ['VehicleMaster'], q);
  }
});

test('ranking: whole name, then the start of a name, then the start of a word, then anywhere, then letters in order', () => {
  const items = [t('OrderItem'), t('ReOrdering'), t('PaidOrder'), t('Order'), t('Border'), t('OverDraft')];
  assert.deepEqual(names(findTables('order', items)), ['Order', 'OrderItem', 'ReOrdering', 'PaidOrder', 'Border'], 'camelCase words count as words; earlier first');
  const a = matchText('order', 'Order').score, b = matchText('order', 'OrderItem').score, c = matchText('order', 'PaidOrder').score;
  const d = matchText('order', 'Border').score, e = matchText('od', 'OverDraft').score;
  assert.ok(a === 4000 && a > b && b > c && c > d && d > e, `${a} > ${b} > ${c} > ${d} > ${e}`);
  assert.ok(e > 0 && e <= 1500, 'letters in order score below every match in one piece');
});

test('the table name is searched too, and the better of the two counts', () => {
  const items = [t('Product', 'shop_products'), t('Order', 'shop_order'), t('Tag', 'shop_tag')];
  assert.deepEqual(names(findTables('shop_order', items)), ['Order']);
  const r = findTables('shop', items);
  assert.equal(r.total, 3);
  assert.deepEqual(r.list.map(x => x.marks.table), [[[0, 4]], [[0, 4]], [[0, 4]]]);
  assert.deepEqual(names(r), ['Tag', 'Order', 'Product'], 'equal scores: shorter name first');
});

test('marks cover the matched letters in the original text, separators inside included', () => {
  assert.deepEqual(matchText('partmaster', 'vehicle_part_master').marks, [[8, 19]]);
  assert.deepEqual(matchText('vm', 'VehicleMaster').marks, [[0, 1], [7, 8]]);
  assert.deepEqual(matchText('vehi', 'VehicleMaster').marks, [[0, 4]]);
  const r = findTables('item', [t('OrderItem', 'shop_orderitem')]);
  assert.deepEqual(r.list[0].marks, { name: [[5, 9]], table: [[10, 14]] });
});

test('scattered letters are not suggested; nothing typed finds nothing', () => {
  assert.equal(matchText('ab', 'Category'), null);
  assert.equal(matchText('xyz', 'Order'), null);
  assert.equal(matchText('aeiu', 'xxaxxxxxxxxexxxxxxxxxixxxxxxxxxxxu'), null, 'far apart and inside words');
  assert.ok(matchText('aeiu', 'xx_a_xxxxxxx_e_xxxxxxxxx_i_xxxxxxxxx_u'), 'far apart but each starts a word');
  assert.deepEqual(findTables('   ', [t('Order')]), { total: 0, list: [] });
  assert.deepEqual(findTables('_-.', [t('Order')]), { total: 0, list: [] });
});

test('limit keeps the best and still counts every match; missing tables and names are fine', () => {
  const items = Array.from({ length: 80 }, (_, i) => t(`Report${String(i).padStart(2, '0')}`, null));
  const r = findTables('report', items, { limit: 12 });
  assert.equal(r.total, 80);
  assert.equal(r.list.length, 12);
  assert.equal(r.list[0].item.name, 'Report00');
  assert.deepEqual(names(findTables('x', [t(null), t(undefined, 'x_table'), t('Abstract', null)])), [undefined]);
});
