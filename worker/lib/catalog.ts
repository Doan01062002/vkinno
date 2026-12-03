// Nguồn hợp nhất danh mục sản phẩm giữa SQLite (D1) và thông số kỹ thuật tĩnh (src/data/products.ts).
// Dữ liệu quản trị (tên, slug, giá, giá sỉ, danh mục, đơn vị, ảnh, mô tả, trạng thái...) luôn ưu tiên từ DB.
import { products as STATIC_PRODUCTS } from '../../src/data/products';
import type { DemoVideoData, Packaging, Product } from '../../src/types';
import { availability } from '../admin/inventory';

export const STANDARD_CATEGORIES = [
  'Tẩy Rửa Gia Đình & Pin Mặt Trời',
  'Chăm Sóc Kính & Ô Tô',
  'Dụng Cụ & Bình Xịt PET',
] as const;

export interface RawDbProductRow {
  sku: string;
  product_id: number;
  name: string;
  slug: string;
  price_vnd: number;
  listed_price_vnd: number;
  wholesale_price_vnd: number | null;
  stock_qty: number;
  reserved_qty?: number;
  min_stock: number;
  unit: string;
  category: string;
  is_combo: number;
  is_active: number;
  shelf_zone: string;
  shelf_label: string;
  batch_code: string;
  expiry_date: string;
  image_url: string;
  gallery_json: string;
  description: string;
  updated_at: string;
  brand?: string | null;
  short_description?: string | null;
  dwell_time_note?: string | null;
  prohibited_surfaces?: string | null;
  safety_notes?: string | null;
  volume_ml?: number | null;
  variant_group?: string | null;
  variant_label?: string | null;
  seo_title?: string | null;
  meta_description?: string | null;
}

export interface BomComponentDetail {
  sku: string;
  component_sku: string;
  name: string;
  qty_per_combo: number;
  stock_qty: number;
  shelf_zone: string;
  shelf_label: string;
}

export interface ResolvedCatalogProduct {
  sku: string;
  product_id: number;
  name: string;
  slug: string;
  price_vnd: number;
  listed_price_vnd: number;
  wholesale_price_vnd: number | null;
  unit: string;
  category: string;
  category_name: string;
  category_id: number;
  brand: string;
  stock_qty: number;
  available_stock: number;
  min_stock: number;
  is_combo: number;
  is_active: number;
  shelf_zone: string;
  shelf_label: string;
  batch_code: string;
  expiry_date: string;
  image_url: string;
  gallery: string[];
  short_description: string;
  description: string;
  dwell_time_note: string;
  prohibited_surfaces: string;
  safety_notes: string;
  volume_ml: number;
  variant_group: string;
  variant_label: string;
  seo_title: string;
  meta_description: string;
  ingredients: string[];
  biochemical_features: Record<string, string | boolean | undefined>;
  usage_instructions: string[];
  certifications: string[];
  benefits: string[];
  shelf_life_months: number;
  packaging: Packaging | null;
  demo_video: DemoVideoData | null;
  updated_at: string;
  bom_components: BomComponentDetail[];
}

const STATIC_BY_SKU = new Map<string, Product>(STATIC_PRODUCTS.map((p) => [p.sku, p]));

export function staticProductForSku(sku: string): Product | undefined {
  return STATIC_BY_SKU.get(sku);
}

export function defaultCategoryForSku(sku: string): string {
  const s = STATIC_BY_SKU.get(sku);
  if (!s) return '';
  if (s.category_id === 3) return STANDARD_CATEGORIES[1];
  if (s.category_id === 2) return STANDARD_CATEGORIES[2];
  return STANDARD_CATEGORIES[0];
}

export function categoryIdFromName(name: string, fallback = 1): number {
  const norm = name.toLowerCase();
  if (norm.includes('ô tô') || norm.includes('kính & ô tô')) return 3;
  if (norm.includes('dụng cụ') || norm.includes('bình xịt')) return 2;
  if (norm.includes('tẩy rửa') || norm.includes('gia đình') || norm.includes('pin')) return 1;
  return fallback;
}

