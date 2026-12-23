// Inspector pages and text exports for the data model view. Pure string building.
import { esc } from '../model.js';

const fmt = n => Number(n || 0).toLocaleString('en');
const FAMILY_CLASS = f => `fam-${f || 'other'}`;
// Files opened on their own have full paths: the text shows the name, the tooltip the path.
export const isFullPath = p => /^(\/|[A-Za-z]:[\\/])/.test(p || '');
export const fileLabel = p => (isFullPath(p) ? p.split(/[\\/]/).pop() : p);

export function toolbar(tag, buttons = '', wide = false) {
  return `<div class="reader-toolbar"><span class="tag">${tag}</span>${buttons}
    <button data-act="wide" aria-pressed="${wide}" title="Expand or restore the panel">${wide ? 'RESTORE' : 'EXPAND'}</button>
    <button class="close" data-act="close" title="Close (Esc)" aria-label="Close">×</button></div>`;
}

const chip = (text, cls = '', title = '') => `<span class="chip ${cls}"${title ? ` title="${esc(title)}"` : ''}>${text}</span>`;
const modelBtn = (schema, id, extra = '') => {
  const e = schema.entities.find(x => x.id === id);
  return `<button class="mv-link" data-mv="select" data-id="${esc(id)}">${esc(e?.name || id)}${extra}</button>`;
};

function fieldRow(schema, e, f, status) {
  const flags = [
    f.pk && chip('PK', 'k-pk', 'Primary key'),
    f.target && chip(`${f.rel === 'm2m' ? 'M2M' : f.rel === 'o2o' ? '1:1' : 'FK'} → ${esc(schema.entities.find(x => x.id === f.target)?.name || f.target)}`, 'k-fk', 'Points at another model'),
    f.unique && !f.pk && chip('UNIQUE', 'k-uq'),
    f.index && !f.unique && !f.pk && chip('INDEX', 'dim'),
    f.null ? chip('NULL', 'dim', 'May be empty') : '',
    f.blank && chip('BLANK', 'dim', 'May be left empty in forms'),
    f.auto && chip('AUTO', 'dim', 'Filled by the database'),
    f.inherited && chip(`FROM ${esc(f.inherited)}`, 'dim', 'Inherited field'),
    f.generated && chip('GENERATED', 'dim', f.generated),
  ].filter(Boolean).join('');
  const def = f.default !== undefined && f.default !== null && f.default !== '' ? `<div class="mv-def">default <code>${esc(String(f.default).slice(0, 80))}</code></div>` : '';
  const help = f.kw?.help_text || f.comment || f.kw?.verbose_name ? `<div class="mv-help">${esc(f.kw?.help_text || f.comment || f.kw?.verbose_name)}</div>` : '';
  const choices = f.choices?.length ? `<details class="mv-choices"><summary>${f.choices.length} CHOICES</summary><ul>${f.choices.map(([v, l]) => `<li><code>${esc(v)}</code>${l !== undefined && l !== v ? ` ${esc(l)}` : ''}</li>`).join('')}</ul></details>` : '';
  const extra = [f.onDelete && `on delete ${f.onDelete}`, f.kw?.related_name && `reverse: ${f.kw.related_name}`, f.through && `through ${schema.entities.find(x => x.id === f.through)?.name || f.through}`, f.kw?.max_length && !f.dbType?.includes(String(f.kw.max_length)) && `max_length ${f.kw.max_length}`].filter(Boolean).join(' · ');
  const st = status && status.status !== 'ok' ? `<div class="mv-drift st-${status.status}">${status.status === 'missing' ? 'NOT IN THE DATABASE' : status.status === 'extra' ? 'ONLY IN THE DATABASE' : 'DIFFERS'}${status.note ? ` · ${esc(status.note)}` : ''}</div>` : '';
  return `<li class="mv-field${f.pk ? ' is-pk' : ''}${status && status.status !== 'ok' ? ` drift-${status.status}` : ''}" data-field="${esc(f.name)}">
    <div class="mv-fhead"><b>${esc(f.name)}</b><span class="mv-type ${FAMILY_CLASS(f.family)}">${esc(f.type || '')}</span></div>
    ${f.column && f.column !== f.name || (f.dbType && f.dbType !== f.type) ? `<div class="mv-col">${f.column ? `column <code>${esc(f.column)}</code>` : ''}${f.dbType && f.dbType !== f.type ? ` · <code>${esc(f.dbType)}</code>` : ''}</div>` : ''}
    <div class="chips">${flags}</div>${extra ? `<div class="mv-extra">${esc(extra)}</div>` : ''}${def}${help}${choices}${st}
  </li>`;
}

