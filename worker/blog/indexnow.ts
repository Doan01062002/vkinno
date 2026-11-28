// Gửi thông báo URL mới/vừa cập nhật tới IndexNow (Bing, Cốc Cốc, công cụ hỗ trợ chuẩn IndexNow).
// Chỉ chạy khi biến môi trường `INDEXNOW_KEY` được cấu hình, không làm gián đoạn luồng đăng bài hoặc test.
import type { Env } from '../lib/env';

const SITE_HOST = 'vkinno.vn';

export async function notifyIndexNow(env: Env, urlList: readonly string[]): Promise<void> {
  const key = (env.INDEXNOW_KEY || '').trim();
  const urls = [...new Set(urlList.map((u) => u.trim()).filter((u) => u.startsWith(`https://${SITE_HOST}`)))];
  if (!key || urls.length === 0) return;

  try {
    await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host: SITE_HOST,
        key,
        keyLocation: `https://${SITE_HOST}/${key}.txt`,
        urlList: urls,
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch (e) {
    console.warn('[indexnow] Gửi ping thất bại:', e instanceof Error ? e.message : e);
  }
}

export function scheduleIndexNow(env: Env, urls: readonly string[], ctx?: ExecutionContext): void {
  if (!(env.INDEXNOW_KEY || '').trim() || urls.length === 0) return;
  const work = notifyIndexNow(env, urls);
  if (ctx) ctx.waitUntil(work);
  else void work;
}
