// Truy cập D1 cho cẩm nang: đọc bài đã đăng, cài đặt blog.

export type BlogStatus = 'draft' | 'review' | 'published' | 'archived';

export interface BlogPostRow {
  id: number;
  slug: string;
  title: string;
  seo_title: string;
  meta_description: string;
  summary: string;
  content_html: string;
  faq_json: string;
  image_url: string;
  image_alt: string;
  primary_keyword: string;
  secondary_keywords_json: string;
  related_skus_json: string;
  sources_json: string;
  status: BlogStatus;
  origin: 'manual' | 'ai';
  ai_model: string | null;
  topic_id: number | null;
  word_count: number;
  quality_notes: string;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FaqItem {
  q: string;
  a: string;
}

export interface SourceItem {
  url: string;
  title: string;
}

/** Đọc mảng JSON trong cột TEXT; hỏng thì trả mảng rỗng. */
export function parseJsonArray<T>(raw: string | null | undefined): T[] {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

export async function getPostBySlug(db: D1Database, slug: string): Promise<BlogPostRow | null> {
  return db.prepare('SELECT * FROM blog_posts WHERE slug = ?').bind(slug).first<BlogPostRow>();
}

/** Bài đã đăng, mới nhất trước. */
export async function listPublished(
  db: D1Database,
  limit: number,
  offset = 0,
): Promise<{ rows: BlogPostRow[]; total: number }> {
  const [rows, total] = await db.batch([
    db
      .prepare(
        "SELECT * FROM blog_posts WHERE status = 'published' ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?",
      )
      .bind(limit, offset),
    db.prepare("SELECT COUNT(*) AS n FROM blog_posts WHERE status = 'published'"),
  ]);
  return { rows: rows.results as BlogPostRow[], total: (total.results[0] as { n: number }).n };
}

/** Slug + ngày cập nhật của mọi bài đã đăng (cho sitemap). */
export async function listPublishedForSitemap(
  db: D1Database,
): Promise<{ slug: string; updated_at: string; published_at: string | null }[]> {
  const r = await db
    .prepare(
      "SELECT slug, updated_at, published_at FROM blog_posts WHERE status = 'published' ORDER BY published_at DESC, id DESC",
    )
    .all<{ slug: string; updated_at: string; published_at: string | null }>();
  return r.results;
}

export interface BlogSettings {
  enabled: boolean;
  autoPublish: boolean;
  model: string;
  author: string;
  imageEnabled: boolean;
  imageModel: string;
  imageStyle: string;
  seoGuidelines: string;
}

export const DEFAULT_MODEL = 'gemini-3.8-flash';
export const DEFAULT_IMAGE_MODEL = 'gemini-3.1-flash-image';
export const DEFAULT_IMAGE_STYLE =
  'Ảnh chụp thực tế sáng sủa, sạch sẽ trong gia đình/công trình Việt Nam, ánh sáng tự nhiên, bố cục 16:9, không chèn chữ hay logo giả.';
export const DEFAULT_SEO_GUIDELINES = [
  '- Áp dụng chuẩn Google E-E-A-T (Who/How/Why): nêu rõ trải nghiệm thực tế, tỷ lệ pha, thời gian ủ và bề mặt an toàn/cấm dùng.',
  '- Answer-First (GEO): trả lời trực diện câu hỏi chính ngay 2–3 câu đầu; mỗi H2 có 1 câu tóm tắt rõ ràng để Google/AI dễ trích dẫn.',
  '- Từ khoá chính xuất hiện tự nhiên trong Tiêu đề, SEO Title, 100 chữ đầu và ít nhất 1 thẻ H2; không nhồi từ khoá.',
  '- SEO Title ≤ 60 ký tự; Meta Description 140–160 ký tự khác biệt với SEO Title (không lặp lại nguyên văn tiêu đề).',
  '- Đoạn văn ngắn 2–4 câu dễ đọc trên di động; kết bài có lời khuyên thực tế và CTA nhẹ nhàng xem sản phẩm VKINNO.',
].join('\n');

export async function readBlogSettings(db: D1Database): Promise<BlogSettings> {
  const r = await db
    .prepare("SELECT key, value FROM app_settings WHERE key LIKE 'blog.%'")
    .all<{ key: string; value: string }>();
  const s = new Map(r.results.map((x) => [x.key, x.value]));
  return {
    enabled: s.get('blog.enabled') !== '0',
    autoPublish: s.get('blog.auto_publish') === '1',
    model: (s.get('blog.model') || DEFAULT_MODEL).trim(),
    author: (s.get('blog.author') || 'Phòng Kỹ thuật VKINNO').trim(),
    imageEnabled: s.get('blog.image_enabled') !== '0',
    imageModel: (s.get('blog.image_model') || DEFAULT_IMAGE_MODEL).trim(),
    imageStyle: (s.get('blog.image_style') ?? DEFAULT_IMAGE_STYLE).trim(),
    seoGuidelines: (s.get('blog.seo_guidelines') ?? DEFAULT_SEO_GUIDELINES).trim(),
  };
}

/** "2026-11-16 09:00:00" (UTC trong D1) → ISO 8601 có múi giờ. */
export function sqlToIso(s: string | null | undefined): string {
  if (!s) return new Date(0).toISOString();
  const iso = s.includes('T') ? s : `${s.replace(' ', 'T')}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
}
