# Kiểm tra và vận hành Studio

Chạy trong `story_workflow_ui`. Các bước phục hồi, xuất và kiểm thử có render chỉ chạy khi có quyền phù hợp.

## Kiểm tra

`npm.cmd run video:edit:check` chạy model, bảo toàn source, persistence, project store, phục hồi nháp và TypeScript. Các test bổ sung: `node --test visual-editor/tests/created-scenes.test.mjs visual-editor/tests/layer-order.test.mjs visual-editor/tests/agent-search.test.mjs visual-editor/tests/discovery.test.mjs`.

Build frontend: `npm.cmd run video:edit:build`. Chạy bản đã build: `npm.cmd run video:edit:start`. Backend HTTP độc lập Vite, mặc định chỉ nghe 127.0.0.1:3022, health tại `/api/health`. Dev/HMR riêng: `npm.cmd run video:edit:dev`. Không chạy dev và runtime cùng thư mục dữ liệu; khóa PID bảo vệ một chủ sở hữu. `EDITOR_DATA_DIR` cho dữ liệu riêng, `EDITOR_PORT` đổi cổng.

Các test chạy với backend riêng trên cổng ngẫu nhiên và dữ liệu tạm; không cần server 3022 đang mở, không ghi EP01.

Runtime giữ quyền sở hữu bằng thư mục `data.lease/owner.json` cạnh thư mục dữ liệu; `data/runtime.lock` là bản metadata tương thích. Gói metadata được chuẩn bị trước và đổi tên nguyên tử vào vị trí chính, tránh khoảng trống khi hai tiến trình cùng thu hồi khóa cũ. PID được đối chiếu với thời điểm khởi động của hệ điều hành. Khóa có chủ còn sống hoặc chưa xác minh được sẽ bị giữ nguyên; không tự xóa khóa lỗi để mở database. Đường dẫn junction/symlink được quy về thư mục thật để không mở cùng dữ liệu dưới hai tên khác nhau.

Dừng sạch sẽ giải phóng cả hai phần khóa. Sau crash hoặc HMR, gói cũ có thể nằm tại `data.lease-stale-<token>` để giữ dấu vết; gói staging bị gián đoạn nằm tại `data.lease-pending-<token>`, không tự trở thành khóa chính. Không xóa `data.lease` hay `runtime.lock` thủ công khi còn phiên hoạt động. Khóa legacy chưa có OS birth vẫn được tôn trọng khi PID còn sống. Journal phục hồi mới cũng có OS birth; journal cũ hoặc danh tính chưa rõ giữ nguyên dữ liệu để kiểm tra.

### Sao lưu và phục hồi nền tảng

Trong `story_workflow_ui`, chạy `node visual-editor/backup-cli.mjs create` để sao lưu online database, media và audio jobs vào `data/backups/<id>/`. SHA-256 từng file và toàn vẹn database được kiểm tra. Exports sinh lại và kho PSD nguồn bên ngoài không được sao lưu; cần giữ riêng mã ứng dụng/kho nguồn.

`node visual-editor/backup-cli.mjs list` liệt kê; `verify --id=<id>` kiểm tra lại. **Đóng editor trước khi** chạy `restore --id=<id>`. Restore chuẩn bị và kiểm tra toàn bộ dữ liệu trước khi đổi thư mục; bản trước được giữ tại `data.rollback-<id>`, receipt ghi đường dẫn. Journal cho phép lần mở tiếp theo phục hồi khi tiến trình chết giữa hai lần đổi tên. Các backup cũ đi cùng thư mục rollback. Có thể dùng `--backup=<đường dẫn thư mục backup>` và `--data-root=<thư mục dữ liệu>`. Giao diện riêng dùng cùng dịch vụ phục hồi với CLI; cổng nghiệm thu toàn nền tảng vẫn đang kiểm chứng.
# Kiểm thử vận hành background jobs

Runtime standalone từ chối công việc mới khi đang dừng. Audio giữ các dòng đã hoàn tất; hết thời gian chờ thì ghi `interrupted`, abort tiến trình/request provider cục bộ và không tự retry kết quả chưa xác định phía dịch vụ. Khởi động lại hoặc callback muộn không được ghi đè lần chạy mới.

Mỗi server chỉ cho xuất một video đồng thời, kể cả hai dự án khác nhau. Yêu cầu hủy được ghi xuống đĩa. Khi đóng server, worker được hủy hợp tác trước; nếu không thoát thì chỉ cây tiến trình do server này tạo mới được dừng cưỡng bức và chờ xác nhận thoát. PID không thuộc server chỉ được quan sát, không dùng làm quyền kill.

