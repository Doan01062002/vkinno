-- 0016: Đánh giá sản phẩm gắn theo sản phẩm và đơn hàng (bảo mật SĐT bằng hash + che số, chống đánh giá trùng).
-- Thiết kế bảng độc lập (không FK tới orders/products/users) để tương thích test nâng cấp 0002 -> 0003.

CREATE TABLE IF NOT EXISTS product_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL,
  order_id INTEGER NOT NULL,
  order_code TEXT NOT NULL,
  reviewer_name TEXT NOT NULL,
  phone_hash TEXT NOT NULL,
  phone_masked TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title TEXT NOT NULL DEFAULT '',
  comment TEXT NOT NULL DEFAULT '',
  admin_reply TEXT NOT NULL DEFAULT '',
  admin_reply_at TEXT,
  status TEXT NOT NULL DEFAULT 'VISIBLE' CHECK (status IN ('VISIBLE', 'HIDDEN')),
  is_verified INTEGER NOT NULL DEFAULT 1 CHECK (is_verified IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (order_id, sku)
);

CREATE INDEX IF NOT EXISTS idx_product_reviews_sku_status ON product_reviews(sku, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_product_reviews_status_created ON product_reviews(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_product_reviews_phone_hash ON product_reviews(phone_hash);
