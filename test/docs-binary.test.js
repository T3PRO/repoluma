// PDF and Word documents. pdf.js needs a recent Node, so these run under Electron's Node (npm test does that).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');
const JSZip = require('jszip');
const { parseDocx, htmlToText } = require('../src/docs/docx');
const { parsePdf, toMarkdown, pdfDate } = require('../src/docs/pdf');

const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', name));
const outline = nodes => nodes.map(n => `${'  '.repeat(n.depth)}${n.title}`);

test('Word: headings become sections with their HTML, text and review comments', async () => {
  const r = await parseDocx(fixture('design.docx'), 'design.docx', { mammoth, JSZip });
  assert.deepEqual(outline(r.nodes), ['Payments Platform Design', '  Goals', '  Architecture', '    Ledger', '    Settlement worker', '  Risks', '  Open questions']);
  const ledger = r.nodes.find(n => n.title === 'Ledger');
  assert.equal(ledger.render, 'html');
  assert.match(ledger.html, /<table>/);
  assert.match(ledger.body, /\| Column \| Type \|\n\| amount \| bigint \|/);
  assert.deepEqual(ledger.comments, [{ author: 'Ravi Kumar', date: '2026-10-10T10:00:00Z', text: 'Should amounts be stored in paise or rupees?' }]);
  assert.equal(ledger.tag, '1 COMMENT');
  assert.equal(r.meta.title, 'Payments Platform Design');
  assert.equal(r.meta.comments, 1);
});

test('Word HTML to text keeps lists, tables and entities', () => {
  assert.equal(htmlToText('<p>A &amp; B</p><ul><li>One</li><li>Two</li></ul><table><tr><td><p>x</p></td><td>y</td></tr></table>'), 'A & B\n\n- One\n- Two\n\n| x | y |');
});

test('PDF: the outline gives the sections, pages are kept, and metadata is read', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  globalThis.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  const r = await parsePdf(new Uint8Array(fixture('design.pdf')), 'design.pdf', pdfjs);
  assert.equal(r.meta.structure, 'outline');
  assert.equal(r.meta.pages, 1);
  assert.equal(r.meta.title, 'Payments Platform Design');
  assert.deepEqual(outline(r.nodes), ['Payments Platform Design', '  Goals', '  Architecture', '    Ledger', '    Settlement worker', '  Risks', '  Open questions']);
  const goals = r.nodes.find(n => n.title === 'Goals');
  assert.deepEqual(goals.pages, [1, 1]);
  assert.equal(goals.loc, 'p. 1');
  assert.match(goals.body, /^The platform must settle card payments/);
  assert.match(goals.body, /\n\n- Support UPI, cards and net banking\.\n- Keep refunds idempotent\./, 'bullets become one Markdown list');
});

test('PDF lines join into paragraphs; hyphenated words are rejoined; dates read', () => {
  const l = (text, top, extra = {}) => ({ text, top, x: 50, size: 11, page: 1, ...extra });
  const md = toMarkdown([l('The settle-', 100), l('ment worker runs.', 113), l('• First item', 140), l('• Second item', 153), l('# Not a heading', 190)]);
  assert.equal(md, 'The settlement worker runs.\n\n- First item\n- Second item\n\n\\# Not a heading');
  assert.equal(pdfDate("D:20261014203035+05'30'"), '2026-10-14T20:30:35');
});
