# Agent D — Giả thuyết (viết trước khi viết code)

## Nguyên nhân nghi ngờ

Hệ thống V3 quyết định vị trí/hướng/nguồn phát của FX chỉ từ **trạng thái khai báo** (tuple layer: tâm, chiều cao,
góc xoay, flip, z) cộng hình học suy ra từ alpha mask của cả asset. Nó không nhìn **cái thực sự hiện ra trên khung**:

- phần FX nhìn thấy khác phần khai báo (bị khung cắt, bị thân người vẽ phía trước che, bị FX Studio phủ, hình asset
  có vùng trong suốt lớn, kết cấu vệt nước chạy theo hướng khác trục chính của mask);
- "đầu sáng" của cầu lửa và "đầu phát" của luồng là thuộc tính của điểm ảnh (độ sáng, độ dày phần nhìn thấy), không
  phải của tâm layer;
- FX có thể phủ mặt nhân vật khác mà không ai đo;
- danh tính người đứng ở vị trí bị nhắm (asset nào) không được đối chiếu với lời dẫn.

## Cơ chế can thiệp

Vòng **quan sát → quyết định → kiểm lại** trên ảnh thật của Studio (đường Remotion có sẵn), chỉ trên **bản đo** của take:

1. Yêu cầu chỉ lấy từ lời dẫn (ai phát, nguyên tố, số miệng, hướng tới ai, mốc va chạm) + bảng asset (danh tính, tư thế).
2. Với mỗi cut có FX hành động: chụp ảnh đầy đủ và ảnh đối chứng ẩn từng layer FX/nhân vật (bản đo, không bao giờ vào
   output). Hiệu ảnh → mặt nạ phần **thực sự nhìn thấy** của từng layer.
3. Từ mặt nạ đo: hướng kết cấu (structure tensor) và trục PCA của phần nhìn thấy, điểm phát nhìn thấy (đầu xa mục tiêu),
   đầu sáng của cầu lửa (trọng tâm độ sáng so với trọng tâm hình), tỷ lệ FX phủ lên ô mặt của mỗi nhân vật.
4. Quyết định bằng một **tập phép sửa cố định**: đổi asset nhân vật theo danh tính lời dẫn (giữ tư thế gần nhất), tịnh
   tiến FX để điểm phát nhìn thấy trùng miệng người phát (riêng điểm đầu và điểm cuối của keyframe), xoay FX để đầu sáng
   chỉ về mục tiêu, thêm chuyển động về mục tiêu cho FX đứng yên, xoay quanh điểm phát để tránh phủ mặt người khác, dời
   FX va chạm (khói/sóng xung kích) ra khỏi các cut trước mốc va chạm sang cut va chạm.
5. Kiểm lại bằng chụp lại: chấp nhận phép sửa chỉ khi số đo trên ảnh mới tốt hơn; không thì hoàn tác.

**Thành phần cốt lõi (tắt khi `ablate`)**: phản hồi ảnh. Khi ablate, cùng tập phép sửa, cùng thứ tự, nhưng tham số và
quyết định chấp nhận lấy từ hình học khai báo (`geometry.frameElements`: trục alpha mask, điểm `tail`, miệng từ ô mặt)
thay cho số đo trên ảnh; không chụp ảnh nào.

## Dự đoán nhìn thấy được

- E2: người đứng chỗ bị nhắm / phun nước là Kisame (không còn Naruto thứ ba); nước bắt đầu ở miệng Kisame; cầu lửa ở
  b26.x/b27.x đầu sáng chỉ về phía Kisame và có chuyển động.
- C3: cầu lửa b26.2/b27.1 chỉ và đi về phía Kisame; khói/sóng xung kích không còn trước mốc va chạm.
- Không FX nào bị xóa, làm mờ, thu nhỏ hoặc đẩy ra khỏi khung; không mặt nào bị phủ kín ngoài ý muốn.
- Với dải nước có kết cấu ngang (asset nước xoay 90°), quyết định theo ảnh đặt mép kết cấu ở miệng, còn quyết định theo
  khai báo đặt đầu trục PCA (đỉnh/đáy khối) ở miệng: hai nhánh phải khác nhau ở đúng chỗ này.

