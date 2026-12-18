# Studio 3022 · Thao tác và lưu trữ

Đường dẫn và lệnh bên dưới tính từ `story_workflow_ui`.

## Cách làm việc

**Storyboard** mở bảng lời kể–task–tài nguyên của toàn dự án, preview cùng renderer, lưu đề xuất từng việc và quay lại đúng frame/layer trong editor. Lời đọc đề xuất vẫn là dự thảo đến khi có audio mới.

1. Bấm tên dự án ở góc trái để mở hoặc tạo dự án độc lập.
2. **Thêm đoạn**: nhập các dòng sub, tạo giọng đọc, chọn nền rồi mở editor. Số frame lấy từ audio đã đo; thoại, audio và phụ đề đi cùng scene.
3. Bên trái chuyển giữa **Scene**, **Đối tượng**, **Kho**, **Lịch sử**. Kho nằm cùng workspace; thêm nhanh hoặc kéo tài nguyên vào preview.
4. Giữa là preview; bên phải chỉnh X/Y, scale, Z, xoay, lật và thời gian xuất hiện. Click hình hoặc chọn trong danh sách khi đối tượng bị che.
5. Timeline dưới cùng có hai chế độ: **Toàn phim** để xem liên tục và kéo sắp xếp scene; **Scene đang sửa** để trim tài nguyên và đặt keyframe. Nhấp đúp clip toàn phim để sửa scene đó.
6. Bấm ◇ vị trí để đặt một mốc X/Y, sang frame khác rồi kéo hình hoặc nhập tọa độ. Hai tọa độ dùng chung một hàng keyframe. Có easing đều, mềm đầu/cuối, tăng tốc (ease-in), chậm dần (ease-out) và giữ. Easing của mỗi mốc điều khiển đoạn đi từ mốc đó đến mốc kế tiếp. Phím K thêm/xóa mốc vị trí tại con trỏ hiện tại; không kích hoạt khi nhập liệu hoặc giữ Ctrl/Alt/Meta.
7. Chỉnh sửa tự lưu sau khi ngừng thao tác; Ctrl+S lưu ngay. Ctrl+Z / Ctrl+Shift+Z hoàn tác/làm lại trong phiên. **Lịch sử** khôi phục thành phiên bản mới, giữ bản cũ để quay lại.
8. **Xuất video** tạo MP4 xem thử 1080p hoặc 540p từ bản lưu hiện tại. Có tiến độ, hủy, xem lại và tải file. Đóng hộp thoại không hủy tiến trình. Nếu mất phản hồi, **Kiểm tra yêu cầu trước** dùng lại mã đã giữ để nhận đúng phiên xuất, thay vì tạo bản trùng. Độ phân giải giữ theo yêu cầu đó; nhận được trạng thái rồi mới xuất bản mới.

Nếu lưu mất kết nối, chỉnh sửa trong phiên được giữ và cảnh báo có **Thử lưu lại**. Khi cửa sổ khác đã lưu cùng scene, bấm **Xem bản mới trên máy chủ**, xem revision rồi chọn **Giữ chỉnh sửa của tôi** hoặc **Dùng bản trên máy chủ**. Giữ bản của bạn thay toàn bộ chỉnh sửa hình ảnh tại revision đã xem; server thay đổi thêm sẽ bị chặn bằng kiểm tra revision. Dùng bản server đọc lại trước khi áp dụng và yêu cầu chọn lại nếu revision vừa thay đổi. Nháp cục bộ được lưu dự phòng trước khi thay thế; bộ nhớ trình duyệt không ghi được thì giữ nguyên phiên hiện tại. Undo có thể lấy lại chỉnh sửa trước lựa chọn trong phiên. Bấm **Nháp đã giữ** để mở lại bản dự phòng, xem revision/thời gian/X-Y rồi chọn bản cần dùng. Nháp hợp lệ được kiểm tra theo scene; mở nháp chưa ghi vào dự án.

## Dữ liệu và khả năng khôi phục

Trên Windows, worker xuất video tạo Job Object trước khi nạp renderer. Guardian giữ handle của đúng generation worker; worker hoặc guardian bị dừng thì hệ điều hành kết thúc cây tiến trình render. Nếu không tạo được vùng bảo vệ, bản xuất báo lỗi trước khi render. Cơ chế này cần Windows PowerShell và quyền chạy Add-Type; không cần cửa sổ PowerShell hiện trên màn hình. Các nền tảng khác chưa có cùng bảo vệ này. Thay đổi mới cần đóng/mở lại backend sau khi lưu và chờ công việc đang chạy kết thúc.

