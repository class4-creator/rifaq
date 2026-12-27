import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckSquare,
  Eye,
  FileDown,
  FileText,
  Loader2,
  Printer,
  RotateCcw,
  Square,
} from 'lucide-react';

export interface PrintSectionOption {
  id: string;
  labelAr: string;
  labelEn: string;
  descriptionAr?: string;
  descriptionEn?: string;
  countBadge?: string;
}

export const PAGE_NUMBERS_SECTION_OPTION: PrintSectionOption = {
  id: 'pageNumbers',
  labelAr: 'أرقام الصفحات (صفحة X من Y)',
  labelEn: 'Page Numbers (Page X of Y)',
  descriptionAr: 'عرض "صفحة X من Y" أسفل كل صفحة مطبوعة وفي معاينة الأوراق',
  descriptionEn: 'Display "Page X of Y" footer on printed student sheets and preview',
};

interface PrintPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPrint: () => void;
  onExportPdf?: () => void;
  exportPdfBusy?: boolean;
  title: string;
  subtitle?: string;
  isAr: boolean;
  sections: PrintSectionOption[];
  includedSections: Record<string, boolean>;
  onToggleSection: (id: string) => void;
  onSelectAll: () => void;
  onResetDefault?: () => void;
  pageSummaryText?: string;
  /**
   * When true, children provide their own A4 page frame(s) (e.g. multi-student batch profiles).
   * When false, the page wraps children in a crisp single A4 sheet frame.
   */
  multiSheetCanvas?: boolean;
  children: React.ReactNode;
}

