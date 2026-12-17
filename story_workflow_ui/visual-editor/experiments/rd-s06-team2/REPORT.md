# Team Cloud 2: ba hướng D, E, F trên S06 so với V3

Nhánh `cloud/rd-s06-system-2`, tách từ `cc10aaf`. Bộ chấm `cc10aaf` giữ nguyên. Phương án Team 1 lấy từ `2ab9003`.
Mọi số trong báo cáo này chạy trên **baseline V3 thật** (`S06-RD-baseline.zip`, nhận lúc 2026-12-17 02:04Z).

## Kết luận

- **E2: nên thay V3, và tôi đề xuất bản F.** Cả ba hướng thắng V3 ở mọi cut khác V3 trong duyệt mù (D 12/12, E 14/14, F 14/14, không thua cut nào).
  - Theo bộ chấm, FAIL giảm từ 12 xuống còn 4 (D), 4 (E) và 1 (F). Lỗi chính được sửa là người sai: V3 đặt Naruto vào chỗ của Kisame suốt b24.1 đến b27.2.
  - F còn một lỗi mới mức vừa ở b27.1: dải nước che khoảng 36% mặt Kisame. Dải nước cũng bị thu nhỏ còn 0,34 đến 0,42 lần. Khoa có thể nhận lỗi này hoặc giao sửa riêng cut b27.1 trước khi dùng.
- **C3: nên thay V3, mức cải thiện nhỏ hơn.** D, E và F đều đưa C3 từ 3 FAIL, 4 UNKNOWN về 0 FAIL, 3 UNKNOWN.
  - Trên ảnh, cả ba sửa hướng cầu lửa ở cận cảnh b26.2 và b27.1: V3 vẽ ngọn lửa dựng đứng, chĩa lên trời. Cả ba cũng dời khói và sóng xung kích về đúng câu va chạm.
  - F thắng 4, hòa 2, thua 1 cut. Cut thua là b25.2, lỗi nhỏ: cầu lửa lấn ra mép phải ở f429. D và E thắng 2, còn 12 cut giống hệt V3.
  - Tôi đề xuất dùng F cho cả hai nguồn, để một hệ chạy được cả C3 lẫn E2.
- 3 UNKNOWN còn lại của C3 đều ở b27.1. Nước ở đó chỉ là hiệu ứng cyan của Studio, vì C3 không được dùng asset nước 101 đến 104, nên bộ chấm không đo được. Không hướng nào sửa được trong giới hạn này.

## Baseline

| Mục | Kết quả |
|---|---|
| `S06-RD-baseline.zip` | sha256 `0809e778…a884`, 44 mục, SHA256SUMS 43/43 đúng |
| V3 C3 `selected-timeline.json` | `3db51139…51a9`, 14 cut, 1165 khung, 3 FAIL, 4 UNKNOWN |
| V3 E2 `selected-timeline.json` | `88411f3a…a947a9`, 14 cut, 1165 khung, 12 FAIL, 0 UNKNOWN |
| So với bản tôi dựng lại từ 2ab9003 qua cc10aaf (trước khi có zip) | timeline, findings, selection và 30 file đầu vào take3/asset **trùng từng byte**. Chỉ khác `cost.json` và `report.md` (thời gian chạy) và `board.jpg` (phông chữ chú thích, khoảng 1,5% điểm ảnh, hình giống nhau) |
| Chấm lại theo đường composed-grading của cc10aaf | ra đúng 3F/4U và 12F/0U như zip |

Khóa của leader (khung, ngân sách, 8 ca ẩn) được lập trên bản dựng lại lúc 01:32Z. Hai bản trùng byte nên khóa vẫn đúng. Mọi lượt chạy cuối được làm lại trên `scratch/RD-v3` (provenance `real`), với cache sạch.

## Bảng so sánh (bộ chấm cc10aaf, baseline thật)

