// Kiểm tra, tính giảm giá và khoá mã E-Voucher nguyên tử trong D1.
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

export interface ValidatedVoucher {
  code: string;
  campaign_id: number;
  campaign_name: string;
  partner_name: string;
  discount_type: 'PERCENT' | 'FIXED';
  discount_value: number;
  max_discount_vnd: number | null;
  min_order_vnd: number;
  free_shipping: boolean;
  exclude_combo: boolean;
  discount_vnd: number;
  eligible_subtotal_vnd: number;
  subtotal_vnd: number;
  label: string;
}

export interface VoucherCartItem {
  sku: string;
  is_combo: number;
  unit_price: number;
  quantity: number;
}

interface VoucherJoinRow {
  code: string;
  status: string;
  used_count: number;
  campaign_id: number;
  campaign_name: string;
  partner_name: string;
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
}

export const VOUCHER_CODE_RE = /^[A-Z0-9_-]{4,50}$/;

export function normalizeVoucherCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase();
}

export function vnTodayIso(now = Date.now()): string {
  return new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
}

export function buildVoucherLabel(c: {
  discount_type: 'PERCENT' | 'FIXED';
  discount_value: number;
  free_shipping: number | boolean;
}): string {
  const disc =
    c.discount_type === 'PERCENT'
      ? c.discount_value > 0
        ? `Giảm ${c.discount_value}%`
        : ''
      : c.discount_value > 0
        ? `Giảm ${c.discount_value.toLocaleString('vi-VN')} ₫`
        : '';
  const ship = c.free_shipping ? 'Freeship' : '';
  return [disc, ship].filter(Boolean).join(' + ') || 'Ưu đãi';
}

export async function evaluateVoucher(
  db: D1Database,
  rawCode: string,
  items: VoucherCartItem[],
): Promise<{ ok: true; voucher: ValidatedVoucher } | { ok: false; error: string }> {
  const code = normalizeVoucherCode(rawCode);
  if (!code || !VOUCHER_CODE_RE.test(code)) {
    return { ok: false, error: `Mã ưu đãi "${code || rawCode}" không hợp lệ.` };
  }

  const row = await db
    .prepare(
      `SELECT v.code, v.status, v.used_count,
              c.id AS campaign_id, c.name AS campaign_name, c.partner_name,
              c.discount_type, c.discount_value, c.max_discount_vnd, c.min_order_vnd,
              c.free_shipping, c.exclude_combo, c.allowed_skus_json, c.max_uses_per_code,
              c.starts_at, c.expires_at, c.is_active
       FROM vouchers v
       JOIN voucher_campaigns c ON c.id = v.campaign_id
       WHERE v.code = ?`,
    )
    .bind(code)
    .first<VoucherJoinRow>();

  if (!row) {
    return { ok: false, error: `Mã ưu đãi "${code}" không tồn tại hoặc đã hết hạn.` };
  }
  if (row.is_active !== 1 || row.status === 'DISABLED') {
    return { ok: false, error: `Mã ưu đãi "${code}" hiện đang tạm ngưng áp dụng.` };
  }
  if (row.status === 'USED' || row.used_count >= row.max_uses_per_code) {
    return { ok: false, error: `Mã ưu đãi "${code}" đã được sử dụng.` };
  }

  const today = vnTodayIso();
  if (row.starts_at && row.starts_at.trim() !== '' && row.starts_at > today) {
    return { ok: false, error: `Mã ưu đãi "${code}" chưa đến thời gian áp dụng (từ ${row.starts_at}).` };
  }
  if (row.expires_at && row.expires_at.trim() !== '' && row.expires_at < today) {
    return { ok: false, error: `Mã ưu đãi "${code}" đã hết hạn sử dụng.` };
  }

  const subtotalVnd = items.reduce((sum, it) => sum + it.unit_price * it.quantity, 0);
  if (subtotalVnd < row.min_order_vnd) {
    return {
      ok: false,
      error: `Mã ưu đãi "${code}" áp dụng cho đơn từ ${row.min_order_vnd.toLocaleString('vi-VN')} ₫ trở lên.`,
    };
  }

  let allowedSkus: string[] = [];
  try {
    const parsed = JSON.parse(row.allowed_skus_json || '[]');
    if (Array.isArray(parsed)) allowedSkus = parsed.map((s) => String(s));
  } catch {
    allowedSkus = [];
  }
  const allowedSet = allowedSkus.length > 0 ? new Set(allowedSkus) : null;

  let eligibleSubtotal = 0;
  for (const it of items) {
    if (row.exclude_combo === 1 && it.is_combo === 1) continue;
    if (allowedSet && !allowedSet.has(it.sku)) continue;
    eligibleSubtotal += it.unit_price * it.quantity;
  }

  if (eligibleSubtotal <= 0) {
    return { ok: false, error: `Mã ưu đãi "${code}" không áp dụng cho các sản phẩm đang có trong giỏ hàng.` };
  }

  let discountVnd = 0;
  if (row.discount_type === 'PERCENT') {
    discountVnd = Math.round((eligibleSubtotal * row.discount_value) / 100);
  } else {
    discountVnd = Math.min(eligibleSubtotal, row.discount_value);
  }
  if (row.max_discount_vnd !== null && row.max_discount_vnd > 0) {
    discountVnd = Math.min(discountVnd, row.max_discount_vnd);
  }
  discountVnd = Math.min(subtotalVnd, Math.max(0, discountVnd));

  const freeShipping = row.free_shipping === 1;
  return {
    ok: true,
    voucher: {
      code: row.code,
      campaign_id: row.campaign_id,
      campaign_name: row.campaign_name,
      partner_name: row.partner_name,
      discount_type: row.discount_type,
      discount_value: row.discount_value,
      max_discount_vnd: row.max_discount_vnd,
      min_order_vnd: row.min_order_vnd,
      free_shipping: freeShipping,
      exclude_combo: row.exclude_combo === 1,
      discount_vnd: discountVnd,
      eligible_subtotal_vnd: eligibleSubtotal,
      subtotal_vnd: subtotalVnd,
      label: buildVoucherLabel({
        discount_type: row.discount_type,
        discount_value: row.discount_value,
        free_shipping: freeShipping,
      }),
    },
  };
}

