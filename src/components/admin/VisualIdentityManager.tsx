import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ImagePlus,
  Loader2,
  Palette,
  RotateCcw,
  Save,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type {
  BrandCornerRadius,
  BrandFontPreset,
  CrestPreset,
  VisualIdentityConfig,
} from '../../types/sis';
import {
  BRAND_COLOR_PRESETS,
  CREST_PRESET_LABELS,
  HEX_COLOR_RE,
  OFFICIAL_ALRIFAQ_LOGO_URL,
  contrastRatioOnWhite,
  getRadiusPx,
  hexToSoftRgba,
  isSafeLogoDataUrl,
} from '../../utils/branding';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { BrandMark } from '../ui/BrandMark';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';

interface VisualIdentityManagerProps {
  onFeedback: (fb: { type: 'ok' | 'err'; text: string } | null) => void;
}

interface LogoMeta {
  format: string;
  width: number;
  height: number;
  sizeKb: number;
}

const MAX_LOGO_BYTES = 450 * 1024;
const MAX_CANVAS_DIM = 560;

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return 0;
  const b64 = dataUrl.slice(commaIdx + 1);
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function getMimeLabel(dataUrl: string): string {
  const match = dataUrl.match(/^data:image\/([a-z0-9+]+);base64,/i);
  return match ? match[1].toUpperCase() : 'IMG';
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('IMAGE_DECODE_FAILED'));
    img.src = src;
  });
}

