# Agent F: ghi chú (chi phí, giới hạn, tái lập)

## Tái lập từ đầu

Từ `story_workflow_ui/` (dữ liệu scratch/ đã giải nén như đề, node_modules có sẵn):

```
node --test 'visual-editor/experiments/rd-s06-team2/agents/f/*.test.mjs'          # 7 test, ~6 s, không chụp ảnh
node visual-editor/experiments/rd-s06-team2/leader/run.mjs --agent f --source all            # bản chính + 52 ảnh/nguồn
node visual-editor/experiments/rd-s06-team2/leader/run.mjs --agent f --source all --ablate   # tắt recast
```

Kết quả: `scratch/rd-s06-team2/results/f[-ablate]/<SRC>/`. Chạy thử nhanh không chấm: `node scratch/rd-s06-team2/agents/f/dry.mjs E2 [ablate]`.
`video-system/RESUME.md` yêu cầu `status.mjs` cần Studio/SQLite cục bộ: không có ở đây, bỏ qua (không ảnh hưởng thí nghiệm).

## Số cuối (bộ chấm cc10aaf)

| Lần chạy | C3 (V3 3F/4U) | E2 (V3 12F/0U) |
|---|---|---|
| Bản chính | 0F/3U; sửa 4, mới 0, còn 3 | 1F/0U; sửa 12, mới 1, còn 0 |
| Ablation (tắt recast) | 0F/3U; sửa 4, mới 0, còn 3 (timeline giống hệt bản chính) | 9F/0U; sửa 5, mới 2, còn 7 |

Ablation E2 còn A1 ×3, S1count ×2, C1, C2 và thêm S1actor ×2 (nước gắn vào miệng Naruto vì người đứng chỗ Kisame vẫn là
asset Naruto). C3 không có lỗi phân vai nên recast không đổi gì: hai bản giống từng byte (hash 95188b17bebc).
3 UNKNOWN còn lại ở C3 b27.1 là nước chỉ có hiệu ứng cyan (C3 không được dùng asset 101–104), không đo được bằng hình.

## Chi phí

| | C3 | E2 |
|---|---|---|
| Wall (giải) | 1.7 s | 3.0 s |
| CPU Node | 2.1 s | 3.6 s |
| RSS đỉnh | 194 MB | 446 MB (ablation 885 MB, đo cả tiến trình runner) |
| Ảnh mới khi giải | 0 | 0 |
| Cache hit | 0 | 0 |
| Sửa tay trên timeline | 0 | 0 |
| Cut không giải được | 0 | 0 |

Bộ giải không chụp ảnh nào (chỉ compileFrameIR + mặt nạ alpha). Ảnh duy nhất là 52 ảnh duyệt/nguồn do runner chụp.
`manualEdits = 2` trong metrics là 2 dòng khai báo đầu vào thủ công, không phải 2 lần sửa timeline:
1. `lexicon.mjs`: bảng từ khóa tiếng Việt (động từ phun, nguyên tố, giới từ đích, va chạm, số đếm, "… của X"), ~20 phút,
   viết một lần, không chứa tên nhân vật, id cut hay tọa độ.
2. Dữ liệu nhân vật dùng lại từ repo: castingLock trong `visual-editor/evals/labeled/*.json` (tên trong lời dẫn ↔ tiền tố
   tên asset, ví dụ tên tiếng Trung của một nhân vật), `asset-name-translations.txt` (nghĩa token tư thế/mặt),
   `semantic-registry.json` (hướng mặt gốc). Không viết mới.

## Giới hạn (trung thực)

- **Luồng nước 102 là hình xoáy rộng, không phải tia**: trục chính đo từ mặt nạ alpha nằm ngang (khối rộng gồm nhiều vệt
  dọc), còn tên asset nói "dải dọc, xoay 90° thành luồng ngang". Mình theo hình học đo được (khớp cách bộ chấm đo), nên
  trên ảnh dòng nước là các vệt dọc chạy từ miệng Kisame sang trái; V3 xoay 90° cho vệt ngang nhưng thành khối dựng đứng.
  Không cách nào trong hai cách đọc ra một "tia nước" đẹp với asset này; quyết định nên giao cho mô hình nhìn ảnh hoặc
  metadata asset rõ (Team Local).
