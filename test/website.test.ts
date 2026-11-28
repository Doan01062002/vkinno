import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../worker/index';
import { DEFAULT_SITE_CONFIG } from '../worker/lib/site-config';
import { api, callWorker, createUser, makeEnv, seedProducts } from './helpers';

const DG = 'VK-DEGREASER-500ML';

let env: Env;
let admin: { id: number };
let staff: { id: number };

beforeEach(async () => {
  env = await makeEnv();
  await seedProducts(env.DB);
  admin = await createUser(env.DB, 'ADMIN');
  staff = await createUser(env.DB, 'STAFF');
});

async function submitPublicLead(over: Record<string, unknown> = {}) {
  const res = await callWorker(
    new Request('https://test.local/api/leads', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': `10.1.0.${Math.floor(Math.random() * 240) + 1}`,
      },
      body: JSON.stringify({
        du_an: 'chu-dong-vkinno',
        privacy_consent: true,
        lead_type: 'CONTACT',
        contact_name: 'Nguyễn Văn An',
        phone: '0912345678',
        email: 'an@example.com',
        city: 'Hà Nội',
        interest: 'Tẩy cặn canxi vách kính',
        message: 'Cần tư vấn cách pha loãng cho kính 10 năm tuổi.',
        source_url: '/lien-he',
        ...over,
      }),
    }),
    env,
  );
  return { status: res.status, json: (await res.json()) as any };
}

