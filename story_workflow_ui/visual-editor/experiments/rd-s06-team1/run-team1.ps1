# RD S06 Team Cloud 1: reproduce everything from story_workflow_ui\ (Windows PowerShell 7+).
# Same prerequisites as run-team1.sh (node 22, npm ci in story_workflow_ui and ..\motion_intro, baseline zip unpacked
# into story_workflow_ui\scratch\, Remotion chrome-headless-shell; on Windows `npx remotion browser ensure` fetches it).
# Usage: pwsh visual-editor\experiments\rd-s06-team1\run-team1.ps1 [-Step baseline|tests|solve|measure|hidden|blind|unblind|collect|all]
param([string]$Step = 'all')
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..\..')
$X = 'visual-editor/experiments/rd-s06-team1'
$R = 'scratch/rd-s06-team1/results'
function Run($name) { return ($Step -eq 'all') -or ($Step -eq $name) }
function N { node @args; if ($LASTEXITCODE -ne 0) { throw "node $args failed ($LASTEXITCODE)" } }
if (Run 'baseline') { N "$X/leader/verify-baseline.mjs"; N "$X/leader/capture-v3.mjs" }
if (Run 'tests') { N --test "$X/agent-a/solve.test.mjs" "$X/agent-b/solve.test.mjs" "$X/agent-c/solve.test.mjs" }
if (Run 'solve') {
  foreach ($a in 'a','b','c') { foreach ($S in 'C3','E2') {
    N "$X/agent-$a/solve.mjs" --source $S --in "scratch/RD-v3/runs/$S/selected-timeline.json" --out "$R/agent-$a/$S/timeline.json"
    N "$X/agent-$a/solve.mjs" --source $S --in "scratch/RD-v3/runs/$S/selected-timeline.json" --out "$R/agent-$a-ablation/$S/timeline.json" --ablate
  } }
}
if (Run 'measure') {
  foreach ($S in 'C3','E2') {
    New-Item -ItemType Directory -Force "$R/V3/$S" | Out-Null
    Copy-Item "scratch/RD-v3/runs/$S/selected-timeline.json" "$R/V3/$S/timeline.json" -Force
    N "$X/shared/measure.mjs" --dir "$R/V3/$S" --source $S --frames --workDir "scratch/rd-s06-team1/cache/leader-measure/V3/render"
    foreach ($d in 'agent-a','agent-b','agent-c','agent-a-ablation','agent-b-ablation','agent-c-ablation') {
      N "$X/shared/measure.mjs" --dir "$R/$d/$S" --source $S --frames --workDir "scratch/rd-s06-team1/cache/leader-measure/$d/render"
    }
  }
}
if (Run 'hidden') { N "$X/leader/run-hidden.mjs" --cases "$X/leader/hidden/cases" }
$Map = if ($env:BLIND_MAPPING) { $env:BLIND_MAPPING } else { Join-Path $HOME 'rd1-blind/mapping.json' }
if (Run 'blind') { N "$X/leader/blind-build.mjs" --seed 20261217 --mapping $Map }
if ($Step -eq 'unblind') { N "$X/leader/blind-unblind.mjs" --mapping $Map }
if ((Run 'collect') -or ($Step -eq 'unblind')) { N "$X/leader/collect.mjs" }
