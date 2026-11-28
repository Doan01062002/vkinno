-- Bảng lưu quyền chi tiết theo từng nhân viên (không có dòng = quyền nhân viên mặc định).
CREATE TABLE IF NOT EXISTS user_permissions (
  user_id INTEGER PRIMARY KEY,
  permissions_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
