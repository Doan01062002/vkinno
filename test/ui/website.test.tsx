import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/admin/App';
import { DEFAULT_SITE_CONFIG } from '../../src/shared/site-config';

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
const apiError = (status: number, code: string, message: string) =>
  json(status, { ok: false, error: { code, message } });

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
      if (!handler) return apiError(404, 'NOT_FOUND', 'Không tìm thấy.');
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

const sampleLead = (over: Record<string, unknown> = {}) => ({
  id: 11,
  lead_type: 'B2B',
  company_name: 'Gara Tuấn Phát',
  contact_name: 'Anh Tuấn',
  phone: '0901234567',
  email: 'tuan@gara.vn',
  city: 'Hà Nội',
  interest: 'Lấy sỉ nước rửa không chạm 20L',
  volume_estimate: '10 can / tháng',
  social_link: '',
  message: 'Gửi giúp bảng giá đại lý.',
  status: 'NEW',
  source_url: '/giai-phap-gara',
  admin_note: '',
  created_at: '2026-11-28 08:00:00',
  updated_at: '',
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

describe('Trang quản trị Trang web', () => {
  it('STAFF không thấy mục Trang web trên menu và nhận trang Không có quyền khi mở thẳng', async () => {
    const calls = stubApi('STAFF', {
      'GET /website/leads': () => ({ items: [], total: 0, page: 1, page_size: 50 }),
    });
    open('/trang-web');
    expect(await screen.findByRole('heading', { name: 'Không có quyền' })).toBeTruthy();
    const nav = await screen.findByRole('navigation', { name: 'Menu chính' });
    expect(nav.textContent).not.toContain('Trang web');
    expect(calls.some((c) => c.path.startsWith('/website'))).toBe(false);
  });

  it('Tab Khách liên hệ Web: hiển thị cảnh báo mới, lọc, cập nhật trạng thái/ghi chú và xoá', async () => {
    let rows = [
      sampleLead(),
      sampleLead({
        id: 12,
        lead_type: 'KOC',
        company_name: '',
        contact_name: 'Minh Review',
        phone: '0987654321',
        social_link: 'https://tiktok.com/@minh',
        status: 'CONSULTING',
      }),
    ];
    const calls = stubApi('ADMIN', {
      'GET /website/leads': ({ query }) => {
        const lt = query.get('lead_type') || '';
        const st = query.get('status') || '';
        const filtered = rows.filter((r) => (!lt || r.lead_type === lt) && (!st || r.status === st));
        return {
          items: filtered,
          total: filtered.length,
          page: 1,
          page_size: 50,
          status_counts: {
            NEW: rows.filter((r) => r.status === 'NEW').length,
            CONSULTING: rows.filter((r) => r.status === 'CONSULTING').length,
          },
        };
      },
      'PUT /website/leads/11': ({ body }) => {
        rows = rows.map((r) => (r.id === 11 ? { ...r, ...body } : r));
        return rows.find((r) => r.id === 11);
      },
      'DELETE /website/leads/12': () => {
        rows = rows.filter((r) => r.id !== 12);
        return { id: 12 };
      },
    });

    open('/trang-web');
    expect(await screen.findByText('Gara Tuấn Phát · Hà Nội')).toBeTruthy();
    expect(screen.getByText(/Có 1 khách liên hệ mới từ website/)).toBeTruthy();

    fireEvent.click(screen.getByText('Anh Tuấn'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Trạng thái xử lý'), { target: { value: 'WON' } });
    fireEvent.change(within(dialog).getByLabelText('Ghi chú nội bộ'), { target: { value: 'Đã chốt đơn mẫu 50L' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu cập nhật' }));

    await waitFor(() => {
      const put = calls.find((c) => c.method === 'PUT' && c.path === '/website/leads/11');
      expect(put?.body).toEqual({ status: 'WON', admin_note: 'Đã chốt đơn mẫu 50L' });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Xoá liên hệ Minh Review' }));
    const confirm = await screen.findByRole('dialog');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Xoá' }));

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'DELETE' && c.path === '/website/leads/12')).toBe(true);
    });
  });

  it('Tab Hiển thị & Vận chuyển: tải cấu hình, sửa ngưỡng Freeship/notice và khôi phục mặc định', async () => {
    let saved = { ...DEFAULT_SITE_CONFIG };
    const calls = stubApi('ADMIN', {
      'GET /website/config': () => ({ config: saved, defaults: DEFAULT_SITE_CONFIG }),
      'PUT /website/config': ({ body }) => {
        saved = body;
        return { config: saved };
      },
    });

    open('/trang-web/cau-hinh');
    const freeshipInput = (await screen.findByLabelText(/Đơn tối thiểu được Freeship/)) as HTMLInputElement;
    expect(freeshipInput.value).toBe(String(DEFAULT_SITE_CONFIG.freeship_threshold_vnd));

    fireEvent.change(freeshipInput, { target: { value: '250000' } });
    fireEvent.change(screen.getByLabelText(/Dải thông báo sự kiện/), { target: { value: 'Khuyến mãi cuối tuần 10%' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình Web' }));

    await waitFor(() => {
      const put = calls.find((c) => c.method === 'PUT' && c.path === '/website/config');
      expect(put?.body.freeship_threshold_vnd).toBe(250000);
      expect(put?.body.notice_banner).toBe('Khuyến mãi cuối tuần 10%');
    });

    fireEvent.click(screen.getByRole('button', { name: /Khôi phục mặc định/ }));
    expect(freeshipInput.value).toBe(String(DEFAULT_SITE_CONFIG.freeship_threshold_vnd));
  });

  it('Tab Trang & SEO: hiển thị chỉ số, danh sách trang và kiểm tra HTTP endpoints', async () => {
    stubApi('ADMIN', {
      'GET /website/overview': () => ({
        products: { total: 9, active: 8 },
        blog: { published: 4, review: 0, draft: 0, pending_topics: 28 },
        leads: { total: 2, new_count: 1 },
        vouchers: { active_campaigns: 1, unused_codes: 2 },
        site_config: DEFAULT_SITE_CONFIG,
        pages: [{ path: '/san-pham', label: 'Cửa hàng', role: 'Danh mục 9 sản phẩm' }],
        endpoints: [
          { path: '/robots.txt', label: 'Robots.txt' },
          { path: '/api/site-config', label: 'API cấu hình hiển thị trang web' },
        ],
      }),
      'GET /robots.txt': () => new Response('User-agent: *', { status: 200 }),
      'GET /api/site-config': () => json(200, { ok: true, config: DEFAULT_SITE_CONFIG }),
    });

    open('/trang-web/trang-seo');
    expect(await screen.findByText(/8 \/ 9 SKU/)).toBeTruthy();
    expect(screen.getByText('Cửa hàng')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Kiểm tra ngay/ }));
    const statuses = await screen.findAllByText('HTTP 200');
    expect(statuses).toHaveLength(2);
  });

  it('Tab Banner & Trang chủ: thêm slide banner, sửa tiêu đề H1, bật/tắt khối trang chủ và lưu', async () => {
    let saved = { ...DEFAULT_SITE_CONFIG };
    const calls = stubApi('ADMIN', {
      'GET /website/config': () => ({ config: saved, defaults: DEFAULT_SITE_CONFIG }),
      'PUT /website/config': ({ body }) => {
        saved = body;
        return { config: saved };
      },
    });

    open('/trang-web/banner');
    expect(await screen.findByText('Slider Banner chính đầu trang chủ')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Thêm slide/ }));
    expect(screen.getByText('Banner #4')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Tiêu đề chính H1/), { target: { value: 'VKINNO Siêu Sạch Cho Gia Đình Việt' } });
    fireEvent.click(screen.getByLabelText(/Cẩm nang sử dụng hóa chất/));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu Banner & Trang chủ' }));

    await waitFor(() => {
      const put = calls.find((c) => c.method === 'PUT' && c.path === '/website/config');
      expect(put?.body.hero_slides).toHaveLength(4);
      expect(put?.body.home_hero_intro.headline).toBe('VKINNO Siêu Sạch Cho Gia Đình Việt');
      expect(put?.body.home_sections.show_blog_showcase).toBe(false);
    });
  });
});
