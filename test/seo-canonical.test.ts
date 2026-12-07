import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../worker/index';
import { callWorker, makeEnv, seedProducts } from './helpers';

const SHELL =
  '<!doctype html><html><head><title>__VK_TITLE__VKINNO</title><meta name="description" content="__VK_DESC__" /><link rel="canonical" href="https://vkinno.vn/__VK_CANONICAL__" /><meta property="og:image" content="https://vkinno.vn/__VK_IMAGE__" /><script type="application/ld+json">"__VK_SCHEMA__"</script></head><body><!--__VK_BODY__--></body></html>';

function mockAssets(): Fetcher {
  return {
    fetch: async (input: Request | string) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (url.pathname === '/vk-khung/san-pham-danh-sach/' || url.pathname === '/vk-khung/san-pham-chi-tiet/') {
        return new Response(SHELL, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (url.pathname === '/' || url.pathname === '/gioi-thieu' || url.pathname === '/bossman-creator/') {
        return new Response('<html><body>OK</body></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (url.pathname === '/google-verify.html') {
        return new Response('google-site-verification: test', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (url.pathname === '/quan-tri/') {
        return new Response('<html><body>ADMIN</body></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      return new Response('NOT FOUND', { status: 404 });
    },
  } as unknown as Fetcher;
}

describe('Chuẩn hoá URL không dấu gạch chéo cuối & canonical SEO', () => {
  let env: Env;

  beforeEach(async () => {
    env = await makeEnv({ ASSETS: mockAssets() });
    await seedProducts(env.DB);
  });

  it('chuyển hướng 301 các URL công khai thừa dấu / về bản chuẩn không dấu /', async () => {
    const cases = [
      ['https://vkinno.vn/san-pham/', 'https://vkinno.vn/san-pham'],
      ['https://vkinno.vn/san-pham/?quy-cach=5l', 'https://vkinno.vn/san-pham?quy-cach=5l'],
      ['https://vkinno.vn/gioi-thieu/', 'https://vkinno.vn/gioi-thieu'],
      ['https://vkinno.vn/cam-nang/', 'https://vkinno.vn/cam-nang'],
    ] as const;

    for (const [src, expected] of cases) {
      const res = await callWorker(new Request(src), env);
      expect(res.status).toBe(301);
      expect(res.headers.get('Location')).toBe(expected);
    }
  });

  it('không chuyển hướng trang chủ /, đường dẫn /vk-khung/* và /quan-tri/*', async () => {
    expect((await callWorker(new Request('https://vkinno.vn/'), env)).status).toBe(200);
    // /vk-khung/* bị chặn trực tiếp bằng 404 chứ không chuyển hướng 301
    expect((await callWorker(new Request('https://vkinno.vn/vk-khung/san-pham-danh-sach/'), env)).status).toBe(404);
    const adminRes = await callWorker(new Request('https://vkinno.vn/quan-tri/'), env);
    expect(adminRes.status).toBe(200);
    expect(adminRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('chuyển hướng 301 đuôi .html không tồn tại (vd /bossman-creator.html) nhưng giữ tệp .html thật', async () => {
    const htmlRedirect = await callWorker(new Request('https://vkinno.vn/bossman-creator.html'), env);
    expect(htmlRedirect.status).toBe(301);
    expect(htmlRedirect.headers.get('Location')).toBe('https://vkinno.vn/bossman-creator');

    const realHtml = await callWorker(new Request('https://vkinno.vn/google-verify.html'), env);
    expect(realHtml.status).toBe(200);
  });

  it('trang /san-pham gắn thẻ canonical không dấu / khớp sitemap-san-pham.xml', async () => {
    const html = await (await callWorker(new Request('https://vkinno.vn/san-pham'), env)).text();
    expect(html).toContain('<link rel="canonical" href="https://vkinno.vn/san-pham" />');
    expect(html).not.toContain('<link rel="canonical" href="https://vkinno.vn/san-pham/" />');
  });
});
