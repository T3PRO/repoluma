// The page side of the files check: waits while scripts/files-smoke.cjs drives this window with real drag events.
(async () => {
  for (let t = 0; t < 240000; t += 200) {
    if (window.__filesCheck?.done) { if (window.__filesCheck.error) throw new Error(window.__filesCheck.error); return `Files checks passed: ${window.__filesCheck.passed.join(', ')}`; }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('The files check did not finish');
})()