- `data/projects.sqlite`: nguồn dữ liệu chính của editor, gồm dự án, thứ tự scene, nguồn thoại/audio, chỉnh sửa và lịch sử phiên bản. Ghi trong transaction; revision ngăn cửa sổ khác ghi đè âm thầm.
- `data/media/`: media dùng chung, không còn ghi tài nguyên mới vào public của S01. Ảnh được sao chép theo SHA-256. Phân nhóm nhân vật/pose/face, đạo cụ và nền vẫn lấy từ manifest của kho extract.
- `data/jobs/`: công việc tạo audio. Phiên bị gián đoạn hiển thị lỗi và cho thử lại.
- `data/exports/<id>/`: snapshot bất biến, hash, tiến độ, MP4, log và kết quả kiểm tra số frame/kích thước/audio. Preview toàn phim và export dùng chung `ProjectComposition.tsx`.
- `data/backups/legacy-v1/`: bản sao dữ liệu cũ và `migration-evidence.json` chứa SHA-256 từng file. Migration chạy một lần, giữ nguyên nguồn cũ.
- Local storage giữ nháp chưa đồng bộ và scene/frame đang mở. Nháp cùng revision được phục hồi; nháp cũ xung đột phải được người dùng chọn, không tự ghi đè bản trên máy chủ.
- Sao lưu đầy đủ thư mục `data/` khi server đã dừng (SQLite có WAL khi đang chạy); kho PSD/extract nguồn vẫn nằm ngoài thư mục này và cần sao lưu riêng.

Trong menu dự án, **Sao lưu dữ liệu** tạo bản sao online của SQLite, lịch sử, media và job; có nút kiểm tra lại database, hash và các media tham chiếu. Bản sao lưu trên cùng máy không bảo vệ khỏi hỏng ổ đĩa. Video đã xuất và thư viện PSD/extract bên ngoài không thuộc bản sao này. Phục hồi toàn bộ dùng công cụ riêng sau khi dừng editor. Không thay database thủ công khi server đang chạy.

### Phục hồi bằng giao diện

1. Lưu chỉnh sửa và dừng server editor; chỉ đóng tab không dừng server. Nếu chạy từ cửa sổ lệnh, nhấn Ctrl+C và chờ server dừng.
2. Mở `story_workflow_ui/Mo-phuc-hoi-video.cmd`, rồi truy cập `http://127.0.0.1:3024`.
3. Chọn **Kiểm tra để phục hồi**. Công cụ kiểm tra database, hash và media trước khi cho xác nhận.
4. Xem số dự án/scene, đánh dấu xác nhận rồi bấm **Phục hồi bản đã chọn**. Runtime còn giữ khóa sẽ khiến phục hồi bị từ chối; dữ liệu hiện tại được giữ nguyên.
5. Chờ kết quả, giữ thư mục rollback được hiển thị. Dữ liệu mới hơn và các bản sao cũ nằm trong đó. Đóng công cụ, mở editor và kiểm tra dự án trước khi dọn rollback.

Kết quả được lưu trên đĩa nên tải lại trang vẫn xem được. Gửi lại cùng yêu cầu không phục hồi hai lần. Sau phiên bị gián đoạn, công cụ báo cần kiểm tra và không tự chạy lại phục hồi. Với dữ liệu riêng, đặt `EDITOR_DATA_DIR` trước khi chạy `node visual-editor/recovery-server.mjs`; đổi cổng qua `EDITOR_RECOVERY_PORT`. Công cụ chỉ nghe trên máy cục bộ.

Nếu còn phiên xuất chưa kết thúc, mở editor để kiểm tra/hủy và chờ kết quả trước khi phục hồi. Phục hồi cũng từ chối worker còn sống hoặc chưa xác minh được danh tính, kể cả editor đã đóng. Việc đọc bản sao đang diễn ra phải kết thúc trước khi đổi thư mục; giao diện chỉ báo kết quả cuối sau khi đã ghi kết quả xuống đĩa. Lỗi khóa file tạm thời được thử lại có giới hạn, không xóa dữ liệu hiện tại để ép đổi tên.

Các lệnh CLI chạy từ `D:/Doyin/story_workflow_ui`:

```powershell
node visual-editor/backup-cli.mjs list
node visual-editor/backup-cli.mjs verify --id=<ma-ban-sao>
node visual-editor/backup-cli.mjs restore --id=<ma-ban-sao>
```

`restore` kiểm tra bản sao trước khi thay dữ liệu, từ chối khi runtime còn giữ khóa, và giữ dữ liệu trước phục hồi trong thư mục `data.rollback-<id>`. Đọc kết quả trả về để biết vị trí rollback. Với dữ liệu riêng, thêm `--data-root=<duong-dan-tuyet-doi>` vào từng lệnh. Không xóa rollback cho đến khi đã mở và kiểm tra bản phục hồi.

`visual-editor/saved-edits.json` và workflow episode gốc được giữ làm dữ liệu legacy. Luồng native Studio/QG-2 cũ không tự chuyển sang SQLite; nút xuất của editor dùng pipeline riêng chia sẻ composition với preview. Không coi bản xuất xem thử là phê duyệt hoặc master của episode.

## Giới hạn hiện tại

Đây là editor cục bộ cho video theo thoại, chưa phải bộ dựng đa track tổng quát như Premiere: chưa có ripple trim thoại, mixer audio, transition giữa scene hoặc cộng tác nhiều người. Z sắp lớp trong nhóm CSS, không phải trục sâu 3D. Background mặc định Z=0, phụ đề Z=10000; có thể mở khóa Z khi cần. Chọn hình dựa trên khung chữ nhật gồm cả vùng alpha.

Kho hỗ trợ các tài nguyên đã extract và PSD đã ánh xạ trên máy. Face ghép theo tọa độ PSD, cần kiểm tra tương thích với pose. Chưa hỗ trợ upload PSD tùy ý hoặc tải nguồn yêu cầu đăng nhập. Gemini gợi ý tìm kiếm/đánh giá hình; người dùng chọn tài nguyên cuối cùng.
