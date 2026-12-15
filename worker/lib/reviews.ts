export interface PublicReview {
  id: number;
  sku: string;
  reviewer_name: string;
  phone_masked: string;
  rating: number;
  title: string;
  comment: string;
  admin_reply: string;
  admin_reply_at: string | null;
  is_verified: number;
  created_at: string;
}

export interface ReviewSummary {
  average: number;
  total: number;
  breakdown: Record<'1' | '2' | '3' | '4' | '5', number>;
}

export interface OrderItemReview {
  id: number;
  sku: string;
  rating: number;
  title: string;
  comment: string;
  reviewer_name: string;
  status: 'VISIBLE' | 'HIDDEN';
  admin_reply: string;
  admin_reply_at: string | null;
  created_at: string;
}

interface SummaryRow {
  total: number;
  avg_rating: number | null;
  s5: number | null;
  s4: number | null;
  s3: number | null;
  s2: number | null;
  s1: number | null;
}

export async function getReviewSummaryAndList(
  db: D1Database,
  sku: string,
  opts: { page?: number; pageSize?: number; rating?: number } = {},
): Promise<{ summary: ReviewSummary; reviews: PublicReview[]; filteredTotal: number }> {
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, opts.pageSize ?? 10));
  const ratingFilter = opts.rating && opts.rating >= 1 && opts.rating <= 5 ? opts.rating : null;

  const [sumRes, countRes, listRes] = await db.batch([
    db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           AVG(rating) AS avg_rating,
           SUM(CASE WHEN rating = 5 THEN 1 ELSE 0 END) AS s5,
           SUM(CASE WHEN rating = 4 THEN 1 ELSE 0 END) AS s4,
           SUM(CASE WHEN rating = 3 THEN 1 ELSE 0 END) AS s3,
           SUM(CASE WHEN rating = 2 THEN 1 ELSE 0 END) AS s2,
           SUM(CASE WHEN rating = 1 THEN 1 ELSE 0 END) AS s1
         FROM product_reviews
         WHERE sku = ? AND status = 'VISIBLE'`,
      )
      .bind(sku),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM product_reviews
         WHERE sku = ?1 AND status = 'VISIBLE' AND (?2 IS NULL OR rating = ?2)`,
      )
      .bind(sku, ratingFilter),
    db
      .prepare(
        `SELECT id, sku, reviewer_name, phone_masked, rating, title, comment,
                admin_reply, admin_reply_at, is_verified, created_at
         FROM product_reviews
         WHERE sku = ?1 AND status = 'VISIBLE' AND (?2 IS NULL OR rating = ?2)
         ORDER BY created_at DESC, id DESC
         LIMIT ?3 OFFSET ?4`,
      )
      .bind(sku, ratingFilter, pageSize, (page - 1) * pageSize),
  ]);

  const raw = (sumRes.results[0] as SummaryRow | undefined) ?? {
    total: 0,
    avg_rating: null,
    s5: 0,
    s4: 0,
    s3: 0,
    s2: 0,
    s1: 0,
  };
  const total = Number(raw.total || 0);
  const average = total > 0 && raw.avg_rating !== null ? Math.round(Number(raw.avg_rating) * 10) / 10 : 0;

  return {
    summary: {
      average,
      total,
      breakdown: {
        '5': Number(raw.s5 || 0),
        '4': Number(raw.s4 || 0),
        '3': Number(raw.s3 || 0),
        '2': Number(raw.s2 || 0),
        '1': Number(raw.s1 || 0),
      },
    },
    reviews: listRes.results as unknown as PublicReview[],
    filteredTotal: Number((countRes.results[0] as { n: number } | undefined)?.n || 0),
  };
}

export async function getReviewSummariesBySkus(
  db: D1Database,
): Promise<Map<string, { average: number; total: number }>> {
  const { results } = await db
    .prepare(
      `SELECT sku, COUNT(*) AS total, AVG(rating) AS avg_rating
       FROM product_reviews
       WHERE status = 'VISIBLE'
       GROUP BY sku`,
    )
    .all<{ sku: string; total: number; avg_rating: number | null }>();
  const map = new Map<string, { average: number; total: number }>();
  for (const r of results) {
    const total = Number(r.total || 0);
    const average = total > 0 && r.avg_rating !== null ? Math.round(Number(r.avg_rating) * 10) / 10 : 0;
    map.set(r.sku, { average, total });
  }
  return map;
}

export async function getOrderReviewsMap(db: D1Database, orderId: number): Promise<Map<string, OrderItemReview>> {
  const { results } = await db
    .prepare(
      `SELECT id, sku, rating, title, comment, reviewer_name, status, admin_reply, admin_reply_at, created_at
       FROM product_reviews
       WHERE order_id = ?`,
    )
    .bind(orderId)
    .all<OrderItemReview>();
  const map = new Map<string, OrderItemReview>();
  for (const r of results) {
    map.set(r.sku, r);
  }
  return map;
}
