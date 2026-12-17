# Tra cứu lệnh theo chặng

Chạy tại `story_workflow_ui`. Ví dụ EP07 minh họa cú pháp. Dùng [hướng dẫn vận hành](../../story_workflow_ui/visual-editor/pipeline/README.md) để xác định cảnh và quyền duyệt trước khi chạy lệnh ghi.

```
preproduction/<series>/
  series-casting.json          ← nhân vật/bối cảnh/đạo cụ đã khóa ở các tập trước (tự kế thừa)
  series-bible.json            ← (tùy chọn) luật riêng của series: propKeywords, audioPolicy, forbiddenSfx, characterRules, rules
  <nguồn>.txt                  ← truyện gốc (các đoạn cách nhau một dòng trống)
  <episode>/
    pipeline.json              ← (tùy chọn) {"projectId":"…","voiceId":"…","speed":1.5,"padFrames":10}
    story-beats.json  01-beats-review.md                       Chặng 1
    audio-hints.json
    scenes/<sceneId>/casting-draft.json  casting-lock.json  02-asset-approval-board.md  Chặng 2
    scenes/<sceneId>.resources.json  scenes/<sceneId>.resources.md
    scenes/<sceneId>.resource-gate.md  .resource-gate.json  .resource-decisions.json   Chặng 2.5
    scenes/<sceneId>/timing-lock.json  03-timing-report.md    Chặng 3
    scenes/<sceneId>.storyboard.json                           Chặng 3.5 (Silent Storyboard)
    scenes/<sceneId>.json  scenes/_composed/*.plan.json  scenes/<sceneId>/04-direction-report.md  boards/<scene>-tier1.jpg   Chặng 4
    boards/<scene>-tier2.jpg  scenes/<sceneId>.review-packet.json  scenes/<sceneId>.review.json  scenes/<sceneId>/05-qa-report.md   Chặng 5
```

Mọi lệnh chạy từ `story_workflow_ui/` (đổi `naruto-hac-hoa`/`ep07`/`ch07-source.txt` theo tập). Cờ chung: `--series=<s> --episode=<e>`; `--studio=http://127.0.0.1:3022` (mặc định; cookie đăng nhập nếu bật auth: biến môi trường `STUDIO_COOKIE`); `--root=<thư mục preproduction>` (cho thử nghiệm).

## Chặng 1 — Script & Beat Breakdown

```powershell
node visual-editor/pipeline/stage1-beats.mjs --series=naruto-hac-hoa --episode=ep07 --source=ch07-source.txt --scenes=1-30,31-60
node visual-editor/pipeline/stage1-beats.mjs --series=naruto-hac-hoa --episode=ep07 --verify
node visual-editor/pipeline/stage1-beats.mjs --series=naruto-hac-hoa --episode=ep07 --approve
```

- Tách đoạn (cách nhau dòng trống) → gộp thành beat (`--max-paras`, `--max-chars`) → nhóm thành cảnh (`--scenes=a-b,…` phủ liên tục 1..N, hoặc `--paras-per-scene`). Mỗi beat có `sourceParas`, `quote`, các đoạn thoại `"…"` đã tách và `speakerHint` gợi ý (chỉ là gợi ý).
- **Kiểm 100% nguyên văn**: mọi đoạn nguồn xuất hiện đúng một lần, đúng thứ tự; `quote` = các đoạn nối bằng một dấu cách, khớp từng ký tự (báo vị trí ký tự lệch đầu tiên); đoạn thoại ghép lại phải bằng `quote`; nguồn `.txt` đổi sau khi tách cũng bị báo.
- Đọc `01-beats-review.md` (bảng beat, ước tính giây, beat > 15s cần ≥ N cut), sửa `story-beats.json` nếu muốn gộp/tách (giữ `sourceParas` + `quote`), rồi `--verify` và `--approve`. **Các chặng sau từ chối chạy nếu chưa duyệt hoặc file bị sửa sau khi duyệt.** Chạy lại tách cần `--force`.

