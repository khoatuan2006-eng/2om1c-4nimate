# Kiểm thử cổng duyệt tài nguyên EP09

Ngày 13/12/2026 · Repo `2om1c-4nimate` · Nhánh `Khoa` · Chặng 2.5

## 1. Cập nhật và test đơn vị

Tại `D:\Doyin`, đã đọc `AGENTS.md` và `CLAUDE.md` trước khi chạy. PowerShell thực hiện lần lượt ba lệnh Git và dừng chuỗi nếu có lệnh lỗi.

```powershell
git fetch origin Khoa && git checkout Khoa && git pull --ff-only
```

```text
From https://github.com/khoatuan2006-eng/2om1c-4nimate
 * branch            Khoa       -> FETCH_HEAD
   7615b05..1206ed4  Khoa       -> origin/Khoa
Your branch is behind 'origin/Khoa' by 3 commits, and can be fast-forwarded.
  (use "git pull" to update your local branch)
Already on 'Khoa'
Updating 7615b05..1206ed4
Fast-forward
 .../visual-editor/agent-runtime/ide-workflow.mjs   |   44 +-
 .../visual-editor/agent-runtime/orchestrator.mjs   | 1194 +++++-----
 story_workflow_ui/visual-editor/asset-index.mjs    |  317 +--
 story_workflow_ui/visual-editor/pipeline/README.md |   16 +
 .../visual-editor/pipeline/resource-gate.mjs       |  196 ++
 .../visual-editor/pipeline/resource-resolver.mjs   |  330 +--
 .../visual-editor/pipeline/stage4-direct.mjs       | 2389 ++++++++++----------
 .../visual-editor/production-client.mjs            |    2 +-
 .../visual-editor/resource-gate.test.mjs           |  132 ++
 story_workflow_ui/visual-editor/studio-mcp.mjs     |   21 +-
 10 files changed, 2528 insertions(+), 2113 deletions(-)
 create mode 100644 story_workflow_ui/visual-editor/pipeline/resource-gate.mjs
 create mode 100644 story_workflow_ui/visual-editor/resource-gate.test.mjs
```

```powershell
git log --oneline -1
```

```text
1206ed4 fix(asset-index): detect vanished items by id, not by sync timestamp
```

```powershell
git merge-base --is-ancestor e342a3a HEAD
```

Mã thoát `0`, không có đầu ra. HEAD chứa commit `e342a3a`.

Các lệnh còn lại chạy tại `D:\Doyin\story_workflow_ui`.

```powershell
node --test visual-editor/resource-gate.test.mjs visual-editor/resource-resolver.test.mjs visual-editor/agent-bench.test.mjs visual-editor/scene-fx-guard.test.mjs visual-editor/real-run-fixes.test.mjs visual-editor/pipeline.test.mjs visual-editor/ide-workflow.test.mjs visual-editor/single-scene-gate.test.mjs visual-editor/studio-mcp-v2.test.mjs visual-editor/mcp-scene-tools.test.mjs
```

### Số liệu nguyên văn từ TAP

```text
1..78
# tests 78
# suites 0
# pass 78
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 29816.9516
```

Không có test lỗi. Toàn bộ đầu ra, gồm tên test và cảnh báo của Node, nằm trong phụ lục cuối báo cáo.

## 2. Slug và phạm vi kiểm tra

```powershell
Get-ChildItem -LiteralPath preproduction -Name; Get-ChildItem -LiteralPath preproduction -Directory | ForEach-Object { $beats=Join-Path $_.FullName 'ep09/story-beats.json'; if(Test-Path -LiteralPath $beats){$beats} }
```

```text
kim-dung
naruto-hac-hoa
nhat-thanh
tay-du-ky
D:\Doyin\story_workflow_ui\preproduction\naruto-hac-hoa\ep09\story-beats.json
```

Slug tìm được là `naruto-hac-hoa`.

```powershell
Get-ChildItem -LiteralPath preproduction/naruto-hac-hoa/ep09/scenes -Directory | Where-Object {Test-Path -LiteralPath (Join-Path $_.FullName 'casting-lock.json')} | Select-Object -ExpandProperty Name
```

```text

```

Lệnh liệt kê không in dòng nào. Không có cảnh nào có `scenes/<S>/casting-lock.json` trong thư mục EP09 này. Ba cảnh chỉ định vẫn được kiểm tra.

## 3. Đầu ra của cổng cho từng cảnh

### S05

