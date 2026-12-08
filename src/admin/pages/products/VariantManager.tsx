import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button, buttonClass } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, inputClass } from '../../components/Field';
import { MoneyInput } from '../../components/MoneyInput';
import { useToast } from '../../components/Toast';
import { apiFetch, errorMessage } from '../../lib/api';
import { formatNumber, formatVnd } from '../../lib/format';
import { CORE_UNIT_OPTIONS, UNIT_PRESETS, formatVariantLabel, sortVariants } from '../../../shared/variants';

export interface VariantBaseProduct {
  sku: string;
  name: string;
  slug: string;
  price_vnd: number;
  listed_price_vnd: number;
  wholesale_price_vnd: number | null;
  unit: string;
  category: string;
  brand?: string;
  min_stock: number;
  shelf_label: string;
  is_active: number;
  is_combo: number;
  image_url: string;
  gallery_json: string;
  short_description?: string;
  description: string;
  dwell_time_note?: string;
  prohibited_surfaces?: string;
  safety_notes?: string;
  volume_ml?: number;
  variant_group?: string;
  variant_label?: string;
  stock_qty: number;
}

export interface VariantListRow {
  sku: string;
  name: string;
  slug: string;
  price_vnd: number;
  unit: string;
  volume_ml?: number;
  is_combo: number;
  is_active: number;
  stock_qty: number;
  variant_group?: string;
  variant_label?: string;
}

interface DraftVariantRow {
  id: number;
  sku: string;
  skuDirty: boolean;
  name: string;
  nameDirty: boolean;
  variant_label: string;
  volume_ml: number;
  unit: string;
  price_vnd: number | null;
  listed_price_vnd: number | null;
  error?: string;
}

const SKU_RE = /^[A-Z0-9-]{3,60}$/;

const QUICK_PRESETS: Array<{ label: string; volume_ml: number; unit: string }> = [
  { label: 'Chai 500ml', volume_ml: 500, unit: 'chai' },
  { label: 'Can 1L', volume_ml: 1000, unit: 'can' },
  { label: 'Can 5L', volume_ml: 5000, unit: 'can' },
  { label: 'Can 10L', volume_ml: 10000, unit: 'can' },
  { label: 'Can 20L', volume_ml: 20000, unit: 'can' },
];

