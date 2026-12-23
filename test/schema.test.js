const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tokenize, parsePython, literal } = require('../src/schema/python');
const { djangoSchema, appOf } = require('../src/schema/django');
const { sqlSchema, statements, migrationOrder } = require('../src/schema/sql');
const { buildSchemas, candidates } = require('../src/schema');
const { atlasLayout, orbitLayout, relationPath } = require('../src/renderer/models/layout');

const FIX = path.join(__dirname, 'fixtures');
const read = rel => ({ path: rel, text: fs.readFileSync(path.join(FIX, rel), 'utf8') });

test('Python reader: strings, brackets over lines, decorators, guarded imports and nested classes', () => {
  const src = `import os
try:
    from django.db import models
except ImportError:  # old Django
    models = None

@register
class A(models.Model, metaclass=Meta):
    """Doc."""
    name = models.CharField(
        max_length=20,  # comment
        help_text=f"x{1}" "y",
    )
    rate: float = 1.5
    tags = ['a', 'b'] + ["c"]

    @property
    def label(self):
        return f"{self.name}"

    class Meta:
        ordering = ('-name',)
`;
  const { body, error } = parsePython(src);
  assert.equal(error, null);
  assert.deepEqual(body.filter(s => s.k === 'import').map(s => s.names.map(n => n.alias).join()), ['os', 'models']);
  const a = body.find(s => s.k === 'class');
  assert.equal(a.doc, 'Doc.');
  assert.deepEqual(a.decorators, ['register']);
  const name = a.body.find(s => s.k === 'assign' && s.targets[0] === 'name');
  assert.equal(name.value.text, 'models.CharField(max_length=20, help_text="x{1}y")');
  assert.equal(literal(name.value.kwargs.max_length), 20);
  assert.equal(a.body.find(s => s.targets?.[0] === 'rate').annotation, 'float');
  assert.deepEqual(literal(a.body.find(s => s.k === 'class' && s.name === 'Meta').body[0].value), ['-name']);
  assert.ok(a.body.some(s => s.k === 'def' && s.name === 'label' && s.decorators[0] === 'property'));
  assert.ok(tokenize('x = """a\nb"""\n').some(t => t.t === 'str' && t.v === 'a\nb'));
});

test('Django: models, inherited fields, implicit keys, relations, choices, Meta and Django’s own models', () => {
  const s = djangoSchema(['django/config/settings.py', 'django/accounts/models.py', 'django/shop/models.py'].map(read));
  const e = id => s.entities.find(x => x.id === id);
  assert.deepEqual(s.settings, { authUserModel: 'accounts.User', defaultAutoField: 'BigAutoField' });
  assert.equal(appOf('src/shop/models/order.py'), 'shop');
  assert.equal(e('accounts.TimeStamped').kind, 'abstract');
  assert.equal(e('accounts.TimeStamped').table, null);
  // Abstract parents copy their fields; Django adds a key.
  assert.deepEqual(e('shop.Product').fields.map(f => f.name).slice(0, 4), ['id', 'created', 'updated', 'sku']);
  assert.equal(e('shop.Product').fields[0].type, 'BigAutoField');
  assert.equal(e('shop.Product').table, 'shop_products', 'Meta.db_table wins');
  assert.equal(e('shop.Tag').table, 'shop_tag');
  // AbstractUser brings its fields and many-to-many links to Django's own models.
  const user = e('accounts.User');
  assert.ok(['username', 'email', 'is_staff', 'groups', 'phone', 'team'].every(n => user.fields.some(f => f.name === n)));
  assert.equal(e('auth.Group').kind, 'external');
  assert.equal(e('contenttypes.ContentType').table, 'django_content_type');
  // Relations: strings, names, self, settings.AUTH_USER_MODEL, through models, parent links.
  const rel = id => s.relations.find(r => r.id === id);
  assert.deepEqual([rel('shop.Order.customer').to, rel('shop.Order.customer').onDelete], ['accounts.User', 'CASCADE']);
  assert.equal(rel('shop.Category.parent').to, 'shop.Category');
  assert.equal(rel('accounts.Team.lead').kind, 'o2o');
  assert.equal(rel('shop.Order.items').through, 'shop.OrderItem');
  assert.equal(rel('shop.Product.tags').table, 'shop_products_tags');
  assert.equal(rel('shop.DigitalOrder.order_ptr').kind, 'inherit');
  assert.ok(s.relations.some(r => r.kind === 'extends' && r.from === 'shop.Product' && r.to === 'accounts.TimeStamped'));
  assert.ok(!s.relations.some(r => r.from === 'shop.PaidOrder' && r.kind === 'fk'), 'proxies do not repeat their parent’s relations');
  // Columns and choices.
  const f = (id, name) => e(id).fields.find(x => x.name === name);
  assert.deepEqual([f('shop.Order', 'customer').column, f('shop.Order', 'customer').dbType], ['customer_id', 'bigint']);
  assert.equal(f('shop.Product', 'price').dbType, 'numeric(10,2)');
  assert.deepEqual(f('shop.Product', 'kind').choices, [['physical', 'Physical'], ['digital', 'Digital']]);
  assert.deepEqual(f('shop.Order', 'status').choices.map(c => c[0]), ['draft', 'paid', 'shipped']);
  assert.deepEqual(e('shop.Product').meta.constraints[0], { kind: 'UniqueConstraint', name: 'sku_kind_unique', fields: ['sku', 'kind'], text: 'models.UniqueConstraint(fields=["sku", "kind"], name="sku_kind_unique")' });
  assert.deepEqual(user.props, ['display']);
  assert.deepEqual(user.reverse.map(r => r.name), ['leads', 'orders']);
});

