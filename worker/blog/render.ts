// Dựng HTML cho cẩm nang (thân trang bài, danh sách, thẻ bài, JSON-LD, sitemap, robots).
// Khung trang (head, header, footer) do Astro build ở /vk-khung/*; file này chỉ dựng phần ruột.
import { products } from '../../src/data/products';
import { svg } from '../../src/shared/icons';
import { addHeadingIds, esc, jsonForScript, labelTableCells, stripTags } from './html';
import { parseJsonArray, sqlToIso, type BlogPostRow, type FaqItem, type SourceItem } from './store';

export const SITE_URL = 'https://vkinno.vn';
export const BLOG_PATH = '/cam-nang';
export const PAGE_SIZE = 12;
const DEFAULT_IMAGE = '/images/og-vkinno.jpg';
export const AI_NOTE =
  'Bài được biên soạn với sự hỗ trợ của công cụ AI và được đội ngũ kỹ thuật VKINNO rà soát nội dung trước khi đăng.';

/** dd/mm/yyyy theo giờ Việt Nam. */
export function vnDate(sql: string | null | undefined): string {
  const d = new Date(new Date(sqlToIso(sql)).getTime() + 7 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

/** Phút đọc ước tính (~220 chữ/phút), tối thiểu 1. */
export function readingMinutes(wordCount: number): number {
  return Math.max(1, Math.round(wordCount / 220));
}

export function postUrl(slug: string): string {
  return `${SITE_URL}${BLOG_PATH}/${slug}`;
}

function absoluteImage(path: string): string {
  const p = path || DEFAULT_IMAGE;
  return p.startsWith('http') ? p : `${SITE_URL}${p.startsWith('/') ? '' : '/'}${p}`;
}

export interface RelatedProductView {
  sku: string;
  name: string;
  slug: string;
  price_vnd: number;
  image_url: string;
}

function relatedProducts(post: BlogPostRow, catalog: readonly RelatedProductView[] = products) {
  const skus = parseJsonArray<string>(post.related_skus_json);
  return skus
    .map((sku) => catalog.find((p) => p.sku === sku))
    .filter((p): p is RelatedProductView => Boolean(p))
    .slice(0, 3);
}

function formatVnd(vnd: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(Math.round(vnd))} ₫`;
}

function extractBodyImages(html: string): string[] {
  return [...String(html ?? '').matchAll(/<img\b[^>]*\bsrc="([^"]+)"/gi)].map((m) => m[1]);
}

/** JSON-LD: BlogPosting + BreadcrumbList (+ FAQPage nếu có FAQ), chuẩn E-E-A-T & GEO Speakable. */
export function postSchema(post: BlogPostRow, author: string): Record<string, unknown>[] {
  const url = postUrl(post.slug);
  const faq = parseJsonArray<FaqItem>(post.faq_json).filter((f) => f && f.q && f.a);
  const images = [...new Set([absoluteImage(post.image_url), ...extractBodyImages(post.content_html).map(absoluteImage)])];
  const out: Record<string, unknown>[] = [
    {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: post.title,
      description: post.meta_description || post.summary,
      image: images,
      datePublished: sqlToIso(post.published_at || post.created_at),
      dateModified: sqlToIso(post.updated_at),
      wordCount: post.word_count,
      inLanguage: 'vi-VN',
      keywords: [post.primary_keyword, ...parseJsonArray<string>(post.secondary_keywords_json)].filter(Boolean).join(', '),
      mainEntityOfPage: { '@type': 'WebPage', '@id': url },
      url,
      author: {
        '@type': 'Organization',
        name: author,
        url: `${SITE_URL}/gioi-thieu`,
        description: 'Đội ngũ nghiên cứu và kỹ thuật làm sạch bề mặt VKINNO (Công ty TNHH Công nghệ Vĩnh Khang).',
      },
      publisher: {
        '@type': 'Organization',
        name: 'VKINNO',
        logo: { '@type': 'ImageObject', url: `${SITE_URL}/logo.png` },
      },
      speakable: {
        '@type': 'SpeakableSpecification',
        cssSelector: ['h1', '.vk-post-hero__summary', '.vk-article > blockquote:first-of-type', '.vk-article > h2 + p'],
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Trang chủ', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: 'Cẩm nang', item: `${SITE_URL}${BLOG_PATH}` },
        { '@type': 'ListItem', position: 3, name: post.title, item: url },
      ],
    },
  ];
  if (faq.length) {
    out.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faq.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    });
  }
  return out;
}

/** Thẻ bài trong danh sách / bài liên quan. */
export function postCard(post: BlogPostRow): string {
  const href = `${BLOG_PATH}/${esc(post.slug)}`;
  const img = esc(post.image_url || DEFAULT_IMAGE);
  const pinned = Number(post.is_pinned) === 1;
  return `
<article class="vk-post-card group">
  <a href="${href}" class="vk-post-card__media" tabindex="-1" aria-hidden="true">
    <img src="${img}" alt="${esc(post.image_alt || post.title)}" width="600" height="375" loading="lazy" />
  </a>
  <div class="vk-post-card__body">
    <div class="vk-post-card__meta">
      <span class="vk-chip">${pinned ? 'Ghim · Hỗ trợ' : 'Hướng dẫn'}</span>
      <span>${vnDate(post.published_at || post.created_at)}</span>
      <span aria-hidden="true">·</span>
      <span>${readingMinutes(post.word_count)} phút đọc</span>
    </div>
    <h2 class="vk-post-card__title"><a href="${href}">${esc(post.title)}</a></h2>
    <p class="vk-post-card__summary">${esc(post.summary)}</p>
    <a href="${href}" class="vk-post-card__more">${pinned ? 'Xem hỗ trợ' : 'Đọc hướng dẫn'} ${svg('move-right')}</a>
  </div>
</article>`;
}

/** Ruột trang một bài. */
export function renderPostBody(
  post: BlogPostRow,
  opts: { author: string; related: BlogPostRow[]; preview?: boolean; catalogProducts?: readonly RelatedProductView[] },
): string {
  const { html, toc } = addHeadingIds(labelTableCells(post.content_html));
  const faq = parseJsonArray<FaqItem>(post.faq_json).filter((f) => f && f.q && f.a);
  const sources = parseJsonArray<SourceItem>(post.sources_json).filter((s) => s && /^https?:\/\//.test(s.url));
  const prods = relatedProducts(post, opts.catalogProducts);
  const published = vnDate(post.published_at || post.created_at);
  const updated = vnDate(post.updated_at);
  const showUpdated = updated !== published;
  const minutes = readingMinutes(post.word_count);

  const tocHtml = toc.length
    ? `<nav class="vk-toc" aria-label="Mục lục">
  <p class="vk-toc__title">Nội dung bài viết</p>
  <ol>${toc.map((t) => `<li><a href="#${t.id}">${esc(t.text)}</a></li>`).join('')}${
    faq.length ? '<li><a href="#cau-hoi-thuong-gap">Câu hỏi thường gặp</a></li>' : ''
  }</ol>
</nav>`
    : '';

  const faqHtml = faq.length
    ? `<section class="vk-faq" aria-labelledby="cau-hoi-thuong-gap">
  <h2 id="cau-hoi-thuong-gap">Câu hỏi thường gặp</h2>
  ${faq
    .map(
      (f, i) => `<details class="vk-faq__item"${i === 0 ? ' open' : ''}>
    <summary>${esc(f.q)}</summary>
    <p>${esc(f.a)}</p>
  </details>`,
    )
    .join('')}
</section>`
    : '';

  const productsHtml = prods.length
    ? `<aside class="vk-related-products" aria-label="Sản phẩm dùng trong bài">
  <p class="vk-side-title">Sản phẩm dùng trong bài</p>
  ${prods
    .map(
      (p) => `<a class="vk-mini-product" href="/san-pham/${esc(p.slug)}">
    <img src="${esc(p.image_url)}" alt="${esc(p.name)}" width="64" height="64" loading="lazy" />
    <span><strong>${esc(p.name)}</strong><em>Xem chi tiết sản phẩm</em></span>
  </a>`,
    )
    .join('')}
</aside>`
    : '';

  const inlineProductsHtml = prods.length
    ? `<section class="vk-inline-products" aria-label="Sản phẩm chính hãng gợi ý trong bài">
  <p class="vk-inline-products__title">Sản phẩm VKINNO gợi ý trong bài</p>
  <div class="vk-inline-products__list">
  ${prods
    .map(
      (p) => `<a class="vk-inline-product" href="/san-pham/${esc(p.slug)}">
    <img src="${esc(p.image_url)}" alt="${esc(p.name)}" width="60" height="60" loading="lazy" />
    <span class="vk-inline-product__info">
      <strong>${esc(p.name)}</strong>
      <span class="vk-inline-product__price">${esc(formatVnd(p.price_vnd))}</span>
    </span>
    <span class="vk-inline-product__cta">Xem sản phẩm ${svg('arrow-right')}</span>
  </a>`,
    )
    .join('')}
  </div>
</section>`
    : '';

  const sourcesHtml = sources.length
    ? `<section class="vk-sources" aria-label="Nguồn tham khảo">
  <p class="vk-side-title">Nguồn tham khảo</p>
  <ul>${sources
    .map((s) => `<li><a href="${esc(s.url)}" rel="nofollow noopener" target="_blank">${esc(s.title || s.url)}</a></li>`)
    .join('')}</ul>
</section>`
    : '';

  const relatedHtml = opts.related.length
    ? `<section class="vk-related" aria-labelledby="bai-lien-quan">
  <h2 id="bai-lien-quan" class="vk-section-title">Bài viết liên quan</h2>
  <div class="vk-post-grid">${opts.related.map(postCard).join('')}</div>
</section>`
    : '';

  const previewBanner = opts.preview
    ? `<div class="vk-preview-banner" role="status">Bản xem trước — bài đang ở trạng thái <strong>${esc(
        post.status,
      )}</strong>, khách chưa nhìn thấy.</div>`
    : '';

  return `
<div class="vk-blog">
  ${previewBanner}
  <div class="vk-blog__wrap">
    <nav class="vk-breadcrumb" aria-label="Breadcrumb">
      <a href="/">Trang chủ</a><span aria-hidden="true">/</span><a href="${BLOG_PATH}">Cẩm nang</a><span aria-hidden="true">/</span><span aria-current="page">${esc(
        post.title,
      )}</span>
    </nav>

    <header class="vk-post-hero">
      <span class="vk-chip">Cẩm nang kỹ thuật</span>
      <h1>${esc(post.title)}</h1>
      <p class="vk-post-hero__summary">${esc(post.summary)}</p>
      <div class="vk-post-hero__meta">
        <span>${svg('user-cog')} ${esc(opts.author)}</span>
        <span>${svg('calendar')} <time datetime="${sqlToIso(
          post.published_at || post.created_at,
        )}">${published}</time></span>
        ${
          showUpdated
            ? `<span>${svg('rotate-cw')} Cập nhật <time datetime="${sqlToIso(
                post.updated_at,
              )}">${updated}</time></span>`
            : ''
        }
        <span>${svg('clock')} ${minutes} phút đọc</span>
      </div>
    </header>

    ${
      post.image_url
        ? `<figure class="vk-post-cover"><img src="${esc(post.image_url)}" alt="${esc(
            post.image_alt || post.title,
          )}" width="1280" height="720" fetchpriority="high" /></figure>`
        : ''
    }

    <div class="vk-post-layout">
      <article class="vk-article">
        ${tocHtml ? `<div class="vk-toc-mobile">${tocHtml}</div>` : ''}
        ${html}
        ${inlineProductsHtml}
        ${faqHtml}
        ${post.origin === 'ai' ? `<p class="vk-ai-note">${svg('info')} ${esc(AI_NOTE)}</p>` : ''}
        <div class="vk-post-share">
          <a href="${BLOG_PATH}" class="vk-link-back">${svg('arrow-left')} Tất cả bài viết</a>
          <a class="vk-share-btn" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(
            postUrl(post.slug),
          )}" target="_blank" rel="noopener noreferrer" aria-label="Chia sẻ bài viết lên Facebook">${svg('facebook')}</a>
        </div>
      </article>
      <div class="vk-post-aside">
        <div class="vk-post-aside__sticky">
          ${tocHtml ? `<div class="vk-toc-desktop">${tocHtml}</div>` : ''}
          ${productsHtml}
          <div class="vk-help-box">
            <p class="vk-side-title">Cần tư vấn pha chế?</p>
            <p>Kỹ thuật viên VKINNO hướng dẫn tỷ lệ pha và cách dùng theo bề mặt của bạn.</p>
            <a href="https://zalo.me/0938791389" target="_blank" rel="noopener noreferrer" class="vk-btn-zalo">Nhắn Zalo 0938.791.389</a>
          </div>
          ${sourcesHtml}
        </div>
      </div>
    </div>

    ${relatedHtml}
  </div>
