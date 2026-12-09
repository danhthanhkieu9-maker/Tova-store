/**
 * Lớp giao tiếp API, định dạng dữ liệu, Google Identity Services & Modal VietQR Polling
 */
(function () {
    const CFG = window.TOVACORE_CONFIG;
    let publicConfigCache = null;

    function apiBase() {
        return String(CFG.API_BASE_URL || "").replace(/\/+$/, "");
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

    function showToast(message, type = "info") {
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
    }

    async function copyToClipboard(text, label = "nội dung") {
        try {
            await navigator.clipboard.writeText(String(text));
            showToast(`Đã sao chép ${label}!`, "success");
        } catch (_) {
            const ta = document.createElement("textarea");
            ta.value = String(text);
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            ta.remove();
            showToast(`Đã sao chép ${label}!`, "success");
        }
    }

    const TOKEN_STORAGE_KEY = "tovacore_store_session_token";

    function getStoredToken() {
        try { return localStorage.getItem(TOKEN_STORAGE_KEY) || ""; } catch (_) { return ""; }
    }

    function setStoredToken(tok) {
        try {
            if (tok) localStorage.setItem(TOKEN_STORAGE_KEY, String(tok));
            else localStorage.removeItem(TOKEN_STORAGE_KEY);
        } catch (_) {}
    }

    async function request(path, options = {}) {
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
            body: options.body !== undefined ? JSON.stringify(options.body) : undefined
        });
        let data = {};
        try {
            data = await res.json();
        } catch (_) {}

        if (res.ok && data && data.session_token && (path === "/api/auth/login" || path === "/api/auth/register" || path === "/api/auth/google")) {
            setStoredToken(data.session_token);
        } else if (path === "/api/auth/logout") {
            setStoredToken("");
        } else if (res.status === 401 && path !== "/api/auth/login" && path !== "/api/auth/register" && path !== "/api/auth/google") {
            setStoredToken("");
            if (!options.silentAuthCheck && /panel\.html$/i.test(window.location.pathname)) {
                window.location.href = "./index.html";
            }
        }

        return { ok: res.ok, status: res.status, data };
    }

    async function loadPublicConfig() {
        if (publicConfigCache) return publicConfigCache;
        try {
            const res = await request("/api/config");
            if (res.ok && res.data && res.data.success) {
                publicConfigCache = res.data;
                if (Array.isArray(res.data.plans) && res.data.plans.length) {
                    const localDesc = Object.fromEntries(CFG.PLANS.map(p => [p.id, p]));
                    CFG.PLANS = res.data.plans.map(p => ({
                        ...(localDesc[p.id] || {}),
                        ...p
                    }));
                }
                if (Array.isArray(res.data.renew_plans) && res.data.renew_plans.length) {
                    CFG.RENEW_PLANS = res.data.renew_plans;
                }
                if (res.data.coin_rate_vnd) {
                    CFG.COIN_RATE_VND = Number(res.data.coin_rate_vnd);
                }
                if (res.data.google_client_id && !CFG.GOOGLE_CLIENT_ID) {
                    CFG.GOOGLE_CLIENT_ID = res.data.google_client_id;
                }
                if (res.data.plugin && typeof res.data.plugin === "object") {
                    CFG.PLUGIN = { ...(CFG.PLUGIN || {}), ...res.data.plugin };
                }
                return publicConfigCache;
            }
        } catch (_) {}
        return {
            coin_rate_vnd: CFG.COIN_RATE_VND,
            google_client_id: CFG.GOOGLE_CLIENT_ID,
            plans: CFG.PLANS,
            renew_plans: CFG.RENEW_PLANS
        };
    }

    async function getMe() {
        try {
            const res = await request("/api/me", { silentAuthCheck: true });
            if (res.ok && res.data?.success && res.data.user) {
                return res.data.user;
            }
        } catch (_) {}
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
            if (triggerBtn) {
                triggerBtn.disabled = false;
                triggerBtn.textContent = origText;
            }
        }
    }

    // Google Identity Services Button Renderer
    let gsiInitDone = false;
    let gsiCallback = null;

    function initGoogleButton(containerEl, onAuthSuccess) {
        if (!containerEl) return;
        const clientId = String(CFG.GOOGLE_CLIENT_ID || publicConfigCache?.google_client_id || "").trim();
        if (!clientId) {
            containerEl.innerHTML = `<div style="font-size:12px; color:#7C6D63; text-align:center;">Google Login sẽ tự kích hoạt sau khi cấu hình <code>GOOGLE_CLIENT_ID</code>.</div>`;
            return;
        }
        gsiCallback = onAuthSuccess;

        const renderNow = () => {
            if (!window.google?.accounts?.id) return false;
            if (!gsiInitDone) {
                window.google.accounts.id.initialize({
                    client_id: clientId,
                    callback: async (response) => {
                        if (!response || !response.credential) return;
                        const res = await request("/api/auth/google", {
                            method: "POST",
                            body: { credential: response.credential }
                        });
                        if (res.ok && res.data?.success) {
                            showToast("Đăng nhập Google thành công!", "success");
                            if (typeof gsiCallback === "function") gsiCallback(res.data.user);
                        } else {
                            showToast(res.data?.message || "Đăng nhập Google thất bại!", "error");
                        }
                    }
                });
                gsiInitDone = true;
            }
            containerEl.innerHTML = "";
            window.google.accounts.id.renderButton(containerEl, {
                theme: "filled_black",
                size: "large",
                shape: "pill",
                text: "continue_with",
                width: Math.min(340, containerEl.clientWidth || 320)
            });
            return true;
        };

        if (!renderNow()) {
            let tries = 0;
            const iv = setInterval(() => {
                tries++;
                if (renderNow() || tries > 30) clearInterval(iv);
            }, 250);
        }
    }

    // Shared VietQR Payment Modal + Auto Polling 4.5s + 15-min Countdown
    const QrModal = {
        pollTimer: null,
        cdTimer: null,
        currentOrderCode: null,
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
            this.currentOrderCode = null;
            const el = document.getElementById("vietqrModal");
            if (el) el.classList.remove("open");
        },

        open(order, onPaid) {
            this.ensureDom();
            this.stopTimers();
            this.currentOrderCode = order.order_code;
            this.onPaidCallback = onPaid;

            const titleEl = document.getElementById("qrModalTitle");
            const bodyEl = document.getElementById("qrModalBody");
            titleEl.textContent = order.title || "Thanh toán VietQR tự động";

            const bank = order.bank || {};
            const qrHtml = order.qr_url
                ? `<div class="qr-frame"><img src="${escapeHtml(order.qr_url)}" alt="Mã VietQR thanh toán"></div>`
                : `<div class="alert-box alert-warn">Chưa cấu hình BANK_ID / BANK_ACCOUNT_NO trên Worker. Vui lòng chuyển khoản đúng nội dung bên dưới.</div>`;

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
                <div class="poll-status" id="qrPollBar">
                    <span><span class="pulse-dot"></span>Đang chờ ngân hàng xác nhận tự động...</span>
                    <strong class="mono" id="qrCountdown">15:00</strong>
                </div>
                <p style="font-size:12px; color:var(--text-dim); margin-top:10px; text-align:center;">
                    Giữ nguyên cửa sổ này — hệ thống tự cộng Coin / cấp Key sau 5–15 giây khi chuyển đúng nội dung.
                </p>
            `;

            bodyEl.querySelectorAll("[data-copy]").forEach(btn => {
                btn.addEventListener("click", () => copyToClipboard(btn.dataset.copy, btn.dataset.label));
            });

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
                }
            };
            updateCd();
            this.cdTimer = setInterval(updateCd, 1000);

            // Tự động hỏi trạng thái đơn mỗi 4.5 giây
            const pollOnce = async () => {
                if (!this.currentOrderCode) return;
                try {
                    const res = await request(`/api/orders/${encodeURIComponent(this.currentOrderCode)}`);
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
                    <p style="font-size:13.5px; color:var(--text-muted);">Mã đơn <span class="mono">${escapeHtml(order.order_code)}</span> đã được xác nhận tự động.</p>
                    ${extraHtml}
                </div>
            `;
            const cpBtn = document.getElementById("qrCopyIssuedKey");
            if (cpBtn) cpBtn.addEventListener("click", () => copyToClipboard(order.issued_license_key, "Mã Key"));
            const dlBtn = document.getElementById("qrDownloadPluginBtn");
            if (dlBtn) dlBtn.addEventListener("click", () => downloadPlugin(dlBtn));
            const doneBtn = document.getElementById("qrDoneCloseBtn");
            if (doneBtn) doneBtn.addEventListener("click", () => this.close());
            showToast("Thanh toán ngân hàng thành công!", "success");
        }
    };

    window.TovaStore = {
        request,
        loadPublicConfig,
        getMe,
        getStoredToken,
        setStoredToken,
        downloadPlugin,
        initGoogleButton,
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
