const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parsePython } = require('../src/schema/python');
const { sqlalchemySchema, parseType, unwrapOptional } = require('../src/schema/sqlalchemy');
const { alembicMigrations, orderRevisions, isAlembicPath, isAlembicSource } = require('../src/schema/alembic');
const { sqlSchema } = require('../src/schema/sql');
const { buildSchemas } = require('../src/schema');

const ROOT = path.join(__dirname, 'fixtures', 'fastapi');
const listed = (() => {
  const out = new Set();
  (function walk(d) { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else out.add(path.relative(ROOT, p)); } })(ROOT);
  return out;
})();
const built = buildSchemas({ dir: ROOT, files: listed });
const model = id => built.django.entities.find(e => e.id === id);
const table = name => built.sql.entities.find(e => e.name === name);
const field = (e, name) => e.fields.find(f => f.name === name);

test('Python reader, bodies mode: function bodies with parameters, with and for headers; off by default', () => {
  const src = `X = (('a', 'b'),)
def helper(old, new, kind="T"):
    op.execute(f"ALTER {kind} {old} RENAME TO {new}")
def upgrade():
    with op.batch_alter_table("user") as batch_op:
        batch_op.add_column(sa.Column("age", sa.Integer()))
    for old, new in reversed(X):
        op.rename_table(old, new)
    for t in X: op.drop_table(t)
`;
  const { body, error } = parsePython(src, { bodies: true });
  assert.equal(error, null);
  const helper = body.find(s => s.name === 'helper');
  assert.deepEqual(helper.params.map(p => p.name), ['old', 'new', 'kind']);
  assert.equal(helper.params[2].default.value, 'T');
  const up = body.find(s => s.name === 'upgrade').body;
  assert.deepEqual(up.map(s => s.k), ['with', 'for', 'for']);
  assert.deepEqual([up[0].items[0].alias, up[0].body[0].value.line], ['batch_op', 6], 'calls keep their line');
  assert.deepEqual([up[1].targets, up[1].iter.text], [['old', 'new'], 'reversed(X)']);
  assert.equal(up[2].body[0].value.text, 'op.drop_table(t)', 'a body on the same line');
  const plain = parsePython(src).body;
  assert.ok(plain.every(s => !s.body), 'without the option, function bodies are skipped as before');
});

test('annotations: Mapped, Optional, unions and quoted forward references', () => {
  assert.deepEqual(parseType('Mapped[uuid.UUID | None]'), { k: 'sub', id: 'Mapped', args: [{ k: 'union', items: [{ k: 'name', id: 'uuid.UUID' }, { k: 'name', id: 'None' }] }] });
  assert.deepEqual(unwrapOptional(parseType('Optional["Team"]')), { type: { k: 'name', id: 'Team' }, optional: true });
  assert.deepEqual(unwrapOptional(parseType('Union[int, None]')).optional, true);
  assert.deepEqual(parseType('list["Hero"]'), { k: 'sub', id: 'list', args: [{ k: 'name', id: 'Hero' }] });
});

test('SQLAlchemy 2.0 models: mixins, Annotated aliases, enums, unique constraints, many-to-many tables', () => {
  assert.deepEqual(built.django.orms.sort(), ['sqlalchemy', 'sqlmodel']);
  const user = model('users.User');
  assert.deepEqual([user.kind, user.table, user.doc, user.extends], ['model', 'users', 'People who sign in.', ['app.Timestamped']]);
  assert.deepEqual([model('app.Timestamped').kind, model('app.Timestamped').mixin], ['abstract', true]);
  const id = field(user, 'id');
  assert.deepEqual([id.type, id.dbType, id.pk, id.auto, id.null], ['Integer', 'integer', true, true, false], 'id: Mapped[intpk] from the Annotated alias');
  assert.deepEqual([field(user, 'email').dbType, field(user, 'email').null, field(user, 'email').unique], ['varchar(320)', false, true], 'single-column UniqueConstraint');
  assert.deepEqual([field(user, 'nickname').dbType, field(user, 'nickname').null], ['varchar(100)', true], 'Optional[str100]');
  assert.deepEqual(field(user, 'status').choices.map(c => c[0]), ['active', 'blocked'], 'a Python enum becomes choices');
  assert.deepEqual([field(user, 'created_at').inherited, field(user, 'created_at').dbType, field(user, 'updated_at').null], ['Timestamped', 'timestamp with time zone', true]);
  assert.ok(!built.django.entities.some(e => e.name === 'user_roles'), 'an association table is a many-to-many line, not a card');
  const m2m = built.django.relations.filter(r => r.kind === 'm2m');
  assert.deepEqual(m2m.map(r => [r.from, r.to, r.table]), [['users.Role', 'users.User', 'user_roles']], 'one line for both sides');
  assert.deepEqual([field(user, 'roles').rel, field(user, 'roles').target, field(user, 'roles').column], ['m2m', 'users.Role', null]);
  assert.deepEqual(user.reverse, [{ from: 'legacy.Address', field: 'user_id', kind: 'fk', name: 'addresses' }], 'relationship() names the reverse side');
  assert.deepEqual(user.relationships.map(r => [r.name, r.target, r.secondary]), [['roles', 'users.Role', 'user_roles'], ['addresses', 'legacy.Address', null]]);
});

