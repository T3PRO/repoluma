const test = require('node:test');
const assert = require('node:assert/strict');
const { FONTS, THEMES, DEFAULTS, normalizePrefs, fontStack, readStack, resolveTheme } = require('../src/renderer/prefs');

test('defaults use JetBrains Mono, the arc theme and full effects', () => {
  assert.deepEqual(normalizePrefs(undefined), { ...DEFAULTS });
  assert.equal(DEFAULTS.font, 'jetbrains');
  assert.match(fontStack(DEFAULTS.font), /JetBrains Mono/);
  assert.equal(FONTS[0].id, 'jetbrains');
  assert.equal(THEMES[0].id, 'arc');
});

test('unknown values fall back, numbers clamp, strings parse', () => {
  const p = normalizePrefs({ font: 'comic', readFont: 'nope', size: 99, readSize: '13', theme: 'pink', fx: 'max', labels: 'never', boot: 'yes' });
  assert.deepEqual(p, { ...DEFAULTS, size: 18, readSize: 13 });
  assert.equal(normalizePrefs({ size: 2 }).size, 11);
  assert.equal(normalizePrefs({ size: null }).size, DEFAULTS.size);
  assert.equal(normalizePrefs({ size: '' }).size, DEFAULTS.size);
  assert.equal(normalizePrefs({ size: 14.6 }).size, 15);
  assert.equal(normalizePrefs({ boot: false }).boot, false);
  assert.equal(normalizePrefs('garbage').font, DEFAULTS.font);
});

test('the reading font follows the interface font unless set', () => {
  assert.equal(readStack({ font: 'inter', readFont: 'same' }), fontStack('inter'));
  assert.equal(readStack({ font: 'inter', readFont: 'serif' }), fontStack('serif'));
  assert.equal(fontStack('missing'), fontStack('jetbrains'));
  assert(FONTS.every(f => f.id && f.name && f.stack) && new Set(FONTS.map(f => f.id)).size === FONTS.length);
});

test('themes come in dark and light, and auto follows the desktop setting', () => {
  assert.deepEqual(THEMES.filter(t => t.mode === 'light').map(t => t.id), ['white', 'light', 'silver', 'paper']);
  assert.ok(THEMES.filter(t => t.mode === 'dark').length >= 7);
  assert.ok(THEMES.every(t => /^#[0-9a-f]{6}$/i.test(t.accent) && /^#[0-9a-f]{6}$/i.test(t.bg) && t.name));
  assert.equal(new Set(THEMES.map(t => t.id)).size, THEMES.length);
  assert.equal(normalizePrefs({ theme: 'silver' }).theme, 'silver');
  assert.equal(normalizePrefs({ theme: 'auto' }).theme, 'auto');
  assert.equal(resolveTheme('auto', true).id, 'white');
  assert.equal(resolveTheme('auto', false).id, 'arc');
  assert.equal(resolveTheme('paper').mode, 'light');
  assert.equal(resolveTheme('nonsense').id, 'arc');
});
