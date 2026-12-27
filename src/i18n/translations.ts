import {
  DefenseVerdict,
  DegreeTrack,
  GradeStatus,
  Locale,
  MasterMidtermEvalStatus,
  QaStandardCode,
  ReportFormType,
  RoleCode,
  ScheduledSessionEventType,
  ScheduledSessionStatus,
  StudentLifecycleState,
} from '../types/sis';

export const ROLE_LABELS: Record<RoleCode, { ar: string; en: string }> = {
  [RoleCode.SYSTEM_ADMIN]: { ar: 'مدير النظام والتقنية', en: 'System Administrator' },
  [RoleCode.UNIVERSITY_VP_ACADEMIC]: {
    ar: 'وكيل الجامعة للشؤون العلمية',
    en: 'VP for Academic Affairs',
  },
  [RoleCode.UNIVERSITY_GRAD_DIRECTOR]: {
    ar: 'مدير إدارة الدراسات العليا بالجامعة',
    en: 'Director of Graduate Studies',
  },
  [RoleCode.COLLEGE_DEAN_GRAD_CHAIR]: {
    ar: 'عميد الكلية / رئيس الدراسات العليا',
    en: 'College Dean / Grad Chair',
  },
  [RoleCode.HEAD_OF_DEPARTMENT]: {
    ar: 'رئيس القسم العلمي',
    en: 'Head of Academic Department',
  },
  [RoleCode.GRAD_REGISTRAR]: {
    ar: 'المسجل العام / مسجل الدراسات العليا',
    en: 'General / Graduate Registrar',
  },
  [RoleCode.COURSE_INSTRUCTOR]: {
    ar: 'أستاذ المقرر الدراسي',
    en: 'Course Instructor',
  },
  [RoleCode.GRADE_REVIEW_COMMITTEE]: {
    ar: 'لجنة المراجعة الموضوعية للدرجات',
    en: 'Objective Grade Review Committee',
  },
  [RoleCode.ACADEMIC_SUPERVISOR]: {
    ar: 'المشرف العلمي على الرسالة',
    en: 'Academic Supervisor',
  },
  [RoleCode.DEFENSE_COMMITTEE]: {
    ar: 'عضو لجنة المناقشة والحكم',
    en: 'Defense Committee Member',
  },
  [RoleCode.FINANCE_OFFICER]: {
    ar: 'المراقب المالي',
    en: 'Finance Officer',
  },
  [RoleCode.GRADUATE_STUDENT]: {
    ar: 'طالب دراسات عليا',
    en: 'Graduate Student',
  },
  [RoleCode.QUALITY_ASSURANCE_OFFICER]: {
    ar: 'مراقب الجودة والاعتماد (أدلة واستبيانات الجودة + قراءة فقط أكاديمياً)',
    en: 'Quality Assurance Officer (QA Workspace / Academic Read-Only)',
  },
};

export const LIFECYCLE_LABELS: Record<StudentLifecycleState, { ar: string; en: string }> = {
  [StudentLifecycleState.APPLICANT]: { ar: 'متقدم للقبول', en: 'Applicant' },
  [StudentLifecycleState.ADMITTED_PROVISIONAL]: {
    ar: 'قبول مبدئي / مشروط',
    en: 'Provisional Admission',
  },
  [StudentLifecycleState.ENROLLED_REMEDIAL]: {
    ar: 'مقيد بالمقررات الاستدراكية',
    en: 'Enrolled (Remedial)',
  },
  [StudentLifecycleState.ACTIVE_COURSEWORK]: {
    ar: 'منتظم في المقررات الدراسية',
    en: 'Active Coursework',
  },
  [StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING]: {
    ar: 'في انتظار الامتحان الشامل (دكتوراه)',
    en: 'Comprehensive Exam Pending',
  },
  [StudentLifecycleState.THESIS_PROPOSAL_PENDING]: {
    ar: 'بانتظار تسجيل عنوان الرسالة',
    en: 'Thesis Proposal Pending',
  },
  [StudentLifecycleState.ACTIVE_RESEARCH]: {
    ar: 'في مرحلة البحث وإعداد الرسالة',
    en: 'Active Research',
  },
  [StudentLifecycleState.DEFENSE_SCHEDULED]: {
    ar: 'مناقشة مجدولة',
    en: 'Defense Scheduled',
  },
  [StudentLifecycleState.DEFENSE_MINOR_REVISIONS]: {
    ar: 'تعديلات طفيفة بعد المناقشة (3 أشهر)',
    en: 'Minor Revisions (3 Months)',
  },
  [StudentLifecycleState.DEFENSE_MAJOR_REVISIONS]: {
    ar: 'تعديلات جوهرية وإعادة مناقشة',
    en: 'Major Revisions & Re-Defense',
  },
  [StudentLifecycleState.SUSPENDED]: { ar: 'إيقاف قيد معتمد', en: 'Suspended (Approved)' },
  [StudentLifecycleState.INTERRUPTED]: { ar: 'منقطع عن الدراسة', en: 'Interrupted' },
  [StudentLifecycleState.GRADUATED]: { ar: 'متخرج وممنوح الدرجة (مقفل)', en: 'Graduated (Locked)' },
  [StudentLifecycleState.DISMISSED_ACADEMIC]: {
    ar: 'مفصول أكاديمياً (مقفل)',
    en: 'Academically Dismissed (Locked)',
  },
  [StudentLifecycleState.DISMISSED_PLAGIARISM]: {
    ar: 'مفصول للإخلال بالأمانة العلمية (مقفل)',
    en: 'Dismissed for Plagiarism (Locked)',
  },
  [StudentLifecycleState.WITHDRAWN]: { ar: 'سحب ملف نهائي (مقفل)', en: 'Withdrawn (Locked)' },
};

export interface LifecycleTransitionRuleMeta {
  eventName: string;
  labelAr: string;
  labelEn: string;
  fromStates: StudentLifecycleState[];
  nextState: StudentLifecycleState;
  allowedRoles: RoleCode[];
}

