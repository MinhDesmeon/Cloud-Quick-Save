# Cloud Quick Save

Chrome extension (Manifest V3) giúp lưu nhanh nội dung trang web lên Google Drive.

## Tính năng
- Lưu nội dung/vùng chọn từ trang web lên Drive chỉ với một cú nhấp
- Hàng đợi lưu (queue) khi mạng chậm hoặc lỗi
- Trang tùy chọn (options) để cấu hình

## Cài đặt (chế độ Developer)
1. Mở `chrome://extensions`
2. Bật **Developer mode**
3. Bấm **Load unpacked** và chọn folder dự án này

## Thiết lập Google Drive API
1. Tạo project trên Google Cloud Console và bật **Google Drive API**
2. Tạo **OAuth client ID** cho Chrome Extension
3. Điền `client_id` vào `manifest.json` (mục `oauth2`)
4. (Ghi thêm bước dùng `setup_key.py` nếu cần)

## Cấu trúc
- `background.js`: service worker
- `drive.js`: gọi Google Drive API
- `queue.js`: hàng đợi lưu
- `popup/`, `options/`: giao diện
- `selector.js`: chọn nội dung trên trang

## Tác giả
[MinhDesmeon](https://github.com/MinhDesmeon)
