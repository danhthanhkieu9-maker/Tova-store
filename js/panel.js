/**
 * Logic Panel Quản Lý Key Khách Hàng (panel.html)
 * - Chỉ hiển thị các Key thuộc đúng tài khoản đang đăng nhập
 * - Thẻ sản phẩm gọn gàng: Tên sản phẩm, gói, mã Key (ẩn/hiện + copy), ngày hết hạn, thời gian còn lại, nút Gia hạn
 * - Gia hạn trực tiếp bằng Ví Coin hoặc Gia hạn nhanh bằng Bank (VietQR)
 * - Nạp Coin tự động bằng VietQR + Lịch sử giao dịch cá nhân
 */
(function () {
    const CFG = window.TOVACORE_CONFIG;
    const API = window.TovaStore;

    let currentUser = null;
    let publicConfig = null;
    let userKeys = [];
    let userPurchases = [];
    let userBoostOrders = [];
    let sellerListings = [];
    let sellerBoostPackages = [];
    let sellerBoostOrders = [];
    let selectedSellerCategory = "";
    let selectedPackFile = null;
    let sellerPriceCoinTouched = false;
    const PACK_CHUNK_SIZE = 384 * 1024;
    const PACK_MAX_BYTES = 35 * 1024 * 1024;
    let historyLogs = [];
    let historyOrders = [];
    let cardFeesList = [];
    let cardFeesConfigured = false;
    let cardHistory = [];
    let cardPollTimer = null;
    let cardPollCount = 0;
    let trialExpiryTimer = null;
    const revealedKeys = new Set();
    const revealedPurchases = new Set();

    const DEFAULT_CARD_TELCOS = ["VIETTEL", "VINAPHONE", "MOBIFONE", "ZING", "GATE", "GARENA"];
    const DEFAULT_CARD_AMOUNTS = [10000, 20000, 30000, 50000, 100000, 200000, 300000, 500000, 1000000];

    // Trạng thái modal gia hạn
    let activeRenewKey = null;
    let selectedRenewPlanId = "30d";

    function getRenewPlanById(planId) {
        return (CFG.RENEW_PLANS || []).find(p => p.id === planId) || (CFG.RENEW_PLANS || [])[0] || null;
    }

    function getPlanCoinCost(plan) {
        if (!plan) return 0;
        if (Number.isFinite(Number(plan.price_coin)) && Number(plan.price_coin) > 0) {
            return Number(plan.price_coin);
        }
        return API.vndToCoin(plan.price_vnd);
    }

    function buildClientQrUrl(amountVnd, orderCode) {
        return API.buildVietQrUrl(amountVnd, orderCode);
    }

    function updateWalletDisplay() {
        const nameEl = document.getElementById("userDisplayName");
        const emailEl = document.getElementById("userDisplayEmail");
        const balEl = document.getElementById("walletBalanceText");
        const avatarEl = document.getElementById("userAvatarImg");
        if (nameEl && currentUser) nameEl.textContent = currentUser.username || "Khách hàng";
        if (emailEl && currentUser) emailEl.textContent = currentUser.email || "";
        if (balEl && currentUser) balEl.textContent = API.formatCoin(currentUser.coin_balance || 0);
        if (avatarEl && currentUser) {
            if (currentUser.avatar_url && /^https:\/\//i.test(currentUser.avatar_url)) {
                avatarEl.src = currentUser.avatar_url;
                avatarEl.style.display = "block";
            } else {
                avatarEl.style.display = "none";
            }
        }
    }

    function switchTopupSubtab(subName) {
        const valid = subName === "card" ? "card" : "bank";
        document.querySelectorAll("[data-topup-subtab]").forEach(btn => {
            btn.classList.toggle("active", btn.dataset.topupSubtab === valid);
        });
        document.querySelectorAll(".topup-subpanel").forEach(sec => {
            sec.classList.toggle("active", sec.id === `subtab-${valid}`);
        });
        API.ScrollReveal?.observe(document.getElementById(`subtab-${valid}`) || document);
        if (valid === "card") {
            if (!cardFeesList.length) loadCardFees(false);
            refreshCardHistory();
        }
    }

    function syncSellerTabVisibility() {
        const sellerTabBtn = document.getElementById("sellerTabBtn");
        if (!sellerTabBtn) return;
        const isSeller = Boolean(currentUser && currentUser.is_seller === true);
        sellerTabBtn.style.display = isSeller ? "inline-flex" : "none";
        if (!isSeller) {
            const sellerPane = document.getElementById("tab-seller");
            if (sellerPane && sellerPane.classList.contains("active")) {
                switchPanelTab("keys");
            }
        }
    }

    function switchPanelTab(tabName) {
        const isSeller = Boolean(currentUser && currentUser.is_seller === true);
        const allowed = isSeller ? ["keys", "purchases", "topup", "history", "seller"] : ["keys", "purchases", "topup", "history"];
        const valid = allowed.includes(tabName) ? tabName : "keys";
        document.querySelectorAll("[data-panel-tab]").forEach(btn => {
            btn.classList.toggle("active", btn.dataset.panelTab === valid);
        });
        document.querySelectorAll(".tab-panel").forEach(sec => {
            sec.classList.toggle("active", sec.id === `tab-${valid}`);
        });
        API.ScrollReveal?.observe(document.getElementById(`tab-${valid}`) || document);
        if (valid === "seller" && isSeller) {
            refreshSellerListings();
        }
    }

    // ==================== TAB 1: TẢI PLUGIN & DANH SÁCH KEY ====================

    function hasActiveKey() {
        const now = Date.now();
        return userKeys.some(k => {
            if (k.is_lifetime || !k.expires_at) return true;
            const expMs = Date.parse(k.expires_at);
            return Number.isFinite(expMs) && expMs > now;
        });
    }

    function renderPluginDownloadCard() {
        const el = document.getElementById("pluginDownloadCard");
        if (!el) return;
        const p = CFG.PLUGIN || { name: "TovaCore", version: "1.2.4", mc_version: "Paper / Folia 26.3", filename: "TovaCore-v1.2.4.jar" };
        const canDownload = hasActiveKey();

        if (!canDownload) {
            el.innerHTML = `
                <section class="download-card locked">
                    <div class="download-card-top">
                        <div class="download-card-info">
                            <div class="download-icon-box">${API.icon("lock", "tova-ico-lg")}</div>
                            <div>
                                <h2>Tải Plugin ${API.escapeHtml(p.name)} v${API.escapeHtml(p.version)}</h2>
                                <div class="download-meta-row">
                                    <span>Mua hoặc gia hạn ít nhất 1 Key còn hạn để mở khóa tải tệp <code class="mono">${API.escapeHtml(p.filename)}</code>.</span>
                                </div>
                            </div>
                        </div>
                        <a href="./index.html#pricing" class="btn btn-primary btn-sm">Mua Key Ngay</a>
                    </div>
                </section>
            `;
            return;
        }

        const sizeText = Number(p.file_size || 0) > 0
            ? (Number(p.file_size) >= 1024 * 1024 ? (Number(p.file_size) / (1024 * 1024)).toFixed(2) + " MB" : (Number(p.file_size) / 1024).toFixed(1) + " KB")
            : "";
        const updatedText = p.uploaded_at ? `Cập nhật ${API.formatDateTimeVN(p.uploaded_at)}` : "";
        const changelogHtml = p.changelog
            ? `<div class="alert-box alert-warn" style="margin-top:14px; margin-bottom:0; white-space:pre-line;"><strong>${API.icon("sparkle")} Có gì mới ở v${API.escapeHtml(p.version)}:</strong>\n${API.escapeHtml(p.changelog)}</div>`
            : "";

        el.innerHTML = `
            <section class="download-card">
                <div class="download-card-top">
                    <div class="download-card-info">
                        <div class="download-icon-box">${API.icon("box", "tova-ico-lg")}</div>
                        <div>
                            <h2>Tải Plugin ${API.escapeHtml(p.name)} v${API.escapeHtml(p.version)}</h2>
                            <div class="download-meta-row">
                                <span class="plan-chip">${API.escapeHtml(p.mc_version)}</span>
                                <span class="mono">${API.escapeHtml(p.filename)}</span>
                                ${sizeText ? `<span>• ${API.escapeHtml(sizeText)}</span>` : ""}
                                ${updatedText ? `<span>• ${API.escapeHtml(updatedText)}</span>` : ""}
                            </div>
                        </div>
                    </div>
                    <button type="button" class="btn btn-primary btn-lg" id="panelDownloadPluginBtn">
                        ${API.icon("download")} Tải Plugin (.jar)
                    </button>
                </div>

                ${changelogHtml}

                <div class="download-steps">
                    <div class="download-step-item">
                        <strong>Bước 1 — Cài đặt JAR</strong>
                        Tải tệp <span class="mono">${API.escapeHtml(p.filename)}</span> và chép vào thư mục <span class="mono">plugins/</span> của server.
                    </div>
                    <div class="download-step-item">
                        <strong>Bước 2 — Tạo cấu hình</strong>
                        Khởi động server 1 lần để plugin tự tạo tệp <span class="mono">plugins/TovaCore/linekey.yml</span>.
                    </div>
                    <div class="download-step-item">
                        <strong>Bước 3 — Nhập Key</strong>
                        Bấm <b>Copy</b> mã Key bên dưới, dán vào <span class="mono">linekey.yml</span> rồi khởi động lại server.
                    </div>
                </div>
            </section>
        `;

        const btn = document.getElementById("panelDownloadPluginBtn");
        if (btn) {
            btn.addEventListener("click", () => API.downloadPlugin(btn));
        }
    }

    function renderKeys(skipAnimation = false) {
        renderPluginDownloadCard();
        const container = document.getElementById("keysContainer");
        const badge = document.getElementById("keyCountBadge");
        if (badge) badge.textContent = String(userKeys.length);
        if (!container) return;

        const alreadyRevealed = skipAnimation || Boolean(container.querySelector(".key-card.is-visible"));
        const cardRevealCls = alreadyRevealed ? "reveal-up is-visible" : "reveal-up";

        if (!userKeys.length) {
            container.innerHTML = `
                <div class="empty-state reveal-up">
                    <h3>Bạn chưa sở hữu mã Key TovaCore nào</h3>
                    <p>Chọn gói Key phù hợp để kích hoạt trọn bộ mô-đun TovaCore ngay lập tức.</p>
                    <a href="./index.html#pricing" class="btn btn-primary">Đi tới Cửa hàng chọn gói</a>
                </div>
            `;
            API.ScrollReveal?.observe(container);
            return;
        }

        container.innerHTML = `<div class="keys-grid">${userKeys.map((item, idx) => {
            const isRevealed = revealedKeys.has(item.license_key);
            const displayKey = isRevealed ? item.license_key : API.maskLicenseKey(item.license_key);
            const expiryDateText = item.is_lifetime ? "Vĩnh viễn" : API.formatDateTimeVN(item.expires_at);
            const remaining = API.formatRemainingVN(item.expires_at, item.is_lifetime);
            const isExpired = !item.is_lifetime && remaining.cls === "remaining-expired";

            const resetIpBtnHtml = `
                <button type="button" class="btn btn-outline btn-block" data-reset-ip="${API.escapeHtml(item.license_key)}" ${isExpired ? "disabled title=\"Key đã hết hạn, vui lòng gia hạn trước\"" : ""}>
                    ${API.icon("refresh")} Reset IP
                </button>
            `;

            const actionAreaHtml = item.is_lifetime
                ? `
                    <div class="key-actions-stack">
                        <div class="key-lifetime-badge">✦ Gói Vĩnh Viễn — Không cần gia hạn</div>
                        ${resetIpBtnHtml}
                    </div>
                `
                : `
                    <div class="key-actions-grid">
                        <button type="button" class="btn btn-primary btn-block" data-renew-key="${API.escapeHtml(item.license_key)}">Gia hạn Key</button>
                        ${resetIpBtnHtml}
                    </div>
                `;

            return `
                <article class="key-card ${cardRevealCls}" data-reveal-delay="${(idx % 3) * 70}">
                    <div class="key-card-top">
                        <div class="product-tag">${API.icon("flame")} ${API.escapeHtml(item.product || "TovaCore Plugin")}</div>
                        <span class="plan-chip">${API.escapeHtml(item.plan_name || "TovaCore")}</span>
                    </div>

                    <div class="key-secret-box">
                        <span class="key-code-text">${API.escapeHtml(displayKey)}</span>
                        <div class="key-code-actions">
                            <button type="button" class="btn btn-ghost btn-sm" data-toggle-key="${API.escapeHtml(item.license_key)}">
                                ${isRevealed ? "Ẩn" : "Hiện"}
                            </button>
                            <button type="button" class="btn btn-outline btn-sm" data-copy-key="${API.escapeHtml(item.license_key)}">
                                Copy
                            </button>
                        </div>
                    </div>

                    <div class="key-expiry-grid">
                        <div class="expiry-box">
                            <div class="expiry-label">Ngày hết hạn</div>
                            <div class="expiry-value mono">${API.escapeHtml(expiryDateText)}</div>
                        </div>
                        <div class="expiry-box">
                            <div class="expiry-label">Thời gian còn lại</div>
                            <div class="expiry-value ${remaining.cls}">${API.escapeHtml(remaining.text)}</div>
                        </div>
                    </div>

                    ${actionAreaHtml}
                </article>
            `;
        }).join("")}</div>`;

        container.querySelectorAll("[data-toggle-key]").forEach(btn => {
            btn.addEventListener("click", () => {
                const k = btn.dataset.toggleKey;
                if (revealedKeys.has(k)) revealedKeys.delete(k);
                else revealedKeys.add(k);
                renderKeys(true);
            });
        });

        container.querySelectorAll("[data-copy-key]").forEach(btn => {
            btn.addEventListener("click", () => {
                API.copyToClipboard(btn.dataset.copyKey, "Mã Key");
            });
        });

        container.querySelectorAll("[data-renew-key]").forEach(btn => {
            btn.addEventListener("click", () => {
                const found = userKeys.find(x => x.license_key === btn.dataset.renewKey);
                if (found) openRenewModal(found);
            });
        });

        container.querySelectorAll("[data-reset-ip]").forEach(btn => {
            btn.addEventListener("click", () => {
                const found = userKeys.find(x => x.license_key === btn.dataset.resetIp);
                if (found) openResetIpModal(found);
            });
        });
        API.ScrollReveal?.observe(container);
        scheduleTrialExpiryWatch();
    }

    // Tự động xóa thẻ Key Dùng Thử 7 Ngày khỏi giao diện NGAY TỨC THÌ khi đếm ngược chạm mốc hết hạn
    function scheduleTrialExpiryWatch() {
        if (trialExpiryTimer) {
            clearTimeout(trialExpiryTimer);
            trialExpiryTimer = null;
        }
        const now = Date.now();
        let soonestMs = null;
        for (const k of userKeys) {
            if (!k.is_trial || !k.expires_at) continue;
            const expMs = Date.parse(k.expires_at);
            if (!Number.isFinite(expMs)) continue;
            const rem = expMs - now;
            if (rem <= 0) {
                refreshPanelData();
                return;
            }
            if (soonestMs === null || rem < soonestMs) soonestMs = rem;
        }
        if (soonestMs !== null) {
            // Giới hạn tối đa 60 phút mỗi lần đặt timer để tránh tràn 32-bit setTimeout
            const waitMs = Math.min(soonestMs + 1000, 60 * 60 * 1000);
            trialExpiryTimer = setTimeout(() => refreshPanelData(), waitMs);
        }
    }

    // ==================== MODAL RESET IP / ĐỔI MÁY CHỦ ====================

    function closeResetIpModal() {
        const modal = document.getElementById("resetIpModal");
        if (modal) modal.classList.remove("open");
    }

    function openResetIpModal(keyItem) {
        const modal = document.getElementById("resetIpModal");
        const body = document.getElementById("resetIpModalBody");
        if (!modal || !body || !keyItem) return;

        body.innerHTML = `
            <div class="bank-info-list" style="margin-bottom: 14px;">
                <div class="bank-row">
                    <span class="bank-row-label">Key cần Reset IP</span>
                    <span class="bank-row-val mono" style="color:var(--gold);">${API.escapeHtml(API.maskLicenseKey(keyItem.license_key))}</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Gói sản phẩm</span>
                    <span class="bank-row-val">${API.escapeHtml(keyItem.plan_name || "TovaCore")}</span>
                </div>
            </div>

            <div class="alert-box alert-warn" style="margin-bottom: 14px;">
                ${API.icon("refresh")} <strong>Dùng khi server đổi IP hoặc chuyển VPS tránh DDoS:</strong>
                <br>• Xóa liên kết IP &amp; máy chủ cũ khỏi Key để gắn IP mới ngay lập tức.
                <br>• Sau khi bấm xác nhận, hãy <strong>khởi động lại server</strong> (hoặc chạy <code class="mono">/tovacore checkkey</code>).
                <br>• Giới hạn tối đa <strong>5 lần/giờ</strong> (cách nhau 60 giây) cho mỗi Key.
            </div>

            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
                <button type="button" class="btn btn-outline btn-block" id="btnCancelResetIp">Hủy</button>
                <button type="button" class="btn btn-primary btn-block" id="btnConfirmResetIp">
                    ${API.icon("refresh")} Xác nhận Reset IP
                </button>
            </div>
        `;

        document.getElementById("btnCancelResetIp")?.addEventListener("click", closeResetIpModal);
        const confirmBtn = document.getElementById("btnConfirmResetIp");
        if (confirmBtn) {
            confirmBtn.addEventListener("click", () => executeResetIp(keyItem.license_key, confirmBtn));
        }

        modal.classList.add("open");
    }

    async function executeResetIp(licenseKey, btn) {
        const origHtml = btn.innerHTML;
        btn.disabled = true;
        btn.textContent = "Đang Reset IP...";

        try {
            const res = await API.request("/keys/reset-ip", {
                method: "POST",
                body: { license_key: licenseKey }
            });

            if (!res.ok || !res.data?.success) {
                API.showToast(res.data?.message || "Không thể Reset IP lúc này!", "error");
                return;
            }

            closeResetIpModal();
            API.showToast(res.data.message || "Reset IP thành công! Hãy khởi động lại server trên IP mới.", "success");
        } catch (_) {
            API.showToast("Có lỗi xảy ra khi gửi yêu cầu Reset IP!", "error");
        } finally {
            if (document.body.contains(btn)) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
        }
    }

    // ==================== MODAL GIA HẠN KEY ====================

    function closeRenewModal() {
        const modal = document.getElementById("renewModal");
        if (modal) modal.classList.remove("open");
    }

    function openRenewModal(keyItem) {
        activeRenewKey = keyItem;
        if (!getRenewPlanById(selectedRenewPlanId)) {
            selectedRenewPlanId = (CFG.RENEW_PLANS[0] && CFG.RENEW_PLANS[0].id) || "30d";
        }
        renderRenewModalContent();
        document.getElementById("renewModal").classList.add("open");
    }

    function renderRenewModalContent() {
        if (!activeRenewKey || !currentUser) return;
        const body = document.getElementById("renewModalBody");
        const plan = getRenewPlanById(selectedRenewPlanId);
        if (!body || !plan) return;

        const costCoin = getPlanCoinCost(plan);
        const userCoins = Number(currentUser.coin_balance || 0);
        const hasEnough = userCoins >= costCoin;
        const shortfallCoin = Math.max(0, costCoin - userCoins);
        const rate = Number(CFG.COIN_RATE_VND || 1);
        const suggestedTopupVnd = Math.max(10000, Math.ceil((shortfallCoin * rate) / 1000) * 1000);
        const remaining = API.formatRemainingVN(activeRenewKey.expires_at, activeRenewKey.is_lifetime);

        const optionsHtml = (CFG.RENEW_PLANS || []).map(opt => {
            const optCoin = getPlanCoinCost(opt);
            const activeCls = opt.id === plan.id ? "selected" : "";
            return `
                <button type="button" class="renew-opt ${activeCls}" data-select-renew="${API.escapeHtml(opt.id)}">
                    <strong>${API.escapeHtml(opt.name)}</strong>
                    <span>${API.formatVnd(opt.price_vnd)} • ${API.formatCoin(optCoin)}</span>
                </button>
            `;
        }).join("");

        let coinBtnArea = "";
        if (hasEnough) {
            coinBtnArea = `
                <button type="button" class="btn btn-primary btn-block" id="btnConfirmRenewCoin">
                    Gia hạn ngay bằng Coin (${API.formatCoin(costCoin)})
                </button>
            `;
        } else {
            coinBtnArea = `
                <div class="alert-box alert-warn" style="margin-bottom: 10px;">
                    Số dư ví còn thiếu <strong>${API.formatCoin(shortfallCoin)}</strong> để chọn gói này.
                </div>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                    <button type="button" class="btn btn-outline btn-sm btn-block" id="btnRenewGoTopup">
                        Nạp thêm Coin
                    </button>
                    <button type="button" class="btn btn-primary btn-sm btn-block" id="btnRenewSwitchBank">
                        Gia hạn bằng Bank
                    </button>
                </div>
            `;
        }

        body.innerHTML = `
            <div class="bank-info-list" style="margin-bottom: 16px;">
                <div class="bank-row">
                    <span class="bank-row-label">Key cần gia hạn</span>
                    <span class="bank-row-val mono" style="color:var(--gold);">${API.escapeHtml(API.maskLicenseKey(activeRenewKey.license_key))}</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Hạn hiện tại</span>
                    <span class="bank-row-val">${API.escapeHtml(API.formatDateTimeVN(activeRenewKey.expires_at))} (${API.escapeHtml(remaining.text)})</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Số dư Ví Coin</span>
                    <span class="bank-row-val mono">${API.formatCoin(userCoins)}</span>
                </div>
            </div>

            <div style="font-size:13px; font-weight:700; color:var(--text-muted); margin-bottom:8px;">
                Chọn thời hạn muốn cộng thêm:
            </div>
            <div class="renew-option-grid">${optionsHtml}</div>

            <div class="pay-method-card">
                <div class="pay-method-head">
                    <h3>${API.icon("coin")} 1. Gia hạn bằng Ví Coin</h3>
                    <span class="plan-chip">${API.formatCoin(costCoin)}</span>
                </div>
                ${coinBtnArea}
            </div>

            <div class="pay-method-card" style="margin-bottom:0;">
                <div class="pay-method-head">
                    <h3>${API.icon("bank")} 2. Gia hạn nhanh bằng Bank (VietQR)</h3>
                    <span class="plan-chip">${API.formatVnd(plan.price_vnd)}</span>
                </div>
                <p style="font-size:12.5px; color:var(--text-muted); margin-bottom:10px;">
                    Không cần nạp Coin trước — chuyển khoản đúng mã VietQR để cộng hạn trực tiếp vào Key này.
                </p>
                <button type="button" class="btn btn-outline btn-block" id="btnConfirmRenewBank">
                    Tạo mã VietQR Gia Hạn (${API.formatVnd(plan.price_vnd)})
                </button>
            </div>
        `;

        body.querySelectorAll("[data-select-renew]").forEach(btn => {
            btn.addEventListener("click", () => {
                selectedRenewPlanId = btn.dataset.selectRenew;
                renderRenewModalContent();
            });
        });

        const coinBtn = document.getElementById("btnConfirmRenewCoin");
        if (coinBtn) {
            coinBtn.addEventListener("click", () => executeCoinRenew(activeRenewKey.license_key, plan, coinBtn));
        }
        const goTopupBtn = document.getElementById("btnRenewGoTopup");
        if (goTopupBtn) {
            goTopupBtn.addEventListener("click", () => {
                closeRenewModal();
                setTopupInputAmount(suggestedTopupVnd);
                switchPanelTab("topup");
            });
        }
        const switchBankBtn = document.getElementById("btnRenewSwitchBank");
        if (switchBankBtn) {
            switchBankBtn.addEventListener("click", () => executeDirectBankRenew(activeRenewKey.license_key, plan, switchBankBtn));
        }
        const bankBtn = document.getElementById("btnConfirmRenewBank");
        if (bankBtn) {
            bankBtn.addEventListener("click", () => executeDirectBankRenew(activeRenewKey.license_key, plan, bankBtn));
        }
    }

    async function executeCoinRenew(licenseKey, plan, btn) {
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = "Đang gia hạn...";

        try {
            const res = await API.request("/renew/coin", {
                method: "POST",
                body: { license_key: licenseKey, plan_id: plan.id }
            });

            if (!res.ok || !res.data?.success) {
                if (res.data?.code === "INSUFFICIENT_COINS" && currentUser) {
                    currentUser.coin_balance = Number(res.data.current_coin ?? currentUser.coin_balance);
                    updateWalletDisplay();
                    renderRenewModalContent();
                }
                API.showToast(res.data?.message || "Gia hạn bằng Coin thất bại!", "error");
                return;
            }

            currentUser.coin_balance = Number(res.data.coin_balance ?? currentUser.coin_balance);
            updateWalletDisplay();
            closeRenewModal();
            API.showToast(res.data.message || `Gia hạn ${plan.name} thành công!`, "success");
            await refreshPanelData();
        } catch (_) {
            API.showToast("Có lỗi xảy ra khi gia hạn bằng Coin!", "error");
        } finally {
            if (document.body.contains(btn)) {
                btn.disabled = false;
                btn.textContent = orig;
            }
        }
    }

    async function executeDirectBankRenew(licenseKey, plan, btn) {
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = "Đang tạo mã VietQR...";

        try {
            const res = await API.request("/orders/bank", {
                method: "POST",
                body: {
                    order_type: "DIRECT_RENEW",
                    plan_id: plan.id,
                    license_key: licenseKey
                }
            });

            if (!res.ok || !res.data?.success || !res.data.order) {
                API.showToast(res.data?.message || "Không thể tạo đơn VietQR gia hạn!", "error");
                return;
            }

            closeRenewModal();
            API.QrModal.open(res.data.order, async (_order, newBal) => {
                if (currentUser && Number.isFinite(Number(newBal))) {
                    currentUser.coin_balance = Number(newBal);
                    updateWalletDisplay();
                }
                await refreshPanelData();
            });
        } catch (_) {
            API.showToast("Có lỗi xảy ra khi tạo đơn VietQR gia hạn!", "error");
        } finally {
            if (document.body.contains(btn)) {
                btn.disabled = false;
                btn.textContent = orig;
            }
        }
    }

    // ==================== TAB 2: NẠP COIN VIETQR ====================

    function updateTopupPreview() {
        const input = document.getElementById("topupAmountInput");
        const preview = document.getElementById("topupCoinPreview");
        if (!input || !preview) return;
        const amount = Math.max(0, Math.floor(Number(input.value || 0)));
        preview.textContent = API.formatCoin(API.vndToCoin(amount));

        document.querySelectorAll("[data-topup-preset]").forEach(btn => {
            btn.classList.toggle("selected", Number(btn.dataset.topupPreset) === amount);
        });
    }

    function setTopupInputAmount(amountVnd) {
        const input = document.getElementById("topupAmountInput");
        if (!input) return;
        const clean = Math.max(10000, Math.min(50000000, Math.ceil(Number(amountVnd || 100000) / 1000) * 1000));
        input.value = String(clean);
        updateTopupPreview();
    }

    function renderTopupPresets() {
        const grid = document.getElementById("topupPresetsGrid");
        const desc = document.getElementById("topupRateDesc");
        const rate = Number(CFG.COIN_RATE_VND || 1);
        if (desc) {
            desc.innerHTML = publicConfig?.payos_configured
                ? `Tỷ lệ quy đổi: <strong>1 Coin = ${rate.toLocaleString("vi-VN")} VNĐ</strong>. Quét mã VietQR qua cổng tự động <strong>payOS</strong> — Coin cộng thẳng vào ví sau 3–10 giây!`
                : `Tỷ lệ quy đổi: <strong>1 Coin = ${rate.toLocaleString("vi-VN")} VNĐ</strong>. Quét mã VietQR chuyển đúng nội dung để hệ thống tự động cộng Coin.`;
        }
        if (!grid) return;
        const presets = CFG.TOPUP_PRESETS || [50000, 100000, 200000, 500000];
        grid.innerHTML = presets.map(v => `
            <button type="button" class="preset-amount-btn" data-topup-preset="${v}">
                <strong>${API.formatVnd(v)}</strong>
                <span>Nhận ngay ${API.formatCoin(API.vndToCoin(v))}</span>
            </button>
        `).join("");

        grid.querySelectorAll("[data-topup-preset]").forEach(btn => {
            btn.addEventListener("click", () => setTopupInputAmount(Number(btn.dataset.topupPreset)));
        });
        updateTopupPreview();
    }

    // ==================== TAB 2B: NẠP THẺ CÀO TỰ ĐỘNG CARD2K ====================

    function stopCardPolling() {
        if (cardPollTimer) {
            clearInterval(cardPollTimer);
            cardPollTimer = null;
        }
    }

    function updateCardPollHint() {
        const hint = document.getElementById("cardPollHint");
        if (!hint) return;
        const pendingCnt = cardHistory.filter(c => c.status === "PENDING").length;
        if (pendingCnt > 0 && cardPollTimer) {
            const maxAttempts = Number(CFG.CARD_POLL_MAX_ATTEMPTS || 10);
            hint.textContent = `Đang tự động theo dõi ${pendingCnt} thẻ chờ duyệt (lần ${cardPollCount}/${maxAttempts}, mỗi 12 giây)...`;
        } else if (pendingCnt > 0) {
            hint.textContent = `Có ${pendingCnt} thẻ đang chờ duyệt — bấm "Kiểm tra" hoặc "Làm mới" để cập nhật.`;
        } else {
            hint.textContent = "Tự động kiểm tra mỗi 12 giây khi có thẻ đang chờ duyệt.";
        }
    }

    function ensureCardPolling(resetCount = false) {
        if (resetCount) cardPollCount = 0;
        const hasPending = cardHistory.some(c => c.status === "PENDING");
        const maxAttempts = Number(CFG.CARD_POLL_MAX_ATTEMPTS || 10);
        const intervalMs = Math.max(5000, Number(CFG.CARD_POLL_INTERVAL_MS || 12000));

        if (!hasPending) {
            stopCardPolling();
            updateCardPollHint();
            return;
        }
        if (cardPollTimer || cardPollCount >= maxAttempts) {
            updateCardPollHint();
            return;
        }

        cardPollTimer = setInterval(async () => {
            cardPollCount++;
            try {
                const [histRes, me] = await Promise.all([
                    API.request("/api/card/history", { silentAuthCheck: true }),
                    API.getMe()
                ]);
                const prevBalance = Number(currentUser?.coin_balance || 0);
                if (me) {
                    currentUser = me;
                    updateWalletDisplay();
                    if (Number(me.coin_balance || 0) > prevBalance) {
                        API.showToast(`Số dư ví đã tăng thêm ${API.formatCoin(Number(me.coin_balance) - prevBalance)}!`, "success");
                    }
                }
                if (histRes.ok && histRes.data?.success) {
                    cardHistory = Array.isArray(histRes.data.cards) ? histRes.data.cards : [];
                    renderCardHistory();
                }
            } catch (_) {}

            const stillPending = cardHistory.some(c => c.status === "PENDING");
            if (!stillPending || cardPollCount >= maxAttempts) {
                stopCardPolling();
            }
            updateCardPollHint();
        }, intervalMs);

        updateCardPollHint();
    }

    function getSelectedCardFeeEntry() {
        const telco = document.getElementById("cardTelcoSelect")?.value || "";
        const amount = Number(document.getElementById("cardAmountSelect")?.value || 0);
        return cardFeesList.find(f => f.telco === telco && Number(f.value) === amount) || null;
    }

    function updateCardReceivePreview() {
        const amount = Number(document.getElementById("cardAmountSelect")?.value || 0);
        const entry = getSelectedCardFeeEntry();
        const discountEl = document.getElementById("cardDiscountText");
        const penaltyEl = document.getElementById("cardPenaltyRowText");
        const penaltyBannerEl = document.getElementById("cardPenaltyPercentText");
        const receiveEl = document.getElementById("cardReceivePreview");

        if (entry) {
            const disc = Number(entry.fees || 0);
            const pen = Number(entry.penalty || 50);
            const receiveCoin = Number(entry.receive_coin ?? API.vndToCoin(Math.floor(amount * (100 - disc) / 100)));
            if (discountEl) discountEl.textContent = `${disc}%`;
            if (penaltyEl) penaltyEl.textContent = `${pen}%`;
            if (penaltyBannerEl) penaltyBannerEl.textContent = String(pen);
            if (receiveEl) receiveEl.textContent = `+${API.formatCoin(receiveCoin)}`;
        } else {
            if (discountEl) discountEl.textContent = cardFeesConfigured ? "Đang cập nhật" : "Chưa cấu hình";
            if (penaltyEl) penaltyEl.textContent = "50%";
            if (penaltyBannerEl) penaltyBannerEl.textContent = "50";
            if (receiveEl) receiveEl.textContent = amount > 0 ? `~${API.formatCoin(API.vndToCoin(amount))}` : "+0 Coin";
        }
    }

    function populateCardAmountsForTelco(telco) {
        const amountSelect = document.getElementById("cardAmountSelect");
        if (!amountSelect) return;
        const prevVal = Number(amountSelect.value || 50000);
        const rows = cardFeesList
            .filter(f => f.telco === telco)
            .sort((a, b) => Number(a.value) - Number(b.value));

        if (rows.length) {
            amountSelect.innerHTML = rows.map(r => {
                const label = `${API.formatVnd(r.value)} (CK ${r.fees}% • Nhận +${API.formatCoin(r.receive_coin)})`;
                return `<option value="${Number(r.value)}">${API.escapeHtml(label)}</option>`;
            }).join("");
            if (rows.some(r => Number(r.value) === prevVal)) {
                amountSelect.value = String(prevVal);
            }
        } else {
            amountSelect.innerHTML = DEFAULT_CARD_AMOUNTS.map(v =>
                `<option value="${v}">${API.escapeHtml(API.formatVnd(v))}</option>`
            ).join("");
            if (DEFAULT_CARD_AMOUNTS.includes(prevVal)) amountSelect.value = String(prevVal);
        }
        updateCardReceivePreview();
    }

    function populateCardTelcos(telcos) {
        const select = document.getElementById("cardTelcoSelect");
        const pills = document.getElementById("cardTelcoPills");
        if (!select) return;

        const list = (Array.isArray(telcos) && telcos.length) ? telcos : DEFAULT_CARD_TELCOS;
        const prev = select.value;
        select.innerHTML = list.map(t => `<option value="${API.escapeHtml(t)}">${API.escapeHtml(t)}</option>`).join("");
        const activeTelco = list.includes(prev) ? prev : list[0];
        select.value = activeTelco;

        if (pills) {
            pills.innerHTML = list.map(t => `
                <button type="button" class="telco-pill ${t === activeTelco ? "active" : ""}" data-select-telco="${API.escapeHtml(t)}">
                    ${API.escapeHtml(t)}
                </button>
            `).join("");
            pills.querySelectorAll("[data-select-telco]").forEach(btn => {
                btn.addEventListener("click", () => {
                    const chosen = btn.dataset.selectTelco;
                    select.value = chosen;
                    pills.querySelectorAll(".telco-pill").forEach(b => b.classList.toggle("active", b.dataset.selectTelco === chosen));
                    populateCardAmountsForTelco(chosen);
                });
            });
        }
        populateCardAmountsForTelco(activeTelco);
    }

    async function loadCardFees(forceRefresh = false) {
        const errBox = document.getElementById("cardFeeErrorBox");
        const reloadBtn = document.getElementById("reloadCardFeesBtn");
        let origText = "";
        if (reloadBtn) {
            origText = reloadBtn.textContent;
            reloadBtn.disabled = true;
            reloadBtn.textContent = "Đang tải...";
        }

        try {
            const res = await API.request(forceRefresh ? "/api/card/fees?refresh=1" : "/api/card/fees", { silentAuthCheck: true });
            if (res.ok && res.data?.success && res.data.configured) {
                cardFeesConfigured = true;
                cardFeesList = Array.isArray(res.data.fees) ? res.data.fees : [];
                if (errBox) errBox.style.display = "none";
                populateCardTelcos(res.data.telcos);
            } else {
                cardFeesConfigured = false;
                cardFeesList = [];
                if (errBox) {
                    errBox.textContent = res.data?.message || "Cổng nạp thẻ Card2K tạm chưa sẵn sàng.";
                    errBox.style.display = "block";
                }
                populateCardTelcos(DEFAULT_CARD_TELCOS);
            }
        } catch (_) {
            cardFeesConfigured = false;
            if (errBox) {
                errBox.textContent = "Không tải được bảng phí thẻ cào, vui lòng thử lại!";
                errBox.style.display = "block";
            }
            populateCardTelcos(DEFAULT_CARD_TELCOS);
        } finally {
            if (reloadBtn && document.body.contains(reloadBtn)) {
                reloadBtn.disabled = false;
                reloadBtn.textContent = origText;
            }
        }
    }

    function cardStatusBadgeHtml(status) {
        if (status === "SUCCESS") return `<span class="card-status-badge card-status-success">Thành công</span>`;
        if (status === "WRONG_AMOUNT") return `<span class="card-status-badge card-status-wrong">Sai mệnh giá</span>`;
        if (status === "PENDING") return `<span class="card-status-badge card-status-pending">Chờ duyệt</span>`;
        return `<span class="card-status-badge card-status-failed">Thất bại</span>`;
    }

    function renderCardHistory() {
        const container = document.getElementById("cardHistoryContainer");
        if (!container) return;

        if (!cardHistory.length) {
            container.innerHTML = `<div class="empty-state" style="padding:26px;"><p style="margin:0;">Chưa có giao dịch nạp thẻ cào nào.</p></div>`;
            updateCardPollHint();
            return;
        }

        container.innerHTML = `<div class="history-list">${cardHistory.map(c => {
            const isPending = c.status === "PENDING";
            const coinHtml = Number(c.credited_coins || 0) > 0
                ? `<span class="history-delta-pos mono">+${API.formatCoin(c.credited_coins)}</span>`
                : `<span class="mono" style="color:var(--text-dim);">0 Coin</span>`;
            return `
                <div class="history-item">
                    <div style="min-width: 190px; flex: 1;">
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-weight:700; font-size:14px;">
                            <span>${API.escapeHtml(c.telco)}</span>
                            <span class="mono" style="color:var(--gold);">${API.formatVnd(c.declared_value)}</span>
                            ${cardStatusBadgeHtml(c.status)}
                        </div>
                        <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">
                            Serial: <span class="mono">${API.escapeHtml(c.serial)}</span> • ${API.escapeHtml(API.formatDateTimeVN(c.created_at))}
                        </div>
                        ${c.message ? `<div style="font-size:11.5px; color:var(--text-dim); margin-top:2px;">${API.escapeHtml(c.message)}</div>` : ""}
                    </div>
                    <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                        ${coinHtml}
                        ${isPending ? `<button type="button" class="btn btn-outline btn-sm" data-check-card="${API.escapeHtml(c.request_id)}">Kiểm tra</button>` : ""}
                    </div>
                </div>
            `;
        }).join("")}</div>`;

        container.querySelectorAll("[data-check-card]").forEach(btn => {
            btn.addEventListener("click", () => checkPendingCard(btn.dataset.checkCard, btn));
        });
        updateCardPollHint();
    }

    async function refreshCardHistory() {
        try {
            const res = await API.request("/api/card/history", { silentAuthCheck: true });
            if (res.ok && res.data?.success) {
                cardHistory = Array.isArray(res.data.cards) ? res.data.cards : [];
                renderCardHistory();
                ensureCardPolling(false);
            }
        } catch (_) {}
    }

    async function checkPendingCard(requestId, btn) {
        const origText = btn ? btn.textContent : "";
        if (btn) {
            btn.disabled = true;
            btn.textContent = "Đang tra...";
        }
        try {
            const res = await API.request(`/api/card/check/${encodeURIComponent(requestId)}`, {
                method: "POST"
            });
            if (!res.ok || !res.data?.success) {
                API.showToast(res.data?.message || "Không kiểm tra được trạng thái thẻ lúc này!", "error");
                return;
            }
            if (currentUser && Number.isFinite(Number(res.data.coin_balance))) {
                currentUser.coin_balance = Number(res.data.coin_balance);
                updateWalletDisplay();
            }
            const st = res.data.status;
            if (st === "SUCCESS" || st === "WRONG_AMOUNT") {
                API.showToast(res.data.message || `Thẻ duyệt thành công (+${API.formatCoin(res.data.credited_coins)})!`, "success");
            } else if (st === "PENDING") {
                API.showToast(res.data.message || "Thẻ vẫn đang chờ duyệt, vui lòng đợi thêm!", "info");
            } else {
                API.showToast(res.data.message || "Thẻ không hợp lệ hoặc bị từ chối!", "error");
            }
            await refreshCardHistory();
            await refreshPanelData();
        } catch (_) {
            API.showToast("Có lỗi khi kiểm tra thẻ cào!", "error");
        } finally {
            if (btn && document.body.contains(btn)) {
                btn.disabled = false;
                btn.textContent = origText;
            }
        }
    }

    // ==================== TAB 1B: ĐÃ MUA (ACC PREMIUM / CUSTOM PACK) ====================

    function renderPurchases() {
        const container = document.getElementById("purchasesContainer");
        const badge = document.getElementById("purchasesCountBadge");
        const totalCount = userPurchases.length + userBoostOrders.length;
        if (badge) badge.textContent = String(totalCount);
        if (!container) return;

        if (!totalCount) {
            container.innerHTML = `
                <div class="empty-state reveal-up is-visible">
                    <h3>Bạn chưa mua Acc Premium, Custom Pack hay Boost Discord nào</h3>
                    <p>Mọi sản phẩm &amp; đơn Boost Server Discord bạn đã thanh toán sẽ hiển thị tại đây.</p>
                    <a href="./index.html#acc-premium" class="btn btn-primary">Xem sản phẩm trên TovaStore</a>
                </div>
            `;
            return;
        }

        const boostCardsHtml = userBoostOrders.map(bo => {
            const st = String(bo.boost_status || "WAITING_LINK");
            let statusChip = `<span class="card-status-badge card-status-wrong">Chờ bạn gửi link Discord</span>`;
            if (st === "PROCESSING") statusChip = `<span class="card-status-badge card-status-pending">Đang tiến hành Boost</span>`;
            if (st === "COMPLETED") statusChip = `<span class="card-status-badge card-status-success">Đã Boost hoàn tất</span>`;

            let bodyHtml = "";
            if (st === "WAITING_LINK") {
                bodyHtml = API.renderBoostLinkFormHtml(bo, `panelBoost_${bo.id}`);
            } else {
                bodyHtml = `
                    <div class="key-secret-box" style="margin-bottom:12px;">
                        <div style="min-width:0;">
                            <div class="expiry-label" style="margin-bottom:2px;">Link Server Discord đã gửi</div>
                            <a href="${API.escapeHtml(bo.discord_invite_url || "#")}" target="_blank" rel="noopener noreferrer" class="key-code-text" style="color:var(--orange); text-decoration:underline; word-break:break-all;">
                                ${API.escapeHtml(bo.discord_invite_url || "—")}
                            </a>
                            ${bo.buyer_note ? `<div style="font-size:11.5px; color:var(--text-muted); margin-top:4px;">Ghi chú: ${API.escapeHtml(bo.buyer_note)}</div>` : ""}
                        </div>
                    </div>
                    ${st === "COMPLETED"
                        ? `<div class="alert-box alert-success" style="margin-bottom:12px;">Server của bạn đã được Boost hoàn tất lúc <strong>${API.escapeHtml(API.formatDateTimeVN(bo.approved_at))}</strong>!</div>`
                        : `<div class="alert-box alert-warn" style="margin-bottom:12px;">Yêu cầu Boost đã được gửi về Discord — vui lòng đợi Admin/Seller hoàn tất &amp; bấm duyệt!</div>`
                    }
                `;
            }

            return `
                <article class="key-card reveal-up is-visible">
                    <div class="key-card-top">
                        <div class="product-tag">${API.icon("rocket")} ${API.escapeHtml(bo.package_title || "Boost Server Discord")}</div>
                        ${statusChip}
                    </div>
                    ${bodyHtml}
                    <div class="key-expiry-grid">
                        <div class="expiry-box">
                            <div class="expiry-label">Gói Boost</div>
                            <div class="expiry-value">${Number(bo.boost_count || 14)} Boost • ${API.escapeHtml(bo.duration_label || "1 Tháng")}</div>
                        </div>
                        <div class="expiry-box">
                            <div class="expiry-label">Đã thanh toán</div>
                            <div class="expiry-value">${API.formatVnd(bo.amount_vnd)}</div>
                        </div>
                    </div>
                </article>
            `;
        }).join("");

        const itemCardsHtml = userPurchases.map(item => {
            const isRevealed = revealedPurchases.has(item.id);
            const isAcc = item.category === "ACC_PREMIUM";
            const badgeText = isAcc ? "ACC PREMIUM" : "CUSTOM PACK";

            let secretBlockHtml = "";
            let actionFooterHtml = "";
            if (isAcc) {
                const emailText = isRevealed ? (item.account_email || "") : "••••••••@••••.com";
                const passText = isRevealed ? (item.account_password || "") : "••••••••••••";
                secretBlockHtml = `
                    <div class="purchase-secret-stack">
                        <div class="key-secret-box">
                            <div style="min-width:0;">
                                <div class="expiry-label" style="margin-bottom:2px;">Gmail Acc</div>
                                <span class="key-code-text">${API.escapeHtml(emailText)}</span>
                            </div>
                            <button type="button" class="btn btn-outline btn-sm" data-copy-p-email="${Number(item.id)}">Copy</button>
                        </div>
                        <div class="key-secret-box">
                            <div style="min-width:0;">
                                <div class="expiry-label" style="margin-bottom:2px;">Mật khẩu</div>
                                <span class="key-code-text">${API.escapeHtml(passText)}</span>
                            </div>
                            <button type="button" class="btn btn-primary btn-sm" data-copy-p-pass="${Number(item.id)}">Copy</button>
                        </div>
                    </div>
                `;
                actionFooterHtml = `
                    <button type="button" class="btn btn-outline btn-block" data-toggle-purchase="${Number(item.id)}">
                        ${isRevealed ? "Ẩn thông tin đăng nhập" : "Hiện đầy đủ Gmail & Mật khẩu"}
                    </button>
                `;
            } else if (item.has_file) {
                secretBlockHtml = `
                    <div class="key-secret-box">
                        <div style="min-width:0;">
                            <div class="expiry-label" style="margin-bottom:2px;">Tệp Custom Pack</div>
                            <span class="key-code-text">${API.escapeHtml(item.pack_filename || "CustomPack.zip")}</span>
                            <div style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">Dung lượng: ${API.formatBytes(item.pack_file_size)}</div>
                        </div>
                    </div>
                `;
                actionFooterHtml = `
                    <button type="button" class="btn btn-primary btn-block" data-download-p-pack="${Number(item.id)}">
                        ${API.icon("download")} Tải xuống tệp Custom Pack
                    </button>
                `;
            } else {
                const contentText = isRevealed ? (item.delivery_content || "") : "••••••••••••••••••••";
                secretBlockHtml = `
                    <div class="key-secret-box">
                        <div style="min-width:0;">
                            <div class="expiry-label" style="margin-bottom:2px;">Nội dung / Link tải</div>
                            <span class="key-code-text">${API.escapeHtml(contentText)}</span>
                        </div>
                        <button type="button" class="btn btn-primary btn-sm" data-copy-p-pack="${Number(item.id)}">Copy</button>
                    </div>
                `;
                actionFooterHtml = `
                    <button type="button" class="btn btn-outline btn-block" data-toggle-purchase="${Number(item.id)}">
                        ${isRevealed ? "Ẩn nội dung" : "Hiện nội dung Custom Pack"}
                    </button>
                `;
            }

            return `
                <article class="key-card reveal-up is-visible">
                    <div class="key-card-top">
                        <div class="product-tag">${API.icon(isAcc ? "crown" : "box")} ${API.escapeHtml(item.title || badgeText)}</div>
                        <span class="plan-chip">${badgeText}</span>
                    </div>
                    ${secretBlockHtml}
                    <div class="key-expiry-grid">
                        <div class="expiry-box">
                            <div class="expiry-label">Ngày mua</div>
                            <div class="expiry-value mono">${API.escapeHtml(API.formatDateTimeVN(item.sold_at))}</div>
                        </div>
                        <div class="expiry-box">
                            <div class="expiry-label">Giá đã thanh toán</div>
                            <div class="expiry-value">${API.formatVnd(item.price_vnd)}</div>
                        </div>
                    </div>
                    ${actionFooterHtml}
                </article>
            `;
        }).join("");

        container.innerHTML = `<div class="keys-grid">${boostCardsHtml}${itemCardsHtml}</div>`;

        userBoostOrders.forEach(bo => {
            if (bo.boost_status === "WAITING_LINK") {
                API.bindBoostLinkForm(bo, `panelBoost_${bo.id}`, async () => {
                    await refreshPanelData();
                });
            }
        });

        container.querySelectorAll("[data-toggle-purchase]").forEach(btn => {
            btn.addEventListener("click", () => {
                const id = Number(btn.dataset.togglePurchase);
                if (revealedPurchases.has(id)) revealedPurchases.delete(id);
                else revealedPurchases.add(id);
                renderPurchases();
            });
        });
        container.querySelectorAll("[data-copy-p-email]").forEach(btn => {
            btn.addEventListener("click", () => {
                const it = userPurchases.find(x => Number(x.id) === Number(btn.dataset.copyPEmail));
                if (it) API.copyToClipboard(it.account_email || "", "Gmail Acc Premium");
            });
        });
        container.querySelectorAll("[data-copy-p-pass]").forEach(btn => {
            btn.addEventListener("click", () => {
                const it = userPurchases.find(x => Number(x.id) === Number(btn.dataset.copyPPass));
                if (it) API.copyToClipboard(it.account_password || "", "Mật khẩu Acc Premium");
            });
        });
        container.querySelectorAll("[data-copy-p-pack]").forEach(btn => {
            btn.addEventListener("click", () => {
                const it = userPurchases.find(x => Number(x.id) === Number(btn.dataset.copyPPack));
                if (it) API.copyToClipboard(it.delivery_content || "", "Nội dung Custom Pack");
            });
        });
        container.querySelectorAll("[data-download-p-pack]").forEach(btn => {
            btn.addEventListener("click", () => {
                API.downloadPack(Number(btn.dataset.downloadPPack), btn);
            });
        });
    }

    // ==================== TAB 4: SELLER WIZARD & QUẢN LÝ BÀI ĐĂNG ====================

    function setSelectedPackFile(file) {
        const dz = document.getElementById("sellerPackDropzone");
        const emptyEl = document.getElementById("sellerPackDropEmpty");
        const selBox = document.getElementById("sellerPackSelectedBox");
        const nameEl = document.getElementById("sellerPackFileName");
        const sizeEl = document.getElementById("sellerPackFileSize");
        const fileInp = document.getElementById("sellerPackFile");

        if (!file) {
            selectedPackFile = null;
            if (fileInp) fileInp.value = "";
            if (dz) dz.classList.remove("has-file");
            if (emptyEl) emptyEl.style.display = "flex";
            if (selBox) selBox.style.display = "none";
            updateSellerWizardVisibility();
            return;
        }
        if (file.size <= 0) {
            API.showToast("Tệp rỗng, vui lòng chọn tệp Custom Pack hợp lệ!", "error");
            return;
        }
        if (file.size > PACK_MAX_BYTES) {
            API.showToast("Tệp vượt quá giới hạn 35 MB! Vui lòng nén nhỏ lại rồi thử lại.", "error");
            return;
        }
        selectedPackFile = file;
        if (dz) dz.classList.add("has-file");
        if (emptyEl) emptyEl.style.display = "none";
        if (selBox) selBox.style.display = "flex";
        if (nameEl) nameEl.textContent = file.name;
        if (sizeEl) sizeEl.textContent = `${API.formatBytes(file.size)} • Sẵn sàng tải lên`;
        updateSellerWizardVisibility();
    }

    function setPackUploadProgress(visible, pct, text) {
        const wrap = document.getElementById("sellerPackProgressWrap");
        const bar = document.getElementById("sellerPackProgressBar");
        const txt = document.getElementById("sellerPackProgressText");
        if (wrap) wrap.style.display = visible ? "block" : "none";
        if (bar) bar.style.width = `${Math.max(0, Math.min(100, Math.round(pct)))}%`;
        if (txt && text !== undefined) txt.textContent = text;
    }

    async function computeFileSha256Hex(file) {
        try {
            if (!window.crypto || !window.crypto.subtle) return null;
            const buf = await file.arrayBuffer();
            const hashBuf = await window.crypto.subtle.digest("SHA-256", buf);
            return Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, "0")).join("");
        } catch (_) {
            return null;
        }
    }

    async function uploadCustomPackFile(file) {
        const totalChunks = Math.ceil(file.size / PACK_CHUNK_SIZE);
        setPackUploadProgress(true, 3, `Đang khởi tạo tải tệp (${totalChunks} mảnh)...`);

        const sha256 = await computeFileSha256Hex(file);
        const initRes = await API.request("/api/seller/pack/init", {
            method: "POST",
            body: {
                filename: file.name,
                mime_type: file.type || "application/octet-stream",
                file_size: file.size,
                total_chunks: totalChunks,
                sha256
            }
        });
        if (!initRes.ok || !initRes.data?.success || !initRes.data.file_id) {
            throw new Error(initRes.data?.message || "Không thể khởi tạo phiên upload tệp Custom Pack!");
        }

        const fileId = Number(initRes.data.file_id);
        const token = API.getStoredToken();
        const base = API.apiBase();

        for (let i = 0; i < totalChunks; i++) {
            const start = i * PACK_CHUNK_SIZE;
            const end = Math.min(file.size, start + PACK_CHUNK_SIZE);
            const slice = file.slice(start, end);
            const pct = Math.round(((i + 0.5) / totalChunks) * 90);
            setPackUploadProgress(true, pct, `Đang tải lên mảnh ${i + 1}/${totalChunks} (${pct}%)...`);

            const hdrs = { "Content-Type": "application/octet-stream" };
            if (token) hdrs["Authorization"] = `Bearer ${token}`;

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 30000);
            let resp;
            try {
                resp = await fetch(`${base}/api/seller/pack/chunk?file_id=${fileId}&index=${i}`, {
                    method: "POST",
                    credentials: "include",
                    headers: hdrs,
                    body: slice,
                    signal: controller.signal
                });
            } finally {
                clearTimeout(timer);
            }

            const rawText = await resp.text();
            let parsed = null;
            try { parsed = JSON.parse(rawText); } catch (_) {}
            if (!resp.ok || !parsed?.success) {
                throw new Error(parsed?.message || `Lỗi khi tải mảnh ${i + 1}/${totalChunks}!`);
            }
        }

        setPackUploadProgress(true, 96, "Đã upload xong tệp, đang đăng bán lên TovaStore...");
        return fileId;
    }

    function getSellerAccDrafts() {
        const rows = [];
        document.querySelectorAll("#sellerAccRowsContainer .acc-entry-card").forEach(card => {
            const em = card.querySelector("[data-acc-email]")?.value || "";
            const pw = card.querySelector("[data-acc-pass]")?.value || "";
            rows.push({ account_email: em, account_password: pw });
        });
        return rows;
    }

    function renderSellerAccRows(targetQty, resetAll = false) {
        const cont = document.getElementById("sellerAccRowsContainer");
        const qtyInp = document.getElementById("sellerAccQty");
        if (!cont) return;
        const qty = Math.max(1, Math.min(50, Math.floor(Number(targetQty || 1))));
        if (qtyInp && Number(qtyInp.value) !== qty) qtyInp.value = String(qty);

        const prev = resetAll ? [] : getSellerAccDrafts();
        const cards = [];
        for (let i = 0; i < qty; i++) {
            const emVal = prev[i]?.account_email || "";
            const pwVal = prev[i]?.account_password || "";
            cards.push(`
                <div class="acc-entry-card" data-acc-idx="${i}">
                    <div class="acc-entry-title">Acc Premium #${i + 1}</div>
                    <div class="acc-entry-grid">
                        <div class="form-group" style="margin-bottom:0;">
                            <label>Gmail Acc #${i + 1} <span style="color:#DC2626;">*</span></label>
                            <input type="email" class="form-input mono" data-acc-email="${i}" value="${API.escapeHtml(emVal)}" placeholder="acc${i + 1}@gmail.com" autocomplete="off">
                        </div>
                        <div class="form-group" style="margin-bottom:0;">
                            <label>Mật khẩu Acc #${i + 1} <span style="color:#DC2626;">*</span></label>
                            <input type="password" class="form-input mono" data-acc-pass="${i}" value="${API.escapeHtml(pwVal)}" placeholder="Nhập mật khẩu..." autocomplete="new-password">
                        </div>
                    </div>
                </div>
            `);
        }
        cont.innerHTML = cards.join("");
        cont.querySelectorAll("input").forEach(inp => {
            inp.addEventListener("input", updateSellerWizardVisibility);
        });
        updateSellerWizardVisibility();
    }

    function updateSellerWizardVisibility() {
        const step2Acc = document.getElementById("sellerStep2Acc");
        const step2Pack = document.getElementById("sellerStep2Pack");
        const step2Boost = document.getElementById("sellerStep2Boost");
        const step3Price = document.getElementById("sellerStep3Price");

        document.querySelectorAll("[data-seller-cat]").forEach(btn => {
            btn.classList.toggle("active", btn.dataset.sellerCat === selectedSellerCategory);
        });

        if (step2Acc) step2Acc.style.display = selectedSellerCategory === "ACC_PREMIUM" ? "block" : "none";
        if (step2Pack) step2Pack.style.display = selectedSellerCategory === "CUSTOM_PACK" ? "block" : "none";
        if (step2Boost) step2Boost.style.display = selectedSellerCategory === "DISCORD_BOOST" ? "block" : "none";

        let step2Ready = false;
        if (selectedSellerCategory === "ACC_PREMIUM") {
            const drafts = getSellerAccDrafts();
            step2Ready = drafts.length >= 1 && drafts.every(a => {
                const em = String(a.account_email || "").trim();
                const pw = String(a.account_password || "").trim();
                return em.includes("@") && em.length >= 5 && pw.length >= 3;
            });
        } else if (selectedSellerCategory === "CUSTOM_PACK") {
            const t = String(document.getElementById("sellerPackTitle")?.value || "").trim();
            step2Ready = t.length >= 3 && Boolean(selectedPackFile);
        } else if (selectedSellerCategory === "DISCORD_BOOST") {
            const t = String(document.getElementById("sellerBoostTitle")?.value || "").trim();
            const cnt = Number(document.getElementById("sellerBoostCount")?.value || 0);
            const dur = String(document.getElementById("sellerBoostDuration")?.value || "").trim();
            step2Ready = t.length >= 3 && cnt >= 1 && cnt <= 100 && dur.length >= 1;
        }

        if (step3Price) {
            step3Price.style.display = step2Ready ? "block" : "none";
        }
    }

    function renderSellerListings() {
        const container = document.getElementById("sellerListingsContainer");
        const badge = document.getElementById("sellerCountBadge");
        const totalPosted = sellerListings.length + sellerBoostPackages.length;
        if (badge) badge.textContent = String(totalPosted);
        if (!container) return;

        if (!totalPosted) {
            container.innerHTML = `<div class="empty-state" style="padding:26px;"><p style="margin:0;">Bạn chưa đăng bán sản phẩm nào. Hãy chọn loại ở Bước 1 để bắt đầu!</p></div>`;
        } else {
            const statusBadge = (st) => {
                if (st === "SOLD") return `<span class="card-status-badge card-status-success">Đã bán</span>`;
                if (st === "RESERVED") return `<span class="card-status-badge card-status-pending">Đang giữ đơn</span>`;
                return `<span class="plan-chip">Đang bán</span>`;
            };

            const boostPkgHtml = sellerBoostPackages.map(pkg => `
                <div class="history-item" style="align-items:flex-start;">
                    <div style="flex:1; min-width:210px;">
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-weight:800; font-size:14.5px;">
                            <span>${API.escapeHtml(pkg.title)}</span>
                            <span class="plan-chip">Boost Discord • ${Number(pkg.boost_count)} Boost (${API.escapeHtml(pkg.duration_label)})</span>
                        </div>
                        <div style="font-size:12px; color:var(--text-dim); margin-top:4px;">
                            Giá: <strong class="mono" style="color:var(--gold);">${API.formatVnd(pkg.price_vnd)}</strong> / <strong class="mono">${API.formatCoin(pkg.price_coin)}</strong> • Đăng lúc ${API.escapeHtml(API.formatDateTimeVN(pkg.created_at))}
                        </div>
                    </div>
                    <button type="button" class="btn btn-outline btn-sm" data-del-boost-pkg="${Number(pkg.id)}">${API.icon("trash")} Gỡ</button>
                </div>
            `).join("");

            const normalItemsHtml = sellerListings.map(item => {
                const isAcc = item.category === "ACC_PREMIUM";
                const stockRem = Number(item.stock_remaining ?? (item.status === "AVAILABLE" ? 1 : 0));
                const stockTot = Number(item.stock_total ?? 1);
                let maskedInfoHtml = "";
                if (isAcc) {
                    const accList = Array.isArray(item.masked_accounts) && item.masked_accounts.length
                        ? item.masked_accounts
                        : [{ masked_email: item.masked_email, masked_password: item.masked_password, status: item.status }];
                    maskedInfoHtml = accList.map((a, idx) => `
                        <div class="seller-masked-row" style="margin-top:4px;">
                            ${accList.length > 1 ? `<span style="font-weight:700; color:var(--text-main);">#${idx + 1}</span>` : ""}
                            <span>Gmail: <strong class="mono">${API.escapeHtml(a.masked_email || "***")}</strong></span>
                            <span>MK: <strong class="mono">${API.escapeHtml(a.masked_password || "***")}</strong></span>
                            <span style="font-size:11px; color:${a.status === "SOLD" ? "#059669" : "#D97706"}; font-weight:700;">(${a.status === "SOLD" ? "Đã bán" : (a.status === "RESERVED" ? "Đang giữ" : "Còn")})</span>
                        </div>
                    `).join("");
                } else if (item.has_file) {
                    maskedInfoHtml = `
                        <div class="seller-masked-row">
                            <span>Tệp đã upload: <strong class="mono">${API.escapeHtml(item.pack_filename || "CustomPack.zip")}</strong> (${API.formatBytes(item.pack_file_size)})</span>
                        </div>
                    `;
                } else {
                    maskedInfoHtml = `
                        <div class="seller-masked-row">
                            <span>Nội dung (đã che): <strong class="mono">${API.escapeHtml(item.masked_delivery || "***")}</strong></span>
                        </div>
                    `;
                }

                const accStockChip = isAcc
                    ? (stockRem > 0
                        ? `<span class="plan-chip">Còn ${stockRem}/${stockTot} acc</span>`
                        : `<span class="card-status-badge card-status-success">Đã bán hết (Đã gỡ)</span>`)
                    : statusBadge(item.status);

                return `
                    <div class="history-item" style="align-items:flex-start;">
                        <div style="flex:1; min-width:210px;">
                            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-weight:800; font-size:14.5px;">
                                <span>${API.escapeHtml(item.title)}</span>
                                <span class="plan-chip">${isAcc ? "Acc Premium" : "Custom Pack"}</span>
                                ${accStockChip}
                            </div>
                            ${maskedInfoHtml}
                            <div style="font-size:12px; color:var(--text-dim); margin-top:4px;">
                                Giá: <strong class="mono" style="color:var(--gold);">${API.formatVnd(item.price_vnd)}</strong> / <strong class="mono">${API.formatCoin(item.price_coin)}</strong>${isAcc ? " / 1 acc" : ""} • Đăng lúc ${API.escapeHtml(API.formatDateTimeVN(item.created_at))}
                            </div>
                        </div>
                        ${item.status === "AVAILABLE" && (!isAcc || stockRem > 0) ? `<button type="button" class="btn btn-outline btn-sm" data-del-listing="${Number(item.id)}">${API.icon("trash")} Gỡ</button>` : ""}
                    </div>
                `;
            }).join("");

            container.innerHTML = `<div class="history-list">${boostPkgHtml}${normalItemsHtml}</div>`;

            container.querySelectorAll("[data-del-boost-pkg]").forEach(btn => {
                btn.addEventListener("click", async () => {
                    const id = Number(btn.dataset.delBoostPkg);
                    const orig = btn.innerHTML;
                    btn.disabled = true;
                    btn.textContent = "Đang gỡ...";
                    try {
                        const res = await API.request("/api/seller/boost/delete", {
                            method: "POST",
                            body: { package_id: id }
                        });
                        API.showToast(res.data?.message || (res.ok ? "Đã gỡ gói Boost!" : "Không thể gỡ!"), res.ok ? "success" : "error");
                        if (res.ok) await refreshSellerListings();
                    } finally {
                        if (document.body.contains(btn)) {
                            btn.disabled = false;
                            btn.innerHTML = orig;
                        }
                    }
                });
            });

            container.querySelectorAll("[data-del-listing]").forEach(btn => {
                btn.addEventListener("click", async () => {
                    const id = Number(btn.dataset.delListing);
                    const orig = btn.innerHTML;
                    btn.disabled = true;
                    btn.textContent = "Đang gỡ...";
                    try {
                        const res = await API.request("/api/seller/listings/delete", {
                            method: "POST",
                            body: { listing_id: id }
                        });
                        API.showToast(res.data?.message || (res.ok ? "Đã gỡ sản phẩm!" : "Không thể gỡ!"), res.ok ? "success" : "error");
                        if (res.ok) await refreshSellerListings();
                    } finally {
                        if (document.body.contains(btn)) {
                            btn.disabled = false;
                            btn.innerHTML = orig;
                        }
                    }
                });
            });
        }

        // Render danh sách đơn Boost Server Discord cần Seller duyệt sau khi boost xong
        const boostSec = document.getElementById("sellerBoostOrdersSection");
        const boostCont = document.getElementById("sellerBoostOrdersContainer");
        if (boostSec && boostCont) {
            if (!sellerBoostOrders.length) {
                boostSec.style.display = "none";
                boostCont.innerHTML = "";
            } else {
                boostSec.style.display = "block";
                boostCont.innerHTML = `<div class="history-list">${sellerBoostOrders.map(bo => {
                    const st = bo.boost_status;
                    const badgeHtml = st === "COMPLETED"
                        ? `<span class="card-status-badge card-status-success">Đã Boost xong</span>`
                        : (st === "PROCESSING"
                            ? `<span class="card-status-badge card-status-pending">Cần Boost ngay</span>`
                            : `<span class="card-status-badge card-status-wrong">Chờ khách gửi link</span>`);
                    const linkRow = bo.discord_invite_url
                        ? `<div style="margin-top:6px; font-size:12.5px;">
                               Link Discord: <a href="${API.escapeHtml(bo.discord_invite_url)}" target="_blank" rel="noopener noreferrer" class="mono" style="color:var(--orange); font-weight:700; word-break:break-all;">${API.escapeHtml(bo.discord_invite_url)}</a>
                               <button type="button" class="btn btn-outline btn-sm" style="margin-left:6px; padding:2px 8px;" data-copy-sboost="${API.escapeHtml(bo.discord_invite_url)}">Copy</button>
                           </div>`
                        : `<div style="margin-top:4px; font-size:12px; color:var(--text-muted);">Khách đã thanh toán, đang chờ dán link mời server Discord...</div>`;
                    return `
                        <div class="history-item" style="align-items:flex-start;">
                            <div style="flex:1; min-width:210px;">
                                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-weight:800; font-size:14px;">
                                    <span class="mono" style="color:var(--gold);">${API.escapeHtml(bo.order_code)}</span>
                                    <span>${API.escapeHtml(bo.package_title)}</span>
                                    ${badgeHtml}
                                </div>
                                <div style="font-size:12px; color:var(--text-muted); margin-top:3px;">
                                    Người mua: <strong>${API.escapeHtml(bo.buyer_username)}</strong> (${API.escapeHtml(bo.buyer_email)}) • ${API.formatVnd(bo.amount_vnd)}
                                </div>
                                ${linkRow}
                                ${bo.buyer_note ? `<div style="font-size:11.5px; color:var(--text-dim); margin-top:3px;">Ghi chú: ${API.escapeHtml(bo.buyer_note)}</div>` : ""}
                            </div>
                            ${st === "PROCESSING"
                                ? `<button type="button" class="btn btn-primary btn-sm" data-seller-approve-boost="${API.escapeHtml(bo.order_code)}">${API.icon("check")} Duyệt đã Boost xong</button>`
                                : (st === "COMPLETED" ? `<span style="font-size:12px; color:#059669; font-weight:700;">Hoàn tất</span>` : "")}
                        </div>
                    `;
                }).join("")}</div>`;

                boostCont.querySelectorAll("[data-copy-sboost]").forEach(btn => {
                    btn.addEventListener("click", () => API.copyToClipboard(btn.dataset.copySboost, "Link Server Discord"));
                });
                boostCont.querySelectorAll("[data-seller-approve-boost]").forEach(btn => {
                    btn.addEventListener("click", async () => {
                        const code = btn.dataset.sellerApproveBoost;
                        const orig = btn.innerHTML;
                        btn.disabled = true;
                        btn.textContent = "Đang duyệt...";
                        try {
                            const res = await API.request("/api/seller/boost/approve", {
                                method: "POST",
                                body: { order_code: code }
                            });
                            API.showToast(res.data?.message || (res.ok ? "Đã duyệt hoàn tất!" : "Lỗi duyệt!"), res.ok ? "success" : "error");
                            if (res.ok) await refreshSellerListings();
                        } finally {
                            if (document.body.contains(btn)) {
                                btn.disabled = false;
                                btn.innerHTML = orig;
                            }
                        }
                    });
                });
            }
        }
    }

    async function refreshSellerListings() {
        if (!currentUser || !currentUser.is_seller) return;
        const res = await API.request("/api/seller/listings", { silentAuthCheck: true });
        if (res.ok && res.data?.success) {
            sellerListings = Array.isArray(res.data.listings) ? res.data.listings : [];
            sellerBoostPackages = Array.isArray(res.data.boost_packages) ? res.data.boost_packages : [];
            sellerBoostOrders = Array.isArray(res.data.boost_orders) ? res.data.boost_orders : [];
            renderSellerListings();
        }
    }

    // ==================== TAB 3: LỊCH SỬ GIAO DỊCH ====================

    function orderTypeLabel(type) {
        if (type === "TOPUP_COIN") return "Nạp Coin";
        if (type === "DIRECT_BUY") return "Mua nhanh Bank";
        if (type === "DIRECT_RENEW") return "Gia hạn nhanh Bank";
        if (type === "BUY_LISTING") return "Mua Acc / Pack (Bank)";
        if (type === "BUY_BOOST") return "Boost Discord (Bank)";
        return type || "Giao dịch";
    }

    function orderStatusBadge(order) {
        const st = order.status;
        if (st === "PAID") {
            return `<span class="plan-chip" style="background:#ECFDF5; border-color:#A7F3D0; color:#059669;">Đã thanh toán</span>`;
        }
        if (st === "SUBMITTED") {
            return `<span class="plan-chip" style="background:#FFFBEB; border-color:#FDE68A; color:#B45309;">Chờ Admin duyệt</span>`;
        }
        const stillOpen = st === "PENDING" && Date.parse(order.expires_at) > Date.now();
        if (stillOpen) {
            return `<span class="plan-chip">Đang chờ chuyển khoản</span>`;
        }
        return `<span class="plan-chip" style="background:#F1F5F9; border-color:#E2E8F0; color:var(--text-dim);">Hết hạn</span>`;
    }

    function renderHistory() {
        const ordersEl = document.getElementById("ordersHistoryContainer");
        const logsEl = document.getElementById("coinLogsContainer");

        if (ordersEl) {
            if (!historyOrders.length) {
                ordersEl.innerHTML = `<div class="empty-state" style="padding:26px;"><p style="margin:0;">Chưa có đơn chuyển khoản ngân hàng nào.</p></div>`;
            } else {
                ordersEl.innerHTML = `<div class="history-list">${historyOrders.map(ord => {
                    const canReopen = ord.status === "PENDING" && Date.parse(ord.expires_at) > Date.now();
                    return `
                        <div class="history-item">
                            <div>
                                <div style="font-weight:700; font-size:14.5px;">
                                    ${API.escapeHtml(orderTypeLabel(ord.order_type))}
                                    <span class="mono" style="color:var(--gold); margin-left:6px;">${API.escapeHtml(ord.order_code)}</span>
                                </div>
                                <div style="font-size:12.5px; color:var(--text-muted); margin-top:3px;">
                                    Tạo lúc ${API.escapeHtml(API.formatDateTimeVN(ord.created_at))}
                                    ${ord.paid_at ? ` • Xác nhận ${API.escapeHtml(API.formatDateTimeVN(ord.paid_at))}` : ""}
                                </div>
                            </div>
                            <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                                <strong class="mono">${API.formatVnd(ord.amount_vnd)}</strong>
                                ${orderStatusBadge(ord)}
                                ${canReopen ? `<button type="button" class="btn btn-outline btn-sm" data-reopen-order="${API.escapeHtml(ord.order_code)}">Mở mã QR</button>` : ""}
                            </div>
                        </div>
                    `;
                }).join("")}</div>`;

                ordersEl.querySelectorAll("[data-reopen-order]").forEach(btn => {
                    btn.addEventListener("click", () => {
                        const ord = historyOrders.find(x => x.order_code === btn.dataset.reopenOrder);
                        if (!ord) return;
                        API.QrModal.open({
                            ...ord,
                            title: `${orderTypeLabel(ord.order_type)} (${ord.order_code})`,
                            qr_url: ord.qr_url || buildClientQrUrl(ord.amount_vnd, ord.transfer_content || ord.order_code),
                            bank: (ord.bank && ord.bank.account_no) ? ord.bank : (publicConfig?.bank || {})
                        }, async (_paidOrd, newBal) => {
                            if (currentUser && Number.isFinite(Number(newBal))) {
                                currentUser.coin_balance = Number(newBal);
                                updateWalletDisplay();
                            }
                            await refreshPanelData();
                        });
                    });
                });
            }
        }

        if (logsEl) {
            if (!historyLogs.length) {
                logsEl.innerHTML = `<div class="empty-state" style="padding:26px;"><p style="margin:0;">Chưa có lịch sử giao dịch nào.</p></div>`;
            } else {
                logsEl.innerHTML = `<div class="history-list">${historyLogs.map(log => {
                    const delta = Number(log.delta_coin || 0);
                    let amountLabel = "";
                    if (delta > 0) {
                        amountLabel = `<span class="history-delta-pos mono">+${API.formatCoin(delta)}</span>`;
                    } else if (delta < 0) {
                        amountLabel = `<span class="history-delta-neg mono">${API.formatCoin(delta)}</span>`;
                    } else {
                        amountLabel = `<span class="mono" style="color:var(--gold); font-weight:700;">${API.formatVnd(log.amount_vnd)} (Bank)</span>`;
                    }
                    return `
                        <div class="history-item">
                            <div>
                                <div style="font-weight:700; font-size:14px;">${API.escapeHtml(log.description)}</div>
                                <div style="font-size:12px; color:var(--text-muted); margin-top:3px;">
                                    ${API.escapeHtml(API.formatDateTimeVN(log.created_at))}
                                    ${log.reference_code ? ` • Mã: <span class="mono">${API.escapeHtml(log.reference_code)}</span>` : ""}
                                </div>
                            </div>
                            <div style="text-align:right;">
                                <div>${amountLabel}</div>
                                <div style="font-size:11.5px; color:var(--text-dim);">Số dư sau GD: ${API.formatCoin(log.balance_after)}</div>
                            </div>
                        </div>
                    `;
                }).join("")}</div>`;
            }
        }
    }

    // ==================== DATA LOADING & INIT ====================

    async function refreshPanelData() {
        const [me, keysRes, purchasesRes, histRes] = await Promise.all([
            API.getMe(),
            API.request("/me/keys"),
            API.request("/me/purchases"),
            API.request("/me/history")
        ]);

        if (me) {
            currentUser = me;
            updateWalletDisplay();
            syncSellerTabVisibility();
        }
        if (keysRes.ok && keysRes.data?.success) {
            userKeys = Array.isArray(keysRes.data.keys) ? keysRes.data.keys : [];
            renderKeys();
        }
        if (purchasesRes.ok && purchasesRes.data?.success) {
            userPurchases = Array.isArray(purchasesRes.data.purchases) ? purchasesRes.data.purchases : [];
            userBoostOrders = Array.isArray(purchasesRes.data.boost_orders) ? purchasesRes.data.boost_orders : [];
            renderPurchases();
        }
        if (histRes.ok && histRes.data?.success) {
            historyLogs = Array.isArray(histRes.data.logs) ? histRes.data.logs : [];
            historyOrders = Array.isArray(histRes.data.orders) ? histRes.data.orders : [];
            renderHistory();
        }
        if (currentUser && currentUser.is_seller) {
            await refreshSellerListings();
        }
    }

    function bindEvents() {
        document.querySelectorAll("[data-panel-tab]").forEach(btn => {
            btn.addEventListener("click", () => switchPanelTab(btn.dataset.panelTab));
        });

        document.querySelectorAll("[data-topup-subtab]").forEach(btn => {
            btn.addEventListener("click", () => switchTopupSubtab(btn.dataset.topupSubtab));
        });

        document.getElementById("quickTopupBtn")?.addEventListener("click", () => {
            switchPanelTab("topup");
        });

        document.getElementById("reloadCardFeesBtn")?.addEventListener("click", () => loadCardFees(true));
        document.getElementById("refreshCardHistoryBtn")?.addEventListener("click", async (e) => {
            const btn = e.currentTarget;
            const orig = btn.textContent;
            btn.disabled = true;
            btn.textContent = "Đang tải...";
            try {
                await refreshCardHistory();
                const me = await API.getMe();
                if (me) {
                    currentUser = me;
                    updateWalletDisplay();
                }
            } finally {
                if (document.body.contains(btn)) {
                    btn.disabled = false;
                    btn.textContent = orig;
                }
            }
        });

        document.getElementById("cardTelcoSelect")?.addEventListener("change", (e) => {
            const chosen = e.target.value;
            document.querySelectorAll("#cardTelcoPills .telco-pill").forEach(b => {
                b.classList.toggle("active", b.dataset.selectTelco === chosen);
            });
            populateCardAmountsForTelco(chosen);
        });

        document.getElementById("cardAmountSelect")?.addEventListener("change", updateCardReceivePreview);

        document.getElementById("cardChargeForm")?.addEventListener("submit", async (e) => {
            e.preventDefault();
            const telco = document.getElementById("cardTelcoSelect")?.value || "";
            const amount = Number(document.getElementById("cardAmountSelect")?.value || 0);
            const serialEl = document.getElementById("cardSerialInput");
            const codeEl = document.getElementById("cardCodeInput");
            const serial = String(serialEl?.value || "").trim().replace(/\s+/g, "");
            const code = String(codeEl?.value || "").trim().replace(/\s+/g, "");
            const btn = document.getElementById("submitCardChargeBtn");

            if (!telco || !amount || serial.length < 5 || code.length < 5) {
                API.showToast("Vui lòng nhập đầy đủ nhà mạng, mệnh giá, số Serial và mã thẻ!", "error");
                return;
            }

            const origText = btn.textContent;
            btn.disabled = true;
            btn.textContent = "Đang gửi thẻ...";

            try {
                const res = await API.request("/api/card/charge", {
                    method: "POST",
                    body: { telco, amount, serial, code }
                });

                if (!res.ok || !res.data?.success) {
                    API.showToast(res.data?.message || "Gửi thẻ cào thất bại!", "error");
                    await refreshCardHistory();
                    return;
                }

                if (serialEl) serialEl.value = "";
                if (codeEl) codeEl.value = "";

                if (currentUser && Number.isFinite(Number(res.data.coin_balance))) {
                    currentUser.coin_balance = Number(res.data.coin_balance);
                    updateWalletDisplay();
                }

                if (res.data.status === "SUCCESS" || res.data.status === "WRONG_AMOUNT") {
                    API.showToast(res.data.message || `Nạp thẻ thành công (+${API.formatCoin(res.data.credited_coins)})!`, "success");
                    await refreshPanelData();
                } else {
                    API.showToast(res.data.message || "Thẻ đã gửi! Hệ thống đang duyệt tự động...", "info");
                }

                await refreshCardHistory();
                ensureCardPolling(true);
            } catch (_) {
                API.showToast("Có lỗi xảy ra khi gửi thẻ cào!", "error");
            } finally {
                if (btn && document.body.contains(btn)) {
                    btn.disabled = false;
                    btn.textContent = origText;
                }
            }
        });

        document.getElementById("panelLogoutBtn")?.addEventListener("click", async () => {
            try {
                await API.request("/auth/logout", { method: "POST" });
                API.clearSession();
            } finally {
                window.location.href = "./index.html";
            }
        });

        document.getElementById("renewModalCloseBtn")?.addEventListener("click", closeRenewModal);
        document.getElementById("renewModal")?.addEventListener("click", (e) => {
            if (e.target.id === "renewModal") closeRenewModal();
        });

        document.getElementById("resetIpModalCloseBtn")?.addEventListener("click", closeResetIpModal);
        document.getElementById("resetIpModal")?.addEventListener("click", (e) => {
            if (e.target.id === "resetIpModal") closeResetIpModal();
        });

        // Seller Wizard Events (Bước 1 -> Bước 2 -> Bước 3)
        renderSellerAccRows(1, true);
        document.querySelectorAll("[data-seller-cat]").forEach(btn => {
            btn.addEventListener("click", () => {
                selectedSellerCategory = btn.dataset.sellerCat;
                if (selectedSellerCategory === "ACC_PREMIUM" && !document.querySelectorAll("#sellerAccRowsContainer .acc-entry-card").length) {
                    renderSellerAccRows(1, true);
                }
                updateSellerWizardVisibility();
            });
        });

        document.getElementById("sellerAccQty")?.addEventListener("input", (e) => {
            const v = Math.floor(Number(e.target.value || 1));
            if (v >= 1 && v <= 50) renderSellerAccRows(v);
        });
        document.getElementById("sellerAccQtyMinus")?.addEventListener("click", () => {
            const cur = Math.floor(Number(document.getElementById("sellerAccQty")?.value || 1));
            renderSellerAccRows(Math.max(1, cur - 1));
        });
        document.getElementById("sellerAccQtyPlus")?.addEventListener("click", () => {
            const cur = Math.floor(Number(document.getElementById("sellerAccQty")?.value || 1));
            renderSellerAccRows(Math.min(50, cur + 1));
        });

        ["sellerPackTitle", "sellerBoostTitle", "sellerBoostCount", "sellerBoostDuration"].forEach(id => {
            document.getElementById(id)?.addEventListener("input", updateSellerWizardVisibility);
        });

        // Dropzone & chọn tệp Custom Pack
        const packDropzone = document.getElementById("sellerPackDropzone");
        const packFileInput = document.getElementById("sellerPackFile");
        const packChangeBtn = document.getElementById("sellerPackChangeBtn");

        packDropzone?.addEventListener("click", (e) => {
            if (e.target.closest("#sellerPackChangeBtn")) return;
            packFileInput?.click();
        });
        packDropzone?.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                packFileInput?.click();
            }
        });
        packChangeBtn?.addEventListener("click", (e) => {
            e.stopPropagation();
            packFileInput?.click();
        });
        packFileInput?.addEventListener("change", (e) => {
            const file = e.target.files && e.target.files[0] ? e.target.files[0] : null;
            if (file) setSelectedPackFile(file);
        });
        packDropzone?.addEventListener("dragover", (e) => {
            e.preventDefault();
            packDropzone.classList.add("drag-over");
        });
        packDropzone?.addEventListener("dragleave", () => {
            packDropzone.classList.remove("drag-over");
        });
        packDropzone?.addEventListener("drop", (e) => {
            e.preventDefault();
            packDropzone.classList.remove("drag-over");
            const file = e.dataTransfer?.files && e.dataTransfer.files[0] ? e.dataTransfer.files[0] : null;
            if (file) setSelectedPackFile(file);
        });

        document.getElementById("sellerPriceVnd")?.addEventListener("input", (e) => {
            const vnd = Math.max(0, Math.floor(Number(e.target.value || 0)));
            const coinInp = document.getElementById("sellerPriceCoin");
            if (coinInp && !sellerPriceCoinTouched) {
                coinInp.value = vnd > 0 ? String(API.vndToCoin(vnd)) : "";
            }
        });
        document.getElementById("sellerPriceCoin")?.addEventListener("input", () => {
            sellerPriceCoinTouched = true;
        });

        document.getElementById("refreshSellerListingsBtn")?.addEventListener("click", refreshSellerListings);

        document.getElementById("sellerCreateForm")?.addEventListener("submit", async (e) => {
            e.preventDefault();
            if (!currentUser || !currentUser.is_seller) {
                API.showToast("Bạn chưa được cấp quyền Seller!", "error");
                return;
            }
            if (!selectedSellerCategory) {
                API.showToast("Vui lòng chọn loại sản phẩm trước!", "error");
                return;
            }

            const priceVnd = Math.floor(Number(document.getElementById("sellerPriceVnd")?.value || 0));
            const priceCoin = Math.floor(Number(document.getElementById("sellerPriceCoin")?.value || 0));
            if (!Number.isFinite(priceVnd) || priceVnd < 10000 || priceVnd % 1000 !== 0) {
                API.showToast("Giá tiền VNĐ phải tối thiểu 10.000đ và là bội số 1.000đ!", "error");
                return;
            }
            if (!Number.isFinite(priceCoin) || priceCoin < 1) {
                API.showToast("Giá Coin phải tối thiểu 1 Coin!", "error");
                return;
            }

            if (selectedSellerCategory === "CUSTOM_PACK" && !selectedPackFile) {
                API.showToast("Vui lòng chọn tệp Custom Pack để tải lên!", "error");
                return;
            }

            const payload = {
                category: selectedSellerCategory,
                price_vnd: priceVnd,
                price_coin: priceCoin
            };
            if (selectedSellerCategory === "ACC_PREMIUM") {
                const accounts = getSellerAccDrafts().map(a => ({
                    account_email: String(a.account_email || "").trim(),
                    account_password: String(a.account_password || "").trim()
                }));
                if (!accounts.length) {
                    API.showToast("Vui lòng nhập ít nhất 1 tài khoản Acc Premium!", "error");
                    return;
                }
                payload.accounts = accounts;
                payload.title = String(document.getElementById("sellerAccTitle")?.value || "").trim() || "Acc Minecraft Premium";
            } else if (selectedSellerCategory === "DISCORD_BOOST") {
                payload.title = String(document.getElementById("sellerBoostTitle")?.value || "").trim();
                payload.boost_count = Math.floor(Number(document.getElementById("sellerBoostCount")?.value || 14));
                payload.duration_label = String(document.getElementById("sellerBoostDuration")?.value || "1 Tháng").trim() || "1 Tháng";
                payload.description = String(document.getElementById("sellerBoostDesc")?.value || "").trim();
            } else {
                payload.title = String(document.getElementById("sellerPackTitle")?.value || "").trim();
                payload.description = String(document.getElementById("sellerPackDesc")?.value || "").trim();
            }

            const btn = document.getElementById("sellerSubmitBtn");
            const orig = btn.textContent;
            btn.disabled = true;
            btn.textContent = selectedSellerCategory === "CUSTOM_PACK" ? "Đang upload tệp Custom Pack..." : "Đang đăng bán...";
            try {
                if (selectedSellerCategory === "CUSTOM_PACK") {
                    payload.file_id = await uploadCustomPackFile(selectedPackFile);
                }

                const res = await API.request("/api/seller/listings", {
                    method: "POST",
                    body: payload
                });
                if (!res.ok || !res.data?.success) {
                    API.showToast(res.data?.message || "Đăng bán thất bại!", "error");
                    return;
                }
                setPackUploadProgress(true, 100, "Hoàn tất!");
                API.showToast(res.data.message || "Đăng bán thành công!", "success");
                // Xóa sạch form nhập ngay lập tức để không giữ lại mật khẩu/tệp trong DOM!
                document.getElementById("sellerCreateForm")?.reset();
                renderSellerAccRows(1, true);
                setSelectedPackFile(null);
                setPackUploadProgress(false, 0, "");
                sellerPriceCoinTouched = false;
                selectedSellerCategory = "";
                updateSellerWizardVisibility();
                await refreshSellerListings();
            } catch (err) {
                API.showToast(err?.message || "Có lỗi xảy ra khi đăng bán sản phẩm!", "error");
                setPackUploadProgress(false, 0, "");
            } finally {
                if (btn && document.body.contains(btn)) {
                    btn.disabled = false;
                    btn.textContent = orig;
                }
            }
        });

        document.getElementById("topupAmountInput")?.addEventListener("input", updateTopupPreview);

        document.getElementById("topupForm")?.addEventListener("submit", async (e) => {
            e.preventDefault();
            const input = document.getElementById("topupAmountInput");
            const btn = document.getElementById("createTopupQrBtn");
            const amountVnd = Math.floor(Number(input.value || 0));

            if (!Number.isFinite(amountVnd) || amountVnd < 10000 || amountVnd > 50000000 || amountVnd % 1000 !== 0) {
                API.showToast("Số tiền nạp phải từ 10.000đ đến 50.000.000đ (bội số 1.000đ)!", "error");
                return;
            }

            const origText = btn.textContent;
            btn.disabled = true;
            btn.textContent = "Đang tạo mã VietQR...";

            try {
                const res = await API.request("/orders/bank", {
                    method: "POST",
                    body: { order_type: "TOPUP_COIN", amount_vnd: amountVnd }
                });

                if (!res.ok || !res.data?.success || !res.data.order) {
                    API.showToast(res.data?.message || "Không thể tạo đơn nạp Coin!", "error");
                    return;
                }

                await refreshPanelData();
                API.QrModal.open(res.data.order, async (_order, newBal) => {
                    if (currentUser && Number.isFinite(Number(newBal))) {
                        currentUser.coin_balance = Number(newBal);
                        updateWalletDisplay();
                    }
                    await refreshPanelData();
                });
            } catch (_) {
                API.showToast("Có lỗi xảy ra khi tạo đơn nạp Coin!", "error");
            } finally {
                btn.disabled = false;
                btn.textContent = origText;
            }
        });
    }

    async function init() {
        publicConfig = await API.loadPublicConfig();
        currentUser = await API.getMe();

        if (!currentUser) {
            API.clearSession();
            window.location.href = "./index.html?need_auth=panel";
            return;
        }

        document.getElementById("panelLoading").style.display = "none";
        document.getElementById("panelContent").style.display = "block";
        API.ScrollReveal?.observe(document.getElementById("panelContent"));

        updateWalletDisplay();
        syncSellerTabVisibility();
        renderTopupPresets();
        bindEvents();

        // Xử lý query ?tab=topup&amount=...&method=card&payos=success&order=...
        const params = new URLSearchParams(window.location.search);
        const tab = params.get("tab");
        const amount = params.get("amount");
        const method = params.get("method");
        const payosState = params.get("payos");
        const payosOrder = params.get("order");
        if (amount) setTopupInputAmount(Number(amount));
        if (tab) switchPanelTab(tab);
        if (method === "card") switchTopupSubtab("card");

        if (payosOrder && (payosState === "success" || payosState === "cancel")) {
            try {
                const checkRes = await API.request(`/api/orders/${encodeURIComponent(payosOrder)}`, { silentAuthCheck: true });
                if (checkRes.ok && checkRes.data?.order?.status === "PAID") {
                    API.showToast("Thanh toán ngân hàng payOS thành công! Dữ liệu đã được cập nhật.", "success");
                } else if (payosState === "cancel") {
                    API.showToast("Bạn đã hủy phiên thanh toán payOS.", "info");
                }
            } catch (_) {}
        }

        await refreshPanelData();
        // Tải sẵn lịch sử thẻ & bắt đầu polling nếu còn thẻ PENDING
        await refreshCardHistory();
    }

    document.addEventListener("DOMContentLoaded", init);
})();
