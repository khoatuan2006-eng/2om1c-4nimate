# Agent B — bộ giải ràng buộc đồng thời (RD S06, Team Cloud 1)

Giả thuyết: `HYPOTHESIS.md`. Nhật ký: `LOG.md`. Kết quả: `RESULT.md`.

- `declarations.json` — phần khai báo tay DUY NHẤT (bí danh nhân vật, từ khoá tư thế trong tên asset, lớp FX theo tên,
  tỉ lệ miệng trong khung mặt, các sự kiện kèm trích dẫn lời dẫn). Số mục được in trong metrics (`manualDeclarationItems`).
- `model.mjs` — dữ kiện asset từ tên + mask alpha thật (đầu hẹp luồng, hướng đầu cầu lửa, khung mặt/miệng, cụm trang phục
  theo màu thân áo), mốc sự kiện từ lời dẫn, hình học layer giống ma trận Studio.
- `solve.mjs` — bộ giải: vai/trang phục theo track (gộp phiếu nhiều cut), trục trận toàn cảnh, dời FX khói/va chạm sau mốc
  va chạm, chèn phần lời dẫn bắt buộc, chiếu ràng buộc (luồng gắn miệng, lịch cầu lửa theo đơn vị "chiều cao mặt" của
  Kisame qua mọi cut, hơi nước lớn dần từ điểm va chạm), rồi pattern search chỉ nhận bước làm giảm năng lượng toàn cảnh;
  cut nào tệ hơn đầu vào (theo mô hình của solver) thì giữ gốc. `--ablate`: cùng mọi thứ nhưng giải riêng từng cut.

Tái lập từ đầu (chạy trong `story_workflow_ui/`):

```
node --test visual-editor/experiments/rd-s06-team1/agent-b/solve.test.mjs
for S in C3 E2; do
  node visual-editor/experiments/rd-s06-team1/agent-b/solve.mjs --source $S --in scratch/RD-v3/runs/$S/selected-timeline.json --out scratch/rd-s06-team1/results/agent-b/$S/timeline.json
  node visual-editor/experiments/rd-s06-team1/agent-b/solve.mjs --source $S --in scratch/RD-v3/runs/$S/selected-timeline.json --out scratch/rd-s06-team1/results/agent-b-ablation/$S/timeline.json --ablate
  node visual-editor/experiments/rd-s06-team1/shared/measure.mjs --dir scratch/rd-s06-team1/results/agent-b/$S --source $S --frames --workDir scratch/rd-s06-team1/cache/agent-b/render
  node visual-editor/experiments/rd-s06-team1/shared/measure.mjs --dir scratch/rd-s06-team1/results/agent-b-ablation/$S --source $S --frames --workDir scratch/rd-s06-team1/cache/agent-b/render
done
```
Chi phí ghi cạnh output: `<out>.metrics.json` (wallMs, cpuMs, peakRssMB, newCaptures=0, cacheHits=0, số mục khai báo tay,
cut chưa giải/giữ gốc kèm lý do, ý không diễn đạt được). Đặt `AGB_DEBUG=1` để in các bước tìm kiếm được nhận.
