import { z } from 'zod';
import { columnMapSchema } from '../../src/shared/marketplace';
import { ALL_PERMISSIONS, resolveEffectivePermissions, type PermissionKey } from '../../src/shared/permissions';
import type { Env } from '../lib/env';
import { pageQuerySchema } from '../../src/shared/schemas';
import { isCheckError } from '../lib/db-errors';
import { ApiError, ok, parseBody, parseQuery } from '../lib/http';
import { hashPassword, type Role } from './auth';
import { auditStmt } from './audit';
import { route } from './router';
import { latestBackup, runBackup } from './scheduled';

// ---------------------------------------------------------------------------
// Cài đặt (chỉ khoá trong danh sách trắng; khoá cũ của website không bao giờ lộ ra)
// ---------------------------------------------------------------------------

const text = (max: number) => z.string().trim().max(max);

const SETTING_SCHEMAS = {
  'company.name': text(200),
  'company.address': text(500),
  'company.phone': text(30),
  'company.tax_code': text(20),
  'company.bank_account': text(40),
  'company.bank_name': text(100),
  'print.invoice_footer': text(500),
  'print.show_logo': z.boolean(),
  'telegram.enabled': z.boolean(),
  'import.columns.SHOPEE': columnMapSchema,
  'import.columns.TIKTOK': columnMapSchema,
} as const;

type SettingKey = keyof typeof SETTING_SCHEMAS;
const SETTING_KEYS = Object.keys(SETTING_SCHEMAS) as SettingKey[];

const settingsInput = z
  .strictObject(Object.fromEntries(SETTING_KEYS.map((k) => [k, SETTING_SCHEMAS[k].optional()])))
  .refine((o) => Object.values(o).some((v) => v !== undefined), 'Cần ít nhất một khoá cài đặt');

/** Đọc các khoá cài đặt (giá trị JSON đã parse; chưa lưu hoặc hỏng → null). */
async function readSettings(env: Env, keys: readonly SettingKey[]): Promise<Record<string, unknown>> {
  const placeholders = keys.map(() => '?').join(',');
  const rows = await env.DB.prepare(`SELECT key, value FROM app_settings WHERE key IN (${placeholders})`)
    .bind(...keys)
    .all<{ key: string; value: string }>();
  const stored = new Map(rows.results.map((r) => [r.key, r.value]));
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    let v: unknown = null;
    const raw = stored.get(k);
    if (raw !== undefined) {
      try {
        v = JSON.parse(raw);
      } catch {
        v = null;
      }
    }
    out[k] = v;
  }
  return out;
}

route('GET', '/settings', async ({ env }) => ok(await readSettings(env, SETTING_KEYS)), { role: 'ADMIN' });

/** Thông tin in phiếu (company.*, print.*) cho mọi vai trò — không chứa khoá nhạy cảm. */
const PRINT_KEYS = SETTING_KEYS.filter((k) => k.startsWith('company.') || k.startsWith('print.'));
route('GET', '/settings/print', async ({ env }) => ok(await readSettings(env, PRINT_KEYS)));

