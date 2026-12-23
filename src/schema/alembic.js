// Alembic migrations → SQL, so the SQL reader builds the final schema from them as it does from a folder of .sql
// migrations. Revisions run in the order of their down_revision chain. Each upgrade() is read without running it:
// op.* calls — also inside batch_alter_table blocks, loops over constant lists, helper functions of the same file and
// f-strings — become SQL statements placed on the lines of the calls, so links to the source still point into the
// migration. Anything that needs the running code or the database is skipped and counted.
const { parsePython, lastName, literal } = require('./python');
const { typeOf } = require('./satypes');

const q = name => `"${String(name).replace(/"/g, '""')}"`;
const str = s => `'${String(s).replace(/'/g, "''")}'`;
const qt = (schema, name) => (schema ? `${q(schema)}.${q(name)}` : q(name));
const ACTIONS = /^(cascade|restrict|set null|set default|no action)$/i;
// A raw SQL text on one line: comments out, line breaks to spaces, one closing semicolon.
const oneLine = sql => `${String(sql).replace(/--[^\n]*/g, ' ').replace(/\s*\n\s*/g, ' ').trim().replace(/;\s*$/, '')};`;

// files: [{ path, text }] Python files under a versions/ folder. ini: text of alembic.ini, when there is one.
// → { files: [{ path, text: sql }], revisions: [{ revision, down, path, message }], heads, dialect, warnings }
function alembicMigrations(files, { ini = null } = {}) {
  const warnings = [];
  const migrations = [];
  for (const f of files) {
    const { body, error } = parsePython(f.text, { bodies: true });
    if (error) { warnings.push(`${f.path}: ${error}`); continue; }
    const consts = new Map(), defs = new Map();
    let revision = null, down = [], doc = null;
    for (const s of body) {
      if (s.k === 'assign' && s.targets.length === 1) {
        consts.set(s.targets[0], s.value);
        if (s.targets[0] === 'revision') revision = literal(s.value) ?? null;
        if (s.targets[0] === 'down_revision') { const v = literal(s.value); down = (Array.isArray(v) ? v : [v]).filter(x => typeof x === 'string'); }
      } else if (s.k === 'def' && s.body) defs.set(s.name, s);
      else if (s.k === 'expr' && s.value?.k === 'str' && doc === null) doc = s.value.value;
    }
    if (typeof revision !== 'string' || !defs.has('upgrade')) continue;
    migrations.push({ ...f, body, consts, defs, revision, down, message: doc ? doc.split('\n')[0].trim() : null });
  }
  const order = orderRevisions(migrations);
  const children = new Set(migrations.flatMap(m => m.down));
  const heads = migrations.filter(m => !children.has(m.revision)).map(m => m.revision);
  const dialect = dialectOf(migrations, ini);
  const pg = dialect === 'postgresql' || dialect === null;
  const out = [];
  for (const m of order) {
    const run = runMigration(m, { pg });
    out.push({ path: m.path, text: run.text });
    if (run.skipped) warnings.push(`${m.path}: ${run.skipped} operation${run.skipped > 1 ? 's' : ''} need${run.skipped > 1 ? '' : 's'} values known only when the code runs; not applied.`);
  }
  return { files: out, revisions: order.map(m => ({ revision: m.revision, down: m.down, path: m.path, message: m.message })), heads, dialect, warnings };
}

// Parents before children; among revisions that are ready at the same time, by file path.
function orderRevisions(list) {
  const byRev = new Map(list.map(m => [m.revision, m]));
  const done = new Set(), out = [];
  const ready = m => m.down.every(d => done.has(d) || !byRev.has(d));
  const rest = [...list].sort((a, b) => (a.path < b.path ? -1 : 1));
  while (rest.length) {
    const i = rest.findIndex(ready);
    const m = rest.splice(i < 0 ? 0 : i, 1)[0];
    done.add(m.revision);
    out.push(m);
  }
  return out;
}

