# Lộ trình hoàn thiện các engine của Scene Compiler

> Tài liệu kế hoạch, không phải quy trình bắt buộc. Quy trình dựng video vẫn bắt đầu từ `video-system/RESUME.md`.
> Ngày lập: 2026-12-11. Mốc xuất phát: `compilePlan` vừa được tách thành các engine trong `scene-compiler/`, và snapshot giữ nguyên 51/51 cảnh thật.

## 0. Mục tiêu và nguyên tắc

**Mục tiêu:** agent (Claude Code, Codex, Antigravity hoặc API) chỉ cần nói *ý đồ đạo diễn*. Compiler phải tự ra một khung hình đúng ngữ pháp điện ảnh, liền mạch giữa các cut và các cảnh, với chi phí model thấp nhất và tốc độ cao nhất.

**Nguyên tắc cho mọi việc trong lộ trình**

1. **Mỗi engine một hợp đồng.** Đầu vào và đầu ra viết rõ, không engine nào sửa ngầm kết quả của engine khác.
2. **Không đổi đầu ra khi không được duyệt.** Mọi thay đổi phải qua `compiler-snapshot.mjs --check`. Nếu đầu ra cố ý đổi thì phải:
   - liệt kê những cảnh bị đổi,
   - duyệt **từng cảnh một**,
   - rồi mới `--capture` lại.
3. **Không làm mờ, mờ dần hay ẩn nhân vật phụ** để tạo tiêu điểm. Tiêu điểm là việc của camera, bố cục và ánh sáng. Vết thương, máu và đồ cầm tay luôn là layer con (Attachment).
4. **Bố trí bối cảnh liền mạch theo thời gian.** Cảnh mới bắt đầu từ bố trí cuối của cùng bối cảnh. Muốn dời thì khai báo rõ.
5. **Tất định.** Cùng plan, catalog và registry thì cùng đầu ra. Không dùng `Math.random` hay thời gian thực trong compiler.
6. **Ưu tiên luật trong compiler hơn gọi model.** Thứ gì đo được bằng hình học hoặc thời gian thì compiler tự giải. Model chỉ quyết định ý đồ.

## 1. Hiện trạng (sau khi tách)

| Engine | File | Đã có | Điểm yếu chính |
|---|---|---|---|
| Context | `context.mjs` | Stage theo bối cảnh, chia cut, nhóm cut theo nền, trạng thái sân khấu | Trạng thái chỉ sống trong một cảnh; `world-state.mjs` (cấp tập) chưa nối vào compiler |
| Staging / Placement | `staging.mjs`, `placement.mjs` | Diễn viên mang sang cut sau, `keep`, slot, hành lang đi được, `resolveBlocking` (gap 175) | Chỉ giải trục x; độ sâu chỉ có near/mid/far; chưa có luật 180° |
| Camera | `camera.mjs` | Preset, góc reverse/ots/hero-low/dutch, `lockedFraming`, `limitCameraCut`, keyframe và rung camera | Khung hình giải theo từng cut riêng lẻ, chưa có ngữ pháp cỡ cảnh (WS→MS→CU), chưa khớp hướng nhìn |
| Acting | `acting.mjs` | Kích thước, hướng nhìn, faceSteps, nói theo khoảng lời, vào/ra, rung | Nói chỉ là preset `talk`, không theo âm vị; faceSteps đặt theo `atRatio` chứ không theo thời điểm của từ |
| Motion | `motions.mjs` | 26 preset diễn viên, 6 preset đạo cụ | Preset cứng, không ghép chuỗi (đi → dừng → quay), chưa có đường đi |
| Dialogue / Bubble | `dialogue.mjs`, `bubble-solver.mjs` | Chia câu đọc được, khớp thời gian với lời đọc, đặt bubble theo hành lang trống, C6 né mặt và bubble khác | Chuỗi heuristic dài; **sửa ngược `emote.side` trong `effects`**; chưa có thứ tự đọc giữa nhiều người nói |
| Attachment | `attachment.mjs` | Điểm neo theo pose, layer con theo từng đoạn pose, màu theo người cầm, gắn cha-con | **Điểm neo chỉ đọc trên pose đầu** (faceSteps đổi pose thì vật cầm lệch); chưa gắn vào đạo cụ; điểm neo ước lượng còn nhiều |
| Props | `props.mjs` | Đạo cụ mang sang cut sau, z so với diễn viên, cắt thân dưới sau bàn | **`clipBehindProps` xóa ngược contactShadow trong `polish`**; chưa có kích thước rộng thật (`cp.w`) |
| FX | `fx.mjs` | 32 hiệu ứng cấp cut chạy theo danh sách `CUT_FX`, FX theo nhân vật, FX từ catalog | Giá trị z rải rác; không có giới hạn mật độ FX; FX và SFX tách rời |
| Polish | `polish.mjs` | Ambient grade + chiều sâu không khí, bóng dưới chân, thở, nảy khi đổi pose | Thông số thở/nảy cố định, không theo cảm xúc |
| Layering | `layering.mjs` | Nghiêng, ẩn layer phụ, motion keys, parallax/flatCamera, gắn cha-con | Ổn |
| Timing | `timing-resolver.mjs` | Khóa thời gian theo TTS, cue | Cut chia theo `ratio`, chưa bám nhịp nhạc; chưa có J/L cut |
| Audio | `audio.mjs` | BGM, SFX, ambience, ducking | Chưa tự sinh SFX từ hành động/FX; chưa chuẩn hóa độ lớn (LUFS) |
| Validate | `validate.mjs` | Schema đầy đủ, gợi ý tên gần đúng | Ổn |
| Guard / QA | `pipeline/rule-guards.mjs` | Các luật Auto-Guard (creative-memory + ontology) chạy trên **plan**, trước khi compile | Chưa có QA trên **khung hình đã compile** (che mặt, nhân vật ra ngoài khung, bubble đè chữ…) |
| Renderer | Remotion, `fast-preview.mjs`, `canvas-renderer/` | 3 renderer, có đo parity | Phụ thuộc API nội bộ của Remotion; parity chưa phủ đủ mọi FX |

