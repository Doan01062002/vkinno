// API quản trị video hướng dẫn: /api/admin/videos, /api/admin/videos/:id
import {
  idSchema,
  tutorialVideoInput,
  tutorialVideoListQuery,
  tutorialVideoUpdateInput,
} from '../../src/shared/schemas';
import {
  detectVideoPlatform,
  getYouTubeThumbnailUrl,
  isAutoYouTubeThumbnail,
  resolveVideoThumbnail,
} from '../../src/shared/videos';
import { ApiError, ok, parseBody, parseQuery } from '../lib/http';
import { SELECT_TUTORIAL_VIDEO, type TutorialVideoRow } from '../lib/videos';
import { auditStmt } from './audit';
import { route } from './router';

const VIDEOS_PERM = { permission: 'website' as const };

const videoId = (params: Record<string, string>) => {
  const p = idSchema.safeParse(params.id);
  if (!p.success) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy video hướng dẫn.');
  return p.data;
};

function withResolvedThumb(row: TutorialVideoRow) {
  return {
    ...row,
    resolved_thumbnail_url: resolveVideoThumbnail({
      video_url: row.video_url,
      thumbnail_url: row.thumbnail_url,
      product_image_url: row.product_image_url,
    }),
  };
}

async function ensureProductSkuExists(db: D1Database, sku: string): Promise<void> {
  if (!sku) return;
  const prod = await db.prepare('SELECT sku FROM products WHERE sku = ?').bind(sku).first<{ sku: string }>();
  if (!prod) {
    throw new ApiError(422, 'VALIDATION', 'Không tìm thấy sản phẩm tương ứng với mã SKU đã chọn.', {
      product_sku: ['Mã SKU sản phẩm không tồn tại.'],
    });
  }
}

