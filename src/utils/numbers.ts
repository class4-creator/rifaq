const ARABIC_INDIC_DIGIT_MAP: Record<string, string> = {
  '\u0660': '0',
  '\u0661': '1',
  '\u0662': '2',
  '\u0663': '3',
  '\u0664': '4',
  '\u0665': '5',
  '\u0666': '6',
  '\u0667': '7',
  '\u0668': '8',
  '\u0669': '9',
  '\u06F0': '0',
  '\u06F1': '1',
  '\u06F2': '2',
  '\u06F3': '3',
  '\u06F4': '4',
  '\u06F5': '5',
  '\u06F6': '6',
  '\u06F7': '7',
  '\u06F8': '8',
  '\u06F9': '9',
};

/**
 * Converts any Eastern Arabic-Indic (٠-٩) or Extended Arabic-Indic (۰-۹) digits
 * into standard Western English digits (0-9).
 */
export function toEnglishDigits(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (ch) => ARABIC_INDIC_DIGIT_MAP[ch] ?? ch);
}

function parseDateSafe(input: string | number | Date): Date | null {
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? null : input;
  }
  if (typeof input === 'number') {
    const d = new Date(input);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const trimmed = String(input).trim();
  if (!trimmed) return null;
  const isoCandidate =
    trimmed.includes('T') || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed)
      ? trimmed
      : `${trimmed.replace(' ', 'T')}Z`;
  const parsed = new Date(isoCandidate);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatDateTimeEn(
  input: string | number | Date | null | undefined,
  isAr = false,
  options?: Intl.DateTimeFormatOptions
): string {
  if (input === null || input === undefined || input === '') return '—';
  const parsed = parseDateSafe(input);
  if (!parsed) return toEnglishDigits(String(input));
  const locale = isAr ? 'ar-LY-u-nu-latn' : 'en-US';
  return toEnglishDigits(parsed.toLocaleString(locale, options));
}

export function formatDateEn(
  input: string | number | Date | null | undefined,
  isAr = false,
  options?: Intl.DateTimeFormatOptions
): string {
  if (input === null || input === undefined || input === '') return '—';
  const parsed = parseDateSafe(input);
  if (!parsed) return toEnglishDigits(String(input));
  const locale = isAr ? 'ar-LY-u-nu-latn' : 'en-US';
  return toEnglishDigits(parsed.toLocaleDateString(locale, options));
}

export function formatNumberEn(
  value: number,
  options?: Intl.NumberFormatOptions
): string {
  return toEnglishDigits(Number(value).toLocaleString('en-US', options));
}
