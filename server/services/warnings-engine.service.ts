import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  AdviceSuggestionItem,
  AdvisingMeetingRequestRecord,
  AdvisingPlanRecord,
  AdvisingPlanStatus,
  DegreeTrack,
  ExecutiveKpiProgramBreakdown,
  ExecutiveKpiSummaryResponse,
  RoleCode,
  StudentLifecycleState,
  StudentRiskAssessment,
  WarningRiskSeverity,
  WarningsEngineDispatchLog,
  WarningsEngineWorkspaceResponse,
  WarningTriggerDetail,
} from '../../src/types/sis';
import { writeAuditLog } from '../auth';
import { getAcademicParameters, TERMINAL_STUDENT_STATES } from './academic-params';
import { Decree501Error } from './decree501.service';
import { maskEmailAddress, NotificationService } from './notification.service';

export interface WarningsScopeContext {
  studentId?: string | null;
  collegeId?: string | null;
  departmentId?: string | null;
}

const SEVERITY_RANK: Record<WarningRiskSeverity, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MODERATE: 2,
  CLEAR: 3,
};

const ADVICE_RECENT_DAYS = 14;

function buildAdviceSuggestions(triggers: WarningTriggerDetail[]): AdviceSuggestionItem[] {
  const seen = new Set<string>();
  const out: AdviceSuggestionItem[] = [];

  for (const t of triggers) {
    if (seen.has(t.code)) continue;
    seen.add(t.code);

    switch (t.code) {
      case 'GPA_BELOW_THRESHOLD':
        out.push({
          triggerCode: t.code,
          articleRef: 'م. 33 / 24 / 25',
          titleAr: 'خطة رفع المعدل التراكمي',
          titleEn: 'GPA Recovery Plan',
          messageAr:
            'ننصحك بالتركيز على إعادة المقررات الحاصل فيها على تقدير دون (B) لرفع المعدل التراكمي فوق الحد اللائحي، أو التقدم بطلب مقرر دراسة مستقلة وفق المادة (24) بالتنسيق مع المرشد الأكاديمي.',
          messageEn:
            'Focus on retaking courses below grade (B) to lift your cumulative GPA above the threshold, or apply for an independent study course under Art. 24 with your advisor.',
        });
        break;
      case 'EXAM_BARRED_ABSENCE':
        out.push({
          triggerCode: t.code,
          articleRef: 'م. 37',
          titleAr: 'معالجة الحرمان بسبب الغياب',
          titleEn: 'Exam Barring Resolution',
          messageAr:
            'نظراً لتجاوز سقف الغياب (25%)، يُنصح بتقديم عذر رسمي موثق (طبي أو قاهر) لرئيس القسم فورًا إن وُجد، مع وضع خطة لإعادة تسجيل المقرر في الفصل القادم وتجنب التأخر الزمني.',
          messageEn:
            'Due to exceeding the 25% absence limit, immediately submit documented compelling/medical excuses if applicable, or plan course re-enrollment next term.',
        });
        break;
      case 'ABSENCE_EARLY_WARNING':
        out.push({
          triggerCode: t.code,
          articleRef: 'م. 37',
          titleAr: 'خطة استعادة الانتظام والحضور',
          titleEn: 'Attendance Recovery Plan',
          messageAr:
            'نسبة غيابك تقترب من سقف الحرمان (25%). ننصحك بالانتظام التام في المحاضرات القادمة والتواصل المبكر مع أستاذ المقرر لتعويض ما فات وتفادي الحرمان من الامتحان النهائي.',
          messageEn:
            'Your absence rate is approaching the 25% barring cap. Commit to full attendance in remaining sessions and coordinate with the instructor on missed material.',
        });
        break;
      case 'ACADEMIC_LOAD_OVERLOAD':
        out.push({
          triggerCode: t.code,
          articleRef: 'م. 23 / 28',
          titleAr: 'موازنة العبء الدراسي الفصلي',
          titleEn: 'Term Credit Load Rebalancing',
          messageAr:
            'ننصحك بمراجعة جدولك الدراسي لضمان بقاء الساعات ضمن الحد اللائحي (6 إلى 9 وحدات، أو 12 في فصل التخرج فقط)، واستخدام نافذة الإضافة والحذف خلال الأسبوعين الأولين لتركيز جهدك.',
          messageEn:
            'Review your schedule to keep load within statutory limits (6–9 credits, or 12 only in graduation term) during the add/drop window so you can focus on quality.',
        });
        break;
      case 'WARNING_COUNT_CRITICAL':
        out.push({
          triggerCode: t.code,
          articleRef: 'م. 36 / 39 / 5',
          titleAr: 'اجتماع إنقاذ عاجل ومسارات البديل',
          titleEn: 'Urgent Recovery & Exit Options',
          messageAr:
            'لقد اقتربت من سقف الإنذارات المسموح به قبل الفصل الأكاديمي. يرجى حجز اجتماع عاجل مع رئيس القسم والمرشد لمراجعة خطة التحسين، كما يمكن بحث خيار دبلوم الدراسات العليا (مادة 5) عند استيفاء 24 وحدة بمعدل جيد فأكثر.',
          messageEn:
            'You are near or at the dismissal warning ceiling. Schedule an urgent HOD/advisor meeting for a formal recovery plan, and review the Postgraduate Diploma exit option (Art. 5) if eligible (≥24 cr, GPA ≥ Good).',
        });
        break;
      case 'SUSPENSION_OR_INTERRUPTION_LIMIT':
        out.push({
          triggerCode: t.code,
          articleRef: 'م. 27 / 39',
          titleAr: 'معالجة إيقاف القيد أو الانقطاع',
          titleEn: 'Suspension / Interruption Remediation',
          messageAr:
            'اقتربت من الحد الأقصى لإيقاف القيد أو الانقطاع عن الدراسة (فصلين متتاليين). يُنصح بالمبادرة بتجديد القيد فوراً أو تقديم مبررات قاهرة موثقة للعمادة قبل صدور قرار الفصل.',
          messageEn:
            'You are approaching the suspension/interruption cap (2 consecutive terms). Renew enrollment immediately or submit documented force-majeure grounds to the Dean.',
        });
        break;
      case 'MASTERS_MIDTERM_EVAL_FAILED':
      case 'MASTERS_MIDTERM_EVAL_PENDING':
        out.push({
          triggerCode: t.code,
          articleRef: 'م. 52 / 56',
          titleAr: 'إنجاز عرض تقييم منتصف المدة',
          titleEn: 'Mid-Term Evaluation Preparation',
          messageAr:
            'يُنصح بالتنسيق العاجل مع المشرف الرئيسي لإعداد وتقديم العرض العلمي لمنتصف مدة الرسالة (مادة 52) مع جدول زمني واضح لاستكمال الفصول المتبقية.',
          messageEn:
            'Coordinate urgently with your principal supervisor to prepare and complete the mandatory mid-term thesis presentation (Art. 52) with clear milestones.',
        });
        break;
      case 'RESEARCH_STAGNATION_RISK':
        out.push({
          triggerCode: t.code,
          articleRef: 'م. 44 / 54 / 56',
          titleAr: 'تنشيط التقدم البحثي والإشراف الدوري',
          titleEn: 'Research Progress Reactivation',
          messageAr:
            'لوحظ تباطؤ في التقارير الدورية أو جلسات الإشراف. ننصحك بإرسال التقرير المرحلي للمشرف وتثبيت موعد اجتماع إشرافي شهري لمتابعة خطة البحث وتجنب تجاوز المدة القانونية.',
          messageEn:
            'Periodic progress reports or supervision meetings appear overdue. Submit a status report to your supervisor and lock a monthly meeting cadence to stay within duration limits.',
        });
        break;
      case 'OVERDUE_FINANCIAL_BALANCE':
        out.push({
          triggerCode: t.code,
          articleRef: 'م. 69 / 71 / 22',
          titleAr: 'تسوية الوضع المالي واستمرار القيد',
          titleEn: 'Tuition Settlement Guidance',
          messageAr:
            'لضمان استمرار تسجيلك وعدم تعطيل الإجراءات الأكاديمية أو الإفادات، ننصحك بمراجعة مكتب الشؤون المالية لجدولة الرصيد المستحق، أو التحقق من أهلية الإعفاء للتفوق (مادة 22) أو الرعاية.',
          messageEn:
            'To keep enrollment and academic services uninterrupted, coordinate with the Finance Office to settle overdue dues, or check scholarship/excellence waiver eligibility (Art. 22).',
        });
        break;
    }
  }

  return out;
}

export class WarningsEngineService {
  constructor(private readonly db: Database.Database) {}

