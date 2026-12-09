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
    let historyLogs = [];
    let historyOrders = [];
    const revealedKeys = new Set();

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
        if (nameEl && currentUser) nameEl.textContent = currentUser.username || "Khách hàng";
        if (emailEl && currentUser) emailEl.textContent = currentUser.email || "";
        if (balEl && currentUser) balEl.textContent = API.formatCoin(currentUser.coin_balance || 0);
    }

    function switchPanelTab(tabName) {
        const valid = ["keys", "topup", "history"].includes(tabName) ? tabName : "keys";
        document.querySelectorAll("[data-panel-tab]").forEach(btn => {
            btn.classList.toggle("active", btn.dataset.panelTab === valid);
        });
        document.querySelectorAll(".tab-panel").forEach(sec => {
            sec.classList.toggle("active", sec.id === `tab-${valid}`);
        });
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
                            <div class="download-icon-box">🔒</div>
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
            ? `<div class="alert-box alert-warn" style="margin-top:14px; margin-bottom:0; white-space:pre-line;"><strong>✨ Có gì mới ở v${API.escapeHtml(p.version)}:</strong>\n${API.escapeHtml(p.changelog)}</div>`
            : "";

        el.innerHTML = `
            <section class="download-card">
                <div class="download-card-top">
                    <div class="download-card-info">
                        <div class="download-icon-box">📦</div>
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
                        ⬇️ Tải Plugin (.jar)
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

    function renderKeys() {
        renderPluginDownloadCard();
        const container = document.getElementById("keysContainer");
        const badge = document.getElementById("keyCountBadge");
        if (badge) badge.textContent = String(userKeys.length);
        if (!container) return;

        if (!userKeys.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <h3>Bạn chưa sở hữu mã Key TovaCore nào</h3>
                    <p>Chọn gói Key phù hợp để kích hoạt trọn bộ 15 module TovaCore v1.2.4 ngay lập tức.</p>
                    <a href="./index.html#pricing" class="btn btn-primary">Đi tới Cửa hàng chọn gói</a>
                </div>
            `;
            return;
        }

        container.innerHTML = `<div class="keys-grid">${userKeys.map(item => {
            const isRevealed = revealedKeys.has(item.license_key);
            const displayKey = isRevealed ? item.license_key : API.maskLicenseKey(item.license_key);
            const expiryDateText = item.is_lifetime ? "Vĩnh viễn" : API.formatDateTimeVN(item.expires_at);
            const remaining = API.formatRemainingVN(item.expires_at, item.is_lifetime);

            const renewActionHtml = item.is_lifetime
                ? `<div style="font-size:12.5px; color:#6EE7B7; font-weight:600; text-align:center; padding:8px; border-radius:10px; background:rgba(16,185,129,0.1); border:1px solid rgba(16,185,129,0.28);">✦ Gói Vĩnh Viễn — Không cần gia hạn</div>`
                : `<button type="button" class="btn btn-primary btn-block" data-renew-key="${API.escapeHtml(item.license_key)}">Gia hạn Key</button>`;

            return `
                <article class="key-card">
                    <div class="key-card-top">
                        <div class="product-tag">🔥 ${API.escapeHtml(item.product || "TovaCore Plugin")}</div>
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

                    ${renewActionHtml}
                </article>
            `;
        }).join("")}</div>`;

        container.querySelectorAll("[data-toggle-key]").forEach(btn => {
            btn.addEventListener("click", () => {
                const k = btn.dataset.toggleKey;
                if (revealedKeys.has(k)) revealedKeys.delete(k);
                else revealedKeys.add(k);
                renderKeys();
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
                    <h3>🪙 1. Gia hạn bằng Ví Coin</h3>
                    <span class="plan-chip">${API.formatCoin(costCoin)}</span>
                </div>
                ${coinBtnArea}
            </div>

            <div class="pay-method-card" style="margin-bottom:0;">
                <div class="pay-method-head">
                    <h3>🏦 2. Gia hạn nhanh bằng Bank (VietQR)</h3>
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
            desc.innerHTML = `Tỷ lệ quy đổi: <strong>1 Coin = ${rate.toLocaleString("vi-VN")} VNĐ</strong>. Quét mã VietQR đúng nội dung rồi bấm Xác nhận &amp; Gửi mã đơn cho Admin duyệt.`;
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

    // ==================== TAB 3: LỊCH SỬ GIAO DỊCH ====================

    function orderTypeLabel(type) {
        if (type === "TOPUP_COIN") return "Nạp Coin";
        if (type === "DIRECT_BUY") return "Mua nhanh Bank";
        if (type === "DIRECT_RENEW") return "Gia hạn nhanh Bank";
        return type || "Giao dịch";
    }

    function orderStatusBadge(order) {
        const st = order.status;
        if (st === "PAID") {
            return `<span class="plan-chip" style="background:rgba(16,185,129,0.16); border-color:rgba(16,185,129,0.4); color:#6EE7B7;">Đã thanh toán</span>`;
        }
        if (st === "SUBMITTED") {
            return `<span class="plan-chip" style="background:rgba(255,208,0,0.14); border-color:rgba(255,208,0,0.42); color:#FDE68A;">Chờ Admin duyệt</span>`;
        }
        const stillOpen = st === "PENDING" && Date.parse(order.expires_at) > Date.now();
        if (stillOpen) {
            return `<span class="plan-chip">Đang chờ chuyển khoản</span>`;
        }
        return `<span class="plan-chip" style="background:rgba(255,255,255,0.06); border-color:rgba(255,255,255,0.15); color:var(--text-dim);">Hết hạn</span>`;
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
                            qr_url: buildClientQrUrl(ord.amount_vnd, ord.order_code),
                            bank: publicConfig?.bank || {}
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
        const [me, keysRes, histRes] = await Promise.all([
            API.getMe(),
            API.request("/me/keys"),
            API.request("/me/history")
        ]);

        if (me) {
            currentUser = me;
            updateWalletDisplay();
        }
        if (keysRes.ok && keysRes.data?.success) {
            userKeys = Array.isArray(keysRes.data.keys) ? keysRes.data.keys : [];
            renderKeys();
        }
        if (histRes.ok && histRes.data?.success) {
            historyLogs = Array.isArray(histRes.data.logs) ? histRes.data.logs : [];
            historyOrders = Array.isArray(histRes.data.orders) ? histRes.data.orders : [];
            renderHistory();
        }
    }

    function bindEvents() {
        document.querySelectorAll("[data-panel-tab]").forEach(btn => {
            btn.addEventListener("click", () => switchPanelTab(btn.dataset.panelTab));
        });

        document.getElementById("quickTopupBtn")?.addEventListener("click", () => {
            switchPanelTab("topup");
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
            window.location.href = "./index.html";
            return;
        }

        document.getElementById("panelLoading").style.display = "none";
        document.getElementById("panelContent").style.display = "block";

        updateWalletDisplay();
        renderTopupPresets();
        bindEvents();

        // Xử lý query ?tab=topup&amount=... (khi chuyển từ cảnh báo thiếu Coin ở cửa hàng)
        const params = new URLSearchParams(window.location.search);
        const tab = params.get("tab");
        const amount = params.get("amount");
        if (amount) setTopupInputAmount(Number(amount));
        if (tab) switchPanelTab(tab);

        await refreshPanelData();
    }

    document.addEventListener("DOMContentLoaded", init);
})();
