// The AI ASSISTANT page of the Settings dialog: off or on, the AI tool (from those found on this computer), its model
// and effort, automatic document analysis and a connection test. Pure markup; settings.js wires the events.
import { esc } from './model.js';

const READY = { true: ['ok', 'READY'], false: ['bad', 'NOT READY'], null: ['unknown', 'NOT CHECKED'] };
const EFFORT_HINT = { minimal: 'Least thinking, fastest', low: 'Fast answers', medium: 'Balanced', high: 'Deeper thinking', xhigh: 'Very deep thinking', max: 'Deepest thinking, slowest' };
const NAMES = 'Claude Code (claude), Codex (codex), Antigravity (agy), Gemini CLI (gemini), Ollama (ollama) and Jev (jev)';

export function aiSectionHtml(ai, { loading = false, test = null, testing = false, custom = false } = {}) {
  if (!ai) return '<p class="set-note"><i class="spinner"></i> Reading the AI settings…</p>';
  const on = ai.enabled;
  const tools = ai.providers || [];
  const current = tools.find(t => t.id === ai.provider) || null;
  const toggle = `<div class="ai-head"><div class="seg ai-onoff" role="radiogroup" aria-label="AI assistant"><button role="radio" data-ai-on="0" aria-checked="${!on}">OFF</button><button role="radio" data-ai-on="1" aria-checked="${on}">ON</button></div>
    <p class="set-note">${on ? 'RepoLuma asks the AI tool you choose below, with your own sign-in on this computer. It sends only the document, file or model you analyze or explain. The tool gets no permission to run commands or change files.'
      : 'Off: RepoLuma sends nothing to any AI. Everything else works. Turn it on to get summaries, questions and related sections for documents, and EXPLAIN for files, folders and data models.'}</p></div>`;
  if (!on && loading) return `${toggle}<p class="set-note"><i class="spinner"></i> Looking for AI tools on this computer…</p>`;
  if (!on) return `${toggle}<p class="set-note ai-works">Works with ${NAMES}, when they are installed on this computer. If more than one is found, you choose which one to use, with its model and effort.</p>`;
  if (loading && !tools.length) return `${toggle}<p class="set-note"><i class="spinner"></i> Looking for AI tools on this computer…</p>`;
  if (!tools.length) {
    return `${toggle}<p class="warn ai-none">No AI tool was found. RepoLuma works with ${NAMES}. Install one, sign in, then press FIND TOOLS AGAIN.</p>
      <div class="ai-actions"><button data-ai-act="refresh">${loading ? '<i class="spinner"></i> LOOKING…' : 'FIND TOOLS AGAIN'}</button></div>`;
  }
  const cards = tools.map(t => {
    const [cls, word] = READY[String(t.ready)] || READY.null;
    return `<button class="ai-tool" role="radio" data-ai-tool="${esc(t.id)}" aria-checked="${t.id === ai.provider}" title="${esc(t.path)}">
      <span class="ai-tool-head"><b>${esc(t.label)}</b><span class="ai-ready ${cls}">${word}</span></span>
      <small>${esc(t.vendor)}${t.version ? ` · v${esc(t.version)}` : ''}${t.local ? ' · runs on this computer' : ''}</small>${t.note ? `<em>${esc(t.note)}</em>` : ''}</button>`;
  }).join('');
  let details = '';
  if (current) {
    const model = ai.model?.[current.id] ?? current.recommended?.model ?? '';
    const known = current.models.some(m => m.id === model);
    const showCustom = custom || !known;
    const options = current.models.map(m => `<option value="${esc(m.id)}"${m.id === model && !showCustom ? ' selected' : ''}>${esc(m.label)}</option>`).join('');
    const info = current.models.find(m => m.id === model);
    const efforts = (info?.efforts?.length ? info.efforts : current.efforts) || [];
    const saved = ai.effort?.[current.id] ?? current.recommended?.effort ?? '';
    const effort = efforts.includes(saved) ? saved : '';
    const effortHtml = efforts.length
      ? `<div class="seg ai-efforts" role="radiogroup" aria-label="Effort"><button role="radio" data-ai-effort="" aria-checked="${!effort}" title="The tool's own setting${info?.defaultEffort ? ` (${esc(info.defaultEffort)})` : ''}">DEFAULT</button>${efforts.map(e => `<button role="radio" data-ai-effort="${esc(e)}" aria-checked="${effort === e}" title="${esc(EFFORT_HINT[e] || e)}">${esc(e.toUpperCase())}</button>`).join('')}</div>`
      : `<span class="muted small">${current.canWrite ? 'This tool has no effort setting.' : 'Not used by this tool.'}</span>`;
    details = `<div class="ai-grid">
        <label class="ai-model"><span>MODEL</span><select data-ai-model aria-label="Model">${options}<option value="__other"${showCustom ? ' selected' : ''}>Other…</option></select></label>
        ${showCustom ? `<label class="ai-custom"><span>MODEL NAME</span><input type="text" data-ai-custom value="${esc(known ? '' : model)}" placeholder="exact model name, then Enter" spellcheck="false" autocomplete="off"></label>` : ''}
        <div class="ai-effort"><span>EFFORT</span>${effortHtml}</div>
      </div>
      ${current.local ? '<p class="set-note warn-text">Local models run on this computer\'s processor. Answers can take some minutes, and they are simpler than the answers of online tools.</p>' : ''}
      ${!current.canWrite ? `<p class="set-note warn-text">${esc(current.label)} rates text but does not write it. Each section of a document gets a status (clear, open or risk) and one question to look at. EXPLAIN is not available.</p>` : ''}
      ${current.ready === false ? `<p class="set-note warn-text">This tool is not ready: ${esc(current.note || 'sign in first')}.</p>` : ''}
      <label class="set-check"><input type="checkbox" data-ai-auto${ai.autoAnalyze ? ' checked' : ''}> Analyze a document automatically the first time it opens</label>
      <div class="ai-actions"><button data-ai-act="test"${testing ? ' disabled' : ''}>${testing ? '<i class="spinner"></i> TESTING…' : 'TEST CONNECTION'}</button><button data-ai-act="refresh"${loading ? ' disabled' : ''}>${loading ? '<i class="spinner"></i> LOOKING…' : 'FIND TOOLS AGAIN'}</button>
        ${test ? `<span class="ai-test ${test.ok ? 'ok' : 'bad'}" role="status">${test.ok ? `✓ ${esc(test.by)} answered in ${(test.ms / 1000).toFixed(1)} s${test.model && !['unknown', 'default'].includes(test.model) ? ` · ${esc(test.model)}` : ''}` : `✕ ${esc(test.error)}`}</span>` : ''}</div>`;
  }
  return `${toggle}<h4 class="ai-sub">AI TOOL</h4><div class="ai-tools" role="radiogroup" aria-label="AI tool">${cards}</div>${details}`;
}
