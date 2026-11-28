import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/admin/App';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Handler = (call: { method: string; path: string; body: any }) => unknown;

function stubAdminApi(handlers: Record<string, Handler>) {
  const calls: { method: string; path: string; body: any }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      const path = url.pathname.replace('/api/admin', '');
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      if (path === '/auth/me') {
        return json(200, { ok: true, data: { id: 1, email: 'admin@vkinno.vn', name: 'Admin VKINNO', role: 'ADMIN' } });
      }
      calls.push({ method, path, body });
      const h = handlers[`${method} ${path}`];
      if (!h) return json(404, { ok: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy.' } });
      return json(200, { ok: true, data: h({ method, path, body }) });
    }),
  );
  return calls;
}

beforeEach(() => {
  window.history.pushState({}, '', '/quan-tri/tong-quan');
});
afterEach(() => {
  vi.clearAllMocks();
});

describe('Thông báo & Đồng bộ trường sản phẩm Admin UI', () => {
  it('Chuông thông báo hiển thị số chưa đọc, mở danh sách, bấm để chuyển trang & đọc tất cả', async () => {
    let items = [
      {
        key: 'order.pending:42',
        category: 'order',
        severity: 'info',
        title: 'Đơn mới #VK0042 (199.000 ₫)',
        body: 'Anh Hùng · WEB · COD',
        href: '/don-hang/42',
        created_at: '2026-11-28 08:00:00',
        is_read: false,
      },
      {
        key: 'lead.new:7',
        category: 'lead',
        severity: 'warning',
        title: 'Khách liên hệ mới [B2B]: Gara Bình Minh',
        body: '0988777666',
        href: '/trang-web',
        created_at: '2026-11-28 07:30:00',
        is_read: false,
      },
    ];

    const calls = stubAdminApi({
      'GET /reports/dashboard': () => ({
        orders_by_status: {},
        pending_orders: 1,
        alerts_count: 0,
        sepay_unmatched: 0,
      }),
      'GET /inventory/alerts': () => ({ low_stock: [], expiring: [] }),
      'GET /sepay/unmatched': () => ({ items: [], total: 0, page: 1, page_size: 10 }),
      'GET /notifications': () => ({
        unread_count: items.filter((i) => !i.is_read).length,
        total_count: items.length,
        items,
      }),
      'POST /notifications/read': (c) => {
        items = items.map((i) => (i.key === c.body.key ? { ...i, is_read: true } : i));
        return { marked: 1 };
      },
      'POST /notifications/read-all': () => {
        items = items.map((i) => ({ ...i, is_read: true }));
        return { marked: items.length };
      },
      'GET /orders/42': () => ({
        id: 42,
        order_code: 'VK0042',
        channel: 'WEB',
        customer_name: 'Anh Hùng',
        customer_phone: '0912345678',
        shipping_address: 'Hà Nội',
        order_status: 'PENDING',
        payment_status: 'UNPAID',
        payment_method: 'COD',
        subtotal_vnd: 199000,
        shipping_fee_vnd: 0,
        discount_vnd: 0,
        total_amount: 199000,
        paid_amount: 0,
        notes: '',
        items: [],
        payments: [],
      }),
    });

    render(<App />);

    const badge = await screen.findByTestId('notif-badge');
    expect(badge.textContent).toBe('2');

    fireEvent.click(screen.getByRole('button', { name: /Thông báo/ }));
    expect(await screen.findByRole('dialog', { name: 'Trung tâm thông báo' })).toBeTruthy();
    expect(screen.getByText('Đơn mới #VK0042 (199.000 ₫)')).toBeTruthy();

    fireEvent.click(screen.getByText('Đơn mới #VK0042 (199.000 ₫)'));
    await waitFor(() => expect(window.location.pathname).toBe('/quan-tri/don-hang/42'));
    expect(calls.some((c) => c.method === 'POST' && c.path === '/notifications/read' && c.body.key === 'order.pending:42')).toBe(
      true,
    );

    fireEvent.click(screen.getByRole('button', { name: /Thông báo/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Đọc tất cả' }));
    await waitFor(() => expect(screen.queryByTestId('notif-badge')).toBeNull());
  });
});