```powershell
node visual-editor/pipeline/resource-gate.mjs --series=naruto-hac-hoa --episode=ep09 --scene=S05
```

```text
✓ S05: cổng duyệt tài nguyên mở — chạy lại agent.
(node:24856) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
```

### S06

```powershell
node visual-editor/pipeline/resource-gate.mjs --series=naruto-hac-hoa --episode=ep09 --scene=S06
```

```text
Chưa có casting-lock hoặc cảnh trong story-beats — chưa lập được cổng.
(node:15436) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
```

### S07

```powershell
node visual-editor/pipeline/resource-gate.mjs --series=naruto-hac-hoa --episode=ep09 --scene=S07
```

```text
Chưa có casting-lock hoặc cảnh trong story-beats — chưa lập được cổng.
(node:21288) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
```

## 4. Các khóa props của S07

```powershell
node -e "const lock=JSON.parse(require('node:fs').readFileSync('preproduction/naruto-hac-hoa/ep09/scenes/S07/casting-lock.json','utf8')); const props=lock.props??{}; console.log('alias\tasset\tassetName');for(const [alias,p] of Object.entries(props))console.log([alias,p.asset,p.assetName].join('\t'));console.log('kunai',Object.hasOwn(props,'kunai'));console.log('shuriken',Object.keys(props).filter(a=>/shuriken/i.test(a)))"
```

```text
node:fs:441
    return binding.readFileUtf8(path, stringToFlags(options.flag));
                   ^

Error: ENOENT: no such file or directory, open 'D:\Doyin\story_workflow_ui\preproduction\naruto-hac-hoa\ep09\scenes\S07\casting-lock.json'
    at Object.readFileSync (node:fs:441:20)
    at [eval]:1:42
    at runScriptInThisContext (node:internal/vm:209:10)
    at node:internal/process/execution:446:12
    at [eval]-wrapper:6:24
    at runScriptInContext (node:internal/process/execution:444:60)
    at evalFunction (node:internal/process/execution:279:30)
    at evalTypeScript (node:internal/process/execution:291:3)
    at node:internal/main/eval_string:74:3 {
  errno: -4058,
  code: 'ENOENT',
  syscall: 'open',
  path: 'D:\\Doyin\\story_workflow_ui\\preproduction\\naruto-hac-hoa\\ep09\\scenes\\S07\\casting-lock.json'
}

Node.js v22.19.0
```

Lệnh dừng ở lỗi đọc file, mã thoát `1`. Không có dữ liệu để in các cột `alias`, `asset`, `assetName`.

| Câu hỏi về khóa của S07 | Kết quả |
|---|---|
| Có alias chính xác `kunai` không? | Chưa xác định vì thiếu file khóa của cảnh. |
| Có alias chứa `shuriken` không? | Chưa xác định vì thiếu file khóa của cảnh. |

Không dùng khóa cấp tập hoặc kết quả Agent Bench để suy ra nội dung file bị thiếu.

## 5. Bước kế tiếp của IDE

```powershell
node -e "import('./visual-editor/agent-runtime/ide-workflow.mjs').then(async m=>{for(const s of ['S05','S06','S07']){const r=await m.sceneNextStep({series:'naruto-hac-hoa',episode:'ep09',sceneId:s});console.log(s,JSON.stringify(r,null,1).slice(0,1500))}})"
```

```text
S05 {
 "scene": "S05",
 "next": "blocked_previous_scene",
 "why": "chờ chốt & người duyệt đạt S03 trước khi mở S05 (khóa tuần tự từng cảnh)",
 "blockedBy": "S03"
}
S06 {
 "scene": "S06",
 "next": "blocked_previous_scene",
 "why": "chờ chốt & người duyệt đạt S03 trước khi mở S06 (khóa tuần tự từng cảnh)",
 "blockedBy": "S03"
}
S07 {
 "scene": "S07",
 "next": "blocked_previous_scene",
 "why": "chờ chốt & người duyệt đạt S03 trước khi mở S07 (khóa tuần tự từng cảnh)",
 "blockedBy": "S03"
}
(node:22840) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
```

## 6. Báo cáo cổng vừa sinh

### preproduction/naruto-hac-hoa/ep09/scenes/S05.resource-gate.md

```text
# Duyệt tài nguyên S05 (naruto-hac-hoa ep09)

Không có thứ nào lời kể nhắc mà chỉ có trong kho — cổng mở.
```

Không có file báo cáo cổng mới cho S06 và S07. Dưới đây là đầu ra kiểm tra danh sách file báo cáo và SHA-256 của các khóa casting trước và sau các bước kiểm thử cổng.

