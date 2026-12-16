# INTEGRATION — chỗ nối với Team Local và các file dùng chung

Team Cloud **không sửa** file nào ngoài thư mục này. Mọi thay đổi ở file dùng chung dưới đây là **đề xuất** để Khoa
hoặc Team Local quyết định. Các module ở đây chỉ *import* code có sẵn.

## 1. Code có sẵn được dùng lại (chỉ import)

| Module có sẵn | Dùng để |
|---|---|
| `pipeline/direction-dsl.mjs` (`expandStagedDirection`, `isDslStage`) | đọc direction DSL thành plan, đúng như runtime |
| `pipeline/shot-recipes.mjs` (`expandRecipes`) | mở recipe (melee_knockback, projectile_throw…) trước khi đọc |
| `scene-compiler/beats.mjs` (`expandBeatCuts`) | tách beat thành cut như compiler |
| `pipeline/rule-guards.mjs` (`walkStage`, `MIN_ACTOR_GAP_PX`, `PROJECTILE_BODY_HALF_RATIO`) | vị trí từng người đầu/cuối mỗi cut, chiều cao hình; tầm với để tính "chạm" |
| `scene-compiler/constants.mjs`, `fx-presets.mjs`, `ontology/index.mjs`, `pose-anchors.mjs` | danh sách motion, emote, particle, mood, lighting, điểm neo đạo cụ |
| `pipeline/dsl-spec.mjs` (`ACT_FIELDS`, `DSL_CUT_FIELDS`) | trường hợp lệ cho gợi ý sửa |
| `agent-runtime/director-response.mjs` (`checkDirectionPatches`) | áp PATCH của vòng sửa, cùng định dạng runtime |
| `evals/director-bench-cases.mjs` | casting eval và các ca DB02/DB03/DB05 dùng nguyên văn |
| `evals/labeled/naruto-hac-hoa__ep08__S01.json` | casting, timing, câu truyện và plan đã duyệt của EP08-S01 |

`stage4-direct.mjs` (brief) và `director-bench.mjs` cần `zod`/`sharp` nên không chạy được ở môi trường không có
`node_modules`; module này tránh chúng.

## 2. Hợp đồng dữ liệu hình (Team Local → Team Cloud)

Tầng hình chỉ dùng dữ liệu đo trên khung hình. JSON khai báo không bao giờ là bằng chứng hình: không có dữ liệu thì
trạng thái hình là `UNVERIFIED`, không bao giờ `COVERED`.

```json
{
  "schemaVersion": 1,
  "sceneId": "S01",
  "observations": [
    { "beatId": "b2", "cutId": 1, "frame": 360,
      "subjects": ["tsunade", "narutoCoat"],
      "kind": "distance", "value": 0.104, "unit": "frame_width",
      "source": "geometry", "evidence": "bbox thân, khung 360" }
  ]
}
```

- `kind`: `distance` (số), `contact` (bool), `facing` (bool, subjects[0] quay về subjects[1]), `presence` (bool),
  `pose` / `face` (tên trong palette), `prop_holder` (subjects = [prop, người], bool), `speech` (bool: bong bóng của người này hiện).
- `unit`: `frame_width` (khoảng cách / bề ngang khung), `px` (pixel sân khấu 1920), `body_height` (khoảng cách / chiều cao
  thân trung bình — đơn vị layer-audit dùng), `bool`, `name`.
- `source`: ai đo (`geometry`, `vision-model`, `human`, `staging-loop/...`). Bắt buộc, để biết một số đo đến từ đâu.
- `frame` và `cutId` không bắt buộc nhưng nên có: `approach` cần ít nhất 2 số đo `distance` theo thứ tự frame.

Ngưỡng ở tầng hình: chạm ≤ 0.45h hoặc ≤ 0.129 khung (248/1920); "tới trước mặt" ≤ 1.2h hoặc ≤ 0.1875 khung (360/1920).
Ngưỡng theo khung **chưa tính zoom camera**: Local nên gửi `body_height` khi có, vì nó không phụ thuộc cỡ cảnh.

### Adapter cho staging-loop (đã viết, `adaptObservations`)

Đọc thẳng `report.json` mà `staging-loop/cli.mjs` ghi (nhánh `claude/staging-loop-tavern`, chỉ đọc qua `git show`):

- mỗi `relations[]` loại `contact` / `faces` của beat → một observation `contact` / `facing`, `value` = check đó **không**
  nằm trong `before.failed` (hoặc `after.failed`); `near` / `apart` bị bỏ vì tự nó không nói hành động nào.
