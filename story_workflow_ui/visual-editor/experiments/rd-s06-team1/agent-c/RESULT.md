# RESULT — Agent C: lập kế hoạch ngược từ sự kiện đích

Checkout cc10aaf. 2 vòng cải tiến đã dùng hết (LOG.md). Mọi số đo dưới đây lấy từ `shared/measure.mjs` trên
`scratch/rd-s06-team1/results/{agent-c,agent-c-ablation}/{C3,E2}/`.

## 1. Giả thuyết: ủng hộ một phần
Giả thuyết: V3 dựng xuôi từng cut từ tư thế/FX có sẵn, không có một sự kiện đích chung, nên thời điểm tiếp xúc và
phản ứng bị lệch (khói/hơi nước sớm, cầu lửa đứng yên/chĩa ngược, nước không gặp lửa).
Bằng chứng ủng hộ:
- Cơ chế chốt tc = 870 (ranh cut gần nhất ≥ te+15, te = 779 là lúc lời dẫn "nước từ miệng Kisame") và P* trên đường
  miệng→đích. Ảnh 869/870 của cả hai nguồn: đầu nước và đầu cầu lửa gặp tại P* ở 869, flash/sóng xung kích/hơi nước
  chỉ xuất hiện từ 870; khoảng cách cầu lửa–đích giảm đơn điệu suốt b25–b27.
- Tắt mốc đích (--ablate) làm quay lại đúng lớp lỗi thời điểm: C3 giữ T3 và M1@b26.2 (khói, sóng xung kích ở 692–735,
  trước va chạm); E2 có T1@b27.1 "không chạm nhau trước 968" và S1behind ở b27.1–b27.2. Bản đầy đủ không có các lỗi này.
Không ủng hộ / chưa chứng minh: phần lớn lỗi còn lại của E2 không phải lỗi thời điểm mà là cách biểu diễn dòng nước
(luật đo S1/FXV/S1count trên chuỗi đoạn 102) và hướng mặt; mốc đích không tự giải được các lỗi đó. Tổng FAIL của E2
bằng nhau giữa bản đầy đủ và ablation (10) — khác biệt nằm ở loại lỗi, không ở tổng.

## 2. Số đo so với V3
| Bản | C3 FAIL/UNK | E2 FAIL/UNK |
|---|---|---|
| V3 | 3 / 4 | 12 / 0 |
| agent-c | **0 / 3** | **10 / 2** |
| agent-c-ablation | 2 / 3 | 10 / 2 |

