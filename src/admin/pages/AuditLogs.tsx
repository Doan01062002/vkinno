import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../components/Button';
import { DataTable, listProps, type Column } from '../components/DataTable';
import { inputClass } from '../components/Field';
import { PageHeader } from '../components/PageHeader';
import { apiFetch } from '../lib/api';
import { useMe } from '../lib/auth';
import { formatDate } from '../lib/format';
import { useListQuery } from '../lib/queries';
import type { UserRow } from './Users';

interface AuditRow {
  id: number;
  user_id: number | null;
  user_name: string | null;
  user_role?: 'ADMIN' | 'STAFF' | null;
  action: string;
  entity: string;
  entity_id: string | null;
  detail_json: string | null;
  created_at: string;
}

const ACTION_LABELS: Record<string, string> = {
  login: 'Đăng nhập thành công',
  'auth.login_failed': 'Đăng nhập thất bại',
  'auth.logout': 'Đăng xuất',
  'user.create': 'Tạo tài khoản',
  'user.update': 'Cập nhật tài khoản',
  'user.permissions.update': 'Cập nhật phân quyền nhân viên',
  'user.reset_password': 'Đặt lại mật khẩu',
  'user.change_password': 'Đổi mật khẩu cá nhân',
  'order.create': 'Tạo đơn hàng',
  'order.update': 'Cập nhật đơn hàng',
  'order.transition': 'Đổi trạng thái đơn hàng',
  'order.shipping': 'Cập nhật vận chuyển đơn',
  'payment.create': 'Ghi nhận thanh toán',
  'payment.refund': 'Hoàn tiền đơn hàng',
  'sepay.assign': 'Khớp giao dịch SePay',
  'product.create': 'Thêm sản phẩm mới',
  'product.update': 'Cập nhật sản phẩm',
  'product.bom_update': 'Cập nhật thành phần BOM',
  'upload.image': 'Tải ảnh lên hệ thống',
  'stock_doc.create': 'Lập phiếu kho',
  'stock_doc.update': 'Sửa phiếu kho',
  'stock_doc.post': 'Ghi sổ phiếu kho',
  'stock_doc.cancel': 'Huỷ phiếu kho',
  'customer.create': 'Thêm khách hàng',
  'customer.update': 'Cập nhật khách hàng',
  'supplier.create': 'Thêm nhà cung cấp',
  'supplier.update': 'Cập nhật nhà cung cấp',
  'quote.create': 'Tạo báo giá B2B',
  'quote.update': 'Cập nhật báo giá',
  'quote.status': 'Đổi trạng thái báo giá',
  'import.run': 'Nhập đơn từ file sàn',
  'channel_sku_map.update': 'Ánh xạ SKU sàn TMĐT',
  'voucher_campaign.create': 'Tạo chiến dịch voucher',
  'voucher_campaign.update': 'Cập nhật chiến dịch voucher',
  'voucher_campaign.toggle': 'Bật/tắt chiến dịch voucher',
  'voucher.generate': 'Sinh mã voucher',
  'voucher.import': 'Nhập mã voucher đối tác',
  'voucher.toggle': 'Bật/tắt mã voucher',
  'blog.create': 'Tạo bài viết Cẩm nang',
  'blog.update': 'Cập nhật bài viết Cẩm nang',
  'blog.status': 'Đổi trạng thái bài viết',
  'blog.delete': 'Xoá bài viết Cẩm nang',
  'blog.topic.create': 'Thêm chủ đề viết bài',
  'blog.topic.update': 'Cập nhật chủ đề viết bài',
  'blog.topic.delete': 'Xoá chủ đề viết bài',
  'blog.settings': 'Cập nhật cài đặt AI viết bài',
  'blog.post.generate_image': 'Tạo ảnh bìa bài viết AI',
  'blog.gemini_key.set': 'Cập nhật khoá Gemini',
  'blog.gemini_key.delete': 'Xoá khoá Gemini',
  'website.lead.update': 'Xử lý khách liên hệ Web',
  'website.lead.delete': 'Xoá khách liên hệ Web',
  'website.config.update': 'Cập nhật Banner & Cấu hình Web',
  'review.update': 'Cập nhật / ẩn đánh giá',
  'review.delete': 'Xoá đánh giá',
  'settings.update': 'Cập nhật cài đặt hệ thống',
  'backup.run': 'Sao lưu dữ liệu thủ công',
  'pancake.settings': 'Cập nhật cấu hình Pancake',
  'pancake.retry': 'Thử lại đồng bộ Pancake',
  'pancake.resolve': 'Đánh dấu xử lý sự kiện Pancake',
};

