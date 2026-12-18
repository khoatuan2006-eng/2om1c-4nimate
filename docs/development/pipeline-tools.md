# Công cụ phát triển và đánh giá pipeline

Tra cứu theo nhu cầu trong `story_workflow_ui`. Các ví dụ provider, benchmark và sửa lỗi nằm ngoài quy trình IDE mặc định.

### QA camera tự động (Chặng 5)

Báo cáo QA đọc document đã biên dịch và cảnh báo hai lỗi người xem thấy ngay: **zoom lặp** (cut sau lại đẩy/kéo đúng chiều từ cùng mốc như cut trước trong cùng bối cảnh) và **layer trượt** (nhân vật/đạo cụ có độ sâu khác nền khi camera chạy). Cách sửa: `"flatCamera": true`, hoặc để camera `off` ở cut đó.

### Luật sáng tạo trong Auto-Guard

`pipeline/rule-guards.mjs` kiểm các luật đo được của thẻ luật `creative-memory/STYLE-HANDBOOK.md`; mỗi cảnh báo mang mã luật: `[E3]` chữ Trung trong hình (lỗi chặn), `[B4]` thiếu hook, `[C1]` solo làm nhân vật biến mất, `[C2]` cả bối cảnh một cỡ cảnh, `[C3]` vật đổi cỡ giữa các cut, `[C4]` đạo cụ lơ lửng cạnh người (dùng `prop.attach`), `[C5]` vật lớn bị lắc, `[D2]` zoom lặp, `[D3]` thiếu `flatCamera`, `[D4]` lạm dụng chuyển động lặp, `[E1]` phủ hiệu ứng quá nhiều cut. Thêm 8 luật đọc từ ontology (`ontologyRuleChecks`): `[B5]` câu có phản ứng (gật/lắc/run/thở dài…) mà cut không diễn, `[B7]` điểm cắt lệch khỏi chỗ ngắt câu, `[C7]` bàn/quầy đè lên người (z), `[E2]` hiệu ứng mạnh trên câu không có hành động mạnh, `[E4]` bong bóng thoại trên lời dẫn hoặc tên người nói trong bong bóng, `[E5]` titleCard kiểu ồn ào giữa cảnh, `[E7]` chữ kiểu HUD/UI, `[F1]` asset sinh tự động chưa duyệt. Mức nghiêm trọng lấy từ `ontology/rules.json`. CLI Chặng 4 in đủ nội dung từng lỗi/cảnh báo, và gửi cho LLM dạng có cấu trúc `{code, path, message, fix}`. Luật mới đo được: thêm vào `rule-guards.mjs`, khai báo `checks` trong `ontology/rules.json`, kèm 1 mutant trong `evals/golden-scenes.mjs`.

## Công cụ Giai đoạn 2 — Hệ miễn dịch & Giảm ma sát

### 1. Theo dõi Metrics & Tín hiệu Detach (`pipeline/metrics.mjs`)

- Chặng 4 (`stage4_guard`, `stage4_apply`, `scene_detached` khi `409`) và Chặng 5 (`stage5_review`, `scene_detached`) tự động ghi sự kiện vào `preproduction/<series>/metrics.jsonl`.
- Xem tổng hợp theo series/tập và danh sách luật/lỗi lặp lại (>= 3 lần) cần nâng cấp thành rule mặc định:
  ```powershell
  node visual-editor/pipeline/metrics.mjs --series=naruto-hac-hoa [--episode=ep07] [--threshold=3] [--json]
  ```

### 2. Bộ kiểm chuẩn Golden Eval (`evals/run-eval.mjs`)

- Chạy bộ 5 cảnh chuẩn + 15 ca lỗi âm tính (`golden-scenes.mjs`) để kiểm tra hồi quy mỗi khi sửa `rule-guards.mjs`, `scene-plan.mjs` hoặc `SKILL.md`:
  ```powershell
  node visual-editor/evals/run-eval.mjs [--out=eval-latest.json] [--compare=eval-prev.json]
  node visual-editor/evals/run-eval.mjs --series=naruto-hac-hoa --episode=ep07
  ```

### 3. Gợi ý điểm neo tay tự động (`pose-anchor-cli.mjs --suggest`)

