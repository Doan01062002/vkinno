// Tự viết bài cẩm nang bằng Gemini: lấy 1 chủ đề trong hàng đợi → gọi Gemini → kiểm tra → lưu.
// Cron 02:00 giờ VN (tối đa 1 lần thành công/ngày) hoặc nút "Viết thử ngay" (tối đa 3 lần/ngày).
import { z } from 'zod';
import { products } from '../../src/data/products';
import type { Env } from '../lib/env';
import { ApiError } from '../lib/http';
import { sendTelegramAlert } from '../lib/notify';
import { extractJson, GeminiError, generateCloudflareImage, generateImage, generateJson } from './gemini';
import { getGeminiKey } from './gemini-key';
import { countWords, esc, sanitizeArticleHtml, slugify } from './html';
import { scheduleIndexNow } from './indexnow';
import { checkQuality, dedupeDuplicateProductLinks, stripInvisibleChars, unwrapExternalLinks } from './quality';
import { BLOG_PATH, SITE_URL, postUrl } from './render';
import { parseJsonArray, readBlogSettings } from './store';
import { loadResolvedCatalog, type ResolvedCatalogProduct } from '../lib/catalog';

export const MANUAL_RUNS_PER_DAY = 3;
const MAX_ATTEMPTS = 3;
const VALID_SKUS = new Set(products.map((p) => p.sku));

