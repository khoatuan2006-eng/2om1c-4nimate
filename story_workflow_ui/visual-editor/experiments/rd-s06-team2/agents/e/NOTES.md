# Agent E: ghi chú (chi phí, giới hạn, tái lập)

## Cấu trúc

| file | vai trò |
|---|---|
| `lexicon.mjs` | **đầu vào thủ công khai báo**: từ vựng lời dẫn tiếng Việt → pha/phần tử/điểm phát/mục tiêu, 1 bí danh tên (tên tiếng Trung của asset ↔ tên trong lời dẫn). Không có cut id, toạ độ, frame. ~20 phút. |
| `plan.mjs` | MỘT kế hoạch hành động theo cut, mỗi yêu cầu có `provenance` (mệnh đề lời dẫn + khung frame). Từ tư thế/mặt lấy từ `asset-name-translations.txt` của Studio. |
| `studio.mjs` | đường B: take3 ↔ tài liệu Studio (adapter `buildScene`), ánh xạ ngược (kể cả layer đã `replace-asset`), lệnh `transform`. |
| `execute.mjs`, `passes.mjs` | thực thi kế hoạch bằng `applyAuthoringOperations`; vòng đọc → sửa tối thiểu → kiểm → rollback trên `compileFrameIR` (qua `geometry.frameElements`) và mặt nạ alpha. |
| `dsl-path.mjs` | đường A: hạ cùng kế hoạch thành direction DSL, chạy `expandStagedDirection` thật, lập bảng ý đồ → trường DSL. Không ghi timeline. |
| `solve.mjs` | `AGENT`, `solve(input, opts)`; `opts.ablate` = neo khai báo của DSL, không đọc/kiểm/rollback. |
| `e.test.mjs` | 9 test (~40 s, không chụp ảnh). |

Timeline nộp: **đường B (thao tác Studio)**. Đường A chỉ để so sánh (nằm trong `log.json` → `extra.dsl`).

## So sánh hai đường thực thi (cùng một kế hoạch)

| ý đồ trong kế hoạch | đường A: DSL | đường B: thao tác Studio |
|---|---|---|
| ai hành động (đúng người) | `on` + `act` — được nhận | `replace-asset` (13 lệnh ở E2) |
| điểm phát = miệng | `props[].attach.point: "mouth"` — **bị từ chối**: "phải thuộc hand/hand2/eye/eye2/head/chest" (b24.4 cả hai nguồn, b27.1/b27.2 E2) | `transform` tính từ miệng thật (phần mặt của asset) đọc trên IR |
| đầu phát (không phải tâm) ở điểm neo | **không có trường**: `attach.pivot` chỉ `center|bottom`; `dx/dy` là toạ độ tay | đuôi luồng từ mặt nạ alpha / trục khai báo trong tên asset |
| hướng cầu lửa (đầu sáng đi trước) | **không có trường**: `PROP_KEYS` không có `rotate` (ACTOR_KEYS thì có) | `transform` rotation từ trục mặt nạ |
| luồng gắn miệng VÀ vươn/di chuyển | **bị từ chối**: "prop có attach không dùng motion/path" | khóa hình tại from và to-1 |
| giữ toạ độ V3, sửa tối thiểu | **mất**: blocking theo slot, compiler đặt lại mọi người | sửa đúng layer cần sửa |
| dời hiệu ứng Studio (shockwave/khói) | `slashWave`, `particles` có ở cấp cut | **không có thao tác** cho `scene.effects` → sửa trực tiếp, ghi `fx-move` |

Ví dụ tối thiểu DSL không diễn đạt được:
`{"props":[{"id":"s0","prop":"p92","attach":{"who":"naruto1","point":"mouth"}}]}` (point),
`{"attach":{"who":"kisame1","point":"head","pivot":"tip"}}` (pivot), `{"props":[{"id":"b93","prop":"p93","at":"center","rotate":-137}]}` (rotate),
`{"props":[{"id":"s0","prop":"p102","attach":{"who":"kisame1","point":"head"},"motion":"drift"}]}` (attach + motion).

Dữ liệu biên dịch: mọi kiểm tra của vòng lõi đo trên `compileFrameIR` của chính Studio (ma trận layer, phần mặt,
mặt nạ alpha). Ảnh thật: `scratch/rd-s06-team2/results/{v3,e,e-ablate}/<SRC>/frames/*.jpg`; bảng so sánh tôi ghép ở
`scratch/rd-s06-team2/agents/e/sheets/` (`r1-E2.jpg`: V3 | chính | ablation ở 785, 876, 210; `final-C3.jpg`).
Tôi **không** dựng được tài liệu Studio từ đường A bằng `compilePlan`: compiler cần catalog Studio có nhóm pose/face
(PSD), bảng asset ở đây chỉ có ảnh đã ghép sẵn; nên ảnh của đường A không có. Ablation dùng đúng mô hình neo của DSL
(`resolveAnchor` 'head') làm đại diện cho hình học mà DSL cho phép.

