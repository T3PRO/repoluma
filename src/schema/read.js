// Reads one SQL file for the schema reader and for the file views. Small files come whole. In a large dump only the
// statements that shape the database are kept: rows (COPY … FROM stdin blocks, INSERT, UPDATE and DELETE statements) are
// skipped, and a mark with the number of skipped lines keeps the line numbers right (statements() in sql.js reads it).
// PostgreSQL custom-format dumps go through pg_restore, and SQLite databases give the SQL they were made with.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFileSync } = require('child_process');
const { decodeText } = require('../docs/sheet');

const MB = 1024 * 1024;
const WHOLE = 16 * MB; // files up to this size are read as they are
const KEEP = 64 * MB; // the most SQL kept from one file
const CHUNK = 8 * MB;
const PEEK = 80; // bytes the scan may look ahead
const MARK = '\u0001';
const MARKS = /\u0001(\d+)\u0001/g;
const ROWS = new Set(['insert', 'replace', 'update', 'delete', 'merge']);

const NL = 10, CR = 13, SP = 32, TAB = 9, QUOTE = 39, DQUOTE = 34, TICK = 96, SEMI = 59, DASH = 45, DOT = 46, SLASH = 47, STAR = 42, DOLLAR = 36, BSLASH = 92, HASH = 35;
const letter = b => (b >= 65 && b <= 90) || (b >= 97 && b <= 122);
const wordByte = b => letter(b) || (b >= 48 && b <= 57) || b === 95;

function head(abs, n) {
  const fd = fs.openSync(abs, 'r');
  try { const b = Buffer.alloc(n); return b.subarray(0, fs.readSync(fd, b, 0, n, 0)); } finally { fs.closeSync(fd); }
}
const isPgDump = buf => buf.subarray(0, 5).toString('latin1') === 'PGDMP';
const isSqlite = buf => buf.subarray(0, 16).toString('latin1') === 'SQLite format 3\0';
const isUtf16 = buf => (buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff);

// The structure in a PostgreSQL custom-format dump, as SQL text. pg_restore writes it out; it opens no database.
function restore(abs) {
  const name = path.basename(abs);
  try {
    return execFileSync('pg_restore', ['--schema-only', '--file=-', abs], { maxBuffer: KEEP, timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }).toString('utf8');
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error(`${name} is a PostgreSQL custom-format dump. RepoLuma needs pg_restore to read it (sudo apt install postgresql-client).`);
    const why = String(e.stderr || e.message || '').trim().split('\n')[0].replace(/^pg_restore: (error: )?/, '');
    throw new Error(`${name} is a PostgreSQL custom-format dump that pg_restore could not read${why ? `: ${why}` : '.'}`);
  }
}

// The statements a SQLite database keeps for its tables, views and indexes. `immutable` opens it without locks or side files.
function sqliteSql(abs) {
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(new URL(`${pathToFileURL(abs)}?immutable=1`), { readOnly: true });
    const rows = db.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type <> 'table', type <> 'view', rowid").all();
    return rows.map(r => `${r.sql};\n`).join('\n');
  } catch (e) {
    throw new Error(`${path.basename(abs)} is a SQLite database that could not be read: ${e.message}`);
  } finally { db?.close(); }
}

