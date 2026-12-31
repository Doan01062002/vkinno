/// <reference types="@cloudflare/workers-types" />
import type { Env } from "./lib/env";
import { timingSafeCompare, hashPhoneForReview } from "./lib/crypto";
import { isValidVnPhone, maskPhone, normalizeVnPhone } from "./lib/phone";
import { getOrderReviewsMap, getReviewSummaryAndList } from "./lib/reviews";
import { ApiError } from "./lib/http";
import { createOrder } from "./admin/orders";
import { addPaymentStmts } from "./admin/payments";
import { isUniqueError } from "./lib/db-errors";
import { availability } from "./admin/inventory";
import { handleAdmin } from "./admin/router";
import { serveFile } from "./admin/uploads";
import { handlePancakeWebhook } from "./admin/pancake";
import { withByteRange } from "./lib/range";
import { runPancakeSync } from "./admin/pancake-sync";
import { handleBlogPublic } from "./blog/public";
import { handleProductsPublic } from "./products-public";
import { loadResolvedCatalog, type BomComponentDetail, type ResolvedCatalogProduct } from "./lib/catalog";
import { runBlogDaily } from "./blog/generate";
import { evaluateVoucher, type ValidatedVoucher } from "./lib/vouchers";
import { readPublicSiteConfig } from "./lib/site-config";
import { listPublicTutorialVideos } from "./lib/videos";
import { VIDEO_PLATFORMS, type VideoPlatform } from "../src/shared/videos";

const PANCAKE_SYNC_CRON = "*/15 * * * *";
import "./admin/routes";
import { runDaily } from "./admin/scheduled";
import { sendTelegramAlert, syncToGoogleSheetsRealtime } from "./lib/notify";

export type { Env };

const VIETQR_BANK_BIN = "970436";
const VIETQR_ACCOUNT_NO = "0491000082331";
const VIETQR_ACCOUNT_NAME = "CONG TY TNHH CONG NGHE VINH KHANG";
const FREESHIP_THRESHOLD_VND = 500000;
const FLAT_SHIPPING_FEE_VND = 27000;
const PROJECT_SLUG = "chu-dong-vkinno";
const MAX_PUBLIC_BODY_BYTES = 16384;
// Giới hạn đơn web (chống giữ hết hàng bằng đơn ảo): mỗi SKU ≤ 20, cả đơn ≤ 100 đơn vị.
const WEB_MAX_UNITS_PER_SKU = 20;
const WEB_MAX_UNITS_PER_ORDER = 100;

interface ProductRow {
  sku: string;
  product_id: number;
  name: string;
  slug: string;
  price_vnd: number;
  listed_price_vnd: number;
  stock_qty: number;
  min_stock: number;
  is_combo: number;
  is_active: number;
  shelf_zone: string;
  shelf_label: string;
  batch_code: string;
  expiry_date: string;
  image_url: string;
  updated_at: string;
}

interface BomRow {
  combo_sku: string;
  component_sku: string;
  qty_per_combo: number;
}

// Per-isolate sliding window rate-limiter (protects login, checkout, leads, tracking)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  if (rateBuckets.size > 2000) {
    for (const [k, v] of rateBuckets) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }
  const entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) {
    return false;
  }
  entry.count += 1;
  return true;
}

function getClientIp(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "127.0.0.1"
  );
}

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store, max-age=0",
      ...extraHeaders,
    },
  });
}

function buildVietQrUrl(amountVnd: number, orderCode: string): string {
  const params = new URLSearchParams({
    amount: String(Math.max(0, Math.round(amountVnd))),
    addInfo: orderCode,
    accountName: VIETQR_ACCOUNT_NAME,
  });
  return `https://img.vietqr.io/image/${VIETQR_BANK_BIN}-${VIETQR_ACCOUNT_NO}-compact2.png?${params.toString()}`;
}

async function readJsonSafe<T = Record<string, unknown>>(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; data: T; raw: string } | { ok: false; status: number; error: string }> {
  const lenHeader = Number(request.headers.get("Content-Length") || "0");
  if (lenHeader > maxBytes) {
    return { ok: false, status: 413, error: "Dữ liệu gửi lên vượt quá giới hạn cho phép." };
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    return { ok: false, status: 413, error: "Dữ liệu gửi lên vượt quá giới hạn cho phép." };
  }
  try {
    return { ok: true, data: JSON.parse(raw) as T, raw };
  } catch {
    return { ok: false, status: 400, error: "Định dạng JSON không hợp lệ." };
  }
}

async function loadCatalogWithBom(db: D1Database) {
  const { products, bySku, byId, bySlug } = await loadResolvedCatalog(db);
  const bomByCombo = new Map<string, BomComponentDetail[]>();
  for (const p of products) {
    if (p.is_combo === 1 && p.bom_components.length > 0) {
      bomByCombo.set(p.sku, p.bom_components);
    }
  }
  const enriched = products.map((p) => ({
    sku: p.sku,
    product_id: p.product_id,
    name: p.name,
    slug: p.slug,
    brand: p.brand,
    category: p.category,
    category_id: p.category_id,
    category_name: p.category_name,
    unit: p.unit,
    price_vnd: p.price_vnd,
    listed_price_vnd: p.listed_price_vnd,
    wholesale_price_vnd: p.wholesale_price_vnd,
    stock_qty: p.stock_qty,
    min_stock: p.min_stock,
    is_combo: p.is_combo,
    is_active: p.is_active,
    shelf_zone: p.shelf_zone,
    shelf_label: p.shelf_label,
    batch_code: p.batch_code,
    expiry_date: p.expiry_date,
    image_url: p.image_url,
    gallery: p.gallery,
    short_description: p.short_description,
    description: p.description,
    volume_ml: p.volume_ml,
    variant_group: p.variant_group,
    variant_label: p.variant_label,
    updated_at: p.updated_at,
    available_stock: p.available_stock,
    bom_components: p.bom_components,
  }));

  return {
    prodRows: products as ResolvedCatalogProduct[],
    enriched,
    bySku: bySku as Map<string, ResolvedCatalogProduct>,
    byId: byId as Map<number, ResolvedCatalogProduct>,
    bySlug: bySlug as Map<string, ResolvedCatalogProduct>,
    bomByCombo,
  };
}

function expandPhysicalRequirements(
  items: Array<{ sku: string; quantity: number }>,
  bomByCombo: Map<string, Array<Pick<BomRow, "component_sku" | "qty_per_combo">>>
): Map<string, { qty: number; viaCombo: boolean }> {
  const req = new Map<string, { qty: number; viaCombo: boolean }>();
  for (const item of items) {
    const comps = bomByCombo.get(item.sku);
    if (comps && comps.length > 0) {
      for (const c of comps) {
        const cur = req.get(c.component_sku) || { qty: 0, viaCombo: false };
        cur.qty += item.quantity * c.qty_per_combo;
        cur.viaCombo = true;
        req.set(c.component_sku, cur);
      }
    } else {
      const cur = req.get(item.sku) || { qty: 0, viaCombo: false };
      cur.qty += item.quantity;
      req.set(item.sku, cur);
    }
  }
  return req;
}