Worker được tách khỏi tiến trình cha, ghi log vào file và lưu PID/token cùng thời điểm khởi động lấy từ hệ điều hành. Sau restart, PID có thời điểm khởi động khác được coi là tiến trình khác, không giữ slot của phiên xuất cũ. Nếu thiếu hoặc không đọc được danh tính (gồm bản xuất cũ chưa có trường này), UI báo **Chưa xác minh được phiên xuất**, giữ bản dựng và chặn xuất thêm. Đây không phải quyền dừng cưỡng bức worker của server khác. Bộ đọc danh tính hỗ trợ Windows/Linux; bằng chứng vận hành hiện tại là Windows. Mỗi lần truy vấn Windows có timeout10s, không truy vấn OS cho worker đang được server này quản lý qua child handle.

Xuất video trộn audio thành WAV trước, rồi ghép H.264 và mã hóa AAC trực tiếp vào MP4 để giữ thông tin encoder priming. `snapshot.json`, `job.json` và verification dùng ghi atomic; worker kiểm tra SHA snapshot trước khi dựng. File trung gian nằm trong từng thư mục export và chưa có giao diện dọn dung lượng tự động.

`npm.cmd run video:edit:check` yêu cầu FFmpeg/ffprobe sẵn trong PATH (hoặc `FFMPEG_PATH`/`FFPROBE_PATH`) cho test media thật. QA scene dài là fixture lặp để thử tải, không phải phê duyệt nội dung hay master EP01. Xem [báo cáo ổn định](../archive/STABILIZATION.md) để biết cổng nào còn chưa được chứng minh.


Nháp đang sửa lưu riêng trong sessionStorage của từng tab; bản dự phòng dùng ID riêng trong localStorage. Lưu ở cửa sổ này không xóa nháp của cửa sổ khác, kể cả khi session của tab mới được sao chép. Nháp cũ được chuyển vào vùng riêng mà không xóa dữ liệu chung; archive cũ vẫn đọc được. Các archive trùng nội dung được gộp thành một dòng hiển thị, dữ liệu vẫn giữ nguyên. Nháp thuộc trình duyệt hiện tại, không nằm trong backup SQLite của server. Xóa dữ liệu trình duyệt hoặc hết dung lượng có thể làm giới hạn phục hồi; cảnh báo bộ nhớ vẫn được hiển thị.

Editor chỉ báo lưu thành công sau khi revision và nội dung phản hồi khớp bản vừa gửi. Nếu server đã lưu nhưng phản hồi bị mất/hỏng, nháp vẫn giữ nguyên; thử lại có thể báo xung đột. Dùng bước đọc bản mới và chọn bản cần giữ để tiếp tục, không tự ghi đè revision mới. Mở scene và khôi phục lịch sử cũng kiểm tra document thuộc scene và keyframe nằm trong thời lượng thực.

Scene đã duyệt và khóa được bảo vệ ở máy chủ. Lỗi này khác xung đột phiên bản: editor giữ nháp và cho giữ bản dự phòng rồi mở lại bản đã khóa; không ghi đè hay tự mở khóa. Nháp đã giữ nằm trong bộ nhớ trình duyệt.

Scene nằm trong phần đã duyệt được mở ở chế độ chỉ xem: có thể chọn đối tượng để xem thông số, phát video và chuyển scene. Các thao tác thay hình ảnh/keyframe/tài nguyên bị vô hiệu hóa. Nháp cũ của scene khóa được giữ riêng, không tự áp dụng khi mở lại. Nếu scene vừa bị khóa trong lúc đang chỉnh, dùng “Giữ nháp và mở lại bản đã khóa” để bảo toàn nháp trước khi tiếp tục điều hướng.

Tạo đoạn có timeout15s cho request máy chủ. Nếu chưa nhận xác nhận tạo audio/scene, nội dung giữ nguyên; kiểm tra công việc trước khi gửi lại. Lỗi tải giọng/nền có nút “Tải lại giọng và nền”. Audio chỉ cho sang chọn nền sau khi dữ liệu và thời lượng hợp lệ; các dòng đã tạo vẫn giữ khi tiếp tục sau lỗi provider.

Nháp tạo đoạn được lưu riêng cho từng cửa sổ. “Nháp tạo đoạn đã giữ” cho mở bản dự phòng thuộc dự án hiện tại; nội dung đang nhập được giữ trước khi thay. Nháp chưa gửi audio sẽ dùng mã mới khi mở ở cửa sổ khác; nháp đã gửi giữ mã công việc để tiếp tục. Danh sách gộp bản trùng khi hiển thị, các record vẫn giữ nguyên trong trình duyệt và không nằm trong serverbackup.

