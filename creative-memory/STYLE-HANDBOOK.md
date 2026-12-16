# Thẻ luật sáng tạo — Studio 3022

Bản gọn của mọi phản hồi người dùng, gom thành luật **đang hiệu lực**. Lịch sử đầy đủ, trích dẫn và bối cảnh từng lần: [archive/STYLE-HANDBOOK-history-2026-12-01.md](archive/STYLE-HANDBOOK-history-2026-12-01.md) và [feedback.json](feedback.json). Quy trình/cursor: `video-system/RESUME.md`.

Cột **Kiểm** cho biết luật được máy giữ hay phải nhìn: `Guard` = Auto-Guard Chặng 4 (`stage4-direct.mjs`, mã luật hiện trong cảnh báo), `QA` = Chặng 5 (`stage5-qa.mjs`), `Mắt` = người/agent duyệt xem board. Luật mới: thêm một dòng ở đây + một mục feedback.json; nếu kiểm được bằng số liệu thì thêm vào `pipeline/rule-guards.mjs`.

## A. Quy trình và quyền

| Mã | Luật | Kiểm |
|---|---|---|
| A1 | Không export/render khi người dùng chưa yêu cầu rõ. | Mắt |
| A2 | Cổng duyệt tài nguyên: trình bảng ảnh thật (có sẵn / PSD chưa tách / thiếu + gợi ý tạo) và chờ duyệt trước khi tách PSD, tạo hay gen ảnh. | Mắt |
| A3 | Chỉ dùng HTTP API Studio và CLI pipeline; không ghi SQLite; không `forceResync` nếu chưa được bảo. | Mắt |
| A4 | Agent dựng cảnh không tự duyệt cảnh của mình; báo cáo/QA chỉ nêu sự thật, không phải duyệt. | Mắt |
| A5 | Trước khi báo xong: xem frame thật trong Studio (đầu/giữa/cuối, điểm nối), nói rõ phần chưa kiểm. Code/build chạy được không phải bằng chứng nghệ thuật. | QA `--every-cut` |
| A6 | Phản hồi/lời khen mới: ghi nguyên văn vào feedback.json, rồi thêm hoặc sửa dòng trong thẻ này. Không thổi "ổn hơn" thành "đạt". | Mắt |

## B. Kể chuyện

| Mã | Luật | Kiểm |
|---|---|---|
| B1 | Năng suất trước, tỉ mỉ sau: đúng ý thoại, đúng logic, đúng chủ thể/trước-sau là đủ; đôi khi ngô nghê vẫn chấp nhận. | Mắt |
| B2 | Giữ nguyên cốt truyện, tình tiết chính, nhân vật, nhân quả. Được viết lại động tác cho khớp kho pose (chỉ trỏ, đấm, ôm đầu…). | Mắt |
| B3 | Mỗi cảnh một ý tưởng hình ảnh xuyên suốt gắn với nội dung (ví dụ thời tiết theo tâm trạng: mưa khi hoài nghi, nắng khi được khai sáng). | Mắt |
| B4 | Mỗi cảnh có hook: cho người xem *thấy* điều nhân vật giấu/chưa biết (hồi ức đúng mệnh đề, sự thật lộ ra, hình lật vai ở cuối). Đánh dấu `_intent` bắt đầu bằng "MÓC:". | Guard |
| B5 | Diễn từng mô tả trong lời kể: `faceSteps` đổi mặt/tư thế giữa cut, `emote` (… do dự, ? khó hiểu, ✦ bừng tỉnh, 💧 sợ), motion `nod/shake/tremble/sigh/recoil/step-in/walk-in`. | Mắt |
| B6 | Cutaway phải minh họa đúng lời dẫn; không chèn nền chung chung cho đủ hình. Thiếu cảnh/đạo cụ thì xin bổ sung, không bốc đại. | Mắt |
| B7 | Cắt đúng vị trí mệnh đề trong lời đọc (`cuts[].ratio` theo chữ neo), để hình bung đúng lúc câu nói tới. | Mắt |
| B8 | Phác thảo ý tưởng hình ảnh (Visual Storyboard + Silent Test) trước khi viết JSON: dịch từng ý lời kể sang cấu trúc hình dễ hiểu khi tắt tiếng (loại trừ A✗/B✗→C, thang cấp độ 1→4, nhân–quả đủ tác nhân→mục tiêu→hệ quả, quy mô có đối chiếu quần chúng); cấm nhảy thẳng sang JSON hay nhồi FX che lỗ hổng đạo diễn. | Mắt |

