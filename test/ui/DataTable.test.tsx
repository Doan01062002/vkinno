import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataTable, type Column } from '../../src/admin/components/DataTable';

interface Row {
  id: number;
  name: string;
  total_vnd: number;
}

const columns: Column<Row>[] = [
  { key: 'name', header: 'Tên' },
  { key: 'total_vnd', header: 'Tổng tiền', align: 'right', cell: (r) => `${r.total_vnd} ₫` },
];

describe('DataTable', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('DataTable hiển thị trạng thái rỗng và chuyển trang', () => {
    const onPageChange = vi.fn();
    const { rerender } = render(
      <DataTable columns={columns} rows={[]} total={0} page={1} onPageChange={onPageChange} empty="Chưa có đơn hàng" />,
    );
    expect(screen.getByText('Chưa có đơn hàng')).toBeTruthy();

    const rows: Row[] = [
      { id: 1, name: 'Đơn A', total_vnd: 1000 },
      { id: 2, name: 'Đơn B', total_vnd: 2000 },
    ];
    rerender(
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        total={120}
        page={1}
        pageSize={50}
        onPageChange={onPageChange}
      />,
    );
    expect(screen.queryByText('Chưa có đơn hàng')).toBeNull();
    expect(screen.getAllByText('Đơn A').length).toBeGreaterThan(0);
    expect(screen.getByText('Trang 1 / 3')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Trang trước' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it('đang tải thì hiện thông báo tải, không hiện trạng thái rỗng', () => {
    render(<DataTable columns={columns} rows={[]} total={0} page={1} onPageChange={() => {}} loading />);
    expect(screen.getByText('Đang tải…')).toBeTruthy();
    expect(screen.queryByText('Chưa có dữ liệu')).toBeNull();
  });

  it('ô tìm kiếm gọi onChange sau khi ngừng gõ', async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(
      <DataTable
        columns={columns}
        rows={[]}
        total={0}
        page={1}
        onPageChange={() => {}}
        search={{ value: '', onChange, placeholder: 'Tìm đơn' }}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText('Tìm đơn'), { target: { value: 'abc' } });
    expect(onChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(onChange).toHaveBeenCalledWith('abc');
  });

  it('dòng bấm được có thể focus và mở bằng Enter/Space', () => {
    const onRowClick = vi.fn();
    const rows: Row[] = [{ id: 1, name: 'Đơn A', total_vnd: 1000 }];
    render(
      <DataTable columns={columns} rows={rows} total={1} page={1} onPageChange={() => {}} onRowClick={onRowClick} />,
    );
    const tr = screen.getByText('Đơn A').closest('tr') as HTMLTableRowElement;
    expect(tr.tabIndex).toBe(0);
    fireEvent.keyDown(tr, { key: 'Enter' });
    fireEvent.keyDown(tr, { key: ' ' });
    fireEvent.keyDown(tr, { key: 'a' });
    expect(onRowClick).toHaveBeenCalledTimes(2);
    expect(onRowClick).toHaveBeenCalledWith(rows[0]);
  });

  it('trang vượt quá số trang thì về trang cuối (không làm khi đang tải)', () => {
    const onPageChange = vi.fn();
    const { rerender } = render(
      <DataTable columns={columns} rows={[]} total={60} page={3} pageSize={50} onPageChange={onPageChange} loading />,
    );
    expect(onPageChange).not.toHaveBeenCalled();
    rerender(<DataTable columns={columns} rows={[]} total={60} page={3} pageSize={50} onPageChange={onPageChange} />);
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it('khi bảng tràn ngang hỗ trợ giữ chuột kéo ngang và không kích hoạt nhầm onRowClick', () => {
    const onRowClick = vi.fn();
    const rows: Row[] = [{ id: 1, name: 'Đơn kéo ngang', total_vnd: 1000 }];
    const { container } = render(
      <DataTable columns={columns} rows={rows} total={1} page={1} onPageChange={() => {}} onRowClick={onRowClick} />,
    );
    const scroller = container.querySelector('.vk-drag-scroll') as HTMLDivElement;
    Object.defineProperty(scroller, 'clientWidth', { value: 400, configurable: true });
    Object.defineProperty(scroller, 'scrollWidth', { value: 900, configurable: true });
    scroller.scrollLeft = 0;
    fireEvent(window, new Event('resize'));
    expect(scroller.className).toContain('cursor-grab');
    expect(screen.getByText('Giữ chuột kéo ngang để xem thêm')).toBeTruthy();

    const tr = screen.getByText('Đơn kéo ngang').closest('tr') as HTMLTableRowElement;
    fireEvent.mouseDown(tr, { button: 0, clientX: 300 });
    fireEvent.mouseMove(window, { clientX: 180 });
    expect(scroller.scrollLeft).toBe(120);
    fireEvent.mouseUp(window);
    fireEvent.click(tr);
    expect(onRowClick).not.toHaveBeenCalled();

    // Click bình thường (không kéo) vẫn gọi onRowClick
    fireEvent.click(tr);
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });
});