## 1b. Kiến trúc compiler: các tầng IR, pass, phiên bản

Compiler **tự xây**, không dùng MLIR, StableHLO hay Protobuf. Đây là quyết định có chủ đích: ba công nghệ đó là hạ tầng C++ cho compiler tensor/ML, đưa vào một compiler cảnh 2D viết bằng JavaScript thì tốn kém mà không được gì thêm. Dự án **mượn kiến trúc** của chúng:

| Học từ | Mượn ý gì | Ở đâu trong lộ trình |
|---|---|---|
| MLIR | IR nhiều tầng, mỗi tầng có verifier riêng; biến đổi bằng chuỗi pass; in IR sau từng pass (`-mlir-print-ir-after`) | Bảng tầng dưới đây, P0.1, P0.6 |
| StableHLO | IR là hợp đồng công khai, có phiên bản, có migration và luật tương thích ngược | P0.7 |
| Protobuf | Một schema dùng chung cho nhiều ngôn ngữ | **Hoãn.** Chỉ làm khi có thành phần không viết bằng JS đọc IR (renderer Rust, mô hình Python). Bước nhẹ hơn: sinh JSON Schema từ zod/khóa của validator |

**Các tầng IR.** Tầng cao là ý đồ, tầng thấp là pixel. Mỗi tầng phải có validator riêng và có thể dump ra JSON.

| Tầng | Tên | Nội dung | Trạng thái hiện tại | Validator |
|---|---|---|---|---|
| L0 | Direction DSL | Ý đồ đạo diễn, recipe (`pipeline/direction-dsl.mjs`, `shot-recipes.mjs`) | Có | Guard + schema đầu ra của agent |
| L1 | Scene Plan | Beat, cut, cast, FX khai báo (`PLAN_VERSION`) | Có | `validate.mjs` |
| L2 | Stage IR | Trạng thái sân khấu đã giải theo từng cut: vị trí, khung camera, pose, attachment, bubble | Có, xuất sidecar và dùng để kiểm tra chồng lấn | `validateStageIR` |
| L3 | Document | Layer, keyframe, parent, effects, polish, panels (authoring ops → `applyAuthoringOperations`) | Có | `validateDocument` |
| L4 | FrameIR | Lệnh vẽ phẳng cho từng khung (`canvas-renderer/frame-ir.mjs`) | Có | Parity với Remotion |

Luật giữa các tầng:
- Pass chỉ đọc tầng của mình và tầng ngay trên.
- Agent sửa ở tầng cao nhất có thể (L0/L1); không ai sửa tay L3/L4.
- Khi gỡ lỗi, đọc tầng thấp nhất cần thiết. Ví dụ: "ai đứng đâu" đọc L2, không render.

## 2. Lộ trình theo giai đoạn

Mỗi mục có **Việc**, **Xong khi** (đo được) và **Đổi đầu ra?** (có thì phải duyệt từng cảnh).