const ACTION_GROUPS = [
  { value: '', label: 'Mọi nhóm hoạt động' },
  { value: 'login', label: 'Đăng nhập thành công' },
  { value: 'auth.', label: 'Đăng nhập lỗi / Đăng xuất' },
  { value: 'user.', label: 'Tài khoản & Phân quyền' },
  { value: 'order.', label: 'Đơn hàng' },
  { value: 'payment.', label: 'Thanh toán & Hoàn tiền' },
  { value: 'stock_doc.', label: 'Phiếu kho' },
  { value: 'product.', label: 'Sản phẩm & BOM' },
  { value: 'website.', label: 'Website & Banner' },
  { value: 'review.', label: 'Đánh giá sản phẩm' },
  { value: 'blog.', label: 'Bài viết & AI' },
  { value: 'voucher', label: 'Khuyến mãi & E-Voucher' },
  { value: 'settings.', label: 'Cài đặt hệ thống' },
];

function prettyJson(raw: string | null): string {
  if (!raw) return '';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function summarizeDetail(raw: string | null): string {
  if (!raw || raw === '{}') return '';
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const parts: string[] = [];
    if (obj.code) parts.push(`Mã: ${obj.code}`);
    if (obj.email) parts.push(`Email: ${obj.email}`);
    if (obj.name) parts.push(`Tên: ${obj.name}`);
    if (obj.from && obj.to) parts.push(`${obj.from} → ${obj.to}`);
    else if (obj.to) parts.push(`→ ${obj.to}`);
    if (obj.role) parts.push(`Vai trò: ${obj.role}`);
    if (Array.isArray(obj.permissions)) parts.push(`${obj.permissions.length} quyền`);
    else if (obj.permissions === 'DEFAULT_STAFF') parts.push('Quyền mặc định NV');
    if (Array.isArray(obj.fields)) parts.push(`Trường: ${(obj.fields as string[]).join(', ')}`);
    if (obj.active_slides !== undefined) parts.push(`Banner bật: ${obj.active_slides}/${obj.total_slides}`);
    if (obj.freeship_threshold_vnd !== undefined) parts.push(`Freeship: ${Number(obj.freeship_threshold_vnd).toLocaleString('vi-VN')}đ`);
    if (parts.length > 0) return parts.join(' · ');
    return raw.length > 80 ? `${raw.slice(0, 77)}…` : raw;
  } catch {
    return raw;
  }
}

