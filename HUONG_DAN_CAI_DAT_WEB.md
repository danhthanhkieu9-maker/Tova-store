# HƯỚNG DẪN CÀI ĐẶT TOVACORE STORE (100% ĐỘC LẬP TRÊN GITHUB PAGES)

Website **TovaCore Store** (`frontend/`) được thiết kế chạy **100% độc lập trên GitHub Pages** (`https://store.topmc.asia/` hoặc `https://danhthanhkieu9-maker.github.io/Tova-store/`) mà **KHÔNG cần Cloudflare Worker hay bất kỳ máy chủ backend ngoài nào**.

---

## Cấu Trúc Thư Mục `frontend/`

```text
frontend/
├── .nojekyll                   # Tắt Jekyll trên GitHub Pages
├── index.html                  # Trang cửa hàng (Hero, 15 module, bảng giá, mua Coin/Bank)
├── auth.html                   # Trang Đăng nhập / Đăng ký (băm SHA-256 trên trình duyệt)
├── panel.html                  # Panel Khách hàng riêng biệt (Key, Gia hạn, Nạp Coin, Lịch sử)
├── assets/
│   ├── tovacore-logo.png       # Logo TovaCore đã xóa sạch ngôi sao góc dưới phải
│   └── favicon.png             # Biểu tượng tab 64x64
├── css/style.css               # Hệ màu Đen Hắc Diện Thạch • Vàng Kim • Cam Lửa • Đỏ Ngọc
└── js/
    ├── config.js               # Cấu hình Ngân hàng VietQR, Discord/Zalo Admin, Bảng giá, Chế độ Demo
    ├── api.js                  # Động cơ xử lý cục bộ 100% trên localStorage + SHA-256 + Modal VietQR
    ├── store.js                # Logic trang Cửa hàng
    ├── auth.js                 # Logic trang Đăng nhập / Đăng ký
    └── panel.js                # Logic Panel Khách hàng
```

---

## Bước 1: Chỉnh Thông Tin Ngân Hàng & Liên Hệ Admin

Mở tệp `frontend/js/config.js` và sửa các dòng ngay đầu tệp:

```javascript
window.TOVACORE_CONFIG = {
    BANK_ID: "MB",                          // Mã ngân hàng (MB, VCB, TCB, ACB, BIDV, TPB, VPB...)
    BANK_ACCOUNT_NO: "0123456789",          // Số tài khoản nhận tiền thật của bạn
    BANK_ACCOUNT_NAME: "NGUYEN VAN A",      // Tên chủ tài khoản viết hoa không dấu

    ADMIN_DISCORD_URL: "https://discord.gg/your-invite",
    ADMIN_ZALO_URL: "https://zalo.me/09xxxxxxxx",

    // false = Khách bấm "Xác nhận đã chuyển khoản & Gửi mã đơn" -> tự copy thông tin đơn để gửi Admin duyệt
    // true  = Chế độ test giao diện -> tự cộng Coin / cấp Key / gia hạn ngay trên trình duyệt
    DEMO_AUTO_APPROVE: false,

    PLUGIN: {
        name: "TovaCore",
        version: "1.2.4",
        mc_version: "Paper / Folia 26.3",
        filename: "TovaCore-v1.2.4.jar",
        download_url: "" // Dán link tải tệp .jar (Google Drive / GitHub Release / MediaFire...) nếu muốn
    },
    ...
};
```

---

## Bước 2: Đẩy Lên GitHub Pages (`store.topmc.asia` / `Tova-store`)

1. Sao chép **toàn bộ các tệp bên trong thư mục `frontend/`** (bao gồm cả tệp ẩn `.nojekyll`) vào thư mục gốc repository `Tova-store` trên GitHub.
2. Push lên nhánh `main`:
   ```bash
   git add .
   git commit -m "Deploy standalone TovaCore Store for GitHub Pages"
   git push origin main
   ```
3. Trong **GitHub → Settings → Pages**:
   - **Source:** `Deploy from a branch` → Branch `main` / `/ (root)`.
   - **Custom domain:** `store.topmc.asia` (tích **Enforce HTTPS** sau khi DNS trỏ xong).
   - Mọi đường dẫn đều dùng dạng tương đối (`./index.html`, `./panel.html`, `./assets/...`) nên chạy mượt đồng thời trên cả `https://store.topmc.asia/` lẫn `https://danhthanhkieu9-maker.github.io/Tova-store/`.
