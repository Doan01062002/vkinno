import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { ExternalLink } from 'lucide-react';
import { Button, buttonClass } from '../components/Button';
import { Field, inputClass } from '../components/Field';
import { MoneyInput } from '../components/MoneyInput';
import { PageHeader } from '../components/PageHeader';
import { useToast } from '../components/Toast';
import { ApiClientError, apiFetch, fieldErrors } from '../lib/api';
import { useMe } from '../lib/auth';
import { formatNumber, formatVnd } from '../lib/format';
import { CORE_UNIT_OPTIONS, UNIT_PRESETS, formatVariantLabel } from '../../shared/variants';
import { BomEditor, type BomRow } from './products/BomEditor';
import { ImageUploader } from './products/ImageUploader';
import { VariantManager, type VariantListRow } from './products/VariantManager';

const CATEGORY_PRESETS = [
  'Tẩy Rửa Gia Đình & Pin Mặt Trời',
  'Chăm Sóc Kính & Ô Tô',
  'Dụng Cụ & Bình Xịt PET',
];

interface ProductDetail {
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
  seo_title?: string;
  meta_description?: string;
  batch_code: string;
  expiry_date: string;
  stock_qty: number;
  reserved_qty: number;
  available: number;
  /** Chỉ có khi người xem là ADMIN hoặc có quyền costs.view. */
  cost_avg_vnd?: number;
  bom: BomRow[];
}

interface FormValues {
  sku: string;
  name: string;
  slug: string;
  price_vnd: number | null;
  listed_price_vnd: number | null;
  wholesale_price_vnd: number | null;
  unit: string;
  category: string;
  brand: string;
  min_stock: number;
  shelf_label: string;
  is_active: boolean;
  is_combo: boolean;
  image_url: string;
  gallery: string;
  short_description: string;
  description: string;
  dwell_time_note: string;
  prohibited_surfaces: string;
  safety_notes: string;
  volume_ml: number;
  variant_group: string;
  variant_label: string;
  seo_title: string;
  meta_description: string;
  batch_code: string;
  expiry_date: string;
}

const EMPTY: FormValues = {
  sku: '',
  name: '',
  slug: '',
  price_vnd: null,
  listed_price_vnd: null,
  wholesale_price_vnd: null,
  unit: 'chai',
  category: CATEGORY_PRESETS[0],
  brand: 'VKINNO',
  min_stock: 10,
  shelf_label: '',
  is_active: true,
  is_combo: false,
  image_url: '',
  gallery: '',
  short_description: '',
  description: '',
  dwell_time_note: '',
  prohibited_surfaces: '',
  safety_notes: '',
  volume_ml: 0,
  variant_group: '',
  variant_label: '',
  seo_title: '',
  meta_description: '',
  batch_code: '',
  expiry_date: '',
};

export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseGallery(json: string): string {
  try {
    const arr: unknown = JSON.parse(json);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string').join('\n') : '';
  } catch {
    return '';
  }
}

const toValues = (p: ProductDetail): FormValues => ({
  sku: p.sku,
  name: p.name,
  slug: p.slug,
  price_vnd: p.price_vnd,
  listed_price_vnd: p.listed_price_vnd,
  wholesale_price_vnd: p.wholesale_price_vnd,
  unit: p.unit,
  category: p.category,
  brand: p.brand || 'VKINNO',
  min_stock: p.min_stock,
  shelf_label: p.shelf_label,
  is_active: p.is_active === 1,
  is_combo: p.is_combo === 1,
  image_url: p.image_url,
  gallery: parseGallery(p.gallery_json),
  short_description: p.short_description ?? '',
  description: p.description,
  dwell_time_note: p.dwell_time_note ?? '',
  prohibited_surfaces: p.prohibited_surfaces ?? '',
  safety_notes: p.safety_notes ?? '',
  volume_ml: p.volume_ml ?? 0,
  variant_group: p.variant_group ?? '',
  variant_label: p.variant_label ?? '',
  seo_title: p.seo_title ?? '',
  meta_description: p.meta_description ?? '',
  batch_code: p.batch_code,
  expiry_date: p.expiry_date,
});

