import { afterEach, describe, expect, it, vi } from 'vitest';
import { products } from '../src/data/products';
import { cleanScenePrompt, maybeRetryFailedBlogCron, pickSafeSlug, runBlogDaily, runBlogGeneration, vnToday } from '../worker/blog/generate';
import { addHeadingIds, countWords, labelTableCells, sanitizeArticleHtml, slugify } from '../worker/blog/html';
import { checkQuality } from '../worker/blog/quality';
import { fillShell, postSchema, renderRobots } from '../worker/blog/render';
import { api, callWorker, createUser, makeEnv } from './helpers';
import type { Env } from '../worker/index';

const SHELL =
  '<!doctype html><html><head><link rel="canonical" href="https://vkinno.vn/__VK_CANONICAL__" />' +
  '<title>__VK_TITLE__VKINNO</title><meta property="og:title" content="__VK_TITLE__VKINNO" />' +
  '<meta name="description" content="__VK_DESC__" /><meta name="robots" content="index, follow" />' +
  '<meta property="og:image" content="https://vkinno.vn/__VK_IMAGE__" />' +
  '<script type="application/ld+json">"__VK_SCHEMA__"</script></head><body><main><!--__VK_BODY__--></main></body></html>';

const SEED_SLUG = 'huong-dan-ve-sinh-pin-mat-troi-tang-hieu-suat-phat-dien';
const PRODUCT = products.find((p) => p.sku === 'VK-VISIONX-CLEAN-500ML')!;

function assets(): Fetcher {
  return {
    fetch: async (input: Request | string) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (url.pathname.startsWith('/vk-khung/')) return new Response(SHELL, { headers: { 'Content-Type': 'text/html' } });
      return new Response('TRANG-404', { status: 404, headers: { 'Content-Type': 'text/html' } });
    },
  } as unknown as Fetcher;
}

async function blogEnv(overrides: Partial<Env> = {}): Promise<Env> {
  return makeEnv({ ASSETS: assets(), ...overrides });
}

const get = (env: Env, path: string, host = 'vkinno.vn', headers: Record<string, string> = {}) =>
  callWorker(new Request(`https://${host}${path}`, { headers }), env);

function schemaOf(html: string): Record<string, unknown>[] {
  const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  return JSON.parse(m![1]);
}

/** Bài mẫu Gemini trả về: đủ dài, 4 H2, có link sản phẩm thật và bám sát từ khoá chính. */
function article(overrides: Record<string, unknown> = {}) {
  const para = '<p>Bạn nên lau kính lái bằng khăn microfiber sạch, làm từng vùng nhỏ và kiểm tra lại dưới ánh đèn để chắc chắn không còn vệt dầu bám trên bề mặt.</p>';
  const section = (h: string) => `<h2>${h}</h2>${para.repeat(14)}`;
  return {
    title: 'Tẩy màng dầu kính lái ô tô tại nhà an toàn',
    seo_title: 'Tẩy màng dầu kính lái ô tô tại nhà',
    slug: 'tay-mang-dau-kinh-lai-o-to',
    meta_description:
      'Cách tẩy màng dầu kính lái ô tô tại nhà: nhận biết màng dầu, chuẩn bị dụng cụ, quy trình từng bước và lỗi thường gặp. Xem hướng dẫn chi tiết.',
    summary: 'Màng dầu làm kính lái lóa khi mưa đêm. Đây là cách nhận biết và tẩy sạch an toàn tại nhà.',
    primary_keyword: 'tẩy màng dầu kính lái ô tô',
    secondary_keywords: ['màng dầu kính ô tô'],
    content_html:
      `<p>Hướng dẫn tẩy màng dầu kính lái ô tô tại nhà an toàn giúp kính sạch trong, hết lóa khi lái xe mưa đêm. ${para.slice(3)}` +
      `${section('Màng dầu kính lái là gì')}${section('Chuẩn bị dụng cụ')}${section('Quy trình tẩy màng dầu kính lái ô tô từng bước')}` +
      `<h2>Khi nào dùng sản phẩm chuyên dụng</h2><p>Bạn có thể dùng <a href="/san-pham/${PRODUCT.slug}">VisionX Clean</a> để tẩy màng dầu kính lái ô tô theo hướng dẫn của nhà sản xuất.</p>` +
      `<p>Xem nguồn <a href="https://example.com/bia">ở đây</a>.</p><script>alert(1)</script>`,
    faq: [
      { q: 'Màng dầu kính lái do đâu?', a: 'Do khói xe, sáp rửa xe và bụi dầu bám lâu ngày.' },
      { q: 'Có dùng kem đánh răng được không?', a: 'Không nên vì có hạt mài dễ làm xước kính.' },
      { q: 'Bao lâu nên tẩy một lần?', a: 'Khi thấy kính lóa lúc mưa đêm hoặc gạt mưa để lại vệt.' },
    ],
    image_alt: 'Tẩy màng dầu kính lái ô tô',
    related_skus: ['VK-VISIONX-CLEAN-500ML', 'KHONG-CO'],
    ...overrides,
  };
}

function geminiOk(body: unknown, finishReason = 'STOP') {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] }, finishReason }],
      usageMetadata: { promptTokenCount: 9000, candidatesTokenCount: 5000, thoughtsTokenCount: 800 },
      modelVersion: 'gemini-3.8-flash',
    }),
    { headers: { 'Content-Type': 'application/json' } },
  );
}

/** Stub fetch: Gemini theo `handler`, Telegram ghi lại tin. */
function stubFetch(handler: (body: Record<string, unknown>, url: string) => Response) {
  const telegram: string[] = [];
  const gemini: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('api.telegram.org')) {
      telegram.push(JSON.parse(String(init?.body)).text);
      return new Response('{}');
    }
    if (url.includes('generativelanguage.googleapis.com')) {
      const body = JSON.parse(String(init?.body));
      gemini.push({ url, body, key: new Headers(init?.headers).get('x-goog-api-key') });
      return handler(body, url);
    }
    throw new Error(`fetch ngoài dự kiến: ${url}`);
  });
  return { telegram, gemini };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('lọc HTML bài viết', () => {
  it('bỏ script/thuộc tính lạ, đổi b→strong, link ngoài có nofollow, bỏ javascript:', () => {
    const out = sanitizeArticleHtml(
      '<h1 class="x">Tiêu đề</h1><p style="color:red" onclick="x()">Chữ <b>đậm</b><br>xuống</p>' +
        '<script>alert(1)</script><a href="javascript:alert(1)">xấu</a><a href="https://vkinno.vn/san-pham/a">nội</a>' +
        '<a href="https://example.com">ngoài</a><img src=x onerror=alert(1)><p>chưa đóng',
    );
    expect(out).toBe(
      '<h2>Tiêu đề</h2><p>Chữ <strong>đậm</strong> xuống</p>xấu<a href="/san-pham/a">nội</a>' +
        '<a href="https://example.com/" rel="nofollow noopener" target="_blank">ngoài</a><p>chưa đóng</p>',
    );
  });

  it('escape ký tự < > lẻ trong văn bản', () => {
    expect(sanitizeArticleHtml('<p>pH < 7 & > 5</p>')).toBe('<p>pH &lt; 7 &amp; &gt; 5</p>');
  });

  it('đếm chữ, slug không dấu, id cho H2, nhãn cột bảng', () => {
    expect(countWords('<p>Tẩy cặn <strong>canxi</strong></p>')).toBe(3);
    expect(slugify('Tẩy cặn canxi Đồng hồ!')).toBe('tay-can-canxi-dong-ho');
    const { html, toc } = addHeadingIds('<h2>Bước 1</h2><h2>Bước 1</h2>');
    expect(toc.map((t) => t.id)).toEqual(['buoc-1', 'buoc-1-2']);
    expect(html).toContain('<h2 id="buoc-1-2">');
    expect(labelTableCells('<table><thead><tr><th>Cách</th><th>Rủi ro</th></tr></thead><tbody><tr><td>Giấm</td><td>Mùi</td></tr></tbody></table>')).toBe(
      '<table class="vk-table"><thead><tr><th>Cách</th><th>Rủi ro</th></tr></thead><tbody><tr><td data-label="Cách">Giấm</td><td data-label="Rủi ro">Mùi</td></tr></tbody></table>',
    );
  });
});

describe('kiểm chất lượng', () => {
  it('bài đạt không có lỗi chặn; cụm từ tuyệt đối bị chặn', () => {
    const a = article();
    const ok = checkQuality({ ...a, content_html: sanitizeArticleHtml(a.content_html) });
    expect(ok.blocking).toEqual([]);
    expect(ok.wordCount).toBeGreaterThanOrEqual(900);
    const bad = checkQuality({ ...a, content_html: '<p>Sản phẩm tốt nhất, sạch 100%.</p>', faq: [] });
    expect(bad.blocking.join(' ')).toMatch(/quá ngắn/);
    expect(bad.blocking.join(' ')).toMatch(/"100%"/);
    expect(bad.blocking.join(' ')).toMatch(/"tốt nhất"/);
    expect(bad.blocking.join(' ')).toMatch(/FAQ/);
  });
});

