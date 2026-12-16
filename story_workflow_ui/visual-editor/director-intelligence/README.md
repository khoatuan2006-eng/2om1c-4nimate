# Director Intelligence — đánh giá ngữ nghĩa cho direction

Module offline kiểm tra một direction có **thật sự thể hiện các hành động trong truyện** hay không, chứ không chỉ
compile sạch. Không gọi model trả phí, không mở Studio, SQLite hay media. Mọi file của Team Cloud nằm trong thư mục này.

## Chạy (từ `story_workflow_ui/`)

```bash
node visual-editor/director-intelligence/cli.mjs --bench
node --test "visual-editor/director-intelligence/tests/*.test.mjs"
```

Trên Windows (cmd hoặc PowerShell) dùng đúng hai lệnh trên; giữ dấu ngoặc kép quanh mẫu `*.test.mjs` để Node 22 tự
mở rộng mẫu (cmd không tự làm việc này).

Kiểm một direction bất kỳ:

```bash
node visual-editor/director-intelligence/cli.mjs --audit <direction.json> \
  --intents visual-editor/director-intelligence/fixtures/ep08-s01.intents.json \
  --labeled visual-editor/evals/labeled/naruto-hac-hoa__ep08__S01.json \
  [--observations <observations.json | report.json của staging-loop>] [--json]
node visual-editor/director-intelligence/cli.mjs --context <intents.json> --labeled <labeled.json>
```

## Các mảnh

| File | Việc |
|---|---|
| `contracts.mjs` | Trạng thái, mã lỗi S01–S10, kiểm intent document, hợp đồng observation và adapter (kể cả report.json của staging-loop) |
| `action-intent.mjs` | Từ vựng hành động đóng, JSON schema + lời dặn ngắn cho model trích intent, `extractIntents` với model tiêm vào |
| `capabilities.mjs` | Năng lực thật của cảnh: pose/mặt trong palette (gắn nhãn theo chữ Hán), đạo cụ trong casting, trường DSL, preset |
| `direction-view.mjs` | Đọc direction qua compiler có sẵn (DSL → plan, recipe, `expandBeatCuts`, `walkStage`) thành từng cut: ai ở đâu, tư thế, mặt, hướng, đạo cụ |
| `action-coverage.mjs` | Từng intent: COVERED / PARTIAL / MISSING / BLOCKED / UNVERIFIED / NOT_APPLICABLE ở tầng direction và tầng hình, tách riêng |
| `semantic-audit.mjs` | Biến coverage thành lỗi S01–S10 có chủ sở hữu (director/engine/resource/review) và gợi ý chỉ từ thứ có thật |
| `repair-feedback.mjs` | Yêu cầu sửa có phạm vi beat, giữ casting/timing, nhận PATCH của runtime, bắt hồi quy, dừng khi không tiến triển, tối đa 2 vòng |
| `director-context.mjs` | Context gọn theo beat cho đạo diễn (cần làm gì, làm bằng gì, giới hạn) và đo kích thước |
| `semantic-bench.mjs`, `cli.mjs` | Semantic Bench offline với số đo tách riêng, có tử/mẫu |
| `fixtures/` | Intent EP08-S01 gán tay, direction gold viết tay, cách đọc tay plan đã duyệt, các ca nhỏ và mutant |

Xem `INTEGRATION.md` cho chỗ nối với Team Local và các file dùng chung, `REPORT.md` cho kết quả và giới hạn.
