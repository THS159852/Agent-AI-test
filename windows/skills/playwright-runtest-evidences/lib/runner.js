'use strict';
/**
 * Test run orchestration: result folder, one browser context + one video per testcase,
 * step-level status tracking, evidence collection and reports.
 *
 *   const { createRun } = require('<SKILL_DIR>/lib');
 *   const run = await createRun({ testcaseFile: 'F:/x/Testcases/testcase_1897.xlsx', baseURL: 'https://...' });
 *   await run.case('TC1897_001', async (tc) => {
 *     await tc.step(1, async (ev) => { await ev.goto('/login'); await ev.expectVisible(ev.page.locator('form'), 'Login form shown'); });
 *   });
 *   await run.finish();
 */
const fs = require('fs');
const path = require('path');
const { parseTestcases } = require('./testcase-parser');
const hl = require('./highlight');
const { writeCaseEvidenceReport, writeAllReports } = require('./reporters');
const { loadPlaywright } = require('./deps');
const { promptBasicAuth, isLocal, probe } = require('./basic-auth');
const keyPrompt = require('./key-prompt');
const { nextSeq } = require('./seq');
const bulkLib = require('./bulk-data');
const { tagTestValue, DEFAULT_SUFFIX, lengthText } = require('./test-data');
const { EncoderHost, ScreencastRecorder } = require('./screencast-recorder');
const hist = require('./run-history');
const { installMask } = require('./mask');
const { writeBugReport } = require('./bug-report');
const devtools = require('./devtools');
const devicesLib = require('./devices');
const langLib = require('./languages');
const { lb, setLabels, summaryLine } = require('./status-label');
const backend = {
  checks: require('./backend/checks'), render: require('./backend/render'),
  api: require('./backend/api'), db: require('./backend/db'), aws: require('./backend/aws'),
  collections: require('./backend/collections'),
};