test('classic Column models, joined and single-table inheritance, explicit column names', () => {
  const address = model('legacy.Address');
  assert.deepEqual([field(address, 'line1').column, field(address, 'line1').dbType, field(address, 'line1').null], ['street', 'varchar(200)', true]);
  assert.deepEqual([field(address, 'user_id').target, field(address, 'user_id').rel, field(address, 'user_id').null], ['users.User', 'fk', false]);
  const eng = model('legacy.Engineer');
  assert.deepEqual([eng.kind, eng.table, eng.parents], ['model', 'engineers', ['legacy.Employee']]);
  assert.ok(built.django.relations.some(r => r.from === 'legacy.Engineer' && r.to === 'legacy.Employee' && r.kind === 'inherit'), 'joined inheritance: the key points at the parent');
  const manager = model('legacy.Manager');
  assert.deepEqual([manager.kind, manager.table], ['proxy', 'employees'], 'single-table inheritance shares the parent table');
  assert.equal(field(model('legacy.Employee'), 'reports').inherited, 'Manager', "the subclass's columns live in the parent's table");
});

test('SQLModel: table=True classes, fields from non-table bases, Field(foreign_key, max_length), Optional', () => {
  assert.ok(!built.django.entities.some(e => e.name === 'TeamCreate'), 'a data model without table=True is not a table');
  const team = model('teams.Team');
  assert.deepEqual([team.table, team.orm, field(team, 'name').dbType, field(team, 'name').index, field(team, 'name').null], ['teams', 'sqlmodel', 'varchar(80)', true, false]);
  assert.deepEqual([field(team, 'headquarters').null, field(team, 'id').pk, field(team, 'id').null], [true, true, false]);
  const hero = model('teams.Hero');
  assert.equal(hero.table, 'hero', 'the default table name is the class name in lower case');
  assert.deepEqual([field(hero, 'team_id').target, field(hero, 'team_id').null, field(hero, 'team_id').onDelete], ['teams.Team', true, 'CASCADE']);
  assert.deepEqual(team.reverse, [{ from: 'teams.Hero', field: 'team_id', kind: 'fk', name: 'heroes' }]);
});

