'use strict';
/**
 * AWS CLI checks. Uses the credentials already active on the machine — the user assumes the role
 * BEFORE the run (AWS profile with role_arn / SSO, or exported temporary credentials).
 * Read-only by default (list/get/describe/head/scan/query/…); anything else needs { allowWrite: true }
 * and the user's explicit approval.
 */
const { spawn } = require('child_process');
const { maskText, maskDeep } = require('./checks');

const READ_OPS = /^(ls|list|get|describe|head|scan|query|batch-get|lookup|filter|search|select|tail|start-query|wait|validate|simulate|test-|estimate|download-db-log-file-portion|help)/i;
const CRED_ERR = /Unable to locate credentials|ExpiredToken|InvalidClientTokenId|SignatureDoesNotMatch|The security token included in the request is (invalid|expired)|Token has expired|SSO session|could not be found.*profile|The config profile .* could not be found|AccessDenied.*AssumeRole|Error when retrieving token/i;

function isReadOnlyAws(args) {
  const [service, op] = args.filter((a) => !String(a).startsWith('-'));
  if (!service || !op) return false;
  if (args.includes('--follow')) return false; // would never end
  if (service === 's3') return op === 'ls' || op === 'presign';
  return READ_OPS.test(op);
}

function run(args, { profile, region, timeoutMs = 60000, env } = {}) {
  const full = [...args];
  if (!full.includes('--output') && !(full[0] === 's3' && full[1] === 'ls')) full.push('--output', 'json');
  if (!full.includes('--no-cli-pager')) full.push('--no-cli-pager');
  if (profile && !full.includes('--profile')) full.push('--profile', profile);
  if (region && !full.includes('--region')) full.push('--region', region);
  const t0 = Date.now();
  return new Promise((resolve) => {
    let stdout = ''; let stderr = ''; let done = false;
    // RUNTEST_AWS_CLI: alternative aws executable (or a .js stub, used for offline tests)
    const cli = process.env.RUNTEST_AWS_CLI || 'aws';
    const [bin, binArgs] = /\.m?js$/i.test(cli) ? [process.execPath, [cli, ...full]] : [cli, full];
    const child = spawn(bin, binArgs, { env: { ...process.env, AWS_PAGER: '', AWS_CLI_AUTO_PROMPT: 'off', ...(env || {}) }, windowsHide: true });
    const timer = setTimeout(() => { if (!done) { stderr += `\n(timeout after ${timeoutMs} ms)`; child.kill(); } }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { done = true; clearTimeout(timer); resolve({ exitCode: 127, stdout, stderr: `${stderr}${e.code === 'ENOENT' ? 'aws CLI not found on PATH' : e.message}`, args: full, durationMs: Date.now() - t0 }); });
    child.on('close', (code) => { done = true; clearTimeout(timer); resolve({ exitCode: code === null ? 124 : code, stdout, stderr, args: full, durationMs: Date.now() - t0 }); });
  });
}

const quote = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${String(a).replace(/'/g, "'\\''")}'`);

/** Who are we? Used to prove which assumed role ran the checks. Throws {blocked} when no valid credentials. */
async function callerIdentity(opts = {}) {
  const r = await run(['sts', 'get-caller-identity'], opts);
  if (r.exitCode !== 0) {
    const msg = maskText(r.stderr.trim()).slice(0, 300);
    throw Object.assign(new Error(`AWS credentials not available or expired — assume the role first. ${msg}`), { blocked: true });
  }
  const j = JSON.parse(r.stdout);
  return { account: j.Account, arn: j.Arn, text: `${j.Arn} (account ${j.Account})` };
}

/** Run an aws command → { commandLine, exitCode, stdout, stderr, json, durationMs } (masked copies for evidence). */
async function runAws(args, { profile, region, timeoutMs, allowWrite = false, env } = {}) {
  if (!Array.isArray(args) || !args.length) throw new Error('aws: pass the arguments as an array, e.g. ["s3api","list-objects-v2","--bucket","b"]');
  if (!allowWrite && !isReadOnlyAws(args)) {
    throw Object.assign(new Error(`aws ${args.slice(0, 2).join(' ')} is not a read-only command. Writing needs { allowWrite: true } and the user's approval.`), { blocked: true });
  }
  const r = await run(args, { profile, region, timeoutMs, env });
  if (r.exitCode !== 0 && CRED_ERR.test(r.stderr)) {
    throw Object.assign(new Error(`AWS credentials not available or expired: ${maskText(r.stderr.trim()).slice(0, 300)}`), { blocked: true });
  }
  if (r.exitCode === 127) throw Object.assign(new Error(r.stderr), { blocked: true });
  let json;
  try { json = r.stdout.trim() ? JSON.parse(r.stdout) : undefined; } catch (_) { json = undefined; }
  return {
    commandLine: `aws ${r.args.map(quote).join(' ')}`,
    exitCode: r.exitCode, durationMs: r.durationMs, profile, region,
    stdout: r.stdout, stderr: r.stderr, json,
    stdoutMasked: maskText(r.stdout), stderrMasked: maskText(r.stderr), jsonMasked: json === undefined ? undefined : maskDeep(json),
  };
}

module.exports = { runAws, callerIdentity, isReadOnlyAws };
