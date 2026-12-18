# Tiếp tục dựng một cảnh

1. Từ gốc repo chạy `cd story_workflow_ui` rồi `npm.cmd start`. Chọn đúng series và tập được giao. Nếu chưa có tập, [tạo bản mẫu](../README.vi.md#tạo-tập-mẫu-không-cần-api).
2. **API · EP09** chạy `npm.cmd run agent:produce -- --series=naruto-hac-hoa --episode=ep09`. Thêm `--scene=S03` nếu được giao đúng S03. Đọc `blockers` trước khi chạy có phí theo [V3-C](../story_workflow_ui/visual-editor/DIRECTOR-V3C.md).
3. **Nếu dùng IDE**, thay bước 2 bằng lệnh `--next` vừa in. Làm theo [hồ sơ từng cảnh](../story_workflow_ui/visual-editor/pipeline/README.md).
4. Kiểm tra [trạng thái Studio](../docs/production/studio.md) khi phát triển hoặc dựng cảnh. Giữ cảnh đã khóa, dừng ở cổng cần người duyệt. Sau khi sửa, xem lại board đúng revision.
