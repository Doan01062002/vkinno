-- 0010: Hệ thống chiến dịch khuyến mãi & E-Voucher mã đơn lẻ (Unique Codes).
-- Hỗ trợ:
--   - Tạo chiến dịch giảm giá theo % hoặc số tiền, miễn phí vận chuyển (Freeship), đơn tối thiểu, hạn sử dụng, loại trừ combo.
--   - Sinh hàng loạt hoặc Import 2.000+ mã duy nhất (dùng 1 lần), khoá nguyên tử khi đặt đơn.
--   - Đồng bộ dữ liệu mẫu cho mã truyền thống KHACHCU10 và VKINNO10 (giảm 10%).
-- Hoàn tác: DROP TABLE IF EXISTS vouchers; DROP TABLE IF EXISTS voucher_campaigns;

CREATE TABLE IF NOT EXISTS voucher_campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  partner_name TEXT NOT NULL DEFAULT '',
  code_prefix TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL DEFAULT 'PERCENT' CHECK (discount_type IN ('PERCENT', 'FIXED')),
  discount_value INTEGER NOT NULL CHECK (discount_value >= 0),
  max_discount_vnd INTEGER CHECK (max_discount_vnd IS NULL OR max_discount_vnd >= 0),
  min_order_vnd INTEGER NOT NULL DEFAULT 0 CHECK (min_order_vnd >= 0),
  free_shipping INTEGER NOT NULL DEFAULT 0 CHECK (free_shipping IN (0, 1)),
  exclude_combo INTEGER NOT NULL DEFAULT 0 CHECK (exclude_combo IN (0, 1)),
  allowed_skus_json TEXT NOT NULL DEFAULT '[]',
  max_uses_per_code INTEGER NOT NULL DEFAULT 1 CHECK (max_uses_per_code >= 1),
  starts_at TEXT,
  expires_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (discount_type != 'PERCENT' OR discount_value <= 100)
);

CREATE TABLE IF NOT EXISTS vouchers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES voucher_campaigns(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'UNUSED' CHECK (status IN ('UNUSED', 'USED', 'DISABLED')),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  used_order_code TEXT,
  used_by_phone TEXT,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_vouchers_campaign_status ON vouchers(campaign_id, status, id);
CREATE INDEX IF NOT EXISTS idx_vouchers_code ON vouchers(code);

-- Chuyển 2 mã mặc định KHACHCU10 & VKINNO10 vào D1 để quản trị & theo dõi thống nhất
INSERT OR IGNORE INTO voucher_campaigns (
  id, name, partner_name, code_prefix, discount_type, discount_value,
  max_discount_vnd, min_order_vnd, free_shipping, exclude_combo,
  max_uses_per_code, is_active, note
) VALUES (
  1,
  'Tri ân khách hàng cũ (Giảm 10%)',
  'Nội bộ VKINNO',
  'VK',
  'PERCENT',
  10,
  NULL,
  0,
  0,
  0,
  1000000,
  1,
  'Mã mặc định in trên thẻ cảm ơn gửi kèm đơn hàng (KHACHCU10, VKINNO10).'
);

INSERT OR IGNORE INTO vouchers (campaign_id, code, status, used_count) VALUES
  (1, 'KHACHCU10', 'UNUSED', 0),
  (1, 'VKINNO10', 'UNUSED', 0);
