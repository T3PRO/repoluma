// SQLAlchemy column types (and the Python types of typed models) → the SQL type they become (PostgreSQL flavour), a
// short label for the cards and the type family used for colours and for comparing models with tables.
const { lastName, literal } = require('./python');

// name (lower case) → [sql, family]; a function gets the call's arguments.
const SIMPLE = {
  integer: ['integer', 'number'], int: ['integer', 'number'], biginteger: ['bigint', 'number'], bigint: ['bigint', 'number'],
  smallinteger: ['smallint', 'number'], smallint: ['smallint', 'number'], mediumint: ['mediumint', 'number'],
  float: ['double precision', 'number'], double: ['double precision', 'number'], double_precision: ['double precision', 'number'], real: ['real', 'number'], money: ['money', 'number'],
  text: ['text', 'text'], unicodetext: ['text', 'text'], clob: ['text', 'text'], tinytext: ['tinytext', 'text'], mediumtext: ['mediumtext', 'text'], longtext: ['longtext', 'text'], citext: ['citext', 'text'],
  boolean: ['boolean', 'bool'], bool: ['boolean', 'bool'], bit: ['bit', 'number'],
  date: ['date', 'date'], time: ['time', 'date'], interval: ['interval', 'date'], year: ['year', 'date'],
  uuid: ['uuid', 'uuid'], guid: ['uuid', 'uuid'], uniqueidentifier: ['uuid', 'uuid'],
  json: ['json', 'json'], jsonb: ['jsonb', 'json'], hstore: ['hstore', 'json'],
  largebinary: ['bytea', 'binary'], binary: ['bytea', 'binary'], varbinary: ['bytea', 'binary'], blob: ['bytea', 'binary'], longblob: ['bytea', 'binary'], bytea: ['bytea', 'binary'], pickletype: ['bytea', 'binary'],
  inet: ['inet', 'text'], cidr: ['cidr', 'text'], macaddr: ['macaddr', 'text'], tsvector: ['tsvector', 'other'], xml: ['xml', 'text'],
};
const STRINGS = new Set(['string', 'varchar', 'nvarchar', 'unicode', 'autostring', 'char', 'nchar', 'character']);
const TIMESTAMPS = new Set(['datetime', 'timestamp', 'datetime2', 'smalldatetime']);
const NUMERICS = new Set(['numeric', 'decimal', 'dec']);

const num = e => (e && e.k === 'num' ? e.value : undefined);
const kwLit = (e, k) => { const v = e?.kwargs?.[k]; return v ? literal(v) : undefined; };

// One SQLAlchemy type expression (String(50), sa.DateTime(timezone=True), postgresql.JSONB, Enum(Status)…).
// ctx.enumValues(name) → member names of a Python enum class, or null. Returns { name, label, sql, family, length,
// enum: { name, values } | null, array }.
function typeOf(e, ctx = {}) {
  if (!e) return null;
  const call = e.k === 'call' ? e : null;
  const name = lastName(call ? call.func : e);
  if (!name) return null;
  const n = name.toLowerCase();
  const args = call?.args || [];
  if (n === 'array') {
    const inner = typeOf(args[0] || call?.kwargs?.item_type, ctx);
    return { name, label: `ARRAY(${inner?.label || '?'})`, sql: `${inner?.sql || 'text'}[]`, family: inner?.family || 'other', length: null, enum: null, array: true };
  }
  if (n === 'enum') {
    const strs = args.filter(a => a.k === 'str').map(a => a.value);
    const cls = args.find(a => a.k === 'name' || a.k === 'attr');
    const values = strs.length ? strs : cls && ctx.enumValues ? ctx.enumValues(lastName(cls)) || [] : [];
    const typeName = kwLit(call, 'name') || (cls ? lastName(cls).toLowerCase() : null);
    const native = kwLit(call, 'native_enum') !== false;
    const length = kwLit(call, 'length') ?? (values.length ? Math.max(...values.map(v => String(v).length)) : null);
    return { name, label: typeName ? `Enum(${typeName})` : 'Enum', sql: native && typeName ? typeName : `varchar${length ? `(${length})` : ''}`, family: 'text', length, enum: { name: native ? typeName : null, values }, array: false };
  }
  if (STRINGS.has(n)) {
    const length = num(args[0]) ?? kwLit(call, 'length') ?? null;
    const sql = n === 'char' || n === 'nchar' || n === 'character' ? `char(${length ?? 1})` : length ? `varchar(${length})` : 'varchar';
    return { name, label: length ? `${name}(${length})` : name, sql, family: 'text', length, enum: null, array: false };
  }
  if (TIMESTAMPS.has(n)) {
    const tz = kwLit(call, 'timezone') === true || (args[0]?.k === 'const' && args[0].value === true);
    return { name, label: tz ? `${name}(tz)` : name, sql: tz ? 'timestamp with time zone' : n === 'timestamp' || n === 'datetime' ? 'timestamp without time zone' : n, family: 'date', length: null, enum: null, array: false };
  }
  if (NUMERICS.has(n)) {
    const p = num(args[0]) ?? kwLit(call, 'precision'), s = num(args[1]) ?? kwLit(call, 'scale');
    return { name, label: p != null ? `${name}(${p}${s != null ? `,${s}` : ''})` : name, sql: p != null ? `numeric(${p},${s ?? 0})` : 'numeric', family: 'number', length: null, enum: null, array: false };
  }
  if (n === 'tinyint') {
    const w = num(args[0]) ?? kwLit(call, 'display_width');
    return { name, label: name, sql: w === 1 ? 'tinyint(1)' : 'tinyint', family: 'number', length: null, enum: null, array: false };
  }
  if (n === 'time' && kwLit(call, 'timezone') === true) return { name, label: `${name}(tz)`, sql: 'time with time zone', family: 'date', length: null, enum: null, array: false };
  const known = SIMPLE[n];
  if (known) return { name, label: name, sql: known[0], family: known[1], length: null, enum: null, array: false };
  // A type of the project or of a plugin: guess the family from its name.
  const family = /uuid|guid/i.test(n) ? 'uuid' : /json/i.test(n) ? 'json' : /date|time/i.test(n) ? 'date' : /int|num|dec|money|float/i.test(n) ? 'number' : /bool/i.test(n) ? 'bool' : /char|text|str|email|url/i.test(n) ? 'text' : 'other';
  return { name, label: name, sql: n, family, length: null, enum: null, array: false };
}

// Python annotation types → the SQLAlchemy type a typed model gets by default (str → String in SQLAlchemy, AutoString in
// SQLModel). Returns a typeOf() result or null.
const PY = { int: 'Integer', float: 'Float', bool: 'Boolean', bytes: 'LargeBinary', datetime: 'DateTime', date: 'Date', time: 'Time', timedelta: 'Interval', Decimal: 'Numeric', UUID: 'Uuid', dict: 'JSON', list: 'JSON', Dict: 'JSON', List: 'JSON', Any: 'JSON' };
function pyTypeOf(name, { sqlmodel = false, maxLength = null } = {}) {
  const last = String(name || '').split('.').pop();
  if (last === 'str') {
    const label = sqlmodel ? 'AutoString' : 'String';
    return { name: label, label: maxLength ? `${label}(${maxLength})` : label, sql: maxLength ? `varchar(${maxLength})` : 'varchar', family: 'text', length: maxLength, enum: null, array: false };
  }
  const sa = PY[last];
  return sa ? typeOf({ k: 'name', id: sa, text: sa }) : null;
}

module.exports = { typeOf, pyTypeOf };