```powershell
Get-ChildItem -LiteralPath preproduction/naruto-hac-hoa/ep09 -Recurse -File -Filter casting-lock.json | Get-FileHash | ForEach-Object { $_.Hash+' '+$_.Path }; Get-ChildItem -LiteralPath preproduction/naruto-hac-hoa/ep09/scenes -Name -Filter '*.resource-gate.*'
```

**Trước khi liệt kê cổng**

```text
521247F43FCFBD6B17193AB197220B16FA8CE143C4BA8A0AE3CD972097DE88FC D:\Doyin\story_workflow_ui\preproduction\naruto-hac-hoa\ep09\casting-lock.json
```

**Sau bước 5**

```text
521247F43FCFBD6B17193AB197220B16FA8CE143C4BA8A0AE3CD972097DE88FC D:\Doyin\story_workflow_ui\preproduction\naruto-hac-hoa\ep09\casting-lock.json
S05.resource-gate.json
S05.resource-gate.md
```

### Ảnh ứng viên PSD

Studio tắt

```text
fetch failed ECONNREFUSED
```

File S05 không có ứng viên PSD hay liên kết “xem ảnh”. Không có ảnh nào từ các báo cáo cần mô tả. Không khởi động Studio hay tách PSD.

## Nghi vấn

### S05 có thể bỏ sót nhu cầu về hình dạng của nước

Ở b20–b21 lời kể nhắc đến thủy lao và hai quả cầu nước. Ở b23 lời kể mô tả một bức tường nước. Cổng cho đi tiếp. Kiểm tra chỉ đọc bằng bộ phân giải của dự án cho kết quả sau.

```powershell
node --input-type=module -e "import {episodePaths,readJson,loadSeriesBible} from './visual-editor/pipeline/common.mjs';import {sceneInputs} from './visual-editor/pipeline/scene-scope.mjs';import {resolveSceneResources,openPsdArchive} from './visual-editor/pipeline/resource-resolver.mjs';const p=episodePaths({series:'naruto-hac-hoa',episode:'ep09'}),lock=readJson(sceneInputs(p,'S05').castingLock),scene=readJson(p.storyBeats).scenes.find(s=>s.id==='S05'); const rows=resolveSceneResources({beats:scene.beats,castingLock:lock,seriesBible:loadSeriesBible(p),archive:await openPsdArchive()});for(const row of rows)for(const n of row.needs.filter(x=>x.key==='water')) console.log(row.beat,JSON.stringify({key:n.key,status:n.status,lock:n.lock,near:n.near,library:n.library.length,archive:n.archive.length}))"
```

```text
b20 {"key":"water","status":"near","lock":[],"near":["waterShark"],"library":0,"archive":3}
b21 {"key":"water","status":"near","lock":[],"near":["waterShark"],"library":0,"archive":3}
b23 {"key":"water","status":"near","lock":[],"near":["waterShark"],"library":0,"archive":3}
(node:20608) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
```

Cả ba beat đều không có tài nguyên nước khớp trực tiếp. Bộ phân giải coi `waterShark` là gần nghĩa vì cùng nhóm nước. Mỗi beat có 3 kết quả trong chỉ mục kho. Hàm `gateItems` ở `visual-editor/pipeline/resource-gate.mjs` loại đề xuất có `near` nên không đưa các kết quả này vào báo cáo duyệt. Đây là hành vi đúng theo điều kiện trong code nhưng có thể bỏ qua khác biệt giữa hình cá mập và hình cầu hoặc tường nước. Chưa có bằng chứng ảnh về mức phù hợp của các kết quả trong kho.

### S06 và S07 thiếu đầu vào

```powershell
node -e "const fs=require('node:fs'), dir='preproduction/naruto-hac-hoa/ep09/',story=JSON.parse(fs.readFileSync(dir+'story-beats.json','utf8'));for(const s of story.scenes.filter(s=>['S05','S06','S07'].includes(s.id))){let f=dir+'scenes/'+s.id; console.log(s.id, s.beats.map(b=>b.id).join(', '),{castingDraft:fs.existsSync(f+'/casting-draft.json'),castingLock:fs.existsSync(f+'/casting-lock.json'),appliedDoc:fs.existsSync(f+'.applied-doc.json'),gate:fs.existsSync(f+'.resource-gate.md')})}"
```

