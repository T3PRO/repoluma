// Procedural night sky for the skill tree: soft nebula smoke and a static starfield, each painted once into a canvas.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth value noise on a 256 x 256 lattice that wraps, so any coordinate is valid.
function makeNoise(seed = 1) {
  const rand = mulberry32(seed);
  const values = new Float32Array(256 * 256);
  for (let i = 0; i < values.length; i++) values[i] = rand();
  const at = (x, y) => values[((y & 255) << 8) | (x & 255)];
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

function fbm(noise, x, y, octaves = 5) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * freq, y * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

const smooth = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// Grey-blue smoke that thickens toward the bottom, with a faint violet drift. Low resolution: CSS scales it up softly.
function paintNebula(canvas, { seed = 7, width = 420, height = 260, tint = [104, 132, 176] } = {}) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const noise = makeNoise(seed);
  const d = img.data;
  for (let y = 0; y < height; y++) {
    const t = y / height;
    for (let x = 0; x < width; x++) {
      const nx = (x / width) * 3.4, ny = t * 2.1;
      const wx = fbm(noise, nx + 3.1, ny + 1.7, 3), wy = fbm(noise, nx + 8.3, ny + 2.9, 3);
      const n = fbm(noise, nx + 1.9 * wx, ny + 1.9 * wy, 5);
      const density = smooth(0.43, 0.8, n) * (0.35 + 0.65 * t * t);
      const violet = smooth(0.45, 0.78, fbm(noise, nx * 0.6 + 20, ny * 0.6 + 4, 3));
      const glow = smooth(0.62, 0.9, n) * 0.35;
      let r = 3 + 7 * t, g = 6 + 10 * t, b = 12 + 18 * t;
      const cr = tint[0] + (118 - tint[0]) * violet * 0.4, cg = tint[1] - 40 * violet * 0.5, cb = tint[2];
      const a = Math.min(0.85, density * 0.62 + glow);
      r += (cr - r) * a;
      g += (cg - g) * a;
      b += (cb - b) * a;
      const i = (y * width + x) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

// Mostly faint pin-pricks, a few brighter stars with a soft halo. Painted at device resolution.
function paintStars(canvas, { seed = 11, width = 800, height = 600, dpr = 1 } = {}) {
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const rand = mulberry32(seed);
  const count = Math.round((width * height) / 1500);
  for (let i = 0; i < count; i++) {
    const x = rand() * width, y = rand() * height;
    const r = 0.25 + Math.pow(rand(), 7) * 1.6;
    const alpha = 0.15 + Math.pow(rand(), 2) * 0.75;
    const hue = rand();
    const color = hue < 0.12 ? '255,232,204' : hue < 0.45 ? '204,222,255' : '242,246,255';
    if (r > 1.2) {
      const halo = ctx.createRadialGradient(x, y, 0, x, y, r * 7);
      halo.addColorStop(0, `rgba(${color},${alpha * 0.32})`);
      halo.addColorStop(1, `rgba(${color},0)`);
      ctx.fillStyle = halo;
      ctx.fillRect(x - r * 7, y - r * 7, r * 14, r * 14);
    }
    ctx.fillStyle = `rgba(${color},${alpha})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

module.exports = { mulberry32, makeNoise, fbm, paintNebula, paintStars };
