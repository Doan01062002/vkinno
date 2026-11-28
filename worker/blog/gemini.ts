// Gọi Gemini API (Google AI Studio) bằng fetch thuần: generateContent, đầu ra JSON.
// Tài liệu tra 16/11/2026: https://aistudio.google.com/api-reference/generate-content

export class GeminiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = 'GeminiError';
  }
}

export interface GeminiResult {
  text: string;
  finishReason: string;
  usage: { prompt: number; output: number; thoughts: number };
  modelVersion: string;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType?: string; data?: string };
}

interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  modelVersion?: string;
  error?: { message?: string; status?: string };
}

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const MODEL_RE = /^[a-z0-9][a-z0-9.\-]{1,63}$/;

async function post(apiKey: string, model: string, body: unknown, timeoutMs: number): Promise<Response> {
  return fetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** Thông điệp lỗi gọn từ phản hồi lỗi của Gemini (không lộ khoá). */
async function errorText(res: Response): Promise<string> {
  try {
    const j = (await res.json()) as GeminiResponse;
    return j.error?.message?.slice(0, 300) || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

/**
 * Sinh nội dung JSON. Nếu API từ chối `thinkingConfig` (HTTP 400 nhắc tới thinking) thì gửi lại một lần
 * không có trường này. Ném GeminiError khi HTTP lỗi, bị chặn, hoặc dừng không phải `STOP`.
 */
export async function generateJson(opts: {
  apiKey: string;
  model: string;
  system: string;
  prompt: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
}): Promise<GeminiResult> {
  if (!MODEL_RE.test(opts.model)) throw new GeminiError(`Tên model không hợp lệ: ${opts.model}`, 400);
  const base = {
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: [{ role: 'user', parts: [{ text: opts.prompt }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      maxOutputTokens: opts.maxOutputTokens ?? 32768,
    } as Record<string, unknown>,
  };
  const withThinking = {
    ...base,
    generationConfig: { ...base.generationConfig, thinkingConfig: { thinkingLevel: 'LOW' } },
  };
  const timeout = opts.timeoutMs ?? 180_000;
  let res = await post(opts.apiKey, opts.model, withThinking, timeout);
  if (res.status === 400) {
    const msg = await errorText(res);
    if (!/thinking/i.test(msg)) throw new GeminiError(`Gemini từ chối yêu cầu: ${msg}`, 400);
    res = await post(opts.apiKey, opts.model, base, timeout);
  }
  if (!res.ok) throw new GeminiError(`Gemini lỗi ${res.status}: ${await errorText(res)}`, res.status);
  const data = (await res.json()) as GeminiResponse;
  if (data.promptFeedback?.blockReason) {
    throw new GeminiError(`Gemini chặn yêu cầu: ${data.promptFeedback.blockReason}`, 422);
  }
  const cand = data.candidates?.[0];
  const finishReason = cand?.finishReason ?? 'UNKNOWN';
  const text = (cand?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
  if (finishReason !== 'STOP') {
    throw new GeminiError(`Gemini dừng bất thường (${finishReason})${finishReason === 'MAX_TOKENS' ? ': bài bị cắt cụt' : ''}`, 502);
  }
  if (!text.trim()) throw new GeminiError('Gemini trả về nội dung rỗng', 502);
  return {
    text,
    finishReason,
    modelVersion: data.modelVersion ?? opts.model,
    usage: {
      prompt: data.usageMetadata?.promptTokenCount ?? 0,
      output: data.usageMetadata?.candidatesTokenCount ?? 0,
      thoughts: data.usageMetadata?.thoughtsTokenCount ?? 0,
    },
  };
}

/** Lấy JSON từ chuỗi trả về (bỏ rào ```json nếu có). */
export function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a !== -1 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error('Không đọc được JSON từ Gemini');
  }
}

export interface GeminiImageResult {
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  modelVersion: string;
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** Sinh ảnh từ Gemini Image model (ví dụ gemini-3.1-flash-image) theo chuẩn responseModalities: ["IMAGE"]. */
export async function generateImage(opts: {
  apiKey: string;
  model: string;
  prompt: string;
  aspectRatio?: string;
  timeoutMs?: number;
}): Promise<GeminiImageResult> {
  if (!MODEL_RE.test(opts.model)) throw new GeminiError(`Tên model ảnh không hợp lệ: ${opts.model}`, 400);
  const timeout = opts.timeoutMs ?? 120_000;
  const aspectRatio = opts.aspectRatio || '16:9';
  const withSize = {
    contents: [{ role: 'user', parts: [{ text: opts.prompt }] }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio, imageSize: '1K' },
    },
  };
  const fallbackBody = {
    contents: [{ role: 'user', parts: [{ text: opts.prompt }] }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio },
    },
  };

  let res = await post(opts.apiKey, opts.model, withSize, timeout);
  if (res.status === 400) {
    const msg = await errorText(res);
    if (/imageSize|imageConfig/i.test(msg)) {
      res = await post(opts.apiKey, opts.model, fallbackBody, timeout);
    } else {
      throw new GeminiError(`Gemini từ chối tạo ảnh: ${msg}`, 400);
    }
  }
  if (!res.ok) throw new GeminiError(`Gemini ảnh lỗi ${res.status}: ${await errorText(res)}`, res.status);
  const data = (await res.json()) as GeminiResponse;
  if (data.promptFeedback?.blockReason) {
    throw new GeminiError(`Gemini chặn ảnh: ${data.promptFeedback.blockReason}`, 422);
  }
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const img = parts.find((p) => p.inlineData?.data);
  if (!img?.inlineData?.data) throw new GeminiError('Gemini không trả về dữ liệu ảnh', 502);
  const rawType = (img.inlineData.mimeType || 'image/png').toLowerCase();
  const mimeType: 'image/png' | 'image/jpeg' | 'image/webp' =
    rawType === 'image/jpeg' || rawType === 'image/webp' ? rawType : 'image/png';
  return {
    bytes: decodeBase64(img.inlineData.data),
    mimeType,
    modelVersion: data.modelVersion ?? opts.model,
  };
}

const CF_MODEL_RE = /^@cf\/[a-zA-Z0-9._/-]+$/;

/** Sinh ảnh từ Cloudflare Workers AI (hỗ trợ cả FLUX.2 multipart 16:9 và FLUX.1 JSON). */
export async function generateCloudflareImage(opts: {
  accountId: string;
  apiToken: string;
  model: string;
  prompt: string;
  steps?: number;
  width?: number;
  height?: number;
  timeoutMs?: number;
}): Promise<GeminiImageResult> {
  if (!CF_MODEL_RE.test(opts.model)) throw new GeminiError(`Tên model Cloudflare AI không hợp lệ: ${opts.model}`, 400);
  const timeout = opts.timeoutMs ?? 120_000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  const isFlux2 = opts.model.includes('flux-2');
  const url = `https://api.cloudflare.com/client/v4/accounts/${opts.accountId}/ai/run/${opts.model}`;
  try {
    let res: Response;
    if (isFlux2) {
      const form = new FormData();
      form.append('prompt', opts.prompt);
      form.append('width', String(opts.width ?? 1024));
      form.append('height', String(opts.height ?? 576));
      if (!opts.model.includes('flux-2-klein-4b')) {
        form.append('steps', String(opts.steps ?? 4));
      }
      res = await fetch(url, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { Authorization: `Bearer ${opts.apiToken}` },
        body: form,
      });
    } else {
      res = await fetch(url, {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          Authorization: `Bearer ${opts.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: opts.prompt,
          steps: opts.steps ?? 4,
        }),
      });
    }
    if (!res.ok) {
      throw new GeminiError(`Cloudflare AI ảnh lỗi ${res.status}: ${await errorText(res)}`, res.status);
    }
    const data = (await res.json()) as { success?: boolean; result?: { image?: string }; errors?: { message?: string }[] };
    const b64 = data.result?.image;
    if (!b64) {
      const errMsg = data.errors?.[0]?.message || 'Cloudflare AI không trả về dữ liệu ảnh';
      throw new GeminiError(errMsg, 502);
    }
    const bytes = decodeBase64(b64);
    const isJpeg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
    return {
      bytes,
      mimeType: isJpeg ? 'image/jpeg' : 'image/png',
      modelVersion: opts.model,
    };
  } catch (e) {
    if (e instanceof GeminiError) throw e;
    if ((e as Error).name === 'AbortError') throw new GeminiError('Cloudflare AI quá thời gian tạo ảnh', 504);
    throw new GeminiError(`Lỗi kết nối Cloudflare AI: ${(e as Error).message}`, 502);
  } finally {
    clearTimeout(timer);
  }
}
