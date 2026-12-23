// Document worker thread: parses text, code, PDF, Word and table files off the main thread, keeps table rows so the data
// grid can page, sort and filter them, tells what a dropped file is, and reads data models (Python and SQL) of
// repositories and of single files. Bundled to bundle/docworker.mjs by build.js.
import './quiet.mjs';
import { parentPort } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import mammoth from 'mammoth';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import Papa from 'papaparse';
import { parsePdf } from './pdf.js';
import { parseDocx, convertToDocx } from './docx.js';
import { readWorkbook, readCsv, pageRows, decodeText } from './sheet.js';
import { parseText } from './text.js';
import { parseSource } from './source.js';
import { kindOf } from './kind.js';
import { linesAround } from './lines.js';
import { buildSchemas, SQL_EXT } from '../schema/index.js';
import { readSql, isPgDump, isSqlite, head } from '../schema/read.js';

// pdf.js runs its parser in this thread instead of starting another worker.
globalThis.pdfjsWorker = pdfjsWorker;
const here = path.dirname(fileURLToPath(import.meta.url));
const asset = name => {
  const p = path.join(here, 'pdfjs', name);
  return fs.existsSync(p) ? `${p}${path.sep}` : undefined;
};
const PDF_ASSETS = { cMapUrl: asset('cmaps'), cMapPacked: true, standardFontDataUrl: asset('standard_fonts') };

const MAX_TEXT = 64 * 1024 * 1024;
const MAX_CODE = 16 * 1024 * 1024;
const tables = new Map(); // file → Map(table key → table)
const sha1 = buf => crypto.createHash('sha1').update(buf).digest('hex');

// Any other text file: SQL without its rows, the rest as it is, up to a limit.
function loadCode({ file, ext, name }) {
  const start = head(file, 16);
  if (SQL_EXT.test(name) || isPgDump(start) || isSqlite(start)) {
    const { text } = readSql(file);
    return { links: [], ...parseSource(text, name, { ext: SQL_EXT.test(name) ? ext : 'sql' }), hash: sha1(text) };
  }
  const { as, reason } = kindOf(file);
  if (!as) throw new Error(reason);
  const partial = fs.statSync(file).size > MAX_CODE ? 'Very large file: only the first 16 MB are shown.' : null;
  const buffer = partial ? head(file, MAX_CODE) : fs.readFileSync(file);
  return { links: [], ...parseSource(decodeText(buffer).text, name, { ext, partial }), hash: sha1(buffer) };
}

async function load({ file, format, ext, name }, progress) {
  if (format === 'code') return loadCode({ file, ext, name });
  let buffer = fs.readFileSync(file);
  const hash = sha1(buffer);
  let result;
  if (format === 'txt') {
    let warning = null;
    if (buffer.length > MAX_TEXT) { buffer = buffer.subarray(0, MAX_TEXT); warning = 'Very large file: only the first 64 MB are analyzed.'; }
    result = parseText(buffer.toString('utf8'), name, { ext });
    if (warning) result.warning = [warning, result.warning].filter(Boolean).join(' ');
  } else if (format === 'pdf') {
    result = await parsePdf(new Uint8Array(buffer), name, pdfjs, { onProgress: (done, total) => progress({ done, total, unit: 'pages' }), assets: PDF_ASSETS });
  } else if (format === 'docx') {
    if (ext !== 'docx') { progress({ label: 'Converting with LibreOffice' }); buffer = await convertToDocx(file); }
    result = await parseDocx(buffer, name, { mammoth, JSZip });
  } else if (format === 'sheet' || format === 'csv') {
    result = format === 'sheet' ? readWorkbook(buffer, XLSX, name) : readCsv(buffer, Papa, name, ext);
    tables.set(file, new Map(result.tables.map(t => [t.key, { header: t.header, rows: t.rows }])));
    delete result.tables;
  } else {
    throw new Error(`Unsupported format: ${format}`);
  }
  return { links: [], ...result, hash };
}

parentPort.on('message', async msg => {
  const { id, op } = msg;
  const progress = p => parentPort.postMessage({ id, progress: p });
  try {
    let result = null;
    if (op === 'load') result = await load(msg, progress);
    else if (op === 'rows') {
      const t = tables.get(msg.file)?.get(msg.table);
      if (!t) throw new Error('This table is not loaded.');
      result = pageRows(t, msg);
    } else if (op === 'drop') tables.delete(msg.file);
    else if (op === 'schema') result = buildSchemas({ dir: msg.dir, files: new Set(msg.files), pick: msg.pick, extra: msg.extra });
    else if (op === 'kind') result = kindOf(msg.file);
    else if (op === 'lines') result = linesAround(msg.file, msg.line);
    parentPort.postMessage({ id, ok: true, result });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: String(e?.message || e) });
  }
});
