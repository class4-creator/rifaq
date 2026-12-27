import { toEnglishDigits } from './numbers';

export function escapeCsvCell(
  val: unknown,
  options?: { englishDigits?: boolean }
): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const str = options?.englishDigits ? toEnglishDigits(raw) : raw;
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function downloadCsv(
  headers: string[],
  rows: unknown[][],
  fileName: string,
  options?: { lineEnding?: '\r\n' | '\n'; englishDigits?: boolean }
): void {
  const eol = options?.lineEnding ?? '\r\n';
  const cellOpts = options?.englishDigits ? { englishDigits: true } : undefined;
  const lines = [
    headers.map((h) => escapeCsvCell(h, cellOpts)).join(','),
    ...rows.map((row) => row.map((cell) => escapeCsvCell(cell, cellOpts)).join(',')),
  ];
  const blob = new Blob([`\uFEFF${lines.join(eol)}`], {
    type: 'text/csv;charset=utf-8;',
  });
  downloadBlob(blob, fileName);
}

export function downloadJson(data: unknown, fileName: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  downloadBlob(blob, fileName);
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
}
