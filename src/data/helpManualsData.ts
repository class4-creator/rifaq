import { RoleCode } from '../types/sis';

export type HelpWorkspaceTarget =
  | 'overview'
  | 'noticeBoard'
  | 'departmentGovernance'
  | 'admissionsCoursesFinance'
  | 'academicCalendar'
  | 'studentPortal'
  | 'facultyPortal'
  | 'gradeConsole'
  | 'lifecycleResearch'
  | 'warningsEngine'
  | 'officialReports'
  | 'graduateArchive'
  | 'facultyManagement'
  | 'facultyReports'
  | 'qaCenter'
  | 'governanceAudit'
  | 'systemAdmin'
  | 'helpCenter'
  | 'accountSwitcher'
  | 'mfaSecurity';

export interface HelpManualStep {
  id: string;
  titleAr: string;
  titleEn: string;
  detailAr: string;
  detailEn: string;
  targetTab?: HelpWorkspaceTarget;
  targetLabelAr?: string;
  targetLabelEn?: string;
}

export interface RoleManualSpec {
  role: RoleCode;
  scopeAr: string;
  scopeEn: string;
  overviewAr: string;
  overviewEn: string;
  firstStepsChecklist: HelpManualStep[];
  dailyTipsAr: string[];
  dailyTipsEn: string[];
  guardrailsAr: string[];
  guardrailsEn: string[];
  recommendedTabs: Array<{
    tab: HelpWorkspaceTarget;
    labelAr: string;
    labelEn: string;
  }>;
}

export interface ModuleManualChapter {
  id: string;
  number: string;
  categoryAr: string;
  categoryEn: string;
  titleAr: string;
  titleEn: string;
  audienceAr: string;
  audienceEn: string;
  summaryAr: string;
  summaryEn: string;
  steps: HelpManualStep[];
  proTipsAr: string[];
  proTipsEn: string[];
  relatedTabs: Array<{
    tab: HelpWorkspaceTarget;
    labelAr: string;
    labelEn: string;
  }>;
}

export interface DecreeRuleQuickRef {
  id: string;
  topicAr: string;
  topicEn: string;
  thresholdValue: string;
  ruleSummaryAr: string;
  ruleSummaryEn: string;
}

export interface HelpTipEntry {
  id: string;
  category: 'workflow' | 'decree501' | 'security' | 'documents';
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  targetTab?: HelpWorkspaceTarget;
  targetLabelAr?: string;
  targetLabelEn?: string;
}

export interface FaqEntry {
  id: string;
  category: 'access' | 'grading' | 'attendance' | 'thesis' | 'documents';
  questionAr: string;
  questionEn: string;
  answerAr: string;
  answerEn: string;
  relatedTab?: HelpWorkspaceTarget;
  relatedLabelAr?: string;
  relatedLabelEn?: string;
}

export interface PageContextHelpSpec {
  titleAr: string;
  titleEn: string;
  summaryAr: string;
  summaryEn: string;
  manualChapterId: string;
  quickStepsAr: string[];
  quickStepsEn: string[];
  tipsAr: string[];
  tipsEn: string[];
}

