// Route công khai đồng bộ realtime của Cửa hàng & Chi tiết sản phẩm:
// GET /san-pham, GET /san-pham/:slug, GET /sitemap-san-pham.xml, GET /google-shopping.xml
import { formatVndShort, pageSeo, productSeo } from '../src/data/seo';
import { SITE_CONFIG } from '../src/data/siteConfig';
import { svg } from '../src/shared/icons';
import { VOLUME_BUCKET_LABELS, VOLUME_BUCKET_ORDER, formatVariantLabel, getVolumeBucket, sortVariants, type VolumeBucket } from '../src/shared/variants';
import { readPublicSiteConfig } from './lib/site-config';
import {
  getReviewSummariesBySkus,
  getReviewSummaryAndList,
  type PublicReview,
  type ReviewSummary,
} from './lib/reviews';
import { listPublicTutorialVideos, type PublicTutorialVideo } from './lib/videos';
import { VIDEO_PLATFORM_META } from '../src/shared/videos';
import type { Env } from './lib/env';
import { esc, jsonForScript } from './blog/html';
import { SITE_URL, fillShell } from './blog/render';
import { sqlToIso } from './blog/store';
import { categoryIdFromName, loadResolvedCatalog, type ResolvedCatalogProduct } from './lib/catalog';

// Cho phép gạch ngang liên tiếp như `---` ở slug combo kế thừa từ Haravan, vẫn chặn `.` `/` và đầu/cuối là `-`.
const SLUG_RE = /^[a-z0-9]+(?:-+[a-z0-9]+)*$/;
const PRODUCT_GTIN: Record<string, string> = {
  'VK-SOLAR-SHIELD-5L': '8938520377024',
  'NEXCLEAN500ML': '8938520377079',
  'VK-CLEARWAY-GLASSPRO-500ML': '8938520377055',
  'VK-CLEARWAY-AUTO-5L': '8938520377963',
  'VK-BOSSMAN-DESCALER-500ML': '8938520377017',
};
const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'public, max-age=0, must-revalidate',
};

function vnd(n: number): string {
  return `${Math.round(n).toLocaleString('vi-VN')} ₫`;
}

function discountPct(p: ResolvedCatalogProduct): number {
  return p.listed_price_vnd > p.price_vnd
    ? Math.round(((p.listed_price_vnd - p.price_vnd) / p.listed_price_vnd) * 100)
    : 0;
}

async function loadShell(env: Env, url: URL, name: 'san-pham-danh-sach' | 'san-pham-chi-tiet'): Promise<string | null> {
  const res = await env.ASSETS.fetch(new Request(new URL(`/vk-khung/${name}/`, url).toString()));
  if (!res.ok) return null;
  return res.text();
}

async function notFound(env: Env, url: URL): Promise<Response> {
  const res = await env.ASSETS.fetch(new Request(new URL('/__khong-ton-tai__', url).toString()));
  return new Response(res.body, { status: 404, headers: res.headers });
}

function renderBreadcrumb(items: { label: string; href?: string }[]): string {
  return `<nav aria-label="Breadcrumb" class="mb-4"><ol class="flex flex-nowrap sm:flex-wrap items-center gap-1.5 text-sm font-medium text-slate-600 overflow-x-auto scrollbar-none whitespace-nowrap">${items
    .map((it, idx) => {
      const sep = idx > 0 ? `<li aria-hidden="true" class="text-slate-400 shrink-0">${svg('chevron-right', 'text-xs')}</li>` : '';
      const node = it.href
        ? `<li class="shrink-0"><a href="${esc(it.href)}" class="inline-flex items-center min-h-11 py-1 text-slate-600 hover:text-[#1E2B6B] transition-colors">${esc(it.label)}</a></li>`
        : `<li aria-current="page" class="text-slate-900 font-bold truncate max-w-[240px] sm:max-w-md">${esc(it.label)}</li>`;
      return `${sep}${node}`;
    })
    .join('')}</ol></nav>`;
}

