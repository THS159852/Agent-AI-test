#!/bin/bash
# Check that install.sh and/or setup-backlog.sh actually wrote files (Claude Code layout). (macOS)
#
# Usage:
#   cd ~/Agent-AI-test/macos
#   ./verify-install.sh
#   ./verify-install.sh -Target ~/path/to/new-project
set -uo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
TARGET=""
while [ $# -gt 0 ]; do
  case "$1" in
    -Target|--target|-t) TARGET="${2:-}"; shift 2 ;;
    *) TARGET="$1"; shift ;;
  esac
done
FAIL=0

check() { # path label
  if [ -e "$1" ]; then echo "[OK]  $2"; else echo "[MISS] $2"; echo "      $1"; FAIL=$((FAIL + 1)); fi
}

SKILLS=""
for d in "$ROOT"/skills/*/; do SKILLS="$SKILLS $(basename "$d")"; done

echo "=== 1) install.sh  (user ~/.claude) ==="
check "$HOME/.claude/agents/qa-agent-router.md" "qa-agent-router in ~/.claude/agents"
for n in $SKILLS; do check "$HOME/.claude/skills/$n/SKILL.md" "skill $n in ~/.claude/skills"; done

if [ -z "$TARGET" ]; then
  echo ""
  echo "No -Target. To check a project:"
  echo "  ./verify-install.sh -Target ~/path/to/new-project"
else
  echo ""
  echo "=== 1b) install.sh  (project) ==="
  echo "$TARGET"
  if [ ! -d "$TARGET" ]; then
    echo "[MISS] project folder"; FAIL=$((FAIL + 1))
  else
    check "$TARGET/agents/qa-agent-router.md" "router in project/agents"
    check "$TARGET/docs/QA_GLOBAL_RULES.md" "docs in project/docs"
    check "$TARGET/.claude/rules/qa-skills.md" ".claude/rules/qa-skills.md"
    for n in $SKILLS; do
      check "$TARGET/skills/$n/SKILL.md" "skill $n in project/skills"
      check "$TARGET/.claude/skills/$n/SKILL.md" "skill $n in project/.claude/skills"
    done

    echo ""
    echo "=== 2) setup-backlog.sh  (project) ==="
    check "$TARGET/.mcp.json" ".mcp.json"
    check "$TARGET/.claude/settings.json" ".claude/settings.json"
    check "$TARGET/.claude/rules/backlog-readonly.md" ".claude/rules/backlog-readonly.md"
    if [ -f "$TARGET/.mcp.json" ]; then
      # Prints only whether values are filled — never the values themselves.
      STATE="$(node -e '
        const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
        const s = (j.mcpServers || {})["backlog-readonly"];
        if (!s) { console.log("MISSING"); process.exit(0); }
        const e = s.env || {};
        console.log(e.BACKLOG_DOMAIN && e.BACKLOG_API_KEY && e.BACKLOG_DEFAULT_PROJECT ? "FILLED" : "EMPTY");
      ' "$TARGET/.mcp.json" 2>/dev/null || echo "INVALID")"
      case "$STATE" in
        FILLED) echo "[OK]  .mcp.json has backlog-readonly"; echo "[OK]  BACKLOG_* are filled (MCP can be enabled)" ;;
        EMPTY) echo "[OK]  .mcp.json has backlog-readonly"; echo "[WARN] BACKLOG_* still empty - fill .mcp.json then approve the MCP in Claude Code" ;;
        MISSING) echo "[MISS] .mcp.json has no backlog-readonly block"; FAIL=$((FAIL + 1)) ;;
        *) echo "[MISS] .mcp.json is not valid JSON (or node is missing)"; FAIL=$((FAIL + 1)) ;;
      esac
    fi
  fi
fi

echo ""
if [ "$FAIL" -gt 0 ]; then
  echo "FAILED: $FAIL check(s) missing. Re-run install.sh / setup-backlog.sh."
  exit 1
fi
echo "PASSED: files from the install commands are present."
exit 0
