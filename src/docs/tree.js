// Turns a flat list of headings (any format) into the node tree the views draw: one node per heading,
// ids made from title slugs, plus an optional preamble. Same rules as the Markdown parser.
const { slugify } = require('../parse');

const words = text => (String(text || '').match(/\S+/g) || []).length;

// heads: [{ level, title, body, ...extra }] in document order. preamble: { body, ...extra } for text before the first heading.
// A single top-level heading at the very start becomes the document title instead of a section.
function buildTree({ fileName, heads, preamble = null, root = {}, titleFromHeading = true }) {
  const minLevel = heads.length ? Math.min(...heads.map(h => h.level)) : 1;
  const tops = heads.filter(h => h.level === minLevel);
  const titleHead = titleFromHeading && heads.length > 1 && heads[0].level === minLevel && tops.length === 1 && !(preamble && preamble.body.trim()) ? heads[0] : null;
  const rest = titleHead ? heads.slice(1) : heads;
  const rootNode = { id: '#root', title: titleHead ? titleHead.title : fileName, depth: 0, parentId: null, topicId: null, body: '', ...root };
  if (titleHead) {
    const { level, title, ...payload } = titleHead;
    Object.assign(rootNode, payload);
  }
  const nodes = [rootNode];
  if (preamble && preamble.body.trim()) nodes.push({ id: '#preamble', title: 'Preamble', depth: 1, parentId: '#root', topicId: '#preamble', ...preamble });
  const taken = new Set();
  const stack = [{ level: titleHead ? titleHead.level : -Infinity, node: rootNode }];
  for (const h of rest) {
    while (stack.length > 1 && stack[stack.length - 1].level >= h.level) stack.pop();
    const parent = stack[stack.length - 1].node;
    const base = parent === rootNode ? slugify(h.title) : `${parent.id}/${slugify(h.title)}`;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    const { level, title, ...payload } = h;
    const node = { id, title: title || 'Untitled', depth: parent.depth + 1, parentId: parent.id, topicId: parent === rootNode ? id : parent.topicId, ...payload };
    nodes.push(node);
    stack.push({ level, node });
  }
  for (const n of nodes) {
    n.body = n.body || '';
    n.words = words(n.body);
  }
  return nodes;
}

module.exports = { buildTree, words };
