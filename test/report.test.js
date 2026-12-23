const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../src/parse');
const { decisionsReport } = require('../src/report');

const { nodes } = parse('# Plan\nintro\n## Goals\ng\n### Sub\ns\n## Risks\nr\n## Quiet\nq\n', 'plan.md');
const state = {
  nodes: {
    goals: { summary: 'What we want.', status: 'open', reviewed: false, questions: [
      { id: 'a', text: 'Who owns it?', why: 'Someone must.', kind: 'decision', done: true, answer: 'Asha\nwith backup Ravi' },
      { id: 'b', text: 'When?', why: '', kind: 'gap', done: false, answer: '' },
    ] },
    'goals/sub': { summary: '', status: 'clear', reviewed: true, questions: [] },
    risks: { summary: 'Things that break.', status: 'risk', reviewed: false, questions: [] },
  },
  links: [],
  orphans: { old: { title: 'Old part', questions: [{ id: 'c', text: 'Kept?', kind: 'clarify', done: true, answer: 'yes' }] } },
};

test('the report lists sections with questions, answers, review flags and orphans', () => {
  const md = decisionsReport(nodes, state, { fileName: 'plan.md', now: new Date(2026, 9, 14, 9, 30) });
  assert.match(md, /^# Decisions: Plan\n\nSource: plan.md · Exported 2026-10-14 09:30\n/);
  assert.match(md, /1 of 2 questions answered · 2 of 5 sections done/);
  assert.match(md, /## Goals\n\nStatus: In progress\n\n> What we want.\n\n- \[x\] \*\*decision\*\*: Who owns it\?\n  - Why: Someone must.\n  - Answer: Asha\n    with backup Ravi\n- \[ \] \*\*gap\*\*: When\?\n/);
  assert.match(md, /## Goals › Sub\n\nStatus: Done · reviewed\n/);
  assert.match(md, /## Risks\n\nStatus: Done\n\n> Things that break.\n/);
  assert(!md.includes('## Quiet'), 'sections without analysis are left out');
  assert.match(md, /## Answers from removed sections\n\n### Old part\n\n- \[x\] \*\*clarify\*\*: Kept\?\n  - Answer: yes\n$/);
  assert(!/\n{3,}/.test(md));
});

test('an unanalyzed document still gives a valid short report', () => {
  const md = decisionsReport(nodes, null, { fileName: 'plan.md', now: new Date(1970, 0, 1, 0, 0) });
  assert.equal(md, '# Decisions: Plan\n\nSource: plan.md · Exported 1970-01-01 00:00\n\n0 of 0 questions answered · 0 of 5 sections done\n');
});
