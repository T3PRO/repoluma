// Checks the reader views of non-Markdown documents in a document window: run once per fixture with
// REPOLUMA_SMOKE=1 REPOLUMA_SMOKE_SCRIPT=scripts/formats-check.js electron . --window test/fixtures/docs/<file>.
(async () => {
  const $ = id => document.getElementById(id);
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async (test, message, ms = 10000) => { for (let t = 0; t < ms; t += 100) { if (test()) return; await wait(100); } throw new Error(message); };
  const open = async id => { $('detail-select').value = '6'; $('detail-select').dispatchEvent(new Event('change')); await wait(50); document.querySelector(`[data-node="${id}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true })); await wait(150); };
  const format = $('file-format').textContent;
  if (format === 'PDF') {
    assert(/PDF · 1 PAGE/.test($('doc-meta').textContent), 'The HUD names the format and page count');
    assert(/OUTLINE/.test($('doc-facts').textContent), 'Facts show the structure source');
    await open('architecture/ledger');
    assert(/P\. 1/.test(document.querySelector('#panel .meta').textContent), 'Sections show their pages');
    document.querySelector('[data-src="pages"]').click();
    await until(() => document.querySelector('.pdf-page.drawn canvas'), 'PAGES draws the real page', 15000);
    return 'PDF checks passed: outline sections, facts, page numbers and page drawing';
  }
  if (format === 'DOC') {
    await open('architecture/ledger');
    assert(document.querySelector('#panel .comments li b').textContent === 'Ravi Kumar', 'Word review comments show with their section');
    assert(document.querySelector('#panel .md table'), 'Word tables keep their layout');
    assert(document.querySelector('[data-node="architecture/ledger"] .node-meta').textContent.includes('1 COMMENT'), 'Map cards show comment counts');
    return 'Word checks passed: sections, review comments, tables';
  }
  if (format === 'XLS') {
    assert(/WORKBOOK · 3 SHEETS · 4 TABLES/.test($('doc-meta').textContent), 'The HUD describes the workbook');
    assert($('topics-title').textContent === 'SHEETS', 'Topics are sheets');
    await open('orders');
    assert(document.querySelector('#panel .quality .q-score b'), 'A sheet shows its data quality');
    await until(() => document.querySelectorAll('#panel .gr:not(.loading)').length >= 10, 'A sheet shows its rows');
    document.querySelector('#panel .grid-head [data-col="3"]').click();
    await until(() => document.querySelector('#panel .gr .gc:nth-child(5)')?.textContent === '1', 'Sorting by a column header');
    const filter = document.querySelector('#panel .grid-filter');
    filter.value = '1005'; filter.dispatchEvent(new Event('input'));
    await until(() => /1 OF 30 ROWS/.test(document.querySelector('#panel .grid-count').textContent), 'Filtering rows');
    await open('orders/customer-id');
    assert(/RELATED/.test(document.querySelector('#panel').textContent) && /values are id values in Customers/.test(document.querySelector('#panel').textContent), 'Columns show the keys they match in other sheets');
    await open('orders/order-date');
    assert(document.querySelector('#panel .hist rect') && /FROM/.test(document.querySelector('#panel .stat-grid').textContent), 'Date columns show their range and distribution');
    return 'Spreadsheet checks passed: workbook HUD, sheets, quality, grid, sorting, filtering, key relations, date profile';
  }
  if (format === 'TXT') {
    assert(document.querySelectorAll('.tree-node').length >= 3, 'Text headings become sections');
    return 'Text checks passed';
  }
  throw new Error(`Unexpected format ${format}`);
})()