export const PrintPreviewModal: React.FC<PrintPreviewModalProps> = ({
  isOpen,
  onClose,
  onPrint,
  onExportPdf,
  exportPdfBusy = false,
  title,
  subtitle,
  isAr,
  sections,
  includedSections,
  onToggleSection,
  onSelectAll,
  onResetDefault,
  pageSummaryText,
  multiSheetCanvas = false,
  children,
}) => {
  const hasExternalPageNumbers = useMemo(
    () => sections.some((s) => s.id === 'pageNumbers'),
    [sections]
  );
  const [fallbackPageNumbers, setFallbackPageNumbers] = useState(true);
  const pushedHistoryRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const effectiveSections = useMemo(
    () => (hasExternalPageNumbers ? sections : [...sections, PAGE_NUMBERS_SECTION_OPTION]),
    [hasExternalPageNumbers, sections]
  );

  const pageNumbersEnabled = hasExternalPageNumbers
    ? includedSections.pageNumbers !== false
    : fallbackPageNumbers;

  const isSectionChecked = (id: string) => {
    if (id === 'pageNumbers' && !hasExternalPageNumbers) {
      return fallbackPageNumbers;
    }
    return includedSections[id] !== false;
  };

  const handleToggle = (id: string) => {
    if (id === 'pageNumbers' && !hasExternalPageNumbers) {
      setFallbackPageNumbers((prev) => !prev);
      return;
    }
    onToggleSection(id);
  };

  const handleSelectAll = () => {
    if (!hasExternalPageNumbers) {
      setFallbackPageNumbers(true);
    }
    onSelectAll();
  };

  const handleReset = () => {
    if (!hasExternalPageNumbers) {
      setFallbackPageNumbers(true);
    }
    onResetDefault?.();
  };

  const handleBackClose = useCallback(() => {
    if (pushedHistoryRef.current) {
      pushedHistoryRef.current = false;
      window.history.back();
    }
    onCloseRef.current();
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    if (!pushedHistoryRef.current) {
      try {
        window.history.pushState(
          { ...(window.history.state || {}), __sisPrintPreview: true },
          ''
        );
        pushedHistoryRef.current = true;
      } catch {
        pushedHistoryRef.current = false;
      }
    }

    const handlePopState = () => {
      if (pushedHistoryRef.current) {
        pushedHistoryRef.current = false;
        onCloseRef.current();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleBackClose();
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('keydown', handleKeyDown);
      if (pushedHistoryRef.current) {
        pushedHistoryRef.current = false;
        try {
          if (window.history.state && (window.history.state as Record<string, unknown>).__sisPrintPreview) {
            window.history.back();
          }
        } catch {
          // Ignore history cleanup failures
        }
      }
    };
  }, [isOpen, handleBackClose]);

  useEffect(() => {
    const styleId = 'alrifaq-print-page-numbers-style';
    const existing = document.getElementById(styleId);
    if (!isOpen || !pageNumbersEnabled) {
      if (existing) existing.remove();
      return;
    }

    const styleEl =
      existing instanceof HTMLStyleElement ? existing : document.createElement('style');
    styleEl.id = styleId;
    styleEl.textContent = `
      @media print {
        @page {
          size: A4 portrait;
          margin: 12mm 14mm 18mm;
          @bottom-center {
            content: "${isAr ? 'صفحة ' : 'Page '}" counter(page) "${isAr ? ' من ' : ' of '}" counter(pages);
            direction: ${isAr ? 'rtl' : 'ltr'};
            font-family: "IBM Plex Mono", "IBM Plex Sans Arabic", "Plus Jakarta Sans", sans-serif;
            font-size: 8.5pt;
            font-weight: 500;
            color: #475569;
            vertical-align: top;
            padding-top: 4pt;
          }
        }
      }
    `;
    if (!existing) {
      document.head.appendChild(styleEl);
    }

    return () => {
      styleEl.remove();
    };
  }, [isAr, isOpen, pageNumbersEnabled]);

  if (!isOpen) return null;

  const selectedCount = effectiveSections.filter((s) => isSectionChecked(s.id)).length;
  const allSelected = selectedCount === effectiveSections.length && effectiveSections.length > 0;
  const contentSections = effectiveSections.filter((s) => s.id !== 'pageNumbers');
  const noneSelected =
    contentSections.length > 0
      ? contentSections.every((s) => !isSectionChecked(s.id))
      : selectedCount === 0;

  const BackArrow = isAr ? ArrowRight : ArrowLeft;

  const pageContent = (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-preview-page-title"
      className="no-print fixed inset-0 z-50 flex flex-col bg-slate-100 overflow-hidden"
    >
      {/* Dedicated Full-Page Top Navigation Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6 py-3 shrink-0 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={handleBackClose}
            aria-label={isAr ? 'العودة إلى الصفحة السابقة' : 'Back to previous page'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors shrink-0"
          >
            <BackArrow className="h-4 w-4" />
            <span>{isAr ? 'رجوع' : 'Back'}</span>
          </button>

          <div className="h-6 w-px bg-slate-200 shrink-0 hidden sm:block" />

          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
            <Eye className="h-4 w-4" />
          </div>

          <div className="min-w-0">
            <h1
              id="print-preview-page-title"
              className="text-sm font-semibold text-slate-900 truncate"
            >
              {title}
            </h1>
            {subtitle && <p className="text-xs text-slate-500 truncate mt-0.5">{subtitle}</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {pageSummaryText && (
            <span className="hidden md:inline-block rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-mono tabular-nums text-slate-600">
              {pageSummaryText}
            </span>
          )}
          {onExportPdf && (
            <button
              type="button"
              disabled={noneSelected || exportPdfBusy}
              onClick={onExportPdf}
              className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              {exportPdfBusy ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <FileDown className="w-4 h-4 shrink-0" />
              )}
              <span>
                {exportPdfBusy
                  ? isAr
                    ? 'جاري التصدير...'
                    : 'Exporting...'
                  : isAr
                    ? 'تصدير PDF'
                    : 'Export PDF'}
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={noneSelected}
            onClick={onPrint}
            className="btn-brand inline-flex min-h-[40px] sm:min-h-0 items-center gap-2 px-4 py-2 text-xs font-medium disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>
              {onExportPdf
                ? isAr
                  ? 'طباعة A4'
                  : 'Print A4'
                : isAr
                  ? 'طباعة / حفظ PDF'
                  : 'Print / Export PDF'}
            </span>
          </button>
        </div>
      </header>

      {/* Two-Pane Page Body: Section Selector Sidebar + Live Formatted A4 Sheet Stage */}
      <div className="flex flex-1 flex-col md:flex-row min-h-0">
        {/* Start Panel: Section Checkboxes & Print Settings */}
        <aside className="w-full md:w-80 lg:w-[340px] shrink-0 border-b md:border-b-0 md:border-e border-slate-200 bg-white flex flex-col max-h-[36vh] md:max-h-none">
          <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900">
                {isAr ? 'الأقسام المضمنة في التقرير' : 'Sections to Include'}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                {isAr
                  ? `محدد ${selectedCount} من ${effectiveSections.length} خيارات`
                  : `${selectedCount} of ${effectiveSections.length} selected`}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleSelectAll}
                disabled={allSelected}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
              >
                <CheckSquare className="w-3 h-3" />
                <span>{isAr ? 'تحديد الكل' : 'All'}</span>
              </button>
              {onResetDefault && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{isAr ? 'افتراضي' : 'Reset'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-2 py-1.5">
            {effectiveSections.map((section) => {
              const checked = isSectionChecked(section.id);
              return (
                <label
                  key={section.id}
                  className={`flex items-start gap-2.5 rounded-lg px-2.5 py-2.5 cursor-pointer transition-colors ${
                    checked ? 'bg-emerald-50/40 hover:bg-emerald-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => handleToggle(section.id)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-emerald-800 cursor-pointer shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-medium ${
                          checked ? 'text-slate-900' : 'text-slate-500'
                        }`}
                      >
                        {isAr ? section.labelAr : section.labelEn}
                      </span>
                      {section.countBadge && (
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                          {section.countBadge}
                        </span>
                      )}
                    </div>
                    {(section.descriptionAr || section.descriptionEn) && (
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                        {isAr ? section.descriptionAr : section.descriptionEn}
                      </p>
                    )}
                  </div>
                </label>
              );
            })}
          </div>

          <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-[11px] text-slate-600 space-y-1.5">
            <div className="flex items-center justify-between">
              <span>{isAr ? 'مقاس الصفحة' : 'Paper Format'}</span>
              <span className="font-mono tabular-nums font-medium text-slate-800">
                A4 Portrait · 210×297mm
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>{isAr ? 'لغة واتجاه التقرير' : 'Document Direction'}</span>
              <span className="font-medium text-slate-800">
                {isAr ? 'العربية (RTL)' : 'English (LTR)'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>{isAr ? 'ترقيم الصفحات' : 'Page Numbering'}</span>
              <span className="font-mono tabular-nums font-medium text-slate-800">
                {pageNumbersEnabled
                  ? isAr
                    ? 'صفحة X من Y'
                    : 'Page X of Y'
                  : isAr
                    ? 'مخفي'
                    : 'Hidden'}
              </span>
            </div>
          </div>
        </aside>

        {/* Main Workspace Stage: Formatted A4 Document Preview */}
        <div className="flex-1 overflow-y-auto bg-slate-200/75 p-4 sm:p-8">
          {noneSelected ? (
            <div className="mx-auto max-w-[210mm] rounded-lg border border-dashed border-slate-400 bg-white p-12 text-center space-y-3">
              <Square aria-hidden="true" className="w-8 h-8 text-slate-500 mx-auto" />
              <p className="text-sm font-medium text-slate-800">
                {isAr
                  ? 'لم يتم تحديد أي قسم للعرض أو الطباعة'
                  : 'No report sections are currently selected'}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {isAr
                  ? 'اختر قسماً واحداً على الأقل من القائمة الجانبية لمعاينة التقرير المنسق وفتحه في نافذة الطباعة.'
                  : 'Select at least one section from the checklist to preview the formatted document and enable printing.'}
              </p>
              <button
                type="button"
                onClick={handleSelectAll}
                className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium"
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>{isAr ? 'تحديد كافة الأقسام' : 'Select All Sections'}</span>
              </button>
            </div>
          ) : multiSheetCanvas ? (
            <div className="mx-auto max-w-[210mm] space-y-6">{children}</div>
          ) : (
            <div className="relative overflow-hidden mx-auto max-w-[210mm] rounded border border-slate-300 bg-white p-6 sm:p-8 shadow-sm text-slate-900">
              {children}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Action Footer */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 sm:px-6 py-3 shrink-0">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <FileText aria-hidden="true" className="w-4 h-4 text-slate-500 shrink-0" />
          <span>
            {isAr
              ? 'معاينة حية مطابقة لنسخة الطباعة وتصدير PDF بصيغة A4'
              : 'Live A4 layout preview — matches browser print & Save as PDF output'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleBackClose}
            className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <BackArrow className="w-3.5 h-3.5 shrink-0" />
            <span>{isAr ? 'العودة' : 'Back'}</span>
          </button>
          {onExportPdf && (
            <button
              type="button"
              disabled={noneSelected || exportPdfBusy}
              onClick={onExportPdf}
              className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              {exportPdfBusy ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <FileDown className="w-4 h-4 shrink-0" />
              )}
              <span>
                {exportPdfBusy
                  ? isAr
                    ? 'جاري التصدير...'
                    : 'Exporting...'
                  : isAr
                    ? 'تصدير PDF'
                    : 'Export PDF'}
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={noneSelected}
            onClick={onPrint}
            className="btn-brand inline-flex min-h-[40px] sm:min-h-0 items-center gap-2 px-4 py-2 text-xs font-medium disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>
              {onExportPdf
                ? isAr
                  ? 'طباعة A4'
                  : 'Print A4'
                : isAr
                  ? 'طباعة / حفظ PDF'
                  : 'Print / Export PDF'}
            </span>
          </button>
        </div>
      </footer>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(pageContent, document.body);
  }
  return pageContent;
};

