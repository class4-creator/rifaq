export type Locale = 'ar-LY' | 'en-US';

export enum DegreeTrack {
  HIGH_DIPLOMA_MASTERS = 'HIGH_DIPLOMA_MASTERS',
  DOCTORATE = 'DOCTORATE',
}

export enum RoleCode {
  SYSTEM_ADMIN = 'SYSTEM_ADMIN',
  UNIVERSITY_VP_ACADEMIC = 'UNIVERSITY_VP_ACADEMIC',
  UNIVERSITY_GRAD_DIRECTOR = 'UNIVERSITY_GRAD_DIRECTOR',
  COLLEGE_DEAN_GRAD_CHAIR = 'COLLEGE_DEAN_GRAD_CHAIR',
  HEAD_OF_DEPARTMENT = 'HEAD_OF_DEPARTMENT',
  GRAD_REGISTRAR = 'GRAD_REGISTRAR',
  COURSE_INSTRUCTOR = 'COURSE_INSTRUCTOR',
  GRADE_REVIEW_COMMITTEE = 'GRADE_REVIEW_COMMITTEE',
  ACADEMIC_SUPERVISOR = 'ACADEMIC_SUPERVISOR',
  DEFENSE_COMMITTEE = 'DEFENSE_COMMITTEE',
  FINANCE_OFFICER = 'FINANCE_OFFICER',
  GRADUATE_STUDENT = 'GRADUATE_STUDENT',
  QUALITY_ASSURANCE_OFFICER = 'QUALITY_ASSURANCE_OFFICER',
}

export enum ScopeLevel {
  UNIVERSITY = 'UNIVERSITY',
  COLLEGE = 'COLLEGE',
  DEPARTMENT = 'DEPARTMENT',
  COURSE = 'COURSE',
  THESIS = 'THESIS',
}

export enum StudentLifecycleState {
  APPLICANT = 'APPLICANT',
  ADMITTED_PROVISIONAL = 'ADMITTED_PROVISIONAL',
  ENROLLED_REMEDIAL = 'ENROLLED_REMEDIAL',
  ACTIVE_COURSEWORK = 'ACTIVE_COURSEWORK',
  COMPREHENSIVE_EXAM_PENDING = 'COMPREHENSIVE_EXAM_PENDING',
  THESIS_PROPOSAL_PENDING = 'THESIS_PROPOSAL_PENDING',
  ACTIVE_RESEARCH = 'ACTIVE_RESEARCH',
  DEFENSE_SCHEDULED = 'DEFENSE_SCHEDULED',
  DEFENSE_MINOR_REVISIONS = 'DEFENSE_MINOR_REVISIONS',
  DEFENSE_MAJOR_REVISIONS = 'DEFENSE_MAJOR_REVISIONS',
  SUSPENDED = 'SUSPENDED',
  INTERRUPTED = 'INTERRUPTED',
  GRADUATED = 'GRADUATED',
  DISMISSED_ACADEMIC = 'DISMISSED_ACADEMIC',
  DISMISSED_PLAGIARISM = 'DISMISSED_PLAGIARISM',
  WITHDRAWN = 'WITHDRAWN',
}

export enum GradeStatus {
  DRAFT = 'DRAFT',
  SUBMITTED_BY_INSTRUCTOR = 'SUBMITTED_BY_INSTRUCTOR',
  APPROVED_BY_DEPT = 'APPROVED_BY_DEPT',
  LOCKED_BY_COLLEGE = 'LOCKED_BY_COLLEGE',
  UNDER_OBJECTIVE_REVIEW = 'UNDER_OBJECTIVE_REVIEW',
}

export enum DefenseVerdict {
  APPROVED_AS_IS = 'APPROVED_AS_IS',
  APPROVED_MINOR_REVISIONS = 'APPROVED_MINOR_REVISIONS',
  RESUBMIT_MAJOR_REVISIONS = 'RESUBMIT_MAJOR_REVISIONS',
  REJECTED = 'REJECTED',
  REJECTED_PLAGIARISM = 'REJECTED_PLAGIARISM',
}

export type ReportFormType =
  | 'official_transcript'
  | 'graduation_certificate'
  | 'enrollment_certificate'
  | 'thesis_proposal_form'
  | 'periodic_progress_report'
  | 'defense_committee_formation'
  | 'defense_verdict_minutes'
  | 'course_results_roster'
  | 'batch_student_profiles'
  | 'student_profile_credential'
  | 'suspension_request_form'
  | 'course_withdrawal_form'
  | 'incomplete_course_form'
  | 'file_withdrawal_form'
  | 'faculty_assignment_303'
  | 'faculty_comprehensive_assignment';

export interface ReportFormMeta {
  termCode?: string;
  courseId?: string;
  courseCode?: string;
  courseTitleAr?: string;
  courseTitleEn?: string;
  courseCredits?: number;
  withdrawalScope?: 'COURSE' | 'SEMESTER';
  suspensionTerms?: number;
  incompleteDeadline?: string;
  reason?: string;
  clearanceNotes?: string;
  midtermScore?: number | 'MASKED_FINANCIAL_HOLD';
  researchActivity?: number | 'MASKED_FINANCIAL_HOLD';
  hasApprovedExcuse?: boolean;
  absencePercentage?: number;
  isReissue?: boolean;
  reissueRequestId?: string;
  reissueDocScope?: DocumentReissueType;
  reissueFeeAmount?: number;
  reissueCurrency?: string;
  financeReceiptNo?: string;
  copyCount?: number;
}

export type RoleCategory =
  | 'ADMIN'
  | 'GOVERNANCE'
  | 'ACADEMIC'
  | 'REGISTRAR'
  | 'FINANCE'
  | 'STUDENT';

export interface RoleDefinition {
  code: string;
  nameAr: string;
  nameEn: string;
  descriptionAr?: string;
  descriptionEn?: string;
  category: RoleCategory | string;
  isSystem: boolean;
  isReadOnly: boolean;
  baseRoleCode: string | null;
  permissionCodes?: string[];
  usersCount?: number;
  createdAt?: string;
}

export interface UserRoleInfo {
  id: string;
  roleCode: RoleCode | string;
  expiresAt: string | null;
  baseRoleCode?: string | null;
  isReadOnly?: boolean;
  nameAr?: string;
  nameEn?: string;
}

export interface UserScopeInfo {
  id: string;
  scopeLevel: ScopeLevel;
  targetId: string;
  targetNameAr?: string;
  targetNameEn?: string;
}

export type PermissionEffect = 'ALLOW' | 'DENY';

export type PermissionCategory =
  | 'ACADEMIC'
  | 'LIFECYCLE'
  | 'RESEARCH'
  | 'REGISTRAR'
  | 'FINANCE'
  | 'ADMIN'
  | 'CUSTOM';

export interface PermissionDefinition {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  category: PermissionCategory;
  descriptionAr: string;
  descriptionEn: string;
  isSystem: boolean;
  defaultRoles: (RoleCode | string)[];
  overrideUsersCount?: number;
  createdAt?: string;
}

export interface UserPermissionOverride {
  id: string;
  permissionCode: string;
  effect: PermissionEffect;
  expiresAt: string | null;
  notes: string | null;
}

export interface AuthUser {
  id?: string;
  userId?: string;
  email: string;
  nationalId?: string;
  phoneNumber?: string;
  isActive?: boolean;
  fullNameAr: string;
  fullNameEn: string;
  academicRankAr?: string;
  academicRankEn?: string;
  activeRole: RoleCode;
  activeRoleMeta?: {
    nameAr: string;
    nameEn: string;
    baseRoleCode: string | null;
    isReadOnly: boolean;
  };
  roles: UserRoleInfo[];
  scopes: UserScopeInfo[];
  linkedStudentId?: string | null;
  hasVerifiedMfa?: boolean;
  effectivePermissions?: string[];
  permissionOverrides?: UserPermissionOverride[];
}

export interface AcademicProgram {
  id: string;
  departmentId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  degreeTrack: DegreeTrack;
  requiredCredits: number;
  requiredElectiveCredits?: number;
  maxElectiveCredits?: number;
  minCoursePassGrade: number;
  minGraduationGpa: number;
  minDurationMonths: number;
  maxDurationMonths: number;
  maxExtensionMonths: number;
  maxSuspensionTerms: number;
  maxRetakeCreditsCap: number;
}

export interface AcademicProgramRecord extends AcademicProgram {
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
  studentsCount: number;
  activeStudentsCount: number;
  coursesCount: number;
  applicationsCount: number;
  studyPlanCoursesCount?: number;
  studyPlanCredits?: number;
}

export interface StudentRecord {
  id: string;
  registrationNo: string;
  userId: string;
  fullNameAr: string;
  fullNameEn: string;
  nationalId: string;
  programId: string;
  programNameAr: string;
  programNameEn: string;
  degreeTrack: DegreeTrack;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
  currentState: StudentLifecycleState;
  cumulativeGpa: number | 'MASKED_FINANCIAL_HOLD';
  gpaIntegrityVerified?: boolean;
  lockedCoursesCount?: number;
  earnedCredits: number;
  requiredCredits: number;
  retakenCreditsUsed: number;
  maxRetakeCreditsCap: number;
  academicWarningsCount: number;
  usedSuspensionTerms: number;
  maxSuspensionTerms: number;
  consecutiveInterrupted: number;
  comprehensiveExamPassed: boolean;
  financialHold: boolean;
  enrolledTerm: string;
  minGraduationGpa: number;
  minCoursePassGrade: number;
  email?: string;
  phoneNumber?: string | null;
  clearanceCompleted?: boolean;
  clearanceCompletedAt?: string | null;
  clearanceDecreeRef?: string | null;
  clearanceNotes?: string | null;
  feeBalanceDue?: number;
}

export interface GraduationEligibilityChecks {
  isGraduated: boolean;
  requirementsCompleted: boolean;
  gradesApproved: boolean;
  feesPaidInFull: boolean;
  clearanceCompleted: boolean;
}

export interface GraduationEligibilityDetails {
  earnedCredits: number;
  requiredCredits: number;
  cumulativeGpa: number;
  minGraduationGpa: number;
  unpassedRemedialCount: number;
  activeAttendanceBarringCount: number;
  comprehensiveExamRequired: boolean;
  comprehensiveExamPassed: boolean;
  thesisExists: boolean;
  thesisProposalApproved: boolean;
  thesisVerdict: DefenseVerdict | string | null;
  revisionsCompleted: boolean;
  plagiarismPct: number | null;
  maxPlagiarismPct: number;
  totalGradesCount: number;
  unlockedGradesCount: number;
  pendingGradeOverridesCount: number;
  financialHold: boolean;
  tuitionBalanceDue: number;
  unpaidReissueRequestsCount: number;
  missingMandatoryCoursesCount: number;
  clearanceCompleted: boolean;
  clearanceCompletedAt: string | null;
  clearanceDecreeRef: string | null;
  clearanceNotes: string | null;
}

export interface GraduationEligibilityStatus {
  studentId: string;
  eligible: boolean;
  checks: GraduationEligibilityChecks;
  details: GraduationEligibilityDetails;
  blockersAr: string[];
  blockersEn: string[];
}

