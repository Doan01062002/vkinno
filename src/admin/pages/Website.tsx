import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ExternalLink,
  Globe,
  MailCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink } from 'react-router';
import {
  HERO_POSITIONS,
  type HeroSlideConfig,
  type HomeCategoryCard,
  type PublicSiteConfig,
} from '../../shared/site-config';
import { Button, buttonClass } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable, listProps, type Column } from '../components/DataTable';
import { Field, inputClass } from '../components/Field';
import { FormDialog } from '../components/FormDialog';
import { PageHeader } from '../components/PageHeader';
import { useToast } from '../components/Toast';
import { apiFetch, errorMessage } from '../lib/api';
import { formatDate, formatNumber, formatVnd } from '../lib/format';
import { useListQuery } from '../lib/queries';
import { ImageUploader } from './products/ImageUploader';

export type WebsiteTab = 'leads' | 'banners' | 'config' | 'pages';

const TABS = [
  { to: '/trang-web', label: 'Khách liên hệ Web', end: true },
  { to: '/trang-web/banner', label: 'Banner & Trang chủ', end: false },
  { to: '/trang-web/cau-hinh', label: 'Hiển thị & Vận chuyển', end: false },
  { to: '/trang-web/trang-seo', label: 'Trang & SEO', end: false },
];

const DESCRIPTIONS: Record<WebsiteTab, string> = {
  leads: 'Theo dõi yêu cầu từ form Liên hệ, Sỉ Gara/Solar và đăng ký Bossman KOC trên website.',
  banners: 'Thay đổi ảnh Hero Banner, nội dung giới thiệu trang chủ, thẻ danh mục và bật/tắt các khối hiển thị.',
  config: 'Chỉnh thông báo đầu trang, hotline, Zalo/Shopee/Facebook, ngưỡng Freeship & phí giao hàng.',
  pages: 'Kiểm tra danh sách các trang công khai, Sitemap, Robots.txt và API đồng bộ trước khi bàn giao.',
};