## Chặng 2 — Casting & Asset Pre-Approval Gate

```powershell
node visual-editor/pipeline/stage2-casting.mjs --series=naruto-hac-hoa --episode=ep07 --scene=S03 --add-character=zetsu:Zetsu --add-location=hang:Hang đá --add-prop=cua:Cánh cửa
node visual-editor/pipeline/stage2-casting.mjs --series=naruto-hac-hoa --episode=ep07 --scene=S03 --set-character=zetsu=<assetId>[:bean|detailed] --set-location=hang=<assetId>
node visual-editor/pipeline/stage2-casting.mjs --series=naruto-hac-hoa --episode=ep07 --scene=S03 --lock
```

- Mặc định đọc `story-beats.json` + `series-casting.json`: thực thể đã khóa mà truyện nhắc tới (kể cả chỉ nhắc tên riêng) được **kế thừa**; tên người nói chưa có thực thể tạo mục `new`. Chỉ mục **mới/chưa khóa** cần quyết định.
- Với mỗi ứng viên: quét `/api/library/catalog` (khớp tên bỏ dấu), `/api/psd-archive/search` (kho PSD chưa nhập), và lưu contact sheet PNG từ `/api/library/sheet` vào `boards/` + `02-asset-approval-board.md`. `--no-images` bỏ ảnh.
- `--set-*` ghi lựa chọn của bạn vào `casting-draft.json`; `--lock` kiểm với catalog (đúng loại asset; nhân vật có 2 kiểu mặt **bắt buộc** chọn `faceStyle` và giữ cả series) rồi ghi `casting-lock.json` + cập nhật `series-casting.json` cho các tập sau.
- `--import-legacy=visual-editor/scratch-build-<…>.mjs` nhập bảng `ASSETS`/`cast` từ script cũ làm điểm xuất phát (trạng thái `imported`, vẫn phải `--lock`).
- `--lock` còn ghi cho **mỗi nhân vật** `posePalette` (≤ 12 pose, đã loại `poseBlacklist`) và `facePalette` (≤ 14 biểu cảm theo `faceStyle`) dạng `{ "站立": "đứng", … }` (nhãn từ `asset-name-translations.txt`; mục có bản dịch được ưu tiên), cộng `omitFace: true` cho nhân vật không nên gán `face` (`--omit-face=zetsu,obito`, bỏ bằng `--keep-face=alias`). Thực đơn đã chỉnh tay trong `series-casting.json` được **giữ nguyên** khi kế thừa sang tập sau (cùng asset); `--regen-palette` tạo lại từ catalog.
- `poseBlacklist` trong `semantic-registry.json` (ví dụ `"猿飞日斩": ["指责"]`) chặn pose lỗi cứng ở compiler **và** ở Auto-Guard.

## Chặng 2.5 — Cổng duyệt tài nguyên theo truyện (`pipeline/resource-gate.mjs`)

Sau khi khóa casting, trước giọng đọc/timing: lời kể nhắc một thứ (phi tiêu, luồng nước, quạ…) mà casting-lock **không có, kể cả đồ gần nghĩa**, nhưng thư viện hoặc kho PSD có ứng viên → orchestrator dừng ở `awaiting-resource-approval` (IDE: `scene_next_step` trả `scene_resource_gate`). Không có kho PSD trên máy thì cổng bỏ qua.

```powershell
node visual-editor/pipeline/resource-gate.mjs --series=naruto-hac-hoa --episode=ep09 --scene=S07                       # liệt kê → scenes/S07.resource-gate.md (kèm link ảnh xem trước)
node ... --approve=shuriken --beats=b30,b31 --candidate=psd_<id> [--as=shuriken] [--no-lock]   # tách qua Studio (loại props) + stage2 --add-prop/--set-prop/--lock
node ... --decline=shuriken --beats=b30,b31 --note="giữ kunai, ném bằng motion"                                         # không tách; brief báo đạo diễn không chờ ảnh kho
```

