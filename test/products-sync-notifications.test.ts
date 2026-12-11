import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../worker/index';
import { api, callWorker, createUser, makeEnv, seedProducts } from './helpers';

const SHELL_LIST =
  '<!doctype html><html><head><title>__VK_TITLE__VKINNO</title><meta name="description" content="__VK_DESC__" /><link rel="canonical" href="https://vkinno.vn/__VK_CANONICAL__" /><meta property="og:image" content="https://vkinno.vn/__VK_IMAGE__" /><script type="application/ld+json">"__VK_SCHEMA__"</script></head><body><!--__VK_BODY__--></body></html>';
const SHELL_DETAIL = SHELL_LIST;

function storefrontAssets(): Fetcher {
  return {
    fetch: async (input: Request | string) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (url.pathname === '/vk-khung/san-pham-danh-sach/' || url.pathname === '/vk-khung/san-pham-chi-tiet/') {
        return new Response(url.pathname.includes('chi-tiet') ? SHELL_DETAIL : SHELL_LIST, {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      return new Response('NOT FOUND', { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    },
  } as unknown as Fetcher;
}

describe('Đồng bộ Sản phẩm (Admin <-> Web) & Thông báo Quản trị', () => {
  let env: Env;
  let admin: { id: number };
  let staff: { id: number };

  beforeEach(async () => {
    env = await makeEnv({ ASSETS: storefrontAssets() });
    await seedProducts(env.DB);
    admin = await createUser(env.DB, 'ADMIN');
    staff = await createUser(env.DB, 'STAFF');
  });

  it('thêm, sửa slug (redirect 301), đổi gallery/mô tả & ngừng bán đồng bộ ngay lên /san-pham, /san-pham/:slug, /api/products.json & sitemap', async () => {
    const createRes = await api(
      env,
      '/products',
      {
        method: 'POST',
        body: JSON.stringify({
          sku: 'VK-NEW-ECO-1L',
          name: 'Nước lau sàn sinh học EcoFloor 1L',
          slug: 'nuoc-lau-san-ecofloor-1l',
          price_vnd: 89000,
          listed_price_vnd: 110000,
          wholesale_price_vnd: 65000,
          unit: 'chai',
          category: 'Tẩy Rửa Gia Đình & Pin Mặt Trời',
          brand: 'VKINNO Bio',
          short_description: 'Hương sả chanh dịu nhẹ, an toàn sàn gỗ & gạch men.',
          description: 'Dung dịch lau sàn đậm đặc pH trung tính không nhờn rít.',
          dwell_time_note: 'Pha 1 nắp với 5 lít nước sạch.',
          prohibited_surfaces: 'Không dùng trực tiếp nguyên chất lên sàn gỗ thô chưa phủ bóng.',
          safety_notes: 'Tránh xa tầm tay trẻ em.',
          volume_ml: 1000,
          image_url: '/files/products/ecofloor-main.webp',
          gallery_json: JSON.stringify(['/files/products/ecofloor-2.webp']),
          is_active: 1,
          is_combo: 0,
        }),
      },
      admin,
    );
    expect(createRes.status).toBe(201);

    // 1. Có mặt ngay trên /san-pham SSR
    const listHtml = await (await callWorker(new Request('https://vkinno.vn/san-pham'), env)).text();
    expect(listHtml).toContain('Nước lau sàn sinh học EcoFloor 1L');
    expect(listHtml).toContain('href="/san-pham/nuoc-lau-san-ecofloor-1l"');
    expect(listHtml).toContain('/files/products/ecofloor-main.webp');

    // 2. Có mặt ngay trên /san-pham/:slug & /api/products.json
    const detailRes = await callWorker(new Request('https://vkinno.vn/san-pham/nuoc-lau-san-ecofloor-1l'), env);
    expect(detailRes.status).toBe(200);
    const detailHtml = await detailRes.text();
    expect(detailHtml).toContain('Hương sả chanh dịu nhẹ');
    expect(detailHtml).toContain('/files/products/ecofloor-2.webp');
    expect(detailHtml).toContain('65.000 ₫ / chai');
    expect(detailHtml).toContain('VKINNO Bio');
    expect(detailHtml).not.toContain('Sẵn kho');
    expect(detailHtml).not.toContain('tại kho Hoài Đức');

    const apiJson = (await (await callWorker(new Request('https://vkinno.vn/api/products.json'), env)).json()) as any;
    const synced = apiJson.products.find((p: any) => p.sku === 'VK-NEW-ECO-1L');
    expect(synced).toMatchObject({
      name: 'Nước lau sàn sinh học EcoFloor 1L',
      slug: 'nuoc-lau-san-ecofloor-1l',
      brand: 'VKINNO Bio',
      unit: 'chai',
    });

    // 3. Đổi slug + giá + ngừng bán → slug cũ 301 sang slug mới; ngừng bán thì ẩn khỏi /san-pham & sitemap
    const updRes = await api(
      env,
      '/products/VK-NEW-ECO-1L',
      {
        method: 'PUT',
        body: JSON.stringify({
          name: 'Nước lau sàn EcoFloor Pro 1L',
          slug: 'nuoc-lau-san-ecofloor-pro-1l',
          price_vnd: 95000,
        }),
      },
      admin,
    );
    expect(updRes.status).toBe(200);

    const oldSlugRes = await callWorker(new Request('https://vkinno.vn/san-pham/nuoc-lau-san-ecofloor-1l'), env);
    expect(oldSlugRes.status).toBe(301);
    expect(oldSlugRes.headers.get('Location')).toBe('https://vkinno.vn/san-pham/nuoc-lau-san-ecofloor-pro-1l');

    const newSlugHtml = await (
      await callWorker(new Request('https://vkinno.vn/san-pham/nuoc-lau-san-ecofloor-pro-1l'), env)
    ).text();
    expect(newSlugHtml).toContain('Nước lau sàn EcoFloor Pro 1L');
    expect(newSlugHtml).toContain('95.000 ₫');

    const sitemapBefore = await (await callWorker(new Request('https://vkinno.vn/sitemap-san-pham.xml'), env)).text();
    expect(sitemapBefore).toContain('nuoc-lau-san-ecofloor-pro-1l');

    // Tắt bán → biến mất khỏi /san-pham và sitemap, trang chi tiết gắn noindex + Ngừng kinh doanh
    await api(env, '/products/VK-NEW-ECO-1L', { method: 'PUT', body: JSON.stringify({ is_active: 0 }) }, admin);
    const listAfterOff = await (await callWorker(new Request('https://vkinno.vn/san-pham'), env)).text();
    expect(listAfterOff).not.toContain('VK-NEW-ECO-1L');
    const sitemapAfter = await (await callWorker(new Request('https://vkinno.vn/sitemap-san-pham.xml'), env)).text();
    expect(sitemapAfter).not.toContain('nuoc-lau-san-ecofloor-pro-1l');

    const offDetail = await callWorker(new Request('https://vkinno.vn/san-pham/nuoc-lau-san-ecofloor-pro-1l'), env);
    expect(offDetail.status).toBe(200);
    expect(offDetail.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(await offDetail.text()).toContain('ngừng kinh doanh');
  });

  it('hỗ trợ slug kế thừa chứa nhiều dấu gạch ngang liên tiếp (---) trên cả trang web lẫn Admin PUT', async () => {
    const comboSlug =
      'combo-chai-xit-tay-can-canxi-500ml-va-chai-tay-dau-mo-an-toan-da-tay-cong-thuc-moi-sach-vuot-troi---combobossmanvkinno-1782568108';
    const webRes = await callWorker(new Request(`https://vkinno.vn/san-pham/${comboSlug}`), env);
    expect(webRes.status).toBe(200);
    expect(await webRes.text()).toContain('VK-COMBO-BOSSMAN-VKINNO-500ML');

    const updCombo = await api(
      env,
      '/products/VK-COMBO-BOSSMAN-VKINNO-500ML',
      {
        method: 'PUT',
        body: JSON.stringify({
          slug: comboSlug,
          short_description: 'Combo 2 chai vệ sinh nhà tắm và bếp tiết kiệm.',
        }),
      },
      admin,
    );
    expect(updCombo.status).toBe(200);
  });

  it('thông báo quản trị: phân quyền theo user, đánh dấu đọc từng mục & đọc tất cả độc lập giữa các user', async () => {
    // Tạo dữ liệu phát sinh thông báo ở 4 nhóm khác nhau: đơn hàng PENDING, SePay unmatched, lead NEW, bài blog review
    await env.DB.prepare(
      `INSERT INTO orders (order_code, channel, customer_name, customer_phone, shipping_address, subtotal_vnd, shipping_fee_vnd, total_amount, payment_method, order_status, source)
       VALUES ('VKORDER1', 'WEB', 'Khách Test', '0911111111', 'Hà Nội', 145000, 25000, 170000, 'COD', 'PENDING', 'WEB')`,
    ).run();
    await env.DB.prepare(
      `INSERT INTO sepay_webhook_logs (sepay_tx_id, gateway, account_number, transfer_type, transfer_amount, content, match_status, raw_payload)
       VALUES (9901, 'VCB', '0491000082331', 'in', 170000, 'VK CHUA KHOP', 'UNMATCHED', '{}')`,
    ).run();
    await env.DB.prepare(
      `INSERT INTO leads (lead_type, contact_name, phone, status, du_an, privacy_consent)
       VALUES ('B2B', 'Gara Tuấn Anh', '0922222222', 'NEW', 'chu-dong-vkinno', 1)`,
    ).run();
    await env.DB.prepare(
      `INSERT INTO blog_posts (slug, title, seo_title, meta_description, summary, content_html, faq_json, image_url, image_alt, status, origin, word_count)
       VALUES ('bai-cho-duyet', 'Bài AI chờ duyệt thử', 'Bài AI chờ duyệt', 'Mô tả thử nghiệm bài chờ duyệt', 'Tóm tắt', '<p>Nội dung</p>', '[]', '/img.jpg', 'Alt', 'review', 'ai', 100)`,
    ).run();

    // Giới hạn quyền STAFF chỉ được xem Đơn hàng (orders.view), KHÔNG có website / blog / inventory / dashboard
    await api(env, `/users/${staff.id}/permissions`, { method: 'PUT', body: JSON.stringify({ permissions: ['orders.view'] }) }, admin);

    const staffRes = await api(env, '/notifications', {}, staff);
    expect(staffRes.status).toBe(200);
    const staffData = ((await staffRes.json()) as any).data;
    expect(staffData.items.some((i: any) => i.category === 'order')).toBe(true);
    expect(staffData.items.some((i: any) => i.category === 'lead')).toBe(false);
    expect(staffData.items.some((i: any) => i.category === 'blog')).toBe(false);
    expect(staffData.items.some((i: any) => i.category === 'sepay')).toBe(false);

    // ADMIN thấy đủ mọi loại thông báo
    const adminRes = await api(env, '/notifications', {}, admin);
    const adminData = ((await adminRes.json()) as any).data;
    const cats = new Set(adminData.items.map((i: any) => i.category));
    expect(cats.has('order')).toBe(true);
    expect(cats.has('sepay')).toBe(true);
    expect(cats.has('lead')).toBe(true);
    expect(cats.has('blog')).toBe(true);
    expect(adminData.unread_count).toBe(adminData.items.length);

    // ADMIN đánh dấu đọc 1 mục → unread_count giảm 1, nhưng STAFF vẫn chưa đọc mục đơn hàng
    const orderItem = adminData.items.find((i: any) => i.category === 'order');
    await api(env, '/notifications/read', { method: 'POST', body: JSON.stringify({ key: orderItem.key }) }, admin);

    const adminAfter1 = ((await (await api(env, '/notifications', {}, admin)).json()) as any).data;
    expect(adminAfter1.unread_count).toBe(adminData.unread_count - 1);
    expect(adminAfter1.items.find((i: any) => i.key === orderItem.key).is_read).toBe(true);

    const staffCheck = ((await (await api(env, '/notifications', {}, staff)).json()) as any).data;
    expect(staffCheck.items.find((i: any) => i.key === orderItem.key).is_read).toBe(false);

    // Đọc tất cả → unread_count = 0
    await api(env, '/notifications/read-all', { method: 'POST', body: '{}' }, admin);
    const adminAfterAll = ((await (await api(env, '/notifications', {}, admin)).json()) as any).data;
    expect(adminAfterAll.unread_count).toBe(0);
  });
});
