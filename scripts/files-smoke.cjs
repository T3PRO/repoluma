// Files opened without a repository: drops real files on a hidden workspace window (drag events go through the browser's
// input channel, as from a file manager), uses the file selector's result, changes files on disk, and drops files on a
// window with a document tab and with a repository. Run with REPOLUMA_SMOKE=1 and REPOLUMA_SMOKE_SCRIPT=scripts/files-check.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repoluma-files-smoke-'));
process.env.XDG_DATA_HOME = path.join(dir, 'data');
process.env.REPOLUMA_SMOKE_RECENT = '1';
process.env.REPOLUMA_AI_TOOLS = '';
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const fixtures = path.join(__dirname, '..', 'test', 'fixtures');
const file = (rel, text) => { const abs = path.join(dir, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); return abs; };
const SHOP = 'CREATE TABLE customers (id SERIAL PRIMARY KEY, email TEXT NOT NULL);\nCREATE TABLE orders (id SERIAL PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id));\n';
const files = {
  shop: file('one/shop.sql', SHOP),
  stock: file('two/stock.sql', '-- Stock\n\nCREATE TABLE stock (\n  id SERIAL PRIMARY KEY,\n  warehouse_id INTEGER REFERENCES warehouses(id)\n);\n'),
  query: file('three/report.sql', '-- Orders per day\nSELECT date(created_at), count(*) FROM orders GROUP BY 1;\n\n-- Customers without orders\nSELECT * FROM customers c WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id);\n'),
  yaml: file('four/deploy.yaml', 'service:\n  name: shop\n  replicas: 2\n  image:\n    name: shop\n    tag: "1.2"\ndatabase:\n  host: localhost\n  pool: 5\n'),
  note: file('four/notes.md', '# Notes\n\n## First\n\nText.\n\n## Second\n\nMore text.\n'),
  picture: path.join(__dirname, '..', 'build', 'icon.png'),
  python: path.join(fixtures, 'django', 'shop', 'models.py'),
  folder: path.join(fixtures, 'django'),
  spaced: file('five/März sales & more.sql', 'CREATE TABLE sales (id INT PRIMARY KEY, total NUMERIC(10,2));\n'),
};
process.env.REPOLUMA_OPEN_FILES = [files.query, files.spaced].join(path.delimiter);

