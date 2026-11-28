import { ImagePlus, Loader2 } from 'lucide-react';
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

export interface ImageUploaderProps {
  /** Đường dẫn ảnh hiện tại (`/files/products/…` hoặc URL ngoài). */
  value: string;
  onChange: (url: string) => void;
}

/** Chọn ảnh → tự co & nén WebP → xem trước → tải lên POST /uploads/image → dùng URL /files. */
export function ImageUploader({ value, onChange }: ImageUploaderProps) {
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
    if (typeof URL.createObjectURL === 'function') {
      objectUrl.current = URL.createObjectURL(rawFile);
      setPreview(objectUrl.current);
    }
    setUploading(true);
    try {
      const prepared = await compressInBrowser(rawFile);
      if (prepared.size > MAX_UPLOAD_BYTES) {
        setPreview(null);
        release();
        return toast.error('Ảnh sau khi nén vẫn vượt quá 5 MB.');
      }
      const form = new FormData();
      form.append('file', prepared);
      const res = await apiFetch<{ key: string; url: string; size?: number }>('/uploads/image', {
        method: 'POST',
        body: form,
      });
      onChange(res.url);
      setPreview(null);
      release();
      const finalSize = res.size ?? prepared.size;
      const savedNote =
        finalSize < rawFile.size ? ` (nén ${formatSize(rawFile.size)} → ${formatSize(finalSize)})` : '';
      toast.success(`Đã tải ảnh lên${savedNote}.`);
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
          <img src={shown} alt="Ảnh sản phẩm" className="h-full w-full object-cover" />
        ) : (
          <ImagePlus size={24} className="text-muted" aria-hidden />
        )}
      </div>
      <div className="space-y-1">
        <input
          ref={inputRef}
          type="file"
          accept={TYPES.join(',')}
          aria-label="Chọn ảnh sản phẩm"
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