```text
S05 b20, b21, b22, b23 {
  castingDraft: false,
  castingLock: false,
  appliedDoc: true,
  gate: true
}
S06 b24, b25, b26, b27 {
  castingDraft: false,
  castingLock: false,
  appliedDoc: false,
  gate: false
}
S07 b28, b29, b30, b31, b32 {
  castingDraft: false,
  castingLock: false,
  appliedDoc: false,
  gate: false
}
```

Cả ba cảnh đều có beat trong `story-beats.json`. Theo `sceneInputs` trong `visual-editor/pipeline/scene-scope.mjs`, chỉ cảnh đã có `.applied-doc.json` và chưa có draft hoặc khóa riêng mới được dùng khóa cấp tập. S05 thỏa điều kiện. S06 và S07 không thỏa nên thông báo chung “Chưa có casting-lock hoặc cảnh trong story-beats” ở đây là do thiếu khóa. Không thể kết luận cổng chặn sai hay bỏ sót ở hai cảnh này. IDE dừng ở điều kiện duyệt S03 trước khi xét cổng tài nguyên.

### Chặn sai và ứng viên sai nghĩa

Không có mục chặn trong báo cáo duy nhất vừa sinh. Không có bằng chứng về chặn vì nghĩa bóng hoặc vì chi tiết không xuất hiện trong truyện. Chưa thể đánh giá ứng viên sai nghĩa qua ảnh.

## Phụ lục · Đầu ra đầy đủ của lệnh node --test ở bước 1

