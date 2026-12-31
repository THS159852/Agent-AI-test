'use strict';
/**
 * Change tracker: which testcases a dev code change touches, per phase.
 *
 *   test/phaseN/                                  testcase files of the phase + their result_runtest_* / bug / final_report
 *   test/phaseN/update/update_phase_N/            the updated / draft testcase files and their runs (same tree as above)
 *   test/phaseN/update/update_phase_N/_old/       earlier testcase files and test scripts, never deleted (v<k>_<ddmmyy-hhmmss>)
 *   test/phaseN/update/update_phase_N/_tracker/   tracker.json (changes, impacts, decisions, userDecisions, qa, history) + check report
 *   test/_change_tracker_site/                    index.html + data.json (all phases) — the claude.ai artifact / local web
 *
 * The repo is only read (git log / show); the user pulls. Code snippets are masked (secrets) before they are stored.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const pad = (n) => String(n).padStart(2, '0');
/** ddmmyy-hh:mm:ss (user format) */
const stamp = (d = new Date()) => `${pad(d.getDate())}${pad(d.getMonth() + 1)}${String(d.getFullYear()).slice(2)}-${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const fileStamp = (d = new Date()) => stamp(d).replace(/:/g, '');

// case statuses (the user may rename them later in tracker.json "statusLabels")
const CASE_STATUS = {
  NOT_RUN: 'Not run', DRAFT: 'Draft', AFFECTED: 'Affected - retest needed', TC_UPDATING: 'Updating testcase',
  SCRIPT_UPDATING: 'Updating script', READY: 'Ready to run', RUNNING: 'Running', OK: 'OK', NG: 'NG', BLOCKED: 'Blocked',
  IN_PROGRESS: 'In progress', QA: 'Q&A', CNT: 'CNT', RETEST_OK: 'Retest OK', OBSOLETE: 'Obsolete',
};
const CHANGE_STATUS = {
  NEW: 'New', REVIEWED: 'Impact checked', WAITING: 'Waiting for approval', TC_UPDATED: 'Testcase updated',
  SCRIPT_UPDATED: 'Script updated', RETESTED: 'Retested', NO_IMPACT: 'No test impact', REJECTED: 'Not needed (user)',
};
const CLOSED = new Set([CHANGE_STATUS.RETESTED, CHANGE_STATUS.NO_IMPACT, CHANGE_STATUS.REJECTED]);

function paths(testRoot, phase) {
  const phaseDir = path.join(testRoot, `phase${phase}`);
  const upd = path.join(phaseDir, 'update', `update_phase_${phase}`);
  const trk = path.join(upd, '_tracker');
  return { phaseDir, upd, trk, old: path.join(upd, '_old'), file: path.join(trk, 'tracker.json'), site: path.join(testRoot, '_change_tracker_site') };
}

function load(testRoot, phase) {
  const p = paths(testRoot, phase);
  try {
    const t = JSON.parse(fs.readFileSync(p.file, 'utf8'));
    // old records used CHG-nnn, which clashes with the project's spec change IDs → UPD-nnn
    if (t.changes.some((c) => /^CHG-\d{3}$/.test(c.id))) {
      const map = {}; for (const c of t.changes) if (/^CHG-\d{3}$/.test(c.id)) { map[c.id] = c.id.replace('CHG-', 'UPD-'); c.id = map[c.id]; }
      const fix = (x) => String(x).replace(/\bCHG-(\d{3})\b/g, (k) => map[k] || k);
      for (const h of t.history) h.text = fix(h.text);
      for (const v of Object.values(t.cases || {})) if (v.note) v.note = fix(v.note);
    }
    return t;
  } catch (_) {
    return { phase: Number(phase), final: false, finalAt: null, repo: null, lastCommit: null, since: null, changes: [], history: [], cases: {}, decisions: {} };
  }
}
function save(testRoot, phase, t) {
  const p = paths(testRoot, phase);
  fs.mkdirSync(p.trk, { recursive: true });
  const tmp = `${p.file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(t, null, 1)}\n`);
  fs.renameSync(tmp, p.file);
}
const phasesOf = (testRoot) => (fs.existsSync(testRoot) ? fs.readdirSync(testRoot).map((n) => /^phase(\d+)$/.exec(n)).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => a - b) : []);

// ---------------------------------------------------------------- git (read only)
const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

const SECRET = [
  [/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----)/g, '$1 ***masked*** $2'],
  [/((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|authorization)\s*["']?\s*[:=]\s*["']?)([^"'\s,;]{4,})/gi, '$1***'],
  [/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, '$1****************'],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g, 'gh*_***'],
  [/\b(xox[abpr]-[A-Za-z0-9-]{10,})\b/g, 'xox*-***'],
  [/(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis):\/\/([^:\s/]+):([^@\s]+)@/gi, '$1://$2:***@'],
];
const mask = (s) => SECRET.reduce((acc, [re, to]) => acc.replace(re, to), String(s));

// which part of the system a file belongs to (MaterialDataHub layout first, generic rules after)
function areaOf(f) {
  const x = f.toLowerCase();
  if (/(^|\/)(iac|terraform|infra|cdk|cloudformation)\//.test(x)) return 'AWS / IaC';
  if (/(^|\/)\.github\/|(^|\/)(ci|\.circleci)\//.test(x)) return 'CI';
  if (/(^|\/)packages\/db\/|(^|\/)(migrations?|prisma|db)\//.test(x) || /\.sql$/.test(x)) return 'DB';
  if (/(^|\/)packages\/api-contract\/|openapi|swagger/.test(x)) return 'API contract';
  if (/(^|\/)packages\/i18n[^/]*\/|(^|\/)(i18n|locales?|lang)\//.test(x)) return 'Language';
  if (/(^|\/)packages\/form-rules\//.test(x)) return 'Form rules';
  if (/(^|\/)apps\/web\/|(^|\/)(frontend|web|client)\//.test(x)) return 'FE';
  if (/(^|\/)apps\/api\/|(^|\/)(backend|api|server)\//.test(x)) return 'BE';
  if (/(^|\/)docs?\/|\.md$/.test(x)) return 'Docs';
  if (/(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$|dockerfile|docker-compose/.test(x)) return 'Build / deps';
  return 'Other';
}
const isTestFile = (f) => /(^|\/)(test|tests|__tests__|e2e)\/|\.(test|spec)\.[jt]sx?$/.test(f);
const NO_SNIPPET = /(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|openapi\.json|\.snap|\.min\.js|\.map)$/i;

/**
 * What the dev marked on the change, all from the LOCAL repo (GitHub PR labels are not in git):
 * the squash title type(scope) (the PR title rule makes it one), each sub-commit "* type(scope):" of the squash body,
 * Backlog keys (title, branch, "Refs: NC-65"), the PR number and the spec change IDs (CHG-478) the body names.
 */
function labelsOf(subject, branch = '', body = '') {
  const out = [];
  const cc = (line) => { const m = /^(\w+)(\(([^)]+)\))?(!)?:/.exec(line.trim()); return m ? (m[3] ? `${m[1]}(${m[3]})` : m[1]) : null; };
  const main = cc(subject); if (main) out.push(main);
  for (const l of String(body).split(/\r?\n/)) { const m = /^\s*[*-]\s+(.*)$/.exec(l); const x = m && cc(m[1]); if (x) out.push(x); }
  const text = `${subject}\n${branch}\n${body}`;
  for (const k of text.match(/\b[A-Z][A-Z0-9_]+-\d+\b/g) || []) if (!/^(SCR|API|MSG|CHG|F|TBL|UPD|DD|PR|V)-/.test(k)) out.push(k);
  const pr = /\(#(\d+)\)\s*$/.exec(subject) || /pull request #(\d+)/i.exec(subject);
  if (pr) out.push(`PR #${pr[1]}`);
  for (const k of new Set(String(body).match(/\bCHG-\d+\b/g) || [])) out.push(`spec ${k}`);
  return [...new Set(out)];
}
const idsOf = (text) => ({
  screens: [...new Set((String(text).match(/\bscr[-_ ]?(\d{2,4})\b/gi) || []).map((s) => `SCR-${s.replace(/\D/g, '')}`))],
  apis: [...new Set((String(text).match(/\bapi[-_ ]?(\d{1,4})\b/gi) || []).map((s) => `API-${s.replace(/\D/g, '')}`))],
  messages: [...new Set((String(text).match(/\bMSG[-_]\d{2,4}[-_][A-Z]?\d{1,3}\b|\b[EWI]\d{2,3}\b/g) || []).map((s) => s.toUpperCase().replace(/_/g, '-')))],
});

