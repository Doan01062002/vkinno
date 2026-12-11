import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../worker/index';
import { api, callWorker, createUser, makeEnv, seedProducts } from './helpers';

const DG = 'VK-DEGREASER-500ML'; // 85.000 đ
const BOSSMAN = 'VK-BOSSMAN-DESCALER-500ML'; // 69.000 đ
const COMBO = 'VK-COMBO-BOSSMAN-VKINNO-500ML'; // 145.000 đ

let env: Env;
let admin: { id: number; email: string; password: string };
let staff: { id: number; email: string; password: string };

beforeEach(async () => {
  env = await makeEnv();
  await seedProducts(env.DB);
  admin = await createUser(env.DB, 'ADMIN');
  staff = await createUser(env.DB, 'STAFF');
});

const postValidate = async (body: unknown) => {
  const res = await callWorker(
    new Request('https://test.local/api/vouchers/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `10.1.0.${Math.floor(Math.random() * 250)}` },
      body: JSON.stringify(body),
    }),
    env,
  );
  return { status: res.status, json: (await res.json()) as any };
};

const postOrder = async (body: Record<string, unknown> = {}) => {
  const res = await callWorker(
    new Request('https://test.local/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `10.2.0.${Math.floor(Math.random() * 250)}` },
      body: JSON.stringify({
        du_an: 'chu-dong-vkinno',
        privacy_consent: true,
        customer_name: 'Chị Phượng bTaskee',
        customer_phone: '0912345678',
        shipping_address: '10 Nguyễn Huệ, Quận 1, TP.HCM',
        payment_method: 'COD',
        items: [{ sku: BOSSMAN, quantity: 1 }],
        ...body,
      }),
    }),
    env,
  );
  return { status: res.status, json: (await res.json()) as any };
};

