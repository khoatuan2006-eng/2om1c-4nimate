# Agent E: nhật ký vòng cải tiến

Ngân sách: 2 vòng trên bộ phát triển (C3 + E2). **Đã dùng: 1 vòng.**

## Sửa lỗi cài đặt/crash (không tính vòng, đều trước lần chạy runner đầu tiên)

- Nhận asset theo `parts[0].src` sai với 78/89/90 (cùng ảnh thân, khác mặt) → so toàn bộ danh sách `parts`. Round trip
  take → Studio → take giờ giống từng byte trên cả hai nguồn.
- Tài liệu của adapter bị Studio từ chối ở mọi thao tác (beats của template trỏ tới layer không còn) → `repairBeats`
  (xem NOTES, lỗi adapter).
- Kế hoạch: luật "phát tiếp diễn" lan qua mọi cut (so sánh cụm lời dẫn sai) → so cụm lời dẫn trùng nhiều nhất
  (`cueOf`). Nhân vật bị nhắc tên thứ hai trong mệnh đề (Itachi) không được tính → tính mọi tên được nhắc.
- Cầu lửa: mọi phương án rút ngắn đều che mặt mục tiêu → thêm phương án lùi điểm đầu dọc đường bay.
- Hướng luồng tiếp diễn không có đích → mang đích của cut phát sang (`emit.target`); hướng dự phòng dùng trục khai
  báo của asset, không dùng trục mặt nạ.

## Vòng 0 → kết quả đầu tiên (runner `--no-frames`, cả chính và ablation)

| | V3 | chính | ablation |
|---|---|---|---|
| C3 | 3F/4U | 0F/3U | 4F/3U |
| E2 | 12F/0U | 4F/1U (sửa 9, mới 2: S1behind b27.1/b27.2; còn: S1count ×2, D1 UNKNOWN b27.2) | 9F/1U |

Ảnh tự chụp (owner `e-dev`, 6 ảnh: 210, 648, 735, 785, 824, 919 của E2): Kisame đúng chỗ, cầu lửa đúng hướng, nước ra từ
miệng Kisame nhưng xoay -90° (ngược với cách xoay +90°/lật của bản gốc), dải nước ở b27.2 đứng yên.

## Vòng 1: thay đổi (sau khi xem số và ảnh vòng 0)

1. `aimState`: khi nhiều cách ngắm tốt như nhau (dải nước đối xứng), chọn cách **đổi ít nhất so với tuple hiện tại**
   (góc xoay, lật), đúng nguyên tắc sửa tối thiểu. Kết quả: nước giữ xoay ~+90° và lật như bản gốc.
2. Hàm giá của luồng thêm phạt che mặt chính người phát trên 0,2.
3. Luồng "phát tiếp diễn" (lời dẫn "không dứt") mà đứng yên trong cut được vươn dài 15 % dọc dòng chảy, đuôi giữ ở
   miệng, để hướng chảy đọc được (không bao giờ thu nhỏ).

Kết quả (runner đầy đủ có 52 ảnh, lần chạy cuối cùng với mã đã đóng băng):

| | V3 | chính | ablation |
|---|---|---|---|
| C3 | 3F/4U | **0F/3U** (sửa 4, mới 0, còn 3) | 4F/3U (sửa 4, mới 4, còn 3) |
| E2 | 12F/0U | **4F/0U** (sửa 10, mới 2, còn 2) | 7F/0U (sửa 10, mới 5, còn 2) |

Vòng 1 sửa thêm D1 UNKNOWN E2 b27.2. `S1behind` b27.1/b27.2 không đổi (xem HYPOTHESIS, nghi bộ chấm đọc trục asset 102
vuông góc với dòng chảy nhìn thấy). Không dùng vòng 2: thay đổi tiếp theo khả dĩ là chiều theo cách đo của bộ chấm cho
asset 102 (xoay 0°, dải dọc = "bức màn nước"), sẽ xấu hơn trên ảnh; tôi dừng ở đây.