</div>`;
}

/** Ruột trang danh sách. */
export function renderListBody(rows: BlogPostRow[], page: number, totalPages: number): string {
  const pager =
    totalPages > 1
      ? `<nav class="vk-pager" aria-label="Phân trang">${Array.from({ length: totalPages }, (_, i) => i + 1)
          .map((n) =>
            n === page
              ? `<span aria-current="page">${n}</span>`
              : `<a href="${n === 1 ? BLOG_PATH : `${BLOG_PATH}?trang=${n}`}">${n}</a>`,
          )
          .join('')}</nav>`
      : '';
  const grid = rows.length
    ? `<div class="vk-post-grid">${rows.map(postCard).join('')}</div>`
    : '<p class="vk-empty">Chưa có bài viết nào.</p>';
  return `
<div class="vk-blog">
  <div class="vk-blog__wrap">
    <nav class="vk-breadcrumb" aria-label="Breadcrumb"><a href="/">Trang chủ</a><span aria-hidden="true">/</span><span aria-current="page">Cẩm nang</span></nav>
    <header class="vk-list-hero">
      <span class="vk-chip">Cẩm nang kỹ thuật VKINNO</span>
      <h1>Cẩm nang làm sạch &amp; chăm sóc bề mặt</h1>
      <p>Hướng dẫn tỷ lệ pha, thời gian ủ và lưu ý vật liệu khi vệ sinh tấm pin mặt trời, nhà tắm, bếp và kính ô tô${
        page > 1 ? ` — trang ${page}` : ''
      }.</p>
    </header>
    ${grid}
    ${pager}
  </div>
