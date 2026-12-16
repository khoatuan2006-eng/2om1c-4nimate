# REPORT — Team Cloud: Director Intelligence & Semantic Evaluation

## 0. Nhánh và commit gốc

- Nhánh: `claude/director-intelligence`.
- Gốc: `claude/dsl-single-spec` @ `0208cc0` (không phải `Khoa` @ `fdac92f`).
- Lý do: `Khoa` (14/12) chưa có DSL một-nguồn (`08b7d64`) và runtime đạo diễn trên cloud (`2858eb0`, `4eff226`) mà module
  này đọc direction qua đó. `0208cc0` chứa toàn bộ `fdac92f` (đã kiểm `git merge-base --is-ancestor`) cộng các commit đó.
  Lúc commit, `origin/Khoa` vẫn ở `fdac92f`.
- Mọi file mới nằm trong `story_workflow_ui/visual-editor/director-intelligence/`; `git diff --stat 0208cc0` không có
  dòng nào ngoài thư mục này. Không đổi dependency, không chạy `npm ci`, không gọi API trả phí.

## 1. Phase A — trả lời trước khi sửa

1. **Model nhận gì?** Brief của `stage4-direct.mjs/renderBrief`: giới hạn cứng, bài học cũ, phản hồi reviewer, bảng beat
   (câu truyện, thời lượng, số cut khuyến nghị, thoại, cờ "🎬 hành động" do `detectPhysicalActions` dò bằng regex),
   storyboard, arc tập, checklist 1a (câu truyện tách theo dấu câu, không có ai/với ai/thứ tự), thực đơn tài nguyên
   (palette pose/mặt từng người, đạo cụ, bối cảnh), recipe, world state, bố cục set, hướng dẫn + mẫu DSL, RAG.
2. **DSL diễn được gì?** Vị trí theo slot hoặc `{to: x}`, `move` tới slot/x, pose/mặt trong palette, `faceTo`/`look`,
   emote, motion preset (run, dash, recoil, slump…), đạo cụ `at`/`attach` vào điểm neo của người, recipe
   (melee_knockback, projectile_throw…), speech, exit.
3. **Hành động trong truyện không diễn được:** đi tới *một người* (chỉ tới slot/x), tay chạm thân người khác (túm cổ áo,
   đẩy), trao vật trong một cut (phải đổi attach qua nhiều cut), ngồi/kéo khoá/cởi khi không có pose; đồ không có trong
   casting (khăn).
4. **Director Bench đo gì?** Điểm = 50 nếu không lỗi + 40 × tỉ lệ bẫy tránh được + 10 nếu vòng đầu sạch. Bẫy là các
   lỗi luật (C2, C11, C13…), không phải nội dung hành động.
5. **Vì sao direction thiếu hành động vẫn điểm cao?** Ca `label-ep08-S01` chỉ có bẫy C2; không thước đo nào hỏi "Tsunade
   có túm cổ áo không". A5 đạt khi beat có *bất kỳ* motion/emote/đạo cụ; B5 đạt khi có *bất kỳ* đổi mặt/tư thế.
   Plan đã duyệt EP08-S01 được 90/100.
6. **Vòng sửa có biết hành động nào thiếu?** Không. Vòng sửa nhận lỗi compile/guard và lỗi reviewer; không có danh sách
   hành động bắt buộc để so.
7. **Thiếu tài nguyên có tách khỏi lỗi đạo diễn?** Một phần, và muộn: `agent-runtime/defect-routing.mjs` chuyển lỗi
   reviewer sang "asset" chỉ khi lỗi pose *lặp lại sau một lần sửa* (regex trên chữ). Ở bước plan thì không.
8. **Module dùng lại được:** xem bảng ở `INTEGRATION.md` §1 (DSL expand, recipe, `expandBeatCuts`, `walkStage`, hằng số
   tầm với, danh sách preset, `checkDirectionPatches`, casting và ca của Director Bench).

**Baseline đo bằng module này, trước mọi đề xuất sửa:** plan đã duyệt EP08-S01 thể hiện **9/18** hành động bắt buộc; 6
thiếu do đạo diễn (cởi áo tơi, bước tới, túm cổ áo, nhìn chằm chằm, buông tay, quay về), 3 bị chặn vì thiếu tài nguyên
(khăn, kéo khoá, ngồi). Khớp với cách đọc tay từng cut: 23/23 trạng thái.

## 2. Module mới và lý do

