// API quản trị cẩm nang: /api/admin/blog/*. Chỉ ADMIN.
import { z } from 'zod';
import { idSchema, pageQuerySchema } from '../../src/shared/schemas';
import { products } from '../../src/data/products';
import { ApiError, ok, parseBody, parseQuery } from '../lib/http';
import { auditStmt } from '../admin/audit';
import { route } from '../admin/router';
import { MANUAL_RUNS_PER_DAY, buildVisualScenePrompt, cleanScenePrompt, generateAndSaveBlogCover, rewriteDraftPost, runBlogGeneration, vnToday } from './generate';
import { countWords, sanitizeArticleHtml, slugify } from './html';
import { scheduleIndexNow } from './indexnow';
import { GEMINI_KEY_RE, GEMINI_KEY_SETTING, encryptGeminiKey, getGeminiKey, last4 } from './gemini-key';
import { checkQuality } from './quality';
import { BLOG_PATH, SITE_URL, postUrl } from './render';
import { DEFAULT_IMAGE_MODEL, DEFAULT_IMAGE_STYLE, DEFAULT_SEO_GUIDELINES, parseJsonArray, readBlogSettings, type BlogPostRow, type FaqItem } from './store';

const ADMIN = { role: 'ADMIN' as const };
const BLOG = { permission: 'blog' as const };
const STATUSES = ['draft', 'review', 'published', 'archived'] as const;
const VALID_SKUS = new Set(products.map((p) => p.sku));
const LIST_COLS =
  'id, slug, title, status, origin, word_count, primary_keyword, is_pinned, published_at, created_at, updated_at, quality_notes, topic_id';

const postId = (params: Record<string, string>) => {
  const p = idSchema.safeParse(params.id);
  if (!p.success) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy bài viết.');
  return p.data;
};

async function loadPost(db: D1Database, id: number): Promise<BlogPostRow> {
  const row = await db.prepare('SELECT * FROM blog_posts WHERE id = ?').bind(id).first<BlogPostRow>();
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy bài viết.');
  return row;
}

async function activeCatalogSets(db: D1Database): Promise<{ skus: Set<string>; slugs: Set<string> }> {
  const rows = await db.prepare('SELECT sku, slug FROM products WHERE is_active = 1').all<{ sku: string; slug: string }>();
  if (rows.results.length === 0) {
    return { skus: VALID_SKUS, slugs: new Set(products.map((p) => p.slug)) };
  }
  return {
    skus: new Set(rows.results.map((r) => r.sku)),
    slugs: new Set(rows.results.map((r) => r.slug)),
  };
}

function qualityOf(
  row: Pick<BlogPostRow, 'slug' | 'title' | 'seo_title' | 'meta_description' | 'summary' | 'content_html' | 'primary_keyword' | 'faq_json' | 'image_alt'>,
  validProductSlugs?: ReadonlySet<string>,
) {
  return checkQuality(
    {
      slug: row.slug,
      title: row.title,
      seo_title: row.seo_title,
      meta_description: row.meta_description,
      summary: row.summary,
      content_html: row.content_html,
      primary_keyword: row.primary_keyword,
      image_alt: row.image_alt,
      faq: parseJsonArray<FaqItem>(row.faq_json),
    },
    [],
    validProductSlugs,
  );
}

// ---------- Bài viết ----------

const listQuery = pageQuerySchema.extend({ status: z.enum(STATUSES).optional() });

