// Files opened on their own: what a file is, the SQL reader for dumps, models without their project, and the outline of
// code and data files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { readSql } = require('../src/schema/read');
const { sqlSchema } = require('../src/schema/sql');
const { textProblems } = require('../src/schema/checks');
const { buildSchemas } = require('../src/schema');
const { kindOf } = require('../src/docs/kind');
const { linesAround } = require('../src/docs/lines');
const { parseSource } = require('../src/docs/source');
const { badgeOf } = require('../src/docs/formats');
const { pathsOf } = require('../src/renderer/dropzone');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repoluma-files-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (rel, data) => { const abs = path.join(dir, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, data); return abs; };
const fixture = rel => path.join(__dirname, 'fixtures', rel);

// ── The SQL reader ──

// What the reader must keep the same: tables, columns, their lines, and the syntax problems.
const shape = text => {
  const s = sqlSchema([{ path: 'x.sql', text }]);
  return JSON.stringify([s.entities.map(e => [e.id, e.line, e.fields.map(f => [f.name, f.line])]), textProblems({ path: 'x.sql', text }).filter(p => p.level === 'error')]);
};
const B = 'CREATE TABLE b (id int primary key);\n';
const DUMPS = {
  'rows of COPY': `CREATE TABLE a (id int primary key);\nCOPY public.a (id) FROM stdin;\n1\n2\n3\n\\.\n\n\nCREATE TABLE b (id int primary key,\n x text);\n`,
  'COPY without rows': `COPY a (id) FROM stdin;\n\\.\n\n${B}`,
  'COPY with options': `COPY a (id) FROM stdin WITH (FORMAT csv);\n1\n2;3\n\\.\n${B}`,
  'quotes and SQL inside a value': `INSERT INTO a VALUES (1, 'x; y''s\nCREATE TABLE no (id int);\n');\nINSERT INTO a VALUES (2);\n${B}`,
  'dollar quotes': `INSERT INTO a VALUES ($q$ ; CREATE TABLE no (id int); $q$);\n${B}`,
  'INSERT inside a function': `CREATE FUNCTION f() RETURNS void AS $$\nBEGIN\n  INSERT INTO a VALUES (1);\n  UPDATE a SET x = 'it''s';\nEND $$ LANGUAGE plpgsql;\n${B}`,
  comments: `-- INSERT INTO x VALUES ('oops\n/* INSERT INTO y VALUES (';\n*/\n${B}INSERT INTO b VALUES (1); -- tail ' quote\nCREATE TABLE c (id int primary key);`,
  'MySQL escapes': "CREATE TABLE `a` (`id` int primary key) ENGINE=InnoDB;\nINSERT INTO `a` VALUES (1,'it\\'s; ok\\\\');\n# note ' here\nCREATE TABLE `b` (`id` int primary key);",
  'PostgreSQL backslashes': `INSERT INTO a VALUES ('C:\\');\n${B}INSERT INTO a VALUES (E'it\\'s;');\nCREATE TABLE c (id int primary key);`,
  'SQL Server batches': 'CREATE TABLE [dbo].[a] ([id] int primary key)\nGO\nINSERT [dbo].[a] ([id]) VALUES (1)\nINSERT [dbo].[a] ([id]) VALUES (2)\nGO\nCREATE TABLE [dbo].[b] ([id] int primary key)\nGO\n',
  'psql commands': `\\restrict abc'def\n\n\\connect it's\n${B}COPY b FROM stdin;\n1\n\\.\n\\unrestrict abc'def\nCREATE TABLE c (id int primary key);`,
  'Windows line ends': 'CREATE TABLE a (id int primary key);\r\nCOPY a (id) FROM stdin;\r\n1\r\n\\.\r\nCREATE TABLE b (id int primary key);\r\nINSERT INTO a VALUES (1);\r\nCREATE TABLE c (id int primary key);',
};

test('a dump read without its rows gives the same tables, columns and line numbers', () => {
  for (const [name, text] of Object.entries(DUMPS)) {
    const abs = put('dump.sql', text);
    assert.equal(shape(readSql(abs, { whole: 0 }).text), shape(readSql(abs, { whole: Infinity }).text), name);
  }
  const r = readSql(put('rows.sql', DUMPS['rows of COPY']), { whole: 0 });
  assert.equal(r.skipped, 4);
  assert.ok(!/^2$/m.test(r.text), 'the rows are not kept');
});

