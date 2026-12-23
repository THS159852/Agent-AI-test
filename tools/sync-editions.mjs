#!/usr/bin/env node
// Keep the macos/ edition in step with windows/ (the edition that is edited).
//
//   node tools/sync-editions.mjs          copy the shared folders windows/ -> macos/, then check both editions match
//   node tools/sync-editions.mjs --check  only check; exit code 1 when something differs
//
// Copied (whole folders, files missing in windows/ are removed from macos/):
//   skills/playwright-runtest-evidences, skills/playwright-mobile-evidences, agents/mcps/mcp-playwright-browser-check
// Checked only (these are edited by hand in both editions; GUIDE files and scripts differ on purpose):
//   every skills/*/SKILL.md, agents/*.md, docs/QA_GLOBAL_RULES.md, .mcp.json.example
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WIN = path.join(repo, "windows");
const MAC = path.join(repo, "macos");
const SYNC = ["skills/playwright-runtest-evidences", "skills/playwright-mobile-evidences", "skills/testcase-generator", "agents/mcps/mcp-playwright-browser-check"];
const SKIP = new Set(["node_modules", ".git", "browser-check-reports", ".auth-sessions", "package-lock.json"]);
const checkOnly = process.argv.includes("--check");

const same = (a, b) => {
  if (!fs.existsSync(a) || !fs.existsSync(b)) return false;
  const x = fs.readFileSync(a), y = fs.readFileSync(b);
  if (x.equals(y)) return true;
  // ignore CRLF vs LF only
  return x.toString("utf8").replace(/\r\n/g, "\n") === y.toString("utf8").replace(/\r\n/g, "\n");
};
function files(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) files(f, base, out); else out.push(path.relative(base, f));
  }
  return out;
}

let copied = 0, removed = 0;
const diffs = [];
for (const rel of SYNC) {
  const src = path.join(WIN, rel), dst = path.join(MAC, rel);
  if (!fs.existsSync(src)) { diffs.push(`missing in windows/: ${rel}`); continue; }
  const want = new Set(files(src));
  for (const f of want) {
    const a = path.join(src, f), b = path.join(dst, f);
    if (same(a, b)) continue;
    if (checkOnly) { diffs.push(`${rel}/${f.split(path.sep).join("/")}`); continue; }
    fs.mkdirSync(path.dirname(b), { recursive: true });
    fs.copyFileSync(a, b); copied++;
  }
  for (const f of files(dst)) {
    if (want.has(f)) continue;
    if (checkOnly) { diffs.push(`${rel}/${f.split(path.sep).join("/")} (only in macos/)`); continue; }
    fs.rmSync(path.join(dst, f)); removed++;
  }
}

const checks = [".mcp.json.example", "docs/QA_GLOBAL_RULES.md"];
for (const d of fs.readdirSync(path.join(WIN, "skills"))) checks.push(`skills/${d}/SKILL.md`);
for (const d of fs.readdirSync(path.join(MAC, "skills"))) if (!fs.existsSync(path.join(WIN, "skills", d))) diffs.push(`skills/${d} (only in macos/)`);
for (const f of fs.readdirSync(path.join(WIN, "agents"))) if (f.endsWith(".md")) checks.push(`agents/${f}`);
for (const rel of checks) if (!same(path.join(WIN, rel), path.join(MAC, rel))) diffs.push(rel);

if (!checkOnly) console.log(`windows/ -> macos/: ${copied} file(s) copied, ${removed} removed`);
if (diffs.length) {
  console.log(`DIFFERENT between windows/ and macos/ (${diffs.length}):`);
  for (const d of diffs) console.log(`  - ${d}`);
  if (!checkOnly) console.log("Files under 'Checked only' are not copied: edit them in both editions.");
  process.exit(1);
}
console.log("OK: windows/ and macos/ editions match.");
