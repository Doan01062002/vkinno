export const ALL_PERMISSIONS = [
  'dashboard',
  'orders.view',
  'orders.manage',
  'quotes',
  'customers',
  'debts',
  'products.view',
  'products.manage',
  'inventory.view',
  'inventory.issue',
  'inventory.receipt',
  'suppliers',
  'vouchers',
  'blog',
  'website',
  'reports',
  'audit',
  'costs.view',
] as const;

export type PermissionKey = (typeof ALL_PERMISSIONS)[number];

export const PERMISSION_SET: ReadonlySet<string> = new Set(ALL_PERMISSIONS);

/** Quyền mặc định khi tài khoản STAFF chưa thiết lập phân quyền riêng (`permissions_json IS NULL`). */
export const DEFAULT_STAFF_PERMISSIONS: readonly PermissionKey[] = [
  'dashboard',
  'orders.view',
  'orders.manage',
  'quotes',
  'customers',
  'debts',
  'products.view',
  'products.manage',
  'inventory.view',
  'inventory.issue',
  'suppliers',
];

export interface PermissionDef {
  key: PermissionKey;
  group: 'Bán hàng & Khách hàng' | 'Kho & Sản phẩm' | 'Website & Nội dung' | 'Quản trị & Dữ liệu nhạy cảm';
  label: string;
  description: string;
  sensitive?: boolean;
}

export const PERMISSION_DEFS: readonly PermissionDef[] = [
  {
    key: 'dashboard',
    group: 'Bán hàng & Khách hàng',
    label: 'Xem Tổng quan',
    description: 'Xem thống kê đơn chờ xử lý, cảnh báo kho, giao dịch SePay.',
  },
  {
    key: 'orders.view',
    group: 'Bán hàng & Khách hàng',
    label: 'Đơn hàng — Xem',
    description: 'Xem danh sách đơn hàng, chi tiết đơn và lịch sử thu tiền.',
  },
  {
    key: 'orders.manage',
    group: 'Bán hàng & Khách hàng',
    label: 'Đơn hàng — Tạo, xử lý & nhập file',
    description: 'Tạo đơn, sửa đơn, đổi trạng thái, ghi nhận thanh toán và nhập file Shopee/TikTok.',
  },
  {
    key: 'quotes',
    group: 'Bán hàng & Khách hàng',
    label: 'Báo giá B2B',
    description: 'Xem, tạo, sửa, duyệt và chuyển báo giá thành đơn hàng.',
  },
  {
    key: 'customers',
    group: 'Bán hàng & Khách hàng',
    label: 'Khách hàng (CRM)',
    description: 'Xem, thêm mới và cập nhật hồ sơ khách lẻ / khách sỉ.',
  },
  {
    key: 'debts',
    group: 'Bán hàng & Khách hàng',
    label: 'Công nợ phải thu',
    description: 'Xem công nợ khách hàng và lịch sử thanh toán.',
  },
  {
    key: 'products.view',
    group: 'Kho & Sản phẩm',
    label: 'Sản phẩm — Xem',
    description: 'Xem danh sách sản phẩm, giá bán và BOM combo.',
  },
  {
    key: 'products.manage',
    group: 'Kho & Sản phẩm',
    label: 'Sản phẩm — Thêm, sửa & tải ảnh',
    description: 'Tạo/cập nhật sản phẩm, chỉnh giá niêm yết, BOM và tải ảnh lên.',
  },
  {
    key: 'inventory.view',
    group: 'Kho & Sản phẩm',
    label: 'Kho — Xem tồn, sổ kho & N-X-T',
    description: 'Xem tồn kho, cảnh báo, sổ kho, phiếu kho và báo cáo nhập-xuất-tồn.',
  },
  {
    key: 'inventory.issue',
    group: 'Kho & Sản phẩm',
    label: 'Kho — Phiếu xuất, điều chỉnh & kiểm kho',
    description: 'Lập, ghi sổ hoặc huỷ phiếu xuất kho, điều chỉnh và kiểm kê.',
  },
  {
    key: 'inventory.receipt',
    group: 'Kho & Sản phẩm',
    label: 'Kho — Lập & ghi sổ phiếu nhập kho',
    description: 'Tạo, sửa, ghi sổ phiếu nhập kho từ nhà cung cấp.',
    sensitive: true,
  },
  {
    key: 'suppliers',
    group: 'Kho & Sản phẩm',
    label: 'Nhà cung cấp',
    description: 'Xem, thêm và cập nhật danh bạ nhà cung cấp.',
  },
  {
    key: 'vouchers',
    group: 'Website & Nội dung',
    label: 'Khuyến mãi & E-Voucher',
    description: 'Tạo chiến dịch, phát hành/nhập mã giảm giá và bật tắt mã.',
    sensitive: true,
  },
  {
    key: 'blog',
    group: 'Website & Nội dung',
    label: 'Bài viết Cẩm nang & Tự viết AI',
    description: 'Soạn, xuất bản bài viết, quản lý chủ đề và kích hoạt AI viết bài.',
    sensitive: true,
  },
  {
    key: 'website',
    group: 'Website & Nội dung',
    label: 'Trang web & Banner công khai',
    description: 'Xử lý khách liên hệ web, chỉnh Banner, hiển thị trang chủ, Freeship & SEO.',
    sensitive: true,
  },
  {
    key: 'reports',
    group: 'Quản trị & Dữ liệu nhạy cảm',
    label: 'Báo cáo doanh thu & hàng bán chạy',
    description: 'Xem báo cáo doanh thu theo ngày/kênh/sản phẩm.',
    sensitive: true,
  },
  {
    key: 'audit',
    group: 'Quản trị & Dữ liệu nhạy cảm',
    label: 'Xem Nhật ký hoạt động',
    description: 'Tra cứu lịch sử thao tác của nhân sự trên hệ thống.',
    sensitive: true,
  },
  {
    key: 'costs.view',
    group: 'Quản trị & Dữ liệu nhạy cảm',
    label: 'Xem Giá vốn, Lợi nhuận & Doanh thu tổng quan',
    description: 'Cho phép thấy giá vốn bình quân, đơn giá nhập và lợi nhuận gộp.',
    sensitive: true,
  },
];

