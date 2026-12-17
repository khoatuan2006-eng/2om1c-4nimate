HYPOTHESIS.md sha256 9517621ab690ebd855c6049a965bcb2d15ecbc46589b3a22442372a9b58805e6  (2026-12-17T02:47:48Z)

# LOG Agent B

- impl-fix (không tính vòng): waterLen gọi trước khi có lịch cầu lửa (crash E2).
- impl-fix (không tính vòng, trước mọi lần đo/xem ảnh): khôi phục snapshot trong pattern search không xoá khoá mới
  (scale/tilt/zTop/dx còn sót → trạng thái hỏng); `fit` hơi nước tính x trước khi thu h; so hướng track theo hướng hiệu
  dụng (facing×flip) chứ không theo cờ flip; luật z của luồng với chính người phát (đã cho phép luồng lửa nằm dưới đầu
  người phát → nguồn bị che) đổi thành luật cố định, bước z của tìm kiếm chỉ đổi vị trí so với nhân vật khác; ràng buộc
  cầu lửa nằm trọn trong khung (cận trên của khoảng cách); quy tắc phiếu vai không lật nhân vật mà lời dẫn cut đó có nhắc
  (tránh biến Itachi thành Kisame), thêm phiếu "người phát lời dẫn cần mà thiếu". Đây là sửa logic theo mô hình của chính
  solver (đọc năng lượng/đầu ra JSON của solver), chưa xem bộ chấm hay ảnh.
- Phát triển: chạy solver trên V3 (dev), đọc JSON đầu ra + năng lượng còn lại của solver; test 9/9 pass.

## Vòng 1 (xem số chấm + 51 ảnh mỗi nguồn của bản joint, số chấm ablate)
Đã xem: C3 joint 0F/3U (V3 3/4; sửa 4, mới 0); E2 joint 6F/1U (V3 12/0; sửa 9, mới 4: S1count/S1facing b24.4,
S1behind b27.1–2). Ablate: C3 1F/5U, E2 13F/1U (ablate E2 biến Naruto 87 ở b26.1 thành "Kisame" vì trục trận cục bộ suy
từ cầu lửa chĩa trái; b24.1–3 và b27.3–4 còn Naruto 11 đứng chỗ Kisame; C3 còn đổi trang phục 49→56 và cầu lửa đứng yên).
Ảnh joint: E2 đúng Kisame mọi cut, cầu lửa bay phải, đầu sáng dẫn; nhưng (a) b24.4 luồng của phân thân trái bị thân phân
thân phải che gần hết (thấy như thổi vào lưng); (b) b27.1–2 dải nước 102 ngắn (175–280 px, do g_meet bị kéo về 0.55
khoảng cách đầu) và vẽ dưới Kisame → đọc như màn xanh sau lưng, không như phun từ miệng; (c) C3 b27.1 dải cyan Studio quét
2200 px xuyên qua cầu lửa trước va chạm (không dừng được — giới hạn Studio); (d) C3 Kisame bị đẩy sát mép phải (+160/+320),
phân thân trái b24.4 bị đẩy xuống còn mỗi đầu; (e) C3 b26.2 hai aura cyan lơ lửng trước mốc nước.
Quyết định (một lần sửa):
1. Thêm số hạng "luồng bị nhân vật khác che" (tỉ lệ mask luồng bị che; >50% là cứng) → tìm kiếm phải tách vị trí/z.
2. g_meet = chiều dài dòng nước đầu vào (không kéo ngắn), dải nước bắt đầu 0.62 chiều dài cuối.
3. Luồng dày (dải nước): chọn điểm neo trên cạnh nguồn sao cho dải không phủ mặt người phát → vẽ được TRÊN người phát,
   nhìn thấy rõ ra từ miệng; cầu lửa dóng theo tâm đầu dòng nước ở các cut nước.
4. Số hạng mềm "nhân vật chủ thể bị cắt ngang khung" để tìm kiếm không đẩy nhân vật ra mép.
5. Proxy nước Studio (nguồn không có asset nước): dải cyan chỉ là xung đầu cut (25% đầu), các aura cyan trên đường đi
   xuất hiện lần lượt từ miệng tới điểm va chạm; aura cyan đứng xa nhân vật trước mốc nước được coi là proxy nước và dời.