/** Mục Trang web: quản lý lead từ website, Banner trang chủ, cấu hình hiển thị và kiểm tra SEO. */
export function Website({ tab }: { tab: WebsiteTab }) {
  return (
    <>
      <PageHeader
        title="Trang web"
        description={DESCRIPTIONS[tab]}
        actions={
          <a href="/" target="_blank" rel="noopener" className={buttonClass('secondary')}>
            <ExternalLink size={16} aria-hidden /> Mở trang chủ
          </a>
        }
      />
      <nav aria-label="Trang web" className="mb-4 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line">
        {TABS.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) =>
              `-mb-px shrink-0 border-b-2 px-4 py-2 text-sm font-medium whitespace-nowrap ${
                isActive ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-fg'
              }`
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      {tab === 'leads' && <LeadsTab />}
      {tab === 'banners' && <BannersTab />}
      {tab === 'config' && <ConfigTab />}
      {tab === 'pages' && <PagesSeoTab />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Tab 1: Khách liên hệ Web (leads)
// ---------------------------------------------------------------------------

type LeadType = 'CONTACT' | 'B2B' | 'KOC';
type LeadStatus = 'NEW' | 'CONSULTING' | 'QUOTED' | 'WON' | 'LOST';

interface LeadRow {
  id: number;
  lead_type: LeadType;
  company_name: string;
  contact_name: string;
  phone: string;
  email: string;
  city: string;
  interest: string;
  volume_estimate: string;
  social_link: string;
  message: string;
  status: LeadStatus;
  source_url: string;
  admin_note?: string;
  created_at: string;
  updated_at?: string;
}

const LEAD_TYPE_META: Record<LeadType, { label: string; className: string }> = {
  CONTACT: { label: 'Liên hệ', className: 'bg-subtle text-fg' },
  B2B: { label: 'Sỉ Gara / Solar', className: 'bg-primary/10 text-primary' },
  KOC: { label: 'Bossman KOC', className: 'bg-warning/10 text-warning' },
};

const LEAD_STATUS_META: Record<LeadStatus, { label: string; className: string }> = {
  NEW: { label: 'Mới nhận', className: 'bg-primary/10 text-primary' },
  CONSULTING: { label: 'Đang tư vấn', className: 'bg-warning/10 text-warning' },
  QUOTED: { label: 'Đã báo giá', className: 'bg-subtle text-fg' },
  WON: { label: 'Đã chốt', className: 'bg-success/10 text-success' },
  LOST: { label: 'Không chốt', className: 'bg-danger/10 text-danger' },
};

function LeadsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [leadType, setLeadType] = useState<LeadType | ''>('');
  const [status, setStatus] = useState<LeadStatus | ''>('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<LeadRow | null>(null);
  const [editStatus, setEditStatus] = useState<LeadStatus>('NEW');
  const [editNote, setEditNote] = useState('');
  const [deleting, setDeleting] = useState<LeadRow | null>(null);

  const query = useListQuery<LeadRow>('/website/leads', {
    q,
    lead_type: leadType,
    status,
    page,
    page_size: 50,
  });
  const extra = query.data as unknown as
    | { status_counts?: Partial<Record<LeadStatus, number>>; type_counts?: Partial<Record<LeadType, number>> }
    | undefined;
  const statusCounts = extra?.status_counts ?? {};
  const invalidate = () => void qc.invalidateQueries({ predicate: (item) => String(item.queryKey[0]).startsWith('/website') });

  const openEdit = (row: LeadRow) => {
    setEditing(row);
    setEditStatus(row.status);
    setEditNote(row.admin_note ?? '');
  };

  const save = useMutation({
    mutationFn: () =>
      apiFetch(`/website/leads/${editing!.id}`, {
        method: 'PUT',
        json: { status: editStatus, admin_note: editNote },
      }),
    onSuccess: () => {
      setEditing(null);
      invalidate();
      toast.success('Đã cập nhật trạng thái liên hệ');
    },
    onError: (e) => toast.error(e),
  });

  const remove = useMutation({
    mutationFn: (id: number) => apiFetch(`/website/leads/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleting(null);
      if (editing?.id === deleting?.id) setEditing(null);
      invalidate();
      toast.success('Đã xoá liên hệ');
    },
    onError: (e) => toast.error(e),
  });

  const columns: Column<LeadRow>[] = [
    {
      key: 'lead_type',
      header: 'Nguồn',
      cell: (r) => (
        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${LEAD_TYPE_META[r.lead_type].className}`}>
          {LEAD_TYPE_META[r.lead_type].label}
        </span>
      ),
    },
    {
      key: 'contact_name',
      header: 'Khách hàng / Đơn vị',
      cell: (r) => (
        <div className="min-w-0">
          <p className="font-medium text-fg">{r.contact_name}</p>
          {(r.company_name || r.city) && (
            <p className="mt-0.5 truncate text-xs text-muted">{[r.company_name, r.city].filter(Boolean).join(' · ')}</p>
          )}
        </div>
      ),
    },
    {
      key: 'phone',
      header: 'Liên hệ',
      cell: (r) => (
        <div className="min-w-0">
          <p className="font-medium tabular-nums text-fg">{r.phone}</p>
          {r.email && <p className="truncate text-xs text-muted">{r.email}</p>}
        </div>
      ),
    },
    {
      key: 'interest',
      header: 'Nhu cầu / Ghi chú',
      cell: (r) => (
        <p className="line-clamp-2 max-w-xs text-xs text-muted">
          {r.interest || r.message || r.social_link || '—'}
        </p>
      ),
    },
    {
      key: 'status',
      header: 'Trạng thái',
      cell: (r) => (
        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${LEAD_STATUS_META[r.status].className}`}>
          {LEAD_STATUS_META[r.status].label}
        </span>
      ),
    },
    {
      key: 'created_at',
      header: 'Ngày gửi',
      cell: (r) => <span className="text-xs text-muted">{formatDate(r.created_at)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      cell: (r) => (
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Xoá liên hệ ${r.contact_name}`}
          onClick={(e) => {
            e.stopPropagation();
            setDeleting(r);
          }}
        >
          <Trash2 size={14} aria-hidden />
        </Button>
      ),
    },
  ];

  return (
    <>
      {(statusCounts.NEW ?? 0) > 0 && status !== 'NEW' && (
        <button
          type="button"
          onClick={() => {
            setStatus('NEW');
            setPage(1);
          }}
          className="mb-3 flex w-full items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-left text-sm font-medium text-primary"
        >
          <MailCheck size={16} aria-hidden /> Có {statusCounts.NEW} khách liên hệ mới từ website — bấm để lọc
        </button>
      )}
      <DataTable
        columns={columns}
        {...listProps(query.data)}
        page={page}
        loading={query.isFetching}
        onPageChange={setPage}
        onRowClick={openEdit}
        search={{
          value: q,
          placeholder: 'Tìm tên, SĐT, công ty, nội dung…',
          onChange: (v) => {
            setQ(v);
            setPage(1);
          },
        }}
        filters={
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Lọc nguồn form"
              className={`${inputClass} w-auto`}
              value={leadType}
              onChange={(e) => {
                setLeadType(e.target.value as LeadType | '');
                setPage(1);
              }}
            >
              <option value="">Tất cả nguồn</option>
              {(Object.keys(LEAD_TYPE_META) as LeadType[]).map((t) => (
                <option key={t} value={t}>
                  {LEAD_TYPE_META[t].label}
                </option>
              ))}
            </select>
            <select
              aria-label="Lọc trạng thái xử lý"
              className={`${inputClass} w-auto`}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as LeadStatus | '');
                setPage(1);
              }}
            >
              <option value="">Tất cả trạng thái</option>
              {(Object.keys(LEAD_STATUS_META) as LeadStatus[]).map((s) => (
                <option key={s} value={s}>
                  {LEAD_STATUS_META[s].label}
                  {statusCounts[s] ? ` (${statusCounts[s]})` : ''}
                </option>
              ))}
            </select>
          </div>
        }
        empty="Chưa có khách liên hệ nào từ website."
      />

      <FormDialog
        open={Boolean(editing)}
        title={editing ? `Xử lý liên hệ: ${editing.contact_name}` : ''}
        onClose={() => setEditing(null)}
        onSubmit={() => save.mutate()}
        submitLabel="Lưu cập nhật"
        submitting={save.isPending}
      >
        {editing && (
          <div className="space-y-3 text-sm">
            <dl className="grid grid-cols-1 gap-2 rounded-lg bg-subtle p-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted">Nguồn form</dt>
                <dd className="font-medium text-fg">{LEAD_TYPE_META[editing.lead_type].label}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Số điện thoại / Zalo</dt>
                <dd className="font-medium tabular-nums text-fg">{editing.phone}</dd>
              </div>
              {editing.company_name && (
                <div>
                  <dt className="text-xs text-muted">Đơn vị / Gara</dt>
                  <dd className="text-fg">{editing.company_name}</dd>
                </div>
              )}
              {editing.city && (
                <div>
                  <dt className="text-xs text-muted">Tỉnh / Thành</dt>
                  <dd className="text-fg">{editing.city}</dd>
                </div>
              )}
              {editing.email && (
                <div>
                  <dt className="text-xs text-muted">Email</dt>
                  <dd className="text-fg">{editing.email}</dd>
                </div>
              )}
              {editing.volume_estimate && (
                <div>
                  <dt className="text-xs text-muted">Sản lượng / Kênh</dt>
                  <dd className="text-fg">{editing.volume_estimate}</dd>
                </div>
              )}
              {editing.interest && (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted">Nhu cầu</dt>
                  <dd className="text-fg">{editing.interest}</dd>
                </div>
              )}
              {editing.social_link && (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted">Kênh / Liên kết</dt>
                  <dd className="break-all text-primary">{editing.social_link}</dd>
                </div>
              )}
              {editing.message && (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted">Lời nhắn của khách</dt>
                  <dd className="whitespace-pre-wrap text-fg">{editing.message}</dd>
                </div>
              )}
            </dl>
            <Field label="Trạng thái xử lý" htmlFor="lead-status">
              <select
                id="lead-status"
                className={inputClass}
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as LeadStatus)}
              >
                {(Object.keys(LEAD_STATUS_META) as LeadStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {LEAD_STATUS_META[s].label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Ghi chú nội bộ" htmlFor="lead-note">
              <textarea
                id="lead-note"
                rows={3}
                className={inputClass}
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                maxLength={1000}
                placeholder="Đã gọi lại, đã gửi bảng giá sỉ, hẹn giao mẫu..."
              />
            </Field>
          </div>
        )}
      </FormDialog>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Xoá liên hệ?"
        message={`Xoá yêu cầu của "${deleting?.contact_name}" (${deleting?.phone}). Không hoàn tác được.`}
        confirmLabel="Xoá"
        danger
        busy={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Shared Website Config Hook + Tab 2: Banner & Trang chủ
// ---------------------------------------------------------------------------

type SiteConfig = PublicSiteConfig;

const POSITION_LABELS: Record<string, string> = {
  'object-[88%_50%]': 'Phải nhiều (mặc định Slide 1)',
  'object-[83%_50%]': 'Phải vừa (mặc định Slide 2)',
  'object-[84%_50%]': 'Phải vừa-nhẹ (mặc định Slide 3)',
  'object-center': 'Chính giữa',
  'object-right': 'Sát cạnh phải',
  'object-left': 'Sát cạnh trái',
};

const SECTION_TOGGLES: { key: keyof SiteConfig['home_sections']; label: string; hint: string }[] = [
  { key: 'show_hero_slider', label: 'Slider Banner chính đầu trang', hint: 'Băng chuyền ảnh bìa khuyến mãi & sản phẩm nổi bật' },
  { key: 'show_intro_combo', label: 'Khối Giới thiệu H1 & Bộ 3 Toàn Gia', hint: 'Tiêu đề chính, cam kết & nút đặt nhanh Bộ 3 / Combo' },
  { key: 'show_categories', label: 'Danh mục giải pháp chủ lực (3 thẻ)', hint: '3 thẻ hình ảnh lọc nhanh theo nhóm ứng dụng' },
  { key: 'show_bestsellers', label: 'Sản phẩm bán chạy tại kho', hint: 'Lưới 4 sản phẩm nổi bật' },
  { key: 'show_trust_badges', label: '4 ô Cam kết mua hàng', hint: 'Freeship, Hóa đơn VAT 8%, Đổi trả 7 ngày, Tư vấn Zalo' },
  { key: 'show_new_arrivals', label: 'Dòng Chăm sóc kính & Ô tô', hint: 'Lưới 4 sản phẩm kính nhà & ô tô chuyên dụng' },
  { key: 'show_blog_showcase', label: 'Cẩm nang sử dụng hóa chất', hint: 'Bài viết hướng dẫn mới nhất trên trang chủ' },
];

function useWebsiteConfigForm(successMsg: string) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['/website/config'],
    queryFn: () => apiFetch<{ config: SiteConfig; defaults: SiteConfig }>('/website/config'),
  });
  const [form, setForm] = useState<SiteConfig | null>(null);

  useEffect(() => {
    if (q.data?.config) setForm(q.data.config);
  }, [q.data]);

  const save = useMutation({
    mutationFn: (body: SiteConfig) => apiFetch('/website/config', { method: 'PUT', json: body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['/website'] });
      toast.success(successMsg);
    },
    onError: (e) => toast.error(e),
  });

  return { q, form, setForm, save };
}

