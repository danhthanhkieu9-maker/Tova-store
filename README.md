# TovaCore Store

Website cửa hàng chính thức cho plugin Minecraft **TovaCore** (Paper & Folia 26.3 — 15 Module All-in-One).

## Trang Web Trực Tuyến (GitHub Pages)
- **Cửa hàng:** https://danhthanhkieu9-maker.github.io/Tova-store/
- **Đăng nhập / Đăng ký:** https://danhthanhkieu9-maker.github.io/Tova-store/auth.html
- **Panel Khách hàng:** https://danhthanhkieu9-maker.github.io/Tova-store/panel.html

## Tính Năng Chính
- Giao diện Đen Hắc Diện Thạch • Vàng Kim • Cam Lửa đồng bộ logo TovaCore.
- Đăng nhập / Đăng ký (PBKDF2-SHA256) & Google OAuth 2.0.
- Thanh toán bằng **Ví Coin** hoặc **Mua nhanh / Gia hạn nhanh qua Bank VietQR** (tự động đối soát Webhook SePay / Casso).
- **Panel Khách hàng riêng biệt**: quản lý Key (ẩn/hiện, copy, theo dõi ngày hết hạn, gia hạn) và tải trực tiếp tệp Plugin `.jar`.
- Backend chạy trên **Cloudflare Workers + D1** (`store-worker/`).

Xem chi tiết cấu hình tại [HUONG_DAN_CAI_DAT_WEB.md](./HUONG_DAN_CAI_DAT_WEB.md).