// testcase text that creates / changes / deletes data (EN + JA) → no automatic retry
const CHANGE_RE = /\b(click|press|tap|select)\b[^.\n]{0,25}?[[「"'(]?\s*(save|create|register|submit|delete|remove|update|add|approve|reject|apply|send|import|upload|confirm|publish|cancel application)\b|\b(create|register|delete|update|edit|import|upload|approve|submit)s?\s+(a|an|the|own|new)\b|[[「](登録|作成|追加|保存|削除|更新|申請|承認|送信|取込|確定)/i;
function changesDataCase(c) {
  const text = [c.title, c.preconditions, ...(c.steps || []).map((s) => `${s.action || ''} ${s.data || ''}`)].join('\n');
  return CHANGE_RE.test(text);
}

const STATUS = { PASS: 'PASS', FAIL: 'FAIL', BLOCKED: 'BLOCKED', SKIPPED: 'SKIPPED', NOT_RUN: 'NOT RUN', IN_PROGRESS: 'IN PROGRESS', QA: 'QA', RETEST: 'RETEST' };

class BlockedError extends Error { constructor(m) { super(m); this.name = 'BlockedError'; } }
class VerificationError extends Error { constructor(m) { super(m); this.name = 'VerificationError'; } }

const pad2 = (n) => String(n).padStart(2, '0');
const nowIso = (at) => { const d = at ? new Date(at) : new Date(); const o = -d.getTimezoneOffset(); const s = o >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${s}${pad2(Math.floor(Math.abs(o) / 60))}:${pad2(Math.abs(o) % 60)}`; };
/** Move a file / folder into dest, merging folders; a name clash gets a suffix (nothing is overwritten or deleted). */
function moveInto(src, dest) {
  if (!fs.existsSync(dest)) { try { fs.renameSync(src, dest); return; } catch (_) { /* EPERM / EXDEV → copy below */ } }
  if (fs.statSync(src).isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const e of fs.readdirSync(src)) moveInto(path.join(src, e), path.join(dest, e));
    try { fs.rmdirSync(src); } catch (_) { /* keep */ }
    return;
  }
  let d = dest; let i = 2; while (fs.existsSync(d)) d = dest.replace(/(\.[^.\\/]*)?$/, (m) => `_${i}${m}`), i++;
  try { fs.renameSync(src, d); } catch (_) { fs.copyFileSync(src, d); fs.unlinkSync(src); }
}
const safeName = (s) => String(s).trim().replace(/[\\/:*?"<>|\s]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'NO_ID';

/** result_runtest_ddmm_hhmm next to the testcase file; never reuses an existing folder. */
function makeResultDir(testcaseFile, date = new Date()) {
  const base = `result_runtest_${pad2(date.getDate())}${pad2(date.getMonth() + 1)}_${pad2(date.getHours())}${pad2(date.getMinutes())}`;
  const parent = path.dirname(path.resolve(testcaseFile));
  // same minute: _2, _3… never back to a deleted suffix (lib/seq.js)
  const used = fs.readdirSync(parent).map((n) => (n === base ? 1 : n.startsWith(`${base}_`) && /^\d+$/.test(n.slice(base.length + 1)) ? Number(n.slice(base.length + 1)) : null)).filter((x) => x !== null);
  // the plain name counts as 1; a deleted folder's number is never taken again
  let k = nextSeq(parent, `result:${base}`, used, { prune: 'result:' });
  let name = k === 1 ? base : `${base}_${k}`;
  while (fs.existsSync(path.join(parent, name))) { k = nextSeq(parent, `result:${base}`, used, { prune: 'result:' }); name = `${base}_${k}`; }
  const dir = path.join(parent, name);
  fs.mkdirSync(path.join(dir, 'report'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidences'), { recursive: true });
  return dir;
}

function classifyError(err) {
  if (!err) return STATUS.FAIL;
  if (err.name === 'BlockedError') return STATUS.BLOCKED;
  if (err.name === 'VerificationError') return STATUS.FAIL;
  const m = String(err.message || err);
  if (/net::ERR_|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|browserType\.launch|Target (page, context or browser )?(has been )?closed|Browser has been closed|ERR_CERT|401 Unauthorized|503 Service/i.test(m)) return STATUS.BLOCKED;
  return STATUS.FAIL;
}

/** Exceptions that point at the test SCRIPT, not the app: 'script' (code error) or 'locator' (element not found / ambiguous). */
function scriptProblem(err) {
  if (!err || err.name === 'VerificationError' || err.name === 'BlockedError') return null;
  const m = String(err.message || err);
  if (/^(TypeError|ReferenceError|SyntaxError|RangeError)$/.test(err.name) || /is not a function|is not defined|Cannot read propert|Switch the language first|Unknown engine|not a valid selector|Unexpected token/i.test(m)) return 'script';
  if (/strict mode violation|waiting for (locator|getBy|selector)|locator\.\w+: Timeout|Timeout \d+ms exceeded/i.test(m)) return 'locator';
  return null;
}

/**
 * Wait until the page is really ready before testing: load event, network quiet, no visible spinner / loading mask /
 * skeleton, web fonts loaded, and the DOM stops changing for quietMs. Never throws; gives up after maxMs.
 */
async function waitPageReady(page, { maxMs = 15000, quietMs = 400, network = true } = {}) {
  const t0 = Date.now(); const left = () => Math.max(300, maxMs - (Date.now() - t0));
  await page.waitForLoadState('load', { timeout: left() }).catch(() => {});
  if (network) await page.waitForLoadState('networkidle', { timeout: Math.min(5000, left()) }).catch(() => {});
  await page.evaluate(async ({ quiet, max }) => {
    const BUSY = '[aria-busy="true"], .spinner, .loader, .loading-mask, .loading-overlay, .skeleton, .MuiCircularProgress-root, .MuiSkeleton-root, .ant-spin-spinning, .el-loading-mask, .v-progress-circular, .nprogress-busy, [class*="spinner" i], [class*="skeleton" i]';
    const shown = (e) => { const r = e.getBoundingClientRect(); const st = getComputedStyle(e); return r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) > 0; };
    const busy = () => [...document.querySelectorAll(BUSY)].some(shown);
    if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2000))]);
    let last = Date.now();
    const mo = new MutationObserver((list) => { if (list.some((m) => !(m.target && m.target.id && String(m.target.id).startsWith('__pw_ev_')))) last = Date.now(); });
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    const end = Date.now() + max;
    while (Date.now() < end) { if (Date.now() - last >= quiet && !busy()) break; await new Promise((r) => setTimeout(r, 100)); }
    mo.disconnect();
  }, { quiet: quietMs, max: left() }).catch(() => {});
}

function shortError(err) {
  const m = String((err && err.message) || err || '').replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => l.trim() && !/^\s*at /.test(l));
  return m.slice(0, 3).join(' ').replace(/\s+/g, ' ').slice(0, 400);
}

// ------------------------------------------------------------------------------------------
class Run {
  constructor(opts, parsed) {
    this.opts = opts;
    this.parsed = parsed;
    setLabels(opts.statusLabels);
    this.testcaseFile = parsed.file;
    this.startedAt = nowIso();
    // rerun: only the FAIL testcases of a previous run (they run as a retest even when the Status says "bug")
    if (opts.rerun) {
      const prev = hist.resolveRunDir(parsed.file, opts.rerun, { completeOnly: false });
      if (!prev) throw new Error('rerun: no previous run (result_runtest_*) of this testcase file was found');
      this.rerunFrom = prev.name;
      this.rerunIds = new Set((prev.data.cases || []).filter((c) => c.status === 'FAIL').map((c) => c.id));
      this.rerunPrev = new Map((prev.data.cases || []).map((c) => [c.id, c]));
      this.rerunPrevDir = prev.dir;
      this.opts = opts = { ...opts, retest: opts.retest === true ? true : [...(Array.isArray(opts.retest) ? opts.retest : []), ...this.rerunIds] };
      console.log(`🔁 Retest of the NG testcases of ${prev.name}: ${[...this.rerunIds].join(', ') || '(none)'}`);
    }
    // node <script> --resume  (e.g. <result>/script/run_all.js --resume after a crash / closed window / no tokens left)
    // Saved scripts: <result>/script/run_all.js and <result>/evidences/case_XX/script/run_case.js know their result folder
    const argv0 = process.argv; const argVal = (f) => { const i = argv0.indexOf(f); return i >= 0 && argv0[i + 1] && !argv0[i + 1].startsWith('--') ? argv0[i + 1] : undefined; };
    const scriptResult = (path.resolve(argv0[1] || '').match(/^(.*[\\/]result_runtest_[^\\/]+)[\\/](?:script[\\/]run_all|evidences[\\/][^\\/]+[\\/]script[\\/]run_case)\.js$/) || [])[1];
    if (!opts.resume && argv0.includes('--resume')) opts.resume = scriptResult || true;
    // --redo [ID,ID]: run these testcases again IN the same result folder (the others keep their result; reports rebuilt)
    if (argv0.includes('--redo')) {
      const list = argVal('--redo');
      opts.redo = list ? list.split(',').map((x) => x.trim()).filter(Boolean) : [...(opts.only || [])];
      opts.resume = opts.resume || scriptResult || true; opts.rerunReason = 'rerun'; delete opts.only;
    }
    // --only ID,ID: run only these testcases (new result folder)
    if (argVal('--only')) opts.only = argVal('--only').split(',').map((x) => x.trim()).filter(Boolean);
    if (argv0.includes('--headed')) opts.browser = { ...(opts.browser || {}), headless: false };
    // resume: continue an interrupted run in its own result folder
    if (opts.resume) {
      const prev = hist.resolveRunDir(parsed.file, opts.resume, { completeOnly: false });
      if (!prev) throw new Error('resume: no earlier run (result_runtest_*) of this testcase file was found');
      this.resumeFrom = prev.name;
      opts.resultDir = prev.dir;
    }
    // Trial run of the script (createRun({ scriptCheck: true })): fast, headless, no video / reports, results in the OS
    // temp folder — only to find script errors (bad locator, code error) and fix them BEFORE the real run.
    this.scriptCheck = !!opts.scriptCheck;
    if (this.scriptCheck) {
      this.opts = opts = { ...opts, video: false, bugReports: false, testReport: false, compare: false, testcaseSuggestions: false,
        evidenceExcel: false, apiCollections: false, overlayMs: 0, speed: opts.speed || 3,
        browser: { ...(opts.browser || {}), headless: opts.browser && opts.browser.headless !== undefined ? opts.browser.headless : true } };
      const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
      opts.resultDir = opts.resultDir || path.join(require('os').tmpdir(), 'runtest-script-check', `${path.basename(parsed.file).replace(/[^\w.-]+/g, '_')}_${stamp}`);
      fs.mkdirSync(opts.resultDir, { recursive: true });
    }
    // createRun({ speed }) — 1 = old pace; default 1.5 (pauses / highlight time ÷ 1.5, highlight still ≥ 350 ms)
    // speed: --speed 1.25 on the command line > createRun({ speed }) > RUNTEST_SPEED env > 1.5
    const argv = process.argv; const ai = argv.findIndex((a) => a === '--speed' || a.startsWith('--speed='));
    const cliSpeed = ai < 0 ? undefined : (argv[ai].includes('=') ? argv[ai].split('=')[1] : argv[ai + 1]);
    this.speed = Math.min(3, Math.max(0.5, Number(String(cliSpeed || '').replace(/^x/i, '')) || Number(opts.speed) || Number(process.env.RUNTEST_SPEED) || 1.5));
    if (!opts.scriptCheck) console.log(`⏱️  Speed x${this.speed}${this.speed === 1.5 && !cliSpeed && !opts.speed ? ' (default)' : ''}`);
    this.dir = opts.resultDir || makeResultDir(parsed.file);
    this.reportDir = path.join(this.dir, 'report');
    this.evidenceDir = path.join(this.dir, 'evidences');
    if (this.scriptCheck) fs.mkdirSync(this.reportDir, { recursive: true });
    else { fs.mkdirSync(this.reportDir, { recursive: true }); require('./resume-note').keepRunScript(this); }
    this.seq = 0;
    this.results = new Map(); // id -> case result
    this.browser = null;
    this.bugs = [];
    this.issues = []; this.gaps = []; this.runWarnings = [];
    if (this.resumeFrom) {
      const st = hist.loadState(this.dir) || { cases: [] };
      this.issues = Array.isArray(st.issues) && !st.summary ? [...st.issues] : []; this.gaps = Array.isArray(st.gaps) ? [...st.gaps] : []; // recorded before the stop (results.json has them as collected lists)
      for (const r of st.cases || []) if (['PASS', 'FAIL', 'BLOCKED', 'SKIPPED', 'QA', 'RETEST'].includes(r.status) || (r.executed === false && r.status === 'NOT RUN' && r.reason !== 'Not executed in this run')) this.results.set(r.id, r);
      // redo: cases whose SCRIPT was fixed after the run — run again in the same folder, the old result is replaced
      this.redo = new Map();
      for (const id of Array.isArray(opts.redo) ? opts.redo : []) {
        const was = this.results.get(id);
        if (was) { this.redo.set(id, was); this.results.delete(id); }
      }
      this.resumedIds = new Set(this.results.keys());
      this.seq = Math.max(0, st.seq || 0, ...[...this.results.values()].map((r) => r.seq || 0));
      if (st.run && st.run.startedAt) this.startedAt = st.run.startedAt;
      console.log(`⏯️  Resume ${this.resumeFrom}: ${this.resumedIds.size} testcase(s) already done are kept, the others run now`);
    }
    if (opts.analysisFile && fs.existsSync(opts.analysisFile)) {
      fs.copyFileSync(opts.analysisFile, path.join(this.reportDir, 'pre-execution-analysis.md'));
    } else if (opts.analysis) {
      fs.writeFileSync(path.join(this.reportDir, 'pre-execution-analysis.md'), opts.analysis, 'utf8');
    }
    console.log(`📁 Result folder: ${this.dir}`);
  }

  findCase(idOrCase) {
    if (idOrCase && typeof idOrCase === 'object') return idOrCase;
    const c = this.parsed.cases.find((x) => x.id === idOrCase) ||
      this.parsed.cases.find((x) => safeName(x.id).toLowerCase() === safeName(idOrCase).toLowerCase());
    if (!c) throw new Error(`Test Case ID not found in testcase file: ${idOrCase}`);
    return c;
  }

  /**
   * Launch the browser. Without an explicit channel/executablePath, Chromium tries in order:
   * Playwright's downloaded Chromium → installed Google Chrome → installed Microsoft Edge.
   * So machines that cannot download browsers just use the Chrome/Edge already installed.
   */
  async getBrowser() {
    if (this.browser) return this.browser;
    const pw = loadPlaywright();
    const b = this.opts.browser || {};
    const name = b.name || 'chromium';
    const type = pw[name];
    const base = { headless: b.headless !== undefined ? b.headless : false, slowMo: b.slowMo ? Math.round(b.slowMo / this.speed) : 0, ...(b.launchOptions || {}) };
    const explicit = base.channel || base.executablePath || name !== 'chromium';
    const candidates = explicit ? [base] : [base, { ...base, channel: 'chrome' }, { ...base, channel: 'msedge' }];
    const errors = [];
    for (const opt of candidates) {
      try {
        this.browser = await type.launch(opt);
        this.launchOptions = opt;
        this.browserType = type;
        this.browserLabel = `${name}${opt.channel ? ` (${opt.channel})` : ''} ${this.browser.version()}`;
        console.log(`🌐 Browser: ${this.browserLabel}`);
        return this.browser;
      } catch (e) { errors.push(`${opt.channel || name}: ${shortError(e).slice(0, 160)}`); }
    }
    throw new BlockedError(`No browser could be launched. Install Google Chrome or Microsoft Edge. Details: ${errors.join(' | ')}`);
  }

  /**
   * HTTP Basic Auth for baseURL, asked once per run (kept in memory only, never written anywhere).
   * opts.basicAuth: 'prompt' (default for a non-localhost baseURL) | false/'off' | { username, password }.
   */
  async _basicAuthCredentials() {
    if (this._basicAuthDone) {
      if (this._basicAuthError) throw this._basicAuthError;
      return this._basicAuthCreds;
    }
    const mode = this.opts.basicAuth;
    const base = this.opts.baseURL;
    let creds = null;
    try {
      if (mode && typeof mode === 'object') creds = { origin: base ? new URL(base).origin : undefined, ...mode };
      else if (base && /^https?:/i.test(base) && mode !== false && mode !== 'off' && (mode === 'prompt' || !isLocal(base) ||
        (await probe(loadPlaywright(), base, null)).basicChallenge)) {   // localhost: only when the site asks for Basic Auth
        const browser = await this.getBrowser();
        creds = await promptBasicAuth({ pw: loadPlaywright(), browserType: this.browserType, launchOptions: this.launchOptions, browser,
          baseURL: base, timeoutMs: this.opts.basicAuthTimeoutMs });
      }
    } catch (e) {
      this._basicAuthError = new BlockedError(e.message);
      this._basicAuthDone = true;
      throw this._basicAuthError;
    }
    Object.defineProperty(this, '_basicAuthCreds', { value: creds, enumerable: false, writable: true });
    this._basicAuthDone = true;
    return creds;
  }

  /** Separate, non-recorded context used to render API/DB/AWS evidence images. */
  async _renderContext() {
    if (!this.renderCtx) {
      const browser = await this.getBrowser();
      this.renderCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    }
    return this.renderCtx;
  }

  /** AWS identity of the assumed role (checked once per profile/region, shown on every AWS evidence). */
  async _awsIdentity(opts) {
    const key = `${opts.profile || ''}|${opts.region || ''}`;
    this.awsIds = this.awsIds || {};
    if (!this.awsIds[key]) {
      this.awsIds[key] = await backend.aws.callerIdentity(this._awsOpts(opts.profile, opts.region));
      console.log(`☁️  AWS identity: ${this.awsIds[key].text}`);
    }
    return this.awsIds[key];
  }

  /**
   * aws CLI options: a new key the user entered in the key form during THIS run (memory only) wins over --profile
   * (the CLI would prefer --profile to env vars); otherwise the user's profile / shell credentials as usual.
   */
  _awsOpts(profile, region) {
    const env = this._newKeys && this._newKeys[`aws:${profile || 'default'}`];
    return env ? { region: region || env.AWS_REGION, env } : { profile, region };
  }

  /**
   * Run fn(); when it fails because the DB password / AWS key expired (temporary keys last ~1 h), ask the user for the
   * new key in a Chrome form, keep it in memory for this run (never stored), and run fn() again — the step goes on instead of turning BLOCKED.
   * opts.keyPrompt: false → no form (BLOCKED as before). opts.keyPromptTimeoutMs (default 15 min).
   */
  async _withKey(kind, name, fn, note) {
    for (let n = 0; ; n++) {
      try { return await fn(); } catch (e) {
        if (n >= 3 || typeof name !== 'string' || !name || !keyPrompt.isKeyError(kind, e)) throw e;
        const r = await this._refreshKey(kind, name, shortError(e), !!e.keyMissing);
        if (!r.ok) throw new BlockedError(`${kind === 'aws' ? 'AWS' : 'Database'} key "${name}" expired or rejected, and ${r.reason}: ${shortError(e)}`);
        const first = e.keyMissing || (kind === 'aws' && keyPrompt.AWS_MISSING.test(shortError(e)));
        if (note) note(`${kind === 'aws' ? 'AWS' : 'DB'} ${first ? `${kind === 'aws' ? 'key' : 'connection'} "${name}" entered by the user in the Chrome form` : `key "${name}" expired - the user entered a new key`} (waited ${Math.round(r.waitedMs / 1000)} s), the step ran again`);
      }
    }
  }

  async _refreshKey(kind, name, reason, missing = false) {
    const id = `${kind}:${name}`;
    this._keyAsk = this._keyAsk || {};
    if (this._keyAsk[id] && this._keyAsk[id].done) return this._keyAsk[id].done; // skipped / failed earlier in this run
    if (this._keyAsk[id] && this._keyAsk[id].pending) return this._keyAsk[id].pending;
    if (this.opts.keyPrompt === false || this.opts.keyPrompt === 'off') return { ok: false, reason: 'asking for a new key is off (keyPrompt: false)' };
    const isAws = kind === 'aws';
    const ask = (async () => {
      const browser = await this.getBrowser();
      return keyPrompt.promptKey({
        browserType: this.browserType, launchOptions: this.launchOptions, browser, kind, name, reason, missing,
        prefill: isAws ? {} : backend.db.profileFields(name),
        dbeaver: isAws ? [] : (() => { try { return backend.db.dbeaverConnections(); } catch (_) { return []; } })(),
        timeoutMs: this.opts.keyPromptTimeoutMs,
        parse: isAws ? keyPrompt.parseAws : (v) => JSON.parse(v),
        check: isAws
          ? (env) => backend.aws.callerIdentity({ region: env.AWS_REGION, env: { AWS_SESSION_TOKEN: '', ...env } })
          : async (c) => { const q = await backend.db.runQuery({ ...c, label: name }, 'SELECT 1'); return { text: q.label }; },
        keep: (v) => {   // memory only — never written anywhere
          if (!this._newKeys) Object.defineProperty(this, '_newKeys', { value: {}, enumerable: false, writable: true });
          this._newKeys[id] = isAws ? { AWS_SESSION_TOKEN: '', ...v } : { ...v, label: name };
          if (!isAws) backend.db.saveProfileFields(name, v);   // IP / port / DB / user for next time — never the password
        },
      });
    })();
    this._keyAsk[id] = { pending: ask };
    const r = await ask.catch((e) => ({ ok: false, reason: `the key form failed (${shortError(e)})` }));
    this._keyAsk[id] = r.ok ? {} : { done: r };
    if (r.ok && isAws) this.awsIds = {};
    return r;
  }

  /**
   * Video mode: 'native' = Playwright recordVideo (needs Playwright's ffmpeg),
   * 'screencast' = CDP screencast + MediaRecorder (no ffmpeg, Chromium-based browsers only).
   * opts.videoMode: 'auto' (default) | 'native' | 'screencast'
   */
  async _openContext(baseOptions, videoOn, tmpVideoDir, viewport) {
    const browser = await this.getBrowser();
    const chromiumBased = (this.opts.browser && this.opts.browser.name ? this.opts.browser.name : 'chromium') === 'chromium';
    if (!this.videoMode) {
      const m = this.opts.videoMode || 'auto';
      this.videoMode = m === 'auto' ? 'native' : m;
      if (this.videoMode === 'screencast' && !chromiumBased) this.videoMode = 'native';
    }
    if (videoOn && this.videoMode === 'native') {
      let ctx;
      try {
        ctx = await browser.newContext({ ...baseOptions, recordVideo: { dir: tmpVideoDir, size: viewport } });
        const page = await ctx.newPage();
        return { context: ctx, page, recorder: null };
      } catch (e) {
        if (ctx) await ctx.close().catch(() => {});
        if (!chromiumBased || (this.opts.videoMode && this.opts.videoMode !== 'auto')) throw e;
        console.log('   ℹ️  Playwright ffmpeg not available → recording video with Chrome screencast instead');
        this.videoMode = 'screencast';
      }
    }
    const context = await browser.newContext(baseOptions);
    const page = await context.newPage();
    if (this.scriptCheck) context.setDefaultTimeout(Number(this.opts.scriptCheckTimeout) || 8000);   // trial run: a wrong locator fails fast
    let recorder = null;
    if (videoOn && this.videoMode === 'screencast') {
      if (!this.encoderHost) this.encoderHost = new EncoderHost(this.browserType, this.launchOptions);
      recorder = new ScreencastRecorder(this.encoderHost);
      await recorder.start(page, viewport);
    }
    return { context, page, recorder };
  }

  baseResult(c, status, reason) {
    return {
      seq: null, id: c.id, title: c.title, priority: c.priority || '', preconditions: c.preconditions || '', testData: c.testData || '',
      expected: c.expected || '', status, reason: reason || '', actual: '', startedAt: null, endedAt: null, durationMs: 0,
      evidenceFolder: null, video: null, screenshots: [], notes: [],
      steps: (c.steps || []).map((s) => ({ no: s.no, action: s.action, data: s.data, expected: s.expected, actual: '', status: STATUS.NOT_RUN, reason: '', evidences: [], checks: [], timestamp: null })),
      source: c.source,
    };
  }

  /**
   * Not run in this run (no browser, no evidence folder). The reason is a short note (Notes column of the export).
   * as: 'NOT RUN' (shown CNT, default) | 'BLOCKED' | 'QA' | 'RETEST' | 'PASS' (already OK) | 'FAIL'
   */
  skip(idOrCase, reason = 'Not run in this run', { as = STATUS.NOT_RUN, note, keep = true } = {}) {
    const c = this.findCase(idOrCase);
    if (Array.isArray(this.opts.only) && this.opts.only.length && !this.opts.only.includes(c.id)) return null;   // createRun({ only: [ids] })
    if (keep && this._keepPrevious(c)) return;
    const r = this.baseResult(c, as, reason);
    r.executed = false;
    // note: the real reason (from PM / dev / the user) — written to the Notes column; generic reasons only fill an empty one
    r.note = note !== undefined ? note : reason;
    r.endedAt = nowIso();
    this.results.set(c.id, r);
    hist.saveState(this);
    const icon = { PASS: '✅', FAIL: '❌', BLOCKED: '⛔', 'IN PROGRESS': '⏳', QA: '❓', RETEST: '🔁' }[as] || '⚪';
    console.log(`${icon} ${c.id} ${lb(as)} (not run) — ${reason}`);
  }

  /**
   * Retest of the NG testcases (createRun({ rerun })): a testcase that is not retested keeps its result of the run being
   * retested (status, reason, evidence link, bug report). → true when kept.
   */
  _keepPrevious(c) {
    if (!this.rerunIds || this.rerunIds.has(c.id) || this.results.has(c.id)) return false;
    const was = this.rerunPrev && this.rerunPrev.get(c.id);
    const as = was && was.status !== 'SKIPPED' ? was.status : STATUS.IN_PROGRESS;
    const reason = was ? String(was.reason || '').replace(/^Kept from \S+ \(only NG testcases are retested\):?\s*/, '') : 'Not tested yet';
    this.skip(c.id, `Kept from ${was && was.keptFrom ? was.keptFrom : this.rerunFrom} (only NG testcases are retested)${reason ? ': ' + reason : ''}`, { as, note: was ? (was.note || reason) : '', keep: false });
    const r = this.results.get(c.id);
    r.keptFrom = (was && was.keptFrom) || this.rerunFrom;
    if (was) {
      const ev = was.keptEvidence || was.evidenceFolder;
      if (ev) r.keptEvidence = path.relative(this.dir, path.join(this.rerunPrevDir, ev)).split(path.sep).join('/');
      if (was.bugReport) r.bugReport = was.bugReport;
    }
    return true;
  }

  /**
   * A problem that came up during the run → "Run issues" sheet of report/test_report.xlsx.
   *   run.issue({ category: 'Environment' | 'Application' | 'Test data' | 'Testcase' | 'Requirement' | 'Tool' | 'Other',
   *               testcase: 'TC_001', issue: 'STG login page returned 503 for 5 minutes', impact: '…', action: '…' })
   */
  issue(info) {
    const x = typeof info === 'string' ? { issue: info } : { ...info };
    x.time = x.time || nowIso();
    this.issues.push(x);
    hist.saveState(this);
    console.log(`   ⚠️  Issue${x.testcase ? ' (' + x.testcase + ')' : ''}: ${x.issue}`);
  }

  /**
   * A testcase the ticket / screens need but the file does not have, or one that is not needed →
   * "Missing testcases" / "Redundant testcases" sheets. The user decides; the testcase file is not edited.
   *   run.testcaseGap({ type: 'missing', area: 'Profile screen', detail: 'No testcase for the [Cancel] button',
   *                     source: 'DOM' | 'Ticket' | 'Source code', suggestion: 'Verify the form closes without saving when [Cancel] is clicked',
   *                     priority: 'High' | 'Medium' | 'Low', testcase: 'related TC id' })
   *   run.testcaseGap({ type: 'redundant', testcase: 'TC_012', overlaps: 'TC_004', detail: '…', suggestion: 'Merge into TC_004' })
   */
  testcaseGap(info) { this.gaps.push({ type: info.type === 'redundant' ? 'redundant' : 'missing', ...info }); hist.saveState(this); }

  /** Waiting for Q&A / confirmation from PM or the customer: not run, status Q&A, reason in the notes. */
  qa(idOrCase, reason) { this.skip(idOrCase, reason || 'Waiting for an answer / confirmation from PM or the customer', { as: STATUS.QA, note: reason || '' }); }

  /** Mark a testcase as BLOCKED without executing (missing prerequisite/info/environment). */
  block(idOrCase, reason) {
    const c = this.findCase(idOrCase);
    if (this._keepPrevious(c)) return;
    const r = this.baseResult(c, STATUS.BLOCKED, reason);
    r.executed = false;   // not executed: regenerate-report must not re-derive it from its NOT RUN steps
    r.blockedBy = 'block';
    r.endedAt = nowIso();
    this.results.set(c.id, r);
    (this._blockedHere = this._blockedHere || new Set()).add(c.id);
    hist.saveState(this);
    console.log(`⛔ ${c.id} BLOCKED — ${reason}`);
  }

  /** Device matrix (mobile / tablet), resolved once: createRun({ devices, orientations }). */
  _devices(o = {}) {
    const list = o.devices !== undefined ? o.devices : this.opts.devices;
    if (!list || !list.length) return [];
    const key = JSON.stringify([list, o.orientations || this.opts.orientations]);
    this._devCache = this._devCache || {};
    if (!this._devCache[key]) this._devCache[key] = devicesLib.resolveDevices(loadPlaywright(), list, o.orientations || this.opts.orientations);
    return this._devCache[key];
  }

  /**
   * BLOCKED is for a testcase that could not be executed at all — never a replacement for an NG already seen.
   * Rerun on request (redo) / retest of an NG case that now ends BLOCKED (record already exists, data used up, …)
   * stays NG: on redo the NG evidence is put back and the blocked try goes to attempts/; on a retest (new folder) the
   * case stays NG with the reason and a pointer to the earlier evidence.
   */
  _keepNgOverBlocked(c, r, redoOf, dir) {
    if (r.status !== STATUS.BLOCKED || (r.scriptErrors || []).some((e) => e.kind === 'script')) return;
    const prev = redoOf && this.opts.rerunReason === 'rerun' ? redoOf : this.rerunPrev ? this.rerunPrev.get(c.id) : null;
    if (!prev || prev.status !== STATUS.FAIL) return;
    const why = String(r.reason || (r.setupError && r.setupError.reason) || 'could not run').slice(0, 200);
    const stamp = new Date(); const tag = `${pad2(stamp.getDate())}${pad2(stamp.getMonth() + 1)}_${pad2(stamp.getHours())}${pad2(stamp.getMinutes())}${pad2(stamp.getSeconds())}`;
    if (prev === redoOf) {
      const aside = this._redoAside && this._redoAside[c.id] && fs.existsSync(this._redoAside[c.id]) ? path.basename(this._redoAside[c.id]) : null;   // the evidence moved aside by THIS rerun
      const blockedDir = path.join(dir, 'attempts', `rerun_blocked_${tag}`);
      fs.mkdirSync(blockedDir, { recursive: true });
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (!['script', 'attempts'].includes(e.name)) moveInto(path.join(dir, e.name), path.join(blockedDir, e.name));
      if (aside) { const a = path.join(dir, 'attempts', aside); for (const e of fs.readdirSync(a)) moveInto(path.join(a, e), path.join(dir, e)); try { fs.rmdirSync(a); } catch (_) { /* keep */ } }
      const keep = { seq: r.seq, evidenceFolder: r.evidenceFolder, caseScript: r.caseScript, caseScriptPath: r.caseScriptPath };
      for (const k of Object.keys(r)) delete r[k];
      Object.assign(r, JSON.parse(JSON.stringify(prev)), keep);
      r.keptFrom = 'previous run in this folder';
      if (prev.bugReport && this.staleBugReports) this.staleBugReports = this.staleBugReports.filter((b) => b !== prev.bugReport);   // its bug report is still right
      r.notes = [...(r.notes || []), `Run again on request ${tag}: BLOCKED (${why}) - the case could not be executed this time, so the earlier NG stays (evidence of the blocked try in attempts/rerun_blocked_${tag}/)`];
    } else {
      const ref = `${this.rerunFrom}/${prev.evidenceFolder || 'evidences'}`;
      r.keptFrom = ref;
      r.setupError = { status: STATUS.FAIL, reason: `Still NG (from ${this.rerunFrom}): ${String(prev.reason || '').slice(0, 200)} - retest could not run: ${why}` };
      this._finalizeCase(r);
      r.note = `NG kept - the retest was BLOCKED (${why}), so the NG of ${this.rerunFrom} stands. Evidence of the NG: ${ref}`;
      r.notes.push(r.note);
    }
    console.log(`   ↩️  ${c.id}: rerun BLOCKED (${why.slice(0, 80)}) → stays NG`);
  }

  /**
   * Languages of a testcase: run.case(.., { languages }) > "Languages: JA, EN" in the testcase > createRun({ languages }).
   * Run variants = devices (or PC) × languages; one context / video / sub-folder each.
   */
  _languages(o = {}, c = null) {
    if (o.languages !== undefined) return langLib.parse(o.languages);
    const fromCase = c ? langLib.fromCase(c) : [];
    return fromCase.length ? fromCase : langLib.parse(this.opts.languages);
  }

  _variants(o = {}, c = null) { return langLib.variants(this._devices(o), this._languages(o, c)); }

  /**
   * Execute one testcase in its own browser context with its own video.
   * options: { video=true, caption=true, contextOptions, highlightMs, errorCase, devices, orientations,
   *            bug: { screen, function, summary, platform } }
   * With devices (mobile / tablet) the testcase runs once per device × orientation (own context, video, sub-folder).
   */
  /** Trial run result: which cases need a script fix before the real run. Writes script-check.json in the temp folder. */
  async _finishScriptCheck() {
    const rows = [];
    for (const r of this.results.values()) {
      if (!r || r.executed === false) continue;            // skipped by the Status column / error-message scope
      const errs = [...(r.scriptErrors || [])];
      for (const st of r.steps || []) if (/no check recorded/i.test(st.reason || '')) errs.push({ step: st.no, kind: 'script', error: 'step has no check: add ev.expect* / ev.screenshot with the expected result' });
      const verdict = errs.some((e) => e.kind === 'script') ? 'FIX SCRIPT'
        : errs.length ? 'CHECK LOCATOR'            // element not found / ambiguous: fix the locator, or a real app issue
          : r.status === STATUS.BLOCKED ? 'BLOCKED' : 'SCRIPT OK';
      const row = { id: r.id, verdict, status: r.status, reason: r.reason || '', scriptErrors: errs };
      // the saved run_case.js must work on its own too (catches variables from outside the case function)
      if (verdict === 'SCRIPT OK' && r.caseScriptPath && this.opts.verifyCaseScripts !== false) {
        const ba = this._basicAuthCreds || (this.opts.basicAuth && typeof this.opts.basicAuth === 'object' ? this.opts.basicAuth : (this._basicAuthDone ? false : undefined));
        const v = await require('./case-script').verifyCaseScript(r.caseScriptPath, { basicAuth: ba });
        row.caseScript = v.ok ? 'OK' : 'FAILS ON ITS OWN';
        if (!v.ok) { row.verdict = 'FIX SCRIPT'; row.scriptErrors = [{ step: 'run_case.js', kind: 'script', error: `saved script fails when run on its own (use only tc / ev / require / scriptPrelude inside the case): ${v.output.replace(/\s+/g, ' ').slice(0, 300)}` }]; }
      }
      rows.push(row);
    }
    const file = path.join(this.dir, 'script-check.json');
    fs.writeFileSync(file, JSON.stringify({ testcaseFile: this.testcaseFile, at: nowIso(), cases: rows }, null, 2));
    if (this.browser) await this.browser.close().catch(() => {});
    if (this.renderCtx) await this.renderCtx.close().catch(() => {});
    if (this.encoderHost) await this.encoderHost.close();
    const bad = rows.filter((x) => x.verdict !== 'SCRIPT OK');
    console.log('\n================ SCRIPT CHECK (trial run, no evidence kept) ================');
    for (const x of rows) {
      console.log(`   ${x.verdict === 'SCRIPT OK' ? '✅' : x.verdict === 'BLOCKED' ? '⛔' : '🔧'} ${x.id}: ${x.verdict}${x.status === STATUS.FAIL && !x.scriptErrors.length ? ' (script ran; app result NG: ' + x.reason + ')' : ''}`);
      for (const e of x.scriptErrors) console.log(`        step ${e.step} · ${e.kind}: ${e.error}`);
      if (x.verdict === 'BLOCKED' && x.reason) console.log(`        ${x.reason}`);
    }
    console.log(`Script OK ${rows.length - bad.length}/${rows.length}${bad.length ? ` — fix: ${bad.filter((x) => x.verdict !== 'BLOCKED').map((x) => x.id).join(', ') || '-'}` : ''}\n📄 ${file}`);
    return { scriptCheck: true, dir: this.dir, file, cases: rows, ok: bad.every((x) => x.verdict === 'BLOCKED') };
  }

  async case(idOrCase, fn, options = {}) {
    const c = this.findCase(idOrCase);
    if (Array.isArray(this.opts.only) && this.opts.only.length && !this.opts.only.includes(c.id)) return null;   // createRun({ only: [ids] })
    if (this.resumedIds && this.resumedIds.has(c.id)) {
      const done = this.results.get(c.id);
      console.log(`↪️  ${c.id} already done in ${this.resumeFrom} (${done.status}) — kept`);
      return done;
    }
    // run.block(id) earlier in this run: keep BLOCKED, never execute and overwrite it
    if (this._blockedHere && this._blockedHere.has(c.id)) { console.log(`⛔ ${c.id} kept BLOCKED (run.block earlier in this run) — not executed`); return this.results.get(c.id); }
    if (this._keepPrevious(c)) return this.results.get(c.id);
    // Status / Bug columns of the testcase file: only Open / In progress run; Blocked / CNT skipped; bug → retest only
    const st = require('./case-status').decide(c, this.opts);
    if (!st.run) { this.skip(c.id, st.reason, { as: st.as, note: st.note }); return this.results.get(c.id); }
    // error-message testcases run in full regression (or when asked); a happy-case run skips them
    const errorCase = options.errorCase !== undefined ? !!options.errorCase : this.isErrorCase(c);
    if (errorCase && !this.runsErrorCases()) {
      this.skip(c.id, 'Error-message testcase - not in a happy-case run (runs in full regression or when asked)');
      return this.results.get(c.id);
    }
    const redoOf = this.redo && this.redo.get(c.id);
    const seq = redoOf && redoOf.seq ? redoOf.seq : ++this.seq;
    const folder = redoOf && redoOf.evidenceFolder ? path.basename(redoOf.evidenceFolder) : `case_${pad2(seq)}_${safeName(c.id)}`;
    const dir = path.join(this.evidenceDir, folder);
    fs.mkdirSync(dir, { recursive: true });
    if (redoOf) {
      // evidence of the broken script is not a test result: kept aside in attempts/before_script_fix/ (nothing deleted)
      const stamp = new Date(); const hhmm = `${pad2(stamp.getHours())}${pad2(stamp.getMinutes())}${pad2(stamp.getSeconds())}`;
      const aside = path.join(dir, 'attempts', this.opts.rerunReason === 'rerun' ? `before_rerun_${pad2(stamp.getDate())}${pad2(stamp.getMonth() + 1)}_${hhmm}` : 'before_script_fix');
      fs.mkdirSync(aside, { recursive: true });
      (this._redoAside = this._redoAside || {})[c.id] = aside;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (!['script', 'attempts'].includes(e.name)) moveInto(path.join(dir, e.name), path.join(aside, e.name));
      if (redoOf.bugReport) {
        (this.staleBugReports = this.staleBugReports || []).push(redoOf.bugReport);
        if (this.opts.rerunReason !== 'rerun') {   // script fixed: the NG came from the script, not the product
          try {
            const bj = path.join(path.dirname(path.resolve(path.dirname(this.testcaseFile), redoOf.bugReport)), 'bug.json');
            const j = JSON.parse(fs.readFileSync(bj, 'utf8')); j.invalid = true; j.invalidReason = `written with a broken script; ${c.id} run again after the script fix (${nowIso().slice(0, 16)})`;
            fs.writeFileSync(bj, JSON.stringify(j, null, 2), 'utf8');
          } catch (_) { /* no bug.json */ }
        }
      }
      console.log(this.opts.rerunReason === 'rerun' ? `🔁 ${c.id}: run again on request in ${folder} (previous: ${lb(redoOf.status)})` : `🛠️  ${c.id}: script fixed → run again in ${folder}`);
    }
    const r = this.baseResult(c, STATUS.NOT_RUN);
    if (redoOf && this.opts.rerunReason === 'rerun') r.notes.push(`Run again on request ${nowIso().slice(0, 16).replace('T', ' ')} (previous result: ${lb(redoOf.status)}; old evidence in attempts/)`);
    if (st.reason) r.notes.push(st.reason);
    if (this.rerunIds || st.retest) { r.retest = true; if (this.rerunIds) r.notes.push(`Retest of an NG testcase of ${this.rerunFrom}`); }
    r.seq = seq; r.evidenceFolder = `evidences/${folder}`; r.startedAt = nowIso();
    this.results.set(c.id, r);

    const o = { ...(this.opts.caseDefaults || {}), ...options };
    const t0 = Date.now();
    console.log(`\n▶️  [${seq}] ${c.id} — ${c.title}`);
    const devices = this._variants(o, c);
    if (!devices.length) {
      await this._executeWithRetry(c, r, fn, o, dir, folder, null);
    } else {
      const subs = [];
      for (const d of devices) {
        console.log(`   ${d.lang && d.name === 'PC' ? '🌐' : '📱'} ${d.label}`);
        const sub = this.baseResult(c, STATUS.NOT_RUN);
        sub.seq = seq;
        const sd = path.join(dir, d.slug);
        fs.mkdirSync(sd, { recursive: true });
        await this._executeWithRetry(c, sub, fn, o, sd, folder, d);
        this._finalizeCase(sub);
        console.log(`   ${sub.status === STATUS.PASS ? '✅' : sub.status === STATUS.FAIL ? '❌' : '⛔'} ${d.label}: ${lb(sub.status)}${sub.reason ? ' — ' + sub.reason : ''}`);
        subs.push({ device: d, r: sub });
      }
      devicesLib.mergeDeviceResults(r, subs);
      r.pageIssues = subs.flatMap((x) => (x.r.pageIssues || []).map((i) => ({ ...i, device: x.device.label })));
    }

    this._finalizeCase(r);
    this._keepNgOverBlocked(c, r, redoOf, dir);
    r.endedAt = nowIso(); r.durationMs = Date.now() - t0;
    if (r.status === STATUS.FAIL && this.opts.bugReports !== false && !r.keptFrom) {
      try {
        const b = writeBugReport(this, c, r, { ...(o.bug || {}), ...(r.bugInfo || {}) });
        if (b) { r.bugReport = path.relative(path.dirname(this.testcaseFile), b.txt).split(path.sep).join('/'); this.bugs.push({ id: c.id, ...b }); console.log(`   🐞 Bug report: ${r.bugReport}`); }
      } catch (e) { r.notes.push(`Bug report not written: ${shortError(e)}`); }
    }
    // script/run_case.js — the code of this testcase, runnable by hand (only when the script itself ran without errors)
    if (this.opts.caseScripts !== false && !(r.scriptErrors || []).length && typeof fn === 'function') {
      try {
        const f = require('./case-script').writeCaseScript(this, c, fn, options, dir);
        r.caseScript = path.relative(dir, f).split(path.sep).join('/'); r.caseScriptPath = f;
        if (!this.scriptCheck) console.log(`   🧾 Script: ${r.evidenceFolder}/${r.caseScript}`);
      } catch (e) { r.notes.push(`Case script not saved: ${shortError(e)}`); }
    }
    // NG in an earlier run, OK now → evidence of the bug run + the fixed run side by side (bug_vs_fixed/compare.html)
    try {
      const fc = require('./fix-compare').writeFixCompare(this, c, r, dir, redoOf);
      if (fc) { console.log(`   🔀 Bug → fixed: ${r.evidenceFolder}/${fc.html} (NG evidence from ${fc.from})`); }
    } catch (e) { r.notes.push(`Bug → fixed comparison not written: ${shortError(e)}`); }
    writeCaseEvidenceReport(path.join(dir, 'evidence-report.md'), r);
    hist.saveState(this);
    const icon = { PASS: '✅', FAIL: '❌', BLOCKED: '⛔', 'IN PROGRESS': '⏳', 'NOT RUN': '⚪', SKIPPED: '⚪' }[r.status] || '';
    console.log(`   ${icon} ${c.id}: ${lb(r.status)}${r.reason ? ' — ' + r.reason : ''}`);
    return r;
  }

  /** One execution of the testcase: own context + video in dir (device = mobile / tablet profile, or null for PC). */
  /**
   * Why a case did not pass: 'script' (code error in the test script — never a product bug), 'timeout' (element / state not
   * reached in time, element not found, network hiccup — may be slowness), 'assertion' (the page answered but the value
   * differs), or null (passed / blocked on purpose).
   */
  _failureKind(r) {
    const errs = r.scriptErrors || [];
    if (errs.some((e) => e.kind === 'script')) return 'script';
    if (r.status !== STATUS.FAIL && r.status !== STATUS.BLOCKED) return null;
    const text = [r.reason, r.setupError && r.setupError.reason, ...(r.steps || []).filter((x) => x.status === STATUS.FAIL || x.status === STATUS.BLOCKED)
      .map((x) => `${x.reason} ${x.actual || ''} ${(x.checks || []).filter((k) => !k.ok).map((k) => `${k.detail || ''} ${k.actual || ''}`).join(' ')}`)].join(' ');
    if (r.status === STATUS.BLOCKED) return /net::ERR_(TIMED_OUT|CONNECTION_RESET|NETWORK_CHANGED)|ECONNRESET|socket hang up|Timeout \d+ms exceeded/i.test(text) ? 'timeout' : null;
    if (errs.length || /timeout|timed out|exceeded|not visible|element not found|not found|waiting for|did not appear|not attached|detached|intercepts pointer events|not displayed|no error message shown|no message appeared/i.test(text)) return 'timeout';
    return 'assertion';
  }

  /**
   * Runs the case; when it fails because of a timeout it runs again (up to retries.timeout attempts, default 5), each
   * time at normal pace with longer waits; a value that differs is confirmed once more (retries.fail, default 2).
   * A code error in the script is not retried and is never reported as a product bug (BLOCKED "Script error").
   * Earlier attempts are kept in attempts/attempt_N/.
   */
  async _executeWithRetry(c, r, fn, o, dir, folder, device) {
    const rt = { timeout: 5, fail: 2, ...(typeof this.opts.retries === 'number' ? { timeout: this.opts.retries, fail: Math.min(2, this.opts.retries) } : this.opts.retries || {}), ...(o.retries || {}) };
    // a case that creates / changes / deletes data is NOT run a second time automatically: the retry would find the
    // record of attempt 1 and hide the real NG. Detected from the testcase text; run.case(id, fn, { changesData: false })
    // or { retries: {…} } overrides.
    const changesData = o.changesData !== undefined ? !!o.changesData : changesDataCase(c);
    if (changesData && !o.retries) { rt.timeout = 1; rt.fail = 1; if (!this.scriptCheck) r.notes.push('Creates / changes data - no automatic second run (an NG is never hidden by a retry)'); }
    if (this.scriptCheck) { rt.timeout = 1; rt.fail = 1; }
    const keep = { seq: r.seq, evidenceFolder: r.evidenceFolder, startedAt: r.startedAt, notes: [...(r.notes || [])], retest: r.retest };
    const history = []; let attempt = 0; let kind = null; let lastFail = null;
    // attempts/attempt_N of an earlier run of this case (rerun on request) are kept: this run gets its own names
    const t = new Date(); const runTag = (fs.existsSync(path.join(dir, 'attempts')) && fs.readdirSync(path.join(dir, 'attempts')).some((n) => /^attempt_\d/.test(n))) ? `_${pad2(t.getHours())}${pad2(t.getMinutes())}${pad2(t.getSeconds())}` : '';
    const attemptDir = (n) => path.join(dir, 'attempts', `attempt_${n}${runTag}`);
    for (;;) {
      attempt++;
      if (attempt > 1) {
        const old = attemptDir(attempt - 1);
        fs.mkdirSync(old, { recursive: true });
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isFile() || e.name === 'diagnosis') moveInto(path.join(dir, e.name), path.join(old, e.name));
        for (const k of Object.keys(r)) delete r[k];
        Object.assign(r, this.baseResult(c, STATUS.NOT_RUN), keep, { notes: [...keep.notes] });
      }
      this._attempt = attempt;
      await this._execute(c, r, fn, o, dir, folder, device);
      this._finalizeCase(r);
      kind = this._failureKind(r);
      if (r.status === STATUS.FAIL && kind !== 'script') lastFail = { attempt, kind, r: JSON.parse(JSON.stringify(r)) };
      if (!kind || kind === 'script') break;
      const max = kind === 'timeout' ? rt.timeout : rt.fail;
      history.push({ attempt, status: r.status, kind, reason: r.reason });
      if (attempt >= max) break;
      console.log(`   🔁 ${kind === 'timeout' ? 'Timeout / element not reached' : 'Value differs'} → attempt ${attempt + 1}/${max} (normal pace, waits x${(1 + attempt * 0.5).toFixed(1)})`);
    }
    this._attempt = 1;
    // BLOCKED = the case could not be executed. An attempt that ran and showed NG keeps the case NG: a retry that is
    // then stopped (e.g. the record created by attempt 1 already exists, data used up) does not turn the NG into BLOCKED.
    if (lastFail && r.status !== STATUS.FAIL && r.status !== STATUS.PASS && lastFail.attempt < attempt) {
      const blockedReason = r.reason || (r.setupError && r.setupError.reason) || r.status;
      const ng = attemptDir(lastFail.attempt);
      const later = attemptDir(attempt);
      fs.mkdirSync(later, { recursive: true });
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isFile() || e.name === 'diagnosis') moveInto(path.join(dir, e.name), path.join(later, e.name));
      if (fs.existsSync(ng)) for (const e of fs.readdirSync(ng)) moveInto(path.join(ng, e), path.join(dir, e));
      try { fs.rmdirSync(ng); } catch (_) { /* not empty */ }
      for (const k of Object.keys(r)) delete r[k];
      Object.assign(r, lastFail.r);
      kind = lastFail.kind;
      history.push({ attempt, status: STATUS.BLOCKED, kind: 'blocked', reason: blockedReason });
      r.notes.push(`Attempt ${attempt} could not run (${String(blockedReason).slice(0, 160)}) - most likely the data / state left by attempt ${lastFail.attempt}; the NG of attempt ${lastFail.attempt} is the result (evidence of attempt ${attempt} in attempts/${path.basename(later)}/)`);
      console.log(`   ↩️  Attempt ${attempt} BLOCKED by the state left by attempt ${lastFail.attempt} → keep the NG of attempt ${lastFail.attempt}`);
    }
    r.attempts = attempt; r.failureKind = kind || null;
    if (attempt > 1) r.attemptHistory = history;
    if (kind === 'script') {
      // the failing step becomes BLOCKED "Script error" (so _finalizeCase keeps it; no bug report is written)
      r.scriptError = true;
      for (const e of r.scriptErrors.filter((x) => x.kind === 'script')) {
        const st = (r.steps || []).find((x) => x.no === e.step);
        if (st) { st.status = STATUS.BLOCKED; st.reason = `Script error (not a product bug) - fix the test script: ${e.error}`; }
        else if (r.setupError) { r.setupError.status = STATUS.BLOCKED; r.setupError.reason = `Script error (not a product bug) - fix the test script: ${e.error}`; }
      }
      this._finalizeCase(r);
    } else if (!kind && attempt > 1) {
      r.notes.push(`Passed on attempt ${attempt} of ${attempt} (attempt 1: ${history[0].reason.slice(0, 150)}) - slowness, not a bug`);
    }
    if (r.status === STATUS.FAIL && (kind === 'assertion' || kind === 'timeout')) {
      // Notes column + reports: say clearly WHY this is NG, so nobody takes it for a script problem
      const st = (r.steps || []).find((x) => x.status === STATUS.FAIL) || {};
      const k = (st.checks || []).find((x) => !x.ok) || {};
      const exp = k.description || st.expected || '';
      const act = String(k.actual || k.detail || st.actual || '').slice(0, 200);
      r.note = kind === 'assertion'
        ? `NG - product issue, not a script error: the page loaded fully, the element was found and the check ran (${attempt} attempt${attempt > 1 ? 's' : ''}, same result). Step ${st.no || '?'} expected: ${exp}. Actual: ${act}.`
        : `NG - not reached in ${attempt} attempt${attempt > 1 ? 's' : ''} (page fully loaded, waits up to x${(1 + (attempt - 1) * 0.5).toFixed(1)}): Step ${st.no || '?'} ${exp}. Actual: ${act}. Script checked against the page (diagnosis/).`;
      r.notes.push(r.note);
    }
    if (kind && kind !== 'script' && attempt > 1 && r.status !== STATUS.FAIL) {
      r.notes.push(`Same result in ${attempt} attempts (normal pace, waits up to x${(1 + (attempt - 1) * 0.5).toFixed(1)})${kind === 'timeout' ? ' - check the locator in diagnosis/ before reporting a bug' : ''}`);
    }
  }

  async _execute(c, r, fn, o, dir, folder, device) {
    const videoOn = o.video !== false && this.opts.video !== false;
    const devOpts = device ? device.contextOptions : {};
    const viewport = devOpts.viewport || (o.contextOptions && o.contextOptions.viewport) || (this.opts.contextOptions && this.opts.contextOptions.viewport) || { width: 1366, height: 768 };
    const tmpVideoDir = path.join(dir, '.video_tmp');
    let context; let page; let tc; let recorder = null;
    try {
      const basicAuth = await this._basicAuthCredentials();
      ({ context, page, recorder } = await this._openContext({
        viewport,
        baseURL: this.opts.baseURL,
        ignoreHTTPSErrors: true,
        ...(this.opts.contextOptions || {}),
        ...(o.contextOptions || {}),
        ...devOpts,
        ...(basicAuth ? { httpCredentials: basicAuth } : {}),
      }, videoOn, tmpVideoDir, viewport));
      if (o.caption !== false && this.opts.caption !== false) {
        await context.addInitScript(hl.captionInitScript(), device ? `${folder} • ${device.label}` : `${folder}`);
      }
      await installMask(page, this.opts);
      if (device && device.lang) await langLib.applySwitch(context, this.opts.baseURL, this.opts.languageSwitch, device.language);
      const att = this._attempt || 1; const pace = att > 1 ? Math.min(this.speed, 1) : this.speed;   // retries run at normal pace
      if (att > 1) context.setDefaultTimeout(Math.round(30000 * (1 + (att - 1) * 0.5)));
      tc = new CaseRun(this, c, r, { dir, folder, page, context, highlightMs: o.highlightMs || this.opts.highlightMs || Math.max(350, Math.round(700 / pace)) });
      tc.attempt = att; tc.timeoutScale = 1 + (att - 1) * 0.5; tc.speed = pace;
      tc.basicAuth = basicAuth;
      tc.scriptCheck = this.scriptCheck;
      tc.device = device;
      tc.lang = device && device.lang ? device.lang : null; tc.language = device && device.language ? device.language : null;
      tc._watchPage(page, 'main');
      if (videoOn && o.loadingPage !== false && this.opts.loadingPage !== false) {
        const name = String(this.opts.appName || 'the application').replace(/[<>&]/g, '');
        await page.setContent(`<!DOCTYPE html><html><body style="margin:0;display:grid;place-items:center;height:100vh;font:20px sans-serif;background:#f4f6f8;color:#333">Opening ${name}…</body></html>`, { waitUntil: 'domcontentloaded', timeout: 5000 }).catch(() => {});
      }
      await fn(tc);
    } catch (err) {
      // Error outside a step = setup / precondition problem → BLOCKED (unless a verification failed)
      const st = err && err.name === 'VerificationError' ? STATUS.FAIL : STATUS.BLOCKED;
      r.setupError = { status: st, reason: shortError(err) };
      const sp = scriptProblem(err);
      if (sp) (r.scriptErrors = r.scriptErrors || []).push({ step: 'setup', kind: sp, error: shortError(err) });
      if (page) await this._failShot(page, dir, r, 'setup_fail').catch(() => {});
      console.log(`   ⚠️  ${st}: ${shortError(err)}`);
    } finally {
      let video = null;
      const vName = `execution_${safeName(c.id)}${device ? '_' + device.slug : ''}.webm`;
      if (recorder) {
        try { if (await recorder.stop(path.join(dir, vName))) r.video = vName; } catch (e) { r.notes.push(`Video not saved: ${shortError(e)}`); }
      }
      try { video = page && page.video(); } catch (_) { video = null; }
      if (tc && tc.scriptErrors) r.scriptErrors = [...(r.scriptErrors || []), ...tc.scriptErrors];
      if (tc && tc.pageIssues && tc.pageIssues.length) r.pageIssues = tc.pageIssues.map(({ at, ...i }) => i).slice(0, 50);
      if (tc && tc.extraContexts) for (const x of tc.extraContexts) await x.close().catch(() => {});
      if (context) await context.close().catch(() => {});
      if (video) {
        try { await video.saveAs(path.join(dir, vName)); await video.delete().catch(() => {}); r.video = vName; } catch (e) { r.notes.push(`Video not saved: ${shortError(e)}`); }
      }
      fs.rmSync(tmpVideoDir, { recursive: true, force: true });
    }
  }

  async _failShot(page, dir, r, name) {
    const file = `${name}.png`;
    await page.screenshot({ path: path.join(dir, file), fullPage: false, timeout: 5000 });
    r.screenshots.push({ file, label: 'Failure / setup error state', step: null, timestamp: nowIso() });
  }

  _finalizeCase(r) {
    const st = r.steps.map((s) => s.status);
    const executed = r.steps.filter((s) => s.status !== STATUS.NOT_RUN);
    if (st.includes(STATUS.FAIL)) {
      r.status = STATUS.FAIL;
      const s = r.steps.find((x) => x.status === STATUS.FAIL); r.reason = `Step ${s.no}: ${s.reason}`;
    } else if (r.setupError && r.setupError.status === STATUS.FAIL) {
      r.status = STATUS.FAIL; r.reason = r.setupError.reason;
    } else if (st.includes(STATUS.BLOCKED)) {
      r.status = STATUS.BLOCKED;
      const s = r.steps.find((x) => x.status === STATUS.BLOCKED); r.reason = `Step ${s.no}: ${s.reason}`;
    } else if (r.setupError) {
      r.status = STATUS.BLOCKED; r.reason = `Precondition/setup: ${r.setupError.reason}`;
    } else if (!r.steps.length) {
      r.status = STATUS.BLOCKED; r.reason = 'Testcase has no steps to verify';
    } else if (executed.length === r.steps.length) {
      r.status = STATUS.PASS;
    } else if (!executed.length) {
      r.status = STATUS.IN_PROGRESS; r.reason = 'Not finished - no step was executed';
    } else {
      r.status = STATUS.BLOCKED;
      r.reason = `Steps not executed: ${r.steps.filter((s) => s.status === STATUS.NOT_RUN).map((s) => s.no).join(', ')}`;
    }
    if (!r.actual) {
      const last = [...r.steps].reverse().find((s) => s.actual);
      r.actual = r.status === STATUS.PASS ? (last ? last.actual : 'All expected results verified')
        : r.steps.filter((s) => s.actual && s.status !== STATUS.PASS).map((s) => `Step ${s.no}: ${s.actual}`).join('\n') || r.reason;
    }
  }

  /** Close browser, mark untouched cases In progress (not tested yet) and write every report. */
  async finish(extra = {}) {
    if (this.scriptCheck) return this._finishScriptCheck();
    for (const c of this.parsed.cases) {
      if (Array.isArray(this.opts.only) && this.opts.only.length && !this.opts.only.includes(c.id)) continue;
      if (!this.results.has(c.id) && !this._keepPrevious(c)) this.results.set(c.id, this.baseResult(c, STATUS.IN_PROGRESS, 'Not tested yet - not reached in this run'));
    }
    this.scriptFixNeeded = [...this.results.values()].filter((r) => r && r.scriptError).map((r) => r.id);
    const only = Array.isArray(this.opts.only) && this.opts.only.length ? new Set(this.opts.only) : null;
    const ordered = this.parsed.cases.filter((c) => !only || only.has(c.id)).map((c) => this.results.get(c.id));
    // retest run: the status each retested case had before (template export writes NG→OK / NG→NG)
    if (this.rerunPrev) ordered.forEach((r) => { const was = r && !r.keptFrom && this.rerunPrev.get(r.id); if (was) r.prevStatus = was.status; });
    // compare with the previous run of the same testcase file (statuses + screenshots); the pixel diff runs in the browser
    let comparison = null; let visual = null;
    const prev = this.opts.compare === false ? null : hist.resolveRunDir(this.testcaseFile, 'latest', { exclude: this.dir, completeOnly: true });
    if (prev) {
      comparison = hist.compareRuns(prev, ordered);
      if (this.opts.visualDiff !== false && this.browser) {
        try { visual = await hist.visualDiff(this, prev, ordered, { threshold: this.opts.visualDiffThreshold }); } catch (e) { this.runWarnings.push(`Visual comparison skipped: ${shortError(e)}`); console.log(`   ⚠️  Visual comparison skipped: ${shortError(e)}`); }
      }
    }
    if (this.browser) await this.browser.close().catch(() => {});
    if (this.renderCtx) await this.renderCtx.close().catch(() => {});
    if (this.encoderHost) await this.encoderHost.close();
    const data = {
      run: {
        folder: this.dir, testcaseFile: this.testcaseFile, inputFormat: this.parsed.format,
        startedAt: this.startedAt, endedAt: nowIso(), baseURL: this.opts.baseURL || '',
        browser: this.browserLabel || (this.opts.browser && this.opts.browser.name) || 'chromium', videoMode: this.videoMode || '', awsIdentity: this.awsIds ? Object.values(this.awsIds).map((x) => x.text).join('; ') : '', environment: this.opts.environment || '', scope: this.isRegression() ? 'Full regression (error-message testcases included)' : `Happy case${this.runsErrorCases() ? ' + error-message testcases (asked)' : ' (error-message testcases skipped)'}`,
        statusLabels: this.opts.statusLabels, resultFormat: this.opts.resultFormat || 'auto', resumedFrom: this.resumeFrom || '', rerunOf: this.rerunFrom || '', retest: !!(this.rerunFrom || this.opts.retest), devices: this._devices().map((d) => d.label), languages: langLib.parse(this.opts.languages).map((l) => l.label),
        pic: (this.opts.writeBack && this.opts.writeBack.pic) || this.opts.pic || '', dateFormat: (this.opts.writeBack && this.opts.writeBack.dateFormat) || this.opts.dateFormat || '',
        parserWarnings: this.parsed.warnings, analysisReport: fs.existsSync(path.join(this.reportDir, 'pre-execution-analysis.md')) ? 'pre-execution-analysis.md' : null,
        ...extra,
      },
      summary: summarize(ordered),
      cases: ordered,
      comparison,
      visualDiff: visual,
      bugs: this.bugs.map((b) => ({ id: b.id, attempt: b.attempt, title: b.title, file: path.relative(path.dirname(this.testcaseFile), b.txt).split(path.sep).join('/') })),
    };
    const sgList = require('./testcase-suggestions').collect(ordered, this.parsed.cases);
    const findings = require('./run-findings');
    data.issues = findings.collectIssues(this, ordered);
    data.gaps = findings.collectGaps(this, ordered, sgList);
    const files = await writeAllReports(this.dir, data, this.parsed);
    const extraLinks = [];
    // createRun({ writeBack: { pic, dateFormat } }): results into the testcase file itself (first run → Result / Date /
    // PIC, later runs → Re-test columns only; the first result is never changed; a copy is kept in _old/testcase/)
    if (this.opts.writeBack) {
      try {
        const wbOpts = typeof this.opts.writeBack === 'object' ? this.opts.writeBack : {};
        const res = await require('./result-writeback').fillResults(wbOpts.file || this.testcaseFile, [{ data, folder: this.dir }], { pic: data.run.pic, dateFormat: data.run.dateFormat });
        const n = (k) => res.written.filter((x) => x.did === k).length;
        console.log(`🖊️  Results written into ${path.basename(res.file)}: ${n('first')} first result(s), ${n('retest')} re-test(s), ${n('kept')} kept${res.backup ? ` (copy before: ${path.relative(path.dirname(res.file), res.backup)})` : ''}`);
        if (res.sheetsWithoutTemplate.length) console.log(`   ⚠️  No Result / Re-test result columns in sheet(s) ${res.sheetsWithoutTemplate.join(', ')} - not written`);
      } catch (e) { console.log(`   ⚠️  Results not written into the testcase file: ${shortError(e)}`); this.runWarnings.push(`writeBack: ${shortError(e)}`); }
    }
    const put = (name, text, label) => { const p = path.join(this.reportDir, name); fs.writeFileSync(p, text, 'utf8'); files.push(p); extraLinks.push(`- [${label}](${name})`); };
    if (comparison) put('comparison.md', hist.comparisonMd(comparison), `Comparison with ${comparison.previous}: ${comparison.newFail.length} new ${lb('FAIL')}, ${comparison.fixed.length} fixed, ${comparison.stillFail.length} still ${lb('FAIL')}`);
    if (visual) put('visual-diff.md', hist.visualDiffMd(visual), `Screen changes vs ${visual.previous}: ${visual.changed.length} of ${visual.compared} screenshots changed`);
    if (this.opts.testcaseSuggestions !== false) {
      const sg = require('./testcase-suggestions');
      const list = sgList;
      put('testcase_suggestions.md', sg.suggestionsMd(list, path.basename(this.testcaseFile)), `Testcase update suggestions (${list.length} testcase(s))`);
    }
    if (this.opts.evidenceExcel !== false && ordered.some((c) => c.evidenceFolder)) {
      try { const x = path.join(this.reportDir, 'evidence.xlsx'); await require('./evidence-excel').writeEvidenceExcel(x, data); files.push(x); extraLinks.push('- [Evidence workbook (Excel)](evidence.xlsx)'); } catch (e) { console.log(`   ⚠️  evidence.xlsx not written: ${shortError(e)}`); }
    }
    if (this.opts.testReport !== false) {
      try {
        const x = path.join(this.reportDir, 'test_report.xlsx');
        const tr = await require('./test-report').writeRunReport(x, data);
        files.push(x); extraLinks.push(`- [Test report (Excel) — ${tr.rows} testcase(s)${tr.retestOnly ? ', retest: non-OK testcases only' : ''}; ${tr.issues} run issue(s), ${tr.missing} missing / ${tr.redundant} redundant testcase(s)](test_report.xlsx)`);
        console.log(`📝 Test report: ${tr.issues} run issue(s) | ${tr.missing} missing testcase(s) | ${tr.redundant} redundant testcase(s) → report/test_report.xlsx`);
      } catch (e) { console.log(`   ⚠️  test_report.xlsx not written: ${shortError(e)}`); }
    }
    // NG before → OK now: index of the bug-vs-fixed comparisons (evidence of both runs side by side)
    const fixedList = ordered.filter((c) => c.fixCompare);
    if (fixedList.length) {
      const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
      put('bug_vs_fixed.md', [`# Bug → fixed (${fixedList.length})`, '', '_NG in an earlier run, OK in this run. Each link opens the evidence of both runs side by side._', '',
        '| Testcase | NG in | NG reason | Compare | NG evidence |', '|---|---|---|---|---|',
        ...fixedList.map((c) => `| ${c.id} | ${c.fixCompare.from} | ${String(c.fixCompare.bugReason || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').slice(0, 150)} | [compare.html](../${enc(c.evidenceFolder + '/' + c.fixCompare.html)}) | [folder](../${enc(c.evidenceFolder + '/' + c.fixCompare.bugEvidence)}) |`), ''].join('\n'),
        `Bug → fixed: ${fixedList.length} testcase(s) with the evidence of the NG run and the OK run side by side`);
    }
    if (data.bugs.length) extraLinks.push(...data.bugs.map((b) => `- 🐞 ${b.id}: \`${b.file}\` (next to the testcase file)`));
    if (extraLinks.length) fs.appendFileSync(path.join(this.reportDir, 'summary.md'), `\n\n## More from this run\n\n${extraLinks.join('\n')}\n`, 'utf8');
    // API calls of the run → Postman + Bruno collections (api-test-data/), unless createRun({ apiCollections: false })
    if (this.opts.apiCollections !== false && (this.apiCalls || []).length) {
      try {
        files.push(...backend.collections.writeApiCollections(path.join(this.dir, 'api-test-data'), {
          name: path.basename(this.testcaseFile).replace(/\.[^.]+$/, ''), baseURL: this.opts.baseURL, environment: this.opts.environment, entries: this.apiCalls,
        }));
      } catch (e) { console.log(`   ⚠️  API collections not written: ${shortError(e)}`); }
    }
    console.log('\n================ SUMMARY ================');
    const s = data.summary;
    console.log(`${summaryLine(s)} | Pass rate ${s.passRate}`);
    console.log(`📁 ${this.dir}`);
    files.forEach((f) => console.log(`   📄 ${path.relative(this.dir, f)}`));
    if (comparison) console.log(`🔎 vs ${comparison.previous}: new ${lb('FAIL')} ${comparison.newFail.length} | fixed ${comparison.fixed.length} | still ${lb('FAIL')} ${comparison.stillFail.length}${visual ? ` | screens changed ${visual.changed.length}/${visual.compared}` : ''}`);
    data.bugs.forEach((b) => console.log(`🐞 ${b.id} → ${b.file}`));
    // bug report rules (no document IDs / script labels, title format, short 発生内容, retest TICKET = bug_1 title): warn only;
    // the AI rewrite after the run fixes the texts, then scripts/check-bug-reports.js --testcase <file> must be clean
    if ((this.bugs || []).length) {
      try {
        const chk = require('../scripts/check-bug-reports');
        const res = this.bugs.filter((b) => b.txt && fs.existsSync(b.txt)).map((b) => chk.check(b.txt, { latest: null }));
        const bad = res.filter((x) => x.errors.length || x.warnings.length);
        if (bad.length) console.log(`✍️  Bug texts to rewrite before logging (${bad.length}): ${bad.map((x) => `${path.basename(x.file)} — ${(([...x.errors, ...x.warnings][0]).split(' → ')[0]).slice(0, 80)}`).join(' | ')} → rewrite, then node scripts/check-bug-reports.js --testcase <file>`);
      } catch (e) { console.log(`   ⚠️  bug text check skipped: ${shortError(e)}`); }
    }
    if (fixedList.length) console.log(`🔀 Bug → fixed (evidence of both runs kept): ${fixedList.map((c) => c.id).join(', ')} → report/bug_vs_fixed.md`);
    if (this.scriptFixNeeded.length) console.log(`🛠️  SCRIPT FIX NEEDED (not a test result): ${this.scriptFixNeeded.join(', ')} → fix the script, then run again with createRun({ resume: '${path.basename(this.dir)}', redo: ${JSON.stringify(this.scriptFixNeeded)} })`);
    if ((this.staleBugReports || []).length) console.log(`⚠️  Bug report(s) written with the broken script (marked invalid; list them with scripts/bug-cleanup.js and delete only after the user says yes): ${this.staleBugReports.join(', ')}`);
    require('./resume-note').writeResume(this, { complete: !this.scriptFixNeeded.length });
    return { dir: this.dir, summary: s, files, scriptFixNeeded: this.scriptFixNeeded, staleBugReports: this.staleBugReports || [] };
  }
}