### P0. Nền móng (làm trước, không đổi đầu ra)

**P0.1 Stage IR: trạng thái sân khấu theo từng cut**
- Việc: sau Staging, Camera và Acting, mỗi cut ghi một bản IR thuần dữ liệu: `{cut, camera:{a,b}, actors:[{who,x,y,h,z,flipX,pose,face,depth}], props:[…], attachments:[…], bubbles:[…]}`. Các engine phía sau đọc IR thay vì đọc biến chung.
- Xuất IR ra `source.stageIR` (hoặc file sidecar) để agent đọc được và có thể diff giữa hai lần sửa.
- Xong khi: snapshot vẫn 51/51; agent trả lời được "ai đứng đâu ở cut 3" mà không phải render.
- Đổi đầu ra? Không (nếu là sidecar). Có, nếu ghi vào `source`.

**P0.2 Bỏ chỗ engine này sửa ngầm kết quả của engine kia**
- `dialogue.mjs` đang sửa `emote.side` trong `effects`. Đổi thành: Dialogue trả về `bubbleSideByLayer`, còn FX đọc giá trị đó khi emit (emote phải emit sau bubble, hoặc có một bước resolve chung).
- `props.mjs` (`clipBehindProps`) đang xóa contactShadow trong `polish`. Đổi thành: Props tính `clippedLayers` trước, rồi Polish không phát bóng cho các layer đó.
- Xong khi: không còn `splice` hay gán lại vào mảng đầu ra của engine khác; snapshot giữ 51/51.

**P0.3 Bảng z-layer tập trung**
- Gom mọi hằng z (80, 90, 92, 95–120, 150, 152, 8000…28000) vào `constants.mjs` thành `Z.BACKDROP`, `Z.ACTOR_BASE`, `Z.FX_DOF`, `Z.FLASH`…
- Xong khi: `grep` không còn số z lẻ trong `fx.mjs`, `acting.mjs`, `props.mjs`.

**P0.4 Test hợp đồng cho từng engine**
- Mỗi engine có một test nhỏ, đầu vào là ngữ cảnh tối giản (không cần catalog). Ví dụ:
  - `angleFraming` với hai người đối diện,
  - `placeBubble` khi người nói sát mép,
  - `attachPoint` khi lật ngang.
- Cùng lúc, mở rộng fixture snapshot cho đủ mọi FX: thêm cảnh tổng hợp cho eyeCut, reactionCorner, swarm, mangaPanels, focusRack.
- Xong khi: mọi nhánh trong `CUT_FX` có ít nhất một fixture.

**P0.5 Compile tăng dần (incremental), để nhanh và rẻ**
- Băm (hash) đầu vào của từng cut: plan của cut + trạng thái sân khấu khi vào cut. Cut nào không đổi thì dùng lại lệnh và IR cũ; renderer chỉ render lại khung của cut đổi.
- Xong khi: sửa một cut trong cảnh 10 cut thì chỉ compile/render lại cut đó (đo thời gian trước và sau).

**P0.6 Pass manager (học từ MLIR)**
- Việc: một module nhỏ (`scene-compiler/passes.mjs`, khoảng 100 dòng). Mỗi pass được khai báo:
  ```js
  { name: 'camera', level: 'cut', reads: ['staging'], writes: ['camSpan', 'view'], run: cutCamera }
  ```
  `compileCut` chỉ còn duyệt danh sách pass, không gọi tay từng hàm.
- Pass manager kiểm thứ tự: pass nào đọc trường chưa có pass nào ghi thì báo lỗi ngay khi nạp module.
- Thêm cờ cho CLI và MCP:
  - `--dump-after=<pass>`: ghi ngữ cảnh cut (L2) sau pass đó ra JSON,
  - `--only-cut=<beat.cut>`: chỉ compile một cut,
  - `--time-passes`: in thời gian của từng pass.
- Đây cũng là chỗ để cắm P0.5: pass manager biết `reads`/`writes` nên biết cut nào cần chạy lại.
- Xong khi: snapshot vẫn 51/51; `--dump-after=camera` cho ra khung camera của mọi cut mà không cần render; thêm một FX mới không phải sửa `scene-plan.mjs`.
- Đổi đầu ra? Không.