function formatReviewDate(sqlDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(sqlDate || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : sqlDate || '';
}

function renderStars(rating: number, sizeClass = 'text-sm'): string {
  const filled = Math.max(0, Math.min(5, Math.round(rating)));
  return Array.from({ length: 5 }, (_, idx) =>
    idx < filled
      ? svg('star-filled', `${sizeClass} text-[#F59E0B]`)
      : svg('star', `${sizeClass} text-[#CBD5E1]`),
  ).join('');
}

function renderReviewCard(r: PublicReview): string {
  return `<article class="p-4 sm:p-5 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] space-y-2.5" data-review-item data-rating="${r.rating}">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <strong class="text-sm font-extrabold text-[#0F172A]">${esc(r.reviewer_name)}</strong>
        ${r.phone_masked ? `<span class="text-xs font-semibold text-[#64748B] tabular-nums">(${esc(r.phone_masked)})</span>` : ''}
        ${r.is_verified === 1 ? `<span class="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#047857] bg-[#ECFDF5] border border-[#A7F3D0] px-2 py-0.5 rounded-full">${svg('circle-check', 'text-xs')} Đã mua hàng</span>` : ''}
      </div>
      <span class="text-xs font-medium text-[#64748B] tabular-nums">${esc(formatReviewDate(r.created_at))}</span>
    </div>
    <div class="flex items-center gap-1" aria-label="${r.rating} trên 5 sao">${renderStars(r.rating, 'text-sm')}</div>
    ${r.title ? `<p class="text-sm font-bold text-[#0F172A]">${esc(r.title)}</p>` : ''}
    ${r.comment ? `<p class="text-sm text-[#334155] leading-relaxed whitespace-pre-line">${esc(r.comment)}</p>` : ''}
    ${
      r.admin_reply
        ? `<div class="mt-2 p-3 rounded-xl bg-white border border-[#E2E8F0] text-xs sm:text-sm space-y-1">
            <p class="font-extrabold text-[#1E2B6B]">Phản hồi từ VKINNO:</p>
            <p class="text-[#334155] whitespace-pre-line">${esc(r.admin_reply)}</p>
          </div>`
        : ''
    }
  </article>`;
}

function renderReviewsSection(sku: string, summary: ReviewSummary, reviews: PublicReview[]): string {
  const hasReviews = summary.total > 0;
  const bars = (['5', '4', '3', '2', '1'] as const)
    .map((star) => {
      const count = summary.breakdown[star] || 0;
      const pct = hasReviews ? Math.round((count / summary.total) * 100) : 0;
      return `<button type="button" data-review-filter="${star}" class="w-full flex items-center gap-2.5 text-xs group cursor-pointer hover:bg-[#F8FAFC] rounded-lg px-2 py-1 transition-colors">
        <span class="font-bold text-[#0F172A] w-10 text-left shrink-0 tabular-nums">${star} sao</span>
        <span class="flex-1 h-2 rounded-full bg-[#E2E8F0] overflow-hidden">
          <span data-review-bar-fill="${star}" class="block h-full rounded-full bg-[#F59E0B] transition-all" style="width:${pct}%"></span>
        </span>
        <span data-review-bar-count="${star}" class="w-8 text-right font-semibold text-[#475569] tabular-nums">${count}</span>
      </button>`;
    })
    .join('');

  const filterPills = [
    { val: '', label: `Tất cả (${summary.total})` },
    ...(['5', '4', '3', '2', '1'] as const).map((s) => ({
      val: s,
      label: `${s} sao (${summary.breakdown[s] || 0})`,
    })),
  ]
    .map(
      (f, idx) => `<button type="button" data-review-filter="${esc(f.val)}" class="min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
        idx === 0
          ? 'bg-[#FFF7ED] text-[#9A3412] border-[#FF8A15] font-extrabold'
          : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:border-[#CBD5E1]'
      }">${esc(f.label)}</button>`,
    )
    .join('');

  return `<section id="danh-gia-san-pham" data-reviews-section data-sku="${esc(sku)}" data-total="${summary.total}" class="bg-white p-6 sm:p-8 rounded-2xl border border-[#E2E8F0] shadow-xs space-y-6">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
      <div>
        <h2 class="text-base sm:text-lg font-extrabold text-[#0F172A] uppercase tracking-wider font-montserrat">Đánh giá từ khách hàng đã mua</h2>
        <p class="text-xs sm:text-sm text-[#475569] mt-0.5">
          Chỉ khách có đơn hàng giao thành công tại VKINNO mới có thể gửi đánh giá.
          <a href="/tai-khoan" class="font-bold text-[#1E2B6B] hover:underline ml-1">Tra cứu đơn hàng →</a>
        </p>
      </div>
      <button type="button" id="btn-toggle-review-form" aria-expanded="false" aria-controls="pdp-review-form-wrap" class="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl bg-[#EEF2FF] hover:bg-[#FF8A15] text-[#1E2B6B] hover:text-[#0F1638] text-xs font-extrabold uppercase tracking-wide transition-colors cursor-pointer shrink-0">
        Viết đánh giá sản phẩm
      </button>
    </div>

    <div id="pdp-review-form-wrap" class="hidden">
      <form id="pdp-review-form" data-sku="${esc(sku)}" class="p-4 sm:p-5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0]">
          <div>
            <h3 class="text-sm font-extrabold text-[#0F172A] uppercase tracking-wide">Gửi đánh giá sản phẩm</h3>
            <p class="text-xs text-[#475569] mt-0.5">
              Chỉ cần nhập số điện thoại đã đặt hàng (đơn giao thành công) để xác thực.
            </p>
          </div>
          <button type="button" id="btn-close-review-form" class="min-h-[36px] px-3 py-1 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-xs font-bold text-[#475569] cursor-pointer transition-colors">
            Đóng
          </button>
        </div>

        <div class="space-y-1">
          <label for="pdp-review-phone" class="block text-xs font-extrabold text-[#334155] uppercase">Số điện thoại đặt hàng *</label>
          <input type="tel" id="pdp-review-phone" name="customer_phone" required placeholder="VD: 0938791389" class="w-full px-3 py-2 border border-[#CBD5E1] rounded-xl text-sm font-bold bg-white focus:outline-none focus:border-[#1E2B6B] text-[#0F172A] tabular-nums" />
        </div>

        <div class="space-y-1">
          <span class="block text-xs font-extrabold text-[#334155] uppercase">Mức độ hài lòng *</span>
          <div class="flex flex-wrap items-center gap-1" data-pdp-star-picker>
            ${[1, 2, 3, 4, 5]
              .map(
                (n) => `<button type="button" data-star-btn="${n}" aria-label="Chọn ${n} sao" class="p-1.5 rounded-lg hover:bg-white cursor-pointer transition-colors">
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="w-6 h-6 text-[#F59E0B]"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/></svg>
                </button>`,
              )
              .join('')}
            <span class="ml-2 text-xs font-bold text-[#0F172A]" data-star-label>5/5 sao (Rất hài lòng)</span>
          </div>
          <input type="hidden" name="rating" value="5" />
        </div>

        <div class="space-y-1">
          <label for="pdp-review-name" class="block text-xs font-extrabold text-[#334155] uppercase">Tên hiển thị</label>
          <input type="text" id="pdp-review-name" name="reviewer_name" maxlength="80" placeholder="Để trống sẽ dùng tên trên đơn hàng" class="w-full px-3 py-2 border border-[#CBD5E1] rounded-xl text-sm font-semibold bg-white focus:outline-none focus:border-[#1E2B6B] text-[#0F172A]" />
        </div>

        <div class="space-y-1">
          <label for="pdp-review-comment" class="block text-xs font-extrabold text-[#334155] uppercase">Nhận xét chi tiết</label>
          <textarea id="pdp-review-comment" name="comment" rows="3" maxlength="1500" placeholder="Chia sẻ cảm nhận thực tế sau khi sử dụng sản phẩm..." class="w-full px-3 py-2 border border-[#CBD5E1] rounded-xl text-sm bg-white focus:outline-none focus:border-[#1E2B6B] text-[#0F172A]"></textarea>
        </div>

        <div id="pdp-review-err" class="hidden p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-bold text-[#991B1B]" role="alert"></div>

        <div class="flex flex-wrap items-center justify-between gap-3">
          <button type="submit" id="btn-submit-pdp-review" class="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1E2B6B] hover:bg-[#FF8A15] text-white hover:text-[#0F1638] text-xs font-extrabold uppercase tracking-wider cursor-pointer transition-colors">
            Gửi đánh giá sản phẩm
          </button>
          <a href="/tai-khoan" class="text-xs font-bold text-[#1E2B6B] hover:underline">
            Tra cứu đơn hàng tại đây →
          </a>
        </div>
      </form>
    </div>

    <div id="pdp-review-success" class="hidden p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs sm:text-sm font-bold text-[#047857]" role="status"></div>

    <div class="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-6 items-center bg-[#F8FAFC] p-4 sm:p-5 rounded-2xl border border-[#E2E8F0]">
      <div class="text-center md:border-r md:border-[#E2E8F0] md:pr-6 space-y-1.5">
        <div class="text-3xl sm:text-4xl font-black text-[#0F172A] font-montserrat tabular-nums"><span data-review-avg>${hasReviews ? summary.average.toFixed(1) : '0.0'}</span><span class="text-base font-bold text-[#64748B]"> / 5</span></div>
        <div class="flex items-center justify-center gap-1" data-review-stars>${renderStars(hasReviews ? summary.average : 0, 'text-base')}</div>
        <p class="text-xs font-bold text-[#475569] tabular-nums" data-review-total-label>${hasReviews ? `${summary.total} đánh giá đã xác thực` : 'Chưa có đánh giá nào'}</p>
      </div>
      <div class="space-y-1">${bars}</div>
    </div>

    <div class="${hasReviews ? 'flex' : 'hidden'} flex-wrap gap-2" data-review-filter-bar>${filterPills}</div>

    <div id="reviews-list" class="space-y-4">
      ${
        reviews.length > 0
          ? reviews.map(renderReviewCard).join('')
          : `<div class="text-center py-8 px-4 rounded-2xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] space-y-2">
              <p class="text-sm font-bold text-[#0F172A]">Chưa có đánh giá nào cho sản phẩm này.</p>
              <p class="text-xs text-[#475569]">Đã nhận hàng? Bấm nút <strong>Viết đánh giá sản phẩm</strong> ở trên để gửi đánh giá trực tiếp, hoặc <a href="/tai-khoan" class="font-bold text-[#1E2B6B] hover:underline">tra cứu mã đơn tại đây</a>.</p>
            </div>`
      }
    </div>

    ${
      summary.total > reviews.length
        ? `<div class="text-center pt-2">
            <button type="button" id="btn-load-more-reviews" data-next-page="2" class="min-h-[44px] px-5 py-2.5 rounded-xl border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-xs font-extrabold uppercase tracking-wider text-[#1E2B6B] cursor-pointer transition-colors">
              Xem thêm đánh giá
            </button>
          </div>`
        : ''
    }
  </section>`;
}

function renderProductCard(
  p: ResolvedCatalogProduct,
  ratingStat?: { average: number; total: number },
): string {
  const disc = discountPct(p);
  const href = `/san-pham/${esc(p.slug)}`;
  const meta = p.volume_ml >= 5000 ? `${esc(p.brand)} · Can 5L VAT 8%` : esc(p.brand || 'VKINNO');
  return `<article class="group relative bg-white rounded-2xl overflow-hidden shadow-xs border border-slate-200 hover:border-[#FF8A15] hover:shadow-lg transition-all duration-200 flex flex-col justify-between" data-product-card data-name="${esc(p.name)}" data-sku="${esc(p.sku)}" data-price="${p.price_vnd}">
  <div class="relative">
    ${
      disc > 0
        ? `<span data-live-discount="${esc(p.sku)}" class="absolute top-3 left-3 bg-[#C81E1E] text-white text-xs font-extrabold px-2.5 py-1 rounded-full z-10 shadow-xs tabular-nums">-${disc}%</span>`
        : ''
    }
    ${
      p.is_combo === 1
        ? `<span class="absolute top-3 right-3 bg-[#FF8A15] text-[#0F1638] text-xs font-extrabold uppercase px-2.5 py-1 rounded-full z-10 shadow-xs">Combo Tiết Kiệm</span>`
        : ''
    }
    <a href="${href}" data-live-link="${esc(p.sku)}" class="block relative w-full aspect-square overflow-hidden bg-slate-50">
      <img data-live-img="${esc(p.sku)}" alt="${esc(p.name)}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" loading="lazy" width="400" height="400" src="${esc(p.image_url)}" />
    </a>
  </div>
  <div class="p-4 flex-grow flex flex-col justify-between space-y-3">
    <div class="space-y-1.5">
      <span data-live-meta="${esc(p.sku)}" class="text-xs font-bold text-[#A84B00] uppercase tracking-wide block">${meta}</span>
      <h3 class="text-slate-900 font-display font-bold text-sm line-clamp-2 leading-snug">
        <a href="${href}" data-live-link="${esc(p.sku)}" data-live-name="${esc(p.sku)}" class="hover:text-[#1E2B6B] transition-colors">${esc(p.name)}</a>
      </h3>
      ${
        ratingStat && ratingStat.total > 0
          ? `<div class="flex items-center gap-1 text-xs font-bold text-[#475569] tabular-nums" data-card-rating="${esc(p.sku)}">
              ${svg('star-filled', 'text-xs text-[#F59E0B]')}
              <span class="text-[#0F172A]">${ratingStat.average.toFixed(1)}</span>
              <span class="text-[#64748B]">(${ratingStat.total})</span>
            </div>`
          : ''
      }
    </div>
    <div class="pt-1 space-y-2.5">
      <div class="flex items-baseline gap-2 flex-wrap">
        <span class="text-[#C81E1E] font-display font-extrabold text-base sm:text-lg tabular-nums" data-live-price="${esc(p.sku)}">${esc(vnd(p.price_vnd))}</span>
        ${
          p.listed_price_vnd > p.price_vnd
            ? `<span class="text-slate-500 line-through text-xs font-medium tabular-nums" data-live-listed="${esc(p.sku)}">${esc(vnd(p.listed_price_vnd))}</span>`
            : ''
        }
      </div>
      ${(() => {
        const cardInactive = p.is_active === 0;
        const cardUnavailable = cardInactive || p.available_stock <= 0;
        const label = cardInactive ? 'Ngừng bán' : cardUnavailable ? 'Tạm hết hàng' : 'Thêm vào giỏ';
        return `<button type="button" data-add-cart-btn data-sku="${esc(p.sku)}" data-name="${esc(p.name)}" data-price="${p.price_vnd}" data-image="${esc(p.image_url)}" data-slug="${esc(p.slug)}" data-default-label="Thêm vào giỏ" ${cardUnavailable ? 'disabled' : ''} class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[#F3F6FC] hover:bg-[#FF8A15] text-[#1E2B6B] hover:text-[#0F1638] font-display font-bold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer border border-slate-200 hover:border-[#FF8A15] disabled:opacity-50 disabled:pointer-events-none">
        ${svg('shopping-cart-plus', 'text-sm [stroke-width:2.25]')}
        <span>${label}</span>
      </button>`;
      })()}
    </div>
  </div>
</article>`;
}

export function renderCatalogBody(
  activeProducts: ResolvedCatalogProduct[],
  freeshipThreshold: number,
  reviewStatsMap: Map<string, { average: number; total: number }> = new Map(),
): string {
  const catMap = new Map<string, { id: number; name: string; count: number }>();
  const volMap = new Map<VolumeBucket, number>();
  for (const p of activeProducts) {
    const name = p.category_name;
    const prev = catMap.get(name);
    if (prev) prev.count += 1;
    else catMap.set(name, { id: categoryIdFromName(name, catMap.size + 1), name, count: 1 });
    const bucket = getVolumeBucket(p);
    volMap.set(bucket, (volMap.get(bucket) ?? 0) + 1);
  }
  const categories = [{ id: 0, name: 'Tất cả sản phẩm', count: activeProducts.length }, ...catMap.values()];
  const volumeOptions = [
    { key: '', label: 'Tất cả', count: activeProducts.length },
    ...VOLUME_BUCKET_ORDER.filter((b) => (volMap.get(b) ?? 0) > 0).map((b) => ({
      key: b,
      label: VOLUME_BUCKET_LABELS[b],
      count: volMap.get(b) ?? 0,
    })),
  ];
  const brands = [...new Set(activeProducts.map((p) => p.brand).filter(Boolean))];

  const catListDesktop = categories
    .map(
      (c) => `<li>
      <button type="button" class="w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer cat-filter-btn ${
        c.id === 0
          ? 'bg-[#FFF7ED] text-[#A84B00] border-l-3 border-[#FF8A15] font-extrabold'
          : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
      }" data-cat-id="${c.id}" data-cat-name="${esc(c.id === 0 ? '' : c.name)}">
        <span>${esc(c.name)}</span>
        <span class="text-xs tabular-nums bg-[#F1F5F9] text-[#475569] px-2 py-0.5 rounded-full">${c.count}</span>
      </button>
    </li>`,
    )
    .join('');

  const catListMobile = categories
    .map(
      (c) => `<li>
      <button type="button" class="w-full flex items-center justify-between min-h-11 hover:text-[#A84B00] transition-colors mobile-cat-btn text-left cursor-pointer" data-cat-id="${c.id}" data-cat-name="${esc(c.id === 0 ? '' : c.name)}">
        <span>${esc(c.name)}</span>
        <span class="text-xs tabular-nums text-[#64748B]">${c.count}</span>
      </button>
    </li>`,
    )
    .join('');

  const brandOptions = [`<option value="">Tất cả nhãn hiệu</option>`, ...brands.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`)].join('');

  const volListDesktop = volumeOptions
    .map(
      (v) => `<button type="button" class="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl border text-xs transition-colors cursor-pointer vol-filter-btn ${
        v.key === ''
          ? 'bg-[#FFF7ED] text-[#9A3412] border-[#FF8A15] font-extrabold'
          : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] font-bold hover:border-[#CBD5E1] hover:text-[#0F172A]'
      }" data-volume-bucket="${esc(v.key)}">
        <span>${esc(v.label)}</span>
        <span class="text-[11px] opacity-75 tabular-nums">(${v.count})</span>
      </button>`,
    )
    .join('');

  const volListMobile = volumeOptions
    .map(
      (v) => `<button type="button" class="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs transition-colors cursor-pointer mobile-vol-btn ${
        v.key === ''
          ? 'bg-[#FFF7ED] text-[#9A3412] border-[#FF8A15] font-extrabold'
          : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] font-bold'
      }" data-volume-bucket="${esc(v.key)}">
        <span>${esc(v.label)}</span>
        <span class="text-[11px] opacity-75 tabular-nums">(${v.count})</span>
      </button>`,
    )
    .join('');

  const gridItems = activeProducts
    .map(
      (p) => `<div class="store-product-item" data-category="${p.category_id}" data-category-name="${esc(p.category_name.toLowerCase())}" data-volume-bucket="${esc(getVolumeBucket(p))}" data-brand="${esc(p.brand)}" data-price="${p.price_vnd}" data-name="${esc(p.name.toLowerCase())}" data-sku="${esc(p.sku.toLowerCase())}">
        ${renderProductCard(p, reviewStatsMap.get(p.sku))}
      </div>`,
    )
    .join('');

  return `<div class="max-w-7xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
  ${renderBreadcrumb([{ label: 'Trang chủ', href: '/' }, { label: 'Cửa hàng chính hãng' }])}
  <div class="bg-white p-5 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
    <div class="space-y-1">
      <h1 class="text-xl sm:text-2xl font-extrabold text-[#0F172A] font-montserrat">Bảng Giá Cửa Hàng Chính Hãng VKINNO</h1>
      <p class="text-sm text-[#475569]">Toàn bộ giá niêm yết đã bao gồm thuế VAT 8% · Giao trực tiếp từ kho Vĩnh Khang (Di Trạch, Hoài Đức, Hà Nội).</p>
    </div>
    <div class="bg-[#FFF7ED] border border-[#FED7AA] px-4 py-2.5 rounded-xl text-xs font-bold text-[#9A3412] flex items-center gap-2 shrink-0">
      ${svg('truck', 'text-sm text-[#A84B00]')}
      <span data-site-freeship-note>Đơn từ <strong class="tabular-nums">${esc(vnd(freeshipThreshold))}</strong> miễn phí vận chuyển toàn quốc!</span>
    </div>
  </div>

  <div class="grid grid-cols-1 lg:grid-cols-4 gap-8">
    <aside class="hidden lg:block lg:sticky lg:top-24 h-fit space-y-6">
      <div class="bg-white p-5 rounded-2xl border border-[#E2E8F0] shadow-xs space-y-3">
        <label for="sidebar-search-input" class="block text-xs font-extrabold uppercase tracking-wider text-[#0F172A] font-montserrat">TÌM KIẾM SẢN PHẨM</label>
        <div class="relative">
          <input type="text" id="sidebar-search-input" placeholder="Tên chai, SKU, công dụng…" class="w-full pl-3.5 pr-10 py-2.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-xl text-base lg:text-sm focus:outline-none focus:border-[#1E2B6B] transition-all text-[#0F172A] font-medium" />
          <button type="button" aria-label="Tìm kiếm sản phẩm" class="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[#475569] hover:text-[#1E2B6B] cursor-pointer" id="sidebar-search-btn">${svg('search', 'text-sm')}</button>
        </div>
      </div>

      <div class="bg-white p-5 rounded-2xl border border-[#E2E8F0] shadow-xs space-y-3">
        <h2 class="text-xs font-extrabold uppercase tracking-wider text-[#0F172A] font-montserrat">DANH MỤC</h2>
        <ul class="space-y-1.5 text-xs font-bold" id="category-filter-list">${catListDesktop}</ul>
      </div>

      <div class="bg-white p-5 rounded-2xl border border-[#E2E8F0] shadow-xs space-y-3">
        <h2 class="text-xs font-extrabold uppercase tracking-wider text-[#0F172A] font-montserrat">QUY CÁCH / DUNG TÍCH</h2>
        <div class="flex flex-wrap gap-2" id="volume-filter-list">${volListDesktop}</div>
      </div>

      <div class="bg-white p-5 rounded-2xl border border-[#E2E8F0] shadow-xs space-y-3">
        <label for="brand-select" class="block text-xs font-extrabold uppercase tracking-wider text-[#0F172A] font-montserrat">NHÃN HIỆU</label>
        <select id="brand-select" class="w-full px-3 py-2.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-xl text-base lg:text-sm font-semibold text-[#0F172A] focus:outline-none focus:border-[#1E2B6B]">${brandOptions}</select>
      </div>

      <div class="bg-white p-5 rounded-2xl border border-[#E2E8F0] shadow-xs space-y-3">
        <h2 class="text-xs font-extrabold uppercase tracking-wider text-[#0F172A] font-montserrat">KHOẢNG GIÁ (VND)</h2>
        <div class="grid grid-cols-2 gap-2">
          <input type="number" id="price-min" aria-label="Giá tối thiểu" placeholder="Từ (đ)" class="w-full px-3 py-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-base lg:text-sm tabular-nums" />
          <input type="number" id="price-max" aria-label="Giá tối đa" placeholder="Đến (đ)" class="w-full px-3 py-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-base lg:text-sm tabular-nums" />
        </div>
        <button type="button" id="btn-apply-price" class="w-full min-h-[44px] bg-[#1E2B6B] text-white hover:bg-[#FF8A15] hover:text-[#0F1638] font-extrabold text-xs uppercase tracking-wide py-2.5 rounded-xl transition-colors shadow-xs cursor-pointer">Lọc theo giá</button>
      </div>
    </aside>

    <section class="lg:col-span-3 space-y-6">
      <div class="bg-white p-4 rounded-2xl border border-[#E2E8F0] shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs font-bold text-[#475569]">
        <div>Hiển thị <span id="product-count-display" class="text-[#0F172A] font-extrabold tabular-nums">${activeProducts.length}</span> / <span class="tabular-nums">${activeProducts.length}</span> sản phẩm</div>
        <div class="flex items-center gap-3 w-full sm:w-auto">
          <button type="button" id="btn-mobile-filter-trigger" class="flex lg:hidden flex-1 items-center justify-center gap-2 bg-[#1E2B6B] hover:bg-[#151E4B] text-white px-4 py-2.5 rounded-xl font-bold text-xs transition-colors shadow-xs min-h-[44px] cursor-pointer">
            ${svg('funnel', 'text-sm text-[#FF8A15]')}
            <span>Bộ lọc</span>
            <span id="active-cat-badge" class="hidden px-1.5 py-0.5 rounded-full bg-[#FF8A15] text-[#0F1638] text-xs font-extrabold">1</span>
          </button>
          <div class="flex items-center gap-2 flex-1 sm:flex-none">
            <label for="sort-select" class="text-[#475569] hidden sm:inline">Sắp xếp:</label>
            <select id="sort-select" aria-label="Sắp xếp sản phẩm" class="w-full sm:w-auto min-h-[44px] px-3 py-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded-xl text-base sm:text-xs font-bold text-[#0F172A] focus:outline-none focus:border-[#1E2B6B]">
              <option value="default">Bán chạy &amp; Đề xuất</option>
              <option value="price-asc">Giá: Thấp đến Cao</option>
              <option value="price-desc">Giá: Cao đến Thấp</option>
              <option value="name-asc">Tên: A - Z</option>
            </select>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-3 gap-4 sm:gap-6" id="products-catalog-grid">${gridItems}</div>

      <div class="hidden text-center py-16 bg-white rounded-2xl border border-[#E2E8F0] p-8 space-y-4" id="no-products-msg">
        ${svg('search', 'text-3xl text-[#94A3B8]')}
        <p class="text-sm font-bold text-[#0F172A]">Không tìm thấy sản phẩm phù hợp với điều kiện lọc</p>
        <button type="button" id="reset-filters-btn" class="min-h-[44px] px-5 py-2.5 bg-[#FF8A15] text-[#0F1638] text-xs font-extrabold uppercase rounded-xl hover:bg-[#E57600] cursor-pointer">Xem lại toàn bộ sản phẩm</button>
      </div>
    </section>
  </div>
</div>

<div id="mobile-filter-drawer" class="fixed inset-0 bg-black/50 backdrop-blur-xs z-[250] hidden opacity-0 transition-opacity duration-300">
  <div id="mobile-filter-content" class="fixed right-0 top-0 bottom-0 w-80 max-w-[85vw] bg-white p-6 shadow-2xl flex flex-col justify-between transform translate-x-full transition-transform duration-300">
    <div class="flex flex-col h-full">
      <div class="flex items-center justify-between pb-4 border-b border-[#E2E8F0] mb-4 shrink-0">
        <h3 class="font-extrabold text-[#0F172A] uppercase tracking-wider text-xs flex items-center gap-2">${svg('funnel', 'text-[#A84B00]')} Bộ lọc sản phẩm</h3>
        <button type="button" id="mobile-filter-close" aria-label="Đóng bộ lọc" class="w-11 h-11 flex items-center justify-center text-[#475569] hover:text-[#0F172A] transition-colors focus:outline-none cursor-pointer">${svg('x', 'text-lg')}</button>
      </div>
      <div class="flex-grow overflow-y-auto pr-1 space-y-6">
        <div class="space-y-2">
          <label for="mobile-filter-search" class="block text-xs font-extrabold text-[#0F172A] uppercase tracking-wider pb-1 border-b border-[#E2E8F0]">Tìm kiếm</label>
          <input type="text" id="mobile-filter-search" placeholder="Nhập tên sản phẩm…" class="w-full px-3 py-2.5 text-base border border-[#CBD5E1] rounded-xl bg-[#F8FAFC] focus:outline-none focus:border-[#1E2B6B]" />
        </div>
        <div class="space-y-2">
          <h4 class="text-xs font-extrabold text-[#0F172A] uppercase tracking-wider pb-1 border-b border-[#E2E8F0]">Danh mục</h4>
          <ul class="space-y-0.5 text-sm font-semibold text-[#475569]">${catListMobile}</ul>
        </div>
        <div class="space-y-2">
          <h4 class="text-xs font-extrabold text-[#0F172A] uppercase tracking-wider pb-1 border-b border-[#E2E8F0]">Quy cách / Dung tích</h4>
          <div class="flex flex-wrap gap-2" id="mobile-volume-filter-list">${volListMobile}</div>
        </div>
        <div class="space-y-2">
          <label for="mobile-filter-brand" class="block text-xs font-extrabold text-[#0F172A] uppercase tracking-wider pb-1 border-b border-[#E2E8F0]">Nhãn hiệu</label>
          <select id="mobile-filter-brand" class="w-full text-base font-semibold p-2.5 border border-[#CBD5E1] rounded-xl bg-[#F8FAFC] focus:outline-none focus:border-[#1E2B6B]">${brandOptions}</select>
        </div>
        <div class="space-y-2">
          <h4 class="text-xs font-extrabold text-[#0F172A] uppercase tracking-wider pb-1 border-b border-[#E2E8F0]">Khoảng giá</h4>
          <div class="grid grid-cols-2 gap-2">
            <input type="number" id="mobile-price-min" aria-label="Giá từ" placeholder="Từ (đ)" class="w-full p-2.5 text-base border border-[#CBD5E1] rounded-xl bg-[#F8FAFC]" />
            <input type="number" id="mobile-price-max" aria-label="Giá đến" placeholder="Đến (đ)" class="w-full p-2.5 text-base border border-[#CBD5E1] rounded-xl bg-[#F8FAFC]" />
          </div>
        </div>
      </div>
      <div class="pt-4 border-t border-[#E2E8F0] mt-4 flex items-center gap-3 shrink-0">
        <button type="button" id="btn-mobile-reset-filters" class="flex-1 min-h-[44px] bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#0F172A] font-bold text-xs py-2.5 rounded-xl transition-colors cursor-pointer">Đặt lại</button>
        <button type="button" id="btn-mobile-apply-filters-close" class="flex-1 min-h-[44px] bg-[#FF8A15] text-[#0F1638] hover:bg-[#E57600] font-extrabold text-xs py-2.5 rounded-xl transition-colors cursor-pointer">Xem kết quả</button>
      </div>
    </div>
  </div>
</div>`;
}

function renderDemoVideoSection(v: NonNullable<ResolvedCatalogProduct['demo_video']>): string {
  return `<section class="rounded-3xl border border-[#E2E8F0] bg-white p-5 sm:p-8" aria-label="${esc(v.title)}" data-demo-video>
  <div class="grid items-center gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,300px)] md:gap-10">
    <div class="order-2 md:order-1">
      <p class="inline-flex items-center gap-2 rounded-full bg-[#FFF4E8] px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-[#A84B00]">${svg('circle-check')} Video quay thực tế</p>
      <h2 class="mt-3 font-montserrat text-xl sm:text-2xl font-extrabold text-[#0F172A]">${esc(v.title)}</h2>
      <p class="mt-2 text-base leading-relaxed text-[#475569]">${esc(v.caption)}</p>
      <div class="mt-5 grid max-w-md grid-cols-2 gap-3">
        <figure class="overflow-hidden rounded-2xl border border-[#E2E8F0]">
          <img src="${esc(v.beforeImg)}" alt="${esc(v.title)}: trước khi tẩy" width="480" height="854" loading="lazy" decoding="async" class="aspect-square w-full object-cover" />
          <figcaption class="bg-[#F8FAFC] px-3 py-2 text-sm font-bold text-[#64748B]">Trước khi tẩy</figcaption>
        </figure>
        <figure class="overflow-hidden rounded-2xl border border-[#BBF7D0]">
          <img src="${esc(v.afterImg)}" alt="${esc(v.title)}: sau khi tẩy" width="480" height="854" loading="lazy" decoding="async" class="aspect-square w-full object-cover" />
          <figcaption class="bg-[#F0FDF4] px-3 py-2 text-sm font-bold text-[#047857]">Sau khi tẩy</figcaption>
        </figure>
      </div>
      <button type="button" data-demo-full class="mt-5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#1E2B6B] px-5 py-3 text-sm font-extrabold text-white hover:bg-[#151E4B] cursor-pointer transition-colors sm:w-auto">
        ${svg('circle-play')} ${esc(v.fullLabel)}
      </button>
    </div>
    <div class="order-1 md:order-2">
      <div class="relative mx-auto w-full max-w-[260px] md:max-w-none overflow-hidden rounded-[2rem] border-[6px] border-[#0F172A] bg-[#0F172A] shadow-[0_25px_50px_-20px_rgba(15,23,42,0.6)]">
        <video class="block aspect-[9/16] w-full object-cover" data-short="${esc(v.shortSrc)}" data-full="${esc(v.fullSrc)}" poster="${esc(v.afterImg)}" muted loop playsinline preload="none" aria-label="${esc(v.title)}: video minh hoạ"></video>
        <button type="button" data-demo-play class="absolute inset-0 flex items-center justify-center bg-black/25 text-white cursor-pointer" aria-label="Phát video ngắn">
          <span class="flex h-16 w-16 items-center justify-center rounded-full bg-white/90 text-[#0F172A] shadow-lg">${svg('play', 'text-2xl')}</span>
        </button>
      </div>
    </div>
  </div>
</section>`;
}

function renderVariantSelector(
  product: ResolvedCatalogProduct,
  catalogProducts: ResolvedCatalogProduct[],
): string {
  const group = (product.variant_group || '').trim();
  if (!group) return '';
  const map = new Map<string, ResolvedCatalogProduct>();
  map.set(product.sku, product);
  for (const candidate of catalogProducts) {
    if ((candidate.variant_group || '').trim() === group) {
      map.set(candidate.sku, candidate);
    }
  }
  const siblings = sortVariants([...map.values()]);
  if (siblings.length <= 1) return '';

  const pills = siblings
    .map((v) => {
      const isCurrent = v.sku === product.sku;
      const label = formatVariantLabel(v);
      const outOfStock = v.is_active === 0 || v.available_stock <= 0;
      return `<a href="/san-pham/${esc(v.slug)}" data-variant-sku="${esc(v.sku)}" ${
        isCurrent ? 'aria-current="page"' : ''
      } class="min-h-[44px] px-3.5 py-2 rounded-xl border-2 transition-all flex flex-col justify-center ${
        isCurrent
          ? 'border-[#FF8A15] bg-[#FFF7ED] text-[#9A3412] shadow-xs'
          : 'border-[#E2E8F0] bg-white hover:border-[#1E2B6B] text-[#0F172A]'
      } ${outOfStock && !isCurrent ? 'opacity-75' : ''}">
        <span class="text-xs font-extrabold leading-tight flex items-center gap-1.5">
          <span>${esc(label)}</span>
          ${outOfStock ? '<span class="text-[10px] font-bold text-[#64748B]">(Hết hàng)</span>' : ''}
        </span>
        <span class="text-xs font-bold tabular-nums ${isCurrent ? 'text-[#C81E1E]' : 'text-[#475569]'}">${esc(vnd(v.price_vnd))}</span>
      </a>`;
    })
    .join('');

  return `<div class="space-y-2.5" data-variant-selector data-variant-group="${esc(group)}">
    <div class="flex items-center justify-between gap-2 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
      <span>Phân loại quy cách:</span>
      <span class="text-[#1E2B6B] normal-case font-bold">${esc(formatVariantLabel(product))}</span>
    </div>
    <div class="flex flex-wrap gap-2.5">${pills}</div>
  </div>`;
}

const EMPTY_REVIEW_SUMMARY: ReviewSummary = {
  average: 0,
  total: 0,
  breakdown: { '5': 0, '4': 0, '3': 0, '2': 0, '1': 0 },
};

function renderTutorialVideosSection(videos: PublicTutorialVideo[]): string {
  if (!videos || videos.length === 0) return '';
  const cards = videos
    .map((v) => {
      const meta = VIDEO_PLATFORM_META[v.platform] ?? VIDEO_PLATFORM_META.OTHER;
      const thumb = v.thumbnail_url || '';
      const mediaHtml = thumb
        ? `<img src="${esc(thumb)}" alt="${esc(v.title)}" loading="lazy" decoding="async" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" onerror="this.style.display='none'; this.nextElementSibling?.classList.remove('hidden');" />
           <div class="hidden w-full h-full bg-gradient-to-br ${meta.surfaceClass} flex items-center justify-center p-4 text-center text-white font-display font-bold text-xs">${esc(meta.label)}</div>`
        : `<div class="w-full h-full bg-gradient-to-br ${meta.surfaceClass} flex items-center justify-center p-4 text-center text-white font-display font-bold text-xs">${esc(meta.label)}</div>`;
      return `<a href="${esc(v.video_url)}" target="_blank" rel="noopener noreferrer" data-tutorial-video-card class="group flex flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#FF8A15] hover:shadow-md transition-all">
        <div class="relative aspect-video w-full overflow-hidden bg-[#0F172A]">
          ${mediaHtml}
          <span class="absolute top-2.5 left-2.5 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${meta.badgeClass} shadow-xs">${esc(meta.label)}</span>
          <span class="absolute inset-0 flex items-center justify-center bg-black/20 group-hover:bg-black/30 transition-colors">
            <span class="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 text-[#0F172A] shadow-md group-hover:scale-110 transition-transform">${svg('play', 'text-lg')}</span>
          </span>
        </div>
        <div class="p-4 flex flex-col flex-1 gap-2">
          <h3 class="text-sm font-extrabold text-[#0F172A] line-clamp-2 group-hover:text-[#1E2B6B]">${esc(v.title)}</h3>
          ${v.description ? `<p class="text-xs text-[#475569] line-clamp-2 leading-relaxed">${esc(v.description)}</p>` : ''}
          <span class="mt-auto pt-1 inline-flex items-center gap-1.5 text-xs font-extrabold text-[#1E2B6B] group-hover:text-[#A84B00]">${esc(meta.ctaLabel)} ${svg('arrow-right', 'text-xs')}</span>
        </div>
      </a>`;
    })
    .join('');

  return `<section id="video-huong-dan-san-pham" data-product-tutorial-videos class="bg-white p-6 sm:p-8 rounded-2xl border border-[#E2E8F0] shadow-xs space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
      <div>
        <h2 class="text-base sm:text-lg font-extrabold text-[#0F172A] uppercase tracking-wider font-montserrat">Video hướng dẫn sử dụng</h2>
        <p class="text-xs sm:text-sm text-[#475569] mt-0.5">Bấm vào từng video để xem hướng dẫn thực tế trên YouTube, TikTok hoặc Shopee.</p>
      </div>
      <a href="/video-huong-dan" class="inline-flex items-center gap-1.5 min-h-[40px] text-xs font-extrabold text-[#1E2B6B] hover:text-[#A84B00] uppercase tracking-wide">
        <span>Xem tất cả video</span> ${svg('move-right')}
      </a>
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">${cards}</div>
  </section>`;
}

export function renderDetailBody(
  product: ResolvedCatalogProduct,
  related: ResolvedCatalogProduct[],
  freeshipThreshold: number,
  flatShipping: number,
  catalogProducts: ResolvedCatalogProduct[] = [],
  reviewData: { summary: ReviewSummary; reviews: PublicReview[] } = { summary: EMPTY_REVIEW_SUMMARY, reviews: [] },
  tutorialVideos: PublicTutorialVideo[] = [],
): string {
  const specBadgeText =
    product.volume_ml > 0 || product.is_combo === 1 || product.variant_label
      ? formatVariantLabel(product)
      : '';
  const variantSelectorHtml = renderVariantSelector(product, catalogProducts);
  const disc = discountPct(product);
  const isBulk5L = product.volume_ml >= 5000;
  const inactive = product.is_active === 0;
  const unavailable = inactive || product.available_stock <= 0;
  const buyLabel = inactive ? 'Ngừng bán' : unavailable ? 'Tạm hết hàng' : 'Mua ngay';
  const stockLabel = inactive ? 'Ngừng kinh doanh' : unavailable ? 'Tạm hết hàng' : '';

  const pdpData = {
    sku: product.sku,
    name: product.name,
    slug: product.slug,
    price_vnd: product.price_vnd,
    image_url: product.image_url,
    is_active: product.is_active,
    available_stock: product.available_stock,
  };

  return `<script type="application/json" id="vk-pdp-data">${jsonForScript(pdpData)}</script>
