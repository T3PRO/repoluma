const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const Papa = require('papaparse');
const { kindOf, profileColumn, profileTable, relateTables, describeColumn, luhn } = require('../src/docs/profile');
const { readWorkbook, readCsv, tablesOf, isHeader, decodeText, pageRows } = require('../src/docs/sheet');

const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', name));

test('cells are read the way a person reads them', () => {
  assert.deepEqual(kindOf('1,200'), ['integer', 1200]);
  assert.deepEqual(kindOf('-3.5e2'), ['decimal', -350]);
  assert.equal(kindOf('12.5%')[0], 'percent');
  assert.equal(kindOf('₹ 1,499.00')[0], 'money');
  assert.equal(kindOf('N/A')[0], 'null');
  assert.equal(kindOf('yes')[0], 'boolean');
  assert.equal(kindOf('2024-03-01')[0], 'date');
  assert.equal(kindOf('2024-03-01 14:05:00')[0], 'datetime');
  assert.deepEqual(kindOf('13/02/2024').slice(0, 1), ['date']);
  assert.equal(kindOf('13/02/2024')[2], 'dmy');
  assert.equal(kindOf('5 Jan 2024')[0], 'date');
  assert.equal(kindOf('a@b.io')[0], 'email');
  assert.equal(kindOf('https://x.io/a')[0], 'url');
  assert.equal(kindOf('123e4567-e89b-12d3-a456-426614174000')[0], 'uuid');
  assert.equal(kindOf(new Date(Date.UTC(2024, 0, 2)))[0], 'date');
  assert.ok(luhn('4111111111111111') && !luhn('4111111111111112'));
});

test('a column profile: type, completeness, statistics, outliers and notes', () => {
  const c = profileColumn(['12', '15', '1,200', '', 'N/A', '18', '20', '22', '25', '30', '99999'], { name: 'amount' });
  assert.equal(c.type, 'integer');
  assert.equal(c.empty, 2);
  assert.equal(c.stats.min, 12);
  assert.equal(c.stats.max, 99999);
  assert.equal(c.stats.median, 22);
  assert.ok(c.flags.some(f => /outlier/.test(f.text)));
  assert.ok(c.flags.some(f => /"N\/A"/.test(f.text)), 'missing-value markers are named');
  assert.match(describeColumn(c, 'Sales'), /Column "amount" in Sales: Whole number\. 9 filled, 2 empty/);
  const cat = profileColumn(['Open', 'Closed', 'Open', 'open', 'Pending', 'Open', 'Closed', 'Open'], { name: 'status' });
  assert.equal(cat.type, 'category');
  assert.ok(cat.flags.some(f => /different ways/.test(f.text)));
  const mixed = profileColumn(['1', '2', 'three', 'four', 'five'], { name: 'x' });
  assert.equal(mixed.type, 'mixed');
  const bool = profileColumn([0, 1, 1, 0], { name: 'flag' });
  assert.equal(bool.type, 'boolean');
  assert.equal(profileColumn([0, 0, 0], { name: 'n' }).type, 'integer', 'all zeros is a number, not yes/no');
});

test('possible personal data is found from values first, then from the column name', () => {
  assert.equal(profileColumn(['a@x.io', 'b@y.com'], { name: 'contact' }).pii, 'Email addresses');
  assert.equal(profileColumn(['9876543210', '9123456780', '8123456789'], { name: 'mobile_no' }).pii, 'Phone numbers');
  assert.equal(profileColumn(['ABCDE1234F', 'PQRSX9876Z'], { name: 'id' }).pii, 'PAN numbers');
  assert.equal(profileColumn(['4111111111111111', '5500005555555559'], { name: 'x' }).pii, 'Card numbers');
  assert.equal(profileColumn(['72000', '91000'], { name: 'salary' }).pii, 'Personal data? (salary)');
  assert.equal(profileColumn(['red', 'blue'], { name: 'colour' }).pii, null);
});

