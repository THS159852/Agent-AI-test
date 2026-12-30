#!/usr/bin/env node
'use strict';
/**
 * Check the bug reports (bug/case_XX_<ID>/bug_N…/bug_<ID>.txt) before handing them to the user / logging them on Backlog.
 * Run it AFTER the AI rewrite of the generated texts (SKILL.md 5j, "Bug report rules").
 *
 *   node scripts/check-bug-reports.js --testcase <testcase file>        all bug folders next to the testcase file
 *   node scripts/check-bug-reports.js --dir <bug folder | case folder>   only these
 *   options: --ids "SCR,MSG,CHG,API,OQ"   ID prefixes of THIS project's documents (default: these examples)
 *            --placeholders "D[1-9],LG[0-9]+"  internal script labels that must not reach the ticket (default: examples)
 *            --json                       machine-readable output
 *
 * Errors (exit 1): document IDs outside quotes, script labels / {RUN}, title not "[Bug][screen][function][platform] summary"
 * (or still "Not as expected" / "(actual: …)"), retest TICKET ≠ the bug_1 title, image missing in the folder / not in
 * ATTACHMENTS, bug.json title ≠ txt title, testcase ID in the ticket text, the retest checklist in the ticket text.
 * Warnings: 期待結果 not "<result>, when <user action>." (After the fix: prefix, starts with When, no trigger, step wording,
 * copied expected block), retest_checklist.md missing, 発生内容 longer than 2 lines or with an "Expected:" line, a
 * "Note for QC" line left (delete before logging), an ID inside quotes (allowed only for a value the API really returned — explain
 * it in words next to it), a bug whose case is no longer NG in the latest run (fixed since → do not log), bug marked invalid.
 */
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const list = (v, d) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : d);
const ID_PREFIX = list(val('--ids'), ['SCR', 'MSG', 'CHG', 'API', 'OQ']);
const PLACEHOLDERS = list(val('--placeholders'), ['D[1-9]', 'LG[0-9]+']);
const ID_RE = new RegExp(`\\b(?:${ID_PREFIX.join('|')})-\\d[\\w-]*|\\bPRD\\s+F-\\d`, 'g');
const PH_RE = new RegExp(`\\b(?:${PLACEHOLDERS.join('|')})\\b|\\{RUN\\}`, 'g');
const TITLE_RE = /^\[Bug\](\[[^\][]+\]){2,3} \S/;

function usage() { console.log('Usage: node scripts/check-bug-reports.js --testcase <file> | --dir <bug or case folder> [--ids SCR,MSG] [--placeholders D[1-9]] [--json]'); process.exit(2); }

// ---------------------------------------------------------------- bug txt files
function bugTxts(root) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > 4 || !fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/^bug_.+\.txt$/i.test(e.name) && /^bug_\d+/.test(path.basename(d))) out.push(p);
    }
  };
  walk(root, 0);
  return out.sort();
}