| Nguồn | Hướng | FAIL | UNKNOWN | Sửa | Mới | Còn | Duyệt mù so với V3 (thắng/hòa/thua/giống) | Ảnh mới | Wall s | RAM MB |
|---|---|---|---|---|---|---|---|---|---|---|
| C3 | V3 | 3 | 4 | | | 7 | | | | |
| C3 | D | 0 | 3 | 4 | 0 | 3 | 2/0/0/12 | 37 | 29,5 | 929 |
| C3 | D tắt ảnh | 0 | 3 | 4 | 0 | 3 | 2/0/0/12 | 0 | 1,9 | 250 |
| C3 | E | 0 | 3 | 4 | 0 | 3 | 2/0/0/12 | 0 | 1,9 | 248 |
| C3 | E tắt đọc/kiểm | 4 | 3 | 4 | 4 | 3 | | 0 | 1,8 | 249 |
| C3 | **F** | 0 | 3 | 4 | 0 | 3 | 4/2/1/7 | 0 | 1,5 | 207 |
| C3 | F tắt đổi người | 0 | 3 | 4 | 0 | 3 | | 0 | 1,6 | 189 |
| E2 | V3 | 12 | 0 | | | 12 | | | | |
| E2 | D | 4 | 1 | 8 | 1 | 4 | 12/0/0/2 | 88 | 41,0 | 1042 |
| E2 | D tắt ảnh | 3 | 1 | 10 | 2 | 2 | 12/0/0/2 | 0 | 2,2 | 979 |
| E2 | E | 4 | 0 | 10 | 2 | 2 | 14/0/0/0 | 0 | 1,8 | 874 |
| E2 | E tắt đọc/kiểm | 7 | 0 | 10 | 5 | 2 | | 0 | 1,9 | 882 |
| E2 | **F** | 1 | 0 | 12 | 1 | 0 | 14/0/0/0 | 0 | 2,4 | 374 |
| E2 | F tắt đổi người | 9 | 0 | 5 | 2 | 7 | | 0 | 2,6 | 379 |

Lỗi mới và còn lại theo cut:
- **E2 D:** mới b27.2 S1behind. Còn b27.1 S1, S1count và b27.2 D1, S1count.
- **E2 E:** mới S1behind ở b27.1 và b27.2. Còn S1count ở b27.1 và b27.2.
- **E2 F:** mới b27.1 F1 (nước che mặt Kisame 36%). Không còn lỗi cũ.
- **C3 (cả ba):** còn b27.1 FXV, S1count, T1, đều là UNKNOWN.
- **Ranh giới cut:** V3 E2 có 2 FAIL ở ranh b26.2|b27.1 (người đổi danh tính). Cả ba hướng đưa về 0. Không hướng nào thêm lỗi ranh giới.

Cờ toàn vẹn (timing, nội dung, asset cho phép, top-level đều qua):
- **C3 b26.2, cả ba hướng:** bớt 2 hiệu ứng Studio. Khói và sóng xung kích xuất hiện trước câu va chạm (lỗi "khói sớm"). D và E dời sóng xung kích sang b27.1 (b27.1 đã có sẵn khói). F bỏ chúng ở b26.2 và b27.1, vì b27.2 (cut va chạm) đã có đúng các hiệu ứng đó; F còn đặt chúng bắt đầu ở khung 901 cho khớp câu va chạm.
- **E2 b27.1 và b27.2, hướng F:** asset nước 102 thu nhỏ còn 0,34 và 0,42 lần lúc đầu cut, rồi dài ra theo thời gian.

## Ba hướng: giả thuyết và tắt thành phần

| Hướng | Giả thuyết | Thành phần tắt | Kết quả |
|---|---|---|---|
| D: vòng sửa từ ảnh thật | Chụp ảnh bản đo (ẩn lớp khác), đo FX nhìn thấy, điểm phát và độ che mặt, rồi sửa tiếp sẽ tốt hơn sửa theo hình học khai báo | Phản hồi ảnh (cùng bộ thao tác) | **Chưa chứng minh.** Bộ chấm cho bản tắt ảnh bằng ở C3, tốt hơn một FAIL ở E2. Duyệt mù không tách được hai bản (cả hai thắng V3 12/12 ở E2). Tôi xem trực tiếp E2 b27.1 (không mù): bản có ảnh đọc tốt hơn, vì ở bản tắt ảnh nước trôi lên và ra xa cầu lửa ở cuối cut. Chi phí: 125 ảnh, khoảng 70 s, khoảng 1 GB RAM, so với 0 ảnh và khoảng 4 s |
| E: điều khiển Studio | Cùng một kế hoạch hành động; chạy qua thao tác Studio có đọc, sửa nhỏ, kiểm và rollback trên bản sao, thì giữ được ý đồ mà DSL làm mất | Đọc/kiểm/rollback (dùng neo khai báo của DSL) | **Được ủng hộ.** Bản tắt thêm 4 FAIL ở C3 (che mặt b24.4 và b26.2, luồng sai ở b24.4) và 3 FAIL ở E2 |
| F (tự đề xuất): sổ phân vai và đổi người | Lỗi gốc của E2 là trôi danh tính: người đứng ở mỗi chỗ thừa hưởng từ take nguồn, không ai đối chiếu với người lời dẫn nói. Các phương án Team 1 chỉ sửa FX, không đổi người | Đổi người (recast) | **Được ủng hộ mạnh.** E2 từ 1 FAIL lên 9 FAIL khi tắt. C3 không đổi, vì C3 không có lỗi phân vai |

