import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, PauseCircle, Plus, Sparkles, Ticket } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../components/Button';
import { DataTable, type Column } from '../components/DataTable';
import { Field, inputClass } from '../components/Field';
import { FormDialog } from '../components/FormDialog';
import { MoneyInput } from '../components/MoneyInput';
import { PageHeader } from '../components/PageHeader';
import { useToast } from '../components/Toast';
import { apiFetch, errorMessage } from '../lib/api';
import { formatDate, formatNumber, formatVnd } from '../lib/format';

export interface VoucherCampaignRow {
  id: number;
  name: string;
  partner_name: string;
  code_prefix: string;
  discount_type: 'PERCENT' | 'FIXED';
  discount_value: number;
  max_discount_vnd: number | null;
  min_order_vnd: number;
  free_shipping: number;
  exclude_combo: number;
  allowed_skus_json: string;
  max_uses_per_code: number;
  starts_at: string | null;
  expires_at: string | null;
  is_active: number;
  note: string;
  total_codes: number;
  unused_codes: number;
  used_codes: number;
  disabled_codes: number;
  revenue_vnd: number;
  created_at: string;
}

export interface CampaignFormState {
  name: string;
  partner_name: string;
  code_prefix: string;
  discount_type: 'PERCENT' | 'FIXED';
  discount_value: number;
  max_discount_vnd: number | null;
  min_order_vnd: number;
  free_shipping: boolean;
  exclude_combo: boolean;
  max_uses_per_code: number;
  starts_at: string;
  expires_at: string;
  note: string;
}

export const EMPTY_CAMPAIGN_FORM: CampaignFormState = {
  name: '',
  partner_name: '',
  code_prefix: '',
  discount_type: 'PERCENT',
  discount_value: 10,
  max_discount_vnd: null,
  min_order_vnd: 0,
  free_shipping: false,
  exclude_combo: false,
  max_uses_per_code: 1,
  starts_at: '',
  expires_at: '',
  note: '',
};

const COLUMNS: Column<VoucherCampaignRow>[] = [
  {
    key: 'name',
    header: 'Chiến dịch',
    cell: (c) => (
      <div className="min-w-0">
        <p className="font-medium text-fg">{c.name}</p>
        <p className="mt-0.5 text-xs text-muted">
          {c.partner_name ? `Đối tác: ${c.partner_name}` : 'Chiến dịch nội bộ'}
          {c.code_prefix ? ` · Tiền tố: ${c.code_prefix}` : ''}
        </p>
      </div>
    ),
  },
  {
    key: 'discount',
    header: 'Ưu đãi',
    cell: (c) => (
      <div className="text-xs">
        <p className="font-semibold text-primary">
          {c.discount_type === 'PERCENT' ? `Giảm ${c.discount_value}%` : `Giảm ${formatVnd(c.discount_value)}`}
          {c.free_shipping === 1 && ' + Freeship'}
        </p>
        <p className="text-muted">
          {c.min_order_vnd > 0 ? `Đơn từ ${formatVnd(c.min_order_vnd)}` : 'Mọi đơn'}
          {c.max_uses_per_code === 1 ? ' · Mã dùng 1 lần' : ` · Tối đa ${formatNumber(c.max_uses_per_code)} lượt/mã`}
        </p>
      </div>
    ),
  },
  {
    key: 'codes',
    header: 'Số mã',
    align: 'right',
    cell: (c) => (
      <div className="text-xs tabular-nums">
        <p className="font-semibold text-fg">
          {formatNumber(c.used_codes)} / {formatNumber(c.total_codes)} đã dùng
        </p>
        <p className="text-muted">Còn {formatNumber(c.unused_codes)} mã</p>
      </div>
    ),
  },
  {
    key: 'revenue_vnd',
    header: 'Doanh thu đơn',
    align: 'right',
    cell: (c) => <span className="font-medium tabular-nums">{formatVnd(c.revenue_vnd)}</span>,
  },
  {
    key: 'status',
    header: 'Trạng thái',
    cell: (c) =>
      c.is_active === 1 ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200 ring-inset dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900">
          <CheckCircle2 size={12} aria-hidden /> Đang chạy
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-200 ring-inset dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700">
          <PauseCircle size={12} aria-hidden /> Tạm ngưng
        </span>
      ),
  },
  {
    key: 'expires_at',
    header: 'Hạn dùng',
    cell: (c) => <span className="text-xs text-muted">{c.expires_at ? formatDate(c.expires_at, { time: false }) : 'Không giới hạn'}</span>,
  },
];