route(
  'GET',
  '/blog/posts',
  async ({ env, url }) => {
    const q = parseQuery(url, listQuery);
    const where = "WHERE (?1 IS NULL OR status = ?1) AND (?2 IS NULL OR title LIKE '%' || ?2 || '%' OR primary_keyword LIKE '%' || ?2 || '%')";
    const [items, total, counts] = await env.DB.batch([
      env.DB.prepare(
        `SELECT ${LIST_COLS} FROM blog_posts ${where} ORDER BY is_pinned DESC, CASE status WHEN 'review' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, COALESCE(published_at, created_at) DESC, id DESC LIMIT ?3 OFFSET ?4`,
      ).bind(q.status ?? null, q.q || null, q.page_size, (q.page - 1) * q.page_size),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM blog_posts ${where}`).bind(q.status ?? null, q.q || null),
      env.DB.prepare('SELECT status, COUNT(*) AS n FROM blog_posts GROUP BY status'),
    ]);
    return ok({
      items: items.results,
      total: (total.results[0] as { n: number }).n,
      page: q.page,
      page_size: q.page_size,
      counts: Object.fromEntries((counts.results as { status: string; n: number }[]).map((r) => [r.status, r.n])),
    });
  },
  BLOG,
);

route(
  'GET',
  '/blog/posts/:id',
  async ({ env, params }) => {
    const [row, cat] = await Promise.all([loadPost(env.DB, postId(params)), activeCatalogSets(env.DB)]);
    return ok({ ...row, quality: qualityOf(row, cat.slugs) });
  },
  BLOG,
);

const faqInput = z.array(z.object({ q: z.string().trim().min(1).max(300), a: z.string().trim().min(1).max(1500) })).max(10);
const postInput = z.object({
  title: z.string().trim().min(5).max(150),
  slug: z
    .string()
    .trim()
    .max(120)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Đường dẫn chỉ gồm chữ thường không dấu, số và gạch nối.'),
  seo_title: z.string().trim().max(120).default(''),
  meta_description: z.string().trim().max(300).default(''),
  summary: z.string().trim().max(600).default(''),
  content_html: z.string().max(200_000).default(''),
  faq: faqInput.default([]),
  image_url: z
    .string()
    .trim()
    .max(500)
    .regex(/^(\/[^\s"'<>]*|https:\/\/[^\s"'<>]+)?$/, 'Ảnh phải là đường dẫn /... hoặc https://...')
    .default(''),
  image_alt: z.string().trim().max(200).default(''),
  primary_keyword: z.string().trim().max(120).default(''),
  related_skus: z.array(z.string()).max(6).default([]),
  is_pinned: z
    .union([z.boolean(), z.number()])
    .transform((v) => (v ? 1 : 0))
    .default(0),
});

async function assertSlugFree(db: D1Database, slug: string, exceptId?: number) {
  const hit = await db
    .prepare('SELECT id FROM blog_posts WHERE slug = ? AND id <> ?')
    .bind(slug, exceptId ?? 0)
    .first();
  if (hit) throw new ApiError(409, 'SLUG_TAKEN', 'Đường dẫn này đã có bài khác dùng.');
}

function normalized(input: z.infer<typeof postInput>, validSkus: ReadonlySet<string> = VALID_SKUS) {
  const content = sanitizeArticleHtml(input.content_html);
  return {
    ...input,
    content_html: content,
    word_count: countWords(content),
    faq_json: JSON.stringify(input.faq),
    related_skus_json: JSON.stringify(input.related_skus.filter((s) => validSkus.has(s))),
  };
}

route(
  'POST',
  '/blog/posts',
  async ({ env, req, user }) => {
    const body = await parseBody(
      req,
      postInput.partial({ slug: true }).extend({ title: z.string().trim().min(5).max(150) }),
    );
    const slug = body.slug || slugify(body.title, 80);
    if (!slug) throw new ApiError(422, 'VALIDATION', 'Không tạo được đường dẫn từ tiêu đề.');
    await assertSlugFree(env.DB, slug);
    const cat = await activeCatalogSets(env.DB);
    const v = normalized(postInput.parse({ ...body, slug }), cat.skus);
    const res = await env.DB.prepare(
      `INSERT INTO blog_posts (slug, title, seo_title, meta_description, summary, content_html, faq_json, image_url, image_alt,
         primary_keyword, related_skus_json, is_pinned, status, origin, word_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', 'manual', ?)`,
    )
      .bind(v.slug, v.title, v.seo_title, v.meta_description, v.summary, v.content_html, v.faq_json, v.image_url, v.image_alt, v.primary_keyword, v.related_skus_json, v.is_pinned, v.word_count)
      .run();
    const id = Number(res.meta.last_row_id);
    await auditStmt(env.DB, user.id, 'blog.create', 'blog_posts', id, { slug: v.slug }).run();
    return ok({ id }, 201);
  },
  BLOG,
);

route(
  'PUT',
  '/blog/posts/:id',
  async ({ env, req, params, user, ctx }) => {
    const id = postId(params);
    const [before, cat] = await Promise.all([loadPost(env.DB, id), activeCatalogSets(env.DB)]);
    const v = normalized(await parseBody(req, postInput), cat.skus);
    await assertSlugFree(env.DB, v.slug, id);
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE blog_posts SET slug = ?, title = ?, seo_title = ?, meta_description = ?, summary = ?, content_html = ?,
           faq_json = ?, image_url = ?, image_alt = ?, primary_keyword = ?, related_skus_json = ?, is_pinned = ?, word_count = ?,
           updated_at = datetime('now') WHERE id = ?`,
      ).bind(v.slug, v.title, v.seo_title, v.meta_description, v.summary, v.content_html, v.faq_json, v.image_url, v.image_alt, v.primary_keyword, v.related_skus_json, v.is_pinned, v.word_count, id),
      auditStmt(env.DB, user.id, 'blog.update', 'blog_posts', id, {
        slug_changed: before.slug !== v.slug ? { from: before.slug, to: v.slug } : undefined,
        pinned_changed: before.is_pinned !== v.is_pinned ? { from: before.is_pinned, to: v.is_pinned } : undefined,
      }),
    ]);
    const row = await loadPost(env.DB, id);
    if (row.status === 'published') {
      const urls = [postUrl(row.slug), `${SITE_URL}${BLOG_PATH}`, `${SITE_URL}/`];
      if (before.slug !== v.slug) urls.push(postUrl(before.slug));
      scheduleIndexNow(env, urls, ctx);
    }
    return ok({ ...row, quality: qualityOf(row, cat.slugs) });
  },
  BLOG,
);

const statusInput = z.object({ status: z.enum(STATUSES), force: z.boolean().default(false) });

route(
  'POST',
  '/blog/posts/:id/status',
  async ({ env, req, params, user, ctx }) => {
    const id = postId(params);
    const row = await loadPost(env.DB, id);
    const { status, force } = await parseBody(req, statusInput);
    if (status === 'published' && row.status !== 'published') {
      const cat = await activeCatalogSets(env.DB);
      const q = qualityOf(row, cat.slugs);
      if (q.blocking.length && !force) {
        throw new ApiError(422, 'QUALITY', 'Bài chưa đạt kiểm tra chất lượng.', { blocking: q.blocking });
      }
    }
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE blog_posts SET status = ?, published_at = CASE WHEN ? = 'published' AND published_at IS NULL THEN datetime('now') ELSE published_at END,
           updated_at = datetime('now') WHERE id = ?`,
      ).bind(status, status, id),
      auditStmt(env.DB, user.id, 'blog.status', 'blog_posts', id, { from: row.status, to: status, force }),
    ]);
    const updated = await loadPost(env.DB, id);
    if (status === 'published' || row.status === 'published') {
      scheduleIndexNow(env, [postUrl(updated.slug), `${SITE_URL}${BLOG_PATH}`, `${SITE_URL}/`], ctx);
    }
    return ok(updated);
  },
  BLOG,
);