- Alias mới phải đúng loại để guard [A5] và bộ phân giải nhận ra (`waterFx`, `shuriken`, `kuramaChakraHead`…); alias sai loại hoặc trùng bị từ chối kèm gợi ý.
- Mục đã duyệt tự rời cổng khi casting-lock có đạo cụ; mục từ chối được nhớ theo nhu cầu + beat trong `.resource-decisions.json`.
- Ứng viên "dạng nhân vật" (PSD có pose/mặt, ví dụ 乌鸦) luôn phải xem ảnh trước.
- MCP: `scene_resource_gate` (danh sách + id PSD để `psd_archive_thumb`), `scene_resource_decide` (chỉ theo lời người duyệt). Bỏ cổng: `orchestrator.mjs --no-resource-gate`.

## Chặng 3 — Audio & Timing Lock

```powershell
node visual-editor/pipeline/stage3-timing.mjs --series=naruto-hac-hoa --episode=ep07 --scene=S03 --dry-run     # ước tính, chưa gọi TTS
node visual-editor/pipeline/stage3-timing.mjs --series=naruto-hac-hoa --episode=ep07 --scene=S03 --speed=1.5
node visual-editor/pipeline/stage3-timing.mjs --series=naruto-hac-hoa --episode=ep07 --scene=S03 --beat=b12 --force
```

- Chạy TTS qua `narration-cache.mjs` **song song có giới hạn** (mặc định `--concurrency=3`, có retry/back-off khi gặp quota CapCut/lỗi mạng và dọn receipt cũ). Chỉ beat có `quote`/giọng đổi hoặc thiếu file âm thanh mới gọi lại TTS.
- Ghi `timing-lock.json`: mỗi beat có `quoteSha256`, `publicPath`, `durationSec`, `audioFrames`, `pauseBefore`/`pauseAfter` (0–45f) và gợi ý `suggestedSfx`; mỗi cảnh có `bgm`/`ambience` gợi ý. `audio-hints.json` ghi đè: `{"beats":{"b12":{"pauseBefore":20,"sfx":"tension-hit"}},"scenes":{"S03":{"bgm":"tension","ambience":"ambience-forest"}}}`.
- `03-timing-report.md`: tổng thời lượng từng cảnh, beat dài > 15s kèm số cut tối thiểu (mỗi cut ≈ 3.5s).
- Từ đây plan dùng `timing: { mode: "timing-lock", lockFile }`: **sửa hình không gọi lại TTS**.

## Chặng 3.5 — Silent Storyboard (Luật B8)

```powershell
node visual-editor/pipeline/stage4-direct.mjs --series=naruto-hac-hoa --episode=ep07 --storyboard=S03
node visual-editor/pipeline/stage4-direct.mjs --series=naruto-hac-hoa --episode=ep07 --check-storyboard=S03
```

- Tạo `scenes/<sceneId>.storyboard.json` (có `visualConcept`, `hook` và từng beat với `visualPattern`: `exclusion|escalation|cause-effect|scale-contrast|reveal|dialogue|atmosphere` + `silentRead`).
- `--brief=S03` tự động nhúng bảng storyboard (Mục `1b`), luật từ `series-bible.json` (Mục `2c`) và các lỗi mở từ `scenes/S03.review.json` (Mục `0`) vào hồ sơ đạo diễn.
- Khi `scenes/<sceneId>.storyboard.json` đã tồn tại, Auto-Guard kiểm hợp lệ trước `--tier1`/`--apply`; nếu chưa có file, Auto-Guard cảnh báo `[B8]` (truyền `--require-storyboard` để chặn cứng).

## Chặng 4 — Per-Scene Visual Direction