function toBody(v: FormValues, creating: boolean) {
  const gallery = v.gallery
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    ...(creating ? { sku: v.sku.trim() } : {}),
    name: v.name.trim(),
    slug: v.slug.trim(),
    price_vnd: v.price_vnd,
    listed_price_vnd: v.listed_price_vnd,
    wholesale_price_vnd: v.wholesale_price_vnd,
    unit: v.unit.trim(),
    category: v.category.trim(),
    brand: v.brand.trim() || 'VKINNO',
    min_stock: v.min_stock,
    shelf_label: v.shelf_label.trim(),
    is_active: v.is_active ? 1 : 0,
    is_combo: v.is_combo ? 1 : 0,
    image_url: v.image_url.trim(),
    gallery_json: JSON.stringify(gallery),
    short_description: v.short_description.trim(),
    description: v.description,
    dwell_time_note: v.dwell_time_note.trim(),
    prohibited_surfaces: v.prohibited_surfaces.trim(),
    safety_notes: v.safety_notes.trim(),
    volume_ml: Number.isFinite(Number(v.volume_ml)) && Number(v.volume_ml) >= 0 ? Math.trunc(Number(v.volume_ml)) : 0,
    variant_group: v.variant_group.trim(),
    variant_label: v.variant_label.trim(),
    seo_title: v.seo_title.trim(),
    meta_description: v.meta_description.trim(),
    batch_code: v.batch_code.trim(),
    expiry_date: v.expiry_date,
  };
}

const needMoney = (v: number | null) => (v === null || v < 0 ? 'Vui lòng nhập số tiền.' : true);