test('table quality, duplicate rows, keys between tables and numbers that move together', () => {
  const orders = { id: 'o', name: 'Orders', header: ['order_id', 'customer_id', 'qty', 'total'], rows: [[1, 10, 2, 20], [2, 11, 1, 10], [3, 10, 5, 50], [4, 12, 3, 30], [5, 11, 4, 40], [6, 10, 1, 10], [7, 12, 2, 21], [8, 11, 6, 61], [9, 10, 7, 70], [9, 10, 7, 70]] };
  const customers = { id: 'c', name: 'Customers', header: ['id', 'name'], rows: [[10, 'A'], [11, 'B'], [12, 'C'], [13, 'D']] };
  for (const t of [orders, customers]) t.profile = profileTable(t.header, t.rows);
  assert.equal(orders.profile.duplicates, 1);
  assert.ok(orders.profile.quality.score < 100 && orders.profile.quality.notes.some(n => /duplicate/.test(n)));
  const links = relateTables([orders, customers]);
  assert.deepEqual(links.find(l => l.kind === 'key'), { from: 'o/1', to: 'c/0', kind: 'key', score: 1.5, reason: '100% of customer_id values are id values in Customers' });
  assert.match(links.find(l => l.kind === 'correlation').reason, /qty and total rise together/);
});

test('sheets split into tables at blank rows; titles and header rows are found', () => {
  const rows = [['Summary report', null], ['Region', 'Sales'], ['West', 1200], ['North', 900], [null, null], [null, null], ['Total sales', 12345], [null, null], [null, null], ['Notes'], ['Target', 'Owner'], ['Grow', 'Asha'], ['Cut', 'Ravi']];
  const { tables, notes } = tablesOf(rows, 'S');
  assert.deepEqual(tables.map(t => [t.title, t.header.join('|'), t.rows.length]), [['Summary report', 'Region|Sales', 2], ['Notes', 'Target|Owner', 2]]);
  assert.deepEqual(notes, ['Total sales: 12345'], 'a one-row block is a note');
  assert.ok(isHeader(['id', 'name'], [1, 'x']) && !isHeader([1, 2], [3, 4]));
  const noHeader = tablesOf([[1, 2], [3, 4], [5, 6]], 'N').tables[0];
  assert.deepEqual(noHeader.header, ['Column A', 'Column B']);
});

test('a workbook becomes sheets, tables and typed columns, linked by keys and formulas', () => {
  const r = readWorkbook(fixture('sales.xlsx'), XLSX, 'sales.xlsx');
  assert.equal(r.meta.title, 'Sales 2025');
  assert.equal(r.meta.sheets, 3);
  const ids = r.nodes.map(n => n.id);
  assert.ok(['customers', 'orders', 'orders/order-date', 'summary/summary-report', 'summary/notes'].every(id => ids.includes(id)));
  const date = r.nodes.find(n => n.id === 'orders/order-date');
  assert.equal(date.kind, 'column');
  assert.equal(date.profile.type, 'date');
  assert.equal(r.nodes.find(n => n.id === 'customers/email').profile.pii, 'Email addresses');
  assert.ok(r.links.some(l => l.from === 'orders/customer-id' && l.to === 'customers/id'));
  assert.ok(r.links.some(l => l.kind === 'formula' && l.from === 'summary' && l.to === 'orders'));
  assert.equal(r.tables.length, 4);
});

test('a CSV file: delimiter, encoding, header and paging, sorting and filtering of rows', () => {
  const r = readCsv(fixture('people.csv'), Papa, 'people.csv');
  assert.deepEqual([r.meta.delimiter, r.meta.encoding, r.meta.rows, r.meta.columns], [';', 'UTF-8', 5, 5]);
  assert.deepEqual(r.nodes.map(n => n.id), ['#root', 'id', 'name', 'joined', 'salary', 'phone']);
  assert.equal(r.nodes[0].quality.notes[0], '1 duplicate row');
  const t = r.tables[0];
  const sorted = pageRows(t, { sort: { col: 3, desc: true }, limit: 2 });
  assert.deepEqual(sorted.rows.map(x => x.cells[3]), ['91000', '91000']);
  const found = pageRows(t, { filter: 'mei' });
  assert.deepEqual([found.total, found.all, found.rows[0].n], [1, 5, 3]);
  assert.equal(decodeText(Buffer.from([0x63, 0x61, 0x66, 0xe9])).text, 'café', 'Windows-1252 when UTF-8 fails');
});
