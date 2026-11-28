/// <reference types="@cloudflare/workers-types" />
// Bộ chuyển R2Bucket lưu thẳng ra ổ đĩa VPS/local (thay cho R2 đám mây).
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, relative, resolve, sep } from 'node:path';

interface StoredMeta {
  size: number;
  uploaded: string;
  httpMetadata?: R2HTTPMetadata;
  customMetadata?: Record<string, string>;
}

const MIME_BY_EXT: Record<string, string> = {
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gz': 'application/gzip',
  '.json': 'application/json; charset=utf-8',
};

async function toBytes(value: unknown): Promise<Uint8Array> {
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer);
  }
  if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  if (value instanceof ReadableStream) return new Uint8Array(await new Response(value).arrayBuffer());
  if (value == null) return new Uint8Array();
  throw new Error('Kiểu dữ liệu R2 không được hỗ trợ khi lưu đĩa');
}

function assertSafeKey(rawKey: string): string {
  const key = rawKey.replace(/^\/+/, '');
  if (!key || key.includes('..') || key.includes('\\') || key.includes('\0') || key.endsWith('.meta.json')) {
    throw new Error(`Khoá tệp không hợp lệ: ${rawKey}`);
  }
  return key;
}

function resolveInside(root: string, key: string): string {
  const safe = assertSafeKey(key);
  const full = normalize(resolve(root, safe));
  if (!full.startsWith(root + sep)) throw new Error(`Đường dẫn vượt ngoài thư mục lưu trữ: ${safe}`);
  return full;
}

function atomicWrite(target: string, data: Uint8Array | string): void {
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${randomUUID()}`;
  writeFileSync(tmp, data);
  renameSync(tmp, target);
}

function readMeta(filePath: string): StoredMeta | null {
  if (!existsSync(filePath) || !statSync(filePath).isFile()) return null;
  const metaPath = `${filePath}.meta.json`;
  if (existsSync(metaPath)) {
    try {
      return JSON.parse(readFileSync(metaPath, 'utf8')) as StoredMeta;
    } catch {
      // Fallback sang stat bên dưới nếu sidecar bị hỏng.
    }
  }
  const st = statSync(filePath);
  const contentType = MIME_BY_EXT[extname(filePath).toLowerCase()];
  return {
    size: st.size,
    uploaded: st.mtime.toISOString(),
    httpMetadata: contentType ? { contentType } : {},
    customMetadata: {},
  };
}

function toR2ObjectMeta(key: string, m: StoredMeta) {
  return {
    key,
    size: m.size,
    uploaded: new Date(m.uploaded),
    httpMetadata: m.httpMetadata ?? {},
    customMetadata: m.customMetadata ?? {},
    etag: `${m.size}-${Date.parse(m.uploaded) || 0}`,
  };
}

function walkKeys(root: string, dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.includes('.tmp-')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkKeys(root, full, out);
    } else if (entry.isFile() && !entry.name.endsWith('.meta.json')) {
      out.push(relative(root, full).split(sep).join('/'));
    }
  }
}

/** Tạo R2Bucket lưu dữ liệu thật vào thư mục trên ổ đĩa. */
export function createDiskR2(dir: string): R2Bucket {
  const root = resolve(dir);
  mkdirSync(root, { recursive: true });

  const bucket = {
    async put(key: string, value: unknown, options?: R2PutOptions) {
      const target = resolveInside(root, key);
      const safeKey = assertSafeKey(key);
      const bytes = await toBytes(value);
      const meta: StoredMeta = {
        size: bytes.byteLength,
        uploaded: new Date().toISOString(),
        httpMetadata: options?.httpMetadata as R2HTTPMetadata | undefined,
        customMetadata: options?.customMetadata,
      };
      atomicWrite(target, bytes);
      atomicWrite(`${target}.meta.json`, JSON.stringify(meta));
      return toR2ObjectMeta(safeKey, meta);
    },

    async get(key: string) {
      let target: string;
      let safeKey: string;
      try {
        safeKey = assertSafeKey(key);
        target = resolveInside(root, safeKey);
      } catch {
        return null;
      }
      const meta = readMeta(target);
      if (!meta) return null;
      const bytes = new Uint8Array(readFileSync(target));
      const buf = () => bytes.slice().buffer as ArrayBuffer;
      return {
        ...toR2ObjectMeta(safeKey, meta),
        body: new Blob([buf()]).stream(),
        arrayBuffer: async () => buf(),
        text: async () => new TextDecoder().decode(bytes),
        json: async () => JSON.parse(new TextDecoder().decode(bytes)),
        blob: async () => new Blob([buf()]),
      };
    },

    async head(key: string) {
      let target: string;
      let safeKey: string;
      try {
        safeKey = assertSafeKey(key);
        target = resolveInside(root, safeKey);
      } catch {
        return null;
      }
      const meta = readMeta(target);
      return meta ? toR2ObjectMeta(safeKey, meta) : null;
    },

    async delete(keys: string | string[]) {
      for (const raw of Array.isArray(keys) ? keys : [keys]) {
        try {
          const target = resolveInside(root, raw);
          rmSync(target, { force: true });
          rmSync(`${target}.meta.json`, { force: true });
        } catch {
          // Bỏ qua khoá không hợp lệ khi xoá hàng loạt.
        }
      }
    },

    async list(options?: R2ListOptions) {
      const prefix = options?.prefix ?? '';
      const limit = options?.limit ?? 1000;
      const all: string[] = [];
      walkKeys(root, root, all);
      const filtered = all.filter((k) => k.startsWith(prefix)).sort();
      const start = options?.cursor ? Number(options.cursor) : 0;
      const objects = filtered
        .slice(start, start + limit)
        .map((k) => {
          const m = readMeta(resolveInside(root, k));
          return m ? toR2ObjectMeta(k, m) : null;
        })
        .filter((x): x is ReturnType<typeof toR2ObjectMeta> => x !== null);
      const truncated = filtered.length > start + limit;
      return {
        objects,
        truncated,
        cursor: truncated ? String(start + limit) : undefined,
        delimitedPrefixes: [] as string[],
      };
    },
  };

  return bucket as unknown as R2Bucket;
}
