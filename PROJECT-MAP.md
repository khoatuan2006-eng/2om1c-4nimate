# Bản đồ sản phẩm

[Bắt đầu và cài đặt](README.vi.md) · [Quy tắc agent](AGENTS.md)

| Cần làm | Điểm vào |
|---|---|
| Sản xuất API tự động · EP09 | [V3-C](story_workflow_ui/visual-editor/DIRECTOR-V3C.md) · [agent:produce](story_workflow_ui/visual-editor/agent-runtime/production.mjs) |
| Nhập truyện, duyệt beat, khóa casting và timing | [Các chặng pipeline](story_workflow_ui/visual-editor/pipeline/README.md) |
| Giao việc cho agent trong IDE | [Studio MCP](story_workflow_ui/visual-editor/SCRIPT-PLANS.md) và [vòng xử lý theo cảnh](story_workflow_ui/visual-editor/agent-runtime/ide-workflow.mjs) |
| Tìm bước tiếp theo và điều phối một cảnh | [orchestrator.mjs](story_workflow_ui/visual-editor/agent-runtime/orchestrator.mjs) |
| Tìm dữ liệu một tập trên máy | `story_workflow_ui/preproduction/<series>/<episode>/` chứa truyện, khóa, direction, board và review |
| Kiểm tra Studio và trạng thái dự án trên máy sản xuất | [Trạng thái Studio](docs/production/studio.md) |
| Tra lệnh theo chặng | [Sản xuất](docs/production/stages.md) · [Test pipeline](docs/development/pipeline-tools.md) |
| Phát triển editor | [Studio 3022](story_workflow_ui/visual-editor/README.md) · [Staging loop](docs/development/staging-loop.md) |
| Kiểm tra code | `npm.cmd run video:edit:check` trong `story_workflow_ui` |

Trạng thái duyệt lấy từ hồ sơ cảnh và revision đang dùng. Ảnh trong scratch và báo cáo thử nghiệm không thay thế hồ sơ duyệt.

## Công cụ ngoài luồng v1

- **Thử nghiệm model** · Các lệnh `agent:bench`, `agent:director-bench` và `agent:eval` phục vụ đánh giá. Không cần chạy chúng để tiếp tục một cảnh trong IDE.
- **Phụ thuộc** · Giữ `motion_intro/node_modules` cho Remotion và `asset_browser/psd_bridge.py` cho trích xuất PSD cục bộ. Một số test dùng dữ liệu EP02 trong `script-analysis`.
- **Hệ cũ trên máy** · `simple-scene`, Asset Hub, Film Studio 3010, `orchestrator_ui`, `dressing_room` và `audio_audition` có dữ liệu hoặc cách vận hành riêng. Xem lệnh cũ bằng `npm.cmd --prefix legacy run`. Dùng `npm.cmd --prefix legacy start` để chạy server 3010 trước đây. Các lệnh này cần mã nguồn cục bộ tương ứng.
- **Lưu trữ** · [Báo cáo hệ thống](docs/archive/) và [tài liệu cũ](story_workflow_ui/docs/archive/) và `story_workflow_ui/scratch/_archive/` giữ báo cáo, bản thử và snapshot lịch sử. Các board đang được đối chiếu vẫn ở đường dẫn ban đầu.
