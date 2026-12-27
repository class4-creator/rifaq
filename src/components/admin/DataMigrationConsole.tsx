import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Filter,
  History,
  Layers,
  RefreshCw,
  RotateCcw,
  Search,
  Upload,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type {
  MigrationBatchRecord,
  MigrationDatasetKey,
  MigrationFileFormat,
  MigrationInspectResponse,
  MigrationRecordAuditItem,
  SchemaMappingValidationReport,
} from '../../types/sis';
import { arrayBufferToBase64, downloadBlob, downloadCsv } from '../../utils/export';
import { formatDateTimeEn } from '../../utils/numbers';
import {
  type AssistantDatasetSummary,
  MigrationAssistantTracks,
} from './MigrationAssistantTracks';
import { SchemaMappingValidatorGrid } from './SchemaMappingValidatorGrid';

type TemplateTargetKey = MigrationDatasetKey | 'master_workbook';
type DuplicateMode = 'UPSERT' | 'SKIP';
type ErrorMode = 'STRICT' | 'VALID_ONLY';
type ConsoleSection = 'import' | 'schemas' | 'audit';

type DatasetSummary = AssistantDatasetSummary;

interface PreviewRow {
  dataset: MigrationDatasetKey;
  sheetName: string;
  rowNumber: number;
  action: 'CREATE' | 'UPDATE' | 'SKIP' | 'ERROR';
  key: string;
  summaryAr: string;
  summaryEn: string;
  errorsAr: string[];
  errorsEn: string[];
  warningsAr: string[];
  warningsEn: string[];
}

interface DatasetPreview {
  dataset: MigrationDatasetKey;
  sheetName: string;
  titleAr: string;
  titleEn: string;
  totalRows: number;
  createCount: number;
  updateCount: number;
  skipCount: number;
  errorCount: number;
  warningCount: number;
  missingRequiredHeaders: string[];
  rows: PreviewRow[];
}

interface PreviewResponse {
  fileName: string;
  fileFormat: MigrationFileFormat;
  detectedMasterWorkbook: boolean;
  duplicateMode: DuplicateMode;
  appliedFieldMapping: Record<string, string> | null;
  summary: {
    sheetsProcessed: number;
    totalRows: number;
    validRows: number;
    createCount: number;
    updateCount: number;
    skipCount: number;
    errorCount: number;
    warningCount: number;
  };
  sheets: DatasetPreview[];
}

interface CommitResponse {
  committed: boolean;
  auditLogId: string;
  batchId: string;
  fileFormat: MigrationFileFormat;
  decreeRef: string;
  duplicateMode: DuplicateMode;
  errorMode: ErrorMode;
  summary: {
    sheetsCommitted: number;
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    errorRowsSkipped: number;
    gpaRecalculatedStudents: number;
  };
  sheetResults: Array<{
    dataset: MigrationDatasetKey;
    sheetName: string;
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    errorCount: number;
  }>;
}

interface DataMigrationConsoleProps {
  onFeedback: (fb: { type: 'ok' | 'err'; text: string } | null) => void;
  onDataImported: () => Promise<void> | void;
}

