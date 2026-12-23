// SQL files → a schema of tables, views, columns, keys, indexes, enums and comments. Statements are applied in file
// order, so a folder of migrations (V1__init.sql, V2__more.sql …) ends as the final schema. Data statements are
// skipped quickly. Works with PostgreSQL (including pg_dump output), MySQL, SQLite and SQL Server dialects.

const KEYWORD_TYPES = new Set(['double', 'character', 'varying', 'precision', 'with', 'without', 'time', 'zone', 'unsigned', 'signed', 'zerofill', 'national', 'large', 'object']);

// → [{ text, tokens, line }] statements; tokens: { t: 'id'|'qid'|'str'|'num'|'op', v, line }
function statements(src) {
  const s = String(src).replace(/\r\n?/g, '\n');
  const out = [];
  out.problems = [];
  const mysql = /`|\bENGINE\s*=/i.test(s);
  const open = [];
  const problem = (at, text) => out.problems.push({ line: at, text });
  let tokens = [], line = 1, start = 1, i = 0, depth = 0;
  const push = (t, v) => { if (!tokens.length) start = line; tokens.push({ t, v, line }); };
  const end = () => { if (tokens.length) out.push({ tokens, line: start }); tokens = []; depth = 0; };
  while (i < s.length) {
    const c = s[i];
    if (c === '\n') {
      line++; i++;
      // SQL Server batches end with GO on its own line.
      if (/^[ \t]*GO[ \t]*(\n|$)/i.test(s.slice(i, i + 6)) && depth === 0) { end(); i = s.indexOf('\n', i); if (i < 0) break; }
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\f') { i++; continue; }
    if (c === '\u0001') { // rows left out by read.js: only their line count is here
      const m = /^\u0001(\d+)\u0001/.exec(s.slice(i, i + 24));
      if (m) line += Number(m[1]);
      i += m ? m[0].length : 1;
      continue;
    }
    if (c === '\\' && !tokens.length) { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '-' && s[i + 1] === '-') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '/' && s[i + 1] === '*') { const j = s.indexOf('*/', i + 2); const chunk = s.slice(i, j < 0 ? s.length : j + 2); if (j < 0) problem(line, 'A /* comment starts here and is never closed.'); line += (chunk.match(/\n/g) || []).length; i = j < 0 ? s.length : j + 2; continue; }
    if (c === '#' && (mysql || i === 0 || s[i - 1] === '\n')) { while (i < s.length && s[i] !== '\n') i++; continue; } // MySQL comment lines
    if (c === "'" || ((c === 'E' || c === 'e' || c === 'N' || c === 'n') && s[i + 1] === "'")) {
      let j = c === "'" ? i + 1 : i + 2, v = '';
      const from = line;
      while (j < s.length) {
        if (s[j] === "'" && s[j + 1] === "'") { v += "'"; j += 2; continue; }
        if (s[j] === '\\' && (mysql || c !== "'")) { v += s[j + 1] || ''; j += 2; continue; }
        if (s[j] === "'") break;
        if (s[j] === '\n') line++;
        v += s[j++];
      }
      if (j >= s.length) problem(from, 'A text in quotes starts here and is never closed.');
      push('str', v);
      i = j + 1;
      continue;
    }
    if (c === '$') {
      const m = /^\$([A-Za-z_]\w*)?\$/.exec(s.slice(i, i + 64));
      if (m) {
        const close = s.indexOf(m[0], i + m[0].length);
        const body = s.slice(i + m[0].length, close < 0 ? s.length : close);
        if (close < 0) problem(line, `A ${m[0]} block starts here and is never closed.`);
        line += (body.match(/\n/g) || []).length;
        push('str', body);
        i = close < 0 ? s.length : close + m[0].length;
        continue;
      }
    }
    if (c === '[' && (s[i + 1] === ']' || /\d/.test(s[i + 1]))) { push('op', '['); i++; continue; } // array types: int[], int[3]
    if (c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      let j = i + 1, v = '';
      while (j < s.length) {
        if (s[j] === close && s[j + 1] === close && c !== '[') { v += close; j += 2; continue; }
        if (s[j] === close) break;
        v += s[j++];
      }
      if (j >= s.length) problem(line, `A quoted name starts here with ${c} and is never closed.`);
      push('qid', v);
      tokens[tokens.length - 1].q = c;
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_À-￿@]/.test(c)) {
      let j = i + 1;
      while (j < s.length && /[\w$À-￿@#]/.test(s[j])) j++;
      push('id', s.slice(i, j));
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      const m = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(s.slice(i));
      push('num', m[0]);
      i += m[0].length;
      continue;
    }
    if (c === ';' && depth === 0) {
      i++;
      // pg_dump COPY … FROM stdin; rows follow until a line with \.
      const t = tokens;
      end();
      if (s[i] !== '\u0001' && /^copy$/i.test(t[0]?.v) && t.some((x, k) => /^stdin$/i.test(x.v) && /^from$/i.test(t[k - 1]?.v))) {
        const stop = s.indexOf('\n\\.', i);
        const chunk = s.slice(i, stop < 0 ? s.length : stop + 3);
        line += (chunk.match(/\n/g) || []).length;
        i = stop < 0 ? s.length : stop + 3;
      }
      continue;
    }
    if (c === '(') { depth++; open.push(line); }
    else if (c === ')') { if (!depth) problem(line, 'A closing bracket has no opening bracket.'); else open.pop(); depth = Math.max(0, depth - 1); }
    const two = s.slice(i, i + 2);
    const op = ['::', '<=', '>=', '<>', '!=', '||', '->', '=>'].includes(two) ? two : c;
    push('op', op);
    i += op.length;
  }
  end();
  if (open.length) problem(open[0], 'A bracket opens here and is never closed. The statements after it may not be read.');
  return out;
}

const norm = v => String(v).toLowerCase();
const FAMILY = [
  [/^(tiny|small|medium|big)?int(eger)?\d?$|^int[248]$|^(big|small)?serial\d?$|^number$|^long$|^bit$/, 'number'], [/^(numeric|decimal|real|float\d?|double|money|smallmoney|dec)$/, 'number'],
  [/^(bool|boolean)$/, 'bool'], [/^(date|time|timestamp|timestamptz|datetime\d?|smalldatetime|interval|year|datetimeoffset)$/, 'date'],
  [/^uuid$|^uniqueidentifier$/, 'uuid'], [/^jsonb?$/, 'json'], [/^(bytea|blob|tinyblob|mediumblob|longblob|binary|varbinary|image)$/, 'binary'],
  [/^(n?var)?char(acter)?$|^n?text$|^(tiny|medium|long)text$|^citext$|^clob$|^string$|^varchar2$|^nvarchar2$|^inet$|^cidr$|^xml$|^enum$|^set$/, 'text'],
];
const familyOf = base => (FAMILY.find(([re]) => re.test(base)) || [null, 'other'])[1];

function createParser(dialectHint = null) {
  const tables = new Map(); // key → table
  const enums = new Map();
  const warnings = [];
  const problems = [];
  const seenDialect = { postgresql: 0, mysql: 0, mssql: 0, sqlite: 0 };
  const keyOf = (schema, name) => `${schema ? `${norm(schema)}.` : ''}${norm(name)}`;
  // A table by name, with or without its schema.
  function find(schema, name) {
    if (tables.has(keyOf(schema, name))) return tables.get(keyOf(schema, name));
    if (!schema) { for (const t of tables.values()) if (norm(t.name) === norm(name)) return t; }
    else if (['public', 'dbo', 'main'].includes(norm(schema)) && tables.has(keyOf(null, name))) return tables.get(keyOf(null, name));
    return null;
  }

  function parseStatement(stmt, file) {
    const tk = stmt.tokens;
    let p = 0;
    const peek = (o = 0) => tk[p + o];
    const word = (o = 0) => (peek(o) && peek(o).t === 'id' ? norm(peek(o).v) : null);
    const isWord = (...ws) => ws.includes(word());
    const eatWord = (...ws) => { if (isWord(...ws)) { p++; return true; } return false; };
    const isOp = v => peek()?.t === 'op' && peek().v === v;
    const eatOp = v => { if (isOp(v)) { p++; return true; } return false; };
    const ident = () => { const x = peek(); if (x && (x.t === 'id' || x.t === 'qid' || x.t === 'str')) { p++; return x.v; } return null; };
    const qualified = () => {
      const parts = [ident()];
      while (isOp('.')) { p++; parts.push(ident()); }
      const name = parts.pop();
      return { schema: parts.length ? parts[parts.length - 1] : null, name };
    };
    const balanced = () => { // returns raw text of a parenthesized group, p after ')'
      if (!eatOp('(')) return '';
      let depth = 1, text = '';
      while (p < tk.length && depth) {
        const x = tk[p++];
        if (x.t === 'op' && x.v === '(') depth++;
        if (x.t === 'op' && x.v === ')') { depth--; if (!depth) break; }
        text += (x.t === 'str' ? `'${x.v}'` : x.t === 'qid' ? `"${x.v}"` : x.v) + (x.t === 'op' && x.v !== '.' ? '' : ' ');
      }
      return text.trim().replace(/ \./g, '.').replace(/\. /g, '.');
    };
    const columnList = () => { // ( a, b DESC, … )
      const cols = [];
      if (!eatOp('(')) return cols;
      let depth = 1, cur = [];
      while (p < tk.length && depth) {
        const x = tk[p++];
        if (x.t === 'op' && x.v === '(') depth++;
        else if (x.t === 'op' && x.v === ')') { depth--; if (!depth) break; }
        if (depth === 1 && x.t === 'op' && x.v === ',') { cols.push(cur); cur = []; continue; }
        cur.push(x);
      }
      if (cur.length) cols.push(cur);
      return cols.map(c => (c[0] && (c[0].t === 'id' || c[0].t === 'qid') ? c[0].v : c.map(x => x.v).join(''))).filter(Boolean);
    };
    const rest = () => tk.slice(p).map(x => (x.t === 'str' ? `'${x.v}'` : x.v)).join(' ');
    const line = stmt.line;

    // References clause (after REFERENCES).
    function references() {
      const target = qualified();
      const cols = isOp('(') ? columnList() : [];
      const out = { schema: target.schema, table: target.name, columns: cols, onDelete: null, onUpdate: null };
      for (;;) {
        if (isWord('on') && ['delete', 'update'].includes(word(1))) {
          const which = word(1);
          p += 2;
          let action = [];
          while (isWord('cascade', 'restrict', 'set', 'null', 'default', 'no', 'action')) action.push(tk[p++].v.toUpperCase());
          out[which === 'delete' ? 'onDelete' : 'onUpdate'] = action.join(' ');
        } else if (isWord('match', 'deferrable', 'initially', 'not') && !(word() === 'not' && word(1) === 'null')) { p++; if (isWord('full', 'partial', 'simple', 'deferred', 'immediate', 'deferrable')) p++; }
        else break;
      }
      return out;
    }

    // A column type: name [words] [(args)] [words] [[]] → { type, base, array }
    function typeSpec() {
      const typeParts = [];
      let base = '', array = false;
      if (peek()?.t === 'id' || peek()?.t === 'qid') {
        const first = qualified();
        typeParts.push(first.schema ? `${first.schema}.${first.name}` : first.name);
        base = norm(first.name);
        while (isWord(...KEYWORD_TYPES)) typeParts.push(tk[p++].v);
        if (isOp('(')) typeParts[typeParts.length - 1] += `(${balanced().replace(/\s+/g, '')})`;
        while (isWord(...KEYWORD_TYPES)) typeParts.push(tk[p++].v);
        while (isOp('[')) { p++; eatOp(']'); typeParts[typeParts.length - 1] += '[]'; array = true; }
      }
      const type = typeParts.join(' ');
      if (base === 'character' && /varying/i.test(type)) base = 'varchar';
      if (/^(big|small)?serial\d?$/.test(base)) seenDialect.postgresql++;
      if (/^n?varchar$/.test(base) && /\(max\)/i.test(type)) seenDialect.mssql++;
      return { type, base, array };
    }

    // One column definition: name type [(args)] [constraints…]
    function column() {
      const col = { name: ident(), type: '', base: '', null: true, pk: false, unique: false, default: null, comment: null, generated: null, references: null, check: null, line: peek(-1)?.line || line, auto: false };
      const spec = typeSpec();
      Object.assign(col, spec);
      if (/^(big|small)?serial\d?$/.test(col.base)) col.auto = true;
      while (p < tk.length && !isOp(',')) {
        if (eatWord('constraint')) { ident(); continue; }
        if (isWord('not') && word(1) === 'null') { p += 2; col.null = false; continue; }
        if (eatWord('null')) { col.null = true; continue; }
        if (isWord('primary') && word(1) === 'key') { p += 2; col.pk = true; col.null = false; eatWord('asc', 'desc'); if (eatWord('autoincrement')) { col.auto = true; seenDialect.sqlite++; } continue; }
        if (eatWord('unique')) { eatWord('key'); col.unique = true; continue; }
        if (eatWord('default')) {
          if (isOp('(')) col.default = `(${balanced()})`;
          else {
            const parts = [];
            while (p < tk.length && !isOp(',') && !isWord('not', 'null', 'primary', 'unique', 'references', 'check', 'constraint', 'comment', 'collate', 'generated', 'on', 'auto_increment')) {
              const x = tk[p++];
              parts.push(x.t === 'str' ? `'${x.v}'` : x.v);
              if (x.t === 'op' && x.v === '(') { p--; parts.pop(); parts.push(`(${balanced()})`); }
            }
            col.default = parts.join('').replace(/::/g, '::');
          }
          continue;
        }
        if (eatWord('references')) { col.references = references(); continue; }
        if (eatWord('check')) { col.check = balanced(); continue; }
        if (eatWord('auto_increment')) { col.auto = true; seenDialect.mysql++; continue; }
        if (eatWord('autoincrement')) { col.auto = true; seenDialect.sqlite++; continue; }
        if (eatWord('identity')) { col.auto = true; if (isOp('(')) balanced(); seenDialect.mssql++; continue; }
        if (eatWord('generated')) {
          if (!eatWord('always') && eatWord('by')) eatWord('default');
          if (isWord('on') && word(1) === 'null') p += 2;
          if (isWord('as') && word(1) === 'identity') { p += 2; col.auto = true; if (isOp('(')) balanced(); continue; }
          const parts = [];
          while (p < tk.length && !isOp(',') && !isOp('(')) parts.push(tk[p++].v);
          if (isOp('(')) { col.generated = balanced(); eatWord('stored', 'virtual'); }
          continue;
        }
        if (eatWord('as') && isOp('(')) { col.generated = balanced(); eatWord('stored', 'virtual', 'persisted'); continue; }
        if (eatWord('comment')) { if (peek()?.t === 'str') col.comment = tk[p++].v; seenDialect.mysql++; continue; }
        if (eatWord('collate')) { ident(); continue; }
        if (isWord('character') && word(1) === 'set') { p += 2; ident(); continue; }
        if (isWord('on') && word(1) === 'update') { p += 2; ident(); if (isOp('(')) balanced(); continue; }
        if (isOp('(')) { balanced(); continue; }
        p++;
      }
      return col;
    }

    function inlineIndex() {
      let o = 1;
      if (peek(o) && ['key', 'index'].includes(word(o))) o++;
      const opens = x => peek(x)?.t === 'op' && peek(x).v === '(';
      if (!opens(o)) o++;
      if (word(o) === 'using') o += 2;
      return !!opens(o) && !['num', 'str'].includes(peek(o + 1)?.t);
    }

    function tableConstraint(t) {
      let name = null;
      if (eatWord('constraint')) name = ident();
      if (isWord('primary') && word(1) === 'key') { p += 2; eatWord('clustered', 'nonclustered'); const cols = columnList(); t.pk = cols; t.constraints.push({ kind: 'PRIMARY KEY', name, columns: cols }); return true; }
      if (isWord('unique')) { p++; eatWord('key', 'index'); if (peek()?.t !== 'op') ident(); eatWord('clustered', 'nonclustered'); const cols = columnList(); t.constraints.push({ kind: 'UNIQUE', name, columns: cols }); return true; }
      if (isWord('foreign') && word(1) === 'key') {
        p += 2;
        if (peek()?.t !== 'op') ident();
        const cols = columnList();
        eatWord('references');
        const ref = references();
        t.constraints.push({ kind: 'FOREIGN KEY', name, columns: cols, references: ref });
        return true;
      }
      if (eatWord('check')) { t.constraints.push({ kind: 'CHECK', name, expr: balanced() }); return true; }
      if (isWord('key', 'index', 'fulltext', 'spatial') && inlineIndex()) { // MySQL inline indexes
        const kind = word();
        p++;
        eatWord('key', 'index');
        const iname = isOp('(') ? null : ident();
        const cols = columnList();
        t.indexes.push({ name: iname, columns: cols, unique: false, kind: kind === 'fulltext' ? 'FULLTEXT' : null });
        seenDialect.mysql++;
        return true;
      }
      if (eatWord('exclude')) { t.constraints.push({ kind: 'EXCLUDE', name, expr: rest() }); p = tk.length; return true; }
      if (name) { t.constraints.push({ kind: 'CONSTRAINT', name, expr: rest() }); return true; }
      return false;
    }

    function addColumn(t, col, { once = false } = {}) {
      const i = t.columns.findIndex(c => norm(c.name) === norm(col.name));
      if (once && i >= 0) problems.push({ level: 'error', file, line: col.line, table: t.key, text: `${t.name} has two columns named ${col.name}.` });
      if (i >= 0) t.columns[i] = col; else t.columns.push(col);
    }

    // ── CREATE ──
    if (eatWord('create')) {
      eatWord('or') && eatWord('replace');
      while (isWord('temp', 'temporary', 'unlogged', 'global', 'local', 'virtual', 'external', 'foreign')) p++;
      if (eatWord('table')) {
        const ifNotExists = isWord('if') && word(1) === 'not';
        if (ifNotExists) p += 3;
        const { schema, name } = qualified();
        if (!name) return;
        const t = { key: keyOf(schema, name), schema, name, kind: 'table', columns: [], pk: null, constraints: [], indexes: [], comment: null, file, line, view: null, partitionOf: null };
        if (eatWord('partition') && eatWord('of')) { const parent = qualified(); t.partitionOf = parent.name; }
        if (isWord('as')) { t.comment = 'Created from a query (CREATE TABLE … AS).'; }
        if (eatOp('(')) {
          for (;;) {
            if (isOp(')')) { p++; break; }
            if (p >= tk.length) break;
            if (!tableConstraint(t)) {
              if (isWord('like')) { p++; const src = qualified(); const from = find(src.schema, src.name); if (from) for (const c of from.columns) addColumn(t, { ...c }); while (p < tk.length && !isOp(',') && !isOp(')')) p++; }
              else { const col = column(); if (col.name) addColumn(t, col, { once: true }); }
            }
            if (!eatOp(',')) { if (isOp(')')) { p++; break; } while (p < tk.length && !isOp(',') && !isOp(')')) p++; eatOp(','); }
          }
        }
        // Trailing options: MySQL engine and comment.
        while (p < tk.length) { if (eatWord('comment')) { eatOp('='); if (peek()?.t === 'str') t.comment = tk[p++].v; } else { if (isWord('engine', 'auto_increment', 'charset')) seenDialect.mysql++; p++; } }
        if (tables.has(t.key)) {
          warnings.push(`${file}:${line}: table ${name} is created again; the later definition is used.`);
          const first = tables.get(t.key);
          if (!ifNotExists) problems.push({ level: 'error', file, line, table: t.key, text: `${name} is created again (first in ${first.file}, line ${first.line}).` });
        }
        tables.set(t.key, t);
        return;
      }
      if (eatWord('unique')) { p--; }
      if (isWord('unique') || isWord('index') || isWord('clustered') || isWord('nonclustered')) {
        const unique = eatWord('unique');
        eatWord('clustered', 'nonclustered');
        eatWord('index');
        eatWord('concurrently');
        if (isWord('if') && word(1) === 'not') p += 3;
        const iname = isWord('on') ? null : qualified().name;
        eatWord('on');
        eatWord('only');
        const target = qualified();
        if (eatWord('using')) ident();
        const cols = columnList();
        const t = find(target.schema, target.name);
        if (t) t.indexes.push({ name: iname, columns: cols, unique });
        return;
      }
      if (eatWord('type')) {
        const { schema, name } = qualified();
        if (eatWord('as') && eatWord('enum')) {
          const values = [];
          if (eatOp('(')) while (p < tk.length && !isOp(')')) { if (peek().t === 'str') values.push(tk[p].v); p++; }
          enums.set(norm(name), values);
          seenDialect.postgresql++;
          void schema;
        }
        return;
      }
      if (isWord('materialized') || isWord('view')) {
        const materialized = eatWord('materialized');
        eatWord('view');
        if (isWord('if') && word(1) === 'not') p += 3;
        const { schema, name } = qualified();
        const cols = isOp('(') ? columnList() : [];
        while (p < tk.length && !isWord('as')) p++;
        eatWord('as');
        const body = rest();
        // Without a column list, the view's columns are the names in its SELECT list.
        if (!cols.length && isWord('select')) {
          let k = p + 1, depth = 0, item = [];
          if (tk[k] && /^distinct$/i.test(tk[k].v)) k++;
          const take = () => {
            if (!item.length) return;
            const as = item.findIndex(x => x.t === 'id' && /^as$/i.test(x.v));
            const pick = as >= 0 ? item[as + 1] : [...item].reverse().find(x => x.t === 'id' || x.t === 'qid');
            if (pick && pick.v !== '*') cols.push(pick.v);
            item = [];
          };
          for (; k < tk.length; k++) {
            const x = tk[k];
            if (x.t === 'op' && x.v === '(') depth++;
            else if (x.t === 'op' && x.v === ')') depth--;
            if (depth === 0 && x.t === 'id' && /^from$/i.test(x.v)) break;
            if (depth === 0 && x.t === 'op' && x.v === ',') { take(); continue; }
            item.push(x);
          }
          take();
        }
        // Tables the view reads: names after FROM and JOIN.
        const used = new Set();
        for (let k = p; k < tk.length - 1; k++) {
          if (tk[k].t === 'id' && /^(from|join)$/i.test(tk[k].v) && (tk[k + 1].t === 'id' || tk[k + 1].t === 'qid') && !/^(select|lateral|unnest)$/i.test(tk[k + 1].v)) {
            let n = tk[k + 1].v, s2 = null;
            if (tk[k + 2]?.v === '.' && tk[k + 3]) { s2 = n; n = tk[k + 3].v; }
            used.add(JSON.stringify([s2, n]));
          }
        }
        tables.set(keyOf(schema, name), { key: keyOf(schema, name), schema, name, kind: materialized ? 'materialized view' : 'view', columns: cols.map(c => ({ name: c, type: '', base: '', null: true })), pk: null, constraints: [], indexes: [], comment: null, file, line, view: { body: body.slice(0, 4000), uses: [...used].map(x => JSON.parse(x)) } });
        return;
      }
      if (eatWord('schema')) return;
      return;
    }

    // ── ALTER TABLE ──
    if (eatWord('alter') && eatWord('table')) {
      eatWord('only');
      if (isWord('if') && word(1) === 'exists') p += 2;
      eatWord('only');
      const target = qualified();
      const t = find(target.schema, target.name);
      if (!t) {
        if (!isWord('owner')) problems.push({ level: 'warning', file, line, table: null, text: `ALTER TABLE changes ${target.name}, which has not been created at this point.` });
        return;
      }
      for (;;) {
        if (eatWord('add')) {
          if (isWord('constraint', 'primary', 'unique', 'foreign', 'check', 'key', 'index')) tableConstraint(t);
          else { eatWord('column'); if (isWord('if') && word(1) === 'not') p += 3; const col = column(); if (col.name) addColumn(t, col); }
        } else if (eatWord('drop')) {
          if (eatWord('constraint')) { if (isWord('if')) p += 2; const n = ident(); t.constraints = t.constraints.filter(c => norm(c.name || '') !== norm(n || '')); }
          else if (isWord('primary') && word(1) === 'key') { p += 2; t.pk = null; t.constraints = t.constraints.filter(c => c.kind !== 'PRIMARY KEY'); for (const c of t.columns) c.pk = false; }
          else { eatWord('column'); if (isWord('if') && word(1) === 'exists') p += 2; const n = ident(); t.columns = t.columns.filter(c => norm(c.name) !== norm(n || '')); }
        } else if (eatWord('rename')) {
          if (eatWord('to')) {
            const n = qualified().name, old = t.name;
            tables.delete(t.key); t.name = n; t.key = keyOf(t.schema, n); tables.set(t.key, t);
            // Foreign keys of other tables follow the table to its new name, as the database does.
            const same = r => r && norm(r.table) === norm(old) && (!r.schema || !t.schema || norm(r.schema) === norm(t.schema));
            for (const o of tables.values()) {
              for (const c of o.columns) if (same(c.references)) c.references.table = n;
              for (const k of o.constraints) if (same(k.references)) k.references.table = n;
            }
          }
          else if (eatWord('constraint')) { ident(); eatWord('to'); ident(); }
          else { eatWord('column'); const from = ident(); eatWord('to'); const to = ident(); const c = t.columns.find(x => norm(x.name) === norm(from || '')); if (c) c.name = to; }
        } else if (eatWord('alter') || eatWord('modify') || eatWord('change')) {
          const mysqlChange = tk[p - 1] && norm(tk[p - 1].v) === 'change';
          eatWord('column');
          if (mysqlChange || norm(tk[p - 1]?.v || '') === 'modify') {
            const old = mysqlChange ? ident() : null;
            const col = column();
            const i = t.columns.findIndex(c => norm(c.name) === norm(old || col.name));
            if (i >= 0) t.columns[i] = col; else addColumn(t, col);
          } else {
            const n = ident();
            const c = t.columns.find(x => norm(x.name) === norm(n || ''));
            if (isWord('set') && word(1) === 'not' && word(2) === 'null') { p += 3; if (c) c.null = false; }
            else if (isWord('drop') && word(1) === 'not' && word(2) === 'null') { p += 3; if (c) c.null = true; }
            else if (isWord('set') && word(1) === 'default') { p += 2; const parts = []; while (p < tk.length && !isOp(',')) parts.push(tk[p++].v); if (c) c.default = parts.join(' '); }
            else if (isWord('drop') && word(1) === 'default') { p += 2; if (c) c.default = null; }
            else if (isWord('type') || (isWord('set') && word(1) === 'data')) {
              p += isWord('type') ? 1 : 3;
              const spec = typeSpec();
              if (c) Object.assign(c, spec);
              while (p < tk.length && !isOp(',')) p++; // USING …
            }
          }
        } else if (isWord('owner', 'enable', 'disable', 'set', 'reset', 'cluster', 'inherit', 'replica', 'attach', 'detach', 'validate', 'force', 'no')) {
          if (isWord('owner')) seenDialect.postgresql++;
          while (p < tk.length && !isOp(',')) p++;
        } else break;
        if (!eatOp(',')) break;
      }
      return;
    }

    // ── DROP TABLE ──
    if (eatWord('drop') && (eatWord('table') || (eatWord('view')) || (eatWord('materialized') && eatWord('view')))) {
      if (isWord('if') && word(1) === 'exists') p += 2;
      do { const n = qualified(); const t = find(n.schema, n.name); if (t) tables.delete(t.key); } while (eatOp(','));
      return;
    }

    // ── COMMENT ON ──
    if (eatWord('comment') && eatWord('on')) {
      const what = word();
      p++;
      const parts = [ident()];
      while (eatOp('.')) parts.push(ident());
      eatWord('is');
      const text = peek()?.t === 'str' ? tk[p].v : null;
      if (what === 'table' || what === 'view') { const t = find(parts.length > 1 ? parts[0] : null, parts[parts.length - 1]); if (t) t.comment = text; }
      else if (what === 'column') {
        const col = parts.pop();
        const tname = parts.pop();
        const t = find(parts.pop() || null, tname);
        const c = t?.columns.find(x => norm(x.name) === norm(col || ''));
        if (c) c.comment = text;
      }
      seenDialect.postgresql++;
      return;
    }
    if (isWord('set') && /search_path/i.test(word(1) || '')) seenDialect.postgresql++;
  }

  // ── Result ──
  function result(files) {
    const list = [...tables.values()];
    const ranked = Object.entries(seenDialect).sort((a, b) => b[1] - a[1]);
    const dialect = dialectHint || (ranked[0][1] ? ranked[0][0] : 'generic');
    const schemas = new Set(list.map(t => t.schema ? norm(t.schema) : null));
    const multiSchema = schemas.size > 1 || (schemas.size === 1 && ![...schemas][0]?.match(/^(public|dbo|main)$/) && [...schemas][0] !== null);
    // Group by schema; with one schema, by the name prefix most tables share (app_model style), else by connected tables.
    const prefixOf = n => (/^([a-z][a-z0-9]*)_[a-z0-9_]+$/i.exec(n) || [])[1];
    const prefixes = new Map();
    for (const t of list) { const pre = prefixOf(t.name); if (pre) prefixes.set(norm(pre), (prefixes.get(norm(pre)) || 0) + 1); }
    const usePrefix = !multiSchema && list.length >= 6 && [...prefixes.values()].filter(c => c >= 2).reduce((a, b) => a + b, 0) >= list.length * 0.5;
    const entities = list.map(t => {
      const pkCols = new Set((t.pk || []).map(norm));
      for (const c of t.columns) if (c.pk) pkCols.add(norm(c.name));
      const uniques = new Set(t.constraints.filter(c => c.kind === 'UNIQUE' && c.columns.length === 1).map(c => norm(c.columns[0])));
      for (const ix of t.indexes) if (ix.unique && ix.columns.length === 1) uniques.add(norm(ix.columns[0]));
      const fkByCol = new Map();
      for (const c of t.constraints) if (c.kind === 'FOREIGN KEY' && c.columns.length === 1) fkByCol.set(norm(c.columns[0]), c.references);
      const group = multiSchema ? norm(t.schema || 'public') : usePrefix ? (prefixOf(t.name) && (prefixes.get(norm(prefixOf(t.name))) || 0) >= 2 ? norm(prefixOf(t.name)) : 'other') : 'tables';
      return {
        id: t.key, name: t.name, schema: t.schema, group, kind: t.kind, table: t.name, file: t.file, line: t.line, doc: t.comment, view: t.view, partitionOf: t.partitionOf,
        fields: t.columns.map(c => {
          const ref = c.references || fkByCol.get(norm(c.name)) || null;
          const values = enums.get(norm(c.base)) || (/^enum\(/i.test(c.type) ? (c.type.match(/'((?:[^']|'')*)'/g) || []).map(v => v.slice(1, -1)) : null);
          return { name: c.name, column: c.name, type: c.type, dbType: c.type, family: values ? 'text' : familyOf(c.base), pk: pkCols.has(norm(c.name)), null: c.null && !pkCols.has(norm(c.name)), unique: c.unique || uniques.has(norm(c.name)) || pkCols.has(norm(c.name)),
            default: c.default, comment: c.comment, generated: c.generated, check: c.check, auto: c.auto, array: !!c.array, choices: values ? values.map(v => [v, v]) : null,
            ref: ref ? { schema: ref.schema, table: ref.table, columns: ref.columns, onDelete: ref.onDelete, onUpdate: ref.onUpdate } : null, line: c.line };
        }),
        meta: { indexes: t.indexes, constraints: t.constraints.filter(c => c.kind !== 'FOREIGN KEY' || c.columns.length > 1), pk: [...pkCols] },
      };
    });
    const byKey = new Map(entities.map(e => [e.id, e]));
    const resolve = (schema, name) => { const t = find(schema, name); return t ? byKey.get(t.key) : null; };
    const relations = [];
    for (const e of entities) {
      for (const f of e.fields) {
        if (!f.ref) continue;
        const to = resolve(f.ref.schema, f.ref.table);
        if (!to) { warnings.push(`${e.name}.${f.name} references ${f.ref.table}, which is not in the SQL files.`); continue; }
        const toField = f.ref.columns[0] || to.fields.find(x => x.pk)?.name || 'id';
        f.target = to.id;
        f.rel = f.unique && !(e.meta.pk.length > 1) ? 'o2o' : 'fk';
        relations.push({ id: `${e.id}.${f.name}`, from: e.id, fromField: f.name, to: to.id, toField, kind: f.rel, onDelete: f.ref.onDelete, onUpdate: f.ref.onUpdate, nullable: f.null });
      }
      // Multi-column foreign keys.
      for (const c of e.meta.constraints.filter(x => x.kind === 'FOREIGN KEY')) {
        const to = resolve(c.references.schema, c.references.table);
        if (!to) continue;
        relations.push({ id: `${e.id}.(${c.columns.join(',')})`, from: e.id, fromField: c.columns[0], fromFields: c.columns, to: to.id, toField: c.references.columns[0] || null, toFields: c.references.columns, kind: 'fk', onDelete: c.references.onDelete, name: c.name });
        for (const col of c.columns) { const f = e.fields.find(x => norm(x.name) === norm(col)); if (f) { f.target = to.id; f.rel = 'fk'; } }
      }
      if (e.view) for (const [s2, n] of e.view.uses) { const to = resolve(s2, n); if (to && to.id !== e.id) relations.push({ id: `${e.id}.<view:${to.id}>`, from: e.id, fromField: null, to: to.id, toField: null, kind: 'view' }); }
      if (e.partitionOf) { const to = resolve(e.schema, e.partitionOf); if (to) relations.push({ id: `${e.id}.<partition>`, from: e.id, fromField: null, to: to.id, toField: null, kind: 'extends' }); }
    }
    // Join tables: two foreign keys and little else become many-to-many links.
    for (const e of entities) {
      const fks = relations.filter(r => r.from === e.id && (r.kind === 'fk' || r.kind === 'o2o') && r.fromField);
      const plain = e.fields.filter(f => !f.ref && !f.target && !(f.pk && f.auto) && !/^(id|created_at|updated_at|created|modified)$/i.test(f.name));
      if (e.kind === 'table' && fks.length === 2 && plain.length <= 1 && fks[0].to !== fks[1].to) e.join = [fks[0].to, fks[1].to];
    }
    const groups = [...new Set(entities.map(e => e.group))].map(id => ({ id, label: id }));
    return { source: 'sql', dialect, files, entities, relations, groups, warnings: warnings.slice(0, 200), problems: problems.slice(0, 500), enums: Object.fromEntries(enums) };
  }

  return { parseStatement, result, warnings, seenDialect };
}

// files: [{ path, text }] in the order they should be applied.
function sqlSchema(files, { dialect = null } = {}) {
  const parser = createParser(dialect);
  for (const f of files) {
    let list;
    try { list = statements(f.text); } catch (e) { parser.warnings.push(`${f.path}: ${e.message}`); continue; }
    for (const st of list) {
      for (const x of st.tokens) {
        if (x.t === 'op' && x.v === '::') parser.seenDialect.postgresql++;
        else if (x.t === 'qid' && x.q === '`') parser.seenDialect.mysql++;
        else if (x.t === 'qid' && x.q === '[') parser.seenDialect.mssql++;
      }
      const first = st.tokens[0];
      if (!first || first.t !== 'id' || !/^(create|alter|drop|comment|set)$/i.test(first.v)) continue; // data and other statements
      try { parser.parseStatement(st, f.path); } catch (e) { parser.warnings.push(`${f.path}:${st.line}: ${e.message}`); }
    }
  }
  return parser.result(files.map(f => f.path));
}

// Migration files in the order a tool would run them: V1__x.sql before V2__y.sql, 0002 after 0001, then by path.
function migrationOrder(paths) {
  const key = p => {
    const base = p.split('/').pop();
    const m = /^[Vv]?(\d+(?:[._]\d+)*)/.exec(base);
    return m ? m[1].split(/[._]/).map(Number) : null;
  };
  return [...paths].sort((a, b) => {
    const da = a.slice(0, a.lastIndexOf('/')), db = b.slice(0, b.lastIndexOf('/'));
    if (da !== db) return da < db ? -1 : 1;
    const ka = key(a), kb = key(b);
    if (ka && kb) { for (let i = 0; i < Math.max(ka.length, kb.length); i++) { const d = (ka[i] || 0) - (kb[i] || 0); if (d) return d; } }
    else if (ka || kb) return ka ? 1 : -1; // plain schema files before numbered migrations
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

module.exports = { sqlSchema, statements, migrationOrder, familyOf };
