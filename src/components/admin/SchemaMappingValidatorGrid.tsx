import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bookmark,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  MigrationDatasetKey,
  MigrationInspectResponse,
  SchemaMappingColumnCheck,
  SchemaMappingValidationReport,
} from '../../types/sis';
import { downloadJson } from '../../utils/export';
import { AnimatedTaskCheckmark } from '../ui/MicroInteractions';
import type { AssistantColumnMeta, AssistantDatasetSummary } from './MigrationAssistantTracks';

interface SchemaMappingValidatorGridProps {
  isAr: boolean;
  inspection: MigrationInspectResponse;
  activeSchemaDef: AssistantDatasetSummary | null;
  fieldMapping: Record<string, string>;
  mappingCustomized: boolean;
  validatingMapping: boolean;
  previewing: boolean;
  validationReport: SchemaMappingValidationReport | null;
  onChangeSheet: (sheetName: string) => void;
  onUpdateMapping: (targetKey: string, sourceCol: string) => void;
  onReplaceMapping: (nextMap: Record<string, string>, customized: boolean) => void;
  onResetSuggested: () => void;
  onClearMapping: () => void;
  onValidateMapping: () => void;
  onRunDryRunPreview: () => void;
  onNotify: (fb: { type: 'ok' | 'err'; text: string }) => void;
}

const PRESET_STORAGE_KEY = 'alrifaq_migration_mapping_presets_v1';

interface SavedMappingPreset {
  id: string;
  name: string;
  dataset: MigrationDatasetKey;
  mapping: Record<string, string>;
  savedAt: string;
}

