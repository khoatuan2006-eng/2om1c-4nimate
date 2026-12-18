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

## Cấu trúc Studio

Mở [Doyin.code-workspace](Doyin.code-workspace) trong VS Code để tập trung vào sản phẩm. Cấu hình này chỉ ẩn các thư mục phụ khỏi Explorer. Mở thư mục gốc trực tiếp để xem tất cả.

Trong `story_workflow_ui/visual-editor/`, tìm theo công việc.

| Công việc | Thư mục |
|---|---|
| Giao diện, hook và CSS | `ui/` |
| Nhân vật, lớp hình và hiệu ứng | `composition/`, `overlays/`, `canvas-renderer/` |
| Từ truyện đến bản dựng | `pipeline/`, `agent-runtime/`, `scene-compiler/` |
| Tài nguyên, âm thanh và thao tác sửa cảnh | `assets/`, `audio/`, `authoring/` |
| API, lưu trữ, kiểm tra sản xuất và xuất | `server/`, `storage/`, `production/`, `export/` |
| Kiểm thử Studio | `tests/` và test riêng trong từng module |

Trong `story_workflow_ui`, chạy `npm.cmd run video:edit:check` để kiểm tra Studio. Dùng `npm.cmd run check:services` để kiểm riêng giao diện TTS, giọng đọc và Gemini. Khi thiếu adapter cục bộ, test xác nhận lỗi thiếu dịch vụ rồi báo skip. [Ghi chú backend cục bộ](docs/development/studio.md).

## Công cụ ngoài luồng sản xuất

- **Thử nghiệm model** · Các lệnh `agent:bench`, `agent:director-bench` và `agent:eval` phục vụ đánh giá. Không cần chạy chúng để tiếp tục một cảnh trong IDE.
- **Phụ thuộc** · Giữ `motion_intro/node_modules` cho Remotion và `asset_browser/psd_bridge.py` cho trích xuất PSD cục bộ. Một số test dùng dữ liệu EP02 trong `script-analysis`.
- **Hệ cũ trên máy** · `legacy-local/` chứa `orchestrator_ui`, `dressing_room` và `audio_audition`. Trong `story_workflow_ui/`, `legacy/` chứa launcher, giao diện cũ và server 3010. `legacy/frontend/js/` vẫn cung cấp kiểm tra dữ liệu cho TTS. `simple-scene/` và `renders/` giữ đường dẫn dữ liệu cũ. Xem lệnh cũ bằng `npm.cmd --prefix legacy run`. Dùng `npm.cmd --prefix legacy start` để chạy server 3010 trước đây. Các lệnh này cần mã nguồn cục bộ tương ứng.
- **Lưu trữ** · [Báo cáo hệ thống](docs/archive/) và [tài liệu cũ](story_workflow_ui/docs/archive/) và `story_workflow_ui/scratch/_archive/` giữ báo cáo, bản thử và snapshot lịch sử. Các board đang được đối chiếu vẫn ở đường dẫn ban đầu.