test('a dump larger than one chunk: quotes, tags and COPY may be cut anywhere', () => {
  const chunk = 8 * 1024 * 1024;
  const tail = "\nINSERT INTO a VALUES (E'q\\'s', 'a''b');\nCOPY a (id) FROM stdin;\n1\n\\.\nCREATE FUNCTION f() RETURNS void AS $body$ INSERT INTO a VALUES (';') $body$ LANGUAGE sql;\nCREATE TABLE b (id int primary key);\n";
  for (const back of [170, 118, 92, 71, 60, 44, 33, 21, 9, 1]) {
    const abs = put('cut.sql', `-- ${'p'.repeat(chunk - back)}${tail}`);
    const s = sqlSchema([{ path: 'x.sql', text: readSql(abs, { whole: 0 }).text }]);
    assert.deepEqual(s.entities.map(e => [e.id, e.line]), [['b', 7]], `cut ${back} bytes before the end of the chunk`);
  }
});

test('SQLite databases and PostgreSQL custom-format dumps', () => {
  const { DatabaseSync } = require('node:sqlite');
  const abs = path.join(dir, 'app.db');
  const db = new DatabaseSync(abs);
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE posts (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id)); INSERT INTO users VALUES (1, 'x');");
  db.close();
  assert.deepEqual(kindOf(abs), { as: 'models', tables: 2, models: 0 });
  const d = buildSchemas({ extra: [abs] });
  assert.deepEqual(d.sql.relations.map(r => [r.from, r.to]), [['posts', 'users']]);
  const empty = path.join(dir, 'empty.db');
  const none = new DatabaseSync(empty); none.exec('CREATE TABLE t (id INTEGER); DROP TABLE t;'); none.close();
  assert.deepEqual(kindOf(empty), { as: null, reason: 'empty.db holds no tables.' });
  const broken = kindOf(put('broken.dump', 'PGDMP\u0001\u0002 not a dump'));
  assert.equal(broken.as, null);
  assert.match(broken.reason, /^broken\.dump is a PostgreSQL custom-format dump/);
});

// ── What a file is ──

test('files are sorted by what they hold, not only by their name', () => {
  assert.deepEqual(kindOf(fixture('sql/db/schema.sql')).as, 'models');
  assert.deepEqual(kindOf(put('q.sql', 'SELECT 1;\n')), { as: 'text' });
  assert.deepEqual(kindOf(fixture('django/shop/models.py')), { as: 'models', tables: 0, models: 7 });
  assert.deepEqual(kindOf(put('tool.py', 'print(1)\n')), { as: 'text' });
  assert.deepEqual(kindOf(put('a.yaml', 'a: 1\n')), { as: 'text' });
  assert.deepEqual(kindOf(put('Dockerfile', 'FROM x\n')), { as: 'text' });
  assert.deepEqual(kindOf(put('empty.sql', '')), { as: 'text' });
  assert.deepEqual(kindOf(put('a.md', '# A\n')), { as: 'document' });
  assert.equal(kindOf(put('wide.sql', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('CREATE TABLE a (id int);', 'utf16le')]))).tables, 1);
});

test('files that cannot be opened say why', () => {
  assert.match(kindOf(path.join(__dirname, '..', 'build', 'icon.png')).reason, /^icon\.png is a picture\./);
  assert.match(kindOf(put('dump.sql.gz', zlib.gzipSync('CREATE TABLE a (id int);'.repeat(9)))).reason, /is compressed\. Unpack it first\.$/);
  assert.match(kindOf(put('a.zip', Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0]))).reason, /is an archive/);
  assert.match(kindOf(put('a.bin', Buffer.from([1, 0, 2, 0, 3]))).reason, /is a binary file/);
  assert.match(kindOf(dir).reason, /is not a file\.$/);
});

