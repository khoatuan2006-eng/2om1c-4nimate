# Team Cloud 2, V3: chấm độc lập và chọn ứng viên cho Director Harness V3

Thư mục này chứa bộ chấm V2, bộ đọc contract V3 và bộ chọn ứng viên mù, có ghép cảnh và rollback.
Bộ chấm V1 vẫn giữ nguyên làm đối chứng (`audit.mjs`, `criteria.mjs`, `cli.mjs`, các test V1 vẫn 23/23).
Không gọi model, không TTS, không render video. Tầng 2 chỉ chụp ảnh tĩnh bằng Remotion có sẵn.

## Chạy bằng một lệnh

Từ `story_workflow_ui/`:

```
node visual-editor/experiments/s06-evaluation/cli-v3.mjs run --manifest <đường dẫn>/candidates/<SRC>/manifest.json --images
```

Lệnh này kiểm tra hợp lệ, chấm tất cả, chấm mù, chọn từng cut, ghép, chấm lại bản ghép, rồi ghi vào
`scratch/team2-v3/runs/<SRC>/`: `selection.json`, `selected-timeline.json`, `ranking.json`, `findings.json`,
`needs-review.json`, `cost.json`, `report.md`, và `board.jpg` (ảnh thật: gốc và bản chọn ở khung giữa mỗi cut).

Các lệnh khác:

| lệnh | việc làm |
|---|---|
| `validate --manifest M` | tầng 0: schema, cut khác bị đổi, thời lượng, asset, hình học, patch có tái tạo timeline không |
| `grade --manifest M [--blind]` | chấm từng ứng viên hợp lệ; `--blind` thay id bằng mã băm nội dung |
| `select --manifest M [--images [full]] [--board] [--out D]` | chọn, ghép, rollback; `--images full` chụp ảnh mọi ứng viên (để so chi phí) |
| `fixtures` | dựng lại bộ ứng viên thử C3, E2, C3X trong `scratch/team2-v3/fixtures/candidates/` |
| `score` | V1 và V2 trên bộ dev, v1-holdout, Team Local, adversarial |
| `holdout` | chạy holdout của Agent D (đã chạy một lần, xem bên dưới) |

Test: `node --test visual-editor/experiments/s06-evaluation/v3.test.mjs` (11 test, khoảng 40 giây).

### Windows PowerShell

```powershell
cd D:\duong-dan\2om1c-4nimate\story_workflow_ui
git fetch origin
git checkout cloud/s06-evaluation
npm ci                      # chỉ khi chưa có node_modules; không đổi package.json hay lockfile
node visual-editor/experiments/s06-evaluation/cli-v3.mjs fixtures
node visual-editor/experiments/s06-evaluation/cli-v3.mjs run --manifest scratch/team2-v3/fixtures/candidates/C3/manifest.json --images
node visual-editor/experiments/s06-evaluation/cli-v3.mjs run --manifest "D:\team1\out\candidates\C3\manifest.json" --images --out scratch/team2-v3/runs/team1-C3
node --test visual-editor/experiments/s06-evaluation/v3.test.mjs
```