  getWorkspace(params: {
    actorRole: RoleCode;
    linkedStudentId?: string | null;
    isInScope: (ctx: WarningsScopeContext) => boolean;
    severity?: string;
    trigger?: string;
    search?: string;
  }): WarningsEngineWorkspaceResponse {
    const acadParams = getAcademicParameters(this.db);
    const maxTermCreditsLoad = acadParams.maxTermCreditsLoad ?? 12;
    const terminalPlaceholders = TERMINAL_STUDENT_STATES.map(() => '?').join(', ');

    const rows = this.db
      .prepare(
        `SELECT s.id, s.registration_no, s.current_state, s.cumulative_gpa, s.earned_credits,
                s.academic_warnings_count, s.consecutive_interrupted, s.used_suspension_terms,
                s.financial_hold,
                u.full_name_ar, u.full_name_en,
                p.id as program_id, p.name_ar as program_name_ar, p.name_en as program_name_en,
                p.degree_track, p.required_credits, p.min_graduation_gpa, p.max_suspension_terms,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                d.college_id
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE s.current_state NOT IN (${terminalPlaceholders})
         ORDER BY s.academic_warnings_count DESC, s.cumulative_gpa ASC`
      )
      .all(...TERMINAL_STUDENT_STATES) as Array<Record<string, unknown>>;

    const scopedRows = rows.filter((r) => {
      if (params.actorRole === RoleCode.GRADUATE_STUDENT) {
        return String(r.id) === params.linkedStudentId;
      }
      return params.isInScope({
        studentId: String(r.id),
        departmentId: String(r.department_id),
        collegeId: String(r.college_id),
      });
    });

    // Bulk pre-aggregation (3 constant-cost SQL queries instead of 3*N per-student queries)
    const attendanceAggMap = new Map<
      string,
      { maxAbs: number; barredCnt: number; gradedCnt: number }
    >();
    const attAggRows = this.db
      .prepare(
        `SELECT ce.student_id,
                COALESCE(MAX(ce.absence_percentage), 0) as max_abs,
                COALESCE(SUM(CASE WHEN ce.is_barred_from_exam = 1 THEN 1 ELSE 0 END), 0) as barred_cnt,
                COALESCE(SUM(CASE WHEN g.status = 'DRAFT' OR g.is_passed IS NOT NULL THEN 1 ELSE 0 END), 0) as graded_cnt
         FROM course_enrollments ce
         LEFT JOIN grades g ON g.enrollment_id = ce.id
         GROUP BY ce.student_id`
      )
      .all() as Array<{
      student_id: string;
      max_abs: number;
      barred_cnt: number;
      graded_cnt: number;
    }>;
    for (const agg of attAggRows) {
      attendanceAggMap.set(agg.student_id, {
        maxAbs: Number(agg.max_abs ?? 0),
        barredCnt: Number(agg.barred_cnt ?? 0),
        gradedCnt: Number(agg.graded_cnt ?? 0),
      });
    }

    const overloadedTermMap = new Map<
      string,
      Array<{ termCode: string; totalCredits: number; excessCredits: number }>
    >();
    const loadAggRows = this.db
      .prepare(
        `SELECT ce.student_id,
                COALESCE(NULLIF(ce.term_code, ''), '—') as term_code,
                COALESCE(SUM(c.credits), 0) as total_credits
         FROM course_enrollments ce
         JOIN courses c ON c.id = ce.course_id
         JOIN grades g ON g.enrollment_id = ce.id
         GROUP BY ce.student_id, COALESCE(NULLIF(ce.term_code, ''), '—')
         HAVING COALESCE(SUM(c.credits), 0) > ?
         ORDER BY term_code DESC`
      )
      .all(maxTermCreditsLoad) as Array<{
      student_id: string;
      term_code: string;
      total_credits: number;
    }>;
    for (const lr of loadAggRows) {
      const totalCredits = Number(lr.total_credits ?? 0);
      const list = overloadedTermMap.get(lr.student_id) ?? [];
      list.push({
        termCode: lr.term_code,
        totalCredits,
        excessCredits: Math.max(0, totalCredits - maxTermCreditsLoad),
      });
      overloadedTermMap.set(lr.student_id, list);
    }

    const lastAlertMap = new Map<string, string>();
    const lastAlertRows = this.db
      .prepare(
        `SELECT student_id, MAX(created_at) as last_at
         FROM notification_logs
         WHERE student_id IS NOT NULL
           AND event_type IN ('ACADEMIC_WARNING', 'ATTENDANCE_WARNING', 'ATTENDANCE_BARRED', 'ACADEMIC_LOAD_OVERLOAD')
         GROUP BY student_id`
      )
      .all() as Array<{ student_id: string; last_at: string | null }>;
    for (const ar of lastAlertRows) {
      if (ar.last_at) lastAlertMap.set(ar.student_id, String(ar.last_at));
    }

    const lastAdviceMap = new Map<string, string>();
    const lastAdviceRows = this.db
      .prepare(
        `SELECT student_id, MAX(created_at) as last_at
         FROM notification_logs
         WHERE student_id IS NOT NULL
           AND event_type = 'ACADEMIC_ADVISING'
         GROUP BY student_id`
      )
      .all() as Array<{ student_id: string; last_at: string | null }>;
    for (const ar of lastAdviceRows) {
      if (ar.last_at) lastAdviceMap.set(ar.student_id, String(ar.last_at));
    }

    const thesisEvalMap = new Map<
      string,
      {
        midtermEvalStatus: string;
        proposalApprovedAt: string | null;
        reportsCount: number;
        latestReportAt: string | null;
      }
    >();
    const thesisEvalRows = this.db
      .prepare(
        `SELECT t.student_id, t.midterm_eval_status, t.proposal_approved_at,
                (SELECT COUNT(*) FROM periodic_reports pr WHERE pr.thesis_id = t.id) as reports_count,
                (SELECT MAX(pr.submitted_at) FROM periodic_reports pr WHERE pr.thesis_id = t.id) as latest_report_at
         FROM theses t`
      )
      .all() as Array<{
      student_id: string;
      midterm_eval_status: string | null;
      proposal_approved_at: string | null;
      reports_count: number;
      latest_report_at: string | null;
    }>;
    for (const tr of thesisEvalRows) {
      thesisEvalMap.set(tr.student_id, {
        midtermEvalStatus: String(tr.midterm_eval_status || 'PENDING'),
        proposalApprovedAt: tr.proposal_approved_at ? String(tr.proposal_approved_at) : null,
        reportsCount: Number(tr.reports_count ?? 0),
        latestReportAt: tr.latest_report_at ? String(tr.latest_report_at) : null,
      });
    }

    const advisingAggMap = new Map<
      string,
      {
        meetingsCount: number;
        lastMeetingDate: string | null;
        nextDueDate: string | null;
      }
    >();
    const advisingRows = this.db
      .prepare(
        `SELECT student_id, meeting_date, next_compliance_due_date
         FROM advising_meeting_logs
         ORDER BY meeting_date DESC, created_at DESC`
      )
      .all() as Array<{
      student_id: string;
      meeting_date: string;
      next_compliance_due_date: string;
    }>;
    for (const ar of advisingRows) {
      const existing = advisingAggMap.get(ar.student_id);
      if (!existing) {
        advisingAggMap.set(ar.student_id, {
          meetingsCount: 1,
          lastMeetingDate: ar.meeting_date,
          nextDueDate: ar.next_compliance_due_date,
        });
      } else {
        existing.meetingsCount += 1;
      }
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const todayUtcMs = Date.parse(`${todayIso}T00:00:00.000Z`);
    const daysElapsedSince = (isoOrDate: string | null | undefined): number | null => {
      if (!isoOrDate) return null;
      const normalized = isoOrDate.trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return null;
      const parsed = Date.parse(`${normalized}T00:00:00.000Z`);
      if (!Number.isFinite(parsed)) return null;
      return Math.floor((todayUtcMs - parsed) / 86_400_000);
    };

    const tuitionAggMap = new Map<
      string,
      { balanceDue: number; overdueDebitsCount: number; earliestOverdueDate: string | null }
    >();
    const tuitionRows = this.db
      .prepare(
        `SELECT student_id,
                ROUND(
                  COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE 0 END), 0) -
                  COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END), 0),
                  2
                ) as balance_due,
                COALESCE(SUM(CASE WHEN direction = 'DEBIT' AND due_date IS NOT NULL AND due_date < ? THEN 1 ELSE 0 END), 0) as overdue_debits_cnt,
                MIN(CASE WHEN direction = 'DEBIT' AND due_date IS NOT NULL AND due_date < ? THEN due_date ELSE NULL END) as earliest_overdue_date
         FROM tuition_ledger_entries
         GROUP BY student_id`
      )
      .all(todayIso, todayIso) as Array<{
      student_id: string;
      balance_due: number;
      overdue_debits_cnt: number;
      earliest_overdue_date: string | null;
    }>;
    for (const tr of tuitionRows) {
      tuitionAggMap.set(tr.student_id, {
        balanceDue: Math.round(Number(tr.balance_due ?? 0) * 100) / 100,
        overdueDebitsCount: Number(tr.overdue_debits_cnt ?? 0),
        earliestOverdueDate: tr.earliest_overdue_date ? String(tr.earliest_overdue_date) : null,
      });
    }

    const allAssessments: StudentRiskAssessment[] = scopedRows.map((r) => {
      const studentId = String(r.id);
      const currentState = String(r.current_state) as StudentLifecycleState;
      const cumulativeGpa = Number(r.cumulative_gpa ?? 0);
      const minGradGpa = Math.max(
        acadParams.minGraduationGpa,
        Number(r.min_graduation_gpa ?? acadParams.minGraduationGpa)
      );
      const earnedCredits = Number(r.earned_credits ?? 0);
      const requiredCredits = Number(r.required_credits ?? 24);
      const warningsCount = Number(r.academic_warnings_count ?? 0);
      const maxWarnings = Math.max(1, acadParams.maxAcademicWarnings);
      const interruptedCount = Number(r.consecutive_interrupted ?? 0);
      const suspensionUsed = Number(r.used_suspension_terms ?? 0);
      const maxSuspTerms = Number(r.max_suspension_terms ?? acadParams.maxSuspensionTerms);

      const attAgg = attendanceAggMap.get(studentId);
      const highestAbsencePct = attAgg?.maxAbs ?? 0;
      const barredCoursesCount = attAgg?.barredCnt ?? 0;
      const gradedCount = attAgg?.gradedCnt ?? 0;

      const overloadedTerms = overloadedTermMap.get(studentId) ?? [];
      const overloadedTermsCount = overloadedTerms.length;

      const lastAlertAt = lastAlertMap.get(studentId) ?? null;

      const triggers: WarningTriggerDetail[] = [];

      // 1. Academic Warning Ceiling Reached / Final Warning
      if (warningsCount >= maxWarnings) {
        triggers.push({
          code: 'WARNING_COUNT_CRITICAL',
          severity: 'CRITICAL',
          titleAr: 'استنفاد سقف الإنذارات الأكاديمية (يوجب الفصل)',
          titleEn: 'Max Academic Warnings Reached (Dismissal Trigger)',
          detailAr: `بلغ الطالب ${warningsCount} من أصل ${maxWarnings} إنذارات أكاديمية مسموحة بموجب القرار 501.`,
          detailEn: `Student accumulated ${warningsCount} of ${maxWarnings} allowed warnings under Decree 501.`,
          metricValue: `${warningsCount}/${maxWarnings}`,
          thresholdValue: `< ${maxWarnings}`,
        });
      } else if (warningsCount === maxWarnings - 1) {
        triggers.push({
          code: 'WARNING_COUNT_CRITICAL',
          severity: 'HIGH',
          titleAr: 'مرحلة الإنذار النهائي ما قبل الفصل',
          titleEn: 'Final Warning Stage Prior to Academic Dismissal',
          detailAr: `لدى الطالب ${warningsCount} إنذارات؛ أي إنذار إضافي يوجب الفصل الأكاديمي.`,
          detailEn: `Student holds ${warningsCount} warnings; one additional warning triggers academic dismissal.`,
          metricValue: `${warningsCount}/${maxWarnings}`,
          thresholdValue: `< ${maxWarnings}`,
        });
      }

      // 2. Exam Barring due to Absence (>= 25%, Libyan Academy 2022 Art. 37)
      if (barredCoursesCount > 0) {
        triggers.push({
          code: 'EXAM_BARRED_ABSENCE',
          severity: 'CRITICAL',
          titleAr: 'حرمان من دخول الامتحان بسبب الغياب',
          titleEn: 'Barred from Exam Due to Excessive Absence',
          detailAr: `تم تسجيل حرمان (DN) في ${barredCoursesCount} مقرر لتجاوز حد الغياب (${acadParams.maxAbsencePct}%).`,
          detailEn: `Barred (DN) in ${barredCoursesCount} course(s) after exceeding ${acadParams.maxAbsencePct}% absence cap.`,
          metricValue: `${highestAbsencePct.toFixed(1)}% (${barredCoursesCount})`,
          thresholdValue: `≤ ${acadParams.maxAbsencePct}%`,
        });
      } else if (highestAbsencePct >= acadParams.absenceWarningPct) {
        triggers.push({
          code: 'ABSENCE_EARLY_WARNING',
          severity: 'MODERATE',
          titleAr: 'اقتراب من حد الحرمان بالغياب',
          titleEn: 'Approaching Absence Exam-Barring Threshold',
          detailAr: `بلغت أعلى نسبة غياب ${highestAbsencePct.toFixed(1)}% (عتبة التنبيه المبكر ${acadParams.absenceWarningPct}%).`,
          detailEn: `Highest course absence reached ${highestAbsencePct.toFixed(1)}% (alert threshold ${acadParams.absenceWarningPct}%).`,
          metricValue: `${highestAbsencePct.toFixed(1)}%`,
          thresholdValue: `< ${acadParams.absenceWarningPct}%`,
        });
      }

      // 3. GPA Deficiency (< 70%)
      if ((earnedCredits > 0 || gradedCount > 0) && cumulativeGpa > 0 && cumulativeGpa < minGradGpa) {
        const gpaGap = Number((minGradGpa - cumulativeGpa).toFixed(2));
        triggers.push({
          code: 'GPA_BELOW_THRESHOLD',
          severity: cumulativeGpa < minGradGpa - 5 ? 'HIGH' : 'MODERATE',
          titleAr: 'انخفاض المعدل التراكمي عن حد التخرج',
          titleEn: 'Cumulative GPA Below Graduation Threshold',
          detailAr: `المعدل التراكمي الحالي (${cumulativeGpa.toFixed(2)}%) يقل بمقدار ${gpaGap}% عن الحد الأدنى (${minGradGpa}%).`,
          detailEn: `Cumulative GPA (${cumulativeGpa.toFixed(2)}%) is ${gpaGap}% below statutory threshold (${minGradGpa}%).`,
          metricValue: `${cumulativeGpa.toFixed(2)}%`,
          thresholdValue: `≥ ${minGradGpa}%`,
        });
      }

      // 4. Academic Credit Load Overload
      if (overloadedTermsCount > 0) {
        const worst = overloadedTerms[0];
        triggers.push({
          code: 'ACADEMIC_LOAD_OVERLOAD',
          severity: 'HIGH',
          titleAr: 'تجاوز الحد الأقصى للعبء الأكاديمي الفصلي',
          titleEn: 'Term Academic Credit Load Overload',
          detailAr: `سجل الطالب ${worst.totalCredits} وحدة في (${worst.termCode}) بزيادة +${worst.excessCredits} عن السقف (${acadParams.maxTermCreditsLoad} وحدة).`,
          detailEn: `Registered ${worst.totalCredits} credits in (${worst.termCode}), exceeding cap (${acadParams.maxTermCreditsLoad} cr) by +${worst.excessCredits}.`,
          metricValue: `${worst.totalCredits} cr`,
          thresholdValue: `≤ ${acadParams.maxTermCreditsLoad} cr`,
        });
      }

      // 5. Study Interruption / Suspension Limit Risk
      if (
        interruptedCount >= acadParams.maxConsecutiveInterruptedTerms ||
        suspensionUsed >= maxSuspTerms
      ) {
        triggers.push({
          code: 'SUSPENSION_OR_INTERRUPTION_LIMIT',
          severity:
            interruptedCount > acadParams.maxConsecutiveInterruptedTerms ? 'CRITICAL' : 'HIGH',
          titleAr: 'استنفاد سقف إيقاف القيد أو الانقطاع',
          titleEn: 'Suspension / Interruption Term Limit Reached',
          detailAr: `فصول الإيقاف المستخدمة: ${suspensionUsed}/${maxSuspTerms} · فصول الانقطاع المتتالية: ${interruptedCount}/${acadParams.maxConsecutiveInterruptedTerms}.`,
          detailEn: `Suspension terms used: ${suspensionUsed}/${maxSuspTerms} · Consecutive interrupted: ${interruptedCount}/${acadParams.maxConsecutiveInterruptedTerms}.`,
          metricValue: `Susp ${suspensionUsed}/${maxSuspTerms} · Int ${interruptedCount}`,
          thresholdValue: `Max ${maxSuspTerms} / ${acadParams.maxConsecutiveInterruptedTerms}`,
        });
      }

      // 6. Master's Mid-Term Research Evaluation Risk
      const degreeTrack = String(r.degree_track) as DegreeTrack;
      const thesisEval = thesisEvalMap.get(studentId);
      if (
        degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS &&
        currentState === StudentLifecycleState.ACTIVE_RESEARCH &&
        thesisEval
      ) {
        if (thesisEval.midtermEvalStatus === 'FAILED') {
          triggers.push({
            code: 'MASTERS_MIDTERM_EVAL_FAILED',
            severity: 'HIGH',
            titleAr: 'عدم اجتياز تقييم منتصف المدة للماجستير',
            titleEn: "Master's Mid-Term Evaluation Failed",
            detailAr:
              'لم يجتز الباحث تقييم منتصف المدة الأساسي لرسالة الماجستير؛ يُحظر التأهيل للمناقشة ويستوجب متابعة لجنة الإشراف والقسم.',
            detailEn:
              "Researcher did not pass the mandatory Master's mid-term evaluation; Viva scheduling is blocked pending remediation.",
            metricValue: 'FAILED',
            thresholdValue: 'PASSED',
          });
        } else if (thesisEval.midtermEvalStatus === 'REMEDIATION_REQUIRED') {
          triggers.push({
            code: 'MASTERS_MIDTERM_EVAL_PENDING',
            severity: 'HIGH',
            titleAr: 'تقييم منتصف المدة للماجستير يستلزم استكمالاً',
            titleEn: "Master's Mid-Term Evaluation Requires Remediation",
            detailAr:
              'تم تقييم الباحث في منتصف المدة مع اشتراط تعديلات أو استكمال منهجي قبل الاعتماد النهائي للمناقشة.',
            detailEn:
              "Master's mid-term evaluation flagged remediation requirements prior to Viva defense eligibility.",
            metricValue: 'REMEDIATION',
            thresholdValue: 'PASSED',
          });
        } else if (thesisEval.midtermEvalStatus === 'PENDING') {
          triggers.push({
            code: 'MASTERS_MIDTERM_EVAL_PENDING',
            severity: 'MODERATE',
            titleAr: 'بانتظار تقييم منتصف المدة للماجستير',
            titleEn: "Master's Mid-Term Evaluation Pending",
            detailAr:
              'تقييم منتصف المدة أساسي في مسار الماجستير ولم يُرصد بعد لرسالة الطالب قيد البحث.',
            detailEn:
              "Mandatory Master's mid-term research evaluation has not yet been recorded for this active researcher.",
            metricValue: 'PENDING',
            thresholdValue: 'PASSED',
          });
        }
      }

      // 7. Research Stagnation Risk (missing/stale periodic progress reports & overdue advising logs)
      const isActiveResearchStage = [
        StudentLifecycleState.THESIS_PROPOSAL_PENDING,
        StudentLifecycleState.ACTIVE_RESEARCH,
        StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
        StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
      ].includes(currentState);
      if (isActiveResearchStage) {
        const advisingAgg = advisingAggMap.get(studentId);
        const daysOverdueAdvising = advisingAgg?.nextDueDate
          ? daysElapsedSince(advisingAgg.nextDueDate)
          : null;
        const daysSinceReport = thesisEval?.latestReportAt
          ? daysElapsedSince(thesisEval.latestReportAt)
          : null;
        const daysSinceProposal = thesisEval?.proposalApprovedAt
          ? daysElapsedSince(thesisEval.proposalApprovedAt)
          : null;

        const staleReportHigh =
          currentState === StudentLifecycleState.ACTIVE_RESEARCH &&
          Boolean(thesisEval) &&
          ((thesisEval!.reportsCount === 0 && (daysSinceProposal ?? 0) > 120) ||
            (daysSinceReport !== null && daysSinceReport > 180));
        const overdueAdvisingHigh = daysOverdueAdvising !== null && daysOverdueAdvising > 30;
        const moderateResearchStagnation =
          (daysOverdueAdvising !== null && daysOverdueAdvising > 0) ||
          (currentState === StudentLifecycleState.ACTIVE_RESEARCH &&
            Boolean(thesisEval) &&
            thesisEval!.reportsCount === 0) ||
          (currentState === StudentLifecycleState.ACTIVE_RESEARCH &&
            (advisingAgg?.meetingsCount ?? 0) === 0 &&
            (daysSinceProposal ?? 0) > 30);

        if (staleReportHigh || overdueAdvisingHigh) {
          const reasonPartsAr: string[] = [];
          const reasonPartsEn: string[] = [];
          if (overdueAdvisingHigh) {
            reasonPartsAr.push(`تأخر الإرشاد الأكاديمي بـ ${daysOverdueAdvising} يوماً`);
            reasonPartsEn.push(`advising overdue by ${daysOverdueAdvising}d`);
          }
          if (staleReportHigh) {
            reasonPartsAr.push(
              thesisEval!.reportsCount === 0
                ? 'عدم إيداع أي تقرير دوري رغم مضي > 120 يوماً'
                : `انقضاء ${daysSinceReport} يوماً دون تقرير متابعة دوري`
            );
            reasonPartsEn.push(
              thesisEval!.reportsCount === 0
                ? '0 periodic reports >120d post-proposal'
                : `${daysSinceReport}d since last periodic report`
            );
          }
          triggers.push({
            code: 'RESEARCH_STAGNATION_RISK',
            severity: 'HIGH',
            titleAr: 'ركود بحثي / تعثر المتابعة الدورية والإرشادية',
            titleEn: 'Research Stagnation / Overdue Supervision & Reporting',
            detailAr: `مؤشر تعثر بحثي في مرحلة (${currentState}): ${reasonPartsAr.join(' · ')}.`,
            detailEn: `Research stagnation detected in (${currentState}): ${reasonPartsEn.join(' · ')}.`,
            metricValue:
              overdueAdvisingHigh
                ? `Adv +${daysOverdueAdvising}d`
                : `Rep ${daysSinceReport ?? daysSinceProposal ?? 0}d`,
            thresholdValue: 'Report ≤180d · Adv ≤30d',
          });
        } else if (moderateResearchStagnation) {
          triggers.push({
            code: 'RESEARCH_STAGNATION_RISK',
            severity: 'MODERATE',
            titleAr: 'تنبيه مبكر لمتابعة التقدم البحثي والإرشاد',
            titleEn: 'Early Research Advising & Progress Follow-Up',
            detailAr:
              daysOverdueAdvising !== null && daysOverdueAdvising > 0
                ? `تجاوز موعد الجلسة الإرشادية الدورية بـ ${daysOverdueAdvising} يوماً.`
                : 'لم يُسجل تقرير متابعة دوري بعد للطالب في مرحلة البحث النشط.',
            detailEn:
              daysOverdueAdvising !== null && daysOverdueAdvising > 0
                ? `Advising check-in is overdue by ${daysOverdueAdvising} day(s).`
                : 'No periodic research progress report logged yet during active research.',
            metricValue:
              daysOverdueAdvising !== null && daysOverdueAdvising > 0
                ? `Adv +${daysOverdueAdvising}d`
                : `${thesisEval?.reportsCount ?? 0} reports`,
            thresholdValue: 'Active advising & periodic report',
          });
        }
      }

      // 8. Overdue / Unpaid Financial Balance Risk
      const financialHold = Number(r.financial_hold) === 1;
      const tuitionAgg = tuitionAggMap.get(studentId);
      const balanceDue = tuitionAgg?.balanceDue ?? 0;
      const overdueDebitsCount = tuitionAgg?.overdueDebitsCount ?? 0;
      if (balanceDue > 0.009) {
        const isHighFinRisk = overdueDebitsCount > 0 || financialHold;
        triggers.push({
          code: 'OVERDUE_FINANCIAL_BALANCE',
          severity: isHighFinRisk ? 'HIGH' : 'MODERATE',
          titleAr: isHighFinRisk
            ? 'مستحقات مالية متأخرة / حجز مالي نشط'
            : 'رصيد رسوم مستحق قيد السداد',
          titleEn: isHighFinRisk
            ? 'Overdue Tuition Balance / Active Financial Hold'
            : 'Outstanding Unpaid Tuition Balance',
          detailAr:
            overdueDebitsCount > 0
              ? `يوجد رصيد مستحق بقيمة ${balanceDue.toFixed(2)} د.ل متجاوز لتاريخ الاستحقاق (${tuitionAgg?.earliestOverdueDate ?? ''}).`
              : `رصيد مالي مستحق غير مسدد بقيمة ${balanceDue.toFixed(2)} د.ل${financialHold ? ' مع تفعيل الحجز المالي' : ''}.`,
          detailEn:
            overdueDebitsCount > 0
              ? `Unpaid balance of ${balanceDue.toFixed(2)} LYD past due date (${tuitionAgg?.earliestOverdueDate ?? ''}).`
              : `Outstanding balance of ${balanceDue.toFixed(2)} LYD${financialHold ? ' with active financial hold' : ''}.`,
          metricValue: `${balanceDue.toFixed(2)} LYD`,
          thresholdValue: '0.00 LYD',
        });
      }

      let severity: WarningRiskSeverity = 'CLEAR';
      if (triggers.some((t) => t.severity === 'CRITICAL')) {
        severity = 'CRITICAL';
      } else if (triggers.some((t) => t.severity === 'HIGH')) {
        severity = 'HIGH';
      } else if (triggers.some((t) => t.severity === 'MODERATE')) {
        severity = 'MODERATE';
      }

      const riskScore = triggers.reduce((acc, t) => {
        if (t.severity === 'CRITICAL') return acc + 40;
        if (t.severity === 'HIGH') return acc + 25;
        return acc + 12;
      }, warningsCount * 10);

      const recommendedAction: StudentRiskAssessment['recommendedAction'] =
        warningsCount >= maxWarnings
          ? 'TRIGGER_DISMISSAL'
          : triggers.some(
                (t) =>
                  t.code === 'GPA_BELOW_THRESHOLD' ||
                  t.code === 'EXAM_BARRED_ABSENCE' ||
                  t.code === 'SUSPENSION_OR_INTERRUPTION_LIMIT' ||
                  t.code === 'MASTERS_MIDTERM_EVAL_FAILED'
              )
            ? 'ISSUE_ACADEMIC_WARNING'
            : triggers.length > 0
              ? 'DISPATCH_EARLY_ALERT'
              : 'NONE';

      const adviceAgg = advisingAggMap.get(studentId);
      const lastAdviceSentAt = lastAdviceMap.get(studentId) ?? null;
      const adviceSuggestions = severity !== 'CLEAR' ? buildAdviceSuggestions(triggers) : [];

      return {
        studentId,
        registrationNo: String(r.registration_no),
        fullNameAr: String(r.full_name_ar),
        fullNameEn: String(r.full_name_en),
        programId: String(r.program_id),
        programNameAr: String(r.program_name_ar),
        programNameEn: String(r.program_name_en),
        departmentId: String(r.department_id),
        departmentNameAr: String(r.department_name_ar),
        departmentNameEn: String(r.department_name_en),
        collegeId: String(r.college_id),
        degreeTrack: String(r.degree_track) as DegreeTrack,
        currentState,
        cumulativeGpa,
        minGraduationGpa: minGradGpa,
        earnedCredits,
        requiredCredits,
        academicWarningsCount: warningsCount,
        maxAcademicWarnings: maxWarnings,
        interruptedTermsCount: interruptedCount,
        suspensionTermsUsed: suspensionUsed,
        financialHold: Number(r.financial_hold) === 1,
        highestAbsencePct,
        barredCoursesCount,
        overloadedTermsCount,
        severity,
        riskScore,
        triggers,
        recommendedAction,
        lastAlertAt,
        advisingMeetingsCount: adviceAgg?.meetingsCount ?? 0,
        lastAdvisingDate: adviceAgg?.lastMeetingDate ?? null,
        lastAdviceSentAt,
        adviceSuggestions,
      };
    });

    allAssessments.sort((a, b) => {
      const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
      if (rankDiff !== 0) return rankDiff;
      return b.riskScore - a.riskScore;
    });

    const recentAdviceCutoffMs = Date.now() - ADVICE_RECENT_DAYS * 86_400_000;
    const isRecentlyAdvised = (a: StudentRiskAssessment): boolean => {
      const sentMs = a.lastAdviceSentAt ? Date.parse(a.lastAdviceSentAt) : NaN;
      const meetMs = a.lastAdvisingDate ? Date.parse(`${a.lastAdvisingDate}T00:00:00Z`) : NaN;
      return (
        (Number.isFinite(sentMs) && sentMs >= recentAdviceCutoffMs) ||
        (Number.isFinite(meetMs) && meetMs >= recentAdviceCutoffMs)
      );
    };

    const searchQ = (params.search ?? '').trim().toLowerCase();
    const filtered = allAssessments.filter((item) => {
      if (params.severity && params.severity !== 'ALL') {
        if (params.severity === 'AT_RISK') {
          if (item.severity === 'CLEAR') return false;
        } else if (params.severity === 'NEEDS_ADVICE') {
          if (item.severity === 'CLEAR' || isRecentlyAdvised(item)) return false;
        } else if (item.severity !== params.severity) {
          return false;
        }
      }
      if (params.trigger && params.trigger !== 'ALL') {
        if (!item.triggers.some((t) => t.code === params.trigger)) return false;
      }
      if (!searchQ) return true;
      return (
        item.registrationNo.toLowerCase().includes(searchQ) ||
        item.fullNameAr.toLowerCase().includes(searchQ) ||
        item.fullNameEn.toLowerCase().includes(searchQ) ||
        item.programNameAr.toLowerCase().includes(searchQ) ||
        item.programNameEn.toLowerCase().includes(searchQ)
      );
    });

    const recentRows = this.db
      .prepare(
        `SELECT nl.*, s.registration_no, u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                p.department_id, d.college_id
         FROM notification_logs nl
         LEFT JOIN students s ON s.id = nl.student_id
         LEFT JOIN users u ON u.id = s.user_id
         LEFT JOIN academic_programs p ON p.id = s.program_id
         LEFT JOIN departments d ON d.id = p.department_id
         WHERE nl.event_type IN ('ACADEMIC_WARNING', 'ATTENDANCE_WARNING', 'ATTENDANCE_BARRED', 'ACADEMIC_LOAD_OVERLOAD', 'ACADEMIC_ADVISING')
         ORDER BY nl.created_at DESC
         LIMIT 50`
      )
      .all() as Array<Record<string, unknown>>;

    const scopedDispatches: WarningsEngineDispatchLog[] = recentRows
      .filter((r) => {
        if (params.actorRole === RoleCode.GRADUATE_STUDENT) {
          return String(r.student_id) === params.linkedStudentId;
        }
        return params.isInScope({
          studentId: r.student_id ? String(r.student_id) : null,
          departmentId: r.department_id ? String(r.department_id) : null,
          collegeId: r.college_id ? String(r.college_id) : null,
        });
      })
      .slice(0, 25)
      .map((r) => ({
        id: String(r.id),
        studentId: r.student_id ? String(r.student_id) : null,
        registrationNo: r.registration_no ? String(r.registration_no) : null,
        studentNameAr: r.student_name_ar ? String(r.student_name_ar) : null,
        studentNameEn: r.student_name_en ? String(r.student_name_en) : null,
        eventType: String(r.event_type),
        channel: String(r.channel ?? 'IN_APP'),
        subject: r.subject ? String(r.subject) : null,
        messagePreview: String(r.message_preview),
        provider: String(r.provider),
        status: String(r.status) as 'SENT' | 'SKIPPED' | 'FAILED',
        triggeredByUserId: r.triggered_by_user_id ? String(r.triggered_by_user_id) : null,
        readAt: r.read_at ? String(r.read_at) : null,
        createdAt: String(r.created_at),
      }));

    return {
      rules: {
        minGraduationGpa: acadParams.minGraduationGpa,
        maxAcademicWarnings: acadParams.maxAcademicWarnings,
        absenceWarningPct: acadParams.absenceWarningPct,
        maxAbsencePct: acadParams.maxAbsencePct,
        maxTermCreditsLoad: acadParams.maxTermCreditsLoad,
        maxConsecutiveInterruptedTerms: acadParams.maxConsecutiveInterruptedTerms,
      },
      summary: {
        totalEvaluated: allAssessments.length,
        atRiskCount: allAssessments.filter((a) => a.severity !== 'CLEAR').length,
        criticalCount: allAssessments.filter((a) => a.severity === 'CRITICAL').length,
        highCount: allAssessments.filter((a) => a.severity === 'HIGH').length,
        moderateCount: allAssessments.filter((a) => a.severity === 'MODERATE').length,
        ceilingReachedCount: allAssessments.filter(
          (a) => a.academicWarningsCount >= acadParams.maxAcademicWarnings
        ).length,
        totalActiveWarnings: allAssessments.reduce((sum, a) => sum + a.academicWarningsCount, 0),
        dispatchedAlertsLast30d: scopedDispatches.length,
        unadvisedAtRiskCount: allAssessments.filter(
          (a) => a.severity !== 'CLEAR' && !isRecentlyAdvised(a)
        ).length,
        advisedRecentlyCount: allAssessments.filter(
          (a) => a.severity !== 'CLEAR' && isRecentlyAdvised(a)
        ).length,
        ...(() => {
          const plans = this.listAdvisingPlans({
            actorRole: params.actorRole,
            linkedStudentId: params.linkedStudentId,
            isInScope: params.isInScope,
          });
          const reqs = this.listAdvisingMeetingRequests({
            actorRole: params.actorRole,
            linkedStudentId: params.linkedStudentId,
            isInScope: params.isInScope,
          });
          return {
            openPlansCount: plans.filter((p) => p.status === 'OPEN').length,
            acknowledgedPlansCount: plans.filter((p) => p.status === 'ACKNOWLEDGED').length,
            escalatedPlansCount: plans.filter((p) => p.status === 'ESCALATED').length,
            overdueFollowUpCount: plans.filter((p) => p.isOverdue).length,
            pendingMeetingRequestsCount: reqs.filter((r) => r.status === 'PENDING').length,
          };
        })(),
      },
      assessments: filtered,
      recentDispatches: scopedDispatches,
      advisingPlans: this.listAdvisingPlans({
        actorRole: params.actorRole,
        linkedStudentId: params.linkedStudentId,
        isInScope: params.isInScope,
      }),
      urgentMeetingRequests: this.listAdvisingMeetingRequests({
        actorRole: params.actorRole,
        linkedStudentId: params.linkedStudentId,
        isInScope: params.isInScope,
      }),
    };
  }

  async issueWarning(params: {
    studentId: string;
    decreeRef: string;
    reason: string;
    autoDismissOnMax?: boolean;
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: WarningsScopeContext) => boolean;
    ipAddress?: string;
  }) {
    const cleanDecree = params.decreeRef.trim();
    const cleanReason = params.reason.trim();
    if (cleanDecree.length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يشترط إدخال رقم قرار / محضر إصدار الإنذار الأكاديمي (3 أحرف فأكثر).',
        'An official warning decree/decision reference (3+ chars) is required.'
      );
    }
    if (cleanReason.length < 5) {
      throw new Decree501Error(
        400,
        'WARNING_REASON_REQUIRED',
        'يرجى توضيح السبب اللائحي للإنذار الأكاديمي (5 أحرف فأكثر).',
        'Please provide a clear academic warning justification (5+ chars).'
      );
    }

