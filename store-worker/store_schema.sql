-- ==============================================================================
-- TovaCore Store - Cloudflare D1 Extension Schema (SQLite)
-- Dùng CHUNG database `tovacore_license_db` với TovaCore License Server.
-- TUYỆT ĐỐI KHÔNG sửa đổi hay xóa bảng `keys` hiện có.
-- Triển khai: npx wrangler d1 execute tovacore_license_db --remote --file=./store_schema.sql
-- ==============================================================================

-- 1. Tài khoản khách hàng (Mật khẩu băm PBKDF2-SHA256 + salt, hỗ trợ Google OAuth 2.0)
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT DEFAULT NULL,
    google_sub TEXT UNIQUE DEFAULT NULL,
    coin_balance INTEGER NOT NULL DEFAULT 0 CHECK (coin_balance >= 0),
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub);

-- 2. Liên kết 1-1 giữa khách hàng và mã bản quyền trong bảng `keys` của TovaCore
CREATE TABLE IF NOT EXISTS user_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    license_key TEXT UNIQUE NOT NULL,
    plan_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (license_key) REFERENCES keys(license_key) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_keys_user_id ON user_keys(user_id);

-- 3. Đơn thanh toán ngân hàng VietQR (Nạp Coin / Mua nhanh Bank / Gia hạn nhanh Bank)
-- Cột bank_tx_id UNIQUE đảm bảo chống xử lý trùng lặp webhook tuyệt đối ở mức CSDL
CREATE TABLE IF NOT EXISTS payment_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_code TEXT UNIQUE NOT NULL,
    user_id INTEGER NOT NULL,
    order_type TEXT NOT NULL CHECK (order_type IN ('TOPUP_COIN', 'DIRECT_BUY', 'DIRECT_RENEW')),
    plan_id TEXT DEFAULT NULL,
    target_license_key TEXT DEFAULT NULL,
    amount_vnd INTEGER NOT NULL CHECK (amount_vnd > 0),
    coin_amount INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'EXPIRED')),
    bank_tx_id TEXT UNIQUE DEFAULT NULL,
    issued_license_key TEXT DEFAULT NULL,
    created_at TEXT NOT NULL,
    paid_at TEXT DEFAULT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_payment_orders_user_id ON payment_orders(user_id);
CREATE INDEX IF NOT EXISTS idx_payment_orders_status_exp ON payment_orders(status, expires_at);

-- 4. Lịch sử biến động Coin & Giao dịch mua/gia hạn của từng khách hàng
CREATE TABLE IF NOT EXISTS coin_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    tx_type TEXT NOT NULL CHECK (tx_type IN ('TOPUP_COIN', 'BUY_COIN', 'RENEW_COIN', 'DIRECT_BUY_BANK', 'DIRECT_RENEW_BANK')),
    delta_coin INTEGER NOT NULL DEFAULT 0,
    amount_vnd INTEGER NOT NULL DEFAULT 0,
    balance_after INTEGER NOT NULL,
    reference_code TEXT DEFAULT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_coin_logs_user_id ON coin_logs(user_id);

-- 5. Bảng giới hạn tốc độ theo IP / người dùng cho Store API
CREATE TABLE IF NOT EXISTS store_rate_limits (
    bucket_key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_store_rate_limits_window ON store_rate_limits(window_start);

-- 6. Phiên bản Plugin TovaCore do Admin tải lên từ Admin Panel (dùng chung cho Store & Admin)
CREATE TABLE IF NOT EXISTS plugin_releases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version TEXT NOT NULL,
    mc_version TEXT NOT NULL DEFAULT 'Paper / Folia 26.3',
    filename TEXT NOT NULL,
    changelog TEXT NOT NULL DEFAULT '',
    file_size INTEGER NOT NULL DEFAULT 0,
    sha256 TEXT DEFAULT NULL,
    total_chunks INTEGER NOT NULL DEFAULT 0,
    external_url TEXT DEFAULT NULL,
    is_active INTEGER NOT NULL DEFAULT 0,
    uploaded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plugin_releases_active ON plugin_releases(is_active, id DESC);

-- 7. Các mảnh dữ liệu nhị phân (.jar mã hóa Base64, 384 KB gốc / mảnh -> 512 KB text/dòng)
CREATE TABLE IF NOT EXISTS plugin_chunks (
    release_id INTEGER NOT NULL,
    chunk_index INTEGER NOT NULL,
    data_b64 TEXT NOT NULL,
    PRIMARY KEY (release_id, chunk_index),
    FOREIGN KEY (release_id) REFERENCES plugin_releases(id) ON DELETE CASCADE
);