/** Commits after `since` (sha) on the current branch, oldest first; merges give their branch name (NC-xx) to the commits they bring. */
function commitsSince(repo, since) {
  const range = since ? [`${since}..HEAD`] : ['-30'];
  const SEP = '\x1f'; const REC = '\x1e';
  const raw = git(repo, ['log', '--reverse', '--date=format:%d%m%y-%H:%M:%S', `--format=${REC}%H${SEP}%h${SEP}%ad${SEP}%an${SEP}%P${SEP}%s${SEP}%b`, ...range]);
  const all = raw.split(REC).filter((x) => x.trim()).map((r) => {
    const [sha, short, time, author, parents, subject, body] = r.split(SEP);
    return { sha, short, time, author, parents: parents.trim().split(/\s+/).filter(Boolean), subject: subject.trim(), body: (body || '').trim() };
  });
  // branch of each merge → its commits (commits reachable from the 2nd parent, not from the 1st)
  const branchOf = {};
  for (const c of all.filter((x) => x.parents.length > 1)) {
    const b = (/from [^/\s]+\/(\S+)/.exec(c.subject) || [])[1] || '';
    try { for (const s of git(repo, ['rev-list', `${c.parents[0]}..${c.parents[1]}`]).split(/\s+/).filter(Boolean)) branchOf[s] = b; } catch (_) { /* keep */ }
    c.branch = b;
  }
  return all.map((c) => ({ ...c, branch: c.branch || branchOf[c.sha] || '' }));
}

