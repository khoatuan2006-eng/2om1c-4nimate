# Doyin · Dựng truyện tranh động

Phân tích toàn tập một lần. Từ casting trở đi, agent làm từng cảnh trong Studio 3022.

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
| [IDE](story_workflow_ui/visual-editor/pipeline/README.md) | Agent hiện tại làm theo `--next`. Không cần khóa model riêng. IDE và TTS có thể có chi phí riêng. |

**Agent mới** đọc [AGENTS.md](AGENTS.md). **Người phát triển** xem [bản đồ mã nguồn](PROJECT-MAP.md).

## Tiếp tục một tập

Chạy từ gốc repo trong PowerShell sau khi cài thư viện.

```powershell
cd story_workflow_ui
npm.cmd start
```

Lệnh này liệt kê tập và cảnh đang chờ. Chọn đúng tập rồi dùng lệnh theo chế độ ở bảng trên. Lệnh `--next` in trên màn hình dành cho IDE. Nếu chưa có tập, xem [cách nhập truyện và làm từng cảnh](story_workflow_ui/visual-editor/pipeline/README.md).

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
- **Giọng đọc** · Để tạo timing mới, khôi phục `story_workflow_ui/backend/services/` và cấu hình nhà cung cấp TTS từ máy sản xuất, gồm `tts-providers.service.mjs` và `tts.service.mjs`. Chọn `voiceId` trong `preproduction/<series>/<episode>/pipeline.json`. [Các dịch vụ riêng](story_workflow_ui/visual-editor/private-services.mjs) và bridge PSD nằm ngoài Git.

Dữ liệu tập, kho hình và cơ sở dữ liệu trên máy sản xuất có thể thiếu trong bản clone. Cài thư viện không khôi phục các dữ liệu này. Xem [ảnh mẫu](docs/assets/showcase/) để hình dung đầu ra.
