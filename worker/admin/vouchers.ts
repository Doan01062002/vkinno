// API quản trị chiến dịch khuyến mãi & E-Voucher mã đơn lẻ (2.000+ mã unique).
import {
  idSchema,
  voucherCampaignInput,
  voucherCodeListQuery,
  voucherGenerateInput,
  voucherImportInput,
} from '../../src/shared/schemas';
import { ApiError, ok, parseBody, parseQuery } from '../lib/http';
import { VOUCHER_CODE_RE, normalizeVoucherCode } from '../lib/vouchers';
import { auditStmt } from './audit';
import type { AdminCtx } from './auth';
import { route } from './router';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INSERT_CHUNK_SIZE = 40; // 40 * 2 params = 80 params/query (< giới hạn 100 params của D1)
const BATCH_STMT_LIMIT = 45;

function parseId(c: AdminCtx): number {
  const parsed = idSchema.safeParse(c.params.id);
  if (!parsed.success) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy chiến dịch.');
  return parsed.data;
}

async function ensureCampaign(db: D1Database, id: number) {
  const row = await db.prepare('SELECT * FROM voucher_campaigns WHERE id = ?').bind(id).first<Record<string, unknown>>();
  if (!row) throw new ApiError(404, 'CAMPAIGN_NOT_FOUND', 'Không tìm thấy chiến dịch khuyến mãi.');
  return row;
}