- Tự ước lượng tọa độ `head`, `eye`, `eye2`, `chest`, `hand`, `hand2` từ silhouette PNG và vẽ tâm chữ thập lên ảnh lưới 50px để kiểm nhanh trước khi lưu bằng `--set`:
  ```powershell
  node visual-editor/pose-anchor-cli.mjs --asset=鸣人中期 --pose=举起拳头 --suggest --grid=out.png
  ```

### 4. Cổng yêu cầu tài nguyên bổ sung (`pipeline/asset-request.mjs`, Luật A2)

- Chuẩn hóa 3 loại tài nguyên tĩnh hợp lệ (`sprite-overlay`, `prop-png`, `background-empty`); chặn cứng gọi provider nếu phiếu chưa được người dùng `--approve` (`A2_UNAPPROVED`):
  ```powershell
  node visual-editor/pipeline/asset-request.mjs --series=naruto-hac-hoa --episode=ep07 --create --id=req-01 --scene=S03 --kind=prop-png --target=frogWallet --desc="Ví cóc xanh mở miệng"
  node visual-editor/pipeline/asset-request.mjs --series=naruto-hac-hoa --episode=ep07 --approve=req-01
  node visual-editor/pipeline/asset-request.mjs --series=naruto-hac-hoa --episode=ep07 --fulfill=req-01
  ```

## Công cụ Giai đoạn 3 — Agent Core Runtime độc lập (`agent-runtime/`)

- **Kiểm tra sức khỏe môi trường (`agent:doctor`)**:
  ```powershell
  npm.cmd run agent:doctor
  ```
- **Agent Runtime** lưu trạng thái theo cảnh trong `agent-run.json`. Chạy `--next` để xem cảnh đang chờ và lệnh tiếp theo. Sau khi duyệt beat toàn tập, mỗi cảnh có bước duyệt tài nguyên riêng và dừng tại bước người dùng kiểm tra cảnh. Với model trả phí cần chủ động bật `--real-api`. Trần riêng của cảnh là `--max-scene-calls`, trần tổng là `--max-calls` và `--max-cost`. Không tự export.
  ```powershell
  npm.cmd run agent:run -- --series=naruto-hac-hoa --episode=ep07 --next
  ```
- **Bộ nhớ liên tập & Knowledge RAG 3 tầng (`agent:rag`)**: lập chỉ mục vào `preproduction/<series>/memory.sqlite` (SQLite FTS5 bỏ dấu + khe Hybrid Embedding) gồm: **Tầng 1 Continuity** (trạng thái trang phục/đạo cụ/sự kiện liên tập + `series-bible.json`), **Tầng 2 Creative** (`feedback.json` + 8 thủ pháp `jianbiqiji-craft.json` + 6 lỗi kỵ `anti-patterns.json` + cut vàng `gold-snippets.json` + các cảnh đã dựng tốt), và **Tầng 3 Capability** (camera, animation, FX, kho âm thanh gắn từ điển Foley tiếng Việt `foley-vi-tags.json` và tự lọc bỏ `forbiddenSfx`, plugin tương lai). Khi `memory.sqlite` tồn tại, `stage4-direct.mjs --brief` tự động tiêm top gợi ý vào các mục `2d`, `2e`, `2f` (chặn leak tập tương lai bằng `beforeEpisode`) và tiêm đường cong cảm xúc cả tập (`episode-arc.json` qua `--arc`) vào mục `1c`:
  ```powershell
  npm.cmd run agent:rag -- --series=naruto-hac-hoa --index
  npm.cmd run agent:rag -- --series=naruto-hac-hoa --query="đập bàn đặt chén trà" --tier=capability --limit=5
  npm.cmd run agent:rag -- --series=naruto-hac-hoa --save-gold --episode=ep07 --scene=S01 --beat=b1 --cut=0 --title="Mở cảnh mưa" --why="Gợi không khí nặng trĩu ngay 3s đầu"
  node visual-editor/pipeline/stage4-direct.mjs --series=naruto-hac-hoa --episode=ep07 --arc
  ```

## Công cụ Giai đoạn 4 — Ontology & nâng cấp harness

