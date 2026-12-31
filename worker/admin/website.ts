// API quản trị trang web công khai: /api/admin/website/* (khách liên hệ Web/Gara/KOC, cấu hình hiển thị & vận chuyển, tổng quan SEO). Chỉ ADMIN.
import { z } from 'zod';
import { idSchema, pageQuerySchema } from '../../src/shared/schemas';
import { ApiError, ok, parseBody, parseQuery } from '../lib/http';
import { DEFAULT_SITE_CONFIG, SITE_SETTING_KEYS, readPublicSiteConfig, siteConfigInput } from '../lib/site-config';
import { auditStmt } from './audit';
import { route } from './router';

const WEBSITE = { permission: 'website' as const };
const LEAD_TYPES = ['CONTACT', 'B2B', 'KOC'] as const;
const LEAD_STATUSES = ['NEW', 'CONSULTING', 'QUOTED', 'WON', 'LOST'] as const;

const leadId = (params: Record<string, string>) => {
  const p = idSchema.safeParse(params.id);
  if (!p.success) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy liên hệ.');
  return p.data;
};

// ---------- Tổng quan trang web & SEO ----------

const STOREFRONT_PAGES = [
  { path: '/', label: 'Trang chủ', role: 'Trang chính giới thiệu & sản phẩm bán chạy' },
  { path: '/san-pham', label: 'Cửa hàng', role: 'Danh mục sản phẩm đồng bộ Admin, lọc giá & thêm giỏ hàng' },
  { path: '/giai-phap-gara', label: 'Sỉ Gara & Solar', role: 'Bảng giá sỉ 20–40% & form nhận báo giá B2B' },
  { path: '/bossman-creator', label: 'Bossman KOC', role: 'Đăng ký KOC nhận mẫu dùng thử & affiliate' },
  { path: '/cam-nang', label: 'Cẩm nang kỹ thuật', role: 'Hệ thống bài SEO/GEO & viết bài AI tự động' },
  { path: '/video-huong-dan', label: 'Video hướng dẫn', role: 'Video hướng dẫn thực tế gắn link YouTube, TikTok, Shopee kèm ảnh đại diện' },
  { path: '/gioi-thieu', label: 'Giới thiệu', role: 'Pháp nhân Công ty TNHH Công nghệ Vĩnh Khang' },
  { path: '/lien-he', label: 'Liên hệ', role: 'Hotline, địa chỉ kho & form gửi tư vấn' },
  { path: '/chinh-sach', label: 'Chính sách & Pháp lý', role: 'Đổi trả 7 ngày, vận chuyển, bảo mật 91/2025' },
  { path: '/gio-hang', label: 'Giỏ hàng', role: 'Thanh tiến độ Freeship & áp mã E-Voucher' },
  { path: '/thanh-toan', label: 'Thanh toán', role: 'Đặt hàng COD / VietQR tự động xác nhận' },
  { path: '/tai-khoan', label: 'Tra cứu đơn hàng', role: 'Khách tự tra mã đơn VKxxxx & thanh toán QR' },
];

const SEO_ENDPOINTS = [
  { path: '/robots.txt', label: 'Robots.txt (mở AI Search)' },
  { path: '/sitemap-index.xml', label: 'Sitemap tổng' },
  { path: '/sitemap-0.xml', label: 'Sitemap trang tĩnh & sản phẩm' },
  { path: '/sitemap-san-pham.xml', label: 'Sitemap sản phẩm đồng bộ Admin' },
  { path: '/sitemap-cam-nang.xml', label: 'Sitemap bài Cẩm nang' },
  { path: '/google-shopping.xml', label: 'Feed Google Shopping (RSS XML)' },
  { path: '/api/products', label: 'API đồng bộ giá & tồn sản phẩm' },
  { path: '/api/site-config', label: 'API cấu hình hiển thị trang web' },
];

route(
  'GET',
  '/website/overview',
  async ({ env }) => {
    const [prodStats, postStats, topicPending, leadStats, voucherStats, config] = await env.DB.batch([
      env.DB.prepare(
        'SELECT COUNT(*) AS total, SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active FROM products',
      ),
      env.DB.prepare(
        `SELECT
           SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) AS published,
           SUM(CASE WHEN status = 'review' THEN 1 ELSE 0 END) AS review,
           SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) AS draft
         FROM blog_posts`,
      ),
      env.DB.prepare("SELECT COUNT(*) AS n FROM blog_topics WHERE status = 'pending'"),
      env.DB.prepare(
        `SELECT COUNT(*) AS total,
           SUM(CASE WHEN status = 'NEW' THEN 1 ELSE 0 END) AS new_count,
           SUM(CASE WHEN lead_type = 'CONTACT' THEN 1 ELSE 0 END) AS contact_count,
           SUM(CASE WHEN lead_type = 'B2B' THEN 1 ELSE 0 END) AS b2b_count,
           SUM(CASE WHEN lead_type = 'KOC' THEN 1 ELSE 0 END) AS koc_count
         FROM leads`,
      ),
      env.DB.prepare(
        `SELECT
           (SELECT COUNT(*) FROM voucher_campaigns WHERE is_active = 1) AS active_campaigns,
           (SELECT COUNT(*) FROM vouchers WHERE status = 'UNUSED') AS unused_codes`,
      ),
      env.DB.prepare('SELECT MAX(updated_at) AS last_post_update FROM blog_posts'),
    ]);
    const siteConfig = await readPublicSiteConfig(env.DB);
    return ok({
      products: prodStats.results[0] ?? { total: 0, active: 0 },
      blog: {
        ...(postStats.results[0] ?? { published: 0, review: 0, draft: 0 }),
        pending_topics: (topicPending.results[0] as { n: number })?.n ?? 0,
        last_update: (config.results[0] as { last_post_update?: string | null })?.last_post_update ?? null,
      },
      leads: leadStats.results[0] ?? { total: 0, new_count: 0, contact_count: 0, b2b_count: 0, koc_count: 0 },
      vouchers: voucherStats.results[0] ?? { active_campaigns: 0, unused_codes: 0 },
      site_config: siteConfig,
      pages: STOREFRONT_PAGES,
      endpoints: SEO_ENDPOINTS,
    });
  },
  WEBSITE,
);

