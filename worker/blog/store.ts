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
  is_pinned?: number;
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

/** Bài đã đăng: bài ghim lên đầu, sau đó mới nhất trước. */
export async function listPublished(
  db: D1Database,
  limit: number,
  offset = 0,
): Promise<{ rows: BlogPostRow[]; total: number }> {
  const [rows, total] = await db.batch([
    db
      .prepare(
        "SELECT * FROM blog_posts WHERE status = 'published' ORDER BY is_pinned DESC, published_at DESC, id DESC LIMIT ? OFFSET ?",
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
      "SELECT slug, updated_at, published_at FROM blog_posts WHERE status = 'published' ORDER BY is_pinned DESC, published_at DESC, id DESC",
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

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_IMAGE_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
export const DEFAULT_IMAGE_STYLE =
  'Ảnh chụp thực tế sáng sủa, sạch sẽ trong gia đình/công trình Việt Nam, ánh sáng tự nhiên, bố cục 16:9 cân đối, không tự vẽ chữ hay logo giả.';
export const DEFAULT_SEO_GUIDELINES = [
  '- Áp dụng chuẩn Google E-E-A-T (Who/How/Why): nêu rõ kinh nghiệm thực chiến tại công trình/xe/nhà ở Việt Nam, tỷ lệ pha, thời gian ủ (2–5 phút) và danh mục bề mặt an toàn/cấm dùng.',
  '- Chuẩn GEO / AI Search (30% đầu trang): mở bài 40–60 chữ trả lời trực diện ý định tìm kiếm + chèn ngay 1 khối Tóm tắt nhanh (<blockquote>) chứa thông số thực tế dễ trích dẫn; mỗi H2 có 1 câu chốt Answer-First 40–60 chữ.',
  '- Độ sâu chuyên đề 1.500–2.000 chữ với 5–7 thẻ H2 (có H2 dạng câu hỏi) + BẮT BUỘC có ít nhất 1 bảng so sánh (<table>) rõ tiêu chí (cách dân gian vs chuyên dụng, hoặc mức bám cặn – tỷ lệ pha – thời gian ủ) và quy trình từng bước (<ol>).',
  '- Từ khoá chính xuất hiện tự nhiên trong Tiêu đề H1, SEO Title, 100 chữ đầu, ít nhất 1 thẻ H2 và Alt ảnh; SEO Title ≤ 60 ký tự; Meta Description 140–160 ký tự có CTA riêng, không mở đầu lặp lại SEO Title.',
  '- Chèn 2–3 link nội bộ (<a href="/san-pham/...">) với anchor text mô tả rõ tên/công dụng sản phẩm VKINNO trong phần giải pháp & kết bài; đoạn văn ngắn 2–4 câu dễ đọc trên di động.',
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
