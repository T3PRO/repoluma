// Run with REPOLUMA_SMOKE=1 and REPOLUMA_SMOKE_SCRIPT=scripts/ui-check.js, and --window <file.md> (a document window).
// Uses real Electron input events for click, pan and divider drag; no browser dependency.
const path = require('path');
const { app } = require('electron');
// The AI part of the check talks to a stand-in Claude, never to a real AI. Its answers go to a fresh data folder, so
// every run starts from a document that was never analyzed.
process.env.REPOLUMA_AI_TOOLS = 'claude';
process.env.REPOLUMA_CLAUDE = path.join(__dirname, 'fake-ai', 'claude');
const fs = require('fs');
const os = require('os');
process.env.XDG_DATA_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'repoluma-ui-data-'));
process.on('exit', () => fs.rmSync(process.env.XDG_DATA_HOME, { recursive: true, force: true }));
app.on('browser-window-created', (_e, win) => {
  win.webContents.once('did-finish-load', async () => {
    const page = js => win.webContents.executeJavaScript(js);
    const mouse = (type, x, y, extra = {}) => win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...extra });
    const wait = ms => new Promise(r => setTimeout(r, ms));
    try {
      await wait(1000);
      const point = await page(`(() => { const n = document.querySelector('[data-node="architecture"]'); const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      mouse('mouseDown', point.x, point.y, { button: 'left', clickCount: 1 });
      mouse('mouseUp', point.x, point.y, { button: 'left', clickCount: 1 });
      await wait(80);
      if (!await page(`document.querySelector('#panel').classList.contains('open') && document.querySelector('#panel h2').textContent === 'Architecture'`)) throw new Error('Real mouse click did not open the section');
      await page(`document.querySelector('[data-act="close"]').click()`);
      const grip = await page(`(() => { const r = document.querySelector('[data-resize="sidebar"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-width')) }; })()`);
      await page(`window.__pointerLog = []; ['pointerdown','pointermove','pointerup'].forEach(type => window.addEventListener(type, e => window.__pointerLog.push([type, e.clientX, e.clientY, e.target.className]), { capture: true }));`);
      mouse('mouseMove', grip.x, grip.y);
      await wait(40);
      mouse('mouseDown', grip.x, grip.y, { button: 'left', clickCount: 1 });
      await wait(40);
      mouse('mouseMove', grip.x + 55, grip.y, { button: 'left' });
      await wait(40);
      mouse('mouseUp', grip.x + 55, grip.y, { button: 'left', clickCount: 1 });
      await wait(80);
      if (!await page(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-width')) >= ${grip.width + 50}`)) throw new Error('Divider drag did not resize the sidebar: ' + await page(`JSON.stringify({ width: getComputedStyle(document.documentElement).getPropertyValue('--sidebar-width'), events: window.__pointerLog })`));
      const pan = await page(`(() => { const r = document.querySelector('#graph').getBoundingClientRect(); return { x: r.right - 80, y: r.bottom - 80, before: document.querySelector('.viewport').getAttribute('transform') }; })()`);
      mouse('mouseDown', pan.x, pan.y, { button: 'left', clickCount: 1 });
      await wait(40);
      mouse('mouseMove', pan.x - 80, pan.y - 50, { button: 'left' });
      await wait(40);
      mouse('mouseUp', pan.x - 80, pan.y - 50, { button: 'left', clickCount: 1 });
      await wait(80);
      const after = await page(`document.querySelector('.viewport').getAttribute('transform')`);
      if (after === pan.before) throw new Error('Real mouse drag did not pan the graph: ' + await page(`JSON.stringify({ events: window.__pointerLog, rect: document.querySelector('#graph').getBoundingClientRect().toJSON(), transform: document.querySelector('.viewport').getAttribute('transform') })`));
      await page(`window.__atlasInputPassed = true; document.querySelector('#btn-fit').click()`);
      console.log('UI real mouse: select, resize and pan passed');
    } catch (e) {
      console.error(`UI input failure: ${e.message}`); app.exit(1);
    }
  });
});
require('../main');