</div>`;
}

/** JSON-LD trang danh sách. */
export function listSchema(rows: BlogPostRow[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Blog',
    name: 'Cẩm nang kỹ thuật VKINNO',
    url: `${SITE_URL}${BLOG_PATH}`,
    inLanguage: 'vi-VN',
    blogPost: rows.map((p) => ({
      '@type': 'BlogPosting',
      headline: p.title,
      url: postUrl(p.slug),
      datePublished: sqlToIso(p.published_at || p.created_at),
    })),
  };
}

export interface ShellValues {
  title: string;
  description: string;
  canonical: string;
  image: string;
  schema: unknown;
  body: string;
  robots?: string;
}

/**
 * Điền khung trang Astro. Khung chứa các chuỗi giữ chỗ:
 * `__VK_TITLE__VKINNO` (chứa chữ VKINNO để SEOHead không gắn đuôi dài), `__VK_DESC__`, `https://vkinno.vn/__VK_CANONICAL__`, `https://vkinno.vn/__VK_IMAGE__`,
 * `"__VK_SCHEMA__"` (trong JSON-LD), `<!--__VK_BODY__-->`.
 */
export function fillShell(shell: string, v: ShellValues): string {
  let out = shell
    .split(`${SITE_URL}/__VK_CANONICAL__`).join(esc(v.canonical))
    .split(`${SITE_URL}/__VK_IMAGE__`).join(esc(absoluteImage(v.image)))
    .split('__VK_TITLE__VKINNO').join(esc(/vkinno/i.test(v.title) ? v.title : `${v.title} | VKINNO`))
    .split('__VK_DESC__').join(esc(v.description))
    .split('"__VK_SCHEMA__"').join(jsonForScript(v.schema));
  if (v.robots) {
    out = out.replace(/<meta name="robots" content="[^"]*"\s*\/?>/, `<meta name="robots" content="${esc(v.robots)}">`);
  }
  const marker = '<!--__VK_BODY__-->';
  const i = out.indexOf(marker);
  return i === -1 ? out : out.slice(0, i) + v.body + out.slice(i + marker.length);
}

