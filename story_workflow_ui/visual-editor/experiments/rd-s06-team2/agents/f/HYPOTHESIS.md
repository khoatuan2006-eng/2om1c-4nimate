# Agent F: giả thuyết (viết trước khi có code giải pháp)

Ngày 2026-12-17. Chỉ đọc truyện, bảng asset, V3 (timeline, findings, board, ảnh) và các module được phép
(geometry.mjs, adapter.mjs). Chưa đọc audit/criteria/selector.

## Quan sát trước khi chọn hướng

- E2: nhân vật đứng bên phải suốt b24.1–b27.2 là asset 11 (Naruto · 结印 + 大喊, lật), không phải Kisame. Take gốc E2
  đã cast như vậy; V3 giữ nguyên vì các phương án của Team 1 chỉ sửa vị trí/hướng/độ thấy của FX, không đổi người.
  Riêng b26.2 có 56 (Kisame) ở cùng chỗ, nên qua ranh b26.2|b27.1 người bên phải đổi danh tính.
  9/12 FAIL của V3 E2 bắt nguồn từ đây: A1 ×3 (b26.1, b27.1, b27.2), S1 ×2 + S1count ×2 (nước không ra từ miệng Kisame
  vì Kisame không có trên hình), C1 + C2 ở ranh b26.2|b27.1.
- Cầu lửa 93: góc quay ghi tay từng cut (-141.7, -150.4, 0, -45...). Ở rot 0 đầu sáng chĩa xuống trái, tức là bay ngược
  Kisame (D1 ×3 E2, ×1 C3). Không có chỗ nào trong hệ biết "đầu" của ảnh nằm ở đâu.
- Dòng nước 102: tên asset nói "dải dọc, xoay 90° thành luồng ngang", nhưng mặt nạ alpha đo được trục chính nằm ngang
  ([1, -0.016]); xoay 90° như V3 làm nó thành một khối dựng đứng ở giữa khung (thấy rõ ở ảnh E2 824).
- C3 b26.2: sóng xung kích và khói xuất hiện ngay frame 692, trong khi lời dẫn mới ở câu "Thủy Độn..." (Kisame chuẩn
  bị); va chạm nằm trong câu sau. T3 + M1.
- C3 b27.1: C3 không được dùng asset nước 101–104, nước chỉ là hiệu ứng cyan của Studio → 3 UNKNOWN không đo được.

## Các nguyên nhân thay thế đã cân nhắc

1. **Trôi danh tính/phân vai (casting drift)**: danh tính của người trong mỗi "chỗ đứng" được thừa hưởng từ take nguồn,
   không ai đối chiếu với người mà lời dẫn nói (ai là chủ thể, ai là đích, bao nhiêu người). Giải thích A1, S1, S1count,
   C1, C2 của E2.
2. **Thiếu hiểu biết nội tại của ảnh FX**: hệ không biết đầu/đuôi và hướng gốc của sprite (93, 92, 102), nên góc quay là
   con số ghi tay, đổi chiều giữa các cut. Giải thích D1.
3. **FX đặt theo tọa độ tuyệt đối, không gắn với người phát**: khi người đổi chỗ hay đổi asset, luồng không đi theo miệng.
   Giải thích S1 (nước bắt đầu giữa khung / sau đầu).
4. **Đồng hồ sự kiện sai**: hiệu ứng hậu quả (khói, sóng xung kích, hơi nước) gắn với cut chứ không với mốc lời dẫn.
   Giải thích T3, M1.
5. **Chọn từng cut độc lập (selector)**: mỗi cut chọn phương án tốt nhất riêng, không có trí nhớ qua ranh cut. Chồng lấn
   với (1) ở C1/C2.
6. **Không có chất liệu đo được** (C3 không có asset nước): không phải lỗi quyết định, không sửa được bằng cơ chế nào
   trong luật (dự đoán: 3 UNKNOWN ở C3 b27.1 còn nguyên).

## Hướng chọn: "Sổ phân vai" (casting ledger) đối chiếu lời dẫn ↔ danh tính asset

Lý do chọn (1): giải thích nhiều lỗi nhất bằng một nguyên nhân, kiểm chứng được bằng ablation rõ ràng, và là hướng chưa
ai thử: D nhìn ảnh, E so đường DSL/Studio, Team 1 sinh phương án FX + chọn theo cut (không đổi người). Đây không phải đồ
thị hành động, không giải ràng buộc, không lập kế hoạch ngược: là một bước đối chiếu tất định kiểu "thư ký trường quay"
(script supervisor) giữa *ai được nói tới* và *ai đang đứng trên hình*.

Cơ chế (thành phần cốt lõi = bước **recast** từ sổ phân vai):

1. Danh tính asset lấy từ dữ liệu nhân vật có sẵn của repo: casting lock của series (`visual-editor/evals/labeled/*.json`
   → `castingLock.cast[*].{assetName, names}`), khớp tiền tố tên asset; dự phòng: tên trong tên asset xuất hiện trong lời dẫn.
   Tư thế (miệng mở = mặt "hét", kết ấn...) đọc từ token tên asset qua `asset-name-translations.txt`.
2. Lời dẫn tách thành mệnh đề, mỗi mệnh đề gán frame theo tỉ lệ ký tự trong khoảng của cue (xấp xỉ tốc độ đọc đều).
   Mỗi mệnh đề cho: thực thể được nhắc (kể cả đồng tham chiếu "phân thân ... của X" → X), số lượng ("hai"), vai (chủ thể
   phun / đích "về phía X"), nguyên tố (lửa/nước), sự kiện va chạm và hậu quả (hơi nước, sương).