function summarize(cases) {
  const s = { total: cases.length, PASS: 0, FAIL: 0, BLOCKED: 0, 'IN PROGRESS': 0, QA: 0, 'NOT RUN': 0, RETEST: 0 };
  cases.forEach((c) => { const k = c.status === 'SKIPPED' ? 'NOT RUN' : c.status; s[k] = (s[k] || 0) + 1; });
  // pass rate counts only testcases executed in this run (not the ones kept / already OK)
  const ex = cases.filter((c) => c.executed !== false && ['PASS', 'FAIL', 'BLOCKED'].includes(c.status));
  const executed = ex.length;
  const passed = ex.filter((c) => c.status === 'PASS').length;
  s.executed = executed;
  s.passRate = executed ? `${((passed / executed) * 100).toFixed(1)}%` : '0%';
  return s;
}

// ------------------------------------------------------------------------------------------
class CaseRun {
  constructor(run, c, r, ctx) {
    this.run = run; this.case = c; this.result = r;
    this.id = c.id; this.dir = ctx.dir; this.folder = ctx.folder;
    this.page = ctx.page; this.context = ctx.context; this.highlightMs = ctx.highlightMs;
    this.speed = run.speed || 1;
    this.startedAtMs = Date.now();
    this.halted = false; // set after a FAIL/BLOCKED step → remaining steps NOT RUN
  }

