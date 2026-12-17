# Sản phẩm v1 · Pipeline dựng truyện theo cảnh

Từ một truyện chữ, agent phân tích toàn tập rồi xử lý từng cảnh đến khi có board để người dùng duyệt. Studio 3022 hiển thị cảnh, lưu bản dựng và cung cấp công cụ cho agent. Chế độ IDE dùng trực tiếp agent đang làm việc, không cần khóa API riêng.

## Bắt đầu

Sau khi [cài thư viện](README.vi.md#cài-đặt--chạy-nhanh), chạy trong PowerShell từ thư mục gốc.

```powershell
cd story_workflow_ui
npm.cmd start
```

Chọn tập trong danh sách gần đây và chạy lệnh `--next` được in ra. Lệnh đó cho biết cảnh nào cần duyệt, cảnh nào bị chặn và bước tiếp theo. Khi cần xem hình, mở Studio bằng `npm.cmd run video:edit:dev` rồi vào http://127.0.0.1:3022. Nếu Studio đang chạy, dùng lại phiên đó.

| Cần làm | Điểm vào |
|---|---|
| Nhập truyện, duyệt beat, khóa casting và timing | [Các chặng pipeline](story_workflow_ui/visual-editor/pipeline/README.md) |
| Giao việc cho agent trong IDE | [Studio MCP](story_workflow_ui/visual-editor/SCRIPT-PLANS.md) và [vòng xử lý theo cảnh](story_workflow_ui/visual-editor/agent-runtime/ide-workflow.mjs) |
| Tìm bước tiếp theo và điều phối một cảnh | [orchestrator.mjs](story_workflow_ui/visual-editor/agent-runtime/orchestrator.mjs) |
| Tìm dữ liệu một tập trên máy | `story_workflow_ui/preproduction/<series>/<episode>/` chứa truyện, khóa, direction, board và review |
| Kiểm tra Studio và trạng thái dự án trên máy sản xuất | [video-system/RESUME.md](video-system/RESUME.md) |
| Kiểm tra code | `npm.cmd run video:edit:check` trong `story_workflow_ui` |

Trạng thái duyệt lấy từ hồ sơ cảnh và revision đang dùng. Ảnh trong scratch và báo cáo thử nghiệm không thay thế hồ sơ duyệt.

## Công cụ ngoài luồng v1

- **Thử nghiệm model** · `agent:produce` là nhánh API V3-C tùy chọn. Các lệnh `agent:bench`, `agent:director-bench` và `agent:eval` phục vụ đánh giá. Không cần chạy chúng để tiếp tục một cảnh trong IDE.
- **Phụ thuộc** · Giữ `motion_intro/node_modules` cho Remotion và `asset_browser/psd_bridge.py` cho trích xuất PSD cục bộ. Một số test dùng dữ liệu EP02 trong `script-analysis`.
- **Hệ cũ trên máy** · `simple-scene`, Asset Hub, Film Studio 3010, `orchestrator_ui`, `dressing_room` và `audio_audition` có dữ liệu hoặc cách vận hành riêng. Xem lệnh cũ bằng `npm.cmd --prefix legacy run`. Dùng `npm.cmd --prefix legacy start` để chạy server 3010 trước đây. Các lệnh này cần mã nguồn cục bộ tương ứng.
- **Lưu trữ** · [Tài liệu cũ](story_workflow_ui/docs/archive/) và `story_workflow_ui/scratch/_archive/` giữ báo cáo, bản thử và snapshot lịch sử. Các board đang được đối chiếu vẫn ở đường dẫn ban đầu.