describe('E-Voucher Campaigns & Unique Codes (bTaskee 2.000 mã)', () => {
  it('RBAC: STAFF không truy cập được các endpoint quản trị khuyến mãi (403)', async () => {
    const r = await api(env, '/vouchers/campaigns', {}, staff);
    expect(r.status).toBe(403);
  });

  it('Tạo chiến dịch bTaskee 40% + Freeship, sinh 2.000 mã duy nhất và xuất CSV', async () => {
    const createRes = await api(
      env,
      '/vouchers/campaigns',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Làm sạch cùng VKINNO - bTaskee',
          partner_name: 'bTaskee',
          code_prefix: 'BTK',
          discount_type: 'PERCENT',
          discount_value: 40,
          free_shipping: 1,
          min_order_vnd: 0,
          max_uses_per_code: 1,
        }),
      },
      admin,
    );
    expect(createRes.status).toBe(201);
    const campId = ((await createRes.json()) as any).data.id;

    // Sinh 2.000 mã trong 1 lần gọi
    const genRes = await api(
      env,
      `/vouchers/campaigns/${campId}/generate`,
      {
        method: 'POST',
        body: JSON.stringify({ count: 2000, prefix: 'BTK', length: 8 }),
      },
      admin,
    );
    expect(genRes.status).toBe(201);
    const genJson = (await genRes.json()) as any;
    expect(genJson.data.generated).toBe(2000);
    expect(new Set(genJson.data.codes).size).toBe(2000);
    expect(genJson.data.codes[0]).toMatch(/^BTK-[A-Z0-9]{8}$/);

    // Kiểm tra tổng số mã trong D1
    const countRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM vouchers WHERE campaign_id = ?')
      .bind(campId)
      .first<{ n: number }>();
    expect(countRow?.n).toBe(2000);

    // Xuất CSV
    const expRes = await api(env, `/vouchers/campaigns/${campId}/export?status=UNUSED`, {}, admin);
    expect(expRes.status).toBe(200);
    expect(expRes.headers.get('Content-Type')).toContain('text/csv');
    const csv = await expRes.text();
    expect(csv.split('\r\n')).toHaveLength(2001); // 1 header + 2000 codes
  });

  it('Import danh sách mã từ bTaskee: nạp mới, lọc trùng, đếm mã sai định dạng', async () => {
    const createRes = await api(
      env,
      '/vouchers/campaigns',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'bTaskee Import Batch',
          partner_name: 'bTaskee',
          discount_type: 'PERCENT',
          discount_value: 40,
          free_shipping: 1,
        }),
      },
      admin,
    );
    const campId = ((await createRes.json()) as any).data.id;

    const impRes = await api(
      env,
      `/vouchers/campaigns/${campId}/import`,
      {
        method: 'POST',
        body: JSON.stringify({
          codes: ['btk001', 'BTK002', 'BTK001', 'KHACHCU10', 'ab', 'SAI@MA!'],
        }),
      },
      admin,
    );
    expect(impRes.status).toBe(201);
    const impJson = ((await impRes.json()) as any).data;
    expect(impJson.imported).toBe(2); // BTK001, BTK002
    expect(impJson.duplicates).toBe(2); // BTK001 lặp, KHACHCU10 trùng chiến dịch 1
    expect(impJson.invalid).toBe(2); // ab (<4 ký tự), SAI@MA!
  });

  it('Áp dụng mã bTaskee: giảm 40% + Freeship 0đ cho đơn dưới 199k, khoá mã dùng 1 lần', async () => {
    const createRes = await api(
      env,
      '/vouchers/campaigns',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'bTaskee 40% + Freeship',
          partner_name: 'bTaskee',
          discount_type: 'PERCENT',
          discount_value: 40,
          free_shipping: 1,
          max_uses_per_code: 1,
        }),
      },
      admin,
    );
    const campId = ((await createRes.json()) as any).data.id;
    await api(
      env,
      `/vouchers/campaigns/${campId}/import`,
      { method: 'POST', body: JSON.stringify({ codes: ['BTK-TEST-01'] }) },
      admin,
    );

    // 1. Validate trước trên giỏ hàng (1 chai Bossman 69.000đ)
    const valOk = await postValidate({ voucher_code: 'btk-test-01', items: [{ sku: BOSSMAN, quantity: 1 }] });
    expect(valOk.status).toBe(200);
    expect(valOk.json.voucher.discount_vnd).toBe(Math.round(69000 * 0.4)); // 27.600đ
    expect(valOk.json.voucher.free_shipping).toBe(true);
    expect(valOk.json.voucher.label).toBe('Giảm 40% + Freeship');

    // 2. Đặt đơn -> miễn phí ship (0đ dù tạm tính 69k < 199k), giảm 40%
    const placed = await postOrder({ voucher_code: 'BTK-TEST-01', items: [{ sku: BOSSMAN, quantity: 1 }] });
    expect(placed.status).toBe(201);
    expect(placed.json.order.subtotal_vnd).toBe(69000);
    expect(placed.json.order.discount_vnd).toBe(27600);
    expect(placed.json.order.shipping_fee_vnd).toBe(0);
    expect(placed.json.order.total_amount).toBe(69000 - 27600);

    // 3. Kiểm tra trạng thái mã trong DB đã chuyển thành USED
    const vRow = await env.DB.prepare('SELECT status, used_count, used_order_code FROM vouchers WHERE code = ?')
      .bind('BTK-TEST-01')
      .first<any>();
    expect(vRow.status).toBe('USED');
    expect(vRow.used_count).toBe(1);
    expect(vRow.used_order_code).toBe(placed.json.order.order_code);

    // 4. Đặt đơn thứ 2 với cùng mã -> bị từ chối!
    const valReuse = await postValidate({ voucher_code: 'BTK-TEST-01', items: [{ sku: BOSSMAN, quantity: 1 }] });
    expect(valReuse.status).toBe(400);
    expect(valReuse.json.error).toContain('đã được sử dụng');

    const orderReuse = await postOrder({ voucher_code: 'BTK-TEST-01', items: [{ sku: BOSSMAN, quantity: 1 }] });
    expect(orderReuse.status).toBe(400);
  });

  it('Chống tranh chấp đồng thời (Race Condition): 2 request cùng lúc với 1 mã duy nhất -> chỉ 1 đơn thành công', async () => {
    const createRes = await api(
      env,
      '/vouchers/campaigns',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Race Test',
          discount_type: 'PERCENT',
          discount_value: 40,
          free_shipping: 1,
          max_uses_per_code: 1,
        }),
      },
      admin,
    );
    const campId = ((await createRes.json()) as any).data.id;
    await api(
      env,
      `/vouchers/campaigns/${campId}/import`,
      { method: 'POST', body: JSON.stringify({ codes: ['BTK-RACE-99'] }) },
      admin,
    );

    const [r1, r2] = await Promise.all([
      postOrder({ voucher_code: 'BTK-RACE-99', items: [{ sku: DG, quantity: 1 }] }),
      postOrder({ voucher_code: 'BTK-RACE-99', items: [{ sku: DG, quantity: 1 }] }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const orderCount = await env.DB.prepare('SELECT COUNT(*) AS n FROM orders').first<{ n: number }>();
    expect(orderCount?.n).toBe(1);
  });

  it('Huỷ đơn (CANCELLED) hoàn lại lượt dùng mã unique để khách đặt lại được', async () => {
    const createRes = await api(
      env,
      '/vouchers/campaigns',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Restore Test',
          discount_type: 'PERCENT',
          discount_value: 40,
          free_shipping: 1,
          max_uses_per_code: 1,
        }),
      },
      admin,
    );
    const campId = ((await createRes.json()) as any).data.id;
    await api(
      env,
      `/vouchers/campaigns/${campId}/import`,
      { method: 'POST', body: JSON.stringify({ codes: ['BTK-RESTORE'] }) },
      admin,
    );

    const placed = await postOrder({ voucher_code: 'BTK-RESTORE' });
    expect(placed.status).toBe(201);
    const orderRow = await env.DB.prepare('SELECT id FROM orders WHERE order_code = ?')
      .bind(placed.json.order.order_code)
      .first<{ id: number }>();

    // Admin huỷ đơn
    const cancelRes = await api(
      env,
      `/orders/${orderRow!.id}/transition`,
      { method: 'POST', body: JSON.stringify({ to: 'CANCELLED' }) },
      admin,
    );
    expect(cancelRes.status).toBe(200);

    const vRow = await env.DB.prepare('SELECT status, used_count, used_order_code FROM vouchers WHERE code = ?')
      .bind('BTK-RESTORE')
      .first<any>();
    expect(vRow.status).toBe('UNUSED');
    expect(vRow.used_count).toBe(0);
    expect(vRow.used_order_code).toBeNull();

    // Khách dùng lại mã được
    const rePlaced = await postOrder({ voucher_code: 'BTK-RESTORE' });
    expect(rePlaced.status).toBe(201);
  });

  it('Kiểm tra các điều kiện giới hạn: đơn tối thiểu, loại trừ Combo, hạn sử dụng, tạm ngưng', async () => {
    const createRes = await api(
      env,
      '/vouchers/campaigns',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Strict Rules',
          discount_type: 'PERCENT',
          discount_value: 40,
          min_order_vnd: 100000,
          exclude_combo: 1,
          expires_at: '2099-12-31',
        }),
      },
      admin,
    );
    const campId = ((await createRes.json()) as any).data.id;
    await api(
      env,
      `/vouchers/campaigns/${campId}/import`,
      { method: 'POST', body: JSON.stringify({ codes: ['STRICT01'] }) },
      admin,
    );

    // 1. Dưới đơn tối thiểu (69k < 100k)
    const tooSmall = await postValidate({ voucher_code: 'STRICT01', items: [{ sku: BOSSMAN, quantity: 1 }] });
    expect(tooSmall.status).toBe(400);
    expect(tooSmall.json.error).toContain('100.000');

    // 2. Chỉ có Combo (exclude_combo = 1)
    const onlyCombo = await postValidate({ voucher_code: 'STRICT01', items: [{ sku: COMBO, quantity: 1 }] });
    expect(onlyCombo.status).toBe(400);
    expect(onlyCombo.json.error).toContain('không áp dụng');

    // 3. Kết hợp Combo (145k) + Degreaser (85k) -> tổng 230k >= 100k, giảm 40% CHỈ trên Degreaser (34.000đ)
    const mixed = await postValidate({
      voucher_code: 'STRICT01',
      items: [
        { sku: COMBO, quantity: 1 },
        { sku: DG, quantity: 1 },
      ],
    });
    expect(mixed.status).toBe(200);
    expect(mixed.json.voucher.discount_vnd).toBe(Math.round(85000 * 0.4));

    // 4. Tạm ngưng chiến dịch -> mã báo tạm ngưng
    await api(env, `/vouchers/campaigns/${campId}/toggle`, { method: 'POST' }, admin);
    const paused = await postValidate({ voucher_code: 'STRICT01', items: [{ sku: DG, quantity: 2 }] });
    expect(paused.status).toBe(400);
    expect(paused.json.error).toContain('tạm ngưng');
  });

  it('Đơn web áp mã trả kèm nguồn đối tác, tên chiến dịch, loại ưu đãi trong danh sách/chi tiết đơn & bộ lọc q/voucher_filter', async () => {
    const createRes = await api(
      env,
      '/vouchers/campaigns',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'bTaskee Partner 40%',
          partner_name: 'bTaskee',
          discount_type: 'PERCENT',
          discount_value: 40,
          free_shipping: 1,
          max_uses_per_code: 1,
        }),
      },
      admin,
    );
    const campId = ((await createRes.json()) as any).data.id;
    await api(
      env,
      `/vouchers/campaigns/${campId}/import`,
      { method: 'POST', body: JSON.stringify({ codes: ['BTK-SOURCE-01'] }) },
      admin,
    );

    const withVoucher = await postOrder({ voucher_code: 'BTK-SOURCE-01' });
    expect(withVoucher.status).toBe(201);
    const noVoucher = await postOrder({ customer_name: 'Anh Minh', items: [{ sku: DG, quantity: 1 }] });
    expect(noVoucher.status).toBe(201);

    const listAll = (await (await api(env, '/orders', {}, admin)).json()) as { data: { items: any[] } };
    const matched = listAll.data.items.find((o) => o.order_code === withVoucher.json.order.order_code);
    expect(matched).toMatchObject({
      voucher_code: 'BTK-SOURCE-01',
      voucher_campaign_id: campId,
      voucher_campaign_name: 'bTaskee Partner 40%',
      voucher_partner_name: 'bTaskee',
      voucher_label: 'Giảm 40% + Freeship',
    });

    const detail = (await (await api(env, `/orders/${matched.id}`, {}, admin)).json()) as { data: any };
    expect(detail.data).toMatchObject({
      voucher_code: 'BTK-SOURCE-01',
      voucher_partner_name: 'bTaskee',
      voucher_campaign_name: 'bTaskee Partner 40%',
      voucher_label: 'Giảm 40% + Freeship',
    });

    const filteredPartner = (await (await api(env, '/orders?q=bTaskee', {}, admin)).json()) as { data: { items: any[] } };
    expect(filteredPartner.data.items.map((o) => o.order_code)).toEqual([withVoucher.json.order.order_code]);

    const filteredUsed = (await (await api(env, '/orders?voucher_filter=USED', {}, admin)).json()) as { data: { items: any[] } };
    expect(filteredUsed.data.items.map((o) => o.order_code)).toEqual([withVoucher.json.order.order_code]);

    const filteredNone = (await (await api(env, '/orders?voucher_filter=NONE', {}, admin)).json()) as { data: { items: any[] } };
    expect(filteredNone.data.items.map((o) => o.order_code)).toEqual([noVoucher.json.order.order_code]);
  });
});