// The database the migrations are written for: alembic.ini's URL, else the dialect modules they import.
function dialectOf(migrations, ini) {
  const url = /^\s*sqlalchemy\.url\s*=\s*([a-z0-9]+)/im.exec(ini || '');
  const pick = s => (/^postgres/.test(s) ? 'postgresql' : /^mysql|^mariadb/.test(s) ? 'mysql' : /^sqlite/.test(s) ? 'sqlite' : /^mssql/.test(s) ? 'mssql' : null);
  if (url && pick(url[1].toLowerCase())) return pick(url[1].toLowerCase());
  const text = migrations.map(m => m.text).join('\n');
  for (const [re, d] of [[/dialects\.postgresql|\bpostgresql\.\w+/, 'postgresql'], [/dialects\.mysql|\bmysql\.\w+/, 'mysql'], [/dialects\.mssql|\bmssql\.\w+/, 'mssql'], [/dialects\.sqlite|\bsqlite\.\w+/, 'sqlite']]) if (re.test(text)) return d;
  return null;
}

// SQL text whose statements start on the lines of the Python calls they come from.
function emitter() {
  const lines = [];
  return {
    at(line, text) {
      const L = Math.max(1, Number(line) || 1);
      while (lines.length < L) lines.push('');
      const i = lines.length - 1;
      lines[i] += (lines[i] ? ' ' : '') + text;
    },
    text: () => lines.join('\n'),
  };
}