**P0.7 Phiên bản và migration cho IR (học từ StableHLO)**
- Việc:
  - Mỗi tầng IR có hằng phiên bản riêng: `PLAN_VERSION` (đã có), `STAGE_IR_VERSION`, `DOCUMENT_VERSION`, `FRAME_IR_VERSION`.
  - Mỗi lần đổi cấu trúc plan có một hàm `migrate[v → v+1]` thuần dữ liệu, kèm test.
  - Luật tương thích ghi trong tài liệu: **plan cũ luôn compile được**, bằng cách migrate rồi compile. Trường bị bỏ thì có cảnh báo trước ít nhất một phiên bản rồi mới xóa.
  - Snapshot ghi cả phiên bản lúc capture. `--check` trên fixture của phiên bản cũ phải qua migrate rồi cho cùng đầu ra.
- Xong khi: có ít nhất một migration thật (v1 → v2) chạy qua toàn bộ fixture; `validate.mjs` báo rõ "plan v1, đã nâng lên v2" thay vì lỗi schema.
- Đổi đầu ra? Không, với plan cùng phiên bản.

#### Cách kiểm tra P0 đã triển khai

- **P0.1–P0.4.** Studio xuất Stage IR v1. Kiểm tra chồng lấn đọc hình học từ Stage IR. Bộ test hợp đồng có fixture cho 32/32 nhánh `CUT_FX`.
- **Snapshot `stageContinuity`.** Ba fixture tổng hợp khóa cảnh báo chồng lấn và độ rộng sprite theo pose, che chân và clip sau đạo cụ, cùng mức giới hạn camera giữa các cut. Các fixture chạy với catalog tổng hợp trong `scene-compiler-continuity.test.mjs`.
- **P0.5.** Cache trong Studio tái sử dụng lệnh và IR theo đầu vào cùng trạng thái trước cut. Preview Tier‑1 tái sử dụng PNG khi khung giữ nguyên. Bài thử sửa camera độc lập trong 10 cut chạy lại một cut và dựng lại một trong 10 khung mẫu.
- **P0.6.** `passes.mjs` kiểm tra phụ thuộc ngay khi nạp. CLI ghi `passes.json`. Trên MCP, tool `scene_plan_preview` nhận `passOptions: { dumpAfter: "camera", onlyCut: "b2.1", timePasses: true }` và trả báo cáo trực tiếp. Chế độ một cut dựng lại trạng thái từ các cut đi trước khi cần, rồi dừng ở cut được chọn.
- **P0.7.** Scene Plan v2 dùng `captions: { style, hidden }`. Plan v1 được nâng trong bộ nhớ từ `captionStyle` và `hideSubtitles` trước khi biên dịch. Hai tên cũ vẫn được chấp nhận trong v2 và sinh cảnh báo. Các lần thay đổi cấu trúc tiếp theo cần migration thuần dữ liệu cho từng phiên bản. Bản ghi nguồn giữ schema và định danh của plan gửi vào để fixture cũ so được đúng digest. Snapshot mới ghi phiên bản plan trong từng fixture và phiên bản IR trong metadata của lần capture.

```text
node visual-editor/scene-plan-cli.mjs plan.json --out=./probe --dump-after=camera --only-cut=b2.1 --time-passes
node visual-editor/compiler-snapshot.mjs --check
```

### P1. Hoàn thiện engine hiện có

**P1.1 Attachment theo từng pose**
- Đọc điểm neo trên **từng** đoạn pose của người cầm, không chỉ đoạn đầu. Mỗi layer con có placement riêng.
- Thêm: gắn vào đạo cụ (`attach:{prop, point}`), một vật có nhiều điểm neo (ví dụ gậy cầm hai tay), độ phủ hiệu chỉnh (báo pose nào của nhân vật nào còn dùng điểm ước lượng).
- Xong khi: đổi pose giữa cut thì vật cầm vẫn nằm trong tay (kiểm bằng ảnh từng đoạn pose).
- Đổi đầu ra? **Có**, với cảnh vừa đổi pose vừa cầm vật. Phải duyệt từng cảnh.

**P1.2 Placement 2D có độ sâu**
- Giải vị trí theo (x, độ sâu), không chỉ x. Người ở xa thì nhỏ hơn và đứng cao hơn trên nền, có hành lang đi theo độ sâu.
- Thêm luật bố cục: quy tắc một phần ba, chừa khoảng trống phía nhân vật nhìn (lead room), không để đầu trùng mép khung.
- Xong khi: guard `stagingChecks` không còn cảnh báo chồng người trên tập fixture.

