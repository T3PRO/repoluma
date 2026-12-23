// What a file is, from its name and its content. RepoLuma opens documents and other text as tabs, and data models (SQL
// with tables, Python models, databases) as a diagram. Runs in the document worker, because it may read a large dump.
const fs = require('fs');
const path = require('path');
const { formatOf } = require('./formats');
const { buildSchemas, SQL_EXT, PY_EXT } = require('../schema');
const { head, isPgDump, isSqlite, isUtf16 } = require('../schema/read');

const starts = (buf, bytes, at = 0) => bytes.every((b, i) => buf[at + i] === b);
// Why a file that is not text cannot be opened, in words that say what to do.
function binaryKind(buf, name) {
  if (starts(buf, [0x50, 0x4b, 3, 4]) || starts(buf, [0x52, 0x61, 0x72, 0x21]) || starts(buf, [0x37, 0x7a, 0xbc, 0xaf])) return `${name} is an archive. Unpack it and drop the files or the folder.`;
  if (starts(buf, [0x1f, 0x8b]) || starts(buf, [0x42, 0x5a, 0x68]) || starts(buf, [0xfd, 0x37, 0x7a, 0x58]) || starts(buf, [0x28, 0xb5, 0x2f, 0xfd])) return `${name} is compressed. Unpack it first.`;
  if (starts(buf, [0x89, 0x50, 0x4e, 0x47]) || starts(buf, [0xff, 0xd8, 0xff]) || starts(buf, [0x47, 0x49, 0x46, 0x38]) || starts(buf, [0x57, 0x45, 0x42, 0x50], 8)) return `${name} is a picture. RepoLuma opens documents, SQL, data and code.`;
  return `${name} is a binary file. RepoLuma opens documents, SQL, data and code.`;
}

// → { as: 'document' | 'models' | 'text' | null, tables, models, reason (when null) }
function kindOf(abs) {
  const name = path.basename(abs);
  if (!fs.statSync(abs).isFile()) return { as: null, reason: `${name} is not a file.` };
  if (formatOf(abs)) return { as: 'document' };
  const start = head(abs, 8192);
  const database = isPgDump(start) || isSqlite(start);
  if (database || SQL_EXT.test(abs) || PY_EXT.test(abs)) {
    const d = buildSchemas({ extra: [abs] });
    const tables = d.sql?.entities.length || 0;
    const models = d.sqlFiles[0]?.models || 0;
    if (tables || models) return { as: 'models', tables, models };
    if (d.sqlFiles[0]?.failed) return { as: null, reason: d.warnings[0] };
    if (database) return { as: null, reason: `${name} holds no tables.` };
  }
  if (!isUtf16(start) && start.includes(0)) return { as: null, reason: binaryKind(start, name) };
  return { as: 'text' };
}

module.exports = { kindOf };
