'use strict';
/**
 * Which testcases to run, from the Status / Bug columns of the testcase file (applies to every run):
 *
 *   Status Open / In progress (or empty)        → run
 *   Status Blocked                              → not run, BLOCKED
 *   Status CNT (Could Not Test)                 → not run, CNT
 *   Status Q&A / waiting for confirmation       → not run, Q&A (PM / customer has to answer first)
 *   Has a bug (status Bug / Fail / NG / Reopen / Resolved / Fixed / Retest, or a Bug column filled)
 *                                               → not run, Retest — runs when the user asks for a retest (createRun({ retest }))
 *   Status Pass / OK / Done / Closed            → not run, OK (already done)
 *   Any other status                            → not run, CNT (unknown status, in the notes)
 * The reason (short) goes to the Notes column of the exported testcase results.
 * No Status column at all → every testcase runs. createRun({ statusFilter: false }) turns the filter off.
 * Status told by the user in chat (e.g. PM / dev reported Blocked or CNT after a run) — the file is not edited:
 *   createRun({ statusOverrides: { TC_001: 'Blocked: login API not deployed on DEV', TC_007: 'CNT: no iOS 16 device',
 *     TC_008: 'Q&A: asked PM whether the limit is 100 or 200', TC_009: 'Bug PRJ-12' } })  — wins over the file.
 *   The text after ':' (or ' - ') is the reason → Notes column (short, clear).
 */
