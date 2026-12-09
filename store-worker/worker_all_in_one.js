/**
 * Entrypoint All-in-One cho Cloudflare Workers (Frontend tĩnh + Store Backend API cùng nguồn)
 * Dùng chung D1 `tovacore_license_db`, Cookie SameSite=Lax First-Party 100% ổn định mọi trình duyệt.
 */
import apiWorker from "./worker.js";
import indexHtml from "./static/index.html";
import authHtml from "./static/auth.html";
import panelHtml from "./static/panel.html";
import styleCss from "./static/css/style.css";
import configJs from "./static/js/config.js";
import apiJs from "./static/js/api.js";
import storeJs from "./static/js/store.js";
import authJs from "./static/js/auth.js";
import panelJs from "./static/js/panel.js";
import logoPng from "./static/assets/tovacore-logo.png";
import faviconPng from "./static/assets/favicon.png";

const STATIC_ROUTES = {
    "/": { body: indexHtml, type: "text/html; charset=utf-8", cache: "public, max-age=120" },
    "/index.html": { body: indexHtml, type: "text/html; charset=utf-8", cache: "public, max-age=120" },
    "/auth": { body: authHtml, type: "text/html; charset=utf-8", cache: "public, max-age=120" },
    "/auth.html": { body: authHtml, type: "text/html; charset=utf-8", cache: "public, max-age=120" },
    "/panel": { body: panelHtml, type: "text/html; charset=utf-8", cache: "public, max-age=120" },
    "/panel.html": { body: panelHtml, type: "text/html; charset=utf-8", cache: "public, max-age=120" },
    "/css/style.css": { body: styleCss, type: "text/css; charset=utf-8", cache: "public, max-age=300" },
    "/js/config.js": { body: configJs, type: "application/javascript; charset=utf-8", cache: "public, max-age=120" },
    "/js/api.js": { body: apiJs, type: "application/javascript; charset=utf-8", cache: "public, max-age=300" },
    "/js/store.js": { body: storeJs, type: "application/javascript; charset=utf-8", cache: "public, max-age=300" },
    "/js/auth.js": { body: authJs, type: "application/javascript; charset=utf-8", cache: "public, max-age=300" },
    "/js/panel.js": { body: panelJs, type: "application/javascript; charset=utf-8", cache: "public, max-age=300" },
    "/assets/tovacore-logo.png": { body: logoPng, type: "image/png", cache: "public, max-age=86400" },
    "/assets/favicon.png": { body: faviconPng, type: "image/png", cache: "public, max-age=86400" },
    "/favicon.ico": { body: faviconPng, type: "image/png", cache: "public, max-age=86400" }
};

export default {
    async scheduled(event, env, ctx) {
        if (typeof apiWorker.scheduled === "function") {
            return apiWorker.scheduled(event, env, ctx);
        }
    },

    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        const path = url.pathname;

        // Toàn bộ API Backend & Webhook đi thẳng vào store-worker/worker.js
        if (path.startsWith("/api/")) {
            return apiWorker.fetch(request, env, ctx);
        }

        if (request.method !== "GET" && request.method !== "HEAD") {
            return new Response("Method Not Allowed", { status: 405 });
        }

        const asset = STATIC_ROUTES[path];
        if (asset) {
            return new Response(request.method === "HEAD" ? null : asset.body, {
                status: 200,
                headers: {
                    "Content-Type": asset.type,
                    "Cache-Control": asset.cache,
                    "X-Content-Type-Options": "nosniff",
                    "X-Frame-Options": "SAMEORIGIN",
                    "Referrer-Policy": "strict-origin-when-cross-origin"
                }
            });
        }

        return new Response("Not Found", { status: 404 });
    }
};
