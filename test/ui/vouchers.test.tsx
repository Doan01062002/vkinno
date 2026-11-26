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
const apiError = (status: number, code: string, message: string, details?: unknown) =>
  json(status, { ok: false, error: { code, message, details } });

function stubApi(role: Role, routes: Record<string, Handler>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      const path = url.pathname.replace('/api/admin', '');
      if (path === '/auth/me') return json(200, { ok: true, data: { id: 1, email: 'a@b.c', name: 'Quản trị', role } });
      const call: Call = {
        method,
        path,
        query: url.searchParams,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      const handler = routes[`${method} ${path}`];
      if (!handler) return apiError(404, 'NOT_FOUND', 'Không tìm thấy.');
      const out = handler(call);
      return out instanceof Response ? out : json(200, { ok: true, data: out });
    }),
  );
  return calls;
}

const open = (path: string) => {
  window.history.pushState({}, '', `/quan-tri${path}`);
  return render(<App />);
};

const sampleCampaign = (over: Record<string, unknown> = {}) => ({
  id: 2,
  name: 'Làm sạch cùng VKINNO — bTaskee E-Voucher 40%',
  partner_name: 'bTaskee',
  code_prefix: 'BTK',
  discount_type: 'PERCENT',
  discount_value: 40,
  max_discount_vnd: null,
  min_order_vnd: 0,
  free_shipping: 1,
  exclude_combo: 0,
  allowed_skus_json: '[]',
  max_uses_per_code: 1,
  starts_at: null,
  expires_at: null,
  is_active: 1,
  note: '',
  total_codes: 2000,
  unused_codes: 1995,
  used_codes: 5,
  disabled_codes: 0,
  revenue_vnd: 450000,
  created_at: '2026-11-26 10:00:00',
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe('Trang quản trị Khuyến mãi & E-Voucher', () => {
  it('hiển thị danh sách chiến dịch và tạo nhanh chiến dịch từ mẫu bTaskee', async () => {
    const calls = stubApi('ADMIN', {
      'GET /vouchers/campaigns': () => ({ items: [sampleCampaign()] }),
      'POST /vouchers/campaigns': () => json(201, { ok: true, data: { id: 3 } }),
      'GET /vouchers/campaigns/3': () => sampleCampaign({ id: 3 }),
      'GET /vouchers/campaigns/3/codes': () => ({ items: [], total: 0, page: 1, page_size: 50 }),
    });

    open('/khuyen-mai');
    expect(await screen.findByText('Làm sạch cùng VKINNO — bTaskee E-Voucher 40%')).toBeTruthy();
    expect(screen.getByText('5 / 2.000 đã dùng')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Tạo chiến dịch/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Điền mẫu bTaskee/ }));

    expect((screen.getByPlaceholderText(/Làm sạch cùng VKINNO/i) as HTMLInputElement).value).toBe(
      'Làm sạch cùng VKINNO — bTaskee E-Voucher 40%',
    );
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo chiến dịch' }));

    await waitFor(() => {
      const post = calls.find((c) => c.method === 'POST' && c.path === '/vouchers/campaigns');
      expect(post).toBeTruthy();
      expect(post!.body.discount_value).toBe(40);
      expect(post!.body.free_shipping).toBe(1);
    });
  });

  it('chi tiết chiến dịch: sinh 2.000 mã tự động và nhập danh sách mã từ đối tác', async () => {
    const calls = stubApi('ADMIN', {
      'GET /vouchers/campaigns/2': () => sampleCampaign(),
      'GET /vouchers/campaigns/2/codes': () => ({
        items: [
          {
            id: 10,
            campaign_id: 2,
            code: 'BTK-ABCD1234',
            status: 'UNUSED',
            used_count: 0,
            used_order_code: null,
            used_by_phone: null,
            used_at: null,
            created_at: '2026-11-26 10:00:00',
          },
        ],
        total: 1,
        page: 1,
        page_size: 50,
      }),
      'POST /vouchers/campaigns/2/generate': () => json(201, { ok: true, data: { generated: 2000, codes: [] } }),
      'POST /vouchers/campaigns/2/import': () =>
        json(201, { ok: true, data: { imported: 2, duplicates: 0, invalid: 0 } }),
    });

    open('/khuyen-mai/2');
    expect(await screen.findByText('BTK-ABCD1234')).toBeTruthy();

    // 1. Sinh mã tự động
    fireEvent.click(screen.getByRole('button', { name: /Sinh mã tự động/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Sinh mã ngay/ }));

    await waitFor(() => {
      const gen = calls.find((c) => c.method === 'POST' && c.path === '/vouchers/campaigns/2/generate');
      expect(gen).toBeTruthy();
      expect(gen!.body.count).toBe(2000);
    });

    // 2. Nhập mã từ danh sách dán trực tiếp
    fireEvent.click(screen.getByRole('button', { name: /Nhập mã/ }));
    const textarea = await screen.findByPlaceholderText(/BTK00001/);
    fireEvent.change(textarea, { target: { value: 'BTK-PARTNER-1\nBTK-PARTNER-2' } });
    fireEvent.click(screen.getByRole('button', { name: /Nạp mã vào hệ thống/ }));

    await waitFor(() => {
      const imp = calls.find((c) => c.method === 'POST' && c.path === '/vouchers/campaigns/2/import');
      expect(imp).toBeTruthy();
      expect(imp!.body.codes).toEqual(['BTK-PARTNER-1', 'BTK-PARTNER-2']);
    });
  });
});