## C. Sân khấu và bố cục

| Mã | Luật | Kiểm |
|---|---|---|
| C1 | Cùng một bối cảnh: mọi nhân vật/vật thể giữ vị trí cố định và có mặt suốt cảnh (`persistStage: true`); không lúc hiện lúc ẩn. Nhấn mạnh bằng `focus`/`focusProp` (máy quay đẩy vào), không xóa và **không làm mờ, làm tối hay làm trong suốt** người phụ (người dùng chê "như bóng ma", 2026-12-04). `solo` chỉ cho hồi ức/bối cảnh khác. Câu thoại phải thấy mặt người nói ở ít nhất một cut của beat đó; cận người nghe để quay phản ứng được phép khi một cut khác cùng beat thấy người nói, hoặc `reactionCorner.who` là người nói (khung nháp, thêm 2026-12-14). | Guard |
| C2 | Giữ vị trí ≠ một khung hình: đổi cỡ cảnh như máy quay thật (toàn – trung – cận, `angle: reverse/ots/hero-low`). Cận mặt vẫn thấy người/vật đối diện phía sau đúng hướng nhìn. Trên sân khấu khóa (`lockedStage`), cận một người chỉ giữ người đó, người họ đang nhìn và ai đang diễn trong cut (đổi tư thế/biểu cảm, di chuyển); người phụ chỉ đứng yên nằm ngoài khung nhưng vẫn giữ chỗ cho cut sau (trước đây máy không zoom đủ nên cận một người vẫn hiện cả hàng, 2026-12-13). Giữ đường mắt (eye trace): cắt sang cỡ khác thì người đang được nhìn chỉ dời ≤ 250px trên màn hình, cùng cỡ thì khung trượt ≤ 120px; cận đặt người ở đúng phía của họ trong toàn cảnh, chừa khoảng nhìn. Máy tự giữ việc này; chỉ khi người đứng sát mép khung trước hoặc nhóm giãn quá rộng cho khung trung thì guard mới báo, kèm nguyên nhân (2026-12-14). | Guard |
| C3 | Không đổi kích thước riêng một vật **hay một nhân vật** giữa các cut cùng bối cảnh; toàn/trung/cận là máy quay zoom cả khung (`"lockedStage": true`, bản nháp Chặng 4 tự bật). | Guard |
| C4 | Đạo cụ cầm tay/trên mặt (Rasengan, ví, Sharingan…) và vết máu/vết thương gắn bằng `prop.attach {who, point}` (layer con của nhân vật, đi theo mọi chuyển động); tư thế chưa có điểm tay thì hiệu chỉnh bằng `pose-anchor-cli.mjs`. Không để đạo cụ lơ lửng cạnh người. | Guard |
| C5 | Vật/sinh vật lớn (cóc khổng lồ, lồng phong ấn…) đứng yên, không `float/spin`. | Guard |
| C7 | Bàn/quầy nằm giữa máy quay và nhân vật phải là lớp riêng phía trước (`prop` có `z` ≥ 500), nhân vật ngồi/đứng sau; không ai giẫm lên bàn. Sau hồi ức ở bối cảnh khác phải đặt lại lớp này. | Mắt |
| C6 | Không cắt ghép tay chân để ép tư thế; giữ silhouette nguyên vẹn. Không đè chữ lên mặt; nhân vật đối đầu không quay ra ngoài. | Mắt |
| C8 | Nền có nhân vật đứng phải thấy mặt đất thật; chân thấp hơn bệ cửa sổ và bậc cửa. Nền bị cắt ngang chân tường thì vẽ thêm vỉa hè trước khi dùng. | Mắt |
| C9 | Chỉ dùng `reactionCorner` cho nhân vật đang ở ngoài khung hình (off-screen); không gắn `reactionCorner` trùng mặt nhân vật đã hiện rõ trong khung chính. | Guard |
| C10 | Đạo cụ cố định của một bối cảnh liền mạch theo thời gian: cảnh mới bắt đầu từ bố trí cuối cùng của bối cảnh (kể cả tập trước). Được dời khi truyện cần, khai `"_setChange": {"<id>": "lý do"}` ở cut xảy ra; từ đó các cảnh sau giữ bố trí mới. | Guard |
| C11 | Không đứng quá sát (< 160px khi đứng yên) vì ở khung trung hai người sẽ đè nhau; người đứng cạnh nhau trên cùng mặt phẳng phải cùng `depth` để cùng cỡ. | Guard |
| C12 | Khi đối thoại, người nói quay mặt về người nghe và người nghe quay về người nói; dùng `faceTo` thay `look` cố định để hướng tự đổi khi có người đi sang phía bên kia. | Guard |
| C13 | Vật bay (phi tiêu, kunai, cầu lửa, luồng nước…) phải đọc được là ném **vào** ai đó: xuất phát trước người ném theo hướng bay, không đè lên thân ai (trông như mọc từ người); người ném không quay lưng với hướng ném; khi có người đứng trên đường bay thì điểm chạm (`distance`/`toX`, `toY`) rơi vào người đó, không hụt trước, không bay xuyên qua, không vượt qua đầu; không rơi vào khoảng trống trong khung khi đối thủ ở sau lưng. Né/ném trượt có chủ ý và hai chiêu va nhau giữa sân là ngoại lệ. | Guard |
| C14 | Beat hành động diễn đúng **kế hoạch hành động** của storyboard (`action: {kind, by, target, against, result}`): người ra đòn và người bị nhắm cùng có mặt; vật bay đi từ người ném về phía mục tiêu; chiêu thức có hiệu ứng trên hình; hai chiêu đối đầu thì cả hai bên cùng khung và hai đòn gặp nhau; né thì người né phải di chuyển; đòn cận chiến phải rút ngắn khoảng cách; đòn trúng phải có hậu quả nhìn thấy được (impact, chớp, rung, bật lùi). Kế hoạch ghi trượt/đỡ thì guard không bắt lỗi rơi hụt (C13). | Guard |
| C15 | Đạo cụ hay hiệu ứng mà lời kể của beat nhắc tới (chiếc ví, lá bùa, khăn, kunai, cầu nước…) phải thấy trên hình **trong chính beat đó**: đặt vào props của cut lúc nó được nhắc, đồ cầm tay dùng `prop.attach`, hoặc nó đã đứng sẵn trên bối cảnh từ cut trước. Storyboard ghi các thứ phải thấy của từng beat ở `shows` (bản nháp tự điền từ lời kể; đạo diễn bỏ bớt nếu lời kể chỉ nhắc qua). Thêm 2026-12-13. | Guard |
| C16 | Bước vào, bước ra, lao tới hay bị hất văng không được đi **xuyên qua** người đang đứng yên trên cùng lớp sâu: vào/ra bằng mép khung không có ai chắn, lao tới dừng ở tầm tay trước mục tiêu, bật lùi dừng cách người phía sau một thân người. Recipe `enter`/`walk_out`/`melee_knockback` tự chọn lối và cự ly như vậy; muốn đi ngang qua ai thì đưa một người ra lớp sâu khác. | Guard |

