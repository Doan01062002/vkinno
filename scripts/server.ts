/// <reference types="@cloudflare/workers-types" />
// Máy chủ chạy thật trên VPS Linux (Node 22+):
// - DB: SQLite WAL trên ổ đĩa (<DATA_DIR>/vkinno.sqlite), tự áp migration lúc khởi động
// - FILES: R2Bucket lưu thẳng vào <DATA_DIR>/files/ (không phụ thuộc Cloudflare R2)
// - ASSETS: phục vụ dist/ với cache tối ưu & Range bytes cho /videos/*
// - COMPRESS_IMAGE: nén ảnh tải lên thành WebP (tối đa 1600px, giảm ~70-90% dung lượng)
// - Cron tự động trong tiến trình: đồng bộ mỗi 15 phút & sao lưu/bài viết 02:00 giờ VN
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import worker from '../worker/index';
import type { CompressedImage, Env } from '../worker/lib/env';
import { hashPassword } from '../worker/admin/auth';
import { applyMigrations, createTestD1 } from '../test/d1-sqlite';
import { createDiskR2 } from './r2-disk';

const ROOT = process.cwd();
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = resolve(process.env.DATA_DIR || join(ROOT, '.data'));
const DIST_DIR = resolve(process.env.DIST_DIR || join(ROOT, 'dist'));
const FILES_DIR = join(DATA_DIR, 'files');
const DB_PATH = join(DATA_DIR, 'vkinno.sqlite');

const MAX_IMAGE_DIM = 1600;
const WEBP_QUALITY = 82;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.webmanifest': 'application/manifest+json',
};

/** Nén & co ảnh về WebP tối đa 1600px để tiết kiệm dung lượng VPS. */
export async function compressImageWithSharp(bytes: Uint8Array): Promise<CompressedImage | null> {
  const out = await sharp(Buffer.from(bytes))
    .rotate()
    .resize({ width: MAX_IMAGE_DIM, height: MAX_IMAGE_DIM, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY, effort: 4 })
    .toBuffer();
  return {
    bytes: new Uint8Array(out.buffer, out.byteOffset, out.byteLength),
    type: 'image/webp',
    ext: 'webp',
  };
}

/**
 * Lồng ảnh sản phẩm VKINNO thật (cutout PNG tách nền trong public/images/cutouts/<SKU>.png)
 * lên nền cảnh AI 16:9 (1280×720) kèm bóng đổ tự nhiên, xuất JPEG/PNG để bước nén tiếp xử lý.
 */