export function CampaignFormFields({
  form,
  onChange,
  errors,
}: {
  form: CampaignFormState;
  onChange: (next: CampaignFormState) => void;
  errors: Record<string, string>;
}) {
  const set = <K extends keyof CampaignFormState>(k: K, v: CampaignFormState[K]) => onChange({ ...form, [k]: v });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Tên chiến dịch *" error={errors.name}>
          <input
            className={inputClass}
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            placeholder="VD: Làm sạch cùng VKINNO (bTaskee)"
          />
        </Field>
        <Field label="Đối tác / Nguồn" error={errors.partner_name}>
          <input
            className={inputClass}
            value={form.partner_name}
            onChange={(e) => set('partner_name', e.target.value)}
            placeholder="VD: bTaskee, Zalo OA..."
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Loại giảm giá" error={errors.discount_type}>
          <select
            className={inputClass}
            value={form.discount_type}
            onChange={(e) => set('discount_type', e.target.value as 'PERCENT' | 'FIXED')}
          >
            <option value="PERCENT">Theo phần trăm (%)</option>
            <option value="FIXED">Số tiền cố định (₫)</option>
          </select>
        </Field>
        <Field label={form.discount_type === 'PERCENT' ? 'Mức giảm (%)' : 'Mức giảm (₫)'} error={errors.discount_value}>
          {form.discount_type === 'PERCENT' ? (
            <input
              type="number"
              min={0}
              max={100}
              className={inputClass}
              value={form.discount_value}
              onChange={(e) => set('discount_value', Number(e.target.value) || 0)}
            />
          ) : (
            <MoneyInput value={form.discount_value} onChange={(v) => set('discount_value', v ?? 0)} />
          )}
        </Field>
        <Field label="Giảm tối đa (₫, tuỳ chọn)" error={errors.max_discount_vnd}>
          <MoneyInput
            value={form.max_discount_vnd}
            onChange={(v) => set('max_discount_vnd', v)}
            placeholder="Để trống = không giới hạn"
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Đơn tối thiểu (₫)" error={errors.min_order_vnd}>
          <MoneyInput value={form.min_order_vnd} onChange={(v) => set('min_order_vnd', v ?? 0)} />
        </Field>
        <Field label="Tiền tố sinh mã (tuỳ chọn)" error={errors.code_prefix}>
          <input
            className={`${inputClass} uppercase`}
            value={form.code_prefix}
            onChange={(e) => set('code_prefix', e.target.value.toUpperCase())}
            placeholder="VD: BTK"
          />
        </Field>
        <Field label="Số lượt dùng mỗi mã" error={errors.max_uses_per_code}>
          <input
            type="number"
            min={1}
            className={inputClass}
            value={form.max_uses_per_code}
            onChange={(e) => set('max_uses_per_code', Math.max(1, Number(e.target.value) || 1))}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Ngày bắt đầu (tuỳ chọn)" error={errors.starts_at}>
          <input
            type="date"
            className={inputClass}
            value={form.starts_at}
            onChange={(e) => set('starts_at', e.target.value)}
          />
        </Field>
        <Field label="Ngày kết thúc (tuỳ chọn)" error={errors.expires_at}>
          <input
            type="date"
            className={inputClass}
            value={form.expires_at}
            onChange={(e) => set('expires_at', e.target.value)}
          />
        </Field>
      </div>

      <div className="flex flex-wrap gap-6 rounded-lg border border-line bg-subtle/50 p-3">
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-fg">
          <input
            type="checkbox"
            checked={form.free_shipping}
            onChange={(e) => set('free_shipping', e.target.checked)}
            className="size-4 accent-primary"
          />
          <span>Miễn phí vận chuyển (Freeship 0đ)</span>
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-fg">
          <input
            type="checkbox"
            checked={form.exclude_combo}
            onChange={(e) => set('exclude_combo', e.target.checked)}
            className="size-4 accent-primary"
          />
          <span>Không áp dụng cho sản phẩm Combo</span>
        </label>
      </div>

      <Field label="Ghi chú nội bộ" error={errors.note}>
        <input
          className={inputClass}
          value={form.note}
          onChange={(e) => set('note', e.target.value)}
          placeholder="Ghi chú hợp đồng hoặc phạm vi áp dụng..."
        />
      </Field>
    </div>
  );
}

