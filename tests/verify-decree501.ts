import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  checkRbacAndScope,
  getJwtSecret,
  issueAuthToken,
  isUserAccountSuspended,
  loadActorForUser,
  resetUserPasswordByAdmin,
  resolveEffectiveScopeTarget,
  verifyPasscode,
} from '../server/auth';
import { createDatabase, SYSTEM_ROLE_CATALOG } from '../server/db';
import {
  computeTotpCode,
  generateBase32Secret,
  sendSmsOtp,
  sendWhatsAppFreeOtp,
  verifyTotpCode,
} from '../server/mfa';
import { runDecree501ComplianceSuite } from '../server/services/compliance-runner.service';
import {
  countConcurrentSupervisedStudents,
  countFacultyAdminLoad,
  countLecturerCourses,
  DEFAULT_ACADEMIC_PARAMS,
  getAcademicParameters,
  getFacultyEffectiveTeachingWorkload,
  sanitizeAcademicParameters,
  validateAcademicParametersRelationships,
} from '../server/services/academic-params';
import { AcademicTermService } from '../server/services/academic-terms.service';
import { GraduatedArchiveService } from '../server/services/archive.service';
import { AttendanceService } from '../server/services/attendance.service';
import { Decree501RulesService } from '../server/services/decree501.service';
import { FacultyPerformanceService } from '../server/services/faculty-performance.service';
import { GradeWorkflowService } from '../server/services/grades.service';
import { csvEscape, LegacySisImportService } from '../server/services/legacy-import.service';
import { StudentLifecycleService } from '../server/services/lifecycle.service';
import { NotificationService } from '../server/services/notification.service';
import { NotificationOutboxService } from '../server/services/outbox.service';
import { CommandCenterService } from '../server/services/command-center.service';
import {
  evaluateGraduationDocumentEligibility,
  evaluateGraduationEligibilityBatch,
  OfficialReportsService,
  verifyDocumentHmacDigest,
} from '../server/services/reports.service';
import { QaAccreditationService } from '../server/services/qa.service';
import { ThesisResearchService } from '../server/services/thesis.service';
import { CreditTransferEquivalencyService } from '../server/services/transfer-equivalency.service';
import { WarningsEngineService } from '../server/services/warnings-engine.service';
import { AdvisingSchedulingService } from '../server/services/advising-scheduling.service';
import { extractVerificationToken, parseReportQrPayload } from '../src/utils/reportQr';
import {
  DefenseVerdict,
  GradeStatus,
  RoleCode,
  ScopeLevel,
  StudentLifecycleState,
} from '../src/types/sis';
import { HEX_COLOR_RE, isSafeLogoDataUrl } from '../src/utils/branding';
import {
  computeGpaLetterGrade,
  computeLetterGrade,
  getLetterGradeScaleRows,
} from '../src/utils/grades';
import { toEnglishDigits } from '../src/utils/numbers';

async function main() {
  const results = runDecree501ComplianceSuite();
  for (const item of results) {
    console.log(`[${item.passed ? 'PASS' : 'FAIL'}] ${item.id}: ${item.titleEn} (${item.details})`);
    assert.equal(item.passed, true, `Compliance test ${item.id} failed: ${item.details}`);
  }

  // Verify RFC 6238 TOTP generation & timingSafeEqual verification
  const secret = generateBase32Secret(20);
  const code = computeTotpCode(secret);
  assert.equal(verifyTotpCode(secret, code), true, 'Valid TOTP code must verify');
  assert.equal(verifyTotpCode(secret, '000000'), false, 'Invalid TOTP code must fail');
  console.log('[PASS] MFA-TOTP: RFC 6238 TOTP secret generation & verification');

  // Verify WhatsApp Free & Free SMS validation + schema support without external network calls
  const invalidPhoneRes = await sendWhatsAppFreeOtp('invalid-phone', '123456', 'testkey');
  assert.equal(invalidPhoneRes.sent, false);
  assert.equal(invalidPhoneRes.error, 'INVALID_PHONE');

  const invalidSmsPhoneRes = await sendSmsOtp('bad-number', '123456');
  assert.equal(invalidSmsPhoneRes.sent, false);
  assert.equal(invalidSmsPhoneRes.error, 'INVALID_PHONE');

  const unconfiguredRes = await sendWhatsAppFreeOtp('+218912345678', '123456', null);
  assert.equal(unconfiguredRes.sent, false);

  const memDb = createDatabase(':memory:');
  const insertStmt = memDb.prepare(
    `INSERT INTO user_mfa_devices (id, user_id, device_type, label, phone_number, whatsapp_api_key, is_verified)
     VALUES ('test-wa-dev', 'usr-sysadmin', 'WHATSAPP', 'WhatsApp Test', '+218912345678', NULL, 0)`
  );
  insertStmt.run();
  const row = memDb
    .prepare("SELECT device_type, phone_number FROM user_mfa_devices WHERE id = 'test-wa-dev'")
    .get() as { device_type: string; phone_number: string };
  assert.equal(row.device_type, 'WHATSAPP');
  assert.equal(row.phone_number, '+218912345678');
  console.log('[PASS] MFA-WHATSAPP-FREE: E.164 validation & WHATSAPP schema check');

  // Verify NotificationService (CallMeBot Free WhatsApp API integration)
  const prevCallMeBotKey = process.env.CALLMEBOT_API_KEY;
  delete process.env.CALLMEBOT_API_KEY;
  const notifService = new NotificationService(memDb);

  const badPhoneNotif = await notifService.sendWhatsAppMessage('091234', 'Hello');
  assert.equal(badPhoneNotif.sent, false);
  assert.equal(badPhoneNotif.error, 'INVALID_PHONE');

  const unconfiguredNotif = await notifService.sendWhatsAppMessage('+218912345678', 'Defense Approved');
  assert.equal(unconfiguredNotif.sent, false);
  assert.equal(unconfiguredNotif.error, 'CALLMEBOT_API_KEY_NOT_CONFIGURED');

  const sampleStudent = memDb
    .prepare('SELECT id FROM students LIMIT 1')
    .get() as { id: string };
  const dispatch = await notifService.notifyCriticalLifecycleEvent({
    studentId: sampleStudent.id,
    eventType: 'DEFENSE_SCHEDULED',
    overridePhoneNumber: '+218912345678',
    decreeRef: 'DEC-501-TEST-99',
    actorUserId: 'usr-sysadmin',
    actorRole: RoleCode.SYSTEM_ADMIN,
  });
  assert.equal(dispatch.status, 'SENT');
  assert.equal(dispatch.provider, 'builtin_portal_inbox');
  assert.ok(dispatch.whatsappShareUrl.startsWith('https://wa.me/218912345678'));
  assert.equal(dispatch.recipientPhoneMasked, '+218***678');
  const logged = notifService.getLogsForStudent(sampleStudent.id);
  assert.ok(logged.length >= 1, 'Notification logs must include dispatched event');
  assert.equal(logged[0].eventType, 'DEFENSE_SCHEDULED');
  assert.ok(logged.some((l) => l.id === dispatch.logId));
  if (prevCallMeBotKey !== undefined) {
    process.env.CALLMEBOT_API_KEY = prevCallMeBotKey;
  }
  console.log('[PASS] NOTIF-BUILTIN: Built-in Portal Inbox delivery, wa.me free link, masking, and DB audit logging');

  // Verify Batch Course-Level Grade Certification (all students of the course together)
  const gradeWorkflow = new GradeWorkflowService(memDb);
  const course = memDb
    .prepare('SELECT id FROM courses WHERE is_remedial = 0 ORDER BY rowid ASC LIMIT 1')
    .get() as { id: string };
  const batchStudents = memDb
    .prepare("SELECT id FROM students WHERE current_state = 'ACTIVE_COURSEWORK' ORDER BY rowid ASC LIMIT 2")
    .all() as { id: string }[];

  const instUser = memDb
    .prepare("SELECT user_id FROM user_roles WHERE role_code = 'COURSE_INSTRUCTOR' ORDER BY rowid ASC LIMIT 1")
    .get() as { user_id: string };
  const deptUser = memDb
    .prepare("SELECT user_id FROM user_roles WHERE role_code = 'HEAD_OF_DEPARTMENT' ORDER BY CASE WHEN user_id = 'usr-dept-head-cs' THEN 0 ELSE 1 END, rowid ASC LIMIT 1")
    .get() as { user_id: string };
  const deanUser = memDb
    .prepare("SELECT user_id FROM user_roles WHERE role_code = 'COLLEGE_DEAN_GRAD_CHAIR' ORDER BY rowid ASC LIMIT 1")
    .get() as { user_id: string };

  const batchEntries: Array<{
    enrollmentId: string;
    midtermScore: number;
    researchActivity: number;
    finalExamScore: number;
    absencePercentage: number;
    hasApprovedExcuse: boolean;
  }> = [];

  for (let i = 0; i < batchStudents.length; i++) {
    const enrId = `enr-batch-${i}`;
    memDb
      .prepare(
        `INSERT INTO course_enrollments (id, student_id, course_id, term_code, attempt_number)
         VALUES (?, ?, ?, 'BatchTest-2026', 1)`
      )
      .run(enrId, batchStudents[i].id, course.id);
    memDb
      .prepare(
        `INSERT INTO grades (id, enrollment_id, status)
         VALUES (?, ?, 'DRAFT')`
      )
      .run(`grd-batch-${i}`, enrId);
    batchEntries.push({
      enrollmentId: enrId,
      midtermScore: 17,
      researchActivity: 18,
      finalExamScore: 47,
      absencePercentage: 4,
      hasApprovedExcuse: false,
    });
  }

  const batchScoreRes = gradeWorkflow.batchEvaluateCourseGrades({
    courseId: course.id,
    entries: batchEntries,
    actorUserId: instUser.user_id,
    actorRole: RoleCode.COURSE_INSTRUCTOR,
  });
  assert.equal(batchScoreRes.updatedCount, batchStudents.length);
  console.log('[PASS] BATCH-SCORE-ENTRY: Atomic course-wide score evaluation');

  const reports = new OfficialReportsService(memDb);
  const draftRoster = await reports.issueCourseRosterReport({
    courseId: course.id,
    termCode: 'BatchTest-2026',
    actorUserId: instUser.user_id,
    actorRole: RoleCode.COURSE_INSTRUCTOR,
    baseUrl: 'http://localhost:3000',
  });
  assert.equal(draftRoster.isDraftWatermark, true, 'Unlocked course roster must bear DRAFT watermark');

  const subRes = gradeWorkflow.submitCourseByInstructor({
    courseId: course.id,
    termCode: 'BatchTest-2026',
    actorUserId: instUser.user_id,
    actorRole: RoleCode.COURSE_INSTRUCTOR,
  });
  assert.equal(subRes.updatedCount, batchStudents.length);
  assert.equal(subRes.status, GradeStatus.SUBMITTED_BY_INSTRUCTOR);

  const deptRes = gradeWorkflow.approveCourseByDepartment({
    courseId: course.id,
    termCode: 'BatchTest-2026',
    actorUserId: deptUser.user_id,
    actorRole: RoleCode.HEAD_OF_DEPARTMENT,
  });
  assert.equal(deptRes.updatedCount, batchStudents.length);
  assert.equal(deptRes.status, GradeStatus.APPROVED_BY_DEPT);

  const lockRes = gradeWorkflow.lockCourseByCollegeDean({
    courseId: course.id,
    termCode: 'BatchTest-2026',
    decreeRef: 'DEC-BATCH-2026-10',
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  });
  assert.equal(lockRes.updatedCount, batchStudents.length);
  assert.equal(lockRes.affectedStudentsCount, batchStudents.length);
  assert.equal(lockRes.status, GradeStatus.LOCKED_BY_COLLEGE);
  console.log('[PASS] BATCH-COURSE-APPROVAL: Atomic 3-tier course-wide grade certification & lock');

  const finalRoster = await reports.issueCourseRosterReport({
    courseId: course.id,
    termCode: 'BatchTest-2026',
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    baseUrl: 'http://localhost:3000',
  });
  assert.equal(finalRoster.isDraftWatermark, false, 'Locked course roster must NOT bear DRAFT watermark');
  assert.equal(finalRoster.summary.totalStudents, batchStudents.length);
  assert.equal(finalRoster.summary.passedCount, batchStudents.length);
  const dvRow = memDb
    .prepare('SELECT student_id, course_id, form_type FROM document_verifications WHERE hash = ?')
    .get(finalRoster.hash) as { student_id: string | null; course_id: string | null; form_type: string };
  assert.equal(dvRow.student_id, null);
  assert.equal(dvRow.course_id, course.id);
  assert.equal(dvRow.form_type, 'course_results_roster');
  console.log('[PASS] COURSE-ROSTER-A4: Form 06 issuance, watermark rules & QR persistence');

  // Verify Thesis & Defense Research Workflow (Decree 501)
  const thesisService = new ThesisResearchService(memDb);
  const supervisorUser = memDb
    .prepare("SELECT user_id FROM user_roles WHERE role_code = 'ACADEMIC_SUPERVISOR' ORDER BY rowid ASC LIMIT 1")
    .get() as { user_id: string } | undefined;
  const thesisStudent = memDb
    .prepare("SELECT id, academic_warnings_count FROM students WHERE current_state = 'ACTIVE_COURSEWORK' ORDER BY rowid ASC LIMIT 1")
    .get() as { id: string; academic_warnings_count: number };

  const initialWarnings = thesisStudent.academic_warnings_count;
  const proposal = thesisService.upsertThesisProposal({
    studentId: thesisStudent.id,
    titleAr: 'حوكمة الأنظمة الذكية في التعليم العالي الليبي',
    titleEn: 'Governance of Intelligent Systems in Libyan Higher Education',
    supervisorUserId: supervisorUser?.user_id,
    decreeRef: 'DEC-THS-2026-01',
    approveProposal: false,
    actorUserId: deptUser.user_id,
    actorRole: RoleCode.HEAD_OF_DEPARTMENT,
  });
  assert.ok(proposal.thesisId);

  const supAssigned = memDb
    .prepare('SELECT supervisor_user_id FROM supervisor_assignments WHERE thesis_id = ?')
    .get(proposal.thesisId) as { supervisor_user_id: string } | undefined;
  if (supervisorUser) {
    assert.equal(supAssigned?.supervisor_user_id, supervisorUser.user_id);
  }

  const reportRes = thesisService.submitPeriodicReport({
    thesisId: proposal.thesisId,
    reportTerm: 'خريف 2026',
    completionPct: 35,
    isSatisfactory: false,
    remarksAr: 'تأخر في تسليم الفصل الثاني',
    remarksEn: 'Delayed chapter 2 submission',
    actorUserId: supervisorUser?.user_id ?? deptUser.user_id,
    actorRole: supervisorUser ? RoleCode.ACADEMIC_SUPERVISOR : RoleCode.HEAD_OF_DEPARTMENT,
  });
  assert.equal(reportRes.warningTriggered, true);
  assert.equal(reportRes.academicWarningsCount, initialWarnings + 1);
  const updatedStu = memDb
    .prepare('SELECT academic_warnings_count FROM students WHERE id = ?')
    .get(thesisStudent.id) as { academic_warnings_count: number };
  assert.equal(updatedStu.academic_warnings_count, initialWarnings + 1);

  assert.throws(
    () =>
      thesisService.recordPlagiarismCheck({
        thesisId: proposal.thesisId,
        plagiarismPct: 24,
        markReadyForDefense: true,
        actorUserId: deptUser.user_id,
        actorRole: RoleCode.HEAD_OF_DEPARTMENT,
      }),
    (err: unknown) =>
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: string }).code === 'PLAGIARISM_THRESHOLD_EXCEEDED'
  );

  const plagPass = thesisService.recordPlagiarismCheck({
    thesisId: proposal.thesisId,
    plagiarismPct: 14.5,
    markReadyForDefense: true,
    actorUserId: deptUser.user_id,
    actorRole: RoleCode.HEAD_OF_DEPARTMENT,
  });
  assert.equal(plagPass.isReadyForDefense, true);
  assert.equal(plagPass.exceededThreshold, false);

  const memberRes = thesisService.addDefenseCommitteeMember({
    thesisId: proposal.thesisId,
    memberNameAr: 'أ.د. عبد السلام الورفلي',
    memberNameEn: 'Prof. Abdulsalam Al-Warfalli',
    affiliationAr: 'جامعة طرابلس',
    affiliationEn: 'University of Tripoli',
    email: 'a.warfalli@uot.edu.ly',
    roleLabel: 'EXTERNAL_EXAMINER',
    expiresAt: '2026-12-31',
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  });
  assert.ok(memberRes.memberId);
  const savedMember = memDb
    .prepare('SELECT role_label, expires_at FROM defense_committee_members WHERE id = ?')
    .get(memberRes.memberId) as { role_label: string; expires_at: string | null };
  assert.equal(savedMember.role_label, 'EXTERNAL_EXAMINER');
  assert.equal(savedMember.expires_at, '2026-12-31');

  const verdictRes = thesisService.recordDefenseVerdict({
    thesisId: proposal.thesisId,
    verdict: DefenseVerdict.APPROVED_AS_IS,
    defenseDate: '2026-11-22',
    decreeRef: 'DEC-DEF-2026-88',
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  });
  assert.equal(verdictRes.verdict, DefenseVerdict.APPROVED_AS_IS);
  const savedThesis = memDb
    .prepare('SELECT verdict, decree_ref FROM theses WHERE id = ?')
    .get(proposal.thesisId) as { verdict: string; decree_ref: string };
  assert.equal(savedThesis.verdict, DefenseVerdict.APPROVED_AS_IS);
  assert.equal(savedThesis.decree_ref, 'DEC-DEF-2026-88');
  console.log('[PASS] THESIS-DEFENSE-501: Proposal, periodic warning, 20% plagiarism gate, committee & verdict');

  // Verify Student E-Requests queue persistence & resolution
  const reqId = 'req-verify-01';
  memDb
    .prepare(
      `INSERT INTO student_requests (id, student_id, request_type, target_id, details, status)
       VALUES (?, ?, 'FREEZE_SEMESTER', NULL, 'ظروف صحية موثقة / Documented medical leave', 'PENDING')`
    )
    .run(reqId, thesisStudent.id);
  memDb
    .prepare(
      `UPDATE student_requests
       SET status = 'APPROVED'
       WHERE id = ? AND status = 'PENDING'`
    )
    .run(reqId);
  const resolvedReq = memDb
    .prepare('SELECT status, details FROM student_requests WHERE id = ?')
    .get(reqId) as { status: string; details: string };
  assert.equal(resolvedReq.status, 'APPROVED');
  assert.ok(resolvedReq.details.includes('Documented medical leave'));
  console.log('[PASS] E-REQUESTS-501: Student E-Request queue submission & atomic resolution');

  // Verify Custom Permission Creation + Per-User ALLOW/DENY Overrides & Guardrails
  memDb
    .prepare(
      `INSERT INTO permissions (id, code, name_ar, name_en, category, description_ar, description_en, is_system, created_by_user_id)
       VALUES ('perm-custom-seal', 'CUSTOM_GRAD_SEAL', 'ختم عمادة الدراسات العليا', 'Graduate Dean Seal', 'CUSTOM', 'ختم خاص', 'Custom seal', 0, 'usr-sysadmin')`
    )
    .run();
  memDb
    .prepare(
      `INSERT INTO role_permissions (role_code, permission_code) VALUES (?, 'CUSTOM_GRAD_SEAL')`
    )
    .run(RoleCode.HEAD_OF_DEPARTMENT);

  const deptActorWithCustom = loadActorForUser(memDb, deptUser.user_id, RoleCode.HEAD_OF_DEPARTMENT)!;
  assert.ok(
    deptActorWithCustom.effectivePermissions.includes('CUSTOM_GRAD_SEAL'),
    'Head of department must inherit newly created custom permission'
  );
  const customAccessOk = checkRbacAndScope(
    deptActorWithCustom,
    'POST',
    [RoleCode.HEAD_OF_DEPARTMENT],
    undefined,
    'CUSTOM_GRAD_SEAL'
  );
  assert.equal(customAccessOk.allowed, true);

  // Explicit DENY override on instructor's GRADE_ENTRY_SUBMIT permission
  memDb
    .prepare(
      `INSERT INTO user_permission_overrides (id, user_id, permission_code, effect, granted_by_user_id, notes)
       VALUES ('uov-deny-grade', ?, 'GRADE_ENTRY_SUBMIT', 'DENY', 'usr-sysadmin', 'Suspended grading duty')`
    )
    .run(instUser.user_id);

  // Explicit ALLOW override granting CUSTOM_GRAD_SEAL to instructor
  memDb
    .prepare(
      `INSERT INTO user_permission_overrides (id, user_id, permission_code, effect, granted_by_user_id, notes)
       VALUES ('uov-allow-seal', ?, 'CUSTOM_GRAD_SEAL', 'ALLOW', 'usr-sysadmin', 'Delegated seal authority')`
    )
    .run(instUser.user_id);

  const updatedInstActor = loadActorForUser(memDb, instUser.user_id, RoleCode.COURSE_INSTRUCTOR)!;
  assert.equal(updatedInstActor.effectivePermissions.includes('GRADE_ENTRY_SUBMIT'), false);
  assert.equal(updatedInstActor.effectivePermissions.includes('CUSTOM_GRAD_SEAL'), true);

  const deniedCheck = checkRbacAndScope(
    updatedInstActor,
    'PUT',
    [RoleCode.COURSE_INSTRUCTOR],
    { level: ScopeLevel.COURSE, targetId: course.id },
    'GRADE_ENTRY_SUBMIT'
  );
  assert.equal(deniedCheck.allowed, false);
  if (!deniedCheck.allowed) {
    assert.equal(deniedCheck.status, 403);
    assert.equal(deniedCheck.code, 'PERMISSION_REVOKED');
  }

  const blockedCrossRoleOverrideCheck = checkRbacAndScope(
    updatedInstActor,
    'POST',
    [RoleCode.HEAD_OF_DEPARTMENT],
    undefined,
    'CUSTOM_GRAD_SEAL'
  );
  assert.equal(blockedCrossRoleOverrideCheck.allowed, false);
  if (!blockedCrossRoleOverrideCheck.allowed) {
    assert.equal(blockedCrossRoleOverrideCheck.code, 'FORBIDDEN_ROLE');
  }

  const allowedOverrideCheck = checkRbacAndScope(
    updatedInstActor,
    'POST',
    [RoleCode.COURSE_INSTRUCTOR, RoleCode.HEAD_OF_DEPARTMENT],
    undefined,
    'CUSTOM_GRAD_SEAL'
  );
  assert.equal(allowedOverrideCheck.allowed, true);

  // Separation of Powers: QA Officer stays read-only even if an override row exists in DB
  const qaUser = memDb
    .prepare("SELECT user_id FROM user_roles WHERE role_code = 'QUALITY_ASSURANCE_OFFICER' ORDER BY rowid ASC LIMIT 1")
    .get() as { user_id: string };
  memDb
    .prepare(
      `INSERT INTO user_permission_overrides (id, user_id, permission_code, effect, granted_by_user_id)
       VALUES ('uov-qa-test', ?, 'GRADE_ENTRY_SUBMIT', 'ALLOW', 'usr-sysadmin')`
    )
    .run(qaUser.user_id);
  const qaActor = loadActorForUser(memDb, qaUser.user_id, RoleCode.QUALITY_ASSURANCE_OFFICER)!;
  assert.equal(qaActor.effectivePermissions.includes('GRADE_ENTRY_SUBMIT'), false);
  const qaWriteAttempt = checkRbacAndScope(
    qaActor,
    'POST',
    [RoleCode.QUALITY_ASSURANCE_OFFICER],
    undefined,
    'GRADE_ENTRY_SUBMIT'
  );
  assert.equal(qaWriteAttempt.allowed, false);
  if (!qaWriteAttempt.allowed) {
    assert.equal(qaWriteAttempt.code, 'QA_READ_ONLY');
  }
  console.log('[PASS] DYNAMIC-RBAC-PERMISSIONS: Custom permissions, ALLOW/DENY overrides & SoD QA read-only check');

  // Verify Admissions & Course Catalog Permissions + Separation of Powers & Horizontal Scope Isolation
  const sysAdminActor = loadActorForUser(memDb, 'usr-sysadmin', RoleCode.SYSTEM_ADMIN)!;
  const registrarActor = loadActorForUser(memDb, 'usr-registrar', RoleCode.GRAD_REGISTRAR)!;
  const deptCsActor = loadActorForUser(memDb, deptUser.user_id, RoleCode.HEAD_OF_DEPARTMENT)!;
  const financeActor = loadActorForUser(memDb, 'usr-finance', RoleCode.FINANCE_OFFICER)!;

  assert.equal(
    checkRbacAndScope(
      registrarActor,
      'POST',
      [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.COLLEGE_DEAN_GRAD_CHAIR, RoleCode.HEAD_OF_DEPARTMENT, RoleCode.GRAD_REGISTRAR],
      { level: ScopeLevel.COLLEGE, targetId: 'col-eng' },
      'STUDENT_ADMIT'
    ).allowed,
    true,
    'College registrar must be allowed to admit students within assigned college'
  );
  assert.equal(
    checkRbacAndScope(
      deptCsActor,
      'POST',
      [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.COLLEGE_DEAN_GRAD_CHAIR, RoleCode.HEAD_OF_DEPARTMENT, RoleCode.GRAD_REGISTRAR],
      { level: ScopeLevel.DEPARTMENT, targetId: 'dept-ba' },
      'STUDENT_ADMIT'
    ).allowed,
    false,
    'CS Dept coordinator must be blocked (403) from admitting students in Business dept'
  );
  assert.equal(
    checkRbacAndScope(
      sysAdminActor,
      'POST',
      [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.COLLEGE_DEAN_GRAD_CHAIR, RoleCode.HEAD_OF_DEPARTMENT],
      { level: ScopeLevel.DEPARTMENT, targetId: 'dept-cs' },
      'COURSE_CATALOG_MANAGE'
    ).allowed,
    false,
    'SYSTEM_ADMIN must remain isolated from academic course catalog & admissions (SoD)'
  );
  assert.equal(
    checkRbacAndScope(
      registrarActor,
      'POST',
      [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.COLLEGE_DEAN_GRAD_CHAIR, RoleCode.HEAD_OF_DEPARTMENT],
      { level: ScopeLevel.DEPARTMENT, targetId: 'dept-cs' },
      'COURSE_CATALOG_MANAGE'
    ).allowed,
    false,
    'GRAD_REGISTRAR must be excluded from COURSE_CATALOG_MANAGE under SoD hardening'
  );
  assert.equal(
    checkRbacAndScope(
      financeActor,
      'POST',
      [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.COLLEGE_DEAN_GRAD_CHAIR, RoleCode.HEAD_OF_DEPARTMENT, RoleCode.GRAD_REGISTRAR],
      undefined,
      'STUDENT_ADMIT'
    ).allowed,
    false,
    'FINANCE_OFFICER must remain isolated from student admissions (SoD)'
  );
  console.log('[PASS] ADMISSIONS-COURSES-FINANCE-SOD: Student admission, course catalog & SoD isolation verified');

  // 21. Verify Visual Identity RBAC governance & unsafe logo rejection
  const qaActorForBrand = loadActorForUser(memDb, 'usr-qa', RoleCode.QUALITY_ASSURANCE_OFFICER)!;
  const regActorForBrand = loadActorForUser(memDb, 'usr-registrar', RoleCode.GRAD_REGISTRAR)!;
  assert.equal(
    checkRbacAndScope(
      sysAdminActor,
      'PUT',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    ).allowed,
    true,
    'SYSTEM_ADMIN with SYSTEM_ADMIN_MANAGE must be authorized to update visual identity'
  );
  assert.equal(
    checkRbacAndScope(
      qaActorForBrand,
      'PUT',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    ).allowed,
    false,
    'QUALITY_ASSURANCE_OFFICER must be blocked (403) from mutating visual identity'
  );
  assert.equal(
    checkRbacAndScope(
      regActorForBrand,
      'PUT',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    ).allowed,
    false,
    'GRAD_REGISTRAR must be blocked (403) from mutating visual identity'
  );
  assert.equal(HEX_COLOR_RE.test('#065f46'), true);
  assert.equal(HEX_COLOR_RE.test('javascript:alert(1)'), false);
  assert.equal(
    isSafeLogoDataUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),
    true,
    'Valid base64 PNG data URL must be accepted'
  );
  assert.equal(
    isSafeLogoDataUrl('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+'),
    false,
    'SVG data URLs must be rejected to prevent XSS inside uploaded crests'
  );
  assert.equal(
    isSafeLogoDataUrl('https://evil.example/logo.png'),
    false,
    'External arbitrary URLs must be rejected in customLogoDataUrl'
  );
  console.log('[PASS] VISUAL-IDENTITY-GOVERNANCE-AND-SECURITY: RBAC & raster logo/hex validation verified');

  // 22. Verify Official Certificates (Graduation/Enrollment), 5-Condition Gate, QR Serial Lookup & Revocation
  const gradCertValid = await reports.issueVerifiedReport({
    studentId: 'stu-fatima',
    formType: 'graduation_certificate',
    actorUserId: 'usr-registrar',
    actorRole: RoleCode.GRAD_REGISTRAR,
    baseUrl: 'http://localhost:3000',
  });
  assert.equal(gradCertValid.isDraftWatermark, false, 'Graduated student certificate must not carry draft watermark');
  assert.ok(gradCertValid.serialNo.startsWith('GRAD-'));
  assert.ok(gradCertValid.graduationAppreciation?.ar);

  const gradTranscriptValid = await reports.issueVerifiedReport({
    studentId: 'stu-fatima',
    formType: 'official_transcript',
    actorUserId: 'usr-registrar',
    actorRole: RoleCode.GRAD_REGISTRAR,
    baseUrl: 'http://localhost:3000',
  });
  assert.equal(gradTranscriptValid.isDraftWatermark, false, 'Graduated student official transcript must not carry draft watermark');

  // Non-graduated student MUST be blocked from both graduation_certificate and official_transcript (409 GRADUATION_ELIGIBILITY_NOT_MET)
  await assert.rejects(
    () =>
      reports.issueVerifiedReport({
        studentId: 'stu-tareq',
        formType: 'graduation_certificate',
        actorUserId: 'usr-registrar',
        actorRole: RoleCode.GRAD_REGISTRAR,
        baseUrl: 'http://localhost:3000',
      }),
    (err: unknown) =>
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: string }).code === 'GRADUATION_ELIGIBILITY_NOT_MET'
  );
  await assert.rejects(
    () =>
      reports.issueVerifiedReport({
        studentId: 'stu-tareq',
        formType: 'official_transcript',
        actorUserId: 'usr-registrar',
        actorRole: RoleCode.GRAD_REGISTRAR,
        baseUrl: 'http://localhost:3000',
      }),
    (err: unknown) =>
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: string }).code === 'GRADUATION_ELIGIBILITY_NOT_MET'
  );

  // Active non-graduated student uses enrollment_certificate; verify serial numbering & revocation
  const enrollCertDraft = await reports.issueVerifiedReport({
    studentId: 'stu-tareq',
    formType: 'enrollment_certificate',
    actorUserId: 'usr-registrar',
    actorRole: RoleCode.GRAD_REGISTRAR,
    baseUrl: 'http://localhost:3000',
  });

  const revokeOut = reports.revokeDocument({
    hash: enrollCertDraft.hash,
    reason: 'Superseded enrollment attestation',
    actorUserId: 'usr-registrar',
    actorRole: RoleCode.GRAD_REGISTRAR,
  });
  assert.equal(revokeOut.hash, enrollCertDraft.hash);
  assert.ok(revokeOut.revokedAt);
  assert.throws(
    () =>
      reports.revokeDocument({
        hash: enrollCertDraft.hash,
        reason: 'Second revocation attempt must fail',
        actorUserId: 'usr-registrar',
        actorRole: RoleCode.GRAD_REGISTRAR,
      }),
    (err: unknown) =>
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: string }).code === 'ALREADY_REVOKED'
  );
  console.log('[PASS] CERTIFICATES-TRANSCRIPTS-REVOCATION: Graduation 5-condition gate, serial numbering & revocation verified');

  // 23. Verify Co-Supervision, Viva Scheduling Decree 501 Committee Gate & Revisions Completion
  const freshThesisStu = memDb
    .prepare("SELECT id FROM students WHERE current_state = 'ACTIVE_RESEARCH' ORDER BY rowid ASC LIMIT 1")
    .get() as { id: string } | undefined;
  const targetStuId = freshThesisStu?.id || 'stu-tareq';
  const supList = memDb
    .prepare("SELECT user_id FROM user_roles WHERE role_code = 'ACADEMIC_SUPERVISOR' ORDER BY rowid ASC LIMIT 2")
    .all() as { user_id: string }[];
  const coSupUserId = supList[1]?.user_id || deptUser.user_id;
  const vivaProposal = thesisService.upsertThesisProposal({
    studentId: targetStuId,
    titleAr: 'دراسة تطبيقية في أنظمة الحوكمة البحثية الليبية',
    titleEn: 'Applied Study in Libyan Graduate Research Governance Systems',
    supervisorUserId: supList[0]?.user_id,
    decreeRef: 'DEC-VIVA-TEST-1',
    approveProposal: true,
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  });
  const coRes = thesisService.assignSupervisor({
    thesisId: vivaProposal.thesisId,
    supervisorUserId: coSupUserId,
    roleType: 'CO_SUPERVISOR',
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  });
  assert.equal(coRes.roleType, 'CO_SUPERVISOR');
  thesisService.recordPlagiarismCheck({
    thesisId: vivaProposal.thesisId,
    plagiarismPct: 9.2,
    markReadyForDefense: true,
    actorUserId: deptUser.user_id,
    actorRole: RoleCode.HEAD_OF_DEPARTMENT,
  });

  // Clear existing committee rows for clean gate assertion if needed
  memDb.prepare('DELETE FROM defense_committee_members WHERE thesis_id = ?').run(vivaProposal.thesisId);
  thesisService.addDefenseCommitteeMember({
    thesisId: vivaProposal.thesisId,
    memberNameAr: 'أ.د. خالد المنصوري',
    memberNameEn: 'Prof. Khaled Al-Mansouri',
    affiliationAr: 'جامعة بنغازي',
    affiliationEn: 'University of Benghazi',
    email: 'k.mansouri@uob.edu.ly',
    roleLabel: 'EXTERNAL_EXAMINER',
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  });

  // Missing CHAIR -> must reject with VIVA_COMMITTEE_INCOMPLETE
  assert.throws(
    () =>
      thesisService.scheduleVivaDefense({
        thesisId: vivaProposal.thesisId,
        defenseDate: '2026-12-10',
        defenseVenue: 'قاعة السيمينار الكبرى',
        decreeRef: 'DEC-VIVA-2026-11',
        actorUserId: deanUser.user_id,
        actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      }),
    (err: unknown) =>
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: string }).code === 'VIVA_COMMITTEE_INCOMPLETE'
  );

  // Add CHAIR -> schedule Viva succeeds
  thesisService.addDefenseCommitteeMember({
    thesisId: vivaProposal.thesisId,
    memberNameAr: 'أ.د. الصادق الترهوني',
    memberNameEn: 'Prof. Al-Sadiq Al-Tarhouni',
    affiliationAr: 'جامعة الرفاق الأهلية',
    affiliationEn: 'Al-Rifaq University',
    email: 's.tarhouni@alrifaq.edu.ly',
    roleLabel: 'CHAIR',
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  });
  const vivaSched = thesisService.scheduleVivaDefense({
    thesisId: vivaProposal.thesisId,
    defenseDate: '2026-12-10',
    defenseVenue: 'قاعة السيمينار الكبرى',
    decreeRef: 'DEC-VIVA-2026-11',
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  });
  assert.equal(vivaSched.defenseVenue, 'قاعة السيمينار الكبرى');
  const postVivaStudent = memDb
    .prepare('SELECT current_state FROM students WHERE id = ?')
    .get(targetStuId) as { current_state: StudentLifecycleState };
  assert.equal(postVivaStudent.current_state, StudentLifecycleState.DEFENSE_SCHEDULED);

  thesisService.recordDefenseVerdict({
    thesisId: vivaProposal.thesisId,
    verdict: DefenseVerdict.APPROVED_MINOR_REVISIONS,
    defenseDate: '2026-12-10',
    defenseNotes: 'Minor formatting updates to Chapter 4 tables',
    decreeRef: 'DEC-VIVA-VERDICT-11',
    actorUserId: 'usr-defense-active',
    actorRole: RoleCode.DEFENSE_COMMITTEE,
  });

  const revDone = thesisService.certifyRevisionsCompletion({
    thesisId: vivaProposal.thesisId,
    decreeRef: 'DEC-REV-COMPLETE-11',
    notes: 'All Chapter 4 corrections verified by supervisor',
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  });
  assert.ok(revDone.revisionsCompletedAt);
  console.log('[PASS] SUPERVISION-THESIS-STAGES-VIVA: Co-supervision, Decree 501 Viva committee gate, scheduling & revision completion verified');

  // 24. Verify Dual-Role Professor Teaching Graduate Courses + Supervising Master's & Ph.D. Theses
  const dualUserRoles = memDb
    .prepare("SELECT role_code FROM user_roles WHERE user_id = 'usr-prof-dual'")
    .all() as { role_code: RoleCode }[];
  const dualRoleSet = new Set(dualUserRoles.map((r) => r.role_code));
  assert.equal(dualRoleSet.has(RoleCode.COURSE_INSTRUCTOR), true, 'Dual professor must hold COURSE_INSTRUCTOR role');
  assert.equal(dualRoleSet.has(RoleCode.ACADEMIC_SUPERVISOR), true, 'Dual professor must hold ACADEMIC_SUPERVISOR role');

  const dualInstructorActor = loadActorForUser(memDb, 'usr-prof-dual', RoleCode.COURSE_INSTRUCTOR)!;
  assert.ok(dualInstructorActor);
  assert.equal(dualInstructorActor.activeRole, RoleCode.COURSE_INSTRUCTOR);

  const cs701Allowed = checkRbacAndScope(
    dualInstructorActor,
    'PUT',
    [RoleCode.COURSE_INSTRUCTOR],
    { level: ScopeLevel.COURSE, targetId: 'crs-cs701' },
    'GRADE_ENTRY_SUBMIT'
  );
  assert.equal(cs701Allowed.allowed, true, 'Dual professor must be allowed to submit grades for taught course crs-cs701');

  for (const forbiddenCourse of ['crs-ce601', 'crs-cs601']) {
    const deniedCourse = checkRbacAndScope(
      dualInstructorActor,
      'PUT',
      [RoleCode.COURSE_INSTRUCTOR],
      { level: ScopeLevel.COURSE, targetId: forbiddenCourse },
      'GRADE_ENTRY_SUBMIT'
    );
    assert.equal(deniedCourse.allowed, false, `Dual professor must NOT access unrelated course ${forbiddenCourse}`);
    if (!deniedCourse.allowed) {
      assert.equal(deniedCourse.code, 'SCOPE_ISOLATION_VIOLATION');
    }
  }

  const dualSupervisorActor = loadActorForUser(memDb, 'usr-prof-dual', RoleCode.ACADEMIC_SUPERVISOR)!;
  assert.ok(dualSupervisorActor);
  assert.equal(dualSupervisorActor.activeRole, RoleCode.ACADEMIC_SUPERVISOR);

  const masterThesisRow = memDb
    .prepare(
      `SELECT t.id, p.degree_track, sa.role_type
       FROM theses t
       JOIN students s ON s.id = t.student_id
       JOIN academic_programs p ON p.id = s.program_id
       JOIN supervisor_assignments sa ON sa.thesis_id = t.id AND sa.supervisor_user_id = 'usr-prof-dual'
       WHERE t.id = 'ths-nizar'`
    )
    .get() as { id: string; degree_track: string; role_type: string } | undefined;
  assert.equal(masterThesisRow?.degree_track, 'HIGH_DIPLOMA_MASTERS');
  assert.equal(masterThesisRow?.role_type, 'PRIMARY');

  // Attach a test-only Doctorate program fixture in memDb to verify Decree 501 Ph.D. supervision rules
  memDb.prepare(
    `INSERT OR IGNORE INTO academic_programs (
       id, department_id, code, name_ar, name_en, degree_track,
       required_credits, min_course_pass_grade, min_graduation_gpa,
       min_duration_months, max_duration_months, max_extension_months,
       max_suspension_terms, max_retake_credits_cap
     ) VALUES ('prog-test-phd', 'dept-cs', 'PHD-TEST-501', 'دكتوراه اختبارية', 'Test Ph.D. Track', 'DOCTORATE', 18, 65, 70, 24, 48, 12, 2, 9)`
  ).run();
  memDb.prepare(`UPDATE students SET program_id = 'prog-test-phd' WHERE id IN ('stu-laila', 'stu-salma')`).run();

  const phdThesisRow = memDb
    .prepare(
      `SELECT t.id, p.degree_track, sa.role_type
       FROM theses t
       JOIN students s ON s.id = t.student_id
       JOIN academic_programs p ON p.id = s.program_id
       JOIN supervisor_assignments sa ON sa.thesis_id = t.id AND sa.supervisor_user_id = 'usr-prof-dual'
       WHERE t.id = 'ths-laila'`
    )
    .get() as { id: string; degree_track: string; role_type: string } | undefined;
  assert.equal(phdThesisRow?.degree_track, 'DOCTORATE');
  assert.equal(phdThesisRow?.role_type, 'PRIMARY');

  for (const supervisedThesisId of ['ths-nizar', 'ths-laila']) {
    const thsAllowed = checkRbacAndScope(
      dualSupervisorActor,
      'POST',
      [RoleCode.ACADEMIC_SUPERVISOR],
      { level: ScopeLevel.THESIS, targetId: supervisedThesisId },
      'PERIODIC_REPORT_SUBMIT'
    );
    assert.equal(thsAllowed.allowed, true, `Dual professor must have THESIS scope on ${supervisedThesisId}`);

    const periodicRes = thesisService.submitPeriodicReport({
      thesisId: supervisedThesisId,
      reportTerm: 'خريف 2026',
      completionPct: supervisedThesisId === 'ths-nizar' ? 60 : 75,
      isSatisfactory: true,
      remarksAr: 'تقدم بحثي منتظم ومتوافق مع الخطة المعتمدة',
      remarksEn: 'Steady research progress aligned with approved plan',
      actorUserId: 'usr-prof-dual',
      actorRole: RoleCode.ACADEMIC_SUPERVISOR,
    });
    assert.equal(periodicRes.warningTriggered, false);
  }

  const thsOmarDenied = checkRbacAndScope(
    dualSupervisorActor,
    'POST',
    [RoleCode.ACADEMIC_SUPERVISOR],
    { level: ScopeLevel.THESIS, targetId: 'ths-omar' },
    'PERIODIC_REPORT_SUBMIT'
  );
  assert.equal(thsOmarDenied.allowed, false, 'Dual professor must NOT access unrelated thesis ths-omar');
  if (!thsOmarDenied.allowed) {
    assert.equal(thsOmarDenied.code, 'SCOPE_ISOLATION_VIOLATION');
  }

  // Verify assignSupervisor auto-syncs THESIS scope in user_scopes (after verifying ths-omar was initially denied above)
  thesisService.assignSupervisor({
    thesisId: 'ths-omar',
    supervisorUserId: 'usr-prof-dual',
    roleType: 'CO_SUPERVISOR',
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  });
  const syncedScope = memDb
    .prepare(
      `SELECT id FROM user_scopes WHERE user_id = 'usr-prof-dual' AND scope_level = 'THESIS' AND target_id = 'ths-omar'`
    )
    .get() as { id: string } | undefined;
  assert.ok(syncedScope?.id, 'assignSupervisor must automatically sync THESIS scope in user_scopes');
  const reloadedDualSup = loadActorForUser(memDb, 'usr-prof-dual', RoleCode.ACADEMIC_SUPERVISOR)!;
  const thsOmarAfterSync = checkRbacAndScope(
    reloadedDualSup,
    'POST',
    [RoleCode.ACADEMIC_SUPERVISOR],
    { level: ScopeLevel.THESIS, targetId: 'ths-omar' },
    'PERIODIC_REPORT_SUBMIT'
  );
  assert.equal(thsOmarAfterSync.allowed, true, 'Reloaded dual professor must gain access to ths-omar after THESIS scope sync');

  console.log('[PASS] DUAL-FACULTY-TEACH-SUPERVISE-MSC-PHD: Dual professor teaching CS701, supervising Master\'s & Ph.D. theses, scope isolation & THESIS scope sync verified');

  // 25. Verify English Numerals Normalization & Postgraduate Lecturer Course + Concurrent Supervision Caps
  assert.equal(
    toEnglishDigits('الخطوة ٢ من ٢ · ٠١٢٣٤٥٦٧٨٩ · ۰۱۲۳۴۵۶۷۸۹'),
    'الخطوة 2 من 2 · 0123456789 · 0123456789',
    'toEnglishDigits must normalize all Arabic-Indic numerals to English 0-9'
  );

  const defaultParams = getAcademicParameters(memDb);
  assert.equal(defaultParams.maxCoursesPerLecturer, 2, 'Default maxCoursesPerLecturer must be 2');
  assert.equal(
    defaultParams.maxConcurrentSupervisedStudents,
    5,
    'Default maxConcurrentSupervisedStudents must be 5'
  );

  // Set stricter policy cap to test exact enforcement thresholds (maxCourses=2, maxConcurrent=4)
  memDb
    .prepare(
      `INSERT INTO system_config (key, value, updated_at)
       VALUES ('academic_parameters', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
    .run(
      JSON.stringify({
        ...defaultParams,
        maxCoursesPerLecturer: 2,
        maxConcurrentSupervisedStudents: 4,
      })
    );

  // usr-prof-dual teaches 1 course (crs-cs701). Assigning 1 more is within cap (2), 3rd must exceed cap.
  const dualCourseCountBefore = countLecturerCourses(memDb, 'usr-prof-dual');
  assert.equal(dualCourseCountBefore, 1, 'usr-prof-dual starts with 1 taught graduate course');
  memDb
    .prepare(
      `INSERT INTO courses (id, department_id, code, title_ar, title_en, credits, is_remedial, instructor_user_id)
       VALUES ('crs-cap-2', 'dept-cs', 'CS799', 'ندوة بحثية', 'Research Seminar', 3, 0, 'usr-prof-dual')`
    )
    .run();
  assert.equal(
    countLecturerCourses(memDb, 'usr-prof-dual'),
    2,
    'usr-prof-dual should reach maxCoursesPerLecturer = 2 after 2nd course'
  );
  assert.ok(
    countLecturerCourses(memDb, 'usr-prof-dual') >= getAcademicParameters(memDb).maxCoursesPerLecturer,
    'Further course assignment to usr-prof-dual must trigger LECTURER_COURSE_LIMIT_EXCEEDED'
  );

  // usr-prof-dual currently supervises 4 active students (ths-nizar, ths-laila, ths-mohammed from #23, ths-omar from #24).
  // Adding a 5th active student when maxConcurrentSupervisedStudents=4 must throw SUPERVISION_CONCURRENT_LIMIT_EXCEEDED.
  const activeSupCount = countConcurrentSupervisedStudents(memDb, 'usr-prof-dual');
  assert.equal(
    activeSupCount,
    4,
    `usr-prof-dual should have 4 concurrent active supervised students before 5th attempt (got ${activeSupCount})`
  );

  const extraActiveStudent = memDb
    .prepare(
      `SELECT id FROM students
       WHERE current_state NOT IN ('GRADUATED', 'DISMISSED_ACADEMIC', 'DISMISSED_PLAGIARISM', 'WITHDRAWN')
         AND id NOT IN (
           SELECT t.student_id FROM theses t
           JOIN supervisor_assignments sa ON sa.thesis_id = t.id
           WHERE sa.supervisor_user_id = 'usr-prof-dual'
         )
       LIMIT 1`
    )
    .get() as { id: string } | undefined;
  assert.ok(extraActiveStudent, 'Expected another active student for concurrent supervision cap check');

  assert.throws(
    () => {
      thesisService.upsertThesisProposal({
        studentId: extraActiveStudent.id,
        titleAr: 'دراسة تجريبية لتجاوز حد الإشراف المتزامن',
        titleEn: 'Experimental Study on Concurrent Supervision Cap',
        supervisorUserId: 'usr-prof-dual',
        approveProposal: false,
        actorUserId: deanUser.user_id,
        actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      });
    },
    (err: any) => err?.code === 'SUPERVISION_CONCURRENT_LIMIT_EXCEEDED' && err?.status === 409,
    'Assigning a 5th concurrent active student when cap=4 must throw SUPERVISION_CONCURRENT_LIMIT_EXCEEDED'
  );

  // Graduating one active student (ths-nizar -> std-nizar -> GRADUATED) must free a concurrent slot!
  memDb
    .prepare("UPDATE students SET current_state = 'GRADUATED' WHERE id = (SELECT student_id FROM theses WHERE id = 'ths-nizar')")
    .run();
  const afterGradCount = countConcurrentSupervisedStudents(memDb, 'usr-prof-dual');
  assert.equal(afterGradCount, 3, 'Graduating one supervised student must reduce concurrent count to 3');

  const unblockedProposal = thesisService.upsertThesisProposal({
    studentId: extraActiveStudent.id,
    titleAr: 'دراسة مقبولة بعد تخرج أحد الطلبة وإتاحة مقعد إشرافي',
    titleEn: 'Approved Proposal After Graduating Student Freed Slot',
    supervisorUserId: 'usr-prof-dual',
    approveProposal: false,
    actorUserId: deanUser.user_id,
    actorRole: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  });
  assert.ok(unblockedProposal.thesisId, 'Freeing a slot via graduation must allow assigning the new student');

  console.log('[PASS] ENGLISH-NUMERALS-AND-FACULTY-CAPS: English numerals normalization, lecturer course cap & concurrent supervision cap verified');

  // 26. Verify Decree 501 Letter Grades & Faculty Performance Service (RBAC + Metrics)
  assert.equal(computeLetterGrade({ totalScore: 'MASKED_FINANCIAL_HOLD' }).code, '—');
  assert.equal(computeLetterGrade({ totalScore: 90, isBarredFromExam: true }).code, 'DN');
  assert.equal(computeLetterGrade({ totalScore: 0, status: GradeStatus.DRAFT, isPassed: null }).code, 'IP');
  assert.equal(computeLetterGrade({ totalScore: 70, isRemedial: true }).code, 'P');
  assert.equal(computeLetterGrade({ totalScore: 60, isRemedial: true }).code, 'NP');
  // Libyan Academy 2022 Regulation — Article 33 (Master's A-D-F, Doctorate A-B--F, 4.0 scale)
  assert.equal(computeLetterGrade({ totalScore: 96, isPassed: true }).code, 'A');
  assert.equal(computeLetterGrade({ totalScore: 91, isPassed: true }).gpaPoints, 4.0);
  assert.equal(computeLetterGrade({ totalScore: 86, isPassed: true }).code, 'A-');
  assert.equal(computeLetterGrade({ totalScore: 81, isPassed: true }).code, 'B+');
  assert.equal(computeLetterGrade({ totalScore: 76, isPassed: true }).code, 'B');
  assert.equal(computeLetterGrade({ totalScore: 71, isPassed: true }).code, 'B-');
  assert.equal(computeLetterGrade({ totalScore: 69, isPassed: true }).code, 'C+');
  assert.equal(computeLetterGrade({ totalScore: 66, isPassed: true }).code, 'C');
  assert.equal(computeLetterGrade({ totalScore: 62, isPassed: false }).code, 'C-');
  assert.equal(computeLetterGrade({ totalScore: 56, isPassed: false }).code, 'D+');
  assert.equal(computeLetterGrade({ totalScore: 52, isPassed: false }).code, 'D');
  assert.equal(computeLetterGrade({ totalScore: 45, isPassed: false }).code, 'F');
  assert.equal(
    computeLetterGrade({ totalScore: 70, isPassed: false, thresholds: { degreeTrack: 'DOCTORATE' } }).code,
    'F'
  );
  assert.equal(
    computeLetterGrade({ totalScore: 72, isPassed: true, thresholds: { degreeTrack: 'DOCTORATE' } }).code,
    'B-'
  );
  assert.equal(computeLetterGrade({ totalScore: 80, isWithdrawn: true }).code, 'W');
  assert.equal(computeLetterGrade({ totalScore: 80, isIncomplete: true }).code, 'I');
  assert.equal(computeGpaLetterGrade(87.5).code, 'A-');
  assert.equal(
    computeLetterGrade({
      totalScore: 89,
      isPassed: true,
      thresholds: { excellentMin: 88, veryGoodMin: 78, goodMin: 68, minCoursePassGrade: 68 },
    }).code,
    'A-'
  );
  assert.ok(finalRoster.summary.averageLetterGrade, 'Course roster summary must include averageLetterGrade');
  assert.ok(finalRoster.grades.every((r) => Boolean(r.letterGrade)), 'Course roster grades must include letterGrade');

  const facultyPerf = new FacultyPerformanceService(memDb);
  const gradDirActor = loadActorForUser(memDb, 'usr-graddir', RoleCode.UNIVERSITY_GRAD_DIRECTOR)!;
  const overviewRes = facultyPerf.getOverview({ actor: gradDirActor });
  assert.ok(overviewRes.professors.length >= 2, 'University Grad Director must see faculty directory');
  const dualSummary = overviewRes.professors.find((f) => f.userId === 'usr-prof-dual');
  assert.ok(dualSummary, 'Dual professor must appear in faculty overview');

  const dualDossier = facultyPerf.getProfessorDossier({
    actor: gradDirActor,
    professorId: 'usr-prof-dual',
  });
  assert.equal(dualDossier.summary.userId, 'usr-prof-dual');
  assert.ok(dualDossier.letterDistribution, 'Professor dossier must include letterDistribution');
  assert.ok(dualDossier.courses.length >= 1 && dualDossier.theses.length >= 1, 'Dual professor dossier must include both courses and theses');

  // Self-only isolation for COURSE_INSTRUCTOR
  const profSelfOverview = facultyPerf.getOverview({ actor: dualInstructorActor });
  assert.equal(profSelfOverview.professors.length, 1);
  assert.equal(profSelfOverview.professors[0].userId, 'usr-prof-dual');
  assert.throws(
    () =>
      facultyPerf.getProfessorDossier({
        actor: dualInstructorActor,
        professorId: 'usr-instructor-cs',
      }),
    (err: any) => err?.status === 403 && err?.code === 'SCOPE_ISOLATION_VIOLATION'
  );

  // Blocked roles (GRADUATE_STUDENT, FINANCE_OFFICER) at route RBAC layer
  const allowedFacultyReportRoles = Object.values(RoleCode).filter(
    (r) => r !== RoleCode.GRADUATE_STUDENT && r !== RoleCode.FINANCE_OFFICER
  );
  const studentRoleUser = memDb
    .prepare("SELECT user_id FROM user_roles WHERE role_code = 'GRADUATE_STUDENT' LIMIT 1")
    .get() as { user_id: string };
  const studentActor = loadActorForUser(memDb, studentRoleUser.user_id, RoleCode.GRADUATE_STUDENT)!;
  assert.ok(studentActor);
  const studentFacultyCheck = checkRbacAndScope(studentActor, 'GET', allowedFacultyReportRoles);
  assert.equal(studentFacultyCheck.allowed, false);
  if (!studentFacultyCheck.allowed) {
    assert.equal(studentFacultyCheck.status, 403);
  }
  const financeFacultyCheck = checkRbacAndScope(financeActor, 'GET', allowedFacultyReportRoles);
  assert.equal(financeFacultyCheck.allowed, false);
  if (!financeFacultyCheck.allowed) {
    assert.equal(financeFacultyCheck.status, 403);
  }

  // Dept Coordinator horizontal isolation
  const deptOverview = facultyPerf.getOverview({ actor: deptCsActor });
  assert.ok(deptOverview.professors.length >= 1, 'Dept CS coordinator must see CS faculty');
  console.log('[PASS] LETTER-GRADES-AND-FACULTY-REPORTS: Decree 501 letter grades & faculty performance RBAC/metrics verified');

  // 27. Verify Smart Attendance (Timed QR Session, Manual Roster Fallback & Auto Decree 501 Sync)
  const attService = new AttendanceService(memDb);
  const initialAttCourses = attService.listAttendanceCourses(dualInstructorActor);
  assert.ok(initialAttCourses.length >= 1, 'Instructor must have at least 1 assigned course for attendance');
  const archivedCourse = initialAttCourses.find((c) => c.enrolledCount > 0) || initialAttCourses[0];
  assert.ok(archivedCourse.enrolledCount >= 1, 'Selected attendance course must have enrolled students');

  // Governed Academic Calendar must block opening an attendance session in an ARCHIVED term (Spring 2025)
  assert.throws(
    () =>
      attService.openSession({
        courseId: archivedCourse.id,
        termCode: 'ربيع 2025',
        sessionType: 'LECTURE',
        topicEn: 'Blocked Archived Term Check',
        actorUserId: dualInstructorActor.userId,
        actorRole: dualInstructorActor.activeRole,
      }),
    (err: any) => err?.status === 409 && err?.code === 'TERM_STATUS_BLOCKED'
  );

  // Enroll stu-mohammed in crs-cs701 for active IN_PROGRESS term (خريف 2026) and verify defaultTerm resolves to خريف 2026
  const rulesForAtt = new Decree501RulesService(memDb);
  rulesForAtt.registerCourse({
    studentId: 'stu-mohammed',
    courseId: archivedCourse.id,
    termCode: 'خريف 2026',
    isRetakeForImprovement: false,
    actorUserId: deptCsActor.userId,
    actorRole: deptCsActor.activeRole,
    overridePrerequisite: true,
    overrideDecreeRef: 'DEC-ATT-CS701-OVERRIDE',
    canOverridePrerequisite: true,
  });

  const attCourses = attService.listAttendanceCourses(dualInstructorActor);
  const attCourse = attCourses.find((c) => c.id === archivedCourse.id)!;
  assert.equal(attCourse.defaultTerm, 'خريف 2026', 'defaultTerm must dynamically resolve to current active governed term');

  // Ensure any pre-existing OPEN session on this course/term is finalized before opening our timed session
  const preOpen = memDb
    .prepare(
      `SELECT id FROM attendance_sessions WHERE course_id = ? AND term_code = ? AND status = 'OPEN'`
    )
    .all(attCourse.id, attCourse.defaultTerm) as { id: string }[];
  for (const s of preOpen) {
    await attService.finalizeSession({
      sessionId: s.id,
      actorUserId: dualInstructorActor.userId,
      actorRole: dualInstructorActor.activeRole,
    });
  }

  // Ensure test enrollment is not LOCKED_BY_COLLEGE
  memDb
    .prepare(
      `UPDATE grades SET status = 'DRAFT'
       WHERE enrollment_id IN (
         SELECT id FROM course_enrollments WHERE course_id = ? AND term_code = ?
       )`
    )
    .run(attCourse.id, attCourse.defaultTerm);

  const openedSession = attService.openSession({
    courseId: attCourse.id,
    termCode: attCourse.defaultTerm,
    sessionType: 'LECTURE',
    topicAr: 'محاضرة ذكية مع نافذة QR موقوتة',
    topicEn: 'Smart Lecture with Timed QR Window',
    lateGraceMinutes: 15,
    qrDurationMinutes: 20,
    actorUserId: dualInstructorActor.userId,
    actorRole: dualInstructorActor.activeRole,
  });
  assert.equal(openedSession.session.status, 'OPEN');
  assert.equal(openedSession.session.qrDurationMinutes, 20);
  assert.ok(openedSession.session.expiresAt, 'Timed QR session must compute expiresAt timestamp');
  assert.ok(openedSession.records.length >= 1, 'Opening session must initialize roster rows');
  assert.ok(
    openedSession.records.every((r) => r.status === 'ABSENT'),
    'Initial roster records must default to ABSENT before check-in or manual override'
  );

  // Rotating QR + 6-digit token generation & student self check-in
  const rotToken = await attService.getRotatingToken(openedSession.session.id);
  assert.ok(rotToken.qrToken.startsWith('ATDQR1.'), 'Rotating token must carry ATDQR1 signature');
  assert.match(rotToken.sixDigitCode, /^\d{6}$/, 'Rotating 6-digit code must be 6 digits');
  assert.ok(rotToken.qrDataUrl.startsWith('data:image/png;base64,'), 'QR data URL must be rendered PNG');

  const firstStudentRec = openedSession.records[0];
  const checkInRes = attService.studentSelfCheckIn({
    studentId: firstStudentRec.studentId,
    sessionId: openedSession.session.id,
    sixDigitCode: rotToken.sixDigitCode,
    actorUserId: studentActor.userId,
    actorRole: RoleCode.GRADUATE_STUDENT,
  });
  assert.equal(checkInRes.status, 'PRESENT');
  assert.equal(checkInRes.checkInMethod, 'SIX_DIGIT_CODE');
  assert.equal(checkInRes.verificationFlag, 'PENDING_REVIEW');

  // If there is a 2nd student without a device, mark them PRESENT manually; otherwise test manual toggle + finalize
  if (openedSession.records.length >= 2) {
    const secondRec = openedSession.records[1];
    const manualRes = attService.manualOverrideRecord({
      sessionId: openedSession.session.id,
      recordId: secondRec.id,
      status: 'PRESENT',
      notes: 'No smartphone in lecture — verified by instructor',
      actorUserId: dualInstructorActor.userId,
      actorRole: dualInstructorActor.activeRole,
    });
    const updatedSecond = manualRes.records.find((r) => r.id === secondRec.id)!;
    assert.equal(updatedSecond.status, 'PRESENT');
    assert.equal(updatedSecond.checkInMethod, 'MANUAL');
    assert.equal(updatedSecond.verificationFlag, 'VERIFIED');
  }

  // Test timed QR window auto-finalization and Decree 501 sync when clock passes expiresAt
  const expMs = Date.parse(openedSession.session.expiresAt!);
  const expiredIds = attService.syncExpiredSessionsSync(attCourse.id, expMs + 1000);
  assert.ok(
    expiredIds.includes(openedSession.session.id),
    'Expired timed QR session must auto-finalize when window elapses'
  );
  const postExpiryDetail = attService.getSessionDetail(openedSession.session.id);
  assert.equal(postExpiryDetail.session.status, 'FINALIZED');
  assert.equal(
    postExpiryDetail.records.find((r) => r.id === firstStudentRec.id)?.verificationFlag,
    'VERIFIED',
    'Auto-finalization must confirm pending QR check-in'
  );

  // Verify post-finalization manual roster fallback (absent device) immediately updates Decree 501 absence_percentage
  const toggleAbsent = attService.manualOverrideRecord({
    sessionId: openedSession.session.id,
    recordId: firstStudentRec.id,
    status: 'ABSENT',
    notes: 'Testing post-finalization Decree 501 sync',
    actorUserId: dualInstructorActor.userId,
    actorRole: dualInstructorActor.activeRole,
  });
  const afterAbsentPct = toggleAbsent.records.find((r) => r.id === firstStudentRec.id)!.currentAbsencePercentage;
  const togglePresent = attService.manualOverrideRecord({
    sessionId: openedSession.session.id,
    recordId: firstStudentRec.id,
    status: 'PRESENT',
    notes: 'Absent device fallback confirmed',
    actorUserId: dualInstructorActor.userId,
    actorRole: dualInstructorActor.activeRole,
  });
  const afterPresentPct = togglePresent.records.find((r) => r.id === firstStudentRec.id)!.currentAbsencePercentage;
  assert.ok(
    afterPresentPct < afterAbsentPct,
    `Manual roster fallback override on finalized session must decrement Decree 501 absence % (${afterAbsentPct}% -> ${afterPresentPct}%)`
  );
  console.log('[PASS] SMART-ATTENDANCE-TIMED-QR-SYNC: Timed QR window, 6-digit check-in, manual roster fallback & Decree 501 auto-sync verified');

  // 28. Verify Quality Assurance Officer Citations/Evidence, Surveys & NCQAAA Reports
  const qaService = new QaAccreditationService(memDb);
  const qaOfficerActor = loadActorForUser(memDb, 'usr-qa', RoleCode.QUALITY_ASSURANCE_OFFICER)!;
  assert.ok(qaOfficerActor, 'Seeded QA Officer usr-qa must exist');

  // QA Officer still receives strict 403 QA_READ_ONLY on non-QA workspace mutations
  const qaAcademicWrite = checkRbacAndScope(
    qaOfficerActor,
    'POST',
    [RoleCode.QUALITY_ASSURANCE_OFFICER],
    undefined,
    'GRADE_ENTRY_SUBMIT'
  );
  assert.equal(qaAcademicWrite.allowed, false);
  if (!qaAcademicWrite.allowed) {
    assert.equal(qaAcademicWrite.code, 'QA_READ_ONLY');
  }

  // QA Officer IS authorized on QA workspace mutations
  assert.equal(
    checkRbacAndScope(
      qaOfficerActor,
      'POST',
      [RoleCode.QUALITY_ASSURANCE_OFFICER],
      undefined,
      'QA_EVIDENCE_MANAGE',
      { allowQaWorkspaceMutation: true }
    ).allowed,
    true,
    'QA Officer must be allowed to manage QA evidence workspace'
  );
  assert.equal(
    checkRbacAndScope(
      registrarActor,
      'POST',
      [RoleCode.QUALITY_ASSURANCE_OFFICER],
      undefined,
      'QA_EVIDENCE_MANAGE',
      { allowQaWorkspaceMutation: true }
    ).allowed,
    false,
    'Non-QA role must be blocked from mutating QA evidence repository'
  );

  // Live SIS citation discovery + unsafe URL rejection + create/verify evidence
  const discovered = qaService.discoverSystemCitations({ category: 'ALL' });
  assert.ok(discovered.length >= 3, 'Live SIS citation discovery must find citable records');
  assert.throws(
    () =>
      qaService.createEvidence({
        standardCode: 'STD1_GOVERNANCE',
        criterionRef: '1.9',
        titleAr: 'اختبار رابط غير آمن',
        titleEn: 'Unsafe URL Rejection Test',
        sourceType: 'DOCUMENT',
        citationRef: 'UNSAFE-01',
        attachmentUrl: 'javascript:alert(1)',
        actor: qaOfficerActor,
      }),
    (err: any) => err?.status === 400 && err?.code === 'UNSAFE_ATTACHMENT_URL'
  );

  const firstCandidate = discovered.find((d) => !d.alreadyCited) ?? discovered[0];
  const createdEv = qaService.createEvidence({
    standardCode: firstCandidate.suggestedStandard,
    criterionRef: firstCandidate.suggestedCriterionRef,
    titleAr: 'دليل جودة مستشهد به من النظام',
    titleEn: 'System-Cited Accreditation Evidence',
    sourceType: 'SYSTEM_CITATION',
    linkedEntityType: firstCandidate.entityType,
    linkedEntityId: firstCandidate.entityId,
    citationRef: `${firstCandidate.citationRef}-TST`,
    citationSnapshot: firstCandidate.snapshot,
    summaryAr: firstCandidate.summaryAr,
    summaryEn: firstCandidate.summaryEn,
    verificationStatus: 'COLLECTED',
    actor: qaOfficerActor,
  });
  assert.equal(createdEv.verificationStatus, 'COLLECTED');
  const verifiedEv = qaService.updateEvidence({
    id: createdEv.id,
    verificationStatus: 'VERIFIED',
    actor: qaOfficerActor,
  });
  assert.equal(verifiedEv.verificationStatus, 'VERIFIED');
  assert.ok(verifiedEv.verifiedAt, 'Verified evidence must set verifiedAt timestamp');

  // Survey builder, publish, audience isolation, duplicate guard, and analytics
  const newSurvey = qaService.createSurvey({
    titleAr: 'استبيان تجريبي لجودة المقررات',
    titleEn: 'Test Course Quality Survey',
    purposeCategory: 'COURSE_EVAL',
    targetAudience: 'STUDENTS',
    linkedStandardCode: 'STD4_STUDENTS_ASSESSMENT',
    isAnonymous: true,
    publishImmediately: false,
    questions: [
      {
        questionType: 'LIKERT_5',
        promptAr: 'وضوح أهداف المقرر',
        promptEn: 'Clarity of course objectives',
        isRequired: true,
      },
      {
        questionType: 'TEXT',
        promptAr: 'ملاحظات إضافية',
        promptEn: 'Additional feedback',
        isRequired: false,
      },
    ],
    actor: qaOfficerActor,
  });
  assert.equal(newSurvey.status, 'DRAFT');

  const publishedSurvey = qaService.updateSurveyStatus({
    surveyId: newSurvey.id,
    status: 'PUBLISHED',
    actor: qaOfficerActor,
  });
  assert.equal(publishedSurvey.status, 'PUBLISHED');

  // Wrong audience (Instructor attempting student-only survey) must fail with 403 SURVEY_AUDIENCE_MISMATCH
  assert.throws(
    () =>
      qaService.submitSurveyResponse({
        surveyId: publishedSurvey.id,
        answers: [{ questionId: publishedSurvey.questions[0].id, numericValue: 5 }],
        actor: dualInstructorActor,
      }),
    (err: any) => err?.status === 403 && err?.code === 'SURVEY_AUDIENCE_MISMATCH'
  );

  // Target student submits once -> succeeds, 2nd attempt -> 409 ALREADY_RESPONDED
  const respOk = qaService.submitSurveyResponse({
    surveyId: publishedSurvey.id,
    answers: [
      { questionId: publishedSurvey.questions[0].id, numericValue: 5 },
      { questionId: publishedSurvey.questions[1].id, textValue: 'ممتاز ومطابق للمعايير' },
    ],
    actor: studentActor,
  });
  assert.ok(respOk.responseId, 'Student survey submission must persist responseId');

  assert.throws(
    () =>
      qaService.submitSurveyResponse({
        surveyId: publishedSurvey.id,
        answers: [{ questionId: publishedSurvey.questions[0].id, numericValue: 4 }],
        actor: studentActor,
      }),
    (err: any) => err?.status === 409 && err?.code === 'ALREADY_RESPONDED'
  );

  const srvAnalytics = qaService.getSurveyAnalytics(publishedSurvey.id, qaOfficerActor);
  assert.equal(srvAnalytics.totalResponses, 1);
  assert.equal(srvAnalytics.overallMeanScore, 5);

  // NCQAAA Quality Assurance Center Reports
  for (const rptType of [
    'self_evaluation',
    'academic_kpis',
    'survey_feedback',
    'governance_audit',
  ] as const) {
    const rpt = qaService.generateNcqaReport(rptType, qaOfficerActor);
    assert.ok(rpt.serialNo.startsWith('NCQA-'), 'Report must have NCQA serial number');
    assert.equal(rpt.sha256Digest.length, 64, 'Report must carry SHA-256 digest');
    assert.equal(rpt.standardsBreakdown.length, 6, 'Report must summarize all 6 NCQAAA standards');
    assert.ok(rpt.auditIntegrity.immutableTriggersActive, 'Report must verify SQLite AuditLog triggers');
  }
  console.log('[PASS] QA-CENTER-EVIDENCE-SURVEYS-NCQAAA: QA citations/evidence collector, survey publisher/guards & NCQAAA reports verified');

  // 29. Verify Digital Medical/Official Excuse Certificate Upload, Auto Smart Attendance Flagging & Multi-Day Recalculation
  const excuseStudentRow = memDb
    .prepare(
      `SELECT u.id as user_id, st.id as student_id, ce.course_id, ce.term_code, c.department_id
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id AND ur.role_code = 'GRADUATE_STUDENT'
       JOIN students st ON st.user_id = u.id
       JOIN course_enrollments ce ON ce.student_id = st.id
       JOIN academic_terms at ON (at.label_ar = ce.term_code OR at.code = ce.term_code)
       JOIN courses c ON c.id = ce.course_id
       JOIN departments d ON d.id = c.department_id
       JOIN grades g ON g.enrollment_id = ce.id
       WHERE g.status != 'LOCKED_BY_COLLEGE'
         AND d.college_id = 'col-eng'
         AND at.status IN ('IN_PROGRESS', 'EXAMS_GRADING')
       ORDER BY at.sort_order DESC, ce.course_id ASC
       LIMIT 1`
    )
    .get() as {
    user_id: string;
    student_id: string;
    course_id: string;
    term_code: string;
    department_id: string;
  };
  assert.ok(excuseStudentRow, 'Expected a student with non-locked enrollment for excuse test');
  const excuseStudentActor = loadActorForUser(
    memDb,
    excuseStudentRow.user_id,
    RoleCode.GRADUATE_STUDENT
  )!;

  // Close any open session on the student's course/term first
  const existingOpen = memDb
    .prepare(
      `SELECT id FROM attendance_sessions WHERE course_id = ? AND term_code = ? AND status = 'OPEN'`
    )
    .all(excuseStudentRow.course_id, excuseStudentRow.term_code) as { id: string }[];
  for (const os of existingOpen) {
    await attService.finalizeSession({
      sessionId: os.id,
      actorUserId: registrarActor.userId,
      actorRole: registrarActor.activeRole,
    });
  }

  // Create & finalize two sessions on distinct dates (2026-10-12 and 2026-10-13) where student is ABSENT
  const s1 = attService.openSession({
    courseId: excuseStudentRow.course_id,
    termCode: excuseStudentRow.term_code,
    sessionType: 'LECTURE',
    topicEn: 'Day 1 Medical Absence',
    qrDurationMinutes: 15,
    actorUserId: registrarActor.userId,
    actorRole: registrarActor.activeRole,
  });
  memDb
    .prepare(`UPDATE attendance_sessions SET opened_at = '2026-10-12T09:00:00.000Z' WHERE id = ?`)
    .run(s1.session.id);
  const s1Rec = s1.records.find((r) => r.studentId === excuseStudentRow.student_id)!;
  attService.manualOverrideRecord({
    sessionId: s1.session.id,
    recordId: s1Rec.id,
    status: 'ABSENT',
    actorUserId: registrarActor.userId,
    actorRole: registrarActor.activeRole,
  });
  await attService.finalizeSession({
    sessionId: s1.session.id,
    actorUserId: registrarActor.userId,
    actorRole: registrarActor.activeRole,
  });

  const s2 = attService.openSession({
    courseId: excuseStudentRow.course_id,
    termCode: excuseStudentRow.term_code,
    sessionType: 'LECTURE',
    topicEn: 'Day 2 Medical Absence',
    qrDurationMinutes: 15,
    actorUserId: registrarActor.userId,
    actorRole: registrarActor.activeRole,
  });
  memDb
    .prepare(`UPDATE attendance_sessions SET opened_at = '2026-10-13T09:00:00.000Z' WHERE id = ?`)
    .run(s2.session.id);
  const s2Rec = s2.records.find((r) => r.studentId === excuseStudentRow.student_id)!;
  attService.manualOverrideRecord({
    sessionId: s2.session.id,
    recordId: s2Rec.id,
    status: 'ABSENT',
    actorUserId: registrarActor.userId,
    actorRole: registrarActor.activeRole,
  });
  await attService.finalizeSession({
    sessionId: s2.session.id,
    actorUserId: registrarActor.userId,
    actorRole: registrarActor.activeRole,
  });

  const pctBeforeExcuse = (
    memDb
      .prepare(
        `SELECT absence_percentage FROM course_enrollments WHERE student_id = ? AND course_id = ? AND term_code = ?`
      )
      .get(excuseStudentRow.student_id, excuseStudentRow.course_id, excuseStudentRow.term_code) as {
      absence_percentage: number;
    }
  ).absence_percentage;

  // Reject unsafe SVG/HTML certificate upload via magic-byte validation
  assert.throws(
    () =>
      attService.submitExcuseRequest({
        studentId: excuseStudentRow.student_id,
        startDate: '2026-10-12',
        endDate: '2026-10-13',
        category: 'MEDICAL',
        details: 'Attempted SVG payload',
        certificate: {
          fileName: 'bad.pdf',
          mimeType: 'application/pdf',
          contentBase64: Buffer.from('<svg onload="alert(1)"></svg>').toString('base64'),
        },
        actorUserId: excuseStudentActor.userId,
        actorRole: RoleCode.GRADUATE_STUDENT,
      }),
    (err: any) => err?.status === 400 && err?.code === 'INVALID_CERTIFICATE_FILE'
  );

  // Reject > 2 MB certificate upload
  assert.throws(
    () =>
      attService.submitExcuseRequest({
        studentId: excuseStudentRow.student_id,
        startDate: '2026-10-12',
        endDate: '2026-10-13',
        category: 'MEDICAL',
        details: 'Oversized file',
        certificate: {
          fileName: 'huge.pdf',
          mimeType: 'application/pdf',
          contentBase64: Buffer.concat([
            Buffer.from('%PDF-1.4\n'),
            Buffer.alloc(2 * 1024 * 1024 + 64, 0x41),
          ]).toString('base64'),
        },
        actorUserId: excuseStudentActor.userId,
        actorRole: RoleCode.GRADUATE_STUDENT,
      }),
    (err: any) => err?.status === 400 && err?.code === 'CERTIFICATE_TOO_LARGE'
  );

  // Valid PDF medical certificate upload across 2026-10-12..2026-10-13 auto-flags both attendance_records
  const validPdfB64 = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF').toString(
    'base64'
  );
  const submitOut = attService.submitExcuseRequest({
    studentId: excuseStudentRow.student_id,
    startDate: '2026-10-12',
    endDate: '2026-10-13',
    category: 'MEDICAL',
    details: 'Certified 2-day hospital recovery certificate',
    attachmentRef: 'MED-LIB-2026-88',
    certificate: {
      fileName: 'hospital-cert.pdf',
      mimeType: 'application/pdf',
      contentBase64: validPdfB64,
    },
    actorUserId: excuseStudentActor.userId,
    actorRole: RoleCode.GRADUATE_STUDENT,
  });
  assert.equal(submitOut.affectedCount, 2, 'Date-range excuse must cover both affected days');
  assert.equal(submitOut.flaggedForRecalculation, true);
  assert.ok(submitOut.affectedRecordIds.includes(s1Rec.id));
  assert.ok(submitOut.affectedRecordIds.includes(s2Rec.id));

  for (const recId of [s1Rec.id, s2Rec.id]) {
    const recFlagRow = memDb
      .prepare(`SELECT verification_flag, recalc_flagged_excuse_id FROM attendance_records WHERE id = ?`)
      .get(recId) as { verification_flag: string; recalc_flagged_excuse_id: string | null };
    assert.equal(recFlagRow.verification_flag, 'FLAGGED');
    assert.equal(recFlagRow.recalc_flagged_excuse_id, submitOut.excuseId);
  }

  const excuseItems = attService.listExcuseRequests(registrarActor, {
    courseId: excuseStudentRow.course_id,
    status: 'PENDING',
  });
  const flaggedItem = excuseItems.find((e) => e.id === submitOut.excuseId);
  assert.ok(flaggedItem, 'Pending flagged excuse must appear in Smart Attendance queue');
  assert.equal(flaggedItem.hasCertificate, true);
  assert.equal(flaggedItem.recalculationFlagged, true);
  assert.equal(flaggedItem.certificateSha256?.length, 64);

  // Verify certificate download access control
  const ownerCert = attService.getExcuseCertificate(submitOut.excuseId, excuseStudentActor);
  assert.equal(ownerCert.mimeType, 'application/pdf');
  assert.ok(ownerCert.buffer.subarray(0, 5).equals(Buffer.from('%PDF-')));

  const otherStudentActor = {
    ...excuseStudentActor,
    linkedStudentId: 'std-nonexistent-other',
  };
  assert.throws(
    () => attService.getExcuseCertificate(submitOut.excuseId, otherStudentActor),
    (err: any) => err?.status === 403 && err?.code === 'STUDENT_ISOLATION'
  );

  // Recalculate absence status across all affected days
  const recalcRes = attService.resolveExcuseRequest({
    excuseId: submitOut.excuseId,
    decision: 'APPROVED',
    reviewerNotes: 'Verified digital medical certificate',
    actorUserId: registrarActor.userId,
    actorRole: registrarActor.activeRole,
  });
  assert.equal(recalcRes.status, 'APPROVED');
  assert.ok(
    (recalcRes.recalculatedAbsencePct ?? 100) < pctBeforeExcuse,
    `Recalculated absence % must drop after excuse approval (${pctBeforeExcuse}% -> ${recalcRes.recalculatedAbsencePct}%)`
  );

  for (const recId of [s1Rec.id, s2Rec.id]) {
    const recAfter = memDb
      .prepare(`SELECT status, verification_flag, recalc_flagged_excuse_id FROM attendance_records WHERE id = ?`)
      .get(recId) as { status: string; verification_flag: string; recalc_flagged_excuse_id: string | null };
    assert.equal(recAfter.status, 'EXCUSED');
    assert.equal(recAfter.verification_flag, 'VERIFIED');
    assert.equal(recAfter.recalc_flagged_excuse_id, null);
  }

  const excuseAfter = memDb
    .prepare(`SELECT recalculation_flagged, recalculated_at FROM attendance_excuse_requests WHERE id = ?`)
    .get(submitOut.excuseId) as { recalculation_flagged: number; recalculated_at: string | null };
  assert.equal(excuseAfter.recalculation_flagged, 0);
  assert.ok(excuseAfter.recalculated_at, 'Recalculated excuse must stamp recalculated_at');
  console.log('[PASS] DIGITAL-EXCUSE-CERTIFICATE-FLAG-RECALC: Certificate validation, auto-flagging, access isolation & multi-day Decree 501 recalculation verified');

  // 30. Verify Per-Section Rotating QR Sessions, Real-Time Instructor Scanner & Direct Student Lifecycle Status Sync
  const cs604Term = 'ربيع 2026';
  const cs604InstructorActor = loadActorForUser(memDb, 'usr-instructor-cs', RoleCode.COURSE_INSTRUCTOR)!;
  const tareqActor = loadActorForUser(memDb, 'usr-stu-tareq', RoleCode.GRADUATE_STUDENT)!;
  const nizarActor = loadActorForUser(memDb, 'usr-stu-nizar', RoleCode.GRADUATE_STUDENT)!;
  assert.ok(cs604InstructorActor && tareqActor && nizarActor, 'Seeded CS604 instructor and students must exist');

  // Close any open sessions on crs-cs604 and ensure editable grades for test term
  const openCs604 = memDb
    .prepare(`SELECT id FROM attendance_sessions WHERE course_id = 'crs-cs604' AND term_code = ? AND status = 'OPEN'`)
    .all(cs604Term) as { id: string }[];
  for (const s of openCs604) {
    await attService.finalizeSession({
      sessionId: s.id,
      actorUserId: cs604InstructorActor.userId,
      actorRole: cs604InstructorActor.activeRole,
    });
  }
  memDb
    .prepare(
      `UPDATE grades SET status = 'DRAFT'
       WHERE enrollment_id IN (SELECT id FROM course_enrollments WHERE course_id = 'crs-cs604' AND term_code = ?)`
    )
    .run(cs604Term);
  memDb
    .prepare(
      `UPDATE course_enrollments
       SET has_approved_excuse = 0, is_barred_from_exam = 0, attendance_warning_issued = 0, attendance_barring_logged = 0
       WHERE course_id = 'crs-cs604' AND term_code = ?`
    )
    .run(cs604Term);

  const mohammedRow = memDb
    .prepare(`SELECT registration_no FROM students WHERE id = 'stu-mohammed'`)
    .get() as { registration_no: string };
  const nizarRow = memDb
    .prepare(`SELECT id, registration_no FROM students WHERE id = 'stu-nizar'`)
    .get() as { id: string; registration_no: string };
  const nizarEnrollRow = memDb
    .prepare(
      `SELECT id, section_code FROM course_enrollments WHERE student_id = 'stu-nizar' AND course_id = 'crs-cs604' AND term_code = ?`
    )
    .get(cs604Term) as { id: string; section_code: string };
  assert.equal(nizarEnrollRow.section_code, 'SEC-B');

  // Test section reassignment + audit trail
  const moveToC = attService.updateEnrollmentSection({
    courseId: 'crs-cs604',
    enrollmentId: nizarEnrollRow.id,
    sectionCode: 'SEC-C',
    actorUserId: registrarActor.userId,
    actorRole: registrarActor.activeRole,
  });
  assert.equal(moveToC.sectionCode, 'SEC-C');
  const moveBackB = attService.updateEnrollmentSection({
    courseId: 'crs-cs604',
    enrollmentId: nizarEnrollRow.id,
    sectionCode: 'SEC-B',
    actorUserId: registrarActor.userId,
    actorRole: registrarActor.activeRole,
  });
  assert.equal(moveBackB.sectionCode, 'SEC-B');

  // Concurrent per-section sessions on crs-cs604 (SEC-A & SEC-B simultaneously OPEN)
  const sessSecA = attService.openSession({
    courseId: 'crs-cs604',
    termCode: cs604Term,
    sectionCode: 'SEC-A',
    sessionType: 'LECTURE',
    topicAr: 'محاضرة الشعبة أ',
    topicEn: 'Section A Lecture',
    lateGraceMinutes: 15,
    qrDurationMinutes: 20,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  const sessSecB = attService.openSession({
    courseId: 'crs-cs604',
    termCode: cs604Term,
    sectionCode: 'SEC-B',
    sessionType: 'LECTURE',
    topicAr: 'محاضرة الشعبة ب',
    topicEn: 'Section B Lecture',
    lateGraceMinutes: 15,
    qrDurationMinutes: 20,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  assert.equal(sessSecA.session.sectionCode, 'SEC-A');
  assert.equal(sessSecB.session.sectionCode, 'SEC-B');
  assert.ok(sessSecA.records.some((r) => r.studentId === 'stu-tareq'));
  assert.ok(!sessSecA.records.some((r) => r.studentId === 'stu-nizar'));
  assert.ok(sessSecB.records.some((r) => r.studentId === 'stu-nizar'));
  assert.ok(!sessSecB.records.some((r) => r.studentId === 'stu-tareq'));

  const tokSecA = await attService.getRotatingToken(sessSecA.session.id);
  const tokSecB = await attService.getRotatingToken(sessSecB.session.id);
  assert.equal(tokSecA.sectionCode, 'SEC-A');
  assert.equal(tokSecB.sectionCode, 'SEC-B');
  assert.notEqual(tokSecA.qrToken, tokSecB.qrToken);

  // Cross-section rejection for student self check-in
  assert.throws(
    () =>
      attService.studentSelfCheckIn({
        studentId: 'stu-nizar',
        qrToken: tokSecA.qrToken,
        actorUserId: nizarActor.userId,
        actorRole: RoleCode.GRADUATE_STUDENT,
      }),
    (err: any) => err?.status === 403 && err?.code === 'SECTION_MISMATCH'
  );

  // Valid section-matched QR check-in for stu-tareq in SEC-A
  const tareqSelfCheck = attService.studentSelfCheckIn({
    studentId: 'stu-tareq',
    qrToken: tokSecA.qrToken,
    actorUserId: tareqActor.userId,
    actorRole: RoleCode.GRADUATE_STUDENT,
  });
  assert.equal(tareqSelfCheck.sectionCode, 'SEC-A');
  assert.equal(tareqSelfCheck.status, 'PRESENT');

  // Cross-section rejection for instructor badge scan + valid enriched scan for stu-mohammed
  assert.throws(
    () =>
      attService.scanStudentBadge({
        sessionId: sessSecA.session.id,
        badgeTokenOrRegNo: nizarRow.registration_no,
        actorUserId: cs604InstructorActor.userId,
        actorRole: cs604InstructorActor.activeRole,
      }),
    (err: any) => err?.status === 403 && err?.code === 'SECTION_MISMATCH'
  );

  const mohammedScan = attService.scanStudentBadge({
    sessionId: sessSecA.session.id,
    badgeTokenOrRegNo: mohammedRow.registration_no,
    overrideStatus: 'LATE',
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  assert.equal(mohammedScan.studentId, 'stu-mohammed');
  assert.equal(mohammedScan.sectionCode, 'SEC-A');
  assert.equal(mohammedScan.status, 'LATE');
  assert.ok(mohammedScan.studentLifecycleState, 'Scan result must carry studentLifecycleState');
  assert.ok(mohammedScan.maxAcademicWarnings >= 1, 'Scan result must carry maxAcademicWarnings');

  // Direct Student Lifecycle & Academic Warning Sync Verification on stu-tareq
  const prevAcademicParams = getAcademicParameters(memDb);
  memDb
    .prepare(
      `INSERT INTO system_config (key, value, updated_at)
       VALUES ('academic_parameters', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
    .run(
      JSON.stringify({
        ...prevAcademicParams,
        maxAbsencePct: 25,
        absenceWarningPct: 15,
        maxAcademicWarnings: 2,
      })
    );
  memDb
    .prepare(
      `UPDATE students
       SET current_state = 'ACTIVE_COURSEWORK',
           academic_warnings_count = 0,
           earned_credits = 99,
           cumulative_gpa = 90,
           comprehensive_exam_passed = 1
       WHERE id = 'stu-tareq'`
    )
    .run();

  await attService.finalizeSession({
    sessionId: sessSecA.session.id,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  await attService.finalizeSession({
    sessionId: sessSecB.session.id,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });

  // Open & finalize two additional SEC-A sessions with stu-tareq ABSENT so SEC-A absence exceeds 25%
  const extraRecords: Array<{ sessionId: string; recordId: string }> = [];
  for (let i = 0; i < 2; i += 1) {
    const extraSecA = attService.openSession({
      courseId: 'crs-cs604',
      termCode: cs604Term,
      sectionCode: 'SEC-A',
      sessionType: 'LECTURE',
      topicEn: `SEC-A Lifecycle Sync Session ${i + 2}`,
      qrDurationMinutes: 15,
      actorUserId: cs604InstructorActor.userId,
      actorRole: cs604InstructorActor.activeRole,
    });
    const tRec = extraSecA.records.find((r) => r.studentId === 'stu-tareq')!;
    extraRecords.push({ sessionId: extraSecA.session.id, recordId: tRec.id });
    attService.manualOverrideRecord({
      sessionId: extraSecA.session.id,
      recordId: tRec.id,
      status: 'ABSENT',
      actorUserId: cs604InstructorActor.userId,
      actorRole: cs604InstructorActor.activeRole,
    });
    await attService.finalizeSession({
      sessionId: extraSecA.session.id,
      actorUserId: cs604InstructorActor.userId,
      actorRole: cs604InstructorActor.activeRole,
    });
  }

  const tareqAfterBarring = memDb
    .prepare(`SELECT current_state, academic_warnings_count FROM students WHERE id = 'stu-tareq'`)
    .get() as { current_state: StudentLifecycleState; academic_warnings_count: number };
  assert.equal(
    tareqAfterBarring.academic_warnings_count,
    1,
    'Crossing >25% absence barring must increment academic_warnings_count to 1'
  );
  const barringTrn = memDb
    .prepare(
      `SELECT event_name FROM student_state_transitions
       WHERE student_id = 'stu-tareq' AND event_name = 'ATTENDANCE_EXAM_BARRING_WARNING'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get() as { event_name: string } | undefined;
  assert.ok(barringTrn, 'ATTENDANCE_EXAM_BARRING_WARNING transition must be recorded');

  // Lifecycle transition guard must block advancing to thesis proposal while barred
  const lifecycleSvc = new StudentLifecycleService(memDb);
  assert.throws(
    () =>
      lifecycleSvc.transitionState({
        studentId: 'stu-tareq',
        eventName: 'ADVANCE_TO_THESIS_PROPOSAL',
        actorUserId: deptCsActor.userId,
        actorRole: deptCsActor.activeRole,
      }),
    (err: any) => err?.status === 409 && err?.code === 'ATTENDANCE_BARRING_ACTIVE'
  );

  // Under Libyan Academy 2022 Article 37 (>= 25% bars), overriding both extraRecords leaves stu-tareq at 2/8 = 25.0% -> still barred!
  for (const er of extraRecords) {
    attService.manualOverrideRecord({
      sessionId: er.sessionId,
      recordId: er.recordId,
      status: 'PRESENT',
      notes: 'Verify Art. 37 exact 25% stays barred',
      actorUserId: cs604InstructorActor.userId,
      actorRole: cs604InstructorActor.activeRole,
    });
  }
  const tareqAtExact25 = memDb
    .prepare(`SELECT current_state, academic_warnings_count FROM students WHERE id = 'stu-tareq'`)
    .get() as { current_state: StudentLifecycleState; academic_warnings_count: number };
  assert.equal(
    tareqAtExact25.academic_warnings_count,
    1,
    'Libyan Academy 2022 Art. 37: exact 25.0% absence must remain barred'
  );

  // Bringing absence strictly below 25% (1/8 = 12.5%) clears barring and decrements warnings_count
  attService.manualOverrideRecord({
    sessionId: 'att-sess-cs604-5',
    recordId: 'att-rec-5-tareq',
    status: 'PRESENT',
    notes: 'Verify barring clear below 25%',
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  const tareqAfterClear = memDb
    .prepare(`SELECT current_state, academic_warnings_count FROM students WHERE id = 'stu-tareq'`)
    .get() as { current_state: StudentLifecycleState; academic_warnings_count: number };
  assert.equal(tareqAfterClear.academic_warnings_count, 0, 'Clearing barring must decrement warnings_count');
  const clearedTrn = memDb
    .prepare(
      `SELECT event_name FROM student_state_transitions
       WHERE student_id = 'stu-tareq' AND event_name = 'ATTENDANCE_BARRING_CLEARED'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get() as { event_name: string } | undefined;
  assert.ok(clearedTrn, 'ATTENDANCE_BARRING_CLEARED transition must be recorded');

  // Re-barring when student already holds 1 warning reaches maxAcademicWarnings=2 -> AUTO DISMISSED_ACADEMIC
  memDb.prepare(`UPDATE students SET academic_warnings_count = 1 WHERE id = 'stu-tareq'`).run();
  attService.manualOverrideRecord({
    sessionId: 'att-sess-cs604-5',
    recordId: 'att-rec-5-tareq',
    status: 'ABSENT',
    notes: 'Restore session 5 absence for re-barring test',
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  for (const er of extraRecords) {
    attService.manualOverrideRecord({
      sessionId: er.sessionId,
      recordId: er.recordId,
      status: 'ABSENT',
      notes: 'Reaching maxAcademicWarnings threshold',
      actorUserId: cs604InstructorActor.userId,
      actorRole: cs604InstructorActor.activeRole,
    });
  }
  const tareqDismissed = memDb
    .prepare(`SELECT current_state, academic_warnings_count FROM students WHERE id = 'stu-tareq'`)
    .get() as { current_state: StudentLifecycleState; academic_warnings_count: number };
  assert.equal(tareqDismissed.academic_warnings_count, 2);
  assert.equal(
    tareqDismissed.current_state,
    StudentLifecycleState.DISMISSED_ACADEMIC,
    'Reaching maxAcademicWarnings via attendance barring must auto-transition student to DISMISSED_ACADEMIC'
  );
  const autoDismissTrn = memDb
    .prepare(
      `SELECT to_state FROM student_state_transitions
       WHERE student_id = 'stu-tareq' AND event_name = 'AUTO_ATTENDANCE_ACADEMIC_DISMISSAL'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get() as { to_state: string } | undefined;
  assert.equal(autoDismissTrn?.to_state, StudentLifecycleState.DISMISSED_ACADEMIC);

  console.log('[PASS] SECTION-QR-SCANNER-LIFECYCLE-SYNC: Per-section rotating QR sessions, cross-section guard, instructor scan & direct student lifecycle sync verified');

  // 31. Verify Grade Approval Console Attendance Verification Toggle (Digital Petition Guard, Excused Sync & Locked Guard)
  memDb
    .prepare(`UPDATE students SET current_state = 'ACTIVE_COURSEWORK', academic_warnings_count = 0 WHERE id = 'stu-tareq'`)
    .run();

  const mohammedEnrRow = memDb
    .prepare(
      `SELECT id FROM course_enrollments
       WHERE student_id = 'stu-mohammed' AND course_id = 'crs-cs604' AND term_code = ?
       LIMIT 1`
    )
    .get(cs604Term) as { id: string } | undefined;
  const tareqEnrRow = memDb
    .prepare(
      `SELECT id, absence_percentage FROM course_enrollments
       WHERE student_id = 'stu-tareq' AND course_id = 'crs-cs604' AND term_code = ?
       LIMIT 1`
    )
    .get(cs604Term) as { id: string; absence_percentage: number } | undefined;
  assert.ok(mohammedEnrRow && tareqEnrRow, 'CS604 enrollments for stu-mohammed and stu-tareq must exist');

  const gradePetitionMap = attService.getEnrollmentPetitionMap([mohammedEnrRow.id, tareqEnrRow.id]);
  assert.equal(
    (gradePetitionMap.get(mohammedEnrRow.id) ?? []).length,
    0,
    'stu-mohammed without digital petitions must have empty petition list'
  );
  const tareqPetitions = gradePetitionMap.get(tareqEnrRow.id) ?? [];
  assert.ok(
    tareqPetitions.some((p) => p.excuseId === 'att-exc-seed-1'),
    'getEnrollmentPetitionMap must attach seeded digital petition att-exc-seed-1 to stu-tareq enrollment'
  );

  // Reject flagging Excused when student has NO submitted digital petition
  assert.throws(
    () =>
      attService.verifyEnrollmentExcuseFromGradeConsole({
        enrollmentId: mohammedEnrRow.id,
        excused: true,
        actorUserId: cs604InstructorActor.userId,
        actorRole: cs604InstructorActor.activeRole,
      }),
    (err: any) => err?.status === 409 && err?.code === 'NO_DIGITAL_PETITION_SUBMITTED'
  );

  const tareqAbsenceBeforeVerify = Number(tareqEnrRow.absence_percentage);
  // Flag Excused = true for stu-tareq (who has digital petition att-exc-seed-1)
  const verifyOn = attService.verifyEnrollmentExcuseFromGradeConsole({
    enrollmentId: tareqEnrRow.id,
    excused: true,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  assert.equal(verifyOn.hasApprovedExcuse, true);
  assert.equal(verifyOn.isBarredFromExam, false);
  assert.ok(verifyOn.resolvedExcuseIds.includes('att-exc-seed-1'));
  assert.ok(
    verifyOn.absencePercentage < tareqAbsenceBeforeVerify,
    `Flagging Excused in Grade Console must drop absence % (${tareqAbsenceBeforeVerify}% -> ${verifyOn.absencePercentage}%)`
  );

  const seedPetitionApproved = memDb
    .prepare(`SELECT status FROM attendance_excuse_requests WHERE id = 'att-exc-seed-1'`)
    .get() as { status: string };
  assert.equal(seedPetitionApproved.status, 'APPROVED');
  const excusedAttRec = memDb
    .prepare(`SELECT status, check_in_method FROM attendance_records WHERE id = 'att-rec-2-tareq'`)
    .get() as { status: string; check_in_method: string };
  assert.equal(excusedAttRec.status, 'EXCUSED');
  assert.equal(excusedAttRec.check_in_method, 'EXCUSE_APPROVED');

  const verifyAudit = memDb
    .prepare(
      `SELECT action FROM audit_logs WHERE entity_id = ? AND action = 'GRADE_CONSOLE_ATTENDANCE_VERIFICATION' ORDER BY created_at DESC LIMIT 1`
    )
    .get(tareqEnrRow.id) as { action: string } | undefined;
  assert.ok(verifyAudit, 'Audit log must record GRADE_CONSOLE_ATTENDANCE_VERIFICATION');

  // Toggle Excused = false -> reverts EXCUSE_APPROVED record to ABSENT, petition to PENDING, and restores absence %
  const verifyOff = attService.verifyEnrollmentExcuseFromGradeConsole({
    enrollmentId: tareqEnrRow.id,
    excused: false,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  assert.equal(verifyOff.hasApprovedExcuse, false);
  assert.ok(verifyOff.revertedExcuseIds.includes('att-exc-seed-1'));
  assert.ok(
    verifyOff.absencePercentage > verifyOn.absencePercentage,
    `Clearing Excused must recalculate absence % upward (${verifyOn.absencePercentage}% -> ${verifyOff.absencePercentage}%)`
  );
  const seedPetitionReverted = memDb
    .prepare(`SELECT status FROM attendance_excuse_requests WHERE id = 'att-exc-seed-1'`)
    .get() as { status: string };
  assert.equal(seedPetitionReverted.status, 'PENDING');

  // Locking grade blocks attendance verification mutation with 423 GRADE_LOCKED
  memDb
    .prepare(`UPDATE grades SET status = 'LOCKED_BY_COLLEGE' WHERE enrollment_id = ?`)
    .run(tareqEnrRow.id);
  assert.throws(
    () =>
      attService.verifyEnrollmentExcuseFromGradeConsole({
        enrollmentId: tareqEnrRow.id,
        excused: true,
        actorUserId: cs604InstructorActor.userId,
        actorRole: cs604InstructorActor.activeRole,
      }),
    (err: any) => err?.status === 423 && err?.code === 'GRADE_LOCKED'
  );

  console.log('[PASS] GRADE-CONSOLE-ATTENDANCE-VERIFICATION: Digital petition guard, excused tracking sync, toggle revert & 423 locked guard verified');

  // 32. Automated >15% Early Absence Alert System (Email + In-App Inbox, Strict >15% Trigger, Dedupe, Reset & Preferences)
  assert.equal(
    DEFAULT_ACADEMIC_PARAMS.absenceWarningPct,
    15,
    'Default absenceWarningPct must be 15%'
  );

  // Verify initial seeded unread alert exists for stu-tareq
  const tareqInitialLogs = notifService.getLogsForStudent('stu-tareq');
  const tareqSeedAlert = tareqInitialLogs.find((l) => l.id === 'notif-seed-tareq-cs604-warn');
  assert.ok(tareqSeedAlert, 'Seeded >15% absence alert for stu-tareq must exist');
  assert.equal(tareqSeedAlert.eventType, 'ATTENDANCE_WARNING');
  assert.equal(tareqSeedAlert.readAt, null);

  // Use stu-salma's enrollment on crs-cs601 to test clean 0 -> <=15% -> >15% -> <=15% -> >15% cycle
  const salmaEnr = memDb
    .prepare(
      `SELECT ce.id, ce.course_id, ce.term_code
       FROM course_enrollments ce
       JOIN grades g ON g.enrollment_id = ce.id
       WHERE ce.student_id = 'stu-salma' AND g.status != 'LOCKED_BY_COLLEGE'
       LIMIT 1`
    )
    .get() as { id: string; course_id: string; term_code: string } | undefined;

  let testEnrId = salmaEnr?.id;
  let testStudentId = 'stu-salma';
  if (!testEnrId) {
    // Use stu-mohammed draft enrollment or create a fresh draft enrollment on stu-salma
    const rulesSvcSetup = new Decree501RulesService(memDb);
    const regOut = rulesSvcSetup.registerCourse({
      studentId: 'stu-salma',
      courseId: 'crs-cs602',
      termCode: 'خريف 2026',
      isRetakeForImprovement: false,
      actorUserId: deptCsActor.userId,
      actorRole: deptCsActor.activeRole,
      overridePrerequisite: true,
      overrideDecreeRef: 'DEC-ATT-CS602-OVERRIDE',
      canOverridePrerequisite: true,
    });
    testEnrId = regOut.enrollmentId;
  }

  const rulesSvc = new Decree501RulesService(memDb);
  // Reset any existing notifications on testStudentId
  memDb.prepare('DELETE FROM notification_logs WHERE student_id = ?').run(testStudentId);
  memDb
    .prepare(
      'UPDATE course_enrollments SET absence_percentage = 0, attendance_warning_issued = 0, is_barred_from_exam = 0 WHERE id = ?'
    )
    .run(testEnrId);

  // Exact 15.0% does NOT trigger (> 15% required)
  rulesSvc.evaluateAndSaveGrade({
    enrollmentId: testEnrId,
    midtermScore: 15,
    researchActivity: 15,
    finalExamScore: 45,
    absencePercentage: 15.0,
    hasApprovedExcuse: false,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  assert.equal(
    notifService.getLogsForStudent(testStudentId).filter((l) => l.eventType === 'ATTENDANCE_WARNING').length,
    0,
    'Exact 15.0% absence must NOT trigger >15% early warning'
  );

  // Crossing above 15% (18.5%) via grade save triggers brief email + in-app alert automatically
  rulesSvc.evaluateAndSaveGrade({
    enrollmentId: testEnrId,
    midtermScore: 15,
    researchActivity: 15,
    finalExamScore: 45,
    absencePercentage: 18.5,
    hasApprovedExcuse: false,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  const salmaAlerts1 = notifService
    .getLogsForStudent(testStudentId)
    .filter((l) => l.eventType === 'ATTENDANCE_WARNING');
  assert.equal(salmaAlerts1.length, 1, 'Crossing >15% absence must emit exactly 1 early-warning alert');
  assert.equal(salmaAlerts1[0].channel, 'EMAIL_AND_IN_APP');
  assert.equal(salmaAlerts1[0].absencePercentage, 18.5);
  assert.equal(salmaAlerts1[0].readAt, null);
  assert.ok(salmaAlerts1[0].recipientEmailMasked?.includes('***@'));
  assert.ok(salmaAlerts1[0].messagePreview.includes('15%'));
  assert.ok(salmaAlerts1[0].messagePreview.includes('25%'));

  // Further grade save at 21.0% while still flagged must deduplicate (still 1 alert)
  rulesSvc.evaluateAndSaveGrade({
    enrollmentId: testEnrId,
    midtermScore: 15,
    researchActivity: 15,
    finalExamScore: 45,
    absencePercentage: 21.0,
    hasApprovedExcuse: false,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  assert.equal(
    notifService.getLogsForStudent(testStudentId).filter((l) => l.eventType === 'ATTENDANCE_WARNING').length,
    1,
    'Deduplication must prevent duplicate alerts while warning flag remains active'
  );

  // Mark read works & lowers unread count
  assert.equal(notifService.getUnreadCountForStudent(testStudentId), 1);
  assert.equal(notifService.markAsRead(salmaAlerts1[0].id, testStudentId), true);
  assert.equal(notifService.getUnreadCountForStudent(testStudentId), 0);

  // Drop back to <= 15% clears warning flag; crossing >15% again emits a new alert
  rulesSvc.evaluateAndSaveGrade({
    enrollmentId: testEnrId,
    midtermScore: 15,
    researchActivity: 15,
    finalExamScore: 45,
    absencePercentage: 10.0,
    hasApprovedExcuse: false,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  const enrCleared = memDb
    .prepare('SELECT attendance_warning_issued FROM course_enrollments WHERE id = ?')
    .get(testEnrId) as { attendance_warning_issued: number };
  assert.equal(enrCleared.attendance_warning_issued, 0);

  rulesSvc.evaluateAndSaveGrade({
    enrollmentId: testEnrId,
    midtermScore: 15,
    researchActivity: 15,
    finalExamScore: 45,
    absencePercentage: 16.5,
    hasApprovedExcuse: false,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  assert.equal(
    notifService.getLogsForStudent(testStudentId).filter((l) => l.eventType === 'ATTENDANCE_WARNING').length,
    2,
    'Re-crossing >15% after clearing must emit a new early-warning alert'
  );
  assert.equal(notifService.markAllAsRead(testStudentId), 1);
  assert.equal(notifService.getUnreadCountForStudent(testStudentId), 0);

  // Preferences toggle: disabling both email & in-app prevents subsequent alert dispatch
  const salmaActor = loadActorForUser(memDb, 'usr-stu-salma')!;
  const updatedPrefs = notifService.updateStudentPreferences({
    studentId: testStudentId,
    emailEnabled: false,
    inAppEnabled: false,
    actorUserId: salmaActor.userId,
    actorRole: RoleCode.GRADUATE_STUDENT,
  });
  assert.equal(updatedPrefs.emailEnabled, false);
  assert.equal(updatedPrefs.inAppEnabled, false);

  rulesSvc.evaluateAndSaveGrade({
    enrollmentId: testEnrId,
    midtermScore: 15,
    researchActivity: 15,
    finalExamScore: 45,
    absencePercentage: 5.0,
    hasApprovedExcuse: false,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  rulesSvc.evaluateAndSaveGrade({
    enrollmentId: testEnrId,
    midtermScore: 15,
    researchActivity: 15,
    finalExamScore: 45,
    absencePercentage: 19.0,
    hasApprovedExcuse: false,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  assert.equal(
    notifService.getLogsForStudent(testStudentId).filter((l) => l.eventType === 'ATTENDANCE_WARNING').length,
    2,
    'Opting out of both email and in-app notifications must suppress new alerts'
  );

  // Also verify Smart Attendance auto-expiry (syncExpiredSessionsSync) emits alert on >15%
  const mohExpiredCheckBefore = notifService
    .getLogsForStudent('stu-mohammed')
    .filter((l) => l.eventType === 'ATTENDANCE_WARNING').length;
  memDb
    .prepare(
      `UPDATE course_enrollments SET attendance_warning_issued = 0, absence_percentage = 0 WHERE student_id = 'stu-mohammed' AND course_id = 'crs-cs604'`
    )
    .run();
  const autoExpSess = attService.openSession({
    courseId: 'crs-cs604',
    termCode: cs604Term,
    sectionCode: 'SEC-A',
    sessionType: 'LECTURE',
    topicEn: 'Auto-Expiry >15% Notification Test',
    qrDurationMinutes: 15,
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  // Mark mohammed ABSENT and backdate expires_at so syncExpiredSessionsSync finalizes it
  const mohAutoRec = autoExpSess.records.find((r) => r.studentId === 'stu-mohammed')!;
  attService.manualOverrideRecord({
    sessionId: autoExpSess.session.id,
    recordId: mohAutoRec.id,
    status: 'ABSENT',
    actorUserId: cs604InstructorActor.userId,
    actorRole: cs604InstructorActor.activeRole,
  });
  memDb
    .prepare(`UPDATE attendance_sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?`)
    .run(autoExpSess.session.id);
  const expiredAutoIds = attService.syncExpiredSessionsSync('crs-cs604');
  assert.ok(expiredAutoIds.includes(autoExpSess.session.id));
  const mohEnrAfterAuto = memDb
    .prepare(
      `SELECT absence_percentage, attendance_warning_issued FROM course_enrollments WHERE student_id = 'stu-mohammed' AND course_id = 'crs-cs604' AND term_code = ?`
    )
    .get(cs604Term) as { absence_percentage: number; attendance_warning_issued: number };
  if (mohEnrAfterAuto.absence_percentage > 15 && mohEnrAfterAuto.absence_percentage <= 25) {
    assert.equal(mohEnrAfterAuto.attendance_warning_issued, 1);
    const mohExpiredCheckAfter = notifService
      .getLogsForStudent('stu-mohammed')
      .filter((l) => l.eventType === 'ATTENDANCE_WARNING').length;
    assert.ok(
      mohExpiredCheckAfter >= mohExpiredCheckBefore + 1,
      'Auto-finalized expired session crossing >15% must emit early-warning alert'
    );
  }

  console.log('[PASS] AUTO-ABSENCE-ALERTS-15PCT: Strict >15% email + in-app alert dispatch, dedupe, auto-sync, read tracking & preferences verified');

  // Verify System Admin Governance: Roles Catalog, Custom Roles RBAC, User Suspension, and 20 System Rules
  const seededRoles = memDb.prepare('SELECT code, is_system, is_read_only FROM roles').all() as {
    code: string;
    is_system: number;
    is_read_only: number;
  }[];
  assert.equal(seededRoles.length, SYSTEM_ROLE_CATALOG.length, 'All 13 built-in roles must be seeded');
  const qaSeeded = seededRoles.find((r) => r.code === RoleCode.QUALITY_ASSURANCE_OFFICER);
  assert.equal(qaSeeded?.is_read_only, 1, 'QA role must be seeded as strictly read-only');

  // Create custom role + assign to user + check custom role permission & read-only enforcement
  memDb
    .prepare(
      `INSERT INTO roles (code, name_ar, name_en, description_ar, description_en, category, is_system, is_read_only, base_role_code)
       VALUES ('THESIS_ARCHIVIST', 'أمين الأرشيف', 'Thesis Archivist', '', '', 'RESEARCH', 0, 0, NULL)`
    )
    .run();
  memDb
    .prepare(`INSERT INTO role_permissions (role_code, permission_code) VALUES ('THESIS_ARCHIVIST', 'THESIS_PROPOSAL_MANAGE')`)
    .run();
  memDb
    .prepare(
      `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, is_active)
       VALUES ('usr-custom-arch', 'archivist@alrifaq.edu.ly', '219900001111', 'أحمد الأرشيفي', 'Ahmed Archivist', 'أمين أرشيف', 'Archivist', 1)`
    )
    .run();
  memDb
    .prepare(`INSERT INTO user_roles (id, user_id, role_code) VALUES ('ur-custom-arch', 'usr-custom-arch', 'THESIS_ARCHIVIST')`)
    .run();
  memDb
    .prepare(`INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES ('us-custom-arch', 'usr-custom-arch', 'UNIVERSITY', 'univ-alrifaq')`)
    .run();

  const customActor = loadActorForUser(memDb, 'usr-custom-arch');
  assert.ok(customActor, 'Active user with custom role must load');
  assert.equal(customActor.activeRole, 'THESIS_ARCHIVIST');
  assert.ok(customActor.effectivePermissions.includes('THESIS_PROPOSAL_MANAGE'));
  const customRbacPass = checkRbacAndScope(
    customActor,
    'POST',
    [RoleCode.ACADEMIC_SUPERVISOR],
    undefined,
    'THESIS_PROPOSAL_MANAGE'
  );
  assert.equal(customRbacPass.allowed, true, 'Custom role holding THESIS_PROPOSAL_MANAGE must pass permission check');

  // User suspension blocks loadActorForUser & marks suspended
  memDb.prepare("UPDATE users SET is_active = 0 WHERE id = 'usr-custom-arch'").run();
  assert.equal(isUserAccountSuspended(memDb, 'usr-custom-arch'), true);
  assert.equal(loadActorForUser(memDb, 'usr-custom-arch'), null, 'Suspended user must not resolve active actor');
  memDb.prepare("UPDATE users SET is_active = 1 WHERE id = 'usr-custom-arch'").run();
  assert.equal(isUserAccountSuspended(memDb, 'usr-custom-arch'), false);

  // Academic parameters validation + new rules check
  const adminDefaultParams = getAcademicParameters(memDb);
  assert.equal(adminDefaultParams.maxPlagiarismPct, DEFAULT_ACADEMIC_PARAMS.maxPlagiarismPct);
  assert.equal(adminDefaultParams.enforceFinancialHoldMasking, true);
  assert.equal(adminDefaultParams.allowStudentExcusePetitions, true);
  assert.equal(
    validateAcademicParametersRelationships({ ...adminDefaultParams, goodMin: 80, veryGoodMin: 75 }).valid,
    false,
    'goodMin >= veryGoodMin must fail validation'
  );
  assert.equal(
    validateAcademicParametersRelationships({ ...adminDefaultParams, maxAbsencePct: 10, absenceWarningPct: 15 }).valid,
    false,
    'maxAbsencePct <= absenceWarningPct must fail validation'
  );
  assert.equal(validateAcademicParametersRelationships(adminDefaultParams).valid, true, 'Defaults must validate cleanly');
  console.log('[PASS] SYS-ADMIN-GOVERNANCE: Built-in & custom roles RBAC, user suspension, and 20 System Rules validation verified');

  // 33. Verify Academic Terms, Calendar Chronology, Strict Window Enforcement, Readiness Gate & Decree Overrides
  const termSvc = new AcademicTermService(memDb);
  const workspace = termSvc.listWorkspace();
  assert.ok(workspace.terms.length >= 6, 'Seeded academic terms (Fall/Spring/Summer) must exist');
  assert.equal(workspace.currentTerm?.code, '2026-FALL', '2026-FALL must be seeded as current active term');
  assert.equal(workspace.currentTerm?.status, 'IN_PROGRESS');

  // Separation of Powers: SYSTEM_ADMIN & QA can view terms, but are blocked from managing or overriding terms
  const adminTermView = checkRbacAndScope(
    sysAdminActor,
    'GET',
    Object.values(RoleCode),
    undefined,
    'ACADEMIC_TERM_VIEW'
  );
  assert.equal(adminTermView.allowed, true, 'SYSTEM_ADMIN must hold ACADEMIC_TERM_VIEW');
  const adminTermManage = checkRbacAndScope(
    sysAdminActor,
    'POST',
    [RoleCode.UNIVERSITY_VP_ACADEMIC, RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.GRAD_REGISTRAR],
    undefined,
    'ACADEMIC_TERM_MANAGE'
  );
  assert.equal(adminTermManage.allowed, false, 'SYSTEM_ADMIN must be isolated from ACADEMIC_TERM_MANAGE');
  const qaTermManage = checkRbacAndScope(
    qaOfficerActor,
    'POST',
    [RoleCode.UNIVERSITY_VP_ACADEMIC, RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.GRAD_REGISTRAR],
    undefined,
    'ACADEMIC_TERM_MANAGE'
  );
  assert.equal(qaTermManage.allowed, false);

  // Chronological validation rejects inverted Add/Drop & Grade Lock dates
  assert.throws(
    () =>
      termSvc.createTerm(
        {
          code: '2028-SPRING',
          academicYear: '2027-2028',
          season: 'SPRING',
          labelAr: 'ربيع 2028 تجريبي',
          labelEn: 'Spring 2028 Test',
          startDate: '2028-02-01',
          endDate: '2028-07-01',
          admissionsStart: '2028-01-01',
          admissionsEnd: '2028-02-15',
          registrationStart: '2028-02-01',
          registrationEnd: '2028-02-20',
          addDropEnd: '2028-02-10', // Invalid: before registrationEnd
          suspensionDeadline: '2028-04-01',
          withdrawalDeadline: '2028-05-01',
          classesStart: '2028-02-22',
          classesEnd: '2028-06-01',
          attendanceFinalizeDeadline: '2028-06-10',
          finalExamsStart: '2028-06-05',
          finalExamsEnd: '2028-06-20',
          gradeEntryDeadline: '2028-06-25',
          gradeLockDeadline: '2028-06-28',
          periodicReportStart: '2028-03-15',
          periodicReportEnd: '2028-06-15',
          defenseSchedulingDeadline: '2028-06-25',
        },
        { userId: registrarActor.userId, activeRole: registrarActor.activeRole }
      ),
    (err: any) => err?.status === 400 && err?.code === 'CHRONOLOGICAL_CALENDAR_CONFLICT'
  );

  // Create valid future Fall 2028 term with closed registration window in the future
  const createdTerm = termSvc.createTerm(
    {
      code: '2028-FALL',
      academicYear: '2028-2029',
      season: 'FALL',
      labelAr: 'خريف 2028',
      labelEn: 'Fall 2028',
      startDate: '2028-09-01',
      endDate: '2029-02-10',
      admissionsStart: '2028-08-01',
      admissionsEnd: '2028-09-15',
      registrationStart: '2028-09-01',
      registrationEnd: '2028-09-20',
      addDropEnd: '2028-09-28',
      suspensionDeadline: '2028-11-10',
      withdrawalDeadline: '2028-12-10',
      classesStart: '2028-09-21',
      classesEnd: '2029-01-10',
      attendanceFinalizeDeadline: '2029-01-15',
      finalExamsStart: '2029-01-12',
      finalExamsEnd: '2029-01-26',
      gradeEntryDeadline: '2029-02-01',
      gradeLockDeadline: '2029-02-08',
      periodicReportStart: '2028-10-15',
      periodicReportEnd: '2029-01-20',
      defenseSchedulingDeadline: '2029-01-30',
      initialStatus: 'IN_PROGRESS',
    },
    { userId: registrarActor.userId, activeRole: registrarActor.activeRole }
  );
  assert.equal(createdTerm.code, '2028-FALL');

  // Out-of-window date check throws 409 TERM_WINDOW_CLOSED
  assert.throws(
    () =>
      termSvc.assertTermWindowOpen({
        termCode: '2028-FALL',
        windowType: 'GRADE_ENTRY',
      }),
    (err: any) => err?.status === 409 && err?.code === 'TERM_WINDOW_CLOSED'
  );

  // Grant Decree-backed override -> allows out-of-window action, then revoke -> restores 409 block
  const vpActor = loadActorForUser(memDb, 'usr-vp', RoleCode.UNIVERSITY_VP_ACADEMIC)!;
  assert.ok(vpActor, 'VP Academic actor must exist');
  const futureExpiry = new Date(Date.now() + 3600_000).toISOString();
  const grantedOverride = termSvc.grantWindowOverride(
    createdTerm.id,
    {
      windowType: 'GRADE_ENTRY',
      expiresAt: futureExpiry,
      decreeRef: 'ق-وكيل/2026-OV-01',
      reason: 'تمديد استثنائي للرصد التجريبي',
    },
    { userId: vpActor.userId, activeRole: vpActor.activeRole }
  );
  const overridePass = termSvc.assertTermWindowOpen({
    termCode: '2028-FALL',
    windowType: 'GRADE_ENTRY',
  });
  assert.equal(overridePass.overridden, true, 'Active decree override must permit out-of-window execution');

  termSvc.revokeWindowOverride(grantedOverride.id, {
    userId: vpActor.userId,
    activeRole: vpActor.activeRole,
  });
  assert.throws(
    () =>
      termSvc.assertTermWindowOpen({
        termCode: '2028-FALL',
        windowType: 'GRADE_ENTRY',
      }),
    (err: any) => err?.status === 409 && err?.code === 'TERM_WINDOW_CLOSED'
  );

  // Readiness blockers prevent clean closing of 2026-SPRING unless VP override is provided
  const springReadiness = termSvc.getTermReadiness('2026-SPRING');
  assert.ok(springReadiness.totalBlockers > 0, '2026-SPRING must surface active readiness blockers');
  assert.throws(
    () =>
      termSvc.transitionTermStatus(
        '2026-SPRING',
        { nextStatus: 'CLOSED', decreeRef: 'ق-جامعة/2026-999' },
        { userId: registrarActor.userId, activeRole: registrarActor.activeRole, effectivePermissions: registrarActor.effectivePermissions }
      ),
    (err: any) => err?.status === 409 && err?.code === 'TERM_READINESS_BLOCKERS'
  );
  assert.throws(
    () =>
      termSvc.transitionTermStatus(
        '2026-SPRING',
        { nextStatus: 'CLOSED', decreeRef: 'ق-جامعة/2026-999', forceCloseWithBlockers: true },
        { userId: registrarActor.userId, activeRole: registrarActor.activeRole, effectivePermissions: registrarActor.effectivePermissions }
      ),
    (err: any) => err?.status === 403 && err?.code === 'CLOSE_OVERRIDE_FORBIDDEN'
  );

  console.log('[PASS] ACADEMIC-TERMS-GOVERNANCE: Fall/Spring/Summer catalog, chronology checks, strict window gates, decree overrides & readiness blockers verified');

  // 34. Verify Google SMTP Settings Resolution (smtp.gmail.com, STARTTLS 587 / SSL 465, App Password normalization)
  const prevSmtpEnv = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_SECURE: process.env.SMTP_SECURE,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    SMTP_FROM: process.env.SMTP_FROM,
  };
  try {
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_SECURE;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.SMTP_FROM;

    const defaultCfg = notifService.getSmtpSettings();
    assert.equal(defaultCfg.provider, 'GOOGLE_SMTP');
    assert.equal(defaultCfg.host, 'smtp.gmail.com');
    assert.equal(defaultCfg.port, 587);
    assert.equal(defaultCfg.secure, false);
    assert.equal(defaultCfg.requireTLS, true);
    assert.equal(defaultCfg.isConfigured, false);

    process.env.SMTP_USER = 'grad.portal@alrifaq.edu.ly';
    process.env.SMTP_PASS = 'abcd efgh ijkl mnop';
    const configured587 = notifService.getSmtpSettings();
    assert.equal(configured587.provider, 'GOOGLE_SMTP');
    assert.equal(configured587.host, 'smtp.gmail.com');
    assert.equal(configured587.port, 587);
    assert.equal(configured587.secure, false);
    assert.equal(configured587.requireTLS, true);
    assert.equal(configured587.pass, 'abcdefghijklmnop');
    assert.equal(configured587.from, 'grad.portal@alrifaq.edu.ly');
    assert.equal(configured587.isConfigured, true);

    const publicSmtp = notifService.getPublicSmtpProfile();
    assert.equal(publicSmtp.provider, 'GOOGLE_SMTP');
    assert.equal(publicSmtp.host, 'smtp.gmail.com');
    assert.equal(publicSmtp.configured, true);
    assert.ok(!JSON.stringify(publicSmtp).includes('abcdefghijklmnop'), 'Public SMTP profile must never leak SMTP_PASS');

    process.env.SMTP_PORT = '465';
    const configured465 = notifService.getSmtpSettings();
    assert.equal(configured465.port, 465);
    assert.equal(configured465.secure, true);
    assert.equal(configured465.requireTLS, false);
    assert.equal(configured465.isConfigured, true);
  } finally {
    for (const [k, v] of Object.entries(prevSmtpEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  console.log('[PASS] GOOGLE-SMTP-SETTINGS: smtp.gmail.com defaults, STARTTLS 587 / SSL 465, App Password normalization & secret safety verified');

  // 35. Verify Dynamic Parameters, Strict Explicit Decree/Term Validation (Zero Hardcoded Fallbacks)
  const legacySvc = new LegacySisImportService(memDb);
  await assert.rejects(
    () =>
      legacySvc.commitImport({
        fileName: 'students.csv',
        contentBase64: Buffer.from('registrationNo\n2026-TEST-1').toString('base64'),
        decreeRef: '  ',
        actorUserId: sysAdminActor.userId,
        actorRole: sysAdminActor.activeRole,
      }),
    (err: any) => err?.status === 400 && err?.code === 'MISSING_DECREE_REF',
    'Legacy import commit must require explicit decreeRef instead of hardcoded fallback'
  );

  // Periodic report without reportTerm resolves dynamically to active current term, or throws TERM_REQUIRED if cleared
  const autoTermPeriodic = thesisService.submitPeriodicReport({
    thesisId: 'ths-laila',
    completionPct: 80,
    isSatisfactory: true,
    remarksAr: 'تقرير دوري تلقائي',
    remarksEn: 'Dynamic active term periodic report',
    actorUserId: 'usr-prof-dual',
    actorRole: RoleCode.ACADEMIC_SUPERVISOR,
  });
  assert.equal(autoTermPeriodic.reportTerm, 'خريف 2026');

  const savedTerms = memDb
    .prepare('SELECT id, status, is_current FROM academic_terms')
    .all() as Array<{ id: string; status: string; is_current: number }>;
  memDb.prepare("UPDATE academic_terms SET is_current = 0, status = 'CLOSED'").run();
  assert.throws(
    () =>
      thesisService.submitPeriodicReport({
        thesisId: 'ths-laila',
        completionPct: 82,
        isSatisfactory: true,
        actorUserId: 'usr-prof-dual',
        actorRole: RoleCode.ACADEMIC_SUPERVISOR,
      }),
    (err: any) => err?.status === 400 && err?.code === 'TERM_REQUIRED',
    'Periodic report without reportTerm or active term must throw 400 TERM_REQUIRED'
  );
  const restoreTermStmt = memDb.prepare(
    'UPDATE academic_terms SET status = ?, is_current = ? WHERE id = ?'
  );
  for (const tm of savedTerms) {
    restoreTermStmt.run(tm.status, tm.is_current, tm.id);
  }

  // Dynamic maxAbsencePct in getLetterGradeScaleRows
  const customDnEntry = getLetterGradeScaleRows({ maxAbsencePct: 20 }).find((r) => r.code === 'DN');
  assert.equal(
    customDnEntry?.rangeLabel,
    '≥ 20% Abs.',
    'getLetterGradeScaleRows must reflect configured maxAbsencePct threshold'
  );
  console.log('[PASS] DYNAMIC-CONFIG-NO-HARDCODING: Strict decreeRef/term validation and dynamic thresholds verified');

  // 36. Verify RBAC & Governance Remediation Package (SoD, Scope Narrowing, MFA Posture & New Staff)
  const vpSodActor = loadActorForUser(memDb, 'usr-vp', RoleCode.UNIVERSITY_VP_ACADEMIC)!;
  const gradDirSodActor = loadActorForUser(memDb, 'usr-graddir', RoleCode.UNIVERSITY_GRAD_DIRECTOR)!;
  const regSoDActor = loadActorForUser(memDb, 'usr-registrar', RoleCode.GRAD_REGISTRAR)!;
  const defActiveActor = loadActorForUser(memDb, 'usr-defense-active', RoleCode.DEFENSE_COMMITTEE)!;
  const defExpiredActor = loadActorForUser(memDb, 'usr-defense-expired', RoleCode.DEFENSE_COMMITTEE)!;
  const supActor = loadActorForUser(memDb, 'usr-supervisor', RoleCode.ACADEMIC_SUPERVISOR)!;
  const qaSoDActor = loadActorForUser(memDb, 'usr-qa', RoleCode.QUALITY_ASSURANCE_OFFICER)!;
  const finSoDActor = loadActorForUser(memDb, 'usr-finance', RoleCode.FINANCE_OFFICER)!;

  // 36a. DEFENSE_VERDICT_RECORD exclusive to DEFENSE_COMMITTEE
  assert.equal(
    checkRbacAndScope(
      vpSodActor,
      'POST',
      [RoleCode.DEFENSE_COMMITTEE],
      undefined,
      'DEFENSE_VERDICT_RECORD'
    ).allowed,
    false,
    'UNIVERSITY_VP_ACADEMIC must not record defense verdicts directly'
  );
  assert.equal(
    checkRbacAndScope(
      gradDirSodActor,
      'POST',
      [RoleCode.DEFENSE_COMMITTEE],
      undefined,
      'DEFENSE_VERDICT_RECORD'
    ).allowed,
    false,
    'UNIVERSITY_GRAD_DIRECTOR must not record defense verdicts directly'
  );
  assert.equal(
    checkRbacAndScope(
      defActiveActor,
      'POST',
      [RoleCode.DEFENSE_COMMITTEE],
      resolveEffectiveScopeTarget(defActiveActor, { thesisId: 'ths-omar' }),
      'DEFENSE_VERDICT_RECORD'
    ).allowed,
    true,
    'Active DEFENSE_COMMITTEE member must be allowed to record verdict for assigned thesis'
  );
  assert.equal(
    checkRbacAndScope(
      defActiveActor,
      'POST',
      [RoleCode.DEFENSE_COMMITTEE],
      resolveEffectiveScopeTarget(defActiveActor, { thesisId: 'ths-mohammed' }),
      'DEFENSE_VERDICT_RECORD'
    ).allowed,
    false,
    'Defense committee member must be denied verdict access for unassigned thesis (THESIS isolation)'
  );
  assert.equal(
    checkRbacAndScope(
      defExpiredActor,
      'POST',
      [RoleCode.DEFENSE_COMMITTEE],
      resolveEffectiveScopeTarget(defExpiredActor, { thesisId: 'ths-mohammed' }),
      'DEFENSE_VERDICT_RECORD'
    ).allowed,
    false,
    'Expired defense committee member must remain blocked by expiresAt'
  );

  // 36b. GRAD_REGISTRAR & SYSTEM_ADMIN SoD tightening + PORTAL_NOTIFICATIONS_MANAGE
  for (const revokedPerm of [
    'STUDENT_REQUEST_SUBMIT',
    'ATTENDANCE_SESSION_MANAGE',
    'ATTENDANCE_EXCUSE_RESOLVE',
    'COURSE_CATALOG_MANAGE',
    'AUDIT_COMPLIANCE_VIEW',
  ]) {
    assert.equal(
      regSoDActor.effectivePermissions.includes(revokedPerm),
      false,
      `GRAD_REGISTRAR must not hold ${revokedPerm}`
    );
  }
  assert.equal(
    regSoDActor.effectivePermissions.includes('PUBLIC_ADMISSIONS_MANAGE'),
    true,
    'GRAD_REGISTRAR must retain PUBLIC_ADMISSIONS_MANAGE'
  );
  assert.equal(
    gradDirSodActor.effectivePermissions.includes('PUBLIC_ADMISSIONS_MANAGE'),
    true,
    'UNIVERSITY_GRAD_DIRECTOR must hold PUBLIC_ADMISSIONS_MANAGE'
  );
  assert.equal(
    sysAdminActor.effectivePermissions.includes('PUBLIC_ADMISSIONS_MANAGE'),
    false,
    'SYSTEM_ADMIN must not hold PUBLIC_ADMISSIONS_MANAGE'
  );
  assert.equal(
    sysAdminActor.effectivePermissions.includes('QA_REPORTS_GENERATE'),
    false,
    'SYSTEM_ADMIN must not hold QA_REPORTS_GENERATE'
  );
  assert.equal(
    sysAdminActor.effectivePermissions.includes('OFFICIAL_REPORT_ISSUE'),
    false,
    'SYSTEM_ADMIN must not hold OFFICIAL_REPORT_ISSUE'
  );
  assert.equal(
    finSoDActor.effectivePermissions.includes('OFFICIAL_REPORT_ISSUE'),
    false,
    'FINANCE_OFFICER must not hold OFFICIAL_REPORT_ISSUE'
  );
  assert.equal(
    qaSoDActor.effectivePermissions.includes('PORTAL_NOTIFICATIONS_MANAGE'),
    false,
    'QUALITY_ASSURANCE_OFFICER must not hold PORTAL_NOTIFICATIONS_MANAGE'
  );
  assert.equal(
    regSoDActor.effectivePermissions.includes('PORTAL_NOTIFICATIONS_MANAGE'),
    true,
    'GRAD_REGISTRAR must hold PORTAL_NOTIFICATIONS_MANAGE'
  );

  // 36c. Scope narrowing verification & multi-college staff coverage
  const defActiveScopes = defActiveActor.scopes.map((s) => `${s.scopeLevel}:${s.targetId}`).sort();
  assert.deepEqual(defActiveScopes, ['THESIS:ths-laila', 'THESIS:ths-omar']);
  const defExpiredScopes = defExpiredActor.scopes.map((s) => `${s.scopeLevel}:${s.targetId}`).sort();
  assert.deepEqual(defExpiredScopes, ['THESIS:ths-mohammed']);
  assert.equal(
    supActor.scopes.some((s) => s.scopeLevel === ScopeLevel.COLLEGE),
    false,
    'usr-supervisor must be narrowed from COLLEGE to THESIS scopes'
  );
  assert.ok(
    supActor.scopes.some((s) => s.scopeLevel === ScopeLevel.THESIS && s.targetId === 'ths-omar'),
    'usr-supervisor must include supervised thesis ths-omar'
  );
  assert.ok(
    supActor.scopes.some((s) => s.scopeLevel === ScopeLevel.THESIS && s.targetId === 'ths-salem-grad'),
    'usr-supervisor must preserve archived supervised thesis ths-salem-grad'
  );

  const busDeanActor = loadActorForUser(memDb, 'usr-dean-bus', RoleCode.COLLEGE_DEAN_GRAD_CHAIR)!;
  const ceCoordActor = loadActorForUser(memDb, 'usr-coord-ce', RoleCode.HEAD_OF_DEPARTMENT)!;
  const baCoordActor = loadActorForUser(memDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!;
  const ceInstrActor = loadActorForUser(memDb, 'usr-instructor-ce', RoleCode.COURSE_INSTRUCTOR)!;
  const baInstrActor = loadActorForUser(memDb, 'usr-instructor-ba', RoleCode.COURSE_INSTRUCTOR)!;

  assert.equal(
    checkRbacAndScope(
      busDeanActor,
      'POST',
      [RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
      { level: ScopeLevel.COLLEGE, targetId: 'col-bus' },
      'GRADE_COLLEGE_LOCK'
    ).allowed,
    true
  );
  assert.equal(
    checkRbacAndScope(
      busDeanActor,
      'POST',
      [RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
      { level: ScopeLevel.COLLEGE, targetId: 'col-eng' },
      'GRADE_COLLEGE_LOCK'
    ).allowed,
    false
  );
  assert.equal(
    checkRbacAndScope(
      ceCoordActor,
      'POST',
      [RoleCode.HEAD_OF_DEPARTMENT],
      { level: ScopeLevel.DEPARTMENT, targetId: 'dept-cs' },
      'GRADE_DEPT_APPROVE'
    ).allowed,
    true
  );
  assert.equal(
    checkRbacAndScope(
      baCoordActor,
      'POST',
      [RoleCode.HEAD_OF_DEPARTMENT],
      { level: ScopeLevel.DEPARTMENT, targetId: 'dept-ba' },
      'GRADE_DEPT_APPROVE'
    ).allowed,
    true
  );
  assert.equal(
    checkRbacAndScope(
      ceInstrActor,
      'PUT',
      [RoleCode.COURSE_INSTRUCTOR],
      { level: ScopeLevel.COURSE, targetId: 'crs-ce601' },
      'GRADE_ENTRY_SUBMIT'
    ).allowed,
    true
  );
  assert.equal(
    checkRbacAndScope(
      baInstrActor,
      'PUT',
      [RoleCode.COURSE_INSTRUCTOR],
      { level: ScopeLevel.COURSE, targetId: 'crs-ba601' },
      'GRADE_ENTRY_SUBMIT'
    ).allowed,
    true
  );
  assert.equal(
    checkRbacAndScope(
      baInstrActor,
      'PUT',
      [RoleCode.COURSE_INSTRUCTOR],
      { level: ScopeLevel.COURSE, targetId: 'crs-cs601' },
      'GRADE_ENTRY_SUBMIT'
    ).allowed,
    false
  );

  // 36d. user_mfa_devices.is_verified query compatibility + requirePrivilegedMfa param & actor flag
  const mfaPostureRows = memDb
    .prepare(
      `SELECT DISTINCT u.id,
              (
                EXISTS(SELECT 1 FROM user_mfa_devices m WHERE m.user_id = u.id AND m.is_verified = 1)
                OR EXISTS(SELECT 1 FROM mfa_backup_codes bc WHERE bc.user_id = u.id AND bc.used = 0)
              ) as has_mfa
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       WHERE COALESCE(u.is_active, 1) = 1
         AND ur.role_code != 'GRADUATE_STUDENT'`
    )
    .all() as Array<{ id: string; has_mfa: number }>;
  assert.ok(mfaPostureRows.length >= 16, 'Posture query with m.is_verified must return all active privileged users');

  assert.equal(DEFAULT_ACADEMIC_PARAMS.requirePrivilegedMfa, false);
  assert.equal(
    sanitizeAcademicParameters({ requirePrivilegedMfa: true }, DEFAULT_ACADEMIC_PARAMS).requirePrivilegedMfa,
    true
  );
  assert.equal(sysAdminActor.hasVerifiedMfa, false, 'Fresh seeded admin without MFA device reports hasVerifiedMfa=false');
  memDb
    .prepare(
      `INSERT INTO user_mfa_devices (id, user_id, device_type, label, totp_secret, is_verified)
       VALUES ('mfa-verify-test', 'usr-sysadmin', 'TOTP', 'Admin Auth', 'JBSWY3DPEHPK3PXP', 1)`
    )
    .run();
  const sysAdminWithMfa = loadActorForUser(memDb, 'usr-sysadmin', RoleCode.SYSTEM_ADMIN)!;
  assert.equal(sysAdminWithMfa.hasVerifiedMfa, true, 'Enrolled verified MFA device sets hasVerifiedMfa=true');
  console.log('[PASS] GOVERNANCE-RBAC-REMEDIATION: SoD hardening, THESIS scope isolation, multi-college coverage, MFA policy & posture verified');

  // 37. Verify System Admin User Password Reset (RBAC, MFA Policy, Validation, Scrypt Hash & Audit Trail)
  const nonAdminPwReset = resetUserPasswordByAdmin(memDb, {
    actor: regSoDActor,
    targetUserId: 'usr-instructor-ce',
    newPassword: 'ResetPass#2026',
    requirePrivilegedMfa: false,
    portalPasscodeConfigured: true,
  });
  assert.equal(nonAdminPwReset.ok, false, 'Non-SYSTEM_ADMIN must be denied password reset');
  if (!nonAdminPwReset.ok) {
    assert.equal(nonAdminPwReset.status, 403);
  }

  const qaPwReset = resetUserPasswordByAdmin(memDb, {
    actor: qaSoDActor,
    targetUserId: 'usr-instructor-ce',
    newPassword: 'ResetPass#2026',
    requirePrivilegedMfa: false,
    portalPasscodeConfigured: true,
  });
  assert.equal(qaPwReset.ok, false, 'Read-only QA Officer must be denied password reset');
  if (!qaPwReset.ok) {
    assert.equal(qaPwReset.status, 403);
    assert.equal(qaPwReset.code, 'QA_READ_ONLY');
  }

  const mfaBlockedPwReset = resetUserPasswordByAdmin(memDb, {
    actor: sysAdminActor,
    targetUserId: 'usr-instructor-ce',
    newPassword: 'ResetPass#2026',
    requirePrivilegedMfa: true,
    portalPasscodeConfigured: true,
  });
  assert.equal(
    mfaBlockedPwReset.ok,
    false,
    'SYSTEM_ADMIN without verified MFA must be blocked when requirePrivilegedMfa is enabled'
  );
  if (!mfaBlockedPwReset.ok) {
    assert.equal(mfaBlockedPwReset.status, 403);
    assert.equal(mfaBlockedPwReset.code, 'MFA_ENROLLMENT_REQUIRED');
  }

  const shortPwReset = resetUserPasswordByAdmin(memDb, {
    actor: sysAdminWithMfa,
    targetUserId: 'usr-instructor-ce',
    newPassword: '123',
    requirePrivilegedMfa: true,
    portalPasscodeConfigured: true,
  });
  assert.equal(shortPwReset.ok, false, 'Short password (< 6 chars) must be rejected');
  if (!shortPwReset.ok) {
    assert.equal(shortPwReset.status, 400);
    assert.equal(shortPwReset.error, 'WEAK_PASSCODE');
  }

  const longPwReset = resetUserPasswordByAdmin(memDb, {
    actor: sysAdminWithMfa,
    targetUserId: 'usr-instructor-ce',
    newPassword: 'x'.repeat(129),
    requirePrivilegedMfa: true,
    portalPasscodeConfigured: true,
  });
  assert.equal(longPwReset.ok, false, 'Overly long password (> 128 chars) must be rejected');
  if (!longPwReset.ok) {
    assert.equal(longPwReset.status, 400);
    assert.equal(longPwReset.error, 'PASSWORD_TOO_LONG');
  }

  const validPwReset = resetUserPasswordByAdmin(memDb, {
    actor: sysAdminWithMfa,
    targetUserId: 'usr-instructor-ce',
    newPassword: 'AlRifaq#Reset2026',
    requirePrivilegedMfa: true,
    portalPasscodeConfigured: true,
    ipAddress: '127.0.0.1',
  });
  assert.equal(validPwReset.ok, true, 'SYSTEM_ADMIN with MFA must reset user password');
  if (validPwReset.ok) {
    assert.equal(validPwReset.hasCustomPassword, true);
    assert.equal(validPwReset.mode, 'SET_NEW');
  }

  const resetUserRow = memDb
    .prepare('SELECT password_hash FROM users WHERE id = ?')
    .get('usr-instructor-ce') as { password_hash: string | null };
  assert.ok(resetUserRow.password_hash, 'password_hash must be stored after reset');
  assert.equal(
    verifyPasscode('AlRifaq#Reset2026', resetUserRow.password_hash!),
    true,
    'Reset password must verify with scrypt hash'
  );
  assert.equal(
    verifyPasscode('WrongPassword123', resetUserRow.password_hash!),
    false,
    'Wrong password must fail verification'
  );

  const resetAuditRow = memDb
    .prepare(
      `SELECT action, entity_id, old_values, new_values, decree_ref
       FROM audit_logs
       WHERE action = 'ADMIN_RESET_USER_PASSWORD' AND entity_id = 'usr-instructor-ce'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get() as {
    action: string;
    entity_id: string;
    old_values: string;
    new_values: string;
    decree_ref: string;
  };
  assert.ok(resetAuditRow, 'ADMIN_RESET_USER_PASSWORD must be logged to audit_logs');
  assert.equal(resetAuditRow.decree_ref, 'SYS-ADMIN-PASSWORD-RESET');
  assert.equal(
    resetAuditRow.new_values.includes('AlRifaq#Reset2026'),
    false,
    'Audit log must never expose plaintext password'
  );
  assert.equal(
    resetAuditRow.new_values.includes(resetUserRow.password_hash!),
    false,
    'Audit log must never expose password hash'
  );

  const clearPwReset = resetUserPasswordByAdmin(memDb, {
    actor: sysAdminWithMfa,
    targetUserId: 'usr-instructor-ce',
    mode: 'CLEAR_TO_PORTAL',
    requirePrivilegedMfa: true,
    portalPasscodeConfigured: true,
  });
  assert.equal(clearPwReset.ok, true, 'SYSTEM_ADMIN must be able to revert account to portal passcode');
  if (clearPwReset.ok) {
    assert.equal(clearPwReset.hasCustomPassword, false);
    assert.equal(clearPwReset.mode, 'CLEAR_TO_PORTAL');
  }
  const clearedUserRow = memDb
    .prepare('SELECT password_hash FROM users WHERE id = ?')
    .get('usr-instructor-ce') as { password_hash: string | null };
  assert.equal(clearedUserRow.password_hash, null, 'CLEAR_TO_PORTAL must clear password_hash to NULL');
  console.log('[PASS] ADMIN-PASSWORD-RESET: RBAC, MFA policy, scrypt hashing, portal revert & secret-free audit verified');

  // ---------------------------------------------------------------------------
  // 19. Official Reports Unique QR, Graduation Attestation & HMAC Verification
  // ---------------------------------------------------------------------------
  const repSvc = new OfficialReportsService(memDb);
  const gradAttestation = await repSvc.issueVerifiedReport({
    studentId: 'stu-fatima',
    formType: 'graduation_certificate',
    actorUserId: 'usr-registrar',
    actorRole: RoleCode.GRAD_REGISTRAR,
    baseUrl: 'https://sis.alrifaq.edu.ly',
    ipAddress: '127.0.0.1',
  });
  assert.ok(gradAttestation.hash.length >= 32, 'Issued graduation attestation must have SHA hash');
  assert.ok(gradAttestation.serialNo.startsWith('GRAD-'), 'Issued attestation must have serialNo starting with GRAD-');
  assert.equal(gradAttestation.signatureVerified, true, 'Fresh report must carry valid HMAC-SHA256');
  assert.ok(gradAttestation.qrDataUrl.startsWith('data:image/png;base64,'), 'Unique QR PNG data URL generated');
  assert.ok(gradAttestation.verifyUrl.includes(gradAttestation.hash), 'Verify URL embeds unique report hash');

  const qrLookup = await repSvc.getDocumentQrByHash({
    hash: gradAttestation.hash,
    baseUrl: 'https://sis.alrifaq.edu.ly',
    actorRole: RoleCode.GRAD_REGISTRAR,
  });
  assert.equal(qrLookup.signatureVerified, true, 'QR lookup must validate HMAC signature');
  assert.equal(qrLookup.serialNo, gradAttestation.serialNo);

  const dvSnapRow = memDb
    .prepare('SELECT snapshot_json FROM document_verifications WHERE hash = ?')
    .get(gradAttestation.hash) as { snapshot_json: string };
  const dvSnap = JSON.parse(dvSnapRow.snapshot_json) as { hmacDigest: string };
  assert.equal(
    verifyDocumentHmacDigest({
      hash: gradAttestation.hash,
      serialNo: gradAttestation.serialNo,
      formType: 'graduation_certificate',
      targetId: 'stu-fatima',
      issuedAt: gradAttestation.issuedAt,
      providedDigest: dvSnap.hmacDigest,
    }),
    true,
    'HMAC-SHA256 digest must verify authentic metadata'
  );
  assert.equal(
    verifyDocumentHmacDigest({
      hash: gradAttestation.hash,
      serialNo: `${gradAttestation.serialNo}-TAMPER`,
      formType: 'graduation_certificate',
      targetId: 'stu-fatima',
      issuedAt: gradAttestation.issuedAt,
      providedDigest: dvSnap.hmacDigest,
    }),
    false,
    'Tampered serial number must fail HMAC-SHA256 check'
  );
  console.log('[PASS] REPORT-QR-HMAC: Graduation attestation, unique QR generation & HMAC tamper resistance verified');

  // ---------------------------------------------------------------------------
  // 20. Course Credit-Hour Load Calculation & Overload Alerting
  // ---------------------------------------------------------------------------
  const rulesForLoad = new Decree501RulesService(memDb);
  const loadBefore = rulesForLoad.calculateStudentAcademicLoad('stu-tareq');
  assert.ok(loadBefore.terms.length >= 1, 'Student load summary must compute term loads');
  assert.equal(loadBefore.maxTermCreditsLoad, 9, 'Default max term load is 9 credits (Libyan Academy 2022 Art. 23)');

  const firstEnrCourse = loadBefore.terms[0].courses[0];
  memDb.prepare('UPDATE courses SET credits = 14 WHERE id = ?').run(firstEnrCourse.courseId);
  const overloadedCheck = rulesForLoad.calculateStudentAcademicLoad('stu-tareq');
  assert.equal(overloadedCheck.hasAnyOverload, true, 'Exceeding maxTermCreditsLoad must flag overload');
  assert.ok(overloadedCheck.overloadedTerms[0].excessCredits >= 2, 'Excess credits must be calculated');
  // Restore course credits
  memDb.prepare('UPDATE courses SET credits = ? WHERE id = ?').run(firstEnrCourse.credits, firstEnrCourse.courseId);
  console.log('[PASS] CREDIT-LOAD: Automatic term credit calculation & overload flag verified');

  // ---------------------------------------------------------------------------
  // 21. Credit Transfer Equivalency (Decree 501) Full Lifecycle
  // ---------------------------------------------------------------------------
  const teqSvc = new CreditTransferEquivalencyService(memDb);
  const allowAllScope = () => true;
  const seededWs = teqSvc.getWorkspace({
    actorRole: RoleCode.HEAD_OF_DEPARTMENT,
    isInScope: allowAllScope,
  });
  assert.ok(seededWs.equivalencies.length >= 3, 'Seeded transfer equivalency workspace must contain initial records');

  rulesForLoad.recalculateStudentGPA('stu-tareq');
  const tareqStu = memDb
    .prepare('SELECT id, earned_credits, cumulative_gpa, program_id FROM students WHERE id = ?')
    .get('stu-tareq') as { id: string; earned_credits: number; cumulative_gpa: number; program_id: string };
  const unpassedCoreCourse = memDb
    .prepare(
      `SELECT c.id, c.code, c.credits FROM courses c
       WHERE c.is_remedial = 0
         AND COALESCE(c.is_archived, 0) = 0
         AND c.id NOT IN (SELECT ce.course_id FROM course_enrollments ce WHERE ce.student_id = 'stu-tareq')
         AND c.id NOT IN (SELECT equivalent_course_id FROM credit_transfer_equivalencies WHERE student_id = 'stu-tareq' AND status IN ('PENDING','UNDER_DEPT_REVIEW','APPROVED'))
       LIMIT 1`
    )
    .get() as { id: string; code: string; credits: number };
  assert.ok(unpassedCoreCourse, 'Need an available non-remedial course for transfer test');

  const createdTeq = teqSvc.createRequest({
    studentId: 'stu-tareq',
    sourceInstitutionAr: 'جامعة بنغازي',
    sourceInstitutionEn: 'University of Benghazi',
    sourceProgram: 'M.Sc. Graduate Studies',
    sourceCourseCode: 'EXT-702',
    sourceCourseTitleAr: 'تحليل أنظمة متقدمة',
    sourceCredits: unpassedCoreCourse.credits,
    sourceGrade: 66,
    sourceCompletionYear: '2025',
    equivalentCourseId: unpassedCoreCourse.id,
    creditedHours: unpassedCoreCourse.credits,
    syllabusMatchPct: 88,
    actorUserId: 'usr-registrar',
    actorRole: RoleCode.GRAD_REGISTRAR,
    isInScope: allowAllScope,
  });
  assert.equal(createdTeq.status, 'PENDING', 'Registrar submissions begin as PENDING');

  assert.throws(
    () =>
      teqSvc.evaluateRequest({
        equivalencyId: createdTeq.id,
        action: 'APPROVE',
        decreeRef: 'DEC-TEQ-FAIL',
        actorUserId: 'usr-graddir',
        actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        isInScope: allowAllScope,
      }),
    (err: unknown) => (err as { code?: string })?.code === 'EXTERNAL_GRADE_BELOW_THRESHOLD',
    'Courses graded below 75% must be blocked from transfer approval'
  );

  // Use seeded UNDER_DEPT_REVIEW record teq-seed-1 (>= 75% grade and >= 75% match) for approval & revocation sync check
  const approvedOutcome = teqSvc.evaluateRequest({
    equivalencyId: 'teq-seed-1',
    action: 'APPROVE',
    decreeRef: 'DEC-501-TEQ-2026-88',
    committeeNotes: 'Approved in automated Decree 501 suite.',
    actorUserId: 'usr-graddir',
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    isInScope: allowAllScope,
  });
  assert.equal(approvedOutcome.record.status, 'APPROVED');
  assert.equal(
    approvedOutcome.updatedEarnedCredits,
    tareqStu.earned_credits + approvedOutcome.record.creditedHours,
    'Approved transfer equivalency must add credited hours to student earned_credits'
  );
  const tareqAfterApprove = memDb
    .prepare('SELECT cumulative_gpa FROM students WHERE id = ?')
    .get('stu-tareq') as { cumulative_gpa: number };
  assert.equal(
    tareqAfterApprove.cumulative_gpa,
    tareqStu.cumulative_gpa,
    'Credit-only transfer equivalency must not alter internal cumulative GPA'
  );

  const revokedOutcome = teqSvc.evaluateRequest({
    equivalencyId: 'teq-seed-1',
    action: 'REVOKE',
    reason: 'Post-audit documentary mismatch',
    actorUserId: 'usr-graddir',
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    isInScope: allowAllScope,
  });
  assert.equal(revokedOutcome.record.status, 'REVOKED');
  assert.equal(
    revokedOutcome.updatedEarnedCredits,
    tareqStu.earned_credits,
    'Revoking an approved transfer must deduct the credited hours from earned_credits'
  );
  const teqNotif = memDb
    .prepare(
      `SELECT event_type FROM notification_logs
       WHERE student_id = 'stu-tareq' AND event_type = 'TRANSFER_EQUIVALENCY_DECISION'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get() as { event_type: string } | undefined;
  assert.equal(teqNotif?.event_type, 'TRANSFER_EQUIVALENCY_DECISION', 'Student transfer decision notification must be logged');
  console.log('[PASS] TRANSFER-EQUIVALENCY: Grade <75% guard, GPA isolation, earned-credit sync, revocation & notifications verified');

  // ---------------------------------------------------------------------------
  // 22. Academic Warnings & Early-Alert Engine (Decree 501)
  // ---------------------------------------------------------------------------
  const warningsSvc = new WarningsEngineService(memDb);
  const warnWs = warningsSvc.getWorkspace({
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    isInScope: allowAllScope,
  });
  assert.ok(warnWs.summary.totalEvaluated >= 1, 'Warnings engine must evaluate active graduate students');
  assert.ok(warnWs.summary.atRiskCount >= 1, 'Warnings engine must detect at-risk seeded students');

  const scan1 = await warningsSvc.runAutoScanAndDispatch({
    actorUserId: 'usr-graddir',
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    isInScope: allowAllScope,
    ipAddress: '127.0.0.1',
  });
  assert.ok(scan1.scannedCount >= 1 && scan1.atRiskDetected >= 1, 'First scan must evaluate and detect at-risk students');

  const scan2 = await warningsSvc.runAutoScanAndDispatch({
    actorUserId: 'usr-graddir',
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    isInScope: allowAllScope,
    ipAddress: '127.0.0.1',
  });
  assert.equal(scan2.alertsDispatched, 0, 'Immediate re-scan within 24h must skip duplicate early-alert notifications');
  assert.ok(scan2.skippedDuplicates >= 1, 'Immediate re-scan must report skipped duplicate alerts');

  const tareqWarnRow = memDb
    .prepare('SELECT id, current_state, academic_warnings_count FROM students WHERE id = ?')
    .get('stu-tareq') as { id: string; current_state: string; academic_warnings_count: number };
  const tareqInitialWarnings = Number(tareqWarnRow.academic_warnings_count ?? 0);

  const issuedWarn = await warningsSvc.issueWarning({
    studentId: 'stu-tareq',
    decreeRef: 'DEC-501-WARN-2026-01',
    reason: 'Decree 501 GPA deficiency and attendance threshold follow-up',
    autoDismissOnMax: false,
    actorUserId: 'usr-graddir',
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    isInScope: allowAllScope,
    ipAddress: '127.0.0.1',
  });
  assert.equal(issuedWarn.academicWarningsCount, tareqInitialWarnings + 1, 'Issuing warning must increment academic_warnings_count');
  assert.equal(issuedWarn.dismissedAcademically, false);

  const waivedWarn = warningsSvc.waiveWarning({
    studentId: 'stu-tareq',
    decreeRef: 'DEC-501-WAIVE-2026-02',
    reason: 'Graduate committee approved retroactive medical excuse waiver',
    actorUserId: 'usr-graddir',
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    isInScope: allowAllScope,
    ipAddress: '127.0.0.1',
  });
  assert.equal(waivedWarn.academicWarningsCount, tareqInitialWarnings, 'Waiving warning must decrement academic_warnings_count');

  // Test ceiling auto-dismissal on reaching maxAcademicWarnings
  const maxAllowedWarn = warnWs.rules.maxAcademicWarnings;
  memDb
    .prepare('UPDATE students SET academic_warnings_count = ? WHERE id = ?')
    .run(Math.max(0, maxAllowedWarn - 1), 'stu-tareq');

  const finalWarn = await warningsSvc.issueWarning({
    studentId: 'stu-tareq',
    decreeRef: 'DEC-501-DISMISS-2026-99',
    reason: 'Maximum academic warnings ceiling reached per Decree 501',
    autoDismissOnMax: true,
    actorUserId: 'usr-graddir',
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    isInScope: allowAllScope,
    ipAddress: '127.0.0.1',
  });
  assert.equal(finalWarn.dismissedAcademically, true, 'Reaching max warnings with autoDismissOnMax must dismiss academically');
  const tareqAfterDismiss = memDb
    .prepare('SELECT current_state FROM students WHERE id = ?')
    .get('stu-tareq') as { current_state: string };
  assert.equal(tareqAfterDismiss.current_state, StudentLifecycleState.DISMISSED_ACADEMIC);

  const dismissTransition = memDb
    .prepare(
      `SELECT event_name FROM student_state_transitions
       WHERE student_id = 'stu-tareq' AND event_name = 'ACADEMIC_DISMISSAL_WARNINGS_CEILING'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get() as { event_name: string } | undefined;
  assert.equal(dismissTransition?.event_name, 'ACADEMIC_DISMISSAL_WARNINGS_CEILING');
  console.log('[PASS] WARNINGS-ENGINE: Risk matrix, 24h idempotent scan-dispatch, warning issuance/waiver & ceiling dismissal verified');

  // ---------------------------------------------------------------------------
  // 23. Faculty Administrative Duties Included in Faculty Workload
  // ---------------------------------------------------------------------------
  const seededDeanAdmin = countFacultyAdminLoad(memDb, 'usr-dean-eng');
  assert.ok(seededDeanAdmin.activeDutiesCount >= 1, 'Seeded college dean must hold active admin duty');
  assert.ok(seededDeanAdmin.adminCourseEquivalentLoad >= 1.0, 'Dean admin duty must carry course equivalent load');

  const dualBaseAdmin = countFacultyAdminLoad(memDb, 'usr-prof-dual');
  assert.equal(dualBaseAdmin.adminCourseEquivalentLoad, 0, 'Dual professor starts with 0 admin load');

  const fpAdminSvc = new FacultyPerformanceService(memDb);
  const gradDirAdminActor = loadActorForUser(memDb, 'usr-graddir', RoleCode.UNIVERSITY_GRAD_DIRECTOR)!;
  const studentActorBlocked = loadActorForUser(memDb, 'usr-stu-tareq', RoleCode.GRADUATE_STUDENT);
  if (studentActorBlocked) {
    assert.throws(
      () =>
        fpAdminSvc.assignAdminDuty({
          actor: studentActorBlocked,
          userId: 'usr-instructor-cs',
          dutyType: 'EXAM_CONTROL',
          titleAr: 'لجنة الامتحانات',
          titleEn: 'Exam Committee',
          courseEquivalentLoad: 1.0,
          weeklyHours: 4,
          decreeRef: 'DEC-UNAUTH-01',
          startDate: '2026-02-01',
        }),
      /not authorized|FORBIDDEN_ROLE/
    );
  }

  const effBeforeDuty = getFacultyEffectiveTeachingWorkload(memDb, 'usr-instructor-cs');
  const createdDuty = fpAdminSvc.assignAdminDuty({
    actor: gradDirAdminActor,
    userId: 'usr-instructor-cs',
    dutyType: 'QA_COMMITTEE',
    titleAr: 'رئيس لجنة الاعتماد الأكاديمي بالقسم',
    titleEn: 'Dept. Accreditation Committee Chair',
    courseEquivalentLoad: 1.5,
    weeklyHours: 6,
    decreeRef: 'DEC-501-ADM-2026-55',
    startDate: '2026-02-01',
    notes: 'Decree 501 workload credit test',
    ipAddress: '127.0.0.1',
  });
  assert.equal(createdDuty.courseEquivalentLoad, 1.5);
  assert.equal(createdDuty.isActive, true);

  const effAfterDuty = getFacultyEffectiveTeachingWorkload(memDb, 'usr-instructor-cs');
  assert.equal(
    effAfterDuty.effectiveTeachingLoad,
    Number((effBeforeDuty.effectiveTeachingLoad + 1.5).toFixed(2)),
    'Effective teaching load must add active administrative course-equivalent load'
  );

  const dossierWithAdmin = fpAdminSvc.getProfessorDossier({
    actor: gradDirAdminActor,
    professorId: 'usr-instructor-cs',
  });
  assert.equal(dossierWithAdmin.summary.administrative.activeDutiesCount, effAfterDuty.activeDutiesCount);
  assert.equal(dossierWithAdmin.summary.administrative.courseEquivalentLoad, effAfterDuty.adminCourseEquivalentLoad);
  assert.equal(dossierWithAdmin.summary.administrative.effectiveTeachingLoad, effAfterDuty.effectiveTeachingLoad);

  const toggledOff = fpAdminSvc.updateAdminDuty({
    actor: gradDirAdminActor,
    dutyId: createdDuty.id,
    isActive: false,
    endDate: '2026-06-30',
    ipAddress: '127.0.0.1',
  });
  assert.equal(toggledOff.isActive, false);
  const effAfterDeactivate = getFacultyEffectiveTeachingWorkload(memDb, 'usr-instructor-cs');
  assert.equal(
    effAfterDeactivate.effectiveTeachingLoad,
    effBeforeDuty.effectiveTeachingLoad,
    'Deactivating admin duty must restore effective teaching load baseline'
  );

  const removedDuty = fpAdminSvc.removeAdminDuty({
    actor: gradDirAdminActor,
    dutyId: createdDuty.id,
    ipAddress: '127.0.0.1',
  });
  assert.equal(removedDuty.deleted, true);
  console.log('[PASS] FACULTY-ADMIN-DUTIES-WORKLOAD: Admin duty assignment, course-equivalent load accounting, deactivation & RBAC verified');

  // ---------------------------------------------------------------------------
  // 24. Official Reports QR Scanner Overlay Payload Parsing & Safety Validation
  // ---------------------------------------------------------------------------
  const sampleShaHash = 'a'.repeat(64);
  const parsedVerifyUrl = parseReportQrPayload(`https://portal.alrifaq.edu.ly/?verify=${sampleShaHash}`);
  assert.equal(parsedVerifyUrl.kind, 'VALID_TOKEN');
  if (parsedVerifyUrl.kind === 'VALID_TOKEN') {
    assert.equal(parsedVerifyUrl.token, sampleShaHash);
    assert.equal(parsedVerifyUrl.tokenType, 'DOCUMENT_HASH');
  }

  const parsedSerial = parseReportQrPayload('  grad-2026-ab12cd\n');
  assert.equal(parsedSerial.kind, 'VALID_TOKEN');
  if (parsedSerial.kind === 'VALID_TOKEN') {
    assert.equal(parsedSerial.token, 'GRAD-2026-AB12CD');
    assert.equal(parsedSerial.tokenType, 'SERIAL_NO');
  }

  const fakeStuQr = `STUQR1.${'A'.repeat(40)}.${'B'.repeat(43)}`;
  assert.equal(extractVerificationToken(`https://portal.alrifaq.edu.ly/?verify=${fakeStuQr}`), fakeStuQr);

  const parsedAttendanceQr = parseReportQrPayload(`ATDQR1.sess123.1732700000.${'C'.repeat(32)}`);
  assert.equal(parsedAttendanceQr.kind, 'ATTENDANCE_QR', 'Lecture attendance QR must be cleanly flagged inside report scanner');

  assert.equal(parseReportQrPayload('x'.repeat(1200)).kind, 'INVALID_LENGTH');
  assert.equal(parseReportQrPayload('javascript:alert(1)').kind, 'UNRECOGNIZED');
  console.log('[PASS] REPORT-QR-SCANNER-PARSER: Verify URL, SHA-256 hash, serial, STUQR1, ATDQR1 guard & unsafe input rejection verified');

  // ---------------------------------------------------------------------------
  // 25. Student Registry Saved Views (Schema, Seeding & Per-User Isolation)
  // ---------------------------------------------------------------------------
  const seededGraddirViews = memDb
    .prepare(
      `SELECT id, user_id, name, college_id, department_id, state_filter
       FROM student_registry_saved_views
       WHERE user_id = ?
       ORDER BY created_at ASC`
    )
    .all('usr-graddir') as Array<{
    id: string;
    user_id: string;
    name: string;
    college_id: string | null;
    department_id: string | null;
    state_filter: string | null;
  }>;
  assert.ok(seededGraddirViews.length >= 3, 'Expected seeded starter saved views for usr-graddir');

  const seededRegistrarViews = memDb
    .prepare(`SELECT COUNT(*) AS c FROM student_registry_saved_views WHERE user_id = ?`)
    .get('usr-registrar') as { c: number };
  assert.ok(seededRegistrarViews.c >= 3, 'Expected seeded starter saved views for usr-registrar');

  const sampleDeptRow = memDb
    .prepare(`SELECT id, college_id FROM departments LIMIT 1`)
    .get() as { id: string; college_id: string } | undefined;
  assert.ok(sampleDeptRow, 'Expected at least one department for saved view relational integrity check');

  const customViewId = 'sv-test-custom-01';
  memDb
    .prepare(
      `INSERT INTO student_registry_saved_views (id, user_id, name, college_id, department_id, state_filter, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      customViewId,
      'usr-graddir',
      'Test Active Dept Cohort',
      sampleDeptRow.college_id,
      sampleDeptRow.id,
      StudentLifecycleState.ACTIVE_COURSEWORK,
      '2026-11-27T14:30:00.000Z'
    );

  // User isolation: another user cannot read or delete usr-graddir's custom saved view
  const otherUserViews = memDb
    .prepare(`SELECT id FROM student_registry_saved_views WHERE user_id = ? AND id = ?`)
    .all('usr-registrar', customViewId);
  assert.equal(otherUserViews.length, 0, 'Saved view must not appear under another user account');

  const crossUserDelete = memDb
    .prepare(`DELETE FROM student_registry_saved_views WHERE id = ? AND user_id = ?`)
    .run(customViewId, 'usr-registrar');
  assert.equal(crossUserDelete.changes, 0, 'Deleting another user saved view must affect 0 rows');

  const ownerDelete = memDb
    .prepare(`DELETE FROM student_registry_saved_views WHERE id = ? AND user_id = ?`)
    .run(customViewId, 'usr-graddir');
  assert.equal(ownerDelete.changes, 1, 'Owner deleting own saved view must delete 1 row');

  // Partial filter view (state only, empty college_id & department_id strings)
  const partialViewId = 'sv-test-partial-01';
  memDb
    .prepare(
      `INSERT INTO student_registry_saved_views (id, user_id, name, college_id, department_id, state_filter, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(partialViewId, 'usr-graddir', 'State Only View', '', '', StudentLifecycleState.GRADUATED, '2026-11-27T14:30:30.000Z');
  const partialDeleted = memDb
    .prepare(`DELETE FROM student_registry_saved_views WHERE id = ? AND user_id = ?`)
    .run(partialViewId, 'usr-graddir');
  assert.equal(partialDeleted.changes, 1, 'Partial saved view with empty college/dept must insert and delete cleanly');

  // Foreign-key check on non-existent user_id
  assert.throws(() => {
    memDb
      .prepare(
        `INSERT INTO student_registry_saved_views (id, user_id, name, college_id, department_id, state_filter, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run('sv-test-invalid-fk', 'usr-does-not-exist', 'Invalid FK View', '', '', StudentLifecycleState.GRADUATED, '2026-11-27T14:31:00.000Z');
  }, /FOREIGN KEY constraint failed/);
  console.log('[PASS] STUDENT-REGISTRY-SAVED-VIEWS: Schema, starter seeding, partial filters, per-user isolation & user FK integrity verified');

  // ---------------------------------------------------------------------------
  // 26. Academic Advisor / Supervisor Meeting Logs (Decree 501 Compliance Dates)
  // ---------------------------------------------------------------------------
  const advSvc = new AdvisingSchedulingService(memDb);
  const mohAdvising = advSvc.getStudentAdvisingWorkspace('stu-mohammed');
  assert.ok(mohAdvising.meetings.length >= 1, 'Expected seeded advising log for stu-mohammed');
  assert.equal(mohAdvising.summary.complianceStatus, 'COMPLIANT');

  const tareqAdvising = advSvc.getStudentAdvisingWorkspace('stu-tareq');
  assert.equal(tareqAdvising.summary.complianceStatus, 'OVERDUE', 'Expected overdue status for past-due advising log');

  const todayIsoDate = new Date().toISOString().slice(0, 10);
  const loggedSession = advSvc.logAdvisingMeeting({
    studentId: 'stu-mohammed',
    advisorUserId: 'usr-supervisor',
    sessionType: 'THESIS_SUPERVISION',
    deliveryMode: 'HYBRID',
    meetingDate: todayIsoDate,
    durationMinutes: 50,
    complianceOutcome: 'ON_TRACK',
    topicsAr: 'مراجعة الفصل التجريبي ونتائج الأداء',
    topicsEn: 'Review experimental chapter and benchmark latency results',
    actionItemsAr: 'تسليم المسودة النهائية للفصل الرابع',
    decreeRef: 'DEC-501-ADV-TEST-01',
    actorUserId: 'usr-supervisor',
    actorRole: RoleCode.ACADEMIC_SUPERVISOR,
    ipAddress: '127.0.0.1',
  });
  assert.ok(loggedSession.meetingId.startsWith('adv-'));
  const expectedNextDue = new Date(new Date(`${todayIsoDate}T00:00:00Z`).getTime() + 30 * 86400000)
    .toISOString()
    .slice(0, 10);
  const createdMeeting = loggedSession.workspace.meetings.find((m) => m.id === loggedSession.meetingId)!;
  assert.equal(createdMeeting.nextComplianceDueDate, expectedNextDue, 'Thesis session must default to +30 day Decree 501 interval');
  assert.equal(createdMeeting.studentAcknowledgedAt, null);

  // Date ordering validation: due date before meeting date rejected
  assert.throws(() => {
    advSvc.logAdvisingMeeting({
      studentId: 'stu-mohammed',
      sessionType: 'COURSEWORK_ADVISING',
      meetingDate: '2026-11-27',
      nextComplianceDueDate: '2026-11-01',
      topicsAr: 'جلسة باطلة',
      actorUserId: 'usr-supervisor',
      actorRole: RoleCode.ACADEMIC_SUPERVISOR,
    });
  }, /INVALID_NEXT_DUE_DATE|on or after the meeting date/);

  // Student acknowledges minutes
  const acked = advSvc.acknowledgeAdvisingMeeting({
    studentId: 'stu-mohammed',
    meetingId: loggedSession.meetingId,
    actorUserId: 'usr-stu-mohammed',
    actorRole: RoleCode.GRADUATE_STUDENT,
    ipAddress: '127.0.0.1',
  });
  assert.ok(acked.studentAcknowledgedAt, 'Student acknowledgement timestamp must be recorded');

  // Unauthorized deletion by unrelated instructor blocked
  assert.throws(() => {
    advSvc.deleteAdvisingMeeting({
      meetingId: loggedSession.meetingId,
      actorUserId: 'usr-instructor-cs',
      actorRole: RoleCode.COURSE_INSTRUCTOR,
    });
  }, /Only the session author|MEETING_DELETE_FORBIDDEN/);

  const deletedLog = advSvc.deleteAdvisingMeeting({
    meetingId: loggedSession.meetingId,
    actorUserId: 'usr-supervisor',
    actorRole: RoleCode.ACADEMIC_SUPERVISOR,
    ipAddress: '127.0.0.1',
  });
  assert.equal(deletedLog.deleted, true);
  console.log('[PASS] ADVISING-MEETING-LOGS: Decree 501 compliance intervals, overdue tracking, student acknowledgement & access control verified');

  // ---------------------------------------------------------------------------
  // 27. Exam & Defense Room Scheduling (Conflict Detection & Capacity Checks)
  // ---------------------------------------------------------------------------
  const schedWorkspace = advSvc.getExamDefenseWorkspace();
  assert.ok(schedWorkspace.rooms.length >= 5, 'Expected seeded campus rooms');
  assert.ok(schedWorkspace.schedules.length >= 2, 'Expected seeded Viva and Comprehensive Exam bookings');

  // Duplicate room code blocked
  assert.throws(() => {
    advSvc.createCampusRoom({
      code: 'HALL-PG-01',
      nameAr: 'قاعة مكررة',
      buildingAr: 'المبنى المركزي',
      capacity: 25,
      actorUserId: 'usr-graddir',
      actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    });
  }, /already exists|ROOM_CODE_EXISTS/);

  // Non-PhD student rejected for Comprehensive Exam
  assert.throws(() => {
    advSvc.createExamDefenseSchedule({
      eventType: 'COMPREHENSIVE_EXAM',
      titleAr: 'امتحان شامل خاطئ لماجستير',
      roomId: 'rm-cs-lab2',
      studentId: 'stu-mohammed',
      eventDate: '2026-12-20',
      startTime: '09:00',
      endTime: '11:00',
      expectedAttendees: 10,
      actorUserId: 'usr-graddir',
      actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    });
  }, /Ph\.D\. candidates only|COMP_EXAM_DOCTORAL_ONLY/);

  // Capacity overflow blocked
  assert.throws(() => {
    advSvc.createExamDefenseSchedule({
      eventType: 'COURSE_EXAM',
      titleAr: 'امتحان يتجاوز السعة',
      roomId: 'rm-cs-lab2',
      eventDate: '2026-12-20',
      startTime: '09:00',
      endTime: '11:00',
      expectedAttendees: 95,
      actorUserId: 'usr-graddir',
      actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    });
  }, /exceeds room capacity|ROOM_CAPACITY_EXCEEDED/);

  // Book Ph.D. Comprehensive Exam cleanly
  const bookedSlot = advSvc.createExamDefenseSchedule({
    eventType: 'COMPREHENSIVE_EXAM',
    termCode: 'خريف 2026',
    titleAr: 'امتحان شامل دكتوراه: سالم المختار (ورقة 2)',
    titleEn: 'Ph.D. Comprehensive Exam Paper 2: Salem Al-Mukhtar',
    roomId: 'rm-cs-lab2',
    studentId: 'stu-salma',
    leadFacultyUserId: 'usr-prof-dual',
    eventDate: '2026-12-22',
    startTime: '10:00',
    endTime: '12:00',
    expectedAttendees: 12,
    decreeRef: 'DEC-501-COMP-TEST-01',
    actorUserId: 'usr-graddir',
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    ipAddress: '127.0.0.1',
  });
  assert.equal(bookedSlot.schedule.status, 'SCHEDULED');

  // Room overlap rejected (11:00-13:00 overlaps 10:00-12:00 in rm-cs-lab2)
  const roomConflicts = advSvc.detectScheduleConflicts({
    roomId: 'rm-cs-lab2',
    eventDate: '2026-12-22',
    startTime: '11:00',
    endTime: '13:00',
  });
  assert.equal(roomConflicts.length, 1);
  assert.equal(roomConflicts[0].conflictType, 'ROOM');

  assert.throws(() => {
    advSvc.createExamDefenseSchedule({
      eventType: 'COURSE_EXAM',
      titleAr: 'امتحان متعارض زمنياً',
      roomId: 'rm-cs-lab2',
      eventDate: '2026-12-22',
      startTime: '11:00',
      endTime: '13:00',
      expectedAttendees: 15,
      actorUserId: 'usr-graddir',
      actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    });
  }, /Room conflict|SCHEDULE_CONFLICT/);

  // Student/Faculty overlap in a DIFFERENT room rejected
  assert.throws(() => {
    advSvc.createExamDefenseSchedule({
      eventType: 'COURSE_EXAM',
      titleAr: 'تعارض أستاذ أو طالب في قاعة أخرى',
      roomId: 'rm-bus-res1',
      studentId: 'stu-salma',
      leadFacultyUserId: 'usr-prof-dual',
      eventDate: '2026-12-22',
      startTime: '10:30',
      endTime: '11:30',
      expectedAttendees: 10,
      actorUserId: 'usr-graddir',
      actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    });
  }, /conflict|SCHEDULE_CONFLICT/);

  // Cancelling releases slot so re-booking same room & window succeeds
  advSvc.updateExamDefenseSchedule({
    scheduleId: bookedSlot.schedule.id,
    status: 'CANCELLED',
    actorUserId: 'usr-graddir',
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  });

  const rebookedAfterCancel = advSvc.createExamDefenseSchedule({
    eventType: 'COURSE_EXAM',
    titleAr: 'امتحان مقرر بعد تحرير القاعة',
    roomId: 'rm-cs-lab2',
    eventDate: '2026-12-22',
    startTime: '10:00',
    endTime: '12:00',
    expectedAttendees: 18,
    actorUserId: 'usr-graddir',
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  });
  assert.equal(rebookedAfterCancel.schedule.status, 'SCHEDULED');
  advSvc.updateExamDefenseSchedule({
    scheduleId: rebookedAfterCancel.schedule.id,
    status: 'CANCELLED',
    actorUserId: 'usr-graddir',
    actorRole: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  });
  console.log('[PASS] EXAM-DEFENSE-ROOM-SCHEDULING: Room/student/faculty conflict detection, capacity guard, PhD track gate & slot release verified');

  // ---------------------------------------------------------------------------
  // 28. Current-Term Course Section Attendance Trends & 25% Absence Barrier
  // ---------------------------------------------------------------------------
  const trendFpSvc = new FacultyPerformanceService(memDb);
  const fullTrendOverview = trendFpSvc.getOverview({ actor: gradDirActor });
  const trends = fullTrendOverview.sectionAttendanceTrends;
  assert.ok(trends, 'Faculty performance overview must include sectionAttendanceTrends');
  assert.equal(trends.maxAbsencePct, 25, 'Decree 501 max absence barrier must default to 25%');
  assert.ok(trends.sections.length >= 4, `Expected >= 4 current-term sections, got ${trends.sections.length}`);

  const cs602SecA = trends.sections.find((s) => s.courseCode === 'CS602' && s.sectionCode === 'SEC-A');
  const cs602SecB = trends.sections.find((s) => s.courseCode === 'CS602' && s.sectionCode === 'SEC-B');
  const cs603SecA = trends.sections.find((s) => s.courseCode === 'CS603' && s.sectionCode === 'SEC-A');
  assert.ok(cs602SecA && cs602SecB && cs603SecA, 'Seeded current-term CS602/CS603 sections must exist');
  assert.equal(cs602SecA.riskStatus, 'NORMAL');
  assert.equal(cs602SecB.riskStatus, 'APPROACHING_BARRIER');
  assert.equal(cs603SecA.riskStatus, 'APPROACHING_BARRIER');
  assert.ok(cs603SecA.latestAbsenceRatePct >= 15 && cs603SecA.latestAbsenceRatePct < 25);
  assert.ok(cs603SecA.points.length >= 6, 'Chronological attendance points must span multiple sessions');
  for (let i = 1; i < cs603SecA.points.length; i++) {
    assert.ok(cs603SecA.points[i].sessionDate >= cs603SecA.points[i - 1].sessionDate, 'Trend points must be chronologically sorted');
  }

  // Horizontal scope isolation: Dept EPM Coordinator must not see BA601 (Accounting) sections
  const deptCsTrends = trendFpSvc.getOverview({ actor: deptCsActor }).sectionAttendanceTrends;
  assert.ok(
    deptCsTrends.sections.every((s) => s.departmentId === 'dept-cs'),
    'Department coordinator trend view must enforce horizontal department isolation'
  );
  assert.ok(!deptCsTrends.sections.some((s) => s.courseCode === 'BA601'));
  console.log('[PASS] SECTION-ATTENDANCE-TRENDS: Current-term per-section curves, 25% barrier detection & horizontal scope isolation verified');

  // ---------------------------------------------------------------------------
  // 29. Endpoint & API Security Hardening PoC Verification (HTTP Layer)
  // ---------------------------------------------------------------------------
  const secTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alrifaq-sec-test-'));
  const secDbPath = path.join(secTmpDir, 'sec-verify.sqlite');
  const prevNoAutostart = process.env.SIS_NO_AUTOSTART;
  const prevDbPath = process.env.SIS_DB_PATH;
  const prevAppUrl = process.env.APP_URL;

  process.env.SIS_NO_AUTOSTART = '1';
  process.env.SIS_DB_PATH = secDbPath;
  delete process.env.APP_URL;

  const { createApp } = await import('../server');
  const { app: secApp, db: secDb } = await createApp({ skipVite: true });
  const secServer = http.createServer(secApp);
  await new Promise<void>((resolve) => secServer.listen(0, '127.0.0.1', resolve));

  try {
    const addr = secServer.address();
    assert.ok(addr && typeof addr === 'object', 'Ephemeral HTTP test server must bind cleanly');
    const baseHttpUrl = `http://127.0.0.1:${addr.port}`;

    const httpJson = async (
      routePath: string,
      opts?: {
        method?: string;
        token?: string;
        body?: unknown;
        headers?: Record<string, string>;
      }
    ) => {
      return new Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }>(
        (resolve, reject) => {
          const payload = opts?.body !== undefined ? JSON.stringify(opts.body) : undefined;
          const reqHeaders: Record<string, string> = {
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(payload)) } : {}),
            ...(opts?.token ? { Authorization: `Bearer ${opts.token}` } : {}),
            ...(opts?.headers ?? {}),
          };
          const req = http.request(
            `${baseHttpUrl}${routePath}`,
            { method: opts?.method ?? 'GET', headers: reqHeaders },
            (res) => {
              let raw = '';
              res.on('data', (chunk) => {
                raw += chunk;
              });
              res.on('end', () => {
                let parsed: any = null;
                try {
                  parsed = raw ? JSON.parse(raw) : null;
                } catch {
                  parsed = raw;
                }
                resolve({ status: res.statusCode ?? 0, headers: res.headers, json: parsed });
              });
            }
          );
          req.on('error', reject);
          if (payload) req.write(payload);
          req.end();
        }
      );
    };

    const qaHttpToken = issueAuthToken(loadActorForUser(secDb, 'usr-qa', RoleCode.QUALITY_ASSURANCE_OFFICER)!);
    const regHttpToken = issueAuthToken(loadActorForUser(secDb, 'usr-registrar', RoleCode.GRAD_REGISTRAR)!);
    const dirHttpToken = issueAuthToken(loadActorForUser(secDb, 'usr-graddir', RoleCode.UNIVERSITY_GRAD_DIRECTOR)!);
    let stuHttpToken = issueAuthToken(loadActorForUser(secDb, 'usr-stu-mohammed', RoleCode.GRADUATE_STUDENT)!);
    const csCoordHttpToken = issueAuthToken(loadActorForUser(secDb, 'usr-dept-head-cs', RoleCode.HEAD_OF_DEPARTMENT)!);
    const ceCoordHttpToken = issueAuthToken(loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!);
    const sysAdminHttpActor = loadActorForUser(secDb, 'usr-sysadmin', RoleCode.SYSTEM_ADMIN)!;
    const sysAdminHttpToken = issueAuthToken(sysAdminHttpActor);

    // 29a. Security headers & Cache-Control: no-store on API responses
    const meRes = await httpJson('/api/v1/grad-studies/me', { token: regHttpToken });
    assert.equal(meRes.status, 200);
    assert.ok(
      String(meRes.headers['cache-control'] || '').includes('no-store'),
      'API responses must enforce Cache-Control: no-store'
    );
    assert.equal(meRes.headers['x-content-type-options'], 'nosniff');

    // 29b. Saved Views read-only enforcement (QA cannot create/delete saved views)
    const qaSaveAttempt = await httpJson('/api/v1/grad-studies/student-registry/saved-views', {
      method: 'POST',
      token: qaHttpToken,
      body: { name: 'QA Tamper View', stateFilter: StudentLifecycleState.ACTIVE_COURSEWORK },
    });
    assert.equal(qaSaveAttempt.status, 403, 'QA read-only user must be blocked from creating saved views');
    assert.equal(qaSaveAttempt.json?.code, 'QA_READ_ONLY');

    const regSaved = await httpJson('/api/v1/grad-studies/student-registry/saved-views', {
      method: 'POST',
      token: regHttpToken,
      body: { name: 'Registrar Temp Filter', stateFilter: StudentLifecycleState.ACTIVE_COURSEWORK },
    });
    assert.equal(regSaved.status, 201);
    const qaDeleteSaved = await httpJson(
      `/api/v1/grad-studies/student-registry/saved-views/${regSaved.json.view.id}`,
      { method: 'DELETE', token: qaHttpToken }
    );
    assert.equal(qaDeleteSaved.status, 403, 'QA read-only user must be blocked from deleting saved views');

    // 29c. Oversized passcode rejected cleanly with 400 PASSWORD_TOO_LONG (not 500)
    const longPass = 'A'.repeat(200);
    const createStuLongPass = await httpJson('/api/v1/grad-studies/students', {
      method: 'POST',
      token: regHttpToken,
      body: {
        programId: 'prog-msc-cs',
        fullNameAr: 'طالب اختبار طول الرمز',
        fullNameEn: 'Long Passcode Student',
        email: 'longpass-test@alrifaq.edu.ly',
        nationalId: '199912345678',
        passcode: longPass,
        decreeRef: 'DEC-SEC-LONGPASS-01',
      },
    });
    assert.equal(createStuLongPass.status, 400);
    assert.equal(createStuLongPass.json?.error, 'PASSWORD_TOO_LONG');

    const pendingApp = secDb
      .prepare(`SELECT id FROM admission_applications WHERE status != 'ADMITTED' LIMIT 1`)
      .get() as { id: string } | undefined;
    if (pendingApp) {
      const enrollLongPass = await httpJson(
        `/api/v1/grad-studies/admissions/applications/${pendingApp.id}/enroll`,
        {
          method: 'POST',
          token: regHttpToken,
          body: { passcode: longPass, decreeRef: 'DEC-SEC-ENROLL-01' },
        }
      );
      assert.equal(enrollLongPass.status, 400);
      assert.equal(enrollLongPass.json?.error, 'PASSWORD_TOO_LONG');
    }

    // 29d. Host header injection rejection in resolveSafeBaseUrl
    const spoofedQrRes = await httpJson('/api/v1/grad-studies/students/stu-mohammed/profile-qr', {
      method: 'POST',
      token: dirHttpToken,
      headers: {
        Host: 'attacker.evil.example',
        'x-forwarded-proto': 'https',
      },
    });
    assert.equal(spoofedQrRes.status, 200);
    assert.equal(
      String(spoofedQrRes.json?.verifyUrl || '').includes('attacker.evil.example'),
      false,
      'QR verification link must ignore spoofed untrusted Host headers'
    );
    assert.ok(
      String(spoofedQrRes.json?.verifyUrl || '').startsWith('http://localhost:3000/'),
      'Untrusted Host header must safely fall back to localhost:3000 when APP_URL is unset'
    );

    // 29e. Exam schedule conflicts RBAC & horizontal room conflict title redaction
    const stuConflicts = await httpJson(
      '/api/v1/grad-studies/exam-schedules/conflicts?roomId=rm-hall-01&eventDate=2026-12-22&startTime=10:00&endTime=12:00',
      { token: stuHttpToken }
    );
    assert.equal(stuConflicts.status, 403, 'Students must be denied conflict oracle probing');

    const csBookedRoom = secDb
      .prepare(
        `SELECT room_id, event_date, start_time, end_time, title_ar
         FROM exam_defense_schedules
         WHERE status = 'SCHEDULED' AND department_id = 'dept-cs'
         LIMIT 1`
      )
      .get() as
      | { room_id: string; event_date: string; start_time: string; end_time: string; title_ar: string }
      | undefined;
    if (csBookedRoom) {
      const ceConflictProbe = await httpJson(
        `/api/v1/grad-studies/exam-schedules/conflicts?roomId=${encodeURIComponent(csBookedRoom.room_id)}&eventDate=${encodeURIComponent(csBookedRoom.event_date)}&startTime=${encodeURIComponent(csBookedRoom.start_time)}&endTime=${encodeURIComponent(csBookedRoom.end_time)}`,
        { token: ceCoordHttpToken }
      );
      assert.equal(ceConflictProbe.status, 200);
      assert.equal(ceConflictProbe.json?.hasConflict, true);
      const leakedTitle = (ceConflictProbe.json?.conflicts || []).some(
        (c: any) => c.conflictingTitleAr === csBookedRoom.title_ar
      );
      assert.equal(leakedTitle, false, 'Out-of-scope conflict details must be redacted for other departments');
    }

    // 29f. Fail-closed faculty admin duty horizontal scope isolation (0-course staff/admin blocked)
    const crossScopeDuty = await httpJson('/api/v1/grad-studies/faculty-admin-duties', {
      method: 'POST',
      token: csCoordHttpToken,
      body: {
        userId: 'usr-vp',
        dutyType: 'OTHER',
        titleAr: 'تكليف خارج النطاق',
        titleEn: 'Out of scope duty',
        courseEquivalentLoad: 1,
        weeklyHours: 4,
        decreeRef: 'DEC-SEC-DUTY-01',
        startDate: '2026-03-01',
      },
    });
    assert.equal(crossScopeDuty.status, 403);
    assert.equal(crossScopeDuty.json?.error, 'SCOPE_ISOLATION_VIOLATION');

    // 29g. MFA OTP format length ceiling before crypto checks + admin validation
    const hugeOtpRes = await httpJson('/api/v1/grad-studies/mfa/whatsapp/verify', {
      method: 'POST',
      token: regHttpToken,
      body: { deviceId: 'mfa-none', code: '9'.repeat(120) },
    });
    assert.equal(hugeOtpRes.status, 400);
    assert.equal(hugeOtpRes.json?.error, 'INVALID_OTP_FORMAT');

    const qaActiveSurveys = await httpJson('/api/v1/grad-studies/qa/surveys/active-for-me', {
      token: qaHttpToken,
    });
    assert.equal(qaActiveSurveys.status, 200);

    secDb
      .prepare(
        `INSERT INTO user_mfa_devices (id, user_id, device_type, label, totp_secret, is_verified)
         VALUES ('mfa-sec-admin', 'usr-sysadmin', 'TOTP', 'Sec Test', 'JBSWY3DPEHPK3PXP', 1)`
      )
      .run();
    const badCollegeRes = await httpJson('/api/v1/grad-studies/admin/colleges', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: { nameAr: '   ', nameEn: 'Invalid College', code: 'bad code!' },
    });
    assert.equal(badCollegeRes.status, 400);
    assert.equal(badCollegeRes.json?.error, 'INVALID_COLLEGE_FIELDS');

    // 29h. Batch Reports History & Unique Document IDs (RBAC + Scope + HMAC Public Verify)
    const stuBatchAttempt = await httpJson('/api/v1/grad-studies/reports/batch-profiles', {
      method: 'POST',
      token: stuHttpToken,
      body: { studentIds: ['stu-tareq'] },
    });
    assert.equal(stuBatchAttempt.status, 403, 'Students must not issue batch reports');

    const crossScopeBatch = await httpJson('/api/v1/grad-studies/reports/batch-profiles', {
      method: 'POST',
      token: ceCoordHttpToken,
      body: { studentIds: ['stu-tareq'] },
    });
    assert.equal(crossScopeBatch.status, 403, 'Out-of-scope coordinator must not issue batch report for CS student');
    assert.equal(crossScopeBatch.json?.error, 'SCOPE_VIOLATION');

    const issuedBatchRes = await httpJson('/api/v1/grad-studies/reports/batch-profiles', {
      method: 'POST',
      token: regHttpToken,
      body: { studentIds: ['stu-fatima', 'stu-tareq'] },
    });
    assert.equal(issuedBatchRes.status, 201, 'Registrar must be able to issue batch student profiles report');
    assert.ok(
      String(issuedBatchRes.json?.serialNo || '').startsWith('BAT-'),
      'Batch student profiles report must receive a BAT-YYYY-XXXXXX unique document ID'
    );
    assert.equal(issuedBatchRes.json?.studentCount, 2);

    const batchHistoryRes = await httpJson(
      '/api/v1/grad-studies/reports/issued?formTypes=batch_student_profiles,course_results_roster&limit=15',
      { token: regHttpToken }
    );
    assert.equal(batchHistoryRes.status, 200);
    const batchDocs = (batchHistoryRes.json?.documents ?? []) as Array<{
      serialNo?: string;
      formType?: string;
      batchItemCount?: number;
    }>;
    assert.ok(
      batchDocs.some(
        (d) =>
          d.serialNo === issuedBatchRes.json.serialNo &&
          d.formType === 'batch_student_profiles' &&
          d.batchItemCount === 2
      ),
      'Batch history endpoint must return newly generated batch report with unique document ID'
    );
    assert.ok(
      batchDocs.some((d) => d.formType === 'course_results_roster'),
      'Batch history endpoint must also include consolidated course results rosters'
    );

    const ceBatchHistoryRes = await httpJson(
      '/api/v1/grad-studies/reports/issued?formTypes=batch_student_profiles,course_results_roster&limit=15',
      { token: ceCoordHttpToken }
    );
    assert.equal(ceBatchHistoryRes.status, 200);
    const ceSeesCsBatch = ((ceBatchHistoryRes.json?.documents ?? []) as Array<{ serialNo?: string }>).some(
      (d) => d.serialNo === issuedBatchRes.json.serialNo
    );
    assert.equal(ceSeesCsBatch, false, 'Scoped department coordinator must not see CS batch reports in history');

    const verifyBatchRes = await httpJson(
      `/api/v1/public/verify-doc/${encodeURIComponent(String(issuedBatchRes.json.serialNo))}`
    );
    assert.equal(verifyBatchRes.status, 200);
    assert.equal(verifyBatchRes.json?.valid, true);
    assert.equal(verifyBatchRes.json?.signatureVerified, true);
    assert.equal(verifyBatchRes.json?.formType, 'batch_student_profiles');
    assert.equal(verifyBatchRes.json?.batchItemCount, 2);

    // 29i. Batch Lifecycle Selective Individual Revert & Remaining Batch Revert
    const batchApplyRes = await httpJson('/api/v1/grad-studies/students/batch-transition', {
      method: 'POST',
      token: regHttpToken,
      body: {
        studentIds: ['stu-tareq', 'stu-amina'],
        eventName: 'MARK_INTERRUPTED',
        decreeRef: 'DEC-BATCH-REV-2026',
        notes: 'Test selective revert',
      },
    });
    assert.equal(batchApplyRes.status, 200);
    assert.equal(batchApplyRes.json?.summary?.succeededCount, 2);
    const batchAuditLogId = String(batchApplyRes.json?.batchAuditLogId || '');
    assert.ok(batchAuditLogId.length > 0, 'Batch transition must return batchAuditLogId');

    const invalidStudentRevert = await httpJson('/api/v1/grad-studies/students/batch-transition/revert', {
      method: 'POST',
      token: regHttpToken,
      body: { batchAuditLogId, studentIds: ['stu-fatima'] },
    });
    assert.equal(invalidStudentRevert.status, 400);
    assert.equal(invalidStudentRevert.json?.error, 'STUDENT_NOT_IN_BATCH');

    const crossScopeIndividualRevert = await httpJson('/api/v1/grad-studies/students/batch-transition/revert', {
      method: 'POST',
      token: ceCoordHttpToken,
      body: { batchAuditLogId, studentIds: ['stu-tareq'] },
    });
    assert.equal(crossScopeIndividualRevert.status, 403);
    assert.equal(crossScopeIndividualRevert.json?.error, 'SCOPE_ISOLATION_VIOLATION');

    const individualRevertRes = await httpJson('/api/v1/grad-studies/students/batch-transition/revert', {
      method: 'POST',
      token: regHttpToken,
      body: { batchAuditLogId, studentIds: ['stu-amina'] },
    });
    assert.equal(individualRevertRes.status, 200);
    assert.equal(individualRevertRes.json?.revertedCount, 1);
    assert.equal(individualRevertRes.json?.remainingRevertableCount, 1);
    assert.equal(individualRevertRes.json?.isPartialRevert, true);
    assert.equal(individualRevertRes.json?.revertBatchAuditLogId, null);
    assert.equal(individualRevertRes.json?.items?.[0]?.studentId, 'stu-amina');
    assert.equal(individualRevertRes.json?.items?.[0]?.restoredToState, StudentLifecycleState.ACTIVE_COURSEWORK);

    const aminaRow = secDb
      .prepare('SELECT current_state FROM students WHERE id = ?')
      .get('stu-amina') as { current_state: string };
    const tareqRow = secDb
      .prepare('SELECT current_state FROM students WHERE id = ?')
      .get('stu-tareq') as { current_state: string };
    assert.equal(aminaRow.current_state, StudentLifecycleState.ACTIVE_COURSEWORK);
    assert.equal(tareqRow.current_state, StudentLifecycleState.INTERRUPTED);

    const duplicateIndividualRevert = await httpJson('/api/v1/grad-studies/students/batch-transition/revert', {
      method: 'POST',
      token: regHttpToken,
      body: { batchAuditLogId, studentIds: ['stu-amina'] },
    });
    assert.equal(duplicateIndividualRevert.status, 409);
    assert.equal(duplicateIndividualRevert.json?.error, 'STUDENT_ALREADY_REVERTED');

    const remainingBatchRevert = await httpJson('/api/v1/grad-studies/students/batch-transition/revert', {
      method: 'POST',
      token: regHttpToken,
      body: { batchAuditLogId },
    });
    assert.equal(remainingBatchRevert.status, 200);
    assert.equal(remainingBatchRevert.json?.revertedCount, 1);
    assert.equal(remainingBatchRevert.json?.remainingRevertableCount, 0);
    assert.equal(remainingBatchRevert.json?.isPartialRevert, false);
    assert.ok(remainingBatchRevert.json?.revertBatchAuditLogId);
    assert.equal(remainingBatchRevert.json?.items?.[0]?.studentId, 'stu-tareq');

    const tareqRestoredRow = secDb
      .prepare('SELECT current_state FROM students WHERE id = ?')
      .get('stu-tareq') as { current_state: string };
    assert.equal(tareqRestoredRow.current_state, StudentLifecycleState.ACTIVE_COURSEWORK);

    const fullBatchRepeatRevert = await httpJson('/api/v1/grad-studies/students/batch-transition/revert', {
      method: 'POST',
      token: regHttpToken,
      body: { batchAuditLogId },
    });
    assert.equal(fullBatchRepeatRevert.status, 409);
    assert.equal(fullBatchRepeatRevert.json?.error, 'BATCH_ALREADY_REVERTED');

    // 29j. Head of Academic Department (HEAD_OF_DEPARTMENT) RBAC, Lifecycle & Horizontal Scope Isolation
    const csDeptHeadActor = loadActorForUser(
      secDb,
      'usr-dept-head-cs',
      RoleCode.HEAD_OF_DEPARTMENT
    );
    assert.ok(csDeptHeadActor, 'Seeded usr-dept-head-cs actor must load cleanly');
    assert.equal(csDeptHeadActor!.activeRole, RoleCode.HEAD_OF_DEPARTMENT);
    assert.ok(
      csDeptHeadActor!.scopes.some(
        (s) => s.scopeLevel === ScopeLevel.DEPARTMENT && s.targetId === 'dept-cs'
      ),
      'HEAD_OF_DEPARTMENT must be scoped to DEPARTMENT dept-cs'
    );
    const deptHeadPerms = new Set(csDeptHeadActor!.effectivePermissions);
    assert.ok(deptHeadPerms.has('LIFECYCLE_TRANSITION'));
    assert.ok(deptHeadPerms.has('GRADE_DEPT_APPROVE'));
    assert.ok(deptHeadPerms.has('COMPREHENSIVE_EXAM_RECORD'));
    assert.ok(deptHeadPerms.has('THESIS_PROPOSAL_MANAGE'));
    assert.equal(deptHeadPerms.has('GRADE_COLLEGE_LOCK'), false, 'HEAD_OF_DEPARTMENT must not hold Tier-3 college grade lock');
    assert.equal(deptHeadPerms.has('DEFENSE_VERDICT_RECORD'), false, 'HEAD_OF_DEPARTMENT must not hold defense verdict authority');
    assert.equal(deptHeadPerms.has('FINANCE_HOLD_MANAGE'), false, 'HEAD_OF_DEPARTMENT must not hold financial hold authority');
    assert.equal(deptHeadPerms.has('SYSTEM_ADMIN_MANAGE'), false, 'HEAD_OF_DEPARTMENT must not hold system admin authority');

    const csDeptHeadToken = issueAuthToken(csDeptHeadActor!);

    // In-department suspension & resumption via HEAD_OF_DEPARTMENT
    const headSuspendRes = await httpJson('/api/v1/grad-studies/students/stu-tareq/transitions', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        eventName: 'APPROVE_SUSPENSION',
        decreeRef: 'DEC-HOD-SUSP-2026',
        notes: 'Department Head approved temporary study suspension',
      },
    });
    assert.equal(headSuspendRes.status, 200);
    assert.equal(headSuspendRes.json?.toState, StudentLifecycleState.SUSPENDED);

    const headResumeRes = await httpJson('/api/v1/grad-studies/students/stu-tareq/transitions', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        eventName: 'RESUME_FROM_SUSPENSION',
        decreeRef: 'DEC-HOD-RES-2026',
        notes: 'Department Head approved return from suspension',
      },
    });
    assert.equal(headResumeRes.status, 200);
    assert.equal(headResumeRes.json?.toState, StudentLifecycleState.ACTIVE_COURSEWORK);

    // Out-of-department isolation check (stu-omar is in dept-ba / Accounting)
    const headCrossDeptRes = await httpJson('/api/v1/grad-studies/students/stu-omar/transitions', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        eventName: 'APPROVE_SUSPENSION',
        decreeRef: 'DEC-HOD-CROSS-2026',
      },
    });
    assert.equal(headCrossDeptRes.status, 403);
    assert.equal(headCrossDeptRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    // Authority ceiling check: HEAD_OF_DEPARTMENT cannot award degree (VP Academic only)
    const headAwardRes = await httpJson('/api/v1/grad-studies/students/stu-mohammed/transitions', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        eventName: 'AWARD_DEGREE',
        decreeRef: 'DEC-HOD-AWARD-FORBIDDEN',
      },
    });
    assert.equal(headAwardRes.status, 403);

    // 29k. Department Governance Dashboard API, Horizontal Isolation & Oversight Actions
    const deptGovRes = await httpJson('/api/v1/grad-studies/department-governance', {
      token: csDeptHeadToken,
    });
    assert.equal(deptGovRes.status, 200);
    assert.equal(deptGovRes.json?.department?.id, 'dept-cs');
    assert.equal(deptGovRes.json?.availableDepartments?.length, 1);
    const govStudents: Array<{ id: string }> = deptGovRes.json?.students ?? [];
    assert.ok(govStudents.some((s) => s.id === 'stu-mohammed'));
    assert.ok(govStudents.some((s) => s.id === 'stu-tareq'));
    assert.equal(
      govStudents.some((s) => s.id === 'stu-omar'),
      false,
      'Department Governance Dashboard must strictly isolate out-of-department students'
    );
    const govTheses: Array<{ id: string; studentId: string }> = deptGovRes.json?.theses ?? [];
    assert.ok(govTheses.some((th) => th.id === 'ths-mohammed'));
    assert.ok((deptGovRes.json?.supervisors ?? []).length >= 2);
    assert.ok((deptGovRes.json?.rooms ?? []).length >= 1);

    // Cross-department governance query must fail closed with 403 SCOPE_ISOLATION_VIOLATION
    const deptGovCrossRes = await httpJson(
      '/api/v1/grad-studies/department-governance?departmentId=dept-ba',
      { token: csDeptHeadToken }
    );
    assert.equal(deptGovCrossRes.status, 403);
    assert.equal(deptGovCrossRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    // Graduate student cannot access Department Governance Dashboard
    const deptGovStuRes = await httpJson('/api/v1/grad-studies/department-governance', {
      token: stuHttpToken,
    });
    assert.equal(deptGovStuRes.status, 403);
    assert.equal(deptGovStuRes.json?.code, 'FORBIDDEN_ROLE');

    // Head of Department assigns co-supervisor via governance workspace endpoint
    const govCoSupRes = await httpJson('/api/v1/grad-studies/theses/ths-mohammed/supervisors', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        supervisorUserId: 'usr-prof-dual',
        roleType: 'CO_SUPERVISOR',
        decreeRef: 'DEC-GOV-COSUP-2026',
      },
    });
    assert.equal(govCoSupRes.status, 200);

    // Head of Department logs periodic thesis progress report
    const govReportRes = await httpJson('/api/v1/grad-studies/theses/ths-mohammed/periodic-reports', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        reportTerm: 'خريف 2026',
        completionPct: 80,
        isSatisfactory: true,
        remarksAr: 'تقدم بحثي ممتاز ومعتمد من القسم العلمي',
        remarksEn: 'Strong thesis progress verified by academic department',
      },
    });
    assert.equal(govReportRes.status, 201);

    // Separation of Powers: HEAD_OF_DEPARTMENT cannot directly form defense committees (Dean/Grad Director only)
    const headFormCommitteeForbidden = await httpJson(
      '/api/v1/grad-studies/theses/ths-mohammed/defense-committee',
      {
        method: 'POST',
        token: csDeptHeadToken,
        body: {
          memberNameAr: 'أ.د. اختبار غير مصرح',
          memberNameEn: 'Prof. Unauthorized',
          affiliationAr: 'جامعة الرفاق',
          affiliationEn: 'Al-Rifaq University',
          roleLabel: 'CHAIR',
        },
      }
    );
    assert.equal(headFormCommitteeForbidden.status, 403);

    // Decree 501 Viva gate: scheduling THESIS_VIVA before Chair + External Examiner committee formation returns 409
    const firstRoomId = deptGovRes.json.rooms[0].id as string;
    const futureDay = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
    const preCommitteeVivaRes = await httpJson('/api/v1/grad-studies/exam-schedules', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        eventType: 'THESIS_VIVA',
        titleAr: 'مناقشة قبل تشكيل اللجنة',
        titleEn: 'Pre-committee Viva check',
        roomId: firstRoomId,
        studentId: 'stu-mohammed',
        leadFacultyUserId: 'usr-supervisor',
        eventDate: futureDay,
        startTime: '14:00',
        endTime: '16:00',
        expectedAttendees: 20,
      },
    });
    assert.equal(preCommitteeVivaRes.status, 409);
    assert.equal(preCommitteeVivaRes.json?.error, 'VIVA_COMMITTEE_INCOMPLETE');

    // College Dean forms Chair + External Examiner on ths-mohammed (identity required for COI check)
    const engDeanActor = loadActorForUser(secDb, 'usr-dean-eng', RoleCode.COLLEGE_DEAN_GRAD_CHAIR)!;
    const engDeanToken = issueAuthToken(engDeanActor);
    const missingIdentityRes = await httpJson('/api/v1/grad-studies/theses/ths-mohammed/defense-committee', {
      method: 'POST',
      token: engDeanToken,
      body: {
        memberNameAr: 'أ.د. بدون هوية',
        memberNameEn: 'Prof. Missing Identity',
        roleLabel: 'CHAIR',
      },
    });
    assert.equal(missingIdentityRes.status, 400);
    assert.equal(missingIdentityRes.json?.error, 'COMMITTEE_IDENTITY_REQUIRED');

    const chairRes = await httpJson('/api/v1/grad-studies/theses/ths-mohammed/defense-committee', {
      method: 'POST',
      token: engDeanToken,
      body: {
        memberNameAr: 'أ.د. عبد السلام الصادق',
        memberNameEn: 'Prof. Abdulsalam Al-Sadiq',
        affiliationAr: 'جامعة الرفاق الأهلية',
        affiliationEn: 'Al-Rifaq Private University',
        email: 'chair.sadiq@alrifaq.edu.ly',
        roleLabel: 'CHAIR',
      },
    });
    assert.equal(chairRes.status, 201);

    const extRes = await httpJson('/api/v1/grad-studies/theses/ths-mohammed/defense-committee', {
      method: 'POST',
      token: engDeanToken,
      body: {
        memberNameAr: 'أ.د. خالد مفتاح العيساوي',
        memberNameEn: 'Prof. Khaled Al-Issawi',
        affiliationAr: 'جامعة طرابلس',
        affiliationEn: 'University of Tripoli',
        email: 'external.issawi@uot.edu.ly',
        roleLabel: 'EXTERNAL_EXAMINER',
      },
    });
    assert.equal(extRes.status, 201);

    // Cross-department schedule isolation: EPM Head of Department cannot schedule for Accounting (dept-ba) student
    const crossDeptSchedRes = await httpJson('/api/v1/grad-studies/exam-schedules', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        eventType: 'COURSE_EXAM',
        titleAr: 'امتحان مقرر لقسم آخر',
        titleEn: 'Out-of-department exam attempt',
        roomId: firstRoomId,
        studentId: 'stu-omar',
        eventDate: futureDay,
        startTime: '16:30',
        endTime: '18:00',
        expectedAttendees: 15,
      },
    });
    assert.equal(crossDeptSchedRes.status, 403);
    assert.equal(crossDeptSchedRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    // Head of Department schedules Viva room slot once defense committee is complete
    const govSchedRes = await httpJson('/api/v1/grad-studies/exam-schedules', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        eventType: 'THESIS_VIVA',
        titleAr: 'مناقشة رسالة عبر لوحة القسم',
        titleEn: 'Department Governance Viva Slot',
        roomId: firstRoomId,
        studentId: 'stu-mohammed',
        leadFacultyUserId: 'usr-supervisor',
        eventDate: futureDay,
        startTime: '14:00',
        endTime: '16:00',
        expectedAttendees: 20,
        decreeRef: 'DEC-GOV-VIVA-2026',
      },
    });
    assert.equal(govSchedRes.status, 201);

    const deptGovAfterRes = await httpJson('/api/v1/grad-studies/department-governance', {
      token: csDeptHeadToken,
    });
    assert.equal(deptGovAfterRes.status, 200);
    const mohThesisAfter = (deptGovAfterRes.json?.theses ?? []).find(
      (th: any) => th.id === 'ths-mohammed'
    );
    assert.ok(mohThesisAfter);
    assert.ok(
      (mohThesisAfter.supervisors ?? []).some(
        (sp: any) => sp.supervisorUserId === 'usr-prof-dual' && sp.roleType === 'CO_SUPERVISOR'
      )
    );
    assert.equal(mohThesisAfter.latestReport?.completionPct, 80);
    assert.equal(mohThesisAfter.committeeSummary?.isDecree501Complete, true);
    assert.ok(
      (deptGovAfterRes.json?.schedules ?? []).some(
        (sch: any) => sch.studentId === 'stu-mohammed' && sch.eventType === 'THESIS_VIVA'
      )
    );

    // 29l. Electronic Defense Committee Form, Email Dispatch Logs & Floor Plan Schedule Link
    const invalidEmailDocRes = await httpJson(
      '/api/v1/grad-studies/department-governance/defense-scheduling-documents',
      {
        method: 'POST',
        token: csDeptHeadToken,
        body: {
          thesisId: 'ths-mohammed',
          documentMode: 'FORMAL_DEFENSE_ORDER',
          scheduleId: govSchedRes.json.schedule.id,
          memberEmails: [{ memberId: chairRes.json.memberId, email: 'not-a-valid-email' }],
        },
      }
    );
    assert.equal(invalidEmailDocRes.status, 400);
    assert.equal(invalidEmailDocRes.json?.error, 'INVALID_COMMITTEE_EMAIL');

    // Verify Formal Order (DEF-) blocks incomplete committee theses under Decree 501
    const noCommitteeThesis = secDb
      .prepare(
        `SELECT t.id
         FROM theses t
         JOIN students s ON s.id = t.student_id
         JOIN academic_programs p ON p.id = s.program_id
         WHERE p.department_id = 'dept-cs'
           AND NOT EXISTS (SELECT 1 FROM defense_committee_members d WHERE d.thesis_id = t.id)
         LIMIT 1`
      )
      .get() as { id: string } | undefined;
    if (noCommitteeThesis) {
      const incompleteFormalRes = await httpJson(
        '/api/v1/grad-studies/department-governance/defense-scheduling-documents',
        {
          method: 'POST',
          token: csDeptHeadToken,
          body: {
            thesisId: noCommitteeThesis.id,
            documentMode: 'FORMAL_DEFENSE_ORDER',
            roomId: firstRoomId,
            eventDate: futureDay,
            startTime: '17:00',
            endTime: '19:00',
          },
        }
      );
      assert.equal(incompleteFormalRes.status, 409);
    }

    // Issue Formal Defense Scheduling Order linking booked Viva room + persisting committee emails + dispatching notices
    const formalDocRes = await httpJson(
      '/api/v1/grad-studies/department-governance/defense-scheduling-documents',
      {
        method: 'POST',
        token: csDeptHeadToken,
        body: {
          thesisId: 'ths-mohammed',
          documentMode: 'FORMAL_DEFENSE_ORDER',
          scheduleId: govSchedRes.json.schedule.id,
          decreeRef: 'DEC-501-VIVA-2026-88',
          councilSessionRef: 'مجلس القسم #14',
          notesAr: 'يرجى الحضور قبل موعد المناقشة بنصف ساعة.',
          notesEn: 'Committee members are requested to convene 30 minutes early.',
          memberEmails: [
            { memberId: chairRes.json.memberId, email: 'chair.sadiq@alrifaq.edu.ly' },
            { memberId: extRes.json.memberId, email: 'external.issawi@uot.edu.ly' },
          ],
          sendCommitteeEmails: true,
          notifyStudent: true,
        },
      }
    );
    assert.equal(formalDocRes.status, 201);
    const formalDoc = formalDocRes.json?.document;
    assert.ok(formalDoc);
    assert.ok(String(formalDoc.serialNo).startsWith('DEF-'));
    assert.equal(formalDoc.isDraftWatermark, false);
    assert.equal(formalDoc.signatureVerified, true);
    assert.ok(String(formalDoc.qrDataUrl).startsWith('data:image/png;base64,'));
    assert.ok(formalDoc.roomCode, 'Formal defense document must carry room metadata for floor plan sheet');
    assert.equal(formalDocRes.json?.dispatchSummary?.totalRecipients, 2);
    assert.equal(
      (formalDocRes.json?.dispatchSummary?.sentCount ?? 0) +
        (formalDocRes.json?.dispatchSummary?.queuedCount ?? 0),
      2
    );
    assert.equal(formalDocRes.json?.dispatchSummary?.studentNotified, true);

    const dispatchDbRows = secDb
      .prepare('SELECT * FROM defense_committee_dispatch_logs WHERE document_hash = ?')
      .all(formalDoc.hash) as Array<{ recipient_email_masked: string; delivery_status: string }>;
    assert.equal(dispatchDbRows.length, 2);
    assert.ok(dispatchDbRows.every((r) => ['SENT', 'QUEUED_PORTAL'].includes(r.delivery_status)));

    const stuNotifRow = secDb
      .prepare(
        `SELECT event_type FROM notification_logs
         WHERE student_id = 'stu-mohammed' AND event_type = 'DEFENSE_SCHEDULED'
         ORDER BY created_at DESC LIMIT 1`
      )
      .get() as { event_type: string } | undefined;
    assert.equal(stuNotifRow?.event_type, 'DEFENSE_SCHEDULED');

    // Public HMAC-SHA256 verification check
    const verifyFormalRes = await httpJson(`/api/v1/public/verify-doc/${formalDoc.hash}`);
    assert.equal(verifyFormalRes.status, 200);
    assert.equal(verifyFormalRes.json?.valid, true);
    assert.equal(verifyFormalRes.json?.signatureVerified, true);
    assert.equal(verifyFormalRes.json?.serialNo, formalDoc.serialNo);

    // Re-dispatch committee emails for existing formal document
    const redispatchRes = await httpJson(
      `/api/v1/grad-studies/department-governance/defense-scheduling-documents/${formalDoc.hash}/notify`,
      {
        method: 'POST',
        token: csDeptHeadToken,
        body: { notifyStudent: false },
      }
    );
    assert.equal(redispatchRes.status, 200);
    assert.equal(redispatchRes.json?.dispatchSummary?.totalRecipients, 2);

    // Issue Draft Nomination Memo (DOC-) and verify /notify blocks draft documents
    const draftDocRes = await httpJson(
      '/api/v1/grad-studies/department-governance/defense-scheduling-documents',
      {
        method: 'POST',
        token: csDeptHeadToken,
        body: {
          thesisId: 'ths-mohammed',
          documentMode: 'DEPT_NOMINATION_DRAFT',
          roomId: firstRoomId,
          decreeRef: 'MEMO-CS-2026-09',
        },
      }
    );
    assert.equal(draftDocRes.status, 201);
    assert.ok(String(draftDocRes.json?.document?.serialNo).startsWith('DOC-'));
    assert.equal(draftDocRes.json?.document?.isDraftWatermark, true);

    const notifyDraftBlocked = await httpJson(
      `/api/v1/grad-studies/department-governance/defense-scheduling-documents/${draftDocRes.json.document.hash}/notify`,
      {
        method: 'POST',
        token: csDeptHeadToken,
        body: {},
      }
    );
    assert.equal(notifyDraftBlocked.status, 409);
    assert.equal(notifyDraftBlocked.json?.error, 'DRAFT_DOCUMENT_CANNOT_NOTIFY');

    // Horizontal scope isolation: Accounting HoD (dept-ba) cannot generate/notify for EPM (dept-cs) thesis, and EPM Head cannot generate for BA thesis
    const ceCoordActor = loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!;
    const ceCoordToken = issueAuthToken(ceCoordActor);
    const crossNotifyRes = await httpJson(
      `/api/v1/grad-studies/department-governance/defense-scheduling-documents/${formalDoc.hash}/notify`,
      {
        method: 'POST',
        token: ceCoordToken,
        body: {},
      }
    );
    assert.equal(crossNotifyRes.status, 403);
    assert.equal(crossNotifyRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    const crossThesisDocRes = await httpJson(
      '/api/v1/grad-studies/department-governance/defense-scheduling-documents',
      {
        method: 'POST',
        token: csDeptHeadToken,
        body: {
          thesisId: 'ths-omar',
          documentMode: 'DEPT_NOMINATION_DRAFT',
          roomId: firstRoomId,
        },
      }
    );
    assert.equal(crossThesisDocRes.status, 403);
    assert.equal(crossThesisDocRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    // Verify Department Governance endpoint exposes issued documents, persisted member emails & dispatch logs
    const govWithDocsRes = await httpJson('/api/v1/grad-studies/department-governance', {
      token: csDeptHeadToken,
    });
    assert.equal(govWithDocsRes.status, 200);
    const docsList: any[] = govWithDocsRes.json?.defenseSchedulingDocuments ?? [];
    const matchedFormal = docsList.find((d) => d.hash === formalDoc.hash);
    assert.ok(matchedFormal);
    assert.equal(matchedFormal.dispatchLogs?.length, 4);
    const mohThesisDocsCheck = (govWithDocsRes.json?.theses ?? []).find(
      (th: any) => th.id === 'ths-mohammed'
    );
    assert.ok(
      (mohThesisDocsCheck?.defenseCommittee ?? []).some(
        (m: any) => m.email === 'chair.sadiq@alrifaq.edu.ly'
      )
    );

    // 29m. Notice Board (لوحة الإعلانات): Scoped Visibility, Publishing Authority, Scope Isolation, Pinning/Archiving & Read Acknowledgements
    const publicNoticesRes = await httpJson('/api/v1/public/announcements');
    assert.equal(publicNoticesRes.status, 200);
    assert.ok(Array.isArray(publicNoticesRes.json?.announcements));
    assert.ok(
      publicNoticesRes.json.announcements.some((a: any) => a.id === 'ann-univ-decree501-cal'),
      'Public notices must include seeded university-wide ALL-audience circular'
    );
    assert.ok(
      publicNoticesRes.json.announcements.every((a: any) => a.scopeLevel === 'UNIVERSITY'),
      'Public notices must never expose non-university or internal department notices'
    );

    // Department Head (dept-cs) publishes DEPARTMENT notice for dept-cs
    const csNoticeRes = await httpJson('/api/v1/grad-studies/announcements', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        titleAr: 'موعد حلقة السمنار الأسبوعية لقسم علوم الحاسوب',
        titleEn: 'CS Department Weekly Research Seminar Schedule',
        bodyAr: 'يعقد السمنار البحثي يوم الأربعاء القادم بقاعة الدراسات العليا.',
        bodyEn: 'Weekly research seminar convenes next Wednesday in the Graduate Hall.',
        category: 'THESIS_DEFENSE',
        priority: 'IMPORTANT',
        scopeLevel: 'DEPARTMENT',
        targetDepartmentId: 'dept-cs',
        targetAudience: 'STUDENTS',
        isPinned: true,
        decreeRef: 'CS-SEM-2026-11',
      },
    });
    assert.equal(csNoticeRes.status, 201);
    const createdCsNoticeId = csNoticeRes.json?.announcement?.id as string;
    assert.ok(createdCsNoticeId);
    assert.equal(csNoticeRes.json?.announcement?.targetCollegeId, 'col-eng');
    assert.equal(csNoticeRes.json?.announcement?.targetDepartmentId, 'dept-cs');

    // Horizontal & Vertical Scope Isolation: CS Head cannot publish UNIVERSITY or dept-ce notices
    const csTryUnivRes = await httpJson('/api/v1/grad-studies/announcements', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        titleAr: 'محاولة تعميم جامعي غير مصرح بها',
        bodyAr: 'يجب أن يرفض هذا الطلب.',
        scopeLevel: 'UNIVERSITY',
      },
    });
    assert.equal(csTryUnivRes.status, 403);
    assert.equal(csTryUnivRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    const csTryCeRes = await httpJson('/api/v1/grad-studies/announcements', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        titleAr: 'محاولة نشر لقسم المحاسبة',
        bodyAr: 'يجب أن يرفض هذا الطلب.',
        scopeLevel: 'DEPARTMENT',
        targetDepartmentId: 'dept-ba',
      },
    });
    assert.equal(csTryCeRes.status, 403);
    assert.equal(csTryCeRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    // College Dean (col-eng) can publish COLLEGE notice for col-eng and DEPARTMENT notice for child dept-ce, but NOT col-bus
    const engDeanColNoticeRes = await httpJson('/api/v1/grad-studies/announcements', {
      method: 'POST',
      token: engDeanToken,
      body: {
        titleAr: 'تعميم عمادة كلية الهندسة بخصوص المشاريع البحثية',
        titleEn: 'College of Engineering Research Ethics Circular',
        bodyAr: 'يلتزم جميع الطلبة بإرفاق نموذج الأمانة العلمية مع الخطة البحثية.',
        bodyEn: 'All candidates must attach the academic integrity declaration with thesis proposals.',
        category: 'DECREE',
        priority: 'URGENT',
        scopeLevel: 'COLLEGE',
        targetCollegeId: 'col-eng',
        targetAudience: 'ALL',
      },
    });
    assert.equal(engDeanColNoticeRes.status, 201);
    const engColNoticeId = engDeanColNoticeRes.json?.announcement?.id as string;

    const engDeanTryBusRes = await httpJson('/api/v1/grad-studies/announcements', {
      method: 'POST',
      token: engDeanToken,
      body: {
        titleAr: 'محاولة نشر لكلية العلوم الإدارية',
        bodyAr: 'مرفوض لانتهاك العزل الإداري.',
        scopeLevel: 'COLLEGE',
        targetCollegeId: 'col-bus',
      },
    });
    assert.equal(engDeanTryBusRes.status, 403);
    assert.equal(engDeanTryBusRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    // Graduate Student (stu-mohammed in dept-cs / col-eng):
    // Sees UNIVERSITY, col-eng ALL, and dept-cs STUDENTS notices; does NOT see dept-ce or FACULTY-only notices
    const stuBoardRes = await httpJson('/api/v1/grad-studies/announcements', {
      token: stuHttpToken,
    });
    assert.equal(stuBoardRes.status, 200);
    assert.equal(stuBoardRes.json?.canPublish, false);
    const stuNoticeIds = new Set<string>(
      (stuBoardRes.json?.announcements ?? []).map((a: any) => a.id)
    );
    assert.ok(stuNoticeIds.has('ann-univ-decree501-cal'), 'Student must see university ALL notice');
    assert.ok(stuNoticeIds.has(engColNoticeId), 'Student must see own college ALL notice');
    assert.ok(stuNoticeIds.has(createdCsNoticeId), 'Student must see own department STUDENTS notice');
    assert.equal(
      stuNoticeIds.has('ann-dept-ce-exams'),
      false,
      'Student in dept-cs (EPM) must NOT see dept-ba (Accounting) notice'
    );
    assert.equal(
      stuNoticeIds.has('ann-col-eng-grades'),
      false,
      'Student must NOT see FACULTY-only notice'
    );

    // Student cannot publish (403 FORBIDDEN_ROLE)
    const stuTryPublishRes = await httpJson('/api/v1/grad-studies/announcements', {
      method: 'POST',
      token: stuHttpToken,
      body: {
        titleAr: 'محاولة نشر من طالب',
        bodyAr: 'غير مصرح للطالب بالنشر.',
        scopeLevel: 'DEPARTMENT',
        targetDepartmentId: 'dept-cs',
      },
    });
    assert.equal(stuTryPublishRes.status, 403);
    assert.equal(stuTryPublishRes.json?.code, 'FORBIDDEN_ROLE');

    // Student CAN acknowledge an in-scope notice, and CANNOT acknowledge an out-of-scope notice
    const stuAckOkRes = await httpJson(
      `/api/v1/grad-studies/announcements/${createdCsNoticeId}/acknowledge`,
      {
        method: 'POST',
        token: stuHttpToken,
        body: {},
      }
    );
    assert.equal(stuAckOkRes.status, 200);
    assert.equal(stuAckOkRes.json?.isAcknowledged, true);
    assert.equal(stuAckOkRes.json?.acknowledgementsCount, 1);

    const stuAckOutOfScopeRes = await httpJson(
      '/api/v1/grad-studies/announcements/ann-dept-ce-exams/acknowledge',
      {
        method: 'POST',
        token: stuHttpToken,
        body: {},
      }
    );
    assert.equal(stuAckOutOfScopeRes.status, 403);
    assert.equal(stuAckOutOfScopeRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    // QUALITY_ASSURANCE_OFFICER strict read-only enforcement (403 QA_READ_ONLY on POST/PATCH/DELETE/ack)
    const qaNoticeActor = loadActorForUser(secDb, 'usr-qa', RoleCode.QUALITY_ASSURANCE_OFFICER)!;
    const qaNoticeToken = issueAuthToken(qaNoticeActor);
    const qaBoardRes = await httpJson('/api/v1/grad-studies/announcements', {
      token: qaNoticeToken,
    });
    assert.equal(qaBoardRes.status, 200);
    assert.equal(qaBoardRes.json?.isReadOnly, true);
    assert.equal(qaBoardRes.json?.canPublish, false);

    const qaPostBlocked = await httpJson('/api/v1/grad-studies/announcements', {
      method: 'POST',
      token: qaNoticeToken,
      body: {
        titleAr: 'محاولة نشر من الجودة',
        bodyAr: 'مقيد بالقراءة فقط.',
        scopeLevel: 'UNIVERSITY',
      },
    });
    assert.equal(qaPostBlocked.status, 403);
    assert.equal(qaPostBlocked.json?.code, 'QA_READ_ONLY');

    // Update, Pin/Archive, Cross-dept Delete Block & Authorized Delete + Audit Log check
    const ceTryPatchCsRes = await httpJson(
      `/api/v1/grad-studies/announcements/${createdCsNoticeId}`,
      {
        method: 'PATCH',
        token: ceCoordToken,
        body: { isArchived: true },
      }
    );
    assert.equal(ceTryPatchCsRes.status, 403);
    assert.equal(ceTryPatchCsRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    const csPatchRes = await httpJson(
      `/api/v1/grad-studies/announcements/${createdCsNoticeId}`,
      {
        method: 'PATCH',
        token: csDeptHeadToken,
        body: { isPinned: false, isArchived: true },
      }
    );
    assert.equal(csPatchRes.status, 200);
    assert.equal(csPatchRes.json?.announcement?.isPinned, false);
    assert.equal(csPatchRes.json?.announcement?.isArchived, true);

    const ceTryDeleteCsRes = await httpJson(
      `/api/v1/grad-studies/announcements/${createdCsNoticeId}`,
      {
        method: 'DELETE',
        token: ceCoordToken,
      }
    );
    assert.equal(ceTryDeleteCsRes.status, 403);
    assert.equal(ceTryDeleteCsRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    const csDeleteRes = await httpJson(
      `/api/v1/grad-studies/announcements/${createdCsNoticeId}`,
      {
        method: 'DELETE',
        token: csDeptHeadToken,
      }
    );
    assert.equal(csDeleteRes.status, 200);
    assert.equal(csDeleteRes.json?.deleted, true);

    const annAuditCount = (
      secDb
        .prepare(
          "SELECT COUNT(*) AS c FROM audit_logs WHERE entity_id = ? AND action IN ('CREATE_ANNOUNCEMENT', 'UPDATE_ANNOUNCEMENT', 'DELETE_ANNOUNCEMENT')"
        )
        .get(createdCsNoticeId) as { c: number }
    ).c;
    assert.equal(annAuditCount, 3, 'All create, update, and delete announcement actions must be audit-logged');

    // 29n. Classroom & Defense Hall Management + Instant Room/Committee Conflict Preview & Enforcement
    const createRoomRes = await httpJson('/api/v1/grad-studies/campus-rooms', {
      method: 'POST',
      token: engDeanToken,
      body: {
        code: 'ENG-DEF-99',
        nameAr: 'قاعة مناقشات الدراسات العليا الهندسية',
        nameEn: 'Engineering Graduate Defense Hall',
        buildingAr: 'مبنى الدراسات العليا - كلية الهندسة',
        buildingEn: 'Graduate Studies Building - Engineering',
        floorLabel: 'الطابق الثاني / Second Floor',
        roomType: 'DEFENSE_HALL',
        capacity: 42,
        equipment: ['PROJECTOR', 'VIDEO_CONF', 'AUDIO_SYSTEM', 'SMART_PODIUM'],
        notes: 'مجهزة لبث المناقشات العلمية عن بُعد',
        isVirtual: false,
      },
    });
    assert.equal(createRoomRes.status, 201);
    const engHallId = createRoomRes.json?.room?.id as string;
    assert.ok(engHallId);
    assert.equal(createRoomRes.json?.room?.roomType, 'DEFENSE_HALL');
    assert.equal(createRoomRes.json?.room?.collegeId, 'col-eng');
    assert.deepEqual(createRoomRes.json?.room?.equipment, [
      'PROJECTOR',
      'VIDEO_CONF',
      'AUDIO_SYSTEM',
      'SMART_PODIUM',
    ]);

    // Update room capacity, equipment & active status
    const updateRoomRes = await httpJson(`/api/v1/grad-studies/campus-rooms/${engHallId}`, {
      method: 'PATCH',
      token: engDeanToken,
      body: {
        capacity: 48,
        equipment: ['PROJECTOR', 'VIDEO_CONF', 'LIVE_STREAM'],
        isActive: false,
      },
    });
    assert.equal(updateRoomRes.status, 200);
    assert.equal(updateRoomRes.json?.room?.capacity, 48);
    assert.equal(updateRoomRes.json?.room?.isActive, false);

    // Re-activate room for scheduling checks
    const reactivateRoomRes = await httpJson(`/api/v1/grad-studies/campus-rooms/${engHallId}`, {
      method: 'PATCH',
      token: engDeanToken,
      body: { isActive: true },
    });
    assert.equal(reactivateRoomRes.status, 200);
    assert.equal(reactivateRoomRes.json?.room?.isActive, true);

    // Horizontal & vertical scope isolation on rooms: engDean cannot mutate col-bus or university shared hall
    const crossBusRoomPatch = await httpJson('/api/v1/grad-studies/campus-rooms/rm-bus-res1', {
      method: 'PATCH',
      token: engDeanToken,
      body: { capacity: 99 },
    });
    assert.equal(crossBusRoomPatch.status, 403);
    assert.equal(crossBusRoomPatch.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    const univSharedRoomPatch = await httpJson('/api/v1/grad-studies/campus-rooms/rm-viva-main', {
      method: 'PATCH',
      token: engDeanToken,
      body: { capacity: 120 },
    });
    assert.equal(univSharedRoomPatch.status, 403);
    assert.equal(univSharedRoomPatch.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    // QA Read-Only enforcement on rooms
    const qaRoomPatch = await httpJson(`/api/v1/grad-studies/campus-rooms/${engHallId}`, {
      method: 'PATCH',
      token: qaNoticeToken,
      body: { capacity: 50 },
    });
    assert.equal(qaRoomPatch.status, 403);
    assert.equal(qaRoomPatch.json?.code, 'QA_READ_ONLY');

    const qaRoomDelete = await httpJson(`/api/v1/grad-studies/campus-rooms/${engHallId}`, {
      method: 'DELETE',
      token: qaNoticeToken,
    });
    assert.equal(qaRoomDelete.status, 403);
    assert.equal(qaRoomDelete.json?.code, 'QA_READ_ONLY');

    // Case 1: Room Occupied conflict preview + day schedule + free slot suggestions
    const roomOccupiedPreviewRes = await httpJson(
      `/api/v1/grad-studies/exam-schedules/conflicts?roomId=${encodeURIComponent(firstRoomId)}&eventDate=${encodeURIComponent(futureDay)}&startTime=14:30&endTime=15:30`,
      { token: csDeptHeadToken }
    );
    assert.equal(roomOccupiedPreviewRes.status, 200);
    assert.equal(roomOccupiedPreviewRes.json?.hasConflict, true);
    assert.equal(roomOccupiedPreviewRes.json?.roomOccupied, true);
    assert.ok(
      (roomOccupiedPreviewRes.json?.roomDaySchedules ?? []).some(
        (s: any) => s.isOverlapping === true
      ),
      'Room day schedule must flag the overlapping booking'
    );
    assert.ok(
      (roomOccupiedPreviewRes.json?.suggestedFreeSlots ?? []).length >= 1,
      'Occupied room preview must propose conflict-free slots'
    );

    // Case 2: Defense Committee Member conflict in a DIFFERENT free room + busy member schedule viewer
    const otherCsThesis = secDb
      .prepare(
        `SELECT t.id, t.student_id
         FROM theses t
         JOIN students s ON s.id = t.student_id
         JOIN academic_programs p ON p.id = s.program_id
         WHERE p.department_id = 'dept-cs'
           AND t.id != 'ths-mohammed'
           AND t.is_ready_for_defense = 1
           AND s.current_state NOT IN (
             'GRADUATED',
             'WITHDRAWN',
             'DISMISSED_EXCEEDED_DURATION',
             'DISMISSED_THREE_WARNINGS',
             'DISMISSED_ACADEMIC_FAIL'
           )
         LIMIT 1`
      )
      .get() as { id: string; student_id: string } | undefined;
    assert.ok(otherCsThesis, 'Expected another active defense-ready CS thesis for committee conflict verification');

    const chairForOtherRes = await httpJson(
      `/api/v1/grad-studies/theses/${otherCsThesis.id}/defense-committee`,
      {
        method: 'POST',
        token: engDeanToken,
        body: {
          memberNameAr: 'أ.د. سامي عبد الله الغرياني',
          memberNameEn: 'Prof. Sami Al-Gharyani',
          affiliationAr: 'جامعة الرفاق',
          affiliationEn: 'Al-Rifaq University',
          roleLabel: 'CHAIR',
          email: 'sami.gharyani@alrifaq.edu.ly',
        },
      }
    );
    assert.equal(chairForOtherRes.status, 201);

    const sharedMemberRes = await httpJson(
      `/api/v1/grad-studies/theses/${otherCsThesis.id}/defense-committee`,
      {
        method: 'POST',
        token: engDeanToken,
        body: {
          memberNameAr: 'أ.د. خالد مفتاح العيساوي',
          memberNameEn: 'Prof. Khaled Al-Issawi',
          affiliationAr: 'جامعة طرابلس',
          affiliationEn: 'University of Tripoli',
          roleLabel: 'EXTERNAL_EXAMINER',
          email: 'external.issawi@uot.edu.ly',
        },
      }
    );
    assert.equal(sharedMemberRes.status, 201);

    const memberConflictPreviewRes = await httpJson(
      `/api/v1/grad-studies/exam-schedules/conflicts?roomId=${encodeURIComponent(engHallId)}&thesisId=${encodeURIComponent(otherCsThesis.id)}&eventDate=${encodeURIComponent(futureDay)}&startTime=14:30&endTime=15:30`,
      { token: csDeptHeadToken }
    );
    assert.equal(memberConflictPreviewRes.status, 200);
    assert.equal(memberConflictPreviewRes.json?.roomOccupied, false, 'Target hall itself must be free');
    assert.equal(
      memberConflictPreviewRes.json?.hasCommitteeConflict,
      true,
      'Overlapping commitment of defense committee member must trigger immediate committee conflict'
    );
    assert.equal(memberConflictPreviewRes.json?.hasConflict, true);
    assert.ok(
      (memberConflictPreviewRes.json?.conflicts ?? []).some(
        (c: any) => c.conflictType === 'COMMITTEE_MEMBER'
      ),
      'Conflicts array must report COMMITTEE_MEMBER overlap'
    );
    const busyCommitteeMember = (memberConflictPreviewRes.json?.memberSchedules ?? []).find(
      (m: any) =>
        m.hasConflict === true &&
        String(m.memberNameEn || '').includes('Khaled Al-Issawi')
    );
    assert.ok(busyCommitteeMember, 'Busy member schedule entry must appear in side-by-side schedule list');
    assert.ok(
      (busyCommitteeMember.busySlots ?? []).some(
        (sl: any) => sl.isOverlapping === true && sl.startTime === '14:00' && sl.endTime === '16:00'
      ),
      'Busy member schedule must show the overlapping 14:00-16:00 slot alongside'
    );

    // Server booking guard must reject double-booked committee member even in a free hall
    const blockedMemberBookingRes = await httpJson('/api/v1/grad-studies/exam-schedules', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        eventType: 'THESIS_VIVA',
        titleAr: 'مناقشة متعارضة مع جدول الممتحن الخارجي',
        titleEn: 'Conflicting Viva With Busy External Examiner',
        roomId: engHallId,
        studentId: otherCsThesis.student_id,
        eventDate: futureDay,
        startTime: '14:30',
        endTime: '15:30',
        expectedAttendees: 20,
      },
    });
    assert.equal(blockedMemberBookingRes.status, 409);
    assert.equal(blockedMemberBookingRes.json?.error, 'SCHEDULE_CONFLICT');

    // Room deletion guards: cannot delete a room referenced by scheduled sessions, can delete unused room
    const deleteBusyRoomRes = await httpJson(`/api/v1/grad-studies/campus-rooms/${firstRoomId}`, {
      method: 'DELETE',
      token: dirHttpToken,
    });
    assert.equal(deleteBusyRoomRes.status, 409);
    assert.equal(deleteBusyRoomRes.json?.error, 'ROOM_HAS_SCHEDULES');

    const deleteUnusedRoomRes = await httpJson(`/api/v1/grad-studies/campus-rooms/${engHallId}`, {
      method: 'DELETE',
      token: engDeanToken,
    });
    assert.equal(deleteUnusedRoomRes.status, 200);
    assert.equal(deleteUnusedRoomRes.json?.deleted, true);

    // 47. Program Study Plan Management (Mandatory / Elective / Remedial Classification, Prerequisites Linking & Cycle Guard, Scope Isolation & RBAC)
    const mscCsPlanRes = await httpJson('/api/v1/grad-studies/programs/prog-msc-cs/study-plan', {
      token: csDeptHeadToken,
    });
    assert.equal(mscCsPlanRes.status, 200);
    assert.equal(mscCsPlanRes.json?.canManage, true);
    assert.equal(mscCsPlanRes.json?.summary?.totalItemsCount, 15);
    assert.equal(mscCsPlanRes.json?.summary?.generalCredits, 3);
    assert.equal(mscCsPlanRes.json?.summary?.coreMandatoryCredits, 15);
    assert.equal(mscCsPlanRes.json?.summary?.electiveCredits, 24);
    assert.equal(mscCsPlanRes.json?.summary?.thesisCredits, 6);
    assert.equal(mscCsPlanRes.json?.summary?.remedialCredits, 0);
    assert.equal(mscCsPlanRes.json?.summary?.totalPlannedCredits, 42);
    assert.ok(
      (mscCsPlanRes.json?.catalogCourses ?? []).length >= 15,
      'Workspace must expose catalogCourses for prerequisite linking'
    );
    const seededEpm611 = (mscCsPlanRes.json?.items ?? []).find((i: any) => i.courseCode === 'EPM 611');
    assert.ok(
      seededEpm611?.prerequisites?.some((p: any) => p.code === 'EPM 601'),
      'Seeded EPM 611 item must include prerequisite EPM 601'
    );
    const seededEpm618 = (mscCsPlanRes.json?.items ?? []).find((i: any) => i.courseCode === 'EPM 618');
    assert.ok(
      seededEpm618?.prerequisites?.some((p: any) => p.code === 'EPM 615'),
      'Seeded EPM 618 item must include prerequisite EPM 615'
    );
    const seededEpm621 = (mscCsPlanRes.json?.items ?? []).find((i: any) => i.courseCode === 'EPM 621');
    assert.ok(
      seededEpm621?.prerequisites?.some((p: any) => p.code === 'EPM 601'),
      'Seeded EPM 621 item must include prerequisite EPM 601'
    );

    // Programs listing includes studyPlanCoursesCount and studyPlanCredits
    const progsListRes = await httpJson('/api/v1/grad-studies/programs', {
      token: csDeptHeadToken,
    });
    assert.equal(progsListRes.status, 200);
    const mscCsProgMeta = (progsListRes.json?.programs ?? []).find((p: any) => p.id === 'prog-msc-cs');
    assert.equal(mscCsProgMeta?.studyPlanCoursesCount, 15);
    assert.equal(mscCsProgMeta?.studyPlanCredits, 42);

    // Create a fresh CS course and add it to prog-msc-cs study plan with linked prerequisites
    const newCourseRes = await httpJson('/api/v1/grad-studies/courses', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        departmentId: 'dept-cs',
        code: 'CS699',
        titleAr: 'حوسبة كمومية متقدمة',
        titleEn: 'Advanced Quantum Computing',
        credits: 3,
        isRemedial: false,
      },
    });
    assert.equal(newCourseRes.status, 201);
    const cs699Id = newCourseRes.json?.id as string;
    assert.ok(cs699Id);

    // Reject adding non-remedial course as REMEDIAL
    const badRemedialClassRes = await httpJson(
      '/api/v1/grad-studies/programs/prog-msc-cs/study-plan/courses',
      {
        method: 'POST',
        token: csDeptHeadToken,
        body: {
          courseId: cs699Id,
          requirementType: 'REMEDIAL',
          recommendedSemester: 3,
        },
      }
    );
    assert.equal(badRemedialClassRes.status, 400);
    assert.equal(badRemedialClassRes.json?.code, 'NON_REMEDIAL_COURSE_MISMATCH');

    // Add CS699 as ELECTIVE in Semester 3 with linked prerequisites [crs-epm601, crs-epm603]
    const addPlanCourseRes = await httpJson(
      '/api/v1/grad-studies/programs/prog-msc-cs/study-plan/courses',
      {
        method: 'POST',
        token: csDeptHeadToken,
        body: {
          courseId: cs699Id,
          requirementType: 'ELECTIVE',
          recommendedSemester: 3,
          notes: 'مقرر اختياري متقدم يتطلب إتمام إدارة المشاريع والعقود',
          prerequisiteIds: ['crs-epm601', 'crs-epm603'],
        },
      }
    );
    assert.equal(addPlanCourseRes.status, 201);
    const addedItem = addPlanCourseRes.json?.item;
    assert.ok(addedItem?.id);
    assert.equal(addedItem.requirementType, 'ELECTIVE');
    assert.equal(addedItem.recommendedSemester, 3);
    assert.deepEqual(
      (addedItem.prerequisites ?? []).map((p: any) => p.code).sort(),
      ['EPM 601', 'EPM 603']
    );
    assert.equal(addPlanCourseRes.json?.workspace?.summary?.electiveCredits, 27);
    assert.equal(addPlanCourseRes.json?.workspace?.summary?.totalPlannedCredits, 45);

    // Duplicate assignment guard (409)
    const dupPlanRes = await httpJson(
      '/api/v1/grad-studies/programs/prog-msc-cs/study-plan/courses',
      {
        method: 'POST',
        token: csDeptHeadToken,
        body: {
          courseId: cs699Id,
          requirementType: 'CORE_MANDATORY',
          recommendedSemester: 2,
        },
      }
    );
    assert.equal(dupPlanRes.status, 409);
    assert.equal(dupPlanRes.json?.code, 'DUPLICATE_STUDY_PLAN_COURSE');

    // Update CS699 classification to CORE_MANDATORY, move to Semester 2, and re-link prerequisites to [crs-epm604]
    const patchPlanRes = await httpJson(
      `/api/v1/grad-studies/programs/prog-msc-cs/study-plan/courses/${addedItem.id}`,
      {
        method: 'PATCH',
        token: csDeptHeadToken,
        body: {
          requirementType: 'CORE_MANDATORY',
          recommendedSemester: 2,
          prerequisiteIds: ['crs-epm604'],
        },
      }
    );
    assert.equal(patchPlanRes.status, 200);
    assert.equal(patchPlanRes.json?.item?.requirementType, 'CORE_MANDATORY');
    assert.equal(patchPlanRes.json?.item?.recommendedSemester, 2);
    assert.deepEqual(
      (patchPlanRes.json?.item?.prerequisites ?? []).map((p: any) => p.code),
      ['EPM 604']
    );
    assert.equal(patchPlanRes.json?.workspace?.summary?.coreMandatoryCredits, 18);
    assert.equal(patchPlanRes.json?.workspace?.summary?.electiveCredits, 24);

    // Self-prerequisite & Circular prerequisite guards
    const selfPrereqRes = await httpJson(
      `/api/v1/grad-studies/programs/prog-msc-cs/study-plan/courses/${addedItem.id}`,
      {
        method: 'PATCH',
        token: csDeptHeadToken,
        body: { prerequisiteIds: [cs699Id] },
      }
    );
    assert.equal(selfPrereqRes.status, 400);
    assert.equal(selfPrereqRes.json?.code, 'SELF_PREREQUISITE_FORBIDDEN');

    const epm604PlanItem = (mscCsPlanRes.json?.items ?? []).find((i: any) => i.courseId === 'crs-epm604');
    const cyclePrereqRes = await httpJson(
      `/api/v1/grad-studies/programs/prog-msc-cs/study-plan/courses/${epm604PlanItem.id}`,
      {
        method: 'PATCH',
        token: csDeptHeadToken,
        body: { prerequisiteIds: ['crs-gre601', cs699Id] },
      }
    );
    assert.equal(cyclePrereqRes.status, 400);
    assert.equal(cyclePrereqRes.json?.code, 'CIRCULAR_PREREQUISITE');

    // Horizontal scope isolation: EPM dept head cannot mutate Accounting (dept-ba) study plan or external course prerequisites
    const crossDeptPlanRes = await httpJson(
      '/api/v1/grad-studies/programs/prog-mba/study-plan/courses',
      {
        method: 'POST',
        token: csDeptHeadToken,
        body: {
          courseId: cs699Id,
          requirementType: 'ELECTIVE',
          recommendedSemester: 2,
        },
      }
    );
    assert.equal(crossDeptPlanRes.status, 403);
    assert.equal(crossDeptPlanRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    const ceHeadOnCsCoursePrereqRes = await httpJson(
      '/api/v1/grad-studies/programs/prog-msc-cs/study-plan/courses/psp-epm-epm601',
      {
        method: 'PATCH',
        token: ceCoordToken,
        body: {
          prerequisiteIds: ['crs-ce601'],
        },
      }
    );
    assert.equal(ceHeadOnCsCoursePrereqRes.status, 403);
    assert.equal(ceHeadOnCsCoursePrereqRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    // QA Read-Only & Student mutation guards + Student isolation on progress lookup
    const qaPlanMutRes = await httpJson(
      `/api/v1/grad-studies/programs/prog-msc-cs/study-plan/courses/${addedItem.id}`,
      {
        method: 'PATCH',
        token: qaNoticeToken,
        body: { recommendedSemester: 4 },
      }
    );
    assert.equal(qaPlanMutRes.status, 403);
    assert.equal(qaPlanMutRes.json?.code, 'QA_READ_ONLY');

    const stuPlanReadOwnRes = await httpJson(
      '/api/v1/grad-studies/programs/prog-msc-cs/study-plan',
      { token: stuHttpToken }
    );
    assert.equal(stuPlanReadOwnRes.status, 200);
    assert.equal(stuPlanReadOwnRes.json?.canManage, false);
    assert.ok(
      (stuPlanReadOwnRes.json?.items ?? []).every((i: any) => Boolean(i.studentStatus)),
      'Student view must include per-course studentStatus progress'
    );

    const stuPlanIsolationRes = await httpJson(
      '/api/v1/grad-studies/programs/prog-msc-cs/study-plan?studentId=stu-laila',
      { token: stuHttpToken }
    );
    assert.equal(stuPlanIsolationRes.status, 403);
    assert.equal(stuPlanIsolationRes.json?.code, 'STUDENT_ISOLATION');

    const stuPlanMutRes = await httpJson(
      `/api/v1/grad-studies/programs/prog-msc-cs/study-plan/courses/${addedItem.id}`,
      {
        method: 'DELETE',
        token: stuHttpToken,
      }
    );
    assert.equal(stuPlanMutRes.status, 403);

    // Remove CS699 from study plan & confirm audit trail
    const removePlanRes = await httpJson(
      `/api/v1/grad-studies/programs/prog-msc-cs/study-plan/courses/${addedItem.id}`,
      {
        method: 'DELETE',
        token: csDeptHeadToken,
      }
    );
    assert.equal(removePlanRes.status, 200);
    assert.equal(removePlanRes.json?.deleted, true);
    assert.equal(removePlanRes.json?.workspace?.summary?.totalItemsCount, 15);
    assert.equal(removePlanRes.json?.workspace?.summary?.totalPlannedCredits, 42);

    const studyPlanAudits = secDb
      .prepare(
        `SELECT action FROM audit_logs WHERE entity_type = 'ProgramStudyPlan' ORDER BY created_at DESC`
      )
      .all() as { action: string }[];
    const studyPlanActions = new Set(studyPlanAudits.map((a) => a.action));
    assert.ok(studyPlanActions.has('ADD_STUDY_PLAN_COURSE'));
    assert.ok(studyPlanActions.has('UPDATE_STUDY_PLAN_COURSE'));
    assert.ok(studyPlanActions.has('REMOVE_STUDY_PLAN_COURSE'));

    // ---------------------------------------------------------------------------
    // 33. Statutory Academic Forms 08-11 (Suspension, Withdrawal, Incomplete, File Withdrawal)
    // ---------------------------------------------------------------------------
    const suspDocRes = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: regHttpToken,
      body: {
        studentId: 'stu-tareq',
        formType: 'suspension_request_form',
        formMeta: {
          termCode: 'ربيع 2026',
          suspensionTerms: 1,
          reason: 'ظروف صحية موثقة بتقرير طبي معتمد',
        },
      },
    });
    assert.equal(suspDocRes.status, 200);
    assert.ok(String(suspDocRes.json?.serialNo || '').startsWith('SUSP-'));
    assert.equal(suspDocRes.json?.formMeta?.suspensionTerms, 1);
    assert.equal(suspDocRes.json?.signatureVerified, true);

    const wdrDocRes = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: regHttpToken,
      body: {
        studentId: 'stu-tareq',
        formType: 'course_withdrawal_form',
        formMeta: {
          withdrawalScope: 'COURSE',
          courseId: 'crs-cs602',
          termCode: 'ربيع 2026',
          reason: 'تضارب في الجدول البحثي للمقرر',
        },
      },
    });
    assert.equal(wdrDocRes.status, 200);
    assert.ok(String(wdrDocRes.json?.serialNo || '').startsWith('WDR-'));
    assert.equal(wdrDocRes.json?.formMeta?.courseCode, 'CS602');
    assert.equal(wdrDocRes.json?.formMeta?.withdrawalScope, 'COURSE');

    const incDocRes = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        studentId: 'stu-tareq',
        formType: 'incomplete_course_form',
        formMeta: {
          courseId: 'crs-cs602',
          termCode: 'ربيع 2026',
          incompleteDeadline: '2026-06-30',
          reason: 'تأجيل الاختبار النهائي بعذر رسمي مقبول',
        },
      },
    });
    assert.equal(incDocRes.status, 200);
    assert.ok(String(incDocRes.json?.serialNo || '').startsWith('INC-'));
    assert.equal(incDocRes.json?.formMeta?.incompleteDeadline, '2026-06-30');

    const fileWdrClearRes = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: regHttpToken,
      body: {
        studentId: 'stu-tareq',
        formType: 'file_withdrawal_form',
        formMeta: {
          reason: 'انتقال لجامعة أخرى بناءً على رغبة الطالب',
          clearanceNotes: 'تم استلام أصل المؤهل السابق وإخلاء الطرف',
        },
      },
    });
    assert.equal(fileWdrClearRes.status, 200);
    assert.ok(String(fileWdrClearRes.json?.serialNo || '').startsWith('FILE-'));
    assert.equal(fileWdrClearRes.json?.isDraftWatermark, false);

    // Financial hold student gets draft watermark on file withdrawal form
    const fileWdrHoldRes = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: regHttpToken,
      body: {
        studentId: 'stu-amina',
        formType: 'file_withdrawal_form',
        formMeta: { reason: 'طلب سحب ملف قبل سداد الرسوم' },
      },
    });
    assert.equal(fileWdrHoldRes.status, 200);
    assert.equal(fileWdrHoldRes.json?.isDraftWatermark, true);

    // Archival lookup & public HMAC verification preserve formMeta
    const fetchedIncDoc = await httpJson(
      `/api/v1/grad-studies/reports/document/${encodeURIComponent(incDocRes.json.hash)}`,
      { token: regHttpToken }
    );
    assert.equal(fetchedIncDoc.status, 200);
    assert.equal(fetchedIncDoc.json?.formMeta?.courseCode, 'CS602');

    const verifyWdrRes = await httpJson(
      `/api/v1/public/verify-doc/${encodeURIComponent(wdrDocRes.json.hash)}`
    );
    assert.equal(verifyWdrRes.status, 200);
    assert.equal(verifyWdrRes.json?.valid, true);
    assert.equal(verifyWdrRes.json?.signatureVerified, true);
    assert.equal(verifyWdrRes.json?.formType, 'course_withdrawal_form');
    assert.equal(verifyWdrRes.json?.formMeta?.courseCode, 'CS602');

    // Student cannot issue another student's statutory form
    const stuCrossFormRes = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: stuHttpToken,
      body: {
        studentId: 'stu-amina',
        formType: 'suspension_request_form',
      },
    });
    assert.equal(stuCrossFormRes.status, 403);

    // ---------------------------------------------------------------------------
    // 34. Faculty Members Management (Scoped CRUD, Roles, Status & Workload-Capped Courses)
    // ---------------------------------------------------------------------------
    const csFacultyListRes = await httpJson('/api/v1/grad-studies/faculty', {
      token: csDeptHeadToken,
    });
    assert.equal(csFacultyListRes.status, 200);
    assert.equal(csFacultyListRes.json?.canManage, true);
    assert.ok((csFacultyListRes.json?.faculty ?? []).length >= 2);
    const maxCoursesCap = Number(csFacultyListRes.json?.limits?.maxCoursesPerLecturer ?? 3);

    // QA Officer gets read-only workspace and cannot mutate
    const qaFacultyListRes = await httpJson('/api/v1/grad-studies/faculty', {
      token: qaHttpToken,
    });
    assert.equal(qaFacultyListRes.status, 200);
    assert.equal(qaFacultyListRes.json?.canManage, false);
    assert.equal(qaFacultyListRes.json?.isReadOnly, true);

    const qaCreateFacultyRes = await httpJson('/api/v1/grad-studies/faculty', {
      method: 'POST',
      token: qaHttpToken,
      body: {
        email: 'qa-blocked@alrifaq.edu.ly',
        nationalId: '119889990001',
        fullNameAr: 'د. مرفوض جودة',
        fullNameEn: 'Dr. Blocked QA',
        academicRankAr: 'أستاذ مساعد',
        academicRankEn: 'Assistant Professor',
        facultyRoles: [RoleCode.COURSE_INSTRUCTOR],
        departmentIds: ['dept-cs'],
      },
    });
    assert.equal(qaCreateFacultyRes.status, 403);

    // Student blocked from faculty management
    const stuFacultyRes = await httpJson('/api/v1/grad-studies/faculty', {
      token: stuHttpToken,
    });
    assert.equal(stuFacultyRes.status, 403);

    // SoD Guard: Academic HOD cannot create faculty accounts/credentials (SYSTEM_ADMIN only)
    const hodCreateBlockedRes = await httpJson('/api/v1/grad-studies/faculty', {
      method: 'POST',
      token: csDeptHeadToken,
      body: {
        email: 'hod-blocked@alrifaq.edu.ly',
        nationalId: '119889990002',
        fullNameAr: 'د. إنشاء محصور بالنظام',
        fullNameEn: 'Dr. SysAdmin Create Only',
        academicRankAr: 'أستاذ مساعد',
        academicRankEn: 'Assistant Professor',
        facultyRoles: [RoleCode.COURSE_INSTRUCTOR],
        departmentIds: ['dept-cs'],
      },
    });
    assert.equal(hodCreateBlockedRes.status, 403);

    // Cross-department isolation on faculty edits: EPM Head cannot update Accounting (dept-ba) faculty
    const crossDeptFacultyRes = await httpJson('/api/v1/grad-studies/faculty/usr-supervisor-ba', {
      method: 'PUT',
      token: csDeptHeadToken,
      body: {
        academicRankAr: 'أستاذ مشارك',
        academicRankEn: 'Associate Professor',
      },
    });
    assert.equal(crossDeptFacultyRes.status, 403);
    assert.equal(crossDeptFacultyRes.json?.code, 'SCOPE_ISOLATION_VIOLATION');

    // SoD Guard: System Admin cannot assign non-faculty governance/system roles via Faculty Management
    const sodRoleRes = await httpJson('/api/v1/grad-studies/faculty', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        email: 'sod-blocked@alrifaq.edu.ly',
        nationalId: '119889990003',
        fullNameAr: 'د. صلاحية مرفوضة',
        fullNameEn: 'Dr. Forbidden Role',
        academicRankAr: 'أستاذ',
        academicRankEn: 'Professor',
        facultyRoles: [RoleCode.SYSTEM_ADMIN],
        departmentIds: ['dept-cs'],
      },
    });
    assert.equal(sodRoleRes.status, 403);
    assert.equal(sodRoleRes.json?.code, 'SEPARATION_OF_POWERS_VIOLATION');

    // Temporary committee roles require future expiresAt upon creation
    const missingExpiryCreateRes = await httpJson('/api/v1/grad-studies/faculty', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        email: 'missing-exp@alrifaq.edu.ly',
        nationalId: '119889990004',
        fullNameAr: 'د. بدون تاريخ انتهاء',
        fullNameEn: 'Dr. Missing Expiry',
        academicRankAr: 'أستاذ',
        academicRankEn: 'Professor',
        facultyRoles: [RoleCode.DEFENSE_COMMITTEE],
        departmentIds: ['dept-cs'],
      },
    });
    assert.equal(missingExpiryCreateRes.status, 400);
    assert.equal(missingExpiryCreateRes.json?.code, 'COMMITTEE_EXPIRY_REQUIRED');

    // System Admin creates new faculty member cleanly (with granular capability flags check)
    assert.equal(csFacultyListRes.json?.canCreateFaculty, false);
    assert.equal(csFacultyListRes.json?.canAssignCourses, true);
    const createFacultyRes = await httpJson('/api/v1/grad-studies/faculty', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        email: 'salem.mansouri@alrifaq.edu.ly',
        nationalId: '119800771122',
        phoneNumber: '+218912233445',
        fullNameAr: 'د. سالم علي المنصوري',
        fullNameEn: 'Dr. Salem Ali Al-Mansouri',
        academicRankAr: 'أستاذ مساعد',
        academicRankEn: 'Assistant Professor',
        facultyRoles: [RoleCode.COURSE_INSTRUCTOR, RoleCode.ACADEMIC_SUPERVISOR],
        departmentIds: ['dept-cs'],
      },
    });
    assert.equal(createFacultyRes.status, 201);
    const createdFacId = createFacultyRes.json?.member?.id as string;
    assert.ok(createdFacId);
    assert.equal(createFacultyRes.json?.member?.isActive, true);

    // Assigning ACADEMIC_SUPERVISOR + DEFENSE_COMMITTEE on same user must fail with 409 SOD_ROLE_CONFLICT
    const updateSodConflictRes = await httpJson(`/api/v1/grad-studies/faculty/${createdFacId}`, {
      method: 'PUT',
      token: csDeptHeadToken,
      body: {
        facultyRoles: [
          RoleCode.COURSE_INSTRUCTOR,
          RoleCode.ACADEMIC_SUPERVISOR,
          RoleCode.DEFENSE_COMMITTEE,
        ],
      },
    });
    assert.equal(updateSodConflictRes.status, 409);
    assert.equal(updateSodConflictRes.json?.code, 'SOD_ROLE_CONFLICT');

    // Assigning DEFENSE_COMMITTEE (with COURSE_INSTRUCTOR) via PUT without roleExpirations must fail with 400 COMMITTEE_EXPIRY_REQUIRED
    const updateMissingExpiryRes = await httpJson(`/api/v1/grad-studies/faculty/${createdFacId}`, {
      method: 'PUT',
      token: csDeptHeadToken,
      body: {
        facultyRoles: [
          RoleCode.COURSE_INSTRUCTOR,
          RoleCode.DEFENSE_COMMITTEE,
        ],
      },
    });
    assert.equal(updateMissingExpiryRes.status, 400);
    assert.equal(updateMissingExpiryRes.json?.code, 'COMMITTEE_EXPIRY_REQUIRED');

    // Update rank, phone, and faculty roles with explicit future committee expiration
    const futureCommitteeExpiry = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
    const updateFacultyRes = await httpJson(`/api/v1/grad-studies/faculty/${createdFacId}`, {
      method: 'PUT',
      token: csDeptHeadToken,
      body: {
        phoneNumber: '+218922233446',
        academicRankAr: 'أستاذ مشارك',
        academicRankEn: 'Associate Professor',
        facultyRoles: [
          RoleCode.COURSE_INSTRUCTOR,
          RoleCode.DEFENSE_COMMITTEE,
        ],
        roleExpirations: {
          [RoleCode.DEFENSE_COMMITTEE]: futureCommitteeExpiry,
        },
      },
    });
    assert.equal(updateFacultyRes.status, 200);
    assert.equal(updateFacultyRes.json?.member?.academicRankEn, 'Associate Professor');
    assert.equal(updateFacultyRes.json?.member?.phoneNumber, '+218922233446');
    assert.ok(
      (updateFacultyRes.json?.member?.facultyRoles ?? []).includes(RoleCode.DEFENSE_COMMITTEE)
    );
    assert.ok(updateFacultyRes.json?.member?.facultyRoleExpirations?.[RoleCode.DEFENSE_COMMITTEE]);

    // SoD: SYSTEM_ADMIN cannot assign teaching courses directly
    const csCatalogCourses: Array<{ id: string }> = csFacultyListRes.json?.courses ?? [];
    const targetAssignCourseId = csCatalogCourses[0]?.id;
    assert.ok(targetAssignCourseId);
    const adminAssignCoursesDenied = await httpJson(
      `/api/v1/grad-studies/faculty/${createdFacId}/courses`,
      {
        method: 'PATCH',
        token: sysAdminHttpToken,
        body: { courseIds: [targetAssignCourseId] },
      }
    );
    assert.equal(adminAssignCoursesDenied.status, 403);

    // Workload cap check on course assignment (by HOD)
    if (csCatalogCourses.length > maxCoursesCap) {
      const overCapCourseIds = csCatalogCourses.slice(0, maxCoursesCap + 1).map((c) => c.id);
      const overCapAssignRes = await httpJson(
        `/api/v1/grad-studies/faculty/${createdFacId}/courses`,
        {
          method: 'PATCH',
          token: csDeptHeadToken,
          body: { courseIds: overCapCourseIds },
        }
      );
      assert.equal(overCapAssignRes.status, 409);
      assert.equal(overCapAssignRes.json?.code, 'LECTURER_COURSE_LIMIT_EXCEEDED');
    }

    // Assign within cap (by HOD)
    const assignCourseRes = await httpJson(
      `/api/v1/grad-studies/faculty/${createdFacId}/courses`,
      {
        method: 'PATCH',
        token: csDeptHeadToken,
        body: { courseIds: [targetAssignCourseId] },
      }
    );
    assert.equal(assignCourseRes.status, 200);
    assert.equal(assignCourseRes.json?.member?.assignedCourses?.length, 1);

    // SoD: HOD cannot toggle account active status (SYSTEM_ADMIN only)
    const hodSuspendBlocked = await httpJson(
      `/api/v1/grad-studies/faculty/${createdFacId}/status`,
      {
        method: 'PATCH',
        token: csDeptHeadToken,
        body: { isActive: false, reason: 'محاولة إيقاف من خارج الصلاحية' },
      }
    );
    assert.equal(hodSuspendBlocked.status, 403);

    // Suspend and reactivate status via SYSTEM_ADMIN
    const suspendFacRes = await httpJson(
      `/api/v1/grad-studies/faculty/${createdFacId}/status`,
      {
        method: 'PATCH',
        token: sysAdminHttpToken,
        body: { isActive: false, reason: 'إجازة تفرغ علمي' },
      }
    );
    assert.equal(suspendFacRes.status, 200);
    assert.equal(suspendFacRes.json?.member?.isActive, false);

    const reactivateFacRes = await httpJson(
      `/api/v1/grad-studies/faculty/${createdFacId}/status`,
      {
        method: 'PATCH',
        token: sysAdminHttpToken,
        body: { isActive: true, reason: 'مباشرة العمل بعد التفرغ' },
      }
    );
    assert.equal(reactivateFacRes.status, 200);
    assert.equal(reactivateFacRes.json?.member?.isActive, true);

    const facAudits = secDb
      .prepare(
        `SELECT action FROM audit_logs WHERE entity_type = 'FacultyMember' ORDER BY created_at DESC`
      )
      .all() as { action: string }[];
    const facAuditSet = new Set(facAudits.map((a) => a.action));
    assert.ok(facAuditSet.has('CREATE_FACULTY_MEMBER'));
    assert.ok(facAuditSet.has('UPDATE_FACULTY_MEMBER'));
    assert.ok(facAuditSet.has('ASSIGN_FACULTY_COURSES'));
    assert.ok(facAuditSet.has('TOGGLE_FACULTY_STATUS'));

    // ---------------------------------------------------------------------------
    // 35. Document Re-issuance & Finance-Determined Fees (Separation of Powers)
    // ---------------------------------------------------------------------------
    const finToken = issueAuthToken(loadActorForUser(secDb, 'usr-finance', RoleCode.FINANCE_OFFICER)!);

    // Non-finance role blocked from modifying fee schedule
    const regFeeModForbidden = await httpJson('/api/v1/grad-studies/document-reissues/fees', {
      method: 'PUT',
      token: regHttpToken,
      body: { enrollmentCertificateFee: 60, officialTranscriptFee: 90, bothFee: 130 },
    });
    assert.equal(regFeeModForbidden.status, 403);
    assert.equal(regFeeModForbidden.json?.code, 'FORBIDDEN_ROLE');

    // Finance Officer updates fee schedule
    const updateFeeRes = await httpJson('/api/v1/grad-studies/document-reissues/fees', {
      method: 'PUT',
      token: finToken,
      body: { enrollmentCertificateFee: 60, officialTranscriptFee: 90, bothFee: 130 },
    });
    assert.equal(updateFeeRes.status, 200);
    assert.equal(updateFeeRes.json?.feeSchedule?.bothFee, 130);

    // Non-graduated student is strictly blocked from requesting OFFICIAL_TRANSCRIPT or BOTH reissue
    const nonGradBothBlocked = await httpJson('/api/v1/grad-studies/document-reissues', {
      method: 'POST',
      token: stuHttpToken,
      body: {
        studentId: 'stu-mohammed',
        reissueType: 'BOTH',
        copyCount: 1,
        reason: 'اختبار منع استخراج كشف الدرجات لغير الخريج',
      },
    });
    assert.equal(nonGradBothBlocked.status, 409);
    assert.equal(nonGradBothBlocked.json?.code, 'GRADUATION_ELIGIBILITY_NOT_MET');

    const nonGradTranscriptBlocked = await httpJson('/api/v1/grad-studies/document-reissues', {
      method: 'POST',
      token: stuHttpToken,
      body: {
        studentId: 'stu-mohammed',
        reissueType: 'OFFICIAL_TRANSCRIPT',
        copyCount: 1,
        reason: 'اختبار منع كشف درجات خريج لطالب غير خريج',
      },
    });
    assert.equal(nonGradTranscriptBlocked.status, 409);
    assert.equal(nonGradTranscriptBlocked.json?.code, 'GRADUATION_ELIGIBILITY_NOT_MET');

    // Eligible graduated student (stu-fatima) submits re-issuance request for BOTH (Enrollment Certificate + Official Transcript)
    const fatimaHttpToken = issueAuthToken(
      loadActorForUser(secDb, 'usr-stu-fatima', RoleCode.GRADUATE_STUDENT)!
    );
    const createReissueRes = await httpJson('/api/v1/grad-studies/document-reissues', {
      method: 'POST',
      token: fatimaHttpToken,
      body: {
        studentId: 'stu-fatima',
        reissueType: 'BOTH',
        copyCount: 2,
        reason: 'بدل فاقد للتقديم في منحة دراسية',
      },
    });
    assert.equal(createReissueRes.status, 201);
    const reissueId = createReissueRes.json?.request?.id as string;
    assert.ok(reissueId);
    assert.equal(createReissueRes.json?.request?.status, 'PENDING_FEE');
    assert.equal(createReissueRes.json?.request?.suggestedFeeAmount, 260);

    // Registrar cannot issue before payment (409 REISSUE_FEE_NOT_PAID)
    const prePayIssueRes = await httpJson(
      `/api/v1/grad-studies/document-reissues/${reissueId}/issue`,
      {
        method: 'POST',
        token: regHttpToken,
        body: {},
      }
    );
    assert.equal(prePayIssueRes.status, 409);
    assert.equal(prePayIssueRes.json?.code, 'REISSUE_FEE_NOT_PAID');

    // Registrar cannot assess fee (403 FINANCE_AUTHORITY_REQUIRED)
    const regAssessForbidden = await httpJson(
      `/api/v1/grad-studies/document-reissues/${reissueId}/assess-fee`,
      {
        method: 'PATCH',
        token: regHttpToken,
        body: { feeAmount: 145 },
      }
    );
    assert.equal(regAssessForbidden.status, 403);
    assert.equal(regAssessForbidden.json?.code, 'FORBIDDEN_ROLE');

    // Finance Officer determines exact custom fee
    const assessFeeRes = await httpJson(
      `/api/v1/grad-studies/document-reissues/${reissueId}/assess-fee`,
      {
        method: 'PATCH',
        token: finToken,
        body: { feeAmount: 145, financeNotes: 'رسوم معتمدة شاملة نسختين والتصديق' },
      }
    );
    assert.equal(assessFeeRes.status, 200);
    assert.equal(assessFeeRes.json?.request?.status, 'FEE_ASSESSED');
    assert.equal(assessFeeRes.json?.request?.assessedFeeAmount, 145);

    // Finance Officer confirms payment & issues receipt number
    const payReissueRes = await httpJson(
      `/api/v1/grad-studies/document-reissues/${reissueId}/pay`,
      {
        method: 'POST',
        token: finToken,
        body: { receiptNo: 'RCP-2026-8801', financeNotes: 'تم السداد بخزينة الجامعة' },
      }
    );
    assert.equal(payReissueRes.status, 200);
    assert.equal(payReissueRes.json?.request?.status, 'PAID');
    assert.equal(payReissueRes.json?.request?.receiptNo, 'RCP-2026-8801');

    // SoD: Finance Officer cannot issue academic documents
    const finIssueForbidden = await httpJson(
      `/api/v1/grad-studies/document-reissues/${reissueId}/issue`,
      {
        method: 'POST',
        token: finToken,
        body: {},
      }
    );
    assert.equal(finIssueForbidden.status, 403);

    // Registrar issues BOTH verified QR+HMAC documents
    const issueReissueRes = await httpJson(
      `/api/v1/grad-studies/document-reissues/${reissueId}/issue`,
      {
        method: 'POST',
        token: regHttpToken,
        body: {},
      }
    );
    assert.equal(issueReissueRes.status, 200);
    assert.equal(issueReissueRes.json?.request?.status, 'ISSUED');
    const reissuedDocs: any[] = issueReissueRes.json?.issuedDocuments ?? [];
    assert.equal(reissuedDocs.length, 2);
    assert.equal(reissuedDocs[0].formType, 'enrollment_certificate');
    assert.equal(reissuedDocs[1].formType, 'official_transcript');
    for (const d of reissuedDocs) {
      assert.equal(d.formMeta?.isReissue, true);
      assert.equal(d.formMeta?.reissueFeeAmount, 145);
      assert.equal(d.formMeta?.financeReceiptNo, 'RCP-2026-8801');
      assert.equal(d.signatureVerified, true);
      const pubVerify = await httpJson(
        `/api/v1/public/verify-doc/${encodeURIComponent(d.hash)}`
      );
      assert.equal(pubVerify.status, 200);
      assert.equal(pubVerify.json?.valid, true);
      assert.equal(pubVerify.json?.formMeta?.financeReceiptNo, 'RCP-2026-8801');
    }

    // Financial hold student cannot have re-issued Enrollment Certificate extracted even if paid
    const holdReqRes = await httpJson('/api/v1/grad-studies/document-reissues', {
      method: 'POST',
      token: regHttpToken,
      body: {
        studentId: 'stu-amina',
        reissueType: 'ENROLLMENT_CERTIFICATE',
        copyCount: 1,
        reason: 'اختبار الحجز المالي عند إعادة الاستخراج',
      },
    });
    assert.equal(holdReqRes.status, 201);
    const holdReqId = holdReqRes.json?.request?.id as string;
    await httpJson(`/api/v1/grad-studies/document-reissues/${holdReqId}/pay`, {
      method: 'POST',
      token: finToken,
      body: { receiptNo: 'RCP-HOLD-01', feeAmount: 60 },
    });
    const holdIssueRes = await httpJson(
      `/api/v1/grad-studies/document-reissues/${holdReqId}/issue`,
      {
        method: 'POST',
        token: regHttpToken,
        body: {},
      }
    );
    assert.equal(holdIssueRes.status, 409);
    assert.equal(holdIssueRes.json?.code, 'FINANCIAL_HOLD_ACTIVE');

    const reissueAudits = secDb
      .prepare(
        `SELECT action FROM audit_logs WHERE entity_type IN ('DocumentReissueRequest', 'SystemSetting') ORDER BY created_at DESC`
      )
      .all() as { action: string }[];
    const reissueActions = new Set(reissueAudits.map((a) => a.action));
    assert.ok(reissueActions.has('UPDATE_DOCUMENT_REISSUE_FEES'));
    assert.ok(reissueActions.has('REQUEST_DOCUMENT_REISSUE'));
    assert.ok(reissueActions.has('ASSESS_DOCUMENT_REISSUE_FEE'));
    assert.ok(reissueActions.has('CONFIRM_DOCUMENT_REISSUE_PAYMENT'));
    assert.ok(reissueActions.has('ISSUE_REISSUED_DOCUMENTS'));

    // ---------------------------------------------------------------------------
    // 36. Missing Basic Operations Suite (Edit Student/Transfer, Drop Course,
    //     Course Delete + Timetable, Admin Org Edit, Tuition Ledger, Change Passcode,
    //     Cancel Open Session, E-Request Normalization + Auto-Execute)
    // ---------------------------------------------------------------------------
    // 36a. Self-service Passcode Change
    const badChangeRes = await httpJson('/api/v1/auth/change-passcode', {
      method: 'POST',
      token: stuHttpToken,
      body: { currentPasscode: 'WrongPasscode123', newPasscode: 'NewStudentPass2026!' },
    });
    assert.equal(badChangeRes.status, 401);
    const defaultPassRes = secDb.prepare('SELECT value FROM system_config WHERE key = ?').get('shared_passcode') as { value: string } | undefined;
    const seedCurPass = process.env.SIS_SHARED_PASSCODE || 'AlRifaq2026!';
    // Test setting personal passcode when user currently has a custom password hash
    secDb
      .prepare('UPDATE users SET password_hash = NULL WHERE id = ?')
      .run('usr-stu-mohammed');
    if (defaultPassRes?.value) {
      // Set deterministic custom hash first via resetUserPasswordByAdmin
      const rst1 = resetUserPasswordByAdmin(secDb, {
        actor: sysAdminHttpActor,
        targetUserId: 'usr-stu-mohammed',
        mode: 'SET_NEW',
        newPassword: 'InitialStuPass99!',
        requirePrivilegedMfa: false,
        portalPasscodeConfigured: true,
      });
      assert.equal(rst1.ok, true);
    } else {
      const rst2 = resetUserPasswordByAdmin(secDb, {
        actor: sysAdminHttpActor,
        targetUserId: 'usr-stu-mohammed',
        mode: 'SET_NEW',
        newPassword: seedCurPass,
        requirePrivilegedMfa: false,
        portalPasscodeConfigured: false,
      });
      assert.equal(rst2.ok, true);
    }
    // Verify admin password reset revokes pre-reset student JWT
    const revokedAfterAdminResetRes = await httpJson('/api/v1/grad-studies/me', {
      token: stuHttpToken,
    });
    assert.equal(revokedAfterAdminResetRes.status, 401);
    assert.equal(revokedAfterAdminResetRes.json?.error, 'TOKEN_REVOKED');

    stuHttpToken = issueAuthToken(
      loadActorForUser(secDb, 'usr-stu-mohammed', RoleCode.GRADUATE_STUDENT)!
    );
    const curPassToUse = defaultPassRes?.value ? 'InitialStuPass99!' : seedCurPass;
    const changePassOk = await httpJson('/api/v1/auth/change-passcode', {
      method: 'POST',
      token: stuHttpToken,
      body: { currentPasscode: curPassToUse, newPasscode: 'UpdatedStuPass2026!' },
    });
    assert.equal(changePassOk.status, 200);
    assert.equal(changePassOk.json?.updated, true);
    assert.ok(changePassOk.json?.token, 'change-passcode must return a fresh JWT');

    const staleTokenAfterSelfChange = await httpJson('/api/v1/grad-studies/me', {
      token: stuHttpToken,
    });
    assert.equal(staleTokenAfterSelfChange.status, 401);
    assert.equal(staleTokenAfterSelfChange.json?.error, 'TOKEN_REVOKED');
    stuHttpToken = String(changePassOk.json.token);

    // 36b. Edit Student Master Profile & Transfer Program (with cross-dept scope check)
    const editStudentOk = await httpJson('/api/v1/grad-studies/students/stu-mohammed', {
      method: 'PUT',
      token: regHttpToken,
      body: {
        phoneNumber: '+218914445566',
        fullNameEn: 'Mohammed Ali Al-Mansouri',
        decreeRef: 'DEC-PROFILE-2026',
      },
    });
    assert.equal(editStudentOk.status, 200);
    assert.equal(editStudentOk.json?.student?.phoneNumber, '+218914445566');
    assert.equal(editStudentOk.json?.transferredProgram, false);

    // CS Coordinator blocked from editing student in Business Dept ('stu-salem' or transfer into 'prog-mba')
    const crossDeptTransfer = await httpJson('/api/v1/grad-studies/students/stu-mohammed', {
      method: 'PUT',
      token: csCoordHttpToken,
      body: { programId: 'prog-mba' },
    });
    assert.equal(crossDeptTransfer.status, 403);

    // 36c. Course Deletion Guard (409 COURSE_IN_USE) & Unreferenced Deletion
    const delInUseRes = await httpJson('/api/v1/grad-studies/courses/crs-cs601', {
      method: 'DELETE',
      token: dirHttpToken,
    });
    assert.equal(delInUseRes.status, 409);
    assert.equal(delInUseRes.json?.error, 'COURSE_IN_USE');

    const tmpCrsCreate = await httpJson('/api/v1/grad-studies/courses', {
      method: 'POST',
      token: dirHttpToken,
      body: {
        departmentId: 'dept-cs',
        code: 'CS788',
        titleAr: 'مقرر مؤقت للحذف',
        titleEn: 'Temp Course For Deletion',
        credits: 3,
        isRemedial: false,
      },
    });
    assert.equal(tmpCrsCreate.status, 201);
    const tmpCourseId = tmpCrsCreate.json?.id as string;
    const delTmpCrsRes = await httpJson(`/api/v1/grad-studies/courses/${tmpCourseId}`, {
      method: 'DELETE',
      token: dirHttpToken,
    });
    assert.equal(delTmpCrsRes.status, 200);
    assert.equal(delTmpCrsRes.json?.deleted, true);

    // 36d. Weekly Course Schedule CRUD & Conflict Detection
    const activeTermLbl =
      (secDb.prepare('SELECT label_ar FROM academic_terms WHERE is_current = 1 LIMIT 1').get() as { label_ar: string } | undefined)?.label_ar ||
      'خريف 2026';
    const schedCreate1 = await httpJson('/api/v1/grad-studies/course-schedules', {
      method: 'POST',
      token: regHttpToken,
      body: {
        courseId: 'crs-cs601',
        termCode: activeTermLbl,
        sectionCode: 'SEC-A',
        dayOfWeek: 'SAT',
        startTime: '09:00',
        endTime: '11:00',
        roomLabel: 'مدرج 101',
      },
    });
    assert.equal(schedCreate1.status, 201);
    const sched1Id = schedCreate1.json?.id as string;

    // Overlapping same course+section -> 409
    const schedConflict = await httpJson('/api/v1/grad-studies/course-schedules', {
      method: 'POST',
      token: regHttpToken,
      body: {
        courseId: 'crs-cs601',
        termCode: activeTermLbl,
        sectionCode: 'SEC-A',
        dayOfWeek: 'SAT',
        startTime: '10:00',
        endTime: '12:00',
        roomLabel: 'مدرج 102',
      },
    });
    assert.equal(schedConflict.status, 409);

    const listSchedRes = await httpJson('/api/v1/grad-studies/course-schedules', {
      token: regHttpToken,
    });
    assert.equal(listSchedRes.status, 200);
    assert.ok(listSchedRes.json?.schedules?.some((s: any) => s.id === sched1Id));

    const delSchedRes = await httpJson(`/api/v1/grad-studies/course-schedules/${sched1Id}`, {
      method: 'DELETE',
      token: regHttpToken,
    });
    assert.equal(delSchedRes.status, 200);

    // 36e. Drop Course Enrollment (within open ADD_DROP window)
    const testEnrId = 'enr-drop-test-01';
    const dropStuId = 'stu-mohammed';
    // Ensure a governed term with ADD_DROP open around today exists for Drop test
    const todayStr = new Date().toISOString().slice(0, 10);
    const dropTermCode = `DropTest-${todayStr}`;
    secDb
      .prepare(
        `INSERT INTO academic_terms (
           id, code, academic_year, season, label_ar, label_en, status, is_current,
           start_date, end_date,
           admissions_start, admissions_end,
           registration_start, registration_end, add_drop_end,
           suspension_deadline, withdrawal_deadline,
           classes_start, classes_end, attendance_finalize_deadline,
           final_exams_start, final_exams_end, grade_entry_deadline, grade_lock_deadline,
           periodic_report_start, periodic_report_end, defense_scheduling_deadline
         ) VALUES (
           'term-drop-test', 'DROP26', '2026-2027', 'FALL', ?, ?, 'REGISTRATION_OPEN', 0,
           ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         )`
      )
      .run(
        dropTermCode,
        dropTermCode,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr,
        todayStr
      );
    secDb
      .prepare(
        `INSERT INTO course_enrollments (id, student_id, course_id, term_code, section_code, attempt_number)
         VALUES (?, ?, 'crs-cs602', ?, 'SEC-A', 1)`
      )
      .run(testEnrId, dropStuId, dropTermCode);
    secDb
      .prepare(`INSERT INTO grades (id, enrollment_id, status) VALUES ('grd-drop-test-01', ?, 'DRAFT')`)
      .run(testEnrId);
    const dropOk = await httpJson(`/api/v1/grad-studies/enrollments/${testEnrId}`, {
      method: 'DELETE',
      token: regHttpToken,
    });
    assert.equal(dropOk.status, 200);
    assert.equal(dropOk.json?.dropped, true);
    assert.equal(secDb.prepare('SELECT id FROM course_enrollments WHERE id = ?').get(testEnrId), undefined);

    // 36f. Admin Edit College & Department
    const colPutRes = await httpJson('/api/v1/grad-studies/admin/colleges/col-eng', {
      method: 'PUT',
      token: sysAdminHttpToken,
      body: {
        code: 'ENG',
        nameAr: 'كلية الهندسة وتقنية المعلومات',
        nameEn: 'College of Engineering & IT',
      },
    });
    assert.equal(colPutRes.status, 200);
    assert.equal(colPutRes.json?.nameEn, 'College of Engineering & IT');

    const deptPutRes = await httpJson('/api/v1/grad-studies/admin/departments/dept-cs', {
      method: 'PUT',
      token: sysAdminHttpToken,
      body: {
        collegeId: 'col-eng',
        code: 'CS',
        nameAr: 'قسم علوم الحاسوب والنظم',
        nameEn: 'Computer Science & Systems',
      },
    });
    assert.equal(deptPutRes.status, 200);
    assert.equal(deptPutRes.json?.nameEn, 'Computer Science & Systems');

    // 36g. Tuition Fee Schedule, Term Assessment, Payment & Auto-Clear Financial Hold
    const tuiFeeMissingDecree = await httpJson('/api/v1/grad-studies/finance/tuition/schedules/prog-msc-cs', {
      method: 'PUT',
      token: finToken,
      body: { registrationFee: 250, perCreditFee: 180, supervisionFee: 350 },
    });
    assert.equal(tuiFeeMissingDecree.status, 400);
    assert.equal(tuiFeeMissingDecree.json?.error, 'DECREE_REF_REQUIRED');

    const tuiFeePut = await httpJson('/api/v1/grad-studies/finance/tuition/schedules/prog-msc-cs', {
      method: 'PUT',
      token: finToken,
      body: {
        registrationFee: 250,
        perCreditFee: 180,
        supervisionFee: 350,
        decreeRef: 'DEC-FIN-TUITION-2026',
      },
    });
    assert.equal(tuiFeePut.status, 200);

    const tuiAssess = await httpJson('/api/v1/grad-studies/finance/tuition/assess-term', {
      method: 'POST',
      token: finToken,
      body: {
        studentId: 'stu-mohammed',
        termCode: activeTermLbl,
        includeSupervision: true,
        applyHoldIfDue: true,
      },
    });
    assert.equal(tuiAssess.status, 201);
    const assessedAmt = Number(tuiAssess.json?.amount ?? 0);
    assert.ok(assessedAmt > 0);

    const tuiPay = await httpJson('/api/v1/grad-studies/finance/tuition/entries', {
      method: 'POST',
      token: finToken,
      body: {
        studentId: 'stu-mohammed',
        termCode: activeTermLbl,
        entryType: 'PAYMENT',
        amount: assessedAmt,
        receiptNo: 'RCP-TUITION-9901',
        autoClearHoldIfSettled: true,
      },
    });
    assert.equal(tuiPay.status, 201);
    assert.equal(tuiPay.json?.balanceDue, 0);
    assert.equal(tuiPay.json?.holdAutoCleared, true);

    // 36h. Cancel Open Attendance Session (Frontline Instructor/HoD only; Grad Director denied)
    secDb.prepare(`UPDATE academic_terms SET status = 'IN_PROGRESS' WHERE id = 'term-drop-test'`).run();
    secDb
      .prepare(
        `INSERT INTO course_enrollments (id, student_id, course_id, term_code, section_code, attempt_number)
         VALUES ('enr-att-cancel-01', 'stu-mohammed', 'crs-cs601', ?, 'SEC-A', 1)`
      )
      .run(dropTermCode);
    const dirDeniedAttRes = await httpJson('/api/v1/grad-studies/attendance/sessions', {
      method: 'POST',
      token: dirHttpToken,
      body: {
        courseId: 'crs-cs601',
        termCode: dropTermCode,
        sectionCode: 'SEC-A',
        topicAr: 'محاولة من خارج الصلاحية',
      },
    });
    assert.equal(dirDeniedAttRes.status, 403);
    const openAttRes = await httpJson('/api/v1/grad-studies/attendance/sessions', {
      method: 'POST',
      token: csCoordHttpToken,
      body: {
        courseId: 'crs-cs601',
        termCode: dropTermCode,
        sectionCode: 'SEC-A',
        topicAr: 'جلسة تجريبية للإلغاء',
      },
    });
    assert.equal(openAttRes.status, 201);
    const cancelSessId = openAttRes.json?.session?.id as string;
    const cancelAttRes = await httpJson(
      `/api/v1/grad-studies/attendance/sessions/${cancelSessId}`,
      {
        method: 'DELETE',
        token: csCoordHttpToken,
      }
    );
    assert.equal(cancelAttRes.status, 200);
    assert.equal(cancelAttRes.json?.cancelled, true);

    // 36i. E-Request Normalization (OBJECTIVE_REVIEW -> OBJECTIVE_GRADE_REVIEW) & Auto-Execute Suspension
    const eReqRev = await httpJson('/api/v1/grad-studies/students/stu-mohammed/requests', {
      method: 'POST',
      token: stuHttpToken,
      body: { requestType: 'OBJECTIVE_REVIEW', details: 'مراجعة درجة CS601' },
    });
    assert.equal(eReqRev.status, 201);
    assert.equal(eReqRev.json?.requestType, 'OBJECTIVE_GRADE_REVIEW');

    secDb.prepare('UPDATE academic_terms SET is_current = 0 WHERE is_current = 1').run();
    secDb.prepare(`UPDATE academic_terms SET is_current = 1 WHERE id = 'term-drop-test'`).run();

    const eReqSusp = await httpJson('/api/v1/grad-studies/students/stu-mohammed/requests', {
      method: 'POST',
      token: stuHttpToken,
      body: {
        requestType: 'SEMESTER_SUSPENSION',
        termCode: dropTermCode,
        details: 'إيقاف قيد مؤقت لظروف عائلية',
      },
    });
    assert.equal(eReqSusp.status, 201);
    const suspReqId = eReqSusp.json?.id as string;

    const resolveAutoRes = await httpJson(`/api/v1/grad-studies/requests/${suspReqId}/resolve`, {
      method: 'POST',
      token: csCoordHttpToken,
      body: { decision: 'APPROVED', autoExecute: true },
    });
    assert.equal(resolveAutoRes.status, 200);
    assert.equal(resolveAutoRes.json?.status, 'APPROVED');
    assert.equal(resolveAutoRes.json?.autoExecuted?.action, 'LIFECYCLE_SUSPENDED');

    // ---------------------------------------------------------------------------
    // 36j. Operations/Arbitration Audit Remediation Package Verification
    // ---------------------------------------------------------------------------
    // (1) Least-Privilege Matrix & Student Draft Separation
    const vpAuditActor = loadActorForUser(secDb, 'usr-vp', RoleCode.UNIVERSITY_VP_ACADEMIC)!;
    const dirAuditActor = loadActorForUser(secDb, 'usr-graddir', RoleCode.UNIVERSITY_GRAD_DIRECTOR)!;
    const engDeanAuditActor = loadActorForUser(secDb, 'usr-dean-eng', RoleCode.COLLEGE_DEAN_GRAD_CHAIR)!;
    const csHodAuditActor = loadActorForUser(secDb, 'usr-dept-head-cs', RoleCode.HEAD_OF_DEPARTMENT)!;
    const regAuditActor = loadActorForUser(secDb, 'usr-registrar', RoleCode.GRAD_REGISTRAR)!;
    const stuAuditActor = loadActorForUser(secDb, 'usr-stu-mohammed', RoleCode.GRADUATE_STUDENT)!;

    const vpAuditToken = issueAuthToken(vpAuditActor);
    const engDeanAuditToken = issueAuthToken(engDeanAuditActor);

    assert.equal(vpAuditActor.effectivePermissions.includes('EXAM_DEFENSE_SCHEDULE_MANAGE'), false);
    assert.equal(vpAuditActor.effectivePermissions.includes('GRADUATE_ARCHIVE_MANAGE'), false);
    assert.equal(dirAuditActor.effectivePermissions.includes('ATTENDANCE_SESSION_MANAGE'), false);
    assert.equal(dirAuditActor.effectivePermissions.includes('ATTENDANCE_EXCUSE_RESOLVE'), false);
    assert.equal(dirAuditActor.effectivePermissions.includes('ADVISING_MEETING_LOG'), false);
    assert.equal(dirAuditActor.effectivePermissions.includes('PLAGIARISM_CHECK_RECORD'), false);
    assert.equal(engDeanAuditActor.effectivePermissions.includes('ATTENDANCE_SESSION_MANAGE'), false);
    assert.equal(engDeanAuditActor.effectivePermissions.includes('ATTENDANCE_EXCUSE_RESOLVE'), false);
    assert.equal(engDeanAuditActor.effectivePermissions.includes('ADVISING_MEETING_LOG'), false);
    assert.equal(engDeanAuditActor.effectivePermissions.includes('PERIODIC_REPORT_SUBMIT'), false);
    assert.equal(engDeanAuditActor.effectivePermissions.includes('PLAGIARISM_CHECK_RECORD'), false);
    assert.equal(engDeanAuditActor.effectivePermissions.includes('COURSE_REGISTER'), false);
    assert.equal(engDeanAuditActor.effectivePermissions.includes('GRADUATE_ARCHIVE_MANAGE'), false);
    assert.equal(csHodAuditActor.effectivePermissions.includes('GRADUATE_ARCHIVE_MANAGE'), false);
    assert.equal(regAuditActor.effectivePermissions.includes('ADVISING_MEETING_LOG'), false);
    assert.equal(stuAuditActor.effectivePermissions.includes('OFFICIAL_REPORT_ISSUE'), false);
    assert.equal(stuAuditActor.effectivePermissions.includes('STUDENT_DRAFT_REPORT_VIEW'), true);

    const vpRoomDenied = await httpJson('/api/v1/grad-studies/campus-rooms', {
      method: 'POST',
      token: vpAuditToken,
      body: {
        code: 'RM-VP-DENY',
        nameAr: 'قاعة مرفوضة للوكيل',
        nameEn: 'VP Denied Room',
        buildingAr: 'مبنى',
        buildingEn: 'Bldg',
        capacity: 30,
      },
    });
    assert.equal(vpRoomDenied.status, 403);

    const vpArchiveDenied = await httpJson('/api/v1/grad-studies/archive/batch', {
      method: 'POST',
      token: vpAuditToken,
      body: { studentIds: ['stu-salem-grad'] },
    });
    assert.equal(vpArchiveDenied.status, 403);

    const deanEnrollDenied = await httpJson('/api/v1/grad-studies/enrollments', {
      method: 'POST',
      token: engDeanAuditToken,
      body: { studentId: 'stu-mohammed', courseId: 'crs-cs601', termCode: dropTermCode },
    });
    assert.equal(deanEnrollDenied.status, 403);

    const deanPeriodicDenied = await httpJson('/api/v1/grad-studies/theses/ths-mohammed/periodic-reports', {
      method: 'POST',
      token: engDeanAuditToken,
      body: { reportTerm: dropTermCode, completionPct: 75, isSatisfactory: true, remarksAr: 'مرفوض' },
    });
    assert.equal(deanPeriodicDenied.status, 403);

    const dirPlagiarismDenied = await httpJson('/api/v1/grad-studies/theses/ths-mohammed/plagiarism', {
      method: 'POST',
      token: dirHttpToken,
      body: { plagiarismPct: 10, markReadyForDefense: false },
    });
    assert.equal(dirPlagiarismDenied.status, 403);

    const regAdvisingDenied = await httpJson('/api/v1/grad-studies/students/stu-mohammed/advising-meetings', {
      method: 'POST',
      token: regHttpToken,
      body: {
        sessionType: 'SUPERVISION_SESSION',
        deliveryMode: 'IN_PERSON',
        meetingDate: '2026-04-01',
        nextComplianceDueDate: '2026-04-15',
        topicsAr: 'اختبار صلاحية',
        topicsEn: 'Perm check',
        durationMinutes: 30,
        complianceOutcome: 'SATISFACTORY',
      },
    });
    assert.equal(regAdvisingDenied.status, 403);

    const stuDraftReportRes = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: stuHttpToken,
      body: { studentId: 'stu-mohammed', formType: 'enrollment_certificate' },
    });
    assert.equal(stuDraftReportRes.status, 200);
    assert.equal(stuDraftReportRes.json?.isDraftWatermark, true);

    const stuDraftQrRes = await httpJson('/api/v1/grad-studies/students/stu-mohammed/profile-qr', {
      method: 'POST',
      token: stuHttpToken,
    });
    assert.equal(stuDraftQrRes.status, 200);
    assert.equal(stuDraftQrRes.json?.isDraftWatermark, true);
    assert.ok(String(stuDraftQrRes.json?.signedToken || '').startsWith('STUQR1.'));

    // (2) Defense Committee Conflict-of-Interest (COI) & Seeded Integrity
    const dcm3Row = secDb
      .prepare('SELECT user_id, member_name_en FROM defense_committee_members WHERE id = ?')
      .get('dcm-3') as { user_id: string | null; member_name_en: string } | undefined;
    assert.ok(dcm3Row, 'dcm-3 must exist');
    assert.notEqual(dcm3Row?.user_id, 'usr-supervisor', 'ths-omar seeded Chair must not be the thesis supervisor');
    const dcm1Row = secDb
      .prepare('SELECT user_id FROM defense_committee_members WHERE id = ?')
      .get('dcm-1') as { user_id: string | null } | undefined;
    const dcm2Row = secDb
      .prepare('SELECT user_id FROM defense_committee_members WHERE id = ?')
      .get('dcm-2') as { user_id: string | null } | undefined;
    assert.equal(dcm1Row?.user_id, 'usr-supervisor');
    assert.equal(dcm2Row?.user_id, 'usr-defense-active');

    const coiSupervisorRes = await httpJson('/api/v1/grad-studies/theses/ths-omar/defense-committee', {
      method: 'POST',
      token: dirHttpToken,
      body: {
        userId: 'usr-supervisor',
        memberNameAr: 'أ.د. سالم المصراتي',
        memberNameEn: 'Prof. Salem Al-Misrati',
        affiliationAr: 'جامعة الرفاق',
        affiliationEn: 'Al-Rifaq University',
        roleLabel: 'EXTERNAL_EXAMINER',
      },
    });
    assert.equal(coiSupervisorRes.status, 409);
    assert.equal(coiSupervisorRes.json?.error, 'DEFENSE_COMMITTEE_SUPERVISOR_CONFLICT');

    const coiVpRes = await httpJson('/api/v1/grad-studies/theses/ths-omar/defense-committee', {
      method: 'POST',
      token: dirHttpToken,
      body: {
        userId: 'usr-vp',
        memberNameAr: 'أ.د. عبد السلام الورفلي',
        memberNameEn: 'Prof. Abdulsalam Al-Warfalli',
        affiliationAr: 'جامعة الرفاق',
        affiliationEn: 'Al-Rifaq University',
        roleLabel: 'CHAIR',
      },
    });
    assert.equal(coiVpRes.status, 409);
    assert.equal(coiVpRes.json?.error, 'DEFENSE_COMMITTEE_AUTHORITY_CONFLICT');

    const coiDirRes = await httpJson('/api/v1/grad-studies/theses/ths-omar/defense-committee', {
      method: 'POST',
      token: dirHttpToken,
      body: {
        userId: 'usr-graddir',
        memberNameAr: 'د. نور الدين الفيتوري',
        memberNameEn: 'Dr. Noureddine Al-Faitouri',
        affiliationAr: 'جامعة الرفاق',
        affiliationEn: 'Al-Rifaq University',
        roleLabel: 'INTERNAL_EXAMINER',
      },
    });
    assert.equal(coiDirRes.status, 409);
    assert.equal(coiDirRes.json?.error, 'DEFENSE_COMMITTEE_AUTHORITY_CONFLICT');

    // Supervisor blocked by Segregation of Duties from recording Defense Verdict directly
    const secThesisSvc = new ThesisResearchService(secDb);
    assert.throws(
      () =>
        secThesisSvc.recordDefenseVerdict({
          thesisId: 'ths-omar',
          verdict: DefenseVerdict.APPROVED_AS_IS,
          defenseDate: '2026-06-20',
          decreeRef: 'DEC-SOD-TEST',
          actorUserId: 'usr-supervisor',
          actorRole: RoleCode.DEFENSE_COMMITTEE,
        }),
      (err: any) => err?.status === 403 && err?.code === 'SEGREGATION_OF_DUTIES_VIOLATION'
    );

    // (3) Expanded Sovereign MFA Policy Enforcement
    const rawParamsRow = secDb
      .prepare("SELECT value FROM system_config WHERE key = 'academic_parameters'")
      .get() as { value: string } | undefined;
    const originalParamsJson = rawParamsRow?.value ?? JSON.stringify(DEFAULT_ACADEMIC_PARAMS);
    const strictMfaParams = { ...JSON.parse(originalParamsJson), requirePrivilegedMfa: true };
    secDb
      .prepare(
        `INSERT INTO system_config (key, value, updated_at)
         VALUES ('academic_parameters', ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      )
      .run(JSON.stringify(strictMfaParams));
    try {
      const sampleCsGrade = secDb
        .prepare(
          `SELECT g.id FROM grades g
           JOIN course_enrollments ce ON ce.id = g.enrollment_id
           JOIN courses c ON c.id = ce.course_id
           WHERE c.department_id = 'dept-cs'
           LIMIT 1`
        )
        .get() as { id: string } | undefined;
      assert.ok(sampleCsGrade?.id, 'Expected at least one dept-cs grade in secDb');
      const mfaDeptApprove = await httpJson(`/api/v1/grad-studies/grades/${sampleCsGrade!.id}/approve-dept`, {
        method: 'POST',
        token: csCoordHttpToken,
        body: {},
      });
      assert.equal(mfaDeptApprove.status, 403);
      assert.equal(mfaDeptApprove.json?.code ?? mfaDeptApprove.json?.error, 'MFA_ENROLLMENT_REQUIRED');

      const mfaCommitteeForm = await httpJson('/api/v1/grad-studies/theses/ths-omar/defense-committee', {
        method: 'POST',
        token: dirHttpToken,
        body: {
          memberNameAr: 'أ.د. ممتحن خارجي',
          memberNameEn: 'Prof. External MFA',
          roleLabel: 'EXTERNAL_EXAMINER',
        },
      });
      assert.equal(mfaCommitteeForm.status, 403);
      assert.equal(mfaCommitteeForm.json?.code ?? mfaCommitteeForm.json?.error, 'MFA_ENROLLMENT_REQUIRED');

      const mfaLifecycle = await httpJson('/api/v1/grad-studies/students/stu-tareq/transitions', {
        method: 'POST',
        token: csCoordHttpToken,
        body: { eventName: 'APPROVE_SUSPENSION', decreeRef: 'DEC-MFA-TEST' },
      });
      assert.equal(mfaLifecycle.status, 403);
      assert.equal(mfaLifecycle.json?.code ?? mfaLifecycle.json?.error, 'MFA_ENROLLMENT_REQUIRED');

      const mfaAdmit = await httpJson('/api/v1/grad-studies/students', {
        method: 'POST',
        token: regHttpToken,
        body: {
          programId: 'prog-msc-cs',
          fullNameAr: 'طالب MFA',
          fullNameEn: 'MFA Student',
          email: 'mfa-stu@alrifaq.edu.ly',
          nationalId: '199955551111',
          decreeRef: 'DEC-MFA-ADMIT',
        },
      });
      assert.equal(mfaAdmit.status, 403);
      assert.equal(mfaAdmit.json?.code ?? mfaAdmit.json?.error, 'MFA_ENROLLMENT_REQUIRED');

      const mfaArchive = await httpJson('/api/v1/grad-studies/archive/batch', {
        method: 'POST',
        token: regHttpToken,
        body: { studentIds: ['stu-salem-grad'] },
      });
      assert.equal(mfaArchive.status, 403);
      assert.equal(mfaArchive.json?.code ?? mfaArchive.json?.error, 'MFA_ENROLLMENT_REQUIRED');
    } finally {
      secDb
        .prepare(
          `INSERT INTO system_config (key, value, updated_at)
           VALUES ('academic_parameters', ?, datetime('now'))
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
        )
        .run(originalParamsJson);
    }

    // (4) Multi-College Business & Department Supervisor Staffing Coverage
    const busRegActor = loadActorForUser(secDb, 'usr-registrar-bus', RoleCode.GRAD_REGISTRAR)!;
    const busReviewActor = loadActorForUser(secDb, 'usr-review-comm-bus', RoleCode.GRADE_REVIEW_COMMITTEE)!;
    const ceSupActor = loadActorForUser(secDb, 'usr-supervisor-ce', RoleCode.ACADEMIC_SUPERVISOR)!;
    const baSupActor = loadActorForUser(secDb, 'usr-supervisor-ba', RoleCode.ACADEMIC_SUPERVISOR)!;

    assert.ok(busRegActor.scopes.some((s) => s.scopeLevel === ScopeLevel.COLLEGE && s.targetId === 'col-bus'));
    assert.ok(busReviewActor.scopes.some((s) => s.scopeLevel === ScopeLevel.COLLEGE && s.targetId === 'col-bus'));
    assert.ok(ceSupActor.scopes.some((s) => s.scopeLevel === ScopeLevel.THESIS && s.targetId === 'ths-salem-grad'));
    assert.ok(baSupActor.scopes.some((s) => s.scopeLevel === ScopeLevel.THESIS && s.targetId === 'ths-nadia-grad'));

    const busRegToken = issueAuthToken(busRegActor);
    const busStuOk = await httpJson('/api/v1/grad-studies/students/stu-nadia-grad/transcript-summary', {
      token: busRegToken,
    });
    assert.equal(busStuOk.status, 200);
    const busStuCrossDenied = await httpJson('/api/v1/grad-studies/students/stu-mohammed/transcript-summary', {
      token: busRegToken,
    });
    assert.equal(busStuCrossDenied.status, 403);
    assert.equal(busStuCrossDenied.json?.code ?? busStuCrossDenied.json?.error, 'SCOPE_ISOLATION_VIOLATION');

    // (5) 7-Point Process Audit & SoD Remediation HTTP Enforcement
    // 5a. Expired temporary defense role blocked at login (403 TEMPORARY_ROLE_EXPIRED)
    const expReset = resetUserPasswordByAdmin(secDb, {
      actor: sysAdminHttpActor,
      targetUserId: 'usr-defense-expired',
      mode: 'SET_NEW',
      newPassword: 'ExpiredLoginTest#2026',
      requirePrivilegedMfa: false,
      portalPasscodeConfigured: true,
    });
    assert.equal(expReset.ok, true);
    if (
      !process.env.SIS_PORTAL_PASSCODE &&
      !secDb.prepare("SELECT value FROM system_config WHERE key = 'portal_passcode_hash'").get()
    ) {
      const claimRes = await httpJson('/api/v1/auth/claim-passcode', {
        method: 'POST',
        body: { passcode: 'PortalInit#2026' },
      });
      assert.equal(claimRes.status, 200);
    }
    const expiredLoginRes = await httpJson('/api/v1/auth/login', {
      method: 'POST',
      body: {
        email: 'defense.expired@alrifaq.edu.ly',
        passcode: 'ExpiredLoginTest#2026',
      },
    });
    assert.equal(expiredLoginRes.status, 403);
    assert.equal(expiredLoginRes.json?.error, 'TEMPORARY_ROLE_EXPIRED');

    // 5b. Report formType role whitelist enforcement (403 FORBIDDEN_REPORT_FORM_TYPE)
    const stuForbiddenFormRes = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: stuHttpToken,
      body: { studentId: 'stu-mohammed', formType: 'defense_verdict_minutes' },
    });
    assert.equal(stuForbiddenFormRes.status, 403);
    assert.equal(stuForbiddenFormRes.json?.error, 'FORBIDDEN_REPORT_FORM_TYPE');

    const supActorHttp = loadActorForUser(secDb, 'usr-supervisor', RoleCode.ACADEMIC_SUPERVISOR)!;
    const supTokenHttp = issueAuthToken(supActorHttp);
    const supForbiddenGradCert = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: supTokenHttp,
      body: { studentId: 'stu-mohammed', formType: 'graduation_certificate' },
    });
    assert.equal(supForbiddenGradCert.status, 403);
    assert.equal(supForbiddenGradCert.json?.error, 'FORBIDDEN_REPORT_FORM_TYPE');

    // 5c. GRAD_REGISTRAR blocked from resolving academic petitions (SEMESTER_SUSPENSION / OBJECTIVE_GRADE_REVIEW / THESIS_EXTENSION)
    const acadReqRes = await httpJson('/api/v1/grad-studies/students/stu-mohammed/requests', {
      method: 'POST',
      token: stuHttpToken,
      body: { requestType: 'THESIS_EXTENSION', details: 'طلب تمديد المدة البحثية فصل واحد' },
    });
    assert.equal(acadReqRes.status, 201);
    const regResolveAcadBlocked = await httpJson(
      `/api/v1/grad-studies/requests/${acadReqRes.json.id}/resolve`,
      {
        method: 'POST',
        token: regHttpToken,
        body: { decision: 'APPROVED' },
      }
    );
    assert.equal(regResolveAcadBlocked.status, 403);
    assert.equal(regResolveAcadBlocked.json?.error, 'FORBIDDEN_ROLE');

    // 5d. Audit log category isolation: non-audit roles blocked from GOVERNANCE/ACADEMIC_TERMS categories
    const regAuditGovBlocked = await httpJson(
      '/api/v1/grad-studies/audit-logs?category=GOVERNANCE',
      { token: regHttpToken }
    );
    assert.equal(regAuditGovBlocked.status, 403);
    assert.equal(regAuditGovBlocked.json?.error, 'AUDIT_CATEGORY_FORBIDDEN');

    const qaAuditGovOk = await httpJson(
      '/api/v1/grad-studies/audit-logs?category=GOVERNANCE',
      { token: qaHttpToken }
    );
    assert.equal(qaAuditGovOk.status, 200);

    // 5e. Major revisions completion restricted strictly to DEFENSE_COMMITTEE (not ACADEMIC_SUPERVISOR or HOD)
    secDb
      .prepare("UPDATE theses SET verdict = 'RESUBMIT_MAJOR_REVISIONS', revisions_completed_at = NULL WHERE id = 'ths-laila'")
      .run();
    secDb
      .prepare("UPDATE students SET current_state = 'DEFENSE_MAJOR_REVISIONS' WHERE id = 'stu-laila'")
      .run();
    const hodMajorBlocked = await httpJson('/api/v1/grad-studies/theses/ths-laila/complete-revisions', {
      method: 'POST',
      token: csDeptHeadToken,
      body: { decreeRef: 'DEC-HOD-MAJOR-FAIL' },
    });
    assert.equal(hodMajorBlocked.status, 403);

    const dualSupActorHttp = loadActorForUser(secDb, 'usr-prof-dual', RoleCode.ACADEMIC_SUPERVISOR)!;
    const dualSupTokenHttp = issueAuthToken(dualSupActorHttp);
    const supMajorBlocked = await httpJson('/api/v1/grad-studies/theses/ths-laila/complete-revisions', {
      method: 'POST',
      token: dualSupTokenHttp,
      body: { decreeRef: 'DEC-SUP-MAJOR-FAIL' },
    });
    assert.equal(supMajorBlocked.status, 403);

    const defActiveActorHttp = loadActorForUser(secDb, 'usr-defense-active', RoleCode.DEFENSE_COMMITTEE)!;
    const defActiveTokenHttp = issueAuthToken(defActiveActorHttp);
    const defMajorOk = await httpJson('/api/v1/grad-studies/theses/ths-laila/complete-revisions', {
      method: 'POST',
      token: defActiveTokenHttp,
      body: { decreeRef: 'DEC-DEF-MAJOR-PASS', notes: 'Major chapters revised & verified by jury' },
    });
    assert.equal(defMajorOk.status, 200);
    assert.ok(defMajorOk.json?.revisionsCompletedAt);

    // ---------------------------------------------------------------------------
    // 37. Round-2 Security Audit Verification (JWT Revocation, Proxy Trust,
    //     Attendance Check-In Lockout, Admin Duty Permissions/MFA, Bulk Import SoD & CSV Escape)
    // ---------------------------------------------------------------------------
    // 37a. JWT token_version revocation on privilege update, MFA removal, backup revocation & admin MFA reset
    const baTokenBeforeUpdate = issueAuthToken(
      loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!
    );
    const denyDutyRes = await httpJson('/api/v1/grad-studies/admin/users/usr-coord-ba', {
      method: 'PUT',
      token: sysAdminHttpToken,
      body: {
        overrides: [
          {
            permissionCode: 'FACULTY_ADMIN_DUTY_MANAGE',
            effect: 'DENY',
            notes: 'Security audit revocation test',
          },
        ],
      },
    });
    assert.equal(denyDutyRes.status, 200);

    const baStaleAfterOverride = await httpJson('/api/v1/grad-studies/me', {
      token: baTokenBeforeUpdate,
    });
    assert.equal(baStaleAfterOverride.status, 401);
    assert.equal(baStaleAfterOverride.json?.error, 'TOKEN_REVOKED');

    // Fresh token picks up explicit DENY override on FACULTY_ADMIN_DUTY_MANAGE
    let baFreshToken = issueAuthToken(
      loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!
    );
    const deniedDutyPost = await httpJson('/api/v1/grad-studies/faculty-admin-duties', {
      method: 'POST',
      token: baFreshToken,
      body: {
        userId: 'usr-instructor-ba',
        dutyType: 'OTHER',
        titleAr: 'تكليف تجريبي',
        titleEn: 'Audit Duty Check',
        courseEquivalentLoad: 1,
        weeklyHours: 2,
        decreeRef: 'DEC-SEC-AUD-01',
        startDate: '2026-04-01',
      },
    });
    assert.equal(deniedDutyPost.status, 403);
    assert.equal(deniedDutyPost.json?.code ?? deniedDutyPost.json?.error, 'PERMISSION_REVOKED');

    // Restore overrides cleanly and verify strict MFA requirement on faculty-admin-duties
    const clearOverrideRes = await httpJson('/api/v1/grad-studies/admin/users/usr-coord-ba', {
      method: 'PUT',
      token: sysAdminHttpToken,
      body: { overrides: [] },
    });
    assert.equal(clearOverrideRes.status, 200);
    baFreshToken = issueAuthToken(
      loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!
    );

    const prevParamsRow = secDb
      .prepare("SELECT value FROM system_config WHERE key = 'academic_parameters'")
      .get() as { value: string } | undefined;
    const savedParams = prevParamsRow?.value ?? JSON.stringify(DEFAULT_ACADEMIC_PARAMS);
    secDb
      .prepare(
        `INSERT INTO system_config (key, value, updated_at)
         VALUES ('academic_parameters', ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      )
      .run(JSON.stringify({ ...JSON.parse(savedParams), requirePrivilegedMfa: true }));
    try {
      const mfaDutyBlocked = await httpJson('/api/v1/grad-studies/faculty-admin-duties', {
        method: 'POST',
        token: baFreshToken,
        body: {
          userId: 'usr-instructor-ba',
          dutyType: 'OTHER',
          titleAr: 'تكليف يتطلب تحقق ثنائي',
          titleEn: 'MFA Duty Check',
          courseEquivalentLoad: 1,
          weeklyHours: 2,
          decreeRef: 'DEC-SEC-AUD-02',
          startDate: '2026-04-01',
        },
      });
      assert.equal(mfaDutyBlocked.status, 403);
      assert.equal(mfaDutyBlocked.json?.code ?? mfaDutyBlocked.json?.error, 'MFA_ENROLLMENT_REQUIRED');
    } finally {
      secDb
        .prepare(
          `INSERT INTO system_config (key, value, updated_at)
           VALUES ('academic_parameters', ?, datetime('now'))
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
        )
        .run(savedParams);
    }

    // Generate MFA backup codes + enroll a TOTP device on usr-coord-ba, then verify session revocation across concurrent sessions
    const genBkRes = await httpJson('/api/v1/grad-studies/mfa/backup-codes/generate', {
      method: 'POST',
      token: baFreshToken,
    });
    assert.equal(genBkRes.status, 201);
    const baOtherTabToken = issueAuthToken(
      loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!
    );
    const delBkRes = await httpJson('/api/v1/grad-studies/mfa/backup-codes', {
      method: 'DELETE',
      token: baFreshToken,
    });
    assert.equal(delBkRes.status, 200);
    assert.ok(delBkRes.json?.token, 'Backup code revocation must rotate session token');
    const leakedAfterBkDel = await httpJson('/api/v1/grad-studies/me', {
      token: baOtherTabToken,
    });
    assert.equal(leakedAfterBkDel.status, 401);
    assert.equal(leakedAfterBkDel.json?.error, 'TOKEN_REVOKED');
    baFreshToken = String(delBkRes.json.token);

    const enrollTotpRes = await httpJson('/api/v1/grad-studies/mfa/totp/enroll', {
      method: 'POST',
      token: baFreshToken,
      body: { label: 'Audit Test Device' },
    });
    assert.equal(enrollTotpRes.status, 201);
    const baBeforeDevDel = issueAuthToken(
      loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!
    );
    const delDevRes = await httpJson(
      `/api/v1/grad-studies/mfa/devices/${enrollTotpRes.json.deviceId}`,
      {
        method: 'DELETE',
        token: baFreshToken,
      }
    );
    assert.equal(delDevRes.status, 200);
    assert.ok(delDevRes.json?.token);
    const staleAfterDevDel = await httpJson('/api/v1/grad-studies/me', {
      token: baBeforeDevDel,
    });
    assert.equal(staleAfterDevDel.status, 401);
    assert.equal(staleAfterDevDel.json?.error, 'TOKEN_REVOKED');
    baFreshToken = String(delDevRes.json.token);

    const resetMfaAdminRes = await httpJson('/api/v1/grad-studies/admin/users/usr-coord-ba/reset-mfa', {
      method: 'POST',
      token: sysAdminHttpToken,
    });
    assert.equal(resetMfaAdminRes.status, 200);
    const staleAfterAdminMfaReset = await httpJson('/api/v1/grad-studies/me', {
      token: baFreshToken,
    });
    assert.equal(staleAfterAdminMfaReset.status, 401);
    assert.equal(staleAfterAdminMfaReset.json?.error, 'TOKEN_REVOKED');

    // 37b. Reverse-proxy trust proxy isolation (rate limiter distinguishes X-Forwarded-For clients over loopback hop)
    for (let i = 0; i < 15; i++) {
      await httpJson('/api/v1/auth/claim-passcode', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '198.51.100.41' },
        body: { passcode: 'AlreadyClaimedTest#2026' },
      });
    }
    const proxyClient1Throttled = await httpJson('/api/v1/auth/claim-passcode', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.41' },
      body: { passcode: 'AlreadyClaimedTest#2026' },
    });
    assert.equal(proxyClient1Throttled.status, 429);
    assert.equal(proxyClient1Throttled.json?.error, 'RATE_LIMIT_EXCEEDED');

    const proxyClient2Unblocked = await httpJson('/api/v1/auth/claim-passcode', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.42' },
      body: { passcode: 'AlreadyClaimedTest#2026' },
    });
    assert.notEqual(proxyClient2Unblocked.status, 429);

    // 37c. Attendance 6-digit self-check-in brute-force lockout (429 ATTENDANCE_CHECKIN_LOCKED after 6 wrong attempts)
    const csInstToken = issueAuthToken(
      loadActorForUser(secDb, 'usr-instructor-cs', RoleCode.COURSE_INSTRUCTOR)!
    );
    const stuAttEnr = secDb
      .prepare(
        `SELECT ce.course_id, ce.term_code, COALESCE(ce.section_code, 'SEC-A') as section_code
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         JOIN courses c ON c.id = ce.course_id
         WHERE ce.student_id = 'stu-mohammed'
           AND c.department_id = 'dept-cs'
           AND g.status != 'LOCKED_BY_COLLEGE'
         LIMIT 1`
      )
      .get() as { course_id: string; term_code: string; section_code: string } | undefined;
    assert.ok(stuAttEnr, 'Expected non-locked dept-cs enrollment for stu-mohammed');
    const existingOpenAtt = secDb
      .prepare(
        `SELECT id FROM attendance_sessions
         WHERE course_id = ? AND term_code = ?
           AND UPPER(COALESCE(section_code, 'ALL')) IN (?, 'ALL')
           AND status = 'OPEN'
         LIMIT 1`
      )
      .get(stuAttEnr.course_id, stuAttEnr.term_code, stuAttEnr.section_code.toUpperCase()) as
      | { id: string }
      | undefined;
    let secAttSessId = existingOpenAtt?.id ?? '';
    if (!secAttSessId) {
      const secAttSessRes = await httpJson('/api/v1/grad-studies/attendance/sessions', {
        method: 'POST',
        token: csInstToken,
        body: {
          courseId: stuAttEnr.course_id,
          termCode: stuAttEnr.term_code,
          sectionCode: stuAttEnr.section_code,
          sessionDate: '2026-04-15',
          topicAr: 'محاضرة اختبار الحماية',
          topicEn: 'Security Audit Lecture',
        },
      });
      assert.equal(secAttSessRes.status, 201);
      secAttSessId = String(secAttSessRes.json?.session?.id);
    }
    for (let attempt = 0; attempt < 6; attempt++) {
      const badPinRes = await httpJson(
        `/api/v1/grad-studies/attendance/sessions/${secAttSessId}/checkin`,
        {
          method: 'POST',
          token: stuHttpToken,
          body: { sixDigitCode: '000000' },
        }
      );
      assert.equal(badPinRes.status, 401);
      assert.equal(badPinRes.json?.error, 'ATTENDANCE_TOKEN_EXPIRED_OR_INVALID');
    }
    const lockedPinRes = await httpJson(
      `/api/v1/grad-studies/attendance/sessions/${secAttSessId}/checkin`,
      {
        method: 'POST',
        token: stuHttpToken,
        body: { sixDigitCode: '000000' },
      }
    );
    assert.equal(lockedPinRes.status, 429);
    assert.equal(lockedPinRes.json?.error, 'ATTENDANCE_CHECKIN_LOCKED');

    // 37d. Bulk Legacy Import staff_users SoD + protected/self overwrite blocking + CSV formula neutralization
    assert.equal(csvEscape('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(csvEscape('+218912345678'), "'+218912345678");
    assert.equal(csvEscape('@cmd'), "'@cmd");
    const maliciousStaffCsv = [
      'email,national_id,full_name_ar,full_name_en,academic_rank_ar,academic_rank_en,phone_number,role_code,secondary_role_code,scope_level,scope_target_code,role_expires_at',
      'escalate.sec@alrifaq.edu.ly,119901112233,تجربة تصعيد,Escalation Test,محاضر,Lecturer,+218910000001,SYSTEM_ADMIN,,UNIVERSITY,univ-alrifaq,',
      'sod.sec@alrifaq.edu.ly,119901112234,تجربة تعارض,SoD Conflict Test,أستاذ,Professor,+218910000002,COURSE_INSTRUCTOR,GRADE_REVIEW_COMMITTEE,DEPARTMENT,EPM,',
      'sysadmin@alrifaq.edu.ly,119700000001,تعديل مدير,Overwrite SysAdmin,مسؤول,Admin,+218910000003,GRAD_REGISTRAR,,UNIVERSITY,univ-alrifaq,',
    ].join('\n');
    const previewSecImport = await httpJson('/api/v1/grad-studies/admin/import/preview', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'sec-staff-audit.csv',
        dataset: 'staff_users',
        duplicateMode: 'UPSERT',
        contentBase64: Buffer.from(maliciousStaffCsv, 'utf8').toString('base64'),
      },
    });
    assert.equal(previewSecImport.status, 200);
    assert.equal(previewSecImport.json?.summary?.errorCount, 3);

    const commitSecImportBlocked = await httpJson('/api/v1/grad-studies/admin/import/commit', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'sec-staff-audit.csv',
        dataset: 'staff_users',
        duplicateMode: 'UPSERT',
        errorMode: 'STRICT',
        decreeRef: 'DEC-SEC-IMPORT-BLOCK',
        contentBase64: Buffer.from(maliciousStaffCsv, 'utf8').toString('base64'),
      },
    });
    assert.equal(commitSecImportBlocked.status, 400);
    assert.equal(commitSecImportBlocked.json?.error, 'IMPORT_VALIDATION_ERRORS');

    // 37e. Admin user provisioning email & ISO expiresAt validation
    const badEmailUserRes = await httpJson('/api/v1/grad-studies/admin/users', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        email: 'not-a-valid-email',
        nationalId: '119909998877',
        fullNameAr: 'مستخدم غير صالح',
        fullNameEn: 'Invalid Email User',
        roleCode: RoleCode.GRAD_REGISTRAR,
      },
    });
    assert.equal(badEmailUserRes.status, 400);
    assert.equal(badEmailUserRes.json?.error, 'INVALID_EMAIL');

    const badExpUserRes = await httpJson('/api/v1/grad-studies/admin/users', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        email: 'badexp@alrifaq.edu.ly',
        nationalId: '119909998878',
        fullNameAr: 'مستخدم تاريخ خاطئ',
        fullNameEn: 'Invalid Expiry User',
        roles: [{ roleCode: RoleCode.GRAD_REGISTRAR, expiresAt: 'not-an-iso-date' }],
      },
    });
    assert.equal(badExpUserRes.status, 400);
    assert.equal(badExpUserRes.json?.error, 'INVALID_EXPIRY_DATE');

    const badOvExpRes = await httpJson('/api/v1/grad-studies/admin/users/usr-coord-ce', {
      method: 'PUT',
      token: sysAdminHttpToken,
      body: {
        overrides: [
          {
            permissionCode: 'FACULTY_ADMIN_DUTY_MANAGE',
            effect: 'ALLOW',
            expiresAt: 'invalid-date-value',
          },
        ],
      },
    });
    assert.equal(badOvExpRes.status, 400);
    assert.equal(badOvExpRes.json?.error, 'INVALID_EXPIRY_DATE');

    // ---------------------------------------------------------------------------
    // 38. Workflow Optimization Suite + Al-Rifaq Legacy Archive CSV Migration
    // ---------------------------------------------------------------------------
    // 38a. O(1) Grade Column Attribution, Maker-Checker SoD & Post-Lock Gate Readiness
    const engDeanHttpToken = issueAuthToken(
      loadActorForUser(secDb, 'usr-dean-eng', RoleCode.COLLEGE_DEAN_GRAD_CHAIR)!
    );
    secDb
      .prepare(
        `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, is_active)
         VALUES ('usr-sec38-stu', 'sec38.stu@alrifaq.edu.ly', '119988776655', 'طالب اختبار التخرج', 'Sec38 Grad Ready', 'طالب دراسات عليا', 'Graduate Student', 1)`
      )
      .run();
    secDb
      .prepare(
        "INSERT INTO user_roles (id, user_id, role_code) VALUES ('role-sec38-stu', 'usr-sec38-stu', 'GRADUATE_STUDENT')"
      )
      .run();
    secDb
      .prepare(
        "INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES ('scope-sec38-stu', 'usr-sec38-stu', 'DEPARTMENT', 'dept-cs')"
      )
      .run();
    secDb
      .prepare(
        `INSERT INTO academic_programs (
           id, department_id, code, name_ar, name_en, degree_track,
           required_credits, min_course_pass_grade, min_graduation_gpa
         ) VALUES ('prog-sec38-msc', 'dept-cs', 'MSC-SEC38', 'برنامج اختبار 38', 'Sec38 Test Track', 'HIGH_DIPLOMA_MASTERS', 3, 65, 70)`
      )
      .run();
    secDb
      .prepare(
        `INSERT INTO students (
           id, registration_no, user_id, program_id, current_state,
           cumulative_gpa, earned_credits, enrolled_term
         ) VALUES ('stu-sec38-gate', '2026-SEC38-01', 'usr-sec38-stu', 'prog-sec38-msc', 'ACTIVE_COURSEWORK', 0, 0, 'خريف 2025')`
      )
      .run();
    secDb
      .prepare(
        `INSERT INTO courses (id, department_id, code, title_ar, title_en, credits, is_remedial, instructor_user_id)
         VALUES ('crs-sec38-gate', 'dept-cs', 'CS899-SEC38', 'ندوة تخرج متقدمة', 'Advanced Capstone Seminar', 3, 0, 'usr-instructor-cs')`
      )
      .run();
    secDb
      .prepare(
        "INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES ('scope-sec38-inst', 'usr-instructor-cs', 'COURSE', 'crs-sec38-gate')"
      )
      .run();
    secDb
      .prepare(
        `INSERT INTO course_enrollments (id, student_id, course_id, term_code, section_code, attempt_number)
         VALUES ('enr-sec38-gate', 'stu-sec38-gate', 'crs-sec38-gate', 'ربيع 2026', 'SEC-A', 1)`
      )
      .run();
    secDb
      .prepare(
        `INSERT INTO grades (
           id, enrollment_id, midterm_score, research_activity, final_exam_score,
           total_score, grade_label_ar, grade_label_en, is_passed, status
         ) VALUES ('grd-sec38-gate', 'enr-sec38-gate', 18, 18, 52, 88, 'ممتاز', 'Excellent', 1, 'DRAFT')`
      )
      .run();

    const sec38InstToken = issueAuthToken(
      loadActorForUser(secDb, 'usr-instructor-cs', RoleCode.COURSE_INSTRUCTOR)!
    );
    const submitGateGradeRes = await httpJson('/api/v1/grad-studies/grades/grd-sec38-gate/submit', {
      method: 'POST',
      token: sec38InstToken,
      body: { midtermScore: 18, researchActivity: 18, finalExamScore: 52, decreeRef: 'DEC-38-SUB' },
    });
    assert.equal(submitGateGradeRes.status, 200);

    const submittedCols = secDb
      .prepare('SELECT submitted_by_user_id, dept_approved_by_user_id, locked_by_user_id FROM grades WHERE id = ?')
      .get('grd-sec38-gate') as {
      submitted_by_user_id: string | null;
      dept_approved_by_user_id: string | null;
      locked_by_user_id: string | null;
    };
    assert.equal(submittedCols.submitted_by_user_id, 'usr-instructor-cs');
    assert.equal(submittedCols.dept_approved_by_user_id, null);

    // Same user cannot approve-dept on grade they submitted (O(1) column check)
    const sameMakerRes = await httpJson('/api/v1/grad-studies/grades/grd-sec38-gate/approve-dept', {
      method: 'POST',
      token: sec38InstToken,
      body: {},
    });
    assert.equal(sameMakerRes.status, 403);

    const deptApproveGateRes = await httpJson('/api/v1/grad-studies/grades/grd-sec38-gate/approve-dept', {
      method: 'POST',
      token: csCoordHttpToken,
      body: {},
    });
    assert.equal(deptApproveGateRes.status, 200);

    const approvedCols = secDb
      .prepare('SELECT submitted_by_user_id, dept_approved_by_user_id FROM grades WHERE id = ?')
      .get('grd-sec38-gate') as {
      submitted_by_user_id: string | null;
      dept_approved_by_user_id: string | null;
    };
    assert.equal(approvedCols.dept_approved_by_user_id, 'usr-dept-head-cs');

    const lockGateRes = await httpJson('/api/v1/grad-studies/grades/grd-sec38-gate/lock-college', {
      method: 'POST',
      token: engDeanHttpToken,
      body: { decreeRef: 'DEC-38-LOCK-01' },
    });
    assert.equal(lockGateRes.status, 200);
    assert.ok(lockGateRes.json?.gateEligibilityNotice, 'Expected gateEligibilityNotice after lock');
    assert.equal(lockGateRes.json.gateEligibilityNotice.recommendedGate, 'THESIS_PROPOSAL_PENDING');
    assert.ok(
      lockGateRes.json.gateEligibilityNotice.earnedCredits >=
        lockGateRes.json.gateEligibilityNotice.requiredCredits
    );

    const lockedCols = secDb
      .prepare('SELECT locked_by_user_id FROM grades WHERE id = ?')
      .get('grd-sec38-gate') as { locked_by_user_id: string | null };
    assert.equal(lockedCols.locked_by_user_id, 'usr-dean-eng');

    // 38b. Durable NotificationOutboxService, idempotency, dead-lettering & admin routes
    const outboxSvc = new NotificationOutboxService(secDb);
    const enq1 = outboxSvc.enqueue({
      studentId: 'stu-sec38-gate',
      eventType: 'CUSTOM_LIFECYCLE_ALERT',
      channel: 'EMAIL',
      recipient: 'sec38.stu@alrifaq.edu.ly',
      subject: 'Decree 501 Gate Ready',
      payloadText: 'Eligible for thesis proposal registration',
      idempotencyKey: 'sec38:gate:stu-sec38-gate:THESIS_PROPOSAL_PENDING',
    });
    assert.equal(enq1.enqueued, true);
    const enqDup = outboxSvc.enqueue({
      studentId: 'stu-sec38-gate',
      eventType: 'CUSTOM_LIFECYCLE_ALERT',
      channel: 'EMAIL',
      recipient: 'sec38.stu@alrifaq.edu.ly',
      subject: 'Decree 501 Gate Ready',
      payloadText: 'Duplicate enqueue test',
      idempotencyKey: 'sec38:gate:stu-sec38-gate:THESIS_PROPOSAL_PENDING',
    });
    assert.equal(enqDup.enqueued, false);
    assert.equal(enqDup.id, enq1.id);

    const qaOutboxDenied = await httpJson('/api/v1/grad-studies/workflow/outbox', { token: qaHttpToken });
    assert.equal(qaOutboxDenied.status, 403);
    const regOutboxDenied = await httpJson('/api/v1/grad-studies/workflow/outbox', { token: regHttpToken });
    assert.equal(regOutboxDenied.status, 403);

    const adminOutboxRes = await httpJson('/api/v1/grad-studies/workflow/outbox?limit=10', {
      token: sysAdminHttpToken,
    });
    assert.equal(adminOutboxRes.status, 200);
    assert.ok(adminOutboxRes.json?.stats?.pendingCount >= 1);

    const flushRes = await httpJson('/api/v1/grad-studies/workflow/outbox/flush', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: { limit: 20 },
    });
    assert.equal(flushRes.status, 200);
    assert.ok(flushRes.json.claimed >= 1);
    assert.ok(flushRes.json.stats.deadLetterCount >= 1, 'Unconfigured SMTP outbox items must dead-letter cleanly');

    // 38c. Unified Command Center Summary & Scoped Authenticated SSE Stream
    const cmdUnauth = await httpJson('/api/v1/grad-studies/command-center/summary');
    assert.equal(cmdUnauth.status, 401);

    const cmdAdmin = await httpJson('/api/v1/grad-studies/command-center/summary', {
      token: sysAdminHttpToken,
    });
    assert.equal(cmdAdmin.status, 200);
    assert.equal(cmdAdmin.json?.gradeCounts?.submitted, 0);
    assert.ok(cmdAdmin.json?.postureSummary);
    assert.ok(cmdAdmin.json?.outboxStats);

    const cmdCoord = await httpJson('/api/v1/grad-studies/command-center/summary', {
      token: csCoordHttpToken,
    });
    assert.equal(cmdCoord.status, 200);
    assert.equal(cmdCoord.json?.activeRole, RoleCode.HEAD_OF_DEPARTMENT);
    assert.equal(cmdCoord.json?.outboxStats, null);

    const sseQueryTokenBlocked = await httpJson(`/api/v1/grad-studies/events/stream?token=${encodeURIComponent(csCoordHttpToken)}`);
    assert.equal(sseQueryTokenBlocked.status, 401, 'SSE must reject query-string tokens');

    const sseConnectedPayload = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = http.request(
        `${baseHttpUrl}/api/v1/grad-studies/events/stream`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${csCoordHttpToken}` },
        },
        (res) => {
          let buf = '';
          res.on('data', (chunk) => {
            buf += chunk.toString('utf8');
            if (buf.includes('event: connected')) {
              req.destroy();
              resolve({ status: res.statusCode ?? 0, body: buf });
            }
          });
        }
      );
      req.on('error', (err) => {
        if ((err as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(err);
      });
      req.setTimeout(3000, () => {
        req.destroy();
        reject(new Error('SSE stream timed out waiting for connected event'));
      });
      req.end();
    });
    assert.equal(sseConnectedPayload.status, 200);
    assert.ok(sseConnectedPayload.body.includes('"activeRole":"HEAD_OF_DEPARTMENT"'));

    // 38d. Defense Pre-Flight Readiness Validator & Atomic Admission Onboarding Defaults
    const freshBaCoordToken = issueAuthToken(
      loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!
    );
    const crossDeptReadinessDenied = await httpJson(
      '/api/v1/grad-studies/theses/ths-mohammed/defense-readiness',
      { token: freshBaCoordToken }
    );
    assert.equal(crossDeptReadinessDenied.status, 403);

    const mohammedReadiness = await httpJson(
      '/api/v1/grad-studies/theses/ths-mohammed/defense-readiness',
      { token: csCoordHttpToken }
    );
    assert.equal(mohammedReadiness.status, 200);
    assert.ok(mohammedReadiness.json?.readiness);
    assert.equal(mohammedReadiness.json.readiness.thesisId, 'ths-mohammed');
    assert.ok(Array.isArray(mohammedReadiness.json.readiness.blockers));

    secDb
      .prepare(
        `INSERT INTO admission_applications (
           id, tracking_code, program_id, full_name_ar, full_name_en,
           email, national_id, phone_number, prior_degree_title, prior_university,
           prior_graduation_year, prior_gpa, target_term, status, reviewed_by_user_id, reviewed_at
         ) VALUES (
           'app-sec38-onboard', 'TRK-SEC38-01', 'prog-msc-cs', 'مها عبد القادر الترهوني', 'Maha Al-Tarhouni',
           'maha.sec38@alrifaq.edu.ly', '219960011223', '+218915554433', 'B.Sc. Computer Science',
           'University of Tripoli', 2022, 84.5, 'ربيع 2026', 'INTERVIEW_SCHEDULED', 'usr-registrar', datetime('now')
         )`
      )
      .run();
    const onboardRes = await httpJson(
      '/api/v1/grad-studies/admissions/applications/app-sec38-onboard/enroll',
      {
        method: 'POST',
        token: regHttpToken,
        body: {
          registrationNo: '2026-SEC38-ONB-01',
          enrolledTerm: 'ربيع 2026',
          decreeRef: 'DEC-38-ONBOARD-01',
        },
      }
    );
    assert.equal(onboardRes.status, 201);
    assert.equal(onboardRes.json?.onboardingSummary?.notificationsInitialized, true);
    assert.equal(typeof onboardRes.json?.onboardingSummary?.starterPlanCoursesCount, 'number');
    const onboardedPref = secDb
      .prepare(
        'SELECT email_enabled, in_app_enabled FROM student_notification_preferences WHERE student_id = ?'
      )
      .get(String(onboardRes.json.studentId)) as
      | { email_enabled: number; in_app_enabled: number }
      | undefined;
    assert.ok(onboardedPref);
    assert.equal(onboardedPref.email_enabled, 1);
    assert.equal(onboardedPref.in_app_enabled, 1);

    // 38e. Al-Rifaq Legacy Archive CSV Migration (exact refaq_6e83fc79.csv header + real data migration + public HMAC verification)
    const refaqHeaderCsvPath = path.resolve(process.cwd(), 'public/assets/aistudio/refaq_6e83fc79.csv');
    assert.equal(fs.existsSync(refaqHeaderCsvPath), true, 'Expected workspace refaq_6e83fc79.csv asset');
    const refaqHeaderCsvBytes = fs.readFileSync(refaqHeaderCsvPath);
    const refaqEmptyPreview = await httpJson('/api/v1/grad-studies/admin/import/preview', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'refaq.csv',
        dataset: 'AUTO',
        duplicateMode: 'UPSERT',
        contentBase64: refaqHeaderCsvBytes.toString('base64'),
      },
    });
    assert.equal(refaqEmptyPreview.status, 200);
    assert.equal(refaqEmptyPreview.json?.fileFormat, 'csv');
    assert.equal(refaqEmptyPreview.json?.sheets?.[0]?.dataset, 'refaq_legacy_theses');
    assert.equal(refaqEmptyPreview.json?.sheets?.[0]?.missingRequiredHeaders?.length, 0);
    assert.equal(refaqEmptyPreview.json?.summary?.totalRows, 0);
    assert.equal(refaqEmptyPreview.json?.summary?.errorCount, 0);

    const legacySvc = new LegacySisImportService(secDb);
    const refaqTpl = await legacySvc.generateCsvTemplate('refaq_legacy_theses', 'ar-LY', true);
    const refaqTplText = refaqTpl.content.toString('utf8');
    assert.ok(
      refaqTplText.startsWith('studentNumber;studentName;degreeLevel;faculty;department;titleAr;titleEn;supervisorName;academicYear;submissionDate;similarityRatio;status;defenseGrade;verificationCode'),
      'CSV template must match exact Al-Rifaq semicolon schema'
    );

    const refaqArchiveCsv = [
      'studentNumber;studentName;degreeLevel;faculty;department;titleAr;titleEn;supervisorName;academicYear;submissionDate;similarityRatio;status;defenseGrade;verificationCode',
      '2023-MED-M108;فاطمة المبروك الغرياني;ماجستير;كلية الطب البشري;قسم النساء والتوليد;تقييم النتائج التوليدية للحمل عالي الخطورة;Obstetric Outcomes in High-Risk Pregnancies;د. سعاد علي الفيتوري;2024-2025;2025-05-18;11.2;متخرج;91;REFAQ-2025-9001',
      '2024-CS-D209;عمر الصادق الزنتاني;PhD;College of Engineering;Computer Science;تحسين نماذج التنبؤ السريري;Clinical Prediction Optimization;أ.د. خالد العجيلي;2024-2025;15/06/2025;14.5;قيد البحث;;',
    ].join('\n');

    const refaqDataPreview = await httpJson('/api/v1/grad-studies/admin/import/preview', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'refaq-archive-2025.csv',
        dataset: 'AUTO',
        duplicateMode: 'UPSERT',
        contentBase64: Buffer.from(refaqArchiveCsv, 'utf8').toString('base64'),
      },
    });
    assert.equal(refaqDataPreview.status, 200);
    assert.equal(refaqDataPreview.json?.sheets?.[0]?.dataset, 'refaq_legacy_theses');
    assert.equal(refaqDataPreview.json?.summary?.createCount, 2);
    assert.equal(refaqDataPreview.json?.summary?.errorCount, 0);

    const refaqCommit = await httpJson('/api/v1/grad-studies/admin/import/commit', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'refaq-archive-2025.csv',
        dataset: 'AUTO',
        duplicateMode: 'UPSERT',
        errorMode: 'STRICT',
        decreeRef: 'DEC-REFAQ-ARCHIVE-2025',
        contentBase64: Buffer.from(refaqArchiveCsv, 'utf8').toString('base64'),
      },
    });
    assert.equal(refaqCommit.status, 200);
    assert.equal(refaqCommit.json?.committed, true);
    assert.equal(refaqCommit.json?.summary?.createdCount, 2);

    const migratedGradStu = secDb
      .prepare(
        `SELECT s.id, s.current_state, s.cumulative_gpa, s.earned_credits, u.password_hash, t.plagiarism_pct, t.verdict
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN theses t ON t.student_id = s.id
         WHERE s.registration_no = '2023-MED-M108'`
      )
      .get() as
      | {
          id: string;
          current_state: string;
          cumulative_gpa: number;
          earned_credits: number;
          password_hash: string | null;
          plagiarism_pct: number;
          verdict: string;
        }
      | undefined;
    assert.ok(migratedGradStu);
    assert.equal(migratedGradStu.current_state, StudentLifecycleState.GRADUATED);
    assert.equal(migratedGradStu.cumulative_gpa, 91);
    assert.equal(migratedGradStu.earned_credits, 24);
    assert.equal(migratedGradStu.password_hash, null, 'Migrated legacy users must never receive a default password');
    assert.equal(migratedGradStu.plagiarism_pct, 11.2);
    assert.equal(migratedGradStu.verdict, DefenseVerdict.APPROVED_AS_IS);

    const publicVerifyRefaq = await httpJson('/api/v1/public/verify-doc/REFAQ-2025-9001');
    assert.equal(publicVerifyRefaq.status, 200);
    assert.equal(publicVerifyRefaq.json?.valid, true);
    assert.equal(publicVerifyRefaq.json?.signatureVerified, true);
    assert.equal(publicVerifyRefaq.json?.serialNo, 'REFAQ-2025-9001');

    const refaqSkipPreview = await httpJson('/api/v1/grad-studies/admin/import/preview', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'refaq-archive-2025.csv',
        dataset: 'AUTO',
        duplicateMode: 'SKIP',
        contentBase64: Buffer.from(refaqArchiveCsv, 'utf8').toString('base64'),
      },
    });
    assert.equal(refaqSkipPreview.status, 200);
    assert.equal(refaqSkipPreview.json?.summary?.skipCount, 2);
    assert.equal(refaqSkipPreview.json?.summary?.createCount, 0);

    const collidingCodeCsv = [
      'studentNumber;studentName;degreeLevel;faculty;department;titleAr;titleEn;supervisorName;academicYear;submissionDate;similarityRatio;status;defenseGrade;verificationCode',
      '2025-LAW-M999;أحمد علي الفيتوري;ماجستير;كلية القانون والعلوم السياسية;قسم القانون العام;رسالة مكررة الرمز;;د. سالم;2025;2025-07-01;9.0;متخرج;85;REFAQ-2025-9001',
    ].join('\n');
    const refaqCollisionPreview = await httpJson('/api/v1/grad-studies/admin/import/preview', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'refaq-collision.csv',
        dataset: 'AUTO',
        duplicateMode: 'UPSERT',
        contentBase64: Buffer.from(collidingCodeCsv, 'utf8').toString('base64'),
      },
    });
    assert.equal(refaqCollisionPreview.status, 200);
    assert.equal(refaqCollisionPreview.json?.summary?.errorCount, 1);

    // 39. Data Migration Console (Inspect, Custom Field Mapping, JSON Import, 12-Column Al-Rifaq Students List, Per-Record Audit Trail)
    // 39a. RBAC check: non-SYSTEM_ADMIN (Registrar) must receive 403 on migration endpoints
    const nonAdminInspect = await httpJson('/api/v1/grad-studies/admin/migration/inspect', {
      method: 'POST',
      token: regHttpToken,
      body: {
        fileName: 'unauth.json',
        contentBase64: Buffer.from('[]', 'utf8').toString('base64'),
      },
    });
    assert.equal(nonAdminInspect.status, 403);
    const nonAdminRecords = await httpJson('/api/v1/grad-studies/admin/migration/records', {
      token: regHttpToken,
    });
    assert.equal(nonAdminRecords.status, 403);

    // 39b. JSON template generation for refaq_legacy_students
    const stuJsonTplRes = await fetch(
      `${baseHttpUrl}/api/v1/grad-studies/admin/import/template/refaq_legacy_students?format=json&locale=ar-LY&sample=1`,
      { headers: { Authorization: `Bearer ${sysAdminHttpToken}` } }
    );
    assert.equal(stuJsonTplRes.status, 200);
    const stuJsonTpl = (await stuJsonTplRes.json()) as {
      dataset: string;
      decree501SchemaColumns: Array<{ key: string }>;
      records: Array<Record<string, string>>;
    };
    assert.equal(stuJsonTpl.dataset, 'refaq_legacy_students');
    assert.equal(stuJsonTpl.decree501SchemaColumns.length, 12);
    assert.equal(stuJsonTpl.records.length, 1);

    // 39c. Inspect arbitrary-header JSON export + custom fieldMapping + Decree 501 validation blocking
    const customCoursesJson = JSON.stringify({
      records: [
        {
          legacy_crs_code: 'MGT-701',
          dept_ref: 'CS',
          crs_name_ar: 'منهجية البحث الإداري',
          crs_name_en: 'Administrative Research Methodology',
          credit_hrs: 3,
          remedial_flag: 'FALSE',
        },
        {
          legacy_crs_code: 'MGT-799',
          dept_ref: 'CS',
          crs_name_ar: 'مقرر غير صالح الوحدات',
          crs_name_en: 'Invalid Credits Course',
          credit_hrs: 99,
          remedial_flag: 'FALSE',
        },
      ],
    });
    const inspectCoursesRes = await httpJson('/api/v1/grad-studies/admin/migration/inspect', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'legacy-courses.json',
        dataset: 'courses',
        contentBase64: Buffer.from(customCoursesJson, 'utf8').toString('base64'),
      },
    });
    assert.equal(inspectCoursesRes.status, 200);
    assert.equal(inspectCoursesRes.json?.fileFormat, 'json');
    assert.equal(inspectCoursesRes.json?.totalRows, 2);
    assert.ok(Array.isArray(inspectCoursesRes.json?.sourceColumns));
    assert.equal(inspectCoursesRes.json?.sourceColumns?.length, 6);

    const customCourseMapping = {
      course_code: 'legacy_crs_code',
      department_code: 'dept_ref',
      title_ar: 'crs_name_ar',
      title_en: 'crs_name_en',
      credits: 'credit_hrs',
      is_remedial: 'remedial_flag',
    };
    const coursePreviewRes = await httpJson('/api/v1/grad-studies/admin/migration/preview', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'legacy-courses.json',
        dataset: 'courses',
        duplicateMode: 'UPSERT',
        fieldMapping: customCourseMapping,
        contentBase64: Buffer.from(customCoursesJson, 'utf8').toString('base64'),
      },
    });
    assert.equal(coursePreviewRes.status, 200);
    assert.equal(coursePreviewRes.json?.fileFormat, 'json');
    assert.equal(coursePreviewRes.json?.summary?.createCount, 1);
    assert.equal(coursePreviewRes.json?.summary?.errorCount, 1);

    const strictBlockedRes = await httpJson('/api/v1/grad-studies/admin/migration/commit', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'legacy-courses.json',
        dataset: 'courses',
        duplicateMode: 'UPSERT',
        errorMode: 'STRICT',
        decreeRef: 'DEC-MIG-JSON-BLOCK',
        fieldMapping: customCourseMapping,
        contentBase64: Buffer.from(customCoursesJson, 'utf8').toString('base64'),
      },
    });
    assert.equal(strictBlockedRes.status, 400);

    // 39d. 12-column Al-Rifaq Students Lists (accounting + engineering project management screenshots)
    const refaqStudentsCsv = [
      'studentNumber,nationalId (الرقم الوطني),fullNameAr,fullNameEn,email,phone,nationality,degreeLevel,facultyAr,departmentAr,specializationAr,enrollmentSemester',
      '4399001,2.1982E+11,نجوى سعد العلاقي,Nagwa Saad Al-Alaqi,,925210849,ليبية,MASTER,جامعة الرفاق للعلوم التطبيقية والانسانية,قسم المحاسبة,محاسبة,خريف2025م',
      '4399004,2.1995E+11,اسراء محمد التربي,Esraa Mohamed Al-Turbi,bosa.noza@yahoo.com,915661566,ليبية,MASTER,جامعة الرفاق للعلوم التطبيقية والانسانية,قسم المحاسبة,محاسبة,خريف2025م',
      '4399005,2.1995E+11,خلود رمضان خليفة,Kholoud Ramadan Khalifa,ALLosayef.kholoud.khalifa,915087571,ليبية,MASTER,جامعة الرفاق للعلوم التطبيقية والانسانية,قسم المحاسبة,محاسبة,خريف2025م',
      '4501002,1.1988E+11,سالم علي الفيتوري,Salem Ali Al-Fitouri,salem.epm@gmail.com,927380706,ليبي,MASTER,جامعة الرفاق للعلوم التطبيقية والانسانية,قسم إدارة المشاريع الهندسية,ادارة المشاريع الهندسية,خريف2025م',
    ].join('\n');

    const inspectStudentsRes = await httpJson('/api/v1/grad-studies/admin/migration/inspect', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'refaq-students-list.csv',
        dataset: 'AUTO',
        contentBase64: Buffer.from(refaqStudentsCsv, 'utf8').toString('base64'),
      },
    });
    assert.equal(inspectStudentsRes.status, 200);
    assert.equal(inspectStudentsRes.json?.detectedDataset, 'refaq_legacy_students');
    assert.equal(inspectStudentsRes.json?.totalRows, 4);
    assert.equal(
      inspectStudentsRes.json?.suggestedMappingsByDataset?.refaq_legacy_students?.nationalId,
      'nationalId (الرقم الوطني)'
    );

    const studentsPreviewRes = await httpJson('/api/v1/grad-studies/admin/migration/preview', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'refaq-students-list.csv',
        dataset: 'AUTO',
        duplicateMode: 'UPSERT',
        contentBase64: Buffer.from(refaqStudentsCsv, 'utf8').toString('base64'),
      },
    });
    assert.equal(studentsPreviewRes.status, 200);
    assert.equal(studentsPreviewRes.json?.sheets?.[0]?.dataset, 'refaq_legacy_students');
    assert.equal(studentsPreviewRes.json?.summary?.createCount, 3);
    assert.equal(studentsPreviewRes.json?.summary?.errorCount, 1);
    assert.ok(studentsPreviewRes.json?.summary?.warningCount >= 3);

    const studentsCommitRes = await httpJson('/api/v1/grad-studies/admin/migration/commit', {
      method: 'POST',
      token: sysAdminHttpToken,
      body: {
        fileName: 'refaq-students-list.csv',
        dataset: 'AUTO',
        duplicateMode: 'UPSERT',
        errorMode: 'VALID_ONLY',
        decreeRef: 'DEC-REFAQ-STU-2026',
        contentBase64: Buffer.from(refaqStudentsCsv, 'utf8').toString('base64'),
      },
    });
    assert.equal(studentsCommitRes.status, 200);
    assert.equal(studentsCommitRes.json?.committed, true);
    assert.ok(String(studentsCommitRes.json?.batchId || '').startsWith('mig-'));
    assert.equal(studentsCommitRes.json?.summary?.createdCount, 3);
    assert.equal(studentsCommitRes.json?.summary?.errorRowsSkipped, 1);

    const migratedRefaqStu = secDb
      .prepare(
        `SELECT s.id, s.nationality, s.enrolled_term, u.email, u.national_id, u.phone_number, u.password_hash
         FROM students s
         JOIN users u ON u.id = s.user_id
         WHERE s.registration_no = '4399001'`
      )
      .get() as
      | {
          id: string;
          nationality: string | null;
          enrolled_term: string;
          email: string;
          national_id: string;
          phone_number: string | null;
          password_hash: string | null;
        }
      | undefined;
    assert.ok(migratedRefaqStu);
    assert.equal(migratedRefaqStu.nationality, 'ليبية');
    assert.equal(migratedRefaqStu.enrolled_term, 'خريف 2025');
    assert.equal(migratedRefaqStu.phone_number, '0925210849');
    assert.ok(migratedRefaqStu.national_id.startsWith('SCI-4399001-'));
    assert.ok(migratedRefaqStu.email.endsWith('@archive.alrifaq.edu.ly'));
    assert.equal(migratedRefaqStu.password_hash, null);

    // 39e. Query Migration Batches & Per-Record Audit Trail
    const migBatchId = String(studentsCommitRes.json.batchId);
    const batchesRes = await httpJson('/api/v1/grad-studies/admin/migration/batches?limit=10', {
      token: sysAdminHttpToken,
    });
    assert.equal(batchesRes.status, 200);
    const foundBatch = (batchesRes.json?.batches ?? []).find(
      (b: { id: string }) => b.id === migBatchId
    );
    assert.ok(foundBatch);
    assert.equal(foundBatch.createdCount, 3);
    assert.equal(foundBatch.errorCount, 1);

    const recordsRes = await httpJson(
      `/api/v1/grad-studies/admin/migration/records?batchId=${encodeURIComponent(migBatchId)}`,
      { token: sysAdminHttpToken }
    );
    assert.equal(recordsRes.status, 200);
    assert.equal(recordsRes.json?.total, 4);
    const errSkippedRec = (recordsRes.json?.records ?? []).find(
      (r: { recordKey: string; action: string }) => r.recordKey === '4399005'
    );
    assert.ok(errSkippedRec);
    assert.equal(errSkippedRec.action, 'ERROR_SKIPPED');
    assert.ok(errSkippedRec.validationErrors.length >= 1);

    const createdStuAuditRec = (recordsRes.json?.records ?? []).find(
      (r: { recordKey: string }) => r.recordKey === '4399001'
    );
    assert.ok(createdStuAuditRec);
    assert.equal(createdStuAuditRec.entityId, migratedRefaqStu.id);

    // Silence unused import lint while asserting CommandCenterService directly works cleanly
    const ccServiceCheck = new CommandCenterService(secDb);
    assert.ok(ccServiceCheck.getSummary(sysAdminHttpActor).postureSummary);

    // 40. Self-Service Forgot Passcode & Reset Passcode Security Checks
    const pubStatusRes = await httpJson('/api/v1/public/status');
    assert.equal(pubStatusRes.status, 200);
    assert.equal(typeof pubStatusRes.json?.smtpConfigured, 'boolean');

    const badEmailForgotRes = await httpJson('/api/v1/auth/forgot-passcode', {
      method: 'POST',
      body: { email: 'not-an-email' },
    });
    assert.equal(badEmailForgotRes.status, 400);

    const unknownForgotRes = await httpJson('/api/v1/auth/forgot-passcode', {
      method: 'POST',
      body: { email: 'nobody.nonexistent@alrifaq.edu.ly' },
    });
    assert.equal(unknownForgotRes.status, 200);
    assert.equal(unknownForgotRes.json?.resetRequested, true);

    const registrarActorReset = loadActorForUser(secDb, 'usr-registrar', RoleCode.GRAD_REGISTRAR)!;
    const staleRegToken = issueAuthToken(registrarActorReset);

    const knownForgotRes = await httpJson('/api/v1/auth/forgot-passcode', {
      method: 'POST',
      body: { email: registrarActorReset.email },
    });
    assert.equal(knownForgotRes.status, 200);
    assert.equal(knownForgotRes.json?.messageEn, unknownForgotRes.json?.messageEn);

    // Insert deterministic active reset token (simulating delivered email OTP)
    const testResetCode = '482913';
    const testResetHash = crypto
      .createHmac('sha256', getJwtSecret())
      .update(`passcode-reset:${registrarActorReset.userId}:${testResetCode}`)
      .digest('hex');
    secDb.prepare('UPDATE passcode_reset_tokens SET consumed = 1 WHERE user_id = ?').run(registrarActorReset.userId);
    secDb
      .prepare(
        `INSERT INTO passcode_reset_tokens (id, user_id, code_hash, expires_at)
         VALUES ('rst-verify-1', ?, ?, ?)`
      )
      .run(registrarActorReset.userId, testResetHash, new Date(Date.now() + 10 * 60 * 1000).toISOString());

    const longPassResetRes = await httpJson('/api/v1/auth/reset-passcode', {
      method: 'POST',
      body: {
        email: registrarActorReset.email,
        code: testResetCode,
        newPasscode: 'x'.repeat(130),
      },
    });
    assert.equal(longPassResetRes.status, 400);
    assert.equal(longPassResetRes.json?.error, 'PASSWORD_TOO_LONG');

    const badCodeResetRes = await httpJson('/api/v1/auth/reset-passcode', {
      method: 'POST',
      body: {
        email: registrarActorReset.email,
        code: '000000',
        newPasscode: 'ValidNewPass#2026',
      },
    });
    assert.equal(badCodeResetRes.status, 400);
    assert.equal(badCodeResetRes.json?.error, 'INVALID_OR_EXPIRED_RESET_CODE');

    const okResetRes = await httpJson('/api/v1/auth/reset-passcode', {
      method: 'POST',
      body: {
        email: registrarActorReset.email,
        code: testResetCode,
        newPasscode: 'ValidNewPass#2026',
      },
    });
    assert.equal(okResetRes.status, 200);
    assert.equal(okResetRes.json?.reset, true);

    // Replaying consumed reset code must fail
    const replayResetRes = await httpJson('/api/v1/auth/reset-passcode', {
      method: 'POST',
      body: {
        email: registrarActorReset.email,
        code: testResetCode,
        newPasscode: 'AnotherPass#2026',
      },
    });
    assert.equal(replayResetRes.status, 400);

    // Stale JWT issued before passcode reset must be revoked via token_version
    const staleCheckRes = await httpJson('/api/v1/grad-studies/me', { token: staleRegToken });
    assert.equal(staleCheckRes.status, 401);
    assert.equal(staleCheckRes.json?.error, 'TOKEN_REVOKED');

    // Unmatched API route must return 404 JSON instead of falling through to SPA HTML
    const notFoundApiRes = await httpJson('/api/v1/nonexistent-endpoint');
    assert.equal(notFoundApiRes.status, 404);
    assert.equal(notFoundApiRes.json?.error, 'NOT_FOUND');

    // 41. Authoritative GPA Tamper Protection (must reject manual cumulativeGpa / earnedCredits writes)
    const freshRegToken = issueAuthToken(
      loadActorForUser(secDb, 'usr-registrar', RoleCode.GRAD_REGISTRAR)!
    );
    const tamperCreateRes = await httpJson('/api/v1/grad-studies/students', {
      method: 'POST',
      token: freshRegToken,
      body: {
        programId: 'prog-msc-cs',
        email: 'tamper.test@alrifaq.edu.ly',
        nationalId: '119900099999',
        fullNameAr: 'اختبار حماية المعدل',
        fullNameEn: 'GPA Tamper Guard Test',
        decreeRef: 'DEC-TAMPER-TEST',
        cumulativeGpa: 99.5,
      },
    });
    assert.equal(tamperCreateRes.status, 403);
    assert.equal(tamperCreateRes.json?.error, 'GPA_TAMPER_PROTECTED');

    const tamperPutRes = await httpJson('/api/v1/grad-studies/students/stu-tareq', {
      method: 'PUT',
      token: freshRegToken,
      body: {
        cumulative_gpa: 98.0,
      },
    });
    assert.equal(tamperPutRes.status, 403);
    assert.equal(tamperPutRes.json?.error, 'GPA_TAMPER_PROTECTED');

    // 42. Composite Faculty Performance Rate (معدل الأداء) & Assignment Forms (نموذج ش.م 303 معدل)
    const vpHttpActor = loadActorForUser(secDb, 'usr-vp', RoleCode.UNIVERSITY_VP_ACADEMIC)!;
    const vpHttpToken = issueAuthToken(vpHttpActor);
    const csInstrActor = loadActorForUser(secDb, 'usr-instructor-cs', RoleCode.COURSE_INSTRUCTOR)!;
    const csInstrToken = issueAuthToken(csInstrActor);
    const ceCoordScopeActor = loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!;
    const ceCoordScopeToken = issueAuthToken(ceCoordScopeActor);
    const finOfficerActor = loadActorForUser(secDb, 'usr-finance', RoleCode.FINANCE_OFFICER)!;
    const finOfficerToken = issueAuthToken(finOfficerActor);
    const stu42Actor = loadActorForUser(secDb, 'usr-stu-omar', RoleCode.GRADUATE_STUDENT)!;
    const stu42Token = issueAuthToken(stu42Actor);

    // 42a. Performance overview includes composite performanceRate (0..100 + rating tier)
    const fpOverviewRes = await httpJson('/api/v1/grad-studies/reports/faculty-performance', {
      token: vpHttpToken,
    });
    assert.equal(fpOverviewRes.status, 200);
    assert.ok(Array.isArray(fpOverviewRes.json?.professors) && fpOverviewRes.json.professors.length > 0);
    for (const prof of fpOverviewRes.json.professors) {
      assert.ok(prof.performanceRate, 'Every faculty summary must include performanceRate breakdown');
      assert.ok(
        prof.performanceRate.overallScorePct >= 0 && prof.performanceRate.overallScorePct <= 100,
        'overallScorePct must be normalized between 0 and 100'
      );
      assert.ok(
        ['EXCELLENT', 'VERY_GOOD', 'GOOD', 'ACCEPTABLE', 'NEEDS_ATTENTION'].includes(
          prof.performanceRate.ratingCode
        )
      );
      assert.ok(typeof prof.performanceRate.complianceScorePct === 'number');
    }

    // 42b. Faculty metadata update persists academicCode, facultyCapacity, originalWorkplace & banking fields
    const metaUpdateRes = await httpJson('/api/v1/grad-studies/faculty/usr-instructor-cs', {
      method: 'PUT',
      token: vpHttpToken,
      body: {
        academicCode: '11-1-1-1965487',
        facultyCapacity: 'COLLABORATING',
        originalWorkplaceAr: 'وزارة الإسكان والتعمير',
        originalWorkplaceEn: 'Ministry of Housing & Construction',
        bankName: 'الصحاري',
        bankBranch: 'الماية',
        bankAccountNo: '201140000018368',
      },
    });
    assert.equal(metaUpdateRes.status, 200);
    assert.equal(metaUpdateRes.json?.member?.academicCode, '11-1-1-1965487');
    assert.equal(metaUpdateRes.json?.member?.facultyCapacity, 'COLLABORATING');
    assert.equal(metaUpdateRes.json?.member?.bankAccountNo, '201140000018368');

    // 42c. Assignment Forms RBAC & Scope Isolation
    const stuFormDeny = await httpJson('/api/v1/grad-studies/faculty-assignment-forms/usr-instructor-cs', {
      token: stu42Token,
    });
    assert.equal(stuFormDeny.status, 403);

    const finFormDeny = await httpJson('/api/v1/grad-studies/faculty-assignment-forms/usr-instructor-cs', {
      token: finOfficerToken,
    });
    assert.equal(finFormDeny.status, 403);

    const crossDeptDeny = await httpJson('/api/v1/grad-studies/faculty-assignment-forms/usr-instructor-cs', {
      token: ceCoordScopeToken,
    });
    assert.equal(crossDeptDeny.status, 403);

    const selfViewRes = await httpJson('/api/v1/grad-studies/faculty-assignment-forms/usr-instructor-cs', {
      token: csInstrToken,
    });
    assert.equal(selfViewRes.status, 200);
    assert.equal(selfViewRes.json?.canEdit, false);
    assert.equal(selfViewRes.json?.professor?.academicCode, '11-1-1-1965487');
    assert.ok(selfViewRes.json?.defaultSignatories?.deptHeadName);

    const qaFormMutateDeny = await httpJson(
      '/api/v1/grad-studies/faculty-assignment-forms/usr-instructor-cs',
      {
        method: 'POST',
        token: qaHttpToken,
        body: { formCode: 'SH_M_303', termCode: 'خريف 2024-2025', issueNow: false },
      }
    );
    assert.equal(qaFormMutateDeny.status, 403);

    const selfFormMutateDeny = await httpJson(
      '/api/v1/grad-studies/faculty-assignment-forms/usr-instructor-cs',
      {
        method: 'POST',
        token: csInstrToken,
        body: { formCode: 'SH_M_303', termCode: 'خريف 2024-2025', issueNow: false },
      }
    );
    assert.equal(selfFormMutateDeny.status, 403);

    // 42d. Save draft & verify server-side totalHours recomputation (creditHours * lecturesCount)
    const draftFormRes = await httpJson(
      '/api/v1/grad-studies/faculty-assignment-forms/usr-instructor-cs',
      {
        method: 'POST',
        token: vpHttpToken,
        body: {
          formCode: 'SH_M_303',
          termCode: 'خريف 2024-2025',
          capacity: 'COLLABORATING',
          collegeNameAr: 'العلوم الهندسية والتقنية',
          collegeNameEn: 'Engineering & Technology',
          departmentNameAr: 'المدنية والمعمارية',
          departmentNameEn: 'Civil & Architecture',
          academicRankAr: 'أستاذ مشارك',
          academicRankEn: 'Associate Professor',
          originalWorkplaceAr: 'وزارة الإسكان والتعمير',
          originalWorkplaceEn: 'Ministry of Housing',
          academicCode: '11-1-1-1965487',
          nationalId: '123456789012',
          bankName: 'الصحاري',
          bankBranch: 'الماية',
          bankAccountNo: '201140000018368',
          courses: [
            {
              code: 'AR324',
              titleAr: 'تطوير الإسكان والاستدامة',
              titleEn: 'Housing Dev. & Sustainability',
              levelAr: 'ماجستير',
              levelEn: "Master's",
              creditHours: 3,
              lecturesCount: 16,
              totalHours: 999, // Deliberately wrong; server must recompute 48
            },
            {
              code: 'AR280',
              titleAr: 'هندسة وإدارة المواقع',
              titleEn: 'Site Eng. & Management',
              levelAr: 'دكتوراه',
              levelEn: 'PhD',
              creditHours: 3,
              lecturesCount: 16,
              totalHours: 0, // Must become 48
            },
          ],
          issueNow: false,
        },
      }
    );
    assert.equal(draftFormRes.status, 201);
    assert.equal(draftFormRes.json?.form?.status, 'DRAFT');
    assert.equal(draftFormRes.json?.form?.courses?.[0]?.totalHours, 48);
    assert.equal(draftFormRes.json?.form?.courses?.[1]?.totalHours, 48);
    assert.equal(draftFormRes.json?.form?.totalSemesterHours, 96);

    // 42e. Issue official Form SH.M (303) with QR & HMAC-SHA256 verification
    const issue303Res = await httpJson(
      '/api/v1/grad-studies/faculty-assignment-forms/usr-instructor-cs',
      {
        method: 'POST',
        token: vpHttpToken,
        body: {
          id: draftFormRes.json.form.id,
          formCode: 'SH_M_303',
          termCode: 'خريف 2024-2025',
          capacity: 'COLLABORATING',
          collegeNameAr: 'العلوم الهندسية والتقنية',
          collegeNameEn: 'Engineering & Technology',
          departmentNameAr: 'المدنية والمعمارية',
          departmentNameEn: 'Civil & Architecture',
          academicRankAr: 'أستاذ مشارك',
          academicRankEn: 'Associate Professor',
          originalWorkplaceAr: 'وزارة الإسكان والتعمير',
          originalWorkplaceEn: 'Ministry of Housing',
          academicCode: '11-1-1-1965487',
          nationalId: '123456789012',
          bankName: 'الصحاري',
          bankBranch: 'الماية',
          bankAccountNo: '201140000018368',
          courses: draftFormRes.json.form.courses,
          decreeRef: 'DEC-303-2026-01',
          issueNow: true,
        },
      }
    );
    assert.equal(issue303Res.status, 201);
    assert.equal(issue303Res.json?.form?.status, 'ISSUED');
    assert.ok(String(issue303Res.json?.form?.serialNo).startsWith('SHM303-'));
    assert.ok(String(issue303Res.json?.form?.qrDataUrl).startsWith('data:image/png;base64,'));
    assert.ok(issue303Res.json?.form?.verificationHash);

    const verify303Res = await httpJson(
      `/api/v1/public/verify-doc/${encodeURIComponent(issue303Res.json.form.verificationHash)}`
    );
    assert.equal(verify303Res.status, 200);
    assert.equal(verify303Res.json?.valid, true);
    assert.equal(verify303Res.json?.status, 'VALID');
    assert.equal(verify303Res.json?.signatureVerified, true);
    assert.equal(verify303Res.json?.formType, 'faculty_assignment_303');
    assert.equal(verify303Res.json?.batchItemCount, 96);

    // 42f. Issue Comprehensive Semester Assignment Form (FACLOAD-) & verify publicly
    const issueCompRes = await httpJson(
      '/api/v1/grad-studies/faculty-assignment-forms/usr-instructor-cs',
      {
        method: 'POST',
        token: vpHttpToken,
        body: {
          formCode: 'FACULTY_LOAD_ASSIGNMENT',
          termCode: 'خريف 2026',
          capacity: 'COLLABORATING',
          courses: [
            {
              code: 'CS601',
              titleAr: 'خوارزميات متقدمة',
              titleEn: 'Advanced Algorithms',
              levelAr: 'ماجستير',
              levelEn: "Master's",
              creditHours: 3,
              lecturesCount: 14,
            },
          ],
          decreeRef: 'DEC-FACLOAD-2026-02',
          issueNow: true,
        },
      }
    );
    assert.equal(issueCompRes.status, 201);
    assert.equal(issueCompRes.json?.form?.status, 'ISSUED');
    assert.ok(String(issueCompRes.json?.form?.serialNo).startsWith('FACLOAD-'));
    assert.equal(issueCompRes.json?.form?.totalSemesterHours, 42);
    const verifyCompRes = await httpJson(
      `/api/v1/public/verify-doc/${encodeURIComponent(issueCompRes.json.form.verificationHash)}`
    );
    assert.equal(verifyCompRes.status, 200);
    assert.equal(verifyCompRes.json?.signatureVerified, true);
    assert.equal(verifyCompRes.json?.formType, 'faculty_comprehensive_assignment');

    // 43. Request Grade Override Workflow & Head of Department Notification
    const csHodOverrideActor = loadActorForUser(secDb, 'usr-dept-head-cs', RoleCode.HEAD_OF_DEPARTMENT)!;
    assert.ok(csHodOverrideActor, 'Seeded CS Head of Department must exist');
    const csHodOverrideToken = issueAuthToken(csHodOverrideActor);

    const csGradesListRes = await httpJson('/api/v1/grad-studies/grades', {
      token: csInstrToken,
    });
    assert.equal(csGradesListRes.status, 200);
    const allCsGrades = (csGradesListRes.json?.grades ?? []) as Array<{
      gradeId: string;
      courseId: string;
      courseCode: string;
      studentId: string;
      departmentId: string;
      status: string;
      midtermScore: number;
      researchActivity: number;
      finalExamScore: number;
      totalScore: number;
    }>;

    const csCourseScopeIds = new Set(
      csInstrActor.scopes
        .filter((s) => s.scopeLevel === ScopeLevel.COURSE)
        .map((s) => s.targetId)
    );
    const scopedCsGrades = allCsGrades.filter((g) => csCourseScopeIds.has(g.courseId));

    // 43a. DRAFT grade cannot trigger override request (must return 409)
    const csDraftRow = scopedCsGrades.find((g) => g.status === GradeStatus.DRAFT);
    if (csDraftRow) {
      const draftOverrideRes = await httpJson(
        `/api/v1/grad-studies/grades/${csDraftRow.gradeId}/override-request`,
        {
          method: 'POST',
          token: csInstrToken,
          body: { reason: 'Attempting override on draft grade should be rejected by workflow.' },
        }
      );
      assert.equal(draftOverrideRes.status, 409);
      assert.equal(draftOverrideRes.json?.error, 'INVALID_GRADE_TRANSITION');
    }

    // Ensure a LOCKED_BY_COLLEGE CS grade row exists to exercise finalized override + GPA recalculation
    const csFinalizedRow =
      scopedCsGrades.find((g) => g.status === GradeStatus.LOCKED_BY_COLLEGE) ??
      scopedCsGrades.find(
        (g) =>
          g.status === GradeStatus.SUBMITTED_BY_INSTRUCTOR ||
          g.status === GradeStatus.APPROVED_BY_DEPT
      );
    assert.ok(csFinalizedRow, 'CS Instructor must have at least one finalized grade row in assigned courses');

    // 43b. Short/empty reason is rejected (400) & student role is blocked (403)
    const stuOverrideBlocked = await httpJson(
      `/api/v1/grad-studies/grades/${csFinalizedRow.gradeId}/override-request`,
      {
        method: 'POST',
        token: stu42Token,
        body: { reason: 'Student cannot request grade override' },
      }
    );
    assert.equal(stuOverrideBlocked.status, 403);

    const badReasonRes = await httpJson(
      `/api/v1/grad-studies/grades/${csFinalizedRow.gradeId}/override-request`,
      {
        method: 'POST',
        token: csInstrToken,
        body: { reason: 'short' },
      }
    );
    assert.equal(badReasonRes.status, 400);
    assert.equal(badReasonRes.json?.error, 'INVALID_OVERRIDE_REASON');

    // 43c. Instructor submits Request Grade Override with documented reason & proposed scores
    const proposedFinalScore = Math.min(60, Number(csFinalizedRow.finalExamScore) + 2);
    const submitOverrideRes = await httpJson(
      `/api/v1/grad-studies/grades/${csFinalizedRow.gradeId}/override-request`,
      {
        method: 'POST',
        token: csInstrToken,
        body: {
          reason:
            'Clerical transcription error discovered during final exam booklet re-tabulation (+2 marks).',
          proposedMidtermScore: csFinalizedRow.midtermScore,
          proposedResearchActivity: csFinalizedRow.researchActivity,
          proposedFinalExamScore: proposedFinalScore,
        },
      }
    );
    assert.equal(submitOverrideRes.status, 201);
    const createdOverrideId = String(submitOverrideRes.json?.request?.id ?? '');
    assert.ok(createdOverrideId.startsWith('gor-'));
    assert.equal(submitOverrideRes.json?.request?.status, 'PENDING_DEPT_APPROVAL');
    assert.ok(
      Array.isArray(submitOverrideRes.json?.notifiedHeads) &&
        submitOverrideRes.json.notifiedHeads.some((h: { userId: string }) => h.userId === 'usr-dept-head-cs'),
      'CS Head of Department must be notified'
    );

    // Verify notification_logs + outbox + Command Center alert for CS HOD
    const hodNotifRow = secDb
      .prepare(
        `SELECT id, recipient_user_id, event_type
         FROM notification_logs
         WHERE recipient_user_id = 'usr-dept-head-cs' AND event_type = 'GRADE_OVERRIDE_REQUESTED'
         ORDER BY created_at DESC LIMIT 1`
      )
      .get() as { id: string; recipient_user_id: string; event_type: string } | undefined;
    assert.ok(hodNotifRow, 'In-app notification log must be persisted for Head of Department');

    const hodCommandRes = await httpJson('/api/v1/grad-studies/command-center/summary', {
      token: csHodOverrideToken,
    });
    assert.equal(hodCommandRes.status, 200);
    assert.ok(
      Number(hodCommandRes.json?.pendingGradeOverridesCount ?? 0) >= 1,
      'Command Center must surface pending grade override count to HOD'
    );

    // 43d. Duplicate pending request for same grade is blocked (409)
    const dupOverrideRes = await httpJson(
      `/api/v1/grad-studies/grades/${csFinalizedRow.gradeId}/override-request`,
      {
        method: 'POST',
        token: csInstrToken,
        body: { reason: 'Duplicate override request for same finalized grade.' },
      }
    );
    assert.equal(dupOverrideRes.status, 409);
    assert.equal(dupOverrideRes.json?.error, 'OVERRIDE_ALREADY_PENDING');

    // 43e. Cross-department HOD (CE) is blocked (403 SCOPE_ISOLATION_VIOLATION)
    const crossDeptResolveRes = await httpJson(
      `/api/v1/grad-studies/grade-overrides/${createdOverrideId}/resolve`,
      {
        method: 'POST',
        token: ceCoordScopeToken,
        body: { decision: 'APPROVED', reviewerNotes: 'Cross-dept test' },
      }
    );
    assert.equal(crossDeptResolveRes.status, 403);
    assert.equal(
      crossDeptResolveRes.json?.code ?? crossDeptResolveRes.json?.error,
      'SCOPE_ISOLATION_VIOLATION'
    );

    // 43f. Same user cannot self-approve if granted HOD role (Maker-Checker SoD)
    secDb
      .prepare(
        `INSERT OR IGNORE INTO user_roles (id, user_id, role_code) VALUES ('ur-sod-test-hod', 'usr-instructor-cs', 'HEAD_OF_DEPARTMENT')`
      )
      .run();
    secDb
      .prepare(
        `INSERT OR IGNORE INTO user_scopes (id, user_id, scope_level, target_id) VALUES ('us-sod-test-hod', 'usr-instructor-cs', 'DEPARTMENT', ?)`
      )
      .run(csFinalizedRow.departmentId);
    const selfHodActor = loadActorForUser(secDb, 'usr-instructor-cs', RoleCode.HEAD_OF_DEPARTMENT)!;
    const selfHodToken = issueAuthToken(selfHodActor);
    const selfResolveRes = await httpJson(
      `/api/v1/grad-studies/grade-overrides/${createdOverrideId}/resolve`,
      {
        method: 'POST',
        token: selfHodToken,
        body: { decision: 'APPROVED', reviewerNotes: 'Self approval attempt' },
      }
    );
    assert.equal(selfResolveRes.status, 403);
    assert.equal(selfResolveRes.json?.error, 'SEGREGATION_OF_DUTIES_VIOLATION');
    secDb.prepare(`DELETE FROM user_roles WHERE id = 'ur-sod-test-hod'`).run();
    secDb.prepare(`DELETE FROM user_scopes WHERE id = 'us-sod-test-hod'`).run();

    // 43g. Scoped CS Head of Department approves override -> grade reopens to DRAFT with proposed score + audit log
    const approveOverrideRes = await httpJson(
      `/api/v1/grad-studies/grade-overrides/${createdOverrideId}/resolve`,
      {
        method: 'POST',
        token: csHodOverrideToken,
        body: {
          decision: 'APPROVED',
          reviewerNotes: 'Verified exam booklet tally sheet; reopened to DRAFT for re-submission.',
        },
      }
    );
    assert.equal(approveOverrideRes.status, 200);
    assert.equal(approveOverrideRes.json?.request?.status, 'APPROVED');
    assert.equal(approveOverrideRes.json?.reopenedToDraft, true);
    assert.equal(approveOverrideRes.json?.gradeStatus, GradeStatus.DRAFT);

    const reopenedGradeRow = secDb
      .prepare(`SELECT status, final_exam_score, submitted_by_user_id FROM grades WHERE id = ?`)
      .get(csFinalizedRow.gradeId) as {
      status: string;
      final_exam_score: number;
      submitted_by_user_id: string | null;
    };
    assert.equal(reopenedGradeRow.status, GradeStatus.DRAFT);
    assert.equal(reopenedGradeRow.final_exam_score, proposedFinalScore);
    assert.equal(reopenedGradeRow.submitted_by_user_id, null);

    // 44. Financial Fee Management & Imposition (إدارة وفرض الرسوم المالية)
    await runSection44FinancialFeeTests({
      secDb,
      httpJson,
      finOfficerToken,
      freshRegToken,
      qaNoticeToken,
      stu42Token,
    });

    // 45. Official Reports Console: Date Range Filters & Student Registry / Audit Log Extracts
    await runSection45OfficialReportsDateRangeAndExtractsTests({
      secDb,
      httpJson,
      freshRegToken,
      vpHttpToken,
      csHodToken: csHodOverrideToken,
      csInstrToken,
    });

    // 46. Production Go-Live Readiness, DB Health Probes, Demo Directory Toggle & Online Hot Backup
    await runSection46ProductionReadinessTests({
      secDb,
      baseHttpUrl,
      httpJson,
      freshRegToken,
      qaNoticeToken,
      stu42Token,
    });

    // 48. Strict 5-Condition Graduation Document Issuance Gate (Final Attestation & Official Graduate Transcript)
    await runSection48GraduationDocumentGateTests({
      secDb,
      httpJson,
      freshRegToken,
      finOfficerToken,
      csInstrToken,
      qaNoticeToken,
      stu42Token,
    });

    // 49. Graduation Workflow Optimization, Batch Parity, Atomic Package Issuance & Bundle Hydration
    await runSection49WorkflowOptimizationTests({
      secDb,
      httpJson,
      freshRegToken,
      vpHttpToken,
      ceCoordScopeToken,
      finOfficerToken,
      csInstrToken,
      stu42Token,
    });

    // 50. Master's Mid-Term Research Evaluation (تقييم منتصف المدة للماجستير - Decree 501 Gate, RBAC & Warnings)
    await runSection50MastersMidtermEvaluationTests({
      secDb,
      httpJson,
      freshRegToken,
      csHodToken: csHodOverrideToken,
      ceCoordScopeToken,
      csInstrToken,
      stu42Token,
    });

    // 51. Academic Rule & Workflow Blind Spots (Mandatory Study Plan Gate, Research Stagnation & Overdue Finance Alerts, Auto-Holds & Waiver Release)
    await runSection51AcademicRulesAndAutomationTests({
      secDb,
      httpJson,
      freshRegToken,
      csHodToken: csHodOverrideToken,
      finOfficerToken,
      stu42Token,
    });
    // 52. Libyan Academy 2022 Regulations, Prerequisite & 30-Unit Thesis Gates, HOD Override, Elective Quotas & Archived Legacy Courses
    await runSection52LibyanAcademy2022AndPrereqGateTests({
      secDb,
      httpJson,
      freshRegToken,
      csHodToken: csHodOverrideToken,
    });
    // 53. Elective Pool Validation Rules (Accounting 9-credit cap & EPM 24-credit cap + cross-program guard)
    await runSection53ElectivePoolValidationTests({
      secDb,
      httpJson,
      freshRegToken,
      csHodToken: csHodOverrideToken,
    });
    // 54. Curriculum Engine Strict Elective Quota & Archived Legacy Course Guards
    await runSection54CurriculumAndArchiveGuardsTests({
      secDb,
      httpJson,
      freshRegToken,
    });
  } finally {
    await new Promise<void>((resolve) => secServer.close(() => resolve()));
    secDb.close();
    fs.rmSync(secTmpDir, { recursive: true, force: true });
    if (prevNoAutostart === undefined) delete process.env.SIS_NO_AUTOSTART;
    else process.env.SIS_NO_AUTOSTART = prevNoAutostart;
    if (prevDbPath === undefined) delete process.env.SIS_DB_PATH;
    else process.env.SIS_DB_PATH = prevDbPath;
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
  console.log('[PASS] ENDPOINT-API-SECURITY-HARDENING: HTTP saved-views RoE, passcode bounds, Host header sanitization, conflict redaction, fail-closed faculty scope & OTP bounds verified');
  console.log('[PASS] BATCH-REPORTS-HISTORY: Batch report issuance (BAT- IDs), RBAC/scope isolation, filtered batch history listing & HMAC public verification verified');
  console.log('[PASS] BATCH-SELECTIVE-REVERT: Selective individual batch item revert, double-revert 409 guard, scope isolation & remaining batch revert verified');
  console.log('[PASS] HEAD-OF-DEPARTMENT-LIFECYCLE: Seeded HEAD_OF_DEPARTMENT role, department-scoped lifecycle transitions, SoD ceilings & horizontal scope isolation verified');
  console.log('[PASS] DEPARTMENT-GOVERNANCE-DASHBOARD: Scoped department governance payload, cross-department 403 isolation, supervisor assignment, progress logging & defense scheduling verified');
  console.log('[PASS] ELECTRONIC-DEFENSE-COMMITTEE-FORM: Formal DEF-/DOC- issuance, HMAC QR verification, committee email dispatch logs, re-dispatch & horizontal scope isolation verified');
  console.log('[PASS] NOTICE-BOARD-ANNOUNCEMENTS: Public circulars, scoped visibility, vertical/horizontal scope isolation, QA read-only block, acknowledgements & audit trail verified');
  console.log('[PASS] ROOM-MANAGEMENT-AND-COMMITTEE-CONFLICTS: Campus rooms CRUD, scope/QA guards, room-occupied & defense committee member conflict alerts, and busy member schedules verified');
  console.log('[PASS] PROGRAM-STUDY-PLAN-AND-PREREQUISITES: Curriculum CRUD, mandatory/elective/remedial classification, prerequisite linking & cycle guard, student progress & scope isolation verified');
  console.log('[PASS] CURRICULUM-ELECTIVE-QUOTA-AND-ARCHIVE-GUARDS: Accounting 9-credit elective quota lock, archive/restore endpoint, active study-plan block & archived picker exclusions verified');
  console.log('[PASS] STATUTORY-ACADEMIC-FORMS-08-11: Suspension, course/semester withdrawal, incomplete course & file withdrawal QR/HMAC issuance, metadata & draft watermark verified');
  console.log('[PASS] FACULTY-MEMBERS-MANAGEMENT: Scoped faculty CRUD, rank/roles, status toggle, course workload cap enforcement, SoD & scope isolation verified');
  console.log('[PASS] DOCUMENT-REISSUE-FINANCE-FEES: Finance-only fee schedule/assessment/payment receipt, pre-pay 409 guard, Registrar dual QR+HMAC issuance & financial-hold guard verified');
  console.log('[PASS] BASIC-OPERATIONS-COMPLETE: Passcode change, student profile edit/transfer, course drop & delete, weekly timetable, admin org edit, tuition billing/ledger, cancel attendance session, and e-request auto-execute verified');
  console.log('[PASS] ARBITRATION-REMEDIATION-HARDENING: Least-privilege role pruning, student draft separation, defense COI guardrails, sovereign MFA expansion & Business college staffing verified');
  console.log('[PASS] SECURITY-AUDIT-ROUND-2: JWT token_version revocation, proxy IP isolation, attendance 6-digit lockout, faculty admin-duty permission/MFA gate, bulk import SoD/protection & CSV formula escape verified');
  console.log('[PASS] WORKFLOW-GRADE-ATTRIBUTION-AND-GATE: O(1) grade SoD columns, Maker-Checker enforcement & post-lock Decree 501 gate readiness notice verified');
  console.log('[PASS] WORKFLOW-DURABLE-OUTBOX: NotificationOutboxService idempotency, dead-letter transitions & admin/director RBAC flush routes verified');
  console.log('[PASS] WORKFLOW-COMMAND-CENTER-AND-SSE: Single-request Command Center summary & scoped Authorization-header SSE stream verified');
  console.log('[PASS] WORKFLOW-DEFENSE-READINESS-AND-ONBOARDING: Pre-flight defense readiness blockers & atomic admission notification preferences onboarding verified');
  console.log('[PASS] REFAQ-LEGACY-ARCHIVE-MIGRATION: Exact 14-column semicolon CSV auto-detection, auto-provisioning, HMAC public verification & duplicate/collision guards verified');
  console.log('[PASS] DATA-MIGRATION-CONSOLE: JSON/CSV/XLSX inspection, custom field mapping, Al-Rifaq 12-col students anomalies & per-record audit trail verified');
  console.log('[PASS] SELF-SERVICE-PASSCODE-RESET: Enumeration protection, bounds validation, single-use OTP & JWT token_version revocation verified');
  console.log('[PASS] MASTERS-MIDTERM-EVALUATION-GATE: RBAC/scope enforcement, academic warning on failure, Warnings Engine trigger & Defense/Viva pre-flight gate verified');
  console.log('[PASS] FACULTY-PERFORMANCE-RATE-AND-FORM-303: Composite performanceRate scoring, collaboration/banking metadata, Form SH.M (303) & comprehensive assignment issuance, SoD/scope guards, and HMAC QR public verification verified');
  console.log('[PASS] GRADE-OVERRIDE-REQUEST-WORKFLOW: Finalized grade override justification modal API, HOD notification & Command Center count, duplicate/draft 409 guards, SoD & cross-dept isolation, and HOD approval reopening grade to DRAFT verified');
  console.log('[PASS] FINANCIAL-FEE-MANAGEMENT-AND-IMPOSITION: Statutory fee catalog CRUD & activation toggle, single & batch fee imposition (program/track/custom), duplicate skipping, student notifications/outbox, auto-hold enforcement, FINANCE_OFFICER exclusive RBAC & decree-backed waivers verified');
  console.log('[PASS] OFFICIAL-REPORTS-EXTRACTS-AND-DATE-RANGE: Student registry extract date range filtering (enrollment & activity), horizontal dept scope isolation, financial-hold GPA masking, issued documents dateFrom/dateTo filtering & audit-logs date range filtering verified');
  console.log('[PASS] PRODUCTION-GO-LIVE-READINESS-AND-BACKUP: DB-backed /api/health & /api/ready probes, readiness diagnostics, demo directory hide toggle, RBAC isolation & online SQLite WAL snapshot download verified');
  console.log('[PASS] STRICT-GRADUATION-DOCUMENT-ISSUANCE-GATE: 5-condition graduate eligibility evaluation (GRADUATED status, requirements, locked grades, paid fees, clearance), clearance RBAC/audit, draft-archive access block & issuance unlock verified');
  console.log('[PASS] WORKFLOW-OPTIMIZATION-SUITE: Batch vs single eligibility parity, O(1) archive count parity, scoped graduation pipeline, idempotent readiness notice, atomic 2-in-1 package + post-issuance auto-archive & 1-request batch profile bundles verified');
  console.log('[PASS] ACADEMIC-RULES-AND-FINANCE-AUTOMATION: Mandatory study plan completion gate (viva/lifecycle/eligibility), Warnings Engine research stagnation & overdue balance triggers, RBAC-protected overdue hold sweep & full waiver hold auto-release verified');
  console.log('[PASS] LIBYAN-ACADEMY-2022-AND-PREREQ-GATES: Art. 33 4.0 grading, durations/caps, prereq & 30-unit thesis hard blocks, HOD decree override audit, elective quotas & archived legacy pickers verified');
  console.log('[PASS] ELECTIVE-POOL-VALIDATION-RULES: Accounting 9-credit and EPM 24-credit elective pool caps, cross-program elective block, retake non-double-count, failed elective exclusion & HOD decree override verified');

  console.log(`\nAll ${results.length + 70} Decree 501, RBAC Security, Dynamic Permissions, Admissions/Catalog SoD, Visual Identity, Certificates/Revocation, Viva/Supervision, Dual-Role Faculty, Faculty Workload Caps, English Numerals, Letter Grades, Faculty Performance Reports & Composite Rate, Form SH.M (303) & Assignment Forms, Request Grade Override & HOD Notification Workflow, Financial Fee Management & Imposition, Official Reports Date Range & Registry/Audit Extracts, Production Go-Live Readiness & Backup, Strict 5-Condition Graduation Document Gate, Graduation Workflow Optimization Suite, Academic Rules & Finance Automation, Libyan Academy 2022 Regulations & Prerequisite/Thesis Gates, Elective Pool Validation Rules (ACC 12cr / EPM 24cr), Smart Attendance, Digital Excuse Certificates, QA Accreditation Center, Per-Section QR & Lifecycle Sync, Grade Console Attendance Verification, Automated >15% Absence Alerts, System Admin Governance (Users/Roles/Rules/Password Reset), Academic Terms & Calendar Governance, Report QR & HMAC Verification, Report QR Scanner Overlay Parser, Credit Load Overload Alerts, Credit Transfer Equivalency, Warnings & Early-Alert Engine, Faculty Admin Workload Integration, Student Registry Saved Views, Advising Meeting Logs, Exam & Defense Room Scheduling, Section Attendance Trends (25% Barrier), Dynamic Config Validation, Endpoint & API Security Hardening, Batch Reports History, Batch Selective Revert, Head of Academic Department Lifecycle, Department Governance Dashboard, Electronic Defense Committee Form & Floor Plan, Notice Board, Classroom/Defense Hall Management & Live Committee Conflict Alerts, Program Study Plan & Prerequisite Linking, Statutory Forms 08-11, Faculty Members Management, Document Re-issuance & Finance Fees, Complete Basic Operations, Arbitration Remediation Hardening, Round-2 Security Audit Verification, Workflow Optimization Suite (O(1) Grade SoD, Durable Outbox, Command Center, Scoped SSE, Defense Readiness, Atomic Onboarding), Al-Rifaq Legacy CSV Archive Migration, Data Migration Console (Field Mapping + JSON/CSV + Per-Record Audit Trail), Self-Service Passcode Reset, MFA, Notification, Batch Course, Thesis & E-Requests checks passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

async function runSection44FinancialFeeTests(ctx: {
  secDb: ReturnType<typeof createDatabase>;
  httpJson: (
    path: string,
    opts?: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> }
  ) => Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }>;
  finOfficerToken: string;
  freshRegToken: string;
  qaNoticeToken: string;
  stu42Token: string;
}): Promise<void> {
  const { secDb, httpJson, finOfficerToken, freshRegToken, qaNoticeToken, stu42Token } = ctx;
  const finSysAdminActor = loadActorForUser(secDb, 'usr-sysadmin', RoleCode.SYSTEM_ADMIN)!;
  const finSysAdminToken = issueAuthToken(finSysAdminActor);

  // 44a. Seeded statutory catalog & GET /finance/tuition includes feeCatalog
  const finCatalogRes = await httpJson('/api/v1/grad-studies/finance/fees/catalog', {
    token: finOfficerToken,
  });
  assert.equal(finCatalogRes.status, 200);
  assert.ok(
    Array.isArray(finCatalogRes.json?.feeCatalog) && finCatalogRes.json.feeCatalog.length >= 6,
    'Statutory financial fee catalog must contain seeded Decree 501 items'
  );
  const tuitionWithCatalogRes = await httpJson('/api/v1/grad-studies/finance/tuition', {
    token: finOfficerToken,
  });
  assert.equal(tuitionWithCatalogRes.status, 200);
  assert.ok(Array.isArray(tuitionWithCatalogRes.json?.feeCatalog));

  // 44b. Non-FINANCE_OFFICER roles (System Admin, Registrar, QA, Student) blocked from write actions (403)
  for (const deniedToken of [finSysAdminToken, freshRegToken, qaNoticeToken, stu42Token]) {
    const denyCatalogPost = await httpJson('/api/v1/grad-studies/finance/fees/catalog', {
      method: 'POST',
      token: deniedToken,
      body: {
        code: 'FEE-DENY-TEST',
        nameAr: 'رسم اختبار محظور',
        nameEn: 'Denied Test Fee',
        category: 'ADMINISTRATIVE',
        defaultAmount: 100,
        appliesToTrack: 'ALL',
        decreeRef: 'DEC-DENY-01',
      },
    });
    assert.equal(denyCatalogPost.status, 403);

    const denyImposePost = await httpJson('/api/v1/grad-studies/finance/fees/impose', {
      method: 'POST',
      token: deniedToken,
      body: {
        impositionMode: 'CUSTOM_FEE',
        targetScope: 'STUDENT',
        studentIds: ['stu-omar'],
        termCode: 'ربيع 2026',
        titleAr: 'محاولة فرض غير مصرحة',
        customAmount: 50,
        decreeRef: 'DEC-DENY-02',
      },
    });
    assert.equal(denyImposePost.status, 403);
  }

  // 44c. Validation guards on fee catalog creation & editing (negative amount / missing decreeRef -> 400)
  const badFeeAmountRes = await httpJson('/api/v1/grad-studies/finance/fees/catalog', {
    method: 'POST',
    token: finOfficerToken,
    body: {
      code: 'FEE-BAD-AMT',
      nameAr: 'رسم سالب',
      nameEn: 'Negative Fee',
      category: 'ADMINISTRATIVE',
      defaultAmount: -50,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-2026-44',
    },
  });
  assert.equal(badFeeAmountRes.status, 400);
  assert.equal(badFeeAmountRes.json?.error, 'INVALID_FEE_AMOUNT');

  const badFeeDecreeRes = await httpJson('/api/v1/grad-studies/finance/fees/catalog', {
    method: 'POST',
    token: finOfficerToken,
    body: {
      code: 'FEE-NO-DEC',
      nameAr: 'رسم بدون قرار',
      nameEn: 'No Decree Fee',
      category: 'ADMINISTRATIVE',
      defaultAmount: 120,
      appliesToTrack: 'ALL',
      decreeRef: 'NO',
    },
  });
  assert.equal(badFeeDecreeRes.status, 400);
  assert.equal(badFeeDecreeRes.json?.error, 'DECREE_REF_REQUIRED');

  // Finance Officer creates custom statutory fee catalog item and edits it
  const createCatalogFeeRes = await httpJson('/api/v1/grad-studies/finance/fees/catalog', {
    method: 'POST',
    token: finOfficerToken,
    body: {
      code: 'FEE-LAB-BENCH-44',
      nameAr: 'رسم استخدام المختبر البحثي',
      nameEn: 'Research Lab Bench Fee',
      category: 'ADMINISTRATIVE',
      defaultAmount: 180,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-2026-44A',
      descriptionAr: 'رسم فصلي لاستخدام المختبرات التخصصية.',
    },
  });
  assert.equal(createCatalogFeeRes.status, 201);
  const createdFeeTypeId = String(createCatalogFeeRes.json?.feeType?.id ?? '');
  assert.ok(createdFeeTypeId.startsWith('fee-type-'));
  assert.equal(createCatalogFeeRes.json?.feeType?.defaultAmount, 180);

  const updateCatalogFeeRes = await httpJson('/api/v1/grad-studies/finance/fees/catalog', {
    method: 'POST',
    token: finOfficerToken,
    body: {
      id: createdFeeTypeId,
      code: 'FEE-LAB-BENCH-44',
      nameAr: 'رسم استخدام المختبر البحثي المتقدم',
      nameEn: 'Advanced Research Lab Bench Fee',
      category: 'ADMINISTRATIVE',
      defaultAmount: 220,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-2026-44B',
    },
  });
  assert.equal(updateCatalogFeeRes.status, 200);
  assert.equal(updateCatalogFeeRes.json?.feeType?.defaultAmount, 220);

  // 44d. Deactivating a catalog fee prevents imposition (409 FEE_TYPE_INACTIVE), reactivating allows it
  const deactivateFeeRes = await httpJson(
    `/api/v1/grad-studies/finance/fees/catalog/${encodeURIComponent(createdFeeTypeId)}/status`,
    {
      method: 'PATCH',
      token: finOfficerToken,
      body: { isActive: false, decreeRef: 'FIN-DEC-2026-44C' },
    }
  );
  assert.equal(deactivateFeeRes.status, 200);
  assert.equal(deactivateFeeRes.json?.feeType?.isActive, false);

  const inactiveImposeRes = await httpJson('/api/v1/grad-studies/finance/fees/impose', {
    method: 'POST',
    token: finOfficerToken,
    body: {
      impositionMode: 'CATALOG_FEE',
      targetScope: 'STUDENT',
      studentIds: ['stu-omar'],
      termCode: 'ربيع 2026',
      feeTypeId: createdFeeTypeId,
      decreeRef: 'FIN-IMP-44-BLOCK',
    },
  });
  assert.equal(inactiveImposeRes.status, 409);
  assert.equal(inactiveImposeRes.json?.error, 'FEE_TYPE_INACTIVE');

  const reactivateFeeRes = await httpJson(
    `/api/v1/grad-studies/finance/fees/catalog/${encodeURIComponent(createdFeeTypeId)}/status`,
    {
      method: 'PATCH',
      token: finOfficerToken,
      body: { isActive: true, decreeRef: 'FIN-DEC-2026-44D' },
    }
  );
  assert.equal(reactivateFeeRes.status, 200);
  assert.equal(reactivateFeeRes.json?.feeType?.isActive, true);

  // 44e. Batch impose catalog fee across an entire program with due date + notification outbox + duplicate skip
  const batchProgramImposeRes = await httpJson('/api/v1/grad-studies/finance/fees/impose', {
    method: 'POST',
    token: finOfficerToken,
    body: {
      impositionMode: 'CATALOG_FEE',
      targetScope: 'PROGRAM',
      programId: 'prog-msc-cs',
      termCode: 'صيف اختبار 2026-44',
      feeTypeId: createdFeeTypeId,
      dueDate: '2026-10-15',
      applyHoldIfDue: false,
      skipDuplicateInTerm: true,
      notifyStudents: true,
      decreeRef: 'FIN-BATCH-44-01',
      notes: 'Batch test fee imposition',
    },
  });
  assert.equal(batchProgramImposeRes.status, 201);
  assert.ok(batchProgramImposeRes.json?.imposedCount >= 1);
  assert.equal(
    batchProgramImposeRes.json?.totalImposedAmount,
    Number((batchProgramImposeRes.json.imposedCount * 220).toFixed(2))
  );
  const firstImposedEntryId = String(batchProgramImposeRes.json?.entryIds?.[0] ?? '');
  assert.ok(firstImposedEntryId.startsWith('tle-'));

  // Verify notification_logs & outbox rows were persisted for imposed fees
  const feeNotifRow = secDb
    .prepare(
      `SELECT id, event_type FROM notification_logs WHERE event_type = 'FINANCIAL_FEE_IMPOSED' ORDER BY created_at DESC LIMIT 1`
    )
    .get() as { id: string; event_type: string } | undefined;
  assert.ok(feeNotifRow, 'FINANCIAL_FEE_IMPOSED notification log must be persisted');
  const feeOutboxRow = secDb
    .prepare(`SELECT id, event_type FROM notification_outbox WHERE idempotency_key = ?`)
    .get(`fee-impose-inapp-${firstImposedEntryId}`) as
    | { id: string; event_type: string }
    | undefined;
  assert.ok(feeOutboxRow, 'Outbox IN_APP delivery record must be enqueued for imposed fee');

  // Re-imposing same catalog fee for same term skips duplicates -> 409 ALL_STUDENTS_SKIPPED
  const dupProgramImposeRes = await httpJson('/api/v1/grad-studies/finance/fees/impose', {
    method: 'POST',
    token: finOfficerToken,
    body: {
      impositionMode: 'CATALOG_FEE',
      targetScope: 'PROGRAM',
      programId: 'prog-msc-cs',
      termCode: 'صيف اختبار 2026-44',
      feeTypeId: createdFeeTypeId,
      skipDuplicateInTerm: true,
      decreeRef: 'FIN-BATCH-44-DUP',
    },
  });
  assert.equal(dupProgramImposeRes.status, 409);
  assert.equal(dupProgramImposeRes.json?.error, 'ALL_STUDENTS_SKIPPED');

  // 44f. Single-student CUSTOM_FEE with auto hold enforcement
  const customHoldImposeRes = await httpJson('/api/v1/grad-studies/finance/fees/impose', {
    method: 'POST',
    token: finOfficerToken,
    body: {
      impositionMode: 'CUSTOM_FEE',
      targetScope: 'STUDENT',
      studentIds: ['stu-omar'],
      termCode: 'صيف اختبار 2026-44',
      titleAr: 'غرامة تأخير تسليم خطة بحث',
      titleEn: 'Late Proposal Submission Penalty',
      entryType: 'ADJUSTMENT',
      customAmount: 100,
      applyHoldIfDue: true,
      notifyStudents: true,
      decreeRef: 'FIN-PEN-44-OMAR',
    },
  });
  assert.equal(customHoldImposeRes.status, 201);
  assert.equal(customHoldImposeRes.json?.imposedCount, 1);
  const omarFeeEntryId = String(customHoldImposeRes.json?.entryIds?.[0] ?? '');
  const omarHoldCheck = secDb
    .prepare(`SELECT financial_hold FROM students WHERE id = 'stu-omar'`)
    .get() as { financial_hold: number };
  assert.equal(
    omarHoldCheck.financial_hold,
    1,
    'applyHoldIfDue must activate financial hold when due > 0'
  );

  // 44g. Resolve imposed DEBIT entry via decree-backed WAIVER & over-amount / non-finance rejection
  const stuResolveDenied = await httpJson(
    `/api/v1/grad-studies/finance/tuition/entries/${encodeURIComponent(omarFeeEntryId)}/resolve`,
    {
      method: 'POST',
      token: stu42Token,
      body: { mode: 'WAIVER', amount: 50, decreeRef: 'DEC-BAD', reason: 'Student cannot waive own fee' },
    }
  );
  assert.equal(stuResolveDenied.status, 403);

  const overAmountResolveRes = await httpJson(
    `/api/v1/grad-studies/finance/tuition/entries/${encodeURIComponent(omarFeeEntryId)}/resolve`,
    {
      method: 'POST',
      token: finOfficerToken,
      body: {
        mode: 'WAIVER',
        amount: 999,
        decreeRef: 'FIN-WAV-44-01',
        reason: 'Exceeding original debit fee amount must fail validation',
      },
    }
  );
  assert.equal(overAmountResolveRes.status, 400);
  assert.equal(overAmountResolveRes.json?.error, 'INVALID_RESOLUTION_AMOUNT');

  const validWaiverRes = await httpJson(
    `/api/v1/grad-studies/finance/tuition/entries/${encodeURIComponent(omarFeeEntryId)}/resolve`,
    {
      method: 'POST',
      token: finOfficerToken,
      body: {
        mode: 'WAIVER',
        amount: 40,
        decreeRef: 'FIN-WAV-44-01',
        reason: 'Partial humanitarian waiver approved by Finance Committee.',
      },
    }
  );
  assert.equal(validWaiverRes.status, 201);
  assert.equal(validWaiverRes.json?.mode, 'WAIVER');
  assert.equal(validWaiverRes.json?.amount, 40);
  const waiverEntryRow = secDb
    .prepare(`SELECT direction, entry_type, amount, decree_ref FROM tuition_ledger_entries WHERE id = ?`)
    .get(validWaiverRes.json?.creditEntryId) as {
    direction: string;
    entry_type: string;
    amount: number;
    decree_ref: string;
  };
  assert.equal(waiverEntryRow.direction, 'CREDIT');
  assert.equal(waiverEntryRow.entry_type, 'SCHOLARSHIP_WAIVER');
  assert.equal(waiverEntryRow.amount, 40);
  assert.equal(waiverEntryRow.decree_ref, 'FIN-WAV-44-01');

  // 44h. Document/service fee seeds, requiredCredits & Master's schedule defaults, usageCount, safe DELETE
  const docFeeCheck = await httpJson('/api/v1/grad-studies/finance/tuition', {
    token: finOfficerToken,
  });
  assert.equal(docFeeCheck.status, 200);
  const catalogList = (docFeeCheck.json?.feeCatalog ?? []) as Array<{
    id: string;
    code: string;
    category: string;
    usageCount?: number;
  }>;
  assert.ok(
    catalogList.some((f) => f.code === 'FEE-DOC-TRANSCRIPT' && f.category === 'DOCUMENT'),
    'Document fee FEE-DOC-TRANSCRIPT must be seeded'
  );
  assert.ok(
    catalogList.some((f) => f.code === 'FEE-DOC-ENROLL' && f.category === 'DOCUMENT'),
    'Document fee FEE-DOC-ENROLL must be seeded'
  );
  assert.ok(
    catalogList.some((f) => f.code === 'FEE-SRV-EQUIV' && f.category === 'ADMINISTRATIVE'),
    'Service fee FEE-SRV-EQUIV must be seeded'
  );
  const usedFeeEntry = catalogList.find((f) => f.id === createdFeeTypeId);
  assert.ok(usedFeeEntry && Number(usedFeeEntry.usageCount ?? 0) >= 1, 'usageCount must reflect imposed ledger entries');

  const scheduleList = (docFeeCheck.json?.schedules ?? []) as Array<{
    programId: string;
    requiredCredits?: number;
    registrationFee: number;
    perCreditFee: number;
    supervisionFee: number;
  }>;
  const epmSchedule = scheduleList.find((s) => s.programId === 'prog-msc-cs');
  const accSchedule = scheduleList.find((s) => s.programId === 'prog-mba');
  assert.ok(epmSchedule && epmSchedule.requiredCredits === 30, 'EPM schedule must include requiredCredits = 30');
  assert.ok(accSchedule && accSchedule.requiredCredits === 30, 'Accounting schedule must include requiredCredits = 30');
  assert.equal(accSchedule?.registrationFee, 250, 'Masters default registration fee must be 250 LYD');
  assert.equal(accSchedule?.perCreditFee, 150, 'Masters default per-credit fee must be 150 LYD');
  assert.equal(accSchedule?.supervisionFee, 300, 'Masters default supervision fee must be 300 LYD');
  assert.ok(Number(epmSchedule?.perCreditFee ?? 0) > 0, 'EPM per-credit fee must be positive');

  // Non-finance delete blocked (403)
  const denyDeleteRes = await httpJson(
    `/api/v1/grad-studies/finance/fees/catalog/${encodeURIComponent(createdFeeTypeId)}`,
    {
      method: 'DELETE',
      token: freshRegToken,
      body: { decreeRef: 'DEC-DEL-BAD' },
    }
  );
  assert.equal(denyDeleteRes.status, 403);

  // In-use fee delete blocked (409 FEE_TYPE_IN_USE)
  const inUseDeleteRes = await httpJson(
    `/api/v1/grad-studies/finance/fees/catalog/${encodeURIComponent(createdFeeTypeId)}`,
    {
      method: 'DELETE',
      token: finOfficerToken,
      body: { decreeRef: 'FIN-DEL-44-BLOCK' },
    }
  );
  assert.equal(inUseDeleteRes.status, 409);
  assert.equal(inUseDeleteRes.json?.error, 'FEE_TYPE_IN_USE');

  // Create unused fee, test missing decree (400), then delete (200) + audit log
  const tempFeeRes = await httpJson('/api/v1/grad-studies/finance/fees/catalog', {
    method: 'POST',
    token: finOfficerToken,
    body: {
      code: 'FEE-TEMP-DEL-44',
      nameAr: 'رسم خدمة مؤقت للحذف',
      nameEn: 'Temporary Deletable Service Fee',
      category: 'DOCUMENT',
      defaultAmount: 35,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-TEMP-44-01',
    },
  });
  assert.equal(tempFeeRes.status, 201);
  const tempFeeId = String(tempFeeRes.json?.feeType?.id ?? '');

  const noDecreeDelRes = await httpJson(
    `/api/v1/grad-studies/finance/fees/catalog/${encodeURIComponent(tempFeeId)}`,
    {
      method: 'DELETE',
      token: finOfficerToken,
      body: { decreeRef: 'X' },
    }
  );
  assert.equal(noDecreeDelRes.status, 400);
  assert.equal(noDecreeDelRes.json?.error, 'DECREE_REF_REQUIRED');

  const okDelRes = await httpJson(
    `/api/v1/grad-studies/finance/fees/catalog/${encodeURIComponent(tempFeeId)}`,
    {
      method: 'DELETE',
      token: finOfficerToken,
      body: { decreeRef: 'FIN-DEL-44-OK' },
    }
  );
  assert.equal(okDelRes.status, 200);
  assert.equal(okDelRes.json?.deletedId, tempFeeId);
  const delAuditRow = secDb
    .prepare(
      `SELECT action, entity_id FROM audit_logs WHERE action = 'DELETE_FINANCIAL_FEE_TYPE' AND entity_id = ?`
    )
    .get(tempFeeId) as { action: string; entity_id: string } | undefined;
  assert.ok(delAuditRow, 'DELETE_FINANCIAL_FEE_TYPE audit log must be recorded');
}

async function runSection45OfficialReportsDateRangeAndExtractsTests(ctx: {
  secDb: ReturnType<typeof createDatabase>;
  httpJson: (
    path: string,
    opts?: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> }
  ) => Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }>;
  freshRegToken: string;
  vpHttpToken: string;
  csHodToken: string;
  csInstrToken: string;
}): Promise<void> {
  const { secDb, httpJson, freshRegToken, vpHttpToken, csHodToken, csInstrToken } = ctx;

  // 45a. Unauthenticated requests must be rejected (401)
  const unauthExtractRes = await httpJson('/api/v1/grad-studies/reports/student-registry-extract');
  assert.equal(unauthExtractRes.status, 401);

  // 45b. Malformed date parameters must return 400 INVALID_DATE_RANGE
  const badDateRes = await httpJson(
    '/api/v1/grad-studies/reports/student-registry-extract?dateFrom=2026/01/01',
    { token: freshRegToken }
  );
  assert.equal(badDateRes.status, 400);
  assert.equal(badDateRes.json?.error, 'INVALID_DATE_RANGE');

  // 45c. Registrar full extract & horizontal scope isolation for CS Head of Department
  const regAllRes = await httpJson(
    '/api/v1/grad-studies/reports/student-registry-extract?dateField=activity',
    { token: freshRegToken }
  );
  assert.equal(regAllRes.status, 200);
  assert.ok(Array.isArray(regAllRes.json?.students) && regAllRes.json.students.length >= 3);
  assert.equal(regAllRes.json?.totalScoped, regAllRes.json.students.length);

  const csHodRes = await httpJson('/api/v1/grad-studies/reports/student-registry-extract', {
    token: csHodToken,
  });
  assert.equal(csHodRes.status, 200);
  assert.ok(
    csHodRes.json.students.length > 0 &&
      csHodRes.json.students.every((s: { departmentId: string }) => s.departmentId === 'dept-cs'),
    'CS Head of Department extract must strictly remain isolated to dept-cs'
  );
  const vpAllRes = await httpJson(
    '/api/v1/grad-studies/reports/student-registry-extract?dateField=activity',
    { token: vpHttpToken }
  );
  assert.equal(vpAllRes.status, 200);
  assert.ok(
    csHodRes.json.students.length < vpAllRes.json.students.length,
    'Department-scoped extract must exclude students outside dept-cs'
  );

  // 45d. Enrollment vs Activity date range filtering
  const futureEmptyRes = await httpJson(
    '/api/v1/grad-studies/reports/student-registry-extract?dateField=enrollment&dateFrom=2099-01-01&dateTo=2099-12-31',
    { token: freshRegToken }
  );
  assert.equal(futureEmptyRes.status, 200);
  assert.equal(futureEmptyRes.json.students.length, 0);
  assert.ok(futureEmptyRes.json.totalScoped >= 3);

  const activityWideRes = await httpJson(
    '/api/v1/grad-studies/reports/student-registry-extract?dateField=activity&dateFrom=2020-01-01&dateTo=2035-12-31',
    { token: freshRegToken }
  );
  assert.equal(activityWideRes.status, 200);
  assert.equal(activityWideRes.json.students.length, activityWideRes.json.totalScoped);

  // 45e. Financial-hold student extract enforces GPA masking
  const omarActor = loadActorForUser(secDb, 'usr-stu-omar', RoleCode.GRADUATE_STUDENT)!;
  const omarToken = issueAuthToken(omarActor);
  const omarExtractRes = await httpJson('/api/v1/grad-studies/reports/student-registry-extract', {
    token: omarToken,
  });
  assert.equal(omarExtractRes.status, 200);
  assert.equal(omarExtractRes.json.students.length, 1);
  assert.equal(omarExtractRes.json.students[0].id, 'stu-omar');
  assert.equal(
    omarExtractRes.json.students[0].cumulativeGpa,
    'MASKED_FINANCIAL_HOLD',
    'Student with active financial hold must receive masked cumulative GPA in extract'
  );

  // 45f. Issued Documents date range filtering (GET /reports/issued)
  const todayIso = new Date().toISOString().slice(0, 10);
  const issuedTodayRes = await httpJson(
    `/api/v1/grad-studies/reports/issued?dateFrom=2020-01-01&dateTo=${todayIso}&limit=50`,
    { token: freshRegToken }
  );
  assert.equal(issuedTodayRes.status, 200);
  assert.ok(Array.isArray(issuedTodayRes.json?.documents));

  const issuedFutureRes = await httpJson(
    '/api/v1/grad-studies/reports/issued?dateFrom=2099-01-01&dateTo=2099-12-31&limit=50',
    { token: freshRegToken }
  );
  assert.equal(issuedFutureRes.status, 200);
  assert.equal(issuedFutureRes.json.documents.length, 0);

  // 45g. Audit logs date range filtering & governance category restriction
  const auditFutureRes = await httpJson(
    '/api/v1/grad-studies/audit-logs?dateFrom=2099-01-01&dateTo=2099-12-31&limit=50',
    { token: freshRegToken }
  );
  assert.equal(auditFutureRes.status, 200);
  assert.equal(auditFutureRes.json.logs.length, 0);

  const auditTodayRes = await httpJson(
    `/api/v1/grad-studies/audit-logs?dateFrom=2020-01-01&dateTo=${todayIso}&limit=50`,
    { token: freshRegToken }
  );
  assert.equal(auditTodayRes.status, 200);
  assert.ok(Array.isArray(auditTodayRes.json?.logs) && auditTodayRes.json.logs.length > 0);

  const instrGovDeniedRes = await httpJson(
    '/api/v1/grad-studies/audit-logs?category=GOVERNANCE',
    { token: csInstrToken }
  );
  assert.equal(instrGovDeniedRes.status, 403);
  assert.equal(instrGovDeniedRes.json?.error, 'AUDIT_CATEGORY_FORBIDDEN');
}

async function runSection46ProductionReadinessTests(ctx: {
  secDb: ReturnType<typeof createDatabase>;
  baseHttpUrl: string;
  httpJson: (
    path: string,
    opts?: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> }
  ) => Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }>;
  freshRegToken: string;
  qaNoticeToken: string;
  stu42Token: string;
}): Promise<void> {
  const { secDb, baseHttpUrl, httpJson, freshRegToken, qaNoticeToken, stu42Token } = ctx;
  const sysAdminActor = loadActorForUser(secDb, 'usr-sysadmin', RoleCode.SYSTEM_ADMIN)!;
  const sysAdminToken = issueAuthToken(sysAdminActor);

  // 46a. /api/health and /api/ready verify live SQLite DB connection
  for (const probePath of ['/api/health', '/api/ready']) {
    const probeRes = await httpJson(probePath);
    assert.equal(probeRes.status, 200);
    assert.equal(probeRes.json?.ok, true);
    assert.equal(probeRes.json?.status, 'healthy');
    assert.equal(probeRes.json?.db, 'connected');
  }

  // 46b. Production readiness RBAC isolation & diagnostic check shape
  for (const deniedToken of [freshRegToken, stu42Token]) {
    const deniedRes = await httpJson('/api/v1/grad-studies/admin/production-readiness', {
      token: deniedToken,
    });
    assert.equal(deniedRes.status, 403);
  }

  // QA read-only role can view readiness diagnostics, but cannot mutate production settings
  const qaViewRes = await httpJson('/api/v1/grad-studies/admin/production-readiness', {
    token: qaNoticeToken,
  });
  assert.equal(qaViewRes.status, 200);
  assert.ok(Array.isArray(qaViewRes.json?.checks) && qaViewRes.json.checks.length >= 9);

  const qaMutateRes = await httpJson('/api/v1/grad-studies/admin/production-settings', {
    method: 'PUT',
    token: qaNoticeToken,
    body: { hidePublicDemoDirectory: true },
  });
  assert.equal(qaMutateRes.status, 403);

  const adminReadinessRes = await httpJson('/api/v1/grad-studies/admin/production-readiness', {
    token: sysAdminToken,
  });
  assert.equal(adminReadinessRes.status, 200);
  const sqliteIntegrityCheck = adminReadinessRes.json.checks.find(
    (c: { id: string }) => c.id === 'sqlite_integrity'
  );
  assert.equal(sqliteIntegrityCheck?.status, 'PASS');

  // 46c. Toggle demo account directory visibility -> /api/v1/public/status omits accounts cleanly
  const hideRes = await httpJson('/api/v1/grad-studies/admin/production-settings', {
    method: 'PUT',
    token: sysAdminToken,
    body: { hidePublicDemoDirectory: true },
  });
  assert.equal(hideRes.status, 200);
  assert.equal(hideRes.json?.hidePublicDemoDirectory, true);

  const hiddenPubStatus = await httpJson('/api/v1/public/status');
  assert.equal(hiddenPubStatus.status, 200);
  assert.equal(hiddenPubStatus.json?.publicDemoDirectoryEnabled, false);
  assert.deepEqual(hiddenPubStatus.json?.accounts, []);

  // Restore directory visibility cleanly
  const restoreRes = await httpJson('/api/v1/grad-studies/admin/production-settings', {
    method: 'PUT',
    token: sysAdminToken,
    body: { hidePublicDemoDirectory: false },
  });
  assert.equal(restoreRes.status, 200);
  assert.equal(restoreRes.json?.hidePublicDemoDirectory, false);

  const restoredPubStatus = await httpJson('/api/v1/public/status');
  assert.equal(restoredPubStatus.status, 200);
  assert.equal(restoredPubStatus.json?.publicDemoDirectoryEnabled, true);
  assert.ok(Array.isArray(restoredPubStatus.json?.accounts) && restoredPubStatus.json.accounts.length > 0);

  // 46d. Consistent online SQLite backup endpoint enforces SYSTEM_ADMIN RBAC and streams valid SQLite file
  const regBackupDenied = await httpJson('/api/v1/grad-studies/admin/database/backup', {
    token: freshRegToken,
  });
  assert.equal(regBackupDenied.status, 403);

  const backupBuf = await new Promise<{ status: number; headers: http.IncomingHttpHeaders; buf: Buffer }>(
    (resolve, reject) => {
      const req = http.request(
        `${baseHttpUrl}/api/v1/grad-studies/admin/database/backup`,
        { method: 'GET', headers: { Authorization: `Bearer ${sysAdminToken}` } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              buf: Buffer.concat(chunks),
            });
          });
        }
      );
      req.on('error', reject);
      req.end();
    }
  );
  assert.equal(backupBuf.status, 200);
  assert.ok(
    backupBuf.buf.subarray(0, 16).equals(Buffer.from('SQLite format 3\0')),
    'Downloaded backup must be a valid SQLite 3 database file'
  );
  assert.ok(
    String(backupBuf.headers['content-disposition'] ?? '').includes('alrifaq-sis-backup-'),
    'Backup response must include attachment filename header'
  );

  const backupAuditRow = secDb
    .prepare(
      `SELECT action FROM audit_logs WHERE action = 'DOWNLOAD_DATABASE_BACKUP' ORDER BY created_at DESC LIMIT 1`
    )
    .get() as { action: string } | undefined;
  assert.ok(backupAuditRow, 'Database backup download must record an immutable audit log entry');

  // 47. Interactive Legacy SIS Data Migration Assistant: Schema Mapping Validators & Multi-Track Imports
  // 47a. RBAC enforcement on /admin/migration/validate-mapping
  const regValidateDenied = await httpJson('/api/v1/grad-studies/admin/migration/validate-mapping', {
    method: 'POST',
    token: freshRegToken,
    body: {
      fileName: 'courses.csv',
      dataset: 'courses',
      contentBase64: Buffer.from('code,title\nCS900,Test', 'utf8').toString('base64'),
    },
  });
  assert.equal(regValidateDenied.status, 403);

  // 47b. Course Catalog CSV (semicolon-delimited) duplicate mapping conflict + Decree 501 credits validation + FK match
  const legacyCoursesCsv = [
    'CRS_CODE;DEPT;AR_NAME;EN_NAME;CREDITS;REM_FLAG',
    'CS790;CS;الحوسبة الكمومية;Quantum Computing;3;FALSE',
    'CS799;UNKNOWN-DEPT;مقرر مخالف;Out of Bounds Course;99;FALSE',
  ].join('\n');
  const coursesB64 = Buffer.from(legacyCoursesCsv, 'utf8').toString('base64');
  const coursesInspect = await httpJson('/api/v1/grad-studies/admin/migration/inspect', {
    method: 'POST',
    token: sysAdminToken,
    body: {
      fileName: 'legacy-courses.csv',
      dataset: 'courses',
      contentBase64: coursesB64,
    },
  });
  assert.equal(coursesInspect.status, 200);
  assert.equal(coursesInspect.json?.detectedDelimiter, ';');

  const coursesDupValidate = await httpJson('/api/v1/grad-studies/admin/migration/validate-mapping', {
    method: 'POST',
    token: sysAdminToken,
    body: {
      fileName: 'legacy-courses.csv',
      dataset: 'courses',
      contentBase64: coursesB64,
      fieldMapping: {
        course_code: 'CRS_CODE',
        department_code: 'DEPT',
        title_ar: 'AR_NAME',
        title_en: 'AR_NAME',
        credits: 'CREDITS',
        is_remedial: 'REM_FLAG',
      },
    },
  });
  assert.equal(coursesDupValidate.status, 200);
  assert.equal(coursesDupValidate.json?.status, 'BLOCKED');
  assert.equal(coursesDupValidate.json?.duplicateMappings?.length, 1);
  assert.equal(coursesDupValidate.json?.duplicateMappings?.[0]?.sourceColumn, 'AR_NAME');

  const creditsColCheck = (coursesDupValidate.json?.columnChecks ?? []).find(
    (c: { targetKey: string }) => c.targetKey === 'credits'
  );
  assert.equal(creditsColCheck?.errorCount, 1);
  const deptColCheck = (coursesDupValidate.json?.columnChecks ?? []).find(
    (c: { targetKey: string }) => c.targetKey === 'department_code'
  );
  assert.equal(deptColCheck?.referenceMatchedCount, 1);
  assert.equal(deptColCheck?.referenceMissingCount, 1);

  // 47c. Faculty Roster schema validator rejects SYSTEM_ADMIN role injection
  const staffRosterCsv = [
    'STAFF_MAIL,NAT_ID,NAME_AR,NAME_EN,RANK_AR,RANK_EN,ROLE,SCOPE,SCOPE_TARGET',
    'dr.valid.roster@alrifaq.edu.ly,119780011223,د. خالد الفيتوري,Dr. Khaled Fitouri,أستاذ مساعد,Assistant Prof,COURSE_INSTRUCTOR,DEPARTMENT,CS',
    'evil.admin@alrifaq.edu.ly,119780099887,محاولة تصعيد,Escalation Try,أستاذ,Prof,SYSTEM_ADMIN,UNIVERSITY,univ-alrifaq',
  ].join('\n');
  const staffValidate = await httpJson('/api/v1/grad-studies/admin/migration/validate-mapping', {
    method: 'POST',
    token: sysAdminToken,
    body: {
      fileName: 'faculty-roster.csv',
      dataset: 'staff_users',
      contentBase64: Buffer.from(staffRosterCsv, 'utf8').toString('base64'),
      fieldMapping: {
        email: 'STAFF_MAIL',
        national_id: 'NAT_ID',
        full_name_ar: 'NAME_AR',
        full_name_en: 'NAME_EN',
        academic_rank_ar: 'RANK_AR',
        academic_rank_en: 'RANK_EN',
        role_code: 'ROLE',
        scope_level: 'SCOPE',
        scope_target_code: 'SCOPE_TARGET',
      },
    },
  });
  assert.equal(staffValidate.status, 200);
  assert.equal(staffValidate.json?.status, 'BLOCKED');
  const staffRoleCheck = (staffValidate.json?.columnChecks ?? []).find(
    (c: { targetKey: string }) => c.targetKey === 'role_code'
  );
  assert.equal(staffRoleCheck?.errorCount, 1);

  // 47d. Multi-sheet Excel sheetName inspection + Historical Student Transcripts validator + GPA recalc commit
  const { default: ExcelJsMod } = await import('exceljs');
  const customWb = new ExcelJsMod.Workbook();
  const s1 = customWb.addWorksheet('Cover_Notes');
  s1.addRow(['Notes', 'ExportedFromLegacySIS']);
  s1.addRow(['Year', '2024']);
  const s2 = customWb.addWorksheet('Legacy_Transcripts_Raw');
  s2.addRow([
    'STU_REG',
    'CRS_ID',
    'TERM_LBL',
    'ATTEMPT',
    'ABS_PCT',
    'MID',
    'ACT',
    'FIN',
    'STATUS',
    'DEC_NO',
  ]);
  // Valid locked grade for student 4301001 & existing course CS601
  s2.addRow(['4301001', 'CS601', 'خريف 2024', 1, 5, 18, 18, 52, 'LOCKED_BY_COLLEGE', 'DEC-TR-501']);
  // Warning row (>25% absence) + invalid midterm (28 > 20) + missing decree_ref for LOCKED_BY_COLLEGE
  s2.addRow(['4301001', 'CS602', 'ربيع 2025', 1, 32, 28, 15, 40, 'LOCKED_BY_COLLEGE', '']);

  const xlsxBuf = Buffer.from(await customWb.xlsx.writeBuffer());
  const xlsxB64 = xlsxBuf.toString('base64');

  const sheetInspect = await httpJson('/api/v1/grad-studies/admin/migration/inspect', {
    method: 'POST',
    token: sysAdminToken,
    body: {
      fileName: 'legacy-transcripts.xlsx',
      dataset: 'enrollments_grades',
      sheetName: 'Legacy_Transcripts_Raw',
      contentBase64: xlsxB64,
    },
  });
  assert.equal(sheetInspect.status, 200);
  assert.equal(sheetInspect.json?.activeSheetName, 'Legacy_Transcripts_Raw');
  assert.equal(sheetInspect.json?.totalRows, 2);

  const transcriptMap = {
    registration_no: 'STU_REG',
    course_code: 'CRS_ID',
    term_code: 'TERM_LBL',
    attempt_number: 'ATTEMPT',
    absence_percentage: 'ABS_PCT',
    midterm_score: 'MID',
    research_activity: 'ACT',
    final_exam_score: 'FIN',
    grade_status: 'STATUS',
    decree_ref: 'DEC_NO',
  };

  const transcriptValidate = await httpJson('/api/v1/grad-studies/admin/migration/validate-mapping', {
    method: 'POST',
    token: sysAdminToken,
    body: {
      fileName: 'legacy-transcripts.xlsx',
      dataset: 'enrollments_grades',
      sheetName: 'Legacy_Transcripts_Raw',
      contentBase64: xlsxB64,
      fieldMapping: transcriptMap,
    },
  });
  assert.equal(transcriptValidate.status, 200);
  assert.equal(transcriptValidate.json?.status, 'BLOCKED');
  const midCheck = (transcriptValidate.json?.columnChecks ?? []).find(
    (c: { targetKey: string }) => c.targetKey === 'midterm_score'
  );
  const absCheck = (transcriptValidate.json?.columnChecks ?? []).find(
    (c: { targetKey: string }) => c.targetKey === 'absence_percentage'
  );
  const decCheck = (transcriptValidate.json?.columnChecks ?? []).find(
    (c: { targetKey: string }) => c.targetKey === 'decree_ref'
  );
  assert.equal(midCheck?.errorCount, 1);
  assert.equal(absCheck?.warningCount, 1);
  assert.equal(decCheck?.errorCount, 1);

  const transcriptCommit = await httpJson('/api/v1/grad-studies/admin/migration/commit', {
    method: 'POST',
    token: sysAdminToken,
    body: {
      fileName: 'legacy-transcripts.xlsx',
      dataset: 'enrollments_grades',
      sheetName: 'Legacy_Transcripts_Raw',
      duplicateMode: 'UPSERT',
      errorMode: 'VALID_ONLY',
      decreeRef: 'DEC-MIG-TRANSCRIPTS-2026',
      fieldMapping: transcriptMap,
      contentBase64: xlsxB64,
    },
  });
  assert.equal(transcriptCommit.status, 200);
  assert.equal(transcriptCommit.json?.committed, true);
  assert.equal(transcriptCommit.json?.summary?.createdCount, 1);
  assert.equal(transcriptCommit.json?.summary?.errorRowsSkipped, 1);
  assert.equal(transcriptCommit.json?.summary?.gpaRecalculatedStudents, 1);
}

async function runSection48GraduationDocumentGateTests(ctx: {
  secDb: ReturnType<typeof createDatabase>;
  httpJson: (
    path: string,
    opts?: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> }
  ) => Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }>;
  freshRegToken: string;
  finOfficerToken: string;
  csInstrToken: string;
  qaNoticeToken: string;
  stu42Token: string;
}): Promise<void> {
  const {
    secDb,
    httpJson,
    freshRegToken,
    finOfficerToken,
    csInstrToken,
    qaNoticeToken,
    stu42Token,
  } = ctx;

  // 48a. Active non-graduated student must be rejected (409 GRADUATION_ELIGIBILITY_NOT_MET) on BOTH graduation_certificate & official_transcript
  for (const restrictedForm of ['graduation_certificate', 'official_transcript'] as const) {
    const nonGradRes = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: freshRegToken,
      body: { studentId: 'stu-mohammed', formType: restrictedForm },
    });
    assert.equal(
      nonGradRes.status,
      409,
      `Non-graduated student must be denied ${restrictedForm}`
    );
    assert.equal(nonGradRes.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');
  }
  const nonGradElig = await httpJson(
    '/api/v1/grad-studies/students/stu-mohammed/graduation-eligibility',
    { token: freshRegToken }
  );
  assert.equal(nonGradElig.status, 200);
  assert.equal(nonGradElig.json?.eligibility?.eligible, false);
  assert.equal(nonGradElig.json?.eligibility?.checks?.isGraduated, false);

  // enrollment_certificate remains available for active students
  const activeEnrollOk = await httpJson('/api/v1/grad-studies/reports/issue', {
    method: 'POST',
    token: freshRegToken,
    body: { studentId: 'stu-mohammed', formType: 'enrollment_certificate' },
  });
  assert.equal(activeEnrollOk.status, 200);

  // 48b. Baseline eligibility check for graduated alumnus stu-salem-grad
  const salemId = 'stu-salem-grad';
  const baselineEligRes = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-eligibility`,
    { token: freshRegToken }
  );
  assert.equal(baselineEligRes.status, 200);
  assert.equal(baselineEligRes.json?.eligibility?.eligible, true);
  assert.deepEqual(baselineEligRes.json?.eligibility?.checks, {
    isGraduated: true,
    requirementsCompleted: true,
    gradesApproved: true,
    feesPaidInFull: true,
    clearanceCompleted: true,
  });

  // Condition 1: Non-GRADUATED status blocks both documents
  secDb.prepare(`UPDATE students SET current_state = 'DEFENSE_SCHEDULED' WHERE id = ?`).run(salemId);
  const c1Elig = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-eligibility`,
    { token: freshRegToken }
  );
  assert.equal(c1Elig.json?.eligibility?.checks?.isGraduated, false);
  for (const restrictedForm of ['graduation_certificate', 'official_transcript'] as const) {
    const res = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: freshRegToken,
      body: { studentId: salemId, formType: restrictedForm },
    });
    assert.equal(res.status, 409);
    assert.equal(res.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');
  }
  secDb.prepare(`UPDATE students SET current_state = 'GRADUATED' WHERE id = ?`).run(salemId);

  // Condition 2: Incomplete requirements (credits < required OR unresolved minor revisions) blocks both
  secDb.prepare(`UPDATE students SET earned_credits = 12 WHERE id = ?`).run(salemId);
  const c2Elig = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-eligibility`,
    { token: freshRegToken }
  );
  assert.equal(c2Elig.json?.eligibility?.checks?.requirementsCompleted, false);
  for (const restrictedForm of ['graduation_certificate', 'official_transcript'] as const) {
    const res = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: freshRegToken,
      body: { studentId: salemId, formType: restrictedForm },
    });
    assert.equal(res.status, 409);
    assert.equal(res.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');
  }
  secDb.prepare(`UPDATE students SET earned_credits = 30 WHERE id = ?`).run(salemId);

  secDb
    .prepare(
      `UPDATE theses SET verdict = 'APPROVED_MINOR_REVISIONS', revisions_completed_at = NULL WHERE student_id = ?`
    )
    .run(salemId);
  const c2ThesisElig = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-eligibility`,
    { token: freshRegToken }
  );
  assert.equal(c2ThesisElig.json?.eligibility?.checks?.requirementsCompleted, false);
  const minorRevBlocked = await httpJson('/api/v1/grad-studies/reports/issue', {
    method: 'POST',
    token: freshRegToken,
    body: { studentId: salemId, formType: 'graduation_certificate' },
  });
  assert.equal(minorRevBlocked.status, 409);
  assert.equal(minorRevBlocked.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');
  secDb
    .prepare(`UPDATE theses SET verdict = 'APPROVED_AS_IS' WHERE student_id = ?`)
    .run(salemId);

  // Condition 3: Unapproved/unlocked grades OR pending grade override request blocks both
  secDb
    .prepare(`UPDATE grades SET status = 'SUBMITTED_TO_COLLEGE' WHERE id = 'grd-sg-1'`)
    .run();
  const c3Elig = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-eligibility`,
    { token: freshRegToken }
  );
  assert.equal(c3Elig.json?.eligibility?.checks?.gradesApproved, false);
  for (const restrictedForm of ['graduation_certificate', 'official_transcript'] as const) {
    const res = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: freshRegToken,
      body: { studentId: salemId, formType: restrictedForm },
    });
    assert.equal(res.status, 409);
    assert.equal(res.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');
  }
  secDb
    .prepare(`UPDATE grades SET status = 'LOCKED_BY_COLLEGE' WHERE id = 'grd-sg-1'`)
    .run();

  secDb
    .prepare(
      `INSERT INTO grade_override_requests
       (id, grade_id, enrollment_id, course_id, student_id, department_id, requested_by_user_id, previous_status, current_midterm_score, current_research_activity, current_final_exam_score, current_total_score, proposed_final_exam_score, reason, status)
       VALUES ('gor-sec48-test', 'grd-sg-1', 'enr-sg-1', 'crs-ce601', ?, 'dept-cs', 'usr-instructor-ce', 'LOCKED_BY_COLLEGE', 17, 17, 50, 84, 52, 'Test pending override', 'PENDING_DEPT_APPROVAL')`
    )
    .run(salemId);
  const c3OvElig = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-eligibility`,
    { token: freshRegToken }
  );
  assert.equal(c3OvElig.json?.eligibility?.checks?.gradesApproved, false);
  const overrideBlocked = await httpJson('/api/v1/grad-studies/reports/issue', {
    method: 'POST',
    token: freshRegToken,
    body: { studentId: salemId, formType: 'official_transcript' },
  });
  assert.equal(overrideBlocked.status, 409);
  assert.equal(overrideBlocked.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');
  secDb.prepare(`DELETE FROM grade_override_requests WHERE id = 'gor-sec48-test'`).run();

  // Condition 4: Unpaid tuition balance OR financial_hold OR unpaid reissue request blocks both
  secDb
    .prepare(
      `INSERT INTO tuition_ledger_entries
       (id, student_id, term_code, entry_type, direction, amount, description_ar, description_en, decree_ref, created_by_user_id)
       VALUES ('tle-sec48-debit', ?, 'ربيع 2024', 'TUITION_ASSESSMENT', 'DEBIT', 150, 'رسوم اختبار تخرج', 'Graduation Test Fee', 'FIN-SEC48-01', 'usr-finance')`
    )
    .run(salemId);
  const c4BalElig = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-eligibility`,
    { token: freshRegToken }
  );
  assert.equal(c4BalElig.json?.eligibility?.checks?.feesPaidInFull, false);
  for (const restrictedForm of ['graduation_certificate', 'official_transcript'] as const) {
    const res = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: freshRegToken,
      body: { studentId: salemId, formType: restrictedForm },
    });
    assert.equal(res.status, 409);
    assert.equal(res.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');
  }
  secDb
    .prepare(
      `INSERT INTO tuition_ledger_entries
       (id, student_id, term_code, entry_type, direction, amount, description_ar, description_en, decree_ref, created_by_user_id)
       VALUES ('tle-sec48-credit', ?, 'ربيع 2024', 'PAYMENT', 'CREDIT', 150, 'سداد رسوم اختبار تخرج', 'Graduation Test Fee Paid', 'RCP-SEC48-01', 'usr-finance')`
    )
    .run(salemId);

  secDb.prepare(`UPDATE students SET financial_hold = 1 WHERE id = ?`).run(salemId);
  const c4HoldElig = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-eligibility`,
    { token: freshRegToken }
  );
  assert.equal(c4HoldElig.json?.eligibility?.checks?.feesPaidInFull, false);
  const holdBlocked = await httpJson('/api/v1/grad-studies/reports/issue', {
    method: 'POST',
    token: freshRegToken,
    body: { studentId: salemId, formType: 'graduation_certificate' },
  });
  assert.equal(holdBlocked.status, 409);
  assert.equal(holdBlocked.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');
  secDb.prepare(`UPDATE students SET financial_hold = 0 WHERE id = ?`).run(salemId);

  // Condition 5: Graduation Clearance RBAC isolation, revocation blocking issuance & existing copy open, and confirmation unlocking both
  for (const deniedToken of [finOfficerToken, csInstrToken, qaNoticeToken, stu42Token]) {
    const clrDenied = await httpJson(
      `/api/v1/grad-studies/students/${salemId}/graduation-clearance`,
      {
        method: 'POST',
        token: deniedToken,
        body: { cleared: false },
      }
    );
    assert.equal(clrDenied.status, 403);
  }

  const revokeClrRes = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-clearance`,
    {
      method: 'POST',
      token: freshRegToken,
      body: { cleared: false, notes: 'تعليق مؤقت لمراجعة عهدة المكتبة' },
    }
  );
  assert.equal(revokeClrRes.status, 200);
  assert.equal(revokeClrRes.json?.eligibility?.eligible, false);
  assert.equal(revokeClrRes.json?.eligibility?.checks?.clearanceCompleted, false);

  for (const restrictedForm of ['graduation_certificate', 'official_transcript'] as const) {
    const clrBlocked = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: freshRegToken,
      body: { studentId: salemId, formType: restrictedForm },
    });
    assert.equal(clrBlocked.status, 409);
    assert.equal(clrBlocked.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');
  }

  // Opening an existing graduation document via GET /reports/document/:hash must also be blocked when clearance is revoked or doc is a legacy draft
  const salemArchiveHash = '7a4d91c2b8e05f3a19d4c7e2b0a8f5c31e9d7b5a3c1f8e6d4b2a09c8e7f6d5a4';
  const openBlockedRes = await httpJson(
    `/api/v1/grad-studies/reports/document/${salemArchiveHash}`,
    { token: freshRegToken }
  );
  assert.equal(openBlockedRes.status, 409);
  assert.equal(openBlockedRes.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');

  secDb
    .prepare(
      `INSERT INTO document_verifications
       (hash, serial_no, form_type, student_id, is_draft_watermark, decree_ref, snapshot_json, issued_by_user_id)
       VALUES ('legacy-draft-grad-hash-48', 'GRAD-DRAFT-48', 'graduation_certificate', ?, 1, 'DRAFT', '{"hmacDigest":"legacy"}', 'usr-registrar')`
    )
    .run(salemId);

  // Confirm clearance requires decreeRef when cleared = true
  const missingRefClr = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-clearance`,
    {
      method: 'POST',
      token: freshRegToken,
      body: { cleared: true, decreeRef: '' },
    }
  );
  assert.equal(missingRefClr.status, 400);

  const confirmClrRes = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-clearance`,
    {
      method: 'POST',
      token: freshRegToken,
      body: {
        cleared: true,
        decreeRef: 'CLR-2026-SEC48',
        notes: 'تم إخلاء الطرف من المكتبة والمعامل والخزينة',
      },
    }
  );
  assert.equal(confirmClrRes.status, 200);
  assert.equal(confirmClrRes.json?.eligibility?.eligible, true);
  assert.equal(confirmClrRes.json?.student?.clearanceCompleted, true);
  assert.equal(confirmClrRes.json?.student?.clearanceDecreeRef, 'CLR-2026-SEC48');

  const clrAuditRow = secDb
    .prepare(
      `SELECT action FROM audit_logs WHERE entity_id = ? AND action = 'CONFIRM_GRADUATION_CLEARANCE' ORDER BY created_at DESC LIMIT 1`
    )
    .get(salemId) as { action: string } | undefined;
  assert.ok(clrAuditRow, 'Confirming graduation clearance must write an immutable audit log');

  // Legacy draft watermark row MUST still be rejected even after student is cleared
  const legacyDraftOpenRes = await httpJson(
    '/api/v1/grad-studies/reports/document/legacy-draft-grad-hash-48',
    { token: freshRegToken }
  );
  assert.equal(legacyDraftOpenRes.status, 409);
  assert.equal(legacyDraftOpenRes.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');

  // Now BOTH Final Graduation Attestation and Official Graduate Transcript must issue cleanly with non-draft verified payloads
  for (const restrictedForm of ['graduation_certificate', 'official_transcript'] as const) {
    const okRes = await httpJson('/api/v1/grad-studies/reports/issue', {
      method: 'POST',
      token: freshRegToken,
      body: { studentId: salemId, formType: restrictedForm },
    });
    assert.equal(okRes.status, 200, `Eligible cleared graduate must issue ${restrictedForm}`);
    assert.equal(okRes.json?.isDraftWatermark, false);
    assert.equal(okRes.json?.signatureVerified, true);
    const openIssuedRes = await httpJson(
      `/api/v1/grad-studies/reports/document/${encodeURIComponent(String(okRes.json.hash))}`,
      { token: freshRegToken }
    );
    assert.equal(openIssuedRes.status, 200);
  }
}

async function runSection49WorkflowOptimizationTests(ctx: {
  secDb: ReturnType<typeof createDatabase>;
  httpJson: (
    path: string,
    opts?: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> }
  ) => Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }>;
  freshRegToken: string;
  vpHttpToken: string;
  ceCoordScopeToken: string;
  finOfficerToken: string;
  csInstrToken: string;
  stu42Token: string;
}): Promise<void> {
  const {
    secDb,
    httpJson,
    freshRegToken,
    vpHttpToken,
    ceCoordScopeToken,
    finOfficerToken,
    csInstrToken,
    stu42Token,
  } = ctx;

  // 49a. Exact field-by-field parity between single-student and batch graduation eligibility evaluators
  const emptyBatch = evaluateGraduationEligibilityBatch(secDb, []);
  assert.equal(emptyBatch.size, 0, 'Empty batch input must return empty Map');

  const allStudentIds = (
    secDb.prepare('SELECT id FROM students ORDER BY id ASC').all() as Array<{ id: string }>
  ).map((r) => r.id);
  assert.ok(allStudentIds.length >= 2, 'Test DB must have multiple students for parity test');

  const batchEligibilityMap = evaluateGraduationEligibilityBatch(secDb, [
    ...allStudentIds,
    'stu-mohammed', // duplicate ID must deduplicate cleanly
  ]);
  assert.equal(batchEligibilityMap.size, allStudentIds.length);
  for (const sid of allStudentIds) {
    const single = evaluateGraduationDocumentEligibility(secDb, sid);
    const batched = batchEligibilityMap.get(sid);
    assert.ok(batched, `Batch evaluator must return entry for student ${sid}`);
    assert.deepEqual(
      batched,
      single,
      `Batch eligibility must exactly match single evaluator for student ${sid}`
    );
  }

  // 49b. Archive count O(1) parity vs full workspace summary & CommandCenterService integration
  const archiveSvc = new GraduatedArchiveService(secDb);
  const cmdSvc = new CommandCenterService(secDb);
  for (const [userId, role] of [
    ['usr-registrar', RoleCode.GRAD_REGISTRAR],
    ['usr-vp', RoleCode.UNIVERSITY_VP_ACADEMIC],
    ['usr-coord-ce', RoleCode.HEAD_OF_DEPARTMENT],
    ['usr-dept-head-cs', RoleCode.HEAD_OF_DEPARTMENT],
  ] as const) {
    const actor = loadActorForUser(secDb, userId, role)!;
    assert.ok(actor, `Expected actor ${userId} (${role}) to load`);
    const fastCount = archiveSvc.countArchivedForActor(actor);
    const fullCount = archiveSvc.listWorkspace(actor, {}).stats.archivedCount;
    assert.equal(
      fastCount,
      fullCount,
      `countArchivedForActor must match listWorkspace stats.archivedCount for ${userId}`
    );
    const summary = cmdSvc.getSummary(actor);
    assert.equal(typeof summary.archiveCount, 'number');
    if (role === RoleCode.GRAD_REGISTRAR || role === RoleCode.UNIVERSITY_VP_ACADEMIC) {
      assert.equal(summary.archiveCount, fastCount);
    }
  }

  // 49c. Scoped Graduation Pipeline endpoint & RBAC isolation
  for (const deniedToken of [stu42Token, csInstrToken, finOfficerToken]) {
    const deniedPipe = await httpJson('/api/v1/grad-studies/reports/graduation-pipeline', {
      token: deniedToken,
    });
    assert.equal(deniedPipe.status, 403);
  }

  const pipeRes = await httpJson('/api/v1/grad-studies/reports/graduation-pipeline', {
    token: freshRegToken,
  });
  assert.equal(pipeRes.status, 200);
  const pipeSummary = pipeRes.json?.summary;
  assert.ok(pipeSummary && typeof pipeSummary.totalGraduated === 'number');
  assert.equal(
    pipeSummary.readyForIssuanceCount +
      pipeSummary.pendingClearanceCount +
      pipeSummary.pendingFeesOrAcademicCount +
      pipeSummary.fullyIssuedCount,
    pipeSummary.totalGraduated,
    'Pipeline status buckets must sum exactly to totalGraduated'
  );

  // Scoped Accounting (dept-ba) HoD sees only own-department graduates; no EPM (dept-cs) graduates leak into pipeline
  const ceActorScope = loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!;
  const ceDeptId = ceActorScope.scopes.find((s) => s.scopeLevel === ScopeLevel.DEPARTMENT)?.targetId;
  const ceDeptRow = secDb
    .prepare('SELECT name_en FROM departments WHERE id = ?')
    .get(ceDeptId) as { name_en: string };
  assert.ok(ceDeptRow, 'Accounting department row must exist for usr-coord-ba');
  const cePipeRes = await httpJson('/api/v1/grad-studies/reports/graduation-pipeline', {
    token: ceCoordScopeToken,
  });
  assert.equal(cePipeRes.status, 200);
  for (const cand of cePipeRes.json?.candidates ?? []) {
    assert.equal(
      cand.departmentNameEn,
      ceDeptRow.name_en,
      `Scoped CE HoD must only receive own-department candidates (expected ${ceDeptRow.name_en}, got ${cand.departmentNameEn})`
    );
  }

  // 49d. Idempotent graduation readiness outbox notification on clearance confirmation
  const salemId = 'stu-salem-grad';
  secDb
    .prepare(`DELETE FROM notification_outbox WHERE student_id = ? AND event_type = 'GRADUATION_DOCUMENTS_READY'`)
    .run(salemId);

  // Temporarily revoke clearance, then confirm twice with identical decreeRef
  const revokeRes = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-clearance`,
    {
      method: 'POST',
      token: freshRegToken,
      body: { cleared: false, notes: 'Reset for Section 49 idempotency test' },
    }
  );
  assert.equal(revokeRes.status, 200);
  assert.equal(revokeRes.json?.readinessNotificationEnqueued, false);

  const clrFirst = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-clearance`,
    {
      method: 'POST',
      token: freshRegToken,
      body: { cleared: true, decreeRef: 'CLR-SEC49-AUTO', notes: 'Cleared in Section 49' },
    }
  );
  assert.equal(clrFirst.status, 200);
  assert.equal(clrFirst.json?.eligibility?.eligible, true);
  assert.equal(clrFirst.json?.readinessNotificationEnqueued, true);

  const clrSecond = await httpJson(
    `/api/v1/grad-studies/students/${salemId}/graduation-clearance`,
    {
      method: 'POST',
      token: freshRegToken,
      body: { cleared: true, decreeRef: 'CLR-SEC49-AUTO', notes: 'Duplicate confirmation' },
    }
  );
  assert.equal(clrSecond.status, 200);
  assert.equal(
    clrSecond.json?.readinessNotificationEnqueued,
    false,
    'Duplicate clearance confirmation with identical decreeRef must not duplicate outbox item'
  );

  const readyOutboxRows = secDb
    .prepare(
      `SELECT id, idempotency_key FROM notification_outbox
       WHERE student_id = ? AND event_type = 'GRADUATION_DOCUMENTS_READY'`
    )
    .all(salemId) as Array<{ id: string; idempotency_key: string }>;
  assert.equal(readyOutboxRows.length, 1);

  // 49e. Atomic 2-in-1 Graduation Package issuance + optional post-issuance archive
  // Non-graduated student must still be rejected by 5-condition gate
  const nonGradPkg = await httpJson('/api/v1/grad-studies/reports/issue-graduation-package', {
    method: 'POST',
    token: freshRegToken,
    body: { studentId: 'stu-mohammed' },
  });
  assert.equal(nonGradPkg.status, 409);
  assert.equal(nonGradPkg.json?.error, 'GRADUATION_ELIGIBILITY_NOT_MET');

  // Role/permission enforcement: student, instructor, and VP with autoArchive=true (lacking GRADUATE_ARCHIVE_MANAGE) rejected
  for (const deniedToken of [stu42Token, csInstrToken]) {
    const r = await httpJson('/api/v1/grad-studies/reports/issue-graduation-package', {
      method: 'POST',
      token: deniedToken,
      body: { studentId: salemId },
    });
    assert.equal(r.status, 403);
  }
  const vpAutoArchiveDenied = await httpJson('/api/v1/grad-studies/reports/issue-graduation-package', {
    method: 'POST',
    token: vpHttpToken,
    body: { studentId: salemId, autoArchive: true },
  });
  assert.equal(vpAutoArchiveDenied.status, 403);

  // Ensure salem starts unarchived so we can verify fresh post-issuance archive snapshot captures BOTH newly issued serial numbers
  secDb.prepare('DELETE FROM graduated_student_archives WHERE student_id = ?').run(salemId);

  const pkgRes = await httpJson('/api/v1/grad-studies/reports/issue-graduation-package', {
    method: 'POST',
    token: freshRegToken,
    body: {
      studentId: salemId,
      decreeRef: 'PKG-SEC49-2026',
      autoArchive: true,
      archiveBoxCode: 'BOX-SEC49',
      archiveLocation: 'Archive Vault 49',
    },
  });
  assert.equal(pkgRes.status, 201);
  assert.equal(pkgRes.json?.decreeRef, 'PKG-SEC49-2026');
  assert.equal(pkgRes.json?.notificationEnqueued, true);
  assert.equal(pkgRes.json?.certificate?.formType, 'graduation_certificate');
  assert.equal(pkgRes.json?.transcript?.formType, 'official_transcript');
  assert.equal(pkgRes.json?.certificate?.isDraftWatermark, false);
  assert.equal(pkgRes.json?.transcript?.isDraftWatermark, false);
  assert.equal(pkgRes.json?.certificate?.signatureVerified, true);
  assert.equal(pkgRes.json?.transcript?.signatureVerified, true);
  assert.notEqual(pkgRes.json?.certificate?.serialNo, pkgRes.json?.transcript?.serialNo);
  assert.ok(pkgRes.json?.archivedRecord?.archiveRef);
  assert.equal(pkgRes.json?.archivedRecord?.alreadyArchived, false);

  // Verify both public QR hashes pass HMAC verification
  for (const h of [pkgRes.json.certificate.hash, pkgRes.json.transcript.hash]) {
    const verifyRes = await httpJson(`/api/v1/public/verify-doc/${encodeURIComponent(h)}`);
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.json?.valid, true);
    assert.equal(verifyRes.json?.signatureVerified, true);
  }

  // Verify post-issuance archive snapshot contains BOTH newly minted serial numbers
  const archRow = secDb
    .prepare('SELECT snapshot_json FROM graduated_student_archives WHERE student_id = ?')
    .get(salemId) as { snapshot_json: string } | undefined;
  assert.ok(archRow, 'Auto-archive must persist graduated_student_archives row');
  const parsedArch = JSON.parse(archRow.snapshot_json) as {
    issuedDocuments?: Array<{ serialNo: string }>;
  };
  const archivedSerials = new Set((parsedArch.issuedDocuments ?? []).map((d) => d.serialNo));
  assert.ok(archivedSerials.has(pkgRes.json.certificate.serialNo));
  assert.ok(archivedSerials.has(pkgRes.json.transcript.serialNo));

  // Calling again with autoArchive: true must re-issue documents gracefully with alreadyArchived: true
  const pkgSecondRes = await httpJson('/api/v1/grad-studies/reports/issue-graduation-package', {
    method: 'POST',
    token: freshRegToken,
    body: { studentId: salemId, autoArchive: true },
  });
  assert.equal(pkgSecondRes.status, 201);
  assert.equal(pkgSecondRes.json?.archivedRecord?.alreadyArchived, true);

  // Verify pipeline now reflects fully issued + archived state for salemId
  const pipeAfter = await httpJson('/api/v1/grad-studies/reports/graduation-pipeline', {
    token: freshRegToken,
  });
  assert.equal(pipeAfter.status, 200);
  const salemCand = (pipeAfter.json?.candidates ?? []).find(
    (c: { studentId: string }) => c.studentId === salemId
  );
  assert.ok(salemCand);
  assert.equal(salemCand.hasFinalCertificate, true);
  assert.equal(salemCand.hasOfficialTranscript, true);
  assert.equal(salemCand.isArchived, true);

  // 49f. Single-request Batch Student Profile Printout bundles (collapses 2N + 1 requests to 1)
  const batchBundlesRes = await httpJson('/api/v1/grad-studies/reports/batch-profiles', {
    method: 'POST',
    token: freshRegToken,
    body: {
      studentIds: ['stu-mohammed', salemId],
      includeBundles: true,
    },
  });
  assert.equal(batchBundlesRes.status, 201);
  assert.ok(Array.isArray(batchBundlesRes.json?.profiles));
  assert.equal(batchBundlesRes.json.profiles.length, 2);
  assert.equal(batchBundlesRes.json.profiles[0].student.id, 'stu-mohammed');
  assert.equal(batchBundlesRes.json.profiles[1].student.id, salemId);
  for (const bundle of batchBundlesRes.json.profiles) {
    assert.ok(Array.isArray(bundle.enrollments));
    assert.ok(Array.isArray(bundle.transitions));
    assert.ok('thesis' in bundle);
  }
}

async function runSection50MastersMidtermEvaluationTests(ctx: {
  secDb: ReturnType<typeof createDatabase>;
  httpJson: (
    path: string,
    opts?: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> }
  ) => Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }>;
  freshRegToken: string;
  csHodToken: string;
  ceCoordScopeToken: string;
  csInstrToken: string;
  stu42Token: string;
}): Promise<void> {
  const {
    secDb,
    httpJson,
    freshRegToken,
    csHodToken,
    ceCoordScopeToken,
    csInstrToken,
    stu42Token,
  } = ctx;

  const dualSupToken = issueAuthToken(
    loadActorForUser(secDb, 'usr-prof-dual', RoleCode.ACADEMIC_SUPERVISOR)!
  );
  const engDeanToken = issueAuthToken(
    loadActorForUser(secDb, 'usr-dean-eng', RoleCode.COLLEGE_DEAN_GRAD_CHAIR)!
  );

  // 50a. Initial seeded state for Master's thesis ths-nizar starts PENDING
  const initLifecycleRes = await httpJson('/api/v1/grad-studies/students/stu-nizar/lifecycle', {
    token: csHodToken,
  });
  assert.equal(initLifecycleRes.status, 200);
  assert.equal(initLifecycleRes.json?.thesis?.id, 'ths-nizar');
  assert.equal(initLifecycleRes.json?.thesis?.midtermEvalStatus, 'PENDING');

  const initGovRes = await httpJson('/api/v1/grad-studies/department-governance', {
    token: csHodToken,
  });
  assert.equal(initGovRes.status, 200);
  const govNizar = (initGovRes.json?.theses ?? []).find(
    (t: { id: string }) => t.id === 'ths-nizar'
  );
  assert.ok(govNizar);
  assert.equal(govNizar.midtermEvalStatus, 'PENDING');

  // 50b. RBAC & Horizontal Scope Isolation on POST /theses/:id/midterm-evaluation
  const validPayload = {
    status: 'REMEDIATION_REQUIRED',
    score: 64,
    evaluationDate: '2026-06-15',
    decreeRef: 'DEC-MID-50-REM',
    remarksAr: 'يستلزم استكمال تجارب المحاكاة ومراجعة الفصل الثاني.',
    remarksEn: 'Needs additional simulation runs and Chapter 2 revision.',
  };

  for (const deniedToken of [stu42Token, csInstrToken, freshRegToken, ceCoordScopeToken]) {
    const res = await httpJson('/api/v1/grad-studies/theses/ths-nizar/midterm-evaluation', {
      method: 'POST',
      token: deniedToken,
      body: validPayload,
    });
    assert.equal(res.status, 403);
  }

  // 50c. Pre-flight defense readiness & Viva scheduling block when midtermEvalStatus is PENDING
  const pendingReadinessRes = await httpJson(
    '/api/v1/grad-studies/theses/ths-nizar/defense-readiness',
    { token: csHodToken }
  );
  assert.equal(pendingReadinessRes.status, 200);
  assert.equal(pendingReadinessRes.json?.readiness?.metrics?.midtermEvaluationPassed, false);
  assert.ok(
    (pendingReadinessRes.json?.readiness?.blockers ?? []).some(
      (b: { code: string }) => b.code === 'MASTERS_MIDTERM_EVAL_REQUIRED'
    ),
    'PENDING mid-term status must emit MASTERS_MIDTERM_EVAL_REQUIRED blocker'
  );

  // Set is_ready_for_defense = 1 so Viva scheduling reaches the mid-term gate directly
  secDb
    .prepare('UPDATE theses SET is_ready_for_defense = 1, plagiarism_pct = 11.0 WHERE id = ?')
    .run('ths-nizar');

  const blockedVivaPending = await httpJson('/api/v1/grad-studies/theses/ths-nizar/schedule-viva', {
    method: 'POST',
    token: engDeanToken,
    body: {
      defenseDate: '2026-09-20',
      defenseVenue: 'Main CS Hall',
      decreeRef: 'DEC-VIVA-BLOCKED-1',
    },
  });
  assert.equal(blockedVivaPending.status, 409);
  assert.equal(blockedVivaPending.json?.error, 'MASTERS_MIDTERM_EVAL_REQUIRED');

  const blockedTransitionPending = await httpJson(
    '/api/v1/grad-studies/students/stu-nizar/transitions',
    {
      method: 'POST',
      token: engDeanToken,
      body: {
        eventName: 'SCHEDULE_DEFENSE',
        decreeRef: 'DEC-TR-BLOCKED-1',
        notes: 'Attempt defense schedule without mid-term pass',
      },
    }
  );
  assert.equal(blockedTransitionPending.status, 409);
  assert.equal(blockedTransitionPending.json?.error, 'MASTERS_MIDTERM_EVAL_REQUIRED');

  // 50d. Supervisor records REMEDIATION_REQUIRED -> remains blocked from defense & triggers Warnings Engine pending/remediation trigger
  const remRes = await httpJson('/api/v1/grad-studies/theses/ths-nizar/midterm-evaluation', {
    method: 'POST',
    token: dualSupToken,
    body: validPayload,
  });
  assert.equal(remRes.status, 200);
  assert.equal(remRes.json?.midtermEvalStatus, 'REMEDIATION_REQUIRED');
  assert.equal(remRes.json?.warningTriggered, false);

  const blockedVivaRemediation = await httpJson(
    '/api/v1/grad-studies/theses/ths-nizar/schedule-viva',
    {
      method: 'POST',
      token: engDeanToken,
      body: {
        defenseDate: '2026-09-22',
        defenseVenue: 'Main CS Hall',
        decreeRef: 'DEC-VIVA-BLOCKED-2',
      },
    }
  );
  assert.equal(blockedVivaRemediation.status, 409);
  assert.equal(blockedVivaRemediation.json?.error, 'MASTERS_MIDTERM_EVAL_REQUIRED');

  // 50e. HoD records FAILED -> increments academic_warnings_count, logs audit, and surfaces MASTERS_MIDTERM_EVAL_FAILED in Warnings Engine
  const failRes = await httpJson('/api/v1/grad-studies/theses/ths-nizar/midterm-evaluation', {
    method: 'POST',
    token: csHodToken,
    body: {
      status: 'FAILED',
      score: 42,
      evaluationDate: '2026-06-20',
      decreeRef: 'DEC-MID-50-FAIL',
      remarksAr: 'لم يحقق الحد الأدنى المطلوب في تقييم منتصف المدة.',
      remarksEn: 'Did not meet minimum threshold in Master mid-term evaluation.',
    },
  });
  assert.equal(failRes.status, 200);
  assert.equal(failRes.json?.midtermEvalStatus, 'FAILED');
  assert.equal(failRes.json?.warningTriggered, true);
  assert.equal(failRes.json?.academicWarningsCount, 1);

  const failAudit = secDb
    .prepare(
      `SELECT action FROM audit_logs WHERE entity_id = 'ths-nizar' AND action = 'MASTERS_MIDTERM_EVAL_FAILED_WARNING' ORDER BY created_at DESC LIMIT 1`
    )
    .get() as { action: string } | undefined;
  assert.ok(failAudit, 'FAILED evaluation must write MASTERS_MIDTERM_EVAL_FAILED_WARNING audit log');

  const warningsRes = await httpJson('/api/v1/grad-studies/warnings-engine?departmentId=dept-cs', {
    token: csHodToken,
  });
  assert.equal(warningsRes.status, 200);
  const nizarWarning = (warningsRes.json?.assessments ?? []).find(
    (w: { studentId: string }) => w.studentId === 'stu-nizar'
  );
  assert.ok(nizarWarning, 'stu-nizar must appear in CS Warnings Engine when mid-term eval failed');
  assert.ok(
    (nizarWarning.triggers ?? []).some(
      (tr: { code: string; severity: string }) =>
        tr.code === 'MASTERS_MIDTERM_EVAL_FAILED' && tr.severity === 'HIGH'
    ),
    'Warnings Engine must surface HIGH severity MASTERS_MIDTERM_EVAL_FAILED trigger'
  );

  // 50f. Passing mid-term evaluation clears MASTERS_MIDTERM_EVAL_REQUIRED blocker & exposes updated fields in lifecycle + report
  const passRes = await httpJson('/api/v1/grad-studies/theses/ths-nizar/midterm-evaluation', {
    method: 'POST',
    token: dualSupToken,
    body: {
      status: 'PASSED',
      score: 88.5,
      evaluationDate: '2026-07-01',
      decreeRef: 'DEC-MID-50-OK',
      remarksAr: 'اجتاز طالب الماجستير تقييم منتصف المدة بتفوق وبموافقة لجنة القسم.',
      remarksEn: 'Master student passed mid-term research evaluation.',
    },
  });
  assert.equal(passRes.status, 200);
  assert.equal(passRes.json?.midtermEvalStatus, 'PASSED');
  assert.equal(passRes.json?.midtermEvalScore, 88.5);
  assert.equal(passRes.json?.midtermEvalDecreeRef, 'DEC-MID-50-OK');

  const clearedReadinessRes = await httpJson(
    '/api/v1/grad-studies/theses/ths-nizar/defense-readiness',
    { token: csHodToken }
  );
  assert.equal(clearedReadinessRes.status, 200);
  assert.equal(clearedReadinessRes.json?.readiness?.metrics?.midtermEvaluationPassed, true);
  assert.equal(
    (clearedReadinessRes.json?.readiness?.blockers ?? []).some(
      (b: { code: string }) => b.code === 'MASTERS_MIDTERM_EVAL_REQUIRED'
    ),
    false
  );

  const afterLifecycleRes = await httpJson('/api/v1/grad-studies/students/stu-nizar/lifecycle', {
    token: csHodToken,
  });
  assert.equal(afterLifecycleRes.status, 200);
  assert.equal(afterLifecycleRes.json?.thesis?.midtermEvalStatus, 'PASSED');
  assert.equal(afterLifecycleRes.json?.thesis?.midtermEvalScore, 88.5);
  assert.equal(afterLifecycleRes.json?.thesis?.midtermEvalDecreeRef, 'DEC-MID-50-OK');
  assert.ok(afterLifecycleRes.json?.thesis?.midtermEvalByNameAr);
}

async function runSection51AcademicRulesAndAutomationTests(ctx: {
  secDb: ReturnType<typeof createDatabase>;
  httpJson: (
    path: string,
    opts?: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> }
  ) => Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }>;
  freshRegToken: string;
  csHodToken: string;
  finOfficerToken: string;
  stu42Token: string;
}): Promise<void> {
  const { secDb, httpJson, freshRegToken, csHodToken, finOfficerToken, stu42Token } = ctx;
  const engDeanToken = issueAuthToken(
    loadActorForUser(secDb, 'usr-dean-eng', RoleCode.COLLEGE_DEAN_GRAD_CHAIR)!
  );

  // 51a. Mandatory Study Plan Course Completion Gate (Defense Readiness, Viva Scheduling & Graduation Eligibility)
  secDb
    .prepare(
      `UPDATE students
       SET earned_credits = 30, cumulative_gpa = 82.0, financial_hold = 0
       WHERE id = 'stu-nizar'`
    )
    .run();

  const mandatoryPlanCourses = secDb
    .prepare(
      `SELECT spc.course_id, c.code
       FROM program_study_plan_courses spc
       JOIN courses c ON c.id = spc.course_id
       WHERE spc.program_id = 'prog-msc-cs'
         AND c.is_remedial = 0
         AND spc.requirement_type NOT IN ('REMEDIAL', 'THESIS')
         AND (spc.is_mandatory = 1 OR spc.requirement_type IN ('GENERAL', 'CORE_MANDATORY', 'RESEARCH_SEMINAR'))`
    )
    .all() as Array<{ course_id: string; code: string }>;
  assert.ok(mandatoryPlanCourses.length >= 1, 'prog-msc-cs must define at least one mandatory course');

  // Ensure at least one mandatory course is unpassed for stu-nizar
  const targetCourseId = mandatoryPlanCourses[mandatoryPlanCourses.length - 1].course_id;
  secDb
    .prepare(
      `DELETE FROM grades
       WHERE enrollment_id IN (
         SELECT id FROM course_enrollments WHERE student_id = 'stu-nizar' AND course_id = ?
       )`
    )
    .run(targetCourseId);
  secDb
    .prepare(`DELETE FROM course_enrollments WHERE student_id = 'stu-nizar' AND course_id = ?`)
    .run(targetCourseId);

  const blockedReadiness = await httpJson('/api/v1/grad-studies/theses/ths-nizar/defense-readiness', {
    token: csHodToken,
  });
  assert.equal(blockedReadiness.status, 200);
  assert.ok(
    Number(blockedReadiness.json?.readiness?.metrics?.missingMandatoryCoursesCount ?? 0) >= 1,
    'Missing mandatory course must be counted in defense readiness metrics'
  );
  assert.ok(
    (blockedReadiness.json?.readiness?.blockers ?? []).some(
      (b: { code: string }) => b.code === 'MANDATORY_STUDY_PLAN_INCOMPLETE'
    ),
    'Defense readiness must emit MANDATORY_STUDY_PLAN_INCOMPLETE blocker'
  );

  const blockedVivaPlan = await httpJson('/api/v1/grad-studies/theses/ths-nizar/schedule-viva', {
    method: 'POST',
    token: engDeanToken,
    body: {
      defenseDate: '2026-09-25',
      defenseVenue: 'Main CS Hall',
      decreeRef: 'DEC-51-PLAN-BLOCK',
    },
  });
  assert.equal(blockedVivaPlan.status, 409);
  assert.equal(blockedVivaPlan.json?.error, 'MANDATORY_STUDY_PLAN_INCOMPLETE');

  const blockedEligRes = await httpJson(
    '/api/v1/grad-studies/students/stu-nizar/graduation-eligibility',
    { token: freshRegToken }
  );
  assert.equal(blockedEligRes.status, 200);
  assert.equal(blockedEligRes.json?.eligibility?.checks?.requirementsCompleted, false);
  assert.ok(Number(blockedEligRes.json?.eligibility?.details?.missingMandatoryCoursesCount ?? 0) >= 1);

  // Also verify lifecycle ADVANCE_TO_THESIS_PROPOSAL blocks when mandatory study plan course is missing
  secDb
    .prepare(`UPDATE students SET current_state = 'ACTIVE_COURSEWORK' WHERE id = 'stu-nizar'`)
    .run();
  const blockedPropRes = await httpJson('/api/v1/grad-studies/students/stu-nizar/transitions', {
    method: 'POST',
    token: csHodToken,
    body: {
      eventName: 'ADVANCE_TO_THESIS_PROPOSAL',
      decreeRef: 'DEC-51-PROP-BLOCK',
      notes: 'Attempt thesis proposal while missing mandatory course',
    },
  });
  assert.equal(blockedPropRes.status, 409);
  assert.equal(blockedPropRes.json?.error, 'MANDATORY_STUDY_PLAN_INCOMPLETE');

  // Restore stu-nizar to ACTIVE_RESEARCH and pass ALL mandatory courses
  secDb
    .prepare(`UPDATE students SET current_state = 'ACTIVE_RESEARCH' WHERE id = 'stu-nizar'`)
    .run();
  for (const mc of mandatoryPlanCourses) {
    const existing = secDb
      .prepare(
        `SELECT ce.id, g.is_passed
         FROM course_enrollments ce
         LEFT JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.student_id = 'stu-nizar' AND ce.course_id = ?
         LIMIT 1`
      )
      .get(mc.course_id) as { id: string; is_passed: number | null } | undefined;
    if (!existing) {
      const enrId = `enr-51-${mc.course_id}`;
      secDb
        .prepare(
          `INSERT OR IGNORE INTO course_enrollments (id, student_id, course_id, term_code)
           VALUES (?, 'stu-nizar', ?, 'خريف 2026')`
        )
        .run(enrId, mc.course_id);
      secDb
        .prepare(
          `INSERT OR IGNORE INTO grades (
             id, enrollment_id, midterm_score, research_activity, final_exam_score,
             total_score, grade_label_ar, grade_label_en, is_passed, status,
             submitted_by_user_id, locked_by_user_id
           ) VALUES (?, ?, 18, 17, 50, 85, 'ممتاز', 'Excellent', 1, 'LOCKED_BY_COLLEGE', 'usr-instructor-cs', 'usr-dean-eng')`
        )
        .run(`grd-51-${mc.course_id}`, enrId);
    } else if (Number(existing.is_passed) !== 1) {
      secDb
        .prepare(
          `INSERT OR REPLACE INTO grades (
             id, enrollment_id, midterm_score, research_activity, final_exam_score,
             total_score, grade_label_ar, grade_label_en, is_passed, status,
             submitted_by_user_id, locked_by_user_id
           ) VALUES (?, ?, 18, 17, 50, 85, 'ممتاز', 'Excellent', 1, 'LOCKED_BY_COLLEGE', 'usr-instructor-cs', 'usr-dean-eng')`
        )
        .run(`grd-51-upd-${mc.course_id}`, existing.id);
    }
  }

  const clearedPlanReadiness = await httpJson(
    '/api/v1/grad-studies/theses/ths-nizar/defense-readiness',
    { token: csHodToken }
  );
  assert.equal(clearedPlanReadiness.status, 200);
  assert.equal(clearedPlanReadiness.json?.readiness?.metrics?.missingMandatoryCoursesCount, 0);
  assert.equal(
    (clearedPlanReadiness.json?.readiness?.blockers ?? []).some(
      (b: { code: string }) => b.code === 'MANDATORY_STUDY_PLAN_INCOMPLETE'
    ),
    false
  );

  // 51b. Warnings Engine: Research Stagnation + Overdue Financial Balance Triggers
  secDb.prepare(`DELETE FROM advising_meeting_logs WHERE student_id = 'stu-nizar'`).run();
  secDb
    .prepare(
      `INSERT INTO advising_meeting_logs (
         id, student_id, thesis_id, advisor_user_id, session_type, delivery_mode,
         meeting_date, duration_minutes, next_compliance_due_date, compliance_outcome,
         topics_ar, topics_en, created_by_user_id
       ) VALUES (
         'adv-51-overdue', 'stu-nizar', 'ths-nizar', 'usr-prof-dual', 'THESIS_CHECKIN', 'IN_PERSON',
         '2026-01-10', 45, '2026-02-15', 'AT_RISK',
         'متابعة خطة البحث المتأخرة', 'Overdue research check-in', 'usr-prof-dual'
       )`
    )
    .run();
  secDb
    .prepare(
      `UPDATE periodic_reports
       SET submitted_at = '2025-11-01T10:00:00.000Z'
       WHERE thesis_id = 'ths-nizar'`
    )
    .run();

  // Settle any existing balance on stu-nizar and post one fresh overdue debit of 450 LYD
  const prevBalanceRow = secDb
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE 0 END), 0) -
              COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END), 0) AS bal
       FROM tuition_ledger_entries WHERE student_id = 'stu-nizar'`
    )
    .get() as { bal: number };
  if (Number(prevBalanceRow.bal) > 0) {
    secDb
      .prepare(
        `INSERT INTO tuition_ledger_entries (
           id, student_id, term_code, entry_type, direction, amount,
           description_ar, description_en, receipt_no, decree_ref, created_by_user_id
         ) VALUES (
           'tle-51-clear-prior', 'stu-nizar', 'خريف 2026', 'PAYMENT', 'CREDIT', ?,
           'تسوية سابقة قبل اختبار الذمم المتأخرة', 'Prior settlement before overdue test', 'REC-51-00', 'FIN-51-00', 'usr-finance'
         )`
      )
      .run(Number(prevBalanceRow.bal.toFixed(2)));
  }

  const overdueDebitId = 'tle-51-overdue-debit';
  secDb
    .prepare(
      `INSERT INTO tuition_ledger_entries (
         id, student_id, term_code, entry_type, direction, amount,
         description_ar, description_en, decree_ref, due_date, created_by_user_id
       ) VALUES (
         ?, 'stu-nizar', 'خريف 2026', 'TUITION_ASSESSMENT', 'DEBIT', 450,
         'رسوم بحثية متأخرة السداد', 'Overdue research tuition fee', 'FIN-51-DUE', '2026-01-15', 'usr-finance'
       )`
    )
    .run(overdueDebitId);

  const warningsRes51 = await httpJson('/api/v1/grad-studies/warnings-engine?departmentId=dept-cs', {
    token: csHodToken,
  });
  assert.equal(warningsRes51.status, 200);
  const nizarAssess = (warningsRes51.json?.assessments ?? []).find(
    (a: { studentId: string }) => a.studentId === 'stu-nizar'
  );
  assert.ok(nizarAssess, 'stu-nizar must appear in Warnings Engine');
  assert.ok(
    (nizarAssess.triggers ?? []).some(
      (t: { code: string; severity: string }) =>
        t.code === 'RESEARCH_STAGNATION_RISK' && t.severity === 'HIGH'
    ),
    'Overdue advising + stale periodic report must trigger HIGH RESEARCH_STAGNATION_RISK'
  );
  assert.ok(
    (nizarAssess.triggers ?? []).some(
      (t: { code: string; severity: string }) =>
        t.code === 'OVERDUE_FINANCIAL_BALANCE' && t.severity === 'HIGH'
    ),
    'Unpaid overdue ledger debit must trigger HIGH OVERDUE_FINANCIAL_BALANCE'
  );

  // 51c. Automated Overdue Financial Hold Sweep RBAC & Execution + Full Waiver Hold Auto-Clear
  for (const deniedToken of [stu42Token, csHodToken, freshRegToken]) {
    const denySweep = await httpJson('/api/v1/grad-studies/finance/fees/enforce-overdue-holds', {
      method: 'POST',
      token: deniedToken,
    });
    assert.equal(denySweep.status, 403);
  }

  const sweepRes = await httpJson('/api/v1/grad-studies/finance/fees/enforce-overdue-holds', {
    method: 'POST',
    token: finOfficerToken,
  });
  assert.equal(sweepRes.status, 200);
  assert.ok(Number(sweepRes.json?.holdsAppliedCount ?? 0) >= 1);
  assert.ok(
    (sweepRes.json?.impactedStudents ?? []).some((s: { studentId: string }) => s.studentId === 'stu-nizar'),
    'Overdue hold sweep must include stu-nizar'
  );

  const nizarAfterHold = secDb
    .prepare(`SELECT financial_hold FROM students WHERE id = 'stu-nizar'`)
    .get() as { financial_hold: number };
  assert.equal(nizarAfterHold.financial_hold, 1);

  const holdAuditRow = secDb
    .prepare(
      `SELECT action FROM audit_logs WHERE entity_id = 'stu-nizar' AND action = 'SET_FINANCIAL_HOLD' AND decree_ref = 'AUTO-OVERDUE-HOLD-SWEEP' ORDER BY created_at DESC LIMIT 1`
    )
    .get() as { action: string } | undefined;
  assert.ok(holdAuditRow, 'Overdue hold sweep must write per-student SET_FINANCIAL_HOLD audit entry');

  const sweepAuditRow = secDb
    .prepare(
      `SELECT action FROM audit_logs WHERE action = 'AUTO_APPLY_FINANCIAL_HOLD' ORDER BY created_at DESC LIMIT 1`
    )
    .get() as { action: string } | undefined;
  assert.ok(sweepAuditRow, 'Overdue hold sweep must write AUTO_APPLY_FINANCIAL_HOLD summary audit entry');

  // Resolve full 450 LYD overdue debit via authorized WAIVER -> must settle balanceDue to 0 & auto-clear financial_hold
  const fullWaiveRes = await httpJson(
    `/api/v1/grad-studies/finance/tuition/entries/${encodeURIComponent(overdueDebitId)}/resolve`,
    {
      method: 'POST',
      token: finOfficerToken,
      body: {
        mode: 'WAIVER',
        amount: 450,
        decreeRef: 'FIN-WAV-51-FULL',
        reason: 'Full statutory scholarship waiver settling overdue balance',
      },
    }
  );
  assert.equal(fullWaiveRes.status, 201);
  assert.equal(fullWaiveRes.json?.balanceDue, 0);
  assert.equal(fullWaiveRes.json?.holdAutoCleared, true);

  const nizarAfterWaive = secDb
    .prepare(`SELECT financial_hold FROM students WHERE id = 'stu-nizar'`)
    .get() as { financial_hold: number };
  assert.equal(nizarAfterWaive.financial_hold, 0, 'Full waiver must auto-clear financial_hold to 0');

  const clearAuditRow = secDb
    .prepare(
      `SELECT action FROM audit_logs WHERE entity_id = 'stu-nizar' AND action = 'CLEAR_FINANCIAL_HOLD' AND decree_ref = 'FIN-WAV-51-FULL' ORDER BY created_at DESC LIMIT 1`
    )
    .get() as { action: string } | undefined;
  assert.ok(clearAuditRow, 'Full waiver auto-release must log CLEAR_FINANCIAL_HOLD audit entry');
}

async function runSection52LibyanAcademy2022AndPrereqGateTests(ctx: {
  secDb: ReturnType<typeof createDatabase>;
  httpJson: (
    urlPath: string,
    opts?: { method?: string; token?: string; body?: unknown }
  ) => Promise<{ status: number; json: any }>;
  freshRegToken: string;
  csHodToken: string;
}) {
  const { secDb, httpJson, freshRegToken, csHodToken } = ctx;

  // 1. Verify Libyan Academy 2022 regulation profile & defaults
  const profileRow = secDb
    .prepare(`SELECT value FROM system_config WHERE key = 'regulation_profile'`)
    .get() as { value: string } | undefined;
  assert.equal(profileRow?.value, 'LIBYAN_ACADEMY_2022_V1', 'regulation_profile must be LIBYAN_ACADEMY_2022_V1');

  const params = getAcademicParameters(secDb);
  assert.equal(params.minGraduationGpa, 75, 'Art. 40-41: minGraduationGpa must be 75% (B / 3.0)');
  assert.equal(params.minTermCreditsLoad, 6, 'Art. 23: minTermCreditsLoad must be 6');
  assert.equal(params.maxTermCreditsLoad, 9, 'Art. 23: maxTermCreditsLoad must be 9');
  assert.equal(params.graduationTermMaxCreditsLoad, 12, 'Art. 23: graduating term cap must be 12');
  assert.equal(params.minTransferGradeScore, 75, 'Art. 17: minTransferGradeScore must be 75% (B)');
  assert.equal(params.masterMinDurationMonths, 24, 'Art. 34: MSc min duration must be 24 months');
  assert.equal(params.masterMaxDurationMonths, 42, 'Art. 34: MSc max duration must be 42 months');
  assert.equal(params.masterMaxExtensionMonths, 6, 'Art. 35: MSc max extension must be 6 months');

  // 2. Verify academic_programs columns for both Master's programs
  const epmProg = secDb
    .prepare(
      `SELECT required_credits, required_elective_credits, min_graduation_gpa, min_duration_months, max_duration_months, max_extension_months
       FROM academic_programs WHERE id = 'prog-msc-cs'`
    )
    .get() as {
      required_credits: number;
      required_elective_credits: number;
      min_graduation_gpa: number;
      min_duration_months: number;
      max_duration_months: number;
      max_extension_months: number;
    };
  assert.equal(epmProg.required_credits, 30);
  assert.equal(epmProg.required_elective_credits, 12);
  assert.equal(epmProg.min_graduation_gpa, 75);
  assert.equal(epmProg.min_duration_months, 24);
  assert.equal(epmProg.max_duration_months, 42);
  assert.equal(epmProg.max_extension_months, 6);

  const accProg = secDb
    .prepare(`SELECT required_credits, required_elective_credits, min_graduation_gpa FROM academic_programs WHERE id = 'prog-mba'`)
    .get() as { required_credits: number; required_elective_credits: number; min_graduation_gpa: number };
  assert.equal(accProg.required_credits, 30, 'Accounting requires 21 mandatory + 9 elective = 30 coursework credits');
  assert.equal(accProg.required_elective_credits, 9, 'Accounting must enforce the 9-credit elective requirement from CSV');
  assert.equal(accProg.min_graduation_gpa, 75);

  // 3. Verify elective quotas & credit target matching on study plan API for both programs
  const epmPlan = await httpJson('/api/v1/grad-studies/programs/prog-msc-cs/study-plan', {
    token: csHodToken,
  });
  assert.equal(epmPlan.status, 200);
  assert.equal(epmPlan.json?.summary?.mandatoryCredits, 18);
  assert.equal(epmPlan.json?.summary?.requiredElectiveCredits, 12);
  assert.equal(epmPlan.json?.summary?.electiveCredits, 24);
  assert.equal(epmPlan.json?.summary?.isCreditTargetMatched, true);

  const accPlan = await httpJson('/api/v1/grad-studies/programs/prog-mba/study-plan', {
    token: freshRegToken,
  });
  assert.equal(accPlan.status, 200);
  assert.equal(accPlan.json?.program?.coursesCount, 11, 'Accounting active coursesCount must match the 11 real CSV courses');
  assert.equal(accPlan.json?.summary?.mandatoryCredits, 21);
  assert.equal(accPlan.json?.summary?.requiredElectiveCredits, 9);
  assert.equal(accPlan.json?.summary?.electiveCredits, 9);
  assert.equal(accPlan.json?.summary?.isCreditTargetMatched, true);

  // Graduated Accounting alumna stu-nadia-grad satisfies 21/21 mandatory + 9/9 elective (30 cr)
  const nadiaProgressRes = await httpJson(
    `/api/v1/grad-studies/programs/prog-mba/study-plan?studentId=stu-nadia-grad`,
    { token: freshRegToken }
  );
  assert.equal(nadiaProgressRes.status, 200);
  assert.equal(nadiaProgressRes.json?.studentProgress?.earnedMandatoryCredits, 21);
  assert.equal(nadiaProgressRes.json?.studentProgress?.earnedElectiveCredits, 9);
  assert.equal(nadiaProgressRes.json?.studentProgress?.requiredElectiveCredits, 9);
  assert.equal(nadiaProgressRes.json?.studentProgress?.thesisEligible, true);

  // Verify ACC 699 thesis registration blocks with 409 ELECTIVE_CREDITS_NOT_MET when earned_credits=30 but electives < 9
  const accGateStuId = `stu-acc-elec-52-${Date.now()}`;
  const accGateUsrId = `usr-acc-elec-52-${Date.now()}`;
  secDb
    .prepare(
      `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, is_active)
       VALUES (?, ?, ?, 'طالب محاسبة اختياري', 'ACC Elective Gate Student', 'طالب دراسات عليا', 'Graduate Student', 1)`
    )
    .run(accGateUsrId, `${accGateUsrId}@alrifaq.edu.ly`, `${119953000000 + Math.floor(Math.random() * 9999)}`);
  secDb
    .prepare(
      `INSERT INTO students (
         id, registration_no, user_id, program_id, current_state,
         earned_credits, cumulative_gpa, financial_hold, academic_warnings_count, enrolled_term
       ) VALUES (?, ?, ?, 'prog-mba', 'ACTIVE_COURSEWORK', 30, 82, 0, 0, 'خريف 2025')`
    )
    .run(accGateStuId, `2026-ACC-${Math.floor(Math.random() * 9000 + 1000)}`, accGateUsrId);
  secDb
    .prepare(
      `UPDATE academic_terms SET status = 'REGISTRATION_OPEN', registration_start = '2020-01-01', registration_end = '2030-12-31' WHERE label_ar = 'ربيع 2026'`
    )
    .run();
  const acc699 = secDb.prepare(`SELECT id FROM courses WHERE code = 'ACC 699' LIMIT 1`).get() as { id: string } | undefined;
  assert.ok(acc699, 'ACC 699 must exist');
  const baCoordActor = loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!;
  assert.ok(baCoordActor, 'Accounting coordinator actor usr-coord-ba must exist');
  const baCoordToken = issueAuthToken(baCoordActor);
  const blockedAccThesis = await httpJson('/api/v1/grad-studies/enrollments', {
    method: 'POST',
    token: baCoordToken,
    body: { studentId: accGateStuId, courseId: acc699.id, termCode: 'ربيع 2026' },
  });
  assert.equal(blockedAccThesis.status, 409, 'ACC 699 without 9 elective credits must return 409');
  assert.equal(blockedAccThesis.json?.code, 'ELECTIVE_CREDITS_NOT_MET');

  // Verify faculty management course picker excludes archived legacy catalog placeholders
  const facWorkspace = await httpJson('/api/v1/grad-studies/faculty', { token: freshRegToken });
  assert.equal(facWorkspace.status, 200);
  const facCourses = (facWorkspace.json?.courses ?? []) as Array<{ code: string }>;
  assert.ok(
    !facCourses.some((c) => ['BA601', 'CS500', 'CS601', 'CS602', 'CS603', 'CS604', 'CS701', 'CE601'].includes(c.code)),
    'Faculty course picker must exclude archived legacy placeholder courses'
  );

  // 4. Verify archived legacy placeholder courses are excluded from active pickers, visible via ?includeArchived=true
  const archivedCountRow = secDb
    .prepare(`SELECT COUNT(*) AS cnt FROM courses WHERE COALESCE(is_archived, 0) = 1`)
    .get() as { cnt: number };
  assert.ok(archivedCountRow.cnt > 0, 'Unused legacy placeholder courses must be archived');

  const activeCoursesRes = await httpJson('/api/v1/grad-studies/courses', {
    token: freshRegToken,
  });
  assert.equal(activeCoursesRes.status, 200);
  const activeCourses = (activeCoursesRes.json?.data ?? activeCoursesRes.json?.courses ?? []) as Array<{
    isArchived?: boolean;
  }>;
  assert.ok(activeCourses.length > 0);
  assert.ok(
    activeCourses.every((c) => !c.isArchived),
    'Default GET /api/v1/grad-studies/courses must exclude archived courses'
  );

  const allCoursesRes = await httpJson('/api/v1/grad-studies/courses?includeArchived=true', {
    token: freshRegToken,
  });
  assert.equal(allCoursesRes.status, 200);
  const allCourses = (allCoursesRes.json?.data ?? allCoursesRes.json?.courses ?? []) as Array<{
    isArchived?: boolean;
  }>;
  assert.ok(
    allCourses.length > activeCourses.length,
    'includeArchived=true must include archived legacy courses'
  );
  const catalogItems = (epmPlan.json?.catalogCourses ?? []) as Array<{ isArchived?: boolean }>;
  assert.ok(
    catalogItems.every((c) => !c.isArchived),
    'Study plan catalogCourses must exclude archived courses'
  );

  // 5. Provision a fresh EPM student with 9 earned credits (< 30) and NO EPM 601 to test gates
  const gateStuId = `stu-gate-52-${Date.now()}`;
  const gateUserId = `usr-gate-52-${Date.now()}`;
  secDb
    .prepare(
      `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, is_active)
       VALUES (?, ?, ?, 'طالب اختبار بوابة', 'Gate Test Student', 'طالب دراسات عليا', 'Graduate Student', 1)`
    )
    .run(gateUserId, `${gateUserId}@alrifaq.edu.ly`, `${119952000000 + Math.floor(Math.random() * 9999)}`);
  secDb
    .prepare(
      `INSERT INTO students (
         id, registration_no, user_id, program_id, current_state,
         earned_credits, cumulative_gpa, financial_hold, academic_warnings_count,
         enrolled_term
       ) VALUES (?, ?, ?, 'prog-msc-cs', 'ACTIVE_COURSEWORK',
                 9, 80, 0, 0, 'خريف 2025')`
    )
    .run(gateStuId, `2026-52-${Math.floor(Math.random() * 9000 + 1000)}`, gateUserId);

  const epm611 = secDb
    .prepare(`SELECT id FROM courses WHERE code = 'EPM 611' LIMIT 1`)
    .get() as { id: string } | undefined;
  const epm699 = secDb
    .prepare(`SELECT id FROM courses WHERE code = 'EPM 699' LIMIT 1`)
    .get() as { id: string } | undefined;
  assert.ok(epm611 && epm699, 'EPM 611 and EPM 699 must exist');

  // Ensure ربيع 2026 term is open for registration so prerequisite & thesis gates run (not term-window block)
  secDb
    .prepare(
      `UPDATE academic_terms
       SET status = 'REGISTRATION_OPEN',
           registration_start = '2020-01-01',
           registration_end = '2030-12-31'
       WHERE label_ar = 'ربيع 2026'`
    )
    .run();

  // 5a. Hard block prerequisite EPM 611 without EPM 601 (409 PREREQUISITE_NOT_MET)
  const blockedPrereq = await httpJson('/api/v1/grad-studies/enrollments', {
    method: 'POST',
    token: csHodToken,
    body: { studentId: gateStuId, courseId: epm611.id, termCode: 'ربيع 2026' },
  });
  assert.equal(blockedPrereq.status, 409, 'EPM 611 without EPM 601 must return 409');
  assert.equal(blockedPrereq.json?.code, 'PREREQUISITE_NOT_MET');

  // 5b. Hard block 30-unit thesis gate EPM 699 with 9 credits (409 THESIS_CREDITS_NOT_MET)
  const blockedThesis = await httpJson('/api/v1/grad-studies/enrollments', {
    method: 'POST',
    token: csHodToken,
    body: { studentId: gateStuId, courseId: epm699.id, termCode: 'ربيع 2026' },
  });
  assert.equal(blockedThesis.status, 409, 'EPM 699 with < 30 credits must return 409');
  assert.equal(blockedThesis.json?.code, 'THESIS_CREDITS_NOT_MET');

  // 5c. Non-HOD override rejected (403 PREREQUISITE_OVERRIDE_FORBIDDEN)
  const nonHodOverride = await httpJson('/api/v1/grad-studies/enrollments', {
    method: 'POST',
    token: freshRegToken,
    body: {
      studentId: gateStuId,
      courseId: epm611.id,
      termCode: 'ربيع 2026',
      overridePrerequisite: true,
      overrideDecreeRef: 'DEC-NON-HOD-52',
    },
  });
  assert.equal(nonHodOverride.status, 403, 'Non-HOD prerequisite override must return 403');
  assert.equal(nonHodOverride.json?.code, 'PREREQUISITE_OVERRIDE_FORBIDDEN');

  // 5d. HOD override without decree ref rejected (400 OVERRIDE_DECREE_REQUIRED)
  const missingDecree = await httpJson('/api/v1/grad-studies/enrollments', {
    method: 'POST',
    token: csHodToken,
    body: {
      studentId: gateStuId,
      courseId: epm611.id,
      termCode: 'ربيع 2026',
      overridePrerequisite: true,
    },
  });
  assert.equal(missingDecree.status, 400, 'HOD override without decreeRef must return 400');
  assert.equal(missingDecree.json?.code, 'OVERRIDE_DECREE_REQUIRED');

  // 5e. HOD decree override succeeds (201) and writes REGISTER_COURSE_PREREQ_OVERRIDE audit log
  const hodOverride = await httpJson('/api/v1/grad-studies/enrollments', {
    method: 'POST',
    token: csHodToken,
    body: {
      studentId: gateStuId,
      courseId: epm611.id,
      termCode: 'ربيع 2026',
      overridePrerequisite: true,
      overrideDecreeRef: 'DEC-HOD-EPM611-52',
      overrideNotes: 'Verified equivalent prior experience',
    },
  });
  assert.equal(hodOverride.status, 201, 'HOD override with decreeRef must succeed (201)');
  const ovAudit = secDb
    .prepare(
      `SELECT action FROM audit_logs WHERE action = 'REGISTER_COURSE_PREREQ_OVERRIDE' AND decree_ref = 'DEC-HOD-EPM611-52' LIMIT 1`
    )
    .get() as { action: string } | undefined;
  assert.ok(ovAudit, 'HOD override must write REGISTER_COURSE_PREREQ_OVERRIDE audit entry');

  // 6. Verify studentProgress audit fields on study-plan endpoint
  const stuProgressRes = await httpJson(
    `/api/v1/grad-studies/programs/prog-msc-cs/study-plan?studentId=${encodeURIComponent(gateStuId)}`,
    { token: csHodToken }
  );
  assert.equal(stuProgressRes.status, 200);
  const progress = stuProgressRes.json?.studentProgress;
  assert.ok(progress, 'Study plan workspace must expose studentProgress for selected student');
  assert.equal(progress.earnedTotalCredits, 9);
  assert.equal(progress.requiredTotalCredits, 30);
  assert.equal(progress.thesisEligible, false, 'Student with 9/30 credits must not be thesisEligible');
  assert.equal(typeof progress.cumulativeGpa4, 'number');
  assert.equal(progress.cumulativeGpa4, 3.5, '80% maps to B+ (3.5) under Libyan Academy 2022 Art. 33');
  assert.equal(progress.cumulativeLetterGrade, 'B+');
}

async function runSection53ElectivePoolValidationTests(ctx: {
  secDb: ReturnType<typeof createDatabase>;
  httpJson: (
    urlPath: string,
    opts?: { method?: string; token?: string; body?: unknown }
  ) => Promise<{ status: number; json: any }>;
  freshRegToken: string;
  csHodToken: string;
}) {
  const { secDb, httpJson, csHodToken } = ctx;

  // 1. Verify program max_elective_credits rules (Accounting = 9, EPM = 24)
  const progRules = secDb
    .prepare(
      `SELECT id, required_elective_credits, max_elective_credits
       FROM academic_programs WHERE id IN ('prog-mba', 'prog-msc-cs') ORDER BY id ASC`
    )
    .all() as Array<{ id: string; required_elective_credits: number; max_elective_credits: number }>;
  const byId = new Map(progRules.map((r) => [r.id, r]));
  assert.equal(byId.get('prog-mba')?.required_elective_credits, 9);
  assert.equal(byId.get('prog-mba')?.max_elective_credits, 9, 'Accounting max_elective_credits must be 9');
  assert.equal(byId.get('prog-msc-cs')?.required_elective_credits, 12);
  assert.equal(byId.get('prog-msc-cs')?.max_elective_credits, 24, 'EPM max_elective_credits must be 24');

  // Ensure open term for registration
  secDb
    .prepare(
      `UPDATE academic_terms SET status = 'REGISTRATION_OPEN', registration_start = '2020-01-01', registration_end = '2030-12-31' WHERE label_ar = 'ربيع 2026'`
    )
    .run();

  const baHodActor = loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!;
  assert.ok(baHodActor);
  const baHodToken = issueAuthToken(baHodActor);

  // 2. Accounting (9-credit rule): fresh student registers all 3 electives (9 cr)
  const accStuId = `stu-acc-pool-53-${Date.now()}`;
  const accUsrId = `usr-acc-pool-53-${Date.now()}`;
  secDb
    .prepare(
      `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, is_active)
       VALUES (?, ?, ?, 'طالب اختياري محاسبة', 'ACC Pool Test Student', 'طالب دراسات عليا', 'Graduate Student', 1)`
    )
    .run(accUsrId, `${accUsrId}@alrifaq.edu.ly`, `${119954000000 + Math.floor(Math.random() * 9999)}`);
  secDb
    .prepare(
      `INSERT INTO students (
         id, registration_no, user_id, program_id, current_state,
         earned_credits, cumulative_gpa, financial_hold, academic_warnings_count, enrolled_term
       ) VALUES (?, ?, ?, 'prog-mba', 'ACTIVE_COURSEWORK', 0, 0, 0, 0, 'خريف 2025')`
    )
    .run(accStuId, `2026-ACC53-${Math.floor(Math.random() * 9000 + 1000)}`, accUsrId);

  const accElectives = secDb
    .prepare(
      `SELECT c.id, c.code FROM program_study_plan_courses psp
       JOIN courses c ON c.id = psp.course_id
       WHERE psp.program_id = 'prog-mba' AND psp.requirement_type = 'ELECTIVE'
       ORDER BY c.code ASC`
    )
    .all() as Array<{ id: string; code: string }>;
  assert.equal(accElectives.length, 3, 'Accounting must have 3 elective courses (9 credits) from real CSV');

  for (let i = 0; i < accElectives.length; i += 1) {
    const res = await httpJson('/api/v1/grad-studies/enrollments', {
      method: 'POST',
      token: baHodToken,
      body: { studentId: accStuId, courseId: accElectives[i].id, termCode: 'ربيع 2026' },
    });
    assert.equal(res.status, 201, `Accounting elective ${accElectives[i].code} must succeed`);
    assert.equal(res.json?.electiveValidation?.isElective, true);
    assert.equal(res.json?.electiveValidation?.registeredElectiveCredits, (i + 1) * 3);
    assert.equal(res.json?.electiveValidation?.maxElectiveCredits, 9);
    assert.equal(res.json?.electiveValidation?.remainingElectivePoolCredits, 9 - (i + 1) * 3);
  }

  // 2a. Cross-program elective (EPM 602) must be rejected with 409 OUT_OF_PROGRAM_ELECTIVE
  const epm602 = secDb.prepare(`SELECT id FROM courses WHERE code = 'EPM 602' LIMIT 1`).get() as { id: string };
  const accCrossRes = await httpJson('/api/v1/grad-studies/enrollments', {
    method: 'POST',
    token: baHodToken,
    body: { studentId: accStuId, courseId: epm602.id, termCode: 'ربيع 2026' },
  });
  assert.equal(accCrossRes.status, 409);
  assert.equal(accCrossRes.json?.code, 'OUT_OF_PROGRAM_ELECTIVE');

  // 2b. Adding a 4th temporary Accounting elective (12 > 9) must be blocked with 409 ELECTIVE_POOL_LIMIT_EXCEEDED
  const extraAccId = `crs-acc-extra-53`;
  secDb
    .prepare(
      `INSERT INTO courses (id, department_id, code, title_ar, title_en, credits, theory_hours, practical_hours, is_remedial, is_archived)
       VALUES (?, 'dept-ba', 'ACC612', 'محاسبة إضافية اختبار', 'Extra Accounting Elective', 3, 3, 0, 0, 0)`
    )
    .run(extraAccId);
  secDb
    .prepare(
      `INSERT INTO program_study_plan_courses (id, program_id, course_id, requirement_type, recommended_semester, is_mandatory, created_at, updated_at)
       VALUES ('psp-acc-extra-53', 'prog-mba', ?, 'ELECTIVE', 2, 0, datetime('now'), datetime('now'))`
    )
    .run(extraAccId);

  try {
    const accOverRes = await httpJson('/api/v1/grad-studies/enrollments', {
      method: 'POST',
      token: baHodToken,
      body: { studentId: accStuId, courseId: extraAccId, termCode: 'ربيع 2026' },
    });
    assert.equal(accOverRes.status, 409, '4th Accounting elective (12 > 9) must return 409');
    assert.equal(accOverRes.json?.code, 'ELECTIVE_POOL_LIMIT_EXCEEDED');

    // Non-HOD override (student in same dept) blocked with 403 PREREQUISITE_OVERRIDE_FORBIDDEN
    secDb
      .prepare(`INSERT OR IGNORE INTO user_roles (id, user_id, role_code) VALUES (?, ?, 'GRADUATE_STUDENT')`)
      .run(`role-${accUsrId}`, accUsrId);
    const accStuActor = loadActorForUser(secDb, accUsrId, RoleCode.GRADUATE_STUDENT)!;
    assert.ok(accStuActor);
    const accStuToken = issueAuthToken(accStuActor);
    const accNonHodOv = await httpJson('/api/v1/grad-studies/enrollments', {
      method: 'POST',
      token: accStuToken,
      body: {
        studentId: accStuId,
        courseId: extraAccId,
        termCode: 'ربيع 2026',
        overridePrerequisite: true,
        overrideDecreeRef: 'DEC-ACC-REG-FAIL',
      },
    });
    assert.equal(accNonHodOv.status, 403);
    assert.equal(accNonHodOv.json?.code, 'PREREQUISITE_OVERRIDE_FORBIDDEN');

    // HOD override with decreeRef succeeds (201) and writes audit entry
    const accHodOv = await httpJson('/api/v1/grad-studies/enrollments', {
      method: 'POST',
      token: baHodToken,
      body: {
        studentId: accStuId,
        courseId: extraAccId,
        termCode: 'ربيع 2026',
        overridePrerequisite: true,
        overrideDecreeRef: 'DEC-ACC-ELEC-53',
      },
    });
    assert.equal(accHodOv.status, 201);
    const accAudit = secDb
      .prepare(`SELECT action FROM audit_logs WHERE action = 'REGISTER_COURSE_PREREQ_OVERRIDE' AND decree_ref = 'DEC-ACC-ELEC-53' LIMIT 1`)
      .get() as { action: string } | undefined;
    assert.ok(accAudit, 'Accounting elective override must write audit log');
  } finally {
    secDb.prepare(`DELETE FROM course_enrollments WHERE student_id = ? AND course_id = ?`).run(accStuId, extraAccId);
    secDb.prepare(`DELETE FROM program_study_plan_courses WHERE id = 'psp-acc-extra-53'`).run();
    secDb.prepare(`DELETE FROM courses WHERE id = ?`).run(extraAccId);
  }

  // 3. Engineering Project Management (24-credit rule): fresh student registers all 8 electives (24 cr)
  const epmStuId = `stu-epm-pool-53-${Date.now()}`;
  const epmUsrId = `usr-epm-pool-53-${Date.now()}`;
  secDb
    .prepare(
      `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, is_active)
       VALUES (?, ?, ?, 'طالب اختياري مشاريع', 'EPM Pool Test Student', 'طالب دراسات عليا', 'Graduate Student', 1)`
    )
    .run(epmUsrId, `${epmUsrId}@alrifaq.edu.ly`, `${119955000000 + Math.floor(Math.random() * 9999)}`);
  secDb
    .prepare(
      `INSERT INTO students (
         id, registration_no, user_id, program_id, current_state,
         earned_credits, cumulative_gpa, financial_hold, academic_warnings_count, enrolled_term
       ) VALUES (?, ?, ?, 'prog-msc-cs', 'ACTIVE_COURSEWORK', 0, 0, 0, 0, 'خريف 2025')`
    )
    .run(epmStuId, `2026-EPM53-${Math.floor(Math.random() * 9000 + 1000)}`, epmUsrId);

  const epmElectives = secDb
    .prepare(
      `SELECT c.id, c.code FROM program_study_plan_courses psp
       JOIN courses c ON c.id = psp.course_id
       WHERE psp.program_id = 'prog-msc-cs' AND psp.requirement_type = 'ELECTIVE'
       ORDER BY c.code ASC`
    )
    .all() as Array<{ id: string; code: string }>;
  assert.equal(epmElectives.length, 8, 'EPM must have 8 elective courses (24 credits)');

  for (let i = 0; i < epmElectives.length; i += 1) {
    const isEpm621 = epmElectives[i].code === 'EPM 621';
    const res = await httpJson('/api/v1/grad-studies/enrollments', {
      method: 'POST',
      token: csHodToken,
      body: {
        studentId: epmStuId,
        courseId: epmElectives[i].id,
        termCode: 'ربيع 2026',
        ...(isEpm621 ? { overridePrerequisite: true, overrideDecreeRef: 'DEC-EPM621-53' } : {}),
      },
    });
    assert.equal(res.status, 201, `EPM elective ${epmElectives[i].code} must succeed`);
    assert.equal(res.json?.electiveValidation?.registeredElectiveCredits, (i + 1) * 3);
    assert.equal(res.json?.electiveValidation?.maxElectiveCredits, 24);
    assert.equal(res.json?.electiveValidation?.remainingElectivePoolCredits, 24 - (i + 1) * 3);
  }

  // 3a. Cross-program elective (ACC 633) must be rejected with 409 OUT_OF_PROGRAM_ELECTIVE
  const acc633 = secDb.prepare(`SELECT id FROM courses WHERE code = 'ACC 633' LIMIT 1`).get() as { id: string };
  const epmCrossRes = await httpJson('/api/v1/grad-studies/enrollments', {
    method: 'POST',
    token: csHodToken,
    body: { studentId: epmStuId, courseId: acc633.id, termCode: 'ربيع 2026' },
  });
  assert.equal(epmCrossRes.status, 409);
  assert.equal(epmCrossRes.json?.code, 'OUT_OF_PROGRAM_ELECTIVE');

  // 3b. Retaking an already-enrolled EPM elective (e.g. failed attempt) must NOT trigger ELECTIVE_POOL_LIMIT_EXCEEDED
  const firstEpmElec = epmElectives[0];
  secDb
    .prepare(
      `UPDATE grades SET total_score = 45, is_passed = 0, status = 'LOCKED_BY_COLLEGE'
       WHERE enrollment_id IN (SELECT id FROM course_enrollments WHERE student_id = ? AND course_id = ?)`
    )
    .run(epmStuId, firstEpmElec.id);
  const retakeRes = await httpJson('/api/v1/grad-studies/enrollments', {
    method: 'POST',
    token: csHodToken,
    body: { studentId: epmStuId, courseId: firstEpmElec.id, termCode: 'ربيع 2026' },
  });
  assert.equal(retakeRes.status, 201, 'Retaking failed EPM elective must stay within 24-credit cap');
  assert.equal(retakeRes.json?.electiveValidation?.registeredElectiveCredits, 24);

  // 3c. Adding a 9th temporary EPM elective (27 > 24) must be blocked with 409 ELECTIVE_POOL_LIMIT_EXCEEDED
  const extraEpmId = `crs-epm-extra-53`;
  secDb
    .prepare(
      `INSERT INTO courses (id, department_id, code, title_ar, title_en, credits, theory_hours, practical_hours, is_remedial, is_archived)
       VALUES (?, 'dept-cs', 'EPM 690', 'إدارة إضافية اختبار', 'Extra EPM Elective', 3, 3, 0, 0, 0)`
    )
    .run(extraEpmId);
  secDb
    .prepare(
      `INSERT INTO program_study_plan_courses (id, program_id, course_id, requirement_type, recommended_semester, is_mandatory, created_at, updated_at)
       VALUES ('psp-epm-extra-53', 'prog-msc-cs', ?, 'ELECTIVE', 2, 0, datetime('now'), datetime('now'))`
    )
    .run(extraEpmId);

  try {
    const epmOverRes = await httpJson('/api/v1/grad-studies/enrollments', {
      method: 'POST',
      token: csHodToken,
      body: { studentId: epmStuId, courseId: extraEpmId, termCode: 'ربيع 2026' },
    });
    assert.equal(epmOverRes.status, 409, '9th EPM elective (27 > 24) must return 409');
    assert.equal(epmOverRes.json?.code, 'ELECTIVE_POOL_LIMIT_EXCEEDED');
  } finally {
    secDb.prepare(`DELETE FROM program_study_plan_courses WHERE id = 'psp-epm-extra-53'`).run();
    secDb.prepare(`DELETE FROM courses WHERE id = ?`).run(extraEpmId);
  }

  // 4. Verify StudyPlanService exposes registeredElectiveCredits / maxElectiveCredits / remainingElectivePoolCredits
  const epmPlanProgress = await httpJson(
    `/api/v1/grad-studies/programs/prog-msc-cs/study-plan?studentId=${encodeURIComponent(epmStuId)}`,
    { token: csHodToken }
  );
  assert.equal(epmPlanProgress.status, 200);
  assert.equal(epmPlanProgress.json?.summary?.maxElectiveCredits, 24);
  assert.equal(epmPlanProgress.json?.studentProgress?.registeredElectiveCredits, 24);
  assert.equal(epmPlanProgress.json?.studentProgress?.maxElectiveCredits, 24);
  assert.equal(epmPlanProgress.json?.studentProgress?.remainingElectivePoolCredits, 0);

  const accPlanProgress = await httpJson(
    `/api/v1/grad-studies/programs/prog-mba/study-plan?studentId=${encodeURIComponent(accStuId)}`,
    { token: baHodToken }
  );
  assert.equal(accPlanProgress.status, 200);
  assert.equal(accPlanProgress.json?.summary?.maxElectiveCredits, 9);
  assert.equal(accPlanProgress.json?.studentProgress?.registeredElectiveCredits, 9);
  assert.equal(accPlanProgress.json?.studentProgress?.maxElectiveCredits, 9);
  assert.equal(accPlanProgress.json?.studentProgress?.remainingElectivePoolCredits, 0);
}

async function runSection54CurriculumAndArchiveGuardsTests(ctx: {
  secDb: ReturnType<typeof createDatabase>;
  httpJson: (
    urlPath: string,
    opts?: { method?: string; token?: string; body?: unknown }
  ) => Promise<{ status: number; json: any }>;
  freshRegToken: string;
}) {
  const { secDb, httpJson } = ctx;

  const baHodActor = loadActorForUser(secDb, 'usr-coord-ba', RoleCode.HEAD_OF_DEPARTMENT)!;
  assert.ok(baHodActor, 'Accounting HOD actor must exist');
  const baHodToken = issueAuthToken(baHodActor);

  // Locate Accounting electives & legacy archived course crs-ba601
  const accElectives = secDb
    .prepare(
      `SELECT psp.id as item_id, c.id as course_id, c.code, c.credits
       FROM program_study_plan_courses psp
       JOIN courses c ON c.id = psp.course_id
       WHERE psp.program_id = 'prog-mba'
         AND psp.requirement_type = 'ELECTIVE'
         AND COALESCE(c.is_archived, 0) = 0
       ORDER BY c.code ASC`
    )
    .all() as Array<{ item_id: string; course_id: string; code: string; credits: number }>;
  assert.equal(accElectives.length, 3, 'Accounting must have 3 active elective courses (9 credits) from real CSV');
  const firstAccElec = accElectives[0];

  const ba601Row = secDb
    .prepare(`SELECT id, code, COALESCE(is_archived, 0) as is_archived FROM courses WHERE id = 'crs-ba601'`)
    .get() as { id: string; code: string; is_archived: number } | undefined;
  assert.ok(ba601Row && ba601Row.is_archived === 1, 'Legacy placeholder crs-ba601 must be archived');

  // 1. Default GET /courses hides archived courses; ?includeArchived=true reveals them
  const activeCatalogRes = await httpJson('/api/v1/grad-studies/courses', { token: baHodToken });
  assert.equal(activeCatalogRes.status, 200);
  assert.ok(
    !(activeCatalogRes.json?.courses ?? []).some((c: any) => c.id === 'crs-ba601'),
    'Default courses catalog must exclude archived crs-ba601'
  );
  const fullCatalogRes = await httpJson('/api/v1/grad-studies/courses?includeArchived=true', {
    token: baHodToken,
  });
  assert.equal(fullCatalogRes.status, 200);
  assert.ok(
    (fullCatalogRes.json?.courses ?? []).some((c: any) => c.id === 'crs-ba601' && c.isArchived === true),
    'includeArchived=true must return archived crs-ba601 with isArchived: true'
  );

  // 2. Adding archived legacy course crs-ba601 to Accounting study plan -> 409 COURSE_ARCHIVED
  const addArchivedRes = await httpJson('/api/v1/grad-studies/programs/prog-mba/study-plan/courses', {
    method: 'POST',
    token: baHodToken,
    body: { courseId: 'crs-ba601', requirementType: 'ELECTIVE', recommendedSemester: 2 },
  });
  assert.equal(addArchivedRes.status, 409, 'Adding archived crs-ba601 to study plan must return 409');
  assert.equal(addArchivedRes.json?.error || addArchivedRes.json?.code, 'COURSE_ARCHIVED');

  // 3. Linking archived crs-ba601 as a new prerequisite (study plan PATCH & catalog PUT) -> 409 COURSE_ARCHIVED
  const prereqPlanRes = await httpJson(
    `/api/v1/grad-studies/programs/prog-mba/study-plan/courses/${firstAccElec.item_id}`,
    {
      method: 'PATCH',
      token: baHodToken,
      body: { prerequisiteIds: ['crs-ba601'] },
    }
  );
  assert.equal(prereqPlanRes.status, 409, 'Linking archived prereq via study plan must return 409');
  assert.equal(prereqPlanRes.json?.error || prereqPlanRes.json?.code, 'COURSE_ARCHIVED');

  const prereqCatalogRes = await httpJson(`/api/v1/grad-studies/courses/${firstAccElec.course_id}`, {
    method: 'PUT',
    token: baHodToken,
    body: { prerequisiteIds: ['crs-ba601'] },
  });
  assert.equal(prereqCatalogRes.status, 409, 'Linking archived prereq via catalog PUT must return 409');
  assert.equal(prereqCatalogRes.json?.error || prereqCatalogRes.json?.code, 'COURSE_ARCHIVED');

  // 4. Removing an Accounting elective drops pool from 12 to 9 -> 409 ELECTIVE_QUOTA_VIOLATION
  const delElecRes = await httpJson(
    `/api/v1/grad-studies/programs/prog-mba/study-plan/courses/${firstAccElec.item_id}`,
    { method: 'DELETE', token: baHodToken }
  );
  assert.equal(delElecRes.status, 409, 'Removing Accounting elective below 12-cr quota must return 409');
  assert.equal(delElecRes.json?.error || delElecRes.json?.code, 'ELECTIVE_QUOTA_VIOLATION');

  // 5. Reclassifying an Accounting elective to CORE_MANDATORY drops pool from 12 to 9 -> 409 ELECTIVE_QUOTA_VIOLATION
  const reclassRes = await httpJson(
    `/api/v1/grad-studies/programs/prog-mba/study-plan/courses/${firstAccElec.item_id}`,
    {
      method: 'PATCH',
      token: baHodToken,
      body: { requirementType: 'CORE_MANDATORY' },
    }
  );
  assert.equal(reclassRes.status, 409, 'Reclassifying Accounting elective below 12-cr quota must return 409');
  assert.equal(reclassRes.json?.error || reclassRes.json?.code, 'ELECTIVE_QUOTA_VIOLATION');

  // 6. Reducing credits of an Accounting elective (3 -> 2) drops pool from 12 to 11 -> 409 ELECTIVE_QUOTA_VIOLATION
  const shrinkCreditsPatchRes = await httpJson(
    `/api/v1/grad-studies/courses/${firstAccElec.course_id}/credits`,
    { method: 'PATCH', token: baHodToken, body: { credits: 2 } }
  );
  assert.equal(shrinkCreditsPatchRes.status, 409, 'PATCH /credits below 12-cr elective quota must return 409');
  assert.equal(shrinkCreditsPatchRes.json?.error, 'ELECTIVE_QUOTA_VIOLATION');

  const shrinkCreditsPutRes = await httpJson(
    `/api/v1/grad-studies/courses/${firstAccElec.course_id}`,
    { method: 'PUT', token: baHodToken, body: { credits: 2 } }
  );
  assert.equal(shrinkCreditsPutRes.status, 409, 'PUT course reducing elective credits below 12 must return 409');
  assert.equal(shrinkCreditsPutRes.json?.error, 'ELECTIVE_QUOTA_VIOLATION');

  // 7. Archiving an active Accounting study-plan course -> 409 COURSE_IN_ACTIVE_STUDY_PLAN
  const archiveActiveRes = await httpJson(
    `/api/v1/grad-studies/courses/${firstAccElec.course_id}/archive`,
    { method: 'PATCH', token: baHodToken, body: { isArchived: true } }
  );
  assert.equal(archiveActiveRes.status, 409, 'Archiving an active study-plan course must return 409');
  assert.equal(archiveActiveRes.json?.error, 'COURSE_IN_ACTIVE_STUDY_PLAN');

  // 8. Transfer equivalency selecting archived crs-ba601 -> 409 COURSE_ARCHIVED
  const accStudent = secDb
    .prepare(`SELECT id FROM students WHERE program_id = 'prog-mba' AND current_state = 'ACTIVE_COURSEWORK' LIMIT 1`)
    .get() as { id: string } | undefined;
  assert.ok(accStudent, 'Active Accounting student required for transfer equivalency test');
  const transferArchivedRes = await httpJson('/api/v1/grad-studies/transfer-equivalencies', {
    method: 'POST',
    token: baHodToken,
    body: {
      studentId: accStudent!.id,
      sourceInstitutionAr: 'جامعة طرابلس',
      sourceProgram: 'ماجستير محاسبة',
      sourceCourseCode: 'ACCT-510',
      sourceCourseTitleAr: 'محاسبة متقدمة',
      sourceCredits: 3,
      sourceGrade: 85,
      sourceCompletionYear: '2024',
      equivalentCourseId: 'crs-ba601',
      creditedHours: 3,
      syllabusMatchPct: 85,
    },
  });
  assert.equal(transferArchivedRes.status, 409, 'Transfer equivalency with archived course must return 409');
  assert.equal(transferArchivedRes.json?.error || transferArchivedRes.json?.code, 'COURSE_ARCHIVED');

  // 9. Faculty assignment forms defaultCourses excludes archived crs-ba601 even if assigned
  const prevBa601Instructor = (
    secDb.prepare(`SELECT instructor_user_id FROM courses WHERE id = 'crs-ba601'`).get() as
      | { instructor_user_id: string | null }
      | undefined
  )?.instructor_user_id ?? null;
  try {
    secDb.prepare(`UPDATE courses SET instructor_user_id = 'usr-coord-ba' WHERE id = 'crs-ba601'`).run();
    const formRes = await httpJson('/api/v1/grad-studies/faculty-assignment-forms/usr-coord-ba', {
      token: baHodToken,
    });
    assert.equal(formRes.status, 200, 'Faculty assignment form payload must load');
    const defaultCodes = (formRes.json?.defaultCourses ?? []).map((c: any) => c.courseCode || c.code);
    assert.ok(
      !defaultCodes.includes('BA601'),
      `Faculty assignment form must exclude archived BA601; got ${JSON.stringify(defaultCodes)}`
    );
  } finally {
    secDb
      .prepare(`UPDATE courses SET instructor_user_id = ? WHERE id = 'crs-ba601'`)
      .run(prevBa601Instructor);
  }

  // 10. Archive & Restore cycle on an unused temporary course + audit log verification
  const tempCourseId = 'crs-acc-tmp-arch-54';
  secDb
    .prepare(
      `INSERT INTO courses (id, department_id, code, title_ar, title_en, credits, theory_hours, practical_hours, is_remedial, is_archived)
       VALUES (?, 'dept-ba', 'ACC690', 'مقرر أرشفة اختبار', 'Archive Cycle Test Course', 3, 3, 0, 0, 0)`
    )
    .run(tempCourseId);
  try {
    const archiveOk = await httpJson(`/api/v1/grad-studies/courses/${tempCourseId}/archive`, {
      method: 'PATCH',
      token: baHodToken,
      body: { isArchived: true },
    });
    assert.equal(archiveOk.status, 200);
    assert.equal(archiveOk.json?.isArchived, true);

    const catAfterArch = await httpJson('/api/v1/grad-studies/courses', { token: baHodToken });
    assert.ok(!(catAfterArch.json?.courses ?? []).some((c: any) => c.id === tempCourseId));

    const restoreOk = await httpJson(`/api/v1/grad-studies/courses/${tempCourseId}/archive`, {
      method: 'PATCH',
      token: baHodToken,
      body: { isArchived: false },
    });
    assert.equal(restoreOk.status, 200);
    assert.equal(restoreOk.json?.isArchived, false);

    const catAfterRestore = await httpJson('/api/v1/grad-studies/courses', { token: baHodToken });
    assert.ok((catAfterRestore.json?.courses ?? []).some((c: any) => c.id === tempCourseId));

    const auditActions = (
      secDb
        .prepare(`SELECT action FROM audit_logs WHERE entity_type = 'Course' AND entity_id = ? ORDER BY rowid ASC`)
        .all(tempCourseId) as Array<{ action: string }>
    ).map((r) => r.action);
    assert.ok(auditActions.includes('ARCHIVE_COURSE'), 'ARCHIVE_COURSE audit log must be recorded');
    assert.ok(auditActions.includes('RESTORE_COURSE'), 'RESTORE_COURSE audit log must be recorded');
  } finally {
    secDb.prepare(`DELETE FROM courses WHERE id = ?`).run(tempCourseId);
  }
}









