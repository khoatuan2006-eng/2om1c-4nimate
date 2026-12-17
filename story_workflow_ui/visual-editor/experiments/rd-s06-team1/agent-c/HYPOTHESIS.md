# Agent C — Giả thuyết (viết trước khi code)

## Giả thuyết nguyên nhân
Bộ sinh V3 dựng từng cut **xuôi** từ tư thế và hiệu ứng có sẵn: đặt nhân vật, rồi gắn FX "trông hợp" vào cut đó
(cầu lửa đặt cạnh Kisame, aura cyan làm nước, khói theo ý từng cut). Không có một **sự kiện đích chung** (điểm P* và
thời điểm tc lửa gặp nước) ràng buộc mọi cut, nên:
1. thời điểm tiếp xúc trôi: khói/sóng xung kích/sương xuất hiện trước khi lửa và nước gặp nhau (C3 b26.2, b27.1);
2. cầu lửa không có quỹ đạo liên tục về đích: đứng yên, quay ngược, nhảy giữa các cut (C3 b26.2/b27.1, E2 b26.x, b27.2);
3. nguồn phát nước không nối với điểm gặp: khối nước đặt cạnh/sau đầu, không từ miệng (E2 b27.1–2);
4. cut không có va chạm (b24.4, b25.x, b26.x) không biết mình đang ở đâu trên đường tới đích, nên vị trí/hướng FX
   chọn cục bộ.
Lỗi danh tính (Naruto asset 11 đứng chỗ Kisame ở E2) là nguyên nhân riêng (casting), tôi sửa bằng một bước phụ, không
phải phần giả thuyết.

## Cơ chế can thiệp (cấp hệ thống)
1. **Chốt sự kiện đích** từ lời dẫn: tách mệnh đề, tìm sự kiện tiếp xúc ("tương ngộ"/"va chạm"...) và ước lượng frame
   theo vị trí chữ trong câu. Vì layer Studio chỉ nội suy smooth giữa frame đầu và cuối cut (không có keyframe giữa cut),
   tc được **snap về ranh cut** gần nhất sau khi nước kịp phát (≥ 15 frame). P* đặt trước miệng người đón (Kisame) theo
   đơn vị chiều cao mặt, trong khung của cut tiếp xúc.
2. **Lập kế hoạch ngược** từ (P*, tc):
   - nước: đầu dòng đi từ môi người phát (frame phát te = đầu cut chứa mệnh đề "phun ra") tới P* đúng tc; đuôi neo ở
     môi (E2: chuỗi asset dòng nước + cầu nước làm đầu; C3: chuỗi aura cyan xuất hiện lần lượt theo thời gian tới).
   - cầu lửa: khoảng cách tới P* (đơn vị mặt của người đón) giảm đơn điệu qua mọi cut từ lúc phóng tới tc, bằng 0 tại tc;
     đầu cầu lửa luôn chĩa theo hướng bay; cut chỉ có FX thì cầu lửa băng ngang khung theo cùng chiều.
   - luồng lửa phát: số luồng = số người phát trong lời dẫn, mỗi luồng neo mũi ở miệng riêng, hội tụ tại điểm sinh cầu lửa
     ở cuối cut phát; kiểm tra luồng không cắt đầu người kia.
3. **Lập kế hoạch xuôi** sang phản ứng: flash + sóng xung kích tại P* từ tc, hơi nước (E2: asset hơi nước lớn dần, giữ
   trong khung, không che mặt người đón trong cut tiếp xúc; C3: khói + sương) chỉ từ tc, kích thước không giảm qua các
   cut sau. FX phản ứng nằm trước tc được **dời** về sau tc (không xóa loại FX hành động).
4. Bước phụ (không thuộc giả thuyết, không tắt trong ablation): sửa danh tính theo tên asset + phe, quay mặt về phía đối
   thủ, bố cục two-shot nhất quán.

`--ablate`: bỏ mốc đích. Cầu lửa đi xuôi từ điểm phóng với tốc độ danh nghĩa, nước đi xuôi từ miệng với độ dài danh
nghĩa, FX phản ứng giữ thời điểm của đầu vào. Mọi bước khác giữ nguyên.

## Dự đoán nhìn thấy được trên ảnh (51 mốc)
- 790/810/840: dòng nước bắt đầu từ môi Kisame, dài dần về phía cầu lửa; cầu lửa bay về phía Kisame, đầu sáng đi trước.
- 869 → 870/885: đầu nước và đầu cầu lửa chạm nhau tại cùng điểm; ngay sau ranh cut có flash/sóng xung kích và hơi nước
  bùng tại điểm đó; trước 870 không có khói/sương/sóng xung kích.
- b25.x, b26.x: cầu lửa tiến dần về phía Kisame, không đứng yên/quay ngược; Kisame đúng người (E2).
- b24.4: hai luồng từ hai miệng, không xuyên mặt người kia.
- Ablation: nước và lửa không gặp đúng ranh (hở hoặc xuyên qua nhau), khói xuất hiện sớm như V3.

## Bằng chứng bác bỏ
- Nếu ảnh của bản đầy đủ và ablation không khác nhau về thời điểm/điểm gặp (hoặc ablation tốt ngang), mốc đích không
  phải nguyên nhân chính.
- Nếu số FAIL/UNKNOWN nhóm thời gian/hướng/nguồn (T*, D1, S1*, M1) không giảm so với V3 ở cả hai nguồn.
- Nếu snap tc về ranh cut làm hình xấu đi rõ (cut tiếp xúc trông sai nhịp lời dẫn).

## Chi phí dự kiến
Solver offline, không chụp ảnh trong vòng giải: < 3 s wall/nguồn, < 300 MB RAM (sharp đọc ảnh asset để lấy miệng,
mũi luồng lửa, đầu cầu lửa, đám mây hơi nước). Khai báo tay: một file `declarations.json` (bí danh nhân vật, từ vựng
sự kiện, nhãn tư thế, loại FX), dự kiến ~30 mục.

## Điều kiện dừng
Hai nguồn chạy trọn 14 cut, hợp lệ; tối đa 2 vòng cải tiến; dừng sớm nếu vòng 1 không còn lỗi nghiêm trọng mới trên
ảnh. Nếu ý đồ không diễn đạt được (dòng nước từ miệng ở C3), ghi ca tái hiện tối thiểu và phương án gần nhất.
