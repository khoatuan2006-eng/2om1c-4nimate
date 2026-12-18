# Bản đồ sản phẩm

[Bắt đầu và cài đặt](README.vi.md) · [Quy tắc agent](AGENTS.md)

| Cần làm | Điểm vào |
|---|---|
| Sản xuất API tự động · EP09 | [V3-C](story_workflow_ui/visual-editor/DIRECTOR-V3C.md) · [agent:produce](agent/src/agent-runtime/production.mjs) |
| Nhập truyện, duyệt beat, khóa casting và timing | [Các chặng pipeline](agent/src/pipeline/README.md) |
| Giao việc cho agent trong IDE | [Studio MCP](story_workflow_ui/visual-editor/SCRIPT-PLANS.md) và [vòng xử lý theo cảnh](agent/src/agent-runtime/ide-workflow.mjs) |
| Tìm bước tiếp theo và điều phối một cảnh | [orchestrator.mjs](agent/src/agent-runtime/orchestrator.mjs) |
| Tìm dữ liệu một tập trên máy | `story_workflow_ui/preproduction/<series>/<episode>/` chứa truyện, khóa, direction, board và review |
| Kiểm tra Studio và trạng thái dự án trên máy sản xuất | [Trạng thái Studio](docs/production/studio.md) |
| Tra lệnh theo chặng | [Sản xuất](docs/production/stages.md) · [Test pipeline](docs/development/pipeline-tools.md) |
| Phát triển editor | [Studio 3022](story_workflow_ui/visual-editor/README.md) · [Staging loop](docs/development/staging-loop.md) |
| Kiểm tra code | `npm.cmd run video:edit:check` trong `story_workflow_ui` |

Trạng thái duyệt lấy từ hồ sơ cảnh và revision đang dùng. Ảnh trong scratch và báo cáo thử nghiệm không thay thế hồ sơ duyệt.

<a id="workspace"></a>
## Bốn khối mã nguồn

Mở [Doyin.code-workspace](Doyin.code-workspace) trong VS Code để tập trung vào sản phẩm. Cấu hình này chỉ ẩn các thư mục phụ khỏi Explorer. Mở thư mục gốc trực tiếp để xem tất cả.

Sửa mã nguồn tại các thư mục dưới đây. Các đường dẫn cũ trong `story_workflow_ui/visual-editor` dùng chung mã nguồn qua liên kết thư mục hoặc file chuyển tiếp.

| Công việc | Thư mục |
|---|---|
| Giao diện, API, hiệu ứng, compiler và xuất | [studio/src](studio/src/) |
| Đạo diễn, pipeline, bộ nhớ và đánh giá | [agent/src](agent/src/) |
| Thư viện, tìm kiếm và chỉ mục PSD | [assets/src](assets/src/) |
| Lưu trữ, sao lưu và kiểm tra sản xuất | [projects/src](projects/src/) |
| Khởi động, cấu hình và test tích hợp | [story_workflow_ui](story_workflow_ui/) |

### Quy tắc khi sửa code

- Điểm gọi API là [production.mjs](agent/src/agent-runtime/production.mjs). Hàm `productionLimits` tính giới hạn. Hàm `awaitingApproval` kiểm tra bản review có khớp revision đang chờ duyệt hay chưa.
- Bốn khối nhập mã trực tiếp từ nơi triển khai. Giữ các file chuyển tiếp trong `story_workflow_ui/visual-editor` cho lệnh và công cụ cũ. Studio, Assets và Projects chỉ dùng công cụ Agent trong test và bốn CLI đánh giá offline.
- Khi cần đường dẫn media, dùng [data-paths.mjs](projects/src/data-paths.mjs). Khi cần vị trí kho cũ trên máy, dùng [workspace-paths.mjs](workspace-paths.mjs). Chỉ nhập `project-store.mjs` khi cần thao tác với kho dự án.
- Để sửa cách so khớp từ khóa, xem [search-text.mjs](assets/src/search-text.mjs). Để sửa gợi ý lỗi chính tả của compiler, xem [suggestions.mjs](studio/src/scene-compiler/suggestions.mjs).

Từ `story_workflow_ui`, chạy `npm.cmd run lint` để kiểm tra JavaScript và `npm.cmd run check:boundaries` để kiểm tra phụ thuộc JS, TS và TSX. Chạy `npm.cmd run format -- ../projects/src/project-store.mjs` để định dạng một file. Thay đường dẫn bằng file vừa sửa.

### Dữ liệu tại máy

[workspace.mjs](story_workflow_ui/workspace.mjs) tạo các liên kết khi cài đặt. Trên Windows dùng junction, trên Linux và macOS dùng symlink. Có thể chạy lại sau khi đưa dữ liệu vào máy. Sao lưu thư mục gốc một lần, tránh duyệt cả liên kết và thư mục gốc. Tiếp tục sửa bản dựng qua API Studio.

| Đường dẫn thuận tiện | Vị trí lưu hiện tại |
|---|---|
| `projects/preproduction` | `story_workflow_ui/preproduction` |
| `projects/data` | `story_workflow_ui/visual-editor/data` |
| `assets/audio-library` | `story_workflow_ui/audio-library` |
| `assets/library` | `asset_browser/library` nếu có |

Trong `story_workflow_ui`, chạy `npm.cmd run video:edit:check` để kiểm tra Studio. Dùng `npm.cmd run check:services` để kiểm tra riêng [dịch vụ Studio](studio/src/providers/) khi chặn import từ Asset Hub. Xem [cài đặt dịch vụ](docs/development/studio.md#studio-providers).

## Công cụ ngoài luồng sản xuất

- **Thử nghiệm model** · Các lệnh `agent:bench`, `agent:director-bench` và `agent:eval` phục vụ đánh giá. Không cần chạy chúng để tiếp tục một cảnh trong IDE.
- **Phụ thuộc** · Giữ `motion_intro/node_modules` cho Remotion và `asset_browser/psd_bridge.py` cho trích xuất PSD cục bộ. Một số test dùng dữ liệu EP02 trong `script-analysis`.
- **Hệ cũ trên máy** · `legacy-local/` chứa `orchestrator_ui`, `dressing_room` và `audio_audition`. Trong `story_workflow_ui/`, `legacy/` chứa launcher, giao diện cũ và server 3010. `legacy/frontend/js/` vẫn cung cấp kiểm tra dữ liệu cho TTS. `simple-scene/` và `renders/` giữ đường dẫn dữ liệu cũ. Xem lệnh cũ bằng `npm.cmd --prefix legacy run`. Dùng `npm.cmd --prefix legacy start` để chạy server 3010 trước đây. Các lệnh này cần mã nguồn cục bộ tương ứng.
- **Lưu trữ** · [Báo cáo hệ thống](docs/archive/) và [tài liệu cũ](story_workflow_ui/docs/archive/) và `story_workflow_ui/scratch/_archive/` giữ báo cáo, bản thử và snapshot lịch sử. Các board đang được đối chiếu vẫn ở đường dẫn ban đầu.