## D. Camera và nhịp

| Mã | Luật | Kiểm |
|---|---|---|
| D1 | Không đứng im một trạng thái quá 3 giây: cần diễn biến có nghĩa (đổi mặt/tư thế, phản ứng, đổi góc). Rung/zoom/FX lặp không thay được diễn xuất. | Guard |
| D2 | Không zoom lặp: thoại/nhịp yên để `camera: "off"`; chỉ đẩy/giật máy ở cao trào; cut sau nối đúng độ phóng cut trước (`push-in` → `pull-out`). | Guard + QA |
| D3 | Zoom phải kéo cả khung cùng nhau: cảnh `persistStage` bật `"flatCamera": true` (bản nháp Chặng 4 tự bật). | Guard + QA |
| D4 | Không dùng chuyển động lặp liên tục (`bob/float/breathe/talk`) cho nhiều cut để né "đứng im" — gây chóng mặt. | Guard |

## E. Hiệu ứng, chữ, âm thanh

| Mã | Luật | Kiểm |
|---|---|---|
| E1 | Đa dạng nhưng không lạm dụng: khoảng nửa số cut là nhịp sạch; mỗi cao trào một tổ hợp hiệu ứng khác nhau; không phủ ánh sáng/khói lên mọi cut. | Guard |
| E2 | Hiệu ứng đúng hành động (vết chém dùng máu/vệt chém nhỏ, không nổ toàn khung). Không thêm nổ/chớp chỉ để tăng số hiệu ứng. | Mắt |
| E3 | Mọi chữ trong hình là tiếng Việt đủ dấu, font có glyph tiếng Việt; không còn chữ Trung. | Guard |
| E4 | Phụ đề `classic` trắng sạch, không tên nhân vật. Bong bóng chỉ cho lời trong "…", không ghi tên trong bong bóng, đuôi trỏ về miệng nhưng không đâm vào mặt. | Mắt |
| E6 | Âm thanh thật theo truyện (`audio-library/manifest.json` — 75 SFX, 15 Ambience, 10 BGM): ưu tiên SFX thật từ anime/GitHub/Kenney/effect-lab thay tiếng tổng hợp AI; **cấm SFX kiểu meme** (`dark-sting`/`fate1`); bỏ trống `bgm`/`ambience` khi chỉ cần thoại + SFX (an toàn bản quyền YouTube/TikTok). Nếu bật `bgm`/`ambience`, chia đoạn đổi theo cảm xúc/bối cảnh. Giọng kể luôn rõ nhất: dùng âm lượng mặc định, tự hạ còn 30% khi đang có lời; tiếng cần nổi bật đặt vào khoảng lặng giữa hai câu. | Guard |
| E5 | Bảng hệ thống/năng lực minh họa bằng hình và hành động, chữ ngắn; tránh dashboard neon, thanh tiến độ, telemetry giả. | Mắt |
| E7 | Chữ tiêu đề dùng kiểu điện ảnh tinh gọn (Georgia/Cambria màu ngà–hổ phách, bóng mềm, không pill badge/neon glow/gradient kiểu web AI); hiệu ứng hành động ưu tiên PSD vẽ tay có viền mực đen thật trong kho, tránh tia laser SVG, vòng tròn đồng tâm hay đa giác hình học thô. | Mắt |
| E8 | Bong bóng chứa đủ nguyên lời thoại trong "…", chạy theo giọng đọc từng vế (kiểu phim Douyin: mỗi lúc một vế ≤ 3 dòng); dùng `fromQuote: true` hoặc tách đủ câu vào `chunks`, không rút gọn. | Guard |