```powershell
node visual-editor/pipeline/stage4-direct.mjs --series=naruto-hac-hoa --episode=ep07 --scene=S03 --prepare --title="Naruto Hắc Hóa · Tập 07"
node visual-editor/pipeline/stage4-direct.mjs --series=naruto-hac-hoa --episode=ep07 --brief=S03         # scenes/S03.brief.md: hồ sơ giao cho 1 agent đạo diễn 1 cảnh
node visual-editor/pipeline/stage4-direct.mjs --series=naruto-hac-hoa --episode=ep07 --init=S03          # tạo scenes/S03.json (đã chia slot cut theo timing-lock)
node visual-editor/pipeline/stage4-direct.mjs --series=naruto-hac-hoa --episode=ep07 --scene=S03         # ghép + Auto-Guard
node visual-editor/pipeline/stage4-direct.mjs --series=naruto-hac-hoa --episode=ep07 --scene=S03 --tier1
node visual-editor/pipeline/stage4-direct.mjs --series=naruto-hac-hoa --episode=ep07 --apply --scene=S03 --project=<projectId>
```

- `--prepare --scene=S03` tạo TTS khi thiếu timing cho S03, dùng chung project Studio và chỉ tạo hồ sơ cùng nháp S03. Cảnh đã áp dụng theo quy trình cũ vẫn đọc được các lock cấp tập. Cảnh mới cần khóa casting riêng. TTS có thể tái sử dụng âm thanh cũ của đúng beat khi nội dung và giọng khớp.
- **Phối hợp 2 vai (Hydrogen đạo diễn · GPT tạo ảnh bổ sung)**: nếu `.brief.md` (mục `2b`) cần pose/tranh đặc thù mà kho chưa có đẹp (vd đội nón lá/áo tơi, tương tác đặc biệt), agent đạo diễn **dừng trước `--apply`**, xuất Phiếu yêu cầu để bạn gửi GPT tạo/nhập kho + `--lock` rồi mới dựng tiếp cảnh đó.

- `--brief=<sceneId>` đọc `story-beats`, `casting-lock`, `timing-lock`, `semantic-registry` và xuất `scenes/<id>.brief.md` gọn: bảng beat (`quote` nguyên văn, thoại + `speakerHint`, `durationSec`/`audioFrames` thật, **cut khuyến nghị** `min..max` để mỗi cut 2.5–5.5s), thực đơn nhân vật (`posePalette`/`facePalette` có nghĩa tiếng Việt, `KHÔNG gán face` nếu `omitFace`), bối cảnh (`walkableX`/`groundY`), `poseBlacklist`, quy tắc và mẫu JSON. `--init` dùng cùng con số để tạo sẵn slot cut kèm `_intent` placeholder và `_durationSec`.

Một file mỗi cảnh, chỉ chứa **đạo diễn**:

```json
{ "version": 1, "scene": "S03", "planId": "NAR7-S03", "title": "Rừng đêm", "location": "forestNightPath",
  "persistStage": true, "bgm": "auto", "ambience": "auto", "cast": ["naruto", "minato"],
  "beats": [ { "ref": "b20", "cuts": [ { "ratio": 0.5, "shot": "wide", "camera": "handheld",
        "actors": [ { "who": "naruto", "pose": "站立", "face": "认真", "at": 780,
                      "faceSteps": [ { "atRatio": 0.55, "face": "惊讶" } ] } ] } ] } ] }
```

