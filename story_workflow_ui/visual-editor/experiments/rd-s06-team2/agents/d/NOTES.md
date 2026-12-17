# Agent D — Ghi chú (chi phí, giới hạn, tái lập)

## Số liệu (runner của leader, bộ chấm cc10aaf, đóng băng)

| Nguồn | V3 FAIL/UNKNOWN | D (ảnh) | sửa/mới/còn | D-ablate (khai báo) | sửa/mới/còn |
|---|---|---|---|---|---|
| C3 | 3 / 4 | 0 / 3 | 4 / 0 / 3 | 0 / 3 | 4 / 0 / 3 |
| E2 | 12 / 0 | 4 / 1 | 8 / 1 / 4 | 3 / 1 | 10 / 2 / 2 |

- C3 còn: 3 UNKNOWN ở b27.1 (nước chỉ là hiệu ứng cyan Studio vì C3 không được dùng asset nước 101–104) — không sửa được trong luật.
- E2 (ảnh) còn: S1 + S1count b27.1 (bộ chấm lấy đầu trục PCA của mask khai báo; dải nước xoay 90° có kết cấu ngang nên
  đầu PCA là đỉnh/đáy khối, khác mép phát nhìn thấy), S1count + D1-UNKNOWN b27.2, mới S1behind b27.2 (nước bị hơi nước 103 che,
  phép dời bị hoàn tác vì làm phần nhìn thấy giảm 0.87% → 0.35%).
- Cờ toàn vẹn C3: "b26.2 bớt 2 hiệu ứng Studio" — khói và sóng xung kích trước đoạn va chạm được dời/gộp sang b27.1 (không xóa:
  khói gộp vào khói sẵn có của b27.1, sóng xung kích chuyển sang b27.1).

## Chi phí

| Lần chạy | wall | CPU Node | RAM đỉnh | ảnh mới | cache hit | thời gian chụp |
|---|---|---|---|---|---|---|
| D C3 | 30.8 s | 24.1 s | 862 MB | 37 | 35 | 27.3 s |
| D E2 | 44.8 s | 17.6 s | 844 MB | 88 | 80 | 39.7 s |
| D-ablate C3 | 2.0 s | 2.6 s | 239 MB | 0 | 0 | 0 |
| D-ablate E2 | 2.0 s | 2.6 s | 841 MB | 0 | 0 | 0 |

Cache owner `d` được xóa trước lần chạy cuối, nên số ảnh mới là chi phí từ đầu (125 ảnh cho hai nguồn, dưới ngân sách 400).
Chromium chạy tiến trình riêng: thời gian của nó nằm trong wall/capture, không trong CPU Node. Dev runs (owner `d-dev`) không tính.
Trong E2 có 22 lần dùng dự phòng khai báo (layer bị che quá 60% — chủ yếu b27.2 dưới lớp hơi nước).

## Đầu vào thủ công

- Bảng từ khóa tiếng Việt trong `lib/req.mjs` (lửa/nước/miệng/phun/về phía/đón/tương ngộ/phân thân, số đếm): ~20 phút, chung cho
  lời dẫn tiếng Việt, không chứa tên nhân vật/cut/tọa độ. Danh tính nhân vật lấy từ `geometry.classify` (cho phép dùng).
- Không có chỉnh tay cut nào. Không có mapping đáp án.

## Cut chưa giải

- E2 b27.2 (nước dưới hơi nước: không đưa được điểm phát về miệng mà vẫn giữ nước nhìn thấy).
- C3 b27.1 (UNKNOWN cấu trúc: không có asset nước).

## Giới hạn

- Miệng/mặt vẫn lấy từ ô mặt khai báo (ảnh không định vị được miệng nếu không có mô hình); phản hồi ảnh chỉ đo FX.
- Danh tính (đổi asset) giống hệt ở hai nhánh — là sửa theo khai báo + lời dẫn, không phải theo ảnh.
- Phân tích lời dẫn là regex tiếng Việt đơn giản; câu phức (chủ ngữ ẩn qua nhiều đoạn lời) có thể sai. Ánh xạ thời gian câu
  → cut theo tỷ lệ vị trí chữ trong đoạn lời.
- Ảnh tĩnh ở 2 frame/cut (đầu, cuối); giữa cut nội suy. Chuyển động của cầu lửa thêm bằng một keyframe cuối, "đến đúng vị trí
  V3 đặt" — giữ bố cục V3 ở cuối cut nhưng tái dùng luôn chỗ cầu lửa áp sát mặt (C3 b26.2/b27.1 cuối cut đầu cầu chạm mép
  mặt Kisame; E2 b25.4 cầu nằm sau Kisame, đi xuyên người — có từ V3, không bị đo là phủ mặt vì mặt vẽ đè lên cầu).
- Bộ chấm ưa nhánh ablate ở E2 (3F so với 4F) vì nó đo đúng định nghĩa khai báo; trên ảnh nhánh ablate ở b27.1 cho nước
  ra sau người rồi trôi lên trên đầu Kisame — đọc kém hơn. Cần người/mô hình đọc ảnh mù để phân xử.
- Asset nước 102 dày gấp 1.78 lần chiều dài khi xoay 90°: không có cách nào làm một tia mảnh; đây là giới hạn asset.

## Cần Team Local gọi mô hình thật

- Phân xử ảnh mù b27.1 E2 giữa D và D-ablate (mép phát nhìn thấy vs đầu trục PCA).
- Định vị miệng mở trên ảnh (thay ô mặt khai báo) và nhận diện danh tính trên ảnh (hiện dựa vào tên asset).
- Đọc lời dẫn thành yêu cầu (thay regex) để kiểm tra phần yêu cầu không bị sai trên cảnh khác.

## Tái lập từ đầu

```
cd /home/claude/2om1c-4nimate/story_workflow_ui
rm -rf scratch/rd-s06-team2/cache/d scratch/rd-s06-team2/cache/d-ablate
node visual-editor/experiments/rd-s06-team2/leader/run.mjs --agent d --source all
node visual-editor/experiments/rd-s06-team2/leader/run.mjs --agent d --source all --ablate
node --test visual-editor/experiments/rd-s06-team2/agents/d/
```
(`node --test <thư mục>/` trên Node 22 chạy `index.js` của thư mục; file đó chỉ import `d.test.mjs`.)

Ghi chú: `video-system/RESUME.md` cần Studio/SQLite cục bộ để chạy lệnh trạng thái — không có ở đây, bỏ qua.
Không thấy lỗi trong `shared/` hay `leader/`.