  /** Add a step that exists in the script but not in the testcase (e.g. split step). */
  _stepRecord(no, info) {
    let s = this.result.steps.find((x) => String(x.no) === String(no));
    if (!s) {
      s = { no, action: '', data: '', expected: '', actual: '', status: STATUS.NOT_RUN, reason: '', evidences: [], checks: [], timestamp: null };
      this.result.steps.push(s);
      this.result.steps.sort((a, b) => Number(a.no) - Number(b.no));
    }
    if (info.action) s.action = info.action;
    if (info.expected !== undefined) s.expected = info.expected;
    return s;
  }

  /**
   * Run one testcase step.
   *   tc.step(2, async (ev) => {...})
   *   tc.step({ no: 2, action: 'Click Login', expected: 'Dashboard is shown' }, async (ev) => {...})
   * The function may return a string = actual observed result.
   */
  async step(noOrInfo, fn) {
    const info = typeof noOrInfo === 'object' ? noOrInfo : { no: noOrInfo };
    const s = this._stepRecord(info.no, info);
    if (this.halted) { s.status = STATUS.NOT_RUN; s.reason = 'Previous step did not pass'; return s; }
    s.timestamp = nowIso();
    Object.defineProperty(s, 'startedAtMs', { value: Date.now(), writable: true, enumerable: false, configurable: true });
    await hl.setCaption(this.page, `${this.folder} • Step ${s.no}`);
    const ev = new StepEvidence(this, s);
    try {
      const ret = await fn(ev);
      if (typeof ret === 'string' && ret) s.actual = ret;
      if (s.expected && s.expected.trim() && !s.checks.length) {
        s.status = STATUS.BLOCKED;
        s.reason = 'Expected result was not verified automatically (no check recorded) — manual verification required';
      } else if (s.checks.some((k) => !k.ok)) {
        s.status = STATUS.FAIL; s.reason = s.checks.filter((k) => !k.ok).map((k) => k.description).join('; ');
        this.halted = true;
      } else {
        s.status = STATUS.PASS;
      }
      if (!s.actual) s.actual = s.checks.map((k) => (k.actual ? `${k.description}: ${k.actual}` : k.description)).join('\n');
    } catch (err) {
      s.status = classifyError(err);
      const sp = scriptProblem(err);
      if (sp) (this.scriptErrors = this.scriptErrors || []).push({ step: s.no, kind: sp, error: shortError(err) });
      s.reason = err.name === 'VerificationError' || err.name === 'BlockedError' ? err.message : `${s.status === STATUS.BLOCKED ? 'Environment/execution error' : 'Action failed'}: ${shortError(err)}`;
      if (!s.actual) {
        s.actual = err.name === 'VerificationError' && s.checks.length
          ? s.checks.map((k) => `${k.description}: ${k.ok ? 'OK' : (k.actual || k.detail || 'not met')}`).join('\n')
          : s.reason;
      }
      this.halted = true;
      // verification helpers already captured their own FAILED screenshot
      if (err.name !== 'VerificationError') try {
        const file = `step_${pad2(s.no)}_fail.png`;
        await this.page.screenshot({ path: path.join(this.dir, file), timeout: 5000 });
        s.evidences.push(file);
        this.result.screenshots.push({ file, label: `Step ${s.no} ${s.status} state`, step: s.no, timestamp: nowIso() });
      } catch (_) { /* page may be closed */ }
      await hl.clearHighlights(this.page);
    }
    try { if (!s.url) s.url = this.page.url(); } catch (_) { /* page closed */ }
    if (s.status === STATUS.FAIL || s.status === STATUS.BLOCKED) {
      // what the page looked like (accessibility tree) — to tell a wrong locator from a real bug
      try {
        const snap = await this.page.locator('body').ariaSnapshot({ timeout: 5000 });
        fs.mkdirSync(path.join(this.dir, 'diagnosis'), { recursive: true });
        fs.writeFileSync(path.join(this.dir, 'diagnosis', `step_${pad2(s.no)}_page.yml`), `# ${s.status} - ${s.reason}\n# URL: ${s.url || ''}\n${snap}`.slice(0, 300000));
      } catch (_) { /* page closed */ }
    }
    console.log(`   • Step ${s.no}: ${lb(s.status)}${s.reason ? ' — ' + s.reason : ''}`);
    return s;
  }