/** Files + masked snippets of one commit. */
function commitDetail(repo, sha, { maxLinesPerFile = 80, maxFiles = 40 } = {}) {
  const stat = git(repo, ['show', '--numstat', '--format=', sha]).trim().split(/\r?\n/).filter(Boolean).map((l) => {
    const [a, d, f] = l.split('\t'); return { file: f, added: Number(a) || 0, deleted: Number(d) || 0 };
  });
  const files = [];
  for (const s of stat.slice(0, maxFiles)) {
    const f = s.file.includes('=>') ? s.file.replace(/\{([^}]*) => ([^}]*)\}/, '$2').replace(/^.* => /, '') : s.file;
    let snippet = ''; let functions = [];
    if (!NO_SNIPPET.test(f)) {
      try {
        const d = git(repo, ['show', '--format=', '--unified=3', sha, '--', f]);
        const lines = d.split(/\r?\n/);
        const start = lines.findIndex((l) => l.startsWith('@@'));
        const body = start >= 0 ? lines.slice(start) : [];
        functions = [...new Set(body.filter((l) => l.startsWith('@@')).map((l) => l.replace(/^@@[^@]*@@\s*/, '').trim()).filter(Boolean))].slice(0, 6);
        snippet = mask(body.slice(0, maxLinesPerFile).join('\n')) + (body.length > maxLinesPerFile ? `\n… (${body.length - maxLinesPerFile} more lines)` : '');
      } catch (_) { snippet = ''; }
    }
    files.push({ file: f, area: areaOf(f), test: isTestFile(f), added: s.added, deleted: s.deleted, functions, snippet });
  }
  return { files, moreFiles: Math.max(0, stat.length - maxFiles) };
}


/**
 * Real scope of a change from the files it touches (not from the dev's label): FE / BE / AWS, plus a note when the
 * dev's label says something else or has no scope. Shared packages count for both sides.
 */