C3 (đầy đủ): sửa 4 (D1, T3, M1 @b26.2; D1 @b27.1), mới 0, còn 3 UNKNOWN @b27.1 (FXV, S1count, T1 — "nước chỉ là hiệu
ứng cyan"). Cảnh báo 2: asset 92 thu nhỏ (500→162/267) ở b24.4 vì luồng lửa neo đúng miệng và phải tránh mặt người kia.
E2 (đầy đủ): sửa 7 (A1@b26.1, D1@b26.1, D1@b26.2, A1@b27.1, A1@b27.2, C1@b27.1, C2@b27.1); mới 7 (FXV, S1count,
S1facing @b24.4; D1-UNKNOWN, FXV, S1behind, T1 @b27.1); còn 5 (S1count, S1 @b27.1; D1 fail→UNKNOWN, S1, S1count @b27.2).
Cảnh báo 12: 93 thu nhỏ ở b25.2–4 (kích thước theo 0.3×chiều cao người đón), 102 thu nhỏ do chuỗi đoạn thon, 103
850→272 ở b27.2 (hơi nước phải nằm trong khung và không đè mặt Kisame). Không có cảnh báo xóa FX / opacity < 0.6 / FX
ra khỏi khung.
Đánh giá ảnh (51 mốc mỗi bản) cho các lỗi mới: S1facing@b24.4 — bộ chấm coi asset 87 lật là quay trái, ảnh cho thấy mặt
và tay hướng về Kisame (bất đồng với bộ chấm, không sửa để khớp bộ chấm). S1count/FXV@b24.4 — luồng lửa phía trước còn
nhỏ ở đầu cut (thật). S1behind/FXV@b27.1 — bộ chấm đo "đầu" ở đoạn nước mỏng sát miệng; ảnh cho thấy nước ra từ mép mặt
ở độ cao miệng, đầu là cầu nước 101 — một phần là bất đồng đo, một phần thật (dòng mỏng khó đọc).
Cut không va chạm (b24.1–b26.2): đúng người/áo (casting theo vai từ lời dẫn, đổi asset 11 "Kisame" giả ở E2), mỗi miệng
một luồng ở b24.4, cầu lửa đi một chiều về đích, FX phản ứng sớm bị dời; A1/D1 ở b26 được sửa ở E2, D1/T3/M1 ở C3.

## 3. Tắt thành phần (--ablate)
Ablation giữ casting, hướng mặt, two-shot, luồng lửa; chỉ bỏ mốc đích: cầu lửa trôi đều 0.02 px/frame về đích và dừng
trước 1.6 đơn vị, nước dừng ở 55% quãng, phản ứng không bị dời. Kết quả: C3 2/3 (T3, M1@b26.2 quay lại), E2 10/2 nhưng
đổi loại lỗi (T1 không chạm trước 968, S1behind b27.1–2 ở 950; 23 cảnh báo so với 12). → Mốc đích là thành phần chịu
trách nhiệm cho thời điểm tiếp xúc và trật tự phản ứng; các thành phần còn lại chịu trách nhiệm cho người/nguồn phát.

## 4. Ca không diễn đạt được (C3: dòng nước từ miệng)
C3 không có asset nước (101–104 cấm). FX Studio: aura classic là hình chữ nhật dọc (w 0.76H, h 1.1H, đáy y+32) và tự mờ
6 frame cuối cửa sổ (auraEnvelope); slashWave diagonal-slash luôn dài 2200 px, không dừng ở điểm gặp được.
Ca tái hiện tối thiểu (1 cut, 1 FX): thêm đúng một FX slashWave kiểu diagonal-slash vào b27.1, đặt ở bất kỳ vị trí/góc
nào — Studio luôn vẽ vệt dài ~2200 px xuyên khung, không thể kết thúc ở P* mà không đi qua mặt Kisame hay ra mép khung; aura đặt ở
miệng chỉ cho cột dọc phía trên đầu.
Đối chứng khả thi gần nhất (đã cài, ghi `unsolvedCuts` partial b27.1, b27.2): chuỗi aura cyan nhỏ đặt dọc đường
miệng→P*, hiện lần lượt để tới P* ở tc−1−6 (bù 6 frame mờ), + lines speed-horiz, + shockwave/flash/khói/mist tại P*
từ tc. Ảnh `results/agent-c/C3/frames/840.jpg, 869.jpg, 885.jpg`: đọc như "chakra nước tiến về cầu lửa", không đọc như
dòng nước liền từ miệng. Bộ chấm giữ 3 UNKNOWN — đúng với thực tế.

## 5. Chi phí
Solver: 0.19–0.28 s wall, 0.22–0.34 s CPU, 97–102 MB RSS mỗi lần; 0 ảnh chụp, 0 cache trong solver (phân tích alpha
asset bằng sharp trực tiếp); 51 mục khai báo tay (`declarations.json`). Đo: ~5–6 s / 51 ảnh mỗi bản. Không gọi model,
không mạng. Tất định: chạy lại cho kết quả byte-giống (đã cmp cả 4 bản). Test: 6/6 pass.

## 6. Giới hạn
- tc snap về ranh cut (870, ước lượng từ lời dẫn là 891) vì layer chỉ nội suy toàn cut, không có keyframe giữa cut.
- Cầu lửa E2 đi chậm (~55–60 px/cut) — hệ quả của khung rộng + neo tc; đọc như "trôi".
- Nước E2 là chuỗi đoạn 102 thon + cầu nước 101: đúng nguồn và thời điểm nhưng mỏng, bộ chấm đếm/đo hướng sai một phần.
- Luồng lửa phía trước ở đầu b24.4 vẫn nhỏ; asset 92 bị thu nhỏ để tránh che mặt (ưu tiên theo brief).
- E2 b27.3–4: Kisame mờ trong sương (hơi nước 103 giữ lớn sau tc). C3 hơi nước chỉ là khói + mist.
- Lexicon/pose tags trong declarations.json là tiếng Việt + nhãn asset hiện có; truyện khác cần khai báo mới.
- Hướng mặt native suy từ tầm với alpha; asset chính diện coi như trung tính.

## 7. Thao tác tay
Không đạo diễn tay cut nào. Khai báo tay duy nhất: `declarations.json` (51 mục: 1 alias vai, 9 pose tag, 4 pose word,
7 mẫu loại FX, 30 mục lexicon). Sửa lỗi cài đặt (không tính vòng) ghi ở LOG.md.