route(
  'PUT',
  '/settings',
  async ({ env, req, user }) => {
    const input = (await parseBody(req, settingsInput)) as Record<string, unknown>;
    const keys = SETTING_KEYS.filter((k) => input[k] !== undefined);
    await env.DB.batch([
      ...keys.map((k) =>
        env.DB.prepare(
          `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        ).bind(k, JSON.stringify(input[k])),
      ),
      auditStmt(env.DB, user.id, 'settings.update', 'settings', 'app', { keys }),
    ]);
    return ok({ updated: keys });
  },
  { role: 'ADMIN' },
);

// ---------------------------------------------------------------------------
// Tài khoản
// ---------------------------------------------------------------------------

const USER_QUERY = `SELECT u.id, u.email, u.name, u.role, u.is_active, p.permissions_json, u.last_login_at, u.created_at
  FROM users u LEFT JOIN user_permissions p ON p.user_id = u.id`;
const passwordSchema = z.string().min(10).max(200);
const nameSchema = z.string().trim().min(1).max(100);
const roleSchema = z.enum(['ADMIN', 'STAFF']);

interface RawUserRow {
  id: number;
  email: string;
  name: string;
  role: Role;
  is_active: number;
  permissions_json: string | null;
  last_login_at: string | null;
  created_at: string;
}

function presentUser(u: RawUserRow) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    is_active: u.is_active,
    last_login_at: u.last_login_at,
    created_at: u.created_at,
    permissions: resolveEffectivePermissions(u.role, u.permissions_json),
    has_custom_permissions: Boolean(u.permissions_json),
  };
}

const userCreateInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: nameSchema,
  role: roleSchema,
  password: passwordSchema,
});
const userUpdateInput = z.object({ name: nameSchema, role: roleSchema, is_active: z.boolean() });
const userPermissionsInput = z.object({
  permissions: z.array(z.enum(ALL_PERMISSIONS)).max(ALL_PERMISSIONS.length).nullable(),
});

const lastAdmin = () =>
  new ApiError(409, 'LAST_ADMIN', 'Không thể hạ quyền hoặc khoá quản trị viên cuối cùng.');
const selfAdminLocked = () =>
  new ApiError(
    409,
    'SELF_ADMIN_LOCKED',
    'Tài khoản quản trị đang đăng nhập không thể tự đổi xuống Nhân viên hoặc tự khoá.',
  );

function parseUserId(params: Record<string, string>): number {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id < 1) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy tài khoản.');
  return id;
}

route(
  'GET',
  '/users',
  async ({ env }) => {
    const rows = await env.DB.prepare(`${USER_QUERY} ORDER BY u.id`).all<RawUserRow>();
    return ok({ items: rows.results.map(presentUser) });
  },
  { role: 'ADMIN' },
);

route(
  'POST',
  '/users',
  async ({ env, req, user }) => {
    const input = await parseBody(req, userCreateInput, 4096);
    const hash = await hashPassword(input.password);
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO users (email, name, role, password_hash) VALUES (?, ?, ?, ?)').bind(
          input.email,
          input.name,
          input.role,
          hash,
        ),
        env.DB.prepare(
          `INSERT INTO audit_logs (user_id, action, entity, entity_id, detail_json)
           VALUES (?, 'user.create', 'user', (SELECT CAST(id AS TEXT) FROM users WHERE email = ?), ?)`,
        ).bind(user.id, input.email, JSON.stringify({ email: input.email, role: input.role })),
      ]);
    } catch (e) {
      if (e instanceof Error && e.message.includes('UNIQUE constraint failed') && e.message.includes('users.email')) {
        throw new ApiError(409, 'DUPLICATE_EMAIL', 'Email này đã được sử dụng.');
      }
      throw e;
    }
    const row = await env.DB.prepare(`${USER_QUERY} WHERE u.email = ?`)
      .bind(input.email)
      .first<RawUserRow>();
    return ok(presentUser(row!), 201);
  },
  { role: 'ADMIN' },
);

route(
  'PUT',
  '/users/:id',
  async ({ env, req, user, params }) => {
    const id = parseUserId(params);
    const input = await parseBody(req, userUpdateInput, 4096);
    const active = input.is_active ? 1 : 0;
    const existing = await env.DB.prepare('SELECT id, role FROM users WHERE id = ?')
      .bind(id)
      .first<{ id: number; role: Role }>();
    if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy tài khoản.');

    if (id === user.id && existing.role === 'ADMIN' && (input.role !== 'ADMIN' || active === 0)) {
      const admins = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM users WHERE role = 'ADMIN' AND is_active = 1",
      ).first<{ n: number }>();
      if ((admins?.n ?? 0) <= 1) throw lastAdmin();
      throw selfAdminLocked();
    }

    const stmts = [
      env.DB.prepare('UPDATE users SET name = ?, role = ?, is_active = ? WHERE id = ?').bind(
        input.name,
        input.role,
        active,
        id,
      ),
      ...(input.role === 'ADMIN' ? [env.DB.prepare('DELETE FROM user_permissions WHERE user_id = ?').bind(id)] : []),
    ];
    if (input.role !== 'ADMIN' || active === 0) {
      stmts.push(
        env.DB.prepare(
          `UPDATE users SET role = CASE WHEN (SELECT COUNT(*) FROM users WHERE role = 'ADMIN' AND is_active = 1) = 0
                                        THEN 'INVALID' ELSE role END WHERE id = ?`,
        ).bind(id),
      );
    }
    stmts.push(
      auditStmt(env.DB, user.id, 'user.update', 'user', id, {
        name: input.name,
        role: input.role,
        is_active: input.is_active,
      }),
    );
    try {
      await env.DB.batch(stmts);
    } catch (e) {
      if (isCheckError(e)) throw lastAdmin();
      throw e;
    }
    const updated = await env.DB.prepare(`${USER_QUERY} WHERE u.id = ?`)
      .bind(id)
      .first<RawUserRow>();
    return ok(presentUser(updated!));
  },
  { role: 'ADMIN' },
);

route(
  'PUT',
  '/users/:id/permissions',
  async ({ env, req, user, params }) => {
    const id = parseUserId(params);
    const { permissions } = await parseBody(req, userPermissionsInput, 8192);
    const existing = await env.DB.prepare(`${USER_QUERY} WHERE u.id = ?`)
      .bind(id)
      .first<RawUserRow>();
    if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy tài khoản.');
    if (existing.role === 'ADMIN') {
      throw new ApiError(422, 'INVALID_STATE', 'Tài khoản Quản trị mặc định có toàn quyền.');
    }
    const clean: PermissionKey[] | null = permissions === null ? null : [...new Set(permissions)];
    await env.DB.batch([
      clean === null
        ? env.DB.prepare('DELETE FROM user_permissions WHERE user_id = ?').bind(id)
        : env.DB
            .prepare(
              `INSERT INTO user_permissions (user_id, permissions_json, updated_at) VALUES (?, ?, datetime('now'))
               ON CONFLICT(user_id) DO UPDATE SET permissions_json = excluded.permissions_json, updated_at = excluded.updated_at`,
            )
            .bind(id, JSON.stringify(clean)),
      auditStmt(env.DB, user.id, 'user.permissions.update', 'user', id, {
        email: existing.email,
        permissions: clean ?? 'DEFAULT_STAFF',
      }),
    ]);
    const updated = await env.DB.prepare(`${USER_QUERY} WHERE u.id = ?`)
      .bind(id)
      .first<RawUserRow>();
    return ok(presentUser(updated!));
  },
  { role: 'ADMIN' },
);

route(
  'POST',
  '/users/:id/reset-password',
  async ({ env, req, user, params }) => {
    const id = parseUserId(params);
    const { password } = await parseBody(req, z.object({ password: passwordSchema }), 4096);
    const existing = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
    if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy tài khoản.');
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(password), id),
      auditStmt(env.DB, user.id, 'user.reset_password', 'user', id),
    ]);
    return ok({});
  },
  { role: 'ADMIN' },
);

// ---------------------------------------------------------------------------
// Nhật ký thao tác
// ---------------------------------------------------------------------------

const vnDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày phải có dạng YYYY-MM-DD');
const auditQuery = pageQuerySchema.pick({ page: true, page_size: true, q: true }).extend({
  user_id: z.coerce.number().int().min(1).optional(),
  entity: z.string().trim().min(1).max(64).optional(),
  action_prefix: z.string().trim().min(1).max(64).optional(),
  from: vnDate.optional(),
  to: vnDate.optional(),
});

route(
  'GET',
  '/audit-logs',
  async ({ env, url }) => {
    const q = parseQuery(url, auditQuery);
    const where = `WHERE (?1 IS NULL OR a.user_id = ?1)
      AND (?2 IS NULL OR a.entity = ?2)
      AND (?3 IS NULL OR a.created_at >= datetime(?3, '-7 hours'))
      AND (?4 IS NULL OR a.created_at < datetime(?4, '+1 day', '-7 hours'))
      AND (?5 IS NULL OR a.action LIKE ?5 || '%')
      AND (?6 IS NULL OR a.action LIKE '%' || ?6 || '%' OR a.entity_id LIKE '%' || ?6 || '%'
           OR a.detail_json LIKE '%' || ?6 || '%' OR COALESCE(u.name, '') LIKE '%' || ?6 || '%')`;
    const f = [
      q.user_id ?? null,
      q.entity ?? null,
      q.from ?? null,
      q.to ?? null,
      q.action_prefix ?? null,
      q.q || null,
    ];
    const [items, total, actors] = await env.DB.batch([
      env.DB.prepare(
        `SELECT a.id, a.user_id, u.name AS user_name, u.role AS user_role, a.action, a.entity, a.entity_id, a.detail_json, a.created_at
         FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ${where}
         ORDER BY a.id DESC LIMIT ?7 OFFSET ?8`,
      ).bind(...f, q.page_size, (q.page - 1) * q.page_size),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ${where}`).bind(...f),
      env.DB.prepare('SELECT id, name, role FROM users ORDER BY name, id'),
    ]);
    return ok({
      items: items.results,
      total: (total.results[0] as { n: number }).n,
      page: q.page,
      page_size: q.page_size,
      actors: actors.results,
    });
  },
  { permission: 'audit' },
);

// ---------------------------------------------------------------------------
// Sao lưu
// ---------------------------------------------------------------------------

route(
  'POST',
  '/backup/run',
  async ({ env, user }) => {
    const result = await runBackup(env);
    await env.DB.batch([auditStmt(env.DB, user.id, 'backup.run', 'backup', result.key, { bytes: result.bytes })]);
    return ok(result);
  },
  { role: 'ADMIN' },
);

route('GET', '/backup/latest', async ({ env }) => ok(await latestBackup(env)), { role: 'ADMIN' });
