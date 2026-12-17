# Trạng thái Studio trên máy sản xuất

Khi dựng/sửa truyện trong Studio, dùng skill [studio-storytelling](../../.agents/skills/studio-storytelling/SKILL.md). Skill dẫn tới quy trình và công cụ kiểm tra tình tiết; không thay nguồn trạng thái SQLite. Các bản bị người dùng bác không là mẫu đã đạt.

Từ D:/Doyin chạy `node video-system/status.mjs --project=nhat-thanh`. Đọc `pipeline` trước: tập mới nhất và lệnh `nextCommand` (chạy từ `story_workflow_ui/`) cho biết cảnh nào đang chờ gì. Sau đó đọc profile, checkpoint ngắn và liveWorkflow. Nếu Studio chưa chạy, liveWorkflow phải ghi unavailable; không lấy revision trong MD hoặc chat làm trạng thái thật.

Đọc [hợp đồng đầu ra](../../video-system/PRODUCTION-WORKFLOW.md) khi dựng và [bộ nhớ sáng tạo](../../creative-memory/RESUME.md) trước khi dàn dựng. Dùng SQLite qua API Studio 3022. Giữ riêng revision của từng hệ. Preview 3032 chỉ dùng tham khảo.

Sau status, chạy production.auditCommand do status trả về khi cần đánh giá chuỗi. Nếu unavailable hoặc review stale, xác minh bản dựng trước; không suy ra duyệt. Giữ workflow SQLite, kho/prepare media, model/keyframe và composition đã có. Không tạo preview/kho scene/renderer song song.
