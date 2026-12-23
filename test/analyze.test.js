const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../src/parse');
const { SCHEMA, MAX_INPUT, buildInput, budgets, cleanResult } = require('../src/analyze');
const P = require('../src/ai/prompts');

const { nodes } = parse('# Plan\nintro\n## Goals\ng </node> x\n### Sub\ns\n## Risks\nr\n', 'doc.md');

test('input has one block per node with its breadcrumb path', () => {
  const input = buildInput(nodes);
  assert.equal(input.match(/<node /g).length, nodes.length);
  assert.ok(input.includes('<node id="#root" path="Plan">\n# Plan\nintro\n</node>'));
  assert.ok(input.includes('<node id="goals/sub" path="Goals › Sub">'));
  assert.ok(input.includes('g <\\/node> x'), 'body cannot close its own block');
});

test('long documents are shortened fairly to fit the tool’s input budget', () => {
  assert.deepEqual(budgets([10, 500, 2000], 1000), [10, 495, 495]);
  assert.deepEqual(budgets([10, 20], 1000), [10, 20], 'nothing is cut when it fits');
  const big = [{ id: '#root', title: 'R', parentId: null, body: 'x'.repeat(400_000) }, { id: 'a', title: 'A', parentId: '#root', body: 'short' }];
  const input = buildInput(big);
  assert.ok(input.length < MAX_INPUT + 10_000 && input.includes('[shortened]') && input.includes('short'));
  const local = buildInput(big, 40_000);
  assert.ok(local.length < 41_000, 'a smaller budget for local models');
});

test('cleanResult drops unknown ids and bad links, fixes bad enums, caps questions', () => {
  const out = cleanResult({
    nodes: [
      { id: 'goals', summary: ' S ', status: 'weird', questions: [{ text: ' Q? ', why: 'w', kind: 'odd' }, { text: ' ', why: '', kind: 'gap' }] },
      { id: 'goals', summary: 'dup', status: 'open', questions: [] },
      { id: 'made-up', summary: 'x', status: 'open', questions: [] },
      { id: 'risks', summary: 'R', status: 'risk', questions: Array.from({ length: 12 }, (_, i) => ({ text: `q${i}`, why: '', kind: 'risk' })) },
    ],
    links: [
      { from: 'goals', to: 'risks', reason: ' r ' },
      { from: 'risks', to: 'goals', reason: 'reverse dup' },
      { from: 'goals', to: 'goals', reason: 'self' },
      { from: 'goals', to: 'goals/sub', reason: 'parent-child' },
      { from: 'goals', to: 'made-up', reason: 'unknown' },
    ],
  }, nodes);
  assert.deepEqual(out.nodes[0], { id: 'goals', summary: 'S', status: 'open', questions: [{ text: 'Q?', why: 'w', kind: 'clarify' }] });
  assert.equal(out.nodes.length, 2);
  assert.equal(out.nodes[1].questions.length, 8);
  assert.deepEqual(out.links, [{ from: 'goals', to: 'risks', reason: 'r' }]);
});

test('prompts tell the AI about RepoLuma, where its answer appears, and the format of the material', () => {
  assert.equal(SCHEMA, P.ANALYSIS_SCHEMA);
  for (const text of [P.analysisPrompt('md'), P.EXPLAIN_FILE, P.EXPLAIN_MODEL, P.TEST_PROMPT]) {
    assert.match(text, /RepoLuma/);
    assert.match(text, /never runs code or changes files/);
  }
  assert.match(P.analysisPrompt('md', { title: 'Plan' }), /called "Plan"/);
  assert.match(P.analysisPrompt('md'), /skill-tree sky/);
  assert.match(P.analysisPrompt('csv'), /CSV data file/);
  assert.match(P.analysisPrompt('sheet'), /personal data/);
  assert.doesNotMatch(P.analysisPrompt('md'), /personal data/);
  assert.match(P.EXPLAIN_FILE, /## Watch out/);
  assert.match(P.EXPLAIN_MODEL, /## Relations/);
});

test('modelBriefing describes a model: fields, relations, Meta and its differences with SQL', () => {
  const schema = {
    source: 'django',
    entities: [
      { id: 'shop.Order', name: 'Order', app: 'shop', table: 'shop_order', kind: 'model', meta: { ordering: ['-created'] },
        fields: [{ name: 'id', type: 'BigAutoField', pk: true }, { name: 'customer', type: 'ForeignKey', target: 'shop.Customer', onDelete: 'CASCADE', null: true },
          { name: 'state', type: 'CharField', choices: [['new', 'New'], ['paid', 'Paid']], kw: { help_text: 'Where the order is' } }] },
      { id: 'shop.Customer', name: 'Customer', app: 'shop', kind: 'model', fields: [{ name: 'id', type: 'BigAutoField', pk: true }] },
      { id: 'shop.Invoice', name: 'Invoice', app: 'shop', kind: 'model', fields: [{ name: 'order', type: 'OneToOneField', target: 'shop.Order' }] },
    ],
    relations: [{ from: 'shop.Order', to: 'shop.Customer', kind: 'fk', fromField: 'customer', onDelete: 'CASCADE' }, { from: 'shop.Invoice', to: 'shop.Order', kind: 'o2o', fromField: 'order' }],
  };
  const text = P.modelBriefing(schema, schema.entities[0], { counterpart: { name: 'shop_order' }, pair: { ok: false, fields: [{ status: 'missing', field: 'state', note: 'no column' }] }, other: 'sql' });
  assert.match(text, /Model: Order in app shop, table shop_order/);
  assert.match(text, /- customer: ForeignKey, → Customer \(on delete CASCADE\), nullable/);
  assert.match(text, /choices: new, paid/);
  assert.match(text, /"Where the order is"/);
  assert.match(text, /Pointed at by:\n- Invoice\.order \(o2o\)/);
  assert.match(text, /Ordering: -created/);
  assert.match(text, /Matching SQL table: shop_order; differences: missing state \(no column\)/);
});
