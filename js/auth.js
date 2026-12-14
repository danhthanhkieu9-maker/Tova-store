/**
 * Logic Trang Đăng nhập / Đăng ký / Google OAuth 2.0 (auth.html)
 */
(function () {
    const API = window.TovaStore;
    const params = new URLSearchParams(window.location.search);

    function getSafeDestination() {
        const buyPlan = params.get("buy");
        if (buyPlan && /^[a-zA-Z0-9_-]{1,20}$/.test(buyPlan)) {
            return `./index.html?buy=${encodeURIComponent(buyPlan)}`;
        }
        const redirect = String(params.get("redirect") || "").trim().replace(/^\.\//, "");
        if (redirect && /^(index|panel)\.html(\?[a-zA-Z0-9_=&%-]*)?$/.test(redirect)) {
            return `./${redirect}`;
        }
        return "./panel.html";
    }

    function showError(msg) {
        const box = document.getElementById("authErrorBox");
        if (!box) return;
        box.textContent = msg;
        box.style.display = "block";
    }

    function clearError() {
        const box = document.getElementById("authErrorBox");
        if (box) box.style.display = "none";
    }

    function switchTab(mode) {
        clearError();
        const isRegister = mode === "register";
        document.querySelectorAll("[data-tab]").forEach(btn => {
            btn.classList.toggle("active", btn.dataset.tab === mode);
        });
        document.getElementById("loginForm").style.display = isRegister ? "none" : "block";
        document.getElementById("registerForm").style.display = isRegister ? "block" : "none";

        const heading = document.getElementById("authHeading");
        const sub = document.getElementById("authSubHeading");
        if (heading) heading.textContent = isRegister ? "Tạo tài khoản mới" : "Chào mừng trở lại";
        if (sub) {
            sub.textContent = isRegister
                ? "Đăng ký miễn phí để mua Key, Acc Premium, nạp Coin và quản lý đơn hàng trên TovaStore."
                : "Đăng nhập để mua sản phẩm và quản lý tài khoản TovaStore của bạn.";
        }
    }

    function redirectAfterAuth() {
        window.location.href = getSafeDestination();
    }

    async function init() {
        // Bắt đầu từ tab Đăng ký nếu có ?mode=register
        const initialMode = params.get("mode") === "register" ? "register" : "login";
        switchTab(initialMode);

        // Hiện thông báo ngữ cảnh nếu được chuyển sang từ nút Mua hoặc từ Panel
        const noteEl = document.getElementById("authRedirectNote");
        if (params.get("buy") && noteEl) {
            noteEl.textContent = "Vui lòng đăng nhập hoặc đăng ký — bạn sẽ được chuyển về đúng gói đang chọn.";
            noteEl.style.display = "block";
        } else if (params.get("redirect") && noteEl) {
            noteEl.textContent = "Vui lòng đăng nhập để truy cập Panel Khách hàng của bạn.";
            noteEl.style.display = "block";
        }

        document.querySelectorAll("[data-tab]").forEach(btn => {
            btn.addEventListener("click", () => switchTab(btn.dataset.tab));
        });

        await API.loadPublicConfig();

        // Mount nút "Tiếp tục với Google" trên cả 2 tab Đăng nhập & Đăng ký
        API.GoogleAuth.mount(".google-btn-slot", () => {
            setTimeout(redirectAfterAuth, 250);
        }, showError);

        // Nếu đã có phiên hợp lệ thì chuyển thẳng tới đích
        const me = await API.getMe();
        if (me) {
            redirectAfterAuth();
            return;
        }

        // Form Đăng nhập thường
        document.getElementById("loginForm").addEventListener("submit", async (e) => {
            e.preventDefault();
            clearError();
            const btn = document.getElementById("loginSubmitBtn");
            const identifier = document.getElementById("loginIdentifier").value.trim();
            const password = document.getElementById("loginPassword").value;
            const origText = btn.textContent;

            btn.disabled = true;
            btn.textContent = "Đang xác thực...";

            try {
                const res = await API.request("/auth/login", {
                    method: "POST",
                    body: { identifier, password }
                });
                if (!res.ok || !res.data?.success) {
                    showError(res.data?.message || "Sai tài khoản hoặc mật khẩu!");
                    return;
                }
                API.showToast("Đăng nhập thành công!", "success");
                setTimeout(redirectAfterAuth, 250);
            } catch (_) {
                showError("Có lỗi xảy ra khi đăng nhập!");
            } finally {
                btn.disabled = false;
                btn.textContent = origText;
            }
        });

        // Form Đăng ký tài khoản
        document.getElementById("registerForm").addEventListener("submit", async (e) => {
            e.preventDefault();
            clearError();
            const username = document.getElementById("regUsername").value.trim();
            const email = document.getElementById("regEmail").value.trim();
            const password = document.getElementById("regPassword").value;
            const confirm_password = document.getElementById("regConfirm").value;

            if (password.length < 8) {
                showError("Mật khẩu phải có tối thiểu 8 ký tự!");
                return;
            }
            if (password !== confirm_password) {
                showError("Mật khẩu xác nhận không khớp!");
                return;
            }

            const btn = document.getElementById("regSubmitBtn");
            const origText = btn.textContent;
            btn.disabled = true;
            btn.textContent = "Đang khởi tạo tài khoản...";

            try {
                const res = await API.request("/auth/register", {
                    method: "POST",
                    body: { username, email, password, confirm_password }
                });
                if (!res.ok || !res.data?.success) {
                    showError(res.data?.message || "Đăng ký tài khoản thất bại!");
                    return;
                }
                API.showToast("Tạo tài khoản thành công!", "success");
                setTimeout(redirectAfterAuth, 250);
            } catch (_) {
                showError("Có lỗi xảy ra khi tạo tài khoản!");
            } finally {
                btn.disabled = false;
                btn.textContent = origText;
            }
        });
    }

    document.addEventListener("DOMContentLoaded", init);
})();
