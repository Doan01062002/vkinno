import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Eye, EyeOff, Pencil, Play, Plus, Trash2, Video } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  VIDEO_PLATFORMS,
  VIDEO_PLATFORM_META,
  detectVideoPlatform,
  getSafeHostLabel,
  getYouTubeThumbnailUrl,
  isSafeHttpsUrl,
  isSafeImageUrl,
  resolveVideoThumbnail,
  type VideoPlatform,
} from '../../shared/videos';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable, listProps, type Column } from '../components/DataTable';
import { Field, inputClass } from '../components/Field';
import { FormDialog } from '../components/FormDialog';
import { PageHeader } from '../components/PageHeader';
import { useToast } from '../components/Toast';
import { apiFetch, errorMessage, fieldErrors, type ListResult } from '../lib/api';
import { formatNumber } from '../lib/format';
import { useListQuery } from '../lib/queries';
import { ImageUploader } from './products/ImageUploader';

export interface AdminVideoRow {
  id: number;
  title: string;
  description: string;
  platform: VideoPlatform;
  video_url: string;
  thumbnail_url: string;
  resolved_thumbnail_url: string;
  product_sku: string;
  product_name: string;
  product_slug: string;
  product_image_url: string;
  sort_order: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface VideoStats {
  total: number;
  active: number;
  inactive: number;
}

interface ProductOption {
  sku: string;
  name: string;
  image_url: string;
}

interface VideoFormState {
  title: string;
  description: string;
  video_url: string;
  platform: VideoPlatform;
  platformManual: boolean;
  thumbnail_url: string;
  product_sku: string;
  sort_order: string;
  is_active: number;
}

const EMPTY_FORM: VideoFormState = {
  title: '',
  description: '',
  video_url: '',
  platform: 'YOUTUBE',
  platformManual: false,
  thumbnail_url: '',
  product_sku: '',
  sort_order: '0',
  is_active: 1,
};

function PlatformBadge({ platform }: { platform: VideoPlatform }) {
  const meta = VIDEO_PLATFORM_META[platform] ?? VIDEO_PLATFORM_META.OTHER;
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${meta.badgeClass}`}>
      {meta.label}
    </span>
  );
}

function VisibilityBadge({ active }: { active: number }) {
  return active === 1 ? (
    <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900">
      Hiển thị
    </span>
  ) : (
    <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700">
      Đang ẩn
    </span>
  );
}

function VideoPreviewCard({
  title,
  description,
  platform,
  thumbnailUrl,
  productName,
}: {
  title: string;
  description: string;
  platform: VideoPlatform;
  thumbnailUrl: string;
  productName: string;
}) {
  const meta = VIDEO_PLATFORM_META[platform] ?? VIDEO_PLATFORM_META.OTHER;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImg = Boolean(thumbnailUrl && isSafeImageUrl(thumbnailUrl) && failedUrl !== thumbnailUrl);

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs max-w-sm">
      <div className="relative aspect-video w-full overflow-hidden bg-slate-900">
        {showImg ? (
          <img
            key={thumbnailUrl}
            src={thumbnailUrl}
            alt={title || 'Ảnh đại diện video'}
            className="h-full w-full object-cover"
            onError={() => setFailedUrl(thumbnailUrl)}
          />
        ) : (
          <div className={`flex h-full w-full flex-col items-center justify-center bg-gradient-to-br ${meta.surfaceClass} p-4 text-white`}>
            <Video size={28} aria-hidden className="mb-1 opacity-90" />
            <span className="text-xs font-bold uppercase tracking-wider">{meta.label}</span>
          </div>
        )}
        <span className={`absolute top-2.5 left-2.5 rounded-full px-2 py-0.5 text-[11px] font-bold shadow-xs ${meta.badgeClass}`}>
          {meta.label}
        </span>
        <span className="absolute inset-0 flex items-center justify-center bg-black/20">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-md">
            <Play size={18} className="ml-0.5" aria-hidden />
          </span>
        </span>
      </div>
      <div className="space-y-2 p-3.5">
        <p className="line-clamp-2 text-sm font-bold text-fg">{title.trim() || 'Tiêu đề video hướng dẫn'}</p>
        {description.trim() && <p className="line-clamp-2 text-xs text-muted">{description.trim()}</p>}
        {productName && (
          <p className="truncate rounded-md bg-subtle px-2 py-1 text-[11px] font-medium text-fg">
            Sản phẩm: {productName}
          </p>
        )}
        <div className="flex items-center justify-center rounded-lg bg-[#1E2B6B] px-3 py-2 text-xs font-bold text-white">
          {meta.ctaLabel}
        </div>
      </div>
    </div>
  );
}

/** Màn hình quản trị video hướng dẫn: thêm/sửa link ngoài (YouTube, TikTok, Shopee, Khác) kèm ảnh đại diện. */
export function Videos() {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [platform, setPlatform] = useState<VideoPlatform | ''>('');
  const [activeFilter, setActiveFilter] = useState<'' | '0' | '1'>('');
  const [page, setPage] = useState(1);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AdminVideoRow | null>(null);
  const [form, setForm] = useState<VideoFormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<AdminVideoRow | null>(null);

  const query = useListQuery<AdminVideoRow>('/videos', {
    q,
    platform,
    is_active: activeFilter,
    page,
    page_size: 50,
  });

  const productsQuery = useQuery({
    queryKey: ['/products', { page_size: 200, is_active: '1' }],
    queryFn: () =>
      apiFetch<ListResult<ProductOption>>('/products', {
        query: { page: 1, page_size: 200 },
      }),
    staleTime: 60_000,
  });

  const productOptions = productsQuery.data?.items ?? [];
  const selectedProduct = useMemo(
    () => productOptions.find((p) => p.sku === form.product_sku) ?? null,
    [productOptions, form.product_sku],
  );

  const stats = (query.data as unknown as { stats?: VideoStats } | undefined)?.stats;
  const invalidate = () =>
    void qc.invalidateQueries({ predicate: (item) => String(item.queryKey[0]).startsWith('/videos') });

  const autoYtThumb = useMemo(() => getYouTubeThumbnailUrl(form.video_url), [form.video_url]);
  const previewThumb = useMemo(
    () =>
      resolveVideoThumbnail({
        video_url: form.video_url,
        thumbnail_url: form.thumbnail_url,
        product_image_url: selectedProduct?.image_url ?? editing?.product_image_url ?? '',
      }),
    [form.video_url, form.thumbnail_url, selectedProduct, editing],
  );

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setErrors({});
    setDialogOpen(true);
  };

  const openEdit = (row: AdminVideoRow) => {
    setEditing(row);
    setForm({
      title: row.title,
      description: row.description,
      video_url: row.video_url,
      platform: row.platform,
      platformManual: true,
      thumbnail_url: row.thumbnail_url,
      product_sku: row.product_sku,
      sort_order: String(row.sort_order ?? 0),
      is_active: row.is_active,
    });
    setErrors({});
    setDialogOpen(true);
  };

  const handleVideoUrlChange = (nextUrl: string) => {
    setErrors((prev) => ({ ...prev, video_url: '' }));
    setForm((prev) => {
      const detected = isSafeHttpsUrl(nextUrl) ? detectVideoPlatform(nextUrl) : prev.platform;
      return {
        ...prev,
        video_url: nextUrl,
        platform: !prev.platformManual && isSafeHttpsUrl(nextUrl) ? detected : prev.platform,
      };
    });
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        title: form.title.trim(),
        description: form.description.trim(),
        platform: form.platform,
        video_url: form.video_url.trim(),
        thumbnail_url: form.thumbnail_url.trim(),
        product_sku: form.product_sku,
        sort_order: Math.max(0, Number.parseInt(form.sort_order, 10) || 0),
        is_active: form.is_active,
      };
      if (editing) {
        return apiFetch<AdminVideoRow>(`/videos/${editing.id}`, {
          method: 'PUT',
          json: payload,
        });
      }
      return apiFetch<AdminVideoRow>('/videos', {
        method: 'POST',
        json: payload,
      });
    },
    onSuccess: () => {
      toast.success(editing ? 'Đã cập nhật video hướng dẫn.' : 'Đã thêm video hướng dẫn mới.');
      setDialogOpen(false);
      invalidate();
    },
    onError: (e) => {
      const fe = fieldErrors(e);
      if (Object.keys(fe).length > 0) setErrors(fe);
      toast.error(errorMessage(e));
    },
  });

  const handleSubmit = () => {
    const nextErr: Record<string, string> = {};
    if (!form.title.trim()) nextErr.title = 'Vui lòng nhập tiêu đề video.';
    if (!isSafeHttpsUrl(form.video_url)) nextErr.video_url = 'Đường dẫn video phải bắt đầu bằng https://';
    if (form.thumbnail_url.trim() && !isSafeImageUrl(form.thumbnail_url)) {
      nextErr.thumbnail_url = 'Ảnh đại diện phải bắt đầu bằng https://, /files/ hoặc /images/.';
    }
    if (Object.keys(nextErr).length > 0) {
      setErrors(nextErr);
      return;
    }
    setErrors({});
    saveMutation.mutate();
  };

  const toggleActive = useMutation({
    mutationFn: (row: AdminVideoRow) =>
      apiFetch<AdminVideoRow>(`/videos/${row.id}`, {
        method: 'PUT',
        json: { is_active: row.is_active === 1 ? 0 : 1 },
      }),
    onSuccess: (updated) => {
      toast.success(updated.is_active === 1 ? 'Đã hiện video trên trang web.' : 'Đã ẩn video khỏi trang web.');
      invalidate();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const removeMutation = useMutation({
    mutationFn: () => apiFetch(`/videos/${deleting!.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Đã xoá video hướng dẫn.');
      setDeleting(null);
      invalidate();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const columns: Column<AdminVideoRow>[] = [
    {
      key: 'preview',
      header: 'Ảnh bìa',
      cell: (r) => {
        const meta = VIDEO_PLATFORM_META[r.platform] ?? VIDEO_PLATFORM_META.OTHER;
        return (
          <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg border border-line bg-slate-900">
            {r.resolved_thumbnail_url ? (
              <img
                src={r.resolved_thumbnail_url}
                alt={r.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className={`flex h-full w-full items-center justify-center bg-gradient-to-br ${meta.surfaceClass} text-[10px] font-bold text-white`}>
                {meta.label}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'title',
      header: 'Video',
      cell: (r) => (
        <div className="min-w-0 max-w-md space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <PlatformBadge platform={r.platform} />
            <span className="truncate font-medium text-fg">{r.title}</span>
          </div>
          {r.description && <p className="line-clamp-1 text-xs text-muted">{r.description}</p>}
          <a
            href={r.video_url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            <ExternalLink size={12} aria-hidden />
            <span>{getSafeHostLabel(r.video_url) || r.video_url}</span>
          </a>
        </div>
      ),
    },
    {
      key: 'product',
      header: 'Sản phẩm gắn kèm',
      cell: (r) =>
        r.product_sku ? (
          <div className="max-w-xs">
            <p className="line-clamp-1 text-sm font-medium text-fg">{r.product_name || r.product_sku}</p>
            <p className="text-xs text-muted tabular-nums">{r.product_sku}</p>
          </div>
        ) : (
          <span className="text-xs text-muted">Không gắn riêng</span>
        ),
    },
    {
      key: 'sort_order',
      header: 'Thứ tự',
      align: 'right',
      cell: (r) => <span className="text-sm tabular-nums text-fg">{r.sort_order}</span>,
    },
    {
      key: 'is_active',
      header: 'Hiển thị',
      cell: (r) => <VisibilityBadge active={r.is_active} />,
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
            onClick={() => toggleActive.mutate(r)}
            disabled={toggleActive.isPending}
            aria-label={r.is_active === 1 ? `Ẩn video #${r.id}` : `Hiện video #${r.id}`}
          >
            {r.is_active === 1 ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
            {r.is_active === 1 ? 'Ẩn' : 'Hiện'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => openEdit(r)}
            aria-label={`Sửa video #${r.id}`}
          >
            <Pencil size={14} aria-hidden />
            Sửa
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() => setDeleting(r)}
            aria-label={`Xoá video #${r.id}`}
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
        title="Video hướng dẫn"
        description="Gắn link video từ YouTube, TikTok, Shopee kèm ảnh đại diện để hiển thị nổi bật trên trang công khai."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/video-huong-dan"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-fg hover:bg-subtle"
            >
              <ExternalLink size={14} aria-hidden />
              Xem trang web
            </a>
            <Button onClick={openCreate}>
              <Plus size={16} aria-hidden />
              Thêm video
            </Button>
          </div>
        }
      />

      {stats && (
        <div className="mb-4 grid grid-cols-3 gap-3">
          <div className="rounded-xl border border-line bg-surface p-3.5">
            <p className="text-xs text-muted">Tổng video</p>
            <p className="mt-1 text-xl font-bold text-fg tabular-nums">{formatNumber(stats.total)}</p>
          </div>
          <div className="rounded-xl border border-line bg-surface p-3.5">
            <p className="text-xs text-muted">Đang hiển thị</p>
            <p className="mt-1 text-xl font-bold text-success tabular-nums">{formatNumber(stats.active)}</p>
          </div>
          <div className="rounded-xl border border-line bg-surface p-3.5">
            <p className="text-xs text-muted">Đang ẩn</p>
            <p className="mt-1 text-xl font-bold text-muted tabular-nums">{formatNumber(stats.inactive)}</p>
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
          placeholder: 'Tìm tiêu đề, link video, mã SKU…',
          onChange: (v) => {
            setQ(v);
            setPage(1);
          },
        }}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Lọc nền tảng"
              value={platform}
              onChange={(e) => {
                setPlatform(e.target.value as VideoPlatform | '');
                setPage(1);
              }}
              className={`${inputClass} sm:w-40`}
            >
              <option value="">Tất cả nền tảng</option>
              {VIDEO_PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {VIDEO_PLATFORM_META[p].label}
                </option>
              ))}
            </select>
            <select
              aria-label="Lọc trạng thái hiển thị"
              value={activeFilter}
              onChange={(e) => {
                setActiveFilter(e.target.value as '' | '0' | '1');
                setPage(1);
              }}
              className={`${inputClass} sm:w-40`}
            >
              <option value="">Tất cả trạng thái</option>
              <option value="1">Đang hiển thị</option>
              <option value="0">Đang ẩn</option>
            </select>
          </div>
        }
        empty="Chưa có video hướng dẫn nào. Bấm “Thêm video” để gắn link YouTube, TikTok hoặc Shopee."
      />

      <FormDialog
        open={dialogOpen}
        title={editing ? `Sửa video #${editing.id}` : 'Thêm video hướng dẫn'}
        onClose={() => setDialogOpen(false)}
        onSubmit={handleSubmit}
        submitting={saveMutation.isPending}
        submitLabel={editing ? 'Lưu thay đổi' : 'Thêm video'}
        size="xl"
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <Field label="Tiêu đề video" htmlFor="vid-title" required error={errors.title}>
              <input
                id="vid-title"
                className={inputClass}
                maxLength={200}
                placeholder="VD: Cách tẩy sạch cặn canxi vách kính nhà tắm trong 5 phút"
                value={form.title}
                onChange={(e) => {
                  setErrors((p) => ({ ...p, title: '' }));
                  setForm((p) => ({ ...p, title: e.target.value }));
                }}
              />
            </Field>

            <Field
              label="Đường dẫn video (https://)"
              htmlFor="vid-url"
              required
              error={errors.video_url}
              hint="Hệ thống tự nhận diện YouTube, TikTok, Shopee và tự lấy ảnh bìa nếu là link YouTube."
            >
              <input
                id="vid-url"
                type="url"
                className={inputClass}
                placeholder="https://www.youtube.com/watch?v=..."
                value={form.video_url}
                onChange={(e) => handleVideoUrlChange(e.target.value)}
              />
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Nền tảng" htmlFor="vid-platform">
                <select
                  id="vid-platform"
                  className={inputClass}
                  value={form.platform}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      platform: e.target.value as VideoPlatform,
                      platformManual: true,
                    }))
                  }
                >
                  {VIDEO_PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {VIDEO_PLATFORM_META[p].label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Sản phẩm gắn kèm" htmlFor="vid-product">
                <select
                  id="vid-product"
                  className={inputClass}
                  value={form.product_sku}
                  onChange={(e) => setForm((p) => ({ ...p, product_sku: e.target.value }))}
                >
                  <option value="">Không gắn sản phẩm cụ thể</option>
                  {productOptions.map((p) => (
                    <option key={p.sku} value={p.sku}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Field
              label="Ảnh đại diện (tuỳ chọn)"
              htmlFor="vid-thumb"
              error={errors.thumbnail_url}
              hint={
                autoYtThumb
                  ? 'Để trống sẽ tự dùng ảnh bìa YouTube. Với TikTok/Shopee nên tải ảnh bìa riêng để thẻ đẹp hơn.'
                  : 'Nên tải ảnh bìa riêng (tỉ lệ 16:9) hoặc để trống để dùng ảnh sản phẩm gắn kèm.'
              }
            >
              <div className="space-y-3">
                <input
                  id="vid-thumb"
                  className={inputClass}
                  placeholder="https://... hoặc /files/products/..."
                  value={form.thumbnail_url}
                  onChange={(e) => {
                    setErrors((p) => ({ ...p, thumbnail_url: '' }));
                    setForm((p) => ({ ...p, thumbnail_url: e.target.value }));
                  }}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <ImageUploader
                    value={form.thumbnail_url}
                    alt="Ảnh bìa video hướng dẫn"
                    inputLabel="Tải ảnh bìa video"
                    onChange={(url) => {
                      setErrors((p) => ({ ...p, thumbnail_url: '' }));
                      setForm((p) => ({ ...p, thumbnail_url: url }));
                    }}
                  />
                  {form.thumbnail_url && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setForm((p) => ({ ...p, thumbnail_url: '' }))}
                    >
                      Dùng ảnh tự động
                    </Button>
                  )}
                </div>
              </div>
            </Field>

            <Field label="Mô tả ngắn" htmlFor="vid-desc">
              <textarea
                id="vid-desc"
                rows={3}
                maxLength={1000}
                className={inputClass}
                placeholder="Ghi chú ngắn về nội dung hướng dẫn, bề mặt áp dụng hoặc mẹo hay…"
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
              />
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Thứ tự hiển thị" htmlFor="vid-sort" hint="Số nhỏ hiển thị trước.">
                <input
                  id="vid-sort"
                  type="number"
                  min={0}
                  max={99999}
                  className={inputClass}
                  value={form.sort_order}
                  onChange={(e) => setForm((p) => ({ ...p, sort_order: e.target.value }))}
                />
              </Field>
              <Field label="Trạng thái" htmlFor="vid-active">
                <select
                  id="vid-active"
                  className={inputClass}
                  value={String(form.is_active)}
                  onChange={(e) => setForm((p) => ({ ...p, is_active: Number(e.target.value) }))}
                >
                  <option value="1">Hiển thị công khai</option>
                  <option value="0">Tạm ẩn</option>
                </select>
              </Field>
            </div>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Xem trước thẻ video</p>
            <VideoPreviewCard
              title={form.title}
              description={form.description}
              platform={form.platform}
              thumbnailUrl={previewThumb}
              productName={selectedProduct?.name ?? editing?.product_name ?? ''}
            />
            <p className="text-xs text-muted">
              Khi khách bấm vào thẻ, video sẽ mở sang tab mới trên {VIDEO_PLATFORM_META[form.platform].label}.
            </p>
          </div>
        </div>
      </FormDialog>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Xoá video này?"
        message={deleting ? `Video “${deleting.title}” sẽ bị xoá khỏi trang hướng dẫn.` : ''}
        confirmLabel="Xoá video"
        danger
        busy={removeMutation.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => removeMutation.mutate()}
      />
    </>
  );
}
