# Install the QA router + all skills for Claude Code (~/.claude) and, optionally, into a project.
# Nothing is written to .cursor.
#
# Usage:
#   cd F:\Vietlink\agent\Agent-AI-test\windows
#   .\install.ps1
#   .\install.ps1 -Target "F:\path\to\new-project"

param(
    [string]$Target
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$agentsSrc = Join-Path $root "agents"
$skillsSrc = Join-Path $root "skills"
$docsSrc = Join-Path $root "docs"
$ruleQaSrc = Join-Path $root "config\rules\qa-skills.mdc"
# MCP config: .mcp.json is not committed (company AI policy) - create it from .mcp.json.example once.
$mcpLocal = Join-Path $root ".mcp.json"
$mcpExample = Join-Path $root ".mcp.json.example"
if (-not (Test-Path -LiteralPath $mcpLocal) -and (Test-Path -LiteralPath $mcpExample)) {
    Copy-Item -LiteralPath $mcpExample -Destination $mcpLocal
    Write-Host "Created .mcp.json from .mcp.json.example (local only, never committed)"
}
$agentsDst = Join-Path $env:USERPROFILE ".claude\agents"
$skillsDst = Join-Path $env:USERPROFILE ".claude\skills"

# Copy a Cursor-style .mdc rule as a Claude Code rule (.md), without the Cursor frontmatter.
function Copy-Rule([string]$src, [string]$dst) {
    $text = Get-Content -LiteralPath $src -Raw -Encoding UTF8
    $text = $text -replace '(?s)^---.*?---\s*', ''
    $text = $text -replace '\.cursor/skills/', '.claude/skills/'
    [System.IO.File]::WriteAllText($dst, $text)
}

# Copy each skill folder's content into <dst>\<name>\ (overwrites files; never nests on re-run).
function Copy-Skills([string]$dst) {
    Get-ChildItem $skillsSrc -Directory | ForEach-Object {
        $dest = Join-Path $dst $_.Name
        # Destination is a link (junction/symlink) to this very skill -> it is already up to date.
        $it = Get-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue
        if ($it -and $it.LinkType) {
            $t = "$(@($it.Target)[0])".TrimEnd('\')
            if ($t -ieq $_.FullName.TrimEnd('\')) { Write-Host "  = $($_.Name) (link to this repo, skipped)"; return }
        }
        New-Item -ItemType Directory -Force -Path $dest | Out-Null
        Copy-Item -Path (Join-Path $_.FullName '*') -Destination $dest -Recurse -Force
    }
}

New-Item -ItemType Directory -Force -Path $agentsDst | Out-Null
New-Item -ItemType Directory -Force -Path $skillsDst | Out-Null

Copy-Item -Path (Join-Path $agentsSrc "qa-agent-router.md") -Destination $agentsDst -Force

Copy-Skills $skillsDst

Write-Host "Installed agent:  $agentsDst\qa-agent-router.md"
Write-Host "Installed skills: $skillsDst"

if ([string]::IsNullOrWhiteSpace($Target)) {
    Write-Host "No -Target. Skills are installed for your user only. To copy into a project:"
    Write-Host "  .\install.ps1 -Target `"F:\path\to\new-project`""
    return
}

$Target = [System.IO.Path]::GetFullPath($Target)
$rootFull = [System.IO.Path]::GetFullPath($root)

if (-not (Test-Path -LiteralPath $Target)) {
    throw "Target folder does not exist: $Target"
}

if ($Target.TrimEnd('\') -ieq $rootFull.TrimEnd('\')) {
    Write-Host "Target is this repo. Skills already live here."
    return
}

$targetSkills = Join-Path $Target "skills"
$targetDocs = Join-Path $Target "docs"
$targetAgents = Join-Path $Target "agents"
$claudeSkillDir = Join-Path $Target ".claude\skills"
$rulesDir = Join-Path $Target ".claude\rules"

New-Item -ItemType Directory -Force -Path $targetSkills | Out-Null
New-Item -ItemType Directory -Force -Path $targetDocs | Out-Null
New-Item -ItemType Directory -Force -Path $targetAgents | Out-Null
New-Item -ItemType Directory -Force -Path $claudeSkillDir | Out-Null
New-Item -ItemType Directory -Force -Path $rulesDir | Out-Null

Copy-Skills $targetSkills
Copy-Skills $claudeSkillDir
Get-ChildItem $docsSrc -File | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination (Join-Path $targetDocs $_.Name) -Force
}
Copy-Item -Path (Join-Path $agentsSrc "qa-agent-router.md") -Destination $targetAgents -Force
Copy-Item -Path (Join-Path $agentsSrc "qa-agent-router.vi.md") -Destination $targetAgents -Force
if (Test-Path -LiteralPath $ruleQaSrc) {
    Copy-Rule $ruleQaSrc (Join-Path $rulesDir "qa-skills.md")
}

Write-Host "Copied skills + docs + router into: $Target"
Write-Host "Next (optional): .\setup-backlog.ps1 -Target `"$Target`""
