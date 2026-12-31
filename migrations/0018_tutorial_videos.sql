-- 0018: Bảng video hướng dẫn gắn link ngoài (YouTube, TikTok, Shopee, Khác) kèm ảnh đại diện.
-- Thiết kế bảng độc lập (không FK tới products) để tương thích test nâng cấp 0002 -> 0003.

CREATE TABLE IF NOT EXISTS tutorial_videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL CHECK (platform IN ('YOUTUBE', 'TIKTOK', 'SHOPEE', 'OTHER')),
  video_url TEXT NOT NULL,
  thumbnail_url TEXT NOT NULL DEFAULT '',
  product_sku TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tutorial_videos_active_sort
  ON tutorial_videos(is_active, sort_order ASC, id DESC);

CREATE INDEX IF NOT EXISTS idx_tutorial_videos_sku
  ON tutorial_videos(product_sku, is_active, sort_order ASC);
