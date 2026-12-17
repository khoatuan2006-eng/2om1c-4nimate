# Director Agent V3 — chạy Claude Code (Sonnet, gói thuê bao, không API key) làm đạo diễn một cảnh qua Studio MCP.
# Studio phải đang chạy ở $StudioUrl với project $ProjectId. Script không render video, không sửa engine.
# Ví dụ (từ story_workflow_ui): powershell -ExecutionPolicy Bypass -File visual-editor/scripts/run-director-v3.ps1 -ProjectId <id> -Scene S03
param(
  [Parameter(Mandatory = $true)][string]$ProjectId,
  [string]$Series = 'naruto-hac-hoa',
  [string]$Episode = 'ep09',
  [string]$Scene = 'S03',
  [string]$Model = 'sonnet',
  [string]$StudioUrl = 'http://127.0.0.1:3022'
)
$ErrorActionPreference = 'Stop'
$ui = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$mcp = (Join-Path $ui 'visual-editor\studio-mcp.mjs') -replace '\\', '/'
$runDir = Join-Path $ui "visual-editor\evals\runs\director-v3-$Episode-$Scene-$(Get-Date -Format yyyyMMdd-HHmmss)"
New-Item -ItemType Directory -Force -Path $runDir | Out-Null
$config = Join-Path $runDir 'mcp.json'
@{ mcpServers = @{ studio = @{ command = 'node'; args = @($mcp); env = @{ STUDIO_URL = $StudioUrl; STUDIO_PROJECT_ID = $ProjectId; STUDIO_MCP_MODE = 'full' } } } } |
  ConvertTo-Json -Depth 6 | ForEach-Object { [IO.File]::WriteAllText($config, $_, (New-Object Text.UTF8Encoding $false)) }

$prompt = @"
You direct scene $Scene of $Series/$Episode. Use only the mcp__studio__scene_* tools.
Loop: call scene_next_step and do exactly the step it returns (brief, direction, guard, apply, review packet, review submit, fix your director defects, explore_options).
At explore_options: pick the weakest cut from the images you just reviewed, call scene_cut_options with 2-3 options on different axes (depth/framing/action/staging), LOOK at the board, then call scene_cut_choose. Keep the original if it looks better.
Stop when scene_next_step returns human_label. Never call scene_label. Print a short summary: cuts tried, letter chosen, why.
"@

Push-Location $ui
try {
  claude -p $prompt --model $Model --mcp-config $config --strict-mcp-config --allowedTools 'mcp__studio' `
    --output-format stream-json --verbose | Tee-Object -FilePath (Join-Path $runDir 'session.jsonl')
} finally { Pop-Location }
$opts = Join-Path $ui "preproduction\$Series\$Episode\scenes\$Scene.options.json"
Write-Host "Log: $runDir\session.jsonl (last line: usage, duration)"
if (Test-Path $opts) { Write-Host "Options tried: $opts (boards in the episode boards folder)" }