app.once('browser-window-created', (_e, win) => {
  win.webContents.once('did-finish-load', async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const page = js => win.webContents.executeJavaScript(js);
    const until = async (js, message, ms = 15000) => { for (let t = 0; t < ms; t += 100) { if (await page(`!!(${js})`).catch(() => false)) return; await wait(100); } throw new Error(`${message} · ${await page(STATE)}`); };
    const STATE = "JSON.stringify({ view: document.querySelector('#view-switch [aria-checked=\"true\"]')?.dataset.view, status: document.querySelector('.mv-status').textContent, files: document.querySelector('.mv-files-btn').textContent, tabs: [...document.querySelectorAll('.doc-tab-list .doc-tab')].map(t => t.innerText.trim()), banners: [...document.querySelectorAll('.banner span')].map(b => b.textContent), empty: document.querySelector('.mv-empty')?.innerText, panel: document.querySelector('#panel-content')?.innerText.slice(0, 200) })";
    const passed = [];
    const ok = what => passed.push(what);
    const dbg = win.webContents.debugger;
    dbg.attach('1.3');
    const drag = (type, paths, x, y) => dbg.sendCommand('Input.dispatchDragEvent', { type, x, y, data: { items: [], files: paths, dragOperationsMask: 1 } });
    const click = selector => page(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const overlay = "!document.getElementById('dropzone').hidden";
    async function drop(paths, { x = 700, y = 450 } = {}) {
      await drag('dragEnter', paths, x, y);
      for (let i = 0; i < 3; i++) { await drag('dragOver', paths, x + i, y); await wait(40); }
      if (!await page(overlay)) throw new Error('The drop overlay shows while files are over the window');
      await drag('drop', paths, x, y);
      await wait(60);
      if (await page(overlay)) throw new Error('The overlay goes away after a drop');
    }
    const status = text => `document.querySelector('.mv-status').textContent.startsWith(${JSON.stringify(text)})`;
    try {
      await wait(700);
      if (await page("document.body.classList.contains('has-doc')")) throw new Error('The window starts on the start screen');
      if (!await page("document.getElementById('start-drop').getBoundingClientRect().height > 40")) throw new Error('The start screen shows the drop area');

      await drag('dragEnter', [files.shop], 600, 300); await drag('dragOver', [files.shop], 600, 300);
      await until(overlay, 'The overlay shows on the start screen');
      await drag('dragCancel', [files.shop], 600, 300);
      await until(`!(${overlay})`, 'A cancelled drag hides the overlay');
      ok('overlay');

      await drop([files.shop]);
      await until(status('2 TABLES'), 'A SQL file dropped on the start screen shows its tables');
      if (!await page("document.body.classList.contains('view-models') && document.getElementById('file-name').textContent === 'shop.sql'")) throw new Error('MODELS shows the file and its name');
      if (!await page("[...document.querySelectorAll('#view-switch [data-view]')].filter(b => !b.disabled).map(b => b.dataset.view).join() === 'docs,models'")) throw new Error('Only DOCS and MODELS can be used without a repository');
      ok('SQL without a repository');

      await drop([files.stock]);
      await until(status('1 TABLE '), 'A second SQL file is shown at once, alone');
      await until("document.querySelector('.mv-problems li')", 'Its problem opens the checks');
      await click('.mv-problems li button');
      await until("document.querySelector('.sl.flash .ln')?.textContent === '5'", 'A problem opens the file at its line');
      if (!await page("document.querySelector('.file-path').textContent.endsWith('two/stock.sql') && document.querySelectorAll('.code-view .sl').length === 6")) throw new Error('The inspector shows the opened file');
      ok('checks and source of an opened file');

      await click('.mv-files-btn');
      if (await page("[...document.querySelectorAll('.mv-files-list li')].map(li => li.querySelector('label span').textContent + li.querySelector('input').checked).join()") !== 'shop.sqlfalse,stock.sqltrue') throw new Error(`Earlier files stay in the list · ${await page("document.querySelector('.mv-files-list').innerText")}`);
      await click('[data-files="all"]'); await click('[data-files="run"]');
      await until(status('3 TABLES'), 'Ticked files are drawn together');
      ok('several files together');

      const before = await page("document.querySelector('.mv-stage').dataset.key");
      fs.writeFileSync(files.shop, `${SHOP}CREATE TABLE refunds (id SERIAL PRIMARY KEY, order_id INTEGER REFERENCES orders(id));\n`);
      await until(status('4 TABLES'), 'A changed file is read again');
      if (before !== await page("document.querySelector('.mv-stage').dataset.key")) throw new Error('The diagram stays');
      ok('live update');

      await click('.mv-files-btn'); await click('.mv-files-list li:nth-child(2) [data-remove]');
      await until(status('3 TABLES'), 'A file can be taken off the list');
      ok('remove');

      await drop([files.yaml, files.note]);
      await until("document.body.classList.contains('view-docs') && document.querySelectorAll('.doc-tab-list .doc-tab').length === 2", 'Other files open as tabs');
      const frame = "document.querySelector('.doc-frame[data-loaded]:not([hidden])')?.contentDocument";
      await until(`${frame}.querySelectorAll('[data-node]').length >= 3`, 'A YAML file is mapped by its keys');
      if (!await page(`/^YAML · 9 LINES · 2 KEYS/.test(${frame}.getElementById('doc-meta').textContent) && ${frame}.getElementById('file-format').textContent === 'YAML'`)) throw new Error('The tab says what the file is');
      await page(`${frame}.querySelector('[data-node="#root"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
      await until(`${frame}.querySelector('.src .hljs-attr')`, 'The reader shows the source with colours');
      if (!await page(`[...${frame}.querySelectorAll('.src .ln')].map(l => l.textContent).join() === '1,7'`)) throw new Error('Folded parts keep the line numbers of the file');
      await page(`${frame}.querySelector('button.sl').click()`);
      await until(`${frame}.querySelector('#panel-content h2').textContent.trim() === 'service'`, 'A folded line opens its part');
      ok('YAML and Markdown tabs');

      // Data models and other files together: MODELS shows the tables, and DOCS opens on the new file, not on the library.
      await drop([files.stock, files.python, files.query]);
      await until("document.body.classList.contains('view-models')", 'Tables are shown first');
      await click('[data-view="docs"]');
      await until(`/report\\.sql/.test(document.querySelector('.doc-tab.on').innerText) && ${frame}?.body.classList.contains('has-doc')`, 'DOCS shows the file that was opened with them');
      await click('.doc-tab.on [data-close]');
      await until("document.querySelectorAll('.doc-tab-list .doc-tab').length === 2", 'The tab closes');
      ok('mixed files');

      const box = await page("(() => { const r = document.querySelector('.doc-frame:not([hidden])').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()");
      await drop([files.query], box);
      await until("document.querySelectorAll('.doc-tab-list .doc-tab').length === 3 && /report\\.sql/.test(document.querySelector('.doc-tab.on').innerText)", 'A file dropped on a document tab opens too');
      await until(`/SQL · 5 LINES · 2 STATEMENTS/.test(${frame}.getElementById('doc-meta')?.textContent)`, 'SQL without tables opens as a script');
      await wait(400);
      await drag('dragEnter', [files.picture], box.x, box.y); await drag('drop', [files.picture], box.x, box.y); // faster than the overlay
      await until("/icon\\.png is a picture/.test(document.getElementById('banners').textContent)", 'A picture gets a clear message');
      await until(`!(${overlay})`, 'The overlay is gone after a fast drop');
      ok('drop over a document tab');

      await page("document.querySelector('.banner button').click(); document.activeElement.blur(); document.body.focus()");
      await page("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true }))");
      await until(status('1 TABLE '), 'O opens the file selector, and its files open');
      if (!await page("document.querySelector('.repo-src').textContent.startsWith('März sales & more.sql')")) throw new Error('Names with spaces and accents work');
      await click('#btn-file');
      await until("document.querySelectorAll('.doc-tab-list .doc-tab').length === 3", 'A file that is open is not opened twice');
      ok('file selector');

      await click('[data-view="docs"]');
      await click('.doc-tab-list .doc-tab');
      await until(`${frame}?.body.classList.contains('has-doc')`, 'The first tab is shown again');
      await page(`${frame}.defaultView.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true }))`);
      await until("document.body.classList.contains('view-models')", 'O opens the file selector from a document tab too');
      ok('file selector from a tab');

      await drop([files.python]);
      await until("document.querySelector('[data-src=\"django\"]').getAttribute('aria-checked') === 'true' && document.querySelector('[data-src=\"django\"] b').textContent.trim() === '7'", 'A Python model file shows its models');
      ok('Python models');

      await click('#btn-open');
      await until("!document.body.classList.contains('has-doc') && !document.getElementById('btn-back-open').hidden", 'OPEN REPO shows the start screen with a way back');
      await until("[...document.querySelectorAll('#recent-docs [data-doc]')].some(b => /stock\\.sql/.test(b.innerText))", 'Recent files list what was opened');
      await page("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
      await until("document.body.classList.contains('has-doc')", 'Esc goes back to what is open');
      await click('#btn-open');
      await page(`document.getElementById('source-input').value = ${JSON.stringify(files.shop)}; document.getElementById('source-form').requestSubmit()`);
      await until(status('3 TABLES'), 'A typed file path opens the file');
      ok('start screen');

      await drop([files.folder]);
      await until("document.body.classList.contains('has-repo') && document.getElementById('loader').hidden", 'A dropped folder is analyzed', 40000);
      await click('[data-view="models"]');
      await until("!document.querySelector('[data-src=\"django\"]').disabled && document.querySelector('.mv-files-btn').textContent.includes('SQL')|| document.querySelector('.mv-files-btn').textContent.includes('FILES')", 'The repository joins the opened files', 20000);
      await until("!document.querySelector('[data-src=\"both\"]').disabled", 'Models of the repository can be compared with the opened SQL file');
      ok('folder, and compare with an opened file');

      await page(`window.__filesCheck = { done: true, passed: ${JSON.stringify(passed)} }`);
    } catch (e) {
      console.error(`Files check failure after: ${passed.join(', ') || 'nothing'}`);
      await page(`window.__filesCheck = { done: true, passed: [], error: ${JSON.stringify(e.message)} }`).catch(() => app.exit(1));
    }
  });
});
require('../main');
