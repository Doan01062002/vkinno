import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_STAFF_PERMISSIONS } from '../src/shared/permissions';
import type { Env } from '../worker/index';
import { api, callWorker, createUser, makeEnv, seedProducts } from './helpers';

let env: Env;
let admin1: { id: number; email: string; password: string };
let admin2: { id: number; email: string; password: string };
let staff: { id: number; email: string; password: string };

beforeEach(async () => {
  env = await makeEnv();
  await seedProducts(env.DB);
  admin1 = await createUser(env.DB, 'ADMIN', { name: 'Quản trị 1' });
  admin2 = await createUser(env.DB, 'ADMIN', { name: 'Quản trị 2' });
  staff = await createUser(env.DB, 'STAFF', { name: 'Nhân viên Sale' });
});

describe('Bảo vệ tự hạ quyền Admin & Phân quyền chi tiết Nhân viên', () => {
  it('ADMIN đang đăng nhập không thể tự đổi quyền xuống STAFF hoặc tự khoá dù có ADMIN thứ 2', async () => {
    const demoteSelf = await api(
      env,
      `/users/${admin1.id}`,
      { method: 'PUT', body: JSON.stringify({ name: 'Quản trị 1', role: 'STAFF', is_active: true }) },
      admin1,
    );
    expect(demoteSelf.status).toBe(409);
    const demoteJson = (await demoteSelf.json()) as any;
    expect(demoteJson.error.code).toBe('SELF_ADMIN_LOCKED');

    const lockSelf = await api(
      env,
      `/users/${admin1.id}`,
      { method: 'PUT', body: JSON.stringify({ name: 'Quản trị 1', role: 'ADMIN', is_active: false }) },
      admin1,
    );
    expect(lockSelf.status).toBe(409);
    expect(((await lockSelf.json()) as any).error.code).toBe('SELF_ADMIN_LOCKED');

    // Admin 1 vẫn hạ quyền được Admin 2
    const demoteOther = await api(
      env,
      `/users/${admin2.id}`,
      { method: 'PUT', body: JSON.stringify({ name: 'Quản trị 2', role: 'STAFF', is_active: true }) },
      admin1,
    );
    expect(demoteOther.status).toBe(200);
    expect(((await demoteOther.json()) as any).data.role).toBe('STAFF');
  });

  it('Cấp quyền chi tiết cho STAFF mở khoá đúng route được cấp và chặn phần không cấp', async () => {
    // Mặc định STAFF chưa vào được website, blog, audit, phiếu nhập kho, và bị ẩn giá vốn
    expect((await api(env, '/website/leads', {}, staff)).status).toBe(403);
    expect((await api(env, '/audit-logs', {}, staff)).status).toBe(403);
    const prodBefore = ((await (await api(env, '/products', {}, staff)).json()) as any).data.items[0];
    expect(prodBefore.cost_avg_vnd).toBeUndefined();

    // ADMIN cấp cho STAFF chỉ xem Trang web, Bài viết, Nhật ký, Nhập kho và Giá vốn (bỏ Đơn hàng)
    const granted = ['website', 'blog', 'audit', 'inventory.receipt', 'inventory.view', 'products.view', 'costs.view'];
    const permRes = await api(
      env,
      `/users/${staff.id}/permissions`,
      { method: 'PUT', body: JSON.stringify({ permissions: granted }) },
      admin1,
    );
    expect(permRes.status).toBe(200);
    const permJson = (await permRes.json()) as any;
    expect(permJson.data.permissions.sort()).toEqual([...granted].sort());
    expect(permJson.data.has_custom_permissions).toBe(true);

    // /auth/me trả đủ danh sách quyền mới
    const meRes = (await (await api(env, '/auth/me', {}, staff)).json()) as any;
    expect(meRes.data.permissions.sort()).toEqual([...granted].sort());

    // STAFF truy cập được website, blog, audit và thấy giá vốn
    expect((await api(env, '/website/leads', {}, staff)).status).toBe(200);
    expect((await api(env, '/blog/posts', {}, staff)).status).toBe(200);
    const logsRes = await api(env, '/audit-logs', {}, staff);
    expect(logsRes.status).toBe(200);
    const logsJson = (await logsRes.json()) as any;
    expect(logsJson.data.items.some((i: any) => i.action === 'user.permissions.update')).toBe(true);
    expect(logsJson.data.actors.length).toBeGreaterThanOrEqual(3);

    const prodAfter = ((await (await api(env, '/products', {}, staff)).json()) as any).data.items[0];
    expect(typeof prodAfter.cost_avg_vnd).toBe('number');

    // Phiếu nhập kho được phép, nhưng Đơn hàng (đã bỏ khỏi quyền) và Cài đặt hệ thống bị chặn 403
    expect(
      (
        await api(
          env,
          '/stock-docs',
          {
            method: 'POST',
            body: JSON.stringify({
              type: 'RECEIPT',
              note: 'Nhập hàng được cấp quyền',
              lines: [{ sku: 'VK-DEGREASER-500ML', qty: 5, unit_cost_vnd: 40000 }],
            }),
          },
          staff,
        )
      ).status,
    ).toBe(201);
    expect((await api(env, '/orders', {}, staff)).status).toBe(403);
    expect((await api(env, '/users', {}, staff)).status).toBe(403);
    expect((await api(env, '/settings', {}, staff)).status).toBe(403);

    // Không phân quyền cho tài khoản ADMIN
    expect(
      (
        await api(
          env,
          `/users/${admin1.id}/permissions`,
          { method: 'PUT', body: JSON.stringify({ permissions: ['website'] }) },
          admin1,
        )
      ).status,
    ).toBe(422);

    // Đặt lại mặc định nhân viên (permissions: null)
    const resetRes = await api(
      env,
      `/users/${staff.id}/permissions`,
      { method: 'PUT', body: JSON.stringify({ permissions: null }) },
      admin1,
    );
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as any;
    expect(resetJson.data.permissions.sort()).toEqual([...DEFAULT_STAFF_PERMISSIONS].sort());
    expect(resetJson.data.has_custom_permissions).toBe(false);
    expect((await api(env, '/website/leads', {}, staff)).status).toBe(403);
    expect((await api(env, '/orders', {}, staff)).status).toBe(200);
  });

  it('Nhật ký hoạt động ghi nhận đăng nhập thất bại, đăng xuất và lọc theo action_prefix / q', async () => {
    // Đăng nhập sai mật khẩu
    const bad = await api(env, '/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: staff.email, password: 'sai-mat-khau' }),
      headers: { 'CF-Connecting-IP': '8.8.8.8' },
    });
    expect(bad.status).toBe(401);

    // Đăng nhập đúng và đăng xuất
    const good = await api(env, '/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: staff.email, password: staff.password }),
      headers: { 'CF-Connecting-IP': '8.8.4.4' },
    });
    expect(good.status).toBe(200);
    const cookie = (good.headers.get('Set-Cookie') ?? '').split(';')[0];
    const logoutRes = await callWorker(
      new Request('https://test.local/api/admin/auth/logout', {
        method: 'POST',
        headers: { Origin: 'https://test.local', Cookie: cookie },
      }),
      env,
    );
    expect(logoutRes.status).toBe(200);

    const authLogs = (await (await api(env, '/audit-logs?action_prefix=auth.', {}, admin1)).json()) as any;
    const actions = authLogs.data.items.map((r: any) => r.action);
    expect(actions).toContain('auth.login_failed');
    expect(actions).toContain('auth.logout');

    const searchLogs = (await (await api(env, '/audit-logs?q=8.8.8.8', {}, admin1)).json()) as any;
    expect(searchLogs.data.items.length).toBeGreaterThanOrEqual(1);
    expect(searchLogs.data.items[0].action).toBe('auth.login_failed');
  });
});
