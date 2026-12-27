import html2canvas from 'html2canvas-pro';
import { jsPDF } from 'jspdf';
import { ReportFormType } from '../types/sis';

function sanitizeFileSegment(value: string | undefined | null): string {
  return String(value || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildOfficialReportPdfFileName(
  doc: {
    serialNo?: string | null;
    formType: ReportFormType;
    student?: { registrationNo?: string | null } | null;
    hash?: string | null;
  },
  suffix?: string
): string {
  const parts = [
    sanitizeFileSegment(doc.serialNo) || sanitizeFileSegment(doc.hash?.slice(0, 12)) || 'OFFICIAL-DOC',
    sanitizeFileSegment(doc.formType),
    sanitizeFileSegment(doc.student?.registrationNo),
    sanitizeFileSegment(suffix),
  ].filter(Boolean);

  return `${parts.join('-') || 'Official-Document'}.pdf`;
}

async function waitForImagesReady(container: HTMLElement): Promise<void> {
  const images = Array.from(container.querySelectorAll('img'));
  if (images.length === 0) return;

  await Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve) => {
          const finish = () => {
            if (typeof img.decode === 'function') {
              img.decode().then(resolve, resolve);
            } else {
              resolve();
            }
          };

          if (img.complete && img.naturalWidth > 0) {
            finish();
            return;
          }

          const timer = window.setTimeout(resolve, 2500);
          const done = () => {
            window.clearTimeout(timer);
            finish();
          };
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', () => {
            window.clearTimeout(timer);
            resolve();
          }, { once: true });
        })
    )
  );
}

export interface ExportOfficialReportPdfOptions {
  elements: HTMLElement[];
  fileName: string;
  title?: string;
  subject?: string;
  author?: string;
  creator?: string;
  includePageNumbers?: boolean;
}

export interface ExportOfficialReportPdfResult {
  fileName: string;
  pageCount: number;
}

/**
 * Captures one or more pre-formatted A4 official report sheets into a crisp,
 * multi-page A4 PDF (preserving RTL Arabic typography, university crest SVG,
 * QR verification stamps, and Tailwind v4 colors) and downloads the file directly.
 */
export async function exportOfficialDocumentsToA4Pdf({
  elements,
  fileName,
  title,
  subject,
  author,
  creator,
  includePageNumbers = true,
}: ExportOfficialReportPdfOptions): Promise<ExportOfficialReportPdfResult> {
  if (elements.length === 0) {
    throw new Error('NO_EXPORT_ELEMENTS');
  }

  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // Continue if document.fonts.ready rejects
    }
  }

  for (const el of elements) {
    await waitForImagesReady(el);
  }

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  pdf.setProperties({
    title: title || fileName,
    subject: subject || 'Official University Graduate Studies Document',
    author: author || 'Graduate Studies System',
    creator: creator || 'University Graduate Studies Portal',
  });

  const pageWidthMm = 210;
  const pageHeightMm = 297;
  const marginXMm = 8;
  const topMarginMm = 8;
  const bottomMarginMm = includePageNumbers ? 13 : 8;
  const printableWidthMm = pageWidthMm - marginXMm * 2;
  const printableHeightMm = pageHeightMm - topMarginMm - bottomMarginMm;

  let pageCount = 0;

  for (const element of elements) {
    const canvas = await html2canvas(element, {
      scale: 2,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false,
      windowWidth: element.scrollWidth || 794,
      windowHeight: element.scrollHeight || 1123,
    });

    const pxPerMm = canvas.width / printableWidthMm;
    const pageSliceHeightPx = Math.floor(printableHeightMm * pxPerMm);

    let offsetY = 0;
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

      pdf.addImage(
        imgData,
        'PNG',
        marginXMm,
        topMarginMm,
        printableWidthMm,
        sliceHeightMm,
        undefined,
        'FAST'
      );

      pageCount += 1;
      offsetY += sliceHeightPx;
    }
  }

  if (includePageNumbers && pageCount > 0) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(100, 116, 139);
    for (let i = 1; i <= pageCount; i += 1) {
      pdf.setPage(i);
      pdf.text(`Page ${i} of ${pageCount}`, pageWidthMm / 2, pageHeightMm - 5.5, {
        align: 'center',
      });
    }
  }

  pdf.save(fileName);
  return { fileName, pageCount };
}
