# Check that install.ps1 and/or setup-backlog.ps1 actually wrote files (Claude Code layout, no .cursor).
#
# Usage:
#   cd F:\Vietlink\agent\Agent-AI-test\windows
#   .\verify-install.ps1
#   .\verify-install.ps1 -Target "F:\path\to\new-project"

param(
    [string]$Target
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$skillsSrc = Join-Path $root "skills"
$fail = 0

function Test-Item([string]$path, [string]$label) {
    $ok = Test-Path -LiteralPath $path
    if ($ok) {
        Write-Host "[OK]  $label"
        Write-Host "      $path"
    } else {
        Write-Host "[MISS] $label"
        Write-Host "      $path"
        $script:fail++
    }
    return $ok
}

Write-Host "=== 1) install.ps1  (user ~/.claude) ==="
Test-Item (Join-Path $env:USERPROFILE ".claude\agents\qa-agent-router.md") "qa-agent-router in ~/.claude/agents" | Out-Null
$srcSkills = @(Get-ChildItem $skillsSrc -Directory | Select-Object -ExpandProperty Name)
$userSkills = Join-Path $env:USERPROFILE ".claude\skills"
foreach ($name in $srcSkills) {
    Test-Item (Join-Path $userSkills "$name\SKILL.md") "skill $name in ~/.claude/skills" | Out-Null
}

if ([string]::IsNullOrWhiteSpace($Target)) {
    Write-Host ""
    Write-Host "No -Target. To check a project:"
    Write-Host '  .\verify-install.ps1 -Target "F:\path\to\new-project"'
} else {
    $Target = [System.IO.Path]::GetFullPath($Target)
    Write-Host ""
    Write-Host "=== 1b) install.ps1  (project) ==="
    Write-Host $Target
    if (-not (Test-Path -LiteralPath $Target)) {
        Write-Host "[MISS] project folder"
        Write-Host "      $Target"
        $fail++
    } else {
        Test-Item (Join-Path $Target "agents\qa-agent-router.md") "router in project/agents" | Out-Null
        Test-Item (Join-Path $Target "docs\QA_GLOBAL_RULES.md") "docs in project/docs" | Out-Null
        Test-Item (Join-Path $Target ".claude\rules\qa-skills.md") ".claude/rules/qa-skills.md" | Out-Null
        foreach ($name in $srcSkills) {
            Test-Item (Join-Path $Target "skills\$name\SKILL.md") "skill $name in project/skills" | Out-Null
            Test-Item (Join-Path $Target ".claude\skills\$name\SKILL.md") "skill $name in project/.claude/skills" | Out-Null
        }

        Write-Host ""
        Write-Host "=== 2) setup-backlog.ps1  (project) ==="
        $mcpPath = Join-Path $Target ".mcp.json"
        Test-Item $mcpPath ".mcp.json" | Out-Null
        Test-Item (Join-Path $Target ".claude\settings.json") ".claude/settings.json" | Out-Null
        Test-Item (Join-Path $Target ".claude\rules\backlog-readonly.md") ".claude/rules/backlog-readonly.md" | Out-Null

        if (Test-Path -LiteralPath $mcpPath) {
            $mcp = Get-Content -LiteralPath $mcpPath -Raw -Encoding UTF8 | ConvertFrom-Json
            $backlog = $mcp.mcpServers.PSObject.Properties['backlog-readonly']
            if ($backlog) {
                Write-Host "[OK]  .mcp.json has backlog-readonly"
                $envObj = $mcp.mcpServers.'backlog-readonly'.env
                $domain = [string]$envObj.BACKLOG_DOMAIN
                $key = [string]$envObj.BACKLOG_API_KEY
                $proj = [string]$envObj.BACKLOG_DEFAULT_PROJECT
                if ($domain -and $key -and $proj) {
                    Write-Host "[OK]  BACKLOG_* are filled (MCP can be enabled)"
                } else {
                    Write-Host "[WARN] BACKLOG_* still empty - fill .mcp.json then approve the MCP in Claude Code"
                    $keyFilled = [bool]$key
                    Write-Host "       DOMAIN=$domain  API_KEY_FILLED=$keyFilled  PROJECT=$proj"
                }
            } else {
                Write-Host "[MISS] .mcp.json has no backlog-readonly block"
                $fail++
            }
        }
        if (Test-Path -LiteralPath (Join-Path $Target ".cursor")) {
            Write-Host "[WARN] $Target\.cursor exists (old Cursor install) - not used any more"
        }
    }
}

Write-Host ""
if ($fail -gt 0) {
    Write-Host "FAILED: $fail check(s) missing. Re-run install.ps1 / setup-backlog.ps1."
    exit 1
}
Write-Host "PASSED: files from the install commands are present."
exit 0