test('SQL: statements, quoting, dollar quotes and COPY data are read safely', () => {
  const st = statements("CREATE TABLE \"a;b\" (x text DEFAULT 'it''s;');\nCOPY t (x) FROM stdin;\n1;2\n\\.\nCREATE FUNCTION f() RETURNS int AS $$ SELECT 1; $$ LANGUAGE sql;\nSELECT 1");
  assert.deepEqual(st.map(s => s.tokens[0].v + ':' + s.line), ['CREATE:1', 'COPY:2', 'CREATE:5', 'SELECT:6']);
  assert.deepEqual(migrationOrder(['db/m/V10__b.sql', 'db/m/V2__a.sql', 'db/m/0001_x.sql', 'db/schema.sql']), ['db/schema.sql', 'db/m/0001_x.sql', 'db/m/V2__a.sql', 'db/m/V10__b.sql'], 'the base schema first, then migrations by number');
});

test('SQL: tables, keys, enums, comments and views; migrations applied in order', () => {
  const files = migrationOrder(['sql/db/migrations/V10__rename.sql', 'sql/db/schema.sql', 'sql/db/migrations/V2__order_items.sql']).map(read);
  const s = sqlSchema(files);
  const e = name => s.entities.find(x => x.name === name);
  assert.equal(s.dialect, 'postgresql');
  assert.deepEqual(s.enums, { order_status: ['draft', 'paid', 'shipped'] });
  assert.equal(e('accounts_user').doc, 'People who can sign in');
  assert.equal(e('accounts_user').fields.find(f => f.name === 'email').comment, 'Login and invoices');
  assert.deepEqual(e('accounts_team').meta.pk, ['id'], 'primary key added by ALTER TABLE');
  const lead = s.relations.find(r => r.id === 'public.accounts_team.lead_id');
  assert.deepEqual([lead.kind, lead.onDelete], ['o2o', 'RESTRICT'], 'a unique foreign key is one-to-one');
  const order = e('shop_order');
  assert.deepEqual(order.fields.map(f => f.name), ['id', 'customer_id', 'status', 'notes', 'total', 'tags', 'created', 'updated', 'paid_at'], 'rename and add from V10 applied');
  assert.equal(order.fields.find(f => f.name === 'total').null, false, 'SET NOT NULL applied');
  assert.deepEqual(order.fields.find(f => f.name === 'status').choices.map(c => c[0]), ['draft', 'paid', 'shipped']);
  assert.equal(order.fields.find(f => f.name === 'tags').array, true);
  assert.ok(!e('shop_products').fields.some(f => f.name === 'legacy_code'), 'DROP COLUMN applied');
  assert.deepEqual(e('shop_products_tags').join, ['public.shop_products', 'public.shop_tag']);
  assert.deepEqual(e('paid_orders').fields.map(f => f.name), ['id', 'email']);
  assert.ok(s.relations.some(r => r.kind === 'view' && r.from === 'public.paid_orders' && r.to === 'public.accounts_user'));
  assert.deepEqual(s.groups.map(g => g.id), ['accounts', 'shop', 'other']);
  const my = sqlSchema([read('sql/mysql.sql')]);
  assert.equal(my.dialect, 'mysql');
  assert.deepEqual(my.entities.find(x => x.name === 'customers').fields.find(f => f.name === 'tier').choices.map(c => c[0]), ['free', 'pro', 'team']);
  assert.equal(my.entities.find(x => x.name === 'customers').doc, 'Paying customers');
  assert.deepEqual(my.relations.map(r => [r.from, r.to, r.onDelete, r.onUpdate]), [['invoices', 'customers', 'CASCADE', 'CASCADE']]);
  const lite = sqlSchema([{ path: 'x.sql', text: 'CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, parent INTEGER REFERENCES notes(id));' }]);
  assert.equal(lite.dialect, 'sqlite');
  assert.deepEqual(lite.relations.map(r => [r.from, r.to]), [['notes', 'notes']]);
});