3. Sổ phân vai cấp cảnh: mỗi thực thể một phía sân khấu (trái/phải). Phía của người phát lấy từ chính take (đuôi FX phát
   ở phía nào trong cut có mệnh đề phun); đích ở phía đối diện.
4. Đối chiếu từng cut: (a) thực thể bắt buộc (được nhắc ở mệnh đề của cut) mà không có trên hình → recast người đứng ở phía
   của nó mà danh tính không được nhắc; (b) số bản của một thực thể vượt số lời dẫn nói, bản thừa nằm ở phía của thực thể
   khác → recast sang thực thể sở hữu phía đó. Recast giữ nguyên chỗ đứng (cx, cy, h, z, opacity, keyframe), chọn tư thế
   theo vai (phát → miệng mở/kết ấn; không phát → giữ tư thế trước đó của chính thực thể), quay mặt về phía đối thủ.
5. Các bước phụ (giữ nguyên khi ablation): gắn FX phát vào miệng người phát theo trục đo từ mặt nạ alpha
   (`projectileAxis`), quay đầu cầu lửa về phía đích, đẩy luồng khỏi mặt người khác, dời hiệu ứng hậu quả tới sau mốc
   va chạm theo đồng hồ mệnh đề.

**Ablation** (`opts.ablate`): tắt bước 4 (recast). Mọi thứ khác giống hệt: vẫn gắn FX vào miệng của người *đang có trên
hình* ở phía người phát (nếu không có thực thể đúng thì lấy người gần nhất ở phía đó), vẫn sửa hướng và thời điểm.

## Dự đoán nhìn thấy được

- E2: b24.1–b27.2 người bên phải là Kisame (49/56); dòng nước ở b27.1–b27.2 nằm ngang, đi ra từ miệng Kisame về phía
  cầu lửa; cầu lửa đầu sáng chĩa về Kisame ở mọi cut. Số: A1 ×3, S1 ×2, S1count ×2, C1, C2 hết (9) + D1 ×3 hết →
  FAIL E2 từ 12 xuống ≤ 2, không lỗi mới loại A1/C*.
- C3: D1 b26.2, T3, M1 hết; 3–4 UNKNOWN ở b27.1 còn (không có asset nước). FAIL C3 3 → 0, UNKNOWN 4 → 3–4.
- Ablation: E2 vẫn còn A1 ×3, S1count, C1/C2 (≥ 7 FAIL); C3 gần như giống bản chính (C3 không có lỗi phân vai).

## Bằng chứng sẽ bác bỏ giả thuyết

- Ablation E2 sửa được gần bằng bản chính (khi đó lỗi không do phân vai mà do FX).
- Recast xong mà A1/S1count vẫn FAIL, hoặc phát sinh C1/C2 mới ở ranh khác (phân vai làm hỏng liên tục).
- Trên ảnh: Kisame mới bị che mặt, đứng sai phía, hoặc luồng nước vẫn không ra từ miệng.

## Chi phí dự kiến

Không gọi model, không render khi giải (chỉ compileFrameIR + mặt nạ alpha); vài giây CPU mỗi nguồn. Ảnh chỉ do runner
chụp (52 ảnh/nguồn). Thủ công: 0 chỉnh tay trên timeline; dữ liệu khai báo: casting lock có sẵn trong repo, bảng từ khóa
tiếng Việt cho vai/nguyên tố (viết một lần, không chứa tên nhân vật hay id cut).

## Điều kiện dừng

Dừng khi bản chính và ablation chạy đủ trên C3 + E2, hoặc hết 2 vòng cải tiến. Nếu sau vòng 2 E2 không giảm ≥ 6 FAIL
so với V3 thì coi hướng thất bại, nộp bằng chứng + phương án dự phòng (chỉ bước FX, không recast).

## Điều đã xảy ra (thêm sau, khi đã khóa)

- Dự đoán về phân vai đúng: bản chính E2 hết cả 9 lỗi phân vai (A1 ×3, S1 ×2, S1count ×2, C1, C2); ablation (tắt recast,
  mọi bước khác giữ nguyên) còn 7 trong số đó và thêm S1actor ×2 (nước gắn vào miệng của asset Naruto đứng chỗ Kisame).
  Tiêu chí bác bỏ "ablation sửa gần bằng bản chính" không xảy ra: 9F so với 1F.
- D1 ×4 hết nhờ quay đầu cầu lửa theo trục đo từ mặt nạ alpha (cả trong ablation, như dự đoán: đó là bước phụ).
- T3/M1 ở C3 b26.2 hết nhờ đồng hồ mệnh đề (va chạm frame 901).
- C3: 3F/4U → 0F/3U; 3 UNKNOWN nước-chỉ-là-hiệu-ứng còn nguyên như dự đoán.
- E2: 12F/0U → 1F/0U. FAIL còn lại là F1 mới (nước dày che 36% mặt Kisame ở b27.1), sinh ra ở vòng 2 khi kéo dài nước cho dễ
  thấy; vòng 1 đã là 0F/0U. Không phải lỗi phân vai.
- Ngoài dự đoán: asset nước 102 có trục hình học ngang nhưng hướng chảy nhìn thấy là dọc, nên "gắn vào miệng" đúng về số
  đo vẫn chưa thành một tia nước đọc tự nhiên. Đây là giới hạn của hiểu biết nội tại asset từ mặt nạ alpha.
- Chi phí: 0 ảnh khi giải, ~2–3 s mỗi nguồn, 0 sửa tay trên timeline.
