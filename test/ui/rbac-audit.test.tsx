import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/admin/App';
import { DEFAULT_STAFF_PERMISSIONS, type PermissionKey } from '../../src/shared/permissions';

interface StubUser {
  id: number;
  email: string;
  name: string;
  role: 'ADMIN' | 'STAFF';
  permissions?: PermissionKey[];
}

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: any;
}
type Handler = (call: Call) => unknown;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function stubApi(me: StubUser, routes: Record<string, Handler>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      const path = url.pathname.replace('/api/admin', '');
      if (path === '/auth/me') return json(200, { ok: true, data: me });
      const call: Call = {
        method,
        path,
        query: url.searchParams,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      const handler = routes[`${method} ${path}`];
      if (!handler) return json(404, { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy.' } });
      const out = await handler(call);
      return out instanceof Response ? out : json(200, { ok: true, data: out });
    }),
  );
  return calls;
}

const open = (path: string) => {
  window.history.pushState({}, '', `/quan-tri${path}`);
  return render(<App />);
};

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

describe('Tự khoá hạ quyền Admin, Phân quyền STAFF & Tab Nhật ký', () => {
  it('Tài khoản ADMIN đang đăng nhập bị khoá ô đổi vai trò xuống Nhân viên khi sửa chính mình; bấm vào STAFF mở hộp phân quyền', async () => {
    const adminRow = {
      id: 1,
      email: 'admin@vkinno.vn',
      name: 'Chủ shop',
      role: 'ADMIN',
      is_active: 1,
      last_login_at: null,
      created_at: '2026-11-28 08:00:00',
    };
    const staffRow = {
      id: 2,
      email: 'nv@vkinno.vn',
      name: 'Nguyễn Nhân Viên',
      role: 'STAFF',
      is_active: 1,
      permissions: [...DEFAULT_STAFF_PERMISSIONS],
      has_custom_permissions: false,
      last_login_at: null,
      created_at: '2026-11-28 08:00:00',
    };

    const calls = stubApi(
      { id: 1, email: 'admin@vkinno.vn', name: 'Chủ shop', role: 'ADMIN' },
      {
        'GET /users': () => ({ items: [adminRow, staffRow] }),
        'PUT /users/2/permissions': ({ body }) => ({ ...staffRow, permissions: body.permissions, has_custom_permissions: true }),
      },
    );

    open('/cai-dat/tai-khoan');
    expect(await screen.findByText('Nguyễn Nhân Viên')).toBeTruthy();

    // Sửa chính tài khoản ADMIN đang đăng nhập -> Vai trò và checkbox Hoạt động bị disabled
    fireEvent.click(screen.getByRole('button', { name: 'Sửa admin@vkinno.vn' }));
    const editDialog = await screen.findByRole('dialog');
    const roleSelect = within(editDialog).getByLabelText('Vai trò') as HTMLSelectElement;
    expect(roleSelect.disabled).toBe(true);
    expect(within(editDialog).getByText(/không thể tự đổi xuống Nhân viên/i)).toBeTruthy();
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Huỷ' }));

    // Bấm vào dòng Nhân viên -> mở thẳng modal Phân quyền
    fireEvent.click(screen.getByText('Nguyễn Nhân Viên'));
    const permDialog = await screen.findByRole('dialog');
    expect(within(permDialog).getByText(/Phân quyền thao tác: Nguyễn Nhân Viên/)).toBeTruthy();

    fireEvent.click(within(permDialog).getByLabelText(/Trang web & Banner công khai/));
    fireEvent.click(within(permDialog).getByLabelText(/Xem Nhật ký hoạt động/));
    fireEvent.click(within(permDialog).getByRole('button', { name: 'Lưu phân quyền' }));

    await waitFor(() => {
      const put = calls.find((c) => c.method === 'PUT' && c.path === '/users/2/permissions');
      expect(put).toBeTruthy();
      expect(put?.body.permissions).toContain('website');
      expect(put?.body.permissions).toContain('audit');
    });
  });

  it('STAFF được cấp quyền Trang web & Nhật ký sẽ thấy 2 mục trên menu trái và mở được /nhat-ky, vẫn bị chặn /cai-dat', async () => {
    const calls = stubApi(
      {
        id: 2,
        email: 'nv@vkinno.vn',
        name: 'Nguyễn Nhân Viên',
        role: 'STAFF',
        permissions: ['dashboard', 'website', 'audit'],
      },
      {
        'GET /audit-logs': () => ({
          items: [
            {
              id: 9,
              user_id: 2,
              user_name: 'Nguyễn Nhân Viên',
              user_role: 'STAFF',
              action: 'website.config.update',
              entity: 'settings',
              entity_id: 'site',
              detail_json: '{"freeship_threshold_vnd":250000}',
              created_at: '2026-11-28 09:00:00',
            },
          ],
          total: 1,
          page: 1,
          page_size: 50,
          actors: [{ id: 2, name: 'Nguyễn Nhân Viên' }],
        }),
      },
    );

    open('/nhat-ky');
    expect(await screen.findByRole('heading', { name: 'Nhật ký hoạt động' })).toBeTruthy();
    expect(await screen.findByText('Cập nhật Banner & Cấu hình Web')).toBeTruthy();

    // STAFF có audit permission dùng actors từ /audit-logs, không gọi /users
    expect(calls.some((c) => c.path === '/users')).toBe(false);

    const nav = screen.getByRole('navigation', { name: 'Menu chính' });
    expect(nav.textContent).toContain('Trang web');
    expect(nav.textContent).toContain('Nhật ký');
    expect(nav.textContent).not.toContain('Cài đặt');
    expect(nav.textContent).not.toContain('Đơn hàng');

    // Lọc theo nhóm hoạt động gửi action_prefix
    fireEvent.change(screen.getByLabelText('Nhóm hoạt động'), { target: { value: 'website.' } });
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/audit-logs' && c.query.get('action_prefix') === 'website.')).toBe(true),
    );
  });
});