function sections(text) {
  const L = text.split(/\r?\n/); const at = (re) => L.findIndex((x) => re.test(x));
  const block = (re) => { const i = at(re); if (i < 0) return []; const out = []; for (let j = i + 1; j < L.length && !/^=+ |^#{1,3} /.test(L[j]); j++) out.push(L[j]); return out; };
  const next = (re) => { const i = at(re); return i >= 0 ? (L.slice(i + 1).find((x) => x.trim()) || '').trim() : ''; };
  return { L, title: next(/^=+ TITLE/), ticket: next(/^=+ TICKET/), occurred: block(/^### 発生内容/), attachments: block(/^=+ ATTACHMENTS/).map((x) => x.replace(/\s+\(video.*$/, '').trim()).filter(Boolean),
    // the text that goes to Backlog: everything before ATTACHMENTS / INTERNAL, without the marker lines
    ticketText: L.slice(0, Math.max(0, at(/^=+ ATTACHMENTS/)) || L.length).filter((x) => !/^=+ /.test(x)).join('\n') };
}

/** Latest run of the testcase file → Map(case id → status). */
function latestStatuses(testcaseFile) {
  if (!testcaseFile) return null;
  try {
    const runs = require('../lib/run-history').previousRuns(testcaseFile).filter((r) => r.complete);
    if (!runs.length) return null;
    const m = new Map();
    for (const r of runs.slice().reverse()) for (const c of r.data.cases || []) if (c.executed !== false && ['PASS', 'FAIL', 'BLOCKED'].includes(c.status) && !c.keptFrom) m.set(c.id, { status: c.status, run: r.name });
    return m;
  } catch (_) { return null; }
}

function check(file, ctx) {
  const text = fs.readFileSync(file, 'utf8'); const dir = path.dirname(file); const s = sections(text);
  const errors = []; const warnings = [];
  const id = path.basename(file).replace(/^bug_|\.txt$/g, '');
  const retest = /_retest$/.test(path.basename(dir));
  let bj = {}; try { bj = JSON.parse(fs.readFileSync(path.join(dir, 'bug.json'), 'utf8')); } catch (_) { /* none */ }
  if (bj.invalid) warnings.push(`marked invalid (${bj.invalidReason || 'script error'}) — not a product bug, do not log`);
  if (bj.fixed) warnings.push(`fixed since (${bj.fixedIn || ''}) — do not log`);

  // IDs and labels in the text that goes to Backlog (quoted values are data: warning only)
  const body = s.ticketText;
  const outside = body.split(/("[^"\n]*"|「[^」\n]*」)/).filter((_, i) => i % 2 === 0).join(' ');
  const inside = body.split(/("[^"\n]*"|「[^」\n]*」)/).filter((_, i) => i % 2 === 1).join(' ');
  const ids = [...new Set(outside.match(ID_RE) || [])]; const qids = [...new Set(inside.match(ID_RE) || [])];
  if (ids.length) errors.push(`document IDs in the ticket text: ${ids.join(', ')} → write the screen / field / message text / API path instead`);
  if (qids.length) warnings.push(`ID inside quotes: ${qids.join(', ')} → keep only if the API really returned / sent it, and explain it in words next to it`);
  const ph = [...new Set(body.match(PH_RE) || [])];
  if (ph.length) errors.push(`script labels / placeholders: ${ph.join(', ')} → write the real record (e.g. the material code of that run) or describe it`);
  const imgNames = new Set((body.match(/!\[image\]\[([^\]]+)\]/g) || []).map((x) => x.slice(9, -1)));
  const idInText = body.replace(/!\[image\]\[[^\]]+\]/g, '').replace(/[\w.-]+\.(png|jpe?g|gif|webm|json|csv|txt)\b/gi, '');
  if (id && new RegExp(`(^|[^\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w-]|$)`).test(idInText)) errors.push(`testcase ID ${id} in the ticket text (only in attachment file names)`);

  // retest checklist lives in the bug folder, never in the ticket
  if (/Check when retesting/i.test(body) || /^\s*-\s*\[(FE|API|DB|AWS|Email)\]/m.test(body) || /←\s*NG/.test(body)) errors.push('retest checklist ([FE] / [API] … lines, ← NG) in the ticket text → it belongs in retest_checklist.md only');
  if (!retest && !fs.existsSync(path.join(dir, 'retest_checklist.md'))) warnings.push('retest_checklist.md missing in the bug folder (written by the run; older bugs: run the case again or write it from the testcase)');
  const fix = (s.L.slice(s.L.findIndex((x) => /^### 期待結果/.test(x)) + 1).find((x) => x.trim()) || '');
  if (!retest && fix) {
    // user rule: '<what is shown / happens>, when <user action>.' — result first, trigger last, no 'After the fix:'
    if (/^After the fix\b/i.test(fix)) warnings.push('期待結果 starts with "After the fix:" → drop it: "<what is shown / happens>, when <user action>."');
    else if (/^When\b/i.test(fix)) warnings.push('期待結果 starts with the trigger ("When …,") → put the expected result first, the trigger last: "<result>, when <user action>."');
    else if (!/,\s*when\b/i.test(fix)) warnings.push('期待結果 has no trigger → end with ", when <user action>." (e.g. ", when [Save] is clicked.")');
    if (/\bat step \d|\b(FE|BE)\s*:\s*-|(\s-\s.*){2,}/.test(fix)) warnings.push('期待結果 has step wording or a copied expected block → one or two plain sentences of the normal behaviour');
  }
  // title / ticket
  const title = retest ? s.ticket : s.title;
  if (!retest) {
    if (!TITLE_RE.test(s.title)) errors.push(`title format: "${s.title.slice(0, 90)}" → [Bug][<screen>][<function>][<device> - <OS> - <browser>] <summary>`);
    if (/not as expected|\(actual:/i.test(s.title)) errors.push('title summary is the machine text ("Not as expected" / "(actual: …)") → one plain sentence');
    if (bj.autoTitle && bj.autoTitle.trim() === s.title) warnings.push('still the generated text (title / 発生内容 not rewritten yet) → rewrite in plain English: one sentence of what is wrong, as the user sees it');
    if (bj.title && bj.title.trim() !== s.title) errors.push('bug.json "title" differs from the TITLE in the txt → update bug.json to the same text');
    const occ = s.occurred.filter((x) => x.trim() && !/^\s*\*\*.*\*\*\s*$|^!\[image\]|^\(no screenshot\)/.test(x));
    const qcNote = occ.filter((x) => /^\s*\**\s*Note for QC\b/i.test(x));
    if (qcNote.length) warnings.push('"Note for QC" line in 発生内容 → for the tester only: delete it before logging on Backlog');
    if (occ.length - qcNote.length > 3) warnings.push(`発生内容 has ${occ.length - qcNote.length} text lines → 2 lines: Occurred in / what is wrong (+ Please check: only when the place to look is not obvious)`);
    if (occ.some((x) => /^Expected:/i.test(x.trim()))) warnings.push('発生内容 has an "Expected:" line → remove it (期待結果 says it)');
  } else {
    const caseDir = path.dirname(dir);
    const first = fs.readdirSync(caseDir).filter((n) => /^bug_\d+$/.test(n)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))[0];
    let firstTitle = '';
    try { firstTitle = sections(fs.readFileSync(path.join(caseDir, first, path.basename(file)), 'utf8')).title; } catch (_) { /* none */ }
    if (firstTitle && title !== firstTitle) errors.push(`TICKET line ≠ the title logged at ${first} → copy the ${first} title`);
  }
  // images
  const files = new Set(fs.readdirSync(dir));
  for (const n of imgNames) {
    if (!files.has(n)) errors.push(`image "${n}" is not in the folder`);
    if (!s.attachments.includes(n)) errors.push(`image "${n}" is not in the ATTACHMENTS list`);
  }
  // still NG in the latest run?
  if (ctx.latest && !retest && bj.testcase && !bj.fixed) {
    const st = ctx.latest.get(bj.testcase);
    if (st && st.status !== 'FAIL') warnings.push(`${bj.testcase} is ${st.status} in the latest run ${st.run} — fixed since? do not log it as a new bug`);
  }
  return { file, title, errors, warnings };
}

function main() {
  const tc = val('--testcase'); const dirArg = val('--dir');
  if (!tc && !dirArg) usage();
  const root = dirArg ? path.resolve(dirArg) : path.join(path.dirname(path.resolve(tc)), 'bug');
  const files = bugTxts(root);
  const ctx = { latest: latestStatuses(tc && path.resolve(tc)) };
  const res = files.map((f) => check(f, ctx));
  if (argv.includes('--json')) { console.log(JSON.stringify(res, null, 2)); process.exit(res.some((r) => r.errors.length) ? 1 : 0); }
  if (!files.length) { console.log(`No bug reports under ${root}`); return; }
  let e = 0; let w = 0;
  for (const r of res) {
    const rel = path.relative(process.cwd(), r.file);
    if (!r.errors.length && !r.warnings.length) { console.log(`✅ ${rel}`); continue; }
    console.log(`${r.errors.length ? '❌' : '⚠️ '} ${rel}`);
    r.errors.forEach((x) => console.log(`   ❌ ${x}`)); r.warnings.forEach((x) => console.log(`   ⚠️  ${x}`));
    e += r.errors.length; w += r.warnings.length;
  }
  console.log(`\n${files.length} bug report(s): ${e} error(s), ${w} warning(s)`);
  process.exit(e ? 1 : 0);
}

if (require.main === module) main();
module.exports = { check, bugTxts, sections };