export function parseSafeGallery(rawJson: string | null | undefined, primaryImage: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (url: unknown) => {
    if (typeof url !== 'string') return;
    const t = url.trim();
    if (!t || (!t.startsWith('/') && !t.startsWith('https://'))) return;
    if (!seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  };
  push(primaryImage);
  try {
    const parsed: unknown = JSON.parse(rawJson || '[]');
    if (Array.isArray(parsed)) parsed.forEach(push);
  } catch {
    // Bỏ qua JSON hỏng
  }
  return out.length ? out : ['/logo.png'];
}

export const RESOLVED_PRODUCT_SELECT = `
  SELECT p.sku, p.product_id, p.name, p.slug, p.price_vnd, p.listed_price_vnd, p.wholesale_price_vnd,
         p.stock_qty, p.reserved_qty, p.min_stock, p.unit, p.category, p.is_combo, p.is_active,
         p.shelf_zone, p.shelf_label, p.batch_code, p.expiry_date, p.image_url, p.gallery_json,
         p.description, p.updated_at,
         m.brand, m.short_description, m.dwell_time_note, m.prohibited_surfaces, m.safety_notes,
         m.volume_ml, m.variant_group, m.variant_label, m.seo_title, m.meta_description
  FROM products p
  LEFT JOIN product_web_meta m ON m.sku = p.sku
`;

/** Điền thông tin còn thiếu cho 9 SKU khởi tạo sau migration 0013 (chỉ cập nhật ô đang trống). */
export async function backfillSeededProducts(db: D1Database): Promise<void> {
  const stmts: D1PreparedStatement[] = [];
  for (const sp of STATIC_PRODUCTS) {
    const cat = defaultCategoryForSku(sp.sku);
    const unit = sp.is_combo ? 'combo' : sp.volume_ml >= 5000 ? 'can' : 'chai';
    stmts.push(
      db
        .prepare(
          `UPDATE products SET
             category = CASE WHEN category = '' THEN ?2 ELSE category END,
             unit = CASE WHEN unit = 'chai' AND ?3 <> 'chai' THEN ?3 ELSE unit END
           WHERE sku = ?1`,
        )
        .bind(sp.sku, cat, unit),
    );
  }
  await db.batch(stmts);
}

/** Tải danh mục sản phẩm đầy đủ từ D1 + tồn thực tế + thành phần BOM + fallback thông số kỹ thuật. */
export async function loadResolvedCatalog(db: D1Database): Promise<{
  rows: RawDbProductRow[];
  products: ResolvedCatalogProduct[];
  bySku: Map<string, ResolvedCatalogProduct>;
  byId: Map<number, ResolvedCatalogProduct>;
  bySlug: Map<string, ResolvedCatalogProduct>;
}> {
  let prodRes: D1Result<RawDbProductRow>;
  try {
    prodRes = await db
      .prepare(`${RESOLVED_PRODUCT_SELECT} ORDER BY p.is_combo DESC, p.product_id ASC`)
      .all<RawDbProductRow>();
  } catch {
    // Fallback an toàn nếu schema test chưa chạy product_web_meta
    prodRes = await db
      .prepare(`SELECT * FROM products ORDER BY is_combo DESC, product_id ASC`)
      .all<RawDbProductRow>();
  }

  const [{ results: bomRows }, avail] = await Promise.all([
    db.prepare(`SELECT combo_sku, component_sku, qty_per_combo FROM bom_items ORDER BY component_sku`).all<{
      combo_sku: string;
      component_sku: string;
      qty_per_combo: number;
    }>(),
    availability(db),
  ]);

  const rawBySku = new Map<string, RawDbProductRow>();
  for (const r of prodRes.results) rawBySku.set(r.sku, r);

  const bomByCombo = new Map<string, BomComponentDetail[]>();
  for (const b of bomRows) {
    const cp = rawBySku.get(b.component_sku);
    const list = bomByCombo.get(b.combo_sku) || [];
    list.push({
      sku: b.component_sku,
      component_sku: b.component_sku,
      name: cp?.name || b.component_sku,
      qty_per_combo: b.qty_per_combo,
      stock_qty: cp?.stock_qty ?? 0,
      shelf_zone: cp?.shelf_zone || 'BLUE_BUFFER',
      shelf_label: cp?.shelf_label || '',
    });
    bomByCombo.set(b.combo_sku, list);
  }

  const resolved: ResolvedCatalogProduct[] = prodRes.results.map((r) => {
    const sp = STATIC_BY_SKU.get(r.sku);
    const categoryName = (r.category || '').trim() || defaultCategoryForSku(r.sku) || 'Sản phẩm khác';
    const imageUrl = (r.image_url || '').trim() || sp?.image_url || '/logo.png';
    const gallery = parseSafeGallery(r.gallery_json, imageUrl);
    const staticGallery = sp?.gallery ?? [];
    const mergedGallery =
      gallery.length > 1 ? gallery : staticGallery.length ? parseSafeGallery(JSON.stringify(staticGallery), imageUrl) : gallery;

    const availEntry = avail.get(r.sku);
    const availableStock = r.is_active === 1 ? (availEntry?.available ?? 0) : 0;

    return {
      sku: r.sku,
      product_id: r.product_id,
      name: r.name,
      slug: r.slug,
      price_vnd: Number(r.price_vnd),
      listed_price_vnd: Number(r.listed_price_vnd),
      wholesale_price_vnd: r.wholesale_price_vnd ?? null,
      unit: (r.unit || 'chai').trim(),
      category: categoryName,
      category_name: categoryName,
      category_id: categoryIdFromName(categoryName, sp?.category_id ?? 1),
      brand: (r.brand || '').trim() || sp?.brand || 'VKINNO',
      stock_qty: Number(r.stock_qty),
      available_stock: availableStock,
      min_stock: Number(r.min_stock),
      is_combo: r.is_combo,
      is_active: r.is_active,
      shelf_zone: r.shelf_zone || '',
      shelf_label: r.shelf_label || '',
      batch_code: r.batch_code || '',
      expiry_date: r.expiry_date || '',
      image_url: imageUrl,
      gallery: mergedGallery,
      short_description: (r.short_description || '').trim() || sp?.short_description || '',
      description: (r.description || '').trim() || sp?.description || '',
      dwell_time_note: (r.dwell_time_note || '').trim() || sp?.dwell_time_note || '',
      prohibited_surfaces: (r.prohibited_surfaces || '').trim() || sp?.prohibited_surfaces || '',
      safety_notes: (r.safety_notes || '').trim() || (typeof sp?.safety_notes === 'string' ? sp.safety_notes : ''),
      volume_ml: Number(r.volume_ml && r.volume_ml > 0 ? r.volume_ml : sp?.volume_ml ?? 0),
      variant_group: (r.variant_group || '').trim(),
      variant_label: (r.variant_label || '').trim(),
      seo_title: (r.seo_title || '').trim() || sp?.seo_title || '',
      meta_description: (r.meta_description || '').trim() || sp?.meta_description || '',
      ingredients: sp?.ingredients ?? [],
      biochemical_features: sp?.biochemical_features ?? {},
      usage_instructions: sp?.usage_instructions ?? [],
      certifications: sp?.certifications ?? [],
      benefits: sp?.benefits ?? [],
      shelf_life_months: sp?.shelf_life_months ?? 24,
      packaging: sp?.packaging ?? null,
      demo_video: sp?.demo_video ?? null,
      updated_at: r.updated_at,
      bom_components: r.is_combo === 1 ? (bomByCombo.get(r.sku) ?? []) : [],
    };
  });

  const bySku = new Map<string, ResolvedCatalogProduct>();
  const byId = new Map<number, ResolvedCatalogProduct>();
  const bySlug = new Map<string, ResolvedCatalogProduct>();
  for (const item of resolved) {
    bySku.set(item.sku, item);
    byId.set(item.product_id, item);
    bySlug.set(item.slug, item);
  }

  return { rows: prodRes.results, products: resolved, bySku, byId, bySlug };
}
