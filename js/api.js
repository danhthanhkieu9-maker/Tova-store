/**
 * TovaCore Store — Lớp giao tiếp API đồng bộ Cloudflare D1 & Admin Panel (Tova-admin)
 * - Dùng Authorization: Bearer <token> (HMAC-SHA256 24h) + Cookie dự phòng -> chạy mượt mọi trình duyệt di động
 * - Bọc timeout + try/catch đầy đủ để nút bấm không bao giờ bị treo
 * - Modal VietQR hỗ trợ vừa tự động polling 4.5s khi Admin duyệt đơn trên Tova-admin, vừa copy gửi Discord/Zalo
 */
(function () {
    const CFG = window.TOVACORE_CONFIG;
    const TOKEN_STORAGE_KEY = "tovacore_store_session_token";
    let publicConfigCache = null;
    let cachedUser = null;

    function apiBase() {
        return String(CFG.API_BASE_URL || "").replace(/\/+$/, "");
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
            showToast(`Không thể tự sao chép ${label}.`, "error");
            return false;
        }
    }

    async function request(rawPath, options = {}) {
        const path = normalizeApiPath(rawPath);
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;

        try {
            const headers = {
                "Content-Type": "application/json",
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

            let data = {};
            try {
                data = await res.json();
            } catch (_) {}

            if (res.ok && data && data.session_token && (path === "/api/auth/login" || path === "/api/auth/register" || path === "/api/auth/google")) {
                setStoredToken(data.session_token);
                if (data.user) cachedUser = data.user;
            } else if (path === "/api/auth/logout") {
                clearSession();
            } else if (res.status === 401 && path !== "/api/auth/login" && path !== "/api/auth/register" && path !== "/api/auth/google") {
                clearSession();
                if (!options.silentAuthCheck && /panel\.html$/i.test(window.location.pathname)) {
                    window.location.href = "./index.html";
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
                        ? "Kết nối máy chủ quá lâu, vui lòng thử lại!"
                        : "Không thể kết nối máy chủ API! Vui lòng kiểm tra mạng và thử lại."
                }
            };
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    async function loadPublicConfig() {
        if (publicConfigCache) return publicConfigCache;
        try {
            const res = await request("/api/config");
            if (res.ok && res.data && res.data.success) {
                publicConfigCache = res.data;
                if (Array.isArray(res.data.plans) && res.data.plans.length) {
                    const localDesc = Object.fromEntries(CFG.PLANS.map(p => [p.id, p]));
                    CFG.PLANS = res.data.plans.map(p => ({ ...(localDesc[p.id] || {}), ...p }));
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
        return {
            coin_rate_vnd: CFG.COIN_RATE_VND,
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

    function buildOrderSummaryText(order) {
        const lines = [
            "=== XÁC NHẬN CHUYỂN KHOẢN TOVACORE STORE ===",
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
            titleEl.textContent = order.title || "Thanh toán VietQR";

            const bank = getBankInfo(order.bank);
            const qrUrl = order.qr_url || buildVietQrUrl(order.amount_vnd, order.order_code, bank);
            const qrHtml = qrUrl
                ? `<div class="qr-frame"><img src="${escapeHtml(qrUrl)}" alt="Mã VietQR thanh toán"></div>`
                : `<div class="alert-box alert-warn">Chưa cấu hình tài khoản ngân hàng. Vui lòng chuyển khoản đúng nội dung bên dưới.</div>`;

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
                            <span class="bank-memo">${escapeHtml(order.order_code)}</span>
                            <button type="button" class="btn btn-primary btn-sm" data-copy="${escapeHtml(order.order_code)}" data-label="Nội dung CK">Copy</button>
                        </span>
                    </div>
                </div>
                <div class="poll-status" id="qrPollBar" style="margin-bottom:12px;">
                    <span><span class="pulse-dot"></span>Đang chờ xác nhận thanh toán...</span>
                    <strong class="mono" id="qrCountdown">15:00</strong>
                </div>
                <div style="display:grid; gap:8px;">
                    <button type="button" class="btn btn-primary btn-block" id="qrConfirmAndCopyBtn">
                        ✅ Xác nhận đã chuyển khoản &amp; Gửi mã đơn
                    </button>
                    <div id="qrContactRow" style="display:none; grid-template-columns:${discordUrl && zaloUrl ? "1fr 1fr" : "1fr"}; gap:8px;">
                        ${discordUrl ? `<a href="${escapeHtml(discordUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm btn-block">💬 Gửi Discord Admin</a>` : ""}
                        ${zaloUrl ? `<a href="${escapeHtml(zaloUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm btn-block">💬 Gửi Zalo Admin</a>` : ""}
                    </div>
                </div>
                <p style="font-size:12px; color:var(--text-dim); margin-top:10px; text-align:center;">
                    Giữ nguyên cửa sổ này — ngay khi Admin duyệt đơn (hoặc ngân hàng báo tiền về) Key/Coin sẽ tự cập nhật tức thì!
                </p>
            `;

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
                    if (bar) bar.innerHTML = `<span style="color:#FCA5A5;">Đơn thanh toán đã hết hạn (15 phút). Vui lòng tạo đơn mới.</span>`;
                }
            };
            updateCd();
            this.cdTimer = setInterval(updateCd, 1000);

            const pollOnce = async () => {
                if (!this.currentOrder) return;
                try {
                    const res = await request(`/api/orders/${encodeURIComponent(this.currentOrder.order_code)}`);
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
                        if (bar) bar.innerHTML = `<span style="color:#FCA5A5;">Đơn hàng đã hết hạn. Vui lòng tạo lại đơn mới.</span>`;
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
                    <p style="font-size:13.5px; color:var(--text-muted);">Mã đơn <span class="mono">${escapeHtml(order.order_code)}</span> đã được duyệt và cập nhật ngay lập tức.</p>
                    ${extraHtml}
                </div>
            `;
            document.getElementById("qrCopyIssuedKey")?.addEventListener("click", () => copyToClipboard(order.issued_license_key, "Mã Key"));
            document.getElementById("qrDownloadPluginBtn")?.addEventListener("click", (e) => downloadPlugin(e.currentTarget));
            document.getElementById("qrDoneCloseBtn")?.addEventListener("click", () => this.close());
            showToast("Thanh toán thành công!", "success");
        }
    };

    window.TovaStore = {
        request,
        loadPublicConfig,
        getMe,
        getStoredToken,
        setStoredToken,
        clearSession,
        downloadPlugin,
        getBankInfo,
        buildVietQrUrl,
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
