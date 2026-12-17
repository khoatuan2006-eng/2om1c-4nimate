# Agent C — lập kế hoạch ngược từ sự kiện đích (RD S06, Team 1)

Solver chốt sự kiện đích nhìn thấy được (điểm P* và frame tc lửa gặp nước) từ lời dẫn + ranh cut, rồi dựng ngược
về nguồn phát (miệng, quỹ đạo, thời điểm phát) và xuôi sang phản ứng (sóng xung kích, flash, khói, hơi nước).
Chi tiết: HYPOTHESIS.md, LOG.md, RESULT.md. Khai báo tay duy nhất: `declarations.json` (51 mục).

Tái lập (chạy từ `story_workflow_ui/`):

```sh
A=visual-editor/experiments/rd-s06-team1/agent-c; R=scratch/rd-s06-team1/results; M=visual-editor/experiments/rd-s06-team1/shared/measure.mjs
for S in C3 E2; do
  node $A/solve.mjs --source $S --in scratch/RD-v3/runs/$S/selected-timeline.json --out $R/agent-c/$S/timeline.json
  node $A/solve.mjs --source $S --in scratch/RD-v3/runs/$S/selected-timeline.json --out $R/agent-c-ablation/$S/timeline.json --ablate
  node $M --dir $R/agent-c/$S --source $S --frames --workDir scratch/rd-s06-team1/cache/agent-c/render
  node $M --dir $R/agent-c-ablation/$S --source $S --frames --workDir scratch/rd-s06-team1/cache/agent-c/render
done
node --test $A/solve.test.mjs
```

Mỗi lần chạy solver ghi thêm `<out>.metrics.json` (wallMs, cpuMs, peakRssMB, ảnh chụp, cache hit, số mục khai báo tay,
cut không giải được + lý do, kế hoạch sự kiện). `--ablate` tắt mốc đích: cầu lửa trôi đều không neo tc, nước dừng
giữa đường, phản ứng (khói/sóng/hơi nước) không bị dời về sau tc.