// One pass over a large file, chunk by chunk: rows are left out, everything else is copied.
// `where` says what the current byte belongs to: 'between' statements, an 'open' statement, a 'line' or 'block'
// comment, a 'quote', a 'dollar' block or the 'rows' of a COPY. `drop` is true while the statement holds rows.
function skim(abs, size) {
  const name = path.basename(abs);
  const start = head(abs, 256 * 1024);
  if (isUtf16(start)) {
    if (size > 2 * KEEP) throw new Error(`${name} is UTF-16 text and too large to read.`);
    return { text: decodeText(fs.readFileSync(abs)).text, skipped: 0 };
  }
  const mysql = /`|\bENGINE\s*=|MySQL dump|MariaDB dump/i.test(start.toString('latin1'));
  const parts = [];
  let kept = 0, skipped = 0, lines = 0;
  let where = 'between', back = 'between', drop = false, verb = '', quote = 0, escapes = false, tag = '';
  let buf = Buffer.alloc(CHUNK + PEEK), len = 0, i = 0, from = 0, before = ''; // before: the bytes just ahead of buf
  const copy = () => {
    if (i > from) {
      kept += i - from;
      if (kept > KEEP) throw new Error(`${name} holds more than ${KEEP / MB} MB of SQL besides its rows, so it is too large to read.`);
      parts.push(Buffer.from(buf.subarray(from, i)));
    }
    from = i;
  };
  const markRows = () => { if (lines) { parts.push(Buffer.from(`${MARK}${lines}${MARK}`)); skipped += lines; lines = 0; } };
  const endDrop = () => { drop = false; from = i; markRows(); };
  const back1 = () => (i > 0 ? buf[i - 1] : before.charCodeAt(before.length - 1) || SP);
  const back2 = () => (i > 1 ? buf[i - 2] : before.charCodeAt(before.length - 2 + i) || SP);
  const fd = fs.openSync(abs, 'r');
  try {
    for (let eof = false; !eof;) {
      const n = fs.readSync(fd, buf, len, buf.length - len, null);
      len += n;
      eof = !n;
      buf.fill(0, len, Math.min(buf.length, len + PEEK));
      const limit = eof ? len : len - PEEK;
      i = 0; from = 0;
      while (i < limit) {
        const b = buf[i];
        if (where === 'rows') { // up to a line with \.
          while (i < limit && !(buf[i] === NL && ++lines && buf[i + 1] === BSLASH && buf[i + 2] === DOT)) i++;
          if (i < limit) { i += 3; where = 'between'; endDrop(); }
          continue;
        }
        if (b === NL && drop) lines++;
        if (where === 'line') { if (b === NL) where = back; i++; continue; }
        if (where === 'block') { if (b === STAR && buf[i + 1] === SLASH) { where = back; i++; } i++; continue; }
        if (where === 'quote') {
          if (b === BSLASH && escapes) { if (buf[i + 1] === NL && drop) lines++; i += 2; }
          else if (b !== quote) i++;
          else if (buf[i + 1] === quote) i += 2;
          else { where = 'open'; i++; }
          continue;
        }
        if (where === 'dollar') {
          if (b === DOLLAR && buf.toString('latin1', i, i + tag.length) === tag) { i += tag.length; where = 'open'; } else i++;
          continue;
        }
        if ((b === DASH && buf[i + 1] === DASH) || (b === HASH && mysql) || (b === BSLASH && where === 'between')) { // \ starts a psql command
          if (where === 'between' && drop) endDrop();
          back = where; where = 'line'; i++;
          continue;
        }
        if (b === SLASH && buf[i + 1] === STAR) {
          if (where === 'between' && drop) endDrop();
          back = where; where = 'block'; i += 2;
          continue;
        }
        if (where === 'between') {
          if (!letter(b)) { i++; continue; }
          let j = i;
          while (letter(buf[j]) && j - i < 12) j++;
          verb = buf.toString('latin1', i, j).toLowerCase();
          const rows = ROWS.has(verb);
          if (drop && !rows) endDrop();
          else if (!drop && rows) { copy(); drop = true; }
          where = 'open';
          i = j;
          continue;
        }
        if (b === QUOTE || b === DQUOTE || b === TICK) {
          quote = b;
          escapes = b !== TICK && (mysql || (b === QUOTE && (back1() | 32) === 101 && !wordByte(back2()))); // E'…'
          where = 'quote'; i++;
          continue;
        }
        if (b === DOLLAR && !wordByte(back1())) {
          const m = /^\$([A-Za-z_]\w*)?\$/.exec(buf.toString('latin1', i, i + 64));
          if (m) { tag = m[0]; where = 'dollar'; i += tag.length; continue; }
        }
        if (b === SEMI) {
          i++;
          where = 'between';
          if (verb === 'copy' && /\bfrom\s+stdin\b[^;]*;$/i.test((before + buf.toString('latin1', Math.max(0, i - 200), i)).slice(-200))) { copy(); drop = true; where = 'rows'; }
          continue;
        }
        // SQL Server ends a batch with GO on a line of its own.
        if (b === NL && (buf[i + 1] | 32) === 103 && (buf[i + 2] | 32) === 111 && [0, NL, CR, SP, TAB].includes(buf[i + 3])) {
          i += 3;
          where = 'between';
          if (drop) endDrop();
          continue;
        }
        i++;
      }
      if (!drop) copy();
      before = (before + buf.toString('latin1', Math.max(0, i - 200), i)).slice(-200);
      buf.copyWithin(0, i, len);
      len -= i;
    }
  } finally { fs.closeSync(fd); }
  markRows();
  return { text: decodeText(Buffer.concat(parts)).text, skipped };
}

// The last files read, so asking what a file is and drawing it afterwards reads it once.
const cache = new Map();
function remember(abs, entry) {
  cache.delete(abs);
  cache.set(abs, entry);
  let total = 0;
  for (const [k, e] of [...cache].reverse()) { total += e.value.text.length; if (k !== abs && total > 2 * KEEP) cache.delete(k); }
}

// → { text, skipped: lines of rows left out, restored: true when the text is not the file's own }. Throws when unreadable.
function readSql(abs, { whole = WHOLE } = {}) {
  const st = fs.statSync(abs);
  if (!st.isFile()) throw new Error(`${path.basename(abs)} is not a file.`);
  const key = `${st.size}:${st.mtimeMs}:${whole}`;
  const hit = cache.get(abs);
  if (hit?.key === key) return hit.value;
  const start = head(abs, 16);
  let value;
  if (isPgDump(start)) value = { text: restore(abs), skipped: 0, restored: true };
  else if (isSqlite(start)) value = { text: sqliteSql(abs), skipped: 0, restored: true };
  else if (st.size <= whole) value = { text: decodeText(fs.readFileSync(abs)).text, skipped: 0, restored: false };
  else value = { ...skim(abs, st.size), restored: false };
  remember(abs, { key, value });
  return value;
}

module.exports = { readSql, isPgDump, isSqlite, isUtf16, head, MARK, MARKS };
