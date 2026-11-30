import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Lock,
  PauseCircle,
  Pencil,
  PlayCircle,
  Sparkles,
  Unlock,
  Upload,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button } from '../components/Button';
import { DataTable, listProps, type Column } from '../components/DataTable';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Field, inputClass } from '../components/Field';
import { FormDialog } from '../components/FormDialog';
import { PageHeader } from '../components/PageHeader';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/Toast';
import { apiFetch, errorMessage } from '../lib/api';
import { formatDate, formatNumber, formatVnd } from '../lib/format';
import { useListQuery } from '../lib/queries';
import {
  detectCodeColumn,
  extractCodesFromRows,
  parseRawCodesText,
  pickDefaultSheetIndex,
  type DetectedColumnOption,
} from '../lib/voucherImport';
import { CampaignFormFields, type CampaignFormState, type VoucherCampaignRow } from './Vouchers';

interface VoucherCodeRow {
  id: number;
  campaign_id: number;
  code: string;
  status: 'UNUSED' | 'USED' | 'DISABLED';
  used_count: number;
  used_order_code: string | null;
  used_by_phone: string | null;
  used_at: string | null;
  created_at: string;
}

interface ParsedExcelSheet {
  name: string;
  rows: unknown[][];
}

export function VoucherCampaignDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();

  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState<CampaignFormState | null>(null);
  const [confirmToggleCamp, setConfirmToggleCamp] = useState(false);
  const [confirmToggleCode, setConfirmToggleCode] = useState<VoucherCodeRow | null>(null);

  const [genOpen, setGenOpen] = useState(false);
  const [genCount, setGenCount] = useState(2000);
  const [genPrefix, setGenPrefix] = useState('');
  const [genLength, setGenLength] = useState(8);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [excelSheets, setExcelSheets] = useState<ParsedExcelSheet[] | null>(null);
  const [excelSheetIdx, setExcelSheetIdx] = useState(0);
  const [excelColIdx, setExcelColIdx] = useState(0);
  const [excelHasHeader, setExcelHasHeader] = useState(false);
  const [excelColumns, setExcelColumns] = useState<DetectedColumnOption[]>([]);
  const [importResult, setImportResult] = useState<{
    imported: number;
    duplicates: number;
    invalid: number;
  } | null>(null);

  const campQuery = useQuery({
    queryKey: [`/vouchers/campaigns/${id}`],
    queryFn: () => apiFetch<VoucherCampaignRow>(`/vouchers/campaigns/${id}`),
    enabled: !!id,
  });

  const codesQuery = useListQuery<VoucherCodeRow>(`/vouchers/campaigns/${id}/codes`, {
    q,
    status,
    page,
    page_size: 50,
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: [`/vouchers/campaigns/${id}`] });
    void qc.invalidateQueries({ queryKey: [`/vouchers/campaigns/${id}/codes`] });
    void qc.invalidateQueries({ queryKey: ['/vouchers/campaigns'] });
  };

  const toggleCampMut = useMutation({
    mutationFn: () => apiFetch<{ is_active: number }>(`/vouchers/campaigns/${id}/toggle`, { method: 'POST' }),
    onSuccess: (r) => {
      setConfirmToggleCamp(false);
      toast.success(r.is_active === 1 ? 'Đã kích hoạt lại chiến dịch' : 'Đã tạm ngưng chiến dịch');
      refresh();
    },
    onError: (e) => {
      setConfirmToggleCamp(false);
      toast.error(errorMessage(e));
    },
  });

  const updateMut = useMutation({
    mutationFn: (f: CampaignFormState) =>
      apiFetch(`/vouchers/campaigns/${id}`, {
        method: 'PUT',
        json: {
          ...f,
          starts_at: f.starts_at || null,
          expires_at: f.expires_at || null,
          free_shipping: f.free_shipping ? 1 : 0,
          exclude_combo: f.exclude_combo ? 1 : 0,
          is_active: campQuery.data?.is_active ?? 1,
        },
      }),
    onSuccess: () => {
      toast.success('Đã cập nhật thông tin chiến dịch');
      setEditing(false);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const genMut = useMutation({
    mutationFn: () =>
      apiFetch<{ generated: number; codes: string[] }>(`/vouchers/campaigns/${id}/generate`, {
        method: 'POST',
        json: { count: genCount, prefix: genPrefix, length: genLength },
      }),
    onSuccess: (res) => {
      toast.success(`Đã sinh thành công ${formatNumber(res.generated)} mã E-Voucher`);
      setGenOpen(false);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const importMut = useMutation({
    mutationFn: async (codes: string[]) => {
      let totalImported = 0;
      let totalDup = 0;
      let totalInvalid = 0;
      for (let i = 0; i < codes.length; i += 2500) {
        const chunk = codes.slice(i, i + 2500);
        const r = await apiFetch<{ imported: number; duplicates: number; invalid: number }>(
          `/vouchers/campaigns/${id}/import`,
          { method: 'POST', json: { codes: chunk } },
        );
        totalImported += r.imported;
        totalDup += r.duplicates;
        totalInvalid += r.invalid;
      }
      return { imported: totalImported, duplicates: totalDup, invalid: totalInvalid };
    },
    onSuccess: (res) => {
      setImportResult(res);
      toast.success(`Đã nhập ${formatNumber(res.imported)} mã mới (trùng: ${res.duplicates}, lỗi: ${res.invalid})`);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const toggleCodeMut = useMutation({
    mutationFn: (codeId: number) => apiFetch(`/vouchers/codes/${codeId}/toggle`, { method: 'POST' }),
    onSuccess: () => {
      setConfirmToggleCode(null);
      toast.success('Đã cập nhật trạng thái mã');
      refresh();
    },
    onError: (e) => {
      setConfirmToggleCode(null);
      toast.error(errorMessage(e));
    },
  });

  const applyExcelSelection = (sheets: ParsedExcelSheet[], sheetIdx: number, forcedColIdx?: number) => {
    const sheet = sheets[sheetIdx];
    if (!sheet) return;
    const detected = detectCodeColumn(sheet.rows);
    const colIdx = forcedColIdx ?? detected.colIndex;
    const codes = extractCodesFromRows(sheet.rows, colIdx, detected.hasHeader);
    setExcelSheetIdx(sheetIdx);
    setExcelColIdx(colIdx);
    setExcelHasHeader(detected.hasHeader);
    setExcelColumns(detected.columns);
    setImportResult(null);
    setImportText(codes.join('\n'));
  };

  const handleFileUpload = async (file: File) => {
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        const XLSX = await import('xlsx');
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const sheets: ParsedExcelSheet[] = wb.SheetNames.map((name) => ({
          name,
          rows: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1 }),
        }));
        setExcelSheets(sheets);
        const hint = `${campQuery.data?.name || ''} ${campQuery.data?.code_prefix || ''}`;
        const defaultIdx = pickDefaultSheetIndex(wb.SheetNames, hint);
        applyExcelSelection(sheets, defaultIdx);
      } else {
        setExcelSheets(null);
        setExcelColumns([]);
        setImportResult(null);
        const text = await file.text();
        setImportText(parseRawCodesText(text).join('\n'));
      }
    } catch {
      toast.error('Không đọc được tệp, vui lòng kiểm tra lại định dạng CSV/Excel/TXT.');
    }
  };

  const c = campQuery.data;

  const COLUMNS: Column<VoucherCodeRow>[] = [
    {
      key: 'code',
      header: 'Mã E-Voucher',
      cell: (r) => <span className="font-mono text-sm font-bold text-fg select-all">{r.code}</span>,
    },
    {
      key: 'status',
      header: 'Trạng thái',
      cell: (r) => <StatusBadge kind="voucher" value={r.status} />,
    },
    {
      key: 'used_count',
      header: 'Số lượt',
      align: 'right',
      cell: (r) => <span className="tabular-nums">{r.used_count}</span>,
    },
    {
      key: 'used_order_code',
      header: 'Đơn hàng áp dụng',
      cell: (r) =>
        r.used_order_code ? (
          <span className="font-medium text-primary">{r.used_order_code}</span>
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      key: 'used_by_phone',
      header: 'SĐT khách',
      cell: (r) => r.used_by_phone || <span className="text-muted">—</span>,
    },
    {
      key: 'used_at',
      header: 'Thời điểm dùng',
      cell: (r) => <span className="text-xs text-muted">{formatDate(r.used_at)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      cell: (r) =>
        r.status !== 'USED' ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              setConfirmToggleCode(r);
            }}
            disabled={toggleCodeMut.isPending}
          >
            {r.status === 'DISABLED' ? (
              <>
                <Unlock size={14} aria-hidden /> Mở lại
              </>
            ) : (
              <>
                <Lock size={14} aria-hidden /> Khoá mã
              </>
            )}
          </Button>
        ) : null,
    },
  ];

  if (campQuery.isLoading) {
    return <p className="py-12 text-center text-sm text-muted">Đang tải thông tin chiến dịch…</p>;
  }
  if (!c) {
    return (
      <div className="py-12 text-center">
        <p className="text-sm text-danger">Không tìm thấy chiến dịch khuyến mãi.</p>
        <Link to="/khuyen-mai" className="mt-3 inline-block text-sm text-primary underline">
          Quay lại danh sách
        </Link>
      </div>
    );
  }

  return (
    <>
      <div className="mb-3">
        <Link to="/khuyen-mai" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
          <ArrowLeft size={16} aria-hidden /> Danh sách chiến dịch
        </Link>
      </div>

      <PageHeader
        title={c.name}
        description={`${c.partner_name ? `Đối tác: ${c.partner_name} · ` : ''}${
          c.discount_type === 'PERCENT' ? `Giảm ${c.discount_value}%` : `Giảm ${formatVnd(c.discount_value)}`
        }${c.free_shipping === 1 ? ' + Miễn phí vận chuyển' : ''}${c.min_order_vnd > 0 ? ` · Đơn từ ${formatVnd(c.min_order_vnd)}` : ''}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setEditForm({
                  name: c.name,
                  partner_name: c.partner_name,
                  code_prefix: c.code_prefix,
                  discount_type: c.discount_type,
                  discount_value: c.discount_value,
                  max_discount_vnd: c.max_discount_vnd,
                  min_order_vnd: c.min_order_vnd,
                  free_shipping: c.free_shipping === 1,
                  exclude_combo: c.exclude_combo === 1,
                  max_uses_per_code: c.max_uses_per_code,
                  starts_at: c.starts_at ?? '',
                  expires_at: c.expires_at ?? '',
                  note: c.note,
                });
                setEditing(true);
              }}
            >
              <Pencil size={15} aria-hidden /> Sửa cấu hình
            </Button>
            <Button
              variant={c.is_active === 1 ? 'secondary' : 'primary'}
              onClick={() => setConfirmToggleCamp(true)}
              disabled={toggleCampMut.isPending}
            >
              {c.is_active === 1 ? (
                <>
                  <PauseCircle size={15} aria-hidden /> Tạm ngưng
                </>
              ) : (
                <>
                  <PlayCircle size={15} aria-hidden /> Kích hoạt lại
                </>
              )}
            </Button>
          </div>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs text-muted">Tổng mã phát hành</p>
          <p className="mt-1 text-2xl font-bold text-fg tabular-nums">{formatNumber(c.total_codes)}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs text-muted">Mã chưa sử dụng</p>
          <p className="mt-1 text-2xl font-bold text-primary tabular-nums">{formatNumber(c.unused_codes)}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs text-muted">Đã sử dụng (đơn hàng)</p>
          <p className="mt-1 text-2xl font-bold text-emerald-600 tabular-nums">{formatNumber(c.used_codes)}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs text-muted">Doanh thu mang lại</p>
          <p className="mt-1 text-2xl font-bold text-fg tabular-nums">{formatVnd(c.revenue_vnd)}</p>
        </div>
      </div>

      <DataTable
        columns={COLUMNS}
        {...listProps(codesQuery.data)}
        page={page}
        loading={codesQuery.isFetching}
        onPageChange={setPage}
        search={{
          value: q,
          placeholder: 'Tìm mã E-Voucher, mã đơn VK... hoặc SĐT',
          onChange: (v) => {
            setQ(v);
            setPage(1);
          },
        }}
        filters={
          <select
            aria-label="Trạng thái mã"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className={`${inputClass} sm:w-40`}
          >
            <option value="">Mọi trạng thái</option>
            <option value="UNUSED">Chưa dùng</option>
            <option value="USED">Đã dùng</option>
            <option value="DISABLED">Đã khoá</option>
          </select>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setImportText('');
                setExcelSheets(null);
                setExcelColumns([]);
                setImportResult(null);
                setImportOpen(true);
              }}
            >
              <Upload size={15} aria-hidden /> Nhập mã (CSV/Excel)
            </Button>
            <Button
              onClick={() => {
                setGenPrefix(c.code_prefix || 'BTK');
                setGenCount(2000);
                setGenOpen(true);
              }}
            >
              <Sparkles size={15} aria-hidden /> Sinh mã tự động
            </Button>
            <a
              href={`/api/admin/vouchers/campaigns/${id}/export${status ? `?status=${status}` : ''}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-fg hover:bg-subtle"
            >
              <Download size={15} aria-hidden /> Xuất CSV
            </a>
          </div>
        }
        empty="Chưa có mã nào trong chiến dịch này. Bấm 'Sinh mã tự động' hoặc 'Nhập mã' để thêm 2.000 mã."
      />

      {editForm && (
        <FormDialog
          open={editing}
          title="Sửa cấu hình chiến dịch"
          size="lg"
          submitLabel="Lưu thay đổi"
          submitting={updateMut.isPending}
          onClose={() => setEditing(false)}
          onSubmit={() => updateMut.mutate(editForm)}
        >
          <CampaignFormFields form={editForm} onChange={setEditForm} errors={{}} />
        </FormDialog>
      )}

      <FormDialog
        open={genOpen}
        title="Sinh hàng loạt mã E-Voucher duy nhất"
        submitLabel="Sinh mã ngay"
        submitting={genMut.isPending}
        onClose={() => setGenOpen(false)}
        onSubmit={() => genMut.mutate()}
      >
        <p className="text-sm text-muted">
          Hệ thống tự sinh mã ngẫu nhiên chống đoán và tự kiểm tra không trùng với bất kỳ mã nào đang có.
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Số lượng mã (tối đa 5.000)">
            <input
              type="number"
              min={1}
              max={5000}
              className={inputClass}
              value={genCount}
              onChange={(e) => setGenCount(Math.min(5000, Math.max(1, Number(e.target.value) || 1)))}
            />
          </Field>
          <Field label="Tiền tố (Prefix)">
            <input
              className={`${inputClass} uppercase`}
              value={genPrefix}
              onChange={(e) => setGenPrefix(e.target.value.toUpperCase())}
              placeholder="VD: BTK"
            />
          </Field>
          <Field label="Độ dài phần ngẫu nhiên">
            <input
              type="number"
              min={5}
              max={16}
              className={inputClass}
              value={genLength}
              onChange={(e) => setGenLength(Math.min(16, Math.max(5, Number(e.target.value) || 8)))}
            />
          </Field>
        </div>
        <div className="rounded-lg bg-subtle p-3 text-xs text-muted">
          Ví dụ định dạng mã sẽ sinh: <strong className="font-mono text-fg">{genPrefix ? `${genPrefix}-` : ''}K8M3P9X2</strong>
        </div>
      </FormDialog>

      <FormDialog
        open={importOpen}
        title="Nhập danh sách mã từ file / đối tác (bTaskee)"
        size="lg"
        submitLabel="Nạp mã vào hệ thống"
        submitting={importMut.isPending}
        onClose={() => setImportOpen(false)}
        onSubmit={() => {
          const codes = parseRawCodesText(importText);
          if (codes.length === 0) {
            toast.error('Vui lòng tải file hoặc dán danh sách mã vào ô bên dưới.');
            return;
          }
          importMut.mutate(codes);
        }}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-line p-3">
            <span className="text-xs text-muted">Chọn file Excel (.xlsx), CSV hoặc TXT (tự nhận diện cột Mã):</span>
            <input
              type="file"
              accept=".csv,.txt,.xlsx,.xls"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileUpload(file);
                e.target.value = '';
              }}
              className="text-xs text-fg file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-primary-fg"
            />
          </div>

          {excelSheets && excelSheets.length > 0 && (
            <div className="grid gap-3 rounded-lg border border-line bg-subtle p-3 sm:grid-cols-2">
              {excelSheets.length > 1 && (
                <Field label="Chọn Sheet trong file Excel">
                  <select
                    aria-label="Chọn Sheet trong file Excel"
                    className={inputClass}
                    value={excelSheetIdx}
                    onChange={(e) => applyExcelSelection(excelSheets, Number(e.target.value))}
                  >
                    {excelSheets.map((s, idx) => (
                      <option key={s.name} value={idx}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {excelColumns.length > 0 && (
                <Field label={`Cột chứa mã${excelHasHeader ? ' (tự bỏ dòng tiêu đề)' : ''}`}>
                  <select
                    aria-label="Cột chứa mã"
                    className={inputClass}
                    value={excelColIdx}
                    onChange={(e) => applyExcelSelection(excelSheets, excelSheetIdx, Number(e.target.value))}
                  >
                    {excelColumns.map((col) => (
                      <option key={col.index} value={col.index}>
                        {col.label}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </div>
          )}

          <Field
            label={`Hoặc dán trực tiếp danh sách mã (${importText.trim() ? `${formatNumber(parseRawCodesText(importText).length)} mã đã nhận diện` : 'mỗi mã một dòng hoặc ngăn cách dấu phẩy'})`}
          >
            <textarea
              rows={8}
              className={`${inputClass} h-auto py-2 font-mono text-xs uppercase`}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={'BTK00001\nBTK00002\nBTK00003'}
            />
          </Field>

          {importResult && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
              <CheckCircle2 size={16} aria-hidden />
              <span>
                Đã nạp thành công <strong>{formatNumber(importResult.imported)}</strong> mã mới (bỏ qua trùng:{' '}
                {importResult.duplicates}, không hợp lệ: {importResult.invalid}).
              </span>
            </div>
          )}
        </div>
      </FormDialog>

      <ConfirmDialog
        open={confirmToggleCamp}
        title={c.is_active === 1 ? 'Tạm ngưng chiến dịch?' : 'Kích hoạt lại chiến dịch?'}
        message={
          c.is_active === 1
            ? `Chiến dịch "${c.name}" sẽ tạm ngừng áp dụng trên website cho tất cả các mã chưa dùng.`
            : `Chiến dịch "${c.name}" sẽ được mở hoạt động trở lại nếu đang trong thời gian hiệu lực.`
        }
        confirmLabel={c.is_active === 1 ? 'Tạm ngưng' : 'Kích hoạt lại'}
        danger={c.is_active === 1}
        busy={toggleCampMut.isPending}
        onConfirm={() => toggleCampMut.mutate()}
        onCancel={() => setConfirmToggleCamp(false)}
      />

      <ConfirmDialog
        open={Boolean(confirmToggleCode)}
        title={confirmToggleCode?.status === 'DISABLED' ? 'Mở lại mã ưu đãi?' : 'Khoá mã ưu đãi?'}
        message={
          confirmToggleCode?.status === 'DISABLED'
            ? `Mã "${confirmToggleCode.code}" sẽ được phép sử dụng lại khi đặt hàng.`
            : `Khoá mã "${confirmToggleCode?.code}" — khách sẽ không áp dụng được mã này nữa.`
        }
        confirmLabel={confirmToggleCode?.status === 'DISABLED' ? 'Mở lại' : 'Khoá mã'}
        danger={confirmToggleCode?.status !== 'DISABLED'}
        busy={toggleCodeMut.isPending}
        onConfirm={() => confirmToggleCode && toggleCodeMut.mutate(confirmToggleCode.id)}
        onCancel={() => setConfirmToggleCode(null)}
      />
    </>
  );
}