function buildPickingGuideText(
  items: Array<{ sku: string; quantity: number }>,
  bySku: Map<string, Pick<ProductRow, "sku" | "name" | "shelf_zone">>,
  bomByCombo: Map<string, Array<Pick<BomRow, "component_sku" | "qty_per_combo">>>
): string {
  const physMap = expandPhysicalRequirements(items, bomByCombo);
  const parts: string[] = [];
  for (const [physSku, info] of physMap.entries()) {
    const p = bySku.get(physSku);
    const badge =
      p?.shelf_zone === "RED_ACID"
        ? "🔴 [Kệ 1 Đỏ]"
        : p?.shelf_zone === "GREEN_ALKALINE"
        ? "🟢 [Kệ 3 Xanh Lá]"
        : "🔵 [Kệ 2 Xanh Dương]";
    const shortName = p?.name
      ? p.name.length > 42
        ? p.name.slice(0, 42) + "..."
        : p.name
      : physSku;
    parts.push(`${badge} ${info.qty}x ${shortName}${info.viaCombo ? " (Tách BOM Combo)" : ""}`);
  }
  return parts.join(" + ");
}

function mapFuzzySku(rawText: string, bySku: Map<string, ProductRow>): ProductRow | undefined {
  const trimmed = rawText.trim();
  if (!trimmed) return undefined;
  const upper = trimmed.toUpperCase();
  if (bySku.has(upper)) return bySku.get(upper);

  const norm = trimmed
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (norm.includes("combo") || (norm.includes("bossman") && norm.includes("dau mo"))) {
    return bySku.get("VK-COMBO-BOSSMAN-VKINNO-500ML");
  }
  if (norm.includes("solar")) return bySku.get("VK-SOLAR-SHIELD-5L");
  if (norm.includes("visionx") || norm.includes("o kinh")) return bySku.get("VK-VISIONX-CLEAN-500ML");
  if (norm.includes("bossman") || norm.includes("canxi")) return bySku.get("VK-BOSSMAN-DESCALER-500ML");
  if (norm.includes("dau mo") || norm.includes("degreaser") || norm.includes("bep")) {
    return bySku.get("VK-DEGREASER-500ML");
  }
  if (norm.includes("chai xit rong") || norm.includes("binh xit") || norm.includes("pet")) {
    return bySku.get("VK-BOTTLE-SPRAY-500ML");
  }
  if (norm.includes("o to") && norm.includes("5l")) return bySku.get("VK-CLEARWAY-AUTO-5L");
  if (norm.includes("glasspro") && norm.includes("5l")) return bySku.get("VK-CLEARWAY-GLASSPRO-5L");
  if (norm.includes("glasspro") || norm.includes("lau kinh")) {
    return bySku.get("VK-CLEARWAY-GLASSPRO-500ML");
  }
  return undefined;
}

function resolveCartItems(
  rawItems: unknown[],
  bySku: Map<string, ProductRow>,
  byId: Map<number, ProductRow>,
  bySlug: Map<string, ProductRow>,
): { ok: true; items: Array<{ product: ProductRow; quantity: number }> } | { ok: false; error: string } {
  const mergedMap = new Map<string, { product: ProductRow; quantity: number }>();
  for (const rawItem of rawItems) {
    if (!rawItem || typeof rawItem !== "object") continue;
    const rec = rawItem as Record<string, unknown>;
    const qty = Number(rec.quantity ?? rec.qty ?? 0);
    if (!Number.isInteger(qty) || qty <= 0 || qty > 200) {
      return { ok: false, error: "Số lượng sản phẩm không hợp lệ." };
    }
    const prod =
      (typeof rec.sku === "string" && rec.sku.trim() ? bySku.get(rec.sku.trim()) : undefined) ||
      (typeof rec.slug === "string" && rec.slug.trim() ? bySlug.get(rec.slug.trim()) : undefined) ||
      (typeof rec.id === "number" || typeof rec.product_id === "number"
        ? byId.get(Number(rec.id ?? rec.product_id))
        : undefined) ||
      (typeof rec.name === "string" ? mapFuzzySku(rec.name, bySku) : undefined);
    if (!prod) {
      return { ok: false, error: "Có sản phẩm không tồn tại trong danh mục VKINNO." };
    }
    const existing = mergedMap.get(prod.sku);
    if (existing) existing.quantity += qty;
    else mergedMap.set(prod.sku, { product: prod, quantity: qty });
  }
  const items = Array.from(mergedMap.values());
  if (items.length === 0) {
    return { ok: false, error: "Giỏ hàng không có sản phẩm hợp lệ." };
  }
  return { ok: true, items };
}

/**
 * Trang quản trị là SPA: GET/HEAD tới đường dẫn không có phần mở rộng đều trả `/quan-tri/`
 * (để tải lại trang sâu vẫn đúng). Mọi phản hồi dưới /quan-tri không được lập chỉ mục hay lưu đệm.
 */
async function serveAdminShell(request: Request, env: Env, url: URL, path: string): Promise<Response> {
  const lastSegment = path.slice(path.lastIndexOf("/") + 1);
  const isPage = (request.method === "GET" || request.method === "HEAD") && !lastSegment.includes(".");
  let assetRequest = request;
  if (isPage) {
    const shellUrl = new URL("/quan-tri/", url);
    assetRequest = new Request(shellUrl.toString(), { method: request.method, headers: request.headers });
  }
  const res = await env.ASSETS.fetch(assetRequest);
  const out = new Response(res.body, res);
  out.headers.set("X-Robots-Tag", "noindex, nofollow");
  out.headers.set("Cache-Control", "no-store");
  out.headers.set("X-Frame-Options", "DENY");
  out.headers.set("Referrer-Policy", "same-origin");
  return out;
}

