// Django models → a schema: every model with all of its fields (inherited ones too), relations, choices and Meta
// options, the database table and column each one becomes, and the Django models it points at outside the project.
const path = require('path');
const { parsePython, lastName, literal } = require('./python');

const RELATIONS = {
  ForeignKey: 'fk', OneToOneField: 'o2o', ManyToManyField: 'm2m', ParentalKey: 'fk', ParentalManyToManyField: 'm2m',
  TreeForeignKey: 'fk', TreeOneToOneField: 'o2o', TreeManyToManyField: 'm2m', TaggableManager: 'm2m', GenericRelation: 'generic', GenericForeignKey: 'generic',
};
const MODEL_BASES = new Set(['Model', 'AbstractUser', 'AbstractBaseUser', 'MPTTModel', 'PolymorphicModel', 'TimeStampedModel', 'TimeFramedModel', 'StatusModel',
  'SoftDeletableModel', 'UUIDModel', 'OrderedModel', 'TranslatableModel', 'ClusterableModel', 'Page', 'AbstractImage', 'AbstractDocument', 'GISModel']);
const CHOICES = new Set(['TextChoices', 'IntegerChoices', 'Choices']);
const NOT_FIELDS = /Manager$|QuerySet$|^as_manager$/;
const FAMILY = [
  [/^(Big|Small)?Auto/, 'number'], [/(Integer|Float|Decimal)Field$/, 'number'], [/^(Char|Text|Slug|Email|URL|GenericIPAddress|IPAddress|FilePath|CICharField|CIText)/, 'text'],
  [/^(Null)?Boolean/, 'bool'], [/^(Date|DateTime|Time|Duration)Field/, 'date'], [/^UUID/, 'uuid'], [/^(JSON|HStore|Array)/, 'json'], [/^(File|Image)Field/, 'file'], [/^Binary/, 'binary'],
];
const familyOf = type => (RELATIONS[type] ? 'relation' : (FAMILY.find(([re]) => re.test(type)) || [null, 'other'])[1]);
const DEFAULT_LENGTH = { EmailField: 254, URLField: 200, SlugField: 50, FileField: 100, ImageField: 100, FilePathField: 100 };

// The database column type Django would create (PostgreSQL flavour), for display and for comparing with SQL files.
function dbTypeOf(type, kw, pkType = 'bigint') {
  const len = kw.max_length ?? DEFAULT_LENGTH[type];
  switch (type) {
    case 'AutoField': return 'integer';
    case 'BigAutoField': return 'bigint';
    case 'SmallAutoField': return 'smallint';
    case 'IntegerField': case 'PositiveIntegerField': return 'integer';
    case 'BigIntegerField': case 'PositiveBigIntegerField': return 'bigint';
    case 'SmallIntegerField': case 'PositiveSmallIntegerField': return 'smallint';
    case 'FloatField': return 'double precision';
    case 'DecimalField': return `numeric(${kw.max_digits ?? '?'},${kw.decimal_places ?? '?'})`;
    case 'BooleanField': case 'NullBooleanField': return 'boolean';
    case 'TextField': return 'text';
    case 'DateField': return 'date';
    case 'DateTimeField': return 'timestamp with time zone';
    case 'TimeField': return 'time';
    case 'DurationField': return 'interval';
    case 'UUIDField': return 'uuid';
    case 'JSONField': return 'jsonb';
    case 'BinaryField': return 'bytea';
    case 'GenericIPAddressField': case 'IPAddressField': return 'inet';
    case 'ForeignKey': case 'OneToOneField': case 'ParentalKey': case 'TreeForeignKey': case 'TreeOneToOneField': return pkType;
    default: return len ? `varchar(${len})` : RELATIONS[type] ? null : type.endsWith('Field') ? 'varchar' : null;
  }
}