/** Danh sách chiến dịch khuyến mãi & E-Voucher (unique codes). */
export function Vouchers() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<CampaignFormState>(EMPTY_CAMPAIGN_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const query = useQuery({
    queryKey: ['/vouchers/campaigns'],
    queryFn: () => apiFetch<{ items: VoucherCampaignRow[] }>('/vouchers/campaigns'),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch<{ id: number }>('/vouchers/campaigns', {
        method: 'POST',
        json: {
          ...form,
          starts_at: form.starts_at || null,
          expires_at: form.expires_at || null,
          free_shipping: form.free_shipping ? 1 : 0,
          exclude_combo: form.exclude_combo ? 1 : 0,
        },
      }),
    onSuccess: (res) => {
      toast.success('Đã tạo chiến dịch khuyến mãi mới');
      setCreating(false);
      setForm(EMPTY_CAMPAIGN_FORM);
      setErrors({});
      void qc.invalidateQueries({ queryKey: ['/vouchers/campaigns'] });
      navigate(`/khuyen-mai/${res.id}`);
    },
    onError: (e) => {
      toast.error(errorMessage(e));
    },
  });

  const applyBtaskeePreset = () => {
    setForm({
      name: 'Làm sạch cùng VKINNO — bTaskee E-Voucher 40%',
      partner_name: 'bTaskee',
      code_prefix: 'BTK',
      discount_type: 'PERCENT',
      discount_value: 40,
      max_discount_vnd: null,
      min_order_vnd: 0,
      free_shipping: true,
      exclude_combo: false,
      max_uses_per_code: 1,
      starts_at: '',
      expires_at: '',
      note: 'Chiến dịch 2.000 mã E-Voucher dùng 1 lần cho khách hàng bTaskee (giảm 40% + Freeship).',
    });
  };

  const items: VoucherCampaignRow[] = query.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Khuyến mãi & E-Voucher"
        description="Quản lý chiến dịch giảm giá, sinh 2.000+ mã duy nhất dùng 1 lần hoặc nhập file từ đối tác (bTaskee)."
        actions={
          <Button
            onClick={() => {
              setForm(EMPTY_CAMPAIGN_FORM);
              setErrors({});
              setCreating(true);
            }}
          >
            <Plus size={16} aria-hidden />
            Tạo chiến dịch
          </Button>
        }
      />

      <DataTable<VoucherCampaignRow>
        columns={COLUMNS}
        rows={items}
        total={items.length}
        page={1}
        pageSize={100}
        loading={query.isFetching}
        onPageChange={() => {}}
        onRowClick={(c) => navigate(`/khuyen-mai/${c.id}`)}
        empty="Chưa có chiến dịch khuyến mãi nào"
      />

      <FormDialog
        open={creating}
        title={
          <span className="flex items-center gap-2">
            <Ticket size={18} className="text-primary" aria-hidden />
            Tạo chiến dịch E-Voucher
          </span>
        }
        size="lg"
        submitLabel="Tạo chiến dịch"
        submitting={createMut.isPending}
        onClose={() => setCreating(false)}
        onSubmit={() => {
          if (!form.name.trim()) {
            setErrors({ name: 'Vui lòng nhập tên chiến dịch' });
            return;
          }
          setErrors({});
          createMut.mutate();
        }}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2">
          <span className="text-xs font-medium text-fg">Thiết lập nhanh theo hợp tác bTaskee?</span>
          <Button type="button" variant="secondary" size="sm" onClick={applyBtaskeePreset}>
            <Sparkles size={14} aria-hidden />
            Điền mẫu bTaskee (-40% + Freeship)
          </Button>
        </div>
        <CampaignFormFields form={form} onChange={setForm} errors={errors} />
      </FormDialog>
    </>
  );
}
