# Windows PowerShell: chạy toàn bộ Team Cloud 2 (V3, D, E, F, bản tắt thành phần, bảng tổng hợp). Thêm --holdout --blind nếu cần.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..\..')   # story_workflow_ui\
if (-not $env:RD_CAPTURE_CONCURRENCY) { $env:RD_CAPTURE_CONCURRENCY = '1' }
node visual-editor/experiments/rd-s06-team2/leader/team.mjs @args
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
foreach ($a in 'd','e','f') {
  node --test "visual-editor/experiments/rd-s06-team2/agents/$a/*.test.mjs"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