describe('trang công khai cẩm nang', () => {
  it('trang bài: điền khung, canonical, title ngắn, JSON-LD BlogPosting + FAQPage', async () => {
    const env = await blogEnv();
    const res = await get(env, `/cam-nang/${SEED_SLUG}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('__VK_');
    expect(html).toContain(`<link rel="canonical" href="https://vkinno.vn/cam-nang/${SEED_SLUG}" />`);
    expect(html).toMatch(/<title>[^<]+ \| VKINNO<\/title>/);
    expect(html).toContain('<h1>');
    expect(html).toContain('class="vk-toc"');
    const types = schemaOf(html).map((s) => s['@type']);
    expect(types).toEqual(['BlogPosting', 'BreadcrumbList', 'FAQPage']);
    expect(html).toContain('og:image" content="https://vkinno.vn/images/products/vk-solar-shield-5l.jpg"');
    // Có dấu "/" cuối chuyển hướng 301 về URL canonical không có "/"
    const trailingRes = await get(env, `/cam-nang/${SEED_SLUG}/`);
    expect(trailingRes.status).toBe(301);
    expect(trailingRes.headers.get('Location')).toBe(`https://vkinno.vn/cam-nang/${SEED_SLUG}`);
  });

  it('escape tiêu đề có ký tự HTML', async () => {
    const env = await blogEnv();
    await env.DB.prepare("UPDATE blog_posts SET title = 'A <b>&</b> \"B\"', seo_title = '' WHERE slug = ?").bind(SEED_SLUG).run();
    const html = await (await get(env, `/cam-nang/${SEED_SLUG}`)).text();
    expect(html).toContain('<h1>A &lt;b&gt;&amp;&lt;/b&gt; &quot;B&quot;</h1>');
    expect(html).not.toContain('<b>&</b>');
  });

  it('slug lạ, bài nháp, /vk-khung trả 404; POST bị từ chối', async () => {
    const env = await blogEnv();
    expect((await get(env, '/cam-nang/khong-co')).status).toBe(404);
    expect((await get(env, '/cam-nang/CHU-HOA')).status).toBe(404);
    expect((await get(env, '/cam-nang/a/b')).status).toBe(404);
    expect((await get(env, '/vk-khung/bai-viet/')).status).toBe(404);
    await env.DB.prepare("UPDATE blog_posts SET status = 'review' WHERE slug = ?").bind(SEED_SLUG).run();
    expect((await get(env, `/cam-nang/${SEED_SLUG}`)).status).toBe(404);
    expect((await get(env, `/cam-nang/${SEED_SLUG}?xem-truoc=1`)).status).toBe(404);
    const post = await callWorker(new Request('https://vkinno.vn/cam-nang', { method: 'POST' }), env);
    expect(post.status).toBe(405);
  });

  it('xem trước bài chưa đăng khi đã đăng nhập: noindex, không cache', async () => {
    const env = await blogEnv();
    await env.DB.prepare("UPDATE blog_posts SET status = 'review' WHERE slug = ?").bind(SEED_SLUG).run();
    const admin = await createUser(env.DB, 'ADMIN');
    const { signSession } = await import('../worker/admin/auth');
    const cookie = `vk_admin=${await signSession(admin.id, env.ADMIN_SESSION_SECRET as string)}`;
    const prev = await get(env, `/cam-nang/${SEED_SLUG}?xem-truoc=1`, 'vkinno.vn', { Cookie: cookie });
    expect(prev.status).toBe(200);
    expect(prev.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(prev.headers.get('Cache-Control')).toBe('no-store');
    const html = await prev.text();
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).toContain('Bản xem trước');
  });

  it('danh sách: 3 bài gốc, JSON-LD Blog; phân trang 6 bài/trang và trang vượt quá trả 404', async () => {
    const env = await blogEnv();
    const html = await (await get(env, '/cam-nang')).text();
    expect(html.match(/class="vk-post-card /g)?.length).toBe(3);
    expect(html).toContain('<link rel="canonical" href="https://vkinno.vn/cam-nang" />');
    expect(schemaOf(html)).toMatchObject({ '@type': 'Blog' });
    expect((await get(env, '/cam-nang?trang=2')).status).toBe(404);

    // Khi có 7 bài (PAGE_SIZE = 6): trang 1 hiện 6 bài + nút sang trang 2; trang 2 hiện 1 bài; trang 3 trả 404
    for (let i = 1; i <= 4; i += 1) {
      await env.DB.prepare(
        "INSERT INTO blog_posts (slug, title, seo_title, meta_description, summary, content_html, status, origin, word_count, published_at) VALUES (?, ?, ?, '', '', '<p>a</p>', 'published', 'manual', 100, datetime('now'))",
      )
        .bind(`bai-phan-trang-${i}`, `Bài phân trang ${i}`, `Bài phân trang ${i}`)
        .run();
    }
    const p1Html = await (await get(env, '/cam-nang')).text();
    expect(p1Html.match(/class="vk-post-card /g)?.length).toBe(6);
    expect(p1Html).toContain('href="/cam-nang?trang=2"');
    const p2Res = await get(env, '/cam-nang?trang=2');
    expect(p2Res.status).toBe(200);
    const p2Html = await p2Res.text();
    expect(p2Html.match(/class="vk-post-card /g)?.length).toBe(1);
    expect(p2Html).toContain('<link rel="canonical" href="https://vkinno.vn/cam-nang?trang=2" />');
    expect((await get(env, '/cam-nang?trang=3')).status).toBe(404);
  });

  it('sitemap cẩm nang và robots theo host', async () => {
    const env = await blogEnv();
    const xml = await (await get(env, '/sitemap-cam-nang.xml')).text();
    expect(xml.match(/<url>/g)?.length).toBe(4);
    expect(xml).toContain(`<loc>https://vkinno.vn/cam-nang/${SEED_SLUG}</loc>`);
    expect(await (await get(env, '/robots.txt', 'vkinno-web-staging.vkinno.workers.dev')).text()).toBe('User-agent: *\nDisallow: /\n');
    const prod = await (await get(env, '/robots.txt')).text();
    expect(prod).toContain('Sitemap: https://vkinno.vn/sitemap-cam-nang.xml');
    expect(renderRobots('vkinno.vn')).toContain('Disallow: /quan-tri');
  });

  it('fillShell thay đủ chỗ giữ và ảnh ngoài giữ nguyên URL', () => {
    const html = fillShell(SHELL, {
      title: 'Bài VKINNO',
      description: 'Mô tả',
      canonical: 'https://vkinno.vn/cam-nang/x',
      image: 'https://cdn.example.com/a.jpg',
      schema: { a: '</script>' },
      body: '<p>Thân</p>',
    });
    expect(html).toContain('<title>Bài VKINNO</title>');
    expect(html).toContain('content="https://cdn.example.com/a.jpg"');
    expect(html).toContain('{"a":"\\u003c/script\\u003e"}');
    expect(html).toContain('<main><p>Thân</p></main>');
  });
});

describe('tự viết bài bằng Gemini', () => {
  it('cron: lấy chủ đề ưu tiên nhất, lưu "chờ duyệt", bỏ link ngoài và script, báo Telegram', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'khoa-test', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: 'c' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.image_enabled', '0')").run();
    const { telegram, gemini } = stubFetch(() => geminiOk(article()));
    const r = await runBlogDaily(env);
    expect(r.status).toBe('ok');
    expect(r.post_status).toBe('review');
    expect(gemini).toHaveLength(1);
    expect(gemini[0].key).toBe('khoa-test');
    expect(String(gemini[0].url)).toContain('/models/gemini-3.8-flash:generateContent');
    const body = gemini[0].body as { generationConfig: Record<string, unknown>; contents: { parts: { text: string }[] }[] };
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.contents[0].parts[0].text).toContain('TỪ KHOÁ CHÍNH: tẩy màng dầu kính lái ô tô');
    const post = await env.DB.prepare('SELECT * FROM blog_posts WHERE id = ?').bind(r.post_id).first<Record<string, unknown>>();
    expect(post).toMatchObject({ status: 'review', origin: 'ai', slug: 'tay-mang-dau-kinh-lai-o-to', published_at: null });
    expect(String(post!.content_html)).not.toContain('<script');
    expect(String(post!.content_html)).not.toContain('example.com');
    expect(JSON.parse(String(post!.related_skus_json))).toEqual(['VK-VISIONX-CLEAN-500ML']);
    const topic = await env.DB.prepare('SELECT status, post_id FROM blog_topics WHERE id = ?').bind(r.topic_id).first();
    expect(topic).toEqual({ status: 'used', post_id: r.post_id });
    expect(telegram[0]).toContain('chờ duyệt');
    // Bài chờ duyệt chưa lên web
    expect((await get(env, '/cam-nang/tay-mang-dau-kinh-lai-o-to')).status).toBe(404);
    // Cùng ngày chạy lại: bỏ qua, không gọi Gemini nữa
    expect((await runBlogDaily(env)).status).toBe('skipped');
    expect(gemini).toHaveLength(1);
  });

  it('bật tự đăng: bài đạt lên web ngay, có ghi chú AI', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'k' });
    await env.DB.prepare("UPDATE app_settings SET value = '1' WHERE key = 'blog.auto_publish'").run();
    stubFetch(() => geminiOk(article()));
    const r = await runBlogDaily(env);
    expect(r.post_status).toBe('published');
    const html = await (await get(env, '/cam-nang/tay-mang-dau-kinh-lai-o-to')).text();
    expect(html).toContain('sự hỗ trợ của công cụ AI');
    expect(await (await get(env, '/sitemap-cam-nang.xml')).text()).toContain('tay-mang-dau-kinh-lai-o-to');
  });

  it('bài không đạt (cụm từ tuyệt đối) thành bản nháp, kể cả khi bật tự đăng', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'k' });
    await env.DB.prepare("UPDATE app_settings SET value = '1' WHERE key = 'blog.auto_publish'").run();
    stubFetch(() => geminiOk(article({ summary: 'Sản phẩm tốt nhất thị trường cho kính ô tô.' })));
    const r = await runBlogDaily(env);
    expect(r.status).toBe('rejected');
    const post = await env.DB.prepare('SELECT status, quality_notes FROM blog_posts WHERE id = ?').bind(r.post_id).first<{ status: string; quality_notes: string }>();
    expect(post!.status).toBe('draft');
    expect(post!.quality_notes).toContain('CHẶN');
  });

  it('API từ chối thinkingConfig thì gửi lại không có trường đó', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'k' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.image_enabled', '0')").run();
    const { gemini } = stubFetch((body) =>
      (body.generationConfig as Record<string, unknown>).thinkingConfig
        ? new Response(JSON.stringify({ error: { message: 'Unknown name "thinkingConfig"' } }), { status: 400 })
        : geminiOk(article()),
    );
    expect((await runBlogDaily(env)).status).toBe('ok');
    expect(gemini).toHaveLength(2);
  });

  it('MAX_TOKENS / 429: ghi lỗi, tăng số lần thử, đủ 3 lần thì chủ đề "failed"', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'k' });
    stubFetch(() => geminiOk(article(), 'MAX_TOKENS'));
    const r = await runBlogGeneration(env, 'manual');
    expect(r.status).toBe('error');
    expect(r.message).toContain('MAX_TOKENS');
    stubFetch(() => new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429 }));
    await runBlogGeneration(env, 'manual');
    await runBlogGeneration(env, 'manual');
    const t = await env.DB.prepare('SELECT status, attempts, last_error FROM blog_topics WHERE id = ?').bind(r.topic_id).first();
    expect(t).toMatchObject({ status: 'failed', attempts: 3 });
    await expect(runBlogGeneration(env, 'manual')).rejects.toMatchObject({ status: 429 });
  });

  it('thiếu khoá API: cron ghi lỗi, không gọi mạng; tắt tự viết thì bỏ qua', async () => {
    const env = await blogEnv();
    const { gemini } = stubFetch(() => geminiOk(article()));
    const r = await runBlogDaily(env);
    expect(r).toMatchObject({ status: 'error' });
    expect(gemini).toHaveLength(0);
    const env2 = await blogEnv({ GEMINI_API_KEY: 'k' });
    await env2.DB.prepare("UPDATE app_settings SET value = '0' WHERE key = 'blog.enabled'").run();
    expect((await runBlogDaily(env2)).message).toContain('đang tắt');
  });

  it('hết chủ đề: bỏ qua và báo Telegram', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'k', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: 'c' });
    await env.DB.prepare("UPDATE blog_topics SET status = 'skipped'").run();
    const { telegram } = stubFetch(() => geminiOk(article()));
    expect((await runBlogDaily(env)).status).toBe('skipped');
    expect(telegram[0]).toContain('Hết chủ đề');
  });
});

