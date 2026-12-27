import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookCheck,
  ExternalLink,
  History,
  Lock,
  Search,
  TrendingUp,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  GRADE_STATUS_LABELS,
  LIFECYCLE_LABELS,
  UI_TEXT,
} from '../../i18n/translations';
import {
  AcademicTermRecord,
  AcademicTermWorkspaceResponse,
  CourseRecord,
  GradeRow,
  GradeStatus,
  StudentRecord,
} from '../../types/sis';
import { computeGpaLetterGrade, getLetterGradeTextColor } from '../../utils/grades';
import { formatNumberEn } from '../../utils/numbers';
import { StudentProgressCharts } from './StudentProgressCharts';

export interface TaughtCourseOption {
  id: string;
  code: string;
  titleAr: string;
  titleEn: string;
}

interface FacultyAcademicHistoryViewProps {
  taughtCourses: TaughtCourseOption[];
  allCourses: CourseRecord[];
  allGradesInScope: GradeRow[];
  initialCourseId?: string;
  initialStudentId?: string;
  onJumpToGradeCourse: (courseId: string) => void;
  onOpenStudentProfile?: (studentId: string) => void;
}

interface TermProgressionSummaryRow {
  termKey: string;
  label: string;
  sortOrder: number;
  coreCount: number;
  remedialCount: number;
  taughtByMeCount: number;
  evaluatedCredits: number;
  termGpa: number | null;
  cumulativeGpa: number | null;
  deltaFromPrior: number | null;
  hasProvisional: boolean;
}

const SEASON_PATTERNS: { re: RegExp; order: number; en: string; ar: string }[] = [
  { re: /ربيع|spring/i, order: 1, en: 'Spring', ar: 'ربيع' },
  { re: /صيف|summer/i, order: 2, en: 'Summer', ar: 'صيف' },
  { re: /خريف|fall|autumn/i, order: 3, en: 'Fall', ar: 'خريف' },
];

function resolveTermSortAndLabel(
  rawTermCode: string,
  governedTerms: AcademicTermRecord[],
  isAr: boolean
): { label: string; sortOrder: number } {
  const clean = rawTermCode.trim();
  const matched = governedTerms.find(
    (t) =>
      t.labelAr === clean ||
      t.labelEn.toLowerCase() === clean.toLowerCase() ||
      t.code.toLowerCase() === clean.toLowerCase()
  );

  if (matched) {
    const semOrder = matched.season === 'SPRING' ? 1 : matched.season === 'SUMMER' ? 2 : 3;
    const timestamp = Date.parse(matched.startDate);
    const parsedYear = Number.parseInt(matched.academicYear, 10);
    const sortOrder = Number.isFinite(timestamp)
      ? timestamp
      : Number.isFinite(matched.sortOrder)
        ? matched.sortOrder
        : (Number.isFinite(parsedYear) ? parsedYear : 2000) * 100 + semOrder;
    return {
      label: isAr ? matched.labelAr : matched.labelEn,
      sortOrder,
    };
  }

  const yearMatch = clean.match(/\b(19|20)\d{2}\b/);
  const year = yearMatch ? Number(yearMatch[0]) : 2000;
  const season = SEASON_PATTERNS.find((p) => p.re.test(clean));
  if (season && yearMatch) {
    return {
      label: isAr ? `${season.ar} ${year}` : `${season.en} ${year}`,
      sortOrder: year * 100 + season.order,
    };
  }

  const numericTermMatch = clean.match(/(\d{4})[-_/](\d{1,2})/);
  if (numericTermMatch) {
    return {
      label: clean,
      sortOrder: Number(numericTermMatch[1]) * 100 + Number(numericTermMatch[2]),
    };
  }

  return {
    label: clean || (isAr ? 'غير محدد' : 'Unspecified'),
    sortOrder: year * 100,
  };
}

function isEvaluatedCoreGrade(row: GradeRow): boolean {
  if (row.isRemedial) return false;
  if (row.totalScore === 'MASKED_FINANCIAL_HOLD') return false;
  if (row.status === GradeStatus.LOCKED_BY_COLLEGE) return true;
  if (row.isBarredFromExam) return true;
  if (row.isPassed !== null) return true;
  return typeof row.totalScore === 'number' && row.totalScore > 0;
}

