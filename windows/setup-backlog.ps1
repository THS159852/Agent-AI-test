# Embed the read-only Backlog MCP into a project for Claude Code. Env values stay empty.
# Writes: <project>\.mcp.json, <project>\.claude\settings.json, <project>\.claude\rules\backlog-readonly.md
# Nothing is written to .cursor.
#
# Usage:
#   cd F:\Vietlink\agent\Agent-AI-test\windows
#   .\setup-backlog.ps1 -Target "F:\path\to\new-project"

param(
    [Parameter(Mandatory = $true)]
    [string]$Target
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Target = [System.IO.Path]::GetFullPath($Target)

if (-not (Test-Path -LiteralPath $Target)) {
    throw "Target folder does not exist: $Target"
}

$ruleSrc = Join-Path $root "config\rules\backlog-readonly.mdc"
$mcpSnippetSrc = Join-Path $root ".mcp.json.example"
if (-not (Test-Path -LiteralPath $mcpSnippetSrc)) { $mcpSnippetSrc = Join-Path $root ".mcp.json" }
$gitignoreSnippet = @"
# Optional local Backlog env file (never commit)
.backlog-mcp.env
"@

foreach ($p in @($ruleSrc, $mcpSnippetSrc)) {
    if (-not (Test-Path -LiteralPath $p)) {
        throw "Missing source file: $p"
    }
}

function ConvertTo-PrettyJson([object]$obj) {
    return ($obj | ConvertTo-Json -Depth 20)
}

function Merge-BacklogMcp([string]$mcpPath, [string]$snippetPath) {
    $snippet = Get-Content -LiteralPath $snippetPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $backlog = $snippet.mcpServers.'backlog-readonly'
    # Never copy values from the source: the project gets empty BACKLOG_* only.
    $backlog.env = [pscustomobject]@{ BACKLOG_DOMAIN = ""; BACKLOG_API_KEY = ""; BACKLOG_DEFAULT_PROJECT = "" }

    if (Test-Path -LiteralPath $mcpPath) {
        $mcp = Get-Content -LiteralPath $mcpPath -Raw -Encoding UTF8 | ConvertFrom-Json
    } else {
        $mcp = [pscustomobject]@{ mcpServers = [pscustomobject]@{} }
    }

    if (-not $mcp.mcpServers) {
        $mcp | Add-Member -NotePropertyName mcpServers -NotePropertyValue ([pscustomobject]@{}) -Force
    }

    $existing = $mcp.mcpServers.PSObject.Properties['backlog-readonly']
    if (-not $existing) {
        $mcp.mcpServers | Add-Member -NotePropertyName 'backlog-readonly' -NotePropertyValue $backlog
    } else {
        $server = $mcp.mcpServers.'backlog-readonly'
        if (-not $server.env) {
            $server | Add-Member -NotePropertyName env -NotePropertyValue $backlog.env -Force
        } else {
            foreach ($key in @('BACKLOG_DOMAIN', 'BACKLOG_API_KEY', 'BACKLOG_DEFAULT_PROJECT')) {
                $has = $server.env.PSObject.Properties[$key]
                if (-not $has) {
                    $server.env | Add-Member -NotePropertyName $key -NotePropertyValue ""
                }
            }
        }
    }

    $json = ConvertTo-PrettyJson $mcp
    [System.IO.File]::WriteAllText($mcpPath, $json + "`n")
}

# Claude Code: every Backlog MCP tool call asks the user first (permissions.ask).
function Merge-BacklogPermissions([string]$settingsPath) {
    if (Test-Path -LiteralPath $settingsPath) {
        $settings = Get-Content -LiteralPath $settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json
    } else {
        $settings = [pscustomobject]@{}
    }
    if (-not $settings.PSObject.Properties['permissions']) {
        $settings | Add-Member -NotePropertyName permissions -NotePropertyValue ([pscustomobject]@{})
    }
    if (-not $settings.permissions.PSObject.Properties['ask']) {
        $settings.permissions | Add-Member -NotePropertyName ask -NotePropertyValue @()
    }
    $ask = @($settings.permissions.ask)
    if ($ask -notcontains 'mcp__backlog-readonly') {
        $ask += 'mcp__backlog-readonly'
    }
    $settings.permissions.ask = $ask

    $json = ConvertTo-PrettyJson $settings
    [System.IO.File]::WriteAllText($settingsPath, $json + "`n")
}

# Copy a Cursor-style .mdc rule as a Claude Code rule (.md), without the Cursor frontmatter.
function Copy-Rule([string]$src, [string]$dst) {
    $text = Get-Content -LiteralPath $src -Raw -Encoding UTF8
    $text = $text -replace '(?s)^---.*?---\s*', ''
    $text = $text -replace '\.cursor/skills/', '.claude/skills/'
    [System.IO.File]::WriteAllText($dst, $text)
}

function Add-GitignoreLines([string]$gitignorePath, [string]$snippet) {
    $existing = ""
    if (Test-Path -LiteralPath $gitignorePath) {
        $existing = Get-Content -LiteralPath $gitignorePath -Raw -Encoding UTF8
    }
    $need = @('.backlog-mcp.env')
    $missing = @($need | Where-Object { $existing -notmatch [regex]::Escape($_) })
    if ($missing.Count -eq 0) {
        return
    }
    $append = if ($existing -and -not $existing.EndsWith("`n")) { "`r`n`r`n$snippet" } else { "`r`n$snippet" }
    Add-Content -LiteralPath $gitignorePath -Value $append -Encoding UTF8
}

$claudeDir = Join-Path $Target ".claude"
$rulesDir = Join-Path $claudeDir "rules"
New-Item -ItemType Directory -Force -Path $rulesDir | Out-Null

$mcpPath = Join-Path $Target ".mcp.json"
Copy-Rule $ruleSrc (Join-Path $rulesDir "backlog-readonly.md")
Merge-BacklogMcp -mcpPath $mcpPath -snippetPath $mcpSnippetSrc
Merge-BacklogPermissions -settingsPath (Join-Path $claudeDir "settings.json")
Add-GitignoreLines -gitignorePath (Join-Path $Target ".gitignore") -snippet $gitignoreSnippet

Write-Host ""
Write-Host "Backlog MCP (empty env) is in: $mcpPath"
Write-Host "BACKLOG_DOMAIN / BACKLOG_API_KEY / BACKLOG_DEFAULT_PROJECT are empty."
Write-Host ""
Write-Host "Your steps:"
Write-Host "  1. Edit $mcpPath and fill BACKLOG_DOMAIN, BACKLOG_API_KEY, BACKLOG_DEFAULT_PROJECT."
Write-Host "  2. Start Claude Code in $Target and approve the project MCP server backlog-readonly."
Write-Host "  3. Check with: claude mcp list"
Write-Host ""
Write-Host "Keep BACKLOG_* empty in Git. Do not commit a real API key."
