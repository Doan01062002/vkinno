import { beforeEach, describe, expect, it } from 'vitest';
import { products as STATIC_PRODUCTS } from '../src/data/products';
import type { Env } from '../worker/index';
import { DEFAULT_SITE_CONFIG } from '../worker/lib/site-config';
import { api, callWorker, createUser, makeEnv, seedProducts } from './helpers';

const SHELL =
  '<!doctype html><html><head><title>__VK_TITLE__VKINNO</title><meta name="description" content="__VK_DESC__" /><link rel="canonical" href="https://vkinno.vn/__VK_CANONICAL__" /><meta property="og:image" content="https://vkinno.vn/__VK_IMAGE__" /><script type="application/ld+json">"__VK_SCHEMA__"</script></head><body><!--__VK_BODY__--></body></html>';

function storefrontAssets(): Fetcher {
  return {
    fetch: async (input: Request | string) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (url.pathname === '/vk-khung/san-pham-danh-sach/' || url.pathname === '/vk-khung/san-pham-chi-tiet/') {
        return new Response(SHELL, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      return new Response('NOT FOUND', { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    },
  } as unknown as Fetcher;
}

const EXPECTED_SLUGS: Record<string, string> = {
  'VK-SOLAR-SHIELD-5L':
    'dung-dich-ve-sinh-tam-pin-mat-troi-solar-shield-dam-dac-giup-tang-hieu-suat-dien-tang-kem-binh-xit',
  'VK-BOTTLE-SPRAY-500ML': 'bo-chai-xit-500ml-phun-suong',
  'VK-CLEARWAY-GLASSPRO-5L':
    'nuoc-lau-kinh-lam-sach-cuc-sau-khong-de-lai-vet-mo-can-5l-tang-kem-binh-xit-clearway-glasspro',
  'VK-CLEARWAY-GLASSPRO-500ML':
    'nuoc-lau-kinh-clearway-glasspro-500ml-sach-nhanh-khong-vet-sang-bong-kinh-nha-van-phong',
  'VK-BOSSMAN-DESCALER-500ML':
    'chai-xit-tay-can-canxi-500ml-an-toan-cho-da-tay-dung-dich-tay-can-canxi-lam-sach-voi-sen-va-nha-tam',
  'VK-VISIONX-CLEAN-500ML':
    'chai-xit-tay-rua-vet-o-kinh-logo-o-to-va-mang-dau-kinh-xit-lam-sach-sau-tiet-kiem-visionx-clean',
  'VK-CLEARWAY-AUTO-5L':
    'nuoc-rua-kinh-o-to-chuyen-dung-clearway-chong-bam-nuoc-sach-sau-an-toan-voi-can-gat-va-be-mat-kinh',
  'VK-DEGREASER-500ML':
    'tay-dau-mo-da-nang-cao-cap-vkinno-500ml-chuyen-dung-cho-bep-tu-bep-hong-ngoai-an-toan-be-mat-bep',
  'VK-COMBO-BOSSMAN-VKINNO-500ML':
    'combo-chai-xit-tay-can-canxi-500ml-va-chai-tay-dau-mo-an-toan-da-tay-cong-thuc-moi-sach-vuot-troi---combobossmanvkinno-1782568108',
};

describe('Migration 0017 & Google Shopping feed / JSON-LD', () => {
  let env: Env;
  let admin: { id: number };

  beforeEach(async () => {
    env = await makeEnv({ ASSETS: storefrontAssets() });
    await seedProducts(env.DB);
    admin = await createUser(env.DB, 'ADMIN');
  });

  it('migration 0017 chuẩn hóa tên <= 70 ký tự, brand VKINNO, giữ nguyên slug và chuyển quà tặng vào short_description', async () => {
    const { results } = await env.DB.prepare(
      `SELECT p.sku, p.name, p.slug, m.brand, m.short_description, m.variant_label
       FROM products p
       LEFT JOIN product_web_meta m ON m.sku = p.sku
       ORDER BY p.product_id ASC`,
    ).all<{
      sku: string;
      name: string;
      slug: string;
      brand: string;
      short_description: string;
      variant_label: string;
    }>();

    expect(results).toHaveLength(9);
    for (const row of results) {
      const staticMatch = STATIC_PRODUCTS.find((p) => p.sku === row.sku);
      expect(staticMatch, row.sku).toBeDefined();
      expect(row.slug, row.sku).toBe(EXPECTED_SLUGS[row.sku]);
      expect(staticMatch?.slug, row.sku).toBe(EXPECTED_SLUGS[row.sku]);
      expect(row.name, row.sku).toBe(staticMatch?.name);
      expect(row.name, row.sku).toBe(row.name.normalize('NFC'));
      expect(row.name.length, row.name).toBeLessThanOrEqual(70);
      expect(row.name, row.sku).toMatch(/^VKINNO /);
      expect(row.name.toLowerCase(), row.sku).not.toMatch(/tặng|khuyến mãi|giảm giá|freeship/);
      expect(row.brand, row.sku).toBe('VKINNO');
      expect(staticMatch?.brand, row.sku).toBe('VKINNO');
    }

    const solar = results.find((r) => r.sku === 'VK-SOLAR-SHIELD-5L')!;
    const glass5l = results.find((r) => r.sku === 'VK-CLEARWAY-GLASSPRO-5L')!;
    expect(solar.short_description.toLowerCase()).toContain('bình xịt');
    expect(solar.short_description).toContain('500ml');
    expect(glass5l.short_description.toLowerCase()).toContain('bình xịt');
    expect(glass5l.short_description).toContain('500ml');
    expect(glass5l.variant_label).toBe('Can 5L');
  });

  it('GET /google-shopping.xml trả RSS 2.0 XML hợp lệ đủ thẻ g: và đồng bộ dữ liệu sống từ DB & site_config', async () => {
    const res = await callWorker(new Request('https://vkinno.vn/google-shopping.xml'), env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('application/xml');
    const xml = await res.text();

    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">');
    const itemMatches = xml.match(/<item>/g) ?? [];
    expect(itemMatches).toHaveLength(9);

    for (const tag of [
      'g:id',
      'g:title',
      'g:description',
      'g:link',
      'g:image_link',
      'g:availability',
      'g:price',
      'g:brand',
      'g:condition',
      'g:mpn',
      'g:identifier_exists',
      'g:google_product_category',
      'g:shipping',
    ]) {
      expect(xml).toContain(`<${tag}>`);
      expect(xml).toContain(`</${tag}>`);
    }

    expect(xml).toContain('<g:id>VK-SOLAR-SHIELD-5L</g:id>');
    expect(xml).toContain('<g:price>295000 VND</g:price>');
    expect(xml).toContain(`<g:price>${DEFAULT_SITE_CONFIG.flat_shipping_fee_vnd} VND</g:price>`);
    expect(xml).toContain('<g:brand>VKINNO</g:brand>');
    expect(xml).toContain('<g:condition>new</g:condition>');
    expect(xml).toContain('<g:mpn>VK-SOLAR-SHIELD-5L</g:mpn>');
    expect(xml).toContain('<g:gtin>8938520377024</g:gtin>');
    expect(xml).toContain('<g:identifier_exists>yes</g:identifier_exists>');
    expect(xml).toContain('<g:identifier_exists>no</g:identifier_exists>');

    const itemBlocks = xml.split('<item>').slice(1).map((block) => block.split('</item>')[0]);
    expect(itemBlocks).toHaveLength(9);
    for (const block of itemBlocks) {
      if (block.includes('<g:id>VK-SOLAR-SHIELD-5L</g:id>')) {
        expect(block).toContain('<g:mpn>VK-SOLAR-SHIELD-5L</g:mpn>');
        expect(block).toContain('<g:gtin>8938520377024</g:gtin>');
        expect(block).toContain('<g:identifier_exists>yes</g:identifier_exists>');
        expect(block).not.toContain('<g:identifier_exists>no</g:identifier_exists>');
      } else if (block.includes('<g:id>VK-CLEARWAY-GLASSPRO-500ML</g:id>')) {
        expect(block).toContain('<g:mpn>VK-CLEARWAY-GLASSPRO-500ML</g:mpn>');
        expect(block).toContain('<g:gtin>8938520377055</g:gtin>');
        expect(block).toContain('<g:identifier_exists>yes</g:identifier_exists>');
        expect(block).not.toContain('<g:identifier_exists>no</g:identifier_exists>');
      } else if (block.includes('<g:id>VK-CLEARWAY-AUTO-5L</g:id>')) {
        expect(block).toContain('<g:mpn>VK-CLEARWAY-AUTO-5L</g:mpn>');
        expect(block).toContain('<g:gtin>8938520377963</g:gtin>');
        expect(block).toContain('<g:identifier_exists>yes</g:identifier_exists>');
        expect(block).not.toContain('<g:identifier_exists>no</g:identifier_exists>');
      } else if (block.includes('<g:id>VK-BOSSMAN-DESCALER-500ML</g:id>')) {
        expect(block).toContain('<g:mpn>VK-BOSSMAN-DESCALER-500ML</g:mpn>');
        expect(block).toContain('<g:gtin>8938520377017</g:gtin>');
        expect(block).toContain('<g:identifier_exists>yes</g:identifier_exists>');
        expect(block).not.toContain('<g:identifier_exists>no</g:identifier_exists>');
      } else {
        expect(block).not.toContain('<g:gtin>');
        expect(block).toContain('<g:identifier_exists>no</g:identifier_exists>');
        expect(block).not.toContain('<g:identifier_exists>yes</g:identifier_exists>');
      }
    }

    expect(xml).toContain('<g:availability>in_stock</g:availability>');
    expect(xml).toContain('https://vkinno.vn/images/products/vk-solar-shield-5l.jpg');
    expect(xml).toContain('Tẩy dầu mỡ bếp từ &amp; hút mùi');
    expect(xml).toContain('Vehicles &amp; Parts &gt; Vehicle Parts &amp; Accessories');

    // HEAD request trả 200 rỗng body
    const headRes = await callWorker(new Request('https://vkinno.vn/google-shopping.xml', { method: 'HEAD' }), env);
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe('');

    // Cập nhật giá, hết hàng, ngừng bán 1 SP và cấu hình ship -> feed đồng bộ ngay
    await api(
      env,
      '/website/config',
      {
        method: 'PUT',
        body: JSON.stringify({
          ...DEFAULT_SITE_CONFIG,
          freeship_threshold_vnd: 250000,
          flat_shipping_fee_vnd: 32000,
        }),
      },
      admin,
    );
    await env.DB.prepare("UPDATE products SET price_vnd = 310000 WHERE sku = 'VK-SOLAR-SHIELD-5L'").run();
    await env.DB.prepare("UPDATE products SET stock_qty = 0, reserved_qty = 0 WHERE sku = 'VK-BOTTLE-SPRAY-500ML'").run();
    await env.DB.prepare("UPDATE products SET is_active = 0 WHERE sku = 'VK-VISIONX-CLEAN-500ML'").run();

    const updatedXml = await (await callWorker(new Request('https://vkinno.vn/google-shopping.xml'), env)).text();
    expect(updatedXml.match(/<item>/g) ?? []).toHaveLength(8);
    expect(updatedXml).not.toContain('<g:id>VK-VISIONX-CLEAN-500ML</g:id>');
    expect(updatedXml).toContain('<g:price>310000 VND</g:price>');
    // Solar Shield 310.000 >= freeship 250.000 -> shipping 0 VND; các SP khác -> 32.000 VND
    const solarBlock = updatedXml.split('<g:id>VK-SOLAR-SHIELD-5L</g:id>')[1].split('</item>')[0];
    expect(solarBlock).toContain('<g:price>0 VND</g:price>');
    const bottleBlock = updatedXml.split('<g:id>VK-BOTTLE-SPRAY-500ML</g:id>')[1].split('</item>')[0];
    expect(bottleBlock).toContain('<g:availability>out_of_stock</g:availability>');
    expect(bottleBlock).toContain('<g:price>32000 VND</g:price>');
  });

  it('JSON-LD Product trên /san-pham/:slug có mpn và shippingDetails lấy từ site_config', async () => {
    await api(
      env,
      '/website/config',
      {
        method: 'PUT',
        body: JSON.stringify({
          ...DEFAULT_SITE_CONFIG,
          freeship_threshold_vnd: 250000,
          flat_shipping_fee_vnd: 33000,
        }),
      },
      admin,
    );

    const html = await (
      await callWorker(
        new Request(`https://vkinno.vn/san-pham/${EXPECTED_SLUGS['VK-BOSSMAN-DESCALER-500ML']}`),
        env,
      )
    ).text();
    const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    const schema = JSON.parse(match![1]);
    expect(schema.mpn).toBe('VK-BOSSMAN-DESCALER-500ML');
    expect(schema.gtin13).toBe('8938520377017');
    expect(schema.brand?.name).toBe('VKINNO');
    expect(schema.offers?.shippingDetails).toEqual({
      '@type': 'OfferShippingDetails',
      shippingRate: {
        '@type': 'MonetaryAmount',
        value: 33000,
        currency: 'VND',
      },
      shippingDestination: {
        '@type': 'DefinedRegion',
        addressCountry: 'VN',
      },
    });

    const solarHtml = await (
      await callWorker(
        new Request(`https://vkinno.vn/san-pham/${EXPECTED_SLUGS['VK-SOLAR-SHIELD-5L']}`),
        env,
      )
    ).text();
    const solarMatch = solarHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(solarMatch).not.toBeNull();
    const solarSchema = JSON.parse(solarMatch![1]);
    expect(solarSchema.mpn).toBe('VK-SOLAR-SHIELD-5L');
    expect(solarSchema.gtin13).toBe('8938520377024');

    const clearwayHtml = await (
      await callWorker(
        new Request(
          'https://vkinno.vn/san-pham/nuoc-lau-kinh-clearway-glasspro-500ml-sach-nhanh-khong-vet-sang-bong-kinh-nha-van-phong',
        ),
        env,
      )
    ).text();
    const clearwayMatch = clearwayHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(clearwayMatch).not.toBeNull();
    const clearwaySchema = JSON.parse(clearwayMatch![1]);
    expect(clearwaySchema.mpn).toBe('VK-CLEARWAY-GLASSPRO-500ML');
    expect(clearwaySchema.gtin13).toBe('8938520377055');

    const clearwayAutoHtml = await (
      await callWorker(
        new Request(
          'https://vkinno.vn/san-pham/nuoc-rua-kinh-o-to-chuyen-dung-clearway-chong-bam-nuoc-sach-sau-an-toan-voi-can-gat-va-be-mat-kinh',
        ),
        env,
      )
    ).text();
    const clearwayAutoMatch = clearwayAutoHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(clearwayAutoMatch).not.toBeNull();
    const clearwayAutoSchema = JSON.parse(clearwayAutoMatch![1]);
    expect(clearwayAutoSchema.mpn).toBe('VK-CLEARWAY-AUTO-5L');
    expect(clearwayAutoSchema.gtin13).toBe('8938520377963');
  });

  it('sản phẩm NEXCLEAN500ML xuất đúng mã vạch 8938520377079 trên feed Google Shopping và JSON-LD', async () => {
    const slug = 'nexclean-500ml';
    await env.DB.prepare(
      `INSERT INTO products (
        sku, product_id, name, slug, price_vnd, listed_price_vnd, stock_qty, reserved_qty,
        unit, category, is_active, image_url, description
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        'NEXCLEAN500ML',
        9901,
        'VKINNO NexClean 500ml',
        slug,
        150000,
        180000,
        20,
        0,
        'chai',
        'Tẩy Rửa Gia Đình & Pin Mặt Trời',
        1,
        '/images/products/nexclean-500ml.jpg',
        'Dung dịch vệ sinh đa năng NexClean 500ml',
      )
      .run();

    const feedRes = await callWorker(new Request('https://vkinno.vn/google-shopping.xml'), env);
    expect(feedRes.status).toBe(200);
    const xml = await feedRes.text();
    const itemBlocks = xml.split('<item>').slice(1).map((block) => block.split('</item>')[0]);
    expect(itemBlocks).toHaveLength(10);

    const nexcleanBlock = itemBlocks.find((block) => block.includes('<g:id>NEXCLEAN500ML</g:id>'));
    expect(nexcleanBlock).toBeDefined();
    expect(nexcleanBlock).toContain('<g:mpn>NEXCLEAN500ML</g:mpn>');
    expect(nexcleanBlock).toContain('<g:gtin>8938520377079</g:gtin>');
    expect(nexcleanBlock).toContain('<g:identifier_exists>yes</g:identifier_exists>');
    expect(nexcleanBlock).not.toContain('<g:identifier_exists>no</g:identifier_exists>');

    const html = await (
      await callWorker(new Request(`https://vkinno.vn/san-pham/${slug}`), env)
    ).text();
    const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    const schema = JSON.parse(match![1]);
    expect(schema.mpn).toBe('NEXCLEAN500ML');
    expect(schema.gtin13).toBe('8938520377079');
  });

  it('GET /api/admin/website/overview khai báo /google-shopping.xml trong endpoints', async () => {
    const res = await api(env, '/website/overview', {}, admin);
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.data.endpoints.some((e: { path: string }) => e.path === '/google-shopping.xml')).toBe(true);
  });
});
