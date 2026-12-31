import { ImagePlus, Loader2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { useToast } from '../../components/Toast';
import { apiFetch } from '../../lib/api';

const MAX_RAW_BYTES = 20 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_DIM = 1600;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Co kích thước (tối đa 1600px) và nén WebP phía trình duyệt; bỏ qua an toàn nếu môi trường không hỗ trợ Canvas. */
async function compressInBrowser(file: File): Promise<File> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_DIM / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
    if (!blob || blob.size >= file.size) return file;
    const base = file.name.replace(/\.[^.]+$/, '') || 'image';
    return new File([blob], `${base}.webp`, { type: 'image/webp' });
  } catch {
    return file;
  } finally {
    bitmap?.close?.();
  }
}

type ToastApi = ReturnType<typeof useToast>;

function safeObjectUrl(file: File): string {
  try {
    return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
  } catch {
    return '';
  }
}

async function uploadImageFile(rawFile: File, toast: ToastApi): Promise<string | null> {
  if (!TYPES.includes(rawFile.type)) {
    toast.error('Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP.');
    return null;
  }
  if (rawFile.size > MAX_RAW_BYTES) {
    toast.error('Ảnh gốc quá lớn (tối đa 20 MB).');
    return null;
  }
  const prepared = await compressInBrowser(rawFile);
  if (prepared.size > MAX_UPLOAD_BYTES) {
    toast.error('Ảnh sau khi nén vẫn vượt quá 5 MB.');
    return null;
  }
  const form = new FormData();
  form.append('file', prepared);
  const res = await apiFetch<{ key: string; url: string; size?: number }>('/uploads/image', {
    method: 'POST',
    body: form,
  });
  const finalSize = res.size ?? prepared.size;
  const savedNote =
    finalSize < rawFile.size ? ` (nén ${formatSize(rawFile.size)} → ${formatSize(finalSize)})` : '';
  toast.success(`Đã tải ảnh lên${savedNote}.`);
  return res.url;
}

export interface ImageUploaderProps {
  /** Đường dẫn ảnh hiện tại (`/files/products/…` hoặc URL ngoài). */
  value: string;
  onChange: (url: string) => void;
  /** Nhãn truy cập cho ô chọn tệp và ảnh xem trước. */
  alt?: string;
  inputLabel?: string;
}

/** Chọn ảnh → tự co & nén WebP → xem trước → tải lên POST /uploads/image → dùng URL /files. */
export function ImageUploader({
  value,
  onChange,
  alt = 'Ảnh sản phẩm',
  inputLabel = 'Chọn ảnh sản phẩm',
}: ImageUploaderProps) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const objectUrl = useRef<string | null>(null);

  const release = () => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
  };
  useEffect(() => release, []);

  const upload = async (rawFile: File) => {
    if (!TYPES.includes(rawFile.type)) return toast.error('Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP.');
    if (rawFile.size > MAX_RAW_BYTES) return toast.error('Ảnh gốc quá lớn (tối đa 20 MB).');
    release();
    const previewUrl = safeObjectUrl(rawFile);
    if (previewUrl) {
      objectUrl.current = previewUrl;
      setPreview(previewUrl);
    }
    setUploading(true);
    try {
      const url = await uploadImageFile(rawFile, toast);
      if (url) onChange(url);
      setPreview(null);
      release();
    } catch (e) {
      setPreview(null);
      release();
      toast.error(e, { action: { label: 'Thử lại', onClick: () => void upload(rawFile) } });
    } finally {
      setUploading(false);
    }
  };

  const shown = preview ?? value;
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-subtle">
        {shown ? (
          <img src={shown} alt={alt} className="h-full w-full object-cover" />
        ) : (
          <ImagePlus size={24} className="text-muted" aria-hidden />
        )}
      </div>
      <div className="space-y-1">
        <input
          ref={inputRef}
          type="file"
          accept={TYPES.join(',')}
          aria-label={inputLabel}
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void upload(f);
          }}
        />
        <Button variant="secondary" size="sm" disabled={uploading} onClick={() => inputRef.current?.click()}>
          {uploading ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <ImagePlus size={14} aria-hidden />}
          {uploading ? 'Đang tải lên…' : value ? 'Đổi ảnh' : 'Tải ảnh lên'}
        </Button>
        <p className="text-xs text-muted">JPEG, PNG hoặc WebP; tự động nén WebP để tiết kiệm dung lượng.</p>
      </div>
    </div>
  );
}