- `quote`, `cast` (asset/faceStyle/tên/màu) và `timing` được **ghép tự động** từ `story-beats.json`, `casting-lock.json`, `timing-lock.json`; file đạo diễn không được tự gõ `quote`/`frames`. `location`/`props[].prop` nhận khóa trong casting-lock hoặc id/tên asset. Khóa bắt đầu bằng `_` là ghi chú (bị bỏ khi ghép). `"bgm": "auto"` lấy gợi ý của chặng 3.
- Kế hoạch ghép sẵn lưu ở `scenes/_composed/<scene>.plan.json` (dùng được với `scene-plan-cli.mjs --render=…`).
- **`_intent` bắt buộc** trên mỗi cut (kiểm trên JSON thô *trước* khi bỏ khóa `_`): ≥ 8 ký tự, không còn placeholder `<điền…>`, không trùng cut liền trước → lỗi chặn. `omitFace: true` mà cut vẫn gán `face`/`faceSteps.face` → lỗi chặn; pose/face hợp lệ nhưng ngoài `posePalette`/`facePalette` → cảnh báo. Beat có câu `"…"` mà không khai `speech` → cảnh báo; beat thuần lời dẫn gắn `speech.fromQuote` → lỗi chặn.
- **Auto-Guard** (chặn `--tier1`/`--apply` khi có lỗi; báo cáo ở `04-direction-report.md`): cấm 2 cut liên tiếp trùng cấu hình (kể cả qua ranh giới beat) và mọi khóa `repeats`/`loop`; cut > 6.5s (195f) là lỗi, cut > 3.5s không có camera/chuyển động/`faceSteps`/`eyeCut`… là cảnh báo; ≤ 200 authoring ops/cảnh (cảnh báo từ 160); `poseBlacklist`; tọa độ trong `walkableX` và ngoài `forbiddenZones`.
- `--tier1`: Tier-1 Fast Layout Check (Sharp, vài giây, **không để duyệt**) → `boards/<scene>-tier1.jpg`. `--apply` đẩy **một** cảnh qua `/api/scene-plans/apply` (có Detach Guard; thêm `--force-resync` chỉ khi Đạo diễn yêu cầu rõ).
- `--scene=S03 --stage-ir` biên dịch qua Studio và ghi `scenes/_composed/S03.stage-ir.json`. File ghi các khoảng frame `[from, to)`, mốc đứng và pose, đạo cụ, layer cha–con, camera của cut trước khi thêm rung, và vị trí bong bóng trên màn hình. Mốc sân khấu phản ánh vị trí lúc đặt layer, trước các keyframe chuyển động. Lệnh không render hay apply.
- `--draft-review [--scene=S03]` chấm **khung nháp** trước khi apply: Studio biên dịch nháp (không render, không ghi SQLite), rồi `pipeline/draft-review.mjs` đo mặt từng nhân vật trên **mọi** mốc camera của mỗi cut (đầu cut, các mốc giữa, cuối cut), không chỉ khung giữa mà ảnh chụp thấy. Người cut nói tới (focus, người nói, hoặc cả nhóm ở cảnh trung/toàn không có focus) mà mặt bị mép khung cắt từ 10% trở lên, hoặc ra hẳn ngoài khung, là lỗi chặn `[C6]`/`[C1]` kèm nhãn `(khung nháp)`; người đứng cạnh bị cắt nửa mặt là cảnh báo. Người đang vào, ra hay chạy được bỏ qua; vai tiền cảnh của cảnh qua vai cũng vậy. Người **đang nói** luôn được đo, kể cả khi focus là người khác. Cut cận người nghe (cảnh `close` hoặc có `reactionCorner`, focus khác người nói) được phép quay phản ứng, miễn là trong cùng beat có một cut khác thấy mặt người nói, hoặc `reactionCorner.who` là người nói. Cả beat không cut nào thấy mặt người nói là lỗi chặn `[C1] DRAFT_SPEAKER_UNSEEN`. Kết quả ghi `scenes/_composed/S03.draft-review.json`. Bước này **không bao giờ duyệt**: không có lỗi thì vẫn phải chụp và xem khung thật. Vòng agent (`agent:run`) bật sẵn ở chế độ `if-available`, nên lỗi khung nháp quay về đạo diễn trước khi tốn apply, chụp hay lượt gọi model duyệt ảnh; Studio không biên dịch nháp được thì bước này được bỏ qua kèm cảnh báo (`draftReview: false` để tắt).
- **Bench đạo diễn** (`npm run agent:director-bench`, miễn phí): các cảnh dựng quanh lỗi đã gặp (kunai bay xuyên người, chạy xuyên người, nói quay lưng, đổi máy nhảy chỗ, lia máy cắt mặt) cùng các nhãn duyệt `revise` trong `evals/labeled/`. Mỗi ca chạy đúng vòng của `agent:run` không cần Studio: brief → direction → Auto-Guard → biên dịch Stage IR (hình giả lập) → guard trên sân khấu đã dựng → chấm khung nháp → sửa lại. Bảng kết quả ghi cảnh sạch, bẫy dính, bẫy **lọt** (chỉ cảnh báo nên vẫn được render), số lượt, token, chi phí và thời gian tách theo model / dựng / kiểm, kèm ước tính chi phí một lượt chạy model thật theo cỡ brief. `--director=gold | bad | bad-then-gold | replay` không gọi model; `--director=<provider> --model=<id> --real-api --cases=<một ca>` gọi model thật trong trần `--max-cost`. Mỗi lần chạy được thêm một dòng vào `scratch/director-bench/history.jsonl` (không vào git); `--out`/`--compare` để so hai lần. Cảnh **không biên dịch được** (sai cấu trúc DSL) nhận 0 điểm và bẫy ghi "chưa đo", không tính là tránh được. Lượt tự sửa làm nhiều lỗi hơn hoặc làm hỏng cảnh đã dựng được thì bị bỏ, giữ bản tốt nhất (đúng như `agent:run`) và ghi vào mục "giữ lượt". Khi lỗi là lỗi cấu trúc, lời nhắc sửa gửi nguyên văn lỗi của bộ dựng kèm `ref` của beat và khối `DSL_STRUCTURE` (trường và giá trị hợp lệ lấy thẳng từ bộ dựng). Lỗi `act` nêu đúng nguyên nhân (trường lạ, `look` sai, `faceTo` không có trên sân khấu, cả `look` lẫn `faceTo`) kèm một `act` hợp lệ dựng từ pose/face hiện tại của nhân vật. Bộ kiểm báo **mọi lỗi cấu trúc trong một lượt**: một alias hỏng (blocking, đạo cụ sân khấu) chỉ thành một lỗi, không kéo theo lỗi dây chuyền, và các beat còn lại vẫn được kiểm. `recipe`/`with` chỉ đặt ở cấp beat thay cho `cuts`; đặt trong cut là lỗi riêng nói rõ cách sửa, và khối `DSL_STRUCTURE` lấy danh sách trường thẳng từ bộ dựng (`dslFieldLists`, test giữ hai bên khớp nhau). **Tài nguyên được kiểm trước khi biên dịch** (`pipeline/resource-check.mjs`): face/pose chỉ nhận đúng thứ nhân vật có (palette ∪ kho của asset), đạo cụ và bối cảnh phải có trong casting-lock; mỗi lỗi kèm danh sách có thật `(có: …)` và mẫu bản vá, xóa đạo cụ sân khấu bằng `"sceneSet":{"stage":{"props":{"<id>":null}}}`. Lượt chạy model thật được lưu nguyên vào `scratch/director-bench/<thời điểm>-<model>-<ca>.json`: mỗi lượt có JSON model trả về (`raw`, bản đầy đủ hoặc bản vá), lỗi đã gửi kèm, direction sau khi vá, lỗi và việc có biên dịch được không; khóa API bị ẩn (`--no-save` để không lưu).

