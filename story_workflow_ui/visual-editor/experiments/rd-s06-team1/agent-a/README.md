# Agent A: identity + event relations

Giả thuyết: xem HYPOTHESIS.md. Kết quả: RESULT.md. Nhật ký: LOG.md.

- `declarations.json`: phần khai báo THỦ CÔNG duy nhất (33 mục: 3 alias tên, 1 hướng mặt gốc, 10 từ tư thế, 7 từ FX,
  12 sự kiện neo vào cụm từ lời dẫn). Không có id cut, tọa độ hay frame.
- `lib/model.mjs`: danh mục asset (danh tính từ tên + alias, thân ảnh = trang phục, miệng/mặt từ part cuối, trục hình FX
  từ alpha mask), thời điểm sự kiện từ vị trí cụm từ trong câu lời dẫn, phe phát/phe đích.
- `lib/identity.mjs`: thành phần cốt lõi: ràng buộc vai theo cấu trúc, track bản thể qua cut, danh tính track, neo
  trang phục. `--ablate` tắt toàn bộ phần này.
- `lib/compile.mjs`: biên dịch sự kiện → timeline take3 (giữ khung hình đầu vào).

Tái lập từ đầu (chạy trong `story_workflow_ui/`):

```
node --test visual-editor/experiments/rd-s06-team1/agent-a/solve.test.mjs
for S in C3 E2; do
  node visual-editor/experiments/rd-s06-team1/agent-a/solve.mjs --source $S --in scratch/RD-v3/runs/$S/selected-timeline.json --out scratch/rd-s06-team1/results/agent-a/$S/timeline.json
  node visual-editor/experiments/rd-s06-team1/agent-a/solve.mjs --source $S --in scratch/RD-v3/runs/$S/selected-timeline.json --out scratch/rd-s06-team1/results/agent-a-ablation/$S/timeline.json --ablate
  for D in agent-a agent-a-ablation; do
    node visual-editor/experiments/rd-s06-team1/shared/measure.mjs --dir scratch/rd-s06-team1/results/$D/$S --source $S --frames --workDir scratch/rd-s06-team1/cache/agent-a/render
  done
done
# đo riêng phần khai báo: --drop-decl aliases | events (ghi ra cache/agent-a/decl-no-*)
```

Mỗi lần chạy ghi `<out>.metrics.json` (wallMs, cpuMs, peakRssMB, ảnh mới = 0, cache hit = 0, số mục khai báo, cut không
giải được, báo cáo danh tính: track, asset bị chứng minh dùng sai vai, các lớp đổi danh tính).