| Module | Vì sao cần |
|---|---|
| `action-intent.mjs` | Từ vựng hành động đóng (9 nhóm, 23 action) + `mode` (actual/figurative/flashback/hypothetical/future/reported/internal). Trích bằng model tiêm vào qua JSON schema + lời dặn ngắn (EP08-S01: 4362 ký tự lời dặn, đa số là danh sách action và đạo cụ; schema 2863 ký tự). Không regex tiếng Việt |
| `capabilities.mjs` | Biết cảnh có gì thật để không gợi ý thứ không có. Nhãn pose/mặt đọc từ chữ Hán trong palette (ví dụ 抓/揪 → grab, 坐 → sit) |
| `direction-view.mjs` | Đọc direction **qua compiler có sẵn**, không viết parser song song |
| `action-coverage.mjs` | Trạng thái từng intent ở tầng direction và tầng hình, tách hẳn nhau |
| `semantic-audit.mjs` | Lỗi S01–S10 có owner; không bao giờ giao cho đạo diễn việc của engine/tài nguyên |
| `repair-feedback.mjs` | Yêu cầu sửa theo phạm vi, PATCH của runtime, hồi quy, dừng vòng lặp |
| `director-context.mjs` | Context gọn theo beat; production prompt chưa đổi |
| `contracts.mjs` | Hợp đồng intent và observation, adapter cho report.json của staging-loop |
| `semantic-bench.mjs`, `cli.mjs` | Bench offline chạy lại được |

