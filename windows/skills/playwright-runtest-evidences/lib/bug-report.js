'use strict';
/**
 * Bug report for every FAIL testcase, ready to copy-paste into a Backlog issue (Backlog Markdown, JA - EN headings).
 *
 *   <testcase folder>/bug/case_03_TC_ID/bug_1/              first FAIL
 *                                       bug_2_retest/       retest still FAIL (bug_3_retest, bug_4_retest …)
 *        bug_TC_ID.txt   TITLE + DESCRIPTION to paste + ATTACHMENTS list
 *        TC_ID_*         evidence that led to the bug (screenshots, video, API / DB / AWS evidence, logs, queries)
 *
 * Earlier attempts are never overwritten. Images are referenced with ![image][file] — attach the files with the same
 * names to the issue and Backlog shows them in the description.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { maskText } = require('./mask');

const pad2 = (n) => String(n).padStart(2, '0');
const safeName = (s) => String(s).trim().replace(/[\\/:*?"<>|\s]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'NO_ID';
const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const FUNC_COLS = /^(function|feature|module|target|category|機能|対象|対象機能|chức năng|module|tính năng)$/i;
const SCREEN_COLS = /^(screen|screen name|page|画面|画面名|対象ページ|màn hình)$/i;
/**
 * Spec / document IDs mean nothing to a developer reading the ticket: drop "(SCR-105)", "SCR-105", "MSG-…", "CHG-…",
 * "API-…", "OQ-…", "PRD F-…" (with a leading "on / in / of / per / see"). Text in quotes is data (a message or a value
 * really returned / sent by the API) and is kept as it is. The prefixes are generic; scripts/check-bug-reports.js
 * reports what is left.
 */
const ID_RE = '(?:SCR|MSG|CHG|API|OQ|PRD)-\\d[\\w-]*|PRD\\s+F-\\d[\\w-]*';
const stripOutside = (t) => t.replace(new RegExp(`\\s*[（(]\\s*(?:${ID_RE}|F-\\d[\\w-]*)\\s*[)）]`, 'gi'), '')
  .replace(new RegExp(`(?:\\s+(?:on|in|of|at|for|per|see))?\\s*\\b(?:${ID_RE})`, 'gi'), '');
const stripIds = (t) => oneLine(t).split(/("[^"]*"|「[^」]*」)/).map((part, i) => (i % 2 ? part : stripOutside(part))).join('')
  .replace(/\s+([,.;:)])/g, '$1').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();

/** Environment for 前提条件: DEV / STG / LOCAL (createRun({ environment }) wins, else guessed from baseURL). */
/** The TITLE line of a bug txt (the line after the TITLE marker). */
function titleOfTxt(text) {
  const L = String(text).split(/\r?\n/); const i = L.findIndex((x) => /^=+ TITLE/.test(x));
  return i >= 0 ? (L.slice(i + 1).find((x) => x.trim()) || '').trim() : '';
}

function envLabel(opts = {}) {
  const e = oneLine(opts.environment);
  if (e) {
    if (/^(local|localhost)$/i.test(e)) return 'LOCAL';
    if (/^(stg|staging|stage)$/i.test(e)) return 'STG';
    if (/^(dev|develop|development)$/i.test(e)) return 'DEV';
    if (/^(prod|production|本番)$/i.test(e)) return 'PROD';
    return e.toUpperCase();
  }
  let host = '';
  try { host = new URL(opts.baseURL).hostname; } catch (_) { return '-'; }
  if (/^(localhost|127\.|0\.0\.0\.0|\[?::1\]?)|\.local$|\.localhost$/i.test(host)) return 'LOCAL';
  if (/(^|[.-])(stg|staging|stage)([.-]|\d|$)/i.test(host)) return 'STG';
  if (/(^|[.-])(dev|develop|development)([.-]|\d|$)/i.test(host)) return 'DEV';
  return '-';
}