## Chi phí (lần chạy cuối, `metrics.json`)

| | wall | CPU Node | RSS đỉnh | ảnh mới trong solve | cache hit |
|---|---|---|---|---|---|
| C3 chính | 1,9 s | 2,3 s | 243 MB | 0 | 0 |
| E2 chính | 1,9 s | 2,3 s | 411 MB | 0 | 0 |
| C3 ablation | 1,9 s | 2,2 s | 244 MB | 0 | 0 |
| E2 ablation | 2,0 s | 2,3 s | 381 MB | 0 | 0 |

Solver không chụp ảnh (vòng kiểm dùng IR, không dùng ảnh). Ảnh phụ khi phát triển: 6 ảnh (owner `e-dev`, vòng 0).
Ảnh duyệt 52/nguồn do runner chụp (owner `review-e*`). Thủ công: 1 bảng từ vựng (~20 phút), 0 sửa tay theo cut.
Lệnh Studio đã thử (gồm cả phương án bị vòng kiểm loại, mỗi phương án là một lô `transform`): C3 18 `transform` +
2 `fx-move` (áp dụng: 2 cut); E2 13 `replace-asset` + 18 `transform` (áp dụng: 13 đổi người, 3 luồng, 3 cầu lửa).
Rollback cả cut: 0 lần ở bản cuối; luồng E2 b24.4 layer 3 không sửa vì cổng "đã đạt" (khoảng cách 0,11–0,14 mặt).

## Cut chưa giải

- C3 b27.1: nước chỉ vẽ bằng FX cyan (C3 không được dùng 101–104): FXV/S1count/T1 UNKNOWN còn nguyên. Giới hạn tài
  nguyên, không phải lỗi thực thi.
- C3 b25.1: kế hoạch đòi 2 phân thân (lời "Hỏa Độn" tiếp chủ ngữ) nhưng cut chỉ có nền + cầu lửa; tôi không thêm layer.
- E2 b27.1/b27.2: `S1behind` + `S1count` theo bộ chấm (xem HYPOTHESIS); ảnh cho thấy nước bắt đầu ở miệng Kisame,
  nhưng dải nước dày phủ một phần mặt Kisame (che có thật, nhỏ hơn ngưỡng 0,35 của tôi).

## Giới hạn trung thực

- Trích kế hoạch bằng luật từ vựng + chia thời gian mệnh đề theo số ký tự. Câu khác cấu trúc (không có "miệng", chủ
  ngữ ẩn xa) sẽ sai; cần Team Local gọi model thật để: (1) gán chủ ngữ/người phát khi lời dẫn không nêu tên, (2) chọn
  tư thế/mặt theo cảm xúc, (3) quyết định có nên thêm nhân vật khi cut thiếu (C3 b25.1).
- Đổi người theo "vết" (cùng bên, cùng hướng mặt, cut liền nhau): ở E2 Kisame được kéo cả vào b24.x và b27.3–b27.4 (trong
  sương). Hợp lời dẫn (câu mở đầu nói với Kisame) nhưng là suy luận.
- Hướng "nhìn" gốc của sprite không có trong dữ liệu, nên khi không có mục tiêu tôi giữ hướng hiện tại.
- Phần "đọc" là hình học IR, không phải ảnh; FX của Studio (aura, khói) không đo che mặt.

## Lỗi tìm thấy ở phần dùng chung (không sửa, chỉ báo)

- `s06-evaluation/adapter.mjs buildScene` chép `document.beats` của template với `layerIds` trỏ tới layer template đã
  bị thay → `validateDocument` (mọi thao tác Studio) ném "layerIds phải trỏ tới layer có thật". Không ảnh hưởng ảnh hay
  chấm, nhưng chặn toàn bộ đường thao tác Studio. Test `e.test.mjs` #3 tái hiện.
- Lệnh trong BRIEF `node --test visual-editor/experiments/rd-s06-team2/agents/<id>/` không chạy trên Node 22
  (MODULE_NOT_FOUND với thư mục). Dùng glob: `node --test visual-editor/experiments/rd-s06-team2/agents/e/*.test.mjs`.

## Tái lập từ đầu (từ `story_workflow_ui/`)

```
node --test visual-editor/experiments/rd-s06-team2/agents/e/*.test.mjs
node visual-editor/experiments/rd-s06-team2/leader/run.mjs --agent e --source all
node visual-editor/experiments/rd-s06-team2/leader/run.mjs --agent e --source all --ablate
```
