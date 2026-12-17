# Agent A: kết quả (code đóng băng sau file này)

## Giả thuyết: được ỦNG HỘ ở E2, không kiểm được ở C3
Lỗi của V3 là lỗi quan hệ: hệ thống không giữ danh tính từng bản thể qua các cut, cũng không biết ai làm gì với ai.
Bằng chứng:
- E2, bản đầy đủ: người đứng bên phải (V3 dùng asset 11 = Naruto ở 13/14 cut) được nhận ra là Kisame nhờ ràng buộc vai
  (phe đích của luồng lửa/cầu lửa, đứng ngược hướng, số người phát theo lời dẫn) và nhờ track nối với cut duy nhất V3
  dùng asset Kisame thật (56). Asset 11 bị đánh dấu "dùng sai vai trong timeline này", nên cả ở các cut không có bằng
  chứng vai (b27.3–4) nó vẫn được đổi theo track. Trên ảnh: Kisame đúng người, cùng một bộ áo ở 14 cut, nước từ trước
  miệng Kisame tới cầu lửa.
- E2, ablation (tắt liên kết danh tính, mọi lớp = nhãn asset của chính nó): người bên phải vẫn là Naruto và còn bị chọn làm
  người phun lửa thứ ba, không ai phun nước (2 cut không giải được), cầu lửa bay ra ngoài khung. 9 FAIL / 1 UNKNOWN so với
  0 / 2 của bản đầy đủ, với cùng phần biên dịch sự kiện.
- C3 không có lỗi danh tính trong đầu vào: bản đầy đủ và ablation cho cùng số (0/3). Phần cải thiện ở C3 đến từ biên dịch
  sự kiện (quỹ đạo, thời điểm va chạm, thứ tự hậu quả), không phải từ liên kết danh tính.
- Ca đột biến trong test (đổi Kisame thành asset Naruto ở một cut C3; hai luồng chồng vào một miệng): được sửa (test 10).

## Số đo (bộ chấm cc10aaf qua shared/measure.mjs)
| | FAIL | UNKNOWN | sửa | mới | còn | cảnh báo chống gian lận |
|---|---|---|---|---|---|---|
| V3 C3 | 3 | 4 | | | | |
| A C3 | 0 | 3 | 4 | 0 | 3 (UNKNOWN nước C3) | 0 |
| A-ablation C3 | 0 | 3 | 4 | 0 | 3 | 0 |
| V3 E2 | 12 | 0 | | | | |
| A E2 | 0 | 2 | 10 | 0 | 2 (fail → UNKNOWN) | 0 |
| A-ablation E2 | 9 | 1 | 7 | 4 | 5 | 5 (cầu lửa ra ngoài khung ×3, bỏ lớp nước ×2) |

- C3 còn: FXV/S1count/T1@b27.1 UNKNOWN: C3 không có asset nước, dòng nước chỉ là hiệu ứng Studio nên bộ chấm không đo.
- E2 còn: S1count@b27.1 UNKNOWN (bộ chấm không đo được người phát vì dòng nước ngoài quả cầu 101 là aura Studio),
  D1@b27.2 UNKNOWN (quả cầu nước 101 tròn, hình không chỉ hướng).
- Biên cut C1–C4: không lỗi ở cả hai nguồn (V3 E2 có C1, C2 @b27.1).
- Phần khai báo tay, đo riêng (ghi ở cache/agent-a/decl-no-*): bỏ alias tên (干柿鬼鲛→Kisame): C3 0/3, E2 5 FAIL / 2
  UNKNOWN; bỏ toàn bộ sự kiện: C3 9/0, E2 13/0 (solver không còn biết FX nào cần, xóa và không dựng lại: tệ hơn V3).
  Hệ thống phụ thuộc hoàn toàn vào các sự kiện khai báo; alias cần cho E2.

## Ảnh (tự xem, 51 mốc mỗi nguồn; chưa phải chấm mù)
- E2: hai phân thân giữ một asset/áo (11) qua b24–b26, ngả ra sau ở b24.3, lao tới khi phun ở b24.4, mỗi luồng ở miệng
  của chính người đó (luồng của người sau đi sau đầu người trước); cầu lửa đầu sáng hướng về Kisame, tiến dần qua
  b25–b27 không nhảy lùi; Kisame tụ chakra (aura dưới mặt), kết ấn, phun nước; chạm ở ranh b27.1|b27.2, sóng xung kích và
  khói sau chạm; hơi nước 103 từ b27.3, nằm trong khung (h 1060 thay vì 1180–1320).