## Bằng chứng bác bỏ

- Bản ablate (chỉ khai báo, cùng phép sửa) cho kết quả trên bộ chấm và trên ảnh **bằng hoặc tốt hơn** bản có phản hồi
  ảnh ở mọi cut → phản hồi ảnh không thêm giá trị (nguyên nhân không phải "chỉ thấy trạng thái khai báo").
- Số đo trên ảnh không ổn định (nhiễu JPEG, FX Studio phủ) đến mức quyết định đổi khi chụp lại cùng nội dung.
- Sửa theo ảnh tạo lỗi mới trên ảnh (phủ mặt, FX ra ngoài khung) nhiều hơn số lỗi sửa được.

## Chi phí dự kiến

~60–150 ảnh mới cho cả hai nguồn (ảnh đầy đủ + ảnh đối chứng cho các cut có FX + ảnh kiểm lại), vài phút wall,
dưới 400 ảnh ngân sách. Ablate: 0 ảnh.

## Điều kiện dừng

Dừng khi cả hai nguồn chạy hết 14 cut, mỗi phép sửa đã được kiểm lại hoặc hoàn tác, hoặc khi dùng hết 2 vòng cải tiến.
Nếu hướng thất bại: giao bằng chứng (số đo ảnh vs khai báo) và bản dự phòng (bản ablate) thay vì chỉ báo cáo.

---

## Kết quả (bổ sung sau)

- Số (bộ chấm cc10aaf): C3 V3 3F/4U → D 0F/3U, ablate 0F/3U; E2 V3 12F/0U → D 4F/1U, ablate 3F/1U.
- Phần lớn lợi ích E2 (A1 ×3, C1, C2, D1 ×2) đến từ đổi danh tính theo lời dẫn và xoay/thêm chuyển động cho cầu lửa — có ở
  CẢ HAI nhánh. Ở các cut này số đo ảnh và khai báo cho cùng quyết định (hướng cầu lệch ~5°, chuyển động như nhau).
- Khác biệt thật nằm đúng chỗ đã dự đoán: dải nước 102 xoay 90° (E2 b27.1). Ảnh đo kết cấu ngang → đặt mép phát ở miệng,
  rồi trượt dọc mép để không phủ mặt Kisame: trên ảnh nước ra từ miệng, mặt lộ. Khai báo đặt đầu trục PCA ở miệng → nước
  chui sau người rồi trôi lên trên đầu ở cuối cut. Bộ chấm (cũng dùng trục khai báo) chấm ngược: ablate đỡ hơn 1 FAIL.
- Đánh giá giả thuyết: **chưa bác bỏ, cũng chưa được chứng minh bằng bộ chấm**. Tiêu chí bác bỏ thứ nhất (ablate bằng hoặc tốt
  hơn trên bộ chấm VÀ trên ảnh ở mọi cut) không thỏa vì trên ảnh b27.1 nhánh ảnh tốt hơn; nhưng trên bộ chấm ablate tốt hơn.
  Nguyên nhân chính của lỗi V3 E2 là danh tính (không cần ảnh), không phải "chỉ thấy khai báo". Phản hồi ảnh có giá trị ở
  FX có kết cấu/che khuất (nước, hơi nước), và làm nhiệm vụ kiểm lại (hoàn tác 4 phép làm phủ mặt hoặc làm FX khuất).
- Số đo ảnh ổn định: chạy lại C3 với cache mới hoàn toàn (owner `d-det`, 37 ảnh render lại) cho timeline giống hệt từng byte bản chính thức.
- Chi phí: 125 ảnh mới, ~76 s wall cho hai nguồn; ablate 0 ảnh, ~4 s.