## F. Tài nguyên và thumbnail

| Mã | Luật | Kiểm |
|---|---|---|
| F1 | Dùng kho PSD trước. Tạo ảnh chỉ cho khoảng trống cụ thể, có tham chiếu nét vẽ; nhân vật mới = pose mặt trống + bộ face kho; ưu tiên kho thô `D:\tài nguyên\oss` hơn ảnh AI. | Mắt |
| F2 | Không bịa tên pose/face; chọn đúng layer trong palette casting. | Guard |
| F3 | Thumbnail dựng bằng tool dự án (không imagegen), giống khung phim chứ không giống màn chọn game, không bảng tên phe, chữ mềm đủ dấu. | Mắt |

## W. Liên tục giữa các cảnh (World State)

Kiểm bằng `world-state.mjs`: trạng thái cuối cảnh trước (ai có mặt, vị trí, hướng nhìn, đạo cụ đang cầm, chỗ đứng sau bàn) so với cut mở đầu cảnh sau cùng bối cảnh. Hồi ức được bỏ qua; lời dẫn có nhắc thay đổi (thay áo, đặt đồ, đứng dậy…) thì không báo.

| Mã | Luật | Kiểm |
|---|---|---|
| W1 | Một nhân vật giữ đúng biến thể (alias/asset) sang cảnh sau; chỉ đổi khi lời dẫn có thay trang phục hoặc là hồi ức. | Guard |
| W2 | Đạo cụ đang cầm/gắn ở cuối cảnh trước không tự biến mất ở cảnh sau cùng bối cảnh; muốn bỏ phải có `leaveProps` hoặc lời dẫn. | Guard |
| W3 | Cùng bối cảnh, nhân vật không nhảy vị trí ≥ 300px giữa hai cảnh nếu không có chuyển động vào/chạy, đổi trục (`reverse`/`ots`) hoặc đã ra khỏi khung. | Guard |
| W4 | Nhân vật đang đứng sau bàn/quầy (`behindProp`) vẫn giữ quan hệ đó ở cut đầu cảnh sau nếu còn đứng trong vùng bàn. | Guard |
| W5 | Nhân vật đã rời bối cảnh (`leave`) muốn quay lại phải có lối vào (`enter` hoặc motion đi vào), không xuất hiện sẵn ở cut đầu. | Guard |

