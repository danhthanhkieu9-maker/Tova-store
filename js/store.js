/**
 * Logic Trang Cửa Hàng TovaStore (index.html)
 * - Hiển thị 15 module TovaCore v1.2.4 & Bảng giá Key (VNĐ + Coin)
 * - Bắt buộc đăng nhập trước khi mua (tự nhớ đúng gói đang chọn sau khi đăng nhập)
 * - Hỗ trợ 2 phương thức thanh toán: Ví Coin (kèm cảnh báo thiếu Coin) & Mua nhanh bằng Bank VietQR
 */
(function () {
    const CFG = window.TOVACORE_CONFIG;
    const API = window.TovaStore;

    const TOVACORE_MODULES = [
        { icon: "gavel", name: "AH (Auction House)", desc: "Chợ đấu giá vật phẩm đa luồng tối ưu Folia, hỗ trợ lọc danh mục và tìm kiếm tức thì." },
        { icon: "box", name: "Order", desc: "Hệ thống đặt thu mua vật phẩm (Buy Order) giúp thị trường SMP tự vận hành sôi động." },
        { icon: "wallet", name: "Economy", desc: "Hệ thống tiền tệ lõi siêu nhẹ, tương thích hoàn toàn với Vault và VaultUnlocked." },
        { icon: "cart", name: "Shop", desc: "Cửa hàng GUI nhiều danh mục, cấu hình giá mua/bán theo stack cực kỳ linh hoạt." },
        { icon: "coin", name: "CoinShop", desc: "Cửa hàng tiêu điểm Coin riêng biệt phục vụ hệ thống ưu đãi và vật phẩm đặc biệt." },
        { icon: "list", name: "TovaMenu", desc: "Trình dựng Menu GUI tùy chỉnh hỗ trợ PlaceholderAPI và chạy lệnh tương tác mượt." },
        { icon: "bell", name: "AntiLogs Discord", desc: "Phát hiện hành vi bất thường và đẩy cảnh báo chi tiết trực tiếp về Discord Webhook." },
        { icon: "shield", name: "AntiDupe", desc: "Lớp phòng thủ chặn các lỗi nhân bản vật phẩm rương, shulker và chunk trên Folia." },
        { icon: "compass", name: "Spawn", desc: "Quản lý điểm hồi sinh trung tâm, hỗ trợ đếm ngược dịch chuyển an toàn chống combat." },
        { icon: "globe", name: "RTP", desc: "Dịch chuyển ngẫu nhiên (Random Teleport) bất đồng bộ giữ ổn định TPS khi đông người." },
        { icon: "wrench", name: "Maintenance", desc: "Bật/tắt chế độ bảo trì máy chủ tức thì kèm danh sách cho phép và thông báo riêng." },
        { icon: "sparkle", name: "MOTD", desc: "Hiển thị MOTD màu Hex/Gradient bắt mắt, tùy chỉnh theo trạng thái hoạt động máy chủ." },
        { icon: "swords", name: "SpearSwap", desc: "Tinh chỉnh cơ chế PvP đổi vũ khí mượt mà, cân bằng trải nghiệm giao tranh." },
        { icon: "orb", name: "PearlCooldown", desc: "Kiểm soát thời gian hồi Ender Pearl chống spam và lợi dụng lỗi kẹt địa hình." },
        { icon: "join", name: "TovaJoin", desc: "Tùy biến thông báo vào/thoát game, title chào mừng và hiệu ứng âm thanh sinh động." }
    ];

    let currentUser = null;
    let pendingAction = null; // { type: "buy", planId } | { type: "buy_listing", listingId } | { type: "buy_boost", packageId } | { type: "panel" }
    let authCheckDone = false;
    let marketplaceListings = [];
    let boostPackages = [];

    function getListingById(listingId) {
        return marketplaceListings.find(l => Number(l.id) === Number(listingId)) || null;
    }

    function getBoostPackageById(pkgId) {
        return boostPackages.find(p => Number(p.id) === Number(pkgId)) || null;
    }

    function getPlanById(planId) {
        return (CFG.PLANS || []).find(p => p.id === planId) || null;
    }

    function getPlanPriceCoin(plan) {
        if (!plan) return 0;
        if (Number.isFinite(Number(plan.price_coin)) && Number(plan.price_coin) > 0) {
            return Number(plan.price_coin);
        }
        return API.vndToCoin(plan.price_vnd);
    }

    function renderModules() {
        const grid = document.getElementById("modulesGrid");
        if (!grid) return;
        grid.innerHTML = TOVACORE_MODULES.map((m, idx) => `
            <article class="module-card reveal-up" data-reveal-delay="${(idx % 4) * 55}">
                <div class="module-icon">${API.icon(m.icon, "tova-ico-lg")}</div>
                <h3>${API.escapeHtml(m.name)}</h3>
                <p>${API.escapeHtml(m.desc)}</p>
            </article>
        `).join("");
        API.ScrollReveal?.observe(grid);
    }

    function renderPricing(preserveVisible = false) {
        const grid = document.getElementById("pricingGrid");
        if (!grid) return;
        const alreadyVisible = preserveVisible && grid.querySelector(".plan-card.is-visible");
        const rate = Number(CFG.COIN_RATE_VND || 1);
        const rateNote = document.getElementById("pricingRateNote");
        if (rateNote) {
            rateNote.innerHTML = `Hỗ trợ thanh toán linh hoạt bằng <strong>Ví Coin</strong> (1 Coin = ${rate.toLocaleString("vi-VN")} VNĐ) hoặc <strong>Mua nhanh bằng Bank VietQR</strong> không cần nạp trước.`;
        }

        grid.innerHTML = (CFG.PLANS || []).map((plan, idx) => {
            const isTrial = Boolean(plan.is_trial || plan.id === "trial7d" || Number(plan.price_vnd) === 0);
            const coinPrice = isTrial ? 0 : getPlanPriceCoin(plan);
            const durationText = isTrial
                ? "Dùng thử miễn phí 7 ngày (1 tuần)"
                : (plan.days ? `Thời hạn sử dụng ${plan.days} ngày` : "Sử dụng vĩnh viễn không giới hạn");
            const badgeHtml = plan.badge ? `<span class="plan-badge">${API.escapeHtml(plan.badge)}</span>` : "";
            const revealCls = alreadyVisible ? "reveal-up is-visible" : "reveal-up";
            const cardTypeCls = isTrial ? "trial-card" : (plan.featured ? "featured" : "");
            const btnCls = isTrial ? "btn-trial" : (plan.featured ? "btn-primary" : "btn-outline");
            const featuresHtml = isTrial
                ? `
                    <li>Đầy đủ 15 module TovaCore v1.2.4</li>
                    <li>Mở khóa tải Plugin (.jar) trong Panel</li>
                    <li>Mỗi tài khoản &amp; IP chỉ nhận 1 lần duy nhất</li>
                    <li>Tự động biến mất ngay sau 7 ngày, không mua lại</li>
                `
                : `
                    <li>Đầy đủ 15 module TovaCore v1.2.4</li>
                    <li>Tương thích gốc Paper &amp; Folia 26.3</li>
                    <li>Cấp Key tự động ngay sau khi thanh toán</li>
                    <li>${plan.days ? "Gia hạn thêm ngày trực tiếp trong Panel" : "Miễn phí cập nhật, không cần gia hạn"}</li>
                `;
            return `
                <article class="plan-card ${cardTypeCls} ${revealCls}" data-reveal-delay="${idx * 75}">
                    ${badgeHtml}
                    <div>
                        <h3 class="plan-name">${API.escapeHtml(plan.name)}</h3>
                        <p class="plan-duration">${API.escapeHtml(durationText)}</p>
                        <div class="plan-price-vnd">${isTrial ? "0đ" : API.formatVnd(plan.price_vnd)}</div>
                        <div class="plan-price-coin">${isTrial ? "0 Coin • Không tốn phí" : `Hoặc ${API.formatCoin(coinPrice)}`}</div>
                        <ul class="plan-features">${featuresHtml}</ul>
                    </div>
                    <button type="button" class="btn ${btnCls} btn-block" data-buy-plan="${API.escapeHtml(plan.id)}">
                        ${isTrial ? "Nhận Dùng Thử 0đ" : "Mua ngay"}
                    </button>
                </article>
            `;
        }).join("");

        grid.querySelectorAll("[data-buy-plan]").forEach(btn => {
            btn.addEventListener("click", () => handleBuyClick(btn.dataset.buyPlan));
        });
        API.ScrollReveal?.observe(grid);
    }

    function renderMarketplace(preserveVisible = false) {
        const accSection = document.getElementById("acc-premium");
        const accGrid = document.getElementById("accPremiumGrid");
        const accNavLink = document.getElementById("navAccPremiumLink");

        const packSection = document.getElementById("custom-packs");
        const packGrid = document.getElementById("customPacksGrid");
        const packNavLink = document.getElementById("navCustomPackLink");

        const accList = marketplaceListings.filter(x => x.category === "ACC_PREMIUM");
        const packList = marketplaceListings.filter(x => x.category === "CUSTOM_PACK");

        if (accNavLink) accNavLink.style.display = accList.length ? "" : "none";
        if (packNavLink) packNavLink.style.display = packList.length ? "" : "none";

        if (accSection && accGrid) {
            if (!accList.length) {
                accSection.style.display = "none";
                accGrid.innerHTML = "";
            } else {
                accSection.style.display = "block";
                const alreadyVis = preserveVisible && accGrid.querySelector(".plan-card.is-visible");
                const revealCls = alreadyVis ? "reveal-up is-visible" : "reveal-up";
                accGrid.innerHTML = accList.map((item, idx) => {
                    const rem = Number(item.stock_remaining ?? 1);
                    return `
                    <article class="plan-card mp-item-card ${revealCls}" data-reveal-delay="${(idx % 4) * 65}">
                        <span class="plan-badge">ACC PREMIUM • CÒN ${rem} ACC</span>
                        <div>
                            <h3 class="plan-name">${API.escapeHtml(item.title || "Acc Minecraft Premium")}</h3>
                            <p class="plan-duration">Người bán: <strong>${API.escapeHtml(item.seller_name || "Seller")}</strong> • Kho: <strong style="color:#059669;">Còn ${rem} acc</strong></p>
                            <div class="plan-price-vnd">${API.formatVnd(item.price_vnd)}</div>
                            <div class="plan-price-coin">Hoặc ${API.formatCoin(item.price_coin)} / 1 acc</div>
                            ${item.description ? `<p class="mp-item-desc">${API.escapeHtml(item.description)}</p>` : ""}
                            <div class="mp-lock-pill">
                                ${API.icon("lock")} Gmail &amp; Mật khẩu ẩn hoàn toàn — tự mở sau khi mua
                            </div>
                        </div>
                        <button type="button" class="btn btn-primary btn-block" data-buy-listing="${Number(item.id)}">
                            Mua Acc Ngay
                        </button>
                    </article>
                `;
                }).join("");
                accGrid.querySelectorAll("[data-buy-listing]").forEach(btn => {
                    btn.addEventListener("click", () => handleBuyListingClick(Number(btn.dataset.buyListing)));
                });
                API.ScrollReveal?.observe(accSection);
            }
        }

        if (packSection && packGrid) {
            if (!packList.length) {
                packSection.style.display = "none";
                packGrid.innerHTML = "";
            } else {
                packSection.style.display = "block";
                const alreadyVis = preserveVisible && packGrid.querySelector(".plan-card.is-visible");
                const revealCls = alreadyVis ? "reveal-up is-visible" : "reveal-up";
                packGrid.innerHTML = packList.map((item, idx) => `
                    <article class="plan-card mp-item-card ${revealCls}" data-reveal-delay="${(idx % 4) * 65}">
                        <span class="plan-badge">CUSTOM PACK</span>
                        <div>
                            <h3 class="plan-name">${API.escapeHtml(item.title || "Custom Pack")}</h3>
                            <p class="plan-duration">Người bán: <strong>${API.escapeHtml(item.seller_name || "Seller")}</strong></p>
                            <div class="plan-price-vnd">${API.formatVnd(item.price_vnd)}</div>
                            <div class="plan-price-coin">Hoặc ${API.formatCoin(item.price_coin)}</div>
                            ${item.description ? `<p class="mp-item-desc">${API.escapeHtml(item.description)}</p>` : ""}
                            <div class="mp-lock-pill">
                                ${API.icon(item.has_file ? "download" : "lock")} ${item.has_file ? `Tệp tải trực tiếp (${API.formatBytes(item.pack_file_size)}) — mở tải ngay sau khi mua` : "Nội dung chỉ mở sau khi thanh toán"}
                            </div>
                        </div>
                        <button type="button" class="btn btn-outline btn-block" data-buy-listing="${Number(item.id)}">
                            Mua Pack Ngay
                        </button>
                    </article>
                `).join("");
                packGrid.querySelectorAll("[data-buy-listing]").forEach(btn => {
                    btn.addEventListener("click", () => handleBuyListingClick(Number(btn.dataset.buyListing)));
                });
                API.ScrollReveal?.observe(packSection);
            }
        }

        const boostSection = document.getElementById("discord-boost");
        const boostGrid = document.getElementById("discordBoostGrid");
        const navBoost = document.getElementById("navDiscordBoostLink");
        if (navBoost) navBoost.style.display = boostPackages.length ? "inline-flex" : "none";

        if (boostSection && boostGrid) {
            if (!boostPackages.length) {
                boostSection.style.display = "none";
                boostGrid.innerHTML = "";
            } else {
                boostSection.style.display = "block";
                const alreadyVis = preserveVisible && boostGrid.querySelector(".plan-card.is-visible");
                const revealCls = alreadyVis ? "reveal-up is-visible" : "reveal-up";
                boostGrid.innerHTML = boostPackages.map((pkg, idx) => `
                    <article class="plan-card mp-item-card ${revealCls}" data-reveal-delay="${(idx % 4) * 65}">
                        <span class="plan-badge">BOOST DISCORD • ${Number(pkg.boost_count || 14)} BOOST</span>
                        <div>
                            <h3 class="plan-name">${API.escapeHtml(pkg.title || "Boost Server Discord")}</h3>
                            <p class="plan-duration">Thời hạn: <strong>${API.escapeHtml(pkg.duration_label || "1 Tháng")}</strong> • Bởi <strong>${API.escapeHtml(pkg.seller_name || "TovaStore")}</strong></p>
                            <div class="plan-price-vnd">${API.formatVnd(pkg.price_vnd)}</div>
                            <div class="plan-price-coin">Hoặc ${API.formatCoin(pkg.price_coin)}</div>
                            ${pkg.description ? `<p class="mp-item-desc">${API.escapeHtml(pkg.description)}</p>` : ""}
                            <div class="mp-lock-pill">
                                ${API.icon("rocket")} Thanh toán xong → hiện ngay mục gửi link Server Discord
                            </div>
                        </div>
                        <button type="button" class="btn btn-primary btn-block" data-buy-boost="${Number(pkg.id)}">
                            Mua Boost Ngay
                        </button>
                    </article>
                `).join("");
                boostGrid.querySelectorAll("[data-buy-boost]").forEach(btn => {
                    btn.addEventListener("click", () => handleBuyBoostClick(Number(btn.dataset.buyBoost)));
                });
                API.ScrollReveal?.observe(boostSection);
            }
        }
    }

    function renderNavbar() {
        const actions = document.getElementById("navActions");
        if (!actions) return;

        if (!currentUser) {
            actions.innerHTML = `
                <button type="button" class="btn btn-outline btn-sm" id="navLoginBtn">Đăng nhập</button>
                <button type="button" class="btn btn-primary btn-sm" id="navRegisterBtn">Đăng ký</button>
            `;
            document.getElementById("navLoginBtn").addEventListener("click", () => openAuthModal("login", null));
            document.getElementById("navRegisterBtn").addEventListener("click", () => openAuthModal("register", null));
            return;
        }

        const sellerBtnHtml = currentUser.is_seller
            ? `<a href="./panel.html?tab=seller" class="btn btn-outline btn-sm">${API.icon("store")} Seller</a>`
            : "";

        actions.innerHTML = `
            <a href="./panel.html?tab=topup" class="coin-pill" title="Nạp thêm Coin">
                ${API.icon("coin")} <span class="mono">${Number(currentUser.coin_balance || 0).toLocaleString("vi-VN")}</span> Coin
            </a>
            ${sellerBtnHtml}
            <a href="./panel.html" class="btn btn-primary btn-sm">Panel</a>
            <button type="button" class="btn btn-ghost btn-sm" id="navLogoutBtn">Đăng xuất</button>
        `;
        document.getElementById("navLogoutBtn").addEventListener("click", async () => {
            try {
                await API.request("/auth/logout", { method: "POST" });
                API.clearSession();
                currentUser = null;
            } finally {
                window.location.href = "./index.html";
            }
        });
    }

    // ==================== AUTH MODAL ====================

    function switchAuthTab(mode) {
        const loginForm = document.getElementById("modalLoginForm");
        const regForm = document.getElementById("modalRegisterForm");
        const errBox = document.getElementById("authModalError");
        if (errBox) errBox.style.display = "none";

        document.querySelectorAll("[data-auth-tab]").forEach(b => {
            b.classList.toggle("active", b.dataset.authTab === mode);
        });
        if (loginForm) loginForm.style.display = mode === "login" ? "block" : "none";
        if (regForm) regForm.style.display = mode === "register" ? "block" : "none";
    }

    function showAuthError(msg) {
        const el = document.getElementById("authModalError");
        if (!el) return;
        el.textContent = msg;
        el.style.display = "block";
    }

    function openAuthModal(mode = "login", action = null) {
        pendingAction = action;
        const modal = document.getElementById("authModal");
        const banner = document.getElementById("authPendingBanner");
        const title = document.getElementById("authModalTitle");

        if (action && action.type === "buy") {
            const plan = getPlanById(action.planId);
            const isTrial = plan && (plan.is_trial || plan.id === "trial7d" || Number(plan.price_vnd) === 0);
            title.textContent = isTrial ? "Đăng nhập để nhận Dùng Thử 7 Ngày" : "Đăng nhập trước khi mua Key";
            if (banner) {
                const label = plan ? `${API.escapeHtml(plan.name)} (${isTrial ? "0đ" : API.formatVnd(plan.price_vnd)})` : "gói Key";
                banner.innerHTML = `Bạn đang chọn <strong>${label}</strong>. Vui lòng <strong>đăng nhập hoặc đăng ký tài khoản</strong> trước để hệ thống lưu đúng Key &amp; Coin vào tài khoản của bạn, <strong>tránh mất tiền oan</strong>!`;
                banner.style.display = "block";
            }
        } else if (action && action.type === "buy_listing") {
            const item = getListingById(action.listingId);
            const catLabel = item?.category === "ACC_PREMIUM" ? "Acc Premium" : "Custom Pack";
            title.textContent = `Đăng nhập trước khi mua ${catLabel}`;
            if (banner) {
                const label = item ? `${API.escapeHtml(item.title)} (${API.formatVnd(item.price_vnd)})` : catLabel;
                banner.innerHTML = `Bạn đang chọn <strong>${label}</strong>. Vui lòng <strong>đăng nhập hoặc đăng ký tài khoản TovaStore</strong> để nhận thông tin tài khoản an toàn vào mục Đã mua!`;
                banner.style.display = "block";
            }
        } else if (action && action.type === "buy_boost") {
            const pkg = getBoostPackageById(action.packageId);
            title.textContent = "Đăng nhập trước khi mua Boost Discord";
            if (banner) {
                const label = pkg ? `${API.escapeHtml(pkg.title)} (${API.formatVnd(pkg.price_vnd)})` : "gói Boost Server Discord";
                banner.innerHTML = `Bạn đang chọn <strong>${label}</strong>. Vui lòng <strong>đăng nhập hoặc đăng ký tài khoản TovaStore</strong> để thanh toán và gửi link Server Discord an toàn!`;
                banner.style.display = "block";
            }
        } else if (action && action.type === "panel") {
            title.textContent = "Đăng nhập để mở Panel";
            if (banner) {
                banner.innerHTML = `Bạn cần <strong>đăng nhập hoặc đăng ký tài khoản</strong> trước khi truy cập <strong>Panel Khách Hàng</strong> để tránh mất tiền oan và đồng bộ đúng dữ liệu của riêng bạn!`;
                banner.style.display = "block";
            }
        } else if (banner) {
            title.textContent = mode === "register" ? "Tạo tài khoản TovaStore" : "Đăng nhập TovaStore";
            banner.style.display = "none";
        }

        switchAuthTab(mode);
        modal.classList.add("open");
        API.GoogleAuth.mount("#authModal .google-btn-slot", onAuthCompleted, showAuthError);
    }

    function closeAuthModal() {
        const modal = document.getElementById("authModal");
        if (modal) modal.classList.remove("open");
    }

    async function onAuthCompleted(user) {
        currentUser = user;
        closeAuthModal();
        renderNavbar();

        // Đồng bộ lại danh sách gói & sản phẩm theo tài khoản + IP vừa đăng nhập
        const cfgData = await API.loadPublicConfig(true);
        marketplaceListings = Array.isArray(cfgData?.marketplace?.listings) ? cfgData.marketplace.listings : [];
        boostPackages = Array.isArray(cfgData?.marketplace?.boost_packages) ? cfgData.marketplace.boost_packages : [];
        renderPricing(true);
        renderMarketplace(true);

        const nextAction = pendingAction;
        pendingAction = null;

        if (!nextAction) return;
        if (nextAction.type === "panel") {
            window.location.href = "./panel.html";
            return;
        }
        if (nextAction.type === "buy_boost") {
            const foundPkg = getBoostPackageById(nextAction.packageId);
            if (!foundPkg) {
                API.showToast("Gói Boost này không còn khả dụng!", "error");
                return;
            }
            openBoostCheckoutModal(foundPkg.id);
            return;
        }
        if (nextAction.type === "buy_listing") {
            const foundItem = getListingById(nextAction.listingId);
            if (!foundItem) {
                API.showToast("Sản phẩm này vừa hết hàng hoặc đã bị gỡ!", "error");
                return;
            }
            openListingCheckoutModal(foundItem.id);
            return;
        }
        if (nextAction.type === "buy") {
            const plan = getPlanById(nextAction.planId);
            if (!plan) {
                if (nextAction.planId === "trial7d" && cfgData?.trial?.eligible === false) {
                    API.showToast(
                        cfgData.trial.reason === "IP_ALREADY_USED"
                            ? "Địa chỉ IP này đã sử dụng gói dùng thử 7 ngày trước đó!"
                            : "Tài khoản này đã sử dụng gói dùng thử 7 ngày trước đó!",
                        "error"
                    );
                }
                return;
            }
            if (plan.is_trial || plan.id === "trial7d" || Number(plan.price_vnd) === 0) {
                openTrialCheckoutModal(plan);
            } else {
                openCheckoutModal(plan.id);
            }
        }
    }

    // ==================== CHECKOUT MODAL ====================

    function handleBuyClick(planId) {
        const plan = getPlanById(planId);
        if (!plan) return;
        if (!currentUser) {
            openAuthModal("login", { type: "buy", planId: plan.id });
            return;
        }
        if (plan.is_trial || plan.id === "trial7d" || Number(plan.price_vnd) === 0) {
            openTrialCheckoutModal(plan);
            return;
        }
        openCheckoutModal(plan.id);
    }

    function openTrialCheckoutModal(plan) {
        if (!plan || !currentUser) {
            openAuthModal("login", { type: "buy", planId: "trial7d" });
            return;
        }
        const body = document.getElementById("checkoutModalBody");
        const title = document.getElementById("checkoutModalTitle");
        title.textContent = `Nhận ${plan.name}`;

        body.innerHTML = `
            <div class="bank-info-list" style="margin-bottom: 14px;">
                <div class="bank-row">
                    <span class="bank-row-label">Sản phẩm</span>
                    <span class="bank-row-val">TovaCore v1.2.4 (${API.escapeHtml(plan.name)})</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Chi phí</span>
                    <span class="bank-row-val mono" style="color:#059669;">0đ / 0 Coin (Miễn phí)</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Thời hạn sử dụng</span>
                    <span class="bank-row-val">Đúng 7 ngày (1 tuần)</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Tài khoản nhận Key</span>
                    <span class="bank-row-val">${API.escapeHtml(currentUser.username)}</span>
                </div>
            </div>
            <div class="alert-box alert-warn" style="margin-bottom: 16px;">
                <strong>Lưu ý gói dùng thử:</strong> Mỗi tài khoản &amp; địa chỉ IP chỉ được kích hoạt <strong>1 lần duy nhất</strong>. Hết đúng 7 ngày, Key dùng thử sẽ <strong>tự động biến mất ngay lập tức</strong> và không thể nhận lại gói dùng thử.
            </div>
            <button type="button" class="btn btn-trial btn-block btn-lg" id="btnConfirmTrialClaim">
                Kích hoạt Dùng Thử 7 Ngày (0đ)
            </button>
        `;

        const claimBtn = document.getElementById("btnConfirmTrialClaim");
        if (claimBtn) {
            claimBtn.addEventListener("click", () => executeTrialClaim(plan, claimBtn));
        }
        document.getElementById("checkoutModal").classList.add("open");
    }

    async function executeTrialClaim(plan, btn) {
        if (!currentUser) {
            closeCheckoutModal();
            openAuthModal("login", { type: "buy", planId: "trial7d" });
            return;
        }
        const origText = btn.textContent;
        btn.disabled = true;
        btn.textContent = "Đang kích hoạt Key dùng thử...";

        try {
            const res = await API.request("/purchase/trial", { method: "POST" });
            if (!res.ok || !res.data?.success) {
                API.showToast(res.data?.message || "Không thể nhận gói dùng thử lúc này!", "error");
                if (res.status === 403) {
                    await API.loadPublicConfig(true);
                    renderPricing(true);
                    closeCheckoutModal();
                }
                return;
            }

            // Ẩn ngay gói dùng thử khỏi trang cửa hàng sau khi đã nhận
            await API.loadPublicConfig(true);
            renderPricing(true);
            API.showToast("Kích hoạt Gói Dùng Thử 7 Ngày thành công!", "success");

            const issuedKey = res.data.key?.license_key || "";
            const body = document.getElementById("checkoutModalBody");
            body.innerHTML = `
                <div style="text-align:center; padding: 10px 4px;">
                    <div class="success-icon-circle">${API.icon("checkCircle", "tova-ico-xl")}</div>
                    <h3 style="font-size:20px; color:#059669; margin-bottom:6px;">Nhận Key Dùng Thử thành công!</h3>
                    <p style="font-size:13.5px; color:var(--text-muted); margin-bottom:16px;">
                        Key <strong>Dùng Thử 7 Ngày (0đ)</strong> đã được kích hoạt trong Panel của bạn và sẽ tự động biến mất sau 7 ngày.
                    </p>
                    <div class="key-secret-box" style="margin-bottom:16px;">
                        <span class="key-code-text">${API.escapeHtml(issuedKey)}</span>
                        <button type="button" class="btn btn-primary btn-sm" id="copyTrialKeyBtn">Copy Key</button>
                    </div>
                    <div style="display:grid; gap:10px;">
                        <button type="button" class="btn btn-primary btn-block" id="downloadAfterTrialBtn">
                            ${API.icon("download")} Tải Plugin ${API.escapeHtml(CFG.PLUGIN?.filename || "TovaCore.jar")}
                        </button>
                        <a href="./panel.html" class="btn btn-outline btn-block">Mở Panel Quản Lý Key</a>
                    </div>
                </div>
            `;
            document.getElementById("copyTrialKeyBtn")?.addEventListener("click", () => API.copyToClipboard(issuedKey, "Mã Key"));
            const dlBtn = document.getElementById("downloadAfterTrialBtn");
            if (dlBtn) dlBtn.addEventListener("click", () => API.downloadPlugin(dlBtn));
        } catch (_) {
            API.showToast("Có lỗi xảy ra khi nhận gói dùng thử!", "error");
        } finally {
            if (document.body.contains(btn)) {
                btn.disabled = false;
                btn.textContent = origText;
            }
        }
    }

    function closeCheckoutModal() {
        const modal = document.getElementById("checkoutModal");
        if (modal) modal.classList.remove("open");
    }

    function openCheckoutModal(planId) {
        const plan = getPlanById(planId);
        if (!plan || !currentUser) return;

        const body = document.getElementById("checkoutModalBody");
        const title = document.getElementById("checkoutModalTitle");
        title.textContent = `Thanh toán — ${plan.name}`;

        const costCoin = getPlanPriceCoin(plan);
        const userCoins = Number(currentUser.coin_balance || 0);
        const hasEnoughCoin = userCoins >= costCoin;
        const shortfallCoin = Math.max(0, costCoin - userCoins);
        const rate = Number(CFG.COIN_RATE_VND || 1);
        const rawShortfallVnd = shortfallCoin * rate;
        const suggestedTopupVnd = Math.max(10000, Math.ceil(rawShortfallVnd / 1000) * 1000);

        let coinActionHtml = "";
        if (hasEnoughCoin) {
            coinActionHtml = `
                <button type="button" class="btn btn-primary btn-block" id="btnPayWithCoin">
                    Thanh toán ngay (${API.formatCoin(costCoin)})
                </button>
            `;
        } else {
            coinActionHtml = `
                <div class="alert-box alert-warn" style="margin-bottom: 10px;">
                    Số dư ví chưa đủ! Bạn cần thêm <strong>${API.formatCoin(shortfallCoin)}</strong> để thanh toán gói này.
                </div>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                    <a href="./panel.html?tab=topup&amount=${suggestedTopupVnd}" class="btn btn-outline btn-sm btn-block">
                        Nạp thêm Coin
                    </a>
                    <button type="button" class="btn btn-primary btn-sm btn-block" id="btnSwitchDirectBank">
                        Đổi sang Mua nhanh Bank
                    </button>
                </div>
            `;
        }

        body.innerHTML = `
            <div class="bank-info-list" style="margin-bottom: 16px;">
                <div class="bank-row">
                    <span class="bank-row-label">Sản phẩm</span>
                    <span class="bank-row-val">TovaCore v1.2.4 (${API.escapeHtml(plan.name)})</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Giá thanh toán</span>
                    <span class="bank-row-val" style="color:var(--gold);">${API.formatVnd(plan.price_vnd)} / ${API.formatCoin(costCoin)}</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Số dư ví hiện tại</span>
                    <span class="bank-row-val mono">${API.formatCoin(userCoins)}</span>
                </div>
            </div>

            <div class="pay-method-card">
                <div class="pay-method-head">
                    <h3>${API.icon("coin")} 1. Thanh toán bằng Ví Coin</h3>
                    <span class="plan-chip">${API.formatCoin(costCoin)}</span>
                </div>
                <p style="font-size:12.5px; color:var(--text-muted); margin-bottom:12px;">
                    Trừ trực tiếp vào số dư ví Coin và nhận mã Key ngay lập tức.
                </p>
                ${coinActionHtml}
            </div>

            <div class="pay-method-card" style="margin-bottom: 0;">
                <div class="pay-method-head">
                    <h3>${API.icon("bank")} 2. Mua nhanh bằng Bank (VietQR)</h3>
                    <span class="plan-chip">${API.formatVnd(plan.price_vnd)}</span>
                </div>
                <p style="font-size:12.5px; color:var(--text-muted); margin-bottom:12px;">
                    <strong>Không cần nạp Coin!</strong> Tạo đơn VietQR đúng số tiền gói — chuyển khoản xong hệ thống tự động cấp Key mới vào Panel.
                </p>
                <button type="button" class="btn btn-outline btn-block" id="btnPayDirectBank">
                    Tạo mã VietQR Mua Ngay (${API.formatVnd(plan.price_vnd)})
                </button>
            </div>
        `;

        const payCoinBtn = document.getElementById("btnPayWithCoin");
        if (payCoinBtn) {
            payCoinBtn.addEventListener("click", () => executeCoinPurchase(plan, payCoinBtn));
        }
        const switchBankBtn = document.getElementById("btnSwitchDirectBank");
        if (switchBankBtn) {
            switchBankBtn.addEventListener("click", () => executeDirectBankPurchase(plan, switchBankBtn));
        }
        const directBankBtn = document.getElementById("btnPayDirectBank");
        if (directBankBtn) {
            directBankBtn.addEventListener("click", () => executeDirectBankPurchase(plan, directBankBtn));
        }

        document.getElementById("checkoutModal").classList.add("open");
    }

    async function executeCoinPurchase(plan, btn) {
        const origText = btn.textContent;
        btn.disabled = true;
        btn.textContent = "Đang khởi tạo Key...";

        try {
            const res = await API.request("/purchase/coin", {
                method: "POST",
                body: { plan_id: plan.id }
            });

            if (!res.ok || !res.data?.success) {
                if (res.data?.code === "INSUFFICIENT_COINS" && currentUser) {
                    currentUser.coin_balance = Number(res.data.current_coin ?? currentUser.coin_balance);
                    renderNavbar();
                    openCheckoutModal(plan.id);
                }
                API.showToast(res.data?.message || "Thanh toán bằng Coin thất bại!", "error");
                return;
            }

            currentUser.coin_balance = Number(res.data.coin_balance ?? 0);
            renderNavbar();
            API.showToast("Mua Key thành công!", "success");

            const issuedKey = res.data.key?.license_key || "";
            const body = document.getElementById("checkoutModalBody");
            body.innerHTML = `
                <div style="text-align:center; padding: 10px 4px;">
                    <div class="success-icon-circle">${API.icon("checkCircle", "tova-ico-xl")}</div>
                    <h3 style="font-size:20px; color:#059669; margin-bottom:6px;">Mua Key thành công!</h3>
                    <p style="font-size:13.5px; color:var(--text-muted); margin-bottom:16px;">
                        Gói <strong>${API.escapeHtml(plan.name)}</strong> đã được thêm vào Panel Khách hàng của bạn.
                    </p>
                    <div class="key-secret-box" style="margin-bottom:16px;">
                        <span class="key-code-text">${API.escapeHtml(issuedKey)}</span>
                        <button type="button" class="btn btn-primary btn-sm" id="copyPurchasedKeyBtn">Copy Key</button>
                    </div>
                    <p style="font-size:12.5px; color:var(--text-muted); margin-bottom:16px;">
                        Số dư ví còn lại: <strong style="color:var(--gold);">${API.formatCoin(currentUser.coin_balance)}</strong>
                    </p>
                    <div style="display:grid; gap:10px;">
                        <button type="button" class="btn btn-primary btn-block" id="downloadAfterBuyBtn">
                            ${API.icon("download")} Tải Plugin ${API.escapeHtml(CFG.PLUGIN?.filename || "TovaCore.jar")}
                        </button>
                        <a href="./panel.html" class="btn btn-outline btn-block">Mở Panel Quản Lý Key</a>
                    </div>
                </div>
            `;
            const cpBtn = document.getElementById("copyPurchasedKeyBtn");
            if (cpBtn) cpBtn.addEventListener("click", () => API.copyToClipboard(issuedKey, "Mã Key"));
            const dlBtn = document.getElementById("downloadAfterBuyBtn");
            if (dlBtn) dlBtn.addEventListener("click", () => API.downloadPlugin(dlBtn));
        } catch (_) {
            API.showToast("Có lỗi xảy ra khi mua Key bằng Coin!", "error");
        } finally {
            if (document.body.contains(btn)) {
                btn.disabled = false;
                btn.textContent = origText;
            }
        }
    }

    async function executeDirectBankPurchase(plan, btn) {
        const origText = btn.textContent;
        btn.disabled = true;
        btn.textContent = "Đang tạo mã VietQR...";

        try {
            const res = await API.request("/orders/bank", {
                method: "POST",
                body: { order_type: "DIRECT_BUY", plan_id: plan.id }
            });

            if (!res.ok || !res.data?.success || !res.data.order) {
                API.showToast(res.data?.message || "Không thể tạo đơn VietQR!", "error");
                return;
            }

            closeCheckoutModal();
            API.QrModal.open(res.data.order, (_order, newBal) => {
                if (currentUser && Number.isFinite(Number(newBal))) {
                    currentUser.coin_balance = Number(newBal);
                    renderNavbar();
                }
            });
        } catch (_) {
            API.showToast("Có lỗi xảy ra khi tạo đơn VietQR!", "error");
        } finally {
            if (document.body.contains(btn)) {
                btn.disabled = false;
                btn.textContent = origText;
            }
        }
    }

    // ==================== CHECKOUT MODAL CHO ACC PREMIUM / CUSTOM PACK ====================

    function handleBuyListingClick(listingId) {
        const item = getListingById(listingId);
        if (!item) {
            API.showToast("Sản phẩm này không còn khả dụng!", "error");
            return;
        }
        if (!currentUser) {
            openAuthModal("login", { type: "buy_listing", listingId: item.id });
            return;
        }
        openListingCheckoutModal(item.id);
    }

    function openListingCheckoutModal(listingId, initialQty = 1) {
        const item = getListingById(listingId);
        if (!item || !currentUser) return;

        const body = document.getElementById("checkoutModalBody");
        const title = document.getElementById("checkoutModalTitle");
        const isAcc = item.category === "ACC_PREMIUM";
        const catLabel = isAcc ? "Acc Premium" : "Custom Pack";
        title.textContent = `Mua ${catLabel}`;

        const maxQty = isAcc ? Math.max(1, Number(item.stock_remaining ?? 1)) : 1;
        const qty = isAcc ? Math.max(1, Math.min(maxQty, Math.floor(Number(initialQty || 1)))) : 1;
        const unitCoin = Number(item.price_coin || API.vndToCoin(item.price_vnd));
        const totalVnd = Number(item.price_vnd) * qty;
        const costCoin = unitCoin * qty;
        const userCoins = Number(currentUser.coin_balance || 0);
        const hasEnoughCoin = userCoins >= costCoin;
        const shortfallCoin = Math.max(0, costCoin - userCoins);
        const rate = Number(CFG.COIN_RATE_VND || 1);
        const suggestedTopupVnd = Math.max(10000, Math.ceil((shortfallCoin * rate) / 1000) * 1000);

        const qtySelectorHtml = isAcc && maxQty > 1
            ? `
                <div class="bank-row">
                    <span class="bank-row-label">Số lượng mua (Còn ${maxQty} acc)</span>
                    <span class="bank-row-val" style="gap:6px;">
                        <button type="button" class="btn btn-outline btn-sm" id="buyQtyMinus" ${qty <= 1 ? "disabled" : ""}>−</button>
                        <strong class="mono" style="min-width:26px; text-align:center;">${qty}</strong>
                        <button type="button" class="btn btn-outline btn-sm" id="buyQtyPlus" ${qty >= maxQty ? "disabled" : ""}>+</button>
                    </span>
                </div>
            `
            : (isAcc ? `
                <div class="bank-row">
                    <span class="bank-row-label">Kho còn lại</span>
                    <span class="bank-row-val"><strong style="color:#059669;">Còn ${maxQty} acc</strong></span>
                </div>
            ` : "");

        const coinActionHtml = hasEnoughCoin
            ? `<button type="button" class="btn btn-primary btn-block" id="btnBuyListingCoin">Thanh toán ngay (${API.formatCoin(costCoin)})</button>`
            : `
                <div class="alert-box alert-warn" style="margin-bottom: 10px;">
                    Số dư ví còn thiếu <strong>${API.formatCoin(shortfallCoin)}</strong> để mua sản phẩm này.
                </div>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                    <a href="./panel.html?tab=topup&amount=${suggestedTopupVnd}" class="btn btn-outline btn-sm btn-block">Nạp thêm Coin</a>
                    <button type="button" class="btn btn-primary btn-sm btn-block" id="btnSwitchListingBank">Mua nhanh Bank</button>
                </div>
            `;

        body.innerHTML = `
            <div class="bank-info-list" style="margin-bottom: 16px;">
                <div class="bank-row">
                    <span class="bank-row-label">Sản phẩm</span>
                    <span class="bank-row-val">${API.escapeHtml(item.title)}</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Loại</span>
                    <span class="bank-row-val"><span class="plan-chip">${API.escapeHtml(catLabel)}</span></span>
                </div>
                ${qtySelectorHtml}
                <div class="bank-row">
                    <span class="bank-row-label">Tổng thanh toán</span>
                    <span class="bank-row-val" style="color:var(--gold);">${API.formatVnd(totalVnd)} / ${API.formatCoin(costCoin)}</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Số dư ví hiện tại</span>
                    <span class="bank-row-val mono">${API.formatCoin(userCoins)}</span>
                </div>
            </div>

            <div class="alert-box alert-warn" style="margin-bottom: 14px;">
                ${API.icon("lock")} ${isAcc
                    ? "Gmail &amp; Mật khẩu của Acc Premium sẽ được <strong>mở khóa đầy đủ ngay lập tức</strong> sau khi thanh toán thành công và lưu riêng trong Panel của bạn."
                    : "Tệp Custom Pack sẽ tự động mở tải ngay sau khi thanh toán thành công!"}
            </div>

            <div class="pay-method-card">
                <div class="pay-method-head">
                    <h3>${API.icon("coin")} 1. Thanh toán bằng Ví Coin</h3>
                    <span class="plan-chip">${API.formatCoin(costCoin)}</span>
                </div>
                ${coinActionHtml}
            </div>

            <div class="pay-method-card" style="margin-bottom: 0;">
                <div class="pay-method-head">
                    <h3>${API.icon("bank")} 2. Mua nhanh bằng Bank (VietQR)</h3>
                    <span class="plan-chip">${API.formatVnd(totalVnd)}</span>
                </div>
                <p style="font-size:12.5px; color:var(--text-muted); margin-bottom:10px;">
                    Hệ thống tự động giữ chỗ sản phẩm trong 15 phút để bạn chuyển khoản — thanh toán xong mở khóa tài khoản ngay!
                </p>
                <button type="button" class="btn btn-outline btn-block" id="btnBuyListingBank">
                    Tạo mã VietQR Mua Ngay (${API.formatVnd(totalVnd)})
                </button>
            </div>
        `;

        document.getElementById("buyQtyMinus")?.addEventListener("click", () => openListingCheckoutModal(item.id, qty - 1));
        document.getElementById("buyQtyPlus")?.addEventListener("click", () => openListingCheckoutModal(item.id, qty + 1));
        document.getElementById("btnBuyListingCoin")?.addEventListener("click", (e) => executeListingCoinBuy(item, e.currentTarget, qty));
        document.getElementById("btnSwitchListingBank")?.addEventListener("click", (e) => executeListingBankBuy(item, e.currentTarget, qty));
        document.getElementById("btnBuyListingBank")?.addEventListener("click", (e) => executeListingBankBuy(item, e.currentTarget, qty));
        document.getElementById("checkoutModal").classList.add("open");
    }

    async function refreshPublicMarketplace() {
        const res = await API.request("/api/marketplace/listings", { silentAuthCheck: true });
        if (res.ok && res.data?.success) {
            if (Array.isArray(res.data.listings)) marketplaceListings = res.data.listings;
            if (Array.isArray(res.data.boost_packages)) boostPackages = res.data.boost_packages;
            renderMarketplace(true);
        }
    }

    // ==================== CHECKOUT MODAL CHO BOOST SERVER DISCORD ====================
    // Quy tắc: NGƯỜI MUA PHẢI THANH TOÁN TRƯỚC -> SAU KHI THANH TOÁN MỚI HIỆN MỤC GỬI LINK DISCORD!

    function handleBuyBoostClick(packageId) {
        const pkg = getBoostPackageById(packageId);
        if (!pkg) {
            API.showToast("Gói Boost này không còn khả dụng!", "error");
            return;
        }
        if (!currentUser) {
            openAuthModal("login", { type: "buy_boost", packageId: pkg.id });
            return;
        }
        openBoostCheckoutModal(pkg.id);
    }

    function openBoostCheckoutModal(packageId) {
        const pkg = getBoostPackageById(packageId);
        if (!pkg || !currentUser) return;

        const body = document.getElementById("checkoutModalBody");
        const title = document.getElementById("checkoutModalTitle");
        title.textContent = "Thanh toán — Boost Server Discord";

        const costCoin = Number(pkg.price_coin || API.vndToCoin(pkg.price_vnd));
        const userCoins = Number(currentUser.coin_balance || 0);
        const hasEnoughCoin = userCoins >= costCoin;
        const shortfallCoin = Math.max(0, costCoin - userCoins);
        const rate = Number(CFG.COIN_RATE_VND || 1);
        const suggestedTopupVnd = Math.max(10000, Math.ceil((shortfallCoin * rate) / 1000) * 1000);

        const coinActionHtml = hasEnoughCoin
            ? `<button type="button" class="btn btn-primary btn-block" id="btnBuyBoostCoin">Thanh toán ngay (${API.formatCoin(costCoin)})</button>`
            : `
                <div class="alert-box alert-warn" style="margin-bottom: 10px;">
                    Số dư ví còn thiếu <strong>${API.formatCoin(shortfallCoin)}</strong> để mua gói Boost này.
                </div>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                    <a href="./panel.html?tab=topup&amount=${suggestedTopupVnd}" class="btn btn-outline btn-sm btn-block">Nạp thêm Coin</a>
                    <button type="button" class="btn btn-primary btn-sm btn-block" id="btnSwitchBoostBank">Mua nhanh Bank</button>
                </div>
            `;

        body.innerHTML = `
            <div class="bank-info-list" style="margin-bottom: 14px;">
                <div class="bank-row">
                    <span class="bank-row-label">Gói dịch vụ</span>
                    <span class="bank-row-val">${API.escapeHtml(pkg.title)}</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Chi tiết</span>
                    <span class="bank-row-val">${Number(pkg.boost_count || 14)} Boost • ${API.escapeHtml(pkg.duration_label || "1 Tháng")}</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Giá thanh toán</span>
                    <span class="bank-row-val" style="color:var(--gold);">${API.formatVnd(pkg.price_vnd)} / ${API.formatCoin(costCoin)}</span>
                </div>
                <div class="bank-row">
                    <span class="bank-row-label">Số dư ví hiện tại</span>
                    <span class="bank-row-val mono">${API.formatCoin(userCoins)}</span>
                </div>
            </div>

            <div class="alert-box alert-warn" style="margin-bottom: 14px;">
                <strong>Lưu ý:</strong> Hoàn tất thanh toán trước — ngay sau khi thanh toán thành công, hệ thống sẽ mở ngay mục <strong>gửi link mời Server Discord</strong> để đội ngũ tiến hành Boost cho bạn!
            </div>

            <div class="pay-method-card">
                <div class="pay-method-head">
                    <h3>${API.icon("coin")} 1. Thanh toán bằng Ví Coin</h3>
                    <span class="plan-chip">${API.formatCoin(costCoin)}</span>
                </div>
                <p style="font-size:12.5px; color:var(--text-muted); margin-bottom:12px;">
                    Trừ trực tiếp ví Coin và mở ngay khung gửi link mời Server Discord.
                </p>
                ${coinActionHtml}
            </div>

            <div class="pay-method-card" style="margin-bottom:0;">
                <div class="pay-method-head">
                    <h3>${API.icon("bank")} 2. Mua nhanh bằng Bank (Không cần nạp Coin)</h3>
                    <span class="plan-chip">${API.formatVnd(pkg.price_vnd)}</span>
                </div>
                <p style="font-size:12.5px; color:var(--text-muted); margin-bottom:12px;">
                    Quét VietQR đúng số tiền — tiền vào là mở ngay khung gửi link mời Server Discord.
                </p>
                <button type="button" class="btn btn-outline btn-block" id="btnBuyBoostBank">
                    Tạo mã VietQR Mua Ngay (${API.formatVnd(pkg.price_vnd)})
                </button>
            </div>
        `;

        document.getElementById("btnBuyBoostCoin")?.addEventListener("click", (e) => executeBoostCoinBuy(pkg, e.currentTarget));
        document.getElementById("btnSwitchBoostBank")?.addEventListener("click", (e) => executeBoostBankBuy(pkg, e.currentTarget));
        document.getElementById("btnBuyBoostBank")?.addEventListener("click", (e) => executeBoostBankBuy(pkg, e.currentTarget));
        document.getElementById("checkoutModal").classList.add("open");
    }

    async function executeBoostCoinBuy(pkg, btn) {
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = "Đang thanh toán...";
        try {
            const res = await API.request("/api/boost/buy/coin", {
                method: "POST",
                body: { package_id: pkg.id }
            });
            if (!res.ok || !res.data?.success) {
                if (res.data?.code === "INSUFFICIENT_COINS" && currentUser) {
                    currentUser.coin_balance = Number(res.data.current_coin ?? currentUser.coin_balance);
                    renderNavbar();
                    openBoostCheckoutModal(pkg.id);
                }
                API.showToast(res.data?.message || "Thanh toán thất bại!", "error");
                return;
            }

            currentUser.coin_balance = Number(res.data.coin_balance ?? 0);
            renderNavbar();
            API.showToast("Thanh toán thành công! Hãy dán link mời Server Discord bên dưới.", "success");

            const bo = res.data.boost_order;
            const body = document.getElementById("checkoutModalBody");
            body.innerHTML = `
                <div style="text-align:center; padding: 6px 2px;">
                    <div class="success-icon-circle">${API.icon("checkCircle", "tova-ico-xl")}</div>
                    <h3 style="font-size:20px; color:#059669; margin-bottom:6px;">Thanh toán thành công!</h3>
                    <p style="font-size:13px; color:var(--text-muted); margin-bottom:8px;">
                        Dán link mời Server Discord của bạn vào ô bên dưới để gửi yêu cầu Boost ngay lập tức.
                    </p>
                    ${API.renderBoostLinkFormHtml(bo, "coinBoostLink")}
                    <a href="./panel.html?tab=purchases" class="btn btn-outline btn-block">Mở Panel → Đã mua</a>
                </div>
            `;
            API.bindBoostLinkForm(bo, "coinBoostLink");
        } catch (_) {
            API.showToast("Có lỗi xảy ra khi thanh toán Boost Discord!", "error");
        } finally {
            if (document.body.contains(btn)) {
                btn.disabled = false;
                btn.textContent = orig;
            }
        }
    }

    async function executeBoostBankBuy(pkg, btn) {
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = "Đang tạo mã VietQR...";
        try {
            const res = await API.request("/orders/bank", {
                method: "POST",
                body: { order_type: "BUY_BOOST", package_id: pkg.id }
            });
            if (!res.ok || !res.data?.success || !res.data.order) {
                API.showToast(res.data?.message || "Không thể tạo đơn VietQR!", "error");
                return;
            }
            closeCheckoutModal();
            API.QrModal.open(res.data.order, (_order, newBal) => {
                if (currentUser && Number.isFinite(Number(newBal))) {
                    currentUser.coin_balance = Number(newBal);
                    renderNavbar();
                }
            });
        } catch (_) {
            API.showToast("Có lỗi xảy ra khi tạo đơn VietQR!", "error");
        } finally {
            if (document.body.contains(btn)) {
                btn.disabled = false;
                btn.textContent = orig;
            }
        }
    }

    async function executeListingCoinBuy(item, btn, qty = 1) {
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = "Đang xử lý đơn hàng...";
        try {
            const res = await API.request("/api/marketplace/buy/coin", {
                method: "POST",
                body: { listing_id: item.id, quantity: qty }
            });
            if (!res.ok || !res.data?.success) {
                if (res.data?.code === "INSUFFICIENT_COINS" && currentUser) {
                    currentUser.coin_balance = Number(res.data.current_coin ?? currentUser.coin_balance);
                    renderNavbar();
                    openListingCheckoutModal(item.id, qty);
                } else if (res.status === 409) {
                    await refreshPublicMarketplace();
                    closeCheckoutModal();
                }
                API.showToast(res.data?.message || "Thanh toán thất bại!", "error");
                return;
            }

            currentUser.coin_balance = Number(res.data.coin_balance ?? 0);
            renderNavbar();
            await refreshPublicMarketplace();
            API.showToast("Mua thành công! Thông tin đã được mở khóa.", "success");

            const bought = res.data.item || {};
            const body = document.getElementById("checkoutModalBody");
            if (bought.category === "ACC_PREMIUM") {
                const accList = Array.isArray(bought.accounts) && bought.accounts.length
                    ? bought.accounts
                    : [{ account_email: bought.account_email, account_password: bought.account_password }];
                const accBlocksHtml = accList.map((a, idx) => `
                    <div class="bank-info-list" style="margin-bottom:12px; text-align:left;">
                        ${accList.length > 1 ? `<div class="bank-row"><span class="bank-row-label" style="font-weight:800; color:var(--orange);">Acc Premium #${idx + 1}</span><span></span></div>` : ""}
                        <div class="bank-row">
                            <span class="bank-row-label">Gmail Acc</span>
                            <span class="bank-row-val">
                                <span class="mono" style="color:var(--gold);">${API.escapeHtml(a.account_email || "")}</span>
                                <button type="button" class="btn btn-outline btn-sm" data-copy-bought-email="${idx}">Copy</button>
                            </span>
                        </div>
                        <div class="bank-row">
                            <span class="bank-row-label">Mật khẩu</span>
                            <span class="bank-row-val">
                                <span class="mono" style="color:var(--gold);">${API.escapeHtml(a.account_password || "")}</span>
                                <button type="button" class="btn btn-primary btn-sm" data-copy-bought-pass="${idx}">Copy</button>
                            </span>
                        </div>
                    </div>
                `).join("");

                body.innerHTML = `
                    <div style="text-align:center; padding: 8px 4px;">
                        <div class="success-icon-circle">${API.icon("checkCircle", "tova-ico-xl")}</div>
                        <h3 style="font-size:20px; color:#059669; margin-bottom:6px;">Mua ${accList.length > 1 ? `${accList.length}x ` : ""}Acc Premium thành công!</h3>
                        <p style="font-size:13.5px; color:var(--text-muted); margin-bottom:14px;">
                            Dưới đây là thông tin đăng nhập đầy đủ của <strong>${API.escapeHtml(bought.title || "Acc Premium")}</strong> (cũng đã được lưu tại mục <b>Panel → Đã mua</b>).
                        </p>
                        ${accBlocksHtml}
                        <a href="./panel.html?tab=purchases" class="btn btn-primary btn-block">Mở Panel → Đã mua</a>
                    </div>
                `;
                body.querySelectorAll("[data-copy-bought-email]").forEach(b => {
                    b.addEventListener("click", () => {
                        const a = accList[Number(b.dataset.copyBoughtEmail)];
                        if (a) API.copyToClipboard(a.account_email || "", "Gmail Acc Premium");
                    });
                });
                body.querySelectorAll("[data-copy-bought-pass]").forEach(b => {
                    b.addEventListener("click", () => {
                        const a = accList[Number(b.dataset.copyBoughtPass)];
                        if (a) API.copyToClipboard(a.account_password || "", "Mật khẩu Acc Premium");
                    });
                });
            } else if (bought.has_file) {
                body.innerHTML = `
                    <div style="text-align:center; padding: 8px 4px;">
                        <div class="success-icon-circle">${API.icon("checkCircle", "tova-ico-xl")}</div>
                        <h3 style="font-size:20px; color:#059669; margin-bottom:6px;">Mua Custom Pack thành công!</h3>
                        <p style="font-size:13.5px; color:var(--text-muted); margin-bottom:14px;">
                            Tệp <strong>${API.escapeHtml(bought.pack_filename || "CustomPack.zip")}</strong> (${API.formatBytes(bought.pack_file_size)}) đã mở khóa cho tài khoản của bạn.
                        </p>
                        <div style="display:grid; gap:10px;">
                            <button type="button" class="btn btn-primary btn-block" id="downloadBoughtPackBtn">
                                ${API.icon("download")} Tải xuống tệp Custom Pack
                            </button>
                            <a href="./panel.html?tab=purchases" class="btn btn-outline btn-block">Mở Panel → Đã mua</a>
                        </div>
                    </div>
                `;
                document.getElementById("downloadBoughtPackBtn")?.addEventListener("click", (e) => API.downloadPack(bought.id, e.currentTarget));
            } else {
                body.innerHTML = `
                    <div style="text-align:center; padding: 8px 4px;">
                        <div class="success-icon-circle">${API.icon("checkCircle", "tova-ico-xl")}</div>
                        <h3 style="font-size:20px; color:#059669; margin-bottom:6px;">Mua Custom Pack thành công!</h3>
                        <div class="bank-info-list" style="margin:14px 0 16px; text-align:left;">
                            <div class="bank-row">
                                <span class="bank-row-label">Nội dung / Link</span>
                                <span class="bank-row-val">
                                    <span class="mono" style="word-break:break-all;">${API.escapeHtml(bought.delivery_content || "")}</span>
                                    <button type="button" class="btn btn-primary btn-sm" id="copyBoughtPack">Copy</button>
                                </span>
                            </div>
                        </div>
                        <a href="./panel.html?tab=purchases" class="btn btn-primary btn-block">Mở Panel → Đã mua</a>
                    </div>
                `;
                document.getElementById("copyBoughtPack")?.addEventListener("click", () => API.copyToClipboard(bought.delivery_content || "", "Nội dung Custom Pack"));
            }
        } catch (_) {
            API.showToast("Có lỗi xảy ra khi mua sản phẩm!", "error");
        } finally {
            if (document.body.contains(btn)) {
                btn.disabled = false;
                btn.textContent = orig;
            }
        }
    }

    async function executeListingBankBuy(item, btn, qty = 1) {
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = "Đang tạo mã VietQR...";
        try {
            const res = await API.request("/orders/bank", {
                method: "POST",
                body: { order_type: "BUY_LISTING", listing_id: item.id, quantity: qty }
            });
            if (!res.ok || !res.data?.success || !res.data.order) {
                if (res.status === 409) {
                    await refreshPublicMarketplace();
                    closeCheckoutModal();
                }
                API.showToast(res.data?.message || "Không thể tạo đơn VietQR!", "error");
                return;
            }
            closeCheckoutModal();
            await refreshPublicMarketplace();
            API.QrModal.open(res.data.order, async (_order, newBal) => {
                if (currentUser && Number.isFinite(Number(newBal))) {
                    currentUser.coin_balance = Number(newBal);
                    renderNavbar();
                }
                await refreshPublicMarketplace();
            });
        } catch (_) {
            API.showToast("Có lỗi xảy ra khi tạo đơn VietQR!", "error");
        } finally {
            if (document.body.contains(btn)) {
                btn.disabled = false;
                btn.textContent = orig;
            }
        }
    }

    // ==================== BIND EVENTS & INIT ====================

    function bindStaticEvents() {
        // Chặn bấm vào Panel Khách Hàng / Quản Lý Key khi chưa đăng nhập -> hiện ngay hộp thoại Đăng nhập/Đăng ký
        document.querySelectorAll('[data-require-auth="panel"]').forEach(link => {
            link.addEventListener("click", (e) => {
                if (!currentUser) {
                    e.preventDefault();
                    openAuthModal("login", { type: "panel" });
                }
            });
        });

        document.getElementById("authModalCloseBtn")?.addEventListener("click", closeAuthModal);
        document.getElementById("authModal")?.addEventListener("click", (e) => {
            if (e.target.id === "authModal") closeAuthModal();
        });
        document.getElementById("checkoutModalCloseBtn")?.addEventListener("click", closeCheckoutModal);
        document.getElementById("checkoutModal")?.addEventListener("click", (e) => {
            if (e.target.id === "checkoutModal") closeCheckoutModal();
        });

        document.querySelectorAll("[data-auth-tab]").forEach(btn => {
            btn.addEventListener("click", () => switchAuthTab(btn.dataset.authTab));
        });

        // Submit Đăng nhập
        document.getElementById("modalLoginForm")?.addEventListener("submit", async (e) => {
            e.preventDefault();
            const btn = document.getElementById("modalLoginSubmit");
            const identifier = document.getElementById("modalLoginId").value.trim();
            const password = document.getElementById("modalLoginPass").value;
            const origText = btn.textContent;
            btn.disabled = true;
            btn.textContent = "Đang đăng nhập...";

            try {
                const res = await API.request("/auth/login", {
                    method: "POST",
                    body: { identifier, password }
                });
                if (!res.ok || !res.data?.success) {
                    showAuthError(res.data?.message || "Sai tài khoản hoặc mật khẩu!");
                    return;
                }
                API.showToast("Đăng nhập thành công!", "success");
                onAuthCompleted(res.data.user);
            } catch (_) {
                showAuthError("Có lỗi xảy ra khi đăng nhập!");
            } finally {
                btn.disabled = false;
                btn.textContent = origText;
            }
        });

        // Submit Đăng ký
        document.getElementById("modalRegisterForm")?.addEventListener("submit", async (e) => {
            e.preventDefault();
            const username = document.getElementById("modalRegUser").value.trim();
            const email = document.getElementById("modalRegEmail").value.trim();
            const password = document.getElementById("modalRegPass").value;
            const confirm_password = document.getElementById("modalRegConfirm").value;

            if (password.length < 8) {
                showAuthError("Mật khẩu phải có tối thiểu 8 ký tự!");
                return;
            }
            if (password !== confirm_password) {
                showAuthError("Mật khẩu xác nhận không khớp!");
                return;
            }

            const btn = document.getElementById("modalRegSubmit");
            const origText = btn.textContent;
            btn.disabled = true;
            btn.textContent = "Đang tạo tài khoản...";

            try {
                const res = await API.request("/auth/register", {
                    method: "POST",
                    body: { username, email, password, confirm_password }
                });
                if (!res.ok || !res.data?.success) {
                    showAuthError(res.data?.message || "Đăng ký thất bại!");
                    return;
                }
                API.showToast("Đăng ký tài khoản thành công!", "success");
                onAuthCompleted(res.data.user);
            } catch (_) {
                showAuthError("Có lỗi xảy ra khi đăng ký tài khoản!");
            } finally {
                btn.disabled = false;
                btn.textContent = origText;
            }
        });
    }

    async function init() {
        renderModules();
        renderPricing(true);
        bindStaticEvents();

        const cfgData = await API.loadPublicConfig();
        marketplaceListings = Array.isArray(cfgData?.marketplace?.listings) ? cfgData.marketplace.listings : [];
        boostPackages = Array.isArray(cfgData?.marketplace?.boost_packages) ? cfgData.marketplace.boost_packages : [];
        API.GoogleAuth.mount("#authModal .google-btn-slot", onAuthCompleted, showAuthError);
        if (CFG.PLUGIN && CFG.PLUGIN.version) {
            const pill = document.getElementById("heroVersionPill");
            if (pill) {
                pill.innerHTML = `${API.icon("flame")} ${API.escapeHtml(CFG.PLUGIN.name || "TovaCore")} v${API.escapeHtml(CFG.PLUGIN.version)} • ${API.escapeHtml(CFG.PLUGIN.mc_version || "Paper & Folia 26.3")}`;
            }
        }
        renderPricing(true);
        renderMarketplace(true);

        currentUser = await API.getMe();
        authCheckDone = true;
        renderNavbar();

        // Đồng bộ lại gói dùng thử nếu user đang đăng nhập đã nhận trial rồi
        if (currentUser && currentUser.trial_eligible === false) {
            await API.loadPublicConfig(true);
            renderPricing(true);
        }

        // Tự động mở lại đúng gói hoặc yêu cầu đăng nhập vào Panel nếu quay về từ query
        const params = new URLSearchParams(window.location.search);
        const buyPlan = params.get("buy");
        const needAuth = params.get("need_auth");
        if (buyPlan && getPlanById(buyPlan)) {
            handleBuyClick(buyPlan);
        } else if (needAuth === "panel" && !currentUser) {
            openAuthModal("login", { type: "panel" });
        }
    }

    document.addEventListener("DOMContentLoaded", init);
})();