<div class="max-w-7xl mx-auto px-4 sm:px-8 py-6 sm:py-8 pb-28 lg:pb-12 space-y-8 font-inter">
  ${renderBreadcrumb([{ label: 'Trang chủ', href: '/' }, { label: 'Cửa hàng', href: '/san-pham' }, { label: product.name }])}
  ${
    inactive
      ? `<div role="status" class="rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-bold text-[#991B1B]">Sản phẩm này hiện tạm ngừng kinh doanh trên cửa hàng trực tuyến.</div>`
      : ''
  }

  <div class="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 bg-white p-5 sm:p-8 rounded-2xl border border-[#E2E8F0] shadow-xs">
    <div class="space-y-4">
      <div class="w-full aspect-square bg-[#F8FAFC] rounded-2xl overflow-hidden border border-[#E2E8F0] relative">
        ${
          disc > 0
            ? `<span data-live-discount="${esc(product.sku)}" class="absolute top-3 left-3 z-10 bg-[#C81E1E] text-white text-xs font-extrabold px-2.5 py-1 rounded-lg tabular-nums">Tiết kiệm -${disc}%</span>`
            : ''
        }
        <img id="main-gallery-img" src="${esc(product.image_url)}" alt="${esc(product.name)}" width="640" height="640" fetchpriority="high" onerror="this.onerror=null; this.src='/logo.png';" class="w-full h-full object-contain p-4 transition-all duration-300" />
      </div>
      ${
        product.gallery.length > 1
          ? `<div class="flex items-center space-x-3 overflow-x-auto pb-2">${product.gallery
              .map(
                (imgUrl, idx) =>
                  `<button type="button" aria-label="Xem ảnh sản phẩm số ${idx + 1}" class="thumb-btn w-16 h-16 rounded-xl border-2 overflow-hidden bg-[#F8FAFC] shrink-0 cursor-pointer transition-all ${
                    idx === 0 ? 'border-[#FF8A15]' : 'border-[#E2E8F0] hover:border-[#64748B]'
                  }" data-img-url="${esc(imgUrl)}"><img src="${esc(imgUrl)}" alt="${esc(product.name)} - ảnh ${idx + 1}" width="64" height="64" class="w-full h-full object-contain p-1" /></button>`,
              )
              .join('')}</div>`
          : ''
      }
    </div>

    <div class="space-y-5 flex flex-col justify-between">
      <div class="space-y-4">
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-xs font-extrabold text-[#A84B00] bg-[#FFF7ED] border border-[#FED7AA] px-2.5 py-1 rounded-full uppercase tracking-wider">${esc(product.brand)}</span>
          <span class="text-xs font-bold text-[#475569] bg-[#F1F5F9] px-2.5 py-1 rounded-full tabular-nums">Mã: ${esc(product.sku)}</span>
          <span class="text-xs font-bold text-[#1E2B6B] bg-[#EEF2FF] px-2.5 py-1 rounded-full">${esc(product.category_name)}</span>
          ${specBadgeText ? `<span class="text-xs font-bold text-[#047857] bg-[#ECFDF5] border border-[#A7F3D0] px-2.5 py-1 rounded-full" data-spec-badge>${esc(specBadgeText)}</span>` : ''}
        </div>

        <h1 class="text-xl sm:text-2xl font-extrabold text-[#0F172A] leading-snug font-montserrat">${esc(product.name)}</h1>

        <div class="flex flex-wrap items-center gap-2 text-xs font-bold" data-pdp-rating-summary>
          ${
            reviewData.summary.total > 0
              ? `<div class="flex items-center gap-1">${renderStars(reviewData.summary.average, 'text-sm')}</div>
                 <span class="text-sm font-black text-[#0F172A] tabular-nums">${reviewData.summary.average.toFixed(1)}</span>
                 <a href="#danh-gia-san-pham" class="text-[#1E2B6B] hover:underline tabular-nums">(${reviewData.summary.total} đánh giá đã xác thực)</a>`
              : `<div class="flex items-center gap-1">${renderStars(0, 'text-sm')}</div>
                 <a href="#danh-gia-san-pham" class="text-[#64748B] hover:text-[#1E2B6B] hover:underline">Chưa có đánh giá · Xem mục đánh giá</a>`
          }
        </div>

        ${product.short_description ? `<p class="text-sm text-[#475569] leading-relaxed">${esc(product.short_description)}</p>` : ''}

        ${variantSelectorHtml}

        <div class="p-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl flex flex-wrap items-baseline gap-3">
          <span class="text-2xl sm:text-3xl font-black text-[#C81E1E] font-montserrat tabular-nums" data-live-price="${esc(product.sku)}">${esc(vnd(product.price_vnd))}</span>
          ${
            product.listed_price_vnd > product.price_vnd
              ? `<span class="text-sm text-[#64748B] line-through font-semibold tabular-nums" data-live-listed="${esc(product.sku)}">${esc(vnd(product.listed_price_vnd))}</span>`
              : ''
          }
          <span class="text-xs font-bold text-[#047857] bg-[#ECFDF5] px-2.5 py-1 rounded-md ml-auto">Đã gồm VAT 8%</span>
        </div>

        ${
          product.wholesale_price_vnd !== null && product.wholesale_price_vnd > 0
            ? `<div class="p-3 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-xs font-bold text-[#047857] flex items-center justify-between gap-2">
                <span>Giá sỉ tham khảo cho Gara / Đại lý:</span>
                <span class="text-sm font-black tabular-nums">${esc(vnd(product.wholesale_price_vnd))} / ${esc(product.unit)}</span>
              </div>`
            : ''
        }

        ${
          product.is_combo === 1 && product.bom_components.length > 0
            ? `<div class="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-1.5">
                <p class="text-xs font-extrabold uppercase tracking-wide text-[#1E2B6B]">Thành phần trong Combo:</p>
                <ul class="space-y-1 text-sm text-[#334155]">${product.bom_components
                  .map((c) => `<li>• <strong>${c.qty_per_combo}×</strong> ${esc(c.name)} <span class="text-xs text-[#64748B]">(${esc(c.component_sku)})</span></li>`)
                  .join('')}</ul>
              </div>`
            : ''
        }

        ${
          isBulk5L
            ? `<div class="p-3.5 rounded-xl bg-[#EEF2FF] border border-[#C7D2FE] text-sm text-[#1E2B6B] space-y-1">
                <div class="font-extrabold flex items-center gap-1.5">${svg('building-2')} <span>Ưu đãi Gara Ô tô &amp; Nhà thầu Điện mặt trời (Can 5L)</span></div>
                <p class="text-[#334155] leading-relaxed">Xuất hóa đơn VAT 8% trong ngày · Cung cấp bảng dữ liệu an toàn hóa chất SDS/MSDS · Chiết khấu sỉ 20%–40% cho đơn từ 5.000.000 ₫. <a href="/giai-phap-gara" class="font-extrabold underline text-[#1E2B6B]">Xem bảng giá sỉ →</a></p>
              </div>`
            : ''
        }

        ${
          !inactive && product.price_vnd < freeshipThreshold
            ? (() => {
                const bo3Total = 199000;
                const bo3Freeship = bo3Total >= freeshipThreshold;
                return `<div class="p-4 rounded-xl bg-[#FFF7ED] border border-[#FED7AA] space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-extrabold text-[#9A3412] uppercase tracking-wide">${
                    bo3Freeship
                      ? `🎁 Mẹo mua tiết kiệm phí vận chuyển ${esc(vnd(flatShipping))}`
                      : `🚚 Miễn phí vận chuyển từ ${esc(vnd(freeshipThreshold))}`
                  }</span>
                  <span class="text-xs font-extrabold bg-[#047857] text-white px-2 py-0.5 rounded-full shrink-0">FREESHIP ${Math.round(freeshipThreshold / 1000)}K</span>
                </div>
                <p class="text-sm text-[#7C2D12] leading-relaxed">${
                  bo3Freeship
                    ? `Chọn <strong>Bộ 3 Toàn Gia</strong> (01 Tẩy cặn canxi Bossman + 01 Tẩy dầu mỡ bếp + 01 Lau kính ClearWay 500ml) để được <strong>Miễn phí vận chuyển toàn quốc</strong>!`
                    : `Đơn dưới <strong class="tabular-nums">${esc(vnd(freeshipThreshold))}</strong> phí vận chuyển đồng giá <strong class="tabular-nums">${esc(vnd(flatShipping))}</strong>. Gợi ý <strong>Bộ 3 Toàn Gia</strong> (01 Tẩy cặn canxi Bossman + 01 Tẩy dầu mỡ bếp + 01 Lau kính ClearWay 500ml) dùng trọn bộ nhà tắm – bếp – kính.`
                }</p>
                <button type="button" id="btn-upsell-bundle-199k" class="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-white hover:bg-[#FFEDD5] border border-[#FB923C] text-[#9A3412] font-extrabold text-xs uppercase tracking-wide cursor-pointer transition-colors">${
                  bo3Freeship
                    ? '+ Chọn ngay Bộ 3 Toàn Gia (Freeship)'
                    : '+ Chọn ngay Bộ 3 Toàn Gia'
                }</button>
              </div>`;
              })()
            : ''
        }

        <div class="flex flex-wrap items-center gap-4 pt-1">
          <label for="qty-input" class="text-xs font-extrabold text-[#0F172A] uppercase">Số lượng:</label>
          <div class="flex items-center border border-[#CBD5E1] rounded-xl overflow-hidden bg-white">
            <button type="button" id="qty-minus" aria-label="Giảm số lượng" class="w-11 h-11 flex items-center justify-center text-[#0F172A] hover:bg-[#F1F5F9] font-extrabold text-base cursor-pointer transition-colors">-</button>
            <input type="text" id="qty-input" value="1" readonly aria-label="Số lượng đặt mua" class="h-11 w-12 text-center text-base font-extrabold text-[#0F172A] focus:outline-none tabular-nums" />
            <button type="button" id="qty-plus" aria-label="Tăng số lượng" class="w-11 h-11 flex items-center justify-center text-[#0F172A] hover:bg-[#F1F5F9] font-extrabold text-base cursor-pointer transition-colors">+</button>
          </div>
          <span class="${unavailable ? 'flex' : 'hidden'} text-xs font-bold text-[#C81E1E] items-center gap-1.5" data-live-stock="${esc(product.sku)}">${
            unavailable ? esc(stockLabel) : ''
          }</span>
        </div>
      </div>

      <div class="space-y-4 pt-2">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <button type="button" id="btn-add-to-cart" data-add-cart-manual data-sku="${esc(product.sku)}" ${unavailable ? 'disabled' : ''} data-cta="pdp-add-cart" class="w-full py-3.5 px-4 min-h-[48px] border-2 border-[#1E2B6B] hover:bg-[#EEF2FF] text-[#1E2B6B] text-xs sm:text-sm font-extrabold uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:pointer-events-none">
            ${svg('shopping-basket')} <span>Thêm vào giỏ</span>
          </button>
          <button type="button" id="btn-buy-now" data-buy-now-btn data-sku="${esc(product.sku)}" data-default-label="Mua ngay" ${unavailable ? 'disabled' : ''} data-cta="pdp-buy-now" class="w-full py-3.5 px-4 min-h-[48px] bg-[#FF8A15] hover:bg-[#E57600] text-[#0F1638] text-xs sm:text-sm font-extrabold uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm disabled:opacity-50 disabled:pointer-events-none">
            ${svg('zap')} <span>${esc(buyLabel)}</span>
          </button>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-3 border-t border-[#E2E8F0] text-xs text-[#475569] font-semibold">
          <div class="flex items-center gap-2">${svg('truck', 'text-[#A84B00]')} <span data-site-freeship-note>Freeship từ ${esc(vnd(freeshipThreshold))} · Đồng kiểm khi nhận</span></div>
          <div class="flex items-center gap-2">${svg('message-circle-more', 'text-[#0052CC]')} <a data-site-zalo href="${esc(SITE_CONFIG.zaloUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center min-h-11 underline hover:text-[#1E2B6B]">Gửi ảnh vết ố qua Zalo <span data-site-phone-primary>${esc(SITE_CONFIG.hotlinePrimary)}</span></a></div>
        </div>
      </div>
    </div>
  </div>

  ${
    product.dwell_time_note || product.prohibited_surfaces
      ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${
            product.dwell_time_note
              ? `<div class="p-5 rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] space-y-2">
                  <h2 class="text-sm font-extrabold text-[#92400E] uppercase tracking-wide flex items-center gap-2">${svg('timer', 'text-base')} <span>Lưu ý thời gian chờ ủ hoạt chất</span></h2>
                  <p class="text-sm text-[#78350F] leading-relaxed font-medium">${esc(product.dwell_time_note)}</p>
                </div>`
              : ''
          }
          ${
            product.prohibited_surfaces
              ? `<div class="p-5 rounded-2xl bg-[#FEF2F2] border border-[#FECACA] space-y-2">
                  <h2 class="text-sm font-extrabold text-[#991B1B] uppercase tracking-wide flex items-center gap-2">${svg('triangle-alert', 'text-base')} <span>Bề mặt kỵ dùng (Cần kiểm tra trước khi xịt)</span></h2>
                  <p class="text-sm text-[#7F1D1D] leading-relaxed font-medium">${esc(product.prohibited_surfaces)}</p>
                </div>`
              : ''
          }
        </div>`
      : ''
  }

  ${product.demo_video ? renderDemoVideoSection(product.demo_video) : ''}

  ${renderTutorialVideosSection(tutorialVideos)}

  <div class="bg-white p-6 sm:p-8 rounded-2xl border border-[#E2E8F0] shadow-xs space-y-6">
    <div class="flex items-center gap-6 border-b border-[#E2E8F0]">
      <button type="button" id="tab-desc-btn" class="min-h-11 pb-3 text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#1E2B6B] border-b-2 border-[#FF8A15] cursor-pointer">Hướng dẫn sử dụng &amp; Công dụng</button>
      <button type="button" id="tab-specs-btn" class="min-h-11 pb-3 text-xs sm:text-sm font-bold uppercase tracking-wider text-[#64748B] hover:text-[#0F172A] cursor-pointer">Thông số kỹ thuật</button>
    </div>

    <div id="tab-desc-content" class="text-sm text-[#334155] leading-relaxed space-y-5">
      ${product.description ? `<p class="text-[#0F172A] font-medium leading-relaxed whitespace-pre-line">${esc(product.description)}</p>` : ''}
      ${
        product.benefits.length > 0
          ? `<div class="space-y-2.5"><h3 class="font-extrabold text-[#0F172A] uppercase text-xs tracking-wider">Đặc điểm nổi bật:</h3><ul class="list-disc pl-5 space-y-1.5">${product.benefits
              .map((b) => `<li>${esc(b)}</li>`)
              .join('')}</ul></div>`
          : ''
      }
      ${
        product.usage_instructions.length > 0
          ? `<div class="space-y-2.5"><h3 class="font-extrabold text-[#0F172A] uppercase text-xs tracking-wider">Quy trình sử dụng chuẩn tại nhà &amp; xưởng:</h3><ol class="space-y-2 bg-[#F8FAFC] p-4 sm:p-5 rounded-xl border border-[#E2E8F0]">${product.usage_instructions
              .map(
                (step, index) =>
                  `<li class="flex items-start gap-3"><span class="w-6 h-6 rounded-full bg-[#1E2B6B] text-white text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">${index + 1}</span><span class="text-sm text-[#0F172A] leading-relaxed">${esc(step)}</span></li>`,
              )
              .join('')}</ol></div>`
          : ''
      }
      ${
        product.safety_notes
          ? `<div class="space-y-2"><h3 class="font-extrabold text-[#0F172A] uppercase text-xs tracking-wider">An toàn &amp; Bảo quản:</h3><p class="text-sm text-[#475569] leading-relaxed">${esc(product.safety_notes)}</p></div>`
          : ''
      }
      <div class="pt-3 border-t border-[#E2E8F0] text-[#475569] text-sm">
        <p><strong>Hóa đơn VAT 8%:</strong> Giá bán công bố đã bao gồm thuế GTGT (VAT 8%) của <strong>${esc(SITE_CONFIG.legalName)}</strong> (MST ${esc(SITE_CONFIG.taxId)}). Quý khách doanh nghiệp, Gara hoặc nhà thầu cần xuất hóa đơn điện tử vui lòng ghi Tên công ty + MST tại ô Ghi chú khi đặt hàng.</p>
      </div>
    </div>

    <div id="tab-specs-content" class="hidden text-sm text-[#334155] space-y-4">
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse border border-[#E2E8F0] rounded-xl overflow-hidden">
          <tbody>
            <tr class="border-b border-[#E2E8F0]"><td class="p-3.5 font-bold bg-[#F8FAFC] text-[#0F172A] w-1/3">Nhãn hiệu</td><td class="p-3.5 font-semibold text-[#334155]">${esc(product.brand)}</td></tr>
            <tr class="border-b border-[#E2E8F0]"><td class="p-3.5 font-bold bg-[#F8FAFC] text-[#0F172A]">Danh mục</td><td class="p-3.5 font-semibold text-[#334155]">${esc(product.category_name)}</td></tr>
            <tr class="border-b border-[#E2E8F0]"><td class="p-3.5 font-bold bg-[#F8FAFC] text-[#0F172A]">Đơn vị chịu trách nhiệm</td><td class="p-3.5 font-semibold text-[#334155]">${esc(SITE_CONFIG.legalName)} (MST: ${esc(SITE_CONFIG.taxId)})</td></tr>
            <tr class="border-b border-[#E2E8F0]"><td class="p-3.5 font-bold bg-[#F8FAFC] text-[#0F172A]">Mã quản lý kho (SKU)</td><td class="p-3.5 font-semibold text-[#334155] tabular-nums">${esc(product.sku)}</td></tr>
            <tr class="border-b border-[#E2E8F0]"><td class="p-3.5 font-bold bg-[#F8FAFC] text-[#0F172A]">Dung tích / Quy cách</td><td class="p-3.5 font-semibold text-[#334155] tabular-nums">${esc(product.packaging?.type || (product.volume_ml > 0 ? `${product.volume_ml} ml (${product.unit})` : product.unit))}</td></tr>
            ${
              product.biochemical_features?.ph_range
                ? `<tr class="border-b border-[#E2E8F0]"><td class="p-3.5 font-bold bg-[#F8FAFC] text-[#0F172A]">Độ pH tiêu chuẩn</td><td class="p-3.5 font-semibold text-[#334155]">${esc(String(product.biochemical_features.ph_range))}</td></tr>`
                : ''
            }
            ${
              product.ingredients.length > 0
                ? `<tr class="border-b border-[#E2E8F0]"><td class="p-3.5 font-bold bg-[#F8FAFC] text-[#0F172A]">Thành phần chính</td><td class="p-3.5 font-semibold text-[#334155]">${esc(product.ingredients.join(', '))}</td></tr>`
                : ''
            }
            ${product.batch_code ? `<tr class="border-b border-[#E2E8F0]"><td class="p-3.5 font-bold bg-[#F8FAFC] text-[#0F172A]">Lô sản xuất hiện hành</td><td class="p-3.5 font-semibold text-[#334155] tabular-nums">${esc(product.batch_code)}${product.expiry_date ? ` (HSD: ${esc(product.expiry_date)})` : ''}</td></tr>` : ''}
            <tr class="border-b border-[#E2E8F0]"><td class="p-3.5 font-bold bg-[#F8FAFC] text-[#0F172A]">Hạn sử dụng</td><td class="p-3.5 font-semibold text-[#334155]">${product.shelf_life_months || 24} tháng kể từ ngày sản xuất in trên bao bì</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>

  ${renderReviewsSection(product.sku, reviewData.summary, reviewData.reviews)}

  <div class="space-y-6 pt-2">
    <div class="flex items-center justify-between border-b border-[#E2E8F0] pb-4">
      <h2 class="text-base sm:text-lg font-extrabold text-[#0F172A] uppercase tracking-wider font-montserrat">Sản phẩm mua kèm gợi ý</h2>
      <a href="/san-pham" class="text-xs font-extrabold text-[#A84B00] hover:text-[#1E2B6B] uppercase tracking-wider flex items-center gap-1.5 min-h-11 shrink-0"><span>Xem tất cả</span> ${svg('move-right')}</a>
    </div>
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">${related.map((r) => renderProductCard(r)).join('')}</div>
  </div>
</div>

<div id="product-sticky-bar" class="lg:hidden fixed bottom-0 left-0 right-0 z-[100] bg-white border-t border-[#CBD5E1] px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-[0_-6px_20px_rgba(15,23,42,0.08)] flex items-center gap-2.5">
  <a data-site-zalo href="${esc(SITE_CONFIG.zaloUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Hỏi kỹ thuật qua Zalo" class="w-12 h-12 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] text-[#1E2B6B] flex flex-col items-center justify-center shrink-0 text-xs font-extrabold">${svg('message-circle-more', 'text-base text-[#0068FF]')}<span>Zalo</span></a>
  <button type="button" id="btn-mobile-sticky-add" data-add-cart-manual data-sku="${esc(product.sku)}" ${unavailable ? 'disabled' : ''} class="flex-1 min-h-[48px] px-3 rounded-xl border-2 border-[#1E2B6B] text-[#1E2B6B] font-extrabold text-xs uppercase tracking-wide cursor-pointer disabled:opacity-50 disabled:pointer-events-none">Thêm giỏ</button>
  <button type="button" id="btn-mobile-sticky-buy" data-buy-now-btn data-sku="${esc(product.sku)}" data-default-label="Mua ngay" ${unavailable ? 'disabled' : ''} class="flex-1 min-h-[48px] px-3 rounded-xl bg-[#FF8A15] text-[#0F1638] font-extrabold text-xs uppercase tracking-wide cursor-pointer shadow-xs disabled:opacity-50 disabled:pointer-events-none">${esc(buyLabel)}</button>
</div>`;
}

function buildDynamicSeo(product: ResolvedCatalogProduct): { title: string; description: string } {
  if (product.seo_title || product.meta_description) {
    try {
      const seo = productSeo({
        id: product.product_id,
        name: product.name,
        slug: product.slug,
        sku: product.sku,
        brand: product.brand,
        category_id: product.category_id,
        category_name: product.category_name,
        category_slug: '',
        price_vnd: product.price_vnd,
        listed_price_vnd: product.listed_price_vnd,
        vat_included: true,
        vat_rate: 0.08,
        stock: product.available_stock,
        is_new: 1,
        is_bestseller: 1,
        image_url: product.image_url,
        volume_ml: product.volume_ml,
        seo_title: product.seo_title || undefined,
        meta_description: product.meta_description || undefined,
      } as never);
      return seo;
    } catch {
      // Nếu template chứa biến lạ chưa tính được, rơi về fallback an toàn bên dưới
    }
  }
  const baseDesc =
    product.short_description || product.description || `${product.name} chính hãng VKINNO, giá ${formatVndShort(product.price_vnd)} đã gồm VAT 8%.`;
  return {
    title: `${product.name} | VKINNO`,
    description: baseDesc.length > 160 ? `${baseDesc.slice(0, 157).replace(/\s+\S*$/, '')}…` : baseDesc,
  };
}

function catalogSeo(active: ResolvedCatalogProduct[], freeshipThreshold: number): { title: string; description: string } {
  const count = active.length;
  const minPrice = count ? Math.min(...active.map((p) => p.price_vnd)) : 19000;
  try {
    return pageSeo('/san-pham/', {
      bo3: 199000,
      combo: 145000,
      combo_saving: 9000,
      min_price: minPrice,
      freeship: freeshipThreshold,
      count,
    });
  } catch {
    return {
      title: `Bảng giá chất tẩy rửa VKINNO: ${count} sản phẩm | VKINNO`,
      description: `${count} sản phẩm VKINNO từ ${formatVndShort(minPrice)}, giá đã gồm VAT 8%, freeship từ ${formatVndShort(freeshipThreshold)}.`,
    };
  }
}

function toAbsoluteUrl(rawUrl: string): string {
  const t = (rawUrl || '').trim();
  if (!t) return `${SITE_URL}/logo.png`;
  if (/^https?:\/\//i.test(t)) return t;
  return `${SITE_URL}${t.startsWith('/') ? '' : '/'}${t}`;
}

function shippingFeeForPrice(priceVnd: number, freeshipThresholdVnd: number, flatShippingFeeVnd: number): number {
  return priceVnd >= freeshipThresholdVnd ? 0 : Math.max(0, Math.round(flatShippingFeeVnd));
}

function googleCategoryForProduct(product: ResolvedCatalogProduct): string {
  const cat = (product.category_name || '').toLowerCase();
  if (product.category_id === 3 || cat.includes('ô tô')) {
    return 'Vehicles & Parts > Vehicle Parts & Accessories > Vehicle Maintenance, Care & Decor > Vehicle Cleaning';
  }
  return 'Home & Garden > Household Supplies > Household Cleaning Supplies';
}

function cleanFeedText(raw: string, maxLen: number): string {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).trim();
}

function buildGoogleShoppingFeed(
  activeProducts: ResolvedCatalogProduct[],
  freeshipThresholdVnd: number,
  flatShippingFeeVnd: number,
): string {
  const items = activeProducts.map((p) => {
    const seo = buildDynamicSeo(p);
    const title = cleanFeedText(p.name, 150);
    const description = cleanFeedText(
      p.short_description || p.description || seo.description || `${p.name} - chính hãng ${p.brand || 'VKINNO'}`,
      5000,
    );
    const link = `${SITE_URL}/san-pham/${p.slug}`;
    const imageLink = toAbsoluteUrl(p.image_url);
    const availability = p.available_stock > 0 ? 'in_stock' : 'out_of_stock';
    const price = `${Math.round(p.price_vnd)} VND`;
    const brand = (p.brand || 'VKINNO').trim() || 'VKINNO';
    const shippingFee = shippingFeeForPrice(p.price_vnd, freeshipThresholdVnd, flatShippingFeeVnd);
    const googleCategory = googleCategoryForProduct(p);
    const gtin = Object.prototype.hasOwnProperty.call(PRODUCT_GTIN, p.sku) ? PRODUCT_GTIN[p.sku] : undefined;
    return [
      '    <item>',
      `      <g:id>${esc(p.sku)}</g:id>`,
      `      <g:title>${esc(title)}</g:title>`,
      `      <g:description>${esc(description)}</g:description>`,
      `      <g:link>${esc(link)}</g:link>`,
      `      <g:image_link>${esc(imageLink)}</g:image_link>`,
      `      <g:availability>${availability}</g:availability>`,
      `      <g:price>${price}</g:price>`,
      `      <g:brand>${esc(brand)}</g:brand>`,
      '      <g:condition>new</g:condition>',
      `      <g:mpn>${esc(p.sku)}</g:mpn>`,
      ...(gtin ? [`      <g:gtin>${esc(gtin)}</g:gtin>`] : []),
      `      <g:identifier_exists>${gtin ? 'yes' : 'no'}</g:identifier_exists>`,
      `      <g:google_product_category>${esc(googleCategory)}</g:google_product_category>`,
      '      <g:shipping>',
      '        <g:country>VN</g:country>',
      '        <g:service>Giao hàng tiêu chuẩn</g:service>',
      `        <g:price>${shippingFee} VND</g:price>`,
      '      </g:shipping>',
      '    </item>',
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    '  <channel>',
    '    <title>VKINNO - Sản phẩm chính hãng</title>',
    `    <link>${SITE_URL}</link>`,
    '    <description>Danh mục sản phẩm chăm sóc nhà cửa, ô tô và pin mặt trời VKINNO</description>',
    items.join('\n'),
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

export async function handleProductsPublic(request: Request, env: Env, url: URL, path: string): Promise<Response | null> {
  const isRead = request.method === 'GET' || request.method === 'HEAD';
  if (!isRead) return null;

  if (path === '/google-shopping.xml') {
    const [{ products }, siteConfig] = await Promise.all([
      loadResolvedCatalog(env.DB),
      readPublicSiteConfig(env.DB),
    ]);
    const active = products.filter((p) => p.is_active === 1);
    const xml = buildGoogleShoppingFeed(
      active,
      siteConfig.freeship_threshold_vnd,
      siteConfig.flat_shipping_fee_vnd,
    );
    return new Response(request.method === 'HEAD' ? null : xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=0, s-maxage=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  if (path === '/sitemap-san-pham.xml') {
    const { products } = await loadResolvedCatalog(env.DB);
    const active = products.filter((p) => p.is_active === 1);
    const items = [
      `<url><loc>${SITE_URL}/san-pham</loc></url>`,
      ...active.map(
        (p) =>
          `<url><loc>${esc(`${SITE_URL}/san-pham/${p.slug}`)}</loc><lastmod>${sqlToIso(p.updated_at)}</lastmod></url>`,
      ),
    ];
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join('\n')}\n</urlset>\n`,
      { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=300' } },
    );
  }

  if (path === '/san-pham') {
    const shell = await loadShell(env, url, 'san-pham-danh-sach');
    if (!shell) return null; // Giữ fallback ASSETS nếu chạy test với mock không có /vk-khung/san-pham-*
    const [{ products }, siteConfig, reviewStatsMap] = await Promise.all([
      loadResolvedCatalog(env.DB),
      readPublicSiteConfig(env.DB),
      getReviewSummariesBySkus(env.DB),
    ]);
    const active = products.filter((p) => p.is_active === 1);
    const seo = catalogSeo(active, siteConfig.freeship_threshold_vnd);
    const itemListSchema = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: 'Danh mục sản phẩm VKINNO',
      numberOfItems: active.length,
      itemListElement: active.map((p, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        url: `${SITE_URL}/san-pham/${p.slug}`,
        name: p.name,
      })),
    };
    const html = fillShell(shell, {
      title: seo.title,
      description: seo.description,
      canonical: `${SITE_URL}/san-pham`,
      image: '/images/og-vkinno.jpg',
      schema: itemListSchema,
      body: renderCatalogBody(active, siteConfig.freeship_threshold_vnd, reviewStatsMap),
    });
    return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers: HTML_HEADERS });
  }

  if (path.startsWith('/san-pham/')) {
    const rest = path.slice('/san-pham/'.length);
    if (!rest || rest.includes('/')) return null;
    let slug = rest;
    try {
      slug = decodeURIComponent(rest);
    } catch {
      return notFound(env, url);
    }
    if (!SLUG_RE.test(slug)) return notFound(env, url);

    const shell = await loadShell(env, url, 'san-pham-chi-tiet');
    if (!shell) return null; // Rơi về ASSETS trong test unit mock chưa build khung

    const [{ products, bySlug, bySku }, siteConfig] = await Promise.all([
      loadResolvedCatalog(env.DB),
      readPublicSiteConfig(env.DB),
    ]);

    const product = bySlug.get(slug);
    if (!product) {
      const redir = await env.DB.prepare('SELECT sku FROM product_slug_redirects WHERE old_slug = ?')
        .bind(slug)
        .first<{ sku: string }>();
      if (redir) {
        const target = bySku.get(redir.sku);
        if (target && target.slug !== slug) {
          return Response.redirect(new URL(`/san-pham/${target.slug}`, url).toString(), 301);
        }
      }
      return notFound(env, url);
    }

    const activeCatalog = products.filter((p) => p.is_active === 1);
    const activeOthers = activeCatalog.filter((p) => p.sku !== product.sku);
    const sameCat = activeOthers.filter((p) => p.category_name === product.category_name);
    const related = [...sameCat, ...activeOthers.filter((p) => p.category_name !== product.category_name)].slice(0, 4);

    const [reviewData, tutorialVideos] = await Promise.all([
      getReviewSummaryAndList(env.DB, product.sku, { page: 1, pageSize: 10 }),
      listPublicTutorialVideos(env.DB, { sku: product.sku, limit: 6 }),
    ]);

    const seo = buildDynamicSeo(product);
    const shippingFee = shippingFeeForPrice(
      product.price_vnd,
      siteConfig.freeship_threshold_vnd,
      siteConfig.flat_shipping_fee_vnd,
    );
    const gtin = Object.prototype.hasOwnProperty.call(PRODUCT_GTIN, product.sku)
      ? PRODUCT_GTIN[product.sku]
      : undefined;
    const productSchema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: product.name,
      description: product.short_description || product.description || seo.description,
      sku: product.sku,
      mpn: product.sku,
      ...(gtin ? { gtin13: gtin } : {}),
      image: [toAbsoluteUrl(product.image_url)],
      brand: { '@type': 'Brand', name: product.brand || 'VKINNO' },
      offers: {
        '@type': 'Offer',
        url: `${SITE_URL}/san-pham/${product.slug}`,
        priceCurrency: 'VND',
        price: product.price_vnd,
        availability:
          product.is_active === 1 && product.available_stock > 0
            ? 'https://schema.org/InStock'
            : 'https://schema.org/OutOfStock',
        itemCondition: 'https://schema.org/NewCondition',
        seller: { '@type': 'Organization', name: SITE_CONFIG.legalName },
        shippingDetails: {
          '@type': 'OfferShippingDetails',
          shippingRate: {
            '@type': 'MonetaryAmount',
            value: shippingFee,
            currency: 'VND',
          },
          shippingDestination: {
            '@type': 'DefinedRegion',
            addressCountry: 'VN',
          },
        },
      },
      ...(reviewData.summary.total > 0
        ? {
            aggregateRating: {
              '@type': 'AggregateRating',
              ratingValue: reviewData.summary.average,
              reviewCount: reviewData.summary.total,
              bestRating: 5,
              worstRating: 1,
            },
          }
        : {}),
    };

    const html = fillShell(shell, {
      title: seo.title,
      description: seo.description,
      canonical: `${SITE_URL}/san-pham/${product.slug}`,
      image: product.image_url,
      schema: productSchema,
      body: renderDetailBody(
        product,
        related,
        siteConfig.freeship_threshold_vnd,
        siteConfig.flat_shipping_fee_vnd,
        activeCatalog,
        reviewData,
        tutorialVideos,
      ),
      robots: product.is_active === 0 ? 'noindex, nofollow' : undefined,
    });
    const headers: Record<string, string> = { ...HTML_HEADERS };
    if (product.is_active === 0) headers['X-Robots-Tag'] = 'noindex, nofollow';
    return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
  }

  return null;
}
