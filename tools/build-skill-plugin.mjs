#!/usr/bin/env node
// Build the claude.ai plugin folder of one QA skill, to upload to the account (one plugin per skill).
//
//   node tools/build-skill-plugin.mjs <skill-name> [--version 1.2.0]
//   e.g. node tools/build-skill-plugin.mjs backlog-qa --version 1.1.0
//
// Output: ../Agent-AI-test-plugins/<skill-name>/  (OUTSIDE the repo: SavePlugin skips git-ignored files)
//   .claude-plugin/plugin.json   name + version + description (from the skill's SKILL.md)
//   skills/<skill-name>/         copy of macos/skills/<skill-name>  (the plugin's main user is the Mac)
//
// playwright-runtest-evidences has its own builder (bundled libraries):
//   node windows/skills/playwright-runtest-evidences/scripts/build-plugin.js
// The router + MCP plugin: node macos/plugin/build-plugin.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const name = process.argv[2];
const vi = process.argv.indexOf("--version");
const version = vi > 0 ? process.argv[vi + 1] : "1.0.0";
if (!name || name.startsWith("-")) { console.error("Usage: node tools/build-skill-plugin.mjs <skill-name> [--version x.y.z]"); process.exit(2); }
if (name === "playwright-runtest-evidences") {
  console.error("Use: node windows/skills/playwright-runtest-evidences/scripts/build-plugin.js"); process.exit(2);
}
const src = path.join(repo, "macos", "skills", name);
if (!fs.existsSync(path.join(src, "SKILL.md"))) { console.error(`No skill at ${src}`); process.exit(1); }

const front = fs.readFileSync(path.join(src, "SKILL.md"), "utf8").replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---/);
const desc = front && (front[1].match(/^description:\s*(.+)$/m) || [])[1];
if (!desc) { console.error("SKILL.md has no description in its frontmatter"); process.exit(1); }
if (/<[A-Za-z]/.test(desc)) { console.error("The description contains <...>: claude.ai rejects it as XML tags"); process.exit(1); }

const out = path.join(repo, "..", "Agent-AI-test-plugins", name);
fs.rmSync(path.join(out, "skills"), { recursive: true, force: true });
fs.mkdirSync(path.join(out, ".claude-plugin"), { recursive: true });
fs.cpSync(src, path.join(out, "skills", name), { recursive: true });
fs.writeFileSync(path.join(out, ".claude-plugin", "plugin.json"),
  JSON.stringify({ name, version, description: desc.trim().replace(/^["']|["']$/g, "") }, null, 2) + "\n");
console.log(`Plugin built -> ${out} (version ${version})`);