### Direction DSL cho một bối cảnh

```json
{
  "_understanding": "Naruto đề nghị ra ngoài. Góc máy cần cho thấy lời mời của cậu và phản ứng của Itachi trước khi Naruto bước đi.",
  "stage": {
    "location": "tavern",
    "blocking": {"keeper": "under:table", "naruto": "center", "itachi": "right"},
    "props": {"table": "center-left"}
  },
  "beats": [
    {"ref": "b2", "cuts": [
      {"_intent": "Naruto chỉ tay về lối ra", "shot": "medium", "on": "naruto",
       "act": {"naruto": "手指向前 / 龇牙笑"}},
      {"_intent": "Lấy cả hai để thấy phản ứng", "shot": "two-shot", "on": ["naruto", "itachi"]}
    ]},
    {"ref": "b3", "recipe": "walk_out", "with": {"who": "naruto", "exit": "left"}}
  ]
}
```

- Dùng alias đã duyệt trong casting lock. Mỗi cut giữ vị trí, pose và mặt từ cut trước. `act` nhận chuỗi `"pose / face"` hoặc các trường `pose`, `face`, `look`, `faceTo`, `emote`. `move: {"alias":"right"}` đi tới vị trí mới. `exit: {"alias":"left"}` đi ra khỏi sân khấu. Có thể lấy cận một đạo cụ với `on` là alias của nó.
- `at: {"alias":1280}` đặt lại mốc đứng từ cut đó và sinh cảnh báo. `speech` dùng nội dung từ lời thoại đã khóa. Compiler có thể tự gắn một câu thoại khi biết người nói.
- P0 đo vùng giao của hình chữ nhật theo kích thước sprite đã chuẩn bị. Mức cảnh báo hiện tại là 25% khung nhân vật phía sau, hoặc 25% nửa trên khung nhân vật khi bị đạo cụ lớp trước che. Đạo cụ gắn vào diễn viên và quan hệ `behind:` có chủ ý được bỏ qua trong phép đo che. Chạy `--probe` để xem cảnh báo `[bbox]` từ compiler. Báo cáo Chặng 4 ghi kích thước direction theo byte.
- Các cấp tiếp theo gồm xác nhận bằng alpha mask, giải bố cục bằng ràng buộc và quan hệ không gian của scene graph (P1), tìm đường quanh vật cản (P2), mô phỏng vật lý (P3). Probe hiện có đã dùng alpha để kiểm tra riêng trường hợp mặt bị che khi có media.