export function slugifyText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function suggestVariantGroupCode(sku: string): string {
  const cleaned = sku
    .trim()
    .toUpperCase()
    .replace(/^VK-/, '')
    .replace(/-\d+(?:ML|L)$/i, '')
    .replace(/[^A-Z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || sku.trim().toUpperCase();
}

function volumeSkuSuffix(volumeMl: number, label: string): string {
  if (volumeMl >= 1000 && volumeMl % 1000 === 0) return `${volumeMl / 1000}L`;
  if (volumeMl > 0) return `${volumeMl}ML`;
  const clean = slugifyText(label).toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return clean ? clean.slice(0, 16) : 'VAR';
}

function buildSuggestedSku(baseSku: string, volumeMl: number, label: string, takenSkus: Set<string>): string {
  const prefix = baseSku.trim().toUpperCase().replace(/-\d+(?:ML|L)$/i, '') || baseSku.trim().toUpperCase();
  const baseCandidate = `${prefix}-${volumeSkuSuffix(volumeMl, label)}`.slice(0, 60);
  if (!takenSkus.has(baseCandidate)) return baseCandidate;
  let i = 2;
  while (i < 99) {
    const alt = `${baseCandidate.slice(0, 56)}-V${i}`;
    if (!takenSkus.has(alt)) return alt;
    i += 1;
  }
  return baseCandidate;
}

function buildSuggestedName(baseName: string, label: string): string {
  const trimmedLabel = label.trim();
  const cleanedBase = baseName
    .replace(/\b(can|chai)\s+\d+(?:[.,]\d+)?\s*(ml|l)\b/gi, '')
    .replace(/\b\d+(?:[.,]\d+)?\s*(ml|l)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const stem = cleanedBase || baseName.trim();
  return trimmedLabel ? `${stem} — ${trimmedLabel}` : stem;
}

/** Quản lý các phân loại quy cách cùng dòng & tạo nhanh nhiều SKU biến thể liên kết trong 1 lần. */
export function VariantManager({
  product,
  currentFormGroup,
  allProducts,
  onGroupLinked,
}: {
  product: VariantBaseProduct;
  currentFormGroup: string;
  allProducts: VariantListRow[];
  onGroupLinked: (group: string) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();

  const savedOrSuggestedGroup = (currentFormGroup || product.variant_group || '').trim() || suggestVariantGroupCode(product.sku);
  const [groupCode, setGroupCode] = useState(savedOrSuggestedGroup);
  const [rows, setRows] = useState<DraftVariantRow[]>([]);
  const [nextId, setNextId] = useState(1);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const effectiveGroup = (currentFormGroup || product.variant_group || '').trim();
  const siblingMap = new Map<string, VariantListRow>();
  if (effectiveGroup) {
    siblingMap.set(product.sku, {
      sku: product.sku,
      name: product.name,
      slug: product.slug,
      price_vnd: product.price_vnd,
      unit: product.unit,
      volume_ml: product.volume_ml,
      is_combo: product.is_combo,
      is_active: product.is_active,
      stock_qty: product.stock_qty,
      variant_group: effectiveGroup,
      variant_label: product.variant_label,
    });
    for (const item of allProducts) {
      if ((item.variant_group ?? '').trim() === effectiveGroup) {
        siblingMap.set(item.sku, item);
      }
    }
  }
  const siblings = sortVariants([...siblingMap.values()]);

  const takenSkus = new Set<string>([
    product.sku,
    ...allProducts.map((p) => p.sku.toUpperCase()),
    ...rows.map((r) => r.sku.trim().toUpperCase()).filter(Boolean),
  ]);

  const addDraftRow = (preset?: { label: string; volume_ml: number; unit: string }) => {
    const label = preset?.label ?? '';
    const volumeMl = preset?.volume_ml ?? 0;
    const unit = preset?.unit ?? (volumeMl >= 1000 ? 'can' : product.unit || 'chai');
    const sku = label || volumeMl > 0 ? buildSuggestedSku(product.sku, volumeMl, label, takenSkus) : '';
    const name = label ? buildSuggestedName(product.name, label) : product.name;
    setRows((prev) => [
      ...prev,
      {
        id: nextId,
        sku,
        skuDirty: false,
        name,
        nameDirty: false,
        variant_label: label,
        volume_ml: volumeMl,
        unit,
        price_vnd: product.price_vnd,
        listed_price_vnd: product.listed_price_vnd,
      },
    ]);
    setNextId((n) => n + 1);
  };

  const updateRow = (id: number, patch: Partial<DraftVariantRow>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const next = { ...r, ...patch, error: undefined };
        if ((patch.variant_label !== undefined || patch.volume_ml !== undefined) && !next.skuDirty) {
          const otherTaken = new Set<string>([
            product.sku,
            ...allProducts.map((p) => p.sku.toUpperCase()),
            ...prev.filter((o) => o.id !== id).map((o) => o.sku.trim().toUpperCase()),
          ]);
          if (next.variant_label.trim() || next.volume_ml > 0) {
            next.sku = buildSuggestedSku(product.sku, next.volume_ml, next.variant_label, otherTaken);
          }
        }
        if ((patch.variant_label !== undefined || patch.volume_ml !== undefined) && !next.nameDirty && next.variant_label.trim()) {
          next.name = buildSuggestedName(product.name, next.variant_label);
        }
        if (patch.volume_ml !== undefined && next.volume_ml > 0) {
          next.unit = next.volume_ml >= 1000 ? 'can' : 'chai';
        }
        return next;
      }),
    );
  };

  const trimmedGroup = groupCode.trim();
  const existingSkuSet = new Set(allProducts.map((p) => p.sku.toUpperCase()));
  existingSkuSet.add(product.sku.toUpperCase());

  const draftSkusSeen = new Set<string>();
  const rowErrors = new Map<number, string>();
  for (const r of rows) {
    const skuNorm = r.sku.trim().toUpperCase();
    if (!SKU_RE.test(skuNorm)) {
      rowErrors.set(r.id, 'SKU phải dài 3-60 ký tự (chữ in hoa, số, gạch ngang).');
    } else if (existingSkuSet.has(skuNorm)) {
      rowErrors.set(r.id, `SKU ${skuNorm} đã tồn tại.`);
    } else if (draftSkusSeen.has(skuNorm)) {
      rowErrors.set(r.id, `Trùng SKU ${skuNorm} với dòng khác đang thêm.`);
    } else if (!r.name.trim()) {
      rowErrors.set(r.id, 'Vui lòng nhập tên sản phẩm.');
    } else if (!r.unit.trim()) {
      rowErrors.set(r.id, 'Vui lòng nhập đơn vị tính.');
    } else if (r.price_vnd === null || r.price_vnd < 0 || r.listed_price_vnd === null || r.listed_price_vnd < 0) {
      rowErrors.set(r.id, 'Vui lòng nhập giá bán và giá niêm yết hợp lệ.');
    }
    draftSkusSeen.add(skuNorm);
  }

  const canSubmit = rows.length > 0 && trimmedGroup.length > 0 && rowErrors.size === 0;
  const needsLinkCurrent = (product.variant_group ?? '').trim() !== trimmedGroup;

  const createBatch = useMutation({
    mutationFn: async () => {
      if (needsLinkCurrent) {
        const autoCurrentLabel = (product.variant_label ?? '').trim() || formatVariantLabel(product);
        await apiFetch(`/products/${encodeURIComponent(product.sku)}`, {
          method: 'PUT',
          json: {
            variant_group: trimmedGroup,
            variant_label: autoCurrentLabel,
          },
        });
      }

      const failed: Array<{ id: number; error: string }> = [];
      let createdCount = 0;
      for (const r of rows) {
        const sku = r.sku.trim().toUpperCase();
        const rawSlug = slugifyText(`${r.name}-${r.variant_label || sku}`) || slugifyText(sku);
        const slug = (rawSlug.length > 160 ? rawSlug.slice(0, 160).replace(/-+$/, '') : rawSlug) || slugifyText(sku);
        try {
          await apiFetch('/products', {
            method: 'POST',
            json: {
              sku,
              name: r.name.trim(),
              slug,
              price_vnd: r.price_vnd ?? 0,
              listed_price_vnd: r.listed_price_vnd ?? 0,
              wholesale_price_vnd: product.wholesale_price_vnd ?? null,
              unit: r.unit.trim(),
              category: product.category,
              brand: product.brand || 'VKINNO',
              min_stock: product.min_stock,
              shelf_label: product.shelf_label,
              is_active: 1,
              is_combo: 0,
              image_url: product.image_url,
              gallery_json: product.gallery_json || '[]',
              short_description: product.short_description ?? '',
              description: product.description,
              dwell_time_note: product.dwell_time_note ?? '',
              prohibited_surfaces: product.prohibited_surfaces ?? '',
              safety_notes: product.safety_notes ?? '',
              volume_ml: Math.max(0, Math.trunc(Number(r.volume_ml) || 0)),
              variant_group: trimmedGroup,
              variant_label: r.variant_label.trim(),
            },
          });
          createdCount += 1;
        } catch (err) {
          failed.push({ id: r.id, error: errorMessage(err) });
        }
      }
      return { createdCount, failed };
    },
    onSuccess: ({ createdCount, failed }) => {
      setConfirmOpen(false);
      onGroupLinked(trimmedGroup);
      void qc.invalidateQueries({ queryKey: ['/products'] });
      void qc.invalidateQueries({ queryKey: ['/products', 'detail', product.sku] });
      void qc.invalidateQueries({ queryKey: ['/inventory'] });
      void qc.invalidateQueries({ queryKey: ['product-picker'] });
      if (failed.length === 0) {
        setRows([]);
        toast.success(`Đã tạo ${createdCount} phân loại mới trong nhóm ${trimmedGroup}.`);
      } else {
        const failedMap = new Map(failed.map((f) => [f.id, f.error]));
        setRows((prev) =>
          prev
            .filter((r) => failedMap.has(r.id))
            .map((r) => ({ ...r, error: failedMap.get(r.id) })),
        );
        if (createdCount > 0) {
          toast.info(`Đã tạo ${createdCount} phân loại; ${failed.length} dòng bị lỗi, vui lòng kiểm tra lại.`);
        } else {
          toast.error('Chưa tạo được phân loại nào. Vui lòng kiểm tra lỗi trên từng dòng.');
        }
      }
    },
    onError: (err) => {
      setConfirmOpen(false);
      toast.error(err);
    },
  });

  return (
    <section
      className="space-y-4 rounded-xl border border-line bg-surface p-4"
      aria-label="Phân loại quy cách sản phẩm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-fg">Các phân loại quy cách / dung tích cùng dòng</h2>
          <p className="text-xs text-muted">
            Mỗi dung tích (500ml, 1L, 5L, 20L…) là 1 SKU kho riêng nhưng tự liên kết thành nút chọn ngay trên trang sản phẩm.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {QUICK_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => addDraftRow(preset)}
              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-line bg-subtle px-2.5 py-1 text-xs font-medium text-fg hover:border-brand hover:text-brand"
            >
              <Plus size={13} aria-hidden /> {preset.label}
            </button>
          ))}
          <Button type="button" variant="secondary" size="sm" onClick={() => addDraftRow()}>
            <Plus size={14} aria-hidden /> Dòng tuỳ chỉnh
          </Button>
        </div>
      </div>

      {siblings.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-subtle text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Nhãn hiển thị</th>
                <th className="px-3 py-2 font-medium">SKU</th>
                <th className="px-3 py-2 font-medium">Dung tích</th>
                <th className="px-3 py-2 font-medium text-right">Giá bán lẻ</th>
                <th className="px-3 py-2 font-medium text-right">Tồn kho</th>
                <th className="px-3 py-2 font-medium text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {siblings.map((v) => {
                const isCurrent = v.sku === product.sku;
                return (
                  <tr key={v.sku} className={isCurrent ? 'bg-brand/5' : undefined}>
                    <td className="px-3 py-2 font-medium text-fg">
                      {formatVariantLabel(v)}
                      {isCurrent && (
                        <span className="ml-2 rounded-full bg-brand/15 px-2 py-0.5 text-[11px] font-semibold text-brand">
                          Đang mở
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-muted">{v.sku}</td>
                    <td className="px-3 py-2 text-xs text-muted tabular-nums">
                      {v.volume_ml ? `${formatNumber(v.volume_ml)} ml` : v.unit}
                    </td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums text-fg">{formatVnd(v.price_vnd)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted">
                      {formatNumber(v.stock_qty)} {v.unit}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {v.is_combo !== 1 && (
                          <Link
                            to={`/kho/phieu/moi?type=RECEIPT&sku=${encodeURIComponent(v.sku)}`}
                            className={buttonClass('secondary', 'sm')}
                          >
                            + Nhập kho
                          </Link>
                        )}
                        {!isCurrent && (
                          <Link
                            to={`/san-pham/${encodeURIComponent(v.sku)}`}
                            className={buttonClass('secondary', 'sm')}
                          >
                            Mở sửa
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="rounded-lg bg-subtle px-3 py-2 text-xs text-muted">
          Sản phẩm này chưa liên kết với phân loại nào khác. Bấm nút gợi ý phía trên (+ Chai 500ml, + Can 1L, + Can 20L…) để tạo nhanh hàng loạt quy cách ngay tại đây.
        </p>
      )}

      {rows.length > 0 && (
        <div className="space-y-3 rounded-lg border border-dashed border-brand/40 bg-subtle/30 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Mã nhóm phân loại liên kết *"
              htmlFor="vm-group-code"
              error={!trimmedGroup ? 'Vui lòng nhập mã nhóm.' : undefined}
              hint={
                needsLinkCurrent
                  ? `Khi tạo, hệ thống cũng tự gắn ${product.sku} vào nhóm này.`
                  : 'Các phân loại mới sẽ liên kết trực tiếp với nhóm này.'
              }
            >
              <input
                id="vm-group-code"
                value={groupCode}
                onChange={(e) => setGroupCode(e.target.value)}
                className={inputClass}
              />
            </Field>
          </div>

          <div className="space-y-3">
            {rows.map((r, idx) => {
              const validationErr = r.error || rowErrors.get(r.id);
              return (
                <div key={r.id} className="space-y-2.5 rounded-lg border border-line bg-surface p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-fg">Phân loại mới #{idx + 1}</span>
                    <button
                      type="button"
                      aria-label={`Xoá dòng phân loại #${idx + 1}`}
                      onClick={() => setRows((prev) => prev.filter((x) => x.id !== r.id))}
                      className="text-muted hover:text-danger"
                    >
                      <Trash2 size={15} aria-hidden />
                    </button>
                  </div>

                  {validationErr && (
                    <p role="alert" className="rounded bg-danger/10 px-2.5 py-1.5 text-xs text-danger">
                      {validationErr}
                    </p>
                  )}

                  <div className="grid gap-2.5 sm:grid-cols-4">
                    <Field
                      label="Nhãn phân loại (kèm đơn vị)"
                      htmlFor={`vm-label-${r.id}`}
                      hint="VD: Chai 500ml, Can 10 lít, Túi 1kg"
                    >
                      <input
                        id={`vm-label-${r.id}`}
                        placeholder="VD: Can 10 lít"
                        value={r.variant_label}
                        onChange={(e) => updateRow(r.id, { variant_label: e.target.value })}
                        className={inputClass}
                      />
                    </Field>
                    <Field label="Dung tích (ml)" htmlFor={`vm-vol-${r.id}`}>
                      <input
                        id={`vm-vol-${r.id}`}
                        type="number"
                        min={0}
                        step={1}
                        value={r.volume_ml}
                        onChange={(e) => updateRow(r.id, { volume_ml: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })}
                        className={inputClass}
                      />
                    </Field>
                    <Field label="SKU mới *" htmlFor={`vm-sku-${r.id}`}>
                      <input
                        id={`vm-sku-${r.id}`}
                        placeholder="VD: VK-SOLAR-SHIELD-500ML"
                        value={r.sku}
                        onChange={(e) => updateRow(r.id, { sku: e.target.value.toUpperCase(), skuDirty: true })}
                        className={inputClass}
                      />
                    </Field>
                    <Field label="Đơn vị tính *" htmlFor={`vm-unit-${r.id}`}>
                      <input
                        id={`vm-unit-${r.id}`}
                        list="vk-vm-unit-options"
                        value={r.unit}
                        onChange={(e) => updateRow(r.id, { unit: e.target.value })}
                        className={inputClass}
                      />
                      <div className="mt-1 flex flex-wrap gap-1">
                        {CORE_UNIT_OPTIONS.map((u) => (
                          <button
                            key={u}
                            type="button"
                            onClick={() => updateRow(r.id, { unit: u })}
                            className={`rounded border px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                              r.unit === u
                                ? 'border-brand bg-brand/10 text-brand'
                                : 'border-line bg-subtle text-muted hover:text-fg'
                            }`}
                          >
                            {u}
                          </button>
                        ))}
                      </div>
                    </Field>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-4">
                    <div className="sm:col-span-2">
                      <Field label="Tên sản phẩm hiển thị trên web *" htmlFor={`vm-name-${r.id}`}>
                        <input
                          id={`vm-name-${r.id}`}
                          value={r.name}
                          onChange={(e) => updateRow(r.id, { name: e.target.value, nameDirty: true })}
                          className={inputClass}
                        />
                      </Field>
                    </div>
                    <Field label="Giá bán lẻ *" htmlFor={`vm-price-${r.id}`}>
                      <MoneyInput
                        id={`vm-price-${r.id}`}
                        value={r.price_vnd}
                        onChange={(v) => updateRow(r.id, { price_vnd: v })}
                      />
                    </Field>
                    <Field label="Giá niêm yết *" htmlFor={`vm-listed-${r.id}`}>
                      <MoneyInput
                        id={`vm-listed-${r.id}`}
                        value={r.listed_price_vnd}
                        onChange={(v) => updateRow(r.id, { listed_price_vnd: v })}
                      />
                    </Field>
                  </div>
                </div>
              );
            })}
          </div>

          <datalist id="vk-vm-unit-options">
            {UNIT_PRESETS.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={createBatch.isPending}
              onClick={() => setRows([])}
            >
              Huỷ danh sách
            </Button>
            <Button
              type="button"
              disabled={!canSubmit || createBatch.isPending}
              loading={createBatch.isPending}
              onClick={() => setConfirmOpen(true)}
            >
              Tạo {rows.length} phân loại mới
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title={`Tạo ${rows.length} phân loại quy cách?`}
        confirmLabel="Xác nhận tạo"
        busy={createBatch.isPending}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => createBatch.mutate()}
        message={
          <div className="space-y-2 text-sm">
            <p>
              Các SKU mới sẽ thuộc nhóm <strong>{trimmedGroup}</strong> và tự động hiển thị nút chuyển đổi quy cách trên trang chi tiết sản phẩm:
            </p>
            <ul className="list-disc space-y-1 pl-4 text-xs">
              {rows.map((r) => (
                <li key={r.id}>
                  <strong>{r.variant_label.trim() || `${r.volume_ml}ml`}</strong> — <code>{r.sku.trim().toUpperCase()}</code> ({formatVnd(r.price_vnd ?? 0)})
                </li>
              ))}
            </ul>
            {needsLinkCurrent && (
              <p className="text-xs text-muted">
                Sản phẩm đang mở (<strong>{product.sku}</strong>) cũng sẽ được cập nhật vào nhóm <strong>{trimmedGroup}</strong>.
              </p>
            )}
          </div>
        }
      />
    </section>
  );
}