const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/[\s_\-:：()（）#.・/]/g, '');

const STATUS_COLS = ['status', 'teststatus', 'executionstatus', 'testresultstatus', 'state', 'trangthai', 'trạngthái', 'trạngtháitest', 'ステータス', '状態', '実施状況', '進捗', '実施ステータス'];
const BUG_COLS = ['bug', 'bugs', 'bugid', 'bugno', 'buglink', 'bugticket', 'bugurl', 'defect', 'defectid', 'issue', 'issueid', 'issuekey', 'ticket', 'jira', 'backlog', 'redmine',
  'バグ', 'バグid', 'バグ番号', '不具合', '不具合id', '不具合番号', '課題', '課題キー', 'lỗi', 'mãlỗi', 'mãbug', 'idbug'];

const GROUPS = [
  ['blocked', ['blocked', 'block', 'ブロック', 'ブロッカー', 'bịchặn', 'chặn']],
  ['cnt', ['cnt', 'couldnottest', 'cannottest', 'cantest', 'nottestable', 'untestable', '実施不可', 'テスト不可', '不可', 'khôngthểtest']],
  ['qa', ['q&a', 'qa', 'qanda', 'question', 'questions', 'waitingconfirm', 'waitingforconfirm', 'waitingconfirmation', 'pendingconfirm', 'pendingconfirmation', 'needconfirm', 'confirming', 'toconfirm', 'askpm', 'waitingpm', 'waitingcustomer', '確認中', '確認待ち', '質問中', '回答待ち', 'q&a中', 'chờconfirm', 'chờxácnhận', 'chờq&a', 'chờqa', 'chờtrảlời']],
  ['bug', ['bug', 'bugopen', 'fail', 'failed', 'ng', 'ngbug', 'reopen', 'reopened', 'defect', 'resolved', 'fixed', 'readyforretest', 'retest', 'waitingretest', '不具合', 'バグ', '修正済', '修正済み', '再テスト待ち', 'lỗi', 'cóbug', 'chờretest']],
  ['run', ['', 'open', 'new', 'todo', 'notrun', 'notstarted', 'nottested', 'untested', 'notyet', 'inprogress', 'doing', 'testing', 'wip', 'ongoing', 'pending',
    '未実施', '未着手', '未', '実施中', '対応中', 'テスト中', 'mở', 'mới', 'chưatest', 'đangtest', 'đangthựchiện', 'đanglàm']],
  ['done', ['pass', 'passed', 'ok', 'done', 'closed', 'complete', 'completed', 'finished', '完了', '合格', 'クローズ', 'đạt', 'hoànthành', 'đóng']],
];

function findCol(raw, list) {
  const keys = Object.keys(raw || {});
  return keys.find((k) => list.includes(norm(k))) || null;
}

/** → { status, statusCol, bug, bugCol, kind: 'run'|'blocked'|'bug'|'done'|'unknown'|'none' } */
function caseStatus(c) {
  const raw = c.raw || {};
  const statusCol = findCol(raw, STATUS_COLS);
  const bugCol = findCol(raw, BUG_COLS);
  const status = statusCol ? String(raw[statusCol] == null ? '' : raw[statusCol]).trim() : '';
  const bug = bugCol ? String(raw[bugCol] == null ? '' : raw[bugCol]).trim() : '';
  let kind = 'none';
  if (statusCol) {
    const n = norm(status);
    kind = (GROUPS.find(([, list]) => list.includes(n)) || [])[0]
      || (/^blocked/.test(n) ? 'blocked' : /^(cnt|couldnottest)/.test(n) ? 'cnt' : /^(q&a|qa|confirm|waitingconfirm|pendingconfirm)/.test(n) ? 'qa' : /^(bug|fail|ng|reopen|retest)/.test(n) ? 'bug' : /^(open|inprogress)/.test(n) ? 'run' : /^(pass|done|closed)/.test(n) ? 'done' : 'unknown');
  }
  if (bug && !/^(-|none|n\/?a|no|なし|không)$/i.test(bug) && (kind === 'run' || kind === 'none')) kind = 'bug';
  return { status, statusCol, bug, bugCol, kind };
}

/**
 * Decision for one testcase. opts: { statusFilter = true, retest: true | ['TC_ID', …] }
 * → { run: boolean, reason, info }
 */
function decide(c, opts = {}) {
  const info = caseStatus(c);
  const ov = opts.statusOverrides && (opts.statusOverrides[c.id] !== undefined ? opts.statusOverrides[c.id] : undefined);
  if (ov !== undefined) {
    let v = String(ov).trim();
    const m = /^([^:：]+?)\s*(?:[:：]| - )\s*(.+)$/.exec(v);
    if (m && !/^(bug|fail|ng)\b/i.test(v)) { v = m[1].trim(); info.note = m[2].trim(); }
    const bugM = /^(bug|fail|ng)\b\s*(.*)$/i.exec(v);
    const n = norm(v);
    info.status = v; info.statusCol = '(told by the user)';
    info.kind = bugM ? 'bug' : (GROUPS.find(([, list]) => list.includes(n)) || [])[0] || (/^blocked/.test(n) ? 'blocked' : /^(cnt|couldnottest)/.test(n) ? 'cnt' : /^(q&a|qa)/.test(n) ? 'qa' : 'unknown');
    if (bugM && bugM[2]) info.bug = bugM[2];
    info.override = true;
  }
  if (opts.statusFilter === false) return { run: true, reason: '', info };
  const st = info.status ? `"${info.status}"` : '(empty)';
  const bugTxt = info.bug ? ` (bug ${info.bug})` : '';
  const retest = opts.retest === true || (Array.isArray(opts.retest) && opts.retest.map(String).includes(String(c.id)));
  const by = info.override ? 'reported by PM / dev' : 'testcase file';
  const why = (generic) => info.note || generic;
  switch (info.kind) {
    case 'none': case 'run': return { run: true, reason: '', info };
    case 'blocked': return { run: false, as: 'BLOCKED', note: info.note || '', reason: why(`Blocked (${by}) - reason not given`), info };
    case 'cnt': return { run: false, as: 'NOT RUN', note: info.note || '', reason: why(`Could Not Test (${by}) - reason not given`), info };
    case 'qa': return { run: false, as: 'QA', note: info.note || '', reason: why(`Waiting for an answer / confirmation from PM or the customer (${by})`), info };
    case 'bug': return retest ? { run: true, reason: `Retest${bugTxt}`, retest: true, info }
      : { run: false, as: 'RETEST', note: info.note || '', reason: why(`Waiting for the fix, then retest${bugTxt}`), info };
    case 'done': return { run: false, as: 'PASS', reason: `Already OK (${by}: ${st}) - not run this time`, info };
    default: return { run: false, as: 'NOT RUN', reason: `Not run - unknown status ${st} (${by})`, info };
  }
}

module.exports = { caseStatus, decide, STATUS_COLS, BUG_COLS };
