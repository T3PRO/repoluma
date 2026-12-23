const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { byId, findBin, runProcess, extractJson, strictSchema, choicesInHelp, stripThinking } = require('../src/ai/providers');
const { ANALYSIS_SCHEMA, TEST_SCHEMA } = require('../src/ai/prompts');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'repoluma-ai-test-'));

// A stand-in command line tool: it saves its arguments (NUL-separated) and its input next to itself, then runs `body`.
// Files named in `files` are written next to it first, so answers need no shell quoting.
function fakeBin(name, body, files = {}) {
  const dir = tmp();
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), typeof text === 'string' ? text : JSON.stringify(text));
  const bin = path.join(dir, name);
  fs.writeFileSync(bin, `#!/bin/sh\nD="${dir}"\nprintf '%s\\0' "$@" > "$D/args"\ncat > "$D/stdin"\n${body}\n`, { mode: 0o755 });
  return {
    bin, dir,
    args: () => fs.readFileSync(path.join(dir, 'args'), 'utf8').split('\0').slice(0, -1),
    stdin: () => fs.readFileSync(path.join(dir, 'stdin'), 'utf8'),
  };
}
const after = (args, flag) => args[args.indexOf(flag) + 1];

test('claude: isolated print mode with the schema, model, effort and no tools; the input goes on stdin', async () => {
  const answer = { nodes: [], links: [] };
  const f = fakeBin('claude', 'cat "$D/answer.json"', { 'answer.json': { is_error: false, structured_output: answer, result: '' } });
  const r = await byId('claude').run(f.bin, { system: 'SYSTEM TEXT', input: 'INPUT TEXT', schema: ANALYSIS_SCHEMA, model: 'sonnet', effort: 'low', timeoutMs: 10_000 });
  assert.deepEqual(r.data, answer);
  const a = f.args();
  assert.equal(a[0], '-p');
  assert.equal(after(a, '--output-format'), 'json');
  assert.equal(after(a, '--tools'), '', 'no tools');
  assert.equal(after(a, '--setting-sources'), '', 'no user or project settings');
  assert.ok(a.includes('--strict-mcp-config') && a.includes('--no-session-persistence'));
  assert.equal(after(a, '--system-prompt'), 'SYSTEM TEXT');
  assert.equal(after(a, '--model'), 'sonnet');
  assert.equal(after(a, '--effort'), 'low');
  assert.deepEqual(JSON.parse(after(a, '--json-schema')), ANALYSIS_SCHEMA);
  assert.equal(f.stdin(), 'INPUT TEXT');
});

test('claude: text answers, reported errors and failed runs', async () => {
  const text = fakeBin('claude', 'cat "$D/a.json"', { 'a.json': { is_error: false, result: '## Purpose\nIt parses.' } });
  const r = await byId('claude').run(text.bin, { system: 's', input: 'i', timeoutMs: 10_000 });
  assert.equal(r.text, '## Purpose\nIt parses.');
  assert.equal(r.data, null);
  assert.ok(!text.args().includes('--model') && !text.args().includes('--effort'), 'the default model and effort add no flags');
  const reported = fakeBin('claude', 'cat "$D/a.json"', { 'a.json': { is_error: true, result: 'Credit balance is too low\nmore' } });
  await assert.rejects(byId('claude').run(reported.bin, { system: 's', input: 'i', timeoutMs: 10_000 }), { message: 'Credit balance is too low' });
  const failed = fakeBin('claude', 'echo "Not logged in" >&2; exit 1');
  await assert.rejects(byId('claude').run(failed.bin, { system: 's', input: 'i', timeoutMs: 10_000 }), { message: 'Not logged in' });
});