Các phản hồi tạo/dừng/đọc audio và mở đoạn được ràng buộc với dự án, mã nháp, thoại và giọng đang dùng. Chuyển sang nháp khác hoặc rời dự án sẽ bỏ cập nhật từ request cũ; đóng cửa sổ tạo đoạn vẫn cho công việc cùng nháp tiếp tục. Đổi tên đoạn hoặc chọn nền không làm đổi công việc audio.

Khi mở lại nháp ở bước chọn nền, nền được giữ ngay cả khi audio đang tải lại. Editor chờ xác nhận thời lượng trước khi bật “Thêm đoạn & mở editor”; phản hồi lỗi của nháp đã rời không được hiển thị lên nháp mới.

Lỗi lưu trữ khi lưu trả mã riêng `STORAGE_FULL`, `STORAGE_READONLY`, `STORAGE_IO_ERROR`. Giữ nháp, khắc phục dung lượng/quyền hoặc thiết bị rồi thử lại. Kiểm chứng SQLite thật và giới hạn: `evidence/stabilization/storage-fault-verification.json`; chưa thay thế nghiệm thu toàn production.

Audio bị gián đoạn sau khi gửi nhưng chưa lưu kết quả sẽ được đánh dấu chưa xác nhận. Kiểm tra audio trước khi bấm tiếp tục: gửi lại có thể tạo thêm audio ở dịch vụ. Editor không tự gửi lại khi đọc/phục hồi job. Chi tiết kiểm chứng và giới hạn: `evidence/stabilization/audio-uncertainty-verification.json`.

Kiểm thử editor dùng tối đa bốn file test đồng thời để giới hạn số process/PowerShell probe trên Windows. Các tình huống tranh chấp nhiều process bên trong test vẫn chạy đồng thời; kết quả không rõ danh tính tiến trình tiếp tục bị runtime từ chối an toàn.


### Một lệnh kiểm chứng vận hành

Từ `D:/Doyin/story_workflow_ui`, chạy:

```powershell
node visual-editor/test-fixtures/verify-editor.mjs
```

Lệnh chạy tuần tự toàn bộ test editor (tối đa bốn file đồng thời), TypeScript, build thật và smoke launcher trên dữ liệu tạm/cổng ngẫu nhiên. Không cần server3022; không chỉnh EP01 hoặc gọi provider. Launcher kiểm tra reuse, từ chối sai thư mục/phiên bản, restart giữ dự án và dừng IPC giải phóng khóa/cổng. Build cập nhật frontend dùng chung; không tự dừng runtime người dùng. Nếu fingerprint thay đổi, lưu công việc và mở lại editor trước khi sử dụng bản mới.

Mỗi lần chạy giữ `tests.log`, `typescript.log`, `build-launcher.log`, receipt launcher và `report.json` trong một thư mục `evidence/stabilization/operating-<thời-gian>-<id>/`. Lỗi dừng chuỗi và trả exit khác0; log cũ vẫn còn. `operating-verification.json` chỉ trỏ đến lần đạt gần nhất, phải kiểm tra thời gian và source hash trước khi dùng. Kết quả `component-verified` không chứng minh toàn bộ UX, provider, video dài hoặc QG-2. Xem `ACCEPTANCE.md` để rà soát phạm vi. Launcher chờ readiness tối đa khoảng30s; mỗi probe Windows có giới hạn10s và vẫn từ chối khi chưa xác minh được danh tính.

### Configuration & Local Extension Hooks

| Variable / Adapter | Purpose | Default / Behavior |
| --- | --- | --- |
| `EDITOR_PORT` | Loopback HTTP port for Studio | `3022` |
| `EDITOR_DATA_DIR` | SQLite database, media cache, exports & backups | `story_workflow_ui/visual-editor/data` |
| `EDITOR_IMPORTS_DIR` | Extracted PNG/manifest character & prop library | Optional; brings your own local library |
| `PSD_ARCHIVE_DIR` | Root folder scanned by the FTS5 PSD indexer | Optional; bring your own local PSD collection |
| `STUDIO_MCP_MODE` | MCP surface size (`full` or `v2`) | `full` |
| `*.local.{mjs,ts,tsx}` | Gitignored drop-in adapters for private asset discovery/TTS/legacy scenes | Automatically detected if present; omitted cleanly if absent |

