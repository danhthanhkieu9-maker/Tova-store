/**
 * ==============================================================================
 * Cấu hình trung tâm TovaCore Store — Đồng bộ 100% với Admin Panel & Cloudflare D1
 * Chạy mượt trên https://store.tovasmp.net/ và https://danhthanhkieu9-maker.github.io/Tova-store/
 * TUYỆT ĐỐI KHÔNG đặt secret, partner_key hay mật khẩu trong tệp công khai này.
 * ==============================================================================
 */
window.TOVACORE_CONFIG = {
    // URL Store API Worker (tự động loại bỏ dấu '/' dư ở cuối trong api.js)
    API_BASE_URL: "https://tovacore-store.lemdanh8.workers.dev",

    // Google OAuth 2.0 Web Client ID (dán Client ID vào đây hoặc cấu hình trên Worker Secrets GOOGLE_CLIENT_ID)
    GOOGLE_CLIENT_ID: "YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com",

    // Thông tin ngân hàng dự phòng hiển thị VietQR (ưu tiên cấu hình từ Worker Secrets nếu có)
    BANK_ID: "MB",
    BANK_ACCOUNT_NO: "0123456789",
    BANK_ACCOUNT_NAME: "TOVACORE ADMIN",

    // Link Discord / Zalo Admin để khách liên hệ hỗ trợ nhanh
    ADMIN_DISCORD_URL: "https://discord.gg/ngQRYNXwm2",
    ADMIN_ZALO_URL: "https://zalo.me/0123456789",

    // Tỷ lệ quy đổi Coin & chu kỳ kiểm tra trạng thái thanh toán
    COIN_RATE_VND: 1,
    QR_POLL_INTERVAL_MS: 4500,
    CARD_POLL_INTERVAL_MS: 12000,
    CARD_POLL_MAX_ATTEMPTS: 10,
    TOPUP_PRESETS: [50000, 100000, 200000, 500000],

    // Thông tin mặc định gói Plugin (tự đồng bộ bản mới nhất do Admin upload từ Tova-admin)
    PLUGIN: {
        name: "TovaCore",
        version: "1.2.4",
        mc_version: "Paper / Folia 26.3",
        filename: "TovaCore-v1.2.4.jar"
    },

    PLANS: [
        {
            id: "trial7d",
            name: "Gói Dùng Thử 7 Ngày",
            days: 7,
            price_vnd: 0,
            price_coin: 0,
            badge: "Miễn phí 0đ",
            featured: false,
            is_trial: true,
            desc: "Trải nghiệm trọn bộ TovaCore 1 tuần miễn phí (1 lần duy nhất mỗi tài khoản & IP)."
        },
        {
            id: "30d",
            name: "Gói 30 ngày",
            days: 30,
            price_vnd: 99000,
            badge: "Khởi đầu",
            featured: false,
            desc: "Phù hợp mở server thử nghiệm hoặc vận hành theo tháng."
        },
        {
            id: "90d",
            name: "Gói 90 ngày",
            days: 90,
            price_vnd: 249000,
            badge: "Tiết kiệm 16%",
            featured: false,
            desc: "Lựa chọn tối ưu cho mùa SMP dài hạn 3 tháng."
        },
        {
            id: "180d",
            name: "Gói 180 ngày",
            days: 180,
            price_vnd: 449000,
            badge: "Phổ biến",
            featured: true,
            desc: "Ổn định 6 tháng liên tục, miễn phí mọi bản vá lỗi."
        },
        {
            id: "lifetime",
            name: "Gói Vĩnh Viễn",
            days: null,
            price_vnd: 799000,
            badge: "Tốt nhất",
            featured: true,
            desc: "Thanh toán 1 lần duy nhất, sử dụng trọn đời không cần gia hạn."
        }
    ],

    RENEW_PLANS: [
        { id: "30d",      name: "+30 ngày",           days: 30,   price_vnd: 99000 },
        { id: "90d",      name: "+90 ngày",           days: 90,   price_vnd: 249000 },
        { id: "180d",     name: "+180 ngày",          days: 180,  price_vnd: 449000 },
        { id: "lifetime", name: "Nâng cấp Vĩnh Viễn", days: null, price_vnd: 699000 }
    ]
};
