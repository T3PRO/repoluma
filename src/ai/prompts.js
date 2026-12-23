// What RepoLuma asks an AI, and how. Every prompt starts with the same description of the app, so the AI knows
// where its answer appears and writes for that place: short, specific, and in the shape the interface shows.

const APP = `You are the AI assistant built into RepoLuma, a desktop app that helps people understand Git repositories, codebases, documents (Markdown, PDF, Word, spreadsheets, CSV, text) and data models (Django, SQLAlchemy and SQLModel models, SQL tables, Alembic migrations).
RepoLuma reads files itself and never runs code or changes files. You only read the material in this message and answer.
Do not use tools, do not run commands, do not browse, do not look for other files: everything you need is here.
Your answer goes straight into RepoLuma's interface, so follow the output format exactly and keep to the length limits.
Be specific to the material. Never invent facts, names or code that are not shown. If something is unclear, say so in a question rather than guessing.
Write plain, short sentences in the language of the material.`;

const KIND = {
  md: 'a Markdown document', txt: 'a plain-text document', pdf: 'a PDF document (text taken from its pages)', docx: 'a Word document',
  sheet: 'a spreadsheet. Its nodes are sheets, tables and columns, and their text is a data profile (types, empty values, statistics, examples)',
  code: 'a code, SQL or configuration file. Its nodes are the parts of the file (statements, functions, keys), and their text is source text; a line that ends in "… N lines" stands for a part shown in its own node',
  csv: 'a CSV data file. Its nodes are the table and its columns, and their text is a data profile (types, empty values, statistics, examples)',
};

// Document analysis: one summary, status and question list per node, plus links between nodes.
function analysisPrompt(format = 'md', { title = '' } = {}) {
  const data = format === 'sheet' || format === 'csv';
  return `${APP}

TASK: analyze ${KIND[format] || KIND.md}${title ? ` called "${title}"` : ''} for a reader who must understand it and make decisions.
WHERE YOUR ANSWER APPEARS: RepoLuma shows the document as a map of sections, a skill-tree sky where a section lights up when its questions are answered, and a reader panel.
- Your summary is the first line the reader sees for a section.
- Your questions become checkboxes with an answer box; the reader ticks them off. A section turns green when all are answered.
- Your status colours the section: "clear" (nothing to answer), "open" (needs answers), "risk" (a serious risk is open).
- Your links draw relation lines between sections when the reader turns RELATIONS on.

The document arrives as <node> blocks; together they are the whole document. The node with id "#root" stands for the document as a whole.
For EVERY node id given, return:
- summary: one plain sentence of at most 30 words (for "#root", summarize the whole document).
- questions: 0-6 questions the reader must answer before acting on that ${data ? 'part of the data' : 'section'}. kind is one of:
  gap (missing information), decision (a choice that must be made), risk (something that could go wrong), clarify (an ambiguous statement).
  Each question must be specific to the text and answerable in a few words or a decision; never generic, never a duplicate of another node's question.
  "why" says in one sentence (at most 20 words) why it matters.
- status: "clear" if nothing needs answering, "risk" if a serious risk question exists, otherwise "open".
Also return links: meaningful relations between nodes that are NOT parent/child (dependency, conflict, same concern), at most twice the number of nodes, each with a reason of at most 12 words.
${data ? 'For data, ask about meaning, units, data quality, missing values, keys, personal data and the decisions the data supports.\n' : ''}Text marked [shortened] was cut to fit; do not ask about the missing part.
Use only the node ids given.`;
}

// "Explain" for a file or folder in the file inspector.
const EXPLAIN_FILE = `${APP}

TASK: brief a teammate who is new to this codebase about one file or folder.
WHERE YOUR ANSWER APPEARS: in RepoLuma's file inspector, next to the file's source, blame, history, owners and change-risk numbers. Do not repeat those numbers.
Write Markdown with exactly these sections, each short and specific to the material given:
## Purpose — one or two sentences.
## How it works — the main flow, naming real functions, classes or files that are shown.
## How it connects — what it uses and what uses it, as far as the material shows (imports, calls, folder contents).
## Watch out — risks, smells or surprising behaviour you can see (write "Nothing stands out" if so).
## Questions to ask — two or three questions a reviewer should ask the owners.
Stay under 320 words.`;

// "Explain" for a data model or table in the MODELS inspector.
const EXPLAIN_MODEL = `${APP}

TASK: explain one data model (a Django, SQLAlchemy or SQLModel model, or an SQL table) to a developer who must change or query it.
WHERE YOUR ANSWER APPEARS: in RepoLuma's MODELS inspector, next to the full field list, the relations drawn on the diagram and the comparison between Django and SQL. Do not list every field again.
Write Markdown with exactly these sections:
## What it stores — what one row means in the business domain, in one or two sentences.
## Relations — how it connects to the models it points at and that point at it: cardinality, what deleting a row does (on_delete / ON DELETE), join tables.
## Integrity — keys, uniqueness, nullability and indexes that matter; anything missing or risky (for example a nullable foreign key, a missing index on a frequent filter, cascade deletes, or differences between Django and SQL if given).
## Questions to ask — two or three questions for the owners.
Stay under 280 words.`;

const TEST_PROMPT = `${APP}

TASK: a connection check from RepoLuma's settings. Reply with ok set to true, and in "model" the name of the model answering if you know it, else "unknown".`;
const TEST_SCHEMA = { type: 'object', required: ['ok', 'model'], properties: { ok: { type: 'boolean' }, model: { type: 'string' } } };