export async function compositeProductWithSharp(
  sceneBytes: Uint8Array,
  sku: string,
  position: 'right' | 'left' = 'right',
): Promise<Uint8Array | null> {
  const safeSku = sku.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeSku) return null;
  const distCutout = join(DIST_DIR, 'images', 'cutouts', `${safeSku}.png`);
  const pubCutout = join(ROOT, 'public', 'images', 'cutouts', `${safeSku}.png`);
  const cutoutPath = existsSync(distCutout) ? distCutout : existsSync(pubCutout) ? pubCutout : '';
  if (!cutoutPath) return null;

  const W = 1280;
  const H = 720;
  const bottleH = Math.round(H * 0.72);
  const bottleRes = await sharp(readFileSync(cutoutPath))
    .resize({ width: Math.round(W * 0.42), height: bottleH, fit: 'inside', withoutEnlargement: false })
    .png()
    .toBuffer({ resolveWithObject: true });

  const bw = bottleRes.info.width;
  const bh = bottleRes.info.height;
  const cx = position === 'left' ? Math.round(W * 0.24) : Math.round(W * 0.76);
  const left = Math.max(24, Math.min(W - bw - 24, cx - Math.round(bw / 2)));
  const top = Math.max(20, H - bh - 44);

  const shadowW = Math.max(80, Math.round(bw * 1.1));
  const shadowH = Math.max(26, Math.round(bh * 0.1));
  const shadowLeft = Math.max(0, left + Math.round((bw - shadowW) / 2));
  const shadowTop = Math.min(H - shadowH, top + bh - Math.round(shadowH * 0.58));
  const shadowSvg = Buffer.from(
    `<svg width="${shadowW}" height="${shadowH}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="s" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="rgba(8,14,26,0.62)"/>
          <stop offset="55%" stop-color="rgba(8,14,26,0.28)"/>
          <stop offset="100%" stop-color="rgba(8,14,26,0)"/>
        </radialGradient>
      </defs>
      <ellipse cx="${shadowW / 2}" cy="${shadowH / 2}" rx="${shadowW / 2}" ry="${shadowH / 2}" fill="url(#s)"/>
    </svg>`,
  );

  // Ánh sáng nền nhẹ sau chai sản phẩm để tách bạch rõ nét khỏi bối cảnh tối
  const glowW = Math.round(bw * 1.5);
  const glowH = Math.round(bh * 1.15);
  const glowLeft = Math.max(0, left + Math.round((bw - glowW) / 2));
  const glowTop = Math.max(0, top + Math.round((bh - glowH) / 2));
  const glowSvg = Buffer.from(
    `<svg width="${Math.min(glowW, W)}" height="${Math.min(glowH, H)}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="g" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="rgba(255,255,255,0.28)"/>
          <stop offset="100%" stop-color="rgba(255,255,255,0)"/>
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#g)"/>
    </svg>`,
  );

  const out = await sharp(Buffer.from(sceneBytes))
    .rotate()
    .resize(W, H, { fit: 'cover', position: 'centre' })
    .composite([
      { input: glowSvg, left: Math.min(glowLeft, W - 20), top: Math.min(glowTop, H - 20), blend: 'over' },
      { input: shadowSvg, left: Math.min(shadowLeft, W - 20), top: shadowTop, blend: 'over' },
      { input: bottleRes.data, left, top, blend: 'over' },
    ])
    .jpeg({ quality: 92 })
    .toBuffer();
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

/** Áp các migration chưa chạy vào SQLite (an toàn khi gọi lặp). */
export async function migrateDatabase(db: D1Database): Promise<string[]> {
  await db.exec(
    "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TEXT NOT NULL DEFAULT (datetime('now')))",
  );
  const done = new Set(
    (await db.prepare('SELECT name FROM d1_migrations').all<{ name: string }>()).results.map((r) => r.name),
  );
  const pending = readdirSync(join(ROOT, 'migrations'))
    .filter((f) => f.endsWith('.sql') && !done.has(f))
    .sort();
  for (const name of pending) {
    await applyMigrations(db, { filter: (f) => f === name });
    await db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(name).run();
  }
  return pending;
}

async function seedInitialAdmin(db: D1Database): Promise<void> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
  if ((row?.n ?? 0) > 0) return;
  const email = (process.env.INIT_ADMIN_EMAIL || process.env.DEV_ADMIN_EMAIL)?.trim().toLowerCase();
  const password = process.env.INIT_ADMIN_PASSWORD || process.env.DEV_ADMIN_PASSWORD;
  if (!email || !password || password.length < 10) {
    console.log(
      '[vkinno] Bảng users đang trống. Chạy `node scripts/create-admin.mjs <email> <tên> <mật-khẩu>` hoặc đặt INIT_ADMIN_EMAIL + INIT_ADMIN_PASSWORD (>= 10 ký tự).',
    );
    return;
  }
  await db
    .prepare("INSERT INTO users (email, name, role, password_hash) VALUES (?, ?, 'ADMIN', ?)")
    .bind(email, process.env.INIT_ADMIN_NAME?.trim() || 'Quản trị viên', await hashPassword(password))
    .run();
  console.log(`[vkinno] Đã khởi tạo tài khoản ADMIN: ${email}`);
}

