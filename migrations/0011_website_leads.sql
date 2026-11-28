-- 0011: Bổ sung ghi chú quản trị và mốc cập nhật cho danh sách khách liên hệ / Gara B2B / KOC từ website.
ALTER TABLE leads ADD COLUMN admin_note TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
