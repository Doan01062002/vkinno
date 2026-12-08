import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../worker/index';
import { formatVariantLabel, getVolumeBucket, sortVariants } from '../src/shared/variants';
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

describe('Phân loại sản phẩm theo dung tích / quy cách (Phương án 2)', () => {
  let env: Env;
  let admin: { id: number };

  beforeEach(async () => {
    env = await makeEnv({ ASSETS: storefrontAssets() });
    await seedProducts(env.DB);
    admin = await createUser(env.DB, 'ADMIN');
  });

  it('helper getVolumeBucket, formatVariantLabel và sortVariants xử lý đúng các quy cách', () => {
    expect(getVolumeBucket({ sku: 'A', volume_ml: 500, is_combo: 0 })).toBe('500ml');
    expect(getVolumeBucket({ sku: 'B', volume_ml: 5000, is_combo: 0 })).toBe('5l');
    expect(getVolumeBucket({ sku: 'C', volume_ml: 1000, is_combo: 1 })).toBe('combo');
    expect(getVolumeBucket({ sku: 'D', volume_ml: 2000, is_combo: 0 })).toBe('other');
    expect(getVolumeBucket({ sku: 'VK-X-5L', volume_ml: 0, unit: 'can' })).toBe('5l');

    expect(formatVariantLabel({ sku: 'A', volume_ml: 500 })).toBe('Chai 500ml');
    expect(formatVariantLabel({ sku: 'B', volume_ml: 5000 })).toBe('Can 5L');
    expect(formatVariantLabel({ sku: 'C', volume_ml: 1500 })).toBe('Can 1.5L');
    expect(formatVariantLabel({ sku: 'D', volume_ml: 5000, variant_label: 'Can 5L (Tặng bình xịt)' })).toBe('Can 5L (Tặng bình xịt)');
    expect(formatVariantLabel({ sku: 'E', is_combo: 1 })).toBe('Combo tiết kiệm');

    const sorted = sortVariants([
      { sku: 'C', volume_ml: 1000, is_combo: 1, price_vnd: 145000 },
      { sku: 'B', volume_ml: 5000, is_combo: 0, price_vnd: 155000 },
      { sku: 'A', volume_ml: 500, is_combo: 0, price_vnd: 45000 },
    ]);
    expect(sorted.map((s) => s.sku)).toEqual(['A', 'B', 'C']);
  });

  it('API Admin lưu variant_group/variant_label, /api/products.json trả về đủ, /san-pham lọc & PDP hiện nút chọn dung tích', async () => {
    // 1. Seed migration 0015 đã gán sẵn ClearWay 500ml & 5L chung nhóm CLEARWAY-GLASSPRO
    const publicJson = (await (await callWorker(new Request('https://vkinno.vn/api/products.json'), env)).json()) as any;
    const cw500 = publicJson.products.find((p: any) => p.sku === 'VK-CLEARWAY-GLASSPRO-500ML');
    const cw5l = publicJson.products.find((p: any) => p.sku === 'VK-CLEARWAY-GLASSPRO-5L');
    expect(cw500?.variant_group).toBe('CLEARWAY-GLASSPRO');
    expect(cw500?.variant_label).toBe('Chai 500ml');
    expect(cw5l?.variant_group).toBe('CLEARWAY-GLASSPRO');
    expect(cw5l?.variant_label).toBe('Can 5L (Tặng bình xịt)');

    // 2. Tạo SKU mới cùng nhóm qua Admin API -> tự liên kết ngay trên Web
    const createRes = await api(
      env,
      '/products',
      {
        method: 'POST',
        body: JSON.stringify({
          sku: 'VK-CLEARWAY-TEST-2L',
          name: 'Nước lau kính ClearWay GlassPro Can 2L',
          slug: 'nuoc-lau-kinh-clearway-glasspro-2l',
          price_vnd: 89000,
          listed_price_vnd: 115000,
          unit: 'can',
          category: 'Tẩy Rửa Gia Đình & Pin Mặt Trời',
          brand: 'ClearWay',
          volume_ml: 2000,
          variant_group: 'CLEARWAY-GLASSPRO',
          variant_label: 'Can 2L Tiết Kiệm',
          image_url: '/images/products/vk-clearway-glasspro-5l.jpg',
          is_active: 1,
          is_combo: 0,
        }),
      },
      admin,
    );
    expect(createRes.status).toBe(201);

    // 3. Trang danh sách /san-pham có bộ lọc QUY CÁCH / DUNG TÍCH & data-volume-bucket
    const listHtml = await (await callWorker(new Request('https://vkinno.vn/san-pham'), env)).text();
    expect(listHtml).toContain('QUY CÁCH / DUNG TÍCH');
    expect(listHtml).toContain('data-volume-bucket="500ml"');
    expect(listHtml).toContain('data-volume-bucket="5l"');
    expect(listHtml).toContain('data-volume-bucket="combo"');
    expect(listHtml).toContain('data-volume-bucket="other"');

    // 4. Trang chi tiết /san-pham/:slug hiển thị đủ 3 biến thể theo thứ tự 500ml -> 2L -> 5L
    const pdpHtml = await (
      await callWorker(
        new Request('https://vkinno.vn/san-pham/nuoc-lau-kinh-clearway-glasspro-500ml-sach-nhanh-khong-vet-sang-bong-kinh-nha-van-phong'),
        env,
      )
    ).text();
    expect(pdpHtml).toContain('data-variant-selector');
    expect(pdpHtml).toContain('data-variant-group="CLEARWAY-GLASSPRO"');
    expect(pdpHtml).toContain('Can 2L Tiết Kiệm');
    expect(pdpHtml).toContain('Can 5L (Tặng bình xịt)');
    expect(pdpHtml).toContain('href="/san-pham/nuoc-lau-kinh-clearway-glasspro-2l"');
    const idx500 = pdpHtml.indexOf('data-variant-sku="VK-CLEARWAY-GLASSPRO-500ML"');
    const idx2l = pdpHtml.indexOf('data-variant-sku="VK-CLEARWAY-TEST-2L"');
    const idx5l = pdpHtml.indexOf('data-variant-sku="VK-CLEARWAY-GLASSPRO-5L"');
    expect(idx500).toBeGreaterThan(-1);
    expect(idx2l).toBeGreaterThan(idx500);
    expect(idx5l).toBeGreaterThan(idx2l);

    // 5. Cập nhật xoá variant_group -> không còn thanh phân loại cho sản phẩm đứng riêng
    const updRes = await api(
      env,
      '/products/VK-CLEARWAY-TEST-2L',
      { method: 'PUT', body: JSON.stringify({ variant_group: '', variant_label: 'Can 2L Độc Lập' }) },
      admin,
    );
    expect(updRes.status).toBe(200);
    const invSearch = ((await (await api(env, '/inventory?q=Độc%20Lập', {}, admin)).json()) as any).data;
    expect(invSearch.items.some((i: any) => i.sku === 'VK-CLEARWAY-TEST-2L')).toBe(true);
    const pdp2lHtml = await (await callWorker(new Request('https://vkinno.vn/san-pham/nuoc-lau-kinh-clearway-glasspro-2l'), env)).text();
    expect(pdp2lHtml).not.toContain('data-variant-selector');
    expect(pdp2lHtml).toContain('Can 2L Độc Lập');
  });
});
