# Vòng dựng, nhìn, sửa (bản thử: nền quán rượu, EP08-S01)

Bốn bước, mỗi bước một file:

1. `set-marks/<nền>.json` + `set-marks.mjs`: dấu sàn, mặt bàn, chân bàn, vật che, vùng không đứng, dải phụ đề và mô hình
   độ sâu, vẽ một lần cho mỗi nền. `reviewed: false` cho tới khi người duyệt ảnh phủ (`step1-set-marks.png`).
2. `stage-solver.mjs`: chấm điểm chỗ đứng theo quan hệ của từng beat (chạm, gần, tách, cạnh bàn, quay mặt, đạo cụ gần
   người dùng) thay cho x cố định của slot. Quan hệ của EP08-S01 ở `ep08-s01.staging.json`.
3. `layer-audit.mjs`: đo lỗi từng lớp sau khi dựng, mỗi lỗi có mã, số đo và ngưỡng (chân trên sàn, chân trên bàn, đứng
   sau bàn của nền, cỡ theo độ sâu, đạo cụ che thân, đạo cụ bị che, bóng thoại đè mặt, mép khung, dải phụ đề, khoảng cách
   khi chạm).
4. `som-prompt.mjs` + `render.mjs`: khung đánh số cho model nhìn; model chỉ chấm việc hình có kể đúng câu truyện.

Chạy (cần thư mục tài nguyên có `sprites.json`, ảnh nền sạch và ảnh cắt):

```
node visual-editor/staging-loop/cli.mjs --assets <thư mục tài nguyên> --out scratch/staging-loop
```

Giới hạn của bản thử: toạ độ là khung toàn cảnh như bản dựng thật, chưa đổi sang toạ độ sân khấu của trình biên dịch,
nên vị trí mới chưa ghi ngược vào plan. Model nhìn chưa được gọi (bước 4 chỉ tạo ảnh và câu hỏi).

## Vòng phản hồi trên ảnh Studio thật (2026-12-16)

Bản này nối vòng trên vào trình biên dịch thật. Không có renderer riêng: ảnh là khung Remotion của Studio, dựng qua
`preview-evidence.mjs`, giống `scene-plan-cli --render`.

- `stage-space.mjs`: đổi toạ độ sân khấu ↔ màn hình bằng camera thật của từng khung, lấy từ `screenTransform` của lớp
  nền. Toạ độ sân khấu là pixel của ảnh nền: mọi lớp người và đạo cụ đều là con của lớp nền. Test hai chiều ở
  `visual-feedback.test.mjs`.
- `set-marks/<nền>.stage.json`: dấu nền viết trong toạ độ sân khấu, nên dùng được với mọi camera. Gồm đa giác sàn, vùng
  không đứng, vật che vẽ sẵn trong nền và mô hình phối cảnh. Dữ liệu riêng của bối cảnh nằm ở đây, không nằm trong
  code. `reviewed:false` cho tới khi người duyệt.
- `prop-sizes.json`: cỡ thật của đạo cụ (tỉ lệ so với người ở cùng độ sâu), chỗ đỡ (sàn hay mặt bàn) và vùng mặt trên
  của đạo cụ có mặt bàn. Khoá theo id tài nguyên.
- `visual-audit.mjs`: đo V01–V10 và C10 trên document đã biên dịch, tại khung đầu, giữa và cuối mỗi cut. Mỗi lớp được
  đặt bằng `screenTransform` (ma trận `CreatedScene` dùng) và cắt theo alpha thật. V10 luôn là UNASSESSED. Chỗ nào
  không đo được (chân ngoài khung, đạo cụ chưa có cỡ) ghi vào `unassessed`, không bao giờ tính là đạt.
- `plan-repair.mjs`: các nhóm sửa (gộp bản sao đạo cụ, đặt chân lên sàn, đặt đồ lên mặt bàn, thứ tự chiều sâu, tiến
  tới khi đạo diễn ghi `step-in`, phía bóng thoại). Mỗi thay đổi là một thao tác trong overlay, kèm lý do và mã lỗi.
  Không sửa JSON của đạo diễn hay các lock. Baseline là plan không có overlay, nên overlay chính là công tắc bật/tắt.
- `visual-bench.mjs`: chạy đo (`--render` để chụp khung) hoặc chạy vòng sửa tối đa 3 vòng
  (`--repair [--strict] [--skip nhóm]`). Vòng nào điểm không giảm, hoặc sinh lỗi không có cách sửa, thì hoàn tác.
- `board.mjs`: bảng ảnh có lớp phủ số đo, và bảng so sánh trước/sau cùng khung.

```
node visual-editor/staging-loop/visual-bench.mjs --plan <plan.json> --marks tanzaku-tavern.stage --out <dir> [--render]
node visual-editor/staging-loop/visual-bench.mjs --plan <plan.json> --marks tanzaku-tavern.stage --out <dir> --repair --baseline <dir đo trước> --render
node visual-editor/staging-loop/board.mjs --compare <trước> <sau> --audit <trước/audit.json> --audit2 <sau/audit.json> --out <tiền tố>
```
