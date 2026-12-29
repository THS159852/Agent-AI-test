// Maintainer script: builds the Claude Code plugin "agent-ai-test-macos" (QA router + QA orchestrator + 2 MCP servers)
// from this macos/ edition. Skills are NOT included: they are already separate plugins on the account.
//
//   node plugin/build-plugin.mjs [outDir]     (default: <Agent-AI-test>/../Agent-AI-test-plugins/agent-ai-test-macos — OUTSIDE the repo: SavePlugin skips git-ignored files, and plugins-build/ was git-ignored, so only plugin.json reached claude.ai)
import fs, { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const edition = path.resolve(here, "..");
const out = path.resolve(process.argv.slice(2).find((a) => !a.startsWith("--")) || path.join(edition, "..", "..", "Agent-AI-test-plugins", "agent-ai-test-macos"));
const mcpSrc = path.join(edition, "agents", "mcps", "mcp-playwright-browser-check");

rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, ".claude-plugin"), { recursive: true });
mkdirSync(path.join(out, "agents"), { recursive: true });

// --bump: next version written back into this script, so each save to claude.ai shows a new number on the Mac.
// User rule: the patch goes up to 10, then the minor moves on (1.2.10 → 1.3.0).
const nextVersion = (v) => { const [a, b, c] = v.split(".").map(Number); return c >= 10 ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`; };
let VERSION = "1.2.10";
if (process.argv.includes("--bump")) {
  VERSION = nextVersion(VERSION);
  const self = fileURLToPath(import.meta.url);
  writeFileSync(self, readFileSync(self, "utf8").replace(/let VERSION = "[^"]+";/, `let VERSION = "${VERSION}";`));
  console.log(`Version → ${VERSION}`);
}
writeFileSync(path.join(out, ".claude-plugin", "plugin.json"), JSON.stringify({
  name: "agent-ai-test-macos",
  version: VERSION,
  description: "QA agent router and QA orchestrator (claude --agent qa-orchestrator) plus MCP servers for macOS: playwright-browser-check (prebuilt, uses installed Chrome, no npm install) and backlog-readonly (read-only Backlog). Skills are installed as separate plugins. Also carries the QA rules and docs that /qa-kit-inherit and /qa-kit-update copy into a project (MacBook: claude.ai only, no git clone).",
}, null, 2) + "\n");

// MCP servers. Reports/auth sessions go to the home folder (the plugin folder is a cache replaced on update).
// Backlog credentials are NOT stored here: export BACKLOG_DOMAIN / BACKLOG_API_KEY / BACKLOG_DEFAULT_PROJECT
// in the shell that starts Claude Code (e.g. ~/.zshrc), or use a .backlog-mcp.env file in the project.
writeFileSync(path.join(out, ".mcp.json"), JSON.stringify({
  mcpServers: {
    "playwright-browser-check": {
      command: "node",
      args: ["${CLAUDE_PLUGIN_ROOT}/mcp/mcp-playwright-browser-check/dist/server.mjs"],
      env: {
        BROWSER_CHECK_REPORTS_DIR: "${HOME}/browser-check-reports",
        BROWSER_CHECK_AUTH_DIR: "${HOME}/.browser-check/auth-sessions",
      },
    },
    "backlog-readonly": { command: "npx", args: ["-y", "backlog-readonly-mcp"] },
  },
}, null, 2) + "\n");

const dst = path.join(out, "mcp", "mcp-playwright-browser-check");
for (const p of ["dist", "vendor", "package.json"]) cpSync(path.join(mcpSrc, p), path.join(dst, p), { recursive: true });

// Router: same as the repo, plus a note on how skills are reached in a plugin install.
const router = readFileSync(path.join(edition, "agents", "qa-agent-router.md"), "utf8");
const note = "\n> **Plugin install (macOS):** each skill is its own plugin. Where this file says `skills/<name>/SKILL.md`, load the skill `<name>` with the Skill tool (e.g. `testcase-generator`). MCP servers `playwright-browser-check` and `backlog-readonly` come with this plugin; browser-check reports are saved in `~/browser-check-reports/`.\n";
const end = router.indexOf("\n---", 4) + 4; // after the frontmatter
writeFileSync(path.join(out, "agents", "qa-agent-router.md"), router.slice(0, end) + "\n" + note + router.slice(end));
// Orchestrator: main-session agent that splits a request into tasks run by skills in sub-agents.
const orch = readFileSync(path.join(edition, "agents", "qa-orchestrator.md"), "utf8");
const orchNote = "\n> **Plugin install (macOS):** start this agent with `claude --agent qa-orchestrator` (same command as Windows; the full name `agent-ai-test-macos:qa-orchestrator` also works). " +
  "Skills come from the plugins on the claude.ai account (`playwright-runtest-evidences` holds playwright-runtest-evidences, " +
  "playwright-mobile-evidences and testcase-generator). If the `qc-agent` sub-agent type does not exist on this machine, use a " +
  "`general-purpose` sub-agent with the skills requirement-analyzer → scope-analyzer → estimate-planner instead.\n";
const oEnd = orch.indexOf("\n---", 4) + 4; // after the frontmatter
writeFileSync(path.join(out, "agents", "qa-orchestrator.md"), orch.slice(0, oEnd) + "\n" + orchNote + orch.slice(oEnd));
// Project files for /qa-kit-inherit and /qa-kit-update on the MacBook (no git clone there: the claude.ai plugins are
// the only source): rules → <project>/.claude/rules, docs → <project>/docs.
cpSync(path.join(edition, "config", "rules"), path.join(out, "config", "rules"), { recursive: true });
cpSync(path.join(edition, "docs"), path.join(out, "docs"), { recursive: true });
console.log("Plugin built →", out);

// Plugin copies of playwright-core keep only what runs the browser: its own SKILL.md files (lib/tools/skills, trace,
// cli-client), install scripts (bin/*.sh, *.ps1), xdg-open, type files and the trace-viewer UI (lib/vite) are left
// out — with them the claude.ai sync delivered the plugin without its content (only plugin.json on the Mac).
function prunePlaywrightCore(root) {
  const walkDirs = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name === 'playwright-core') out.push(f); else walkDirs(f, out); } } return out; };
  let n = 0;
  for (const pc of walkDirs(root)) {
    for (const rel of ['bin', 'types', 'index.d.ts', path.join('lib', 'vite'), path.join('lib', 'tools', 'skills'), path.join('lib', 'tools', 'trace'), path.join('lib', 'tools', 'cli-client', 'skill'), path.join('lib', 'xdg-open')]) {
      const f = path.join(pc, rel); if (fs.existsSync(f)) { fs.rmSync(f, { recursive: true, force: true }); n++; }
    }
  }
  const left = []; const scan = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) scan(f); else if (e.name === 'SKILL.md' && /vendor/.test(f)) left.push(f); } }; scan(root);
  if (left.length) throw new Error('SKILL.md left inside vendor: ' + left.join(', '));
  return n;
}
console.log(`Pruned playwright-core extras: ${prunePlaywrightCore(out)}`);