export const ROLE_MANUALS: RoleManualSpec[] = [
  {
    role: RoleCode.GRADUATE_STUDENT,
    scopeAr: 'بوابة الطالب الشخصية',
    scopeEn: 'Personal Student Scope',
    overviewAr:
      'يتابع طالب الدراسات العليا من خلال بوابتِهِ جدول المحاضرات، تسجيل المقررات ضمن نافذة الإضافة والحذف، تسجيل الحضور الذكي بالرمز السداسي، الأعذار الطبية، خط سير الرسالة، والمعدل التراكمي الرسمي.',
    overviewEn:
      'Graduate students track course registration during Add/Drop, live 6-digit attendance check-in, medical excuse petitions, advising meetings, thesis milestones, e-requests, and official GPA.',
    firstStepsChecklist: [
      {
        id: 'stu-1',
        titleAr: 'مراجعة الخطة الدراسية وتسجيل المقررات',
        titleEn: 'Inspect study plan & register courses',
        detailAr:
          'انتقل إلى ملف الطالب > التبويب الأكاديمي وتحقق من المقررات الاستدراكية والتخصصية المسجلة وحد العبء الفصلي.',
        detailEn:
          'Open Student Portal > Academics tab to confirm remedial/core enrollments and available term credit allowance.',
        targetTab: 'studentPortal',
        targetLabelAr: 'فتح ملف الطالب',
        targetLabelEn: 'Open Student Portal',
      },
      {
        id: 'stu-2',
        titleAr: 'تسجيل الحضور بالرمز السداسي ومتابعة نسبة الغياب',
        titleEn: 'Check in with 6-digit code & monitor absence %',
        detailAr:
          'أدخل رمز الجلسة المكون من 6 أرقام فور عرضه من أستاذ المقرر؛ وتأكد من بقاء الغياب أقل من 15% (التنبيه) و25% (الحرمان).',
        detailEn:
          'Submit the live 6-digit session code during lecture; stay below the 15% warning and 25% exam barring thresholds.',
        targetTab: 'studentPortal',
        targetLabelAr: 'تبويب الحضور والأعذار',
        targetLabelEn: 'Attendance Tab',
      },
      {
        id: 'stu-3',
        titleAr: 'تأكيد جلسات الإشراف والاطلاع على بطاقة QR الجامعية',
        titleEn: 'Acknowledge advising logs & inspect student QR',
        detailAr:
          'اعتمد محاضر لقاءات الإشراف في بوابة الطالب واستخرج بطاقة التحقق الرقمية STUQR1 عند مراجعة الجهات الرسمية.',
        detailEn:
          'Confirm periodic advising logs in Student Portal and generate your signed STUQR1 credential when needed.',
        targetTab: 'studentPortal',
        targetLabelAr: 'الانتقال للبوابة',
        targetLabelEn: 'Go to Portal',
      },
      {
        id: 'stu-4',
        titleAr: 'تفعيل المصادقة الثنائية لحماية الحساب',
        titleEn: 'Enable Two-Factor Authentication (MFA)',
        detailAr:
          'استخدم صفحة المصادقة الثنائية لربط تطبيق التحقق وحفظ رموز الاسترداد الاحتياطية.',
        detailEn:
          'Open MFA Security to link an authenticator app and store your single-use backup recovery codes.',
        targetTab: 'mfaSecurity',
        targetLabelAr: 'إعدادات MFA',
        targetLabelEn: 'MFA Settings',
      },
    ],
    dailyTipsAr: [
      'المقررات الاستدراكية تتطلب نجاحاً من 65% فأعلى ولا تدخل في حساب المعدل التراكمي.',
      'إعادة مقرر ناجح لتحسين المعدل متاحة فقط إذا كانت الدرجة السابقة أقل من 75% وبسقف 9 وحدات معتمدة طوال البرنامج.',
      'إذا ظهر وسم MASKED_FINANCIAL_HOLD فهذا يعني وجود حجز مالي؛ يتاح الكشف فور السداد ورفع الحجز من القسم المالي.',
    ],
    dailyTipsEn: [
      'Remedial courses require a passing score (≥65%) and carry zero weight in your cumulative GPA.',
      'GPA-improvement retakes are allowed only for prior courses below 75% and capped at 9 cumulative credits.',
      'If your grades display MASKED_FINANCIAL_HOLD, settle outstanding tuition fees with Finance so values unmask automatically.',
    ],
    guardrailsAr: [
      'لا يمكن للطالب تعديل درجاته أو اعتماد أعذاره بنفسه؛ كما أن النماذج المطبوعة قبل التخرج تحمل علامة مسودة ما لم تصدر رسمياً.',
    ],
    guardrailsEn: [
      'Students cannot alter grades or self-approve excuses; interim printouts carry a draft watermark until officially issued.',
    ],
    recommendedTabs: [
      { tab: 'studentPortal', labelAr: 'ملف الطالب', labelEn: 'Student Portal' },
      { tab: 'academicCalendar', labelAr: 'التقويم الأكاديمي', labelEn: 'Academic Calendar' },
      { tab: 'noticeBoard', labelAr: 'لوحة الإعلانات', labelEn: 'Notice Board' },
      { tab: 'officialReports', labelAr: 'التحقق من الوثائق', labelEn: 'Document Verifier' },
    ],
  },
  {
    role: RoleCode.COURSE_INSTRUCTOR,
    scopeAr: 'نطاق المقررات المسندة',
    scopeEn: 'Assigned Courses Scope',
    overviewAr:
      'يتولى أستاذ المقرر فتح جلسات الحضور الذكية عبر رمز QR والرمز السداسي، البت الأولي في أعذار الغياب، وإدخال درجات أعمال الفصل والامتحان النهائي ثم إحالتها لرئيس القسم.',
    overviewEn:
      'Course Instructors run rotating QR/6-digit attendance sessions, triage course excuse petitions, enter coursework and final exam scores (Tier 1), and submit rosters to the Department Head.',
    firstStepsChecklist: [
      {
        id: 'ins-1',
        titleAr: 'فتح جلسة حضور ذكية وتوليد رمز QR متجدد',
        titleEn: 'Launch smart attendance QR / 6-digit session',
        detailAr:
          'من بوابة عضو هيئة التدريس > إدارة الحضور (أو العمليات والمالية > الحضور الذكي)، اختر المقرر وأطلق الجلسة؛ ثم اعتمد الحضور (Finalize) لمزامنة نسب الغياب وفق القرار 501.',
        detailEn:
          'Open Faculty Portal > Manage Attendance (or Operations > Smart Attendance), select your assigned course, launch QR check-in, and click Finalize to sync Decree 501 percentages.',
        targetTab: 'facultyPortal',
        targetLabelAr: 'بوابة عضو هيئة التدريس',
        targetLabelEn: 'Faculty Portal',
      },
      {
        id: 'ins-2',
        titleAr: 'فحص طلبات الأعذار الرقمية في المقررات المسندة',
        titleEn: 'Review student excuse attachments',
        detailAr:
          'استعرض الشهادات المرفقة في جلسات الحضور أو من شاشة اعتماد الدرجات قبل إغلاق الرصد النهائي.',
        detailEn:
          'Inspect uploaded medical/official certificates before finalizing grade sheets.',
        targetTab: 'facultyPortal',
        targetLabelAr: 'الحضور والدرجات',
        targetLabelEn: 'Attendance & Grades',
      },
      {
        id: 'ins-3',
        titleAr: 'الإدخال الجماعي للدرجات وإحالة الكشف للقسم',
        titleEn: 'Batch-enter scores & submit roster to Dept',
        detailAr:
          'استخدم وضع الإدخال الجماعي لحفظ الدرجات كمسودة، ثم اضغط إحالة الكشف إلى القسم (المستوى 1).',
        detailEn:
          'Use Batch Score Entry to save DRAFT scores, verify barred (>25%) students show 0 final score, then submit Tier 1.',
        targetTab: 'gradeConsole',
        targetLabelAr: 'رصد الدرجات',
        targetLabelEn: 'Enter Grades',
      },
      {
        id: 'ins-4',
        titleAr: 'مراجعة مؤشر الأداء الفردي ونموذج التكليف',
        titleEn: 'Review personal performance & assignment forms',
        detailAr:
          'راجع معدل الأداء في التقارير وتأكد من مطابقة نموذج ش.م (303) والبيانات المصرفية إن كنت عضواً متعاوناً.',
        detailEn:
          'Inspect your performance scorecard and saved Form SH.M (303) records in Faculty Reports.',
        targetTab: 'facultyReports',
        targetLabelAr: 'الأداء ونماذج التكليف',
        targetLabelEn: 'Performance & Forms',
      },
    ],
    dailyTipsAr: [
      'الضغط على اعتماد/إنهاء جلسة الحضور (Finalize) هو ما يحدّث نسبة الغياب ويطلق تنبيه >15% أو الحرمان >25%.',
      'الطالب المحروم (>25% غياب دون عذر مقبول) يثبت النظام درجة الامتحان النهائي له تلقائياً عند صفر (DN).',
      'فور إحالة الدرجات للقسم تتوقف صلاحية التعديل لديك التزاماً بقاعدة الفصل بين المُنْشئ والمُعتمد.',
    ],
    dailyTipsEn: [
      'Clicking Finalize on an attendance session triggers Decree 501 recalculation, >15% alerts, and >25% barring.',
      'Students barred at >25% unexcused absence have their final exam score locked to 0 (DN).',
      'Once submitted to Department Head, rows become locked against Tier-1 edits under Maker-Checker SoD.',
    ],
    guardrailsAr: [
      'معزول على مقرراتك المسندة فقط (403 لأي مقرر آخر)؛ ولا يمكنك اعتماد أو قفل درجات قمت برصدها.',
    ],
    guardrailsEn: [
      'Strictly scoped to assigned courses (HTTP 403 otherwise); cannot approve or college-lock scores you entered.',
    ],
    recommendedTabs: [
      { tab: 'facultyPortal', labelAr: 'بوابة عضو هيئة التدريس', labelEn: 'Faculty Portal' },
      { tab: 'gradeConsole', labelAr: 'اعتماد الدرجات', labelEn: 'Grade Console' },
      { tab: 'admissionsCoursesFinance', labelAr: 'جلسات الحضور', labelEn: 'Attendance Sessions' },
      { tab: 'facultyReports', labelAr: 'الأداء ونماذج التكليف', labelEn: 'Performance & Assignments' },
    ],
  },
  {
    role: RoleCode.ACADEMIC_SUPERVISOR,
    scopeAr: 'نطاق الرسائل المسندة',
    scopeEn: 'Assigned Theses Scope',
    overviewAr:
      'يتولى المشرف العلمي متابعة باحثي الماجستير والدكتوراه المسندين إليه، وتوثيق لقاءات الإشراف الدورية، ورفع تقارير التقدم الفترية ونسب الاستلال وإعلان الجاهزية للمناقشة.',
    overviewEn:
      'Academic Supervisors mentor assigned Master’s and PhD researchers, record periodic advising sessions and progress verdicts, audit plagiarism percentages, and certify defense readiness.',
    firstStepsChecklist: [
      {
        id: 'sup-1',
        titleAr: 'توثيق لقاءات الإشراف الدوري',
        titleEn: 'Log periodic advising meetings',
        detailAr:
          'سجل محاضر اللقاءات البحثية للطلبة المسندين إليك من خلال ملف الطالب ليصادق الطالب عليها إلكترونياً.',
        detailEn:
          'Record research advising sessions in Student Portal so students receive notifications and acknowledge attendance.',
        targetTab: 'studentPortal',
        targetLabelAr: 'متابعة الطلبة',
        targetLabelEn: 'Student Advising',
      },
      {
        id: 'sup-2',
        titleAr: 'رفع تقارير التقدم الدورية وفحص الاستلال',
        titleEn: 'Submit periodic progress & plagiarism logs',
        detailAr:
          'في المسار والأطروحة، قيّم التقدم الدوري وتأكد من بقاء نسبة الاستلال عند ≤ 20% قبل إشهاد الجاهزية.',
        detailEn:
          'Open Lifecycle & Research to record SATISFACTORY/UNSATISFACTORY periodic reports and verify plagiarism ≤20%.',
        targetTab: 'lifecycleResearch',
        targetLabelAr: 'المسار والأطروحة',
        targetLabelEn: 'Lifecycle & Research',
      },
      {
        id: 'sup-3',
        titleAr: 'مراقبة التحذيرات المتراكمة (قاعدة 3 تقارير)',
        titleEn: 'Monitor consecutive unsatisfactory alerts',
        detailAr:
          'تابع محرك الإنذارات لتفادي وصول الباحث إلى 3 تقارير غير مرضية متتالية التي تجيز الفصل الأكاديمي.',
        detailEn:
          'Check Warnings Engine early so advisees avoid reaching 3 consecutive unsatisfactory periodic reports.',
        targetTab: 'warningsEngine',
        targetLabelAr: 'محرك الإنذارات',
        targetLabelEn: 'Warnings Engine',
      },
    ],
    dailyTipsAr: [
      'ثلاثة تقارير دورية غير مرضية متتالية تفعّل حالة استحقاق الفصل الأكاديمي وفق اللائحة.',
      'بصفتك مشرفاً على الرسالة، يمنع النظام ترشيحك كعضو محكّم مصوّت في لجنة المناقشة ذاتها (تضارب مصالح 409).',
    ],
    dailyTipsEn: [
      'Three consecutive unsatisfactory periodic reports trigger academic dismissal eligibility under Decree 501.',
      'As thesis supervisor, conflict-of-interest rules block you from voting on that thesis defense committee.',
    ],
    guardrailsAr: [
      'معزول على الرسائل المسندة إليك فقط؛ ولا تملك صلاحية تسجيل حكم لجنة المناقشة أو تعديل درجات المقررات.',
    ],
    guardrailsEn: [
      'Strictly THESIS-scoped to assigned advisees; blocked from entering defense committee verdicts or course grades.',
    ],
    recommendedTabs: [
      { tab: 'lifecycleResearch', labelAr: 'المسار والأطروحة', labelEn: 'Lifecycle & Research' },
      { tab: 'studentPortal', labelAr: 'لقاءات الإشراف', labelEn: 'Advising Logs' },
      { tab: 'warningsEngine', labelAr: 'محرك الإنذارات', labelEn: 'Warnings Engine' },
    ],
  },
  {
    role: RoleCode.HEAD_OF_DEPARTMENT,
    scopeAr: 'نطاق القسم العلمي',
    scopeEn: 'Department Scope',
    overviewAr:
      'يدير رئيس القسم الخطة الدراسية والمتطلبات السابقة، الجدول الأسبوعي وتكليف الأساتذة، الاعتماد الثاني للدرجات، إحالة الشامل والرسائل، ونماذج ش.م (303) داخل قسمه.',
    overviewEn:
      'Department Heads govern study plans and prerequisites, conflict-free weekly timetables, Tier-2 grade approval, PhD comprehensive advancement, supervisor load caps, and department Form SH.M (303) drafting.',
    firstStepsChecklist: [
      {
        id: 'hod-1',
        titleAr: 'مراجعة لوحة حوكمة القسم وعبء الإشراف',
        titleEn: 'Inspect Department Governance & supervision load',
        detailAr:
          'تابع حالات طلبة القسم، نسب الإشراف الحالية للأساتذة، وطلبات المعادلة والإحالة المعلقة من لوحة حوكمة القسم.',
        detailEn:
          'Open Department Governance for real-time student queues, faculty advising load limits, and pending approvals.',
        targetTab: 'departmentGovernance',
        targetLabelAr: 'حوكمة القسم',
        targetLabelEn: 'Dept Governance',
      },
      {
        id: 'hod-2',
        titleAr: 'اعتماد الدرجات المحالة من الأساتذة (المستوى 2)',
        titleEn: 'Certify submitted course rosters (Tier 2)',
        detailAr:
          'في اعتماد الدرجات، راجع الكشوف بحالة SUBMITTED_BY_INSTRUCTOR ثم نفّذ الاعتماد الجماعي على مستوى القسم أو الإرجاع للتصحيح.',
        detailEn:
          'Filter Grade Console for SUBMITTED_BY_INSTRUCTOR and execute Department approval (Tier 2) or return rows to instructor.',
        targetTab: 'gradeConsole',
        targetLabelAr: 'اعتماد الدرجات',
        targetLabelEn: 'Grade Approval',
      },
      {
        id: 'hod-3',
        titleAr: 'جدولة المقررات، ترميز المجموعات/الشعب، وتكليف الأساتذة',
        titleEn: 'Course Scheduling, Group Codes & Instructor Assignment',
        detailAr:
          'يتولى رئيس القسم أو منسق البرنامج تكليف أعضاء هيئة التدريس بالمقررات ضمن الجدول الدراسي؛ وعند تعدد الشعب لمقرر واحد يجب إدراج رمز المجموعة (مثل SEC-A / SEC-B) مع إمكانية إسناد أستاذ مستقل لكل مجموعة، أو تكليف عدة أساتذة لنفس المجموعة في التخصصات الطبية والتدريب الميداني لتقاسم التقييم ورصد الدرجات وفق نسب مئوية محددة.',
        detailEn:
          'Assign instructors to scheduled courses; always specify group/section codes (e.g., SEC-A, SEC-B) when a course has multiple sections, assigning distinct instructors per section or, in Medical and Field Training courses, multiple co-instructors to the same course group sharing assessment and grading by defined percentage weights.',
        targetTab: 'admissionsCoursesFinance',
        targetLabelAr: 'الجدول والمقررات',
        targetLabelEn: 'Schedules & Courses',
      },
      {
        id: 'hod-4',
        titleAr: 'إعداد وإصدار نماذج التكليف ش.م (303) لأساتذة القسم',
        titleEn: 'Prepare & issue Form SH.M (303) for dept faculty',
        detailAr:
          'من الأداء ونماذج التكليف، راجع ساعات التدريس والبيانات المصرفية وأصدر نموذج ش.م (303) الموثق برمز QR.',
        detailEn:
          'Open Performance & Assignments to verify teaching hours, banking metadata, and issue QR-verified Form SH.M (303).',
        targetTab: 'facultyReports',
        targetLabelAr: 'نماذج التكليف 303',
        targetLabelEn: 'Assignment Forms',
      },
    ],
    dailyTipsAr: [
      'يمنع النظام حفظ درجة أو جدول متعارض في نفس القاعة أو للأستاذ أو الطالب في نفس الوقت.',
      'عند تعدد شعب المقرر احرص على تثبيت رمز الشعبة (Section/Group Code) في الجدول وسجلات الحضور والامتحانات؛ وفي مقررات التدريب الميداني والطبية يجب توثيق حصص ونسب التقييم بين الأساتذة المشتركين في المجموعة الواحدة قبل بداية الرصد.',
      'عند تعيين مشرف رسالة، يتحقق النظام آلياً من عدم تجاوز سقف الإشراف المعتمد لعضو هيئة التدريس.',
    ],
    dailyTipsEn: [
      'Room and instructor time-slot conflicts are automatically detected across weekly lectures, exams, and defenses.',
      'When multiple groups exist for one course, record explicit group codes (e.g., SEC-A, SEC-B) across schedules and attendance; for Medical and Field Training courses, document each co-instructor’s assessment percentage share before grading opens.',
      'Supervisor assignments automatically validate the faculty member’s maximum thesis supervision cap.',
    ],
    guardrailsAr: [
      'صلاحياتك محصورة في قسمك العلمي فقط؛ ولا يمكنك قفل الدرجات قفلاً نهائياً بالكلية أو منح الدرجة العلمية.',
    ],
    guardrailsEn: [
      'Strictly scoped to your Department; blocked from Tier-3 College Lock, financial holds, or awarding final degrees.',
    ],
    recommendedTabs: [
      { tab: 'departmentGovernance', labelAr: 'حوكمة القسم', labelEn: 'Dept Governance' },
      { tab: 'gradeConsole', labelAr: 'اعتماد الدرجات', labelEn: 'Grade Console' },
      { tab: 'lifecycleResearch', labelAr: 'المسار والأطروحة', labelEn: 'Lifecycle & Research' },
      { tab: 'facultyReports', labelAr: 'الأداء ونماذج التكليف', labelEn: 'Performance & 303' },
    ],
  },
  {
    role: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    scopeAr: 'نطاق الكلية وأقسامها',
    scopeEn: 'College & Departments Scope',
    overviewAr:
      'يمتلك عميد الكلية / رئيس الدراسات العليا سلطة القفل النهائي للدرجات (HTTP 423)، اعتماد معادلة المقررات ومقترحات الرسائل، تشكيل لجان المناقشة بالكلية، وفتح باب المراجعة الموضوعية.',
    overviewEn:
      'College Deans hold Tier-3 Grade Locking power (HTTP 423), ratify credit equivalencies and thesis proposals across all college departments, form defense committees, and open grade appeals.',
    firstStepsChecklist: [
      {
        id: 'dean-1',
        titleAr: 'القفل النهائي للدرجات المعتمدة من الأقسام (Tier 3 / 423)',
        titleEn: 'Lock Department-approved course rosters (Tier 3)',
        detailAr:
          'في اعتماد الدرجات، استعرض الكشوف بحالة APPROVED_BY_DEPT ثم اضغط قفل الكلية النهائي ليبدأ احتساب المعدل الرسمي.',
        detailEn:
          'Filter Grade Console by APPROVED_BY_DEPT and run College Lock so grades become immutable and compute official GPA.',
        targetTab: 'gradeConsole',
        targetLabelAr: 'قفل الدرجات',
        targetLabelEn: 'Lock Grades',
      },
      {
        id: 'dean-2',
        titleAr: 'تشكيل لجان المناقشة وإصدار نموذج (4)',
        titleEn: 'Form Defense Committees & Form 04',
        detailAr:
          'من المسار والأطروحة أو النماذج الرسمية، شكّل لجنة المناقشة وتأكد من خلو القاعة والأعضاء من أي تعارض أو تضارب مصالح.',
        detailEn:
          'Appoint committee members and schedule conflict-free Viva halls in Lifecycle & Research.',
        targetTab: 'lifecycleResearch',
        targetLabelAr: 'إدارة المناقشات',
        targetLabelEn: 'Manage Defenses',
      },
      {
        id: 'dean-3',
        titleAr: 'متابعة مؤشرات أداء الكلية وأعضاء هيئة التدريس',
        titleEn: 'Audit College Faculty Performance & Duties',
        detailAr:
          'راجع معدل الأداء الشامل وتكليفات الأعباء الإدارية وإصدارات نماذج ش.م (303) لأقسام الكلية.',
        detailEn:
          'Inspect Faculty Performance KPIs, administrative workload reductions, and Form SH.M (303) issuance across departments.',
        targetTab: 'facultyReports',
        targetLabelAr: 'أداء الكلية',
        targetLabelEn: 'Faculty Performance',
      },
    ],
    dailyTipsAr: [
      'الدرجات المقفلة بالكلية لا تتعدل مباشرة أبداً؛ عند وجود تظلم تفتح المراجعة الموضوعية (المفتاح 1) وتبت اللجنة (المفتاح 2).',
      'يمكنك تشكيل لجنة المناقشة لكن النظام يمنعك من إصدار حكم الإجازة نيابةً عن اللجنة.',
    ],
    dailyTipsEn: [
      'Locked grades require Two-Key separation: Dean/Director opens Objective Review (Key 1), Review Committee resolves it (Key 2).',
      'You may form a Defense Committee, while scientific verdict recording remains exclusively reserved for the committee.',
    ],
    guardrailsAr: [
      'محصور في نطاق كليتك؛ ولا يمكنك تعديل الحجز المالي أو تنفيذ التخرج النهائي (صلاحية وكيل الجامعة).',
    ],
    guardrailsEn: [
      'Scoped strictly to your College; blocked from toggling financial holds or executing final degree awards.',
    ],
    recommendedTabs: [
      { tab: 'gradeConsole', labelAr: 'قفل الدرجات', labelEn: 'Grade Console' },
      { tab: 'lifecycleResearch', labelAr: 'الرسائل والمناقشات', labelEn: 'Research & Defense' },
      { tab: 'facultyReports', labelAr: 'أداء هيئة التدريس', labelEn: 'Faculty Performance' },
      { tab: 'officialReports', labelAr: 'الوثائق الرسمية', labelEn: 'Official Forms' },
    ],
  },
  {
    role: RoleCode.GRAD_REGISTRAR,
    scopeAr: 'نطاق السجل والقيد والوثائق',
    scopeEn: 'Registry & Certification Scope',
    overviewAr:
      'يتولى المسجل العام إدارة ملفات الطلبة، طابور القبول، تنفيذ حالات القيد والإيقاف والاستئناف ومعادلات النقل، حفظ أرشيف المتخرجين (SHA-256)، وإصدار الشهائد وكشوف الدرجات الموثقة.',
    overviewEn:
      'The Graduate Registrar stewards student dossiers, admissions intake queues, enrollment/suspension/withdrawal lifecycle events, credit transfer equivalencies, permanent SHA-256 archive sealing, and QR certificates.',
    firstStepsChecklist: [
      {
        id: 'reg-1',
        titleAr: 'مراجعة طلبات القبول العام وتقييد الطلبة الجدد',
        titleEn: 'Vet public admissions & enroll students',
        detailAr:
          'راجع الطلبات في العمليات والمالية > القبول ثم فعّل القيد الاستدراكي أو التخصصي عند استيفاء الشروط.',
        detailEn:
          'Review applicant documents in Admissions & Finance and transition provisional students to active enrollment.',
        targetTab: 'admissionsCoursesFinance',
        targetLabelAr: 'القبول والعمليات',
        targetLabelEn: 'Admissions Desk',
      },
      {
        id: 'reg-2',
        titleAr: 'إصدار الوثائق والشهائد الرسمية وإعادة الإصدار',
        titleEn: 'Issue official QR transcripts & reissues',
        detailAr:
          'من الشهائد والوثائق، أصدر كشوف الدرجات وإفادات القيد والنماذج (08–11) وتأكد من سداد رسوم إعادة الإصدار قبل الإتاحة.',
        detailEn:
          'Generate A4 HMAC-QR official documents and verify paid Finance reissue clearance prior to duplicate issuance.',
        targetTab: 'officialReports',
        targetLabelAr: 'الشهائد والوثائق',
        targetLabelEn: 'Official Documents',
      },
      {
        id: 'reg-3',
        titleAr: 'حفظ ملفات المتخرجين في الأرشيف الدائم',
        titleEn: 'Seal graduates into permanent archive',
        detailAr:
          'بعد تنفيذ التخرج من وكيل الجامعة، افتح أرشيف المتخرجين للتأكد من توثيق الملف ببصمة SHA-256.',
        detailEn:
          'Open Graduate Archive after VP Academic awards the degree to verify immutable SHA-256 dossier sealing.',
        targetTab: 'graduateArchive',
        targetLabelAr: 'أرشيف المتخرجين',
        targetLabelEn: 'Graduate Archive',
      },
    ],
    dailyTipsAr: [
      'معادلة المقررات المحولة تشترط ألا تقل درجة المقرر الخارجي عن 70% ولا تدخل في احتساب المعدل التراكمي.',
      'الطالب الخاضع لحجز مالي يُمنع إصدار كشف درجاته أو شهاداته الرسمية حتى يرفع القسم المالي الحجز.',
    ],
    dailyTipsEn: [
      'External transfer equivalencies require a minimum grade of 70% and count toward credits without altering GPA.',
      'Active financial holds automatically prevent official certificate or paid document reissue until Finance clears the balance.',
    ],
    guardrailsAr: [
      'ممنوع من تعديل أو اعتماد الدرجات أو الحضور أو رفع الحجز المالي أو إدارة كتالوج المقررات.',
    ],
    guardrailsEn: [
      'Blocked from grade entry/approval, attendance recording, financial hold toggling, or course catalog authoring.',
    ],
    recommendedTabs: [
      { tab: 'officialReports', labelAr: 'الشهائد والوثائق', labelEn: 'Official Reports' },
      { tab: 'admissionsCoursesFinance', labelAr: 'القبول والمعادلة', labelEn: 'Admissions & Transfer' },
      { tab: 'graduateArchive', labelAr: 'أرشيف المتخرجين', labelEn: 'Graduate Archive' },
      { tab: 'lifecycleResearch', labelAr: 'حالات القيد', labelEn: 'Lifecycle Actions' },
    ],
  },
  {
    role: RoleCode.FINANCE_OFFICER,
    scopeAr: 'نطاق الخزينة والرسوم (مستقل)',
    scopeEn: 'Independent Financial Scope',
    overviewAr:
      'يمثل المراقب المالي السلطة المستقلة للرسوم الدراسية، إعداد جداول الرسوم، تسجيل إيصالات السداد، تقييم رسوم إعادة إصدار الوثائق، وفرض أو رفع الحجز المالي.',
    overviewEn:
      'The Finance Officer exercises independent financial governance: managing tuition schedules, posting payment receipts, assessing document reissue fees, and enforcing or lifting Financial Holds.',
    firstStepsChecklist: [
      {
        id: 'fin-1',
        titleAr: 'إدارة دفاتر الرسوم وتحصيل الأقساط',
        titleEn: 'Post tuition charges & payment receipts',
        detailAr:
          'افتح العمليات والمالية > المالية لضبط الرسوم الفصلية وإصدار إيصالات السداد المرقمة للطلبة.',
        detailEn:
          'Open Admissions, Courses & Finance > Finance tab to configure fee schedules and record official payment receipts.',
        targetTab: 'admissionsCoursesFinance',
        targetLabelAr: 'الإدارة المالية',
        targetLabelEn: 'Finance Console',
      },
      {
        id: 'fin-2',
        titleAr: 'التحكم بالحجز المالي (Financial Hold)',
        titleEn: 'Enforce or clear Financial Holds',
        detailAr:
          'استخدم بوابة المسار والأطروحة أو التبويب المالي لتفعيل الحجز المالي أو رفعه بعد السداد؛ مما يحجب أو يُظهر كشف الدرجات تلقائياً.',
        detailEn:
          'Toggle Financial Hold upon settlement to immediately unmask or protect GPA and official transcripts.',
        targetTab: 'admissionsCoursesFinance',
        targetLabelAr: 'حالة الحجز المالي',
        targetLabelEn: 'Manage Holds',
      },
      {
        id: 'fin-3',
        titleAr: 'اعتماد إيصالات رسوم إعادة إصدار الوثائق',
        titleEn: 'Settle document reissue fee assessments',
        detailAr:
          'سجّل سداد رسوم إعادة الإصدار في تبويب إعادة الإصدار ليتمكن المسجل من طباعة النسخة الموثقة برمز QR.',
        detailEn:
          'Record reissue payment receipts before the Registrar can unlock and print replacement official documents.',
        targetTab: 'officialReports',
        targetLabelAr: 'رسوم إعادة الإصدار',
        targetLabelEn: 'Reissue Fees',
      },
    ],
    dailyTipsAr: [
      'فرض الحجز المالي لا يمس الدرجات المخزنة في قاعدة البيانات بل يطبق حجباً برمجياً (MASKED_FINANCIAL_HOLD) على العرض والشهادات.',
      'يمنع النظام المسجل من إصدار وثيقة بدل فاقد قبل تسجيل إيصال سدادها من حساب المراقب المالي (فصل مهام 409).',
    ],
    dailyTipsEn: [
      'A Financial Hold never deletes stored grades; it enforces dynamic presentation masking until cleared.',
      'Separation of duties blocks Registrar document re-issuance until your office logs the paid fee receipt.',
    ],
    guardrailsAr: [
      'معزول تماماً عن أي تعديل أكاديمي أو درجات أو قيد أو تكليفات تدريسية أو نماذج ش.م (303).',
    ],
    guardrailsEn: [
      'Zero academic write powers: blocked (HTTP 403) from grading, lifecycle transitions, attendance, or faculty forms.',
    ],
    recommendedTabs: [
      { tab: 'admissionsCoursesFinance', labelAr: 'المالية والرسوم', labelEn: 'Tuition & Finance' },
      { tab: 'officialReports', labelAr: 'إعادة الإصدار', labelEn: 'Document Reissue' },
      { tab: 'overview', labelAr: 'حالات الحجز بالسجل', labelEn: 'Registry Overview' },
    ],
  },
  {
    role: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    scopeAr: 'نطاق الدراسات العليا بالجامعة',
    scopeEn: 'University Graduate Directorate',
    overviewAr:
      'يشرف مدير الدراسات العليا بالجامعة على دورة الفصول الأكاديمية ونوافذها التشغيلية، البوابة العامة للقبول، تشكيل لجان المناقشة، فتح المراجعة الموضوعية، ومراقبة التزام الأقسام.',
    overviewEn:
      'The University Graduate Director governs academic term lifecycles and operational windows, public admissions, university-wide defense committee formation, objective appeal opening, and performance monitoring.',
    firstStepsChecklist: [
      {
        id: 'dir-1',
        titleAr: 'فتح الفصول الدراسية وضبط النوافذ التشغيلية الأربع',
        titleEn: 'Manage Academic Terms & operational windows',
        detailAr:
          'في التقويم الأكاديمي، فعّل الفصل الحالي واضبط مواعيد القبول، الإضافة والحذف، رصد الدرجات، وجلسات المناقشة.',
        detailEn:
          'Open Academic Calendar to set active term statuses and configure Admissions, Add/Drop, Grade Entry, and Defense windows.',
        targetTab: 'academicCalendar',
        targetLabelAr: 'التقويم الأكاديمي',
        targetLabelEn: 'Academic Calendar',
      },
      {
        id: 'dir-2',
        titleAr: 'مراجعة قرارات القبول العام والطلبات المتراكمة',
        titleEn: 'Review public admissions & intake queue',
        detailAr:
          'افتح العمليات والمالية لمتابعة طلبات القبول العام وإصدار قرارات القبول المبدئي وتفعيل البوابة.',
        detailEn:
          'Toggle public admissions availability and approve qualified applicants in Admissions & Finance.',
        targetTab: 'admissionsCoursesFinance',
        targetLabelAr: 'طابور القبول',
        targetLabelEn: 'Admissions Queue',
      },
      {
        id: 'dir-3',
        titleAr: 'جدولة لجان المناقشة وضبط القاعات والنماذج (04)',
        titleEn: 'Schedule defense committees & Form 04',
        detailAr:
          'اعتمد مواعيد المناقشة وتشكيل اللجان وتحقق من سلامة حجز القاعات عبر التقويم والمسار الأكاديمي.',
        detailEn:
          'Validate committee conflict checks, assign defense halls, and issue official Form 04 scheduling notices.',
        targetTab: 'lifecycleResearch',
        targetLabelAr: 'إدارة المناقشات',
        targetLabelEn: 'Defense Management',
      },
    ],
    dailyTipsAr: [
      'عند غلق نافذة زمنية (مثل الإضافة والحذف أو رصد الدرجات)، يفرض الخادم المنع الآلي ما لم يصدر قرار استثناء موثق برقم قرار.',
      'يمكنك فتح المراجعة الموضوعية لدرجة مقفلة (المفتاح 1) دون القدرة على تعديل قيمتها النهائية.',
    ],
    dailyTipsEn: [
      'Closed term windows strictly enforce server-side rejections unless an official decree extension override is logged.',
      'Opening Objective Review (Key 1) delegates final score adjustment exclusively to the temporary Grade Review Committee.',
    ],
    guardrailsAr: [
      'ممنوع من رصد الدرجات أو قفلها كأستاذ/عميد، وممنوع من تسجيل حكم المناقشة أو تنفيذ التخرج النهائي (صلاحية الوكيل).',
    ],
    guardrailsEn: [
      'Cannot submit or lock course grades, cannot enter Viva committee verdicts, and cannot confer final degrees.',
    ],
    recommendedTabs: [
      { tab: 'academicCalendar', labelAr: 'التقويم الأكاديمي', labelEn: 'Academic Calendar' },
      { tab: 'lifecycleResearch', labelAr: 'المناقشات والرسائل', labelEn: 'Research & Defense' },
      { tab: 'facultyReports', labelAr: 'الأداء ونماذج التكليف', labelEn: 'Performance & 303' },
      { tab: 'warningsEngine', labelAr: 'محرك الإنذارات', labelEn: 'Warnings Engine' },
    ],
  },
  {
    role: RoleCode.UNIVERSITY_VP_ACADEMIC,
    scopeAr: 'نطاق الجامعة السيادي الأعلى',
    scopeEn: 'University-Wide Sovereign Authority',
    overviewAr:
      'يمثل وكيل الجامعة للشؤون العلمية المرجعية السيادية العليا لإصدار قرارات التخرج ومنح الدرجة العلمية (AWARD_DEGREE) والفصل الأكاديمي النهائي، والرقابة الشاملة على الجودة والأداء والحوكمة.',
    overviewEn:
      'The VP for Academic Affairs holds sovereign university-wide authority to execute AWARD_DEGREE graduations and final academic dismissals, alongside institutional oversight over faculty performance, compliance, and official records.',
    firstStepsChecklist: [
      {
        id: 'vp-1',
        titleAr: 'اعتماد قرارات منح الدرجة العلمية (التخرج) أو الفصل النهائي',
        titleEn: 'Execute AWARD_DEGREE & final dismissals',
        detailAr:
          'في المسار والأطروحة، راجع الطلبة المستوفين (معدل ≥75% + نجاح المناقشة + خلو الحجز المالي) ونفّذ انتقال التخرج برقم القرار.',
        detailEn:
          'In Lifecycle & Research, verify readiness blockers (GPA ≥75%, approved defense, zero hold) and sign final AWARD_DEGREE.',
        targetTab: 'lifecycleResearch',
        targetLabelAr: 'منح الدرجة العلمية',
        targetLabelEn: 'Degree Conferral',
      },
      {
        id: 'vp-2',
        titleAr: 'مراجعة معدل أداء هيئة التدريس واعتمادات ش.م (303)',
        titleEn: 'Review University Faculty Performance & 303 forms',
        detailAr:
          'استعرض مؤشرات التقييم الرباعية لأعضاء هيئة التدريس وأصدر أو صادق على نماذج التكليف الفصلي وتكليف التعاون.',
        detailEn:
          'Inspect university-wide faculty performance rates and issue/review Form SH.M (303) & comprehensive assignment forms.',
        targetTab: 'facultyReports',
        targetLabelAr: 'أداء هيئة التدريس',
        targetLabelEn: 'Faculty Reports',
      },
      {
        id: 'vp-3',
        titleAr: 'تدقيق مصفوفة الصلاحيات وسجل التدقيق غير القابل للتعديل',
        titleEn: 'Inspect Governance Matrix & AuditLog',
        detailAr:
          'تابع اختبارات المطابقة الـ 10 ومؤشرات الأمان وفصل السلطات عبر لوحة الحوكمة والتدقيق.',
        detailEn:
          'Review live Separation of Powers test runs and immutable audit trails in Governance & Audit.',
        targetTab: 'governanceAudit',
        targetLabelAr: 'الحوكمة والتدقيق',
        targetLabelEn: 'Governance & Audit',
      },
    ],
    dailyTipsAr: [
      'قرار التخرج يقفل ملف الطالب بحالة HTTP 423 ويؤهله للأرشفة الدائمة بختم SHA-256.',
      'يُشترط تفعيل المصادقة الثنائية (MFA) للأدوار السيادية عند تمكين السياسة من إعدادات النظام.',
    ],
    dailyTipsEn: [
      'Conferring a degree locks the student record with HTTP 423 immutability for permanent archive sealing.',
      'Sovereign roles require TOTP Two-Factor Authentication when privileged MFA enforcement is enabled.',
    ],
    guardrailsAr: [
      'حفاظاً على فصل السلطات، الوكيل لا يرصد درجات المقررات ولا يفرض الحجز المالي ولا يصدر أحكام لجان المناقشة.',
    ],
    guardrailsEn: [
      'To preserve Separation of Powers, VP Academic cannot submit/lock grades, toggle holds, or adjudicate Viva verdicts.',
    ],
    recommendedTabs: [
      { tab: 'lifecycleResearch', labelAr: 'منح الدرجات', labelEn: 'Degree Awarding' },
      { tab: 'facultyReports', labelAr: 'الأداء ونماذج التكليف', labelEn: 'Performance & 303' },
      { tab: 'governanceAudit', labelAr: 'الحوكمة والتدقيق', labelEn: 'Governance & Audit' },
      { tab: 'graduateArchive', labelAr: 'أرشيف المتخرجين', labelEn: 'Graduate Archive' },
    ],
  },
  {
    role: RoleCode.DEFENSE_COMMITTEE,
    scopeAr: 'رسالة محددة · صلاحية مؤقتة (expiresAt)',
    scopeEn: 'Thesis-Scoped · Time-Bound (expiresAt)',
    overviewAr:
      'تشكّل لجنة المناقشة بصفة مؤقتة لرسالة علمية محددة لإثبات محضر الجلسة وإصدار الحكم العلمي الخماسي واعتماد استيفاء التعديلات الجوهرية عند إقرار إعادة المناقشة.',
    overviewEn:
      'The Defense Committee is a temporary, thesis-scoped panel solely authorized to enter the scientific Viva verdict (Approved, Minor Revisions, Major Revisions, Rejected, or Plagiarism) and certify Major Revision completion.',
    firstStepsChecklist: [
      {
        id: 'def-1',
        titleAr: 'التحقق من نطاق الرسالة وتاريخ انتهاء التكليف',
        titleEn: 'Verify assigned thesis & expiresAt window',
        detailAr:
          'تأكد من اختيار الرسالة المسندة إليك في المسار والأطروحة قبل انتهاء تاريخ الصلاحية المحدد في القرار.',
        detailEn:
          'Select your assigned thesis in Lifecycle & Research before the temporary appointment expiresAt timestamp.',
        targetTab: 'lifecycleResearch',
        targetLabelAr: 'ملف المناقشة',
        targetLabelEn: 'Defense File',
      },
      {
        id: 'def-2',
        titleAr: 'تثبيت الحكم العلمي وإصدار محضر نموذج (5)',
        titleEn: 'Record official verdict & Form 05 minutes',
        detailAr:
          'سجل الحكم العلمي وأوصِ بالتعديلات الطفيفة أو الجوهرية أو الإجازة، ثم انتقل إلى الوثائق الرسمية لإصدار نموذج (5).',
        detailEn:
          'Submit the scientific verdict in Lifecycle & Research, then review/print Form 05 in Official Reports.',
        targetTab: 'officialReports',
        targetLabelAr: 'نموذج (5)',
        targetLabelEn: 'Form 05',
      },
    ],
    dailyTipsAr: [
      'بمجرد مرور تاريخ انتهاء العضوية (expiresAt) يرفض الخادم أي محاولة دخول أو تسجيل حكم تلقائياً برمز HTTP 403.',
      'إعادة التعديلات الجوهرية لا ترفع إلا عبر لجنة المناقشة ذاتها قبل جدولة إعادة الدفاع.',
    ],
    dailyTipsEn: [
      'Expired appointments trigger immediate HTTP 403 rejection on every endpoint.',
      'Only the Defense Committee may certify completion of Major Revisions prior to re-defense.',
    ],
    guardrailsAr: [
      'لا صلاحية لك خارج الرسالة المسندة، وممنوع من درجات المقررات والقبول والمالية.',
    ],
    guardrailsEn: [
      'Blocked from all other theses, course grades, admissions, and financial operations.',
    ],
    recommendedTabs: [
      { tab: 'lifecycleResearch', labelAr: 'المسار والأطروحة', labelEn: 'Lifecycle & Defense' },
      { tab: 'officialReports', labelAr: 'نماذج المناقشة', labelEn: 'Defense Forms' },
    ],
  },
  {
    role: RoleCode.GRADE_REVIEW_COMMITTEE,
    scopeAr: 'درجات قيد التظلم فقط · مؤقتة (expiresAt)',
    scopeEn: 'Review-Only Scope · Time-Bound (expiresAt)',
    overviewAr:
      'تمثل لجنة المراجعة الموضوعية المفتاح الثاني في سلسلة التظلمات؛ تنظر فقط في الدرجات المحالة لحالة UNDER_OBJECTIVE_REVIEW بعد قفلها من العميد، وتصدر القرار المعدّل مع إعادة القفل.',
    overviewEn:
      'The Grade Review Committee acts as Key-2 in Two-Key grade appeals: inspecting locked scores opened under UNDER_OBJECTIVE_REVIEW and committing final adjusted grades with automatic re-locking.',
    firstStepsChecklist: [
      {
        id: 'grc-1',
        titleAr: 'تصفية السجلات المفتوحة للمراجعة الموضوعية',
        titleEn: 'Filter UNDER_OBJECTIVE_REVIEW records',
        detailAr:
          'افتح منصة اعتماد الدرجات واختر حالة UNDER_OBJECTIVE_REVIEW للاطلاع على الدرجات المتظلم منها فقط.',
        detailEn:
          'Open Grade Console and filter by UNDER_OBJECTIVE_REVIEW to inspect pending appeal cases.',
        targetTab: 'gradeConsole',
        targetLabelAr: 'طلبات التظلم',
        targetLabelEn: 'Appeal Cases',
      },
      {
        id: 'grc-2',
        titleAr: 'إثبات رقم محضر اللجنة واعتماد الدرجة النهائية',
        titleEn: 'Enter committee report ref & commit score',
        detailAr:
          'أدخل رقم تقرير اللجنة والدرجة النهائية المعتمدة (/60) ليقوم النظام بإعادة القفل وتحديث المعدل التراكمي تلقائياً.',
        detailEn:
          'Provide the official committee report reference and verified final exam score (/60) to re-lock and recompute GPA.',
        targetTab: 'gradeConsole',
        targetLabelAr: 'البت في التظلم',
        targetLabelEn: 'Commit Decision',
      },
    ],
    dailyTipsAr: [
      'لا تستطيع اللجنة فتح التظلم بنفسها؛ يجب أن يفتحه أولاً العميد أو مدير الدراسات العليا (المفتاح 1).',
      'تنتهي صلاحية اللجنة تلقائياً بانقضاء المهلة المحددة في expiresAt.',
    ],
    dailyTipsEn: [
      'Appeals must first be opened by Dean/Grad Director (Key-1) before the committee (Key-2) can act.',
      'Committee authority automatically terminates upon reaching the expiresAt deadline.',
    ],
    guardrailsAr: [
      'تُرفض أي محاولة لتعديل درجة لم تُفتح للمراجعة الموضوعية، وكذلك أي تصرف خارج نافذة expiresAt.',
    ],
    guardrailsEn: [
      'Any write to non-appealed grades or after expiresAt fails with HTTP 403.',
    ],
    recommendedTabs: [
      { tab: 'gradeConsole', labelAr: 'اعتماد الدرجات', labelEn: 'Grade Console' },
    ],
  },
  {
    role: RoleCode.QUALITY_ASSURANCE_OFFICER,
    scopeAr: 'رقابي شامل (للقراءة فقط) + مركز الجودة',
    scopeEn: 'University-Wide Read-Only + QA Center',
    overviewAr:
      'يعمل ضابط ضمان الجودة كجهة رقابية محايدة بصلاحية قراءة كاملة لجميع السجلات وسجل AuditLog واختبارات المطابقة، مع صلاحية حصرية لتوثيق أدلة الاعتماد ونشر الاستبيانات وإصدار تقارير NCQAAA.',
    overviewEn:
      'The QA Officer serves as an independent auditor with full read-only visibility across records, AuditLog, and live compliance tests, plus exclusive workspace rights to collect QA evidence, publish surveys, and author NCQAAA STD-1..STD-8 reports.',
    firstStepsChecklist: [
      {
        id: 'qa-1',
        titleAr: 'توثيق شواهد الجودة والاستبيانات في مركز ضمان الجودة',
        titleEn: 'Manage QA Evidence, Surveys & NCQAAA Reports',
        detailAr:
          'اربط الشواهد بمعايير الهيئة الوطنية لضمان جودة المؤسسات التعليمية وانشر استبيانات الطلبة واطبع تقارير الجودة.',
        detailEn:
          'Log evidence artifacts mapped to NCQAAA standards, launch stakeholder surveys, and generate printable A4 QA reports.',
        targetTab: 'qaCenter',
        targetLabelAr: 'مركز ضمان الجودة',
        targetLabelEn: 'Open QA Center',
      },
      {
        id: 'qa-2',
        titleAr: 'تشغيل اختبارات المطابقة الـ 10 ومراجعة AuditLog',
        titleEn: 'Run Live Compliance Suite & Audit Inspection',
        detailAr:
          'من الحوكمة والتدقيق، شغّل سيناريوهات التحقق العشرة للتحقق من سلامة فصل السلطات واللائحة (501).',
        detailEn:
          'Open Governance & Audit to execute the 10 automated Decree 501 & SoD verification tests.',
        targetTab: 'governanceAudit',
        targetLabelAr: 'الحوكمة والتدقيق',
        targetLabelEn: 'Governance & Audit',
      },
    ],
    dailyTipsAr: [
      'صلاحيتك الرقابية تمنحك حصانة الاستقلال؛ لذلك فإن أي محاولة لكتابة درجة أو تغيير قيد أو حالة مالية تُقابل فوراً برمز HTTP 403.',
      'يمكنك استعراض معدل الأداء ومؤشرات الأقسام والتقارير الرسمية والمطبوعات دون قيود نطاق.',
    ],
    dailyTipsEn: [
      'Independence is enforced at the API layer: all academic, financial, or lifecycle write endpoints return HTTP 403.',
      'Full read access spans Overview, Faculty Performance, Official Reports, Lifecycle, and Audit Trails.',
    ],
    guardrailsAr: [
      'حظر 403 QA_READ_ONLY على كافة عمليات التعديل الأكاديمي والمالي والإداري ونماذج التكليف.',
    ],
    guardrailsEn: [
      'Strict 403 QA_READ_ONLY on all academic, financial, enrollment, and assignment form mutations.',
    ],
    recommendedTabs: [
      { tab: 'qaCenter', labelAr: 'ضمان الجودة', labelEn: 'QA Center' },
      { tab: 'governanceAudit', labelAr: 'الحوكمة والتدقيق', labelEn: 'Governance & Audit' },
      { tab: 'facultyReports', labelAr: 'معدل أداء التدريس', labelEn: 'Faculty Performance' },
      { tab: 'warningsEngine', labelAr: 'متابعة الإنذارات', labelEn: 'Warnings Overview' },
    ],
  },
  {
    role: RoleCode.SYSTEM_ADMIN,
    scopeAr: 'نطاق الجامعة · البنية والأمان فقط',
    scopeEn: 'University-Wide · Infrastructure & RBAC Only',
    overviewAr:
      'يبني مدير النظام الهيكلة المؤسسية (الكليات، الأقسام، البرامج)، حسابات الموظفين والأدوار المخصصة، معايير القرار (501) الديناميكية العشرين، سياسات MFA و SMTP والهوية البصرية وترحيل البيانات والنسخ الاحتياطي.',
    overviewEn:
      'System Admin configures colleges, departments, and programs, user accounts and custom RBAC roles/overrides, 20 dynamic Decree 501 parameters, MFA/SMTP/branding policies, Legacy SIS migrations, and backups.',
    firstStepsChecklist: [
      {
        id: 'adm-1',
        titleAr: 'تهيئة الهيكلة الأكاديمية وتعيين الأدوار ونطاقاتها',
        titleEn: 'Configure Academic Structure & Scoped Roles',
        detailAr:
          'من إدارة النظام، أنشئ الكليات والأقسام واربط حسابات العمداء ورؤساء الأقسام بنطاق COLLEGE أو DEPARTMENT.',
        detailEn:
          'In System Admin, maintain Colleges/Departments/Programs and bind staff accounts to scoped COLLEGE or DEPARTMENT targets.',
        targetTab: 'systemAdmin',
        targetLabelAr: 'لوحة إدارة النظام',
        targetLabelEn: 'System Admin',
      },
      {
        id: 'adm-2',
        titleAr: 'ضبط قواعد اللائحة العشرين، المصادقة الثنائية، و SMTP',
        titleEn: 'Verify 20 Decree Rules, MFA Policy & Google SMTP',
        detailAr:
          'راجع الحدود اللائحية (65% / 75% / 9 وحدات / 20% استلال / 25% حرمان) وإعدادات البريد الصادر وصندوق الصادر الدائم (Outbox).',
        detailEn:
          'Inspect dynamic rules (65%/75%/9 credits/20% plagiarism/25% absence), privileged MFA enforcement, SMTP relay, and Notification Outbox.',
        targetTab: 'systemAdmin',
        targetLabelAr: 'قواعد النظام والأمان',
        targetLabelEn: 'Rules & Security',
      },
      {
        id: 'adm-3',
        titleAr: 'استيراد السجلات التاريخية وترحيل ملفات CSV/XLSX',
        titleEn: 'Run Legacy Archive & Data Migration Console',
        detailAr:
          'استخدم أدوات الاستيراد المجمّع مع فحص التعارض ومطابقة الأعمدة لترحيل الأرشيف أو قوائم الطلبة بأمان.',
        detailEn:
          'Use Legacy SIS Import (Refaq CSV auto-mapping) or Custom Field Mapping Migration Console with full per-record audit logging.',
        targetTab: 'systemAdmin',
        targetLabelAr: 'مركز ترحيل البيانات',
        targetLabelEn: 'Data Migration',
      },
    ],
    dailyTipsAr: [
      'يحتفظ النظام بسجل تدقيق AuditLog محمي بمشغلات SQL تمنع تعديل أو حذف أي سطر فيه حتى من مدير النظام.',
      'عند استعادة نسخة احتياطية أو ترحيل بيانات، راجع صندوق الإشعارات الدائم واختبارات المطابقة فوراً.',
    ],
    dailyTipsEn: [
      'SQL database triggers protect AuditLog against any UPDATE or DELETE, even by System Admin.',
      'Re-run the Governance Compliance Suite after major institutional structure or custom RBAC policy edits.',
    ],
    guardrailsAr: [
      'مدير النظام محظور (HTTP 403) عن رصد الدرجات، الحجز المالي، إسناد المقررات التدريسية، قبول الطلبة العام، أو حكم المناقشة.',
    ],
    guardrailsEn: [
      'Strictly blocked (HTTP 403) from grading, teaching assignments, financial holds, public admissions, and defense verdicts.',
    ],
    recommendedTabs: [
      { tab: 'systemAdmin', labelAr: 'إدارة النظام', labelEn: 'System Admin' },
      { tab: 'governanceAudit', labelAr: 'الحوكمة والتدقيق', labelEn: 'Governance & Audit' },
      { tab: 'facultyManagement', labelAr: 'ملفات الهيئة التدريسية', labelEn: 'Faculty Directory' },
      { tab: 'noticeBoard', labelAr: 'التعاميم الرسمية', labelEn: 'Notice Board' },
    ],
  },
];