// One model or table, with everything known about it.
export function entityPage(schema, e, { wide = false, counterpart = null, pair = null, sources = {} } = {}) {
  const out = schema.relations.filter(r => r.from === e.id && r.kind !== 'extends' && r.kind !== 'proxy');
  const inn = schema.relations.filter(r => r.to === e.id && r.kind !== 'extends' && r.kind !== 'proxy');
  const status = new Map((pair?.fields || []).map(f => [schema.source === 'sql' ? f.column : f.field, f]));
  const kind = e.join ? 'JOIN TABLE' : e.mixin ? 'MIXIN' : { model: schema.source === 'sql' ? 'TABLE' : 'MODEL', abstract: 'ABSTRACT MODEL', proxy: 'PROXY MODEL', external: 'BUILT-IN MODEL', table: 'TABLE', view: 'VIEW', 'materialized view': 'MATERIALIZED VIEW' }[e.kind] || 'MODEL';
  const meta = e.meta || {};
  const metaRows = [
    ['TABLE', e.table], ['ORDERING', Array.isArray(meta.ordering) ? meta.ordering.join(', ') : meta.ordering], ['VERBOSE NAME', meta.verbose_name], ['PLURAL', meta.verbose_name_plural],
    ['UNIQUE TOGETHER', Array.isArray(meta.unique_together) ? meta.unique_together.map(x => (Array.isArray(x) ? `(${x.join(', ')})` : x)).join(' ') : meta.unique_together],
    ['MANAGED', meta.managed === false ? 'no (the database is managed elsewhere)' : null],
  ].filter(([, v]) => v);
  const indexes = (meta.indexes || []).map(ix => `<li><code>${esc(ix.name || '(unnamed)')}</code> ${esc((ix.columns || ix.fields || []).join(', '))}${ix.unique ? ' · unique' : ''}</li>`);
  const constraints = (meta.constraints || []).map(c => `<li><b>${esc(c.kind || '')}</b> ${c.name ? `<code>${esc(c.name)}</code>` : ''} ${esc((c.columns || c.fields || []).join(', ') || c.expr || '')}</li>`);
  const src = e.file ? `<button data-mv="source" data-file="${esc(e.file)}" data-line="${e.line || 1}" title="Open the source file at this ${schema.source === 'sql' ? 'statement' : 'class'}">SOURCE</button>` : '';
  return `${toolbar(kind, `<button data-mv="explain" data-id="${esc(e.id)}" title="A short brief from the AI tool chosen in Settings: what this ${schema.source === 'sql' ? 'table' : 'model'} stores, how it connects, what to watch. Sends its fields and relations to that tool.">EXPLAIN</button><button data-mv="orbit" data-id="${esc(e.id)}" title="This model in the middle, its relations around it (double-click a card)">ORBIT</button>${src}<button data-mv="copy" data-what="${schema.source === 'sql' ? 'django' : 'sql'}" data-id="${esc(e.id)}" title="${schema.source === 'sql' ? 'Copy a Django model for this table' : 'Copy approximate SQL for this model'}">COPY ${schema.source === 'sql' ? 'AS DJANGO' : 'AS SQL'}</button>`, wide)}
    <nav class="crumbs"><span>${esc(schema.source === 'sql' ? (e.schema || 'tables') : e.app)}</span><i>›</i><span>${esc(e.name)}</span></nav>
    <h2>${esc(e.name)}</h2>
    <div class="chips">${chip(esc(kind), 'k-kind')}${e.table ? chip(`<code>${esc(e.table)}</code>`, 'dim', 'Database table') : ''}${e.file ? chip(`${esc(fileLabel(e.file))}:${e.line}`, 'dim', e.file) : ''}</div>
    ${e.doc ? `<p class="summary">${esc(e.doc)}</p>` : ''}
    ${counterpart ? `<div class="mv-match${pair?.ok === false ? ' bad' : ''}"><span>${schema.source === 'sql' ? 'DB MODEL' : 'SQL TABLE'}</span><button class="mv-link" data-mv="counterpart" data-id="${esc(counterpart.id)}">${esc(counterpart.name)}</button><small>${pair?.ok === false ? `${pair.fields.filter(f => f.status !== 'ok').length} differences` : 'in sync'}</small></div>` : sources.otherSide ? `<div class="mv-match bad"><span>${schema.source === 'sql' ? 'NO DB MODEL' : 'NO SQL TABLE'}</span><small>${schema.source === 'sql' ? 'No model uses this table.' : `No table "${esc(e.table || '')}" in the SQL files.`}</small></div>` : ''}
    <div class="stat-grid"><div><small>FIELDS</small><b>${fmt(e.fields.length)}</b></div><div><small>POINTS AT</small><b>${fmt(out.length)}</b></div><div><small>POINTED AT BY</small><b>${fmt(inn.length)}</b></div><div><small>INDEXES</small><b>${fmt((meta.indexes || []).length + e.fields.filter(f => f.index || f.unique).length)}</b></div></div>
    <h3>FIELDS · ${e.fields.length}</h3>
    <ul class="mv-fields">${e.fields.map(f => fieldRow(schema, e, f, status.get(f.name))).join('')}</ul>
    ${pair?.fields?.some(f => f.status === 'extra') && schema.source !== 'sql' ? `<h3>ONLY IN THE DATABASE</h3><ul class="mv-fields">${pair.fields.filter(f => f.status === 'extra').map(f => `<li class="mv-field drift-extra"><div class="mv-fhead"><b>${esc(f.column)}</b></div><div class="mv-drift st-extra">${esc(f.note || '')}</div></li>`).join('')}</ul>` : ''}
    ${out.length ? `<h3>POINTS AT</h3><ul class="mv-rels">${out.map(r => `<li>${r.fromField ? `<code>${esc(r.fromField)}</code> → ` : ''}${modelBtn(schema, r.to)}<small>${esc(relWord(r))}${r.onDelete ? ` · on delete ${esc(r.onDelete)}` : ''}${r.table ? ` · join table ${esc(r.table)}` : ''}</small></li>`).join('')}</ul>` : ''}
    ${inn.length ? `<h3>POINTED AT BY</h3><ul class="mv-rels">${inn.map(r => { const rev = (e.reverse || []).find(x => x.from === r.from && x.field === r.fromField); return `<li>${modelBtn(schema, r.from)}${r.fromField ? `.<code>${esc(r.fromField)}</code>` : ''}<small>${esc(relWord(r))}${rev ? ` · reverse <code>${esc(rev.name)}</code>` : ''}</small></li>`; }).join('')}</ul>` : ''}
    ${e.parents?.length || e.extends?.length ? `<h3>INHERITS</h3><ul class="mv-rels">${[...(e.parents || []), ...(e.extends || [])].map(id => `<li>${modelBtn(schema, id)}<small>${(e.extends || []).includes(id) ? 'abstract parent: its fields are copied here' : 'parent model: its fields live in its own table'}</small></li>`).join('')}</ul>` : ''}
    ${metaRows.length ? `<h3>META</h3><dl class="mv-meta">${metaRows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
    ${indexes.length ? `<h3>INDEXES</h3><ul class="mv-list">${indexes.join('')}</ul>` : ''}
    ${constraints.length ? `<h3>CONSTRAINTS</h3><ul class="mv-list">${constraints.join('')}</ul>` : ''}
    ${e.view ? `<h3>VIEW QUERY</h3><pre class="mv-code">${esc(e.view.body)}</pre>` : ''}
    ${e.relationships?.length ? `<h3>RELATIONSHIPS</h3><ul class="mv-rels">${e.relationships.map(r => `<li><code>${esc(r.name)}</code> → ${r.target ? modelBtn(schema, r.target) : '?'}<small>${[r.secondary && `through ${esc(r.secondary)}`, r.backPopulates && `other side: ${esc(r.backPopulates)}`].filter(Boolean).join(' · ') || 'ORM relationship'}</small></li>`).join('')}</ul>` : ''}
    ${e.managers?.length || e.props?.length || e.methods?.length ? `<h3>BEHAVIOUR</h3><div class="chips">${(e.managers || []).map(m => chip(`manager ${esc(m)}`, 'dim')).join('')}${(e.props || []).map(m => chip(`@${esc(m)}`, 'dim')).join('')}${(e.methods || []).slice(0, 30).map(m => chip(`${esc(m)}()`, 'dim')).join('')}</div>` : ''}
    <h3>${schema.source === 'sql' ? 'AS A DJANGO MODEL' : 'AS SQL (APPROXIMATE)'}</h3><pre class="mv-code">${esc(schema.source === 'sql' ? djangoFor(schema, e) : ddlFor(schema, e))}</pre>`;
}

const relWord = r => ({ fk: 'many to one', o2o: 'one to one', m2m: 'many to many', inherit: 'parent link', view: 'view reads it' }[r.kind] || r.kind);

// The chain of relations between two models, with the Django lookup and the SQL joins it means.
export function pathPage(schema, a, b, path, { wide = false } = {}) {
  const name = id => schema.entities.find(x => x.id === id)?.name || id;
  if (!path) return `${toolbar('PATH', '', wide)}<h2>${esc(name(a))} ⇢ ${esc(name(b))}</h2><p class="summary muted">No chain of relations connects these two models.</p>`;
  const steps = path.map(st => `<li>${modelBtn(schema, st.from)}<span class="mv-step">${st.forward ? `.${esc(st.rel.fromField || '?')} →` : `← ${esc(name(st.rel.from))}.${esc(st.rel.fromField || '?')}`}</span>${modelBtn(schema, st.to)}<small>${esc(relWord(st.rel))}</small></li>`).join('');
  const entity = id => schema.entities.find(x => x.id === id);
  // Django: forward steps use the field name; backward steps use the reverse accessor or the lowercased model name.
  const lookup = path.map(st => {
    if (st.forward) return st.rel.fromField;
    const rev = (entity(st.from)?.reverse || []).find(x => x.from === st.rel.from && x.field === st.rel.fromField);
    return rev && rev.name.endsWith('_set') ? rev.name.slice(0, -4) : rev?.name || name(st.rel.from).toLowerCase();
  }).join('__');
  const t = id => entity(id)?.table || name(id);
  let sql = `SELECT …\nFROM ${t(a)}`;
  for (const st of path) {
    const r = st.rel;
    const fromE = entity(r.from), toE = entity(r.to);
    const col = fromE?.fields.find(f => f.name === r.fromField)?.column || r.fromField;
    const pk = toE?.fields.find(f => f.name === r.toField)?.column || r.toField || 'id';
    sql += st.forward ? `\nJOIN ${t(st.to)} ON ${t(st.to)}.${pk} = ${t(st.from)}.${col}` : `\nJOIN ${t(st.to)} ON ${t(st.to)}.${col} = ${t(st.from)}.${pk}`;
  }
  return `${toolbar('PATH', '', wide)}<h2>${esc(name(a))} ⇢ ${esc(name(b))}</h2>
    <p class="summary">${path.length} relation${path.length > 1 ? 's' : ''} apart. Shift-click another model to find a new path; Esc clears it.</p>
    <ol class="mv-path">${steps}</ol>
    ${schema.source !== 'sql' && !entity(a)?.orm ? `<h3>DJANGO LOOKUP</h3><pre class="mv-code">${esc(`${name(a)}.objects.filter(${lookup}__…=…)`)}</pre>` : ''}
    <h3>SQL JOINS</h3><pre class="mv-code">${esc(sql)}</pre>`;
}

// ── Text exports ──
const ident = s => String(s).replace(/[^A-Za-z0-9_]/g, '_');
const word = s => String(s || 'any').toLowerCase().replace(/character varying/g, 'varchar').replace(/timestamp with time zone/g, 'timestamptz').replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'any';

export function mermaid(schema) {
  const name = e => ident(schema.source === 'sql' ? e.table : `${e.app}_${e.name}`);
  const byId = new Map(schema.entities.map(e => [e.id, e]));
  const lines = ['erDiagram'];
  for (const e of schema.entities) {
    lines.push(`  ${name(e)} {`);
    for (const f of e.fields) if (f.column || schema.source === 'sql') lines.push(`    ${word(f.dbType || f.type)} ${ident(f.column || f.name)}${f.pk ? ' PK' : f.target ? ' FK' : f.unique ? ' UK' : ''}`);
    lines.push('  }');
  }
  for (const r of schema.relations) {
    const a = byId.get(r.from), b = byId.get(r.to);
    if (!a || !b) continue;
    const card = { fk: r.nullable ? '}o--o|' : '}o--||', o2o: r.nullable ? '|o--o|' : '|o--||', m2m: '}o--o{', inherit: '|o--||' }[r.kind];
    if (card) lines.push(`  ${name(a)} ${card} ${name(b)} : "${String(r.fromField || r.kind).replace(/"/g, '')}"`);
  }
  return `${lines.join('\n')}\n`;
}