/** Ngày hiện tại theo giờ Việt Nam (UTC+7), dạng YYYY-MM-DD. */
export function vnToday(now = Date.now()): string {
  return new Date(now + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export interface TopicRow {
  id: number;
  primary_keyword: string;
  angle: string;
  cluster: string;
  related_skus_json: string;
  priority: number;
  status: string;
  attempts: number;
}

const inlineImageSchema = z.object({
  after_h2: z.number().int().min(1).max(10).optional().default(2),
  prompt: z.string().trim().min(15).max(500),
  alt: z.string().trim().min(5).max(200),
  caption: z.string().trim().min(5).max(240),
});

const articleSchema = z.object({
  title: z.string().trim().min(10).max(150),
  seo_title: z.string().trim().min(5).max(120),
  slug: z.string().trim().max(150).optional().default(''),
  meta_description: z.string().trim().min(30).max(300),
  summary: z.string().trim().min(20).max(500),
  primary_keyword: z.string().trim().max(120).optional().default(''),
  secondary_keywords: z.array(z.string().trim().max(120)).max(10).optional().default([]),
  content_html: z.string().min(500).max(120_000),
  faq: z
    .array(z.object({ q: z.string().trim().min(5).max(300), a: z.string().trim().min(5).max(1200) }))
    .max(8)
    .optional()
    .default([]),
  image_alt: z.string().trim().max(200).optional().default(''),
  image_prompt: z.string().trim().max(600).optional().default(''),
  inline_images: z.array(inlineImageSchema).max(3).optional().default([]),
  related_skus: z.array(z.string().trim()).max(6).optional().default([]),
});

export type Article = z.infer<typeof articleSchema>;

function productFacts(skus: string[], liveProducts?: readonly ResolvedCatalogProduct[]): string {
  const source = (liveProducts && liveProducts.length > 0 ? liveProducts : products).filter((p) =>
    'is_active' in p ? p.is_active === 1 : true,
  );
  const pick = source.filter((p) => skus.includes(p.sku));
  const list = pick.length ? pick : source.filter((p) => !p.is_combo);
  return JSON.stringify(
    list.map((p) => ({
      sku: p.sku,
      ten: p.name,
      duong_dan: `/san-pham/${p.slug}`,
      mo_ta_ngan: 'short_description' in p ? p.short_description : '',
      thanh_phan: p.ingredients,
      dac_tinh: p.biochemical_features,
      cach_dung: p.usage_instructions,
      thoi_gian_u: p.dwell_time_note,
      be_mat_khong_dung: p.prohibited_surfaces,
      an_toan: p.safety_notes,
      dung_tich_ml: p.volume_ml,
    })),
    null,
    1,
  );
}

export const SYSTEM_PROMPT = `Bạn là biên tập viên kỹ thuật cao cấp của VKINNO (Công ty TNHH Công nghệ Vĩnh Khang, Hà Nội) — nhà sản xuất chất tẩy rửa nền nước Deion: vệ sinh tấm pin mặt trời, tẩy cặn canxi, tẩy dầu mỡ bếp, lau kính, chăm sóc kính ô tô.
Nhiệm vụ: viết MỘT bài hướng dẫn chuyên sâu tiếng Việt chuẩn Google E-E-A-T & GEO (AI Search Optimization), đủ chiều sâu để đứng top Google & được AI Overviews/ChatGPT trích dẫn cho từ khoá được giao mà không vi phạm chính sách spam của Google.

Quy tắc bắt buộc (chuẩn SEO & GEO):
1. BÁM SÁT TỪ KHOÁ CHÍNH (bắt buộc kiểm duyệt):
   - TỪ KHOÁ CHÍNH phải giữ ĐÚNG NGUYÊN VĂN (không cắt chữ, không đảo thứ tự từ) và có mặt trong:
     (a) title (H1, ≤ 70 ký tự),
     (b) seo_title (≤ 60 ký tự, ưu tiên đặt TỪ KHOÁ CHÍNH lên đầu tiêu đề, không chứa chữ VKINNO),
     (c) meta_description (140–160 ký tự) & summary (sapo),
     (d) CÂU ĐẦU TIÊN (trong 30 chữ đầu của content_html),
     (e) ÍT NHẤT 2 thẻ <h2> (1 H2 về quy trình/hướng dẫn xử lý + 1 H2 về dấu hiệu hoặc bảng so sánh),
     (f) image_alt ảnh bìa, ít nhất 1 ảnh inline_images và ít nhất 1 câu hỏi faq.q.
   - Tần suất xuất hiện nguyên văn cụm TỪ KHOÁ CHÍNH trong toàn bài dài 1.500–2.000 chữ phải đạt 5–8 lần tự nhiên (KHÔNG dưới 4 lần và KHÔNG nhồi nhét quá 12 lần), kết hợp tự nhiên các từ khoá phụ liên quan.
2. Answer-First (30% đầu trang): 2–3 câu đầu (40–60 chữ) PHẢI định nghĩa/trả lời thẳng câu hỏi tìm kiếm kèm nguyên văn TỪ KHOÁ CHÍNH. Ngay sau đoạn mở đầu, BẮT BUỘC đặt 1 khối <blockquote> tóm tắt nhanh: tỷ lệ pha, thời gian ủ (2–5 phút), dụng cụ cần chuẩn bị và bề mặt an toàn/cấm dùng — viết ngắn gọn, dễ trích dẫn nguyên khối.
3. Độ sâu bắt buộc 1.500–2.000 chữ (KHÔNG viết sơ sài dưới 1.400 chữ). Gồm 5–7 thẻ <h2> rõ ràng (nên có tiêu đề dạng câu hỏi tự nhiên khớp truy vấn người dùng), mỗi <h2> dài 220–320 chữ và mở đầu bằng 1 câu chốt Answer-First:
   - H2 #1: Dấu hiệu nhận biết, nguyên nhân kỹ thuật & hậu quả nếu để lâu (lồng ghép từ khoá chính tự nhiên).
   - H2 #2: BẮT BUỘC có 1 bảng so sánh (<table> có <thead>/<tbody>) đối chiếu phương pháp dân gian tại nhà (giấm, chanh, baking soda, kem đánh răng, nước rửa chén...) với dung dịch chuyên dụng về hiệu quả gốc bẩn, độ an toàn vật liệu/gioăng/lớp phủ và thời gian xử lý.
   - H2 #3: Chuẩn bị dụng cụ & điều kiện thi công (nhiệt độ bề mặt, kiểm tra góc khuất, găng tay).
   - H2 #4: Quy trình thực hiện chuẩn từng bước dạng danh sách <ol> đánh số (tiêu đề H2 chứa từ khoá chính; nêu rõ định lượng, kích thước khoang xử lý 40×40cm, thời gian chờ ngấm 2–5 phút, cách xả sạch & lau khô).
   - H2 #5: Sai lầm thường gặp & danh mục bề mặt TUYỆT ĐỐI KHÔNG DÙNG (lấy đúng từ DỮ KIỆN SẢN PHẨM).
   - H2 #6: Tần suất bảo dưỡng định kỳ & khi nào nên dùng sản phẩm VKINNO chuyên dụng + kết luận 2–3 câu.
4. Nêu trung thực cả mẹo tự làm kèm giới hạn/rủi ro cụ thể (ví dụ hạt mài gây xước dăm, giấm không nhũ hóa được dầu gốc khói xe...).
5. Nhắc và chèn 2–3 link nội bộ (<a href="/san-pham/..."> hoặc <a href="/cam-nang/...">) một cách tự nhiên. MỖI URL sản phẩm chỉ chèn TỐI ĐA 1 LẦN duy nhất trong bài (tuyệt đối không gắn 2 link trỏ tới cùng 1 sản phẩm; nếu muốn đặt nhiều link, hãy chọn thêm sản phẩm combo/dụng cụ phù hợp khác trong DỮ KIỆN SẢN PHẨM hoặc bài Cẩm nang liên quan). Dùng anchor text mô tả rõ tên/công dụng thay vì "tại đây". Thông tin sản phẩm CHỈ lấy từ DỮ KIỆN SẢN PHẨM, viết khách quan ("theo hướng dẫn của nhà sản xuất", "khi pha đúng tỷ lệ").
6. KHÔNG bịa số liệu, nghiên cứu, chứng nhận, tên chuyên gia hay trích dẫn. Tuyệt đối KHÔNG viết các từ: "số 1", "100%", "99,9%", "tốt nhất", "hiệu quả nhất", "rẻ nhất", "chữa khỏi", "diệt sạch", "vĩnh viễn", "thần kỳ" ngay cả trong câu phủ định (ví dụ không viết "hỏng vĩnh viễn" hay "sạch 100%", hãy viết "hư hỏng khó phục hồi", "làm sạch tối ưu"). Không hạ thấp thương hiệu khác. Không chèn link ra website ngoài.
7. Văn phong: xưng "bạn", câu ngắn 15–20 chữ, đoạn văn 2–4 câu rõ ý; tránh tuyệt đối văn mẫu sáo rỗng ("trong thế giới hiện đại", "hãy cùng khám phá", "không thể phủ nhận", "hành trình") và tránh câu kết sáo rỗng.
8. content_html CHỈ dùng thẻ: p, h2, h3, ul, ol, li, strong, em, a, table, thead, tbody, tr, th, td, blockquote. Không dùng h1, br, img, class, style. KHÔNG đưa FAQ vào content_html (ảnh minh hoạ sẽ được hệ thống sinh tự động từ image_prompt và inline_images rồi tự động chèn đúng vị trí H2).
9. Có thể link tới bài cẩm nang đã có (danh sách BÀI ĐÃ CÓ) bằng <a href="/cam-nang/slug"> nếu thật sự liên quan để củng cố cụm chủ đề (Topic Cluster). Không viết trùng ý bài đã có.

Trả về DUY NHẤT một đối tượng JSON với các khoá:
{"title": "tiêu đề H1 ≤ 70 ký tự, chứa từ khoá chính",
 "seo_title": "thẻ title ≤ 60 ký tự, không chứa chữ VKINNO",
 "slug": "duong-dan-ascii-5-9-tu-chua-tu-khoa-dung-chinh-ta",
 "meta_description": "140–160 ký tự: khác SEO Title, có lợi ích + lời mời đọc",
 "summary": "sapo 1–2 câu ≤ 220 ký tự",
 "primary_keyword": "...", "secondary_keywords": ["3–6 từ khoá phụ"],
 "content_html": "<p>...</p><blockquote>...</blockquote><h2>...</h2>...",
 "faq": [{"q": "câu hỏi người dùng hay hỏi", "a": "trả lời rõ 2–3 câu"}] (4–5 câu),
 "image_alt": "mô tả ảnh bìa có từ khoá ≤ 120 ký tự",
 "image_prompt": "Detailed English prompt (45-80 words) for a balanced wide 16:9 photorealistic editorial photograph illustrating the subject matter in a bright modern Vietnamese home/facility, natural daylight, crisp composition, NO bottles, NO containers, NO text/watermarks/logos.",
 "inline_images": [
   {"after_h2": 1, "alt": "mô tả ảnh #1 có từ khoá", "caption": "Chú thích tiếng Việt 8–16 từ cho ảnh cận cảnh vấn đề trước khi xử lý", "prompt": "Wide 16:9 realistic close-up editorial photograph illustrating the real problem/dirty surface condition described in the article, natural daylight, NO text, NO logos, NO bottles."},
   {"after_h2": 4, "alt": "mô tả ảnh #2 có từ khoá + kết quả", "caption": "Chú thích tiếng Việt 8–16 từ cho ảnh thao tác vệ sinh hoặc bề mặt sáng sạch sau xử lý", "prompt": "Wide 16:9 realistic editorial photograph showing proper manual cleaning care with clean microfiber cloth or the sparkling clean finished surface, bright natural daylight, NO bottles, NO text, NO logos."}
 ],
 "related_skus": ["SKU trong DỮ KIỆN SẢN PHẨM"]}`;

export function buildPrompt(
  topic: TopicRow,
  existing: { title: string; slug: string }[],
  liveProducts?: readonly ResolvedCatalogProduct[],
): string {
  const validSkuSet = liveProducts && liveProducts.length > 0 ? new Set(liveProducts.map((p) => p.sku)) : VALID_SKUS;
  const skus = parseJsonArray<string>(topic.related_skus_json).filter((s) => validSkuSet.has(s));
  return [
    `TỪ KHOÁ CHÍNH: ${topic.primary_keyword}`,
    topic.angle ? `HƯỚNG BÀI / Ý ĐỊNH TÌM KIẾM: ${topic.angle}` : '',
    topic.cluster ? `CỤM CHỦ ĐỀ: ${topic.cluster}` : '',
    '',
    'DỮ KIỆN SẢN PHẨM (nguồn duy nhất cho thông tin sản phẩm VKINNO):',
    productFacts(skus, liveProducts),
    '',
    'BÀI ĐÃ CÓ (không viết trùng; có thể link nội bộ):',
    existing.length ? existing.map((p) => `- ${p.title} → /cam-nang/${p.slug}`).join('\n') : '(chưa có)',
  ]
    .filter((l) => l !== null)
    .join('\n');
}

/**
 * Chọn đường dẫn SEO sạch và đúng chính tả: ưu tiên slug gọn do AI gợi ý nếu thuần ASCII hợp lệ,
 * nhưng tự rơi về `slugify(title)` nếu AI đánh rơi chữ cái hoặc tạo token lỗi như `v-i-sen`.
 */
export function pickSafeSlug(aiSlug: string, title: string, primaryKw = ''): string {
  const titleSlug = slugify(title, 75) || slugify(primaryKw, 75);
  const raw = String(aiSlug ?? '').trim().toLowerCase();
  const candidate = slugify(raw, 75);
  if (candidate.length < 8 || !/^[a-z0-9-]+$/.test(raw)) return titleSlug;
  const refTokens = new Set([...slugify(title, 200).split('-'), ...slugify(primaryKw, 200).split('-')].filter(Boolean));
  const hasCorruptToken = candidate.split('-').some((tok) => {
    if (tok.length !== 1) return false;
    if (/^[bcdfghjklmnpqrstvwxz]$/.test(tok)) return true;
    return !refTokens.has(tok);
  });
  return hasCorruptToken ? titleSlug : candidate;
}

async function uniqueSlug(db: D1Database, wanted: string): Promise<string> {
  const base = slugify(wanted, 75) || `bai-viet-${Date.now()}`;
  for (let i = 1; i < 50; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const hit = await db.prepare('SELECT 1 FROM blog_posts WHERE slug = ?').bind(slug).first();
    if (!hit) return slug;
  }
  return `${base}-${Date.now()}`;
}

export interface RunResult {
  status: 'ok' | 'rejected' | 'error' | 'skipped';
  message: string;
  post_id?: number;
  post_status?: string;
  topic_id?: number;
}

async function logRun(
  db: D1Database,
  r: RunResult & { trigger: 'cron' | 'manual'; model: string; usage?: { prompt: number; output: number; thoughts: number } },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO blog_runs (run_date, trigger, topic_id, post_id, status, model, prompt_tokens, output_tokens, thoughts_tokens, message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      vnToday(),
      r.trigger,
      r.topic_id ?? null,
      r.post_id ?? null,
      r.status,
      r.model,
      r.usage?.prompt ?? 0,
      r.usage?.output ?? 0,
      r.usage?.thoughts ?? 0,
      r.message.slice(0, 1000),
    )
    .run();
}

/** Sinh ảnh minh hoạ AI (Cloudflare Workers AI hoặc Gemini Image), nén WebP và lưu vào kho FILES. */
export async function generateAndSaveBlogCover(opts: {
  env: Env;
  apiKey: string;
  model: string;
  prompt: string;
}): Promise<{ url: string; size: number; originalSize: number } | null> {
  if (!opts.env.FILES) return null;
  const cfFallback = '@cf/black-forest-labs/flux-1-schnell';
  const cfDefault = '@cf/black-forest-labs/flux-2-klein-4b';
  const hasCf = Boolean(opts.env.CF_ACCOUNT_ID && opts.env.CF_AI_TOKEN);
  let img;
  if (opts.model.startsWith('@cf/')) {
    if (!hasCf) throw new Error('Thiếu CF_ACCOUNT_ID hoặc CF_AI_TOKEN cho Cloudflare Workers AI.');
    try {
      img = await generateCloudflareImage({
        accountId: opts.env.CF_ACCOUNT_ID!,
        apiToken: opts.env.CF_AI_TOKEN!,
        model: opts.model,
        prompt: opts.prompt,
      });
    } catch (err) {
      if (opts.model === cfFallback) throw err;
      console.warn(`[blog] ${opts.model} lỗi, thử fallback sang ${cfFallback}:`, err instanceof Error ? err.message : err);
      img = await generateCloudflareImage({
        accountId: opts.env.CF_ACCOUNT_ID!,
        apiToken: opts.env.CF_AI_TOKEN!,
        model: cfFallback,
        prompt: opts.prompt,
      });
    }
  } else {
    try {
      if (!opts.apiKey) throw new Error('Chưa có khoá Gemini.');
      img = await generateImage({ apiKey: opts.apiKey, model: opts.model, prompt: opts.prompt, aspectRatio: '16:9' });
    } catch (err) {
      if (!hasCf) throw err;
      console.warn('[blog] Gemini tạo ảnh lỗi, tự chuyển sang Cloudflare Workers AI:', err instanceof Error ? err.message : err);
      try {
        img = await generateCloudflareImage({
          accountId: opts.env.CF_ACCOUNT_ID!,
          apiToken: opts.env.CF_AI_TOKEN!,
          model: cfDefault,
          prompt: opts.prompt,
        });
      } catch {
        img = await generateCloudflareImage({
          accountId: opts.env.CF_ACCOUNT_ID!,
          apiToken: opts.env.CF_AI_TOKEN!,
          model: cfFallback,
          prompt: opts.prompt,
        });
      }
    }
  }
  let outBytes = img.bytes;
  let outType: string = img.mimeType;
  let ext = img.mimeType === 'image/jpeg' ? 'jpg' : img.mimeType === 'image/webp' ? 'webp' : 'png';
  if (opts.env.COMPRESS_IMAGE) {
    try {
      const compressed = await opts.env.COMPRESS_IMAGE(outBytes, outType);
      if (compressed && compressed.bytes.byteLength > 0 && compressed.bytes.byteLength < outBytes.byteLength) {
        outBytes = new Uint8Array(compressed.bytes);
        outType = compressed.type;
        ext = compressed.ext;
      }
    } catch (e) {
      console.error('[blog] Nén ảnh AI thất bại, giữ bản gốc:', e);
    }
  }
  const key = `products/blog-${crypto.randomUUID()}.${ext}`;
  await opts.env.FILES.put(key, outBytes, { httpMetadata: { contentType: outType } });
  return { url: `/files/${key}`, size: outBytes.byteLength, originalSize: img.bytes.byteLength };
}

/** Suy ra mô tả bối cảnh tiếng Anh thuần (không chữ/nhãn tiếng Việt) theo chủ đề/SKU để AI vẽ ảnh sạch. */
export function buildVisualScenePrompt(topicOrTitle: string, skus: string[] = []): string {
  const hay = `${topicOrTitle} ${skus.join(' ')}`.toLowerCase();
  if (/pin|solar|mặt trời|mat troi/.test(hay)) {
    return 'Wide 16:9 photorealistic editorial photograph of a clean modern rooftop solar panel array glistening under clear morning sunlight in Vietnam, crisp architectural lines, clear sky reflection';
  }
  if (/ô tô|xe hơi|kính lái|màng dầu|o to|kinh lai|visionx|clearway-auto/.test(hay)) {
    return 'Wide 16:9 photorealistic editorial automotive photograph looking cleanly through a streak-free car windshield in soft morning daylight, clear road visibility, crisp glass reflections';
  }
  if (/bếp|dầu mỡ|hút mùi|bep|dau mo|degreaser/.test(hay)) {
    return 'Wide 16:9 photorealistic editorial interior photograph of a bright modern kitchen stainless steel range hood and glossy black induction cooktop, spotless stone counter with a folded microfiber towel, soft natural daylight';
  }
  if (/vòi sen|sen vòi|vách kính|nhà tắm|cặn canxi|can canxi|bossman|descaler/.test(hay)) {
    return 'Wide 16:9 photorealistic editorial interior photograph of a bright modern bathroom chrome rain shower head and gleaming glass partition with clear water droplets, soft morning window light, clean neutral tiles';
  }
  return 'Wide 16:9 photorealistic editorial photograph of a sunlit modern apartment interior with crystal-clear glass window reflections and tidy tiled surface, soft natural daylight';
}

/** Làm sạch mô tả cảnh cho AI sinh ảnh: bỏ tên hãng và ký tự tiếng Việt để mô hình ảnh không vẽ chữ giả lên khung hình. */
export function cleanScenePrompt(prompt: string, style: string, fallbackSubject = ''): string {
  const stripBrandsAndVi = (s: string) =>
    s
      .replace(/\b(vkinno|bossman|visionx\s*clean|visionx|solar\s*shield|clearway\s*glasspro|clearway)\b/gi, '')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const baseRaw = stripBrandsAndVi(prompt).replace(/""+/g, '').trim();
  const base = baseRaw.length >= 25 ? baseRaw : buildVisualScenePrompt(fallbackSubject);
  const hasNonAsciiStyle = /[^\x20-\x7E]/.test(style);
  const st = hasNonAsciiStyle
    ? 'bright natural daylight, sharp editorial interior photography, realistic textures, balanced composition'
    : stripBrandsAndVi(style);
  return [
    base,
    st ? `Photography style: ${st}` : '',
    'Strict constraint: realistic camera photograph only, blank clean surfaces, no text overlays, no captions, no speech bubbles, no watermarks, no brand logos, no spray bottles.',
  ]
    .filter(Boolean)
    .join('. ');
}

/** Chèn các <figure> minh hoạ sau các thẻ <h2> tương ứng trong bài viết. */
function insertInlineFigures(
  html: string,
  inserts: { afterH2: number; figureHtml: string }[],
): string {
  if (!inserts.length) return html;
  const h2Matches = [...html.matchAll(/<h2\b[^>]*>[\s\S]*?<\/h2>/gi)];
  if (!h2Matches.length) return html;
  // Tính vị trí chèn sau phần mở đầu/đoạn đầu dưới H2 mục tiêu (hoặc cuối H2 nếu không có <p>)
  const patches: { pos: number; text: string }[] = [];
  for (const ins of inserts) {
    const idx = Math.min(Math.max(1, ins.afterH2), h2Matches.length) - 1;
    const h2 = h2Matches[idx];
    const start = (h2.index ?? 0) + h2[0].length;
    const nextH2Pos = idx + 1 < h2Matches.length ? (h2Matches[idx + 1].index ?? html.length) : html.length;
    const section = html.slice(start, nextH2Pos);
    const firstBlock = /<\/(?:p|ol|ul|table|blockquote)>/i.exec(section);
    const insertAt = firstBlock ? start + firstBlock.index + firstBlock[0].length : start;
    patches.push({ pos: insertAt, text: ins.figureHtml });
  }
  patches.sort((a, b) => b.pos - a.pos);
  let out = html;
  for (const p of patches) {
    out = out.slice(0, p.pos) + p.text + out.slice(p.pos);
  }
  return out;
}

/** Chạy một lần viết bài. Không ném lỗi với cron; với manual ném ApiError khi vượt hạn mức/thiếu cấu hình. */
export async function runBlogGeneration(env: Env, trigger: 'cron' | 'manual', ctx?: ExecutionContext): Promise<RunResult> {
  const db = env.DB;
  const settings = await readBlogSettings(db);
  const today = vnToday();
  const model = settings.model;

  if (trigger === 'cron') {
    if (!settings.enabled) return { status: 'skipped', message: 'Tự viết bài đang tắt.' };
    const done = await db
      .prepare("SELECT 1 FROM blog_runs WHERE run_date = ? AND trigger = 'cron' AND status IN ('ok', 'rejected', 'skipped', 'error') LIMIT 1")
      .bind(today)
      .first();
    if (done) return { status: 'skipped', message: 'Hôm nay đã chạy.' };
  } else {
    const n = await db
      .prepare("SELECT COUNT(*) AS n FROM blog_runs WHERE run_date = ? AND trigger = 'manual' AND status <> 'skipped'")
      .bind(today)
      .first<{ n: number }>();
    if ((n?.n ?? 0) >= MANUAL_RUNS_PER_DAY) {
      throw new ApiError(429, 'LIMIT', `Mỗi ngày chỉ viết thử tối đa ${MANUAL_RUNS_PER_DAY} lần.`);
    }
  }

  const gemini = await getGeminiKey(env);
  if (!gemini) {
    const r: RunResult = { status: 'error', message: 'Chưa có khoá Gemini — nhập ở Quản trị → Bài viết → Tự viết bằng AI.' };
    await logRun(db, { ...r, trigger, model });
    if (trigger === 'manual') throw new ApiError(503, 'NO_API_KEY', r.message);
    return r;
  }

  const topic = await db
    .prepare("SELECT * FROM blog_topics WHERE status = 'pending' ORDER BY priority ASC, id ASC LIMIT 1")
    .first<TopicRow>();
  if (!topic) {
    const r: RunResult = { status: 'skipped', message: 'Hết chủ đề trong hàng đợi — thêm chủ đề ở Quản trị → Bài viết → Chủ đề.' };
    await logRun(db, { ...r, trigger, model });
    if (trigger === 'cron') await sendTelegramAlert(env, `📝 Cẩm nang: ${r.message}`);
    return r;
  }

  const [existingRows, liveCatalog] = await Promise.all([
    db
      .prepare("SELECT title, slug FROM blog_posts WHERE status IN ('published', 'review') ORDER BY id DESC LIMIT 200")
      .all<{ title: string; slug: string }>(),
    loadResolvedCatalog(db),
  ]);
  const existing = existingRows.results;
  const activeCatalog = liveCatalog.products.filter((p) => p.is_active === 1);
  const catalogForFacts = activeCatalog.length > 0 ? activeCatalog : liveCatalog.products;
  const liveSlugSet = new Set(catalogForFacts.map((p) => p.slug));
  const liveSkuSet = new Set(catalogForFacts.map((p) => p.sku));

  const systemPrompt = settings.seoGuidelines
    ? `${SYSTEM_PROMPT}\n\nQUY CHUẨN SEO & PHONG CÁCH BỔ SUNG TỪ QUẢN TRỊ:\n${settings.seoGuidelines}`
    : SYSTEM_PROMPT;

  let usage: { prompt: number; output: number; thoughts: number } | undefined;
  let article: Article;
  let modelUsed = model;
  try {
    const candidates = [...new Set([model, 'gemini-3.5-flash-lite', 'gemini-3.8-flash'])];
    let res: Awaited<ReturnType<typeof generateJson>> | undefined;
    let lastErr: unknown;
    for (const candidate of candidates) {
      try {
        modelUsed = candidate;
        res = await generateJson({
          apiKey: gemini.key,
          model: candidate,
          system: systemPrompt,
          prompt: buildPrompt(topic, existing, catalogForFacts),
          timeoutMs: 60_000,
        });
        break;
      } catch (err) {
        lastErr = err;
        const retryable = err instanceof GeminiError && [404, 429, 502, 503, 504].includes(err.status);
        if (!retryable) throw err;
        console.warn(`[blog] Model ${candidate} lỗi tạm thời (${err.status}), thử model dự phòng...`);
      }
    }
    if (!res) throw lastErr instanceof Error ? lastErr : new Error('Không gọi được Gemini');
    usage = res.usage;
    modelUsed = res.modelVersion || modelUsed;
    const parsed = articleSchema.safeParse(extractJson(res.text));
    if (!parsed.success) throw new Error(`JSON sai cấu trúc: ${parsed.error.issues.slice(0, 3).map((i) => i.path.join('.')).join(', ')}`);
    article = parsed.data;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const attempts = topic.attempts + 1;
    await db
      .prepare("UPDATE blog_topics SET attempts = ?, last_error = ?, status = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(attempts, message.slice(0, 500), attempts >= MAX_ATTEMPTS ? 'failed' : 'pending', topic.id)
      .run();
    const r: RunResult = { status: 'error', message, topic_id: topic.id };
    await logRun(db, { ...r, trigger, model: modelUsed, usage });
    if (trigger === 'cron') await sendTelegramAlert(env, `⚠️ Cẩm nang: viết bài "${topic.primary_keyword}" lỗi — ${message}`);
    return r;
  }

  let title = stripInvisibleChars(article.title);
  let seoTitle = stripInvisibleChars(article.seo_title);
  let metaDesc = stripInvisibleChars(article.meta_description);
  let summary = stripInvisibleChars(article.summary);
  let content = dedupeDuplicateProductLinks(stripInvisibleChars(unwrapExternalLinks(sanitizeArticleHtml(article.content_html))));
  let faq = article.faq.slice(0, 6);
  // Khoá cứng từ khoá chính theo đúng topic được giao, không để AI tự đổi sang cụm khác
  const primaryKw = topic.primary_keyword.trim() || article.primary_keyword.trim();
  let report = checkQuality(
    {
      ...article,
      title,
      seo_title: seoTitle,
      meta_description: metaDesc,
      summary,
      content_html: content,
      primary_keyword: primaryKw,
      image_alt: article.image_alt,
      faq,
    },
    existing.map((p) => p.title),
    liveSlugSet,
  );

  // Vòng tự rà soát (Self-Healing Pass 2): sửa triệt để lỗi chặn, từ khoá loãng/lệch hoặc độ dài chưa đạt chuẩn.
  const needsKeywordPolish = report.warnings.some(
    (w) => w.includes('từ khoá') || w.includes('lặp lại') || w.includes('Alt ảnh'),
  );
  if (report.blocking.length > 0 || report.wordCount < 1350 || needsKeywordPolish) {
    try {
      const fixChecklist = [
        ...report.blocking.map((b) => `- LỖI CHẶN BẮT BUỘC SỬA: ${b}`),
        ...report.warnings.map((w) => `- CẢNH BÁO SEO/GEO: ${w}`),
      ].join('\n');
      const revisePrompt = [
        `Hãy biên tập và nâng cấp bản nháp JSON sau đây để khắc phục TRIỆT ĐỂ mọi lỗi bên dưới và đạt chiều sâu 1.550–1.900 chữ:`,
        `TỪ KHOÁ CHÍNH PHẢI BÁM SÁT NGUYÊN VĂN (GIỮ ĐÚNG TỪNG CHỮ): "${primaryKw}"`,
        fixChecklist,
        '',
        'Yêu cầu bổ sung:',
        `- BẮT BUỘC đặt nguyên văn "${primaryKw}" trong: title, seo_title (≤ 60 ký tự), meta_description, câu đầu tiên của content_html, ít nhất 2 thẻ <h2>, image_alt và 5–8 lần tự nhiên khắp bài viết.`,
        `- Nếu bị báo từ cấm (như "vĩnh viễn", "100%", "tốt nhất"...), hãy thay thế bằng diễn đạt chuẩn kỹ thuật ("khó phục hồi", "làm sạch tối ưu") ở MỌI nơi (tiêu đề, tóm tắt, nội dung, FAQ).`,
        `- Đảm bảo tổng độ dài content_html đạt 1.550–1.900 chữ bằng cách đào sâu giải thích nguyên lý, ví dụ thực tế từng bề mặt, checklist kiểm tra, mẹo xử lý và lời khuyên bảo dưỡng.`,
        `- Mỗi URL /san-pham/... chỉ gắn link tối đa 1 lần trong bài; giữ nguyên cấu trúc JSON chuẩn (không trả markdown), giữ image_prompt / inline_images / related_skus.`,
        '',
        'BẢN NHÁP HIỆN TẠI (JSON):',
        JSON.stringify({
          title,
          seo_title: seoTitle,
          slug: article.slug,
          meta_description: metaDesc,
          summary,
          primary_keyword: primaryKw,
          secondary_keywords: article.secondary_keywords,
          content_html: content,
          faq,
          image_alt: article.image_alt,
          image_prompt: article.image_prompt,
          inline_images: article.inline_images,
          related_skus: article.related_skus,
        }),
      ].join('\n');
      const polishedRes = await generateJson({
        apiKey: gemini.key,
        model: modelUsed,
        system: systemPrompt,
        prompt: revisePrompt,
        timeoutMs: 60_000,
      });
      if (polishedRes.usage) {
        usage = {
          prompt: (usage?.prompt ?? 0) + polishedRes.usage.prompt,
          output: (usage?.output ?? 0) + polishedRes.usage.output,
          thoughts: (usage?.thoughts ?? 0) + polishedRes.usage.thoughts,
        };
      }
      const parsed2 = articleSchema.safeParse(extractJson(polishedRes.text));
      if (parsed2.success) {
        const a2 = parsed2.data;
        const t2 = stripInvisibleChars(a2.title);
        const s2 = stripInvisibleChars(a2.seo_title);
        const m2 = stripInvisibleChars(a2.meta_description);
        const sum2 = stripInvisibleChars(a2.summary);
        const c2 = dedupeDuplicateProductLinks(stripInvisibleChars(unwrapExternalLinks(sanitizeArticleHtml(a2.content_html))));
        const f2 = a2.faq.slice(0, 6);
        const rep2 = checkQuality(
          {
            ...a2,
            title: t2,
            seo_title: s2,
            meta_description: m2,
            summary: sum2,
            content_html: c2,
            primary_keyword: primaryKw,
            image_alt: a2.image_alt,
            faq: f2,
          },
          existing.map((p) => p.title),
          liveSlugSet,
        );
        // Chấp nhận bản chỉnh sửa nếu giảm lỗi chặn hoặc giữ nguyên lỗi chặn nhưng giảm cảnh báo / tăng độ sâu
        if (
          rep2.blocking.length < report.blocking.length ||
          (rep2.blocking.length <= report.blocking.length &&
            (rep2.warnings.length < report.warnings.length || rep2.wordCount >= report.wordCount))
        ) {
          article = a2;
          title = t2;
          seoTitle = s2;
          metaDesc = m2;
          summary = sum2;
          content = c2;
          faq = f2;
          report = rep2;
        }
      }
    } catch (e) {
      console.warn('[blog] Tự biên tập vòng 2 thất bại, giữ bản nháp vòng 1:', e instanceof Error ? e.message : e);
    }
  }
  const topicSkus = parseJsonArray<string>(topic.related_skus_json);
  const linkedSkus = [...content.matchAll(/href="\/san-pham\/([^"#?]+)"/g)]
    .map((m) => catalogForFacts.find((p) => p.slug === m[1])?.sku)
    .filter((s): s is string => Boolean(s));
  const skus = [...new Set([...article.related_skus, ...topicSkus, ...linkedSkus])]
    .filter((s) => liveSkuSet.has(s))
    .slice(0, 3);
  const cover = catalogForFacts.find((p) => p.sku === skus[0]) ?? catalogForFacts[0] ?? products[0];
  let imageUrl = cover.image_url;
  let finalContent = content;
  if (settings.imageEnabled && env.FILES) {
    const fallbackSubject = `${primaryKw} ${title}`;
    const baseImgPrompt = article.image_prompt || buildVisualScenePrompt(fallbackSubject, skus);
    const fullImgPrompt = cleanScenePrompt(baseImgPrompt, settings.imageStyle, fallbackSubject);
    try {
      const saved = await generateAndSaveBlogCover({
        env,
        apiKey: gemini.key,
        model: settings.imageModel,
        prompt: fullImgPrompt,
      });
      if (saved) imageUrl = saved.url;
    } catch (e) {
      console.error('[blog] Tạo ảnh bìa AI thất bại, dùng ảnh sản phẩm mặc định:', e);
    }

    // Sinh thêm tối đa 2 ảnh minh hoạ đặt xen kẽ trong bài (ảnh tình huống trước xử lý + ảnh thao tác/bề mặt sạch)
    const inlineSpecs = article.inline_images?.length
      ? article.inline_images.slice(0, 2)
      : [
          {
            after_h2: 1,
            alt: `Hiện tượng thực tế cần xử lý ${primaryKw}`,
            caption: `Dấu hiệu bề mặt cần xử lý ${primaryKw} trước khi vệ sinh`,
            prompt:
              'Wide 16:9 photorealistic closeup editorial photograph showing dull water spots and cloudy mineral buildup on household fixture before cleaning, natural daylight, no bottles, no text, no watermarks.',
          },
          {
            after_h2: 4,
            alt: `Bề mặt sáng sạch sau khi xử lý ${primaryKw}`,
            caption: `Bề mặt sáng sạch và bảo vệ lớp mạ sau khi vệ sinh đúng quy trình`,
            prompt:
              'Wide 16:9 photorealistic editorial photograph of a sparkling clean surface with folded microfiber towel in soft natural daylight, balanced composition, no bottles, no text.',
          },
        ];
    const inserts: { afterH2: number; figureHtml: string }[] = [];
    for (let i = 0; i < inlineSpecs.length; i++) {
      const spec = inlineSpecs[i];
      const prompt = cleanScenePrompt(spec.prompt, settings.imageStyle, fallbackSubject);
      try {
        const savedInline = await generateAndSaveBlogCover({
          env,
          apiKey: gemini.key,
          model: settings.imageModel,
          prompt,
        });
        if (savedInline) {
          inserts.push({
            afterH2: spec.after_h2,
            figureHtml: `<figure><img src="${esc(savedInline.url)}" alt="${esc(spec.alt)}" width="1280" height="720" loading="lazy" /><figcaption>${esc(spec.caption)}</figcaption></figure>`,
          });
        }
      } catch (e) {
        console.error(`[blog] Tạo ảnh minh hoạ #${i + 1} thất bại:`, e);
      }
    }
    if (inserts.length) {
      finalContent = insertInlineFigures(content, inserts);
    }
  }
  const finalWordCount = countWords(finalContent);
  const passed = report.blocking.length === 0;
  const status = !passed ? 'draft' : settings.autoPublish ? 'published' : 'review';
  const slug = await uniqueSlug(db, pickSafeSlug(article.slug, title, primaryKw));
  const notes = [...report.blocking.map((b) => `CHẶN: ${b}`), ...report.warnings.map((w) => `Lưu ý: ${w}`)].join('\n');

  const ins = await db
    .prepare(
      `INSERT INTO blog_posts (slug, title, seo_title, meta_description, summary, content_html, faq_json, image_url, image_alt,
         primary_keyword, secondary_keywords_json, related_skus_json, sources_json, status, origin, ai_model, topic_id,
         word_count, quality_notes, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, 'ai', ?, ?, ?, ?, ${status === 'published' ? "datetime('now')" : 'NULL'})`,
    )
    .bind(
      slug,
      title,
      seoTitle,
      metaDesc,
      summary,
      finalContent,
      JSON.stringify(faq),
      imageUrl,
      article.image_alt || title,
      primaryKw,
      JSON.stringify(article.secondary_keywords),
      JSON.stringify(skus),
      status,
      modelUsed,
      topic.id,
      finalWordCount,
      notes,
    )
    .run();
  const postId = Number(ins.meta.last_row_id);
  await db
    .prepare("UPDATE blog_topics SET status = 'used', post_id = ?, attempts = attempts + 1, last_error = NULL, updated_at = datetime('now') WHERE id = ?")
    .bind(postId, topic.id)
    .run();

  const r: RunResult = {
    status: passed ? 'ok' : 'rejected',
    message: passed
      ? `Đã viết "${article.title}" (${report.wordCount} chữ) — ${status === 'published' ? 'đã đăng' : 'chờ duyệt'}.`
      : `Bài "${article.title}" chưa đạt: ${report.blocking.join(' ')}`,
    post_id: postId,
    post_status: status,
    topic_id: topic.id,
  };
  await logRun(db, { ...r, trigger, model: modelUsed, usage });
  if (status === 'published') {
    scheduleIndexNow(env, [postUrl(slug), `${SITE_URL}${BLOG_PATH}`, `${SITE_URL}/`], ctx);
  }
  if (trigger === 'cron') {
    const link = status === 'published' ? `https://vkinno.vn/cam-nang/${slug}` : `/quan-tri/bai-viet/${postId}`;
    await sendTelegramAlert(env, `📝 Cẩm nang: ${r.message}\n${link}`);
  }
  return r;
}

/** Cron hằng ngày: không bao giờ ném lỗi. */
export async function runBlogDaily(env: Env, ctx?: ExecutionContext): Promise<RunResult> {
  try {
    return await runBlogGeneration(env, 'cron', ctx);
  } catch (e) {
    console.error('Tự viết bài thất bại', e);
    return { status: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}
