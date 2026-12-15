// API quản trị đánh giá sản phẩm: /api/admin/reviews, /api/admin/reviews/:id
import { idSchema, reviewListQuery, reviewUpdateInput } from '../../src/shared/schemas';
import { ApiError, ok, parseBody, parseQuery } from '../lib/http';
import { auditStmt } from './audit';
import { route } from './router';

const REVIEWS_PERM = { permission: 'website' as const };

const reviewId = (params: Record<string, string>) => {
  const p = idSchema.safeParse(params.id);
  if (!p.success) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy đánh giá.');
  return p.data;
};

const SELECT_ADMIN_REVIEW = `
  SELECT r.id, r.sku, r.order_id, r.order_code, r.reviewer_name, r.phone_masked,
         r.rating, r.title, r.comment, r.admin_reply, r.admin_reply_at,
         r.status, r.is_verified, r.created_at, r.updated_at,
         COALESCE(p.name, r.sku) AS product_name,
         COALESCE(p.slug, '') AS product_slug
  FROM product_reviews r
  LEFT JOIN products p ON p.sku = r.sku
`;

route(
  'GET',
  '/reviews',
  async ({ env, url }) => {
    const q = parseQuery(url, reviewListQuery);
    const where = `WHERE (?1 IS NULL OR r.status = ?1)
      AND (?2 IS NULL OR r.rating = ?2)
      AND (?3 IS NULL OR r.sku = ?3)
      AND (?4 IS NULL OR r.reviewer_name LIKE '%' || ?4 || '%' OR r.title LIKE '%' || ?4 || '%'
           OR r.comment LIKE '%' || ?4 || '%' OR r.order_code LIKE '%' || ?4 || '%'
           OR r.sku LIKE '%' || ?4 || '%' OR r.phone_masked LIKE '%' || ?4 || '%'
           OR COALESCE(p.name, '') LIKE '%' || ?4 || '%')`;

    const [items, total, statsRes] = await env.DB.batch([
      env.DB.prepare(
        `${SELECT_ADMIN_REVIEW} ${where}
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT ?5 OFFSET ?6`,
      ).bind(
        q.status ?? null,
        q.rating ?? null,
        q.sku || null,
        q.q || null,
        q.page_size,
        (q.page - 1) * q.page_size,
      ),
      env.DB.prepare(
        `SELECT COUNT(*) AS n
         FROM product_reviews r
         LEFT JOIN products p ON p.sku = r.sku
         ${where}`,
      ).bind(q.status ?? null, q.rating ?? null, q.sku || null, q.q || null),
      env.DB.prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status = 'VISIBLE' THEN 1 ELSE 0 END) AS visible,
           SUM(CASE WHEN status = 'HIDDEN' THEN 1 ELSE 0 END) AS hidden,
           AVG(CASE WHEN status = 'VISIBLE' THEN rating ELSE NULL END) AS avg_rating
         FROM product_reviews`,
      ),
    ]);

    const rawStats = (statsRes.results[0] as
      | { total: number; visible: number | null; hidden: number | null; avg_rating: number | null }
      | undefined) ?? { total: 0, visible: 0, hidden: 0, avg_rating: null };

    return ok({
      items: items.results,
      total: Number((total.results[0] as { n: number } | undefined)?.n || 0),
      page: q.page,
      page_size: q.page_size,
      stats: {
        total: Number(rawStats.total || 0),
        visible: Number(rawStats.visible || 0),
        hidden: Number(rawStats.hidden || 0),
        avg_rating:
          rawStats.avg_rating !== null && rawStats.avg_rating !== undefined
            ? Math.round(Number(rawStats.avg_rating) * 10) / 10
            : 0,
      },
    });
  },
  REVIEWS_PERM,
);

route(
  'PUT',
  '/reviews/:id',
  async ({ env, req, params, user }) => {
    const id = reviewId(params);
    const existing = await env.DB.prepare(
      'SELECT id, sku, order_code, rating, status, admin_reply FROM product_reviews WHERE id = ?',
    )
      .bind(id)
      .first<{
        id: number;
        sku: string;
        order_code: string;
        rating: number;
        status: string;
        admin_reply: string;
      }>();
    if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy đánh giá.');

    const body = await parseBody(req, reviewUpdateInput, 16384);
    const sets: string[] = [];
    const binds: unknown[] = [];

    if (body.rating !== undefined) {
      sets.push('rating = ?');
      binds.push(body.rating);
    }
    if (body.reviewer_name !== undefined) {
      sets.push('reviewer_name = ?');
      binds.push(body.reviewer_name);
    }
    if (body.title !== undefined) {
      sets.push('title = ?');
      binds.push(body.title);
    }
    if (body.comment !== undefined) {
      sets.push('comment = ?');
      binds.push(body.comment);
    }
    if (body.status !== undefined) {
      sets.push('status = ?');
      binds.push(body.status);
    }
    if (body.admin_reply !== undefined) {
      sets.push('admin_reply = ?');
      binds.push(body.admin_reply);
      if (body.admin_reply === '') {
        sets.push('admin_reply_at = NULL');
      } else if (body.admin_reply !== existing.admin_reply) {
        sets.push("admin_reply_at = datetime('now')");
      }
    }

    sets.push("updated_at = datetime('now')");
    binds.push(id);

    await env.DB.batch([
      env.DB.prepare(`UPDATE product_reviews SET ${sets.join(', ')} WHERE id = ?`).bind(...binds),
      auditStmt(env.DB, user.id, 'review.update', 'review', id, {
        sku: existing.sku,
        order_code: existing.order_code,
        from_status: existing.status,
        to_status: body.status ?? existing.status,
        rating: body.rating ?? existing.rating,
        has_reply: body.admin_reply !== undefined ? body.admin_reply.length > 0 : existing.admin_reply.length > 0,
      }),
    ]);

    const updated = await env.DB.prepare(`${SELECT_ADMIN_REVIEW} WHERE r.id = ?`).bind(id).first();
    return ok(updated);
  },
  REVIEWS_PERM,
);

route(
  'DELETE',
  '/reviews/:id',
  async ({ env, params, user }) => {
    const id = reviewId(params);
    const existing = await env.DB.prepare(
      'SELECT id, sku, order_code, rating FROM product_reviews WHERE id = ?',
    )
      .bind(id)
      .first<{ id: number; sku: string; order_code: string; rating: number }>();
    if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy đánh giá.');

    await env.DB.batch([
      env.DB.prepare('DELETE FROM product_reviews WHERE id = ?').bind(id),
      auditStmt(env.DB, user.id, 'review.delete', 'review', id, {
        sku: existing.sku,
        order_code: existing.order_code,
        rating: existing.rating,
      }),
    ]);

    return ok({ id });
  },
  REVIEWS_PERM,
);
