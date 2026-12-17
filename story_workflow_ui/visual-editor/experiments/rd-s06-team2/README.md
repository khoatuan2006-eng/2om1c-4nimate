# rd-s06-team2: Team Cloud 2 (hướng D, E, F)

Kết quả và khuyến nghị nằm ở `REPORT.md`. Bảng số và bằng chứng nhỏ ở `evidence/`. Ảnh và timeline đầy đủ ở ZIP ngoài Git
(`rd-s06-team2-results.zip`).

## Chuẩn bị (một lần, cần mạng)

Chạy từ `story_workflow_ui/` ở commit của nhánh này:

1. `npm ci`
2. Remotion 4.0.515 cần chrome-headless-shell 149.0.7790.0 tại
   `node_modules/.remotion/chrome-headless-shell/linux64/chrome-headless-shell-linux64/`, với file `VERSION` (nội dung `149.0.7790.0`) tại
   `node_modules/.remotion/chrome-headless-shell/VERSION`. Trên Windows là thư mục `win64` tương ứng.
3. Giải nén `S06-RD-baseline.zip` vào `story_workflow_ui/`, giữ nguyên `scratch/`. Gói này có V3 ở `scratch/RD-v3/runs/{C3,E2}` và đầu vào take3.

Sau đó mọi thứ chạy offline, không gọi mô hình, không TTS, không render video. Chỉ chụp ảnh tĩnh.

## Chạy cả đội

```bash
# Linux / macOS
visual-editor/experiments/rd-s06-team2/run-team.sh            # V3, D, E, F, bản tắt thành phần, bảng tổng hợp, test
visual-editor/experiments/rd-s06-team2/run-team.sh --holdout --blind
```

```powershell
# Windows PowerShell
.\visual-editor\experiments\rd-s06-team2\run-team.ps1
.\visual-editor\experiments\rd-s06-team2\run-team.ps1 --holdout --blind
```

Từng phần:

```bash
node visual-editor/experiments/rd-s06-team2/leader/run.mjs --agent f --source all            # một hướng
node visual-editor/experiments/rd-s06-team2/leader/run.mjs --agent f --source all --ablate   # bản tắt thành phần
node visual-editor/experiments/rd-s06-team2/leader/summary.mjs                               # bảng V3 so với các hướng
node visual-editor/experiments/rd-s06-team2/leader/holdout.mjs --cases visual-editor/experiments/rd-s06-team2/leader/holdout --agents d,e,f
node visual-editor/experiments/rd-s06-team2/leader/blind.mjs make --agents d,e,f,d-ablate --seed 7   # rồi viết blind/verdicts.json
node visual-editor/experiments/rd-s06-team2/leader/blind.mjs unmask
node --test 'visual-editor/experiments/rd-s06-team2/agents/f/*.test.mjs'                      # Node 22: dùng glob, không dùng thư mục
```

Khi chưa có `scratch/RD-v3`, loader dùng `scratch/RD-v3-rebuilt` và ghi provenance `rebuilt` vào mọi `metrics.json`.

## Cấu trúc

| Đường dẫn | Nội dung |
|---|---|
| `LOCK.json` | commit, hash đầu vào, baseline (thật), danh sách khung, ngân sách, hash nhãn ca ẩn, luật import của hướng |
| `shared/` | loader, chấm (bọc `cc10aaf` `makeGrader`), chụp ảnh có cache riêng cho từng hướng, danh sách khung, đo chi phí |
| `leader/` | `run.mjs`, `team.mjs`, `summary.mjs`, `holdout.mjs`, `blind.mjs`, `RUBRIC.md`, brief giao cho từng hướng, `holdout/` (builder, nhãn, 8 ca) |
| `agents/d` | vòng sửa từ ảnh thật (`opts.ablate` = tắt phản hồi ảnh) |
| `agents/e` | kế hoạch hành động, chạy qua thao tác Studio, so với DSL (`opts.ablate` = neo khai báo của DSL, không đọc/kiểm/rollback) |
| `agents/f` | sổ phân vai và đổi người, gắn FX vào người phát (`opts.ablate` = tắt đổi người) |
| `evidence/` | `summary.md/json`, kết quả ca ẩn (tự động và chấm bằng mắt), duyệt mù (`pairs`, `verdicts`, `mapping`, `review` từng hướng) |

Kết quả mỗi lượt nằm ở `scratch/rd-s06-team2/results/<hướng>[-ablate]/<C3|E2>/`: `timeline.json` (định dạng take3),
`findings.json`, `metrics.json` (commit, hash đầu vào, seed, chi phí, sửa tay, cut chưa giải), `log.json`, `review.csv`,
`frames/<khung>.jpg` (52 khung).

## Giới hạn

- Không đổi renderer, không thêm asset, không sửa dữ liệu production, không gọi mô hình.
- Hướng không import bộ chấm (`audit*`, `selector`, `continuity`, `criteria*`, `candidates`, `holdout*`, `fixtures*`, `shared/grade.mjs`).
- C3 không dùng asset nước 101 đến 104.
- `leader/holdout/holdout-build.mjs` giữ đường dẫn tuyệt đối của máy đã dựng ca. Sha của nó đã khóa trong `LOCK.json` nên không sửa.
