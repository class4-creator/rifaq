import type { BrandCornerRadius, CrestPreset, VisualIdentityConfig } from '../types/sis';

export const DEFAULT_VISUAL_IDENTITY: VisualIdentityConfig = {
  institutionNameAr: 'جامعة الرفاق الأهلية — ليبيا',
  institutionNameEn: 'Al-Rifaq Libyan Private University',
  systemTitleAr: 'منظومة إدارة الدراسات العليا',
  systemTitleEn: 'Graduate Studies Information System',
  deanshipAr: 'عمادة الدراسات العليا والبحث العلمي',
  deanshipEn: 'Deanship of Graduate Studies & Research',
  ministryLineAr: 'دولة ليبيا · وزارة التعليم العالي والبحث العلمي',
  ministryLineEn: 'State of Libya · Ministry of Higher Education & Scientific Research',
  decreeBadgeAr: 'القرار رقم (501) لسنة 2010م وتعديلاته',
  decreeBadgeEn: 'Libyan Decree No. 501 of 2010 & Amendments',
  sealMonogram: 'AL-RIFAQ UNIV',
  primaryColor: '#065f46',
  accentColor: '#022c22',
  borderRadius: 'rounded',
  fontPreset: 'ibm_plex',
  logoMode: 'preset',
  crestPreset: 'crest',
  customLogoDataUrl: null,
  showA4WatermarkSeal: true,
};

export interface BrandColorPreset {
  id: string;
  nameAr: string;
  nameEn: string;
  primaryColor: string;
  accentColor: string;
}

export const OFFICIAL_ALRIFAQ_LOGO_URL = '/assets/alrifaq-official-logo.png';

export const BRAND_COLOR_PRESETS: BrandColorPreset[] = [
  {
    id: 'libyan_emerald',
    nameAr: 'الزمردي الأكاديمي (الافتراضي)',
    nameEn: 'Academic Emerald (Default)',
    primaryColor: '#065f46',
    accentColor: '#022c22',
  },
  {
    id: 'alrifaq_navy',
    nameAr: 'أزرق شعار الرفاق',
    nameEn: 'Al-Rifaq Crest Navy',
    primaryColor: '#0f3b7a',
    accentColor: '#08244f',
  },
  {
    id: 'royal_navy',
    nameAr: 'الأزرق الجامعي الرصين',
    nameEn: 'Royal University Navy',
    primaryColor: '#1e40af',
    accentColor: '#0f172a',
  },
  {
    id: 'sovereign_burgundy',
    nameAr: 'العنابي الأكاديمي',
    nameEn: 'Sovereign Burgundy',
    primaryColor: '#881337',
    accentColor: '#2c0b16',
  },
  {
    id: 'mediterranean_teal',
    nameAr: 'الفيروزي المتوسطي',
    nameEn: 'Mediterranean Teal',
    primaryColor: '#115e59',
    accentColor: '#042f2e',
  },
  {
    id: 'obsidian_slate',
    nameAr: 'الأردوازي الرسمي',
    nameEn: 'Sovereign Slate',
    primaryColor: '#334155',
    accentColor: '#0f172a',
  },
  {
    id: 'heritage_olive',
    nameAr: 'الزيتوني التراثي',
    nameEn: 'Heritage Olive',
    primaryColor: '#3f6212',
    accentColor: '#1a2e05',
  },
];

export const CREST_PRESET_LABELS: Record<CrestPreset, { ar: string; en: string }> = {
  crest: { ar: 'الشعار الدائري الكلاسيكي', en: 'Classic Circular Crest' },
  shield: { ar: 'درع الكلية الأكاديمي', en: 'Heraldic Academic Shield' },
  hexagon: { ar: 'الختم الهندسي المثمن', en: 'Geometric Octagonal Seal' },
  book: { ar: 'شعار الكتاب المفتوح والمشعل', en: 'Open Folio & Torch' },
};