route(
  'DELETE',
  '/blog/posts/:id',
  async ({ env, params, user }) => {
    const id = postId(params);
    const row = await loadPost(env.DB, id);
    if (row.status === 'published') throw new ApiError(409, 'PUBLISHED', 'Gỡ bài (chuyển "Lưu trữ") trước khi xoá.');
    await env.DB.batch([
      env.DB.prepare("UPDATE blog_topics SET post_id = NULL, updated_at = datetime('now') WHERE post_id = ?").bind(id),
      env.DB.prepare('DELETE FROM blog_posts WHERE id = ?').bind(id),
      auditStmt(env.DB, user.id, 'blog.delete', 'blog_posts', id, { slug: row.slug, title: row.title }),
    ]);
    return ok({ id });
  },
  BLOG,
);

// ---------- Chủ đề ----------

const topicQuery = pageQuerySchema.extend({ status: z.enum(['pending', 'used', 'failed', 'skipped']).optional() });

route(
  'GET',
  '/blog/topics',
  async ({ env, url }) => {
    const q = parseQuery(url, topicQuery);
    const where = 'WHERE (?1 IS NULL OR t.status = ?1)';
    const [items, total] = await env.DB.batch([
      env.DB.prepare(
        `SELECT t.*, p.title AS post_title FROM blog_topics t LEFT JOIN blog_posts p ON p.id = t.post_id ${where}
         ORDER BY CASE t.status WHEN 'pending' THEN 0 WHEN 'failed' THEN 1 ELSE 2 END, t.priority ASC, t.id ASC LIMIT ?2 OFFSET ?3`,
      ).bind(q.status ?? null, q.page_size, (q.page - 1) * q.page_size),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM blog_topics t ${where}`).bind(q.status ?? null),
    ]);
    return ok({ items: items.results, total: (total.results[0] as { n: number }).n, page: q.page, page_size: q.page_size });
  },
  BLOG,
);

const topicInput = z.object({
  primary_keyword: z.string().trim().min(3).max(120),
  angle: z.string().trim().max(500).default(''),
  cluster: z.string().trim().max(60).default(''),
  related_skus: z.array(z.string()).max(4).default([]),
  priority: z.number().int().min(0).max(100000).default(1000),
});

route(
  'POST',
  '/blog/topics',
  async ({ env, req, user }) => {
    const t = await parseBody(req, topicInput);
    const dup = await env.DB.prepare('SELECT id FROM blog_topics WHERE lower(primary_keyword) = lower(?)').bind(t.primary_keyword).first();
    if (dup) throw new ApiError(409, 'DUPLICATE', 'Từ khoá này đã có trong hàng đợi.');
    const res = await env.DB.prepare(
      'INSERT INTO blog_topics (primary_keyword, angle, cluster, related_skus_json, priority) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(t.primary_keyword, t.angle, t.cluster, JSON.stringify(t.related_skus.filter((s) => VALID_SKUS.has(s))), t.priority)
      .run();
    const id = Number(res.meta.last_row_id);
    await auditStmt(env.DB, user.id, 'blog.topic.create', 'blog_topics', id, { keyword: t.primary_keyword }).run();
    return ok({ id }, 201);
  },
  BLOG,
);

const topicPatch = z.object({
  status: z.enum(['pending', 'skipped']).optional(),
  priority: z.number().int().min(0).max(100000).optional(),
});

route(
  'PUT',
  '/blog/topics/:id',
  async ({ env, req, params, user }) => {
    const id = postId(params);
    const patch = await parseBody(req, topicPatch);
    const row = await env.DB.prepare('SELECT * FROM blog_topics WHERE id = ?').bind(id).first<{ status: string }>();
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy chủ đề.');
    if (row.status === 'used' && patch.status) throw new ApiError(409, 'USED', 'Chủ đề đã viết bài, không đổi trạng thái được.');
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE blog_topics SET status = COALESCE(?, status), priority = COALESCE(?, priority),
           attempts = CASE WHEN ? = 'pending' THEN 0 ELSE attempts END, updated_at = datetime('now') WHERE id = ?`,
      ).bind(patch.status ?? null, patch.priority ?? null, patch.status ?? null, id),
      auditStmt(env.DB, user.id, 'blog.topic.update', 'blog_topics', id, patch),
    ]);
    return ok({ id });
  },
  BLOG,
);

