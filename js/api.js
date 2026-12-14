/**
 * TovaStore — Lớp giao tiếp API đồng bộ Cloudflare D1 & Admin Panel
 * - Xác thực xuyên tên miền qua Authorization: Bearer <session_token> (localStorage)
 * - Bọc toàn bộ fetch() trong try/catch/finally + AbortController timeout 12 giây
 * - Đọc phản hồi bằng res.text() rồi JSON.parse() an toàn (không crash khi server trả HTML)
 * - Tích hợp Google Identity Services (GIS) & Modal VietQR tự động polling
 */
(function () {
    const CFG = window.TOVACORE_CONFIG;
    const BASE_PLAN_META = Object.fromEntries((CFG.PLANS || []).map(p => [p.id, { ...p }]));
    const TOKEN_STORAGE_KEY = "tovacore_store_session_token";
    let publicConfigCache = null;
    let cachedUser = null;

    function apiBase() {
        return String(CFG.API_BASE_URL || "").trim().replace(/\/+$/, "");
    }

    function normalizeApiPath(path) {
        const p = String(path || "");
        return p.startsWith("/api/") ? p : ("/api" + (p.startsWith("/") ? p : "/" + p));
    }

    function getStoredToken() {
        try { return localStorage.getItem(TOKEN_STORAGE_KEY) || ""; } catch (_) { return ""; }
    }

    function setStoredToken(tok) {
        try {
            if (tok) localStorage.setItem(TOKEN_STORAGE_KEY, String(tok));
            else localStorage.removeItem(TOKEN_STORAGE_KEY);
        } catch (_) {}
    }

    function clearSession() {
        cachedUser = null;
        setStoredToken("");
    }

    const MONO_ICONS = {
        flame: '<path d="M12 3c.5 3.2-2.5 5-2.5 8a4.5 4.5 0 0 0 9 0c0-3.2-2.2-5.4-4-7.5-.3 1.5-1.1 2.4-2.5 3 .4-1.3.4-2.5 0-3.5z"/><path d="M12 18a2.2 2.2 0 0 1-2.2-2.2c0-1.3 1-2.2 2.2-3.3 1.2 1.1 2.2 2 2.2 3.3A2.2 2.2 0 0 1 12 18z"/>',
        bolt: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
        shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
        card: '<rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/><line x1="6" y1="15" x2="10" y2="15"/>',
        key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
        coin: '<circle cx="12" cy="12" r="9"/><path d="M14.5 9.5a2.5 2.5 0 0 0-5 0c0 1.4 1.2 2 2.5 2.4 1.3.4 2.5 1 2.5 2.4a2.5 2.5 0 0 1-5 0"/><line x1="12" y1="6.5" x2="12" y2="7.5"/><line x1="12" y1="16.5" x2="12" y2="17.5"/>',
        bank: '<line x1="3" y1="21" x2="21" y2="21"/><line x1="3" y1="10" x2="21" y2="10"/><polygon points="12 3 3 8 21 8 12 3"/><line x1="6" y1="10" x2="6" y2="21"/><line x1="10" y1="10" x2="10" y2="21"/><line x1="14" y1="10" x2="14" y2="21"/><line x1="18" y1="10" x2="18" y2="21"/>',
        lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/><circle cx="12" cy="16" r="1"/>',
        chat: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
        gavel: '<path d="m14 13-7.5 7.5a2.12 2.12 0 1 1-3-3L11 10"/><path d="m16 16 6-6"/><path d="m8 8 6-6"/><path d="m9 7 8 8"/><path d="m21 11-8-8"/>',
        box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
        wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
        cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
        list: '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="8" y1="9" x2="16" y2="9"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>',
        bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
        compass: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
        globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
        wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
        sparkle: '<path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/>',
        swords: '<polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" y1="19" x2="19" y2="13"/><line x1="16" y1="16" x2="20" y2="20"/><line x1="19" y1="21" x2="21" y2="19"/><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/>',
        orb: '<circle cx="12" cy="12" r="9"/><path d="M8.5 9.5a4 4 0 0 1 5-1"/><circle cx="12" cy="12" r="3"/>',
        join: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/>',
        download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
        receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><line x1="8" y1="8" x2="16" y2="8"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="16" x2="12" y2="16"/>',
        check: '<polyline points="20 6 9 17 4 12"/>',
        checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
        alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
        link: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
        copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
        refresh: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
        store: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/>',
        crown: '<path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"/>',
        bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
        trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
        upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
        rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>'
    };

    function icon(name, extraClass = "") {
        const inner = MONO_ICONS[name] || MONO_ICONS.sparkle;
        const cls = extraClass ? `tova-ico ${extraClass}` : "tova-ico";
        return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
    }

    function escapeHtml(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function formatVnd(amount) {
        return Number(amount || 0).toLocaleString("vi-VN") + "đ";
    }

    function formatCoin(amount) {
        return Number(amount || 0).toLocaleString("vi-VN") + " Coin";
    }

    function formatBytes(bytes) {
        const n = Number(bytes || 0);
        if (!Number.isFinite(n) || n <= 0) return "0 B";
        if (n < 1024) return `${n} B`;
        if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
        return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    }

    function vndToCoin(amountVnd) {
        const rate = Number(publicConfigCache?.coin_rate_vnd || CFG.COIN_RATE_VND || 1);
        return Math.floor(Number(amountVnd || 0) / (rate > 0 ? rate : 1));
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

    function getBankInfo(orderBank) {
        const b = orderBank || publicConfigCache?.bank || {};
        return {
            bank_id: String(b.bank_id || CFG.BANK_ID || "").trim(),
            account_no: String(b.account_no || CFG.BANK_ACCOUNT_NO || "").trim(),
            account_name: String(b.account_name || CFG.BANK_ACCOUNT_NAME || "").trim()
        };
    }

    function buildVietQrUrl(amountVnd, orderCode, orderBank) {
        const bank = getBankInfo(orderBank);
        if (!bank.bank_id || !bank.account_no) return null;
        const params = new URLSearchParams({
            amount: String(amountVnd),
            addInfo: orderCode
        });
        if (bank.account_name) params.set("accountName", bank.account_name);
        return `https://img.vietqr.io/image/${encodeURIComponent(bank.bank_id)}-${encodeURIComponent(bank.account_no)}-compact2.png?${params.toString()}`;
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
            }, 3800);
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
            showToast(`Không thể tự sao chép ${label}.`, "error");
            return false;
        }
    }

    async function request(rawPath, options = {}) {
        const path = normalizeApiPath(rawPath);
        const timeoutMs = Number(options.timeoutMs || 12000);
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

        try {
            const headers = {
                ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
                ...(options.headers || {})
            };
            const savedTok = getStoredToken();
            if (savedTok && !headers["Authorization"]) {
                headers["Authorization"] = "Bearer " + savedTok;
            }

            const res = await fetch(apiBase() + path, {
                method: options.method || "GET",
                credentials: "include",
                headers,
                body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
                signal: controller ? controller.signal : undefined
            });

            // Đọc text trước rồi mới JSON.parse trong try/catch để không bị crash nếu Cloudflare trả HTML lỗi
            const rawText = await res.text();
            let data = {};
            if (rawText) {
                try {
                    const parsed = JSON.parse(rawText);
                    data = (parsed && typeof parsed === "object") ? parsed : { success: false, message: "Phản hồi không hợp lệ!" };
                } catch (_) {
                    data = {
                        success: false,
                        message: res.ok
                            ? "Phản hồi từ máy chủ không đúng định dạng JSON!"
                            : `Máy chủ trả về lỗi HTTP ${res.status}, vui lòng thử lại sau!`
                    };
                }
            }

            if (res.ok && data && data.session_token && (path === "/api/auth/login" || path === "/api/auth/register" || path === "/api/auth/google")) {
                setStoredToken(data.session_token);
                if (data.user) cachedUser = data.user;
            } else if (path === "/api/auth/logout") {
                clearSession();
            } else if (res.status === 401 && path !== "/api/auth/login" && path !== "/api/auth/register" && path !== "/api/auth/google") {
                clearSession();
                if (!options.silentAuthCheck && /panel\.html$/i.test(window.location.pathname)) {
                    window.location.href = "./index.html?need_auth=panel";
                }
            }

            return { ok: res.ok, status: res.status, data };
        } catch (err) {
            const isTimeout = err && err.name === "AbortError";
            return {
                ok: false,
                status: 0,
                data: {
                    success: false,
                    message: isTimeout
                        ? "Kết nối máy chủ quá lâu (12s), vui lòng thử lại!"
                        : "Không thể kết nối máy chủ API! Vui lòng kiểm tra mạng và thử lại."
                }
            };
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    async function loadPublicConfig(forceRefresh = false) {
        if (publicConfigCache && !forceRefresh) return publicConfigCache;
        try {
            const res = await request("/api/config", { silentAuthCheck: true });
            if (res.ok && res.data && res.data.success) {
                publicConfigCache = res.data;
                if (Array.isArray(res.data.plans) && res.data.plans.length) {
                    CFG.PLANS = res.data.plans.map(p => ({ ...(BASE_PLAN_META[p.id] || {}), ...p }));
                }
                if (Array.isArray(res.data.renew_plans) && res.data.renew_plans.length) {
                    CFG.RENEW_PLANS = res.data.renew_plans;
                }
                if (res.data.coin_rate_vnd) {
                    CFG.COIN_RATE_VND = Number(res.data.coin_rate_vnd);
                }
                if (res.data.plugin && typeof res.data.plugin === "object") {
                    CFG.PLUGIN = { ...(CFG.PLUGIN || {}), ...res.data.plugin };
                }
                return publicConfigCache;
            }
        } catch (_) {}
        return publicConfigCache || {
            coin_rate_vnd: CFG.COIN_RATE_VND,
            google_client_id: "",
            trial: { enabled: true, eligible: true, reason: null },
            bank: getBankInfo(),
            plugin: CFG.PLUGIN,
            plans: CFG.PLANS,
            renew_plans: CFG.RENEW_PLANS
        };
    }

    async function getMe() {
        try {
            const res = await request("/api/me", { silentAuthCheck: true });
            if (res.ok && res.data?.success && res.data.user) {
                cachedUser = res.data.user;
                return res.data.user;
            }
        } catch (_) {}
        cachedUser = null;
        return null;
    }

    // ==================== GOOGLE IDENTITY SERVICES (OAUTH 2.0) ====================

    const GOOGLE_SVG = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

    const GoogleAuth = {
        initializedClientId: null,
        onSuccessHandler: null,
        onErrorHandler: null,
        busy: false,

        isPlaceholder(val) {
            const s = String(val || "").trim();
            return !s || /YOUR_GOOGLE_CLIENT_ID|PLACEHOLDER/i.test(s);
        },

        resolveClientId() {
            const fromServer = String(publicConfigCache?.google_client_id || "").trim();
            if (!this.isPlaceholder(fromServer)) return fromServer;
            const fromCfg = String(CFG.GOOGLE_CLIENT_ID || "").trim();
            if (!this.isPlaceholder(fromCfg)) return fromCfg;
            return "";
        },

        async handleCredentialResponse(response) {
            if (this.busy) return;
            const credential = String(response?.credential || "").trim();
            if (!credential) {
                const msg = "Không nhận được mã xác thực từ Google!";
                if (typeof this.onErrorHandler === "function") this.onErrorHandler(msg);
                showToast(msg, "error");
                return;
            }
            this.busy = true;
            try {
                const res = await request("/api/auth/google", {
                    method: "POST",
                    body: { credential }
                });
                if (!res.ok || !res.data?.success || !res.data.user) {
                    const msg = res.data?.message || "Đăng nhập Google thất bại!";
                    if (typeof this.onErrorHandler === "function") this.onErrorHandler(msg);
                    showToast(msg, "error");
                    return;
                }
                showToast("Đăng nhập Google thành công!", "success");
                if (typeof this.onSuccessHandler === "function") {
                    this.onSuccessHandler(res.data.user);
                }
            } catch (_) {
                const msg = "Có lỗi xảy ra khi xác thực Google!";
                if (typeof this.onErrorHandler === "function") this.onErrorHandler(msg);
                showToast(msg, "error");
            } finally {
                this.busy = false;
            }
        },

        renderFallbackButton(slotEl, reasonToast) {
            slotEl.innerHTML = `
                <button type="button" class="btn-google-fallback">
                    ${GOOGLE_SVG}
                    <span>Tiếp tục với Google</span>
                </button>
            `;
            slotEl.querySelector("button")?.addEventListener("click", () => {
                showToast(reasonToast, "info");
            });
        },

        mount(selector, onSuccess, onError) {
            this.onSuccessHandler = onSuccess;
            this.onErrorHandler = onError;
            const slots = Array.from(document.querySelectorAll(selector));
            if (!slots.length) return;

            const clientId = this.resolveClientId();
            if (!clientId) {
                slots.forEach(slot => {
                    this.renderFallbackButton(
                        slot,
                        "Admin chưa dán GOOGLE_CLIENT_ID vào frontend/js/config.js (hoặc Worker Secrets GOOGLE_CLIENT_ID)!"
                    );
                });
                return;
            }

            const tryRenderGis = (attempt = 0) => {
                if (window.google && window.google.accounts && window.google.accounts.id) {
                    if (this.initializedClientId !== clientId) {
                        window.google.accounts.id.initialize({
                            client_id: clientId,
                            callback: (resp) => this.handleCredentialResponse(resp),
                            auto_select: false,
                            cancel_on_tap_outside: true
                        });
                        this.initializedClientId = clientId;
                    }
                    slots.forEach(slot => {
                        slot.innerHTML = "";
                        const width = Math.min(380, Math.max(240, Math.floor(slot.clientWidth || 320)));
                        window.google.accounts.id.renderButton(slot, {
                            type: "standard",
                            theme: "outline",
                            size: "large",
                            text: "continue_with",
                            shape: "rectangular",
                            logo_alignment: "left",
                            locale: "vi",
                            width
                        });
                    });
                    return;
                }
                if (attempt === 0) {
                    slots.forEach(slot => {
                        this.renderFallbackButton(slot, "Đang tải Google Sign-In, vui lòng bấm lại sau giây lát!");
                    });
                }
                if (attempt < 20) {
                    setTimeout(() => tryRenderGis(attempt + 1), 350);
                }
            };

            tryRenderGis(0);
        }
    };

    // ==================== DOWNLOAD PLUGIN ====================

    async function downloadPlugin(triggerBtn) {
        let origText = "";
        if (triggerBtn) {
            triggerBtn.disabled = true;
            origText = triggerBtn.textContent;
            triggerBtn.textContent = "Đang kiểm tra tệp...";
        }
        try {
            const res = await request("/api/download/plugin?check=1");
            if (!res.ok || !res.data?.success) {
                showToast(res.data?.message || "Không thể tải Plugin lúc này!", "error");
                return false;
            }
            const fname = res.data.filename || CFG.PLUGIN?.filename || "TovaCore.jar";
            showToast(`Đang bắt đầu tải ${fname}...`, "success");
            const dlUrl = res.data.dl_token
                ? `${apiBase()}/api/download/plugin?dl_token=${encodeURIComponent(res.data.dl_token)}`
                : `${apiBase()}/api/download/plugin`;
            window.location.href = dlUrl;
            return true;
        } catch (_) {
            showToast("Không kết nối được máy chủ tải Plugin!", "error");
            return false;
        } finally {
            if (triggerBtn && document.body.contains(triggerBtn)) {
                triggerBtn.disabled = false;
                triggerBtn.textContent = origText;
            }
        }
    }

    async function downloadPack(listingId, triggerBtn) {
        const id = Number(listingId);
        if (!Number.isFinite(id) || id <= 0) return false;
        let origHtml = "";
        if (triggerBtn) {
            triggerBtn.disabled = true;
            origHtml = triggerBtn.innerHTML;
            triggerBtn.textContent = "Đang chuẩn bị tệp...";
        }
        try {
            const res = await request(`/api/download/pack/${id}?check=1`);
            if (!res.ok || !res.data?.success) {
                showToast(res.data?.message || "Không thể tải tệp Custom Pack lúc này!", "error");
                return false;
            }
            const fname = res.data.filename || "CustomPack.zip";
            showToast(`Đang tải xuống ${fname}...`, "success");
            const dlUrl = res.data.dl_token
                ? `${apiBase()}/api/download/pack/${id}?dl_token=${encodeURIComponent(res.data.dl_token)}`
                : `${apiBase()}/api/download/pack/${id}`;
            window.location.href = dlUrl;
            return true;
        } catch (_) {
            showToast("Không kết nối được máy chủ tải Custom Pack!", "error");
            return false;
        } finally {
            if (triggerBtn && document.body.contains(triggerBtn)) {
                triggerBtn.disabled = false;
                triggerBtn.innerHTML = origHtml;
            }
        }
    }

    function renderBoostLinkFormHtml(boostOrder, idPrefix = "boostSubmit") {
        const code = escapeHtml(boostOrder?.order_code || "");
        const pkgTitle = escapeHtml(boostOrder?.package_title || "Boost Server Discord");
        const countText = Number(boostOrder?.boost_count || 14);
        const durText = escapeHtml(boostOrder?.duration_label || "1 Tháng");
        return `
            <div class="boost-link-box" id="${idPrefix}Box" style="text-align:left; margin:14px 0 16px;">
                <div style="font-size:13px; font-weight:800; color:var(--orange); margin-bottom:6px;">
                    ${icon("rocket")} Bước cuối: Gửi Link Mời Server Discord Cần Boost
                </div>
                <div style="font-size:12.5px; color:var(--text-muted); margin-bottom:10px;">
                    Gói: <strong>${pkgTitle}</strong> (${countText} Boost • ${durText}) • Mã đơn: <span class="mono" style="color:var(--gold);">${code}</span>
                </div>
                <form id="${idPrefix}Form">
                    <div class="form-group" style="margin-bottom:10px;">
                        <label for="${idPrefix}Url">Link mời Server Discord (vĩnh viễn) <span style="color:#DC2626;">*</span></label>
                        <input type="url" id="${idPrefix}Url" class="form-input mono" placeholder="https://discord.gg/tenserver" required>
                    </div>
                    <div class="form-group" style="margin-bottom:12px;">
                        <label for="${idPrefix}Note">Ghi chú thêm (tùy chọn)</label>
                        <input type="text" id="${idPrefix}Note" class="form-input" placeholder="VD: Tên server hoặc yêu cầu thêm...">
                    </div>
                    <button type="submit" class="btn btn-primary btn-block" id="${idPrefix}Btn">
                        ${icon("rocket")} Gửi Link &amp; Yêu Cầu Boost Ngay
                    </button>
                </form>
            </div>
        `;
    }

    function bindBoostLinkForm(boostOrder, idPrefix = "boostSubmit", onSubmitted = null) {
        const form = document.getElementById(`${idPrefix}Form`);
        const box = document.getElementById(`${idPrefix}Box`);
        if (!form || !boostOrder?.order_code) return;

        form.addEventListener("submit", async (e) => {
            e.preventDefault();
            const urlInp = document.getElementById(`${idPrefix}Url`);
            const noteInp = document.getElementById(`${idPrefix}Note`);
            const btn = document.getElementById(`${idPrefix}Btn`);
            const inviteUrl = String(urlInp?.value || "").trim();
            const buyerNote = String(noteInp?.value || "").trim();

            if (!inviteUrl) {
                showToast("Vui lòng nhập link mời server Discord!", "error");
                return;
            }
            const origHtml = btn.innerHTML;
            btn.disabled = true;
            btn.textContent = "Đang gửi yêu cầu Boost...";
            try {
                const res = await request("/api/boost/submit-link", {
                    method: "POST",
                    body: {
                        order_code: boostOrder.order_code,
                        discord_invite_url: inviteUrl,
                        buyer_note: buyerNote
                    }
                });
                if (!res.ok || !res.data?.success) {
                    showToast(res.data?.message || "Gửi link server Discord thất bại!", "error");
                    return;
                }
                showToast(res.data.message || "Đã gửi yêu cầu Boost về Discord!", "success");
                if (box) {
                    const submittedUrl = res.data.boost_order?.discord_invite_url || inviteUrl;
                    box.innerHTML = `
                        <div class="alert-box alert-success" style="margin:0;">
                            <strong>Đã gửi yêu cầu Boost Server Discord thành công!</strong><br>
                            Link server: <a href="${escapeHtml(submittedUrl)}" target="_blank" rel="noopener noreferrer" class="mono" style="font-weight:700; word-break:break-all;">${escapeHtml(submittedUrl)}</a><br>
                            Đội ngũ đã nhận thông báo qua Discord và sẽ tiến hành Boost + bấm duyệt hoàn tất sớm nhất. Bạn có thể theo dõi trạng thái trong <strong>Panel → Đã mua</strong>.
                        </div>
                    `;
                }
                if (typeof onSubmitted === "function") onSubmitted(res.data.boost_order);
            } catch (_) {
                showToast("Có lỗi xảy ra khi gửi link Discord!", "error");
            } finally {
                if (btn && document.body.contains(btn)) {
                    btn.disabled = false;
                    btn.innerHTML = origHtml;
                }
            }
        });
    }

    function buildOrderSummaryText(order) {
        const lines = [
            "=== XÁC NHẬN CHUYỂN KHOẢN TOVASTORE ===",
            `• Mã đơn hàng : ${order.order_code}`,
            `• Tài khoản   : ${cachedUser ? `${cachedUser.username} (${cachedUser.email})` : "—"}`,
            `• Nội dung    : ${order.title || order.order_type}`,
            `• Số tiền     : ${formatVnd(order.amount_vnd)}`
        ];
        if (order.target_license_key) lines.push(`• Key gia hạn : ${order.target_license_key}`);
        lines.push(`• Thời gian   : ${formatDateTimeVN(order.created_at)}`);
        return lines.join("\n");
    }

    const QrModal = {
        pollTimer: null,
        cdTimer: null,
        currentOrder: null,
        onPaidCallback: null,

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
            if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
            if (this.cdTimer) { clearInterval(this.cdTimer); this.cdTimer = null; }
        },

        close() {
            this.stopTimers();
            this.currentOrder = null;
            const el = document.getElementById("vietqrModal");
            if (el) el.classList.remove("open");
        },

        open(order, onPaid) {
            this.ensureDom();
            this.stopTimers();
            this.currentOrder = order;
            this.onPaidCallback = onPaid;

            const titleEl = document.getElementById("qrModalTitle");
            const bodyEl = document.getElementById("qrModalBody");
            titleEl.textContent = order.title || "Thanh toán VietQR (payOS)";

            const bank = getBankInfo(order.bank);
            const transferContent = String(order.transfer_content || order.payos_description || order.order_code || "").trim();
            const fallbackQrUrl = order.qr_url || buildVietQrUrl(order.amount_vnd, transferContent, bank);
            const primaryQrUrl = order.payos_qr_code
                ? `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&ecc=M&data=${encodeURIComponent(order.payos_qr_code)}`
                : fallbackQrUrl;
            const qrHtml = primaryQrUrl
                ? `<div class="qr-frame"><img id="qrCodeImg" src="${escapeHtml(primaryQrUrl)}" alt="Mã VietQR thanh toán"></div>`
                : `<div class="alert-box alert-warn">Chưa cấu hình tài khoản ngân hàng. Vui lòng chuyển khoản đúng nội dung bên dưới.</div>`;

            const checkoutUrl = String(order.checkout_url || order.payos_checkout_url || "").trim();
            const isPayos = Boolean(checkoutUrl || order.payos_qr_code || order.provider === "payos");
            const discordUrl = String(CFG.ADMIN_DISCORD_URL || "").trim();
            const zaloUrl = String(CFG.ADMIN_ZALO_URL || "").trim();

            bodyEl.innerHTML = `
                ${qrHtml}
                <div class="bank-info-list">
                    <div class="bank-row">
                        <span class="bank-row-label">Ngân hàng</span>
                        <span class="bank-row-val">${escapeHtml(bank.bank_id || "—")}</span>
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
                            <span class="bank-memo">${escapeHtml(transferContent)}</span>
                            <button type="button" class="btn btn-primary btn-sm" data-copy="${escapeHtml(transferContent)}" data-label="Nội dung CK">Copy</button>
                        </span>
                    </div>
                </div>
                <div class="poll-status" id="qrPollBar" style="margin-bottom:12px;">
                    <span><span class="pulse-dot"></span>${isPayos ? "Đang chờ thanh toán tự động (payOS)..." : "Đang chờ xác nhận thanh toán..."}</span>
                    <strong class="mono" id="qrCountdown">15:00</strong>
                </div>
                <div style="display:grid; gap:8px;">
                    ${checkoutUrl ? `<a href="${escapeHtml(checkoutUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-block">${icon("link")} Mở trang thanh toán payOS</a>` : ""}
                    <button type="button" class="btn ${checkoutUrl ? "btn-outline" : "btn-primary"} btn-block" id="qrConfirmAndCopyBtn">
                        ${isPayos ? `${icon("copy")} Sao chép thông tin đơn (nếu cần hỗ trợ)` : `${icon("check")} Xác nhận đã chuyển khoản &amp; Gửi mã đơn`}
                    </button>
                    <div id="qrContactRow" style="display:none; grid-template-columns:${discordUrl && zaloUrl ? "1fr 1fr" : "1fr"}; gap:8px;">
                        ${discordUrl ? `<a href="${escapeHtml(discordUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm btn-block">${icon("chat")} Gửi Discord Admin</a>` : ""}
                        ${zaloUrl ? `<a href="${escapeHtml(zaloUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm btn-block">${icon("chat")} Gửi Zalo Admin</a>` : ""}
                    </div>
                </div>
                <p style="font-size:12px; color:var(--text-dim); margin-top:10px; text-align:center;">
                    ${isPayos
                        ? "Quét mã QR bằng bất kỳ app ngân hàng nào — payOS tự động duyệt trong 3–10 giây, Key/Coin tự cập nhật tức thì!"
                        : "Giữ nguyên cửa sổ này — ngay khi ngân hàng báo tiền về hoặc Admin duyệt đơn, Key/Coin sẽ tự cập nhật tức thì!"}
                </p>
            `;

            const qrImgEl = document.getElementById("qrCodeImg");
            if (qrImgEl && fallbackQrUrl && fallbackQrUrl !== primaryQrUrl) {
                qrImgEl.addEventListener("error", () => {
                    if (qrImgEl.src !== fallbackQrUrl) qrImgEl.src = fallbackQrUrl;
                }, { once: true });
            }

            bodyEl.querySelectorAll("[data-copy]").forEach(btn => {
                btn.addEventListener("click", () => copyToClipboard(btn.dataset.copy, btn.dataset.label));
            });

            document.getElementById("qrConfirmAndCopyBtn")?.addEventListener("click", async () => {
                const summary = buildOrderSummaryText(order);
                await copyToClipboard(summary, "mã đơn & thông tin chuyển khoản");
                const row = document.getElementById("qrContactRow");
                if (row) row.style.display = "grid";
            });

            document.getElementById("vietqrModal").classList.add("open");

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
                    if (bar) bar.innerHTML = `<span style="color:#DC2626;">Đơn thanh toán đã hết hạn (15 phút). Vui lòng tạo đơn mới.</span>`;
                }
            };
            updateCd();
            this.cdTimer = setInterval(updateCd, 1000);

            const pollOnce = async () => {
                if (!this.currentOrder) return;
                try {
                    const res = await request(`/api/orders/${encodeURIComponent(this.currentOrder.order_code)}`, { silentAuthCheck: true });
                    if (!res.ok || !res.data?.success) return;
                    const o = res.data.order;
                    if (o.status === "PAID") {
                        this.stopTimers();
                        this.renderSuccess(o, res.data.coin_balance);
                        if (typeof this.onPaidCallback === "function") {
                            this.onPaidCallback(o, res.data.coin_balance);
                        }
                    } else if (o.status === "EXPIRED") {
                        this.stopTimers();
                        const bar = document.getElementById("qrPollBar");
                        if (bar) bar.innerHTML = `<span style="color:#DC2626;">Đơn hàng đã hết hạn. Vui lòng tạo lại đơn mới.</span>`;
                    }
                } catch (_) {}
            };

            const intervalMs = Math.max(3000, Number(CFG.QR_POLL_INTERVAL_MS || 4500));
            this.pollTimer = setInterval(pollOnce, intervalMs);
        },

        renderSuccess(order, newCoinBalance) {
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
                        <button type="button" class="btn btn-primary btn-block" id="qrDownloadPluginBtn">${icon("download")} Tải Plugin ${escapeHtml(CFG.PLUGIN?.filename || "TovaCore.jar")}</button>
                        <a href="./panel.html" class="btn btn-outline btn-block">Mở Panel Quản Lý Key</a>
                    </div>
                `;
            } else if (order.order_type === "BUY_LISTING") {
                const it = order.purchased_item;
                if (it && it.category === "ACC_PREMIUM") {
                    const accList = Array.isArray(it.accounts) && it.accounts.length
                        ? it.accounts
                        : [{ account_email: it.account_email, account_password: it.account_password }];
                    extraHtml = accList.map((a, idx) => `
                        <div class="bank-info-list" style="margin:12px 0; text-align:left;">
                            <div class="bank-row">
                                <span class="bank-row-label">Sản phẩm</span>
                                <span class="bank-row-val">${escapeHtml(it.title || "Acc Premium")}${accList.length > 1 ? ` (#${idx + 1})` : ""}</span>
                            </div>
                            <div class="bank-row">
                                <span class="bank-row-label">Gmail Acc</span>
                                <span class="bank-row-val">
                                    <span class="mono" style="color:var(--gold);">${escapeHtml(a.account_email || "")}</span>
                                    <button type="button" class="btn btn-outline btn-sm" data-qr-copy-email="${idx}">Copy</button>
                                </span>
                            </div>
                            <div class="bank-row">
                                <span class="bank-row-label">Mật khẩu</span>
                                <span class="bank-row-val">
                                    <span class="mono" style="color:var(--gold);">${escapeHtml(a.account_password || "")}</span>
                                    <button type="button" class="btn btn-primary btn-sm" data-qr-copy-pass="${idx}">Copy</button>
                                </span>
                            </div>
                        </div>
                    `).join("") + `<a href="./panel.html?tab=purchases" class="btn btn-primary btn-block" style="margin-top:8px;">Xem trong Panel → Đã mua</a>`;
                } else if (it && it.category === "CUSTOM_PACK") {
                    if (it.has_file) {
                        extraHtml = `
                            <div class="bank-info-list" style="margin:16px 0; text-align:left;">
                                <div class="bank-row">
                                    <span class="bank-row-label">Custom Pack</span>
                                    <span class="bank-row-val">${escapeHtml(it.title || "Custom Pack")}</span>
                                </div>
                                <div class="bank-row">
                                    <span class="bank-row-label">Tệp tải về</span>
                                    <span class="bank-row-val mono">${escapeHtml(it.pack_filename || "CustomPack.zip")} (${formatBytes(it.pack_file_size)})</span>
                                </div>
                            </div>
                            <div style="display:grid; gap:10px;">
                                <button type="button" class="btn btn-primary btn-block" id="qrDownloadPackBtn">
                                    ${icon("download")} Tải xuống tệp Custom Pack
                                </button>
                                <a href="./panel.html?tab=purchases" class="btn btn-outline btn-block">Xem trong Panel → Đã mua</a>
                            </div>
                        `;
                    } else {
                        extraHtml = `
                            <div class="bank-info-list" style="margin:16px 0; text-align:left;">
                                <div class="bank-row">
                                    <span class="bank-row-label">Custom Pack</span>
                                    <span class="bank-row-val">${escapeHtml(it.title || "Custom Pack")}</span>
                                </div>
                                <div class="bank-row">
                                    <span class="bank-row-label">Nội dung / Link</span>
                                    <span class="bank-row-val">
                                        <span class="mono" style="word-break:break-all;">${escapeHtml(it.delivery_content || "")}</span>
                                        <button type="button" class="btn btn-primary btn-sm" id="qrCopyPackDelivery">Copy</button>
                                    </span>
                                </div>
                            </div>
                            <a href="./panel.html?tab=purchases" class="btn btn-primary btn-block">Xem trong Panel → Đã mua</a>
                        `;
                    }
                } else {
                    extraHtml = `
                        <p style="color:var(--text-muted); margin:12px 0 18px;">Đơn hàng đã hoàn tất! Vào Panel → Đã mua để xem thông tin sản phẩm.</p>
                        <a href="./panel.html?tab=purchases" class="btn btn-primary btn-block">Mở Panel → Đã mua</a>
                    `;
                }
            } else if (order.order_type === "BUY_BOOST") {
                const bo = order.boost_order;
                if (bo && bo.boost_status === "WAITING_LINK") {
                    extraHtml = `
                        ${renderBoostLinkFormHtml(bo, "qrBoostLink")}
                        <a href="./panel.html?tab=purchases" class="btn btn-outline btn-block">Mở Panel → Đã mua</a>
                    `;
                } else if (bo && bo.discord_invite_url) {
                    extraHtml = `
                        <div class="alert-box alert-success" style="margin:14px 0; text-align:left;">
                            Đã gửi link server Discord: <strong class="mono">${escapeHtml(bo.discord_invite_url)}</strong>
                        </div>
                        <a href="./panel.html?tab=purchases" class="btn btn-primary btn-block">Xem trạng thái trong Panel → Đã mua</a>
                    `;
                } else {
                    extraHtml = `
                        <p style="color:var(--text-muted); margin:12px 0 18px;">Đơn Boost đã thanh toán! Vào Panel → Đã mua để gửi link mời server Discord.</p>
                        <a href="./panel.html?tab=purchases" class="btn btn-primary btn-block">Mở Panel → Đã mua</a>
                    `;
                }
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
                    <div class="success-icon-circle">${icon("checkCircle", "tova-ico-xl")}</div>
                    <h3 style="font-size:20px; color:#059669; margin-bottom:6px;">Thanh toán thành công!</h3>
                    <p style="font-size:13.5px; color:var(--text-muted);">Mã đơn <span class="mono">${escapeHtml(order.order_code)}</span> đã được duyệt và cập nhật ngay lập tức.</p>
                    ${extraHtml}
                </div>
            `;
            document.getElementById("qrCopyIssuedKey")?.addEventListener("click", () => copyToClipboard(order.issued_license_key, "Mã Key"));
            const qrAccs = Array.isArray(order.purchased_item?.accounts) && order.purchased_item.accounts.length
                ? order.purchased_item.accounts
                : [{ account_email: order.purchased_item?.account_email, account_password: order.purchased_item?.account_password }];
            bodyEl.querySelectorAll("[data-qr-copy-email]").forEach(btn => {
                btn.addEventListener("click", () => {
                    const a = qrAccs[Number(btn.dataset.qrCopyEmail)];
                    if (a) copyToClipboard(a.account_email || "", "Gmail Acc Premium");
                });
            });
            bodyEl.querySelectorAll("[data-qr-copy-pass]").forEach(btn => {
                btn.addEventListener("click", () => {
                    const a = qrAccs[Number(btn.dataset.qrCopyPass)];
                    if (a) copyToClipboard(a.account_password || "", "Mật khẩu Acc Premium");
                });
            });
            document.getElementById("qrCopyPackDelivery")?.addEventListener("click", () => copyToClipboard(order.purchased_item?.delivery_content || "", "Nội dung Custom Pack"));
            document.getElementById("qrDownloadPackBtn")?.addEventListener("click", (e) => downloadPack(order.purchased_item?.id, e.currentTarget));
            document.getElementById("qrDownloadPluginBtn")?.addEventListener("click", (e) => downloadPlugin(e.currentTarget));
            if (order.order_type === "BUY_BOOST" && order.boost_order && order.boost_order.boost_status === "WAITING_LINK") {
                bindBoostLinkForm(order.boost_order, "qrBoostLink");
            }
            document.getElementById("qrDoneCloseBtn")?.addEventListener("click", () => this.close());
            showToast("Thanh toán thành công!", "success");
        }
    };

    // ==================== SCROLL REVEAL (HIỆN TỪ DƯỚI LÊN KHI CUỘN) ====================

    const ScrollReveal = {
        observer: null,

        revealElement(el) {
            if (!el || el.classList.contains("is-visible")) return;
            const delayMs = Number(el.dataset.revealDelay || 0);
            if (delayMs > 0) {
                el.style.transitionDelay = `${delayMs}ms`;
            }
            el.classList.add("is-visible");
            const clearDelay = () => {
                el.style.transitionDelay = "";
            };
            el.addEventListener("transitionend", clearDelay, { once: true });
            setTimeout(clearDelay, delayMs + 800);
        },

        ensureObserver() {
            if (this.observer) return this.observer;
            if (typeof IntersectionObserver === "undefined") return null;
            this.observer = new IntersectionObserver((entries) => {
                for (const entry of entries) {
                    if (entry.isIntersecting) {
                        this.revealElement(entry.target);
                        this.observer.unobserve(entry.target);
                    }
                }
            }, {
                threshold: 0.08,
                rootMargin: "0px 0px -32px 0px"
            });
            return this.observer;
        },

        observe(root = document) {
            const container = root && typeof root.querySelectorAll === "function" ? root : document;
            const nodes = Array.from(container.querySelectorAll(".reveal-up:not(.is-visible)"));
            if (!nodes.length) return;

            const obs = this.ensureObserver();
            if (!obs) {
                nodes.forEach(el => this.revealElement(el));
                return;
            }
            nodes.forEach(el => {
                if (el.dataset.revealBound === "1") return;
                el.dataset.revealBound = "1";
                obs.observe(el);
            });
        }
    };

    document.addEventListener("DOMContentLoaded", () => {
        ScrollReveal.observe(document);
    });

    window.TovaStore = {
        apiBase,
        request,
        loadPublicConfig,
        getMe,
        getStoredToken,
        setStoredToken,
        clearSession,
        GoogleAuth,
        ScrollReveal,
        downloadPlugin,
        downloadPack,
        renderBoostLinkFormHtml,
        bindBoostLinkForm,
        getBankInfo,
        buildVietQrUrl,
        QrModal,
        icon,
        escapeHtml,
        formatVnd,
        formatCoin,
        formatBytes,
        vndToCoin,
        formatDateTimeVN,
        formatRemainingVN,
        maskLicenseKey,
        copyToClipboard,
        showToast
    };
})();
