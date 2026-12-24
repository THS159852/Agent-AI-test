'use strict';
/**
 * AWS end-to-end flow for a testcase:  upload to S3 → Lambda / Batch triggered → DB / DynamoDB → logs.
 * Every helper records evidence (image + text/log file in evidences/case_XX_<ID>/) and adds the events to the
 * testcase's AWS timeline (evidence-report.md). Only s3Upload writes; everything else is read-only.
 *
 * These functions are installed as methods of the step object `ev` (see runner.js).
 */
const fs = require('fs');
const path = require('path');

module.exports = function install(StepEvidence, { backend, BlockedError, VerificationError, nowIso, shortError }) {
  const P = StepEvidence.prototype;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const iso = (ms) => (ms ? nowIso(new Date(ms)) : '');
  const ok = (description, pass, actual, expected = '') => ({ description, path: '', op: '', expected, actual: String(actual), ok: !!pass, sensitive: false });

  /** Add one event to the testcase AWS timeline. */
  P.timeline = function timeline(text, atMs = Date.now()) {
    (this.s.timeline = this.s.timeline || []).push({ at: atMs, time: iso(atMs), text });
  };

  P._awsCtx = async function _awsCtx(o = {}) {
    const a = { ...(this.tc.run.opts.aws || {}) };
    const profile = o.profile || a.profile; const region = o.region || a.region;
    let identity;
    const run = this.tc.run;
    try { identity = await run._withKey('aws', profile || 'default', () => run._awsIdentity({ profile, region }), (t) => this.note(t)); } catch (e) { throw e instanceof BlockedError ? e : new BlockedError(shortError(e)); }
    return { profile, region, identity: identity.text };
  };

  P._awsRun = async function _awsRun(args, ctx, { allowWrite = false, timeout = 60000 } = {}) {
    try {
      const run = this.tc.run;
      const r = await run._withKey('aws', ctx.profile || 'default', () => backend.aws.runAws(args, { ...run._awsOpts(ctx.profile, ctx.region), timeoutMs: timeout, allowWrite }), (t) => this.note(t));
      r.identity = ctx.identity;
      return r;
    } catch (e) { throw e instanceof BlockedError ? e : new BlockedError(`AWS CLI: ${shortError(e)}`); }
  };

  /** Render one AWS evidence (image + attachments), then fail if a check failed. */
  P._awsEvidence = async function _awsEvidence(r, results, label, attachments = [], overlayMs) {
    const html = backend.render.awsHtml(r, results, this._caption('AWS'));
    const att = [{ suffix: 'aws.txt', content: `# role: ${r.identity}\n$ ${r.commandLine}\n# exit ${r.exitCode} (${r.durationMs} ms)\n\n${r.json !== undefined ? JSON.stringify(r.jsonMasked, null, 2) : r.stdoutMasked}\n${r.stderrMasked ? '\n# stderr\n' + r.stderrMasked : ''}` }, ...attachments];
    await this._backend(html, att, results, label, overlayMs);
  };

  /** Moment used to find what the upload triggered (logs, jobs). Defaults to the last upload of the testcase. */
  P._since = function _since(since) {
    if (since instanceof Date) return since.getTime();
    if (typeof since === 'number') return since;
    if (typeof since === 'string' && since) return Date.parse(since);
    return this.tc.lastUploadAt || this.tc.startedAtMs || Date.now() - 15 * 60000;
  };

  /**
   * Upload a test data file to S3 (WRITE — only with the user's approval: pass { allowWrite: true }) and prove it:
   * the cp output + head-object (size equal to the local file, ETag, LastModified).
   *   await ev.s3Upload(f.path, 's3://bucket/in/customers_vltest.csv', { allowWrite: true });
   */
  P.s3Upload = async function s3Upload(localFile, s3Uri, { allowWrite = false, expect = [], label, extraArgs = [], ...o } = {}) {
    if (!allowWrite) throw new BlockedError('S3 upload is a write: call ev.s3Upload(..., { allowWrite: true }) only after the user approved it');
    if (!fs.existsSync(localFile)) throw new BlockedError(`File to upload not found: ${localFile}`);
    const m = /^s3:\/\/([^/]+)\/(.+)$/.exec(s3Uri);
    if (!m) throw new BlockedError(`Not an S3 object URI: ${s3Uri}`);
    const [, bucket, key] = m;
    const size = fs.statSync(localFile).size;
    const ctx = await this._awsCtx(o);
    const startedAt = Date.now();
    const up = await this._awsRun(['s3', 'cp', localFile, s3Uri, ...extraArgs], ctx, { allowWrite: true, timeout: o.timeout || 300000 });
    const upResults = [ok('Upload command succeeded (exit code 0)', up.exitCode === 0, `exit ${up.exitCode}`, 'exit 0'),
      ok('CLI reports the upload', /upload:/i.test(up.stdout), (up.stdout.trim().split(/\r?\n/).pop() || '(no output)').slice(0, 160), 'upload: … to s3://…')];
    this.tc.lastUploadAt = startedAt - 5000; // a little margin for clock skew
    this.timeline(`Uploaded ${path.basename(localFile)} (${size} bytes) → ${s3Uri}`, startedAt);
    await this._awsEvidence(up, upResults, label || `S3 upload ${path.basename(localFile)} → ${s3Uri}`);
    const head = await this._awsRun(['s3api', 'head-object', '--bucket', bucket, '--key', key], ctx);
    const results = [ok('Object exists in S3', head.exitCode === 0, head.exitCode === 0 ? 'found' : `exit ${head.exitCode}`, 'found'),
      ...backend.checks.evaluate({ exitCode: head.exitCode, output: head.json || {} }, [{ path: 'output.ContentLength', equals: size, description: `Size equals the local file (${size} bytes)` }, ...[].concat(expect)])];
    if (head.json && head.json.LastModified) this.timeline(`S3 object stored (LastModified ${head.json.LastModified})`, Date.parse(head.json.LastModified) || Date.now());
    await this._awsEvidence(head, results, `S3 head-object ${s3Uri}`);
    return { bucket, key, size, uploadedAt: iso(startedAt), head: head.json };
  };

  /**
   * Re-run a read-only AWS command until `until(output, result)` is true (or returns { done, ok, actual }).
   * Evidence: the last output + a table of every poll with its time. Timeout → FAIL.
   *   await ev.awsWaitFor(['batch','describe-jobs','--jobs',id], (o) => ['SUCCEEDED','FAILED'].includes(o.jobs[0].status), { timeout: 600000 });
   */
  P.awsWaitFor = async function awsWaitFor(args, until, { timeout = 300000, interval = 10000, description, label, expect = [], summary, ...o } = {}) {
    const ctx = await this._awsCtx(o);
    const t0 = Date.now(); const polls = []; let r; let verdict = { done: false };
    for (;;) {
      r = await this._awsRun(args, ctx);
      let v; try { v = until(r.json, r); } catch (_) { v = false; }
      verdict = typeof v === 'object' && v !== null ? { done: !!v.done, ok: v.ok !== false, actual: v.actual } : { done: !!v, ok: true };
      polls.push(`${nowIso()}  exit ${r.exitCode}  ${summary ? String(summary(r.json, r) || '').slice(0, 200) : verdict.done ? 'condition met' : 'waiting'}`);
      if (verdict.done || Date.now() - t0 + interval > timeout) break;
      await sleep(interval);
    }
    const waited = Math.round((Date.now() - t0) / 1000);
    const results = [ok(description || 'Condition met', verdict.done && verdict.ok, verdict.actual || (verdict.done ? `after ${waited} s (${polls.length} checks)` : `not met after ${waited} s (${polls.length} checks)`)),
      ...backend.checks.evaluate({ exitCode: r.exitCode, output: r.json, stdout: r.stdout }, [].concat(expect))];
    await this._awsEvidence(r, results, label || `Wait: ${description || args.slice(0, 2).join(' ')}`, [{ suffix: 'polls.txt', content: `$ ${r.commandLine}\n\n${polls.join('\n')}\n` }]);
    return r.json;
  };

  /**
   * CloudWatch logs as evidence: the full log is saved as a .log file next to the screenshots, the image shows the
   * last lines and the checks. Waits until `until` appears (default: any event).
   *   await ev.awsLogs({ logGroup: '/aws/lambda/import-customers', filter: '"customers_vltest.csv"', mustContain: ['Imported 3'] });
   * since: Date | ms | ISO (default: last ev.s3Upload of this testcase). stream: one log stream (get-log-events).
   * failOn: lines that make the check fail (default ERROR / Exception / Traceback / Task timed out).
   */
  P.awsLogs = async function awsLogs({ logGroup, stream, filter, since, until, mustContain = [], mustNotContain = [], failOn = /\b(ERROR|Exception|Traceback|Task timed out)\b/,
    timeout = 180000, interval = 10000, label, maxLines = 5000, ...o } = {}) {
    if (!logGroup) throw new BlockedError('awsLogs: logGroup is required');
    const ctx = await this._awsCtx(o);
    const start = this._since(since);
    const args = stream
      ? ['logs', 'get-log-events', '--log-group-name', logGroup, '--log-stream-name', stream, '--start-time', String(start), '--start-from-head']
      : ['logs', 'filter-log-events', '--log-group-name', logGroup, '--start-time', String(start), ...(filter ? ['--filter-pattern', filter] : [])];
    const want = until === undefined ? null : until instanceof RegExp ? until : new RegExp(String(until).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const t0 = Date.now(); let r; let events = []; let polls = 0;
    for (;;) {
      r = await this._awsRun(args, ctx);
      polls++;
      events = (r.json && r.json.events) || [];
      const text = events.map((e) => e.message).join('\n');
      if (r.exitCode !== 0) break;
      if (want ? want.test(text) : events.length) break;
      if (Date.now() - t0 + interval > timeout) break;
      await sleep(interval);
    }
    const { maskText } = backend.checks;
    const lines = events.slice(0, maxLines).map((e) => `${iso(e.timestamp)}  ${e.logStreamName ? `[${e.logStreamName}] ` : ''}${String(e.message).replace(/\s+$/, '')}`);
    const logText = maskText(lines.join('\n'));
    const all = events.map((e) => e.message).join('\n');
    const errLines = failOn ? events.filter((e) => failOn.test(e.message)) : [];
    const results = [ok('Log query succeeded', r.exitCode === 0, `exit ${r.exitCode}`, 'exit 0'),
      ok(want ? `Log shows ${want}` : 'Log events found', want ? want.test(all) : events.length > 0, `${events.length} events (${polls} checks)`)];
    [].concat(mustContain).forEach((t) => results.push(ok(`Log contains "${t}"`, all.includes(t), all.includes(t) ? 'found' : 'not found', 'found')));
    [].concat(mustNotContain).forEach((t) => results.push(ok(`Log does not contain "${t}"`, !all.includes(t), all.includes(t) ? 'found' : 'not found', 'not found')));
    if (failOn) results.push(ok(`No error lines (${failOn.source})`, errLines.length === 0, errLines.length ? maskText(String(errLines[0].message)).slice(0, 160) : 'none', 'none'));
    if (events.length) this.timeline(`${logGroup}: ${events.length} log events, first ${iso(events[0].timestamp)}`, events[0].timestamp);
    const shown = { ...r, json: undefined, stdoutMasked: lines.slice(-60).join('\n').length ? maskText(lines.slice(-60).join('\n')) + (lines.length > 60 ? `\n… (${lines.length} lines in total — see the .log file)` : '') : '(no log events)' };
    await this._awsEvidence(shown, results, label || `Logs ${logGroup}${stream ? ' / ' + stream : ''}`, [{ suffix: 'cloudwatch.log', content: `# ${logGroup}${stream ? ' / ' + stream : ''} since ${iso(start)}\n# $ ${r.commandLine}\n\n${logText}\n` }]);
    return { events, text: all };
  };

  /**
   * Lambda run after the upload, proved from its CloudWatch log: START, END/REPORT, no error, duration.
   *   await ev.lambdaRun('import-customers', { filter: '"customers_vltest.csv"', mustContain: ['Imported 3 rows'] });
   */
  P.lambdaRun = async function lambdaRun(functionName, { logGroup, filter, mustContain = [], timeout = 300000, ...o } = {}) {
    const group = logGroup || `/aws/lambda/${functionName}`;
    const res = await this.awsLogs({ logGroup: group, filter, until: /REPORT RequestId|Task timed out/, mustContain, timeout, label: `Lambda ${functionName} — log`, ...o });
    const rep = res.events.find((e) => /REPORT RequestId/.test(e.message));
    const start = res.events.find((e) => /START RequestId/.test(e.message));
    if (start) this.timeline(`Lambda ${functionName} START`, start.timestamp);
    if (rep) this.timeline(`Lambda ${functionName} END — ${(/Duration: ([\d.]+ ms)/.exec(rep.message) || [])[1] || ''}`, rep.timestamp);
    return { ...res, duration: rep ? (/Duration: ([\d.]+ ms)/.exec(rep.message) || [])[1] : undefined };
  };

  /**
   * AWS Batch job triggered after the upload (or a known jobId): find it, wait for SUCCEEDED/FAILED, check the status,
   * then save its CloudWatch log.
   *   await ev.batchJob({ jobQueue: 'import-queue', jobName: 'import-customers' });
   */
  P.batchJob = async function batchJob({ jobQueue, jobId, jobName, since, expectStatus = 'SUCCEEDED', timeout = 900000, interval = 15000, logs = true, logGroup = '/aws/batch/job', mustContain = [], ...o } = {}) {
    let id = jobId;
    if (!id) {
      if (!jobQueue) throw new BlockedError('batchJob: give jobId or jobQueue');
      const after = this._since(since);
      const found = await this.awsWaitFor(['batch', 'list-jobs', '--job-queue', jobQueue, '--filters', `name=AFTER_CREATED_AT,values=${after}`],
        (out) => (out && out.jobSummaryList || []).some((j) => !jobName || String(j.jobName).startsWith(jobName)),
        { timeout: Math.min(timeout, 300000), interval, description: `Batch job${jobName ? ` "${jobName}"` : ''} created in ${jobQueue} after ${iso(after)}`, ...o,
          summary: (out) => (out && out.jobSummaryList || []).map((j) => `${j.jobName}:${j.status}`).join(', ') || 'no job yet' });
      const j = (found && found.jobSummaryList || []).filter((x) => !jobName || String(x.jobName).startsWith(jobName)).sort((a, b) => a.createdAt - b.createdAt)[0];
      id = j && j.jobId;
      if (!id) return null;
    }
    const final = await this.awsWaitFor(['batch', 'describe-jobs', '--jobs', id], (out) => {
      const j = out && out.jobs && out.jobs[0];
      if (!j) return false;
      const done = ['SUCCEEDED', 'FAILED'].includes(j.status);
      return { done, ok: j.status === expectStatus, actual: `${j.status}${j.statusReason ? ' — ' + j.statusReason : ''}` };
    }, { timeout, interval, description: `Batch job ${id} ends with ${expectStatus}`, summary: (out) => { const j = out && out.jobs && out.jobs[0]; return j ? j.status : '?'; }, ...o });
    const j = final && final.jobs && final.jobs[0];
    if (j) {
      if (j.createdAt) this.timeline(`Batch job ${j.jobName || id} created`, j.createdAt);
      if (j.startedAt) this.timeline(`Batch job ${j.jobName || id} RUNNING`, j.startedAt);
      if (j.stoppedAt) this.timeline(`Batch job ${j.jobName || id} ${j.status}`, j.stoppedAt);
    }
    const stream = j && ((j.container && j.container.logStreamName) || (j.attempts && j.attempts.length && j.attempts[j.attempts.length - 1].container && j.attempts[j.attempts.length - 1].container.logStreamName));
    let log;
    if (logs && stream) log = await this.awsLogs({ logGroup, stream, since: j.createdAt || 0, mustContain, timeout: 60000, label: `Batch ${j.jobName || id} — log`, ...o });
    return { jobId: id, job: j, log };
  };

  /**
   * DynamoDB check (read-only): get-item with `key`, or query with `keyCondition` + `values` (plain JSON values).
   * Check paths: item.<attr> (get-item), items[0].<attr>, count, exitCode.
   *   await ev.dynamo({ table: 'customers', key: { id: 'C-001' }, expect: [{ path: 'item.name', contains: 'VL Test' }] });
   */
  P.dynamo = async function dynamo({ table, key, keyCondition, values = {}, index, expect = [], label, consistent = true, ...o } = {}) {
    if (!table) throw new BlockedError('dynamo: table is required');
    const marshal = (v) => (v === null ? { NULL: true } : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v }
      : Array.isArray(v) ? { L: v.map(marshal) } : typeof v === 'object' ? { M: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, marshal(x)])) } : { S: String(v) });
    const unmarshal = (a) => {
      if (!a || typeof a !== 'object') return a;
      const [t, v] = Object.entries(a)[0] || [];
      switch (t) {
        case 'S': case 'B': return v; case 'N': return Number(v); case 'BOOL': return v; case 'NULL': return null;
        case 'L': return v.map(unmarshal); case 'M': return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unmarshal(x)]));
        case 'SS': case 'BS': return v; case 'NS': return v.map(Number); default: return a;
      }
    };
    const item = (it) => (it ? Object.fromEntries(Object.entries(it).map(([k, x]) => [k, unmarshal(x)])) : undefined);
    const args = key
      ? ['dynamodb', 'get-item', '--table-name', table, '--key', JSON.stringify(Object.fromEntries(Object.entries(key).map(([k, v]) => [k, marshal(v)]))), ...(consistent ? ['--consistent-read'] : [])]
      : ['dynamodb', 'query', '--table-name', table, '--key-condition-expression', keyCondition, '--expression-attribute-values',
        JSON.stringify(Object.fromEntries(Object.entries(values).map(([k, v]) => [k.startsWith(':') ? k : `:${k}`, marshal(v)]))), ...(index ? ['--index-name', index] : [])];
    if (!key && !keyCondition) throw new BlockedError('dynamo: give key (get-item) or keyCondition + values (query)');
    this._logQuery('DynamoDB', `[${table}]`, `aws ${args.map((v) => (/^[\w@%+=:,./-]+$/.test(v) ? v : `'${String(v).replace(/'/g, "'\\''")}'`)).join(' ')}`);
    const ctx = await this._awsCtx(o);
    const r = await this._awsRun(args, ctx);
    const data = { exitCode: r.exitCode, item: item(r.json && r.json.Item), items: ((r.json && r.json.Items) || []).map(item), count: r.json ? (r.json.Count !== undefined ? r.json.Count : r.json.Item ? 1 : 0) : 0 };
    const checks = [{ path: 'exitCode', equals: 0, description: 'Command succeeded (exit code 0)' }, ...[].concat(expect)];
    const results = backend.checks.evaluate(data, checks);
    const shown = { ...r, json: { table, ...(key ? { key, item: data.item || '(not found)' } : { keyCondition, values, count: data.count, items: data.items }) } };
    await this._awsEvidence(shown, results, label || `DynamoDB ${table} ${key ? JSON.stringify(key) : keyCondition}`);
    return data;
  };
};
