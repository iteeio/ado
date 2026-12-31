# AudioTruyen Web (PWA)

Ứng dụng web đọc truyện chữ kết hợp nghe Audio (Text-to-Speech) chạy hoàn toàn tĩnh trên **GitHub Pages**, không cần server backend.

## Tính năng chính
- **Thư viện truyện offline:** Có sẵn truyện mẫu và hỗ trợ thêm/import file `.txt` (tự động tách chương theo tiêu đề `Chương X`), lưu trữ bằng `IndexedDB`.
- **Trình đọc tùy biến:** 3 chế độ màu (Nền sáng, Giấy vàng Sepia, Nền tối), chỉnh cỡ chữ, chọn kiểu chữ Serif/Sans-serif, tự động lưu tiến độ đọc.
- **Nghe Audio TTS (Web Speech API):** Chạm vào bất kỳ đoạn văn nào để nghe từ đoạn đó, tự động highlight đoạn đang đọc, tự động chuyển chương, chỉnh tốc độ đọc và hẹn giờ tắt.
- **Từ điển sửa phát âm TTS:** Tự động thay thế từ viết tắt, tên nhân vật hoặc từ convert trước khi đọc.
- **Nhạc nền offline:** Tích hợp âm thanh nền tạo bằng Web Audio API (tiếng mưa nhẹ, gió đêm) hoặc chọn file MP3 từ máy.
- **Hỗ trợ PWA:** Có `manifest.json` và Service Worker (`sw.js`) để cài đặt lên màn hình chính và dùng offline.

## Cách chạy trên GitHub Pages
1. Tạo một repository mới trên GitHub và đẩy toàn bộ thư mục này lên nhánh `main`.
2. Vào **Settings → Pages**.
3. Ở mục **Build and deployment**, chọn **Deploy from a branch**, chọn nhánh `main` và thư mục `/ (root)` rồi bấm **Save**.
4. Sau khoảng 1 phút, mở đường dẫn `https://<ten-github-cua-ban>.github.io/<ten-repo>/` để sử dụng.
