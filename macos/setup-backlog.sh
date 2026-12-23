#!/bin/bash
# Embed the read-only Backlog MCP into a project for Claude Code. Env values stay empty. (macOS)
# Writes: <project>/.mcp.json, <project>/.claude/settings.json, <project>/.claude/rules/backlog-readonly.md
#
# Usage:
#   cd ~/Agent-AI-test/macos
#   ./setup-backlog.sh -Target ~/path/to/new-project
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
TARGET=""
while [ $# -gt 0 ]; do
  case "$1" in
    -Target|--target|-t) TARGET="${2:-}"; shift 2 ;;
    *) TARGET="$1"; shift ;;
  esac
done
if [ -z "$TARGET" ]; then
  echo "Usage: ./setup-backlog.sh -Target ~/path/to/new-project" >&2
  exit 1
fi
if [ ! -d "$TARGET" ]; then
  echo "Target folder does not exist: $TARGET" >&2
  exit 1
fi
TARGET="$(cd "$TARGET" && pwd)"

RULE_SRC="$ROOT/config/rules/backlog-readonly.mdc"
MCP_SRC="$ROOT/.mcp.json.example"
[ -f "$MCP_SRC" ] || MCP_SRC="$ROOT/.mcp.json"
for p in "$RULE_SRC" "$MCP_SRC"; do
  [ -f "$p" ] || { echo "Missing source file: $p" >&2; exit 1; }
done
command -v node >/dev/null 2>&1 || { echo "Node.js is required (node -v)." >&2; exit 1; }

mkdir -p "$TARGET/.claude/rules"

# Rule (Cursor .mdc -> Claude Code .md, without frontmatter)
awk 'NR==1 && /^---/ {fm=1; next} fm && /^---/ {fm=0; next} fm {next} !started && /^[[:space:]]*$/ {next} {started=1; print}' "$RULE_SRC" \
  | sed 's#\.cursor/skills/#.claude/skills/#g' > "$TARGET/.claude/rules/backlog-readonly.md"

# .mcp.json: add backlog-readonly with EMPTY env (never copies values); keep existing servers/values.
# .claude/settings.json: every Backlog MCP tool call asks the user first.
node - "$MCP_SRC" "$TARGET/.mcp.json" "$TARGET/.claude/settings.json" <<'JS'
const fs = require('fs');
const [src, mcpPath, settingsPath] = process.argv.slice(2);
const read = (p, d) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : d);
const backlog = JSON.parse(fs.readFileSync(src, 'utf8')).mcpServers['backlog-readonly'];
backlog.env = { BACKLOG_DOMAIN: '', BACKLOG_API_KEY: '', BACKLOG_DEFAULT_PROJECT: '' };
const mcp = read(mcpPath, { mcpServers: {} });
mcp.mcpServers = mcp.mcpServers || {};
const cur = mcp.mcpServers['backlog-readonly'];
if (!cur) mcp.mcpServers['backlog-readonly'] = backlog;
else { cur.env = cur.env || {}; for (const k of Object.keys(backlog.env)) if (!(k in cur.env)) cur.env[k] = ''; }
fs.writeFileSync(mcpPath, JSON.stringify(mcp, null, 2) + '\n');
const settings = read(settingsPath, {});
settings.permissions = settings.permissions || {};
settings.permissions.ask = settings.permissions.ask || [];
if (!settings.permissions.ask.includes('mcp__backlog-readonly')) settings.permissions.ask.push('mcp__backlog-readonly');
fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
JS

# .gitignore
GI="$TARGET/.gitignore"
if ! { [ -f "$GI" ] && grep -q '\.backlog-mcp\.env' "$GI"; }; then
  { [ -s "$GI" ] && echo ""; echo "# Optional local Backlog env file (never commit)"; echo ".backlog-mcp.env"; } >> "$GI"
fi

echo ""
echo "Backlog MCP (empty env) is in: $TARGET/.mcp.json"
echo "BACKLOG_DOMAIN / BACKLOG_API_KEY / BACKLOG_DEFAULT_PROJECT are empty."
echo ""
echo "Your steps:"
echo "  1. Edit $TARGET/.mcp.json and fill BACKLOG_DOMAIN, BACKLOG_API_KEY, BACKLOG_DEFAULT_PROJECT."
echo "  2. Start Claude Code in $TARGET and approve the project MCP server backlog-readonly."
echo "  3. Check with: claude mcp list"
echo ""
echo "Keep BACKLOG_* empty in Git. Do not commit a real API key."
