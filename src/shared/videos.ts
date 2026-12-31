/** Các nền tảng video hướng dẫn được hỗ trợ (khớp CHECK trong migrations/0018_tutorial_videos.sql). */
export const VIDEO_PLATFORMS = ['YOUTUBE', 'TIKTOK', 'SHOPEE', 'OTHER'] as const;

export type VideoPlatform = (typeof VIDEO_PLATFORMS)[number];

export interface VideoPlatformMeta {
  label: string;
  ctaLabel: string;
  badgeClass: string;
  surfaceClass: string;
}

export const VIDEO_PLATFORM_META: Record<VideoPlatform, VideoPlatformMeta> = {
  YOUTUBE: {
    label: 'YouTube',
    ctaLabel: 'Xem trên YouTube',
    badgeClass: 'bg-[#DC2626] text-white',
    surfaceClass: 'from-[#991B1B] via-[#DC2626] to-[#7F1D1D]',
  },
  TIKTOK: {
    label: 'TikTok',
    ctaLabel: 'Xem trên TikTok',
    badgeClass: 'bg-[#0F172A] text-white',
    surfaceClass: 'from-[#0F172A] via-[#1E293B] to-[#0F1638]',
  },
  SHOPEE: {
    label: 'Shopee Video',
    ctaLabel: 'Xem trên Shopee',
    badgeClass: 'bg-[#EA580C] text-white',
    surfaceClass: 'from-[#C2410C] via-[#EA580C] to-[#9A3412]',
  },
  OTHER: {
    label: 'Video khác',
    ctaLabel: 'Xem video',
    badgeClass: 'bg-[#1E2B6B] text-white',
    surfaceClass: 'from-[#1E2B6B] via-[#28398C] to-[#0F1638]',
  },
};

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function parseHttpsUrl(raw: string): URL | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Chỉ chấp nhận URL tuyệt đối dùng giao thức https:// để tránh javascript:, http:// hoặc data:. */
export function isSafeHttpsUrl(raw: string): boolean {
  return parseHttpsUrl(raw) !== null;
}

/** Ảnh đại diện hợp lệ: rỗng, đường dẫn nội bộ /files/ hoặc /images/ (không chứa ..), hoặc URL https://. */
export function isSafeImageUrl(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/files/') || trimmed.startsWith('/images/')) {
    return !trimmed.includes('..') && !trimmed.startsWith('//') && !/\s/.test(trimmed);
  }
  return isSafeHttpsUrl(trimmed);
}

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Nhận diện nền tảng video từ tên miền URL (không fetch URL người dùng để tránh SSRF). */
export function detectVideoPlatform(rawUrl: string): VideoPlatform {
  const parsed = parseHttpsUrl(rawUrl);
  if (!parsed) return 'OTHER';
  const host = parsed.hostname.toLowerCase();
  if (
    hostMatches(host, 'youtube.com') ||
    host === 'youtu.be' ||
    hostMatches(host, 'youtube-nocookie.com')
  ) {
    return 'YOUTUBE';
  }
  if (hostMatches(host, 'tiktok.com')) {
    return 'TIKTOK';
  }
  if (
    hostMatches(host, 'shopee.vn') ||
    hostMatches(host, 'shopee.com') ||
    hostMatches(host, 'shp.ee')
  ) {
    return 'SHOPEE';
  }
  return 'OTHER';
}

/** Trích xuất mã video YouTube (11 ký tự) từ URL watch, youtu.be, shorts, embed hoặc live. */
export function extractYouTubeVideoId(rawUrl: string): string | null {
  const parsed = parseHttpsUrl(rawUrl);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase();
  const isYtHost =
    hostMatches(host, 'youtube.com') ||
    host === 'youtu.be' ||
    hostMatches(host, 'youtube-nocookie.com');
  if (!isYtHost) return null;

  const segments = parsed.pathname.split('/').filter(Boolean);
  let candidate = '';

  if (host === 'youtu.be') {
    candidate = segments[0] ?? '';
  } else if (parsed.pathname === '/watch') {
    candidate = parsed.searchParams.get('v') ?? '';
  } else if (segments.length >= 2 && ['shorts', 'embed', 'live', 'v'].includes(segments[0])) {
    candidate = segments[1] ?? '';
  } else {
    candidate = parsed.searchParams.get('v') ?? '';
  }

  return YOUTUBE_ID_RE.test(candidate) ? candidate : null;
}

/** Tự tạo URL ảnh bìa YouTube chuẩn từ mã video, không gọi mạng ngoài từ server. */
export function getYouTubeThumbnailUrl(rawUrl: string): string {
  const id = extractYouTubeVideoId(rawUrl);
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : '';
}

/** Kiểm tra URL ảnh bìa có phải ảnh tự sinh mặc định của YouTube hay không. */
export function isAutoYouTubeThumbnail(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  if (!parsed) return false;
  return parsed.hostname.toLowerCase() === 'i.ytimg.com' && /^\/vi\/[A-Za-z0-9_-]{11}\/(?:hqdefault|mqdefault|sddefault|maxresdefault)\.jpg$/.test(parsed.pathname);
}

/** Chọn ảnh đại diện hiển thị: ảnh bìa riêng → ảnh bìa YouTube tự động → ảnh sản phẩm gắn kèm → rỗng. */
export function resolveVideoThumbnail(input: {
  video_url: string;
  thumbnail_url?: string | null;
  product_image_url?: string | null;
}): string {
  const custom = String(input.thumbnail_url ?? '').trim();
  if (custom && isSafeImageUrl(custom)) return custom;
  const ytThumb = getYouTubeThumbnailUrl(input.video_url);
  if (ytThumb) return ytThumb;
  const prodImg = String(input.product_image_url ?? '').trim();
  if (prodImg && isSafeImageUrl(prodImg)) return prodImg;
  return '';
}

/** Lấy tên miền ngắn gọn để hiển thị tham khảo trên giao diện. */
export function getSafeHostLabel(rawUrl: string): string {
  const parsed = parseHttpsUrl(rawUrl);
  if (!parsed) return '';
  return parsed.hostname.replace(/^www\./i, '');
}
