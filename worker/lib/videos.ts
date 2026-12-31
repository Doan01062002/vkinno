import {
  isSafeImageUrl,
  resolveVideoThumbnail,
  type VideoPlatform,
} from '../../src/shared/videos';

export interface TutorialVideoRow {
  id: number;
  title: string;
  description: string;
  platform: VideoPlatform;
  video_url: string;
  thumbnail_url: string;
  product_sku: string;
  sort_order: number;
  is_active: number;
  created_at: string;
  updated_at: string;
  product_name: string;
  product_slug: string;
  product_image_url: string;
}

export interface PublicTutorialVideo {
  id: number;
  title: string;
  description: string;
  platform: VideoPlatform;
  video_url: string;
  thumbnail_url: string;
  has_custom_thumbnail: boolean;
  product_sku: string;
  product_name: string;
  product_slug: string;
  product_image_url: string;
  sort_order: number;
  created_at: string;
}

export const SELECT_TUTORIAL_VIDEO = `
  SELECT v.id, v.title, v.description, v.platform, v.video_url, v.thumbnail_url,
         v.product_sku, v.sort_order, v.is_active, v.created_at, v.updated_at,
         COALESCE(p.name, '') AS product_name,
         COALESCE(p.slug, '') AS product_slug,
         COALESCE(p.image_url, '') AS product_image_url
  FROM tutorial_videos v
  LEFT JOIN products p ON p.sku = v.product_sku AND v.product_sku <> ''
`;

export function toPublicTutorialVideo(row: TutorialVideoRow): PublicTutorialVideo {
  const customThumb = (row.thumbnail_url || '').trim();
  const safeCustom = Boolean(customThumb && isSafeImageUrl(customThumb));
  const resolved = resolveVideoThumbnail({
    video_url: row.video_url,
    thumbnail_url: row.thumbnail_url,
    product_image_url: row.product_image_url,
  });
  return {
    id: Number(row.id),
    title: row.title,
    description: row.description,
    platform: row.platform,
    video_url: row.video_url,
    thumbnail_url: resolved,
    has_custom_thumbnail: safeCustom,
    product_sku: row.product_sku || '',
    product_name: row.product_name || '',
    product_slug: row.product_slug || '',
    product_image_url: row.product_image_url && isSafeImageUrl(row.product_image_url) ? row.product_image_url : '',
    sort_order: Number(row.sort_order || 0),
    created_at: row.created_at,
  };
}

/** Danh sách video hướng dẫn đang bật cho trang công khai và API GET /api/videos. */
export async function listPublicTutorialVideos(
  db: D1Database,
  options: { sku?: string; platform?: VideoPlatform; limit?: number } = {},
): Promise<PublicTutorialVideo[]> {
  const sku = (options.sku || '').trim();
  const platform = options.platform ?? null;
  const limit = Math.min(200, Math.max(1, Math.round(options.limit ?? 100)));

  const res = await db
    .prepare(
      `${SELECT_TUTORIAL_VIDEO}
       WHERE v.is_active = 1
         AND (?1 IS NULL OR v.product_sku = ?1)
         AND (?2 IS NULL OR v.platform = ?2)
       ORDER BY v.sort_order ASC, v.id DESC
       LIMIT ?3`,
    )
    .bind(sku || null, platform, limit)
    .all<TutorialVideoRow>();

  return (res.results ?? []).map(toPublicTutorialVideo);
}