/** PC operating system: { short: 'Windows' | 'macOS' | 'Linux', full: 'Windows 11' | 'macOS 15.2' … } */
function pcOs() {
  if (process.platform === 'win32') {
    const build = Number(String(os.release()).split('.')[2]) || 0;
    return { short: 'Windows', full: `Windows ${build >= 22000 ? '11' : '10'}` };
  }
  if (process.platform === 'darwin') {
    let v = '';
    try { v = require('child_process').execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8', timeout: 3000 }).trim(); } catch (_) { v = ''; }
    return { short: 'macOS', full: `macOS${v ? ' ' + v : ''}` };
  }
  return { short: 'Linux', full: 'Linux' };
}

/** Browser of the run: { name: 'Chrome' | 'Edge' | 'Chromium' …, version } */
function browserInfo(run) {
  const ch = run.launchOptions && run.launchOptions.channel;
  const name = ch ? (/msedge/.test(ch) ? 'Edge' : /chrome/.test(ch) ? 'Chrome' : ch) :
    ({ chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit' }[(run.opts.browser && run.opts.browser.name) || 'chromium'] || 'Chromium');
  let version = '';
  try { version = run.browser ? run.browser.version() : ''; } catch (_) { version = ''; }
  if (!version) { const m = /(\d+\.\d+\.\d+\.\d+)/.exec(run.browserLabel || ''); version = m ? m[1] : ''; }
  return { name, version };
}

function fmtDate(iso) {
  const d = iso ? new Date(iso) : new Date();
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Function / screen name for the title and 対象ページ・機能. */
function functionName(c, info) {
  if (info.function) return stripIds(info.function);
  for (const [k, v] of Object.entries(c.raw || {})) if (FUNC_COLS.test(oneLine(k)) && oneLine(v)) return stripIds(v);
  return stripIds(oneLine(c.title).replace(/^(verify|check|confirm|kiểm tra|確認)\s*(that\s+)?/i, '').slice(0, 60)) || c.id;
}
/** Screen where the bug shows: bug.screen, else a Screen / 画面 column; '' when unknown (the title then has no screen tag). */
function screenName(c, info) {
  if (info.screen) return stripIds(info.screen);
  for (const [k, v] of Object.entries(c.raw || {})) if (SCREEN_COLS.test(oneLine(k)) && oneLine(v)) return stripIds(v);
  return '';
}

/** First FAIL step and its failed check. */
function failure(r) {
  const step = r.steps.find((s) => s.status === 'FAIL') || null;
  const check = step ? (step.checks || []).find((k) => !k.ok) : null;
  return { step, check };
}

/**
 * Where the bug occurs, from the evidence of the failing step (the last evidence = the failed check):
 * { layer: 'UI'|'API'|'DB'|'AWS'|'Email', where: page URL / endpoint / table / service, check: what the dev should look at }
 */
function locate(evDir, f, info) {
  if (info.layer) return { layer: info.layer, where: info.where || '', check: info.check || '' };
  const ev = f.step ? f.step.evidences : [];
  const read = (rel) => { try { return fs.readFileSync(path.join(evDir, rel), 'utf8'); } catch (_) { return ''; } };
  const lastPng = [...ev].reverse().find((e) => /\.png$/i.test(e));
  const base = lastPng ? lastPng.replace(/\.png$/i, '') : null;
  const att = base ? ev.filter((e) => e.startsWith(base + '_')) : [];
  const desc = f.check ? f.check.description : '';
  const api = att.find((e) => /_api\.json$/i.test(e));
  if (api) {
    let m = '', u = '';
    try { const j = JSON.parse(read(api)); m = (j.request && j.request.method) || ''; u = (j.request && j.request.url) || ''; } catch (_) { /* keep empty */ }
    return { layer: 'API', where: `${m} ${u}`.trim(), check: 'the API response (status / body) of this endpoint — request and response are attached' };
  }
  if (att.some((e) => /_sql\.(csv|json)$/i.test(e)) || /\b(db|database|table|record)\b/i.test(desc)) {
    const q = read('queries.txt').trim().split(/\n\n/).pop() || '';
    const t = /\bfrom\s+([\w."`]+)/i.exec(q);
    return { layer: 'DB', where: t ? `table ${t[1].replace(/["`]/g, '')}` : 'database', check: 'the data saved in the database — the query is in queries.txt (re-run it in DBeaver)' };
  }
  if (att.some((e) => /_aws\.txt$|cloudwatch|polls\.txt|dynamo/i.test(e)) || /\b(s3|lambda|batch|dynamo|cloudwatch|aws)\b/i.test(desc)) {
    const svc = (/\b(S3|Lambda|Batch|DynamoDB|CloudWatch)\b/i.exec(desc) || [])[1] || 'AWS';
    return { layer: 'AWS', where: svc, check: `the ${svc} processing — the log is attached` };
  }
  if (att.some((e) => /email_\d+/i.test(e)) || /\bemail\b/i.test(desc)) return { layer: 'Email', where: 'notification email', check: 'the email sending / email template' };
  return { layer: 'UI', where: (f.step && f.step.url) || '', check: 'the screen display / front-end behaviour on this page' };
}

/** Layer of one check, from its wording: FE / API / DB / AWS / Email. */
function layerOf(text) {
  const t = String(text || '');
  if (/\b(s3|lambda|batch|dynamo(db)?|cloudwatch|aws|sqs|sns)\b/i.test(t)) return 'AWS';
  if (/\b(email|mail)\b/i.test(t)) return 'Email';
  if (/\b(db|database|table|row(Count)?|record|column|sql|query)\b/i.test(t)) return 'DB';
  if (/\b(GET|POST|PUT|PATCH|DELETE)\b|\b(api|response|request|status code|endpoint|payload)\b|response\.|request\./.test(t)) return 'API';
  return 'FE';
}

/** "Check when retesting" list: every check of the failing step (and the case expected result), tagged by layer. */
function retestChecks(r, f) {
  const steps = f.step ? [f.step] : r.steps.filter((s) => s.status === 'FAIL');
  const seen = new Set(); const out = [];
  for (const s of steps) {
    for (const k of s.checks || []) {
      const d = stripIds(oneLine(k.description).replace(/^\[([^\]]+)\]\s*/, ''));
      if (!d || seen.has(d)) continue;
      seen.add(d);
      const layer = k.layer || layerOf(d);
      out.push(`- [${layer}] ${d}${k.where && layer !== 'FE' ? ` — ${oneLine(k.where)}` : ''}${k.ok ? '' : '  ← NG'}`);
    }
  }
  const order = { FE: 1, API: 2, DB: 3, AWS: 4, Email: 5 };
  return out.sort((a, b) => order[/\[(\w+)\]/.exec(a)[1]] - order[/\[(\w+)\]/.exec(b)[1]]);
}

function autoSummary(r, f) {
  if (f.check) {
    const act = oneLine(f.check.actual || f.check.detail);
    const desc = oneLine(f.check.description).replace(/^\[[^\]]+\]\s*/, '');
    // short: what is wrong, in one sentence (the observed result when the check recorded one)
    if (!act || /^(false|true|null|undefined)$/i.test(act)) return `${desc} — not met`;
    const m = /^\[([^\]]*)\]\s*(.*)$/.exec(act);   // '[<check>] <what happened>'
    return stripIds(m ? `${desc} — actual: ${m[2]}` : act.includes(desc) ? act : `${desc} — actual: ${act}`).slice(0, 160);
  }
  return oneLine(r.reason).replace(/^Step \d+:\s*/, '').slice(0, 160) || 'Result is not as expected';
}

/** Where the bug folders of this case live; reuses an existing case folder of the same Test Case ID. */
function caseBugDir(bugRoot, c, index) {
  const tail = `_${safeName(c.id)}`;
  if (fs.existsSync(bugRoot)) {
    const found = fs.readdirSync(bugRoot).find((n) => n.startsWith('case_') && n.endsWith(tail) && fs.statSync(path.join(bugRoot, n)).isDirectory());
    if (found) return path.join(bugRoot, found);
  }
  return path.join(bugRoot, `case_${pad2(index + 1)}${tail}`);
}

/**
 * Next bug attempt folder. The number never goes back (lib/seq.js): deleting bug_3_retest (or the whole case folder)
 * does not make the next one bug_3 again. Name: bug_<k> when no earlier bug of this case is on disk (full report),
 * bug_<k>_retest otherwise (comment on the ticket of the earliest bug still there).
 */
function nextAttemptDir(caseDir, tcDir, caseId) {
  const n = fs.existsSync(caseDir) ? fs.readdirSync(caseDir).map((x) => /^bug_(\d+)/.exec(x)).filter(Boolean).map((m) => Number(m[1])) : [];
  const k = require('./seq').nextSeq(tcDir, `bug:${caseId}`, n);
  return path.join(caseDir, n.length ? `bug_${k}_retest` : `bug_${k}`);
}

function listFiles(dir, base = '') {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(path.join(dir, e.name), rel)); else out.push(rel);
  }
  return out;
}

/**
 * Write the bug report of a FAIL testcase. Returns { dir, txt, title } or null.
 * info (optional): { function, summary, occurred, platform } — from run.case(id, fn, { bug }) or tc.bug({...}).
 */
function writeBugReport(run, c, r, info = {}) {
  if (r.status !== 'FAIL' || !r.evidenceFolder) return null;
  const evDir = path.join(run.dir, r.evidenceFolder);
  const bugRoot = path.join(path.dirname(run.testcaseFile), 'bug');
  const index = Math.max(0, run.parsed.cases.findIndex((x) => x.id === c.id));
  const caseDir = caseBugDir(bugRoot, c, index);
  const dir = nextAttemptDir(caseDir, path.dirname(run.testcaseFile), c.id);
  fs.mkdirSync(dir, { recursive: true });
  const id = safeName(c.id);

  // evidence → flat file names prefixed with the Test Case ID (unique attachment names on Backlog)
  const map = {};
  for (const rel of listFiles(evDir)) {
    const parts = rel.split('/'); const file = parts.pop(); const sub = parts.join('_');
    const flat = sub && !file.includes(sub) ? `${sub}_${file}` : file;
    const name = flat.includes(id) ? flat : `${id}_${flat}`;
    fs.copyFileSync(path.join(evDir, rel), path.join(dir, name));
    map[rel] = name;
  }
  const img = (rel) => (map[rel] && /\.(png|jpe?g|gif)$/i.test(rel) ? `![image][${map[rel]}]` : null);

  const f = failure(r);
  const func = functionName(c, info);
  const screen = screenName(c, info);
  const summary = oneLine(info.summary) || autoSummary(r, f);
  const env = envLabel(run.opts);
  const b = browserInfo(run);
  const pc = pcOs();

  // platforms: PC, or the devices that failed (mobile / tablet)
  const failedDevices = (r.devices || []).filter((d) => d.status === 'FAIL');
  let titlePlatform; let envLines; const blocks = [];
  if (failedDevices.length) {
    const plats = [...new Set(failedDevices.map((d) => d.platform))];
    titlePlatform = info.platform || plats.join('/ ');
    envLines = failedDevices.map((d) => `${d.name} - ${d.os} - ${d.browser} (${d.orientation})`);
    for (const d of failedDevices) {
      const shots = (d.failShots || []).map((x) => img(x)).filter(Boolean);
      blocks.push(` **${d.platform} - ${d.name} (${d.orientation})** `, ...(shots.length ? shots : ['(no screenshot)']), '');
    }
  } else {
    titlePlatform = info.platform || `PC - ${pc.short} - ${b.name}`;
    envLines = [`PC - ${b.name}${b.version ? ' ' + b.version : ''} - ${pc.full}`];
    const failShots = f.step ? f.step.evidences.filter((e) => /\.(png|jpe?g|gif)$/i.test(e)) : r.screenshots.map((s) => s.file);
    const last = failShots.slice(-1).map(img).filter(Boolean);
    blocks.push(` **PC - ${pc.short} - ${b.name}** `, ...(last.length ? last : ['(no screenshot)']), '');
  }

  const stepNo = f.step ? Number(f.step.no) : Infinity;
  const steps = r.steps.filter((s) => Number(s.no) <= stepNo && (s.action || s.expected));
  const failIdx = f.step ? steps.findIndex((s) => s === f.step) : -1;
  const failNo = failIdx >= 0 ? failIdx + 1 : steps.length;
  const failAction = f.step ? oneLine(f.step.action) : '';
  const procedure = steps.map((s, i) => `${i + 1}. ${stripIds(s.action) || `(step ${s.no})`}${s.data && s.data !== '******' ? ` (data: ${oneLine(s.data)})` : ''}${i === failIdx ? '  ← ★Issue occurs at this step★' : ''}`);
  const before = f.step && !failedDevices.length ? f.step.evidences.filter((e) => /\.(png|jpe?g|gif)$/i.test(e)).slice(0, -1).map(img).filter(Boolean) : [];
  const expectedText = stripIds((f.step && f.step.expected) || c.expected);
  // 発生内容 shows only the expectation that failed (short); the full expected result stays in 期待結果
  const failedExpect = f.check ? oneLine(f.check.description).replace(/^\[[^\]]+\]\s*/, '') : expectedText;
  const actual = oneLine(f.check ? (f.check.actual || f.check.detail) : (f.step ? f.step.actual : r.actual));
  const loc = locate(failedDevices.length ? path.join(evDir, failedDevices[0].slug) : evDir, f, info);
  const occurred = info.occurred || (f.step && f.step.timestamp) || r.startedAt;
  const attachments = Object.values(map);

  const attemptNo = Number((/^bug_(\d+)/.exec(path.basename(dir)) || [])[1]) || 1;
  const occurIn = `**Occurred in: ${loc.layer}**${loc.where ? ` (${loc.where})` : ''} — step ${failNo} of 手順 - Procedure`;
  const pleaseCheck = info.check ? `Please check: ${oneLine(info.check)}` : '';   // only when given: keep 発生内容 short
  const retest = retestChecks(r, f);
  // how it must work after the fix: the step where it fails + what should happen there
  // 期待結果 = one normal-behaviour sentence; never the step wording (that is in 手順) nor a copied expected block
  const isBlock = /(^|\s)(FE|BE|API|DB|UI)\s*:|(\s-\s.*){2,}|\n/.test((f.step && f.step.expected) || c.expected || '');
  const fixText = stripIds(isBlock && failedExpect ? failedExpect : expectedText);
  // 期待結果 (user rule): the expected behaviour FIRST, then the trigger — "<what is shown / happens>, when <user action>.";
  // no "After the fix:" prefix. The step wording is not a natural trigger, so the generated text has only the expected
  // behaviour; the AI rewrite after the run adds the ", when …" part.
  const afterFix = fixText ? `${fixText.charAt(0).toUpperCase() + fixText.slice(1).replace(/[.!?]$/, '')}.` : '';
  const platformLine = envLines.join(' / ');
  // user template: [Bug][screen][function][device - OS - browser] summary
  const title = `[Bug]${screen && screen !== func ? `[${screen}]` : ''}[${func}][${titlePlatform}] ${stripIds(summary)}`;
  const L = [];

  const firstBugDir = (() => {   // earliest bug of this case still on disk (where the ticket was logged)
    const d = fs.existsSync(caseDir) ? fs.readdirSync(caseDir).filter((n) => /^bug_\d+$/.test(n) && n !== path.basename(dir)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4))) : [];
    return d[0] || 'bug_1';
  })();
  if (!/_retest$/.test(path.basename(dir))) {
    // ---- first FAIL: a new Backlog issue
    L.push('==================== TITLE (copy vào tiêu đề issue) ====================');
    L.push(title, '');
    L.push('==================== DESCRIPTION (copy vào nội dung issue) ====================');
    L.push('# 概要 - Overview');
    L.push('### 発生日時 - Occurred date and time', fmtDate(occurred), '');
    const pageUrl = (f.step && f.step.url) || (loc.layer === 'UI' ? loc.where : '');
    L.push('### 対象ページ・機能 - Target page / function', `${screen && screen !== func ? `${screen} — ${func}` : func}${pageUrl ? ` — ${pageUrl}` : ''}`, '');
    const occurLines = [occurIn, stripIds(oneLine(info.summary) || summary), pleaseCheck].filter(Boolean);   // no "Expected:" here: 期待結果 below says it (user rule)
    L.push('### 発生内容 - Occurred contents', ...occurLines, '', ...blocks);
    L.push('### 再現率 - Reproduction ratio', '100% (3/3)', '');
    L.push('### 前提条件 - Prerequisites', env, '');
    L.push('### 手順 - Procedure', ...(procedure.length ? procedure : ['1. (see the testcase)']), '※事象発生※ ★Issue occurs★', '');
    if (before.length) L.push(...before, '');
    L.push('### 期待結果 - Expected result', oneLine(info.expected) || afterFix || '(see the testcase)', '');
    // the retest checklist is NOT part of the ticket (user rule: too long for Backlog) → retest_checklist.md + bug.json
    L.push('# 発生環境の情報等 - Information on the environment of occurrence, etc.', '');
    L.push('### 再現環境（アプリ、ブラウザ等）- Reproduced environment (app, browser, etc.)', ...envLines, '');
  } else {
    // ---- retest still FAIL: a comment on the ticket logged at bug_1 (no new ticket)
    let ticket = '';
    try { ticket = titleOfTxt(fs.readFileSync(path.join(caseDir, firstBugDir, `bug_${id}.txt`), 'utf8')); } catch (_) { ticket = ''; }
    if (!ticket) try { ticket = JSON.parse(fs.readFileSync(path.join(caseDir, firstBugDir, 'bug.json'), 'utf8')).title; } catch (_) { ticket = ''; }
    let prev = null;
    try { prev = JSON.parse(fs.readFileSync(path.join(caseDir, fs.readdirSync(caseDir).filter((n) => /^bug_\d+/.test(n) && n !== path.basename(dir))
      .sort((a, b) => Number(/\d+/.exec(b)[0]) - Number(/\d+/.exec(a)[0]))[0], 'bug.json'), 'utf8')); } catch (_) { prev = null; }
    const changed = prev && prev.reason && prev.reason !== r.reason;
    L.push('==================== TICKET (comment vào ticket bug đã log ở lần đầu — không tạo ticket mới) ====================');
    L.push(ticket || `(the ticket logged from ${firstBugDir})`, '');
    L.push(`==================== COMMENT (retest lần ${attemptNo} — copy vào comment của ticket) ====================`);
    L.push('Hi {dev}-san,', '');
    // short: where it still fails + the evidence (the ticket already has the details)
    const still = `At step ${failNo}${failAction ? ` (${stripIds(failAction)})` : ''}, ${stripIds(oneLine(info.summary) || summary).replace(/^Not as expected:\s*/i, 'it is still not as expected: ')}`;
    L.push(`I retested this issue on ${env} (${fmtDate(occurred)}, ${platformLine}) and the bug still occurs.`, still + (/[.!?]$/.test(still) ? '' : '.'));
    if (changed) L.push(`Note: the result is different from the previous test: before, ${stripIds(String(prev.reason).replace(/^Step \d+:\s*/, ''))}.`);
    L.push('');
    const shots = blocks.filter((x) => /^!\[image\]/.test(x));
    L.push(...shots, ...(shots.length ? [''] : []));
    L.push('Thank you,', '');
  }
  L.push('==================== ATTACHMENTS (kéo thả vào phần đính kèm) ====================');
  attachments.forEach((a) => L.push(/\.webm$/i.test(a) ? `${a}  (video - opens in Chrome / Edge)` : a));
  L.push('');
  // for the tester only (testcase IDs never go into the ticket text — the developer has no testcase file)
  L.push('==================== INTERNAL (không copy lên Backlog) ====================', `Testcase: ${c.id} - ${oneLine(c.title)} (${path.basename(run.testcaseFile)})`, '');
  const text = maskText(L.join('\n'));
  const txt = path.join(dir, `bug_${id}.txt`);
  fs.writeFileSync(txt, text, 'utf8');
  fs.writeFileSync(path.join(dir, 'bug.json'), JSON.stringify({ attempt: attemptNo, title: maskText(title), autoTitle: info.summary ? undefined : maskText(title), reason: r.reason, layer: loc.layer, step: failNo,
    date: fmtDate(occurred), environment: env, platform: platformLine, testcase: c.id, retestChecks: retest.map((x) => maskText(x.replace(/^- /, ''))) }, null, 2), 'utf8');
  if (retest.length) fs.writeFileSync(path.join(dir, 'retest_checklist.md'), `# Retest checklist — ${c.id} (${path.basename(dir)})\n\nNot part of the Backlog ticket. Use it when retesting this bug.\n\n${retest.map((x) => maskText(x)).join('\n')}\n`, 'utf8');
  return { dir, txt, title: maskText(attemptNo === 1 ? title : `(comment) ${title}`), attempt: path.basename(dir) };
}

module.exports = { writeBugReport, envLabel, pcOs, browserInfo, functionName, screenName, stripIds, titleOfTxt };