route(
  'DELETE',
  '/blog/topics/:id',
  async ({ env, params, user }) => {
    const id = postId(params);
    const row = await env.DB.prepare('SELECT status FROM blog_topics WHERE id = ?').bind(id).first<{ status: string }>();
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy chủ đề.');
    if (row.status === 'used') throw new ApiError(409, 'USED', 'Chủ đề đã viết bài, không xoá được.');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM blog_topics WHERE id = ?').bind(id),
      auditStmt(env.DB, user.id, 'blog.topic.delete', 'blog_topics', id, {}),
    ]);
    return ok({ id });
  },
  BLOG,
);

// ---------- Cài đặt & chạy ----------

route(
  'GET',
  '/blog/status',
  async ({ env }) => {
    const settings = await readBlogSettings(env.DB);
    const gemini = await getGeminiKey(env);
    const [runs, pending, manual] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM blog_runs ORDER BY id DESC LIMIT 10'),
      env.DB.prepare("SELECT COUNT(*) AS n FROM blog_topics WHERE status = 'pending'"),
      env.DB.prepare("SELECT COUNT(*) AS n FROM blog_runs WHERE run_date = ? AND trigger = 'manual' AND status <> 'skipped'").bind(vnToday()),
    ]);
    return ok({
      enabled: settings.enabled,
      auto_publish: settings.autoPublish,
      model: settings.model,
      author: settings.author,
      image_enabled: settings.imageEnabled,
      image_model: settings.imageModel,
      image_style: settings.imageStyle,
      seo_guidelines: settings.seoGuidelines,
      default_seo_guidelines: DEFAULT_SEO_GUIDELINES,
      default_image_style: DEFAULT_IMAGE_STYLE,
      has_api_key: Boolean(gemini),
      key_source: gemini?.source ?? null,
      key_last4: gemini ? last4(gemini.key) : null,
      pending_topics: (pending.results[0] as { n: number }).n,
      manual_runs_today: (manual.results[0] as { n: number }).n,
      manual_runs_limit: MANUAL_RUNS_PER_DAY,
      runs: runs.results,
    });
  },
  BLOG,
);