function runMigration(m, { pg }) {
  const out = emitter();
  let skipped = 0;
  const enumsMade = new Set();

  // ── Values: literals, names bound by loops, parameters and constants, f-strings, op.f(), sa.text() ──
  const lookup = (name, env) => {
    for (let e = env; e; e = e.parent) if (e.vars.has(name)) return e.vars.get(name);
    if (m.consts.has(name)) return ev(m.consts.get(name), null);
    return undefined;
  };
  function fstring(text, env) {
    let bad = false;
    const v = text.replace(/\{\{|\}\}|\{([^{}]*)\}/g, (all, inner) => {
      if (all === '{{') return '{';
      if (all === '}}') return '}';
      const name = inner.replace(/![rsa]$/, '').replace(/:.*$/, '').trim();
      const val = /^[A-Za-z_]\w*$/.test(name) ? lookup(name, env) : undefined;
      if (val === undefined || typeof val === 'object') { bad = true; return ''; }
      return inner.endsWith('!r') ? `'${val}'` : String(val);
    });
    return bad ? undefined : v;
  }
  function ev(e, env) {
    if (!e) return undefined;
    switch (e.k) {
      case 'str': return e.fstring ? fstring(e.value, env) : e.value;
      case 'num': case 'const': return e.value;
      case 'list': case 'tuple': return e.items.map(x => ev(x, env));
      case 'dict': return Object.fromEntries(e.items.filter(([k]) => k && k.k === 'str').map(([k, v]) => [k.value, ev(v, env)]));
      case 'name': return lookup(e.id, env);
      case 'call': {
        const fn = lastName(e.func);
        if (fn === 'f' && e.func.k === 'attr') return ev(e.args[0], env); // op.f('name'): a final name
        if (fn === 'text' || fn === 'literal_column') { const v = ev(e.args[0], env); return typeof v === 'string' ? { sql: v } : undefined; }
        if (fn === 'reversed' || fn === 'list' || fn === 'tuple' || fn === 'sorted') { const v = ev(e.args[0], env); return Array.isArray(v) ? (fn === 'reversed' ? [...v].reverse() : fn === 'sorted' ? [...v].sort() : [...v]) : undefined; }
        if (fn === 'items' && e.func.k === 'attr') { const v = ev(e.func.value, env); return v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v) : undefined; }
        if (fn === 'str') { const v = ev(e.args[0], env); return v === undefined ? undefined : String(v); }
        return undefined;
      }
      default: return undefined;
    }
  }
  const sqlDefault = (e, env) => {
    if (!e) return null;
    const v = ev(e, env);
    if (v && typeof v === 'object' && typeof v.sql === 'string') return v.sql;
    if (typeof v === 'string') return str(v);
    if (typeof v === 'number') return String(v);
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (e.k === 'call' && /(^|\.)func\./.test(e.func.text || '')) return e.text.replace(/^.*?\bfunc\./, '');
    return null;
  };

  // ── Types and columns ──
  function typeSql(node, line) {
    const t = typeOf(node);
    if (!t) return 'text';
    if (t.enum && t.enum.values.length) {
      if (pg && t.enum.name) {
        if (!enumsMade.has(t.enum.name)) { out.at(line, `CREATE TYPE ${q(t.enum.name)} AS ENUM (${t.enum.values.map(str).join(', ')});`); enumsMade.add(t.enum.name); }
        return q(t.enum.name);
      }
      return `enum(${t.enum.values.map(str).join(',')})`;
    }
    if (t.enum && pg && t.enum.name) return q(t.enum.name);
    return t.sql;
  }
  const fkClause = (fk, env) => {
    const ref = ev(fk.args[0] || fk.kwargs.column, env);
    if (typeof ref !== 'string') return null;
    const parts = ref.split('.');
    const col = parts.length > 1 ? parts.pop() : 'id';
    const table = parts.pop();
    const schema = parts.pop() || null;
    return `REFERENCES ${qt(schema, table)} (${q(col)})${actions(fk, env)}`;
  };
  const actions = (call, env) => {
    const d = ev(call.kwargs.ondelete, env), u = ev(call.kwargs.onupdate, env);
    return `${typeof d === 'string' && ACTIONS.test(d) ? ` ON DELETE ${d.toUpperCase()}` : ''}${typeof u === 'string' && ACTIONS.test(u) ? ` ON UPDATE ${u.toUpperCase()}` : ''}`;
  };
  // sa.Column(...) → { name, sql, comment } or null.
  function columnSql(col, env, line) {
    const args = [...col.args];
    const name = ev(args.shift(), env);
    if (typeof name !== 'string') return null;
    let typeNode = col.kwargs.type_ || null, generated = null, identity = false;
    const refs = [];
    for (const a of args) {
      const n = a.k === 'call' ? lastName(a.func) : lastName(a);
      if (n === 'ForeignKey') { const c = fkClause(a, env); if (c) refs.push(c); }
      else if (n === 'Computed') { const v = ev(a.args[0], env); generated = `GENERATED ALWAYS AS (${typeof v === 'string' ? v : v?.sql || '?'}) STORED`; }
      else if (n === 'Identity' || n === 'Sequence') identity = true;
      else if (!typeNode) typeNode = a;
    }
    const kw = k => (col.kwargs[k] ? ev(col.kwargs[k], env) : undefined);
    const pk = kw('primary_key') === true;
    const parts = [q(name), typeNode ? typeSql(typeNode, line) : 'integer'];
    if (pk) parts.push('PRIMARY KEY');
    if (kw('nullable') === false && !pk) parts.push('NOT NULL');
    if (kw('unique') === true) parts.push('UNIQUE');
    const def = sqlDefault(col.kwargs.server_default, env);
    if (def !== null) parts.push(`DEFAULT ${def}`);
    parts.push(...refs);
    // Last: the SQL reader takes everything after GENERATED … IDENTITY as part of it.
    if (generated) parts.push(generated);
    if (identity || kw('autoincrement') === true) parts.push('GENERATED BY DEFAULT AS IDENTITY');
    const comment = kw('comment');
    return { name, sql: parts.join(' '), comment: typeof comment === 'string' ? comment : null };
  }
  // Table-level elements of create_table: keys, unique, checks.
  function constraintSql(c, env) {
    const n = lastName(c.func);
    const name = ev(c.kwargs.name, env);
    const named = typeof name === 'string' ? `CONSTRAINT ${q(name)} ` : '';
    const cols = list => list.map(x => (typeof x === 'string' ? q(x) : null)).filter(Boolean).join(', ');
    if (n === 'PrimaryKeyConstraint') return `${named}PRIMARY KEY (${cols(c.args.map(a => ev(a, env)))})`;
    if (n === 'UniqueConstraint') return `${named}UNIQUE (${cols(c.args.map(a => ev(a, env)))})`;
    if (n === 'CheckConstraint') { const v = ev(c.args[0], env); return `${named}CHECK (${typeof v === 'string' ? v : v?.sql || 'true'})`; }
    if (n === 'ForeignKeyConstraint') {
      const local = ev(c.args[0], env), remote = ev(c.args[1], env);
      if (!Array.isArray(local) || !Array.isArray(remote) || !remote.length || typeof remote[0] !== 'string') return null;
      const parts = remote[0].split('.');
      parts.pop();
      const table = parts.pop(), schema = parts.pop() || null;
      return `${named}FOREIGN KEY (${cols(local)}) REFERENCES ${qt(schema, table)} (${cols(remote.map(r => String(r).split('.').pop()))})${actions(c, env)}`;
    }
    return null;
  }

  // ── Operations ──
  const named = (call, names) => Object.fromEntries(names.map((n, i) => [n, call.kwargs[n] || call.args[i]]));
  function op(name, call, env, line, batch = null) {
    const a = (...names) => named(call, batch ? names.filter(n => n !== 'table_name' && n !== 'source_table') : names);
    const table = (x, schemaNode) => {
      const t = batch ? batch.table : ev(x, env);
      const s = batch ? batch.schema : ev(schemaNode, env);
      return typeof t === 'string' ? qt(typeof s === 'string' ? s : null, t) : null;
    };
    const fail = () => { skipped++; };
    switch (name) {
      case 'create_table': {
        const t = ev(call.args[0] ?? call.kwargs.table_name, env);
        const schema = ev(call.kwargs.schema, env);
        if (typeof t !== 'string') return fail();
        const elems = [], comments = [], indexes = [];
        for (const x of call.args.slice(1)) {
          if (x.k !== 'call') continue;
          const n = lastName(x.func);
          if (n === 'Column') {
            const c = columnSql(x, env, line); // enum types are made on the create_table line, before the table
            if (c) { elems.push({ sql: c.sql, line: x.line ?? line }); if (c.comment) comments.push(`COMMENT ON COLUMN ${qt(schema, t)}.${q(c.name)} IS ${str(c.comment)};`); }
          } else if (n === 'Index') {
            const iname = ev(x.args[0], env), cols = x.args.slice(1).map(y => ev(y, env)).filter(v => typeof v === 'string');
            if (cols.length) indexes.push(`CREATE ${ev(x.kwargs.unique, env) === true ? 'UNIQUE ' : ''}INDEX ${typeof iname === 'string' ? q(iname) : ''} ON ${qt(schema, t)} (${cols.map(q).join(', ')});`);
          } else { const c = constraintSql(x, env); if (c) elems.push({ sql: c, line: x.line ?? line }); }
        }
        out.at(line, `CREATE TABLE ${qt(typeof schema === 'string' ? schema : null, t)} (`);
        elems.forEach((x, i) => out.at(x.line, `${x.sql}${i < elems.length - 1 ? ',' : ''}`));
        out.at(line, ');');
        const comment = ev(call.kwargs.comment, env);
        if (typeof comment === 'string') out.at(line, `COMMENT ON TABLE ${qt(schema, t)} IS ${str(comment)};`);
        for (const s of [...comments, ...indexes]) out.at(line, s);
        return;
      }
      case 'drop_table': { const t = table(call.args[0] ?? call.kwargs.table_name, call.kwargs.schema); return t ? out.at(line, `DROP TABLE ${t};`) : fail(); }
      case 'rename_table': {
        const old = ev(call.args[0] ?? call.kwargs.old_table_name, env), neu = ev(call.args[1] ?? call.kwargs.new_table_name, env), s = ev(call.kwargs.schema, env);
        return typeof old === 'string' && typeof neu === 'string' ? out.at(line, `ALTER TABLE ${qt(typeof s === 'string' ? s : null, old)} RENAME TO ${q(neu)};`) : fail();
      }
      case 'add_column': {
        const x = a('table_name', 'column');
        const t = table(x.table_name, call.kwargs.schema);
        const c = x.column?.k === 'call' ? columnSql(x.column, env, line) : null;
        if (!t || !c) return fail();
        out.at(line, `ALTER TABLE ${t} ADD COLUMN ${c.sql};`);
        if (c.comment) out.at(line, `COMMENT ON COLUMN ${t}.${q(c.name)} IS ${str(c.comment)};`);
        return;
      }
      case 'drop_column': { const x = a('table_name', 'column_name'); const t = table(x.table_name, call.kwargs.schema), c = ev(x.column_name, env); return t && typeof c === 'string' ? out.at(line, `ALTER TABLE ${t} DROP COLUMN ${q(c)};`) : fail(); }
      case 'alter_column': {
        const x = a('table_name', 'column_name');
        const t = table(x.table_name, call.kwargs.schema), c = ev(x.column_name, env);
        if (!t || typeof c !== 'string') return fail();
        const kw = k => (k in call.kwargs ? ev(call.kwargs[k], env) : undefined);
        if (call.kwargs.type_) out.at(line, `ALTER TABLE ${t} ALTER COLUMN ${q(c)} TYPE ${typeSql(call.kwargs.type_, line)};`);
        if (kw('nullable') === false) out.at(line, `ALTER TABLE ${t} ALTER COLUMN ${q(c)} SET NOT NULL;`);
        if (kw('nullable') === true) out.at(line, `ALTER TABLE ${t} ALTER COLUMN ${q(c)} DROP NOT NULL;`);
        if ('server_default' in call.kwargs && kw('server_default') !== false) {
          const d = call.kwargs.server_default.k === 'const' && call.kwargs.server_default.value === null ? null : sqlDefault(call.kwargs.server_default, env);
          out.at(line, d === null ? `ALTER TABLE ${t} ALTER COLUMN ${q(c)} DROP DEFAULT;` : `ALTER TABLE ${t} ALTER COLUMN ${q(c)} SET DEFAULT (${d});`);
        }
        const comment = kw('comment');
        if (typeof comment === 'string') out.at(line, `COMMENT ON COLUMN ${t}.${q(c)} IS ${str(comment)};`);
        const to = kw('new_column_name');
        if (typeof to === 'string') out.at(line, `ALTER TABLE ${t} RENAME COLUMN ${q(c)} TO ${q(to)};`);
        return;
      }
      case 'create_index': {
        const x = a('index_name', 'table_name', 'columns');
        const t = table(x.table_name, call.kwargs.schema), iname = ev(x.index_name, env), cols = ev(x.columns, env);
        if (!t || !Array.isArray(cols)) return fail();
        const list = cols.map(v => (typeof v === 'string' ? q(v) : v && typeof v.sql === 'string' ? `(${v.sql})` : null)).filter(Boolean);
        return out.at(line, `CREATE ${ev(call.kwargs.unique, env) === true ? 'UNIQUE ' : ''}INDEX ${typeof iname === 'string' ? q(iname) : ''} ON ${t} (${list.join(', ')});`);
      }
      case 'create_foreign_key': {
        const x = a('constraint_name', 'source_table', 'referent_table', 'local_cols', 'remote_cols');
        const t = table(x.source_table, call.kwargs.source_schema), ref = ev(x.referent_table, env), local = ev(x.local_cols, env), remote = ev(x.remote_cols, env), cname = ev(x.constraint_name, env), rs = ev(call.kwargs.referent_schema, env);
        if (!t || typeof ref !== 'string' || !Array.isArray(local) || !Array.isArray(remote)) return fail();
        return out.at(line, `ALTER TABLE ${t} ADD ${typeof cname === 'string' ? `CONSTRAINT ${q(cname)} ` : ''}FOREIGN KEY (${local.map(q).join(', ')}) REFERENCES ${qt(typeof rs === 'string' ? rs : null, ref)} (${remote.map(q).join(', ')})${actions(call, env)};`);
      }
      case 'create_unique_constraint': case 'create_primary_key': {
        const x = a('constraint_name', 'table_name', 'columns');
        const t = table(x.table_name, call.kwargs.schema), cols = ev(x.columns, env), cname = ev(x.constraint_name, env);
        if (!t || !Array.isArray(cols)) return fail();
        return out.at(line, `ALTER TABLE ${t} ADD ${typeof cname === 'string' ? `CONSTRAINT ${q(cname)} ` : ''}${name === 'create_primary_key' ? 'PRIMARY KEY' : 'UNIQUE'} (${cols.map(q).join(', ')});`);
      }
      case 'create_check_constraint': {
        const x = a('constraint_name', 'table_name', 'condition');
        const t = table(x.table_name, call.kwargs.schema), cond = ev(x.condition, env), cname = ev(x.constraint_name, env);
        if (!t) return fail();
        return out.at(line, `ALTER TABLE ${t} ADD ${typeof cname === 'string' ? `CONSTRAINT ${q(cname)} ` : ''}CHECK (${typeof cond === 'string' ? cond : cond?.sql || 'true'});`);
      }
      case 'drop_constraint': {
        const x = a('constraint_name', 'table_name');
        const t = table(x.table_name, call.kwargs.schema), cname = ev(x.constraint_name, env);
        return t && typeof cname === 'string' ? out.at(line, `ALTER TABLE ${t} DROP CONSTRAINT ${q(cname)};`) : fail();
      }
      case 'create_table_comment': {
        const x = a('table_name', 'comment');
        const t = table(x.table_name, call.kwargs.schema), c = ev(x.comment, env);
        return t && typeof c === 'string' ? out.at(line, `COMMENT ON TABLE ${t} IS ${str(c)};`) : fail();
      }
      case 'execute': {
        const v = ev(call.args[0] ?? call.kwargs.sqltext, env);
        const sql = typeof v === 'string' ? v : v && typeof v.sql === 'string' ? v.sql : null;
        return sql ? out.at(line, oneLine(sql)) : fail();
      }
      default: return undefined; // data and connection helpers (bulk_insert, get_bind, …) change no structure
    }
  }

  // ── Statements of upgrade(), helpers and blocks ──
  const child = parent => ({ vars: new Map(), batch: new Map(), parent });
  const batchOf = (alias, env) => { for (let e = env; e; e = e.parent) if (e.batch.has(alias)) return e.batch.get(alias); return null; };
  const isOp = (e, env) => e?.k === 'attr' && e.value?.k === 'name' && e.value.id === 'op' && !lookup('op', env);
  function callStmt(e, env, line, depth) {
    if (e?.k !== 'call') return;
    const f = e.func;
    if (isOp(f, env)) return op(f.attr, e, env, e.line ?? line);
    if (f?.k === 'attr' && f.value?.k === 'name') { const b = batchOf(f.value.id, env); if (b) return op(f.attr, e, env, e.line ?? line, b); }
    if (f?.k === 'name' && m.defs.has(f.id) && f.id !== 'upgrade' && f.id !== 'downgrade' && depth < 6) {
      const def = m.defs.get(f.id);
      const scope = child(null);
      def.params.forEach((p, i) => {
        const node = e.kwargs[p.name] || e.args[i] || p.default;
        scope.vars.set(p.name, node ? ev(node, env) : undefined);
      });
      return run(def.body, scope, depth + 1);
    }
  }
  function bind(targets, item, env) {
    if (targets.length === 1 && !Array.isArray(targets[0])) { if (targets[0]) env.vars.set(targets[0], item); return; }
    const names = targets.length === 1 ? targets[0] : targets;
    names.forEach((n, i) => { if (n) env.vars.set(n, Array.isArray(item) ? item[i] : undefined); });
  }
  function run(stmts, env, depth) {
    for (const s of stmts || []) {
      if (s.k === 'expr') callStmt(s.value, env, s.line, depth);
      else if (s.k === 'assign') {
        if (s.value?.k === 'call' && (isOp(s.value.func, env) || (s.value.func?.k === 'name' && m.defs.has(s.value.func.id)))) callStmt(s.value, env, s.line, depth);
        else if (s.targets.length === 1) env.vars.set(s.targets[0], ev(s.value, env));
      } else if (s.k === 'with') {
        const scope = child(env);
        for (const it of s.items) {
          const v = it.value;
          if (v?.k === 'call' && isOp(v.func, env) && v.func.attr === 'batch_alter_table' && it.alias) {
            const t = ev(v.args[0] ?? v.kwargs.table_name, env), sc = ev(v.kwargs.schema, env);
            if (typeof t === 'string') scope.batch.set(it.alias, { table: t, schema: typeof sc === 'string' ? sc : null });
            else skipped++;
          }
        }
        run(s.body, scope, depth);
      } else if (s.k === 'for') {
        const items = ev(s.iter, env);
        if (!Array.isArray(items)) { if (JSON.stringify(s.body).includes('"op"')) skipped++; continue; }
        for (const item of items.slice(0, 2000)) { const scope = child(env); bind(s.targets, item, scope); run(s.body, scope, depth); }
      }
    }
  }
  run(m.defs.get('upgrade').body, child(null), 0);
  return { text: out.text(), skipped };
}

// Python files that may be Alembic migrations: under a versions/ folder, outside virtual environments.
const isAlembicPath = rel => /(^|\/)versions\/[^/]+\.py$/.test(rel) && !/(^|\/)(node_modules|site-packages|\.venv|venv|env|\.tox|__pycache__)\//.test(rel);
const isAlembicSource = text => /^\s*revision\b[^=\n]*=/m.test(text) && /\bdef\s+upgrade\s*\(/.test(text);

module.exports = { alembicMigrations, orderRevisions, isAlembicPath, isAlembicSource };