const ANALYSIS_SCHEMA = {
  type: 'object',
  required: ['nodes', 'links'],
  properties: {
    nodes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'summary', 'status', 'questions'],
        properties: {
          id: { type: 'string' },
          summary: { type: 'string' },
          status: { type: 'string', enum: ['clear', 'open', 'risk'] },
          questions: {
            type: 'array',
            items: {
              type: 'object',
              required: ['text', 'why', 'kind'],
              properties: { text: { type: 'string' }, why: { type: 'string' }, kind: { type: 'string', enum: ['gap', 'decision', 'risk', 'clarify'] } },
            },
          },
        },
      },
    },
    links: {
      type: 'array',
      items: { type: 'object', required: ['from', 'to', 'reason'], properties: { from: { type: 'string' }, to: { type: 'string' }, reason: { type: 'string' } } },
    },
  },
};

// One model or table as text for EXPLAIN_MODEL: fields, relations, Meta and, when known, its match on the other side.
function modelBriefing(schema, e, { counterpart = null, pair = null, other = null } = {}) {
  const name = id => schema.entities.find(x => x.id === id)?.name || id;
  const field = f => {
    const bits = [f.type || '', f.pk && 'primary key', f.target && `→ ${name(f.target)}${f.onDelete ? ` (on delete ${f.onDelete})` : ''}`, f.unique && !f.pk && 'unique', f.null ? 'nullable' : '',
      f.index && !f.unique && !f.pk && 'indexed', f.default !== undefined && f.default !== null && f.default !== '' && `default ${String(f.default).slice(0, 40)}`,
      f.choices?.length && `choices: ${f.choices.slice(0, 8).map(c => c[0]).join(', ')}${f.choices.length > 8 ? ', …' : ''}`, f.inherited && `inherited from ${f.inherited}`,
      (f.kw?.help_text || f.comment) && `"${String(f.kw?.help_text || f.comment).slice(0, 120)}"`].filter(Boolean);
    return `- ${f.name}${f.column && f.column !== f.name ? ` (column ${f.column})` : ''}: ${bits.join(', ')}`;
  };
  const out = schema.relations.filter(r => r.from === e.id && r.kind !== 'extends' && r.kind !== 'proxy').map(r => `- ${r.fromField || '(model)'} → ${name(r.to)} (${r.kind}${r.onDelete ? `, on delete ${r.onDelete}` : ''}${r.through ? `, through ${name(r.through)}` : ''}${r.table ? `, join table ${r.table}` : ''})`);
  const inn = schema.relations.filter(r => r.to === e.id && r.kind !== 'extends' && r.kind !== 'proxy').map(r => `- ${name(r.from)}.${r.fromField || '?'} (${r.kind}${r.onDelete ? `, on delete ${r.onDelete}` : ''})`);
  const meta = e.meta || {};
  const lines = [
    `Source: ${schema.source === 'sql' ? `SQL schema (${schema.dialect || 'generic'})${schema.alembic ? ', from Alembic migrations' : ''}` : { sqlalchemy: 'SQLAlchemy models', sqlmodel: 'SQLModel models' }[e.orm] || 'Django models'}`,
    `${schema.source === 'sql' ? 'Table' : 'Model'}: ${e.name}${e.app ? ` in app ${e.app}` : ''}${e.table ? `, table ${e.table}` : ''}${e.kind && e.kind !== 'model' && e.kind !== 'table' ? ` (${e.kind})` : ''}${e.join ? ' (join table)' : ''}`,
    e.doc ? `Description: ${e.doc}` : '',
    '', `Fields (${e.fields.length}):`, ...e.fields.slice(0, 120).map(field),
    out.length ? `\nPoints at:\n${out.join('\n')}` : '', inn.length ? `\nPointed at by:\n${inn.slice(0, 60).join('\n')}` : '',
    meta.ordering ? `\nOrdering: ${[].concat(meta.ordering).join(', ')}` : '',
    meta.unique_together ? `Unique together: ${JSON.stringify(meta.unique_together)}` : '',
    meta.indexes?.length ? `Indexes: ${meta.indexes.map(i => `${i.name || '(unnamed)'} (${(i.fields || i.columns || []).join(', ')})${i.unique ? ' unique' : ''}`).join('; ')}` : '',
    meta.constraints?.length ? `Constraints: ${meta.constraints.map(c => `${c.kind || ''} ${c.name || ''} ${(c.fields || c.columns || []).join(', ') || c.expr || ''}`.trim()).join('; ')}` : '',
    e.view?.body ? `\nView query:\n${e.view.body.slice(0, 2000)}` : '',
    counterpart ? `\nMatching ${other === 'sql' ? 'SQL table' : { sqlalchemy: 'SQLAlchemy model', sqlmodel: 'SQLModel model' }[counterpart.orm] || 'Django model'}: ${counterpart.name}${pair && !pair.ok ? `; differences: ${pair.fields.filter(f => f.status !== 'ok').map(f => `${f.status} ${f.field || f.column}${f.note ? ` (${f.note})` : ''}`).join('; ')}` : '; in sync'}` : '',
  ];
  return lines.filter(l => l !== '').join('\n');
}

module.exports = { APP, analysisPrompt, EXPLAIN_FILE, EXPLAIN_MODEL, TEST_PROMPT, TEST_SCHEMA, ANALYSIS_SCHEMA, modelBriefing };