function randomCodePart(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

async function findExistingCodes(db: D1Database, codes: string[]): Promise<Set<string>> {
  const existing = new Set<string>();
  for (let i = 0; i < codes.length; i += 500) {
    const slice = codes.slice(i, i + 500);
    const res = await db
      .prepare('SELECT code FROM vouchers WHERE code IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(slice))
      .all<{ code: string }>();
    for (const r of res.results) existing.add(r.code);
  }
  return existing;
}

async function insertVoucherCodes(db: D1Database, campaignId: number, codes: string[]): Promise<void> {
  if (codes.length === 0) return;
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < codes.length; i += INSERT_CHUNK_SIZE) {
    const slice = codes.slice(i, i + INSERT_CHUNK_SIZE);
    const placeholders = slice.map(() => '(?, ?)').join(', ');
    const binds: unknown[] = [];
    for (const c of slice) {
      binds.push(campaignId, c);
    }
    stmts.push(db.prepare(`INSERT OR IGNORE INTO vouchers (campaign_id, code) VALUES ${placeholders}`).bind(...binds));
  }
  for (let i = 0; i < stmts.length; i += BATCH_STMT_LIMIT) {
    await db.batch(stmts.slice(i, i + BATCH_STMT_LIMIT));
  }
}

// ---------------------------------------------------------------------------
// Danh sách & Chi tiết chiến dịch
// ---------------------------------------------------------------------------

route(
  'GET',
  '/vouchers/campaigns',
  async ({ env }) => {
    const res = await env.DB.prepare(
      `SELECT c.*,
         (SELECT COUNT(*) FROM vouchers v WHERE v.campaign_id = c.id) AS total_codes,
         (SELECT COUNT(*) FROM vouchers v WHERE v.campaign_id = c.id AND v.status = 'UNUSED') AS unused_codes,
         (SELECT COUNT(*) FROM vouchers v WHERE v.campaign_id = c.id AND v.status = 'USED') AS used_codes,
         (SELECT COUNT(*) FROM vouchers v WHERE v.campaign_id = c.id AND v.status = 'DISABLED') AS disabled_codes,
         (SELECT COALESCE(SUM(o.total_amount), 0)
          FROM orders o
          WHERE o.order_status != 'CANCELLED'
            AND o.voucher_code IN (SELECT v.code FROM vouchers v WHERE v.campaign_id = c.id)) AS revenue_vnd
       FROM voucher_campaigns c
       ORDER BY c.id DESC`,
    ).all();
    return ok({ items: res.results });
  },
  { permission: 'vouchers' },
);

route(
  'GET',
  '/vouchers/campaigns/:id',
  async ({ env, params }) => {
    const id = idSchema.safeParse(params.id);
    if (!id.success) throw new ApiError(404, 'CAMPAIGN_NOT_FOUND', 'Không tìm thấy chiến dịch.');
    const row = await env.DB.prepare(
      `SELECT c.*,
         (SELECT COUNT(*) FROM vouchers v WHERE v.campaign_id = c.id) AS total_codes,
         (SELECT COUNT(*) FROM vouchers v WHERE v.campaign_id = c.id AND v.status = 'UNUSED') AS unused_codes,
         (SELECT COUNT(*) FROM vouchers v WHERE v.campaign_id = c.id AND v.status = 'USED') AS used_codes,
         (SELECT COUNT(*) FROM vouchers v WHERE v.campaign_id = c.id AND v.status = 'DISABLED') AS disabled_codes,
         (SELECT COALESCE(SUM(o.total_amount), 0)
          FROM orders o
          WHERE o.order_status != 'CANCELLED'
            AND o.voucher_code IN (SELECT v.code FROM vouchers v WHERE v.campaign_id = c.id)) AS revenue_vnd
       FROM voucher_campaigns c
       WHERE c.id = ?`,
    )
      .bind(id.data)
      .first();
    if (!row) throw new ApiError(404, 'CAMPAIGN_NOT_FOUND', 'Không tìm thấy chiến dịch.');
    return ok(row);
  },
  { permission: 'vouchers' },
);

route(
  'POST',
  '/vouchers/campaigns',
  async ({ env, req, user }) => {
    const input = await parseBody(req, voucherCampaignInput);
    const res = await env.DB.prepare(
      `INSERT INTO voucher_campaigns (
         name, partner_name, code_prefix, discount_type, discount_value, max_discount_vnd,
         min_order_vnd, free_shipping, exclude_combo, allowed_skus_json, max_uses_per_code,
         starts_at, expires_at, is_active, note, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        input.name,
        input.partner_name,
        input.code_prefix,
        input.discount_type,
        input.discount_value,
        input.max_discount_vnd ?? null,
        input.min_order_vnd,
        input.free_shipping,
        input.exclude_combo,
        JSON.stringify(input.allowed_skus),
        input.max_uses_per_code,
        input.starts_at ?? null,
        input.expires_at ?? null,
        input.is_active,
        input.note,
        user.id,
      )
      .run();
    const id = Number(res.meta.last_row_id);
    await auditStmt(env.DB, user.id, 'voucher_campaign.create', 'voucher_campaign', id, { name: input.name }).run();
    return ok({ id }, 201);
  },
  { permission: 'vouchers' },
);

route(
  'PUT',
  '/vouchers/campaigns/:id',
  async (c) => {
    const id = parseId(c);
    await ensureCampaign(c.env.DB, id);
    const input = await parseBody(c.req, voucherCampaignInput);
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE voucher_campaigns SET
           name = ?, partner_name = ?, code_prefix = ?, discount_type = ?, discount_value = ?,
           max_discount_vnd = ?, min_order_vnd = ?, free_shipping = ?, exclude_combo = ?,
           allowed_skus_json = ?, max_uses_per_code = ?, starts_at = ?, expires_at = ?,
           is_active = ?, note = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).bind(
        input.name,
        input.partner_name,
        input.code_prefix,
        input.discount_type,
        input.discount_value,
        input.max_discount_vnd ?? null,
        input.min_order_vnd,
        input.free_shipping,
        input.exclude_combo,
        JSON.stringify(input.allowed_skus),
        input.max_uses_per_code,
        input.starts_at ?? null,
        input.expires_at ?? null,
        input.is_active,
        input.note,
        id,
      ),
      auditStmt(c.env.DB, c.user.id, 'voucher_campaign.update', 'voucher_campaign', id, { name: input.name }),
    ]);
    return ok({ id });
  },
  { permission: 'vouchers' },
);

route(
  'POST',
  '/vouchers/campaigns/:id/toggle',
  async (c) => {
    const id = parseId(c);
    const cur = await ensureCampaign(c.env.DB, id);
    const next = cur.is_active === 1 ? 0 : 1;
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE voucher_campaigns SET is_active = ?, updated_at = datetime('now') WHERE id = ?").bind(
        next,
        id,
      ),
      auditStmt(c.env.DB, c.user.id, 'voucher_campaign.toggle', 'voucher_campaign', id, { is_active: next }),
    ]);
    return ok({ id, is_active: next });
  },
  { permission: 'vouchers' },
);

// ---------------------------------------------------------------------------
// Danh sách mã, Sinh mã hàng loạt, Import từ file & Export CSV
// ---------------------------------------------------------------------------

route(
  'GET',
  '/vouchers/campaigns/:id/codes',
  async (c) => {
    const id = parseId(c);
    await ensureCampaign(c.env.DB, id);
    const q = parseQuery(c.url, voucherCodeListQuery);
    const text = q.q ? q.q.trim().toUpperCase() : null;
    const where = `WHERE v.campaign_id = ?1
      AND (?2 IS NULL OR v.status = ?2)
      AND (?3 IS NULL OR v.code LIKE '%' || ?3 || '%' OR COALESCE(v.used_order_code, '') LIKE '%' || ?3 || '%' OR COALESCE(v.used_by_phone, '') LIKE '%' || ?3 || '%')`;
    const [items, total] = await c.env.DB.batch([
      c.env.DB.prepare(
        `SELECT v.id, v.campaign_id, v.code, v.status, v.used_count, v.used_order_code, v.used_by_phone, v.used_at, v.created_at
         FROM vouchers v ${where}
         ORDER BY v.id DESC LIMIT ?4 OFFSET ?5`,
      ).bind(id, q.status ?? null, text, q.page_size, (q.page - 1) * q.page_size),
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM vouchers v ${where}`).bind(id, q.status ?? null, text),
    ]);
    return ok({
      items: items.results,
      total: Number((total.results[0] as { n: number })?.n ?? 0),
      page: q.page,
      page_size: q.page_size,
    });
  },
  { permission: 'vouchers' },
);

