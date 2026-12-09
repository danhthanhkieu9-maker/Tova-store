/**
 * ==============================================================================
 *                TOVACORE STORE - CLOUDFLARE WORKER BACKEND API
 *   Dùng chung D1 `tovacore_license_db` với hệ thống Bản quyền TovaCore v1.2.4
 * ==============================================================================
 *
 * Tính năng & Bảo mật:
 * - Đăng ký / Đăng nhập mật khẩu băm PBKDF2-SHA256 (100.000 vòng + salt 16 byte)
 * - Google OAuth 2.0 ID Token: xác minh trực tiếp RSA RS256 bằng JWKS từ Google
 * - Cookie phiên ký HMAC-SHA256 (HttpOnly; Secure; SameSite=Lax, có hạn exp)
 * - Trừ Coin & cập nhật Key nguyên tử bằng SQL có điều kiện + D1 batch()
 * - Hỗ trợ 2 phương thức thanh toán: Ví Coin và Mua/Gia hạn nhanh bằng Bank (VietQR)
 * - Webhook tự động chuẩn SePay & Casso (chống trùng tuyệt đối qua UNIQUE bank_tx_id)
 * - Cách ly dữ liệu Panel Khách hàng tuyệt đối: TUYỆT ĐỐI KHÔNG trả thông tin leak
 */

const PBKDF2_ITERATIONS = 100000;
const SESSION_TTL_SEC = 24 * 60 * 60; // 24 giờ
const ORDER_TTL_MS = 15 * 60 * 1000; // 15 phút
const MIN_TOPUP_VND = 10000;
const MAX_TOPUP_VND = 50000000;
const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
const DEFAULT_FRONTEND_ORIGIN = "https://danhthanhkieu9-maker.github.io";
const LOCALHOST_ORIGIN_REGEX = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,24}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ORDER_CODE_EXTRACT_REGEX = /\b(TV(?:NAP|MUA|GH)[A-Z0-9]{6,16})\b/i;

// Danh mục gói sản phẩm TovaCore (đồng bộ với frontend/js/config.js)
const STORE_PLANS = [
    { id: "30d",      name: "Gói 30 ngày",    days: 30,   price_vnd: 99000,  badge: "Khởi đầu" },
    { id: "90d",      name: "Gói 90 ngày",    days: 90,   price_vnd: 249000, badge: "Tiết kiệm 16%" },
    { id: "180d",     name: "Gói 180 ngày",   days: 180,  price_vnd: 449000, badge: "Phổ biến" },
    { id: "lifetime", name: "Gói Vĩnh Viễn",  days: null, price_vnd: 799000, badge: "Tốt nhất" }
];

const RENEW_PLANS = [
    { id: "30d",      name: "+30 ngày",            days: 30,   price_vnd: 99000 },
    { id: "90d",      name: "+90 ngày",            days: 90,   price_vnd: 249000 },
    { id: "180d",     name: "+180 ngày",           days: 180,  price_vnd: 449000 },
    { id: "lifetime", name: "Nâng cấp Vĩnh Viễn",  days: null, price_vnd: 699000 }
];

const PLAN_MAP = Object.fromEntries(STORE_PLANS.map(p => [p.id, p]));
const RENEW_PLAN_MAP = Object.fromEntries(RENEW_PLANS.map(p => [p.id, p]));

let cachedHmacSecret = null;
let cachedHmacKeyPromise = null;
let cachedGoogleJwks = null;
let cachedGoogleJwksExpiresMs = 0;

// ==============================================================================
// TIỆN ÍCH CHUNG, CORS & MẬT MÃ
// ==============================================================================

function getCoinRate(env) {
    const n = parseInt(String(env?.COIN_RATE_VND || "1"), 10);
    return Number.isFinite(n) && n > 0 ? n : 1;
}

function vndToCoins(amountVnd, env) {
    return Math.floor(amountVnd / getCoinRate(env));
}

function normalizeOriginValue(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    if (trimmed === "*") return "*";
    try {
        return new URL(trimmed).origin;
    } catch (_) {
        return trimmed.replace(/\/+$/, "");
    }
}

function getCorsHeaders(request, env) {
    const reqOrigin = normalizeOriginValue(request.headers.get("Origin") || "");
    const configured = String(env?.FRONTEND_ORIGIN || DEFAULT_FRONTEND_ORIGIN).trim();
    const allowedList = configured
        .split(",")
        .map(normalizeOriginValue)
        .filter(Boolean);

    let allowOrigin = "";
    if (reqOrigin) {
        if (LOCALHOST_ORIGIN_REGEX.test(reqOrigin) || allowedList.includes("*") || allowedList.includes(reqOrigin)) {
            allowOrigin = reqOrigin;
        }
    } else if (allowedList.length > 0 && allowedList[0] !== "*") {
        allowOrigin = allowedList[0];
    }

    const headers = {
        "Vary": "Origin",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Max-Age": "86400"
    };
    if (allowOrigin) {
        headers["Access-Control-Allow-Origin"] = allowOrigin;
    }
    return headers;
}

function jsonResp(request, env, obj, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(obj), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            ...getCorsHeaders(request, env),
            ...extraHeaders
        }
    });
}

function getClientIp(request) {
    const cfIp = request.headers.get("CF-Connecting-IP");
    if (cfIp && cfIp.trim()) return cfIp.trim().substring(0, 64);
    const xff = request.headers.get("x-forwarded-for");
    if (xff && xff.trim()) return xff.split(",")[0].trim().substring(0, 64);
    return "unknown";
}

function bytesToHex(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, "0");
    }
    return out;
}

function hexToBytes(hex) {
    if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
        return null;
    }
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
    }
    return out;
}

function bytesToBase64(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

function base64ToBytes(b64) {
    const clean = b64.replace(/\s+/g, "");
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function bytesToBase64Url(bytes) {
    return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(b64url) {
    let b64 = String(b64url || "").replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    return base64ToBytes(b64);
}

function timingSafeEqualBytes(a, b) {
    if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
    if (a.length !== b.length) return false;
    if (typeof crypto.subtle.timingSafeEqual === "function") {
        try {
            return crypto.subtle.timingSafeEqual(a, b);
        } catch (_) {}
    }
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
}

async function sha256Bytes(text) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
    return new Uint8Array(digest);
}

async function timingSafeEqualStrings(a, b) {
    if (typeof a !== "string" || typeof b !== "string") return false;
    const [da, db] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
    return timingSafeEqualBytes(da, db);
}

function parseCookies(cookieHeader) {
    const out = {};
    if (!cookieHeader) return out;
    cookieHeader.split(";").forEach(pair => {
        const idx = pair.indexOf("=");
        if (idx <= 0) return;
        const name = pair.substring(0, idx).trim();
        const raw = pair.substring(idx + 1).trim();
        if (!name) return;
        try {
            out[name] = decodeURIComponent(raw);
        } catch (_) {
            out[name] = raw;
        }
    });
    return out;
}

function generateLicenseKey() {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const hex = bytesToHex(bytes).toUpperCase();
    return `TOVA-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

function generateOrderCode(orderType) {
    const prefix = orderType === "TOPUP_COIN" ? "TVNAP" : (orderType === "DIRECT_BUY" ? "TVMUA" : "TVGH");
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const rnd = crypto.getRandomValues(new Uint8Array(8));
    let body = "";
    for (let i = 0; i < rnd.length; i++) body += chars[rnd[i] % chars.length];
    return prefix + body;
}

function buildVietQrUrl(env, amountVnd, orderCode) {
    const bankId = String(env?.BANK_ID || "").trim();
    const accountNo = String(env?.BANK_ACCOUNT_NO || "").trim();
    const accountName = String(env?.BANK_ACCOUNT_NAME || "").trim();
    if (!bankId || !accountNo) return null;
    const params = new URLSearchParams({
        amount: String(amountVnd),
        addInfo: orderCode
    });
    if (accountName) params.set("accountName", accountName);
    return `https://img.vietqr.io/image/${encodeURIComponent(bankId)}-${encodeURIComponent(accountNo)}-compact2.png?${params.toString()}`;
}

// ==============================================================================
// PBKDF2-SHA256 & PHIÊN COOKIE HMAC-SHA256
// ==============================================================================

async function hashPasswordPBKDF2(password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const keyMat = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(String(password)),
        "PBKDF2",
        false,
        ["deriveBits"]
    );
    const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
        keyMat,
        256
    );
    return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

async function verifyPasswordPBKDF2(password, storedHash) {
    if (typeof storedHash !== "string" || !storedHash.startsWith("pbkdf2_sha256$")) return false;
    const parts = storedHash.split("$");
    if (parts.length !== 4) return false;
    const iterations = parseInt(parts[1], 10);
    const salt = hexToBytes(parts[2]);
    const expected = hexToBytes(parts[3]);
    if (!Number.isFinite(iterations) || iterations < 10000 || iterations > PBKDF2_ITERATIONS || !salt || !expected) {
        return false;
    }
    const keyMat = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(String(password)),
        "PBKDF2",
        false,
        ["deriveBits"]
    );
    const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-256", salt, iterations },
        keyMat,
        expected.length * 8
    );
    return timingSafeEqualBytes(new Uint8Array(bits), expected);
}