// ---------- Khách liên hệ từ Website (leads) ----------

const leadsQuery = pageQuerySchema.extend({
  lead_type: z.enum(LEAD_TYPES).optional(),
  status: z.enum(LEAD_STATUSES).optional(),
});

route(
  'GET',
  '/website/leads',
  async ({ env, url }) => {
    const q = parseQuery(url, leadsQuery);
    const where = `WHERE (?1 IS NULL OR lead_type = ?1)
      AND (?2 IS NULL OR status = ?2)
      AND (?3 IS NULL OR contact_name LIKE '%' || ?3 || '%' OR phone LIKE '%' || ?3 || '%'
           OR company_name LIKE '%' || ?3 || '%' OR email LIKE '%' || ?3 || '%' OR message LIKE '%' || ?3 || '%')`;
    const [items, total, statusCounts, typeCounts] = await env.DB.batch([
      env.DB.prepare(
        `SELECT * FROM leads ${where}
         ORDER BY CASE status WHEN 'NEW' THEN 0 WHEN 'CONSULTING' THEN 1 WHEN 'QUOTED' THEN 2 ELSE 3 END, id DESC
         LIMIT ?4 OFFSET ?5`,
      ).bind(q.lead_type ?? null, q.status ?? null, q.q || null, q.page_size, (q.page - 1) * q.page_size),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM leads ${where}`).bind(
        q.lead_type ?? null,
        q.status ?? null,
        q.q || null,
      ),
      env.DB.prepare('SELECT status, COUNT(*) AS n FROM leads GROUP BY status'),
      env.DB.prepare('SELECT lead_type, COUNT(*) AS n FROM leads GROUP BY lead_type'),
    ]);
    return ok({
      items: items.results,
      total: (total.results[0] as { n: number }).n,
      page: q.page,
      page_size: q.page_size,
      status_counts: Object.fromEntries((statusCounts.results as { status: string; n: number }[]).map((r) => [r.status, r.n])),
      type_counts: Object.fromEntries((typeCounts.results as { lead_type: string; n: number }[]).map((r) => [r.lead_type, r.n])),
    });
  },
  WEBSITE,
);

const leadUpdateInput = z.object({
  status: z.enum(LEAD_STATUSES),
  admin_note: z.string().trim().max(1000).default(''),
});

route(
  'PUT',
  '/website/leads/:id',
  async ({ env, req, params, user }) => {
    const id = leadId(params);
    const existing = await env.DB.prepare('SELECT id, status FROM leads WHERE id = ?').bind(id).first<{ id: number; status: string }>();
    if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy liên hệ.');
    const body = await parseBody(req, leadUpdateInput, 8192);
    await env.DB.batch([
      env.DB.prepare("UPDATE leads SET status = ?, admin_note = ?, updated_at = datetime('now') WHERE id = ?").bind(
        body.status,
        body.admin_note,
        id,
      ),
      auditStmt(env.DB, user.id, 'website.lead.update', 'lead', id, {
        from: existing.status,
        to: body.status,
      }),
    ]);
    return ok(await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(id).first());
  },
  WEBSITE,
);

route(
  'DELETE',
  '/website/leads/:id',
  async ({ env, params, user }) => {
    const id = leadId(params);
    const existing = await env.DB.prepare('SELECT id, contact_name, phone FROM leads WHERE id = ?')
      .bind(id)
      .first<{ id: number; contact_name: string; phone: string }>();
    if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy liên hệ.');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM leads WHERE id = ?').bind(id),
      auditStmt(env.DB, user.id, 'website.lead.delete', 'lead', id, {
        contact_name: existing.contact_name,
        phone: existing.phone,
      }),
    ]);
    return ok({ id });
  },
  WEBSITE,
);

// ---------- Cấu hình hiển thị, banner & vận chuyển Website ----------

route(
  'GET',
  '/website/config',
  async ({ env }) => {
    const config = await readPublicSiteConfig(env.DB);
    return ok({ config, defaults: DEFAULT_SITE_CONFIG });
  },
  WEBSITE,
);

route(
  'PUT',
  '/website/config',
  async ({ env, req, user }) => {
    const cfg = await parseBody(req, siteConfigInput, 32768);
    await env.DB.batch([
      ...SITE_SETTING_KEYS.map((key) =>
        env.DB.prepare(
          `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        ).bind(`site.${key}`, JSON.stringify(cfg[key])),
      ),
      auditStmt(env.DB, user.id, 'website.config.update', 'settings', 'site', {
        freeship_threshold_vnd: cfg.freeship_threshold_vnd,
        flat_shipping_fee_vnd: cfg.flat_shipping_fee_vnd,
        has_notice: Boolean(cfg.notice_banner),
        active_slides: cfg.hero_slides.filter((s) => s.is_active).length,
        total_slides: cfg.hero_slides.length,
        home_sections: cfg.home_sections,
      }),
    ]);
    return ok({ config: cfg });
  },
  WEBSITE,
);
