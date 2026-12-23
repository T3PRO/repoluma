// Loads any file RepoLuma can open into { format, nodes, warning, meta, links, hash }. Markdown is parsed here (it is
// fast); everything else goes to the document worker thread, which also serves table rows for the data grid, data
// models, and what a file is before it is opened.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const { parse } = require('../parse');
const { formatOf, extOf, CODE } = require('./formats');

const sha1 = s => crypto.createHash('sha1').update(s).digest('hex');
// In a packaged app the worker and its pdf.js assets sit outside the asar archive (see build.asarUnpack).
const workerFile = () => path.join(__dirname, '..', '..', 'bundle', 'docworker.mjs').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

let worker = null;
let seq = 0;
const pending = new Map();

function start() {
  if (worker) return worker;
  worker = new Worker(workerFile());
  worker.on('message', msg => {
    const job = pending.get(msg.id);
    if (!job) return;
    if (msg.progress) return job.onProgress?.(msg.progress);
    pending.delete(msg.id);
    if (!pending.size) worker?.unref(); // idle: never keep the app alive
    if (msg.ok) job.resolve(msg.result);
    else job.reject(new Error(msg.error));
  });
  const fail = e => {
    for (const job of pending.values()) job.reject(new Error(`The document reader stopped: ${e?.message || e}`));
    pending.clear();
    worker = null;
  };
  worker.on('error', fail);
  worker.on('exit', code => { if (pending.size || code) fail(`exit code ${code}`); worker = null; });
  worker.unref();
  return worker;
}

function call(op, args = {}, onProgress) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, onProgress });
    try { const w = start(); w.ref(); w.postMessage({ id, op, ...args }); }
    catch (e) { pending.delete(id); reject(e); }
  });
}

async function loadDocument(file, { onProgress } = {}) {
  const format = formatOf(file) || CODE;
  const name = path.basename(file);
  if (format.id === 'md') {
    const content = (await fs.promises.readFile(file, 'utf8')).replace(/\r\n?/g, '\n');
    const { nodes, warning } = parse(content, name);
    for (const n of nodes) n.render = 'md';
    return { format: 'md', nodes, warning, meta: { kind: 'markdown', words: nodes.reduce((s, n) => s + n.words, 0), lines: content.split('\n').length }, links: [], hash: sha1(content) };
  }
  const result = await call('load', { file, format: format.id, ext: extOf(file), name }, onProgress);
  return { format: format.id, ...result };
}

const tableRows = (file, table, options = {}) => call('rows', { file, table, ...options });
// Python models and SQL schemas of a repository folder (or none) and of files opened on their own (src/schema).
const readSchemas = ({ dir = null, files = [], pick = null, extra = [] }) => call('schema', { dir, files: [...files], pick, extra });
const kindOf = file => call('kind', { file });
const linesAround = (file, line) => call('lines', { file, line });
const dropDocument = file => (worker ? call('drop', { file }).catch(() => {}) : Promise.resolve());
function stopWorker() { if (worker) { worker.terminate(); worker = null; } }

module.exports = { loadDocument, tableRows, dropDocument, readSchemas, kindOf, linesAround, stopWorker, workerFile };
