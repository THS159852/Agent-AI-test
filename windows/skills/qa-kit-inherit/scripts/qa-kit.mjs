#!/usr/bin/env node
// QA kit: copy every QA agent / skill / rule / doc / MCP entry of Agent-AI-test into a project, and keep it up to date.
//
//   node qa-kit.mjs inherit [project]          first install into a project (default: current folder)
//   node qa-kit.mjs update  [project]          bring the project up to date with the source
//   node qa-kit.mjs update --all               update every project inherited on this machine
//   node qa-kit.mjs status  [project]          what is installed, from where, what changed
// Options: --source <edition folder>  --pull (git pull the source first)  --dry-run  --force (overwrite files you
//          changed in the project)  --prune (remove files the source no longer has — only unchanged ones)
//          --no-mcp (never touch .mcp.json; remembered in .claude/qa-kit.json, --mcp turns it back on)
// Project overrides: .claude/qa-kit.overrides.md (created once, never overwritten by the kit) — Backlog MCP server name,
// context skill to load first, files to read … The router and backlog-qa read it; edit it instead of the kit files.
//
// Source = the Agent-AI-test edition for this OS (windows/ on Windows, macos/ on macOS) when the repo is on this machine.
// claude.ai plugin mode (the MacBook: no git clone, everything comes from the claude.ai account): skills, agents and MCP
// servers already come from the plugins (every project, updated when the plugins are saved again on claude.ai), so
// only the project files the plugins cannot provide — rules (.claude/rules) and docs (docs/) — are copied, from the
// newest installed agent-ai-test-macos plugin. Works on Windows and macOS.
// Nothing is deleted without --prune; files you edited in the project are kept unless --force.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOME_DIR = path.join(os.homedir(), '.qa-kit');
const CONFIG = path.join(HOME_DIR, 'config.json');
const PROJECTS = path.join(HOME_DIR, 'projects.json');
const MANIFEST = path.join('.claude', 'qa-kit.json');
const SKIP = new Set(['node_modules', '.git', 'browser-check-reports', '.auth-sessions', 'package-lock.json', '.DS_Store']);
const OVERRIDES = path.join('.claude', 'qa-kit.overrides.md');
const OVERRIDES_TEMPLATE = `# QA kit — project overrides

This file belongs to the project. qa-kit-update never overwrites it. The QA router, the orchestrator and backlog-qa
read it before they start. Write project-specific settings here instead of editing kit files (edited kit files are kept
on update, but they stop receiving kit fixes).

## Backlog MCP server name
<!-- e.g. backlog-myproject (default: backlog-readonly) -->

## Load first (before any QA skill)
<!-- e.g. the project context skill: project-context -->

## Read only
<!-- e.g. read only SKILL.md of a skill, not GUIDE*.md -->

## Other rules for this project
<!-- free text -->
`;
const NOT_COPIED_SKILLS = new Set(['qa-kit-inherit', 'qa-kit-update']);   // the kit commands stay at user level

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const cmd = args[0];
const positional = args.slice(1).filter((a, i, all) => !a.startsWith('--') && !(i > 0 && ['--source'].includes(all[i - 1])));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n'); };
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const rel = (p) => p.split(path.sep).join('/');

const isPlugin = (d) => fs.existsSync(path.join(d, '.claude-plugin', 'plugin.json'));
let PLUGIN_MODE = false;

