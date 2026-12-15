import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, MessageSquare, Pencil, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable, listProps, type Column } from '../components/DataTable';
import { Field, inputClass } from '../components/Field';
import { FormDialog } from '../components/FormDialog';
import { PageHeader } from '../components/PageHeader';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/Toast';
import { apiFetch, errorMessage } from '../lib/api';
import { formatDate, formatNumber } from '../lib/format';
import { useListQuery } from '../lib/queries';

export type ReviewStatus = 'VISIBLE' | 'HIDDEN';

export interface AdminReviewRow {
  id: number;
  sku: string;
  order_id: number;
  order_code: string;
  reviewer_name: string;
  phone_masked: string;
  rating: number;
  title: string;
  comment: string;
  admin_reply: string;
  admin_reply_at: string | null;
  status: ReviewStatus;
  is_verified: number;
  created_at: string;
  updated_at: string;
  product_name: string;
  product_slug: string;
}

interface ReviewStats {
  total: number;
  visible: number;
  hidden: number;
  avg_rating: number;
}

function StarRow({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${rating} trên 5 sao`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          size={14}
          className={n <= rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}
          aria-hidden
        />
      ))}
    </span>
  );
}

/** Màn hình quản trị đánh giá sản phẩm: lọc, chỉnh sửa nội dung, trả lời khách, ẩn/hiện hoặc xoá. */
export function Reviews() {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ReviewStatus | ''>('');
  const [rating, setRating] = useState('');
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<AdminReviewRow | null>(null);
  const [editRating, setEditRating] = useState(5);
  const [editName, setEditName] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editComment, setEditComment] = useState('');
  const [editReply, setEditReply] = useState('');
  const [editStatus, setEditStatus] = useState<ReviewStatus>('VISIBLE');
  const [deleting, setDeleting] = useState<AdminReviewRow | null>(null);

  const query = useListQuery<AdminReviewRow>('/reviews', {
    q,
    status,
    rating,
    page,
    page_size: 50,
  });

  const stats = (query.data as unknown as { stats?: ReviewStats } | undefined)?.stats;
  const invalidate = () =>
    void qc.invalidateQueries({ predicate: (item) => String(item.queryKey[0]).startsWith('/reviews') });

  const openEdit = (row: AdminReviewRow) => {
    setEditing(row);
    setEditRating(row.rating);
    setEditName(row.reviewer_name);
    setEditTitle(row.title);
    setEditComment(row.comment);
    setEditReply(row.admin_reply);
    setEditStatus(row.status);
  };

  const saveEdit = useMutation({
    mutationFn: () =>
      apiFetch<AdminReviewRow>(`/reviews/${editing!.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          rating: editRating,
          reviewer_name: editName.trim(),
          title: editTitle.trim(),
          comment: editComment.trim(),
          admin_reply: editReply.trim(),
          status: editStatus,
        }),
      }),
    onSuccess: () => {
      toast.success('Đã cập nhật đánh giá.');
      setEditing(null);
      invalidate();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const toggleStatus = useMutation({
    mutationFn: (row: AdminReviewRow) =>
      apiFetch<AdminReviewRow>(`/reviews/${row.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: row.status === 'VISIBLE' ? 'HIDDEN' : 'VISIBLE' }),
      }),
    onSuccess: (updated) => {
      toast.success(updated.status === 'VISIBLE' ? 'Đã hiện lại đánh giá.' : 'Đã ẩn đánh giá khỏi trang web.');
      invalidate();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: () => apiFetch(`/reviews/${deleting!.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Đã xoá đánh giá.');
      setDeleting(null);
      invalidate();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const columns: Column<AdminReviewRow>[] = [
    {
      key: 'product',
      header: 'Sản phẩm / Đơn',
      cell: (r) => (
        <div className="min-w-0 max-w-xs">
          <p className="line-clamp-2 font-medium text-fg">{r.product_name}</p>
          <p className="text-xs text-muted tabular-nums">
            {r.sku} · Đơn {r.order_code}
          </p>
        </div>
      ),
    },
    {
      key: 'reviewer',
      header: 'Khách hàng',
      cell: (r) => (
        <div>
          <p className="font-medium text-fg">{r.reviewer_name}</p>
          <p className="text-xs text-muted tabular-nums">{r.phone_masked}</p>
        </div>
      ),
    },
    {
      key: 'content',
      header: 'Nội dung đánh giá',
      cell: (r) => (
        <div className="max-w-md space-y-1">
          <div className="flex items-center gap-2">
            <StarRow rating={r.rating} />
            <span className="text-xs font-semibold text-fg tabular-nums">{r.rating}/5</span>
          </div>
          {r.title && <p className="text-sm font-medium text-fg">{r.title}</p>}
          {r.comment ? (
            <p className="line-clamp-2 text-xs text-muted">{r.comment}</p>
          ) : (
            <p className="text-xs italic text-muted">Không có nội dung nhận xét</p>
          )}
          {r.admin_reply && (
            <p className="inline-flex items-center gap-1 text-xs font-medium text-primary">
              <MessageSquare size={12} aria-hidden /> Đã phản hồi: {r.admin_reply}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Hiển thị',
      cell: (r) => <StatusBadge kind="review" value={r.status} />,
    },
    {
      key: 'created_at',
      header: 'Ngày gửi',
      cell: (r) => <span className="text-xs text-muted tabular-nums">{formatDate(r.created_at)}</span>,
    },
    {
      key: 'actions',
      header: 'Thao tác',
      align: 'right',
      cell: (r) => (
        <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => toggleStatus.mutate(r)}
            disabled={toggleStatus.isPending}
            aria-label={r.status === 'VISIBLE' ? `Ẩn đánh giá #${r.id}` : `Hiện đánh giá #${r.id}`}
          >
            {r.status === 'VISIBLE' ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
            {r.status === 'VISIBLE' ? 'Ẩn' : 'Hiện'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => openEdit(r)}
            aria-label={`Sửa đánh giá #${r.id}`}
          >
            <Pencil size={14} aria-hidden />
            Sửa
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() => setDeleting(r)}
            aria-label={`Xoá đánh giá #${r.id}`}
          >
            <Trash2 size={14} aria-hidden />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Đánh giá sản phẩm"
        description="Kiểm duyệt, chỉnh sửa, phản hồi và bật/ẩn đánh giá từ khách hàng đã mua hàng."
      />

      {stats && (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-line bg-surface p-3.5">
            <p className="text-xs text-muted">Tổng đánh giá</p>
            <p className="mt-1 text-xl font-bold text-fg tabular-nums">{formatNumber(stats.total)}</p>
          </div>
          <div className="rounded-xl border border-line bg-surface p-3.5">
            <p className="text-xs text-muted">Đang hiển thị</p>
            <p className="mt-1 text-xl font-bold text-success tabular-nums">{formatNumber(stats.visible)}</p>
          </div>
          <div className="rounded-xl border border-line bg-surface p-3.5">
            <p className="text-xs text-muted">Đang ẩn</p>
            <p className="mt-1 text-xl font-bold text-muted tabular-nums">{formatNumber(stats.hidden)}</p>
          </div>
          <div className="rounded-xl border border-line bg-surface p-3.5">
            <p className="text-xs text-muted">Điểm trung bình</p>
            <p className="mt-1 flex items-center gap-1.5 text-xl font-bold text-fg tabular-nums">
              <span>{stats.avg_rating ? stats.avg_rating.toFixed(1) : '0.0'}</span>
              <Star size={16} className="fill-amber-400 text-amber-400" aria-hidden />
            </p>
          </div>
        </div>
      )}

      <DataTable
        columns={columns}
        {...listProps(query.data)}
        page={page}
        loading={query.isFetching}
        rowKey={(r) => r.id}
        onPageChange={setPage}
        onRowClick={openEdit}
        search={{
          value: q,
          placeholder: 'Tìm tên khách, mã đơn, SKU, nội dung…',
          onChange: (v) => {
            setQ(v);
            setPage(1);
          },
        }}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Trạng thái hiển thị"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as ReviewStatus | '');
                setPage(1);
              }}
              className={`${inputClass} sm:w-40`}
            >
              <option value="">Tất cả trạng thái</option>
              <option value="VISIBLE">Đang hiển thị</option>
              <option value="HIDDEN">Đang ẩn</option>
            </select>
            <select
              aria-label="Số sao"
              value={rating}
              onChange={(e) => {
                setRating(e.target.value);
                setPage(1);
              }}
              className={`${inputClass} sm:w-36`}
            >
              <option value="">Tất cả sao</option>
              <option value="5">5 sao</option>
              <option value="4">4 sao</option>
              <option value="3">3 sao</option>
              <option value="2">2 sao</option>
              <option value="1">1 sao</option>
            </select>
          </div>
        }
        empty="Chưa có đánh giá nào từ khách hàng"
      />

      <FormDialog
        open={Boolean(editing)}
        title={editing ? `Chỉnh sửa đánh giá #${editing.id}` : 'Chỉnh sửa đánh giá'}
        onClose={() => setEditing(null)}
        onSubmit={() => saveEdit.mutate()}
        submitting={saveEdit.isPending}
        submitDisabled={!editName.trim()}
        submitLabel="Lưu thay đổi"
        size="lg"
      >
        {editing && (
          <div className="space-y-4">
            <div className="rounded-lg border border-line bg-subtle p-3 text-xs text-muted space-y-1">
              <p>
                <strong className="text-fg">Sản phẩm:</strong> {editing.product_name} ({editing.sku})
              </p>
              <p>
                <strong className="text-fg">Đơn hàng xác thực:</strong> {editing.order_code} · SĐT {editing.phone_masked}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Trạng thái hiển thị" htmlFor="rev-status">
                <select
                  id="rev-status"
                  className={inputClass}
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as ReviewStatus)}
                >
                  <option value="VISIBLE">Hiển thị công khai</option>
                  <option value="HIDDEN">Ẩn khỏi trang web</option>
                </select>
              </Field>
              <Field label="Số sao đánh giá" htmlFor="rev-rating">
                <select
                  id="rev-rating"
                  className={inputClass}
                  value={editRating}
                  onChange={(e) => setEditRating(Number(e.target.value))}
                >
                  {[5, 4, 3, 2, 1].map((n) => (
                    <option key={n} value={n}>
                      {n} sao
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Tên người đánh giá" htmlFor="rev-name" required>
                <input
                  id="rev-name"
                  className={inputClass}
                  value={editName}
                  maxLength={80}
                  onChange={(e) => setEditName(e.target.value)}
                />
              </Field>
              <Field label="Tiêu đề ngắn" htmlFor="rev-title">
                <input
                  id="rev-title"
                  className={inputClass}
                  value={editTitle}
                  maxLength={120}
                  onChange={(e) => setEditTitle(e.target.value)}
                />
              </Field>
            </div>

            <Field label="Nội dung nhận xét" htmlFor="rev-comment">
              <textarea
                id="rev-comment"
                rows={3}
                className={inputClass}
                value={editComment}
                maxLength={1500}
                onChange={(e) => setEditComment(e.target.value)}
              />
            </Field>

            <Field
              label="Phản hồi từ VKINNO"
              htmlFor="rev-reply"
              hint="Hiển thị ngay bên dưới đánh giá của khách trên trang chi tiết sản phẩm."
            >
              <textarea
                id="rev-reply"
                rows={3}
                className={inputClass}
                placeholder="Cảm ơn anh/chị đã tin dùng sản phẩm VKINNO…"
                value={editReply}
                maxLength={1000}
                onChange={(e) => setEditReply(e.target.value)}
              />
            </Field>
          </div>
        )}
      </FormDialog>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Xoá đánh giá này?"
        message={
          deleting
            ? `Đánh giá #${deleting.id} của ${deleting.reviewer_name} (${deleting.rating} sao) cho đơn ${deleting.order_code} sẽ bị xoá vĩnh viễn.`
            : ''
        }
        confirmLabel="Xoá đánh giá"
        danger
        busy={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}
