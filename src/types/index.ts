export interface Packaging {
  type: string;
  capacity_ml: number;
  material: string;
  closure: string;
  carton_pack: string;
  weight_gross_g: number;
}

export interface BiochemicalFeatures {
  water_base?: string;
  ph_range: string;
  arc_safe?: boolean;
  arc_mechanism?: string;
  aluminum_protection?: string;
  biofilm_removal?: string;
  dilution_ratio?: string;
  [key: string]: string | boolean | undefined;
}

export interface Product {
  id: number;
  name: string;
  slug: string;
  /**
   * Tiêu đề SEO 45–60 ký tự (đã chứa "VKINNO" nên SEOHead không nối đuôi).
   * Có thể chứa biến giá {price}, {bo3}, {combo_saving}…: src/data/seo.ts thay bằng giá định dạng lúc build.
   */
  seo_title?: string;
  /** Meta description 140–160 ký tự sau khi ghép giá (test/seo.test.ts kiểm). Cùng quy ước biến như seo_title. */
  meta_description?: string;
  sku: string;
  brand: string;
  category_id: number;
  category_name: string;
  category_slug: string;
  price_vnd: number;
  listed_price_vnd: number;
  vat_included: boolean;
  vat_rate: number;
  stock: number;
  is_new: number;
  is_bestseller: number;
  is_combo?: boolean;
  /** Video quay thực tế cách dùng (public/videos/), hiện ở trang sản phẩm. */
  demo_video?: DemoVideoData;
  bom_skus?: string[];
  image_url: string;
  gallery?: string[];
  short_description?: string;
  description?: string;
  benefits?: string[];
  volume_ml: number;
  variant_group?: string;
  variant_label?: string;
  packaging: Packaging;
  ingredients: string[];
  biochemical_features: BiochemicalFeatures;
  shelf_life_months: number;
  safety_notes: string;
  dwell_time_note: string;
  prohibited_surfaces: string;
  hazard_classification: string;
  storage_zone: string;
  target_segments: string[];
  usage_instructions: string[];
  certifications?: string[];
}

/** Video minh hoạ thực tế: bản ngắn không tiếng tự phát + bản đầy đủ có tiếng + ảnh trước/sau. */
export interface DemoVideoData {
  title: string;
  caption: string;
  shortSrc: string;
  fullSrc: string;
  fullLabel: string;
  beforeImg: string;
  afterImg: string;
}