export const MODULE_MANUALS: ModuleManualChapter[] = [
  {
    id: 'ch-getting-started',
    number: '01',
    categoryAr: 'البداية والأمان',
    categoryEn: 'Getting Started & Security',
    titleAr: 'تسجيل الدخول، تبديل الصلاحيات، والمصادقة الثنائية (MFA)',
    titleEn: 'Signing In, Multi-Role Switching & Two-Factor Authentication',
    audienceAr: 'جميع المستخدمين (13 دوراً)',
    audienceEn: 'All Users (13 Roles)',
    summaryAr:
      'يعتمد النظام على رمز دخول موحد أو كلمات مرور شخصية، مع دعم تعدد الأدوار في الحساب الواحد (مثل عميد + مشرف، أو رئيس قسم + أستاذ مقرر) وحماية الجلسات بالمصادقة الثنائية.',
    summaryEn:
      'Authentication supports portal passcodes, personal credentials, multi-role switching within one user session (e.g., Instructor + Supervisor), and TOTP Multi-Factor Authentication.',
    steps: [
      {
        id: 'gs-1',
        titleAr: 'تسجيل الدخول أو استعادة الرمز ذاتياً',
        titleEn: 'Sign in or use self-service passcode reset',
        detailAr:
          'من صفحة الدخول اختر الحساب الجامعي أو أدخل البريد وكلمة المرور؛ وعند نسيان الرمز استخدم رابط الاستعادة عبر رمز التحقق لمرة واحدة (OTP).',
        detailEn:
          'Select your university role account or sign in with credentials; forgot passcode resets issue a single-use OTP and revoke prior JWT tokens.',
      },
      {
        id: 'gs-2',
        titleAr: 'التبديل الفوري بين الأدوار في نفس الحساب',
        titleEn: 'Switch active role without logging out',
        detailAr:
          'من أسفل القائمة الجانبية أو زر تبديل الصلاحية في الشريط العلوي، انتقل إلى أي دور مُسند لك (مع ظهور تاريخ انتهاء الصلاحية للأدوار المؤقتة).',
        detailEn:
          'Use the sidebar role selector or top-bar Switch Role screen to move across assigned roles; expired temporary committees are automatically locked.',
        targetTab: 'accountSwitcher',
        targetLabelAr: 'فتح تبديل الصلاحيات',
        targetLabelEn: 'Open Switch Role',
      },
      {
        id: 'gs-3',
        titleAr: 'إعداد المصادقة الثنائية TOTP ورموز الاسترداد',
        titleEn: 'Enroll TOTP MFA & store backup codes',
        detailAr:
          'امسح رمز QR من تطبيق المصادقة وأكد الرمز المكون من 6 أرقام لتأمين التوقيعات والإجراءات الحساسة.',
        detailEn:
          'Scan the QR secret in your authenticator app and confirm a 6-digit token; save generated recovery codes offline.',
        targetTab: 'mfaSecurity',
        targetLabelAr: 'صفحة أمان MFA',
        targetLabelEn: 'Open MFA Security',
      },
    ],
    proTipsAr: [
      'اضغط على مفتاح علامة الاستفهام (?) في لوحة المفاتيح في أي شاشة لفتح إرشادات الصفحة الفورية.',
      'يمكن التبديل الفوري بين اللغة العربية (ar-LY) والإنجليزية (en-US) من أعلى اليسار/اليمين مع الحفاظ على الأرقام بالإنجليزية لسهولة القراءة والمراجعة.',
    ],
    proTipsEn: [
      'Press the (?) key outside text inputs anywhere in the portal to open contextual tips for the current screen.',
      'Switch dynamically between Arabic (RTL) and English (LTR) in the top bar while maintaining clear tabular English numerals.',
    ],
    relatedTabs: [
      { tab: 'accountSwitcher', labelAr: 'تبديل الصلاحية', labelEn: 'Switch Role' },
      { tab: 'mfaSecurity', labelAr: 'المصادقة الثنائية', labelEn: 'MFA Security' },
    ],
  },
  {
    id: 'ch-calendar-rooms',
    number: '02',
    categoryAr: 'التقويم والقاعات',
    categoryEn: 'Calendar & Rooms',
    titleAr: 'التقويم الأكاديمي، النوافذ التشغيلية وجدولة القاعات',
    titleEn: 'Academic Terms, Operational Windows & Exam/Defense Room Scheduler',
    audienceAr: 'المدير، رئيس القسم، المسجل، الطلبة',
    audienceEn: 'Director, Dept Head, Registrar, Students',
    summaryAr:
      'تضبط الفصول الدراسية (خريف / ربيع / صيفي اختياري) أربع نوافذ زمنية حاكمة لكل العمليات: القبول، الإضافة والحذف، رصد الدرجات، وجلسات المناقشة، إلى جانب دليل القاعات ومنع تعارض الحجز.',
    summaryEn:
      'Academic terms (Fall, Spring, optional Summer) enforce four server-side milestone gates—Admissions, Add/Drop, Grade Entry, and Defenses—paired with clash-free Campus Room scheduling.',
    steps: [
      {
        id: 'cal-1',
        titleAr: 'إنشاء وتفعيل الفصل الدراسي وضبط تواريخ النوافذ',
        titleEn: 'Create/activate terms & configure four operational windows',
        detailAr:
          'يتأكد النظام من تسلسل التواريخ الصحيح ويمنع التسجيل أو رصد الدرجات خارج النافذة النشطة ما لم يصدر قرار تمديد.',
        detailEn:
          'Chronological validation guards every window date range; out-of-window actions require a formal decree extension override.',
        targetTab: 'academicCalendar',
        targetLabelAr: 'التقويم الأكاديمي',
        targetLabelEn: 'Academic Calendar',
      },
      {
        id: 'cal-2',
        titleAr: 'إدارة دليل القاعات وفحص تعارض القاعة واللجنة',
        titleEn: 'Manage Campus Rooms & run conflict checks',
        detailAr:
          'أضف قاعات المحاضرات وقاعات المناقشة بسعاتها؛ وعند جدولة امتحان أو مناقشة يفحص النظام تعارض القاعة والطالب والممتحنين لحظياً.',
        detailEn:
          'Register room capacities and book slots while the scheduler verifies real-time room, student, and committee member conflicts.',
        targetTab: 'academicCalendar',
        targetLabelAr: 'جدولة القاعات',
        targetLabelEn: 'Room Scheduler',
      },
      {
        id: 'cal-3',
        titleAr: 'ضوابط تكليف الأساتذة بالمجموعات والمقررات المشتركة (رئيس القسم / منسق البرنامج)',
        titleEn: 'Instructor Assignment, Group Coding & Shared Assessment Policy',
        detailAr:
          'يُدرج رئيس القسم أو منسق البرنامج الأساتذة في الجدول الدراسي مع إلزامية تعيين رمز الشعبة/المجموعة (مثل SEC-A، SEC-B) عند تعدد مجموعات المقرر الواحد، سواء أُسندت كل مجموعة لأستاذ مستقل أو اشترك أكثر من أستاذ في تدريس نفس المجموعة وتقاسم التقييم ورصد الدرجات بنسب مئوية معتمدة كما في المقررات الطبية ومقررات التدريب الميداني.',
        detailEn:
          'Department Heads and Program Coordinators assign instructors to courses in the academic schedule, must include explicit group/section codes whenever multiple groups exist, may assign separate instructors per group, and—in disciplines such as Medical and Field Training courses—may assign multiple instructors to the same course group with defined grading/assessment percentage shares.',
        targetTab: 'admissionsCoursesFinance',
        targetLabelAr: 'جدول المحاضرات والشعب',
        targetLabelEn: 'Weekly Schedule & Groups',
      },
    ],
    proTipsAr: [
      'متابعة النوافذ النشطة متاحة أيضاً بالضغط على اسم الفصل الدراسي الظاهر في الشريط العلوي.',
      'عند تعدد مجموعات المقرر الواحد يجب استخدام رمز مجموعة/شعبة متسق لربط الحضور والجدول بكشف الدرجات؛ وفي التدريب الميداني والمقررات الطبية يُراعى تحديد النسب المئوية للتقييم لكل أستاذ (بمجموع 100%) قبل بدء التقييم.',
      'عند جدولة مناقشة، راجع اللوحة الجانبية لتعارض الأعضاء لتفادي حجز ممتحن مرتبط بجلسة متزامنة.',
    ],
    proTipsEn: [
      'Click the active term indicator in the top bar at any time to jump directly to Academic Calendar windows.',
      'Always keep section/group codes consistent across schedules and attendance when multiple groups exist; for Medical and Field Training co-taught groups, pre-define each instructor’s grading percentage portion summing to 100%.',
      'Always check the Schedule Conflict Side Panel when booking Viva halls so committee members have zero overlapping events.',
    ],
    relatedTabs: [
      { tab: 'academicCalendar', labelAr: 'التقويم الأكاديمي', labelEn: 'Academic Calendar' },
      { tab: 'departmentGovernance', labelAr: 'الجدول بالقسم', labelEn: 'Dept Schedules' },
    ],
  },
  {
    id: 'ch-admissions-plans',
    number: '03',
    categoryAr: 'القبول والخطط',
    categoryEn: 'Admissions & Study Plans',
    titleAr: 'القبول العام، الخطط الدراسية، المقررات ومعادلة النقل',
    titleEn: 'Admissions Intake, Study Plans, Courses & Credit Transfer Equivalency',
    audienceAr: 'المدير، المسجل، رئيس القسم، العميد',
    audienceEn: 'Director, Registrar, Dept Head, Dean',
    summaryAr:
      'يشمل هذا المسار استقبال طلبات الالتحاق عبر البوابة العامة أو القيد المباشر، وتصميم الخطط الدراسية بالمتطلبات السابقة، وتسجيل المقررات الاستدراكية والتخصصية، ومعادلة الساعات المحوّلة.',
    summaryEn:
      'Covers public online admission review and direct intake, program study plans with prerequisite cycle checks, remedial vs. core courses, and external credit transfer equivalencies.',
    steps: [
      {
        id: 'adm-step-1',
        titleAr: 'مراجعة طابور القبول الإلكتروني واعتماد القبول المبدئي',
        titleEn: 'Review online applications & grant provisional admission',
        detailAr:
          'يمكن لمدير الدراسات العليا فتح البوابة العامة ومراجعة الملفات وإصدار أرقام القيد وتفعيل حسابات الطلبة المقبولين تلقائياً.',
        detailEn:
          'Public applicants submit credentials and track status; approved applicants receive auto-provisioned registration numbers and notification defaults.',
        targetTab: 'admissionsCoursesFinance',
        targetLabelAr: 'القبول والمقررات',
        targetLabelEn: 'Admissions & Courses',
      },
      {
        id: 'adm-step-2',
        titleAr: 'ربط المتطلبات السابقة في الخطة الدراسية للبرنامج',
        titleEn: 'Link prerequisites in Program Study Plan Manager',
        detailAr:
          'من تبويب البرامج والخطط، حدد تصنيف كل مقرر (إجباري، اختياري، استدراكي) واربط متطلباته السابقة مع حماية آلية من الحلقات الدائرية.',
        detailEn:
          'Classify courses as mandatory, elective, or remedial and link prerequisites with automatic circular-dependency prevention.',
        targetTab: 'admissionsCoursesFinance',
        targetLabelAr: 'الخطط الدراسية',
        targetLabelEn: 'Study Plans',
      },
      {
        id: 'adm-step-3',
        titleAr: 'معادلة المقررات المنقولة بضابط ≥ 70%',
        titleEn: 'Process credit transfer equivalency (≥70% rule)',
        detailAr:
          'يرفض النظام تلقائياً أي مقرر منقول تقل درجته عن 70%؛ وتُحتسب الساعات المعادلة في رصيد الوحدات المكتسبة دون المساس بالمعدل التراكمي.',
        detailEn:
          'External grades below 70% are automatically blocked under Decree 501; approved equivalencies increment earned credits without altering GPA.',
        targetTab: 'admissionsCoursesFinance',
        targetLabelAr: 'معادلة المقررات',
        targetLabelEn: 'Credit Equivalency',
      },
    ],
    proTipsAr: [
      'يسمح نظام الدليل القابل للبحث في ملف الطالب بتسجيل المقررات مع التحقق اللحظي من المتطلب السابق وحد الإعادة (9 وحدات) وحظر التعارض الزمني.',
      'يمكن استعراض طابور القبول العام دون تسجيل دخول في حال تفعيل البوابة العامة من النظام.',
    ],
    proTipsEn: [
      'Course registration validates prerequisites, weekly slot clashes, per-term credit load caps, and the 9-credit retake allowance in real time.',
      'The Public Admissions Portal lets external applicants inspect programs and track submitted application status before enrollment.',
    ],
    relatedTabs: [
      { tab: 'admissionsCoursesFinance', labelAr: 'القبول والخطط', labelEn: 'Admissions & Plans' },
      { tab: 'studentPortal', labelAr: 'تسجيل الطالب', labelEn: 'Student Registration' },
    ],
  },
  {
    id: 'ch-attendance',
    number: '04',
    categoryAr: 'الحضور والإنذارات',
    categoryEn: 'Smart Attendance & Alerts',
    titleAr: 'الحضور الذكي بالباركود QR، الأعذار الرقمية وحد الحرمان (25%)',
    titleEn: 'Smart QR Attendance, Digital Excuses & 15%/25% Thresholds',
    audienceAr: 'أستاذ المقرر، الطالب، رئيس القسم',
    audienceEn: 'Instructor, Student, Dept Head',
    summaryAr:
      'يجمع النظام بين مسح QR الدوار والرمز الرقمي المكون من 6 أرقام وتسجيل الأستاذ اليدوي، مع تحويل التأخير اللائحي إلى غياب وإطلاق تنبيهات آلية عند >15% وحرمان تلقائي عند >25%.',
    summaryEn:
      'Combines time-rotating QR / 6-digit self-check-in with manual instructor roll call fallback, configurable late-to-absent conversion, digital excuse petitions, >15% alerts, and >25% exam barring.',
    steps: [
      {
        id: 'att-1',
        titleAr: 'فتح الجلسة وتوليد الرمز المتجدد',
        titleEn: 'Open session & project rotating QR + 6-digit PIN',
        detailAr:
          'يطلق أستاذ المقرر الجلسة ويتجدد الرمز دورياً حسب المؤقت لمنع مشاركة الرموز خارج القاعة، مع الحماية من التكرار وتحديد سقف المحاولات الفاشلة.',
        detailEn:
          'Rotating QR tokens expire rapidly with a live countdown and 6-digit PIN lockout protection against brute-force guessing.',
        targetTab: 'admissionsCoursesFinance',
        targetLabelAr: 'جلسات الحضور',
        targetLabelEn: 'Attendance Console',
      },
      {
        id: 'att-2',
        titleAr: 'رفع الأعذار الرقمية ومراجعتها قبل الاعتماد',
        titleEn: 'Submit & review documented absence excuses',
        detailAr:
          'يرفع الطالب عذراً موثقاً بالصورة أو الملف؛ وبقبول العذر يتحول الغياب إلى غياب بعذر ولا يُحتسب في نسبة الحرمان.',
        detailEn:
          'Students attach digital excuse certificates; approved excuses mark the absence as excused so it does not trigger 25% barring.',
        targetTab: 'studentPortal',
        targetLabelAr: 'تقديم عذر / حضور',
        targetLabelEn: 'Student Attendance',
      },
      {
        id: 'att-3',
        titleAr: 'اعتماد الجلسة (Finalize) وتحديث مؤشرات الخطر',
        titleEn: 'Finalize session to trigger Decree 501 recalculation',
        detailAr:
          'بضغط زر اعتماد الجلسة تُحسب النسب المئوية وترسل إشعارات فورية وبريد إلكتروني عند تجاوز 15%، ويُثبت الحرمان عند تجاوز 25%.',
        detailEn:
          'Finalizing updates absence percentages, sends automatic >15% alert emails/portal notices, and sets barred_25pct above 25%.',
        targetTab: 'warningsEngine',
        targetLabelAr: 'محرك الإنذارات',
        targetLabelEn: 'Warnings Engine',
      },
    ],
    proTipsAr: [
      'عند غلق الجلسة عن طريق الخطأ أو إلغاء المحاضرة استخدم زر إلغاء الجلسة لعدم احتسابها على الطلبة.',
      'تظهر منحنيات الغياب الأسبوعية لكل مقرر في مركز التقارير والإنذارات لتدخل القسم مبكراً قبل بلوغ نسبة 25%.',
    ],
    proTipsEn: [
      'If a lecture is postponed, use Cancel Attendance Session so students are never penalized for an unheld class.',
      'Section attendance trend curves flag approaching 15% and 25% thresholds for proactive department intervention.',
    ],
    relatedTabs: [
      { tab: 'admissionsCoursesFinance', labelAr: 'إدارة الحضور', labelEn: 'Attendance Console' },
      { tab: 'studentPortal', labelAr: 'حضور الطالب', labelEn: 'Student Attendance' },
      { tab: 'warningsEngine', labelAr: 'محرك الإنذارات', labelEn: 'Warnings Engine' },
    ],
  },
  {
    id: 'ch-grading',
    number: '05',
    categoryAr: 'الدرجات والتظلم',
    categoryEn: 'Grading & Appeals',
    titleAr: 'الاعتماد الثلاثي للدرجات (Maker-Checker) والمراجعة الموضوعية',
    titleEn: 'Three-Tier Grade Certification, HTTP 423 Lock & Two-Key Appeals',
    audienceAr: 'الأستاذ، رئيس القسم، العميد، لجنة المراجعة',
    audienceEn: 'Instructor, Dept Head, Dean, Review Committee',
    summaryAr:
      'تخضع كل درجة لسلسلة رقابية من ثلاث مستويات تمنع المصادقة الذاتية وتُقفل نهائياً عبر الكلية؛ ولأي تظلم بعد القفل مسار مستقل بمفتاحين يضمن النزاهة الكاملة.',
    summaryEn:
      'Every course score passes through three non-overlapping approval tiers preventing self-approval, culminating in College Lock (HTTP 423) and Two-Key Objective Review for post-lock appeals.',
    steps: [
      {
        id: 'grd-1',
        titleAr: 'المستوى 1 — الرصد الأولي للأستاذ (أعمال 40 + نهائي 60)',
        titleEn: 'Tier 1 — Instructor coursework (40) & final exam (60) entry',
        detailAr:
          'سجل أعمال الفصل والنشاط البحثي والامتحان النهائي؛ تتحقق المنصة من درجات الأعذار والغياب وتمنع التعديل بعد الإحالة للقسم.',
        detailEn:
          'Enter Midterm, Research Activity, and Final Exam scores (with batch grid mode) and submit the course roster to the Department.',
        targetTab: 'gradeConsole',
        targetLabelAr: 'منصة رصد الدرجات',
        targetLabelEn: 'Grade Console',
      },
      {
        id: 'grd-2',
        titleAr: 'المستوى 2 و 3 — اعتماد القسم ثم قفل الكلية النهائي',
        titleEn: 'Tier 2 & 3 — Dept Head certification then College Dean Lock',
        detailAr:
          'يدقق رئيس القسم الكشف ويحيله إلى عميد الكلية الذي ينفذ القفل النهائي (HTTP 423)، وبعده يتحدّث المعدل التراكمي الرسمي فوراً.',
        detailEn:
          'Department Head approves Tier 2, then College Dean locks Tier 3 (HTTP 423), triggering authoritative GPA computation.',
        targetTab: 'gradeConsole',
        targetLabelAr: 'اعتماد وقفل الكشوف',
        targetLabelEn: 'Approve & Lock',
      },
      {
        id: 'grd-3',
        titleAr: 'المراجعة الموضوعية للدرجات المقفلة (Two-Key Separation)',
        titleEn: 'Post-lock Objective Review (Key-1 + Key-2 separation)',
        detailAr:
          'يفتح العميد أو مدير الدراسات العليا باب التظلم (المفتاح 1)، ثم تقرر لجنة المراجعة الموضوعية (المفتاح 2) الدرجة المعدّلة وتعيد قفلها.',
        detailEn:
          'Dean or Grad Director opens UNDER_OBJECTIVE_REVIEW (Key 1); the temporary Grade Review Committee resolves and re-locks (Key 2).',
        targetTab: 'gradeConsole',
        targetLabelAr: 'إدارة المراجعة',
        targetLabelEn: 'Objective Review',
      },
    ],
    proTipsAr: [
      'حد النجاح للمقرر التخصصي والاستدراكي 65%، غير أن الاستدراكي لا يدخل في المعدل والتخصصي يتطلب استكمال معدل تراكمي ≥ 75% للتخرج.',
      'يمكن طباعة كشف نتائج المقرر الرسمي (A4 + QR) مباشرة من منصة الدرجات.',
    ],
    proTipsEn: [
      'Course passing score is ≥65%; graduation requires an overall cumulative GPA ≥75% (configurable in System Rules).',
      'Issue printable A4 Course Results Rosters with HMAC-QR verification directly from the Grade Console header.',
    ],
    relatedTabs: [
      { tab: 'gradeConsole', labelAr: 'منصة الدرجات', labelEn: 'Grade Console' },
      { tab: 'officialReports', labelAr: 'كشوف النتائج الرسمية', labelEn: 'Official Rosters' },
    ],
  },
  {
    id: 'ch-lifecycle-thesis',
    number: '06',
    categoryAr: 'المسار والأطروحة',
    categoryEn: 'Lifecycle & Thesis',
    titleAr: 'دورة حياة الطالب (16 حالة)، الشامل، الرسالة، والمناقشة',
    titleEn: '16-State Student Lifecycle, PhD Comprehensive Exam, Thesis & Viva',
    audienceAr: 'رئيس القسم، العميد، المشرف، المدير، الوكيل، لجنة المناقشة',
    audienceEn: 'Dept Head, Dean, Supervisor, Director, VP Academic, Defense Panel',
    summaryAr:
      'تحكم آلة حالات صارمة انتقالات الطالب من متقدم إلى خريج أو مفصول أو منسحب، مع بوابة الامتحان الشامل للدكتوراه، متابعة التقارير الدورية، نسبة الاستلال (≤20%)، ولجان المناقشة.',
    summaryEn:
      'A strict 16-state Finite State Machine governs progression from Applicant to Graduated/Dismissed/Withdrawn, enforcing PhD comprehensive gates, advising intervals, ≤20% plagiarism, and clash-free Viva defenses.',
    steps: [
      {
        id: 'lc-1',
        titleAr: 'بوابة الامتحان الشامل للدكتوراه وتسجيل مقترح الرسالة',
        titleEn: 'PhD Comprehensive Gate & Thesis Proposal registration',
        detailAr:
          'يتعذر على طالب الدكتوراه التقدم بمقترح رسالة قبل اجتياز الامتحان الشامل رسمياً؛ وبعده يُسجّل عنوان الأطروحة والمشرف مع التحقق من سقف الإشراف.',
        detailEn:
          'Doctorate students must pass the Comprehensive Exam before registering a thesis title; supervisor assignment checks active workload limits.',
        targetTab: 'lifecycleResearch',
        targetLabelAr: 'المسار والأطروحة',
        targetLabelEn: 'Lifecycle & Research',
      },
      {
        id: 'lc-2',
        titleAr: 'فحص جاهزية المناقشة وتشكيل اللجنة (نموذج 04)',
        titleEn: 'Pre-flight defense readiness check & committee formation',
        detailAr:
          'يعرض النظام عوائق الجاهزية آلياً (المعدل التراكمي، الساعات، الاستلال ≤20%، التوقيع المالي) قبل تمكين جدولة المناقشة وحجز القاعة.',
        detailEn:
          'The defense readiness checklist verifies GPA, earned credits, plagiarism ≤20%, and cleared financial holds prior to Form 04 scheduling.',
        targetTab: 'lifecycleResearch',
        targetLabelAr: 'جاهزية المناقشة',
        targetLabelEn: 'Defense Readiness',
      },
      {
        id: 'lc-3',
        titleAr: 'حكم لجنة المناقشة والقرار السيادي للتخرج',
        titleEn: 'Defense verdict (Form 05) & VP Academic degree conferral',
        detailAr:
          'تثبت لجنة المناقشة الحكم الخماسي وتصدر محضر نموذج (5)، ثم ينفرد وكيل الجامعة بتنفيذ انتقال منح الدرجة العلمية GRADUATED.',
        detailEn:
          'Defense Committee records the verdict and Form 05; VP Academic then executes the sovereign AWARD_DEGREE transition.',
        targetTab: 'lifecycleResearch',
        targetLabelAr: 'منح الدرجة',
        targetLabelEn: 'Award Degree',
      },
    ],
    proTipsAr: [
      'لتجنب تضارب المصالح (HTTP 409) يمنع النظام إدراج المشرف على الرسالة كعضو مصوّت أو رئيس في لجنة مناقشتها.',
      'يمكن في حالة التعديلات الطفيفة أو الجوهرية متابعة مواعيد الاستيفاء وإعادة العرض من شاشة الأطروحة.',
    ],
    proTipsEn: [
      'Conflict-of-interest validation (HTTP 409) prevents the thesis supervisor from serving as chair or voting examiner in that student’s Viva.',
      'Minor (3-month window) and Major (re-defense) revision states track clearance deadlines automatically.',
    ],
    relatedTabs: [
      { tab: 'lifecycleResearch', labelAr: 'المسار والأطروحة', labelEn: 'Lifecycle & Research' },
      { tab: 'departmentGovernance', labelAr: 'إشراف القسم', labelEn: 'Dept Governance' },
    ],
  },
  {
    id: 'ch-faculty-forms',
    number: '07',
    categoryAr: 'الهيئة التدريسية والنماذج',
    categoryEn: 'Faculty & Statutory Forms',
    titleAr: 'معدل الأداء الشامل، نموذج ش.م (303) معدل، والشهائد الموثقة',
    titleEn: 'Composite Faculty Performance Rate, Form SH.M (303) & QR Documents',
    audienceAr: 'رئيس القسم، العميد، المدير، الوكيل، المسجل، الأساتذة',
    audienceEn: 'Dept Head, Dean, Director, VP Academic, Registrar, Faculty',
    summaryAr:
      'يشمل احتساب معدل الأداء المركب لعضو هيئة التدريس عبر 4 أبعاد موثقة، وإدارة الصفة (قار/متعاون/منتدب) والبيانات المصرفية، وإصدار نموذج ش.م (303) معدل لإحالة ساعات التعاون والنماذج 01–11 الموثقة بـ HMAC.',
    summaryEn:
      'Encompasses the 4-dimension Composite Faculty Performance Rate, collaboration/banking metadata, QR-verified Form SH.M (303) for collaborating lecture hours, comprehensive semester assignment forms, and Statutory Forms 01–11.',
    steps: [
      {
        id: 'ff-1',
        titleAr: 'تحديث الرقم الأكاديمي والصفة والبيانات المصرفية',
        titleEn: 'Maintain Academic Code, Capacity & Bank Account fields',
        detailAr:
          'من إدارة هيئة التدريس أو تبويب نماذج التكليف، أدخل الصفة (متعاون/قار)، جهة العمل الأصلية، اسم المصرف والفرع ورقم الحساب (15 رقماً).',
        detailEn:
          'Edit Academic Code, Collaborating/Permanent capacity, original workplace, and Bank Name/Branch/Account directly in Faculty Management or Form 303.',
        targetTab: 'facultyManagement',
        targetLabelAr: 'إدارة هيئة التدريس',
        targetLabelEn: 'Faculty Management',
      },
      {
        id: 'ff-2',
        titleAr: 'حساب معدل الأداء وإصدار نموذج ش.م (303) معدل',
        titleEn: 'Inspect Performance Rate & issue Form SH.M (303)',
        detailAr:
          'تُحسب ساعات المقرر تلقائياً على الخادم (عدد الساعات × عدد المحاضرات) ويُوقّع النموذج برمز QR والطباعة الرسمية بمقاس A4.',
        detailEn:
          'The server automatically validates credit hours × lectures count, stamps serial SHM303-, generates an HMAC-signed QR, and renders crisp A4 print layout.',
        targetTab: 'facultyReports',
        targetLabelAr: 'الأداء ونماذج التكليف',
        targetLabelEn: 'Performance & 303',
      },
      {
        id: 'ff-3',
        titleAr: 'التحقق العام من صحة الوثائق والنماذج (01–11)',
        titleEn: 'Verify issued documents via Serial, Hash, or QR scan',
        detailAr:
          'استخدم الشهائد والوثائق > التحقق العام أو الماسح الضوئي بالكاميرا للتأكد الفوري من توقيع HMAC-SHA256 وحالة الوثيقة (سارية / مسودة / ملغاة).',
        detailEn:
          'Validate any serial number, SHA-256 hash, or live QR camera scan in Official Reports to verify cryptographic authenticity.',
        targetTab: 'officialReports',
        targetLabelAr: 'الشهائد والتحقق',
        targetLabelEn: 'Reports & Verifier',
      },
    ],
    proTipsAr: [
      'معدل الأداء يزن 40% لنسبة النجاح، 20% للانضباط والحضور، 20% لجودة التقارير الإشرافية، و20% للالتزام بنصاب العبء التدريسي.',
      'يمكن فتح نموذج ش.م (303) لأي أستاذ مباشرة عبر زر (نموذج 303) في جدول إدارة هيئة التدريس.',
    ],
    proTipsEn: [
      'Composite Performance Rate weights Pass Rate (40%), Attendance Compliance (20%), Supervision Compliance (20%), and Load Balance (20%).',
      'Jump straight to a faculty member’s Form 303 workspace using the quick Form 303 action inside Faculty Management.',
    ],
    relatedTabs: [
      { tab: 'facultyReports', labelAr: 'الأداء ونماذج التكليف', labelEn: 'Performance & 303' },
      { tab: 'facultyManagement', labelAr: 'إدارة هيئة التدريس', labelEn: 'Faculty Directory' },
      { tab: 'officialReports', labelAr: 'الوثائق الرسمية و QR', labelEn: 'Official Documents' },
    ],
  },
  {
    id: 'ch-finance-admin',
    number: '08',
    categoryAr: 'المالية والأرشفة والإدارة',
    categoryEn: 'Finance, Archive & System Admin',
    titleAr: 'الرسوم، الأرشيف الدائم، جودة الاعتماد، وترحيل البيانات',
    titleEn: 'Financial Clearance, SHA-256 Archive, QA Accreditation & System Admin',
    audienceAr: 'المالية، المسجل، مراقب الجودة، مدير النظام',
    audienceEn: 'Finance, Registrar, QA Officer, System Admin',
    summaryAr:
      'يغطي إدارة الإيصالات والحجز المالي وإعادة الإصدار، الأرشفة الدائمة للخريجين، شواهد ومعايير NCQAAA في مركز الجودة، وضبط قواعد اللائحة الـ 20 وترحيل بيانات السجل القديم.',
    summaryEn:
      'Covers tuition ledgers and reissue payments, immutable graduate archive sealing, NCQAAA accreditation evidence & surveys, 20 dynamic system rules, SMTP relay setup, and legacy CSV/XLSX data migration.',
    steps: [
      {
        id: 'fa-1',
        titleAr: 'إجراءات إعادة الإصدار: رسوم المالية ثم إصدار المسجل',
        titleEn: 'Two-step Document Reissue: Finance Receipt then Registrar Print',
        detailAr:
          'يقوم المراقب المالي بتقدير وتحصيل رسم إعادة الإصدار أولاً؛ وبمجرد اعتماد الإيصال يصدر المسجل النسخة البديلة برمز QR جديد.',
        detailEn:
          'Finance assesses and collects the reissue fee first; once paid, Registrar issues the replacement document with a fresh QR hash.',
        targetTab: 'officialReports',
        targetLabelAr: 'إعادة الإصدار',
        targetLabelEn: 'Document Reissue',
      },
      {
        id: 'fa-2',
        titleAr: 'توثيق شواهد الجودة ونشر استبيانات أصحاب المصلحة',
        titleEn: 'Author QA Evidence & launch stakeholder surveys',
        detailAr:
          'يدير مراقب الجودة ملفات الأدلة وفق معايير STD-1..STD-8 ويصدر تقارير الاعتماد دون أي تداخل مع سجلات الطلبة أو الدرجات.',
        detailEn:
          'QA Officer maps compliance evidence to NCQAAA standards, publishes anonymous surveys, and prints institutional QA reports.',
        targetTab: 'qaCenter',
        targetLabelAr: 'ضمان الجودة',
        targetLabelEn: 'QA Center',
      },
      {
        id: 'fa-3',
        titleAr: 'إعدادات النظام، الترحيل من المنظومات السابقة، والنسخ الاحتياطي',
        titleEn: 'Configure 20 Rules, Migrate Legacy Data & Manage Backups',
        detailAr:
          'يتيح مركز ترحيل البيانات فحص ملفات Refaq CSV/XLSX/JSON ومطابقة الأعمدة مع تتبع دقيق لكل سجل، إلى جانب النسخ الاحتياطي ومراقبة صندوق البريد.',
        detailEn:
          'Use Data Migration Console for custom column mapping with per-record audit trails, SMTP relay configuration, and SQLite backup downloads.',
        targetTab: 'systemAdmin',
        targetLabelAr: 'إدارة النظام',
        targetLabelEn: 'System Admin',
      },
    ],
    proTipsAr: [
      'عند استخدام محرك استيراد بيانات الرفاق (14 عموداً بفاصلة منقوطة)، يتعرف النظام تلقائياً على الصيغة ويوثق السجلات مع فحص التكرار.',
      'يمكن لمراقب الجودة ومدير النظام التحقق من سلامة الصلاحيات في أي وقت بتشغيل اختبارات المطابقة العشرة الحية.',
    ],
    proTipsEn: [
      'The Legacy Refaq Importer auto-detects the 14-column semicolon CSV schema and provisions verifiable archive hashes safely.',
      'Run the 10 live Separation of Powers tests in Governance & Audit after updating academic rules or custom role permissions.',
    ],
    relatedTabs: [
      { tab: 'graduateArchive', labelAr: 'أرشيف المتخرجين', labelEn: 'Graduate Archive' },
      { tab: 'qaCenter', labelAr: 'ضمان الجودة', labelEn: 'QA Center' },
      { tab: 'governanceAudit', labelAr: 'الحوكمة والتدقيق', labelEn: 'Governance & Audit' },
      { tab: 'systemAdmin', labelAr: 'إدارة النظام', labelEn: 'System Admin' },
    ],
  },
];