const MODEL_RE = /^[a-z0-9][a-z0-9.\-]{1,63}$/;
const IMAGE_MODEL_RE = /^(?:@cf\/[a-z0-9][a-z0-9.\-/]{1,95}|[a-z0-9][a-z0-9.\-]{1,63})$/;
const settingsInput = z.object({
  enabled: z.boolean(),
  auto_publish: z.boolean(),
  model: z.string().trim().regex(MODEL_RE, 'Tên model không hợp lệ (vd. gemini-3.8-flash).'),
  author: z.string().trim().min(2).max(120),
  image_enabled: z.boolean().optional().default(true),
  image_model: z
    .string()
    .trim()
    .regex(IMAGE_MODEL_RE, 'Tên model ảnh không hợp lệ (vd. @cf/black-forest-labs/flux-2-klein-4b hoặc gemini-3.1-flash-image).')
    .optional()
    .default(DEFAULT_IMAGE_MODEL),
  image_style: z.string().trim().max(500).optional().default(DEFAULT_IMAGE_STYLE),
  seo_guidelines: z.string().trim().max(4000).optional().default(DEFAULT_SEO_GUIDELINES),
});

route(
  'PUT',
  '/blog/settings',
  async ({ env, req, user }) => {
    const s = await parseBody(req, settingsInput);
    const upsert = (key: string, value: string) =>
      env.DB.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value);
    await env.DB.batch([
      upsert('blog.enabled', s.enabled ? '1' : '0'),
      upsert('blog.auto_publish', s.auto_publish ? '1' : '0'),
      upsert('blog.model', s.model),
      upsert('blog.author', s.author),
      upsert('blog.image_enabled', s.image_enabled ? '1' : '0'),
      upsert('blog.image_model', s.image_model),
      upsert('blog.image_style', s.image_style),
      upsert('blog.seo_guidelines', s.seo_guidelines),
      auditStmt(env.DB, user.id, 'blog.settings', 'app_settings', 'blog', {
        enabled: s.enabled,
        auto_publish: s.auto_publish,
        model: s.model,
        image_enabled: s.image_enabled,
        image_model: s.image_model,
      }),
    ]);
    return ok(s);
  },
  BLOG,
);

route(
  'POST',
  '/blog/posts/:id/generate-image',
  async ({ env, params, user }) => {
    const id = postId(params);
    const row = await loadPost(env.DB, id);
    const settings = await readBlogSettings(env.DB);
    const usesCf = settings.imageModel.startsWith('@cf/');
    const gemini = await getGeminiKey(env);
    const hasCf = Boolean(env.CF_ACCOUNT_ID && env.CF_AI_TOKEN);
    if (!usesCf && !gemini && !hasCf) {
      throw new ApiError(503, 'NO_API_KEY', 'Chưa có khoá tạo ảnh (Gemini hoặc Cloudflare Workers AI).');
    }
    if (usesCf && !hasCf) {
      throw new ApiError(503, 'NO_CF_AI', 'Máy chủ chưa cấu hình CF_ACCOUNT_ID / CF_AI_TOKEN cho Cloudflare Workers AI.');
    }
    if (!env.FILES) throw new ApiError(503, 'STORAGE_DISABLED', 'Chưa bật kho lưu trữ ảnh trên máy chủ.');
    const relatedSkus = parseJsonArray<string>(row.related_skus_json);
    const subject = row.primary_keyword ? `${row.primary_keyword} ${row.title}` : row.title;
    const prompt = cleanScenePrompt(buildVisualScenePrompt(subject, relatedSkus), settings.imageStyle, subject);
    const saved = await generateAndSaveBlogCover({
      env,
      apiKey: gemini?.key ?? '',
      model: settings.imageModel,
      prompt,
    });
    if (!saved) throw new ApiError(502, 'IMAGE_FAILED', 'Không tạo được ảnh AI.');
    await env.DB.batch([
      env.DB.prepare("UPDATE blog_posts SET image_url = ?, updated_at = datetime('now') WHERE id = ?").bind(saved.url, id),
      auditStmt(env.DB, user.id, 'blog.post.generate_image', 'blog_posts', id, { url: saved.url, size: saved.size }),
    ]);
    return ok({ image_url: saved.url, size: saved.size, original_size: saved.originalSize });
  },
  BLOG,
);