const AREA_SCOPE = { FE: ['FE'], BE: ['BE'], DB: ['BE'], 'API contract': ['FE', 'BE'], 'Form rules': ['FE', 'BE'], Language: ['FE', 'BE'], 'AWS / IaC': ['AWS'] };
const LABEL_SCOPE = { web: ['FE'], fe: ['FE'], frontend: ['FE'], ui: ['FE'], api: ['BE'], be: ['BE'], backend: ['BE'], db: ['BE'], 'form-rules': ['FE', 'BE'], i18n: ['FE', 'BE'], iac: ['AWS'], infra: ['AWS'], devops: ['AWS'] };
const ORDER = ['FE', 'BE', 'AWS'];
function scopeOf(ch) {
  if (ch.source === 'docs') {   // no code: scope read from the document text
    const sc = (ch.docScope || []).length ? ch.docScope : ['Spec / docs'];
    return { scope: sc, sharedOnly: [], labelScope: [], scopeNote: (ch.docScope || []).length ? `From the document text — ${sc.join(' + ')}` : 'Document change — scope not clear from the text, read it' };
  }
  const prod = (ch.files || []).filter((f) => !f.test);
  const set = new Set(); for (const f of prod) for (const x of AREA_SCOPE[f.area] || []) set.add(x);
  let scope = ORDER.filter((x) => set.has(x));
  if (!scope.length) scope = (ch.files || []).length && (ch.files || []).every((f) => f.test) ? ['Test only'] : (ch.files || []).every((f) => f.test || ['CI', 'Docs', 'Build / deps'].includes(f.area)) ? ['CI / build'] : ['Other'];
  const scopes = (ch.labels || labelsOf(ch.subject || '', '', ch.body || '')).map((l) => (/^\w+\(([^)]+)\)$/.exec(l) || [])[1]).filter(Boolean);
  const m = scopes.length ? scopes : null;
  const saidSet = new Set(); for (const x of scopes) for (const y of LABEL_SCOPE[x.toLowerCase()] || []) saidSet.add(y);
  const said = saidSet.size ? ORDER.filter((x) => saidSet.has(x)) : null;
  const real = scope.filter((x) => ORDER.includes(x));
  // sides reached only through shared packages (i18n, form rules, API contract), not through their own code
  const own = new Set(); for (const f of prod) if (['FE', 'BE', 'DB', 'AWS / IaC'].includes(f.area)) for (const x of AREA_SCOPE[f.area]) own.add(x);
  const sharedOnly = real.filter((x) => !own.has(x));
  let note = '';
  if (real.length && !m) note = `Dev did not label the scope — files show ${real.join(' + ')}`;
  else if (real.length && said && real.join() !== said.join()) {
    const extra = real.filter((x) => !said.includes(x));
    // extra side only through shared packages (i18n, form rules, API contract) → say so, it is not a direct FE/BE code change
    const direct = new Set(); for (const f of prod) if (['FE', 'BE', 'DB', 'AWS / IaC'].includes(f.area)) for (const x of AREA_SCOPE[f.area]) direct.add(x);
    const shared = [...new Set(prod.filter((f) => ['API contract', 'Form rules', 'Language'].includes(f.area)).map((f) => f.area))];
    note = extra.length && extra.every((x) => !direct.has(x))
      ? `Label says ${said.join(' + ')}; also changes a shared package (${shared.join(', ')}) that ${extra.join(' + ')} uses`
      : `Label says ${said.join(' + ')} but files also change ${(extra.length ? extra : real).join(' + ')} code`;
  }
  return { scope, sharedOnly, labelScope: said || [], scopeNote: note };
}

