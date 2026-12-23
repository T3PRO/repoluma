// Review checks for the chosen SQL files: what a database would reject, and what a reviewer would question.
const { statements, familyOf } = require('./sql');

const VERBS = new Set(['abort', 'alter', 'analyse', 'analyze', 'attach', 'backup', 'begin', 'bulk', 'call', 'checkpoint', 'close', 'cluster', 'comment', 'commit', 'copy', 'create', 'dbcc', 'deallocate', 'declare', 'delete', 'delimiter', 'describe', 'detach', 'disable', 'discard', 'do', 'drop', 'else', 'enable', 'end', 'exec', 'execute', 'explain', 'fetch', 'flush', 'for', 'go', 'grant', 'if', 'import', 'insert', 'kill', 'leave', 'listen', 'load', 'lock', 'loop', 'merge', 'move', 'notify', 'open', 'optimize', 'perform', 'pragma', 'prepare', 'print', 'raise', 'raiserror', 'reassign', 'refresh', 'reindex', 'release', 'rename', 'repair', 'repeat', 'replace', 'reset', 'restore', 'return', 'revoke', 'rollback', 'save', 'savepoint', 'security', 'select', 'set', 'show', 'signal', 'start', 'truncate', 'unlisten', 'unlock', 'update', 'use', 'vacuum', 'values', 'when', 'while', 'with']);
const SECOND = { create: ['table', 'index'], alter: ['table'], comment: ['on'] };

const word = x => (x?.t === 'id' ? x.v.toLowerCase() : null);
const starts = (tk, i) => SECOND[word(tk[i])]?.includes(word(tk[i + 1]));

// Checks on the text of one file: → [{ level, file, line, table, text }]
function textProblems({ path, text }) {
  const list = statements(text);
  const out = list.problems.map(p => ({ level: 'error', file: path, line: p.line, table: null, text: p.text }));
  const add = (level, line, message) => out.push({ level, file: path, line, table: null, text: message });
  for (const st of list) {
    const tk = st.tokens;
    const verb = word(tk[0]);
    if (verb && !VERBS.has(verb)) add('warning', st.line, `"${tk[0].v}" is not a known SQL statement. Nothing in it was read.`);
    for (let i = 1; i < tk.length; i++) {
      if (tk[i].t === 'op' && tk[i].v === ')' && tk[i - 1].t === 'op' && tk[i - 1].v === ',') add('error', tk[i - 1].line, 'A comma comes just before a closing bracket.');
    }
    if (!starts(tk, 0)) continue;
    for (let i = 2; i < tk.length; i++) {
      if (starts(tk, i)) { add('warning', tk[i].line, `A semicolon may be missing before ${tk[i].v.toUpperCase()} ${tk[i + 1].v.toUpperCase()}.`); break; }
    }
  }
  return out;
}

const INTEGER = [['tinyint', 'tinyint'], ['smallint', 'smallint'], ['int2', 'smallint'], ['smallserial', 'smallint'], ['mediumint', 'mediumint'], ['int', 'int'], ['integer', 'int'], ['int4', 'int'], ['serial', 'int'], ['bigint', 'bigint'], ['int8', 'bigint'], ['bigserial', 'bigint']];
const baseOf = type => String(type || '').toLowerCase().replace(/\(.*?\)/g, '').trim().split(/\s+/)[0];
const intOf = type => INTEGER.find(([name]) => name === baseOf(type))?.[1] || null;

// Checks on the schema read from the files: keys, and what the foreign keys point at.
function schemaProblems(schema) {
  const out = [];
  const byId = new Map(schema.entities.map(e => [e.id, e]));
  const add = (level, e, line, message) => out.push({ level, file: e.file, line: line || e.line, table: e.id, text: message });
  const field = (e, name) => e.fields.find(f => f.name.toLowerCase() === String(name).toLowerCase());
  const compare = (e, from, to, target) => {
    if (!from?.type || !to?.type) return;
    const a = intOf(from.type), b = intOf(to.type);
    const fa = familyOf(baseOf(from.type)), fb = familyOf(baseOf(to.type));
    const what = `${e.name}.${from.name} is ${from.type} but ${target.name}.${to.name} is ${to.type}.`;
    if (fa !== 'other' && fb !== 'other' && fa !== fb) add('error', e, from.line, what);
    else if (a && b && a !== b) add('warning', e, from.line, what);
  };
  for (const e of schema.entities) {
    if (e.kind !== 'table') continue;
    if (e.fields.length && !e.partitionOf && !e.meta.pk.length) add('warning', e, e.line, `${e.name} has no primary key.`);
    for (const f of e.fields) {
      if (!f.ref) continue;
      if (!f.target) { add('warning', e, f.line, `${e.name}.${f.name} points at ${f.ref.table}, which is not in these files.`); continue; }
      const target = byId.get(f.target);
      if (!target || target.kind !== 'table') continue;
      const to = f.ref.columns[0] ? field(target, f.ref.columns[0]) : target.fields.find(x => x.pk);
      if (!to) { add('error', e, f.line, f.ref.columns[0] ? `${e.name}.${f.name} points at ${target.name}.${f.ref.columns[0]}, which does not exist.` : `${e.name}.${f.name} points at ${target.name}, which has no primary key.`); continue; }
      if (!to.unique) add('error', e, f.line, `${e.name}.${f.name} points at ${target.name}.${to.name}, which is not a primary key or unique.`);
      compare(e, f, to, target);
    }
    for (const k of e.meta.constraints) {
      if (k.kind !== 'FOREIGN KEY') continue;
      const rel = schema.relations.find(r => r.from === e.id && r.name === k.name && r.fromFields?.join() === k.columns.join());
      if (!rel) { add('warning', e, e.line, `${e.name} (${k.columns.join(', ')}) points at ${k.references.table}, which is not in these files.`); continue; }
      const target = byId.get(rel.to);
      k.columns.forEach((name, i) => {
        const to = k.references.columns[i] ? field(target, k.references.columns[i]) : null;
        if (to) compare(e, field(e, name), to, target);
        else if (k.references.columns[i]) add('error', e, e.line, `${e.name}.${name} points at ${target.name}.${k.references.columns[i]}, which does not exist.`);
      });
    }
  }
  return out;
}

module.exports = { textProblems, schemaProblems };
