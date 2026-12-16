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