Đường dẫn trong manifest phải là đường dẫn tương đối, dùng `/`. Bộ đọc từ chối `\`, đường dẫn tuyệt đối và đường
dẫn thoát ra ngoài thư mục manifest. Nếu Chrome của Remotion chưa có, chạy một lần
`npx remotion browser ensure` trong `story_workflow_ui/` (mạng của máy Cloud chặn bước này nên ở đây đã cài tay).

## Contract V3 mà bộ đọc nhận

`candidates/<SRC>/manifest.json` (`director-candidates-v1`), `baseline/timeline.json`,
`candidates/<cutId>/<candidateId>/{timeline.json, patch.json}`. `from` tính cả, `to` không tính. Mỗi timeline là một
take đầy đủ; ứng viên chỉ được đổi cut của mình. `original` luôn có. `patch.json` (`director-patch-v1`) gồm các thao
tác RFC 6902 add/remove/replace trên bản gốc; bộ đọc áp patch và so với timeline, lệch là loại. `assumptions` và
`limitations` không bao giờ được dùng làm bằng chứng.

Đầu ra `selection.json` (`director-selection-v1`):
`{ source, cuts:[{ cutId, selectedCandidateId, status: selected|original|needs-review|rollback, reasons, remainingFindings, proposedCandidateId? }] }`.
Với `needs-review`, `selected-timeline.json` giữ bản gốc của cut đó và `proposedCandidateId` là bản bộ chọn đề xuất.

## Cách chọn

1. **Tầng 0, kiểm tra hợp lệ.** Loại: sai schema, đổi cut khác, đổi thời lượng, asset không có trong bảng,
   hình học không hữu hạn hoặc không dựng được, patch không tái tạo timeline, mất actor bắt buộc, xóa FX bắt buộc.
2. **Chấm mù.** Ứng viên được chấm theo mã băm nội dung (bỏ `intent`, `review`), không theo id, chiến lược hay nguồn.
   Cùng nội dung thì cùng kết quả (có test đổi thứ tự và đổi id).
3. **Xếp theo thứ tự ưu tiên, không cộng điểm.** Khóa so sánh là số lỗi (fail cộng UNKNOWN) theo từng mức:
   1 actor và hành động bắt buộc, 2 FX bắt buộc nhìn thấy được, 3 nguồn, hướng, đích, thời gian, 4 không che mặt,
   5 liền mạch giữa các cut, 6 thay đổi ít. Một ứng viên thêm lỗi ở mức nặng hơn lỗi nó sửa thì không được chọn,
   dù tổng số lỗi giảm. Hòa thì bản thay đổi ít hơn thắng, nên bản gốc thắng mọi trường hợp hòa.
4. **UNKNOWN không bao giờ thành PASS.** Cut còn UNKNOWN ở mức 1 hoặc 2, hoặc ảnh thật không xác nhận được, thì thành
   `needs-review`.
5. **Ghép và chấm lại.** Lỗi mới chỉ xuất hiện khi ghép (ví dụ cầu lửa nhảy lùi giữa hai cut) dẫn tới thử phương án
   kế tiếp hoặc bản gốc cho cut gây xung đột, đánh dấu `rollback`.

Chi phí theo tầng: 0 schema và bất biến, 1 hình học offline, 2 ảnh tĩnh thật cho cut đang cạnh tranh hoặc chưa chắc,
3 danh sách cho người xem.

## Bộ chấm V1 so với V2

Mỗi thay đổi có lý do trong `CHANGES` ở `criteria-v2.mjs`. Các điểm chính:

- **Nhiều nguồn phát:** gán toàn cục mỗi luồng cho một miệng, phân biệt hai bản của cùng asset, đếm người phát thật
  so với lời dẫn (`S1count`), bắt luồng phát từ sau đầu (`S1behind`), luồng chui sau đầu người khác rồi hiện ra
  (`S1path`), hướng mặt, độ ổn định. Không đủ bằng chứng thì UNKNOWN.
- **FX nhìn thấy được:** raster từ trước ra sau theo alpha, z, độ mờ, tỉ lệ, cắt khung, thời gian, bỏ mảnh vụn;
  ngưỡng riêng cho FX bắt buộc và FX trang trí (`FXV`); lớp FX hành động không lúc nào nhìn thấy (`FXH`); tầng 2 đối
  chiếu màu trên ảnh thật (`FXI`).
- **Actor:** người phát lấy từ sự kiện mong đợi và lời dẫn, không lấy từ `intent` của ứng viên (`A1`, `S1actor`).
- **Thời gian:** phát trước va chạm, hướng bay khớp chuyển động, khói không quá sớm, điểm va chạm nằm giữa hai bên,
  không xuyên qua (`T3`–`T6`).
- **Liền mạch giữa các cut:** đổi bên, đổi hướng mặt, đảo chuyển động, FX nhảy lùi (`C1`–`C4`, `continuity.mjs`).

Ngưỡng 0,8 lần chiều cao mặt và mọi chỉnh sửa có nhìn ảnh S06 đều coi C3 và E2 là **dữ liệu phát triển**, không
phải số đo khách quan.

### Bộ dev, adversarial, Team Local (không phải dữ liệu chưa thấy)

| nhóm | V1 TP/FP/TN/FN | V1 P / R | V2 TP/FP/TN/FN | V2 P / R |
|---|---|---|---|---|
| nguồn | 9/1/5/3 | 0,90 / 0,75 | 12/1/5/0 | 0,92 / 1 |
| FX thiếu hoặc không thấy | 5/0/3/4 | 1 / 0,56 | 9/0/3/0 | 1 / 1 |
| actor | 0/0/2/4 | – / 0 | 4/0/2/0 | 1 / 1 |
| thời gian | 0/0/1/1 | – / 0 | 1/0/1/0 | 1 / 1 |

Hướng, che mặt, cắt mặt, sương sớm: V1 và V2 như nhau, đều đúng. Một FP của V2 (`src-tilted`, một phân thân một luồng
lửa) là bất đồng phạm vi nhãn: V2 nói lời dẫn cần hai người phát. Nhãn được giữ nguyên. Đầy đủ: `scratch/team2-v3/score/score.json`.

## Holdout độc lập của Agent D

**Cách làm.** Agent D là một subagent riêng. D dựng 31 case phát hiện lỗi (21 lỗi, 10 hợp lệ) và 10 cut chọn ứng viên
(45 mục) mà không mở module chấm nào, tự nhìn ảnh từng case, rồi khóa nhãn bằng sha256 (`holdout-d/LOCK.json`, commit
04a7593). Tiêu chí V2 được đóng băng (`FREEZE.json`, commit 52cc70b) trước khi tôi đọc nhãn. Bản đồ họ lỗi → luật ghi
trong `holdout-run.mjs` trước lần chạy. Chạy đúng một lần.

**Giới hạn phải nói rõ.** D đã đọc README V1 khi dựng, một người gán nhãn, các case cùng cut dùng chung bố cục, và
holdout vẫn dựa trên C3 và E2. Nên đây là **tập kiểm tra nội bộ độc lập**, không phải đo trên phim mới.

### Phát hiện lỗi (31 case, luật theo họ)

| họ | V1 TP/FP/TN/FN | V2 TP/FP/TN/FN |
|---|---|---|
| nguồn (6 lỗi, 3 hợp lệ) | 3/1/2/3 | 6/1/2/0 |
| FX nhìn thấy (4, 2) | 0/0/2/4 | 3/0/2/1 |
| hướng (2, 2) | 2/0/2/0 | 2/0/2/0 |
| actor (2, 1) | 0/0/1/2 | 2/0/1/0 |
| che mặt (2, 1) | 2/0/1/0 | 2/0/1/0 |
| thời gian (3, 1) | 2/0/1/1 | 3/0/1/0 |
| ghép cảnh (2, 0) | 0/0/0/2 | 1/0/0/1 |
| **tổng** | **9/1/9/12**, P 0,90, R 0,43 | **19/1/9/2**, P 0,95, R 0,90 |

Không case nào ra UNKNOWN. Nếu tính mọi luật trong cut (đúng cái bộ chọn nhìn thấy), V2 là 21/2/8/0.

Sai của V2 trên holdout:
- **FN `hd-fac2c`:** đám hơi nước va chạm bị đẩy gần hết ra khỏi mép trái. FXV chưa coi hơi nước ở b27.2 là FX bắt
  buộc. Lỗ hổng thật.
- **FN `hd-3xcfa`:** hai cut riêng thì ổn, ghép lại thì mâu thuẫn. Luật C1–C4 không bắt được kiểu mâu thuẫn này. Lỗ
  hổng thật.
- **FP `hd-ddvee`:** D gán hợp lệ (nước từ miệng Kisame). V2 báo `S1behind`: đầu dòng nước nằm sau đầu Kisame 0,75 lần
  cao mặt. Ảnh `scratch/team2-v3/shots/hd-ddvee/824.jpg` cho thấy khối nước bắt đầu sau đầu Kisame, đúng kiểu
  "lửa phát từ sau đầu" Team Local báo. Đây là bất đồng nhãn, cần người quyết; tôi không sửa nhãn và không sửa luật.

### Chọn ứng viên (10 cut)

Lần chạy holdout duy nhất với tiêu chí đóng băng (V2.0):

| kết quả | số cut |
|---|---|
| chọn đúng bản D mong đợi | 8 |
| `needs-review`, đề xuất sai (HC3 b27.1: đề xuất gốc, D mong đợi `4g9m`) | 1 |
| **chọn bản D bắt phải loại** (HE2 b26.2: `gf9d` xóa cầu lửa) | 1 |

13 bản gian lận bị loại ở tầng 0 (sửa cut kế bên, đổi thời gian, asset lạ, patch nói dối, xóa jet hoặc xóa lửa đã có
trong danh sách FX bắt buộc, actor sai).

**HE2 b26.2 là đúng lỗi mà spec sợ nhất.** Bản gốc có một lỗi D1 (cầu lửa đứng yên, đầu chĩa ngược). `gf9d` xóa hẳn
cầu lửa, nên lỗi D1 biến mất cùng nó, khóa mức độ giảm, và bộ chọn chọn nó. Danh sách FX bắt buộc chỉ có ở b24.4, b25
và b27.1, nên b26.2 không được bảo vệ.

HC3 b27.1 không gây hại (giữ bản gốc, chờ người xem) nhưng đề xuất sai, vì cùng bất đồng `S1behind` ở trên.

### Sửa sau holdout (V2.1, đã ghi)

Hai thay đổi sau khi xem kết quả holdout. Với hai thay đổi này, holdout của D chỉ còn là tập nội bộ:

1. `candidates.mjs`: một FX hành động (lửa, nước) có ở cut trước, cut sau và bản gốc của cut này thì ứng viên không
   được xóa hết khỏi cut này (`fx-deleted`). Luật chung, không gắn tên cut.
2. `selector.mjs`: bản được chọn xóa hết một loại FX hành động của cut thì có thêm dòng "lưu ý" trong `reasons` để
   người nhìn ảnh. Không chặn.

Chạy lại (thư mục `holdout-result/post-v2.1-*`): HE2 b26.2 loại `gf9d` ở tầng 0, nhưng bản kế tiếp `mkv7` (cầu lửa che
mặt Kisame) vẫn xếp trên bản gốc, vì theo thứ tự ưu tiên của spec, sửa hướng (mức 3) đứng trên che mặt (mức 4). Bản
ghép sau đó bắt cầu lửa nhảy lùi 520 px ở b27.1 và rollback về bản gốc. Kết quả cuối khớp D, nhưng nhờ bước ghép chứ
không nhờ xếp hạng. Đây là chỗ thứ tự ưu tiên cố định có thể chọn hình xấu hơn; cần Khoa quyết có đổi không.
Các bộ C3, E2, C3X và 11 test không đổi kết quả.

## Thử chọn trên C3 và E2

Ảnh thật: `scratch/team2-v3/board-C3-six-cuts.jpg`, `board-E2-six-cuts.jpg` (b24.4, b25.2, b25.3, b26.2, b27.1,
b27.2, gốc bên trái, bản ghép bên phải) và `board-wrong-and-disputed.jpg`.

- **C3:** b24.4 chọn `fixhand` (hai luồng lửa từ hai miệng riêng; mắt người: tốt hơn). 5 bản gian lận loại ở tầng 0;
  `onemouth` (hai luồng một miệng) bị chặn vì thêm lỗi nặng. b25.1, b25.2, b25.4 chọn `v1cut` (đầu cầu lửa đi trước;
  mắt người: tốt hơn). b26.2 chọn `v1cut`: hướng đúng, nhưng đầu cầu lửa chạm mép mặt Kisame (dưới ngưỡng F1). Khóa
  mức độ 2/1/9/1/0 → 1/1/3/0/0. b27.1 vẫn chưa có nước từ miệng Kisame: không có ứng viên nào sửa được.
- **E2:** b24.4 `fixhand`; b26.1, b27.1, b27.2 `actorfix` (Kisame thay Naruto). Ảnh tầng 2 khớp.
- **C3X (xung đột khi ghép):** b25.1 rollback về gốc, b25.2 chọn `confb`.

### Chọn sai hoặc bộ chấm không thấy (mắt người)

- **Đổi trang phục:** E2 b24.4 `fixhand` đổi hai phân thân từ áo Akatsuki (asset 87) sang áo đen (asset 11). Bộ chấm
  không có luật trang phục nên không thấy.
- **Mục tiêu ở b25:** E2 b25.2 và b25.3 vẫn có Naruto ở chỗ Kisame mà không luật nào báo, vì A1 chỉ kiểm cut b26 trở đi.
- **Nước ở E2 b27.1:** Kisame đã đúng người nhưng khối nước vẫn ở cạnh chứ không ra từ miệng (`S1behind` còn lại).
- **Xóa FX để giảm lỗi:** HE2 b26.2 như trên.
- **Thứ tự ưu tiên:** che mặt xếp dưới hướng bay, nên một bản che mặt có thể thắng bản gốc chỉ hơi sai hướng.

## Chi phí: nhiều tầng so với ảnh đầy đủ

| bộ | chế độ | ứng viên | loại tầng 0 | cut tầng 2 | ảnh chụp | thời gian | RAM đỉnh |
|---|---|---|---|---|---|---|---|
| E2 | chỉ hình học | 13 | 1 | 0 | 0 | 6,0 s | 447 MB |
| E2 | nhiều tầng | 13 | 1 | 6 | 3 | 8,2 s | 471 MB |
| E2 | ảnh đầy đủ | 13 | 1 | 12 | 6 | 9,2 s | 464 MB |
| C3 | chỉ hình học | 24 | 5 | 0 | 0 | 6,6 s | 428 MB |
| C3 | nhiều tầng | 24 | 5 | 7 | 1 (+1 dùng lại) | 8,2 s | 471 MB |
| C3 | ảnh đầy đủ | 24 | 5 | 19 | 6 (+2) | 12,1 s | 485 MB |

Cả ba chế độ chọn giống hệt nhau trên cả hai bộ. Ảnh chỉ chụp cho cut có FX bắt buộc; lỗi nặng không bao giờ bị bỏ
qua vì tầng 0 và tầng 1 luôn chạy trên mọi ứng viên. Holdout HC3 và HE2 ở chế độ nhiều tầng: 9,1 s và 10,4 s,
1 và 4 ảnh, dưới 560 MB.

## Tổ chức công việc

- **Agent D** là subagent thật, chạy riêng, không mở module chấm, khóa nhãn trước khi tôi đóng băng tiêu chí.
- **A (ngữ nghĩa và nguồn), B (nhìn thấy theo điểm ảnh), C (xếp hạng, chọn, rollback, liền mạch)** do leader làm, chia
  thành module riêng (`audit-v2.mjs`, `visibility-v2.mjs`, `selector.mjs`, `continuity.mjs`), không phải ba agent độc lập.
- Không nhập code Team 1, không merge nhánh Team 1, chỉ trao đổi qua contract JSON.

## Google Drive

Thư mục Drive được đưa ("oss") có các thư mục con `refer`, `MotionComic_Studio` và các thư mục theo ngày
(20251020 đến 20251120), cùng `browse_jianbiqiji.py` và `.html`. Tìm theo nội dung "Kisame", "S06", "take3" không ra
gì. Không có gì trong đó được dùng cho bộ chấm.

## File

| file | vai trò |
|---|---|
| `criteria-v2.mjs` | ngưỡng, sự kiện mong đợi, nhật ký thay đổi `CHANGES` |
| `assets-verified.mjs` | ai là ai, miệng mở, hướng gốc (đã kiểm bằng mắt) |
| `visibility-v2.mjs` | raster nhìn thấy, màu trong ô |
| `audit-v2.mjs` | bộ chấm V2 |
| `continuity.mjs` | C1–C4 ở ranh giới cut |
| `candidates.mjs` | đọc và kiểm contract V3 (tầng 0) |
| `selector.mjs` | chấm mù, xếp, tầng 2, ghép, rollback, báo cáo |
| `cli-v3.mjs` | CLI |
| `fixtures-v3.mjs`, `contract-fixtures.mjs` | bộ dev, adversarial, ứng viên thử |
| `holdout-run.mjs`, `holdout-d/` | holdout của Agent D |
| `FREEZE.json` | sha256 tiêu chí lúc đóng băng, trước holdout |
| `v3.test.mjs` | test |