export const DECREE_501_QUICK_REFS: DecreeRuleQuickRef[] = [
  {
    id: 'r-pass',
    topicAr: 'الحد الأدنى للنجاح بالمقرر',
    topicEn: 'Minimum Course Pass Score',
    thresholdValue: '65%',
    ruleSummaryAr: 'تطبيق لائحي للمقررات التخصصية والاستدراكية (الأعمال 40 + النهائي 60).',
    ruleSummaryEn: 'Statutory passing threshold for core and remedial courses (40 coursework + 60 final).',
  },
  {
    id: 'r-gpa',
    topicAr: 'المعدل التراكمي للتخرج',
    topicEn: 'Minimum Graduation GPA',
    thresholdValue: '75.00%',
    ruleSummaryAr: 'يشترط استكمال معدل تراكمي ≥ 75% لترشيح الطالب لنيل الدرجة العلمية.',
    ruleSummaryEn: 'Minimum cumulative GPA required before degree conferral eligibility (AWARD_DEGREE).',
  },
  {
    id: 'r-retake',
    topicAr: 'سقف إعادة المقررات للتحسين',
    topicEn: 'GPA-Improvement Retake Cap',
    thresholdValue: '9 Credits · <75%',
    ruleSummaryAr: 'يُسمح بإعادة المقرر الناجح (<75%) بحد أقصى 9 وحدات معتمدة طوال البرنامج.',
    ruleSummaryEn: 'Prior passed courses below 75% may be retaken up to a lifetime ceiling of 9 credit hours.',
  },
  {
    id: 'r-transfer',
    topicAr: 'شرط معادلة المقررات المحولة',
    topicEn: 'External Credit Transfer Floor',
    thresholdValue: '≥ 70%',
    ruleSummaryAr: 'لا تُعادل أي مادة من جامعة أخرى بأقل من 70% ولا تدخل في احتساب المعدل التراكمي.',
    ruleSummaryEn: 'Transfer courses require ≥70% and count toward earned credits with zero GPA impact.',
  },
  {
    id: 'r-absence-warn',
    topicAr: 'إنذار الغياب المبكر',
    topicEn: 'Early Absence Alert Threshold',
    thresholdValue: '> 15%',
    ruleSummaryAr: 'يُصدر النظام تنبيهاً فورياً في البوابة والبريد الإلكتروني فور تخطي 15% غياب غير مبرر.',
    ruleSummaryEn: 'Triggers immediate in-app and email absence warning alerts once unexcused absence exceeds 15%.',
  },
  {
    id: 'r-absence-bar',
    topicAr: 'حرمان الامتحان النهائي',
    topicEn: 'Statutory Exam Barring (DN)',
    thresholdValue: '> 25%',
    ruleSummaryAr: 'يُحرم الطالب من النهائي (barred_25pct) وتُثبت درجة الامتحان النهائي على صفر تلقائياً.',
    ruleSummaryEn: 'Bars the student from the final exam and locks final exam score to 0 (DN).',
  },
  {
    id: 'r-plagiarism',
    topicAr: 'السقف الأقصى للاستلال العلمي',
    topicEn: 'Maximum Plagiarism Ceiling',
    thresholdValue: '≤ 20%',
    ruleSummaryAr: 'لا تُحال الرسالة إلى تشكيل لجنة المناقشة إذا تجاوزت نسبة الاقتباس 20%.',
    ruleSummaryEn: 'Theses exceeding 20% similarity cannot advance to Defense Committee scheduling.',
  },
  {
    id: 'r-reports',
    topicAr: 'قاعدة التقارير الدورية للبحث',
    topicEn: 'Consecutive Unsatisfactory Reports',
    thresholdValue: '3 Reports',
    ruleSummaryAr: 'ثلاثة تقارير غير مرضية متتالية تُفعّل استحقاق الفصل الأكاديمي وفق اللائحة.',
    ruleSummaryEn: 'Three consecutive unsatisfactory periodic reports trigger dismissal review eligibility.',
  },
  {
    id: 'r-http-403',
    topicAr: 'رفض الصلاحية / فصل المهام (HTTP 403)',
    topicEn: 'RBAC / Scope / SoD Block (HTTP 403)',
    thresholdValue: '403 Forbidden',
    ruleSummaryAr: 'يعني أن الإجراء خارج دورك الوظيفي أو خارج نطاق كليتك/قسمك، أو انتهت مدة اللجنة المؤقتة، أو محاولة مصادقة ذاتية.',
    ruleSummaryEn: 'Action is outside your role/department/college scope, temporary appointment expired, or violates Maker-Checker anti-self-approval.',
  },
  {
    id: 'r-http-409',
    topicAr: 'تضارب / عائق إجرائي (HTTP 409)',
    topicEn: 'Conflict / Gate Guard (HTTP 409)',
    thresholdValue: '409 Conflict',
    ruleSummaryAr: 'تعارض قاعة أو أستاذ أو عضو لجنة مناقشة، أو تضارب مصالح (إشراف وتحكيم)، أو رسوم إعادة إصدار غير مسددة.',
    ruleSummaryEn: 'Triggered by room/committee time conflict, supervisor defense COI, or missing prerequisite/payment step.',
  },
  {
    id: 'r-http-423',
    topicAr: 'سجل مقفل قانونياً (HTTP 423)',
    topicEn: 'Statutorily Locked Record (HTTP 423)',
    thresholdValue: '423 Locked',
    ruleSummaryAr: 'سجل مقفل من الكلية أو طالب متخرج/مفصول نهائياً؛ لا يقبل التعديل المباشر ويتطلب مسار المراجعة الموضوعية الرسمي.',
    ruleSummaryEn: 'Applied to college-locked grades and terminal student files (Graduated/Dismissed); immutable against direct edits.',
  },
];