test('Django and SQL compared: matched tables, missing and extra columns, models without tables', () => {
  const files = ['django/config/settings.py', 'django/accounts/models.py', 'django/shop/models.py', 'sql/db/schema.sql', 'sql/db/migrations/V2__order_items.sql', 'sql/db/migrations/V10__rename.sql'];
  assert.deepEqual(Object.fromEntries(Object.entries(candidates(new Set(files))).map(([k, v]) => [k, v.length])), { django: 2, settings: 1, sql: 3, python: 1 });
  const r = buildSchemas({ dir: FIX, files: new Set(files) });
  assert.deepEqual(r.compare.summary, { matched: 7, drift: 2, onlyDjango: 1, onlySql: 0 });
  assert.deepEqual(r.compare.onlyDjango, ['shop.DigitalOrder']);
  const order = r.compare.pairs.find(p => p.django === 'shop.Order');
  assert.deepEqual(order.fields.filter(f => f.status !== 'ok').map(f => `${f.status}:${f.field || f.column}`), ['missing:note', 'extra:notes', 'extra:tags', 'extra:paid_at']);
  assert.ok(r.compare.pairs.some(p => p.m2m === 'tags' && p.sql === 'public.shop_products_tags'), 'Django’s automatic join table is matched');
});

test('model layouts: groups do not overlap, orbits ring the centre, paths follow relations', () => {
  const s = djangoSchema(['django/config/settings.py', 'django/accounts/models.py', 'django/shop/models.py'].map(read));
  const L = atlasLayout(s.entities, s.relations, { detail: 'all' });
  const rects = [...L.nodes.values()];
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j];
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, 'cards never overlap');
  }
  const regions = [...L.regions.values()];
  for (let i = 0; i < regions.length; i++) for (let j = i + 1; j < regions.length; j++) {
    const a = regions[i], b = regions[j];
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, 'app regions never overlap');
  }
  const cat = L.nodes.get('shop.Category'), prod = L.nodes.get('shop.Product'), item = L.nodes.get('shop.OrderItem');
  assert.ok(cat.x < prod.x && prod.x < item.x, 'a referenced model sits left of the models that point at it');
  assert.ok(atlasLayout(s.entities, s.relations, { detail: 'names' }).nodes.get('shop.Product').h < prod.h);
  const O = orbitLayout('shop.Order', s.entities, s.relations);
  assert.deepEqual([...O.first].sort(), ['accounts.TimeStamped', 'accounts.User', 'shop.DigitalOrder', 'shop.OrderItem', 'shop.PaidOrder', 'shop.Product']);
  assert.ok(O.second.includes('shop.Category'));
  const c = O.nodes.get('shop.Order');
  assert.ok(Math.abs(c.x + c.w / 2) < 1 && Math.abs(c.y + c.h / 2) < 1, 'the orbit centre is the origin');
  const path3 = relationPath('shop.OrderItem', 'accounts.Team', s.relations);
  assert.deepEqual(path3.map(st => `${st.from}>${st.to}`), ['shop.OrderItem>shop.Order', 'shop.Order>accounts.User', 'accounts.User>accounts.Team']);
  assert.equal(relationPath('shop.Tag', 'contenttypes.ContentType', s.relations), null);
});