```text
TAP version 13
# (node:27228) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: moving prop needs motion, path or a travelling enter
ok 1 - moving prop needs motion, path or a travelling enter
  ---
  duration_ms: 8.8558
  type: 'test'
  ...
# Subtest: motion globs read strings and motion chains; fx, particles, emote and exit match per beat
ok 2 - motion globs read strings and motion chains; fx, particles, emote and exit match per beat
  ---
  duration_ms: 3.0237
  type: 'test'
  ...
# Subtest: speech: quoted beats need a speech, narration beats must not read the quote as speech
ok 3 - speech: quoted beats need a speech, narration beats must not read the quote as speech
  ---
  duration_ms: 5.7393
  type: 'test'
  ...
# Subtest: scoreBench passes only with a clean guard and full coverage
ok 4 - scoreBench passes only with a clean guard and full coverage
  ---
  duration_ms: 4.5393
  type: 'test'
  ...
# Subtest: compareBench reports deltas per case
ok 5 - compareBench reports deltas per case
  ---
  duration_ms: 2.0352
  type: 'test'
  ...
# Subtest: bench cases are well formed
ok 6 - bench cases are well formed
  ---
  duration_ms: 2.7691
  type: 'test'
  ...
# Subtest: paid runs: one scene, explicit model, explicit https gateway, key present, cap ≤ 1 USD
ok 7 - paid runs: one scene, explicit model, explicit https gateway, key present, cap ≤ 1 USD
  ---
  duration_ms: 4.2195
  type: 'test'
  ...
# Subtest: fingerprint carries the code hash and gateway host only
ok 8 - fingerprint carries the code hash and gateway host only
  ---
  duration_ms: 509.8126
  type: 'test'
  ...
# Subtest: repair loop + trace + verify on a real scene (fake model, no API)
ok 9 - repair loop + trace + verify on a real scene (fake model, no API)
  ---
  duration_ms: 17760.9971
  type: 'test'
  ...
# (node:24692) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: IDE loop without any model API: next step → guard → apply → own review → human label → done
ok 10 - IDE loop without any model API: next step → guard → apply → own review → human label → done
  ---
  duration_ms: 10952.131
  type: 'test'
  ...
# Subtest: episode report counts IDE rounds and the first human verdict
ok 11 - episode report counts IDE rounds and the first human verdict
  ---
  duration_ms: 58.2639
  type: 'test'
  ...
# (node:26172) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: MCP scene tools: an IDE agent can brief, guard and review one scene without the autonomous loop
ok 12 - MCP scene tools: an IDE agent can brief, guard and review one scene without the autonomous loop
  ---
  duration_ms: 8446.0711
  type: 'test'
  ...
# (node:27412) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: stage 1 splits the source, checks it verbatim, writes a review and only opens the gate on --approve
ok 13 - stage 1 splits the source, checks it verbatim, writes a review and only opens the gate on --approve
  ---
  duration_ms: 171.2559
  type: 'test'
  ...
# Subtest: stage 1 verbatim check catches a missing paragraph, a changed character, a duplicate and a changed source
ok 14 - stage 1 verbatim check catches a missing paragraph, a changed character, a duplicate and a changed source
  ---
  duration_ms: 27.6577
  type: 'test'
  ...
# Subtest: stage 2 builds a casting board from the catalog, requires a decision for new assets, locks, and the series inherits it next episode
ok 15 - stage 2 builds a casting board from the catalog, requires a decision for new assets, locks, and the series inherits it next episode
  ---
  duration_ms: 3349.4203
  type: 'test'
  ...
# Subtest: stage 2 helpers: legacy script import, folded mention counting, lock validation against the catalog
ok 16 - stage 2 helpers: legacy script import, folded mention counting, lock validation against the catalog
  ---
  duration_ms: 17.5618
  type: 'test'
  ...
# Subtest: stage 2 preserves a prop speaker binding without casting a duplicate character
ok 17 - stage 2 preserves a prop speaker binding without casting a duplicate character
  ---
  duration_ms: 2.7155
  type: 'test'
  ...
# Subtest: stage 3 writes a timing-lock with exact frames, retries transient TTS errors, and re-runs only changed beats
ok 18 - stage 3 writes a timing-lock with exact frames, retries transient TTS errors, and re-runs only changed beats
  ---
  duration_ms: 12225.5654
  type: 'test'
  ...
# Subtest: stage 3 withRetry: back-off on quota, gives up on permanent errors
ok 19 - stage 3 withRetry: back-off on quota, gives up on permanent errors
  ---
  duration_ms: 3.1332
  type: 'test'
  ...
# Subtest: stage 4 composes a plan from direction + locks, runs Auto-Guard, compiles with timing-lock and applies one scene
ok 20 - stage 4 composes a plan from direction + locks, runs Auto-Guard, compiles with timing-lock and applies one scene
  ---
  duration_ms: 2366.1311
  type: 'test'
  ...
# Subtest: Auto-Guard blocks duplicate consecutive cuts, auto-loop keys, over-long cuts, blacklisted poses, off-stage actors and op overflow
ok 21 - Auto-Guard blocks duplicate consecutive cuts, auto-loop keys, over-long cuts, blacklisted poses, off-stage actors and op overflow
  ---
  duration_ms: 313.4414
  type: 'test'
  ...
# Subtest: stage 4 tier-1 frame picker takes the middle of each cut and thins long scenes
ok 22 - stage 4 tier-1 frame picker takes the middle of each cut and thins long scenes
  ---
  duration_ms: 3.455
  type: 'test'
  ...
# Subtest: stage 5 captures bound to document.revision, stitches tier-2 boards, writes the QA report and cleans the shim up
ok 23 - stage 5 captures bound to document.revision, stitches tier-2 boards, writes the QA report and cleans the shim up
  ---
  duration_ms: 3149.312
  type: 'test'
  ...
# Subtest: stage 5 helpers: frame picking is bounded, distinct and inside the scene
ok 24 - stage 5 helpers: frame picking is bounded, distinct and inside the scene
  ---
  duration_ms: 1.2584
  type: 'test'
  ...
# Subtest: contact sheets: JPEG by default, PNG on request, labels optional
ok 25 - contact sheets: JPEG by default, PNG on request, labels optional
  ---
  duration_ms: 116.2156
  type: 'test'
  ...
# Subtest: stage 2 locks a trimmed posePalette/facePalette per character, honours poseBlacklist, omitFace and hand-curated menus
ok 26 - stage 2 locks a trimmed posePalette/facePalette per character, honours poseBlacklist, omitFace and hand-curated menus
  ---
  duration_ms: 4.6215
  type: 'test'
  ...
# Subtest: stage 2 CLI: --omit-face / --keep-face and an inherited hand-curated palette reach casting-lock
ok 27 - stage 2 CLI: --omit-face / --keep-face and an inherited hand-curated palette reach casting-lock
  ---
  duration_ms: 200.7061
  type: 'test'
  ...
# Subtest: stage 4 --brief writes a compact one-scene director brief and --init slots cuts from the real timing
ok 28 - stage 4 --brief writes a compact one-scene director brief and --init slots cuts from the real timing
  ---
  duration_ms: 285.5019
  type: 'test'
  ...
# Subtest: Auto-Guard: _intent is mandatory and distinct per cut, omitFace blocks face, palette and speech mismatches are reported
ok 29 - Auto-Guard: _intent is mandatory and distinct per cut, omitFace blocks face, palette and speech mismatches are reported
  ---
  duration_ms: 203.3702
  type: 'test'
  ...
# Subtest: stage 5 report carries an independent-reviewer checklist per scene
ok 30 - stage 5 report carries an independent-reviewer checklist per scene
  ---
  duration_ms: 0.8834
  type: 'test'
  ...
# Subtest: TTS speed 1.25x default: stage 3 passes speed and invalidates reuse on speed change, timing-resolver & scene-plan accept speed
ok 31 - TTS speed 1.25x default: stage 3 passes speed and invalidates reuse on speed change, timing-resolver & scene-plan accept speed
  ---
  duration_ms: 61.1275
  type: 'test'
  ...
# Subtest: narration-cache normalizeSpeed bounds and real ffmpeg atempo=1.5 duration scaling
ok 32 - narration-cache normalizeSpeed bounds and real ffmpeg atempo=1.5 duration scaling
  ---
  duration_ms: 844.0615
  type: 'test'
  ...
# Subtest: Auto-Guard blocks multi-quote beat.speech.fromQuote and warns on 3+ consecutive static wide cuts
ok 33 - Auto-Guard blocks multi-quote beat.speech.fromQuote and warns on 3+ consecutive static wide cuts
  ---
  duration_ms: 34.2172
  type: 'test'
  ...
# Subtest: propMeta applies defaultHeight/defaultY/defaultZ from semantic-registry and honors explicit overrides
ok 34 - propMeta applies defaultHeight/defaultY/defaultZ from semantic-registry and honors explicit overrides
  ---
  duration_ms: 18.9795
  type: 'test'
  ...
# Subtest: stage 4 --prepare sets up stage 3, projectId, one scaffold, blocks --apply-all, stage 5 accepts short --scene=S01
ok 35 - stage 4 --prepare sets up stage 3, projectId, one scaffold, blocks --apply-all, stage 5 accepts short --scene=S01
  ---
  duration_ms: 836.1919
  type: 'test'
  ...
# Subtest: stage5 cameraFindings flags zoom jumps inside one location and parallax drift
ok 36 - stage5 cameraFindings flags zoom jumps inside one location and parallax drift
  ---
  duration_ms: 2.2217
  type: 'test'
  ...
# Subtest: rule-guards turn creative-memory rules into Auto-Guard findings
ok 37 - rule-guards turn creative-memory rules into Auto-Guard findings
  ---
  duration_ms: 6.1584
  type: 'test'
  ...
# Subtest: Phase 1.1 series-bible decouples propKeywords, audioPolicy, forbiddenSfx and brief rules from core engine
ok 38 - Phase 1.1 series-bible decouples propKeywords, audioPolicy, forbiddenSfx and brief rules from core engine
  ---
  duration_ms: 19.4548
  type: 'test'
  ...
# Subtest: Phase 1.2 Stage 3.5 silent storyboard scaffolds, validates B8, injects into brief, and integrates with stage4
ok 39 - Phase 1.2 Stage 3.5 silent storyboard scaffolds, validates B8, injects into brief, and integrates with stage4
  ---
  duration_ms: 357.776
  type: 'test'
  ...
# Subtest: Phase 1.3 Stage 5 emits review-packet, validates independent review (A4), and Stage 4 brief injects open defects
ok 40 - Phase 1.3 Stage 5 emits review-packet, validates independent review (A4), and Stage 4 brief injects open defects
  ---
  duration_ms: 759.5287
  type: 'test'
  ...
# (node:26700) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: compactSchema: level 3 keeps only core keys, open objects, no bounds; the full schema is untouched
ok 41 - compactSchema: level 3 keeps only core keys, open objects, no bounds; the full schema is untouched
  ---
  duration_ms: 28.6856
  type: 'test'
  ...
# Subtest: schema ladder: a rejected schema steps down levels instead of turning off, and the working level is remembered
ok 42 - schema ladder: a rejected schema steps down levels instead of turning off, and the working level is remembered
  ---
  duration_ms: 262.9627
  type: 'test'
  ...
# Subtest: repair prompt: carries each actor position track and the patch rules for jump errors
ok 43 - repair prompt: carries each actor position track and the patch rules for jump errors
  ---
  duration_ms: 8.4079
  type: 'test'
  ...
# Subtest: guard retries keep the best attempt: more errors roll back, ties and improvements move forward
ok 44 - guard retries keep the best attempt: more errors roll back, ties and improvements move forward
  ---
  duration_ms: 1.6685
  type: 'test'
  ...
# Subtest: planNamespace keeps sandbox scene ids apart from the real project (Studio scene ids are global)
ok 45 - planNamespace keeps sandbox scene ids apart from the real project (Studio scene ids are global)
  ---
  duration_ms: 3.5365
  type: 'test'
  ...
# Subtest: auto-fix pins a jumping actor with at:"keep" in the named cut, leaves other errors to the model
ok 46 - auto-fix pins a jumping actor with at:"keep" in the named cut, leaves other errors to the model
  ---
  duration_ms: 3.8464
  type: 'test'
  ...
# Subtest: a Studio 400 plan rejection is recognised as a director error and its message (with the real pose list) is kept
ok 47 - a Studio 400 plan rejection is recognised as a director error and its message (with the real pose list) is kept
  ---
  duration_ms: 1.7641
  type: 'test'
  ...
# Subtest: repair prompt lists the cast pose/face palettes so the model never invents names
ok 48 - repair prompt lists the cast pose/face palettes so the model never invents names
  ---
  duration_ms: 3.2695
  type: 'test'
  ...
# Subtest: gemini: a timeout / dropped connection on one model falls back to the next model
ok 49 - gemini: a timeout / dropped connection on one model falls back to the next model
  ---
  duration_ms: 21.0823
  type: 'test'
  ...
# Subtest: overload backoff: every model 503 → wait, then the whole chain succeeds; quota (429) never waits
ok 50 - overload backoff: every model 503 → wait, then the whole chain succeeds; quota (429) never waits
  ---
  duration_ms: 14.8005
  type: 'test'
  ...
# Subtest: a valid plan beats an invalid one even with more errors (invalid plans hide the rule checks)
ok 51 - a valid plan beats an invalid one even with more errors (invalid plans hide the rule checks)
  ---
  duration_ms: 0.8681
  type: 'test'
  ...
# Subtest: auto-fix pins a jumping actor through the following cuts that repeat the new spot, until it really moves
ok 52 - auto-fix pins a jumping actor through the following cuts that repeat the new spot, until it really moves
  ---
  duration_ms: 2.5648
  type: 'test'
  ...
# (node:27304) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: only needs with no lock prop and no stand-in block; a kunai stand-in lets the scene go on
ok 53 - only needs with no lock prop and no stand-in block; a kunai stand-in lets the scene go on
  ---
  duration_ms: 230.8521
  type: 'test'
  ...
# Subtest: decisions: decline opens the gate, approve waits for the lock, a lock prop of the right kind clears the item
ok 54 - decisions: decline opens the gate, approve waits for the lock, a lock prop of the right kind clears the item
  ---
  duration_ms: 9.0448
  type: 'test'
  ...
# Subtest: aliases: suggested per kind and free; a wrong-kind alias is refused
ok 55 - aliases: suggested per kind and free; a wrong-kind alias is refused
  ---
  duration_ms: 1.1834
  type: 'test'
  ...
# Subtest: markdown for the human: thumbnails, character-PSD warning, the exact approve/decline commands
ok 56 - markdown for the human: thumbnails, character-PSD warning, the exact approve/decline commands
  ---
  duration_ms: 41.822
  type: 'test'
  ...
# Subtest: brief: a declined need tells the director not to wait for the archive picture
ok 57 - brief: a declined need tells the director not to wait for the archive picture
  ---
  duration_ms: 6.749
  type: 'test'
  ...
# Subtest: CLI: decline is remembered; approve extracts through Studio and locks under the alias (stage2 add/set/lock)
ok 58 - CLI: decline is remembered; approve extracts through Studio and locks under the alias (stage2 add/set/lock)
  ---
  duration_ms: 356.9603
  type: 'test'
  ...
# Subtest: orchestrator pauses at awaiting-resource-approval before any prepare/model work; decline lets it pass the gate
ok 59 - orchestrator pauses at awaiting-resource-approval before any prepare/model work; decline lets it pass the gate
  ---
  duration_ms: 513.9222
  type: 'test'
  ...
# (node:13376) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: figurative words raise no need: "bốc lửa", "suối nước nóng", "chớp mắt", "ví hình con cóc", "vận may bùng nổ"
ok 60 - figurative words raise no need: "bốc lửa", "suối nước nóng", "chớp mắt", "ví hình con cóc", "vận may bùng nổ"
  ---
  duration_ms: 229.9875
  type: 'test'
  ...
# Subtest: a prop the story names is "use now"; same element but not named is only a stand-in (a shark is not a water prison)
ok 61 - a prop the story names is "use now"; same element but not named is only a stand-in (a shark is not a water prison)
  ---
  duration_ms: 18.4918
  type: 'test'
  ...
# Subtest: archive: a sheet must list the item itself, character templates never stand for objects, extracted lock assets are not proposed
ok 62 - archive: a sheet must list the item itself, character templates never stand for objects, extracted lock assets are not proposed
  ---
  duration_ms: 20.9512
  type: 'test'
  ...
# Subtest: Kurama talking is quiet (cast handles him); Kurama manifesting is a brief row
ok 63 - Kurama talking is quiet (cast handles him); Kurama manifesting is a brief row
  ---
  duration_ms: 6.7754
  type: 'test'
  ...
# Subtest: proposals and brief: candidates for the human, and the no-wrong-meaning instruction
ok 64 - proposals and brief: candidates for the human, and the no-wrong-meaning instruction
  ---
  duration_ms: 72.5626
  type: 'test'
  ...
# Subtest: bench: resource expectations, forbidden needs, and wind blades drawn as shurikens
ok 65 - bench: resource expectations, forbidden needs, and wind blades drawn as shurikens
  ---
  duration_ms: 9.5929
  type: 'test'
  ...
# Subtest: archive PSDs are matched by their author name only: faithful translation, with diacritics, homonyms skipped
ok 66 - archive PSDs are matched by their author name only: faithful translation, with diacritics, homonyms skipped
  ---
  duration_ms: 102.9165
  type: 'test'
  ...
# (node:27048) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: effect props and families
ok 67 - effect props and families
  ---
  duration_ms: 7.7007
  type: 'test'
  ...
# Subtest: suggestions no longer match owner names, state words or "slashed"
ok 68 - suggestions no longer match owner names, state words or "slashed"
  ---
  duration_ms: 9.2234
  type: 'test'
  ...
# Subtest: a named technique without its effect in that beat is an error; a later beat does not count
ok 69 - a named technique without its effect in that beat is an error; a later beat does not count
  ---
  duration_ms: 8.9566
  type: 'test'
  ...
# Subtest: any prop of the family satisfies it; family substitutes too
ok 70 - any prop of the family satisfies it; family substitutes too
  ---
  duration_ms: 5.952
  type: 'test'
  ...
# Subtest: curated keywords win over the element words of an asset name
ok 71 - curated keywords win over the element words of an asset name
  ---
  duration_ms: 2.9756
  type: 'test'
  ...
# Subtest: brief hints split technique effects from objects and show the cut syntax with a real alias
ok 72 - brief hints split technique effects from objects and show the cut syntax with a real alias
  ---
  duration_ms: 1.8866
  type: 'test'
  ...
# Subtest: repair prompt carries the prop syntax only when an [A5] effect error is present
ok 73 - repair prompt carries the prop syntax only when an [A5] effect error is present
  ---
  duration_ms: 4.4833
  type: 'test'
  ...
# Subtest: technique keywords match whole words only ("chakra đỏ" is not inside "chakra dồi dào")
ok 74 - technique keywords match whole words only ("chakra đỏ" is not inside "chakra dồi dào")
  ---
  duration_ms: 2.5895
  type: 'test'
  ...
# (node:24144) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: single-scene sequential gate: IDE and API modes refuse to jump past an unapproved scene and run 1 scene at a time
ok 75 - single-scene sequential gate: IDE and API modes refuse to jump past an unapproved scene and run 1 scene at a time
  ---
  duration_ms: 8724.4806
  type: 'test'
  ...
# Subtest: stableDirection rollback + maxSceneCalls: mid-repair budget stop keeps valid Round-1 JSON on disk matching checkpointSha
ok 76 - stableDirection rollback + maxSceneCalls: mid-repair budget stop keeps valid Round-1 JSON on disk matching checkpointSha
  ---
  duration_ms: 1925.2225
  type: 'test'
  ...
# Subtest: brief & repair prompt upgrades: clone inventory dedup, elemental prop matching, and storyQuotes in repair prompt
ok 77 - brief & repair prompt upgrades: clone inventory dedup, elemental prop matching, and storyQuotes in repair prompt
  ---
  duration_ms: 15.228
  type: 'test'
  ...
# (node:21244) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: MCP mode=v2 exposes only the compact Working Layer v2 toolset (no legacy bloat)
ok 78 - MCP mode=v2 exposes only the compact Working Layer v2 toolset (no legacy bloat)
  ---
  duration_ms: 467.7043
  type: 'test'
  ...
1..78
# tests 78
# suites 0
# pass 78
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 29816.9516
```