Vì sao: đều là ràng buộc liên-cut/liên-layer mô hình đang thiếu (luồng ↔ thân người khác, dòng nước ↔ cầu lửa ↔ mặt), không
phải chỉnh tay theo cut.

- impl-fix (sau thay đổi vòng 1, trước đo lại): số hạng "nguồn cách miệng" vẫn đo từ tâm mép nguồn trong khi dải rộng đã neo lệch tâm → báo sai 2.6–3.9 lần mặt ở E2 b27.x. Sửa: đo từ đúng điểm neo đã chọn (S.anchorAsset). Thêm: dải proxy Studio thành xung 30% đầu đoạn nước, aura đường đi bật lần lượt, aura cyan xa nhân vật trước mốc nước xếp loại proxy nước (quyết định 5 vòng 1).

## Vòng 2 (2026-12-17) — xem điểm + ảnh sau thay đổi vòng 1, rồi sửa một lần
Số đo sau vòng 1 (đã có impl-fix điểm neo): C3 joint 0F/3U, C3 ablate 1F/5U, E2 joint 6F/1U (cảnh báo 103 thu nhỏ 850→127.5), E2 ablate 13F/0U.
Quan sát ảnh (cache/agent-b/r2_E2.jpg, r2_C3.jpg):
- E2 b27.2 (870–885): dải nước 102 neo lệch +0.45 bề dày nên treo ở mép trên khung, còn b27.1 neo lệch phía dưới → hai cut liền nhau chọn lệch ngược nhau (mỗi cut tự chọn); cầu lửa bị kéo lên theo đường tâm dải (y≈289).
- E2 b27.2 870: mầm hơi nước 103 nhỏ (15%) hiện trước mốc gặp 892 → evaluator cảnh báo thu nhỏ FX.
- E2 b24.4: hai phân thân phun lửa sang phải về phía Kisame — đúng ý đồ; S1facing/S1count là bất đồng với evaluator về hướng gốc của asset 87.
- C3: dải cyan proxy gần như không thấy (xung ngắn) — nước vẫn không diễn đạt được.
Quyết định (một lần sửa):
1. Độ lệch neo dải rộng giới hạn |o| ≤ 0.2 bề dày; ở chế độ đồng thời chọn MỘT độ lệch cho mỗi asset dòng trên mọi cut (cực tiểu độ che mặt xấu nhất), ablate vẫn chọn theo từng cut.
2. Mầm hơi nước bắt đầu ≥ 60% kích thước đầu vào tại điểm gặp rồi lớn dần (nhỏ hơn là xóa hiệu ứng trá hình); chấp nhận hơi nước hiện sớm 22 frame vì lớp hiện suốt cut.
Kết quả cuối: C3 joint 0F/3U, C3 ablate 1F/5U, E2 joint 6F/1U (hết cảnh báo; S1@b27.1 hết nhưng S1behind@b27.1/b27.2 xuất hiện), E2 ablate 13F/0U. Đã dùng 2/2 vòng; dừng cải tiến.

## Đóng băng code (2026-12-17T03:17:58Z) — sha256
02fcf36480ebc7159add35b3160ae890f307ac8fc55d19abed93e279a8e84e1b  model.mjs
8a5734e274ffee455f25bde557919177d9cbb94a48bf6d04d1d07a631796cfb0  solve.mjs
2989056a2e99dc77ce5eccd407635b07155196b0222fe3d4d8cff6f701c2e266  solve.test.mjs
c54e4cb4290d3829d02151221bfee9908c9a8dcc7805fd318a495e736a098141  declarations.json
f95db4815693d1d9c98257378b11cb5db78f56ee25c7ce73081b099c14da432e  README.md
9517621ab690ebd855c6049a965bcb2d15ecbc46589b3a22442372a9b58805e6  HYPOTHESIS.md
00e9fb52cfbd95071c7257c98e8e3259d9cfaa7dd65cbd0422c25f75ede73176  RESULT.md
