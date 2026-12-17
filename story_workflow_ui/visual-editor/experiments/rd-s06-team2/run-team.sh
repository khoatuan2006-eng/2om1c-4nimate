#!/usr/bin/env bash
# Linux/macOS: chạy toàn bộ Team Cloud 2 (V3, D, E, F, bản tắt thành phần, bảng tổng hợp). Thêm --holdout --blind nếu cần.
set -euo pipefail
cd "$(dirname "$0")/../../.."   # story_workflow_ui/
export RD_CAPTURE_CONCURRENCY="${RD_CAPTURE_CONCURRENCY:-1}"
node visual-editor/experiments/rd-s06-team2/leader/team.mjs "$@"
for a in d e f; do node --test "visual-editor/experiments/rd-s06-team2/agents/$a/*.test.mjs"; done
