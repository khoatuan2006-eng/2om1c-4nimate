# Doyin · Hướng dẫn cho agent

**Một pipeline dựng truyện, hai chế độ.** EP09 sản xuất tự động bằng API Anthropic qua `agent:produce` (V3-C). Chế độ IDE dùng agent hiện tại và `agent:run -- --next`. Phân tích toàn tập một lần, từ casting đến review làm từng cảnh trong Studio 3022. Khi phát triển hoặc sản xuất, bắt đầu ở [RESUME](video-system/RESUME.md). Chỉ dùng `--real-api` khi người dùng cho phép chi phí và thao tác tương ứng.

## Phạm vi và quyền

- Dùng lại catalog, SQLite qua API, keyframe và composition của Studio. Giữ code dùng chung độc lập với tập và nhân vật. Ưu tiên năng suất, kể chuyện rõ, hành động dễ hiểu và liên tục. Chấp nhận chuyển pose thô. Tìm trong kho trước khi tạo tài nguyên cho nhu cầu còn thiếu.
- Tôn trọng cảnh đã khóa và các cổng duyệt. Agent tự review, người dùng duyệt. Không suy ra phê duyệt từ lời khen, chat, ảnh cũ hay test xanh. Chỉ xuất khi người dùng yêu cầu rõ và đủ quyền.
- Khi chọn cách thể hiện hình ảnh, đọc [bộ nhớ sáng tạo](creative-memory/RESUME.md) và sổ tay được dẫn ở đó. Khi làm trong `story_workflow_ui/`, xem [hướng dẫn tại thư mục](story_workflow_ui/AGENTS.md).
- Với mọi công việc trong `motion_intro/`, đọc và áp dụng [toàn bộ quy tắc native](docs/production/native.md) trước khi thao tác. Render native cần người dùng cho phép trong cuộc trò chuyện hiện tại. Các yêu cầu capsule, QG-2 và master chỉ thuộc luồng này.

Tài liệu lưu trữ và kết quả benchmark cung cấp bằng chứng lịch sử. Chỉ đọc khi nhiệm vụ liên quan.