describe('Quản trị Trang web & Cấu hình hiển thị công khai', () => {
  it('GET /api/site-config và /api/products.json trả cấu hình mặc định ban đầu', async () => {
    const cfgRes = await callWorker(new Request('https://test.local/api/site-config'), env);
    expect(cfgRes.status).toBe(200);
    const cfgJson = (await cfgRes.json()) as any;
    expect(cfgJson.ok).toBe(true);
    expect(cfgJson.config).toEqual(DEFAULT_SITE_CONFIG);

    const prodRes = await callWorker(new Request('https://test.local/api/products.json'), env);
    expect(prodRes.status).toBe(200);
    const prodJson = (await prodRes.json()) as any;
    expect(prodJson.freeship_threshold_vnd).toBe(DEFAULT_SITE_CONFIG.freeship_threshold_vnd);
    expect(prodJson.flat_shipping_fee_vnd).toBe(DEFAULT_SITE_CONFIG.flat_shipping_fee_vnd);
    expect(prodJson.site_config).toEqual(DEFAULT_SITE_CONFIG);
  });

  it('Phân quyền: STAFF và chưa đăng nhập bị chặn trên mọi endpoint /website/*', async () => {
    expect((await api(env, '/website/overview')).status).toBe(401);
    expect((await api(env, '/website/leads')).status).toBe(401);
    expect((await api(env, '/website/config')).status).toBe(401);

    expect((await api(env, '/website/overview', {}, staff)).status).toBe(403);
    expect((await api(env, '/website/leads', {}, staff)).status).toBe(403);
    expect((await api(env, '/website/config', {}, staff)).status).toBe(403);
    expect(
      (await api(env, '/website/config', { method: 'PUT', body: JSON.stringify(DEFAULT_SITE_CONFIG) }, staff)).status,
    ).toBe(403);
    expect((await api(env, '/website/leads/1', { method: 'PUT', body: JSON.stringify({ status: 'WON' }) }, staff)).status).toBe(
      403,
    );
    expect((await api(env, '/website/leads/1', { method: 'DELETE' }, staff)).status).toBe(403);
  });

  it('Quản lý khách liên hệ Web: nhận từ /api/leads, lọc, cập nhật trạng thái/ghi chú và xoá', async () => {
    expect((await submitPublicLead({ lead_type: 'CONTACT', contact_name: 'Chị Mai', phone: '0911111111' })).status).toBe(
      201,
    );
    expect(
      (
        await submitPublicLead({
          lead_type: 'B2B',
          contact_name: 'Anh Hùng Gara',
          company_name: 'Gara Hùng Vương',
          phone: '0922222222',
          volume_estimate: '20 can / tháng',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await submitPublicLead({
          lead_type: 'KOC',
          contact_name: 'Thảo TikTok',
          phone: '0933333333',
          social_link: 'https://tiktok.com/@thao.review',
        })
      ).status,
    ).toBe(201);

    const listRes = await api(env, '/website/leads', {}, admin);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as any;
    expect(listJson.data.total).toBe(3);
    expect(listJson.data.status_counts.NEW).toBe(3);
    expect(listJson.data.type_counts).toEqual({ CONTACT: 1, B2B: 1, KOC: 1 });

    const b2bRes = await api(env, '/website/leads?lead_type=B2B&q=Hùng%20Vương', {}, admin);
    const b2bJson = (await b2bRes.json()) as any;
    expect(b2bJson.data.items).toHaveLength(1);
    const b2bId = b2bJson.data.items[0].id as number;

    const updRes = await api(
      env,
      `/website/leads/${b2bId}`,
      { method: 'PUT', body: JSON.stringify({ status: 'QUOTED', admin_note: 'Đã gửi bảng giá sỉ 20L' }) },
      admin,
    );
    expect(updRes.status).toBe(200);
    const updJson = (await updRes.json()) as any;
    expect(updJson.data.status).toBe('QUOTED');
    expect(updJson.data.admin_note).toBe('Đã gửi bảng giá sỉ 20L');
    expect(updJson.data.updated_at).not.toBe('');

    const delRes = await api(env, `/website/leads/${b2bId}`, { method: 'DELETE' }, admin);
    expect(delRes.status).toBe(200);
    const afterDel = (await (await api(env, '/website/leads', {}, admin)).json()) as any;
    expect(afterDel.data.total).toBe(2);

    expect((await api(env, '/website/leads/99999', { method: 'DELETE' }, admin)).status).toBe(404);
    expect((await api(env, '/website/leads/abc', { method: 'DELETE' }, admin)).status).toBe(404);
  });

  it('Cấu hình hiển thị & vận chuyển đồng bộ tới /api/site-config, /api/products.json và tính phí ship POST /api/orders', async () => {
    const invalid = await api(
      env,
      '/website/config',
      { method: 'PUT', body: JSON.stringify({ ...DEFAULT_SITE_CONFIG, zalo_url: 'http://khong-bao-mat.vn' }) },
      admin,
    );
    expect(invalid.status).toBe(422);

    const updatedConfig = {
      ...DEFAULT_SITE_CONFIG,
      top_banner: 'Kho VKINNO mở cửa xuyên lễ — Giao nhanh 24h',
      notice_banner: 'Nhập VKINNO10 giảm 10% đơn đầu tiên',
      hotline_primary: '0909.888.777',
      working_hours: '07:30 – 18:00 (T2 – CN)',
      freeship_threshold_vnd: 300000,
      flat_shipping_fee_vnd: 35000,
    };

    const putRes = await api(
      env,
      '/website/config',
      { method: 'PUT', body: JSON.stringify(updatedConfig) },
      admin,
    );
    expect(putRes.status).toBe(200);

    const siteRes = await callWorker(new Request('https://test.local/api/site-config'), env);
    const siteJson = (await siteRes.json()) as any;
    expect(siteJson.config).toEqual(updatedConfig);

    const prodRes = await callWorker(new Request('https://test.local/api/products.json'), env);
    const prodJson = (await prodRes.json()) as any;
    expect(prodJson.freeship_threshold_vnd).toBe(300000);
    expect(prodJson.flat_shipping_fee_vnd).toBe(35000);
    expect(prodJson.site_config.notice_banner).toBe('Nhập VKINNO10 giảm 10% đơn đầu tiên');

    // 3 chai tẩy dầu mỡ (3 * 85.000 = 255.000): trước đây >= 199k nên freeship, nay < 300k phải tính phí ship mới 35.000
    const underRes = await callWorker(
      new Request('https://test.local/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.9.9.1' },
        body: JSON.stringify({
          du_an: 'chu-dong-vkinno',
          privacy_consent: true,
          customer_name: 'Chị Hương',
          customer_phone: '0944555666',
          shipping_address: '10 Cầu Giấy, Hà Nội',
          payment_method: 'COD',
          items: [{ sku: DG, quantity: 3 }],
        }),
      }),
      env,
    );
    expect(underRes.status).toBe(201);
    const underJson = (await underRes.json()) as any;
    expect(underJson.order.subtotal_vnd).toBe(255000);
    expect(underJson.order.shipping_fee_vnd).toBe(35000);
    expect(underJson.order.total_amount).toBe(290000);

    // 4 chai (340.000 >= 300.000): được freeship 0đ
    const overRes = await callWorker(
      new Request('https://test.local/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.9.9.2' },
        body: JSON.stringify({
          du_an: 'chu-dong-vkinno',
          privacy_consent: true,
          customer_name: 'Anh Minh',
          customer_phone: '0955666777',
          shipping_address: '20 Giải Phóng, Hà Nội',
          payment_method: 'COD',
          items: [{ sku: DG, quantity: 4 }],
        }),
      }),
      env,
    );
    expect(overRes.status).toBe(201);
    const overJson = (await overRes.json()) as any;
    expect(overJson.order.subtotal_vnd).toBe(340000);
    expect(overJson.order.shipping_fee_vnd).toBe(0);
    expect(overJson.order.total_amount).toBe(340000);

    const ovRes = await api(env, '/website/overview', {}, admin);
    expect(ovRes.status).toBe(200);
    const ovJson = (await ovRes.json()) as any;
    expect(ovJson.data.products.total).toBe(9);
    expect(ovJson.data.site_config.freeship_threshold_vnd).toBe(300000);
    expect(ovJson.data.pages.length).toBeGreaterThanOrEqual(10);
    expect(ovJson.data.endpoints.some((e: any) => e.path === '/api/site-config')).toBe(true);
  });

  it('Quản lý Banner & Khối hiển thị Trang chủ: lưu slide mới, ẩn/hiện section và chặn liên kết javascript:', async () => {
    const badSlide = await api(
      env,
      '/website/config',
      {
        method: 'PUT',
        body: JSON.stringify({
          ...DEFAULT_SITE_CONFIG,
          hero_slides: [{ ...DEFAULT_SITE_CONFIG.hero_slides[0], href: 'javascript:alert(1)' }],
        }),
      },
      admin,
    );
    expect(badSlide.status).toBe(422);

    const customSlides = [
      ...DEFAULT_SITE_CONFIG.hero_slides,
      {
        img: '/files/products/banner-promo.webp',
        alt: 'Khuyến mãi Solar Shield 5L',
        eyebrow: 'ƯU ĐÃI MỚI',
        title: 'Solar Shield Can 5L',
        sub: 'Vệ sinh tấm pin mặt trời chuyên dụng',
        href: '/san-pham',
        pos: 'object-center',
        is_active: true,
      },
    ];
    const nextCfg = {
      ...DEFAULT_SITE_CONFIG,
      hero_slides: customSlides,
      home_hero_intro: { ...DEFAULT_SITE_CONFIG.home_hero_intro, headline: 'Tiêu đề Trang Chủ Tuỳ Chỉnh' },
      home_sections: { ...DEFAULT_SITE_CONFIG.home_sections, show_blog_showcase: false },
    };
    const saveRes = await api(env, '/website/config', { method: 'PUT', body: JSON.stringify(nextCfg) }, admin);
    expect(saveRes.status).toBe(200);

    const pub = (await (await callWorker(new Request('https://test.local/api/site-config'), env)).json()) as any;
    expect(pub.config.hero_slides).toHaveLength(4);
    expect(pub.config.home_hero_intro.headline).toBe('Tiêu đề Trang Chủ Tuỳ Chỉnh');
    expect(pub.config.home_sections.show_blog_showcase).toBe(false);
  });
});
