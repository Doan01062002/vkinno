import { beforeEach, describe, expect, it } from 'vitest';
import {
  detectVideoPlatform,
  extractYouTubeVideoId,
  getYouTubeThumbnailUrl,
  isSafeHttpsUrl,
  isSafeImageUrl,
  resolveVideoThumbnail,
} from '../src/shared/videos';
import type { Env } from '../worker/index';
import { applyMigrations, createTestD1 } from './d1-sqlite';
import { api, callWorker, createUser, makeEnv, seedProducts } from './helpers';

const DG = 'VK-DEGREASER-500ML';
const BM = 'VK-BOSSMAN-DESCALER-500ML';
const DG_SLUG =
  'tay-dau-mo-da-nang-cao-cap-vkinno-500ml-chuyen-dung-cho-bep-tu-bep-hong-ngoai-an-toan-be-mat-bep';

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

describe('Helper nhận diện nền tảng, validate URL và ảnh đại diện video', () => {
  it('chỉ chấp nhận URL https:// an toàn và ảnh đại diện hợp lệ', () => {
    expect(isSafeHttpsUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(isSafeHttpsUrl('https://vt.tiktok.com/ZS2abcd12/')).toBe(true);
    expect(isSafeHttpsUrl('https://vn.shp.ee/abc123')).toBe(true);
    expect(isSafeHttpsUrl('http://youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);
    expect(isSafeHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpsUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpsUrl('not-a-url')).toBe(false);

    expect(isSafeImageUrl('')).toBe(true);
    expect(isSafeImageUrl('/files/products/thumb-1.webp')).toBe(true);
    expect(isSafeImageUrl('/images/products/vk-degreaser-500ml.jpg')).toBe(true);
    expect(isSafeImageUrl('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')).toBe(true);
    expect(isSafeImageUrl('/files/../secrets')).toBe(false);
    expect(isSafeImageUrl('http://insecure.example/a.jpg')).toBe(false);
    expect(isSafeImageUrl('javascript:alert(1)')).toBe(false);
  });

  it('nhận diện đúng YouTube, TikTok, Shopee và nền tảng khác', () => {
    expect(detectVideoPlatform('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('YOUTUBE');
    expect(detectVideoPlatform('https://youtu.be/dQw4w9WgXcQ')).toBe('YOUTUBE');
    expect(detectVideoPlatform('https://youtube.com/shorts/AbCdEfGhIjK')).toBe('YOUTUBE');
    expect(detectVideoPlatform('https://www.tiktok.com/@vkinno/video/1234567890')).toBe('TIKTOK');
    expect(detectVideoPlatform('https://vt.tiktok.com/ZS2abcXYZ/')).toBe('TIKTOK');
    expect(detectVideoPlatform('https://shopee.vn/universal-link/video/123')).toBe('SHOPEE');
    expect(detectVideoPlatform('https://vn.shp.ee/xyz123')).toBe('SHOPEE');
    expect(detectVideoPlatform('https://vimeo.com/123456789')).toBe('OTHER');
  });

  it('tự trích xuất ID và ảnh bìa YouTube (không fetch URL ngoài)', () => {
    expect(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeVideoId('https://youtu.be/AbCdEfGhIjK')).toBe('AbCdEfGhIjK');
    expect(extractYouTubeVideoId('https://www.youtube.com/shorts/12345678901')).toBe('12345678901');
    expect(extractYouTubeVideoId('https://www.youtube.com/embed/abc_def-123')).toBe('abc_def-123');
    expect(extractYouTubeVideoId('https://www.youtube.com/watch?v=invalid')).toBeNull();
    expect(extractYouTubeVideoId('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();

    expect(getYouTubeThumbnailUrl('https://youtu.be/dQw4w9WgXcQ')).toBe(
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    );
    expect(getYouTubeThumbnailUrl('https://www.tiktok.com/@vkinno/video/123')).toBe('');

    expect(
      resolveVideoThumbnail({
        video_url: 'https://youtu.be/dQw4w9WgXcQ',
        thumbnail_url: '/files/products/custom.webp',
        product_image_url: '/images/products/p.jpg',
      }),
    ).toBe('/files/products/custom.webp');

    expect(
      resolveVideoThumbnail({
        video_url: 'https://youtu.be/dQw4w9WgXcQ',
        thumbnail_url: '',
        product_image_url: '/images/products/p.jpg',
      }),
    ).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');

    expect(
      resolveVideoThumbnail({
        video_url: 'https://www.tiktok.com/@vkinno/video/123',
        thumbnail_url: '',
        product_image_url: '/images/products/p.jpg',
      }),
    ).toBe('/images/products/p.jpg');
  });
});

describe('Migration 0018 tutorial_videos', () => {
  it('áp dụng sạch trên DB mới và chặn giá trị platform/is_active không hợp lệ', async () => {
    const db = createTestD1();
    await applyMigrations(db);

    await db
      .prepare(
        `INSERT INTO tutorial_videos (title, platform, video_url, is_active)
         VALUES ('Video test', 'YOUTUBE', 'https://youtu.be/dQw4w9WgXcQ', 1)`,
      )
      .run();

    await expect(
      db
        .prepare(
          `INSERT INTO tutorial_videos (title, platform, video_url)
           VALUES ('Sai nền tảng', 'FACEBOOK', 'https://example.com')`,
        )
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/);

    await expect(
      db
        .prepare(
          `INSERT INTO tutorial_videos (title, platform, video_url, is_active)
           VALUES ('Sai cờ', 'TIKTOK', 'https://tiktok.com/@a', 2)`,
        )
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/);

    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  });
});

describe('API Video hướng dẫn (Admin CRUD, RBAC, Audit, Public & Trang sản phẩm)', () => {
  let env: Env;
  let admin: { id: number };
  let staff: { id: number };

  beforeEach(async () => {
    env = await makeEnv({ ASSETS: storefrontAssets() });
    await seedProducts(env.DB);
    admin = await createUser(env.DB, 'ADMIN');
    staff = await createUser(env.DB, 'STAFF');
  });

  it('kiểm soát quyền website, validate URL https://, CRUD, tự lấy ảnh YouTube và ghi audit log', async () => {
    expect((await api(env, '/videos')).status).toBe(401);
    expect((await api(env, '/videos', {}, staff)).status).toBe(403);

    // Chặn http:// và javascript:
    expect(
      (
        await api(
          env,
          '/videos',
          {
            method: 'POST',
            body: JSON.stringify({
              title: 'Link không an toàn',
              video_url: 'javascript:alert(1)',
            }),
          },
          admin,
        )
      ).status,
    ).toBe(422);

    expect(
      (
        await api(
          env,
          '/videos',
          {
            method: 'POST',
            body: JSON.stringify({
              title: 'Link http cũ',
              video_url: 'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
            }),
          },
          admin,
        )
      ).status,
    ).toBe(422);

    // Chặn SKU không tồn tại
    expect(
      (
        await api(
          env,
          '/videos',
          {
            method: 'POST',
            body: JSON.stringify({
              title: 'Gắn SKU sai',
              video_url: 'https://youtu.be/dQw4w9WgXcQ',
              product_sku: 'KHONG-TON-TAI',
            }),
          },
          admin,
        )
      ).status,
    ).toBe(422);

    // Tạo video YouTube không nhập thumbnail -> tự nhận diện YOUTUBE + ảnh i.ytimg.com
    const createYt = await api(
      env,
      '/videos',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Hướng dẫn tẩy dầu mỡ bếp từ',
          description: 'Xịt bọt và lau sạch sau 10 phút',
          video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          product_sku: DG,
          sort_order: 2,
        }),
      },
      admin,
    );
    expect(createYt.status).toBe(201);
    const yt = ((await createYt.json()) as any).data;
    expect(yt.platform).toBe('YOUTUBE');
    expect(yt.thumbnail_url).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
    expect(yt.resolved_thumbnail_url).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
    expect(yt.product_slug).toBe(DG_SLUG);

    // Tạo video TikTok không có thumbnail riêng -> công khai fallback sang ảnh sản phẩm
    const createTk = await api(
      env,
      '/videos',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Mẹo tẩy cặn canxi nhanh gọn',
          video_url: 'https://www.tiktok.com/@vkinno/video/7400000000',
          product_sku: BM,
          sort_order: 1,
        }),
      },
      admin,
    );
    expect(createTk.status).toBe(201);
    const tk = ((await createTk.json()) as any).data;
    expect(tk.platform).toBe('TIKTOK');
    expect(tk.thumbnail_url).toBe('');
    expect(tk.resolved_thumbnail_url).toBe(tk.product_image_url);
    expect(tk.resolved_thumbnail_url.length).toBeGreaterThan(0);

    // Tạo video Shopee đang ẩn -> không xuất hiện ở GET /api/videos
    const createSp = await api(
      env,
      '/videos',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Review trên Shopee Video',
          video_url: 'https://vn.shp.ee/testvideo',
          thumbnail_url: '/files/products/shopee-cover.webp',
          is_active: 0,
        }),
      },
      admin,
    );
    expect(createSp.status).toBe(201);
    const sp = ((await createSp.json()) as any).data;
    expect(sp.platform).toBe('SHOPEE');

    // Public API chỉ trả video đang bật, xếp theo sort_order tăng dần
    const pubRes = await callWorker(new Request('https://test.local/api/videos'), env);
    expect(pubRes.status).toBe(200);
    const pubJson = (await pubRes.json()) as any;
    expect(pubJson.ok).toBe(true);
    expect(pubJson.videos).toHaveLength(2);
    expect(pubJson.videos[0].id).toBe(tk.id);
    expect(pubJson.videos[1].id).toBe(yt.id);
    expect(pubJson.videos[0].thumbnail_url).toBe(tk.product_image_url);

    // Lọc theo SKU & nền tảng
    const skuJson = (await (await callWorker(new Request(`https://test.local/api/videos?sku=${DG}`), env)).json()) as any;
    expect(skuJson.videos).toHaveLength(1);
    expect(skuJson.videos[0].id).toBe(yt.id);

    const platJson = (
      await (await callWorker(new Request('https://test.local/api/videos?platform=TIKTOK'), env)).json()
    ) as any;
    expect(platJson.videos).toHaveLength(1);
    expect(platJson.videos[0].id).toBe(tk.id);

    // PDP /san-pham/:slug hiển thị thẻ video hướng dẫn liên quan
    const pdpHtml = await (await callWorker(new Request(`https://vkinno.vn/san-pham/${DG_SLUG}`), env)).text();
    expect(pdpHtml).toContain('data-product-tutorial-videos');
    expect(pdpHtml).toContain('Hướng dẫn tẩy dầu mỡ bếp từ');
    expect(pdpHtml).toContain('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
    expect(pdpHtml).toContain('target="_blank" rel="noopener noreferrer"');

    // Cập nhật link YouTube khác -> tự làm mới ảnh bìa YouTube tự động
    const updRes = await api(
      env,
      `/videos/${yt.id}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          video_url: 'https://youtu.be/AbCdEfGhIjK',
        }),
      },
      admin,
    );
    expect(updRes.status).toBe(200);
    const updated = ((await updRes.json()) as any).data;
    expect(updated.thumbnail_url).toBe('https://i.ytimg.com/vi/AbCdEfGhIjK/hqdefault.jpg');

    // STOREFRONT_PAGES trong /website/overview có /video-huong-dan
    const ovJson = (await (await api(env, '/website/overview', {}, admin)).json()) as any;
    expect(ovJson.data.pages.some((p: any) => p.path === '/video-huong-dan')).toBe(true);

    // Xoá video Shopee
    expect((await api(env, `/videos/${sp.id}`, { method: 'DELETE' }, admin)).status).toBe(200);

    // Audit log đã ghi create/update/delete
    const logs = (
      await env.DB.prepare(
        "SELECT action FROM audit_logs WHERE action IN ('video.create', 'video.update', 'video.delete')",
      ).all<{ action: string }>()
    ).results.map((r) => r.action);
    expect(logs).toContain('video.create');
    expect(logs).toContain('video.update');
    expect(logs).toContain('video.delete');
  });
});
