// Data models in a repository, or in files opened on their own: finds Django model files, SQLAlchemy and SQLModel models
// (FastAPI and Flask projects), SQL schema files and Alembic migrations, reads them into schemas, and compares the two
// sides (which models match which tables, and where fields and columns disagree).
const fs = require('fs');
const path = require('path');
const { djangoSchema, isModelsFile, isSettingsFile, skipPath } = require('./django');
const { sqlSchema, migrationOrder } = require('./sql');
const { sqlalchemySchema, mergeModelSchemas, isAlchemySource } = require('./sqlalchemy');
const { alembicMigrations, isAlembicPath, isAlembicSource } = require('./alembic');
const { textProblems, schemaProblems } = require('./checks');
const { readSql } = require('./read');

const SQL_EXT = /\.(sql|ddl|psql|pgsql|mysql)$/i;
const PY_EXT = /\.py$/i;
const MB = 1024 * 1024;
const MAX_PY = 2 * MB;
const MAX_SQL = 64 * MB; // larger files of a repository are read only when they are ticked
const MAX_PY_TOTAL = 120 * MB;
const MAX_DATA_CHECK = MB;
const ALEMBIC = 'alembic:';
const HAS_SCHEMA = /\bcreate\s+(?:or\s+replace\s+)?(?:\w+\s+)*?(table|view|type)\b|\balter\s+table\b/i;