test('badges: documents, languages, databases and files without a type', () => {
  const short = f => badgeOf(f).short;
  assert.deepEqual(['a.pdf', 'x/schema.sql', 'a.yml', '.env', 'Dockerfile', 'Makefile', 'a.py', 'a.dump', 'a.sqlite3', 'LICENSE'].map(short), ['PDF', 'SQL', 'YAML', 'ENV', 'DOCK', 'MAKE', 'PY', 'DB', 'DB', 'FILE']);
});

// ── Models without their project ──

test('opened SQL files are drawn together, and only the chosen ones', () => {
  const a = put('one/users.sql', 'CREATE TABLE users (id int PRIMARY KEY);\n');
  const b = put('two/orders.sql', 'CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users(id));\n');
  const both = buildSchemas({ extra: [a, b] });
  assert.deepEqual(both.sql.entities.map(e => e.id).sort(), ['orders', 'users']);
  assert.equal(both.problems.length, 0);
  assert.deepEqual(both.sqlFiles.map(f => [path.basename(f.path), f.tables, f.used, f.opened]).sort(), [['orders.sql', 1, true, true], ['users.sql', 1, true, true]]);
  const one = buildSchemas({ extra: [a, b], pick: [b] });
  assert.deepEqual(one.sqlFiles.map(f => f.used).sort(), [false, true]);
  assert.match(one.problems[0].text, /users/);
  assert.equal(one.problems[0].line, 1);
  const gone = buildSchemas({ extra: [a, path.join(dir, 'gone.sql')] });
  assert.equal(gone.sqlFiles.find(f => f.failed).tables, null);
  assert.equal(gone.sql.entities.length, 1);
});

test('an opened SQL file is compared with the models of the open repository', () => {
  const repo = fixture('django');
  const files = new Set(['shop/models.py']);
  const sql = put('shop.sql', 'CREATE TABLE unrelated (id int PRIMARY KEY);\n');
  assert.equal(buildSchemas({ dir: repo, files, extra: [sql] }).sql, null, 'an opened file is read only when it is chosen');
  const d = buildSchemas({ dir: repo, files, extra: [sql], pick: [sql] });
  assert.ok(d.django.entities.length >= 7);
  assert.deepEqual(d.compare.onlySql, ['unrelated']);
});

test('a Python model file alone: base classes from other files are named, and do not hide the models', () => {
  const django = put('app/models.py', 'from django.db import models\nfrom core.models import TimeStamped\n\nclass Car(TimeStamped):\n    name = models.CharField(max_length=20)\n\nclass Part(TimeStamped):\n    car = models.ForeignKey(Car, on_delete=models.CASCADE)\n');
  const d = buildSchemas({ extra: [django] });
  assert.deepEqual(d.django.entities.filter(e => e.kind === 'model').map(e => e.name).sort(), ['Car', 'Part']);
  assert.match([...d.warnings, ...d.django.warnings].join('\n'), /inherit TimeStamped from a file that was not read/);
  const alchemy = put('api/legacy.py', 'from sqlalchemy import Column, Integer, ForeignKey\nfrom .base import Base\n\nclass User(Base):\n    __tablename__ = "users"\n    id = Column(Integer, primary_key=True)\n\nclass Post(Base):\n    __tablename__ = "posts"\n    id = Column(Integer, primary_key=True)\n    user_id = Column(ForeignKey("users.id"))\n');
  assert.deepEqual(kindOf(alchemy), { as: 'models', tables: 0, models: 2 });
  const flask = put('web/tables.py', 'from app.extensions import db\n\nclass Tag(db.Model):\n    __tablename__ = "tags"\n    id = db.Column(db.Integer, primary_key=True)\n');
  assert.deepEqual(kindOf(flask), { as: 'models', tables: 0, models: 1 });
});

// ── The outline of code and data ──

