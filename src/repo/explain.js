// "Explain" for a file or folder: the material the AI reads. A file is its text with a few facts; a folder is its
// outline, health notes and README. The AI itself is chosen by the user (src/ai).
const MAX_SOURCE = 60_000;

const facts = n => [`Lines: ${n.loc}`, n.commits ? `Commits: ${n.commits} by ${n.authors} people` : 'No git history',
  n.kind === 'dir' ? (n.hot ? `${n.hot} high-risk file${n.hot > 1 ? 's' : ''} inside` : '') : n.hot ? 'Flagged as high change risk (large and changed often)' : ''].filter(Boolean).join(' · ');

// The prompt for a file (its text) or a folder (its contents, health notes and README).
function briefing(session, id, readText) {
  const node = session.data.nodes.find(n => n.id === id);
  if (!node) throw new Error('Unknown file or folder.');
  const where = `Repository: ${session.data.name}\nPath: ${node.path || '(repository root)'}`;
  if (node.kind === 'file') {
    const text = readText(id);
    return `${where}\nLanguage: ${node.lang} · ${facts(node)}\n\n<file>\n${text.length > MAX_SOURCE ? `${text.slice(0, MAX_SOURCE)}\n… (truncated)` : text}\n</file>`;
  }
  const kids = session.data.nodes.filter(n => n.parentId === id).slice(0, 200)
    .map(k => `${k.kind === 'dir' ? `${k.title}/  (${k.files} files, ${k.loc} lines)` : `${k.title}  (${k.lang}, ${k.loc} lines${k.hot ? ', high change risk' : ''})`}`).join('\n');
  const readme = session.data.nodes.find(n => n.parentId === id && /^readme(\.(md|markdown|txt|rst))?$/i.test(n.title));
  const notes = node.healthNotes?.length ? `Health ${node.health}: ${node.healthNotes.join(', ')}` : `Health ${node.health ?? session.data.health.score}`;
  return `${where} (folder)\n${facts(node)} · ${notes}\n\n<contents>\n${kids}\n</contents>${readme ? `\n\n<readme>\n${readText(readme.id).slice(0, 8000)}\n</readme>` : ''}`;
}

module.exports = { briefing };
