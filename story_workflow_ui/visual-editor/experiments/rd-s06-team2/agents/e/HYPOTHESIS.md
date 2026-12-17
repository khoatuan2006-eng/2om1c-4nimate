# Agent E: giả thuyết (viết trước khi code)

## Nguyên nhân nghi ngờ

Ý đồ hành động ("người X phun Y từ miệng về phía Z") bị mất trên đường đi qua DSL/adapter, không phải do thiếu
tài nguyên. Cụ thể, trước khi viết code tôi đã đọc mã và thấy:

1. DSL đạo diễn (`dsl-spec.mjs`, `scene-compiler/attachment.mjs`, `pose-anchors.mjs`) không có điểm neo `mouth`:
   `ANCHOR_POINTS = hand, hand2, eye, eye2, head, chest`. Đạo cụ gắn (`prop.attach`) đặt TÂM (hoặc đáy) ảnh vào điểm
   neo, không đặt ĐẦU PHÁT của ảnh. Đạo cụ gắn không được có `motion`/`path`. `PROP_KEYS` không có trường xoay, nên
   hướng đầu sáng của cầu lửa chỉ đổi được bằng lật ngang.
2. Bảng take3 (bộ tuple `[asset, cx, cy, h, rot, z, flip, op, end]`) chỉ là toạ độ: không ghi ai phát, phát từ đâu,
   về phía ai. Mọi bước sửa sau đó (V3 chọn ứng viên) chỉ thấy toạ độ, nên có thể "đúng hình học" mà sai người
   (Naruto đứng chỗ Kisame ở E2) hoặc đúng người mà luồng không ra từ miệng.
3. Thao tác Studio (`authoring-operations.mjs`) diễn đạt được đổi asset, transform, move có khóa hình, nhưng không có
   thao tác nào sửa `scene.effects` (aura, shockwave, khói của Studio) và `place`/`anchor` từ chối sprite đã xoay.

## Cơ chế can thiệp

Một kế hoạch hành động duy nhất (`plan.mjs`) có nguồn gốc ghi rõ cho từng yêu cầu: cụm lời dẫn nào, luật từ vựng nào,
asset nào. Kế hoạch nêu theo cut: pha (chuẩn bị / phát / bay / va chạm / hơi nước), ai phát, phần tử (lửa/nước),
số nguồn, điểm phát `mouth`, mục tiêu. Kế hoạch được thực thi theo hai đường trên bản sao:

- Đường A (DSL): hạ kế hoạch thành direction DSL rồi chạy `expandStagedDirection` thật; ghi trường nào không diễn đạt
  được (kèm ví dụ tối thiểu) và các ý đồ bị mất.
- Đường B (Studio ops): `buildScene(take)` → tài liệu Studio → `applyAuthoringOperations` (replace-asset, transform)
  → ánh xạ ngược về take3 (có test round trip).

Thành phần lõi (bị tắt trong ablation): vòng **đọc trạng thái → sửa tối thiểu → kiểm → rollback** trên dữ liệu
biên dịch thật của Studio (`compileFrameIR` qua `geometry.frameElements`, mặt nạ alpha của asset): đọc miệng thật từ
phần mặt của asset, đầu phát thật của luồng từ trục mặt nạ alpha, tính transform đưa đầu phát vào miệng và hướng về
mục tiêu, biên dịch lại, kiểm (khoảng cách miệng, hướng, che mặt người khác, đúng người, giữ bên), xấu đi thì
rollback và thử phương án kế tiếp.

**Ablation (`opts.ablate`)**: giữ nguyên kế hoạch, cùng bộ thao tác Studio, nhưng vị trí tính từ mô hình KHAI BÁO của
DSL (điểm neo `head` dự phòng của `pose-anchors.resolveAnchor`, đầu phát = mép hộp bao của ảnh), không đọc IR, không
kiểm, không rollback. Đây cũng là cách đo "ý đồ mất qua mô hình neo của DSL".

## Dự đoán nhìn thấy được

- E2: b26.1, b27.1, b27.2 có Kisame (không phải Naruto) ở chỗ bị nhắm; nước bắt đầu ở miệng Kisame, hướng về cầu lửa;
  cầu lửa đầu sáng hướng về Kisame ở b25.x–b27.x. Các FAIL A1, S1, S1count, D1, C1/C2 của E2 giảm mạnh (≥ 8/12).
- C3: b26.2 cầu lửa bay về phía Kisame (D1 hết); shockwave/khói không còn trước mốc va chạm (T3, M1 hết, có cờ
  "bớt hiệu ứng Studio" ở cut nguồn vì chuyển hiệu ứng sang cut va chạm). UNKNOWN nước-chỉ-bằng-FX-cyan ở C3 b27.1 vẫn
  còn (C3 cấm asset nước 101–104): đây là giới hạn tài nguyên, không phải lỗi DSL.
- Ablation: đúng người vẫn đúng (do kế hoạch), nhưng luồng không ra từ miệng/che mặt nhiều hơn: số lỗi nguồn (S1) và
  che mặt (F1) cao hơn bản chính.
- Đường A: `expandStagedDirection` từ chối `attach.point: "mouth"`; bản hợp lệ (neo `head`) đặt tâm luồng lên đầu.

