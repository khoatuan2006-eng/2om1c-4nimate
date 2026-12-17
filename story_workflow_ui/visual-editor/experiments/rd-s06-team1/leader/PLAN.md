# Team Cloud 1, RD S06: kế hoạch khóa trước khi các hướng bắt đầu

Leader viết file này trước khi giao việc cho A, B, C. Không sửa sau khi giao (sửa nào cũng ghi thêm ở cuối, có lý do).

## Baseline đã khóa

- Checkout: `cc10aaf1e494b3b9b52c9198616273f58dc99def` (Studio, compiler, evaluator). Phương án V3 sinh ở `2ab9003`.
- Gói `S06-RD-baseline.zip`: 43/43 SHA-256 khớp `SHA256SUMS` khi mở ở thư mục sạch (trong repo chỉ chép `scratch/`, nên
  `verify-baseline.mjs` báo 42/43, thiếu `README.txt` ở gốc gói, không phải lệch).
- Chấm lại hai `selected-timeline.json` bằng đường chấm bản ghép của cc10aaf (`makeGrader` = `auditTakeV2` +
  `continuityFindings`): C3 3 FAIL / 4 UNKNOWN, E2 12 FAIL / 0 UNKNOWN. Trùng từng luật, từng cut với `findings.json`
  gửi kèm. Kết quả: `scratch/rd-s06-team1/baseline/baseline-lock.json`.

## Bài toán (giống nhau cho A, B, C)

Cùng truyện, kho ảnh, thời lượng và Studio: làm hệ thống tự dựng hành động dễ hiểu, đúng người, đúng nguồn phát, đúng
diễn tiến và liên tục hơn V3, ít can thiệp, chi phí hợp lý. Mỗi hướng tự tạo cả hai timeline đầy đủ (C3 và E2), đi từ
đầu vào đến cảnh hoàn chỉnh.

- Đầu vào được dùng: timeline V3 của nguồn, template (`take3-preview.json`: shot, thời gian, lời dẫn), bảng asset và ảnh
  thật, `C3-instructions.txt`, danh sách asset được phép (C3: tập lõi 15 id; E2: tập lõi + nước 101–104). C3 không dùng
  asset nước của E2.
- Giữ nguyên: 14 cut, id, from/to, 1165 frame, 30 fps, lời dẫn. Không tạo tài nguyên mới, không sửa evaluator, không gọi
  model, không TTS, không render video, không khóa API. Được chụp ảnh tĩnh.
- Không hardcode S06, id cut, tên nhân vật, tọa độ đáp án, đáp án theo frame trong thuật toán. Mapping hoặc khai báo sự
  kiện bằng tay được phép nếu nằm trong file riêng và được tính là công sức thủ công.
- Solver không được import gì trong `s06-evaluation/` (trừ qua `shared/studio.mjs`: phép ánh xạ take → scene Studio) và
  không gọi bộ chấm bên trong vòng giải. Bộ chấm chỉ dùng để đo, qua `shared/measure.mjs`.

## Giao diện chung

```
node visual-editor/experiments/rd-s06-team1/agent-<x>/solve.mjs --source C3|E2 --in <timeline.json> --out <timeline.json> [--ablate]
```

Chạy offline, tất định. Đầu ra: `scratch/rd-s06-team1/results/agent-<x>/<C3|E2>/timeline.json` (định dạng take3), bản tắt
thành phần ở `results/agent-<x>-ablation/<SRC>/`. Leader chạy cùng lệnh trên ca ẩn sau khi code đóng băng.

## Ngân sách mỗi hướng

- Tối đa 2 vòng cải tiến trên tập phát triển (C3, E2), mỗi vòng là một lần xem kết quả (số chấm hoặc ảnh) rồi sửa giải
  pháp. Sửa lỗi cài đặt (crash, sai định dạng) ghi riêng, không tính vòng.
- Một phép thử tắt thành phần cốt lõi.
- Ghi: thời gian CPU và wall, RAM đỉnh, số ảnh mới chụp, cache hit, số lần sửa tay, số cut không giải được.

## Đo

- Bộ chấm cc10aaf nguyên trạng. FAIL và UNKNOWN tách riêng, theo cut, theo luật, toàn cảnh; số lỗi sửa được, lỗi mới, lỗi
  cũ còn lại so với V3; biên cut (C1–C4). Ứng viên không hợp lệ (sai cut, asset ngoài danh sách) bị loại.
- Cảnh báo chống gian lận (luôn công bố): bỏ hết một loại FX có trong V3, FX opacity < 0,6, FX thu nhỏ > 40%, tâm FX ra
  ngoài khung, bớt nhân vật.
- Ảnh: 51 mốc mỗi nguồn, giống nhau cho mọi hướng (`frameList`): đầu, giữa, cuối của 14 cut (42 mốc) cộng 215, 240, 300,
  390, 560, 735, 790, 810, 840, 885, 920 (phát lửa, cầu lửa bay, phát nước, khung va chạm, hơi nước).
- Chấm ảnh mù: leader ghép cặp V3 và từng hướng theo cut, đảo trái/phải ngẫu nhiên (seed ghi lại), giấu tên chiến lược;
  người đọc ảnh là một subagent riêng chỉ thấy ảnh cặp và lời dẫn. Bảng ánh xạ lưu riêng, chỉ mở sau khi có nhận xét.
- Mức nặng: `critical` sai người, che kín mặt chủ thể ngoài ý muốn, FX lời dẫn cần mà không thấy hoặc bị xóa, nguồn phát
  sai miệng; `major` sai hướng/thời điểm nhìn thấy rõ, đổi trang phục, FX phần lớn ra ngoài khung, khói/hơi nước quá sớm;
  `minor` lệch nhẹ, bố cục kém.

## Ca ẩn

8 ca biến đổi từ V3 bằng tài nguyên thật (3 ca đúng không cần sửa, 5 ca sai: đổi thứ tự lớp, đổi người, đổi quỹ đạo,
hai luồng một miệng, đổi trang phục). Seed 20261217. Dữ liệu và nhãn để ngoài repo đến khi code ba hướng đóng băng; chỉ
hash được khóa ở `leader/hidden-lock.json`. Vì C3/E2 đã được xem nhiều lần và ca ẩn vẫn là biến thể S06, đây là kiểm tra
nội bộ, không phải bằng chứng tổng quát hóa.

## Quy tắc đề nghị thay V3

Chỉ đề nghị khi ảnh mù tốt hơn, không có lỗi nghiêm trọng mới, mọi đánh đổi được công khai. Metric và mắt người mâu
thuẫn thì trình cả hai. Không hướng nào thắng thì giữ V3.
