# Agent F: nhật ký vòng cải tiến

Ngân sách: tối đa 2 vòng trên tập phát triển (C3 + E2). Đã dùng 2/2. Mọi số dưới đây từ
`leader/run.mjs --agent f --source all` (bộ chấm cc10aaf, không sửa).

## Bản đầu (trước vòng 1, chưa xem kết quả nào)

Sổ phân vai + recast (a/b/c) + gắn luồng vào miệng theo trục mặt nạ alpha + quay cầu lửa về đích + dời hiệu ứng hậu quả
sau mốc va chạm theo đồng hồ mệnh đề.

| Nguồn | V3 | Bản đầu | sửa / mới / còn |
|---|---|---|---|
| C3 | 3F / 4U | 1F / 3U | 4 / 1 / 3 |
| E2 | 12F / 0U | 5F / 2U | 7 / 2 / 5 |

Thấy gì (số + ảnh 824, 240, 735):
- E2: recast đúng như dự đoán (A1 ×3, C1, C2 hết). Còn S1 ×2 (đầu nước cách miệng 0.97 / 0.94 lần cao mặt, giới hạn
  0.8), S1count ×2, mới D1 UNKNOWN (nước "đứng yên"), T6 (nước vừa ra đã chạm lửa): do mình chặn độ dài nước làm nó co lại
  và chạm cầu lửa ngay frame đầu.
- C3: mới F1 b26.2: cầu lửa (đã quay đúng về Kisame và đảo chiều chuyển động) đè 54% mặt Kisame.
- Ảnh: dòng nước 102 hiện thành các vệt dọc (xem giới hạn trong NOTES), Kisame đúng người suốt cảnh.

## Vòng 1 (xem số + 3 ảnh của bản đầu rồi sửa)

- Cầu lửa che mặt ở frame đầu hoặc cuối → dời cả đường bay (base + keyframe) dọc hướng bay, thử ±20 px tới ±600 px,
  lấy độ dời nhỏ nhất hết che (trước đó chỉ rút quãng tiến, và lùi một chiều làm đè mặt người phát ở E2 b25.1).
- Điểm neo luồng: hình hai đầu như nhau (trục mơ hồ) neo đầu sau của trục chính thay vì trọng tâm đầu hẹp; độ lùi trước
  miệng ≤ 0.45 lần cao mặt; luồng được che tối đa 1/4 mặt của chính người phát (nó ra từ miệng), mặt người khác ≤ 5%.
- Kế hoạch độ dài cho luồng nhắm vào một vật (nước → cầu lửa): trước va chạm luồng ra ngắn rồi dài tới sát vật; ở cut va
  chạm bắt đầu sát vật và kết thúc trong vật (gặp nhau).

| Nguồn | V3 | Vòng 1 | sửa / mới / còn |
|---|---|---|---|
| C3 | 3F / 4U | 0F / 3U | 4 / 0 / 3 |
| E2 | 12F / 0U | 0F / 0U | 12 / 0 / 0 |

Cờ: b27.1/b27.2 "FX 102 thu nhỏ còn 0.30× / 0.42×" (luồng nước khởi đầu ngắn).

## Vòng 2 (xem 24 ảnh của vòng 1 rồi sửa; vòng cuối)

Thấy trên ảnh vòng 1: nước ở E2 b27.1 chỉ là một mẩu cyan nhỏ ở miệng (gần như không thấy); C3 b26.2/b27.1 đầu cầu lửa
chạm má Kisame; C3 b27.2 (va chạm) không còn cầu lửa nào trên hình.
- Kiểm tra che mặt của cầu lửa dùng vùng đầu (phần mặt nới 1.6×) thay vì đúng khung phần mặt.
- Trước va chạm, cầu lửa mà một luồng trong cùng cut lao tới đón thì giữ chỗ (luồng làm phần tiến lại gần); độ dài khởi
  đầu của luồng 0.4 khoảng trống (trước 0.35).
- Vật thể bền tới sự kiện: cut chứa mốc va chạm mà thiếu cầu lửa trong khi cut trước kết thúc với cầu lửa → mang cầu
  lửa sang ở trạng thái cuối (thêm layer, không xóa gì).

| Nguồn | V3 | Vòng 2 (bản nộp) | sửa / mới / còn |
|---|---|---|---|
| C3 | 3F / 4U | 0F / 3U | 4 / 0 / 3 |
| E2 | 12F / 0U | 1F / 0U | 12 / 1 / 0 |

Kết quả vòng 2 xấu hơn vòng 1 một FAIL theo bộ chấm: E2 b27.1 F1 "mặt kisame bị asset 102 che 36%". Nước dài hơn (185→426
px) nên ở giữa/cuối cut khối nước dày phủ lên mặt chính người phát. Trên ảnh, nước giờ thấy rõ và lớn dần từ miệng tới cầu
lửa, nhưng ở frame 869 phủ một phần mặt Kisame. Hết ngân sách nên không sửa tiếp; cách sửa đề xuất ở NOTES.

## Sửa lỗi cài đặt (không tính vòng)

- `node --test <thư mục>/` trên Node 22 báo MODULE_NOT_FOUND (nó coi thư mục là file). Chạy bằng glob:
  `node --test 'visual-editor/experiments/rd-s06-team2/agents/f/*.test.mjs'`.
- Test "no hardcode" bắt nhầm đường import `s06-evaluation/` (khớp /S06-/i): bỏ qua dòng import khi quét.
- Test hình học: cập nhật điểm neo (đầu trục) theo thay đổi vòng 1.