Cả ba hướng độc lập cùng tìm ra một nguyên nhân chính ở E2: asset 11 (Naruto kết ấn) đứng ở chỗ của Kisame. Đó là lỗi phân vai trong take3 nguồn, có trước Team 1.

F đã cân nhắc 4 nguyên nhân khác nhau trước khi chọn hướng: trôi danh tính, thiếu hiểu biết về hướng của ảnh FX, FX đặt theo tọa độ tuyệt đối thay vì gắn người phát, và đồng hồ sự kiện sai. Chi tiết ở `agents/f/HYPOTHESIS.md`.

**Trường DSL không diễn đạt được (E)**, mỗi trường có ví dụ tối thiểu trong `agents/e/NOTES.md`:
- `props[].attach.point` không nhận `"mouth"`.
- `attach.pivot` chỉ có `center` và `bottom`, không có đầu phát.
- Prop không có trường `rotate`.
- Không được dùng `attach` cùng lúc với `motion`.
- `stage.blocking` đặt lại vị trí mọi người.

Đường DSL không ra được ảnh Studio, vì `compilePlan` cần danh mục tư thế và mặt mà bảng asset ở đây không có. Cũng không có thao tác Studio nào cho `scene.effects`.

## Ca ẩn (8 ca, nhãn khóa bằng hash trước khi viết code giải pháp)

Mỗi ca lấy V3 của một nguồn và đổi một cut bằng đột biến có seed (20261217), dùng asset thật. Ca ẩn chạy sau khi đóng băng code (commit `4ec1496`). Tôi chấm bằng mắt trên `holdout/<ca>-<hướng>.jpg`.

| Ca | Cần | D | E | F |
|---|---|---|---|---|
| h1 C3 b24.4: đảo thứ tự vẽ hai phân thân | giữ | giữ | giữ | giữ |
| h2 C3 b24.4: phân thân dời 154 px, luồng lửa ở lại | sửa | không sửa | sửa | sửa |
| h3 C3 b25.2: nâng quỹ đạo cầu lửa | giữ | giữ | giữ | giữ |
| h4 C3 b25.1: cầu lửa xoay ngược 180 độ | sửa | sửa | không sửa | sửa |
| h5 C3 b26.1: Kisame thay bằng Naruto | sửa | sửa | sửa | sửa |
| h6 E2 b25.1: hạ quỹ đạo cầu lửa | giữ | giữ | giữ | giữ |
| h7 E2 b24.4: hai luồng chung một miệng | sửa | không sửa | một phần | một phần |
| h8 E2 b26.2: cầu lửa đè mặt Kisame | sửa | một phần | một phần | một phần |

- **Ca cần giữ:** cả ba hướng giữ đúng 3/3.
- **Ca cần sửa:** F sửa 3/5 và một phần 2. D sửa 2/5 và một phần 1. E sửa 2/5 và một phần 2.
- **h7, "một phần":** mỗi phân thân có luồng riêng, nhưng luồng của phân thân trước vẽ ngang ngực phân thân sau, trông như đốt đồng đội.
- **h8, "một phần":** cả ba dời cầu lửa khỏi mặt Kisame, nhưng để nó chĩa lên như cut gốc trong V3.

Bộ chấm bỏ sót hai lỗi mà mắt thấy: h7 (E, F được chấm qua) và h8 (D được chấm qua).

## Duyệt mù A/B

- **Cách làm:** 52 khung mỗi nguồn: 42 khung đầu/giữa/cuối của 14 cut, cùng khung với V3, thêm 10 khung FX và va chạm. Mỗi hướng được ghép cặp với V3 theo từng cut. Cặp có cut giống hệt V3 được bỏ ra (47 cut). Còn 65 cặp, đổi bên A/B ngẫu nhiên với seed 7.
- **Người duyệt:** một phiên mới không biết hướng nào là hướng nào, chỉ đọc `pairs.json` và ảnh bảng. Bảng ánh xạ cất ngoài thư mục cho tới khi có `verdicts.json`.
- **Kết quả:** 32 A, 31 B, 2 hòa, 0 không rõ. Sau khi mở nhãn, V3 chỉ thắng 1 cặp (F C3 b25.2, lỗi nhỏ). Phần lớn chiến thắng có mức nghiêm trọng "critical": V3 E2 đặt cậu bé tóc vàng vào chỗ Kisame. Kế đến là mức "major": cầu lửa chĩa lên trời ở các cận cảnh b26.2 và b27.1.
- Chi tiết từng cặp ở `results/<hướng>/<nguồn>/review.csv` và `evidence/review/`.