// Fields Django adds from its own abstract models.
const F = (name, type, extra = {}) => ({ name, type, ...extra });
const BUILTIN_FIELDS = {
  AbstractBaseUser: [F('password', 'CharField', { kw: { max_length: 128 } }), F('last_login', 'DateTimeField', { kw: { null: true, blank: true } })],
  PermissionsMixin: [F('is_superuser', 'BooleanField', { kw: { default: false } }), F('groups', 'ManyToManyField', { target: 'auth.Group', kw: { blank: true } }), F('user_permissions', 'ManyToManyField', { target: 'auth.Permission', kw: { blank: true } })],
  AbstractUser: [
    F('password', 'CharField', { kw: { max_length: 128 } }), F('last_login', 'DateTimeField', { kw: { null: true, blank: true } }), F('is_superuser', 'BooleanField', { kw: { default: false } }),
    F('username', 'CharField', { kw: { max_length: 150, unique: true } }), F('first_name', 'CharField', { kw: { max_length: 150, blank: true } }), F('last_name', 'CharField', { kw: { max_length: 150, blank: true } }),
    F('email', 'EmailField', { kw: { blank: true } }), F('is_staff', 'BooleanField', { kw: { default: false } }), F('is_active', 'BooleanField', { kw: { default: true } }),
    F('date_joined', 'DateTimeField', { kw: { default: 'timezone.now' } }),
    F('groups', 'ManyToManyField', { target: 'auth.Group', kw: { blank: true } }), F('user_permissions', 'ManyToManyField', { target: 'auth.Permission', kw: { blank: true } }),
  ],
};
// Django's own models that project models often point at.
const EXTERNAL = {
  'auth.User': { table: 'auth_user', fields: [F('id', 'AutoField', { pk: true }), ...BUILTIN_FIELDS.AbstractUser] },
  'auth.Group': { table: 'auth_group', fields: [F('id', 'AutoField', { pk: true }), F('name', 'CharField', { kw: { max_length: 150, unique: true } }), F('permissions', 'ManyToManyField', { target: 'auth.Permission', kw: { blank: true } })] },
  'auth.Permission': { table: 'auth_permission', fields: [F('id', 'AutoField', { pk: true }), F('name', 'CharField', { kw: { max_length: 255 } }), F('content_type', 'ForeignKey', { target: 'contenttypes.ContentType', kw: { on_delete: 'CASCADE' } }), F('codename', 'CharField', { kw: { max_length: 100 } })] },
  'contenttypes.ContentType': { table: 'django_content_type', fields: [F('id', 'AutoField', { pk: true }), F('app_label', 'CharField', { kw: { max_length: 100 } }), F('model', 'CharField', { kw: { max_length: 100 } })] },
  'sites.Site': { table: 'django_site', fields: [F('id', 'AutoField', { pk: true }), F('domain', 'CharField', { kw: { max_length: 100, unique: true } }), F('name', 'CharField', { kw: { max_length: 50 } })] },
};

const lower = s => String(s).toLowerCase();
// The app a models file belongs to: the folder of models.py, or the folder above a models/ package.
function appOf(file) {
  const parts = file.split('/');
  const dir = parts.slice(0, -1);
  if (dir[dir.length - 1] === 'models') dir.pop();
  return dir[dir.length - 1] || 'project';
}
const moduleOf = file => file.replace(/\.py$/, '').replace(/\/__init__$/, '').split('/').join('.');

