# RD S06 Team Cloud 1: báo cáo (A, B, C so với V3)

Nhánh `cloud/rd-s06-system-1`, tách từ `cc10aaf`. Evaluator `cc10aaf` giữ nguyên, không sửa. Không đọc code hay kết quả
của Team 2. Baseline: zip `S06-RD-baseline` khớp 43/43 SHA, chấm lại V3 ra đúng C3 3 FAIL/4 UNKNOWN và E2 12 FAIL/0 UNKNOWN.

Ba hướng chạy bằng ba subagent song song thật (công cụ Agent, loại general-purpose), mỗi subagent chỉ thấy thư mục của
mình: A `ae7cbe6906494f54d`, B `a66546488eb8daade`, C `a6d23a2b5a407ae58`. Mỗi hướng dùng 2 vòng cải tiến và 1 ablation.
Chấm ảnh mù do 3 subagent khác làm (`afc593704df12b9cc`, `a59e8267c50906aea`, `ae3262230b73b8baa`), mỗi người 28 cặp.

## Bảng so sánh

FAIL/UNKNOWN theo evaluator cc10aaf (leader đo lại). "Sửa/mới" so với V3 theo khóa luật@cut. Ảnh mù: thắng/hòa/thua so
với V3 trên 14 cut. Ca ẩn: số ca đạt trên 8. Cảnh báo: chống gian lận (FX bị bỏ, mờ dưới 0.6, thu nhỏ quá 40%, ra ngoài khung).

| Hướng | C3 F/U | E2 F/U | Sửa/mới C3 | Sửa/mới E2 | Ảnh mù C3 | Ảnh mù E2 | Ca ẩn | Cảnh báo C3/E2 | Thời gian chạy |
|---|---|---|---|---|---|---|---|---|---|
| V3 | 3/4 | 12/0 | | | | | | 0/0 | |
| A quan hệ người và hành động | **0/3** | **0/2** | 4/0 | 10/0 | 5/3/6 | 12/1/1 | 8/8 (*) | 0/0 | 0.2 đến 0.4 s |
| B giải ràng buộc đồng thời | **0/3** | 6/1 | 4/0 | 9/4 | **5/6/3** | **13/1/0** | 7/8 | 0/0 | 1.7 đến 2.3 s |
| C lập kế hoạch ngược | **0/3** | 10/2 | 4/0 | 7/7 | 5/7/2 | 12/2/0 | 7/8 | 2/12 | 0.2 đến 0.3 s |
| A ablation | 0/3 | 9/1 | 4/0 | 7/4 | | | | 0/5 | |
| B ablation | 1/5 | 13/0 | 2/1 | 8/9 | | | | 0/0 | |
| C ablation | 2/3 | 10/2 | 2/0 | 8/8 | | | | 2/23 | |

(*) A cho ra timeline y hệt nhau ở cả 8 ca ẩn và ở V3 gốc: A dựng lại cảnh từ lời dẫn và danh mục asset, không dùng bố
cục đầu vào. Vì vậy ca ẩn không kiểm tra được độ bền của A, và A cũng không giữ một thay đổi hợp lệ (H3 dời +40 px bị bỏ).

Chi phí: không chụp ảnh mới trong solver, RAM tối đa 232 MB (B), không sửa tay timeline. Khai báo tay (alias, từ tư thế,
sự kiện neo vào cụm từ lời dẫn, không có id cut hay tọa độ): A 33, B 28, C 51 mục. Cut chưa giải: C ở C3 có 2 cut nước.
Chạy lại 12 lần (3 hướng × 2 nguồn × đủ/ablation) ra byte giống hệt. Test: 25/25 qua.

## Giả thuyết

- **A, ràng buộc người và hành động: được ủng hộ cho E2, không có tác dụng ở C3.** Tắt phần danh tính, E2 từ 0/2 lên 9/1
  và 2 cut không giải được. Bỏ alias tên thì E2 5/2. C3 không đổi khi ablation (0/3), nên lợi ích ở C3 đến từ phần biên
  dịch sự kiện chứ không phải danh tính. Đổi lại, ảnh C3 thua V3 ở 6 cut, 3 lỗi nặng: hai phân thân đứng yên lúc ngả và lao
  (b24.3), cầu lửa gần như không bay (b25.2), mất chakra của Kisame (b26.1).
- **B, giải đồng thời toàn cảnh: được ủng hộ.** Giải riêng từng cut (ablation) làm C3 tệ đi (0/3 lên 1/5) và E2 tệ đi
  (6/1 lên 13/0). Ảnh tốt nhất ở cả hai nguồn, không thua nặng cut nào. 4 lỗi mới ở E2: 2 lỗi ở b24.4 là B không đồng ý với
  evaluator về hướng mặt của asset 87, 2 lỗi S1behind ở b27.1 và b27.2 trùng với cái mắt thấy: dải nước treo cao, phủ lên
  đầu và mặt Kisame.
