// SQLAlchemy and SQLModel models (the database models of FastAPI projects, and of Flask-SQLAlchemy) → a schema in the
// same shape as the Django one: every mapped class with its columns (also those it gets from mixins and abstract
// bases), keys, relations and many-to-many tables, the table it is stored in, and the tables it points at that are not
// in the project. Core Table(...) objects are tables too. It never runs the code: classes made at run time
// (type(...)) are not seen, and a note says so.
const { parsePython, lastName, literal } = require('./python');
const { appOf } = require('./django');
const { typeOf, pyTypeOf } = require('./satypes');

const IMPORT_RE = /^[ \t]*(?:from|import)[ \t]+(?:sqlalchemy|sqlmodel|flask_sqlalchemy)\b/m;
// A Python file worth reading for models: it imports SQLAlchemy or SQLModel and defines a class or a table.
// Flask models often import only `db` from another module: class User(db.Model) with db.Column(...).
const FLASK_RE = /^class\s+\w+\s*\([^)]*\b(\w+)\.Model\b[^)]*\)\s*:/m;
const isAlchemySource = text => (IMPORT_RE.test(text) && /\bclass\s+\w+|\bTable\s*\(/.test(text)) || (FLASK_RE.test(text) && /\.Column\s*\(|\bmapped_column\s*\(/.test(text));

const COLUMN_CALLS = new Set(['Column', 'mapped_column']);
const REL_CALLS = new Set(['relationship', 'Relationship', 'relation']);
const SKIP_CALLS = new Set(['column_property', 'synonym', 'association_proxy', 'composite', 'query_expression', 'deferred_expression', 'dynamic_loader']);
const BASE_FACTORIES = new Set(['declarative_base', 'generate_base']);
const BASE_CLASSES = new Set(['DeclarativeBase', 'DeclarativeBaseNoMeta']);
const ENUM_BASES = new Set(['Enum', 'IntEnum', 'StrEnum', 'Flag', 'IntFlag']);
const COLLECTIONS = new Set(['List', 'list', 'Set', 'set', 'Sequence', 'FrozenSet', 'frozenset', 'Tuple', 'tuple', 'Iterable', 'Collection', 'DynamicMapped', 'WriteOnlyMapped', 'AppenderQuery']);
const MAPPED = new Set(['Mapped', 'DynamicMapped', 'WriteOnlyMapped']);
const NOT_COLUMNS = new Set(['model_config', 'metadata', 'registry', 'type_annotation_map', 'query', 'query_class', 'Config']);

const lower = s => String(s).toLowerCase();
const snake = s => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase();
const tail = id => String(id).split('.').pop();
const moduleOf = file => file.replace(/\.py$/, '').replace(/\/__init__$/, '').split('/').join('.');
// The group of a models file: the file's name inside a models/ package (users.py → users), else the app folder.
function groupOf(file) {
  const parts = file.split('/');
  const stem = parts[parts.length - 1].replace(/\.py$/, '');
  if (/^(models|entities|tables|orm)$/.test(parts[parts.length - 2] || '') && !/^(__init__|base|models|mixins?)$/.test(stem)) return lower(stem);
  return lower(appOf(file));
}

// Annotation text as the Python reader writes it ('Mapped[uuid.UUID | None]', 'Optional["Team"]', 'list["Hero"]') →
// { k: 'name', id } | { k: 'sub', id, args } | { k: 'union', items }. Quoted forward references are read inside.
function parseType(text) {
  const s = String(text || '');
  let i = 0;
  const ws = () => { while (s[i] === ' ') i++; };
  function item() {
    ws();
    if (s[i] === '"' || s[i] === "'") {
      const q = s[i];
      let j = i + 1, v = '';
      while (j < s.length && s[j] !== q) { if (s[j] === '\\') { v += s[j + 1] || ''; j += 2; continue; } v += s[j++]; }
      i = j + 1;
      return parseType(v);
    }
    const m = /^[A-Za-z_][\w.]*/.exec(s.slice(i));
    if (!m) { i++; return { k: 'other' }; }
    i += m[0].length;
    ws();
    if (s[i] !== '[') return { k: 'name', id: m[0] };
    i++;
    const args = [];
    let guard = 0;
    while (i < s.length && s[i] !== ']' && guard++ < 200) { args.push(union()); ws(); if (s[i] === ',') i++; ws(); }
    i++;
    return { k: 'sub', id: m[0], args };
  }
  function union() {
    const items = [item()];
    ws();
    while (s[i] === '|') { i++; items.push(item()); ws(); }
    return items.length > 1 ? { k: 'union', items } : items[0];
  }
  return union();
}
const isNone = t => t && t.k === 'name' && t.id === 'None';
// Optional[X], Union[X, None] and X | None → { type: X, optional: true }.
function unwrapOptional(t) {
  if (!t) return { type: null, optional: false };
  const items = t.k === 'union' ? t.items : t.k === 'sub' && tail(t.id) === 'Union' ? t.args : t.k === 'sub' && tail(t.id) === 'Optional' ? [t.args[0], { k: 'name', id: 'None' }] : null;
  if (!items) return { type: t, optional: false };
  const rest = items.filter(x => !isNone(x));
  return { type: rest.length === 1 ? rest[0] : { k: 'union', items: rest }, optional: rest.length < items.length };
}
// Mapped[X] → X (and whether it was Mapped at all).
const unwrapMapped = t => (t && t.k === 'sub' && MAPPED.has(tail(t.id)) ? { type: t.args[0] || null, mapped: true, dynamic: tail(t.id) !== 'Mapped' } : { type: t, mapped: false, dynamic: false });

// files: [{ path, text }] of Python files that use SQLAlchemy or SQLModel. Returns the schema, or one without entities.
function sqlalchemySchema(files) {
  const warnings = [];
  const parsed = files.map(f => {
    const { body, error } = parsePython(f.text);
    if (error) warnings.push(`${f.path}: ${error}`);
    const imports = new Map(), consts = new Map();
    for (const s of body) {
      if (s.k === 'import') for (const n of s.names) imports.set(n.alias, { module: n.module ? n.name : s.from, name: n.module ? null : n.name });
      if (s.k === 'assign' && s.targets.length === 1) consts.set(s.targets[0], s);
    }
    return { ...f, body, imports, consts, module: moduleOf(f.path), group: groupOf(f.path) };
  });

  // ── Bases: declarative_base(), DeclarativeBase subclasses, @as_declarative, SQLAlchemy() of Flask, SQLModel ──
  const baseNames = new Set(), flaskDbs = new Set();
  for (const f of parsed) for (const s of f.body) {
    if (s.k === 'assign' && s.value?.k === 'call') {
      const fn = lastName(s.value.func);
      if (BASE_FACTORIES.has(fn)) s.targets.forEach(t => baseNames.add(t));
      if (fn === 'SQLAlchemy') s.targets.forEach(t => flaskDbs.add(t));
    }
    if (s.k === 'class' && (s.bases.some(b => BASE_CLASSES.has(lastName(b))) || s.decorators.some(d => /(^|\.)as_declarative\b/.test(d)))) baseNames.add(s.name);
  }
  const isSqlModel = (b, f) => lastName(b) === 'SQLModel' && (b.k === 'attr' || f.imports.get('SQLModel')?.module === 'sqlmodel' || !f.imports.has('SQLModel'));
  // A base expression: the declarative base itself (not a model).
  const isBaseExpr = (b, f) => {
    const n = lastName(b);
    if (BASE_CLASSES.has(n) || isSqlModel(b, f)) return true;
    if (b.k === 'attr' && n === 'Model' && b.value?.k === 'name') {
      const from = f.imports.get(b.value.id);
      if (flaskDbs.has(b.value.id) || (from && !/^django\b/.test(from.module || '') && FLASK_RE.exec(f.text)?.[1] === b.value.id)) return true;
    }
    return b.k === 'name' && baseNames.has(n) || (b.k === 'attr' && baseNames.has(n) && !/^(models)$/.test(b.value?.id || ''));
  };

  // ── Classes ──
  const classes = [];
  for (const f of parsed) for (const s of f.body) if (s.k === 'class') classes.push({ ...s, file: f });
  const byName = new Map();
  for (const c of classes) (byName.get(c.name) || byName.set(c.name, []).get(c.name)).push(c);
  const resolveClass = (c, name) => {
    const list = byName.get(name) || [];
    if (!list.length) return null;
    const same = list.find(x => x.file === c.file);
    if (same) return same;
    const imp = c.file.imports.get(name);
    if (imp?.module) { const hit = list.find(x => imp.module.endsWith(x.file.module) || x.file.module.endsWith(imp.module.replace(/^\.+/, ''))); if (hit) return hit; }
    return list[0];
  };
  const isBaseClass = c => baseNames.has(c.name) && (c.bases.some(b => BASE_CLASSES.has(lastName(b))) || c.decorators.some(d => /(^|\.)as_declarative\b/.test(d)));
  // Which kind of mapped world a class lives in: 'sqlalchemy', 'sqlmodel' or null (a plain class, maybe a mixin).
  const worldMemo = new Map();
  function worldOf(c, seen = new Set()) {
    if (worldMemo.has(c)) return worldMemo.get(c);
    if (seen.has(c)) return null;
    seen.add(c);
    let w = null;
    if (isBaseClass(c)) w = 'sqlalchemy';
    for (const b of c.bases) {
      if (w) break;
      if (isSqlModel(b, c.file)) w = 'sqlmodel';
      else if (isBaseExpr(b, c.file)) w = 'sqlalchemy';
      else { const p = resolveClass(c, lastName(b)); if (p && p !== c) w = worldOf(p, seen); }
    }
    if (!w && c.decorators.some(d => /\.mapped(_as_dataclass)?$/.test(d))) w = 'sqlalchemy';
    // A table name and a base from a file that was not read (one model file opened on its own).
    if (!w && c.body.some(s => s.k === 'assign' && s.targets[0] === '__tablename__') && c.bases.some(b => b.k === 'name' && c.file.imports.has(b.id) && !byName.has(b.id))) w = 'sqlalchemy';
    worldMemo.set(c, w);
    return w;
  }
  const isAbstractFlag = c => c.body.some(s => s.k === 'assign' && s.targets[0] === '__abstract__' && literal(s.value) === true);
  const isConcrete = c => {
    const w = worldOf(c);
    if (w === 'sqlmodel') return literal(c.keywords.table) === true;
    return w === 'sqlalchemy' && !isBaseClass(c) && !isAbstractFlag(c);
  };
  const isEnumClass = c => c.bases.some(b => ENUM_BASES.has(lastName(b)));
  const enumValues = (from, name) => {
    const cls = from ? resolveClass(from, name) : (byName.get(name) || [])[0];
    if (!cls || !isEnumClass(cls)) return null;
    return cls.body.filter(s => s.k === 'assign' && /^[A-Za-z_]\w*$/.test(s.targets[0]) && !s.targets[0].startsWith('_')).map(s => s.targets[0]);
  };

  // Annotated aliases: str30 = Annotated[str, mapped_column(String(30))].
  function aliasOf(file, name) {
    const s = file.consts.get(name);
    const text = s?.value?.text || '';
    if (!/^Annotated\[/.test(text)) return null;
    const inner = text.slice('Annotated['.length, -1);
    let depth = 0, cut = -1;
    for (let i = 0; i < inner.length; i++) { const ch = inner[i]; if ('([{'.includes(ch)) depth++; else if (')]}'.includes(ch)) depth--; else if (ch === ',' && depth === 0) { cut = i; break; } }
    const type = parseType(cut < 0 ? inner : inner.slice(0, cut));
    let call = null;
    if (cut >= 0) { const v = parsePython(`x = ${inner.slice(cut + 1)}`).body[0]?.value; if (v?.k === 'call' && COLUMN_CALLS.has(lastName(v.func))) call = v; }
    return { type, call };
  }

  // ── What a class declares itself ──
  const fkOf = (call, fromClass) => {
    const a = call.args[0] || call.kwargs.column;
    const ref = a?.k === 'str' ? { text: a.value } : a?.k === 'attr' ? { cls: lastName(a.value), attr: a.attr, from: fromClass } : null;
    return ref && { ...ref, onDelete: literal(call.kwargs.ondelete) ?? null, onUpdate: literal(call.kwargs.onupdate) ?? null };
  };
  const kwOf = call => {
    const kw = {};
    for (const [k, e] of Object.entries(call?.kwargs || {})) { const lit = literal(e); kw[k] = lit !== undefined ? lit : e.text; }
    return kw;
  };
  const textDefault = e => {
    if (!e) return undefined;
    if (e.k === 'call' && lastName(e.func) === 'text' && e.args[0]) return literal(e.args[0]) ?? e.args[0].text;
    if (e.k === 'call' && /(^|\.)func\./.test(e.func.text || '')) return `${e.text.replace(/^.*?\bfunc\./, '')}`;
    const lit = literal(e);
    return lit !== undefined ? lit : e.text;
  };
  // A Column / mapped_column call → a raw field (types and targets are settled later).
  function columnFrom(c, attr, call, ann, line, extra = {}) {
    const args = [...call.args];
    let column = attr;
    if (args[0]?.k === 'str') column = args.shift().value;
    const kw = kwOf(call);
    if (typeof kw.name === 'string') column = kw.name;
    let typeNode = call.kwargs.type_ || null, computed = null, identity = false;
    const fks = [];
    for (const a of args) {
      const n = a.k === 'call' ? lastName(a.func) : lastName(a);
      if (n === 'ForeignKey') { const fk = fkOf(a, c); if (fk) fks.push(fk); }
      else if (n === 'Computed') computed = a.args[0] ? literal(a.args[0]) ?? a.args[0].text : '?';
      else if (n === 'Identity' || n === 'Sequence') identity = true;
      else if (!typeNode && (a.k === 'call' || a.k === 'name' || a.k === 'attr')) typeNode = a;
    }
    const m = ann ? unwrapMapped(ann) : null;
    const fromAnn = m ? unwrapOptional(m.type) : null;
    // Only Mapped[...] decides nullability (Optional → NULL); a plain annotation on Column(...) does not.
    return { name: attr, column, typeNode, annType: fromAnn?.type || null, optional: !!fromAnn?.optional, typed: !!m?.mapped, fks, computed, identity, kw,
      serverDefault: call.kwargs.server_default ? textDefault(call.kwargs.server_default) : undefined, pyDefault: call.kwargs.default ? textDefault(call.kwargs.default) : undefined, line, ...extra };
  }
  // A SQLModel field: name: type = Field(...) or a plain default.
  function sqlmodelField(c, attr, ann, value, line) {
    const fieldCall = value?.k === 'call' && lastName(value.func) === 'Field' ? value : null;
    if (fieldCall?.kwargs.sa_column?.k === 'call') return columnFrom(c, attr, fieldCall.kwargs.sa_column, null, line, { sqlmodel: true });
    const kw = kwOf(fieldCall);
    const { type, optional } = unwrapOptional(ann);
    const extraKw = fieldCall?.kwargs.sa_column_kwargs?.k === 'dict' ? Object.fromEntries(fieldCall.kwargs.sa_column_kwargs.items.filter(([k]) => k?.k === 'str').map(([k, v]) => [k.value, v])) : {};
    const fk = typeof kw.foreign_key === 'string' ? [{ text: kw.foreign_key, onDelete: kw.ondelete ?? null, onUpdate: null }] : [];
    return {
      name: attr, column: typeof kw.sa_column_name === 'string' ? kw.sa_column_name : attr, typeNode: fieldCall?.kwargs.sa_type || null, annType: type, optional, typed: true, fks: fk, computed: null, identity: false,
      kw: { ...kw, ...(kw.max_length ? { max_length: kw.max_length } : {}) }, sqlmodel: true, maxLength: typeof kw.max_length === 'number' ? kw.max_length : null,
      serverDefault: extraKw.server_default ? textDefault(extraKw.server_default) : undefined,
      pyDefault: fieldCall ? (kw.default !== undefined ? kw.default : kw.default_factory) : value ? textDefault(value) : undefined,
      comment: kw.description ?? (extraKw.comment ? literal(extraKw.comment) : undefined), line,
    };
  }
  // The class is the target of a relationship rather than a column type.
  const looksLikeModel = (c, t) => {
    if (!t) return false;
    if (t.k === 'sub' && COLLECTIONS.has(tail(t.id))) return true;
    if (t.k !== 'name') return false;
    const cls = resolveClass(c, tail(t.id));
    return !!cls && !isEnumClass(cls) && !!worldOf(cls);
  };
  const ownMemo = new Map();
  function ownOf(c) {
    if (ownMemo.has(c)) return ownMemo.get(c);
    const own = { fields: [], relationships: [], tablename: null, tableArgs: null, tableCall: null, declaredTablename: false, props: [], methods: [], line: c.line };
    const world = worldOf(c);
    for (const s of c.body) {
      if (s.k === 'def') {
        if (s.name === '__tablename__') { own.declaredTablename = true; continue; }
        if (s.decorators.some(d => /declared_attr/.test(d))) continue;
        (s.decorators.some(d => /property/.test(d)) ? own.props : own.methods).push(s.name);
        continue;
      }
      if (s.k !== 'assign' || s.targets.length !== 1) continue;
      const name = s.targets[0];
      if (name === '__tablename__') { const v = literal(s.value); if (typeof v === 'string') own.tablename = v; continue; }
      if (name === '__table_args__') { own.tableArgs = s.value; continue; }
      if (name === '__table__') { own.tableCall = s.value?.k === 'call' && lastName(s.value.func) === 'Table' ? s.value : null; continue; }
      if (name.startsWith('__') || NOT_COLUMNS.has(name) || name.startsWith('_')) continue;
      const v = s.value;
      const ann = s.annotation ? parseType(s.annotation) : null;
      if (ann && ann.k === 'sub' && tail(ann.id) === 'ClassVar') continue;
      const fn = v?.k === 'call' ? lastName(v.func) : null;
      if (fn && REL_CALLS.has(fn)) { own.relationships.push({ name, call: v, ann, line: s.line }); continue; }
      if (fn && SKIP_CALLS.has(fn)) continue;
      let col = fn && COLUMN_CALLS.has(fn) ? v : null;
      if (!col && fn === 'deferred' && v.args[0]?.k === 'call' && COLUMN_CALLS.has(lastName(v.args[0].func))) col = v.args[0];
      if (col) { own.fields.push(columnFrom(c, name, col, ann, s.line)); continue; }
      if (world === 'sqlmodel' && ann) {
        const t = unwrapOptional(ann).type;
        if (looksLikeModel(c, t)) { own.relationships.push({ name, call: null, ann, line: s.line }); continue; }
        if (!fn || fn === 'Field') own.fields.push(sqlmodelField(c, name, ann, v, s.line));
        continue;
      }
      if (ann && !v) {
        const m = unwrapMapped(ann);
        if (!m.mapped) continue;
        const t = unwrapOptional(m.type).type;
        if (m.dynamic || looksLikeModel(c, t)) { own.relationships.push({ name, call: null, ann, line: s.line }); continue; }
        const alias = t?.k === 'name' ? aliasOf(c.file, t.id) : null;
        if (alias?.call) own.fields.push(columnFrom(c, name, alias.call, { k: 'sub', id: 'Mapped', args: [alias.type] }, s.line, { optional: unwrapOptional(m.type).optional || unwrapOptional(alias.type).optional }));
        else own.fields.push({ name, column: name, typeNode: null, annType: alias ? unwrapOptional(alias.type).type : t, optional: unwrapOptional(m.type).optional, typed: true, fks: [], computed: null, identity: false, kw: {}, line: s.line });
      }
    }
    // A typed column whose type is an Annotated alias keeps the alias' settings.
    for (const f of own.fields) {
      if (f.typeNode || !f.annType || f.annType.k !== 'name') continue;
      const alias = aliasOf(c.file, f.annType.id);
      if (!alias) continue;
      f.annType = unwrapOptional(alias.type).type;
      if (alias.call) { const a = columnFrom(c, f.name, alias.call, null, f.line); f.typeNode ||= a.typeNode; f.fks = f.fks.length ? f.fks : a.fks; f.kw = { ...a.kw, ...f.kw }; f.serverDefault ??= a.serverDefault; f.pyDefault ??= a.pyDefault; }
    }
    ownMemo.set(c, own);
    return own;
  }

  // ── Which classes become entities: mapped classes, and the mixins and abstract bases they take columns from ──
  const concrete = classes.filter(isConcrete);
  const wanted = new Set(concrete);
  const climb = (c, seen = new Set()) => {
    for (const b of c.bases) {
      if (isBaseExpr(b, c.file)) continue;
      const p = resolveClass(c, lastName(b));
      if (!p || p === c || seen.has(p)) continue;
      seen.add(p);
      if (!isEnumClass(p) && ownOf(p).fields.length) wanted.add(p);
      climb(p, seen);
    }
  };
  for (const c of concrete) climb(c);
  for (const c of classes) if (worldOf(c) && isAbstractFlag(c) && ownOf(c).fields.length) wanted.add(c);

  // Ids: group.Class; a second class of that name in the group gets its module path.
  const idOf = new Map();
  const used = new Set();
  for (const c of [...wanted].sort((a, b) => (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : a.line - b.line))) {
    let id = `${c.file.group}.${c.name}`;
    if (used.has(id)) id = `${c.file.module}.${c.name}`;
    used.add(id);
    idOf.set(c, id);
  }
  const hasDeclaredTablename = (c, seen = new Set()) => {
    if (seen.has(c)) return false;
    seen.add(c);
    if (ownOf(c).declaredTablename) return true;
    return c.bases.some(b => { const p = resolveClass(c, lastName(b)); return p && p !== c && hasDeclaredTablename(p, seen); });
  };

  // ── Entities, with inherited columns (mixins and abstract bases copy theirs; a mapped parent keeps its own table) ──
  const entities = new Map();
  const built = new Map();
  const resolving = new Set();
  function build(c) {
    if (built.has(c)) return built.get(c);
    if (resolving.has(c)) return null;
    resolving.add(c);
    const own = ownOf(c);
    const world = worldOf(c);
    const parents = [], abstracts = [], fields = [], seen = new Set();
    for (const b of c.bases) {
      if (isBaseExpr(b, c.file)) continue;
      const p = resolveClass(c, lastName(b));
      if (!p || p === c || !wanted.has(p)) continue;
      const pe = build(p);
      if (!pe) continue;
      if (pe.kind === 'abstract') {
        abstracts.push(pe.id);
        for (const f of pe.fields) if (!seen.has(f.name)) { seen.add(f.name); fields.push({ ...f, inherited: f.inherited || p.name }); }
      } else parents.push({ pe, cls: p });
    }
    let kind = isConcrete(c) ? 'model' : 'abstract';
    let table = null, schema = null;
    if (kind === 'model') {
      table = own.tablename || (own.tableCall && literal(own.tableCall.args[0])) || null;
      if (!table && parents.length) { kind = 'proxy'; table = parents[0].pe.table; }
      else if (!table) table = world === 'sqlmodel' || hasDeclaredTablename(c) ? lower(c.name) : c.bases.some(b => b.k === 'attr' && lastName(b) === 'Model') ? snake(c.name) : lower(c.name);
    }
    for (const f of own.fields) { if (seen.has(f.name)) fields.splice(fields.findIndex(x => x.name === f.name), 1); seen.add(f.name); fields.push(f); }
    if (own.tableCall) for (const a of own.tableCall.args.slice(2)) if (a.k === 'call' && lastName(a.func) === 'Column') { const f = columnFrom(c, null, a, null, a.line ?? c.line); f.name = f.column; if (!seen.has(f.name)) { seen.add(f.name); fields.push(f); } }
    if (kind === 'proxy') for (const f of parents[0].pe.fields) if (!seen.has(f.name)) fields.push({ ...f, inherited: parents[0].cls.name });
    const id = idOf.get(c);
    const e = {
      id, name: c.name, app: c.file.group, group: c.file.group, kind, orm: world || 'sqlalchemy', mixin: kind === 'abstract' && !worldOf(c), file: c.file.path, line: c.line, doc: c.doc || null,
      table, schema, fields, parents: parents.map(p => p.pe.id), extends: abstracts, meta: { indexes: [], constraints: [] }, props: own.props, methods: own.methods.filter(m => !m.startsWith('__') || m === '__repr__' || m === '__str__'), managers: [],
      _class: c, _args: own.tableArgs || (own.tableCall ? { k: 'tuple', items: own.tableCall.args.slice(2).filter(a => a.k === 'call' && lastName(a.func) !== 'Column').concat(own.tableCall.kwargs.schema ? [{ k: 'dict', items: [[{ k: 'str', value: 'schema' }, own.tableCall.kwargs.schema]] }] : []) } : null), _rels: own.relationships,
    };
    entities.set(id, e);
    built.set(c, e);
    resolving.delete(c);
    return e;
  }
  for (const c of wanted) build(c);
  // Single-table inheritance: a subclass without a table of its own keeps its columns in its parent's table.
  for (const e of entities.values()) {
    const pe = e.kind === 'proxy' && entities.get(e.parents[0]);
    if (!pe) continue;
    for (const f of ownOf(e._class).fields) if (!pe.fields.some(x => x.name === f.name)) pe.fields.push({ ...f, inherited: e.name });
  }

  // ── Core tables: users_roles = Table("users_roles", Base.metadata, Column(...), ...) ──
  const coreByVar = new Map();
  for (const f of parsed) for (const s of f.body) {
    if (s.k !== 'assign' || s.targets.length !== 1 || s.value?.k !== 'call' || lastName(s.value.func) !== 'Table') continue;
    const name = literal(s.value.args[0]);
    if (typeof name !== 'string') continue;
    const pseudo = { name, file: f, line: s.line, bases: [], body: [], decorators: [], keywords: {} };
    const fields = s.value.args.slice(2).filter(a => a.k === 'call' && lastName(a.func) === 'Column').map(a => { const x = columnFrom(pseudo, null, a, null, a.line ?? s.line); x.name = x.column; return x; });
    let id = `${f.group}.${name}`;
    if (entities.has(id)) id = `${f.module}.${name}`;
    const e = { id, name, app: f.group, group: f.group, kind: 'model', orm: 'sqlalchemy', core: true, file: f.path, line: s.line, doc: null, table: name, schema: null, fields, parents: [], extends: [], meta: { indexes: [], constraints: [] }, props: [], methods: [], managers: [],
      _class: pseudo, _args: { k: 'tuple', items: s.value.args.slice(2).filter(a => a.k === 'call' && lastName(a.func) !== 'Column').concat(s.value.kwargs.schema ? [{ k: 'dict', items: [[{ k: 'str', value: 'schema' }, s.value.kwargs.schema]] }] : []) }, _rels: [] };
    entities.set(id, e);
    coreByVar.set(s.targets[0], e);
  }

  // ── Table arguments: schema, unique constraints, indexes, checks, primary and foreign keys ──
  const colName = (e, a) => {
    const v = a.k === 'str' ? a.value : a.k === 'name' ? a.id : a.k === 'attr' ? a.attr : null;
    return v && (e.fields.find(f => f.name === v)?.column || v);
  };
  for (const e of entities.values()) {
    const items = e._args?.k === 'tuple' || e._args?.k === 'list' ? e._args.items : e._args?.k === 'dict' ? [e._args] : [];
    for (const a of items) {
      if (a.k === 'dict') { const d = literal(a) || {}; if (typeof d.schema === 'string') e.schema = d.schema; if (typeof d.comment === 'string' && !e.doc) e.doc = d.comment; continue; }
      if (a.k !== 'call') continue;
      const n = lastName(a.func);
      const name = literal(a.kwargs.name) ?? null;
      if (n === 'UniqueConstraint') { const cols = a.args.map(x => colName(e, x)).filter(Boolean); e.meta.constraints.push({ kind: 'UNIQUE', name, columns: cols }); if (cols.length === 1) e._unique = [...(e._unique || []), cols[0]]; }
      else if (n === 'Index') { const cols = a.args.slice(1).map(x => colName(e, x)).filter(Boolean); const unique = literal(a.kwargs.unique) === true; e.meta.indexes.push({ name: literal(a.args[0]) ?? null, columns: cols, unique }); if (cols.length === 1) e._index = [...(e._index || []), [cols[0], unique]]; }
      else if (n === 'PrimaryKeyConstraint') e._pk = a.args.map(x => colName(e, x)).filter(Boolean);
      else if (n === 'CheckConstraint') e.meta.constraints.push({ kind: 'CHECK', name, expr: literal(a.args[0]) ?? a.args[0]?.text ?? '' });
      else if (n === 'ForeignKeyConstraint') {
        const cols = (literal(a.args[0]) || []).map(String), refs = (literal(a.args[1]) || []).map(String);
        if (cols.length && refs.length) e._fkc = [...(e._fkc || []), { cols, refs, name, onDelete: literal(a.kwargs.ondelete) ?? null, onUpdate: literal(a.kwargs.onupdate) ?? null, line: a.line }];
      }
    }
  }

  // ── Columns: types, keys, nulls and defaults ──
  const ctxFor = c => ({ enumValues: name => enumValues(c, name) });
  const typeFromAnn = (c, f) => {
    const t = f.annType;
    if (!t || t.k !== 'name') return t?.k === 'sub' ? pyTypeOf(tail(t.id), { sqlmodel: f.sqlmodel }) : null;
    const values = enumValues(c, tail(t.id));
    if (values) return { name: 'Enum', label: `Enum(${lower(tail(t.id))})`, sql: lower(tail(t.id)), family: 'text', length: null, enum: { name: lower(tail(t.id)), values }, array: false };
    return pyTypeOf(t.id, { sqlmodel: f.sqlmodel, maxLength: f.maxLength });
  };
  for (const e of entities.values()) {
    const pkSet = new Set(e._pk || []);
    for (const f of e.fields) {
      if (f._done) continue;
      const c = e._class;
      const t = f.typeNode ? typeOf(f.typeNode, ctxFor(c)) : typeFromAnn(c, f);
      f._type = t;
      f._explicit = !!f.typeNode;
      f.pk = f.kw.primary_key === true || pkSet.has(f.column);
      f.null = typeof f.kw.nullable === 'boolean' ? f.kw.nullable : f.pk ? false : f.typed ? f.optional : true;
      f.unique = f.kw.unique === true || !!f.pk || (e._unique || []).includes(f.column) || (e._index || []).some(([col, u]) => u && col === f.column);
      f.index = f.kw.index === true || (e._index || []).some(([col]) => col === f.column);
      f.default = f.serverDefault !== undefined ? f.serverDefault : f.pyDefault;
      if (f.comment === undefined) f.comment = typeof f.kw.comment === 'string' ? f.kw.comment : typeof f.kw.doc === 'string' ? f.kw.doc : null;
      if (t?.enum?.values?.length) f.choices = t.enum.values.slice(0, 60).map(v => [v, v]);
      if (f.computed) f.generated = String(f.computed);
      f._done = true;
    }
  }

  // ── Foreign keys and the tables they point at ──
  const byTable = new Map();
  for (const e of entities.values()) if (e.table && e.kind === 'model') { byTable.set(lower(e.table), e); if (e.schema) byTable.set(lower(`${e.schema}.${e.table}`), e); }
  const external = (table, col) => {
    const id = `external.${table}`;
    if (!entities.has(id)) entities.set(id, { id, name: table, app: 'external', group: 'external', kind: 'external', orm: 'sqlalchemy', file: null, line: null, doc: 'Not found in the files that were read.', table, schema: null,
      fields: [{ name: col || 'id', column: col || 'id', type: '?', dbType: null, family: 'other', pk: true, null: false, unique: true, kw: {}, _done: true }], parents: [], extends: [], meta: {}, props: [], methods: [], managers: [] });
    return entities.get(id);
  };
  // 'users.id', 'auth.users.id' or User.id → { entity, column }
  function target(e, fk) {
    if (fk.cls) {
      const cls = resolveClass(fk.from || e._class, fk.cls);
      const te = cls && built.get(cls);
      if (te) return { entity: te, column: te.fields.find(f => f.name === fk.attr)?.column || fk.attr };
      return { entity: external(lower(fk.cls), fk.attr), column: fk.attr };
    }
    const parts = String(fk.text).split('.');
    const column = parts.length > 1 ? parts.pop() : 'id';
    const table = parts.join('.');
    const te = byTable.get(lower(table)) || byTable.get(lower(parts[parts.length - 1] || ''));
    return { entity: te || external(parts[parts.length - 1] || table, column), column };
  }
  const relations = [];
  const fieldOf = (te, column) => te.fields.find(f => f.column === column) || te.fields.find(f => f.name === column);
  for (const e of [...entities.values()]) {
    if (e.kind === 'external') continue;
    for (const f of e.fields) {
      const fk = f.fks?.[0];
      if (!fk) continue;
      const { entity: te, column } = target(e, fk);
      const tf = fieldOf(te, column);
      f.target = te.id;
      f.onDelete = fk.onDelete || null;
      if (fk.onUpdate) f.onUpdate = fk.onUpdate;
      // Without a type of its own, a foreign key column takes the type of the column it points at (as SQLAlchemy does).
      if (!f._explicit && tf?._type) f._type = tf._type;
      const parentLink = f.pk && e.parents.includes(te.id);
      if (parentLink) f.parentLink = true;
      f.rel = f.pk ? (e.fields.filter(x => x.pk).length > 1 ? 'fk' : 'o2o') : f.unique ? 'o2o' : 'fk';
      if (e.kind === 'abstract' || f.inherited && e.kind === 'proxy') continue;
      relations.push({ id: `${e.id}.${f.name}`, from: e.id, fromField: f.name, to: te.id, toField: tf?.name || column, kind: parentLink ? 'inherit' : f.rel, onDelete: f.onDelete, onUpdate: f.onUpdate || null, nullable: f.null });
    }
    for (const c of e._fkc || []) {
      const t = target(e, { text: c.refs[0] });
      const fromFields = c.cols.map(col => e.fields.find(f => f.column === col)?.name || col);
      for (const name of fromFields) { const f = e.fields.find(x => x.name === name); if (f) { f.target = t.entity.id; f.rel = 'fk'; if (!f._type) f._type = fieldOf(t.entity, c.refs[fromFields.indexOf(name)]?.split('.').pop())?._type; } }
      if (e.kind === 'abstract') continue;
      if (c.cols.length === 1) {
        const f = e.fields.find(x => x.name === fromFields[0]);
        relations.push({ id: `${e.id}.${fromFields[0]}`, from: e.id, fromField: fromFields[0], to: t.entity.id, toField: fieldOf(t.entity, t.column)?.name || t.column, kind: 'fk', onDelete: c.onDelete, onUpdate: c.onUpdate, nullable: f ? f.null : true });
        if (f) f.onDelete = c.onDelete;
      } else relations.push({ id: `${e.id}.(${c.cols.join(',')})`, from: e.id, fromField: fromFields[0], fromFields, to: t.entity.id, toField: c.refs[0].split('.').pop(), toFields: c.refs.map(r => r.split('.').pop()), kind: 'fk', onDelete: c.onDelete, name: c.name });
    }
  }

  // ── Relationships: many-to-many through an association table, reverse names, and the list shown in the inspector ──
  const tableEntity = name => [...entities.values()].find(x => x.core && lower(x.table) === lower(name));
  const secondaryOf = (e, node) => {
    if (!node) return null;
    if (node.k === 'str') return tableEntity(node.value) || { table: node.value, missing: true };
    const n = lastName(node);
    return coreByVar.get(n) || tableEntity(n) || null;
  };
  const relTarget = (e, r) => {
    let name = null;
    const a = r.call?.args[0] || r.call?.kwargs.argument;
    if (a?.k === 'str') name = tail(a.value.trim());
    else if (a?.k === 'name' || a?.k === 'attr') name = lastName(a);
    else if (a?.k === 'other' && /lambda/.test(a.text)) name = (/(\w+)\s*$/.exec(a.text) || [])[1];
    if (!name && r.ann) {
      let t = unwrapOptional(unwrapMapped(r.ann).type).type;
      if (t?.k === 'sub' && COLLECTIONS.has(tail(t.id))) t = t.args[0];
      t = unwrapOptional(t).type;
      if (t?.k === 'name') name = tail(t.id);
    }
    const cls = name && resolveClass(e._class, name);
    return cls && built.get(cls) ? built.get(cls) : null;
  };
  const m2mTables = new Set();
  const dropTables = new Set();
  for (const e of entities.values()) {
    if (e.kind === 'external' || e.core) continue;
    e.relationships = [];
    for (const r of e._rels || []) {
      const te = relTarget(e, r);
      const backPopulates = literal(r.call?.kwargs.back_populates) ?? null;
      const br = r.call?.kwargs.backref;
      const backref = br ? (br.k === 'call' ? literal(br.args[0]) : literal(br)) ?? null : null;
      const sec = secondaryOf(e, r.call?.kwargs.secondary || r.call?.kwargs.link_model);
      const link = r.call?.kwargs.link_model ? (() => { const cls = resolveClass(e._class, lastName(r.call.kwargs.link_model)); return cls && built.get(cls); })() : null;
      const info = { name: r.name, target: te?.id || null, secondary: link?.table || sec?.table || null, backPopulates: backPopulates || backref, line: r.line };
      e.relationships.push(info);
      if (!te) continue;
      if (info.secondary) {
        e.fields.push({ name: r.name, column: null, type: 'relationship', dbType: null, family: 'relation', rel: 'm2m', target: te.id, pk: false, null: true, unique: false, kw: {}, line: r.line, _done: true, through: link?.id });
        if (sec?.core) dropTables.add(sec.id);
        if (m2mTables.has(lower(info.secondary)) || e.kind === 'abstract') continue;
        m2mTables.add(lower(info.secondary));
        relations.push({ id: `${e.id}.${r.name}`, from: e.id, fromField: r.name, to: te.id, toField: te.fields.find(f => f.pk)?.name || 'id', kind: 'm2m', table: link ? null : info.secondary, through: link?.id || null, nullable: true });
        continue;
      }
      // One side holds the foreign key: name the accessor on the other side.
      const fwd = relations.find(x => x.from === e.id && x.to === te.id && x.kind !== 'm2m');
      const back = relations.find(x => x.from === te.id && x.to === e.id && x.kind !== 'm2m');
      if (fwd && info.backPopulates) (te.reverse ||= []).push({ from: e.id, field: fwd.fromField, kind: fwd.kind, name: info.backPopulates });
      else if (back) (e.reverse ||= []).push({ from: te.id, field: back.fromField, kind: back.kind, name: r.name });
    }
  }
  // Association tables are drawn as many-to-many lines, as Django's are.
  for (const id of dropTables) entities.delete(id);
  for (const e of entities.values()) if (e.reverse) e.reverse = e.reverse.filter((x, i, a) => a.findIndex(y => y.from === x.from && y.field === x.field) === i);

  // ── Final field shape ──
  for (const e of entities.values()) {
    for (const f of e.fields) {
      const t = f._type;
      if (f.family !== 'relation' || f.rel !== 'm2m') {
        f.type = t?.label || (f.target ? 'ForeignKey' : '?');
        f.dbType = t?.sql || null;
        f.family = t?.family || 'other';
      }
      const intPk = f.pk && /^(integer|bigint|smallint)$/.test(f.dbType || '') && e.fields.filter(x => x.pk).length === 1;
      f.auto = f.identity || f.kw.autoincrement === true || (intPk && f.kw.autoincrement !== false && !f.target);
      if (f.maxLength && !f.kw.max_length) f.kw.max_length = f.maxLength;
      for (const k of ['typeNode', 'annType', 'optional', 'typed', 'fks', 'computed', 'identity', 'serverDefault', 'pyDefault', 'sqlmodel', 'maxLength', '_type', '_done', '_explicit']) delete f[k];
    }
    for (const k of ['_class', '_args', '_rels', '_pk', '_unique', '_index', '_fkc']) delete e[k];
    for (const a of e.extends || []) relations.push({ id: `${e.id}.<extends:${a}>`, from: e.id, fromField: null, to: a, toField: null, kind: 'extends' });
    if (e.kind === 'proxy' && e.parents[0]) relations.push({ id: `${e.id}.<proxy>`, from: e.id, fromField: null, to: e.parents[0], toField: null, kind: 'proxy' });
  }
  const live = relations.filter(r => entities.has(r.from) && entities.has(r.to));

  // Models made at run time cannot be read: say so where it happens.
  const bases = [...baseNames, 'SQLModel'].map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  if (bases) {
    const dynamic = new RegExp(`\\btype\\([^;\\n]*?,\\s*\\(\\s*(?:${bases})\\s*,?\\s*\\)`);
    for (const f of parsed) if (dynamic.test(f.text)) warnings.push(`${f.path} makes model classes when it runs (type(…)); those models are not shown.`);
  }
  const list = [...entities.values()];
  const groups = [...new Set(list.map(e => e.group))].map(id => ({ id, label: id, external: list.filter(e => e.group === id).every(e => e.kind === 'external') }));
  const orms = [...new Set(list.filter(e => e.kind !== 'external').map(e => e.orm))].sort();
  return { source: 'django', orms, entities: list, relations: live, groups, warnings, files: [...new Set(list.map(e => e.file).filter(Boolean))] };
}

// The DB MODELS side when a repository has Django models and SQLAlchemy or SQLModel ones.
function mergeModelSchemas(django, alchemy) {
  if (!alchemy) return django ? { ...django, orms: django.orms || ['django'] } : null;
  if (!django) return alchemy;
  const groups = new Set(django.groups.map(g => g.id));
  const rename = new Map(alchemy.groups.filter(g => groups.has(g.id)).map(g => [g.id, `${g.id} (sqlalchemy)`]));
  const ids = new Map();
  const taken = new Set(django.entities.map(e => e.id));
  const entities = alchemy.entities.map(e => {
    const group = rename.get(e.group) || e.group;
    const id = taken.has(e.id) ? `${group}.${e.name}` : e.id;
    ids.set(e.id, id);
    return { ...e, id, group, app: rename.get(e.app) || e.app, parents: e.parents, extends: e.extends };
  });
  const fix = id => ids.get(id) || id;
  for (const e of entities) {
    e.parents = (e.parents || []).map(fix);
    e.extends = (e.extends || []).map(fix);
    e.fields = e.fields.map(f => (f.target ? { ...f, target: fix(f.target), through: f.through ? fix(f.through) : f.through } : f));
    if (e.reverse) e.reverse = e.reverse.map(r => ({ ...r, from: fix(r.from) }));
    if (e.relationships) e.relationships = e.relationships.map(r => ({ ...r, target: r.target && fix(r.target) }));
  }
  const relations = alchemy.relations.map(r => ({ ...r, id: `${fix(r.from)}${r.id.slice(r.from.length)}`, from: fix(r.from), to: fix(r.to), through: r.through ? fix(r.through) : r.through }));
  return {
    ...django, orms: ['django', ...alchemy.orms], entities: [...django.entities, ...entities], relations: [...django.relations, ...relations],
    groups: [...django.groups, ...alchemy.groups.map(g => ({ ...g, id: rename.get(g.id) || g.id, label: rename.get(g.id) || g.label }))],
    warnings: [...django.warnings, ...alchemy.warnings], files: [...new Set([...(django.files || []), ...alchemy.files])],
  };
}

module.exports = { sqlalchemySchema, mergeModelSchemas, isAlchemySource, parseType, unwrapOptional, groupOf };