  note(text) { this.result.notes.push(text); }

  /** Text for the language of this run: tc.t({ ja: '保存しました', en: 'Saved', vi: 'Đã lưu' }) (falls back to en, then the first). */
  t(map) {
    if (map == null || typeof map !== 'object') return map;
    return map[this.lang] !== undefined ? map[this.lang] : map.en !== undefined ? map.en : Object.values(map)[0];
  }
  setActual(text) { this.result.actual = text; }

  /** Details for the bug report if this testcase FAILs: { function, summary, platform } (English, short). */
  bug(info = {}) { this.result.bugInfo = { ...(this.result.bugInfo || {}), ...info }; }
}

// ------------------------------------------------------------------------------------------
class StepEvidence {
  constructor(tc, s) {
    this.tc = tc; this.s = s; this.page = tc.page;
    // kept on the step (not on this object) so ev.onPage(page) copies share the screenshot numbering
    if (!('shots' in s)) Object.defineProperty(s, 'shots', { value: 0, writable: true, enumerable: false });
  }

  _record(file, label) {
    this.s.evidences.push(file);
    this.tc.result.screenshots.push({ file, label, step: this.s.no, timestamp: nowIso() });
  }

  /** step_02.png, step_02_2.png, step_02_3.png … (label/description is kept in the evidence report). */
  _shotName() {
    this.s.shots += 1;
    return `step_${pad2(this.s.no)}${this.s.shots > 1 ? '_' + this.s.shots : ''}.png`;
  }

  /** Navigate (relative URLs use baseURL). */
  async goto(url, opts = {}) {
    try {
      if (this.tc.language) url = langLib.rewriteUrl(url, this.tc.run.opts.languageSwitch, this.tc.language);   // ?lang= / /ja/ prefix
      const res = await this.page.goto(url, { waitUntil: 'domcontentloaded', ...opts });
      if (this.tc.run.opts.waitForReady !== false) await waitPageReady(this.page, { maxMs: Math.round(15000 * (this.tc.timeoutScale || 1)) });   // whole DOM loaded before testing
      if (this.tc.language && !this.tc.languageReady && !langLib.needsUiSwitch(this.tc.run.opts.languageSwitch)) await this._languageReady('set before the page opened, before any action');
      return res;
    } catch (e) {
      throw new BlockedError(`Cannot open ${url}: ${shortError(e)}`);
    }
  }

  /**
   * Multi-language run with languageSwitch 'ui': the language is switched FIRST, before any other action / check
   * (only ev.goto may come before it, to open the page that has the language menu). Anything else first = script
   * error "Switch the language first" (caught by the script check, the script is fixed, never reported as a bug).
   */
  _langGuard(action) {
    const tc = this.tc;
    if (!tc.language || tc.languageReady || tc._switchingLanguage || !langLib.needsUiSwitch(tc.run.opts.languageSwitch)) return;
    throw new Error(`Switch the language first: this run is ${tc.language.label} - call ev.switchLanguage(async () => { ...open the language menu, pick ${tc.language.label}... }) right after ev.goto, before ${action}`);
  }

  /**
   * Switch the app to the language of this run (tc.lang) through its own UI, then check it really changed:
   *   await ev.goto('/'); await ev.switchLanguage(async () => { await page.click('#lang'); await page.getByText(tc.t({ ja: '日本語', en: 'English' })).click(); });
   * Checked by <html lang> (or { expectText: locator/text }); not switched → BLOCKED (the case cannot run in this language).
   */
  async switchLanguage(fn, { verify, label } = {}) {
    const tc = this.tc;
    if (!tc.language) return;
    tc._switchingLanguage = true;
    try { if (typeof fn === 'function') await fn(this); } finally { tc._switchingLanguage = false; }
    if (this.tc.run.opts.waitForReady !== false) await waitPageReady(this.page, { maxMs: Math.round(15000 * (tc.timeoutScale || 1)) });
    await this._languageReady(label || 'switched in the app first, before any other action', verify);
  }

  async _languageReady(how, verify) {
    const tc = this.tc; const L = tc.language;
    const htmlLang = String(await this.page.evaluate(() => document.documentElement.getAttribute('lang') || '').catch(() => '')).toLowerCase();
    let ok = true; let detail = `<html lang="${htmlLang || '-'}">`;
    if (verify && verify.locator) { ok = await verify.locator.first().isVisible().catch(() => false); detail = verify.description || 'language marker shown'; }
    else if (verify && verify.text) { ok = await this.page.getByText(verify.text).first().isVisible().catch(() => false); detail = `"${verify.text}" shown`; }
    else if (htmlLang) ok = htmlLang.slice(0, 2) === L.code;
    tc.languageReady = true;
    const desc = `Language ${L.label} ${how} (${detail})`;
    if (!ok) {
      if (langLib.needsUiSwitch(tc.run.opts.languageSwitch) || verify) throw new BlockedError(`Language not switched to ${L.label} (${detail}) - the case cannot run in ${L.label}`);
      tc.result.notes.push(`${desc} - the page still says another language; check the languageSwitch option`);
      return;
    }
    await this.screenshot(`Language ${L.label}`).catch(() => {});
    if (this.s && this.s.checks) this.s.checks.push({ description: desc, ok: true, actual: detail });
  }

  /** Wait until the page is fully loaded and stable (called automatically after goto and click). */
  async waitForReady({ maxMs = 15000, quietMs = 400 } = {}) { await waitPageReady(this.page, { maxMs: Math.round(maxMs * (this.tc.timeoutScale || 1)), quietMs }); }

  /** Highlight (orange) → optional screenshot → click. Highlight is visible in the video. */
  async click(locator, { screenshot = false, label = 'click', clickOptions = {} } = {}) {
    this._langGuard('ev.click');
    const kind = await locator.first().evaluate((e) => {
      const role = (e.getAttribute('role') || '').toLowerCase(); const cls = String(e.className || '');
      if (role === 'tab' || e.closest('[role="tablist"]') || /(^|[\s_-])(nav-link|tab|tabs__item|tab-item)([\s_-]|$)/i.test(cls)) return 'tab';
      if (['option', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'radio', 'treeitem'].includes(role) || e.tagName === 'OPTION' || e.closest('[role="listbox"],[role="menu"]') || (e.tagName === 'INPUT' && /^(radio|checkbox)$/i.test(e.type))) return 'select';
      return '';
    }).catch(() => '');
    const h = await hl.drawHighlight(locator, { color: hl.COLORS.click, label });
    await this.page.waitForTimeout(this.tc.highlightMs);
    if (screenshot) {
      const file = this._shotName(typeof screenshot === 'string' ? screenshot : 'click');
      await this.page.screenshot({ path: path.join(this.tc.dir, file) });
      this._record(file, `Click: ${label}`);
    }
    await locator.first().click(clickOptions);
    await this.page.waitForTimeout(Math.round(250 / this.tc.speed));
    await hl.removeHighlight(h);
    // the click may load a page / data: wait until it settles before the next action or check
    if (this.tc.run.opts.waitForReady !== false) await waitPageReady(this.page, { maxMs: Math.round(8000 * (this.tc.timeoutScale || 1)), quietMs: 300, network: false });
    if (kind === 'tab') await this._viewHold('tab', locator, `Tab: ${label}`);          // new tab content visible before the next action
    else if (kind === 'select') await this._viewHold('select', locator, `Selected: ${label}`);
  }

  /**
   * Evidence pace: switching a tab and choosing data may run fast, but the RESULT stays on screen long enough to be
   * seen in the video (fixed time, not shortened by speed): viewHold { tab: 1200, select: 1000, page: 1200 } ms.
   * Off in the script check (no video). createRun({ viewHold: { tab: 1500 } }) or viewHold: false.
   */
  async _viewHold(kind, locator, label) {
    const cfg = this.tc.run.opts.viewHold;
    if (this.tc.scriptCheck || cfg === false) return;
    const ms = { tab: 1200, select: 1000, page: 1200, ...(cfg || {}) }[kind] || 0;
    if (!ms) return;
    const h = locator ? await hl.drawHighlight(locator, { color: hl.COLORS.input, label }).catch(() => null) : null;
    await this.page.waitForTimeout(ms);
    if (h) await hl.removeHighlight(h).catch(() => {});
  }

  /**
   * Browser tab opened by an action (link with target=_blank, popup): returns the new page, brought to front, fully
   * loaded and held on screen. const p2 = await ev.newTab(() => ev.click(link, { label: 'Open detail' }));
   */
  async newTab(action, { label = 'New tab' } = {}) {
    const [p2] = await Promise.all([this.tc.context.waitForEvent('page', { timeout: Math.round(15000 * (this.tc.timeoutScale || 1)) }), action()]);
    return this.switchTab(p2, { label });
  }

  /** Switch to another browser tab (page or index in the context): bring it to front, wait until ready, hold. */
  async switchTab(target, { label = 'Tab' } = {}) {
    const pages = this.tc.context.pages();
    const p2 = typeof target === 'number' ? pages[target] : target;
    if (!p2) throw new BlockedError(`switchTab: no tab ${target}`);
    await p2.bringToFront().catch(() => {});
    await p2.waitForLoadState('domcontentloaded').catch(() => {});
    if (this.tc.run.opts.waitForReady !== false) await waitPageReady(p2, { maxMs: Math.round(15000 * (this.tc.timeoutScale || 1)) });
    this.page = p2; this.tc.page = p2;
    if (this.tc._watchPage) this.tc._watchPage(p2, label);
    await this._viewHold('page', p2.locator('body'), label);
    return p2;
  }

  /** Highlight (blue) → fill. */
  async fill(locator, value, { label = 'input', mask = false } = {}) {
    this._langGuard('ev.fill');
    if (!mask) mask = await locator.first().evaluate((e) => (e.type || '').toLowerCase() === 'password').catch(() => false);
    const h = await hl.drawHighlight(locator, { color: hl.COLORS.input, label });
    await locator.first().fill(String(value));
    await this.page.waitForTimeout(Math.min(400, this.tc.highlightMs));
    await hl.removeHighlight(h);
    if (mask) this.s.data = '******';
  }