## Chặng 5 — Polish & Tier-2 Visual QA

```powershell
node visual-editor/pipeline/stage5-qa.mjs --series=naruto-hac-hoa --episode=ep07 --project=<projectId> --scene=S03
node visual-editor/pipeline/stage5-qa.mjs --series=naruto-hac-hoa --episode=ep07 --project=<projectId> --scene=S03 --frames=6
node visual-editor/pipeline/stage5-qa.mjs --series=naruto-hac-hoa --episode=ep07 --scene=S03 --every-cut   # thêm boards/<cảnh>-cuts.jpg: một khung giữa MỖI cut
node visual-editor/pipeline/stage5-qa.mjs --series=naruto-hac-hoa --episode=ep07 --validate-review=S03     # kiểm scenes/S03.review.json (offline, luật A4)
```

Đọc danh sách cảnh từ Studio, chụp 1–6 khung đại diện (giữa các cut) mỗi cảnh qua `/api/preview-evidence/:projectId` **gắn đúng `document.revision` hiện tại**, ghép `boards/<scene>-tier2.jpg` độ nét cao, xuất **`scenes/<sceneKey>.review-packet.json`** (gom board + từng `cutId | quote | _intent` + cảnh báo) và `05-qa-report.md`. Reviewer Độc lập (không phải agent đạo diễn cảnh, luật A4) soi ảnh và ghi **`scenes/<sceneKey>.review.json`** (`verdict: "pass"|"revise"`, `defects[]`, `checklist[]`), sau đó chạy `--validate-review` để kiểm hợp lệ; nếu `revise`, chạy lại `stage4-direct.mjs --brief=<sceneKey>` để nạp các lỗi mở vào Mục `0` cho vòng tự sửa. Báo cáo chỉ là số liệu: người xem board mới là người đánh giá. Sau bảng thống kê, `05-qa-report.md` có sẵn **Bảng kiểm mắt (Reviewer Độc lập)** mỗi cảnh với 4 ô `[ ]` (biểu cảm/pose khớp thoại, không lỗi hình, nhịp góc máy đa dạng, đúng người nói & nguyên văn 100%); báo cáo không tự tick.