export const LIFECYCLE_TRANSITION_CATALOG: LifecycleTransitionRuleMeta[] = [
  {
    eventName: 'APPROVE_ADMISSION',
    labelAr: 'اعتماد القبول المبدئي',
    labelEn: 'Approve Provisional Admission',
    fromStates: [StudentLifecycleState.APPLICANT],
    nextState: StudentLifecycleState.ADMITTED_PROVISIONAL,
    allowedRoles: [RoleCode.UNIVERSITY_GRAD_DIRECTOR],
  },
  {
    eventName: 'ENROLL_REMEDIAL',
    labelAr: 'التقييد بالمقررات الاستدراكية',
    labelEn: 'Enroll in Remedial Courses',
    fromStates: [StudentLifecycleState.ADMITTED_PROVISIONAL],
    nextState: StudentLifecycleState.ENROLLED_REMEDIAL,
    allowedRoles: [RoleCode.GRAD_REGISTRAR, RoleCode.HEAD_OF_DEPARTMENT],
  },
  {
    eventName: 'ACTIVATE_COURSEWORK',
    labelAr: 'الانتظام في مقررات التخصص',
    labelEn: 'Activate Core Coursework',
    fromStates: [
      StudentLifecycleState.ADMITTED_PROVISIONAL,
      StudentLifecycleState.ENROLLED_REMEDIAL,
    ],
    nextState: StudentLifecycleState.ACTIVE_COURSEWORK,
    allowedRoles: [RoleCode.GRAD_REGISTRAR, RoleCode.HEAD_OF_DEPARTMENT],
  },
  {
    eventName: 'ADVANCE_TO_COMPREHENSIVE_EXAM',
    labelAr: 'الإحالة للامتحان الشامل (دكتوراه)',
    labelEn: 'Advance to Comprehensive Exam (PhD)',
    fromStates: [StudentLifecycleState.ACTIVE_COURSEWORK],
    nextState: StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING,
    allowedRoles: [RoleCode.HEAD_OF_DEPARTMENT, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
  },
  {
    eventName: 'ADVANCE_TO_THESIS_PROPOSAL',
    labelAr: 'الترشيح لتسجيل عنوان الرسالة',
    labelEn: 'Advance to Thesis Proposal',
    fromStates: [
      StudentLifecycleState.ACTIVE_COURSEWORK,
      StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING,
    ],
    nextState: StudentLifecycleState.THESIS_PROPOSAL_PENDING,
    allowedRoles: [RoleCode.HEAD_OF_DEPARTMENT, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
  },
  {
    eventName: 'REGISTER_THESIS_AND_SUPERVISOR',
    labelAr: 'اعتماد عنوان الرسالة والمشرف',
    labelEn: 'Register Thesis & Supervisor',
    fromStates: [StudentLifecycleState.THESIS_PROPOSAL_PENDING],
    nextState: StudentLifecycleState.ACTIVE_RESEARCH,
    allowedRoles: [RoleCode.HEAD_OF_DEPARTMENT, RoleCode.COLLEGE_DEAN_GRAD_CHAIR, RoleCode.UNIVERSITY_GRAD_DIRECTOR],
  },
  {
    eventName: 'SCHEDULE_DEFENSE',
    labelAr: 'تحديد موعد المناقشة وتشكيل اللجنة',
    labelEn: 'Schedule Defense & Committee',
    fromStates: [
      StudentLifecycleState.ACTIVE_RESEARCH,
      StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
      StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
    ],
    nextState: StudentLifecycleState.DEFENSE_SCHEDULED,
    allowedRoles: [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
  },
  {
    eventName: 'RECORD_MINOR_REVISIONS',
    labelAr: 'إقرار تعديلات طفيفة (3 أشهر)',
    labelEn: 'Record Minor Revisions (3 Months)',
    fromStates: [StudentLifecycleState.DEFENSE_SCHEDULED],
    nextState: StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
    allowedRoles: [RoleCode.DEFENSE_COMMITTEE, RoleCode.UNIVERSITY_GRAD_DIRECTOR],
  },
  {
    eventName: 'RECORD_MAJOR_REVISIONS',
    labelAr: 'إقرار تعديلات جوهرية وإعادة مناقشة',
    labelEn: 'Record Major Revisions (Re-Defense)',
    fromStates: [StudentLifecycleState.DEFENSE_SCHEDULED],
    nextState: StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
    allowedRoles: [RoleCode.DEFENSE_COMMITTEE, RoleCode.UNIVERSITY_GRAD_DIRECTOR],
  },
  {
    eventName: 'AWARD_DEGREE',
    labelAr: 'منح الدرجة العلمية (تخرج نهائي)',
    labelEn: 'Award Degree (Graduated)',
    fromStates: [
      StudentLifecycleState.DEFENSE_SCHEDULED,
      StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
    ],
    nextState: StudentLifecycleState.GRADUATED,
    allowedRoles: [RoleCode.UNIVERSITY_VP_ACADEMIC],
  },
  {
    eventName: 'APPROVE_SUSPENSION',
    labelAr: 'الموافقة على إيقاف قيد فصلي',
    labelEn: 'Approve Semester Suspension',
    fromStates: [
      StudentLifecycleState.ACTIVE_COURSEWORK,
      StudentLifecycleState.ACTIVE_RESEARCH,
    ],
    nextState: StudentLifecycleState.SUSPENDED,
    allowedRoles: [RoleCode.HEAD_OF_DEPARTMENT, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
  },
  {
    eventName: 'RESUME_FROM_SUSPENSION',
    labelAr: 'استئناف القيد بعد الإيقاف',
    labelEn: 'Resume Study After Suspension',
    fromStates: [StudentLifecycleState.SUSPENDED, StudentLifecycleState.INTERRUPTED],
    nextState: StudentLifecycleState.ACTIVE_COURSEWORK,
    allowedRoles: [RoleCode.GRAD_REGISTRAR, RoleCode.HEAD_OF_DEPARTMENT, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
  },
  {
    eventName: 'MARK_INTERRUPTED',
    labelAr: 'تسجيل انقطاع عن الدراسة',
    labelEn: 'Mark Interrupted',
    fromStates: [
      StudentLifecycleState.ACTIVE_COURSEWORK,
      StudentLifecycleState.ACTIVE_RESEARCH,
    ],
    nextState: StudentLifecycleState.INTERRUPTED,
    allowedRoles: [RoleCode.GRAD_REGISTRAR, RoleCode.HEAD_OF_DEPARTMENT],
  },
  {
    eventName: 'TRIGGER_ACADEMIC_DISMISSAL',
    labelAr: 'قرار فصل أكاديمي نهائي',
    labelEn: 'Trigger Academic Dismissal',
    fromStates: [
      StudentLifecycleState.ACTIVE_COURSEWORK,
      StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING,
      StudentLifecycleState.THESIS_PROPOSAL_PENDING,
      StudentLifecycleState.ACTIVE_RESEARCH,
      StudentLifecycleState.SUSPENDED,
      StudentLifecycleState.INTERRUPTED,
      StudentLifecycleState.DEFENSE_SCHEDULED,
      StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
    ],
    nextState: StudentLifecycleState.DISMISSED_ACADEMIC,
    allowedRoles: [RoleCode.UNIVERSITY_VP_ACADEMIC],
  },
  {
    eventName: 'TRIGGER_PLAGIARISM_DISMISSAL',
    labelAr: 'فصل نهائي للإخلال بالأمانة العلمية',
    labelEn: 'Dismiss for Plagiarism',
    fromStates: [
      StudentLifecycleState.ACTIVE_RESEARCH,
      StudentLifecycleState.DEFENSE_SCHEDULED,
    ],
    nextState: StudentLifecycleState.DISMISSED_PLAGIARISM,
    allowedRoles: [RoleCode.UNIVERSITY_VP_ACADEMIC, RoleCode.DEFENSE_COMMITTEE],
  },
  {
    eventName: 'WITHDRAW',
    labelAr: 'سحب الملف نهائياً',
    labelEn: 'Permanent Withdrawal',
    fromStates: [
      StudentLifecycleState.APPLICANT,
      StudentLifecycleState.ADMITTED_PROVISIONAL,
      StudentLifecycleState.ENROLLED_REMEDIAL,
      StudentLifecycleState.ACTIVE_COURSEWORK,
      StudentLifecycleState.ACTIVE_RESEARCH,
      StudentLifecycleState.SUSPENDED,
    ],
    nextState: StudentLifecycleState.WITHDRAWN,
    allowedRoles: [RoleCode.GRAD_REGISTRAR, RoleCode.UNIVERSITY_GRAD_DIRECTOR],
  },
];

export const GRADE_STATUS_LABELS: Record<GradeStatus, { ar: string; en: string }> = {
  [GradeStatus.DRAFT]: { ar: 'مسودة قيد الرصد', en: 'Draft' },
  [GradeStatus.SUBMITTED_BY_INSTRUCTOR]: { ar: 'مُحالة من أستاذ المقرر', en: 'Submitted by Instructor' },
  [GradeStatus.APPROVED_BY_DEPT]: { ar: 'معتمدة من منسق القسم', en: 'Approved by Dept' },
  [GradeStatus.LOCKED_BY_COLLEGE]: { ar: 'معتمدة ومقفلة لائحياً', en: 'Locked by College' },
  [GradeStatus.UNDER_OBJECTIVE_REVIEW]: {
    ar: 'قيد المراجعة الموضوعية',
    en: 'Under Objective Review',
  },
};

export const DEGREE_TRACK_LABELS: Record<DegreeTrack, { ar: string; en: string }> = {
  [DegreeTrack.HIGH_DIPLOMA_MASTERS]: {
    ar: 'الإجازة العالية (الماجستير)',
    en: "Master's Degree (High Diploma)",
  },
  [DegreeTrack.DOCTORATE]: { ar: 'الإجازة الدقيقة (الدكتوراه)', en: 'Doctorate (PhD)' },
};

export const VERDICT_LABELS: Record<DefenseVerdict, { ar: string; en: string }> = {
  [DefenseVerdict.APPROVED_AS_IS]: { ar: 'إجازة الرسالة كما هي', en: 'Approved As Is' },
  [DefenseVerdict.APPROVED_MINOR_REVISIONS]: {
    ar: 'إجازة مع تعديلات طفيفة خلال 3 أشهر',
    en: 'Approved with Minor Revisions (3 Months)',
  },
  [DefenseVerdict.RESUBMIT_MAJOR_REVISIONS]: {
    ar: 'إعادة مناقشة بعد تعديلات جوهرية',
    en: 'Resubmit After Major Revisions',
  },
  [DefenseVerdict.REJECTED]: { ar: 'رفض الرسالة', en: 'Thesis Rejected' },
  [DefenseVerdict.REJECTED_PLAGIARISM]: {
    ar: 'رفض وإلغاء القيد للإخلال بالأمانة العلمية',
    en: 'Rejected & Dismissed (Plagiarism)',
  },
};

export const MASTERS_MIDTERM_EVAL_LABELS: Record<
  MasterMidtermEvalStatus,
  { ar: string; en: string }
> = {
  PENDING: {
    ar: 'بانتظار تقييم منتصف المدة',
    en: 'Mid-Term Eval Pending',
  },
  PASSED: {
    ar: 'مجتاز لتقييم منتصف المدة',
    en: 'Mid-Term Eval Passed',
  },
  REMEDIATION_REQUIRED: {
    ar: 'يستلزم استكمالاً (منتصف المدة)',
    en: 'Remediation Required',
  },
  FAILED: {
    ar: 'غير مجتاز (إنذار أكاديمي)',
    en: 'Mid-Term Eval Failed',
  },
};

export const COMMITTEE_ROLE_LABELS: Record<
  'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR',
  { ar: string; en: string }
> = {
  CHAIR: { ar: 'رئيس اللجنة', en: 'Committee Chair' },
  INTERNAL_EXAMINER: { ar: 'ممتحن داخلي', en: 'Internal Examiner' },
  EXTERNAL_EXAMINER: { ar: 'ممتحن خارجي', en: 'External Examiner' },
  SUPERVISOR: { ar: 'المشرف العلمي', en: 'Supervisor' },
};

export const SCHEDULE_EVENT_TYPE_LABELS: Record<
  ScheduledSessionEventType,
  { ar: string; en: string; textClass: string }
> = {
  THESIS_VIVA: {
    ar: 'مناقشة رسالة (فايفا)',
    en: 'Thesis Viva Defense',
    textClass: 'text-emerald-800',
  },
  COMPREHENSIVE_EXAM: {
    ar: 'الامتحان الشامل للدكتوراه',
    en: 'Ph.D. Comprehensive Exam',
    textClass: 'text-sky-800',
  },
  COURSE_EXAM: {
    ar: 'امتحان مقرر دراسات عليا',
    en: 'Graduate Course Exam',
    textClass: 'text-slate-800',
  },
};

export const SCHEDULE_STATUS_LABELS: Record<
  ScheduledSessionStatus,
  { ar: string; en: string; textClass: string }
> = {
  SCHEDULED: { ar: 'مجدول ومؤكد', en: 'Scheduled', textClass: 'text-emerald-800' },
  COMPLETED: { ar: 'مكتمل', en: 'Completed', textClass: 'text-slate-700' },
  CANCELLED: { ar: 'ملغى', en: 'Cancelled', textClass: 'text-red-700' },
};

export const REPORT_FORM_LABELS: Record<ReportFormType, { ar: string; en: string }> = {
  official_transcript: {
    ar: 'نموذج (1): كشف درجات خريج الرسمي',
    en: 'Form 01: Official Graduate Transcript',
  },
  graduation_certificate: {
    ar: 'الإفادة النهائية / شهادة منح الدرجة العلمية (التخرج)',
    en: 'Final Graduation Attestation & Degree Certificate',
  },
  enrollment_certificate: {
    ar: 'شهادة قيد وسجل أكاديمي للدراسات العليا',
    en: 'Official Enrollment & Academic Standing Certificate',
  },
  thesis_proposal_form: {
    ar: 'نموذج (2): استمارة تسجيل عنوان رسالة والمشرف',
    en: 'Form 02: Thesis Proposal & Supervisor Registration',
  },
  periodic_progress_report: {
    ar: 'نموذج (3): التقرير الدوري لمتابعة سير البحث',
    en: 'Form 03: Periodic Research Progress Report',
  },
  defense_committee_formation: {
    ar: 'نموذج (4): قرار تشكيل لجنة المناقشة والحكم',
    en: 'Form 04: Defense Committee Formation Decree',
  },
  defense_verdict_minutes: {
    ar: 'نموذج (5): محضر لجنة المناقشة وإقرار النتيجة',
    en: 'Form 05: Defense Committee Verdict Minutes',
  },
  course_results_roster: {
    ar: 'نموذج (6): كشف رصد واعتماد نتائج مقرر دراسي مجمّع',
    en: 'Form 06: Consolidated Course Results Roster',
  },
  batch_student_profiles: {
    ar: 'نموذج (7): حزمة تقارير ملفات الطلبة المجمّعة',
    en: 'Form 07: Batch Student Profile Reports',
  },
  student_profile_credential: {
    ar: 'بطاقة تعريف الطالب الموثقة برمز QR التشفيري',
    en: 'Signed Student Profile Credential (QR)',
  },
  suspension_request_form: {
    ar: 'نموذج (8): نموذج إيقاف القيد المؤقت',
    en: 'Form 08: Study Suspension (Deferral) Form',
  },
  course_withdrawal_form: {
    ar: 'نموذج (9): نموذج الانسحاب من مقرر / فصل دراسي',
    en: 'Form 09: Course / Term Withdrawal Form',
  },
  incomplete_course_form: {
    ar: 'نموذج (10): نموذج غير مكمل في مقرر دراسي',
    en: 'Form 10: Incomplete Course Grade Form',
  },
  file_withdrawal_form: {
    ar: 'نموذج (11): نموذج سحب ملف نهائي وإخلاء طرف',
    en: 'Form 11: Final File Withdrawal & Clearance Form',
  },
  faculty_assignment_303: {
    ar: 'نموذج ش.م (303) معدل — إحالة ساعات تدريس التعاون',
    en: 'Form SH.M (303): Collaborating Teaching Hours Referral',
  },
  faculty_comprehensive_assignment: {
    ar: 'نموذج التكليف الفصلي الشامل لعضو هيئة التدريس',
    en: 'Comprehensive Faculty Semester Assignment Form',
  },
};

export const QA_STANDARD_LABELS: Record<
  QaStandardCode,
  { code: string; ar: string; en: string; descAr: string; descEn: string }
> = {
  STD1_GOVERNANCE: {
    code: 'STD-1',
    ar: 'المعيار الأول: التخطيط والحوكمة وفصل السلطات',
    en: 'Standard 1: Planning, Governance & Separation of Powers',
    descAr: 'القيادة الأكاديمية، اللوائح، فصل السلطات، وسلامة سجل التدقيق',
    descEn: 'Academic leadership, bylaws, Maker-Checker SoD, and immutable audit integrity',
  },
  STD2_PROGRAMS: {
    code: 'STD-2',
    ar: 'المعيار الثاني: البرامج التعليمية والمناهج الدراسية',
    en: 'Standard 2: Academic Programs & Curriculum Design',
    descAr: 'توصيف برامج الماجستير والدكتوراه، الساعات المعتمدة، والمقررات الاستدراكية',
    descEn: 'Graduate program specifications, credit structure, and remedial coursework rules',
  },
  STD3_FACULTY: {
    code: 'STD-3',
    ar: 'المعيار الثالث: أعضاء هيئة التدريس والعبء الإشرافي',
    en: 'Standard 3: Faculty Members & Supervision Capacity',
    descAr: 'كفاءة أعضاء هيئة التدريس، النصاب التدريسي، وسقوف الإشراف البحثي',
    descEn: 'Faculty qualifications, teaching workload caps, and thesis supervision capacity',
  },
  STD4_STUDENTS_ASSESSMENT: {
    code: 'STD-4',
    ar: 'المعيار الرابع: الطلبة والتقييم وضبط الحضور',
    en: 'Standard 4: Students, Assessment & Attendance Integrity',
    descAr: 'ضوابط القبول، الحضور الذكي وحد الحرمان (25%)، واعتماد الدرجات والمراجعة الموضوعية',
    descEn: 'Admissions criteria, 25% attendance barring, 3-tier grading, and objective appeals',
  },
  STD5_RESEARCH_INTEGRITY: {
    code: 'STD-5',
    ar: 'المعيار الخامس: البحث العلمي والأمانة العلمية والمناقشات',
    en: 'Standard 5: Scientific Research, Plagiarism & Defense',
    descAr: 'الامتحان الشامل، فحص الاستلال (< 20%)، التقارير الدورية، ولجان المناقشة والتخرج',
    descEn: 'PhD comprehensive gate, <20% plagiarism screening, periodic progress, and viva defense',
  },
  STD6_RESOURCES_QA: {
    code: 'STD-6',
    ar: 'المعيار السادس: ضمان الجودة والتحسين المستمر والتغذية الراجعة',
    en: 'Standard 6: Quality Assurance, Surveys & Continuous Improvement',
    descAr: 'نشر استبيانات أصحاب المصلحة، تحليل الرضا، وتقارير مركز ضمان الجودة',
    descEn: 'Stakeholder surveys, satisfaction metrics, and NCQAAA accreditation reporting',
  },
};

export const UI_TEXT: Record<
  Locale,
  {
    universityName: string;
    systemTitle: string;
    decreeBadge: string;
    nav: {
      overview: string;
      noticeBoard: string;
      departmentGovernance: string;
      collegeGovernance: string;
      studentPortal: string;
      facultyPortal: string;
      gradeConsole: string;
      lifecycleResearch: string;
      officialReports: string;
      facultyManagement: string;
      facultyReports: string;
      qaCenter: string;
      governanceAudit: string;
      admissionsCoursesFinance: string;
      academicCalendar: string;
      graduateArchive: string;
      onlineAdmissions: string;
      helpCenter: string;
    };
    auth: {
      signIn: string;
      switchRole: string;
      signOut: string;
      portalNotInitialized: string;
      claimTitle: string;
      claimSubtitle: string;
      passcodeLabel: string;
      claimButton: string;
      selectAccount: string;
      loginButton: string;
      notSignedInPrompt: string;
      readOnlyNotice: string;
      expiredNotice: string;
      activeAccount: string;
    };
    overview: {
      title: string;
      subtitle: string;
      totalStudents: string;
      activeResearch: string;
      lockedGrades: string;
      verifiedDocs: string;
      directoryTitle: string;
      searchPlaceholder: string;
      allColleges: string;
      allStates: string;
      regNo: string;
      studentName: string;
      program: string;
      state: string;
      gpa: string;
      credits: string;
      financialStatus: string;
      clear: string;
      hold: string;
      openProfile: string;
      recentActivityTitle: string;
      recentActivitySubtitle: string;
      viewFullAuditLog: string;
      noRecentActivity: string;
      allActivityCategories: string;
      activitySearchPlaceholder: string;
      noFilteredRecentActivity: string;
      resetActivityFilters: string;
    };
    studentPortal: {
      title: string;
      selectStudent: string;
      financialHoldAlert: string;
      maskedValue: string;
      kpiGpa: string;
      kpiGpaThreshold: string;
      gpaIntegrityNotice: string;
      kpiEarnedCredits: string;
      kpiRetakeQuota: string;
      kpiWarnings: string;
      coreCoursesTitle: string;
      remedialCoursesTitle: string;
      remedialNotice: string;
      requestsTitle: string;
      requestRetake: string;
      requestReview: string;
      requestSuspension: string;
      courseCol: string;
      termAttemptCol: string;
      absenceCol: string;
      midtermCol: string;
      activityCol: string;
      finalCol: string;
      totalCol: string;
      labelCol: string;
      statusCol: string;
      barredBadge: string;
      registerCourseTitle: string;
      selectCourse: string;
      registerAsRetake: string;
      registerBtn: string;
      submitRequestBtn: string;
    };
    facultyPortal: {
      title: string;
      subtitle: string;
      tabs: {
        courses: string;
        grades: string;
        attendance: string;
        history: string;
      };
      performanceShortcut: string;
      refresh: string;
      kpiCourses: string;
      creditHoursLabel: string;
      weeklySlotsLabel: string;
      kpiEnrolled: string;
      kpiEnrolledHint: string;
      kpiPendingGrades: string;
      submittedOrLockedLabel: string;
      kpiAttendanceAlerts: string;
      barredCountLabel: string;
      liveSessionsLabel: string;
      searchPlaceholder: string;
      allTerms: string;
      scopeMine: string;
      scopeAll: string;
      emptyTitle: string;
      emptySubtitle: string;
      coursesTableTitle: string;
      coursesTableSubtitle: string;
      coursesCountSuffix: string;
      colCourse: string;
      colSchedule: string;
      colEnrolled: string;
      colGrades: string;
      colAttendance: string;
      colActions: string;
      creditsShort: string;
      remedialLabel: string;
      coreLabel: string;
      moreSlots: string;
      noScheduleYet: string;
      studentsUnit: string;
      noGradesYet: string;
      draftLabel: string;
      allSubmittedLabel: string;
      submittedShort: string;
      certifiedShort: string;
      liveNow: string;
      finalizedSessionsLabel: string;
      pendingExcusesLabel: string;
      barredShort: string;
      btnInputGrades: string;
      btnManageAttendance: string;
      timetableTitle: string;
      timetableSubtitle: string;
      launchSessionShort: string;
      backToCourses: string;
      focusedCourseLabel: string;
      allAssignedCourses: string;
      switchToAttendance: string;
      switchToGrades: string;
      history: {
        tabBtnTitle: string;
        courseFilterAll: string;
        searchStudentPlaceholder: string;
        scopeAllCoursework: string;
        scopeTaughtOnly: string;
        scopeCoreOnly: string;
        rosterTitle: string;
        rosterSubtitle: string;
        noStudentsTitle: string;
        noStudentsSubtitle: string;
        selectStudentPrompt: string;
        selectStudentDetail: string;
        financialHoldAlert: string;
        warningsUnit: string;
        gpaLabel: string;
        gpaThresholdPrefix: string;
        taughtAvgLabel: string;
        taughtCoursesUnit: string;
        creditsLabel: string;
        standingLabel: string;
        retakeQuotaPrefix: string;
        inputGradeBtn: string;
        openFullProfileBtn: string;
        progressionTitle: string;
        progressionSubtitle: string;
        colTerm: string;
        colTermCourses: string;
        colTermCredits: string;
        colTermGpa: string;
        colCumGpa: string;
        colDelta: string;
        coursesHistoryTitle: string;
        coursesHistorySubtitle: string;
        taughtByYouTag: string;
        colCourseTerm: string;
        colCourseName: string;
        colTypeCredits: string;
        colScores: string;
        colTotalGrade: string;
        colAbsence: string;
        colStatus: string;
        noCourseworkFiltered: string;
        attemptPrefix: string;
        retakeTag: string;
        barredTag: string;
        creditsShort: string;
        coreTag: string;
        remedialTag: string;
      };
    };
    grades: {
      title: string;
      subtitle: string;
      filterStatus: string;
      all: string;
      editScores: string;
      saveScores: string;
      batchEntryBtn: string;
      saveBatchBtn: string;
      cancelBatchBtn: string;
      issueCourseRoster: string;
      submitInstructor: string;
      approveDept: string;
      lockDean: string;
      openReview: string;
      commitReview: string;
      decreeRefLabel: string;
      requestRefLabel: string;
      reportRefLabel: string;
      newFinalScoreLabel: string;
      lockedBadge: string;
      absencePct: string;
      excused: string;
      unexcused: string;
      requestOverride: string;
      overrideModalTitle: string;
      overrideModalSubtitle: string;
      overrideSelectStudent: string;
      overrideReasonLabel: string;
      overrideReasonPlaceholder: string;
      overrideReasonHint: string;
      overrideProposeScoresLabel: string;
      overrideWorkflowNotice: string;
      overrideSubmitBtn: string;
      overridePendingLabel: string;
      overrideQueueTitle: string;
      overrideQueueSubtitle: string;
      overrideApproveReopenBtn: string;
      overrideRejectBtn: string;
      overrideReviewerNotesLabel: string;
      overrideReviewerNotesPlaceholder: string;
      overrideStatusPending: string;
      overrideStatusApproved: string;
      overrideStatusRejected: string;
    };
    lifecycle: {
      title: string;
      subtitle: string;
      currentState: string;
      comprehensiveExam: string;
      passed: string;
      pending: string;
      markCompPassed: string;
      availableTransitions: string;
      terminalLocked: string;
      transitionHistory: string;
      thesisSection: string;
      periodicReports: string;
      defenseCommittee: string;
      noThesis: string;
      decreeRefPlaceholder: string;
      notesPlaceholder: string;
      executeTransition: string;
      toggleFinancialHold: string;
    };
    reports: {
      title: string;
      subtitle: string;
      selectForm: string;
      selectStudent: string;
      generateBtn: string;
      printBtn: string;
      verifyTab: string;
      verifyPlaceholder: string;
      verifyBtn: string;
      validDocument: string;
      invalidDocument: string;
      draftWatermark: string;
    };
    audit: {
      title: string;
      subtitle: string;
      runComplianceSuite: string;
      complianceResults: string;
      auditTableTitle: string;
      timestamp: string;
      actorRole: string;
      action: string;
      entity: string;
      decreeRef: string;
      diff: string;
      rbacMatrixTitle: string;
    };
    facultyReports: {
      title: string;
      subtitle: string;
      filterTerm: string;
      filterDept: string;
      kpiFacultyCount: string;
      kpiAvgPerformanceRate: string;
      kpiAvgPassRate: string;
      kpiAvgAttendance: string;
      kpiSupervisionQuality: string;
      directoryTitle: string;
    };
    help: {
      title: string;
      subtitle: string;
      tabMyRole: string;
      tabManuals: string;
      tabTipsFaq: string;
      searchPlaceholder: string;
      selectRoleLabel: string;
      printManual: string;
      quickHelpBtn: string;
    };
  }
> = {
  'ar-LY': {
    universityName: 'جامعة الرفاق الأهلية — ليبيا',
    systemTitle: 'منظومة إدارة الدراسات العليا',
    decreeBadge: 'القرار رقم (501) لسنة 2010م وتعديلاته',
    nav: {
      overview: 'السجل العام',
      noticeBoard: 'الإعلانات',
      departmentGovernance: 'القسم العلمي',
      collegeGovernance: 'الكلية',
      studentPortal: 'ملف الطالب',
      facultyPortal: 'بوابة الأستاذ',
      gradeConsole: 'الدرجات',
      lifecycleResearch: 'الأطروحة',
      officialReports: 'الوثائق والنتائج',
      facultyManagement: 'هيئة التدريس',
      facultyReports: 'الأداء والتكليف',
      qaCenter: 'الجودة',
      governanceAudit: 'التدقيق',
      admissionsCoursesFinance: 'القبول والمالية',
      academicCalendar: 'التقويم',
      graduateArchive: 'الأرشيف',
      onlineAdmissions: 'القبول الإلكتروني',
      helpCenter: 'الأدلة',
    },
    auth: {
      signIn: 'تسجيل الدخول',
      switchRole: 'تبديل الصلاحية / الحساب',
      signOut: 'تسجيل الخروج',
      portalNotInitialized: 'يتطلب تعيين رمز الدخول الموحد للمنظومة لأول مرة',
      claimTitle: 'تفعيل رمز الدخول للمنظومة',
      claimSubtitle:
        'أنشئ رمز دخول تشفيرياً لمرة واحدة لتفعيل حسابات الأدوار الـ 13 بجامعة الرفاق الأهلية.',
      passcodeLabel: 'رمز الدخول (6 أحرف فأكثر)',
      claimButton: 'تفعيل وتشفير الرمز',
      selectAccount: 'اختر حساب الدور الجامعي',
      loginButton: 'دخول موثق',
      notSignedInPrompt: 'سجل الدخول بأحد الأدوار الـ 13 لتنفيذ الإجراءات المعتمدة.',
      readOnlyNotice:
        'صلاحية رقابية مخصصة: مراقب الجودة يدير أدلة الاعتماد والاستبيانات وتقارير مركز الجودة فقط، مع حظر صارم (403) عن أي تعديل أكاديمي أو مالي أو إداري.',
      expiredNotice: 'انتهت صلاحية عضوية اللجنة المؤقتة (403).',
      activeAccount: 'الحساب النشط',
    },
    overview: {
      title: 'سجل الطلبة',
      subtitle: 'متابعة القيد والمقررات والنتائج',
      totalStudents: 'إجمالي المقيدين',
      activeResearch: 'مرحلة البحث والمناقشة',
      lockedGrades: 'درجات مقفلة بالكلية',
      verifiedDocs: 'وثائق موثقة برمز QR',
      directoryTitle: 'دليل طلبة الماجستير والدكتوراه',
      searchPlaceholder: 'ابحث بالاسم أو رقم القيد...',
      allColleges: 'جميع الكليات',
      allStates: 'جميع الحالات',
      regNo: 'رقم القيد',
      studentName: 'اسم الطالب',
      program: 'البرنامج والقسم',
      state: 'الحالة اللائحية',
      gpa: 'المعدل التراكمي',
      credits: 'الوحدات',
      financialStatus: 'الوضع المالي',
      clear: 'مسدد',
      hold: 'حجز مالي',
      openProfile: 'فتح الملف',
      recentActivityTitle: 'النشاط الحديث في المنظومة',
      recentActivitySubtitle: 'أحدث 5 إجراءات نظام مسجلة في سجل التدقيق',
      viewFullAuditLog: 'سجل التدقيق الكامل',
      noRecentActivity: 'لا توجد إجراءات نظام مسجلة بعد.',
      allActivityCategories: 'جميع الفئات',
      activitySearchPlaceholder: 'ابحث في النشاط (الإجراء، المنفذ، القيد، القرار)...',
      noFilteredRecentActivity: 'لا توجد سجلات نشاط مطابقة لمعايير التصفية الحالية.',
      resetActivityFilters: 'إعادة ضبط التصفية',
    },
    studentPortal: {
      title: 'بوابة طالب الدراسات العليا',
      selectStudent: 'اختر ملف الطالب',
      financialHoldAlert:
        'تنبيه إداري: يوجد حجز مالي على هذا الملف — تم حجب المعدل التراكمي وتفاصيل الدرجات تلقائياً لحين التسوية.',
      maskedValue: 'محجوب لوجود حجز مالي',
      kpiGpa: 'المعدل التراكمي',
      kpiGpaThreshold: 'الحد الأدنى للتخرج: 70.00%',
      gpaIntegrityNotice:
        'المعدل العام يتم احتسابه تلقائياً من واقع سجل الدرجات المعتمدة لآخر محاولات الطالب في المواد الدراسية، والمنظومة محصّنة برمجياً ولا يمكن التلاعب به أو تعديله يدوياً.',
      kpiEarnedCredits: 'الوحدات المنجزة للدرجة',
      kpiRetakeQuota: 'رصيد الإعادة المتبقي',
      kpiWarnings: 'الإنذارات الأكاديمية',
      coreCoursesTitle: 'مقررات التخصص الأساسية (محتسبة في المعدل)',
      remedialCoursesTitle: 'المقررات الاستدراكية المؤهلة (مستبعدة من المعدل)',
      remedialNotice:
        'وفق اللائحة 501: تُعامل الاستدراكية معاملة النجاح/الرسوب (≥ 65%) ولا تدخل في المعدل التراكمي.',
      requestsTitle: 'الطلبات الإلكترونية واللوائح',
      requestRetake: 'طلب إعادة مقرر لتحسين المعدل',
      requestReview: 'طلب مراجعة موضوعية لدرجة',
      requestSuspension: 'طلب إيقاف قيد فصلي',
      courseCol: 'المقرر',
      termAttemptCol: 'الفصل / المحاولة',
      absenceCol: 'نسبة الغياب',
      midtermCol: 'النصفي',
      activityCol: 'النشاط',
      finalCol: 'النهائي',
      totalCol: 'المجموع',
      labelCol: 'التقدير',
      statusCol: 'حالة الاعتماد',
      barredBadge: 'محروم غياب (>25%)',
      registerCourseTitle: 'تسجيل مقرر وفق ضوابط اللائحة 501',
      selectCourse: 'اختر المقرر',
      registerAsRetake: 'تسجيل كإعادة لتحسين المعدل (سقف 9 وحدات، أقل من 75%)',
      registerBtn: 'تسجيل المقرر',
      submitRequestBtn: 'إرسال الطلب',
    },
    facultyPortal: {
      title: 'بوابة عضو هيئة التدريس',
      subtitle: 'متابعة المقررات المسندة والجدول الأسبوعي، رصد وإحالة الدرجات، وإدارة الحضور الذكي مباشرة من لوحة واحدة',
      tabs: {
        courses: 'المقررات المسندة',
        grades: 'رصد الدرجات',
        attendance: 'الحضور والأعذار',
        history: 'السجل الأكاديمي للطلبة',
      },
      performanceShortcut: 'الأداء ونموذج ش.م (303)',
      refresh: 'تحديث',
      kpiCourses: 'المقررات المسندة',
      creditHoursLabel: 'وحدة معتمدة',
      weeklySlotsLabel: 'حصة أسبوعية',
      kpiEnrolled: 'إجمالي الطلبة المسجلين',
      kpiEnrolledHint: 'عبر الشعب والمقررات المسندة',
      kpiPendingGrades: 'درجات بانتظار الرصد والإحالة',
      submittedOrLockedLabel: 'محالة أو معتمدة',
      kpiAttendanceAlerts: 'أعذار حضور معلقة',
      barredCountLabel: 'محروم (>25%)',
      liveSessionsLabel: 'جلسة مفتوحة',
      searchPlaceholder: 'ابحث برمز المقرر أو اسمه أو القسم...',
      allTerms: 'كل الفصول الدراسية',
      scopeMine: 'مقرراتي المسندة',
      scopeAll: 'كافة المقررات في النطاق',
      emptyTitle: 'لا توجد مقررات مسندة مطابقة',
      emptySubtitle: 'لم يتم إسناد مقررات تدريسية لهذا الحساب أو لا توجد نتائج مطابقة لمعايير البحث الحالية.',
      coursesTableTitle: 'سجل المقررات التدريسية',
      coursesTableSubtitle: 'ملخص الشعب، مواعيد القاعات، تقدم رصد الدرجات، وحالة جلسات الحضور لكل مقرر',
      coursesCountSuffix: 'مقرر',
      colCourse: 'المقرر والقسم',
      colSchedule: 'الجدول والشعب',
      colEnrolled: 'الطلبة',
      colGrades: 'حالة الدرجات',
      colAttendance: 'الحضور والأعذار',
      colActions: 'إجراءات مباشرة',
      creditsShort: 'وحدات',
      remedialLabel: 'استدراكي',
      coreLabel: 'تخصصي',
      moreSlots: 'حصص أخرى',
      noScheduleYet: 'لم تُدرج حصص في الجدول',
      studentsUnit: 'طالب',
      noGradesYet: 'لا توجد سجلات درجات بعد',
      draftLabel: 'مسودة بانتظار الإحالة',
      allSubmittedLabel: 'مكتمل الإحالة',
      submittedShort: 'محالة',
      certifiedShort: 'معتمدة/مقفلة',
      liveNow: 'جلسة مفتوحة الآن',
      finalizedSessionsLabel: 'جلسة معتمدة',
      pendingExcusesLabel: 'أعذار معلقة',
      barredShort: 'محروم',
      btnInputGrades: 'رصد الدرجات',
      btnManageAttendance: 'إدارة الحضور',
      timetableTitle: 'الجدول الأسبوعي للمحاضرات',
      timetableSubtitle: 'توزيع الشعب والمواعيد والقاعات الدراسية للمقررات المسندة',
      launchSessionShort: 'فتح الحضور',
      backToCourses: 'العودة إلى المقررات المسندة',
      focusedCourseLabel: 'المقرر المحدد:',
      allAssignedCourses: 'جميع المقررات المسندة',
      switchToAttendance: 'إدارة حضور المقرر',
      switchToGrades: 'رصد درجات المقرر',
      history: {
        tabBtnTitle: 'السجل الأكاديمي',
        courseFilterAll: 'جميع مقرراتي التدريسية',
        searchStudentPlaceholder: 'ابحث باسم الطالب أو رقم القيد...',
        scopeAllCoursework: 'كافة المقررات (سياق المعدل)',
        scopeTaughtOnly: 'المقررات التي درّستها فقط',
        scopeCoreOnly: 'التخصصية (المعدل فقط)',
        rosterTitle: 'طلبة المقررات المسندة',
        rosterSubtitle: 'اختر طالباً لاستعراض درجاته السابقة وتطور معدله التراكمي',
        noStudentsTitle: 'لا يوجد طلبة في النطاق المحدد',
        noStudentsSubtitle: 'لا توجد تسجيلات طلبة في المقررات المسندة أو لا توجد نتائج مطابقة للبحث.',
        selectStudentPrompt: 'اختر طالباً من القائمة الجانبية',
        selectStudentDetail: 'لمراجعة درجاته السابقة ومسار تطور معدله التراكمي قبل التقييم.',
        financialHoldAlert: 'تنبيه إداري: يوجد حجز مالي نشط على ملف الطالب.',
        warningsUnit: 'إنذار',
        gpaLabel: 'المعدل التراكمي الحالي',
        gpaThresholdPrefix: 'حد التخرج:',
        taughtAvgLabel: 'متوسط مقرراتك المسندة',
        taughtCoursesUnit: 'مقرر مسند',
        creditsLabel: 'الوحدات المنجزة',
        standingLabel: 'الإنذارات والإعادة',
        retakeQuotaPrefix: 'وحدات إعادة:',
        inputGradeBtn: 'رصد الدرجة بالمقرر',
        openFullProfileBtn: 'الملف الكامل للطالب',
        progressionTitle: 'جدول تطور المعدل التراكمي عبر الفصول',
        progressionSubtitle: 'تدرج المعدل الفصلي والتراكمي الموزون بالساعات المعتمدة وفق القرار (501)',
        colTerm: 'الفصل الدراسي',
        colTermCourses: 'المقررات المنجزة / المسجلة',
        colTermCredits: 'الوحدات المقيّمة',
        colTermGpa: 'معدل الفصل',
        colCumGpa: 'المعدل التراكمي',
        colDelta: 'التغير الفصلي',
        coursesHistoryTitle: 'سجل الدرجات السابقة والمقررات',
        coursesHistorySubtitle: 'تفاصيل أعمال الفصل والامتحان النهائي، الغياب، وموقف الاعتماد لكل مقرر',
        taughtByYouTag: 'مقررك',
        colCourseTerm: 'الفصل والمحاولة',
        colCourseName: 'المقرر',
        colTypeCredits: 'النوع والوحدات',
        colScores: 'تفصيل الدرجات (20/20/60)',
        colTotalGrade: 'المجموع والتقدير',
        colAbsence: 'الغياب %',
        colStatus: 'حالة الاعتماد',
        noCourseworkFiltered: 'لا توجد مقررات مطابقة لمرشح العرض المختار.',
        attemptPrefix: 'المحاولة #',
        retakeTag: 'إعادة تحسين',
        barredTag: 'محروم >25%',
        creditsShort: 'وحدة',
        coreTag: 'تخصصي',
        remedialTag: 'استدراكي',
      },
    },
    grades: {
      title: 'مسار اعتماد نتائج المواد والمراجعة الموضوعية',
      subtitle: 'اعتماد جماعي لنتائج كافة طلبة المقرر (أستاذ المادة ← منسق القسم ← عميد الكلية) وإقفال السجلات (423)',
      filterStatus: 'تصفية حسب حالة الاعتماد',
      all: 'الكل',
      editScores: 'رصد وتعديل',
      saveScores: 'حفظ الدرجة',
      batchEntryBtn: 'رصد درجات المادة جماعياً',
      saveBatchBtn: 'حفظ درجات جميع طلبة المادة',
      cancelBatchBtn: 'إلغاء الرصد الجماعي',
      issueCourseRoster: 'كشف نتائج المادة (A4 + QR)',
      submitInstructor: 'إحالة نتيجة المادة للقسم',
      approveDept: 'اعتماد نتيجة كل طلبة المادة بالقسم',
      lockDean: 'اعتماد وقفل نتيجة المادة بالكلية',
      openReview: 'فتح مراجعة موضوعية',
      commitReview: 'اعتماد قرار اللجنة',
      decreeRefLabel: 'رقم قرار الاعتماد',
      requestRefLabel: 'مرجع طلب المراجعة',
      reportRefLabel: 'مرجع محضر لجنة المراجعة',
      newFinalScoreLabel: 'درجة النهائي المعدلة (من 60)',
      lockedBadge: 'معتمد ومقفل لائحياً',
      absencePct: 'الغياب %',
      excused: 'بعذر معتمد',
      unexcused: 'بدون عذر',
      requestOverride: 'طلب تعديل درجة معتمدة',
      overrideModalTitle: 'طلب استثناء لتعديل درجة معتمدة',
      overrideModalSubtitle: 'توثيق مبرر التعديل وإرسال إشعار رسمي إلى رئيس القسم للموافقة قبل فتح الدرجة.',
      overrideSelectStudent: 'اختر الطالب المراد طلب تعديل درجته',
      overrideReasonLabel: 'مبرر تعديل الدرجة المعتمدة (إلزامي)',
      overrideReasonPlaceholder: 'اذكر المبرر الأكاديمي أو الخطأ الحسابي الذي يستوجب تعديل الدرجة المعتمدة (10 أحرف على الأقل)...',
      overrideReasonHint: 'الحد الأدنى 10 أحرف — يُحفظ هذا المبرر في سجل التدقيق ويُعرض على رئيس القسم.',
      overrideProposeScoresLabel: 'تضمين درجات مقترحة للمراجعة (اختياري)',
      overrideWorkflowNotice: 'سيتم إرسال إشعار فوري إلى رئيس القسم العلمي المختص للمراجعة والاعتماد. لن تتغير الدرجة المعتمدة إلا بعد موافقة رئيس القسم.',
      overrideSubmitBtn: 'إرسال الطلب وإشعار رئيس القسم',
      overridePendingLabel: 'بانتظار موافقة رئيس القسم',
      overrideQueueTitle: 'طلبات تعديل الدرجات المعتمدة',
      overrideQueueSubtitle: 'مراجعة مبررات أساتذة المقررات والبت في طلبات إعادة فتح الدرجات وفق مبدأ فصل السلطات.',
      overrideApproveReopenBtn: 'اعتماد وفتح الدرجة (مسودة)',
      overrideRejectBtn: 'رفض الطلب',
      overrideReviewerNotesLabel: 'ملاحظات رئيس القسم',
      overrideReviewerNotesPlaceholder: 'ملاحظات القرار (إلزامي عند الرفض، 5 أحرف على الأقل)...',
      overrideStatusPending: 'بانتظار اعتماد رئيس القسم',
      overrideStatusApproved: 'معتمد (أُعيد فتحها)',
      overrideStatusRejected: 'مرفوض',
    },
    lifecycle: {
      title: 'آلة حالات الطالب (16 حالة) والرسائل العلمية',
      subtitle: 'إدارة الانتقالات القانونية، بوابة الامتحان الشامل للدكتوراه، لجان المناقشة، والتقارير الدورية',
      currentState: 'الحالة الحالية',
      comprehensiveExam: 'الامتحان الشامل (للدكتوراه)',
      passed: 'مجتاز بنجاح',
      pending: 'لم يُجتز بعد',
      markCompPassed: 'تسجيل اجتياز الشامل',
      availableTransitions: 'الانتقالات المتاحة لائحياً',
      terminalLocked: 'حالة نهائية مقفلة — لا يجوز أي انتقال إضافي (HTTP 423 Locked).',
      transitionHistory: 'سجل انتقالات الحالة',
      thesisSection: 'ملف الرسالة / الأطروحة العلمية',
      periodicReports: 'التقارير الدورية للمشرف',
      defenseCommittee: 'لجنة المناقشة والحكم',
      noThesis: 'لم يتم تسجيل عنوان رسالة لهذا الطالب بعد.',
      decreeRefPlaceholder: 'رقم القرار / المرجع الإداري الرسمي',
      notesPlaceholder: 'ملاحظات القرار الإداري أو العلمي...',
      executeTransition: 'تنفيذ الانتقال',
      toggleFinancialHold: 'تغيير حالة الحجز المالي',
    },
    reports: {
      title: 'الوثائق وكشوف النتائج',
      subtitle: 'إصدار الشهائد وكشوف المقررات بصيغة A4 مع رمز التحقق QR',
      selectForm: 'اختر الشهادة أو النموذج',
      selectStudent: 'اختر الطالب',
      generateBtn: 'إصدار وتوثيق الوثيقة',
      printBtn: 'طباعة / حفظ PDF (A4)',
      verifyTab: 'التحقق العام من الشهائد وكشوف الدرجات (QR / SHA-256)',
      verifyPlaceholder: 'أدخل رمز SHA-256 أو الرقم التسلسلي للشهادة أو رابط QR...',
      verifyBtn: 'تحقق من الوثيقة',
      validDocument: 'وثيقة أصلية سارية وموثقة من جامعة الرفاق الأهلية',
      invalidDocument: 'لم يتم العثور على وثيقة مطابقة لهذا الرمز في السجل الرسمي',
      draftWatermark: 'مسودة غير معتمدة - DRAFT',
    },
    audit: {
      title: 'منظومة فصل السلطات والحوكمة وسجل التدقيق',
      subtitle: 'مصفوفة العزل الوظيفي والهرمي (13 دوراً)، ضوابط منع تعارض المصالح (Maker-Checker)، واختبارات القرار 501',
      runComplianceSuite: 'تشغيل اختبارات المطابقة وفصل السلطات (10 سيناريوهات)',
      complianceResults: 'نتائج التحقق الآلي من القرار 501 وفصل السلطات',
      auditTableTitle: 'سجل التدقيق غير القابل للتعديل (AuditLog)',
      timestamp: 'التوقيت',
      actorRole: 'المنفذ والدور',
      action: 'الإجراء',
      entity: 'الكيان',
      decreeRef: 'رقم القرار',
      diff: 'التغييرات (قبل / بعد)',
      rbacMatrixTitle: 'الأدوار الـ 13 وحدود النطاق الإداري',
    },
    facultyReports: {
      title: 'نماذج التكليف ومعدل الأداء الأكاديمي لأعضاء هيئة التدريس',
      subtitle:
        'احتساب معدل الأداء المركب، متابعة النصاب التدريسي والإشرافي، وإصدار نموذج ش.م (303) معدل ونماذج التكليف الفصلية الموثقة بـ QR وفق القرار (501)',
      filterTerm: 'تصفية حسب الفصل الدراسي',
      filterDept: 'تصفية حسب القسم العلمي',
      kpiFacultyCount: 'أعضاء هيئة التدريس',
      kpiAvgPerformanceRate: 'متوسط معدل الأداء',
      kpiAvgPassRate: 'متوسط نسبة النجاح',
      kpiAvgAttendance: 'متوسط انضباط الحضور',
      kpiSupervisionQuality: 'انتظام التقارير الدورية',
      directoryTitle: 'سجل أداء أعضاء هيئة التدريس',
    },
    help: {
      title: 'مركز المساعدة، الإرشادات وأدلة المستخدم',
      subtitle:
        'أدلة تشغيل مخصصة لكل دور من الأدوار الـ 13، شروحات الوحدات خطوة بخطوة، مرجع ضوابط القرار رقم (501)، ونصائح حل المشكلات.',
      tabMyRole: 'دليل دوري الحالي',
      tabManuals: 'أدلة الوحدات (8 فصول)',
      tabTipsFaq: 'النصائح والقرار 501 والأسئلة',
      searchPlaceholder: 'ابحث في الأدلة، النصائح، رموز الخطأ (403/409/423)، أو القرار 501...',
      selectRoleLabel: 'معاينة دليل أي دور وظيفي',
      printManual: 'طباعة الدليل (A4)',
      quickHelpBtn: 'دليل الشاشة (?)',
    },
  },
  'en-US': {
    universityName: 'Al-Rifaq Libyan Private University',
    systemTitle: 'Graduate Studies Information System',
    decreeBadge: 'Libyan Decree No. 501 of 2010 & Amendments',
    nav: {
      overview: 'Registry',
      noticeBoard: 'Notices',
      departmentGovernance: 'Department',
      collegeGovernance: 'College',
      studentPortal: 'Student Portal',
      facultyPortal: 'Faculty Portal',
      gradeConsole: 'Grades',
      lifecycleResearch: 'Thesis',
      officialReports: 'Reports & A4',
      facultyManagement: 'Faculty',
      facultyReports: 'Performance',
      qaCenter: 'Quality',
      governanceAudit: 'Audit Log',
      admissionsCoursesFinance: 'Desk & Finance',
      academicCalendar: 'Calendar',
      graduateArchive: 'Archive',
      onlineAdmissions: 'Admissions',
      helpCenter: 'Help',
    },
    auth: {
      signIn: 'Sign In',
      switchRole: 'Switch Role / Account',
      signOut: 'Sign Out',
      portalNotInitialized: 'First-run setup: initialize unified portal passcode',
      claimTitle: 'Initialize University Portal Passcode',
      claimSubtitle:
        'Create a one-time cryptographic passcode to activate the 13 university RBAC accounts.',
      passcodeLabel: 'Portal Passcode (min 6 characters)',
      claimButton: 'Save & Activate Passcode',
      selectAccount: 'Select University Role Account',
      loginButton: 'Authenticate Session',
      notSignedInPrompt: 'Sign in with one of the 13 university roles to perform protected actions.',
      readOnlyNotice:
        'Scoped QA Governance: Quality Assurance Officer manages QA evidence, surveys & NCQAAA reports only, and remains strictly 403 read-only on academic, financial & admin records.',
      expiredNotice: 'Temporary committee appointment expired (403 Forbidden).',
      activeAccount: 'Active Account',
    },
    overview: {
      title: 'Student Registry',
      subtitle: 'Track enrollment, courses, and results',
      totalStudents: 'Enrolled Students',
      activeResearch: 'Research & Defense',
      lockedGrades: 'College-Locked Grades',
      verifiedDocs: 'QR-Verified Forms',
      directoryTitle: 'Masters & Doctorate Directory',
      searchPlaceholder: 'Search by name or registration no...',
      allColleges: 'All Colleges',
      allStates: 'All States',
      regNo: 'Reg. No.',
      studentName: 'Student Name',
      program: 'Program & Department',
      state: 'Lifecycle State',
      gpa: 'Cumulative GPA',
      credits: 'Credits',
      financialStatus: 'Finance Status',
      clear: 'Cleared',
      hold: 'Financial Hold',
      openProfile: 'Open File',
      recentActivityTitle: 'Recent Activity',
      recentActivitySubtitle: '5 most recent system actions recorded in the audit trail',
      viewFullAuditLog: 'Full Audit Log',
      noRecentActivity: 'No recent system actions recorded yet.',
      allActivityCategories: 'All Categories',
      activitySearchPlaceholder: 'Search activity (action, actor, reg no, decree)...',
      noFilteredRecentActivity: 'No recent activity logs match the current filter.',
      resetActivityFilters: 'Reset Filters',
    },
    studentPortal: {
      title: 'Graduate Student Portal',
      selectStudent: 'Select Student File',
      financialHoldAlert:
        'Administrative Notice: Active financial hold on this account — GPA and grade details are masked until cleared.',
      maskedValue: 'MASKED_FINANCIAL_HOLD',
      kpiGpa: 'Cumulative GPA',
      kpiGpaThreshold: 'Min Graduation Threshold: 70.00%',
      gpaIntegrityNotice:
        'The Grade Point Average (GPA) is automatically calculated solely from the most recent official grades recorded for each course. The system is strictly protected against unauthorized manual adjustments or tampering.',
      kpiEarnedCredits: 'Degree Credits Earned',
      kpiRetakeQuota: 'Remaining Retake Quota',
      kpiWarnings: 'Academic Warnings',
      coreCoursesTitle: 'Core Degree Courses (Included in GPA)',
      remedialCoursesTitle: 'Qualifying Remedial Courses (Excluded from GPA)',
      remedialNotice:
        'Decree 501 Rule: Remedial courses are Pass/Fail only (≥ 65%) and excluded from GPA and degree credits.',
      requestsTitle: 'Student E-Requests',
      requestRetake: 'Request Course Retake',
      requestReview: 'Request Objective Grade Review',
      requestSuspension: 'Request Semester Suspension',
      courseCol: 'Course',
      termAttemptCol: 'Term / Attempt',
      absenceCol: 'Absence %',
      midtermCol: 'Midterm',
      activityCol: 'Activity',
      finalCol: 'Final',
      totalCol: 'Total',
      labelCol: 'Grade Label',
      statusCol: 'Approval Status',
      barredBadge: 'Barred (>25% Absence)',
      registerCourseTitle: 'Course Registration (Decree 501 Validation)',
      selectCourse: 'Select Course',
      registerAsRetake: 'Register as GPA Improvement Retake (max 9 cr., prior < 75%)',
      registerBtn: 'Register Course',
      submitRequestBtn: 'Submit Request',
    },
    facultyPortal: {
      title: 'Faculty Portal',
      subtitle: 'View assigned courses and weekly schedule, enter and submit Tier-1 grades, and manage smart attendance directly from one workspace',
      tabs: {
        courses: 'Assigned Courses',
        grades: 'Input Grades',
        attendance: 'Manage Attendance',
        history: 'Academic History',
      },
      performanceShortcut: 'Performance & SH.M (303)',
      refresh: 'Refresh',
      kpiCourses: 'Assigned Courses',
      creditHoursLabel: 'credit hours',
      weeklySlotsLabel: 'weekly slots',
      kpiEnrolled: 'Enrolled Students',
      kpiEnrolledHint: 'Across assigned courses & sections',
      kpiPendingGrades: 'Grades Pending Entry/Submit',
      submittedOrLockedLabel: 'submitted or certified',
      kpiAttendanceAlerts: 'Pending Attendance Excuses',
      barredCountLabel: 'barred (>25%)',
      liveSessionsLabel: 'live open',
      searchPlaceholder: 'Search by course code, title, or department...',
      allTerms: 'All Academic Terms',
      scopeMine: 'My Assigned Courses',
      scopeAll: 'All Scoped Courses',
      emptyTitle: 'No Matching Assigned Courses',
      emptySubtitle: 'No teaching courses are assigned to this account or match your current search filters.',
      coursesTableTitle: 'Assigned Teaching Roster',
      coursesTableSubtitle: 'Section timetable slots, enrollment counts, grade submission progress, and live attendance status',
      coursesCountSuffix: 'courses',
      colCourse: 'Course & Department',
      colSchedule: 'Sections & Timetable',
      colEnrolled: 'Enrolled',
      colGrades: 'Grade Progress',
      colAttendance: 'Attendance & Excuses',
      colActions: 'Direct Actions',
      creditsShort: 'cr.',
      remedialLabel: 'Remedial',
      coreLabel: 'Core',
      moreSlots: 'more slots',
      noScheduleYet: 'No timetable slots',
      studentsUnit: 'students',
      noGradesYet: 'No grade records yet',
      draftLabel: 'draft pending submit',
      allSubmittedLabel: 'All submitted',
      submittedShort: 'submitted',
      certifiedShort: 'certified/locked',
      liveNow: 'Live session open',
      finalizedSessionsLabel: 'finalized sessions',
      pendingExcusesLabel: 'pending excuses',
      barredShort: 'barred',
      btnInputGrades: 'Input Grades',
      btnManageAttendance: 'Manage Attendance',
      timetableTitle: 'Weekly Teaching Timetable',
      timetableSubtitle: 'Assigned lecture slots, section codes, and campus halls',
      launchSessionShort: 'Open Attendance',
      backToCourses: 'Back to Assigned Courses',
      focusedCourseLabel: 'Focused Course:',
      allAssignedCourses: 'All Assigned Courses',
      switchToAttendance: 'Course Attendance',
      switchToGrades: 'Course Grades',
      history: {
        tabBtnTitle: 'Academic History',
        courseFilterAll: 'All Courses I Teach',
        searchStudentPlaceholder: 'Search student name or reg. no...',
        scopeAllCoursework: 'All Coursework (GPA Context)',
        scopeTaughtOnly: 'Courses I Taught',
        scopeCoreOnly: 'Core GPA Courses',
        rosterTitle: 'Students in Taught Courses',
        rosterSubtitle: 'Select a student to inspect prior grades & cumulative GPA trajectory',
        noStudentsTitle: 'No Students Found in Scope',
        noStudentsSubtitle: 'No enrolled students match your assigned courses or search query.',
        selectStudentPrompt: 'Select a Student From Roster',
        selectStudentDetail: 'Review previous course grades and cumulative GPA progression to contextualize grading.',
        financialHoldAlert: 'Administrative Notice: Active financial hold on this student account.',
        warningsUnit: 'warnings',
        gpaLabel: 'Current Cumulative GPA',
        gpaThresholdPrefix: 'Grad Threshold:',
        taughtAvgLabel: 'Average in Your Courses',
        taughtCoursesUnit: 'taught',
        creditsLabel: 'Earned Credits',
        standingLabel: 'Warnings & Retakes',
        retakeQuotaPrefix: 'Retake credits:',
        inputGradeBtn: 'Input Course Grade',
        openFullProfileBtn: 'Full Student File',
        progressionTitle: 'Term-by-Term Cumulative GPA Progression',
        progressionSubtitle: 'Chronological term GPA and credit-weighted cumulative GPA under Decree 501',
        colTerm: 'Academic Term',
        colTermCourses: 'Courses (Taught / Total)',
        colTermCredits: 'Evaluated Cr.',
        colTermGpa: 'Term GPA',
        colCumGpa: 'Cumulative GPA',
        colDelta: 'Term Delta',
        coursesHistoryTitle: 'Previous Course Grades & Breakdown',
        coursesHistorySubtitle: 'Coursework, final exam scores, absence compliance, and tier certification per enrollment',
        taughtByYouTag: 'Your Course',
        colCourseTerm: 'Term & Attempt',
        colCourseName: 'Course',
        colTypeCredits: 'Type & Cr.',
        colScores: 'Scores (20/20/60)',
        colTotalGrade: 'Total & Letter',
        colAbsence: 'Absence %',
        colStatus: 'Status',
        noCourseworkFiltered: 'No course enrollments match the selected filter.',
        attemptPrefix: 'Attempt #',
        retakeTag: 'Retake',
        barredTag: 'Barred >25%',
        creditsShort: 'cr.',
        coreTag: 'Core',
        remedialTag: 'Remedial',
      },
    },
    grades: {
      title: 'Course-Level Grade Certification & Objective Review',
      subtitle: 'Batch three-tier roster approval per course (Instructor → Dept Coordinator → College Dean) & HTTP 423 lock',
      filterStatus: 'Filter by Grade Status',
      all: 'All',
      editScores: 'Enter Scores',
      saveScores: 'Save Grade',
      batchEntryBtn: 'Batch Score Entry',
      saveBatchBtn: 'Save All Course Scores',
      cancelBatchBtn: 'Cancel Batch Edit',
      issueCourseRoster: 'Course Roster (A4 + QR)',
      submitInstructor: 'Submit Course Roster to Dept',
      approveDept: 'Approve All Course Results (Dept)',
      lockDean: 'Lock All Course Results (College)',
      openReview: 'Open Objective Review',
      commitReview: 'Commit Committee Decision',
      decreeRefLabel: 'Decree Reference',
      requestRefLabel: 'Review Request Ref',
      reportRefLabel: 'Committee Report Ref',
      newFinalScoreLabel: 'Adjusted Final Score (/60)',
      lockedBadge: 'Approved & Statutorily Locked',
      absencePct: 'Absence %',
      excused: 'Approved Excuse',
      unexcused: 'Unexcused',
      requestOverride: 'Request Grade Override',
      overrideModalTitle: 'Request Grade Override',
      overrideModalSubtitle: 'Document the justification for modifying a previously finalized grade and notify the Head of Department for approval.',
      overrideSelectStudent: 'Select Finalized Student Grade',
      overrideReasonLabel: 'Reason for Grade Override (Required)',
      overrideReasonPlaceholder: 'Document the academic justification or clerical correction requiring an override of the finalized grade (min 10 characters)...',
      overrideReasonHint: 'Minimum 10 characters — recorded in the immutable audit ledger and sent to the Head of Department.',
      overrideProposeScoresLabel: 'Include proposed score adjustments (optional)',
      overrideWorkflowNotice: 'Submitting triggers a workflow notification to the Head of Department for review. The finalized grade remains locked until the Head of Department approves this request.',
      overrideSubmitBtn: 'Submit & Notify Head of Dept',
      overridePendingLabel: 'Pending HOD Approval',
      overrideQueueTitle: 'Grade Override Requests',
      overrideQueueSubtitle: 'Review instructor justifications and approve or reject reopening previously finalized grades.',
      overrideApproveReopenBtn: 'Approve & Reopen Grade',
      overrideRejectBtn: 'Reject Request',
      overrideReviewerNotesLabel: 'Head of Department Notes',
      overrideReviewerNotesPlaceholder: 'Decision notes (required when rejecting, min 5 characters)...',
      overrideStatusPending: 'Pending Dept Approval',
      overrideStatusApproved: 'Approved (Reopened)',
      overrideStatusRejected: 'Rejected',
    },
    lifecycle: {
      title: 'Student Lifecycle FSM (16 States) & Research',
      subtitle: 'Enforce statutory transitions, Doctorate Comprehensive Exam gate, and defense milestones',
      currentState: 'Current State',
      comprehensiveExam: 'Comprehensive Exam (PhD)',
      passed: 'Passed',
      pending: 'Pending',
      markCompPassed: 'Record Comp. Exam Pass',
      availableTransitions: 'Permitted Next Transitions',
      terminalLocked: 'Terminal state locked — no further transitions permitted (HTTP 423 Locked).',
      transitionHistory: 'Lifecycle Transition Audit',
      thesisSection: 'Thesis / Dissertation Record',
      periodicReports: 'Periodic Progress Reports',
      defenseCommittee: 'Defense Committee',
      noThesis: 'No thesis proposal registered for this student yet.',
      decreeRefPlaceholder: 'Official Decree / Resolution Reference No.',
      notesPlaceholder: 'Administrative or academic resolution notes...',
      executeTransition: 'Execute Transition',
      toggleFinancialHold: 'Toggle Financial Hold',
    },
    reports: {
      title: 'Reports & Results Sheets',
      subtitle: 'Issue A4 certificates and course results sheets with QR verification',
      selectForm: 'Select Certificate or Form',
      selectStudent: 'Select Student',
      generateBtn: 'Issue & Sign Document',
      printBtn: 'Print / Save PDF (A4)',
      verifyTab: 'Public Certificate & Transcript Verification (QR / SHA-256)',
      verifyPlaceholder: 'Enter SHA-256 hash, document serial number, or QR URL...',
      verifyBtn: 'Verify Document',
      validDocument: 'Authentic, active document issued and verified by Al-Rifaq University',
      invalidDocument: 'No matching verification record found in the official registry',
      draftWatermark: 'UNOFFICIAL DRAFT - مسودة غير معتمدة',
    },
    audit: {
      title: 'Separation of Powers, Governance & Audit Trail',
      subtitle: '13-role functional & hierarchical isolation matrix, Maker-Checker SoD guards, and live Decree 501 verification',
      runComplianceSuite: 'Run Live Compliance & SoD Tests (10 Scenarios)',
      complianceResults: 'Automated Decree 501 & Separation of Powers Results',
      auditTableTitle: 'Immutable AuditLog',
      timestamp: 'Timestamp',
      actorRole: 'Actor & Role',
      action: 'Action',
      entity: 'Entity',
      decreeRef: 'Decree Ref',
      diff: 'Before / After Diff',
      rbacMatrixTitle: '13-Role RBAC & Hierarchical Scoping Matrix',
    },
    facultyReports: {
      title: 'Faculty Performance Rate & Teaching Assignment Forms',
      subtitle:
        'Composite faculty performance scoring, teaching/supervision workload caps, and QR-verified Form SH.M (303) & semester assignment issuance under Decree 501',
      filterTerm: 'Filter by Term',
      filterDept: 'Filter by Department',
      kpiFacultyCount: 'Faculty Members',
      kpiAvgPerformanceRate: 'Mean Perf. Rate',
      kpiAvgPassRate: 'Mean Pass Rate',
      kpiAvgAttendance: 'Mean Attendance Rate',
      kpiSupervisionQuality: 'Periodic Report Compliance',
      directoryTitle: 'Faculty Performance Directory',
    },
    help: {
      title: 'Help Center, Operational Tips & User Manuals',
      subtitle:
        'Role-tailored playbooks across all 13 university positions, step-by-step module manuals, Decree No. 501 rules reference, and troubleshooting FAQs.',
      tabMyRole: 'My Role Manual',
      tabManuals: 'Module Manuals (8 Chapters)',
      tabTipsFaq: 'Tips, Decree 501 & FAQ',
      searchPlaceholder: 'Search manuals, tips, HTTP codes (403/409/423), or Decree 501...',
      selectRoleLabel: 'Inspect Manual for Any University Role',
      printManual: 'Print Manual (A4)',
      quickHelpBtn: 'Page Help (?)',
    },
  },
};
