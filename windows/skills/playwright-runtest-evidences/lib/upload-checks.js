'use strict';
/**
 * File upload checks (CMS image / gif / document fields…):
 *   const files = await ev.uploadTestFiles({ allowed: ['jpg', 'png', 'gif'], maxBytes: 2 * 1024 * 1024 });
 *   await ev.checkUploads(page.locator('input[type=file]'), files, {
 *     accepted: page.locator('.preview img'), rejected: page.locator('.error'),
 *     after: () => ev.click(page.getByRole('button', { name: 'Save' })),   // when the app validates on submit
 *   });
 * Files go to upload-test-data/case_XX_<ID>/ (same tree as evidences/), are checked to open correctly before use,
 * and every file gets a screenshot + a check row: expected accept/reject vs what the screen showed.
 */
const fs = require('fs');
const path = require('path');
const { generateUploadFiles } = require('./upload-files');

module.exports = function install({ StepEvidence, hl, BlockedError, VerificationError, nowIso, shortError }) {
  const S = StepEvidence.prototype;

  S.uploadTestFiles = async function uploadTestFiles(rules = {}) {
    const dir = path.join(this.tc.run.dir, 'upload-test-data', this.tc.folder);
    const renderPage = async () => (await this.tc.run._renderContext()).newPage();
    let files;
    try { files = await generateUploadFiles(dir, rules, renderPage); } catch (e) { throw new BlockedError(`Upload test files: ${shortError(e)}`); }
    // each file must really open (an image that does not decode would make the "allowed" case meaningless)
    const page = await renderPage();
    try {
      for (const f of files) {
        if (f.missing) { f.valid = false; f.check = 'not generated'; continue; }
        const buf = fs.readFileSync(f.path);
        let ok = true; let note = `${buf.length} bytes`;
        if (/^(png|jpe?g|gif|webp|bmp|svg)$/.test(f.ext) && !/fake|empty|double/.test(f.name)) {
          const dim = await page.evaluate(async ({ b64, mime }) => new Promise((res) => {
            const i = new Image(); i.onload = () => res(`${i.naturalWidth}x${i.naturalHeight}`); i.onerror = () => res(null); i.src = `data:${mime};base64,${b64}`;
          }), { b64: buf.toString('base64'), mime: f.mime });
          ok = !!dim; note += dim ? ` · ${dim}` : ' · does not decode';
        } else if (f.ext === 'pdf' && !/fake|empty/.test(f.name)) ok = buf.subarray(0, 5).toString() === '%PDF-';
        else if (/^(zip|docx|xlsx)$/.test(f.ext)) ok = buf[0] === 0x50 && buf[1] === 0x4b;
        f.valid = ok; f.check = note;
      }
    } finally { await page.close().catch(() => {}); }
    for (const f of files) {
      (this.s.dataFiles = this.s.dataFiles || []).push({ file: f.path ? path.relative(this.tc.run.dir, f.path).split(path.sep).join('/') : `(${f.name})`,
        source: `${f.expect === 'accept' ? 'should be ACCEPTED' : 'should be REJECTED'} — ${f.reason}`, summary: f.check, ok: f.valid !== false, problems: f.valid === false ? [f.check] : [] });
    }
    const broken = files.filter((f) => f.valid === false && !f.missing);
    this.s.checks.push({ description: `Upload test files generated and checked before use (${files.filter((f) => !f.missing).length} files)`, ok: !broken.length,
      actual: broken.length ? `broken: ${broken.map((f) => f.name).join(', ')}` : `${files.filter((f) => f.expect === 'accept').length} to accept, ${files.filter((f) => f.expect === 'reject').length} to reject`, detail: '', timestamp: nowIso() });
    if (broken.length) throw new BlockedError(`Upload test files do not open: ${broken.map((f) => f.name).join(', ')}`);
    const missing = files.filter((f) => f.missing);
    if (missing.length) this.tc.result.notes.push(`Step ${this.s.no} — upload formats not generated (give a sample): ${missing.map((f) => `${f.ext} (${f.reason})`).join('; ')}`);
    return files.filter((f) => !f.missing);
  };

  /**
   * Upload each file and compare with its expectation (accept / reject).
   * accepted / rejected: locator or (file) => locator showing success (preview, file name, success toast) / error.
   * observe(file) → 'accepted' | 'rejected' overrides the locators. before/after(file): actions around the upload
   * (open dialog, click Save…). reset(file): bring the form back between files (default: reload the page).
   */
  S.checkUploads = async function checkUploads(input, files, { accepted, rejected, observe, before, after, reset, timeout = 8000, label = 'Upload' } = {}) {
    timeout = Math.round(timeout * ((this.tc && this.tc.timeoutScale) || 1));   // longer waits on a retry
    const results = [];
    const pick = (x, f) => (typeof x === 'function' ? x(f) : x);
    const acceptAttr = await input.first().getAttribute('accept').catch(() => null);
    this.s.checks.push({ description: `${label}: file input accept attribute`, ok: true, actual: acceptAttr || '(none — any file can be chosen)', detail: '', timestamp: nowIso() });
    let first = true;
    for (const f of files) {
      if (!first) {
        try { if (reset) await reset(f); else await this.page.reload({ waitUntil: 'domcontentloaded' }); } catch (e) { throw new BlockedError(`${label}: cannot reset the form: ${shortError(e)}`); }
      }
      first = false;
      if (before) await before(f);
      try { await input.first().setInputFiles(f.path); } catch (e) { results.push({ f, actual: 'rejected', note: `browser refused: ${shortError(e)}` }); continue; }
      if (after) await after(f).catch(() => {});
      let actual = 'unknown'; let note = '';
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        if (observe) { actual = await observe(f); if (actual === 'accepted' || actual === 'rejected') break; }
        else {
          const rj = rejected && pick(rejected, f); const ac = accepted && pick(accepted, f);
          if (rj && await rj.first().isVisible().catch(() => false)) { actual = 'rejected'; note = ((await rj.first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim().slice(0, 140); break; }
          if (ac && await ac.first().isVisible().catch(() => false)) { actual = 'accepted'; break; }
        }
        await this.page.waitForTimeout(250);
      }
      const want = f.expect === 'accept' ? 'accepted' : 'rejected';
      const okRow = actual === want;
      const targets = [input.first()];
      const rj = rejected && pick(rejected, f); const ac = accepted && pick(accepted, f);
      if (actual === 'rejected' && rj) targets.push(rj.first()); if (actual === 'accepted' && ac) targets.push(ac.first());
      await this.screenshot(`${label}: ${f.name} — expected ${want}, actual ${actual}`, { highlight: targets, color: okRow ? hl.COLORS.target : hl.COLORS.fail }).catch(() => {});
      results.push({ f, actual, note, ok: okRow });
    }
    const ts = nowIso();
    for (const r of results) {
      const ok = r.ok !== undefined ? r.ok : r.actual === (r.f.expect === 'accept' ? 'accepted' : 'rejected');
      r.ok = ok;
      this.s.checks.push({ description: `${label}: ${r.f.name} (${r.f.reason}, ${r.f.bytes} bytes) → should be ${r.f.expect === 'accept' ? 'accepted' : 'rejected'}`,
        ok, actual: `${r.actual}${r.note ? ` — "${r.note}"` : ''}`, detail: '', timestamp: ts });
    }
    const bad = results.filter((r) => !r.ok);
    if (bad.length) throw new VerificationError(`${label}: ${bad.length}/${results.length} file(s) not handled as expected — ${bad.map((r) => `${r.f.name}: expected ${r.f.expect === 'accept' ? 'accepted' : 'rejected'}, actual ${r.actual}`).join('; ')}`);
    return results;
  };
};