export const DataMigrationConsole: React.FC<DataMigrationConsoleProps> = ({
  onFeedback,
  onDataImported,
}) => {
  const { locale, token, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const [activeSection, setActiveSection] = useState<ConsoleSection>('import');
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [loadingDatasets, setLoadingDatasets] = useState(true);
  const [includeSample, setIncludeSample] = useState(true);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [expandedSchemaKey, setExpandedSchemaKey] = useState<MigrationDatasetKey | null>(null);

  // Import & Mapping state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedDataset, setSelectedDataset] = useState<MigrationDatasetKey | 'AUTO'>('AUTO');
  const [duplicateMode, setDuplicateMode] = useState<DuplicateMode>('UPSERT');
  const [errorMode, setErrorMode] = useState<ErrorMode>('STRICT');
  const [decreeRef, setDecreeRef] = useState('');
  const [uploadedFile, setUploadedFile] = useState<{
    name: string;
    sizeBytes: number;
    base64: string;
  } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<MigrationInspectResponse | null>(null);
  const [selectedSheetName, setSelectedSheetName] = useState<string>('');
  const [fieldMapping, setFieldMapping] = useState<Record<string, string>>({});
  const [mappingCustomized, setMappingCustomized] = useState(false);
  const [validatingMapping, setValidatingMapping] = useState(false);
  const [mappingValidationReport, setMappingValidationReport] =
    useState<SchemaMappingValidationReport | null>(null);

  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [commitResult, setCommitResult] = useState<CommitResponse | null>(null);
  const [sheetFilter, setSheetFilter] = useState<string>('ALL');
  const [rowStatusFilter, setRowStatusFilter] = useState<
    'ALL' | 'CREATE' | 'UPDATE' | 'SKIP' | 'ERROR' | 'WARNINGS'
  >('ALL');

  // Audit Trail & Batches state
  const [batches, setBatches] = useState<MigrationBatchRecord[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(false);
  const [auditRecords, setAuditRecords] = useState<MigrationRecordAuditItem[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [loadingAudits, setLoadingAudits] = useState(false);
  const [auditBatchFilter, setAuditBatchFilter] = useState<string>('');
  const [auditDatasetFilter, setAuditDatasetFilter] = useState<string>('ALL');
  const [auditActionFilter, setAuditActionFilter] = useState<string>('ALL');
  const [auditSearch, setAuditSearch] = useState<string>('');
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);

  const datasetMap = useMemo(() => {
    const map = new Map<MigrationDatasetKey, DatasetSummary>();
    for (const d of datasets) map.set(d.key, d);
    return map;
  }, [datasets]);

  const effectiveMappingDataset: MigrationDatasetKey | null = useMemo(() => {
    if (selectedDataset !== 'AUTO') return selectedDataset;
    if (inspection?.detectedDataset) return inspection.detectedDataset;
    return null;
  }, [inspection, selectedDataset]);

  const activeSchemaDef = useMemo(() => {
    if (!effectiveMappingDataset) return null;
    return datasetMap.get(effectiveMappingDataset) ?? null;
  }, [datasetMap, effectiveMappingDataset]);

  const loadMetadata = useCallback(async () => {
    setLoadingDatasets(true);
    try {
      const res = await apiFetch<{ datasets: DatasetSummary[] }>(
        '/api/v1/grad-studies/admin/import/datasets'
      );
      if (res.ok) {
        setDatasets(res.data.datasets);
      }
    } finally {
      setLoadingDatasets(false);
    }
  }, [apiFetch]);

  const loadBatches = useCallback(async () => {
    setLoadingBatches(true);
    try {
      const res = await apiFetch<{ batches: MigrationBatchRecord[] }>(
        '/api/v1/grad-studies/admin/migration/batches?limit=40'
      );
      if (res.ok) {
        setBatches(res.data.batches);
      }
    } finally {
      setLoadingBatches(false);
    }
  }, [apiFetch]);

  const loadAuditRecords = useCallback(
    async (opts?: {
      batchId?: string;
      datasetKey?: string;
      action?: string;
      search?: string;
    }) => {
      setLoadingAudits(true);
      try {
        const bId = opts?.batchId !== undefined ? opts.batchId : auditBatchFilter;
        const dKey = opts?.datasetKey !== undefined ? opts.datasetKey : auditDatasetFilter;
        const act = opts?.action !== undefined ? opts.action : auditActionFilter;
        const q = opts?.search !== undefined ? opts.search : auditSearch;

        const qs = new URLSearchParams();
        if (bId) qs.set('batchId', bId);
        if (dKey && dKey !== 'ALL') qs.set('datasetKey', dKey);
        if (act && act !== 'ALL') qs.set('action', act);
        if (q.trim()) qs.set('search', q.trim());
        qs.set('limit', '150');

        const res = await apiFetch<{ total: number; records: MigrationRecordAuditItem[] }>(
          `/api/v1/grad-studies/admin/migration/records?${qs.toString()}`
        );
        if (res.ok) {
          setAuditTotal(res.data.total);
          setAuditRecords(res.data.records);
        }
      } finally {
        setLoadingAudits(false);
      }
    },
    [apiFetch, auditActionFilter, auditBatchFilter, auditDatasetFilter, auditSearch]
  );

  useEffect(() => {
    loadMetadata();
    loadBatches();
    loadAuditRecords({ batchId: '', datasetKey: 'ALL', action: 'ALL', search: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const downloadTemplate = async (
    target: TemplateTargetKey,
    format: 'xlsx' | 'csv' | 'json'
  ) => {
    if (!token) return;
    const downloadId = `${target}:${format}`;
    setDownloadingKey(downloadId);
    onFeedback(null);
    try {
      const url = `/api/v1/grad-studies/admin/import/template/${target}?format=${format}&locale=${locale}&sample=${includeSample ? '1' : '0'}`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        onFeedback({
          type: 'err',
          text:
            (isAr ? errJson.messageAr : errJson.messageEn) ||
            errJson.error ||
            'Failed to download template',
        });
        return;
      }
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      const fallbackName =
        target === 'master_workbook'
          ? `alrifaq_sis_legacy_migration_master.${format}`
          : `alrifaq_sis_template_${target}.${format}`;
      const filename = match?.[1] || fallbackName;

      downloadBlob(blob, filename);
    } finally {
      setDownloadingKey(null);
    }
  };

  const getCleanMappingPayload = (
    mapping: Record<string, string>,
    schemaKey: MigrationDatasetKey | null,
    isMasterWorkbook?: boolean
  ): Record<string, string> | undefined => {
    if (isMasterWorkbook && selectedDataset === 'AUTO') return undefined;
    if (!schemaKey) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(mapping)) {
      if (v && v.trim()) out[k] = v.trim();
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const runSchemaValidation = useCallback(
    async (
      file: { name: string; base64: string },
      datasetKey: MigrationDatasetKey | null,
      mappingToUse: Record<string, string>,
      sheetNameVal?: string
    ) => {
      if (!datasetKey) {
        setMappingValidationReport(null);
        return;
      }
      setValidatingMapping(true);
      try {
        const res = await apiFetch<SchemaMappingValidationReport>(
          '/api/v1/grad-studies/admin/migration/validate-mapping',
          {
            method: 'POST',
            body: JSON.stringify({
              fileName: file.name,
              contentBase64: file.base64,
              dataset: datasetKey,
              sheetName: sheetNameVal || undefined,
              fieldMapping: getCleanMappingPayload(mappingToUse, datasetKey, false),
            }),
          }
        );
        if (res.ok) {
          setMappingValidationReport(res.data);
        }
      } finally {
        setValidatingMapping(false);
      }
    },
    [apiFetch, selectedDataset]
  );

  const runPreview = useCallback(
    async (
      file: { name: string; base64: string },
      datasetVal: MigrationDatasetKey | 'AUTO',
      dupVal: DuplicateMode,
      mappingToUse?: Record<string, string>,
      sheetNameVal?: string
    ) => {
      setPreviewing(true);
      setCommitResult(null);
      onFeedback(null);
      try {
        const res = await apiFetch<PreviewResponse>(
          '/api/v1/grad-studies/admin/migration/preview',
          {
            method: 'POST',
            body: JSON.stringify({
              fileName: file.name,
              contentBase64: file.base64,
              dataset: datasetVal,
              sheetName: sheetNameVal || undefined,
              duplicateMode: dupVal,
              fieldMapping: mappingToUse,
            }),
          }
        );
        if (!res.ok) {
          setPreview(null);
          onFeedback({
            type: 'err',
            text:
              res.errorMessage ||
              (isAr ? 'فشل فحص ومطابقة الملف.' : 'Failed to validate uploaded file.'),
          });
          return;
        }
        setPreview(res.data);
        setSheetFilter('ALL');
        setRowStatusFilter(res.data.summary.errorCount > 0 ? 'ERROR' : 'ALL');
      } finally {
        setPreviewing(false);
      }
    },
    [apiFetch, isAr, onFeedback]
  );

  const inspectUploadedFile = async (
    nextFile: { name: string; sizeBytes: number; base64: string },
    datasetPreference: MigrationDatasetKey | 'AUTO',
    sheetPreference?: string
  ) => {
    setInspecting(true);
    setPreview(null);
    setCommitResult(null);
    setMappingValidationReport(null);
    onFeedback(null);
    try {
      const inspectRes = await apiFetch<MigrationInspectResponse>(
        '/api/v1/grad-studies/admin/migration/inspect',
        {
          method: 'POST',
          body: JSON.stringify({
            fileName: nextFile.name,
            contentBase64: nextFile.base64,
            dataset: datasetPreference,
            sheetName: sheetPreference || undefined,
          }),
        }
      );
      if (!inspectRes.ok) {
        setInspection(null);
        setFieldMapping({});
        onFeedback({
          type: 'err',
          text:
            inspectRes.errorMessage ||
            (isAr ? 'تعذر فحص أعمدة الملف.' : 'Failed to inspect uploaded file columns.'),
        });
        return;
      }

      const data = inspectRes.data;
      setInspection(data);
      setSelectedSheetName(data.activeSheetName ?? '');
      setMappingCustomized(false);

      const resolvedDs =
        datasetPreference !== 'AUTO' ? datasetPreference : data.detectedDataset;
      const suggested = resolvedDs ? data.suggestedMappingsByDataset[resolvedDs] ?? {} : {};
      setFieldMapping(suggested);

      const isMultiSheetMaster =
        data.fileFormat === 'xlsx' && data.sheetNames.length > 1 && datasetPreference === 'AUTO' && !sheetPreference;
      if (resolvedDs) {
        await runSchemaValidation(
          nextFile,
          resolvedDs,
          suggested,
          data.activeSheetName
        );
      }
      if (resolvedDs || isMultiSheetMaster) {
        await runPreview(
          nextFile,
          datasetPreference,
          duplicateMode,
          isMultiSheetMaster ? undefined : getCleanMappingPayload(suggested, resolvedDs, false),
          sheetPreference || (datasetPreference !== 'AUTO' ? data.activeSheetName : undefined)
        );
      }
    } finally {
      setInspecting(false);
    }
  };

  const handleFileChosen = async (file: File | null) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv') && !lower.endsWith('.json')) {
      onFeedback({
        type: 'err',
        text: isAr
          ? 'الصيغة غير مدعومة. يرجى رفع ملف CSV (.csv) أو JSON (.json) أو Excel (.xlsx).'
          : 'Unsupported file format. Please upload a .csv, .json, or .xlsx file.',
      });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onFeedback({
        type: 'err',
        text: isAr ? 'يتجاوز الملف الحد الأقصى (10 ميجابايت).' : 'File exceeds 10 MB limit.',
      });
      return;
    }

    const buffer = await file.arrayBuffer();
    const base64 = arrayBufferToBase64(buffer);
    const nextFile = { name: file.name, sizeBytes: file.size, base64 };
    setUploadedFile(nextFile);
    setSelectedSheetName('');
    await inspectUploadedFile(nextFile, selectedDataset);
  };

  const handleDatasetChange = async (nextDs: MigrationDatasetKey | 'AUTO') => {
    setSelectedDataset(nextDs);
    setMappingCustomized(false);
    if (!inspection) return;
    const resolved = nextDs !== 'AUTO' ? nextDs : inspection.detectedDataset;
    const suggested = resolved ? inspection.suggestedMappingsByDataset[resolved] ?? {} : {};
    setFieldMapping(suggested);
    if (uploadedFile && resolved) {
      await runSchemaValidation(uploadedFile, resolved, suggested, selectedSheetName || inspection.activeSheetName);
    } else {
      setMappingValidationReport(null);
    }
    if (uploadedFile && (resolved || (inspection.fileFormat === 'xlsx' && nextDs === 'AUTO'))) {
      const isMaster =
        inspection.fileFormat === 'xlsx' && inspection.sheetNames.length > 1 && nextDs === 'AUTO';
      await runPreview(
        uploadedFile,
        nextDs,
        duplicateMode,
        isMaster ? undefined : getCleanMappingPayload(suggested, resolved, false),
        nextDs !== 'AUTO' ? (selectedSheetName || inspection.activeSheetName) : undefined
      );
    }
  };

  const handleSheetChange = async (nextSheet: string) => {
    setSelectedSheetName(nextSheet);
    if (!uploadedFile) return;
    await inspectUploadedFile(uploadedFile, selectedDataset, nextSheet);
  };

  const handleResetSuggestedMapping = () => {
    if (!inspection || !effectiveMappingDataset) return;
    const suggested = inspection.suggestedMappingsByDataset[effectiveMappingDataset] ?? {};
    setFieldMapping(suggested);
    setMappingCustomized(false);
    if (uploadedFile) {
      void runSchemaValidation(uploadedFile, effectiveMappingDataset, suggested, selectedSheetName || inspection.activeSheetName);
    }
  };

  const handleClearMapping = () => {
    setFieldMapping({});
    setMappingCustomized(true);
    setMappingValidationReport(null);
  };

  const handleValidateSchemaClick = async () => {
    if (!uploadedFile || !effectiveMappingDataset) return;
    await runSchemaValidation(
      uploadedFile,
      effectiveMappingDataset,
      fieldMapping,
      selectedSheetName || inspection?.activeSheetName
    );
  };

  const handleTriggerValidate = async () => {
    if (!uploadedFile) return;
    const isMaster =
      inspection?.fileFormat === 'xlsx' &&
      (inspection.sheetNames.length ?? 0) > 1 &&
      selectedDataset === 'AUTO';
    const mappingPayload = getCleanMappingPayload(
      fieldMapping,
      effectiveMappingDataset,
      isMaster
    );
    if (effectiveMappingDataset) {
      await runSchemaValidation(
        uploadedFile,
        effectiveMappingDataset,
        fieldMapping,
        selectedSheetName || inspection?.activeSheetName
      );
    }
    await runPreview(
      uploadedFile,
      selectedDataset,
      duplicateMode,
      mappingPayload,
      selectedDataset !== 'AUTO' ? (selectedSheetName || inspection?.activeSheetName) : undefined
    );
  };

  const handleCommit = async () => {
    if (!uploadedFile || !preview) return;
    if (decreeRef.trim().length < 3) {
      onFeedback({
        type: 'err',
        text: isAr
          ? 'يرجى إدخال مرجع قرار الترحيل (3 أحرف على الأقل) قبل تنفيذ الاستيراد.'
          : 'Please enter the migration decree reference (at least 3 characters) before committing.',
      });
      return;
    }
    setCommitting(true);
    onFeedback(null);
    try {
      const isMaster = preview.detectedMasterWorkbook && selectedDataset === 'AUTO';
      const mappingPayload = getCleanMappingPayload(
        fieldMapping,
        effectiveMappingDataset,
        isMaster
      );
      const res = await apiFetch<CommitResponse>('/api/v1/grad-studies/admin/migration/commit', {
        method: 'POST',
        body: JSON.stringify({
          fileName: uploadedFile.name,
          contentBase64: uploadedFile.base64,
          dataset: selectedDataset,
          sheetName: selectedDataset !== 'AUTO' ? (selectedSheetName || inspection?.activeSheetName) : undefined,
          duplicateMode,
          errorMode,
          decreeRef,
          fieldMapping: mappingPayload,
        }),
      });
      if (!res.ok) {
        onFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تنفيذ الترحيل.' : 'Migration commit failed.'),
        });
        return;
      }
      setCommitResult(res.data);
      setAuditBatchFilter(res.data.batchId);
      onFeedback({
        type: 'ok',
        text: isAr
          ? `تم تنفيذ دفعة الترحيل (${res.data.batchId}): ${res.data.summary.createdCount} إنشاء · ${res.data.summary.updatedCount} تحديث · ${res.data.summary.skippedCount} متجاوز.`
          : `Migration batch ${res.data.batchId} committed: ${res.data.summary.createdCount} created · ${res.data.summary.updatedCount} updated · ${res.data.summary.skippedCount} skipped.`,
      });
      await Promise.all([
        loadMetadata(),
        loadBatches(),
        loadAuditRecords({ batchId: res.data.batchId }),
        onDataImported(),
      ]);
    } finally {
      setCommitting(false);
    }
  };

  const exportValidationReportCsv = () => {
    if (!preview) return;
    const headers = ['Sheet', 'Dataset', 'Row', 'Key', 'Action', 'Summary', 'Errors', 'Warnings'];
    const rows = preview.sheets.flatMap((sheet) =>
      sheet.rows.map((r) => [
        r.sheetName,
        r.dataset,
        r.rowNumber,
        r.key,
        r.action,
        isAr ? r.summaryAr : r.summaryEn,
        (isAr ? r.errorsAr : r.errorsEn).join(' | '),
        (isAr ? r.warningsAr : r.warningsEn).join(' | '),
      ])
    );
    downloadCsv(
      headers,
      rows,
      `validation_report_${preview.fileName.replace(/\.[^.]+$/, '')}.csv`
    );
  };

  const exportErrorsOnlyCsv = () => {
    if (!preview) return;
    const headers = ['Sheet', 'Dataset', 'Row', 'Key', 'Decree501_Errors', 'Warnings', 'Summary'];
    const rows = preview.sheets.flatMap((sheet) =>
      sheet.rows
        .filter((r) => r.action === 'ERROR')
        .map((r) => [
          r.sheetName,
          r.dataset,
          r.rowNumber,
          r.key,
          (isAr ? r.errorsAr : r.errorsEn).join(' | '),
          (isAr ? r.warningsAr : r.warningsEn).join(' | '),
          isAr ? r.summaryAr : r.summaryEn,
        ])
    );
    downloadCsv(
      headers,
      rows,
      `remediation_errors_${preview.fileName.replace(/\.[^.]+$/, '')}.csv`
    );
  };

  const exportAuditTrailCsv = () => {
    if (auditRecords.length === 0) return;
    const headers = [
      'BatchId',
      'Dataset',
      'Row',
      'RecordKey',
      'EntityType',
      'EntityId',
      'Action',
      'Summary',
      'Warnings',
      'Errors',
      'DecreeRef',
      'Actor',
      'Timestamp',
    ];
    const rows = auditRecords.map((rec) => [
      rec.batchId,
      rec.datasetKey,
      rec.rowNumber,
      rec.recordKey,
      rec.entityType,
      rec.entityId ?? '',
      rec.action,
      isAr ? rec.summaryAr : rec.summaryEn,
      rec.validationWarnings.join(' | '),
      rec.validationErrors.join(' | '),
      rec.decreeRef,
      isAr ? rec.actorNameAr : rec.actorNameEn,
      rec.createdAt,
    ]);
    downloadCsv(headers, rows, `migration_audit_trail_${auditBatchFilter || 'all'}.csv`);
  };

  const filteredPreviewRows = useMemo(() => {
    if (!preview) return [];
    const out: PreviewRow[] = [];
    for (const s of preview.sheets) {
      if (sheetFilter !== 'ALL' && s.sheetName !== sheetFilter) continue;
      for (const r of s.rows) {
        if (rowStatusFilter === 'WARNINGS') {
          if (r.warningsAr.length === 0) continue;
        } else if (rowStatusFilter !== 'ALL' && r.action !== rowStatusFilter) {
          continue;
        }
        out.push(r);
      }
    }
    return out;
  }, [preview, rowStatusFilter, sheetFilter]);

  const canCommit =
    Boolean(uploadedFile && preview) &&
    !previewing &&
    !committing &&
    !inspecting &&
    (errorMode === 'VALID_ONLY'
      ? preview!.summary.validRows > 0
      : preview!.summary.errorCount === 0 && preview!.summary.validRows > 0);

  const currentAssistantStep = commitResult
    ? 4
    : preview
      ? 4
      : inspection
        ? 3
        : uploadedFile
          ? 2
          : 1;

  return (
    <div className="space-y-5">
      {/* Console Header & Mode Switcher */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-start justify-between gap-4 p-5 border-b border-slate-200">
          <div className="space-y-1 max-w-3xl">
            <div className="flex items-center gap-2">
              <Database className="w-5 h-5 text-brand shrink-0" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900">
                {isAr
                  ? 'مساعد ترحيل بيانات المنظومة السابقة والتحقق من توافق القرار 501'
                  : 'Interactive Legacy SIS Data Migration Assistant & Decree 501 Validator'}
              </h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isAr
                ? 'ترحيل موجه خطوة بخطوة لدليل المقررات، كادر هيئة التدريس، وسجلات الدرجات والمقررات التاريخية من ملفات CSV و Excel مع مدقق تفاعلي لمطابقة الأعمدة والفحص الجاف الذري.'
                : 'Guided migration assistant for Course Catalogs, Faculty Rosters, and Historical Student Transcripts with interactive CSV/Excel schema mapping validators, dry-run checks, and atomic audit commits.'}
            </p>
          </div>

          <div className="flex items-center gap-4 text-xs text-slate-600 shrink-0">
            <div className="text-end">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">
                {isAr ? 'الدفعات المنفذة' : 'Executed Batches'}
              </p>
              <p className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                {batches.length}
              </p>
            </div>
            <div className="h-7 w-px bg-slate-200" aria-hidden="true" />
            <div className="text-end">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">
                {isAr ? 'جداول القرار 501' : 'Decree 501 Tables'}
              </p>
              <p className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                {datasets.length || 8}
              </p>
            </div>
          </div>
        </div>

        {/* Console Navigation Tabs */}
        <div
          role="tablist"
          aria-label={isAr ? 'أقسام مساعد الترحيل' : 'Migration Assistant Sections'}
          className="flex items-center gap-1 px-5 border-b border-slate-200 bg-slate-50/70 overflow-x-auto no-scrollbar"
        >
          {(
            [
              {
                id: 'import' as const,
                icon: ArrowLeftRight,
                ar: '1. مساعد الترحيل ومطابقة الأعمدة',
                en: '1. Guided Migration & Mapping',
              },
              {
                id: 'schemas' as const,
                icon: Layers,
                ar: '2. مخططات القرار 501 والقوالب',
                en: '2. Decree 501 Schemas & Templates',
              },
              {
                id: 'audit' as const,
                icon: History,
                ar: '3. سجل تدقيق السجلات والدفعات',
                en: '3. Per-Record Audit Trail',
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveSection(tab.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'border-emerald-800 text-emerald-900 font-semibold bg-white'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isAr ? tab.ar : tab.en}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* SECTION 1: INTERACTIVE LEGACY MIGRATION ASSISTANT */}
      {activeSection === 'import' && (
        <div className="space-y-5">
          {/* 4-Step Progress Bar */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 rounded-lg border border-slate-200 bg-white p-3">
            {(
              [
                { step: 1, ar: '1. اختيار المسار والجاهزية', en: '1. Track & Prerequisites' },
                { step: 2, ar: '2. رفع CSV / Excel والسياسات', en: '2. Upload & Policies' },
                { step: 3, ar: '3. مدقق مطابقة المخطط', en: '3. Schema Mapping Validator' },
                { step: 4, ar: '4. المعاينة الجافة والترحيل', en: '4. Dry-Run & Atomic Commit' },
              ] as const
            ).map((s) => {
              const done = currentAssistantStep > s.step || (s.step === 4 && Boolean(commitResult));
              const active = currentAssistantStep === s.step;
              return (
                <div
                  key={s.step}
                  className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${
                    done
                      ? 'border-emerald-200 bg-emerald-50/50 text-emerald-900 font-medium'
                      : active
                        ? 'border-slate-900 bg-slate-50 text-slate-900 font-semibold'
                        : 'border-slate-200 bg-white text-slate-500'
                  }`}
                >
                  {done ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-800 shrink-0" aria-hidden="true" />
                  ) : (
                    <span className="font-mono tabular-nums text-[11px] font-bold shrink-0">
                      0{s.step}
                    </span>
                  )}
                  <span className="truncate">{isAr ? s.ar : s.en}</span>
                </div>
              );
            })}
          </div>

          {/* Step 1: Guided Migration Tracks (Course Catalogs, Faculty Rosters, Historical Transcripts) */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <MigrationAssistantTracks
              isAr={isAr}
              datasets={datasets}
              loading={loadingDatasets}
              selectedDataset={selectedDataset}
              downloadingKey={downloadingKey}
              onSelectTrack={(ds) => void handleDatasetChange(ds)}
              onDownloadTemplate={(target, fmt) => void downloadTemplate(target, fmt)}
            />
          </div>

          {/* Step 2: Upload + Policy Configuration */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? 'الخطوة الثانية: رفع ملف CSV أو Excel وضبط سياسة الترحيل'
                    : 'Step 2: Upload Legacy CSV/Excel/JSON & Configure Policies'}
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isAr
                    ? 'يدعم الصيغ: CSV (بفاصلة أو فاصلة منقوطة) · JSON · Excel (.xlsx متعدد الأوراق)'
                    : 'Supports CSV (comma or semicolon), JSON (array or {records}), and multi-sheet Excel (.xlsx)'}
                </p>
              </div>
              {uploadedFile && (
                <button
                  type="button"
                  onClick={() => {
                    setUploadedFile(null);
                    setInspection(null);
                    setSelectedSheetName('');
                    setFieldMapping({});
                    setMappingCustomized(false);
                    setMappingValidationReport(null);
                    setPreview(null);
                    setCommitResult(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isAr ? 'بدء ملف جديد' : 'Reset File'}</span>
                </button>
              )}
            </div>

            {/* Drag and Drop Area */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const dropped = e.dataTransfer.files?.[0] ?? null;
                void handleFileChosen(dropped);
              }}
              className={`rounded-lg border-2 border-dashed p-6 text-center transition-colors ${
                dragActive
                  ? 'border-emerald-700 bg-emerald-50/40'
                  : 'border-slate-300 bg-slate-50/50 hover:border-slate-400'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.json,.xlsx,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                onChange={(e) => void handleFileChosen(e.target.files?.[0] ?? null)}
              />
              <Upload className="w-7 h-7 text-slate-400 mx-auto mb-2" aria-hidden="true" />
              {uploadedFile ? (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900 font-mono">
                    {uploadedFile.name}
                  </p>
                  <p className="text-xs text-slate-600 font-mono tabular-nums">
                    {(uploadedFile.sizeBytes / 1024).toFixed(1)} KB
                    {inspection
                      ? ` · ${inspection.fileFormat.toUpperCase()}${
                          inspection.detectedDelimiter
                            ? ` (${inspection.detectedDelimiter === ';' ? ';' : ','})`
                            : ''
                        }${
                          inspection.activeSheetName && inspection.fileFormat === 'xlsx'
                            ? ` [${inspection.activeSheetName}]`
                            : ''
                        } · ${inspection.totalRows} ${isAr ? 'صف بيانات' : 'data rows'} · ${inspection.sourceColumns.length} ${isAr ? 'عمود' : 'columns'}`
                      : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 hover:underline"
                  >
                    <span>{isAr ? 'استبدال الملف المرفوع' : 'Choose a different file'}</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm font-medium text-slate-800">
                    {isAr
                      ? 'اسحب وأفلت ملف CSV أو JSON أو Excel هنا، أو انقر للاختيار'
                      : 'Drag and drop a CSV, JSON, or Excel (.xlsx) export here, or browse'}
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="btn-brand inline-flex items-center gap-2 px-4 py-2 min-h-[40px] sm:min-h-0 text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isAr ? 'اختيار ملف للترحيل' : 'Select Migration File'}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Governance Options Row */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {isAr ? 'مخطط القرار 501 المستهدف' : 'Target Decree 501 Schema'}
                </label>
                <select
                  value={selectedDataset}
                  onChange={(e) =>
                    void handleDatasetChange(e.target.value as MigrationDatasetKey | 'AUTO')
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 min-h-[38px] sm:min-h-0 text-xs text-slate-900"
                >
                  <option value="AUTO">
                    {isAr
                      ? inspection?.detectedDataset
                        ? `كشف تلقائي (${datasetMap.get(inspection.detectedDataset)?.titleAr ?? inspection.detectedDataset})`
                        : 'كشف تلقائي من الأعمدة / الأوراق'
                      : inspection?.detectedDataset
                        ? `Auto-Detected (${datasetMap.get(inspection.detectedDataset)?.titleEn ?? inspection.detectedDataset})`
                        : 'Auto-Detect Schema'}
                  </option>
                  {datasets.map((ds) => (
                    <option key={ds.key} value={ds.key}>
                      {String(ds.order).padStart(2, '0')}. {isAr ? ds.titleAr : ds.titleEn}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {isAr ? 'سياسة التكرار (المفتاح الفريد)' : 'Duplicate Key Policy'}
                </label>
                <select
                  value={duplicateMode}
                  onChange={(e) => setDuplicateMode(e.target.value as DuplicateMode)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 min-h-[38px] sm:min-h-0 text-xs text-slate-900"
                >
                  <option value="UPSERT">
                    {isAr
                      ? 'تحديث الموجود وإضافة الجديد (UPSERT)'
                      : 'Update existing & create new (UPSERT)'}
                  </option>
                  <option value="SKIP">
                    {isAr ? 'تجاهل السجلات الموجودة (SKIP)' : 'Skip existing records (SKIP)'}
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {isAr ? 'سياسة معالجة الأخطاء' : 'Validation Error Policy'}
                </label>
                <select
                  value={errorMode}
                  onChange={(e) => setErrorMode(e.target.value as ErrorMode)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 min-h-[38px] sm:min-h-0 text-xs text-slate-900"
                >
                  <option value="STRICT">
                    {isAr
                      ? 'صارم: منع الترحيل عند وجود أي خطأ (STRICT)'
                      : 'Strict: Block commit if any error exists'}
                  </option>
                  <option value="VALID_ONLY">
                    {isAr
                      ? 'استيراد الصفوف السليمة وتسجيل الأخطاء (VALID_ONLY)'
                      : 'Import valid rows & audit-skip errors'}
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {isAr ? 'مرجع القرار الإداري للترحيل *' : 'Migration Decree Reference *'}
                </label>
                <input
                  type="text"
                  value={decreeRef}
                  onChange={(e) => setDecreeRef(e.target.value)}
                  placeholder={isAr ? 'مثال: DEC-MIG-2026-01' : 'e.g. DEC-MIG-2026-01'}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 min-h-[38px] sm:min-h-0 text-xs font-mono text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Step 3: Interactive Schema Mapping Validator */}
          {inspecting && (
            <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-xs text-slate-600">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
              <span>
                {isAr
                  ? 'جاري تحليل أعمدة الملف وتشغيل مدقق مخططات القرار 501...'
                  : 'Inspecting CSV/Excel columns and running Decree 501 schema mapping validators...'}
              </span>
            </div>
          )}

          {inspection && !inspecting && (
            <SchemaMappingValidatorGrid
              isAr={isAr}
              inspection={inspection}
              activeSchemaDef={activeSchemaDef}
              fieldMapping={fieldMapping}
              mappingCustomized={mappingCustomized}
              validatingMapping={validatingMapping}
              previewing={previewing}
              validationReport={mappingValidationReport}
              onChangeSheet={(sheet) => void handleSheetChange(sheet)}
              onUpdateMapping={(targetKey, srcCol) => {
                setMappingCustomized(true);
                setMappingValidationReport(null);
                setFieldMapping((prev) => ({ ...prev, [targetKey]: srcCol }));
              }}
              onReplaceMapping={(nextMap, customized) => {
                setFieldMapping(nextMap);
                setMappingCustomized(customized);
                setMappingValidationReport(null);
                if (uploadedFile && effectiveMappingDataset) {
                  void runSchemaValidation(
                    uploadedFile,
                    effectiveMappingDataset,
                    nextMap,
                    selectedSheetName || inspection.activeSheetName
                  );
                }
              }}
              onResetSuggested={handleResetSuggestedMapping}
              onClearMapping={handleClearMapping}
              onValidateMapping={() => void handleValidateSchemaClick()}
              onRunDryRunPreview={() => void handleTriggerValidate()}
              onNotify={(fb) => onFeedback(fb)}
            />
          )}

          {/* Step 4: Dry-Run Validation Preview & Atomic Commit */}
          {previewing && (
            <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-xs text-slate-600">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
              <span>
                {isAr
                  ? 'جاري فحص السجلات والتحقق من قواعد القرار 501...'
                  : 'Running Decree 501 schema and business-rule checks...'}
              </span>
            </div>
          )}

          {preview && !previewing && (
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">
                    {isAr
                      ? 'الخطوة الرابعة: نتائج التحقق والمعاينة الجافة والترحيل الذري'
                      : 'Step 4: Decree 501 Validation Preview & Atomic Commit'}
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono">
                    {preview.fileName} · {preview.fileFormat.toUpperCase()} ·{' '}
                    {preview.summary.sheetsProcessed} {isAr ? 'مجموعات' : 'dataset(s)'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {preview.summary.errorCount > 0 && (
                    <button
                      type="button"
                      onClick={exportErrorsOnlyCsv}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50/70 px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-red-900 hover:bg-red-100 whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {isAr
                          ? `تصدير الأخطاء فقط (${preview.summary.errorCount})`
                          : `Errors Only CSV (${preview.summary.errorCount})`}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={exportValidationReportCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isAr ? 'تقرير الفحص الكامل (CSV)' : 'Validation Report CSV'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canCommit}
                    onClick={() => void handleCommit()}
                    className="btn-brand inline-flex items-center gap-1.5 px-4 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {committing
                        ? isAr
                          ? 'جاري الترحيل...'
                          : 'Committing...'
                        : isAr
                          ? `اعتماد وترحيل (${preview.summary.validRows} سجل)`
                          : `Commit Migration (${preview.summary.validRows} rows)`}
                    </span>
                  </button>
                </div>
              </div>

              {/* 4 Summary Metrics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-[11px] uppercase tracking-wide text-slate-500">
                    {isAr ? 'إجمالي السجلات' : 'Total Records'}
                  </p>
                  <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
                    {preview.summary.totalRows}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-[11px] uppercase tracking-wide text-emerald-800">
                    {isAr ? 'جاهز (إنشاء / تحديث)' : 'Ready (Create / Update)'}
                  </p>
                  <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-emerald-800">
                    {preview.summary.createCount} / {preview.summary.updateCount}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-[11px] uppercase tracking-wide text-slate-600">
                    {isAr ? 'متجاوز (موجود مسبقاً)' : 'Skipped (Duplicate)'}
                  </p>
                  <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-700">
                    {preview.summary.skipCount}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-[11px] uppercase tracking-wide text-red-700">
                    {isAr ? 'أخطاء / تنبيهات' : 'Errors / Warnings'}
                  </p>
                  <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-red-700">
                    {preview.summary.errorCount}{' '}
                    <span className="text-amber-700 text-sm">/ {preview.summary.warningCount}</span>
                  </p>
                </div>
              </div>

              {/* Post-commit Banner */}
              {commitResult && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 text-xs text-emerald-950">
                    <CheckCircle2 className="w-4 h-4 text-emerald-800 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">
                        {isAr
                          ? `اكتمل الترحيل الذري بنجاح · رقم الدفعة: ${commitResult.batchId}`
                          : `Atomic Migration Committed · Batch ID: ${commitResult.batchId}`}
                      </p>
                      <p className="text-emerald-900 mt-0.5 font-mono tabular-nums">
                        {isAr
                          ? `إنشاء: ${commitResult.summary.createdCount} · تحديث: ${commitResult.summary.updatedCount} · متجاوز: ${commitResult.summary.skippedCount} · أخطاء مستبعدة: ${commitResult.summary.errorRowsSkipped}${
                              commitResult.summary.gpaRecalculatedStudents > 0
                                ? ` · تحديث المعدل التراكمي: ${commitResult.summary.gpaRecalculatedStudents} طالب`
                                : ''
                            }`
                          : `Created: ${commitResult.summary.createdCount} · Updated: ${commitResult.summary.updatedCount} · Skipped: ${commitResult.summary.skippedCount} · Error-Skipped: ${commitResult.summary.errorRowsSkipped}${
                              commitResult.summary.gpaRecalculatedStudents > 0
                                ? ` · GPA Recalculated: ${commitResult.summary.gpaRecalculatedStudents} student(s)`
                                : ''
                            }`}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAuditBatchFilter(commitResult.batchId);
                      setActiveSection('audit');
                      void loadAuditRecords({ batchId: commitResult.batchId });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-white px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-emerald-900 hover:bg-emerald-50 whitespace-nowrap shrink-0"
                  >
                    <History className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isAr ? 'عرض سجل تدقيق الدفعة' : 'Inspect Batch Audit Trail'}</span>
                  </button>
                </div>
              )}

              {/* Filters for Preview Rows */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {preview.sheets.length > 1 && (
                    <select
                      value={sheetFilter}
                      onChange={(e) => setSheetFilter(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="ALL">{isAr ? 'كل الأوراق' : 'All Sheets'}</option>
                      {preview.sheets.map((s) => (
                        <option key={s.sheetName} value={s.sheetName}>
                          {s.sheetName} ({s.totalRows})
                        </option>
                      ))}
                    </select>
                  )}

                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                    {(
                      [
                        { id: 'ALL' as const, ar: 'الكل', en: 'All' },
                        { id: 'CREATE' as const, ar: 'إنشاء', en: 'Create' },
                        { id: 'UPDATE' as const, ar: 'تحديث', en: 'Update' },
                        { id: 'SKIP' as const, ar: 'تجاوز', en: 'Skip' },
                        { id: 'ERROR' as const, ar: 'أخطاء', en: 'Errors' },
                        { id: 'WARNINGS' as const, ar: 'تنبيهات', en: 'Warnings' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setRowStatusFilter(f.id)}
                        className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                          rowStatusFilter === f.id
                            ? 'bg-white text-slate-900 font-semibold border border-slate-200'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {isAr ? f.ar : f.en}
                      </button>
                    ))}
                  </div>
                </div>

                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {filteredPreviewRows.length} / {preview.summary.totalRows} {isAr ? 'صف' : 'rows'}
                </span>
              </div>

              {/* Preview Table */}
              <div className="overflow-x-auto max-h-[420px] border border-slate-200 rounded-lg">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="py-2 px-3 text-start font-semibold">#</th>
                      <th className="py-2 px-3 text-start font-semibold">
                        {isAr ? 'المعرف' : 'Key'}
                      </th>
                      <th className="py-2 px-3 text-start font-semibold">
                        {isAr ? 'الإجراء' : 'Action'}
                      </th>
                      <th className="py-2 px-3 text-start font-semibold">
                        {isAr ? 'الملخص والنتيجة' : 'Summary & Validation Notes'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredPreviewRows.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-8 text-center text-slate-500">
                          {isAr ? 'لا توجد صفوف مطابقة للتصفية.' : 'No rows match the selected filter.'}
                        </td>
                      </tr>
                    ) : (
                      filteredPreviewRows.slice(0, 250).map((r, i) => (
                        <tr key={`${r.sheetName}-${r.rowNumber}-${i}`} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-500 align-top">
                            {r.rowNumber}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-900 align-top whitespace-nowrap">
                            {r.key}
                          </td>
                          <td className="py-2 px-3 align-top whitespace-nowrap">
                            {r.action === 'CREATE' && (
                              <span className="inline-flex items-center gap-1 text-emerald-800 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{isAr ? 'إنشاء' : 'CREATE'}</span>
                              </span>
                            )}
                            {r.action === 'UPDATE' && (
                              <span className="inline-flex items-center gap-1 text-sky-800 font-semibold">
                                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{isAr ? 'تحديث' : 'UPDATE'}</span>
                              </span>
                            )}
                            {r.action === 'SKIP' && (
                              <span className="inline-flex items-center gap-1 text-slate-600 font-medium">
                                <span>{isAr ? 'تجاوز' : 'SKIP'}</span>
                              </span>
                            )}
                            {r.action === 'ERROR' && (
                              <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{isAr ? 'خطأ' : 'ERROR'}</span>
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 align-top space-y-1">
                            <p className="text-slate-900">{isAr ? r.summaryAr : r.summaryEn}</p>
                            {(isAr ? r.errorsAr : r.errorsEn).map((err, idx) => (
                              <p
                                key={idx}
                                className="flex items-start gap-1 text-red-700 font-medium"
                              >
                                <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{err}</span>
                              </p>
                            ))}
                            {(isAr ? r.warningsAr : r.warningsEn).map((warn, idx) => (
                              <p
                                key={idx}
                                className="flex items-start gap-1 text-amber-800"
                              >
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{warn}</span>
                              </p>
                            ))}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: DECREE 501 SCHEMA DICTIONARY & TEMPLATES */}
      {activeSection === 'schemas' && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div className="space-y-1">
              <h4 className="text-sm font-semibold text-slate-900">
                {isAr
                  ? 'قوالب القرار 501 الرسمية (Excel · CSV · JSON) وقاموس الحقول'
                  : 'Decree 501 Official Templates (Excel · CSV · JSON) & Schema Dictionary'}
              </h4>
              <p className="text-xs text-slate-600">
                {isAr
                  ? 'نزّل قوالب فارغة أو مع أمثلة تطبيقية بالصيغة المناسبة لنظامك الأرشيفي، واطّلع على شروط كل عمود.'
                  : 'Download blank or pre-sampled templates in XLSX, CSV, or JSON and inspect Decree 501 validation constraints.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeSample}
                  onChange={(e) => setIncludeSample(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>{isAr ? 'تضمين صف مثال' : 'Include sample row'}</span>
              </label>
              <button
                type="button"
                disabled={downloadingKey === 'master_workbook:xlsx'}
                onClick={() => void downloadTemplate('master_workbook', 'xlsx')}
                className="btn-brand inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {isAr ? 'المصنف الشامل (.xlsx)' : 'Master Workbook (.xlsx)'}
                </span>
              </button>
            </div>
          </div>

          {loadingDatasets ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="h-36 rounded-lg border border-slate-200 bg-slate-50 animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {datasets.map((ds) => {
                const reqCount = ds.columns.filter((c) => c.required).length;
                const isExpanded = expandedSchemaKey === ds.key;
                return (
                  <div
                    key={ds.key}
                    className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h5 className="text-sm font-semibold text-slate-900">
                          <span className="font-mono tabular-nums text-brand">
                            {String(ds.order).padStart(2, '0')}.
                          </span>{' '}
                          {isAr ? ds.titleAr : ds.titleEn}
                        </h5>
                        <p className="text-xs text-slate-600 mt-1">
                          {isAr ? ds.descriptionAr : ds.descriptionEn}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {ds.currentRecordCount} {isAr ? 'سجل' : 'rows'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {ds.columns.length} {isAr ? 'عمود' : 'cols'} · {reqCount}{' '}
                        {isAr ? 'إلزامي' : 'req'}
                      </span>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void downloadTemplate(ds.key, 'xlsx')}
                          disabled={downloadingKey === `${ds.key}:xlsx`}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <FileSpreadsheet className="w-3 h-3" aria-hidden="true" />
                          <span>XLSX</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void downloadTemplate(ds.key, 'csv')}
                          disabled={downloadingKey === `${ds.key}:csv`}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <FileText className="w-3 h-3" aria-hidden="true" />
                          <span>CSV</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void downloadTemplate(ds.key, 'json')}
                          disabled={downloadingKey === `${ds.key}:json`}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <FileCode2 className="w-3 h-3" aria-hidden="true" />
                          <span>JSON</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpandedSchemaKey(isExpanded ? null : ds.key)}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100"
                        >
                          <span>{isAr ? 'الحقول' : 'Fields'}</span>
                          {isExpanded ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-slate-200 pt-3 max-h-64 overflow-y-auto">
                        <table className="w-full text-[11px] border-collapse">
                          <thead>
                            <tr className="text-slate-500 border-b border-slate-200">
                              <th className="py-1.5 text-start font-semibold">
                                {isAr ? 'المفتاح' : 'Key'}
                              </th>
                              <th className="py-1.5 text-start font-semibold">
                                {isAr ? 'إلزامي' : 'Req'}
                              </th>
                              <th className="py-1.5 text-start font-semibold">
                                {isAr ? 'القاعدة والمثال' : 'Rule & Example'}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {ds.columns.map((c) => (
                              <tr key={c.key}>
                                <td className="py-1.5 pe-2 font-mono text-slate-900 align-top">
                                  {c.key}
                                </td>
                                <td className="py-1.5 pe-2 align-top">
                                  {c.required ? (
                                    <span className="text-red-700 font-semibold">
                                      {isAr ? 'نعم' : 'YES'}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">{isAr ? 'لا' : 'Opt'}</span>
                                  )}
                                </td>
                                <td className="py-1.5 text-slate-600 align-top">
                                  <p>{isAr ? c.hintAr : c.hintEn}</p>
                                  <p className="font-mono text-slate-500">{c.example}</p>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: BATCHES & PER-RECORD AUDIT TRAIL */}
      {activeSection === 'audit' && (
        <div className="space-y-5">
          {/* Batch History */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-brand" aria-hidden="true" />
                <h4 className="text-sm font-semibold text-slate-900">
                  {isAr ? 'سجل دفعات الترحيل المنفذة' : 'Executed Migration Batches'}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => {
                  void loadBatches();
                  void loadAuditRecords();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingBatches || loadingAudits ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{isAr ? 'تحديث' : 'Refresh'}</span>
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3 text-start font-semibold">
                      {isAr ? 'رقم الدفعة' : 'Batch ID'}
                    </th>
                    <th className="py-2 px-3 text-start font-semibold">
                      {isAr ? 'الملف والمخطط' : 'File & Schema'}
                    </th>
                    <th className="py-2 px-3 text-start font-semibold">
                      {isAr ? 'القرار الإداري' : 'Decree Ref'}
                    </th>
                    <th className="py-2 px-3 text-start font-semibold">
                      {isAr ? 'النتائج (إنشاء/تحديث/تجاوز/خطأ)' : 'Counts (C/U/S/E)'}
                    </th>
                    <th className="py-2 px-3 text-start font-semibold">
                      {isAr ? 'المنفذ والوقت' : 'Actor & Timestamp'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {batches.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        {isAr
                          ? 'لم يتم تنفيذ أي دفعة ترحيل بعد.'
                          : 'No migration batches recorded yet.'}
                      </td>
                    </tr>
                  ) : (
                    batches.map((b) => {
                      const selected = auditBatchFilter === b.id;
                      return (
                        <tr
                          key={b.id}
                          onClick={() => {
                            const nextId = selected ? '' : b.id;
                            setAuditBatchFilter(nextId);
                            void loadAuditRecords({ batchId: nextId });
                          }}
                          className={`cursor-pointer transition-colors ${
                            selected ? 'bg-emerald-50/70' : 'hover:bg-slate-50/80'
                          }`}
                        >
                          <td className="py-2.5 px-3 font-mono text-slate-900 font-semibold whitespace-nowrap">
                            {b.id}
                          </td>
                          <td className="py-2.5 px-3">
                            <p className="font-mono text-slate-900">{b.fileName}</p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {b.fileFormat.toUpperCase()} · {b.datasetKey}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-800 whitespace-nowrap">
                            {b.decreeRef}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                            <span className="text-emerald-800 font-semibold">{b.createdCount}</span>
                            {' / '}
                            <span className="text-sky-800 font-semibold">{b.updatedCount}</span>
                            {' / '}
                            <span className="text-slate-600">{b.skippedCount}</span>
                            {' / '}
                            <span className="text-red-700 font-semibold">{b.errorCount}</span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">
                            <p>{isAr ? b.actorNameAr : b.actorNameEn}</p>
                            <p className="text-[11px] font-mono text-slate-500">
                              {formatDateTimeEn(b.createdAt)}
                            </p>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Per-Record Audit Trail */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? 'سجل التدقيق التفصيلي على مستوى كل سجل (Per-Record Audit Trail)'
                    : 'Per-Record Migration Audit Trail'}
                </h4>
                <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                  {auditBatchFilter
                    ? `${isAr ? 'مصفى حسب الدفعة:' : 'Filtered by batch:'} ${auditBatchFilter} · `
                    : ''}
                  {auditTotal} {isAr ? 'سجل تدقيق' : 'audit records'}
                </p>
              </div>
              <button
                type="button"
                disabled={auditRecords.length === 0}
                onClick={exportAuditTrailCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isAr ? 'تصدير سجل التدقيق (CSV)' : 'Export Audit CSV'}</span>
              </button>
            </div>

            {/* Filter Bar */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute top-2.5 start-3" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void loadAuditRecords();
                  }}
                  placeholder={
                    isAr ? 'بحث برقم القيد أو المعرف أو القرار...' : 'Search key, summary, decree...'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-3 py-2 text-xs"
                />
              </div>

              <select
                value={auditDatasetFilter}
                onChange={(e) => {
                  const val = e.target.value;
                  setAuditDatasetFilter(val);
                  void loadAuditRecords({ datasetKey: val });
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="ALL">{isAr ? 'كل المخططات' : 'All Schemas'}</option>
                {datasets.map((d) => (
                  <option key={d.key} value={d.key}>
                    {isAr ? d.titleAr : d.titleEn}
                  </option>
                ))}
              </select>

              <select
                value={auditActionFilter}
                onChange={(e) => {
                  const val = e.target.value;
                  setAuditActionFilter(val);
                  void loadAuditRecords({ action: val });
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="ALL">{isAr ? 'كل الحالات' : 'All Actions'}</option>
                <option value="CREATE">{isAr ? 'إنشاء (CREATE)' : 'CREATE'}</option>
                <option value="UPDATE">{isAr ? 'تحديث (UPDATE)' : 'UPDATE'}</option>
                <option value="SKIP">{isAr ? 'تجاوز مكرر (SKIP)' : 'SKIP'}</option>
                <option value="ERROR_SKIPPED">
                  {isAr ? 'خطأ مستبعد (ERROR_SKIPPED)' : 'ERROR_SKIPPED'}
                </option>
              </select>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadAuditRecords()}
                  className="btn-brand flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold"
                >
                  <Filter className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isAr ? 'تصفية' : 'Apply Filter'}</span>
                </button>
                {auditBatchFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuditBatchFilter('');
                      void loadAuditRecords({ batchId: '' });
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-700 hover:bg-slate-50"
                  >
                    {isAr ? 'كل الدفعات' : 'All Batches'}
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3 text-start font-semibold">
                      {isAr ? 'الدفعة / الصف' : 'Batch / Row'}
                    </th>
                    <th className="py-2 px-3 text-start font-semibold">
                      {isAr ? 'المعرف والكيان' : 'Record Key & Entity'}
                    </th>
                    <th className="py-2 px-3 text-start font-semibold">
                      {isAr ? 'الإجراء' : 'Action'}
                    </th>
                    <th className="py-2 px-3 text-start font-semibold">
                      {isAr ? 'الملخص والتنبيهات' : 'Summary & Validation'}
                    </th>
                    <th className="py-2 px-3 text-start font-semibold">
                      {isAr ? 'القرار والبيانات' : 'Decree & Payload'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {auditRecords.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        {loadingAudits
                          ? isAr
                            ? 'جاري تحميل السجلات...'
                            : 'Loading audit records...'
                          : isAr
                            ? 'لا توجد سجلات تدقيق مطابقة.'
                            : 'No matching audit records found.'}
                      </td>
                    </tr>
                  ) : (
                    auditRecords.map((rec) => {
                      const isExpanded = expandedAuditId === rec.id;
                      return (
                        <React.Fragment key={rec.id}>
                          <tr className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3 align-top font-mono">
                              <p className="text-slate-900 font-medium">{rec.batchId}</p>
                              <p className="text-[11px] text-slate-500 tabular-nums">
                                #{rec.rowNumber} · {rec.datasetKey}
                              </p>
                            </td>
                            <td className="py-2.5 px-3 align-top font-mono">
                              <p className="text-slate-900 font-semibold">{rec.recordKey}</p>
                              <p className="text-[11px] text-slate-500">
                                {rec.entityType}
                                {rec.entityId ? ` (${rec.entityId})` : ''}
                              </p>
                            </td>
                            <td className="py-2.5 px-3 align-top whitespace-nowrap">
                              {rec.action === 'CREATE' && (
                                <span className="inline-flex items-center gap-1 text-emerald-800 font-semibold">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>CREATE</span>
                                </span>
                              )}
                              {rec.action === 'UPDATE' && (
                                <span className="inline-flex items-center gap-1 text-sky-800 font-semibold">
                                  <RefreshCw className="w-3.5 h-3.5" />
                                  <span>UPDATE</span>
                                </span>
                              )}
                              {rec.action === 'SKIP' && (
                                <span className="text-slate-600 font-medium">SKIP</span>
                              )}
                              {rec.action === 'ERROR_SKIPPED' && (
                                <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                                  <XCircle className="w-3.5 h-3.5" />
                                  <span>ERROR_SKIPPED</span>
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 align-top space-y-1">
                              <p className="text-slate-900">
                                {isAr ? rec.summaryAr : rec.summaryEn}
                              </p>
                              {rec.validationErrors.map((e, i) => (
                                <p key={i} className="text-[11px] text-red-700">
                                  {e}
                                </p>
                              ))}
                              {rec.validationWarnings.map((w, i) => (
                                <p key={i} className="text-[11px] text-amber-800">
                                  {w}
                                </p>
                              ))}
                            </td>
                            <td className="py-2.5 px-3 align-top">
                              <p className="font-mono text-slate-800">{rec.decreeRef}</p>
                              <p className="text-[11px] text-slate-500">
                                {isAr ? rec.actorNameAr : rec.actorNameEn}
                              </p>
                              {rec.mappedPayload && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedAuditId(isExpanded ? null : rec.id)
                                  }
                                  className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 hover:underline"
                                >
                                  <Eye className="w-3 h-3" aria-hidden="true" />
                                  <span>
                                    {isExpanded
                                      ? isAr
                                        ? 'إخفاء الحقول'
                                        : 'Hide Payload'
                                      : isAr
                                        ? 'عرض الحقول'
                                        : 'Inspect Payload'}
                                  </span>
                                </button>
                              )}
                            </td>
                          </tr>
                          {isExpanded && rec.mappedPayload && (
                            <tr className="bg-slate-50">
                              <td colSpan={5} className="p-3">
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
                                  {Object.entries(rec.mappedPayload).map(([k, v]) => (
                                    <div
                                      key={k}
                                      className="rounded border border-slate-200 bg-white px-2.5 py-1.5"
                                    >
                                      <p className="font-mono text-slate-500">{k}</p>
                                      <p className="font-mono text-slate-900 break-all mt-0.5">
                                        {v === null || v === undefined ? '—' : String(v)}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
