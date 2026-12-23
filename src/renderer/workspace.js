// Panel widths with native pointer capture and CSS variables; focus mode and the topics toggle.
const MIN_STAGE = 160; // the graph always keeps at least this much room
const INITIAL = { sidebar: 270, reader: 460 };

export function setupWorkspace() {
  const body = document.body, root = document.documentElement;
  const panel = document.getElementById('panel');
  const hud = document.getElementById('hud');
  let focus = false;
  const grips = [...document.querySelectorAll('[data-resize]')];
  const store = {
    get: k => { try { return Number(localStorage.getItem(k)); } catch { return 0; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  };
  const sidebarSpace = () => (focus || body.classList.contains('sidebar-hidden') || !hud.offsetWidth ? 0 : hud.getBoundingClientRect().width);
  function bounds(kind) {
    const W = Math.max(720, window.innerWidth);
    return kind === 'sidebar' ? [200, Math.max(200, Math.min(520, W - 520))] : [300, Math.max(300, W - sidebarSpace() - MIN_STAGE)];
  }
  const current = kind => parseFloat(root.style.getPropertyValue(`--${kind}-width`)) || INITIAL[kind];
  // What the user asked for; the shown width is this clamped to the window, so a small window never shrinks it for good.
  const desired = {};
  function width(kind, value, remember = true) {
    if (remember) desired[kind] = value;
    const [min, max] = bounds(kind);
    const px = Math.round(Math.min(max, Math.max(min, value)));
    root.style.setProperty(`--${kind}-width`, `${px}px`);
    const grip = grips.find(g => g.dataset.resize === kind);
    grip.setAttribute('aria-valuemin', min);
    grip.setAttribute('aria-valuemax', Math.round(max));
    grip.setAttribute('aria-valuenow', px);
    grip.dataset.px = px;
    return px;
  }
  for (const grip of grips) {
    const kind = grip.dataset.resize;
    const save = () => { desired[kind] = current(kind); store.set(`mdgraph-${kind}-width`, desired[kind]); };
    width(kind, store.get(`mdgraph-${kind}-width`) || INITIAL[kind]);
    let drag = null;
    grip.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      const start = grip.parentElement.getBoundingClientRect().width;
      if (kind === 'reader') panel.classList.remove('wide');
      drag = { x: e.clientX, width: start };
      width(kind, start);
      grip.setPointerCapture(e.pointerId);
      grip.classList.add('dragging');
      body.classList.add('resizing');
    });
    grip.addEventListener('pointermove', e => {
      if (drag) width(kind, drag.width + (e.clientX - drag.x) * (kind === 'sidebar' ? 1 : -1));
    });
    const stop = () => { if (drag) save(); drag = null; grip.classList.remove('dragging'); body.classList.remove('resizing'); };
    grip.addEventListener('pointerup', stop);
    grip.addEventListener('pointercancel', stop);
    // Double-click jumps between the default width and the widest the window allows.
    grip.addEventListener('dblclick', () => {
      if (kind === 'reader') panel.classList.remove('wide');
      const max = bounds(kind)[1];
      width(kind, Math.abs(current(kind) - INITIAL[kind]) < 4 ? max : INITIAL[kind]);
      save();
    });
    grip.addEventListener('keydown', e => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      if (kind === 'reader') panel.classList.remove('wide');
      const step = (e.shiftKey ? 96 : 24) * (e.key === 'ArrowRight' ? 1 : -1) * (kind === 'sidebar' ? 1 : -1);
      width(kind, e.key === 'Home' ? INITIAL[kind] : e.key === 'End' ? bounds(kind)[1] : current(kind) + step);
      save();
    });
  }
  const refit = () => grips.forEach(g => width(g.dataset.resize, desired[g.dataset.resize], false));
  window.addEventListener('resize', refit);
  new ResizeObserver(refit).observe(hud);
  const toggleFocus = () => {
    focus = !focus;
    body.classList.toggle('focus-mode', focus);
    document.getElementById('btn-focus').setAttribute('aria-pressed', focus);
    refit();
  };
  const toggleSidebar = () => {
    body.classList.toggle('sidebar-hidden');
    if (focus) toggleFocus();
    document.getElementById('btn-sidebar').setAttribute('aria-pressed', body.classList.contains('sidebar-hidden'));
    refit();
  };
  document.getElementById('btn-focus').onclick = toggleFocus;
  window.addEventListener('atlas-reader-open', () => { if (focus) toggleFocus(); });
  document.getElementById('btn-sidebar').onclick = toggleSidebar;
  return { toggleFocus, toggleSidebar, isFocus: () => focus };
}
