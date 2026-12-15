import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/admin/App';

type Role = 'ADMIN' | 'STAFF';
interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: any;
}
type Handler = (call: Call) => unknown;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function stubApi(role: Role, routes: Record<string, Handler>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      const path = url.pathname.replace('/api/admin', '');
      if (path === '/auth/me') {
        return json(200, { ok: true, data: { id: 1, email: 'admin@vkinno.vn', name: 'Quản trị', role } });
      }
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

const sampleReview = (over: Record<string, unknown> = {}) => ({
  id: 1,
  sku: 'VK-DEGREASER-500ML',
  order_id: 10,
  order_code: 'VK2601',
  reviewer_name: 'Chị Lan',
  phone_masked: '0912***678',
  rating: 5,
  title: 'Tẩy sạch dầu mỡ bếp từ',
  comment: 'Rất hài lòng với sản phẩm.',
  admin_reply: '',
  admin_reply_at: null,
  status: 'VISIBLE',
  is_verified: 1,
  created_at: '2026-12-10 08:00:00',
  updated_at: '2026-12-10 08:00:00',
  product_name: 'Chai xịt tẩy dầu mỡ VKINNO 500ml',
  product_slug: 'tay-dau-mo-500ml',
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

describe('Màn hình quản trị Đánh giá sản phẩm', () => {
  it('STAFF mặc định không thấy mục Đánh giá trên menu và bị chặn 403 trên /danh-gia', async () => {
    const calls = stubApi('STAFF', {
      'GET /reviews': () => ({ items: [], total: 0, page: 1, page_size: 50 }),
    });
    open('/danh-gia');
    expect(await screen.findByRole('heading', { name: 'Không có quyền' })).toBeTruthy();
    const nav = await screen.findByRole('navigation', { name: 'Menu chính' });
    expect(nav.textContent).not.toContain('Đánh giá');
    expect(calls.some((c) => c.path.startsWith('/reviews'))).toBe(false);
  });

  it('ADMIN xem danh sách, ẩn/hiện nhanh, sửa nội dung + phản hồi và xoá đánh giá', async () => {
    let rows = [
      sampleReview(),
      sampleReview({
        id: 2,
        order_code: 'VK2602',
        reviewer_name: 'Anh Minh',
        phone_masked: '0987***123',
        rating: 4,
        title: 'Ổn',
        comment: 'Giao hàng nhanh.',
      }),
    ];

    const calls = stubApi('ADMIN', {
      'GET /reviews': ({ query }) => {
        const st = query.get('status') || '';
        const rt = query.get('rating') || '';
        const filtered = rows.filter((r) => (!st || r.status === st) && (!rt || String(r.rating) === rt));
        return {
          items: filtered,
          total: filtered.length,
          page: 1,
          page_size: 50,
          stats: {
            total: rows.length,
            visible: rows.filter((r) => r.status === 'VISIBLE').length,
            hidden: rows.filter((r) => r.status === 'HIDDEN').length,
            avg_rating: 4.5,
          },
        };
      },
      'PUT /reviews/1': ({ body }) => {
        rows = rows.map((r) => (r.id === 1 ? { ...r, ...body } : r));
        return rows.find((r) => r.id === 1);
      },
      'DELETE /reviews/2': () => {
        rows = rows.filter((r) => r.id !== 2);
        return { id: 2 };
      },
    });

    open('/danh-gia');
    expect(await screen.findByRole('heading', { name: 'Đánh giá sản phẩm' })).toBeTruthy();
    expect(await screen.findByText('Chị Lan')).toBeTruthy();
    expect(screen.getByText('Anh Minh')).toBeTruthy();

    // Ẩn nhanh đánh giá #1
    fireEvent.click(screen.getByRole('button', { name: 'Ẩn đánh giá #1' }));
    await waitFor(() => {
      const put = calls.find((c) => c.method === 'PUT' && c.path === '/reviews/1');
      expect(put?.body).toEqual({ status: 'HIDDEN' });
    });

    // Mở sửa đánh giá #1, chỉnh phản hồi & bật lại hiển thị
    fireEvent.click(screen.getByRole('button', { name: 'Sửa đánh giá #1' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Trạng thái hiển thị'), { target: { value: 'VISIBLE' } });
    fireEvent.change(within(dialog).getByLabelText('Phản hồi từ VKINNO'), {
      target: { value: 'Cảm ơn chị Lan đã ủng hộ VKINNO!' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() => {
      const edits = calls.filter((c) => c.method === 'PUT' && c.path === '/reviews/1');
      expect(edits.at(-1)?.body).toMatchObject({
        status: 'VISIBLE',
        admin_reply: 'Cảm ơn chị Lan đã ủng hộ VKINNO!',
      });
    });

    // Xoá đánh giá #2
    fireEvent.click(screen.getByRole('button', { name: 'Xoá đánh giá #2' }));
    const confirmDialog = await screen.findByRole('dialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Xoá đánh giá' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/reviews/2')).toBe(true));
  });
});