route(
  'POST',
  '/vouchers/campaigns/:id/generate',
  async (c) => {
    const id = parseId(c);
    const campaign = await ensureCampaign(c.env.DB, id);
    const input = await parseBody(c.req, voucherGenerateInput);
    const rawPrefix = input.prefix || String(campaign.code_prefix || '');
    const sep = rawPrefix && !rawPrefix.endsWith('-') && !rawPrefix.endsWith('_') ? '-' : '';

    const candidateSet = new Set<string>();
    let safety = 0;
    while (candidateSet.size < input.count && safety < input.count * 5) {
      safety++;
      const code = `${rawPrefix}${sep}${randomCodePart(input.length)}`;
      if (VOUCHER_CODE_RE.test(code)) candidateSet.add(code);
    }

    const candidates = Array.from(candidateSet);
    const existing = await findExistingCodes(c.env.DB, candidates);
    const finalCodes = candidates.filter((code) => !existing.has(code));

    // Bù thêm nếu hiếm hoi bị trùng trong DB
    let extraSafety = 0;
    while (finalCodes.length < input.count && extraSafety < 500) {
      extraSafety++;
      const extra = `${rawPrefix}${sep}${randomCodePart(input.length)}`;
      if (!existing.has(extra) && !candidateSet.has(extra) && VOUCHER_CODE_RE.test(extra)) {
        const hit = await c.env.DB.prepare('SELECT 1 FROM vouchers WHERE code = ?').bind(extra).first();
        if (!hit) {
          candidateSet.add(extra);
          finalCodes.push(extra);
        }
      }
    }

    await insertVoucherCodes(c.env.DB, id, finalCodes);
    await auditStmt(c.env.DB, c.user.id, 'voucher.generate', 'voucher_campaign', id, {
      count: finalCodes.length,
      prefix: rawPrefix,
    }).run();

    return ok({ generated: finalCodes.length, codes: finalCodes }, 201);
  },
  { permission: 'vouchers' },
);

