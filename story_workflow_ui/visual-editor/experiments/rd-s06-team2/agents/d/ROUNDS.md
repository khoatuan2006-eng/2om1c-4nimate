# Agent D — Nhật ký vòng cải tiến

Ngân sách: tối đa 2 vòng trên tập phát triển (C3 + E2). Đã dùng **1 vòng**.

## Trước vòng 1 (xây dựng, không tính vòng)

Phát triển bằng chính bộ quan sát của mình (log số đo, mặt nạ hiệu ảnh của tôi, owner `d-dev`), không chạy runner,
không đọc số bộ chấm của bản mình. Các sửa lỗi cài đặt/logic trong giai đoạn này (không tính vòng):
- trục mơ hồ của dải nước: chọn đầu theo hướng tới đích chỉ khi |cos| ≥ 0.7 (trước 0.35 làm đầu phát lật sau khi dời);
- ngưỡng hiệu ảnh 28/25% bỏ sót mũi nhọn mảnh của luồng lửa → 20/15%;
- hướng tới đích "theo phía" (đích không có trong cut) phải lấy từ phía của đích so với các nhân vật khác, không từ
  tâm FX (lỗi làm luồng thứ hai ở C3 b24.4 bị dời 806 px);
- chấp nhận phép dời chỉ khi sai số giảm ≥ 30% hoặc vào dung sai;
- dung sai điểm phát 0.5 → 0.75 lần cao mặt (mũi nhọn 1–2 px khó thấy trên ảnh);
- dải nguồn (mép sau) thay cho một điểm; phép "trượt dọc mép phát" khi luồng phủ mặt người phát; dự phòng khai báo
  khi layer bị che quá nửa (`trustVisible`);
- phương án thay thế khi bị hoàn tác (tiến nửa quãng, bỏ tiến).

## Vòng 1 (sau lần chạy runner đầu tiên)

Kết quả nhìn thấy (runner, chưa sửa): C3 3F/4U → 0F/3U; E2 12F/0U → 5F/1U, mới: F1 b27.1 (nước phủ 38% mặt Kisame),
S1behind b27.1/b27.2. Ảnh: b27.1 nước phủ nửa mặt Kisame và lấn sang sau đầu; b26.1 đuôi cầu lửa chạm mặt Naruto lúc đầu cut.

Thay đổi:
- `emitterCoverMax` 0.5 → 0.3 (kích hoạt phép trượt dọc mép phát cho b27.1);
- `coverAdd` 0.15: một phép sửa không được thêm quá 15% phủ mặt người không phát (b26.1 chuyển sang phương án tiến nửa quãng);
- phép lùi đường bay của cầu lửa khi phủ mặt > 35% (không kích hoạt trên dữ liệu: cầu b25.4 nằm SAU Kisame theo z,
  ảnh cho thấy mặt không bị phủ);
- thử trọng số "phía sau miệng" 2.5 rồi bỏ (=1.0) vì làm vòng dời của b27.1 không hội tụ.

Kết quả vòng 1 (là bản đóng băng): C3 0F/3U; E2 4F/1U. Ảnh b27.1: nước bắt đầu ở miệng Kisame, chảy xuống-trái, mặt lộ rõ.

## Vòng 2

Không dùng. Dừng vì giới hạn thời gian; phần còn lại (b27.2 nước bị hơi nước che, S1 theo định nghĩa trục PCA của bộ chấm)
không sửa được bằng cùng tập phép mà không làm FX khuất thêm.
