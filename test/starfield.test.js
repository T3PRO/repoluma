const test = require('node:test');
const assert = require('node:assert/strict');
const { mulberry32, makeNoise, fbm } = require('../src/renderer/starfield');

test('the sky noise is deterministic, smooth and stays within 0..1', () => {
  const a = mulberry32(5), b = mulberry32(5);
  for (let i = 0; i < 20; i++) assert.equal(a(), b());
  const noise = makeNoise(3), again = makeNoise(3);
  let min = 1, max = 0;
  for (let i = 0; i < 2000; i++) {
    const x = i * 0.137, y = i * 0.071;
    const v = fbm(noise, x, y);
    assert.equal(v, fbm(again, x, y));
    min = Math.min(min, v); max = Math.max(max, v);
    assert(Math.abs(noise(x, y) - noise(x + 0.001, y)) < 0.02, 'no jumps between close points');
  }
  assert(min >= 0 && max <= 1 && max - min > 0.3, `noise spans a useful range (${min}..${max})`);
  assert.notEqual(fbm(makeNoise(1), 1.5, 2.5), fbm(makeNoise(2), 1.5, 2.5));
});