export interface GradeAttendancePetitionSummary {
  excuseId: string;
  category: AttendanceExcuseCategory;
  status: AttendanceExcuseStatus;
  details: string;
  attachmentRef: string | null;
  startDate: string;
  endDate: string;
  affectedCount: number;
  hasCertificate: boolean;
  certificateFileName: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface GradeRow {
  gradeId: string;
  enrollmentId: string;
  studentId: string;
  studentRegNo: string;
  studentNameAr: string;
  studentNameEn: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  courseId: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  credits: number;
  isRemedial: boolean;
  termCode: string;
  attemptNumber: number;
  isRetakeForImprovement: boolean;
  absencePercentage: number;
  hasApprovedExcuse: boolean;
  isBarredFromExam: boolean;
  midtermScore: number | 'MASKED_FINANCIAL_HOLD';
  researchActivity: number | 'MASKED_FINANCIAL_HOLD';
  finalExamScore: number | 'MASKED_FINANCIAL_HOLD';
  totalScore: number | 'MASKED_FINANCIAL_HOLD';
  gradeLabelAr: string;
  gradeLabelEn: string;
  letterGrade?: string;
  isPassed: boolean | null;
  status: GradeStatus;
  lockedAt: string | null;
  decreeRef: string | null;
  financialHold?: boolean;
  attendancePetitions?: GradeAttendancePetitionSummary[];
}

export type GradeOverrideRequestStatus = 'PENDING_DEPT_APPROVAL' | 'APPROVED' | 'REJECTED';

export interface GradeOverrideRequest {
  id: string;
  gradeId: string;
  enrollmentId: string;
  courseId: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  termCode: string;
  studentId: string;
  studentRegNo: string;
  studentNameAr: string;
  studentNameEn: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  requestedByUserId: string;
  requestedByNameAr: string;
  requestedByNameEn: string;
  previousStatus: GradeStatus;
  currentMidtermScore: number;
  currentResearchActivity: number;
  currentFinalExamScore: number;
  currentTotalScore: number;
  proposedMidtermScore: number | null;
  proposedResearchActivity: number | null;
  proposedFinalExamScore: number | null;
  proposedTotalScore: number | null;
  reason: string;
  status: GradeOverrideRequestStatus;
  notifiedHodCount: number;
  notifiedHodNames: string[];
  reviewedByUserId: string | null;
  reviewedByNameAr: string | null;
  reviewedByNameEn: string | null;
  reviewerNotes: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface LifecycleTransitionLog {
  id: string;
  studentId: string;
  fromState: StudentLifecycleState;
  toState: StudentLifecycleState;
  eventName: string;
  decreeRef: string | null;
  notes: string | null;
  actorNameAr: string;
  actorNameEn: string;
  actorRole: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  userId: string;
  actorNameAr: string;
  actorNameEn: string;
  roleUsed: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  decreeRef: string | null;
  ipAddress: string;
  createdAt: string;
}

export type MasterMidtermEvalStatus =
  | 'PENDING'
  | 'PASSED'
  | 'REMEDIATION_REQUIRED'
  | 'FAILED';

export interface ThesisRecord {
  id: string;
  studentId: string;
  titleAr: string;
  titleEn: string;
  proposalApprovedAt: string | null;
  plagiarismPct: number | null;
  isReadyForDefense: boolean;
  defenseDate: string | null;
  defenseVenue?: string | null;
  defenseNotes?: string | null;
  revisionsCompletedAt?: string | null;
  revisionsDecreeRef?: string | null;
  verdict: DefenseVerdict | null;
  decreeRef: string | null;
  midtermEvalStatus?: MasterMidtermEvalStatus;
  midtermEvalScore?: number | null;
  midtermEvalDate?: string | null;
  midtermEvalDecreeRef?: string | null;
  midtermEvalRemarksAr?: string | null;
  midtermEvalRemarksEn?: string | null;
  midtermEvalByNameAr?: string | null;
  midtermEvalByNameEn?: string | null;
  supervisors: {
    id: string;
    nameAr: string;
    nameEn: string;
    academicRankAr: string;
    academicRankEn: string;
    roleType: 'PRIMARY' | 'CO_SUPERVISOR';
  }[];
  periodicReports: {
    id: string;
    reportTerm: string;
    completionPct: number;
    isSatisfactory: boolean;
    remarksAr: string;
    remarksEn: string;
    submittedAt: string;
  }[];
  defenseCommittee: {
    id: string;
    memberNameAr: string;
    memberNameEn: string;
    affiliationAr: string;
    affiliationEn: string;
    roleLabel: 'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR';
    expiresAt: string | null;
  }[];
}

export interface StudentRequestItem {
  id: string;
  studentId: string;
  studentNameAr: string;
  studentNameEn: string;
  registrationNo: string;
  requestType:
    | 'COURSE_RETAKE'
    | 'OBJECTIVE_GRADE_REVIEW'
    | 'OBJECTIVE_REVIEW'
    | 'SEMESTER_SUSPENSION'
    | 'COURSE_WITHDRAWAL'
    | 'THESIS_EXTENSION'
    | 'REINSTATE_INQUIRY'
    | 'OTHER';
  targetId: string | null;
  details: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
}

export interface VerifiedDocumentPayload {
  hash: string;
  serialNo: string;
  formType: ReportFormType;
  issuedAt: string;
  isDraftWatermark: boolean;
  qrDataUrl: string;
  verifyUrl: string;
  student: StudentRecord;
  grades: GradeRow[];
  thesis: ThesisRecord | null;
  decreeRef: string | null;
  issuedByNameAr: string;
  issuedByNameEn: string;
  graduationAppreciation?: { ar: string; en: string } | null;
  gpaLetterGrade?: string | null;
  formMeta?: ReportFormMeta | null;
  signatureVerified?: boolean;
  signatureAlgorithm?: string;
  verificationCount?: number;
  lastVerifiedAt?: string | null;
  revokedAt?: string | null;
  revokedReason?: string | null;
  revokedByNameAr?: string | null;
  revokedByNameEn?: string | null;
}

export interface IssuedDocumentSummary {
  hash: string;
  serialNo: string | null;
  formType: ReportFormType;
  studentId: string | null;
  registrationNo: string | null;
  studentNameAr: string | null;
  studentNameEn: string | null;
  programNameAr: string | null;
  programNameEn: string | null;
  courseId: string | null;
  courseCode: string | null;
  courseTitleAr: string | null;
  courseTitleEn: string | null;
  isDraftWatermark: boolean;
  decreeRef: string | null;
  issuedByNameAr: string;
  issuedByNameEn: string;
  issuedAt: string;
  verificationCount?: number;
  lastVerifiedAt?: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  revokedByNameAr: string | null;
  revokedByNameEn: string | null;
  batchItemCount?: number | null;
  batchTargetSummaryAr?: string | null;
  batchTargetSummaryEn?: string | null;
  termCode?: string | null;
}

export interface BatchStudentProfileBundle {
  student: StudentRecord;
  enrollments: GradeRow[];
  thesis: ThesisRecord | null;
  transitions: LifecycleTransitionLog[];
}

export interface BatchStudentProfilesIssuedPayload {
  hash: string;
  serialNo: string;
  formType: 'batch_student_profiles';
  issuedAt: string;
  studentCount: number;
  registrationNos: string[];
  verifyUrl: string;
  qrDataUrl: string;
  signatureAlgorithm: 'HMAC-SHA256';
  issuedByNameAr: string;
  issuedByNameEn: string;
  profiles?: BatchStudentProfileBundle[];
}

export interface GraduationPipelineCandidate {
  studentId: string;
  registrationNo: string;
  fullNameAr: string;
  fullNameEn: string;
  programNameAr: string;
  programNameEn: string;
  departmentNameAr: string;
  departmentNameEn: string;
  degreeTrack: DegreeTrack;
  eligibility: GraduationEligibilityStatus;
  hasFinalCertificate: boolean;
  hasOfficialTranscript: boolean;
  isArchived: boolean;
  archiveRef: string | null;
}

export interface GraduationPipelineResponse {
  summary: {
    totalGraduated: number;
    readyForIssuanceCount: number;
    pendingClearanceCount: number;
    pendingFeesOrAcademicCount: number;
    fullyIssuedCount: number;
    archivedCount: number;
  };
  candidates: GraduationPipelineCandidate[];
}

export interface GraduationPackageIssuedPayload {
  certificate: VerifiedDocumentPayload;
  transcript: VerifiedDocumentPayload;
  decreeRef: string;
  issuedAt: string;
  archivedRecord: {
    archiveId: string;
    archiveRef: string;
    alreadyArchived?: boolean;
  } | null;
  notificationEnqueued: boolean;
}

export interface PublicVerifyResult {
  valid: boolean;
  revoked?: boolean;
  status?: 'VALID' | 'DRAFT' | 'REVOKED' | 'NOT_FOUND' | 'INVALID_SIGNATURE' | 'EXPIRED';
  signatureVerified?: boolean;
  signatureAlgorithm?: string;
  verifiedAt?: string;
  verificationCount?: number;
  lastVerifiedAt?: string | null;
  liveDbMatched?: boolean;
  liveDbNoteAr?: string | null;
  liveDbNoteEn?: string | null;
  hash?: string;
  serialNo?: string | null;
  formType?: ReportFormType;
  registrationNo?: string | null;
  studentNameAr?: string | null;
  studentNameEn?: string | null;
  programNameAr?: string | null;
  programNameEn?: string | null;
  degreeTrack?: DegreeTrack | null;
  collegeNameAr?: string | null;
  collegeNameEn?: string | null;
  departmentNameAr?: string | null;
  departmentNameEn?: string | null;
  cumulativeGpa?: number | null;
  gpaMasked?: boolean;
  appreciationAr?: string | null;
  appreciationEn?: string | null;
  earnedCredits?: number | null;
  requiredCredits?: number | null;
  studentState?: StudentLifecycleState | null;
  thesisTitleAr?: string | null;
  thesisTitleEn?: string | null;
  defenseVerdict?: string | null;
  courseCode?: string | null;
  courseTitleAr?: string | null;
  courseTitleEn?: string | null;
  formMeta?: ReportFormMeta | null;
  batchItemCount?: number | null;
  batchTargetSummaryAr?: string | null;
  batchTargetSummaryEn?: string | null;
  isDraftWatermark?: boolean;
  decreeRef?: string | null;
  issuedByNameAr?: string;
  issuedByNameEn?: string;
  issuedAt?: string;
  expiresAt?: string | null;
  revokedAt?: string | null;
  revokedReason?: string | null;
  messageAr?: string;
  messageEn?: string;
}

export interface StudentProfileQrPayload {
  credentialId: string;
  serialNo: string;
  hash: string;
  signedToken: string;
  verifyUrl: string;
  qrDataUrl: string;
  algorithm: 'HMAC-SHA256';
  issuedAt: string;
  expiresAt: string;
  isDraftWatermark: boolean;
  decreeRef: string;
  issuedByNameAr: string;
  issuedByNameEn: string;
  student: StudentRecord;
}

export interface DocumentQrLookupPayload {
  hash: string;
  serialNo: string;
  formType: ReportFormType;
  issuedAt: string;
  isDraftWatermark: boolean;
  revokedAt: string | null;
  revokedReason: string | null;
  decreeRef: string | null;
  issuedByNameAr: string;
  issuedByNameEn: string;
  verifyUrl: string;
  qrDataUrl: string;
  signatureVerified: boolean;
  signatureAlgorithm?: string;
  verificationCount: number;
  lastVerifiedAt: string | null;
  studentNameAr?: string | null;
  studentNameEn?: string | null;
  registrationNo?: string | null;
  courseCode?: string | null;
  courseTitleAr?: string | null;
  courseTitleEn?: string | null;
  batchTargetSummaryAr?: string | null;
  batchTargetSummaryEn?: string | null;
}

export interface CourseRosterReportPayload {
  hash: string;
  serialNo?: string;
  formType: 'course_results_roster';
  issuedAt: string;
  isDraftWatermark: boolean;
  qrDataUrl: string;
  verifyUrl: string;
  signatureVerified?: boolean;
  signatureAlgorithm?: string;
  verificationCount?: number;
  lastVerifiedAt?: string | null;
  decreeRef: string;
  issuedByNameAr: string;
  issuedByNameEn: string;
  course: {
    id: string;
    code: string;
    titleAr: string;
    titleEn: string;
    credits: number;
    isRemedial: boolean;
    termCode: string;
    departmentNameAr: string;
    departmentNameEn: string;
    collegeNameAr: string;
    collegeNameEn: string;
    instructorNameAr: string;
    instructorNameEn: string;
  };
  summary: {
    totalStudents: number;
    passedCount: number;
    failedCount: number;
    barredCount: number;
    averageScore: number;
    averageLetterGrade?: string | null;
  };
  grades: GradeRow[];
}

export interface CoursePrerequisiteSummary {
  id: string;
  code: string;
  titleAr: string;
  titleEn: string;
  isRemedial?: boolean;
}

export interface CourseRecord {
  id: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
  code: string;
  titleAr: string;
  titleEn: string;
  credits: number;
  theoryHours?: number;
  practicalHours?: number;
  isRemedial: boolean;
  isArchived?: boolean;
  instructorUserId: string | null;
  instructorNameAr: string | null;
  instructorNameEn: string | null;
  enrolledCount: number;
  prerequisites?: CoursePrerequisiteSummary[];
}

export interface DepartmentLookup {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
}

export interface ProgramLookup {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  degreeTrack: DegreeTrack;
  requiredCredits: number;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
}

export interface InstructorLookup {
  id: string;
  fullNameAr: string;
  fullNameEn: string;
  academicRankAr: string;
  academicRankEn: string;
  roles?: string[];
  taughtCoursesCount?: number;
  adminDutiesCount?: number;
  adminCourseEquivalentLoad?: number;
  adminWeeklyHours?: number;
  effectiveTeachingLoad?: number;
  activeSupervisedCount?: number;
  mastersThesesCount?: number;
  doctorateThesesCount?: number;
  maxCoursesPerLecturer?: number;
  maxConcurrentSupervisedStudents?: number;
}

export interface FinancialHistoryEntry {
  id: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  action: 'SET_FINANCIAL_HOLD' | 'CLEAR_FINANCIAL_HOLD';
  actorNameAr: string;
  actorNameEn: string;
  decreeRef: string | null;
  reason: string | null;
  createdAt: string;
}

export type CrestPreset = 'crest' | 'shield' | 'hexagon' | 'book';
export type BrandCornerRadius = 'sharp' | 'rounded' | 'soft';
export type BrandFontPreset = 'ibm_plex' | 'jakarta_cairo' | 'editorial';

export interface VisualIdentityConfig {
  institutionNameAr: string;
  institutionNameEn: string;
  systemTitleAr: string;
  systemTitleEn: string;
  deanshipAr: string;
  deanshipEn: string;
  ministryLineAr: string;
  ministryLineEn: string;
  decreeBadgeAr: string;
  decreeBadgeEn: string;
  sealMonogram: string;
  primaryColor: string;
  accentColor: string;
  borderRadius: BrandCornerRadius;
  fontPreset: BrandFontPreset;
  logoMode: 'preset' | 'upload';
  crestPreset: CrestPreset;
  customLogoDataUrl: string | null;
  showA4WatermarkSeal: boolean;
  updatedAt?: string;
}

export type AdmissionApplicationStatus =
  | 'SUBMITTED'
  | 'DEPT_SCREENING'
  | 'INTERVIEW_SCHEDULED'
  | 'WAITLISTED'
  | 'ADMITTED'
  | 'REJECTED'
  | 'WITHDRAWN';

export interface PublicProgramInfo {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  degreeTrack: DegreeTrack;
  requiredCredits: number;
  minCoursePassGrade: number;
  minGraduationGpa: number;
  minDurationMonths: number;
  maxDurationMonths: number;
  maxExtensionMonths: number;
  maxSuspensionTerms: number;
  maxRetakeCreditsCap: number;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
  coursesCount: number;
  remedialCoursesCount: number;
}

export interface AdmissionApplicationRecord {
  id: string;
  trackingCode: string;
  programId: string;
  programCode: string;
  programNameAr: string;
  programNameEn: string;
  degreeTrack: DegreeTrack;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
  fullNameAr: string;
  fullNameEn: string;
  nationalId: string;
  email: string;
  phoneNumber: string;
  gender: 'M' | 'F';
  city: string;
  priorDegreeTitle: string;
  priorUniversity: string;
  priorGraduationYear: number;
  priorGpa: number;
  targetTerm: string;
  studyMode: 'FULL_TIME' | 'PART_TIME';
  researchInterest: string;
  documentsChecklist: string[];
  verifiedDocuments: string[];
  hasApplicantPasscode: boolean;
  status: AdmissionApplicationStatus;
  remedialRequired: boolean;
  remedialNotes: string | null;
  interviewDate: string | null;
  interviewLocation: string | null;
  reviewerNotes: string | null;
  decreeRef: string | null;
  reviewedByNameAr: string | null;
  reviewedByNameEn: string | null;
  reviewedAt: string | null;
  withdrawnAt: string | null;
  convertedStudentId: string | null;
  convertedRegistrationNo: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicAdmissionsConfig {
  enabled: boolean;
  intakeTermAr: string;
  intakeTermEn: string;
  closedNoticeAr: string;
  closedNoticeEn: string;
  updatedByUserId?: string | null;
  updatedByNameAr?: string | null;
  updatedByNameEn?: string | null;
  updatedByRole?: string | null;
  updatedAt?: string | null;
}

export type AttendanceSessionType = 'LECTURE' | 'SEMINAR' | 'LAB';
export type AttendanceSessionStatus = 'OPEN' | 'FINALIZED' | 'CANCELLED';
export type AttendanceStatus = 'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED';
export type AttendanceCheckInMethod =
  | 'SESSION_QR'
  | 'SIX_DIGIT_CODE'
  | 'STUDENT_BADGE_QR'
  | 'MANUAL'
  | 'EXCUSE_APPROVED';
export type AttendanceVerificationFlag = 'VERIFIED' | 'PENDING_REVIEW' | 'FLAGGED';
export type AttendanceExcuseCategory = 'MEDICAL' | 'OFFICIAL_MISSION' | 'EMERGENCY';
export type AttendanceExcuseStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface AttendanceCourseSummary {
  id: string;
  code: string;
  titleAr: string;
  titleEn: string;
  credits: number;
  isRemedial: boolean;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
  instructorUserId: string | null;
  instructorNameAr: string | null;
  instructorNameEn: string | null;
  terms: string[];
  defaultTerm: string;
  sections: string[];
  enrolledCount: number;
  openSessionId: string | null;
  openSessionsCount: number;
  openSessionIdsBySection: Record<string, string>;
  finalizedSessionsCount: number;
  pendingExcusesCount: number;
  flaggedRecalcCount?: number;
}

export interface AttendanceSession {
  id: string;
  courseId: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  termCode: string;
  sectionCode: string;
  sessionNumber: number;
  sessionType: AttendanceSessionType;
  topicAr: string | null;
  topicEn: string | null;
  openedByUserId: string;
  openedByNameAr: string;
  openedByNameEn: string;
  status: AttendanceSessionStatus;
  rotationSeconds: number;
  lateGraceMinutes: number;
  qrDurationMinutes?: number | null;
  openedAt: string;
  expiresAt?: string | null;
  finalizedAt: string | null;
  totalRoster: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedCount: number;
  pendingReviewCount: number;
  flaggedCount: number;
}

export interface AttendanceRecord {
  id: string;
  sessionId: string;
  enrollmentId: string;
  studentId: string;
  registrationNo: string;
  fullNameAr: string;
  fullNameEn: string;
  programNameAr: string;
  programNameEn: string;
  sectionCode: string;
  studentLifecycleState: StudentLifecycleState;
  academicWarningsCount: number;
  status: AttendanceStatus;
  checkInMethod: AttendanceCheckInMethod;
  verificationFlag: AttendanceVerificationFlag;
  checkedInAt: string | null;
  markedByUserId: string | null;
  notes: string | null;
  recalcFlaggedExcuseId?: string | null;
  gradeStatus: GradeStatus;
  currentAbsencePercentage: number;
  hasApprovedExcuse: boolean;
  isBarredFromExam: boolean;
  updatedAt: string;
}

export interface AttendanceSessionDetail {
  session: AttendanceSession;
  records: AttendanceRecord[];
  policy: {
    qrRotationSeconds: number;
    lateGraceMinutes: number;
    lateToAbsentRatio: number;
    absenceWarningPct: number;
    maxAbsencePct: number;
    maxAcademicWarnings: number;
  };
}

export interface AttendanceRotatingToken {
  sessionId: string;
  courseId: string;
  courseCode: string;
  termCode: string;
  sectionCode: string;
  sessionNumber: number;
  qrToken: string;
  sixDigitCode: string;
  qrDataUrl: string;
  rotationSeconds: number;
  remainingSeconds: number;
  bucket: number;
  bucketExpiresAt: string;
}

export interface AttendanceLifecycleUpdate {
  studentId: string;
  registrationNo: string;
  courseCode: string;
  termCode: string;
  eventName: string;
  prevState: StudentLifecycleState;
  nextState: StudentLifecycleState;
  prevWarningsCount: number;
  nextWarningsCount: number;
  absencePercentage: number;
  isBarredFromExam: boolean;
}

export interface AttendanceScanResult {
  recordId: string;
  studentId: string;
  registrationNo: string;
  fullNameAr: string;
  fullNameEn: string;
  programNameAr: string;
  programNameEn: string;
  sectionCode: string;
  status: AttendanceStatus;
  checkInMethod: AttendanceCheckInMethod;
  verificationFlag: AttendanceVerificationFlag;
  checkedInAt: string;
  currentAbsencePercentage: number;
  isBarredFromExam: boolean;
  studentLifecycleState: StudentLifecycleState;
  academicWarningsCount: number;
  maxAcademicWarnings: number;
  barredCoursesCount: number;
  lifecycleNoticeAr: string | null;
  lifecycleNoticeEn: string | null;
}

export interface AttendanceExcuseCertificateInput {
  fileName: string;
  mimeType: string;
  contentBase64: string;
}

export interface AttendanceExcuseRequest {
  id: string;
  attendanceRecordId: string;
  sessionId: string;
  sessionNumber: number;
  sessionOpenedAt: string;
  courseId: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  termCode: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  category: AttendanceExcuseCategory;
  details: string;
  attachmentRef: string | null;
  startDate: string | null;
  endDate: string | null;
  affectedRecordIds: string[];
  affectedCount: number;
  hasCertificate: boolean;
  certificateFileName: string | null;
  certificateMimeType: string | null;
  certificateSizeBytes: number | null;
  certificateSha256: string | null;
  recalculationFlagged: boolean;
  recalculatedAt: string | null;
  status: AttendanceExcuseStatus;
  reviewedByUserId: string | null;
  reviewedByNameAr: string | null;
  reviewedByNameEn: string | null;
  reviewerNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface StudentAttendanceCourseStat {
  enrollmentId: string;
  courseId: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  termCode: string;
  sectionCode: string;
  gradeStatus: GradeStatus;
  totalFinalizedSessions: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedCount: number;
  effectiveAbsences: number;
  absencePercentage: number;
  isBarredFromExam: boolean;
  hasApprovedExcuse: boolean;
}

export interface StudentAttendanceSessionItem {
  recordId: string;
  sessionId: string;
  courseId: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  termCode: string;
  sectionCode: string;
  sessionNumber: number;
  sessionType: AttendanceSessionType;
  sessionStatus: AttendanceSessionStatus;
  topicAr: string | null;
  topicEn: string | null;
  openedAt: string;
  lateGraceMinutes: number;
  status: AttendanceStatus;
  checkInMethod: AttendanceCheckInMethod;
  verificationFlag: AttendanceVerificationFlag;
  checkedInAt: string | null;
  notes: string | null;
  recalcFlaggedExcuseId?: string | null;
  excuseRequestId: string | null;
  excuseStatus: AttendanceExcuseStatus | null;
}

export interface StudentAttendanceOverview {
  studentId: string;
  policy: {
    lateGraceMinutes: number;
    lateToAbsentRatio: number;
    absenceWarningPct: number;
    maxAbsencePct: number;
  };
  openSessions: Array<{
    sessionId: string;
    recordId: string;
    courseId: string;
    courseCode: string;
    courseTitleAr: string;
    courseTitleEn: string;
    termCode: string;
    sectionCode: string;
    sessionNumber: number;
    sessionType: AttendanceSessionType;
    topicAr: string | null;
    topicEn: string | null;
    openedAt: string;
    expiresAt?: string | null;
    lateGraceMinutes: number;
    myStatus: AttendanceStatus;
    myCheckInMethod: AttendanceCheckInMethod;
    myVerificationFlag: AttendanceVerificationFlag;
    myCheckedInAt: string | null;
  }>;
  courseStats: StudentAttendanceCourseStat[];
  records: StudentAttendanceSessionItem[];
  excuses: AttendanceExcuseRequest[];
}

export type FacultyWorkloadComplianceStatus = 'WITHIN_CAP' | 'AT_CAP' | 'EXCEEDS_CAP';

export interface FacultyDepartmentRef {
  id: string;
  nameAr: string;
  nameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
}

export interface FacultyCoursePerformance {
  courseId: string;
  code: string;
  titleAr: string;
  titleEn: string;
  credits: number;
  isRemedial: boolean;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
  terms: string[];
  enrolledCount: number;
  evaluatedCount: number;
  passedCount: number;
  failedCount: number;
  pendingCount: number;
  barredCount: number;
  passRatePct: number | null;
  averageScore: number | null;
  averageLetterGrade: string | null;
  gradeCompletionRatePct: number;
  gradeStatusBreakdown: {
    draft: number;
    submitted: number;
    approvedByDept: number;
    lockedByCollege: number;
    underReview: number;
  };
  totalSessions: number;
  finalizedSessions: number;
  openSessions: number;
  cancelledSessions: number;
  averageAttendanceRatePct: number | null;
  pendingExcusesCount: number;
}

export interface FacultyThesisSupervisionItem {
  thesisId: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  degreeTrack: DegreeTrack;
  programNameAr: string;
  programNameEn: string;
  currentState: StudentLifecycleState;
  roleType: 'PRIMARY' | 'CO_SUPERVISOR';
  titleAr: string;
  titleEn: string;
  proposalApprovedAt: string | null;
  plagiarismPct: number | null;
  isReadyForDefense: boolean;
  defenseDate: string | null;
  verdict: DefenseVerdict | null;
  periodicReportsCount: number;
  satisfactoryReportsCount: number;
  unsatisfactoryReportsCount: number;
  latestCompletionPct: number | null;
  latestReportTerm: string | null;
}

export type FacultyAdminDutyType =
  | 'DEPT_HEAD'
  | 'GRAD_COORDINATOR'
  | 'COLLEGE_DEAN'
  | 'VP_ACADEMIC'
  | 'QA_COMMITTEE'
  | 'SCIENTIFIC_COMMITTEE'
  | 'EXAM_CONTROL'
  | 'OTHER';

export interface FacultyAdminDutyItem {
  id: string;
  userId: string;
  userFullNameAr?: string;
  userFullNameEn?: string;
  dutyType: FacultyAdminDutyType;
  titleAr: string;
  titleEn: string;
  courseEquivalentLoad: number;
  weeklyHours: number;
  decreeRef: string;
  startDate: string;
  endDate: string | null;
  isActive: boolean;
  notes: string | null;
  assignedByUserId: string;
  assignedByNameAr?: string;
  assignedByNameEn?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FacultyPerformanceSummary {
  userId: string;
  email: string;
  nationalId: string;
  fullNameAr: string;
  fullNameEn: string;
  academicRankAr: string;
  academicRankEn: string;
  roles: RoleCode[];
  departments: FacultyDepartmentRef[];
  teaching: {
    coursesCount: number;
    maxCoursesPerLecturer: number;
    loadStatus: FacultyWorkloadComplianceStatus;
    totalCredits: number;
    totalEnrollments: number;
    evaluatedCount: number;
    passedCount: number;
    failedCount: number;
    barredCount: number;
    passRatePct: number | null;
    averageScore: number | null;
    averageLetterGrade: string | null;
    gradeCompletionRatePct: number;
    pendingDraftGrades: number;
    underReviewGrades: number;
  };
  administrative: {
    activeDutiesCount: number;
    totalDutiesCount: number;
    courseEquivalentLoad: number;
    weeklyHours: number;
    effectiveTeachingLoad: number;
    effectiveTeachingLoadStatus: FacultyWorkloadComplianceStatus;
    duties: FacultyAdminDutyItem[];
  };
  attendance: {
    totalSessions: number;
    finalizedSessions: number;
    openSessions: number;
    cancelledSessions: number;
    presentCount: number;
    lateCount: number;
    absentCount: number;
    excusedCount: number;
    averageAttendanceRatePct: number | null;
    pendingExcusesCount: number;
    excusesReviewedCount: number;
  };
  supervision: {
    activeSupervisedCount: number;
    maxConcurrentSupervisedStudents: number;
    loadStatus: FacultyWorkloadComplianceStatus;
    totalSupervisedCount: number;
    mastersCount: number;
    doctorateCount: number;
    graduatedCount: number;
    readyForDefenseCount: number;
    totalPeriodicReports: number;
    satisfactoryReportsCount: number;
    unsatisfactoryReportsCount: number;
    satisfactoryRatePct: number | null;
    avgThesisCompletionPct: number | null;
    avgPlagiarismPct: number | null;
    plagiarismViolationsCount: number;
  };
  alertsCount: number;
  performanceRate: FacultyPerformanceRateBreakdown;
}

export type FacultyPerformanceRatingCode =
  | 'EXCELLENT'
  | 'VERY_GOOD'
  | 'GOOD'
  | 'ACCEPTABLE'
  | 'NEEDS_ATTENTION';

export interface FacultyPerformanceRateBreakdown {
  overallScorePct: number;
  ratingCode: FacultyPerformanceRatingCode;
  ratingLabelAr: string;
  ratingLabelEn: string;
  teachingScorePct: number | null;
  attendanceScorePct: number | null;
  supervisionScorePct: number | null;
  complianceScorePct: number;
  activeDimensionsCount: number;
}

export interface FacultyPerformanceLimits {
  maxCoursesPerLecturer: number;
  maxConcurrentSupervisedStudents: number;
  maxAbsencePct: number;
  minCoursePassGrade: number;
  plagiarismCeilingPct: number;
}

export interface FacultyPerformanceDossier {
  summary: FacultyPerformanceSummary;
  limits: FacultyPerformanceLimits;
  gradeDistribution: {
    excellent: number;
    veryGood: number;
    good: number;
    fail: number;
    pending: number;
  };
  letterDistribution: {
    aPlus: number;
    a: number;
    aMinus: number;
    bPlus: number;
    b: number;
    cPlus: number;
    c: number;
    f: number;
    remedialPass: number;
    remedialFail: number;
    barred: number;
    pending: number;
  };
  gradeStatusBreakdown: {
    draft: number;
    submitted: number;
    approvedByDept: number;
    lockedByCollege: number;
    underReview: number;
  };
  courses: FacultyCoursePerformance[];
  theses: FacultyThesisSupervisionItem[];
  adminDuties: FacultyAdminDutyItem[];
  recentAuditActions: AuditLogEntry[];
  availableTerms: string[];
  generatedAt: string;
}

export type SectionAttendanceRiskStatus = 'NORMAL' | 'APPROACHING_BARRIER' | 'AT_OR_OVER_BARRIER';

export interface SectionAttendanceTrendPoint {
  sessionNumber: number;
  sessionDate: string;
  label: string;
  topicAr: string | null;
  topicEn: string | null;
  sessionAttendanceRatePct: number;
  cumulativeAttendanceRatePct: number;
  cumulativeAbsenceRatePct: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedCount: number;
  totalCount: number;
}

export interface CourseSectionAttendanceTrendSeries {
  sectionKey: string;
  courseId: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  sectionCode: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  instructorUserId: string | null;
  instructorNameAr: string;
  instructorNameEn: string;
  termCode: string;
  sessionsCount: number;
  finalizedSessionsCount: number;
  enrolledCount: number;
  latestAttendanceRatePct: number;
  latestAbsenceRatePct: number;
  riskStatus: SectionAttendanceRiskStatus;
  points: SectionAttendanceTrendPoint[];
}

export interface SectionAttendanceTrendsPayload {
  termCode: string;
  termLabelAr: string;
  termLabelEn: string;
  termStartDate: string | null;
  termEndDate: string | null;
  maxAbsencePct: number;
  warningThresholdPct: number;
  sections: CourseSectionAttendanceTrendSeries[];
}

export interface FacultyPerformanceOverviewResponse {
  professors: FacultyPerformanceSummary[];
  availableTerms: string[];
  departments: DepartmentLookup[];
  limits: FacultyPerformanceLimits;
  sectionAttendanceTrends: SectionAttendanceTrendsPayload;
  generatedAt: string;
}

export type QaStandardCode =
  | 'STD1_GOVERNANCE'
  | 'STD2_PROGRAMS'
  | 'STD3_FACULTY'
  | 'STD4_STUDENTS_ASSESSMENT'
  | 'STD5_RESEARCH_INTEGRITY'
  | 'STD6_RESOURCES_QA';

export type QaEvidenceSourceType =
  | 'SYSTEM_CITATION'
  | 'DOCUMENT'
  | 'SURVEY_FINDING'
  | 'MEETING_MINUTES';

export type QaEvidenceStatus = 'COLLECTED' | 'VERIFIED' | 'NEEDS_FOLLOWUP';

export interface QaEvidenceItem {
  id: string;
  standardCode: QaStandardCode;
  criterionRef: string;
  titleAr: string;
  titleEn: string;
  sourceType: QaEvidenceSourceType;
  linkedEntityType: string | null;
  linkedEntityId: string | null;
  citationRef: string;
  citationSnapshot: Record<string, unknown> | null;
  summaryAr: string;
  summaryEn: string;
  attachmentUrl: string | null;
  verificationStatus: QaEvidenceStatus;
  collectedByUserId: string;
  collectedByNameAr: string;
  collectedByNameEn: string;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QaStandardReadiness {
  standardCode: QaStandardCode;
  totalEvidence: number;
  verifiedCount: number;
  collectedCount: number;
  needsFollowupCount: number;
  readinessPct: number;
}

export interface QaSystemCitationCandidate {
  candidateKey: string;
  entityType:
    | 'AuditLog'
    | 'DocumentVerification'
    | 'Thesis'
    | 'AttendanceSession'
    | 'AcademicProgram';
  entityId: string;
  suggestedStandard: QaStandardCode;
  suggestedCriterionRef: string;
  citationRef: string;
  titleAr: string;
  titleEn: string;
  summaryAr: string;
  summaryEn: string;
  timestamp: string | null;
  alreadyCited: boolean;
  snapshot: Record<string, unknown>;
}

export type QaSurveyAudience = 'ALL' | 'STUDENTS' | 'FACULTY';

export type QaSurveyCategory =
  | 'COURSE_EVAL'
  | 'SUPERVISION_EVAL'
  | 'SERVICES_EVAL'
  | 'PROGRAM_EXIT'
  | 'GENERAL_QA';

export type QaSurveyStatus = 'DRAFT' | 'PUBLISHED' | 'CLOSED';

export type QaSurveyQuestionType = 'LIKERT_5' | 'YES_NO' | 'TEXT';

export interface QaSurveyQuestion {
  id: string;
  surveyId: string;
  orderIndex: number;
  questionType: QaSurveyQuestionType;
  promptAr: string;
  promptEn: string;
  isRequired: boolean;
}

export interface QaSurveyItem {
  id: string;
  code: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  purposeCategory: QaSurveyCategory;
  targetAudience: QaSurveyAudience;
  linkedStandardCode: QaStandardCode;
  status: QaSurveyStatus;
  isAnonymous: boolean;
  publishedAt: string | null;
  closesAt: string | null;
  createdByUserId: string;
  createdByNameAr: string;
  createdByNameEn: string;
  createdAt: string;
  updatedAt: string;
  questions: QaSurveyQuestion[];
  responseCount: number;
  eligiblePopulationCount: number;
  responseRatePct: number;
  hasResponded: boolean;
  eligibleForActor: boolean;
}

export interface QaSurveyQuestionAnalytics {
  questionId: string;
  orderIndex: number;
  questionType: QaSurveyQuestionType;
  promptAr: string;
  promptEn: string;
  answeredCount: number;
  meanScore: number | null;
  satisfactionPct: number | null;
  likertDistribution: {
    rating1: number;
    rating2: number;
    rating3: number;
    rating4: number;
    rating5: number;
  };
  yesCount: number;
  noCount: number;
  yesPct: number | null;
  textComments: Array<{
    submittedAt: string;
    roleCode: string | null;
    text: string;
  }>;
}

export interface QaSurveyAnalytics {
  survey: QaSurveyItem;
  totalResponses: number;
  eligiblePopulationCount: number;
  responseRatePct: number;
  overallMeanScore: number | null;
  overallSatisfactionPct: number | null;
  questionStats: QaSurveyQuestionAnalytics[];
}

export type QaReportType =
  | 'self_evaluation'
  | 'academic_kpis'
  | 'survey_feedback'
  | 'governance_audit';

export interface QaNcqaReportPayload {
  reportId: string;
  serialNo: string;
  sha256Digest: string;
  reportType: QaReportType;
  titleAr: string;
  titleEn: string;
  decreeRef: string;
  generatedAt: string;
  generatedByNameAr: string;
  generatedByNameEn: string;
  generatedByRole: RoleCode;
  overviewKpis: {
    totalStudents: number;
    activeStudents: number;
    graduatedStudents: number;
    dismissedStudents: number;
    meanGpa: number | null;
    coursePassRatePct: number | null;
    barredEnrollmentsCount: number;
    barringRatePct: number;
    lockedGradesPct: number;
    thesesTotal: number;
    plagiarismCompliantPct: number | null;
    avgPlagiarismPct: number | null;
    periodicReportsSatisfactoryPct: number | null;
    facultyCount: number;
    teachingCapViolations: number;
    supervisionCapViolations: number;
    attendanceMeanRatePct: number | null;
    evidenceTotal: number;
    evidenceVerified: number;
    evidenceReadinessPct: number;
    publishedSurveysCount: number;
    totalSurveyResponses: number;
    overallSurveyMean: number | null;
  };
  standardsBreakdown: QaStandardReadiness[];
  programMetrics: Array<{
    programId: string;
    code: string;
    nameAr: string;
    nameEn: string;
    degreeTrack: DegreeTrack;
    totalStudents: number;
    activeResearch: number;
    graduated: number;
    meanGpa: number | null;
    passRatePct: number | null;
  }>;
  surveySummaries: Array<{
    id: string;
    code: string;
    titleAr: string;
    titleEn: string;
    targetAudience: QaSurveyAudience;
    status: QaSurveyStatus;
    linkedStandardCode: QaStandardCode;
    responseCount: number;
    eligiblePopulationCount: number;
    responseRatePct: number;
    meanScore: number | null;
  }>;
  auditIntegrity: {
    totalAuditLogs: number;
    recent30DaysAuditLogs: number;
    immutableTriggersActive: boolean;
    activeTriggersCount: number;
    verifiedDocumentsCount: number;
    revokedDocumentsCount: number;
    mfaVerifiedUsersCount: number;
    activePermissionOverridesCount: number;
  };
  evidenceCitations: QaEvidenceItem[];
  recommendationsAr: string[];
  recommendationsEn: string[];
}

export type NotificationChannel = 'EMAIL_AND_IN_APP' | 'IN_APP' | 'EMAIL' | 'WHATSAPP';

export interface NotificationLogItem {
  id: string;
  studentId: string | null;
  eventType: string;
  channel?: NotificationChannel | string;
  subject?: string | null;
  recipientPhoneMasked: string;
  recipientEmailMasked?: string | null;
  courseId?: string | null;
  termCode?: string | null;
  absencePercentage?: number | null;
  messagePreview: string;
  provider: string;
  status: 'SENT' | 'SKIPPED' | 'FAILED' | string;
  errorDetail?: string | null;
  triggeredByUserId?: string | null;
  readAt?: string | null;
  createdAt: string;
}

export interface NotificationPreferences {
  emailEnabled: boolean;
  inAppEnabled: boolean;
  updatedAt?: string | null;
}

export interface ArchiveSnapshotDocumentItem {
  hash: string;
  serialNo: string | null;
  formType: string;
  isDraftWatermark: boolean;
  decreeRef: string | null;
  issuedByNameAr: string;
  issuedByNameEn: string;
  issuedAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
}

export interface ArchiveSnapshotRequestItem {
  id: string;
  requestType: string;
  targetId: string | null;
  details: string;
  status: string;
  createdAt: string;
}

export interface ArchiveSnapshotPayload {
  schemaVersion: string;
  capturedAt: string;
  student: {
    id: string;
    registrationNo: string;
    userId: string;
    fullNameAr: string;
    fullNameEn: string;
    nationalId: string;
    email: string;
    phoneNumber: string | null;
    programId: string;
    programCode: string;
    programNameAr: string;
    programNameEn: string;
    degreeTrack: DegreeTrack;
    departmentId: string;
    departmentNameAr: string;
    departmentNameEn: string;
    collegeId: string;
    collegeNameAr: string;
    collegeNameEn: string;
    currentState: StudentLifecycleState;
    cumulativeGpa: number;
    gpaLetterGrade: string;
    appreciationAr: string;
    appreciationEn: string;
    earnedCredits: number;
    requiredCredits: number;
    retakenCreditsUsed: number;
    maxRetakeCreditsCap: number;
    academicWarningsCount: number;
    usedSuspensionTerms: number;
    maxSuspensionTerms: number;
    consecutiveInterrupted: number;
    comprehensiveExamPassed: boolean;
    financialHold: boolean;
    enrolledTerm: string;
    graduationTerm: string;
    graduationDate: string;
    graduationDecreeRef: string | null;
    minGraduationGpa: number;
    minCoursePassGrade: number;
  };
  coursework: {
    totalCoursesCount: number;
    coreCoursesCount: number;
    remedialCoursesCount: number;
    lockedCoursesCount: number;
    grades: GradeRow[];
  };
  attendanceSummary: {
    totalSessionsRecorded: number;
    presentCount: number;
    lateCount: number;
    excusedCount: number;
    absentCount: number;
    excusePetitionsTotal: number;
    excusePetitionsApproved: number;
  };
  thesis: ThesisRecord | null;
  transitions: LifecycleTransitionLog[];
  issuedDocuments: ArchiveSnapshotDocumentItem[];
  requests: ArchiveSnapshotRequestItem[];
}

export interface GraduatedArchiveSummary {
  id: string;
  archiveRef: string;
  studentId: string;
  registrationNo: string;
  nationalId: string;
  fullNameAr: string;
  fullNameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  programId: string;
  programNameAr: string;
  programNameEn: string;
  degreeTrack: DegreeTrack;
  enrolledTerm: string;
  graduationTerm: string;
  graduationDate: string;
  cumulativeGpa: number;
  earnedCredits: number;
  requiredCredits: number;
  thesisTitleAr: string | null;
  thesisTitleEn: string | null;
  defenseVerdict: string | null;
  graduationDecreeRef: string | null;
  archiveBoxCode: string | null;
  archiveLocation: string | null;
  archiveNotes: string | null;
  snapshotSha256: string;
  integrityVerified: boolean;
  coursesCount: number;
  certificatesCount: number;
  transitionsCount: number;
  archivedByUserId: string;
  archivedByNameAr: string;
  archivedByNameEn: string;
  archivedByRole: string;
  archivedAt: string;
  updatedAt: string;
}

export interface GraduatedArchiveDossier extends GraduatedArchiveSummary {
  computedSha256: string;
  snapshot: ArchiveSnapshotPayload;
}

export interface PendingArchiveStudent {
  studentId: string;
  registrationNo: string;
  nationalId: string;
  fullNameAr: string;
  fullNameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  programId: string;
  programNameAr: string;
  programNameEn: string;
  degreeTrack: DegreeTrack;
  enrolledTerm: string;
  graduationDate: string | null;
  graduationDecreeRef: string | null;
  cumulativeGpa: number;
  earnedCredits: number;
  requiredCredits: number;
  financialHold: boolean;
  thesisTitleAr: string | null;
  thesisTitleEn: string | null;
  defenseVerdict: string | null;
  totalCoursesCount: number;
  lockedCoursesCount: number;
  allGradesLocked: boolean;
  graduationCertSerialNo: string | null;
}

export interface ArchiveWorkspaceResponse {
  stats: {
    totalGraduated: number;
    archivedCount: number;
    pendingCount: number;
    integrityVerifiedCount: number;
    certificatesIssuedCount: number;
  };
  archivedRecords: GraduatedArchiveSummary[];
  pendingGraduated: PendingArchiveStudent[];
}

export interface ArchiveBatchResult {
  summary: {
    total: number;
    succeededCount: number;
    failedCount: number;
  };
  results: Array<{
    studentId: string;
    registrationNo: string;
    fullNameAr: string;
    fullNameEn: string;
    ok: boolean;
    archiveId?: string;
    archiveRef?: string;
    messageAr?: string;
    messageEn?: string;
  }>;
}

export type AcademicTermSeason = 'FALL' | 'SPRING' | 'SUMMER';

export type AcademicTermStatus =
  | 'PLANNING'
  | 'ADMISSIONS_OPEN'
  | 'REGISTRATION_OPEN'
  | 'IN_PROGRESS'
  | 'EXAMS_GRADING'
  | 'CLOSED'
  | 'ARCHIVED';

export type TermWindowType =
  | 'ADMISSIONS'
  | 'REGISTRATION'
  | 'ADD_DROP'
  | 'SUSPENSION'
  | 'WITHDRAWAL'
  | 'ATTENDANCE_MANAGE'
  | 'GRADE_ENTRY'
  | 'GRADE_LOCK'
  | 'PERIODIC_REPORT'
  | 'DEFENSE_SCHEDULE';

export type TermMilestonePillar =
  | 'ADMISSIONS_REGISTRATION'
  | 'SUSPENSION_WITHDRAWAL'
  | 'ATTENDANCE_GRADING'
  | 'THESIS_DEFENSE';

export type WindowPhaseStatus = 'UPCOMING' | 'OPEN' | 'CLOSING_SOON' | 'CLOSED';

export interface TermWindowEvaluation {
  windowType: TermWindowType;
  pillar: TermMilestonePillar;
  labelAr: string;
  labelEn: string;
  startDate: string;
  endDate: string;
  allowedStatuses: AcademicTermStatus[];
  statusAllowed: boolean;
  dateOpen: boolean;
  overrideActive: boolean;
  isOpen: boolean;
  phase: WindowPhaseStatus;
  daysRemaining: number | null;
  daysUntilStart: number | null;
}

export interface TermReadinessReport {
  termId: string;
  termCode: string;
  labelAr: string;
  labelEn: string;
  canCleanClose: boolean;
  draftGradesCount: number;
  submittedGradesCount: number;
  deptApprovedGradesCount: number;
  openAttendanceSessionsCount: number;
  pendingExcuseRequestsCount: number;
  pendingStudentRequestsCount: number;
  totalBlockers: number;
}

export interface AcademicTermRecord {
  id: string;
  code: string;
  academicYear: string;
  season: AcademicTermSeason;
  labelAr: string;
  labelEn: string;
  sortOrder: number;
  status: AcademicTermStatus;
  isCurrent: boolean;
  startDate: string;
  endDate: string;
  admissionsStart: string;
  admissionsEnd: string;
  registrationStart: string;
  registrationEnd: string;
  addDropEnd: string;
  suspensionDeadline: string;
  withdrawalDeadline: string;
  classesStart: string;
  classesEnd: string;
  attendanceFinalizeDeadline: string;
  finalExamsStart: string;
  finalExamsEnd: string;
  gradeEntryDeadline: string;
  gradeLockDeadline: string;
  periodicReportStart: string;
  periodicReportEnd: string;
  defenseSchedulingDeadline: string;
  decreeRef: string | null;
  notes: string | null;
  closedAt: string | null;
  closedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  windows: TermWindowEvaluation[];
  activeOverridesCount: number;
}

export interface TermWindowOverrideRecord {
  id: string;
  termId: string;
  termCode: string;
  termLabelAr: string;
  termLabelEn: string;
  windowType: TermWindowType;
  targetId: string | null;
  expiresAt: string;
  decreeRef: string;
  reason: string;
  grantedByUserId: string;
  grantedByNameAr: string;
  grantedByNameEn: string;
  revokedAt: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface AcademicTermWorkspaceResponse {
  serverDate: string;
  currentTerm: AcademicTermRecord | null;
  terms: AcademicTermRecord[];
  overrides: TermWindowOverrideRecord[];
  stats: {
    totalTerms: number;
    openTermsCount: number;
    currentTermOpenWindowsCount: number;
    activeOverridesCount: number;
    upcomingDeadlinesCount: number;
  };
}

export interface StudentTermAcademicLoad {
  termCode: string;
  coreCredits: number;
  remedialCredits: number;
  totalCredits: number;
  coursesCount: number;
  maxAllowedCredits: number;
  minRecommendedCredits: number;
  isOverloaded: boolean;
  isUnderloaded: boolean;
  excessCredits: number;
  courses: Array<{
    enrollmentId: string;
    courseId: string;
    courseCode: string;
    courseTitleAr: string;
    courseTitleEn: string;
    credits: number;
    isRemedial: boolean;
    gradeStatus: GradeStatus;
  }>;
}

export interface StudentAcademicLoadSummary {
  studentId: string;
  maxTermCreditsLoad: number;
  minTermCreditsLoad: number;
  focusTermCode: string | null;
  focusTermLoad: StudentTermAcademicLoad | null;
  hasAnyOverload: boolean;
  overloadedTerms: StudentTermAcademicLoad[];
  terms: StudentTermAcademicLoad[];
}

export interface CourseCreditLoadOverview {
  stats: {
    totalCourses: number;
    coreCoursesCount: number;
    remedialCoursesCount: number;
    totalCredits: number;
    averageCredits: number;
    maxTermCreditsLoad: number;
    minTermCreditsLoad: number;
    overloadedStudentTermsCount: number;
  };
  overloadedStudentTerms: Array<{
    studentId: string;
    registrationNo: string;
    fullNameAr: string;
    fullNameEn: string;
    programNameAr: string;
    programNameEn: string;
    departmentNameAr: string;
    departmentNameEn: string;
    termCode: string;
    totalCredits: number;
    coreCredits: number;
    remedialCredits: number;
    coursesCount: number;
    maxTermCreditsLoad: number;
    excessCredits: number;
  }>;
}

export interface AcademicParameters {
  minCoursePassGrade: number;
  minGraduationGpa: number;
  excellentMin: number;
  veryGoodMin: number;
  goodMin: number;
  maxRetakeCreditsCap: number;
  maxRetakeThresholdScore: number;
  maxTermCreditsLoad: number;
  minTermCreditsLoad: number;
  maxAbsencePct: number;
  maxSuspensionTerms: number;
  maxAcademicWarnings: number;
  maxCoursesPerLecturer: number;
  maxConcurrentSupervisedStudents: number;
  qrRotationSeconds: number;
  lateGraceMinutes: number;
  lateToAbsentRatio: number;
  absenceWarningPct: number;
  maxPlagiarismPct: number;
  maxConsecutiveInterruptedTerms: number;
  enforceFinancialHoldMasking: boolean;
  allowStudentExcusePetitions: boolean;
  requirePrivilegedMfa?: boolean;
  // Libyan Academy 2022 Regulation fields
  graduationTermMaxCreditsLoad?: number;
  addDropWindowWeeks?: number;
  withdrawalDeadlineWeek?: number;
  incompleteMaxGradeScore?: number;
  minTransferGradeScore?: number;
  maxTransferEquivalencyPct?: number;
  minTransferSyllabusSimilarityPct?: number;
  extensionRequestLeadMonths?: number;
  masterMinDurationMonths?: number;
  masterMaxDurationMonths?: number;
  masterMaxExtensionMonths?: number;
  phdMinDurationMonths?: number;
  phdMaxDurationMonths?: number;
  phdMaxExtensionMonths?: number;
  masterDefenseNoticeWeeks?: number;
  phdDefenseNoticeWeeks?: number;
  defenseCommitteeMaxMonths?: number;
  minorRevisionMaxMonths?: number;
  majorRevisionMaxMonths?: number;
  masterRedefenseMonths?: number;
  phdRedefenseMonths?: number;
  bindingDecreeMaxMonths?: number;
  requiredPrintCopies?: number;
  requiredDigitalCopies?: number;
  diplomaExitMinCredits?: number;
  diplomaExitMinGpa?: number;
  topStudentExemptionMaxTimes?: number;
  topStudentExemptionMinCourses?: number;
}

export type TransferEquivalencyStatus =
  | 'PENDING'
  | 'UNDER_DEPT_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'REVOKED';

export interface CreditTransferEquivalencyRecord {
  id: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  programId: string;
  programNameAr: string;
  programNameEn: string;
  degreeTrack: DegreeTrack;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  requiredCredits: number;
  earnedCredits: number;
  sourceInstitutionAr: string;
  sourceInstitutionEn: string;
  sourceCountry: string;
  sourceProgram: string;
  sourceCourseCode: string;
  sourceCourseTitleAr: string;
  sourceCourseTitleEn: string;
  sourceCredits: number;
  sourceGrade: number;
  sourceCompletionYear: string;
  equivalentCourseId: string;
  equivalentCourseCode: string;
  equivalentCourseTitleAr: string;
  equivalentCourseTitleEn: string;
  equivalentCourseCredits: number;
  equivalentCourseIsRemedial: boolean;
  creditedHours: number;
  syllabusMatchPct: number;
  status: TransferEquivalencyStatus;
  decreeRef: string | null;
  committeeNotes: string | null;
  rejectionReason: string | null;
  submittedByUserId: string;
  submittedByNameAr: string;
  submittedByNameEn: string;
  submittedByRole: string;
  reviewedByUserId: string | null;
  reviewedByNameAr: string | null;
  reviewedByNameEn: string | null;
  reviewedByRole: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudentTransferQuotaSummary {
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  programNameAr: string;
  programNameEn: string;
  requiredCredits: number;
  earnedCredits: number;
  maxTransferableCredits: number;
  approvedTransferCredits: number;
  pendingTransferCredits: number;
  remainingTransferQuota: number;
  approvedCount: number;
  pendingCount: number;
}

export interface TransferEquivalencyWorkspaceResponse {
  rules: {
    minExternalGrade: number;
    minSyllabusMatchPct: number;
    maxProgramTransferPct: number;
  };
  summary: {
    totalRequests: number;
    pendingCount: number;
    underReviewCount: number;
    approvedCount: number;
    rejectedOrRevokedCount: number;
    totalApprovedCredits: number;
    uniqueStudentsCount: number;
  };
  equivalencies: CreditTransferEquivalencyRecord[];
  studentQuotas: StudentTransferQuotaSummary[];
}

export type WarningRiskSeverity = 'CRITICAL' | 'HIGH' | 'MODERATE' | 'CLEAR';

export type WarningTriggerCode =
  | 'GPA_BELOW_THRESHOLD'
  | 'EXAM_BARRED_ABSENCE'
  | 'ABSENCE_EARLY_WARNING'
  | 'ACADEMIC_LOAD_OVERLOAD'
  | 'WARNING_COUNT_CRITICAL'
  | 'SUSPENSION_OR_INTERRUPTION_LIMIT'
  | 'MASTERS_MIDTERM_EVAL_PENDING'
  | 'MASTERS_MIDTERM_EVAL_FAILED'
  | 'RESEARCH_STAGNATION_RISK'
  | 'OVERDUE_FINANCIAL_BALANCE';

export interface WarningTriggerDetail {
  code: WarningTriggerCode;
  severity: Exclude<WarningRiskSeverity, 'CLEAR'>;
  titleAr: string;
  titleEn: string;
  detailAr: string;
  detailEn: string;
  metricValue: string;
  thresholdValue: string;
}

export interface AdviceSuggestionItem {
  triggerCode: WarningTriggerCode;
  articleRef: string;
  titleAr: string;
  titleEn: string;
  messageAr: string;
  messageEn: string;
}

export interface StudentRiskAssessment {
  studentId: string;
  registrationNo: string;
  fullNameAr: string;
  fullNameEn: string;
  programId: string;
  programNameAr: string;
  programNameEn: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  degreeTrack: DegreeTrack;
  currentState: StudentLifecycleState;
  cumulativeGpa: number;
  minGraduationGpa: number;
  earnedCredits: number;
  requiredCredits: number;
  academicWarningsCount: number;
  maxAcademicWarnings: number;
  interruptedTermsCount: number;
  suspensionTermsUsed: number;
  financialHold: boolean;
  highestAbsencePct: number;
  barredCoursesCount: number;
  overloadedTermsCount: number;
  severity: WarningRiskSeverity;
  riskScore: number;
  triggers: WarningTriggerDetail[];
  recommendedAction:
    | 'TRIGGER_DISMISSAL'
    | 'ISSUE_ACADEMIC_WARNING'
    | 'DISPATCH_EARLY_ALERT'
    | 'NONE';
  lastAlertAt: string | null;
  advisingMeetingsCount?: number;
  lastAdvisingDate?: string | null;
  lastAdviceSentAt?: string | null;
  adviceSuggestions?: AdviceSuggestionItem[];
}

export interface WarningsEngineDispatchLog {
  id: string;
  studentId: string | null;
  registrationNo: string | null;
  studentNameAr: string | null;
  studentNameEn: string | null;
  eventType: string;
  channel: string;
  subject: string | null;
  messagePreview: string;
  provider: string;
  status: 'SENT' | 'SKIPPED' | 'FAILED';
  triggeredByUserId: string | null;
  readAt: string | null;
  createdAt: string;
}

export type AdvisingPlanStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'ESCALATED';

export interface AdvisingPlanRecord {
  id: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  programNameAr: string;
  programNameEn: string;
  cumulativeGpa: number;
  academicWarningsCount: number;
  maxAcademicWarnings: number;
  notificationId: string | null;
  advisingMeetingId: string | null;
  advisorUserId: string;
  advisorNameAr: string;
  advisorNameEn: string;
  advisorRole: string;
  subject: string;
  adviceMessage: string;
  actionPlan: string | null;
  deliveryMode: 'IN_PERSON' | 'ONLINE' | 'HYBRID';
  followUpDueDate: string;
  severity: WarningRiskSeverity;
  status: AdvisingPlanStatus;
  isOverdue: boolean;
  studentAcknowledgedAt: string | null;
  studentReply: string | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  escalatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdvisingMeetingRequestRecord {
  id: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  programNameAr: string;
  programNameEn: string;
  preferredMode: 'IN_PERSON' | 'ONLINE' | 'HYBRID';
  reasonText: string;
  status: 'PENDING' | 'SCHEDULED' | 'CLOSED';
  scheduledFor: string | null;
  advisorNotes: string | null;
  handledByNameAr: string | null;
  handledByNameEn: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ThesisMilestoneStageCode =
  | 'PROPOSAL_DRAFT'
  | 'LITERATURE_AND_CHAPTERS'
  | 'MIDTERM_PACKAGE'
  | 'PRE_DEFENSE_CHECK'
  | 'FINAL_BOUND_ARCHIVE';

export type ThesisMilestoneStatus =
  | 'NOT_STARTED'
  | 'SUBMITTED'
  | 'NEEDS_REVISION'
  | 'APPROVED'
  | 'REJECTED';

export interface ThesisMilestoneRecord {
  id: string;
  thesisId: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  programNameAr: string;
  programNameEn: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  thesisTitleAr: string;
  thesisTitleEn: string;
  primarySupervisorNameAr: string | null;
  primarySupervisorNameEn: string | null;
  stageCode: ThesisMilestoneStageCode;
  stageOrder: number;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  summaryText: string | null;
  documentRef: string | null;
  declaredSimilarityPct: number | null;
  plagiarismDeclared: boolean;
  dueDate: string | null;
  status: ThesisMilestoneStatus;
  isOverdue: boolean;
  isDueSoon: boolean;
  submissionCount: number;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedByNameAr: string | null;
  reviewedByNameEn: string | null;
  reviewerFeedback: string | null;
  lastRemindedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ThesisMilestoneSummary {
  total: number;
  notStarted: number;
  submitted: number;
  needsRevision: number;
  approved: number;
  rejected: number;
  overdue: number;
  dueSoon: number;
  completionPct: number;
}

export interface StudentThesisMilestonesResponse {
  hasThesis: boolean;
  thesis: {
    id: string;
    titleAr: string;
    titleEn: string;
    studentId: string;
    registrationNo: string;
    studentNameAr: string;
    studentNameEn: string;
    programNameAr: string;
    programNameEn: string;
    departmentNameAr: string;
    departmentNameEn: string;
    primarySupervisorNameAr: string | null;
    primarySupervisorNameEn: string | null;
    plagiarismPct: number | null;
    defenseDate: string | null;
    decreeRef: string | null;
  } | null;
  summary: ThesisMilestoneSummary;
  milestones: ThesisMilestoneRecord[];
}

export interface ThesisMilestoneReviewQueueResponse {
  summary: ThesisMilestoneSummary;
  items: ThesisMilestoneRecord[];
}

export interface ExecutiveKpiProgramBreakdown {
  programId: string;
  programCode: string;
  programNameAr: string;
  programNameEn: string;
  activeStudentsCount: number;
  averageGpa: number;
  atRiskCount: number;
  escalatedPlansCount: number;
  tuitionBilled: number;
  tuitionCollected: number;
  tuitionOutstanding: number;
  collectionRatePct: number;
}

export interface ExecutiveKpiSummaryResponse {
  generatedAt: string;
  totals: {
    activeStudentsCount: number;
    averageGpa: number;
    atRiskCount: number;
    openPlansCount: number;
    acknowledgedPlansCount: number;
    resolvedPlansCount: number;
    escalatedPlansCount: number;
    overdueFollowUpCount: number;
    pendingMeetingRequestsCount: number;
    tuitionBilled: number;
    tuitionCollected: number;
    tuitionOutstanding: number;
    collectionRatePct: number;
    pendingReissuesCount: number;
  };
  programs: ExecutiveKpiProgramBreakdown[];
}

export interface WarningsEngineWorkspaceResponse {
  rules: {
    minGraduationGpa: number;
    maxAcademicWarnings: number;
    absenceWarningPct: number;
    maxAbsencePct: number;
    maxTermCreditsLoad: number;
    maxConsecutiveInterruptedTerms: number;
  };
  summary: {
    totalEvaluated: number;
    atRiskCount: number;
    criticalCount: number;
    highCount: number;
    moderateCount: number;
    ceilingReachedCount: number;
    totalActiveWarnings: number;
    dispatchedAlertsLast30d: number;
    unadvisedAtRiskCount?: number;
    advisedRecentlyCount?: number;
    openPlansCount?: number;
    acknowledgedPlansCount?: number;
    escalatedPlansCount?: number;
    overdueFollowUpCount?: number;
    pendingMeetingRequestsCount?: number;
  };
  assessments: StudentRiskAssessment[];
  recentDispatches: WarningsEngineDispatchLog[];
  advisingPlans?: AdvisingPlanRecord[];
  urgentMeetingRequests?: AdvisingMeetingRequestRecord[];
}

export interface StudentRegistrySavedView {
  id: string;
  name: string;
  collegeId: string;
  departmentId: string;
  stateFilter: string;
  createdAt: string;
}

export type AdvisingSessionType =
  | 'THESIS_SUPERVISION'
  | 'COURSEWORK_ADVISING'
  | 'COMPREHENSIVE_PREP'
  | 'REVISION_REVIEW';

export type AdvisingDeliveryMode = 'IN_PERSON' | 'ONLINE' | 'HYBRID';

export type AdvisingComplianceOutcome = 'ON_TRACK' | 'NEEDS_FOLLOWUP' | 'AT_RISK';

export type AdvisingComplianceStatus = 'COMPLIANT' | 'DUE_SOON' | 'OVERDUE' | 'UNLOGGED';

export interface AdvisingMeetingLogItem {
  id: string;
  studentId: string;
  thesisId: string | null;
  advisorUserId: string;
  advisorNameAr: string;
  advisorNameEn: string;
  advisorRankAr: string;
  advisorRankEn: string;
  sessionType: AdvisingSessionType;
  deliveryMode: AdvisingDeliveryMode;
  meetingDate: string;
  durationMinutes: number;
  nextComplianceDueDate: string;
  complianceOutcome: AdvisingComplianceOutcome;
  topicsAr: string;
  topicsEn: string;
  actionItemsAr: string | null;
  actionItemsEn: string | null;
  decreeRef: string | null;
  studentAcknowledgedAt: string | null;
  createdByUserId: string;
  createdAt: string;
}

export interface StudentAdvisingComplianceSummary {
  totalMeetings: number;
  acknowledgedCount: number;
  lastMeetingDate: string | null;
  nextDueDate: string | null;
  complianceStatus: AdvisingComplianceStatus;
  daysUntilDue: number | null;
  statutoryIntervalDays: number;
}

export interface StudentAdvisingWorkspaceResponse {
  studentId: string;
  summary: StudentAdvisingComplianceSummary;
  meetings: AdvisingMeetingLogItem[];
}

export type ScheduledSessionEventType =
  | 'COMPREHENSIVE_EXAM'
  | 'THESIS_VIVA'
  | 'COURSE_EXAM';

export type ScheduledSessionStatus = 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';

export type CampusRoomType =
  | 'LECTURE_HALL'
  | 'DEFENSE_HALL'
  | 'SEMINAR_ROOM'
  | 'LAB'
  | 'VIRTUAL';

export interface CampusRoomRecord {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  buildingAr: string;
  buildingEn: string;
  roomType: CampusRoomType;
  floorLabel: string | null;
  equipment: string[];
  notes: string | null;
  collegeId: string | null;
  collegeNameAr: string | null;
  collegeNameEn: string | null;
  capacity: number;
  isVirtual: boolean;
  isActive: boolean;
  upcomingBookingsCount?: number;
}

export interface ExamDefenseScheduleItem {
  id: string;
  eventType: ScheduledSessionEventType;
  status: ScheduledSessionStatus;
  termCode: string | null;
  titleAr: string;
  titleEn: string;
  roomId: string;
  roomCode: string;
  roomNameAr: string;
  roomNameEn: string;
  roomCapacity: number;
  isVirtualRoom: boolean;
  collegeId: string | null;
  departmentId: string | null;
  studentId: string | null;
  studentRegNo: string | null;
  studentNameAr: string | null;
  studentNameEn: string | null;
  thesisId: string | null;
  courseId: string | null;
  courseCode: string | null;
  courseTitleAr: string | null;
  courseTitleEn: string | null;
  leadFacultyUserId: string | null;
  leadFacultyNameAr: string | null;
  leadFacultyNameEn: string | null;
  eventDate: string;
  startTime: string;
  endTime: string;
  expectedAttendees: number;
  decreeRef: string | null;
  notes: string | null;
  createdByUserId: string;
  createdAt: string;
}

export interface ScheduleConflictDetail {
  conflictType: 'ROOM' | 'STUDENT' | 'FACULTY' | 'COMMITTEE_MEMBER';
  conflictingScheduleId: string;
  conflictingTitleAr: string;
  conflictingTitleEn: string;
  eventDate: string;
  startTime: string;
  endTime: string;
  roomNameAr: string;
  roomNameEn: string;
  roomCode?: string | null;
  conflictingMemberNameAr?: string | null;
  conflictingMemberNameEn?: string | null;
  conflictingMemberRole?: string | null;
}

export interface RoomDayScheduleSlot {
  scheduleId: string;
  eventType: ScheduledSessionEventType;
  titleAr: string;
  titleEn: string;
  startTime: string;
  endTime: string;
  leadFacultyNameAr: string | null;
  leadFacultyNameEn: string | null;
  studentNameAr: string | null;
  studentNameEn: string | null;
  isOverlapping: boolean;
  isRestricted?: boolean;
}

export interface MemberBusySlot {
  scheduleId: string;
  eventType: ScheduledSessionEventType;
  titleAr: string;
  titleEn: string;
  eventDate: string;
  startTime: string;
  endTime: string;
  roomCode: string | null;
  roomNameAr: string;
  roomNameEn: string;
  roleInSession: string;
  isOverlapping: boolean;
  isRestricted?: boolean;
}

export interface CommitteeMemberScheduleStatus {
  memberKey: string;
  userId: string | null;
  memberNameAr: string;
  memberNameEn: string;
  roleLabel: string;
  source: 'LEAD_FACULTY' | 'PRIMARY_SUPERVISOR' | 'CO_SUPERVISOR' | 'DEFENSE_COMMITTEE';
  hasConflict: boolean;
  busySlots: MemberBusySlot[];
}

export interface SuggestedFreeSlot {
  startTime: string;
  endTime: string;
}

export interface ScheduleConflictPreviewResponse {
  hasConflict: boolean;
  roomOccupied: boolean;
  hasCommitteeConflict: boolean;
  hasStudentConflict: boolean;
  selectedRoom: {
    id: string;
    code: string;
    nameAr: string;
    nameEn: string;
    roomType: CampusRoomType;
    capacity: number;
    isVirtual: boolean;
    isActive: boolean;
  } | null;
  conflicts: ScheduleConflictDetail[];
  roomDaySchedules: RoomDayScheduleSlot[];
  memberSchedules: CommitteeMemberScheduleStatus[];
  suggestedFreeSlots: SuggestedFreeSlot[];
}

export interface ExamDefenseWorkspaceResponse {
  rooms: CampusRoomRecord[];
  schedules: ExamDefenseScheduleItem[];
  summary: {
    totalScheduled: number;
    upcomingCount: number;
    vivaCount: number;
    comprehensiveCount: number;
    courseExamCount: number;
    activeRoomsCount: number;
  };
}

export interface DepartmentGovernanceStudentItem {
  id: string;
  registrationNo: string;
  fullNameAr: string;
  fullNameEn: string;
  programId: string;
  programNameAr: string;
  programNameEn: string;
  degreeTrack: DegreeTrack;
  currentState: StudentLifecycleState;
  cumulativeGpa: number | 'MASKED_FINANCIAL_HOLD';
  earnedCredits: number;
  requiredCredits: number;
  academicWarningsCount: number;
  comprehensiveExamPassed: boolean;
  financialHold: boolean;
  enrolledTerm: string;
  thesisId: string | null;
  hasPrimarySupervisor: boolean;
}

export interface DepartmentGovernanceThesisSupervisor {
  assignmentId: string;
  supervisorUserId: string;
  fullNameAr: string;
  fullNameEn: string;
  academicRankAr: string;
  academicRankEn: string;
  roleType: 'PRIMARY' | 'CO_SUPERVISOR';
}

export interface DepartmentGovernanceCommitteeMember {
  id: string;
  memberNameAr: string;
  memberNameEn: string;
  affiliationAr: string;
  affiliationEn: string;
  roleLabel: 'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR';
  email?: string | null;
  expiresAt: string | null;
}

export interface DepartmentGovernanceThesisItem {
  id: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  degreeTrack: DegreeTrack;
  programNameAr: string;
  programNameEn: string;
  currentState: StudentLifecycleState;
  academicWarningsCount: number;
  titleAr: string;
  titleEn: string;
  proposalApprovedAt: string | null;
  plagiarismPct: number | null;
  isReadyForDefense: boolean;
  defenseDate: string | null;
  defenseVenue: string | null;
  verdict: DefenseVerdict | null;
  decreeRef: string | null;
  midtermEvalStatus?: MasterMidtermEvalStatus;
  midtermEvalScore?: number | null;
  midtermEvalDate?: string | null;
  midtermEvalDecreeRef?: string | null;
  midtermEvalRemarksAr?: string | null;
  midtermEvalRemarksEn?: string | null;
  supervisors: DepartmentGovernanceThesisSupervisor[];
  reportsCount: number;
  latestReport: {
    id: string;
    reportTerm: string;
    completionPct: number;
    isSatisfactory: boolean;
    remarksAr: string;
    remarksEn: string;
    submittedAt: string;
  } | null;
  defenseCommittee: DepartmentGovernanceCommitteeMember[];
  committeeSummary: {
    count: number;
    hasChair: boolean;
    hasExternal: boolean;
    hasInternal: boolean;
    hasSupervisor: boolean;
    isDecree501Complete: boolean;
  };
}

export interface DepartmentGovernanceSupervisorCapacity {
  id: string;
  fullNameAr: string;
  fullNameEn: string;
  academicRankAr: string;
  academicRankEn: string;
  roles: string[];
  taughtCoursesCount: number;
  adminDutiesCount: number;
  adminCourseEquivalentLoad: number;
  effectiveTeachingLoad: number;
  activeSupervisedCount: number;
  mastersThesesCount: number;
  doctorateThesesCount: number;
  maxCoursesPerLecturer: number;
  maxConcurrentSupervisedStudents: number;
  departmentTheses: Array<{
    thesisId: string;
    studentId: string;
    registrationNo: string;
    studentNameAr: string;
    studentNameEn: string;
    roleType: 'PRIMARY' | 'CO_SUPERVISOR';
    currentState: StudentLifecycleState;
  }>;
}

export type DefenseSchedulingDocumentMode = 'FORMAL_DEFENSE_ORDER' | 'DEPT_NOMINATION_DRAFT';

export interface DefenseCommitteeEmailDispatchLog {
  id: string;
  documentHash: string;
  thesisId: string;
  scheduleId: string | null;
  memberId: string | null;
  recipientNameAr: string;
  recipientNameEn: string;
  recipientRole: string;
  recipientEmailMasked: string;
  subject: string;
  provider: string;
  deliveryStatus: 'SENT' | 'QUEUED_PORTAL' | 'SKIPPED' | 'FAILED';
  errorDetail: string | null;
  createdAt: string;
}

export interface DefenseSchedulingDocumentItem {
  hash: string;
  serialNo: string;
  thesisId: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  degreeTrack: DegreeTrack;
  programNameAr: string;
  programNameEn: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeNameAr: string;
  collegeNameEn: string;
  thesisTitleAr: string;
  thesisTitleEn: string;
  plagiarismPct: number | null;
  isDraftWatermark: boolean;
  documentMode: DefenseSchedulingDocumentMode;
  decreeRef: string;
  councilSessionRef: string | null;
  scheduleId: string | null;
  eventDate: string | null;
  startTime: string | null;
  endTime: string | null;
  roomId: string | null;
  roomCode: string | null;
  roomNameAr: string | null;
  roomNameEn: string | null;
  buildingAr: string | null;
  buildingEn: string | null;
  isVirtualRoom: boolean;
  notesAr: string | null;
  notesEn: string | null;
  verifyUrl: string;
  qrDataUrl: string;
  signatureVerified: boolean;
  issuedByNameAr: string;
  issuedByNameEn: string;
  issuedAt: string;
  revokedAt: string | null;
  committeeMembers: Array<{
    id: string;
    memberNameAr: string;
    memberNameEn: string;
    affiliationAr: string;
    affiliationEn: string;
    roleLabel: 'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR';
    emailMasked: string | null;
  }>;
  dispatchLogs: DefenseCommitteeEmailDispatchLog[];
}

export interface DepartmentGovernanceResponse {
  department: {
    id: string;
    code: string;
    nameAr: string;
    nameEn: string;
    collegeId: string;
    collegeNameAr: string;
    collegeNameEn: string;
  };
  availableDepartments: Array<{
    id: string;
    code: string;
    nameAr: string;
    nameEn: string;
    collegeId: string;
  }>;
  academicParams: {
    maxConcurrentSupervisedStudents: number;
    maxPlagiarismPct: number;
    maxCoursesPerLecturer: number;
    minGraduationGpa: number;
  };
  smtpStatus: {
    configured: boolean;
    provider: 'GOOGLE_SMTP' | 'CUSTOM_SMTP';
    fromMasked: string;
  };
  kpis: {
    totalStudents: number;
    courseworkCount: number;
    comprehensivePendingCount: number;
    proposalPendingCount: number;
    activeResearchCount: number;
    defenseStageCount: number;
    suspendedInterruptedCount: number;
    graduatedCount: number;
    totalTheses: number;
    studentsNeedingSupervisor: number;
    defenseReadyThesesCount: number;
    committeeCompleteCount: number;
    upcomingSchedulesCount: number;
    vivaSchedulesCount: number;
  };
  stageCounts: Record<string, number>;
  students: DepartmentGovernanceStudentItem[];
  theses: DepartmentGovernanceThesisItem[];
  supervisors: DepartmentGovernanceSupervisorCapacity[];
  schedules: ExamDefenseScheduleItem[];
  rooms: CampusRoomRecord[];
  allRooms?: CampusRoomRecord[];
  defenseSchedulingDocuments: DefenseSchedulingDocumentItem[];
}

export interface CollegeGovernanceDepartmentSummary {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  totalStudents: number;
  courseworkCount: number;
  researchCount: number;
  defenseStageCount: number;
  graduatedCount: number;
  suspendedCount: number;
  pendingDeptGradeApprovals: number;
  pendingCollegeGradeLocks: number;
  pendingCommitteesCount: number;
  pendingRevisionsCount: number;
  pendingRequestsCount: number;
}

export interface CollegeGovernanceGradeRow {
  gradeId: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  midtermScore: number;
  researchActivity: number;
  finalExamScore: number;
  totalScore: number;
  letterGrade: string;
  status: GradeStatus;
  isBarredFromExam: boolean;
  absencePercentage: number;
  decreeRef: string | null;
  appealReason: string | null;
  submittedByUserId: string | null;
  approvedByDeptUserId: string | null;
}

export interface CollegeGovernanceCourseLockItem {
  courseId: string;
  code: string;
  titleAr: string;
  titleEn: string;
  credits: number;
  isRemedial: boolean;
  departmentId: string;
  departmentCode: string;
  departmentNameAr: string;
  departmentNameEn: string;
  termCode: string;
  instructorNameAr: string;
  instructorNameEn: string;
  totalEnrollments: number;
  draftCount: number;
  submittedCount: number;
  approvedByDeptCount: number;
  lockedByCollegeCount: number;
  underReviewCount: number;
  barredCount: number;
  canLockCourse: boolean;
  grades: CollegeGovernanceGradeRow[];
}

export interface CollegeGovernanceThesisItem extends DepartmentGovernanceThesisItem {
  departmentId: string;
  departmentCode: string;
  departmentNameAr: string;
  departmentNameEn: string;
  latestSchedulingDoc: {
    hash: string;
    serialNo: string;
    documentMode: DefenseSchedulingDocumentMode;
    isDraftWatermark: boolean;
    issuedAt: string;
  } | null;
}

export interface CollegeGovernanceStudentItem extends DepartmentGovernanceStudentItem {
  departmentId: string;
  departmentCode: string;
  departmentNameAr: string;
  departmentNameEn: string;
}

export interface CollegeGovernanceStudentRequestItem {
  id: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  requestType: string;
  details: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
}

export interface CollegeGovernanceResponse {
  college: {
    id: string;
    code: string;
    nameAr: string;
    nameEn: string;
  };
  availableColleges: Array<{
    id: string;
    code: string;
    nameAr: string;
    nameEn: string;
  }>;
  academicParams: {
    maxPlagiarismPct: number;
    maxConcurrentSupervisedStudents: number;
    minGraduationGpa: number;
  };
  kpis: {
    totalStudents: number;
    departmentsCount: number;
    pendingCollegeGradeLocks: number;
    lockedGradesCount: number;
    underReviewGradesCount: number;
    pendingCommitteesCount: number;
    completeCommitteesCount: number;
    pendingRevisionsCount: number;
    pendingRequestsCount: number;
    defenseScheduledCount: number;
  };
  departments: CollegeGovernanceDepartmentSummary[];
  students: CollegeGovernanceStudentItem[];
  courses: CollegeGovernanceCourseLockItem[];
  theses: CollegeGovernanceThesisItem[];
  requests: CollegeGovernanceStudentRequestItem[];
  defenseSchedulingDocuments: DefenseSchedulingDocumentItem[];
  rooms: CampusRoomRecord[];
}

export type AnnouncementCategory =
  | 'GENERAL'
  | 'EXAMS'
  | 'THESIS_DEFENSE'
  | 'ADMISSIONS'
  | 'DEADLINE'
  | 'DECREE';

export type AnnouncementPriority = 'NORMAL' | 'IMPORTANT' | 'URGENT';

export type AnnouncementScopeLevel = 'UNIVERSITY' | 'COLLEGE' | 'DEPARTMENT';

export type AnnouncementAudience = 'ALL' | 'STUDENTS' | 'FACULTY' | 'DEPARTMENT_STAFF';

export interface AnnouncementItem {
  id: string;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  category: AnnouncementCategory;
  priority: AnnouncementPriority;
  scopeLevel: AnnouncementScopeLevel;
  targetCollegeId: string | null;
  targetCollegeNameAr: string | null;
  targetCollegeNameEn: string | null;
  targetDepartmentId: string | null;
  targetDepartmentNameAr: string | null;
  targetDepartmentNameEn: string | null;
  targetAudience: AnnouncementAudience;
  isPinned: boolean;
  decreeRef: string | null;
  publishAt: string;
  expiresAt: string | null;
  isExpired: boolean;
  isArchived: boolean;
  createdByUserId: string;
  createdByRole: string;
  createdByNameAr: string;
  createdByNameEn: string;
  createdAt: string;
  updatedAt: string;
  isAcknowledged: boolean;
  acknowledgementsCount: number;
  canEdit: boolean;
}

export interface PublicAnnouncementItem {
  id: string;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  category: AnnouncementCategory;
  priority: AnnouncementPriority;
  scopeLevel: 'UNIVERSITY';
  isPinned: boolean;
  decreeRef: string | null;
  publishAt: string;
  expiresAt: string | null;
  createdByNameAr: string;
  createdByNameEn: string;
}

export interface AnnouncementManageScopeOption {
  scopeLevel: AnnouncementScopeLevel;
  collegeId: string | null;
  collegeNameAr: string | null;
  collegeNameEn: string | null;
  departmentId: string | null;
  departmentNameAr: string | null;
  departmentNameEn: string | null;
  labelAr: string;
  labelEn: string;
}

export interface AnnouncementsBoardResponse {
  canPublish: boolean;
  isReadOnly: boolean;
  scopeOptions: AnnouncementManageScopeOption[];
  kpis: {
    totalVisible: number;
    activeCount: number;
    urgentImportantCount: number;
    pinnedCount: number;
    unreadCount: number;
    acknowledgedCount: number;
    archivedCount: number;
  };
  announcements: AnnouncementItem[];
}

export type StudyPlanRequirementType =
  | 'GENERAL'
  | 'CORE_MANDATORY'
  | 'ELECTIVE'
  | 'RESEARCH_SEMINAR'
  | 'THESIS'
  | 'REMEDIAL';

export type StudyPlanStudentCourseStatus =
  | 'PASSED'
  | 'ENROLLED'
  | 'FAILED_OR_RETAKE'
  | 'NOT_STARTED';

export interface ProgramStudyPlanCourseItem {
  id: string;
  programId: string;
  courseId: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  credits: number;
  theoryHours?: number;
  practicalHours?: number;
  isRemedial: boolean;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  instructorUserId: string | null;
  instructorNameAr: string | null;
  instructorNameEn: string | null;
  prerequisites: CoursePrerequisiteSummary[];
  requirementType: StudyPlanRequirementType;
  recommendedSemester: number;
  isMandatory: boolean;
  notes: string | null;
  studentStatus?: StudyPlanStudentCourseStatus;
  studentGradeLabelAr?: string | null;
  studentGradeLabelEn?: string | null;
  studentScore?: number | 'MASKED_FINANCIAL_HOLD' | null;
  studentGpaPoints?: number | null;
  studentLetterGrade?: string | null;
  prerequisitesMet?: boolean;
  missingPrerequisiteCodes?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ProgramStudyPlanSemesterSummary {
  semester: number;
  coursesCount: number;
  degreeCredits: number;
  remedialCredits: number;
}

export interface ProgramStudyPlanSummary {
  totalItemsCount: number;
  totalPlannedCredits: number;
  coreMandatoryCredits: number;
  generalCredits?: number;
  mandatoryCredits?: number;
  electiveCredits: number;
  requiredElectiveCredits?: number;
  maxElectiveCredits?: number;
  researchSeminarCredits: number;
  thesisCredits?: number;
  remedialCredits: number;
  requiredCredits: number;
  creditsDelta: number;
  isCreditTargetMatched: boolean;
  semestersCount: number;
  semesterBreakdown: ProgramStudyPlanSemesterSummary[];
}

export interface ProgramStudyPlanStudentProgress {
  studentId: string;
  registrationNo: string;
  fullNameAr: string;
  fullNameEn: string;
  currentState: string;
  earnedTotalCredits: number;
  requiredTotalCredits: number;
  earnedMandatoryCredits: number;
  requiredMandatoryCredits: number;
  passedMandatoryCount: number;
  totalMandatoryCount: number;
  remainingMandatoryCount: number;
  earnedElectiveCredits: number;
  registeredElectiveCredits?: number;
  requiredElectiveCredits: number;
  maxElectiveCredits?: number;
  remainingElectiveCredits: number;
  remainingElectivePoolCredits?: number;
  cumulativeGpaPct: number | 'MASKED_FINANCIAL_HOLD';
  cumulativeGpa4: number | 'MASKED_FINANCIAL_HOLD';
  cumulativeLetterGrade: string;
  financialHold: boolean;
  thesisEligible: boolean;
  thesisRemainingCredits: number;
  academicWarningsCount: number;
}

export interface ProgramStudyPlanWorkspaceResponse {
  program: AcademicProgramRecord;
  items: ProgramStudyPlanCourseItem[];
  availableCourses: CourseRecord[];
  catalogCourses: CourseRecord[];
  summary: ProgramStudyPlanSummary;
  studentProgress?: ProgramStudyPlanStudentProgress | null;
  canManage: boolean;
}

export interface FacultyManagedCourseRef {
  id: string;
  code: string;
  titleAr: string;
  titleEn: string;
  credits: number;
  isRemedial: boolean;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  instructorUserId?: string | null;
  instructorNameAr?: string | null;
  instructorNameEn?: string | null;
}

export interface FacultyMemberRecord {
  id: string;
  email: string;
  nationalId: string;
  phoneNumber: string;
  fullNameAr: string;
  fullNameEn: string;
  academicRankAr: string;
  academicRankEn: string;
  academicCode?: string | null;
  facultyCapacity?: FacultyCapacityType;
  originalWorkplaceAr?: string | null;
  originalWorkplaceEn?: string | null;
  bankName?: string | null;
  bankBranch?: string | null;
  bankAccountNo?: string | null;
  isActive: boolean;
  hasCustomPassword: boolean;
  facultyRoles: RoleCode[];
  facultyRoleExpirations?: Record<string, string | null>;
  allRoles: string[];
  departments: FacultyDepartmentRef[];
  departmentIds: string[];
  assignedCourses: FacultyManagedCourseRef[];
  activeSupervisedCount: number;
  activeAdminDutiesCount: number;
  adminCourseEquivalentLoad: number;
  effectiveTeachingLoad: number;
  maxCoursesPerLecturer: number;
  maxConcurrentSupervisedStudents: number;
}

export interface FacultyManagementWorkspaceResponse {
  canManage: boolean;
  canCreateFaculty?: boolean;
  canManageStatus?: boolean;
  canManagePasscode?: boolean;
  canEditProfile?: boolean;
  canAssignCourses?: boolean;
  isReadOnly: boolean;
  faculty: FacultyMemberRecord[];
  departments: DepartmentLookup[];
  courses: FacultyManagedCourseRef[];
  limits: {
    maxCoursesPerLecturer: number;
    maxConcurrentSupervisedStudents: number;
  };
  allowedFacultyRoles: RoleCode[];
}

export type DocumentReissueType = 'ENROLLMENT_CERTIFICATE' | 'OFFICIAL_TRANSCRIPT' | 'BOTH';

export type DocumentReissueStatus =
  | 'PENDING_FEE'
  | 'FEE_ASSESSED'
  | 'PAID'
  | 'ISSUED'
  | 'REJECTED';

export interface DocumentReissueFeeSchedule {
  enrollmentCertificateFee: number;
  officialTranscriptFee: number;
  bothFee: number;
  currency: 'LYD';
  updatedAt: string | null;
  updatedByNameAr?: string | null;
  updatedByNameEn?: string | null;
}

export interface DocumentReissueRequestItem {
  id: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  programNameAr: string;
  programNameEn: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  financialHold: boolean;
  reissueType: DocumentReissueType;
  copyCount: number;
  reason: string;
  status: DocumentReissueStatus;
  suggestedFeeAmount: number;
  assessedFeeAmount: number | null;
  currency: 'LYD';
  receiptNo: string | null;
  financeNotes: string | null;
  rejectionReason: string | null;
  feeAssessedByNameAr: string | null;
  feeAssessedByNameEn: string | null;
  feeAssessedAt: string | null;
  paidByNameAr: string | null;
  paidByNameEn: string | null;
  paidAt: string | null;
  issuedEnrollmentHash: string | null;
  issuedTranscriptHash: string | null;
  issuedByNameAr: string | null;
  issuedByNameEn: string | null;
  issuedAt: string | null;
  requestedByNameAr: string;
  requestedByNameEn: string;
  requestedByRole: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentReissueWorkspaceResponse {
  feeSchedule: DocumentReissueFeeSchedule;
  requests: DocumentReissueRequestItem[];
  canCreateRequest: boolean;
  canAssessAndCollectFee: boolean;
  canIssueDocument: boolean;
  isReadOnly: boolean;
}

export type ScheduleDayOfWeek = 'SAT' | 'SUN' | 'MON' | 'TUE' | 'WED' | 'THU';

export interface CourseScheduleItem {
  id: string;
  courseId: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  instructorUserId: string | null;
  instructorNameAr: string | null;
  instructorNameEn: string | null;
  termCode: string;
  sectionCode: string;
  dayOfWeek: ScheduleDayOfWeek;
  startTime: string;
  endTime: string;
  roomId: string | null;
  roomCode: string | null;
  roomNameAr: string | null;
  roomNameEn: string | null;
  roomLabel: string | null;
  notes: string | null;
  createdAt: string;
}

export type TuitionLedgerEntryType =
  | 'TUITION_ASSESSMENT'
  | 'COURSE_FEE'
  | 'SUPERVISION_FEE'
  | 'SCHOLARSHIP_WAIVER'
  | 'PAYMENT'
  | 'ADJUSTMENT';

export interface TuitionFeeSchedule {
  programId: string;
  programCode: string;
  programNameAr: string;
  programNameEn: string;
  degreeTrack: DegreeTrack;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  requiredCredits?: number;
  registrationFee: number;
  perCreditFee: number;
  supervisionFee: number;
  currency: 'LYD';
  updatedAt: string | null;
}

export type FinancialFeeCategory =
  | 'TUITION'
  | 'EXAM_DEFENSE'
  | 'ADMINISTRATIVE'
  | 'PENALTY'
  | 'DOCUMENT';

export interface FinancialFeeTypeRecord {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  category: FinancialFeeCategory;
  defaultAmount: number;
  appliesToTrack: 'ALL' | DegreeTrack;
  isActive: boolean;
  decreeRef: string | null;
  descriptionAr: string | null;
  descriptionEn: string | null;
  usageCount?: number;
  createdByNameAr: string | null;
  createdByNameEn: string | null;
  updatedAt: string;
  createdAt: string;
}

export interface ImposeFeeRequestPayload {
  impositionMode: 'CATALOG_FEE' | 'TERM_TUITION' | 'CUSTOM_FEE';
  targetScope: 'STUDENT' | 'PROGRAM' | 'TRACK' | 'ALL_ACTIVE';
  studentIds?: string[];
  programId?: string;
  degreeTrack?: DegreeTrack;
  termCode: string;
  feeTypeId?: string;
  customAmount?: number;
  titleAr?: string;
  titleEn?: string;
  entryType?: TuitionLedgerEntryType;
  includeSupervision?: boolean;
  applyHoldIfDue?: boolean;
  skipDuplicateInTerm?: boolean;
  notifyStudents?: boolean;
  dueDate?: string;
  decreeRef: string;
  notes?: string;
}

export interface ImposeFeeResponse {
  batchId: string;
  imposedCount: number;
  skippedCount: number;
  totalImposedAmount: number;
  holdsAppliedCount: number;
  entryIds: string[];
  skippedStudents: Array<{
    studentId: string;
    registrationNo: string;
    reason: string;
  }>;
}

export interface TuitionLedgerEntry {
  id: string;
  studentId: string;
  registrationNo: string;
  studentNameAr: string;
  studentNameEn: string;
  programNameAr: string;
  programNameEn: string;
  termCode: string;
  entryType: TuitionLedgerEntryType;
  direction: 'DEBIT' | 'CREDIT';
  amount: number;
  descriptionAr: string;
  descriptionEn: string;
  receiptNo: string | null;
  decreeRef: string | null;
  feeTypeId?: string | null;
  dueDate?: string | null;
  createdByNameAr: string | null;
  createdByNameEn: string | null;
  createdAt: string;
}

export interface StudentTuitionSummary {
  studentId: string;
  registrationNo: string;
  fullNameAr: string;
  fullNameEn: string;
  programId: string;
  programNameAr: string;
  programNameEn: string;
  financialHold: boolean;
  totalDebits: number;
  totalCredits: number;
  balanceDue: number;
  currency: 'LYD';
}

export interface TuitionWorkspaceResponse {
  schedules: TuitionFeeSchedule[];
  feeCatalog?: FinancialFeeTypeRecord[];
  studentSummaries: StudentTuitionSummary[];
  entries: TuitionLedgerEntry[];
  canManage: boolean;
}

export interface WorkflowOutboxStats {
  pendingCount: number;
  processingCount: number;
  sentCount: number;
  failedCount: number;
  deadLetterCount: number;
}

export interface GradeGateEligibilityNotice {
  studentId: string;
  registrationNo: string;
  recommendedGate: 'COMPREHENSIVE_EXAM_PENDING' | 'THESIS_PROPOSAL_PENDING';
  earnedCredits: number;
  requiredCredits: number;
  cumulativeGpa: number;
  minGraduationGpa: number;
  notificationLogId?: string | null;
}

export interface DefensePreflightReadinessResult {
  thesisId: string;
  studentId: string;
  registrationNo: string;
  degreeTrack: DegreeTrack;
  isReady: boolean;
  blockers: Array<{
    code: string;
    messageAr: string;
    messageEn: string;
  }>;
  metrics: {
    plagiarismPct: number | null;
    maxPlagiarismPct: number;
    isReadyFlag: boolean;
    committeeMembersCount: number;
    hasChair: boolean;
    hasExternalExaminer: boolean;
    earnedCredits: number;
    requiredCredits: number;
    cumulativeGpa: number;
    minGraduationGpa: number;
    financialHold: boolean;
    comprehensiveExamPassed: boolean;
    midtermEvaluationPassed: boolean;
    hasSatisfactoryPeriodicReport: boolean;
    hasSupervisorConflict: boolean;
    missingMandatoryCoursesCount?: number;
    missingMandatoryCourseCodes?: string[];
  };
}

export interface CommandCenterSummaryResponse {
  activeRole: RoleCode;
  gradeCounts: {
    draft: number;
    submitted: number;
    deptApproved: number;
    underReview: number;
    locked: number;
    total: number;
  };
  pendingApplicationsCount: number;
  pendingApplicationsSpotlight: Array<{
    id: string;
    trackingCode: string;
    fullNameAr: string;
    fullNameEn: string;
    programNameAr: string;
    programNameEn: string;
    status: string;
  }>;
  pendingRequestsCount: number;
  pendingRequestsSpotlight: Array<{
    id: string;
    studentId: string;
    registrationNo: string;
    studentNameAr: string;
    studentNameEn: string;
    requestType: string;
    status: string;
  }>;
  pendingExcusesCount: number;
  pendingExcusesSpotlight: Array<{
    id: string;
    courseCode: string;
    studentNameAr: string;
    studentNameEn: string;
    status: string;
  }>;
  attendanceCoursesCount: number;
  reissues: {
    needFinanceCount: number;
    paidReadyCount: number;
    paidSpotlight: Array<{
      id: string;
      studentId: string;
      registrationNo: string;
      studentNameAr: string;
      studentNameEn: string;
      reissueType: string;
      copyCount: number;
      status: string;
    }>;
  };
  underReviewSpotlight: Array<{
    gradeId: string;
    studentNameAr: string;
    studentNameEn: string;
    courseCode: string;
    courseTitleAr: string;
    courseTitleEn: string;
    termCode: string;
    totalScore: number | null;
  }>;
  tuitionStats: {
    pendingStudentsCount: number;
    totalOutstanding: number;
  } | null;
  pendingTransfersCount: number;
  archiveCount: number;
  postureSummary: {
    totalRoles: number;
    privilegedMfaUsersCount: number;
    privilegedUsersCount: number;
    expiringSoonRolesCount: number;
    expiredRolesCount: number;
    auditLogsCount: number;
  } | null;
  outboxStats?: WorkflowOutboxStats | null;
  pendingGradeOverridesCount?: number;
  pendingGradeOverridesSpotlight?: Array<{
    id: string;
    gradeId: string;
    courseCode: string;
    studentNameAr: string;
    studentNameEn: string;
    requestedByNameAr: string;
    requestedByNameEn: string;
    createdAt: string;
  }>;
}

export type MigrationDatasetKey =
  | 'org_programs'
  | 'courses'
  | 'staff_users'
  | 'students'
  | 'enrollments_grades'
  | 'theses'
  | 'refaq_legacy_theses'
  | 'refaq_legacy_students';

export type MigrationFileFormat = 'xlsx' | 'csv' | 'json';

export type MigrationColumnValidationType =
  | 'degree_track'
  | 'role_code'
  | 'scope_level'
  | 'student_state'
  | 'grade_status'
  | 'verdict'
  | 'boolean';

export interface MigrationInspectColumn {
  name: string;
  sampleValues: string[];
  nonEmptyCount: number;
}

export interface MigrationInspectResponse {
  fileName: string;
  fileFormat: MigrationFileFormat;
  detectedDelimiter?: ',' | ';';
  activeSheetName?: string;
  detectedDataset: MigrationDatasetKey | null;
  totalRows: number;
  sheetNames: string[];
  sourceColumns: MigrationInspectColumn[];
  suggestedMappingsByDataset: Record<MigrationDatasetKey, Record<string, string>>;
}

export interface SchemaMappingSampleIssue {
  rowNumber: number;
  value: string;
  severity: 'ERROR' | 'WARNING';
  reasonAr: string;
  reasonEn: string;
}

export interface SchemaMappingColumnCheck {
  targetKey: string;
  labelAr: string;
  labelEn: string;
  required: boolean;
  sourceColumn: string | null;
  status: 'VALID' | 'WARNING' | 'ERROR' | 'UNMAPPED_REQUIRED' | 'UNMAPPED_OPTIONAL';
  totalDataRows: number;
  validCount: number;
  emptyCount: number;
  errorCount: number;
  warningCount: number;
  referenceMatchedCount?: number;
  referenceMissingCount?: number;
  referenceMissingSamples?: string[];
  sampleIssues: SchemaMappingSampleIssue[];
}

export interface SchemaMappingDuplicateConflict {
  sourceColumn: string;
  targetKeys: string[];
}

export interface SchemaMappingValidationReport {
  dataset: MigrationDatasetKey;
  fileName: string;
  fileFormat: MigrationFileFormat;
  activeSheetName?: string;
  status: 'READY' | 'WARNINGS' | 'BLOCKED';
  totalDataRows: number;
  requiredMappedCount: number;
  requiredTotalCount: number;
  mappedColumnsCount: number;
  unmappedSourceColumns: string[];
  duplicateMappings: SchemaMappingDuplicateConflict[];
  missingRequiredKeys: string[];
  blockingIssuesAr: string[];
  blockingIssuesEn: string[];
  warningsAr: string[];
  warningsEn: string[];
  columnChecks: SchemaMappingColumnCheck[];
}

export interface MigrationBatchRecord {
  id: string;
  auditLogId: string | null;
  fileName: string;
  fileFormat: MigrationFileFormat;
  datasetKey: string;
  duplicateMode: 'UPSERT' | 'SKIP';
  errorMode: 'STRICT' | 'VALID_ONLY';
  decreeRef: string;
  fieldMapping: Record<string, string> | null;
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  errorCount: number;
  gpaRecalculatedCount: number;
  executedByUserId: string;
  actorNameAr: string;
  actorNameEn: string;
  executedByRole: string;
  createdAt: string;
}

export interface MigrationRecordAuditItem {
  id: string;
  batchId: string;
  fileName: string | null;
  fileFormat: MigrationFileFormat | null;
  datasetKey: string;
  rowNumber: number;
  recordKey: string;
  entityType: string;
  entityId: string | null;
  action: 'CREATE' | 'UPDATE' | 'SKIP' | 'ERROR_SKIPPED';
  summaryAr: string;
  summaryEn: string;
  mappedPayload: Record<string, unknown> | null;
  validationWarnings: string[];
  validationErrors: string[];
  decreeRef: string;
  actorUserId: string;
  actorNameAr: string;
  actorNameEn: string;
  createdAt: string;
}

export type FacultyCapacityType = 'COLLABORATING' | 'PERMANENT' | 'VISITING';

export type FacultyAssignmentFormCode = 'SH_M_303' | 'FACULTY_LOAD_ASSIGNMENT';

export interface FacultyAssignmentCourseLine {
  courseId?: string | null;
  code: string;
  titleAr: string;
  titleEn: string;
  levelAr: string;
  levelEn: string;
  creditHours: number;
  lecturesCount: number;
  totalHours: number;
  recordedSessionsCount?: number;
}

export interface FacultyAssignmentSignatories {
  deptHeadName: string;
  deanName: string;
  facultyAffairsDirName: string;
  vpAcademicName: string;
}

export interface FacultyAssignmentFormRecord {
  id: string;
  formCode: FacultyAssignmentFormCode;
  serialNo: string;
  facultyUserId: string;
  facultyNameAr: string;
  facultyNameEn: string;
  termCode: string;
  capacity: FacultyCapacityType;
  collegeNameAr: string;
  collegeNameEn: string;
  departmentNameAr: string;
  departmentNameEn: string;
  academicRankAr: string;
  academicRankEn: string;
  originalWorkplaceAr: string;
  originalWorkplaceEn: string;
  academicCode: string;
  nationalId: string;
  bankName: string;
  bankBranch: string;
  bankAccountNo: string;
  courses: FacultyAssignmentCourseLine[];
  totalSemesterHours: number;
  adminDuties: FacultyAdminDutyItem[];
  supervisedThesesCount: number;
  signatories: FacultyAssignmentSignatories;
  decreeRef: string | null;
  notes: string | null;
  status: 'DRAFT' | 'ISSUED';
  verificationHash: string | null;
  verifyUrl: string | null;
  qrDataUrl: string | null;
  issuedByUserId: string;
  issuedByNameAr: string;
  issuedByNameEn: string;
  issuedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FacultyAssignmentFormWorkspaceResponse {
  canEdit: boolean;
  canIssue: boolean;
  isReadOnly: boolean;
  availableTerms: string[];
  selectedTermCode: string;
  professor: {
    userId: string;
    email: string;
    fullNameAr: string;
    fullNameEn: string;
    academicRankAr: string;
    academicRankEn: string;
    nationalId: string;
    academicCode: string;
    facultyCapacity: FacultyCapacityType;
    originalWorkplaceAr: string;
    originalWorkplaceEn: string;
    bankName: string;
    bankBranch: string;
    bankAccountNo: string;
    collegeNameAr: string;
    collegeNameEn: string;
    departmentNameAr: string;
    departmentNameEn: string;
  };
  defaultCourses: FacultyAssignmentCourseLine[];
  adminDuties: FacultyAdminDutyItem[];
  supervisedTheses: FacultyThesisSupervisionItem[];
  defaultSignatories: FacultyAssignmentSignatories;
  savedForms: FacultyAssignmentFormRecord[];
}

export interface StudentRegistryExtractItem {
  id: string;
  registrationNo: string;
  fullNameAr: string;
  fullNameEn: string;
  nationalId: string;
  email: string;
  phoneNumber: string | null;
  degreeTrack: DegreeTrack | string;
  programId: string;
  programNameAr: string;
  programNameEn: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeId: string;
  collegeNameAr: string;
  collegeNameEn: string;
  currentState: StudentLifecycleState | string;
  cumulativeGpa: number | 'MASKED_FINANCIAL_HOLD';
  earnedCredits: number;
  requiredCredits: number;
  academicWarningsCount: number;
  comprehensiveExamPassed: boolean;
  financialHold: boolean;
  enrolledTerm: string;
  enrolledDate: string;
  lastActivityAt: string;
  lastTransitionAt: string | null;
  lastDocumentIssuedAt: string | null;
}

export interface ProductionReadinessCheckItem {
  id: string;
  category: 'INFRASTRUCTURE' | 'SECRETS' | 'IDENTITY' | 'DATABASE';
  labelAr: string;
  labelEn: string;
  detailAr: string;
  detailEn: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  requiredForGoLive: boolean;
}

export interface ProductionReadinessReport {
  checkedAt: string;
  nodeEnv: string;
  overallReady: boolean;
  passedCount: number;
  totalChecks: number;
  hidePublicDemoDirectory: boolean;
  hidePublicDemoDirectorySource: 'env' | 'db' | 'default';
  secondaryModulesEnabled?: boolean;
  dbFileResolved: string;
  dbSizeKb: number;
  checks: ProductionReadinessCheckItem[];
}

