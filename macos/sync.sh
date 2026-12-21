#!/bin/bash
# Pull latest from GitHub and install for Claude Code (~/.claude). (macOS)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
echo "Pulling latest changes..."
git pull
echo "Installing to ~/.claude..."
"$ROOT/install.sh"
echo "Done. Agent and skills are up to date."
