// Lines of an opened file around one line, for the file inspector. A small file comes whole; of a large one (a dump with
// millions of rows) only a window is read, and very long lines are cut.
const fs = require('fs');
const { decodeText } = require('./sheet');
const { readSql, isPgDump, isSqlite, head } = require('../schema/read');

const WINDOW = 4000;
const WHOLE = 32 * 1024 * 1024;
const MAX_LINE = 4000;
const cutLine = l => (l.length > MAX_LINE ? `${l.slice(0, MAX_LINE)} … (${l.length - MAX_LINE} more characters)` : l);

function windowOf(all, line) {
  const from = all.length <= WINDOW ? 1 : Math.max(1, Math.min(line - WINDOW / 2, all.length - WINDOW + 1));
  return { from, lines: all.slice(from - 1, from - 1 + WINDOW).map(cutLine), total: all.length };
}

// → { from: number of the first line, lines, total: lines in the file (null when not counted), size, restored }
function linesAround(abs, line = 1) {
  const size = fs.statSync(abs).size;
  const start = head(abs, 16);
  const wanted = Math.max(1, Number(line) || 1);
  const split = t => t.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  if (isPgDump(start) || isSqlite(start)) return { ...windowOf(split(readSql(abs).text), wanted), size, restored: true };
  if (size <= WHOLE) return { ...windowOf(split(decodeText(fs.readFileSync(abs)).text), wanted), size, restored: false };
  const from = Math.max(1, wanted - WINDOW / 2), to = from + WINDOW;
  const fd = fs.openSync(abs, 'r');
  const buf = Buffer.alloc(8 * 1024 * 1024);
  const parts = [];
  let at = 1, bytes = 0;
  try {
    for (let n; at < to && bytes < WHOLE && (n = fs.readSync(fd, buf, 0, buf.length, null));) {
      let begin = at >= from ? 0 : -1, i = 0;
      for (; i < n && at < to; i++) if (buf[i] === 10 && ++at === from) begin = i + 1;
      if (begin >= 0 && begin < i) { parts.push(Buffer.from(buf.subarray(begin, i))); bytes += i - begin; }
    }
  } finally { fs.closeSync(fd); }
  return { from, lines: split(decodeText(Buffer.concat(parts)).text).slice(0, WINDOW).map(cutLine), total: null, size, restored: false };
}

module.exports = { linesAround };