- **C, lập kế hoạch ngược từ kết quả: được ủng hộ một phần ở C3, bị bác ở E2.** Tắt mốc đích làm C3 tệ đi (0/3 lên 2/3),
  E2 giữ 10/2 nhưng lỗi khác. C dựa vào việc thu nhỏ FX: cầu lửa E2 350 lên 204 px, dòng nước bắt đầu từ 14 px. Đây là
  điều đề cấm dùng để giảm lỗi, nên kết quả E2 của C không dùng được.

## Ca ẩn (khóa nhãn trước, chạy sau khi đóng băng code)

8 ca, hash khớp `leader/hidden/LOCK.json`. H1 cầu lửa quay ngược, H2 hai luồng một miệng, H6 Naruto đứng chỗ Kisame, H8
luồng lửa nằm sau thân: cả ba hướng đều sửa được. H3, H4, H5 thay đổi hợp lệ: không hướng nào tạo lỗi mới. H7 đổi trang
phục một cut (evaluator không bắt được, leader xem ảnh): A sửa, B và C giữ nguyên asset 87 nên trượt.

## Lỗi còn lại (theo ảnh, leader xem 51 frame mỗi bản)

- C3, mọi hướng: không có asset dòng nước trong bộ C3, nên "nước phun từ miệng Kisame" chỉ là quầng xanh. Chưa diễn đạt được.
- C3, B: quầng nước phủ mặt Kisame (735 đến 840), Kisame mờ dần lúc va chạm (870 đến 920), giống V3.
- E2, A: nước là quả cầu 101 và quầng ở chân, không thành dòng (A tránh asset 102 vì che mặt). Hơi nước nhỏ hơn lời dẫn
  "khổng lồ" (thua V3 nhẹ ở b27.3).
- E2, b24.4, A và C: luồng lửa của phân thân trái băng ngang miệng phân thân phải, nhìn vẫn như hai luồng một miệng. B tách
  được hai luồng nhưng hai phân thân chồng lên nhau.
- E2, B: dải nước 102 treo cao, che đầu Kisame (b27.1, b27.2).
- Evaluator và mắt không khớp: hướng mặt của asset 87 ở b24.4 (B, C). Ảnh mù chỉ so từng hướng với V3, không so các hướng với
  nhau. Ở E2, V3 dùng Naruto thay Kisame ở hầu hết cut, nên lỗi này át các lỗi nhỏ hơn khi chấm.
- `agent-b/solve.mjs` dòng 88 có giá trị mặc định `'kisame'` và `'naruto'` khi khai báo thiếu. Đây là hardcode tên nhân vật
  nhỏ, chỉ dùng khi khai báo không có mục `fireJet`; ở S06 khai báo có, nên không ảnh hưởng kết quả.

## Có nên thay V3 không

Không thay V3 bằng một hướng duy nhất. Không hướng nào đạt điều kiện ở cả hai nguồn:

- **E2: A đạt.** Ảnh thắng 12, thua 1 (nhẹ), evaluator 0 lỗi mới, 0 cảnh báo. Đánh đổi: nước và hơi nước yếu hơn lời dẫn.
  B có ảnh tốt hơn một chút nhưng thêm lỗi nước che đầu. C bị loại vì thu nhỏ FX.
- **C3: B đạt.** Ảnh thắng 5, thua 3 (đều nhẹ), evaluator 0 lỗi mới. A có 3 lỗi nặng về chuyển động, C có 1 lỗi nặng (cầu
  lửa kẹt ở mép trái b25.4) và cảnh báo thu nhỏ.

Hướng tiếp theo nên ghép phần danh tính và trang phục của A với bộ giải lịch chuyển động toàn cảnh của B.

## Cần Team Local thử bằng gọi model

Cả ba hướng đều dựa vào khai báo tay (28 đến 51 mục). Cần gọi model thật để biết model có tự sinh được các mục này không:
alias tên nhân vật từ tên asset, sự kiện neo vào cụm từ lời dẫn, từ khóa tư thế, và nhận ra hướng mặt hay trang phục của
asset từ ảnh (chỗ evaluator và B, C không đồng ý). Báo cáo này không suy ra năng lực của DeepSeek.

## Tệp

- Code: `agent-a/`, `agent-b/`, `agent-c/` (mỗi thư mục có HYPOTHESIS, LOG có sha256 đóng băng, RESULT, declarations),
  `shared/` (đo, chụp ảnh, kiểm tra), `leader/` (baseline, ca ẩn, ảnh mù, tổng hợp).
- Số liệu nhỏ: `leader/outputs/` (comparison.json, hidden-results.json, phiếu chấm mù và mapping, findings, metrics và
  review.csv của từng thư mục kết quả).
- Kết quả lớn (timeline, frame, cặp ảnh mù): ZIP ngoài Git, `rd-s06-team1-results.zip`.
- Lệnh chạy lại: `run-team1.sh` (Linux, đã chạy thử) và `run-team1.ps1` (PowerShell, chưa chạy thử vì máy này không có pwsh).