async function optimizeRasterLogo(dataUrl: string, preferredMime: string): Promise<string> {
  const rawBytes = estimateDataUrlBytes(dataUrl);
  if (rawBytes <= MAX_LOGO_BYTES && isSafeLogoDataUrl(dataUrl)) {
    return dataUrl;
  }

  const img = await loadImageElement(dataUrl);
  const scale = Math.min(1, MAX_CANVAS_DIM / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('CANVAS_UNAVAILABLE');
  ctx.drawImage(img, 0, 0, width, height);

  // Preserve transparency for PNG/WebP first, then progressively compress WebP/JPEG if still oversized
  if (preferredMime === 'image/png') {
    const pngUrl = canvas.toDataURL('image/png');
    if (estimateDataUrlBytes(pngUrl) <= MAX_LOGO_BYTES && isSafeLogoDataUrl(pngUrl)) {
      return pngUrl;
    }
  }
  const webpUrl = canvas.toDataURL('image/webp', 0.9);
  if (estimateDataUrlBytes(webpUrl) <= MAX_LOGO_BYTES && isSafeLogoDataUrl(webpUrl)) {
    return webpUrl;
  }
  const webpLow = canvas.toDataURL('image/webp', 0.72);
  if (estimateDataUrlBytes(webpLow) <= MAX_LOGO_BYTES && isSafeLogoDataUrl(webpLow)) {
    return webpLow;
  }
  const jpegUrl = canvas.toDataURL('image/jpeg', 0.82);
  if (estimateDataUrlBytes(jpegUrl) <= MAX_LOGO_BYTES && isSafeLogoDataUrl(jpegUrl)) {
    return jpegUrl;
  }
  throw new Error('IMAGE_TOO_LARGE');
}

export const VisualIdentityManager: React.FC<VisualIdentityManagerProps> = ({ onFeedback }) => {
  const { locale, apiFetch, visualIdentity, refreshPublicStatus } = useAuth();
  const isAr = locale === 'ar-LY';

  const [draft, setDraft] = useState<VisualIdentityConfig>(visualIdentity);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [loadingOfficialLogo, setLoadingOfficialLogo] = useState(false);
  const [processingFile, setProcessingFile] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [logoMeta, setLogoMeta] = useState<LogoMeta | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraft(visualIdentity);
  }, [visualIdentity]);

  useEffect(() => {
    let active = true;
    const url = draft.customLogoDataUrl;
    if (!url || !isSafeLogoDataUrl(url)) {
      setLogoMeta(null);
      return;
    }
    const sizeKb = Number((estimateDataUrlBytes(url) / 1024).toFixed(1));
    const format = getMimeLabel(url);
    loadImageElement(url)
      .then((img) => {
        if (!active) return;
        setLogoMeta({
          format,
          width: img.naturalWidth,
          height: img.naturalHeight,
          sizeKb,
        });
      })
      .catch(() => {
        if (!active) return;
        setLogoMeta({ format, width: 0, height: 0, sizeKb });
      });
    return () => {
      active = false;
    };
  }, [draft.customLogoDataUrl]);

  const hasUnsavedChanges = useMemo(() => {
    const keys: Array<keyof VisualIdentityConfig> = [
      'institutionNameAr',
      'institutionNameEn',
      'systemTitleAr',
      'systemTitleEn',
      'deanshipAr',
      'deanshipEn',
      'ministryLineAr',
      'ministryLineEn',
      'decreeBadgeAr',
      'decreeBadgeEn',
      'sealMonogram',
      'primaryColor',
      'accentColor',
      'borderRadius',
      'fontPreset',
      'logoMode',
      'crestPreset',
      'customLogoDataUrl',
      'showA4WatermarkSeal',
    ];
    return keys.some((k) => draft[k] !== visualIdentity[k]);
  }, [draft, visualIdentity]);

  const primaryContrast = useMemo(
    () => contrastRatioOnWhite(draft.primaryColor),
    [draft.primaryColor]
  );

  const radiusOptions: SearchableOption[] = useMemo(
    () => [
      {
        value: 'sharp',
        code: '4px',
        label: isAr ? 'حواف حادة رسمية' : 'Sharp Official (4px)',
      },
      {
        value: 'rounded',
        code: '8px',
        label: isAr ? 'حواف متوازنة قياسية' : 'Standard Balanced (8px)',
      },
      {
        value: 'soft',
        code: '14px',
        label: isAr ? 'حواف ناعمة حديثة' : 'Soft Modern (14px)',
      },
    ],
    [isAr]
  );

  const fontPresetOptions: SearchableOption[] = useMemo(
    () => [
      {
        value: 'ibm_plex',
        code: 'IBM Plex',
        label: isAr
          ? 'IBM Plex Arabic + Plus Jakarta (القياسي الأكاديمي)'
          : 'IBM Plex Arabic + Plus Jakarta (Default)',
      },
      {
        value: 'jakarta_cairo',
        code: 'Cairo',
        label: isAr
          ? 'Cairo + Plus Jakarta (الهندسي الحديث)'
          : 'Cairo + Plus Jakarta (Modern Geometric)',
      },
      {
        value: 'editorial',
        code: 'Amiri',
        label: isAr
          ? 'Amiri + Serif (الوثائق الرسمية الكلاسيكية)'
          : 'Amiri + Serif (Classical Editorial)',
      },
    ],
    [isAr]
  );

  const processLogoFile = async (file: File) => {
    onFeedback(null);
    const allowedMimes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    if (!allowedMimes.has(file.type)) {
      onFeedback({
        type: 'err',
        text: isAr
          ? 'صيغة الملف غير مدعومة. يُسمح فقط بصور PNG أو JPG أو WebP.'
          : 'Unsupported file type. Only PNG, JPG, or WebP raster images are permitted.',
      });
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      onFeedback({
        type: 'err',
        text: isAr
          ? 'حجم الصورة كبير جداً (الحد الأقصى قبل الضغط التلقائي 5 ميجابايت).'
          : 'Image file is too large (5 MB max before automatic optimization).',
      });
      return;
    }

    setProcessingFile(true);
    try {
      const rawDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('READ_FAILED'));
        reader.readAsDataURL(file);
      });
      const optimized = await optimizeRasterLogo(rawDataUrl, file.type);
      setDraft((prev) => ({
        ...prev,
        logoMode: 'upload',
        customLogoDataUrl: optimized,
      }));
      const optimizedKb = (estimateDataUrlBytes(optimized) / 1024).toFixed(1);
      if (file.size > MAX_LOGO_BYTES) {
        onFeedback({
          type: 'ok',
          text: isAr
            ? `تم تحسين حجم الشعار تلقائياً إلى ${optimizedKb} كيلوبايت مع الحفاظ على الوضوح. اضغط حفظ لتطبيقه.`
            : `Logo automatically optimized to ${optimizedKb} KB. Click Save to apply.`,
        });
      }
    } catch {
      onFeedback({
        type: 'err',
        text: isAr
          ? 'تعذر ضغط أو التحقق من سلامة صورة الشعار. جرّب صورة PNG أو WebP أصغر.'
          : 'Could not optimize or validate the image. Try a smaller PNG or WebP file.',
      });
    } finally {
      setProcessingFile(false);
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void processLogoFile(file);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void processLogoFile(file);
    }
  };

  const handleApplyOfficialAlRifaqLogo = async () => {
    onFeedback(null);
    setLoadingOfficialLogo(true);
    try {
      const response = await fetch(OFFICIAL_ALRIFAQ_LOGO_URL);
      if (!response.ok) throw new Error('FETCH_FAILED');
      const blob = await response.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('READ_FAILED'));
        reader.readAsDataURL(blob);
      });
      if (!isSafeLogoDataUrl(dataUrl)) throw new Error('INVALID_PAYLOAD');
      setDraft((prev) => ({
        ...prev,
        logoMode: 'upload',
        customLogoDataUrl: dataUrl,
      }));
      onFeedback({
        type: 'ok',
        text: isAr
          ? 'تم تحميل شعار جامعة الرفاق الرسمي المستخرج من النماذج المعتمدة. اضغط "حفظ وتطبيق الهوية البصرية" لاعتماده.'
          : 'Loaded the official Al-Rifaq University logo. Click Save & Apply to persist it.',
      });
    } catch {
      onFeedback({
        type: 'err',
        text: isAr
          ? 'تعذر تحميل ملف شعار جامعة الرفاق الرسمي. يمكنك رفعه يدوياً من جهازك.'
          : 'Could not load the bundled official Al-Rifaq logo file. You can upload it manually.',
      });
    } finally {
      setLoadingOfficialLogo(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    onFeedback(null);

    if (!HEX_COLOR_RE.test(draft.primaryColor) || !HEX_COLOR_RE.test(draft.accentColor)) {
      onFeedback({
        type: 'err',
        text: isAr
          ? 'يرجى إدخال رموز ألوان سداسية صحيحة بصيغة #RRGGBB.'
          : 'Please enter valid 6-digit hex color codes (#RRGGBB).',
      });
      return;
    }

    if (draft.logoMode === 'upload' && !isSafeLogoDataUrl(draft.customLogoDataUrl)) {
      onFeedback({
        type: 'err',
        text: isAr
          ? 'يرجى رفع صورة شعار صالحة أو اختيار أحد الشعارات الهندسية.'
          : 'Please upload a valid logo image or select a geometric crest.',
      });
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch<{ visualIdentity: VisualIdentityConfig }>(
        '/api/v1/grad-studies/admin/visual-identity',
        {
          method: 'PUT',
          body: JSON.stringify(draft),
        }
      );
      if (!res.ok) {
        onFeedback({ type: 'err', text: res.errorMessage || 'Failed to save visual identity' });
        return;
      }
      await refreshPublicStatus();
      onFeedback({
        type: 'ok',
        text: isAr
          ? 'تم حفظ الهوية البصرية وشعار الجامعة وتطبيقها فوراً على المنظومة والنماذج الرسمية A4.'
          : 'Visual identity and logo saved and applied live across the portal and A4 forms.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    onFeedback(null);
    setResetting(true);
    try {
      const res = await apiFetch<{ visualIdentity: VisualIdentityConfig }>(
        '/api/v1/grad-studies/admin/visual-identity/reset',
        { method: 'POST' }
      );
      if (!res.ok) {
        onFeedback({ type: 'err', text: res.errorMessage || 'Reset failed' });
        return;
      }
      setDraft(res.data.visualIdentity);
      await refreshPublicStatus();
      onFeedback({
        type: 'ok',
        text: isAr
          ? 'تمت استعادة الإعدادات الافتراضية للهوية البصرية.'
          : 'Restored default visual identity settings.',
      });
    } finally {
      setResetting(false);
    }
  };

  const previewRadius = getRadiusPx(draft.borderRadius);

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {/* Live Workspace & A4 Letterhead Preview */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 bg-slate-50/80 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Palette className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr ? 'معاينة حية للهوية البصرية وشعار الجامعة' : 'Live Brand & Logo Preview'}
            </h3>
            {hasUnsavedChanges && (
              <>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="text-[11px] font-medium text-amber-800 whitespace-nowrap">
                  {isAr ? 'تغييرات غير محفوظة' : 'Unsaved changes'}
                </span>
              </>
            )}
          </div>
          {draft.updatedAt && (
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              {isAr ? 'آخر تحديث: ' : 'Updated: '}
              {formatDateTimeEn(draft.updatedAt, isAr)}
            </span>
          )}
        </div>

        <div className="p-5 grid grid-cols-1 xl:grid-cols-2 gap-5 bg-slate-50/40">
          {/* Login & Workspace Chrome Preview */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden grid grid-cols-1 sm:grid-cols-12">
            <div
              className="sm:col-span-5 p-4 text-white flex flex-col justify-between gap-4"
              style={{ backgroundColor: draft.accentColor }}
            >
              <div className="flex items-center gap-2.5">
                <BrandMark identity={draft} size={36} inverted />
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">
                    {isAr ? draft.institutionNameAr : draft.institutionNameEn}
                  </div>
                  <div className="text-[10px] text-white/80 truncate">
                    {isAr ? draft.deanshipAr : draft.deanshipEn}
                  </div>
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-[10px] text-white/80 truncate">
                  {isAr ? draft.decreeBadgeAr : draft.decreeBadgeEn}
                </div>
                <div className="text-xs font-semibold leading-snug line-clamp-2">
                  {isAr ? draft.systemTitleAr : draft.systemTitleEn}
                </div>
              </div>
            </div>

            <div className="sm:col-span-7 p-4 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <span className="text-[11px] font-semibold text-slate-800 truncate">
                  {isAr ? 'معاينة الأزرار والقائمة' : 'Chrome & CTA Preview'}
                </span>
                <span className="text-[10px] font-mono tabular-nums text-slate-500">
                  {draft.primaryColor}
                </span>
              </div>
              <div className="space-y-2">
                <div
                  className="px-3 py-1.5 text-[11px] font-medium text-white flex items-center justify-between"
                  style={{
                    backgroundColor: draft.primaryColor,
                    borderRadius: previewRadius,
                  }}
                >
                  <span>
                    {isAr ? 'زر الإجراء الرئيسي / التبويب النشط' : 'Primary Action / Active Nav'}
                  </span>
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                </div>
                <div
                  className="px-3 py-1.5 text-[11px] font-medium border flex items-center justify-between"
                  style={{
                    backgroundColor: hexToSoftRgba(draft.primaryColor, 0.08),
                    borderColor: hexToSoftRgba(draft.primaryColor, 0.25),
                    color: draft.primaryColor,
                    borderRadius: previewRadius,
                  }}
                >
                  <span>{isAr ? 'تمييز الحالة والشريط الجانبي' : 'Soft Highlight Surface'}</span>
                  <span className="font-mono text-[10px]">{draft.borderRadius}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Official A4 Letterhead Mini-Preview */}
          <div
            dir="rtl"
            className="relative overflow-hidden rounded-lg border border-slate-300 bg-white p-4 flex flex-col justify-between"
          >
            {draft.showA4WatermarkSeal && (
              <div
                aria-hidden="true"
                className="pointer-events-none select-none absolute inset-0 flex items-center justify-center opacity-10"
              >
                <div
                  className="-rotate-[24deg] text-center whitespace-nowrap"
                  style={{ color: draft.primaryColor }}
                >
                  <div className="text-[11px] font-bold">
                    {draft.institutionNameAr} · {isAr ? 'نسخة رسمية معتمدة' : 'OFFICIAL CERTIFIED'}
                  </div>
                  <div dir="ltr" className="text-[8px] font-mono mt-0.5">
                    REF: 2026-001 · {draft.sealMonogram} · SHA256
                  </div>
                </div>
              </div>
            )}
            <div className="relative flex items-center justify-between border-b-2 border-slate-900 pb-3 gap-3">
              <div className="space-y-0.5 text-[11px] min-w-0">
                <div className="font-bold text-slate-900 truncate">{draft.ministryLineAr}</div>
                <div className="font-bold truncate" style={{ color: draft.primaryColor }}>
                  {draft.institutionNameAr} — {draft.deanshipAr}
                </div>
                <div className="text-[10px] text-slate-600 truncate">{draft.decreeBadgeAr}</div>
              </div>
              <div className="flex flex-col items-center shrink-0">
                <BrandMark identity={draft} size={46} doubleSealRing />
                <span className="text-[9px] font-mono text-slate-600 mt-0.5">
                  {draft.sealMonogram}
                </span>
              </div>
            </div>
            <div className="pt-2.5 flex items-center justify-between text-[10px] text-slate-500">
              <span>
                {isAr
                  ? 'معاينة الترويسة الرسمية لكشوف النتائج ونماذج A4'
                  : 'Official A4 Letterhead & Result Sheet Preview'}
              </span>
              {draft.showA4WatermarkSeal && (
                <span className="font-mono text-slate-600">
                  {isAr ? 'ختم مائي مفعّل' : 'Watermark On'}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Main Configuration Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Column 1: Institutional Bilingual Texts & A4 Letterhead */}
        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6 space-y-5">
          <div className="border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr
                ? 'المسميات المؤسسية وترويسة النماذج الرسمية'
                : 'Institutional Names & Official Letterhead'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAr
                ? 'تظهر هذه النصوص في صفحة الدخول، الشريط الجانبي، عنوان المتصفح، والترويسة الرسمية A4.'
                : 'Displayed on the sign-in screen, workspace chrome, browser title, and printable A4 headers.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="vi-inst-ar" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'اسم الجامعة (عربي)' : 'Institution Name (Arabic)'}
              </label>
              <input
                id="vi-inst-ar"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={draft.institutionNameAr}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, institutionNameAr: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="vi-inst-en" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'اسم الجامعة (إنجليزي)' : 'Institution Name (English)'}
              </label>
              <input
                id="vi-inst-en"
                type="text"
                required
                minLength={2}
                maxLength={120}
                dir="ltr"
                value={draft.institutionNameEn}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, institutionNameEn: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="vi-sys-ar" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'عنوان المنظومة (عربي)' : 'System Title (Arabic)'}
              </label>
              <input
                id="vi-sys-ar"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={draft.systemTitleAr}
                onChange={(e) => setDraft((d) => ({ ...d, systemTitleAr: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="vi-sys-en" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'عنوان المنظومة (إنجليزي)' : 'System Title (English)'}
              </label>
              <input
                id="vi-sys-en"
                type="text"
                required
                minLength={2}
                maxLength={120}
                dir="ltr"
                value={draft.systemTitleEn}
                onChange={(e) => setDraft((d) => ({ ...d, systemTitleEn: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="vi-dean-ar" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'مسمى العمادة / الإدارة (عربي)' : 'Deanship / Directorate (Arabic)'}
              </label>
              <input
                id="vi-dean-ar"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={draft.deanshipAr}
                onChange={(e) => setDraft((d) => ({ ...d, deanshipAr: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="vi-dean-en" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'مسمى العمادة / الإدارة (إنجليزي)' : 'Deanship / Directorate (English)'}
              </label>
              <input
                id="vi-dean-en"
                type="text"
                required
                minLength={2}
                maxLength={120}
                dir="ltr"
                value={draft.deanshipEn}
                onChange={(e) => setDraft((d) => ({ ...d, deanshipEn: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label
                htmlFor="vi-ministry-ar"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                {isAr ? 'سطر الوزارة / الدولة (عربي)' : 'Ministry Header Line (Arabic)'}
              </label>
              <input
                id="vi-ministry-ar"
                type="text"
                required
                minLength={2}
                maxLength={140}
                value={draft.ministryLineAr}
                onChange={(e) => setDraft((d) => ({ ...d, ministryLineAr: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label
                htmlFor="vi-ministry-en"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                {isAr ? 'سطر الوزارة / الدولة (إنجليزي)' : 'Ministry Header Line (English)'}
              </label>
              <input
                id="vi-ministry-en"
                type="text"
                required
                minLength={2}
                maxLength={140}
                dir="ltr"
                value={draft.ministryLineEn}
                onChange={(e) => setDraft((d) => ({ ...d, ministryLineEn: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="vi-decree-ar" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'المرجعية اللائحية (عربي)' : 'Decree Tagline (Arabic)'}
              </label>
              <input
                id="vi-decree-ar"
                type="text"
                required
                minLength={2}
                maxLength={140}
                value={draft.decreeBadgeAr}
                onChange={(e) => setDraft((d) => ({ ...d, decreeBadgeAr: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="vi-decree-en" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'المرجعية اللائحية (إنجليزي)' : 'Decree Tagline (English)'}
              </label>
              <input
                id="vi-decree-en"
                type="text"
                required
                minLength={2}
                maxLength={140}
                dir="ltr"
                value={draft.decreeBadgeEn}
                onChange={(e) => setDraft((d) => ({ ...d, decreeBadgeEn: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="vi-seal-mono" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'اختصار الختم الرسمي' : 'Official Seal Monogram'}
              </label>
              <input
                id="vi-seal-mono"
                type="text"
                required
                minLength={2}
                maxLength={24}
                dir="ltr"
                value={draft.sealMonogram}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, sealMonogram: e.target.value.toUpperCase() }))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>
        </div>

        {/* Column 2: Logo, Color Palette, Typography & Surface Tokens */}
        <div className="lg:col-span-5 space-y-6">
          {/* Emblem / Custom Logo */}
          <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'شعار الجامعة والختم الرسمي' : 'University Crest & Logo'}
              </h3>
              <div className="flex items-center gap-0.5 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, logoMode: 'upload' }))}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                    draft.logoMode === 'upload'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? 'شعار الجامعة' : 'Uploaded Logo'}
                </button>
                <button
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, logoMode: 'preset' }))}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                    draft.logoMode === 'preset'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? 'شعار هندسي' : 'Vector Crest'}
                </button>
              </div>
            </div>

            {draft.logoMode === 'preset' ? (
              <div className="grid grid-cols-2 gap-2.5">
                {(Object.keys(CREST_PRESET_LABELS) as CrestPreset[]).map((presetKey) => {
                  const selected = draft.crestPreset === presetKey;
                  const label = CREST_PRESET_LABELS[presetKey];
                  return (
                    <button
                      key={presetKey}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, crestPreset: presetKey }))}
                      className={`flex items-center gap-2.5 rounded-lg border p-2.5 text-start transition-colors ${
                        selected
                          ? 'border-slate-900 bg-slate-50'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <BrandMark
                        identity={{ ...draft, logoMode: 'preset', crestPreset: presetKey }}
                        size={32}
                      />
                      <span className="text-[11px] font-medium text-slate-800 leading-tight">
                        {isAr ? label.ar : label.en}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-3">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  className={`flex flex-col sm:flex-row items-center gap-4 rounded-lg border border-dashed p-4 transition-colors ${
                    isDragging
                      ? 'border-emerald-700 bg-emerald-50/60'
                      : 'border-slate-300 bg-slate-50/60'
                  }`}
                >
                  <div className="shrink-0 flex items-center justify-center rounded-md bg-white border border-slate-200 p-2 min-w-[76px] min-h-[64px]">
                    <BrandMark identity={draft} size={48} />
                  </div>
                  <div className="flex-1 min-w-0 space-y-1.5 text-center sm:text-start">
                    <div className="text-xs font-medium text-slate-900">
                      {isAr
                        ? 'اسحب وأفلت شعار الجامعة أو اختر صورة'
                        : 'Drag & drop logo or choose an image'}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {isAr
                        ? 'PNG أو JPG أو WebP · ضغط تلقائي حتى 450 كيلوبايت'
                        : 'PNG, JPG, or WebP · auto-optimized to 450 KB'}
                    </div>
                    {logoMeta && (
                      <div className="text-[11px] font-mono tabular-nums text-slate-600">
                        {logoMeta.format}
                        {logoMeta.width > 0 && ` · ${logoMeta.width}×${logoMeta.height}px`}
                        {` · ${formatNumberEn(logoMeta.sizeKb)} KB`}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleLogoUpload}
                        aria-hidden="true"
                        tabIndex={-1}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={processingFile}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                      >
                        {processingFile ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{isAr ? 'رفع شعار جديد' : 'Upload Logo'}</span>
                      </button>
                      {draft.customLogoDataUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((d) => ({
                              ...d,
                              logoMode: 'preset',
                              customLogoDataUrl: null,
                            }))
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{isAr ? 'حذف' : 'Remove'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={loadingOfficialLogo}
                  onClick={() => void handleApplyOfficialAlRifaqLogo()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 transition-colors"
                >
                  {loadingOfficialLogo ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ImagePlus className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                  )}
                  <span>
                    {isAr
                      ? 'استخدام شعار جامعة الرفاق الرسمي المعتمد'
                      : 'Use Official Al-Rifaq University Logo'}
                  </span>
                </button>
              </div>
            )}

            <label className="flex items-start gap-2 pt-1 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.showA4WatermarkSeal}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, showA4WatermarkSeal: e.target.checked }))
                }
                className="mt-0.5 rounded border-slate-300 accent-emerald-800"
              />
              <span>
                {isAr
                  ? 'تفعيل العلامة المائية الديناميكية على جميع المستندات المطبوعة A4'
                  : 'Enable dynamic security watermark on all printed A4 documents'}
              </span>
            </label>
          </div>

          {/* Colors & Surface Geometry */}
          <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'الألوان المؤسسية والخطوط والحواف' : 'Color Palette, Typography & Radius'}
              </h3>
              <span
                className={`text-[11px] font-mono tabular-nums font-medium ${
                  primaryContrast >= 4.5 ? 'text-emerald-800' : 'text-amber-700'
                }`}
              >
                {primaryContrast}:1 {primaryContrast >= 7 ? 'AAA' : primaryContrast >= 4.5 ? 'AA' : 'LOW'}
              </span>
            </div>

            {/* Curated Academic Swatches */}
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700">
                {isAr ? 'باقات الألوان الأكاديمية' : 'Institutional Palettes'}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {BRAND_COLOR_PRESETS.map((preset) => {
                  const active =
                    draft.primaryColor.toLowerCase() === preset.primaryColor.toLowerCase() &&
                    draft.accentColor.toLowerCase() === preset.accentColor.toLowerCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          primaryColor: preset.primaryColor,
                          accentColor: preset.accentColor,
                        }))
                      }
                      className={`flex items-center gap-2 rounded-md border p-2 text-start transition-colors ${
                        active
                          ? 'border-slate-900 bg-slate-50'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-sm shrink-0 border border-black/10"
                        style={{ backgroundColor: preset.primaryColor }}
                      />
                      <span className="text-[11px] font-medium text-slate-800 truncate">
                        {isAr ? preset.nameAr : preset.nameEn}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Hex Inputs */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="vi-primary-hex"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {isAr ? 'اللون الأساسي' : 'Primary Color'}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label={isAr ? 'منتقي اللون الأساسي' : 'Primary brand color picker'}
                    value={HEX_COLOR_RE.test(draft.primaryColor) ? draft.primaryColor : '#065f46'}
                    onChange={(e) => setDraft((d) => ({ ...d, primaryColor: e.target.value }))}
                    className="h-9 w-10 rounded border border-slate-300 bg-white p-0.5 cursor-pointer shrink-0"
                  />
                  <input
                    id="vi-primary-hex"
                    type="text"
                    dir="ltr"
                    value={draft.primaryColor}
                    onChange={(e) => setDraft((d) => ({ ...d, primaryColor: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="vi-accent-hex"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {isAr ? 'اللون الداكن' : 'Accent Color'}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label={isAr ? 'منتقي اللون الداكن' : 'Accent color picker'}
                    value={HEX_COLOR_RE.test(draft.accentColor) ? draft.accentColor : '#022c22'}
                    onChange={(e) => setDraft((d) => ({ ...d, accentColor: e.target.value }))}
                    className="h-9 w-10 rounded border border-slate-300 bg-white p-0.5 cursor-pointer shrink-0"
                  />
                  <input
                    id="vi-accent-hex"
                    type="text"
                    dir="ltr"
                    value={draft.accentColor}
                    onChange={(e) => setDraft((d) => ({ ...d, accentColor: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>
            </div>

            {primaryContrast < 4.5 && (
              <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {isAr
                    ? 'تباين هذا اللون مع النص الأبيض أقل من معيار WCAG AA (4.5:1)؛ يُنصح بدرجة أغمق.'
                    : 'Contrast ratio against white text is below WCAG AA (4.5:1). Choose a darker shade.'}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1">
                  <Type className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>{isAr ? 'نمط الخطوط' : 'Typography'}</span>
                </label>
                <SearchableSelect
                  value={draft.fontPreset}
                  ariaLabel={isAr ? 'نمط الخطوط' : 'Typography'}
                  onChange={(val) =>
                    setDraft((d) => ({ ...d, fontPreset: val as BrandFontPreset }))
                  }
                  options={fontPresetOptions}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {isAr ? 'انحناء الحواف' : 'Corner Radius'}
                </label>
                <SearchableSelect
                  value={draft.borderRadius}
                  ariaLabel={isAr ? 'انحناء الحواف' : 'Corner Radius'}
                  onChange={(val) =>
                    setDraft((d) => ({ ...d, borderRadius: val as BrandCornerRadius }))
                  }
                  options={radiusOptions}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Footer Save & Reset Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-6 py-4">
        <button
          type="button"
          disabled={resetting || saving}
          onClick={handleReset}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {resetting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{isAr ? 'استعادة الافتراضي' : 'Restore Defaults'}</span>
        </button>

        <button
          type="submit"
          disabled={saving || resetting || processingFile || loadingOfficialLogo}
          className="btn-brand inline-flex items-center gap-2 px-5 py-2 text-sm font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {saving ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="w-4 h-4" aria-hidden="true" />
          )}
          <span>{isAr ? 'حفظ وتطبيق الهوية البصرية' : 'Save & Apply Visual Identity'}</span>
        </button>
      </div>
    </form>
  );
};