## G. Ghi chú theo series

> Nguồn chuẩn đọc bằng máy nằm ở `story_workflow_ui/preproduction/<series>/series-bible.json` (tự động nạp vào `stage4-direct.mjs --brief` và kiểm tra bởi `rule-guards.mjs`). Phần dưới đây là bản tóm tắt đọc nhanh cho con người:

- **Naruto Hắc Hóa:** đối thoại với Cửu Vĩ đặt trong không gian phong ấn 3/4 (lồng cố định, ba trạng thái cửa); Sharingan gắn lên một bên mắt Obito/Kakashi, không lên trán; Nagato dùng nhân vật 长门, không dùng Pain (Yahiko); lời Kushina: "Nhớ ăn no, nhớ mặc ấm, đừng để đau ốm".
- **Naruto Hắc Hóa, trang phục:** không băng trán từ khi rời Jiraiya (`naruto`; hồi ức trước đó dùng `narutoLeaf`). Tập 3 chỉ ĐẶT may áo đen xoáy nước, vẫn mặc áo đỏ rách; mặc áo đen từ đầu tập 5 (ảnh chờ duyệt: `ep03/incoming/naruto-dark-coat/`). Luôn đối chiếu trạng thái trang phục/đạo cụ với cốt truyện.
- **Nhật Thành:** Canis ≠ Cabaji; aura đen–tím–xanh và mắt đỏ là lựa chọn riêng của Canis.
- **Naruto Hắc Hóa · âm thanh (từ tập 4):** chỉ giọng kể + hiệu ứng theo hành động; không đặt `bgm`/`ambience` (người dùng thấy tiếng nền ồn, khó chịu). `ambience-village` là bản thu chợ đông người. Không dùng SFX `ninja-run`: bản thu lẫn giai điệu sáo, nghe như meme; cảnh lao/chạy dùng `whoosh`, `bush-rustle` hoặc `cloth-rustle`. Nhạc `action` có sáo từ khoảng giây 21 của file, chỉ dùng phần trước đó.
- **Naruto Hắc Hóa · Shino:** luôn đeo kính, mọi cut mọi tập (mặt `眼镜装酷`). Đàn bọ là chấm đen chuyển động (`swarm`), không dùng ảnh tĩnh; cú toàn có đồng đội thì `layer: behind` để không che mặt.

## Mẫu đã được khen (tham khảo, không phải công thức)

- Đối đầu hai phe, ranh giới tia sét: ![Đối đầu](examples/lightning-boundary-review.png)
- Aura bật một nhịp rồi dịu, mặt vẫn rõ: ![Aura](examples/upgraded-aura.png)
- Nổ dẫn chuyển cảnh (chỉ một lần): ![Nổ](examples/explosion-transition.png)
- Naruto Tập 01 v9 — mốc "ổn nhất" về nhịp cắt và bong bóng: `examples/naruto-ch01-v9/`