test('claude: detect reads the version, sign-in and effort levels', async () => {
  const f = fakeBin('claude', `case "$1" in
  --version) echo "2.1.300 (Claude Code)";;
  --help) echo "  --effort <level>   Effort level for the session (low, medium, high, xhigh, max)";;
  auth) echo '{"loggedIn": true, "email": "dev@example.com"}';;
esac`);
  const d = await byId('claude').detect(f.bin);
  assert.equal(d.version, '2.1.300');
  assert.equal(d.ready, true);
  assert.match(d.note, /dev@example\.com/);
  assert.deepEqual(d.efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(d.recommended.model, 'sonnet', 'the model RepoLuma used before the choice existed');
  assert.ok(d.models.some(m => m.id === 'haiku'));
});

test('codex: read-only exec with the prompt on stdin; the answer comes from the -o file; strict schema', async () => {
  const f = fakeBin('codex', `out=""; schema=""; prev=""
for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; [ "$prev" = "--output-schema" ] && schema="$a"; prev="$a"; done
cp "$schema" "$D/schema.json"; cat "$D/answer.txt" > "$out"`, { 'answer.txt': '{"ok": true, "model": "gpt-test"}' });
  const r = await byId('codex').run(f.bin, { system: 'SYSTEM', input: 'INPUT', schema: TEST_SCHEMA, model: 'gpt-test', effort: 'low', timeoutMs: 10_000 });
  assert.deepEqual(r.data, { ok: true, model: 'gpt-test' });
  const a = f.args();
  assert.deepEqual(a.slice(0, 2), ['exec', '-']);
  assert.equal(after(a, '--sandbox'), 'read-only');
  assert.ok(a.includes('--skip-git-repo-check') && a.includes('--ephemeral'));
  assert.equal(after(a, '--model'), 'gpt-test');
  assert.equal(after(a, '-c'), 'model_reasoning_effort="low"');
  assert.equal(f.stdin(), 'SYSTEM\n\nINPUT');
  const schema = JSON.parse(fs.readFileSync(path.join(f.dir, 'schema.json'), 'utf8'));
  assert.deepEqual(schema.required, ['ok', 'model']);
  assert.equal(schema.additionalProperties, false);
});

test('codex: a failed run without an answer reports the error', async () => {
  const f = fakeBin('codex', 'echo \'{"error": {"message": "You have hit your usage limit."}}\'; exit 1');
  await assert.rejects(byId('codex').run(f.bin, { system: 's', input: 'i', timeoutMs: 10_000 }), { message: 'Codex: You have hit your usage limit.' });
});

test('codex: detect lists the cached models and their efforts, without "ultra"', async () => {
  const home = tmp();
  process.env.CODEX_HOME = home;
  fs.writeFileSync(path.join(home, 'config.toml'), 'model = "gpt-big"\nmodel_reasoning_effort = "max"\n');
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({ models: [
    { slug: 'gpt-big', display_name: 'GPT Big', visibility: 'list', default_reasoning_level: 'medium', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'max' }, { effort: 'ultra' }] },
    { slug: 'gpt-hidden', visibility: 'hide', supported_reasoning_levels: [{ effort: 'low' }] },
  ] }));
  const f = fakeBin('codex', 'case "$1" in --version) echo "codex-cli 0.162.1";; login) echo "Logged in using ChatGPT";; esac');
  try {
    const d = await byId('codex').detect(f.bin);
    assert.equal(d.version, '0.162.1');
    assert.equal(d.ready, true);
    assert.deepEqual(d.models.map(m => m.id), ['', 'gpt-big']);
    assert.equal(d.models[0].label, 'Default (gpt-big)');
    assert.deepEqual(d.models[1].efforts, ['low', 'medium', 'max']);
    assert.equal(d.recommended.effort, 'medium');
  } finally { delete process.env.CODEX_HOME; }
});

test('strictSchema: every property required, nothing extra, at every depth', () => {
  const s = strictSchema(ANALYSIS_SCHEMA);
  assert.equal(s.additionalProperties, false);
  const node = s.properties.nodes.items;
  assert.deepEqual(node.required, ['id', 'summary', 'status', 'questions']);
  assert.equal(node.additionalProperties, false);
  assert.equal(node.properties.questions.items.additionalProperties, false);
  assert.equal(ANALYSIS_SCHEMA.additionalProperties, undefined, 'the shared schema is not changed');
});

