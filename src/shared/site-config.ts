import { z } from 'zod';
import { SITE_CONFIG } from '../data/siteConfig';

const httpsUrl = z
  .string()
  .trim()
  .max(300)
  .refine((v) => v === '' || /^https:\/\/[^\s"'<>]+$/i.test(v), 'Liên kết phải bắt đầu bằng https://');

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
};

export const SITE_SETTING_KEYS = Object.keys(DEFAULT_SITE_CONFIG) as (keyof PublicSiteConfig)[];
