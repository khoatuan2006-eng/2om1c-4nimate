6a4ac23f02c8c35432cb231f9a49047184257afb8220872c22256ad2a14c31e4  HYPOTHESIS.md  2026-12-17T02:49:14Z

## Cài đặt (không tính vòng)
- Viết declarations.json (33 mục), lib/model.mjs, lib/identity.mjs, lib/compile.mjs, solve.mjs, solve.test.mjs.
- Lần chạy đầu: đọc JSON đầu ra của chính solver (không chấm, không ảnh) và sửa lỗi cài đặt:
  (1) bản thể Naruto của "trận bên kia" (sau hơi nước) bị dùng làm điểm xuất phát cầu lửa và làm dãn phe ở C3 → chỉ lấy
  bản thể trong "khoảng hành động" (cut trước thời điểm hơi nước bùng, hoặc cut mà lời dẫn nêu vai của nhân vật đó);
  (2) nhân vật có chuyển động tư thế (ngả/lao) còn cộng thêm delta end của đầu vào → bỏ delta khi đã có tư thế;
  (3) flash trắng dời tới va chạm bị độ dài 0 → giữ độ dài khi dời; (4) kiểm tra che mặt bằng hộp bao của ảnh xoay quá
  thô → dùng alpha mask; (5) người phát đang mờ (opacity 0.3 từ đầu vào) → người phát luôn ≥ 0.9; (6) tốc độ cầu lửa
  chậm đều → nhanh trong cụm "lao vút" rồi chậm dần (nút thời gian theo câu lời dẫn).
- node --test: 10/10 pass.

## Vòng 1 (đã xem: số chấm measure.mjs + ảnh 51 mốc của C3, E2, bản ablation)
- Số: C3 0 FAIL / 3 UNKNOWN (V3 3/4), E2 6 FAIL / 2 UNKNOWN (V3 12/0); ablation C3 0/3 (C3 không có lỗi danh tính),
  E2 9/1. Ảnh E2: đúng Kisame ở cả 14 cut, áo nhất quán, hai luồng ở hai miệng, cầu lửa tiến về Kisame. Ảnh ablation E2:
  người bên phải vẫn là Naruto và còn bị chọn làm người phun lửa thứ ba; không ai phun nước; cầu lửa ra ngoài khung
  → ủng hộ giả thuyết.
- Lỗi còn thấy: (a) E2 asset 102 (dải dọc xoay 90°) thành khối dọc cạnh/che mặt Kisame, bộ chấm coi là nguồn "sau đầu";
  quả cầu nước 101 chồng lên mặt Kisame lúc bắt đầu; (b) va chạm vẽ muộn: take3 chỉ có 2 keyframe smooth mỗi cut nên lửa
  và nước chạm nhau ở ~938 trong khi hiệu ứng va chạm bắt đầu ở mốc lời dẫn 892 → khói/sóng "trước va chạm" (M1/T3 mới);
  (c) dòng nước dạng chuỗi glow cyan ở C3 gần như không thấy: mỗi glow sống 12 frame, mốc ảnh rơi vào lúc mờ dần;
  (d) C3 cầu lửa vào khung bị cắt nửa ở mép trái.
- Quyết định: (a) không dùng asset dải dọc cho dòng phát từ miệng (ghi chú trong report), cầu nước bắt đầu ngoài mặt
  người phát (kiểm bằng alpha mask); (b) thời điểm chạm vẽ = ranh cut gần nhất với mốc lời dẫn (≤ 25 frame), hai vật thể
  chạm đúng ranh đó rồi tiếp tục đẩy vào nhau tới lúc hơi nước bùng (không đứng yên); lớp hơi nước chỉ từ cut sau mốc
  hơi nước; (c) chuỗi glow tích lũy: mỗi glow xuất hiện khi đầu dòng đi qua và ở lại tới hết cửa sổ; (d) điểm vào khung
  của cầu lửa khi không thấy người phát = cách mép một bề rộng cầu lửa.

## Vòng 2 (đã xem: số chấm + ảnh 51 mốc sau vòng 1)
- Số: C3 0 FAIL / 3 UNKNOWN, E2 0 FAIL / 2 UNKNOWN (không lỗi mới so với V3); ablation E2 9/1.
- Ảnh: E2 đúng người, đúng miệng, nước (cầu 101) từ phía trước miệng Kisame tới cầu lửa, chạm ở ranh cut, sóng xung kích
  sau chạm, hơi nước trong khung. C3: dòng nước KHÔNG thấy (chỉ có một vệt chém mảnh lúc bắt đầu): portalGlow không được
  vẽ ra ảnh chụp dù có trong timeline → thiếu FX lời dẫn cần (critical).
- Quyết định: thay chuỗi portalGlow bằng chuỗi aura cyan (loại FX Studio đã thấy được trên ảnh), tâm trên đường dòng nước,
  tích lũy từ miệng tới đầu dòng. Không đổi gì khác. Đây là vòng cuối.

## Kết thúc: RESULT.md viết xong, code ĐÓNG BĂNG 2026-12-17T03:08:00Z
- Đo riêng khai báo: --drop-decl aliases (C3 0/3, E2 5/2), --drop-decl events (C3 9/0, E2 13/0).
```
88c2bd89498795a41171706487104d482cd57e9c4c67a37a65794cd64c1ffe04  solve.mjs
a58911080f1177dcc7b6a6bba252dbffbbea38f9132afacde84bf26db7f35634  solve.test.mjs
f0e79e5500de83aa912069f5e05df6f78217d91a1ef89b80c0ab9e11ede88213  lib/model.mjs
bc993edcca988087878029d9621aa7777ff4273fb350704891dd5c3d080f47a5  lib/identity.mjs
8ce9f7b5ff8e2cc974af4a12b8ad95d66b579a28e5f7603ea2bc239e9fe4bec6  lib/compile.mjs
285fb2b9a31052b0433394c29ed8d021aff14ce5664f04d56225ee5ea68c0c6c  declarations.json
c006c8b3456c3193cbfb2277a61e30e0042cebb81d86bfc4e1f2a8fc914b45ca  README.md
251e9746d79badf7411091fb0371aaeb7cfe57c0f1f55a86c276877356155568  RESULT.md
```