const outline = (name, text, extra) => parseSource(text, name, { ext: name.split('.').pop(), ...extra });
const titles = r => r.nodes.filter(n => n.depth === 1).map(n => n.title);
// Every line is shown once, with the number it has in the file; a folded line names the line of its section.
function checkLines(r, text) {
  const file = text.split('\n');
  const seen = [];
  for (const n of r.nodes) {
    const jumps = new Map(n.jumps || []), folds = new Set(n.folds || []);
    let num = n.lineStart;
    n.body.split('\n').forEach((line, i) => {
      num = jumps.get(i) ?? num;
      assert.equal((folds.has(i) ? line.replace(/  … [\d,]+ lines$/, '') : line).trimEnd(), (file[num - 1] || '').trimEnd(), `${n.title}, line ${num}`);
      if (!folds.has(i) && line.trim()) seen.push(num);
      num++;
    });
  }
  assert.deepEqual(seen.sort((a, b) => a - b), file.map((l, i) => (l.trim() ? i + 1 : 0)).filter(Boolean));
}

test('SQL scripts are split into statements, named by the comment above them', () => {
  const text = '-- Orders per day\nSELECT date(created_at), count(*) FROM orders GROUP BY 1;\n\n\n\nUPDATE users SET name = trim(name);\n/* Clean up\n   old rows */\nDELETE FROM logs;\n';
  const r = outline('report.sql', text);
  assert.deepEqual(titles(r), ['Orders per day', 'UPDATE users', 'Clean up']);
  assert.deepEqual([r.meta.kind, r.meta.unit, r.meta.sections, r.meta.lines], ['code', 'STATEMENTS', 3, 9]);
  checkLines(r, text);
});

test('database dumps are grouped by object: a table keeps its sequence, rows stay out', () => {
  const head = (name, type) => `--\n-- ${type === 'TABLE DATA' ? 'Data for Name' : 'Name'}: ${name}; Type: ${type}; Schema: public; Owner: me\n--\n\n`;
  const text = `SET client_encoding = 'UTF8';\n\n${head('users', 'TABLE')}CREATE TABLE public.users (\n    id integer NOT NULL\n);\n\n${head('users_id_seq', 'SEQUENCE')}CREATE SEQUENCE public.users_id_seq;\n\n${head('posts', 'TABLE')}CREATE TABLE public.posts (id integer);\n\n${head('users', 'TABLE DATA')}COPY public.users (id) FROM stdin;\n1\n2\n\\.\n\n${head('posts', 'TABLE DATA')}COPY public.posts (id) FROM stdin;\n\\.\n\n${head('users users_pkey', 'CONSTRAINT')}ALTER TABLE ONLY public.users\n    ADD CONSTRAINT users_pkey PRIMARY KEY (id);\n`;
  const r = outline('dump.sql', text);
  assert.deepEqual(titles(r), ['Settings', 'Tables · 2', 'Table data · 2', 'CONSTRAINT users users_pkey']);
  assert.equal(r.meta.unit, 'PARTS');
  checkLines(r, text);
  const abs = put('grouped.sql', text);
  const short = outline('dump.sql', readSql(abs, { whole: 0 }).text);
  assert.deepEqual(short.nodes.map(n => [n.title, n.lineStart, n.lineEnd]), r.nodes.map(n => [n.title, n.lineStart, n.lineEnd]), 'left-out rows do not move anything');
  assert.match(short.nodes.map(n => n.body).join('\n'), /lines of rows are not shown/);
});

test('mysqldump: a table and its rows are one part', () => {
  const text = "-- MySQL dump 10.13\n--\n-- Host: localhost    Database: shop\n\nSET FOREIGN_KEY_CHECKS=0;\n\n--\n-- Table structure for table `users`\n--\n\nDROP TABLE IF EXISTS `users`;\nCREATE TABLE `users` (\n  `id` int NOT NULL,\n  PRIMARY KEY (`id`)\n) ENGINE=InnoDB;\n\n--\n-- Dumping data for table `users`\n--\n\nLOCK TABLES `users` WRITE;\nINSERT INTO `users` VALUES (1),(2);\nUNLOCK TABLES;\n\n--\n-- Table structure for table `orders`\n--\n\nCREATE TABLE `orders` (\n  `id` int NOT NULL\n) ENGINE=InnoDB;\n";
  const r = outline('dump.sql', text);
  assert.deepEqual(titles(r), ['Settings', 'Tables · 2']);
  assert.deepEqual(r.nodes.filter(n => n.depth === 2).map(n => n.title), ['users', 'orders']);
  checkLines(r, text);
});

