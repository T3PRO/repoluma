// The source text of one section of a code or data file (made by src/docs/source.js): numbered lines, where a line that
// stands for a section inside it opens that section. Long sections show a part at a time; colours follow when the
// highlighter has loaded.
import { esc } from './model.js';

const PAGE = 3000;
const FOLD = /  … [\d,]+ lines$/;
const CUT = /^… [\d,]+ more lines are not shown here$/;

// Numbered lines as HTML, for text that is a run of lines from one file.
export const sourceRows = (html, from = 1) => html.map((l, i) => `<div class="sl"><span class="ln">${from + i}</span><code>${l || ' '}</code></div>`).join('');

// host: an empty element; kids: the sections inside this one, in order; highlighter: () => Promise of the highlight module.
export function mountSource(host, { node, kids, lang, highlighter }) {
  const body = String(node.body || '').split('\n');
  const cut = CUT.test(body[body.length - 1]) ? body.pop() : '';
  const folds = new Map((node.folds || []).map((at, i) => [at, kids[i]]));
  const jumps = new Map(node.jumps || []);
  const numbers = [];
  let next = node.lineStart || 1;
  body.forEach((_, i) => { next = jumps.get(i) ?? next; numbers.push(next++); });
  const tails = body.map((l, i) => (folds.has(i) ? FOLD.exec(l)?.[0].trim() || '' : ''));
  const code = body.map((l, i) => (tails[i] ? l.replace(FOLD, '') : l));
  let html = code.map(esc), shown = 0, live = true;

  const row = i => {
    const kid = folds.get(i);
    const inner = `<span class="ln">${numbers[i]}</span><code>${html[i] || ' '}${tails[i] ? `  <em>${esc(tails[i])}</em>` : ''}</code>`;
    return kid ? `<button type="button" class="sl" data-fly="${esc(kid.id)}" title="Open ${esc(kid.title)}">${inner}</button>` : `<div class="sl">${inner}</div>`;
  };
  host.innerHTML = '<div class="src"></div><div class="src-more" hidden></div>';
  const [list, foot] = host.children;
  function more() {
    const to = Math.min(body.length, shown + PAGE);
    list.insertAdjacentHTML('beforeend', body.slice(shown, to).map((_, k) => row(shown + k)).join(''));
    shown = to;
    const rest = body.length - shown;
    foot.hidden = !rest && !cut;
    foot.innerHTML = rest ? `<button type="button">SHOW ${Math.min(PAGE, rest).toLocaleString('en')} MORE</button><span>${rest.toLocaleString('en')} more lines in this section</span>` : esc(cut.replace(/^… /, ''));
  }
  foot.onclick = e => { if (e.target.closest('button')) more(); };
  more();
  highlighter?.().then(m => {
    if (!live) return;
    html = m.highlightLines(code.join('\n'), lang);
    const top = list.scrollLeft;
    list.innerHTML = body.slice(0, shown).map((_, i) => row(i)).join('');
    list.scrollLeft = top;
  }).catch(() => {}); // plain text stays readable without colours
  return { destroy() { live = false; } };
}