    const row = this.db
      .prepare(
        `SELECT s.id, s.registration_no, s.current_state, s.academic_warnings_count,
                u.email, u.phone_number, u.full_name_ar, u.full_name_en,
                p.department_id, d.college_id
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE s.id = ?`
      )
      .get(params.studentId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
    }

    if (
      !params.isInScope({
        studentId: String(row.id),
        departmentId: String(row.department_id),
        collegeId: String(row.college_id),
      })
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'انتهاك العزل الإداري: هذا الطالب خارج نطاق صلاحياتك.',
        'Hierarchical scope isolation: student is outside your assigned scope.'
      );
    }

    const prevState = String(row.current_state) as StudentLifecycleState;
    if ((TERMINAL_STUDENT_STATES as readonly string[]).includes(prevState)) {
      throw new Decree501Error(
        400,
        'TERMINAL_STUDENT_STATE',
        'لا يمكن توجيه إنذار أكاديمي لطالب في حالة نهائية (متخرج / مفصول / منسحب).',
        'Cannot issue an academic warning to a student in a terminal state.'
      );
    }

    const acadParams = getAcademicParameters(this.db);
    const prevWarnings = Number(row.academic_warnings_count ?? 0);
    const nextWarnings = prevWarnings + 1;
    const shouldDismiss =
      Boolean(params.autoDismissOnMax) && nextWarnings >= acadParams.maxAcademicWarnings;
    const nextState = shouldDismiss ? StudentLifecycleState.DISMISSED_ACADEMIC : prevState;
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE students
           SET academic_warnings_count = ?, current_state = ?
           WHERE id = ?`
        )
        .run(nextWarnings, nextState, params.studentId);

      if (shouldDismiss) {
        this.db
          .prepare(
            `INSERT INTO student_state_transitions (
               id, student_id, from_state, to_state, event_name,
               decree_ref, notes, actor_user_id, actor_role
             ) VALUES (?, ?, ?, ?, 'ACADEMIC_DISMISSAL_WARNINGS_CEILING', ?, ?, ?, ?)`
          )
          .run(
            `tr-${crypto.randomUUID()}`,
            params.studentId,
            prevState,
            StudentLifecycleState.DISMISSED_ACADEMIC,
            cleanDecree,
            cleanReason,
            params.actorUserId,
            params.actorRole
          );
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: shouldDismiss ? 'ISSUE_FINAL_WARNING_AND_DISMISS' : 'ISSUE_ACADEMIC_WARNING',
        entityType: 'Student',
        entityId: params.studentId,
        oldValues: { academicWarningsCount: prevWarnings, currentState: prevState },
        newValues: { academicWarningsCount: nextWarnings, currentState: nextState, reason: cleanReason },
        decreeRef: cleanDecree,
        ipAddress: params.ipAddress,
      });
    })();

    const ordinalAr =
      nextWarnings === 1 ? 'الأول' : nextWarnings === 2 ? 'الثاني' : nextWarnings === 3 ? 'الثالث (النهائي)' : `#${nextWarnings}`;
    const subject = `إنذار أكاديمي ${ordinalAr} (${nextWarnings}/${acadParams.maxAcademicWarnings}) — ${String(row.registration_no)}`;
    const messagePreview = shouldDismiss
      ? `تم توجيه الإنذار الأكاديمي (${nextWarnings}/${acadParams.maxAcademicWarnings}) وتنفيذ الفصل الأكاديمي وفق القرار رقم (${cleanDecree}). السبب: ${cleanReason}`
      : `تم تسجيل إنذار أكاديمي ${ordinalAr} (${nextWarnings}/${acadParams.maxAcademicWarnings}) بموجب القرار (${cleanDecree}). السبب: ${cleanReason}`;

    const notifSvc = new NotificationService(this.db);
    const ntf = await notifSvc.notifyCriticalLifecycleEvent({
      studentId: params.studentId,
      eventType: 'ACADEMIC_WARNING',
      customMessage: messagePreview,
      decreeRef: cleanDecree,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      ipAddress: params.ipAddress,
    });

    // Enrich subject cleanly on the inserted notification row
    this.db
      .prepare('UPDATE notification_logs SET subject = ? WHERE id = ?')
      .run(subject, ntf.logId);

    return {
      studentId: params.studentId,
      registrationNo: String(row.registration_no),
      previousWarnings: prevWarnings,
      academicWarningsCount: nextWarnings,
      maxAcademicWarnings: acadParams.maxAcademicWarnings,
      dismissedAcademically: shouldDismiss,
      notificationLogId: ntf.logId,
    };
  }

  waiveWarning(params: {
    studentId: string;
    decreeRef: string;
    reason: string;
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: WarningsScopeContext) => boolean;
    ipAddress?: string;
  }) {
    const cleanDecree = params.decreeRef.trim();
    const cleanReason = params.reason.trim();
    if (cleanDecree.length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يشترط إدخال رقم قرار رفع أو إلغاء الإنذار (3 أحرف فأكثر).',
        'An official waiver decree reference (3+ chars) is required.'
      );
    }
    if (cleanReason.length < 5) {
      throw new Decree501Error(
        400,
        'WAIVER_REASON_REQUIRED',
        'يرجى ذكر مبررات رفع الإنذار الأكاديمي (5 أحرف فأكثر).',
        'Please specify the reason for waiving the academic warning (5+ chars).'
      );
    }

    const row = this.db
      .prepare(
        `SELECT s.id, s.registration_no, s.academic_warnings_count,
                u.email, p.department_id, d.college_id
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE s.id = ?`
      )
      .get(params.studentId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
    }

    if (
      !params.isInScope({
        studentId: String(row.id),
        departmentId: String(row.department_id),
        collegeId: String(row.college_id),
      })
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'انتهاك العزل الإداري: هذا الطالب خارج نطاق صلاحياتك.',
        'Hierarchical scope isolation: student is outside your assigned scope.'
      );
    }

    const prevWarnings = Number(row.academic_warnings_count ?? 0);
    if (prevWarnings <= 0) {
      throw new Decree501Error(
        400,
        'NO_WARNINGS_TO_WAIVE',
        'لا توجد إنذارات أكاديمية نشطة في سجل هذا الطالب لرفعها.',
        'Student has 0 active academic warnings to waive.'
      );
    }

    const nextWarnings = prevWarnings - 1;
    const notifId = `ntf-${crypto.randomUUID()}`;

    this.db.transaction(() => {
      this.db
        .prepare('UPDATE students SET academic_warnings_count = ? WHERE id = ?')
        .run(nextWarnings, params.studentId);

      this.db
        .prepare(
          `INSERT INTO notification_logs (
             id, student_id, event_type, channel, subject,
             recipient_phone_masked, recipient_email_masked,
             message_preview, provider, status, triggered_by_user_id
           ) VALUES (?, ?, 'ACADEMIC_WARNING', 'IN_APP', ?, 'PORTAL_INBOX', ?, ?, 'portal_inbox', 'SENT', ?)`
        )
        .run(
          notifId,
          params.studentId,
          `تحديث حالة الإنذار الأكاديمي (${String(row.registration_no)}) — رصيد الإنذارات: ${nextWarnings}`,
          maskEmailAddress(row.email ? String(row.email) : null),
          `تم رفع إنذار أكاديمي واحد عن سجلكم بموجب القرار (${cleanDecree}). الرصيد الحالي للإنذارات: ${nextWarnings}. السبب: ${cleanReason}`,
          params.actorUserId
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'WAIVE_ACADEMIC_WARNING',
        entityType: 'Student',
        entityId: params.studentId,
        oldValues: { academicWarningsCount: prevWarnings },
        newValues: { academicWarningsCount: nextWarnings, reason: cleanReason },
        decreeRef: cleanDecree,
        ipAddress: params.ipAddress,
      });
    })();

    return {
      studentId: params.studentId,
      registrationNo: String(row.registration_no),
      previousWarnings: prevWarnings,
      academicWarningsCount: nextWarnings,
    };
  }

  async runAutoScanAndDispatch(params: {
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: WarningsScopeContext) => boolean;
    ipAddress?: string;
  }) {
    const workspace = this.getWorkspace({
      actorRole: params.actorRole,
      isInScope: params.isInScope,
    });

    const atRisk = workspace.assessments.filter((a) => a.severity !== 'CLEAR');
    const recentCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const recentExistsStmt = this.db.prepare(
      `SELECT id FROM notification_logs
       WHERE student_id = ? AND event_type = ? AND created_at >= ?
       LIMIT 1`
    );

    const notifSvc = new NotificationService(this.db);
    let alertsDispatched = 0;
    let skippedDuplicates = 0;

    for (const stu of atRisk) {
      for (const trig of stu.triggers) {
        const mappedEvent =
          trig.code === 'ACADEMIC_LOAD_OVERLOAD'
            ? ('ACADEMIC_LOAD_OVERLOAD' as const)
            : trig.code === 'EXAM_BARRED_ABSENCE'
              ? ('ATTENDANCE_BARRED' as const)
              : trig.code === 'ABSENCE_EARLY_WARNING'
                ? ('ATTENDANCE_WARNING' as const)
                : ('ACADEMIC_WARNING' as const);

        const dup = recentExistsStmt.get(stu.studentId, mappedEvent, recentCutoff);
        if (dup) {
          skippedDuplicates += 1;
          continue;
        }

        await notifSvc.notifyCriticalLifecycleEvent({
          studentId: stu.studentId,
          eventType: mappedEvent,
          customMessage: `[محرك الإنذارات] ${trig.titleAr}: ${trig.detailAr}`,
          decreeRef: 'Decree-501-WarningsEngine',
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          ipAddress: params.ipAddress,
        });
        alertsDispatched += 1;
      }
    }

    writeAuditLog(this.db, {
      userId: params.actorUserId,
      roleUsed: params.actorRole,
      action: 'RUN_WARNINGS_ENGINE_SCAN',
      entityType: 'System',
      entityId: 'warnings-engine',
      oldValues: null,
      newValues: {
        scannedCount: workspace.summary.totalEvaluated,
        atRiskDetected: atRisk.length,
        alertsDispatched,
        skippedDuplicates,
      },
      decreeRef: 'Decree-501-WarningsEngine',
      ipAddress: params.ipAddress,
    });

    return {
      scannedCount: workspace.summary.totalEvaluated,
      atRiskDetected: atRisk.length,
      alertsDispatched,
      skippedDuplicates,
    };
  }

  async sendStudentAdvice(params: {
    studentId: string;
    subject?: string;
    adviceMessage: string;
    actionPlan?: string;
    followUpDueDate?: string;
    deliveryMode?: 'IN_PERSON' | 'ONLINE' | 'HYBRID';
    logAdvisingSession?: boolean;
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: WarningsScopeContext) => boolean;
    ipAddress?: string;
  }) {
    const cleanMessage = params.adviceMessage.trim();
    if (cleanMessage.length < 10) {
      throw new Decree501Error(
        400,
        'ADVICE_MESSAGE_REQUIRED',
        'يرجى كتابة رسالة النصح والإرشاد الأكاديمي (10 أحرف فأكثر).',
        'Please enter academic advising guidance message (10+ characters).'
      );
    }

    const row = this.db
      .prepare(
        `SELECT s.id, s.registration_no, s.current_state,
                u.full_name_ar, u.full_name_en,
                p.department_id, d.college_id
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE s.id = ?`
      )
      .get(params.studentId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
    }

    if (
      !params.isInScope({
        studentId: String(row.id),
        departmentId: String(row.department_id),
        collegeId: String(row.college_id),
      })
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'انتهاك العزل الإداري: هذا الطالب خارج نطاق صلاحياتك.',
        'Hierarchical scope isolation: student is outside your assigned scope.'
      );
    }

    const currentState = String(row.current_state) as StudentLifecycleState;
    if ((TERMINAL_STUDENT_STATES as readonly string[]).includes(currentState)) {
      throw new Decree501Error(
        400,
        'TERMINAL_STUDENT_STATE',
        'لا يمكن إرسال إرشاد أكاديمي لطالب في حالة نهائية مغلقة.',
        'Cannot send advising guidance to a student in a terminal state.'
      );
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const rawFollowUp = (params.followUpDueDate ?? '').trim();
    const followUpDueDate = /^\d{4}-\d{2}-\d{2}$/.test(rawFollowUp)
      ? rawFollowUp
      : new Date(Date.now() + ADVICE_RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);

    const deliveryMode =
      params.deliveryMode === 'ONLINE' || params.deliveryMode === 'HYBRID'
        ? params.deliveryMode
        : 'IN_PERSON';

    const cleanActionPlan = (params.actionPlan ?? '').trim();
    const cleanSubject =
      (params.subject ?? '').trim() ||
      `توجيه وإرشاد أكاديمي داعم — ${String(row.registration_no)}`;

    const combinedBody = [
      cleanMessage,
      cleanActionPlan ? `\nخطوات خطة التحسين المقترحة:\n${cleanActionPlan}` : '',
      `\nموعد المتابعة القادم: ${followUpDueDate}`,
    ]
      .filter(Boolean)
      .join('\n');

    const notifSvc = new NotificationService(this.db);
    const ntf = await notifSvc.notifyCriticalLifecycleEvent({
      studentId: params.studentId,
      eventType: 'ACADEMIC_ADVISING',
      customMessage: combinedBody,
      decreeRef: 'Academic-Advising-Plan',
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      ipAddress: params.ipAddress,
    });

    this.db
      .prepare('UPDATE notification_logs SET subject = ? WHERE id = ?')
      .run(cleanSubject, ntf.logId);

    let advisingMeetingId: string | null = null;
    if (params.logAdvisingSession) {
      const thesisRow = this.db
        .prepare('SELECT id FROM theses WHERE student_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(params.studentId) as { id: string } | undefined;
      const isResearchStage = [
        StudentLifecycleState.THESIS_PROPOSAL_PENDING,
        StudentLifecycleState.ACTIVE_RESEARCH,
        StudentLifecycleState.DEFENSE_SCHEDULED,
        StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
        StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
      ].includes(currentState);
      advisingMeetingId = `adv-${crypto.randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO advising_meeting_logs (
             id, student_id, thesis_id, advisor_user_id, session_type,
             delivery_mode, meeting_date, duration_minutes, next_compliance_due_date,
             compliance_outcome, topics_ar, topics_en, action_items_ar, action_items_en,
             decree_ref, created_by_user_id
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 30, ?, 'AT_RISK', ?, ?, ?, ?, 'Academic-Advising-Plan', ?)`
        )
        .run(
          advisingMeetingId,
          params.studentId,
          thesisRow?.id ?? null,
          params.actorUserId,
          isResearchStage ? 'THESIS_SUPERVISION' : 'COURSEWORK_ADVISING',
          deliveryMode,
          todayIso,
          followUpDueDate,
          cleanMessage.slice(0, 1200),
          cleanMessage.slice(0, 1200),
          cleanActionPlan ? cleanActionPlan.slice(0, 1200) : null,
          cleanActionPlan ? cleanActionPlan.slice(0, 1200) : null,
          params.actorUserId
        );
    }

    const planId = `plan-${crypto.randomUUID()}`;
    const stuWarnRow = this.db
      .prepare('SELECT academic_warnings_count FROM students WHERE id = ?')
      .get(params.studentId) as { academic_warnings_count?: number } | undefined;
    const planSeverity: WarningRiskSeverity =
      (stuWarnRow?.academic_warnings_count ?? 0) >= 2
        ? 'CRITICAL'
        : 'HIGH';

    this.db
      .prepare(
        `INSERT INTO advising_plans (
           id, student_id, notification_id, advising_meeting_id,
           advisor_user_id, advisor_role, subject, advice_message, action_plan,
           delivery_mode, follow_up_due_date, severity, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`
      )
      .run(
        planId,
        params.studentId,
        ntf.logId,
        advisingMeetingId,
        params.actorUserId,
        params.actorRole,
        cleanSubject,
        cleanMessage,
        cleanActionPlan || null,
        deliveryMode,
        followUpDueDate,
        planSeverity
      );

    writeAuditLog(this.db, {
      userId: params.actorUserId,
      roleUsed: params.actorRole,
      action: 'SEND_ACADEMIC_ADVICE',
      entityType: 'Student',
      entityId: params.studentId,
      oldValues: null,
      newValues: {
        planId,
        subject: cleanSubject,
        followUpDueDate,
        loggedAdvisingSession: Boolean(advisingMeetingId),
        advisingMeetingId,
        notificationId: ntf.logId,
      },
      decreeRef: 'Academic-Advising-Plan',
      ipAddress: params.ipAddress,
    });

    return {
      planId,
      studentId: params.studentId,
      registrationNo: String(row.registration_no),
      notificationId: ntf.logId,
      advisingMeetingId,
      followUpDueDate,
      provider: ntf.provider,
    };
  }

  listAdvisingPlans(params: {
    actorRole: RoleCode;
    linkedStudentId?: string | null;
    isInScope: (ctx: WarningsScopeContext) => boolean;
    studentId?: string;
  }): AdvisingPlanRecord[] {
    const todayIso = new Date().toISOString().slice(0, 10);
    const acadParams = getAcademicParameters(this.db);
    const maxWarnings = acadParams.maxAcademicWarnings ?? 3;

    const rows = (
      params.studentId
        ? this.db
            .prepare(
              `SELECT ap.*, s.registration_no, s.cumulative_gpa, s.academic_warnings_count,
                      su.full_name_ar as student_name_ar, su.full_name_en as student_name_en,
                      au.full_name_ar as advisor_name_ar, au.full_name_en as advisor_name_en,
                      p.name_ar as program_name_ar, p.name_en as program_name_en,
                      p.department_id, d.college_id
               FROM advising_plans ap
               JOIN students s ON s.id = ap.student_id
               JOIN users su ON su.id = s.user_id
               JOIN users au ON au.id = ap.advisor_user_id
               JOIN academic_programs p ON p.id = s.program_id
               JOIN departments d ON d.id = p.department_id
               WHERE ap.student_id = ?
               ORDER BY ap.created_at DESC
               LIMIT 100`
            )
            .all(params.studentId)
        : this.db
            .prepare(
              `SELECT ap.*, s.registration_no, s.cumulative_gpa, s.academic_warnings_count,
                      su.full_name_ar as student_name_ar, su.full_name_en as student_name_en,
                      au.full_name_ar as advisor_name_ar, au.full_name_en as advisor_name_en,
                      p.name_ar as program_name_ar, p.name_en as program_name_en,
                      p.department_id, d.college_id
               FROM advising_plans ap
               JOIN students s ON s.id = ap.student_id
               JOIN users su ON su.id = s.user_id
               JOIN users au ON au.id = ap.advisor_user_id
               JOIN academic_programs p ON p.id = s.program_id
               JOIN departments d ON d.id = p.department_id
               ORDER BY CASE WHEN ap.status = 'ESCALATED' THEN 0 WHEN ap.status = 'OPEN' THEN 1 WHEN ap.status = 'ACKNOWLEDGED' THEN 2 ELSE 3 END,
                        ap.follow_up_due_date ASC, ap.created_at DESC
               LIMIT 200`
            )
            .all()
    ) as Array<Record<string, unknown>>;

    return rows
      .filter((r) => {
        if (params.actorRole === RoleCode.GRADUATE_STUDENT) {
          return String(r.student_id) === params.linkedStudentId;
        }
        return params.isInScope({
          studentId: String(r.student_id),
          departmentId: String(r.department_id),
          collegeId: String(r.college_id),
        });
      })
      .map((r) => {
        const status = String(r.status) as AdvisingPlanStatus;
        const followUpDueDate = String(r.follow_up_due_date);
        const isOverdue =
          (status === 'OPEN' || status === 'ACKNOWLEDGED') && followUpDueDate < todayIso;
        return {
          id: String(r.id),
          studentId: String(r.student_id),
          registrationNo: String(r.registration_no),
          studentNameAr: String(r.student_name_ar),
          studentNameEn: String(r.student_name_en),
          programNameAr: String(r.program_name_ar),
          programNameEn: String(r.program_name_en),
          cumulativeGpa: Number(r.cumulative_gpa ?? 0),
          academicWarningsCount: Number(r.academic_warnings_count ?? 0),
          maxAcademicWarnings: maxWarnings,
          notificationId: r.notification_id ? String(r.notification_id) : null,
          advisingMeetingId: r.advising_meeting_id ? String(r.advising_meeting_id) : null,
          advisorUserId: String(r.advisor_user_id),
          advisorNameAr: String(r.advisor_name_ar),
          advisorNameEn: String(r.advisor_name_en),
          advisorRole: String(r.advisor_role),
          subject: String(r.subject),
          adviceMessage: String(r.advice_message),
          actionPlan: r.action_plan ? String(r.action_plan) : null,
          deliveryMode: String(r.delivery_mode) as 'IN_PERSON' | 'ONLINE' | 'HYBRID',
          followUpDueDate,
          severity: String(r.severity) as WarningRiskSeverity,
          status,
          isOverdue,
          studentAcknowledgedAt: r.student_acknowledged_at ? String(r.student_acknowledged_at) : null,
          studentReply: r.student_reply ? String(r.student_reply) : null,
          resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
          resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
          escalatedAt: r.escalated_at ? String(r.escalated_at) : null,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        };
      });
  }

  acknowledgeAdvisingPlan(params: {
    planId: string;
    studentId: string;
    studentReply?: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const plan = this.db
      .prepare('SELECT * FROM advising_plans WHERE id = ?')
      .get(params.planId) as Record<string, unknown> | undefined;

    if (!plan) {
      throw new Decree501Error(404, 'ADVISING_PLAN_NOT_FOUND', 'خطة النصح والإرشاد غير موجودة.', 'Advising plan not found.');
    }
    if (String(plan.student_id) !== params.studentId) {
      throw new Decree501Error(
        403,
        'STUDENT_ISOLATION',
        'يمكن للطالب صاحب الخطة فقط تأكيد الاستلام والرد.',
        'Only the owning student can acknowledge and reply to this advising plan.'
      );
    }

    const nowIso = new Date().toISOString();
    const cleanReply = (params.studentReply ?? '').trim().slice(0, 1200) || null;
    const prevStatus = String(plan.status);
    const nextStatus: AdvisingPlanStatus =
      prevStatus === 'RESOLVED' || prevStatus === 'ESCALATED'
        ? (prevStatus as AdvisingPlanStatus)
        : 'ACKNOWLEDGED';

    this.db
      .prepare(
        `UPDATE advising_plans
         SET student_acknowledged_at = COALESCE(student_acknowledged_at, ?),
             student_reply = COALESCE(?, student_reply),
             status = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(nowIso, cleanReply, nextStatus, params.planId);

    if (plan.advising_meeting_id) {
      this.db
        .prepare(
          `UPDATE advising_meeting_logs
           SET student_acknowledged_at = COALESCE(student_acknowledged_at, ?)
           WHERE id = ?`
        )
        .run(nowIso, String(plan.advising_meeting_id));
    }

    writeAuditLog(this.db, {
      userId: params.actorUserId,
      roleUsed: params.actorRole,
      action: 'STUDENT_ACKNOWLEDGE_ADVISING_PLAN',
      entityType: 'AdvisingPlan',
      entityId: params.planId,
      oldValues: { status: prevStatus },
      newValues: { status: nextStatus, hasReply: Boolean(cleanReply) },
      decreeRef: 'Academic-Advising-Plan',
      ipAddress: params.ipAddress,
    });

    return { ok: true, planId: params.planId, status: nextStatus, acknowledgedAt: nowIso };
  }

  resolveAdvisingPlan(params: {
    planId: string;
    resolutionNote?: string;
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: WarningsScopeContext) => boolean;
    ipAddress?: string;
  }) {
    const plan = this.db
      .prepare(
        `SELECT ap.*, p.department_id, d.college_id
         FROM advising_plans ap
         JOIN students s ON s.id = ap.student_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE ap.id = ?`
      )
      .get(params.planId) as Record<string, unknown> | undefined;

    if (!plan) {
      throw new Decree501Error(404, 'ADVISING_PLAN_NOT_FOUND', 'خطة النصح والإرشاد غير موجودة.', 'Advising plan not found.');
    }
    if (
      !params.isInScope({
        studentId: String(plan.student_id),
        departmentId: String(plan.department_id),
        collegeId: String(plan.college_id),
      })
    ) {
      throw new Decree501Error(403, 'SCOPE_ISOLATION_VIOLATION', 'الطالب خارج نطاق صلاحياتك.', 'Student is outside your assigned scope.');
    }

    const nowIso = new Date().toISOString();
    const note = (params.resolutionNote ?? '').trim().slice(0, 800) || null;
    this.db
      .prepare(
        `UPDATE advising_plans
         SET status = 'RESOLVED', resolved_at = ?, resolved_by_user_id = ?, resolution_note = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(nowIso, params.actorUserId, note, params.planId);

    writeAuditLog(this.db, {
      userId: params.actorUserId,
      roleUsed: params.actorRole,
      action: 'RESOLVE_ADVISING_PLAN',
      entityType: 'AdvisingPlan',
      entityId: params.planId,
      oldValues: { status: String(plan.status) },
      newValues: { status: 'RESOLVED', resolutionNote: note },
      decreeRef: 'Academic-Advising-Plan',
      ipAddress: params.ipAddress,
    });

    return { ok: true, planId: params.planId, status: 'RESOLVED' as AdvisingPlanStatus, resolvedAt: nowIso };
  }

  async escalateOverdueAdvisingPlans(params: {
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: WarningsScopeContext) => boolean;
    ipAddress?: string;
  }) {
    const todayIso = new Date().toISOString().slice(0, 10);
    const overdueRows = this.db
      .prepare(
        `SELECT ap.*, s.registration_no, p.department_id, d.college_id
         FROM advising_plans ap
         JOIN students s ON s.id = ap.student_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE ap.status IN ('OPEN', 'ACKNOWLEDGED') AND ap.follow_up_due_date < ?`
      )
      .all(todayIso) as Array<Record<string, unknown>>;

    const scopedOverdue = overdueRows.filter((r) =>
      params.isInScope({
        studentId: String(r.student_id),
        departmentId: String(r.department_id),
        collegeId: String(r.college_id),
      })
    );

    const nowIso = new Date().toISOString();
    const notifSvc = new NotificationService(this.db);
    let escalatedCount = 0;

    for (const row of scopedOverdue) {
      const planId = String(row.id);
      const studentId = String(row.student_id);
      const dueDate = String(row.follow_up_due_date);

      this.db
        .prepare(
          `UPDATE advising_plans
           SET status = 'ESCALATED', escalated_at = ?, updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(nowIso, planId);

      const msg = `تصعيد متابعة إرشادية متأخرة: تجاوز موعد مراجعة خطة النصح الأكاديمي المحدد بتاريخ (${dueDate}) دون إغلاقها. يرجى مراجعة رئيس القسم والمرشد الأكاديمي فوراً لتجنب الإجراءات اللائحية.`;
      const ntf = await notifSvc.notifyCriticalLifecycleEvent({
        studentId,
        eventType: 'ACADEMIC_ADVISING',
        customMessage: msg,
        decreeRef: 'Advising-Escalation',
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        ipAddress: params.ipAddress,
      });
      this.db
        .prepare('UPDATE notification_logs SET subject = ? WHERE id = ?')
        .run(`تصعيد متابعة إرشادية متأخرة — ${String(row.registration_no)}`, ntf.logId);

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'ESCALATE_OVERDUE_ADVISING_PLAN',
        entityType: 'AdvisingPlan',
        entityId: planId,
        oldValues: { status: String(row.status), followUpDueDate: dueDate },
        newValues: { status: 'ESCALATED', escalatedAt: nowIso },
        decreeRef: 'Advising-Escalation',
        ipAddress: params.ipAddress,
      });
      escalatedCount += 1;
    }

    return { escalatedCount };
  }

  listAdvisingMeetingRequests(params: {
    actorRole: RoleCode;
    linkedStudentId?: string | null;
    isInScope: (ctx: WarningsScopeContext) => boolean;
    studentId?: string;
  }): AdvisingMeetingRequestRecord[] {
    const rows = (
      params.studentId
        ? this.db
            .prepare(
              `SELECT r.*, s.registration_no,
                      su.full_name_ar as student_name_ar, su.full_name_en as student_name_en,
                      hu.full_name_ar as handled_by_name_ar, hu.full_name_en as handled_by_name_en,
                      p.name_ar as program_name_ar, p.name_en as program_name_en,
                      p.department_id, d.college_id
               FROM advising_meeting_requests r
               JOIN students s ON s.id = r.student_id
               JOIN users su ON su.id = s.user_id
               LEFT JOIN users hu ON hu.id = r.handled_by_user_id
               JOIN academic_programs p ON p.id = s.program_id
               JOIN departments d ON d.id = p.department_id
               WHERE r.student_id = ?
               ORDER BY r.created_at DESC
               LIMIT 50`
            )
            .all(params.studentId)
        : this.db
            .prepare(
              `SELECT r.*, s.registration_no,
                      su.full_name_ar as student_name_ar, su.full_name_en as student_name_en,
                      hu.full_name_ar as handled_by_name_ar, hu.full_name_en as handled_by_name_en,
                      p.name_ar as program_name_ar, p.name_en as program_name_en,
                      p.department_id, d.college_id
               FROM advising_meeting_requests r
               JOIN students s ON s.id = r.student_id
               JOIN users su ON su.id = s.user_id
               LEFT JOIN users hu ON hu.id = r.handled_by_user_id
               JOIN academic_programs p ON p.id = s.program_id
               JOIN departments d ON d.id = p.department_id
               ORDER BY CASE WHEN r.status = 'PENDING' THEN 0 WHEN r.status = 'SCHEDULED' THEN 1 ELSE 2 END,
                        r.created_at DESC
               LIMIT 100`
            )
            .all()
    ) as Array<Record<string, unknown>>;

    return rows
      .filter((r) => {
        if (params.actorRole === RoleCode.GRADUATE_STUDENT) {
          return String(r.student_id) === params.linkedStudentId;
        }
        return params.isInScope({
          studentId: String(r.student_id),
          departmentId: String(r.department_id),
          collegeId: String(r.college_id),
        });
      })
      .map((r) => ({
        id: String(r.id),
        studentId: String(r.student_id),
        registrationNo: String(r.registration_no),
        studentNameAr: String(r.student_name_ar),
        studentNameEn: String(r.student_name_en),
        programNameAr: String(r.program_name_ar),
        programNameEn: String(r.program_name_en),
        preferredMode: String(r.preferred_mode) as 'IN_PERSON' | 'ONLINE' | 'HYBRID',
        reasonText: String(r.reason_text),
        status: String(r.status) as 'PENDING' | 'SCHEDULED' | 'CLOSED',
        scheduledFor: r.scheduled_for ? String(r.scheduled_for) : null,
        advisorNotes: r.advisor_notes ? String(r.advisor_notes) : null,
        handledByNameAr: r.handled_by_name_ar ? String(r.handled_by_name_ar) : null,
        handledByNameEn: r.handled_by_name_en ? String(r.handled_by_name_en) : null,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));
  }

  createAdvisingMeetingRequest(params: {
    studentId: string;
    preferredMode?: 'IN_PERSON' | 'ONLINE' | 'HYBRID';
    reasonText: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const cleanReason = params.reasonText.trim();
    if (cleanReason.length < 8) {
      throw new Decree501Error(
        400,
        'REASON_REQUIRED',
        'يرجى توضيح سبب طلب الاجتماع الإرشادي العاجل (8 أحرف فأكثر).',
        'Please describe the reason for your urgent advising request (8+ chars).'
      );
    }
    const mode =
      params.preferredMode === 'ONLINE' || params.preferredMode === 'HYBRID'
        ? params.preferredMode
        : 'IN_PERSON';
    const id = `advreq-${crypto.randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO advising_meeting_requests (id, student_id, preferred_mode, reason_text, status)
         VALUES (?, ?, ?, ?, 'PENDING')`
      )
      .run(id, params.studentId, mode, cleanReason.slice(0, 1000));

    writeAuditLog(this.db, {
      userId: params.actorUserId,
      roleUsed: params.actorRole,
      action: 'CREATE_ADVISING_MEETING_REQUEST',
      entityType: 'AdvisingMeetingRequest',
      entityId: id,
      oldValues: null,
      newValues: { studentId: params.studentId, preferredMode: mode },
      decreeRef: 'Academic-Advising-Plan',
      ipAddress: params.ipAddress,
    });

    return { ok: true, id, status: 'PENDING' };
  }

  async respondAdvisingMeetingRequest(params: {
    requestId: string;
    status: 'SCHEDULED' | 'CLOSED';
    scheduledFor?: string;
    advisorNotes?: string;
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: WarningsScopeContext) => boolean;
    ipAddress?: string;
  }) {
    const row = this.db
      .prepare(
        `SELECT r.*, s.registration_no, p.department_id, d.college_id
         FROM advising_meeting_requests r
         JOIN students s ON s.id = r.student_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE r.id = ?`
      )
      .get(params.requestId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(404, 'REQUEST_NOT_FOUND', 'طلب الاجتماع غير موجود.', 'Meeting request not found.');
    }
    if (
      !params.isInScope({
        studentId: String(row.student_id),
        departmentId: String(row.department_id),
        collegeId: String(row.college_id),
      })
    ) {
      throw new Decree501Error(403, 'SCOPE_ISOLATION_VIOLATION', 'الطالب خارج نطاق صلاحياتك.', 'Student is outside your scope.');
    }

    const nextStatus = params.status === 'CLOSED' ? 'CLOSED' : 'SCHEDULED';
    const scheduledFor = (params.scheduledFor ?? '').trim() || null;
    const notes = (params.advisorNotes ?? '').trim().slice(0, 800) || null;

    this.db
      .prepare(
        `UPDATE advising_meeting_requests
         SET status = ?, scheduled_for = ?, advisor_notes = ?, handled_by_user_id = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(nextStatus, scheduledFor, notes, params.actorUserId, params.requestId);

    const notifSvc = new NotificationService(this.db);
    const message =
      nextStatus === 'SCHEDULED'
        ? `تمت الموافقة على طلب الاجتماع الإرشادي العاجل${scheduledFor ? ` وتحديد الموعد: ${scheduledFor}` : ''}.${notes ? `\nملاحظة المرشد: ${notes}` : ''}`
        : `تم إغلاق طلب الاجتماع الإرشادي العاجل.${notes ? `\nملاحظة المرشد: ${notes}` : ''}`;
    const ntf = await notifSvc.notifyCriticalLifecycleEvent({
      studentId: String(row.student_id),
      eventType: 'ACADEMIC_ADVISING',
      customMessage: message,
      decreeRef: 'Academic-Advising-Meeting',
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      ipAddress: params.ipAddress,
    });
    this.db
      .prepare('UPDATE notification_logs SET subject = ? WHERE id = ?')
      .run(
        nextStatus === 'SCHEDULED'
          ? `تأكيد موعد اجتماع إرشادي عاجل — ${String(row.registration_no)}`
          : `تحديث طلب الاجتماع الإرشادي — ${String(row.registration_no)}`,
        ntf.logId
      );

    writeAuditLog(this.db, {
      userId: params.actorUserId,
      roleUsed: params.actorRole,
      action: 'RESPOND_ADVISING_MEETING_REQUEST',
      entityType: 'AdvisingMeetingRequest',
      entityId: params.requestId,
      oldValues: { status: String(row.status) },
      newValues: { status: nextStatus, scheduledFor, notes },
      decreeRef: 'Academic-Advising-Meeting',
      ipAddress: params.ipAddress,
    });

    return { ok: true, id: params.requestId, status: nextStatus, scheduledFor };
  }

  getExecutiveKpiSummary(params: {
    actorRole: RoleCode;
    isInScope: (ctx: WarningsScopeContext) => boolean;
  }): ExecutiveKpiSummaryResponse {
    const workspace = this.getWorkspace({
      actorRole: params.actorRole,
      isInScope: params.isInScope,
      severity: 'ALL',
    });

    const programRows = this.db
      .prepare(
        `SELECT p.id, p.code, p.name_ar, p.name_en, p.department_id, d.college_id
         FROM academic_programs p
         JOIN departments d ON d.id = p.department_id
         WHERE p.is_active = 1
         ORDER BY p.code ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const financeByProgram = new Map<string, { billed: number; collected: number }>();
    const finRows = this.db
      .prepare(
        `SELECT s.program_id,
                ROUND(COALESCE(SUM(CASE WHEN e.direction = 'DEBIT' THEN e.amount ELSE 0 END), 0), 2) as billed,
                ROUND(COALESCE(SUM(CASE WHEN e.direction = 'CREDIT' THEN e.amount ELSE 0 END), 0), 2) as collected
         FROM tuition_ledger_entries e
         JOIN students s ON s.id = e.student_id
         GROUP BY s.program_id`
      )
      .all() as Array<{ program_id: string; billed: number; collected: number }>;
    for (const f of finRows) {
      financeByProgram.set(f.program_id, {
        billed: Number(f.billed ?? 0),
        collected: Number(f.collected ?? 0),
      });
    }

    const plans = workspace.advisingPlans ?? [];
    const reqs = workspace.urgentMeetingRequests ?? [];
    const pendingReissuesRow = this.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM document_reissue_requests WHERE status IN ('PENDING_FINANCE', 'PAID_AWAITING_ISSUE')`
      )
      .get() as { cnt?: number } | undefined;

    const programs: ExecutiveKpiProgramBreakdown[] = programRows
      .filter((p) =>
        params.isInScope({
          departmentId: String(p.department_id),
          collegeId: String(p.college_id),
        })
      )
      .map((p) => {
        const pid = String(p.id);
        const studentsInProg = workspace.assessments.filter((a) => a.programId === pid);
        const avgGpa =
          studentsInProg.length > 0
            ? Number(
                (
                  studentsInProg.reduce((sum, s) => sum + s.cumulativeGpa, 0) /
                  studentsInProg.length
                ).toFixed(2)
              )
            : 0;
        const atRisk = studentsInProg.filter((s) => s.severity !== 'CLEAR').length;
        const escCount = plans.filter(
          (pl) =>
            pl.status === 'ESCALATED' &&
            studentsInProg.some((s) => s.studentId === pl.studentId)
        ).length;
        const fin = financeByProgram.get(pid) ?? { billed: 0, collected: 0 };
        const outstanding = Math.max(0, Number((fin.billed - fin.collected).toFixed(2)));
        const rate = fin.billed > 0 ? Number(((fin.collected / fin.billed) * 100).toFixed(1)) : 0;

        return {
          programId: pid,
          programCode: String(p.code),
          programNameAr: String(p.name_ar),
          programNameEn: String(p.name_en),
          activeStudentsCount: studentsInProg.length,
          averageGpa: avgGpa,
          atRiskCount: atRisk,
          escalatedPlansCount: escCount,
          tuitionBilled: fin.billed,
          tuitionCollected: fin.collected,
          tuitionOutstanding: outstanding,
          collectionRatePct: rate,
        };
      });

    const totalBilled = Number(programs.reduce((s, p) => s + p.tuitionBilled, 0).toFixed(2));
    const totalCollected = Number(programs.reduce((s, p) => s + p.tuitionCollected, 0).toFixed(2));
    const totalOutstanding = Math.max(0, Number((totalBilled - totalCollected).toFixed(2)));
    const avgOverallGpa =
      workspace.assessments.length > 0
        ? Number(
            (
              workspace.assessments.reduce((s, a) => s + a.cumulativeGpa, 0) /
              workspace.assessments.length
            ).toFixed(2)
          )
        : 0;

    return {
      generatedAt: new Date().toISOString(),
      totals: {
        activeStudentsCount: workspace.assessments.length,
        averageGpa: avgOverallGpa,
        atRiskCount: workspace.summary.atRiskCount,
        openPlansCount: plans.filter((p) => p.status === 'OPEN').length,
        acknowledgedPlansCount: plans.filter((p) => p.status === 'ACKNOWLEDGED').length,
        resolvedPlansCount: plans.filter((p) => p.status === 'RESOLVED').length,
        escalatedPlansCount: plans.filter((p) => p.status === 'ESCALATED').length,
        overdueFollowUpCount: plans.filter((p) => p.isOverdue).length,
        pendingMeetingRequestsCount: reqs.filter((r) => r.status === 'PENDING').length,
        tuitionBilled: totalBilled,
        tuitionCollected: totalCollected,
        tuitionOutstanding: totalOutstanding,
        collectionRatePct:
          totalBilled > 0 ? Number(((totalCollected / totalBilled) * 100).toFixed(1)) : 0,
        pendingReissuesCount: Number(pendingReissuesRow?.cnt ?? 0),
      },
      programs,
    };
  }

  async sendBatchAtRiskAdvice(params: {
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: WarningsScopeContext) => boolean;
    ipAddress?: string;
    onlyHighAndCritical?: boolean;
  }) {
    const workspace = this.getWorkspace({
      actorRole: params.actorRole,
      isInScope: params.isInScope,
      severity: 'NEEDS_ADVICE',
    });

    const targets = workspace.assessments.filter((a) =>
      params.onlyHighAndCritical
        ? a.severity === 'CRITICAL' || a.severity === 'HIGH'
        : a.severity !== 'CLEAR'
    );

    let sentCount = 0;
    const skippedCount = Math.max(0, workspace.summary.atRiskCount - targets.length);

    for (const stu of targets) {
      const suggestions = stu.adviceSuggestions ?? buildAdviceSuggestions(stu.triggers);
      if (suggestions.length === 0) continue;

      const introAr = `عزيزي/عزيزتي ${stu.fullNameAr}، نهدف من هذه الرسالة إلى دعمك الأكاديمي وتقديم إرشادات عملية تساعدك على تجاوز التحديات الحالية والارتقاء بمستواك الدراسي:`;
      const bodyAr = [
        introAr,
        ...suggestions.map((s, idx) => `${idx + 1}. ${s.titleAr} (${s.articleRef}): ${s.messageAr}`),
      ].join('\n\n');
      const actionPlanAr =
        'يرجى مراجعة المرشد الأكاديمي أو منسق القسم خلال أسبوع لمتابعة تنفيذ هذه التوصيات وتحديث خطتك الدراسية.';
      const followDays = stu.severity === 'CRITICAL' ? 14 : 21;
      const followUpDueDate = new Date(Date.now() + followDays * 86_400_000)
        .toISOString()
        .slice(0, 10);

      await this.sendStudentAdvice({
        studentId: stu.studentId,
        subject: `خطة نصح وإرشاد أكاديمي مخصصة — ${stu.registrationNo}`,
        adviceMessage: bodyAr,
        actionPlan: actionPlanAr,
        followUpDueDate,
        deliveryMode: 'IN_PERSON',
        logAdvisingSession: false,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        isInScope: params.isInScope,
        ipAddress: params.ipAddress,
      });
      sentCount += 1;
    }

    writeAuditLog(this.db, {
      userId: params.actorUserId,
      roleUsed: params.actorRole,
      action: 'SEND_BATCH_ACADEMIC_ADVICE',
      entityType: 'System',
      entityId: 'warnings-engine',
      oldValues: null,
      newValues: {
        sentCount,
        skippedCount,
        onlyHighAndCritical: Boolean(params.onlyHighAndCritical),
      },
      decreeRef: 'Academic-Advising-Plan',
      ipAddress: params.ipAddress,
    });

    return {
      sentCount,
      skippedCount,
    };
  }
}
