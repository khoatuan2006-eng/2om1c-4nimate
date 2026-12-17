# RESULT — Agent B (Team Cloud 1, RD S06): giải đồng thời các ràng buộc

## Giả thuyết
Lỗi của V3 sinh ra vì mỗi chỗ được sửa riêng, nên vị trí, camera, thứ tự lớp và quỹ đạo mâu thuẫn nhau qua các frame và các ranh giới cut. Giải mọi biến hình học của toàn cảnh cùng lúc, với ràng buộc cứng và mềm và phương án giữ gốc khi vô nghiệm, thì sẽ ít lỗi hơn so với giải riêng từng cut.

**Kết luận: được ủng hộ một phần.** Giải đồng thời tốt hơn rõ rệt so với giải riêng từng cut trên cả hai nguồn. Nó xóa hẳn các lỗi nhất quán: nhảy vị trí hoặc quay mặt qua ranh giới cut (C1/C2), cầu lửa đứng yên hoặc bay ngược (D1), và nhận sai nhân vật (A1). Nhưng các lỗi còn lại của E2 (nguồn nước/S1) là lỗi mô hình hình học của một asset dòng nước rộng. Giải đồng thời không giải quyết được nhóm lỗi này.

## Cơ chế (tóm tắt, chi tiết trong README.md, mã solve.mjs/model.mjs)
- Các mốc sự kiện được tính tỉ lệ theo lời kể. Từng mốc khai báo tay và được đếm, tất cả nằm trong declarations.json.
- Dữ kiện asset lấy từ mask: nguồn của tia lửa, hướng đầu của cầu lửa, trục dòng nước, hướng mặt, vị trí miệng, và cụm trang phục (tính từ histogram màu thân).
- Năng lượng toàn cảnh gồm hai loại:
  - Ràng buộc cứng: đúng người, nguồn ở miệng, cầu lửa trong khung và hướng về mục tiêu, che mặt quá 0.25, không đổi hướng bay qua ranh giới cut, và một số ràng buộc khác.
  - Ràng buộc mềm: nhảy track, mép khung, giữ gần bản gốc.
- Cách giải, theo bốn bước:
  1. Bầu chọn chung cho trục cảnh và cho vai của từng track. Mỗi track chọn asset nhất quán theo trang phục.
  2. Chiếu quỹ đạo cầu lửa thành một dãy khoảng cách tính theo chiều cao mặt, giải bằng gradient có chiếu trên mọi keyframe của mọi cut. Dòng nước bám miệng. Hơi nước nở ra từ điểm gặp. Thứ tự lớp tuân theo luật.
  3. Tìm kiếm mẫu (dời, dời cả track, co dãn, nghiêng, đổi lớp). Một bước chỉ được nhận khi làm giảm năng lượng toàn cảnh.
  4. Nếu vi phạm cứng do chính solver đếm tăng lên thì cut đó quay về bản gốc.
- Chế độ `--ablate` giải riêng từng cut: trục, vai và asset chọn theo từng cut, không có số hạng qua ranh giới, cầu lửa không có ràng buộc liên cut, và độ lệch neo dòng nước chọn theo từng cut.

## Số đo (shared/measure.mjs, evaluator cc10aaf, có chụp frame)
| | FAIL | UNKNOWN | so với V3 | sửa / mới / còn |
|---|---|---|---|---|
| V3 C3 | 3 | 4 | — | — |
| **B C3 đồng thời** | **0** | **3** | −3F −1U | 4 / 0 / 3 (cả 3 UNKNOWN: nước chỉ là proxy cyan của Studio, không đo được) |
| B C3 ablate | 1 | 5 | | 2 / 1 / 5 (D1@b26.2 vẫn FAIL) |
| V3 E2 | 12 | 0 | — | — |
| **B E2 đồng thời** | **6** | **1** | −6F +1U | 9 / 4 / 3 |
| B E2 ablate | 13 | 0 | | 8 / 9 / 4 |

E2 đồng thời:
- Đã sửa: A1@b26.1, A1@b27.1, A1@b27.2, D1@b26.1, D1@b26.2, S1@b27.1, S1@b27.2, C1@b27.1, C2@b27.1.
- Lỗi mới:
  - S1count@b24.4 và S1facing@b24.4: tôi lật asset 87 cho Naruto phun lửa về phía Kisame. Trên ảnh trông đúng, nhưng evaluator cho rằng hướng gốc của asset 87 ngược lại. Tôi giữ quyết định của mình và ghi đây là bất đồng.
  - S1behind@b27.1 và S1behind@b27.2: dải nước 102 rộng hơn chiều dài của nó. Đầu dải mà evaluator đo nằm phía trên hoặc sau đầu Kisame.
- Còn lại: S1count@b27.1 và S1count@b27.2. D1@b27.2 chuyển từ FAIL sang UNKNOWN.

