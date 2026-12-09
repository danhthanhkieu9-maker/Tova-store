/**
 * ==============================================================================
 * Cấu hình trung tâm TovaCore Store — Chạy 100% độc lập trên GitHub Pages
 * (Không cần Cloudflare Worker hay bất kỳ máy chủ backend ngoài nào)
 * ==============================================================================
 */
window.TOVACORE_CONFIG = {
    // --------------------------------------------------------------------------
    // 1. THÔNG TIN NGÂN HÀNG NHẬN TIỀN VIETQR & LIÊN HỆ ADMIN DUYỆT ĐƠN
    // --------------------------------------------------------------------------
    BANK_ID: "MB",                          // Mã ngân hàng VietQR (VD: MB, VCB, TCB, ACB, BIDV, TPB, VPB...)
    BANK_ACCOUNT_NO: "0123456789",          // Số tài khoản nhận tiền của bạn
    BANK_ACCOUNT_NAME: "TOVACORE ADMIN",    // Tên chủ tài khoản viết hoa không dấu

    // Link Discord / Zalo Admin để khách gửi mã đơn sau khi chuyển khoản
    ADMIN_DISCORD_URL: "https://discord.gg/tovacore",
    ADMIN_ZALO_URL: "https://zalo.me/0123456789",

    // Chế độ duyệt tự động để TEST giao diện trên trình duyệt:
    // - false (mặc định vận hành thật): Bấm xác nhận sẽ sao chép mã đơn + thông tin để gửi Admin duyệt.
    // - true  (chế độ test giao diện) : Bấm xác nhận sẽ tự cộng Coin / cấp Key / gia hạn ngay lập tức.
    DEMO_AUTO_APPROVE: false,

    // --------------------------------------------------------------------------
    // 2. TỶ LỆ COIN & MỆNH GIÁ NẠP NHANH
    // --------------------------------------------------------------------------
    COIN_RATE_VND: 1,                       // 1 VNĐ = 1 Coin
    TOPUP_PRESETS: [50000, 100000, 200000, 500000],

    // --------------------------------------------------------------------------
    // 3. THÔNG TIN TẢI PLUGIN CHO KHÁCH HÀNG ĐÃ CÓ KEY CÒN HẠN
    // --------------------------------------------------------------------------
    PLUGIN: {
        name: "TovaCore",
        version: "1.2.4",
        mc_version: "Paper / Folia 26.3",
        filename: "TovaCore-v1.2.4.jar",
        // Dán link tải tệp .jar (Google Drive / GitHub Release / MediaFire...) vào đây (để trống nếu gửi qua Discord/Zalo)
        download_url: ""
    },

    // --------------------------------------------------------------------------
    // 4. BẢNG GIÁ CÁC GÓI KEY & GIA HẠN
    // --------------------------------------------------------------------------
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
