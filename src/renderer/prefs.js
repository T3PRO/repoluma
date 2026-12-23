// Display preferences: fonts, text sizes, colour theme and effect level. Pure (no DOM); shared by the settings UI and tests.
const FONTS = [
  { id: 'jetbrains', name: 'JetBrains Mono', stack: "'JetBrains Mono Variable', 'JetBrains Mono', monospace" },
  { id: 'fira', name: 'Fira Code', stack: "'Fira Code Variable', monospace" },
  { id: 'plex', name: 'IBM Plex Mono', stack: "'IBM Plex Mono', monospace" },
  { id: 'sharetech', name: 'Share Tech Mono', stack: "'Share Tech Mono', monospace" },
  { id: 'inter', name: 'Inter', stack: "'Inter Variable', system-ui, sans-serif" },
  { id: 'exo', name: 'Exo 2', stack: "'Exo 2 Variable', system-ui, sans-serif" },
  { id: 'rajdhani', name: 'Rajdhani', stack: "'Rajdhani', system-ui, sans-serif" },
  { id: 'orbitron', name: 'Orbitron', stack: "'Orbitron Variable', system-ui, sans-serif" },
  { id: 'atkinson', name: 'Atkinson Hyperlegible', stack: "'Atkinson Hyperlegible', system-ui, sans-serif" },
  { id: 'serif', name: 'Source Serif 4', stack: "'Source Serif 4 Variable', Georgia, serif" },
  { id: 'system', name: 'System UI', stack: "system-ui, -apple-system, 'Segoe UI', sans-serif" },
];

// mode decides the shared light or dark palette; bg is shown in the settings swatch.
const THEMES = [
  { id: 'arc', name: 'Arc Reactor', accent: '#38e6ff', bg: '#02060b', mode: 'dark' },
  { id: 'hotrod', name: 'Hot Rod', accent: '#ffb547', bg: '#0d0607', mode: 'dark' },
  { id: 'frost', name: 'Frost', accent: '#9fd2ff', bg: '#060a12', mode: 'dark' },
  { id: 'stealth', name: 'Stealth', accent: '#d7e0e8', bg: '#08090b', mode: 'dark' },
  { id: 'emerald', name: 'Emerald', accent: '#35f5a0', bg: '#04100a', mode: 'dark' },
  { id: 'nebula', name: 'Nebula', accent: '#c48bff', bg: '#0a0614', mode: 'dark' },
  { id: 'crimson', name: 'Crimson', accent: '#ff4d6a', bg: '#100406', mode: 'dark' },
  { id: 'white', name: 'White', accent: '#0a7bd6', bg: '#ffffff', mode: 'light' },
  { id: 'light', name: 'Light', accent: '#0b8ea3', bg: '#eef2f5', mode: 'light' },
  { id: 'silver', name: 'Silver', accent: '#2d5b85', bg: '#d9dee3', mode: 'light' },
  { id: 'paper', name: 'Paper', accent: '#a85d18', bg: '#f7f1e6', mode: 'light' },
];
// "auto" follows the desktop's light or dark setting.
const AUTO = { light: 'white', dark: 'arc' };
const resolveTheme = (id, prefersLight = false) => THEMES.find(t => t.id === (id === 'auto' ? AUTO[prefersLight ? 'light' : 'dark'] : id)) || THEMES[0];

const FX = ['full', 'light', 'off'];
const LABELS = ['always', 'hover'];
const SIZE = [11, 18];
const READ_SIZE = [12, 24];
const DEFAULTS = Object.freeze({ font: 'jetbrains', readFont: 'same', size: 13, readSize: 15, theme: 'arc', fx: 'full', labels: 'always', boot: true });

const pick = (value, list, fallback) => (list.includes(value) ? value : fallback);
const num = (value, [lo, hi], fallback) => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;
};

// Anything unknown or out of range falls back to the default, so a damaged saved value never breaks the UI.
function normalizePrefs(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  return {
    font: pick(p.font, FONTS.map(f => f.id), DEFAULTS.font),
    readFont: pick(p.readFont, ['same', ...FONTS.map(f => f.id)], DEFAULTS.readFont),
    size: num(p.size, SIZE, DEFAULTS.size),
    readSize: num(p.readSize, READ_SIZE, DEFAULTS.readSize),
    theme: pick(p.theme, ['auto', ...THEMES.map(t => t.id)], DEFAULTS.theme),
    fx: pick(p.fx, FX, DEFAULTS.fx),
    labels: pick(p.labels, LABELS, DEFAULTS.labels),
    boot: typeof p.boot === 'boolean' ? p.boot : DEFAULTS.boot,
  };
}

const fontStack = id => (FONTS.find(f => f.id === id) || FONTS[0]).stack;
const readStack = prefs => fontStack(prefs.readFont === 'same' ? prefs.font : prefs.readFont);

module.exports = { FONTS, THEMES, FX, LABELS, SIZE, READ_SIZE, DEFAULTS, normalizePrefs, fontStack, readStack, resolveTheme };