/** Newest installed agent-ai-test plugin (claude.ai): has config/rules or docs. */
function findPluginKit() {
  const fromScript = (() => { try { return fs.realpathSync(path.dirname(fileURLToPath(import.meta.url))); } catch (_) { return null; } })();
  const roots = [process.env.QA_KIT_PLUGIN, path.join(os.homedir(), '.claude', 'plugins')];
  for (let d = fromScript, i = 0; d && i < 6; i++, d = path.dirname(d)) roots.push(d);
  const found = [];
  const scan = (d, depth) => {
    if (!d || depth > 7 || !fs.existsSync(d)) return;
    if (isPlugin(d)) {
      const pj = readJson(path.join(d, '.claude-plugin', 'plugin.json'), {});
      if (/^agent-ai-test/.test(pj.name || '') && (fs.existsSync(path.join(d, 'config', 'rules')) || fs.existsSync(path.join(d, 'docs')))) found.push({ dir: d, name: pj.name, version: pj.version || '', mtime: fs.statSync(path.join(d, '.claude-plugin', 'plugin.json')).mtimeMs });
      return;
    }
    let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of list) if (e.isDirectory() && !SKIP.has(e.name)) scan(path.join(d, e.name), depth + 1);
  };
  const seen = new Set();
  for (const r of roots.filter(Boolean)) { const k = path.resolve(r); if (!seen.has(k)) { seen.add(k); scan(k, 0); } }
  const want = process.platform === 'darwin' ? /macos/ : /windows|^agent-ai-test$/;
  found.sort((a, b) => (want.test(b.name) - want.test(a.name)) || b.mtime - a.mtime);
  return found[0] || null;
}

/** An edition folder = has skills/ (and normally agents/). Prefer the edition of this OS next to it. */
function pickEdition(dir) {
  if (!dir) return null;
  dir = path.resolve(dir);
  if (!fs.existsSync(dir) || isPlugin(dir)) return null;   // an installed plugin is not a repo edition
  if (!fs.existsSync(path.join(dir, 'skills'))) {
    for (const e of [process.platform === 'darwin' ? 'macos' : 'windows', 'windows', 'macos']) if (fs.existsSync(path.join(dir, e, 'skills'))) return path.join(dir, e);
    return null;
  }
  const base = path.basename(dir).toLowerCase(); const want = process.platform === 'darwin' ? 'macos' : 'windows';
  if ((base === 'windows' || base === 'macos') && base !== want && fs.existsSync(path.join(dir, '..', want, 'skills'))) return path.resolve(dir, '..', want);
  return dir;
}

function findSource(target) {
  if (opt('--source')) { const e = pickEdition(opt('--source')); if (!e) { console.error(`❌ --source has no skills/ folder: ${opt('--source')}`); process.exit(1); } return e; }
  const fromScript = (() => { try { return path.resolve(fs.realpathSync(path.dirname(fileURLToPath(import.meta.url))), '..', '..', '..'); } catch (_) { return null; } })();
  const man = target ? readJson(path.join(target, MANIFEST), {}) : {};
  if (!flag('--from-plugins')) {
    const candidates = [process.env.QA_KIT_SOURCE, man.mode !== 'plugin' && man.source, readJson(CONFIG, {}).source, fromScript];
    for (const c of candidates) { const e = pickEdition(c); if (e && !(target && path.resolve(e).startsWith(path.resolve(target, '.claude')))) return e; }
  }
  // no Agent-AI-test repo here (MacBook) → the claude.ai plugins
  const kit = findPluginKit();
  if (kit) { PLUGIN_MODE = kit; return kit.dir; }
  return null;
}

function gitVersion(dir) {
  try { return execFileSync('git', ['-C', dir, 'log', '-1', '--format=%h %cs %s'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (_) { return ''; }
}

function walk(dir, out = [], base = dir) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out, base); else if (e.isFile()) out.push(path.relative(base, f));
  }
  return out;
}

