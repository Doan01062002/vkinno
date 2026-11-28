/// <reference types="@cloudflare/workers-types" />

export interface CompressedImage {
  bytes: Uint8Array;
  type: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'jpg' | 'png' | 'webp';
}

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /**
   * Lúc chạy có thể KHÔNG có khi môi trường chưa bật R2 (staging tạm chạy không R2): mọi chỗ dùng
   * phải qua `requireFiles()` hoặc kiểm tra `if (!env.FILES)` trước.
   */
  FILES: R2Bucket;
  /** Tuỳ chọn trên Node/VPS: nén & đổi kích thước ảnh khi tải lên để tiết kiệm dung lượng ổ đĩa. */
  COMPRESS_IMAGE?: (bytes: Uint8Array, mimeType: string) => Promise<CompressedImage | null>;
  /** Tuỳ chọn trên Node/VPS: lồng ảnh cắt nền sản phẩm VKINNO thật vào ảnh AI (1280×720 WebP). */
  COMPOSITE_PRODUCT?: (
    sceneBytes: Uint8Array,
    sku: string,
    position?: 'right' | 'left',
  ) => Promise<Uint8Array | null>;
  ADMIN_PASSWORD?: string;
  ADMIN_SESSION_SECRET?: string;
  SEPAY_WEBHOOK_API_KEY?: string;
  /** Giá trị header `X-VK-Key` mà webhook Pancake POS phải gửi kèm. */
  PANCAKE_WEBHOOK_SECRET?: string;
  /** Khoá Pancake POS Open API (Cấu hình → Ứng dụng → API KEY) cho đối soát + đẩy tồn. */
  PANCAKE_API_KEY?: string;
  /** Khoá Gemini API (Google AI Studio) cho tự viết bài cẩm nang. */
  GEMINI_API_KEY?: string;
  /** Cloudflare Workers AI (miễn phí 10.000 Neurons/ngày) để tạo ảnh bìa AI. */
  CF_ACCOUNT_ID?: string;
  CF_AI_TOKEN?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  GOOGLE_SCRIPT_WEBHOOK_URL?: string;
  GOOGLE_SCRIPT_SECRET?: string;
  GOOGLE_SHEET_ID?: string;
  APPSHEET_APP_URL?: string;
}
