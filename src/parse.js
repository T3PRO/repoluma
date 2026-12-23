// Markdown → one node per heading. Every line of the file belongs to exactly one node.
const { marked } = require('marked');

const plain = (tokens = []) =>
  tokens.map(t => (t.tokens ? plain(t.tokens) : t.type === 'html' ? '' : t.text ?? '')).join('');

function slugify(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+|-+$/g, '') || 'section';
}

// Blank a leading YAML front-matter block so its closing `---` can't become a setext heading.
function maskFrontMatter(lines) {
  if (lines[0] !== '---') return lines;
  const end = lines.findIndex((l, i) => i > 0 && (l === '---' || l === '...'));
  return end < 0 ? lines : lines.map((l, i) => (i <= end ? '' : l));
}

// Top-level heading tokens with their 1-based line; null if tokens don't round-trip to the source.
function headingsOf(src) {
  const tokens = marked.lexer(src);
  if (tokens.map(t => t.raw).join('') !== src) return null;
  const heads = [];
  let line = 1;
  for (const t of tokens) {
    if (t.type === 'heading') heads.push({ line, level: t.depth, title: plain(t.tokens).trim() || t.text.trim() || 'Untitled' });
    line += (t.raw.match(/\n/g) || []).length;
  }
  return heads;
}

function parse(content, fileName) {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const N = lines.length;
  const heads = headingsOf(maskFrontMatter(lines).join('\n'));
  const warning = heads ? null : 'Could not map headings to lines; showing the document as one node.';
  const hs = heads || [];
  const titleHead = hs[0]?.level === 1 && hs.filter(h => h.level === 1).length === 1 ? hs[0] : null;
  const rest = titleHead ? hs.slice(1) : hs;
  const firstLine = rest.length ? rest[0].line : N + 1;

  const root = { id: '#root', title: titleHead ? titleHead.title : fileName, depth: 0, parentId: null, topicId: null };
  const nodes = [root];
  if (!titleHead && lines.slice(0, firstLine - 1).some(l => l.trim())) {
    Object.assign(root, { lineStart: 1, lineEnd: 0 });
    nodes.push({ id: '#preamble', title: 'Preamble', depth: 1, parentId: '#root', topicId: '#preamble', lineStart: 1, lineEnd: firstLine - 1 });
  } else {
    Object.assign(root, { lineStart: 1, lineEnd: firstLine - 1 });
  }

  const taken = new Set();
  const stack = [{ level: titleHead ? 1 : 0, node: root }];
  rest.forEach((h, i) => {
    while (stack.length > 1 && stack[stack.length - 1].level >= h.level) stack.pop();
    const parent = stack[stack.length - 1].node;
    const base = parent === root ? slugify(h.title) : `${parent.id}/${slugify(h.title)}`;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    const node = {
      id, title: h.title, depth: parent.depth + 1, parentId: parent.id,
      topicId: parent === root ? id : parent.topicId,
      lineStart: h.line, lineEnd: (rest[i + 1]?.line ?? N + 1) - 1,
    };
    nodes.push(node);
    stack.push({ level: h.level, node });
  });

  for (const n of nodes) {
    n.body = lines.slice(n.lineStart - 1, n.lineEnd).join('\n');
    n.words = (n.body.match(/\S+/g) || []).length;
  }
  return { nodes, warning };
}

module.exports = { parse, slugify };