describe('API quản trị cẩm nang', () => {
  it('chỉ ADMIN; STAFF bị chặn', async () => {
    const env = await blogEnv();
    const staff = await createUser(env.DB, 'STAFF');
    expect((await api(env, '/blog/posts', {}, staff)).status).toBe(403);
    const admin = await createUser(env.DB, 'ADMIN');
    const res = await api(env, '/blog/posts', {}, admin);
    const j = (await res.json()) as { data: { items: unknown[]; counts: Record<string, number> } };
    expect(j.data.items).toHaveLength(3);
    expect(j.data.counts.published).toBe(3);
  });

  it('tạo, sửa (lọc HTML), đăng bị chặn khi chưa đạt rồi đăng cưỡng chế, gỡ, xoá', async () => {
    const env = await blogEnv();
    const admin = await createUser(env.DB, 'ADMIN');
    const created = await api(env, '/blog/posts', { method: 'POST', body: JSON.stringify({ title: 'Bài viết tay thử nghiệm' }) }, admin);
    expect(created.status).toBe(201);
    const id = ((await created.json()) as { data: { id: number } }).data.id;
    const put = await api(
      env,
      `/blog/posts/${id}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          title: 'Bài viết tay thử nghiệm',
          slug: 'bai-viet-tay',
          content_html: '<p onclick="x">Ngắn</p><script>x</script>',
          faq: [],
        }),
      },
      admin,
    );
    const updated = ((await put.json()) as { data: { content_html: string; quality: { blocking: string[] } } }).data;
    expect(updated.content_html).toBe('<p>Ngắn</p>');
    expect(updated.quality.blocking.length).toBeGreaterThan(0);
    const blocked = await api(env, `/blog/posts/${id}/status`, { method: 'POST', body: JSON.stringify({ status: 'published' }) }, admin);
    expect(blocked.status).toBe(422);
    const forced = await api(env, `/blog/posts/${id}/status`, { method: 'POST', body: JSON.stringify({ status: 'published', force: true }) }, admin);
    expect(((await forced.json()) as { data: { status: string; published_at: string } }).data).toMatchObject({ status: 'published' });
    expect((await get(env, '/cam-nang/bai-viet-tay')).status).toBe(200);
    expect((await api(env, `/blog/posts/${id}`, { method: 'DELETE' }, admin)).status).toBe(409);
    await api(env, `/blog/posts/${id}/status`, { method: 'POST', body: JSON.stringify({ status: 'archived' }) }, admin);
    expect((await get(env, '/cam-nang/bai-viet-tay')).status).toBe(404);
    expect((await api(env, `/blog/posts/${id}`, { method: 'DELETE' }, admin)).status).toBe(200);
    // Trùng đường dẫn
    const dup = await api(env, '/blog/posts', { method: 'POST', body: JSON.stringify({ title: 'X trùng', slug: SEED_SLUG }) }, admin);
    expect(dup.status).toBe(409);
  });

  it('chủ đề: thêm, trùng từ khoá bị chặn, bỏ qua; cài đặt; viết thử tối đa 3 lần/ngày', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'k' });
    const admin = await createUser(env.DB, 'ADMIN');
    const add = await api(env, '/blog/topics', { method: 'POST', body: JSON.stringify({ primary_keyword: 'Lau kính xe hơi', priority: 1 }) }, admin);
    expect(add.status).toBe(201);
    const tid = ((await add.json()) as { data: { id: number } }).data.id;
    expect((await api(env, '/blog/topics', { method: 'POST', body: JSON.stringify({ primary_keyword: 'lau kính xe hơi' }) }, admin)).status).toBe(409);
    expect((await api(env, `/blog/topics/${tid}`, { method: 'PUT', body: JSON.stringify({ status: 'skipped' }) }, admin)).status).toBe(200);
    const s = await api(env, '/blog/settings', { method: 'PUT', body: JSON.stringify({ enabled: true, auto_publish: true, model: 'gemini-3.5-flash-lite', author: 'Kỹ thuật VKINNO', image_model: '@cf/black-forest-labs/flux-2-klein-4b' }) }, admin);
    expect(s.status).toBe(200);
    expect((await api(env, '/blog/settings', { method: 'PUT', body: JSON.stringify({ enabled: true, auto_publish: false, model: 'bad model/../', author: 'X Y' }) }, admin)).status).toBe(422);
    expect((await api(env, '/blog/settings', { method: 'PUT', body: JSON.stringify({ enabled: true, auto_publish: false, model: 'gemini-3.5-flash-lite', author: 'X Y', image_model: '@other/bad model' }) }, admin)).status).toBe(422);
    const { gemini } = stubFetch(() => geminiOk(article()));
    for (let i = 0; i < 3; i++) {
      const g = await api(env, '/blog/generate', { method: 'POST', body: '{}' }, admin);
      expect(g.status).toBe(200);
    }
    expect(String(gemini[0].url)).toContain('gemini-3.5-flash-lite');
    expect((await api(env, '/blog/generate', { method: 'POST', body: '{}' }, admin)).status).toBe(429);
    const st = ((await (await api(env, '/blog/status', {}, admin)).json()) as { data: Record<string, unknown> }).data;
    expect(st).toMatchObject({ has_api_key: true, manual_runs_today: 3, model: 'gemini-3.5-flash-lite' });
  });
});

describe('khoá Gemini nhập trong admin', () => {
  const FAKE = 'AIzaFAKE-test_key_1234567890abcdWXYZ';

  it('mã hoá AES-GCM: giải mã đúng, sai bí mật hoặc dữ liệu hỏng thì null', async () => {
    const { encryptGeminiKey, decryptGeminiKey } = await import('../worker/blog/gemini-key');
    const a = await encryptGeminiKey(FAKE, 'bi-mat-1');
    const b = await encryptGeminiKey(FAKE, 'bi-mat-1');
    expect(a).not.toContain(FAKE);
    expect(a).not.toBe(b); // IV ngẫu nhiên
    expect(a).toMatch(/^[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/);
    expect(await decryptGeminiKey(a, 'bi-mat-1')).toBe(FAKE);
    expect(await decryptGeminiKey(a, 'bi-mat-2')).toBeNull();
    expect(await decryptGeminiKey(`${a.split('.')[0]}.AAAA`, 'bi-mat-1')).toBeNull();
    expect(await decryptGeminiKey('rac', 'bi-mat-1')).toBeNull();
  });

  it('API: STAFF bị 403; ADMIN lưu/đọc/xoá, không bao giờ lộ khoá (phản hồi, D1, nhật ký)', async () => {
    const env = await blogEnv();
    const staff = await createUser(env.DB, 'STAFF');
    const admin = await createUser(env.DB, 'ADMIN');
    expect((await api(env, '/blog/gemini-key', {}, staff)).status).toBe(403);
    expect((await api(env, '/blog/gemini-key', { method: 'PUT', body: JSON.stringify({ key: FAKE }) }, staff)).status).toBe(403);
    expect((await api(env, '/blog/gemini-key', { method: 'PUT', body: JSON.stringify({ key: 'ngắn quá' }) }, admin)).status).toBe(422);

    const put = await api(env, '/blog/gemini-key', { method: 'PUT', body: JSON.stringify({ key: FAKE }) }, admin);
    const putText = await put.text();
    expect(put.status).toBe(200);
    expect(putText).not.toContain(FAKE);
    expect(JSON.parse(putText).data).toEqual({ configured: true, source: 'admin', last4: 'WXYZ' });

    const get = await api(env, '/blog/gemini-key', {}, admin);
    const getText = await get.text();
    expect(getText).not.toContain(FAKE);
    expect(JSON.parse(getText).data).toEqual({ configured: true, source: 'admin', last4: 'WXYZ' });
    const st = await (await api(env, '/blog/status', {}, admin)).text();
    expect(st).not.toContain(FAKE);
    expect(JSON.parse(st).data).toMatchObject({ has_api_key: true, key_source: 'admin', key_last4: 'WXYZ' });

    const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'blog.gemini_key_enc'").first<{ value: string }>();
    expect(row!.value).not.toContain(FAKE);
    const audit = await env.DB.prepare("SELECT detail_json FROM audit_logs WHERE action LIKE 'blog.gemini_key%'").all<{ detail_json: string }>();
    expect(audit.results.length).toBe(1);
    expect(audit.results[0].detail_json).not.toContain(FAKE);
    expect(audit.results[0].detail_json).toContain('WXYZ');

    const del = await api(env, '/blog/gemini-key', { method: 'DELETE' }, admin);
    expect(((await del.json()) as { data: unknown }).data).toEqual({ configured: false, source: null, last4: null });
    expect(await env.DB.prepare("SELECT 1 FROM app_settings WHERE key = 'blog.gemini_key_enc'").first()).toBeNull();
  });

  it('ưu tiên khoá admin hơn env; sai ADMIN_SESSION_SECRET thì coi như chưa có khoá admin', async () => {
    const { encryptGeminiKey, getGeminiKey } = await import('../worker/blog/gemini-key');
    const env = await blogEnv({ GEMINI_API_KEY: 'env-key-0000000000000000ENVK' });
    expect(await getGeminiKey(env)).toEqual({ key: 'env-key-0000000000000000ENVK', source: 'env' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.gemini_key_enc', ?)")
      .bind(await encryptGeminiKey(FAKE, env.ADMIN_SESSION_SECRET as string))
      .run();
    expect(await getGeminiKey(env)).toEqual({ key: FAKE, source: 'admin' });
    // Bài viết dùng đúng khoá admin
    const { gemini } = stubFetch(() => geminiOk(article()));
    expect((await runBlogDaily(env)).status).toBe('ok');
    expect(gemini[0].key).toBe(FAKE);
    // Bí mật phiên đổi → không giải mã được → rơi về env / null
    expect(await getGeminiKey({ ...env, ADMIN_SESSION_SECRET: 'bi-mat-khac-bi-mat-khac-bi-mat-khac' })).toMatchObject({ source: 'env' });
    expect(await getGeminiKey({ ...env, ADMIN_SESSION_SECRET: 'bi-mat-khac-bi-mat-khac-bi-mat-khac', GEMINI_API_KEY: undefined })).toBeNull();
  });

  it('kiểm tra khoá: gọi Gemini nhẹ, thông báo lỗi không chứa khoá', async () => {
    const env = await blogEnv();
    const admin = await createUser(env.DB, 'ADMIN');
    const none = await api(env, '/blog/gemini-key/test', { method: 'POST', body: '{}' }, admin);
    expect(((await none.json()) as { data: { ok: boolean } }).data.ok).toBe(false);
    await api(env, '/blog/gemini-key', { method: 'PUT', body: JSON.stringify({ key: FAKE }) }, admin);
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(String(input));
      expect(new Headers(init?.headers).get('x-goog-api-key')).toBe(FAKE);
      return new Response(JSON.stringify({ error: { message: `API key not valid: ${FAKE}` } }), { status: 400 });
    });
    const bad = await api(env, '/blog/gemini-key/test', { method: 'POST', body: '{}' }, admin);
    const text = await bad.text();
    expect(text).not.toContain(FAKE);
    expect(JSON.parse(text).data).toMatchObject({ ok: false });
    expect(urls[0]).toContain('/v1beta/models?pageSize=1');
    vi.stubGlobal('fetch', async () => new Response('{"models":[]}'));
    const good = await api(env, '/blog/gemini-key/test', { method: 'POST', body: '{}' }, admin);
    expect(((await good.json()) as { data: { ok: boolean; message: string } }).data).toMatchObject({ ok: true, message: 'Khoá …WXYZ hoạt động.' });
  });
});

describe('SEO guidelines (claude-seo) & tạo ảnh bìa AI', () => {
  const TEST_KEY = 'AIzaTestSeoImageKey1234567890';
  it('lưu quy chuẩn SEO tuỳ biến, sinh ảnh bìa + 2 ảnh trong bài nén WebP, hiển thị link sản phẩm nội bộ và tạo lại ảnh bìa', async () => {
    const env = await blogEnv({
      GEMINI_API_KEY: TEST_KEY,
      COMPRESS_IMAGE: async () => ({
        bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3]),
        type: 'image/webp',
        ext: 'webp',
      }),
    });
    const admin = await createUser(env.DB, 'ADMIN');

    const saveSet = await api(
      env,
      '/blog/settings',
      {
        method: 'PUT',
        body: JSON.stringify({
          enabled: true,
          auto_publish: false,
          model: 'gemini-3.8-flash',
          author: 'Kỹ thuật VKINNO',
          image_enabled: true,
          image_model: 'gemini-3.1-flash-image',
          image_style: 'Ánh sáng tự nhiên, sạch sẽ',
          seo_guidelines: 'Luôn có bảng so sánh và CTA cuối bài.',
        }),
      },
      admin,
    );
    expect(saveSet.status).toBe(200);

    const pngB64 = Buffer.from(new Uint8Array(64).fill(7)).toString('base64');
    const calls: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push(body);
      const genCfg = body.generationConfig as { responseModalities?: string[] } | undefined;
      if (genCfg?.responseModalities?.includes('IMAGE')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: pngB64 } }] }, finishReason: 'STOP' }],
            modelVersion: 'gemini-3.1-flash-image',
          }),
          { headers: { 'Content-Type': 'application/json' } },
        );
      }
      return geminiOk(article({ image_prompt: 'Clean car windshield in Vietnam morning light' }));
    });

    const gen = await runBlogGeneration(env, 'manual');
    expect(gen.status).toBe('ok');
    // 1 lần viết bài + 1 ảnh bìa + 2 ảnh minh hoạ trong bài = 4 lần gọi API
    expect(calls.length).toBe(4);
    const textReq = calls[0] as { systemInstruction: { parts: { text: string }[] } };
    expect(textReq.systemInstruction.parts[0].text).toContain('Luôn có bảng so sánh và CTA cuối bài.');

    const post = await env.DB.prepare('SELECT * FROM blog_posts WHERE id = ?').bind(gen.post_id).first<any>();
    expect(post!.image_url).toMatch(/^\/files\/products\/blog-[0-9a-f-]{36}\.webp$/);
    // Đảm bảo có link nội bộ sản phẩm trong bài viết + thẻ sản phẩm nội bộ khi render trang
    expect(String(post!.content_html)).toContain(`/san-pham/${PRODUCT.slug}`);
    const inlineFigs = [...String(post!.content_html).matchAll(/<figure><img src="(\/files\/products\/blog-[0-9a-f-]{36}\.webp)"/g)];
    expect(inlineFigs).toHaveLength(2);
    // JSON-LD BlogPosting chứa cả ảnh bìa lẫn 2 ảnh trong bài + speakable GEO
    const schemas = postSchema(post, 'Kỹ thuật VKINNO');
    expect((schemas[0].image as string[]).length).toBe(3);
    expect(schemas[0].speakable).toBeDefined();

    // Kiểm tra trang xem trước hiển thị khối link sản phẩm nội bộ ngay trong bài viết
    await api(env, `/blog/posts/${gen.post_id}/status`, { method: 'POST', body: JSON.stringify({ status: 'published' }) }, admin);
    const pubHtml = await (await get(env, `/cam-nang/${post!.slug}`)).text();
    expect(pubHtml).toContain('class="vk-inline-products"');
    expect(pubHtml).toContain(`href="/san-pham/${PRODUCT.slug}"`);

    // Tạo lại ảnh bìa AI trực tiếp từ API sửa bài
    const regen = await api(env, `/blog/posts/${gen.post_id}/generate-image`, { method: 'POST', body: '{}' }, admin);
    expect(regen.status).toBe(200);
    const regenData = (await regen.json()) as { data: { image_url: string } };
    expect(regenData.data.image_url).toMatch(/^\/files\/products\/blog-[0-9a-f-]{36}\.webp$/);
    expect(regenData.data.image_url).not.toBe(post!.image_url);
  });

  it('checkQuality chặn bài thiếu từ khoá ở SEO title/mở bài/H2, cảnh báo meta/alt/link lặp và lọc ký tự ẩn', async () => {
    const { stripInvisibleChars, dedupeDuplicateProductLinks } = await import('../worker/blog/quality');
    expect(stripInvisibleChars('abc\u200Bdef\uFEFF')).toBe('abcdef');

    const dupHtml = dedupeDuplicateProductLinks(
      `<p>Dùng <a href="/san-pham/${PRODUCT.slug}">VisionX</a> và xem thêm <a href="/san-pham/${PRODUCT.slug}">mua ngay</a>.</p>`,
    );
    expect([...dupHtml.matchAll(/href="\/san-pham\//g)]).toHaveLength(1);
    expect(dupHtml).toContain('mua ngay');

    const bad = article({
      seo_title: 'Màng dầu kính lái',
      meta_description: 'Màng dầu kính lái là hướng dẫn chi tiết cách xử lý tại nhà nhanh chóng và an toàn cho mọi dòng xe hiện nay.',
      image_alt: 'Ảnh minh họa vệ sinh kính xe',
      content_html: `<h2>Nguyên nhân bám bẩn</h2>${'<p>Kính bám màng dầu dễ bị lóa đèn vào ban đêm cần vệ sinh định kỳ đúng cách.</p>'.repeat(45)}<h2>Xử lý an toàn</h2><p>Dùng <a href="/san-pham/${PRODUCT.slug}">VisionX</a> và <a href="/san-pham/${PRODUCT.slug}">link lặp</a>.</p><h2>Bảo dưỡng</h2><p>Lau khăn sạch.</p>`,
    });
    const rep = checkQuality({ ...bad, primary_keyword: 'tẩy màng dầu kính lái ô tô' });
    expect(rep.blocking.some((w) => w.includes('SEO title'))).toBe(true);
    expect(rep.blocking.some((w) => w.includes('100 chữ đầu'))).toBe(true);
    expect(rep.blocking.some((w) => w.includes('thẻ H2'))).toBe(true);
    expect(rep.warnings.some((w) => w.includes('lặp lại SEO title'))).toBe(true);
    expect(rep.warnings.some((w) => w.includes('Alt ảnh'))).toBe(true);
    expect(rep.warnings.some((w) => w.includes('đang bị lặp lại'))).toBe(true);
  });

  it('tạo ảnh qua Cloudflare Workers AI (@cf/...) và tự fallback khi Gemini ảnh trả 429', async () => {
    const env = await blogEnv({
      CF_ACCOUNT_ID: 'acc-test-123',
      CF_AI_TOKEN: 'cf-token-test-123',
      COMPRESS_IMAGE: async () => ({
        bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 9, 8, 7]),
        type: 'image/webp',
        ext: 'webp',
      }),
    });
    const admin = await createUser(env.DB, 'ADMIN');
    await api(
      env,
      '/blog/settings',
      {
        method: 'PUT',
        body: JSON.stringify({
          enabled: true,
          auto_publish: false,
          model: 'gemini-3.8-flash',
          author: 'Kỹ thuật VKINNO',
          image_enabled: true,
          image_model: '@cf/black-forest-labs/flux-1-schnell',
          image_style: 'Clean photo',
          seo_guidelines: '- SEO OK',
        }),
      },
      admin,
    );
    await env.DB.prepare(
      "INSERT INTO blog_posts (slug, title, seo_title, meta_description, summary, content_html, faq_json, image_url, image_alt, primary_keyword, status, origin, word_count) VALUES ('bai-cf', 'Bài CF', 'Bài CF', 'Mô tả', 'Tóm tắt', '<p>Nội dung</p>', '[]', '/img.jpg', 'Alt', 'cặn canxi', 'draft', 'manual', 100)",
    ).run();
    const post = await env.DB.prepare("SELECT id FROM blog_posts WHERE slug = 'bai-cf'").first<{ id: number }>();

    // JPEG magic bytes FF D8 FF E0 + padding
    const fakeJpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(0x11)));
    let cfCalls = 0;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.includes('api.cloudflare.com/client/v4/accounts/acc-test-123/ai/run/@cf/black-forest-labs/flux-1-schnell')) {
        cfCalls += 1;
        expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer cf-token-test-123');
        return new Response(JSON.stringify({ success: true, result: { image: fakeJpeg } }), { status: 200 });
      }
      return new Response('quota exceeded', { status: 429 });
    });

    const res = await api(env, `/blog/posts/${post!.id}/generate-image`, { method: 'POST', body: '{}' }, admin);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { data: { image_url: string } };
    expect(data.data.image_url).toMatch(/^\/files\/products\/blog-[0-9a-f-]{36}\.webp$/);
    expect(cfCalls).toBe(1);
  });

  it('tự động chuyển sang gemini-3.5-flash-lite khi model chính trả 503 high demand', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'AIzaFallbackTestKey1234567890' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.model', 'gemini-3.8-flash') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
    const calledModels: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const u = String(input);
      const m = u.match(/\/models\/([^:]+):generateContent/)?.[1] ?? '';
      calledModels.push(m);
      if (m === 'gemini-3.8-flash') {
        return new Response(JSON.stringify({ error: { message: 'This model is currently experiencing high demand.' } }), { status: 503 });
      }
      return geminiOk(article());
    });

    const r = await runBlogDaily(env);
    expect(r.status).toBe('ok');
    expect(calledModels.slice(0, 2)).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
  });

  it('sanitizeArticleHtml cho phép figure/img cục bộ an toàn; checkQuality nhắc thiếu bảng & dưới 1400 chữ', async () => {
    const safeFig = sanitizeArticleHtml(
      '<figure><img src="/files/products/blog-1.webp" alt="Ảnh minh hoạ" width="1280" height="720" loading="lazy"><figcaption>Chú thích</figcaption></figure>' +
        '<img src="https://evil.com/track.png">',
    );
    expect(safeFig).toBe(
      '<figure><img src="/files/products/blog-1.webp" alt="Ảnh minh hoạ" width="1280" height="720" loading="lazy" /><figcaption>Chú thích</figcaption></figure>',
    );
    const thinHtml = `<h2>Mở đầu</h2>${'<p>Đoạn viết kiểm tra độ sâu chuyên đề dài mười chữ mỗi câu để đạt khoảng một nghìn chữ.</p>'.repeat(65)}<h2>Xử lý</h2><p>Dùng <a href="/san-pham/${PRODUCT.slug}">VisionX Clean</a>.</p><h2>Kết luận</h2><p>Xong.</p>`;
    const rep = checkQuality(article({ content_html: thinHtml }));
    expect(rep.warnings.some((w) => w.includes('<table>'))).toBe(true);
    expect(rep.warnings.some((w) => w.includes('<ol>'))).toBe(true);
    expect(rep.warnings.some((w) => w.includes('1.400'))).toBe(true);
  });

  it('generateCloudflareImage với flux-2-klein-4b gửi FormData 1024x576 và robot.txt mở AI search', async () => {
    const { generateCloudflareImage } = await import('../worker/blog/gemini');
    const fakeJpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4));
    let sawForm = false;
    vi.stubGlobal('fetch', async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.body instanceof FormData).toBe(true);
      const fd = init?.body as FormData;
      expect(fd.get('width')).toBe('1024');
      expect(fd.get('height')).toBe('576');
      sawForm = true;
      return new Response(JSON.stringify({ success: true, result: { image: fakeJpeg } }), { status: 200 });
    });
    const img = await generateCloudflareImage({
      accountId: 'acc1',
      apiToken: 'tok1',
      model: '@cf/black-forest-labs/flux-2-klein-4b',
      prompt: 'Clean garage',
    });
    expect(sawForm).toBe(true);
    expect(img.mimeType).toBe('image/jpeg');
    const cleanP = cleanScenePrompt('Vòi sen Bossman', 'Ảnh chụp thực tế sáng sủa', 'tẩy cặn canxi vòi sen');
    expect(cleanP).toContain('chrome rain shower');
    expect(cleanP).not.toMatch(/[^\x20-\x7E]/);
    const robots = renderRobots('vkinno.vn');
    expect(robots).toContain('OAI-SearchBot');
    expect(robots).toContain('PerplexityBot');
  });

  it('vòng tự biên tập Pass 2 sửa lỗi từ cấm ("vĩnh viễn") và mở rộng bài viết dưới 1.350 chữ thành bài đạt chuẩn', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'AIzaPass2SelfHeal1234567890' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.image_enabled', '0')").run();
    const pad = '<p>Cặn canxi bám lâu ngày trên bề mặt inox và vách kính gây mất thẩm mỹ nếu không vệ sinh định kỳ đúng cách tại nhà.</p>'.repeat(4);
    const shortBad = article({
      content_html:
        `<h2>Nguyên nhân</h2>${pad}<p>Có thể gây hư hỏng vĩnh viễn cho mặt kính.</p><h2>Xử lý</h2><p>Dùng <a href="/san-pham/${PRODUCT.slug}">VisionX Clean</a>.</p><h2>Bảo dưỡng</h2><p>Lau định kỳ.</p>`,
    });
    const cleanLong = article();
    let pass = 0;
    vi.stubGlobal('fetch', async () => {
      pass += 1;
      return geminiOk(pass === 1 ? shortBad : cleanLong);
    });
    const res = await runBlogDaily(env);
    expect(pass).toBe(2);
    expect(res.status).toBe('ok');
    expect(res.post_status).toBe('review');
  });

  it('pickSafeSlug & slugify sửa lỗi AI tách từ "v-i-sen", không cắt nửa từ và redirect 301 URL cũ', async () => {
    expect(slugify('Cách tẩy cặn canxi vòi sen đúng chuẩn', 30)).toBe('cach-tay-can-canxi-voi-sen');
    expect(
      pickSafeSlug(
        'cach-tay-can-canxi-v-i-sen-dung-chuan-khong-lam-hong-lop-ma',
        'Cách tẩy cặn canxi vòi sen đúng chuẩn, không làm hỏng lớp mạ',
        'tẩy cặn canxi vòi sen',
      ),
    ).toBe('cach-tay-can-canxi-voi-sen-dung-chuan-khong-lam-hong-lop-ma');
    expect(pickSafeSlug('tay-mang-dau-kinh-lai-o-to', 'Tẩy màng dầu kính lái ô tô tại nhà an toàn', 'tẩy màng dầu kính lái ô tô')).toBe(
      'tay-mang-dau-kinh-lai-o-to',
    );

    const env = await blogEnv({ GEMINI_API_KEY: 'AIzaSlugFixKey1234567890' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.image_enabled', '0')").run();
    await env.DB.prepare("UPDATE blog_topics SET status = 'used' WHERE id = 1").run();
    const bossmanSlug = products.find((p) => p.sku === 'VK-BOSSMAN-DESCALER-500ML')?.slug ?? PRODUCT.slug;
    const paraSen =
      '<p>Cặn trắng trên đầu vòi sen và ống inox là muối canxi kết tinh từ nước cứng tích tụ lâu ngày, cần tẩy cặn canxi vòi sen đúng cách để giữ lớp mạ chrome luôn sáng bóng.</p>';
    const padSen =
      '<p>Nên tháo rời bát sen, ngâm dung dịch axit hữu cơ pH nhẹ trong 5 đến 10 phút rồi chải nhẹ từng lỗ cao su và xả lại bằng nước sạch cho đều tia.</p>';
    stubFetch(() =>
      geminiOk(
        article({
          title: 'Cách tẩy cặn canxi vòi sen đúng chuẩn, không làm hỏng lớp mạ',
          seo_title: 'Cách tẩy cặn canxi vòi sen không hại lớp mạ',
          slug: 'cach-tay-can-canxi-v-i-sen-dung-chuan-khong-lam-hong-lop-ma',
          meta_description:
            'Hướng dẫn tẩy cặn canxi vòi sen an toàn cho lớp mạ chrome tại nhà: cách pha, thời gian ủ, tránh ăn mòn và giữ áp lực tia nước đều. Xem ngay!',
          summary: 'Cách tẩy cặn canxi vòi sen đúng chuẩn giúp thông tắc lỗ phun và bảo vệ lớp mạ chrome.',
          primary_keyword: 'tẩy cặn canxi vòi sen',
          image_alt: 'Cách tẩy cặn canxi vòi sen mạ chrome',
          content_html:
            `${paraSen}<h2>Vì sao cần tẩy cặn canxi vòi sen</h2>${padSen.repeat(14)}` +
            `<h2>Quy trình tẩy cặn canxi vòi sen chuẩn</h2>${padSen.repeat(14)}` +
            `<h2>Sản phẩm gợi ý</h2><p>Dùng <a href="/san-pham/${bossmanSlug}">Bossman</a> để tẩy cặn canxi vòi sen sạch nhanh.</p>${padSen.repeat(14)}`,
        }),
      ),
    );
    const r = await runBlogDaily(env);
    expect(r.status).toBe('ok');
    const row = await env.DB.prepare('SELECT slug FROM blog_posts WHERE id = ?').bind(r.post_id).first<{ slug: string }>();
    expect(row!.slug).toBe('cach-tay-can-canxi-voi-sen-dung-chuan-khong-lam-hong-lop-ma');

    // Khi bài sạch đã đăng, URL lỗi cũ tự động redirect 301 vĩnh viễn
    await env.DB.prepare("UPDATE blog_posts SET status = 'published' WHERE id = ?").bind(r.post_id).run();
    const redir = await get(env, '/cam-nang/cach-tay-can-canxi-v-i-sen-dung-chuan-khong-lam-hong-lop-ma');
    expect(redir.status).toBe(301);
    expect(redir.headers.get('Location')).toBe('https://vkinno.vn/cam-nang/cach-tay-can-canxi-voi-sen-dung-chuan-khong-lam-hong-lop-ma');
  });

  it('khoá primary_keyword theo topic, Pass 2 sửa từ khoá loãng và chặn auto_publish nếu vẫn thiếu từ khoá', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'AIzaKwLockKey1234567890' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.image_enabled', '0')").run();
    await env.DB.prepare("UPDATE app_settings SET value = '1' WHERE key = 'blog.auto_publish'").run();

    const drifted = article({
      title: 'Tẩy màng dầu kính lái ô tô hiệu quả nhất tại nhà',
      seo_title: 'Làm sạch kính xe nhanh chóng',
      primary_keyword: 'làm sạch kính xe',
      content_html:
        `<p>Kính lái bị mờ khi mưa đêm gây khó quan sát.</p>` +
        `<h2>Nguyên nhân kính mờ</h2>${'<p>Bụi dầu bám lâu ngày cần xử lý sớm.</p>'.repeat(45)}` +
        `<h2>Sản phẩm</h2><p><a href="/san-pham/${PRODUCT.slug}">VisionX Clean</a> và <a href="/san-pham/${PRODUCT.slug}">link lặp</a>.</p>` +
        `<h2>Bảo dưỡng</h2><p>Lau kính sạch.</p>`,
    });
    const fixed = article({
      content_html:
        article().content_html + `<p>Đừng quên xem lại <a href="/san-pham/${PRODUCT.slug}">VisionX Clean</a> sau khi lau.</p>`,
    });

    let call = 0;
    vi.stubGlobal('fetch', async () => {
      call += 1;
      return geminiOk(call === 1 ? drifted : fixed);
    });
    const r1 = await runBlogDaily(env);
    expect(call).toBe(2);
    expect(r1.status).toBe('ok');
    expect(r1.post_status).toBe('published');
    const saved = await env.DB.prepare('SELECT primary_keyword, content_html FROM blog_posts WHERE id = ?').bind(r1.post_id).first<{ primary_keyword: string; content_html: string }>();
    expect(saved!.primary_keyword).toBe('tẩy màng dầu kính lái ô tô');
    expect([...saved!.content_html.matchAll(new RegExp(`href="/san-pham/${PRODUCT.slug}"`, 'g'))]).toHaveLength(1);

    // Bài thiếu từ khoá ở cả Pass 1 và Pass 2 phải bị chặn (draft), tuyệt đối không tự đăng
    const env2 = await blogEnv({ GEMINI_API_KEY: 'AIzaKwBlockKey1234567890' });
    await env2.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.image_enabled', '0')").run();
    await env2.DB.prepare("UPDATE app_settings SET value = '1' WHERE key = 'blog.auto_publish'").run();
    vi.stubGlobal('fetch', async () =>
      geminiOk(
        article({
          title: 'Hướng dẫn vệ sinh kính lái xe hơi',
          seo_title: 'Hướng dẫn vệ sinh kính lái xe hơi',
          primary_keyword: 'làm sạch kính',
          content_html:
            `<p>Kính lái sạch giúp nhìn rõ đường ban đêm.</p>` +
            `<h2>Nguyên nhân</h2>${'<p>Kính bám bụi đường và hơi dầu khó lau bằng nước lã.</p>'.repeat(45)}` +
            `<h2>Cách xử lý</h2><p>Dùng <a href="/san-pham/${PRODUCT.slug}">VisionX Clean</a>.</p><h2>Kết luận</h2><p>Xong.</p>`,
        }),
      ),
    );
    const r2 = await runBlogDaily(env2);
    expect(r2.status).toBe('rejected');
    expect(r2.post_status).toBe('draft');
  });

  it('phục vụ sitemap-index.xml đầy đủ, key IndexNow, ping khi đăng và bơm bài mới vào HTML trang chủ', async () => {
    const HOME_SHELL = '<!doctype html><html><body><div id="home-blogshowcase-grid"><!--__VK_HOME_POSTS_START__--><a href="/cam-nang/cu">Cũ</a><!--__VK_HOME_POSTS_END__--></div></body></html>';
    const customAssets: Fetcher = {
      fetch: async (input: Request | string) => {
        const u = new URL(typeof input === 'string' ? input : input.url);
        if (u.pathname === '/') return new Response(HOME_SHELL, { headers: { 'Content-Type': 'text/html' } });
        if (u.pathname.startsWith('/vk-khung/')) return new Response(SHELL, { headers: { 'Content-Type': 'text/html' } });
        return new Response('404', { status: 404 });
      },
    } as unknown as Fetcher;

    const KEY = 'testindexnowkey1234567890abcd';
    const env = await blogEnv({ ASSETS: customAssets, INDEXNOW_KEY: KEY, GEMINI_API_KEY: 'AIzaIndexNowTestKey12345' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.image_enabled', '0')").run();
    await env.DB.prepare("UPDATE app_settings SET value = '1' WHERE key = 'blog.auto_publish'").run();

    const indexNowPayloads: Array<{ host: string; key: string; urlList: string[] }> = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url;
      if (url === 'https://api.indexnow.org/indexnow') {
        indexNowPayloads.push(JSON.parse(String(init?.body)));
        return new Response(null, { status: 200 });
      }
      return geminiOk(article());
    });

    const gen = await runBlogDaily(env);
    expect(gen.post_status).toBe('published');
    await Promise.resolve();
    expect(indexNowPayloads).toHaveLength(1);
    expect(indexNowPayloads[0].key).toBe(KEY);
    expect(indexNowPayloads[0].urlList).toContain('https://vkinno.vn/cam-nang/tay-mang-dau-kinh-lai-o-to');

    const smIdx = await (await get(env, '/sitemap-index.xml')).text();
    expect(smIdx).toContain('https://vkinno.vn/sitemap-0.xml');
    expect(smIdx).toContain('https://vkinno.vn/sitemap-san-pham.xml');
    expect(smIdx).toContain('https://vkinno.vn/sitemap-cam-nang.xml');

    const keyRes = await get(env, `/${KEY}.txt`);
    expect(keyRes.status).toBe(200);
    expect(await keyRes.text()).toBe(KEY);

    const homeRes = await get(env, '/');
    const homeHtml = await homeRes.text();
    expect(homeHtml).toContain('/cam-nang/tay-mang-dau-kinh-lai-o-to');
    expect(homeHtml).not.toContain('/cam-nang/cu');
  });

  it('leo thang model Pass 3 khi Pass 2 vẫn thiếu H2, chịu lỗi TimeoutError, và giữ chủ đề pending để ghi đè nháp rejected', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'AIzaEscalateKey1234567890' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.image_enabled', '0')").run();
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.model', 'gemini-3.5-flash-lite') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();

    // 1. TimeoutError trên model chính ở Pass 1 -> tự rơi sang fallback model;
    //    Pass 1 & Pass 2 vẫn thiếu H2 từ khoá -> leo thang Pass 3 sang gemini-3.8-flash và đạt chuẩn.
    const noH2Kw = article({
      content_html:
        `<p>Hướng dẫn tẩy màng dầu kính lái ô tô tại nhà an toàn giúp kính sạch trong. Theo dõi ngay.</p>` +
        `<h2>Nguyên nhân bám bẩn</h2>${'<p>Bạn nên lau kính lái bằng khăn microfiber sạch hàng tuần để tránh lóa đèn ban đêm khi trời mưa.</p>'.repeat(42)}` +
        `<h2>Quy trình xử lý từng bước</h2>${'<p>Dùng dung dịch tẩy màng dầu kính lái ô tô chuyên dụng đúng liều lượng.</p>'.repeat(12)}` +
        `<h2>Sản phẩm gợi ý</h2><p>Dùng <a href="/san-pham/${PRODUCT.slug}">VisionX Clean</a> để tẩy màng dầu kính lái ô tô.</p>`,
    });
    const called: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const m = String(input).match(/\/models\/([^:]+):generateContent/)?.[1] ?? '';
      called.push(m);
      if (called.length === 1) {
        const te = new Error('The operation was aborted due to timeout');
        te.name = 'TimeoutError';
        throw te;
      }
      if (m === 'gemini-3.5-flash-lite' && called.length <= 3) return geminiOk(noH2Kw);
      return geminiOk(article());
    });
    const rEsc = await runBlogGeneration(env, 'manual');
    expect(rEsc.status).toBe('ok');
    expect(called[0]).toBe('gemini-3.5-flash-lite');
    expect(called).toContain('gemini-3.8-flash');

    // 2. Nếu cả 3 vòng đều rejected -> topic vẫn giữ 'pending' (trỏ về đúng bài nháp);
    //    Lần chạy sau tự viết lại & ghi đè chính bài nháp đó (không tạo nháp trùng) rồi đánh dấu 'used'.
    const bad = article({ summary: 'Sản phẩm tốt nhất thị trường cho vòi sen.' });
    const bossmanSlug = products.find((p) => p.sku === 'VK-BOSSMAN-DESCALER-500ML')?.slug ?? PRODUCT.slug;
    const paraSen = '<p>Cặn trắng trên đầu vòi sen cần tẩy cặn canxi vòi sen đúng cách để giữ lớp mạ chrome bền đẹp.</p>';
    const padSen = '<p>Nên tháo rời bát sen, ngâm dung dịch axit hữu cơ pH nhẹ trong 3 đến 5 phút rồi chải nhẹ từng lỗ cao su và xả sạch.</p>';
    const goodTopic2 = article({
      title: 'Cách tẩy cặn canxi vòi sen đúng chuẩn tại nhà',
      seo_title: 'Cách tẩy cặn canxi vòi sen không hại lớp mạ',
      slug: 'cach-tay-can-canxi-voi-sen-test-rewrite',
      meta_description: 'Hướng dẫn tẩy cặn canxi vòi sen an toàn cho lớp mạ chrome tại nhà: cách pha, thời gian ủ và xử lý tia nước tắc.',
      summary: 'Cách tẩy cặn canxi vòi sen đúng chuẩn giúp thông tắc lỗ phun và bảo vệ lớp mạ.',
      primary_keyword: 'tẩy cặn canxi vòi sen',
      image_alt: 'Cách tẩy cặn canxi vòi sen mạ chrome',
      content_html:
        `${paraSen}<h2>Vì sao cần tẩy cặn canxi vòi sen</h2>${padSen.repeat(15)}` +
        `<h2>Quy trình tẩy cặn canxi vòi sen từng bước</h2>${padSen.repeat(15)}` +
        `<h2>Sản phẩm gợi ý</h2><p>Dùng <a href="/san-pham/${bossmanSlug}">Bossman</a> để tẩy cặn canxi vòi sen.</p>${padSen.repeat(15)}`,
    });

    vi.stubGlobal('fetch', async () => geminiOk(bad));
    const rFail = await runBlogGeneration(env, 'manual');
    expect(rFail.status).toBe('rejected');
    expect(rFail.post_status).toBe('draft');
    const topicAfterFail = await env.DB.prepare('SELECT status, post_id, attempts FROM blog_topics WHERE id = ?')
      .bind(rFail.topic_id)
      .first<{ status: string; post_id: number; attempts: number }>();
    expect(topicAfterFail).toMatchObject({ status: 'pending', post_id: rFail.post_id, attempts: 1 });

    // Lần chạy sau tự viết lại chính bài nháp rFail.post_id
    vi.stubGlobal('fetch', async () => geminiOk(goodTopic2));
    const rRetry = await runBlogGeneration(env, 'manual');
    expect(rRetry.status).toBe('ok');
    expect(rRetry.topic_id).toBe(rFail.topic_id);
    expect(rRetry.post_id).toBe(rFail.post_id);
    const topicAfterPass = await env.DB.prepare('SELECT status FROM blog_topics WHERE id = ?')
      .bind(rFail.topic_id)
      .first<{ status: string }>();
    expect(topicAfterPass!.status).toBe('used');

    // 3. Admin gọi POST /blog/posts/:id/rewrite sửa ngay một bài nháp bị CHẶN
    const admin = await createUser(env.DB, 'ADMIN');
    const draftRes = await api(
      env,
      '/blog/posts',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Bài nháp tẩy dầu mỡ bếp gas thiếu từ khoá',
          slug: 'bai-nhap-bep-gas-loi',
          primary_keyword: 'tẩy dầu mỡ bếp gas',
          content_html: '<p>Nội dung ngắn bị chặn.</p>',
        }),
      },
      admin,
    );
    const draftId = ((await draftRes.json()) as { data: { id: number } }).data.id;
    const degreaserSlug = products.find((p) => p.sku === 'VK-DEGREASER-500ML')?.slug ?? PRODUCT.slug;
    const pGas = '<p>Dầu mỡ bám dày trên kiềng bếp cần tẩy dầu mỡ bếp gas đúng quy trình để không xước inox.</p>';
    const padGas = '<p>Xịt dung dịch tẩy kiềm dịu nhẹ lên bề mặt bếp đã nguội, ủ khoảng 5 phút rồi dùng khăn mềm lau sạch hoàn toàn.</p>';
    vi.stubGlobal('fetch', async () =>
      geminiOk(
        article({
          title: 'Cách tẩy dầu mỡ bếp gas sạch bóng an toàn tại nhà',
          seo_title: 'Cách tẩy dầu mỡ bếp gas cho mặt kính và inox',
          meta_description: 'Hướng dẫn tẩy dầu mỡ bếp gas nhanh chóng tại nhà: xử lý kiềng bếp, mâm chia lửa và mặt kính không trầy xước.',
          summary: 'Cách tẩy dầu mỡ bếp gas an toàn giúp sạch vết cháy khét lâu ngày trên kiềng và mặt kính.',
          primary_keyword: 'tẩy dầu mỡ bếp gas',
          image_alt: 'Cách tẩy dầu mỡ bếp gas inox và kính',
          content_html:
            `${pGas}<h2>Khi nào cần tẩy dầu mỡ bếp gas định kỳ</h2>${padGas.repeat(15)}` +
            `<h2>Quy trình tẩy dầu mỡ bếp gas từng bước</h2>${padGas.repeat(15)}` +
            `<h2>Sản phẩm gợi ý</h2><p>Dùng <a href="/san-pham/${degreaserSlug}">Tẩy dầu mỡ VKINNO</a> để tẩy dầu mỡ bếp gas.</p>${padGas.repeat(15)}`,
        }),
      ),
    );
    const rw = await api(env, `/blog/posts/${draftId}/rewrite`, { method: 'POST', body: '{}' }, admin);
    expect(rw.status).toBe(200);
    const rwData = (await rw.json()) as { data: { status: string; quality: { blocking: string[] }; result: { status: string } } };
    expect(rwData.data.result.status).toBe('ok');
    expect(rwData.data.status).toBe('review');
    expect(rwData.data.quality.blocking).toEqual([]);
  });

  it('rewrite chỉ rõ đoạn chứa cụm từ cấm ("tốt nhất") và thử tiếp model dự phòng khi vòng 3 gặp lỗi 503', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'k' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.image_enabled', '0')").run();
    const admin = await createUser(env.DB, 'ADMIN');
    const badSnippet = 'Khoang thao tác lý tưởng khoảng 40x40cm để kiểm soát độ ẩm tốt nhất khi lau.';
    const base = article();
    const badArticle = {
      ...base,
      content_html: `${base.content_html}<p>${badSnippet}</p>`,
    };

    stubFetch(() => geminiOk(badArticle));
    const gen = await runBlogGeneration(env, 'manual');
    const draftId = gen.post_id!;
    await env.DB.prepare("UPDATE blog_posts SET ai_model = 'gemini-3.5-flash-lite' WHERE id = ?").bind(draftId).run();

    const calls: { url: string; prompt: string }[] = [];
    stubFetch((body, url) => {
      const text = String((body.contents as Array<{ parts: Array<{ text: string }> }>)?.[0]?.parts?.[0]?.text ?? '');
      calls.push({ url, prompt: text });
      // Vòng 2 (gemini-3.5-flash-lite) giữ nguyên lỗi; vòng 3 thử model đầu (gemini-3.8-flash) trả 503; model kế tiếp sửa dứt điểm
      if (calls.length === 1) return geminiOk(badArticle);
      if (url.includes('gemini-3.8-flash')) {
        return new Response(JSON.stringify({ error: { message: 'high demand' } }), { status: 503 });
      }
      return geminiOk({
        ...badArticle,
        content_html: badArticle.content_html.replace('kiểm soát độ ẩm tốt nhất', 'kiểm soát độ ẩm ổn định'),
      });
    });

    const rw = await api(env, `/blog/posts/${draftId}/rewrite`, { method: 'POST', body: '{}' }, admin);
    expect(rw.status).toBe(200);
    const rwData = (await rw.json()) as { data: { status: string; quality: { blocking: string[] }; result: { status: string } } };
    expect(calls[0].prompt).toContain('kiểm soát độ ẩm tốt nhất');
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(rwData.data.result.status).toBe('ok');
    expect(rwData.data.quality.blocking).toEqual([]);
  });

  it('ghim bài viết hỗ trợ (is_pinned) luôn đứng đầu ở /cam-nang và trang chủ kể cả khi có bài mới hơn, giữ link nhóm Zalo', async () => {
    const HOME_SHELL = '<!doctype html><html><body><div id="home-blogshowcase-grid"><!--__VK_HOME_POSTS_START__--><!--__VK_HOME_POSTS_END__--></div></body></html>';
    const customAssets: Fetcher = {
      fetch: async (input: Request | string) => {
        const u = new URL(typeof input === 'string' ? input : input.url);
        if (u.pathname === '/') return new Response(HOME_SHELL, { headers: { 'Content-Type': 'text/html' } });
        if (u.pathname.startsWith('/vk-khung/')) return new Response(SHELL, { headers: { 'Content-Type': 'text/html' } });
        return new Response('404', { status: 404 });
      },
    } as unknown as Fetcher;

    const env = await blogEnv({ ASSETS: customAssets });
    const admin = await createUser(env.DB, 'ADMIN');

    // Tạo và đăng bài ghim hỗ trợ có gắn link nhóm Zalo
    const pinRes = await api(
      env,
      '/blog/posts',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Hỗ trợ kỹ thuật & Tham gia nhóm Zalo Tư vấn VKINNO',
          slug: 'ho-tro-tham-gia-nhom-zalo-tu-van-vkinno',
          summary: 'Cần tư vấn chọn dung dịch tẩy rửa an toàn cho bề mặt? Tham gia ngay nhóm Zalo hỗ trợ VKINNO.',
          content_html: '<p>Tham gia <a href="https://zalo.me/g/5ineweadf2x0zh2ogtao">nhóm Zalo Tư vấn VKINNO</a> để được kỹ thuật giải đáp.</p>',
          is_pinned: true,
        }),
      },
      admin,
    );
    expect(pinRes.status).toBe(201);
    const pinnedId = ((await pinRes.json()) as { data: { id: number } }).data.id;
    expect((await api(env, `/blog/posts/${pinnedId}/status`, { method: 'POST', body: JSON.stringify({ status: 'published', force: true }) }, admin)).status).toBe(200);

    // Chèn một bài khác có published_at mới hơn trong tương lai
    await env.DB.prepare(
      "INSERT INTO blog_posts (slug, title, seo_title, meta_description, summary, content_html, status, origin, word_count, is_pinned, published_at) VALUES ('bai-moi-hon', 'Bài mới hơn không ghim', 'Bài mới hơn', 'Mô tả', 'Tóm tắt', '<p>Nội dung</p>', 'published', 'ai', 1500, 0, '2099-01-01 00:00:00')",
    ).run();

    const listHtml = await (await get(env, '/cam-nang')).text();
    const posPinList = listHtml.indexOf('/cam-nang/ho-tro-tham-gia-nhom-zalo-tu-van-vkinno');
    const posNewList = listHtml.indexOf('/cam-nang/bai-moi-hon');
    expect(posPinList).toBeGreaterThan(-1);
    expect(posPinList).toBeLessThan(posNewList);
    expect(listHtml).toContain('Ghim · Hỗ trợ');

    const homeHtml = await (await get(env, '/')).text();
    const posPinHome = homeHtml.indexOf('/cam-nang/ho-tro-tham-gia-nhom-zalo-tu-van-vkinno');
    const posNewHome = homeHtml.indexOf('/cam-nang/bai-moi-hon');
    expect(posPinHome).toBeGreaterThan(-1);
    expect(posPinHome).toBeLessThan(posNewHome);
    expect(homeHtml).toContain('Ghim • Hỗ trợ');

    const detailHtml = await (await get(env, '/cam-nang/ho-tro-tham-gia-nhom-zalo-tu-van-vkinno')).text();
    expect(detailHtml).toContain('https://zalo.me/g/5ineweadf2x0zh2ogtao');
  });

  it('tự động chuyển tiếp qua gemini-3.1-flash-lite khi cả 3.5-flash-lite và 3.8-flash đều 503', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'AIzaMultiFallbackTest123456' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.image_enabled', '0')").run();
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.model', 'gemini-3.5-flash-lite') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
    const calledModels: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const m = String(input).match(/\/models\/([^:]+):generateContent/)?.[1] ?? '';
      calledModels.push(m);
      if (m === 'gemini-3.5-flash-lite' || m === 'gemini-3.8-flash') {
        return new Response(JSON.stringify({ error: { message: 'This model is currently experiencing high demand.' } }), { status: 503 });
      }
      return geminiOk(article());
    });

    const r = await runBlogDaily(env);
    expect(r.status).toBe('ok');
    expect(calledModels.slice(0, 3)).toEqual(['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-flash-lite']);
  });

  it('lỗi 503 không làm chủ đề bị đánh dấu failed và cron tự phục hồi được trong ngày khi Gemini hết nghẽn', async () => {
    const env = await blogEnv({ GEMINI_API_KEY: 'AIzaOutageRecoveryTest1234', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: 'c' });
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('blog.image_enabled', '0')").run();

    // Lượt 1 (02:00 VN): toàn bộ các model trả 503
    stubFetch(() => new Response(JSON.stringify({ error: { message: 'This model is currently experiencing high demand.' } }), { status: 503 }));
    const rErr = await runBlogDaily(env);
    expect(rErr.status).toBe('error');

    const topicAfter503 = await env.DB.prepare('SELECT status, attempts, last_error FROM blog_topics WHERE id = ?').bind(rErr.topic_id).first();
    expect(topicAfter503).toMatchObject({ status: 'pending', attempts: 0 });
    expect(String((topicAfter503 as { last_error: string }).last_error)).toContain('503');

    // Đặt nowMs ứng với 03:00 giờ VN và đặt created_at của bản ghi lỗi trước đó 35 phút
    const todayVn = vnToday();
    const retryNowMs = Date.parse(`${todayVn}T03:00:00+07:00`);
    const fakeCreatedPast = new Date(retryNowMs - 35 * 60_000).toISOString().replace('T', ' ').slice(0, 19);
    await env.DB.prepare("UPDATE blog_runs SET created_at = ? WHERE trigger = 'cron' AND status = 'error'").bind(fakeCreatedPast).run();
    stubFetch(() => geminiOk(article()));

    const retried = await maybeRetryFailedBlogCron(env, undefined, retryNowMs);
    expect(retried).not.toBeNull();
    expect(retried!.status).toBe('ok');

    const topicDone = await env.DB.prepare('SELECT status, post_id FROM blog_topics WHERE id = ?').bind(rErr.topic_id).first();
    expect(topicDone).toMatchObject({ status: 'used', post_id: retried!.post_id });
    // Đã thành công rồi thì lượt gọi lại sau phải bỏ qua
    expect(await maybeRetryFailedBlogCron(env, undefined, retryNowMs + 40 * 60_000)).toBeNull();
  });
});
