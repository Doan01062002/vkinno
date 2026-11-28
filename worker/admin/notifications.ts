// Trung tâm Thông báo trang quản trị: tổng hợp sự kiện nghiệp vụ thực tế theo quyền của tài khoản & lưu trạng thái đã đọc trong D1.
import { z } from 'zod';
import { hasAnyUserPermission, hasUserPermission } from '../../src/shared/permissions';
import { ApiError, ok, parseBody } from '../lib/http';
import type { SessionUser } from './auth';
import { STALE_WEB_SQL } from './orders';
import { inventoryAlerts } from './products';
import { route } from './router';

export interface AdminNotificationItem {
  key: string;
  category: 'order' | 'sepay' | 'lead' | 'stock' | 'blog';
  severity: 'info' | 'warning' | 'danger';
  title: string;
  body: string;
  href: string;
  created_at: string;
  is_read: boolean;
}

const vnd = (n: number) => `${new Intl.NumberFormat('vi-VN').format(Math.round(n))} ₫`;

async function collectPermittedItems(db: D1Database, user: SessionUser): Promise<Omit<AdminNotificationItem, 'is_read'>[]> {
  const items: Omit<AdminNotificationItem, 'is_read'>[] = [];
  const tasks: Promise<void>[] = [];

  if (hasAnyUserPermission(user, ['orders.view', 'orders.manage'])) {
    tasks.push(
      db
        .prepare(
          `SELECT id, order_code, customer_name, channel, payment_method, total_amount, created_at
           FROM orders WHERE order_status = 'PENDING'
           ORDER BY created_at DESC, id DESC LIMIT 15`,
        )
        .all<{
          id: number;
          order_code: string;
          customer_name: string;
          channel: string;
          payment_method: string;
          total_amount: number;
          created_at: string;
        }>()
        .then((res) => {
          for (const o of res.results) {
            items.push({
              key: `order.pending:${o.id}`,
              category: 'order',
              severity: 'info',
              title: `Đơn mới #${o.order_code} (${vnd(o.total_amount)})`,
              body: `${o.customer_name} · ${o.channel} · ${o.payment_method}`,
              href: `/don-hang/${o.id}`,
              created_at: o.created_at,
            });
          }
        }),
    );

    tasks.push(
      db
        .prepare(
          `SELECT o.id, o.order_code, o.customer_name, o.total_amount, o.created_at
           FROM orders o WHERE ${STALE_WEB_SQL}
           ORDER BY o.created_at ASC, o.id ASC LIMIT 10`,
        )
        .all<{ id: number; order_code: string; customer_name: string; total_amount: number; created_at: string }>()
        .then((res) => {
          for (const o of res.results) {
            items.push({
              key: `order.stale:${o.id}`,
              category: 'order',
              severity: 'warning',
              title: `Đơn web #${o.order_code} chờ thanh toán > 48h`,
              body: `${o.customer_name} · ${vnd(o.total_amount)}`,
              href: `/don-hang/${o.id}`,
              created_at: o.created_at,
            });
          }
        }),
    );
  }

  if (hasAnyUserPermission(user, ['dashboard', 'orders.manage'])) {
    tasks.push(
      db
        .prepare(
          `SELECT id, sepay_tx_id, transfer_amount, content, reference_code, received_at
           FROM sepay_webhook_logs WHERE match_status = 'UNMATCHED'
           ORDER BY received_at DESC, id DESC LIMIT 10`,
        )
        .all<{
          id: number;
          sepay_tx_id: number;
          transfer_amount: number;
          content: string | null;
          reference_code: string | null;
          received_at: string;
        }>()
        .then((res) => {
          for (const tx of res.results) {
            items.push({
              key: `sepay.unmatched:${tx.sepay_tx_id}`,
              category: 'sepay',
              severity: 'warning',
              title: `Tiền vào SePay chưa khớp (${vnd(tx.transfer_amount)})`,
              body: tx.content || tx.reference_code || 'Cần kiểm tra gán đơn tại Tổng quan',
              href: '/tong-quan',
              created_at: tx.received_at,
            });
          }
        }),
    );
  }

  if (hasUserPermission(user, 'website')) {
    tasks.push(
      db
        .prepare(
          `SELECT id, lead_type, contact_name, phone, company_name, created_at
           FROM leads WHERE status = 'NEW'
           ORDER BY id DESC LIMIT 15`,
        )
        .all<{ id: number; lead_type: string; contact_name: string; phone: string; company_name: string; created_at: string }>()
        .then((res) => {
          for (const l of res.results) {
            items.push({
              key: `lead.new:${l.id}`,
              category: 'lead',
              severity: 'info',
              title: `Khách liên hệ mới [${l.lead_type}]: ${l.contact_name}`,
              body: `${l.phone}${l.company_name ? ` · ${l.company_name}` : ''}`,
              href: '/trang-web',
              created_at: l.created_at,
            });
          }
        }),
    );
  }

  if (hasAnyUserPermission(user, ['inventory.view', 'inventory.issue', 'inventory.receipt', 'dashboard'])) {
    tasks.push(
      inventoryAlerts(db).then((al) => {
        const nowIso = new Date().toISOString().slice(0, 19).replace('T', ' ');
        for (const ls of al.low_stock.slice(0, 10)) {
          items.push({
            key: `stock.low:${ls.sku}`,
            category: 'stock',
            severity: 'warning',
            title: `Sắp hết hàng: ${ls.name}`,
            body: `Còn ${ls.available} ${ls.unit} (định mức ${ls.min_stock})`,
            href: '/kho',
            created_at: nowIso,
          });
        }
        for (const ex of al.expiring.slice(0, 10) as unknown as {
          sku: string;
          name: string;
          batch_code: string;
          expiry_date: string;
          days_left: number;
        }[]) {
          items.push({
            key: `stock.expiring:${ex.sku}:${ex.batch_code || ex.expiry_date}`,
            category: 'stock',
            severity: ex.days_left < 0 ? 'danger' : 'warning',
            title:
              ex.days_left < 0
                ? `Lô hàng đã quá hạn: ${ex.name}`
                : `Lô hàng sắp hết hạn (${ex.days_left} ngày): ${ex.name}`,
            body: `Lô ${ex.batch_code || '—'} · HSD ${ex.expiry_date}`,
            href: '/kho',
            created_at: nowIso,
          });
        }
      }),
    );
  }

  if (hasUserPermission(user, 'blog')) {
    tasks.push(
      db
        .prepare(
          `SELECT id, title, created_at FROM blog_posts
           WHERE status = 'review' ORDER BY id DESC LIMIT 10`,
        )
        .all<{ id: number; title: string; created_at: string }>()
        .then((res) => {
          for (const p of res.results) {
            items.push({
              key: `blog.review:${p.id}`,
              category: 'blog',
              severity: 'info',
              title: 'Bài Cẩm nang AI chờ duyệt',
              body: p.title,
              href: `/bai-viet/${p.id}`,
              created_at: p.created_at,
            });
          }
        }),
    );

    tasks.push(
      db
        .prepare(
          `SELECT id, status, message, created_at FROM blog_runs
           WHERE status IN ('error', 'rejected') AND date(created_at, '+7 hours') >= date('now', '+7 hours', '-7 days')
           ORDER BY id DESC LIMIT 5`,
        )
        .all<{ id: number; status: string; message: string; created_at: string }>()
        .then((res) => {
          for (const r of res.results) {
            items.push({
              key: `blog.run_error:${r.id}`,
              category: 'blog',
              severity: 'danger',
              title: r.status === 'rejected' ? 'Bài AI viết tự động chưa đạt chuẩn' : 'AI viết bài gặp lỗi',
              body: r.message || 'Kiểm tra nhật ký viết bài tự động',
              href: '/bai-viet/tu-dong',
              created_at: r.created_at,
            });
          }
        }),
    );
  }

  await Promise.all(tasks);
  return items;
}