export function parsePermissionsJson(raw: string | null | undefined): PermissionKey[] | null {
  if (raw === null || raw === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const valid = parsed.filter((x): x is PermissionKey => typeof x === 'string' && PERMISSION_SET.has(x));
    return [...new Set(valid)];
  } catch {
    return null;
  }
}

export function resolveEffectivePermissions(
  role: 'ADMIN' | 'STAFF',
  explicit: PermissionKey[] | string | null | undefined,
): PermissionKey[] {
  if (role === 'ADMIN') return [...ALL_PERMISSIONS];
  if (Array.isArray(explicit)) {
    const valid = explicit.filter((x): x is PermissionKey => PERMISSION_SET.has(x));
    return [...new Set(valid)];
  }
  if (typeof explicit === 'string') {
    const parsed = parsePermissionsJson(explicit);
    if (parsed) return parsed;
  }
  return [...DEFAULT_STAFF_PERMISSIONS];
}

export function hasUserPermission(
  user: { role: 'ADMIN' | 'STAFF'; permissions?: readonly PermissionKey[] } | null | undefined,
  perm: PermissionKey,
): boolean {
  if (!user) return false;
  if (user.role === 'ADMIN') return true;
  const eff = resolveEffectivePermissions(user.role, user.permissions ? [...user.permissions] : null);
  return eff.includes(perm);
}

export function hasAnyUserPermission(
  user: { role: 'ADMIN' | 'STAFF'; permissions?: readonly PermissionKey[] } | null | undefined,
  perms: readonly PermissionKey[],
): boolean {
  if (!user) return false;
  if (user.role === 'ADMIN') return true;
  return perms.some((p) => hasUserPermission(user, p));
}
