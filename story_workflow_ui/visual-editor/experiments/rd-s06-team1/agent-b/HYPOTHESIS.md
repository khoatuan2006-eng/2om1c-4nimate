# Agent B — Giả thuyết (viết trước khi code)

## Giả thuyết nguyên nhân
Lỗi của V3 không nằm ở từng layer riêng lẻ mà ở chỗ mỗi cut được sửa cục bộ (một lần một cut, một lần một lỗi). Các
biến hình học của cùng một thực thể (nhân vật, luồng lửa, cầu lửa, dòng nước, hơi nước) bị ràng buộc với nhau **qua
nhiều mốc thời gian và qua ranh giới cut**: vai diễn của một người là một (cả cảnh), trục trận đấu (Naruto bên nào,
Kisame bên nào) là một, cầu lửa phải tiến dần về phía Kisame và gặp dòng nước đúng lúc lời dẫn nói "thủy hỏa tương ngộ",
hơi nước chỉ có sau va chạm, luồng phát phải ra từ đúng miệng và không đi xuyên/che đầu người khác (vị trí ↔ z-order).
Sửa một cut riêng (ví dụ đặt cầu lửa sát Kisame cho "lao vút về phía Kisame" ở b25.4) phá ràng buộc ở cut khác (b26–b27
phải kéo cầu lửa lùi lại hoặc đứng yên/chĩa ngược). Tương tự, "sai người" (asset Naruto 11 đứng chỗ Kisame ở E2) không
nhìn ra được nếu chỉ nhìn một cut, nhưng nhìn ra được nếu gộp bằng chứng của cả track qua nhiều cut (lời dẫn nhắc Kisame,
vị trí ở phía mục tiêu, liên tục vị trí).

## Cơ chế can thiệp
Một bộ giải ràng buộc đồng thời, tự viết, tất định, cho cả 14 cut:
1. **Mô hình hoá từ dữ liệu**: lớp nhân vật/FX từ tên asset; điểm phát của luồng (đầu hẹp), hướng đầu cầu lửa (lệch
   trọng tâm alpha), khung mặt (part cuối), miệng (trong khung mặt) — tính từ mask ảnh thật. Sự kiện và mốc thời gian từ
   lời dẫn (vị trí cụm từ trong câu → frame), qua MỘT file khai báo tay `declarations.json` (bí danh nhân vật, từ khoá tư
   thế, các sự kiện kèm trích dẫn lời dẫn).
2. **Bước rời rạc toàn cục**: nối layer nhân vật thành track qua các cut; gán vai cho cả track bằng bỏ phiếu gộp nhiều cut
   (họ asset, lời dẫn cần ai mà cut thiếu, phía trục trận); thay asset sai vai bằng asset cùng vai có tư thế khớp nhất;
   trục trận lấy theo phiếu toàn cảnh; dời (không xoá) FX khói/hơi/sóng va chạm về sau mốc va chạm.
3. **Chiếu ràng buộc + hạ năng lượng toàn cục**: năng lượng = ràng buộc cứng (trọng số lớn: đúng vai, mỗi luồng một
   miệng riêng, hướng về mục tiêu, cầu lửa đơn điệu tiến về Kisame theo đơn vị bất biến camera — khoảng cách tới Kisame
   tính bằng chiều cao mặt — và gặp đầu dòng nước tại mốc lời dẫn, không che mặt, không chui sau đầu người khác) + mềm
   (thấy trong khung, liên tục vị trí qua ranh giới cut cùng khung hình, gần bản gốc). Các biến phụ thuộc (luồng gắn
   miệng, hướng đầu theo vận tốc) được khử bằng hàm chiếu giải tích; lịch cầu lửa giải bằng hồi quy đơn điệu
   (isotonic) trên mọi keyframe của mọi cut; còn lại tìm kiếm mẫu (pattern search) chỉ nhận bước làm giảm năng lượng
   **toàn cảnh**, đánh giá trên nhiều frame mẫu mỗi cut và ở hai phía mỗi ranh giới.
4. **Giữ gốc khi vô nghiệm**: cut nào sau giải có vi phạm cứng (theo mô hình của chính solver) nhiều hơn đầu vào thì trả
   về đầu vào và ghi lý do; ý không diễn đạt được (dòng nước ở C3, không có asset nước) được báo là vô nghiệm và dùng
   phương án gần nhất (dải cyan Studio bắt đầu ở miệng Kisame), không giả vờ.
5. `--ablate`: cùng ràng buộc và cùng bộ giải nhưng **giải riêng từng cut** (không track, không phiếu toàn cảnh, không
   lịch cầu lửa xuyên cut, không số hạng liên tục qua ranh giới).

## Dự đoán nhìn thấy được trên ảnh
- E2: chỗ V3 đặt Naruto (11) ở phía phải sẽ là Kisame (da xám, áo Akatsuki) ở mọi cut của track đó (b24.x–b27.x), không
  chỉ ở cut có lời dẫn nhắc tên. Bản ablate còn Naruto ở ít nhất một cut b24.x.
- b24.4 (cả hai nguồn): hai luồng lửa, mỗi luồng ra từ miệng riêng của một phân thân, không đi qua mặt người kia.
- b25–b27.1: đầu sáng cầu lửa luôn chỉ theo hướng bay (sang phải, về Kisame), cầu lửa không đứng yên, không lùi,
  không chạm Kisame trước dòng nước; còn thấy ở cut nước phát.
- E2: dòng nước bắt đầu ở miệng Kisame, hướng sang trái, gặp cầu lửa ở khoảng frame lời dẫn "tương ngộ" (~885).
- Không có khói/hơi nước/sóng va chạm ở các frame trước va chạm (735, 779–840); hơi nước bùng sau đó, không tràn ra ngoài
  khung quá mức.
- C3: dải cyan (thay dòng nước) xuất phát ở miệng Kisame; cầu lửa ở b26–b27.1 chĩa phải và tiến về Kisame.

## Bằng chứng có thể bác bỏ
- Bản ablate (giải riêng từng cut) cho ảnh/số đo tương đương bản đồng thời → cơ chế "đồng thời" không có tác dụng.
- Bản đồng thời tạo lỗi nghiêm trọng mới (sai người, che mặt, mất FX) mà V3 không có.
- Bộ giải không tìm được bố cục khả thi cho b24.4 hoặc lịch cầu lửa (nhiều cut phải giữ gốc) → mô hình ràng buộc sai.
- Số FAIL/UNKNOWN bộ chấm không giảm so với V3 trên cả hai nguồn.

## Chi phí dự kiến
< 5 s CPU mỗi nguồn, < 300 MB RAM, 0 ảnh chụp trong solver (chỉ đọc mask PNG), ~20–30 mục khai báo tay.

## Điều kiện dừng
Cả hai nguồn có timeline hợp lệ 14 cut + ablate + đo + ảnh; tối đa 2 vòng cải tiến; sau đó ghi RESULT.md và đóng băng.
