-- Thêm cột ghim bài ở đầu danh sách Cẩm nang & Trang chủ.
-- Hoàn tác: SELECT 1;
ALTER TABLE blog_posts ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_blog_posts_pin_pub ON blog_posts(status, is_pinned DESC, published_at DESC, id DESC);
