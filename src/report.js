// Markdown report of every question, answer and review flag, so decisions can be shared outside the app.
const { entryOf, haloState, nodePath, orphanList } = require('./renderer/model');

const STATUS = { green: 'Done', amber: 'In progress', red: 'Open', grey: 'Not analyzed' };
const oneLine = s => String(s || '').replace(/\s*\n\s*/g, ' ').trim();
const pad = n => String(n).padStart(2, '0');
const stamp = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; // local time
const block = (s, indent) => String(s).trim().replace(/\n/g, `\n${indent}`);

function questionLines(q) {
  const lines = [`- [${q.done ? 'x' : ' '}] **${q.kind || 'question'}**: ${oneLine(q.text)}`];
  if (q.why) lines.push(`  - Why: ${oneLine(q.why)}`);
  if ((q.answer || '').trim()) lines.push(`  - Answer: ${block(q.answer, '    ')}`);
  return lines;
}

function decisionsReport(nodes, state, { fileName = '', now = new Date() } = {}) {
  const ids = nodes.map(n => n.id);
  let total = 0, answered = 0, done = 0;
  for (const id of ids) {
    const e = entryOf(state, id);
    for (const q of e?.questions || []) (total++, q.done && answered++);
    if (haloState(e) === 'green') done++;
  }
  const title = nodes[0]?.title || fileName || 'Document';
  const out = [
    `# Decisions: ${oneLine(title)}`,
    '',
    `Source: ${fileName || title} · Exported ${stamp(now)}`,
    '',
    `${answered} of ${total} questions answered · ${done} of ${nodes.length} sections done`,
    '',
  ];
  for (const n of nodes) {
    const e = entryOf(state, n.id);
    if (!e || (!e.questions?.length && !e.reviewed && !e.summary)) continue;
    const where = nodePath(nodes, n.id).slice(1).join(' › ') || n.title;
    out.push(`## ${oneLine(where)}`, '', `Status: ${STATUS[haloState(e)]}${e.reviewed ? ' · reviewed' : ''}`, '');
    if (e.summary) out.push(`> ${oneLine(e.summary)}`, '');
    for (const q of e.questions || []) out.push(...questionLines(q));
    out.push('');
  }
  const orphans = orphanList(state, ids);
  if (orphans.length) {
    out.push('## Answers from removed sections', '');
    for (const o of orphans) {
      out.push(`### ${oneLine(o.title)}`, '');
      for (const q of o.questions) out.push(...questionLines(q));
      out.push('');
    }
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

module.exports = { decisionsReport };