/**
 * Khoá / đánh dấu đã dùng mã ưu đãi trong cùng batch tạo đơn.
 * Dùng guard CASE -> 'INVALID' để CHECK constraint của cột status tự rollback cả batch nếu có tranh chấp đồng thời.
 */
export function redeemVoucherStmt(
  db: D1Database,
  code: string,
  orderCode: string,
  phone: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE vouchers
       SET status = CASE
             WHEN status = 'UNUSED'
              AND used_count < (SELECT c.max_uses_per_code FROM voucher_campaigns c WHERE c.id = vouchers.campaign_id)
              AND (SELECT c.is_active FROM voucher_campaigns c WHERE c.id = vouchers.campaign_id) = 1
              AND (
                (SELECT c.starts_at FROM voucher_campaigns c WHERE c.id = vouchers.campaign_id) IS NULL
                OR (SELECT c.starts_at FROM voucher_campaigns c WHERE c.id = vouchers.campaign_id) = ''
                OR (SELECT c.starts_at FROM voucher_campaigns c WHERE c.id = vouchers.campaign_id) <= date('now', '+7 hours')
              )
              AND (
                (SELECT c.expires_at FROM voucher_campaigns c WHERE c.id = vouchers.campaign_id) IS NULL
                OR (SELECT c.expires_at FROM voucher_campaigns c WHERE c.id = vouchers.campaign_id) = ''
                OR (SELECT c.expires_at FROM voucher_campaigns c WHERE c.id = vouchers.campaign_id) >= date('now', '+7 hours')
              )
             THEN CASE
               WHEN used_count + 1 >= (SELECT c.max_uses_per_code FROM voucher_campaigns c WHERE c.id = vouchers.campaign_id)
               THEN 'USED'
               ELSE 'UNUSED'
             END
             ELSE 'INVALID'
           END,
           used_count = used_count + 1,
           used_order_code = ?,
           used_by_phone = ?,
           used_at = datetime('now')
       WHERE code = ?`,
    )
    .bind(orderCode, phone, code);
}

/** Hoàn lượt dùng mã ưu đãi khi đơn hàng bị huỷ (CANCELLED). */
export function restoreVoucherStmt(
  db: D1Database,
  voucherCode: string,
  orderCode: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE vouchers
       SET used_count = MAX(0, used_count - 1),
           status = CASE WHEN status = 'DISABLED' THEN 'DISABLED' ELSE 'UNUSED' END,
           used_order_code = CASE WHEN used_order_code = ? THEN NULL ELSE used_order_code END,
           used_by_phone = CASE WHEN used_order_code = ? THEN NULL ELSE used_by_phone END,
           used_at = CASE WHEN used_order_code = ? THEN NULL ELSE used_at END
       WHERE code = ? AND used_count > 0`,
    )
    .bind(orderCode, orderCode, orderCode, voucherCode);
}
