import { RoleCode, ScopeLevel } from '../../src/types/sis';
import {
  checkRbacAndScope,
  loadActorForUser,
  resolveEffectiveScopeTarget,
  validatePermissionCombinationSoD,
  validateRoleCombinationSoD,
  validateUserOverrideCompatibility,
} from '../auth';
import { createDatabase } from '../db';
import { Decree501Error, Decree501RulesService } from './decree501.service';
import { DocumentReissueService } from './document-reissue.service';
import { FacultyManagementService } from './faculty-management.service';
import { GradeWorkflowService } from './grades.service';
import { StudentLifecycleService } from './lifecycle.service';
import { ThesisResearchService } from './thesis.service';

export interface ComplianceTestResult {
  id: string;
  suite: 'DECREE_501_RULES' | 'RBAC_LIFECYCLE_SECURITY';
  titleAr: string;
  titleEn: string;
  passed: boolean;
  details: string;
}

export function runDecree501ComplianceSuite(): ComplianceTestResult[] {
  const db = createDatabase(':memory:');
  const rules = new Decree501RulesService(db);
  const grades = new GradeWorkflowService(db);
  const lifecycle = new StudentLifecycleService(db);

  const results: ComplianceTestResult[] = [];

  // Test 1: Remedial course (95%) excluded from cumulativeGpa & earnedCredits while core (70%) sets GPA = 70.00
  try {
    db.prepare(
      `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en)
       VALUES ('u-test-1', 't1@alrifaq.edu.ly', '99001', 'طالب اختبار 1', 'Test Student 1', 'طالب', 'Student')`
    ).run();
    db.prepare(
      `INSERT INTO students (id, registration_no, user_id, program_id, current_state, enrolled_term)
       VALUES ('s-test-1', 'TEST-001', 'u-test-1', 'prog-msc-cs', 'ACTIVE_COURSEWORK', '2026')`
    ).run();

    const rem = rules.registerCourse({
      studentId: 's-test-1',
      courseId: 'crs-cs500',
      termCode: '2026',
      isRetakeForImprovement: false,
      actorUserId: 'usr-registrar',
      actorRole: RoleCode.GRAD_REGISTRAR,
    });
    rules.evaluateAndSaveGrade({
      enrollmentId: rem.enrollmentId,
      midtermScore: 20,
      researchActivity: 20,
      finalExamScore: 55,
      absencePercentage: 0,
      hasApprovedExcuse: false,
      actorUserId: 'usr-instructor-cs',
      actorRole: RoleCode.COURSE_INSTRUCTOR,
    });
    grades.submitByInstructor(rem.gradeId, 'usr-instructor-cs', RoleCode.COURSE_INSTRUCTOR);
    grades.approveByDepartment(rem.gradeId, 'usr-dept-head-cs', RoleCode.HEAD_OF_DEPARTMENT);
    grades.lockByCollegeDean(rem.gradeId, 'DEC-TEST-1', 'usr-dean-eng', RoleCode.COLLEGE_DEAN_GRAD_CHAIR);

    const core = rules.registerCourse({
      studentId: 's-test-1',
      courseId: 'crs-cs601',
      termCode: '2026',
      isRetakeForImprovement: false,
      actorUserId: 'usr-registrar',
      actorRole: RoleCode.GRAD_REGISTRAR,
    });
    rules.evaluateAndSaveGrade({
      enrollmentId: core.enrollmentId,
      midtermScore: 14,
      researchActivity: 14,
      finalExamScore: 42,
      absencePercentage: 0,
      hasApprovedExcuse: false,
      actorUserId: 'usr-instructor-cs',
      actorRole: RoleCode.COURSE_INSTRUCTOR,
    });
    grades.submitByInstructor(core.gradeId, 'usr-instructor-cs', RoleCode.COURSE_INSTRUCTOR);
    grades.approveByDepartment(core.gradeId, 'usr-dept-head-cs', RoleCode.HEAD_OF_DEPARTMENT);
    const gpaRes = grades.lockByCollegeDean(
      core.gradeId,
      'DEC-TEST-2',
      'usr-dean-eng',
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR
    );

    const passed = gpaRes.cumulativeGpa === 70.0 && gpaRes.earnedCredits === 3;
    results.push({
      id: 'D501-T1',
      suite: 'DECREE_501_RULES',
      titleAr: 'استبعاد المقرر الاستدراكي (95%) من المعدل والوحدات واحتساب الأساسي (70%)',
      titleEn: 'Exclude 95% Remedial Course from GPA/Credits; Core 70% sets GPA=70.00',
      passed,
      details: `GPA=${gpaRes.cumulativeGpa}, EarnedCredits=${gpaRes.earnedCredits}`,
    });
  } catch (err) {
    results.push({
      id: 'D501-T1',
      suite: 'DECREE_501_RULES',
      titleAr: 'استبعاد المقرر الاستدراكي من المعدل',
      titleEn: 'Remedial exclusion from GPA',
      passed: false,
      details: String(err),
    });
  }

  // Test 2: 26.5% absence without excuse -> barred, finalExamScore=0, failed
  try {
    const absEnr = rules.registerCourse({
      studentId: 's-test-1',
      courseId: 'crs-cs602',
      termCode: '2026',
      isRetakeForImprovement: false,
      actorUserId: 'usr-registrar',
      actorRole: RoleCode.GRAD_REGISTRAR,
    });
    const evalRes = rules.evaluateAndSaveGrade({
      enrollmentId: absEnr.enrollmentId,
      midtermScore: 18,
      researchActivity: 18,
      finalExamScore: 50,
      absencePercentage: 26.5,
      hasApprovedExcuse: false,
      actorUserId: 'usr-instructor-cs',
      actorRole: RoleCode.COURSE_INSTRUCTOR,
    });
    const passed =
      evalRes.isBarredFromExam === true &&
      evalRes.finalExamScore === 0 &&
      evalRes.totalScore === 0 &&
      evalRes.isPassed === false;
    results.push({
      id: 'D501-T2',
      suite: 'DECREE_501_RULES',
      titleAr: 'الحرمان التلقائي وتصفير النهائي عند تجاوز 25% غياب (26.5%) بدون عذر',
      titleEn: 'Auto-bar & zero final exam at 26.5% unexcused absence',
      passed,
      details: `isBarred=${evalRes.isBarredFromExam}, final=${evalRes.finalExamScore}, passed=${evalRes.isPassed}`,
    });
  } catch (err) {
    results.push({
      id: 'D501-T2',
      suite: 'DECREE_501_RULES',
      titleAr: 'الحرمان التلقائي بسبب الغياب',
      titleEn: 'Absence barring rule',
      passed: false,
      details: String(err),
    });
  }

  // Test 3: Retake cap (9 credits) and >= 75% retake prohibition
  try {
    let blockedAbove75 = false;
    try {
      // stu-tareq already has LOCKED 78% in crs-cs602
      rules.validateCourseRetake('stu-tareq', 'crs-cs602', true);
    } catch (e) {
      if (e instanceof Decree501Error && e.code === 'RETAKE_FORBIDDEN_ABOVE_75') {
        blockedAbove75 = true;
      }
    }

    let blockedOver9Cap = false;
    db.prepare('UPDATE students SET retaken_credits_used = 9 WHERE id = ?').run('stu-tareq');
    try {
      // stu-tareq has LOCKED 70% in crs-cs601, but retakenCreditsUsed is already 9
      rules.validateCourseRetake('stu-tareq', 'crs-cs601', true);
    } catch (e) {
      if (e instanceof Decree501Error && e.code === 'RETAKE_CAP_EXCEEDED') {
        blockedOver9Cap = true;
      }
    }

    results.push({
      id: 'D501-T3',
      suite: 'DECREE_501_RULES',
      titleAr: 'منع إعادة مقرر بدرجة ≥ 75% (78%) ومنع تجاوز سقف الـ 9 وحدات معادة',
      titleEn: 'Block retake >= 75% and reject 4th retake exceeding 9-credit cap',
      passed: blockedAbove75 && blockedOver9Cap,
      details: `blockedAbove75=${blockedAbove75}, blockedOver9Cap=${blockedOver9Cap}`,
    });
  } catch (err) {
    results.push({
      id: 'D501-T3',
      suite: 'DECREE_501_RULES',
      titleAr: 'ضوابط الإعادة وسقف 9 وحدات',
      titleEn: 'Retake cap & 75% limit',
      passed: false,
      details: String(err),
    });
  }

  // Test 4: Multi-tier locking blocks instructor mutation (423), while Objective Review updates, re-locks & writes diff to AuditLog
  try {
    let blockedLockedEdit = false;
    try {
      rules.evaluateAndSaveGrade({
        enrollmentId: 'enr-t-2', // grd-t-2 is LOCKED_BY_COLLEGE
        midtermScore: 20,
        researchActivity: 20,
        finalExamScore: 55,
        absencePercentage: 0,
        hasApprovedExcuse: false,
        actorUserId: 'usr-instructor-cs',
        actorRole: RoleCode.COURSE_INSTRUCTOR,
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 423) {
        blockedLockedEdit = true;
      }
    }

    grades.openObjectiveReview(
      'grd-t-2',
      'REV-REQ-2026-09',
      'usr-dean-eng',
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR
    );
    const reviewRes = grades.commitObjectiveReviewDecision({
      gradeId: 'grd-t-2',
      newFinalExamScore: 48, // 14 + 14 + 48 = 76
      committeeReportRef: 'COMM-REP-2026-14',
      actorUserId: 'usr-review-comm',
      actorRole: RoleCode.GRADE_REVIEW_COMMITTEE,
    });

    const auditEntry = db
      .prepare(
        `SELECT old_values, new_values, decree_ref FROM audit_logs
         WHERE entity_id = 'grd-t-2' AND action = 'COMMIT_OBJECTIVE_REVIEW_DECISION'`
      )
      .get() as { old_values: string; new_values: string; decree_ref: string } | undefined;

    const passed =
      blockedLockedEdit &&
      reviewRes.totalScore === 76 &&
      reviewRes.status === 'LOCKED_BY_COLLEGE' &&
      Boolean(auditEntry && auditEntry.decree_ref === 'COMM-REP-2026-14');

    results.push({
      id: 'D501-T4',
      suite: 'DECREE_501_RULES',
      titleAr: 'قفل الدرجة بـ 423 مع مسار المراجعة الموضوعية وتوثيق الفروقات في AuditLog',
      titleEn: '423 Lock enforcement + Objective Review re-lock with AuditLog diff',
      passed,
      details: `blocked423=${blockedLockedEdit}, updatedTotal=${reviewRes.totalScore}, ref=${auditEntry?.decree_ref}`,
    });
  } catch (err) {
    results.push({
      id: 'D501-T4',
      suite: 'DECREE_501_RULES',
      titleAr: 'القفل والمراجعة الموضوعية',
      titleEn: 'Locking & Objective Review',
      passed: false,
      details: String(err),
    });
  }

  // Test 5 (RBAC): Horizontal isolation — Dept A coordinator blocked from Dept B (403)
  try {
    const coordA = loadActorForUser(db, 'usr-dept-head-cs', RoleCode.HEAD_OF_DEPARTMENT)!;
    const scopeCheck = checkRbacAndScope(
      coordA,
      'POST',
      [RoleCode.HEAD_OF_DEPARTMENT],
      { level: ScopeLevel.DEPARTMENT, targetId: 'dept-ba' }
    );
    const passed = !scopeCheck.allowed && scopeCheck.status === 403;
    results.push({
      id: 'SEC-T1',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'العزل الأفقي: منع منسق القسم (أ) من اعتماد أو تعديل سجلات القسم (ب) بـ 403',
      titleEn: 'Horizontal Isolation: Dept A Coordinator gets 403 on Dept B',
      passed,
      details: scopeCheck.allowed ? 'Unexpectedly allowed' : `${scopeCheck.status} ${scopeCheck.code}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T1',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'العزل الأفقي بين الأقسام',
      titleEn: 'Horizontal Dept Isolation',
      passed: false,
      details: String(err),
    });
  }

  // Test 6 (RBAC): Expired temporary committee member blocked with 403
  try {
    const expiredMember = loadActorForUser(db, 'usr-defense-expired', RoleCode.DEFENSE_COMMITTEE)!;
    const expCheck = checkRbacAndScope(expiredMember, 'POST', [RoleCode.DEFENSE_COMMITTEE]);
    const passed = !expCheck.allowed && expCheck.status === 403 && expCheck.code === 'TEMPORARY_ROLE_EXPIRED';
    results.push({
      id: 'SEC-T2',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'رفض عضو لجنة المناقشة منتهي الصلاحية (expiresAt < NOW) بـ 403 Forbidden',
      titleEn: 'Temporary Role Expiration: Expired DEFENSE_COMMITTEE blocked (403)',
      passed,
      details: expCheck.allowed ? 'Unexpectedly allowed' : `${expCheck.status} ${expCheck.code}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T2',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'انتهاء صلاحية اللجان المؤقتة',
      titleEn: 'Temporary Role Expiration',
      passed: false,
      details: String(err),
    });
  }

  // Test 7 (Lifecycle): Doctorate student without comprehensiveExamPassed blocked with 409 Conflict
  try {
    let blockedPhdGate = false;
    let status = 0;
    db.prepare(
      `INSERT OR IGNORE INTO academic_programs (
         id, department_id, code, name_ar, name_en, degree_track,
         required_credits, min_course_pass_grade, min_graduation_gpa,
         min_duration_months, max_duration_months, max_extension_months,
         max_suspension_terms, max_retake_credits_cap
       ) VALUES ('prog-sec-t3-phd', 'dept-cs', 'PHD-T3', 'دكتوراه اختبارية', 'Test Ph.D.', 'DOCTORATE', 18, 65, 70, 24, 48, 12, 2, 9)`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en)
       VALUES ('usr-sec-t3-phd', 'sect3.phd@alrifaq.edu.ly', '119900334455', 'طالب دكتوراه اختباري', 'Test Ph.D. Student', 'طالب دكتوراه', 'Ph.D. Student')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO students (
         id, registration_no, user_id, program_id, current_state,
         cumulative_gpa, earned_credits, comprehensive_exam_passed, enrolled_term
       ) VALUES ('stu-sec-t3-phd', 'T3-PHD-01', 'usr-sec-t3-phd', 'prog-sec-t3-phd', 'COMPREHENSIVE_EXAM_PENDING', 84.5, 18, 0, 'ربيع 2024')`
    ).run();
    try {
      lifecycle.transitionState({
        studentId: 'stu-sec-t3-phd', // DOCTORATE, COMPREHENSIVE_EXAM_PENDING, compPassed = 0
        eventName: 'ADVANCE_TO_THESIS_PROPOSAL',
        actorUserId: 'usr-dept-head-cs',
        actorRole: RoleCode.HEAD_OF_DEPARTMENT,
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 409 && e.code === 'COMPREHENSIVE_EXAM_REQUIRED') {
        blockedPhdGate = true;
        status = e.status;
      }
    }
    results.push({
      id: 'SEC-T3',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'بوابة الدكتوراه: منع تسجيل الأطروحة قبل اجتياز الامتحان الشامل (409 Conflict)',
      titleEn: 'Doctorate Gate: Comprehensive Exam required before Thesis Proposal (409)',
      passed: blockedPhdGate,
      details: `status=${status}, blockedPhdGate=${blockedPhdGate}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T3',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'بوابة الامتحان الشامل للدكتوراه',
      titleEn: 'Doctorate Comprehensive Exam Gate',
      passed: false,
      details: String(err),
    });
  }

  // Test 8 (Lifecycle): Terminal immutability — GRADUATED student rejects any transition with 423 Locked
  try {
    let blockedGraduated = false;
    let status = 0;
    try {
      lifecycle.transitionState({
        studentId: 'stu-fatima', // GRADUATED
        eventName: 'APPROVE_SUSPENSION',
        actorUserId: 'usr-dean-eng',
        actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 423 && e.code === 'TERMINAL_STATE_LOCKED') {
        blockedGraduated = true;
        status = e.status;
      }
    }
    results.push({
      id: 'SEC-T4',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'جمود الحالات النهائية: رفض أي تعديل على ملف طالب متخرج (GRADUATED) بـ 423 Locked',
      titleEn: 'Terminal Immutability: GRADUATED student rejects transitions (423 Locked)',
      passed: blockedGraduated,
      details: `status=${status}, blockedGraduated=${blockedGraduated}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T4',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'جمود الحالات النهائية',
      titleEn: 'Terminal State Immutability',
      passed: false,
      details: String(err),
    });
  }

  // Test 9 (Separation of Powers): Technical Admin & Finance Officer isolated from Grade/Financial cross-domain mutations + QA Read-Only
  try {
    const sysAdmin = loadActorForUser(db, 'usr-sysadmin', RoleCode.SYSTEM_ADMIN)!;
    const financeOff = loadActorForUser(db, 'usr-finance', RoleCode.FINANCE_OFFICER)!;
    const qaOff = loadActorForUser(db, 'usr-qa', RoleCode.QUALITY_ASSURANCE_OFFICER)!;

    const adminGradeAttempt = checkRbacAndScope(sysAdmin, 'POST', [RoleCode.COLLEGE_DEAN_GRAD_CHAIR]);
    const adminFinanceAttempt = checkRbacAndScope(sysAdmin, 'POST', [RoleCode.FINANCE_OFFICER]);
    const financeGradeAttempt = checkRbacAndScope(financeOff, 'POST', [RoleCode.HEAD_OF_DEPARTMENT]);
    const qaWriteAttempt = checkRbacAndScope(qaOff, 'POST', Object.values(RoleCode));

    const passed =
      !adminGradeAttempt.allowed &&
      adminGradeAttempt.status === 403 &&
      !adminFinanceAttempt.allowed &&
      adminFinanceAttempt.status === 403 &&
      !financeGradeAttempt.allowed &&
      financeGradeAttempt.status === 403 &&
      !qaWriteAttempt.allowed &&
      qaWriteAttempt.code === 'QA_READ_ONLY';

    results.push({
      id: 'SEC-T5',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'فصل السلطات: عزل مدير النظام عن الدرجات والمالية، وعزل المراقب المالي عن الأكاديمي، وتقييد الجودة بالقراءة (403)',
      titleEn: 'Separation of Powers: SYSTEM_ADMIN isolated from grades/finance; FINANCE isolated from academic; QA read-only (403)',
      passed,
      details: `adminGrade=403, adminFinance=403, financeGrade=403, qaWrite=${qaWriteAttempt.allowed ? 'ALLOW' : qaWriteAttempt.code}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T5',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'فصل السلطات التقنية والمالية والأكاديمية',
      titleEn: 'Separation of Powers Isolation',
      passed: false,
      details: String(err),
    });
  }

  // Test 10 (Maker-Checker SoD): Same user who submitted a grade cannot self-approve at Dept tier or self-lock at College tier
  try {
    const sodEnr = rules.registerCourse({
      studentId: 's-test-1',
      courseId: 'crs-cs603',
      termCode: '2026',
      isRetakeForImprovement: false,
      actorUserId: 'usr-registrar',
      actorRole: RoleCode.GRAD_REGISTRAR,
    });
    rules.evaluateAndSaveGrade({
      enrollmentId: sodEnr.enrollmentId,
      midtermScore: 16,
      researchActivity: 16,
      finalExamScore: 48,
      absencePercentage: 0,
      hasApprovedExcuse: false,
      actorUserId: 'usr-instructor-cs',
      actorRole: RoleCode.COURSE_INSTRUCTOR,
    });
    grades.submitByInstructor(sodEnr.gradeId, 'usr-instructor-cs', RoleCode.COURSE_INSTRUCTOR);

    let selfApproveBlocked = false;
    try {
      grades.approveByDepartment(sodEnr.gradeId, 'usr-instructor-cs', RoleCode.HEAD_OF_DEPARTMENT);
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 403 && e.code === 'SEGREGATION_OF_DUTIES_VIOLATION') {
        selfApproveBlocked = true;
      }
    }

    // Now have legitimate Dept Head approve, then test that Dept Head cannot self-lock at College tier
    grades.approveByDepartment(sodEnr.gradeId, 'usr-dept-head-cs', RoleCode.HEAD_OF_DEPARTMENT);
    let selfLockBlocked = false;
    try {
      grades.lockByCollegeDean(
        sodEnr.gradeId,
        'DEC-SOD-TEST',
        'usr-dept-head-cs',
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR
      );
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 403 && e.code === 'SEGREGATION_OF_DUTIES_VIOLATION') {
        selfLockBlocked = true;
      }
    }

    results.push({
      id: 'SEC-T6',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'فصل الصلاحيات (Maker-Checker): منع المصادقة الذاتية للدرجة في مستوى القسم أو الكلية (403 SoD)',
      titleEn: 'Maker-Checker SoD: Submitter blocked from dept approval & dept approver blocked from college lock (403)',
      passed: selfApproveBlocked && selfLockBlocked,
      details: `selfApproveBlocked=${selfApproveBlocked}, selfLockBlocked=${selfLockBlocked}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T6',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'فصل الصلاحيات (Maker-Checker)',
      titleEn: 'Maker-Checker Segregation of Duties',
      passed: false,
      details: String(err),
    });
  }

  // Test 11 (Strict Active-Role Isolation): Multi-role faculty acting as ACADEMIC_SUPERVISOR cannot invoke COURSE_INSTRUCTOR endpoints
  try {
    const dualAsSupervisor = loadActorForUser(db, 'usr-prof-dual', RoleCode.ACADEMIC_SUPERVISOR)!;
    const crossRoleAttempt = checkRbacAndScope(
      dualAsSupervisor,
      'POST',
      [RoleCode.COURSE_INSTRUCTOR],
      undefined,
      'GRADE_ENTRY_SUBMIT'
    );
    const sameRoleAllowed = checkRbacAndScope(
      dualAsSupervisor,
      'POST',
      [RoleCode.ACADEMIC_SUPERVISOR],
      undefined,
      'PERIODIC_REPORT_SUBMIT'
    );
    const passed =
      !crossRoleAttempt.allowed &&
      crossRoleAttempt.status === 403 &&
      crossRoleAttempt.code === 'FORBIDDEN_ROLE' &&
      sameRoleAllowed.allowed;

    results.push({
      id: 'SEC-T7',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'عزل الدور النشط: منع صاحب الأدوار المتعددة من استخدام صلاحيات دور ثانوي غير نشط (403 FORBIDDEN_ROLE)',
      titleEn: 'Strict Active-Role Isolation: Multi-role user blocked from non-active secondary role powers (403)',
      passed,
      details: `crossRole=${crossRoleAttempt.allowed ? 'ALLOW' : crossRoleAttempt.code}, activeAllowed=${sameRoleAllowed.allowed}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T7',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'عزل الدور النشط',
      titleEn: 'Strict Active-Role Isolation',
      passed: false,
      details: String(err),
    });
  }

  // Test 12 (Custom Role Inheritance & Read-Only Guardrail): baseRoleCode enforces hierarchical scope; is_read_only=1 blocks mutations
  try {
    db.prepare(
      `INSERT INTO roles (code, name_ar, name_en, category, is_system, is_read_only, base_role_code)
       VALUES ('CUSTOM_DEPT_DEPUTY', 'نائب رئيس القسم', 'Custom Dept Deputy', 'ACADEMIC', 0, 0, 'HEAD_OF_DEPARTMENT')`
    ).run();
    db.prepare(
      `INSERT INTO role_permissions (role_code, permission_code) VALUES ('CUSTOM_DEPT_DEPUTY', 'GRADE_DEPT_APPROVE')`
    ).run();
    db.prepare(
      `INSERT INTO user_roles (id, user_id, role_code, expires_at)
       VALUES ('ur-custom-deputy', 'usr-dept-head-cs', 'CUSTOM_DEPT_DEPUTY', NULL)`
    ).run();

    db.prepare(
      `INSERT INTO roles (code, name_ar, name_en, category, is_system, is_read_only, base_role_code)
       VALUES ('CUSTOM_EXTERNAL_AUDITOR', 'مدقق خارجي', 'Custom External Auditor', 'GOVERNANCE', 0, 1, NULL)`
    ).run();
    db.prepare(
      `INSERT INTO role_permissions (role_code, permission_code) VALUES ('CUSTOM_EXTERNAL_AUDITOR', 'AUDIT_COMPLIANCE_VIEW')`
    ).run();
    db.prepare(
      `INSERT INTO user_roles (id, user_id, role_code, expires_at)
       VALUES ('ur-custom-auditor', 'usr-qa', 'CUSTOM_EXTERNAL_AUDITOR', NULL)`
    ).run();

    const deputyActor = loadActorForUser(db, 'usr-dept-head-cs', 'CUSTOM_DEPT_DEPUTY' as RoleCode)!;
    const deptAScope = resolveEffectiveScopeTarget(deputyActor, { departmentId: 'dept-cs', collegeId: 'col-eng' });
    const deptBScope = resolveEffectiveScopeTarget(deputyActor, { departmentId: 'dept-ba', collegeId: 'col-bus' });
    const allowDeptA = checkRbacAndScope(
      deputyActor,
      'POST',
      [RoleCode.HEAD_OF_DEPARTMENT],
      deptAScope,
      'GRADE_DEPT_APPROVE'
    );
    const blockDeptB = checkRbacAndScope(
      deputyActor,
      'POST',
      [RoleCode.HEAD_OF_DEPARTMENT],
      deptBScope,
      'GRADE_DEPT_APPROVE'
    );

    const extAuditor = loadActorForUser(db, 'usr-qa', 'CUSTOM_EXTERNAL_AUDITOR' as RoleCode)!;
    const blockReadOnlyCustom = checkRbacAndScope(
      extAuditor,
      'POST',
      Object.values(RoleCode),
      undefined,
      'AUDIT_COMPLIANCE_VIEW'
    );

    const passed =
      allowDeptA.allowed &&
      !blockDeptB.allowed &&
      blockDeptB.status === 403 &&
      !blockReadOnlyCustom.allowed &&
      blockReadOnlyCustom.code === 'QA_READ_ONLY';

    results.push({
      id: 'SEC-T8',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'حوكمة الأدوار المخصصة: توريث العزل الأفقي من الدور المرجعي وإلزام القراءة فقط للأدوار الرقابية (403)',
      titleEn: 'Custom Roles: Inherited baseRoleCode horizontal scoping & custom read-only 403 enforcement',
      passed,
      details: `deptA=${allowDeptA.allowed}, deptB=${blockDeptB.allowed ? 'ALLOW' : blockDeptB.code}, customRo=${blockReadOnlyCustom.allowed ? 'ALLOW' : blockReadOnlyCustom.code}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T8',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'حوكمة الأدوار المخصصة',
      titleEn: 'Custom Role Governance',
      passed: false,
      details: String(err),
    });
  }

  // Test 13 (Expired Role Precedence Over ALLOW Override): Expired role stays 403 even if ALLOW override exists
  try {
    db.prepare(
      `INSERT INTO user_permission_overrides (id, user_id, permission_code, effect, granted_by_user_id, expires_at, notes)
       VALUES ('uov-expired-test', 'usr-defense-expired', 'DEFENSE_VERDICT_RECORD', 'ALLOW', 'usr-sysadmin', NULL, 'Compliance test')`
    ).run();
    const expActorWithOverride = loadActorForUser(db, 'usr-defense-expired', RoleCode.DEFENSE_COMMITTEE)!;
    const expOverrideCheck = checkRbacAndScope(
      expActorWithOverride,
      'POST',
      [RoleCode.DEFENSE_COMMITTEE],
      undefined,
      'DEFENSE_VERDICT_RECORD'
    );
    const passed =
      !expOverrideCheck.allowed &&
      expOverrideCheck.status === 403 &&
      expOverrideCheck.code === 'TEMPORARY_ROLE_EXPIRED';

    results.push({
      id: 'SEC-T9',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'أسبقية انتهاء الصلاحية: حظر الدور المنتهي (403) حتى مع وجود استثناء منح مباشر (ALLOW)',
      titleEn: 'Expiry Precedence: Expired active role remains 403 blocked even with explicit ALLOW override',
      passed,
      details: expOverrideCheck.allowed
        ? 'Unexpectedly allowed'
        : `${expOverrideCheck.status} ${expOverrideCheck.code}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T9',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'أسبقية انتهاء الصلاحية',
      titleEn: 'Expired Role Precedence',
      passed: false,
      details: String(err),
    });
  }

  // Test 14 (Permission DENY Override & Unassigned Active Role): DENY revokes role grant; unassigned role gets 403
  try {
    db.prepare(
      `INSERT INTO user_permission_overrides (id, user_id, permission_code, effect, granted_by_user_id, expires_at, notes)
       VALUES ('uov-deny-test', 'usr-instructor-cs', 'GRADE_ENTRY_SUBMIT', 'DENY', 'usr-sysadmin', NULL, 'Compliance deny test')`
    ).run();
    const deniedInstructor = loadActorForUser(db, 'usr-instructor-cs', RoleCode.COURSE_INSTRUCTOR)!;
    const denyCheck = checkRbacAndScope(
      deniedInstructor,
      'POST',
      [RoleCode.COURSE_INSTRUCTOR],
      undefined,
      'GRADE_ENTRY_SUBMIT'
    );
    const unassignedRoleActor = loadActorForUser(db, 'usr-instructor-cs', RoleCode.FINANCE_OFFICER)!;
    const unassignedCheck = checkRbacAndScope(
      unassignedRoleActor,
      'POST',
      [RoleCode.FINANCE_OFFICER],
      undefined,
      'FINANCE_HOLD_MANAGE'
    );

    const passed =
      !denyCheck.allowed &&
      denyCheck.status === 403 &&
      denyCheck.code === 'PERMISSION_REVOKED' &&
      !unassignedCheck.allowed &&
      unassignedCheck.status === 403 &&
      unassignedCheck.code === 'FORBIDDEN_ROLE';

    results.push({
      id: 'SEC-T10',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'سحب الصلاحية الاستثنائي (DENY) وحظر الأدوار غير المسندة للمستخدم بـ 403',
      titleEn: 'DENY Override & Assignment Check: Explicit DENY revokes permission and unassigned role blocked (403)',
      passed,
      details: `deny=${denyCheck.allowed ? 'ALLOW' : denyCheck.code}, unassigned=${unassignedCheck.allowed ? 'ALLOW' : unassignedCheck.code}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T10',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'سحب الصلاحية وحظر الأدوار غير المسندة',
      titleEn: 'DENY Override & Assignment Verification',
      passed: false,
      details: String(err),
    });
  }

  // Test 15 (SoD Matrices & Dual-Role Faculty Compatibility): Role, Permission & Override SoD enforcement
  try {
    const adminInstConflict = validateRoleCombinationSoD(db, [
      RoleCode.SYSTEM_ADMIN,
      RoleCode.COURSE_INSTRUCTOR,
    ]);
    const dualFacultyValid = validateRoleCombinationSoD(db, [
      RoleCode.COURSE_INSTRUCTOR,
      RoleCode.ACADEMIC_SUPERVISOR,
    ]);
    const gradeChainConflict = validatePermissionCombinationSoD([
      'GRADE_ENTRY_SUBMIT',
      'GRADE_DEPT_APPROVE',
    ]);
    const qaOverrideConflict = validateUserOverrideCompatibility(
      db,
      [RoleCode.QUALITY_ASSURANCE_OFFICER],
      [{ permissionCode: 'GRADE_DEPT_APPROVE', effect: 'ALLOW' }]
    );
    const adminOverrideConflict = validateUserOverrideCompatibility(
      db,
      [RoleCode.SYSTEM_ADMIN],
      [{ permissionCode: 'OFFICIAL_REPORT_ISSUE', effect: 'ALLOW' }]
    );

    const passed =
      !adminInstConflict.ok &&
      adminInstConflict.code === 'SOD_ROLE_CONFLICT' &&
      dualFacultyValid.ok &&
      !gradeChainConflict.ok &&
      gradeChainConflict.code === 'SOD_PERMISSION_CONFLICT' &&
      !qaOverrideConflict.ok &&
      qaOverrideConflict.code === 'SOD_OVERRIDE_CONFLICT' &&
      !adminOverrideConflict.ok &&
      adminOverrideConflict.code === 'SOD_OVERRIDE_CONFLICT';

    results.push({
      id: 'SEC-T11',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'مصفوفة الفصل بين المهام (SoD): حظر تداخل الأدوار والصلاحيات الحرجة مع إبقاء الازدواج التدريسي/الإشرافي سليماً',
      titleEn: 'SoD Matrices: Role, permission & override isolation enforced while Instructor+Supervisor remains valid',
      passed,
      details: `adminInst=${adminInstConflict.code || 'OK'}, dualFac=${dualFacultyValid.ok}, gradeChain=${gradeChainConflict.code || 'OK'}, qaOv=${qaOverrideConflict.code || 'OK'}, admOv=${adminOverrideConflict.code || 'OK'}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T11',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'مصفوفة الفصل بين المهام (SoD)',
      titleEn: 'SoD Matrix Verification',
      passed: false,
      details: String(err),
    });
  }

  // Test 16 (Non-bypassable allowedRoles): Explicit ALLOW override cannot elevate into another role's endpoint
  try {
    db.prepare(
      `INSERT INTO user_permission_overrides (id, user_id, permission_code, effect, granted_by_user_id, expires_at, notes)
       VALUES ('uov-fin-bypass-test', 'usr-finance', 'GRADE_COLLEGE_LOCK', 'ALLOW', 'usr-sysadmin', NULL, 'Bypass test')`
    ).run();
    const finActor = loadActorForUser(db, 'usr-finance', RoleCode.FINANCE_OFFICER)!;
    const roleCheck = checkRbacAndScope(
      finActor,
      'POST',
      [RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
      undefined,
      'GRADE_COLLEGE_LOCK'
    );
    const passed = !roleCheck.allowed && roleCheck.status === 403 && roleCheck.code === 'FORBIDDEN_ROLE';
    results.push({
      id: 'SEC-T12',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'عدم قابلية تجاوز الأدوار: استثناء (ALLOW) لا يمنح صلاحية دخول لمسار دور وظيفي آخر (403)',
      titleEn: 'Role Gate Integrity: Explicit ALLOW override cannot bypass allowedRoles restriction (403)',
      passed,
      details: roleCheck.allowed ? 'Unexpectedly allowed' : `${roleCheck.status} ${roleCheck.code}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T12',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'عدم قابلية تجاوز الأدوار',
      titleEn: 'Role Gate Integrity',
      passed: false,
      details: String(err),
    });
  }

  // Test 17 (Fail-Closed Auth): loadActorForUser returns null when user has zero assigned roles
  try {
    db.prepare(
      `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en)
       VALUES ('u-zero-roles', 'zeroroles@alrifaq.edu.ly', '999000111', 'حساب بلا أدوار', 'Zero Role User', 'غير محدد', 'Unassigned')`
    ).run();
    const zeroActor = loadActorForUser(db, 'u-zero-roles');
    const passed = zeroActor === null;
    results.push({
      id: 'SEC-T13',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'فشل الإغلاق الآمن للمصادقة: رفض تحميل أي حساب بلا أدوار مسندة (null بدلاً من دور افتراضي)',
      titleEn: 'Fail-Closed Auth: loadActorForUser returns null when user has zero assigned roles',
      passed,
      details: passed ? 'Returned null as required' : `Unexpected actor: ${zeroActor?.activeRole}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T13',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'فشل الإغلاق الآمن للمصادقة',
      titleEn: 'Fail-Closed Zero-Role Auth',
      passed: false,
      details: String(err),
    });
  }

  // Test 18 (Faculty Management SoD & Mandatory Committee Role Expiry)
  try {
    const facultySvc = new FacultyManagementService(db);
    const deptHeadActor = loadActorForUser(db, 'usr-dept-head-cs', RoleCode.HEAD_OF_DEPARTMENT)!;
    const sysAdminActor = loadActorForUser(db, 'usr-sysadmin', RoleCode.SYSTEM_ADMIN)!;
    const futureExpiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    let headCreateBlocked = false;
    try {
      facultySvc.createFacultyMember({
        actor: deptHeadActor,
        email: 'unauth.fac@alrifaq.edu.ly',
        nationalId: '11990001122',
        fullNameAr: 'د. اختبار غير مخول',
        fullNameEn: 'Dr. Unauthorized Test',
        academicRankAr: 'أستاذ مساعد',
        academicRankEn: 'Assistant Professor',
        facultyRoles: [RoleCode.COURSE_INSTRUCTOR],
        departmentIds: ['dept-cs'],
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 403 && e.code === 'SEPARATION_OF_POWERS_VIOLATION') {
        headCreateBlocked = true;
      }
    }

    let headStatusBlocked = false;
    try {
      facultySvc.setFacultyStatus({
        actor: deptHeadActor,
        userId: 'usr-instructor-cs',
        isActive: false,
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 403 && e.code === 'SEPARATION_OF_POWERS_VIOLATION') {
        headStatusBlocked = true;
      }
    }

    let adminCourseBlocked = false;
    try {
      facultySvc.assignFacultyCourses({
        actor: sysAdminActor,
        userId: 'usr-instructor-cs',
        courseIds: ['crs-cs601'],
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 403) {
        adminCourseBlocked = true;
      }
    }

    let missingExpiryRejected = false;
    try {
      facultySvc.createFacultyMember({
        actor: sysAdminActor,
        email: 'temp.committee@alrifaq.edu.ly',
        nationalId: '11990003344',
        fullNameAr: 'أ.د. عضو لجنة اختبار',
        fullNameEn: 'Prof. Temp Committee',
        academicRankAr: 'أستاذ',
        academicRankEn: 'Professor',
        facultyRoles: [RoleCode.DEFENSE_COMMITTEE],
        departmentIds: ['dept-cs'],
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 400 && e.code === 'COMMITTEE_EXPIRY_REQUIRED') {
        missingExpiryRejected = true;
      }
    }

    const createdWithExpiry = facultySvc.createFacultyMember({
      actor: sysAdminActor,
      email: 'temp.committee.ok@alrifaq.edu.ly',
      nationalId: '11990005566',
      fullNameAr: 'أ.د. عضو لجنة مؤقت',
      fullNameEn: 'Prof. Valid Committee',
      academicRankAr: 'أستاذ',
      academicRankEn: 'Professor',
      facultyRoles: [RoleCode.DEFENSE_COMMITTEE],
      roleExpirations: { [RoleCode.DEFENSE_COMMITTEE]: futureExpiry },
      departmentIds: ['dept-cs'],
    });

    const passed =
      headCreateBlocked &&
      headStatusBlocked &&
      adminCourseBlocked &&
      missingExpiryRejected &&
      Boolean(createdWithExpiry.facultyRoleExpirations?.[RoleCode.DEFENSE_COMMITTEE]);

    results.push({
      id: 'SEC-T14',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'فصل صلاحيات إدارة الكادر: حصر إنشاء/تعطيل الحسابات بمدير النظام، وتقييد إسناد المقررات بالقيادة، وإلزام انتهاء اللجان المؤقتة',
      titleEn: 'Faculty SoD: Account lifecycle restricted to System Admin, course assignment to Academic Leadership, & committee expiry enforced',
      passed,
      details: `headCreate=${headCreateBlocked}, headStatus=${headStatusBlocked}, adminCourse=${adminCourseBlocked}, reqExpiry=${missingExpiryRejected}, createdExpiry=${Boolean(createdWithExpiry.facultyRoleExpirations?.[RoleCode.DEFENSE_COMMITTEE])}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T14',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'فصل صلاحيات إدارة الكادر وتوقيت اللجان',
      titleEn: 'Faculty SoD & Committee Expiry',
      passed: false,
      details: String(err),
    });
  }

  // Test 19 (Post-Defense Authority Separation): Grad Director cannot record defense revisions; Major revisions certification restricted to Defense Committee
  try {
    const thesisSvc = new ThesisResearchService(db);

    db.prepare(
      `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en)
       VALUES ('u-rev-test', 'revtest@alrifaq.edu.ly', '998877661', 'طالب اختبار التعديلات', 'Revision Test Student', 'طالب', 'Student')`
    ).run();
    db.prepare(
      `INSERT INTO students (id, registration_no, user_id, program_id, current_state, enrolled_term)
       VALUES ('s-rev-test', 'REV-TEST-1', 'u-rev-test', 'prog-msc-cs', 'DEFENSE_SCHEDULED', '2026')`
    ).run();

    let gradDirRevisionBlocked = false;
    try {
      lifecycle.transitionState({
        studentId: 's-rev-test',
        eventName: 'RECORD_MINOR_REVISIONS',
        actorUserId: 'usr-graddir',
        actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        decreeRef: 'DEC-DIR-UNAUTH',
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 403 && e.code === 'ROLE_NOT_ALLOWED_FOR_TRANSITION') {
        gradDirRevisionBlocked = true;
      }
    }

    db.prepare(`UPDATE students SET current_state = 'DEFENSE_MAJOR_REVISIONS' WHERE id = 's-rev-test'`).run();
    db.prepare(
      `INSERT INTO theses (id, student_id, title_ar, title_en, verdict, defense_date)
       VALUES ('ths-rev-test', 's-rev-test', 'أطروحة اختبار تعديلات', 'Revision Test Thesis', 'RESUBMIT_MAJOR_REVISIONS', '2026-12-01')`
    ).run();

    let supMajorBlocked = false;
    try {
      thesisSvc.certifyRevisionsCompletion({
        thesisId: 'ths-rev-test',
        decreeRef: 'REV-SUP-BLOCK',
        actorUserId: 'usr-supervisor',
        actorRole: RoleCode.ACADEMIC_SUPERVISOR,
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 403 && e.code === 'MAJOR_REVISIONS_DEFENSE_ONLY') {
        supMajorBlocked = true;
      }
    }

    const defenseCert = thesisSvc.certifyRevisionsCompletion({
      thesisId: 'ths-rev-test',
      decreeRef: 'REV-DEF-2026-1',
      actorUserId: 'usr-defense-active',
      actorRole: RoleCode.DEFENSE_COMMITTEE,
    });

    const passed =
      gradDirRevisionBlocked &&
      supMajorBlocked &&
      Boolean(defenseCert.revisionsCompletedAt);

    results.push({
      id: 'SEC-T15',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'استقلالية قرارات المناقشة: منع المدير من تسجيل التعديلات وقصر اعتماد التعديلات الجوهرية على لجنة المناقشة والحكم',
      titleEn: 'Post-Defense Isolation: Grad Director blocked from defense revisions & Major Revisions certified strictly by Defense Committee',
      passed,
      details: `gradDirBlocked=${gradDirRevisionBlocked}, supMajorBlocked=${supMajorBlocked}, defenseCert=${Boolean(defenseCert.revisionsCompletedAt)}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T15',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'استقلالية قرارات ما بعد المناقشة',
      titleEn: 'Post-Defense Revision Authority Separation',
      passed: false,
      details: String(err),
    });
  }

  // Test 20 (Normalized Defense Committee COI & Identity Requirement)
  try {
    const thesisSvc = new ThesisResearchService(db);

    let normalizedCoiBlocked = false;
    try {
      thesisSvc.addDefenseCommitteeMember({
        thesisId: 'ths-omar',
        memberNameAr: 'د. المختار هونى',
        memberNameEn: 'Dr. Al-Mukhtar Huni',
        affiliationAr: 'جامعة خارجية',
        affiliationEn: 'External University',
        email: 'coi.check@external.edu.ly',
        roleLabel: 'EXTERNAL_EXAMINER',
        actorUserId: 'usr-dean-eng',
        actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 409 && e.code === 'DEFENSE_COMMITTEE_SUPERVISOR_CONFLICT') {
        normalizedCoiBlocked = true;
      }
    }

    let missingIdentityBlocked = false;
    try {
      thesisSvc.addDefenseCommitteeMember({
        thesisId: 'ths-omar',
        memberNameAr: 'أ.د. ممتحن خارجي جديد',
        memberNameEn: 'Prof. New External Examiner',
        affiliationAr: 'جامعة بنغازي',
        affiliationEn: 'University of Benghazi',
        roleLabel: 'EXTERNAL_EXAMINER',
        actorUserId: 'usr-dean-eng',
        actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 400 && e.code === 'COMMITTEE_IDENTITY_REQUIRED') {
        missingIdentityBlocked = true;
      }
    }

    const passed = normalizedCoiBlocked && missingIdentityBlocked;
    results.push({
      id: 'SEC-T16',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'ضبط تضارب المصالح بالأسماء العربية المطبّعة وإلزام البريد أو الحساب الموثق لعضو لجنة المناقشة',
      titleEn: 'Arbitration COI Guardrail: Normalized Arabic supervisor name caught (409) & committee identity required (400)',
      passed,
      details: `normalizedCoiBlocked=${normalizedCoiBlocked}, missingIdentityBlocked=${missingIdentityBlocked}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T16',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'فحص تضارب المصالح وإلزامية الهوية للجنة المناقشة',
      titleEn: 'Normalized Defense COI & Identity Guardrail',
      passed: false,
      details: String(err),
    });
  }

  // Test 21 (Financial Reissue Controls): Pre-assessed Fee Mismatch & Duplicate Receipt Rejection
  try {
    const reissueSvc = new DocumentReissueService(db);
    const regActor = loadActorForUser(db, 'usr-registrar', RoleCode.GRAD_REGISTRAR)!;
    const finActor = loadActorForUser(db, 'usr-finance', RoleCode.FINANCE_OFFICER)!;

    const req1 = reissueSvc.createRequest({
      actor: regActor,
      studentId: 'stu-fatima',
      reissueType: 'OFFICIAL_TRANSCRIPT',
      copyCount: 1,
      reason: 'Compliance test reissue 1',
    });
    reissueSvc.assessFee({
      actor: finActor,
      requestId: req1.id,
      feeAmount: 25,
      financeNotes: 'Assessed 25 LYD',
    });

    let feeMismatchBlocked = false;
    try {
      reissueSvc.recordPayment({
        actor: finActor,
        requestId: req1.id,
        receiptNo: 'REC-TEST-9901',
        feeAmount: 10,
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 409 && e.code === 'FEE_ASSESSMENT_MISMATCH') {
        feeMismatchBlocked = true;
      }
    }

    const paid1 = reissueSvc.recordPayment({
      actor: finActor,
      requestId: req1.id,
      receiptNo: 'REC-TEST-9901',
      feeAmount: 25,
    });

    const req2 = reissueSvc.createRequest({
      actor: regActor,
      studentId: 'stu-omar',
      reissueType: 'ENROLLMENT_CERTIFICATE',
      copyCount: 1,
      reason: 'Compliance test reissue 2',
    });

    let duplicateReceiptBlocked = false;
    try {
      reissueSvc.recordPayment({
        actor: finActor,
        requestId: req2.id,
        receiptNo: 'rec-test-9901',
        feeAmount: 15,
      });
    } catch (e) {
      if (e instanceof Decree501Error && e.status === 409 && e.code === 'DUPLICATE_RECEIPT_NO') {
        duplicateReceiptBlocked = true;
      }
    }

    const passed =
      feeMismatchBlocked &&
      paid1.status === 'PAID' &&
      duplicateReceiptBlocked;

    results.push({
      id: 'SEC-T17',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'الضبط المالي لاستخراج الوثائق: حظر تناقض القيمة المقدّرة وتكرار أرقام الإيصالات المالية (409)',
      titleEn: 'Financial Integrity: Pre-assessed fee mismatch blocked & duplicate receipt numbers rejected across ledgers (409)',
      passed,
      details: `feeMismatchBlocked=${feeMismatchBlocked}, paid1=${paid1.status}, dupReceiptBlocked=${duplicateReceiptBlocked}`,
    });
  } catch (err) {
    results.push({
      id: 'SEC-T17',
      suite: 'RBAC_LIFECYCLE_SECURITY',
      titleAr: 'الضبط المالي وتكرار الإيصالات',
      titleEn: 'Financial Receipt & Fee Integrity',
      passed: false,
      details: String(err),
    });
  }

  db.close();
  return results;
}
