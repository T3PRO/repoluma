// Runs the system git with safe defaults: never prompts, never runs fsmonitor hooks or ext:: transports,
// prints UTF-8 paths as-is, and stops after a timeout.
const { spawn } = require('child_process');

const SAFE_CONFIG = [
  '-c', 'core.quotePath=false',
  '-c', 'core.fsmonitor=false',
  '-c', 'protocol.ext.allow=never',
  '-c', 'color.ui=false',
  '-c', 'core.pager=cat',
  '-c', 'advice.detachedHead=false',
  '-c', 'log.showSignature=false',
  '-c', 'i18n.logOutputEncoding=UTF-8',
  '-c', 'diff.noprefix=false',
  '-c', 'blame.ignoreRevsFile=',
];

function gitEnv(base = process.env) {
  return {
    ...base,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
    GIT_SSH_COMMAND: base.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes -o ConnectTimeout=20',
  };
}

const lastLine = s => String(s || '').split(/[\r\n]+/).map(l => l.trim()).filter(Boolean).pop() || '';

// Resolves with stdout; rejects with the last stderr line. onStderr receives raw chunks (progress output).
function runGit(args, { cwd, timeout = 120_000, onStderr, maxBytes = 512 * 1024 * 1024, bin = 'git' } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, [...SAFE_CONFIG, ...args], { cwd, env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return reject(e);
    }
    const chunks = [];
    let size = 0, err = '', done = false;
    const finish = (e, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (e) reject(e);
      else resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error(`git ${args[0]} timed out after ${Math.round(timeout / 1000)}s`));
    }, timeout);
    child.stdout.on('data', d => {
      size += d.length;
      if (size > maxBytes) {
        child.kill('SIGKILL');
        return finish(new Error(`git ${args[0]} produced more than ${Math.round(maxBytes / 1048576)} MB`));
      }
      chunks.push(d);
    });
    child.stderr.on('data', d => {
      const text = d.toString('utf8');
      err = (err + text).slice(-8000);
      onStderr?.(text);
    });
    child.on('error', e => finish(e.code === 'ENOENT' ? new Error('Git is not installed or not on PATH') : e));
    child.on('close', code => {
      if (code === 0) finish(null, Buffer.concat(chunks).toString('utf8'));
      else finish(new Error(lastLine(err.replace(/\r/g, '\n')) || `git ${args[0]} exited with code ${code}`));
    });
  });
}

// "Receiving objects:  45% (1072/2381)" → { phase: 'Receiving objects', pct: 45 } from git --progress output.
function parseProgress(text) {
  const parts = String(text).split(/[\r\n]+/).map(s => s.replace(/^remote:\s*/, '').trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const m = parts[i].match(/^([A-Za-z][A-Za-z ]+?):\s+(\d{1,3})%/);
    if (m) return { phase: m[1], pct: Math.min(100, Number(m[2])) };
  }
  return null;
}

module.exports = { runGit, parseProgress, gitEnv, SAFE_CONFIG };