export const HELP_TIPS: HelpTipEntry[] = [
  {
    id: 'tip-finalize-att',
    category: 'workflow',
    titleAr: 'اعتمد جلسات الحضور بعد المحاضرة مباشرة',
    titleEn: 'Always Finalize Attendance Sessions After Class',
    bodyAr:
      'رصد الأسماء أو جمع مسحات QR داخل الجلسة لا يحدّث نسب الغياب التراكمية إلا بعد الضغط على زر "اعتماد وإغلاق الجلسة" (Finalize)؛ عندها فقط تُفعّل تنبيهات 15% وحواجز 25%.',
    bodyEn:
      'Collecting QR/6-digit scans saves session attendance, but Decree 501 percentages, >15% alerts, and >25% barring only recalculate once you click Finalize Session.',
    targetTab: 'admissionsCoursesFinance',
    targetLabelAr: 'الحضور الذكي',
    targetLabelEn: 'Smart Attendance',
  },
  {
    id: 'tip-form-303',
    category: 'documents',
    titleAr: 'ربط البيانات المصرفية والأكاديمية بنموذج ش.م (303) معدل',
    titleEn: 'Keep Collaboration & Bank Details Synced for Form SH.M (303)',
    bodyAr:
      'عند إدخال الرقم الأكاديمي والصفة (متعاون) واسم المصرف والفرع ورقم الحساب ذي الـ 15 رقماً في ملف عضو هيئة التدريس أو داخل النموذج مع تفعيل خيار المزامنة، تُملأ حقول النموذج 303 تلقائياً في الفصول القادمة.',
    bodyEn:
      'Store Academic Code, Collaborating status, Original Workplace, and 15-digit Bank Account in Faculty Management (or toggle sync in Form 303) so future semester forms pre-populate instantly.',
    targetTab: 'facultyReports',
    targetLabelAr: 'نماذج التكليف 303',
    targetLabelEn: 'Form SH.M (303)',
  },
  {
    id: 'tip-maker-checker',
    category: 'decree501',
    titleAr: 'فهم قاعدة المنشئ والمعتمد (Maker-Checker) في الدرجات',
    titleEn: 'Respect Three-Tier Maker-Checker Separation',
    bodyAr:
      'إذا كنت تحمل دورين (أستاذ ورئيس قسم مثلاً)، لن يسمح لك النظام باعتماد درجة أنت من رصدتها في المستوى الأول. يسجل أستاذ المقرر ثم يدقق منسق/رئيس القسم ثم يقفل العميد.',
    bodyEn:
      'Even with dual roles, the same user ID cannot enter Tier-1 grades and also approve Tier-2 or lock Tier-3. Another authorized checker must sign the next tier.',
    targetTab: 'gradeConsole',
    targetLabelAr: 'منصة الدرجات',
    targetLabelEn: 'Grade Console',
  },
  {
    id: 'tip-batch-reports',
    category: 'documents',
    titleAr: 'الإصدار المجمع وطباعة A4 بنقرة واحدة',
    titleEn: 'Batch Student Profiles & A4 Section Control',
    bodyAr:
      'من السجل العام حدد مجموعة طلبة لإصدار ملفات مجمّعة برقم تسلسلي BAT- وتوقيع HMAC واحد؛ وفي نافذة معاينة الطباعة يمكنك تخصيص الأقسام المطبوعة قبل الحفظ كملف PDF.',
    bodyEn:
      'Select multiple students in Overview to generate a BAT- batch bundle with cryptographic verification, and toggle optional print sections inside the A4 Print Preview modal.',
    targetTab: 'overview',
    targetLabelAr: 'السجل العام',
    targetLabelEn: 'Student Registry',
  },
  {
    id: 'tip-saved-views',
    category: 'workflow',
    titleAr: 'احفظ عوامل التصفية المتكررة كعروض محفوظة',
    titleEn: 'Save Frequent Registry Filters as Quick Views',
    bodyAr:
      'في السجل العام، بعد تصفية القسم والحالة والبحث، اضغط "حفظ العرض" للوصول إليه مستقبلاً بنقرة واحدة في حسابك الشخصي دون التأثير على زملائك.',
    bodyEn:
      'After filtering the Overview directory by department, status, or search text, save the view privately to jump back in one click next session.',
    targetTab: 'overview',
    targetLabelAr: 'السجل العام',
    targetLabelEn: 'Student Registry',
  },
  {
    id: 'tip-mfa-recovery',
    category: 'security',
    titleAr: 'احفظ رموز الاسترداد الاحتياطية عند تفعيل MFA',
    titleEn: 'Store MFA Recovery Codes Before Switching Devices',
    bodyAr:
      'عند تفعيل المصادقة الثنائية TOTP ينشئ النظام رموز استرداد أحادية الاستخدام؛ احتفظ بها في مكان آمن لتفادي انقطاع الدخول للأدوار السيادية عند فقدان الهاتف.',
    bodyEn:
      'Save your single-use MFA recovery codes securely when activating TOTP so privileged accounts never get locked out if an authenticator device is replaced.',
    targetTab: 'mfaSecurity',
    targetLabelAr: 'إعدادات MFA',
    targetLabelEn: 'MFA Security',
  },
  {
    id: 'tip-reissue-flow',
    category: 'documents',
    titleAr: 'إعادة إصدار الشهائد التالفة أو المفقودة',
    titleEn: 'Two-Department Flow for Document Re-Issuance',
    bodyAr:
      'يبدأ الإجراء بتقييم وسداد الرسم المالي عند المراقب المالي؛ وبمجرد تسجيل الإيصال يتمكن المسجل العام من إصدار النسخة الجديدة في تبويب إعادة الإصدار.',
    bodyEn:
      'Document re-issuance requires Finance to assess and post the payment receipt first; once paid, Registrar can immediately generate the replacement QR certificate.',
    targetTab: 'officialReports',
    targetLabelAr: 'الشهائد والوثائق',
    targetLabelEn: 'Official Reports',
  },
  {
    id: 'tip-course-groups-shared',
    category: 'workflow',
    titleAr: 'ترميز الشعب وتقاسم التقييم في المقررات الطبية والميدانية',
    titleEn: 'Group Codes & Shared Assessment in Medical & Field Training Courses',
    bodyAr:
      'عند جدولة مقرر ذي مجموعات متعددة، احرص على إدخال رمز المجموعة (Section/Group Code) لتمييز كل شعبة وأستاذها. وفي التخصصات الطبية والتدريب الميداني التي يشارك فيها أكثر من أستاذ للمجموعة الواحدة، يجب تثبيت حصص التقييم ورصد الدرجات بنسب مئوية معتمدة من رئيس القسم أو منسق البرنامج.',
    bodyEn:
      'Include explicit section/group codes whenever a course runs multiple groups so each group’s schedule, attendance, and assigned instructor stay unambiguous. For Medical and Field Training courses co-taught by multiple instructors in one group, establish each instructor’s exact assessment/grading percentage share prior to evaluation.',
    targetTab: 'admissionsCoursesFinance',
    targetLabelAr: 'الجدول والمقررات',
    targetLabelEn: 'Course Schedules',
  },
  {
    id: 'tip-keyboard-help',
    category: 'workflow',
    titleAr: 'اختصار (?) السريع والبحث الفوري في القوائم',
    titleEn: 'Use the (?) Shortcut & Keyboard-Searchable Dropdowns',
    bodyAr:
      'اضغط (?) في أي وقت لفتح المساعدة السياقية للشاشة الحالية، واستخدم قوائم الاختيار القابلة للبحث لتصفية الأساتذة والطلبة والمقررات برقم القيد أو الاسم فوراً.',
    bodyEn:
      'Press (?) outside input fields to pull up page-specific tips anytime, and type directly inside searchable dropdowns to locate students, courses, or faculty fast.',
  },
];

