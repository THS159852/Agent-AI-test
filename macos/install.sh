#!/bin/bash
# Install the QA router + all skills for Claude Code (~/.claude) and, optionally, into a project. (macOS)
#
# Usage:
#   cd ~/Agent-AI-test/macos
#   ./install.sh
#   ./install.sh -Target ~/path/to/new-project
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
TARGET=""
while [ $# -gt 0 ]; do
  case "$1" in
    -Target|--target|-t) TARGET="${2:-}"; shift 2 ;;
    *) TARGET="$1"; shift ;;
  esac
done

# MCP config: .mcp.json is not committed (company AI policy) - create it from .mcp.json.example once.
if [ ! -f "$ROOT/.mcp.json" ] && [ -f "$ROOT/.mcp.json.example" ]; then
  cp "$ROOT/.mcp.json.example" "$ROOT/.mcp.json"
  echo "Created .mcp.json from .mcp.json.example (local only, never committed)"
fi

AGENTS_DST="$HOME/.claude/agents"
SKILLS_DST="$HOME/.claude/skills"

# Copy a Cursor-style .mdc rule as a Claude Code rule (.md), without the Cursor frontmatter.
copy_rule() {
  awk 'NR==1 && /^---/ {fm=1; next} fm && /^---/ {fm=0; started=0; next} fm {next} !started && /^[[:space:]]*$/ {next} {started=1; print}' "$1" \
    | sed 's#\.cursor/skills/#.claude/skills/#g' > "$2"
}

# Copy each skill folder's content into <dst>/<name>/ (overwrites files, never nests).
copy_skills() {
  local dst="$1" d name
  for d in "$ROOT"/skills/*/; do
    name="$(basename "$d")"
    # Destination is a link to this very skill -> already up to date.
    if [ -d "$dst/$name" ] && [ "$(cd "$d" && pwd -P)" = "$(cd "$dst/$name" && pwd -P)" ]; then
      echo "  = $name (link to this repo, skipped)"; continue
    fi
    mkdir -p "$dst/$name"
    cp -R "$d". "$dst/$name/"
  done
}

mkdir -p "$AGENTS_DST" "$SKILLS_DST"
cp "$ROOT/agents/qa-agent-router.md" "$AGENTS_DST/"
copy_skills "$SKILLS_DST"

echo "Installed agent:  $AGENTS_DST/qa-agent-router.md"
echo "Installed skills: $SKILLS_DST"

if [ -z "$TARGET" ]; then
  echo "No -Target. Skills are installed for your user only. To copy into a project:"
  echo "  ./install.sh -Target ~/path/to/new-project"
  exit 0
fi

if [ ! -d "$TARGET" ]; then
  echo "Target folder does not exist: $TARGET" >&2
  exit 1
fi
TARGET="$(cd "$TARGET" && pwd)"
if [ "$TARGET" = "$ROOT" ]; then
  echo "Target is this repo. Skills already live here."
  exit 0
fi

mkdir -p "$TARGET/skills" "$TARGET/docs" "$TARGET/agents" "$TARGET/.claude/skills" "$TARGET/.claude/rules"
copy_skills "$TARGET/skills"
copy_skills "$TARGET/.claude/skills"
cp "$ROOT"/docs/*.* "$TARGET/docs/"
cp "$ROOT/agents/qa-agent-router.md" "$ROOT/agents/qa-agent-router.vi.md" "$TARGET/agents/"
if [ -f "$ROOT/config/rules/qa-skills.mdc" ]; then
  copy_rule "$ROOT/config/rules/qa-skills.mdc" "$TARGET/.claude/rules/qa-skills.md"
fi

echo "Copied skills + docs + router into: $TARGET"
echo "Next (optional): ./setup-backlog.sh -Target \"$TARGET\""