export function dbml(schema) {
  const byId = new Map(schema.entities.map(e => [e.id, e]));
  const q = s => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ? s : `"${String(s).replace(/"/g, '')}"`);
  const out = [];
  for (const e of schema.entities) {
    if (!e.table) continue;
    out.push(`Table ${q(e.table)} {`);
    for (const f of e.fields) {
      if (!f.column && schema.source !== 'sql') continue;
      const opts = [f.pk && 'pk', f.auto && 'increment', !f.null && !f.pk && 'not null', f.unique && !f.pk && 'unique', f.default !== undefined && f.default !== null && `default: \`${String(f.default).replace(/`/g, '')}\``, (f.comment || f.kw?.help_text) && `note: '${String(f.comment || f.kw.help_text).replace(/'/g, '’')}'`].filter(Boolean);
      out.push(`  ${q(f.column || f.name)} ${q(String(f.dbType || f.type || 'any').replace(/\s+/g, '_'))}${opts.length ? ` [${opts.join(', ')}]` : ''}`);
    }
    if (e.doc) out.push(`  Note: '${String(e.doc).replace(/'/g, '’')}'`);
    out.push('}', '');
  }
  for (const r of schema.relations) {
    const a = byId.get(r.from), b = byId.get(r.to);
    if (!a?.table || !b?.table || !r.fromField || r.kind === 'm2m') continue;
    const col = a.fields.find(f => f.name === r.fromField)?.column || r.fromField;
    const pk = b.fields.find(f => f.name === r.toField)?.column || r.toField || 'id';
    out.push(`Ref: ${q(a.table)}.${q(col)} ${r.kind === 'o2o' ? '-' : '>'} ${q(b.table)}.${q(pk)}${r.onDelete ? ` [delete: ${String(r.onDelete).toLowerCase()}]` : ''}`);
  }
  return `${out.join('\n')}\n`;
}