/** What the kit puts into a project: [{ dst (relative to the project), data (Buffer) }]. */
function plan(src) {
  const items = [];
  const add = (dst, data) => items.push({ dst: rel(dst), data: Buffer.isBuffer(data) ? data : Buffer.from(data) });
  // plugin mode: skills / agents come from the plugins themselves (always the latest saved on claude.ai)
  for (const s of PLUGIN_MODE || !fs.existsSync(path.join(src, 'skills')) ? [] : fs.readdirSync(path.join(src, 'skills'), { withFileTypes: true })) {
    if (!s.isDirectory() || NOT_COPIED_SKILLS.has(s.name)) continue;
    for (const f of walk(path.join(src, 'skills', s.name))) add(path.join('.claude', 'skills', s.name, f), fs.readFileSync(path.join(src, 'skills', s.name, f)));
  }
  for (const f of !PLUGIN_MODE && fs.existsSync(path.join(src, 'agents')) ? fs.readdirSync(path.join(src, 'agents')) : []) {
    if (/\.md$/i.test(f) && !/\.vi\.md$/i.test(f)) add(path.join('.claude', 'agents', f), fs.readFileSync(path.join(src, 'agents', f)));
  }
  for (const f of fs.existsSync(path.join(src, 'config', 'rules')) ? fs.readdirSync(path.join(src, 'config', 'rules')) : []) {
    if (!/\.mdc$/i.test(f)) continue;
    const text = fs.readFileSync(path.join(src, 'config', 'rules', f), 'utf8').replace(/^---[\s\S]*?---\s*/, '').replace(/\.cursor\/skills\//g, '.claude/skills/');
    add(path.join('.claude', 'rules', f.replace(/\.mdc$/i, '.md')), text);
  }
  for (const f of fs.existsSync(path.join(src, 'docs')) ? fs.readdirSync(path.join(src, 'docs')) : []) {
    if (/\.md$/i.test(f)) add(path.join('docs', f), fs.readFileSync(path.join(src, 'docs', f)));   // skills refer to docs/QA_GLOBAL_RULES.md
  }
  return items;
}

/** .mcp.json of the project: add the kit's MCP servers that are missing; never touch existing entries (keys live there). */
function mergeMcp(src, target, dry) {
  if (PLUGIN_MODE) return [];   // the plugin starts its MCP servers itself
  const ex = readJson(path.join(src, '.mcp.json.example'), null);
  if (!ex || !ex.mcpServers) return [];
  const file = path.join(target, '.mcp.json');
  const cur = readJson(file, { mcpServers: {} }); cur.mcpServers = cur.mcpServers || {};
  const added = [];
  for (const [name, def] of Object.entries(ex.mcpServers)) {
    if (cur.mcpServers[name]) continue;
    const d = JSON.parse(JSON.stringify(def));
    // local server scripts run from the source folder (absolute path), so they update with it
    d.args = (d.args || []).map((a) => (/^agents\//.test(a) && fs.existsSync(path.join(src, a)) ? path.join(src, a) : a));
    if ((d.args || []).some((a) => /^agents\//.test(a))) continue;   // server code not in this source
    cur.mcpServers[name] = d; added.push(name);
  }
  if (added.length && !dry) {
    writeJson(file, cur);
    // .mcp.json holds API keys once filled: keep it out of git (company AI policy)
    const gi = path.join(target, '.gitignore');
    if (fs.existsSync(path.join(target, '.git'))) {
      const t = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
      if (!/^\/?\.mcp\.json\s*$/m.test(t)) fs.writeFileSync(gi, `${t}${t && !t.endsWith('\n') ? '\n' : ''}.mcp.json\n`);
    }
  }
  return added;
}

function apply(src, target, { mode, dry, force, prune }) {
  const man = readJson(path.join(target, MANIFEST), { files: {} });
  // --no-mcp: never touch .mcp.json (the choice is remembered; --mcp turns it back on)
  const noMcp = flag('--mcp') ? false : (flag('--no-mcp') || !!man.noMcp);
  const old = man.files || {};
  const items = plan(src);
  const res = { added: [], updated: [], same: [], keptLocal: [], removedUpstream: [], pruned: [] };
  const files = {};
  for (const it of items) {
    const p = path.join(target, it.dst); const h = sha(it.data);
    if (!fs.existsSync(p)) { res.added.push(it.dst); if (!dry) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, it.data); } files[it.dst] = h; continue; }
    const cur = sha(fs.readFileSync(p));
    if (cur === h) { res.same.push(it.dst); files[it.dst] = h; continue; }
    const changedHere = old[it.dst] ? cur !== old[it.dst] : mode === 'inherit';   // edited in the project after the kit wrote it
    if (changedHere && !force) { res.keptLocal.push(it.dst); files[it.dst] = old[it.dst] || cur; continue; }
    res.updated.push(it.dst); if (!dry) fs.writeFileSync(p, it.data); files[it.dst] = h;
  }
  for (const [f, h] of Object.entries(old)) {
    if (files[f]) continue;
    const p = path.join(target, f);
    if (!fs.existsSync(p)) continue;
    const unchanged = sha(fs.readFileSync(p)) === h;
    if (prune && unchanged) { res.pruned.push(f); if (!dry) fs.unlinkSync(p); } else { res.removedUpstream.push(f + (unchanged ? '' : ' (changed here)')); files[f] = h; }
  }
  res.noMcp = noMcp;
  res.mcp = noMcp ? [] : mergeMcp(src, target, dry);
  res.mcpSkipped = noMcp ? mergeMcp(src, target, true) : [];
  res.overridesCreated = false;
  if (!fs.existsSync(path.join(target, OVERRIDES))) { res.overridesCreated = true; if (!dry) { fs.mkdirSync(path.join(target, '.claude'), { recursive: true }); fs.writeFileSync(path.join(target, OVERRIDES), OVERRIDES_TEMPLATE); } }
  if (!dry) {
    writeJson(path.join(target, MANIFEST), { noMcp, mode: PLUGIN_MODE ? 'plugin' : 'repo', source: src, edition: PLUGIN_MODE ? `${PLUGIN_MODE.name} (claude.ai plugin)` : path.basename(src), sourceVersion: PLUGIN_MODE ? `${PLUGIN_MODE.version} · ${new Date(PLUGIN_MODE.mtime).toISOString().slice(0, 16)}` : gitVersion(src), installedAt: man.installedAt || new Date().toISOString(), updatedAt: new Date().toISOString(), files });
    if (!PLUGIN_MODE) writeJson(CONFIG, { ...readJson(CONFIG, {}), source: src });
    const pj = readJson(PROJECTS, { projects: [] });
    pj.projects = [...new Set([path.resolve(target), ...(pj.projects || [])])].filter((x) => fs.existsSync(x));
    writeJson(PROJECTS, pj);
  }
  return res;
}

function report(target, src, r, dry) {
  const skills = new Set([...r.added, ...r.updated, ...r.same, ...r.keptLocal].filter((f) => f.startsWith('.claude/skills/')).map((f) => f.split('/')[2]));
  const agents = [...r.added, ...r.updated, ...r.same, ...r.keptLocal].filter((f) => f.startsWith('.claude/agents/')).map((f) => path.basename(f, '.md'));
  console.log(`${dry ? '[dry run] ' : ''}📦 ${target}`);
  if (PLUGIN_MODE) {
    console.log(`   source: claude.ai plugin ${PLUGIN_MODE.name} ${PLUGIN_MODE.version} (saved ${new Date(PLUGIN_MODE.mtime).toISOString().slice(0, 16).replace('T', ' ')})`);
    console.log('   skills, agents and MCP servers: from the claude.ai plugins (every project, no copy) — newer ones arrive when the plugins are saved again on claude.ai and Claude Code is restarted');
    console.log(`   rules + docs in the project: ${[...r.added, ...r.updated, ...r.same, ...r.keptLocal].length} files`);
  } else {
    console.log(`   source: ${src}${gitVersion(src) ? ` (${gitVersion(src)})` : ''}`);
    console.log(`   skills ${skills.size} · agents ${agents.length} (${agents.join(', ')})`);
  }
  console.log(`   files: +${r.added.length} new · ${r.updated.length} updated · ${r.same.length} unchanged${r.keptLocal.length ? ` · ${r.keptLocal.length} kept (you changed them here)` : ''}`);
  if (r.mcp.length) console.log(`   .mcp.json: added ${r.mcp.join(', ')} (fill keys later; .mcp.json is git-ignored)`);
  if (r.noMcp) console.log(`   .mcp.json: not touched (--no-mcp remembered for this project; --mcp turns it back on)${r.mcpSkipped.length ? ` — skipped new server(s): ${r.mcpSkipped.join(', ')}` : ''}`);
  if (!r.added.length && !r.updated.length && !r.pruned.length && (r.mcpSkipped || []).length) console.log('   nothing to update except MCP; skipped');
  if (r.overridesCreated) console.log(`   📝 ${OVERRIDES.replace(/\\/g, '/')} created — project settings (Backlog server name, context skill …); the kit never overwrites it`);
  for (const f of r.keptLocal.slice(0, 15)) console.log(`   ✋ kept your version: ${f}   (--force to overwrite)`);
  if (r.removedUpstream.length) { console.log(`   🗑  no longer in the source (not deleted; --prune removes unchanged ones):`); for (const f of r.removedUpstream.slice(0, 30)) console.log(`      ${f}`); }
  for (const f of r.pruned) console.log(`   🗑  removed: ${f}`);
  console.log('   Open a NEW Claude Code session in this folder to load them (/qa-orchestrator, claude --agent qa-orchestrator).');
}

function main() {
  if (!['inherit', 'update', 'status'].includes(cmd)) {
    console.log('Usage: qa-kit.mjs inherit|update|status [project] [--all] [--source <dir>] [--from-plugins] [--pull] [--dry-run] [--force] [--prune] [--no-mcp | --mcp]');
    process.exit(cmd ? 1 : 0);
  }
  const dry = flag('--dry-run');
  const targets = cmd === 'update' && flag('--all') ? readJson(PROJECTS, { projects: [] }).projects.filter((p) => fs.existsSync(path.join(p, MANIFEST))) : [path.resolve(positional[0] || process.cwd())];
  if (!targets.length) { console.log('No inherited project on this machine yet (run inherit first).'); return; }
  for (const target of targets) {
    if (!fs.existsSync(target)) { console.error(`❌ Folder not found: ${target}`); process.exitCode = 1; continue; }
    const src = findSource(target);
    if (!src) { console.error('❌ Source not found: no Agent-AI-test repo and no agent-ai-test claude.ai plugin on this machine. Turn the plugins on (/plugin, claude.ai account), restart Claude Code, or pass --source <Agent-AI-test folder>.'); process.exitCode = 1; return; }
    const isKitRepo = (d) => fs.existsSync(path.join(d, 'windows', 'skills')) && fs.existsSync(path.join(d, 'macos', 'skills'));
    if (isKitRepo(target) || isKitRepo(path.resolve(target, '..')) || (!PLUGIN_MODE && path.resolve(target).startsWith(path.resolve(src, '..')))) { console.error(`❌ ${target} is inside the source repo itself — pick another project folder.`); process.exitCode = 1; continue; }
    if (cmd === 'status') {
      const man = readJson(path.join(target, MANIFEST), null);
      if (!man) { console.log(`${target}: not inherited yet (run /qa-kit-inherit there).`); continue; }
      console.log(`📦 ${target}\n   source: ${man.edition || man.source} (${man.sourceVersion || '-'})\n   updated: ${man.updatedAt}\n   files: ${Object.keys(man.files || {}).length}\n   source now: ${PLUGIN_MODE ? `${PLUGIN_MODE.name} ${PLUGIN_MODE.version} · ${new Date(PLUGIN_MODE.mtime).toISOString().slice(0, 16)}` : gitVersion(src) || '-'}`);
      continue;
    }
    if (cmd === 'update' && !fs.existsSync(path.join(target, MANIFEST))) { console.log(`${target}: not inherited yet → running inherit.`); }
    if (flag('--pull') && fs.existsSync(path.join(src, '..', '.git'))) {
      try { console.log(execFileSync('git', ['-C', path.join(src, '..'), 'pull', '--ff-only'], { encoding: 'utf8' }).trim()); } catch (e) { console.error(`⚠️  git pull failed: ${String(e.message).split('\n')[0]}`); }
    }
    const r = apply(src, target, { mode: fs.existsSync(path.join(target, MANIFEST)) ? 'update' : 'inherit', dry, force: flag('--force'), prune: flag('--prune') });
    report(target, src, r, dry);
  }
}
main();
