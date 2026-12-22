'use strict';
/**
 * report/testcase_suggestions.md — what the run had to work out by itself, as proposals to complete the testcase file
 * (the testcase file itself is never edited):
 *   - inferred steps        actions the testcase did not spell out (ev.inferred)
 *   - fields not mentioned  form fields filled with test data (fillData / selectData / pickDate) the testcase does not name
 *   - buttons not mentioned buttons found on the screens (checkButtons) the testcase does not name
 * Hand this file to the testcase-reviewer skill (or update the testcase) before the next run.
 */
const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();

function caseText(c) {
  return norm([c.title, c.preconditions, c.testData, c.expected, ...(c.steps || []).flatMap((s) => [s.action, s.data, s.expected])].join(' '));
}

function collect(cases, parsedCases) {
  const byId = new Map(parsedCases.map((c) => [c.id, c]));
  const out = [];
  for (const r of cases) {
    if (!['PASS', 'FAIL', 'BLOCKED'].includes(r.status)) continue;
    const text = caseText(byId.get(r.id) || r);
    const inferred = r.steps.flatMap((s) => (s.inferred || []).map((t) => ({ step: s.no, text: t })));
    const fields = new Map(); const buttons = new Map();
    for (const s of r.steps) {
      for (const e of s.entered || []) {
        const label = String(e).replace(/^\[[^\]]+\]\s*/, '').split(':')[0].trim();
        if (label && label.length > 1 && !text.includes(norm(label)) && !fields.has(norm(label))) fields.set(norm(label), { step: s.no, label, value: String(e).split(':').slice(1).join(':').trim() });
      }
      for (const b of s.buttonsSeen || []) {
        const label = String(b).trim();
        if (label && label.length > 1 && !text.includes(norm(label)) && !buttons.has(norm(label))) buttons.set(norm(label), { step: s.no, label });
      }
    }
    if (inferred.length || fields.size || buttons.size) out.push({ id: r.id, title: r.title, inferred, fields: [...fields.values()], buttons: [...buttons.values()] });
  }
  return out;
}

function suggestionsMd(list, testcaseFile) {
  const cell = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
  const L = ['# Testcase update suggestions', '',
    `_From this run of \`${testcaseFile}\`. The testcase file was not changed — review these and update the testcase`,
    '(or give this file to the testcase-reviewer skill)._', ''];
  if (!list.length) { L.push('Nothing to suggest: every executed step was spelled out in the testcase.'); return L.join('\n'); }
  for (const c of list) {
    L.push(`## ${c.id} — ${c.title}`, '');
    if (c.inferred.length) {
      L.push('**Steps to add / clarify** (worked out from the page during the run):', '', '| Step | Action done |', '|---|---|');
      c.inferred.forEach((x) => L.push(`| ${x.step} | ${cell(x.text)} |`)); L.push('');
    }
    if (c.fields.length) {
      L.push('**Fields filled but not named in the testcase** (add them to the steps / test data):', '', '| Step | Field | Value used |', '|---|---|---|');
      c.fields.forEach((x) => L.push(`| ${x.step} | ${cell(x.label)} | ${cell(x.value)} |`)); L.push('');
    }
    if (c.buttons.length) {
      L.push('**Buttons on the screen not covered by the testcase** (add a check or a testcase if they matter):', '', '| Step | Button |', '|---|---|');
      c.buttons.forEach((x) => L.push(`| ${x.step} | ${cell(x.label)} |`)); L.push('');
    }
  }
  return L.join('\n');
}

module.exports = { collect, suggestionsMd };