export function ddlFor(schema, e) {
  if (!e.table) return `-- ${e.name} is ${e.kind === 'abstract' ? 'abstract: it has no table of its own' : 'not stored in its own table'}.`;
  const byId = new Map(schema.entities.map(x => [x.id, x]));
  const cols = e.fields.filter(f => f.column).map(f => {
    const parts = [`  "${f.column}" ${f.dbType || 'text'}`];
    if (f.pk) parts.push(/^(id)$/.test(f.name) && f.implicit ? 'GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'PRIMARY KEY');
    else if (!f.null) parts.push('NOT NULL');
    if (f.unique && !f.pk) parts.push('UNIQUE');
    if (f.target) {
      const t = byId.get(f.target);
      const pk = t?.fields.find(x => x.pk)?.column || 'id';
      if (t?.table) parts.push(`REFERENCES "${t.table}" ("${pk}")${f.onDelete ? ` ON DELETE ${String(f.onDelete).replace('SET_NULL', 'SET NULL').replace('DO_NOTHING', 'NO ACTION').replace('PROTECT', 'RESTRICT')}` : ''}`);
    }
    return parts.join(' ');
  });
  const m2m = schema.relations.filter(r => r.from === e.id && r.table).map(r => {
    const t = byId.get(r.to);
    return `\nCREATE TABLE "${r.table}" (\n  "id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,\n  "${e.name.toLowerCase()}_id" bigint NOT NULL REFERENCES "${e.table}" ("id"),\n  "${(t?.name || 'target').toLowerCase()}_id" bigint NOT NULL REFERENCES "${t?.table || 'target'}" ("id")\n);`;
  });
  return `CREATE TABLE "${e.table}" (\n${cols.join(',\n')}\n);${m2m.join('')}`;
}

const DJANGO_TYPE = [
  [/^(big)?serial|^bigint|^int8/, 'BigIntegerField'], [/^(small)?int|^int[24]?$|^integer|^mediumint|^tinyint/, 'IntegerField'], [/^(var)?char|^character|^nvarchar|^varchar2|^citext|^string/, 'CharField'],
  [/text|clob/, 'TextField'], [/^bool|^bit$/, 'BooleanField'], [/^timestamp|^datetime/, 'DateTimeField'], [/^date$/, 'DateField'], [/^time/, 'TimeField'], [/^(numeric|decimal|money|dec)/, 'DecimalField'],
  [/^(double|float|real)/, 'FloatField'], [/^uuid|^uniqueidentifier/, 'UUIDField'], [/^json/, 'JSONField'], [/^(bytea|blob|binary|varbinary|image)/, 'BinaryField'], [/^interval/, 'DurationField'], [/^inet|^cidr/, 'GenericIPAddressField'],
];
const className = s => String(s).replace(/(^|[_\s.-]+)(\w)/g, (m, a, c) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, '') || 'Table';

export function djangoFor(schema, e) {
  const byId = new Map(schema.entities.map(x => [x.id, x]));
  const lines = [`class ${className(e.name)}(models.Model):`];
  const pkCols = e.fields.filter(f => f.pk);
  for (const f of e.fields) {
    const base = String(f.type || '').toLowerCase();
    let type = (DJANGO_TYPE.find(([re]) => re.test(base)) || [null, 'TextField'])[1];
    const args = [];
    let name = f.name;
    if (f.target && byId.get(f.target)) {
      const t = byId.get(f.target);
      type = f.rel === 'o2o' ? 'OneToOneField' : 'ForeignKey';
      args.push(`'${className(t.name)}'`, `models.${String(f.ref?.onDelete || 'DO_NOTHING').toUpperCase().replace(/ /g, '_').replace('NO_ACTION', 'DO_NOTHING').replace('RESTRICT', 'PROTECT')}`);
      if (name.endsWith('_id')) { name = name.slice(0, -3); args.push(`db_column='${f.name}'`); }
    } else {
      const m = /\((\d+)(?:\s*,\s*(\d+))?\)/.exec(f.type || '');
      if (type === 'CharField') args.push(`max_length=${m ? m[1] : 255}`);
      if (type === 'DecimalField') args.push(`max_digits=${m ? m[1] : 12}`, `decimal_places=${m && m[2] ? m[2] : 2}`);
      if (f.pk && pkCols.length === 1) { type = f.auto || /serial/.test(base) ? (/big/.test(base) ? 'BigAutoField' : 'AutoField') : type; args.push('primary_key=True'); }
      if (f.choices?.length) args.push(`choices=[${f.choices.slice(0, 20).map(([v]) => `('${String(v).replace(/'/g, "\\'")}', '${String(v).replace(/'/g, "\\'")}')`).join(', ')}]`);
    }
    if (f.null && !f.pk) args.push('null=True', 'blank=True');
    if (f.unique && !f.pk && type !== 'OneToOneField') args.push('unique=True');
    if (f.comment) args.push(`help_text='${String(f.comment).replace(/'/g, "\\'").slice(0, 120)}'`);
    if (f.pk && pkCols.length === 1 && name === 'id' && /AutoField/.test(type)) continue; // Django adds it
    lines.push(`    ${/^\d/.test(name) ? `f_${name}` : name.replace(/\W/g, '_')} = models.${type}(${args.join(', ')})`);
  }
  lines.push('', '    class Meta:', `        db_table = '${e.table}'`, '        managed = False');
  if (pkCols.length > 1) lines.push(`        unique_together = (${pkCols.map(f => `'${f.name}'`).join(', ')},)`);
  return lines.join('\n');
}

export function ddlAll(schema) {
  return `-- Approximate SQL for the Django models of this repository, generated by RepoLuma.\n-- For the exact SQL of a migration, run: python manage.py sqlmigrate <app> <migration>\n\n${schema.entities.filter(e => e.kind === 'model').map(e => ddlFor(schema, e)).join('\n\n')}\n`;
}
export function djangoAll(schema) {
  return `# Django models for the SQL tables of this repository, generated by RepoLuma (like manage.py inspectdb).\n# Review names, on_delete rules and lengths before using them.\nfrom django.db import models\n\n\n${schema.entities.filter(e => e.kind === 'table').map(e => djangoFor(schema, e)).join('\n\n\n')}\n`;
}