function loadSavedPresets(): SavedMappingPreset[] {
  try {
    const raw = window.localStorage.getItem(PRESET_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistSavedPresets(list: SavedMappingPreset[]): void {
  try {
    window.localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(list.slice(0, 25)));
  } catch {
    // ignore quota errors
  }
}

function validateClientSamples(
  col: AssistantColumnMeta,
  sampleValues: string[],
  isAr: boolean
): string | null {
  if (sampleValues.length === 0) return null;

  if (col.allowedValues && col.allowedValues.length > 0 && col.validationType !== 'boolean') {
    const allowedUpper = new Set(col.allowedValues.map((v) => v.toUpperCase()));
    const bad = sampleValues.find((v) => !allowedUpper.has(v.trim().toUpperCase()));
    if (bad && col.validationType !== 'degree_track') {
      return isAr
        ? `العينة "${bad}" لا تطابق القيم المعتمدة`
        : `Sample "${bad}" not in Decree 501 enum`;
    }
  }

  if (
    ['email', 'instructor_email', 'primary_supervisor_email', 'co_supervisor_email'].includes(
      col.key
    )
  ) {
    const badEmail = sampleValues.find((v) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()));
    if (badEmail) {
      return isAr ? `صيغة بريد غير صالحة: ${badEmail}` : `Invalid email sample: ${badEmail}`;
    }
  }

  const numericBounds: Record<string, [number, number]> = {
    credits: [1, 12],
    required_credits: [12, 90],
    midterm_score: [0, 20],
    research_activity: [0, 20],
    final_exam_score: [0, 60],
    absence_percentage: [0, 100],
    plagiarism_pct: [0, 100],
    legacy_cumulative_gpa: [0, 100],
  };

  if (col.key in numericBounds) {
    const [min, max] = numericBounds[col.key];
    for (const sv of sampleValues) {
      const cleaned = sv.replace(/[%٪,\s]/g, '').trim();
      const num = Number(cleaned);
      if (!Number.isFinite(num) || num < min || num > max) {
        return isAr
          ? `قيمة "${sv}" خارج النطاق (${min}–${max})`
          : `Sample "${sv}" outside ${min}–${max}`;
      }
    }
  }

  return null;
}

export const SchemaMappingValidatorGrid: React.FC<SchemaMappingValidatorGridProps> = ({
  isAr,
  inspection,
  activeSchemaDef,
  fieldMapping,
  mappingCustomized,
  validatingMapping,
  previewing,
  validationReport,
  onChangeSheet,
  onUpdateMapping,
  onReplaceMapping,
  onResetSuggested,
  onClearMapping,
  onValidateMapping,
  onRunDryRunPreview,
  onNotify,
}) => {
  const presetInputRef = useRef<HTMLInputElement | null>(null);
  const [presetName, setPresetName] = useState('');
  const [presets, setPresets] = useState<SavedMappingPreset[]>(() => loadSavedPresets());

  const sourceColumnMap = useMemo(() => {
    const map = new Map<string, { name: string; sampleValues: string[]; nonEmptyCount: number }>();
    for (const col of inspection.sourceColumns) {
      map.set(col.name, col);
    }
    return map;
  }, [inspection]);

  // Instant duplicate source column conflict detection (client side)
  const duplicateSourceColumns = useMemo(() => {
    const usage = new Map<string, string[]>();
    if (!activeSchemaDef) return new Map<string, string[]>();
    for (const col of activeSchemaDef.columns) {
      const src = fieldMapping[col.key]?.trim();
      if (!src) continue;
      const list = usage.get(src) ?? [];
      list.push(col.key);
      usage.set(src, list);
    }
    const conflicts = new Map<string, string[]>();
    for (const [src, keys] of usage.entries()) {
      if (keys.length > 1) conflicts.set(src, keys);
    }
    return conflicts;
  }, [activeSchemaDef, fieldMapping]);

  const mappedRequiredStats = useMemo(() => {
    if (!activeSchemaDef) return { mapped: 0, total: 0 };
    const reqCols = activeSchemaDef.columns.filter((c) => c.required);
    const mapped = reqCols.filter((c) => Boolean(fieldMapping[c.key]?.trim())).length;
    return { mapped, total: reqCols.length };
  }, [activeSchemaDef, fieldMapping]);

  const serverCheckByTarget = useMemo(() => {
    const map = new Map<string, SchemaMappingColumnCheck>();
    if (validationReport && activeSchemaDef && validationReport.dataset === activeSchemaDef.key) {
      for (const chk of validationReport.columnChecks) {
        map.set(chk.targetKey, chk);
      }
    }
    return map;
  }, [activeSchemaDef, validationReport]);

  const datasetPresets = useMemo(
    () =>
      activeSchemaDef
        ? presets.filter((p) => p.dataset === activeSchemaDef.key)
        : [],
    [activeSchemaDef, presets]
  );

  const handleSavePreset = () => {
    if (!activeSchemaDef) return;
    const cleanName = presetName.trim() || `${activeSchemaDef.key} (${new Date().toLocaleDateString()})`;
    const next: SavedMappingPreset = {
      id: `mp-${Date.now()}`,
      name: cleanName,
      dataset: activeSchemaDef.key,
      mapping: { ...fieldMapping },
      savedAt: new Date().toISOString(),
    };
    const updated = [next, ...presets.filter((p) => p.name !== cleanName)];
    setPresets(updated);
    persistSavedPresets(updated);
    setPresetName('');
    onNotify({
      type: 'ok',
      text: isAr
        ? `تم حفظ قالب المطابقة (${cleanName}) للاستخدام المستقبلي.`
        : `Saved mapping preset "${cleanName}" for future imports.`,
    });
  };

  const handleExportMappingJson = () => {
    if (!activeSchemaDef) return;
    downloadJson(
      {
        schema: activeSchemaDef.key,
        exportedAt: new Date().toISOString(),
        fieldMapping,
      },
      `schema_mapping_${activeSchemaDef.key}.json`
    );
  };

  const handleImportMappingJson = async (file: File | null) => {
    if (!file || !activeSchemaDef) return;
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt) as { schema?: string; fieldMapping?: Record<string, unknown> };
      const rawMap =
        parsed && typeof parsed === 'object' && parsed.fieldMapping && typeof parsed.fieldMapping === 'object'
          ? parsed.fieldMapping
          : (parsed as Record<string, unknown>);
      const validTargets = new Set(activeSchemaDef.columns.map((c) => c.key));
      const availableSources = new Set(inspection.sourceColumns.map((s) => s.name));
      const nextMap: Record<string, string> = {};
      let matchedCount = 0;
      for (const [k, v] of Object.entries(rawMap)) {
        if (validTargets.has(k) && typeof v === 'string' && availableSources.has(v)) {
          nextMap[k] = v;
          matchedCount += 1;
        }
      }
      onReplaceMapping(nextMap, true);
      onNotify({
        type: 'ok',
        text: isAr
          ? `تم استيراد ملف المطابقة (${matchedCount} عمود متطابق مع الملف الحالي).`
          : `Loaded mapping profile (${matchedCount} columns matched active source headers).`,
      });
    } catch {
      onNotify({
        type: 'err',
        text: isAr
          ? 'تعذر قراءة ملف JSON لقالب المطابقة.'
          : 'Could not parse schema mapping JSON profile.',
      });
    }
  };

  const unmappedSources = useMemo(() => {
    const used = new Set(Object.values(fieldMapping).filter(Boolean));
    return inspection.sourceColumns.filter((sc) => !used.has(sc.name));
  }, [fieldMapping, inspection.sourceColumns]);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
      {/* Header + Worksheet Selector */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
            <h4 className="text-sm font-semibold text-slate-900">
              {isAr
                ? 'الخطوة الثالثة: مدقق ومطابقة المخطط مع حقول القرار 501'
                : 'Step 3: Interactive CSV/Excel Schema Mapping Validator'}
            </h4>
          </div>
          <p className="text-xs text-slate-600">
            {activeSchemaDef ? (
              <>
                {isAr ? 'المخطط النشط:' : 'Active Schema:'}{' '}
                <span className="font-semibold text-slate-900">
                  {isAr ? activeSchemaDef.titleAr : activeSchemaDef.titleEn}
                </span>{' '}
                ·{' '}
                <span className="font-mono tabular-nums">
                  {mappedRequiredStats.mapped}/{mappedRequiredStats.total}{' '}
                  {isAr ? 'إلزامي' : 'required mapped'}
                </span>
                {inspection.detectedDelimiter && (
                  <span className="font-mono text-slate-500">
                    {' '}
                    · CSV ({inspection.detectedDelimiter === ';' ? 'semicolon ;' : 'comma ,'})
                  </span>
                )}
                {mappingCustomized
                  ? isAr
                    ? ' · معدل يدوياً'
                    : ' · customized'
                  : isAr
                    ? ' · مقترح تلقائياً'
                    : ' · auto-matched'}
              </>
            ) : inspection.fileFormat === 'xlsx' && inspection.sheetNames.length > 1 ? (
              isAr
                ? 'تم رصد مصنف Excel متعدد الأوراق؛ يتم ربط كل ورقة تلقائياً بمخططها، أو اختر ورقة/مخططاً محدداً للمعايرة الفردية.'
                : 'Multi-sheet Excel workbook detected. Auto mode validates all template sheets, or select a specific track to map columns individually.'
            ) : (
              isAr
                ? 'اختر مسار الترحيل أو مخطط القرار 501 من الخطوة 1 لتفعيل مدقق الأعمدة.'
                : 'Select a target Decree 501 schema track above to inspect and validate column mappings.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {inspection.fileFormat === 'xlsx' && inspection.sheetNames.length > 1 && (
            <div className="flex items-center gap-1.5">
              <label className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                {isAr ? 'ورقة Excel:' : 'Worksheet:'}
              </label>
              <select
                value={inspection.activeSheetName ?? inspection.sheetNames[0]}
                onChange={(e) => onChangeSheet(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-mono text-slate-900"
              >
                {inspection.sheetNames.map((sn) => (
                  <option key={sn} value={sn}>
                    {sn}
                  </option>
                ))}
              </select>
            </div>
          )}

          {activeSchemaDef && (
            <>
              <button
                type="button"
                onClick={onResetSuggested}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                <span>{isAr ? 'مطابقة تلقائية' : 'Auto-Map'}</span>
              </button>
              <button
                type="button"
                onClick={onClearMapping}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <span>{isAr ? 'مسح' : 'Clear'}</span>
              </button>
              <button
                type="button"
                disabled={validatingMapping}
                onClick={onValidateMapping}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-800 bg-white px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${validatingMapping ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {validatingMapping
                    ? isAr
                      ? 'جاري فحص المخطط...'
                      : 'Validating Mapping...'
                    : isAr
                      ? 'تحقق من المخطط والبيانات'
                      : 'Validate Schema Mapping'}
                </span>
              </button>
              <button
                type="button"
                disabled={previewing}
                onClick={onRunDryRunPreview}
                className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {previewing
                    ? isAr
                      ? 'جاري الفحص الجاف...'
                      : 'Running Dry-Run...'
                    : isAr
                      ? 'معاينة القرار 501'
                      : 'Run Dry-Run Preview'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Mapping Presets & JSON Profile Toolbar */}
      {activeSchemaDef && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <Bookmark className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder={isAr ? 'اسم قالب المطابقة للحفظ...' : 'Mapping preset name...'}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 min-h-[34px] sm:min-h-0 text-xs text-slate-900 w-44"
            />
            <button
              type="button"
              onClick={handleSavePreset}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 min-h-[34px] sm:min-h-0 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {isAr ? 'حفظ القالب' : 'Save Preset'}
            </button>
            {datasetPresets.length > 0 && (
              <select
                defaultValue=""
                onChange={(e) => {
                  const found = datasetPresets.find((p) => p.id === e.target.value);
                  if (found) onReplaceMapping({ ...found.mapping }, true);
                }}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 min-h-[34px] sm:min-h-0 text-xs text-slate-800"
              >
                <option value="">
                  {isAr ? `تحميل قالب محفوظ (${datasetPresets.length})` : `Load Saved Preset (${datasetPresets.length})`}
                </option>
                {datasetPresets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={presetInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                void handleImportMappingJson(e.target.files?.[0] ?? null);
                if (presetInputRef.current) presetInputRef.current.value = '';
              }}
            />
            <button
              type="button"
              onClick={handleExportMappingJson}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 min-h-[34px] sm:min-h-0 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              <span>{isAr ? 'تصدير JSON' : 'Export JSON'}</span>
            </button>
            <button
              type="button"
              onClick={() => presetInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 min-h-[34px] sm:min-h-0 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Upload className="w-3 h-3" aria-hidden="true" />
              <span>{isAr ? 'استيراد JSON' : 'Import JSON'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Duplicate Source Column Conflicts & Server Schema Validation Summary */}
      {activeSchemaDef && duplicateSourceColumns.size > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50/70 px-4 py-3 text-xs text-red-900 space-y-1">
          <div className="flex items-center gap-2 font-semibold">
            <XCircle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
            <span>
              {isAr
                ? 'تعارض مطابقة الأعمدة: نفس العمود المصدري مربوط لأكثر من حقل في القرار 501'
                : 'Mapping Conflict: Same source column is mapped to multiple Decree 501 target fields'}
            </span>
          </div>
          {Array.from(duplicateSourceColumns.entries()).map(([src, keys]) => (
            <p key={src} className="font-mono text-[11px] ps-6">
              &ldquo;{src}&rdquo; &rarr; {keys.join(', ')}
            </p>
          ))}
        </div>
      )}

      {activeSchemaDef && validationReport && validationReport.dataset === activeSchemaDef.key && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs space-y-1.5 ${
            validationReport.status === 'READY'
              ? 'border-emerald-200 bg-emerald-50/60 text-emerald-950'
              : validationReport.status === 'WARNINGS'
                ? 'border-amber-200 bg-amber-50/60 text-amber-950'
                : 'border-red-200 bg-red-50/60 text-red-950'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              {validationReport.status === 'READY' ? (
                <AnimatedTaskCheckmark checked size="sm" animateOnMount />
              ) : validationReport.status === 'WARNINGS' ? (
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-red-700 shrink-0" />
              )}
              <span>
                {validationReport.status === 'READY'
                  ? isAr
                    ? `نتائج فحص المخطط: جاهز للمعاينة والترحيل (${validationReport.totalDataRows} صف)`
                    : `Schema Validator Passed: Ready for Dry-Run (${validationReport.totalDataRows} rows checked)`
                  : validationReport.status === 'WARNINGS'
                    ? isAr
                      ? 'نتائج فحص المخطط: صالح مع تنبيهات مرجعية أو لائحية'
                      : 'Schema Validator Passed With Reference/Threshold Warnings'
                    : isAr
                      ? 'مدقق المخطط رصد مخالفات تمنع الترحيل الصارم'
                      : 'Schema Validator Detected Blocking Schema or Value Violations'}
              </span>
            </div>
            <span className="font-mono tabular-nums text-[11px]">
              {validationReport.requiredMappedCount}/{validationReport.requiredTotalCount}{' '}
              {isAr ? 'إلزامي' : 'req'} · {validationReport.mappedColumnsCount}{' '}
              {isAr ? 'مربوط' : 'mapped'}
            </span>
          </div>

          {(isAr ? validationReport.blockingIssuesAr : validationReport.blockingIssuesEn).map(
            (msg, idx) => (
              <p key={idx} className="text-[11px] ps-6 font-medium">
                {msg}
              </p>
            )
          )}
          {(isAr ? validationReport.warningsAr : validationReport.warningsEn).map((msg, idx) => (
            <p key={idx} className="text-[11px] ps-6">
              {msg}
            </p>
          ))}
        </div>
      )}

      {/* Mapping & Validator Grid */}
      {activeSchemaDef && (
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 text-start font-semibold">
                  {isAr ? 'الحقل في القرار 501' : 'Decree 501 Field'}
                </th>
                <th className="py-2.5 px-3 text-start font-semibold">
                  {isAr ? 'القواعد والقيم المسموحة' : 'Rules & Allowed Values'}
                </th>
                <th className="py-2.5 px-3 text-start font-semibold min-w-[220px]">
                  {isAr ? 'العمود في ملفك' : 'Source Column'}
                </th>
                <th className="py-2.5 px-3 text-start font-semibold">
                  {isAr ? 'عينات الملف' : 'Source Samples'}
                </th>
                <th className="py-2.5 px-3 text-start font-semibold min-w-[240px]">
                  {isAr ? 'نتيجة فحص العمود' : 'Validator Diagnostics'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {activeSchemaDef.columns.map((col) => {
                const mappedSourceName = fieldMapping[col.key] ?? '';
                const sourceMeta = mappedSourceName
                  ? sourceColumnMap.get(mappedSourceName)
                  : undefined;
                const missingRequired = col.required && !mappedSourceName;
                const isDuplicateSrc = Boolean(
                  mappedSourceName && duplicateSourceColumns.has(mappedSourceName)
                );
                const serverCheck = serverCheckByTarget.get(col.key);
                const clientSampleWarn =
                  sourceMeta && !serverCheck
                    ? validateClientSamples(col, sourceMeta.sampleValues, isAr)
                    : null;

                const hasErrorRow =
                  isDuplicateSrc || serverCheck?.status === 'ERROR';
                const hasWarnRow =
                  missingRequired ||
                  serverCheck?.status === 'WARNING' ||
                  Boolean(clientSampleWarn);

                return (
                  <tr
                    key={col.key}
                    className={
                      hasErrorRow
                        ? 'bg-red-50/40'
                        : hasWarnRow
                          ? 'bg-amber-50/40'
                          : 'bg-white'
                    }
                  >
                    <td className="py-2.5 px-3 align-top">
                      <div className="font-semibold text-slate-900 flex items-center gap-1">
                        <span>{isAr ? col.labelAr : col.labelEn}</span>
                        {col.required && (
                          <span className="text-red-700 font-bold" title="Required">
                            *
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                        {col.key}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 align-top text-slate-600 max-w-xs space-y-1">
                      <p>{isAr ? col.hintAr : col.hintEn}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {isAr ? 'مثال:' : 'Ex:'} {col.example}
                      </p>
                      {col.allowedValues && col.allowedValues.length > 0 && (
                        <p className="font-mono text-[10px] text-slate-500 break-words">
                          [{col.allowedValues.slice(0, 6).join(' · ')}
                          {col.allowedValues.length > 6 ? ' …' : ''}]
                        </p>
                      )}
                    </td>

                    <td className="py-2.5 px-3 align-top">
                      <select
                        value={mappedSourceName}
                        onChange={(e) => onUpdateMapping(col.key, e.target.value)}
                        className={`w-full rounded-md border px-2.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-mono ${
                          hasErrorRow
                            ? 'border-red-400 bg-white text-slate-900'
                            : missingRequired
                              ? 'border-amber-400 bg-white text-slate-900'
                              : 'border-slate-300 bg-white text-slate-900'
                        }`}
                      >
                        <option value="">
                          {isAr ? '— غير مربوط —' : '— Unmapped —'}
                        </option>
                        {inspection.sourceColumns.map((sc) => (
                          <option key={sc.name} value={sc.name}>
                            {sc.name} ({sc.nonEmptyCount})
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="py-2.5 px-3 align-top">
                      {sourceMeta ? (
                        sourceMeta.sampleValues.length > 0 ? (
                          <div className="space-y-0.5 font-mono text-[11px] text-slate-700">
                            {sourceMeta.sampleValues.map((sv, idx) => (
                              <div key={idx} className="truncate max-w-[200px]" title={sv}>
                                {sv}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {isAr ? 'قيم فارغة' : 'All empty'}
                          </span>
                        )
                      ) : (
                        <span className="text-[11px] text-slate-400">—</span>
                      )}
                    </td>

                    <td className="py-2.5 px-3 align-top space-y-1">
                      {isDuplicateSrc && (
                        <p className="flex items-start gap-1 text-[11px] font-semibold text-red-700">
                          <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>
                            {isAr ? 'تعارض: عمود مكرر' : 'Duplicate source mapping'}
                          </span>
                        </p>
                      )}

                      {missingRequired && (
                        <p className="flex items-start gap-1 text-[11px] font-medium text-amber-800">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>
                            {isAr ? 'حقل إلزامي غير مربوط' : 'Required field unmapped'}
                          </span>
                        </p>
                      )}

                      {!missingRequired && !mappedSourceName && (
                        <span className="text-[11px] text-slate-400">
                          {isAr ? 'اختياري' : 'Optional'}
                        </span>
                      )}

                      {clientSampleWarn && (
                        <p className="flex items-start gap-1 text-[11px] text-amber-800 font-medium">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{clientSampleWarn}</span>
                        </p>
                      )}

                      {serverCheck && mappedSourceName && (
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5 font-mono tabular-nums text-[11px]">
                            {serverCheck.status === 'VALID' && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            )}
                            {serverCheck.status === 'WARNING' && (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                            )}
                            {serverCheck.status === 'ERROR' && (
                              <XCircle className="w-3.5 h-3.5 text-red-700 shrink-0" />
                            )}
                            <span
                              className={
                                serverCheck.status === 'ERROR'
                                  ? 'text-red-700 font-semibold'
                                  : serverCheck.status === 'WARNING'
                                    ? 'text-amber-800 font-medium'
                                    : 'text-emerald-800 font-medium'
                              }
                            >
                              {serverCheck.validCount}/{serverCheck.totalDataRows}{' '}
                              {isAr ? 'صالح' : 'valid'}
                            </span>
                            {serverCheck.errorCount > 0 && (
                              <span className="text-red-700">
                                · {serverCheck.errorCount} {isAr ? 'خطأ' : 'err'}
                              </span>
                            )}
                            {serverCheck.warningCount > 0 && (
                              <span className="text-amber-800">
                                · {serverCheck.warningCount} {isAr ? 'تنبيه' : 'warn'}
                              </span>
                            )}
                          </div>

                          {typeof serverCheck.referenceMatchedCount === 'number' && (
                            <p className="text-[11px] font-mono tabular-nums text-slate-600">
                              {isAr ? 'مطابقة المرجع:' : 'FK match:'}{' '}
                              {serverCheck.referenceMatchedCount}/
                              {serverCheck.referenceMatchedCount +
                                (serverCheck.referenceMissingCount ?? 0)}
                              {serverCheck.referenceMissingSamples &&
                                serverCheck.referenceMissingSamples.length > 0 && (
                                  <span className="text-amber-800">
                                    {' '}
                                    ({isAr ? 'مفقود:' : 'missing:'}{' '}
                                    {serverCheck.referenceMissingSamples.slice(0, 2).join(', ')})
                                  </span>
                                )}
                            </p>
                          )}

                          {serverCheck.sampleIssues.slice(0, 2).map((iss, idx) => (
                            <p
                              key={idx}
                              className={`text-[11px] leading-snug ${
                                iss.severity === 'ERROR' ? 'text-red-700' : 'text-amber-800'
                              }`}
                            >
                              <span className="font-mono">#{iss.rowNumber}</span>{' '}
                              {iss.value ? `"${iss.value}" ` : ''}
                              &rarr; {isAr ? iss.reasonAr : iss.reasonEn}
                            </p>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {activeSchemaDef && unmappedSources.length > 0 && (
        <p className="text-[11px] text-slate-500">
          {isAr ? 'أعمدة مصدرية غير مربوطة (سيتم تجاهلها):' : 'Unmapped source columns (ignored):'}{' '}
          <span className="font-mono text-slate-700">
            {unmappedSources.map((u) => u.name).join(' · ')}
          </span>
        </p>
      )}
    </div>
  );
};
