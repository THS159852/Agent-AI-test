'use strict';
/**
 * Error-message testcases. Only the testcases of the testcase file are run — never extra flows.
 *
 * Run scope (createRun({ scope })):
 *   'happy' (default)  testcases whose expected result is an error message are SKIPPED
 *                      (run them only when the user asks: createRun({ scope: 'happy', errorMessages: true }))
 *   'regression'       every testcase runs, error-message testcases included
 * A testcase counts as an error-message case when its expected result talks about an error / validation message
 * (see ERROR_CASE); force it with run.case(id, fn, { errorCase: true | false }).
 *
 *   ev.expectErrorMessage(message, { field, value, submit, errors, notSaved })   UI / CMS: the message is shown
 *   ev.apiErrors(validSpec, cases, { messagePath })                              API: 4xx + error message
 *   (AWS: invalid file → ev.s3Upload + ev.lambdaRun/awsLogs({ mustContain: error }) + ev.dbRecord rowCount 0)
 */

const ERROR_CASE = /(error|validation|invalid|is required|required field|must (be|not)|not allowed|cannot be|can't be|too (long|short|large|big)|exceed|already (exists|taken|registered)|failed|reject|unauthori[sz]ed|forbidden|\b4\d\d\b|エラー|必須|入力してください|不正|無効|できません|超え|lỗi|bắt buộc|không hợp lệ|không được)/i;

module.exports = function install({ Run, StepEvidence, hl, BlockedError, VerificationError, nowIso, shortError }) {
  const S = StepEvidence.prototype;
  const R = Run.prototype;

  R.isRegression = function isRegression() { return /^(regression|full|full-regression)$/i.test(String(this.opts.scope || '')); };
  R.runsErrorCases = function runsErrorCases() { return this.opts.errorMessages !== undefined ? !!this.opts.errorMessages : this.isRegression(); };
  /** Is this testcase about an error message? (expected result / title) */
  R.isErrorCase = function isErrorCase(c) {
    const text = [c.title, c.expected, ...(c.steps || []).map((s) => s.expected)].filter(Boolean).join(' \n ')
      // "no errors" / "without error" describe a happy result, not an error case
      .replace(/\b(no|without|zero|any)\s+(js\s+|console\s+)?(errors?|error messages?)\b|không (có )?lỗi|エラー(が)?(なし|ない|出ない|表示されない)/gi, ' ');
    return ERROR_CASE.test(text);
  };
  S.isRegression = function isRegression() { return this.tc.run.isRegression(); };

  /**
   * UI / CMS: do what the testcase step says (optionally put `value` in `field`), submit, and verify the error message
   * the expected result names. Native browser validation messages count. Screenshot with the field + message.
   *   await ev.expectErrorMessage('Title is required', { field: page.getByLabel('Title'), value: '',
   *     submit: page.getByRole('button', { name: 'Save' }), errors: page.locator('.error, [role=alert]'),
   *     notSaved: async () => (await page.locator('tr', { hasText: 'VL Test' }).count()) === 0 });
   */
  S.expectErrorMessage = async function expectErrorMessage(message, { field, value, submit, errors, notSaved, timeout = 8000, description } = {}) {
    timeout = Math.round(timeout * ((this.tc && this.tc.timeoutScale) || 1));   // longer waits on a retry
    const loc = field && field.first();
    if (loc && value !== undefined) {
      await loc.fill(String(value)).catch(async () => { await loc.evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, String(value)); });
    }
    if (submit) await (typeof submit === 'function' ? submit() : this.click(submit.first(), { screenshot: false, label: 'Submit' }));
    const errs = errors || this.page.locator('[role=alert], .error, .errors, .invalid-feedback, .help-block, .text-danger, .el-form-item__error, .ant-form-item-explain-error, .MuiFormHelperText-root.Mui-error');
    let shown = ''; let native = ''; const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      native = loc ? await loc.evaluate((el) => (el.validity && !el.validity.valid ? el.validationMessage : '')).catch(() => '') : '';
      shown = (await errs.allInnerTexts().catch(() => [])).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ');
      const all = `${shown} ${native}`;
      if (message instanceof RegExp ? message.test(all) : all.includes(String(message))) break;
      await this.page.waitForTimeout(250);
    }
    const all = `${shown}${native ? `${shown ? ' | ' : ''}(browser) ${native}` : ''}`;
    let ok = message instanceof RegExp ? message.test(all) : all.includes(String(message));
    let saved = '';
    if (notSaved) { const ns = await notSaved().catch(() => false); if (!ns) { ok = false; saved = ' · but the data WAS saved'; } }
    const targets = []; if (loc) targets.push(loc);
    const vis = errs.filter({ hasText: message instanceof RegExp ? message : String(message) });
    if (await vis.first().isVisible().catch(() => false)) targets.push(vis.first());
    else if (await errs.first().isVisible().catch(() => false)) targets.push(errs.first());
    await this.screenshot(`${ok ? 'Verified' : 'FAILED'}: error message "${message}"`, { highlight: targets, color: ok ? hl.COLORS.target : hl.COLORS.fail }).catch(() => {});
    this._check(description || `Error message "${message}" is shown`, ok, `${all || 'no error message shown'}${saved}`);
  };

  /**
   * API error responses — one entry per error case of the testcase. Each changes the valid request and expects a
   * 4xx (or the given status) and the error message. Helpers: missing:<field>, wrongType:<field>, tooLong:<field>:<n>,
   * noAuth, empty, or { spec } to override the request.
   *   await ev.apiErrors({ method: 'POST', url: '/api/articles', json: valid }, [
   *     { kind: 'missing:title', status: 422, message: 'title is required' } ], { messagePath: 'response.body.message' });
   */
  S.apiErrors = async function apiErrors(valid, cases, { messagePath, label = 'API error' } = {}) {
    const out = []; const failed = [];
    for (const c of cases) {
      const spec = JSON.parse(JSON.stringify(valid)); const body = spec.json;
      const [kind, field, n] = String(c.kind || 'custom').split(':');
      let why = c.why || '';
      if (kind === 'missing' && body) { delete body[field]; why = why || `"${field}" missing`; }
      else if (kind === 'wrongType' && body) { body[field] = typeof body[field] === 'number' ? 'VL Test not a number' : 12345; why = why || `"${field}" wrong type`; }
      else if (kind === 'tooLong' && body) { body[field] = require('./test-data').lengthText(Number(n) + 1); why = why || `"${field}" longer than ${n}`; }
      else if (kind === 'noAuth') { for (const k of Object.keys(spec.headers || {})) if (/authorization|token|cookie|api[-_]?key/i.test(k)) delete spec.headers[k]; why = why || 'no authentication'; }
      else if (kind === 'empty') { spec.json = {}; why = why || 'empty body'; }
      if (c.spec) Object.assign(spec, c.spec);
      why = why || 'error case';
      const expect = [c.status ? { path: 'status', equals: c.status, description: `${why} → status ${c.status}` } : { path: 'status', gte: 400, description: `${why} → 4xx error` },
        ...(c.status ? [] : [{ path: 'status', lt: 500, description: `${why} → not a server error (5xx)` }]),
        ...(messagePath ? [c.message ? { path: messagePath, ...(c.message instanceof RegExp ? { matches: c.message } : { contains: c.message }), description: `${why} → message "${c.message}"` }
          : { path: messagePath, exists: true, description: `${why} → error message returned` }] : []),
        ...[].concat(c.expect || [])];
      try { out.push(await this.api(spec, { expect, label: `${label}: ${why}` })); } catch (e) {
        if (e instanceof VerificationError) failed.push(e.message); else throw e;
      }
    }
    if (failed.length) throw new VerificationError(failed.join('; '));
    return out;
  };
};

module.exports.ERROR_CASE = ERROR_CASE;
