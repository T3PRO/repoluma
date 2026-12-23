// Small display helpers for the codebase views. Pure; unit tested.
const UNITS = [['year', 365 * 86400], ['month', 30 * 86400], ['week', 7 * 86400], ['day', 86400], ['hour', 3600], ['minute', 60]];

// "3 days ago", "in 2 hours" (clock skew), "just now"; timestamps in seconds.
function ago(ts, now = Date.now() / 1000) {
  if (!ts) return 'never';
  const d = now - ts;
  const abs = Math.abs(d);
  for (const [name, size] of UNITS) {
    if (abs >= size) {
      const n = Math.floor(abs / size);
      const word = `${n} ${name}${n > 1 ? 's' : ''}`;
      return d >= 0 ? `${word} ago` : `in ${word}`;
    }
  }
  return 'just now';
}

const pad = n => String(n).padStart(2, '0');
// Local date, and optionally time: "2026-10-14 09:30".
function day(ts, withTime = false) {
  if (!ts) return '—';
  const d = new Date(ts * 1000);
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return withTime ? `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}` : date;
}

// 1234 → "1.2k", 1234567 → "1.2M"; small numbers stay exact.
function num(n) {
  if (!Number.isFinite(n)) return '0';
  const a = Math.abs(n);
  if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (a >= 1e4) return `${Math.round(n / 1e3)}k`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(n));
}

function bytes(n) {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

const plural = (n, word, many = `${word}s`) => `${num(n)} ${n === 1 ? word : many}`;
const pct = v => `${Math.round((v || 0) * 100)}%`;
const shortSha = h => String(h || '').slice(0, 7);

// Initials for an avatar chip: "Asha Rao" → "AR", "dev-bot" → "DE".
function initials(name) {
  const words = String(name || '?').replace(/[^\p{L}\p{N} ]+/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length > 1 ? words[0][0] + words[words.length - 1][0] : words[0].slice(0, 2)).toUpperCase();
}

module.exports = { ago, day, num, bytes, plural, pct, shortSha, initials };