route(
  'GET',
  '/videos',
  async ({ env, url }) => {
    const q = parseQuery(url, tutorialVideoListQuery);
    const activeFilter = q.is_active === undefined ? null : Number(q.is_active);
    const where = `WHERE (?1 IS NULL OR v.platform = ?1)
      AND (?2 IS NULL OR v.is_active = ?2)
      AND (?3 IS NULL OR v.product_sku = ?3)
      AND (?4 IS NULL OR v.title LIKE '%' || ?4 || '%' OR v.description LIKE '%' || ?4 || '%'
           OR v.video_url LIKE '%' || ?4 || '%' OR v.product_sku LIKE '%' || ?4 || '%'
           OR COALESCE(p.name, '') LIKE '%' || ?4 || '%')`;

    const [items, total, statsRes] = await env.DB.batch([
      env.DB.prepare(
        `${SELECT_TUTORIAL_VIDEO} ${where}
         ORDER BY v.sort_order ASC, v.id DESC
         LIMIT ?5 OFFSET ?6`,
      ).bind(
        q.platform ?? null,
        activeFilter,
        q.product_sku || null,
        q.q || null,
        q.page_size,
        (q.page - 1) * q.page_size,
      ),
      env.DB.prepare(
        `SELECT COUNT(*) AS n
         FROM tutorial_videos v
         LEFT JOIN products p ON p.sku = v.product_sku AND v.product_sku <> ''
         ${where}`,
      ).bind(q.platform ?? null, activeFilter, q.product_sku || null, q.q || null),
      env.DB.prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active,
           SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END) AS inactive
         FROM tutorial_videos`,
      ),
    ]);

    const rawStats = (statsRes.results[0] as
      | { total: number; active: number | null; inactive: number | null }
      | undefined) ?? { total: 0, active: 0, inactive: 0 };

    return ok({
      items: (items.results as unknown as TutorialVideoRow[]).map(withResolvedThumb),
      total: Number((total.results[0] as { n: number } | undefined)?.n || 0),
      page: q.page,
      page_size: q.page_size,
      stats: {
        total: Number(rawStats.total || 0),
        active: Number(rawStats.active || 0),
        inactive: Number(rawStats.inactive || 0),
      },
    });
  },
  VIDEOS_PERM,
);

route(
  'POST',
  '/videos',
  async ({ env, req, user }) => {
    const body = await parseBody(req, tutorialVideoInput, 16384);
    await ensureProductSkuExists(env.DB, body.product_sku);

    const platform = body.platform ?? detectVideoPlatform(body.video_url);
    const thumbnailUrl = body.thumbnail_url || getYouTubeThumbnailUrl(body.video_url);

    const ins = await env.DB.prepare(
      `INSERT INTO tutorial_videos (
         title, description, platform, video_url, thumbnail_url, product_sku, sort_order, is_active
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        body.title,
        body.description,
        platform,
        body.video_url,
        thumbnailUrl,
        body.product_sku,
        body.sort_order,
        body.is_active,
      )
      .run();

    const newId = Number(ins.meta.last_row_id);
    await env.DB.batch([
      auditStmt(env.DB, user.id, 'video.create', 'video', newId, {
        title: body.title,
        platform,
        video_url: body.video_url,
        product_sku: body.product_sku,
        is_active: body.is_active,
      }),
    ]);

    const created = await env.DB.prepare(`${SELECT_TUTORIAL_VIDEO} WHERE v.id = ?`)
      .bind(newId)
      .first<TutorialVideoRow>();
    return ok(created ? withResolvedThumb(created) : null, 201);
  },
  VIDEOS_PERM,
);

route(
  'PUT',
  '/videos/:id',
  async ({ env, req, params, user }) => {
    const id = videoId(params);
    const existing = await env.DB.prepare(
      'SELECT id, title, platform, video_url, thumbnail_url, product_sku, sort_order, is_active FROM tutorial_videos WHERE id = ?',
    )
      .bind(id)
      .first<{
        id: number;
        title: string;
        platform: string;
        video_url: string;
        thumbnail_url: string;
        product_sku: string;
        sort_order: number;
        is_active: number;
      }>();
    if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy video hướng dẫn.');

    const body = await parseBody(req, tutorialVideoUpdateInput, 16384);
    if (body.product_sku !== undefined) {
      await ensureProductSkuExists(env.DB, body.product_sku);
    }

    const nextVideoUrl = body.video_url ?? existing.video_url;
    const nextPlatform =
      body.platform ??
      (body.video_url !== undefined && body.video_url !== existing.video_url
        ? detectVideoPlatform(nextVideoUrl)
        : existing.platform);

    let nextThumbnailUrl = existing.thumbnail_url;
    if (body.thumbnail_url !== undefined) {
      nextThumbnailUrl = body.thumbnail_url || getYouTubeThumbnailUrl(nextVideoUrl);
    } else if (body.video_url !== undefined && body.video_url !== existing.video_url) {
      if (!existing.thumbnail_url || isAutoYouTubeThumbnail(existing.thumbnail_url)) {
        nextThumbnailUrl = getYouTubeThumbnailUrl(nextVideoUrl);
      }
    }

    const sets: string[] = [];
    const binds: unknown[] = [];

    if (body.title !== undefined) {
      sets.push('title = ?');
      binds.push(body.title);
    }
    if (body.description !== undefined) {
      sets.push('description = ?');
      binds.push(body.description);
    }
    if (body.platform !== undefined || nextPlatform !== existing.platform) {
      sets.push('platform = ?');
      binds.push(nextPlatform);
    }
    if (body.video_url !== undefined) {
      sets.push('video_url = ?');
      binds.push(body.video_url);
    }
    if (body.thumbnail_url !== undefined || nextThumbnailUrl !== existing.thumbnail_url) {
      sets.push('thumbnail_url = ?');
      binds.push(nextThumbnailUrl);
    }
    if (body.product_sku !== undefined) {
      sets.push('product_sku = ?');
      binds.push(body.product_sku);
    }
    if (body.sort_order !== undefined) {
      sets.push('sort_order = ?');
      binds.push(body.sort_order);
    }
    if (body.is_active !== undefined) {
      sets.push('is_active = ?');
      binds.push(body.is_active);
    }

    sets.push("updated_at = datetime('now')");
    binds.push(id);

    await env.DB.batch([
      env.DB.prepare(`UPDATE tutorial_videos SET ${sets.join(', ')} WHERE id = ?`).bind(...binds),
      auditStmt(env.DB, user.id, 'video.update', 'video', id, {
        title: body.title ?? existing.title,
        platform: nextPlatform,
        from_active: existing.is_active,
        to_active: body.is_active ?? existing.is_active,
        product_sku: body.product_sku ?? existing.product_sku,
      }),
    ]);

    const updated = await env.DB.prepare(`${SELECT_TUTORIAL_VIDEO} WHERE v.id = ?`)
      .bind(id)
      .first<TutorialVideoRow>();
    return ok(updated ? withResolvedThumb(updated) : null);
  },
  VIDEOS_PERM,
);

route(
  'DELETE',
  '/videos/:id',
  async ({ env, params, user }) => {
    const id = videoId(params);
    const existing = await env.DB.prepare(
      'SELECT id, title, platform, video_url FROM tutorial_videos WHERE id = ?',
    )
      .bind(id)
      .first<{ id: number; title: string; platform: string; video_url: string }>();
    if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy video hướng dẫn.');

    await env.DB.batch([
      env.DB.prepare('DELETE FROM tutorial_videos WHERE id = ?').bind(id),
      auditStmt(env.DB, user.id, 'video.delete', 'video', id, {
        title: existing.title,
        platform: existing.platform,
        video_url: existing.video_url,
      }),
    ]);

    return ok({ id });
  },
  VIDEOS_PERM,
);
