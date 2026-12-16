import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../worker/index';
import { api, callWorker, createUser, makeEnv, seedProducts } from './helpers';

const DG = 'VK-DEGREASER-500ML';
const BM = 'VK-BOSSMAN-DESCALER-500ML';
const DG_SLUG =
  'tay-dau-mo-da-nang-cao-cap-vkinno-500ml-chuyen-dung-cho-bep-tu-bep-hong-ngoai-an-toan-be-mat-bep';

const SHELL =
  '<!doctype html><html><head><title>__VK_TITLE__VKINNO</title><meta name="description" content="__VK_DESC__" /><link rel="canonical" href="https://vkinno.vn/__VK_CANONICAL__" /><meta property="og:image" content="https://vkinno.vn/__VK_IMAGE__" /><script type="application/ld+json">"__VK_SCHEMA__"</script></head><body><!--__VK_BODY__--></body></html>';

function storefrontAssets(): Fetcher {
  return {
    fetch: async (input: Request | string) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (url.pathname === '/vk-khung/san-pham-danh-sach/' || url.pathname === '/vk-khung/san-pham-chi-tiet/') {
        return new Response(SHELL, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      return new Response('NOT FOUND', { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    },
  } as unknown as Fetcher;
}

describe('Hệ thống Đánh giá sản phẩm (Migration 0016, API công khai, Trang SP & Quản trị)', () => {
  let env: Env;
  let admin: { id: number };
  let staff: { id: number };

  beforeEach(async () => {
    env = await makeEnv({ ASSETS: storefrontAssets() });
    await seedProducts(env.DB);
    admin = await createUser(env.DB, 'ADMIN');
    staff = await createUser(env.DB, 'STAFF');
  });

  async function createCompletedOrder(
    phone = '0912345678',
    items: Array<{ sku: string; quantity: number }> = [{ sku: DG, quantity: 1 }],
  ) {
    const createRes = await api(
      env,
      '/orders',
      {
        method: 'POST',
        body: JSON.stringify({
          channel: 'WEB',
          customer: { phone, name: 'Chị Lan', address: '12 Lê Lợi, Hà Nội' },
          shipping_address: '12 Lê Lợi, Hà Nội',
          notes: '',
          items,
          shipping_fee_vnd: 0,
          discount_vnd: 0,
          payment_method: 'COD',
        }),
      },
      admin,
    );
    const created = ((await createRes.json()) as any).data;
    for (const to of ['PACKED', 'SHIPPING', 'COMPLETED']) {
      await api(env, `/orders/${created.id}/transition`, { method: 'POST', body: JSON.stringify({ to }) }, admin);
    }
    return created as { id: number; order_code: string };
  }

  async function submitPublicReview(body: Record<string, unknown>, ip = '10.20.30.40') {
    const res = await callWorker(
      new Request('https://test.local/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
        body: JSON.stringify(body),
      }),
      env,
    );
    return { status: res.status, json: (await res.json()) as any };
  }

  it('xác thực qua mã đơn + SĐT, chỉ cho phép đơn COMPLETED & sản phẩm có trong đơn, chống trùng lặp và bảo mật SĐT', async () => {
    // 1. Tạo đơn PENDING chưa hoàn tất -> không được đánh giá
    const pendingRes = await api(
      env,
      '/orders',
      {
        method: 'POST',
        body: JSON.stringify({
          channel: 'WEB',
          customer: { phone: '0988777666', name: 'Anh Bình', address: 'HN' },
          shipping_address: 'HN',
          items: [{ sku: DG, quantity: 1 }],
          shipping_fee_vnd: 0,
          discount_vnd: 0,
          payment_method: 'COD',
        }),
      },
      admin,
    );
    const pendingOrder = ((await pendingRes.json()) as any).data;

    const failPending = await submitPublicReview({
      order_code: pendingOrder.order_code,
      customer_phone: '0988777666',
      sku: DG,
      rating: 5,
      comment: 'Chưa giao đã đánh giá',
    });
    expect(failPending.status).toBe(400);
    expect(failPending.json.error).toContain('giao thành công');

    // 2. Đơn hoàn tất -> tra cứu trả can_review: true, chưa có review
    const order = await createCompletedOrder('0912345678', [{ sku: DG, quantity: 2 }]);
    const trackBefore = await callWorker(
      new Request(`https://test.local/api/orders/track?code=${order.order_code}&phone=0912345678`, {
        headers: { 'CF-Connecting-IP': '10.20.30.41' },
      }),
      env,
    );
    expect(trackBefore.status).toBe(200);
    const trackBeforeJson = (await trackBefore.json()) as any;
    expect(trackBeforeJson.order.can_review).toBe(true);
    expect(trackBeforeJson.order.items[0].review).toBeNull();

    // 3. Sai SĐT -> 404, sai SKU không có trong đơn -> 400
    const wrongPhone = await submitPublicReview({
      order_code: order.order_code,
      customer_phone: '0911111111',
      sku: DG,
      rating: 5,
    });
    expect(wrongPhone.status).toBe(404);

    const wrongSku = await submitPublicReview({
      order_code: order.order_code,
      customer_phone: '0912345678',
      sku: BM,
      rating: 5,
    });
    expect(wrongSku.status).toBe(400);

    // 4. Gửi đánh giá hợp lệ -> 201, SĐT bị hash/mask, không lộ SĐT thật hay order_code
    const okRes = await submitPublicReview({
      order_code: order.order_code,
      customer_phone: '+84 912 345 678',
      sku: DG,
      rating: 5,
      reviewer_name: 'Chị Lan Hà Nội',
      title: 'Tẩy sạch dầu mỡ bếp từ rất nhanh',
      comment: 'Xịt lên lưới hút mùi ủ 10 phút là trôi sạch bóng.',
    });
    expect(okRes.status).toBe(201);
    expect(okRes.json.ok).toBe(true);
    expect(okRes.json.review.phone_masked).toBe('0912***678');
    expect(okRes.json.review.phone_hash).toBeUndefined();
    expect(okRes.json.review.order_code).toBeUndefined();
    expect(okRes.json.review.order_id).toBeUndefined();

    // Kiểm tra DB không lưu SĐT thô
    const dbRow = await env.DB.prepare('SELECT phone_hash, phone_masked FROM product_reviews WHERE id = ?')
      .bind(okRes.json.review.id)
      .first<{ phone_hash: string; phone_masked: string }>();
    expect(dbRow?.phone_masked).toBe('0912***678');
    expect(dbRow?.phone_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(dbRow?.phone_hash).not.toContain('0912345678');

    // 5. Chống đánh giá trùng cho cùng đơn + SKU -> 409
    const dupRes = await submitPublicReview({
      order_code: order.order_code,
      customer_phone: '0912345678',
      sku: DG,
      rating: 4,
      comment: 'Gửi lại lần 2',
    });
    expect(dupRes.status).toBe(409);

    // 6. Tra cứu đơn sau đánh giá -> item đã gắn review
    const trackAfter = await callWorker(
      new Request(`https://test.local/api/orders/track?code=${order.order_code}&phone=0912345678`, {
        headers: { 'CF-Connecting-IP': '10.20.30.42' },
      }),
      env,
    );
    const trackAfterJson = (await trackAfter.json()) as any;
    expect(trackAfterJson.order.items[0].review).toMatchObject({
      rating: 5,
      title: 'Tẩy sạch dầu mỡ bếp từ rất nhanh',
    });
  });

  it('cho phép gửi đánh giá chỉ bằng SĐT (không cần order_code/title), tự gắn đơn COMPLETED mới nhất chưa đánh giá và giữ nguyên code+phone ở /api/orders/track', async () => {
    // 1. Chỉ có đơn PENDING -> 400
    await api(
      env,
      '/orders',
      {
        method: 'POST',
        body: JSON.stringify({
          channel: 'WEB',
          customer: { phone: '0977111222', name: 'Anh Hùng', address: 'HCM' },
          shipping_address: 'HCM',
          items: [{ sku: DG, quantity: 1 }],
          shipping_fee_vnd: 0,
          discount_vnd: 0,
          payment_method: 'COD',
        }),
      },
      admin,
    );
    const pendingRes = await submitPublicReview(
      { customer_phone: '0977111222', sku: DG, rating: 5, comment: 'Chưa giao' },
      '10.30.0.1',
    );
    expect(pendingRes.status).toBe(400);

    // 2. Tạo 2 đơn COMPLETED cho cùng SĐT & SKU -> gửi lần 1 gắn đơn mới nhất (o2), lần 2 gắn o1, lần 3 -> 409
    const o1 = await createCompletedOrder('0933444555', [{ sku: DG, quantity: 1 }]);
    const o2 = await createCompletedOrder('0933444555', [{ sku: DG, quantity: 1 }]);

    const r1 = await submitPublicReview(
      { customer_phone: '0933444555', sku: DG, rating: 5, comment: 'Đơn mới nhất dùng rất thích' },
      '10.30.0.2',
    );
    expect(r1.status).toBe(201);
    expect(r1.json.review.title).toBe('');

    const dbR1 = await env.DB.prepare('SELECT order_id, order_code FROM product_reviews WHERE id = ?')
      .bind(r1.json.review.id)
      .first<{ order_id: number; order_code: string }>();
    expect(dbR1?.order_id).toBe(o2.id);

    const r2 = await submitPublicReview(
      { customer_phone: '0933444555', sku: DG, rating: 4, comment: 'Đánh giá cho đơn trước đó' },
      '10.30.0.3',
    );
    expect(r2.status).toBe(201);

    const dbR2 = await env.DB.prepare('SELECT order_id, order_code FROM product_reviews WHERE id = ?')
      .bind(r2.json.review.id)
      .first<{ order_id: number; order_code: string }>();
    expect(dbR2?.order_id).toBe(o1.id);

    const r3 = await submitPublicReview(
      { customer_phone: '0933444555', sku: DG, rating: 5, comment: 'Không còn đơn chưa đánh giá' },
      '10.30.0.4',
    );
    expect(r3.status).toBe(409);

    // 3. SĐT chưa mua SKU này -> 404
    const notBought = await submitPublicReview(
      { customer_phone: '0933444555', sku: BM, rating: 5 },
      '10.30.0.5',
    );
    expect(notBought.status).toBe(404);

    // 4. GET /api/orders/track vẫn bắt buộc có cả code và phone
    const trackNoCode = await callWorker(
      new Request('https://test.local/api/orders/track?phone=0933444555', {
        headers: { 'CF-Connecting-IP': '10.30.0.6' },
      }),
      env,
    );
    expect(trackNoCode.status).toBe(400);

    // 5. Form PDP không còn ô order_code và title
    const pdpHtml = await (await callWorker(new Request(`https://vkinno.vn/san-pham/${DG_SLUG}`), env)).text();
    expect(pdpHtml).toContain('id="pdp-review-phone"');
    expect(pdpHtml).not.toContain('id="pdp-review-order-code"');
    expect(pdpHtml).not.toContain('id="pdp-review-title"');
  });

  it('giới hạn tần suất chống spam (rate limit) trên POST /api/reviews', async () => {
    const ip = '10.99.99.99';
    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      const r = await submitPublicReview(
        {
          order_code: 'VK0000',
          customer_phone: '0912345678',
          sku: DG,
          rating: 5,
        },
        ip,
      );
      lastStatus = r.status;
    }
    expect(lastStatus).toBe(429);
  });

  it('hiển thị điểm sao và danh sách đánh giá trên PDP /san-pham/:slug, thẻ /san-pham, và quản trị ẩn/sửa/trả lời/xoá', async () => {
    const o1 = await createCompletedOrder('0912345678', [{ sku: DG, quantity: 1 }]);
    const o2 = await createCompletedOrder('0987654321', [{ sku: DG, quantity: 1 }]);

    expect(
      (
        await submitPublicReview(
          {
            order_code: o1.order_code,
            customer_phone: '0912345678',
            sku: DG,
            rating: 5,
            comment: 'Rất hài lòng!',
          },
          '10.50.0.1',
        )
      ).status,
    ).toBe(201);

    expect(
      (
        await submitPublicReview(
          {
            order_code: o2.order_code,
            customer_phone: '0987654321',
            sku: DG,
            rating: 4,
            comment: 'Dùng ổn, giao nhanh.',
          },
          '10.50.0.2',
        )
      ).status,
    ).toBe(201);

    // 1. GET /api/reviews trả tổng hợp 4.5 sao & 2 đánh giá
    const listPub = await callWorker(new Request(`https://test.local/api/reviews?sku=${DG}`), env);
    expect(listPub.status).toBe(200);
    const pubJson = (await listPub.json()) as any;
    expect(pubJson.summary.average).toBe(4.5);
    expect(pubJson.summary.total).toBe(2);
    expect(pubJson.summary.breakdown['5']).toBe(1);
    expect(pubJson.summary.breakdown['4']).toBe(1);
    expect(pubJson.reviews).toHaveLength(2);

    // 2. Trang chi tiết sản phẩm hiển thị điểm sao, danh sách đánh giá và aggregateRating
    const pdpHtml = await (await callWorker(new Request(`https://vkinno.vn/san-pham/${DG_SLUG}`), env)).text();
    expect(pdpHtml).toContain('4.5');
    expect(pdpHtml).toContain('2 đánh giá đã xác thực');
    expect(pdpHtml).toContain('Rất hài lòng!');
    expect(pdpHtml).toContain('Dùng ổn, giao nhanh.');
    expect(pdpHtml).toContain('0912***678');
    expect(pdpHtml).toContain('"AggregateRating"');

    // 3. Trang danh sách /san-pham hiển thị sao trên thẻ sản phẩm
    const catalogHtml = await (await callWorker(new Request('https://vkinno.vn/san-pham'), env)).text();
    expect(catalogHtml).toContain(`data-card-rating="${DG}"`);

    // 4. Phân quyền quản trị: chưa đăng nhập 401, STAFF mặc định 403, ADMIN 200
    expect((await api(env, '/reviews')).status).toBe(401);
    expect((await api(env, '/reviews', {}, staff)).status).toBe(403);
    const adminListRes = await api(env, '/reviews', {}, admin);
    expect(adminListRes.status).toBe(200);
    const adminList = (await adminListRes.json()) as any;
    expect(adminList.data.items).toHaveLength(2);
    expect(adminList.data.stats).toMatchObject({ total: 2, visible: 2, hidden: 0, avg_rating: 4.5 });

    // 5. Admin ẩn đánh giá 4 sao và phản hồi đánh giá 5 sao
    const fourStar = adminList.data.items.find((r: any) => r.rating === 4);
    const fiveStar = adminList.data.items.find((r: any) => r.rating === 5);

    const hideRes = await api(
      env,
      `/reviews/${fourStar.id}`,
      { method: 'PUT', body: JSON.stringify({ status: 'HIDDEN' }) },
      admin,
    );
    expect(hideRes.status).toBe(200);
    expect(((await hideRes.json()) as any).data.status).toBe('HIDDEN');

    const replyRes = await api(
      env,
      `/reviews/${fiveStar.id}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          comment: 'Xịt lên lưới hút mùi ủ 10 phút là trôi sạch bóng. (Đã kiểm chứng)',
          admin_reply: 'Cảm ơn chị Lan đã tin dùng sản phẩm VKINNO!',
        }),
      },
      admin,
    );
    expect(replyRes.status).toBe(200);
    expect(((await replyRes.json()) as any).data.admin_reply).toContain('Cảm ơn chị Lan');

    // Sau khi ẩn: public API & PDP chỉ còn 1 đánh giá (5.0 sao) và hiện phản hồi shop
    const pubAfter = (await (await callWorker(new Request(`https://test.local/api/reviews?sku=${DG}`), env)).json()) as any;
    expect(pubAfter.summary.average).toBe(5);
    expect(pubAfter.summary.total).toBe(1);
    expect(pubAfter.reviews).toHaveLength(1);
    expect(pubAfter.reviews[0].admin_reply).toContain('Cảm ơn chị Lan');

    const pdpAfter = await (await callWorker(new Request(`https://vkinno.vn/san-pham/${DG_SLUG}`), env)).text();
    expect(pdpAfter).toContain('Cảm ơn chị Lan đã tin dùng sản phẩm VKINNO!');
    expect(pdpAfter).not.toContain('Dùng ổn, giao nhanh.');

    // 6. Admin xoá đánh giá ẩn
    const delRes = await api(env, `/reviews/${fourStar.id}`, { method: 'DELETE' }, admin);
    expect(delRes.status).toBe(200);
    const afterDel = (await (await api(env, '/reviews', {}, admin)).json()) as any;
    expect(afterDel.data.items).toHaveLength(1);
  });
});