- **Ontology (`ontology/`, `agent:ontology`)**: nguồn duy nhất cho từ vựng và quan hệ. Ontology dựng từ các nguồn đã có (constants của compiler, fx/audio presets, foley tags, semantic-registry, nhãn VI/EN/ZH, storyboard patterns, craft cards) cộng `ontology/rules.json` (36 mã luật A1–F3 với `severity`, `measurability` và `checks`). Brief §3/§3b, RAG tầng Capability, validate (gợi ý "ý bạn là …?"), rubric của reviewer và MCP `studio_ontology_query` đều đọc từ đây. `--check` báo lệch giữa các nguồn:
  ```powershell
  npm.cmd run agent:ontology -- --check
  npm.cmd run agent:ontology -- --query=motion:nod
  npm.cmd run agent:ontology -- --export=ontology-graph.json
  ```
- **Brief gọn**: phần hướng dẫn tĩnh đi vào system prompt (ổn định nên được cache prefix); phần động bị cắt theo ngân sách ~6k token (thứ tự cắt `2f → 2d → 2e → 4 → 2b`), số liệu ghi vào metric `stage4_brief`. Validate thu đủ mọi lỗi (`validatePlanAll`) thay vì dừng ở lỗi đầu.
- **World State — liên tục giữa các cảnh** (`world-state.mjs`, luật W1–W5 trong handbook và `ontology/rules.json`): trạng thái cuối cảnh trước (ai có mặt, vị trí, hướng nhìn, đạo cụ đang cầm, chỗ đứng sau bàn) được gấp từ các cảnh đã đạo diễn liền trước. Brief có mục `§2g`; guard Chặng 4 báo W1/W2/W5 là lỗi, W3/W4 là cảnh báo; nhân vật đã ra khỏi khung không bị tính là nhảy trục. Guard đối chiếu cảnh đang xử lý với trạng thái từ các cảnh trước. Xem báo cáo (chỉ đọc): `node visual-editor/pipeline/stage4-direct.mjs --series=<s> --episode=<e> --world`; bỏ qua bằng `--no-world`.
- **Structured outputs** (`agent-runtime/output-schemas.mjs`): mỗi cảnh có một JSON Schema sinh từ ontology (shot, angle, camera, motion, slot, sfx, bgm, ambience) cộng casting lock (alias cast, bối cảnh, đạo cụ) và đúng danh sách beat ref. Gemini nhận qua `responseJsonSchema`, OpenAI qua `json_schema`; vòng sửa dùng schema PATCH. Reviewer có schema đóng hoàn toàn, chạy strict trên OpenAI. pose/face để chuỗi tự do vì palette chỉ là tập con. Nếu API từ chối schema (HTTP 400), provider tự gửi lại một lần không schema và tắt schema cho lượt đó; tắt hẳn bằng `--no-structured`. Guard, validate và QA hình vẫn chạy như cũ.
- **RAG**: feedback của người dùng vào được quota craft; thẻ luật `rule-card` được index; truy vấn mở rộng bằng alias/nhãn của cast và bối cảnh. Embedding cắm được, **mặc định tắt** (`--embed` + `GEMINI_API_KEY`).
- **Vòng kiểm chứng**: orchestrator chụp ảnh từng cut (`--every-cut`), `pipeline/pixel-checks.mjs` bắt khung trống/quá tối/quá sáng/gần trùng nhau mà không render thêm; reviewer nhận checklist đánh số, rubric luật đo từ khung hình và lỗi validate của lượt trước. Đo độ tin của reviewer so với nhãn người: `npm.cmd run agent:review-agreement -- --agent=<review.json> --human=<labels.json>`.
- **Ngân sách & provider**: `reserve → settle` chống vượt trần khi chạy song song; tính token cache và token suy nghĩ; bảng giá ở `agent-runtime/model-rates.json`; retry 429/5xx có `Retry-After`, timeout; key Gemini gửi qua header. Trần trên CLI luôn thắng trần đã lưu khi resume.
- **Điều phối**: lỗi một cảnh chỉ đánh `failed` cảnh đó; hết ngân sách thì lượt chạy chuyển `paused-budget` kèm `nextCommand`. Nhật ký `agent-events.jsonl` ghi từng vòng của từng cảnh:
  ```powershell
  ```
- **Tài nguyên bổ sung**: `asset-request.mjs --import=<id> --file=<png>` kiểm alpha/kích thước theo loại, ghi sha256 và nguồn gốc; `--upload` gửi lên `/api/supplements/:projectId` (chỉ loopback). Provider tạo ảnh cắm được nhưng **mặc định tắt** (`DOYIN_IMAGE_PROVIDER=1`) và vẫn qua cổng A2.
- **Đề xuất luật từ metrics**: `metrics.mjs --propose` ghi `creative-memory/proposals/<ngày>.json`; không tự sửa handbook.
- **Kiểm toàn bộ một lệnh**: `npm.cmd run agent:check` (ontology → golden eval → agent eval → toàn bộ test).

