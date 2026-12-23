// Parsers for git's machine-readable output. Pure functions; unit tested with captured output.

// Fields of LOG_FORMAT, in order. Records start with \x1e; fields are split by \x1f.
const LOG_FORMAT = '%x1e%H%x1f%P%x1f%aN%x1f%aE%x1f%ad%x1f%ct%x1f%D%x1f%s';
const LOG_ARGS = ['log', '-z', '--name-status', '-M100%', '--date=raw', '--topo-order', `--pretty=format:${LOG_FORMAT}`];

// `git log -z --name-status` → [{ h, p, an, ae, at, tz, ct, refs, s, f: [[status, path, oldPath?]] }], newest first.
// A record's header ends with "\n" when file entries follow, or with "\0" (merges and empty commits).
function parseLog(raw) {
  const out = [];
  for (const chunk of String(raw).split('\x1e')) {
    if (!chunk) continue;
    const end = chunk.search(/[\n\0]/);
    const header = end < 0 ? chunk : chunk.slice(0, end);
    const [h, p, an, ae, ad, ct, refs, s] = header.split('\x1f');
    if (!/^[0-9a-f]{40,64}$/.test(h || '')) continue;
    const [at, tz] = String(ad || '').split(' ');
    const f = [];
    if (end >= 0 && chunk[end] === '\n') {
      const parts = chunk.slice(end + 1).split('\0');
      for (let i = 0; i < parts.length;) {
        const st = parts[i];
        if (!st) { i++; continue; }
        const kind = st[0];
        if (kind === 'R' || kind === 'C') {
          if (parts[i + 2] !== undefined) f.push([kind, parts[i + 2], parts[i + 1]]);
          i += 3;
        } else {
          if (parts[i + 1] !== undefined) f.push([kind, parts[i + 1]]);
          i += 2;
        }
      }
    }
    out.push({ h, p: p ? p.split(' ') : [], an: an || '', ae: (ae || '').toLowerCase(), at: Number(at) || 0, tz: tzMinutes(tz), ct: Number(ct) || 0, refs: refs || '', s: s || '', f });
  }
  return out;
}

// "+0530" → 330 minutes east of UTC.
function tzMinutes(tz) {
  const m = /^([+-])(\d{2})(\d{2})$/.exec(tz || '');
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}

const REF_FORMAT = '%(refname)%1f%(objectname)%1f%(*objectname)%1f%(creatordate:unix)%1f%(upstream:short)%1f%(upstream:track)%1f%(HEAD)';

// `git for-each-ref` → { branches, remotes, tags, head }. Annotated tags point at their peeled commit.
function parseRefs(raw) {
  const refs = { branches: [], remotes: [], tags: [], head: null };
  for (const line of String(raw).split('\n')) {
    if (!line) continue;
    const [name, oid, peeled, date, upstream, track, star] = line.split('\x1f');
    const commit = peeled || oid;
    const ts = Number(date) || 0;
    if (name.startsWith('refs/heads/')) {
      const b = { name: name.slice(11), sha: commit, ts, upstream: upstream || '', ...trackOf(track), current: star === '*' };
      refs.branches.push(b);
      if (b.current) refs.head = b.name;
    } else if (name.startsWith('refs/remotes/')) {
      if (!name.endsWith('/HEAD')) refs.remotes.push({ name: name.slice(13), sha: commit, ts });
    } else if (name.startsWith('refs/tags/')) {
      refs.tags.push({ name: name.slice(10), sha: commit, ts });
    }
  }
  return refs;
}

function trackOf(track) {
  const ahead = /ahead (\d+)/.exec(track || ''), behind = /behind (\d+)/.exec(track || '');
  return { ahead: ahead ? Number(ahead[1]) : 0, behind: behind ? Number(behind[1]) : 0, gone: /gone/.test(track || '') };
}

// `git blame --line-porcelain` → [{ sha, line, author, mail, time, summary, text }].
function parseBlame(raw) {
  const lines = [];
  let cur = null;
  for (const row of String(raw).split('\n')) {
    if (row.startsWith('\t')) {
      if (cur) { cur.text = row.slice(1); lines.push(cur); cur = null; }
      continue;
    }
    const head = /^([0-9a-f]{40,64}) \d+ (\d+)(?: \d+)?$/.exec(row);
    if (head) { cur = { sha: head[1], line: Number(head[2]), author: '', mail: '', time: 0, summary: '', text: '' }; continue; }
    if (!cur) continue;
    const sp = row.indexOf(' ');
    const key = sp < 0 ? row : row.slice(0, sp), value = sp < 0 ? '' : row.slice(sp + 1);
    if (key === 'author') cur.author = value;
    else if (key === 'author-mail') cur.mail = value.replace(/^<|>$/g, '').toLowerCase();
    else if (key === 'author-time') cur.time = Number(value) || 0;
    else if (key === 'summary') cur.summary = value;
  }
  return lines;
}

// `git diff --name-status -z` → [[status, path, oldPath?]].
function parseNameStatus(raw) {
  const parts = String(raw).split('\0');
  const out = [];
  for (let i = 0; i < parts.length;) {
    const st = parts[i];
    if (!st) { i++; continue; }
    if (st[0] === 'R' || st[0] === 'C') { out.push([st[0], parts[i + 2], parts[i + 1]]); i += 3; }
    else { out.push([st[0], parts[i + 1]]); i += 2; }
  }
  return out.filter(e => e[1] !== undefined);
}

// `git diff --numstat -z --no-renames` → Map(path → [added, deleted]); binary files count as [0, 0].
function parseNumstat(raw) {
  const map = new Map();
  for (const rec of String(raw).split('\0')) {
    const m = /^\s*(-|\d+)\t(-|\d+)\t(.+)$/s.exec(rec.replace(/^\n+/, ''));
    if (m) map.set(m[3], [m[1] === '-' ? 0 : Number(m[1]), m[2] === '-' ? 0 : Number(m[2])]);
  }
  return map;
}

module.exports = { LOG_FORMAT, LOG_ARGS, REF_FORMAT, parseLog, parseRefs, parseBlame, parseNameStatus, parseNumstat, tzMinutes };