test('agy: plan mode in the sandbox, one stream-json user message on stdin, the result event is the answer', async () => {
  const lines = [{ event: 'init' }, { event: 'result', result: { status: 'SUCCESS', response: '{"ok":true,"model":"gemini"}', structured_output: { ok: true, model: 'gemini' } } }];
  const f = fakeBin('agy', 'cat "$D/out.jsonl"', { 'out.jsonl': lines.map(l => JSON.stringify(l)).join('\n') });
  const r = await byId('agy').run(f.bin, { system: 'SYSTEM', input: 'INPUT', schema: TEST_SCHEMA, model: 'gemini-flash', timeoutMs: 10_000 });
  assert.deepEqual(r.data, { ok: true, model: 'gemini' });
  const a = f.args();
  assert.equal(after(a, '--input-format'), 'stream-json');
  assert.equal(after(a, '--output-format'), 'stream-json');
  assert.equal(after(a, '--mode'), 'plan');
  assert.ok(a.includes('--sandbox') && a.includes('-p='));
  assert.equal(after(a, '--model'), 'gemini-flash');
  const msg = JSON.parse(f.stdin().trim());
  assert.equal(msg.event, 'user');
  assert.equal(msg.message.content[0].text, 'SYSTEM\n\nINPUT');
  const bad = fakeBin('agy', 'cat "$D/out.jsonl"', { 'out.jsonl': JSON.stringify({ event: 'result', result: { status: 'ERROR', error: 'Quota exceeded' } }) });
  await assert.rejects(byId('agy').run(bad.bin, { system: 's', input: 'i', timeoutMs: 10_000 }), { message: 'Quota exceeded' });
});

test('agy: detect lists models from "agy models"', async () => {
  const f = fakeBin('agy', 'case "$1" in --version) echo "1.3.5";; models) printf "gemini-flash-low\\tGemini Flash (Low)\\nclaude-sonnet\\tClaude Sonnet\\n";; esac');
  const d = await byId('agy').detect(f.bin);
  assert.equal(d.ready, true);
  assert.deepEqual(d.models.map(m => m.id), ['', 'gemini-flash-low', 'claude-sonnet']);
  assert.match(d.note, /2 models/);
});

test('jev: rates with one choice; only known options are accepted', async () => {
  const f = fakeBin('jev', 'echo \'"risk"\'');
  const options = [['clear', 'Complete'], ['open', 'Missing something'], ['risk', 'Risky']];
  assert.equal(await byId('jev').choose(f.bin, { question: 'How ready?', options, text: 'TEXT', timeoutMs: 10_000 }), 'risk');
  const a = f.args();
  assert.deepEqual(a.slice(0, 3), ['choice', '-q', 'How ready?']);
  assert.equal(after(a, '-s'), '-');
  assert.ok(a.includes('--value') && a.includes('clear=Complete'));
  assert.equal(f.stdin(), 'TEXT');
  const odd = fakeBin('jev', 'echo maybe');
  await assert.rejects(byId('jev').choose(odd.bin, { question: 'q', options, text: 't', timeoutMs: 10_000 }), /not one of the options/);
  const noKey = fakeBin('jev', 'case "$1" in auth) echo \'{"ok": false}\';; --version) echo "jev 0.7.0";; esac');
  const d = await byId('jev').detect(noKey.bin);
  assert.equal(d.ready, false);
  assert.match(d.note, /No API key/);
  assert.equal(byId('jev').canWrite, false);
});