## Công cụ Giai đoạn 5 — Recipe, nhãn tay, tự chủ có điều kiện

| Phần | File | Việc làm |
|---|---|---|
| Sửa bố cục nhóm C | `pipeline/layout-fixer.mjs` | Sửa tất định C1/C3/C5/C7/C9. `assertNeverHides` chặn mọi thay đổi làm mất, mờ hay ẩn nhân vật (C1 dùng focus + lockedStage, không dùng solo). |
| Shot Recipes | `pipeline/shot-recipes.mjs` | 12 recipe có tham số (`establishing`, `table_dialogue`, `sharingan_reveal`, `genjutsu_trap`, `action_substitute`, `flashback_cut`…). Beat viết `{"recipe":"table_dialogue","with":{…}}` và được bung ra trước khi compose. Brief có thực đơn recipe; `scene_brief` gợi ý recipe. |
| Nhãn tay | `evals/labels.mjs` (`npm run agent:labels`) | Các lệnh `--init=S02`, `--snapshot`, `--triage`, `--regress [--propose]`, `--trust`. File nhãn có thêm `reviewMinutes`. |
| Thoại / chuyển động / tài nguyên | `pipeline/dialogue-checks.mjs`, `pixel-checks.mjs` (D1 static-motion), `asset-gaps.mjs` | E4 kiểm bong bóng cắt chữ, thiếu câu, hiện quá ngắn. Cut khai báo chuyển động mà ảnh đầu và cuối gần như giống nhau thì báo D1. Cùng một pose/prop thiếu 2 lần thì mở yêu cầu A2. |
| Vòng agent IDE (không API) | `agent-runtime/ide-workflow.mjs`; MCP `scene_next_step`, `scene_apply`, `scene_review_submit`, `scene_label`; CLI `agent:run -- --next` | Đường chính khi không có API. Cursor theo cảnh đọc từ file. Apply có guard và lưu document cho detach mining. Agent tự soát và được định tuyến lỗi; lời người duyệt được chốt vào bộ hồi quy. Model trả phí chỉ chạy khi có `--real-api`. Chi tiết ở SCRIPT-PLANS.md. |
| Định tuyến lỗi | `agent-runtime/defect-routing.mjs` | Mỗi lỗi chuyển cho director, story, asset hoặc human. Vòng tệ hơn thì quay về vòng tốt nhất (`round-reverted`). `trust-policy.json` quyết định luật nào được tự sửa. |
| Báo cáo tập | `evals/episode-report.mjs` (`npm run agent:episode-report`) | Tỉ lệ đạt ngay vòng 1, số vòng, $/cảnh, mức dùng recipe, A2, nhãn tay, số phút duyệt/cảnh. Ghi ra `06-episode-report.md`. |
| Bubble solver | `scene-compiler/bubble-solver.mjs` | Bước cuối của luật C6: dời bong bóng ra khỏi mặt và khỏi bong bóng đang hiện cùng lúc. Không bao giờ dời nhân vật. |
| Đồng bộ theo từ | `pipeline/word-timing.mjs`, `scripts/align-words.py` | `cutAtWords`, `faceSteps[].atWord`, `impact.atWord`… được neo vào từ được đọc. Tham số `--align` dùng faster-whisper với `local_files_only`, **không tự tải model**. Mốc nào không khớp thì báo lỗi B7, không đoán. |
| Checkpoint + watchdog | `agent-runtime/orchestrator.mjs` | `stepTimeoutMs` (mặc định 15 phút) áp cho mỗi lần gọi LLM, apply và chụp. Cảnh treo thì `failed` kèm checkpoint; chạy `--retry-failed` với cùng direction sẽ tiếp từ `applied` mà không gọi lại director. |
| Detach Diff Mining | `pipeline/detach-mining.mjs` | Sau khi apply, đọc lại tài liệu đã biên dịch (chỉ GET). Khi gặp 409 detached, lưu cặp AI/người sửa vào `creative-memory/detach-pairs/`. |

**Chưa làm:** render cache theo cut bằng FFmpeg. Theo luật A1, việc này cần bạn cho phép render hoặc export rõ ràng.
