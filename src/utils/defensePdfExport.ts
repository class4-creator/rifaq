import html2canvas from 'html2canvas-pro';
import { jsPDF } from 'jspdf';

export function buildDefensePdfFileName(serialNo: string, registrationNo?: string): string {
  const cleanSerial = String(serialNo || 'DEFENSE-ORDER')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const cleanReg = String(registrationNo || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = cleanReg ? `${cleanSerial}-${cleanReg}` : cleanSerial || 'Defense-Order';
  return `${base}.pdf`;
}

export interface ExportA4PdfOptions {
  element: HTMLElement;
  fileName: string;
  title?: string;
  subject?: string;
  author?: string;
  creator?: string;
}

export interface ExportA4PdfResult {
  fileName: string;
  pageCount: number;
}

/**
 * Renders an A4 HTML sheet (supporting RTL Arabic fonts, SVG university crests,
 * Tailwind CSS v4 oklch colors, floor plans, and QR codes) into a crisp
 * multi-page A4 PDF and triggers a direct file download.
 */
export async function exportElementAsA4Pdf({
  element,
  fileName,
  title,
  subject,
  author,
  creator,
}: ExportA4PdfOptions): Promise<ExportA4PdfResult> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed cleanly if fonts.ready is unavailable
    }
  }

  const canvas = await html2canvas(element, {
    scale: 2,
    backgroundColor: '#ffffff',
    useCORS: true,
    logging: false,
    windowWidth: element.scrollWidth || 794,
    windowHeight: element.scrollHeight || 1123,
  });

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  if (title || subject || author || creator) {
    pdf.setProperties({
      title: title || fileName,
      subject: subject || 'Official University Defense Scheduling Document',
      author: author || 'Graduate Studies System',
      creator: creator || 'University Graduate Studies Portal',
    });
  }

  const pageWidthMm = 210;
  const pageHeightMm = 297;
  const marginMm = 8;
  const printableWidthMm = pageWidthMm - marginMm * 2;
  const printableHeightMm = pageHeightMm - marginMm * 2;

  const pxPerMm = canvas.width / printableWidthMm;
  const pageSliceHeightPx = Math.floor(printableHeightMm * pxPerMm);

  let offsetY = 0;
  let pageCount = 0;

  while (offsetY < canvas.height) {
    const sliceHeightPx = Math.min(pageSliceHeightPx, canvas.height - offsetY);
    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = canvas.width;
    pageCanvas.height = sliceHeightPx;

    const ctx = pageCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('CANVAS_CONTEXT_UNAVAILABLE');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
    ctx.drawImage(
      canvas,
      0,
      offsetY,
      canvas.width,
      sliceHeightPx,
      0,
      0,
      canvas.width,
      sliceHeightPx
    );

    const imgData = pageCanvas.toDataURL('image/png');
    const sliceHeightMm = sliceHeightPx / pxPerMm;

    if (pageCount > 0) {
      pdf.addPage('a4', 'portrait');
    }
    pdf.addImage(imgData, 'PNG', marginMm, marginMm, printableWidthMm, sliceHeightMm, undefined, 'FAST');

    pageCount += 1;
    offsetY += sliceHeightPx;
  }

  pdf.save(fileName);
  return { fileName, pageCount };
}
