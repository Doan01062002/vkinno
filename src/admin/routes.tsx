import {
  BarChart3,
  Building2,
  ClipboardList,
  FileText,
  Globe,
  History,
  LayoutDashboard,
  Newspaper,
  Package,
  PlayCircle,
  Settings,
  ShoppingCart,
  Star,
  Ticket,
  Users,
  Wallet,
  Warehouse,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { PermissionKey } from '../shared/permissions';
import { AuditLogsPage } from './pages/AuditLogs';
import { Blog } from './pages/Blog';
import { BlogPostEdit } from './pages/BlogPostEdit';
import { CustomerDetail } from './pages/CustomerDetail';
import { Customers } from './pages/Customers';
import { Dashboard } from './pages/Dashboard';
import { DebtDetail } from './pages/DebtDetail';
import { Debts } from './pages/Debts';
import { Inventory } from './pages/Inventory';
import { Ledger } from './pages/Ledger';
import { OrderCreate } from './pages/OrderCreate';
import { OrderDetail } from './pages/OrderDetail';
import { OrderImport } from './pages/OrderImport';
import { Orders } from './pages/Orders';
import { Placeholder } from './pages/Placeholder';
import { ProductEdit } from './pages/ProductEdit';
import { Products } from './pages/Products';
import { Reports } from './pages/Reports';
import { QuoteEdit } from './pages/QuoteEdit';
import { Quotes } from './pages/Quotes';
import { Reviews } from './pages/Reviews';
import { Videos } from './pages/Videos';
import { Settings as SettingsPage } from './pages/Settings';
import { StockDocEdit } from './pages/StockDocEdit';
import { StockDocs } from './pages/StockDocs';
import { StockMovement } from './pages/StockMovement';
import { SupplierDetail } from './pages/SupplierDetail';
import { Suppliers } from './pages/Suppliers';
import { VoucherCampaignDetail } from './pages/VoucherCampaignDetail';
import { Vouchers } from './pages/Vouchers';
import { Website } from './pages/Website';

/** Mục menu trái (spec mục 10). `slug` là đoạn đầu đường dẫn dưới /quan-tri. */
export interface MenuItem {
  slug: string;
  label: string;
  icon: LucideIcon;
  /** Chỉ ADMIN thấy và vào được. */
  adminOnly?: boolean;
  /** Danh sách quyền tương đương (ADMIN luôn qua; STAFF qua nếu có ít nhất 1 quyền). */
  anyOf?: readonly PermissionKey[];
}

export const MENU: MenuItem[] = [
  { slug: 'tong-quan', label: 'Tổng quan', icon: LayoutDashboard, anyOf: ['dashboard'] },
  { slug: 'don-hang', label: 'Đơn hàng', icon: ShoppingCart, anyOf: ['orders.view', 'orders.manage'] },
  { slug: 'bao-gia', label: 'Báo giá', icon: FileText, anyOf: ['quotes'] },
  { slug: 'khach-hang', label: 'Khách hàng', icon: Users, anyOf: ['customers'] },
  { slug: 'cong-no', label: 'Công nợ', icon: Wallet, anyOf: ['debts'] },
  { slug: 'san-pham', label: 'Sản phẩm', icon: Package, anyOf: ['products.view', 'products.manage'] },
  { slug: 'kho', label: 'Kho', icon: Warehouse, anyOf: ['inventory.view', 'inventory.issue', 'inventory.receipt'] },
  { slug: 'nha-cung-cap', label: 'Nhà cung cấp', icon: Building2, anyOf: ['suppliers'] },
  { slug: 'khuyen-mai', label: 'Khuyến mãi', icon: Ticket, anyOf: ['vouchers'] },
  { slug: 'bai-viet', label: 'Bài viết', icon: Newspaper, anyOf: ['blog'] },
  { slug: 'trang-web', label: 'Trang web', icon: Globe, anyOf: ['website'] },
  { slug: 'danh-gia', label: 'Đánh giá', icon: Star, anyOf: ['website'] },
  { slug: 'video', label: 'Video hướng dẫn', icon: PlayCircle, anyOf: ['website'] },
  { slug: 'bao-cao', label: 'Báo cáo', icon: BarChart3, anyOf: ['reports'] },
  { slug: 'nhat-ky', label: 'Nhật ký', icon: History, anyOf: ['audit'] },
  { slug: 'cai-dat', label: 'Cài đặt', icon: Settings, adminOnly: true },
];

/** Màn hình trong vỏ ứng dụng (sau đăng nhập). */
export interface ScreenRoute {
  /** Đường dẫn dưới /quan-tri, có thể có tham số: `'don-hang/:id'`. */
  path: string;
  /** Tiêu đề trên breadcrumb (vd. "Chi tiết đơn"). */
  title: string;
  /** Mục menu cha để tô sáng menu, dựng breadcrumb và áp quyền `adminOnly`. */
  section: string;
  element: ReactNode;
}

const placeholder = (slug: string, label: string): ScreenRoute => ({
  path: slug,
  title: label,
  section: slug,
  element: <Placeholder title={label} />,
});

/**
 * Bảng route duy nhất. Task 16–19 thay `placeholder(...)` bằng màn hình thật và thêm route con,
 * vd. `{ path: 'don-hang/:id', title: 'Chi tiết đơn', section: 'don-hang', element: <OrderDetail /> }`.
 * Route của mục `adminOnly` tự được bọc RequireAdmin.
 */
const SCREENS: Record<string, ReactNode> = {
  'tong-quan': <Dashboard />,
  'bao-cao': <Reports />,
  'cai-dat': <SettingsPage tab="company" />,
  'don-hang': <Orders />,
  'san-pham': <Products />,
  kho: <Inventory />,
  'khach-hang': <Customers />,
  'nha-cung-cap': <Suppliers />,
  'bao-gia': <Quotes />,
  'cong-no': <Debts />,
  'khuyen-mai': <Vouchers />,
  'bai-viet': <Blog tab="posts" />,
  'trang-web': <Website tab="leads" />,
  'danh-gia': <Reviews />,
  video: <Videos />,
  'nhat-ky': <AuditLogsPage />,
};

export const ROUTES: ScreenRoute[] = [
  ...MENU.map((m) => ({ ...placeholder(m.slug, m.label), element: SCREENS[m.slug] ?? <Placeholder title={m.label} /> })),
  { path: 'don-hang/moi', title: 'Tạo đơn', section: 'don-hang', element: <OrderCreate /> },
  { path: 'don-hang/nhap-file', title: 'Nhập file sàn', section: 'don-hang', element: <OrderImport /> },
  { path: 'don-hang/:id', title: 'Chi tiết đơn', section: 'don-hang', element: <OrderDetail /> },
  { path: 'san-pham/moi', title: 'Thêm sản phẩm', section: 'san-pham', element: <ProductEdit /> },
  { path: 'san-pham/:sku', title: 'Sửa sản phẩm', section: 'san-pham', element: <ProductEdit /> },
  { path: 'kho/so-kho/:sku', title: 'Sổ kho', section: 'kho', element: <Ledger /> },
  { path: 'kho/phieu', title: 'Phiếu kho', section: 'kho', element: <StockDocs /> },
  { path: 'kho/phieu/moi', title: 'Phiếu mới', section: 'kho', element: <StockDocEdit /> },
  { path: 'kho/phieu/:id', title: 'Chi tiết phiếu', section: 'kho', element: <StockDocEdit /> },
  { path: 'khach-hang/:id', title: 'Chi tiết khách', section: 'khach-hang', element: <CustomerDetail /> },
  { path: 'nha-cung-cap/:id', title: 'Chi tiết nhà cung cấp', section: 'nha-cung-cap', element: <SupplierDetail /> },
  { path: 'khuyen-mai/:id', title: 'Chi tiết chiến dịch', section: 'khuyen-mai', element: <VoucherCampaignDetail /> },
  { path: 'bao-gia/moi', title: 'Tạo báo giá', section: 'bao-gia', element: <QuoteEdit /> },
  { path: 'bao-gia/:id', title: 'Chi tiết báo giá', section: 'bao-gia', element: <QuoteEdit /> },
  { path: 'cong-no/:customerId', title: 'Chi tiết công nợ', section: 'cong-no', element: <DebtDetail /> },
  { path: 'cai-dat/telegram', title: 'Telegram', section: 'cai-dat', element: <SettingsPage tab="telegram" /> },
  { path: 'cai-dat/file-san', title: 'File sàn', section: 'cai-dat', element: <SettingsPage tab="columns" /> },
  { path: 'cai-dat/pancake', title: 'Pancake', section: 'cai-dat', element: <SettingsPage tab="pancake" /> },
  { path: 'cai-dat/tai-khoan', title: 'Tài khoản', section: 'cai-dat', element: <SettingsPage tab="users" /> },
  { path: 'cai-dat/nhat-ky', title: 'Nhật ký', section: 'cai-dat', element: <SettingsPage tab="audit" /> },
  { path: 'cai-dat/sao-luu', title: 'Sao lưu', section: 'cai-dat', element: <SettingsPage tab="backup" /> },
  { path: 'trang-web/banner', title: 'Banner & Trang chủ', section: 'trang-web', element: <Website tab="banners" /> },
  { path: 'trang-web/cau-hinh', title: 'Hiển thị & Vận chuyển', section: 'trang-web', element: <Website tab="config" /> },
  { path: 'trang-web/trang-seo', title: 'Trang & SEO', section: 'trang-web', element: <Website tab="pages" /> },
  { path: 'bai-viet/chu-de', title: 'Chủ đề chờ viết', section: 'bai-viet', element: <Blog tab="topics" /> },
  { path: 'bai-viet/tu-dong', title: 'Tự viết bằng AI', section: 'bai-viet', element: <Blog tab="settings" /> },
  { path: 'bai-viet/:id', title: 'Sửa bài viết', section: 'bai-viet', element: <BlogPostEdit /> },
  { path: 'kho/nhap-xuat-ton', title: 'Nhập-xuất-tồn', section: 'kho', element: <StockMovement /> },
];

export function menuItem(section: string): MenuItem | undefined {
  return MENU.find((m) => m.slug === section);
}

/** Mục được hiển thị theo vai trò & danh sách quyền được cấp cho nhân viên. */
export function visibleMenu(isAdmin: boolean, canAny?: (perms: readonly PermissionKey[]) => boolean): MenuItem[] {
  if (isAdmin) return MENU;
  return MENU.filter((m) => {
    if (m.adminOnly) return false;
    if (m.anyOf && m.anyOf.length > 0 && canAny) return canAny(m.anyOf);
    return true;
  });
}