export const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
export const SAFE_LOGO_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function isSafeLogoDataUrl(value: string | null | undefined): value is string {
  if (!value || typeof value !== 'string') return false;
  if (value.length > 650_000) return false;
  return SAFE_LOGO_DATA_URL_RE.test(value);
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  if (!HEX_COLOR_RE.test(hex)) return null;
  const clean = hex.slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

export function darkenHex(hex: string, factor = 0.2): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return '#064e3b';
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const r = clamp(rgb.r * (1 - factor));
  const g = clamp(rgb.g * (1 - factor));
  const b = clamp(rgb.b * (1 - factor));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function hexToSoftRgba(hex: string, alpha = 0.08): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return `rgba(6, 95, 70, ${alpha})`;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

export function hexToTintBg(hex: string, alpha = 0.1): string {
  return hexToSoftRgba(hex, alpha);
}

/** WCAG 2.1 relative luminance & contrast ratio against white (#FFFFFF) */
export function contrastRatioOnWhite(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 1;
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
  return Number(((1.0 + 0.05) / (lum + 0.05)).toFixed(2));
}

export function getRadiusPx(radius: BrandCornerRadius): string {
  switch (radius) {
    case 'sharp':
      return '4px';
    case 'soft':
      return '14px';
    case 'rounded':
    default:
      return '8px';
  }
}

export function mergeVisualIdentity(
  partial?: Partial<VisualIdentityConfig> | null
): VisualIdentityConfig {
  const base = { ...DEFAULT_VISUAL_IDENTITY };
  if (!partial) return base;
  return {
    institutionNameAr:
      typeof partial.institutionNameAr === 'string' && partial.institutionNameAr.trim()
        ? partial.institutionNameAr.trim()
        : base.institutionNameAr,
    institutionNameEn:
      typeof partial.institutionNameEn === 'string' && partial.institutionNameEn.trim()
        ? partial.institutionNameEn.trim()
        : base.institutionNameEn,
    systemTitleAr:
      typeof partial.systemTitleAr === 'string' && partial.systemTitleAr.trim()
        ? partial.systemTitleAr.trim()
        : base.systemTitleAr,
    systemTitleEn:
      typeof partial.systemTitleEn === 'string' && partial.systemTitleEn.trim()
        ? partial.systemTitleEn.trim()
        : base.systemTitleEn,
    deanshipAr:
      typeof partial.deanshipAr === 'string' && partial.deanshipAr.trim()
        ? partial.deanshipAr.trim()
        : base.deanshipAr,
    deanshipEn:
      typeof partial.deanshipEn === 'string' && partial.deanshipEn.trim()
        ? partial.deanshipEn.trim()
        : base.deanshipEn,
    ministryLineAr:
      typeof partial.ministryLineAr === 'string' && partial.ministryLineAr.trim()
        ? partial.ministryLineAr.trim()
        : base.ministryLineAr,
    ministryLineEn:
      typeof partial.ministryLineEn === 'string' && partial.ministryLineEn.trim()
        ? partial.ministryLineEn.trim()
        : base.ministryLineEn,
    decreeBadgeAr:
      typeof partial.decreeBadgeAr === 'string' && partial.decreeBadgeAr.trim()
        ? partial.decreeBadgeAr.trim()
        : base.decreeBadgeAr,
    decreeBadgeEn:
      typeof partial.decreeBadgeEn === 'string' && partial.decreeBadgeEn.trim()
        ? partial.decreeBadgeEn.trim()
        : base.decreeBadgeEn,
    sealMonogram:
      typeof partial.sealMonogram === 'string' && partial.sealMonogram.trim()
        ? partial.sealMonogram.trim()
        : base.sealMonogram,
    primaryColor: HEX_COLOR_RE.test(String(partial.primaryColor || ''))
      ? String(partial.primaryColor)
      : base.primaryColor,
    accentColor: HEX_COLOR_RE.test(String(partial.accentColor || ''))
      ? String(partial.accentColor)
      : base.accentColor,
    borderRadius:
      partial.borderRadius === 'sharp' ||
      partial.borderRadius === 'rounded' ||
      partial.borderRadius === 'soft'
        ? partial.borderRadius
        : base.borderRadius,
    fontPreset:
      partial.fontPreset === 'ibm_plex' ||
      partial.fontPreset === 'jakarta_cairo' ||
      partial.fontPreset === 'editorial'
        ? partial.fontPreset
        : base.fontPreset,
    logoMode:
      partial.logoMode === 'upload' && isSafeLogoDataUrl(partial.customLogoDataUrl)
        ? 'upload'
        : 'preset',
    crestPreset:
      partial.crestPreset === 'crest' ||
      partial.crestPreset === 'shield' ||
      partial.crestPreset === 'hexagon' ||
      partial.crestPreset === 'book'
        ? partial.crestPreset
        : base.crestPreset,
    customLogoDataUrl: isSafeLogoDataUrl(partial.customLogoDataUrl)
      ? partial.customLogoDataUrl
      : null,
    showA4WatermarkSeal:
      typeof partial.showA4WatermarkSeal === 'boolean'
        ? partial.showA4WatermarkSeal
        : base.showA4WatermarkSeal,
    updatedAt: partial.updatedAt,
  };
}