export default {
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // "*/15 * * * *": đối soát đơn + đẩy tồn Pancake; lịch còn lại ("0 19 * * *"): việc hằng ngày.
    if (event.cron === PANCAKE_SYNC_CRON) {
      ctx.waitUntil(runPancakeSync(env).then((r) => console.log("Đồng bộ Pancake", JSON.stringify(r))));
      return;
    }
    ctx.waitUntil(runDaily(env));
    // Cẩm nang: tự viết 1 bài/ngày bằng Gemini (lỗi không ảnh hưởng việc hằng ngày khác).
    ctx.waitUntil(runBlogDaily(env, ctx).then((r) => console.log("Tự viết bài", JSON.stringify(r))));
  },
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path.startsWith("/files/") && (request.method === "GET" || request.method === "HEAD")) {
      return serveFile(env, path.slice("/files/".length), request.method);
    }

    // Video tĩnh: Static Assets không trả 206, Safari/iPhone cần Range mới phát được <video>.
    if (path.startsWith("/videos/") && (request.method === "GET" || request.method === "HEAD")) {
      const asset = await env.ASSETS.fetch(new Request(url.toString(), { method: "GET" }));
      return withByteRange(request, asset);
    }

    if (path === "/quan-tri" || path.startsWith("/quan-tri/")) {
      return serveAdminShell(request, env, url, path);
    }

    if (
      (request.method === "GET" || request.method === "HEAD") &&
      url.pathname.length > 1 &&
      url.pathname.endsWith("/") &&
      !url.pathname.startsWith("/api/") &&
      !url.pathname.startsWith("/vk-khung") &&
      !url.pathname.startsWith("/_astro/")
    ) {
      const target = new URL(url.toString());
      target.pathname = path;
      return Response.redirect(target.toString(), 301);
    }

    if (!path.startsWith("/api")) {
      const prodPage = await handleProductsPublic(request, env, url, path);
      if (prodPage) return prodPage;
      const blog = await handleBlogPublic(request, env, url, path);
      if (blog) return blog;
      const assetRes = await env.ASSETS.fetch(request);
      if (
        assetRes.status === 404 &&
        (request.method === "GET" || request.method === "HEAD") &&
        url.pathname.endsWith(".html") &&
        url.pathname !== "/404.html"
      ) {
        const cleanPath = url.pathname.slice(0, -".html".length) || "/";
        const probeUrl = new URL(cleanPath === "/" ? "/" : `${cleanPath}/`, url);
        const probeRes = await env.ASSETS.fetch(new Request(probeUrl.toString(), { method: "HEAD" }));
        if (probeRes.ok) {
          const target = new URL(url.toString());
          target.pathname = cleanPath;
          return Response.redirect(target.toString(), 301);
        }
      }
      return assetRes;
    }

    if (path === "/api/admin" || path.startsWith("/api/admin/")) {
      return handleAdmin(request, env, ctx);
    }

    if (path === "/api/webhook/pancake") {
      return handlePancakeWebhook(request, env, ctx);
    }

    const method = request.method.toUpperCase();
    const clientIp = getClientIp(request);

    try {
      // ======================================================================
      // 1. PUBLIC CATALOG & SITE CONFIG: GET /api/products | GET /api/site-config
      // ======================================================================
      if (path === "/api/site-config" && method === "GET") {
        const config = await readPublicSiteConfig(env.DB);
        return jsonResponse(
          { ok: true, config },
          200,
          { "Cache-Control": "public, max-age=30, must-revalidate" }
        );
      }

      if (path === "/api/videos" && method === "GET") {
        const sku = (url.searchParams.get("sku") || url.searchParams.get("product_sku") || "").trim().slice(0, 64);
        const rawPlatform = (url.searchParams.get("platform") || "").trim().toUpperCase();
        const platform = (VIDEO_PLATFORMS as readonly string[]).includes(rawPlatform)
          ? (rawPlatform as VideoPlatform)
          : undefined;
        const videos = await listPublicTutorialVideos(env.DB, {
          sku: sku || undefined,
          platform,
        });
        return jsonResponse(
          { ok: true, videos },
          200,
          { "Cache-Control": "public, max-age=30, must-revalidate" }
        );
      }

      if ((path === "/api/products" || path === "/api/products.json") && method === "GET") {
        const [{ enriched }, siteConfig] = await Promise.all([
          loadCatalogWithBom(env.DB),
          readPublicSiteConfig(env.DB),
        ]);
        return jsonResponse({
          ok: true,
          freeship_threshold_vnd: siteConfig.freeship_threshold_vnd,
          flat_shipping_fee_vnd: siteConfig.flat_shipping_fee_vnd,
          site_config: siteConfig,
          products: enriched,
        });
      }

      // ======================================================================
      // 1b. PUBLIC VOUCHER VALIDATE: POST /api/vouchers/validate
      // ======================================================================
      if (path === "/api/vouchers/validate" && method === "POST") {
        if (!checkRateLimit(`voucher:${clientIp}`, 40, 60_000)) {
          return jsonResponse(
            { ok: false, error: "Bạn kiểm tra mã quá nhanh, vui lòng thử lại sau 1 phút." },
            429
          );
        }
        const parsed = await readJsonSafe<Record<string, unknown>>(request, MAX_PUBLIC_BODY_BYTES);
        if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
        const body = parsed.data;
        const voucherCode = String(body.voucher_code || body.code || "").trim();
        if (!voucherCode) {
          return jsonResponse({ ok: false, error: "Vui lòng nhập mã ưu đãi." }, 400);
        }
        const rawItems = Array.isArray(body.items) ? body.items : [];
        if (rawItems.length === 0 || rawItems.length > 30) {
          return jsonResponse({ ok: false, error: "Giỏ hàng đang trống, vui lòng chọn sản phẩm trước." }, 400);
        }
        const { bySku, byId, bySlug } = await loadCatalogWithBom(env.DB);
        const resolved = resolveCartItems(rawItems, bySku, byId, bySlug);
        if (!resolved.ok) return jsonResponse({ ok: false, error: resolved.error }, 400);

        const evalRes = await evaluateVoucher(
          env.DB,
          voucherCode,
          resolved.items.map((i) => ({
            sku: i.product.sku,
            is_combo: i.product.is_combo,
            unit_price: i.product.price_vnd,
            quantity: i.quantity,
          }))
        );
        if (!evalRes.ok) {
          return jsonResponse({ ok: false, error: evalRes.error }, 400);
        }
        return jsonResponse({ ok: true, voucher: evalRes.voucher }, 200);
      }

      // ======================================================================
      // 2. PUBLIC CREATE ORDER: POST /api/orders
      // ======================================================================
      if (path === "/api/orders" && method === "POST") {
        if (!checkRateLimit(`orders:${clientIp}`, 20, 60_000)) {
          return jsonResponse(
            { ok: false, error: "Thao tác quá nhanh, vui lòng thử lại sau 1 phút." },
            429
          );
        }
        const parsed = await readJsonSafe<Record<string, unknown>>(request, MAX_PUBLIC_BODY_BYTES);
        if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
        const body = parsed.data;

        // Honeypot check
        if (typeof body.website_url_trap === "string" && body.website_url_trap.trim() !== "") {
          return jsonResponse({ ok: false, error: "Yêu cầu không hợp lệ." }, 400);
        }

        // Hard Gate: du_an + BVDLCN 91/2025 consent
        if (body.du_an !== PROJECT_SLUG) {
          return jsonResponse({ ok: false, error: "Thiếu mã định danh dự án hợp lệ (du_an)." }, 400);
        }
        if (body.privacy_consent !== true) {
          return jsonResponse(
            {
              ok: false,
              error:
                "Vui lòng tích chọn đồng ý xử lý dữ liệu cá nhân theo Luật BVDLCN 91/2025/QH15 để đặt hàng.",
            },
            400
          );
        }

        const customerName = String(body.customer_name || "").trim();
        const customerPhone = normalizeVnPhone(body.customer_phone);
        const customerEmail = String(body.customer_email || "").trim().slice(0, 120);
        const assembledAddress = [
          String(body.shipping_address_detail || "").trim(),
          String(body.shipping_ward || "").trim(),
          String(body.shipping_province || "").trim(),
        ]
          .filter(Boolean)
          .join(", ");
        const shippingAddress = String(body.shipping_address || assembledAddress || "").trim();
        const notes = String(body.notes ?? body.customer_note ?? "").trim().slice(0, 500);
        const paymentMethod = body.payment_method === "VIETQR" ? "VIETQR" : "COD";
        const voucherCode = String(body.voucher_code || body.promo_code || "")
          .trim()
          .toUpperCase();

        if (customerName.length < 2 || customerName.length > 120) {
          return jsonResponse({ ok: false, error: "Vui lòng nhập họ và tên người nhận hợp lệ." }, 400);
        }
        if (!isValidVnPhone(customerPhone)) {
          return jsonResponse(
            { ok: false, error: "Số điện thoại Việt Nam không hợp lệ (10 số, bắt đầu bằng 0)." },
            400
          );
        }
        if (shippingAddress.length < 6 || shippingAddress.length > 350) {
          return jsonResponse({ ok: false, error: "Vui lòng nhập đầy đủ địa chỉ nhận hàng." }, 400);
        }

        const rawItems = Array.isArray(body.items) ? body.items : [];
        if (rawItems.length === 0 || rawItems.length > 30) {
          return jsonResponse({ ok: false, error: "Giỏ hàng đang trống hoặc vượt quá giới hạn." }, 400);
        }

        const { bySku, byId, bySlug, bomByCombo } = await loadCatalogWithBom(env.DB);
        const resolved = resolveCartItems(rawItems, bySku, byId, bySlug);
        if (!resolved.ok) {
          return jsonResponse({ ok: false, error: resolved.error }, 400);
        }
        const normalizedItems = resolved.items;
        const overSku = normalizedItems.find((i) => i.quantity > WEB_MAX_UNITS_PER_SKU);
        if (overSku) {
          return jsonResponse(
            {
              ok: false,
              error: `Mỗi sản phẩm đặt tối đa ${WEB_MAX_UNITS_PER_SKU} đơn vị trên website ("${overSku.product.name}"). Đơn số lượng lớn vui lòng liên hệ Zalo/Hotline 0938.791.389.`,
            },
            422
          );
        }
        if (normalizedItems.reduce((n, i) => n + i.quantity, 0) > WEB_MAX_UNITS_PER_ORDER) {
          return jsonResponse(
            {
              ok: false,
              error: `Mỗi đơn trên website tối đa ${WEB_MAX_UNITS_PER_ORDER} đơn vị sản phẩm. Đơn số lượng lớn vui lòng liên hệ Zalo/Hotline 0938.791.389.`,
            },
            422
          );
        }

        const subtotalVnd = normalizedItems.reduce(
          (sum, item) => sum + item.product.price_vnd * item.quantity,
          0
        );

        let discountVnd = 0;
        let appliedVoucher = "";
        let voucherFreeShipping = false;
        let appliedVoucherInfo: ValidatedVoucher | null = null;
        if (voucherCode !== "") {
          const evalRes = await evaluateVoucher(
            env.DB,
            voucherCode,
            normalizedItems.map((i) => ({
              sku: i.product.sku,
              is_combo: i.product.is_combo,
              unit_price: i.product.price_vnd,
              quantity: i.quantity,
            }))
          );
          if (!evalRes.ok) {
            return jsonResponse({ ok: false, error: evalRes.error }, 400);
          }
          discountVnd = evalRes.voucher.discount_vnd;
          appliedVoucher = evalRes.voucher.code;
          voucherFreeShipping = evalRes.voucher.free_shipping;
          appliedVoucherInfo = evalRes.voucher;
        }

        // Freeship rule: >= freeship_threshold_vnd BEFORE discount OR campaign enables free_shipping -> 0đ
        const siteConfig = await readPublicSiteConfig(env.DB);
        const shippingFeeVnd =
          subtotalVnd >= siteConfig.freeship_threshold_vnd || voucherFreeShipping
            ? 0
            : siteConfig.flat_shipping_fee_vnd;

        const totalAmount = Math.max(0, subtotalVnd - discountVnd + shippingFeeVnd);

        // Một batch nguyên tử: upsert khách + đơn + dòng hàng + giữ hàng + khoá mã voucher.
        let orderCode: string;
        try {
          const created = await createOrder(
            env,
            {
              channel: "WEB",
              customer: {
                phone: customerPhone,
                name: customerName,
                email: customerEmail || undefined,
                address: shippingAddress,
              },
              shipping_address: shippingAddress,
              notes,
              items: normalizedItems.map((i) => ({
                sku: i.product.sku,
                quantity: i.quantity,
                unit_price: i.product.price_vnd,
              })),
              shipping_fee_vnd: shippingFeeVnd,
              discount_vnd: discountVnd,
              voucher_code: appliedVoucher,
              payment_method: paymentMethod,
            },
            { source: "WEB", userId: null, redeemVoucherCode: appliedVoucher || undefined }
          );
          orderCode = created.order_code;
        } catch (e) {
          if (e instanceof ApiError && e.status === 409) {
            return jsonResponse({ ok: false, error: e.message }, 409);
          }
          if (e instanceof ApiError && e.status === 422) {
            return jsonResponse({ ok: false, error: e.message }, 400);
          }
          throw e;
        }

        const vietqrUrl = buildVietQrUrl(totalAmount, orderCode);
        const itemsSummary = normalizedItems
          .map((i) => `${i.quantity}x ${i.product.sku}`)
          .join(" | ");
        const pickingGuideText = buildPickingGuideText(
          normalizedItems.map((i) => ({ sku: i.product.sku, quantity: i.quantity })),
          bySku,
          bomByCombo
        );

        const sheetsSync = await syncToGoogleSheetsRealtime(env, {
          action: "order.create",
          order_code: orderCode,
          channel: "WEB",
          customer_name: customerName,
          customer_phone: customerPhone,
          shipping_address: shippingAddress,
          items_summary: itemsSummary,
          picking_guide_text: pickingGuideText,
          subtotal_vnd: subtotalVnd,
          discount_vnd: discountVnd,
          voucher_code: appliedVoucher,
          voucher_partner: appliedVoucherInfo?.partner_name || "",
          voucher_campaign: appliedVoucherInfo?.campaign_name || "",
          voucher_label: appliedVoucherInfo?.label || "",
          shipping_fee_vnd: shippingFeeVnd,
          total_amount: totalAmount,
          payment_method: paymentMethod,
          payment_status: "UNPAID",
          notes,
          items: normalizedItems.map((i) => ({
            sku: i.product.sku,
            quantity: i.quantity,
            unit_price: i.product.price_vnd,
          })),
        });

        const voucherTelegramLine = appliedVoucherInfo
          ? `\nƯu đãi: ${appliedVoucherInfo.partner_name ? `${appliedVoucherInfo.partner_name} · ` : ""}${appliedVoucherInfo.campaign_name} (${appliedVoucherInfo.label} · ${appliedVoucherInfo.code})`
          : "";
        ctx.waitUntil(
          sendTelegramAlert(
            env,
            `🛒 ĐƠN WEB MỚI #${orderCode}\nKhách: ${customerName} (${customerPhone})\nTổng: ${totalAmount.toLocaleString("vi-VN")}đ (${paymentMethod})${voucherTelegramLine}\nNhặt kệ: ${pickingGuideText}\nĐ/c: ${shippingAddress}`
          )
        );

        return jsonResponse(
          {
            ok: true,
            sheets_sync: sheetsSync,
            order: {
              order_code: orderCode,
              subtotal_vnd: subtotalVnd,
              discount_vnd: discountVnd,
              voucher_code: appliedVoucher,
              shipping_fee_vnd: shippingFeeVnd,
              total_amount: totalAmount,
              total_vnd: totalAmount,
              payment_method: paymentMethod,
              payment_status: "UNPAID",
              order_status: "PENDING",
              picking_guide_text: pickingGuideText,
              vietqr_url: vietqrUrl,
              vietqr: {
                bin: VIETQR_BANK_BIN,
                bank_name: "Vietcombank (VCB)",
                account_no: VIETQR_ACCOUNT_NO,
                account_name: VIETQR_ACCOUNT_NAME,
                memo: orderCode,
                qr_url: vietqrUrl,
              },
              bank: {
                bin: VIETQR_BANK_BIN,
                bank_name: "Vietcombank (VCB)",
                account_no: VIETQR_ACCOUNT_NO,
                account_name: VIETQR_ACCOUNT_NAME,
                transfer_content: orderCode,
                qr_url: vietqrUrl,
              },
            },
          },
          201
        );
      }

      // ======================================================================
      // 3. PUBLIC LIGHTWEIGHT PAYMENT STATUS POLL: GET /api/orders/status?code=VK...
      // ======================================================================
      if (path === "/api/orders/status" && method === "GET") {
        const code = (url.searchParams.get("code") || "").trim().toUpperCase();
        if (!/^VK[A-Z0-9]{4,12}$/.test(code)) {
          return jsonResponse({ ok: false, error: "Mã đơn hàng không hợp lệ." }, 400);
        }
        const row = await env.DB.prepare(
          `SELECT order_code, payment_method, payment_status, paid_amount, total_amount, order_status, paid_at
           FROM orders WHERE order_code = ?`
        )
          .bind(code)
          .first<Record<string, unknown>>();
        if (!row) return jsonResponse({ ok: false, error: "Không tìm thấy đơn hàng." }, 404);
        return jsonResponse({
          ok: true,
          order_code: row.order_code,
          payment_method: row.payment_method,
          payment_status: row.payment_status,
          paid_amount_vnd: Number(row.paid_amount || 0),
          total_vnd: Number(row.total_amount || 0),
          order_status: row.order_status,
          paid_at: row.paid_at,
          status: row,
          order: row,
        });
      }

      // ======================================================================
      // 4. PUBLIC ORDER TRACKING (REQUIRES CODE + PHONE): GET /api/orders/track
      // ======================================================================
      if (path === "/api/orders/track" && method === "GET") {
        if (!checkRateLimit(`track:${clientIp}`, 25, 60_000)) {
          return jsonResponse({ ok: false, error: "Thao tác tra cứu quá nhanh, vui lòng đợi 1 phút." }, 429);
        }
        const code = (url.searchParams.get("code") || "").trim().toUpperCase();
        const phone = normalizeVnPhone(url.searchParams.get("phone") || "");

        if (!code || !isValidVnPhone(phone)) {
          return jsonResponse(
            { ok: false, error: "Vui lòng nhập đúng Mã đơn hàng (VD: VK8H3K9P) và Số điện thoại đặt hàng." },
            400
          );
        }

        const order = await env.DB.prepare(
          `SELECT id, order_code, channel, customer_name, customer_phone, shipping_address,
                  shipping_carrier, shipping_tracking_code,
                  subtotal_vnd, shipping_fee_vnd, discount_vnd, voucher_code, total_amount,
                  payment_method, payment_status, paid_amount, order_status, created_at, updated_at
           FROM orders WHERE order_code = ? AND customer_phone = ?`
        )
          .bind(code, phone)
          .first<Record<string, unknown>>();

        if (!order) {
          return jsonResponse(
            {
              ok: false,
              error: "Không tìm thấy đơn hàng khớp với Mã đơn và Số điện thoại này.",
            },
            404
          );
        }

        const [{ results: items }, reviewMap] = await Promise.all([
          env.DB.prepare(
            `SELECT oi.sku, oi.product_name, oi.unit_price, oi.quantity, oi.line_total,
                    COALESCE(p.slug, '') AS product_slug
             FROM order_items oi
             LEFT JOIN products p ON p.sku = oi.sku
             WHERE oi.order_id = ?`
          )
            .bind(order.id)
            .all<Record<string, unknown>>(),
          getOrderReviewsMap(env.DB, Number(order.id)),
        ]);

        const qrUrl =
          order.payment_method === "VIETQR" && order.payment_status !== "PAID"
            ? buildVietQrUrl(
                Math.max(0, Number(order.total_amount) - Number(order.paid_amount || 0)),
                String(order.order_code)
              )
            : null;

        const maskedPhone = maskPhone(phone);

        return jsonResponse({
          ok: true,
          order: {
            order_code: order.order_code,
            channel: order.channel,
            customer_name: order.customer_name,
            customer_phone: order.customer_phone,
            customer_phone_masked: maskedPhone,
            shipping_address: order.shipping_address,
            shipping_address_detail: order.shipping_address,
            shipping_carrier: order.shipping_carrier || "",
            shipping_tracking_code: order.shipping_tracking_code || "",
            subtotal_vnd: order.subtotal_vnd,
            shipping_fee_vnd: order.shipping_fee_vnd,
            discount_vnd: order.discount_vnd,
            voucher_code: order.voucher_code,
            total_amount: order.total_amount,
            total_vnd: Number(order.total_amount),
            payment_method: order.payment_method,
            payment_status: order.payment_status,
            paid_amount: order.paid_amount,
            paid_amount_vnd: Number(order.paid_amount || 0),
            order_status: order.order_status,
            can_review: order.order_status === "COMPLETED",
            created_at: order.created_at,
            updated_at: order.updated_at,
            qr_url: qrUrl,
            vietqr_url: qrUrl,
            items: items.map((it) => ({
              ...it,
              unit_price_vnd: Number(it.unit_price),
              line_total_vnd: Number(it.line_total),
              review: reviewMap.get(String(it.sku)) ?? null,
            })),
          },
        });
      }

      // ======================================================================
      // 4b. PUBLIC PRODUCT REVIEWS: GET /api/reviews | POST /api/reviews
      // ======================================================================
      if (path === "/api/reviews" && method === "GET") {
        if (!checkRateLimit(`reviews:get:${clientIp}`, 60, 60_000)) {
          return jsonResponse({ ok: false, error: "Bạn thao tác quá nhanh, vui lòng thử lại sau 1 phút." }, 429);
        }
        const sku = (url.searchParams.get("sku") || "").trim();
        if (!sku || sku.length > 64) {
          return jsonResponse({ ok: false, error: "Thiếu mã sản phẩm (sku) hợp lệ." }, 400);
        }
        const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
        const pageSize = Math.min(50, Math.max(1, parseInt(url.searchParams.get("page_size") || "10", 10) || 10));
        const rawRating = url.searchParams.get("rating");
        let rating: number | undefined;
        if (rawRating !== null && rawRating !== "") {
          const parsedRating = Number(rawRating);
          if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
            return jsonResponse({ ok: false, error: "Bộ lọc số sao không hợp lệ (1–5)." }, 400);
          }
          rating = parsedRating;
        }
        const { summary, reviews, filteredTotal } = await getReviewSummaryAndList(env.DB, sku, {
          page,
          pageSize,
          rating,
        });
        return jsonResponse({
          ok: true,
          sku,
          summary,
          reviews,
          page,
          page_size: pageSize,
          total: filteredTotal,
        });
      }

      if (path === "/api/reviews" && method === "POST") {
        if (!checkRateLimit(`reviews:post:${clientIp}`, 10, 60_000)) {
          return jsonResponse(
            { ok: false, error: "Bạn gửi đánh giá quá nhanh, vui lòng thử lại sau 1 phút." },
            429
          );
        }
        const parsed = await readJsonSafe<Record<string, unknown>>(request, MAX_PUBLIC_BODY_BYTES);
        if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
        const body = parsed.data;

        if (typeof body.website_url_trap === "string" && body.website_url_trap.trim() !== "") {
          return jsonResponse({ ok: false, error: "Yêu cầu không hợp lệ." }, 400);
        }

        const orderCode = String(body.order_code || "").trim().toUpperCase();
        const phone = normalizeVnPhone(body.customer_phone ?? body.phone);
        const sku = String(body.sku || "").trim();
        const rating = Number(body.rating);
        const reviewerNameInput = String(body.reviewer_name || "").trim().slice(0, 80);
        const title = String(body.title || "").trim().slice(0, 120);
        const comment = String(body.comment || "").trim().slice(0, 1500);

        if (orderCode && !/^VK[A-Z0-9]{4,16}$/.test(orderCode)) {
          return jsonResponse({ ok: false, error: "Mã đơn hàng không hợp lệ (VD: VK2408)." }, 400);
        }
        if (!isValidVnPhone(phone)) {
          return jsonResponse(
            { ok: false, error: "Số điện thoại nhận hàng không hợp lệ (10 số, bắt đầu bằng 0)." },
            400
          );
        }
        if (!sku || sku.length > 64) {
          return jsonResponse({ ok: false, error: "Thiếu mã sản phẩm cần đánh giá." }, 400);
        }
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
          return jsonResponse({ ok: false, error: "Vui lòng chọn số sao đánh giá từ 1 đến 5." }, 400);
        }

        if (!checkRateLimit(`reviews:order:${orderCode || "auto"}:${phone}`, 6, 300_000)) {
          return jsonResponse(
            { ok: false, error: "Bạn gửi đánh giá cho đơn hàng này quá nhanh, vui lòng thử lại sau ít phút." },
            429
          );
        }

        let order: { id: number; order_code: string; customer_name: string; order_status: string } | null = null;
        let item: { id: number; sku: string; product_name: string } | null = null;

        if (orderCode) {
          order = await env.DB.prepare(
            `SELECT id, order_code, customer_name, order_status
             FROM orders WHERE order_code = ? AND customer_phone = ?`
          )
            .bind(orderCode, phone)
            .first<{ id: number; order_code: string; customer_name: string; order_status: string }>();

          if (!order) {
            return jsonResponse(
              { ok: false, error: "Không tìm thấy đơn hàng khớp với Mã đơn và Số điện thoại này." },
              404
            );
          }
          if (order.order_status === "CANCELLED" || order.order_status === "RETURNED") {
            return jsonResponse(
              { ok: false, error: "Đơn hàng đã hủy hoặc hoàn trả không thể gửi đánh giá." },
              400
            );
          }
          if (order.order_status !== "COMPLETED") {
            return jsonResponse(
              { ok: false, error: "Chỉ đơn hàng đã giao thành công mới có thể gửi đánh giá sản phẩm." },
              400
            );
          }

          item = await env.DB.prepare(
            `SELECT id, sku, product_name FROM order_items WHERE order_id = ? AND sku = ?`
          )
            .bind(order.id, sku)
            .first<{ id: number; sku: string; product_name: string }>();

          if (!item) {
            return jsonResponse(
              { ok: false, error: "Sản phẩm này không nằm trong đơn hàng của bạn." },
              400
            );
          }

          const existing = await env.DB.prepare(
            `SELECT id FROM product_reviews WHERE order_id = ? AND sku = ?`
          )
            .bind(order.id, sku)
            .first<{ id: number }>();
          if (existing) {
            return jsonResponse(
              { ok: false, error: `Bạn đã đánh giá sản phẩm này cho đơn hàng ${order.order_code} rồi.` },
              409
            );
          }
        } else {
          // Tự động tra cứu đơn COMPLETED mới nhất theo SĐT có chứa SKU và chưa đánh giá
          const matched = await env.DB.prepare(
            `SELECT o.id, o.order_code, o.customer_name, o.order_status,
                    oi.id AS item_id, oi.sku, oi.product_name
             FROM orders o
             INNER JOIN order_items oi ON oi.order_id = o.id
             WHERE o.customer_phone = ?
               AND o.order_status = 'COMPLETED'
               AND oi.sku = ?
               AND NOT EXISTS (
                 SELECT 1 FROM product_reviews pr
                 WHERE pr.order_id = o.id AND pr.sku = ?
               )
             ORDER BY o.created_at DESC, o.id DESC
             LIMIT 1`
          )
            .bind(phone, sku, sku)
            .first<{
              id: number;
              order_code: string;
              customer_name: string;
              order_status: string;
              item_id: number;
              sku: string;
              product_name: string;
            }>();

          if (!matched) {
            const alreadyReviewed = await env.DB.prepare(
              `SELECT o.id
               FROM orders o
               INNER JOIN order_items oi ON oi.order_id = o.id
               INNER JOIN product_reviews pr ON pr.order_id = o.id AND pr.sku = oi.sku
               WHERE o.customer_phone = ?
                 AND o.order_status = 'COMPLETED'
                 AND oi.sku = ?
               LIMIT 1`
            )
              .bind(phone, sku)
              .first<{ id: number }>();

            if (alreadyReviewed) {
              return jsonResponse(
                { ok: false, error: "Bạn đã đánh giá sản phẩm này cho đơn hàng đã mua rồi." },
                409
              );
            }

            const uncompletedOrder = await env.DB.prepare(
              `SELECT o.order_status
               FROM orders o
               INNER JOIN order_items oi ON oi.order_id = o.id
               WHERE o.customer_phone = ?
                 AND oi.sku = ?
                 AND o.order_status != 'COMPLETED'
               ORDER BY o.created_at DESC, o.id DESC
               LIMIT 1`
            )
              .bind(phone, sku)
              .first<{ order_status: string }>();

            if (uncompletedOrder) {
              if (uncompletedOrder.order_status === "CANCELLED" || uncompletedOrder.order_status === "RETURNED") {
                return jsonResponse(
                  { ok: false, error: "Đơn hàng đã hủy hoặc hoàn trả không thể gửi đánh giá." },
                  400
                );
              }
              return jsonResponse(
                { ok: false, error: "Chỉ đơn hàng đã giao thành công mới có thể gửi đánh giá sản phẩm." },
                400
              );
            }

            return jsonResponse(
              { ok: false, error: "Không tìm thấy đơn hàng đã giao thành công chứa sản phẩm này cho số điện thoại của bạn." },
              404
            );
          }

          order = {
            id: matched.id,
            order_code: matched.order_code,
            customer_name: matched.customer_name,
            order_status: matched.order_status,
          };
          item = {
            id: matched.item_id,
            sku: matched.sku,
            product_name: matched.product_name,
          };
        }

        const [phoneHash] = await Promise.all([
          hashPhoneForReview(phone, env.ADMIN_SESSION_SECRET),
        ]);
        const phoneMasked = maskPhone(phone);
        const reviewerName =
          reviewerNameInput.length >= 2
            ? reviewerNameInput
            : String(order.customer_name || "Khách hàng VKINNO").trim().slice(0, 80) || "Khách hàng VKINNO";

        let reviewId: number;
        try {
          const ins = await env.DB.prepare(
            `INSERT INTO product_reviews (
              sku, order_id, order_code, reviewer_name, phone_hash, phone_masked,
              rating, title, comment, status, is_verified
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'VISIBLE', 1)`
          )
            .bind(
              sku,
              order.id,
              order.order_code,
              reviewerName,
              phoneHash,
              phoneMasked,
              rating,
              title,
              comment
            )
            .run();
          reviewId = Number(ins.meta.last_row_id);
        } catch (e) {
          if (isUniqueError(e, "order_id") || isUniqueError(e, "product_reviews")) {
            return jsonResponse(
              { ok: false, error: `Bạn đã đánh giá sản phẩm này cho đơn hàng ${order.order_code} rồi.` },
              409
            );
          }
          throw e;
        }

        const createdReview = await env.DB.prepare(
          `SELECT id, sku, reviewer_name, phone_masked, rating, title, comment,
                  admin_reply, admin_reply_at, is_verified, created_at
           FROM product_reviews WHERE id = ?`
        )
          .bind(reviewId)
          .first<Record<string, unknown>>();

        ctx.waitUntil(
          sendTelegramAlert(
            env,
            `⭐ ĐÁNH GIÁ MỚI (${rating}/5★) · Đơn #${order.order_code}\nSản phẩm: ${item.product_name} (${sku})\nKhách: ${reviewerName} (${phoneMasked})${comment ? `\nNội dung: ${comment.slice(0, 200)}` : ""}`
          )
        );

        return jsonResponse({ ok: true, review: createdReview }, 201);
      }

      // ======================================================================
      // 5. PUBLIC LEADS (B2B Gara/Solar, Contact, KOC Bossman): POST /api/leads
      // ======================================================================
      if (path === "/api/leads" && method === "POST") {
        if (!checkRateLimit(`leads:${clientIp}`, 15, 60_000)) {
          return jsonResponse({ ok: false, error: "Gửi biểu mẫu quá nhanh, vui lòng thử lại sau 1 phút." }, 429);
        }
        const parsed = await readJsonSafe<Record<string, unknown>>(request, MAX_PUBLIC_BODY_BYTES);
        if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
        const body = parsed.data;

        if (typeof body.website_url_trap === "string" && body.website_url_trap.trim() !== "") {
          return jsonResponse({ ok: false, error: "Yêu cầu không hợp lệ." }, 400);
        }
        if (body.du_an !== PROJECT_SLUG) {
          return jsonResponse({ ok: false, error: "Thiếu trường định danh dự án (du_an)." }, 400);
        }
        if (body.privacy_consent !== true) {
          return jsonResponse(
            {
              ok: false,
              error:
                "Vui lòng tích chọn đồng ý xử lý dữ liệu cá nhân theo Luật BVDLCN 91/2025/QH15 trước khi gửi.",
            },
            400
          );
        }

        const rawType = String(body.lead_type || "CONTACT").toUpperCase();
        const leadType = rawType === "B2B" || rawType === "KOC" ? rawType : "CONTACT";
        const contactName = String(body.contact_name || body.name || "").trim();
        const phone = normalizeVnPhone(body.phone);
        const companyName = String(body.company_name || "").trim().slice(0, 160);
        const email = String(body.email || "").trim().slice(0, 120);
        const city = String(body.city || "").trim().slice(0, 100);
        const interest = String(body.interest || "").trim().slice(0, 160);
        const volumeEstimate = String(
          body.volume_estimate || body.estimated_volume || body.follower_count || ""
        )
          .trim()
          .slice(0, 120);
        const socialLink = String(body.social_link || body.channel_url || "").trim().slice(0, 250);
        const message = String(body.message || "").trim().slice(0, 1000);
        const sourceUrl = String(body.source_url || "").trim().slice(0, 250);

        if (contactName.length < 2) {
          return jsonResponse({ ok: false, error: "Vui lòng nhập họ tên người liên hệ." }, 400);
        }
        if (!isValidVnPhone(phone)) {
          return jsonResponse({ ok: false, error: "Số điện thoại liên hệ không hợp lệ." }, 400);
        }

        const res = await env.DB.prepare(
          `INSERT INTO leads (
            lead_type, company_name, contact_name, phone, email, city,
            interest, volume_estimate, social_link, message, status,
            du_an, privacy_consent, source_url
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', ?, 1, ?)`
        )
          .bind(
            leadType,
            companyName,
            contactName,
            phone,
            email,
            city,
            interest,
            volumeEstimate,
            socialLink,
            message,
            PROJECT_SLUG,
            sourceUrl
          )
          .run();

        const sheetsLeadSync = await syncToGoogleSheetsRealtime(env, {
          action: "lead.create",
          lead_type: leadType,
          company_name: companyName,
          contact_name: contactName,
          phone,
          email,
          city,
          interest,
          volume_estimate: volumeEstimate,
          social_link: socialLink,
          message,
          source_url: sourceUrl,
        });

        ctx.waitUntil(
          sendTelegramAlert(
            env,
            `📩 LEAD MỚI [${leadType}] #${res.meta.last_row_id}\nLiên hệ: ${contactName} - ${phone}\nĐơn vị: ${companyName || "Cá nhân"}\nNhu cầu: ${interest || message || socialLink}`
          )
        );

        return jsonResponse(
          {
            ok: true,
            lead_id: Number(res.meta.last_row_id),
            sheets_sync: sheetsLeadSync,
            message: "Đã ghi nhận thông tin thành công. VKINNO sẽ liên hệ trong giờ hành chính.",
          },
          201
        );
      }

      // ======================================================================
      // 6. SEPAY VIETQR WEBHOOK (6 SECURITY GATES): POST /api/webhook/sepay
      // ======================================================================
      if (path === "/api/webhook/sepay" && method === "POST") {
        if (!env.SEPAY_WEBHOOK_API_KEY) {
          return jsonResponse({ success: false, error: "Webhook secret not configured" }, 503);
        }

        // Gate 2: Constant-time Apikey authentication
        const authHeader = request.headers.get("Authorization") || "";
        const expectedHeader = `Apikey ${env.SEPAY_WEBHOOK_API_KEY}`;
        const validAuth = await timingSafeCompare(authHeader, expectedHeader);
        if (!validAuth) {
          return jsonResponse({ success: false, error: "Unauthorized" }, 401);
        }

        // Gate 1: Strict 16KB body limit
        const parsed = await readJsonSafe<Record<string, unknown>>(request, MAX_PUBLIC_BODY_BYTES);
        if (!parsed.ok) {
          return jsonResponse({ success: false, error: parsed.error }, parsed.status);
        }
        const payload = parsed.data;
        const txId = Number(payload.id);
        if (!Number.isInteger(txId) || txId <= 0) {
          return jsonResponse({ success: false, error: "Invalid transaction id" }, 400);
        }

        // Gate 4: Idempotency check BEFORE any state mutation
        const existingTx = await env.DB.prepare(
          `SELECT id, match_status, matched_order_code FROM sepay_webhook_logs WHERE sepay_tx_id = ?`
        )
          .bind(txId)
          .first();
        if (existingTx) {
          return jsonResponse({
            success: true,
            duplicate: true,
            match_status: existingTx.match_status,
            matched_order_code: existingTx.matched_order_code,
          });
        }

        const gateway = String(payload.gateway || "VCB");
        const accountNumber = String(payload.accountNumber || "").trim();
        const transferType = String(payload.transferType || "").trim();
        const transferAmount = Math.round(Number(payload.transferAmount || 0));
        const referenceCode = payload.referenceCode ? String(payload.referenceCode) : null;
        const content = String(payload.content || payload.description || "");

        // Gate 3: Direction ("in") & Exact VCB corporate account ("0491000082331")
        if (transferType !== "in" || accountNumber !== VIETQR_ACCOUNT_NO || transferAmount <= 0) {
          await env.DB.prepare(
            `INSERT OR IGNORE INTO sepay_webhook_logs (
              sepay_tx_id, gateway, account_number, transfer_type, transfer_amount,
              reference_code, content, matched_order_code, match_status, raw_payload
            ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'IGNORED', ?)`
          )
            .bind(
              txId,
              gateway,
              accountNumber,
              transferType,
              Math.max(0, transferAmount),
              referenceCode,
              content,
              parsed.raw
            )
            .run();
          return jsonResponse({ success: true, ignored: true });
        }

        // Gate 5: Extract order code VKxxxx without PII
        const codeCandidate = `${String(payload.code || "")} ${content}`;
        const codeMatch = codeCandidate.match(/\b(VK[A-Z0-9]{4,10})\b/i);
        const extractedCode = codeMatch ? codeMatch[1].toUpperCase() : null;

        let targetOrder: {
          id: number;
          order_code: string;
          total_amount: number;
          paid_amount: number;
          payment_status: string;
        } | null = null;

        if (extractedCode) {
          targetOrder = await env.DB.prepare(
            `SELECT id, order_code, total_amount, paid_amount, payment_status
             FROM orders WHERE order_code = ?`
          )
            .bind(extractedCode)
            .first();
        }

        // Gate 6: Atomic D1 batch (PAID vs PARTIAL vs UNMATCHED)
        if (!targetOrder) {
          await env.DB.prepare(
            `INSERT INTO sepay_webhook_logs (
              sepay_tx_id, gateway, account_number, transfer_type, transfer_amount,
              reference_code, content, matched_order_code, match_status, raw_payload
            ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'UNMATCHED', ?)`
          )
            .bind(
              txId,
              gateway,
              accountNumber,
              transferType,
              transferAmount,
              referenceCode,
              content,
              parsed.raw
            )
            .run();

          ctx.waitUntil(
            sendTelegramAlert(
              env,
              `⚠️ TIỀN VÀO CHƯA RÕ MÃ ĐƠN: +${transferAmount.toLocaleString("vi-VN")}đ\nNội dung: ${content}\nGán đơn tại /quan-tri/tong-quan (Giao dịch SePay chưa khớp).`
            )
          );
          return jsonResponse({ success: true, match_status: "UNMATCHED" });
        }

        // Ghi nhận qua cùng hàm thanh toán của trang quản trị; payments.sepay_tx_id UNIQUE nên
        // gửi lại cùng giao dịch (kể cả đồng thời) không tạo payment thứ hai.
        const matchedOrder = targetOrder;
        try {
          await env.DB.batch([
            ...addPaymentStmts(
              env.DB,
              matchedOrder.id,
              {
                kind: "RECEIPT",
                amount_vnd: transferAmount,
                method: "VIETQR",
                reference: referenceCode ?? undefined,
                note: "SePay webhook",
              },
              { userId: null, sepayTxId: txId }
            ),
            env.DB.prepare(
              `INSERT INTO sepay_webhook_logs (
                sepay_tx_id, gateway, account_number, transfer_type, transfer_amount,
                reference_code, content, matched_order_code, match_status, raw_payload
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?,
                (SELECT CASE WHEN payment_status = 'PAID' THEN 'PAID' ELSE 'PARTIAL' END FROM orders WHERE id = ?), ?)`
            ).bind(
              txId,
              gateway,
              accountNumber,
              transferType,
              transferAmount,
              referenceCode,
              content,
              matchedOrder.order_code,
              matchedOrder.id,
              parsed.raw
            ),
          ]);
        } catch (e) {
          if (isUniqueError(e, "sepay_tx_id")) {
            const dup = await env.DB.prepare(
              `SELECT match_status, matched_order_code FROM sepay_webhook_logs WHERE sepay_tx_id = ?`
            )
              .bind(txId)
              .first();
            return jsonResponse({
              success: true,
              duplicate: true,
              match_status: dup?.match_status ?? null,
              matched_order_code: dup?.matched_order_code ?? null,
            });
          }
          throw e;
        }

        const settled = (await env.DB.prepare(
          `SELECT paid_amount, payment_status FROM orders WHERE id = ?`
        )
          .bind(matchedOrder.id)
          .first()) as { paid_amount: number; payment_status: string };
        const newPaidAmount = Number(settled.paid_amount);
        const nextStatus = settled.payment_status === "PAID" ? "PAID" : "PARTIAL";

        const sheetsSepaySync = await syncToGoogleSheetsRealtime(env, {
          action: "sepay.webhook",
          id: txId,
          gateway,
          accountNumber,
          transferType,
          transferAmount,
          referenceCode,
          content,
        });

        ctx.waitUntil(
          sendTelegramAlert(
            env,
            nextStatus === "PAID"
              ? `✅ ĐÃ NHẬN ĐỦ TIỀN ĐƠN #${targetOrder.order_code}: +${transferAmount.toLocaleString("vi-VN")}đ (Tổng nhận: ${newPaidAmount.toLocaleString("vi-VN")}đ) — Đóng gói: /quan-tri/don-hang/${matchedOrder.id}`
              : `⚠️ CHUYỂN THIẾU ĐƠN #${targetOrder.order_code}: Nhận ${newPaidAmount.toLocaleString("vi-VN")}đ / Cần ${Number(targetOrder.total_amount).toLocaleString("vi-VN")}đ`
          )
        );

        return jsonResponse({
          success: true,
          match_status: nextStatus,
          matched_order_code: targetOrder.order_code,
          paid_amount: newPaidAmount,
          sheets_sync: sheetsSepaySync,
        });
      }

      return jsonResponse({ ok: false, error: "Endpoint API không tồn tại." }, 404);
    } catch (err) {
      console.error("Worker API unhandled error:", err);
      return jsonResponse(
        {
          ok: false,
          error:
            "Hệ thống đang bận xử lý. Quý khách vui lòng thử lại hoặc liên hệ Zalo/Hotline 0938.791.389.",
        },
        500
      );
    }
  },
};
