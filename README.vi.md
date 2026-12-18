# Doyin · Dựng truyện tranh động

Phân tích toàn tập một lần. Từ casting trở đi, agent làm từng cảnh trong Studio 3022.

| Khối | Trách nhiệm |
|---|---|
| [studio](studio/src/) | Giao diện, biên dịch cảnh, bố cục, hiệu ứng, âm thanh và xuất |
| [agent](agent/src/) | Điều phối từng cảnh, gọi model, review, tự sửa và đánh giá |
| [assets](assets/src/) | Tìm kiếm, lập chỉ mục PSD, tra cứu pose và thư viện |
| [projects](projects/src/) | Lưu bản dựng, phiên sửa, sao lưu, phục hồi và hồ sơ sản xuất |

`story_workflow_ui` giữ lệnh npm, điểm khởi động, cấu hình và test tích hợp. Xem [bản đồ đường dẫn](PROJECT-MAP.md#workspace) trước khi di chuyển dữ liệu.

> **Cảnh báo dữ liệu:** `projects/data`, `projects/preproduction`, `assets/library`, `assets/audio-library`, `*/node_modules` và `story_workflow_ui/visual-editor/<module>` là **liên kết thư mục (junction)**, không phải bản sao. `projects/data` trỏ thẳng vào toàn bộ dữ liệu Studio thật. Không xóa các thư mục này hoặc thư mục cha của chúng bằng `rm -rf`/`Remove-Item -Recurse`; muốn gỡ liên kết thì dùng `cmd /c rmdir <đường-dẫn>` (chỉ xóa liên kết). Không tạo junction từ worktree tạm vào các thư mục này.

```text
Truyện → Beat toàn tập → Người dùng duyệt beat
                              ↓
           Casting → Duyệt tài nguyên → Timing
                                          ↓
                   Duyệt cảnh ← Review ← Đạo diễn
                                  └─ lỗi → sửa và xem lại
```

| Chế độ | Cách tiếp tục trong `story_workflow_ui` |
|---|---|
| [API tự động · EP09](story_workflow_ui/visual-editor/DIRECTOR-V3C.md) | `npm.cmd run agent:produce -- --series=naruto-hac-hoa --episode=ep09` kiểm tra trạng thái. Chỉ thêm `--real-api` khi cho phép chạy có phí và ghi preview. |
| [IDE](agent/src/pipeline/README.md) | Agent hiện tại làm theo `--next`. Không cần khóa model riêng. IDE và TTS có thể có chi phí riêng. |

**Agent mới** đọc [AGENTS.md](AGENTS.md). **Người phát triển** xem [bản đồ mã nguồn](PROJECT-MAP.md).

## Tiếp tục một tập

Chạy từ gốc repo trong PowerShell sau khi cài thư viện.

```powershell
cd story_workflow_ui
npm.cmd start
```

Lệnh này liệt kê tập và cảnh đang chờ. Chọn đúng tập rồi dùng lệnh theo chế độ ở bảng trên. Lệnh `--next` in trên màn hình dành cho IDE. Nếu chưa có tập, xem [cách nhập truyện và làm từng cảnh](agent/src/pipeline/README.md).

Khi cần xem cảnh, mở [Studio 3022](http://127.0.0.1:3022). Nếu Studio đang tắt, chạy `npm.cmd run video:edit:dev` ở một terminal khác trong `story_workflow_ui`.

<a id="setup"></a>
## Cài đặt lần đầu

Dùng Node.js 22.19.x, npm và FFmpeg có `ffprobe` trên PATH. Từ gốc repo chạy lần lượt để cài thư viện Remotion và Studio.

```powershell
cd motion_intro
npm.cmd ci
cd ../story_workflow_ui
npm.cmd ci
```

Sau khi cài, npm tự chạy `node workspace.mjs`. Nếu đã có thư viện và vừa cập nhật từ cấu trúc cũ, chạy lệnh này một lần trong `story_workflow_ui` trước khi mở Studio. Lệnh tạo liên kết thư mục và dừng nếu đường dẫn đã có nội dung khác.

## Tạo tập mẫu không cần API

Trong `story_workflow_ui`, dùng tên series chưa tồn tại. Ví dụ PowerShell tạo hai đoạn truyện và kiểm tra nguyên văn, dừng trước duyệt.

```powershell
if (Test-Path preproduction/demo) { throw "Hãy chọn tên series khác" }
New-Item -ItemType Directory -Path preproduction/demo | Out-Null
"Lan mở cửa.`n`nMột lá thư rơi xuống." | Set-Content preproduction/demo/source.txt -Encoding utf8
node visual-editor/pipeline/stage1-beats.mjs --series=demo --episode=ep01 --source=source.txt --paras-per-scene=2
node visual-editor/pipeline/stage1-beats.mjs --series=demo --episode=ep01 --verify
```

Mở `preproduction/demo/ep01/01-beats-review.md` và `story-beats.json` cùng thư mục. Bản mẫu chỉ kiểm tra bước phân tích.

## Chuẩn bị máy sản xuất

- **API** · Trong terminal chạy Studio hoặc CLI cần dùng model, đặt `ANTHROPIC_BASE_URL` tới gateway HTTPS hỗ trợ Messages và nạp `ANTHROPIC_API_KEY` hoặc `ANTHROPIC_AUTH_TOKEN` từ nơi giữ bí mật. Không ghi khóa vào Git. [Hướng dẫn chạy và giới hạn V3-C](story_workflow_ui/visual-editor/DIRECTOR-V3C.md).
- **PSD** · Cài Python 3 và chạy `python -m pip install psd-tools Pillow`. Thử `python -c "import psd_tools, PIL"`. Đọc layer và xem thumbnail dùng các thư viện này. Tách layer cần thêm `asset_browser/psd_bridge.py` từ máy sản xuất ở gốc repo.
- **Giọng đọc** · Studio tự quản lý danh sách giọng, cache và đo thời lượng bằng `ffprobe`. Đặt `voiceId` trong `preproduction/<series>/<episode>/pipeline.json`. Để tạo giọng thật, cài SDK của nhà cung cấp cho Python và cấu hình quyền sử dụng. Xem [dịch vụ Studio](docs/development/studio.md#studio-providers).
- **Tìm kiếm** · Studio có thể tìm trong chỉ mục PSD cục bộ. Gemini dùng khóa riêng khi phân tích bằng AI. Kiểm tra offline với `npm.cmd run check:services` trong `story_workflow_ui`. Không cần cài Asset Hub hoặc chạy server 3010.

Dữ liệu tập, kho hình và cơ sở dữ liệu trên máy sản xuất có thể thiếu trong bản clone. Cài thư viện không khôi phục các dữ liệu này. Xem [ảnh mẫu](docs/assets/showcase/) để hình dung đầu ra.