- `which: 'before'` (mặc định) = vị trí đọc từ khung đã render (`source: staging-loop/positions-read-from-render`);
  `which: 'after'` = đề xuất của solver, **chưa render** (`source: staging-loop/solver-proposal`), kèm `distance` theo
  `body_height` từ `placements`. Không được dùng `after` như bằng chứng hình của bản đang chạy.

### Local cần hỗ trợ để tầng hình có ý nghĩa

1. Số đo theo **cut và frame** (hiện report là theo beat), nhất là frame cuối của cut có hành động chạm.
2. `contact` thật giữa tay và phần thân đích (cổ áo) — hiện CONTACT là khoảng cách thân + cùng mặt sàn.
3. `facing` đo từ sprite đã lật (`flip`), không chỉ từ JSON.
4. `prop_holder`: đạo cụ đang nằm ở tay ai (cho give/hold/cởi áo).
5. Ghi `source` thật: render đo hay solver đề xuất.

## 3. Đề xuất cho file dùng chung (chưa làm, cần người quyết)

| File | Đề xuất | Lý do |
|---|---|---|
| `pipeline/stage4-direct.mjs` (`renderBrief`) | Thêm (sau cờ) mục "Hành động phải thấy" từ `renderDirectorContext(buildDirectorContext(intents, castingLock))`, thay checklist 1a hiện chỉ tách câu | 1a không có ai làm, làm với ai, thứ tự, cách dựng bằng thứ có thật. Context EP08-S01: 2151 ký tự. Cần đo brief hiện tại trước/sau ở môi trường có `zod` |
| `agent-runtime/orchestrator.mjs` | Sau compile: `auditDirection` → lỗi `owner: director` vào vòng sửa qua `buildRepairRequest` + `renderRepairPrompt`; `applyRepairPatch` + `compareRepair` sau mỗi vòng; lỗi resource/engine vào `openGapRequest` như `routeDefects` đang làm với reviewer | Hiện vòng sửa không biết hành động nào thiếu; `defect-routing` chỉ chuyển sang asset khi lỗi pose *lặp lại sau một lần sửa* |
| `evals/director-bench.mjs` | Thêm cột riêng "hành động bắt buộc thể hiện n/d" cho ca có file intents, **không** cộng vào điểm | EP08-S01 plan đã duyệt được 90/100 trong khi thiếu 6/18 hành động bắt buộc |
| `evals/director-bench-cases.mjs` | Gắn `fixtures/ep08-s01.intents.json` vào ca `label-ep08-S01` | để cột trên có dữ liệu |
| `pipeline/dsl-spec.mjs`, `direction-dsl.mjs` | (a) `move: {who: {toward: "target", gap: 200}}` — đi tới người, compiler tính x; (b) gắn tay vào thân người khác (`attach: {who, point: "hand", to: {who, point: "chest"}}`) cho túm/đẩy; (c) chuyển đạo cụ giữa hai người trong một cut (give); (d) ghi rõ nghĩa `motion.distance` của run: bắt đầu 0.35·distance phía sau `at`, kết thúc 0.65·distance phía trước | (d) chính Team Cloud viết gold sai vì hiểu `distance` là quãng tới đích; audit bắt được |
| `pipeline/rule-guards.mjs` | [C11] (hai người cùng tầng < 160px) miễn cho cặp có intent `requiresContact`; [A5]/[B5] hiện đạt khi có *bất kỳ* motion/emote/đạo cụ trong beat | C11 cảnh báo đúng thứ truyện yêu cầu (túm cổ áo); A5/B5 không nói hành động nào đã được dựng |
| Tài sản (Team Local / Khoa) | pose túm/nắm (grab), ngồi (sit), kéo khoá (unzip) cho tsunade/narutoCoat; đạo cụ khăn (towel) | EP08-S01: 3/18 hành động bắt buộc bị chặn vì thiếu tài nguyên, không phải lỗi đạo diễn |

## 4. Chạy với DeepSeek thật (việc của Local)

1. Trích intent: `extractIntents({ sceneId, quotes, castingLock, model })` với `model = async ({instructions, schema, input}) => <gọi DeepSeek, JSON mode>`. Kết quả được kiểm như file gán tay (người, hành động, câu trích phải nguyên văn). Nên cho người duyệt intent trước khi chấm.
2. Chấm direction model viết: `cli.mjs --audit <direction> --intents <intents> --labeled <labeled>`.
3. Vòng sửa: `buildRepairRequest(audit)` → `renderRepairPrompt(req)` → model trả `{patches:[…]}` → `applyRepairPatch(direction, payload, req)` → audit lại → `compareRepair(...)`. Dừng khi `stop` khác null; tối đa 2 vòng.
4. Tầng hình: `adaptObservations(report, { which: 'before' })` rồi truyền vào `--observations`.
