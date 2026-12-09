# HƯỚNG DẪN CÀI ĐẶT & TRIỂN KHAI WEBSITE BÁN PLUGIN TOVACORE STORE

Tài liệu này hướng dẫn từng bước triển khai trọn bộ hệ thống **TovaCore Store** gồm:
- **`frontend/`**: Giao diện tĩnh HTML5 / CSS3 / Vanilla JS triển khai lên **Cloudflare Pages** (miễn phí).
- **`store-worker/`**: Máy chủ API triển khai lên **Cloudflare Workers**, dùng **chung cơ sở dữ liệu Cloudflare D1 (`tovacore_license_db`)** với TovaCore License Server hiện có (không làm thay đổi bảng `keys`).

---

## Cấu Trúc Thư Mục

```text
TovaCore-Store/
├── frontend/
│   ├── index.html               # Trang cửa hàng (Hero, 15 module, bảng giá, mua Coin/Bank)
│   ├── auth.html                # Trang Đăng nhập / Đăng ký / Google OAuth 2.0
│   ├── panel.html               # Panel Khách hàng riêng biệt (Key, Gia hạn, Nạp Coin, Lịch sử)
│   ├── assets/
│   │   ├── tovacore-logo.png    # Logo TovaCore đã xóa sạch dấu sao góc dưới phải
│   │   └── favicon.png          # Biểu tượng tab 64x64
│   ├── css/style.css            # Hệ màu Đen Hắc Diện Thạch • Vàng Kim • Cam Lửa • Đỏ Ngọc
│   └── js/
│       ├── config.js            # Cấu hình URL API & bảng giá gói Key
│       ├── api.js               # Giao tiếp API, Google GIS, Modal VietQR auto-polling
│       ├── store.js             # Logic trang Cửa hàng
│       ├── auth.js              # Logic trang Đăng nhập / Đăng ký
│       └── panel.js             # Logic Panel Khách hàng
├── store-worker/
│   ├── worker.js                # API Backend Cloudflare Worker + Cron Trigger
│   ├── store_schema.sql         # Schema bảng mở rộng cho D1 (users, user_keys, payment_orders, coin_logs)
│   ├── wrangler.toml            # Cấu hình triển khai Worker + bind D1 tovacore_license_db
│   └── test_store.mjs           # Bộ kiểm thử tự động 9 kịch bản (Node + SQLite)
└── HUONG_DAN_CAI_DAT_WEB.md
```

---

## Bước 1: Tạo Bảng Mở Rộng Trên Cloudflare D1 (`tovacore_license_db`)

Tệp `store-worker/wrangler.toml` đã khai báo sẵn `database_name = "tovacore_license_db"` và `database_id = "YOUR_D1_DATABASE_ID"`.

Mở terminal trong thư mục `store-worker/` và chạy lệnh sau để thêm các bảng mới (`users`, `user_keys`, `payment_orders`, `coin_logs`, `store_rate_limits`) — **an toàn tuyệt đối, không ảnh hưởng dữ liệu bảng `keys` hiện có**:

```bash
cd store-worker
npx wrangler d1 execute tovacore_license_db --remote --file=./store_schema.sql
```

Kiểm tra nhanh danh sách bảng trên D1:

```bash
npx wrangler d1 execute tovacore_license_db --remote --command="SELECT name FROM sqlite_master WHERE type='table';"
```

---

## Bước 2: Tạo Google OAuth 2.0 Client ID (Đăng nhập bằng Google)

1. Truy cập [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials).
2. Chọn Project (hoặc tạo Project mới tên `TovaCore Store`).
3. Vào mục **OAuth consent screen** (hoặc **Google Auth Platform → Branding / Audience**):
   - Chọn **External**, điền tên ứng dụng `TovaCore Store`, email hỗ trợ, lưu lại.