/** Mô tả meta dự phòng từ nội dung (≤ 160 ký tự). */
export function fallbackDescription(post: BlogPostRow): string {
  const t = post.meta_description || post.summary || stripTags(post.content_html);
  return t.length > 160 ? `${t.slice(0, 157).replace(/\s+\S*$/, '')}…` : t;
}

export function renderSitemap(rows: { slug: string; updated_at: string; published_at: string | null }[]): string {
  const latest = rows.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), '');
  const items = [
    `<url><loc>${SITE_URL}${BLOG_PATH}</loc>${latest ? `<lastmod>${sqlToIso(latest)}</lastmod>` : ''}</url>`,
    ...rows.map((r) => `<url><loc>${esc(postUrl(r.slug))}</loc><lastmod>${sqlToIso(r.updated_at)}</lastmod></url>`),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join('\n')}\n</urlset>\n`;
}

/** Sitemap tổng gộp cả trang tĩnh (`sitemap-0.xml`), sản phẩm (`sitemap-san-pham.xml`) và cẩm nang (`sitemap-cam-nang.xml`). */
export function renderSitemapIndex(opts: { lastProdMod?: string; lastBlogMod?: string } = {}): string {
  const entries = [
    { loc: `${SITE_URL}/sitemap-0.xml`, lastmod: '' },
    { loc: `${SITE_URL}/sitemap-san-pham.xml`, lastmod: opts.lastProdMod ? sqlToIso(opts.lastProdMod) : '' },
    { loc: `${SITE_URL}/sitemap-cam-nang.xml`, lastmod: opts.lastBlogMod ? sqlToIso(opts.lastBlogMod) : '' },
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map(
      (e) => `<sitemap><loc>${esc(e.loc)}</loc>${e.lastmod ? `<lastmod>${esc(e.lastmod)}</lastmod>` : ''}</sitemap>`,
    ),
    '</sitemapindex>',
    '',
  ].join('\n');
}

/** 3 thẻ bài Cẩm nang mới nhất (bài ghim lên đầu) để chèn trực tiếp vào HTML Trang chủ. */
export function renderHomeBlogCards(rows: BlogPostRow[]): string {
  return rows
    .map((post) => {
      const pinned = Number(post.is_pinned) === 1;
      return `<a class="group space-y-4 flex flex-col justify-between bg-[#F8FAFC] p-4 rounded-2xl border border-[#E2E8F0] hover:shadow-md transition-all" href="${BLOG_PATH}/${esc(post.slug)}">
  <div class="space-y-3">
    <div class="w-full aspect-[16/10] overflow-hidden rounded-xl bg-white relative">
      <img
        alt="${esc(post.image_alt || post.title)}"
        class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
        loading="lazy"
        src="${esc(post.image_url || DEFAULT_IMAGE)}"
        width="600"
        height="375"
      />
    </div>
    <div class="flex items-center text-xs font-bold text-[#475569] uppercase tracking-wider gap-2">
      <span class="inline-flex items-center gap-1">${svg('calendar-days', 'text-[#A84B00]')} ${vnDate(post.published_at || post.created_at)}</span>
      <span>•</span>
      ${pinned ? '<span class="inline-flex items-center px-2 py-0.5 rounded-full bg-[#1E2B6B] text-white text-[11px] font-extrabold">Ghim • Hỗ trợ</span>' : '<span>Cẩm nang kỹ thuật</span>'}
    </div>
    <h3 class="text-[#0F172A] font-extrabold text-sm sm:text-base line-clamp-2 group-hover:text-[#1E2B6B] transition-colors leading-snug">
      ${esc(post.title)}
    </h3>
    <p class="text-sm text-[#475569] font-medium leading-relaxed line-clamp-3">
      ${esc(post.summary)}
    </p>
  </div>
  <span class="text-xs font-extrabold text-[#A84B00] group-hover:text-[#1E2B6B] uppercase tracking-wider flex items-center gap-1.5 transition-colors pt-2">
    <span>${pinned ? 'Xem hỗ trợ' : 'Đọc hướng dẫn'}</span>
    ${svg('move-right')}
  </span>
</a>`;
    })
    .join('\n');
}

/** robots.txt: host staging (*.workers.dev) chặn toàn bộ; host thật khai báo 2 sitemap. */
export function renderRobots(host: string): string {
  if (host.endsWith('.workers.dev') || host === 'localhost' || host.startsWith('127.')) {
    return 'User-agent: *\nDisallow: /\n';
  }
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /quan-tri',
    'Disallow: /api/',
    'Disallow: /gio-hang',
    'Disallow: /thanh-toan',
    'Disallow: /tai-khoan',
    '',
    '# AI Search Engines (citability: OAI-SearchBot, Claude-SearchBot, PerplexityBot, Googlebot)',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    'User-agent: Claude-SearchBot',
    'Allow: /',
    'User-agent: PerplexityBot',
    'Allow: /',
    '',
    `Sitemap: ${SITE_URL}/sitemap-index.xml`,
    `Sitemap: ${SITE_URL}/sitemap-san-pham.xml`,
    `Sitemap: ${SITE_URL}/sitemap-cam-nang.xml`,
    '',
  ].join('\n');
}