const markReadBody = z.object({
  key: z.string().trim().min(3).max(160).optional(),
  keys: z.array(z.string().trim().min(3).max(160)).max(100).optional(),
});

route('GET', '/notifications', async ({ env, user }) => {
  const [rawItems, readRows] = await Promise.all([
    collectPermittedItems(env.DB, user),
    env.DB.prepare('SELECT notif_key FROM admin_notification_reads WHERE user_id = ?').bind(user.id).all<{ notif_key: string }>(),
  ]);
  const readSet = new Set(readRows.results.map((r) => r.notif_key));
  const items: AdminNotificationItem[] = rawItems.map((it) => ({
    ...it,
    is_read: readSet.has(it.key),
  }));
  items.sort((a, b) => Number(a.is_read) - Number(b.is_read) || b.created_at.localeCompare(a.created_at));
  const limited = items.slice(0, 40);
  const unread_count = items.reduce((acc, it) => acc + (it.is_read ? 0 : 1), 0);
  return ok({ unread_count, total_count: items.length, items: limited });
});

route('POST', '/notifications/read', async ({ env, req, user }) => {
  const body = await parseBody(req, markReadBody, 8192);
  const keys = [...new Set([...(body.key ? [body.key] : []), ...(body.keys ?? [])])];
  if (keys.length === 0) throw new ApiError(422, 'VALIDATION', 'Thiếu mã thông báo cần đánh dấu.');
  await env.DB.batch(
    keys.map((k) =>
      env.DB.prepare(
        "INSERT OR IGNORE INTO admin_notification_reads (user_id, notif_key, read_at) VALUES (?, ?, datetime('now'))",
      ).bind(user.id, k),
    ),
  );
  return ok({ marked: keys.length });
});

route('POST', '/notifications/read-all', async ({ env, user }) => {
  const rawItems = await collectPermittedItems(env.DB, user);
  const keys = [...new Set(rawItems.map((it) => it.key))];
  if (keys.length > 0) {
    await env.DB.batch(
      keys.map((k) =>
        env.DB.prepare(
          "INSERT OR IGNORE INTO admin_notification_reads (user_id, notif_key, read_at) VALUES (?, ?, datetime('now'))",
        ).bind(user.id, k),
      ),
    );
  }
  return ok({ marked: keys.length });
});