4. Quay lại **Credentials → + Create Credentials → OAuth client ID**:
   - **Application type**: chọn **Web application**.
   - **Name**: `TovaCore Store Frontend`.
   - **Authorized JavaScript origins**: thêm **đúng tên miền frontend** của bạn (KHÔNG có dấu `/` cuối), ví dụ:
     - `https://tovacore-store.pages.dev`
     - `https://shop.tenmien.com` (nếu gắn tên miền riêng)
5. Nhấn **Create** và sao chép **Client ID** (dạng `1234567890-abcdefg.apps.googleusercontent.com`).

> [!IMPORTANT]
> Bạn **không cần** `Client Secret` vì Worker xác minh trực tiếp chữ ký RSA RS256 của Google ID Token thông qua public keys JWKS chính thức (`https://www.googleapis.com/oauth2/v3/certs`).

---

## Bước 3: Cấu Hình VietQR & Webhook Ngân Hàng Tự Động (SePay / Casso)

Hệ thống tự động sinh ảnh mã **VietQR** qua `img.vietqr.io` và nhận thông báo tiền về tự động tại endpoint:

```text
POST https://<URL-STORE-WORKER-CUA-BAN>/api/webhook/bank
```

### Chọn 1 trong 2 dịch vụ đối soát ngân hàng:

#### Cách A: Dùng **SePay** (Khuyên dùng)
1. Đăng nhập [my.sepay.vn](https://my.sepay.vn) và liên kết tài khoản ngân hàng (MB Bank, Vietcombank, ACB, TPBank, Techcombank, BIDV...).
2. Vào **Tích hợp WebHooks → Thêm WebHook mới**:
   - **Tên gợi nhớ**: `TovaCore Store`
   - **Sự kiện**: `Có tiền vào`
   - **URL nhận Webhook**: `https://<URL-STORE-WORKER-CUA-BAN>/api/webhook/bank`
   - **Kiểu chứng thực**: Chọn **API Key** và đặt chuỗi mật khẩu ngẫu nhiên mạnh (ví dụ 32 ký tự) — SePay sẽ gửi header `Authorization: Apikey <SECRET>`.
   - Lưu lại chuỗi API Key này để nạp vào biến `BANK_WEBHOOK_SECRET` ở Bước 4.

#### Cách B: Dùng **Casso**
1. Đăng nhập [my.casso.vn](https://my.casso.vn) và liên kết tài khoản ngân hàng.
2. Vào **Thiết lập → Webhook → Tạo Webhook**:
   - **Webhook URL**: `https://<URL-STORE-WORKER-CUA-BAN>/api/webhook/bank`
   - **Secure Token**: Đặt chuỗi ngẫu nhiên mạnh (Casso sẽ gửi trong header `secure-token`).
   - Lưu lại chuỗi này để nạp vào biến `BANK_WEBHOOK_SECRET` ở Bước 4.

### Mã Ngân Hàng VietQR (`BANK_ID`) Phổ Biến
- `MB` (MB Bank), `VCB` (Vietcombank), `TCB` (Techcombank), `ACB`, `BIDV`, `ICB` (VietinBank), `TPB` (TPBank), `VPB` (VPBank), `STB` (Sacombank), `OCB`, `VIB`.

---

## Bước 4: Nạp Biến Môi Trường & Secrets Cho `store-worker/`

**Không bao giờ ghi cứng mật khẩu, API key hay số tài khoản vào mã nguồn.** Hãy nạp toàn bộ bằng lệnh `wrangler secret put` trong thư mục `store-worker/`:

```bash
cd store-worker

# 1. Khóa bí mật ký Cookie phiên (tối thiểu 32 ký tự ngẫu nhiên)
npx wrangler secret put STORE_SESSION_SECRET

# 2. Mật khẩu / API Key xác thực Webhook SePay hoặc Casso
npx wrangler secret put BANK_WEBHOOK_SECRET

# 3. Google OAuth 2.0 Web Client ID (từ Bước 2)
npx wrangler secret put GOOGLE_CLIENT_ID

# 4. Mã ngân hàng VietQR (VD: MB, VCB, ACB...)
npx wrangler secret put BANK_ID

# 5. Số tài khoản ngân hàng nhận tiền
npx wrangler secret put BANK_ACCOUNT_NO

# 6. Tên chủ tài khoản viết hoa không dấu (VD: NGUYEN VAN A)
npx wrangler secret put BANK_ACCOUNT_NAME

# 7. Tên miền Frontend được phép gọi API (VD: https://tovacore-store.pages.dev)
#    Có thể nhập nhiều domain cách nhau bởi dấu phẩy
npx wrangler secret put FRONTEND_ORIGIN

# 8. Link tải tệp Plugin (.jar) nếu chưa dùng Cloudflare R2 (Google Drive / GitHub Release / MediaFire...)
npx wrangler secret put PLUGIN_DOWNLOAD_URL
```

### Cấu Hình Nguồn Tải Tệp Plugin (`.jar`) Cho Khách Đã Mua Key

Khách hàng sau khi mua Key có thể tải trực tiếp tệp `TovaCore-v1.2.4.jar` ngay trong **Panel Khách hàng** (hoặc ngay trên popup mua hàng thành công). Endpoint `GET /api/download/plugin` **chỉ mở cho tài khoản đang sở hữu ít nhất 1 Key còn hạn**. Bạn chọn 1 trong 2 cách lưu tệp `.jar`:

- **Cách 1 (Khuyên dùng — Ẩn tuyệt đối link gốc bằng Cloudflare R2, miễn phí 10 GB/tháng):**
  1. Vào **Cloudflare Dashboard → R2 Object Storage → Create bucket** tên `tovacore-plugins`.
  2. Upload tệp plugin lên bucket và đặt đúng tên `TovaCore-v1.2.4.jar` (khớp `PLUGIN_FILENAME` trong `wrangler.toml`).
  3. Bỏ dấu `#` ở khối `[[r2_buckets]]` trong `store-worker/wrangler.toml`:
     ```toml
     [[r2_buckets]]
     binding = "PLUGIN_BUCKET"
     bucket_name = "tovacore-plugins"
     ```
  4. Chạy lại `npx wrangler deploy`.

- **Cách 2 (Nhanh 10 giây — Dùng Secret `PLUGIN_DOWNLOAD_URL`):**
  - Tải tệp `.jar` lên Google Drive / GitHub Release / MediaFire rồi chạy `npx wrangler secret put PLUGIN_DOWNLOAD_URL` và dán link tải vào (khách phải đăng nhập và có Key còn hạn mới được Worker chuyển tới tải).

> [!WARNING]
> **Lưu ý cực kỳ quan trọng về Cookie đăng nhập (`COOKIE_SAMESITE`):**
> - Nếu Frontend (`https://tovacore-store.pages.dev`) và Worker (`https://tovacore-store-api.<sub-domain>.workers.dev`) chạy **KHÁC tên miền gốc** (cross-site), hãy đổi dòng `COOKIE_SAMESITE = "Lax"` trong `store-worker/wrangler.toml` thành:
>   ```toml
>   COOKIE_SAMESITE = "None"
>   ```
>   để trình duyệt gửi cookie phiên `HttpOnly; Secure; SameSite=None` qua CORS.
> - Nếu bạn gắn tên miền riêng cùng gốc (ví dụ Frontend ở `https://shop.tenmien.com` và Worker ở `https://api.tenmien.com`), giữ nguyên `COOKIE_SAMESITE = "Lax"` để đạt bảo mật CSRF cao nhất!

---

## Bước 5: Triển Khai Backend (`store-worker/`) Lên Cloudflare Workers

Trong thư mục `store-worker/`, chạy:

```bash
npx wrangler deploy
```

Sau khi deploy thành công, Cloudflare sẽ trả về URL Worker (ví dụ `https://tovacore-store-api.yourname.workers.dev`).

Kiểm tra nhanh bằng trình duyệt hoặc `curl`:

```bash
curl https://tovacore-store-api.yourname.workers.dev/api/config
```

Nếu thấy trả về JSON chứa `"success": true`, danh sách `plans`, `renew_plans`, `google_client_id`, `bank` là Backend đã sẵn sàng!

---

## Bước 6: Cập Nhật `config.js` & Triển Khai Frontend Lên Cloudflare Pages

1. Mở tệp `frontend/js/config.js` và sửa `API_BASE_URL` thành URL Worker ở Bước 5 (**không có dấu `/` ở cuối**):

```javascript
window.TOVACORE_CONFIG = {
    API_BASE_URL: "https://tovacore-store-api.yourname.workers.dev",
    GOOGLE_CLIENT_ID: "", // Tự động lấy từ /api/config của Worker
    COIN_RATE_VND: 1,     // 1 VNĐ = 1 Coin
    ...
};
```

2. Triển khai thư mục `frontend/` lên **Cloudflare Pages** (chọn 1 trong 2 cách):
   - **Cách 1 (Qua CLI Wrangler):**
     ```bash
     npx wrangler pages deploy ./frontend --project-name=tovacore-store
     ```
   - **Cách 2 (Upload trực tiếp trên Cloudflare Dashboard):**
     1. Vào **Cloudflare Dashboard → Workers & Pages → Create → Pages → Direct Upload**.
     2. Đặt tên project (VD: `tovacore-store`), kéo thả toàn bộ thư mục `frontend/` vào và bấm **Deploy site**.

3. Sau khi có URL Cloudflare Pages (VD: `https://tovacore-store.pages.dev`):
   - Đảm bảo URL này đã được thêm vào **Authorized JavaScript origins** ở Google Cloud Console (Bước 2).
   - Đảm bảo URL này đã được đặt đúng vào Secret `FRONTEND_ORIGIN` ở Bước 4.

---

## Bước 7: Điều Chỉnh Bảng Giá & Tỷ Lệ Coin (Tùy Chọn)

- Muốn đổi giá gói Key hoặc gói Gia hạn: cập nhật đồng bộ cả 2 nơi:
  1. `STORE_PLANS` và `RENEW_PLANS` trong `store-worker/worker.js` (nơi tính tiền chuẩn phía server).
  2. `PLANS` và `RENEW_PLANS` trong `frontend/js/config.js` (hiển thị dự phòng trước khi tải `/api/config`).
- Muốn đổi tỷ lệ quy đổi Coin (ví dụ `1 Coin = 1.000 VNĐ`): đổi `COIN_RATE_VND = "1000"` trong `store-worker/wrangler.toml` và `COIN_RATE_VND: 1000` trong `frontend/js/config.js`, sau đó deploy lại.

---

## Kiểm Thử Tự Động Cục Bộ

Bạn có thể tự kiểm tra toàn bộ 10 kịch bản bảo mật, thanh toán và tải Plugin ngay trên máy (không cần mạng) bằng lệnh:

```bash
node store-worker/test_store.mjs
```

Các kịch bản được kiểm tra tự động:
1. Chặn truy cập chưa đăng nhập (`401 Unauthorized`).
2. Đăng ký / Đăng nhập PBKDF2-SHA256 & cấp Cookie phiên `HttpOnly`.
3. Xác thực Google OAuth 2.0 ID Token RS256 qua JWKS.
4. Nạp Coin qua SePay Webhook + chống xử lý trùng lặp `bank_tx_id`.
5. Mua Key bằng Ví Coin nguyên tử & chặn số dư âm.
6. Gia hạn Key đang hoạt động & Key đã hết hạn bằng Coin.
7. Cách ly dữ liệu tuyệt đối giữa User A và User B + kiểm chứng API Khách hàng **không lộ bất kỳ trường nội bộ nào**.
8. Mua nhanh Key trực tiếp qua Bank VietQR (Casso Webhook) không cần nạp Coin + Polling nhận trạng thái `PAID`.
9. Gia hạn nhanh nâng cấp Vĩnh Viễn qua Bank VietQR + lịch sử giao dịch + Cron dọn đơn hết hạn.
10. Tải Plugin (`.jar`) bảo vệ theo Key còn hạn (`401` chưa login / `403` chưa mua Key / `200` R2 stream / `302` URL ngoài).