export const HELP_FAQS: FaqEntry[] = [
  {
    id: 'faq-masked',
    category: 'access',
    questionAr: 'لماذا تظهر قيم المعدل التراكمي والدرجات كـ MASKED_FINANCIAL_HOLD؟',
    questionEn: 'Why do GPA and scores display MASKED_FINANCIAL_HOLD?',
    answerAr:
      'يعني هذا الوسم أن حساب الطالب عليه حجز مالي فعّال (Financial Hold) مفروض من المراقب المالي؛ البيانات محفوظة بدقة ولا تُحذف، وتظهر وتُتاح للطباعة الرسمية فور تسجيل السداد ورفع الحجز المالي من القسم المالي.',
    answerEn:
      'This indicates an active Financial Hold set by Finance. Actual grades remain intact in the database and immediately unmask once Finance posts settlement and clears the hold.',
    relatedTab: 'admissionsCoursesFinance',
    relatedLabelAr: 'التبويب المالي',
    relatedLabelEn: 'Finance Tab',
  },
  {
    id: 'faq-self-approve',
    category: 'grading',
    questionAr: 'لماذا يرفض النظام اعتمادي لدرجة مقرر قمت بإدخالها برغم امتلاكي صلاحية رئيس القسم؟',
    questionEn: 'Why does Tier-2 approval return 403 on grades I entered myself?',
    answerAr:
      'يطبّق النظام ضابط الفصل بين المنشئ والمعتمد (Maker-Checker SoD) بشكل صارم: يمنع نفس المستخدم (User ID) من اعتماد أو قفل درجة قام بإدخالها في المستوى الأول؛ يجب أن يعتمدها مفوّض آخر في القسم أو الكلية.',
    answerEn:
      'Strict Maker-Checker Separation of Duties prevents the same User ID from both entering Tier-1 scores and approving Tier-2 or locking Tier-3. Another authorized checker must certify the next tier.',
    relatedTab: 'gradeConsole',
    relatedLabelAr: 'اعتماد الدرجات',
    relatedLabelEn: 'Grade Console',
  },
  {
    id: 'faq-locked-423',
    category: 'grading',
    questionAr: 'كيف نصحح درجة بعد أن تم قفلها من عميد الكلية (HTTP 423)؟',
    questionEn: 'How can a score be amended after College Lock (HTTP 423)?',
    answerAr:
      'الدرجات المقفلة بالكلية محمية ولا تقبل أي تعديل مباشر. يتعين على العميد أو مدير الدراسات العليا فتح باب المراجعة الموضوعية (المفتاح 1)، وبعدها تدخل لجنة المراجعة الموضوعية المستقلة (المفتاح 2) لإثبات التقرير والدرجة المصححة وإعادة القفل.',
    answerEn:
      'College-locked scores are statutorily immutable. Either College Dean or Grad Director must open Objective Review (Key-1), allowing the temporary Grade Review Committee (Key-2) to commit the adjusted score and re-lock.',
    relatedTab: 'gradeConsole',
    relatedLabelAr: 'المراجعة الموضوعية',
    relatedLabelEn: 'Objective Review',
  },
  {
    id: 'faq-barred-25',
    category: 'attendance',
    questionAr: 'تجاوز الطالب نسبة 25% غياب لكنه قدم عذراً طبياً متأخراً، كيف تُعالج حالته؟',
    questionEn: 'A student crossed 25% absence and uploaded a medical certificate—what happens?',
    answerAr:
      'بمجرد مراجعة وقبول العذر الرقمي من أستاذ المقرر أو رئيس القسم من داخل جلسة الحضور أو منصة الدرجات، يعيد النظام حساب نسبة الغياب غير المبرر تلقائياً؛ وإذا هبطت إلى ≤25% يُرفع قيد الحرمان فوراً.',
    answerEn:
      'Once the Instructor or Dept Head approves the digital excuse certificate in Attendance or Grade Console, Decree 501 percentages recalculate automatically and clear the 25% barring flag if unexcused absence drops ≤25%.',
    relatedTab: 'admissionsCoursesFinance',
    relatedLabelAr: 'الحضور والأعذار',
    relatedLabelEn: 'Attendance & Excuses',
  },
  {
    id: 'faq-phd-gate',
    category: 'thesis',
    questionAr: 'لماذا لا أستطيع نقل طالب الدكتوراه مباشرة إلى مرحلة مقترح الرسالة؟',
    questionEn: 'Why is advancing a PhD student straight to Thesis Proposal blocked?',
    answerAr:
      'يشترط القرار رقم (501) اجتياز طلبة مسار الدكتوراه لبوابة الامتحان الشامل أولاً (COMPREHENSIVE_EXAM_PENDING ← سجل اجتياز الشامل) قبل السماح بالانتقال إلى تسجيل مقترح الرسالة والمشرف.',
    answerEn:
      'Decree 501 mandates that Doctorate candidates pass the Comprehensive Exam gate first before transitioning to Thesis Proposal registration.',
    relatedTab: 'lifecycleResearch',
    relatedLabelAr: 'المسار والأطروحة',
    relatedLabelEn: 'Lifecycle & Research',
  },
  {
    id: 'faq-verify-doc',
    category: 'documents',
    questionAr: 'كيف تتحقق الجهات الخارجية من صحة شهادة التخرج أو نموذج ش.م (303)؟',
    questionEn: 'How do external verifiers validate a graduation certificate or Form SH.M (303)?',
    answerAr:
      'كل وثيقة رسمية أو نموذج تكليف صادر يحمل رمز QR مرتبطاً بتجزئة SHA-256 وتوقيعاً مشفراً HMAC-SHA256. يمكن مسح الرمز بالكاميرا أو إدخال الرقم المتسلسل في شاشة التحقق العام (المتاحة حتى قبل تسجيل الدخول) لتأكيد صلاحيتها.',
    answerEn:
      'Every issued certificate, transcript, or Form SH.M (303) embeds an HMAC-SHA256 signed QR code and serial number. Scan it or enter the serial/hash in the Public Document Verifier (even on the login screen) to confirm live validity.',
    relatedTab: 'officialReports',
    relatedLabelAr: 'التحقق من الوثائق',
    relatedLabelEn: 'Document Verifier',
  },
  {
    id: 'faq-expired-committee',
    category: 'access',
    questionAr: 'يظهر للممتحن أو عضو اللجنة رسالة "انتهت صلاحية عضوية اللجنة المؤقتة (403)"، ما الحل؟',
    questionEn: 'Why does a committee member see "Temporary committee appointment expired (403)"?',
    answerAr:
      'أدوار لجان المناقشة ولجان المراجعة الموضوعية مربوطة بتاريخ انتهاء صلاحية (expiresAt) لأغراض الأمان والحوكمة. إذا امتد عمل اللجنة رسمياً، يقوم مدير النظام بتمديد تاريخ الانتهاء أو تبديل المستخدم لدور آخر سارٍ في حسابه.',
    answerEn:
      'Defense and Grade Review Committee roles carry strict expiresAt timestamps. If the committee mandate is extended, System Admin updates the user’s role expiration date, or the user switches to another active role.',
    relatedTab: 'systemAdmin',
    relatedLabelAr: 'إدارة الأدوار',
    relatedLabelEn: 'Role Management',
  },
];

