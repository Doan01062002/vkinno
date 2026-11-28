import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { products } from '../src/data/products';
import { runBackup } from '../worker/admin/scheduled';
import { createDiskR2 } from '../scripts/r2-disk';
import { compressImageWithSharp, compositeProductWithSharp } from '../scripts/server';
import { api, callWorker, createUser, makeEnv } from './helpers';

describe('Lưu trữ đĩa VPS & nén ảnh tải lên', () => {
  const dirs: string[] = [];
  const makeDir = () => {
    const d = mkdtempSync(join(tmpdir(), 'vkinno-r2-'));
    dirs.push(d);
    return d;
  };

  afterEach(() => {
    while (dirs.length) {
      rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it('createDiskR2 hỗ trợ put/get/head/list/delete và chặn path traversal', async () => {
    const r2 = createDiskR2(makeDir());
    await r2.put('products/a.webp', new Uint8Array([1, 2, 3]), { httpMetadata: { contentType: 'image/webp' } });
    await r2.put('products/b.webp', new Uint8Array([4, 5]), { httpMetadata: { contentType: 'image/webp' } });
    await r2.put('backups/2026-11-28.json.gz', new Uint8Array([9, 8, 7]), {
      httpMetadata: { contentType: 'application/gzip' },
    });

    const head = await r2.head('products/a.webp');
    expect(head?.size).toBe(3);
    expect(head?.httpMetadata?.contentType).toBe('image/webp');

    const obj = await r2.get('products/a.webp');
    expect(new Uint8Array(await obj!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    const page1 = await r2.list({ prefix: 'products/', limit: 1 });
    expect(page1.objects.map((o) => o.key)).toEqual(['products/a.webp']);
    expect(page1.truncated).toBe(true);
    const page2 = await r2.list({
      prefix: 'products/',
      limit: 1,
      cursor: page1.truncated ? page1.cursor : undefined,
    });
    expect(page2.objects.map((o) => o.key)).toEqual(['products/b.webp']);
    expect(page2.truncated).toBe(false);

    expect(await r2.get('../etc/passwd')).toBeNull();
    await r2.delete('products/a.webp');
    expect(await r2.head('products/a.webp')).toBeNull();
  });

  it('compressImageWithSharp nén ảnh lớn về WebP nhẹ hơn rõ rệt và lưu lên đĩa qua API', async () => {
    const dir = makeDir();
    const env = await makeEnv({
      FILES: createDiskR2(dir),
      COMPRESS_IMAGE: compressImageWithSharp,
    });
    const admin = await createUser(env.DB, 'ADMIN');

    // Tạo ảnh PNG kích thước 1920x1200 (< 5 MB) để kiểm chứng vừa co về ≤1600px vừa nén WebP.
    const width = 1920;
    const height = 1200;
    const rawPixels = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 3;
        rawPixels[idx] = Math.floor((x * 255) / width);
        rawPixels[idx + 1] = Math.floor((y * 255) / height);
        rawPixels[idx + 2] = Math.floor(((x + y) * 127) / (width + height));
      }
    }
    const bigPng = await sharp(rawPixels, { raw: { width, height, channels: 3 } })
      .png({ compressionLevel: 6 })
      .toBuffer();

    const form = new FormData();
    form.set('file', new File([new Uint8Array(bigPng)], 'anh-lon.png', { type: 'image/png' }));

    const res = await api(env, '/uploads/image', { method: 'POST', body: form }, { id: admin.id });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      data: { key: string; url: string; size: number; original_size: number };
    };
    expect(body.ok).toBe(true);
    expect(body.data.key).toMatch(/^products\/[0-9a-f-]{36}\.webp$/);
    expect(body.data.size).toBeLessThan(body.data.original_size / 2);

    const served = await callWorker(new Request(`https://test.local${body.data.url}`), env);
    expect(served.status).toBe(200);
    expect(served.headers.get('Content-Type')).toBe('image/webp');
    const servedMeta = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
    expect(servedMeta.format).toBe('webp');
    expect(Math.max(servedMeta.width ?? 0, servedMeta.height ?? 0)).toBeLessThanOrEqual(1600);

    // Kiểm tra backup D1 cũng ghi được lên đĩa và không thể truy cập công khai qua /files/.
    const bkp = await runBackup(env);
    expect(bkp.key).toMatch(/^backups\/\d{4}-\d{2}-\d{2}\.json\.gz$/);
    expect(await env.FILES.head(bkp.key)).toBeTruthy();
    expect((await callWorker(new Request(`https://test.local/files/${bkp.key}`), env)).status).toBe(404);
  });

  it('compositeProductWithSharp lồng ảnh cutout sản phẩm VKINNO lên nền 1280×720', async () => {
    for (const p of products) {
      expect(existsSync(join(process.cwd(), 'public', 'images', 'cutouts', `${p.sku}.png`))).toBe(true);
    }
    const bg = await sharp({
      create: { width: 1024, height: 576, channels: 3, background: { r: 215, g: 225, b: 235 } },
    })
      .jpeg()
      .toBuffer();
    const out = await compositeProductWithSharp(new Uint8Array(bg), 'VK-BOSSMAN-DESCALER-500ML', 'right');
    expect(out).not.toBeNull();
    const meta = await sharp(Buffer.from(out!)).metadata();
    expect(meta.width).toBe(1280);
    expect(meta.height).toBe(720);
  });
});