export interface GalleryUploaderProps {
  /** Danh sách đường dẫn ảnh phụ hiện tại (`/files/products/…`). */
  values: string[];
  onChange: (urls: string[]) => void;
  maxImages?: number;
}

/** Tải nhiều ảnh phụ cùng lúc lên POST /uploads/image, xem trước dạng lưới và xoá từng ảnh. */
export function GalleryUploader({ values, onChange, maxImages = 12 }: GalleryUploaderProps) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const latestRef = useRef(values);
  latestRef.current = values;
  const [pendingPreviews, setPendingPreviews] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);

  const releaseUrls = (urls: string[]) => {
    urls.forEach((u) => {
      if (u.startsWith('blob:')) URL.revokeObjectURL(u);
    });
  };
  useEffect(() => () => releaseUrls(pendingPreviews), [pendingPreviews]);

  const uploadBatch = async (files: File[]) => {
    const remaining = Math.max(0, maxImages - latestRef.current.length);
    if (remaining <= 0) return toast.error(`Tối đa ${maxImages} ảnh phụ.`);
    const batch = files.slice(0, remaining);
    if (files.length > remaining) {
      toast.error(`Chỉ thêm được tối đa ${remaining} ảnh nữa (giới hạn ${maxImages} ảnh phụ).`);
    }

    const previews = batch.map(safeObjectUrl).filter(Boolean);
    setPendingPreviews(previews);
    setUploading(true);
    try {
      for (const rawFile of batch) {
        try {
          const url = await uploadImageFile(rawFile, toast);
          if (url) {
            const next = [...latestRef.current, url];
            latestRef.current = next;
            onChange(next);
          }
        } catch (e) {
          toast.error(e);
        }
      }
    } finally {
      releaseUrls(previews);
      setPendingPreviews([]);
      setUploading(false);
    }
  };

  return (
    <div className="space-y-3">
      {(values.length > 0 || pendingPreviews.length > 0) && (
        <div className="flex flex-wrap gap-3">
          {values.map((url, idx) => (
            <div key={`${url}-${idx}`} className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-line bg-subtle">
              <img src={url} alt={`Ảnh phụ ${idx + 1}`} className="h-full w-full object-cover" />
              <button
                type="button"
                aria-label={`Xoá ảnh phụ ${idx + 1}`}
                onClick={() => onChange(values.filter((_, i) => i !== idx))}
                className="absolute top-1 right-1 inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white transition hover:bg-danger"
              >
                <X size={13} aria-hidden />
              </button>
            </div>
          ))}
          {pendingPreviews.map((src, idx) => (
            <div key={`pending-${idx}`} className="relative flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-subtle">
              <img src={src} alt="Đang tải lên" className="h-full w-full object-cover opacity-50" />
              <Loader2 size={20} className="absolute animate-spin text-primary" aria-hidden />
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={TYPES.join(',')}
          aria-label="Chọn ảnh phụ sản phẩm"
          className="sr-only"
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (picked.length > 0) void uploadBatch(picked);
          }}
        />
        <Button
          variant="secondary"
          size="sm"
          disabled={uploading || values.length >= maxImages}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <ImagePlus size={14} aria-hidden />}
          {uploading ? 'Đang tải lên…' : values.length > 0 ? 'Thêm ảnh phụ' : 'Tải ảnh phụ lên'}
        </Button>
        <p className="text-xs text-muted">
          Chọn một hoặc nhiều ảnh (JPEG, PNG hoặc WebP); tự động nén WebP để tiết kiệm dung lượng.
        </p>
      </div>
    </div>
  );
}