function BannersTab() {
  const { q, form, setForm, save } = useWebsiteConfigForm('Đã lưu Banner & giao diện Trang chủ.');

  if (q.isLoading || (!form && !q.isError)) return <p className="text-sm text-muted">Đang tải…</p>;
  if (q.isError || !q.data || !form) {
    return (
      <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
        {errorMessage(q.error)}
      </p>
    );
  }

  const defaults = q.data.defaults;
  const slides = form.hero_slides;
  const categories = form.home_categories;

  const updateSlide = (index: number, patch: Partial<HeroSlideConfig>) => {
    setForm({
      ...form,
      hero_slides: slides.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    });
  };

  const moveSlide = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= slides.length) return;
    const next = [...slides];
    [next[index], next[target]] = [next[target], next[index]];
    setForm({ ...form, hero_slides: next });
  };

  const addSlide = () => {
    if (slides.length >= 6) return;
    setForm({
      ...form,
      hero_slides: [
        ...slides,
        {
          img: '/uploads/banner-homepage-1.png',
          alt: `Banner mới ${slides.length + 1}`,
          eyebrow: 'VKINNO · CHÍNH HÃNG',
          title: 'Tiêu đề banner mới',
          sub: 'Mô tả ngắn gọn về sản phẩm hoặc ưu đãi nổi bật',
          href: '/san-pham',
          pos: 'object-center',
          is_active: true,
        },
      ],
    });
  };

  const removeSlide = (index: number) => {
    if (slides.length <= 1) return;
    setForm({ ...form, hero_slides: slides.filter((_, i) => i !== index) });
  };

  const updateCategory = (index: number, patch: Partial<HomeCategoryCard>) => {
    setForm({
      ...form,
      home_categories: categories.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    });
  };

  return (
    <form
      className="max-w-4xl space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(form);
      }}
    >
      {/* 1. Hero Banner Slider */}
      <section className="space-y-4 rounded-xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-fg">Slider Banner chính đầu trang chủ</h2>
            <p className="text-xs text-muted">
              Nên dùng ảnh ngang tỉ lệ ~3:1 (VD: 1600×500px). Tải ảnh mới sẽ tự nén WebP lưu trên máy chủ.
            </p>
          </div>
          <Button type="button" size="sm" variant="secondary" disabled={slides.length >= 6} onClick={addSlide}>
            <Plus size={14} aria-hidden /> Thêm slide ({slides.length}/6)
          </Button>
        </div>

        <div className="space-y-4">
          {slides.map((s, idx) => (
            <div key={idx} className="space-y-3 rounded-xl border border-line bg-subtle/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                <div className="flex items-center gap-3">
                  <span className="text-sm font-semibold text-fg">Banner #{idx + 1}</span>
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-fg">
                    <input
                      type="checkbox"
                      checked={s.is_active}
                      onChange={(e) => updateSlide(idx, { is_active: e.target.checked })}
                    />
                    Hiển thị trên web
                  </label>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Đẩy Banner ${idx + 1} lên`}
                    disabled={idx === 0}
                    onClick={() => moveSlide(idx, -1)}
                  >
                    <ArrowUp size={14} aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Đẩy Banner ${idx + 1} xuống`}
                    disabled={idx === slides.length - 1}
                    onClick={() => moveSlide(idx, 1)}
                  >
                    <ArrowDown size={14} aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Xoá Banner ${idx + 1}`}
                    disabled={slides.length <= 1}
                    onClick={() => removeSlide(idx)}
                  >
                    <Trash2 size={14} aria-hidden />
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
                <div className="space-y-2">
                  <ImageUploader value={s.img} onChange={(url) => updateSlide(idx, { img: url })} />
                  <Field label="Đường dẫn ảnh" htmlFor={`slide-img-${idx}`} required>
                    <input
                      id={`slide-img-${idx}`}
                      className={inputClass}
                      required
                      value={s.img}
                      onChange={(e) => updateSlide(idx, { img: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Nhãn nhỏ (Eyebrow)" htmlFor={`slide-eyebrow-${idx}`}>
                    <input
                      id={`slide-eyebrow-${idx}`}
                      className={inputClass}
                      maxLength={60}
                      value={s.eyebrow}
                      onChange={(e) => updateSlide(idx, { eyebrow: e.target.value })}
                    />
                  </Field>
                  <Field label="Căn vùng ảnh trên Mobile" htmlFor={`slide-pos-${idx}`}>
                    <select
                      id={`slide-pos-${idx}`}
                      className={inputClass}
                      value={s.pos}
                      onChange={(e) => updateSlide(idx, { pos: e.target.value })}
                    >
                      {HERO_POSITIONS.map((pos) => (
                        <option key={pos} value={pos}>
                          {POSITION_LABELS[pos] ?? pos}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Tiêu đề banner" htmlFor={`slide-title-${idx}`} required>
                    <input
                      id={`slide-title-${idx}`}
                      className={inputClass}
                      maxLength={100}
                      required
                      value={s.title}
                      onChange={(e) => updateSlide(idx, { title: e.target.value })}
                    />
                  </Field>
                  <Field label="Văn bản Alt SEO" htmlFor={`slide-alt-${idx}`} required>
                    <input
                      id={`slide-alt-${idx}`}
                      className={inputClass}
                      maxLength={180}
                      required
                      value={s.alt}
                      onChange={(e) => updateSlide(idx, { alt: e.target.value })}
                    />
                  </Field>
                  <Field label="Mô tả ngắn" htmlFor={`slide-sub-${idx}`} className="sm:col-span-2">
                    <input
                      id={`slide-sub-${idx}`}
                      className={inputClass}
                      maxLength={200}
                      value={s.sub}
                      onChange={(e) => updateSlide(idx, { sub: e.target.value })}
                    />
                  </Field>
                  <Field label="Liên kết khi bấm" htmlFor={`slide-href-${idx}`} required className="sm:col-span-2">
                    <input
                      id={`slide-href-${idx}`}
                      className={inputClass}
                      maxLength={350}
                      required
                      value={s.href}
                      onChange={(e) => updateSlide(idx, { href: e.target.value })}
                    />
                  </Field>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. Khối giới thiệu H1 & CTA dưới banner */}
      <section className="space-y-4 rounded-xl border border-line bg-surface p-5">
        <h2 className="text-base font-semibold text-fg">Khối giới thiệu đầu trang & Kêu gọi hành động</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nhãn đầu khối" htmlFor="intro-badge" required className="sm:col-span-2">
            <input
              id="intro-badge"
              className={inputClass}
              maxLength={120}
              required
              value={form.home_hero_intro.badge}
              onChange={(e) =>
                setForm({ ...form, home_hero_intro: { ...form.home_hero_intro, badge: e.target.value } })
              }
            />
          </Field>
          <Field label="Tiêu đề chính H1 trên trang chủ" htmlFor="intro-headline" required className="sm:col-span-2">
            <input
              id="intro-headline"
              className={inputClass}
              maxLength={200}
              required
              value={form.home_hero_intro.headline}
              onChange={(e) =>
                setForm({ ...form, home_hero_intro: { ...form.home_hero_intro, headline: e.target.value } })
              }
            />
          </Field>
          <Field label="Đoạn mô tả dưới H1" htmlFor="intro-subtext" required className="sm:col-span-2">
            <textarea
              id="intro-subtext"
              rows={2}
              className={inputClass}
              maxLength={320}
              required
              value={form.home_hero_intro.subtext}
              onChange={(e) =>
                setForm({ ...form, home_hero_intro: { ...form.home_hero_intro, subtext: e.target.value } })
              }
            />
          </Field>
          <Field label="Chữ liên kết ưu đãi B2B" htmlFor="intro-cta-text" required>
            <input
              id="intro-cta-text"
              className={inputClass}
              maxLength={120}
              required
              value={form.home_hero_intro.promo_cta_text}
              onChange={(e) =>
                setForm({ ...form, home_hero_intro: { ...form.home_hero_intro, promo_cta_text: e.target.value } })
              }
            />
          </Field>
          <Field label="Đường dẫn liên kết B2B" htmlFor="intro-cta-href" required>
            <input
              id="intro-cta-href"
              className={inputClass}
              maxLength={350}
              required
              value={form.home_hero_intro.promo_cta_href}
              onChange={(e) =>
                setForm({ ...form, home_hero_intro: { ...form.home_hero_intro, promo_cta_href: e.target.value } })
              }
            />
          </Field>
        </div>
      </section>

      {/* 3. 3 Thẻ Danh mục chủ lực */}
      <section className="space-y-4 rounded-xl border border-line bg-surface p-5">
        <h2 className="text-base font-semibold text-fg">3 thẻ Danh mục giải pháp chủ lực</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          {categories.map((cat, idx) => (
            <div key={idx} className="space-y-3 rounded-xl border border-line bg-subtle/40 p-3.5">
              <p className="text-xs font-semibold text-muted uppercase">Thẻ danh mục #{idx + 1}</p>
              <ImageUploader value={cat.img} onChange={(url) => updateCategory(idx, { img: url })} />
              <Field label="Đường dẫn ảnh" htmlFor={`cat-img-${idx}`} required>
                <input
                  id={`cat-img-${idx}`}
                  className={inputClass}
                  required
                  value={cat.img}
                  onChange={(e) => updateCategory(idx, { img: e.target.value })}
                />
              </Field>
              <Field label="Tên danh mục" htmlFor={`cat-title-${idx}`} required>
                <input
                  id={`cat-title-${idx}`}
                  className={inputClass}
                  maxLength={100}
                  required
                  value={cat.title}
                  onChange={(e) => updateCategory(idx, { title: e.target.value })}
                />
              </Field>
              <Field label="Mô tả ngắn" htmlFor={`cat-sub-${idx}`} required>
                <input
                  id={`cat-sub-${idx}`}
                  className={inputClass}
                  maxLength={160}
                  required
                  value={cat.subtitle}
                  onChange={(e) => updateCategory(idx, { subtitle: e.target.value })}
                />
              </Field>
              <Field label="Đường dẫn" htmlFor={`cat-href-${idx}`} required>
                <input
                  id={`cat-href-${idx}`}
                  className={inputClass}
                  maxLength={350}
                  required
                  value={cat.href}
                  onChange={(e) => updateCategory(idx, { href: e.target.value })}
                />
              </Field>
            </div>
          ))}
        </div>
      </section>

      {/* 4. Bật/tắt các khối hiển thị */}
      <section className="space-y-3 rounded-xl border border-line bg-surface p-5">
        <h2 className="text-base font-semibold text-fg">Bật / Tắt các khối hiển thị trên Trang chủ</h2>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {SECTION_TOGGLES.map((item) => (
            <label
              key={item.key}
              className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line p-3 text-sm hover:bg-subtle/40"
            >
              <input
                type="checkbox"
                className="mt-0.5 shrink-0"
                checked={form.home_sections[item.key]}
                onChange={(e) =>
                  setForm({
                    ...form,
                    home_sections: { ...form.home_sections, [item.key]: e.target.checked },
                  })
                }
              />
              <span className="min-w-0">
                <span className="block font-medium text-fg">{item.label}</span>
                <span className="block text-xs text-muted">{item.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" loading={save.isPending}>
          Lưu Banner & Trang chủ
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() =>
            setForm({
              ...form,
              hero_slides: defaults.hero_slides,
              home_hero_intro: defaults.home_hero_intro,
              home_categories: defaults.home_categories,
              home_sections: defaults.home_sections,
            })
          }
        >
          <RotateCcw size={14} aria-hidden /> Khôi phục mặc định
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Tab 3: Hiển thị & Vận chuyển Website
// ---------------------------------------------------------------------------

function ConfigTab() {
  const { q, form, setForm, save } = useWebsiteConfigForm('Đã lưu cấu hình hiển thị & vận chuyển Website.');

  if (q.isLoading || (!form && !q.isError)) return <p className="text-sm text-muted">Đang tải…</p>;
  if (q.isError || !q.data || !form) {
    return (
      <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
        {errorMessage(q.error)}
      </p>
    );
  }

  const defaults = q.data.defaults;
  const setField = <K extends keyof SiteConfig>(k: K, v: SiteConfig[K]) => setForm({ ...form, [k]: v });

  return (
    <form
      className="max-w-3xl space-y-5 rounded-xl border border-line bg-surface p-5"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(form);
      }}
    >
      <div className="space-y-4">
        <h2 className="text-base font-semibold text-fg">Thanh thông báo & Khuyến mãi đầu trang</h2>
        <Field label="Dòng thông báo Top Bar (trên cùng header)" htmlFor="ws-top" required>
          <input
            id="ws-top"
            className={inputClass}
            maxLength={200}
            required
            value={form.top_banner}
            onChange={(e) => setField('top_banner', e.target.value)}
          />
        </Field>
        <Field
          label="Dải thông báo sự kiện / ưu đãi dưới menu (tuỳ chọn)"
          htmlFor="ws-notice"
          hint="Để trống để ẩn hoàn toàn. Nhập chữ sẽ hiện ngay dải thông báo nổi bật trên website."
        >
          <input
            id="ws-notice"
            className={inputClass}
            maxLength={240}
            placeholder="VD: Ưu đãi tháng này: Nhập mã VKINNO10 giảm 10% mọi đơn hàng"
            value={form.notice_banner}
            onChange={(e) => setField('notice_banner', e.target.value)}
          />
        </Field>
      </div>

      <div className="space-y-4 border-t border-line pt-4">
        <h2 className="text-base font-semibold text-fg">Vận chuyển & Ngưỡng Freeship (áp dụng trực tiếp khi đặt đơn)</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Đơn tối thiểu được Freeship (VNĐ)" htmlFor="ws-freeship" required>
            <input
              id="ws-freeship"
              type="number"
              min={0}
              max={10_000_000}
              className={`${inputClass} tabular-nums`}
              value={form.freeship_threshold_vnd}
              onChange={(e) => setField('freeship_threshold_vnd', Math.max(0, Number(e.target.value) || 0))}
            />
          </Field>
          <Field label="Phí ship mặc định khi chưa đủ Freeship (VNĐ)" htmlFor="ws-shipfee" required>
            <input
              id="ws-shipfee"
              type="number"
              min={0}
              max={500_000}
              className={`${inputClass} tabular-nums`}
              value={form.flat_shipping_fee_vnd}
              onChange={(e) => setField('flat_shipping_fee_vnd', Math.max(0, Number(e.target.value) || 0))}
            />
          </Field>
        </div>
      </div>

      <div className="space-y-4 border-t border-line pt-4">
        <h2 className="text-base font-semibold text-fg">Kênh liên hệ công khai trên Header, Footer & Nút Zalo</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Hotline chính" htmlFor="ws-h1" required>
            <input
              id="ws-h1"
              className={`${inputClass} tabular-nums`}
              maxLength={30}
              required
              value={form.hotline_primary}
              onChange={(e) => setField('hotline_primary', e.target.value)}
            />
          </Field>
          <Field label="Hotline phụ" htmlFor="ws-h2">
            <input
              id="ws-h2"
              className={`${inputClass} tabular-nums`}
              maxLength={30}
              value={form.hotline_secondary}
              onChange={(e) => setField('hotline_secondary', e.target.value)}
            />
          </Field>
          <Field label="Email hỗ trợ" htmlFor="ws-email" required>
            <input
              id="ws-email"
              type="email"
              className={inputClass}
              maxLength={120}
              required
              value={form.email}
              onChange={(e) => setField('email', e.target.value)}
            />
          </Field>
          <Field label="Giờ làm việc (hiện ở trang Liên hệ)" htmlFor="ws-hours">
            <input
              id="ws-hours"
              className={inputClass}
              maxLength={120}
              value={form.working_hours}
              onChange={(e) => setField('working_hours', e.target.value)}
            />
          </Field>
          <Field label="Liên kết Zalo OA / Kỹ thuật" htmlFor="ws-zalo">
            <input
              id="ws-zalo"
              className={inputClass}
              maxLength={300}
              value={form.zalo_url}
              onChange={(e) => setField('zalo_url', e.target.value)}
            />
          </Field>
          <Field label="Liên kết Fanpage Facebook" htmlFor="ws-fb">
            <input
              id="ws-fb"
              className={inputClass}
              maxLength={300}
              value={form.facebook_url}
              onChange={(e) => setField('facebook_url', e.target.value)}
            />
          </Field>
          <Field label="Gian hàng Shopee chính hãng" htmlFor="ws-shopee" className="sm:col-span-2">
            <input
              id="ws-shopee"
              className={inputClass}
              maxLength={300}
              value={form.shopee_url}
              onChange={(e) => setField('shopee_url', e.target.value)}
            />
          </Field>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <Button type="submit" loading={save.isPending}>
          Lưu cấu hình Web
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() =>
            setForm({
              ...form,
              top_banner: defaults.top_banner,
              notice_banner: defaults.notice_banner,
              hotline_primary: defaults.hotline_primary,
              hotline_secondary: defaults.hotline_secondary,
              zalo_url: defaults.zalo_url,
              facebook_url: defaults.facebook_url,
              shopee_url: defaults.shopee_url,
              email: defaults.email,
              working_hours: defaults.working_hours,
              freeship_threshold_vnd: defaults.freeship_threshold_vnd,
              flat_shipping_fee_vnd: defaults.flat_shipping_fee_vnd,
            })
          }
        >
          <RotateCcw size={14} aria-hidden /> Khôi phục mặc định
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Tab 3: Trang & SEO
// ---------------------------------------------------------------------------

interface OverviewData {
  products: { total: number; active: number };
  blog: { published: number; review: number; draft: number; pending_topics: number };
  leads: { total: number; new_count: number };
  vouchers: { active_campaigns: number; unused_codes: number };
  site_config: SiteConfig;
  pages: { path: string; label: string; role: string }[];
  endpoints: { path: string; label: string }[];
}

function PagesSeoTab() {
  const q = useQuery({
    queryKey: ['/website/overview'],
    queryFn: () => apiFetch<OverviewData>('/website/overview'),
  });
  const [checks, setChecks] = useState<Record<string, { ok: boolean; status: number }>>({});
  const [checking, setChecking] = useState(false);

  if (q.isLoading) return <p className="text-sm text-muted">Đang tải…</p>;
  if (q.isError || !q.data) {
    return (
      <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
        {errorMessage(q.error)}
      </p>
    );
  }
  const d = q.data;

  const runHealthCheck = async () => {
    setChecking(true);
    try {
      const results = await Promise.all(
        d.endpoints.map(async (ep) => {
          try {
            const res = await fetch(ep.path, { method: 'GET' });
            return [ep.path, { ok: res.ok, status: res.status }] as const;
          } catch {
            return [ep.path, { ok: false, status: 0 }] as const;
          }
        }),
      );
      setChecks(Object.fromEntries(results));
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs text-muted">Sản phẩm đang bán</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-fg">
            {formatNumber(d.products.active)} / {formatNumber(d.products.total)} SKU
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs text-muted">Cẩm nang đã đăng</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-fg">
            {formatNumber(d.blog.published)} bài
            <span className="ml-2 text-xs font-normal text-muted">({formatNumber(d.blog.pending_topics)} chủ đề chờ)</span>
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs text-muted">Khách liên hệ Web</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-fg">
            {formatNumber(d.leads.new_count)} mới
            <span className="ml-2 text-xs font-normal text-muted">/ {formatNumber(d.leads.total)} tổng</span>
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs text-muted">Ngưỡng Freeship hiện tại</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-fg">
            {formatVnd(d.site_config.freeship_threshold_vnd)}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <section className="min-w-0 rounded-xl border border-line bg-surface p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-fg">
              <Globe size={16} aria-hidden className="text-primary" /> Bản đồ các trang công khai
            </h2>
          </div>
          <ul className="divide-y divide-line text-sm">
            {d.pages.map((p) => (
              <li key={p.path} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-medium text-fg">
                    {p.label} <span className="ml-1 font-mono text-xs text-muted">{p.path}</span>
                  </p>
                  <p className="truncate text-xs text-muted">{p.role}</p>
                </div>
                <a
                  href={p.path}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  Mở <ExternalLink size={12} aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="min-w-0 space-y-3 rounded-xl border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-fg">Kiểm tra SEO, Sitemap & API</h2>
            <Button size="sm" variant="secondary" onClick={() => void runHealthCheck()} loading={checking}>
              <RefreshCw size={14} aria-hidden /> Kiểm tra ngay
            </Button>
          </div>
          <ul className="divide-y divide-line text-sm">
            {d.endpoints.map((ep) => {
              const st = checks[ep.path];
              return (
                <li key={ep.path} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="font-medium text-fg">{ep.label}</p>
                    <p className="font-mono text-xs text-muted">{ep.path}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    {st && (
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-medium ${st.ok ? 'text-success' : 'text-danger'}`}
                      >
                        {st.ok ? <CheckCircle2 size={14} aria-hidden /> : <XCircle size={14} aria-hidden />}
                        HTTP {st.status}
                      </span>
                    )}
                    <a
                      href={ep.path}
                      target="_blank"
                      rel="noopener"
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      Xem <ExternalLink size={12} aria-hidden />
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="rounded-lg bg-subtle px-3 py-2 text-xs leading-relaxed text-muted">
            Lưu ý bàn giao: đổi giá sản phẩm tại mục <b>Sản phẩm</b> hoặc phí vận chuyển tại <b>Hiển thị & Vận chuyển</b> đều đồng bộ trực tiếp ra giỏ hàng, thanh toán và các trang công khai ngay lập tức.
          </p>
        </section>
      </div>
    </div>
  );
}