Kiểm tra hợp lệ (validation): ok, không lỗi, không cảnh báo, ở cả 4 output. Giữ nguyên 14 cut, id, from/to, lời kể; C3 không dùng asset 101–104.

## Tắt thành phần (đồng thời → ablate)
- **E2: 6F/1U → 13F/0U.** Khi chọn trục và vai theo từng cut, b26.1 lật cảnh (Kisame nằm bên trái). Hệ quả là bốn lỗi mới C1/C2 tại b26.1 và b26.2 (Kisame nhảy 1660→430 rồi quay mặt). D1@b26.1 và D1@b27.2 của V3 vẫn còn, vì cầu lửa bay hoặc hướng sang trái, ngược phía Kisame. Ablate còn sinh T5@b27.2 (lửa xuyên qua nước), vì không có ràng buộc gặp nhau liên cut. Ngoài ra, solver tự báo b27.2 vô nghiệm theo từng cut: mặt 56 bị 103 che hoàn toàn.
- **C3: 0F/3U → 1F/5U.** Nếu không có ràng buộc quỹ đạo liên cut, cầu lửa ở b26.2 đứng yên và hướng sang trái (D1 FAIL), b27.1 và b27.2 bị UNKNOWN D1. Đây chính là ví dụ vô nghiệm của chế độ cục bộ: trong một cut, "bay về phía Kisame" và "chưa chạm nước trước mốc gặp" không thể cùng thỏa nếu không biết vị trí ở cut kế.

## Vô nghiệm / không diễn đạt được
1. **Nước trong C3.** Nguồn C3 không có asset nước (101–104 bị cấm). Proxy `slashWave` của Studio luôn quét 2200 px và kéo dài tới hết cut (fx.to bị kẹp ở cuối cut), nên không thể "dừng ở điểm va chạm". Tôi chọn một xung ngắn ở miệng, cộng các aura cyan bật lần lượt dọc đường đi. Trên ảnh, nước gần như không nhìn thấy, và 3 UNKNOWN vẫn còn. Đây là giới hạn biểu diễn, không phải lỗi tôi giảm được.
2. **Một lớp asset hiện suốt cut.** Hơi nước/va chạm (103) ở E2 b27.2 không thể bắt đầu đúng lúc 892 khi cut bắt đầu ở 870. Tôi để nó xuất hiện tại điểm gặp ở 60% kích thước rồi lớn dần. Như vậy hơi nước hiện sớm 22 frame. Tôi chọn cách này thay vì thu nhỏ hay làm trong suốt để né cảnh báo.
3. **Dải nước 102 rộng hơn dài** (bề dày 1481 px trên mask so với chiều dài 894 px). Không có cách neo nào vừa đặt miệng ở tâm mép nguồn, vừa không che mặt Kisame, vừa có đầu dải nằm trước miệng theo hướng bay. Các S1 còn lại ở E2 đến từ đây.

## Chi phí (mỗi lần chạy solver; 0 lần chụp trong solver)
- C3 đồng thời: 1.7 s wall, 2.5 s cpu, RSS 177 MB, 57 lần đánh giá năng lượng.
- E2 đồng thời: 2.3 s wall, 3.4 s cpu, RSS 232 MB, 84 lần đánh giá.
- Ablate: khoảng 1.6–1.7 s, RSS 172–204 MB.
- Đo bằng measure: khoảng 3 s chấm cộng khoảng 6 s chụp 51 frame mỗi output.
- 2/2 vòng cải tiến (LOG.md), cộng các impl-fix ghi riêng.

## Giới hạn
- Giải gần đúng: tìm kiếm mẫu tham lam cộng phép chiếu. Không bảo đảm tối ưu toàn cục.
- Hướng gốc của asset suy từ độ lệch của mask. Asset 87 là chỗ tôi bất đồng với evaluator.
- Đường đi của nước và kích thước điểm gặp (gMeet) lấy theo độ dài của dòng nước trong input.
- Còn thấy trên ảnh E2 b27.x: dải nước treo cao hơn miệng và đè lên thân Kisame.
- Các mốc thời gian chỉ là tỉ lệ theo lời kể, chưa khớp với TTS thật.

## Thao tác tay
28 mục, tất cả nằm trong declarations.json: 4 vai, 7 từ tư thế, 7 lớp FX, 1 hằng số miệng trong mặt, 9 sự kiện. Không có mục nào chứa id cut, tọa độ hay đáp án.

## File
- Code: agent-b/{solve.mjs, model.mjs, solve.test.mjs (9/9 pass), declarations.json, README.md, HYPOTHESIS.md, LOG.md, RESULT.md}
- Output: scratch/rd-s06-team1/results/agent-b/{C3,E2}/ và scratch/rd-s06-team1/results/agent-b-ablation/{C3,E2}/ (timeline.json, timeline.json.metrics.json, findings.json, validation.json, frames/)