function getSessionSecret(env) {
    const s = String(env?.STORE_SESSION_SECRET || "").trim();
    return s.length >= 24 ? s : null;
}

async function importSessionHmacKey(secret) {
    if (cachedHmacKeyPromise && cachedHmacSecret === secret) {
        return await cachedHmacKeyPromise;
    }
    cachedHmacSecret = secret;
    cachedHmacKeyPromise = crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
    ).catch(err => {
        cachedHmacSecret = null;
        cachedHmacKeyPromise = null;
        throw err;
    });
    return await cachedHmacKeyPromise;
}

async function signUserSession(userId, secret) {
    const nowSec = Math.floor(Date.now() / 1000);
    const payload = {
        v: 1,
        uid: Number(userId),
        iat: nowSec,
        exp: nowSec + SESSION_TTL_SEC,
        jti: bytesToHex(crypto.getRandomValues(new Uint8Array(12)))
    };
    const payloadB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
    const key = await importSessionHmacKey(secret);
    const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
    return `${payloadB64}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
}

async function verifyUserSession(token, secret) {
    if (typeof token !== "string" || !secret) return null;
    const dot = token.indexOf(".");
    if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
    const payloadB64 = token.substring(0, dot);
    const sigB64 = token.substring(dot + 1);
    try {
        const provided = base64UrlToBytes(sigB64);
        const key = await importSessionHmacKey(secret);
        const expectedBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
        if (!timingSafeEqualBytes(provided, new Uint8Array(expectedBuf))) return null;
        const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payloadB64)));
        const nowSec = Math.floor(Date.now() / 1000);
        if (!payload || payload.v !== 1 || !Number.isInteger(payload.uid) || payload.uid <= 0) return null;
        if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
        if (typeof payload.iat !== "number" || payload.iat > nowSec + 60) return null;
        return payload;
    } catch (_) {
        return null;
    }
}

function buildSessionCookieHeader(token, env, clear = false) {
    const rawSameSite = String(env?.COOKIE_SAMESITE || "None").trim();
    const sameSite = rawSameSite === "None" ? "None" : (rawSameSite === "Strict" ? "Strict" : "Lax");
    if (clear) {
        return `tova_store_session=; Path=/; HttpOnly; Secure; SameSite=${sameSite}; Max-Age=0`;
    }
    return `tova_store_session=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=${sameSite}; Max-Age=${SESSION_TTL_SEC}`;
}

async function signDownloadTicket(userId, secret) {
    const nowSec = Math.floor(Date.now() / 1000);
    const payload = {
        v: 1,
        p: "dl",
        uid: Number(userId),
        iat: nowSec,
        exp: nowSec + 60,
        jti: bytesToHex(crypto.getRandomValues(new Uint8Array(8)))
    };
    const payloadB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
    const key = await importSessionHmacKey(secret);
    const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
    return `${payloadB64}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
}

async function verifyDownloadTicket(token, secret) {
    if (typeof token !== "string" || !secret) return null;
    const dot = token.indexOf(".");
    if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
    const payloadB64 = token.substring(0, dot);
    const sigB64 = token.substring(dot + 1);
    try {
        const provided = base64UrlToBytes(sigB64);
        const key = await importSessionHmacKey(secret);
        const expectedBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
        if (!timingSafeEqualBytes(provided, new Uint8Array(expectedBuf))) return null;
        const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payloadB64)));
        const nowSec = Math.floor(Date.now() / 1000);
        if (!payload || payload.v !== 1 || payload.p !== "dl" || !Number.isInteger(payload.uid) || payload.uid <= 0) return null;
        if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
        if (typeof payload.iat !== "number" || payload.iat > nowSec + 30) return null;
        return payload;
    } catch (_) {
        return null;
    }
}

async function getAuthenticatedUser(request, db, env, allowDownloadTicket = false) {
    const secret = getSessionSecret(env);
    if (!secret) return null;
    const cookies = parseCookies(request.headers.get("Cookie") || "");
    let session = await verifyUserSession(cookies["tova_store_session"], secret);

    if (!session) {
        const authHdr = String(request.headers.get("Authorization") || "").trim();
        if (/^Bearer\s+/i.test(authHdr)) {
            const bearer = authHdr.replace(/^Bearer\s+/i, "").trim();
            const parsed = await verifyUserSession(bearer, secret);
            if (parsed && !parsed.p) {
                session = parsed;
            }
        }
    }

    if (!session && allowDownloadTicket) {
        const dlTok = new URL(request.url).searchParams.get("dl_token") || "";
        if (dlTok) {
            session = await verifyDownloadTicket(dlTok, secret);
        }
    }

    if (!session) return null;
    const user = await db.prepare(
        "SELECT id, username, email, coin_balance, created_at FROM users WHERE id = ?"
    ).bind(session.uid).first();
    return user || null;
}

// ==============================================================================
// GOOGLE OAUTH 2.0 ID TOKEN VERIFICATION (RSA RS256 JWKS)
// ==============================================================================

async function fetchGoogleJwks(forceRefresh = false, customFetcher = fetch) {
    const nowMs = Date.now();
    if (!forceRefresh && cachedGoogleJwks && cachedGoogleJwksExpiresMs > nowMs) {
        return cachedGoogleJwks;
    }
    const resp = await customFetcher(GOOGLE_JWKS_URL);
    if (!resp.ok) throw new Error("Unable to fetch Google JWKS");
    const data = await resp.json();
    if (!data || !Array.isArray(data.keys)) throw new Error("Invalid Google JWKS");

    let ttlSec = 3600;
    const cc = resp.headers?.get?.("Cache-Control") || "";
    const m = cc.match(/max-age=(\d+)/i);
    if (m) ttlSec = Math.max(60, Math.min(86400, parseInt(m[1], 10)));

    cachedGoogleJwks = data.keys;
    cachedGoogleJwksExpiresMs = nowMs + ttlSec * 1000;
    return cachedGoogleJwks;
}

