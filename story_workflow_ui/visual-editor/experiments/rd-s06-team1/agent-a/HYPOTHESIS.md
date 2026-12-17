# Agent A: giả thuyết (viết trước khi code)

## Giả thuyết nguyên nhân
Bản V3 (và bộ sinh của nó) làm việc theo từng cut và theo từng lớp (asset + tọa độ). Nó không có khái niệm
"bản thể nhân vật" (instance) sống xuyên các cut, cũng không có quan hệ "ai làm gì với ai" (người phát, bộ phận phát,
đích, đối tượng bị tác động, thời điểm). Hệ quả, các lỗi đã biết đều là lỗi QUAN HỆ chứ không phải lỗi hình học riêng lẻ:
- sai người (E2: asset 11 = Naruto đứng ở vị trí và vai của Kisame): nhãn asset bị tin tuyệt đối, vai trò truyện bị bỏ;
- đổi áo/tư thế giữa các cut: mỗi cut chọn asset riêng, không có "trang phục của bản thể";
- hai luồng một miệng, nước phát từ sau đầu: FX không gắn vào bộ phận (miệng) của một bản thể cụ thể;
- cầu lửa đứng yên/chĩa ngược, nhảy vị trí giữa các cut: đối tượng không có quỹ đạo theo thời gian từ người phát tới đích;
- khói/hơi nước sớm: hậu quả (hơi nước) không gắn với thời điểm sự kiện va chạm.

## Cơ chế can thiệp
1. Biểu diễn sự kiện: `{verb, actor{char,count}, organ (mouth|hands|body), object (fire-jet|fire-ball|water-stream|steam),
   target, phrase}`. Sự kiện lấy từ lời dẫn; vì không có NLP tin cậy offline, con người khai báo sự kiện cho từng câu lời
   dẫn trong MỘT file `declarations.json` (đếm số mục), mỗi sự kiện neo vào một cụm từ trích nguyên văn trong lời dẫn;
   solver tự tìm cụm từ và suy ra thời điểm (tỷ lệ vị trí ký tự trong khoảng frame của câu). Không có id cut, tọa độ hay
   frame trong file khai báo. Bảng alias tên nhân vật (tên asset chữ Hán → tên trong lời dẫn) và từ vựng tư thế cũng ở đó.
2. Liên kết danh tính (thành phần cốt lõi): (a) ràng buộc vai theo cấu trúc trong từng cut (phe phát/phe đích theo hướng
   dòng hành động, số người phát theo lời dẫn, vị trí so với đối tượng bay); (b) nối quan sát thành track bản thể qua các
   cut cùng khung hình (vị trí, hướng, tương thích danh tính; nhãn asset chỉ bị nghi khi chính asset đó đã bị chứng minh
   dùng sai vai ở timeline này); (c) danh tính của track = phiếu vai, nhãn asset chỉ phân xử khi không có vai;
   (d) "trang phục của bản thể" = thân ảnh (part đầu) được neo bởi các ràng buộc cứng (miệng mở để phun, kết ấn).
3. Biên dịch sự kiện → Studio (timeline take3) giữ nguyên bố cục/khung hình đầu vào: đổi asset theo danh tính + tư thế,
   hướng mặt theo đối thủ, mỗi người phát đúng một luồng gắn vào miệng của chính bản thể (kể cả khi nhân vật xoay), cầu
   lửa có quỹ đạo đơn điệu theo thời gian sự kiện từ người phát tới điểm gặp (liên tục qua các cut cùng khung), nước phát
   từ miệng Kisame tới điểm gặp, va chạm tại thời điểm cụm "tương ngộ", hơi nước/khói/sóng xung kích chỉ sau va chạm
   (dời thời gian chứ không xóa), FX không phủ mặt (thứ tự lớp), hơi nước không tràn khung.
4. `--ablate`: tắt liên kết danh tính (2a–2d): mỗi lớp mang danh tính theo nhãn asset của chính nó trong cut, không track,
   không neo trang phục, không nhớ vị trí bản thể giữa các cut. Phần biên dịch sự kiện giữ nguyên.

## Dự đoán nhìn thấy được (trên ảnh)
- E2: ở b25–b27 người đứng bên phải đón cầu lửa và phun nước là Kisame (áo Akatsuki, mặt xám), không phải Naruto;
  hai phân thân bên trái giữ một bộ áo/tư thế qua b24; nước bắt đầu ở miệng Kisame; cầu lửa đầu sáng hướng về Kisame và
  tiến dần (không nhảy lùi) qua b25–b27; hơi nước chỉ xuất hiện sau va chạm và nằm trong khung.
- C3: hai luồng lửa, mỗi luồng ở miệng một phân thân; cầu lửa ở b26 không xoay dọc/chĩa ngược; sóng xung kích/khói
  không còn trước va chạm; nước chỉ là hiệu ứng cyan của Studio (không có asset nước) nhưng neo vào miệng Kisame.
- Ablation: ở E2 người bên phải lại là Naruto (asset 11) ở các cut mà nhãn không bị sửa, nước không có người phát đúng.

## Bằng chứng có thể bác bỏ
- Nếu bản ablation cho ảnh/số đo tương đương bản đầy đủ ở E2 (A1/S1count/C1–C2 không khác) thì liên kết danh tính không
  phải nguyên nhân chính.
- Nếu sau khi sửa quan hệ mà ảnh vẫn sai người/sai nguồn phát/đứng yên, giả thuyết sai hoặc biên dịch hỏng.
- Nếu số lỗi mới (critical/major) tăng so với V3 thì cơ chế gây hại.

## Chi phí dự kiến
Solver thuần JS, không chụp ảnh, < 5 s mỗi nguồn (đọc alpha mask của ~19 asset qua sharp). Công sức tay: một file khai
báo ~20–40 mục (alias, từ vựng tư thế/FX, ~10 sự kiện).

## Điều kiện dừng
Đủ 14 cut cho C3 và E2, hợp lệ, có ảnh và số đo cho bản đầy đủ và ablation; tối đa 2 vòng cải tiến; sau đó viết
RESULT.md và đóng băng code.
