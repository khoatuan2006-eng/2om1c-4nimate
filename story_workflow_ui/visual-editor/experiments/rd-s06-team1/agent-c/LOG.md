HYPOTHESIS.md sha256 5c97dfd46fc0781018bb23897e8b78e585f72b1a73a8e27c5ccc2ccd0106a49f — 2026-12-17T02:51:26Z

## Sửa lỗi cài đặt (không tính vòng) — trước lần đo đầu tiên
- Hướng mặt nhân vật: đo bất đối xứng khối alpha quanh cột mặt cho kết quả "quay trái" với mọi asset (thân áo lệch trái
  so với mặt). Đổi sang so tầm với xa nhất trái/phải từ cột mặt (cánh tay chỉ). Phát hiện bằng in số, không xem ảnh/điểm.
- Sự kiện "projectile" giả ("lao về phía trước" không có người đích) → chỉ nhận khi có tên người sau động từ.
- Aura bám nhân vật/cầu lửa: quyết định bám theo hình học ĐẦU VÀO (trước đó quyết định sau khi đã dời nhân vật nên
  aura chakra của Kisame bị coi là nước). Đơn vị khoảng cách = 0.1125 × chiều cao người đón (trước đó theo cao mặt, đổi
  asset 49↔56 làm cầu lửa nhảy lùi giữa cut). Đặt người đón cùng vị trí sân khấu ở cut chỉ có người đón cùng cỡ.
  Đều phát hiện bằng in tọa độ đầu ra, chưa đo/chưa chụp.

## Vòng 1 (đã xem: điểm bộ chấm 4 bản + 51 ảnh của C3 và E2 bản đầy đủ)
Số: C3 0 FAIL / 3 UNKNOWN (V3 3/4; sửa D1,T3,M1@b26.2, D1@b27.1; còn 3 UNKNOWN "nước chỉ là hiệu ứng cyan").
E2 10/1 (V3 12/0; sửa 8 gồm A1 ×3, D1 ×2, C1, C2, S1@b27.2; mới 7). Ablation: C3 2/3 (T3, M1@b26.2 còn — khói/sóng
xung kích sớm), E2 13/0 (thêm T4, T6@b27.1: nước vừa ra đã chạm lửa sai chỗ).
Ảnh: (1) E2 b24.4: thân luồng lửa của phân thân phía sau che mặt phân thân phía trước (F1 88%), luồng phía trước quá
nhỏ (FXH) — kiểm tra trước đó chỉ dùng đường tâm, bỏ qua bề dày ngọn lửa. (2) E2 b27.1–2: dòng nước và cầu nước bắt
đầu ĐÈ lên mặt Kisame (đuôi neo ở môi trong vùng mặt; dải 102 dày 492 px vì sàn chống-thu-nhỏ 0.6×V3), xoay +90 làm
đỉnh ảnh (đầu dòng) quay về phía Kisame → bộ chấm báo S1behind. (3) Cầu lửa ở cut tiếp xúc vẫn nguyên vẹn đến hết cut
(C3 thấy rõ). (4) C3: nước chỉ là các cột aura hiện dần — đúng thời điểm nhưng không đọc như dòng từ miệng (giới hạn đã
biết). (5) Thời điểm/điểm gặp đúng như dự đoán: 869→870 đầu nước và đầu cầu lửa gặp tại P*, flash/sóng xung kích/hơi
nước chỉ từ 870 ở cả hai nguồn.
Quyết định: (a) kiểm tra va chạm luồng lửa theo hồ sơ bề dày đo từ alpha của asset, tìm cách đặt người phát phía sau
(gần/xa máy, nhỏ nhất trước) + độ cao điểm phóng; tầm phóng tối thiểu 0.2W để luồng trước đủ thấy; giãn two-shot.
(b) Nước: đuôi bắt đầu ngay ngoài viền đầu ở độ cao miệng, các đoạn thon dần (mỏng ở miệng), bỏ sàn 0.6×V3 (che mặt nặng
hơn cảnh báo thu nhỏ — sẽ công bố cảnh báo), xoay theo chiều dòng chảy (đỉnh ảnh hướng về điểm gặp). (c) Cầu lửa ở cut
tiếp xúc co còn 0.6 và mờ còn 0.7 (bị nước dập). (d) C3 aura dày hơn (khoảng cách 0.33 bề rộng).

## Vòng 2 (đã xem: điểm bộ chấm + 51 ảnh C3/E2 bản đầy đủ sau sửa vòng 1)
Số: C3 0/3 (không đổi), E2 10 FAIL / 2 UNKNOWN (V3 12/0; sửa 7, mới 7). Lỗi mới E2 phần lớn là luật đo nước
(S1/S1behind/FXV đo "đầu" đoạn nước mỏng ở miệng; D1 "nước đứng yên" ở cut tiếp xúc khi dòng giữ nguyên) và S1facing
(bộ chấm coi asset 87 lật là quay trái; ảnh cho thấy cánh tay chỉ và mặt hướng về Kisame).
Ảnh: E2 b24.4 hai luồng từ hai miệng, thân luồng phía sau đi qua ngực (không còn che mặt); dòng nước E2 bắt đầu ngay
mép mặt Kisame ở độ cao miệng, thon dần, đầu là cầu nước gặp đầu cầu lửa ở 869; hơi nước + sóng xung kích từ 870.
Còn: (1) C3 ở 869 các cột aura gần như tắt — Studio làm mờ aura trong 6 frame cuối cửa sổ FX (auraEnvelope), nên nước
"biến mất" đúng lúc gặp; (2) luồng lửa phía trước ở đầu b24.4 quá nhỏ (bộ chấm: chỉ 26% frame mẫu thấy đủ 2 luồng).
Quyết định (cuối cùng): (1) lịch xuất hiện aura của C3 tính để tới điểm gặp ở tc−1−6 (ràng buộc engine, ghi vào
RESULT); (2) luồng lửa bắt đầu ở 45% độ dài thay vì 30%. Không sửa gì khác; tốc độ cầu lửa chậm ở E2 (≈55 px/cut, hệ
quả của khung rộng + mốc đích) để nguyên và công bố.

## Đóng băng (2026-12-17) — sha256 file code, không sửa nữa
- 6c39c5a5bd2bf05ce9adae2b68731ae95d9e43b3326ad628af366de2ff02a567  lib.mjs
- e3f9bb2ece2dd3a7752d92b0cf214da4e4a622216af469f8adf84fb7cd89a7ec  solve.mjs
- 928d0f8e1f76e7e56a3d7027c942554aa2ac2ac98372b03f87b7b6ac0058ed6e  solve.test.mjs
- 58c5079956af482058e75390612b3669fe321956acc38164a06ccef469483937  declarations.json
- 5e452e4f1aff51b3f77e5d7cccec59516017ec1b18610cc8d3ef5b36f2763857  README.md
