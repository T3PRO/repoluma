// Document analysis data shared by every AI tool: the input (one <node> block per section, shortened fairly to fit the
// tool's budget) and the cleaning of the answer (known ids only, one entry per node, no duplicate or parent links).
const { ANALYSIS_SCHEMA } = require('./ai/prompts');

const MAX_INPUT = 320_000; // characters; about 80k tokens

// Long documents are shortened fairly: small sections stay whole, the largest ones share what is left.
function budgets(lengths, total = MAX_INPUT) {
  const out = lengths.slice();
  if (lengths.reduce((a, b) => a + b, 0) <= total) return out;
  const order = lengths.map((len, i) => [len, i]).sort((a, b) => a[0] - b[0]);
  let left = total;
  order.forEach(([len, i], k) => {
    const share = Math.floor(left / (order.length - k));
    out[i] = Math.min(len, share);
    left -= out[i];
  });
  return out;
}

const escAttr = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function buildInput(nodes, maxChars = MAX_INPUT) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const pathOf = n => {
    const parts = [];
    for (let c = n; c && c.id !== '#root'; c = byId.get(c.parentId)) parts.unshift(c.title);
    return parts.join(' › ') || n.title;
  };
  const caps = budgets(nodes.map(n => (n.body || '').length), maxChars);
  return nodes
    .map((n, i) => {
      const body = n.body || '';
      const text = body.length > caps[i] ? `${body.slice(0, Math.max(0, caps[i] - 14))} … [shortened]` : body;
      return `<node id="${escAttr(n.id)}" path="${escAttr(pathOf(n))}">\n${text.replace(/<\/node>/gi, '<\\/node>')}\n</node>`;
    })
    .join('\n\n');
}

const KINDS = new Set(['gap', 'decision', 'risk', 'clarify']);
const STATUSES = new Set(['clear', 'open', 'risk']);
const str = v => (typeof v === 'string' ? v.trim() : '');

// Keep only what matches the parsed doc: known ids, one entry per node, no self/duplicate/parent-child links.
function cleanResult(out, nodes) {
  const parentOf = new Map(nodes.map(n => [n.id, n.parentId]));
  const result = { nodes: [], links: [] };
  const seenNodes = new Set();
  for (const n of out.nodes || []) {
    if (!n || !parentOf.has(n.id) || seenNodes.has(n.id)) continue;
    seenNodes.add(n.id);
    result.nodes.push({
      id: n.id,
      summary: str(n.summary),
      status: STATUSES.has(n.status) ? n.status : 'open',
      questions: (Array.isArray(n.questions) ? n.questions : [])
        .filter(q => q && str(q.text))
        .slice(0, 8)
        .map(q => ({ text: str(q.text), why: str(q.why), kind: KINDS.has(q.kind) ? q.kind : 'clarify' })),
    });
  }
  const seenLinks = new Set();
  for (const l of out.links || []) {
    if (!l || !parentOf.has(l.from) || !parentOf.has(l.to) || l.from === l.to) continue;
    if (parentOf.get(l.from) === l.to || parentOf.get(l.to) === l.from) continue;
    const key = [l.from, l.to].sort().join('\n');
    if (seenLinks.has(key)) continue;
    seenLinks.add(key);
    result.links.push({ from: l.from, to: l.to, reason: str(l.reason) });
  }
  return result;
}

module.exports = { SCHEMA: ANALYSIS_SCHEMA, MAX_INPUT, buildInput, budgets, cleanResult };