<details>
<summary><b>Sample MCP Client Configuration (Working Layer v2)</b></summary>

```json
{
  "mcpServers": {
    "2om1c-studio": {
      "command": "node",
      "args": ["<REPO_ROOT>/story_workflow_ui/visual-editor/studio-mcp.mjs"],
      "env": {
        "STUDIO_URL": "http://127.0.0.1:3022",
        "STUDIO_PROJECT_ID": "<PROJECT_ID_FROM_API>",
        "STUDIO_MCP_MODE": "v2"
      }
    }
  }
}
```

</details>

---

<a id="studio-providers"></a>
## Dịch vụ độc lập của Studio

Các module [providers](../../story_workflow_ui/visual-editor/providers/) nằm trong mã nguồn Studio. Từ `story_workflow_ui`, chạy `npm.cmd run check:services`. Test dùng âm thanh mẫu, yêu cầu Gemini giả lập và PSD giả trong thư mục tạm. Máy cần Node.js 22.19 và `ffprobe`. Không cần khóa hoặc dịch vụ mạng để kiểm tra.

- **Âm thanh** · `FFPROBE_PATH` chọn chương trình đo thời lượng. `STUDIO_PYTHON` chọn Python cho adapter giọng đọc. Cài `requests` và SDK `capcut_tts_api` cho giọng CapCut, hoặc `edge-tts` cho Edge khi sử dụng nhà cung cấp đó. Cấu hình tài khoản SDK theo môi trường máy. Tạo giọng thật có thể phát sinh chi phí. Studio giữ đường dẫn media và khóa cache cũ.
- **Gemini** · Dùng `GEMINI_API_KEY` nếu không có tệp khóa. Để tương thích với máy cũ, dòng khóa hợp lệ đầu tiên trong `KEYS_FILE_PATH` (mặc định HOME/.doyin/keys.txt) được ưu tiên. Không đưa khóa vào Git. Gemini phục vụ tìm kiếm có AI, tách biệt với gateway Anthropic của V3-C.
- **PSD** · Khi không có adapter web riêng, Studio truy vấn trực tiếp chỉ mục `PSD_ARCHIVE_DIR`. Tách PSD cần bridge trên máy, quyết định duyệt tài nguyên và đường dẫn hợp lệ trong kho đã lập chỉ mục. Cấu hình tìm kiếm ngoài và dữ liệu kho cục bộ không nằm trong Git.
- **Kiểm tra toàn bộ** · Chạy `npm.cmd run video:edit:check` cho Studio và TypeScript, `npm.cmd run video:edit:build` để build UI. Bộ Playwright cục bộ `npm.cmd run video:edit:e2e` cần Chromium và các tài nguyên mẫu trên máy sản xuất.

## Máy có hệ cũ

- Backend cũ đọc `KEYS_FILE_PATH` nếu đã đặt, mặc định là `~/.doyin/keys.txt`. Đặt file trong hồ sơ cá nhân và giới hạn quyền đọc. Khởi động lại backend cũ nếu tiến trình đang giữ đường dẫn trước khi di chuyển. V3-C vẫn dùng biến môi trường Anthropic.
- Các lệnh `npm.cmd --prefix legacy run` chạy từ `story_workflow_ui`. Các module backend riêng, server 3010, Asset Hub và thư mục `legacy-local/` chỉ có trên máy đã cài. Giữ `asset_browser/` cho PSD và thư viện, `services/` cho CapCut TTS.

- Giao diện cũ ở `legacy/frontend/`. Khi khôi phục backend riêng từ bản sao trước khi chuyển, cập nhật các import `../../frontend/js/` thành `../../legacy/frontend/js/` và lấy `assetBrowserBase` từ `backend/config.local.mjs` trong `backend/routes/assets.routes.mjs`. Với simple-scene cũ, đổi tham chiếu `../frontend/js/` sang `../legacy/frontend/js/`. Giữ nguyên dữ liệu đã duyệt.
- Bộ test của Asset Hub chỉ áp dụng cho hệ cũ. Các dịch vụ Studio không cần khôi phục mã nguồn hoặc dữ liệu của backend này.
- `npm.cmd --prefix legacy run backend:test` dành riêng cho máy có backend đầy đủ. Bộ này có test tích hợp dùng PSD, dữ liệu lịch sử, tài nguyên máy sản xuất và luồng xuất video. Xác nhận quyền và cô lập dữ liệu trước khi chạy. Không gộp vào kiểm tra Studio mặc định.
