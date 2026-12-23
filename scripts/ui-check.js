(async () => {
  const $ = id => document.getElementById(id);
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const change = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event('change')); };
  const view = v => document.querySelector(`#view-switch [data-view="${v}"]`).click();
  const key = (k, extra = {}, target = window) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...extra }));
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const px = name => parseFloat(css(name));
  const selectedId = () => document.querySelector('[data-node].selected')?.dataset.node;
  const until = async (fn, message, ms = 10_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return; await wait(50); } throw new Error(message); };
  const visibleMark = () => [...document.querySelectorAll('#topbar .rx-mark')].find(i => getComputedStyle(i).display !== 'none');
  assert(window.__atlasInputPassed, 'Real mouse tests must finish first');
  // A reused smoke profile may hold earlier preferences and AI settings; start from the defaults, with AI off.
  $('btn-settings').click();
  document.querySelector('#settings [data-act="reset"]').click();
  document.querySelector('#settings [data-act="close"]').click();
  await window.api.aiSet({ enabled: false });

  // Brand: the RepoLuma mark inside the reactor rings, and the wordmark in the theme's ink
  assert(document.title === 'RepoLuma — sample.md', `The window is called RepoLuma (${document.title})`);
  await until(() => visibleMark()?.complete, 'The mark loads');
  assert(/mark-dark\.png$/.test(visibleMark().src) && visibleMark().naturalWidth === 256, 'Dark themes show the navy RepoLuma mark');
  const wordmark = document.querySelector('#topbar .wordmark');
  const maskOf = el => { const st = getComputedStyle(el); return st.webkitMaskImage || st.maskImage || ''; };
  assert(/wordmark\.png/.test(maskOf(wordmark)) && wordmark.getBoundingClientRect().width > 60, 'The wordmark is drawn from the logo');

  // Document map
  view('map');
  await wait(50);
  assert(!document.querySelector('.webgl-view canvas'), 'The map must not allocate WebGL');
  change('detail-select', '2');
  assert(document.querySelectorAll('.tree-node').length === 10, 'Sample map section count');
  change('detail-select', '1');
  assert(document.querySelectorAll('.tree-node').length === 6, 'Topics-only detail');
  document.querySelector('[data-toggle="architecture"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert(document.querySelectorAll('.tree-node').length === 8, 'Keyboard branch expansion');
  document.querySelector('[data-toggle="architecture"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert(document.querySelectorAll('.tree-node').length === 6, 'Keyboard branch collapse');
  assert(document.querySelector('.tree-node .node-index')?.textContent.startsWith('§'), 'Cards show their section number');

  // Search highlights matches and opens hidden sections
  $('search').value = 'Idempotency'; $('search').dispatchEvent(new Event('input'));
  document.querySelector('#results button').click();
  await wait(60);
  assert($('panel').classList.contains('open'), 'Search opens reader');
  assert(selectedId() === 'architecture/idempotency', 'Search reveals hidden section');
  assert(document.querySelector('.tree-node.match')?.dataset.node === 'architecture/idempotency', 'Search highlights the match in the graph');

  // Reader: text size, wide mode, pager, branch isolation
  const before = px('--fs-read');
  document.querySelector('[data-act="larger"]').click();
  assert(px('--fs-read') === before + 1, 'Reader A+ enlarges reading text');
  document.querySelector('[data-act="smaller"]').click();
  assert(px('--fs-read') === before, 'Reader A− restores reading text');
  document.querySelector('[data-act="wide"]').click();
  assert($('panel').classList.contains('wide'), 'Reader expansion');
  assert($('panel').getBoundingClientRect().width > innerWidth * 0.5, 'Expanded reader is wide');
  const next = [...document.querySelectorAll('.pager [data-fly]')].pop();
  assert(next?.textContent.includes('Rollout'), 'Pager offers the next section in document order');
  next.click();
  await wait(60);
  assert(document.querySelector('#panel h2').textContent === 'Rollout', 'Pager opens the next section');
  key(']');
  await wait(60);
  assert(document.querySelector('#panel h2').textContent === 'Rollback', '] steps to the next section');
  key('[');
  await wait(60);
  assert(document.querySelector('#panel h2').textContent === 'Rollout', '[ steps back');
  const box = document.createElement('textarea');
  document.querySelector('#panel-content').append(box);
  box.focus();
  key('Escape', {}, box);
  assert($('panel').classList.contains('open') && document.activeElement !== box, 'Esc in a text box only leaves the box');
  box.remove();
  document.querySelector('[data-act="branch"]').click();
  assert(document.querySelectorAll('.tree-node').length === 2, 'Reader isolates branch');
  $('btn-back').click();
  document.querySelector('[data-act="close"]').click();
  $('btn-focus').click(); assert(document.body.classList.contains('focus-mode'), 'Focus hides panels');
  key('Escape');
  assert(!document.body.classList.contains('focus-mode'), 'Escape exits focus');

  // Arrow keys walk the map tree
  document.querySelector('[data-node="#root"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await wait(40);
  key('ArrowRight');
  await wait(40);
  assert(selectedId() === 'goals', 'ArrowRight moves to the first child');
  key('ArrowDown');
  await wait(40);
  assert(selectedId() === 'architecture', 'ArrowDown moves to the next sibling');
  key('ArrowLeft');
  await wait(40);
  assert(selectedId() === '#root', 'ArrowLeft moves to the parent');

  // The reader can take most of the window
  const grip = document.querySelector('[data-resize="reader"]');
  const width = px('--reader-width');
  grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert(px('--reader-width') === width + 24, 'Keyboard divider resize');
  grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  const max = innerWidth - $('hud').getBoundingClientRect().width - 160;
  assert(Math.abs(px('--reader-width') - max) <= 1 && max > innerWidth * 0.5, `End widens the reader to leave 160 px of graph (${px('--reader-width')} vs ${max})`);
  await wait(30);
  assert($('stage').getBoundingClientRect().width >= 159, 'The graph keeps its minimum width');
  grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  assert(px('--reader-width') === 460, 'Home restores the default reader width');
  document.querySelector('[data-act="close"]').click();

  // Settings: font changer, theme, reset
  assert(/JetBrains Mono/.test(css('--font-ui')), 'JetBrains Mono is the default font');
  $('btn-settings').click();
  assert(!$('settings').hidden, 'Settings open');
  document.querySelector('#settings [data-font="fira"]').click();
  assert(/Fira Code/.test(css('--font-ui')), 'Font changer applies the chosen font');
  document.querySelector('#settings [data-theme-pick="frost"]').click();
  assert(document.documentElement.dataset.theme === 'frost', 'Theme changer applies the theme');
  assert(document.querySelectorAll('#settings [data-theme-pick]').length === 12, 'Settings offer Auto and eleven themes');
  const luma = c => { const [r, g, b] = c.match(/[\d.]+/g).map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
  document.querySelector('#settings [data-theme-pick="paper"]').click();
  assert(document.documentElement.dataset.mode === 'light' && luma(getComputedStyle(document.body).color) < 0.35, 'Light themes switch to dark text');
  assert(/mark-light\.png$/.test(visibleMark()?.src || ''), 'Light themes show the pearl RepoLuma mark');
  assert(getComputedStyle(wordmark).backgroundColor === 'rgb(2, 22, 45)', 'Light themes ink the wordmark in RepoLuma navy');
  document.querySelector('#settings [data-theme-pick="auto"]').click();
  assert(document.documentElement.dataset.theme === (matchMedia('(prefers-color-scheme: light)').matches ? 'white' : 'arc'), 'Auto follows the desktop setting');
  document.querySelector('#settings [data-seg="fx"][data-v="light"]').click();
  assert(document.documentElement.dataset.fx === 'light', 'Effects level applies');
  document.querySelector('#settings [data-act="reset"]').click();
  assert(/JetBrains Mono/.test(css('--font-ui')) && document.documentElement.dataset.theme === 'arc' && document.documentElement.dataset.fx === 'full', 'Reset restores defaults');
  key('Escape', {}, document.querySelector('#settings .modal-box'));
  assert($('settings').hidden, 'Escape closes settings');

  // Command palette
  key('k', { ctrlKey: true });
  assert(!$('palette').hidden, 'Ctrl+K opens the command palette');
  const input = $('palette-input');
  input.value = 'skill tree'; input.dispatchEvent(new Event('input'));
  assert(document.querySelector('#palette-list .active .pt')?.textContent.startsWith('View: Skill tree'), 'Palette ranks the skill-tree command first');
  input.value = 'idempot'; input.dispatchEvent(new Event('input'));
  assert(document.querySelector('#palette-list .active .pt')?.textContent === 'Idempotency', 'Palette finds sections');
  input.value = 'skill tree'; input.dispatchEvent(new Event('input'));
  key('Enter', {}, input);
  await wait(120);
  assert($('palette').hidden, 'Running a command closes the palette');

  // Skill-tree sky
  assert(document.querySelector('#view-switch [data-view="skills"]').getAttribute('aria-checked') === 'true', 'Palette switched to the skill tree');
  assert(document.querySelector('.sky-bg') && !document.querySelector('.sky-bg').hidden, 'The sky backdrop is shown');
  assert(document.querySelectorAll('.star').length === 9, 'Every section except the document is a star');
  assert(document.querySelectorAll('.skill').length === 5 && document.querySelectorAll('.sky-skills [data-skill]').length === 5, 'One constellation and one strip entry per topic');
  assert(document.querySelector('.sky-top b').textContent === '0', 'Open-question count shows');
  const star = document.querySelector('.star[data-node="architecture/data-migration"]');
  star.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
  assert(!document.querySelector('.perk-card').hidden && document.querySelector('.perk-title').textContent === 'Data migration', 'Hovering a star shows its perk card');
  assert(/Requires Architecture/.test(document.querySelector('.perk-req').textContent), 'Perk card names the parent');
  document.querySelector('svg.tree-svg').dispatchEvent(new PointerEvent('pointerleave'));
  assert(document.querySelector('.perk-card').hidden, 'Perk card hides when the pointer leaves');
  const current = () => document.querySelector('.sky-skills .current')?.dataset.skill;
  const first = current();
  key('ArrowRight');
  await wait(700);
  assert(current() && current() !== first, 'ArrowRight moves to the next skill');
  star.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await wait(80);
  assert($('panel').classList.contains('open') && selectedId() === 'architecture/data-migration', 'Clicking a star opens it');
  key('ArrowDown');
  await wait(80);
  assert(selectedId() === 'architecture', 'ArrowDown moves toward the base star');
  document.querySelector('[data-act="close"]').click();
  document.querySelector('#legend [data-topic="architecture"]').click();
  assert(document.querySelectorAll('.star').length === 3, 'Topic isolation in the sky');

  // SVG export keeps the sky
  let exported = null;
  const createUrl = URL.createObjectURL, clickAnchor = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = blob => { exported = blob; return createUrl(blob); };
  HTMLAnchorElement.prototype.click = () => {};
  try { $('btn-export').click(); } finally { URL.createObjectURL = createUrl; HTMLAnchorElement.prototype.click = clickAnchor; }
  assert(exported?.type === 'image/svg+xml', 'SVG export creates an image');
  const exportedDoc = new DOMParser().parseFromString(await exported.text(), 'image/svg+xml');
  assert(!exportedDoc.querySelector('parsererror') && exportedDoc.querySelectorAll('.star').length === 3, 'Export is a valid standalone constellation');
  assert(exportedDoc.querySelectorAll('image').length === 2, 'Export embeds the nebula and starfield');

  // Decisions report (written without a dialog in smoke mode)
  const report = await window.api.exportDecisions();
  assert(typeof report === 'string' && report.endsWith('.md'), 'Decisions report is written');

  // 3D lifecycle
  view('3d');
  for (let i = 0; i < 80 && !document.querySelector('.webgl-view canvas'); i++) await wait(100);
  assert(document.querySelector('.webgl-view canvas'), '3D loads on demand');
  assert(document.querySelector('svg.tree-svg').hasAttribute('hidden'), 'The SVG scene hides under 3D');
  await wait(300);
  view('skills');
  assert(!document.querySelector('.webgl-view canvas'), 'Leaving 3D releases its canvas');
  for (let i = 0; i < 2; i++) {
    view('3d');
    for (let j = 0; j < 80 && !document.querySelector('.webgl-view canvas'); j++) await wait(100);
    assert(document.querySelector('.webgl-view canvas'), '3D can reopen');
    view('map');
    assert(!document.querySelector('.webgl-view canvas'), 'Repeated view switching releases 3D');
  }

  // AI assistant: off until the user turns it on; then a stand-in Claude (scripts/fake-ai/claude) analyzes the document
  view('map');
  $('btn-overview').click();
  await wait(80);
  assert($('btn-ai').dataset.state === 'off' && $('btn-ai').textContent.includes('AI OFF'), 'The AI chip says AI is off');
  assert($('btn-reanalyze').hidden && $('sys-status').textContent === 'AI OFF', 'No ANALYZE button, and an AI OFF status, while AI is off');
  document.querySelector('[data-node="goals"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await wait(80);
  assert(/AI is off/.test(document.querySelector('#panel .ai-off-hint')?.textContent || ''), 'The reader says AI is off');
  document.querySelector('#panel [data-act="ai-settings"]').click();
  assert(!$('settings').hidden && document.querySelector('#settings [data-tab="ai"]').getAttribute('aria-selected') === 'true', 'TURN ON AI opens the AI page of Settings');
  assert(document.querySelector('#settings [data-ai-on="0"]').getAttribute('aria-checked') === 'true', 'The AI page shows OFF');
  document.querySelector('#settings [data-ai-on="1"]').click();
  await until(() => document.querySelector('#settings [data-ai-tool="claude"]'), 'Turning AI on finds the stand-in Claude');
  assert(document.querySelector('#settings [data-ai-tool="claude"]').getAttribute('aria-checked') === 'true', 'The only tool found is chosen');
  assert(document.querySelector('#settings [data-ai-tool="claude"] .ai-ready').textContent === 'READY', 'It is signed in');
  assert(document.querySelector('#settings [data-ai-model]').value === 'sonnet', 'Claude starts on Sonnet, as before');
  document.querySelector('#settings [data-ai-effort="low"]').click();
  await until(() => document.querySelector('#settings [data-ai-effort="low"]')?.getAttribute('aria-checked') === 'true', 'An effort can be chosen');
  document.querySelector('#settings [data-ai-act="test"]').click();
  await until(() => document.querySelector('#settings .ai-test.ok'), 'TEST CONNECTION reaches the tool');
  assert(/Claude Code · Sonnet · low answered/.test(document.querySelector('#settings .ai-test').textContent), 'The test names the tool, model and effort');
  key('Escape', {}, document.querySelector('#settings .modal-box'));
  await until(() => $('btn-ai').dataset.state === 'on' && $('btn-ai').textContent.includes('AI · CLAUDE'), 'The chip names the tool in use');
  await until(() => !$('btn-reanalyze').hidden && $('btn-reanalyze').textContent === 'ANALYZE', 'ANALYZE appears when AI is on');
  assert(/Press ANALYZE/.test(document.querySelector('#panel .summary')?.textContent || ''), 'The reader points at ANALYZE');
  $('btn-reanalyze').click();
  await until(() => !$('analyzing').hidden, 'The analysis starts');
  assert(/ANALYZING · CLAUDE CODE/.test($('analyzing-text').textContent) && !$('btn-stop').hidden, 'The top bar names the AI at work, with STOP');
  await until(() => $('analyzing').hidden && /Stand-in summary for goals/.test(document.querySelector('#panel .summary')?.textContent || ''), 'The analysis arrives in the reader');
  assert(document.querySelector('#panel .qtext')?.textContent === 'Stand-in question for goals?', 'Its questions arrive too');
  assert(/AI · CLAUDE CODE · SONNET · LOW/.test($('doc-ai').textContent) && !$('doc-ai').hidden, 'The sidebar says which AI analyzed the document');
  assert($('btn-reanalyze').textContent === 'RE-ANALYZE', 'Then the button offers to analyze again');
  key('k', { ctrlKey: true });
  $('palette-input').value = 'AI: Turn off'; $('palette-input').dispatchEvent(new Event('input'));
  assert(document.querySelector('#palette-list .active .pt')?.textContent === 'AI: Turn off', 'The palette has AI commands');
  key('Enter', {}, $('palette-input'));
  await until(() => $('btn-ai').dataset.state === 'off', 'The palette turns AI off');
  assert($('btn-reanalyze').hidden, 'ANALYZE hides again');
  document.querySelector('[data-act="close"]').click();

  // Leave a representative screen for the screenshot
  view('skills');
  await wait(50);
  $('btn-overview').click();
  $('search').value = ''; $('search').dispatchEvent(new Event('input'));
  return 'UI controls passed: brand, map, search, reader, pager, arrows, wide reader, settings, palette, sky, export, report, 3D lifecycle and the AI assistant';
})()
