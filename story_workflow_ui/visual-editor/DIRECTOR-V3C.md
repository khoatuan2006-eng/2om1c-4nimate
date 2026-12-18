# Sản xuất từng cảnh qua API · V3-C

Chạy trong `story_workflow_ui` bằng Node 22 và Studio hiện có. Trên Windows dùng `npm.cmd` để gọi npm trực tiếp. Khởi động Studio bằng `npm.cmd run video:edit:dev` nếu cổng 3022 chưa chạy.

## Kiểm tra trước

```powershell
npm.cmd run agent:produce -- --series=naruto-hac-hoa --episode=ep09
```

Lệnh mặc định chỉ đọc trạng thái trên đĩa và Studio. Không gọi model, tạo giọng đọc, ghi cảnh hoặc thử khóa. Khi không truyền `--scene`, chương trình tìm cảnh đầu tiên chưa duyệt. Đọc `blockers`, `usedCalls`, `caps`, `sceneRevision` và `board`. Đường dẫn board tính từ thư mục tập.

Để kiểm tra bước công việc chi tiết, dùng `npm.cmd run agent:run -- --series=naruto-hac-hoa --episode=ep09 --scene=S03 --next`.

## Chạy có phí

Dùng biến môi trường `ANTHROPIC_BASE_URL` của gateway HTTPS hỗ trợ Messages và `ANTHROPIC_API_KEY` hoặc `ANTHROPIC_AUTH_TOKEN`. Dùng khóa mới, không ghi vào repo. Không dùng Claude Code, Duet hay khóa OpenAI để khởi chạy lệnh sản xuất.

Ví dụ cú pháp cho tập mới, thay slug, tập, file truyện và cảnh theo dự án thật. Phân tích truyện một lần cho cả tập. Sau duyệt beat, thêm `--scene=S01` và bỏ `--source` để xử lý một cảnh. Chỉ dùng `--real-api` khi đã cho phép chạy có phí và ghi preview vào Studio.

```powershell
npm.cmd run agent:produce -- --series=my-series --episode=ep01 --source=source.txt --real-api
npm.cmd run agent:produce -- --series=my-series --episode=ep01 --scene=S01 --v3c-cuts=4 --real-api
```

Mỗi lần tiếp tục chỉ xử lý một cảnh. Giữ các cổng duyệt beat, casting, tài nguyên và người duyệt cuối. Lệnh có thể chạy chuẩn bị TTS khi thiếu timing, không tự tách PSD hay xuất video. Casting dùng cơ chế Stage 2 hiện có. Nếu có yêu cầu bổ sung tài nguyên, xử lý theo trạng thái pipeline.

## Cách chọn phương án

1. DeepSeek V4 Pro viết direction. Studio kiểm tra, áp dụng bản hợp lệ và chụp ảnh từng cut. Sonnet 4.6 review và xử lý sửa lỗi.
2. Sau lần review hợp lệ đầu tiên, nếu không chờ bàn giao và còn ngân sách cho đề xuất, chọn và review lại, Sonnet đề xuất tối đa 3 patch cho mỗi cut yếu, tối đa 4 cut. Có thể đề xuất 0 cut. Chỉ chạy một vòng tìm phương án. Cần ít nhất một vòng sửa được phép.
3. Kiểm tra từng phương án trong bộ nhớ. Studio tạo ảnh Tier 1 theo các mốc trong review packet. Cột xáo trộn gồm bản gốc. Ảnh này dùng để chọn bố cục sơ bộ. Hiệu ứng, tiếp xúc và chuyển động vẫn cần xem lại ở Tier 2. Không suy ra va chạm chỉ từ tia lóe.
4. Sonnet chấm trong yêu cầu riêng. Giữ nguyên khi phiếu không đủ bằng chứng. Kiểm tra lại các patch ghép, chạy guard chính và chụp Tier 2 sau apply. Dùng cơ chế khôi phục vòng tốt hơn khi lỗi tăng. Nếu khôi phục, kiểm tra lại revision của board trước khi duyệt.
5. Trong thư mục tập, xem `scenes/_v3c/<scene>/<revision>/result.json` và các file board để truy vết. Bản cuối thuộc `scenes/<scene>.review-packet.json` và `boards/`. Bảng thử có thể không được tạo khi thiếu ảnh, không còn lượt hoặc không có phương án hợp lệ.

## Chi phí và giới hạn

`--max-calls` và `--max-cost` cộng dồn cho tập, mặc định kế thừa ngân sách đã lưu. Tập mới dùng 60 lượt và 5 USD ước tính. `--max-scene-calls` mặc định 12 mỗi lần chạy. `--v3c-cuts` nhận 1–4. Không tự tăng ngân sách. Kiểm tra lại bằng lệnh mặc định trước khi thay giới hạn.

Mốc 117.223 token mỗi lần chạy là dự toán trước lượt gọi. Đơn giá trong agent-runtime/model-rates.json chỉ dùng để dự phòng. Kích thước ảnh, retry, lỗi mạng và cách gateway ghi nhận có thể khiến hóa đơn thực khác số đo của ứng dụng. Chi phí TTS nằm ngoài bộ đếm model.

## Test không cần khóa

```powershell
node --test visual-editor/tests/director-v3c.test.mjs visual-editor/tests/phase3.test.mjs
```

Bài test dùng Studio giả lập và ảnh mẫu. Chạy thử với model thật và duyệt board vẫn cần thiết trước khi dùng cho cả tập.