const COLUMNS: Column<AuditRow>[] = [
  { key: 'created_at', header: 'Thời gian', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.created_at, { time: true })}</span> },
  {
    key: 'user_name',
    header: 'Người thực hiện',
    cell: (r) => (
      <div className="min-w-0">
        <p className="font-medium text-fg">{r.user_name ?? 'Hệ thống'}</p>
        {r.user_role && (
          <p className="text-xs text-muted">{r.user_role === 'ADMIN' ? 'Quản trị' : 'Nhân viên'}</p>
        )}
      </div>
    ),
  },
  {
    key: 'action',
    header: 'Hoạt động',
    cell: (r) => (
      <div className="min-w-0">
        <p className="font-medium text-fg">{ACTION_LABELS[r.action] ?? r.action}</p>
        <p className="font-mono text-xs text-muted">{r.action}</p>
      </div>
    ),
  },
  { key: 'entity', header: 'Đối tượng', cell: (r) => `${r.entity}${r.entity_id ? ` #${r.entity_id}` : ''}` },
  {
    key: 'detail_json',
    header: 'Chi tiết',
    cell: (r) => {
      const summary = summarizeDetail(r.detail_json);
      if (!r.detail_json || r.detail_json === '{}') return '—';
      return (
        <div className="max-w-xs space-y-1">
          {summary && <p className="truncate text-xs text-muted">{summary}</p>}
          <details>
            <summary className="cursor-pointer text-xs text-primary">Xem chi tiết</summary>
            <pre className="mt-1 max-w-xs overflow-x-auto rounded bg-subtle p-2 text-xs whitespace-pre-wrap">{prettyJson(r.detail_json)}</pre>
          </details>
        </div>
      );
    },
  },
];

/** Bảng Nhật ký thao tác & hoạt động (dùng chung trong tab Nhật ký độc lập và Cài đặt). */
export function AuditLogs() {
  const { isAdmin } = useMe();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [userId, setUserId] = useState('');
  const [entity, setEntity] = useState('');
  const [actionPrefix, setActionPrefix] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const users = useQuery({
    queryKey: ['/users'],
    queryFn: () => apiFetch<{ items: UserRow[] }>('/users'),
    enabled: isAdmin,
  });

  const query = useListQuery<AuditRow>('/audit-logs', {
    page,
    page_size: 50,
    q: q.trim(),
    user_id: userId,
    entity: entity.trim(),
    action_prefix: actionPrefix,
    from,
    to,
  });
  const actors = (query.data as unknown as { actors?: { id: number; name: string }[] } | undefined)?.actors ?? users.data?.items ?? [];

  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };

  return (
    <DataTable
      columns={COLUMNS}
      {...listProps(query.data)}
      page={page}
      loading={query.isFetching}
      onPageChange={setPage}
      search={{
        value: q,
        placeholder: 'Tìm mã đơn, email, SKU, chi tiết…',
        onChange: reset(setQ),
      }}
      filters={
        <div className="flex flex-wrap gap-2">
          <select aria-label="Nhóm hoạt động" value={actionPrefix} onChange={(e) => reset(setActionPrefix)(e.target.value)} className={`${inputClass} sm:w-48`}>
            {ACTION_GROUPS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
          <select aria-label="Người dùng" value={userId} onChange={(e) => reset(setUserId)(e.target.value)} className={`${inputClass} sm:w-44`}>
            <option value="">Mọi người dùng</option>
            {actors.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <input aria-label="Đối tượng" placeholder="Đối tượng (vd. order)" value={entity} onChange={(e) => reset(setEntity)(e.target.value)} className={`${inputClass} sm:w-44`} />
          <input aria-label="Từ ngày" type="date" value={from} max={to || undefined} onChange={(e) => reset(setFrom)(e.target.value)} className={`${inputClass} sm:w-40`} />
          <input aria-label="Đến ngày" type="date" value={to} min={from || undefined} onChange={(e) => reset(setTo)(e.target.value)} className={`${inputClass} sm:w-40`} />
        </div>
      }
      actions={
        <Button type="button" variant="secondary" onClick={() => void query.refetch()} loading={query.isFetching}>
          <RefreshCw size={15} aria-hidden /> Làm mới
        </Button>
      }
      empty="Chưa có nhật ký hoạt động nào."
    />
  );
}

/** Trang Nhật ký hoạt động độc lập trên thanh menu chính. */
export function AuditLogsPage() {
  return (
    <>
      <PageHeader
        title="Nhật ký hoạt động"
        description="Ghi và lưu toàn bộ thao tác đăng nhập, đơn hàng, kho, sản phẩm, phân quyền và cấu hình trang web."
      />
      <AuditLogs />
    </>
  );
}
