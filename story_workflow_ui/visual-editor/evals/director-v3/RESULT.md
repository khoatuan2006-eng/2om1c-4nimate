# Director Agent V3: dò phương án cho cut yếu

## Thay đổi
Sau khi tự soát sạch lỗi, V2 đưa thẳng cho người duyệt. V3 chèn một bước `explore_options` trước bước đó:
1. Đạo diễn chọn cut yếu nhất theo ảnh vừa xem và gọi `scene_cut_options` với 2–3 phương án. Các phương án phải khác trục (depth, framing, action, staging), mỗi phương án là một patch cho cut.
2. Công cụ apply từng phương án lên Studio thật và chụp preview cùng bản gốc. Board có chữ cái xáo trộn, nên đạo diễn không biết ô nào là bản gốc. File direction được trả lại nguyên trạng.
3. `scene_cut_choose` đòi một nhận xét cho từng ô trước khi chọn. Bản gốc có thể thắng; khi đó file giữ nguyên từng byte.
4. Ngân sách là `min(số cut, 4, max(2, ceil(số cut / 5)))` vòng. Sau đó cảnh được apply, chụp và soát lại như V2.

Code: `agent-runtime/option-search.mjs`, `scene-tools.mjs` (`sceneCutOptions`, `sceneCutChoose`, `studioCutRenderer`), `ide-workflow.mjs`, `studio-mcp.mjs`. Test: `director-agent-v3.test.mjs`, `ide-workflow.test.mjs`.

## Thử offline (S06 E2 take3, bản đã tự soát đạt)
Không có dữ liệu V2 của EP09-S03 trong repo, Drive hay thư mục chung, nên cảnh thử là S06 E2 take3. Hai đạo diễn độc lập cùng chọn 4 cut yếu và mỗi người viết 3 phương án cho mỗi cut. Board được chụp bằng renderer canvas của Studio và chấm mù bằng mắt.

- Bản gốc V2 thắng 0/8 lần. Cut đã chọn có đúng Kisame, lửa ra từ miệng cả hai phân thân, có tiền/trung/hậu cảnh và cận mặt đúng lời kể.
- Phần lớn mức cải thiện đến từ việc sửa sai nhân vật (Kisame bị dựng bằng ảnh Naruto). 10 cut còn lại vẫn sai, nên cả cảnh thiếu nhất quán. Lỗi lặp cả cảnh phải được báo là lỗi đạo diễn ở bước soát, bước dò phương án theo cut không sửa được.
- Bản gốc giữ hiệu ứng ám màu nên việc chấm chỉ mù một phần.
- Luồng nước (asset 102) không nối thành dòng ngang được, vẫn lộ đường ghép. Đây là thiếu tài nguyên.

Board (repo bỏ qua *.jpg nên board được gửi kèm trong task, không commit): `compare-4cuts.jpg` (V2 | V3 đạo diễn A | V3 đạo diễn B), `blind-judging.jpg` (khung đỏ là gốc, khung xanh là ô được chọn), `full-scene-v2-vs-v3.jpg`.

## Chi phí ước tính (cảnh 19 cut, 4 vòng)
Mỗi vòng tốn khoảng 2–3k token output, một ảnh board khoảng 1.6k token input, và 3–4 lần apply cộng chụp. Phải apply và soát lại 19 ảnh một lần (khoảng 15–20k token). Context dự kiến tăng từ khoảng 51k lên khoảng 85–95k token, gần gấp đôi V2. Thời gian thêm khoảng 5–8 phút. Đây là ước tính; số thật nằm ở dòng cuối của `session.jsonl` khi chạy `scripts/run-director-v3.ps1`.

## Kiểm chứng bằng Sonnet thật (Team Local)
```powershell
cd D:\Doyin; git fetch origin; git checkout claude/director-agent-v3; cd story_workflow_ui; npm ci; powershell -ExecutionPolicy Bypass -File visual-editor\scripts\run-director-v3.ps1 -ProjectId <id> -Scene S03
```
Studio phải đang chạy ở 127.0.0.1:3022. Script dùng Claude Code đã đăng nhập bằng gói thuê bao, không dùng API key, và dừng ở bước người duyệt. Log có token và thời gian để so với V2.