route(
  'POST',
  '/blog/posts/:id/rewrite',
  async ({ env, params, user, ctx }) => {
    const id = postId(params);
    const result = await rewriteDraftPost(env, id, ctx);
    const [row, cat] = await Promise.all([loadPost(env.DB, id), activeCatalogSets(env.DB)]);
    await auditStmt(env.DB, user.id, 'blog.rewrite', 'blog_posts', id, {
      status: result.status,
      post_status: result.post_status,
    }).run();
    return ok({ ...row, quality: qualityOf(row, cat.slugs), result });
  },
  BLOG,
);

route(
  'POST',
  '/blog/generate',
  async ({ env, ctx }) => {
    const r = await runBlogGeneration(env, 'manual', ctx);
    return ok(r);
  },
  BLOG,
);

// ---------- Khoá Gemini nhập trong admin (mã hoá AES-GCM; không bao giờ trả khoá đầy đủ) ----------

route(
  'GET',
  '/blog/gemini-key',
  async ({ env }) => {
    const g = await getGeminiKey(env);
    return ok({ configured: Boolean(g), source: g?.source ?? null, last4: g ? last4(g.key) : null });
  },
  ADMIN,
);

const keyInput = z.object({
  key: z
    .string()
    .trim()
    .regex(GEMINI_KEY_RE, 'Khoá không đúng định dạng (chỉ chữ, số, "-" và "_", dài 20–200 ký tự).'),
});

route(
  'PUT',
  '/blog/gemini-key',
  async ({ env, req, user }) => {
    if (!env.ADMIN_SESSION_SECRET) {
      throw new ApiError(503, 'NO_SECRET', 'Máy chủ thiếu ADMIN_SESSION_SECRET nên không mã hoá được khoá.');
    }
    const { key } = await parseBody(req, keyInput, 4096);
    const stored = await encryptGeminiKey(key, env.ADMIN_SESSION_SECRET);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(
        GEMINI_KEY_SETTING,
        stored,
      ),
      auditStmt(env.DB, user.id, 'blog.gemini_key.set', 'app_settings', 'blog.gemini_key', { action: 'đổi khoá Gemini', last4: last4(key) }),
    ]);
    return ok({ configured: true, source: 'admin', last4: last4(key) });
  },
  ADMIN,
);

route(
  'DELETE',
  '/blog/gemini-key',
  async ({ env, user }) => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM app_settings WHERE key = ?').bind(GEMINI_KEY_SETTING),
      auditStmt(env.DB, user.id, 'blog.gemini_key.delete', 'app_settings', 'blog.gemini_key', { action: 'xoá khoá Gemini nhập trong admin' }),
    ]);
    const g = await getGeminiKey(env);
    return ok({ configured: Boolean(g), source: g?.source ?? null, last4: g ? last4(g.key) : null });
  },
  ADMIN,
);

route(
  'POST',
  '/blog/gemini-key/test',
  async ({ env }) => {
    const g = await getGeminiKey(env);
    if (!g) return ok({ ok: false, message: 'Chưa có khoá Gemini.' });
    const scrub = (s: string) => s.split(g.key).join('***');
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
        headers: { 'x-goog-api-key': g.key },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return ok({ ok: true, message: `Khoá …${last4(g.key)} hoạt động.`, source: g.source });
      let detail = `HTTP ${res.status}`;
      try {
        const j = (await res.json()) as { error?: { message?: string } };
        if (j.error?.message) detail = j.error.message.slice(0, 200);
      } catch {
        /* giữ HTTP status */
      }
      return ok({ ok: false, message: scrub(`Gemini từ chối khoá (${detail}).`), source: g.source });
    } catch (e) {
      const msg = e instanceof Error && e.name === 'TimeoutError' ? 'Quá 10 giây không phản hồi.' : 'Không kết nối được tới Gemini.';
      return ok({ ok: false, message: msg, source: g.source });
    }
  },
  ADMIN,
);
