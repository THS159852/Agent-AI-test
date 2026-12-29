'use strict';
/**
 * Helpers from real project use (field lessons, Dec 2026):
 *   tc.runToken / tc.code('DEL22')     own record codes per run: <prefix>-<yyyyMMddHHmm>-DEL22 (reruns never collide)
 *   tc.runCodePattern(suffix)          RegExp for records of THIS or EARLIER runs (/^<prefix>-\d{12}-01$/)
 *   ev.guardTarget(code, action)       data safety: refuse (BLOCKED) a change / delete on a record that is not a test record
 *   ev.productFail(desc, actual)       a product defect found while PREPARING a step = NG (not BLOCKED)
 *   ev.clickInert(locator, label)      button of a function built in a later phase: shown in its normal colour, click does nothing
 *   ev.wait(ms, { real: true })        cosmetic pause ÷ speed; real: true = meaningful wait, never shortened
 *
 * All names / prefixes / labels below are EXAMPLES — a project script uses the project's own values (testcase, config).
 * Data safety config: createRun({ dataSafety: { prefix: 'QC-AUTO', protected: ['QC-AUTO-SMOKE-01'] } })
 * (default prefix: 'VL Test' / 'VL-TEST' / 'VLTEST', same as the bulk data rule).
 */
module.exports = function install({ Run, CaseRun, StepEvidence, BlockedError, VerificationError, nowIso }) {
  const S = StepEvidence.prototype;
  const C = CaseRun.prototype;
  const pad = (n) => String(n).padStart(2, '0');

  const runToken = (run) => {
    if (!run._runToken) {
      const d = run.startedAt ? new Date(run.startedAt) : new Date();
      run._runToken = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`;
    }
    return run._runToken;
  };
  const safety = (run) => {
    const cfg = run.opts.dataSafety || {};
    const prefixes = [].concat(cfg.prefix || cfg.prefixes || ['VL Test', 'VL-TEST', 'VLTEST']).filter(Boolean).map(String);
    return { prefixes, prefix: prefixes[0], protected: new Set([].concat(cfg.protected || []).map(String)) };
  };
  const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  Object.defineProperty(C, 'runToken', { get() { return runToken(this.run); }, configurable: true });
  /** Code of an own record of this run: tc.code('DEL22') → "QC-AUTO-202612291530-DEL22". */
  C.code = function code(suffix, { prefix } = {}) {
    const p = String(prefix || safety(this.run).prefix).replace(/\s+/g, '-');
    return `${p}-${runToken(this.run)}${suffix ? `-${suffix}` : ''}`;
  };
  /** Records of any run with this suffix (an older run may have left one with the same value). */
  C.runCodePattern = function runCodePattern(suffix, { prefix } = {}) {
    const p = esc(String(prefix || safety(this.run).prefix).replace(/\s+/g, '-'));
    return new RegExp(`^${p}-\\d{12}${suffix ? `-${esc(suffix)}` : ''}$`);
  };
  Object.defineProperty(Run.prototype, 'runToken', { get() { return runToken(this); }, configurable: true });

  /**
   * Call before every action that changes or deletes data:
   *   ev.guardTarget(code, 'delete');   → BLOCKED "DATA SAFETY: refused …" unless the code starts with the test prefix
   * Existing data on the environment is never touched, even when a script fix points at the wrong row.
   */
  S.guardTarget = function guardTarget(code, action = 'change') {
    const sf = safety(this.tc.run);
    const v = String(code == null ? '' : code).trim();
    const ok = v && sf.prefixes.some((p) => v.startsWith(p) || v.startsWith(p.replace(/\s+/g, '-'))) && !sf.protected.has(v);
    if (!ok) throw new BlockedError(`DATA SAFETY: refused to ${action} record "${v || '(empty)'}" - only records whose code starts with ${sf.prefixes.map((p) => `"${p}"`).join(' / ')} (created by the test) may be changed`);
    this.tc.result.notes.push(`Step ${this.s.no}: data safety OK - ${action} on own test record ${v}`);
    return true;
  };

  /**
   * A setup / preparation action failed because of the PRODUCT (list empty, button missing, error message):
   *   ev.productFail('[Delete] button is shown on the row', 'no [Delete] button');
   * → the step is NG with a bug report. Use ev.block() only when the environment / data / account / open question
   * prevents execution (DEV down, seed data missing, waiting for an answer).
   */
  S.productFail = async function productFail(description, actual) {
    await this.screenshot(`FAILED: ${description}`).catch(() => {});
    this.s.checks.push({ description, ok: false, actual: String(actual || 'not as expected'), detail: 'product defect found while preparing the step', timestamp: nowIso() });
    throw new VerificationError(`${description} — actual: ${actual || 'not as expected'}`);
  };

  /**
   * Button of a function built in a later phase: "shown in its normal colour, clicking it does nothing".
   *   await ev.clickInert(page.getByRole('button', { name: 'Cancel Application' }), '[Cancel Application]');
   * Checks: shown, not disabled; after the click no dialog / screen / message appears and the URL stays. A dialog that
   * opens anyway is closed with Cancel (never confirmed); a page change goes back.
   */
  S.clickInert = async function clickInert(locator, label, { waitMs = 1500, messages = '.ant-message-notice, .ant-notification-notice, [role="alert"], [role="status"], .toast, .el-message, .MuiSnackbar-root' } = {}) {
    const page = this.page;
    const loc = locator.first();
    if (!(await locator.count())) return this._check(`${label} is shown in its normal colour`, false, 'not shown');
    const disabled = await loc.isDisabled().catch(() => false);
    const count = (sel) => page.locator(sel).count().catch(() => 0);
    const url0 = page.url(); const dlg0 = await count('[role="dialog"], [role="alertdialog"]'); const msg0 = await count(messages);
    await this.click(loc, { label: `${label} (function of a later phase)` });
    await page.waitForTimeout(waitMs);
    const url1 = page.url(); const dlg1 = await count('[role="dialog"], [role="alertdialog"]'); const msg1 = await count(messages);
    if (dlg1 > dlg0) {
      await this.screenshot(`${label}: a dialog opened`).catch(() => {});
      await page.getByRole('dialog').last().getByRole('button', { name: /^(cancel|close|no|キャンセル|閉じる|いいえ)$/i }).first().click({ timeout: 3000 }).catch(() => page.keyboard.press('Escape').catch(() => {}));
    }
    if (url1 !== url0) await page.goBack().catch(() => {});
    this.s.checks.push({ description: `${label} is shown in its normal colour (not greyed out)`, ok: !disabled, actual: disabled ? 'disabled' : 'enabled', timestamp: nowIso() });
    const inert = dlg1 === dlg0 && msg1 === msg0 && url1 === url0;
    this.s.checks.push({ description: `Clicking ${label} does nothing (no dialog / screen / message, URL unchanged)`, ok: inert, actual: `dialogs ${dlg0}→${dlg1}, messages ${msg0}→${msg1}, URL ${url1 === url0 ? 'unchanged' : url1}`, timestamp: nowIso() });
    if (disabled || !inert) throw new VerificationError(`${label} ${disabled ? 'is disabled' : 'did something when clicked'} — expected: shown, click does nothing (later phase)`);
  };

  /** Pause: cosmetic waits are divided by the run speed; { real: true } (e.g. "wait 2 minutes so Last Updated changes") is never shortened. */
  S.wait = async function wait(ms, { real = false, why } = {}) {
    const t = real ? ms : Math.round(ms / (this.tc.speed || 1));
    if (real && why) this.tc.result.notes.push(`Step ${this.s.no}: waited ${Math.round(ms / 1000)} s - ${why}`);
    await this.page.waitForTimeout(t);
  };
};