  /**
   * Test data FILE for this testcase (file to upload with the AWS CLI, API payload…), written next to the evidences in
   * the same tree:  <result>/aws-test-data/case_01_TC_ID/<name>  (kind 'aws', default)  or  api-test-data/case_01_TC_ID/.
   * Content comes from the testcase or from a sample file the user gave: pass content (string/Buffer/object → JSON)
   * or { from: sampleFile } to copy it. The file is validated right away — before it is used — and the result is a
   * check row; invalid data → BLOCKED (the run never uploads/sends broken data).
   *   const f = await ev.testDataFile('customers_vltest.csv', csvText, { source: 'sample customers.csv',
   *     expect: { csv: { header: ['id', 'name', 'email'], rows: 3 }, vlTest: true } });
   *   await ev.aws(['s3', 'cp', f.path, 's3://bucket/in/customers_vltest.csv'], { allowWrite: true });
   */
  async testDataFile(name, content, { kind = 'aws', expect = {}, source, from } = {}) {
    const { validateDataFile } = require('./test-data-files');
    const sub = kind === 'api' ? 'api-test-data' : kind === 'aws' ? 'aws-test-data' : `${String(kind).replace(/[^\w-]+/g, '-')}-test-data`;
    const dir = path.join(this.tc.run.dir, sub, this.tc.folder);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, path.basename(String(name)));
    const src = from || (content && typeof content === 'object' && !Buffer.isBuffer(content) && content.from);
    if (src) {
      if (!fs.existsSync(src)) throw new BlockedError(`Test data sample not found: ${src}`);
      fs.copyFileSync(src, file);
    } else {
      fs.writeFileSync(file, Buffer.isBuffer(content) || typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
    }
    const v = validateDataFile(file, expect);
    const rel = path.relative(this.tc.run.dir, file).split(path.sep).join('/');
    (this.s.dataFiles = this.s.dataFiles || []).push({ file: rel, source: source || (src ? `copy of ${path.basename(src)}` : ''), summary: v.summary, ok: v.ok, problems: v.problems });
    this.s.checks.push({ description: `Test data file ${rel} is valid (checked before use)`, ok: v.ok, actual: v.ok ? v.summary : v.problems.join('; '), detail: '', timestamp: nowIso() });
    if (!v.ok) throw new BlockedError(`Test data file ${rel} is not valid: ${v.problems.join('; ')}`);
    let data; if (/\.json$/i.test(file)) { try { data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (_) { data = undefined; } }
    return { path: file, rel, summary: v.summary, data };
  }

  /**
   * Every DB query of the testcase, in order, in evidences/case_XX_<ID>/queries.txt (written before it runs, so a
   * failing query is listed too). Params are shown masked when sensitive.
   */
  _logQuery(kind, target, text, params) {
    const f = path.join(this.tc.dir, 'queries.txt');
    this.tc.queryNo = (this.tc.queryNo || 0) + 1;
    const head = this.tc.queryNo === 1 ? `# Queries of ${this.tc.id} — ${this.tc.case.title || ''}\n# In the order they ran. Re-run SQL in DBeaver on the same connection.\n\n` : '';
    const p = params && (Array.isArray(params) ? params.length : Object.keys(params).length) ? `\n-- params: ${JSON.stringify(backend.checks.maskDeep(params))}` : '';
    let body = String(text).trim(); if (kind === 'SQL') body = body.replace(/;?$/, ';');
    fs.appendFileSync(f, `${head}-- [${this.tc.queryNo}] Step ${this.s.no} · ${kind} ${target} · ${nowIso()}${p}\n${body}\n\n`);
    if (this.tc.queryNo === 1) this.s.evidences.push('queries.txt');
  }

  _entered(text) { (this.s.entered = this.s.entered || []).push(text); }

  /**
   * Type TEST DATA (values the test creates: names, titles, notes, emails…) — meaningful English text; the value gets the
   * "VL Test" marker in a form the field accepts (see lib/test-data.js). Not for login credentials or for searching
   * existing data: use fill(). Returns the value actually typed.
   */
  async fillData(locator, value, { label = 'input', suffix } = {}) {
    this._langGuard('ev.fillData');
    const sfx = suffix !== undefined ? suffix : (this.tc.run.opts.testDataSuffix !== undefined ? this.tc.run.opts.testDataSuffix : DEFAULT_SUFFIX);
    const info = await locator.first().evaluate((e) => ({
      tag: e.tagName.toLowerCase(), type: (e.getAttribute('type') || (e.tagName === 'TEXTAREA' ? 'textarea' : 'text')).toLowerCase(),
      maxLength: e.maxLength > 0 ? e.maxLength : Number(e.getAttribute('maxlength')) || 0,
      pattern: e.getAttribute('pattern') || '', inputmode: e.getAttribute('inputmode') || '',
    }));
    const typed = tagTestValue(value, info, sfx, this.tc.run.opts.testDataPosition || 'prefix');
    await this.fill(locator, typed, { label });
    this._entered(`${label}: ${typed}`);
    return typed;
  }

  /**
   * Length / boundary check of a text field: types grammatically correct English sentences of exactly `length`
   * characters (never one character repeated), with the "VL Test" marker, then takes a screenshot with the field
   * outlined and records how many characters the field kept (maxlength may cut max+1).
   *   const kept = await ev.fillLength(page.getByLabel('Title'), 101, { label: 'Title (max 100)' });   // → 100 if cut
   * opts: { label, sentences } — sentences: your own list (e.g. Japanese) when the prompt asks for another language.
   * Returns the number of characters in the field after typing.
   */
  async fillLength(locator, length, { label = 'input', sentences, screenshot = true } = {}) {
    this._langGuard('ev.fillLength');
    const text = lengthText(length, { sentences });
    await this.fill(locator, text, { label: `${label}: ${length} chars` });
    const kept = await locator.first().evaluate((e) => ('value' in e ? e.value : e.textContent || '').length).catch(() => -1);
    this._entered(`${label}: ${length} characters typed (English sentences)${kept >= 0 && kept !== length ? `, field kept ${kept}` : ''}`);
    if (screenshot) await this.screenshot(`${label}: ${length} characters typed${kept >= 0 ? `, field holds ${kept}` : ''}`, { highlight: locator, targetLabel: `${label} · ${kept >= 0 ? kept : length} chars` });
    return kept;
  }

  /**
   * Choose the option the testcase asks for in a native <select> (by visible label first, then by value).
   * No marker, never a random option. Custom dropdowns: click them and the option text with click().
   */
  async selectData(locator, option, { label = 'select' } = {}) {
    this._langGuard('ev.selectData');
    const h = await hl.drawHighlight(locator, { color: hl.COLORS.input, label });
    let chosen;
    try { chosen = await locator.first().selectOption({ label: String(option) }); } catch (_) {
      try { chosen = await locator.first().selectOption({ value: String(option) }); } catch (e) {
        await hl.removeHighlight(h);
        const opts = await locator.first().evaluate((el) => Array.from(el.options || []).map((o) => o.label).join(' | ')).catch(() => '');
        throw new BlockedError(`Option "${option}" not found in ${label}. Available: ${opts}`);
      }
    }
    await hl.removeHighlight(h);
    await this._viewHold('select', locator, `${label}: ${option}`);   // the chosen value stays on screen long enough to read in the video
    this._entered(`${label}: ${option}`);
    return chosen;
  }

  /**
   * Set a date the testcase asks for. date = 'YYYY-MM-DD' (or Date). Native date/datetime-local/month inputs are set
   * directly; a text field gets it in the given `format` (default YYYY/MM/DD). Calendar widgets that ignore typing:
   * open the widget and click the day with click(), then verify the shown value.
   */
  async pickDate(locator, date, { label = 'date', format = 'YYYY/MM/DD' } = {}) {
    this._langGuard('ev.pickDate');
    const d = date instanceof Date ? date : new Date(String(date).replace(/\//g, '-') + (String(date).length <= 10 ? 'T00:00:00' : ''));
    if (Number.isNaN(d.getTime())) throw new BlockedError(`pickDate: not a date: ${date}`);
    const p = (n) => String(n).padStart(2, '0');
    const parts = { YYYY: d.getFullYear(), MM: p(d.getMonth() + 1), DD: p(d.getDate()), HH: p(d.getHours()), mm: p(d.getMinutes()) };
    const type = await locator.first().evaluate((e) => (e.getAttribute('type') || '').toLowerCase());
    const value = type === 'date' ? `${parts.YYYY}-${parts.MM}-${parts.DD}`
      : type === 'datetime-local' ? `${parts.YYYY}-${parts.MM}-${parts.DD}T${parts.HH}:${parts.mm}`
      : type === 'month' ? `${parts.YYYY}-${parts.MM}`
      : format.replace(/YYYY|MM|DD|HH|mm/g, (k) => parts[k]);
    await this.fill(locator, value, { label });
    await locator.first().press('Tab').catch(() => {});
    await this._viewHold('select', locator, `${label}: ${value}`);
    this._entered(`${label}: ${value}`);
    return value;
  }

  /**
   * Required fields that are still empty (all sections/blocks of the form, or inside `scope`), e.g. before submitting.
   * Returns [{ label, name }] — fill every one of them with valid data so the form is complete.
   */
  async emptyRequiredFields(scope) {
    this._langGuard('ev.emptyRequiredFields');
    const root = scope ? scope.first() : this.page.locator('body');
    return root.evaluate((rootEl) => {
      const out = []; const seenRadio = new Set();
      const labelOf = (e) => (e.labels && e.labels[0] && e.labels[0].innerText.trim()) || e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.name || e.id || e.tagName.toLowerCase();
      for (const e of rootEl.querySelectorAll('input, select, textarea')) {
        const req = e.required || e.getAttribute('aria-required') === 'true';
        if (!req || e.disabled || e.type === 'hidden' || !(e.offsetWidth || e.offsetHeight || e.getClientRects().length)) continue;
        if (e.type === 'radio') { if (seenRadio.has(e.name)) continue; seenRadio.add(e.name);
          if (!rootEl.querySelector(`input[type=radio][name="${CSS.escape(e.name)}"]:checked`)) out.push({ label: labelOf(e), name: e.name }); continue; }
        if (e.type === 'checkbox' ? !e.checked : !String(e.value || '').trim()) out.push({ label: labelOf(e), name: e.name || e.id || '' });
      }
      return out;
    });
  }

  /**
   * Check every button on the screen (or inside `scope`): visible, label, enabled/disabled. All buttons are outlined in
   * one screenshot and each one is a recorded check. `expect` = { 'Save': 'enabled', 'Delete': 'disabled', 'Back': 'visible' }
   * verifies the state the testcase expects (missing button → FAIL). Buttons without a readable label are reported.
   * Nothing is clicked here — click the buttons the testcase names with click() and verify their result.
   */
  async checkButtons(scope, { expect = {}, label = 'buttons' } = {}) {
    this._langGuard('ev.checkButtons');
    const root = scope ? scope.first() : this.page.locator('body');
    const sel = 'button, input[type=button], input[type=submit], input[type=reset], [role=button]';
    const list = await root.evaluate((rootEl, q) => Array.from(rootEl.querySelectorAll(q))
      .filter((e) => e.offsetWidth || e.offsetHeight || e.getClientRects().length)
      .map((e) => ({ label: (e.innerText || e.value || e.getAttribute('aria-label') || e.title || '').trim().replace(/\s+/g, ' '),
        enabled: !(e.disabled || e.getAttribute('aria-disabled') === 'true') })), sel);
    const visible = root.locator(sel).filter({ visible: true });
    const targets = Array.from({ length: Math.min(await visible.count(), 40) }, (_, i) => visible.nth(i));
    const shot = await this.screenshot(label, { highlight: targets, color: hl.COLORS.target });
    this.s.buttonsSeen = [...new Set([...(this.s.buttonsSeen || []), ...list.map((b) => b.label).filter(Boolean)])];
    for (const b of list) {
      this.s.checks.push({ description: `Button "${b.label || '(no label)'}" is shown`, ok: true, actual: b.enabled ? 'enabled' : 'disabled',
        detail: b.label ? '' : 'button has no readable label', timestamp: nowIso() });
    }
    const norm = (t) => String(t).trim().toLowerCase();
    const failed = [];
    for (const [name, want] of Object.entries(expect)) {
      const b = list.find((x) => norm(x.label) === norm(name)) || list.find((x) => norm(x.label).includes(norm(name)));
      const actual = b ? (b.enabled ? 'enabled' : 'disabled') : 'not found';
      const ok = !!b && (want === 'visible' || want === actual);
      this.s.checks.push({ description: `Button "${name}" is ${want}`, ok, actual, detail: '', timestamp: nowIso() });
      if (!ok) failed.push(`"${name}" ${want} — actual: ${actual}`);
    }
    if (failed.length) throw new VerificationError(`Buttons: ${failed.join('; ')}`);
    return { buttons: list, screenshot: shot };
  }

  /**
   * Record an action the testcase does not spell out (missing / unclear step) that was worked out from the page (DOM).
   * The step can still PASS; reports mark it "Inferred" so the user can review it.
   */
  inferred(text) {
    (this.s.inferred = this.s.inferred || []).push(text);
    this.tc.result.notes.push(`Step ${this.s.no} — inferred: ${text}`);
  }

  /** Draw a highlight that stays until removed (ev.unhighlight / screenshot cleanup). */
  async highlight(locator, { color = hl.COLORS.target, shape = 'rect', label = '' } = {}) {
    return hl.drawHighlight(locator, { color, shape, label });
  }
  async unhighlight(h) { return hl.removeHighlight(h); }

  /**
   * Screenshot with optional highlighted targets.
   *   ev.screenshot('result', { highlight: locator | [locators], shape: 'circle', color: '#00c853', fullPage })
   */
  async screenshot(label = '', { highlight, shape = 'rect', color = hl.COLORS.target, fullPage = false, targetLabel = '' } = {}) {
    const targets = highlight ? (Array.isArray(highlight) ? highlight : [highlight]) : [];
    const hs = [];
    for (const t of targets) hs.push(await hl.drawHighlight(t, { color, shape, label: targetLabel }));
    if (targets.length) await this.page.waitForTimeout(Math.min(500, this.tc.highlightMs));
    const file = this._shotName('');
    await this.page.screenshot({ path: path.join(this.tc.dir, file), fullPage });
    for (const h of hs) await hl.removeHighlight(h);
    this._record(file, label || `Step ${this.s.no}`);
    return file;
  }

  // ----------------------------------------------------------------- verifications
  _check(description, ok, actual, detail) {
    this.s.checks.push({ description, ok, actual: actual || '', detail: detail || '', timestamp: nowIso() });
    if (!ok) throw new VerificationError(`${description} — actual: ${actual || detail || 'not met'}`);
  }

  /**
   * Generic verification. fn returns true/false, or { ok, actual }, or throws.
   *   await ev.verify('Total equals 3', async () => (await rows.count()) === 3);
   */
  async verify(description, fn, { screenshot = false, highlight, shape = 'rect' } = {}) {
    this._langGuard('ev.verify');
    let ok = false; let actual = ''; let detail = '';
    try {
      const v = typeof fn === 'function' ? await fn() : fn;
      if (v && typeof v === 'object' && 'ok' in v) { ok = !!v.ok; actual = v.actual || ''; } else ok = !!v;
    } catch (e) { ok = false; detail = shortError(e); }
    if (screenshot || !ok) {
      await this.screenshot(`${ok ? 'Verified' : 'FAILED'}: ${description}`, { highlight, shape, color: ok ? hl.COLORS.target : hl.COLORS.fail }).catch(() => {});
    }
    this._check(description, ok, actual, detail);
  }

  async expectVisible(locator, description, { timeout = 10000, screenshot = true, shape = 'rect' } = {}) {
    this._langGuard('ev.expectVisible');
    timeout = Math.round(timeout * ((this.tc && this.tc.timeoutScale) || 1));   // longer waits on a retry
    let ok = true; let detail = '';
    try { await locator.first().waitFor({ state: 'visible', timeout }); } catch (e) { ok = false; detail = 'element not visible'; }
    if (screenshot || !ok) await this.screenshot(`${ok ? 'Verified' : 'FAILED'}: ${description}`, ok ? { highlight: locator, shape } : {}).catch(() => {});
    this._check(description, ok, ok ? 'Displayed' : 'Not displayed', detail);
  }

  async expectHidden(locator, description, { timeout = 10000, screenshot = true } = {}) {
    this._langGuard('ev.expectHidden');
    timeout = Math.round(timeout * ((this.tc && this.tc.timeoutScale) || 1));   // longer waits on a retry
    let ok = true;
    try { await locator.first().waitFor({ state: 'hidden', timeout }); } catch (_) { ok = false; }
    if (screenshot || !ok) await this.screenshot(`${ok ? 'Verified' : 'FAILED'}: ${description}`, ok ? {} : { highlight: locator, color: hl.COLORS.fail }).catch(() => {});
    this._check(description, ok, ok ? 'Not displayed' : 'Still displayed');
  }

  /** text: string (contains) or RegExp. */
  async expectText(locator, text, description, { timeout = 10000, screenshot = true, exact = false } = {}) {
    this._langGuard('ev.expectText');
    timeout = Math.round(timeout * ((this.tc && this.tc.timeoutScale) || 1));   // longer waits on a retry
    const deadline = Date.now() + timeout; let actual = ''; let ok = false;
    while (Date.now() < deadline) {
      try { actual = ((await locator.first().innerText({ timeout: 1000 })) || '').trim(); } catch (_) { actual = ''; }
      ok = text instanceof RegExp ? text.test(actual) : (exact ? actual === String(text) : actual.includes(String(text)));
      if (ok) break;
      await this.page.waitForTimeout(250);
    }
    if (screenshot || !ok) await this.screenshot(`${ok ? 'Verified' : 'FAILED'}: ${description}`, { highlight: locator, color: ok ? hl.COLORS.target : hl.COLORS.fail }).catch(() => {});
    this._check(description || `Text "${text}"`, ok, `"${actual.slice(0, 200)}"`);
  }

/**
   * Toast / snackbar / flash message that appears after an action and disappears quickly. Starts watching BEFORE the
   * action, so a short toast is never missed; screenshot is taken the moment it shows (outlined).
   *   await ev.expectToast(() => ev.click(page.getByRole('button', { name: 'Save' })), 'Name changed successfully');
   * opts: { locator } (default: role alert/status + common toast classes), exact, timeout (10 s), description.
   * Failed: the actual text of every toast that appeared is recorded (wrong text ≠ no toast).
   */
  async expectToast(action, text, { locator, exact = false, timeout = 10000, description } = {}) {
    this._langGuard('ev.expectToast');
    timeout = Math.round(timeout * ((this.tc && this.tc.timeoutScale) || 1));
    const loc = locator || this.page.locator('[role="alert"], [role="status"], [aria-live="assertive"], [aria-live="polite"], .toast, .Toastify__toast, .ant-message-notice, .ant-notification-notice, .el-message, .el-notification, .v-snack, .MuiSnackbar-root, .MuiAlert-root, .swal2-popup, .notyf__toast, [class*="toast" i], [class*="snackbar" i], [class*="flash" i]');
    const match = (t) => (text instanceof RegExp ? text.test(t) : exact ? t === String(text) : t.includes(String(text)));
    const seen = new Set(); let stop = false; let hit = null;
    const watch = (async () => {
      const end = Date.now() + timeout;
      while (!stop && Date.now() < end) {
        const texts = await loc.evaluateAll((els) => els.filter((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed').map((e) => (e.innerText || '').trim()).filter(Boolean)).catch(() => []);
        for (const t of texts) { seen.add(t); if (!hit && match(t)) hit = t; }
        if (hit) {   // outline + screenshot right away, before it fades
          await this.screenshot(`Verified: ${description || `toast "${text}"`}`, { highlight: loc.filter({ hasText: text instanceof RegExp ? text : String(text) }).first() }).catch(() => {});
          return;
        }
        await this.page.waitForTimeout(80);
      }
    })();
    try { await action(); } finally { await watch.catch(() => {}); stop = true; }
    if (!hit) await this.screenshot(`FAILED: ${description || `toast "${text}"`}`, { color: hl.COLORS.fail }).catch(() => {});
    this._check(description || `Message "${text}" is shown`, !!hit, hit ? `"${hit.slice(0, 200)}"` : (seen.size ? `other message(s): ${[...seen].map((t) => `"${t.slice(0, 120)}"`).join(', ')}` : 'no message appeared'));
  }

  async expectUrl(pattern, description, { timeout = 10000, screenshot = true } = {}) {
    this._langGuard('ev.expectUrl');
    timeout = Math.round(timeout * ((this.tc && this.tc.timeoutScale) || 1));   // longer waits on a retry
    let ok = true;
    try { await this.page.waitForURL(pattern, { timeout }); } catch (_) { ok = false; }
    if (screenshot || !ok) await this.screenshot(`${ok ? 'Verified' : 'FAILED'}: ${description}`).catch(() => {});
    this._check(description, ok, this.page.url());
  }

  /** Image is visible AND actually loaded (naturalWidth > 0). Highlighted with a green outline/circle. */
  async expectImageLoaded(locator, description, { timeout = 10000, shape = 'rect' } = {}) {
    this._langGuard('ev.expectImageLoaded');
    timeout = Math.round(timeout * ((this.tc && this.tc.timeoutScale) || 1));   // longer waits on a retry
    let ok = false; let actual = '';
    try {
      await locator.first().waitFor({ state: 'visible', timeout });
      const info = await locator.first().evaluate(async (img) => {
        if (img.tagName !== 'IMG') {
          const bg = getComputedStyle(img).backgroundImage;
          return { ok: !!bg && bg !== 'none', actual: `background-image: ${bg}` };
        }
        if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r; setTimeout(r, 5000); });
        const src = img.currentSrc || img.src; return { ok: img.naturalWidth > 0, actual: `${img.naturalWidth > 0 ? 'Image loaded' : 'Image NOT loaded'} (${img.naturalWidth}x${img.naturalHeight}) src=${src.length > 80 ? src.slice(0, 77) + '...' : src}` };
      });
      ok = info.ok; actual = info.actual;
    } catch (e) { actual = shortError(e); }
    await this.screenshot(`${ok ? 'Verified' : 'FAILED'}: ${description}`, { highlight: locator, shape, color: ok ? hl.COLORS.target : hl.COLORS.fail }).catch(() => {});
    this._check(description, ok, actual);
  }

  async expectCount(locator, n, description, { timeout = 10000, screenshot = true } = {}) {
    this._langGuard('ev.expectCount');
    timeout = Math.round(timeout * ((this.tc && this.tc.timeoutScale) || 1));   // longer waits on a retry
    const deadline = Date.now() + timeout; let c = -1;
    while (Date.now() < deadline) { c = await locator.count(); if (c === n) break; await this.page.waitForTimeout(250); }
    if (screenshot || c !== n) await this.screenshot(`${c === n ? 'Verified' : 'FAILED'}: ${description}`).catch(() => {});
    this._check(description, c === n, `count=${c}`);
  }

  /** Record a check done by the agent itself (e.g. API response, downloaded file). */
  record(description, ok, actual) { this._check(description, !!ok, actual); }

  // ----------------------------------------------------------------- backend evidence (API / DB / AWS)
  /**
   * Shared finisher: render PNG (+ overlay in the video), save attachments, record checks.
   * attachments: [{ suffix: 'api.json', content: string|Buffer }]
   */
  async _backend(html, attachments, results, label, overlayMs) {
    const png = this._shotName();
    const base = png.replace(/\.png$/, '');
    const ctx = await this.tc.run._renderContext();
    await backend.render.renderToPng(ctx, html, path.join(this.tc.dir, png));
    this._record(png, label);
    for (const a of attachments) {
      const f = `${base}_${a.suffix}`;
      fs.writeFileSync(path.join(this.tc.dir, f), a.content);
      this.s.evidences.push(f);
    }
    const ms = overlayMs !== undefined ? overlayMs : (this.tc.run.opts.overlayMs !== undefined ? this.tc.run.opts.overlayMs : 1500);
    await backend.render.showOverlay(this.page, html, ms);
    const ts = nowIso();
    // layer of these checks (for the bug report "Check when retesting" list): from the evidence kind
    const sfx = attachments.map((x) => x.suffix).join(' ');
    const layer = /api\.json/.test(sfx) ? 'API' : /email_/.test(sfx) ? 'Email' : /sql|query/i.test(sfx) ? 'DB'
      : /aws|cloudwatch|polls|dynamo|\.log/i.test(sfx) ? 'AWS' : /^(API|DB|SQL|AWS|S3|Lambda|Batch|DynamoDB|Email)\b/i.test(String(label)) ? String(label).split(/[\s:]/)[0].toUpperCase().replace(/^(SQL)$/, 'DB').replace(/^(S3|LAMBDA|BATCH|DYNAMODB)$/, 'AWS').replace(/^EMAIL$/, 'Email') : undefined;
    results.forEach((r) => this.s.checks.push({ description: r.description, ok: r.ok, actual: r.sensitive ? '***' : r.actual, detail: '', timestamp: ts, ...(layer ? { layer, where: String(label || '').slice(0, 120) } : {}) }));
    const bad = results.filter((r) => !r.ok);
    if (bad.length) throw new VerificationError(bad.map((r) => `${r.description} — actual: ${r.sensitive ? '***' : r.actual}`).join('; '));
  }

  _caption(kind) { return `${this.tc.folder} • Step ${this.s.no} • ${kind} • ${nowIso()}`; }

  _apiAttachment(call) {
    const { maskDeep } = backend.checks;
    const clean = (x) => ({ ...x, headers: maskDeep(x.headers), body: maskDeep(x.body), bodyJson: undefined, raw: undefined });
    return { suffix: 'api.json', content: JSON.stringify({ ...call, request: clean(call.request), response: clean(call.response) }, null, 2) };
  }

  /** Keep the call for the Postman / Bruno collections written by run.finish(). */
  _collect(call, expect, source, label) {
    const run = this.tc.run;
    let p = call.url; try { p = new URL(call.url).pathname; } catch (_) { /* keep */ }
    // the request as sent, per testcase, in the same tree as evidences/ (secrets masked)
    try {
      const { maskDeep } = backend.checks;
      const dir = path.join(run.dir, 'api-test-data', this.tc.folder);
      fs.mkdirSync(dir, { recursive: true });
      // number continues after the files of earlier runs in this folder (rerun / redo) — never overwrites, never goes back
      const onDisk = fs.readdirSync(dir).map((x) => /^(\d+)_step/.exec(x)).filter(Boolean).map((m) => Number(m[1]));
      const n = nextSeq(run.dir, `api:${this.tc.folder}`, onDisk);
      const f = path.join(dir, `${String(n).padStart(2, '0')}_step${this.s.no}_${call.method}_${p.replace(/[^\w-]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'root'}.json`);
      fs.writeFileSync(f, JSON.stringify({ testcase: this.tc.id, step: this.s.no, source, method: call.method, url: call.url,
        query: call.request.query, headers: maskDeep(call.request.headers), body: maskDeep(call.request.body), responseStatus: call.status }, null, 2) + '\n');
      (this.s.dataFiles = this.s.dataFiles || []).push({ file: path.relative(run.dir, f).split(path.sep).join('/'), source: source === 'captured' ? 'request sent by the UI' : 'request sent by the test', summary: `${call.method} ${p} → ${call.status}`, ok: true, problems: [] });
    } catch (_) { /* recording only */ }
    (run.apiCalls = run.apiCalls || []).push({ caseId: this.tc.id, caseFolder: this.tc.folder, caseTitle: this.tc.case.title || '', step: this.s.no, source,
      name: label || `${call.method} ${p}`, call, checks: [].concat(expect || []).flatMap(backend.checks.expand).filter((c) => !c.invalid) });
  }

  _apiData(call) {
    return { ...call, request: { ...call.request, body: call.request.body }, response: { ...call.response, body: call.response.body, raw: undefined } };
  }

  /**
   * Call an API directly and verify payload/response.
   *   const res = await ev.api({ method: 'POST', url: '/api/login', json: { email } }, { expect: [
   *     { path: 'status', equals: 200 }, { path: 'response.body.data.id', exists: true } ] });
   * Shares cookies with the testcase browser (logged-in session). Returns the call object.
   */
  async api(spec, { expect = [], label, overlayMs } = {}) {
    let call;
    try { call = await backend.api.callApi(this.tc.context.request, spec); } catch (e) {
      throw new BlockedError(`API request failed: ${shortError(e)}`);
    }
    this._collect(call, expect, 'direct', label);
    const results = backend.checks.evaluate(this._apiData(call), expect);
    const html = backend.render.apiHtml(call, results, this._caption('API'));
    await this._backend(html, [this._apiAttachment(call)], results, label || `API ${call.method} ${call.url} → ${call.status}`, overlayMs);
    return call;
  }

  /**
   * Catch the API request the UI sends during `action` and verify its payload and response.
   *   const call = await ev.captureApi('/api/orders', () => ev.click(page.getByRole('button', { name: 'Save' })), {
   *     method: 'POST', expect: [{ path: 'request.body.quantity', equals: 2 }, { path: 'status', equals: 201 }] });
   * match: URL substring, glob ("** /api/orders*"), RegExp or (request) => boolean.
   */
  async captureApi(match, action, { method, expect = [], label, timeout = 20000, overlayMs } = {}) {
    this._langGuard('ev.captureApi');
    timeout = Math.round(timeout * ((this.tc && this.tc.timeoutScale) || 1));   // longer waits on a retry
    let call;
    try { call = await backend.api.captureApi(this.page, match, action, { method, timeout }); } catch (e) {
      if (/Timeout/i.test(e.message)) {
        this._check(`UI sends ${method || ''} request matching ${match}`.replace(/\s+/g, ' '), false, `no matching request within ${timeout} ms`);
      }
      throw e;
    }
    this._collect(call, expect, 'captured', label);
    const results = backend.checks.evaluate(this._apiData(call), expect);
    const html = backend.render.apiHtml(call, results, this._caption('API (captured)'));
    await this._backend(html, [this._apiAttachment(call)], results, label || `API ${call.method} ${call.url} → ${call.status} (from UI)`, overlayMs);
    return call;
  }

  /**
   * A DevTools action as its own step with its own evidence (server error, blocked request, offline, lost response, changed headers).
   *   await ev.simulate({ match: '/api/items', method: 'POST', status: 500, body: { error: { code: 'SYS-INTERNAL', message: '<text from the project>' } },
   *     source: 'API design §5 (code) + src/i18n/en.json (text)' }, () => ev.click(saveButton));
   * mode: respond (default with status/body) | block | offline | drop (reaches the server, answer lost) | headers ({ headers }).
   * The status / body must come from the project (docs first, then code): without `source` the case is BLOCKED, never guessed.
   * Evidence: set-up + the real request the app sent + what the app received (image + devtools.json), then a screenshot of the screen.
   */
  async simulate(spec, action, { label, overlayMs, screenshot = true } = {}) {
    this._langGuard('ev.simulate');
    const mode = spec.mode || (spec.offline ? 'offline' : spec.status != null || spec.body !== undefined ? 'respond' : 'block');
    if (mode === 'respond' && !String(spec.source || '').trim()) {
      throw new BlockedError('Blocked – open question: the simulated status / body has no source. Take it from the docs (then the code) and pass { source }; never invent the text.');
    }
    const r = await devtools.simulate(this.page, this.tc.context, { ...spec, mode, timeout: Math.round((spec.timeout || 15000) * ((this.tc && this.tc.timeoutScale) || 1)) }, action);
    const results = [];
    results.push({ description: `The app sent the request (${r.setup.method} ${r.setup.match})`, ok: !!r.request, actual: r.request ? `${r.request.method} ${r.request.url}` : 'no matching request' });
    if (mode === 'respond' || mode === 'block' || mode === 'offline') results.push({ description: 'The simulated request did not reach the server', ok: true, actual: mode === 'respond' ? 'answered in the browser' : 'cut in the browser' });
    if (mode === 'drop') results.push({ description: 'The request reached the server, the answer was lost', ok: r.reachedServer, actual: String(r.received && r.received.serverStatus) });
    const name = label || `DevTools: ${mode}${r.setup.status ? ' ' + r.setup.status : ''} ${r.setup.method} ${r.setup.match}`;
    const html = devtools.simulateHtml(r, results, this._caption('DevTools action'));
    (this.s.devtools = this.s.devtools || []).push({ mode, match: r.setup.match, status: r.setup.status, source: r.setup.source });
    await this._backend(html, [{ suffix: 'devtools.json', content: JSON.stringify({ setup: { ...r.setup, headers: r.setup.headers && backend.checks.maskDeep(r.setup.headers) },
      request: r.request && { ...r.request, headers: backend.checks.maskDeep(r.request.headers), body: backend.checks.maskDeep(r.request.body) }, received: r.received }, null, 2) }], results, name, overlayMs);
    if (screenshot) { await this.waitForReady({ maxMs: 5000 }).catch(() => {}); await this.screenshot(`After: ${name}`); }
    return r;
  }

  /**
   * Script / analytics tag check (GA, GTM, pixel, chat widget…) in Elements: compare the rendered tag with the spec by meaning.
   *   await ev.checkTag(specText, { source: 'Tracking spec §2', placement: 'head', network: /google-analytics\.com\/g\/collect.*tid=G-ABC123/ });
   * Formatting differences (attribute order, quotes, whitespace, async="", nonce / data-*, //host → https://host, injected loader) are not bugs.
   * NG only when a meaningful part differs: src host / path, IDs, config values, placement (when asked), loaded more than once.
   * No spec text → BLOCKED (open question), never guessed.
   */
  async checkTag(spec, { source, placement, network, label, overlayMs } = {}) {
    this._langGuard('ev.checkTag');
    if (!String(spec || '').trim()) throw new BlockedError('Blocked – open question: the spec has no exact text for the tag; never guess it.');
    await this.waitForReady().catch(() => {});
    const rendered = await devtools.readScripts(this.page);
    const cmp = devtools.tagCompare(String(spec), rendered, { placement, baseUrl: this.page.url() });
    const net = network ? await devtools.readNetwork(this.page, network).catch(() => []) : null;
    const results = cmp.rows.map((x) => ({ description: `${x.part}: ${x.spec}`, ok: x.ok, actual: x.render + (x.note ? ` (${x.note})` : '') }));
    if (net) results.push({ description: `Network: the tag's request was sent (${network})`, ok: net.some((n) => n.status === 0 || (n.status >= 200 && n.status < 300)), actual: net.length ? net.map((n) => `${n.status || 'sent'}`).join(', ') : 'no request' });
    if (cmp.ok) this.tc.result.notes.push(`Step ${this.s.no} — tag check: rendered form differs only in formatting`);
    const html = devtools.tagHtml({ spec: String(spec), source, rendered, cmp, network: net, url: this.page.url() }, this._caption('Elements · tag'));
    await this._backend(html, [{ suffix: 'tag.json', content: JSON.stringify({ source, placement, compare: cmp, network: net, scripts: rendered.filter((x) => cmp.matched.includes(x.i)) }, null, 2) }], results, label || 'Elements: script / tag check', overlayMs);
    return cmp;
  }

  /**
   * Query the database and verify the result (read-only by default).
   *   await ev.sql('SELECT status FROM orders WHERE id = ?', { connection: 'stg', params: [id], expect: [
   *     { path: 'rowCount', equals: 1 }, { path: 'rows[0].status', equals: 'PAID' } ] });
   * connection: profile name (~/.playwright-runtest-evidences/db-<name>.env, filled in by the user) — defaults to createRun({ db }).
   */
  async sql(query, { connection, params = [], expect = [], label, maxRows = 200, allowWrite = false, timeout, overlayMs } = {}) {
    const conn = connection || this.tc.run.opts.db;
    this._logQuery('SQL', `[${typeof conn === 'string' ? conn : 'connection'}]`, query, params);
    if (!conn) throw new BlockedError('No DB connection given (ev.sql(..., { connection: "<name>" }) or createRun({ db: "<name>" }))');
    let q;
    const run = this.tc.run;
    const dbConn = () => (typeof conn === 'string' && run._newKeys && run._newKeys[`db:${conn}`]) || conn;
    try { q = await run._withKey('db', conn, () => backend.db.runQuery(dbConn(), query, { params, allowWrite, timeoutMs: timeout }), (t) => this.note(t)); } catch (e) {
      if (e instanceof BlockedError) throw e;
      if (e.blocked) throw new BlockedError(`Database: ${shortError(e)}`);
      throw new BlockedError(`SQL error: ${shortError(e)}`);
    }
    const results = backend.checks.evaluate({ rowCount: q.rowCount, rows: q.rows, columns: q.columns, durationMs: q.durationMs }, expect);
    const html = backend.render.sqlHtml(q, results, this._caption('DB'), maxRows);
    await this._backend(html, [
      { suffix: 'query.sql', content: `-- ${q.label} · ${nowIso()} · ${q.rowCount} rows (${q.durationMs} ms)\n-- Open in DBeaver (SQL editor) on the same connection to re-run.\n${q.params && q.params.length ? `-- params: ${JSON.stringify(backend.checks.maskDeep(q.params))}\n` : ''}${String(q.sql).trim().replace(/;?$/, ';')}\n` },
      { suffix: 'sql.csv', content: backend.db.toCsv(q) },
      { suffix: 'sql.json', content: JSON.stringify({ connection: q.label, sql: q.sql, params: q.params, rowCount: q.rowCount, columns: q.columns, rows: backend.checks.maskDeep(q.rows), durationMs: q.durationMs }, null, 2) },
    ], results, label || `DB ${q.label}: ${q.rowCount} row(s)`, overlayMs);
    return q;
  }

  /**
   * Run an AWS CLI command with the role the user assumed, and verify the output (read-only by default).
   *   await ev.aws(['s3api', 'head-object', '--bucket', 'b', '--key', 'k.csv'], { expect: [{ path: 'output.ContentLength', gt: 0 }] });
   * Check paths: exitCode, output (parsed JSON), stdout, stderr, durationMs. Without an exitCode check, exitCode 0 is required.
   */
  async aws(args, { expect = [], label, profile, region, allowWrite = false, allowFailure = false, timeout = 60000, overlayMs } = {}) {
    const o = { ...(this.tc.run.opts.aws || {}) };
    const prof = profile || o.profile; const reg = region || o.region;
    let identity;
    const run = this.tc.run; const keyName = prof || 'default'; const note = (t) => this.note(t);
    try { identity = await run._withKey('aws', keyName, () => run._awsIdentity({ profile: prof, region: reg }), note); } catch (e) { throw e instanceof BlockedError ? e : new BlockedError(shortError(e)); }
    let r;
    try { r = await run._withKey('aws', keyName, () => backend.aws.runAws(args, { ...run._awsOpts(prof, reg), timeoutMs: timeout, allowWrite }), note); } catch (e) {
      if (e instanceof BlockedError) throw e;
      throw new BlockedError(`AWS CLI: ${shortError(e)}`);
    }
    r.identity = identity.text;
    const checks = (!allowFailure && !expect.some((c) => c.path === 'exitCode')) ? [{ path: 'exitCode', equals: 0, description: 'Command succeeded (exit code 0)' }, ...expect] : expect;
    const results = backend.checks.evaluate({ exitCode: r.exitCode, output: r.json, stdout: r.stdout, stderr: r.stderr, durationMs: r.durationMs }, checks);
    const html = backend.render.awsHtml(r, results, this._caption('AWS'));
    await this._backend(html, [
      { suffix: 'aws.txt', content: `# role: ${identity.text}\n$ ${r.commandLine}\n# exit ${r.exitCode} (${r.durationMs} ms)\n\n${r.json !== undefined ? JSON.stringify(r.jsonMasked, null, 2) : r.stdoutMasked}\n${r.stderrMasked ? '\n# stderr\n' + r.stderrMasked : ''}` },
    ], results, label || `AWS ${args.slice(0, 2).join(' ')} (exit ${r.exitCode})`, overlayMs);
    return r;
  }

  /**
   * DB check of the record created by the step (UI submit, CMS, API, AWS import): builds a safe, parameterised SELECT
   * for the connection's engine and runs it through ev.sql (evidence image + .sql + .csv + .json).
   *   await ev.dbRecord('customers', { email: 'michael.johnson.vltest@example.com' }, {
   *     columns: ['id', 'name', 'status', 'created_at'], expect: [{ path: 'rowCount', equals: 1 }, { path: 'rows[0].status', equals: 'ACTIVE' }] });
   * where: { col: value } (=), { col: null } (IS NULL), { col: { like: '%VL Test%' } }, { col: { in: [1, 2] } },
   *        { col: { gte: '2026-12-22 10:00:00' } } (gt/gte/lt/lte). Default ORDER BY: orderBy option, LIMIT 50.
   */
  async dbRecord(table, where = {}, { columns = ['*'], orderBy, limit = 50, connection, expect = [], label, ...o } = {}) {
    const conn = connection || this.tc.run.opts.db;
    if (!conn) throw new BlockedError('No DB connection given (ev.dbRecord(..., { connection: "<name>" }) or createRun({ db: "<name>" }))');
    let engine;
    const run = this.tc.run;
    try {
      engine = await run._withKey('db', conn, async () => { const m = typeof conn === 'string' && run._newKeys && run._newKeys[`db:${conn}`]; return m ? backend.db.loadProfile(m).engine : backend.db.loadProfile(conn).engine; }, (t) => this.note(t));
    } catch (e) { throw e instanceof BlockedError ? e : new BlockedError(`Database: ${shortError(e)}`); }
    const pg = engine === 'postgres';
    const qi = (id) => String(id).split('.').map((p) => (p === '*' ? p : pg ? `"${p.replace(/"/g, '""')}"` : `\`${p.replace(/\`/g, '\`\`')}\``)).join('.');
    const params = []; const ph = (v) => { params.push(v); return pg ? '$' + params.length : '?'; };
    const conds = Object.entries(where).map(([k, v]) => {
      if (v === null) return `${qi(k)} IS NULL`;
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('like' in v) return `${qi(k)} LIKE ${ph(v.like)}`;
        if ('in' in v) return `${qi(k)} IN (${[].concat(v.in).map(ph).join(', ')})`;
        const op = { gt: '>', gte: '>=', lt: '<', lte: '<=', ne: '<>' }; const key = Object.keys(op).find((x) => x in v);
        if (key) return `${qi(k)} ${op[key]} ${ph(v[key])}`;
      }
      return `${qi(k)} = ${ph(v)}`;
    });
    const sql = `SELECT ${[].concat(columns).map(qi).join(', ')} FROM ${qi(table)}${conds.length ? ' WHERE ' + conds.join(' AND ') : ''}${orderBy ? ' ORDER BY ' + [].concat(orderBy).map((x) => String(x).split(/\s+/).map((w, i) => (i ? (/^(asc|desc)$/i.test(w) ? w.toUpperCase() : '') : qi(w))).join(' ').trim()).join(', ') : ''} LIMIT ${Number(limit) || 50}`;
    return this.sql(sql, { connection: conn, params, expect, label: label || `DB ${table} ${JSON.stringify(where)}`, ...o });
  }

  /** Stop this testcase as BLOCKED (missing prerequisite, data, account, environment...). */
  block(reason) { throw new BlockedError(reason); }

  actual(text) { this.s.actual = text; }
  /**
   * Bulk test data for tests that need many records (pagination, search, sort, export, list performance…): builds
   * `count` rows whose text values START with "VL Test" + readable English words (lib/bulk-data.js) and inserts them.
   * Evidence = the queries only: step_NN_bulk_<table>.sql (every INSERT with its values + the SELECT to find the rows
   * again in DBeaver) and step_NN_bulk_<table>.xlsx (the rows). No image, no note. The rows are NOT deleted.
   *   const { rows } = await ev.bulkData({ table: 'news', count: 120,
   *     fields: { title: 'title', body: 'paragraph', author: 'person', status: 'PUBLISHED', created_at: 'now' } });
   *   await ev.bulkData({ via: 'api', count: 30, fields: { name: 'person', email: 'email' },
   *     api: (row) => ({ method: 'POST', url: '/api/customers', json: row }) });
   *   await ev.bulkData({ via: 'ui', count: 5, fields: { title: 'title' }, ui: async (row, i, ev) => { ...CMS form... } });
   * via 'db' (default): INSERT only (no UPDATE / DELETE), parameterised, in batches; refused for a connection / host /
   * baseURL that looks like production. key: column used to find the rows again (default: first "VL Test" text column).
   */
  async bulkData({ count, fields, rows: givenRows, via = 'db', table, connection, key, api, ui, batch = 200, seed } = {}) {
    const run = this.tc.run;
    const made = givenRows ? { rows: givenRows, runCode: '' } : bulkLib.makeRows(count, fields, { seed: seed || Date.now() });
    const rows = made.rows;
    if (!rows.length) throw new BlockedError('bulkData: no rows');
    if (!bulkLib.tagged(rows)) throw new BlockedError('bulkData: every row needs a text value that starts with "VL Test" (traceable test data)');
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    const name = String(table || via).replace(/[^\w.-]+/g, '_');
    this.s.bulkNo = (this.s.bulkNo || 0) + 1;
    const base = `step_${pad2(this.s.no)}_bulk_${name}${this.s.bulkNo > 1 ? '_' + this.s.bulkNo : ''}`;
    const writeXlsx = async (extra = []) => {   // the rows, for checking in Excel
      const ExcelJS = require('./deps').loadExcel();
      const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(String(table || via).slice(0, 31));
      ws.addRow([...cols, ...extra.map((x) => x.h)]).font = { bold: true };
      rows.forEach((r, i) => ws.addRow([...cols.map((c) => (r[c] === undefined ? null : typeof r[c] === 'object' && r[c] !== null ? JSON.stringify(r[c]) : r[c])), ...extra.map((x) => x.v[i])]));
      ws.columns.forEach((c, i) => { c.width = Math.min(60, Math.max(10, ...[cols[i] || '', ...rows.slice(0, 50).map((r) => String(r[cols[i]] === undefined ? '' : r[cols[i]]))].map((s) => s.length + 2))); });
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      await wb.xlsx.writeFile(path.join(this.tc.dir, `${base}.xlsx`));
      this.s.evidences.push(`${base}.xlsx`);
    };
    const check = (description, pass, actual) => {
      this.s.checks.push({ description, ok: !!pass, actual: String(actual), detail: '', timestamp: nowIso(), layer: via === 'api' ? 'API' : via === 'ui' ? 'UI' : 'DB', where: `bulk data ${name}` });
      if (!pass) throw new VerificationError(`${description} — actual: ${actual}`);
    };

    if (via === 'db') {
      const conn = connection || run.opts.db;
      if (!conn) throw new BlockedError('bulkData: no DB connection (createRun({ db }) or { connection })');
      if (!/^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)?$/.test(String(table || ''))) throw new BlockedError('bulkData: give a plain table name, e.g. { table: "news" }');
      if (cols.some((c) => !/^[A-Za-z_][\w]*$/.test(c))) throw new BlockedError(`bulkData: column names must be plain identifiers (${cols.join(', ')})`);
      const mem = () => typeof conn === 'string' && run._newKeys && run._newKeys[`db:${conn}`];
      const prof = await run._withKey('db', conn, async () => backend.db.loadProfile(mem() || conn), (t) => this.note(t)).catch((e) => { throw e instanceof BlockedError ? e : new BlockedError(`Database: ${shortError(e)}`); });
      if (bulkLib.looksProduction(typeof conn === 'string' ? conn : '', prof.host, prof.database, run.opts.baseURL)) {
        throw new BlockedError(`bulkData: the connection looks like PRODUCTION (${typeof conn === 'string' ? conn : ''} ${prof.host}/${prof.database}) - bulk insert is only for test environments`);
      }
      const pg = prof.engine === 'postgres';
      const qi = (id) => String(id).split('.').map((p) => (pg ? `"${p}"` : `\`${p}\``)).join('.');
      const lit = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE')
        : `'${(typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/'/g, "''").replace(/\\/g, pg ? '\\' : '\\\\')}'`);
      const exec = (sql, params, allowWrite) => run._withKey('db', conn, () => backend.db.runQuery(mem() || conn, sql, { params, allowWrite, timeoutMs: 120000 }), (t) => this.note(t));
      let affected = 0; let dupRetries = 0;
      for (let s = 0; s < rows.length; s += batch) {
        const part = rows.slice(s, s + batch); const params = []; let n = 0;
        const values = part.map((r) => `(${cols.map((c) => { params.push(r[c] === undefined ? null : r[c]); n++; return pg ? `$${n}` : '?'; }).join(', ')})`).join(', ');
        try { const q = await exec(`INSERT INTO ${qi(table)} (${cols.map(qi).join(', ')}) VALUES ${values}`, params, true); affected += Number(q.rowCount) || part.length; } catch (e) {
          if (e instanceof BlockedError) throw e;
          // a unique column already has this value (rows of an earlier run): new English words for this batch, try again
          if (!givenRows && dupRetries < 5 && /ER_DUP_ENTRY|Duplicate entry|23505|duplicate key/i.test(`${e.code || ''} ${e.message}`)) {
            dupRetries++;
            const fresh = bulkLib.makeRows(rows.length, fields, { seed: Date.now() + dupRetries * 7919 }).rows;
            rows.splice(s, part.length, ...fresh.slice(s, s + part.length));
            s -= batch; continue;
          }
          throw new BlockedError(`bulkData: INSERT into ${table} failed after ${affected} row(s): ${shortError(e)}`);
        }
      }
      const k = key || cols.find((c) => rows.every((r) => typeof r[c] === 'string' && r[c].startsWith(bulkLib.PREFIX))) || cols.find((c) => rows.every((r) => typeof r[c] === 'string' && /vl.?test/i.test(r[c])));
      let found = null;
      if (k) {
        found = 0;
        for (let s = 0; s < rows.length; s += 500) {
          const part = rows.slice(s, s + 500).map((r) => r[k]);
          const q = await exec(`SELECT COUNT(*) AS n FROM ${qi(table)} WHERE ${qi(k)} IN (${part.map((_, i) => (pg ? `$${i + 1}` : '?')).join(', ')})`, part, false);
          found += Number(q.rows[0] && (q.rows[0].n !== undefined ? q.rows[0].n : Object.values(q.rows[0])[0])) || 0;
        }
      }
      // evidence: the queries (every INSERT with its values, re-runnable) + the rows in Excel
      const find = `SELECT * FROM ${qi(table)} WHERE ${qi(k || cols[0])} LIKE '${bulkLib.PREFIX}%' ORDER BY 1 DESC;`;
      const inserts = []; for (let s = 0; s < rows.length; s += batch) {
        inserts.push(`INSERT INTO ${qi(table)} (${cols.map(qi).join(', ')}) VALUES\n${rows.slice(s, s + batch).map((r) => `  (${cols.map((c) => lit(r[c])).join(', ')})`).join(',\n')};`);
      }
      fs.writeFileSync(path.join(this.tc.dir, `${base}.sql`), `-- ${prof.label} · ${nowIso()} · ${rows.length} VL Test rows inserted into ${table} (kept, not deleted)\n-- Find them again (DBeaver):\n${find}\n\n${inserts.join('\n\n')}\n`);
      this.s.evidences.push(`${base}.sql`);
      await writeXlsx();
      this._logQuery('SQL', `[${typeof conn === 'string' ? conn : 'connection'}] ${rows.length} VL Test rows inserted into ${table} (all INSERTs in ${base}.sql)`, find);
      check(`${rows.length} VL Test rows inserted into ${table}`, affected === rows.length, affected);
      if (found !== null) check(`Inserted rows found again by ${k}`, found >= rows.length, found);
      return { rows, affected, found, runCode: made.runCode };
    }

    if (via === 'api') {
      if (typeof api !== 'function') throw new BlockedError('bulkData via api: give api: (row, i) => ({ method, url, json })');
      const statuses = []; const ids = []; const lines = [];
      for (let i = 0; i < rows.length; i++) {
        const spec = api(rows[i], i); let call;
        try { call = await backend.api.callApi(this.tc.context.request, spec); } catch (e) { throw new BlockedError(`bulkData via api: request ${i + 1} failed: ${shortError(e)}`); }
        statuses.push(call.status);
        const b = call.response && call.response.body;
        ids.push(b && typeof b === 'object' ? (b.id !== undefined ? b.id : b.data && b.data.id !== undefined ? b.data.id : '') : '');
        lines.push(`${call.method} ${call.url} → ${call.status}\n${JSON.stringify(backend.checks.maskDeep(spec.json !== undefined ? spec.json : spec.data !== undefined ? spec.data : spec.form || ''))}`);
      }
      fs.writeFileSync(path.join(this.tc.dir, `${base}.txt`), `# ${nowIso()} · ${rows.length} API requests (VL Test records, kept, not deleted)\n\n${lines.join('\n\n')}\n`);
      this.s.evidences.push(`${base}.txt`);
      await writeXlsx([{ h: 'status', v: statuses }, { h: 'id', v: ids }]);
      const good = statuses.filter((s) => s >= 200 && s < 300).length;
      check(`${rows.length} VL Test records created through the API (2xx)`, good === rows.length, `${good} / ${rows.length}`);
      return { rows, statuses, ids, runCode: made.runCode };
    }

    if (via === 'ui') {
      if (typeof ui !== 'function') throw new BlockedError('bulkData via ui: give ui: async (row, i, ev) => { … }');
      for (let i = 0; i < rows.length; i++) await ui(rows[i], i, this);
      await writeXlsx();
      check(`${rows.length} VL Test records entered in the UI`, true, rows.length);
      return { rows, runCode: made.runCode };
    }
    throw new BlockedError(`bulkData: via must be 'db', 'api' or 'ui' (got ${via})`);
  }

  note(text) { this.tc.result.notes.push(`Step ${this.s.no}: ${text}`); }

  /** Language of this run ('ja' …) and the text for it — same as tc.lang / tc.t(). */
  get lang() { return this.tc.lang; }
  t(map) { return this.tc.t(map); }
}

// ------------------------------------------------------------------------------------------
async function createRun(opts = {}) {
  if (!opts.testcaseFile) throw new Error('createRun: testcaseFile is required');
  const parsed = opts.parsed || await parseTestcases(opts.testcaseFile);
  if (!parsed.cases.length) throw new Error(`No testcase found in ${parsed.file}. ${parsed.warnings.join(' ')}`);
  return new Run(opts, parsed);
}

require('./error-checks')({ Run, StepEvidence, hl, BlockedError, VerificationError, nowIso, shortError });
require('./upload-checks')({ StepEvidence, hl, BlockedError, VerificationError, nowIso, shortError });
require('./display-checks')({ CaseRun, StepEvidence, backend, hl, BlockedError, VerificationError, nowIso, shortError });
require('./aws-flow')(StepEvidence, { backend, BlockedError, VerificationError, nowIso, shortError });
require('./email-checks')({ StepEvidence, BlockedError, VerificationError, nowIso, shortError });
require('./i18n-checks')({ StepEvidence, hl, VerificationError, nowIso });
require('./field-helpers')({ Run, CaseRun, StepEvidence, BlockedError, VerificationError, nowIso });

module.exports = { createRun, makeResultDir, STATUS, BlockedError, VerificationError, summarize };