**P1.3 Camera có ngữ pháp**
- Theo cỡ cảnh trong một cảnh: mở bằng toàn cảnh, rồi trung cảnh, rồi cận cảnh lúc cao trào. Cảnh báo khi nhảy hai bậc trở lên mà không có lý do.
- Khớp hướng nhìn trong cặp reverse/OTS: người A nhìn phải thì cut ngược người B nhìn trái.
- Gom phần rung camera thành lớp riêng thay vì nướng thẳng vào keyframe.
- Xong khi: guard mới báo được nhảy cỡ cảnh và lệch hướng nhìn; snapshot chỉ đổi ở cảnh có sửa.

**P1.4 Bubble: thứ tự đọc và giữ vị trí**
- Nhiều người nói cùng lúc thì bubble đọc theo thứ tự trái → phải, trên → dưới, đúng thứ tự lời thoại.
- Cùng người nói qua nhiều cut thì bubble giữ cùng phía màn hình.
- Thay chuỗi heuristic bằng một solver chấm điểm ứng viên (gần miệng, không che mặt, không che chữ khác, đúng thứ tự đọc).
- Xong khi: ảnh khung trên các cảnh nhiều người nói không còn bubble đọc ngược thứ tự.

**P1.5 Motion có thể ghép chuỗi**
- Một diễn viên có `motion: [{type:'walk-in-left', frames:20}, {type:'stop'}, {type:'nod', at:30}]`. Vị trí cuối của bước trước là vị trí đầu của bước sau.
- Thêm đường đi (`path`) cho đạo cụ bay và nhân vật lao tới.

**P1.6 FX có ngân sách**
- Mỗi cut có giới hạn số FX đè toàn màn hình. Khi vượt thì guard cảnh báo, không tự tắt FX.
- FX gắn sẵn SFX mặc định (impact → tiếng va, flash → tiếng chớp) nhưng tắt được.

### P2. Engine mới cốt lõi

**P2.1 Continuity Engine: liên tục giữa cut và giữa cảnh**
- Nối `world-state.mjs` (cấp tập) vào compiler. Cảnh mới đọc bố trí cuối của cùng bối cảnh: ai đứng đâu, đạo cụ nào còn, vết thương nào còn.
- Gồm: luật 180° (giữ trục hành động), hướng di chuyển trên màn hình (chạy trái → phải thì cut sau vẫn trái → phải), liên tục về trang phục, đạo cụ và vết thương.
- Xong khi: guard báo vượt trục, đổi hướng di chuyển và mất vết thương; cảnh có `persistStage` giữa hai cảnh không bị nhảy vị trí.

**P2.2 Layout Solver: một bộ giải cho mọi thứ trên màn hình**
- Mọi phần tử chiếm chỗ trên màn hình được giải cùng một lượt bằng ràng buộc (vật nào không được đè vật nào, độ ưu tiên): mặt nhân vật, bubble, phụ đề, popText, sfxText, titleCard, reactionCorner, mangaPanel, vùng an toàn của nền tảng.
- Bubble solver C6 hiện tại trở thành một trường hợp của solver này.
- Xong khi: QA khung hình (P3.1) không còn lỗi "chữ đè mặt" hay "chữ đè chữ" trên fixture.

**P2.3 Rhythm / Edit Engine: nhịp dựng**
- Chia độ dài cut theo nhịp: theo lưới beat của BGM, theo dấu câu của lời đọc, có độ dài tối thiểu và tối đa theo cỡ cảnh.
- Hỗ trợ J-cut và L-cut (tiếng đi trước hoặc sau hình), cắt trên hành động.
- Xong khi: `ratio` của cut có thể để `auto`; cảnh báo cut > 90f giảm trên tập fixture.

**P2.4 Sound Design Engine**
- Tự sinh lớp SFX và foley từ hành động (bước chân theo motion walk, tiếng va theo impact/hitstop) và từ FX.
- Chuẩn hóa độ lớn cả tập (mục tiêu ~-14 LUFS cho nền tảng video ngắn), ducking theo từng câu thoại.
- Xong khi: một cảnh không khai báo SFX nào vẫn có foley cơ bản; độ lớn giữa các cảnh lệch không quá ±1 LU.

### P3. Chuyên nghiệp

**P3.1 QA trên khung hình đã compile (Critic Engine)**
- Chạy trên Stage IR và FrameIR, không cần model. Kiểm:
  - mặt bị che,
  - nhân vật ra ngoài khung,
  - bubble đè mặt hoặc đè chữ,
  - nhảy camera,
  - layer con mất cha,
  - khung trống quá lâu.