test('data, configuration and code files are split by their own structure', () => {
  const cases = {
    'a.yaml': ['# Service\nservice:\n  name: shop\n  image:\n    tag: "1"\ndatabase:\n  host: x\nflag: true\n', ['service', 'database']],
    'a.json': ['{\n  "name": "x",\n  "scripts": {\n    "a": "b",\n    "c": "d"\n  },\n  "list": [\n    1,\n    2\n  ]\n}\n', ['scripts', 'list']],
    'a.toml': ['title = "x"\n\n[server]\nport = 1\n\n[db]\nurl = "y"\n', ['server', 'db']],
    'a.py': ['import os\n\nclass A:\n    def f(self):\n        return 1\n\n    def g(self):\n        return 2\n\ndef main():\n    pass\n', ['class A', 'main()']],
    'a.js': ['const a = 1;\n\nfunction one() {\n  return a;\n}\n\nclass Two {\n  go() {\n    return 2;\n  }\n}\n', ['one()', 'class Two']],
  };
  for (const [name, [text, want]] of Object.entries(cases)) {
    const r = outline(name, text);
    for (const t of want) assert.ok(titles(r).some(x => x.toLowerCase().includes(t.toLowerCase())), `${name}: ${t} in ${titles(r).join(' | ')}`);
    checkLines(r, text);
  }
});

test('a broken or empty file still opens', () => {
  assert.ok(outline('bad.json', '{ "a": 1,\n  "b": \n').nodes.length >= 1);
  assert.ok(outline('empty.yaml', '').nodes.length >= 1);
  assert.ok(outline('bad.sql', "SELECT 'never closed\nFROM x").nodes.length >= 1);
  const min = outline('min.json', `{"a":{"b":[1,2,3]},"c":${JSON.stringify('x'.repeat(50))}}`);
  assert.ok(min.nodes.length >= 1);
});

// ── Lines for the file inspector ──

test('the file inspector gets the lines around a line, of small and of large files', () => {
  const small = linesAround(put('small.txt', 'a\r\nb\r\nc\r\n'), 2);
  assert.deepEqual([small.from, small.lines, small.total], [1, ['a', 'b', 'c'], 3]);
  const many = put('many.txt', Array.from({ length: 10000 }, (_, i) => `line ${i + 1}`).join('\n'));
  const mid = linesAround(many, 7000);
  assert.equal(mid.lines[7000 - mid.from], 'line 7000');
  assert.deepEqual([mid.lines.length, mid.total], [4000, 10000]);
  assert.equal(linesAround(many, 999999).lines.at(-1), 'line 10000');
  const huge = put('huge.txt', Array.from({ length: 1300000 }, (_, i) => `row number ${String(i + 1).padStart(16)}`).join('\n'));
  assert.ok(fs.statSync(huge).size > 32 * 1024 * 1024);
  for (const line of [1, 1999, 650000, 1299999]) { const r = linesAround(huge, line); assert.equal(r.lines[line - r.from], `row number ${String(line).padStart(16)}`); assert.equal(r.total, null); }
  assert.match(linesAround(put('long.txt', 'x'.repeat(9000))).lines[0], /5000 more characters\)$/);
});

// ── Drops ──

test('a drop gives the paths of its files, or of the links to them', () => {
  const data = (files, list = '') => ({ files, getData: () => list });
  const p = f => f.path;
  assert.deepEqual(pathsOf(data([{ path: '/a/b.sql' }, { path: '/c d/é.yaml' }]), p), { paths: ['/a/b.sql', '/c d/é.yaml'], missing: 0 });
  assert.deepEqual(pathsOf(data([{ path: '/a' }, { path: '' }]), p), { paths: ['/a'], missing: 1 });
  assert.deepEqual(pathsOf(data([], '# from an editor\r\nfile:///a/b%20c.sql\r\nhttps://github.com/o/r\r\n'), p), { paths: ['file:///a/b%20c.sql', 'https://github.com/o/r'], missing: 0 });
  assert.deepEqual(pathsOf(data([], 'mailto:x@y.z'), p), { paths: [], missing: 1 });
  assert.deepEqual(pathsOf(data([{}]), () => { throw new Error('no path'); }), { paths: [], missing: 1 });
});