function loadSessionSecret(): string {
  if (process.env.ADMIN_SESSION_SECRET?.trim()) return process.env.ADMIN_SESSION_SECRET.trim();
  const file = join(DATA_DIR, 'session-secret');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  const generated = randomBytes(32).toString('hex');
  writeFileSync(file, generated, { mode: 0o600 });
  return generated;
}

function cacheHeader(urlPath: string, ext: string): string {
  if (urlPath.startsWith('/_astro/')) return 'public, max-age=31536000, immutable';
  if (ext === '.html') return 'public, max-age=0, must-revalidate';
  if (['.png', '.jpg', '.jpeg', '.webp', '.svg', '.woff2', '.ico'].includes(ext)) return 'public, max-age=604800';
  return 'public, max-age=3600';
}

function createDiskAssets(distDir: string): Fetcher {
  return {
    async fetch(input: Request | string): Promise<Response> {
      const url = new URL(typeof input === 'string' ? input : input.url);
      let file = normalize(join(distDir, decodeURIComponent(url.pathname)));
      if (!file.startsWith(distDir + sep) && file !== distDir) {
        return new Response('Not found', { status: 404 });
      }
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
      if (!existsSync(file) || !statSync(file).isFile()) {
        const html404 = join(distDir, '404.html');
        if (existsSync(html404) && statSync(html404).isFile()) {
          return new Response(readFileSync(html404), {
            status: 404,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
        return new Response('Not found', { status: 404 });
      }
      const ext = extname(file).toLowerCase();
      return new Response(readFileSync(file), {
        headers: {
          'Content-Type': MIME[ext] ?? 'application/octet-stream',
          'Cache-Control': cacheHeader(url.pathname, ext),
        },
      });
    },
  } as unknown as Fetcher;
}

function requestUrl(req: IncomingMessage): string {
  const first = (h: string | string[] | undefined) => (Array.isArray(h) ? h[0] : h)?.split(',')[0].trim();
  const host = first(req.headers['x-forwarded-host']) || req.headers.host || `127.0.0.1:${PORT}`;
  const proto = first(req.headers['x-forwarded-proto']) || 'http';
  return `${proto}://${host}${req.url ?? '/'}`;
}

function toRequest(req: IncomingMessage): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    for (const value of Array.isArray(v) ? v : [v]) headers.append(k, value);
  }
  const forwardedIp = headers.get('x-forwarded-for')?.split(',')[0]?.trim() || headers.get('x-real-ip')?.trim();
  if (!headers.has('CF-Connecting-IP')) {
    headers.set('CF-Connecting-IP', forwardedIp || req.socket.remoteAddress || '127.0.0.1');
  }
  const method = req.method ?? 'GET';
  const hasBody = method !== 'GET' && method !== 'HEAD';
  return new Request(requestUrl(req), {
    method,
    headers,
    body: hasBody ? (Readable.toWeb(req) as unknown as ReadableStream) : undefined,
    // @ts-expect-error duplex là bắt buộc trên Node khi thân là stream.
    duplex: hasBody ? 'half' : undefined,
  });
}

async function writeResponse(res: ServerResponse, out: Response, method: string): Promise<void> {
  const headers: Record<string, string | string[]> = {};
  out.headers.forEach((value, key) => {
    if (key !== 'set-cookie') headers[key] = value;
  });
  const cookies = out.headers.getSetCookie();
  if (cookies.length) headers['set-cookie'] = cookies;
  res.writeHead(out.status, headers);
  if (method === 'HEAD' || !out.body) {
    res.end();
    return;
  }
  res.end(Buffer.from(await out.arrayBuffer()));
}

function startSchedulers(env: Env): () => void {
  let syncBusy = false;
  let dailyBusy = false;
  let lastDailyUtcDate = '';

  const runCron = async (cron: string) => {
    const pending: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => void pending.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    await worker.scheduled({ cron, scheduledTime: Date.now(), noRetry: () => {} } as ScheduledController, env, ctx);
    await Promise.allSettled(pending);
  };

  const syncTimer = setInterval(async () => {
    if (syncBusy) return;
    syncBusy = true;
    try {
      await runCron('*/15 * * * *');
    } catch (e) {
      console.error('[cron 15m] lỗi:', e);
    } finally {
      syncBusy = false;
    }
  }, 15 * 60_000);
  syncTimer.unref();

  // Kiểm tra mỗi phút: chạy đúng 1 lần/ngày lúc 19:00 UTC (02:00 giờ Việt Nam).
  const dailyTimer = setInterval(async () => {
    const now = new Date();
    const utcDate = now.toISOString().slice(0, 10);
    if (now.getUTCHours() !== 19 || now.getUTCMinutes() !== 0 || lastDailyUtcDate === utcDate || dailyBusy) return;
    lastDailyUtcDate = utcDate;
    dailyBusy = true;
    try {
      await runCron('0 19 * * *');
    } catch (e) {
      console.error('[cron daily] lỗi:', e);
    } finally {
      dailyBusy = false;
    }
  }, 60_000);
  dailyTimer.unref();

  return () => {
    clearInterval(syncTimer);
    clearInterval(dailyTimer);
  };
}

async function main(): Promise<void> {
  const envFile = process.env.ENV_FILE || join(ROOT, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(FILES_DIR, { recursive: true });

  const DB = createTestD1(DB_PATH);
  await DB.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  const applied = await migrateDatabase(DB);
  if (applied.length) console.log(`[vkinno] Đã áp migration: ${applied.join(', ')}`);
  await seedInitialAdmin(DB);

  if (process.argv.includes('--migrate-only')) {
    console.log(`[vkinno] Hoàn tất migration tại ${DB_PATH}`);
    return;
  }

  const env: Env = {
    DB,
    FILES: createDiskR2(FILES_DIR),
    ASSETS: createDiskAssets(DIST_DIR),
    COMPRESS_IMAGE: compressImageWithSharp,
    COMPOSITE_PRODUCT: compositeProductWithSharp,
    ADMIN_SESSION_SECRET: loadSessionSecret(),
    SEPAY_WEBHOOK_API_KEY: process.env.SEPAY_WEBHOOK_API_KEY || undefined,
    PANCAKE_WEBHOOK_SECRET: process.env.PANCAKE_WEBHOOK_SECRET || undefined,
    PANCAKE_API_KEY: process.env.PANCAKE_API_KEY || undefined,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY || undefined,
    CF_ACCOUNT_ID: process.env.CF_ACCOUNT_ID || undefined,
    CF_AI_TOKEN: process.env.CF_AI_TOKEN || undefined,
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || undefined,
    TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID || undefined,
    GOOGLE_SCRIPT_WEBHOOK_URL: process.env.GOOGLE_SCRIPT_WEBHOOK_URL || undefined,
    GOOGLE_SCRIPT_SECRET: process.env.GOOGLE_SCRIPT_SECRET || undefined,
    GOOGLE_SHEET_ID: process.env.GOOGLE_SHEET_ID || undefined,
    APPSHEET_APP_URL: process.env.APPSHEET_APP_URL || undefined,
  };

  const server = createServer(async (req, res) => {
    const pending: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => void pending.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    try {
      const out = await worker.fetch(toRequest(req), env, ctx);
      await writeResponse(res, out, req.method ?? 'GET');
    } catch (e) {
      console.error('[vkinno] Lỗi xử lý', req.method, req.url, e);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Lỗi máy chủ');
    }
    Promise.allSettled(pending).then((results) => {
      for (const r of results) if (r.status === 'rejected') console.error('[vkinno] waitUntil lỗi:', r.reason);
    });
  });

  const stopCron = startSchedulers(env);
  const shutdown = () => {
    stopCron();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  server.listen(PORT, HOST, () => {
    console.log(`[vkinno] Production server chạy tại http://${HOST}:${PORT} (DATA: ${DATA_DIR})`);
  });
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('server.ts')) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