// ---------------------------------------------------------------- testcases + results
const ACTIONS = [   // order matters: the first match wins
  ['Language', /\blang(uage)?\b|\bin (Japanese|English)\b|\bJA\b|\bEN\b|日本語|英語|translation|i18n/i],
  ['Validation / error', /\berror|invalid|required(?!\s+marks?)|validation|longer than|handled as defined|MSG-|エラー|\b422\b|\b400\b|refuse|reject|not accepted|exceed|limit|single-byte|double-byte|full-width|half-width|全角|半角|is empty|saved empty|only spaces/i],
  ['Upload / attachment', /upload|attach|ファイル/i],
  ['Export / download', /export|download|\bcsv\b/i],
  ['Search / filter', /search|filter|検索|keyword|sort|paging|pagination/i],
  ['Create', /create|register|登録|作成|新規|\bnew\b|newly/i],
  ['Delete', /\bdelete|削除|discard/i],
  ['Save / update', /\bsave|update|edit|change|保存|更新|編集|lock/i],
  ['Click / navigation', /click|open|navigate|link|button|\btab\b|back|transition|遷移|押下|redirect/i],
  ['Display / layout', /display|layout|show|shown|visible|column|label|header|scroll|\brow\b|format|表示|レイアウト/i],
  ['API', /\bapi\b|request|response|endpoint|status code/i],
  ['DB', /\bdb\b|database|record|table\b/i],
  ['AWS', /\baws\b|\bs3\b|cloudwatch|lambda|sqs|\bses\b/i],
];
/** Action tab of a case: its title decides; the test viewpoint only when the title matches no tab. */
function actionOf(c) {
  for (const t of [c.title || '', c.viewpoint || '']) for (const [name, re] of ACTIONS) if (re.test(t)) return name;
  return 'Other';
}
function moduleOf(c) {
  const s = idsOf(`${c.screen || ''} ${c.id || ''}`).screens[0] || (/SCR(\d+)/i.exec(c.id || '') ? `SCR-${/SCR(\d+)/i.exec(c.id)[1]}` : '');
  const name = String(c.screen || '').replace(/^SCR-?\d+\s*/i, '').replace(/\s*\(.*$/, '').trim();
  return { id: s || 'Other', name: s ? name : 'Other' };
}

/** Testcase files of a phase: phaseN/*.xlsx (original) and update_phase_N/*.xlsx (updated / draft). */
function testcaseFiles(testRoot, phase) {
  const p = paths(testRoot, phase);
  const pick = (dir, kind) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /\.(xlsx|ods|csv|md|json|docx)$/i.test(n) && !/^(~\$|final_report|\.)/.test(n) && !/\.cases\.json$/i.test(n)).map((n) => ({ file: path.join(dir, n), kind: /^draft/i.test(n) ? 'draft' : kind })) : []);
  let ign = [];
  try { ign = (JSON.parse(fs.readFileSync(path.join(p.site, 'tracker.config.json'), 'utf8')).ignoreTestcaseFiles || []); } catch (_) { /* no config */ }
  const skip = (f) => ign.some((x) => { const rel = path.relative(testRoot, f).replace(/\\/g, '/'); return x === rel || (x.startsWith('/') && x.endsWith('/') && new RegExp(x.slice(1, -1), 'i').test(rel)); });
  return [...pick(p.phaseDir, 'original'), ...pick(p.upd, 'updated')].filter((t) => !skip(t.file)); // superseded files are not counted
}
/** "ddmmyy-hh:mm:ss" (tracker time) → ms; ISO strings pass through. */
function trackerMs(v) {
  if (!v) return 0; const m = String(v).match(/^(\d{2})(\d{2})(\d{2})-(\d{2}):(\d{2}):(\d{2})$/);
  if (m) return new Date(`20${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6]}`).getTime();
  const t = new Date(v).getTime(); return Number.isNaN(t) ? 0 : t;
}

async function readCases(testRoot, phase, parseTestcases) {
  const out = [];
  for (const tf of testcaseFiles(testRoot, phase)) {
    let parsed; try { parsed = await parseTestcases(tf.file); } catch (_) { continue; }
    for (const c of parsed.cases) {
      const raw = c.raw || {};
      const screen = raw.Screen || raw['画面'] || raw.screen || '';
      const viewpoint = raw['Test viewpoint'] || raw['テスト観点'] || '';
      const sheet = (c.source && c.source.sheet) || path.basename(tf.file).replace(/\.[^.]+$/, '');
      const x = { key: `${path.basename(tf.file)}::${sheet}::${c.id}`, id: c.id, sheet, file: path.basename(tf.file), fileKind: tf.kind, title: c.title || '', screen, viewpoint: String(viewpoint).slice(0, 300) };
      const m = moduleOf(x); x.module = m.id; x.moduleName = m.name; x.action = actionOf(x);
      x.text = [c.title, screen, viewpoint, c.expected, ...(c.steps || []).map((s) => `${s.action} ${s.expected || ''}`)].join(' ').slice(0, 4000);
      out.push(x);
    }
  }
  return out;
}