## Bằng chứng bác bỏ

- Nếu ablation cho số lỗi bằng bản chính (vòng đọc/kiểm không đóng góp gì) thì phần "mất qua mô hình neo" bị bác.
- Nếu đường A diễn đạt được đầy đủ điểm phát và hướng (không có trường thiếu) thì giả thuyết DSL làm mất ý đồ bị bác.
- Nếu sửa theo kế hoạch tạo nhiều lỗi mới (C1–C4, F1) hơn số sửa được, hoặc ảnh không xác nhận (luồng vẫn lệch miệng
  trên ảnh thật) thì hình học IR không đủ làm căn cứ.

## Chi phí dự kiến

Chỉ CPU: vài giây biên dịch IR mỗi cut, mặt nạ alpha 1 lần. Ảnh tĩnh: tối đa ~3 ảnh mỗi cut bị đổi để xác nhận
(khoảng 20–30 ảnh mỗi nguồn, cache theo nội dung cut). Thủ công: một bảng từ vựng khai báo (lời dẫn tiếng Việt và tên
tư thế tiếng Trung → vai trò), tách riêng trong `lexicon.mjs`; không có toạ độ đáp án.

## Điều kiện dừng

Hai vòng cải tiến (theo BRIEF) hoặc khi cả hai nguồn chạy hết 14 cut, test pass, có số chính và số ablation.

## Điều đã xảy ra (viết sau, sau vòng 1)

Số của runner (bộ chấm cc10aaf, `results/e*/<SRC>/metrics.json`):

| | V3 | Agent E (chính) | ablation (neo khai báo DSL, không đọc/kiểm/rollback) |
|---|---|---|---|
| C3 | 3 FAIL / 4 UNKNOWN | **0 FAIL / 3 UNKNOWN** (sửa 4, mới 0, còn 3) | 4 FAIL / 3 UNKNOWN (sửa 4, mới 4, còn 3) |
| E2 | 12 FAIL / 0 UNKNOWN | **4 FAIL / 0 UNKNOWN** (sửa 10, mới 2, còn 2) | 7 FAIL / 0 UNKNOWN (sửa 10, mới 5, còn 2) |

- Dự đoán E2 (≥ 8/12 FAIL giảm) đúng: 10 lỗi V3 hết (A1 ×3, D1 ×3, S1 ×2, C1, C2). Trên ảnh: Kisame đứng đúng chỗ ở
  b24.1–b27.2, cầu lửa đầu sáng hướng về Kisame ở b26.1–b27.2, nước bắt đầu ở miệng Kisame ở b27.1–b27.2.
- Dự đoán C3 đúng: D1, T3, M1 của b26.2 hết, UNKNOWN nước-chỉ-bằng-cyan ở b27.1 còn (C3 không được dùng 101–104).
  Cờ "b26.2: bớt 2 hiệu ứng Studio" là do chuyển shockwave và khói sang b27.1 (không xóa).
- Ablation xấu hơn đúng như dự đoán ở phần hình học (F1 che mặt 51–89 %, S1/S1behind/S1count), còn đúng người giữ nguyên
  (do kế hoạch). Vậy vòng đọc/kiểm/rollback trên IR là phần làm nên khác biệt hình học: E2 7 → 4 FAIL, C3 4 → 0 FAIL.
- Đường A: `expandStagedDirection` từ chối `attach.point: "mouth"` (thông báo thật: "phải thuộc
  hand/hand2/eye/eye2/head/chest") ở b24.4 (C3, E2) và b27.1, b27.2 (E2). Bản neo `head` qua được nhưng DSL không có
  trường đặt ĐẦU PHÁT vào điểm neo (chỉ `pivot: center|bottom`), không có trường xoay đạo cụ, và đạo cụ gắn không được
  có motion/path. Đường A vì vậy không thể giữ được "phát từ miệng, về phía mục tiêu"; nó diễn đạt được "ai hành động".
- Phần giả thuyết bị sửa: lỗi lớn nhất của V3 E2 (sai người) KHÔNG mất qua DSL (DSL diễn đạt được `on/act`); nó mất ở
  định dạng take3/khâu chọn V3 vốn không mang vai trò (ai phát, ai bị nhắm). Kế hoạch có nguồn gốc là thứ sửa được nó.
- 2 FAIL mới còn lại ở E2 (`S1behind` b27.1, b27.2: "đầu nước nằm sau miệng Kisame 3,07 / 4,29 lần cao mặt theo hướng
  bay") và 2 `S1count` còn lại: hình học của tôi (trục dòng chảy khai báo trong tên asset 102 "dải dọc: xoay 90° thành
  luồng ngang") đo đuôi luồng ở miệng (0,00 mặt), ảnh 785/824/876 cho thấy đầu gần của dải nước ở miệng Kisame, hướng về
  cầu lửa. Tôi nghi bộ chấm đọc trục của asset 102 theo mặt nạ alpha (trục chính nằm ngang trên ảnh gốc gồm nhiều dải
  dọc), vuông góc với dòng chảy nhìn thấy; tôi KHÔNG đọc mã audit nên đây là giả thuyết, chưa kiểm.