test('Alembic: revisions in down_revision order, batch blocks, loops, helpers, f-strings, raw SQL; lines kept', () => {
  assert.equal(built.sql.dialect, 'postgresql', 'from alembic.ini');
  assert.deepEqual(built.sql.alembic, { migrations: 3, heads: ['c00d03'] });
  assert.deepEqual(built.sql.entities.map(e => e.name).sort(), ['addresses', 'audit_events', 'employees', 'engineers', 'hero', 'roles', 'teams', 'user_roles', 'users']);
  const users = table('users');
  assert.deepEqual([users.file, users.line], ['alembic/versions/f00d_initial.py', 15], 'the table links to its create_table line');
  assert.deepEqual([field(users, 'email').type, field(users, 'email').null], ['varchar(320)', false], 'alter_column changed type and nullability');
  assert.deepEqual([field(users, 'nickname').type, field(users, 'nickname').line], ['varchar(100)', 21], 'added in a batch_alter_table block');
  assert.deepEqual(field(users, 'status').choices.map(c => c[0]), ['active', 'blocked'], 'sa.Enum became a type with values');
  assert.ok(users.meta.indexes.some(ix => ix.name === 'ix_users_nickname'), 'batch create_index');
  assert.equal(table('engineers').doc, 'renamed', 'renamed in a loop over a constant; the helper ran an f-string');
  assert.ok(built.sql.relations.some(r => r.from === 'public.engineers' || r.from === 'engineers'), 'the renamed table keeps its key to employees');
  assert.ok(built.sql.relations.some(r => r.fromField === 'team_id' && r.onDelete === 'CASCADE'), 'create_foreign_key');
  const events = table('audit_events');
  assert.deepEqual([field(events, 'id').auto, field(events, 'payload').type, field(events, 'payload').comment], [true, 'jsonb', 'What happened']);
  assert.ok(events.meta.indexes.some(ix => ix.name === 'ix_events_user'), 'op.execute(sa.text(...)) runs its SQL');
  assert.ok(table('user_roles').join, 'two foreign keys and nothing else: a join table');
  assert.ok(built.sql.warnings.some(w => /9z_events\.py: 1 operation needs values/.test(w)), 'what needs the running code is counted');
});

test('DB models compared with the Alembic tables: in sync, missing and extra columns, tables without a model', () => {
  const c = built.compare;
  assert.deepEqual(c.summary, { matched: 7, drift: 1, onlyDjango: 0, onlySql: 1 });
  const bad = c.pairs.find(p => !p.ok && !p.m2m);
  assert.equal(bad.django, 'legacy.Address');
  assert.deepEqual(bad.fields.filter(f => f.status !== 'ok').map(f => `${f.status}:${f.field || f.column}`), ['missing:primary', 'extra:legacy_note']);
  assert.ok(c.pairs.some(p => p.m2m === 'users'), 'the association table pairs with the many-to-many relation');
  assert.deepEqual(c.onlySql.map(id => built.sql.entities.find(e => e.id === id).name), ['audit_events']);
});

test('revision order: branches and merges; versions folders hold the migrations', () => {
  const m = (revision, ...down) => ({ revision, down, path: `v/${revision}.py` });
  const order = orderRevisions([m('d', 'b', 'c'), m('c', 'a'), m('b', 'a'), m('a')]).map(x => x.revision);
  assert.deepEqual(order, ['a', 'b', 'c', 'd'], 'a merge comes after both branches');
  assert.ok(isAlembicPath('alembic/versions/0001_init.py') && isAlembicPath('migrations/versions/x.py'));
  assert.ok(!isAlembicPath('app/models.py') && !isAlembicPath('.venv/lib/alembic/versions/x.py'));
  assert.ok(isAlembicSource('revision: str = "x"\ndef upgrade():\n    pass\n') && !isAlembicSource('def upgrade(): pass'));
});

test('SQL: foreign keys follow a renamed table', () => {
  const s = sqlSchema([{ path: 'a.sql', text: 'CREATE TABLE a (id int PRIMARY KEY); CREATE TABLE b (id int PRIMARY KEY, a_id int REFERENCES a (id)); ALTER TABLE a RENAME TO a2;' }]);
  assert.deepEqual(s.relations.map(r => [r.from, r.to]), [['b', 'a2']]);
  assert.deepEqual(s.warnings, []);
});

test('models made at run time are reported, not guessed', () => {
  const s = sqlalchemySchema([{ path: 'app/models.py', text: 'from sqlalchemy.orm import DeclarativeBase\nclass Base(DeclarativeBase):\n    pass\ndef build(name):\n    return type(name.title(), (Base,), {"__tablename__": name})\n' }]);
  assert.equal(s.entities.length, 0);
  assert.match(s.warnings.join(), /app\/models\.py makes model classes when it runs/);
  const none = alembicMigrations([{ path: 'versions/x.py', text: 'revision = "x"\ndown_revision = None\n' }]);
  assert.equal(none.files.length, 0, 'a file without upgrade() is not a migration');
});