- Kết quả trả về là lỗi có cấu trúc (giống `structured-errors.mjs`) để agent tự sửa.
- Chỉ những ca còn nghi ngờ mới chụp ảnh cho VLM xem, để bớt số ảnh phải xem.
- Xong khi: các lỗi mà người duyệt đã gắn nhãn trên ep09 bị bắt tự động ≥ 80%.

**P3.2 Performance Engine: diễn xuất khuôn mặt**
- Khẩu hình theo âm vị lấy từ thời gian TTS (nếu bộ mặt có miệng mở/đóng), chớp mắt tự nhiên, hướng nhìn theo người nói.
- `faceSteps` đặt theo thời điểm của từ (`atWord`), không chỉ `atRatio`.

**P3.3 Color Script / Lighting Engine**
- Bảng màu theo cảnh và theo tập (giờ trong ngày, tâm trạng), chuyển màu mượt giữa các cảnh, giữ màu giống nhau giữa các cut cùng cảnh.
- Phát triển tiếp `ambientGrade` thành LUT theo bối cảnh.

**P3.4 Reframe Engine: nhiều tỉ lệ khung hình**
- Từ cùng một sân khấu (`lockedStage`), sinh khung 9:16 và 1:1 bằng cách giải lại camera theo mục tiêu (người nói, hành động), giống ý tưởng AutoFlip. Bubble và chữ giải lại bằng Layout Solver.
- Xong khi: một cảnh 16:9 xuất được bản 9:16 mà không phải viết lại plan.

**P3.5 Typography Engine**
- Một hệ kiểu chữ chung cho phụ đề, bubble, popText, sfxText và titleCard: font, cỡ theo độ phân giải, chặn chữ CJK, ngắt dòng tiếng Việt đúng.

### P4. Renderer và hạ tầng

- **Giảm phụ thuộc Remotion:** đưa canvas FrameIR lên làm renderer chính cho preview và QA; Remotion chỉ dùng xuất bản cuối. Bỏ import `@remotion/renderer/dist/*`.
- **Parity:** `renderer-parity.mjs` phủ mọi FX trong `CUT_FX`, có ngưỡng sai khác cho từng FX.
- **Đo đạc:** mỗi lần compile ghi thời gian theo engine, để biết engine nào chậm.

## 3. Thứ tự đề xuất

```
P0.1 Stage IR ─┬─> P0.2 Bỏ sửa ngầm ─> P0.3 Bảng z ─> P0.4 Test hợp đồng
               ├─> P0.6 Pass manager ─> P0.5 Incremental compile
               ├─> P0.7 Phiên bản + migration (trước khi đổi cấu trúc plan lần đầu)
               │
               ├─> P1.1 Attachment theo pose (cần duyệt từng cảnh)
               ├─> P2.1 Continuity  ─> P1.3 Camera có ngữ pháp
               ├─> P2.2 Layout Solver ─> P1.4 Bubble ─> P3.5 Typography ─> P3.4 Reframe
               └─> P3.1 QA khung hình (dùng IR, giảm ảnh phải xem)
P2.3 Rhythm ─> P2.4 Sound Design ─> P3.2 Performance
```

Lý do:
- Stage IR là đầu vào chung của Continuity, Layout Solver, QA và Reframe. Làm nó trước thì các engine sau không phải đọc lại biến trong compiler.
- Sơ đồ đặt pass manager trước incremental compile theo thiết kế. Trong code hiện tại, P0.5 đã dùng hash đầu vào và trạng thái đi vào cut. P0.6 bổ sung thứ tự pass và công cụ kiểm tra trên cùng đường biên dịch.
- P0.7 phải xong **trước** mục đầu tiên đổi cấu trúc plan (P1.1 thêm `attach.prop`, P1.5 đổi `motion` thành mảng, P2.3 thêm `ratio: 'auto'`). Nếu không, plan cũ trong `preproduction/` sẽ hỏng.

## 4. Cách làm một mục

1. Đọc mục, viết test hợp đồng cho engine đó trước.
2. Sửa code. Chạy `node visual-editor/compiler-snapshot.mjs --check`.
3. Nếu đầu ra không được phép đổi: phải giữ 51/51.
4. Nếu đầu ra cố ý đổi: chạy `--dump=<dir>`, diff với bản trước, liệt kê cảnh đổi, xem ảnh từng cảnh, chờ duyệt **từng cảnh**, rồi mới `--capture`.
5. Chạy `npm run agent:check`. Không được thêm lỗi so với danh sách lỗi đã biết.