function ProductForm({ product }: { product?: ProductDetail }) {
  const creating = !product;
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useMe();
  const {
    register,
    control,
    handleSubmit,
    setValue,
    getFieldState,
    setError,
    reset,
    watch,
    formState: { errors },
  } = useForm<FormValues>({ defaultValues: product ? toValues(product) : EMPTY });

  const save = useMutation({
    mutationFn: (v: FormValues) =>
      creating
        ? apiFetch<ProductDetail>('/products', { method: 'POST', json: toBody(v, true) })
        : apiFetch<ProductDetail>(`/products/${encodeURIComponent(product.sku)}`, {
            method: 'PUT',
            json: toBody(v, false),
          }),
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: ['/products'] });
      void qc.invalidateQueries({ queryKey: ['/inventory'] });
      void qc.invalidateQueries({ queryKey: ['product-picker'] });
      void qc.invalidateQueries({ queryKey: ['/reports/stock-movement'] });
      toast.success(creating ? 'Đã thêm sản phẩm.' : 'Đã lưu sản phẩm.');
      if (creating) navigate(saved.is_combo ? `/san-pham/${encodeURIComponent(saved.sku)}` : '/san-pham');
      else reset(toValues(saved));
    },
    onError: (e, v) => {
      const fe = fieldErrors(e);
      Object.entries(fe).forEach(([k, message]) => {
        const name = k === 'gallery_json' ? 'gallery' : k;
        if (name in EMPTY) setError(name as keyof FormValues, { message });
      });
      if (e instanceof ApiClientError && e.status === 0) {
        toast.error(e, { action: { label: 'Thử lại', onClick: () => save.mutate(v) } });
      } else toast.error(e);
    },
  });

  const imageUrl = watch('image_url');
  const isCombo = watch('is_combo');
  const skuVal = watch('sku');
  const volumeVal = watch('volume_ml');
  const unitVal = watch('unit');
  const variantGroupVal = watch('variant_group');
  const variantGroupsQuery = useQuery({
    queryKey: ['/products', 'variant-groups'],
    queryFn: () => apiFetch<{ items: VariantListRow[] }>('/products?page_size=100'),
    staleTime: 60_000,
  });
  const allCatalogProducts = variantGroupsQuery.data?.items ?? [];
  const existingVariantGroups = [
    ...new Set(
      allCatalogProducts
        .map((it) => (it.variant_group ?? '').trim())
        .filter(Boolean),
    ),
  ].sort();
  const autoVariantLabel = formatVariantLabel({
    sku: skuVal || product?.sku || 'SKU',
    volume_ml: Number(volumeVal ?? 0),
    is_combo: isCombo ? 1 : 0,
    unit: unitVal,
  });
  const showCost = can('costs.view') && product?.cost_avg_vnd !== undefined;

  return (
    <>
      <PageHeader
        title={creating ? 'Thêm sản phẩm' : product.name}
        description={creating ? undefined : `SKU ${product.sku}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {!creating && (
              <a
                href={`/san-pham/${encodeURIComponent(product.slug)}`}
                target="_blank"
                rel="noopener"
                className={buttonClass('secondary')}
              >
                <ExternalLink size={16} aria-hidden /> Xem trên web
              </a>
            )}
            <Link to="/san-pham" className={buttonClass('secondary')}>
              Quay lại danh sách
            </Link>
          </div>
        }
      />
      <div className="space-y-4">
        <form
          noValidate
          onSubmit={handleSubmit((v) => save.mutate(v))}
          className="space-y-4 rounded-xl border border-line bg-surface p-4"
          aria-label="Thông tin sản phẩm"
        >
          {!creating && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-subtle p-3 text-sm">
              <dl className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-muted">Tồn thực tế</dt>
                  <dd className="font-medium text-fg">{formatNumber(product.stock_qty)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Đang giữ</dt>
                  <dd className="font-medium text-fg">{formatNumber(product.reserved_qty)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Có thể bán</dt>
                  <dd className="font-medium text-fg">{formatNumber(product.available)}</dd>
                </div>
                {showCost && (
                  <div>
                    <dt className="text-xs text-muted">Giá vốn bình quân</dt>
                    <dd className="font-medium text-fg">{formatVnd(product.cost_avg_vnd)}</dd>
                  </div>
                )}
              </dl>
              {product.is_combo === 0 && (can('inventory.receipt') || can('inventory.view')) && (
                <div className="flex flex-wrap gap-2">
                  {can('inventory.receipt') && (
                    <Link
                      to={`/kho/phieu/moi?type=RECEIPT&sku=${encodeURIComponent(product.sku)}`}
                      className={buttonClass('secondary', 'sm')}
                    >
                      + Nhập kho SKU này
                    </Link>
                  )}
                  {can('inventory.view') && (
                    <Link
                      to={`/kho/so-kho/${encodeURIComponent(product.sku)}`}
                      className={buttonClass('secondary', 'sm')}
                    >
                      Sổ kho
                    </Link>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="SKU" htmlFor="p-sku" required error={errors.sku?.message}>
              <input
                id="p-sku"
                readOnly={!creating}
                className={inputClass}
                aria-invalid={errors.sku ? true : undefined}
                {...register('sku', {
                  validate: (v) => !creating || /^[A-Z0-9-]{3,60}$/.test(v.trim()) || 'SKU gồm chữ in hoa, số, dấu gạch ngang (3-60 ký tự).',
                  onChange: (e) => setValue('sku', e.target.value.toUpperCase(), { shouldValidate: !!errors.sku }),
                })}
              />
            </Field>
            <Field label="Tên sản phẩm" htmlFor="p-name" required error={errors.name?.message}>
              <input
                id="p-name"
                className={inputClass}
                aria-invalid={errors.name ? true : undefined}
                {...register('name', {
                  required: 'Vui lòng nhập tên sản phẩm.',
                  onChange: (e) => {
                    if (creating && !getFieldState('slug').isDirty) {
                      setValue('slug', slugify(e.target.value), { shouldValidate: false });
                    }
                  },
                })}
              />
            </Field>
            <Field
              label="Slug (đường dẫn)"
              htmlFor="p-slug"
              required
              error={errors.slug?.message}
              hint="Chữ thường, số, dấu gạch ngang."
            >
              <input
                id="p-slug"
                className={inputClass}
                aria-invalid={errors.slug ? true : undefined}
                {...register('slug', {
                  required: 'Vui lòng nhập slug.',
                  pattern: { value: /^[a-z0-9]+(?:-+[a-z0-9]+)*$/, message: 'Slug chỉ gồm chữ thường, số, dấu gạch ngang.' },
                })}
              />
            </Field>
            <Field label="Danh mục" htmlFor="p-category" error={errors.category?.message} hint="Chọn gợi ý chuẩn hoặc nhập danh mục mới.">
              <input id="p-category" list="vk-category-options" className={inputClass} {...register('category')} />
              <datalist id="vk-category-options">
                {CATEGORY_PRESETS.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </Field>
            <Field label="Nhãn hiệu" htmlFor="p-brand" error={errors.brand?.message}>
              <input id="p-brand" className={inputClass} {...register('brand')} />
            </Field>
            <Field label="Dung tích (ml)" htmlFor="p-volume" error={errors.volume_ml?.message} hint="VD: 500 hoặc 5000 (0 nếu không áp dụng).">
              <input
                id="p-volume"
                type="number"
                min={0}
                step={1}
                className={inputClass}
                {...register('volume_ml', { valueAsNumber: true })}
              />
            </Field>
            <Field
              label="Nhóm phân loại (cùng dòng)"
              htmlFor="p-variant-group"
              error={errors.variant_group?.message}
              hint="Các SKU chung nhóm (VD: CLEARWAY-GLASSPRO) sẽ hiện nút chuyển đổi Chai 500ml / Can 5L ngay trên trang sản phẩm."
            >
              <input
                id="p-variant-group"
                list="vk-variant-groups"
                placeholder="VD: CLEARWAY-GLASSPRO"
                className={inputClass}
                {...register('variant_group')}
              />
              <datalist id="vk-variant-groups">
                {existingVariantGroups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </Field>
            <Field
              label="Nhãn phân loại (hiện trên web)"
              htmlFor="p-variant-label"
              error={errors.variant_label?.message}
              hint={`Để trống sẽ tự hiển thị "${autoVariantLabel}". VD: Chai 500ml hoặc Can 5L (Tặng bình xịt).`}
            >
              <input
                id="p-variant-label"
                placeholder={`Mặc định: ${autoVariantLabel}`}
                className={inputClass}
                {...register('variant_label')}
              />
            </Field>
            <Field label="Giá bán lẻ" htmlFor="p-price" required error={errors.price_vnd?.message}>
              <Controller
                name="price_vnd"
                control={control}
                rules={{ validate: needMoney }}
                render={({ field }) => <MoneyInput {...field} id="p-price" invalid={!!errors.price_vnd} />}
              />
            </Field>
            <Field label="Giá niêm yết" htmlFor="p-listed" required error={errors.listed_price_vnd?.message}>
              <Controller
                name="listed_price_vnd"
                control={control}
                rules={{ validate: needMoney }}
                render={({ field }) => <MoneyInput {...field} id="p-listed" invalid={!!errors.listed_price_vnd} />}
              />
            </Field>
            <Field
              label="Giá sỉ"
              htmlFor="p-wholesale"
              error={errors.wholesale_price_vnd?.message}
              hint="Để trống nếu dùng giá bán lẻ."
            >
              <Controller
                name="wholesale_price_vnd"
                control={control}
                render={({ field }) => <MoneyInput {...field} id="p-wholesale" invalid={!!errors.wholesale_price_vnd} />}
              />
            </Field>
            <Field
              label="Đơn vị tính"
              htmlFor="p-unit"
              required
              error={errors.unit?.message}
              hint="Chọn nhanh bên dưới hoặc tự nhập đơn vị riêng."
            >
              <input
                id="p-unit"
                list="vk-unit-options"
                className={inputClass}
                {...register('unit', { required: 'Vui lòng nhập đơn vị tính.' })}
              />
              <datalist id="vk-unit-options">
                {UNIT_PRESETS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {CORE_UNIT_OPTIONS.map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setValue('unit', u, { shouldDirty: true, shouldValidate: true })}
                    className={`rounded-md border px-2 py-0.5 text-xs font-medium transition-colors ${
                      unitVal === u
                        ? 'border-brand bg-brand/10 text-brand'
                        : 'border-line bg-subtle text-muted hover:border-brand/50 hover:text-fg'
                    }`}
                  >
                    {u}
                  </button>
                ))}
              </div>
            </Field>
            <Field
              label="Tồn tối thiểu"
              htmlFor="p-min"
              error={errors.min_stock?.message}
              hint="Cảnh báo sắp hết hàng khi số có thể bán thấp hơn mức này."
            >
              <input
                id="p-min"
                type="number"
                min={0}
                step={1}
                className={inputClass}
                {...register('min_stock', {
                  valueAsNumber: true,
                  validate: (v) => (Number.isInteger(v) && v >= 0) || 'Tồn tối thiểu phải là số nguyên từ 0.',
                })}
              />
            </Field>
            <Field label="Vị trí kệ" htmlFor="p-shelf" error={errors.shelf_label?.message}>
              <input id="p-shelf" className={inputClass} {...register('shelf_label')} />
            </Field>
            <Field label="Mã lô" htmlFor="p-batch" error={errors.batch_code?.message}>
              <input id="p-batch" className={inputClass} {...register('batch_code')} />
            </Field>
            <Field label="Hạn sử dụng" htmlFor="p-expiry" error={errors.expiry_date?.message}>
              <input id="p-expiry" type="date" className={inputClass} {...register('expiry_date')} />
            </Field>
          </div>

          <Field label="Mô tả ngắn (hiển thị ngay dưới tên trên web)" htmlFor="p-short-desc" error={errors.short_description?.message}>
            <textarea id="p-short-desc" rows={2} className={inputClass} {...register('short_description')} />
          </Field>

          <Field label="Mô tả chi tiết" htmlFor="p-desc" error={errors.description?.message}>
            <textarea id="p-desc" rows={4} className={inputClass} {...register('description')} />
          </Field>

          <details className="rounded-xl border border-line bg-subtle/40 p-3.5">
            <summary className="cursor-pointer text-sm font-semibold text-fg">
              Thông số an toàn hóa chất &amp; SEO trên trang chi tiết sản phẩm
            </summary>
            <div className="mt-3 space-y-3">
              <Field label="Lưu ý thời gian chờ ủ" htmlFor="p-dwell" error={errors.dwell_time_note?.message}>
                <textarea id="p-dwell" rows={2} className={inputClass} {...register('dwell_time_note')} />
              </Field>
              <Field label="Bề mặt kỵ dùng" htmlFor="p-prohibited" error={errors.prohibited_surfaces?.message}>
                <textarea id="p-prohibited" rows={2} className={inputClass} {...register('prohibited_surfaces')} />
              </Field>
              <Field label="An toàn & Bảo quản" htmlFor="p-safety" error={errors.safety_notes?.message}>
                <textarea id="p-safety" rows={2} className={inputClass} {...register('safety_notes')} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="SEO Title tuỳ chỉnh" htmlFor="p-seo-title" error={errors.seo_title?.message}>
                  <input id="p-seo-title" className={inputClass} {...register('seo_title')} />
                </Field>
                <Field label="Meta Description tuỳ chỉnh" htmlFor="p-meta-desc" error={errors.meta_description?.message}>
                  <input id="p-meta-desc" className={inputClass} {...register('meta_description')} />
                </Field>
              </div>
            </div>
          </details>

          <Field label="Ảnh sản phẩm" error={errors.image_url?.message}>
            <ImageUploader value={imageUrl} onChange={(url) => setValue('image_url', url, { shouldDirty: true })} />
          </Field>
          <Field
            label="Ảnh phụ"
            htmlFor="p-gallery"
            error={errors.gallery?.message}
            hint="Mỗi dòng một đường dẫn ảnh."
          >
            <textarea id="p-gallery" rows={3} className={inputClass} {...register('gallery')} />
          </Field>

          <div className="flex flex-wrap gap-6">
            <label className="flex items-center gap-2 text-sm text-fg">
              <input type="checkbox" {...register('is_active')} />
              Đang bán
            </label>
            <div>
              <label className="flex items-center gap-2 text-sm text-fg">
                <input type="checkbox" {...register('is_combo')} />
                Sản phẩm combo
              </label>
              {errors.is_combo?.message && (
                <p className="mt-1 text-xs text-danger" role="alert">
                  {errors.is_combo.message}
                </p>
              )}
            </div>
          </div>
          {creating && isCombo && (
            <p className="text-xs text-muted">Lưu sản phẩm trước, sau đó khai báo thành phần combo ở trang sửa.</p>
          )}

          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button type="submit" loading={save.isPending} disabled={save.isPending}>
              {creating ? 'Thêm sản phẩm' : 'Lưu thay đổi'}
            </Button>
          </div>
        </form>

        {!creating && (
          <VariantManager
            key={product.sku}
            product={product}
            currentFormGroup={variantGroupVal}
            allProducts={allCatalogProducts}
            onGroupLinked={(g) => setValue('variant_group', g, { shouldDirty: false })}
          />
        )}

        {!creating && product.is_combo === 1 && (
          <BomEditor key={JSON.stringify(product.bom)} sku={product.sku} initial={product.bom} />
        )}
      </div>
    </>
  );
}

/** Thêm (`/san-pham/moi`) hoặc sửa (`/san-pham/:sku`) sản phẩm. */
export function ProductEdit() {
  const { sku } = useParams();
  const query = useQuery({
    queryKey: ['/products', 'detail', sku],
    enabled: !!sku && sku !== 'moi',
    queryFn: () => apiFetch<ProductDetail>(`/products/${encodeURIComponent(sku as string)}`),
  });

  if (!sku || sku === 'moi') return <ProductForm />;
  if (query.isPending) return <p className="text-sm text-muted">Đang tải…</p>;
  if (query.isError) {
    return (
      <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
        {query.error instanceof ApiClientError ? query.error.message : 'Không tải được sản phẩm.'}
      </p>
    );
  }
  return <ProductForm key={sku} product={query.data} />;
}