// files: [{ path, text }] (models files and settings files). Returns the schema.
function djangoSchema(files) {
  const warnings = [];
  const settings = { authUserModel: null, defaultAutoField: null };
  const parsed = [];
  for (const f of files) {
    const { body, error } = parsePython(f.text);
    if (error) warnings.push(`${f.path}: ${error}`);
    const imports = new Map();
    const consts = new Map();
    for (const s of body) {
      if (s.k === 'import') for (const n of s.names) imports.set(n.alias, { module: n.module ? n.name : s.from, name: n.module ? null : n.name });
      if (s.k === 'assign' && s.targets.length === 1) consts.set(s.targets[0], s.value);
    }
    if (/settings/.test(f.path) || /apps\.py$/.test(f.path)) {
      const auth = consts.get('AUTH_USER_MODEL');
      if (auth?.k === 'str') settings.authUserModel = auth.value;
      const auto = consts.get('DEFAULT_AUTO_FIELD');
      if (auto?.k === 'str') settings.defaultAutoField = auto.value.split('.').pop();
      for (const s of body) if (s.k === 'class') for (const b of s.body) if (b.k === 'assign' && b.targets[0] === 'default_auto_field' && b.value?.k === 'str') settings.defaultAutoField ||= b.value.value.split('.').pop();
    }
    parsed.push({ ...f, body, imports, consts, app: appOf(f.path), module: moduleOf(f.path) });
  }

  // Every class at module level, with where it came from.
  const classes = [];
  for (const f of parsed) for (const s of f.body) if (s.k === 'class') classes.push({ ...s, file: f });
  const byName = new Map();
  for (const c of classes) (byName.get(c.name) || byName.set(c.name, []).get(c.name)).push(c);
  const baseNames = c => c.bases.map(b => lastName(b)).filter(Boolean);
  const isDjangoBase = (c, b) => {
    const n = lastName(b);
    if (n === 'Model') return /(^|\.)models\.Model$/.test(b.text) || c.file.imports.get('Model')?.module?.startsWith('django');
    return MODEL_BASES.has(n);
  };
  // A base class by name: the same file first, then what the file imports, then any class with that name.
  const resolveClass = (c, name) => {
    const list = byName.get(name) || [];
    if (!list.length) return null;
    const same = list.find(x => x.file === c.file);
    if (same) return same;
    const imp = c.file.imports.get(name);
    if (imp?.module) { const hit = list.find(x => imp.module.endsWith(x.file.module) || x.file.module.endsWith(imp.module.replace(/^\.+/, ''))); if (hit) return hit; }
    return list.find(x => x.file.app === c.file.app) || list[0];
  };
  // A base imported from a file that was not read (one model file opened on its own, or a package): the class is a model
  // when it declares model fields itself.
  const fromDjango = (c, name) => /^django\b/.test(c.file.imports.get(name)?.module || '');
  const unreadBase = c => c.bases.find(b => { const root = b.k === 'attr' ? b.value?.id : b.id; return root && c.file.imports.has(root) && !fromDjango(c, root) && !byName.has(lastName(b)); });
  const hasFields = c => c.body.some(s => {
    const fn = s.k === 'assign' && s.value?.k === 'call' ? s.value.func : null;
    return fn && /(Field|ForeignKey)$/.test(lastName(fn) || '') && fromDjango(c, fn.k === 'attr' ? fn.value?.id : fn.id);
  });
  const models = new Set();
  const unread = new Map(); // base name → the models that inherit it
  for (const c of classes) {
    const b = !/Mixin$/.test(c.name) && !c.bases.some(x => isDjangoBase(c, x)) && hasFields(c) ? unreadBase(c) : null;
    if (!b) continue;
    models.add(c);
    (unread.get(lastName(b)) || unread.set(lastName(b), []).get(lastName(b))).push(c.name);
  }
  for (const [base, names] of unread) warnings.push(`${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''} ${names.length > 1 ? 'inherit' : 'inherits'} ${base} from a file that was not read, so the fields of ${base} are not shown.`);
  for (let changed = true; changed;) {
    changed = false;
    for (const c of classes) {
      if (models.has(c)) continue;
      if (baseNames(c).some(n => CHOICES.has(n))) continue;
      if (c.bases.some(b => isDjangoBase(c, b)) || baseNames(c).some(n => { const p = resolveClass(c, n); return p && p !== c && models.has(p); })) { models.add(c); changed = true; }
    }
  }

  const metaOf = c => {
    const m = c.body.find(s => s.k === 'class' && s.name === 'Meta');
    const out = {};
    for (const s of m?.body || []) if (s.k === 'assign') out[s.targets[0]] = s.value;
    return out;
  };
  // Without the settings file, the only model based on Django's user classes is the user model.
  const users = classes.filter(c => baseNames(c).some(n => n === 'AbstractUser' || n === 'AbstractBaseUser') && literal(metaOf(c).abstract) !== true);
  const authModel = settings.authUserModel || (users.length === 1 ? `${users[0].file.app}.${users[0].name}` : 'auth.User');
  const pkDefault = settings.defaultAutoField || 'BigAutoField';

  // Choices: a TextChoices/IntegerChoices class, a module constant, or a literal list of pairs.
  function choicesOf(c, e) {
    if (!e) return null;
    if (e.k === 'attr' && e.attr === 'choices') {
      const name = lastName(e.value);
      const enumClass = c.body.find(s => s.k === 'class' && s.name === name) || resolveClass(c, name);
      if (enumClass) {
        return enumClass.body.filter(s => s.k === 'assign' && /^[A-Z_][A-Z0-9_]*$/.test(s.targets[0])).map(s => {
          const v = s.value;
          if (v?.k === 'tuple') return [literal(v.items[0]), literal(v.items[v.items.length - 1]) ?? s.targets[0]];
          const lit = literal(v);
          return [lit ?? s.targets[0], s.targets[0].replace(/_/g, ' ').toLowerCase().replace(/^./, ch => ch.toUpperCase())];
        });
      }
      return null;
    }
    if (e.k === 'name') return choicesOf(c, c.file.consts.get(e.id) || null);
    const lit = literal(e);
    if (Array.isArray(lit)) return lit.filter(x => Array.isArray(x) && x.length >= 2 && !Array.isArray(x[1])).map(x => [x[0], x[1]]);
    return null;
  }

  // "app.Model", "Model", "self", a class name or settings.AUTH_USER_MODEL → a model id.
  const appLabel = c => lower(literal(metaOf(c).app_label) || c.file.app);
  const idOf = c => `${appLabel(c)}.${c.name}`;
  function target(c, e) {
    if (!e) return null;
    if (e.k === 'str') {
      if (e.value === 'self') return idOf(c);
      if (e.value.includes('.')) { const [app, name] = e.value.split('.'); return `${lower(app)}.${name}`; }
      const local = [...models].find(m => m.name === e.value && m.file.app === c.file.app) || [...models].find(m => m.name === e.value);
      return local ? idOf(local) : `${appLabel(c)}.${e.value}`;
    }
    if (e.k === 'attr' && e.attr === 'AUTH_USER_MODEL') return `${lower(authModel.split('.')[0])}.${authModel.split('.')[1]}`;
    if (e.k === 'call' && lastName(e.func) === 'get_user_model') return `${lower(authModel.split('.')[0])}.${authModel.split('.')[1]}`;
    const name = lastName(e);
    if (!name) return null;
    const cls = resolveClass(c, name);
    if (cls && models.has(cls)) return idOf(cls);
    if (name === 'User') return 'auth.User';
    if (name === 'Group') return 'auth.Group';
    if (name === 'ContentType') return 'contenttypes.ContentType';
    return `${appLabel(c)}.${name}`;
  }

  const kwValue = e => {
    if (!e) return undefined;
    const lit = literal(e);
    if (lit !== undefined) return lit;
    return e.text;
  };

  function fieldFrom(c, s) {
    const v = s.value;
    if (v?.k !== 'call') return null;
    const type = lastName(v.func);
    if (!type || NOT_FIELDS.test(type) || !(type.endsWith('Field') || RELATIONS[type])) return null;
    const kw = {};
    for (const [k, e] of Object.entries(v.kwargs)) kw[k] = k === 'choices' ? undefined : kwValue(e);
    const rel = RELATIONS[type];
    const field = { name: s.targets[0], type, line: s.line, kw };
    if (rel && rel !== 'generic') {
      field.rel = rel;
      field.target = target(c, v.kwargs.to || v.args[0]);
      if (v.kwargs.on_delete) field.onDelete = lastName(v.kwargs.on_delete) || v.kwargs.on_delete.text;
      else if (v.args[1]) field.onDelete = lastName(v.args[1]);
      if (v.kwargs.through) field.through = target(c, v.kwargs.through);
    } else if (rel === 'generic') field.rel = 'generic';
    else if (v.args[0]?.k === 'str' && !kw.verbose_name) kw.verbose_name = v.args[0].value;
    const ch = choicesOf(c, v.kwargs.choices);
    if (ch?.length) field.choices = ch.slice(0, 60).map(([a, b]) => [a, b]);
    return field;
  }

  // Own fields and Meta per model class.
  const info = new Map();
  for (const c of models) {
    const meta = metaOf(c);
    const lit = k => (meta[k] ? literal(meta[k]) ?? meta[k].text : undefined);
    const fields = [];
    const props = [], methods = [], managers = [];
    for (const s of c.body) {
      if (s.k === 'assign') {
        const f = fieldFrom(c, s);
        if (f) fields.push(f);
        else if (s.value?.k === 'call' && /Manager$|as_manager$/.test(lastName(s.value.func) || '')) managers.push(s.targets[0]);
      } else if (s.k === 'def') (s.decorators.some(d => /property/.test(d)) ? props : methods).push(s.name);
    }
    info.set(c, {
      fields, props, methods: methods.filter(m => !m.startsWith('__') || m === '__str__'), managers,
      meta: {
        abstract: lit('abstract') === true, proxy: lit('proxy') === true, managed: lit('managed') !== false, app_label: lit('app_label'), db_table: lit('db_table'),
        ordering: lit('ordering'), unique_together: lit('unique_together'), index_together: lit('index_together'), verbose_name: lit('verbose_name'), verbose_name_plural: lit('verbose_name_plural'),
        indexes: (meta.indexes?.items || []).map(i => (i.k === 'call' ? { name: literal(i.kwargs.name) || null, fields: literal(i.kwargs.fields) || [], text: i.text } : { text: i.text })),
        constraints: (meta.constraints?.items || []).map(i => (i.k === 'call' ? { kind: lastName(i.func), name: literal(i.kwargs.name) || null, fields: literal(i.kwargs.fields) || [], text: i.text } : { text: i.text })),
      },
    });
  }

  // Entities, with inherited fields resolved (abstract parents copy their fields; concrete parents link by a pointer).
  const entities = new Map();
  const resolving = new Set();
  function entity(c) {
    const id0 = idOf(c);
    if (entities.has(id0)) return entities.get(id0);
    if (resolving.has(c)) return null;
    resolving.add(c);
    const own = info.get(c);
    const app = lower(own.meta.app_label || c.file.app);
    const id = `${app}.${c.name}`;
    const parents = [];
    const abstracts = [];
    const fields = [];
    const seen = new Set();
    for (const b of c.bases) {
      const n = lastName(b);
      if (BUILTIN_FIELDS[n]) { for (const f of BUILTIN_FIELDS[n]) if (!seen.has(f.name)) { seen.add(f.name); fields.push({ ...f, kw: { ...f.kw }, rel: RELATIONS[f.type], inherited: n }); } continue; }
      const p = resolveClass(c, n);
      if (!p || !models.has(p) || p === c) continue;
      const pe = entity(p);
      if (!pe) continue;
      if (pe.kind === 'abstract') {
        abstracts.push(pe.id);
        for (const f of pe.fields) if (!seen.has(f.name) && !f.pk) { seen.add(f.name); fields.push({ ...f, inherited: f.inherited || p.name }); }
      } else parents.push(pe);
    }
    for (const f of own.fields) { if (seen.has(f.name)) { const i = fields.findIndex(x => x.name === f.name); fields.splice(i, 1); } seen.add(f.name); fields.push(f); }
    const kind = own.meta.abstract ? 'abstract' : own.meta.proxy ? 'proxy' : 'model';
    if (kind === 'model') {
      if (parents.length) {
        const p = parents[0];
        fields.unshift({ name: `${lower(p.name)}_ptr`, type: 'OneToOneField', rel: 'o2o', target: p.id, onDelete: 'CASCADE', kw: { parent_link: true, primary_key: true }, pk: true, implicit: true, parentLink: true });
      } else if (!fields.some(f => f.kw.primary_key === true)) fields.unshift({ name: 'id', type: pkDefault, kw: { primary_key: true }, pk: true, implicit: true });
    }
    if (kind === 'proxy' && parents.length) for (const f of parents[0].fields) if (!seen.has(f.name)) fields.push({ ...f, inherited: parents[0].name });
    for (const f of fields) if (f.kw.primary_key === true) f.pk = true;
    const e = {
      id, name: c.name, app, group: app, kind, file: c.file.path, line: c.line, doc: c.doc || null,
      table: kind === 'abstract' ? null : kind === 'proxy' && parents.length ? parents[0].table : own.meta.db_table || `${app}_${lower(c.name)}`,
      fields, parents: parents.map(p => p.id), extends: abstracts, meta: own.meta, props: own.props, methods: own.methods, managers: own.managers,
    };
    entities.set(id, e);
    resolving.delete(c);
    return e;
  }
  for (const c of models) entity(c);

  // Django's own models that are pointed at (also through each other), so every relation has both ends.
  for (let added = true; added;) {
    added = false;
    for (const e of [...entities.values()]) for (const f of e.fields) {
      if (!f.target || entities.has(f.target)) continue;
      const known = EXTERNAL[f.target];
      const [app, name] = f.target.split('.');
      entities.set(f.target, { id: f.target, name, app, group: app, kind: 'external', file: null, line: null, doc: known ? `Django's built-in ${name} model.` : 'Not found in the files that were read.', table: known?.table || `${app}_${lower(name)}`,
        fields: known ? known.fields.map(x => ({ ...x, kw: { ...(x.kw || {}) }, pk: !!x.pk, rel: RELATIONS[x.type] })) : [{ name: 'id', type: 'AutoField', kw: {}, pk: true, implicit: true }], parents: [], meta: {}, props: [], methods: [], managers: [] });
      added = true;
    }
  }

  // Columns, types and relations.
  const relations = [];
  const pkOf = id => entities.get(id)?.fields.find(f => f.pk);
  for (const e of entities.values()) {
    for (const f of e.fields) {
      const pk = f.target ? pkOf(f.target) : null;
      const pkType = pk ? dbTypeOf(pk.type, pk.kw || {}) || 'bigint' : 'bigint';
      f.family = familyOf(f.type);
      f.null = f.kw.null === true;
      f.blank = f.kw.blank === true;
      f.unique = f.kw.unique === true || f.rel === 'o2o' || !!f.pk;
      f.index = f.kw.db_index === true || f.rel === 'fk' || f.rel === 'o2o';
      f.column = f.rel === 'm2m' || f.rel === 'generic' ? null : f.kw.db_column || (f.rel === 'fk' || f.rel === 'o2o' ? `${f.name}_id` : f.name);
      f.dbType = f.rel === 'm2m' || f.rel === 'generic' ? null : dbTypeOf(f.type, f.kw, pkType);
      if (f.default === undefined && f.kw.default !== undefined) f.default = f.kw.default;
      // Abstract models and proxies show their relations through the concrete models that use them.
      if (f.target && e.kind !== 'external' && e.kind !== 'abstract' && !(e.kind === 'proxy' && f.inherited)) {
        relations.push({ id: `${e.id}.${f.name}`, from: e.id, fromField: f.name, to: f.target, toField: f.kw.to_field || pk?.name || 'id', kind: f.parentLink ? 'inherit' : f.rel,
          onDelete: f.onDelete || null, relatedName: f.kw.related_name || null, through: f.through || null, nullable: f.null,
          table: f.rel === 'm2m' && !f.through ? f.kw.db_table || `${e.table}_${f.name}` : null });
      }
    }
    if (e.kind === 'proxy' && e.parents[0]) relations.push({ id: `${e.id}.<proxy>`, from: e.id, fromField: null, to: e.parents[0], toField: null, kind: 'proxy' });
    for (const a of e.extends || []) relations.push({ id: `${e.id}.<extends:${a}>`, from: e.id, fromField: null, to: a, toField: null, kind: 'extends' });
  }
  // Reverse accessors on the target side.
  for (const r of relations) {
    const t = entities.get(r.to);
    if (!t || r.kind === 'proxy' || r.kind === 'extends') continue;
    const from = entities.get(r.from);
    (t.reverse ||= []).push({ from: r.from, field: r.fromField, kind: r.kind, name: r.relatedName || (r.kind === 'o2o' || r.kind === 'inherit' ? lower(from.name) : `${lower(from.name)}_set`) });
  }
  const list = [...entities.values()];
  const groups = [...new Set(list.map(e => e.group))].map(id => ({ id, label: id, external: list.filter(e => e.group === id).every(e => e.kind === 'external') }));
  return { source: 'django', entities: list, relations, groups, warnings, settings: { authUserModel: authModel, defaultAutoField: pkDefault } };
}

const isModelsFile = rel => /(^|\/)models\.py$/.test(rel) || /(^|\/)models\/[^/]+\.py$/.test(rel);
const isSettingsFile = rel => /(^|\/)settings(\.py|\/[^/]+\.py)$/.test(rel) || /(^|\/)apps\.py$/.test(rel);
const skipPath = rel => /(^|\/)(migrations|node_modules|site-packages|\.venv|venv|env|\.tox|build|dist)\//.test(rel);

module.exports = { djangoSchema, dbTypeOf, familyOf, appOf, isModelsFile, isSettingsFile, skipPath, RELATIONS };
