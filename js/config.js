/**
 * Cấu hình trung tâm Frontend TovaCore Store
 * Chỉ cần đổi API_BASE_URL sau khi deploy `store-worker/` lên Cloudflare Workers.
 */
window.TOVACORE_CONFIG = {
    // URL của Store Worker (KHÔNG có dấu '/' ở cuối)
    API_BASE_URL: "https://tovacore-store.lemdanh8.workers.dev",

    // Google OAuth 2.0 Web Client ID (có thể để trống để tự đồng bộ từ GET /api/config của Worker)
    GOOGLE_CLIENT_ID: "",

    // Tỷ lệ quy đổi mặc định: 1 VNĐ = 1 Coin (đồng bộ với COIN_RATE_VND trên Worker)
    COIN_RATE_VND: 1,

    // Chu kỳ tự động kiểm tra đơn thanh toán ngân hàng (4.5 giây)
    QR_POLL_INTERVAL_MS: 4500,

    // Các mệnh giá nạp Coin nhanh (VNĐ)
    TOPUP_PRESETS: [50000, 100000, 200000, 500000],

    // Thông tin gói tải Plugin (tự đồng bộ từ /api/config của Worker)
    PLUGIN: {
        name: "TovaCore",
        version: "1.2.4",
        mc_version: "Paper / Folia 26.3",
        filename: "TovaCore-v1.2.4.jar"
    },

    // Bảng giá mặc định (tự đồng bộ lại từ /api/config nếu Worker đang hoạt động)
    PLANS: [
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
