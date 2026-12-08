export type VolumeBucket = '500ml' | '5l' | 'combo' | 'other';

export const CORE_UNIT_OPTIONS = ['ml', 'lít', 'kg', 'gr', 'chai', 'can'] as const;
export const UNIT_PRESETS = ['ml', 'lít', 'kg', 'gr', 'chai', 'can', 'hộp', 'combo'] as const;

export const VOLUME_BUCKET_LABELS: Record<VolumeBucket, string> = {
  '500ml': 'Chai 500ml',
  '5l': 'Can 5L',
  combo: 'Combo',
  other: 'Dung tích khác',
};

export const VOLUME_BUCKET_ORDER: VolumeBucket[] = ['500ml', '5l', 'combo', 'other'];

export interface VariantInput {
  sku: string;
  name?: string | null;
  volume_ml?: number | null;
  is_combo?: number | boolean | null;
  unit?: string | null;
  variant_group?: string | null;
  variant_label?: string | null;
  price_vnd?: number | null;
}

export function getVolumeBucket(item: VariantInput): VolumeBucket {
  const isCombo = item.is_combo === 1 || item.is_combo === true;
  if (isCombo) return 'combo';
  const vol = Number(item.volume_ml ?? 0);
  if (vol >= 5000) return '5l';
  if (vol > 0 && vol < 1000) return '500ml';
  if (vol === 0) {
    const unit = String(item.unit ?? '').trim().toLowerCase();
    const sku = String(item.sku ?? '').toUpperCase();
    if (unit === 'combo' || sku.includes('COMBO')) return 'combo';
    if (unit === 'can' || sku.endsWith('-5L')) return '5l';
    if (unit === 'chai' || sku.includes('500ML')) return '500ml';
  }
  return 'other';
}

export function formatVariantLabel(item: VariantInput): string {
  const custom = String(item.variant_label ?? '').trim();
  if (custom) return custom;
  const isCombo = item.is_combo === 1 || item.is_combo === true;
  if (isCombo) return 'Combo tiết kiệm';
  const vol = Number(item.volume_ml ?? 0);
  if (vol >= 1000) {
    const liters = vol % 1000 === 0 ? String(vol / 1000) : (vol / 1000).toFixed(1).replace(/\.0$/, '');
    return `Can ${liters}L`;
  }
  if (vol > 0) {
    return `Chai ${vol}ml`;
  }
  const unit = String(item.unit ?? '').trim();
  if (unit) return unit.charAt(0).toUpperCase() + unit.slice(1);
  return 'Tiêu chuẩn';
}

export function sortVariants<T extends VariantInput>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const aCombo = a.is_combo === 1 || a.is_combo === true ? 1 : 0;
    const bCombo = b.is_combo === 1 || b.is_combo === true ? 1 : 0;
    if (aCombo !== bCombo) return aCombo - bCombo;
    const volDiff = Number(a.volume_ml ?? 0) - Number(b.volume_ml ?? 0);
    if (volDiff !== 0) return volDiff;
    return Number(a.price_vnd ?? 0) - Number(b.price_vnd ?? 0);
  });
}
