/**
 * Bộ kiểm thử tự động cho TovaCore Store Worker + D1 SQLite (dùng chung bảng `keys`)
 * Chạy: node store-worker/test_store.mjs
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const licenseSchemaPath = "/data/user/0/ai.antigem/files/home/.gemini/antigravity-cli/scratch/TovaCore-v1.2.4/Cloudflare_Worker_Server/schema.sql";
const storeSchemaPath = path.join(__dirname, "store_schema.sql");
const workerPath = path.join(__dirname, "worker.js");

const workerMod = await import("data:text/javascript;base64," + Buffer.from(fs.readFileSync(workerPath, "utf8")).toString("base64"));

// Khởi tạo SQLite in-memory với ĐÚNG schema bảng `keys` của TovaCore License + `store_schema.sql`
const sqlite = new DatabaseSync(":memory:");
sqlite.exec("PRAGMA foreign_keys = ON;");
sqlite.exec(fs.readFileSync(licenseSchemaPath, "utf8"));
sqlite.exec(fs.readFileSync(storeSchemaPath, "utf8"));

function makeD1(db) {
    function prepare(sql) {
        let params = [];
        const stmt = {
            sql,
            bind(...args) { params = args; return stmt; },
            async first() {
                const row = db.prepare(sql).get(...params);
                return row === undefined ? null : row;
            },
            async all() {
                return { results: db.prepare(sql).all(...params) };
            },
            async run() {
                const info = db.prepare(sql).run(...params);
                return { success: true, meta: { changes: Number(info.changes) } };
            },
            _execRaw() {
                const s = db.prepare(sql);
                if (/^\s*SELECT\b/i.test(sql) || /\bRETURNING\b/i.test(sql)) {
                    return { results: s.all(...params) };
                }
                const info = s.run(...params);
                return { success: true, meta: { changes: Number(info.changes) } };
            }
        };
        return stmt;
    }
    return {
        prepare,
        async batch(stmts) {
            db.exec("BEGIN");
            try {
                const out = stmts.map(s => s._execRaw());
                db.exec("COMMIT");
                return out;
            } catch (e) {
                db.exec("ROLLBACK");
                throw e;
            }
        }
    };
}

// Tạo cặp khóa RSA mô phỏng Google JWKS để test xác minh chữ ký RS256 thật 100%
const googleKeyPair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const googlePubJwk = { ...googleKeyPair.publicKey.export({ format: "jwk" }), kid: "test-google-kid-1", alg: "RS256", use: "sig" };

function signFakeGoogleIdToken(payloadObj) {
    const header = { alg: "RS256", typ: "JWT", kid: "test-google-kid-1" };
    const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
    const signingInput = `${b64u(header)}.${b64u(payloadObj)}`;
    const sig = crypto.sign("RSA-SHA256", Buffer.from(signingInput), googleKeyPair.privateKey).toString("base64url");
    return `${signingInput}.${sig}`;
}

const env = {
    DB: makeD1(sqlite),
    COIN_RATE_VND: "1",
    COOKIE_SAMESITE: "Lax",
    FRONTEND_ORIGIN: "https://danhthanhkieu9-maker.github.io/Tova-store/",
    GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
    STORE_SESSION_SECRET: "s".repeat(48),
    BANK_WEBHOOK_SECRET: "wh_secret_998877665544332211",
    BANK_ID: "MB",
    BANK_ACCOUNT_NO: "0123456789",
    BANK_ACCOUNT_NAME: "KIEU SHADOW",
    __customFetch: async (url) => {
        if (url.includes("googleapis.com/oauth2/v3/certs")) {
            return new Response(JSON.stringify({ keys: [googlePubJwk] }), {
                status: 200,
                headers: { "Content-Type": "application/json", "Cache-Control": "max-age=3600" }
            });
        }
        throw new Error("Unexpected fetch: " + url);
    }
};

function assert(cond, msg) {
    if (!cond) throw new Error("ASSERT FAILED: " + msg);
}

async function req(method, urlPath, { body, cookie, headers = {} } = {}) {
    const hdrs = { "CF-Connecting-IP": "10.10.10.1", "Origin": "https://danhthanhkieu9-maker.github.io", ...headers };
    if (body !== undefined) hdrs["Content-Type"] = "application/json";
    if (cookie) hdrs["Cookie"] = cookie;
    const r = await workerMod.default.fetch(new Request("https://store.example.workers.dev" + urlPath, {
        method,
        headers: hdrs,
        body: body !== undefined ? JSON.stringify(body) : undefined
    }), env, {});
    const json = await r.json();
    const setCookie = r.headers.get("Set-Cookie");
    return { status: r.status, json, setCookie };
}

console.log("=== BẮT ĐẦU KIỂM THỬ TOVACORE STORE WORKER ===");

// TEST 1: Từ chối mua / xem key khi chưa đăng nhập (401)
const unauthBuy = await req("POST", "/api/purchase/coin", { body: { plan_id: "30d" } });
assert(unauthBuy.status === 401, "Expected 401 when unauthenticated buy, got " + unauthBuy.status);
const unauthKeys = await req("GET", "/api/me/keys");
assert(unauthKeys.status === 401, "Expected 401 on /api/me/keys without login");
console.log("[PASS 1] Chặn mua hàng và truy cập Panel khi chưa đăng nhập (HTTP 401)");

// TEST 2: Đăng ký User A + PBKDF2-SHA256 + Đăng nhập lại + Cookie HMAC-SHA256
const regA = await req("POST", "/api/auth/register", {
    body: { username: "player_alpha", email: "alpha@example.com", password: "Password123!", confirm_password: "Password123!" }
});
assert(regA.status === 201 && regA.json.success, "Register A failed: " + JSON.stringify(regA.json));
assert(regA.setCookie.includes("HttpOnly") && regA.setCookie.includes("Secure") && regA.setCookie.includes("SameSite=Lax"), "Cookie flags weak");
const rowA = sqlite.prepare("SELECT password_hash FROM users WHERE username = ?").get("player_alpha");
assert(rowA.password_hash.startsWith("pbkdf2_sha256$100000$"), "Password not PBKDF2-SHA256 hashed!");

const loginWrong = await req("POST", "/api/auth/login", { body: { identifier: "alpha@example.com", password: "WrongPassword" } });
assert(loginWrong.status === 401, "Wrong password should return 401");

const loginA = await req("POST", "/api/auth/login", { body: { identifier: "player_alpha", password: "Password123!" } });
assert(loginA.status === 200 && loginA.json.success, "Login A failed");
const cookieA = loginA.setCookie.split(";")[0];
console.log("[PASS 2] Đăng ký, băm PBKDF2-SHA256, đăng nhập và cấp cookie HMAC-SHA256");

// TEST 3: Đăng nhập bằng Google OAuth 2.0 (xác minh chữ ký RS256 JWKS thật) -> Tạo User B
const nowSec = Math.floor(Date.now() / 1000);
const validGoogleJwt = signFakeGoogleIdToken({
    iss: "https://accounts.google.com",
    aud: env.GOOGLE_CLIENT_ID,
    sub: "google-sub-beta-999",
    email: "beta@gmail.com",
    email_verified: true,
    name: "Beta Gamer",
    iat: nowSec - 10,
    exp: nowSec + 3600
});
const gLoginB = await req("POST", "/api/auth/google", { body: { credential: validGoogleJwt } });
assert(gLoginB.status === 200 && gLoginB.json.success && gLoginB.json.user.email === "beta@gmail.com", "Google login B failed: " + JSON.stringify(gLoginB.json));
const cookieB = gLoginB.setCookie.split(";")[0];

// Reject tampered Google token with wrong aud
const badAudJwt = signFakeGoogleIdToken({
    iss: "https://accounts.google.com",
    aud: "wrong-client-id",
    sub: "hacker",
    email: "h@gmail.com",
    email_verified: true,
    iat: nowSec - 10,
    exp: nowSec + 3600
});
const gBad = await req("POST", "/api/auth/google", { body: { credential: badAudJwt } });
assert(gBad.status === 401, "Bad aud Google JWT must be 401");
console.log("[PASS 3] Đăng nhập Google OAuth 2.0 (xác minh chữ ký RSA RS256 JWKS + aud + email_verified)");

// TEST 4: Nạp Coin qua Webhook SePay + Chống trùng lặp bank_tx_id
const topupOrderRes = await req("POST", "/api/orders/bank", { cookie: cookieA, body: { order_type: "TOPUP_COIN", amount_vnd: 200000 } });
assert(topupOrderRes.status === 201 && topupOrderRes.json.order.order_code.startsWith("TVNAP"), "Topup order failed");
assert(topupOrderRes.json.order.qr_url.includes("img.vietqr.io/image/MB-0123456789-compact2.png"), "VietQR URL invalid");
const topupCode = topupOrderRes.json.order.order_code;

// Webhook thiếu secret -> 401
const badWh = await req("POST", "/api/webhook/bank", { body: { id: 1001, transferType: "in", transferAmount: 200000, content: topupCode } });
assert(badWh.status === 401, "Webhook without secret must return 401");

// Webhook SePay hợp lệ lần 1 -> cộng đúng 200.000 Coin
const wh1 = await req("POST", "/api/webhook/bank", {
    headers: { Authorization: "Apikey " + env.BANK_WEBHOOK_SECRET },
    body: { id: 1001, transferType: "in", transferAmount: 200000, content: `Chuyen tien ${topupCode} nap coin` }
});
assert(wh1.status === 200 && wh1.json.results[0].matched === true && wh1.json.results[0].added_coins === 200000, "SePay webhook 1 failed: " + JSON.stringify(wh1.json));

// Gửi LẠI đúng giao dịch đó lần 2 -> chống trùng, KHÔNG cộng lại!
const wh2 = await req("POST", "/api/webhook/bank", {
    headers: { Authorization: "Apikey " + env.BANK_WEBHOOK_SECRET },
    body: { id: 1001, transferType: "in", transferAmount: 200000, content: `Chuyen tien ${topupCode} nap coin` }
});
assert(wh2.status === 200 && wh2.json.results[0].duplicate === true, "Duplicate bank_tx_id was NOT blocked!");
const meAfterTopup = await req("GET", "/api/me", { cookie: cookieA });
assert(meAfterTopup.json.user.coin_balance === 200000, "Expected 200000 coins, got " + meAfterTopup.json.user.coin_balance);
console.log("[PASS 4] Nạp Coin VietQR + Webhook SePay + Chống xử lý trùng bank_tx_id");

// TEST 5: Mua Key bằng Coin + Chống âm Coin khi thiếu số dư
const buyA = await req("POST", "/api/purchase/coin", { cookie: cookieA, body: { plan_id: "30d" } });
assert(buyA.status === 200 && buyA.json.success && buyA.json.key.license_key.startsWith("TOVA-"), "Buy coin failed: " + JSON.stringify(buyA.json));
assert(buyA.json.coin_balance === 101000, "Balance should be 101000, got " + buyA.json.coin_balance);
const keyA = buyA.json.key.license_key;

// Thử mua gói 799.000 khi chỉ còn 101.000 Coin -> phải từ chối và KHÔNG bị âm Coin
const buyFail = await req("POST", "/api/purchase/coin", { cookie: cookieA, body: { plan_id: "lifetime" } });
assert(buyFail.status === 400 && buyFail.json.code === "INSUFFICIENT_COINS" && buyFail.json.shortfall_coin === 698000, "Expected INSUFFICIENT_COINS");
const meStill = await req("GET", "/api/me", { cookie: cookieA });
assert(meStill.json.user.coin_balance === 101000, "Coin balance mutated on failed purchase!");
console.log("[PASS 5] Mua Key bằng Coin nguyên tử + Chặn tuyệt đối âm Coin");

// TEST 6: Gia hạn Key bằng Coin (cả khi CÒN HẠN lẫn khi ĐÃ HẾT HẠN)
const beforeExpMs = Date.parse(buyA.json.key.expires_at);
const renewA = await req("POST", "/api/renew/coin", { cookie: cookieA, body: { license_key: keyA, plan_id: "30d" } });
assert(renewA.status === 200 && renewA.json.success, "Renew active key failed: " + JSON.stringify(renewA.json));
const afterExpMs = Date.parse(renewA.json.expires_at);
assert(Math.abs((afterExpMs - beforeExpMs) - 30 * 86400 * 1000) < 5000, "Active key renew did not append +30 days to existing expires_at!");
assert(renewA.json.coin_balance === 2000, "Remaining coins should be 2000, got " + renewA.json.coin_balance);

// Giả lập key đã hết hạn từ 10 ngày trước + nạp thêm Coin + gia hạn -> phải tính từ NOW + 30 ngày
const pastIso = new Date(Date.now() - 10 * 86400 * 1000).toISOString();
sqlite.prepare("UPDATE keys SET expires_at = ? WHERE license_key = ?").run(pastIso, keyA);
sqlite.prepare("UPDATE users SET coin_balance = 100000 WHERE username = 'player_alpha'").run();
const renewExpired = await req("POST", "/api/renew/coin", { cookie: cookieA, body: { license_key: keyA, plan_id: "30d" } });
assert(renewExpired.status === 200 && renewExpired.json.success, "Renew expired key failed");
const renewedFromNowDiff = Date.parse(renewExpired.json.expires_at) - Date.now();
assert(renewedFromNowDiff > 29 * 86400 * 1000 && renewedFromNowDiff <= 30.1 * 86400 * 1000, "Expired key renew must start from NOW + 30d");
console.log("[PASS 6] Gia hạn Key bằng Coin (cộng nối tiếp khi còn hạn + tính từ hiện tại khi đã hết hạn)");

// TEST 7: CÁCH LY DỮ LIỆU & TUYỆT ĐỐI KHÔNG LỘ THÔNG TIN LEAK TRONG GET /api/me/keys
// Cố tình gán LOCKED_LEAK + server_id + ip_anomaly_count lên key của User A trong bảng `keys`!
sqlite.prepare(`
    UPDATE keys SET status = 'LOCKED_LEAK', server_id = 'secret_sid_abc123456',
    last_server_ip = '203.0.113.55', leak_count = 3, leak_detected_at = '2026-12-07T01:00:00Z',
    ip_anomaly_count = 5 WHERE license_key = ?
`).run(keyA);

const keysA = await req("GET", "/api/me/keys", { cookie: cookieA });
assert(keysA.status === 200 && keysA.json.keys.length === 1, "User A should see 1 key");
const rawJsonA = JSON.stringify(keysA.json);
for (const forbidden of ["leak", "LEAK", "LOCKED", "server_id", "secret_sid", "last_server_ip", "203.0.113.55", "ip_anomaly", "\"status\""]) {
    assert(!rawJsonA.includes(forbidden), `FORBIDDEN leak field/keyword "${forbidden}" appeared in /api/me/keys JSON: ${rawJsonA}`);
}
// User B tuyệt đối KHÔNG thấy key của User A và KHÔNG được phép gia hạn key của User A!
const keysB = await req("GET", "/api/me/keys", { cookie: cookieB });
assert(keysB.status === 200 && keysB.json.keys.length === 0, "User B must NOT see User A's keys!");
const crossRenew = await req("POST", "/api/renew/coin", { cookie: cookieB, body: { license_key: keyA, plan_id: "30d" } });
assert(crossRenew.status === 404, "User B must NOT be allowed to renew User A's key!");
const crossBankRenew = await req("POST", "/api/orders/bank", { cookie: cookieB, body: { order_type: "DIRECT_RENEW", license_key: keyA, plan_id: "30d" } });
assert(crossBankRenew.status === 404, "User B must NOT create bank renew order for User A's key!");
console.log("[PASS 7] Cách ly tuyệt đối giữa User A / User B & 0 từ khóa leak/LOCKED/server_id/ip_anomaly/status trong /api/me/keys");

// TEST 8: MUA NHANH BẰNG BANK (KHÔNG cần nạp Coin) qua Webhook Casso -> tự cấp Key vào bảng `keys` + `user_keys`
const directBuyOrder = await req("POST", "/api/orders/bank", { cookie: cookieB, body: { order_type: "DIRECT_BUY", plan_id: "90d" } });
assert(directBuyOrder.status === 201 && directBuyOrder.json.order.order_code.startsWith("TVMUA"), "Direct buy bank order failed");
const muaCode = directBuyOrder.json.order.order_code;

// Dùng định dạng Webhook Casso (header secure-token + data array)
const whCassoBuy = await req("POST", "/api/webhook/bank", {
    headers: { "secure-token": env.BANK_WEBHOOK_SECRET },
    body: { error: 0, data: [{ id: 8801, tid: "FT26341001", amount: 249000, description: `TT ${muaCode}` }] }
});
assert(whCassoBuy.status === 200 && whCassoBuy.json.results[0].matched === true, "Casso DIRECT_BUY failed: " + JSON.stringify(whCassoBuy.json));
const keyB = whCassoBuy.json.results[0].license_key;
assert(keyB && keyB.startsWith("TOVA-"), "Direct buy did not issue key!");

// Kiểm tra Polling /api/orders/:orderCode trả trạng thái PAID kèm issued_license_key
const pollBuy = await req("GET", `/api/orders/${muaCode}`, { cookie: cookieB });
assert(pollBuy.status === 200 && pollBuy.json.order.status === "PAID" && pollBuy.json.order.issued_license_key === keyB, "Polling direct buy failed");
// Kiểm tra key có mặt trong cả bảng `keys` (ACTIVE) lẫn `/api/me/keys` của User B
const dbKeyB = sqlite.prepare("SELECT status, owner, expires_at FROM keys WHERE license_key = ?").get(keyB);
assert(dbKeyB && dbKeyB.status === "ACTIVE", "Direct buy key not inserted into shared `keys` table!");
const keysBAfter = await req("GET", "/api/me/keys", { cookie: cookieB });
assert(keysBAfter.json.keys.length === 1 && keysBAfter.json.keys[0].license_key === keyB, "User B panel missing new key");
console.log("[PASS 8] Mua nhanh bằng Bank (Casso Webhook) không qua Coin -> tự cấp key + Polling PAID");

// TEST 9: GIA HẠN NHANH BẰNG BANK (KHÔNG cần nạp Coin) -> tự cộng ngày / nâng cấp Vĩnh Viễn
const directRenewOrder = await req("POST", "/api/orders/bank", {
    cookie: cookieB,
    body: { order_type: "DIRECT_RENEW", license_key: keyB, plan_id: "lifetime" }
});
assert(directRenewOrder.status === 201 && directRenewOrder.json.order.order_code.startsWith("TVGH"), "Direct renew bank order failed");
const ghCode = directRenewOrder.json.order.order_code;

const whDirectRenew = await req("POST", "/api/webhook/bank", {
    headers: { Authorization: "Apikey " + env.BANK_WEBHOOK_SECRET },
    body: { id: 9902, transferType: "in", transferAmount: 699000, content: `Gia han ${ghCode}` }
});
assert(whDirectRenew.status === 200 && whDirectRenew.json.results[0].matched === true && whDirectRenew.json.results[0].expires_at === null, "Direct renew bank failed");

const keysBLifetime = await req("GET", "/api/me/keys", { cookie: cookieB });
assert(keysBLifetime.json.keys[0].is_lifetime === true && keysBLifetime.json.keys[0].expires_at === null, "Key B was not upgraded to lifetime!");

// Kiểm tra lịch sử giao dịch cá nhân & Cron cleanup
const histB = await req("GET", "/api/me/history", { cookie: cookieB });
assert(histB.status === 200 && histB.json.logs.length === 2, "Expected 2 history records for User B");
await workerMod.default.scheduled({}, env, { waitUntil: p => p });
console.log("[PASS 9] Gia hạn nhanh bằng Bank (nâng cấp Vĩnh Viễn) + Lịch sử giao dịch + Cron bảo trì");

// TEST 10: TẢI PLUGIN (.jar) — Chỉ cho phép người dùng đã đăng nhập & có ít nhất 1 Key còn hạn
// 10a. Chưa đăng nhập -> 401
const dlUnauth = await req("GET", "/api/download/plugin?check=1");
assert(dlUnauth.status === 401, "Unauth download should be 401");

// 10b. Tài khoản mới chưa mua Key -> 403 NO_ACTIVE_KEY
const regC = await req("POST", "/api/auth/register", {
    body: { username: "khach_c", email: "c@example.com", password: "Password1234", confirm_password: "Password1234" }
});
const cookieC = regC.setCookie.split(";")[0];
const dlNoKey = await req("GET", "/api/download/plugin?check=1", { cookie: cookieC });
assert(dlNoKey.status === 403 && dlNoKey.json.code === "NO_ACTIVE_KEY", "User without key must get 403 NO_ACTIVE_KEY");

// 10c. User B (có Key Vĩnh Viễn) tải qua R2 PLUGIN_BUCKET
const fakeJarBytes = new TextEncoder().encode("PK\x03\x04FAKE_TOVACORE_JAR_BINARY");
env.PLUGIN_BUCKET = {
    async get(key) {
        if (key !== "TovaCore-v1.2.4.jar") return null;
        return { body: fakeJarBytes, size: fakeJarBytes.byteLength };
    }
};
const dlCheckOk = await req("GET", "/api/download/plugin?check=1", { cookie: cookieB });
assert(dlCheckOk.status === 200 && dlCheckOk.json.ready === true && dlCheckOk.json.filename === "TovaCore-v1.2.4.jar", "Download check failed");

const rawDlR2 = await workerMod.default.fetch(new Request("https://store.example.workers.dev/api/download/plugin", {
    method: "GET",
    headers: { "CF-Connecting-IP": "10.10.10.1", "Origin": "https://tovacore.pages.dev", "Cookie": cookieB }
}), env, {});
assert(rawDlR2.status === 200, "R2 download expected 200, got " + rawDlR2.status);
assert((rawDlR2.headers.get("Content-Disposition") || "").includes("TovaCore-v1.2.4.jar"), "Missing attachment filename header");
const dlBuf = new Uint8Array(await rawDlR2.arrayBuffer());
assert(dlBuf.byteLength === fakeJarBytes.byteLength, "Downloaded JAR size mismatch");

// 10d. Chế độ PLUGIN_DOWNLOAD_URL (302 Redirect khi không dùng R2)
delete env.PLUGIN_BUCKET;
env.PLUGIN_DOWNLOAD_URL = "https://releases.example.com/TovaCore-v1.2.4.jar";
const rawDlExt = await workerMod.default.fetch(new Request("https://store.example.workers.dev/api/download/plugin", {
    method: "GET",
    headers: { "CF-Connecting-IP": "10.10.10.1", "Origin": "https://tovacore.pages.dev", "Cookie": cookieB }
}), env, {});
assert(rawDlExt.status === 302 && rawDlExt.headers.get("Location") === env.PLUGIN_DOWNLOAD_URL, "External URL redirect failed");
console.log("[PASS 10] Tải Plugin (.jar) bảo vệ theo Key còn hạn (401 chưa login / 403 chưa mua / 200 R2 stream / 302 URL)");

// TEST 11: CORS CHÉO TÊN MIỀN GITHUB PAGES (OPTIONS 204 + Max-Age 86400 + localhost + CORS trên lỗi 401/503 + Bearer Token 24h không Cookie + dl_token)
const ghOrigin = "https://danhthanhkieu9-maker.github.io";
const preflight = await workerMod.default.fetch(new Request("https://tovacore-store.lemdanh8.workers.dev/api/me/keys", {
    method: "OPTIONS",
    headers: { "Origin": ghOrigin, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "Content-Type, Authorization" }
}), env, {});
assert(preflight.status === 204, "OPTIONS must return 204");
assert(preflight.headers.get("Access-Control-Allow-Origin") === ghOrigin, "CORS origin failed to strip /Tova-store/ path!");
assert(preflight.headers.get("Access-Control-Allow-Methods") === "GET, POST, OPTIONS", "Wrong CORS methods");
assert(preflight.headers.get("Access-Control-Allow-Headers") === "Content-Type, Authorization", "Wrong CORS headers");
assert(preflight.headers.get("Access-Control-Allow-Credentials") === "true", "Missing Allow-Credentials");
assert(preflight.headers.get("Access-Control-Max-Age") === "86400", "Missing Max-Age 86400");

// Localhost origin test
const localPre = await workerMod.default.fetch(new Request("https://tovacore-store.lemdanh8.workers.dev/api/config", {
    method: "OPTIONS",
    headers: { "Origin": "http://localhost:5500" }
}), env, {});
assert(localPre.status === 204 && localPre.headers.get("Access-Control-Allow-Origin") === "http://localhost:5500", "Localhost CORS failed");

// Error 401 & 503 still carry CORS headers
const err401 = await workerMod.default.fetch(new Request("https://tovacore-store.lemdanh8.workers.dev/api/me", {
    method: "GET",
    headers: { "Origin": ghOrigin }
}), env, {});
assert(err401.status === 401 && err401.headers.get("Access-Control-Allow-Origin") === ghOrigin, "401 missing CORS header!");
const err503 = await workerMod.default.fetch(new Request("https://tovacore-store.lemdanh8.workers.dev/api/config", {
    method: "GET",
    headers: { "Origin": ghOrigin }
}), { FRONTEND_ORIGIN: env.FRONTEND_ORIGIN }, {});
assert(err503.status === 503 && err503.headers.get("Access-Control-Allow-Origin") === ghOrigin, "503 missing CORS header!");

// Bearer-only authentication (NO Cookie header at all!) + verify 24h exp + 0 leak fields
const loginBearer = await req("POST", "/api/auth/login", {
    body: { identifier: "alpha@example.com", password: "Password123!" }
});
assert(loginBearer.status === 200 && typeof loginBearer.json.session_token === "string", "Missing session_token on login: " + JSON.stringify(loginBearer.json));
const bearerTok = loginBearer.json.session_token;
const tokPayload = JSON.parse(Buffer.from(bearerTok.split(".")[0], "base64url").toString("utf8"));
assert(tokPayload.exp - tokPayload.iat === 86400, "Session token TTL must be 24h (86400s), got " + (tokPayload.exp - tokPayload.iat));

const keysViaBearer = await req("GET", "/api/me/keys", {
    headers: { "Authorization": "Bearer " + bearerTok }
});
assert(keysViaBearer.status === 200 && keysViaBearer.json.keys.length === 1, "Bearer /api/me/keys failed");
const bearerKeysStr = JSON.stringify(keysViaBearer.json);
for (const forbidden of ["leak", "LOCKED", "server_id", "ip_anomaly", "\"status\""]) {
    assert(!bearerKeysStr.toLowerCase().includes(forbidden.toLowerCase()), "Bearer /api/me/keys leaked " + forbidden);
}

// Download check via Bearer -> returns 60s dl_token -> download works with ONLY dl_token (no cookie, no bearer)
const dlCheckBearer = await req("GET", "/api/download/plugin?check=1", {
    headers: { "Authorization": "Bearer " + bearerTok }
});
assert(dlCheckBearer.status === 200 && dlCheckBearer.json.dl_token, "Missing dl_token in check=1");
// Ensure dl_token CANNOT be abused as Bearer token on /api/me
const dlAbuse = await req("GET", "/api/me", {
    headers: { "Authorization": "Bearer " + dlCheckBearer.json.dl_token }
});
assert(dlAbuse.status === 401, "dl_token must NOT authenticate /api/me!");
// Real download using ONLY dl_token succeeds (302 to env.PLUGIN_DOWNLOAD_URL)
const dlByTicket = await workerMod.default.fetch(new Request(
    "https://tovacore-store.lemdanh8.workers.dev/api/download/plugin?dl_token=" + encodeURIComponent(dlCheckBearer.json.dl_token),
    { method: "GET", headers: { "Origin": ghOrigin } }
), env, {});
assert(dlByTicket.status === 302 && dlByTicket.headers.get("Location") === env.PLUGIN_DOWNLOAD_URL, "Download by dl_token failed");
console.log("[PASS 11] CORS GitHub Pages (OPTIONS 204, Max-Age 86400, localhost, 401/503) + Bearer 24h không Cookie + vé dl_token 60s");

console.log("\n=== TẤT CẢ 11/11 BỘ TEST BACKEND ĐẠT 100% ===");
