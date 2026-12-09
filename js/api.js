/**
 * ==============================================================================
 * TovaCore Store — Lớp xử lý dữ liệu cục bộ 100% trên trình duyệt (localStorage)
 * - Không gọi bất kỳ Cloudflare Worker hay máy chủ backend ngoài nào
 * - Băm mật khẩu bằng Web Crypto SHA-256 + salt (có fallback SHA-256 thuần JS)
 * - Hỗ trợ đầy đủ: Đăng ký, Đăng nhập, Ví Coin, VietQR, Mua/Gia hạn Coin & Bank
 * - Panel khách hàng cách ly dữ liệu theo tài khoản & tuyệt đối không chứa thông tin ngoài lề
 * ==============================================================================
 */
(function () {
    const CFG = window.TOVACORE_CONFIG;

    const STORAGE_KEYS = {
        USERS: "tovacore_store_users_v2",
        KEYS: "tovacore_store_keys_v2",
        ORDERS: "tovacore_store_orders_v2",
        LOGS: "tovacore_store_logs_v2",
        SESSION: "tovacore_store_session_v2"
    };

    const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ
    const ORDER_TTL_MS = 15 * 60 * 1000;        // 15 phút
    const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,24}$/;
    const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

    // ==================== TIỆN ÍCH AN TOÀN ====================

    function escapeHtml(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function readJson(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            return parsed !== null && parsed !== undefined ? parsed : fallback;
        } catch (_) {
            return fallback;
        }
    }

    function writeJson(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (_) {
            return false;
        }
    }

    function getCoinRate() {
        const rate = Number(CFG.COIN_RATE_VND || 1);
        return Number.isFinite(rate) && rate > 0 ? rate : 1;
    }

    function vndToCoin(amountVnd) {
        return Math.floor(Number(amountVnd || 0) / getCoinRate());
    }

    function formatVnd(amount) {
        return Number(amount || 0).toLocaleString("vi-VN") + "đ";
    }

    function formatCoin(amount) {
        return Number(amount || 0).toLocaleString("vi-VN") + " Coin";
    }

    function formatDateTimeVN(iso) {
        if (!iso) return "Vĩnh viễn";
        const d = new Date(iso);
        if (isNaN(d.getTime())) return "—";
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        const hh = String(d.getHours()).padStart(2, "0");
        const mi = String(d.getMinutes()).padStart(2, "0");
        return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
    }

    function formatRemainingVN(iso, isLifetime) {
        if (isLifetime || !iso) {
            return { text: "Vĩnh viễn", cls: "remaining-ok" };
        }
        const diffMs = new Date(iso).getTime() - Date.now();
        if (isNaN(diffMs) || diffMs <= 0) {
            return { text: "Đã hết hạn", cls: "remaining-expired" };
        }
        const totalMin = Math.floor(diffMs / 60000);
        const days = Math.floor(totalMin / (60 * 24));
        const hours = Math.floor((totalMin % (60 * 24)) / 60);
        const mins = totalMin % 60;
        if (days > 0) {
            return {
                text: `Còn ${days} ngày ${hours} giờ`,
                cls: days <= 5 ? "remaining-warn" : "remaining-ok"
            };
        }
        return {
            text: `Còn ${hours} giờ ${mins} phút`,
            cls: "remaining-warn"
        };
    }

    function maskLicenseKey(key) {
        const s = String(key || "");
        const parts = s.split("-");
        if (parts.length >= 4) {
            return `${parts[0]}-****-****-${parts[parts.length - 1]}`;
        }
        if (s.length <= 8) return "****" + s.slice(-4);
        return s.slice(0, 4) + "-****-****-" + s.slice(-4);
    }

    function showToast(message, type = "info") {
        try {
            let stack = document.getElementById("toastStack");
            if (!stack) {
                stack = document.createElement("div");
                stack.id = "toastStack";
                stack.className = "toast-stack";
                document.body.appendChild(stack);
            }
            const el = document.createElement("div");
            el.className = `toast toast-${type}`;
            el.textContent = message;
            stack.appendChild(el);
            setTimeout(() => {
                el.style.opacity = "0";
                el.style.transition = "opacity 0.25s";
                setTimeout(() => el.remove(), 260);
            }, 3600);
        } catch (_) {}
    }

    async function copyToClipboard(text, label = "nội dung") {
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                await navigator.clipboard.writeText(String(text));
                showToast(`Đã sao chép ${label}!`, "success");
                return true;
            }
        } catch (_) {}
        try {
            const ta = document.createElement("textarea");
            ta.value = String(text);
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            document.execCommand("copy");
            ta.remove();
            showToast(`Đã sao chép ${label}!`, "success");
            return true;
        } catch (_) {
            showToast(`Không thể tự sao chép ${label}, vui lòng chọn thủ công.`, "error");
            return false;
        }
    }

    // ==================== MẬT MÃ SHA-256 (WEB CRYPTO + FALLBACK) ====================

    function randomHex(byteLen) {
        const bytes = new Uint8Array(byteLen);
        if (window.crypto && typeof window.crypto.getRandomValues === "function") {
            window.crypto.getRandomValues(bytes);
        } else {
            for (let i = 0; i < byteLen; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    }

    // SHA-256 thuần JS dự phòng nếu mở file trực tiếp ngoài HTTPS
    function sha256FallbackHex(ascii) {
        const bytes = new TextEncoder().encode(ascii);
        const K = [
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
        ];
        const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
        const bitLen = bytes.length * 8;
        const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
        const padded = new Uint8Array(padLen);
        padded.set(bytes);
        padded[bytes.length] = 0x80;
        const view = new DataView(padded.buffer);
        view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
        view.setUint32(padLen - 4, bitLen >>> 0, false);

        const W = new Uint32Array(64);
        const rotr = (x, n) => (x >>> n) | (x << (32 - n));
        for (let off = 0; off < padLen; off += 64) {
            for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4, false);
            for (let i = 16; i < 64; i++) {
                const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
                const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
                W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
            }
            let [a, b, c, d, e, f, g, h] = H;
            for (let i = 0; i < 64; i++) {
                const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
                const ch = (e & f) ^ ((~e) & g);
                const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
                const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
                const maj = (a & b) ^ (a & c) ^ (b & c);
                const t2 = (S0 + maj) >>> 0;
                h = g; g = f; f = e; e = (d + t1) >>> 0;
                d = c; c = b; b = a; a = (t1 + t2) >>> 0;
            }
            H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
            H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
            H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
            H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
        }
        return H.map(v => v.toString(16).padStart(8, "0")).join("");
    }

    async function sha256Hex(text) {
        try {
            if (window.crypto && window.crypto.subtle && typeof window.crypto.subtle.digest === "function") {
                const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
                return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
            }
        } catch (_) {}
        return sha256FallbackHex(String(text));
    }

    async function hashPassword(password) {
        const salt = randomHex(12);
        const digest = await sha256Hex(`${salt}:${password}`);
        return `sha256$${salt}$${digest}`;
    }

    async function verifyPassword(password, stored) {
        if (typeof stored !== "string" || !stored.startsWith("sha256$")) return false;
        const parts = stored.split("$");
        if (parts.length !== 3) return false;
        const digest = await sha256Hex(`${parts[1]}:${password}`);
        return digest === parts[2];
    }

    function generateLicenseKey() {
        const hex = randomHex(8).toUpperCase();
        return `TOVA-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
    }

    function generateOrderCode(orderType) {
        const prefix = orderType === "TOPUP_COIN" ? "TVNAP" : (orderType === "DIRECT_BUY" ? "TVMUA" : "TVGH");
        const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        const rnd = new Uint8Array(8);
        if (window.crypto && window.crypto.getRandomValues) {
            window.crypto.getRandomValues(rnd);
        } else {
            for (let i = 0; i < rnd.length; i++) rnd[i] = Math.floor(Math.random() * 256);
        }
        let body = "";
        for (let i = 0; i < rnd.length; i++) body += chars[rnd[i] % chars.length];
        return prefix + body;
    }

    function getBankInfo() {
        return {
            bank_id: String(CFG.BANK_ID || "").trim(),
            account_no: String(CFG.BANK_ACCOUNT_NO || "").trim(),
            account_name: String(CFG.BANK_ACCOUNT_NAME || "").trim()
        };
    }

    function buildVietQrUrl(amountVnd, orderCode) {
        const bank = getBankInfo();
        if (!bank.bank_id || !bank.account_no) return null;
        const params = new URLSearchParams({
            amount: String(amountVnd),
            addInfo: orderCode
        });
        if (bank.account_name) params.set("accountName", bank.account_name);
        return `https://img.vietqr.io/image/${encodeURIComponent(bank.bank_id)}-${encodeURIComponent(bank.account_no)}-compact2.png?${params.toString()}`;
    }

    function computeRenewedExpiry(currentExpiresAt, addDays) {
        if (addDays === null || addDays === undefined) return null;
        const nowMs = Date.now();
        const curMs = currentExpiresAt ? Date.parse(currentExpiresAt) : 0;
        const baseMs = Number.isFinite(curMs) && curMs > nowMs ? curMs : nowMs;
        return new Date(baseMs + Number(addDays) * 86400 * 1000).toISOString();
    }

    function sanitizeUser(u) {
        if (!u) return null;
        return {
            id: Number(u.id),
            username: String(u.username),
            email: String(u.email),
            coin_balance: Number(u.coin_balance || 0),
            created_at: u.created_at
        };
    }

    // ==================== PHIÊN ĐĂNG NHẬP & KHO CỤC BỘ ====================

    function getCurrentSessionUser() {
        const sess = readJson(STORAGE_KEYS.SESSION, null);
        if (!sess || !sess.user_id || Number(sess.exp || 0) <= Date.now()) {
            try { localStorage.removeItem(STORAGE_KEYS.SESSION); } catch (_) {}
            return null;
        }
        const users = readJson(STORAGE_KEYS.USERS, []);
        return users.find(u => Number(u.id) === Number(sess.user_id)) || null;
    }

    function setSessionForUser(userId) {
        writeJson(STORAGE_KEYS.SESSION, {
            user_id: Number(userId),
            iat: Date.now(),
            exp: Date.now() + SESSION_TTL_MS
        });
    }

    function clearSession() {
        try { localStorage.removeItem(STORAGE_KEYS.SESSION); } catch (_) {}
    }

    function appendLog(userId, txType, deltaCoin, amountVnd, balanceAfter, referenceCode, description) {
        const logs = readJson(STORAGE_KEYS.LOGS, []);
        const nextId = logs.length ? Math.max(...logs.map(l => Number(l.id || 0))) + 1 : 1;
        logs.unshift({
            id: nextId,
            user_id: Number(userId),
            tx_type: txType,
            delta_coin: Number(deltaCoin || 0),
            amount_vnd: Number(amountVnd || 0),
            balance_after: Number(balanceAfter || 0),
            reference_code: referenceCode || null,
            description: String(description || ""),
            created_at: new Date().toISOString()
        });
        writeJson(STORAGE_KEYS.LOGS, logs.slice(0, 200));
    }

    function issueKeyLocally(user, plan, txMeta) {
        const keys = readJson(STORAGE_KEYS.KEYS, []);
        let licenseKey = generateLicenseKey();
        while (keys.some(k => k.license_key === licenseKey)) {
            licenseKey = generateLicenseKey();
        }
        const nowIso = new Date().toISOString();
        const expiresAt = plan.days ? new Date(Date.now() + Number(plan.days) * 86400 * 1000).toISOString() : null;
        const nextId = keys.length ? Math.max(...keys.map(k => Number(k.id || 0))) + 1 : 1;
        const rec = {
            id: nextId,
            user_id: Number(user.id),
            product: "TovaCore Plugin",
            plan_name: String(plan.name),
            license_key: licenseKey,
            created_at: nowIso,
            expires_at: expiresAt,
            is_lifetime: expiresAt === null
        };
        keys.unshift(rec);
        writeJson(STORAGE_KEYS.KEYS, keys);

        appendLog(
            user.id,
            txMeta.txType,
            txMeta.deltaCoin,
            txMeta.amountVnd,
            txMeta.balanceAfter,
            txMeta.referenceCode || licenseKey,
            `Mua ${plan.name} (${licenseKey})`
        );
        return rec;
    }

    function extendKeyLocally(user, licenseKey, renewPlan, txMeta) {
        const keys = readJson(STORAGE_KEYS.KEYS, []);
        const idx = keys.findIndex(k => Number(k.user_id) === Number(user.id) && k.license_key === licenseKey);
        if (idx === -1) return null;

        const target = keys[idx];
        const newExpiresAt = computeRenewedExpiry(target.expires_at, renewPlan.days);
        const isLifetime = newExpiresAt === null;
        target.expires_at = newExpiresAt;
        target.is_lifetime = isLifetime;
        if (isLifetime) {
            target.plan_name = "Gói Vĩnh Viễn";
        }
        keys[idx] = target;
        writeJson(STORAGE_KEYS.KEYS, keys);

        appendLog(
            user.id,
            txMeta.txType,
            txMeta.deltaCoin,
            txMeta.amountVnd,
            txMeta.balanceAfter,
            txMeta.referenceCode || licenseKey,
            `Gia hạn ${renewPlan.name} cho key ${licenseKey}`
        );
        return target;
    }

    // ==================== XỬ LÝ XÁC NHẬN CHUYỂN KHOẢN BANK ====================

    function buildOrderSummaryText(order, user) {
        const lines = [
            "=== XÁC NHẬN CHUYỂN KHOẢN TOVACORE STORE ===",
            `• Mã đơn hàng : ${order.order_code}`,
            `• Tài khoản   : ${user ? `${user.username} (${user.email})` : "—"}`,
            `• Nội dung    : ${order.title || order.order_type}`,
            `• Số tiền     : ${formatVnd(order.amount_vnd)}`
        ];
        if (order.target_license_key) {
            lines.push(`• Key gia hạn : ${order.target_license_key}`);
        }
        lines.push(`• Thời gian   : ${formatDateTimeVN(order.created_at)}`);
        return lines.join("\n");
    }

    function approveBankOrderDemo(orderCode) {
        const user = getCurrentSessionUser();
        if (!user) return { ok: false, message: "Phiên đăng nhập đã hết hạn!" };

        const orders = readJson(STORAGE_KEYS.ORDERS, []);
        const idx = orders.findIndex(o => o.order_code === orderCode && Number(o.user_id) === Number(user.id));
        if (idx === -1) return { ok: false, message: "Không tìm thấy đơn hàng!" };

        const ord = orders[idx];
        if (ord.status === "PAID") {
            return { ok: true, mode: "DEMO_PAID", order: ord, coin_balance: Number(user.coin_balance) };
        }
        if (Date.parse(ord.expires_at) <= Date.now()) {
            ord.status = "EXPIRED";
            orders[idx] = ord;
            writeJson(STORAGE_KEYS.ORDERS, orders);
            return { ok: false, message: "Đơn thanh toán đã hết hạn (15 phút). Vui lòng tạo đơn mới!" };
        }

        const nowIso = new Date().toISOString();
        ord.status = "PAID";
        ord.paid_at = nowIso;

        const users = readJson(STORAGE_KEYS.USERS, []);
        const uIdx = users.findIndex(u => Number(u.id) === Number(user.id));
        if (uIdx === -1) return { ok: false, message: "Không tìm thấy tài khoản!" };

        if (ord.order_type === "TOPUP_COIN") {
            const addCoin = Number(ord.coin_amount || vndToCoin(ord.amount_vnd));
            users[uIdx].coin_balance = Number(users[uIdx].coin_balance || 0) + addCoin;
            writeJson(STORAGE_KEYS.USERS, users);
            appendLog(
                user.id,
                "TOPUP_COIN",
                addCoin,
                ord.amount_vnd,
                users[uIdx].coin_balance,
                ord.order_code,
                `Nạp ${addCoin.toLocaleString("vi-VN")} Coin qua ngân hàng (${ord.order_code})`
            );
        } else if (ord.order_type === "DIRECT_BUY") {
            const plan = (CFG.PLANS || []).find(p => p.id === ord.plan_id);
            if (!plan) return { ok: false, message: "Gói Key không hợp lệ!" };
            const issued = issueKeyLocally(users[uIdx], plan, {
                txType: "DIRECT_BUY_BANK",
                deltaCoin: 0,
                amountVnd: ord.amount_vnd,
                balanceAfter: Number(users[uIdx].coin_balance || 0),
                referenceCode: ord.order_code
            });
            ord.issued_license_key = issued.license_key;
        } else if (ord.order_type === "DIRECT_RENEW") {
            const renewPlan = (CFG.RENEW_PLANS || []).find(p => p.id === ord.plan_id);
            if (!renewPlan || !ord.target_license_key) return { ok: false, message: "Thông tin gia hạn không hợp lệ!" };
            const updated = extendKeyLocally(users[uIdx], ord.target_license_key, renewPlan, {
                txType: "DIRECT_RENEW_BANK",
                deltaCoin: 0,
                amountVnd: ord.amount_vnd,
                balanceAfter: Number(users[uIdx].coin_balance || 0),
                referenceCode: ord.order_code
            });
            if (!updated) return { ok: false, message: "Không tìm thấy Key cần gia hạn!" };
        }

        orders[idx] = ord;
        writeJson(STORAGE_KEYS.ORDERS, orders);
        return {
            ok: true,
            mode: "DEMO_PAID",
            order: ord,
            coin_balance: Number(users[uIdx].coin_balance || 0)
        };
    }

    function markBankOrderSubmitted(orderCode) {
        const user = getCurrentSessionUser();
        if (!user) return { ok: false, message: "Phiên đăng nhập đã hết hạn!" };

        const orders = readJson(STORAGE_KEYS.ORDERS, []);
        const idx = orders.findIndex(o => o.order_code === orderCode && Number(o.user_id) === Number(user.id));
        if (idx === -1) return { ok: false, message: "Không tìm thấy đơn hàng!" };

        const ord = orders[idx];
        if (ord.status === "PENDING") {
            ord.status = "SUBMITTED";
            orders[idx] = ord;
            writeJson(STORAGE_KEYS.ORDERS, orders);
        }
        return {
            ok: true,
            mode: "MANUAL_SUBMITTED",
            order: ord,
            summaryText: buildOrderSummaryText(ord, user),
            coin_balance: Number(user.coin_balance || 0)
        };
    }

    // ==================== BỘ ĐỊNH TUYẾN API CỤC BỘ (0 FETCH) ====================

    async function request(path, options = {}) {
        try {
            const method = String(options.method || "GET").toUpperCase();
            const body = options.body || {};

            // 1. Cấu hình công khai
            if (path === "/config" && method === "GET") {
                return {
                    ok: true,
                    status: 200,
                    data: {
                        success: true,
                        coin_rate_vnd: getCoinRate(),
                        bank: getBankInfo(),
                        plugin: CFG.PLUGIN || {},
                        plans: (CFG.PLANS || []).map(p => ({ ...p, price_coin: vndToCoin(p.price_vnd) })),
                        renew_plans: (CFG.RENEW_PLANS || []).map(p => ({ ...p, price_coin: vndToCoin(p.price_vnd) }))
                    }
                };
            }

            // 2. Đăng ký tài khoản (SHA-256 + kiểm tra trùng Email / Username)
            if (path === "/auth/register" && method === "POST") {
                const username = String(body.username || "").trim();
                const email = String(body.email || "").trim().toLowerCase();
                const password = String(body.password || "");
                const confirmPassword = body.confirm_password !== undefined ? String(body.confirm_password) : password;

                if (!USERNAME_REGEX.test(username)) {
                    return { ok: false, status: 400, data: { success: false, message: "Tên người dùng chỉ gồm chữ, số, dấu gạch dưới (_) và dài 3–24 ký tự!" } };
                }
                if (!EMAIL_REGEX.test(email) || email.length > 160) {
                    return { ok: false, status: 400, data: { success: false, message: "Địa chỉ Email không hợp lệ!" } };
                }
                if (password.length < 8 || password.length > 128) {
                    return { ok: false, status: 400, data: { success: false, message: "Mật khẩu phải dài từ 8 đến 128 ký tự!" } };
                }
                if (password !== confirmPassword) {
                    return { ok: false, status: 400, data: { success: false, message: "Mật khẩu xác nhận không khớp!" } };
                }

                const users = readJson(STORAGE_KEYS.USERS, []);
                const dupEmail = users.find(u => String(u.email).toLowerCase() === email);
                if (dupEmail) {
                    return { ok: false, status: 409, data: { success: false, message: "Email này đã được đăng ký!" } };
                }
                const dupUser = users.find(u => String(u.username).toLowerCase() === username.toLowerCase());
                if (dupUser) {
                    return { ok: false, status: 409, data: { success: false, message: "Tên người dùng này đã có người sử dụng!" } };
                }

                const passwordHash = await hashPassword(password);
                const nextId = users.length ? Math.max(...users.map(u => Number(u.id || 0))) + 1 : 1;
                const newUser = {
                    id: nextId,
                    username,
                    email,
                    password_hash: passwordHash,
                    coin_balance: 0,
                    created_at: new Date().toISOString()
                };
                users.push(newUser);
                writeJson(STORAGE_KEYS.USERS, users);
                setSessionForUser(newUser.id);

                return {
                    ok: true,
                    status: 201,
                    data: { success: true, message: "Đăng ký tài khoản thành công!", user: sanitizeUser(newUser) }
                };
            }

            // 3. Đăng nhập thường (Email hoặc Username + Mật khẩu SHA-256)
            if (path === "/auth/login" && method === "POST") {
                const identifier = String(body.identifier || body.email || body.username || "").trim();
                const password = String(body.password || "");
                if (!identifier || !password) {
                    return { ok: false, status: 400, data: { success: false, message: "Vui lòng nhập đầy đủ tài khoản và mật khẩu!" } };
                }

                const users = readJson(STORAGE_KEYS.USERS, []);
                const low = identifier.toLowerCase();
                const found = users.find(u => String(u.email).toLowerCase() === low || String(u.username).toLowerCase() === low);
                if (!found) {
                    return { ok: false, status: 401, data: { success: false, message: "Sai tài khoản hoặc mật khẩu!" } };
                }

                const valid = await verifyPassword(password, found.password_hash);
                if (!valid) {
                    return { ok: false, status: 401, data: { success: false, message: "Sai tài khoản hoặc mật khẩu!" } };
                }

                setSessionForUser(found.id);
                return {
                    ok: true,
                    status: 200,
                    data: { success: true, message: "Đăng nhập thành công!", user: sanitizeUser(found) }
                };
            }

            // 4. Đăng xuất
            if (path === "/auth/logout" && method === "POST") {
                clearSession();
                return { ok: true, status: 200, data: { success: true } };
            }

            // ===== CÁC ROUTE BẮT BUỘC ĐĂNG NHẬP =====
            const currentUser = getCurrentSessionUser();
            if (!currentUser) {
                clearSession();
                if (!options.silentAuthCheck && /panel\.html$/i.test(window.location.pathname)) {
                    window.location.href = "./index.html";
                }
                return {
                    ok: false,
                    status: 401,
                    data: { success: false, code: "UNAUTHORIZED", message: "Vui lòng đăng nhập để tiếp tục!" }
                };
            }

            // 5. Thông tin tài khoản hiện tại
            if (path === "/me" && method === "GET") {
                return { ok: true, status: 200, data: { success: true, user: sanitizeUser(currentUser) } };
            }

            // 6. Danh sách Key của khách hàng (chỉ trả đúng key của user_id, tuyệt đối không trả trường nội bộ)
            if (path === "/me/keys" && method === "GET") {
                const allKeys = readJson(STORAGE_KEYS.KEYS, []);
                const myKeys = allKeys
                    .filter(k => Number(k.user_id) === Number(currentUser.id))
                    .map(k => ({
                        id: Number(k.id),
                        product: String(k.product || "TovaCore Plugin"),
                        plan_name: String(k.plan_name || "TovaCore"),
                        license_key: String(k.license_key),
                        created_at: k.created_at,
                        expires_at: k.expires_at || null,
                        is_lifetime: Boolean(k.is_lifetime || !k.expires_at)
                    }));
                return { ok: true, status: 200, data: { success: true, keys: myKeys } };
            }

            // 7. Lịch sử giao dịch cá nhân
            if (path === "/me/history" && method === "GET") {
                const nowMs = Date.now();
                const allOrders = readJson(STORAGE_KEYS.ORDERS, []);
                let dirty = false;
                allOrders.forEach(o => {
                    if (o.status === "PENDING" && Date.parse(o.expires_at) <= nowMs) {
                        o.status = "EXPIRED";
                        dirty = true;
                    }
                });
                if (dirty) writeJson(STORAGE_KEYS.ORDERS, allOrders);

                const myOrders = allOrders.filter(o => Number(o.user_id) === Number(currentUser.id)).slice(0, 25);
                const myLogs = readJson(STORAGE_KEYS.LOGS, [])
                    .filter(l => Number(l.user_id) === Number(currentUser.id))
                    .slice(0, 50);

                return { ok: true, status: 200, data: { success: true, logs: myLogs, orders: myOrders } };
            }

            // 8. Mua Key bằng Ví Coin
            if (path === "/purchase/coin" && method === "POST") {
                const plan = (CFG.PLANS || []).find(p => p.id === String(body.plan_id || "").trim());
                if (!plan) {
                    return { ok: false, status: 400, data: { success: false, message: "Gói Key không hợp lệ!" } };
                }

                const costCoin = vndToCoin(plan.price_vnd);
                const users = readJson(STORAGE_KEYS.USERS, []);
                const uIdx = users.findIndex(u => Number(u.id) === Number(currentUser.id));
                const bal = uIdx >= 0 ? Number(users[uIdx].coin_balance || 0) : 0;

                if (bal < costCoin) {
                    return {
                        ok: false,
                        status: 400,
                        data: {
                            success: false,
                            code: "INSUFFICIENT_COINS",
                            message: "Số dư Coin không đủ để thanh toán gói này!",
                            required_coin: costCoin,
                            current_coin: bal,
                            shortfall_coin: Math.max(0, costCoin - bal)
                        }
                    };
                }

                const newBalance = bal - costCoin;
                users[uIdx].coin_balance = newBalance;
                writeJson(STORAGE_KEYS.USERS, users);

                const issued = issueKeyLocally(users[uIdx], plan, {
                    txType: "BUY_COIN",
                    deltaCoin: -costCoin,
                    amountVnd: plan.price_vnd,
                    balanceAfter: newBalance,
                    referenceCode: null
                });

                return {
                    ok: true,
                    status: 200,
                    data: {
                        success: true,
                        message: `Mua thành công ${plan.name}! Mã Key mới đã xuất hiện trong Panel của bạn.`,
                        key: {
                            product: issued.product,
                            plan_name: issued.plan_name,
                            license_key: issued.license_key,
                            created_at: issued.created_at,
                            expires_at: issued.expires_at,
                            is_lifetime: issued.is_lifetime
                        },
                        coin_balance: newBalance
                    }
                };
            }

            // 9. Gia hạn Key bằng Ví Coin
            if (path === "/renew/coin" && method === "POST") {
                const licenseKey = String(body.license_key || "").trim();
                const renewPlan = (CFG.RENEW_PLANS || []).find(p => p.id === String(body.plan_id || "").trim());
                if (!licenseKey || !renewPlan) {
                    return { ok: false, status: 400, data: { success: false, message: "Thông tin gia hạn không hợp lệ!" } };
                }

                const allKeys = readJson(STORAGE_KEYS.KEYS, []);
                const owned = allKeys.find(k => Number(k.user_id) === Number(currentUser.id) && k.license_key === licenseKey);
                if (!owned) {
                    return { ok: false, status: 404, data: { success: false, message: "Không tìm thấy Key thuộc tài khoản của bạn!" } };
                }
                if (owned.is_lifetime || !owned.expires_at) {
                    return { ok: false, status: 400, data: { success: false, message: "Key này đã là Vĩnh Viễn, không cần gia hạn thêm!" } };
                }

                const costCoin = vndToCoin(renewPlan.price_vnd);
                const users = readJson(STORAGE_KEYS.USERS, []);
                const uIdx = users.findIndex(u => Number(u.id) === Number(currentUser.id));
                const bal = uIdx >= 0 ? Number(users[uIdx].coin_balance || 0) : 0;

                if (bal < costCoin) {
                    return {
                        ok: false,
                        status: 400,
                        data: {
                            success: false,
                            code: "INSUFFICIENT_COINS",
                            message: "Số dư Coin không đủ để gia hạn!",
                            required_coin: costCoin,
                            current_coin: bal,
                            shortfall_coin: Math.max(0, costCoin - bal)
                        }
                    };
                }

                const newBalance = bal - costCoin;
                users[uIdx].coin_balance = newBalance;
                writeJson(STORAGE_KEYS.USERS, users);

                const extended = extendKeyLocally(users[uIdx], licenseKey, renewPlan, {
                    txType: "RENEW_COIN",
                    deltaCoin: -costCoin,
                    amountVnd: renewPlan.price_vnd,
                    balanceAfter: newBalance,
                    referenceCode: licenseKey
                });

                return {
                    ok: true,
                    status: 200,
                    data: {
                        success: true,
                        message: `Gia hạn ${renewPlan.name} thành công!`,
                        license_key: extended.license_key,
                        expires_at: extended.expires_at,
                        is_lifetime: extended.is_lifetime,
                        coin_balance: newBalance
                    }
                };
            }

            // 10. Tạo đơn VietQR Ngân hàng (Nạp Coin / Mua nhanh Bank / Gia hạn nhanh Bank)
            if (path === "/orders/bank" && method === "POST") {
                const orderType = String(body.order_type || "").trim().toUpperCase();
                let amountVnd = 0;
                let coinAmount = 0;
                let planId = null;
                let targetKey = null;
                let title = "";

                if (orderType === "TOPUP_COIN") {
                    amountVnd = Math.floor(Number(body.amount_vnd));
                    if (!Number.isFinite(amountVnd) || amountVnd < 10000 || amountVnd > 50000000 || amountVnd % 1000 !== 0) {
                        return { ok: false, status: 400, data: { success: false, message: "Số tiền nạp phải từ 10.000đ đến 50.000.000đ (bội số của 1.000đ)!" } };
                    }
                    coinAmount = vndToCoin(amountVnd);
                    title = `Nạp ${coinAmount.toLocaleString("vi-VN")} Coin`;
                } else if (orderType === "DIRECT_BUY") {
                    const plan = (CFG.PLANS || []).find(p => p.id === String(body.plan_id || "").trim());
                    if (!plan) return { ok: false, status: 400, data: { success: false, message: "Gói Key không hợp lệ!" } };
                    planId = plan.id;
                    amountVnd = plan.price_vnd;
                    title = `Mua nhanh TovaCore (${plan.name})`;
                } else if (orderType === "DIRECT_RENEW") {
                    const renewPlan = (CFG.RENEW_PLANS || []).find(p => p.id === String(body.plan_id || "").trim());
                    const licKey = String(body.license_key || "").trim();
                    if (!renewPlan || !licKey) {
                        return { ok: false, status: 400, data: { success: false, message: "Thông tin gia hạn không hợp lệ!" } };
                    }
                    const owned = readJson(STORAGE_KEYS.KEYS, []).find(
                        k => Number(k.user_id) === Number(currentUser.id) && k.license_key === licKey
                    );
                    if (!owned) return { ok: false, status: 404, data: { success: false, message: "Không tìm thấy Key thuộc tài khoản của bạn!" } };
                    if (owned.is_lifetime || !owned.expires_at) {
                        return { ok: false, status: 400, data: { success: false, message: "Key này đã là Vĩnh Viễn!" } };
                    }
                    planId = renewPlan.id;
                    targetKey = owned.license_key;
                    amountVnd = renewPlan.price_vnd;
                    title = `Gia hạn nhanh (${renewPlan.name})`;
                } else {
                    return { ok: false, status: 400, data: { success: false, message: "Loại đơn thanh toán không hợp lệ!" } };
                }

                const orders = readJson(STORAGE_KEYS.ORDERS, []);
                let orderCode = generateOrderCode(orderType);
                while (orders.some(o => o.order_code === orderCode)) {
                    orderCode = generateOrderCode(orderType);
                }

                const nowMs = Date.now();
                const order = {
                    order_code: orderCode,
                    user_id: Number(currentUser.id),
                    order_type: orderType,
                    title,
                    plan_id: planId,
                    target_license_key: targetKey,
                    amount_vnd: amountVnd,
                    coin_amount: coinAmount,
                    status: "PENDING",
                    issued_license_key: null,
                    created_at: new Date(nowMs).toISOString(),
                    paid_at: null,
                    expires_at: new Date(nowMs + ORDER_TTL_MS).toISOString(),
                    qr_url: buildVietQrUrl(amountVnd, orderCode),
                    bank: getBankInfo()
                };

                orders.unshift(order);
                writeJson(STORAGE_KEYS.ORDERS, orders.slice(0, 100));

                return { ok: true, status: 201, data: { success: true, order } };
            }

            return { ok: false, status: 404, data: { success: false, message: "Không tìm thấy thao tác yêu cầu!" } };
        } catch (err) {
            return {
                ok: false,
                status: 500,
                data: { success: false, message: "Lỗi xử lý dữ liệu trình duyệt: " + String(err?.message || "Không xác định") }
            };
        }
    }

    async function loadPublicConfig() {
        const res = await request("/config");
        return res.data;
    }

    async function getMe() {
        const res = await request("/me", { silentAuthCheck: true });
        if (res.ok && res.data?.success && res.data.user) {
            return res.data.user;
        }
        return null;
    }

    async function downloadPlugin(triggerBtn) {
        let origText = "";
        if (triggerBtn) {
            triggerBtn.disabled = true;
            origText = triggerBtn.textContent;
            triggerBtn.textContent = "Đang kiểm tra...";
        }
        try {
            const me = await getMe();
            if (!me) {
                showToast("Vui lòng đăng nhập để tải Plugin!", "error");
                return false;
            }
            const keysRes = await request("/me/keys");
            const list = keysRes.ok && Array.isArray(keysRes.data?.keys) ? keysRes.data.keys : [];
            const hasActive = list.some(k => k.is_lifetime || !k.expires_at || Date.parse(k.expires_at) > Date.now());
            if (!hasActive) {
                showToast("Bạn cần sở hữu ít nhất 1 Key còn hạn để tải tệp Plugin!", "error");
                return false;
            }
            const dlUrl = String(CFG.PLUGIN?.download_url || "").trim();
            if (dlUrl && /^https?:\/\/\S+$/i.test(dlUrl)) {
                showToast(`Đang mở liên kết tải ${CFG.PLUGIN?.filename || "TovaCore.jar"}...`, "success");
                window.open(dlUrl, "_blank", "noopener,noreferrer");
                return true;
            }
            const contactUrl = String(CFG.ADMIN_DISCORD_URL || CFG.ADMIN_ZALO_URL || "").trim();
            showToast("Vui lòng liên hệ Discord/Zalo Admin hoặc cấu hình PLUGIN.download_url trong js/config.js!", "info");
            if (contactUrl && /^https?:\/\/\S+$/i.test(contactUrl)) {
                window.open(contactUrl, "_blank", "noopener,noreferrer");
            }
            return false;
        } catch (_) {
            showToast("Không thể mở liên kết tải Plugin!", "error");
            return false;
        } finally {
            if (triggerBtn) {
                triggerBtn.disabled = false;
                triggerBtn.textContent = origText;
            }
        }
    }

    // ==================== MODAL VIETQR + XÁC NHẬN CHUYỂN KHOẢN ====================

    const QrModal = {
        cdTimer: null,
        currentOrder: null,
        onDoneCallback: null,

        ensureDom() {
            if (document.getElementById("vietqrModal")) return;
            const div = document.createElement("div");
            div.id = "vietqrModal";
            div.className = "modal-overlay";
            div.innerHTML = `
                <div class="modal-box">
                    <div class="modal-head">
                        <h2 id="qrModalTitle">Thanh toán chuyển khoản VietQR</h2>
                        <button type="button" class="modal-close" id="qrModalCloseBtn" aria-label="Đóng">×</button>
                    </div>
                    <div id="qrModalBody"></div>
                </div>
            `;
            document.body.appendChild(div);
            document.getElementById("qrModalCloseBtn").addEventListener("click", () => this.close());
            div.addEventListener("click", (e) => {
                if (e.target === div) this.close();
            });
        },

        stopTimers() {
            if (this.cdTimer) {
                clearInterval(this.cdTimer);
                this.cdTimer = null;
            }
        },

        close() {
            this.stopTimers();
            this.currentOrder = null;
            const el = document.getElementById("vietqrModal");
            if (el) el.classList.remove("open");
        },

        open(order, onDone) {
            this.ensureDom();
            this.stopTimers();
            this.currentOrder = order;
            this.onDoneCallback = onDone;

            const titleEl = document.getElementById("qrModalTitle");
            const bodyEl = document.getElementById("qrModalBody");
            titleEl.textContent = order.title || "Thanh toán chuyển khoản VietQR";

            const bank = order.bank || getBankInfo();
            const qrUrl = order.qr_url || buildVietQrUrl(order.amount_vnd, order.order_code);
            const qrHtml = qrUrl
                ? `<div class="qr-frame"><img src="${escapeHtml(qrUrl)}" alt="Mã VietQR thanh toán"></div>`
                : `<div class="alert-box alert-warn">Chưa điền BANK_ID / BANK_ACCOUNT_NO trong <code>js/config.js</code>. Vui lòng chuyển khoản theo thông tin bên dưới.</div>`;

            const demoBadge = CFG.DEMO_AUTO_APPROVE
                ? `<div class="alert-box alert-success" style="margin-top:10px; margin-bottom:0; font-size:12px;">🧪 <strong>Chế độ test (DEMO_AUTO_APPROVE: true):</strong> Bấm xác nhận bên dưới sẽ tự cộng Coin / cấp Key ngay để thử giao diện.</div>`
                : "";

            bodyEl.innerHTML = `
                ${qrHtml}
                <div class="bank-info-list">
                    <div class="bank-row">
                        <span class="bank-row-label">Ngân hàng</span>
                        <span class="bank-row-val">${escapeHtml(bank.bank_id || "Chưa cấu hình")}</span>
                    </div>
                    <div class="bank-row">
                        <span class="bank-row-label">Số tài khoản</span>
                        <span class="bank-row-val">
                            <span class="mono">${escapeHtml(bank.account_no || "—")}</span>
                            ${bank.account_no ? `<button type="button" class="btn btn-outline btn-sm" data-copy="${escapeHtml(bank.account_no)}" data-label="Số tài khoản">Copy</button>` : ""}
                        </span>
                    </div>
                    <div class="bank-row">
                        <span class="bank-row-label">Chủ tài khoản</span>
                        <span class="bank-row-val">${escapeHtml(bank.account_name || "—")}</span>
                    </div>
                    <div class="bank-row">
                        <span class="bank-row-label">Số tiền chính xác</span>
                        <span class="bank-row-val">
                            <span class="mono" style="color:var(--gold);">${formatVnd(order.amount_vnd)}</span>
                            <button type="button" class="btn btn-outline btn-sm" data-copy="${Number(order.amount_vnd)}" data-label="Số tiền">Copy</button>
                        </span>
                    </div>
                    <div class="bank-row">
                        <span class="bank-row-label">Nội dung CK (Bắt buộc)</span>
                        <span class="bank-row-val">
                            <span class="bank-memo">${escapeHtml(order.order_code)}</span>
                            <button type="button" class="btn btn-primary btn-sm" data-copy="${escapeHtml(order.order_code)}" data-label="Nội dung CK">Copy</button>
                        </span>
                    </div>
                </div>
                <div class="poll-status" id="qrPollBar" style="margin-bottom:14px;">
                    <span><span class="pulse-dot"></span>Thời gian giữ mã đơn hàng</span>
                    <strong class="mono" id="qrCountdown">15:00</strong>
                </div>
                <button type="button" class="btn btn-primary btn-block btn-lg" id="qrConfirmTransferBtn">
                    ✅ Xác nhận đã chuyển khoản &amp; Gửi mã đơn
                </button>
                ${demoBadge}
                <p style="font-size:12px; color:var(--text-dim); margin-top:10px; text-align:center;">
                    Sau khi quét QR và chuyển đúng số tiền + nội dung CK, bấm nút trên để sao chép thông tin đơn gửi Admin duyệt.
                </p>
            `;

            bodyEl.querySelectorAll("[data-copy]").forEach(btn => {
                btn.addEventListener("click", () => copyToClipboard(btn.dataset.copy, btn.dataset.label));
            });

            const confirmBtn = document.getElementById("qrConfirmTransferBtn");
            if (confirmBtn) {
                confirmBtn.addEventListener("click", () => this.handleConfirmClick(confirmBtn));
            }

            document.getElementById("vietqrModal").classList.add("open");

            // Đếm ngược 15 phút
            const expMs = new Date(order.expires_at).getTime();
            const updateCd = () => {
                const cdEl = document.getElementById("qrCountdown");
                if (!cdEl) return;
                const remSec = Math.max(0, Math.floor((expMs - Date.now()) / 1000));
                const m = String(Math.floor(remSec / 60)).padStart(2, "0");
                const s = String(remSec % 60).padStart(2, "0");
                cdEl.textContent = `${m}:${s}`;
                if (remSec <= 0) {
                    this.stopTimers();
                    const bar = document.getElementById("qrPollBar");
                    if (bar) bar.innerHTML = `<span style="color:#FCA5A5;">Đơn thanh toán đã hết hạn (15 phút). Vui lòng tạo đơn mới.</span>`;
                    if (confirmBtn) confirmBtn.disabled = true;
                }
            };
            updateCd();
            this.cdTimer = setInterval(updateCd, 1000);
        },

        async handleConfirmClick(btn) {
            if (!this.currentOrder) return;
            const origText = btn.textContent;
            btn.disabled = true;
            btn.textContent = "Đang xử lý xác nhận...";

            try {
                const user = getCurrentSessionUser();
                const summary = buildOrderSummaryText(this.currentOrder, user);
                await copyToClipboard(summary, "mã đơn & thông tin chuyển khoản");

                if (CFG.DEMO_AUTO_APPROVE === true) {
                    const res = approveBankOrderDemo(this.currentOrder.order_code);
                    if (!res.ok) {
                        showToast(res.message || "Không thể xác nhận đơn!", "error");
                        return;
                    }
                    this.stopTimers();
                    this.renderDemoApproved(res.order, res.coin_balance);
                    if (typeof this.onDoneCallback === "function") {
                        await this.onDoneCallback(res.order, res.coin_balance);
                    }
                    return;
                }

                const res = markBankOrderSubmitted(this.currentOrder.order_code);
                if (!res.ok) {
                    showToast(res.message || "Không thể gửi xác nhận đơn!", "error");
                    return;
                }
                this.stopTimers();
                this.renderManualSubmitted(res.order, res.summaryText);
                if (typeof this.onDoneCallback === "function") {
                    await this.onDoneCallback(res.order, res.coin_balance);
                }
            } catch (_) {
                showToast("Có lỗi khi xử lý xác nhận đơn!", "error");
            } finally {
                if (document.body.contains(btn)) {
                    btn.disabled = false;
                    btn.textContent = origText;
                }
            }
        },

        renderManualSubmitted(order, summaryText) {
            const bodyEl = document.getElementById("qrModalBody");
            if (!bodyEl) return;
            const discordUrl = String(CFG.ADMIN_DISCORD_URL || "").trim();
            const zaloUrl = String(CFG.ADMIN_ZALO_URL || "").trim();

            bodyEl.innerHTML = `
                <div style="text-align:center; padding:8px 4px;">
                    <div style="font-size:46px; margin-bottom:8px;">📨</div>
                    <h3 style="font-size:19px; color:#FDE68A; margin-bottom:6px;">Đã sao chép thông tin đơn hàng!</h3>
                    <p style="font-size:13px; color:var(--text-muted); margin-bottom:14px;">
                        Hãy dán thông tin bên dưới kèm ảnh biên lai chuyển khoản gửi cho Admin qua Discord hoặc Zalo để duyệt nhanh:
                    </p>
                    <pre class="mono" style="text-align:left; background:rgba(7,6,6,0.86); border:1px solid var(--border-gold); border-radius:12px; padding:12px; font-size:12px; color:#F8F4EE; white-space:pre-wrap; margin-bottom:14px;">${escapeHtml(summaryText)}</pre>
                    <div style="display:grid; gap:9px;">
                        <button type="button" class="btn btn-outline btn-block" id="qrRecopySummaryBtn">📋 Sao chép lại mã đơn</button>
                        <div style="display:grid; grid-template-columns:${discordUrl && zaloUrl ? "1fr 1fr" : "1fr"}; gap:8px;">
                            ${discordUrl ? `<a href="${escapeHtml(discordUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-block">💬 Gửi Discord Admin</a>` : ""}
                            ${zaloUrl ? `<a href="${escapeHtml(zaloUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-block">💬 Gửi Zalo Admin</a>` : ""}
                        </div>
                        <button type="button" class="btn btn-ghost btn-block" id="qrManualCloseBtn">Đóng cửa sổ</button>
                    </div>
                </div>
            `;
            document.getElementById("qrRecopySummaryBtn")?.addEventListener("click", () => copyToClipboard(summaryText, "thông tin đơn hàng"));
            document.getElementById("qrManualCloseBtn")?.addEventListener("click", () => this.close());
        },

        renderDemoApproved(order, newCoinBalance) {
            const bodyEl = document.getElementById("qrModalBody");
            if (!bodyEl) return;
            let extraHtml = "";
            if (order.order_type === "DIRECT_BUY" && order.issued_license_key) {
                extraHtml = `
                    <div class="key-secret-box" style="margin:16px 0;">
                        <span class="key-code-text">${escapeHtml(order.issued_license_key)}</span>
                        <button type="button" class="btn btn-primary btn-sm" id="qrCopyIssuedKey">Copy Key</button>
                    </div>
                    <div style="display:grid; gap:10px;">
                        <button type="button" class="btn btn-primary btn-block" id="qrDownloadPluginBtn">⬇️ Tải Plugin ${escapeHtml(CFG.PLUGIN?.filename || "TovaCore.jar")}</button>
                        <a href="./panel.html" class="btn btn-outline btn-block">Mở Panel Quản Lý Key</a>
                    </div>
                `;
            } else if (order.order_type === "DIRECT_RENEW") {
                extraHtml = `
                    <p style="color:var(--text-muted); margin:12px 0 18px;">Thời hạn mới đã được cộng trực tiếp vào Key của bạn!</p>
                    <button type="button" class="btn btn-primary btn-block" id="qrDoneCloseBtn">Xem ngay trong Panel</button>
                `;
            } else {
                extraHtml = `
                    <p style="color:var(--text-muted); margin:12px 0 18px;">Số dư ví hiện tại: <strong style="color:var(--gold);">${formatCoin(newCoinBalance)}</strong></p>
                    <button type="button" class="btn btn-primary btn-block" id="qrDoneCloseBtn">Hoàn tất</button>
                `;
            }

            bodyEl.innerHTML = `
                <div style="text-align:center; padding:12px 6px;">
                    <div style="font-size:48px; margin-bottom:10px;">🎉</div>
                    <h3 style="font-size:20px; color:#6EE7B7; margin-bottom:6px;">Thanh toán thành công!</h3>
                    <p style="font-size:13.5px; color:var(--text-muted);">Mã đơn <span class="mono">${escapeHtml(order.order_code)}</span> đã được duyệt (Chế độ Demo).</p>
                    ${extraHtml}
                </div>
            `;
            document.getElementById("qrCopyIssuedKey")?.addEventListener("click", () => copyToClipboard(order.issued_license_key, "Mã Key"));
            document.getElementById("qrDownloadPluginBtn")?.addEventListener("click", (e) => downloadPlugin(e.currentTarget));
            document.getElementById("qrDoneCloseBtn")?.addEventListener("click", () => this.close());
            showToast("Đã duyệt đơn thành công (Chế độ Demo)!", "success");
        }
    };

    window.TovaStore = {
        request,
        loadPublicConfig,
        getMe,
        clearSession,
        downloadPlugin,
        buildVietQrUrl,
        getBankInfo,
        QrModal,
        escapeHtml,
        formatVnd,
        formatCoin,
        vndToCoin,
        formatDateTimeVN,
        formatRemainingVN,
        maskLicenseKey,
        copyToClipboard,
        showToast
    };
})();