- **F1 mới ở E2 b27.1** (vòng 2): khối nước dày (độ dày ≈ 0.78 chiều cao ảnh) khi dài ra phủ 36% mặt Kisame ở giữa/cuối cut.
  Bộ giải chỉ kiểm che mặt ở frame đầu và cuối của keyframe, còn nội suy x/y/h/r tuyến tính giữa hai mốc làm điểm neo trôi.
  Cách sửa đề xuất (chưa làm, hết vòng): kiểm cả frame giữa và cho độ lùi trước miệng lớn hơn khi luồng dày hơn mặt.
- Cầu lửa lớn ở C3 b26.2/b27.1 vẫn chạm mép má Kisame trên ảnh (khung "mặt" là lớp biểu cảm, nhỏ hơn đầu); bộ chấm không bắt.
- Bước dời hiệu ứng hậu quả bỏ 2 hiệu ứng ở C3 b26.2 và 2 ở b27.1 (khói, sóng xung kích, sương ra trước câu va chạm) vì cut va
  chạm b27.2 đã có đúng các hiệu ứng đó; runner gắn cờ "bớt 2 hiệu ứng Studio". Đây là sửa thời điểm, không phải giấu lỗi,
  nhưng cần người xem ảnh xác nhận.
- Luồng nước khởi đầu ngắn (cờ "FX 102 thu nhỏ còn 0.34× / 0.42×"): có chủ đích (nước phun ra rồi dài dần), không phải thu
  nhỏ để né lỗi; vẫn là cờ cần xem.
- Lớp 103 (bùng nước + hơi nước) của V3 ở E2 b27.2 phủ gần hết khung từ frame 870 (va chạm theo mệnh đề là 901): lớp không có
  from/to riêng nên mình không dời; cầu lửa bị khuất sau lớp này.
- Đồng hồ mệnh đề giả định tốc độ đọc đều trong một cue; sai lệch vài frame có thể đổi cut của một lần nhắc tên.
- Bộ phân tích lời dẫn là luật từ khóa tiếng Việt: chỉ hiểu mẫu "từ miệng X phun", "về phía X", "nghênh đón <vật>",
  "… của X", số đếm trước danh từ. Câu bị động, đại từ phức tạp hay lời dẫn ngôn ngữ khác sẽ không ra vai.
- Phía sân khấu lấy từ chính take (nơi take đặt các layer đúng danh tính); nếu take đặt ngược hoàn toàn, sổ phân vai sẽ theo take.
- Quy tắc (c) giữ người đã recast qua ranh cut: ở E2 b27.3/b27.4 người bên phải thành Kisame mờ trong sương (lời dẫn nói
  về trận Naruto–Itachi "ở phía bên kia"); có thể tranh luận được.
- `geometry.mjs classify` (được phép dùng) chứa sẵn tên nhân vật trong bảng tên; mình chỉ dùng vai/nguyên tố/hình dạng của nó,
  danh tính lấy từ casting lock.

## Giả thuyết cần Team Local gọi mô hình thật để quyết

- Hướng chảy thật của asset 102 (ngang hay dọc) và có nên dùng nó làm "tia nước" hay không.
- Lời dẫn ở b27.3/b27.4 có đòi bỏ Kisame khỏi khung (trận khác "ở phía bên kia") hay không.
- Tư thế chọn khi recast (giữ tư thế kết ấn của ảnh bị thay hay đổi sang đứng nghiêm) có đọc tự nhiên không.
- Mức chạm mép mặt của cầu lửa lớn trong cận cảnh có được chấp nhận như "đe dọa" hay là lỗi che mặt.
