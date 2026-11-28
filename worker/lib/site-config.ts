import {
  DEFAULT_HERO_SLIDES,
  DEFAULT_HOME_CATEGORIES,
  DEFAULT_HOME_HERO_INTRO,
  DEFAULT_HOME_SECTIONS,
  DEFAULT_SITE_CONFIG,
  SITE_SETTING_KEYS,
  siteConfigInput,
  type PublicSiteConfig,
} from '../../src/shared/site-config';

export {
  DEFAULT_HERO_SLIDES,
  DEFAULT_HOME_CATEGORIES,
  DEFAULT_HOME_HERO_INTRO,
  DEFAULT_HOME_SECTIONS,
  DEFAULT_SITE_CONFIG,
  SITE_SETTING_KEYS,
  siteConfigInput,
  type PublicSiteConfig,
};

/** Đọc cấu hình hiển thị & vận chuyển công khai của website từ app_settings (`site.*`), có fallback an toàn từng mục. */
export async function readPublicSiteConfig(db: D1Database): Promise<PublicSiteConfig> {
  const rows = await db
    .prepare("SELECT key, value FROM app_settings WHERE key LIKE 'site.%'")
    .all<{ key: string; value: string }>();
  const rawMap = new Map(rows.results.map((r) => [r.key.slice('site.'.length), r.value]));
  const merged: Record<string, unknown> = { ...DEFAULT_SITE_CONFIG };
  for (const key of SITE_SETTING_KEYS) {
    const raw = rawMap.get(key);
    if (raw === undefined) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed === undefined || parsed === null) continue;
      if (key === 'home_hero_intro' && typeof parsed === 'object' && !Array.isArray(parsed)) {
        merged[key] = { ...DEFAULT_HOME_HERO_INTRO, ...(parsed as Record<string, unknown>) };
      } else if (key === 'home_sections' && typeof parsed === 'object' && !Array.isArray(parsed)) {
        merged[key] = { ...DEFAULT_HOME_SECTIONS, ...(parsed as Record<string, unknown>) };
      } else {
        merged[key] = parsed;
      }
    } catch {
      merged[key] = raw;
    }
  }
  const checked = siteConfigInput.safeParse(merged);
  return checked.success ? checked.data : DEFAULT_SITE_CONFIG;
}