export async function verifyGoogleIdToken(idToken, expectedClientId, customFetcher = fetch) {
    if (typeof idToken !== "string" || !expectedClientId) return null;
    const parts = idToken.split(".");
    if (parts.length !== 3) return null;

    let header, payload;
    try {
        header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
        payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
    } catch (_) {
        return null;
    }

    if (!header || header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
        return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload || !GOOGLE_ISSUERS.has(payload.iss)) return null;
    if (payload.aud !== expectedClientId) return null;
    if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
    if (typeof payload.nbf === "number" && payload.nbf > nowSec + 60) return null;
    if (payload.email_verified !== true || typeof payload.email !== "string" || !payload.email) return null;
    if (typeof payload.sub !== "string" || !payload.sub) return null;

    let jwks = await fetchGoogleJwks(false, customFetcher);
    let jwk = jwks.find(k => k.kid === header.kid && k.kty === "RSA");
    if (!jwk) {
        jwks = await fetchGoogleJwks(true, customFetcher);
        jwk = jwks.find(k => k.kid === header.kid && k.kty === "RSA");
    }
    if (!jwk) return null;

    try {
        const pubKey = await crypto.subtle.importKey(
            "jwk",
            jwk,
            { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
            false,
            ["verify"]
        );
        const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
        const sigBytes = base64UrlToBytes(parts[2]);
        const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", pubKey, sigBytes, signingInput);
        return valid ? payload : null;
    } catch (_) {
        return null;
    }
}

// ==============================================================================
// RATE LIMITING & BẢO TRÌ CRON
// ==============================================================================

async function checkRateLimit(db, bucketKey, maxRequests, windowSec) {
    const nowSec = Math.floor(Date.now() / 1000);
    const row = await db.prepare(`
        INSERT INTO store_rate_limits (bucket_key, window_start, count)
        VALUES (?, ?, 1)
        ON CONFLICT(bucket_key) DO UPDATE SET
            count = CASE WHEN (? - store_rate_limits.window_start) >= ? THEN 1 ELSE store_rate_limits.count + 1 END,
            window_start = CASE WHEN (? - store_rate_limits.window_start) >= ? THEN ? ELSE store_rate_limits.window_start END
        RETURNING count, window_start
    `).bind(bucketKey, nowSec, nowSec, windowSec, nowSec, windowSec, nowSec).first();

    const count = row ? Number(row.count) : 1;
    const windowStart = row ? Number(row.window_start) : nowSec;
    return {
        allowed: count <= maxRequests,
        retryAfter: Math.max(1, windowSec - (nowSec - windowStart))
    };
}

async function runMaintenance(db) {
    const nowIso = new Date().toISOString();
    const staleCutoff = Math.floor(Date.now() / 1000) - 3600;
    await db.batch([
        db.prepare("UPDATE payment_orders SET status = 'EXPIRED' WHERE status = 'PENDING' AND expires_at <= ?").bind(nowIso),
        db.prepare("DELETE FROM store_rate_limits WHERE window_start < ?").bind(staleCutoff)
    ]);
}

// ==============================================================================
// LOGIC CẤP KEY & GIA HẠN KEY NGUYÊN TỬ TRÊN BẢNG `keys` + `user_keys`
// ==============================================================================

function computeNewKeyExpiry(days) {
    if (days === null || days === undefined) return null;
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

function computeRenewedExpiry(currentExpiresAt, days) {
    if (days === null || days === undefined) return null; // Nâng cấp Vĩnh Viễn
    const nowMs = Date.now();
    const curMs = currentExpiresAt ? Date.parse(currentExpiresAt) : 0;
    const baseMs = Number.isFinite(curMs) && curMs > nowMs ? curMs : nowMs;
    return new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
}

async function issueNewKeyForUser(db, user, plan, txMeta) {
    const nowIso = new Date().toISOString();
    const expiresAt = computeNewKeyExpiry(plan.days);
    let licenseKey = generateLicenseKey();

    // Đảm bảo mã key không trùng (tối đa 5 lần thử)
    for (let attempt = 0; attempt < 5; attempt++) {
        const exists = await db.prepare("SELECT id FROM keys WHERE license_key = ?").bind(licenseKey).first();
        if (!exists) break;
        licenseKey = generateLicenseKey();
    }

    const noteText = `TovaCore Store • ${txMeta.method} • ${txMeta.referenceCode || ""}`.trim();
    const stmts = [
        db.prepare(`
            INSERT INTO keys (license_key, server_id, status, leak_detected_at, leak_count, created_at, expires_at, owner, last_verified_at, last_server_ip, ip_anomaly_count, note)
            VALUES (?, NULL, 'ACTIVE', NULL, 0, ?, ?, ?, NULL, NULL, 0, ?)
        `).bind(licenseKey, nowIso, expiresAt, user.username, noteText),
        db.prepare(`
            INSERT INTO user_keys (user_id, license_key, plan_name, created_at)
            VALUES (?, ?, ?, ?)
        `).bind(user.id, licenseKey, plan.name, nowIso),
        db.prepare(`
            INSERT INTO coin_logs (user_id, tx_type, delta_coin, amount_vnd, balance_after, reference_code, description, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
            user.id,
            txMeta.txType,
            txMeta.deltaCoin,
            txMeta.amountVnd,
            txMeta.balanceAfter,
            txMeta.referenceCode || licenseKey,
            `Mua ${plan.name} (${licenseKey})`,
            nowIso
        )
    ];

    if (txMeta.orderCode) {
        stmts.push(
            db.prepare("UPDATE payment_orders SET issued_license_key = ? WHERE order_code = ?")
                .bind(licenseKey, txMeta.orderCode)
        );
    }

    await db.batch(stmts);
    return { license_key: licenseKey, plan_name: plan.name, expires_at: expiresAt, created_at: nowIso };
}

async function extendExistingKeyForUser(db, user, currentKeyRow, renewPlan, txMeta) {
    const nowIso = new Date().toISOString();
    const newExpiresAt = computeRenewedExpiry(currentKeyRow.expires_at, renewPlan.days);
    const isUpgradeLifetime = renewPlan.days === null;

    const stmts = [
        db.prepare("UPDATE keys SET expires_at = ?, status = CASE WHEN status = 'EXPIRED' THEN 'ACTIVE' ELSE status END WHERE license_key = ?")
            .bind(newExpiresAt, currentKeyRow.license_key)
    ];
    if (isUpgradeLifetime) {
        stmts.push(
            db.prepare("UPDATE user_keys SET plan_name = ? WHERE user_id = ? AND license_key = ?")
                .bind("Gói Vĩnh Viễn", user.id, currentKeyRow.license_key)
        );
    }
    stmts.push(
        db.prepare(`
            INSERT INTO coin_logs (user_id, tx_type, delta_coin, amount_vnd, balance_after, reference_code, description, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
            user.id,
            txMeta.txType,
            txMeta.deltaCoin,
            txMeta.amountVnd,
            txMeta.balanceAfter,
            txMeta.referenceCode || currentKeyRow.license_key,
            `Gia hạn ${renewPlan.name} cho key ${currentKeyRow.license_key}`,
            nowIso
        )
    );

    await db.batch(stmts);
    return { license_key: currentKeyRow.license_key, expires_at: newExpiresAt, is_lifetime: newExpiresAt === null };
}

// ==============================================================================
// WEBHOOK NGÂN HÀNG TỰ ĐỘNG (SEPAY & CASSO - CHỐNG TRÙNG GIAO DỊCH)
// ==============================================================================

async function verifyBankWebhookAuth(request, env) {
    const expectedSecret = String(env?.BANK_WEBHOOK_SECRET || "").trim();
    if (!expectedSecret) return false;

    const authHeader = String(request.headers.get("Authorization") || "").trim();
    const secureTokenHeader = String(request.headers.get("secure-token") || "").trim();

    let provided = "";
    if (/^Apikey\s+/i.test(authHeader)) {
        provided = authHeader.replace(/^Apikey\s+/i, "").trim();
    } else if (/^Bearer\s+/i.test(authHeader)) {
        provided = authHeader.replace(/^Bearer\s+/i, "").trim();
    } else if (secureTokenHeader) {
        provided = secureTokenHeader;
    }

    if (!provided) return false;
    return await timingSafeEqualStrings(provided, expectedSecret);
}

function normalizeWebhookTransactions(payload) {
    const list = [];
    // Chuẩn Casso: { error: 0, data: [ { id, tid, amount, description, ... } ] }
    if (payload && Array.isArray(payload.data)) {
        for (const tx of payload.data) {
            if (!tx) continue;
            const amount = Number(tx.amount);
            if (!Number.isFinite(amount) || amount <= 0) continue;
            const txId = String(tx.tid || tx.id || "").trim();
            const memo = String(tx.description || tx.content || "").trim();
            if (txId && memo) list.push({ txId: "CASSO:" + txId, amount: Math.floor(amount), memo });
        }
        return list;
    }

    // Chuẩn SePay: { id, transferType: "in", transferAmount, content, referenceCode, ... }
    if (payload && typeof payload === "object") {
        const transferType = String(payload.transferType || "in").toLowerCase();
        if (transferType !== "in") return list;
        const amount = Number(payload.transferAmount ?? payload.amount);
        if (!Number.isFinite(amount) || amount <= 0) return list;
        const txId = String(payload.id || payload.referenceCode || "").trim();
        const memo = String(payload.content || payload.description || "").trim();
        if (txId && memo) list.push({ txId: "SEPAY:" + txId, amount: Math.floor(amount), memo });
    }
    return list;
}

async function processBankTransaction(db, env, tx) {
    // 1. Kiểm tra nhanh trùng lặp bank_tx_id (kết hợp UNIQUE constraint trong DB)
    const dup = await db.prepare("SELECT order_code FROM payment_orders WHERE bank_tx_id = ?").bind(tx.txId).first();
    if (dup) {
        return { matched: false, duplicate: true, txId: tx.txId };
    }

    // 2. Trích xuất mã đơn hàng từ nội dung chuyển khoản (TVNAP..., TVMUA..., TVGH...)
    const m = tx.memo.match(ORDER_CODE_EXTRACT_REGEX);
    if (!m) {
        return { matched: false, reason: "NO_ORDER_CODE", txId: tx.txId };
    }
    const orderCode = m[1].toUpperCase();
    const nowIso = new Date().toISOString();

    const order = await db.prepare("SELECT * FROM payment_orders WHERE order_code = ?").bind(orderCode).first();
    if (!order) {
        return { matched: false, reason: "ORDER_NOT_FOUND", orderCode };
    }
    if (order.status === "PAID") {
        return { matched: false, duplicate: true, orderCode };
    }
    if (order.status !== "PENDING" || Date.parse(order.expires_at) <= Date.now()) {
        await db.prepare("UPDATE payment_orders SET status = 'EXPIRED' WHERE order_code = ? AND status = 'PENDING'")
            .bind(orderCode).run();
        return { matched: false, reason: "ORDER_EXPIRED", orderCode };
    }
    if (tx.amount < Number(order.amount_vnd)) {
        return { matched: false, reason: "UNDERPAID", orderCode, received: tx.amount, required: Number(order.amount_vnd) };
    }

    // 3. Chốt trạng thái đơn PAID nguyên tử kèm gắn UNIQUE(bank_tx_id)
    let claimRes;
    try {
        claimRes = await db.prepare(`
            UPDATE payment_orders
            SET status = 'PAID', bank_tx_id = ?, paid_at = ?
            WHERE order_code = ? AND status = 'PENDING' AND expires_at > ?
        `).bind(tx.txId, nowIso, orderCode, nowIso).run();
    } catch (err) {
        const msg = String(err?.message || "");
        if (msg.includes("UNIQUE") || msg.includes("constraint")) {
            return { matched: false, duplicate: true, txId: tx.txId, orderCode };
        }
        throw err;
    }

    if (!claimRes || !claimRes.meta || Number(claimRes.meta.changes) !== 1) {
        return { matched: false, duplicate: true, orderCode };
    }

    const user = await db.prepare("SELECT id, username, email, coin_balance FROM users WHERE id = ?")
        .bind(order.user_id).first();
    if (!user) {
        return { matched: false, reason: "USER_NOT_FOUND", orderCode };
    }

    // 4. Thực thi quyền lợi theo đúng loại đơn hàng
    if (order.order_type === "TOPUP_COIN") {
        const addCoins = Number(order.coin_amount) > 0 ? Number(order.coin_amount) : vndToCoins(Number(order.amount_vnd), env);
        const updatedUser = await db.prepare(`
            UPDATE users SET coin_balance = coin_balance + ? WHERE id = ? RETURNING coin_balance
        `).bind(addCoins, user.id).first();

        const newBal = updatedUser ? Number(updatedUser.coin_balance) : (Number(user.coin_balance) + addCoins);
        await db.prepare(`
            INSERT INTO coin_logs (user_id, tx_type, delta_coin, amount_vnd, balance_after, reference_code, description, created_at)
            VALUES (?, 'TOPUP_COIN', ?, ?, ?, ?, ?, ?)
        `).bind(
            user.id,
            addCoins,
            Number(order.amount_vnd),
            newBal,
            orderCode,
            `Nạp ${addCoins.toLocaleString("vi-VN")} Coin qua ngân hàng (${orderCode})`,
            nowIso
        ).run();

        return { matched: true, orderCode, type: "TOPUP_COIN", added_coins: addCoins };
    }

    if (order.order_type === "DIRECT_BUY") {
        const plan = PLAN_MAP[order.plan_id];
        if (!plan) return { matched: false, reason: "INVALID_PLAN", orderCode };
        const issued = await issueNewKeyForUser(db, user, plan, {
            method: "BANK",
            txType: "DIRECT_BUY_BANK",
            deltaCoin: 0,
            amountVnd: Number(order.amount_vnd),
            balanceAfter: Number(user.coin_balance),
            referenceCode: orderCode,
            orderCode
        });
        return { matched: true, orderCode, type: "DIRECT_BUY", license_key: issued.license_key };
    }

    if (order.order_type === "DIRECT_RENEW") {
        const renewPlan = RENEW_PLAN_MAP[order.plan_id];
        if (!renewPlan || !order.target_license_key) {
            return { matched: false, reason: "INVALID_RENEW_ORDER", orderCode };
        }
        const keyRow = await db.prepare(`
            SELECT uk.license_key, k.expires_at
            FROM user_keys uk
            INNER JOIN keys k ON k.license_key = uk.license_key
            WHERE uk.user_id = ? AND uk.license_key = ?
        `).bind(user.id, order.target_license_key).first();

        if (!keyRow) {
            return { matched: false, reason: "TARGET_KEY_NOT_FOUND", orderCode };
        }

        const extended = await extendExistingKeyForUser(db, user, keyRow, renewPlan, {
            method: "BANK",
            txType: "DIRECT_RENEW_BANK",
            deltaCoin: 0,
            amountVnd: Number(order.amount_vnd),
            balanceAfter: Number(user.coin_balance),
            referenceCode: orderCode
        });
        return { matched: true, orderCode, type: "DIRECT_RENEW", license_key: extended.license_key, expires_at: extended.expires_at };
    }

    return { matched: false, reason: "UNKNOWN_ORDER_TYPE", orderCode };
}

async function getActivePluginRelease(db, env) {
    try {
        const row = await db.prepare(`
            SELECT id, version, mc_version, filename, changelog, file_size, sha256, total_chunks, external_url, uploaded_at
            FROM plugin_releases
            WHERE is_active = 1
            ORDER BY id DESC
            LIMIT 1
        `).first();
        if (row) {
            const safeFilename = String(row.filename || `TovaCore-v${row.version}.jar`).replace(/[^a-zA-Z0-9._-]/g, "") || "TovaCore.jar";
            const extUrl = String(row.external_url || "").trim();
            const hasExt = /^https?:\/\/\S+$/i.test(extUrl);
            const hasChunks = Number(row.total_chunks || 0) > 0;
            return {
                source: hasChunks ? "d1" : (hasExt ? "d1_url" : "none"),
                release_id: Number(row.id),
                name: "TovaCore",
                version: String(row.version || "1.2.4"),
                mc_version: String(row.mc_version || "Paper / Folia 26.3"),
                filename: safeFilename,
                changelog: String(row.changelog || ""),
                file_size: Number(row.file_size || 0),
                sha256: row.sha256 || null,
                total_chunks: Number(row.total_chunks || 0),
                external_url: hasExt ? extUrl : null,
                uploaded_at: row.uploaded_at || null,
                download_ready: hasChunks || hasExt
            };
        }
    } catch (_) {}

    const pluginVersion = String(env.PLUGIN_VERSION || "1.2.4").trim();
    const safeFilename = String(env.PLUGIN_FILENAME || `TovaCore-v${pluginVersion}.jar`).replace(/[^a-zA-Z0-9._-]/g, "") || "TovaCore-v1.2.4.jar";
    const extUrl = String(env.PLUGIN_DOWNLOAD_URL || "").trim();
    const hasExt = /^https?:\/\/\S+$/i.test(extUrl);
    const hasR2 = Boolean(env.PLUGIN_BUCKET && typeof env.PLUGIN_BUCKET.get === "function");
    return {
        source: hasR2 ? "r2" : (hasExt ? "env_url" : "none"),
        release_id: null,
        name: "TovaCore",
        version: pluginVersion,
        mc_version: String(env.PLUGIN_MC_VERSION || "Paper / Folia 26.3").trim(),
        filename: safeFilename,
        changelog: "",
        file_size: 0,
        sha256: null,
        total_chunks: 0,
        external_url: hasExt ? extUrl : null,
        uploaded_at: null,
        download_ready: hasR2 || hasExt
    };
}

// ==============================================================================
// ENTRYPOINT WORKER (FETCH & SCHEDULED CRON)
// ==============================================================================

export default {
    async scheduled(event, env, ctx) {
        if (!env || !env.DB) return;
        ctx.waitUntil(runMaintenance(env.DB));
    },

    async fetch(request, env, ctx) {
        try {
            return await handleStoreFetch(request, env, ctx);
        } catch (err) {
            return jsonResp(request, env, {
                success: false,
                message: "Lỗi máy chủ nội bộ, vui lòng thử lại sau!"
            }, 500);
        }
    }
};

async function handleStoreFetch(request, env, ctx) {
        const url = new URL(request.url);
        const path = url.pathname;
        const method = request.method;

        // Xử lý CORS Preflight
        if (method === "OPTIONS") {
            return new Response(null, { status: 204, headers: getCorsHeaders(request, env) });
        }

        // Fail-Closed tuyệt đối nếu chưa bind D1 Database
        if (!env || !env.DB) {
            return jsonResp(request, env, {
                success: false,
                message: "Service misconfigured: Cloudflare D1 binding (DB) is required."
            }, 503);
        }

        const db = env.DB;

        // ----------------------------------------------------------------------
        // 1. CẤU HÌNH CÔNG KHAI CHO FRONTEND (GET /api/config)
        // ----------------------------------------------------------------------
        if (path === "/api/config" && method === "GET") {
            const coinRate = getCoinRate(env);
            const activePlugin = await getActivePluginRelease(db, env);
            return jsonResp(request, env, {
                success: true,
                coin_rate_vnd: coinRate,
                google_client_id: String(env.GOOGLE_CLIENT_ID || "").trim(),
                bank: {
                    bank_id: String(env.BANK_ID || "").trim(),
                    account_no: String(env.BANK_ACCOUNT_NO || "").trim(),
                    account_name: String(env.BANK_ACCOUNT_NAME || "").trim()
                },
                plugin: {
                    name: activePlugin.name,
                    version: activePlugin.version,
                    mc_version: activePlugin.mc_version,
                    filename: activePlugin.filename,
                    changelog: activePlugin.changelog,
                    file_size: activePlugin.file_size,
                    sha256: activePlugin.sha256,
                    uploaded_at: activePlugin.uploaded_at,
                    download_ready: activePlugin.download_ready
                },
                plans: STORE_PLANS.map(p => ({ ...p, price_coin: vndToCoins(p.price_vnd, env) })),
                renew_plans: RENEW_PLANS.map(p => ({ ...p, price_coin: vndToCoins(p.price_vnd, env) }))
            });
        }

        // ----------------------------------------------------------------------
        // 2. WEBHOOK NGÂN HÀNG TỰ ĐỘNG SEPAY / CASSO (POST /api/webhook/bank)
        // ----------------------------------------------------------------------
        if (path === "/api/webhook/bank" && method === "POST") {
            const authorized = await verifyBankWebhookAuth(request, env);
            if (!authorized) {
                return jsonResp(request, env, { success: false, message: "Unauthorized webhook" }, 401);
            }

            let payload;
            try {
                payload = await request.json();
            } catch (_) {
                return jsonResp(request, env, { success: false, message: "Invalid JSON body" }, 400);
            }

            const txs = normalizeWebhookTransactions(payload);
            const results = [];
            for (const tx of txs) {
                results.push(await processBankTransaction(db, env, tx));
            }
            return jsonResp(request, env, { success: true, processed: results.length, results });
        }

        // ----------------------------------------------------------------------
        // 3. ĐĂNG KÝ TÀI KHOẢN (POST /api/auth/register)
        // ----------------------------------------------------------------------
        if (path === "/api/auth/register" && method === "POST") {
            const secret = getSessionSecret(env);
            if (!secret) {
                return jsonResp(request, env, { success: false, message: "Thiếu cấu hình STORE_SESSION_SECRET" }, 503);
            }

            const rl = await checkRateLimit(db, `reg:${getClientIp(request)}`, 8, 300);
            if (!rl.allowed) {
                return jsonResp(request, env, { success: false, message: `Thao tác quá nhanh, thử lại sau ${rl.retryAfter}s.` }, 429);
            }

            let body;
            try { body = await request.json(); } catch (_) {
                return jsonResp(request, env, { success: false, message: "Dữ liệu không hợp lệ!" }, 400);
            }

            const username = String(body.username || "").trim();
            const email = String(body.email || "").trim().toLowerCase();
            const password = String(body.password || "");
            const confirmPassword = body.confirm_password !== undefined ? String(body.confirm_password) : password;

            if (!USERNAME_REGEX.test(username)) {
                return jsonResp(request, env, { success: false, message: "Tên người dùng chỉ gồm chữ, số, dấu gạch dưới (_) và dài 3–24 ký tự!" }, 400);
            }
            if (!EMAIL_REGEX.test(email) || email.length > 160) {
                return jsonResp(request, env, { success: false, message: "Địa chỉ Email không hợp lệ!" }, 400);
            }
            if (password.length < 8 || password.length > 128) {
                return jsonResp(request, env, { success: false, message: "Mật khẩu phải dài từ 8 đến 128 ký tự!" }, 400);
            }
            if (password !== confirmPassword) {
                return jsonResp(request, env, { success: false, message: "Mật khẩu xác nhận không khớp!" }, 400);
            }

            const existing = await db.prepare(
                "SELECT id, username, email FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)"
            ).bind(email, username).first();
            if (existing) {
                const dupMsg = existing.email.toLowerCase() === email
                    ? "Email này đã được đăng ký!"
                    : "Tên người dùng này đã có người sử dụng!";
                return jsonResp(request, env, { success: false, message: dupMsg }, 409);
            }

            const passwordHash = await hashPasswordPBKDF2(password);
            const nowIso = new Date().toISOString();

            let created;
            try {
                created = await db.prepare(`
                    INSERT INTO users (username, email, password_hash, google_sub, coin_balance, created_at)
                    VALUES (?, ?, ?, NULL, 0, ?)
                    RETURNING id, username, email, coin_balance, created_at
                `).bind(username, email, passwordHash, nowIso).first();
            } catch (_) {
                return jsonResp(request, env, { success: false, message: "Tài khoản hoặc email đã tồn tại!" }, 409);
            }

            const token = await signUserSession(created.id, secret);
            return jsonResp(request, env, {
                success: true,
                message: "Đăng ký thành công!",
                session_token: token,
                user: created
            }, 201, { "Set-Cookie": buildSessionCookieHeader(token, env) });
        }

        // ----------------------------------------------------------------------
        // 4. ĐĂNG NHẬP THƯỜNG (POST /api/auth/login)
        // ----------------------------------------------------------------------
        if (path === "/api/auth/login" && method === "POST") {
            const secret = getSessionSecret(env);
            if (!secret) {
                return jsonResp(request, env, { success: false, message: "Thiếu cấu hình STORE_SESSION_SECRET" }, 503);
            }

            const rl = await checkRateLimit(db, `login:${getClientIp(request)}`, 10, 300);
            if (!rl.allowed) {
                return jsonResp(request, env, { success: false, message: `Thử đăng nhập quá nhiều lần! Vui lòng đợi ${rl.retryAfter}s.` }, 429);
            }

            let body;
            try { body = await request.json(); } catch (_) {
                return jsonResp(request, env, { success: false, message: "Dữ liệu không hợp lệ!" }, 400);
            }

            const identifier = String(body.identifier || body.email || body.username || "").trim();
            const password = String(body.password || "");
            if (!identifier || !password) {
                return jsonResp(request, env, { success: false, message: "Vui lòng nhập đầy đủ tài khoản và mật khẩu!" }, 400);
            }

            const user = await db.prepare(`
                SELECT id, username, email, password_hash, coin_balance, created_at
                FROM users
                WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)
            `).bind(identifier, identifier).first();

            if (!user || !user.password_hash) {
                return jsonResp(request, env, { success: false, message: "Sai tài khoản hoặc mật khẩu!" }, 401);
            }

            const ok = await verifyPasswordPBKDF2(password, user.password_hash);
            if (!ok) {
                return jsonResp(request, env, { success: false, message: "Sai tài khoản hoặc mật khẩu!" }, 401);
            }

            const token = await signUserSession(user.id, secret);
            return jsonResp(request, env, {
                success: true,
                message: "Đăng nhập thành công!",
                session_token: token,
                user: {
                    id: user.id,
                    username: user.username,
                    email: user.email,
                    coin_balance: Number(user.coin_balance),
                    created_at: user.created_at
                }
            }, 200, { "Set-Cookie": buildSessionCookieHeader(token, env) });
        }

        // ----------------------------------------------------------------------
        // 5. ĐĂNG NHẬP BẰNG GOOGLE OAUTH 2.0 (POST /api/auth/google)
        // ----------------------------------------------------------------------
        if (path === "/api/auth/google" && method === "POST") {
            const secret = getSessionSecret(env);
            const googleClientId = String(env.GOOGLE_CLIENT_ID || "").trim();
            if (!secret || !googleClientId) {
                return jsonResp(request, env, { success: false, message: "Google Login chưa được cấu hình trên máy chủ!" }, 503);
            }

            const rl = await checkRateLimit(db, `gauth:${getClientIp(request)}`, 15, 300);
            if (!rl.allowed) {
                return jsonResp(request, env, { success: false, message: `Thao tác quá nhanh, thử lại sau ${rl.retryAfter}s.` }, 429);
            }

            let body;
            try { body = await request.json(); } catch (_) {
                return jsonResp(request, env, { success: false, message: "Dữ liệu không hợp lệ!" }, 400);
            }

            const credential = String(body.credential || "").trim();
            const googlePayload = await verifyGoogleIdToken(credential, googleClientId, env.__customFetch || fetch);
            if (!googlePayload) {
                return jsonResp(request, env, { success: false, message: "Xác thực Google không hợp lệ hoặc đã hết hạn!" }, 401);
            }

            const email = String(googlePayload.email).trim().toLowerCase();
            const googleSub = String(googlePayload.sub).trim();

            let user = await db.prepare(
                "SELECT id, username, email, google_sub, coin_balance, created_at FROM users WHERE google_sub = ? OR LOWER(email) = LOWER(?)"
            ).bind(googleSub, email).first();

            if (user) {
                if (!user.google_sub) {
                    await db.prepare("UPDATE users SET google_sub = ? WHERE id = ?").bind(googleSub, user.id).run();
                }
            } else {
                // Tự động tạo username hợp lệ từ tên Google hoặc phần đầu email
                const rawBase = String(googlePayload.name || email.split("@")[0] || "user")
                    .normalize("NFD")
                    .replace(/[\u0300-\u036f]/g, "")
                    .replace(/[^a-zA-Z0-9_]/g, "")
                    .slice(0, 16) || "tovauser";
                let candidate = rawBase.length >= 3 ? rawBase : (rawBase + "user");
                for (let i = 0; i < 6; i++) {
                    const exists = await db.prepare("SELECT id FROM users WHERE LOWER(username) = LOWER(?)").bind(candidate).first();
                    if (!exists) break;
                    candidate = rawBase.slice(0, 16) + "_" + bytesToHex(crypto.getRandomValues(new Uint8Array(2)));
                }
                const nowIso = new Date().toISOString();
                user = await db.prepare(`
                    INSERT INTO users (username, email, password_hash, google_sub, coin_balance, created_at)
                    VALUES (?, ?, NULL, ?, 0, ?)
                    RETURNING id, username, email, coin_balance, created_at
                `).bind(candidate, email, googleSub, nowIso).first();
            }

            const token = await signUserSession(user.id, secret);
            return jsonResp(request, env, {
                success: true,
                message: "Đăng nhập Google thành công!",
                session_token: token,
                user: {
                    id: user.id,
                    username: user.username,
                    email: user.email,
                    coin_balance: Number(user.coin_balance),
                    created_at: user.created_at
                }
            }, 200, { "Set-Cookie": buildSessionCookieHeader(token, env) });
        }

        // ----------------------------------------------------------------------
        // 6. ĐĂNG XUẤT (POST /api/auth/logout)
        // ----------------------------------------------------------------------
        if (path === "/api/auth/logout" && method === "POST") {
            return jsonResp(request, env, { success: true }, 200, {
                "Set-Cookie": buildSessionCookieHeader("", env, true)
            });
        }

        // ======================================================================
        // CÁC ROUTE BẮT BUỘC ĐĂNG NHẬP (401 NẾU CHƯA CÓ PHIÊN HỢP LỆ)
        // ======================================================================
        const allowDlTicket = (path === "/api/download/plugin" && method === "GET" && url.searchParams.get("check") !== "1");
        const currentUser = await getAuthenticatedUser(request, db, env, allowDlTicket);
        if (!currentUser) {
            return jsonResp(request, env, {
                success: false,
                code: "UNAUTHORIZED",
                message: "Vui lòng đăng nhập để tiếp tục!"
            }, 401);
        }

        // 7. Thông tin tài khoản hiện tại (GET /api/me)
        if (path === "/api/me" && method === "GET") {
            return jsonResp(request, env, {
                success: true,
                user: {
                    id: currentUser.id,
                    username: currentUser.username,
                    email: currentUser.email,
                    coin_balance: Number(currentUser.coin_balance),
                    created_at: currentUser.created_at
                }
            });
        }

        // 8. Danh sách Key của khách hàng (GET /api/me/keys)
        // QUY TẮC BẮT BUỘC: CHỈ SELECT id, license_key, plan_name, created_at, expires_at.
        // TUYỆT ĐỐI KHÔNG SELECT / TRẢ VỀ status, server_id, last_server_ip, leak_count, ip_anomaly_count!
        if (path === "/api/me/keys" && method === "GET") {
            const { results } = await db.prepare(`
                SELECT uk.id, uk.license_key, uk.plan_name, uk.created_at, k.expires_at
                FROM user_keys uk
                INNER JOIN keys k ON k.license_key = uk.license_key
                WHERE uk.user_id = ?
                ORDER BY uk.id DESC
            `).bind(currentUser.id).all();

            const keys = (results || []).map(row => ({
                id: Number(row.id),
                product: "TovaCore Plugin",
                plan_name: String(row.plan_name || "TovaCore"),
                license_key: String(row.license_key),
                created_at: row.created_at,
                expires_at: row.expires_at || null,
                is_lifetime: row.expires_at === null || row.expires_at === undefined || String(row.expires_at).trim() === ""
            }));

            return jsonResp(request, env, { success: true, keys });
        }

        // 9. Lịch sử giao dịch cá nhân (GET /api/me/history)
        if (path === "/api/me/history" && method === "GET") {
            const [logsRes, ordersRes] = await db.batch([
                db.prepare(`
                    SELECT id, tx_type, delta_coin, amount_vnd, balance_after, reference_code, description, created_at
                    FROM coin_logs
                    WHERE user_id = ?
                    ORDER BY id DESC
                    LIMIT 50
                `).bind(currentUser.id),
                db.prepare(`
                    SELECT order_code, order_type, plan_id, amount_vnd, coin_amount, status, issued_license_key, created_at, paid_at, expires_at
                    FROM payment_orders
                    WHERE user_id = ?
                    ORDER BY id DESC
                    LIMIT 25
                `).bind(currentUser.id)
            ]);

            return jsonResp(request, env, {
                success: true,
                logs: logsRes.results || [],
                orders: ordersRes.results || []
            });
        }

        // 10. Mua Key mới bằng Ví Coin (POST /api/purchase/coin)
        if (path === "/api/purchase/coin" && method === "POST") {
            let body;
            try { body = await request.json(); } catch (_) {
                return jsonResp(request, env, { success: false, message: "Dữ liệu không hợp lệ!" }, 400);
            }

            const plan = PLAN_MAP[String(body.plan_id || "").trim()];
            if (!plan) {
                return jsonResp(request, env, { success: false, message: "Gói Key không hợp lệ!" }, 400);
            }

            const costCoin = vndToCoins(plan.price_vnd, env);

            // Trừ Coin nguyên tử chống race condition / âm tiền
            const deducted = await db.prepare(`
                UPDATE users
                SET coin_balance = coin_balance - ?
                WHERE id = ? AND coin_balance >= ?
                RETURNING coin_balance
            `).bind(costCoin, currentUser.id, costCoin).first();

            if (!deducted) {
                const latest = await db.prepare("SELECT coin_balance FROM users WHERE id = ?").bind(currentUser.id).first();
                const bal = latest ? Number(latest.coin_balance) : 0;
                return jsonResp(request, env, {
                    success: false,
                    code: "INSUFFICIENT_COINS",
                    message: "Số dư Coin không đủ để thanh toán gói này!",
                    required_coin: costCoin,
                    current_coin: bal,
                    shortfall_coin: Math.max(0, costCoin - bal)
                }, 400);
            }

            const newBalance = Number(deducted.coin_balance);
            try {
                const issued = await issueNewKeyForUser(db, currentUser, plan, {
                    method: "COIN",
                    txType: "BUY_COIN",
                    deltaCoin: -costCoin,
                    amountVnd: plan.price_vnd,
                    balanceAfter: newBalance,
                    referenceCode: null
                });
                return jsonResp(request, env, {
                    success: true,
                    message: `Mua thành công ${plan.name}! Mã Key mới đã xuất hiện trong Panel của bạn.`,
                    key: {
                        product: "TovaCore Plugin",
                        plan_name: issued.plan_name,
                        license_key: issued.license_key,
                        created_at: issued.created_at,
                        expires_at: issued.expires_at,
                        is_lifetime: issued.expires_at === null
                    },
                    coin_balance: newBalance
                });
            } catch (err) {
                // Hoàn Coin tự động nếu batch ghi key gặp lỗi bất ngờ
                await db.prepare("UPDATE users SET coin_balance = coin_balance + ? WHERE id = ?")
                    .bind(costCoin, currentUser.id).run();
                return jsonResp(request, env, { success: false, message: "Lỗi hệ thống khi khởi tạo Key, Coin đã được hoàn lại!" }, 500);
            }
        }

        // 11. Gia hạn Key bằng Ví Coin (POST /api/renew/coin)
        if (path === "/api/renew/coin" && method === "POST") {
            let body;
            try { body = await request.json(); } catch (_) {
                return jsonResp(request, env, { success: false, message: "Dữ liệu không hợp lệ!" }, 400);
            }

            const licenseKey = String(body.license_key || "").trim();
            const renewPlan = RENEW_PLAN_MAP[String(body.plan_id || "").trim()];
            if (!licenseKey || !renewPlan) {
                return jsonResp(request, env, { success: false, message: "Thông tin gia hạn không hợp lệ!" }, 400);
            }

            // Kiểm tra quyền sở hữu tuyệt đối: chỉ chủ sở hữu mới được gia hạn key của mình
            const ownedKey = await db.prepare(`
                SELECT uk.license_key, k.expires_at
                FROM user_keys uk
                INNER JOIN keys k ON k.license_key = uk.license_key
                WHERE uk.user_id = ? AND uk.license_key = ?
            `).bind(currentUser.id, licenseKey).first();

            if (!ownedKey) {
                return jsonResp(request, env, { success: false, message: "Không tìm thấy Key thuộc tài khoản của bạn!" }, 404);
            }
            if (ownedKey.expires_at === null || ownedKey.expires_at === undefined || String(ownedKey.expires_at).trim() === "") {
                return jsonResp(request, env, { success: false, message: "Key này đã là Vĩnh Viễn, không cần gia hạn thêm!" }, 400);
            }

            const costCoin = vndToCoins(renewPlan.price_vnd, env);
            const deducted = await db.prepare(`
                UPDATE users
                SET coin_balance = coin_balance - ?
                WHERE id = ? AND coin_balance >= ?
                RETURNING coin_balance
            `).bind(costCoin, currentUser.id, costCoin).first();

            if (!deducted) {
                const latest = await db.prepare("SELECT coin_balance FROM users WHERE id = ?").bind(currentUser.id).first();
                const bal = latest ? Number(latest.coin_balance) : 0;
                return jsonResp(request, env, {
                    success: false,
                    code: "INSUFFICIENT_COINS",
                    message: "Số dư Coin không đủ để gia hạn!",
                    required_coin: costCoin,
                    current_coin: bal,
                    shortfall_coin: Math.max(0, costCoin - bal)
                }, 400);
            }

            const newBalance = Number(deducted.coin_balance);
            try {
                const extended = await extendExistingKeyForUser(db, currentUser, ownedKey, renewPlan, {
                    method: "COIN",
                    txType: "RENEW_COIN",
                    deltaCoin: -costCoin,
                    amountVnd: renewPlan.price_vnd,
                    balanceAfter: newBalance,
                    referenceCode: licenseKey
                });
                return jsonResp(request, env, {
                    success: true,
                    message: `Gia hạn ${renewPlan.name} thành công!`,
                    license_key: extended.license_key,
                    expires_at: extended.expires_at,
                    is_lifetime: extended.is_lifetime,
                    coin_balance: newBalance
                });
            } catch (_) {
                await db.prepare("UPDATE users SET coin_balance = coin_balance + ? WHERE id = ?")
                    .bind(costCoin, currentUser.id).run();
                return jsonResp(request, env, { success: false, message: "Lỗi khi gia hạn Key, Coin đã được hoàn lại!" }, 500);
            }
        }

        // 12. Tạo đơn Ngân hàng VietQR (Nạp Coin / Mua nhanh Bank / Gia hạn nhanh Bank)
        if (path === "/api/orders/bank" && method === "POST") {
            const rl = await checkRateLimit(db, `order:${currentUser.id}`, 15, 300);
            if (!rl.allowed) {
                return jsonResp(request, env, { success: false, message: `Tạo đơn quá nhanh, vui lòng thử lại sau ${rl.retryAfter}s.` }, 429);
            }

            let body;
            try { body = await request.json(); } catch (_) {
                return jsonResp(request, env, { success: false, message: "Dữ liệu không hợp lệ!" }, 400);
            }

            const orderType = String(body.order_type || "").trim().toUpperCase();
            let amountVnd = 0;
            let coinAmount = 0;
            let planId = null;
            let targetKey = null;
            let title = "";

            if (orderType === "TOPUP_COIN") {
                amountVnd = Math.floor(Number(body.amount_vnd));
                if (!Number.isFinite(amountVnd) || amountVnd < MIN_TOPUP_VND || amountVnd > MAX_TOPUP_VND || amountVnd % 1000 !== 0) {
                    return jsonResp(request, env, {
                        success: false,
                        message: `Số tiền nạp phải từ ${MIN_TOPUP_VND.toLocaleString("vi-VN")}đ đến ${MAX_TOPUP_VND.toLocaleString("vi-VN")}đ (bội số của 1.000đ)!`
                    }, 400);
                }
                coinAmount = vndToCoins(amountVnd, env);
                title = `Nạp ${coinAmount.toLocaleString("vi-VN")} Coin`;
            } else if (orderType === "DIRECT_BUY") {
                const plan = PLAN_MAP[String(body.plan_id || "").trim()];
                if (!plan) {
                    return jsonResp(request, env, { success: false, message: "Gói Key không hợp lệ!" }, 400);
                }
                planId = plan.id;
                amountVnd = plan.price_vnd;
                title = `Mua nhanh TovaCore (${plan.name})`;
            } else if (orderType === "DIRECT_RENEW") {
                const renewPlan = RENEW_PLAN_MAP[String(body.plan_id || "").trim()];
                const licKey = String(body.license_key || "").trim();
                if (!renewPlan || !licKey) {
                    return jsonResp(request, env, { success: false, message: "Thông tin gia hạn không hợp lệ!" }, 400);
                }
                const ownedKey = await db.prepare(`
                    SELECT uk.license_key, k.expires_at
                    FROM user_keys uk
                    INNER JOIN keys k ON k.license_key = uk.license_key
                    WHERE uk.user_id = ? AND uk.license_key = ?
                `).bind(currentUser.id, licKey).first();
                if (!ownedKey) {
                    return jsonResp(request, env, { success: false, message: "Không tìm thấy Key thuộc tài khoản của bạn!" }, 404);
                }
                if (ownedKey.expires_at === null || ownedKey.expires_at === undefined || String(ownedKey.expires_at).trim() === "") {
                    return jsonResp(request, env, { success: false, message: "Key này đã là Vĩnh Viễn!" }, 400);
                }
                planId = renewPlan.id;
                targetKey = ownedKey.license_key;
                amountVnd = renewPlan.price_vnd;
                title = `Gia hạn nhanh (${renewPlan.name})`;
            } else {
                return jsonResp(request, env, { success: false, message: "Loại đơn thanh toán không hợp lệ!" }, 400);
            }

            const orderCode = generateOrderCode(orderType);
            const nowMs = Date.now();
            const nowIso = new Date(nowMs).toISOString();
            const expiresIso = new Date(nowMs + ORDER_TTL_MS).toISOString();

            await db.prepare(`
                INSERT INTO payment_orders (order_code, user_id, order_type, plan_id, target_license_key, amount_vnd, coin_amount, status, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
            `).bind(orderCode, currentUser.id, orderType, planId, targetKey, amountVnd, coinAmount, nowIso, expiresIso).run();

            return jsonResp(request, env, {
                success: true,
                order: {
                    order_code: orderCode,
                    order_type: orderType,
                    title,
                    plan_id: planId,
                    target_license_key: targetKey,
                    amount_vnd: amountVnd,
                    coin_amount: coinAmount,
                    status: "PENDING",
                    created_at: nowIso,
                    expires_at: expiresIso,
                    qr_url: buildVietQrUrl(env, amountVnd, orderCode),
                    bank: {
                        bank_id: String(env.BANK_ID || "").trim(),
                        account_no: String(env.BANK_ACCOUNT_NO || "").trim(),
                        account_name: String(env.BANK_ACCOUNT_NAME || "").trim()
                    }
                }
            }, 201);
        }

        // 13. Kiểm tra trạng thái đơn QR (Polling mỗi 4-5s: GET /api/orders/:orderCode)
        if (path.startsWith("/api/orders/") && method === "GET") {
            const orderCode = decodeURIComponent(path.replace("/api/orders/", "")).trim().toUpperCase();
            const order = await db.prepare(`
                SELECT order_code, order_type, plan_id, target_license_key, amount_vnd, coin_amount, status, issued_license_key, created_at, paid_at, expires_at
                FROM payment_orders
                WHERE order_code = ? AND user_id = ?
            `).bind(orderCode, currentUser.id).first();

            if (!order) {
                return jsonResp(request, env, { success: false, message: "Không tìm thấy đơn hàng!" }, 404);
            }

            let status = order.status;
            if (status === "PENDING" && Date.parse(order.expires_at) <= Date.now()) {
                await db.prepare("UPDATE payment_orders SET status = 'EXPIRED' WHERE order_code = ? AND status = 'PENDING'")
                    .bind(orderCode).run();
                status = "EXPIRED";
            }

            const freshUser = await db.prepare("SELECT coin_balance FROM users WHERE id = ?").bind(currentUser.id).first();
            return jsonResp(request, env, {
                success: true,
                order: { ...order, status },
                coin_balance: freshUser ? Number(freshUser.coin_balance) : Number(currentUser.coin_balance)
            });
        }

        // 14. Tải tệp Plugin TovaCore (.jar) — Chỉ mở cho khách hàng đang sở hữu ít nhất 1 Key còn hạn
        // Hỗ trợ cả Cloudflare R2 (`PLUGIN_BUCKET`) lẫn link tải ngoài qua Secret (`PLUGIN_DOWNLOAD_URL`)
        if (path === "/api/download/plugin" && method === "GET") {
            const rl = await checkRateLimit(db, `dl:${currentUser.id}`, 25, 600);
            if (!rl.allowed) {
                return jsonResp(request, env, {
                    success: false,
                    message: `Bạn thao tác tải quá nhanh, vui lòng thử lại sau ${rl.retryAfter}s.`
                }, 429);
            }

            const nowIso = new Date().toISOString();
            const activeKey = await db.prepare(`
                SELECT uk.id
                FROM user_keys uk
                INNER JOIN keys k ON k.license_key = uk.license_key
                WHERE uk.user_id = ?
                  AND (k.expires_at IS NULL OR k.expires_at = '' OR k.expires_at > ?)
                LIMIT 1
            `).bind(currentUser.id, nowIso).first();

            if (!activeKey) {
                return jsonResp(request, env, {
                    success: false,
                    code: "NO_ACTIVE_KEY",
                    message: "Bạn cần sở hữu ít nhất 1 Key còn hạn để tải tệp Plugin TovaCore!"
                }, 403);
            }

            const activePlugin = await getActivePluginRelease(db, env);
            if (!activePlugin.download_ready) {
                return jsonResp(request, env, {
                    success: false,
                    code: "PLUGIN_NOT_CONFIGURED",
                    message: "Chủ cửa hàng chưa tải tệp Plugin lên từ Admin Panel."
                }, 503);
            }

            // Chế độ kiểm tra quyền trước khi trình duyệt tải tệp (?check=1)
            if (url.searchParams.get("check") === "1") {
                const secret = getSessionSecret(env);
                const dlToken = secret ? await signDownloadTicket(currentUser.id, secret) : null;
                return jsonResp(request, env, {
                    success: true,
                    ready: true,
                    version: activePlugin.version,
                    mc_version: activePlugin.mc_version,
                    filename: activePlugin.filename,
                    file_size: activePlugin.file_size,
                    dl_token: dlToken
                });
            }

            const safeFilename = activePlugin.filename;

            // Ưu tiên 1: Stream từng mảnh từ Cloudflare D1 `plugin_chunks` (Admin upload trực tiếp trong Panel)
            if (activePlugin.source === "d1" && activePlugin.release_id && activePlugin.total_chunks > 0) {
                const releaseId = activePlugin.release_id;
                const totalChunks = activePlugin.total_chunks;
                let idx = 0;

                const stream = new ReadableStream({
                    async pull(controller) {
                        if (idx >= totalChunks) {
                            controller.close();
                            return;
                        }
                        try {
                            const chunkRow = await db.prepare(
                                "SELECT data_b64 FROM plugin_chunks WHERE release_id = ? AND chunk_index = ?"
                            ).bind(releaseId, idx).first();
                            if (!chunkRow || !chunkRow.data_b64) {
                                controller.error(new Error("Missing plugin chunk " + idx));
                                return;
                            }
                            controller.enqueue(base64ToBytes(chunkRow.data_b64));
                            idx++;
                        } catch (err) {
                            controller.error(err);
                        }
                    }
                });

                const dlHeaders = {
                    "Content-Type": "application/java-archive",
                    "Content-Disposition": `attachment; filename="${safeFilename}"`,
                    "Cache-Control": "no-store",
                    "X-Content-Type-Options": "nosniff",
                    ...getCorsHeaders(request, env)
                };
                if (activePlugin.file_size > 0) {
                    dlHeaders["Content-Length"] = String(activePlugin.file_size);
                }
                return new Response(stream, { status: 200, headers: dlHeaders });
            }

            // Ưu tiên 2: Stream trực tiếp từ Cloudflare R2 (nếu có gắn PLUGIN_BUCKET)
            if (activePlugin.source === "r2" && env.PLUGIN_BUCKET && typeof env.PLUGIN_BUCKET.get === "function") {
                const fileKey = String(env.PLUGIN_FILE_KEY || safeFilename).trim();
                const obj = await env.PLUGIN_BUCKET.get(fileKey);
                if (!obj) {
                    return jsonResp(request, env, {
                        success: false,
                        message: `Không tìm thấy tệp '${fileKey}' trong Cloudflare R2!`
                    }, 404);
                }
                const dlHeaders = {
                    "Content-Type": "application/java-archive",
                    "Content-Disposition": `attachment; filename="${safeFilename}"`,
                    "Cache-Control": "no-store",
                    "X-Content-Type-Options": "nosniff",
                    ...getCorsHeaders(request, env)
                };
                if (typeof obj.size === "number" && obj.size > 0) {
                    dlHeaders["Content-Length"] = String(obj.size);
                }
                return new Response(obj.body, { status: 200, headers: dlHeaders });
            }

            // Ưu tiên 3: Link tải ngoài từ D1 release hoặc Secret PLUGIN_DOWNLOAD_URL
            const extUrl = activePlugin.external_url;
            if (String(env.PLUGIN_PROXY || "").toLowerCase() === "true") {
                const upstream = await (env.__customFetch || fetch)(extUrl);
                if (!upstream.ok) {
                    return jsonResp(request, env, {
                        success: false,
                        message: "Không thể lấy tệp Plugin từ máy chủ lưu trữ!"
                    }, 502);
                }
                return new Response(upstream.body, {
                    status: 200,
                    headers: {
                        "Content-Type": "application/java-archive",
                        "Content-Disposition": `attachment; filename="${safeFilename}"`,
                        "Cache-Control": "no-store",
                        "X-Content-Type-Options": "nosniff",
                        ...getCorsHeaders(request, env)
                    }
                });
            }

            return new Response(null, {
                status: 302,
                headers: {
                    "Location": extUrl,
                    "Cache-Control": "no-store",
                    ...getCorsHeaders(request, env)
                }
            });
        }

        return jsonResp(request, env, { success: false, message: "Not Found" }, 404);
}