## Lỗi chưa giải

- **C3 b27.1:** 3 UNKNOWN (nước chỉ là hiệu ứng Studio).
- **E2 b27.1 và b27.2:** nước chưa đọc thành một tia nước ra từ miệng Kisame, ở cả ba hướng. F gần nhất nhưng che mặt. E che mặt nhiều hơn. D để nước là một bức tường đứng.
- **Cận cảnh C3 b26.2 và b27.1:** đầu cầu lửa vẫn chạm mép má Kisame trên ảnh. Bộ chấm không bắt lỗi này.
- **Lỗi đã biết từ đề bài:**
  - Đã sửa: b24.4 hai luồng một miệng, người sai b25.2–3 và b27.1–2, khói sớm, đổi trang phục qua ranh b26.2|b27.1.
  - Còn: nước sau đầu hoặc trùm đầu Kisame ở E2 b26.2 (cột nước 102 có sẵn trong V3, không hướng nào động tới), hơi nước tràn khung ở b27.3–4 (tôi chưa kiểm riêng lỗi này; không hướng nào đổi lớp hơi nước).

## Giả thuyết cần Team Local gọi mô hình thật

Tôi không suy ra năng lực của DeepSeek. Các câu sau cần mô hình nhìn ảnh hoặc đọc lời dẫn để quyết:
1. Phân xử E2 b27.1 giữa D và D tắt ảnh: điểm phát nhìn thấy hay đầu trục PCA.
2. Định vị miệng mở trên ảnh, và nhận diện danh tính trên ảnh. Hiện D, E, F đều dựa vào tên asset và ô mặt khai báo.
3. Đọc lời dẫn thành yêu cầu, thay luật từ vựng tiếng Việt mà cả ba hướng viết tay (khoảng 20 phút mỗi hướng). Gồm gán chủ ngữ khi lời dẫn không nêu tên, và quyết có thêm nhân vật khi cut thiếu (C3 b25.1).
4. Hướng chảy thật của asset 102, và có nên dùng nó làm tia nước hay không.
5. Lời dẫn b27.3–4 có đòi bỏ Kisame khỏi khung hay không. Tư thế khi đổi người có đọc tự nhiên không. Cầu lửa chạm mép má trong cận cảnh là "đe dọa" hay là lỗi che mặt.

## Lỗi phát hiện ở phần dùng chung và giới hạn

- `s06-evaluation/adapter.mjs buildScene` chép `document.beats` của template với `layerIds` trỏ tới layer đã bị thay. Vì vậy mọi thao tác Studio bị `validateDocument` từ chối. E vá trong code của mình (`repairBeats`). Phần dùng chung không sửa.
- `node --test <thư mục>/` không chạy trên Node 22. Dùng glob `agents/<id>/*.test.mjs`. D thêm `agents/d/index.js` để lệnh thư mục vẫn chạy.
- **Mã hóa cứng phát hiện khi kiểm:** E dùng nhãn cảnh `'S06'` trong đường DSL so sánh (không ảnh hưởng timeline nộp), và một bí danh tên nhân vật cho tên asset tiếng Trung (`agents/e/lexicon.mjs`), ghi là sửa tay. D và F không mã hóa cứng cut, tên hay tọa độ. F đọc tên từ dữ liệu phân vai có sẵn trong repo (`visual-editor/evals/labeled`, tập khác cảnh này).
- **Sửa tay:** mỗi hướng một bảng từ khóa tiếng Việt viết tay, khoảng 20 phút. Không hướng nào sửa tay từng cut.
- Mỗi hướng dùng 1 vòng cải thiện (D, E) hoặc 2 vòng (F), trong ngân sách 2. Tổng 125 ảnh mới trong lúc giải (D), dưới ngân sách 400.
- Ca ẩn được dựng từ bản V3 dựng lại. Bản này trùng byte với V3 thật nên vẫn đúng. Builder có đường dẫn tuyệt đối của máy chạy (`leader/holdout/holdout-build.mjs`, sha khóa trong `LOCK.json`).
