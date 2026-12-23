// Frame timing of the MODELS view, as the user sees it: real animated pans at three zoom levels, a zoom and a pan with a
// model in focus, rendered offscreen at 60 frames per second. Run with REPOLUMA_SMOKE=1 REPOLUMA_SMOKE_FRAMES=1
// REPOLUMA_SMOKE_SCRIPT=scripts/models-frames.js and a folder with data models, for example: electron . test/fixtures
(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const assert = (value, message) => { if (!value) throw new Error(message); };
  document.querySelector('#view-switch [data-view="models"]').click();
  for (let i = 0; i < 200 && !document.querySelector('.mv-host')?.__mv; i++) await wait(100);
  await wait(1200);
  const mv = document.querySelector('.mv-host').__mv;
  const runs = [];
  for (const s of [0.14, 0.4, 0.8]) {
    mv.center(s);
    await wait(700);
    runs.push([`pan at zoom ${s}`, await mv.glide({ ms: 2000, dx: -900, dy: -300 })]);
  }
  mv.center(0.25);
  await wait(700);
  runs.push(['zoom 0.25 → 1', await mv.glide({ ms: 2000, dx: 0, dy: 0, zoom: 4 })]);
  for (const [name, r] of runs) {
    assert(r.fps >= 50, `${name}: ${r.fps} frames per second`);
    assert(r.interval.p95 <= 25, `${name}: slow frames (${JSON.stringify(r.interval)})`);
  }
  return `MODELS frame timing passed: ${runs.map(([name, r]) => `${name} ${r.fps} fps (longest frame ${r.interval.max} ms)`).join(' · ')}`;
})()
