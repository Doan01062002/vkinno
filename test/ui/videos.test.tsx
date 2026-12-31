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

const sampleVideo = (over: Record<string, unknown> = {}) => ({
  id: 1,
  title: 'Cách tẩy dầu mỡ bếp từ',
  description: 'Hướng dẫn dùng chai xịt 500ml.',
  platform: 'YOUTUBE',
  video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  resolved_thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  product_sku: 'VK-DEGREASER-500ML',
  product_name: 'VKINNO Tẩy dầu mỡ bếp từ 500ml',
  product_slug: 'tay-dau-mo-500ml',
  product_image_url: '/images/products/vk-degreaser-500ml.jpg',
  sort_order: 1,
  is_active: 1,
  created_at: '2026-12-30 08:00:00',
  updated_at: '2026-12-30 08:00:00',
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

describe('Màn hình quản trị Video hướng dẫn', () => {
  it('STAFF mặc định không thấy menu Video hướng dẫn và bị chặn truy cập /video', async () => {
    const calls = stubApi('STAFF', {
      'GET /videos': () => ({ items: [], total: 0, page: 1, page_size: 50 }),
    });
    open('/video');
    expect(await screen.findByRole('heading', { name: 'Không có quyền' })).toBeTruthy();
    const nav = await screen.findByRole('navigation', { name: 'Menu chính' });
    expect(nav.textContent).not.toContain('Video hướng dẫn');
    expect(calls.some((c) => c.path.startsWith('/videos'))).toBe(false);
  });

  it('ADMIN thêm video YouTube (tự nhận diện nền tảng & xem trước ảnh bìa), ẩn/hiện và xoá video', async () => {
    let rows = [sampleVideo()];
    const calls = stubApi('ADMIN', {
      'GET /products': () => ({
        items: [
          {
            sku: 'VK-DEGREASER-500ML',
            name: 'VKINNO Tẩy dầu mỡ bếp từ 500ml',
            image_url: '/images/products/vk-degreaser-500ml.jpg',
          },
        ],
        total: 1,
        page: 1,
        page_size: 200,
      }),
      'GET /videos': () => ({
        items: rows,
        total: rows.length,
        page: 1,
        page_size: 50,
        stats: {
          total: rows.length,
          active: rows.filter((r) => r.is_active === 1).length,
          inactive: rows.filter((r) => r.is_active === 0).length,
        },
      }),
      'POST /videos': ({ body }) => {
        const created = sampleVideo({ id: 2, ...body });
        rows = [created, ...rows];
        return json(201, { ok: true, data: created });
      },
      'PUT /videos/1': ({ body }) => {
        rows = rows.map((r) => (r.id === 1 ? { ...r, ...body } : r));
        return rows.find((r) => r.id === 1);
      },
      'DELETE /videos/1': () => {
        rows = rows.filter((r) => r.id !== 1);
        return { id: 1 };
      },
    });

    open('/video');
    expect(await screen.findByRole('heading', { name: 'Video hướng dẫn' })).toBeTruthy();
    expect(await screen.findByText('Cách tẩy dầu mỡ bếp từ')).toBeTruthy();

    // Mở form thêm mới & dán link TikTok -> tự chọn nền tảng TikTok
    fireEvent.click(screen.getByRole('button', { name: 'Thêm video' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Tiêu đề video/), {
      target: { value: 'Mẹo tẩy cặn canxi vách kính' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Đường dẫn video/), {
      target: { value: 'https://www.tiktok.com/@vkinno/video/987654321' },
    });

    expect((within(dialog).getByLabelText('Nền tảng') as HTMLSelectElement).value).toBe('TIKTOK');
    expect(within(dialog).getByText('Xem trên TikTok')).toBeTruthy();

    // Chuyển sang link YouTube -> tự đổi nền tảng về YouTube & cập nhật xem trước ảnh bìa YouTube
    fireEvent.change(within(dialog).getByLabelText(/Đường dẫn video/), {
      target: { value: 'https://youtu.be/AbCdEfGhIjK' },
    });
    expect((within(dialog).getByLabelText('Nền tảng') as HTMLSelectElement).value).toBe('YOUTUBE');
    const previewImg = within(dialog).getByAltText('Mẹo tẩy cặn canxi vách kính') as HTMLImageElement;
    expect(previewImg.getAttribute('src')).toBe('https://i.ytimg.com/vi/AbCdEfGhIjK/hqdefault.jpg');

    fireEvent.change(within(dialog).getByLabelText('Sản phẩm gắn kèm'), {
      target: { value: 'VK-DEGREASER-500ML' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Thêm video' }));

    await waitFor(() => {
      const post = calls.find((c) => c.method === 'POST' && c.path === '/videos');
      expect(post?.body).toMatchObject({
        title: 'Mẹo tẩy cặn canxi vách kính',
        platform: 'YOUTUBE',
        video_url: 'https://youtu.be/AbCdEfGhIjK',
        product_sku: 'VK-DEGREASER-500ML',
      });
    });

    // Ẩn nhanh video #1
    fireEvent.click(await screen.findByRole('button', { name: 'Ẩn video #1' }));
    await waitFor(() => {
      const put = calls.find((c) => c.method === 'PUT' && c.path === '/videos/1');
      expect(put?.body).toEqual({ is_active: 0 });
    });

    // Xoá video #1
    fireEvent.click(screen.getByRole('button', { name: 'Xoá video #1' }));
    const confirmDialog = await screen.findByRole('dialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Xoá video' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/videos/1')).toBe(true));
  });
});