/** Latest run status per case id (result_runtest_*\/report/results.json under the phase folder and its update folder). */
function latestResults(testRoot, phase) {
  const p = paths(testRoot, phase);
  const dirs = [];
  for (const base of [p.phaseDir, p.upd]) if (fs.existsSync(base)) for (const n of fs.readdirSync(base)) if (/^result_runtest_/.test(n)) dirs.push(path.join(base, n));
  const best = {};
  for (const d of dirs) {
    let r; try { r = JSON.parse(fs.readFileSync(path.join(d, 'report', 'results.json'), 'utf8')); } catch (_) { continue; }
    for (const c of r.cases || []) {
      const at = c.endedAt || c.startedAt || (r.run && r.run.startedAt) || '';
      if (!best[c.id] || at > best[c.id].at) best[c.id] = { status: c.status, at, run: path.basename(d) };
    }
  }
  return best;
}
const RESULT_TO_STATUS = { PASS: CASE_STATUS.OK, OK: CASE_STATUS.OK, FAIL: CASE_STATUS.NG, NG: CASE_STATUS.NG, BLOCKED: CASE_STATUS.BLOCKED, IN_PROGRESS: CASE_STATUS.IN_PROGRESS, 'In progress': CASE_STATUS.IN_PROGRESS, QA: CASE_STATUS.QA, 'Q&A': CASE_STATUS.QA, CNT: CASE_STATUS.CNT, RETEST: CASE_STATUS.AFFECTED };

/** Candidate testcases for a change: same screen (module), or the change's API / message IDs in the case text. The AI confirms. */
function candidates(change, cases) {
  const ids = { screens: new Set(), apis: new Set(), messages: new Set() };
  const add = (o) => { o.screens.forEach((x) => ids.screens.add(x)); o.apis.forEach((x) => ids.apis.add(x)); o.messages.forEach((x) => ids.messages.add(x)); };
  add(idsOf(`${change.subject}\n${change.body || ''}`));
  for (const f of change.files) { add(idsOf(f.file)); if (f.area === 'Language' || f.area === 'Form rules') add({ screens: [], apis: [], messages: idsOf(f.snippet.split('\n').filter((l) => /^[+-]/.test(l)).join('\n')).messages }); }
  const out = [];
  for (const c of cases) {
    const why = [];
    if (ids.screens.has(c.module)) why.push(`screen ${c.module}`);
    for (const a of ids.apis) if (new RegExp(`\\b${a.replace('-', '[-_ ]?')}\\b`, 'i').test(c.text)) why.push(a);
    for (const m of ids.messages) if (m.length > 3 && c.text.toUpperCase().includes(m)) why.push(m);
    if (why.length) out.push({ key: c.key, id: c.id, sheet: c.sheet, why: why.join(', ') });
  }
  return { ids: { screens: [...ids.screens], apis: [...ids.apis], messages: [...ids.messages] }, list: out };
}

/** Status shown for each case: latest run, then any open change that touches it after that run, then tracker overrides. */
function caseStatuses(t, cases, results) {
  const out = {};
  for (const c of cases) {
    const r = results[c.id];
    let st = c.fileKind === 'draft' ? CASE_STATUS.DRAFT : r ? (RESULT_TO_STATUS[r.status] || r.status) : CASE_STATUS.NOT_RUN;
    const touching = t.changes.filter((ch) => !CLOSED.has(ch.status) && (ch.impacts || []).some((i) => i.id === c.id && (!i.sheet || i.sheet === c.sheet)));
    const runMs = r ? trackerMs(r.at) : 0;
    const pending = touching.filter((ch) => !runMs || runMs < Math.max(trackerMs(ch.deployedAt), trackerMs(ch.time)));
    if (pending.length && c.fileKind !== 'draft') st = CASE_STATUS.AFFECTED; // run after the change → the run result is shown
    const ov = t.cases[c.key] || t.cases[c.id];
    if (ov && ov.status && (!ov.at || !r || ov.at >= (r.at || ''))) st = ov.status;
    out[c.key] = { status: st, lastRun: r ? `${r.run} (${r.status})` : '', changes: touching.map((ch) => ch.id) };
  }
  return out;
}

function nextChangeId(t) {
  const n = Math.max(0, Number(t.lastChangeNo) || 0, ...t.changes.map((c) => Number(String(c.id).replace(/\D/g, '')) || 0)) + 1;
  t.lastChangeNo = n;
  return `UPD-${String(n).padStart(3, '0')}`;
}

module.exports = {
  CASE_STATUS, CHANGE_STATUS, CLOSED, paths, load, save, phasesOf, git, mask, areaOf, labelsOf, idsOf, commitsSince, commitDetail,
  scopeOf, testcaseFiles, readCases, latestResults, candidates, caseStatuses, nextChangeId, stamp, fileStamp, actionOf, moduleOf,
};
