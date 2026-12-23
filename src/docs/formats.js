// File formats RepoLuma can open, by file extension. Shared by the main process and the renderer.
const { langOf } = require('../repo/langs');

// Documents: a repository's library lists these.
const FORMATS = [
  { id: 'md', label: 'Markdown', short: 'MD', ext: ['md', 'markdown', 'mdx'], color: '#3fd8ff' },
  { id: 'pdf', label: 'PDF', short: 'PDF', ext: ['pdf'], color: '#ff6b6b' },
  { id: 'docx', label: 'Word', short: 'DOC', ext: ['docx', 'doc', 'odt', 'rtf'], color: '#5c9dff' },
  { id: 'sheet', label: 'Spreadsheet', short: 'XLS', ext: ['xlsx', 'xlsm', 'xls', 'ods'], color: '#3cf0a6' },
  { id: 'csv', label: 'CSV', short: 'CSV', ext: ['csv', 'tsv', 'tab'], color: '#ffc65c' },
  { id: 'txt', label: 'Text', short: 'TXT', ext: ['txt', 'text', 'log', 'rst', 'adoc', 'asciidoc', 'org'], color: '#c9a6ff' },
];
// Every other text file (SQL scripts, JSON, YAML, configuration, source code) can be opened on its own, as 'code'.
const CODE = { id: 'code', label: 'Code and data', short: 'CODE', ext: [], color: '#ff9b57' };
const GROUPS = [
  { name: 'SQL and databases', extensions: ['sql', 'ddl', 'psql', 'pgsql', 'mysql', 'dump', 'backup', 'sqlite', 'sqlite3', 'db', 'db3'] },
  { name: 'Data and configuration', extensions: ['json', 'jsonc', 'json5', 'jsonl', 'ndjson', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'properties', 'xml', 'tf', 'graphql', 'proto'] },
  { name: 'Source code', extensions: ['py', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'java', 'kt', 'go', 'rs', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'rb', 'swift', 'sh', 'bash', 'ps1', 'bat', 'html', 'css', 'scss', 'vue', 'svelte'] },
];
const BY_EXT = new Map(FORMATS.flatMap(f => f.ext.map(e => [e, f])));

const extOf = file => {
  const base = String(file || '').split(/[\\/]/).pop();
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};
const formatOf = file => BY_EXT.get(extOf(file)) || null;
const isDocument = file => !!formatOf(file);
const DATABASE = new Set(['dump', 'backup', 'sqlite', 'sqlite3', 'db', 'db3']);
// The small coloured label of a file: its document format, or the language of any other file.
function badgeOf(file) {
  const f = formatOf(file);
  if (f) return { short: f.short, color: f.color, label: f.label };
  if (DATABASE.has(extOf(file))) return { short: 'DB', color: '#7fe08a', label: 'Database' };
  const lang = langOf(String(file || '').replace(/\\/g, '/'));
  const ext = extOf(file);
  const short = { YAML: 'YAML', Env: 'ENV', Dockerfile: 'DOCK', Makefile: 'MAKE' }[lang.name] || (ext && ext.length <= 4 ? ext.toUpperCase() : lang.name === 'SQL' ? 'SQL' : 'FILE');
  return { short, color: lang.color, label: lang.name === 'Other' ? 'Text' : lang.name };
}
// Formats parsed off the main thread (binary containers or possibly very large tables).
const HEAVY = new Set(['pdf', 'docx', 'sheet', 'csv']);
// Formats that need LibreOffice to become .docx first.
const CONVERT = new Set(['doc', 'odt', 'rtf']);
const ALL_EXTENSIONS = FORMATS.flatMap(f => f.ext);

module.exports = { FORMATS, CODE, GROUPS, extOf, formatOf, badgeOf, isDocument, HEAVY, CONVERT, ALL_EXTENSIONS };