export const PAGE_CONTEXT_HELP: Record<HelpWorkspaceTarget, PageContextHelpSpec> = {
  overview: {
    titleAr: 'السجل العام لطلبة الدراسات العليا',
    titleEn: 'Graduate Students Registry',
    summaryAr: 'نظرة شاملة على المقيدين ومؤشرات القرار 501 والبحث والتصفية والطباعة المجمعة.',
    summaryEn: 'Master registry for monitoring enrollment states, saved filters, demographics, and batch reporting.',
    manualChapterId: 'ch-getting-started',
    quickStepsAr: [
      'استخدم البحث والتصفية حسب الكلية والقسم والحالة ثم احفظ التصفية في العروض المحفوظة.',
      'حدد عدة طلبة لإصدار حزمة ملفات مجمعة (BAT-) موثقة بـ QR أو تصدير CSV.',
      'اضغط "فتح الملف" للانتقال مباشرة إلى بوابة الطالب المحدد.',
    ],
    quickStepsEn: [
      'Filter by college, department, state, or search text and save frequent views privately.',
      'Select multiple students to issue BAT- verified bundles or export clean CSV tables.',
      'Click Open File on any row to open that student’s detailed portal.',
    ],
    tipsAr: [
      'لوحة القيادة أعلى السجل تعرض مهامك المعلقة حسب دورك النشط حالياً.',
      'علامة الحجز المالي تظهر بلون مميز ولا تخفي اسم الطالب في السجل العام بل تحجب درجاته فقط.',
    ],
    tipsEn: [
      'The top Command Center adapts automatically to show actionable queues for your active role.',
      'Sort columns by registration number, GPA, or credits to spot borderline graduation candidates.',
    ],
  },
  noticeBoard: {
    titleAr: 'لوحة الإعلانات والتعاميم الرسمية',
    titleEn: 'Institutional Notice Board & Circulars',
    summaryAr: 'استعراض التعميمات الجامعية والكلية والقسمية وتأكيد الاطلاع على القرارات الإلزامية.',
    summaryEn: 'Scoped circulars across university, college, and department levels with acknowledgement tracking.',
    manualChapterId: 'ch-getting-started',
    quickStepsAr: [
      'تصفح التعميمات المثبتة وغير المقروءة أولاً؛ والرقم باللون الأخضر في القائمة الجانبية يوضح غير المؤكد.',
      'اضغط زر تأكيد القراءة/الاطلاع لتوثيق استلامك في سجل التعميم.',
    ],
    quickStepsEn: [
      'Review pinned and unread announcements first; sidebar count tracks pending notices.',
      'Click Acknowledge on mandatory circulars to log compliance.',
    ],
    tipsAr: [
      'التعاميم المنشورة على نطاق قسم أو كلية تظهر فقط للمنتسبين لذلك النطاق.',
    ],
    tipsEn: [
      'Department and College circulars remain strictly isolated to members within that administrative scope.',
    ],
  },
  departmentGovernance: {
    titleAr: 'لوحة حوكمة القسم العلمي',
    titleEn: 'Department Governance Dashboard',
    summaryAr: 'إدارة طلبة القسم، أنصبة الإشراف للأساتذة، الجدول الدراسي، وإحالات المناقشة.',
    summaryEn: 'Departmental oversight for student milestones, supervisor caps, timetables, and defense routing.',
    manualChapterId: 'ch-lifecycle-thesis',
    quickStepsAr: [
      'راقب أنصبة الإشراف لكل أستاذ قبل ترشيح مشرف جديد لرسالة.',
      'افتح ملف الطالب أو مساره مباشرة لتنفيذ الإحالة العلمية أو متابعة التقارير الدورية.',
    ],
    quickStepsEn: [
      'Verify faculty supervision workload before nominating an advisor for a new thesis.',
      'Jump straight into Student Profile or Lifecycle Actions from any department row.',
    ],
    tipsAr: [
      'منسق/رئيس القسم يدير هنا شؤون قسمه فقط؛ ويظل الاعتماد النهائي على نطاق الكلية للعميد.',
    ],
    tipsEn: [
      'Data is automatically filtered to your assigned department under horizontal scope isolation.',
    ],
  },
  admissionsCoursesFinance: {
    titleAr: 'العمليات: القبول، الخطط، المقررات، المعادلة، الحضور والمالية',
    titleEn: 'Operations: Admissions, Plans, Courses, Attendance & Finance',
    summaryAr: 'مركز العمليات التشغيلية اليومية موزع عبر تبويبات متخصصة وفق صلاحية دورك.',
    summaryEn: 'Central operational hub spanning admissions intake, curriculum, smart attendance, and tuition finance.',
    manualChapterId: 'ch-admissions-plans',
    quickStepsAr: [
      'تأكد من اختيار التبويب الفرعي الصحيح (القبول / الخطط / المقررات / المعادلة / الحضور / المالية).',
      'في الحضور الذكي: افتح الجلسة، اعرض رمز QR للطلبة، ثم اضغط Finalize لحساب الغياب.',
      'في المالية: تأكد من تسجيل الإيصال قبل رفع الحجز المالي.',
    ],
    quickStepsEn: [
      'Select the specific operational sub-tab authorized for your role.',
      'In Smart Attendance: launch rotating QR/PIN, monitor live check-ins, and click Finalize to sync Decree 501.',
      'In Finance: post tuition receipts before clearing a student’s Financial Hold.',
    ],
    tipsAr: [
      'التأثيرات التشغيلية تحترم النوافذ المفتوحة في التقويم الأكاديمي تلقائياً.',
      'معادلة أي مقرر منقول تشترط حصول الطالب فيه على 70% فأعلى.',
    ],
    tipsEn: [
      'Admissions and Add/Drop actions honor active milestone dates set in Academic Calendar.',
      'Transfer equivalency rejects external course grades under 70%.',
    ],
  },
  academicCalendar: {
    titleAr: 'التقويم الأكاديمي وجدولة القاعات',
    titleEn: 'Academic Calendar & Room Scheduler',
    summaryAr: 'ضبط الفصول الدراسية والنوافذ الزمنية الأربع وحجز قاعات الامتحانات والمناقشات.',
    summaryEn: 'Term lifecycle dates, 4 operational windows, decree deadline overrides, and clash-free campus rooms.',
    manualChapterId: 'ch-calendar-rooms',
    quickStepsAr: [
      'تحقق من تواريخ فتح وإغلاق نوافذ القبول، التسجيل، الرصد، والمناقشات للفصل النشط.',
      'استخدم تبويب القاعات والجدولة لفحص التعارض قبل تحديد موعد مناقشة أو امتحان.',
    ],
    quickStepsEn: [
      'Inspect open/close dates for Admissions, Add/Drop, Grading, and Defense windows.',
      'Check Campus Rooms & Scheduler before locking in Viva or exam room bookings.',
    ],
    tipsAr: [
      'في حالات الاستثناء الإداري يمكن تسجيل قرار تمديد برقم قرار رسمي يفتح النافذة مؤقتاً.',
    ],
    tipsEn: [
      'Director/Admin can record a decree-referenced window override when extending a statutory deadline.',
    ],
  },
  studentPortal: {
    titleAr: 'بوابة وملف الطالب التفصيلي',
    titleEn: 'Graduate Student Portal & File',
    summaryAr: 'متابعة المقررات الاستدراكية والتخصصية، المعدل، الحضور بالرمز السداسي، الإشراف، والطلبات.',
    summaryEn: 'Individual academic dossier covering core/remedial courses, self-registration, check-in, advising, and requests.',
    manualChapterId: 'ch-getting-started',
    quickStepsAr: [
      'تنقل بين تبويبات: المسيرة، الأكاديميا والتسجيل، الحضور والأعذار، الطلبات، وصندوق التنبيهات.',
      'استخدم بطاقة QR الشخصية (STUQR1) للتحقق اللحظي من القيد.',
    ],
    quickStepsEn: [
      'Switch between Lifecycle, Academics, Attendance, E-Requests, and Inbox tabs.',
      'Generate your signed STUQR1 credential from the header button for instant external checks.',
    ],
    tipsAr: [
      'يُحسب المعدل التراكمي برمجياً على الخادم من آخر المحاولات المعتمدة للمقررات التخصصية ولا يقبل التعديل اليدوي.',
    ],
    tipsEn: [
      'Cumulative GPA is automatically computed server-side from latest official core course attempts and protected against manual tampering.',
    ],
  },
  facultyPortal: {
    titleAr: 'بوابة عضو هيئة التدريس',
    titleEn: 'Faculty Portal',
    summaryAr: 'لوحة موحدة لعضو هيئة التدريس لاستعراض مقرراته المسندة وجدوله الأسبوعي، ورصد الدرجات، وإدارة الحضور الذكي مباشرة.',
    summaryEn: 'Unified instructor dashboard to view assigned courses and timetable, input and submit Tier-1 grades, and run smart QR attendance sessions.',
    manualChapterId: 'ch-grading',
    quickStepsAr: [
      'راجع جدول المقررات المسندة لمعرفة الشعب، المواعيد، عدد الطلبة، الدرجات المسودة، والأعذار المعلقة.',
      'اضغط "رصد الدرجات" بجانب أي مقرر للانتقال المباشر إلى إدخال الدرجات الفردي أو الجماعي وإحالتها للقسم.',
      'اضغط "إدارة الحضور" لإطلاق جلسة QR/رمز سداسي، مسح بطاقات الطلبة، البت في الأعذار، واعتماد الجلسة.',
      'افتح تبويب "السجل الأكاديمي للطلبة" لمراجعة الدرجات السابقة وتطور المعدل التراكمي للطلبة قبل التقييم.',
    ],
    quickStepsEn: [
      'Review your Assigned Teaching Roster for sections, lecture slots, draft grade counts, and pending excuses.',
      'Click "Input Grades" on any course to open batch/individual grade entry pre-filtered to that course.',
      'Click "Manage Attendance" to launch rotating QR sessions, scan badges, triage excuses, and finalize Decree 501 totals.',
      'Open "Academic History" to review a student’s prior grades and term-by-term cumulative GPA progression for grading context.',
    ],
    tipsAr: [
      'يُحصر النطاق تلقائياً على المقررات المسندة إليك، مع إتاحة التبديل بين مقررات القسم لقيادات الأقسام والكليات.',
    ],
    tipsEn: [
      'Automatically scoped to your assigned courses, with a scope switcher available for department/college leaders.',
    ],
  },
  gradeConsole: {
    titleAr: 'منصة رصد واعتماد الدرجات',
    titleEn: 'Three-Tier Grade Certification Console',
    summaryAr: 'إدخال الدرجات (المستوى 1)، اعتماد القسم (2)، قفل الكلية 423 (3)، والتظلم الموضوعي.',
    summaryEn: 'Batch score entry, Department certification, College HTTP 423 lock, and Two-Key appeals.',
    manualChapterId: 'ch-grading',
    quickStepsAr: [
      'اختر المقرر أو رشّح الحالة المطلوبة (مسودة / محال للقسم / معتمد بالقسم / مقفل).',
      'استخدم الإدخال الجماعي لتعبئة الدرجات دفعة واحدة ثم إحالة الكشف للمستوى التالي.',
      'لإصدار كشف النتائج الرسمي (A4 + QR) اختر المقرر واضغط زر الكشف في الأعلى.',
    ],
    quickStepsEn: [
      'Select a course and filter by approval tier (Draft, Submitted, Dept Approved, Locked, Review).',
      'Use Batch Score Entry to edit rosters rapidly, then advance the roster to the next authority.',
      'Generate printable A4 Course Rosters with QR verification right from the console toolbar.',
    ],
    tipsAr: [
      'المحرومون (>25% غياب) تُقفل خانة الامتحان النهائي لهم عند الصفر تلقائياً ما لم يُقبل لهم عذر موثق.',
    ],
    tipsEn: [
      'Barred students (>25% unexcused absence) automatically lock at 0 final exam score unless an approved excuse clears them.',
    ],
  },
  lifecycleResearch: {
    titleAr: 'آلة حالات القيد (16 حالة) والأطروحة',
    titleEn: 'Student Lifecycle FSM & Thesis Management',
    summaryAr: 'تنفيذ انتقالات القيد القانونية، الامتحان الشامل، تقارير التقدم الدورية، والمناقشات.',
    summaryEn: 'Execute decree-backed transitions, PhD comp exam gates, periodic thesis reports, and Viva verdicts.',
    manualChapterId: 'ch-lifecycle-thesis',
    quickStepsAr: [
      'راجع الحالة الحالية للطالب والانتقالات المسموحة لدورك فقط أسفل البطاقة.',
      'أدخل رقم القرار الرسمي قبل تنفيذ أي انتقال أو جدولة لجنة مناقشة.',
    ],
    quickStepsEn: [
      'Review the student’s current state and role-permitted next transitions.',
      'Always provide an official Decree Reference before executing any transition or scheduling Viva.',
    ],
    tipsAr: [
      'تظهر لوحة فحص جاهزية المناقشة العوائق الأكاديمية أو المالية قبل فتح تشكيل اللجنة.',
    ],
    tipsEn: [
      'The pre-flight Defense Readiness card highlights any GPA, credit, plagiarism, or financial blocker before Viva scheduling.',
    ],
  },
  warningsEngine: {
    titleAr: 'محرك الإنذارات المبكرة والمخاطر',
    titleEn: 'Early-Alert & Warnings Engine',
    summaryAr: 'مراقبة حالات الغياب >15% و>25%، تدني المعدل <75%، وتعثّر التقارير الدورية.',
    summaryEn: 'Proactive risk matrix tracking >15%/25% absence, <75% GPA, and consecutive missing periodic reports.',
    manualChapterId: 'ch-attendance',
    quickStepsAr: [
      'شغّل المسح التلقائي لرصد المخاطر وإصدار التنبيهات المجدولة دون تكرار خلال 24 ساعة.',
      'راجع حالات استحقاق الفصل الأكاديمي أو سجل رفع الإنذار بعذر مقبول.',
    ],
    quickStepsEn: [
      'Run automated risk scans (idempotent over 24h) to dispatch targeted warning alerts.',
      'Waive documented warnings with decree references or escalate dismissal-eligible files.',
    ],
    tipsAr: [
      'يمكن فتح ملف الطالب مباشرة من أي صف في مصفوفة المخاطر لمتابعة المعالجة.',
    ],
    tipsEn: [
      'Click directly into any student file from the risk matrix to inspect underlying grades or attendance.',
    ],
  },
  officialReports: {
    titleAr: 'الشهائد، النماذج الرسمية، وإعادة الإصدار',
    titleEn: 'Official Certificates, Forms 01–11 & QR Verifier',
    summaryAr: 'إصدار الوثائق الموقعة رقمياً بمقاس A4، إدارة سجل الوثائق، وإعادة الإصدار، والتحقق العام.',
    summaryEn: 'Generate A4 HMAC-QR statutory forms, manage issued registries & paid reissues, and verify authentic hashes.',
    manualChapterId: 'ch-faculty-forms',
    quickStepsAr: [
      'اختر النموذج (إفادة، كشف درجات، نموذج 04/05، أو النماذج 08–11) ثم حدد الطالب وأصدر الوثيقة.',
      'استخدم التحقق العام أو ماسح الكاميرا لفحص أي رمز QR أو رقم متسلسل فوراً.',
    ],
    quickStepsEn: [
      'Pick a statutory form and target student, issue the signed record, and customize A4 print sections.',
      'Use Public Verifier or the built-in camera QR scanner to check validity or revocation status.',
    ],
    tipsAr: [
      'الوثائق الصادرة لمتقدم أو لحساب قيد المراجعة تحمل علامة مائية UNOFFICIAL DRAFT تلقائياً.',
    ],
    tipsEn: [
      'Documents generated prior to active status automatically carry the UNOFFICIAL DRAFT watermark.',
    ],
  },
  graduateArchive: {
    titleAr: 'أرشيف المتخرجين الدائم (SHA-256)',
    titleEn: 'Permanent Graduate Archive',
    summaryAr: 'السجل التاريخي غير القابل للحذف للخريجين مع بصمة التوثيق وملفات الطباعة الكاملة.',
    summaryEn: 'Immutable archive of conferred graduates sealed with SHA-256 verification and A4 dossier sheets.',
    manualChapterId: 'ch-finance-admin',
    quickStepsAr: [
      'ابحث برقم القيد أو رقم الدفعة أو بصمة الأرشيف لعرض السجل الكامل للخريج.',
      'اطبع صحيفة الملف الدائم من نافذة المعاينة.',
    ],
    quickStepsEn: [
      'Search archived alumni by registration number, cohort, or SHA-256 fingerprint.',
      'Open and print full permanent A4 archive dossiers.',
    ],
    tipsAr: [
      'الملفات المؤرشفة محمية من الحذف أو التعديل حفاظاً على السجل التاريخي للجامعة.',
    ],
    tipsEn: [
      'Archived dossiers are read-only permanent records immune to downstream modification.',
    ],
  },
  facultyManagement: {
    titleAr: 'إدارة أعضاء هيئة التدريس والأنصبة',
    titleEn: 'Faculty Directory, Ranks & Workload Caps',
    summaryAr: 'إضافة وتعديل ملفات الأساتذة، الصفة، الرقم الأكاديمي، البيانات المصرفية، وسقوف المقررات.',
    summaryEn: 'Manage faculty profiles, academic codes, collaboration status, bank details, and workload limits.',
    manualChapterId: 'ch-faculty-forms',
    quickStepsAr: [
      'حدّث الصفة (قار/متعاون/منتدب) والرقم الأكاديمي والبيانات المصرفية عند تحرير ملف الأستاذ.',
      'استخدم زر (نموذج 303) في أي صف للانتقال مباشرة إلى إصدار نموذج التكليف الخاص به.',
    ],
    quickStepsEn: [
      'Update faculty capacity, academic code, original workplace, and bank account details inside the edit modal.',
      'Use the Form 303 shortcut on any faculty row to open their Assignment Forms workspace immediately.',
    ],
    tipsAr: [
      'يفرض النظام سقوف العبء التدريسي وسقف الإشراف تلقائياً عند تكليف الأستاذ بمقررات أو رسائل جديدة.',
    ],
    tipsEn: [
      'Course and supervision caps actively enforce workload boundaries during department assignments.',
    ],
  },
  facultyReports: {
    titleAr: 'معدل الأداء الشامل ونماذج التكليف (ش.م 303 معدل)',
    titleEn: 'Faculty Performance Rate & Assignment Forms',
    summaryAr: 'تقييم الأداء المركب من 4 أبعاد، التكليف الفصلي الشامل، ونموذج ش.م (303) معدل الموثق.',
    summaryEn: '4-dimension composite performance rate, comprehensive load forms, and Form SH.M (303) for collaborating hours.',
    manualChapterId: 'ch-faculty-forms',
    quickStepsAr: [
      'تنقّل في الأعلى بين تبويب "معدل الأداء" وتبويب "نماذج التكليف — نموذج ش.م (303) معدل".',
      'في نموذج 303: أدخل المقررات وعدد الساعات والمحاضرات ليحتسب الخادم المجموع ويُصدر الوثيقة برمز QR.',
    ],
    quickStepsEn: [
      'Switch between Performance Rate Indicators and Assignment Forms (Form SH.M 303) at the top.',
      'In Form 303: verify courses, credit hours, lectures count, and banking details, then Save Draft or Issue with QR + A4 Print.',
    ],
    tipsAr: [
      'معاينة الطباعة لنموذج ش.م (303) تطابق الترويسة والجدول والبيانات المصرفية والاعتمادات الأربعة الرسمية.',
    ],
    tipsEn: [
      'The Form SH.M (303) A4 sheet includes all 4 official signature blocks, course totals, and bank account fields.',
    ],
  },
  qaCenter: {
    titleAr: 'مركز ضمان الجودة والاعتماد (NCQAAA)',
    titleEn: 'Quality Assurance & Accreditation Center',
    summaryAr: 'جمع شواهد المعايير الثمانية، نشر الاستبيانات، وإصدار تقارير الاعتماد البرامجي.',
    summaryEn: 'Manage NCQAAA STD-1..STD-8 evidence artifacts, publish surveys, and print QA accreditation reports.',
    manualChapterId: 'ch-finance-admin',
    quickStepsAr: [
      'أضف الشواهد واربطها بالمعيار والبرنامج ثم انشر الاستبيانات الدورية للطلبة والأساتذة.',
      'اطبع التقرير الشامل للمركز بمقاس A4 لأغراض التدقيق والاعتماد.',
    ],
    quickStepsEn: [
      'Attach evidence artifacts to NCQAAA standards and activate stakeholder surveys.',
      'Generate printable A4 QA Center summary packs for accreditation reviews.',
    ],
    tipsAr: [
      'يتكامل مع ضابط القراءة فقط الأكاديمية بحيث تبقى نتائج الاستبيانات والشواهد محايدة ومستقلة.',
    ],
    tipsEn: [
      'Surveys and evidence logs remain cleanly isolated from operational grading and enrollment writes.',
    ],
  },
  governanceAudit: {
    titleAr: 'الحوكمة وفصل السلطات وسجل التدقيق',
    titleEn: 'Governance Matrix, Playbook & Audit Trail',
    summaryAr: 'مصفوفة الأدوار الـ 13، دليل القصة التشغيلية، اختبارات المطابقة الـ 10، و AuditLog غير القابل للتعديل.',
    summaryEn: '13-role RBAC scope matrix, lifecycle playbook, 10 live compliance tests, and immutable AuditLog.',
    manualChapterId: 'ch-finance-admin',
    quickStepsAr: [
      'اضغط تشغيل اختبارات المطابقة الـ 10 للتأكد من فاعلية الحواجز الأمنية واللائحة الحية.',
      'رشّح سجل AuditLog حسب الدور أو الحدث أو رقم القرار وتأكد من الفروقات قبل وبعد التعديل.',
    ],
    quickStepsEn: [
      'Run the 10 automated compliance scenarios to verify Separation of Powers live against the database.',
      'Filter the immutable AuditLog by action, user role, or decree reference and inspect JSON diffs.',
    ],
    tipsAr: [
      'لا يمكن حذف أو تعديل أي صف في سجل AuditLog حتى على مستوى قاعدة البيانات بفضل مشغلات الحماية.',
    ],
    tipsEn: [
      'SQL triggers guarantee that AuditLog rows cannot be updated or deleted by any account.',
    ],
  },
  systemAdmin: {
    titleAr: 'إدارة النظام، القواعد العشرين، الترحيل والأمان',
    titleEn: 'System Admin, 20 Rules, Migration & Backups',
    summaryAr: 'تهيئة الكليات والأقسام والمستخدمين والأدوار المخصصة، SMTP، الهوية البصرية، والترحيل.',
    summaryEn: 'Structural administration, custom RBAC overrides, dynamic rules, SMTP, branding, and legacy migrations.',
    manualChapterId: 'ch-finance-admin',
    quickStepsAr: [
      'تنقّل بين التبويبات الفرعية: الهيكلة، المستخدمون والأدوار، قواعد اللائحة الـ 20، SMTP، الهوية البصرية، ترحيل البيانات والنسخ.',
      'في الترحيل المجمّع (Refaq CSV أو جدول مخصص): عاين الأخطاء قبل تأكيد الإدراج.',
    ],
    quickStepsEn: [
      'Switch sub-tabs across Org Structure, Users/Custom Roles, 20 Decree Rules, SMTP, Branding, Migration, and Outbox.',
      'Preview and inspect anomalies before committing bulk Refaq CSV or XLSX/JSON migrations.',
    ],
    tipsAr: [
      'احرص على بقاء مدير النظام معزولاً عن الدرجات والمالية للحفاظ على الامتثال الكامل لفصل السلطات.',
    ],
    tipsEn: [
      'Keep System Admin purely structural—never grant grading or financial overrides to technical admin roles.',
    ],
  },
  helpCenter: {
    titleAr: 'مركز المساعدة وأدلة المستخدم',
    titleEn: 'Help Center, Tips & User Manuals',
    summaryAr: 'الأدلة الكاملة حسب دورك، شروحات الوحدات، نصائح الاستخدام، ومرجع القرار (501).',
    summaryEn: 'Role-tailored playbooks, module step-by-step manuals, practical tips, Decree 501 thresholds, and FAQs.',
    manualChapterId: 'ch-getting-started',
    quickStepsAr: [
      'ابدأ بتبويب "دليل دوري الحالي" لاستعراض خطواتك ومسؤولياتك بالترتيب.',
      'استخدم شريط البحث العلوي للعثور فوراً على أي مصطلح أو رمز خطأ أو قاعدة لائحية.',
    ],
    quickStepsEn: [
      'Start in My Role Manual for a tailored checklist specific to your signed-in role.',
      'Use the instant search bar to look up any module workflow, error code, or Decree 501 rule.',
    ],
    tipsAr: [
      'يمكنك طباعة دليل دورك الحالي كمرجع مكتبي أو تدريبي بصيغة A4 نظيفة.',
    ],
    tipsEn: [
      'Use Print Role Manual to produce a clean A4 training handout for staff onboarding.',
    ],
  },
  accountSwitcher: {
    titleAr: 'تبديل الصلاحية / الحساب',
    titleEn: 'Switch Active Role or Account',
    summaryAr: 'التبديل الآمن بين الأدوار المسندة لنفس الحساب أو تسجيل الدخول بحساب مختلف.',
    summaryEn: 'Securely switch among active roles assigned to your account or authenticate another user.',
    manualChapterId: 'ch-getting-started',
    quickStepsAr: [
      'اختر الدور النشط المطلوب واضغط تأكيد؛ ستتحدّث القوائم الجانبية والصلاحيات تلقائياً.',
    ],
    quickStepsEn: [
      'Pick any non-expired role assigned to your user account to immediately scope your session.',
    ],
    tipsAr: [
      'الأدوار المؤقتة يظهر بجانبها تاريخ انتهاء الصلاحية وتُغلق فور انقضائه.',
    ],
    tipsEn: [
      'Temporary committee appointments clearly show expiration dates and lock automatically once elapsed.',
    ],
  },
  mfaSecurity: {
    titleAr: 'أمان الحساب والمصادقة الثنائية (MFA)',
    titleEn: 'Account Security & MFA Setup',
    summaryAr: 'ربط تطبيق التحقق (TOTP) وتوليد رموز الاسترداد وحماية الحسابات السيادية.',
    summaryEn: 'Configure TOTP two-factor authentication and backup recovery codes for privileged protection.',
    manualChapterId: 'ch-getting-started',
    quickStepsAr: [
      'اضغط بدء التفعيل، امسح الرمز بتطبيق المصادقة، ثم أدخل الرمز السداسي لتثبيت التفعيل.',
      'احفظ رموز الاسترداد في ملف آمن.',
    ],
    quickStepsEn: [
      'Start enrollment, scan the QR code with your authenticator app, and confirm the 6-digit token.',
      'Download or copy your backup recovery codes immediately after enrollment.',
    ],
    tipsAr: [
      'عند تفعيل سياسة MFA الإلزامية من إدارة النظام، تتطلب العمليات الحساسة تأكيداً ثانياً.',
    ],
    tipsEn: [
      'When system-wide privileged MFA enforcement is turned on, sensitive admin and executive mutations require MFA.',
    ],
  },
};