test('ollama: chat with the schema as format, thinking removed, first local model when none is chosen', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => (body += d));
    req.on('end', () => {
      seen.push({ url: req.url, body: body ? JSON.parse(body) : null });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'tiny:1b', details: { parameter_size: '1B' } }] }));
      res.end(JSON.stringify({ message: { content: '<think>let me see</think>{"ok": true, "model": "tiny"}' } }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  process.env.OLLAMA_HOST = `127.0.0.1:${server.address().port}`;
  try {
    const f = fakeBin('ollama', 'echo "ollama version is 0.5.7"');
    const d = await byId('ollama').detect(f.bin);
    assert.equal(d.version, '0.5.7');
    assert.equal(d.ready, true);
    assert.deepEqual(d.models, [{ id: 'tiny:1b', label: 'tiny:1b · 1B' }]);
    assert.equal(d.recommended.model, 'tiny:1b');
    const r = await byId('ollama').run(f.bin, { system: 'SYSTEM', input: 'INPUT', schema: TEST_SCHEMA, model: '', timeoutMs: 10_000 });
    assert.deepEqual(r.data, { ok: true, model: 'tiny' });
    assert.equal(r.text, '{"ok": true, "model": "tiny"}');
    const chat = seen.find(s => s.url === '/api/chat').body;
    assert.equal(chat.model, 'tiny:1b');
    assert.deepEqual(chat.format, TEST_SCHEMA);
    assert.deepEqual(chat.messages.map(m => m.role), ['system', 'user']);
    assert.ok(chat.options.num_ctx >= 4096);
  } finally {
    delete process.env.OLLAMA_HOST;
    server.close();
  }
});

test('findBin: an override variable wins; otherwise PATH, then the usual install folders', () => {
  const dir = tmp();
  const bin = path.join(dir, 'zz-repoluma-tool');
  fs.writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(findBin(['zz-repoluma-tool'], { PATH: dir, HOME: tmp() }), bin);
  assert.equal(findBin(['zz-repoluma-tool'], { PATH: '', HOME: tmp() }), null);
  const home = tmp();
  fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
  fs.copyFileSync(bin, path.join(home, '.local', 'bin', 'zz-repoluma-tool'));
  fs.chmodSync(path.join(home, '.local', 'bin', 'zz-repoluma-tool'), 0o755);
  assert.equal(findBin(['zz-repoluma-tool'], { PATH: '', HOME: home }), path.join(home, '.local', 'bin', 'zz-repoluma-tool'), 'found without PATH, as from a desktop launcher');
  assert.equal(findBin(['zz-repoluma-tool'], { PATH: dir, ZZ_TOOL: '/elsewhere/tool' }, 'ZZ_TOOL'), '/elsewhere/tool');
});

test('runProcess: timeout, stop and a missing tool', async () => {
  const slow = fakeBin('slow', 'sleep 5');
  await assert.rejects(runProcess(slow.bin, [], { timeoutMs: 300 }), { code: 'TIMEOUT' });
  const c = new AbortController();
  setTimeout(() => c.abort(), 100);
  await assert.rejects(runProcess(slow.bin, [], { timeoutMs: 10_000, signal: c.signal }), { code: 'ABORTED', message: 'Stopped.' });
  await assert.rejects(runProcess('/nonexistent/zz-tool', [], { timeoutMs: 1000 }), { code: 'ENOENT', message: 'zz-tool is not installed.' });
});

test('extractJson finds the JSON in a model answer; choicesInHelp reads flag values', () => {
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('Here:\n```json\n{"a": 2}\n```\nDone.'), { a: 2 });
  assert.deepEqual(extractJson('<think>{"no": 1}</think> The answer is {"a": {"b": "}"}} and more'), { a: { b: '}' } });
  assert.equal(extractJson('no json here'), null);
  assert.equal(stripThinking('<think>x</think>\nAnswer'), 'Answer');
  assert.deepEqual(choicesInHelp('  --effort <e>  How hard to think (low|medium|high)', '--effort'), ['low', 'medium', 'high']);
  assert.deepEqual(choicesInHelp('no such flag', '--effort'), []);
});
