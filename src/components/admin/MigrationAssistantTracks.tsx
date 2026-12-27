import React from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Layers,
  Users,
} from 'lucide-react';
import type { MigrationColumnValidationType, MigrationDatasetKey } from '../../types/sis';

export interface AssistantColumnMeta {
  key: string;
  labelAr: string;
  labelEn: string;
  required: boolean;
  example: string;
  hintAr: string;
  hintEn: string;
  validationType?: MigrationColumnValidationType;
  allowedValues?: string[];
}

export interface AssistantDatasetSummary {
  key: MigrationDatasetKey;
  order: number;
  sheetName: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  currentRecordCount: number;
  columns: AssistantColumnMeta[];
}

interface MigrationAssistantTracksProps {
  isAr: boolean;
  datasets: AssistantDatasetSummary[];
  loading: boolean;
  selectedDataset: MigrationDatasetKey | 'AUTO';
  downloadingKey: string | null;
  onSelectTrack: (dataset: MigrationDatasetKey | 'AUTO') => void;
  onDownloadTemplate: (
    target: MigrationDatasetKey | 'master_workbook',
    format: 'xlsx' | 'csv' | 'json'
  ) => void;
}

export const MigrationAssistantTracks: React.FC<MigrationAssistantTracksProps> = ({
  isAr,
  datasets,
  loading,
  selectedDataset,
  downloadingKey,
  onSelectTrack,
  onDownloadTemplate,
}) => {
  const byKey = new Map<MigrationDatasetKey, AssistantDatasetSummary>();
  for (const d of datasets) byKey.set(d.key, d);

  const orgCount = byKey.get('org_programs')?.currentRecordCount ?? 0;
  const coursesCount = byKey.get('courses')?.currentRecordCount ?? 0;
  const staffCount = byKey.get('staff_users')?.currentRecordCount ?? 0;
  const studentsCount = byKey.get('students')?.currentRecordCount ?? 0;
  const gradesCount = byKey.get('enrollments_grades')?.currentRecordCount ?? 0;

  const priorityTracks: Array<{
    key: MigrationDatasetKey;
    stepBadge: string;
    icon: React.ComponentType<{ className?: string }>;
    titleAr: string;
    titleEn: string;
    subtitleAr: string;
    subtitleEn: string;
    decreeRuleAr: string;
    decreeRuleEn: string;
    countLabelAr: string;
    countLabelEn: string;
    count: number;
    dependencyOk: boolean;
    dependencyNoteAr: string;
    dependencyNoteEn: string;
  }> = [
    {
      key: 'courses',
      stepBadge: '01',
      icon: BookOpen,
      titleAr: 'دليل المقررات الدراسية',
      titleEn: 'Course Catalogs',
      subtitleAr: 'المقررات التخصصية والاستدراكية والوحدات المعتمدة',
      subtitleEn: 'Core & remedial graduate courses, credits, and department links',
      decreeRuleAr: 'القرار 501: الوحدات (1–12)، ووسم المقرر الاستدراكي يستبعده من المعدل.',
      decreeRuleEn: 'Decree 501: Credits (1–12) and remedial flag exclude non-credit courses from GPA.',
      countLabelAr: 'مقرر مسجل',
      countLabelEn: 'courses in DB',
      count: coursesCount,
      dependencyOk: orgCount > 0,
      dependencyNoteAr:
        orgCount > 0
          ? `الأقسام والبرامج جاهزة (${orgCount})`
          : 'يُفضل تهيئة الكليات والأقسام أولاً (org_programs)',
      dependencyNoteEn:
        orgCount > 0
          ? `Departments ready (${orgCount} programs)`
          : 'Recommended: import org_programs first',
    },
    {
      key: 'staff_users',
      stepBadge: '02',
      icon: Users,
      titleAr: 'سجل أعضاء هيئة التدريس',
      titleEn: 'Faculty Rosters',
      subtitleAr: 'الأساتذة والمشرفون والمنسقون مع أدوارهم ونطاقاتهم',
      subtitleEn: 'Instructors, supervisors, coordinators, and department/college RBAC scopes',
      decreeRuleAr: 'القرار 501: فحص فصل المهام (SoD) وحظر أدوار SYSTEM_ADMIN والطلبة.',
      decreeRuleEn: 'Decree 501: Segregation of Duties checks; blocks admin/student privilege escalation.',
      countLabelAr: 'عضو كادر',
      countLabelEn: 'staff in DB',
      count: staffCount,
      dependencyOk: orgCount > 0,
      dependencyNoteAr:
        orgCount > 0
          ? 'النطاقات الأكاديمية جاهزة للربط'
          : 'يتطلب وجود أكواد الكليات/الأقسام للنطاق',
      dependencyNoteEn:
        orgCount > 0
          ? 'Academic scope targets available'
          : 'Requires college/department codes for scopes',
    },
    {
      key: 'enrollments_grades',
      stepBadge: '03',
      icon: GraduationCap,
      titleAr: 'السجلات والدرجات التاريخية',
      titleEn: 'Historical Student Transcripts',
      subtitleAr: 'تفاصيل درجات المقررات (20/20/60) وإعادة احتساب المعدل التراكمي',
      subtitleEn: 'Course enrollments & 20/20/60 grades with automatic cumulative GPA recalculation',
      decreeRuleAr: 'القرار 501: غياب >25% يفرض الحرمان، ومرجع القرار إلزامي للدرجات المقفلة.',
      decreeRuleEn: 'Decree 501: >25% absence barring, decree_ref required for LOCKED_BY_COLLEGE.',
      countLabelAr: 'سجل درجة',
      countLabelEn: 'grade rows in DB',
      count: gradesCount,
      dependencyOk: coursesCount > 0 && studentsCount > 0,
      dependencyNoteAr:
        coursesCount > 0 && studentsCount > 0
          ? `جاهز (${studentsCount} طالب · ${coursesCount} مقرر)`
          : `يتطلب المقررات (${coursesCount}) والطلبة (${studentsCount}) أولاً`,
      dependencyNoteEn:
        coursesCount > 0 && studentsCount > 0
          ? `Ready (${studentsCount} students · ${coursesCount} courses)`
          : `Prerequisite: Courses (${coursesCount}) & Students (${studentsCount})`,
    },
  ];

  const remainingDatasets = datasets.filter(
    (d) =>
      d.key !== 'courses' &&
      d.key !== 'staff_users' &&
      d.key !== 'enrollments_grades'
  );

  if (loading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {[1, 2, 3].map((n) => (
          <div key={n} className="h-44 rounded-lg border border-slate-200 bg-slate-50 animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">
            {isAr
              ? 'مسار الترحيل التفاعلي: اختر نوع البيانات المستهدف من المنظومة السابقة'
              : 'Interactive Migration Track: Select Legacy Dataset to Map & Validate'}
          </h4>
          <p className="text-xs text-slate-600 mt-0.5">
            {isAr
              ? 'الترتيب الموصى به: الهيكل والبرامج ← دليل المقررات ← كادر هيئة التدريس ← ملفات الطلبة ← السجلات والدرجات التاريخية.'
              : 'Recommended order: Org & Programs -> Course Catalogs -> Faculty Rosters -> Student Profiles -> Historical Student Transcripts.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onSelectTrack('AUTO')}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
            selectedDataset === 'AUTO'
              ? 'border-emerald-800 bg-emerald-50/70 text-emerald-950 font-semibold'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Layers className="w-3.5 h-3.5" aria-hidden="true" />
          <span>
            {isAr ? 'الكشف التلقائي / مصنف شامل' : 'Auto-Detect / Master Workbook'}
          </span>
        </button>
      </div>

      {/* Primary 3 Guided Legacy Migration Tracks */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {priorityTracks.map((track) => {
          const Icon = track.icon;
          const isSelected = selectedDataset === track.key;
          return (
            <div
              key={track.key}
              className={`rounded-lg border p-4 flex flex-col justify-between gap-3 transition-colors ${
                isSelected
                  ? 'border-emerald-800 bg-emerald-50/40'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div
                      className={`p-2 rounded-lg border shrink-0 ${
                        isSelected
                          ? 'border-emerald-300 bg-white text-emerald-900'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-mono text-slate-500">
                        TRACK {track.stepBadge} · {track.key}
                      </p>
                      <h5 className="text-sm font-semibold text-slate-900">
                        {isAr ? track.titleAr : track.titleEn}
                      </h5>
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <p className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                      {track.count}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {isAr ? track.countLabelAr : track.countLabelEn}
                    </p>
                  </div>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">
                  {isAr ? track.subtitleAr : track.subtitleEn}
                </p>

                <div className="rounded-md border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-[11px] text-slate-700 space-y-1">
                  <p>{isAr ? track.decreeRuleAr : track.decreeRuleEn}</p>
                  <p
                    className={`flex items-center gap-1.5 font-medium ${
                      track.dependencyOk ? 'text-emerald-800' : 'text-amber-800'
                    }`}
                  >
                    {track.dependencyOk ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>{isAr ? track.dependencyNoteAr : track.dependencyNoteEn}</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
                <button
                  type="button"
                  onClick={() => onSelectTrack(track.key)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    isSelected
                      ? 'btn-brand'
                      : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <span>
                    {isSelected
                      ? isAr
                        ? 'المسار المختار'
                        : 'Active Track'
                      : isAr
                        ? 'اختيار المسار'
                        : 'Select Track'}
                  </span>
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={downloadingKey === `${track.key}:csv`}
                    onClick={() => onDownloadTemplate(track.key, 'csv')}
                    title={isAr ? 'تنزيل نموذج CSV' : 'Download CSV template'}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 min-h-[38px] sm:min-h-0 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <FileText className="w-3 h-3" aria-hidden="true" />
                    <span>CSV</span>
                    <Download className="w-2.5 h-2.5 opacity-60" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={downloadingKey === `${track.key}:xlsx`}
                    onClick={() => onDownloadTemplate(track.key, 'xlsx')}
                    title={isAr ? 'تنزيل نموذج Excel' : 'Download Excel template'}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 min-h-[38px] sm:min-h-0 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <FileSpreadsheet className="w-3 h-3" aria-hidden="true" />
                    <span>XLSX</span>
                    <Download className="w-2.5 h-2.5 opacity-60" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Additional Supporting Decree 501 Tables */}
      <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className="text-xs font-semibold text-slate-700">
            {isAr
              ? 'جداول القرار 501 المساندة والأرشيف:'
              : 'Supporting Decree 501 & Legacy Archive Tables:'}
          </span>
          {selectedDataset === 'enrollments_grades' && studentsCount === 0 && (
            <button
              type="button"
              onClick={() => onSelectTrack('students')}
              className="text-xs font-semibold text-emerald-800 hover:underline whitespace-nowrap shrink-0"
            >
              {isAr
                ? 'استورد ملفات الطلبة (students) أولاً ←'
                : 'Import Student Profiles first ->'}
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          {remainingDatasets.map((ds) => {
            const active = selectedDataset === ds.key;
            return (
              <button
                key={ds.key}
                type="button"
                onClick={() => onSelectTrack(ds.key)}
                className={`text-start rounded-md border px-3 py-2 min-h-[40px] transition-colors ${
                  active
                    ? 'border-emerald-800 bg-white text-emerald-950 font-semibold'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-medium">
                    {String(ds.order).padStart(2, '0')}. {isAr ? ds.titleAr : ds.titleEn}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                    {ds.currentRecordCount}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
