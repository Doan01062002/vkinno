import { z } from 'zod';
import { SITE_CONFIG } from '../data/siteConfig';

const httpsUrl = z
  .string()
  .trim()
  .max(300)
  .refine((v) => v === '' || /^https:\/\/[^\s"'<>]+$/i.test(v), 'Liên kết phải bắt đầu bằng https://');

const assetOrHref = z
  .string()
  .trim()
  .min(1, 'Không được để trống đường dẫn.')
  .max(350)
  .refine(
    (v) => /^\/[^\s"'<>]*$/.test(v) || /^https:\/\/[^\s"'<>]+$/i.test(v),
    'Đường dẫn phải bắt đầu bằng / hoặc https://',
  );

export const HERO_POSITIONS = [
  'object-[88%_50%]',
  'object-[83%_50%]',
  'object-[84%_50%]',
  'object-center',
  'object-right',
  'object-left',
] as const;

export const heroSlideSchema = z.object({
  img: assetOrHref,
  alt: z.string().trim().min(2, 'Nhập mô tả ảnh (Alt) tối thiểu 2 ký tự.').max(180),
  eyebrow: z.string().trim().max(60),
  title: z.string().trim().min(2, 'Nhập tiêu đề banner.').max(100),
  sub: z.string().trim().max(200),
  href: assetOrHref,
  pos: z.string().trim().max(40).default('object-[85%_50%]'),
  is_active: z.boolean().default(true),
});

export type HeroSlideConfig = z.infer<typeof heroSlideSchema>;

export const homeCategoryCardSchema = z.object({
  img: assetOrHref,
  title: z.string().trim().min(2).max(100),
  subtitle: z.string().trim().min(2).max(160),
  href: assetOrHref,
});

export type HomeCategoryCard = z.infer<typeof homeCategoryCardSchema>;

export const homeHeroIntroSchema = z.object({
  badge: z.string().trim().min(2).max(120),
  headline: z.string().trim().min(5).max(200),
  subtext: z.string().trim().min(5).max(320),
  promo_cta_text: z.string().trim().min(2).max(120),
  promo_cta_href: assetOrHref,
});

export const homeSectionsSchema = z.object({
  show_hero_slider: z.boolean(),
  show_intro_combo: z.boolean(),
  show_categories: z.boolean(),
  show_bestsellers: z.boolean(),
  show_trust_badges: z.boolean(),
  show_new_arrivals: z.boolean(),
  show_blog_showcase: z.boolean(),
});

export const DEFAULT_HERO_SLIDES: HeroSlideConfig[] = [
  {
    img: '/uploads/banner-homepage-1.png',
    alt: 'Xịt tẩy dầu mỡ đa năng VKINNO 500ml',
    eyebrow: 'VKINNO · 500ml',
    title: 'Xịt tẩy dầu mỡ đa năng',
    sub: 'Làm sạch dầu mỡ nhanh chóng, giữ sáng gian bếp mỗi ngày',
    href: '/san-pham/tay-dau-mo-da-nang-cao-cap-vkinno-500ml-chuyen-dung-cho-bep-tu-bep-hong-ngoai-an-toan-be-mat-bep',
    pos: 'object-[88%_50%]',
    is_active: true,
  },
  {
    img: '/uploads/banner-homepage-2.png',
    alt: 'Xịt tẩy cặn canxi Bossman 500ml',
    eyebrow: 'VKINNO · 500ml',
    title: 'Xịt tẩy cặn canxi Bossman',
    sub: 'Đánh bay cặn vôi cứng đầu, giữ sáng bóng sen vòi & vách kính tắm',
    href: '/san-pham/chai-xit-tay-can-canxi-500ml-an-toan-cho-da-tay-dung-dich-tay-can-canxi-lam-sach-voi-sen-va-nha-tam',
    pos: 'object-[83%_50%]',
    is_active: true,
  },
  {
    img: '/uploads/banner-homepage-3.png',
    alt: 'Nước rửa kính ô tô ClearWay can 5L',
    eyebrow: 'VKINNO · Can 5L',
    title: 'Nước rửa kính ô tô ClearWay',
    sub: 'Chống bám nước lá sen, trong suốt tầm nhìn vượt mưa bão',
    href: '/san-pham/nuoc-rua-kinh-o-to-chuyen-dung-clearway-chong-bam-nuoc-sach-sau-an-toan-voi-can-gat-va-be-mat-kinh',
    pos: 'object-[84%_50%]',
    is_active: true,
  },
];

export const DEFAULT_HOME_HERO_INTRO: z.infer<typeof homeHeroIntroSchema> = {
  badge: 'Kho trực tiếp · Công ty TNHH Công nghệ Vĩnh Khang',
  headline: 'Chất Tẩy Rửa Sinh Học Chuyên Dụng, Chăm Sóc Kính Xe & Vệ Sinh Điện Mặt Trời VKINNO',
  subtext:
    'Làm sạch đúng cơ chế hóa học, an toàn cho từng bề mặt. Giá niêm yết đã gồm VAT 8% và xuất hóa đơn cho doanh nghiệp.',
  promo_cta_text: 'Mua sỉ cho Gara & Solar: chiết khấu theo bậc',
  promo_cta_href: '/giai-phap-gara',
};

export const DEFAULT_HOME_CATEGORIES: HomeCategoryCard[] = [
  {
    img: '/images/blog/cat-tay-rua.jpg',
    title: 'Nhà Tắm, Nhà Bếp & Solar',
    subtitle: 'Bossman · Tẩy dầu mỡ · ClearWay · Solar Shield',
    href: '/san-pham?category=1',
  },
  {
    img: '/images/blog/cat-oto.jpg',
    title: 'Chăm Sóc Ô Tô & Gara',
    subtitle: 'ClearWay Can 5L 0% Methanol · VisionX Clean',
    href: '/san-pham?category=3',
  },
  {
    img: '/images/products/vk-bottle-spray-500ml.jpg',
    title: 'Dụng Cụ & Bình Xịt PET',
    subtitle: 'Vỏ bình xịt kháng hóa chất 500ml sang chiết can 5L',
    href: '/san-pham?category=2',
  },
];

export const DEFAULT_HOME_SECTIONS: z.infer<typeof homeSectionsSchema> = {
  show_hero_slider: true,
  show_intro_combo: true,
  show_categories: true,
  show_bestsellers: true,
  show_trust_badges: true,
  show_new_arrivals: true,
  show_blog_showcase: true,
};

export const siteConfigInput = z.object({
  top_banner: z.string().trim().min(5, 'Thanh thông báo tối thiểu 5 ký tự.').max(200),
  notice_banner: z.string().trim().max(240),
  hotline_primary: z.string().trim().min(8, 'Số hotline chính không hợp lệ.').max(30),
  hotline_secondary: z.string().trim().max(30),
  zalo_url: httpsUrl,
  facebook_url: httpsUrl,
  shopee_url: httpsUrl,
  email: z.string().trim().email('Email không hợp lệ.').max(120),
  working_hours: z.string().trim().max(120),
  freeship_threshold_vnd: z.number().int().min(0).max(10_000_000),
  flat_shipping_fee_vnd: z.number().int().min(0).max(500_000),
  hero_slides: z.array(heroSlideSchema).min(1, 'Cần ít nhất 1 banner chính.').max(6).default(DEFAULT_HERO_SLIDES),
  home_hero_intro: homeHeroIntroSchema.default(DEFAULT_HOME_HERO_INTRO),
  home_categories: z.array(homeCategoryCardSchema).length(3).default(DEFAULT_HOME_CATEGORIES),
  home_sections: homeSectionsSchema.default(DEFAULT_HOME_SECTIONS),
});

export type PublicSiteConfig = z.infer<typeof siteConfigInput>;

export const DEFAULT_SITE_CONFIG: PublicSiteConfig = {
  top_banner: SITE_CONFIG.topBanner,
  notice_banner: SITE_CONFIG.noticeBanner,
  hotline_primary: SITE_CONFIG.hotlinePrimary,
  hotline_secondary: SITE_CONFIG.hotlineSecondary,
  zalo_url: SITE_CONFIG.zaloUrl,
  facebook_url: SITE_CONFIG.facebookUrl,
  shopee_url: SITE_CONFIG.shopeeUrl,
  email: SITE_CONFIG.email,
  working_hours: SITE_CONFIG.workingHours,
  freeship_threshold_vnd: SITE_CONFIG.freeshipThresholdVnd,
  flat_shipping_fee_vnd: SITE_CONFIG.flatShippingFeeVnd,
  hero_slides: DEFAULT_HERO_SLIDES,
  home_hero_intro: DEFAULT_HOME_HERO_INTRO,
  home_categories: DEFAULT_HOME_CATEGORIES,
  home_sections: DEFAULT_HOME_SECTIONS,
};

export const SITE_SETTING_KEYS = Object.keys(DEFAULT_SITE_CONFIG) as (keyof PublicSiteConfig)[];