// rel paths → { django, settings, sql, other } candidate lists.
function candidates(files) {
  const all = [...files];
  return {
    django: all.filter(p => isModelsFile(p) && !skipPath(p)),
    settings: all.filter(p => isSettingsFile(p) && !skipPath(p)),
    sql: migrationOrder(all.filter(p => SQL_EXT.test(p) && !/(^|\/)(node_modules|vendor)\//.test(p))),
    python: all.filter(p => p.endsWith('.py') && !isModelsFile(p) && !skipPath(p) && !/(^|\/)tests?(_[^/]*)?\.py$|(^|\/)tests?\//.test(p)),
  };
}

const readText = (abs, max) => {
  try {
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size > max) return null;
    return fs.readFileSync(abs, 'utf8');
  } catch { return null; }
};
const sizeOf = abs => { try { return fs.statSync(abs).size; } catch { return 0; } };
const real = schema => schema?.entities.filter(e => e.kind !== 'external').length || 0;

// Django, SQLAlchemy and SQLModel classes of the candidate files → one schema, or null.
function readModels(c, readPy, warnings) {
  // Models can live outside models.py: other Python files that subclass models.Model are read too.
  let total = 0;
  const py = [];
  for (const rel of [...c.settings, ...c.django]) { const text = readPy(rel); if (text !== null) { py.push({ path: rel, text }); total += text.length; } }
  if (c.django.length || py.some(f => /django/.test(f.text))) {
    for (const rel of c.python) {
      if (total > MAX_PY_TOTAL) { warnings.push('Many Python files: only part of them were searched for models.'); break; }
      const text = readPy(rel);
      if (text === null) continue;
      total += text.length;
      if (/\(\s*(models\.)?Model\s*\)|from django\.db import models/.test(text) && /\bclass\s+\w+\s*\(/.test(text)) py.push({ path: rel, text });
    }
  }
  let django = null;
  if (py.some(f => !isSettingsFile(f.path))) {
    django = djangoSchema(py);
    if (!real(django)) django = null;
  }
  // SQLAlchemy and SQLModel models: Python files that import them, wherever they are.
  const alchemyFiles = [];
  let alchemyTotal = 0;
  for (const rel of [...c.django, ...c.python]) {
    if (alchemyTotal > MAX_PY_TOTAL) { warnings.push('Many Python files: only part of them were searched for SQLAlchemy models.'); break; }
    const text = readPy(rel);
    if (text === null) continue;
    alchemyTotal += text.length;
    if (isAlchemySource(text)) alchemyFiles.push({ path: rel, text });
  }
  let alchemy = alchemyFiles.length ? sqlalchemySchema(alchemyFiles) : null;
  if (!real(alchemy)) alchemy = null;
  if (django) django.files = py.filter(f => !isSettingsFile(f.path)).map(f => f.path);
  return alchemy ? mergeModelSchemas(django, alchemy) : django;
}

// dir: repository folder, or null; files: Set of its listed rel paths; extra: absolute paths of files opened on their own.
// pick: the files to read (rel paths, absolute paths, 'alembic:'), or null for the default: all files of the repository,
// or all opened files when there is no repository. Opened Python models that are read replace the repository's models.
function buildSchemas({ dir = null, files = new Set(), pick = null, extra = [] }) {
  const repo = candidates(files);
  const warnings = [];
  const opened = new Set(extra);
  const chosen = pick ? new Set(pick) : null;
  const wanted = key => (chosen ? chosen.has(key) : !dir || !opened.has(key));
  const at = p => (opened.has(p) ? p : path.join(dir, p));
  // Every Python file is read at most once, for Django and for SQLAlchemy.
  const texts = new Map();
  const readPy = p => { if (!texts.has(p)) texts.set(p, readText(at(p), MAX_PY)); return texts.get(p); };

  // The files of the list: opened Python files first, then SQL files, then the Alembic migrations.
  const sqlList = [];
  const alone = p => ({ settings: [], django: [p], python: [] });
  const openedPy = extra.filter(p => PY_EXT.test(p));
  const openedAlembic = openedPy.filter(p => isAlembicSource(readPy(p) || ''));
  const openedModels = openedPy.filter(p => !openedAlembic.includes(p));
  const usedModels = openedModels.filter(wanted);
  const models = usedModels.length ? readModels({ settings: [], django: usedModels, python: [] }, readPy, warnings) : dir ? readModels(repo, readPy, warnings) : null;
  for (const p of openedModels) {
    if (readPy(p) === null) warnings.push(`${path.basename(p)} cannot be read, or is larger than ${MAX_PY / MB} MB.`);
    sqlList.push({ path: p, tables: null, models: real(usedModels.length === 1 && usedModels[0] === p ? models : readModels(alone(p), readPy, [])), used: wanted(p), opened: true });
  }

  // Alembic migrations (versions/*.py), replayed in revision order into SQL for the SQL side.
  const iniRel = [...files].find(p => /(^|\/)alembic\.ini$/.test(p));
  const replay = list => {
    const input = list.map(p => ({ path: p, text: readPy(p) })).filter(f => f.text !== null && isAlembicSource(f.text));
    const m = input.length ? alembicMigrations(input, { ini: iniRel ? readText(path.join(dir, iniRel), 256 * 1024) : null }) : null;
    return m?.files.length ? m : null;
  };
  const alembicFiles = [...files].filter(isAlembicPath);
  const history = replay(alembicFiles);
  const usedAlembic = openedAlembic.filter(wanted);
  const migrations = usedAlembic.length ? replay([...(history && wanted(ALEMBIC) ? alembicFiles : []), ...usedAlembic]) : history && wanted(ALEMBIC) ? history : null;

  const sqlFiles = [];
  let problems = [];
  for (const p of [...repo.sql, ...migrationOrder(extra.filter(x => !PY_EXT.test(x)))]) {
    const own = opened.has(p);
    const used = wanted(p);
    const size = own ? 0 : sizeOf(at(p));
    if (size > MAX_SQL && !chosen?.has(p)) {
      warnings.push(`${p} is large (${Math.round(size / MB)} MB), so it is not read by itself. Tick it in SQL FILES to read it.`);
      sqlList.push({ path: p, tables: null, used: false, large: size });
      continue;
    }
    let read;
    try { read = readSql(at(p)); } catch (e) {
      warnings.push(own ? e.message : `${p}: ${e.message}`);
      if (own) sqlList.push({ path: p, tables: null, used: false, opened: true, failed: true });
      continue;
    }
    const file = { path: p, text: read.text };
    const defines = HAS_SCHEMA.test(file.text);
    sqlList.push({ path: p, tables: defines ? sqlSchema([file]).entities.length : 0, used, ...(own ? { opened: true } : {}), ...(read.skipped ? { rows: read.skipped } : {}) });
    if (!used) continue;
    if (defines) sqlFiles.push(file);
    if (defines || chosen || own || file.text.length <= MAX_DATA_CHECK) problems.push(...textProblems(file));
  }
  for (const p of openedAlembic) sqlList.push({ path: p, tables: sqlSchema(replay([p])?.files || []).entities.length, used: wanted(p), opened: true });
  if (history) sqlList.push({ path: ALEMBIC, tables: null, used: wanted(ALEMBIC), migrations: history.files.length });

  // .sql files first, then the Alembic revisions on top of them.
  const sqlInput = migrations ? [...sqlFiles, ...migrations.files] : sqlFiles;
  let sql = sqlInput.length ? sqlSchema(sqlInput, { dialect: migrations && !sqlFiles.length ? migrations.dialect : null }) : null;
  if (sql) {
    problems.push(...sql.problems, ...schemaProblems(sql));
    sql.warnings = sql.warnings.filter(w => !/ is created again; | which is not in the SQL files\.$/.test(w));
  }
  if (sql && !sql.entities.length) sql = null;
  if (sql && migrations) {
    sql.alembic = { migrations: migrations.files.length, heads: migrations.heads };
    sql.warnings = [...migrations.warnings, ...sql.warnings].slice(0, 200);
  }
  const rank = { error: 0, warning: 1 };
  problems = problems.sort((a, b) => rank[a.level] - rank[b.level] || a.file.localeCompare(b.file) || a.line - b.line);
  for (const f of sqlList) f.problems = problems.filter(p => p.file === f.path).length;
  return { django: models, sql, compare: compareSchemas(models, sql), warnings, sqlFiles: sqlList, problems: problems.slice(0, 500), picked: !!chosen };
}

// Field kinds that are the same thing in a database.
const SAME = { number: 'number', relation: 'number', bool: 'bool', text: 'text', json: 'json', uuid: 'uuid', file: 'text', date: 'date', binary: 'binary' };
const lengthOf = t => { const m = /(?:char(?:acter)?(?: varying)?|varchar)\s*\((\d+)\)/i.exec(t || ''); return m ? Number(m[1]) : null; };

function compareSchemas(dj, sq) {
  if (!dj || !sq) return null;
  const tables = new Map();
  for (const e of sq.entities) tables.set(String(e.table).toLowerCase(), e);
  const pairs = [];
  const onlyDjango = [];
  const used = new Set();
  for (const m of dj.entities) {
    if (m.kind !== 'model') continue;
    const t = tables.get(String(m.table).toLowerCase());
    if (!t) { onlyDjango.push(m.id); continue; }
    used.add(t.id);
    const cols = new Map(t.fields.map(f => [f.name.toLowerCase(), f]));
    const seen = new Set();
    const fields = [];
    for (const f of m.fields) {
      if (!f.column) continue;
      const col = cols.get(f.column.toLowerCase());
      if (!col) { fields.push({ field: f.name, column: f.column, status: 'missing', note: `No column "${f.column}" in ${t.name}. A migration may be missing.` }); continue; }
      seen.add(col.name.toLowerCase());
      const issues = [];
      const a = SAME[f.family] || f.family, b = col.family === 'number' && /tinyint\(1\)|^bit$/i.test(col.type) ? 'bool' : SAME[col.family] || col.family;
      if (a && b && a !== 'other' && b !== 'other' && a !== b && !(a === 'json' && b === 'text') && !(a === 'uuid' && b === 'text')) issues.push(`type: ${f.type} (${f.dbType || f.family}) but the column is ${col.type}`);
      const la = lengthOf(f.dbType), lb = lengthOf(col.type);
      if (la && lb && la !== lb) issues.push(`length: max_length ${la} but the column is ${col.type}`);
      if (!f.pk && !col.pk && f.null !== col.null) issues.push(f.null ? 'null: the model allows empty values (null=True) but the column is NOT NULL' : 'null: the column allows NULL but the model does not (null=False)');
      fields.push({ field: f.name, column: col.name, status: issues.length ? 'diff' : 'ok', note: issues.join(' · ') || null });
    }
    for (const col of t.fields) if (!seen.has(col.name.toLowerCase())) fields.push({ field: null, column: col.name, status: 'extra', note: `Column "${col.name}" has no field in ${m.name}.` });
    pairs.push({ django: m.id, sql: t.id, fields, ok: fields.every(x => x.status === 'ok') });
  }
  // Join tables Django creates for many-to-many fields.
  for (const r of dj.relations) {
    if (!r.table) continue;
    const t = tables.get(r.table.toLowerCase());
    if (t) { used.add(t.id); pairs.push({ django: r.from, sql: t.id, m2m: r.fromField, fields: [], ok: true }); }
  }
  const onlySql = sq.entities.filter(e => !used.has(e.id) && e.kind === 'table').map(e => e.id);
  const drift = pairs.filter(p => !p.ok).length;
  return { pairs, onlyDjango, onlySql, summary: { matched: pairs.filter(p => !p.m2m).length, drift, onlyDjango: onlyDjango.length, onlySql: onlySql.length } };
}

module.exports = { buildSchemas, candidates, compareSchemas, SQL_EXT, PY_EXT };