route(
  'POST',
  '/vouchers/campaigns/:id/import',
  async (c) => {
    const id = parseId(c);
    await ensureCampaign(c.env.DB, id);
    const input = await parseBody(c.req, voucherImportInput, 512 * 1024);

    const uniqueValid: string[] = [];
    const seenInPayload = new Set<string>();
    const invalidSamples: string[] = [];
    const duplicateSamples: string[] = [];
    let invalid = 0;
    let duplicates = 0;

    for (const raw of input.codes) {
      const code = normalizeVoucherCode(raw);
      if (!code) continue;
      if (!VOUCHER_CODE_RE.test(code)) {
        invalid++;
        if (invalidSamples.length < 10) invalidSamples.push(raw);
        continue;
      }
      if (seenInPayload.has(code)) {
        duplicates++;
        if (duplicateSamples.length < 10) duplicateSamples.push(code);
        continue;
      }
      seenInPayload.add(code);
      uniqueValid.push(code);
    }

    const existing = await findExistingCodes(c.env.DB, uniqueValid);
    const toInsert: string[] = [];
    for (const code of uniqueValid) {
      if (existing.has(code)) {
        duplicates++;
        if (duplicateSamples.length < 10) duplicateSamples.push(code);
      } else {
        toInsert.push(code);
      }
    }

    await insertVoucherCodes(c.env.DB, id, toInsert);
    await auditStmt(c.env.DB, c.user.id, 'voucher.import', 'voucher_campaign', id, {
      imported: toInsert.length,
      duplicates,
      invalid,
    }).run();

    return ok(
      {
        imported: toInsert.length,
        duplicates,
        invalid,
        invalid_samples: invalidSamples,
        duplicate_samples: duplicateSamples,
      },
      201,
    );
  },
  { permission: 'vouchers' },
);

route(
  'GET',
  '/vouchers/campaigns/:id/export',
  async (c) => {
    const id = parseId(c);
    await ensureCampaign(c.env.DB, id);
    const status = c.url.searchParams.get('status');
    const validStatus = status === 'UNUSED' || status === 'USED' || status === 'DISABLED' ? status : null;

    const rows = await c.env.DB.prepare(
      `SELECT code, status, used_count, COALESCE(used_order_code, '') AS used_order_code,
              COALESCE(used_by_phone, '') AS used_by_phone, COALESCE(used_at, '') AS used_at
       FROM vouchers
       WHERE campaign_id = ?1 AND (?2 IS NULL OR status = ?2)
       ORDER BY id ASC`,
    )
      .bind(id, validStatus)
      .all<{
        code: string;
        status: string;
        used_count: number;
        used_order_code: string;
        used_by_phone: string;
        used_at: string;
      }>();

    const escapeCsv = (v: unknown) => {
      const s = String(v ?? '');
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };

    const lines = [
      ['Mã E-Voucher', 'Trạng thái', 'Đã dùng', 'Mã đơn hàng', 'SĐT khách', 'Thời gian dùng'].join(','),
      ...rows.results.map((r) =>
        [r.code, r.status, r.used_count, r.used_order_code, r.used_by_phone, r.used_at].map(escapeCsv).join(','),
      ),
    ];

    const body = '\uFEFF' + lines.join('\r\n');
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="vouchers-campaign-${id}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  },
  { permission: 'vouchers', staffNonJson: true },
);

route(
  'POST',
  '/vouchers/codes/:id/toggle',
  async (c) => {
    const codeId = parseId(c);
    const row = await c.env.DB.prepare('SELECT id, code, status, campaign_id FROM vouchers WHERE id = ?')
      .bind(codeId)
      .first<{ id: number; code: string; status: string; campaign_id: number }>();
    if (!row) throw new ApiError(404, 'VOUCHER_NOT_FOUND', 'Không tìm thấy mã ưu đãi.');
    if (row.status === 'USED') {
      throw new ApiError(409, 'VOUCHER_USED', 'Mã này đã được sử dụng trên đơn hàng, không thể đổi trạng thái.');
    }
    const next = row.status === 'DISABLED' ? 'UNUSED' : 'DISABLED';
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE vouchers SET status = ? WHERE id = ?').bind(next, codeId),
      auditStmt(c.env.DB, c.user.id, 'voucher.toggle', 'voucher', codeId, { code: row.code, status: next }),
    ]);
    return ok({ id: codeId, code: row.code, status: next });
  },
  { permission: 'vouchers' },
);
