(async () => {
  const $ = id => document.getElementById(id);
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async (test, message, ms = 8000) => { for (let t = 0; t < ms; t += 100) { if (test()) return; await wait(100); } throw new Error(message); };
  const view = v => document.querySelector(`#view-switch [data-view="${v}"]`).click();
  const key = (k, extra = {}, target = window) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...extra }));
  const click = sel => { const e = typeof sel === 'string' ? document.querySelector(sel) : sel; if (!e) throw new Error(`missing ${sel}`); e.dispatchEvent(new MouseEvent('click', { bubbles: true })); };

  // A reused smoke profile may hold AI settings from an earlier run: start with AI off, as a new user does.
  await window.api.aiSet({ enabled: false });
  await until(() => $('btn-ai').dataset.state === 'off', 'The AI chip says AI is off');

  // Repository loaded
  assert(document.title.startsWith('RepoLuma — repoluma-code-smoke-'), `The window is called RepoLuma (${document.title})`);
  assert(document.body.classList.contains('has-doc'), 'The workspace shows after analysis');
  assert(/^repoluma-code-smoke-/.test(document.querySelector('.repo-name').textContent), 'Sidebar names the repository');
  assert(document.querySelector('.repo-head .branch').textContent.includes('main'), 'Sidebar shows the branch');
  assert(document.querySelectorAll('#counts li').length === 4, 'Key numbers show');
  assert(document.querySelectorAll('#legend [data-topic]').length === 6, 'Modules list the top-level entries');

  // Map and inspector
  view('map');
  await wait(100);
  assert(document.querySelectorAll('.tree-node').length >= 6, 'The folder map draws');
  $('detail-select').value = '6'; $('detail-select').dispatchEvent(new Event('change'));
  click('[data-node="src/core/engine.js"]');
  await wait(200);
  assert($('panel').classList.contains('open') && document.querySelector('#panel h2').textContent.includes('engine.js'), 'Selecting a file opens the inspector');
  assert(/HIGH CHANGE RISK/.test(document.querySelector('.chip.hot')?.textContent || ''), 'The busy, large engine file has high change risk');
  await until(() => document.querySelector('.code-view .src .sl'), 'Source loads with line numbers');
  assert(document.querySelector('.code-view .hljs-keyword'), 'Source is syntax highlighted');
  assert(document.querySelectorAll('.commits [data-commit]').length >= 7, 'File history lists its commits');
  assert([...document.querySelectorAll('.owners .o-name')].map(e => e.textContent).includes('Ravi'), 'Owners list the authors');
  click('.code-tabs [data-mode="blame"]');
  await until(() => document.querySelector('.src.blame .bl-who'), 'Blame shows who wrote each line', 15000);
  click(document.querySelector('.crumbs [data-node="src/core"]'));
  await wait(150);
  assert(document.querySelector('#panel h2').textContent.includes('core'), 'Breadcrumbs open the folder');
  assert(document.querySelector('.kids [data-node="src/core/parser.js"]'), 'Folder lists its contents');

  // Colour modes and the sky
  $('color-select').value = 'risk'; $('color-select').dispatchEvent(new Event('change'));
  assert(/High risk/.test($('lens-legend').textContent) && !/hotspot/i.test(document.body.textContent), 'The legend follows the colour mode; no "hotspot" anywhere');
  view('skills');
  await wait(150);
  assert(document.querySelectorAll('.star').length >= 8, 'The skill tree draws stars');
  assert(document.querySelectorAll('.sky-skills [data-skill]').length === 6, 'One constellation per top-level entry');
  assert(document.querySelector('.sky-top span').textContent === 'HIGH RISK' && document.querySelector('.sky-lv span').textContent === 'HEALTH', 'Sky labels describe code');
  document.querySelector('.star[data-node="src/core/engine.js"]').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
  assert(document.querySelector('.perk-title').textContent === 'engine.js' && /HIGH CHANGE RISK/.test(document.querySelector('.perk-card').textContent), 'Perk card shows the file');

  // City
  view('city');
  await until(() => document.querySelector('.webgl-view canvas'), 'The city loads on demand', 15000);
  await wait(400);
  // A light theme while the city is open: the legend and the city take the light colour ramps.
  $('btn-settings').click();
  document.querySelector('#settings [data-theme-pick="silver"]').click();
  const swatch = () => document.querySelector('#lens-legend i').style.getPropertyValue('--c');
  assert(document.documentElement.dataset.mode === 'light' && swatch() === '#e0243a', 'Light themes use the light colour ramps');
  document.querySelector('#settings [data-theme-pick="arc"]').click();
  document.querySelector('#settings [data-act="close"]').click();
  assert(swatch() === '#ff4d5e' && document.querySelector('.webgl-view canvas'), 'Dark themes restore the dark ramps');
  view('map');
  assert(!document.querySelector('.webgl-view canvas'), 'Leaving the city releases WebGL');

  // Timeline, commits, diffs and versions
  key('4');
  await wait(300);
  assert(!$('timeline').hidden && $('graph').hidden, 'Key 4 opens the timeline');
  await until(() => document.querySelectorAll('.tl-row').length >= 10, 'Commit rows render');
  assert(document.querySelector('.tl-row .tl-gutter circle'), 'Rows draw the commit graph');
  assert(document.querySelector('.ref-tag') && document.querySelector('.ref-head'), 'Refs show as badges');
  assert(document.querySelectorAll('.tl-versions [data-version]').length === 3, 'Versions list both tags and unreleased work');
  assert(document.querySelectorAll('.tl-branches [data-tip]').length >= 2, 'Branches are listed');
  click([...document.querySelectorAll('.tl-row')].find(r => r.textContent.includes('Merge the UI panel')));
  await until(() => document.querySelector('#panel .files [data-diff]'), 'The commit inspector lists changed files');
  assert(document.querySelector('#panel h2').textContent === 'Merge the UI panel', 'Commit subject shows');
  assert(document.querySelector('.parents').textContent.includes('MERGE OF'), 'Merge parents show');
  assert(!$('highlight-chip').hidden, 'A commit lights up its files');
  click('#panel .files [data-diff]');
  await until(() => document.querySelector('.diff .dl.add'), 'A diff opens inline');
  const search = document.querySelector('.tl-search');
  search.value = 'round 3'; search.dispatchEvent(new Event('input'));
  await until(() => document.querySelectorAll('.tl-row').length === 1, 'Commit filter narrows the list');
  search.value = ''; search.dispatchEvent(new Event('input'));
  await wait(250);
  click('.tl-versions [data-version="v1.1.0"]');
  await wait(150);
  assert(document.querySelector('#panel h2').textContent.includes('v1.1.0'), 'A version opens');
  assert(/UI release|v1\.1\.0/.test(document.querySelector('#panel').textContent), 'Version details show');
  click('#panel [data-act="compare"]');
  await until(() => document.querySelector('.compare-box .files li'), 'Comparing versions lists changes');
  $('highlight-chip').querySelector('button').click();
  assert($('highlight-chip').hidden, 'The highlight can be cleared');

  // Insights and people
  view('insights');
  await wait(150);
  assert(document.querySelectorAll('.ins-card').length >= 8, 'Insights cards render');
  click(document.querySelector('.ins-card [data-person]'));
  await wait(100);
  assert(document.querySelector('#panel .spark'), 'A person shows an activity line');

  // Code search jumps to the line; Explain adds a brief; branches have their own inspector
  const box = document.querySelector('#search');
  click('.search-mode [data-mode="code"]');
  box.value = 'STEP 7'; box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await until(() => document.querySelector('#panel .hit-file [data-hit]'), 'Code search lists matching lines');
  assert(document.querySelector('#panel .hit-file mark').textContent.toLowerCase() === 'step 7', 'Matches are marked, ignoring case');
  assert(document.querySelectorAll('#panel .hit-file').length === 4, 'Matches are grouped by file');
  click('#panel .hit-file [data-hit]');
  await until(() => document.querySelector('.code-view .sl.flash'), 'A match opens the file at its line');
  click('#panel [data-act="explain"]');
  await until(() => /AI is off/.test(document.querySelector('.brief')?.textContent || '') && document.querySelector('.brief [data-ai-open]'), 'EXPLAIN with AI off offers to turn AI on');
  click('.search-mode [data-mode="files"]');
  view('timeline');
  await wait(200);
  click('.tl-branches [data-branch="feature/ui"]');
  await wait(150);
  assert(/BRANCH/.test(document.querySelector('#panel .tag').textContent) && document.querySelector('#panel h2').textContent.includes('feature/ui'), 'Branches open their inspector');
  assert(document.querySelector('#panel .stat-grid').textContent.includes('BEHIND'), 'Ahead and behind counts show');
  view('insights');
  await wait(150);
  assert(document.querySelectorAll('.cal i[class^="cal-"]').length > 300, 'The activity calendar draws a year of days');

  // Search, palette and export
  const find = document.querySelector('#search');
  find.value = 'parser'; find.dispatchEvent(new Event('input'));
  assert(document.querySelector('#results [data-pick="src/core/parser.js"]'), 'File search finds files');
  find.value = ''; find.dispatchEvent(new Event('input'));
  key('k', { ctrlKey: true });
  const input = $('palette-input');
  input.value = 'code city'; input.dispatchEvent(new Event('input'));
  assert(document.querySelector('#palette-list .active .pt').textContent === 'View: Code city (3D)', 'Palette finds views');
  input.value = 'grow the eng'; input.dispatchEvent(new Event('input'));
  assert(document.querySelector('#palette-list .active .pt').textContent === 'Grow the engine', 'Palette finds commits');
  key('Escape', {}, input);
  const report = await window.api.repoExport();
  assert(typeof report === 'string' && report.endsWith('.md'), 'The repository report is written');

  // DOCS: the library, a CSV tab with column profiles and its data grid, live theme changes, detach and dock
  view('docs');
  await until(() => document.querySelectorAll('.lib-card').length === 3, 'The library lists README, CSV and text documents');
  assert(getComputedStyle($('hud')).display === 'none', 'The DOCS view uses the whole width');
  click('[data-rel="docs/people.csv"]');
  const frameDoc = () => document.querySelector('.doc-frame[data-loaded]:not([hidden])')?.contentDocument;
  await until(() => frameDoc()?.querySelectorAll('.tree-node').length >= 6, 'A document tab shows the document map', 20000);
  assert(document.querySelector('.doc-tab.on span:not(.fmt)')?.textContent === 'people.csv', 'The tab is named after the file');
  frameDoc().querySelector('[data-node="salary"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await until(() => frameDoc().querySelector('#panel .prof'), 'A column opens its profile');
  assert(/PERSONAL DATA/.test(frameDoc().querySelector('#panel').textContent), 'Personal data is flagged');
  await until(() => frameDoc().querySelectorAll('#panel .gr:not(.loading)').length >= 5, 'The data grid shows the rows');
  // A document tab has no AI chip of its own; its TURN ON AI opens the AI settings of this window.
  assert(getComputedStyle(frameDoc().getElementById('btn-ai')).display === 'none', 'Document tabs use the window’s AI chip');
  frameDoc().querySelector('#panel [data-act="ai-settings"]').click();
  await until(() => !$('settings').hidden && document.querySelector('#settings [data-tab="ai"]')?.getAttribute('aria-selected') === 'true', 'TURN ON AI in a tab opens the window’s AI settings');
  click('#settings [data-ai-on="1"]');
  await until(() => document.querySelector('#settings [data-ai-tool="claude"][aria-checked="true"]'), 'Turning AI on finds and chooses the stand-in Claude');
  key('Escape', {}, document.querySelector('#settings .modal-box'));
  await until(() => $('btn-ai').textContent.includes('AI · CLAUDE'), 'The chip names the tool in use');
  await until(() => /Press ANALYZE/.test(frameDoc().querySelector('#panel .summary')?.textContent || '') && !frameDoc().getElementById('btn-reanalyze').hidden, 'Open document tabs hear that AI is on');
  $('btn-settings').click();
  document.querySelector('#settings [data-theme-pick="paper"]').click();
  await until(() => frameDoc().documentElement.dataset.theme === 'paper', 'A theme change reaches open document tabs');
  document.querySelector('#settings [data-theme-pick="arc"]').click();
  document.querySelector('#settings [data-act="close"]').click();
  frameDoc().getElementById('btn-detach').click();
  await until(() => !document.querySelector('.doc-tab[data-tab$="people.csv"]'), 'Detach moves the tab into its own window');
  await until(() => document.querySelector('.doc-tab[data-tab$="people.csv"]') && frameDoc()?.querySelectorAll('.tree-node').length >= 6, 'Dock brings it back as a tab', 20000);

  // MODELS: Django models and the SQL schema, the inspector, both side by side, orbit
  view('models');
  await until(() => document.querySelector('.mv-canvas') && /MODELS/.test(document.querySelector('.mv-status')?.textContent || ''), 'The data model view draws', 20000);
  assert(/10/.test(document.querySelector('[data-src="django"]').textContent) && !document.querySelector('[data-src="both"]').disabled, 'Django models and SQL tables are found');
  assert(document.querySelector('[data-src="django"]').textContent.startsWith('DB MODELS') && /DB MODELS/.test(document.querySelector('#models-hud .repo-name')?.textContent || ''), 'The Django source is called DB MODELS');
  // Semantic zoom: tiles with names far away, compact cards in the middle, every field close up; pictures are made once.
  const mvh = document.querySelector('.mv-host').__mv;
  for (const [s, level] of [[0.12, 0], [0.4, 1], [0.9, 2]]) {
    mvh.at('shop.Product', s);
    mvh.frame();
    assert(mvh.stats().level === level, `Zoom ${s} shows detail level ${level} (${JSON.stringify(mvh.stats())})`);
  }
  assert(mvh.stats().sprites > 0, 'Cards are drawn once into pictures');
  const pan = mvh.bench(30, { zoomEvery: 0 });
  assert(pan.frames === 30 && pan.made === 0, `Panning only places the pictures (${JSON.stringify(pan)})`);
  const picture = mvh.snapshot(1);
  assert(picture.width > 400 && picture.height > 300, `The diagram exports as one picture (${picture.width}×${picture.height})`);
  mvh.look();
  mvh.frame();
  const mfind = document.querySelector('.mv-search');
  mfind.value = 'OrderItem'; mfind.dispatchEvent(new Event('input'));
  click('.mv-results [data-result="0"]');
  await until(() => document.querySelector('#panel h2')?.textContent === 'OrderItem', 'A model opens in the inspector');
  assert(document.querySelectorAll('#panel .mv-field').length === 4, 'Every field of the model is listed');
  // Table search in the bar: suggestions while typing (names and table names), Enter flies to the table and highlights
  // it, a hidden app is shown again, a click in the diagram lets go, Esc clears, Ctrl+F comes back to the box.
  const tfind = document.querySelector('.mv-find-input');
  const suggestions = () => [...document.querySelectorAll('.mv-find-list [data-find]')].map(li => li.querySelector('.nm').textContent);
  const type = text => { tfind.value = text; tfind.dispatchEvent(new Event('input', { bubbles: true })); };
  assert(!document.querySelector('.mv-find').hidden && document.querySelector('.mv-find-pop').hidden, 'The table search box shows, closed');
  key('f', { ctrlKey: true });
  assert(document.activeElement === tfind, 'Ctrl+F goes to the table search');
  type('shop_prod');
  assert(suggestions()[0] === 'Product' && /shop_products/.test(document.querySelector('.mv-find-list [data-find="0"] .tb').textContent), `A model is found by its table name (${suggestions()})`);
  assert(document.querySelector('.mv-find-list [data-find="0"] .tb mark')?.textContent === 'shop_prod', 'The matched letters are marked');
  type('order');
  assert(suggestions().slice(0, 2).join() === 'Order,OrderItem' && suggestions().includes('PaidOrder'), `Suggestions come best first (${suggestions()})`);
  key('ArrowDown', {}, tfind);
  key('Enter', {}, tfind);
  await until(() => { mvh.frame(); const b = mvh.screenBox('shop.OrderItem'); return mvh.stats().found === 'shop.OrderItem' && b && Math.abs(b.x + b.w / 2 - b.W / 2) < 2; }, 'Enter flies to the chosen table');
  assert(mvh.stats().focus === 'shop.OrderItem' && tfind.value === 'OrderItem' && document.querySelector('.mv-find-pop').hidden, 'The found table is highlighted and in focus; the list closes');
  key('Escape', {}, tfind);
  assert(!mvh.stats().found && tfind.value === '', 'Esc in the box clears the table search');
  click('#models-hud [data-group="shop"]');
  await until(() => { mvh.frame(); return !mvh.screenBox('shop.Tag'); }, 'Hiding an app takes its tables away');
  type('tag');
  assert(document.querySelector('.mv-find-list [data-find="0"] em')?.textContent === 'hidden', 'A table of a hidden app is marked as hidden');
  key('Enter', {}, tfind);
  await until(() => { mvh.frame(); const b = mvh.screenBox('shop.Tag'); return mvh.stats().found === 'shop.Tag' && b && Math.abs(b.x + b.w / 2 - b.W / 2) < 2; }, 'Choosing a table of a hidden app shows the app again and flies to it');
  assert(document.querySelector('#models-hud [data-group="shop"]').getAttribute('aria-pressed') === 'true', 'The sidebar shows the app as visible again');
  const tagBox = mvh.screenBox('shop.Tag'), canvasBox = document.querySelector('.mv-canvas').getBoundingClientRect();
  const at = { clientX: canvasBox.left + tagBox.x + tagBox.w / 2, clientY: canvasBox.top + tagBox.y + 12, button: 0, pointerId: 1, bubbles: true };
  document.querySelector('.mv-canvas').dispatchEvent(new PointerEvent('pointerdown', at));
  document.querySelector('.mv-canvas').dispatchEvent(new PointerEvent('pointerup', at));
  await until(() => document.querySelector('#panel h2')?.textContent === 'Tag', 'Clicking the found table opens it');
  assert(!mvh.stats().found, 'A click in the diagram lets go of the search highlight');
  type('zzqx');
  assert(/No table matches/.test(document.querySelector('.mv-find-list').textContent), 'No match says so');
  key('Escape', {}, tfind);
  key('Escape', {}, tfind);
  assert(tfind.value === '' && document.querySelector('.mv-find-pop').hidden, 'Esc closes the list, then clears the box');
  click('[data-src="both"]');
  await until(() => document.querySelectorAll('.mv-side').length === 2, 'Both sources side by side');
  assert(/IN SYNC/.test(document.querySelector('.mv-status').textContent), 'The drift summary shows');
  const sides = () => [...document.querySelectorAll('.mv-host')].map(h => h.__mv.stats().found);
  type('shop_order');
  const both = [...document.querySelectorAll('.mv-find-list [data-find]')].map(li => `${li.querySelector('.nm').textContent} ${li.querySelector('.grp b')?.textContent}`);
  assert(both.includes('Order DB') && both.includes('shop_order SQL'), `BOTH suggests DB models and SQL tables (${both})`);
  document.querySelectorAll('.mv-find-list [data-find]')[both.indexOf('shop_order SQL')].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
  await until(() => sides().join() === 'shop.Order,public.shop_order', `Choosing an SQL table highlights it and its model (${sides()})`);
  key('Escape');
  await until(() => sides().every(id => !id) && tfind.value === '', 'Esc lets go of the search highlight in both diagrams');
  click('[data-drift="shop.Order"]');
  await until(() => document.querySelector('#panel h2')?.textContent === 'Order' && document.querySelector('#panel .mv-match'), 'A model shows its matching table');
  click('#panel [data-mv="explain"]');
  await until(() => /Stand-in brief/.test(document.querySelector('#panel .brief')?.textContent || ''), 'EXPLAIN briefs a data model with the AI in use');
  assert(/AI BRIEF · CLAUDE CODE · SONNET/.test(document.querySelector('#panel .brief h3').textContent), 'The brief names the AI that wrote it');
  click('#panel [data-mv="orbit"]');
  await until(() => !document.querySelector('.mv-atlas').hidden, 'Orbit puts the model in the middle');
  key('Escape');
  await until(() => document.querySelector('.mv-atlas').hidden, 'Esc leaves the orbit');
  const sideFind = document.querySelector('.mv-search');
  sideFind.value = 'Tag'; sideFind.dispatchEvent(new Event('input'));
  click('.mv-results [data-result="0"]');
  await until(() => document.querySelector('#panel h2')?.textContent === 'Tag', 'The sidebar search still opens a model');
  click('#panel [data-mv="orbit"]');
  await until(() => !document.querySelector('.mv-atlas').hidden, 'Orbit a model with few relations');
  type('team');
  key('Enter', {}, tfind);
  await until(() => document.querySelector('.mv-atlas').hidden && sides().join() === 'accounts.Team,public.accounts_team', `Searching a table outside the orbit goes back to all models (${sides()})`);
  key('Escape', {}, tfind);
  assert(sides().every(id => !id), 'Esc in the box lets go in both diagrams');
  click('[data-src="django"]');
  view('map');
  await wait(100);
  click('[data-node="README.md"]');
  await until(() => document.querySelector('#panel [data-act="explain"]'), 'A file opens in the inspector');
  click('#panel [data-act="explain"]');
  await until(() => /Stand-in brief/.test(document.querySelector('#panel .brief')?.textContent || ''), 'EXPLAIN briefs a file with the AI in use');
  click('#panel [data-act="explain"]');
  await until(() => /From this session’s cache/.test(document.querySelector('#panel .brief')?.textContent || ''), 'Asking again is answered from the session cache');
  await window.api.aiSet({ enabled: false });
  return 'Workspace checks passed: sidebar, map, inspector, source, blame, colour modes, sky, city, timeline, diffs, versions, compare, insights, people, code search, AI off and on, explain for files and models, branches, calendar, search, palette, report, document library, CSV tab, profiles, grid, theme sync, detach, dock, data models, inspector, table search, both sources, drift and orbit';
})()