export const FacultyAcademicHistoryView: React.FC<FacultyAcademicHistoryViewProps> = ({
  taughtCourses,
  allCourses,
  allGradesInScope,
  initialCourseId,
  initialStudentId,
  onJumpToGradeCourse,
  onOpenStudentProfile,
}) => {
  const { locale, actor, publicData, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';
  const t = UI_TEXT[locale];
  const h = t.facultyPortal.history;

  const [courseFilter, setCourseFilter] = useState<string>(() => initialCourseId || '');
  const [studentSearch, setStudentSearch] = useState('');
  const [historyScope, setHistoryScope] = useState<'all' | 'taught' | 'core'>('all');

  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [governedTerms, setGovernedTerms] = useState<AcademicTermRecord[]>([]);
  const [loadingRoster, setLoadingRoster] = useState(true);
  const [rosterError, setRosterError] = useState<string | null>(null);

  const [selectedStudentId, setSelectedStudentId] = useState<string>(() => initialStudentId || '');
  const [studentDetail, setStudentDetail] = useState<StudentRecord | null>(null);
  const [enrollments, setEnrollments] = useState<GradeRow[]>([]);
  const [loadingTranscript, setLoadingTranscript] = useState(false);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);

  useEffect(() => {
    if (initialCourseId !== undefined) {
      setCourseFilter(initialCourseId);
    }
  }, [initialCourseId]);

  useEffect(() => {
    if (initialStudentId) {
      setSelectedStudentId(initialStudentId);
    }
  }, [initialStudentId]);

  const loadRosterContext = useCallback(async () => {
    if (!actor) return;
    setLoadingRoster(true);
    setRosterError(null);
    try {
      const [studentsRes, termsRes] = await Promise.all([
        apiFetch<{ students: StudentRecord[] }>('/api/v1/grad-studies/students'),
        apiFetch<AcademicTermWorkspaceResponse>('/api/v1/grad-studies/terms'),
      ]);
      if (studentsRes.ok) {
        setStudents(studentsRes.data.students ?? []);
      } else {
        setRosterError(
          studentsRes.errorMessage ||
            (isAr ? 'تعذر تحميل قائمة الطلبة المسجلين.' : 'Failed to load student roster.')
        );
      }
      if (termsRes.ok) {
        setGovernedTerms(termsRes.data.terms ?? []);
      }
    } finally {
      setLoadingRoster(false);
    }
  }, [actor, apiFetch, isAr]);

  useEffect(() => {
    void loadRosterContext();
  }, [loadRosterContext]);

  const myDirectCourseIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const c of allCourses) {
      if (c.instructorUserId === actor?.userId) {
        set.add(c.id);
      }
    }
    for (const tc of taughtCourses) {
      set.add(tc.id);
    }
    return set;
  }, [actor?.userId, allCourses, taughtCourses]);

  // Index each student's enrollments inside the instructor's taught courses
  const studentTaughtGradeMap = useMemo(() => {
    const map = new Map<string, GradeRow[]>();
    for (const g of allGradesInScope) {
      if (!myDirectCourseIdSet.has(g.courseId)) continue;
      const list = map.get(g.studentId) ?? [];
      list.push(g);
      map.set(g.studentId, list);
    }
    return map;
  }, [allGradesInScope, myDirectCourseIdSet]);

  const filteredRosterStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return students.filter((st) => {
      const taughtRows = studentTaughtGradeMap.get(st.id) ?? [];
      if (courseFilter) {
        if (!taughtRows.some((r) => r.courseId === courseFilter)) return false;
      } else if (myDirectCourseIdSet.size > 0 && taughtRows.length === 0) {
        // When viewing scoped courses for a faculty member, only include students in their taught courses
        return false;
      }
      if (!q) return true;
      return (
        st.registrationNo.toLowerCase().includes(q) ||
        st.fullNameAr.toLowerCase().includes(q) ||
        st.fullNameEn.toLowerCase().includes(q) ||
        st.programNameAr.toLowerCase().includes(q) ||
        st.programNameEn.toLowerCase().includes(q)
      );
    });
  }, [courseFilter, myDirectCourseIdSet.size, studentSearch, studentTaughtGradeMap, students]);

  // Ensure a valid student is selected automatically
  useEffect(() => {
    if (filteredRosterStudents.length === 0) {
      setSelectedStudentId('');
      setStudentDetail(null);
      setEnrollments([]);
      return;
    }
    if (!selectedStudentId || !filteredRosterStudents.some((s) => s.id === selectedStudentId)) {
      setSelectedStudentId(filteredRosterStudents[0].id);
    }
  }, [filteredRosterStudents, selectedStudentId]);

  const loadStudentTranscript = useCallback(
    async (studentId: string) => {
      if (!studentId || !actor) return;
      setLoadingTranscript(true);
      setTranscriptError(null);
      try {
        const res = await apiFetch<{
          student: StudentRecord;
          enrollments: GradeRow[];
        }>(`/api/v1/grad-studies/students/${encodeURIComponent(studentId)}/transcript-summary`);
        if (res.ok) {
          setStudentDetail(res.data.student);
          setEnrollments(res.data.enrollments ?? []);
        } else {
          setTranscriptError(
            res.errorMessage ||
              (isAr
                ? 'تعذر تحميل السجل الأكاديمي للطالب.'
                : 'Unable to load student academic transcript.')
          );
          setStudentDetail(null);
          setEnrollments([]);
        }
      } finally {
        setLoadingTranscript(false);
      }
    },
    [actor, apiFetch, isAr]
  );

  useEffect(() => {
    if (selectedStudentId) {
      void loadStudentTranscript(selectedStudentId);
    }
  }, [loadStudentTranscript, selectedStudentId]);

  // Term-by-term GPA progression calculation
  const termProgressionRows = useMemo<TermProgressionSummaryRow[]>(() => {
    if (!studentDetail || enrollments.length === 0) return [];
    const byTerm = new Map<string, { label: string; sortOrder: number; rows: GradeRow[] }>();

    for (const row of enrollments) {
      const key = row.termCode?.trim() || 'UNSPECIFIED';
      const existing = byTerm.get(key);
      if (existing) {
        existing.rows.push(row);
      } else {
        const meta = resolveTermSortAndLabel(key, governedTerms, isAr);
        byTerm.set(key, {
          label: meta.label,
          sortOrder: meta.sortOrder,
          rows: [row],
        });
      }
    }

    const sorted = Array.from(byTerm.entries()).sort(
      (a, b) => a[1].sortOrder - b[1].sortOrder || a[0].localeCompare(b[0])
    );

    const cumulativeLatestByCourse = new Map<
      string,
      { attemptNumber: number; credits: number; totalScore: number }
    >();

    let priorCumGpa: number | null = null;
    const isMasked =
      studentDetail.financialHold || studentDetail.cumulativeGpa === 'MASKED_FINANCIAL_HOLD';

    return sorted.map(([termKey, group]) => {
      let coreCount = 0;
      let remedialCount = 0;
      let taughtByMeCount = 0;
      let evaluatedCredits = 0;
      let termWeightedSum = 0;
      let termCredits = 0;
      let hasProvisional = false;

      for (const r of group.rows) {
        if (myDirectCourseIdSet.has(r.courseId)) taughtByMeCount += 1;
        if (r.isRemedial) {
          remedialCount += 1;
          continue;
        }
        coreCount += 1;
        if (isMasked) continue;

        if (isEvaluatedCoreGrade(r) && typeof r.totalScore === 'number') {
          evaluatedCredits += r.credits;
          termWeightedSum += r.totalScore * r.credits;
          termCredits += r.credits;
          if (r.status !== GradeStatus.LOCKED_BY_COLLEGE) {
            hasProvisional = true;
          }
          const prev = cumulativeLatestByCourse.get(r.courseId);
          if (!prev || r.attemptNumber >= prev.attemptNumber) {
            cumulativeLatestByCourse.set(r.courseId, {
              attemptNumber: r.attemptNumber,
              credits: r.credits,
              totalScore: r.totalScore,
            });
          }
        }
      }

      let cumWeightedSum = 0;
      let cumCredits = 0;
      for (const entry of cumulativeLatestByCourse.values()) {
        cumWeightedSum += entry.totalScore * entry.credits;
        cumCredits += entry.credits;
      }

      const termGpa = termCredits > 0 ? Number((termWeightedSum / termCredits).toFixed(2)) : null;
      const cumulativeGpa =
        cumCredits > 0 ? Number((cumWeightedSum / cumCredits).toFixed(2)) : null;

      const deltaFromPrior =
        cumulativeGpa !== null && priorCumGpa !== null
          ? Number((cumulativeGpa - priorCumGpa).toFixed(2))
          : null;
      if (cumulativeGpa !== null) {
        priorCumGpa = cumulativeGpa;
      }

      return {
        termKey,
        label: group.label,
        sortOrder: group.sortOrder,
        coreCount,
        remedialCount,
        taughtByMeCount,
        evaluatedCredits,
        termGpa,
        cumulativeGpa,
        deltaFromPrior,
        hasProvisional,
      };
    });
  }, [enrollments, governedTerms, isAr, myDirectCourseIdSet, studentDetail]);

  // Average score strictly in courses taught by this instructor
  const taughtPerformanceSummary = useMemo(() => {
    const taughtRows = enrollments.filter((r) => myDirectCourseIdSet.has(r.courseId));
    const numericRows = taughtRows.filter(
      (r) =>
        typeof r.totalScore === 'number' &&
        (r.status === GradeStatus.LOCKED_BY_COLLEGE || r.totalScore > 0 || r.isBarredFromExam)
    );
    const avg =
      numericRows.length > 0
        ? Number(
            (
              numericRows.reduce((sum, r) => sum + Number(r.totalScore), 0) / numericRows.length
            ).toFixed(2)
          )
        : null;
    const activeTargetCourseId =
      courseFilter ||
      taughtRows.find((r) => r.status === GradeStatus.DRAFT)?.courseId ||
      taughtRows[0]?.courseId ||
      '';
    return {
      totalTaughtEnrollments: taughtRows.length,
      evaluatedCount: numericRows.length,
      averageScore: avg,
      activeTargetCourseId,
    };
  }, [courseFilter, enrollments, myDirectCourseIdSet]);

  const displayedEnrollments = useMemo(() => {
    const sortLookup = new Map(termProgressionRows.map((tr) => [tr.termKey, tr.sortOrder]));
    const filtered = enrollments.filter((r) => {
      if (historyScope === 'taught') return myDirectCourseIdSet.has(r.courseId);
      if (historyScope === 'core') return !r.isRemedial;
      return true;
    });
    return [...filtered].sort((a, b) => {
      const orderA = sortLookup.get(a.termCode?.trim() || 'UNSPECIFIED') ?? 0;
      const orderB = sortLookup.get(b.termCode?.trim() || 'UNSPECIFIED') ?? 0;
      if (orderB !== orderA) return orderB - orderA; // Most recent term first for evaluation context
      return a.courseCode.localeCompare(b.courseCode) || b.attemptNumber - a.attemptNumber;
    });
  }, [enrollments, historyScope, myDirectCourseIdSet, termProgressionRows]);

  const activeGpaDisplay = useMemo(() => {
    if (!studentDetail) return null;
    if (studentDetail.cumulativeGpa === 'MASKED_FINANCIAL_HOLD') return null;
    return Number(studentDetail.cumulativeGpa);
  }, [studentDetail]);

  const gpaLetter = useMemo(() => {
    if (activeGpaDisplay === null) return null;
    return computeGpaLetterGrade(activeGpaDisplay, publicData?.academicParams);
  }, [activeGpaDisplay, publicData?.academicParams]);

  return (
    <div className="space-y-5">
      {/* Top Filter Toolbar */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[210px] max-w-xs">
            <Search
              aria-hidden="true"
              className="w-3.5 h-3.5 text-slate-500 absolute top-2.5 start-3 pointer-events-none"
            />
            <input
              type="text"
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              aria-label={h.searchStudentPlaceholder}
              placeholder={h.searchStudentPlaceholder}
              className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
            />
            {studentSearch && (
              <button
                type="button"
                onClick={() => setStudentSearch('')}
                aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                className="absolute top-2.5 end-2.5 text-slate-500 hover:text-slate-800"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <select
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            aria-label={isAr ? 'تصفية الطلبة حسب المقرر' : 'Filter students by taught course'}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 max-w-xs"
          >
            <option value="">{h.courseFilterAll}</option>
            {taughtCourses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {isAr ? c.titleAr : c.titleEn}
              </option>
            ))}
          </select>
        </div>

        {/* History Table Scope Switcher */}
        <div
          role="group"
          aria-label={isAr ? 'نطاق عرض المقررات في السجل' : 'Course history filter'}
          className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
        >
          <button
            type="button"
            onClick={() => setHistoryScope('all')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              historyScope === 'all'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {h.scopeAllCoursework}
          </button>
          <button
            type="button"
            onClick={() => setHistoryScope('taught')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              historyScope === 'taught'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {h.scopeTaughtOnly}
          </button>
          <button
            type="button"
            onClick={() => setHistoryScope('core')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              historyScope === 'core'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {h.scopeCoreOnly}
          </button>
        </div>
      </div>

      {rosterError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
          {rosterError}
        </div>
      )}

      {/* Master-Detail Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Student Roster Selector */}
        <div className="lg:col-span-4 rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 truncate">{h.rosterTitle}</h3>
              <p className="text-[11px] text-slate-500 truncate">{h.rosterSubtitle}</p>
            </div>
            <span className="font-mono tabular-nums text-xs text-slate-500 shrink-0">
              ({formatNumberEn(filteredRosterStudents.length)})
            </span>
          </div>

          {loadingRoster ? (
            <div className="p-6 space-y-2.5">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="h-14 rounded-md bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : filteredRosterStudents.length === 0 ? (
            <div className="p-8 text-center space-y-1.5">
              <UserCheck className="w-6 h-6 text-slate-400 mx-auto" aria-hidden="true" />
              <div className="text-xs font-semibold text-slate-800">{h.noStudentsTitle}</div>
              <p className="text-[11px] text-slate-500">{h.noStudentsSubtitle}</p>
            </div>
          ) : (
            <div className="max-h-[780px] overflow-y-auto divide-y divide-slate-200">
              {filteredRosterStudents.map((st) => {
                const isSelected = st.id === selectedStudentId;
                const taughtRows = studentTaughtGradeMap.get(st.id) ?? [];
                const courseCodes = Array.from(new Set(taughtRows.map((r) => r.courseCode))).join(
                  ', '
                );
                const gpaText =
                  st.cumulativeGpa === 'MASKED_FINANCIAL_HOLD'
                    ? isAr
                      ? 'محجوب'
                      : 'Masked'
                    : `${Number(st.cumulativeGpa).toFixed(2)}%`;

                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setSelectedStudentId(st.id)}
                    className={`w-full text-start px-4 py-3 transition-colors ${
                      isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className={`text-xs font-semibold truncate ${
                          isSelected ? 'text-brand' : 'text-slate-900'
                        }`}
                      >
                        {isAr ? st.fullNameAr : st.fullNameEn}
                      </span>
                      <span className="text-xs font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                        {gpaText}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500">
                      <span className="font-mono">{st.registrationNo}</span>
                      {courseCodes && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-medium text-slate-700">
                            {courseCodes}
                          </span>
                        </>
                      )}
                      {st.academicWarningsCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-amber-700 font-mono tabular-nums">
                            {formatNumberEn(st.academicWarningsCount)} {h.warningsUnit}
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Detailed Student Academic History & GPA Progression */}
        <div className="lg:col-span-8 space-y-5 min-w-0">
          {!selectedStudentId ? (
            <div className="rounded-lg border border-slate-200 bg-white p-12 text-center space-y-2">
              <History className="w-7 h-7 text-slate-400 mx-auto" aria-hidden="true" />
              <div className="text-sm font-semibold text-slate-800">{h.selectStudentPrompt}</div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">{h.selectStudentDetail}</p>
            </div>
          ) : loadingTranscript ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
              {isAr ? 'جاري تحميل السجل الأكاديمي...' : 'Loading student academic history...'}
            </div>
          ) : transcriptError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
              {transcriptError}
            </div>
          ) : studentDetail ? (
            <>
              {/* Student Evaluation Context Card */}
              <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                <div className="px-5 py-4 flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <h3 className="text-base font-semibold text-slate-900">
                        {isAr ? studentDetail.fullNameAr : studentDetail.fullNameEn}
                      </h3>
                      <span className="text-xs font-mono text-slate-500">
                        {studentDetail.registrationNo}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>
                        {isAr ? studentDetail.programNameAr : studentDetail.programNameEn}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {isAr ? studentDetail.departmentNameAr : studentDetail.departmentNameEn}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-800">
                        {isAr
                          ? LIFECYCLE_LABELS[studentDetail.currentState]?.ar
                          : LIFECYCLE_LABELS[studentDetail.currentState]?.en}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {taughtPerformanceSummary.activeTargetCourseId && (
                      <button
                        type="button"
                        onClick={() =>
                          onJumpToGradeCourse(taughtPerformanceSummary.activeTargetCourseId)
                        }
                        className="btn-brand inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0"
                      >
                        <BookCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{h.inputGradeBtn}</span>
                      </button>
                    )}
                    {onOpenStudentProfile && (
                      <button
                        type="button"
                        onClick={() => onOpenStudentProfile(studentDetail.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{h.openFullProfileBtn}</span>
                      </button>
                    )}
                  </div>
                </div>

                {studentDetail.financialHold && (
                  <div className="mx-5 mb-3 rounded-md border border-amber-200 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-900 flex items-center gap-2">
                    <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                    <span>{h.financialHoldAlert}</span>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x rtl:sm:divide-x-reverse divide-slate-200 border-t border-slate-200">
                  <div className="p-4">
                    <div className="text-[11px] font-medium text-slate-500">{h.gpaLabel}</div>
                    <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                      {activeGpaDisplay !== null ? `${activeGpaDisplay.toFixed(2)}%` : '—'}
                      {gpaLetter && (
                        <span className={`ms-1.5 text-xs ${getLetterGradeTextColor(gpaLetter.tone)}`}>
                          {gpaLetter.code}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                      {h.gpaThresholdPrefix} {formatNumberEn(studentDetail.minGraduationGpa)}%
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="text-[11px] font-medium text-slate-500">{h.taughtAvgLabel}</div>
                    <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                      {taughtPerformanceSummary.averageScore !== null
                        ? `${taughtPerformanceSummary.averageScore.toFixed(2)}%`
                        : '—'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                      {formatNumberEn(taughtPerformanceSummary.totalTaughtEnrollments)}{' '}
                      {h.taughtCoursesUnit}
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="text-[11px] font-medium text-slate-500">{h.creditsLabel}</div>
                    <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                      {formatNumberEn(studentDetail.earnedCredits)} /{' '}
                      {formatNumberEn(studentDetail.requiredCredits)}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                      {formatNumberEn(
                        Math.min(
                          100,
                          Number(
                            (
                              (studentDetail.earnedCredits /
                                Math.max(1, studentDetail.requiredCredits)) *
                              100
                            ).toFixed(1)
                          )
                        )
                      )}
                      %
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="text-[11px] font-medium text-slate-500">{h.standingLabel}</div>
                    <div
                      className={`mt-1 text-lg font-semibold font-mono tabular-nums ${
                        studentDetail.academicWarningsCount > 0 ? 'text-amber-700' : 'text-slate-900'
                      }`}
                    >
                      {formatNumberEn(studentDetail.academicWarningsCount)} {h.warningsUnit}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                      {h.retakeQuotaPrefix} {formatNumberEn(studentDetail.retakenCreditsUsed)}/
                      {formatNumberEn(studentDetail.maxRetakeCreditsCap)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Interactive GPA Progression & Credit Chart */}
              <StudentProgressCharts
                student={studentDetail}
                enrollments={enrollments}
                governedTerms={governedTerms}
                academicParams={publicData?.academicParams}
                isAr={isAr}
              />

              {/* Term-by-Term Cumulative GPA Progression Ledger */}
              {termProgressionRows.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        {h.progressionTitle}
                      </h4>
                      <p className="text-xs text-slate-500">{h.progressionSubtitle}</p>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-start border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <th className="py-2.5 px-4 font-semibold text-start whitespace-nowrap">
                            {h.colTerm}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-center whitespace-nowrap">
                            {h.colTermCourses}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-center whitespace-nowrap">
                            {h.colTermCredits}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-end whitespace-nowrap">
                            {h.colTermGpa}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-end whitespace-nowrap">
                            {h.colCumGpa}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-end whitespace-nowrap">
                            {h.colDelta}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {termProgressionRows.map((row) => (
                          <tr key={row.termKey} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                              <span>{row.label}</span>
                              {row.hasProvisional && (
                                <span className="ms-1.5 text-[11px] text-amber-700">
                                  · {isAr ? 'يتضمن مسودة/قيد اعتماد' : 'incl. provisional'}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-center font-mono tabular-nums text-slate-700">
                              {formatNumberEn(row.taughtByMeCount)} /{' '}
                              {formatNumberEn(row.coreCount + row.remedialCount)}
                            </td>
                            <td className="py-2.5 px-4 text-center font-mono tabular-nums text-slate-700">
                              {formatNumberEn(row.evaluatedCredits)}
                            </td>
                            <td className="py-2.5 px-4 text-end font-mono tabular-nums font-medium text-slate-800">
                              {row.termGpa !== null ? `${row.termGpa.toFixed(2)}%` : '—'}
                            </td>
                            <td className="py-2.5 px-4 text-end font-mono tabular-nums font-semibold text-slate-900">
                              {row.cumulativeGpa !== null
                                ? `${row.cumulativeGpa.toFixed(2)}%`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-4 text-end font-mono tabular-nums">
                              {row.deltaFromPrior === null ? (
                                <span className="text-slate-400">—</span>
                              ) : row.deltaFromPrior > 0 ? (
                                <span className="text-emerald-700 font-medium">
                                  +{row.deltaFromPrior.toFixed(2)}%
                                </span>
                              ) : row.deltaFromPrior < 0 ? (
                                <span className="text-red-700 font-medium">
                                  {row.deltaFromPrior.toFixed(2)}%
                                </span>
                              ) : (
                                <span className="text-slate-500">0.00%</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Previous Grades & Coursework Detail Table */}
              <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">
                      {h.coursesHistoryTitle}
                    </h4>
                    <p className="text-xs text-slate-500">{h.coursesHistorySubtitle}</p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {formatNumberEn(displayedEnrollments.length)}
                  </span>
                </div>

                {displayedEnrollments.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    {h.noCourseworkFiltered}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-start border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <th className="py-2.5 px-4 font-semibold text-start whitespace-nowrap">
                            {h.colCourseTerm}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-start whitespace-nowrap">
                            {h.colCourseName}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-start whitespace-nowrap">
                            {h.colTypeCredits}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-center whitespace-nowrap">
                            {h.colScores}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-end whitespace-nowrap">
                            {h.colTotalGrade}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-center whitespace-nowrap">
                            {h.colAbsence}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-end whitespace-nowrap">
                            {h.colStatus}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {displayedEnrollments.map((row) => {
                          const isTaughtByMe = myDirectCourseIdSet.has(row.courseId);
                          const isMasked = row.totalScore === 'MASKED_FINANCIAL_HOLD';
                          const statusMeta = GRADE_STATUS_LABELS[row.status];
                          const toneClass =
                            row.status === GradeStatus.LOCKED_BY_COLLEGE
                              ? 'text-emerald-800'
                              : row.status === GradeStatus.UNDER_OBJECTIVE_REVIEW
                                ? 'text-red-700'
                                : row.status === GradeStatus.DRAFT
                                  ? 'text-amber-700'
                                  : 'text-slate-700';

                          return (
                            <tr
                              key={row.enrollmentId}
                              className={isTaughtByMe ? 'bg-emerald-50/30 hover:bg-emerald-50/60' : 'hover:bg-slate-50/70'}
                            >
                              <td className="py-3 px-4 align-top whitespace-nowrap">
                                <div className="font-medium text-slate-900">{row.termCode}</div>
                                <div className="text-[11px] font-mono text-slate-500">
                                  {h.attemptPrefix}
                                  {formatNumberEn(row.attemptNumber)}
                                  {row.isRetakeForImprovement && ` · ${h.retakeTag}`}
                                </div>
                              </td>

                              <td className="py-3 px-4 align-top min-w-[200px]">
                                <div className="flex flex-wrap items-baseline gap-1.5">
                                  <span className="font-mono font-bold text-brand">
                                    {row.courseCode}
                                  </span>
                                  <span className="font-medium text-slate-900">
                                    {isAr ? row.courseTitleAr : row.courseTitleEn}
                                  </span>
                                </div>
                                {isTaughtByMe && (
                                  <div className="mt-0.5 text-[11px] font-medium text-emerald-800">
                                    {h.taughtByYouTag}
                                  </div>
                                )}
                              </td>

                              <td className="py-3 px-4 align-top whitespace-nowrap text-slate-600">
                                <span className="font-mono tabular-nums font-medium text-slate-900">
                                  {formatNumberEn(row.credits)} {h.creditsShort}
                                </span>
                                <span aria-hidden="true"> · </span>
                                <span className={row.isRemedial ? 'text-amber-700' : ''}>
                                  {row.isRemedial ? h.remedialTag : h.coreTag}
                                </span>
                              </td>

                              <td className="py-3 px-4 align-top text-center font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                {isMasked ? (
                                  <span className="text-slate-400">—</span>
                                ) : (
                                  <span>
                                    {formatNumberEn(Number(row.midtermScore))} /{' '}
                                    {formatNumberEn(Number(row.researchActivity))} /{' '}
                                    {formatNumberEn(Number(row.finalExamScore))}
                                  </span>
                                )}
                              </td>

                              <td className="py-3 px-4 align-top text-end font-mono tabular-nums whitespace-nowrap">
                                {isMasked ? (
                                  <span className="text-slate-500">
                                    {isAr ? 'محجوب' : 'Masked'}
                                  </span>
                                ) : (
                                  <div>
                                    <span
                                      className={`font-semibold ${
                                        row.isBarredFromExam || row.isPassed === false
                                          ? 'text-red-700'
                                          : row.isPassed === true
                                            ? 'text-emerald-800'
                                            : 'text-slate-900'
                                      }`}
                                    >
                                      {formatNumberEn(Number(row.totalScore))}%
                                    </span>
                                    {row.letterGrade && (
                                      <span className="ms-1.5 text-slate-600">
                                        {row.letterGrade}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>

                              <td className="py-3 px-4 align-top text-center font-mono tabular-nums whitespace-nowrap">
                                <span
                                  className={
                                    row.isBarredFromExam
                                      ? 'font-semibold text-red-700 inline-flex items-center gap-1'
                                      : row.absencePercentage > 15
                                        ? 'font-medium text-amber-700'
                                        : 'text-slate-600'
                                  }
                                >
                                  {row.isBarredFromExam && (
                                    <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  )}
                                  {formatNumberEn(row.absencePercentage)}%
                                </span>
                                {row.isBarredFromExam && (
                                  <div className="text-[10px] text-red-700">{h.barredTag}</div>
                                )}
                              </td>

                              <td className="py-3 px-4 align-top text-end whitespace-nowrap">
                                <span className={`font-medium ${toneClass}`}>
                                  {isAr ? statusMeta?.ar : statusMeta?.en}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