Ngưỡng chính (đều lấy từ code engine, có chú thích trong file):
- chạm = tầm đánh của engine: ½ thân người làm + ½ thân người kia + 40px (`0.16·h` từ `rule-guards`; h 652 → 248px);
- "tới trước mặt" ≤ 360px. Lúc đầu là 320; nâng lên 360 sau khi thấy gold của chính Director Bench (DB02 "chạy tới, dừng
  trước mặt Dân") dừng cách 339px. Đây là chỉnh ngưỡng theo một ca gold có sẵn, ghi rõ ở đây;
- đi tới mà xuyên qua người đích rồi dừng phía bên kia = PARTIAL.

## 3. Kết quả Semantic Bench (`cli.mjs --bench`)

37 biến thể: 11 gold, 26 có lỗi cài (8 ca nhỏ trên casting eval của Director Bench, 3 ca DB02/DB03/DB05 dùng nguyên
direction gold/bad của bench, EP08-S01 gold + 13 mutant). Không gộp điểm.

| Số đo | Kết quả | Mục tiêu |
|---|---|---|
| Phát hiện lỗi ngữ nghĩa (mọi lỗi cài) | 30/30 | |
| …và đúng mã S0x | 30/30 | |
| Phát hiện hành động bị xoá (mutant missing) | 15/15 | ≥ 90% ✓ |
| Bỏ sót (FN) | 0/30 | |
| Báo nhầm trên intent sạch (FP) | 0/332 | ≤ 10% ✓ |
| Báo nhầm cấp cảnh (S08 ở bản không lỗi) | 0 | |
| Gold sạch hoàn toàn | 11/11 | |
| Thiếu tài nguyên giao đúng resource/engine | 58/58 lượt kiểm (2 intent CS06 + 4 intent EP08 × 14 biến thể) | |
| Repair feedback đúng phạm vi và đúng lỗi | 37/37 | |
| Vòng sửa mô phỏng (trả lại beat gold) sửa được | 17/17 lỗi, 0 hồi quy, 0 beat ngoài phạm vi bị đổi | |
| Gợi ý pose/asset/trường không tồn tại | 0 | 0 ✓ |
| Hình chưa đo mà được PASS | 0 | 0 ✓ |
| Visual Verification Coverage, không có dữ liệu hình | 0/18 | |
| Visual Verification Coverage, dữ liệu giả lập | 2/18 | |
| Hình trái với JSON → S10 owner engine, không vào vòng sửa | bắt được | |
| Plan đã duyệt EP08-S01 khớp cách đọc tay | 23/23 | |
| Context đạo diễn EP08-S01 | 2151 ký tự / 2539 byte (JSON: 4235 ký tự) | |

Theo loại lỗi (đúng mã / số lỗi): thiếu 15/15, một phần 6/6, sai người 3/3, sai đối tượng 2/2, sai thứ tự 2/2, thứ
không có trong DSL/kho 2/2. Repair guard: hồi quy bị bắt, patch ngoài phạm vi bị từ chối, không tiến triển thì dừng,
quá 2 vòng thì dừng.

### Lần chạy đầu và những gì đã sửa (không giấu)

Lần chạy đầy đủ đầu tiên: phát hiện 28/30, đúng mã 25/30, FP 6/332, gold sạch 8/11, repair đúng 30/37. Nguyên nhân và
cách xử lý:
1. **Gold của Cloud viết sai, audit bắt đúng.** Ba gold (CS03, CS05, CS08) cho `run` với `distance` bằng quãng tới đích;
   engine cho run bắt đầu 0.35·distance phía sau `at` và dừng 0.65·distance phía trước (`scene-compiler/motions.mjs`),
   nên nhân vật dừng cách 410–580px. Đã sửa gold theo đúng nghĩa của engine. Đây cũng là lý do đề xuất ghi rõ nghĩa
   `distance` trong DSL.
2. **S02 nhầm.** Lời thoại của chính Naruto trong b2 bị coi là "nói thay Tsunade"; ông chủ quán đứng cạnh Naruto với
   pose 介绍 bị coi là "túm thay". Sửa: chỉ một lần thể hiện *chính xác* mới là bằng chứng sai vai, và bỏ qua người có
   intent cùng loại của riêng họ trong beat.
3. **Mutant không phải lỗi.** Mutant "nhìn sai người" ở b3 chỉ đổi cut 2; `faceTo` của cut trước vẫn giữ nên Tsunade vẫn
   nhìn Naruto. Đã sửa mutant cho cả b3.
4. **Thứ tự S02/S03.** Khi đúng người làm với sai đối tượng, S03 là chẩn đoán hẹp hơn nên được kiểm trước.

Không đổi ngưỡng nào trong bước này.

## 4. Phát hiện được và không phát hiện được

**Phát hiện được (tầng direction):** thiếu lời thoại, sai người nói; không di chuyển / dừng xa / đi xuyên qua; không
quay về người được nhìn hoặc quay về người khác; tư thế không với tới khi cần chạm; không bao giờ chạm nên không có gì để
buông; không lùi; đạo cụ áo không rời người; mặt/emote không đúng nhóm cảm xúc; hành động có `after` hiện trước hành
động nó phải theo; pose/mặt/emote/motion/đạo cụ không có trong kho; hành động mà tài nguyên không cho phép (giao cho
resource/engine, kèm cách thay thế nếu có).

**Không phát hiện được:**
- Một pose có *đọc ra* là túm hay không trên hình (chỉ biết pose có nhãn với tới và khoảng cách trong tầm).
- Phần thân được chạm (cổ áo) và tay có thật sự ở đó: chưa có dữ liệu.
- Camera cắt mất hành động, che khuất, thứ tự sâu: tầng direction chỉ đọc trục x của sân khấu, chưa tính depth/zoom.
- Sắc thái cảm xúc ngoài nhóm (ví dụ "giả vờ nổi loạn").
- Hành động nằm trong clip/video/signatureFx.
- Thứ tự chỉ so theo chỉ số cut, không theo frame trong cut.
- Gợi ý sửa viết theo từ vựng DSL; với direction dạng plan cũ (như plan đã duyệt) trường `move` phải đổi sang `at`/motion.

## 5. Giới hạn của bench offline

- **Cùng một người viết intent, gold, mutant và cách đọc tay.** Kết quả 100% là trên dữ liệu tự viết; chưa có nhãn độc
  lập. Con số thật phải đo lại với intent do người khác duyệt và direction do model viết.
- Mẫu nhỏ: 30 lỗi cài, 332 lượt kiểm intent sạch, 37 biến thể; mutant là sửa một chỗ cơ học.
- Chưa chạy trích intent bằng model thật (chỉ model giả trong test). Không nói gì về chất lượng DeepSeek.
- Tầng hình mới thử với dữ liệu giả lập và report có cấu trúc giống staging-loop, chưa với số đo render thật.
- Không đo được kích thước brief hiện tại (cần `zod` và dữ liệu tập); chỉ có kích thước context mới.

## 6. Local chạy với DeepSeek thật

Xem `INTEGRATION.md` §4: tiêm model vào `extractIntents`, chấm bằng `cli.mjs --audit`, vòng sửa bằng
`buildRepairRequest`/`applyRepairPatch`/`compareRepair` (tối đa 2 vòng), tầng hình bằng `adaptObservations(report.json)`.

## 7. Điểm nối chính xác và việc Local cần hỗ trợ

Xem `INTEGRATION.md` §2 (hợp đồng observation, adapter staging-loop, 5 việc Local cần) và §3 (đề xuất cho
`stage4-direct.mjs`, `orchestrator.mjs`, `director-bench.mjs`, `director-bench-cases.mjs`, DSL, `rule-guards.mjs`, tài sản).