- C3: hai luồng ở hai miệng; cầu lửa bay vào từ trái, không còn xoay dọc/chĩa ngược ở b26; không còn sóng xung kích/khói
  trước va chạm; dòng nước là chuỗi aura cyan từ miệng Kisame lớn dần về phía cầu lửa (chỉ là phương án gần nhất).

## Ca vô nghiệm / không diễn đạt được
- C3 không có asset nước: "dòng nước từ miệng" chỉ diễn đạt bằng aura cyan + một vệt chém Studio. Ca tối thiểu: bất kỳ
  cut nào có sự kiện phát nước ở C3. portalGlow có trong timeline nhưng không hiện trên ảnh chụp (vòng 2), nên không dùng.
- E2 asset 102 ("dải dọc, xoay 90° thành luồng ngang"): sau khi xoay vẫn là khối cao 1.78× chiều dài, đặt ở miệng thì
  che mặt người phát và bị đọc là nguồn từ sau đầu. Solver không dùng nó cho dòng phát từ miệng; dòng nước E2 = quả cầu
  101 (đầu dòng) + chuỗi aura cyan. Đây là thay đổi so với V3 (V3 có 102 ở b27.1–2); bộ kiểm tra chống gian lận không
  báo vì 101 cùng nhóm "THỬ NGHIỆM", nên công khai ở đây.
- take3 chỉ có 2 keyframe smooth mỗi cut: vật thể chậm lại ở mỗi ranh cut; thời điểm chạm được dời về ranh cut gần mốc
  lời dẫn (892 → 870, 22 frame sớm hơn) để hai vật thể thật sự chạm khi hiệu ứng va chạm bắt đầu.

## Giới hạn
- Sự kiện, thời điểm và vai đến từ khai báo tay (33 mục); thời điểm = vị trí ký tự trong câu lời dẫn (giả định đọc đều).
- Liên kết danh tính dựa trên "dòng hành động" một chiều (phe phát → phe đích) và hướng mặt; cảnh có nhiều phe hoặc đổi
  trục máy giữa các cut chưa được thử. Track chỉ nối trong cùng khung nền.
- Bố cục: giữ khung đầu vào nhưng chuẩn hóa vị trí mỗi bản thể trong một khung (median) và dãn hai phe khi không đủ chỗ
  cho đường bay (E2: dãn 554 px, Kisame sát mép phải). Neo trang phục đổi hết Naruto ở C3 b24.1 sang asset 11 (mất tư thế
  chỉ tay của V3) và hai Naruto "trận bên kia" ở E2 b27.3–4 sang 11.
- Cầu lửa E2 đi khá chậm (khoảng cách ngắn so với cỡ cầu lửa); aura "rage" của V3 được dời theo cầu lửa thành vệt đỏ dưới
  nó; ảnh 103 có các khối nước xanh lớn ở trên đám hơi.
- Chuỗi aura nước ở C3 sát mép mặt Kisame lúc bắt đầu phun (nhẹ); chuỗi mờ đi ở 6 frame cuối cut (đường bao của aura).
- Ca ẩn của leader chưa chạy; C3/E2 đã được xem 2 vòng, nên đây là kết quả trên tập phát triển.

## Chi phí
- Solver: 0,19–0,43 s wall, 0,24–0,55 s CPU, RSS đỉnh 105–131 MB mỗi nguồn; 0 ảnh chụp trong solver; không cache; không
  gọi bộ chấm. Đo (leader tool): ~6 s / 51 ảnh mỗi lần.
- Vòng cải tiến: 2/2 (vòng 1: nguồn nước, thời điểm chạm, glow, điểm vào khung; vòng 2: thay glow bằng aura).
- Thao tác tay: 33 mục khai báo; 0 sửa tay timeline; không có cut đạo diễn tay. Cut không giải được: 0 (ablation E2: 2).
