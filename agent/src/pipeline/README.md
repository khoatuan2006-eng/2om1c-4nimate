# Pipeline từng cảnh · API và IDE

Chạy từ `story_workflow_ui`. Dùng `npm.cmd start` để tìm tập.

- **API tự động · EP09** · Theo [V3-C](../../../story_workflow_ui/visual-editor/DIRECTOR-V3C.md). `npm.cmd run agent:produce -- --series=naruto-hac-hoa --episode=ep09` kiểm tra trạng thái. Chỉ bật `--real-api` khi được phép.
- **IDE** · Chạy lệnh `--next` được in ra, xử lý một bước rồi kiểm tra lại. Không cần khóa model riêng.

Cả hai chế độ nhận `--scene=S03` để giới hạn vào cảnh được giao. Thay S03 bằng mã thực tế.

## Khi chưa có tập

Đặt truyện ở `preproduction/<series>/<nguồn>.txt`, cách đoạn bằng dòng trống. Ví dụ tạo bản phân tích với 10 đoạn mỗi cảnh để rà lại cách chia.

```powershell
node visual-editor/pipeline/stage1-beats.mjs --series=my-series --episode=ep01 --source=source.txt --paras-per-scene=10
```

Đối chiếu `story-beats.json` và `01-beats-review.md` với truyện gốc. Xác minh và lấy duyệt trước khi chuyển sang casting. Với tập đã có beat, tiếp tục từ hồ sơ hiện tại.

## Mỗi lần một cảnh

Trong `preproduction/<series>/<episode>/`, dùng `scenes/<S>/` cho khóa và `scenes/<S>.*` cho hồ sơ cảnh.

1. **Casting và tài nguyên** · Chọn theo beat của cảnh, kiểm tra `casting-lock.json`. Nếu cổng 2.5 chờ quyết định, trình ứng viên cho người dùng trước khi tách PSD.
2. **Thời lượng** · Kiểm tra lời thoại và `timing-lock.json` trước khi dàn dựng.
3. **Đạo diễn** · Kiểm tra xem hành động có dễ hiểu khi tắt tiếng. Viết direction, chạy guard và xem preview Tier 1. Sửa lỗi trước khi áp vào Studio.
4. **Review** · Chụp board Tier 2 từng cut, xem ảnh, sửa và kiểm lại các cut bị ảnh hưởng. Lưu review theo đúng revision. Người dùng duyệt bản hiện tại trước khi chuyển cảnh. Duyệt cảnh và cho phép xuất video là hai quyết định riêng.

[Lệnh theo chặng](../../../docs/production/stages.md) · [Studio MCP](../../../story_workflow_ui/visual-editor/SCRIPT-PLANS.md) · [Công cụ kiểm thử](../../../docs/development/pipeline-tools.md)
