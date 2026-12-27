import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import {
  DefenseVerdict,
  DegreeTrack,
  GradeStatus,
  MigrationBatchRecord,
  MigrationColumnValidationType,
  MigrationDatasetKey,
  MigrationFileFormat,
  MigrationInspectColumn,
  MigrationInspectResponse,
  MigrationRecordAuditItem,
  RoleCode,
  SchemaMappingColumnCheck,
  SchemaMappingDuplicateConflict,
  SchemaMappingSampleIssue,
  SchemaMappingValidationReport,
  ScopeLevel,
  StudentLifecycleState,
} from '../../src/types/sis';
import { bumpUserTokenVersion, validateRoleCombinationSoD, writeAuditLog } from '../auth';
import { getAcademicParameters } from './academic-params';
import { Decree501Error, Decree501RulesService, mapLibyanGradeLabel } from './decree501.service';
import { computeDocumentHmacDigest } from './reports.service';

export type LegacyDatasetKey = MigrationDatasetKey;

export type TemplateTargetKey = LegacyDatasetKey | 'master_workbook';
export type DuplicateMode = 'UPSERT' | 'SKIP';
export type ErrorMode = 'STRICT' | 'VALID_ONLY';

export interface ColumnSpec {
  key: string;
  labelAr: string;
  labelEn: string;
  required: boolean;
  example: string;
  hintAr: string;
  hintEn: string;
  aliases?: string[];
  validationType?:
    | 'degree_track'
    | 'role_code'
    | 'scope_level'
    | 'student_state'
    | 'grade_status'
    | 'verdict'
    | 'boolean';
  width?: number;
}

export interface DatasetDefinition {
  key: LegacyDatasetKey;
  order: number;
  sheetName: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  columns: ColumnSpec[];
  sampleRow: Record<string, string>;
}

export const DATASET_DEFINITIONS: DatasetDefinition[] = [
  {
    key: 'org_programs',
    order: 1,
    sheetName: '1_Org_Programs',
    titleAr: 'الكليات والأقسام والبرامج الأكاديمية',
    titleEn: 'Colleges, Departments & Programs',
    descriptionAr:
      'تهيئة الهيكل التنظيمي (الكليات، الأقسام العلمية، وبرامج الماجستير والدكتوراه) ومعايير التخرج وفق القرار 501.',
    descriptionEn:
      'Import colleges, academic departments, and graduate programs (M.Sc. / Ph.D.) with Decree 501 thresholds.',
    columns: [
      {
        key: 'college_code',
        labelAr: 'رمز الكلية',
        labelEn: 'College Code',
        required: true,
        example: 'LAW-01',
        hintAr: 'رمز فريد للكلية (مثال: ENG-01 أو LAW-01)',
        hintEn: 'Unique college code (e.g. ENG-01, LAW-01)',
        aliases: ['رمز_الكلية', 'college_id'],
        width: 16,
      },
      {
        key: 'college_name_ar',
        labelAr: 'اسم الكلية (عربي)',
        labelEn: 'College Name (AR)',
        required: true,
        example: 'كلية القانون والعلوم السياسية',
        hintAr: 'الاسم الرسمي للكلية باللغة العربية',
        hintEn: 'Official college name in Arabic',
        aliases: ['اسم_الكلية'],
        width: 28,
      },
      {
        key: 'college_name_en',
        labelAr: 'اسم الكلية (إنجليزي)',
        labelEn: 'College Name (EN)',
        required: true,
        example: 'Faculty of Law & Political Science',
        hintAr: 'الاسم الرسمي للكلية باللغة الإنجليزية',
        hintEn: 'Official college name in English',
        width: 30,
      },
      {
        key: 'department_code',
        labelAr: 'رمز القسم',
        labelEn: 'Department Code',
        required: true,
        example: 'LAW-PUB',
        hintAr: 'رمز فريد للقسم العلمي',
        hintEn: 'Unique academic department code',
        aliases: ['رمز_القسم', 'dept_code'],
        width: 18,
      },
      {
        key: 'department_name_ar',
        labelAr: 'اسم القسم (عربي)',
        labelEn: 'Department Name (AR)',
        required: true,
        example: 'قسم القانون العام',
        hintAr: 'الاسم الرسمي للقسم باللغة العربية',
        hintEn: 'Official department name in Arabic',
        aliases: ['اسم_القسم'],
        width: 26,
      },
      {
        key: 'department_name_en',
        labelAr: 'اسم القسم (إنجليزي)',
        labelEn: 'Department Name (EN)',
        required: true,
        example: 'Dept. of Public Law',
        hintAr: 'الاسم الرسمي للقسم باللغة الإنجليزية',
        hintEn: 'Official department name in English',
        width: 26,
      },
      {
        key: 'program_code',
        labelAr: 'رمز البرنامج',
        labelEn: 'Program Code',
        required: true,
        example: 'LLM-PUB-501',
        hintAr: 'رمز فريد للبرنامج الدراسي (يُستخدم لاحقاً في ملف الطلبة)',
        hintEn: 'Unique program code (referenced in Students sheet)',
        aliases: ['رمز_البرنامج'],
        width: 18,
      },
      {
        key: 'program_name_ar',
        labelAr: 'اسم البرنامج (عربي)',
        labelEn: 'Program Name (AR)',
        required: true,
        example: 'ماجستير القانون العام',
        hintAr: 'اسم البرنامج الأكاديمي بالعربية',
        hintEn: 'Academic program title in Arabic',
        aliases: ['اسم_البرنامج'],
        width: 28,
      },
      {
        key: 'program_name_en',
        labelAr: 'اسم البرنامج (إنجليزي)',
        labelEn: 'Program Name (EN)',
        required: true,
        example: 'Master of Public Law (LL.M.)',
        hintAr: 'اسم البرنامج الأكاديمي بالإنجليزية',
        hintEn: 'Academic program title in English',
        width: 30,
      },
      {
        key: 'degree_track',
        labelAr: 'المسار العلمي',
        labelEn: 'Degree Track',
        required: true,
        example: 'HIGH_DIPLOMA_MASTERS',
        hintAr: 'HIGH_DIPLOMA_MASTERS (دبلوم عالٍ / ماجستير) أو DOCTORATE (دكتوراه)',
        hintEn: 'HIGH_DIPLOMA_MASTERS or DOCTORATE',
        validationType: 'degree_track',
        aliases: ['المسار', 'track'],
        width: 24,
      },
      {
        key: 'required_credits',
        labelAr: 'الوحدات المطلوبة',
        labelEn: 'Required Credits',
        required: true,
        example: '24',
        hintAr: 'إجمالي وحدات المقررات المطلوبة للتخرج (12–90)',
        hintEn: 'Total required coursework credits (12–90)',
        aliases: ['الوحدات', 'credits'],
        width: 16,
      },
      {
        key: 'min_course_pass_grade',
        labelAr: 'حد النجاح بالمقرر (%)',
        labelEn: 'Min Course Pass (%)',
        required: false,
        example: '65',
        hintAr: 'الحد الأدنى للنجاح بالمقرر (الافتراضي 65 وفق القرار 501)',
        hintEn: 'Min course passing grade (default 65 under Decree 501)',
        width: 18,
      },
      {
        key: 'min_graduation_gpa',
        labelAr: 'حد معدل التخرج (%)',
        labelEn: 'Min Graduation GPA (%)',
        required: false,
        example: '70',
        hintAr: 'الحد الأدنى للمعدل التراكمي للتخرج (الافتراضي 70)',
        hintEn: 'Min cumulative GPA for graduation (default 70)',
        width: 18,
      },
      {
        key: 'max_suspension_terms',
        labelAr: 'سقف إيقاف القيد (فصول)',
        labelEn: 'Max Suspension Terms',
        required: false,
        example: '2',
        hintAr: 'أقصى عدد فصول لإيقاف القيد (الافتراضي 2)',
        hintEn: 'Maximum allowed suspension terms (default 2)',
        width: 18,
      },
      {
        key: 'max_retake_credits_cap',
        labelAr: 'سقف وحدات الإعادة',
        labelEn: 'Max Retake Credits Cap',
        required: false,
        example: '9',
        hintAr: 'الحد الأقصى لوحدات الإعادة للتحسين (الافتراضي 9)',
        hintEn: 'Maximum retake credits cap (default 9)',
        width: 18,
      },
    ],
    sampleRow: {
      college_code: 'LAW-01',
      college_name_ar: 'كلية القانون والعلوم السياسية',
      college_name_en: 'Faculty of Law & Political Science',
      department_code: 'LAW-PUB',
      department_name_ar: 'قسم القانون العام',
      department_name_en: 'Dept. of Public Law',
      program_code: 'LLM-PUB-501',
      program_name_ar: 'ماجستير القانون العام',
      program_name_en: 'Master of Public Law (LL.M.)',
      degree_track: 'HIGH_DIPLOMA_MASTERS',
      required_credits: '24',
      min_course_pass_grade: '65',
      min_graduation_gpa: '70',
      max_suspension_terms: '2',
      max_retake_credits_cap: '9',
    },
  },
  {
    key: 'courses',
    order: 2,
    sheetName: '2_Courses',
    titleAr: 'دليل المقررات الدراسية',
    titleEn: 'Graduate Courses Catalog',
    descriptionAr:
      'استيراد المقررات التخصصية والاستدراكية من المنظومة السابقة وربطها بالأقسام وأعضاء هيئة التدريس.',
    descriptionEn:
      'Import core and remedial graduate courses linked to academic departments and optional course instructors.',
    columns: [
      {
        key: 'course_code',
        labelAr: 'رمز المقرر',
        labelEn: 'Course Code',
        required: true,
        example: 'CS605',
        hintAr: 'رمز فريد للمقرر (مثال: CS605)',
        hintEn: 'Unique course code (e.g. CS605)',
        aliases: ['رمز_المقرر', 'code'],
        width: 16,
      },
      {
        key: 'department_code',
        labelAr: 'رمز القسم',
        labelEn: 'Department Code',
        required: true,
        example: 'CS-AI',
        hintAr: 'رمز القسم الموجود في صفحة الأكواد المرجعية أو في ورقة الهيكل',
        hintEn: 'Existing department code (see Reference_Codes sheet)',
        aliases: ['رمز_القسم', 'dept_code'],
        width: 18,
      },
      {
        key: 'title_ar',
        labelAr: 'اسم المقرر (عربي)',
        labelEn: 'Course Title (AR)',
        required: true,
        example: 'معالجة اللغات الطبيعية المتقدمة',
        hintAr: 'عنوان المقرر باللغة العربية',
        hintEn: 'Course title in Arabic',
        aliases: ['اسم_المقرر'],
        width: 32,
      },
      {
        key: 'title_en',
        labelAr: 'اسم المقرر (إنجليزي)',
        labelEn: 'Course Title (EN)',
        required: true,
        example: 'Advanced Natural Language Processing',
        hintAr: 'عنوان المقرر باللغة الإنجليزية',
        hintEn: 'Course title in English',
        width: 34,
      },
      {
        key: 'credits',
        labelAr: 'الوحدات الدراسية',
        labelEn: 'Credits',
        required: true,
        example: '3',
        hintAr: 'عدد الساعات/الوحدات المعتمدة (1–12)',
        hintEn: 'Credit hours (1–12)',
        aliases: ['الوحدات'],
        width: 14,
      },
      {
        key: 'is_remedial',
        labelAr: 'مقرر استدراكي؟',
        labelEn: 'Is Remedial',
        required: true,
        example: 'FALSE',
        hintAr: 'TRUE للمقرر الاستدراكي (يُستثنى من المعدل)، FALSE للمقرر التخصصي',
        hintEn: 'TRUE for non-GPA remedial course, FALSE for core course',
        validationType: 'boolean',
        aliases: ['استدراكي'],
        width: 16,
      },
      {
        key: 'instructor_email',
        labelAr: 'بريد أستاذ المقرر',
        labelEn: 'Instructor Email',
        required: false,
        example: 'instructor.cs601@alrifaq.edu.ly',
        hintAr: 'اختياري: البريد الجامعي لأستاذ المقرر المسجل مسبقاً أو بورقة الكادر',
        hintEn: 'Optional: instructor email registered in Users/Staff sheet',
        aliases: ['بريد_الأستاذ'],
        width: 30,
      },
    ],
    sampleRow: {
      course_code: 'CS605',
      department_code: 'CS-AI',
      title_ar: 'معالجة اللغات الطبيعية المتقدمة',
      title_en: 'Advanced Natural Language Processing',
      credits: '3',
      is_remedial: 'FALSE',
      instructor_email: 'instructor.cs601@alrifaq.edu.ly',
    },
  },
  {
    key: 'staff_users',
    order: 3,
    sheetName: '3_Staff_Users',
    titleAr: 'أعضاء هيئة التدريس والموظفين',
    titleEn: 'Faculty, Supervisors & Staff',
    descriptionAr:
      'استيراد حسابات الأساتذة والمشرفين العلميين ومنسقي الأقسام والعمداء والمسجلين مع أدوارهم ونطاقاتهم الإدارية.',
    descriptionEn:
      'Import faculty, academic supervisors, coordinators, deans, and registrars with RBAC roles and scopes.',
    columns: [
      {
        key: 'email',
        labelAr: 'البريد الجامعي',
        labelEn: 'Email',
        required: true,
        example: 'dr.tariq.legacy@alrifaq.edu.ly',
        hintAr: 'البريد الإلكتروني الفريد للمستخدم',
        hintEn: 'Unique institutional email address',
        aliases: ['البريد'],
        width: 30,
      },
      {
        key: 'national_id',
        labelAr: 'الرقم الوطني',
        labelEn: 'National ID',
        required: true,
        example: '119750445566',
        hintAr: 'الرقم الوطني الفريد',
        hintEn: 'Unique National ID number',
        aliases: ['الرقم_الوطني'],
        width: 18,
      },
      {
        key: 'full_name_ar',
        labelAr: 'الاسم الكامل (عربي)',
        labelEn: 'Full Name (AR)',
        required: true,
        example: 'د. طارق السنوسي المبروك',
        hintAr: 'الاسم الثلاثي أو الرباعي بالعربية',
        hintEn: 'Full name in Arabic',
        aliases: ['الاسم_عربي'],
        width: 28,
      },
      {
        key: 'full_name_en',
        labelAr: 'الاسم الكامل (إنجليزي)',
        labelEn: 'Full Name (EN)',
        required: true,
        example: 'Dr. Tariq Al-Senussi Al-Mabrouk',
        hintAr: 'الاسم الكامل بالإنجليزية',
        hintEn: 'Full name in English',
        aliases: ['الاسم_إنجليزي'],
        width: 30,
      },
      {
        key: 'academic_rank_ar',
        labelAr: 'الدرجة العلمية / الصفة (عربي)',
        labelEn: 'Academic Rank (AR)',
        required: true,
        example: 'أستاذ مشارك — علوم الحاسوب',
        hintAr: 'الدرجة العلمية أو المسمى الوظيفي بالعربية',
        hintEn: 'Academic rank or job title in Arabic',
        width: 26,
      },
      {
        key: 'academic_rank_en',
        labelAr: 'الدرجة العلمية / الصفة (إنجليزي)',
        labelEn: 'Academic Rank (EN)',
        required: true,
        example: 'Associate Professor — CS',
        hintAr: 'الدرجة العلمية أو المسمى الوظيفي بالإنجليزية',
        hintEn: 'Academic rank or job title in English',
        width: 26,
      },
      {
        key: 'phone_number',
        labelAr: 'رقم الهاتف',
        labelEn: 'Phone Number',
        required: false,
        example: '+218912345678',
        hintAr: 'اختياري: رقم الهاتف بصيغة دولية لإشعارات المنظومة',
        hintEn: 'Optional: phone number in E.164 format',
        aliases: ['الهاتف'],
        width: 18,
      },
      {
        key: 'role_code',
        labelAr: 'الدور الوظيفي الرئيسي',
        labelEn: 'Primary Role Code',
        required: true,
        example: 'COURSE_INSTRUCTOR',
        hintAr: 'اختر من قائمة الأدوار المعتمدة في ورقة Reference_Codes',
        hintEn: 'Select from RoleCode enum in Reference_Codes sheet',
        validationType: 'role_code',
        aliases: ['الدور'],
        width: 26,
      },
      {
        key: 'secondary_role_code',
        labelAr: 'دور إضافي (اختياري)',
        labelEn: 'Secondary Role Code',
        required: false,
        example: 'ACADEMIC_SUPERVISOR',
        hintAr: 'اختياري: مثل إسناد الإشراف العلمي بجانب التدريس',
        hintEn: 'Optional secondary RBAC role (e.g. ACADEMIC_SUPERVISOR)',
        validationType: 'role_code',
        width: 24,
      },
      {
        key: 'scope_level',
        labelAr: 'مستوى النطاق الإداري',
        labelEn: 'Scope Level',
        required: true,
        example: 'DEPARTMENT',
        hintAr: 'UNIVERSITY | COLLEGE | DEPARTMENT | COURSE | THESIS',
        hintEn: 'UNIVERSITY | COLLEGE | DEPARTMENT | COURSE | THESIS',
        validationType: 'scope_level',
        width: 18,
      },
      {
        key: 'scope_target_code',
        labelAr: 'رمز هدف النطاق',
        labelEn: 'Scope Target Code',
        required: true,
        example: 'CS-AI',
        hintAr: 'univ-alrifaq للجامعة، أو رمز الكلية/القسم/المقرر',
        hintEn: 'univ-alrifaq, or College/Department/Course code',
        aliases: ['target_id', 'target_code'],
        width: 20,
      },
      {
        key: 'role_expires_at',
        labelAr: 'تاريخ انتهاء الدور المؤقت',
        labelEn: 'Role Expires At',
        required: false,
        example: '',
        hintAr: 'اختياري بصيغة ISO (مثال 2027-12-31T23:59:59Z) للجان المؤقتة',
        hintEn: 'Optional ISO timestamp for temporary committees',
        width: 22,
      },
    ],
    sampleRow: {
      email: 'dr.tariq.legacy@alrifaq.edu.ly',
      national_id: '119750445566',
      full_name_ar: 'د. طارق السنوسي المبروك',
      full_name_en: 'Dr. Tariq Al-Senussi Al-Mabrouk',
      academic_rank_ar: 'أستاذ مشارك — علوم الحاسوب',
      academic_rank_en: 'Associate Professor — CS',
      phone_number: '+218912345678',
      role_code: 'COURSE_INSTRUCTOR',
      secondary_role_code: 'ACADEMIC_SUPERVISOR',
      scope_level: 'DEPARTMENT',
      scope_target_code: 'CS-AI',
      role_expires_at: '',
    },
  },
  {
    key: 'students',
    order: 4,
    sheetName: '4_Students',
    titleAr: 'سجلات طلبة الدراسات العليا',
    titleEn: 'Graduate Student Records',
    descriptionAr:
      'استيراد ملفات الطلبة من المنظومة القديمة مع رقم القيد، البرنامج، الحالة الأكاديمية (16 مرحلة)، والرصيد المرحّل.',
    descriptionEn:
      'Import legacy graduate student profiles, registration numbers, program codes, lifecycle states, and carried balances.',
    columns: [
      {
        key: 'registration_no',
        labelAr: 'رقم القيد الجامعي',
        labelEn: 'Registration No',
        required: true,
        example: '2022-CS-M019',
        hintAr: 'رقم القيد الفريد للطالب (مفتاح الربط للدرجات والرسائل)',
        hintEn: 'Unique student registration number',
        aliases: ['رقم_القيد', 'reg_no'],
        width: 20,
      },
      {
        key: 'email',
        labelAr: 'البريد الإلكتروني',
        labelEn: 'Email',
        required: true,
        example: 'khalifa.legacy@alrifaq.edu.ly',
        hintAr: 'البريد الجامعي الفريد للطالب',
        hintEn: 'Unique student email address',
        aliases: ['البريد'],
        width: 28,
      },
      {
        key: 'national_id',
        labelAr: 'الرقم الوطني',
        labelEn: 'National ID',
        required: true,
        example: '119950889911',
        hintAr: 'الرقم الوطني الفريد للطالب',
        hintEn: 'Unique National ID',
        aliases: ['الرقم_الوطني'],
        width: 18,
      },
      {
        key: 'full_name_ar',
        labelAr: 'الاسم الكامل (عربي)',
        labelEn: 'Full Name (AR)',
        required: true,
        example: 'خليفة مصطفى البشتي',
        hintAr: 'اسم الطالب الكامل باللغة العربية',
        hintEn: 'Student full name in Arabic',
        aliases: ['الاسم_عربي'],
        width: 26,
      },
      {
        key: 'full_name_en',
        labelAr: 'الاسم الكامل (إنجليزي)',
        labelEn: 'Full Name (EN)',
        required: true,
        example: 'Khalifa Mustafa Al-Bishti',
        hintAr: 'اسم الطالب الكامل باللغة الإنجليزية',
        hintEn: 'Student full name in English',
        aliases: ['الاسم_إنجليزي'],
        width: 28,
      },
      {
        key: 'phone_number',
        labelAr: 'رقم الهاتف',
        labelEn: 'Phone Number',
        required: false,
        example: '+218925551122',
        hintAr: 'اختياري: رقم هاتف الطالب',
        hintEn: 'Optional student phone number',
        width: 18,
      },
      {
        key: 'program_code',
        labelAr: 'رمز البرنامج الأكاديمي',
        labelEn: 'Program Code',
        required: true,
        example: 'MSC-EPM-501',
        hintAr: 'رمز البرنامج من ورقة الأكواد المرجعية (MSC-EPM-501 أو MSC-ACC-501)',
        hintEn: 'Program code from Reference_Codes (MSC-EPM-501 or MSC-ACC-501)',
        aliases: ['رمز_البرنامج'],
        width: 18,
      },
      {
        key: 'current_state',
        labelAr: 'الحالة الأكاديمية الحالية',
        labelEn: 'Lifecycle State',
        required: true,
        example: 'ACTIVE_COURSEWORK',
        hintAr: 'اختر من المراحل الـ 16 للقرار 501 في ورقة Reference_Codes',
        hintEn: 'Select one of the 16 Decree 501 lifecycle states',
        validationType: 'student_state',
        aliases: ['الحالة'],
        width: 26,
      },
      {
        key: 'enrolled_term',
        labelAr: 'فصل الالتحاق',
        labelEn: 'Enrolled Term',
        required: true,
        example: 'خريف 2024',
        hintAr: 'الفصل الدراسي الذي التحق فيه الطالب (مثال: خريف 2024)',
        hintEn: 'Admission intake term (e.g. Fall 2024 / خريف 2024)',
        aliases: ['فصل_الالتحاق'],
        width: 16,
      },
      {
        key: 'comprehensive_exam_passed',
        labelAr: 'اجتاز الشامل؟ (دكتوراه)',
        labelEn: 'Comprehensive Exam Passed',
        required: false,
        example: 'FALSE',
        hintAr: 'TRUE إذا اجتاز الامتحان الشامل، وإلا FALSE',
        hintEn: 'TRUE if PhD comprehensive exam passed, else FALSE',
        validationType: 'boolean',
        width: 18,
      },
      {
        key: 'academic_warnings_count',
        labelAr: 'عدد الإنذارات السابقة',
        labelEn: 'Academic Warnings',
        required: false,
        example: '0',
        hintAr: 'عدد الإنذارات الأكاديمية المرحلة (0–5)',
        hintEn: 'Prior academic warnings count (0–5)',
        width: 16,
      },
      {
        key: 'used_suspension_terms',
        labelAr: 'فصول إيقاف القيد المستنفدة',
        labelEn: 'Used Suspension Terms',
        required: false,
        example: '0',
        hintAr: 'عدد فصول إيقاف القيد المستخدمة سابقاً',
        hintEn: 'Prior used suspension semesters',
        width: 18,
      },
      {
        key: 'consecutive_interrupted',
        labelAr: 'فصول الانقطاع المتتالية',
        labelEn: 'Consecutive Interrupted',
        required: false,
        example: '0',
        hintAr: 'عدد فصول الانقطاع المتتالية',
        hintEn: 'Consecutive interrupted semesters',
        width: 18,
      },
      {
        key: 'retaken_credits_used',
        labelAr: 'وحدات الإعادة المستخدمة',
        labelEn: 'Retaken Credits Used',
        required: false,
        example: '0',
        hintAr: 'مجموع الوحدات المعادة للتحسين سابقاً (سقف 9)',
        hintEn: 'Retaken credits used previously (cap 9)',
        width: 18,
      },
      {
        key: 'financial_hold',
        labelAr: 'حجز مالي؟',
        labelEn: 'Financial Hold',
        required: false,
        example: 'FALSE',
        hintAr: 'TRUE إذا كان على الطالب إيقاف مالي يحجب النتائج',
        hintEn: 'TRUE if student has an active financial hold',
        validationType: 'boolean',
        width: 14,
      },
      {
        key: 'legacy_cumulative_gpa',
        labelAr: 'المعدل التراكمي المرحّل (%)',
        labelEn: 'Legacy GPA (%)',
        required: false,
        example: '78.5',
        hintAr: 'اختياري (0–100)؛ يُعاد احتسابه تلقائياً عند استيراد درجات مقفلة',
        hintEn: 'Optional (0–100); auto-recalculated when locked grades are imported',
        aliases: ['gpa', 'المعدل'],
        width: 18,
      },
      {
        key: 'legacy_earned_credits',
        labelAr: 'الوحدات المنجزة المرحلة',
        labelEn: 'Legacy Earned Credits',
        required: false,
        example: '12',
        hintAr: 'اختياري؛ يُحدّث تلقائياً عند استيراد درجات مقفلة',
        hintEn: 'Optional; auto-recalculated when locked grades are imported',
        width: 18,
      },
    ],
    sampleRow: {
      registration_no: '2022-CS-M019',
      email: 'khalifa.legacy@alrifaq.edu.ly',
      national_id: '119950889911',
      full_name_ar: 'خليفة مصطفى البشتي',
      full_name_en: 'Khalifa Mustafa Al-Bishti',
      phone_number: '+218925551122',
      program_code: 'MSC-EPM-501',
      current_state: 'ACTIVE_COURSEWORK',
      enrolled_term: 'خريف 2024',
      comprehensive_exam_passed: 'FALSE',
      academic_warnings_count: '0',
      used_suspension_terms: '0',
      consecutive_interrupted: '0',
      retaken_credits_used: '0',
      financial_hold: 'FALSE',
      legacy_cumulative_gpa: '78.5',
      legacy_earned_credits: '12',
    },
  },
  {
    key: 'enrollments_grades',
    order: 5,
    sheetName: '5_Enrollments_Grades',
    titleAr: 'سجل المقررات والدرجات التاريخية',
    titleEn: 'Historical Enrollments & Grades',
    descriptionAr:
      'استيراد تسجيل المقررات والدرجات (نصفي 0–20، نشاط 0–20، نهائي 0–60) وتطبيق قاعدة الحرمان (>25% غياب) وإعادة حساب المعدل التراكمي للدرجات المقفلة.',
    descriptionEn:
      'Import historical course enrollments and grades (20/20/60 split), enforce >25% absence barring, and recalculate GPA for LOCKED_BY_COLLEGE rows.',
    columns: [
      {
        key: 'registration_no',
        labelAr: 'رقم القيد الجامعي',
        labelEn: 'Registration No',
        required: true,
        example: '2022-CS-M019',
        hintAr: 'رقم قيد الطالب المسجل مسبقاً أو بورقة الطلبة',
        hintEn: 'Student registration number',
        aliases: ['رقم_القيد', 'reg_no'],
        width: 20,
      },
      {
        key: 'course_code',
        labelAr: 'رمز المقرر',
        labelEn: 'Course Code',
        required: true,
        example: 'EPM 601',
        hintAr: 'رمز المقرر من ورقة الأكواد المرجعية أو ورقة المقررات',
        hintEn: 'Course code from Reference_Codes or Courses sheet',
        aliases: ['رمز_المقرر'],
        width: 16,
      },
      {
        key: 'term_code',
        labelAr: 'الفصل الدراسي',
        labelEn: 'Term Code',
        required: true,
        example: 'خريف 2024',
        hintAr: 'الفصل الدراسي الذي دُرِس فيه المقرر',
        hintEn: 'Academic term code (e.g. خريف 2024)',
        aliases: ['الفصل'],
        width: 16,
      },
      {
        key: 'attempt_number',
        labelAr: 'رقم المحاولة',
        labelEn: 'Attempt #',
        required: false,
        example: '1',
        hintAr: 'رقم المحاولة للمقرر (الافتراضي 1؛ 2 أو أكثر للإعادة)',
        hintEn: 'Attempt number (default 1; 2+ for retakes)',
        width: 14,
      },
      {
        key: 'is_retake_for_improvement',
        labelAr: 'إعادة للتحسين؟',
        labelEn: 'Retake for Improvement',
        required: false,
        example: 'FALSE',
        hintAr: 'TRUE إذا كانت المحاولة إعادة لتحسين التقدير',
        hintEn: 'TRUE if retaking to improve grade',
        validationType: 'boolean',
        width: 16,
      },
      {
        key: 'absence_percentage',
        labelAr: 'نسبة الغياب (%)',
        labelEn: 'Absence (%)',
        required: false,
        example: '4.5',
        hintAr: 'نسبة الغياب (0–100)؛ أكثر من 25% بدون عذر يفرض الحرمان تلقائياً',
        hintEn: 'Absence % (0–100); >25% without excuse triggers automatic barring',
        width: 16,
      },
      {
        key: 'has_approved_excuse',
        labelAr: 'عذر غياب معتمد؟',
        labelEn: 'Approved Excuse',
        required: false,
        example: 'FALSE',
        hintAr: 'TRUE إذا كان للطالب عذر غياب مقبول يلغي الحرمان',
        hintEn: 'TRUE if absence excuse is approved',
        validationType: 'boolean',
        width: 16,
      },
      {
        key: 'midterm_score',
        labelAr: 'درجة النصفي (0–20)',
        labelEn: 'Midterm (0–20)',
        required: true,
        example: '16',
        hintAr: 'درجة الامتحان النصفي من 20',
        hintEn: 'Midterm score between 0 and 20',
        width: 16,
      },
      {
        key: 'research_activity',
        labelAr: 'درجة النشاط/البحث (0–20)',
        labelEn: 'Activity (0–20)',
        required: true,
        example: '17',
        hintAr: 'درجة أعمال الفصل والبحث من 20',
        hintEn: 'Research/activity score between 0 and 20',
        width: 18,
      },
      {
        key: 'final_exam_score',
        labelAr: 'درجة النهائي (0–60)',
        labelEn: 'Final Exam (0–60)',
        required: true,
        example: '49',
        hintAr: 'درجة الامتحان النهائي من 60',
        hintEn: 'Final exam score between 0 and 60',
        width: 16,
      },
      {
        key: 'grade_status',
        labelAr: 'حالة اعتماد الدرجة',
        labelEn: 'Grade Status',
        required: true,
        example: 'LOCKED_BY_COLLEGE',
        hintAr: 'DRAFT | SUBMITTED_BY_INSTRUCTOR | APPROVED_BY_DEPT | LOCKED_BY_COLLEGE',
        hintEn: 'DRAFT | SUBMITTED_BY_INSTRUCTOR | APPROVED_BY_DEPT | LOCKED_BY_COLLEGE',
        validationType: 'grade_status',
        width: 24,
      },
      {
        key: 'decree_ref',
        labelAr: 'مرجع قرار الاعتماد',
        labelEn: 'Decree Reference',
        required: false,
        example: 'ق-501/2024-LEGACY-14',
        hintAr: 'إلزامي عند اختيار LOCKED_BY_COLLEGE لتوثيق القفل النهائي',
        hintEn: 'Required when grade_status is LOCKED_BY_COLLEGE',
        width: 24,
      },
      {
        key: 'locked_at',
        labelAr: 'تاريخ القفل (اختياري)',
        labelEn: 'Locked At (ISO)',
        required: false,
        example: '2025-02-01T10:00:00Z',
        hintAr: 'اختياري بصيغة ISO عند استيراد نتائج مقفلة تاريخياً',
        hintEn: 'Optional ISO timestamp for historically locked grades',
        width: 22,
      },
    ],
    sampleRow: {
      registration_no: '2022-CS-M019',
      course_code: 'EPM 601',
      term_code: 'خريف 2024',
      attempt_number: '1',
      is_retake_for_improvement: 'FALSE',
      absence_percentage: '4.5',
      has_approved_excuse: 'FALSE',
      midterm_score: '16',
      research_activity: '17',
      final_exam_score: '49',
      grade_status: 'LOCKED_BY_COLLEGE',
      decree_ref: 'ق-501/2024-LEGACY-14',
      locked_at: '2025-02-01T10:00:00Z',
    },
  },
  {
    key: 'theses',
    order: 6,
    sheetName: '6_Theses',
    titleAr: 'الرسائل العلمية والأطروحات والمشرفون',
    titleEn: 'Theses, Dissertations & Supervisors',
    descriptionAr:
      'استيراد عناوين رسائل الماجستير وأطروحات الدكتوراه، ربط المشرفين، نسبة الاستلال (حد 20%)، ومواعيد وقرارات المناقشة.',
    descriptionEn:
      'Import thesis titles, supervisor links, plagiarism percentages (20% ceiling), defense dates, and verdicts.',
    columns: [
      {
        key: 'registration_no',
        labelAr: 'رقم القيد الجامعي',
        labelEn: 'Registration No',
        required: true,
        example: '2022-CS-M019',
        hintAr: 'رقم قيد الطالب الباحث',
        hintEn: 'Student registration number',
        aliases: ['رقم_القيد', 'reg_no'],
        width: 20,
      },
      {
        key: 'title_ar',
        labelAr: 'عنوان الرسالة (عربي)',
        labelEn: 'Thesis Title (AR)',
        required: true,
        example: 'تحسين كشف الشذوذ في شبكات إنترنت الأشياء باستخدام التعلم الفيدرالي',
        hintAr: 'عنوان الرسالة أو الأطروحة المعتمد بالعربية',
        hintEn: 'Approved thesis title in Arabic',
        width: 40,
      },
      {
        key: 'title_en',
        labelAr: 'عنوان الرسالة (إنجليزي)',
        labelEn: 'Thesis Title (EN)',
        required: true,
        example: 'Optimizing Anomaly Detection in IoT Networks Using Federated Learning',
        hintAr: 'عنوان الرسالة أو الأطروحة بالإنجليزية',
        hintEn: 'Approved thesis title in English',
        width: 40,
      },
      {
        key: 'primary_supervisor_email',
        labelAr: 'بريد المشرف الرئيسي',
        labelEn: 'Primary Supervisor Email',
        required: false,
        example: 'supervisor.cs@alrifaq.edu.ly',
        hintAr: 'اختياري: البريد الجامعي للمشرف العلمي الرئيسي',
        hintEn: 'Optional: primary supervisor email address',
        width: 28,
      },
      {
        key: 'co_supervisor_email',
        labelAr: 'بريد المشرف المشارك',
        labelEn: 'Co-Supervisor Email',
        required: false,
        example: '',
        hintAr: 'اختياري: البريد الجامعي للمشرف المساعد إن وجد',
        hintEn: 'Optional: co-supervisor email address',
        width: 28,
      },
      {
        key: 'proposal_approved_at',
        labelAr: 'تاريخ اعتماد المقترح',
        labelEn: 'Proposal Approved At',
        required: false,
        example: '2025-03-10T10:00:00Z',
        hintAr: 'تاريخ اعتماد الخطة بصيغة ISO (مثال: 2025-03-10)',
        hintEn: 'Proposal approval date (ISO format)',
        width: 20,
      },
      {
        key: 'plagiarism_pct',
        labelAr: 'نسبة الاستلال (%)',
        labelEn: 'Plagiarism (%)',
        required: false,
        example: '11.5',
        hintAr: 'نسبة التشابه (0–100)؛ السقف اللائحي المسموح للمناقشة 20%',
        hintEn: 'Plagiarism similarity % (0–100; Decree 501 ceiling 20%)',
        width: 16,
      },
      {
        key: 'is_ready_for_defense',
        labelAr: 'جاهزة للمناقشة؟',
        labelEn: 'Ready for Defense',
        required: false,
        example: 'FALSE',
        hintAr: 'TRUE إذا أُجيزت الرسالة لتشكيل لجنة المناقشة',
        hintEn: 'TRUE if approved for defense scheduling',
        validationType: 'boolean',
        width: 16,
      },
      {
        key: 'defense_date',
        labelAr: 'تاريخ المناقشة',
        labelEn: 'Defense Date',
        required: false,
        example: '',
        hintAr: 'اختياري: تاريخ جلسة المناقشة',
        hintEn: 'Optional defense date',
        width: 18,
      },
      {
        key: 'defense_venue',
        labelAr: 'مكان المناقشة',
        labelEn: 'Defense Venue',
        required: false,
        example: '',
        hintAr: 'اختياري: القاعة أو المدرج',
        hintEn: 'Optional defense hall or venue',
        width: 24,
      },
      {
        key: 'verdict',
        labelAr: 'قرار لجنة المناقشة',
        labelEn: 'Defense Verdict',
        required: false,
        example: '',
        hintAr: 'APPROVED_AS_IS | APPROVED_MINOR_REVISIONS | RESUBMIT_MAJOR_REVISIONS | REJECTED | REJECTED_PLAGIARISM',
        hintEn: 'Optional DefenseVerdict enum value',
        validationType: 'verdict',
        width: 26,
      },
      {
        key: 'decree_ref',
        labelAr: 'مرجع القرار',
        labelEn: 'Decree Reference',
        required: false,
        example: 'ق-مجلس-كلية/2025-LEGACY',
        hintAr: 'مرجع قرار مجلس الكلية أو الجامعة',
        hintEn: 'College or University council decree reference',
        width: 24,
      },
    ],
    sampleRow: {
      registration_no: '2022-CS-M019',
      title_ar: 'تحسين كشف الشذوذ في شبكات إنترنت الأشياء باستخدام التعلم الفيدرالي',
      title_en: 'Optimizing Anomaly Detection in IoT Networks Using Federated Learning',
      primary_supervisor_email: 'supervisor.cs@alrifaq.edu.ly',
      co_supervisor_email: '',
      proposal_approved_at: '2025-03-10T10:00:00Z',
      plagiarism_pct: '11.5',
      is_ready_for_defense: 'FALSE',
      defense_date: '',
      defense_venue: '',
      verdict: '',
      decree_ref: 'ق-مجلس-كلية/2025-LEGACY',
    },
  },
  {
    key: 'refaq_legacy_theses',
    order: 7,
    sheetName: '7_Refaq_Legacy_Archive',
    titleAr: 'أرشيف رسائل ومنح الدرجات (نموذج الرفاق CSV)',
    titleEn: 'Al-Rifaq Legacy Thesis & Graduation Archive (CSV)',
    descriptionAr:
      'استيراد وتهجير أرشيف المنظومة السابقة بصيغة الرفاق الموحدة (14 عموداً بفاصل منقوطة ;) مع الإنشاء التلقائي للكليات والأقسام والبرامج وسجلات التحقق الرقمي للشهادات.',
    descriptionEn:
      'Migrate 14-column semicolon-delimited Al-Rifaq legacy archive records with automatic college/department/program provisioning and HMAC verification registry entries.',
    columns: [
      {
        key: 'studentNumber',
        labelAr: 'رقم القيد',
        labelEn: 'Student Number',
        required: true,
        example: '2021-LAW-M042',
        hintAr: 'رقم القيد الجامعي للطالب (مفتاح الربط الرئيسي)',
        hintEn: 'Unique student registration number',
        aliases: ['student_number', 'registration_no', 'reg_no', 'رقم_القيد'],
        width: 20,
      },
      {
        key: 'studentName',
        labelAr: 'اسم الطالب',
        labelEn: 'Student Name',
        required: true,
        example: 'سالم محمد العجيلي',
        hintAr: 'الاسم الكامل للطالب (عربي أو إنجليزي)',
        hintEn: 'Full student name (Arabic or English)',
        aliases: ['student_name', 'full_name', 'full_name_ar', 'اسم_الطالب'],
        width: 28,
      },
      {
        key: 'degreeLevel',
        labelAr: 'الدرجة العلمية',
        labelEn: 'Degree Level',
        required: true,
        example: 'ماجستير',
        hintAr: 'ماجستير / دكتوراه / MSc / PhD / HIGH_DIPLOMA_MASTERS / DOCTORATE',
        hintEn: 'Master / PhD / MSc / Doctorate / ماجستير / دكتوراه',
        aliases: ['degree_level', 'degree_track', 'degree', 'الدرجة_العلمية'],
        width: 18,
      },
      {
        key: 'faculty',
        labelAr: 'الكلية',
        labelEn: 'Faculty',
        required: true,
        example: 'كلية القانون والعلوم السياسية',
        hintAr: 'اسم الكلية أو رمزها (تُنشأ تلقائياً إن لم تكن موجودة)',
        hintEn: 'Faculty name or code (auto-provisioned if missing)',
        aliases: ['faculty_name', 'college', 'college_name', 'الكلية'],
        width: 28,
      },
      {
        key: 'department',
        labelAr: 'القسم العلمي',
        labelEn: 'Department',
        required: true,
        example: 'قسم القانون العام',
        hintAr: 'اسم القسم العلمي أو رمزه (يُنشأ تلقائياً إن لم يكن موجوداً)',
        hintEn: 'Academic department name or code (auto-provisioned if missing)',
        aliases: ['department_name', 'dept', 'القسم'],
        width: 26,
      },
      {
        key: 'titleAr',
        labelAr: 'عنوان الرسالة (عربي)',
        labelEn: 'Thesis Title (AR)',
        required: false,
        example: 'الحماية القانونية للبيانات الشخصية في التشريع الليبي',
        hintAr: 'عنوان الرسالة بالعربية (يُشترط توفير عنوان عربي أو إنجليزي)',
        hintEn: 'Thesis title in Arabic (Arabic or English title required)',
        aliases: ['title_ar', 'thesis_title_ar', 'عنوان_الرسالة'],
        width: 38,
      },
      {
        key: 'titleEn',
        labelAr: 'عنوان الرسالة (إنجليزي)',
        labelEn: 'Thesis Title (EN)',
        required: false,
        example: 'Legal Protection of Personal Data in Libyan Legislation',
        hintAr: 'عنوان الرسالة بالإنجليزية (اختياري إذا توفر العنوان العربي)',
        hintEn: 'Thesis title in English (optional if Arabic title is provided)',
        aliases: ['title_en', 'thesis_title_en'],
        width: 38,
      },
      {
        key: 'supervisorName',
        labelAr: 'اسم المشرف',
        labelEn: 'Supervisor Name',
        required: false,
        example: 'أ.د. عبد السلام الورفلي',
        hintAr: 'اسم المشرف العلمي (يُربط تلقائياً إذا طابق حساباً مسجلاً ويُوثق في الأرشيف)',
        hintEn: 'Academic supervisor name (linked if matched to existing faculty user)',
        aliases: ['supervisor_name', 'supervisor', 'المشرف'],
        width: 26,
      },
      {
        key: 'academicYear',
        labelAr: 'العام الأكاديمي / الفصل',
        labelEn: 'Academic Year',
        required: false,
        example: '2023-2024',
        hintAr: 'العام الجامعي أو فصل الالتحاق (مثال: 2023-2024)',
        hintEn: 'Academic year or intake term (e.g. 2023-2024)',
        aliases: ['academic_year', 'enrolled_term', 'العام_الأكاديمي'],
        width: 18,
      },
      {
        key: 'submissionDate',
        labelAr: 'تاريخ الإيداع / المناقشة',
        labelEn: 'Submission Date',
        required: false,
        example: '2024-06-15',
        hintAr: 'صيغة YYYY-MM-DD أو DD/MM/YYYY أو ISO',
        hintEn: 'Date in YYYY-MM-DD, DD/MM/YYYY, or ISO format',
        aliases: ['submission_date', 'defense_date', 'تاريخ_التسليم'],
        width: 18,
      },
      {
        key: 'similarityRatio',
        labelAr: 'نسبة الاستلال (%)',
        labelEn: 'Similarity Ratio (%)',
        required: false,
        example: '12.4',
        hintAr: 'نسبة التشابه (0–100)؛ السقف اللائحي للقرار 501 هو 20%',
        hintEn: 'Similarity percentage (0–100; Decree 501 ceiling 20%)',
        aliases: ['similarity_ratio', 'plagiarism_pct', 'نسبة_الاستلال'],
        width: 16,
      },
      {
        key: 'status',
        labelAr: 'الحالة الأكاديمية',
        labelEn: 'Status',
        required: false,
        example: 'متخرج',
        hintAr: 'متخرج / تعديلات طفيفة / تعديلات جوهرية / قيد البحث / مجدولة / موقوف / GRADUATED',
        hintEn: 'GRADUATED, ACTIVE_RESEARCH, DEFENSE_SCHEDULED, REVISIONS_REQUIRED, etc.',
        aliases: ['current_state', 'الحالة'],
        width: 22,
      },
      {
        key: 'defenseGrade',
        labelAr: 'تقدير / درجة المناقشة',
        labelEn: 'Defense Grade',
        required: false,
        example: '88',
        hintAr: 'الدرجة المئوية (0–100) أو التقدير اللفظي (ممتاز / جيد جداً / جيد)',
        hintEn: 'Numeric score (0–100) or appreciation (Excellent / Very Good / Good)',
        aliases: ['defense_grade', 'grade', 'التقدير'],
        width: 18,
      },
      {
        key: 'verificationCode',
        labelAr: 'رمز التحقق الرقمي',
        labelEn: 'Verification Code',
        required: false,
        example: 'ALR-2024-042',
        hintAr: 'رمز التحقق الفريد للشهادة (يُفعّل التحقق العام على بوابة QR)',
        hintEn: 'Unique certificate verification code for public QR registry lookup',
        aliases: ['verification_code', 'serial_no', 'رمز_التحقق'],
        width: 22,
      },
    ],
    sampleRow: {
      studentNumber: '2021-LAW-M042',
      studentName: 'سالم محمد العجيلي',
      degreeLevel: 'ماجستير',
      faculty: 'كلية القانون والعلوم السياسية',
      department: 'قسم القانون العام',
      titleAr: 'الحماية القانونية للبيانات الشخصية في التشريع الليبي',
      titleEn: 'Legal Protection of Personal Data in Libyan Legislation',
      supervisorName: 'د. سالم بن مسعود',
      academicYear: '2023-2024',
      submissionDate: '2024-06-15',
      similarityRatio: '12.4',
      status: 'متخرج',
      defenseGrade: '88',
      verificationCode: 'ALR-2024-042',
    },
  },
  {
    key: 'refaq_legacy_students',
    order: 8,
    sheetName: '8_Refaq_Students_List',
    titleAr: 'قائمة طلبة الرفاق المرحّلة (البيانات الأساسية والتخصص)',
    titleEn: 'Al-Rifaq Legacy Students Registry',
    descriptionAr:
      'استيراد قوائم طلبة الدراسات العليا (رقم القيد، الرقم الوطني، الاسم بالعربية والإنجليزية، البريد، الهاتف، الجنسية، الدرجة، الكلية، القسم، التخصص، فصل الالتحاق) مع إنشاء الهياكل المرجعية تلقائياً وتفادي تكرار الأرقام العلمية المقصوصة.',
    descriptionEn:
      'Migrate legacy student rosters (studentNumber, nationalId, fullNameAr/En, email, phone, nationality, degreeLevel, facultyAr, departmentAr, specializationAr, enrollmentSemester) with auto-provisioned academic structures.',
    columns: [
      {
        key: 'studentNumber',
        labelAr: 'رقم القيد',
        labelEn: 'Student Number',
        required: true,
        example: '4501001',
        hintAr: 'رقم قيد الطالب الفريد (مثال: 4501001)',
        hintEn: 'Unique legacy student registration number (e.g. 4501001)',
        aliases: ['student_number', 'registration_no', 'reg_no', 'رقم_القيد'],
        width: 18,
      },
      {
        key: 'nationalId',
        labelAr: 'الرقم الوطني',
        labelEn: 'National ID',
        required: false,
        example: '119880012345',
        hintAr: 'الرقم الوطني (إن وُجد بصيغة علمية E+ من Excel يتم تنبيهك وتوليد معرّف آمن منعاً للتصادم)',
        hintEn: '12-digit National ID (Excel E+ truncated values trigger a review warning)',
        aliases: ['national_id', 'nationalid', 'الرقم_الوطني'],
        width: 22,
      },
      {
        key: 'fullNameAr',
        labelAr: 'الاسم الكامل (عربي)',
        labelEn: 'Full Name (AR)',
        required: true,
        example: 'احمد محمد تيته',
        hintAr: 'الاسم الكامل للطالب باللغة العربية',
        hintEn: 'Student full name in Arabic',
        aliases: ['full_name_ar', 'student_name_ar', 'student_name', 'الاسم_بالعربية'],
        width: 28,
      },
      {
        key: 'fullNameEn',
        labelAr: 'الاسم الكامل (إنجليزي)',
        labelEn: 'Full Name (EN)',
        required: false,
        example: 'Ahmed Mohamed Tita',
        hintAr: 'الاسم الكامل بالإنجليزية (يُستخدم الاسم العربي تلقائياً عند الفراغ)',
        hintEn: 'Student full name in English (falls back to Arabic name if blank)',
        aliases: ['full_name_en', 'student_name_en', 'الاسم_بالإنجليزية'],
        width: 28,
      },
      {
        key: 'email',
        labelAr: 'البريد الإلكتروني',
        labelEn: 'Email',
        required: false,
        example: 'Wedadbelaid@gmail.com',
        hintAr: 'البريد الإلكتروني (اختياري — يتم توليد بريد أرشيف داخلي عند الفراغ)',
        hintEn: 'Email address (optional — synthetic archive address generated if blank)',
        aliases: ['email_address', 'البريد_الإلكتروني'],
        width: 28,
      },
      {
        key: 'phone',
        labelAr: 'رقم الهاتف',
        labelEn: 'Phone',
        required: false,
        example: '0927380706',
        hintAr: 'رقم الهاتف الليبي (يُستكمل الصفر البادئ تلقائياً للأرقام ذات 9 خانات)',
        hintEn: 'Phone number (9-digit Libyan mobile numbers auto-normalized)',
        aliases: ['phone_number', 'mobile', 'الهاتف', 'رقم_الهاتف'],
        width: 16,
      },
      {
        key: 'nationality',
        labelAr: 'الجنسية',
        labelEn: 'Nationality',
        required: false,
        example: 'ليبي',
        hintAr: 'جنسية الطالب (مثال: ليبي / ليبية)',
        hintEn: 'Student nationality',
        aliases: ['الجنسية'],
        width: 14,
      },
      {
        key: 'degreeLevel',
        labelAr: 'الدرجة العلمية',
        labelEn: 'Degree Level',
        required: true,
        example: 'MASTER',
        hintAr: 'MASTER / ماجستير / PhD / دكتوراه / HIGH_DIPLOMA_MASTERS / DOCTORATE',
        hintEn: 'MASTER / PhD / HIGH_DIPLOMA_MASTERS / DOCTORATE',
        aliases: ['degree_level', 'degree_track', 'degree', 'الدرجة_العلمية'],
        width: 16,
      },
      {
        key: 'facultyAr',
        labelAr: 'الكلية / المؤسسة',
        labelEn: 'Faculty / Institution',
        required: true,
        example: 'جامعة الرفاق للعلوم التطبيقية والانسانية',
        hintAr: 'اسم الكلية أو الجامعة بالعربية (تُنشأ تلقائياً إن لم توجد)',
        hintEn: 'Faculty or institution name (auto-provisioned if missing)',
        aliases: ['faculty', 'college', 'college_name_ar', 'الكلية'],
        width: 32,
      },
      {
        key: 'departmentAr',
        labelAr: 'القسم العلمي',
        labelEn: 'Department (AR)',
        required: true,
        example: 'قسم إدارة المشاريع الهندسية',
        hintAr: 'اسم القسم العلمي بالعربية (يُنشأ تلقائياً إن لم يوجد)',
        hintEn: 'Academic department name (auto-provisioned if missing)',
        aliases: ['department', 'dept', 'department_name_ar', 'القسم'],
        width: 28,
      },
      {
        key: 'specializationAr',
        labelAr: 'التخصص / البرنامج',
        labelEn: 'Specialization / Program (AR)',
        required: true,
        example: 'إدارة المشاريع الهندسية',
        hintAr: 'اسم التخصص الدقيق أو البرنامج الدراسي (يُربط أو يُنشأ تلقائياً)',
        hintEn: 'Program specialization title (auto-provisioned under department)',
        aliases: ['specialization', 'program', 'program_name_ar', 'التخصص'],
        width: 28,
      },
      {
        key: 'enrollmentSemester',
        labelAr: 'فصل الالتحاق',
        labelEn: 'Enrollment Semester',
        required: false,
        example: 'خريف 2025م',
        hintAr: 'فصل القيد الأكاديمي (مثال: خريف2025م، ربيع 2026م)',
        hintEn: 'Initial academic enrollment term (e.g. خريف 2025م, ربيع 2026م)',
        aliases: ['enrolled_term', 'semester', 'term', 'فصل_الالتحاق'],
        width: 18,
      },
    ],
    sampleRow: {
      studentNumber: '4501001',
      nationalId: '119880012345',
      fullNameAr: 'احمد محمد تيته',
      fullNameEn: 'Ahmed Mohamed Tita',
      email: 'ahmed.tita@alrifaq.edu.ly',
      phone: '927380706',
      nationality: 'ليبي',
      degreeLevel: 'MASTER',
      facultyAr: 'جامعة الرفاق للعلوم التطبيقية والانسانية',
      departmentAr: 'قسم إدارة المشاريع الهندسية',
      specializationAr: 'إدارة المشاريع الهندسية',
      enrollmentSemester: 'خريف2025م',
    },
  },
];

export const DATASET_MAP = new Map<LegacyDatasetKey, DatasetDefinition>(
  DATASET_DEFINITIONS.map((d) => [d.key, d])
);

const MAX_DECODED_BYTES = 10 * 1024 * 1024;
const MAX_ROWS_PER_SHEET = 5000;
const MAX_SHEETS_PER_WORKBOOK = 20;
const MAX_COLUMNS_PER_SHEET = 100;

const VALID_DEGREE_TRACKS = new Set<string>(Object.values(DegreeTrack));
const VALID_ROLE_CODES = new Set<string>(Object.values(RoleCode));
const VALID_SCOPE_LEVELS = new Set<string>(Object.values(ScopeLevel));
const VALID_STUDENT_STATES = new Set<string>(Object.values(StudentLifecycleState));
const VALID_GRADE_STATUSES = new Set<string>([
  GradeStatus.DRAFT,
  GradeStatus.SUBMITTED_BY_INSTRUCTOR,
  GradeStatus.APPROVED_BY_DEPT,
  GradeStatus.LOCKED_BY_COLLEGE,
]);
const VALID_VERDICTS = new Set<string>(Object.values(DefenseVerdict));

function normalizeDigits(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('result' in obj && obj.result !== undefined && obj.result !== null) {
      return cellToString(obj.result);
    }
    if ('text' in obj && typeof obj.text === 'string') {
      return obj.text.trim();
    }
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return obj.richText
        .map((r: unknown) =>
          r && typeof r === 'object' && 'text' in r ? String((r as { text: unknown }).text ?? '') : ''
        )
        .join('')
        .trim();
    }
  }
  return String(val).trim();
}

function parseBool(raw: string, fallback = false): { valid: boolean; value: boolean } {
  const s = normalizeDigits(raw).trim().toLowerCase();
  if (!s) return { valid: true, value: fallback };
  if (['true', '1', 'yes', 'y', 'نعم', 'صحيح'].includes(s)) return { valid: true, value: true };
  if (['false', '0', 'no', 'n', 'لا', 'خطأ'].includes(s)) return { valid: true, value: false };
  return { valid: false, value: fallback };
}

function parseNum(raw: string): number | null {
  const cleaned = normalizeDigits(raw).replace(/[%٪,\s]/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseIsoOrDate(raw: string): string | null {
  const s = normalizeDigits(raw).trim();
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function normalizeHeaderToken(raw: string): string {
  return raw
    .replace(/\*/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function resolveColumnKey(headerCell: string, def: DatasetDefinition): string | null {
  const splitParts = headerCell
    .split(/[|()]/)
    .map((p) => normalizeHeaderToken(p))
    .filter(Boolean);
  const candidates = Array.from(new Set([normalizeHeaderToken(headerCell), ...splitParts]));

  for (const col of def.columns) {
    const allowed = new Set<string>([
      normalizeHeaderToken(col.key),
      normalizeHeaderToken(col.labelEn),
      normalizeHeaderToken(col.labelAr),
      ...(col.aliases ?? []).map((a) => normalizeHeaderToken(a)),
    ]);
    if (candidates.some((c) => c && allowed.has(c))) {
      return col.key;
    }
  }
  return null;
}

function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  const semiCount = (firstLine.match(/;/g) ?? []).length;
  const delimiter = semiCount > commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

export function csvEscapeWithDelimiter(val: string, delimiter: ',' | ';' = ','): string {
  const safeVal = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
  if (safeVal.includes(delimiter) || /["\r\n]/.test(safeVal)) {
    return `"${safeVal.replace(/"/g, '""')}"`;
  }
  return safeVal;
}

export function csvEscape(val: string): string {
  return csvEscapeWithDelimiter(val, ',');
}

const UNSAFE_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeJsonRecordObject(input: unknown): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return out;
  }
  for (const [rawKey, rawVal] of Object.entries(input as Record<string, unknown>)) {
    if (UNSAFE_JSON_KEYS.has(rawKey)) continue;
    const cleanKey = rawKey.trim();
    if (!cleanKey) continue;
    if (rawVal === null || rawVal === undefined) {
      out[cleanKey] = '';
    } else if (typeof rawVal === 'string' || typeof rawVal === 'number' || typeof rawVal === 'boolean') {
      out[cleanKey] = String(rawVal).trim();
    } else {
      out[cleanKey] = JSON.stringify(rawVal);
    }
  }
  return out;
}

function parseJsonRows(text: string): {
  rows: string[][];
  datasetHint?: LegacyDatasetKey;
} {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) {
    return { rows: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(clean);
  } catch {
    throw new Decree501Error(
      400,
      'INVALID_JSON',
      'تعذر تحليل ملف JSON. تأكد من صحة بنية JSON وترميز UTF-8.',
      'Invalid JSON file. Ensure valid JSON syntax and UTF-8 encoding.'
    );
  }

  let datasetHint: LegacyDatasetKey | undefined;
  let recordsList: unknown[] | null = null;

  if (Array.isArray(parsed)) {
    recordsList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.dataset === 'string' && DATASET_MAP.has(obj.dataset as LegacyDatasetKey)) {
      datasetHint = obj.dataset as LegacyDatasetKey;
    }
    const candidateKeys = ['records', 'rows', 'data', 'items', ...DATASET_DEFINITIONS.map((d) => d.key)];
    for (const k of candidateKeys) {
      if (UNSAFE_JSON_KEYS.has(k)) continue;
      if (Array.isArray(obj[k])) {
        if (DATASET_MAP.has(k as LegacyDatasetKey)) {
          datasetHint = k as LegacyDatasetKey;
        }
        recordsList = obj[k] as unknown[];
        break;
      }
    }
  }

  if (!recordsList) {
    throw new Decree501Error(
      400,
      'UNSUPPORTED_JSON_STRUCTURE',
      'يجب أن يحتوي ملف JSON على مصفوفة سجلات [...] أو كائن يحتوي على records / rows / data.',
      'JSON must contain a top-level array of objects [...] or a { records | rows | data: [...] } envelope.'
    );
  }

  if (recordsList.length === 0) {
    return { rows: [], datasetHint };
  }

  if (recordsList.length > MAX_ROWS_PER_SHEET + 1) {
    throw new Decree501Error(
      400,
      'TOO_MANY_ROWS',
      `يتجاوز الملف الحد الأقصى (${MAX_ROWS_PER_SHEET} سجل).`,
      `JSON file exceeds maximum limit (${MAX_ROWS_PER_SHEET} records).`
    );
  }

  if (Array.isArray(recordsList[0])) {
    const matrix: string[][] = [];
    for (const rowArr of recordsList) {
      if (!Array.isArray(rowArr)) continue;
      if (rowArr.length > MAX_COLUMNS_PER_SHEET) {
        throw new Decree501Error(
          400,
          'TOO_MANY_COLUMNS',
          `يتجاوز الملف الحد الأقصى للأعمدة (${MAX_COLUMNS_PER_SHEET}).`,
          `File exceeds maximum column limit (${MAX_COLUMNS_PER_SHEET}).`
        );
      }
      matrix.push(rowArr.map((v) => (v === null || v === undefined ? '' : String(v).trim())));
    }
    return { rows: matrix, datasetHint };
  }

  const headers: string[] = [];
  const headerSet = new Set<string>();
  const sanitizedRecords: Record<string, string>[] = [];

  for (const item of recordsList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Decree501Error(
        400,
        'INVALID_JSON_RECORD',
        'كل عنصر داخل مصفوفة JSON يجب أن يكون كائناً يمثل سجلاً واحداً.',
        'Every element in the JSON records array must be a JSON object.'
      );
    }
    const cleanObj = sanitizeJsonRecordObject(item);
    for (const k of Object.keys(cleanObj)) {
      if (!headerSet.has(k)) {
        if (headers.length >= MAX_COLUMNS_PER_SHEET) {
          throw new Decree501Error(
            400,
            'TOO_MANY_COLUMNS',
            `يتجاوز ملف JSON الحد الأقصى للأعمدة (${MAX_COLUMNS_PER_SHEET}).`,
            `JSON file exceeds maximum column limit (${MAX_COLUMNS_PER_SHEET}).`
          );
        }
        headerSet.add(k);
        headers.push(k);
      }
    }
    sanitizedRecords.push(cleanObj);
  }

  const rows: string[][] = [headers];
  for (const rec of sanitizedRecords) {
    rows.push(headers.map((h) => rec[h] ?? ''));
  }
  return { rows, datasetHint };
}

function parseLegacyNationalId(raw: string, studentNumber: string): {
  nationalId: string;
  wasScientificNotation: boolean;
  wasMissing: boolean;
} {
  const s = normalizeDigits(raw).trim();
  const seed = crypto.createHash('sha256').update(studentNumber).digest('hex').slice(0, 10).toUpperCase();
  if (!s) {
    return {
      nationalId: `LEG-${seed}`,
      wasScientificNotation: false,
      wasMissing: true,
    };
  }
  if (/^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(s)) {
    return {
      nationalId: `SCI-${studentNumber.replace(/[^A-Za-z0-9]/g, '').slice(0, 10)}-${seed.slice(0, 6)}`,
      wasScientificNotation: true,
      wasMissing: false,
    };
  }
  const digitsOnly = s.replace(/[^A-Za-z0-9\-]/g, '');
  if (!digitsOnly) {
    return {
      nationalId: `LEG-${seed}`,
      wasScientificNotation: false,
      wasMissing: true,
    };
  }
  return {
    nationalId: digitsOnly,
    wasScientificNotation: false,
    wasMissing: false,
  };
}

function normalizeLibyanPhone(raw: string): string | null {
  const cleaned = normalizeDigits(raw).replace(/^'+/, '').replace(/[\s\-()]/g, '').trim();
  if (!cleaned) return null;
  if (/^9\d{8}$/.test(cleaned)) {
    return `0${cleaned}`;
  }
  return cleaned;
}

function normalizeLegacySemester(raw: string): string {
  const s = normalizeDigits(raw).replace(/\s+/g, ' ').trim();
  if (!s) return 'أرشيف سابق';
  return s
    .replace(/^(خريف|ربيع|صيف)(\d{4})/i, '$1 $2')
    .replace(/م$/i, '')
    .trim();
}

function normalizeTextForMatch(raw: string): string {
  return normalizeDigits(raw)
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/(^|\s)(أ\.?\s*د\.?|ا\.?\s*د\.?|د\.|د\/|prof\.?|dr\.?)(?=\s|$)/gi, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function makeShortCode(prefix: string, seed: string): string {
  const digest = crypto.createHash('sha256').update(seed).digest('hex').slice(0, 6).toUpperCase();
  return `${prefix}-${digest}`;
}

function parseFlexibleDate(raw: string): string | null {
  const s = normalizeDigits(raw).trim();
  if (!s) return null;
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const dt = new Date(Date.UTC(year, month - 1, day));
      if (!Number.isNaN(dt.getTime()) && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day) {
        return dt.toISOString();
      }
    }
    return null;
  }
  const ymd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const dt = new Date(Date.UTC(year, month - 1, day));
      if (!Number.isNaN(dt.getTime()) && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day) {
        return dt.toISOString();
      }
    }
    return null;
  }
  return parseIsoOrDate(s);
}

function parseDegreeLevel(raw: string): {
  valid: boolean;
  track: DegreeTrack;
  labelAr: string;
  labelEn: string;
} {
  const n = normalizeTextForMatch(raw);
  const upper = normalizeDigits(raw).trim().toUpperCase();
  if (
    upper === DegreeTrack.DOCTORATE ||
    n.includes('دكتوراه') ||
    n.includes('phd') ||
    n.includes('doctorate') ||
    n.includes('doctoral')
  ) {
    return {
      valid: true,
      track: DegreeTrack.DOCTORATE,
      labelAr: 'الدكتوراه',
      labelEn: 'Doctorate (Ph.D.)',
    };
  }
  if (
    upper === DegreeTrack.HIGH_DIPLOMA_MASTERS ||
    n.includes('ماجستير') ||
    n.includes('ماستر') ||
    n.includes('دبلوم عال') ||
    n.includes('msc') ||
    n.includes('master') ||
    n.includes('diploma') ||
    upper === 'MA' ||
    upper === 'MS' ||
    upper === 'LLM' ||
    upper === 'MBA'
  ) {
    return {
      valid: true,
      track: DegreeTrack.HIGH_DIPLOMA_MASTERS,
      labelAr: 'الماجستير / الدبلوم العالي',
      labelEn: 'Master / High Diploma',
    };
  }
  return {
    valid: false,
    track: DegreeTrack.HIGH_DIPLOMA_MASTERS,
    labelAr: raw,
    labelEn: raw,
  };
}

function parseRefaqStatus(
  raw: string,
  hasVerificationCode: boolean,
  hasDefenseGrade: boolean
): {
  valid: boolean;
  state: StudentLifecycleState;
  verdict: DefenseVerdict | null;
  isReadyForDefense: boolean;
} {
  const s = raw.trim();
  if (!s) {
    if (hasVerificationCode || hasDefenseGrade) {
      return {
        valid: true,
        state: StudentLifecycleState.GRADUATED,
        verdict: DefenseVerdict.APPROVED_AS_IS,
        isReadyForDefense: true,
      };
    }
    return {
      valid: true,
      state: StudentLifecycleState.ACTIVE_RESEARCH,
      verdict: null,
      isReadyForDefense: false,
    };
  }

  const upper = s.toUpperCase();
  const n = normalizeTextForMatch(s);

  if (VALID_STUDENT_STATES.has(upper)) {
    const st = upper as StudentLifecycleState;
    const isGrad = st === StudentLifecycleState.GRADUATED;
    return {
      valid: true,
      state: st,
      verdict: isGrad ? DefenseVerdict.APPROVED_AS_IS : null,
      isReadyForDefense:
        isGrad ||
        st === StudentLifecycleState.DEFENSE_SCHEDULED ||
        st === StudentLifecycleState.DEFENSE_MINOR_REVISIONS ||
        st === StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
    };
  }
  if (
    n.includes('متخرج') ||
    n.includes('خريج') ||
    n.includes('مكتمل') ||
    n.includes('منح الدرجه') ||
    n.includes('اجيزت') ||
    n.includes('مجازه') ||
    n.includes('معتمد') ||
    n.includes('graduated') ||
    n.includes('completed') ||
    n.includes('awarded') ||
    n === 'passed' ||
    n === 'approved'
  ) {
    return {
      valid: true,
      state: StudentLifecycleState.GRADUATED,
      verdict: DefenseVerdict.APPROVED_AS_IS,
      isReadyForDefense: true,
    };
  }
  if (n.includes('تعديلات جوهريه') || n.includes('major revision') || n.includes('resubmit')) {
    return {
      valid: true,
      state: StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
      verdict: DefenseVerdict.RESUBMIT_MAJOR_REVISIONS,
      isReadyForDefense: true,
    };
  }
  if (
    n.includes('تعديلات طفيفه') ||
    n.includes('تعديلات') ||
    n.includes('minor revision') ||
    n.includes('revision')
  ) {
    return {
      valid: true,
      state: StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
      verdict: DefenseVerdict.APPROVED_MINOR_REVISIONS,
      isReadyForDefense: true,
    };
  }
  if (
    n.includes('مجدول') ||
    n.includes('scheduled') ||
    n.includes('جاهز') ||
    n.includes('مؤهل') ||
    n.includes('eligible') ||
    n.includes('ready')
  ) {
    return {
      valid: true,
      state: StudentLifecycleState.DEFENSE_SCHEDULED,
      verdict: null,
      isReadyForDefense: true,
    };
  }
  if (n.includes('مقررات') || n.includes('تمهيدي') || n.includes('coursework')) {
    return {
      valid: true,
      state: StudentLifecycleState.ACTIVE_COURSEWORK,
      verdict: null,
      isReadyForDefense: false,
    };
  }
  if (
    n.includes('قيد البحث') ||
    n.includes('قيد الاشراف') ||
    n.includes('مقترح') ||
    n.includes('جاريه') ||
    n.includes('تحت الاجراء') ||
    n.includes('مستمر') ||
    n.includes('research') ||
    n.includes('progress') ||
    n.includes('active') ||
    n.includes('pending')
  ) {
    return {
      valid: true,
      state: StudentLifecycleState.ACTIVE_RESEARCH,
      verdict: null,
      isReadyForDefense: false,
    };
  }
  if (n.includes('موقوف') || n.includes('ايقاف') || n.includes('suspended')) {
    return {
      valid: true,
      state: StudentLifecycleState.SUSPENDED,
      verdict: null,
      isReadyForDefense: false,
    };
  }
  if (n.includes('مرفوض') || n.includes('مستبعد') || n.includes('rejected') || n.includes('dismissed')) {
    const isPlag = n.includes('استلال') || n.includes('plagiarism');
    return {
      valid: true,
      state: isPlag
        ? StudentLifecycleState.DISMISSED_PLAGIARISM
        : StudentLifecycleState.DISMISSED_ACADEMIC,
      verdict: isPlag ? DefenseVerdict.REJECTED_PLAGIARISM : DefenseVerdict.REJECTED,
      isReadyForDefense: false,
    };
  }

  return {
    valid: false,
    state: StudentLifecycleState.ACTIVE_RESEARCH,
    verdict: null,
    isReadyForDefense: false,
  };
}

function parseDefenseGrade(raw: string): {
  recognized: boolean;
  score: number | null;
  rawLabel: string | null;
} {
  const s = raw.trim();
  if (!s) return { recognized: true, score: null, rawLabel: null };
  const num = parseNum(s);
  if (num !== null) {
    if (num < 0 || num > 100) return { recognized: false, score: null, rawLabel: s };
    return { recognized: true, score: Number(num.toFixed(2)), rawLabel: s };
  }
  const n = normalizeTextForMatch(s);
  if (n.includes('ممتاز') || n.includes('امتياز') || n.includes('excellent')) {
    return { recognized: true, score: 90, rawLabel: s };
  }
  if (n.includes('جيد جدا') || n.includes('very good')) {
    return { recognized: true, score: 80, rawLabel: s };
  }
  if (n.includes('جيد') || n === 'good') {
    return { recognized: true, score: 72, rawLabel: s };
  }
  if (n.includes('مقبول') || n === 'pass' || n === 'acceptable') {
    return { recognized: true, score: 65, rawLabel: s };
  }
  if (n.includes('ناجح') || n.includes('اجتياز') || n === 'passed') {
    return { recognized: true, score: 75, rawLabel: s };
  }
  if (n.includes('راسب') || n.includes('غير مجاز') || n === 'fail' || n === 'failed') {
    return { recognized: true, score: 45, rawLabel: s };
  }
  return { recognized: false, score: null, rawLabel: s };
}

function matchDatasetByHeaders(headerRow: string[]): LegacyDatasetKey | null {
  if (headerRow.length === 0) return null;
  let best: { key: LegacyDatasetKey; matched: number; colDiff: number } | null = null;
  for (const def of DATASET_DEFINITIONS) {
    const matchedKeys = new Set<string>();
    for (const h of headerRow) {
      const k = resolveColumnKey(h, def);
      if (k) matchedKeys.add(k);
    }
    const matched = matchedKeys.size;
    const requiredCols = def.columns.filter((c) => c.required).length;
    if (matched >= Math.max(2, Math.floor(requiredCols * 0.6))) {
      const colDiff = Math.abs(def.columns.length - headerRow.length);
      if (
        !best ||
        matched > best.matched ||
        (matched === best.matched && colDiff < best.colDiff)
      ) {
        best = { key: def.key, matched, colDiff };
      }
    }
  }
  return best?.key ?? null;
}

function suggestMappingForDataset(
  sourceHeaders: string[],
  def: DatasetDefinition
): Record<string, string> {
  const out: Record<string, string> = {};
  const usedHeaders = new Set<string>();

  // Pass 1: exact / alias / bilingual parenthetical match
  for (const src of sourceHeaders) {
    const matchedKey = resolveColumnKey(src, def);
    if (matchedKey && !out[matchedKey]) {
      out[matchedKey] = src;
      usedHeaders.add(src);
    }
  }

  // Pass 2: fuzzy substring heuristic for remaining unmapped target fields
  for (const col of def.columns) {
    if (out[col.key]) continue;
    const keyNorm = normalizeHeaderToken(col.key);
    const enNorm = normalizeHeaderToken(col.labelEn);
    for (const src of sourceHeaders) {
      if (usedHeaders.has(src)) continue;
      const srcNorm = normalizeHeaderToken(src);
      if (
        srcNorm &&
        ((keyNorm.length >= 4 && (srcNorm.includes(keyNorm) || keyNorm.includes(srcNorm))) ||
          (enNorm.length >= 5 && (srcNorm.includes(enNorm) || enNorm.includes(srcNorm))))
      ) {
        out[col.key] = src;
        usedHeaders.add(src);
        break;
      }
    }
  }
  return out;
}

function sanitizeFieldMapping(
  rawMapping: Record<string, string> | undefined,
  def: DatasetDefinition
): Record<string, string> | null {
  if (!rawMapping || typeof rawMapping !== 'object' || Array.isArray(rawMapping)) return null;
  const validTargets = new Set(def.columns.map((c) => c.key));
  const clean: Record<string, string> = {};
  for (const [targetKey, sourceCol] of Object.entries(rawMapping)) {
    if (UNSAFE_JSON_KEYS.has(targetKey)) continue;
    if (!validTargets.has(targetKey)) continue;
    if (typeof sourceCol === 'string' && sourceCol.trim()) {
      clean[targetKey] = sourceCol.trim();
    }
  }
  return Object.keys(clean).length > 0 ? clean : null;
}

function applyFieldMappingToRows(
  rows: string[][],
  mapping: Record<string, string>,
  def: DatasetDefinition
): string[][] {
  if (rows.length === 0) return rows;
  const srcHeaders = rows[0];
  const srcIndexMap = new Map<string, number>();
  srcHeaders.forEach((h, idx) => {
    const trimmed = h.trim();
    if (trimmed && !srcIndexMap.has(trimmed)) {
      srcIndexMap.set(trimmed, idx);
    }
    const lower = trimmed.toLowerCase();
    if (lower && !srcIndexMap.has(lower)) {
      srcIndexMap.set(lower, idx);
    }
  });

  const targetCols: { targetKey: string; srcIdx: number }[] = [];
  for (const col of def.columns) {
    const mappedSrc = mapping[col.key];
    if (!mappedSrc) continue;
    const idx = srcIndexMap.get(mappedSrc) ?? srcIndexMap.get(mappedSrc.toLowerCase());
    if (idx !== undefined) {
      targetCols.push({ targetKey: col.key, srcIdx: idx });
    }
  }

  if (targetCols.length === 0) return rows;
  const out: string[][] = [targetCols.map((t) => t.targetKey)];
  for (let r = 1; r < rows.length; r++) {
    const srcRow = rows[r];
    out.push(targetCols.map((t) => (srcRow[t.srcIdx] ?? '').trim()));
  }
  return out;
}

export interface PreviewRowResult {
  dataset: LegacyDatasetKey;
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
  normalized: Record<string, unknown>;
}

export interface DatasetPreviewResult {
  dataset: LegacyDatasetKey;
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
  rows: PreviewRowResult[];
}

export interface ImportPreviewResponse {
  fileName: string;
  fileFormat: MigrationFileFormat;
  detectedMasterWorkbook: boolean;
  duplicateMode: DuplicateMode;
  appliedFieldMapping?: Record<string, string> | null;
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
  sheets: DatasetPreviewResult[];
}

export interface ImportCommitResponse {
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
    dataset: LegacyDatasetKey;
    sheetName: string;
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    errorCount: number;
  }>;
}

interface ParsedSheetRaw {
  dataset: LegacyDatasetKey;
  sheetName: string;
  rows: string[][];
}

export class LegacySisImportService {
  private readonly rules: Decree501RulesService;

  constructor(private readonly db: Database.Database) {
    this.rules = new Decree501RulesService(db);
  }

  getDatasetSummaries() {
    const counts: Record<LegacyDatasetKey, number> = {
      org_programs: (
        this.db.prepare('SELECT COUNT(*) as c FROM academic_programs').get() as { c: number }
      ).c,
      courses: (this.db.prepare('SELECT COUNT(*) as c FROM courses').get() as { c: number }).c,
      staff_users: (
        this.db
          .prepare(
            "SELECT COUNT(DISTINCT u.id) as c FROM users u JOIN user_roles ur ON ur.user_id = u.id WHERE ur.role_code != 'GRADUATE_STUDENT'"
          )
          .get() as { c: number }
      ).c,
      students: (this.db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }).c,
      enrollments_grades: (
        this.db.prepare('SELECT COUNT(*) as c FROM grades').get() as { c: number }
      ).c,
      theses: (this.db.prepare('SELECT COUNT(*) as c FROM theses').get() as { c: number }).c,
      refaq_legacy_theses: (
        this.db.prepare('SELECT COUNT(*) as c FROM theses').get() as { c: number }
      ).c,
      refaq_legacy_students: (
        this.db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }
      ).c,
    };

    const allowedValuesMap: Record<MigrationColumnValidationType, string[]> = {
      degree_track: Object.values(DegreeTrack),
      role_code: Object.values(RoleCode).filter(
        (r) => r !== RoleCode.SYSTEM_ADMIN && r !== RoleCode.GRADUATE_STUDENT
      ),
      scope_level: Object.values(ScopeLevel),
      student_state: Object.values(StudentLifecycleState),
      grade_status: [
        GradeStatus.DRAFT,
        GradeStatus.SUBMITTED_BY_INSTRUCTOR,
        GradeStatus.APPROVED_BY_DEPT,
        GradeStatus.LOCKED_BY_COLLEGE,
      ],
      verdict: Object.values(DefenseVerdict),
      boolean: ['TRUE', 'FALSE'],
    };

    return DATASET_DEFINITIONS.map((d) => ({
      key: d.key,
      order: d.order,
      sheetName: d.sheetName,
      titleAr: d.titleAr,
      titleEn: d.titleEn,
      descriptionAr: d.descriptionAr,
      descriptionEn: d.descriptionEn,
      currentRecordCount: counts[d.key],
      columns: d.columns.map((c) => ({
        key: c.key,
        labelAr: c.labelAr,
        labelEn: c.labelEn,
        required: c.required,
        example: c.example,
        hintAr: c.hintAr,
        hintEn: c.hintEn,
        validationType: c.validationType,
        allowedValues: c.validationType ? allowedValuesMap[c.validationType] : undefined,
      })),
    }));
  }

  async generateCsvTemplate(
    dataset: LegacyDatasetKey,
    locale: 'ar-LY' | 'en-US',
    includeSample: boolean
  ): Promise<{ filename: string; content: Buffer }> {
    const def = DATASET_MAP.get(dataset);
    if (!def) {
      throw new Decree501Error(400, 'INVALID_DATASET', 'نوع البيانات غير معروف.', 'Unknown dataset.');
    }

    const isRefaq = dataset === 'refaq_legacy_theses';
    const delimiter: ',' | ';' = isRefaq ? ';' : ',';
    const headerRow = def.columns.map((c) => (isRefaq ? c.key : `${c.key}${c.required ? ' *' : ''}`));
    const lines = [headerRow.map((h) => csvEscapeWithDelimiter(h, delimiter)).join(delimiter)];
    if (includeSample) {
      lines.push(
        def.columns
          .map((c) => csvEscapeWithDelimiter(def.sampleRow[c.key] ?? '', delimiter))
          .join(delimiter)
      );
    }
    const bom = isRefaq ? '' : '\uFEFF';
    const suffix = locale === 'ar-LY' ? 'ar' : 'en';
    return {
      filename: `alrifaq_sis_template_${def.sheetName.toLowerCase()}_${suffix}.csv`,
      content: Buffer.from(bom + lines.join('\r\n'), 'utf8'),
    };
  }

  async generateJsonTemplate(
    dataset: LegacyDatasetKey,
    locale: 'ar-LY' | 'en-US',
    includeSample: boolean
  ): Promise<{ filename: string; content: Buffer }> {
    const def = DATASET_MAP.get(dataset);
    if (!def) {
      throw new Decree501Error(400, 'INVALID_DATASET', 'نوع البيانات غير معروف.', 'Unknown dataset.');
    }
    const payload = {
      dataset: def.key,
      title: locale === 'ar-LY' ? def.titleAr : def.titleEn,
      decree501SchemaColumns: def.columns.map((c) => ({
        key: c.key,
        required: c.required,
        example: c.example,
      })),
      records: includeSample ? [def.sampleRow] : [],
    };
    const suffix = locale === 'ar-LY' ? 'ar' : 'en';
    return {
      filename: `alrifaq_sis_template_${def.sheetName.toLowerCase()}_${suffix}.json`,
      content: Buffer.from(JSON.stringify(payload, null, 2), 'utf8'),
    };
  }

  async generateXlsxTemplate(
    target: TemplateTargetKey,
    locale: 'ar-LY' | 'en-US',
    includeSample: boolean
  ): Promise<{ filename: string; content: Buffer }> {
    const isAr = locale === 'ar-LY';
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Al-Rifaq Graduate Studies SIS (Decree 501)';
    wb.created = new Date();

    const targetDatasets: DatasetDefinition[] =
      target === 'master_workbook'
        ? DATASET_DEFINITIONS
        : [
            (() => {
              const found = DATASET_MAP.get(target);
              if (!found) {
                throw new Decree501Error(
                  400,
                  'INVALID_DATASET',
                  'نوع القالب غير معروف.',
                  'Unknown template dataset.'
                );
              }
              return found;
            })(),
          ];

    // 1. Reference_Codes sheet (populated from live DB + enums) for Excel dropdown validations
    const refSheet = wb.addWorksheet('Reference_Codes', {
      views: [{ state: 'frozen', ySplit: 1, rightToLeft: isAr }],
    });
    const refHeaders = [
      'StudentLifecycleState',
      'RoleCode',
      'ScopeLevel',
      'GradeStatus',
      'DefenseVerdict',
      'DegreeTrack',
      'BooleanFlag',
      'CollegeCode',
      'CollegeName',
      'DepartmentCode',
      'DepartmentName',
      'ProgramCode',
      'ProgramName',
      'CourseCode',
      'CourseTitle',
      'StaffEmail',
      'StaffName',
      'StudentRegNo',
      'StudentName',
    ];
    const refHeadRow = refSheet.addRow(refHeaders);
    refHeadRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    refHeadRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    refHeadRow.height = 24;

    const colleges = this.db
      .prepare('SELECT code, name_ar, name_en FROM colleges ORDER BY code ASC')
      .all() as { code: string; name_ar: string; name_en: string }[];
    const departments = this.db
      .prepare('SELECT code, name_ar, name_en FROM departments ORDER BY code ASC')
      .all() as { code: string; name_ar: string; name_en: string }[];
    const programs = this.db
      .prepare('SELECT code, name_ar, name_en FROM academic_programs ORDER BY code ASC')
      .all() as { code: string; name_ar: string; name_en: string }[];
    const courses = this.db
      .prepare('SELECT code, title_ar, title_en FROM courses WHERE COALESCE(is_archived, 0) = 0 ORDER BY code ASC')
      .all() as { code: string; title_ar: string; title_en: string }[];
    const staff = this.db
      .prepare(
        `SELECT DISTINCT u.email, u.full_name_ar, u.full_name_en
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         WHERE ur.role_code != 'GRADUATE_STUDENT'
         ORDER BY u.email ASC`
      )
      .all() as { email: string; full_name_ar: string; full_name_en: string }[];
    const students = this.db
      .prepare(
        `SELECT s.registration_no, u.full_name_ar, u.full_name_en
         FROM students s
         JOIN users u ON u.id = s.user_id
         ORDER BY s.registration_no ASC`
      )
      .all() as { registration_no: string; full_name_ar: string; full_name_en: string }[];

    const statesList = Object.values(StudentLifecycleState);
    const rolesList = Object.values(RoleCode);
    const scopesList = Object.values(ScopeLevel);
    const gradeStatusList = [
      GradeStatus.DRAFT,
      GradeStatus.SUBMITTED_BY_INSTRUCTOR,
      GradeStatus.APPROVED_BY_DEPT,
      GradeStatus.LOCKED_BY_COLLEGE,
    ];
    const verdictsList = Object.values(DefenseVerdict);
    const tracksList = Object.values(DegreeTrack);
    const boolsList = ['TRUE', 'FALSE'];

    const maxRefRows = Math.max(
      statesList.length,
      rolesList.length,
      scopesList.length,
      gradeStatusList.length,
      verdictsList.length,
      tracksList.length,
      boolsList.length,
      colleges.length,
      departments.length,
      programs.length,
      courses.length,
      staff.length,
      students.length
    );

    for (let i = 0; i < maxRefRows; i++) {
      refSheet.addRow([
        statesList[i] ?? '',
        rolesList[i] ?? '',
        scopesList[i] ?? '',
        gradeStatusList[i] ?? '',
        verdictsList[i] ?? '',
        tracksList[i] ?? '',
        boolsList[i] ?? '',
        colleges[i]?.code ?? '',
        colleges[i] ? (isAr ? colleges[i].name_ar : colleges[i].name_en) : '',
        departments[i]?.code ?? '',
        departments[i] ? (isAr ? departments[i].name_ar : departments[i].name_en) : '',
        programs[i]?.code ?? '',
        programs[i] ? (isAr ? programs[i].name_ar : programs[i].name_en) : '',
        courses[i]?.code ?? '',
        courses[i] ? (isAr ? courses[i].title_ar : courses[i].title_en) : '',
        staff[i]?.email ?? '',
        staff[i] ? (isAr ? staff[i].full_name_ar : staff[i].full_name_en) : '',
        students[i]?.registration_no ?? '',
        students[i] ? (isAr ? students[i].full_name_ar : students[i].full_name_en) : '',
      ]);
    }
    refSheet.columns.forEach((col) => {
      col.width = 26;
    });

    const validationRanges: Record<NonNullable<ColumnSpec['validationType']>, string> = {
      student_state: `Reference_Codes!$A$2:$A$${statesList.length + 1}`,
      role_code: `Reference_Codes!$B$2:$B$${rolesList.length + 1}`,
      scope_level: `Reference_Codes!$C$2:$C$${scopesList.length + 1}`,
      grade_status: `Reference_Codes!$D$2:$D$${gradeStatusList.length + 1}`,
      verdict: `Reference_Codes!$E$2:$E$${verdictsList.length + 1}`,
      degree_track: `Reference_Codes!$F$2:$F$${tracksList.length + 1}`,
      boolean: `Reference_Codes!$G$2:$G$${boolsList.length + 1}`,
    };

    // 2. Build each data sheet
    for (const def of targetDatasets) {
      const ws = wb.addWorksheet(def.sheetName, {
        views: [{ state: 'frozen', ySplit: 1, rightToLeft: isAr }],
      });

      const headers = def.columns.map((c) =>
        `${c.key}${c.required ? ' *' : ''} | ${isAr ? c.labelAr : c.labelEn}`
      );
      const headerRow = ws.addRow(headers);
      headerRow.height = 28;
      headerRow.eachCell((cell, colNumber) => {
        const spec = def.columns[colNumber - 1];
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: spec?.required ? 'FF065F46' : 'FF334155' },
        };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        cell.border = {
          bottom: { style: 'medium', color: { argb: 'FF022C22' } },
        };
        if (spec) {
          cell.note = `${isAr ? spec.labelAr : spec.labelEn} (${spec.required ? (isAr ? 'إلزامي' : 'Required') : isAr ? 'اختياري' : 'Optional'})\n${isAr ? spec.hintAr : spec.hintEn}\nExample: ${spec.example}`;
        }
      });

      def.columns.forEach((col, idx) => {
        const wsCol = ws.getColumn(idx + 1);
        wsCol.width = col.width ?? 22;
        if (
          ['national_id', 'nationalId', 'phone_number', 'phone', 'registration_no', 'studentNumber'].includes(
            col.key
          )
        ) {
          // Force text format so Excel preserves 12-digit National IDs and leading zeros in phone numbers.
          wsCol.numFmt = '@';
        }
        if (col.validationType) {
          const formula = validationRanges[col.validationType];
          for (let r = 2; r <= 301; r++) {
            ws.getCell(r, idx + 1).dataValidation = {
              type: 'list',
              allowBlank: !col.required,
              formulae: [formula],
              showErrorMessage: true,
              errorTitle: isAr ? 'قيمة غير صالحة' : 'Invalid Value',
              error: isAr
                ? 'يرجى اختيار قيمة معتمدة من القائمة المنسدلة أو ورقة Reference_Codes.'
                : 'Please pick a valid option from the dropdown list.',
            };
          }
        }
      });

      if (includeSample) {
        const sampleValues = def.columns.map((c) => def.sampleRow[c.key] ?? '');
        const sampleRow = ws.addRow(sampleValues);
        sampleRow.font = { color: { argb: 'FF1E293B' }, size: 10 };
        sampleRow.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' },
        };
      }
    }

    // 3. Instructions & Field Dictionary sheet
    const instSheet = wb.addWorksheet(isAr ? 'Instructions_التعليمات' : 'Instructions', {
      views: [{ state: 'frozen', ySplit: 1, rightToLeft: isAr }],
    });
    const instHeader = instSheet.addRow(
      isAr
        ? ['ترتيب الاستيراد', 'اسم الورقة', 'العمود (المفتاح)', 'إلزامي؟', 'مثال', 'الشرح وقواعد القرار 501']
        : ['Order', 'Sheet Name', 'Column Key', 'Required', 'Example', 'Description & Decree 501 Rule']
    );
    instHeader.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    instHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF065F46' } };
    instHeader.height = 26;

    for (const def of targetDatasets) {
      for (const col of def.columns) {
        instSheet.addRow([
          def.order,
          def.sheetName,
          col.key,
          col.required ? (isAr ? 'نعم *' : 'YES *') : isAr ? 'لا' : 'Optional',
          col.example,
          isAr ? col.hintAr : col.hintEn,
        ]);
      }
    }
    instSheet.getColumn(1).width = 12;
    instSheet.getColumn(2).width = 22;
    instSheet.getColumn(3).width = 26;
    instSheet.getColumn(4).width = 12;
    instSheet.getColumn(5).width = 30;
    instSheet.getColumn(6).width = 58;

    // Order sheets so data sheets appear first, then Instructions, then Reference_Codes
    wb.worksheets.sort((a, b) => {
      const rank = (name: string) => {
        if (name.startsWith('Instructions')) return 90;
        if (name === 'Reference_Codes') return 99;
        return 10;
      };
      return rank(a.name) - rank(b.name);
    });

    const outBuf = Buffer.from(await wb.xlsx.writeBuffer());
    const suffix = isAr ? 'ar' : 'en';
    const filename =
      target === 'master_workbook'
        ? `alrifaq_sis_legacy_migration_master_${suffix}.xlsx`
        : `alrifaq_sis_template_${targetDatasets[0].sheetName.toLowerCase()}_${suffix}.xlsx`;

    return { filename, content: outBuf };
  }

  private async extractSheetsFromUpload(params: {
    fileName: string;
    contentBase64: string;
    requestedDataset?: LegacyDatasetKey | 'AUTO';
    sheetName?: string;
    fieldMapping?: Record<string, string>;
  }): Promise<{
    fileFormat: MigrationFileFormat;
    detectedMasterWorkbook: boolean;
    appliedFieldMapping: Record<string, string> | null;
    sheets: ParsedSheetRaw[];
  }> {
    const cleanB64 = params.contentBase64.includes(',')
      ? params.contentBase64.split(',').pop() || ''
      : params.contentBase64;
    const buf = Buffer.from(cleanB64, 'base64');
    if (buf.length === 0) {
      throw new Decree501Error(400, 'EMPTY_FILE', 'الملف المرفوع فارغ.', 'Uploaded file is empty.');
    }
    if (buf.length > MAX_DECODED_BYTES) {
      throw new Decree501Error(
        413,
        'FILE_TOO_LARGE',
        'حجم الملف يتجاوز الحد الأقصى المسموح به (10 ميجابايت).',
        'Uploaded file exceeds the 10 MB size limit.'
      );
    }

    const lowerName = params.fileName.toLowerCase();
    const isZipMagic = buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b;
    const textHead = buf.slice(0, 64).toString('utf8').replace(/^\uFEFF/, '').trimStart();
    const isJson =
      lowerName.endsWith('.json') ||
      (!lowerName.endsWith('.xlsx') &&
        !lowerName.endsWith('.csv') &&
        !isZipMagic &&
        (textHead.startsWith('[') || textHead.startsWith('{')));
    const isCsv =
      !isJson &&
      (lowerName.endsWith('.csv') || (!lowerName.endsWith('.xlsx') && !isZipMagic));

    if (isJson) {
      const jsonParsed = parseJsonRows(buf.toString('utf8'));
      const headerRow = jsonParsed.rows[0] ?? [];
      let resolvedKey: LegacyDatasetKey | null =
        params.requestedDataset && params.requestedDataset !== 'AUTO'
          ? params.requestedDataset
          : jsonParsed.datasetHint ?? matchDatasetByHeaders(headerRow);
      if (!resolvedKey) {
        throw new Decree501Error(
          400,
          'DATASET_REQUIRED_FOR_JSON',
          'لم يتم التعرف تلقائياً على حقول ملف JSON. يرجى تحديد نوع المخطط ومطابقة الأعمدة.',
          'Could not auto-detect JSON schema. Select the target dataset and configure field mapping.'
        );
      }
      const def = DATASET_MAP.get(resolvedKey);
      if (!def) {
        throw new Decree501Error(400, 'INVALID_DATASET', 'نوع البيانات غير صالح.', 'Invalid dataset.');
      }
      const cleanMap = sanitizeFieldMapping(params.fieldMapping, def);
      const mappedRows = cleanMap
        ? applyFieldMappingToRows(jsonParsed.rows, cleanMap, def)
        : jsonParsed.rows;
      return {
        fileFormat: 'json',
        detectedMasterWorkbook: false,
        appliedFieldMapping: cleanMap,
        sheets: [{ dataset: def.key, sheetName: def.sheetName, rows: mappedRows }],
      };
    }

    if (isCsv) {
      const rawRows = parseCsvRows(buf.toString('utf8'));
      if (rawRows.length > MAX_ROWS_PER_SHEET + 1) {
        throw new Decree501Error(
          400,
          'TOO_MANY_ROWS',
          `يتجاوز الملف الحد الأقصى (${MAX_ROWS_PER_SHEET} صف).`,
          `File exceeds maximum row limit (${MAX_ROWS_PER_SHEET}).`
        );
      }
      const resolvedKey: LegacyDatasetKey | null =
        params.requestedDataset && params.requestedDataset !== 'AUTO'
          ? params.requestedDataset
          : matchDatasetByHeaders(rawRows[0] ?? []);
      if (!resolvedKey) {
        throw new Decree501Error(
          400,
          'DATASET_REQUIRED_FOR_CSV',
          'لم يتم التعرف تلقائياً على ترويسة ملف CSV. يرجى اختيار نوع البيانات ومطابقة الحقول.',
          'Could not auto-detect CSV headers. Please select the target dataset and map fields.'
        );
      }
      const def = DATASET_MAP.get(resolvedKey);
      if (!def) {
        throw new Decree501Error(400, 'INVALID_DATASET', 'نوع البيانات غير صالح.', 'Invalid dataset.');
      }
      const cleanMap = sanitizeFieldMapping(params.fieldMapping, def);
      const mappedRows = cleanMap ? applyFieldMappingToRows(rawRows, cleanMap, def) : rawRows;
      return {
        fileFormat: 'csv',
        detectedMasterWorkbook: false,
        appliedFieldMapping: cleanMap,
        sheets: [{ dataset: def.key, sheetName: def.sheetName, rows: mappedRows }],
      };
    }

    if (!isZipMagic) {
      throw new Decree501Error(
        400,
        'UNSUPPORTED_EXCEL_FORMAT',
        'يرجى رفع ملف بصيغة .csv أو .json أو .xlsx.',
        'Please upload a valid .csv, .json, or .xlsx file.'
      );
    }

    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buf as unknown as ArrayBuffer);
    } catch {
      throw new Decree501Error(
        400,
        'CORRUPT_XLSX',
        'تعذر قراءة ملف Excel (.xlsx). تأكد من سلامة الملف.',
        'Could not parse .xlsx workbook. Ensure the file is a valid Excel workbook.'
      );
    }

    const ignoredNames = new Set(['reference_codes', 'instructions', 'instructions_التعليمات']);
    const dataWorksheets = wb.worksheets.filter(
      (ws) => !ignoredNames.has(ws.name.trim().toLowerCase())
    );
    if (dataWorksheets.length === 0) {
      throw new Decree501Error(
        400,
        'NO_DATA_SHEETS',
        'لم يتم العثور على أوراق بيانات داخل ملف Excel.',
        'No data worksheets were found in the uploaded workbook.'
      );
    }
    if (dataWorksheets.length > MAX_SHEETS_PER_WORKBOOK) {
      throw new Decree501Error(
        400,
        'TOO_MANY_SHEETS',
        `يتجاوز ملف Excel الحد الأقصى لعدد الأوراق (${MAX_SHEETS_PER_WORKBOOK}).`,
        `Workbook exceeds maximum sheet limit (${MAX_SHEETS_PER_WORKBOOK}).`
      );
    }

    const worksheetToRows = (ws: ExcelJS.Worksheet): string[][] => {
      const out: string[][] = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        if (out.length > MAX_ROWS_PER_SHEET + 1) {
          throw new Decree501Error(
            400,
            'TOO_MANY_ROWS',
            `الورقة (${ws.name}) تتجاوز الحد الأقصى (${MAX_ROWS_PER_SHEET} صف).`,
            `Worksheet ${ws.name} exceeds maximum row limit (${MAX_ROWS_PER_SHEET}).`
          );
        }
        const vals: string[] = [];
        const maxCol = Math.max(row.cellCount, 1);
        if (maxCol > MAX_COLUMNS_PER_SHEET) {
          throw new Decree501Error(
            400,
            'TOO_MANY_COLUMNS',
            `الورقة (${ws.name}) تتجاوز الحد الأقصى للأعمدة (${MAX_COLUMNS_PER_SHEET}).`,
            `Worksheet ${ws.name} exceeds maximum column limit (${MAX_COLUMNS_PER_SHEET}).`
          );
        }
        for (let c = 1; c <= maxCol; c++) {
          vals.push(cellToString(row.getCell(c).value));
        }
        if (vals.some((v) => v !== '')) out.push(vals);
      });
      return out;
    };

    const matchSheetDataset = (wsName: string, headerRow: string[]): LegacyDatasetKey | null => {
      const n = wsName.trim().toLowerCase();
      for (const def of DATASET_DEFINITIONS) {
        if (n === def.sheetName.toLowerCase() || n === def.key) return def.key;
      }
      return matchDatasetByHeaders(headerRow);
    };

    if (params.requestedDataset && params.requestedDataset !== 'AUTO') {
      const def = DATASET_MAP.get(params.requestedDataset);
      if (!def) {
        throw new Decree501Error(400, 'INVALID_DATASET', 'نوع البيانات غير صالح.', 'Invalid dataset.');
      }
      const requestedSheetName = params.sheetName?.trim();
      const targetWs =
        (requestedSheetName
          ? dataWorksheets.find((ws) => ws.name.trim() === requestedSheetName)
          : undefined) ??
        dataWorksheets.find((ws) => ws.name.trim().toLowerCase() === def.sheetName.toLowerCase()) ??
        dataWorksheets.find((ws) => {
          const rows = worksheetToRows(ws);
          return rows.length > 0 && matchSheetDataset(ws.name, rows[0]) === def.key;
        }) ??
        dataWorksheets[0];
      const rawRows = worksheetToRows(targetWs);
      if (rawRows.length > MAX_ROWS_PER_SHEET + 1) {
        throw new Decree501Error(
          400,
          'TOO_MANY_ROWS',
          `يتجاوز الملف الحد الأقصى (${MAX_ROWS_PER_SHEET} صف).`,
          `Worksheet exceeds maximum row limit (${MAX_ROWS_PER_SHEET}).`
        );
      }
      const cleanMap = sanitizeFieldMapping(params.fieldMapping, def);
      const mappedRows = cleanMap ? applyFieldMappingToRows(rawRows, cleanMap, def) : rawRows;
      return {
        fileFormat: 'xlsx',
        detectedMasterWorkbook: false,
        appliedFieldMapping: cleanMap,
        sheets: [{ dataset: def.key, sheetName: targetWs.name, rows: mappedRows }],
      };
    }

    // AUTO mode: match all recognized sheets and order them 1 -> 8
    const matchedSheets: ParsedSheetRaw[] = [];
    for (const ws of dataWorksheets) {
      const rows = worksheetToRows(ws);
      if (rows.length <= 1) continue; // skip untouched empty template sheets
      const ds = matchSheetDataset(ws.name, rows[0]);
      if (ds) {
        if (rows.length > MAX_ROWS_PER_SHEET + 1) {
          throw new Decree501Error(
            400,
            'TOO_MANY_ROWS',
            `الورقة (${ws.name}) تتجاوز الحد الأقصى (${MAX_ROWS_PER_SHEET} صف).`,
            `Worksheet ${ws.name} exceeds maximum row limit (${MAX_ROWS_PER_SHEET}).`
          );
        }
        matchedSheets.push({ dataset: ds, sheetName: ws.name, rows });
      }
    }

    if (matchedSheets.length === 0) {
      // Fallback: if single sheet with headers only or unrecognized name, try matching header row on first sheet
      const firstWs = dataWorksheets[0];
      const rows = worksheetToRows(firstWs);
      if (rows.length > 0) {
        const ds = matchSheetDataset(firstWs.name, rows[0]);
        if (ds) {
          matchedSheets.push({ dataset: ds, sheetName: firstWs.name, rows });
        }
      }
    }

    if (matchedSheets.length === 0) {
      throw new Decree501Error(
        400,
        'NO_MATCHING_TEMPLATE_SHEETS',
        'لم يتم التعرف على أعمدة أي قالب مدعوم أو لم تحتوي الأوراق على صفوف بيانات.',
        'No recognized template sheets with data rows were found in the workbook.'
      );
    }

    matchedSheets.sort(
      (a, b) => (DATASET_MAP.get(a.dataset)?.order ?? 99) - (DATASET_MAP.get(b.dataset)?.order ?? 99)
    );

    return {
      fileFormat: 'xlsx',
      detectedMasterWorkbook: matchedSheets.length > 1,
      appliedFieldMapping: null,
      sheets: matchedSheets,
    };
  }

  private async loadTabularInspectionRows(params: {
    fileName: string;
    contentBase64: string;
    requestedDataset?: LegacyDatasetKey | 'AUTO';
    sheetName?: string;
  }): Promise<{
    fileFormat: MigrationFileFormat;
    detectedDelimiter?: ',' | ';';
    activeSheetName?: string;
    sheetNames: string[];
    datasetHint: LegacyDatasetKey | null;
    rows: string[][];
  }> {
    const cleanB64 = params.contentBase64.includes(',')
      ? params.contentBase64.split(',').pop() || ''
      : params.contentBase64;
    const buf = Buffer.from(cleanB64, 'base64');
    if (buf.length === 0) {
      throw new Decree501Error(400, 'EMPTY_FILE', 'الملف المرفوع فارغ.', 'Uploaded file is empty.');
    }
    if (buf.length > MAX_DECODED_BYTES) {
      throw new Decree501Error(
        413,
        'FILE_TOO_LARGE',
        'حجم الملف يتجاوز الحد الأقصى المسموح به (10 ميجابايت).',
        'Uploaded file exceeds the 10 MB size limit.'
      );
    }

    const lowerName = params.fileName.toLowerCase();
    const isZipMagic = buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b;
    const textHead = buf.slice(0, 64).toString('utf8').replace(/^\uFEFF/, '').trimStart();
    const isJson =
      lowerName.endsWith('.json') ||
      (!lowerName.endsWith('.xlsx') &&
        !lowerName.endsWith('.csv') &&
        !isZipMagic &&
        (textHead.startsWith('[') || textHead.startsWith('{')));
    const isCsv =
      !isJson &&
      (lowerName.endsWith('.csv') || (!lowerName.endsWith('.xlsx') && !isZipMagic));

    let fileFormat: MigrationFileFormat = 'xlsx';
    let rows: string[][] = [];
    let sheetNames: string[] = [];
    let datasetHint: LegacyDatasetKey | null = null;
    let detectedDelimiter: ',' | ';' | undefined;
    let activeSheetName: string | undefined;

    if (isJson) {
      fileFormat = 'json';
      const parsed = parseJsonRows(buf.toString('utf8'));
      rows = parsed.rows;
      datasetHint = parsed.datasetHint ?? null;
      sheetNames = ['JSON'];
      activeSheetName = 'JSON';
    } else if (isCsv) {
      fileFormat = 'csv';
      const utf8Text = buf.toString('utf8').replace(/^\uFEFF/, '');
      const firstLine = utf8Text.split(/\r?\n/, 1)[0] ?? '';
      const commaCount = (firstLine.match(/,/g) ?? []).length;
      const semiCount = (firstLine.match(/;/g) ?? []).length;
      detectedDelimiter = semiCount > commaCount ? ';' : ',';
      rows = parseCsvRows(utf8Text);
      sheetNames = ['CSV'];
      activeSheetName = 'CSV';
    } else if (isZipMagic) {
      fileFormat = 'xlsx';
      const wb = new ExcelJS.Workbook();
      try {
        await wb.xlsx.load(buf as unknown as ArrayBuffer);
      } catch {
        throw new Decree501Error(
          400,
          'CORRUPT_XLSX',
          'تعذر قراءة ملف Excel (.xlsx).',
          'Could not parse .xlsx workbook.'
        );
      }
      const ignoredNames = new Set(['reference_codes', 'instructions', 'instructions_التعليمات']);
      const dataSheets = wb.worksheets.filter((ws) => !ignoredNames.has(ws.name.trim().toLowerCase()));
      sheetNames = dataSheets.map((ws) => ws.name);
      const requestedSheetName = params.sheetName?.trim();
      const preferredSheet =
        (requestedSheetName
          ? dataSheets.find((ws) => ws.name.trim() === requestedSheetName)
          : undefined) ??
        (params.requestedDataset && params.requestedDataset !== 'AUTO'
          ? dataSheets.find(
              (ws) =>
                ws.name.trim().toLowerCase() ===
                DATASET_MAP.get(params.requestedDataset as LegacyDatasetKey)?.sheetName.toLowerCase()
            )
          : undefined) ??
        dataSheets.find((ws) => ws.actualRowCount > 1) ??
        dataSheets[0];

      if (preferredSheet) {
        activeSheetName = preferredSheet.name;
        preferredSheet.eachRow({ includeEmpty: false }, (row) => {
          if (rows.length > MAX_ROWS_PER_SHEET + 1) return;
          const vals: string[] = [];
          const maxCol = Math.min(Math.max(row.cellCount, 1), MAX_COLUMNS_PER_SHEET);
          for (let c = 1; c <= maxCol; c++) {
            vals.push(cellToString(row.getCell(c).value));
          }
          if (vals.some((v) => v !== '')) rows.push(vals);
        });
      }
    } else {
      throw new Decree501Error(
        400,
        'UNSUPPORTED_FILE_FORMAT',
        'يرجى رفع ملف بصيغة .csv أو .json أو .xlsx.',
        'Unsupported file format. Upload .csv, .json, or .xlsx.'
      );
    }

    return { fileFormat, detectedDelimiter, activeSheetName, sheetNames, datasetHint, rows };
  }

  async inspectUpload(params: {
    fileName: string;
    contentBase64: string;
    requestedDataset?: LegacyDatasetKey | 'AUTO';
    sheetName?: string;
  }): Promise<MigrationInspectResponse> {
    const loaded = await this.loadTabularInspectionRows(params);
    const headerRow = (loaded.rows[0] ?? []).map((h, i) => h.trim() || `col_${i + 1}`);
    const dataRows = loaded.rows.slice(1);

    const sourceColumns: MigrationInspectColumn[] = headerRow.map((name, colIdx) => {
      const sampleValues: string[] = [];
      let nonEmptyCount = 0;
      for (const r of dataRows) {
        const val = (r[colIdx] ?? '').trim();
        if (val) {
          nonEmptyCount += 1;
          if (sampleValues.length < 3 && !sampleValues.includes(val)) {
            sampleValues.push(val.slice(0, 80));
          }
        }
      }
      return { name, sampleValues, nonEmptyCount };
    });

    const suggestedMappingsByDataset = {} as Record<LegacyDatasetKey, Record<string, string>>;
    for (const def of DATASET_DEFINITIONS) {
      suggestedMappingsByDataset[def.key] = suggestMappingForDataset(headerRow, def);
    }

    const detectedDataset =
      (params.requestedDataset && params.requestedDataset !== 'AUTO'
        ? params.requestedDataset
        : loaded.datasetHint ?? matchDatasetByHeaders(headerRow)) ?? null;

    return {
      fileName: params.fileName,
      fileFormat: loaded.fileFormat,
      detectedDelimiter: loaded.detectedDelimiter,
      activeSheetName: loaded.activeSheetName,
      detectedDataset,
      totalRows: dataRows.length,
      sheetNames: loaded.sheetNames,
      sourceColumns,
      suggestedMappingsByDataset,
    };
  }

  async validateSchemaMapping(params: {
    fileName: string;
    contentBase64: string;
    dataset: LegacyDatasetKey;
    sheetName?: string;
    fieldMapping?: Record<string, string>;
  }): Promise<SchemaMappingValidationReport> {
    const def = DATASET_MAP.get(params.dataset);
    if (!def) {
      throw new Decree501Error(
        400,
        'INVALID_DATASET',
        'المخطط المستهدف غير معروف.',
        'Unknown target Decree 501 schema.'
      );
    }

    const loaded = await this.loadTabularInspectionRows({
      fileName: params.fileName,
      contentBase64: params.contentBase64,
      requestedDataset: params.dataset,
      sheetName: params.sheetName,
    });
    const headerRow = (loaded.rows[0] ?? []).map((h, i) => h.trim() || `col_${i + 1}`);
    const dataRows = loaded.rows.slice(1);

    const headerIndexMap = new Map<string, number>();
    headerRow.forEach((h, idx) => {
      if (!headerIndexMap.has(h)) headerIndexMap.set(h, idx);
      const lower = h.toLowerCase();
      if (!headerIndexMap.has(lower)) headerIndexMap.set(lower, idx);
    });

    const effectiveMapping: Record<string, string> =
      sanitizeFieldMapping(params.fieldMapping, def) ??
      suggestMappingForDataset(headerRow, def);

    // Detect duplicate source column mappings
    const sourceToTargets = new Map<string, string[]>();
    for (const col of def.columns) {
      const src = effectiveMapping[col.key];
      if (!src) continue;
      const list = sourceToTargets.get(src) ?? [];
      list.push(col.key);
      sourceToTargets.set(src, list);
    }
    const duplicateMappings: SchemaMappingDuplicateConflict[] = [];
    for (const [sourceColumn, targetKeys] of sourceToTargets.entries()) {
      if (targetKeys.length > 1) {
        duplicateMappings.push({ sourceColumn, targetKeys });
      }
    }

    const mappedSourcesSet = new Set(Object.values(effectiveMapping).filter(Boolean));
    const unmappedSourceColumns = headerRow.filter((h) => !mappedSourcesSet.has(h));

    // Preload live reference sets for instant FK coverage diagnostics
    const knownDepts = new Set(
      (this.db.prepare('SELECT code, id FROM departments').all() as { code: string; id: string }[])
        .flatMap((r) => [r.code.trim().toUpperCase(), r.id.trim().toUpperCase()])
    );
    const knownColleges = new Set(
      (this.db.prepare('SELECT code, id FROM colleges').all() as { code: string; id: string }[])
        .flatMap((r) => [r.code.trim().toUpperCase(), r.id.trim().toUpperCase()])
    );
    const knownPrograms = new Set(
      (
        this.db
          .prepare('SELECT code, id FROM academic_programs')
          .all() as { code: string; id: string }[]
      ).flatMap((r) => [r.code.trim().toUpperCase(), r.id.trim().toUpperCase()])
    );
    const knownCourses = new Set(
      (this.db.prepare('SELECT code, id FROM courses').all() as { code: string; id: string }[])
        .flatMap((r) => [r.code.trim().toUpperCase(), r.id.trim().toUpperCase()])
    );
    const knownStudents = new Set(
      (
        this.db
          .prepare('SELECT registration_no FROM students')
          .all() as { registration_no: string }[]
      ).map((r) => r.registration_no.trim().toUpperCase())
    );
    const academicParams = getAcademicParameters(this.db);

    const missingRequiredKeys: string[] = [];
    const columnChecks: SchemaMappingColumnCheck[] = [];
    const blockingIssuesAr: string[] = [];
    const blockingIssuesEn: string[] = [];
    const warningsAr: string[] = [];
    const warningsEn: string[] = [];

    if (duplicateMappings.length > 0) {
      for (const dup of duplicateMappings) {
        blockingIssuesAr.push(
          `تعارض ربط: العمود المصدري "${dup.sourceColumn}" مربوط لأكثر من حقل (${dup.targetKeys.join('، ')}).`
        );
        blockingIssuesEn.push(
          `Duplicate mapping: source column "${dup.sourceColumn}" is assigned to multiple target fields (${dup.targetKeys.join(', ')}).`
        );
      }
    }

    const gradeStatusIdx = (() => {
      const s = effectiveMapping.grade_status;
      return s ? headerIndexMap.get(s) ?? headerIndexMap.get(s.toLowerCase()) : undefined;
    })();

    for (const col of def.columns) {
      const mappedSource = effectiveMapping[col.key] ?? null;
      const srcIdx = mappedSource
        ? headerIndexMap.get(mappedSource) ?? headerIndexMap.get(mappedSource.toLowerCase())
        : undefined;

      if (!mappedSource || srcIdx === undefined) {
        if (col.required) {
          missingRequiredKeys.push(col.key);
        }
        columnChecks.push({
          targetKey: col.key,
          labelAr: col.labelAr,
          labelEn: col.labelEn,
          required: col.required,
          sourceColumn: null,
          status: col.required ? 'UNMAPPED_REQUIRED' : 'UNMAPPED_OPTIONAL',
          totalDataRows: dataRows.length,
          validCount: 0,
          emptyCount: dataRows.length,
          errorCount: 0,
          warningCount: 0,
          sampleIssues: [],
        });
        continue;
      }

      let validCount = 0;
      let emptyCount = 0;
      let errorCount = 0;
      let warningCount = 0;
      let referenceMatchedCount: number | undefined;
      let referenceMissingCount: number | undefined;
      const missingRefSet = new Set<string>();
      const sampleIssues: SchemaMappingSampleIssue[] = [];

      const pushIssue = (
        rowNumber: number,
        value: string,
        severity: 'ERROR' | 'WARNING',
        reasonAr: string,
        reasonEn: string
      ) => {
        if (severity === 'ERROR') errorCount += 1;
        else warningCount += 1;
        if (sampleIssues.length < 5) {
          sampleIssues.push({
            rowNumber,
            value: value.slice(0, 60),
            severity,
            reasonAr,
            reasonEn,
          });
        }
      };

      const checkForeignRef = (valUpper: string, refSet: Set<string>, labelAr: string, labelEn: string, rowNumber: number) => {
        referenceMatchedCount = referenceMatchedCount ?? 0;
        referenceMissingCount = referenceMissingCount ?? 0;
        if (refSet.has(valUpper)) {
          referenceMatchedCount += 1;
        } else {
          referenceMissingCount += 1;
          if (missingRefSet.size < 5) missingRefSet.add(valUpper);
          pushIssue(
            rowNumber,
            valUpper,
            'WARNING',
            `${labelAr} (${valUpper}) غير مسجل حالياً في قاعدة البيانات.`,
            `${labelEn} (${valUpper}) does not yet exist in the target table.`
          );
        }
      };

      for (let i = 0; i < dataRows.length; i++) {
        const row = dataRows[i];
        const rowNumber = i + 2;
        const rawVal = (row[srcIdx] ?? '').trim();

        if (!rawVal) {
          emptyCount += 1;
          if (col.required) {
            pushIssue(
              rowNumber,
              '',
              'ERROR',
              `قيمة إلزامية فارغة في العمود (${col.labelAr}).`,
              `Required value missing for ${col.key}.`
            );
          } else if (
            def.key === 'enrollments_grades' &&
            col.key === 'decree_ref' &&
            gradeStatusIdx !== undefined &&
            (row[gradeStatusIdx] ?? '').trim().toUpperCase() === GradeStatus.LOCKED_BY_COLLEGE
          ) {
            pushIssue(
              rowNumber,
              '',
              'ERROR',
              'مرجع القرار إلزامي عندما تكون حالة الدرجة LOCKED_BY_COLLEGE.',
              'decree_ref is required when grade_status is LOCKED_BY_COLLEGE.'
            );
          }
          continue;
        }

        let rowHadError = false;

        if (col.validationType === 'degree_track') {
          if (def.key === 'refaq_legacy_theses' || def.key === 'refaq_legacy_students') {
            if (!parseDegreeLevel(rawVal).valid) {
              rowHadError = true;
              pushIssue(rowNumber, rawVal, 'ERROR', 'درجة علمية غير معروفة.', 'Unrecognized degree level.');
            }
          } else if (!VALID_DEGREE_TRACKS.has(rawVal.toUpperCase())) {
            rowHadError = true;
            pushIssue(
              rowNumber,
              rawVal,
              'ERROR',
              'المسار يجب أن يكون HIGH_DIPLOMA_MASTERS أو DOCTORATE.',
              'Expected HIGH_DIPLOMA_MASTERS or DOCTORATE.'
            );
          }
        } else if (col.validationType === 'role_code') {
          const upperRole = rawVal.toUpperCase();
          if (!VALID_ROLE_CODES.has(upperRole)) {
            rowHadError = true;
            pushIssue(rowNumber, rawVal, 'ERROR', 'رمز دور وظيفي غير معروف.', 'Invalid role_code enum.');
          } else if (
            upperRole === RoleCode.SYSTEM_ADMIN ||
            upperRole === RoleCode.GRADUATE_STUDENT
          ) {
            rowHadError = true;
            pushIssue(
              rowNumber,
              rawVal,
              'ERROR',
              'محظور استيراد أدوار SYSTEM_ADMIN أو GRADUATE_STUDENT في جدول الكادر.',
              'SYSTEM_ADMIN and GRADUATE_STUDENT roles are blocked in Faculty Roster import.'
            );
          }
        } else if (col.validationType === 'scope_level') {
          if (!VALID_SCOPE_LEVELS.has(rawVal.toUpperCase())) {
            rowHadError = true;
            pushIssue(
              rowNumber,
              rawVal,
              'ERROR',
              'مستوى النطاق غير صالح (UNIVERSITY/COLLEGE/DEPARTMENT/COURSE/THESIS).',
              'Invalid scope_level enum.'
            );
          }
        } else if (col.validationType === 'student_state') {
          if (!VALID_STUDENT_STATES.has(rawVal.toUpperCase())) {
            rowHadError = true;
            pushIssue(
              rowNumber,
              rawVal,
              'ERROR',
              'الحالة الأكاديمية ليست ضمن المراحل الـ 16 للقرار 501.',
              'Invalid Decree 501 StudentLifecycleState.'
            );
          }
        } else if (col.validationType === 'grade_status') {
          if (!VALID_GRADE_STATUSES.has(rawVal.toUpperCase())) {
            rowHadError = true;
            pushIssue(
              rowNumber,
              rawVal,
              'ERROR',
              'حالة الدرجة غير صالحة (DRAFT / SUBMITTED_BY_INSTRUCTOR / APPROVED_BY_DEPT / LOCKED_BY_COLLEGE).',
              'Invalid grade_status enum.'
            );
          }
        } else if (col.validationType === 'verdict') {
          if (!VALID_VERDICTS.has(rawVal.toUpperCase())) {
            rowHadError = true;
            pushIssue(rowNumber, rawVal, 'ERROR', 'قرار لجنة مناقشة غير معروف.', 'Invalid DefenseVerdict enum.');
          }
        } else if (col.validationType === 'boolean') {
          if (!parseBool(rawVal, false).valid) {
            rowHadError = true;
            pushIssue(rowNumber, rawVal, 'ERROR', 'قيمة منطقية غير صالحة (TRUE/FALSE).', 'Expected TRUE or FALSE.');
          }
        }

        // Email syntax checks
        if (
          ['email', 'instructor_email', 'primary_supervisor_email', 'co_supervisor_email'].includes(
            col.key
          )
        ) {
          if (!isValidEmail(rawVal)) {
            rowHadError = true;
            pushIssue(rowNumber, rawVal, 'ERROR', 'صيغة البريد الإلكتروني غير صالحة.', 'Invalid email format.');
          }
        }

        // Numeric & Decree 501 threshold checks
        const num = parseNum(rawVal);
        if (col.key === 'required_credits') {
          if (num === null || num < 12 || num > 90) {
            rowHadError = true;
            pushIssue(rowNumber, rawVal, 'ERROR', 'الوحدات المطلوبة يجب أن تكون 12–90.', 'Must be 12–90 credits.');
          }
        } else if (col.key === 'credits') {
          if (num === null || num < 1 || num > 12) {
            rowHadError = true;
            pushIssue(rowNumber, rawVal, 'ERROR', 'وحدات المقرر يجب أن تكون بين 1 و 12.', 'Credits must be 1–12.');
          }
        } else if (col.key === 'midterm_score' || col.key === 'research_activity') {
          if (num === null || num < 0 || num > 20) {
            rowHadError = true;
            pushIssue(rowNumber, rawVal, 'ERROR', 'الدرجة يجب أن تكون بين 0 و 20.', 'Score must be 0–20.');
          }
        } else if (col.key === 'final_exam_score') {
          if (num === null || num < 0 || num > 60) {
            rowHadError = true;
            pushIssue(rowNumber, rawVal, 'ERROR', 'الدرجة النهائية يجب أن تكون بين 0 و 60.', 'Final score must be 0–60.');
          }
        } else if (col.key === 'absence_percentage') {
          if (num === null || num < 0 || num > 100) {
            rowHadError = true;
            pushIssue(rowNumber, rawVal, 'ERROR', 'نسبة الغياب يجب أن تكون 0–100%.', 'Absence % must be 0–100.');
          } else if (num > academicParams.maxAbsencePct) {
            pushIssue(
              rowNumber,
              rawVal,
              'WARNING',
              `تجاوز حد الغياب (${academicParams.maxAbsencePct}%): سيُطبق الحرمان وفق القرار 501 ما لم يوجد عذر.`,
              `Exceeds ${academicParams.maxAbsencePct}% Decree 501 ceiling (automatic barring unless excused).`
            );
          }
        } else if (col.key === 'plagiarism_pct') {
          if (num === null || num < 0 || num > 100) {
            rowHadError = true;
            pushIssue(rowNumber, rawVal, 'ERROR', 'نسبة الاستلال يجب أن تكون 0–100%.', 'Plagiarism % must be 0–100.');
          } else if (num > academicParams.maxPlagiarismPct) {
            pushIssue(
              rowNumber,
              rawVal,
              'WARNING',
              `تجاوز سقف الاستلال (${academicParams.maxPlagiarismPct}%): ستُحجب جاهزية المناقشة.`,
              `Exceeds ${academicParams.maxPlagiarismPct}% Decree 501 plagiarism limit.`
            );
          }
        } else if (col.key === 'legacy_cumulative_gpa') {
          if (num === null || num < 0 || num > 100) {
            rowHadError = true;
            pushIssue(rowNumber, rawVal, 'ERROR', 'المعدل التراكمي يجب أن يكون 0–100.', 'GPA must be 0–100.');
          }
        }

        // Foreign-key reference coverage checks
        const upperVal = normalizeDigits(rawVal).toUpperCase();
        if (col.key === 'department_code' && def.key === 'courses') {
          checkForeignRef(upperVal, knownDepts, 'رمز القسم', 'Department code', rowNumber);
        } else if (col.key === 'program_code' && def.key === 'students') {
          checkForeignRef(upperVal, knownPrograms, 'رمز البرنامج', 'Program code', rowNumber);
        } else if (
          col.key === 'course_code' &&
          def.key === 'enrollments_grades'
        ) {
          checkForeignRef(upperVal, knownCourses, 'رمز المقرر', 'Course code', rowNumber);
        } else if (
          col.key === 'registration_no' &&
          (def.key === 'enrollments_grades' || def.key === 'theses')
        ) {
          checkForeignRef(upperVal, knownStudents, 'رقم القيد', 'Student Reg No', rowNumber);
        } else if (col.key === 'scope_target_code' && def.key === 'staff_users') {
          const matchedAny =
            upperVal === 'UNIV-ALRIFAQ' ||
            knownColleges.has(upperVal) ||
            knownDepts.has(upperVal) ||
            knownCourses.has(upperVal);
          referenceMatchedCount = (referenceMatchedCount ?? 0) + (matchedAny ? 1 : 0);
          referenceMissingCount = (referenceMissingCount ?? 0) + (matchedAny ? 0 : 1);
          if (!matchedAny) {
            if (missingRefSet.size < 5) missingRefSet.add(rawVal);
          }
        }

        if (!rowHadError) {
          validCount += 1;
        }
      }

      const colStatus: SchemaMappingColumnCheck['status'] =
        errorCount > 0 ? 'ERROR' : warningCount > 0 ? 'WARNING' : 'VALID';

      columnChecks.push({
        targetKey: col.key,
        labelAr: col.labelAr,
        labelEn: col.labelEn,
        required: col.required,
        sourceColumn: mappedSource,
        status: colStatus,
        totalDataRows: dataRows.length,
        validCount,
        emptyCount,
        errorCount,
        warningCount,
        referenceMatchedCount,
        referenceMissingCount,
        referenceMissingSamples:
          missingRefSet.size > 0 ? Array.from(missingRefSet) : undefined,
        sampleIssues,
      });
    }

    if (missingRequiredKeys.length > 0) {
      blockingIssuesAr.push(
        `حقول إلزامية غير مربوطة في المخطط: ${missingRequiredKeys.join('، ')}.`
      );
      blockingIssuesEn.push(
        `Required Decree 501 fields remain unmapped: ${missingRequiredKeys.join(', ')}.`
      );
    }

    const totalErrCols = columnChecks.filter((c) => c.status === 'ERROR').length;
    const totalWarnCols = columnChecks.filter((c) => c.status === 'WARNING').length;
    if (totalErrCols > 0) {
      blockingIssuesAr.push(
        `يوجد ${totalErrCols} عموداً مربوطاً يحتوي على قيم مخالفة لقواعد البيانات أو القرار 501.`
      );
      blockingIssuesEn.push(
        `${totalErrCols} mapped column(s) contain invalid formats or out-of-range Decree 501 values.`
      );
    }
    if (totalWarnCols > 0) {
      warningsAr.push(
        `يوجد ${totalWarnCols} عموداً يحتوي على تنبيهات مرجعية أو لائحية يُنصح بمراجعتها قبل الترحيل.`
      );
      warningsEn.push(
        `${totalWarnCols} mapped column(s) raised foreign-key or Decree 501 threshold warnings.`
      );
    }

    const status: SchemaMappingValidationReport['status'] =
      blockingIssuesEn.length > 0 ? 'BLOCKED' : warningsEn.length > 0 ? 'WARNINGS' : 'READY';

    const requiredCols = def.columns.filter((c) => c.required);
    const requiredMappedCount = requiredCols.filter((c) => Boolean(effectiveMapping[c.key])).length;

    return {
      dataset: def.key,
      fileName: params.fileName,
      fileFormat: loaded.fileFormat,
      activeSheetName: loaded.activeSheetName,
      status,
      totalDataRows: dataRows.length,
      requiredMappedCount,
      requiredTotalCount: requiredCols.length,
      mappedColumnsCount: Object.keys(effectiveMapping).length,
      unmappedSourceColumns,
      duplicateMappings,
      missingRequiredKeys,
      blockingIssuesAr,
      blockingIssuesEn,
      warningsAr,
      warningsEn,
      columnChecks,
    };
  }

  async previewImport(params: {
    fileName: string;
    contentBase64: string;
    dataset?: LegacyDatasetKey | 'AUTO';
    sheetName?: string;
    duplicateMode?: DuplicateMode;
    fieldMapping?: Record<string, string>;
    actorUserId?: string;
  }): Promise<ImportPreviewResponse> {
    const duplicateMode: DuplicateMode = params.duplicateMode === 'SKIP' ? 'SKIP' : 'UPSERT';
    const extracted = await this.extractSheetsFromUpload({
      fileName: params.fileName,
      contentBase64: params.contentBase64,
      requestedDataset: params.dataset ?? 'AUTO',
      sheetName: params.sheetName,
      fieldMapping: params.fieldMapping,
    });

    const academicParams = getAcademicParameters(this.db);

    // Preload existing lookup indices + allow cross-sheet forward references in master workbooks
    const existingCollegeByCode = new Map<string, string>();
    for (const r of this.db.prepare('SELECT id, code FROM colleges').all() as {
      id: string;
      code: string;
    }[]) {
      existingCollegeByCode.set(r.code.trim().toUpperCase(), r.id);
      existingCollegeByCode.set(r.id.trim().toUpperCase(), r.id);
    }

    const existingDeptByCode = new Map<string, string>();
    for (const r of this.db.prepare('SELECT id, code FROM departments').all() as {
      id: string;
      code: string;
    }[]) {
      existingDeptByCode.set(r.code.trim().toUpperCase(), r.id);
      existingDeptByCode.set(r.id.trim().toUpperCase(), r.id);
    }

    const existingProgByCode = new Map<
      string,
      { id: string; minPass: number; degreeTrack: string; departmentId: string }
    >();
    for (const r of this.db
      .prepare(
        'SELECT id, code, min_course_pass_grade, degree_track, department_id FROM academic_programs'
      )
      .all() as {
      id: string;
      code: string;
      min_course_pass_grade: number;
      degree_track: string;
      department_id: string;
    }[]) {
      const info = {
        id: r.id,
        minPass: r.min_course_pass_grade,
        degreeTrack: r.degree_track,
        departmentId: r.department_id,
      };
      existingProgByCode.set(r.code.trim().toUpperCase(), info);
      existingProgByCode.set(r.id.trim().toUpperCase(), info);
    }

    const existingCourseByCode = new Map<
      string,
      { id: string; isRemedial: boolean; credits: number }
    >();
    for (const r of this.db.prepare('SELECT id, code, is_remedial, credits FROM courses').all() as {
      id: string;
      code: string;
      is_remedial: number;
      credits: number;
    }[]) {
      const info = { id: r.id, isRemedial: r.is_remedial === 1, credits: r.credits };
      existingCourseByCode.set(r.code.trim().toUpperCase(), info);
      existingCourseByCode.set(r.id.trim().toUpperCase(), info);
    }

    const existingUserByEmail = new Map<string, { id: string; nationalId: string }>();
    const existingUserByNid = new Map<string, { id: string; email: string }>();
    for (const r of this.db.prepare('SELECT id, email, national_id FROM users').all() as {
      id: string;
      email: string;
      national_id: string;
    }[]) {
      existingUserByEmail.set(r.email.trim().toLowerCase(), {
        id: r.id,
        nationalId: r.national_id.trim(),
      });
      existingUserByNid.set(r.national_id.trim(), {
        id: r.id,
        email: r.email.trim().toLowerCase(),
      });
    }

    const existingStudentByRegNo = new Map<
      string,
      { id: string; userId: string; programId: string; minPass: number }
    >();
    for (const r of this.db
      .prepare(
        `SELECT s.id, s.registration_no, s.user_id, s.program_id, p.min_course_pass_grade
         FROM students s
         JOIN academic_programs p ON p.id = s.program_id`
      )
      .all() as {
      id: string;
      registration_no: string;
      user_id: string;
      program_id: string;
      min_course_pass_grade: number;
    }[]) {
      existingStudentByRegNo.set(r.registration_no.trim().toUpperCase(), {
        id: r.id,
        userId: r.user_id,
        programId: r.program_id,
        minPass: r.min_course_pass_grade,
      });
    }

    const existingEnrollments = new Set<string>();
    for (const r of this.db
      .prepare(
        `SELECT s.registration_no, c.code as course_code, ce.attempt_number
         FROM course_enrollments ce
         JOIN students s ON s.id = ce.student_id
         JOIN courses c ON c.id = ce.course_id`
      )
      .all() as { registration_no: string; course_code: string; attempt_number: number }[]) {
      existingEnrollments.add(
        `${r.registration_no.trim().toUpperCase()}::${r.course_code.trim().toUpperCase()}::${r.attempt_number}`
      );
    }

    const existingThesisByRegNo = new Set<string>();
    for (const r of this.db
      .prepare(
        `SELECT s.registration_no
         FROM theses t
         JOIN students s ON s.id = t.student_id`
      )
      .all() as { registration_no: string }[]) {
      existingThesisByRegNo.add(r.registration_no.trim().toUpperCase());
    }

    const existingCollegeByNameNorm = new Map<string, string>();
    for (const r of this.db.prepare('SELECT id, code, name_ar, name_en FROM colleges').all() as {
      id: string;
      code: string;
      name_ar: string;
      name_en: string;
    }[]) {
      for (const candidate of [r.code, r.name_ar, r.name_en]) {
        const norm = normalizeTextForMatch(candidate);
        if (norm) existingCollegeByNameNorm.set(norm, r.id);
      }
    }

    const existingDeptByNameNorm = new Map<string, string>();
    for (const r of this.db.prepare('SELECT id, college_id, code, name_ar, name_en FROM departments').all() as {
      id: string;
      college_id: string;
      code: string;
      name_ar: string;
      name_en: string;
    }[]) {
      for (const candidate of [r.code, r.name_ar, r.name_en]) {
        const norm = normalizeTextForMatch(candidate);
        if (norm) {
          existingDeptByNameNorm.set(`${r.college_id}::${norm}`, r.id);
          if (!existingDeptByNameNorm.has(`ANY::${norm}`)) {
            existingDeptByNameNorm.set(`ANY::${norm}`, r.id);
          }
        }
      }
    }

    const existingUsersByNameNorm = new Map<string, { id: string; email: string }[]>();
    for (const r of this.db.prepare('SELECT id, email, full_name_ar, full_name_en FROM users').all() as {
      id: string;
      email: string;
      full_name_ar: string;
      full_name_en: string;
    }[]) {
      for (const nameVal of [r.full_name_ar, r.full_name_en]) {
        const norm = normalizeTextForMatch(nameVal);
        if (!norm) continue;
        const arr = existingUsersByNameNorm.get(norm) ?? [];
        if (!arr.some((u) => u.id === r.id)) arr.push({ id: r.id, email: r.email });
        existingUsersByNameNorm.set(norm, arr);
      }
    }

    const existingDocBySerialUpper = new Map<string, string>();
    for (const r of this.db
      .prepare('SELECT serial_no, student_id FROM document_verifications WHERE serial_no IS NOT NULL')
      .all() as { serial_no: string; student_id: string | null }[]) {
      if (r.serial_no) {
        existingDocBySerialUpper.set(r.serial_no.trim().toUpperCase(), r.student_id ?? '');
      }
    }

    // Track staged entities created earlier in the same file/batch
    const stagedColleges = new Set<string>();
    const stagedDepts = new Set<string>();
    const stagedPrograms = new Map<string, { minPass: number }>();
    const stagedCourses = new Map<string, { isRemedial: boolean }>();
    const stagedUsers = new Set<string>();
    const stagedUserEmails = new Map<string, string>(); // email -> identifier (email or regNo)
    const stagedUserNids = new Map<string, string>(); // nationalId -> identifier
    const stagedStudents = new Map<string, { minPass: number }>();
    const stagedRefaqVerificationCodes = new Map<string, string>(); // UPPER(code) -> studentNumber

    const sheetResults: DatasetPreviewResult[] = [];

    for (const rawSheet of extracted.sheets) {
      const def = DATASET_MAP.get(rawSheet.dataset)!;
      const headerRow = rawSheet.rows[0] ?? [];
      const colIndexByKey = new Map<string, number>();

      headerRow.forEach((cell, idx) => {
        const key = resolveColumnKey(cell, def);
        if (key && !colIndexByKey.has(key)) {
          colIndexByKey.set(key, idx);
        }
      });

      const missingRequiredHeaders = def.columns
        .filter((c) => c.required && !colIndexByKey.has(c.key))
        .map((c) => c.key);

      const getVal = (row: string[], key: string): string => {
        const idx = colIndexByKey.get(key);
        if (idx === undefined) return '';
        return (row[idx] ?? '').trim();
      };

      const previewRows: PreviewRowResult[] = [];
      for (let rIdx = 1; rIdx < rawSheet.rows.length; rIdx++) {
        const rawRow = rawSheet.rows[rIdx];
        if (!rawRow.some((cell) => cell !== '')) continue;

        const rowNumber = rIdx + 1;
        const errorsAr: string[] = [];
        const errorsEn: string[] = [];
        const warningsAr: string[] = [];
        const warningsEn: string[] = [];

        const addErr = (ar: string, en: string) => {
          errorsAr.push(ar);
          errorsEn.push(en);
        };
        const addWarn = (ar: string, en: string) => {
          warningsAr.push(ar);
          warningsEn.push(en);
        };

        if (missingRequiredHeaders.length > 0) {
          addErr(
            `أعمدة إلزامية مفقودة في الترويسة: ${missingRequiredHeaders.join(', ')}`,
            `Missing required header columns: ${missingRequiredHeaders.join(', ')}`
          );
        }

        for (const col of def.columns) {
          if (col.required && colIndexByKey.has(col.key) && !getVal(rawRow, col.key)) {
            addErr(
              `الحقل الإلزامي (${col.labelAr} / ${col.key}) فارغ.`,
              `Required field (${col.key}) is empty.`
            );
          }
        }

        let key = `#${rowNumber}`;
        let action: 'CREATE' | 'UPDATE' | 'SKIP' | 'ERROR' = 'CREATE';
        let summaryAr = '';
        let summaryEn = '';
        let normalized: Record<string, unknown> = {};

        if (def.key === 'org_programs') {
          const collegeCode = getVal(rawRow, 'college_code').toUpperCase();
          const collegeNameAr = getVal(rawRow, 'college_name_ar');
          const collegeNameEn = getVal(rawRow, 'college_name_en');
          const deptCode = getVal(rawRow, 'department_code').toUpperCase();
          const deptNameAr = getVal(rawRow, 'department_name_ar');
          const deptNameEn = getVal(rawRow, 'department_name_en');
          const progCode = getVal(rawRow, 'program_code').toUpperCase();
          const progNameAr = getVal(rawRow, 'program_name_ar');
          const progNameEn = getVal(rawRow, 'program_name_en');
          const degreeTrack = getVal(rawRow, 'degree_track').toUpperCase();
          const reqCredits = parseNum(getVal(rawRow, 'required_credits'));
          const minPass =
            parseNum(getVal(rawRow, 'min_course_pass_grade')) ?? academicParams.minCoursePassGrade;
          const minGpa =
            parseNum(getVal(rawRow, 'min_graduation_gpa')) ?? academicParams.minGraduationGpa;
          const maxSusp =
            parseNum(getVal(rawRow, 'max_suspension_terms')) ?? academicParams.maxSuspensionTerms;
          const maxRetake =
            parseNum(getVal(rawRow, 'max_retake_credits_cap')) ?? academicParams.maxRetakeCreditsCap;

          key = progCode || deptCode || collegeCode || key;
          if (degreeTrack && !VALID_DEGREE_TRACKS.has(degreeTrack)) {
            addErr(
              `المسار العلمي (${degreeTrack}) غير صالح؛ المسموح: HIGH_DIPLOMA_MASTERS أو DOCTORATE.`,
              `Invalid degree_track (${degreeTrack}); expected HIGH_DIPLOMA_MASTERS or DOCTORATE.`
            );
          }
          if (reqCredits === null || reqCredits < 12 || reqCredits > 90) {
            addErr('عدد الوحدات المطلوبة يجب أن يكون بين 12 و 90.', 'required_credits must be 12–90.');
          }
          if (minPass < 50 || minPass > 100 || minGpa < 50 || minGpa > 100) {
            addErr('حد النجاح ومعدل التخرج يجب أن يكونا بين 50 و 100.', 'Grade/GPA thresholds must be 50–100.');
          }

          const exists = progCode ? existingProgByCode.has(progCode) : false;
          if (errorsAr.length > 0) {
            action = 'ERROR';
          } else {
            action = exists ? (duplicateMode === 'SKIP' ? 'SKIP' : 'UPDATE') : 'CREATE';
            stagedColleges.add(collegeCode);
            stagedDepts.add(deptCode);
            stagedPrograms.set(progCode, { minPass });
          }
          summaryAr = `${progNameAr || progCode} (${deptNameAr} · ${collegeNameAr})`;
          summaryEn = `${progNameEn || progCode} (${deptNameEn} · ${collegeNameEn})`;
          normalized = {
            collegeCode,
            collegeNameAr,
            collegeNameEn,
            departmentCode: deptCode,
            departmentNameAr: deptNameAr,
            departmentNameEn: deptNameEn,
            programCode: progCode,
            programNameAr: progNameAr,
            programNameEn: progNameEn,
            degreeTrack,
            requiredCredits: Math.round(reqCredits ?? 24),
            minCoursePassGrade: minPass,
            minGraduationGpa: minGpa,
            maxSuspensionTerms: Math.round(maxSusp),
            maxRetakeCreditsCap: Math.round(maxRetake),
          };
        } else if (def.key === 'courses') {
          const courseCode = getVal(rawRow, 'course_code').toUpperCase();
          const deptCode = getVal(rawRow, 'department_code').toUpperCase();
          const titleAr = getVal(rawRow, 'title_ar');
          const titleEn = getVal(rawRow, 'title_en');
          const credits = parseNum(getVal(rawRow, 'credits'));
          const remParsed = parseBool(getVal(rawRow, 'is_remedial'), false);
          const instEmail = getVal(rawRow, 'instructor_email').toLowerCase();

          key = courseCode || key;
          if (deptCode && !existingDeptByCode.has(deptCode) && !stagedDepts.has(deptCode)) {
            addErr(
              `رمز القسم (${deptCode}) غير موجود في النظام أو في ورقة الهيكل.`,
              `Department code (${deptCode}) was not found.`
            );
          }
          if (credits === null || credits < 1 || credits > 12) {
            addErr('الوحدات الدراسية يجب أن تكون بين 1 و 12.', 'credits must be between 1 and 12.');
          }
          if (!remParsed.valid) {
            addErr('قيمة is_remedial غير صالحة (TRUE / FALSE).', 'Invalid boolean for is_remedial.');
          }
          if (instEmail && !isValidEmail(instEmail)) {
            addErr(`بريد الأستاذ (${instEmail}) غير صالح.`, `Invalid instructor email (${instEmail}).`);
          } else if (instEmail && !existingUserByEmail.has(instEmail) && !stagedUsers.has(instEmail)) {
            addWarn(
              `الأستاذ (${instEmail}) غير مسجل حالياً؛ سيتم ربط المقرر بدون أستاذ حتى إضافته.`,
              `Instructor (${instEmail}) not found yet; course will be imported unassigned.`
            );
          }

          const exists = courseCode ? existingCourseByCode.has(courseCode) : false;
          if (errorsAr.length > 0) {
            action = 'ERROR';
          } else {
            action = exists ? (duplicateMode === 'SKIP' ? 'SKIP' : 'UPDATE') : 'CREATE';
            stagedCourses.set(courseCode, { isRemedial: remParsed.value });
          }
          summaryAr = `${courseCode} — ${titleAr} (${credits ?? '?'} وحدات)`;
          summaryEn = `${courseCode} — ${titleEn} (${credits ?? '?'} cr)`;
          normalized = {
            courseCode,
            departmentCode: deptCode,
            titleAr,
            titleEn,
            credits: Math.round(credits ?? 3),
            isRemedial: remParsed.value,
            instructorEmail: instEmail || null,
          };
        } else if (def.key === 'staff_users') {
          const email = getVal(rawRow, 'email').toLowerCase();
          const nationalId = normalizeDigits(getVal(rawRow, 'national_id'));
          const fullNameAr = getVal(rawRow, 'full_name_ar');
          const fullNameEn = getVal(rawRow, 'full_name_en');
          const academicRankAr = getVal(rawRow, 'academic_rank_ar');
          const academicRankEn = getVal(rawRow, 'academic_rank_en');
          const phoneNumber = normalizeDigits(getVal(rawRow, 'phone_number')).replace(/^'+/, '');
          const roleCode = getVal(rawRow, 'role_code').toUpperCase();
          const secondaryRole = getVal(rawRow, 'secondary_role_code').toUpperCase();
          const scopeLevel = getVal(rawRow, 'scope_level').toUpperCase();
          const scopeTargetCode = getVal(rawRow, 'scope_target_code');
          const expiresRaw = getVal(rawRow, 'role_expires_at');
          const expiresIso = expiresRaw ? parseIsoOrDate(expiresRaw) : null;

          key = email || nationalId || key;
          if (email && !isValidEmail(email)) {
            addErr(`صيغة البريد الإلكتروني (${email}) غير صالحة.`, `Invalid email format (${email}).`);
          }
          if (roleCode && !VALID_ROLE_CODES.has(roleCode)) {
            addErr(`رمز الدور (${roleCode}) غير معروف.`, `Invalid role_code (${roleCode}).`);
          }
          if (secondaryRole && !VALID_ROLE_CODES.has(secondaryRole)) {
            addErr(
              `الدور الإضافي (${secondaryRole}) غير معروف.`,
              `Invalid secondary_role_code (${secondaryRole}).`
            );
          }
          if (roleCode === RoleCode.SYSTEM_ADMIN || secondaryRole === RoleCode.SYSTEM_ADMIN) {
            addErr(
              'لا يجوز إسناد دور مدير النظام (SYSTEM_ADMIN) عبر الاستيراد المجمع.',
              'SYSTEM_ADMIN role cannot be assigned via bulk legacy import.'
            );
          }
          if (roleCode === RoleCode.GRADUATE_STUDENT || secondaryRole === RoleCode.GRADUATE_STUDENT) {
            addErr(
              'لا يجوز إسناد دور طالب الدراسات العليا في ورقة الموظفين؛ استخدم ورقة الطلبة.',
              'GRADUATE_STUDENT role cannot be assigned in staff_users sheet; use students sheet.'
            );
          }
          const staffRoleList = Array.from(new Set([roleCode, secondaryRole].filter(Boolean)));
          if (staffRoleList.length > 0 && staffRoleList.every((rc) => VALID_ROLE_CODES.has(rc))) {
            const sodCheck = validateRoleCombinationSoD(this.db, staffRoleList);
            if (!sodCheck.ok) {
              addErr(
                sodCheck.messageAr || 'تعارض فصل المهام (SoD) بين الأدوار المحددة.',
                sodCheck.messageEn || 'Segregation of Duties conflict in role combination.'
              );
            }
          }
          if (scopeLevel && !VALID_SCOPE_LEVELS.has(scopeLevel)) {
            addErr(`مستوى النطاق (${scopeLevel}) غير صالح.`, `Invalid scope_level (${scopeLevel}).`);
          }
          if (expiresRaw && !expiresIso) {
            addErr(`صيغة تاريخ الانتهاء (${expiresRaw}) غير صالحة.`, `Invalid role_expires_at date.`);
          }

          // Validate scope target resolution
          const upperTarget = scopeTargetCode.toUpperCase();
          if (scopeLevel === ScopeLevel.COLLEGE) {
            if (!existingCollegeByCode.has(upperTarget) && !stagedColleges.has(upperTarget)) {
              addErr(`رمز الكلية (${scopeTargetCode}) غير موجود.`, `College target (${scopeTargetCode}) not found.`);
            }
          } else if (scopeLevel === ScopeLevel.DEPARTMENT) {
            if (!existingDeptByCode.has(upperTarget) && !stagedDepts.has(upperTarget)) {
              addErr(`رمز القسم (${scopeTargetCode}) غير موجود.`, `Department target (${scopeTargetCode}) not found.`);
            }
          } else if (scopeLevel === ScopeLevel.COURSE) {
            if (!existingCourseByCode.has(upperTarget) && !stagedCourses.has(upperTarget)) {
              addErr(`رمز المقرر (${scopeTargetCode}) غير موجود.`, `Course target (${scopeTargetCode}) not found.`);
            }
          }

          const byEmail = email ? existingUserByEmail.get(email) : undefined;
          const byNid = nationalId ? existingUserByNid.get(nationalId) : undefined;
          if (byEmail && byNid && byEmail.id !== byNid.id) {
            addErr(
              'تعارض: البريد الإلكتروني والرقم الوطني يعودان لمستخدمين مختلفين.',
              'Conflict: email and national_id belong to two different existing users.'
            );
          }
          const matchedExistingUserId = byEmail?.id ?? byNid?.id;
          if (matchedExistingUserId && duplicateMode !== 'SKIP') {
            if (params.actorUserId && matchedExistingUserId === params.actorUserId) {
              addErr(
                'فصل السلطات: لا يجوز للمسؤول تعديل حسابه أو أدواره عبر الاستيراد المجمع.',
                'Separation of Powers: Administrators cannot overwrite their own account via bulk import.'
              );
            } else {
              const targetExistingRoles = (
                this.db
                  .prepare('SELECT role_code FROM user_roles WHERE user_id = ?')
                  .all(matchedExistingUserId) as { role_code: string }[]
              ).map((r) => r.role_code);
              const hasLinkedStudent = Boolean(
                this.db.prepare('SELECT id FROM students WHERE user_id = ?').get(matchedExistingUserId)
              );
              if (
                targetExistingRoles.includes(RoleCode.SYSTEM_ADMIN) ||
                targetExistingRoles.includes(RoleCode.GRADUATE_STUDENT) ||
                hasLinkedStudent
              ) {
                addErr(
                  'حماية الحسابات المحورية: لا يجوز تعديل حسابات مدير النظام أو الطلبة عبر ورقة الموظفين.',
                  'Protected Account: Existing SYSTEM_ADMIN or GRADUATE_STUDENT accounts cannot be modified via staff_users import.'
                );
              }
            }
          }
          if (email && stagedUserEmails.has(email) && stagedUserEmails.get(email) !== email) {
            addErr('البريد الإلكتروني مكرر في صف سابق بالملف.', 'Duplicate email in this upload.');
          }
          if (nationalId && stagedUserNids.has(nationalId) && stagedUserNids.get(nationalId) !== email) {
            addErr(
              `الرقم الوطني (${nationalId}) مكرر لمستخدم آخر في نفس الملف.`,
              `Duplicate national_id (${nationalId}) used by another user in this upload.`
            );
          }

          const exists = Boolean(byEmail || byNid || (email && stagedUserEmails.has(email)));
          if (errorsAr.length > 0) {
            action = 'ERROR';
          } else {
            action = exists ? (duplicateMode === 'SKIP' ? 'SKIP' : 'UPDATE') : 'CREATE';
            if (email) {
              stagedUsers.add(email);
              stagedUserEmails.set(email, email);
            }
            if (nationalId && email) {
              stagedUserNids.set(nationalId, email);
            }
          }
          summaryAr = `${fullNameAr} (${roleCode})`;
          summaryEn = `${fullNameEn} (${roleCode})`;
          normalized = {
            email,
            nationalId,
            fullNameAr,
            fullNameEn,
            academicRankAr,
            academicRankEn,
            phoneNumber: phoneNumber || null,
            roleCode,
            secondaryRoleCode: secondaryRole || null,
            scopeLevel,
            scopeTargetCode,
            roleExpiresAt: expiresIso,
          };
        } else if (def.key === 'students') {
          const registrationNo = normalizeDigits(getVal(rawRow, 'registration_no')).toUpperCase();
          const email = getVal(rawRow, 'email').toLowerCase();
          const nationalId = normalizeDigits(getVal(rawRow, 'national_id'));
          const fullNameAr = getVal(rawRow, 'full_name_ar');
          const fullNameEn = getVal(rawRow, 'full_name_en');
          const phoneNumber = normalizeDigits(getVal(rawRow, 'phone_number'));
          const programCode = getVal(rawRow, 'program_code').toUpperCase();
          const currentState = getVal(rawRow, 'current_state').toUpperCase();
          const enrolledTerm = getVal(rawRow, 'enrolled_term');
          const compParsed = parseBool(getVal(rawRow, 'comprehensive_exam_passed'), false);
          const warningsCnt = parseNum(getVal(rawRow, 'academic_warnings_count')) ?? 0;
          const suspTerms = parseNum(getVal(rawRow, 'used_suspension_terms')) ?? 0;
          const interruptedCnt = parseNum(getVal(rawRow, 'consecutive_interrupted')) ?? 0;
          const retakenUsed = parseNum(getVal(rawRow, 'retaken_credits_used')) ?? 0;
          const finHoldParsed = parseBool(getVal(rawRow, 'financial_hold'), false);
          const legacyGpa = parseNum(getVal(rawRow, 'legacy_cumulative_gpa'));
          const legacyEarned = parseNum(getVal(rawRow, 'legacy_earned_credits'));

          key = registrationNo || email || key;
          if (email && !isValidEmail(email)) {
            addErr(`البريد الإلكتروني (${email}) غير صالح.`, `Invalid email (${email}).`);
          }
          const progInfo = existingProgByCode.get(programCode) ?? stagedPrograms.get(programCode);
          if (programCode && !progInfo) {
            addErr(
              `رمز البرنامج (${programCode}) غير موجود في النظام أو في ورقة الهيكل.`,
              `Program code (${programCode}) not found.`
            );
          }
          if (currentState && !VALID_STUDENT_STATES.has(currentState)) {
            addErr(
              `الحالة الأكاديمية (${currentState}) غير مدرجة ضمن حالات القرار 501 الـ 16.`,
              `Invalid current_state (${currentState}).`
            );
          }
          if (!compParsed.valid || !finHoldParsed.valid) {
            addErr('قيمة منطقية (TRUE/FALSE) غير صالحة.', 'Invalid boolean value.');
          }
          if (legacyGpa !== null && (legacyGpa < 0 || legacyGpa > 100)) {
            addErr('المعدل التراكمي يجب أن يكون بين 0 و 100.', 'legacy_cumulative_gpa must be 0–100.');
          }
          if (warningsCnt < 0 || suspTerms < 0 || interruptedCnt < 0 || retakenUsed < 0) {
            addErr('العدادات الأكاديمية لا تقبل قيماً سالبة.', 'Academic counters cannot be negative.');
          }
          if (retakenUsed > academicParams.maxRetakeCreditsCap) {
            addWarn(
              `وحدات الإعادة (${retakenUsed}) تتجاوز السقف اللائحي الحالي (${academicParams.maxRetakeCreditsCap}).`,
              `Retaken credits (${retakenUsed}) exceed current cap (${academicParams.maxRetakeCreditsCap}).`
            );
          }

          const existingStu = registrationNo ? existingStudentByRegNo.get(registrationNo) : undefined;
          const byEmail = email ? existingUserByEmail.get(email) : undefined;
          const byNid = nationalId ? existingUserByNid.get(nationalId) : undefined;
          if (existingStu) {
            if (byEmail && byEmail.id !== existingStu.userId) {
              addErr('البريد الإلكتروني مستخدم لحساب آخر.', 'Email belongs to another user.');
            }
            if (byNid && byNid.id !== existingStu.userId) {
              addErr('الرقم الوطني مستخدم لحساب آخر.', 'National ID belongs to another user.');
            }
          } else {
            if (byEmail && byNid && byEmail.id !== byNid.id) {
              addErr('تعارض بين البريد والرقم الوطني لحسابات قائمة.', 'Conflict between existing email and national ID.');
            }
          }
          const batchStuKey = registrationNo || email;
          if (email && stagedUserEmails.has(email) && stagedUserEmails.get(email) !== batchStuKey) {
            addErr(
              `البريد الإلكتروني (${email}) مستخدم لصف آخر في نفس الملف.`,
              `Email (${email}) is already used by another row in this upload.`
            );
          }
          if (nationalId && stagedUserNids.has(nationalId) && stagedUserNids.get(nationalId) !== batchStuKey) {
            addErr(
              `الرقم الوطني (${nationalId}) مستخدم لصف آخر في نفس الملف.`,
              `National ID (${nationalId}) is already used by another row in this upload.`
            );
          }

          if (errorsAr.length > 0) {
            action = 'ERROR';
          } else {
            action =
              existingStu || (registrationNo && stagedStudents.has(registrationNo))
                ? duplicateMode === 'SKIP'
                  ? 'SKIP'
                  : 'UPDATE'
                : 'CREATE';
            if (registrationNo && progInfo) {
              stagedStudents.set(registrationNo, {
                minPass: 'minPass' in progInfo ? progInfo.minPass : academicParams.minCoursePassGrade,
              });
            }
            if (email) {
              stagedUsers.add(email);
              stagedUserEmails.set(email, batchStuKey);
            }
            if (nationalId && batchStuKey) {
              stagedUserNids.set(nationalId, batchStuKey);
            }
          }
          summaryAr = `${fullNameAr} (${programCode} · ${currentState})`;
          summaryEn = `${fullNameEn} (${programCode} · ${currentState})`;
          normalized = {
            registrationNo,
            email,
            nationalId,
            fullNameAr,
            fullNameEn,
            phoneNumber: phoneNumber || null,
            programCode,
            currentState,
            enrolledTerm,
            comprehensiveExamPassed: compParsed.value,
            academicWarningsCount: Math.round(warningsCnt),
            usedSuspensionTerms: Math.round(suspTerms),
            consecutiveInterrupted: Math.round(interruptedCnt),
            retakenCreditsUsed: Math.round(retakenUsed),
            financialHold: finHoldParsed.value,
            legacyCumulativeGpa: legacyGpa !== null ? Number(legacyGpa.toFixed(2)) : 0,
            legacyEarnedCredits: legacyEarned !== null ? Math.max(0, Math.round(legacyEarned)) : 0,
          };
        } else if (def.key === 'enrollments_grades') {
          const registrationNo = normalizeDigits(getVal(rawRow, 'registration_no')).toUpperCase();
          const courseCode = getVal(rawRow, 'course_code').toUpperCase();
          const termCode = getVal(rawRow, 'term_code');
          const attemptNumber = Math.round(parseNum(getVal(rawRow, 'attempt_number')) ?? 1);
          const retakeParsed = parseBool(getVal(rawRow, 'is_retake_for_improvement'), false);
          const absencePct = parseNum(getVal(rawRow, 'absence_percentage')) ?? 0;
          const excuseParsed = parseBool(getVal(rawRow, 'has_approved_excuse'), false);
          const midterm = parseNum(getVal(rawRow, 'midterm_score'));
          const activity = parseNum(getVal(rawRow, 'research_activity'));
          const finalScore = parseNum(getVal(rawRow, 'final_exam_score'));
          const gradeStatus = getVal(rawRow, 'grade_status').toUpperCase();
          const decreeRef = getVal(rawRow, 'decree_ref');
          const lockedAtRaw = getVal(rawRow, 'locked_at');
          const lockedAtIso = lockedAtRaw ? parseIsoOrDate(lockedAtRaw) : null;

          key = `${registrationNo || '?'} · ${courseCode || '?'} (#${attemptNumber})`;
          const stuInfo = existingStudentByRegNo.get(registrationNo) ?? stagedStudents.get(registrationNo);
          if (registrationNo && !stuInfo) {
            addErr(
              `الطالب برقم القيد (${registrationNo}) غير موجود في النظام أو في ورقة الطلبة.`,
              `Student (${registrationNo}) not found.`
            );
          }
          const crsInfo = existingCourseByCode.get(courseCode) ?? stagedCourses.get(courseCode);
          if (courseCode && !crsInfo) {
            addErr(
              `المقرر (${courseCode}) غير موجود في النظام أو في ورقة المقررات.`,
              `Course (${courseCode}) not found.`
            );
          }
          if (attemptNumber < 1 || attemptNumber > 10) {
            addErr('رقم المحاولة يجب أن يكون بين 1 و 10.', 'attempt_number must be 1–10.');
          }
          if (absencePct < 0 || absencePct > 100) {
            addErr('نسبة الغياب يجب أن تكون بين 0 و 100.', 'absence_percentage must be 0–100.');
          }
          if (midterm === null || midterm < 0 || midterm > 20) {
            addErr('درجة النصفي يجب أن تكون بين 0 و 20.', 'midterm_score must be 0–20.');
          }
          if (activity === null || activity < 0 || activity > 20) {
            addErr('درجة النشاط يجب أن تكون بين 0 و 20.', 'research_activity must be 0–20.');
          }
          if (finalScore === null || finalScore < 0 || finalScore > 60) {
            addErr('درجة النهائي يجب أن تكون بين 0 و 60.', 'final_exam_score must be 0–60.');
          }
          if (gradeStatus && !VALID_GRADE_STATUSES.has(gradeStatus)) {
            addErr(`حالة الدرجة (${gradeStatus}) غير صالحة.`, `Invalid grade_status (${gradeStatus}).`);
          }
          if (gradeStatus === GradeStatus.LOCKED_BY_COLLEGE && decreeRef.length < 3) {
            addErr(
              'يجب توفير مرجع قرار الاعتماد (decree_ref) عند استيراد درجة مقفلة نهائياً.',
              'decree_ref (min 3 chars) is required for LOCKED_BY_COLLEGE grades.'
            );
          }
          if (lockedAtRaw && !lockedAtIso) {
            addErr(`صيغة تاريخ القفل (${lockedAtRaw}) غير صالحة.`, 'Invalid locked_at timestamp.');
          }
          if (!retakeParsed.valid || !excuseParsed.valid) {
            addErr('قيمة منطقية (TRUE/FALSE) غير صالحة.', 'Invalid boolean value.');
          }

          const isBarred = absencePct > academicParams.maxAbsencePct && !excuseParsed.value;
          if (isBarred && (finalScore ?? 0) > 0) {
            addWarn(
              `تجاوز الغياب (${absencePct}% > ${academicParams.maxAbsencePct}%): سيُفرض الحرمان وتصفير النهائي وفق القرار 501.`,
              `Absence (${absencePct}% > ${academicParams.maxAbsencePct}%): Decree 501 barring will zero final/total score.`
            );
          }

          const enrollKey = `${registrationNo}::${courseCode}::${attemptNumber}`;
          const exists = existingEnrollments.has(enrollKey);
          if (errorsAr.length > 0) {
            action = 'ERROR';
          } else {
            action = exists ? (duplicateMode === 'SKIP' ? 'SKIP' : 'UPDATE') : 'CREATE';
          }
          const previewTotal = isBarred
            ? 0
            : Number(((midterm ?? 0) + (activity ?? 0) + (finalScore ?? 0)).toFixed(2));
          summaryAr = `${registrationNo} · ${courseCode} (${termCode}) = ${previewTotal}% [${gradeStatus}]`;
          summaryEn = `${registrationNo} · ${courseCode} (${termCode}) = ${previewTotal}% [${gradeStatus}]`;
          normalized = {
            registrationNo,
            courseCode,
            termCode,
            attemptNumber,
            isRetakeForImprovement: retakeParsed.value,
            absencePercentage: absencePct,
            hasApprovedExcuse: excuseParsed.value,
            midtermScore: midterm ?? 0,
            researchActivity: activity ?? 0,
            finalExamScore: finalScore ?? 0,
            gradeStatus,
            decreeRef: decreeRef || null,
            lockedAt:
              gradeStatus === GradeStatus.LOCKED_BY_COLLEGE
                ? lockedAtIso ?? new Date().toISOString()
                : null,
          };
        } else if (def.key === 'theses') {
          const registrationNo = normalizeDigits(getVal(rawRow, 'registration_no')).toUpperCase();
          const titleAr = getVal(rawRow, 'title_ar');
          const titleEn = getVal(rawRow, 'title_en');
          const primarySupEmail = getVal(rawRow, 'primary_supervisor_email').toLowerCase();
          const coSupEmail = getVal(rawRow, 'co_supervisor_email').toLowerCase();
          const proposalRaw = getVal(rawRow, 'proposal_approved_at');
          const proposalIso = proposalRaw ? parseIsoOrDate(proposalRaw) : null;
          const plagiarismPct = parseNum(getVal(rawRow, 'plagiarism_pct'));
          const readyParsed = parseBool(getVal(rawRow, 'is_ready_for_defense'), false);
          const defenseRaw = getVal(rawRow, 'defense_date');
          const defenseIso = defenseRaw ? parseIsoOrDate(defenseRaw) : null;
          const defenseVenue = getVal(rawRow, 'defense_venue');
          const verdict = getVal(rawRow, 'verdict').toUpperCase();
          const decreeRef = getVal(rawRow, 'decree_ref');

          key = registrationNo || key;
          const stuInfo = existingStudentByRegNo.get(registrationNo) ?? stagedStudents.get(registrationNo);
          if (registrationNo && !stuInfo) {
            addErr(
              `الطالب برقم القيد (${registrationNo}) غير موجود في النظام أو في ورقة الطلبة.`,
              `Student (${registrationNo}) not found.`
            );
          }
          if (primarySupEmail && !isValidEmail(primarySupEmail)) {
            addErr('بريد المشرف الرئيسي غير صالح.', 'Invalid primary_supervisor_email.');
          } else if (
            primarySupEmail &&
            !existingUserByEmail.has(primarySupEmail) &&
            !stagedUsers.has(primarySupEmail)
          ) {
            addErr(
              `المشرف الرئيسي (${primarySupEmail}) غير مسجل في النظام أو في ورقة الكادر.`,
              `Primary supervisor (${primarySupEmail}) not found.`
            );
          }
          if (coSupEmail && !isValidEmail(coSupEmail)) {
            addErr('بريد المشرف المشارك غير صالح.', 'Invalid co_supervisor_email.');
          } else if (
            coSupEmail &&
            !existingUserByEmail.has(coSupEmail) &&
            !stagedUsers.has(coSupEmail)
          ) {
            addErr(
              `المشرف المشارك (${coSupEmail}) غير مسجل في النظام أو في ورقة الكادر.`,
              `Co-supervisor (${coSupEmail}) not found.`
            );
          }
          if (proposalRaw && !proposalIso) {
            addErr('صيغة تاريخ اعتماد المقترح غير صالحة.', 'Invalid proposal_approved_at date.');
          }
          if (defenseRaw && !defenseIso) {
            addErr('صيغة تاريخ المناقشة غير صالحة.', 'Invalid defense_date.');
          }
          if (plagiarismPct !== null && (plagiarismPct < 0 || plagiarismPct > 100)) {
            addErr('نسبة الاستلال يجب أن تكون بين 0 و 100.', 'plagiarism_pct must be 0–100.');
          } else if (plagiarismPct !== null && plagiarismPct > 20) {
            addWarn(
              `نسبة الاستلال (${plagiarismPct}%) تتجاوز الحد الأقصى اللائحي المسموح للمناقشة (20%).`,
              `Plagiarism (${plagiarismPct}%) exceeds the Decree 501 20% ceiling.`
            );
          }
          if (verdict && !VALID_VERDICTS.has(verdict)) {
            addErr(`قرار المناقشة (${verdict}) غير صالح.`, `Invalid verdict (${verdict}).`);
          }
          if (!readyParsed.valid) {
            addErr('قيمة is_ready_for_defense غير صالحة.', 'Invalid boolean for is_ready_for_defense.');
          }

          const exists = existingThesisByRegNo.has(registrationNo);
          if (errorsAr.length > 0) {
            action = 'ERROR';
          } else {
            action = exists ? (duplicateMode === 'SKIP' ? 'SKIP' : 'UPDATE') : 'CREATE';
          }
          summaryAr = `${registrationNo} — ${titleAr}`;
          summaryEn = `${registrationNo} — ${titleEn}`;
          normalized = {
            registrationNo,
            titleAr,
            titleEn,
            primarySupervisorEmail: primarySupEmail || null,
            coSupervisorEmail: coSupEmail || null,
            proposalApprovedAt: proposalIso,
            plagiarismPct,
            isReadyForDefense: readyParsed.value,
            defenseDate: defenseIso,
            defenseVenue: defenseVenue || null,
            verdict: verdict || null,
            decreeRef: decreeRef || null,
          };
        } else if (def.key === 'refaq_legacy_theses') {
          const studentNumber = normalizeDigits(getVal(rawRow, 'studentNumber')).toUpperCase();
          const studentName = getVal(rawRow, 'studentName');
          const degreeLevelRaw = getVal(rawRow, 'degreeLevel');
          const faculty = getVal(rawRow, 'faculty');
          const department = getVal(rawRow, 'department');
          const titleArRaw = getVal(rawRow, 'titleAr');
          const titleEnRaw = getVal(rawRow, 'titleEn');
          const supervisorName = getVal(rawRow, 'supervisorName');
          const academicYear = normalizeDigits(getVal(rawRow, 'academicYear'));
          const submissionDateRaw = getVal(rawRow, 'submissionDate');
          const similarityRaw = getVal(rawRow, 'similarityRatio');
          const statusRaw = getVal(rawRow, 'status');
          const defenseGradeRaw = getVal(rawRow, 'defenseGrade');
          const verificationCode = normalizeDigits(getVal(rawRow, 'verificationCode')).trim();

          key = studentNumber || studentName || key;

          if (studentNumber && studentNumber.length < 2) {
            addErr('رقم القيد قصير جداً.', 'studentNumber must be at least 2 characters.');
          }
          if (studentName && studentName.length < 2) {
            addErr('اسم الطالب قصير جداً.', 'studentName must be at least 2 characters.');
          }
          const degreeParsed = degreeLevelRaw
            ? parseDegreeLevel(degreeLevelRaw)
            : { valid: false, track: DegreeTrack.HIGH_DIPLOMA_MASTERS, labelAr: '', labelEn: '' };
          if (degreeLevelRaw && !degreeParsed.valid) {
            addErr(
              `الدرجة العلمية (${degreeLevelRaw}) غير معروفة؛ المسموح: ماجستير / دكتوراه / MSc / PhD.`,
              `Unrecognized degreeLevel (${degreeLevelRaw}); expected Master/MSc or PhD/Doctorate.`
            );
          }

          if (!titleArRaw && !titleEnRaw) {
            addErr(
              'يجب إدخال عنوان الرسالة بالعربية (titleAr) أو بالإنجليزية (titleEn) على الأقل.',
              'At least one thesis title (titleAr or titleEn) is required.'
            );
          }
          const titleAr = titleArRaw || titleEnRaw;
          const titleEn = titleEnRaw || titleArRaw;

          const submissionDateIso = submissionDateRaw ? parseFlexibleDate(submissionDateRaw) : null;
          if (submissionDateRaw && !submissionDateIso) {
            addErr(
              `صيغة تاريخ التسليم (${submissionDateRaw}) غير صالحة (المسموح YYYY-MM-DD أو DD/MM/YYYY).`,
              `Invalid submissionDate (${submissionDateRaw}); expected YYYY-MM-DD, DD/MM/YYYY, or ISO.`
            );
          }

          const similarityRatio = similarityRaw ? parseNum(similarityRaw) : null;
          if (similarityRaw && (similarityRatio === null || similarityRatio < 0 || similarityRatio > 100)) {
            addErr(
              'نسبة الاستلال (similarityRatio) يجب أن تكون رقماً بين 0 و 100.',
              'similarityRatio must be a number between 0 and 100.'
            );
          } else if (similarityRatio !== null && similarityRatio > academicParams.maxPlagiarismPct) {
            addWarn(
              `نسبة الاستلال (${similarityRatio}%) تتجاوز السقف اللائحي للقرار 501 (${academicParams.maxPlagiarismPct}%).`,
              `Similarity ratio (${similarityRatio}%) exceeds Decree 501 ceiling (${academicParams.maxPlagiarismPct}%).`
            );
          }

          const gradeParsed = parseDefenseGrade(defenseGradeRaw);
          if (defenseGradeRaw && !gradeParsed.recognized) {
            addWarn(
              `التقدير (${defenseGradeRaw}) سيُحفظ نصياً في سجل المناقشة لعدم مطابقته مقياس 0–100 أو التقديرات القياسية.`,
              `defenseGrade (${defenseGradeRaw}) will be preserved verbatim in archive notes.`
            );
          }

          const statusParsed = parseRefaqStatus(
            statusRaw,
            Boolean(verificationCode),
            Boolean(defenseGradeRaw)
          );
          if (!statusParsed.valid) {
            addErr(
              `الحالة (${statusRaw}) غير معرّفة ضمن حالات القرار 501.`,
              `Unrecognized status (${statusRaw}) for Decree 501 mapping.`
            );
          }

          const matchedCollegeId = faculty
            ? existingCollegeByNameNorm.get(normalizeTextForMatch(faculty))
            : undefined;
          const matchedDeptId = department
            ? (matchedCollegeId
                ? existingDeptByNameNorm.get(`${matchedCollegeId}::${normalizeTextForMatch(department)}`)
                : undefined) ?? existingDeptByNameNorm.get(`ANY::${normalizeTextForMatch(department)}`)
            : undefined;
          if (faculty && department && (!matchedCollegeId || !matchedDeptId)) {
            addWarn(
              `سيتم إنشاء الكلية/القسم/البرنامج تلقائياً (${faculty} / ${department}) عند الترحيل.`,
              `College/Department/Program (${faculty} / ${department}) will be auto-provisioned on commit.`
            );
          }

          let matchedSupervisorUserId: string | null = null;
          if (supervisorName) {
            const supMatches = existingUsersByNameNorm.get(normalizeTextForMatch(supervisorName)) ?? [];
            if (supMatches.length === 1) {
              matchedSupervisorUserId = supMatches[0].id;
            } else if (supMatches.length > 1) {
              matchedSupervisorUserId = supMatches[0].id;
              addWarn(
                `وجد أكثر من عضو تدريس مطابق لاسم المشرف (${supervisorName})؛ تم اختيار ${supMatches[0].email}.`,
                `Multiple users matched supervisor (${supervisorName}); linked ${supMatches[0].email}.`
              );
            } else {
              addWarn(
                `اسم المشرف (${supervisorName}) غير مسجل حالياً؛ سيُحفظ اسمه في أرشيف الرسالة دون ربط حساب.`,
                `Supervisor (${supervisorName}) does not match an existing user; archived in defense_notes.`
              );
            }
          }

          if (verificationCode) {
            if (verificationCode.length > 80 || !/^[A-Za-z0-9._\-\/]+$/.test(verificationCode)) {
              addErr(
                'صيغة رمز التحقق غير صالحة (المسموح حروف وأرقام و . _ - / بحد 80 حرفاً).',
                'Invalid verificationCode format (alphanumeric and ._-/ up to 80 chars).'
              );
            } else {
              const upperCode = verificationCode.toUpperCase();
              const existingOwnerStu = existingDocBySerialUpper.get(upperCode);
              const existingStu = studentNumber ? existingStudentByRegNo.get(studentNumber) : undefined;
              if (existingOwnerStu && existingOwnerStu !== (existingStu?.id ?? '__NEW__')) {
                addErr(
                  `رمز التحقق (${verificationCode}) مستخدم بالفعل لطالب آخر في سجل التحقق.`,
                  `verificationCode (${verificationCode}) is already assigned to another student.`
                );
              }
              const stagedOwner = stagedRefaqVerificationCodes.get(upperCode);
              if (stagedOwner && stagedOwner !== studentNumber) {
                addErr(
                  `رمز التحقق (${verificationCode}) مكرر في صف آخر داخل الملف.`,
                  `Duplicate verificationCode (${verificationCode}) within this CSV.`
                );
              }
            }
          }

          const existingStu = studentNumber ? existingStudentByRegNo.get(studentNumber) : undefined;
          if (existingStu && duplicateMode !== 'SKIP') {
            const targetRoles = (
              this.db
                .prepare('SELECT role_code FROM user_roles WHERE user_id = ?')
                .all(existingStu.userId) as { role_code: string }[]
            ).map((r) => r.role_code);
            if (targetRoles.includes(RoleCode.SYSTEM_ADMIN)) {
              addErr(
                'لا يجوز تعديل حساب مسؤول نظام عبر استيراد الأرشيف.',
                'Protected SYSTEM_ADMIN account cannot be overwritten.'
              );
            }
          }

          if (studentNumber && stagedStudents.has(studentNumber)) {
            addErr(
              `رقم القيد (${studentNumber}) مكرر في صف سابق داخل نفس الملف.`,
              `Duplicate studentNumber (${studentNumber}) in this upload.`
            );
          }

          if (errorsAr.length > 0) {
            action = 'ERROR';
          } else {
            action = existingStu ? (duplicateMode === 'SKIP' ? 'SKIP' : 'UPDATE') : 'CREATE';
            if (studentNumber) {
              stagedStudents.set(studentNumber, { minPass: academicParams.minCoursePassGrade });
            }
            if (verificationCode && studentNumber) {
              stagedRefaqVerificationCodes.set(verificationCode.toUpperCase(), studentNumber);
            }
          }

          summaryAr = `${studentName || studentNumber} (${degreeParsed.labelAr} · ${department || faculty} · ${statusParsed.state})`;
          summaryEn = `${studentName || studentNumber} (${degreeParsed.labelEn} · ${department || faculty} · ${statusParsed.state})`;
          normalized = {
            studentNumber,
            studentName,
            degreeTrack: degreeParsed.track,
            faculty,
            department,
            titleAr,
            titleEn,
            supervisorName: supervisorName || null,
            supervisorUserId: matchedSupervisorUserId,
            academicYear: academicYear || null,
            submissionDate: submissionDateIso,
            similarityRatio,
            currentState: statusParsed.state,
            verdict: statusParsed.verdict,
            isReadyForDefense: statusParsed.isReadyForDefense,
            defenseGradeScore: gradeParsed.score,
            defenseGradeRaw: gradeParsed.rawLabel,
            verificationCode: verificationCode || null,
          };
        } else if (def.key === 'refaq_legacy_students') {
          const studentNumber = normalizeDigits(getVal(rawRow, 'studentNumber')).toUpperCase();
          const rawNationalId = getVal(rawRow, 'nationalId');
          const nidParsed = parseLegacyNationalId(rawNationalId, studentNumber || `row-${rowNumber}`);
          const fullNameAr = getVal(rawRow, 'fullNameAr');
          const rawNameEn = getVal(rawRow, 'fullNameEn');
          const fullNameEn = rawNameEn || fullNameAr;
          const rawEmail = getVal(rawRow, 'email').toLowerCase();
          const rawPhone = getVal(rawRow, 'phone');
          const phoneNumber = normalizeLibyanPhone(rawPhone);
          const nationality = getVal(rawRow, 'nationality') || null;
          const rawDegreeLevel = getVal(rawRow, 'degreeLevel');
          const degreeParsed = parseDegreeLevel(rawDegreeLevel);
          const facultyAr = getVal(rawRow, 'facultyAr');
          const departmentAr = getVal(rawRow, 'departmentAr');
          const specializationAr = getVal(rawRow, 'specializationAr');
          const rawSemester = getVal(rawRow, 'enrollmentSemester');
          const enrolledTerm = normalizeLegacySemester(rawSemester);

          key = studentNumber || nidParsed.nationalId || key;

          if (rawDegreeLevel && !degreeParsed.valid) {
            addErr(
              `الدرجة العلمية (${rawDegreeLevel}) غير معروفة؛ يُتوقع MASTER / ماجستير أو PhD / دكتوراه.`,
              `Unrecognized degreeLevel (${rawDegreeLevel}); expected MASTER/PhD or Arabic equivalents.`
            );
          }

          if (nidParsed.wasScientificNotation) {
            addWarn(
              `الرقم الوطني (${rawNationalId}) محفوظ بصيغة علمية مقصوصة (Excel E+) — تم توليد معرّف فريد (${nidParsed.nationalId}) لمنع التصادم ويُوصى بمراجعة الرقم الأصلي.`,
              `National ID (${rawNationalId}) is Excel scientific notation; assigned unique fallback (${nidParsed.nationalId}) pending verification.`
            );
          } else if (nidParsed.wasMissing) {
            addWarn(
              'الرقم الوطني فارغ؛ سيتم حفظ معرّف أرشيفي مؤقت للنظام.',
              'National ID is blank; a provisional archive identifier will be stored.'
            );
          }

          let effectiveEmail = rawEmail;
          let emailSynthesized = false;
          if (!rawEmail) {
            const slug =
              studentNumber.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || `r${rowNumber}`;
            const hashPart = crypto
              .createHash('sha256')
              .update(studentNumber || `${fullNameAr}-${rowNumber}`)
              .digest('hex')
              .slice(0, 6);
            effectiveEmail = `legacy.${slug}.${hashPart}@archive.alrifaq.edu.ly`;
            emailSynthesized = true;
            addWarn(
              'البريد الإلكتروني فارغ؛ سيتم توليد بريد أرشيفي داخلي لا يمنع القيد.',
              'Email is blank; a synthetic internal archive email will be assigned.'
            );
          } else if (!isValidEmail(rawEmail)) {
            addErr(
              `صيغة البريد الإلكتروني (${rawEmail}) غير صالحة وفق قواعد التحقق (ينقصها @ أو النطاق).`,
              `Invalid email format (${rawEmail}); missing @ or domain.`
            );
          }

          if (!rawNameEn && fullNameAr) {
            addWarn(
              'الاسم بالإنجليزية غير متوفر؛ سيتم اعتماد الاسم العربي احتياطياً.',
              'English name is missing; Arabic name will be used as fallback.'
            );
          }

          const existingStu = studentNumber ? existingStudentByRegNo.get(studentNumber) : undefined;
          const byEmail = effectiveEmail ? existingUserByEmail.get(effectiveEmail) : undefined;
          const byNid = existingUserByNid.get(nidParsed.nationalId);

          if (existingStu) {
            if (byEmail && byEmail.id !== existingStu.userId) {
              addErr('البريد الإلكتروني مستخدم لحساب آخر في النظام.', 'Email belongs to another user.');
            }
            if (byNid && byNid.id !== existingStu.userId) {
              addErr('الرقم الوطني مستخدم لحساب آخر في النظام.', 'National ID belongs to another user.');
            }
            if (duplicateMode !== 'SKIP') {
              const targetRoles = (
                this.db
                  .prepare('SELECT role_code FROM user_roles WHERE user_id = ?')
                  .all(existingStu.userId) as { role_code: string }[]
              ).map((r) => r.role_code);
              if (targetRoles.includes(RoleCode.SYSTEM_ADMIN)) {
                addErr(
                  'لا يجوز تعديل حساب مسؤول نظام عبر استيراد الطلبة.',
                  'Protected SYSTEM_ADMIN account cannot be overwritten.'
                );
              }
            }
          } else {
            if (byEmail) {
              addErr(`البريد الإلكتروني (${effectiveEmail}) مسجل لمستخدم آخر.`, `Email (${effectiveEmail}) already belongs to an existing user.`);
            }
            if (byNid) {
              addErr(`الرقم الوطني (${nidParsed.nationalId}) مسجل لمستخدم آخر.`, `National ID (${nidParsed.nationalId}) already belongs to an existing user.`);
            }
          }

          if (studentNumber && stagedStudents.has(studentNumber)) {
            addErr(
              `رقم القيد (${studentNumber}) مكرر في صف سابق داخل نفس الملف.`,
              `Duplicate studentNumber (${studentNumber}) in this upload.`
            );
          }
          if (effectiveEmail && stagedUserEmails.has(effectiveEmail) && stagedUserEmails.get(effectiveEmail) !== studentNumber) {
            addErr(
              `البريد الإلكتروني (${effectiveEmail}) مستخدم لطالب آخر داخل نفس الملف.`,
              `Duplicate email (${effectiveEmail}) in this upload.`
            );
          }
          if (stagedUserNids.has(nidParsed.nationalId) && stagedUserNids.get(nidParsed.nationalId) !== studentNumber) {
            addErr(
              `الرقم الوطني (${nidParsed.nationalId}) مكرر لطالب آخر داخل نفس الملف.`,
              `Duplicate national ID (${nidParsed.nationalId}) in this upload.`
            );
          }

          if (errorsAr.length > 0) {
            action = 'ERROR';
          } else {
            action = existingStu ? (duplicateMode === 'SKIP' ? 'SKIP' : 'UPDATE') : 'CREATE';
            if (studentNumber) {
              stagedStudents.set(studentNumber, { minPass: academicParams.minCoursePassGrade });
            }
            if (effectiveEmail && studentNumber) {
              stagedUserEmails.set(effectiveEmail, studentNumber);
            }
            if (studentNumber) {
              stagedUserNids.set(nidParsed.nationalId, studentNumber);
            }
          }

          summaryAr = `${fullNameAr || studentNumber} (${specializationAr || departmentAr} · ${enrolledTerm})`;
          summaryEn = `${fullNameEn || studentNumber} (${specializationAr || departmentAr} · ${enrolledTerm})`;
          normalized = {
            studentNumber,
            nationalId: nidParsed.nationalId,
            rawNationalId: rawNationalId || null,
            fullNameAr,
            fullNameEn,
            email: effectiveEmail,
            emailSynthesized,
            phoneNumber,
            nationality,
            degreeTrack: degreeParsed.track,
            facultyAr,
            departmentAr,
            specializationAr,
            enrolledTerm,
          };
        }

        previewRows.push({
          dataset: def.key,
          sheetName: rawSheet.sheetName,
          rowNumber,
          action,
          key,
          summaryAr,
          summaryEn,
          errorsAr,
          errorsEn,
          warningsAr,
          warningsEn,
          normalized,
        });
      }

      sheetResults.push({
        dataset: def.key,
        sheetName: rawSheet.sheetName,
        titleAr: def.titleAr,
        titleEn: def.titleEn,
        totalRows: previewRows.length,
        createCount: previewRows.filter((r) => r.action === 'CREATE').length,
        updateCount: previewRows.filter((r) => r.action === 'UPDATE').length,
        skipCount: previewRows.filter((r) => r.action === 'SKIP').length,
        errorCount: previewRows.filter((r) => r.action === 'ERROR').length,
        warningCount: previewRows.filter((r) => r.warningsAr.length > 0).length,
        missingRequiredHeaders,
        rows: previewRows,
      });
    }

    const totalRows = sheetResults.reduce((acc, s) => acc + s.totalRows, 0);
    const createCount = sheetResults.reduce((acc, s) => acc + s.createCount, 0);
    const updateCount = sheetResults.reduce((acc, s) => acc + s.updateCount, 0);
    const skipCount = sheetResults.reduce((acc, s) => acc + s.skipCount, 0);
    const errorCount = sheetResults.reduce((acc, s) => acc + s.errorCount, 0);
    const warningCount = sheetResults.reduce((acc, s) => acc + s.warningCount, 0);

    return {
      fileName: params.fileName,
      fileFormat: extracted.fileFormat,
      detectedMasterWorkbook: extracted.detectedMasterWorkbook,
      duplicateMode,
      appliedFieldMapping: extracted.appliedFieldMapping,
      summary: {
        sheetsProcessed: sheetResults.length,
        totalRows,
        validRows: createCount + updateCount,
        createCount,
        updateCount,
        skipCount,
        errorCount,
        warningCount,
      },
      sheets: sheetResults,
    };
  }

  async commitImport(params: {
    fileName: string;
    contentBase64: string;
    dataset?: LegacyDatasetKey | 'AUTO';
    sheetName?: string;
    duplicateMode?: DuplicateMode;
    errorMode?: ErrorMode;
    decreeRef?: string;
    fieldMapping?: Record<string, string>;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
  }): Promise<ImportCommitResponse> {
    const duplicateMode: DuplicateMode = params.duplicateMode === 'SKIP' ? 'SKIP' : 'UPSERT';
    const errorMode: ErrorMode = params.errorMode === 'VALID_ONLY' ? 'VALID_ONLY' : 'STRICT';
    const cleanDecreeRef = params.decreeRef ? params.decreeRef.trim() : '';
    if (cleanDecreeRef.length < 3) {
      throw new Decree501Error(
        400,
        'MISSING_DECREE_REF',
        'يرجى إدخال رقم القرار الإداري أو مرجع الترحيل (3 أحرف على الأقل) قبل تنفيذ الاستيراد.',
        'Please provide a valid administrative decree or migration reference (at least 3 characters).'
      );
    }

    const preview = await this.previewImport({
      fileName: params.fileName,
      contentBase64: params.contentBase64,
      dataset: params.dataset ?? 'AUTO',
      sheetName: params.sheetName,
      duplicateMode,
      fieldMapping: params.fieldMapping,
      actorUserId: params.actorUserId,
    });

    if (errorMode === 'STRICT' && preview.summary.errorCount > 0) {
      throw new Decree501Error(
        400,
        'IMPORT_VALIDATION_ERRORS',
        `تعذر تنفيذ الاستيراد لوجود ${preview.summary.errorCount} صف يحتوي على أخطاء. أصلح الأخطاء أو اختر استيراد الصفوف الصالحة فقط.`,
        `Import aborted: ${preview.summary.errorCount} row(s) failed validation. Fix errors or choose VALID_ONLY mode.`
      );
    }

    if (preview.summary.validRows === 0 && preview.summary.skipCount === 0) {
      throw new Decree501Error(
        400,
        'NO_IMPORTABLE_ROWS',
        'لا توجد صفوف صالحة للاستيراد في الملف المرفوع.',
        'No valid rows to import.'
      );
    }

    const academicParams = getAcademicParameters(this.db);
    const affectedStudentIdsForGpa = new Set<string>();
    const sheetResults: ImportCommitResponse['sheetResults'] = [];
    let totalCreated = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;
    let totalErrorSkipped = 0;
    let auditLogId = '';

    const resolveCollegeId = (codeOrId: string): string | null => {
      const row = this.db
        .prepare('SELECT id FROM colleges WHERE UPPER(code) = UPPER(?) OR id = ?')
        .get(codeOrId, codeOrId) as { id: string } | undefined;
      return row?.id ?? null;
    };

    const resolveDeptId = (codeOrId: string): string | null => {
      const row = this.db
        .prepare('SELECT id FROM departments WHERE UPPER(code) = UPPER(?) OR id = ?')
        .get(codeOrId, codeOrId) as { id: string } | undefined;
      return row?.id ?? null;
    };

    const resolveProgram = (codeOrId: string) => {
      return this.db
        .prepare(
          'SELECT id, department_id, min_course_pass_grade FROM academic_programs WHERE UPPER(code) = UPPER(?) OR id = ?'
        )
        .get(codeOrId, codeOrId) as
        | { id: string; department_id: string; min_course_pass_grade: number }
        | undefined;
    };

    const resolveCourse = (codeOrId: string) => {
      return this.db
        .prepare('SELECT id, is_remedial FROM courses WHERE UPPER(code) = UPPER(?) OR id = ?')
        .get(codeOrId, codeOrId) as { id: string; is_remedial: number } | undefined;
    };

    const resolveUserIdByEmail = (email: string): string | null => {
      const row = this.db
        .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)')
        .get(email) as { id: string } | undefined;
      return row?.id ?? null;
    };

    const batchId = `mig-${crypto.randomUUID().slice(0, 10)}`;
    const recordAudits: Array<{
      datasetKey: LegacyDatasetKey;
      rowNumber: number;
      recordKey: string;
      entityType: string;
      entityId: string | null;
      action: 'CREATE' | 'UPDATE' | 'SKIP' | 'ERROR_SKIPPED';
      summaryAr: string;
      summaryEn: string;
      mappedPayload: Record<string, unknown>;
      warnings: string[];
      errors: string[];
    }> = [];

    const entityTypeByDataset: Record<LegacyDatasetKey, string> = {
      org_programs: 'AcademicProgram',
      courses: 'Course',
      staff_users: 'StaffUser',
      students: 'Student',
      enrollments_grades: 'EnrollmentGrade',
      theses: 'Thesis',
      refaq_legacy_theses: 'LegacyThesisArchive',
      refaq_legacy_students: 'LegacyStudentArchive',
    };

    this.db.transaction(() => {
      for (const sheet of preview.sheets) {
        let created = 0;
        let updated = 0;
        let skipped = 0;
        let errored = 0;

        for (const row of sheet.rows) {
          if (row.action === 'ERROR') {
            errored += 1;
            recordAudits.push({
              datasetKey: sheet.dataset,
              rowNumber: row.rowNumber,
              recordKey: row.key,
              entityType: entityTypeByDataset[sheet.dataset],
              entityId: null,
              action: 'ERROR_SKIPPED',
              summaryAr: row.summaryAr,
              summaryEn: row.summaryEn,
              mappedPayload: row.normalized,
              warnings: row.warningsEn,
              errors: row.errorsEn,
            });
            continue;
          }
          if (row.action === 'SKIP') {
            skipped += 1;
            recordAudits.push({
              datasetKey: sheet.dataset,
              rowNumber: row.rowNumber,
              recordKey: row.key,
              entityType: entityTypeByDataset[sheet.dataset],
              entityId: null,
              action: 'SKIP',
              summaryAr: row.summaryAr,
              summaryEn: row.summaryEn,
              mappedPayload: row.normalized,
              warnings: row.warningsEn,
              errors: row.errorsEn,
            });
            continue;
          }

          const d = row.normalized;
          let targetEntityId: string | null = null;

          if (sheet.dataset === 'org_programs') {
            const collegeCode = String(d.collegeCode);
            let collegeId = resolveCollegeId(collegeCode);
            if (!collegeId) {
              collegeId = `col-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  'INSERT INTO colleges (id, university_id, name_ar, name_en, code) VALUES (?, ?, ?, ?, ?)'
                )
                .run(
                  collegeId,
                  'univ-alrifaq',
                  String(d.collegeNameAr),
                  String(d.collegeNameEn),
                  collegeCode
                );
            } else if (duplicateMode === 'UPSERT') {
              this.db
                .prepare('UPDATE colleges SET name_ar = ?, name_en = ? WHERE id = ?')
                .run(String(d.collegeNameAr), String(d.collegeNameEn), collegeId);
            }

            const deptCode = String(d.departmentCode);
            let deptId = resolveDeptId(deptCode);
            if (!deptId) {
              deptId = `dept-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  'INSERT INTO departments (id, college_id, name_ar, name_en, code) VALUES (?, ?, ?, ?, ?)'
                )
                .run(
                  deptId,
                  collegeId,
                  String(d.departmentNameAr),
                  String(d.departmentNameEn),
                  deptCode
                );
            } else if (duplicateMode === 'UPSERT') {
              this.db
                .prepare('UPDATE departments SET college_id = ?, name_ar = ?, name_en = ? WHERE id = ?')
                .run(collegeId, String(d.departmentNameAr), String(d.departmentNameEn), deptId);
            }

            const progCode = String(d.programCode);
            const existingProg = resolveProgram(progCode);
            if (!existingProg) {
              const progId = `prog-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  `INSERT INTO academic_programs (
                    id, department_id, code, name_ar, name_en, degree_track,
                    required_credits, min_course_pass_grade, min_graduation_gpa,
                    max_suspension_terms, max_retake_credits_cap
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  progId,
                  deptId,
                  progCode,
                  String(d.programNameAr),
                  String(d.programNameEn),
                  String(d.degreeTrack),
                  Number(d.requiredCredits),
                  Number(d.minCoursePassGrade),
                  Number(d.minGraduationGpa),
                  Number(d.maxSuspensionTerms),
                  Number(d.maxRetakeCreditsCap)
                );
              created += 1;
              targetEntityId = progId;
            } else {
              this.db
                .prepare(
                  `UPDATE academic_programs
                   SET department_id = ?, name_ar = ?, name_en = ?, degree_track = ?,
                       required_credits = ?, min_course_pass_grade = ?, min_graduation_gpa = ?,
                       max_suspension_terms = ?, max_retake_credits_cap = ?
                   WHERE id = ?`
                )
                .run(
                  deptId,
                  String(d.programNameAr),
                  String(d.programNameEn),
                  String(d.degreeTrack),
                  Number(d.requiredCredits),
                  Number(d.minCoursePassGrade),
                  Number(d.minGraduationGpa),
                  Number(d.maxSuspensionTerms),
                  Number(d.maxRetakeCreditsCap),
                  existingProg.id
                );
              updated += 1;
              targetEntityId = existingProg.id;
            }
          } else if (sheet.dataset === 'courses') {
            const deptId = resolveDeptId(String(d.departmentCode));
            if (!deptId) {
              throw new Decree501Error(
                400,
                'DEPARTMENT_NOT_FOUND',
                `القسم (${String(d.departmentCode)}) غير موجود.`,
                `Department (${String(d.departmentCode)}) not found.`
              );
            }
            const instId = d.instructorEmail
              ? resolveUserIdByEmail(String(d.instructorEmail))
              : null;
            const courseCode = String(d.courseCode);
            const existing = resolveCourse(courseCode);
            if (!existing) {
              const newCourseId = `crs-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  `INSERT INTO courses (id, department_id, code, title_ar, title_en, credits, is_remedial, instructor_user_id)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  newCourseId,
                  deptId,
                  courseCode,
                  String(d.titleAr),
                  String(d.titleEn),
                  Number(d.credits),
                  d.isRemedial ? 1 : 0,
                  instId
                );
              created += 1;
              targetEntityId = newCourseId;
            } else {
              this.db
                .prepare(
                  `UPDATE courses
                   SET department_id = ?, title_ar = ?, title_en = ?, credits = ?, is_remedial = ?,
                       instructor_user_id = COALESCE(?, instructor_user_id)
                   WHERE id = ?`
                )
                .run(
                  deptId,
                  String(d.titleAr),
                  String(d.titleEn),
                  Number(d.credits),
                  d.isRemedial ? 1 : 0,
                  instId,
                  existing.id
                );
              updated += 1;
              targetEntityId = existing.id;
            }
          } else if (sheet.dataset === 'staff_users') {
            const email = String(d.email).toLowerCase();
            const nationalId = String(d.nationalId);
            const existingUser = this.db
              .prepare('SELECT id FROM users WHERE LOWER(email) = ? OR national_id = ?')
              .get(email, nationalId) as { id: string } | undefined;

            const scopeLevel = String(d.scopeLevel) as ScopeLevel;
            const rawTarget = String(d.scopeTargetCode);
            let targetId = rawTarget;
            if (scopeLevel === ScopeLevel.COLLEGE) {
              targetId = resolveCollegeId(rawTarget) ?? rawTarget;
            } else if (scopeLevel === ScopeLevel.DEPARTMENT) {
              targetId = resolveDeptId(rawTarget) ?? rawTarget;
            } else if (scopeLevel === ScopeLevel.COURSE) {
              targetId = resolveCourse(rawTarget)?.id ?? rawTarget;
            } else if (scopeLevel === ScopeLevel.UNIVERSITY) {
              targetId = 'univ-alrifaq';
            }

            const roleCodes = Array.from(
              new Set(
                [String(d.roleCode), d.secondaryRoleCode ? String(d.secondaryRoleCode) : ''].filter(
                  Boolean
                )
              )
            );
            if (
              roleCodes.includes(RoleCode.SYSTEM_ADMIN) ||
              roleCodes.includes(RoleCode.GRADUATE_STUDENT)
            ) {
              throw new Decree501Error(
                403,
                'FORBIDDEN_BULK_ROLE',
                'لا يجوز إسناد أدوار مدير النظام أو الطالب عبر استيراد الموظفين.',
                'SYSTEM_ADMIN and GRADUATE_STUDENT roles cannot be assigned via staff_users bulk import.'
              );
            }
            const sodCheck = validateRoleCombinationSoD(this.db, roleCodes);
            if (!sodCheck.ok) {
              throw new Decree501Error(
                409,
                sodCheck.code!,
                sodCheck.messageAr!,
                sodCheck.messageEn!
              );
            }

            let userId = existingUser?.id;
            if (!userId) {
              userId = `usr-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, phone_number)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  userId,
                  email,
                  nationalId,
                  String(d.fullNameAr),
                  String(d.fullNameEn),
                  String(d.academicRankAr),
                  String(d.academicRankEn),
                  d.phoneNumber ? String(d.phoneNumber) : null
                );
              created += 1;
            } else {
              if (userId === params.actorUserId) {
                throw new Decree501Error(
                  403,
                  'SELF_PRIVILEGE_MODIFICATION_BLOCKED',
                  'لا يجوز تعديل حساب المسؤول المنفذ عبر الاستيراد المجمع.',
                  'Cannot modify executing administrator account via bulk import.'
                );
              }
              const targetExistingRoles = (
                this.db
                  .prepare('SELECT role_code FROM user_roles WHERE user_id = ?')
                  .all(userId) as { role_code: string }[]
              ).map((r) => r.role_code);
              const hasLinkedStudent = Boolean(
                this.db.prepare('SELECT id FROM students WHERE user_id = ?').get(userId)
              );
              if (
                targetExistingRoles.includes(RoleCode.SYSTEM_ADMIN) ||
                targetExistingRoles.includes(RoleCode.GRADUATE_STUDENT) ||
                hasLinkedStudent
              ) {
                throw new Decree501Error(
                  403,
                  'PROTECTED_ACCOUNT_IMPORT_BLOCKED',
                  'لا يجوز تعديل حسابات مدير النظام أو الطلبة عبر ورقة الموظفين.',
                  'Protected SYSTEM_ADMIN or GRADUATE_STUDENT account cannot be modified via staff_users import.'
                );
              }
              this.db
                .prepare(
                  `UPDATE users
                   SET email = ?, national_id = ?, full_name_ar = ?, full_name_en = ?,
                       academic_rank_ar = ?, academic_rank_en = ?, phone_number = COALESCE(?, phone_number)
                   WHERE id = ?`
                )
                .run(
                  email,
                  nationalId,
                  String(d.fullNameAr),
                  String(d.fullNameEn),
                  String(d.academicRankAr),
                  String(d.academicRankEn),
                  d.phoneNumber ? String(d.phoneNumber) : null,
                  userId
                );
              this.db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(userId);
              this.db.prepare('DELETE FROM user_scopes WHERE user_id = ?').run(userId);
              bumpUserTokenVersion(this.db, userId);
              updated += 1;
            }

            const insRole = this.db.prepare(
              'INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, ?)'
            );
            for (const rc of roleCodes) {
              insRole.run(
                `role-${crypto.randomUUID().slice(0, 8)}`,
                userId,
                rc,
                d.roleExpiresAt ? String(d.roleExpiresAt) : null
              );
            }
            this.db
              .prepare(
                'INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)'
              )
              .run(`scope-${crypto.randomUUID().slice(0, 8)}`, userId, scopeLevel, targetId);
            targetEntityId = userId;
          } else if (sheet.dataset === 'students') {
            const prog = resolveProgram(String(d.programCode));
            if (!prog) {
              throw new Decree501Error(
                400,
                'PROGRAM_NOT_FOUND',
                `البرنامج (${String(d.programCode)}) غير موجود.`,
                `Program (${String(d.programCode)}) not found.`
              );
            }
            const regNo = String(d.registrationNo);
            const email = String(d.email).toLowerCase();
            const nationalId = String(d.nationalId);

            const existingStu = this.db
              .prepare('SELECT id, user_id FROM students WHERE UPPER(registration_no) = UPPER(?)')
              .get(regNo) as { id: string; user_id: string } | undefined;

            if (!existingStu) {
              let userId = resolveUserIdByEmail(email);
              if (!userId) {
                userId = `usr-stu-${crypto.randomUUID().slice(0, 8)}`;
                this.db
                  .prepare(
                    `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, phone_number)
                     VALUES (?, ?, ?, ?, ?, 'طالب دراسات عليا', 'Graduate Student', ?)`
                  )
                  .run(
                    userId,
                    email,
                    nationalId,
                    String(d.fullNameAr),
                    String(d.fullNameEn),
                    d.phoneNumber ? String(d.phoneNumber) : null
                  );
                this.db
                  .prepare(
                    "INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, 'GRADUATE_STUDENT', NULL)"
                  )
                  .run(`role-${crypto.randomUUID().slice(0, 8)}`, userId);
                this.db
                  .prepare(
                    "INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'DEPARTMENT', ?)"
                  )
                  .run(`scope-${crypto.randomUUID().slice(0, 8)}`, userId, prog.department_id);
              }

              const studentId = `stu-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  `INSERT INTO students (
                    id, registration_no, user_id, program_id, current_state,
                    cumulative_gpa, earned_credits, retaken_credits_used,
                    academic_warnings_count, used_suspension_terms, consecutive_interrupted,
                    comprehensive_exam_passed, financial_hold, enrolled_term
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  studentId,
                  regNo,
                  userId,
                  prog.id,
                  String(d.currentState),
                  Number(d.legacyCumulativeGpa ?? 0),
                  Number(d.legacyEarnedCredits ?? 0),
                  Number(d.retakenCreditsUsed ?? 0),
                  Number(d.academicWarningsCount ?? 0),
                  Number(d.usedSuspensionTerms ?? 0),
                  Number(d.consecutiveInterrupted ?? 0),
                  d.comprehensiveExamPassed ? 1 : 0,
                  d.financialHold ? 1 : 0,
                  String(d.enrolledTerm)
                );

              this.db
                .prepare(
                  `INSERT INTO student_state_transitions (
                    id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role
                  ) VALUES (?, ?, 'APPLICANT', ?, 'LEGACY_SIS_MIGRATION', ?, ?, ?, ?)`
                )
                .run(
                  `tr-${crypto.randomUUID().slice(0, 8)}`,
                  studentId,
                  String(d.currentState),
                  cleanDecreeRef,
                  `Imported from ${params.fileName}`,
                  params.actorUserId,
                  params.actorRole
                );
              created += 1;
              targetEntityId = studentId;
            } else {
              this.db
                .prepare(
                  `UPDATE users
                   SET email = ?, national_id = ?, full_name_ar = ?, full_name_en = ?,
                       phone_number = COALESCE(?, phone_number)
                   WHERE id = ?`
                )
                .run(
                  email,
                  nationalId,
                  String(d.fullNameAr),
                  String(d.fullNameEn),
                  d.phoneNumber ? String(d.phoneNumber) : null,
                  existingStu.user_id
                );

              const lockedGradeCountRow = this.db
                .prepare(
                  `SELECT COUNT(*) as cnt
                   FROM course_enrollments ce
                   JOIN grades g ON g.enrollment_id = ce.id
                   WHERE ce.student_id = ? AND g.status = 'LOCKED_BY_COLLEGE'`
                )
                .get(existingStu.id) as { cnt: number };
              const hasLockedGrades = Number(lockedGradeCountRow?.cnt ?? 0) > 0;

              if (hasLockedGrades) {
                this.db
                  .prepare(
                    `UPDATE students
                     SET program_id = ?, current_state = ?,
                         retaken_credits_used = ?, academic_warnings_count = ?, used_suspension_terms = ?,
                         consecutive_interrupted = ?, comprehensive_exam_passed = ?, financial_hold = ?,
                         enrolled_term = ?
                     WHERE id = ?`
                  )
                  .run(
                    prog.id,
                    String(d.currentState),
                    Number(d.retakenCreditsUsed ?? 0),
                    Number(d.academicWarningsCount ?? 0),
                    Number(d.usedSuspensionTerms ?? 0),
                    Number(d.consecutiveInterrupted ?? 0),
                    d.comprehensiveExamPassed ? 1 : 0,
                    d.financialHold ? 1 : 0,
                    String(d.enrolledTerm),
                    existingStu.id
                  );
                affectedStudentIdsForGpa.add(existingStu.id);
              } else {
                this.db
                  .prepare(
                    `UPDATE students
                     SET program_id = ?, current_state = ?, cumulative_gpa = ?, earned_credits = ?,
                         retaken_credits_used = ?, academic_warnings_count = ?, used_suspension_terms = ?,
                         consecutive_interrupted = ?, comprehensive_exam_passed = ?, financial_hold = ?,
                         enrolled_term = ?
                     WHERE id = ?`
                  )
                  .run(
                    prog.id,
                    String(d.currentState),
                    Number(d.legacyCumulativeGpa ?? 0),
                    Number(d.legacyEarnedCredits ?? 0),
                    Number(d.retakenCreditsUsed ?? 0),
                    Number(d.academicWarningsCount ?? 0),
                    Number(d.usedSuspensionTerms ?? 0),
                    Number(d.consecutiveInterrupted ?? 0),
                    d.comprehensiveExamPassed ? 1 : 0,
                    d.financialHold ? 1 : 0,
                    String(d.enrolledTerm),
                    existingStu.id
                  );
              }
              updated += 1;
              targetEntityId = existingStu.id;
            }
          } else if (sheet.dataset === 'enrollments_grades') {
            const stuRow = this.db
              .prepare(
                `SELECT s.id, p.min_course_pass_grade
                 FROM students s
                 JOIN academic_programs p ON p.id = s.program_id
                 WHERE UPPER(s.registration_no) = UPPER(?)`
              )
              .get(String(d.registrationNo)) as
              | { id: string; min_course_pass_grade: number }
              | undefined;
            const crsRow = resolveCourse(String(d.courseCode));
            if (!stuRow || !crsRow) {
              throw new Decree501Error(
                400,
                'FOREIGN_KEY_MISSING',
                `تعذر ربط التسجيل للطالب (${String(d.registrationNo)}) والمقرر (${String(d.courseCode)}).`,
                `Missing student or course for enrollment.`
              );
            }

            const attemptNo = Number(d.attemptNumber ?? 1);
            const absencePct = Number(d.absencePercentage ?? 0);
            const hasExcuse = Boolean(d.hasApprovedExcuse);
            const isBarred = absencePct > academicParams.maxAbsencePct && !hasExcuse;
            const midterm = Number(d.midtermScore ?? 0);
            const activity = Number(d.researchActivity ?? 0);
            const effectiveFinal = isBarred ? 0 : Number(d.finalExamScore ?? 0);
            const totalScore = isBarred
              ? 0
              : Number((midterm + activity + effectiveFinal).toFixed(2));
            const isPassed = isBarred ? false : totalScore >= stuRow.min_course_pass_grade;
            const labels = isBarred
              ? {
                  ar: 'محروم (تجاوز نسبة الغياب)',
                  en: `Barred (Absence > ${academicParams.maxAbsencePct}%)`,
                }
              : mapLibyanGradeLabel(totalScore, crsRow.is_remedial === 1, academicParams);
            const gradeStatus = String(d.gradeStatus) as GradeStatus;
            const lockedAt =
              gradeStatus === GradeStatus.LOCKED_BY_COLLEGE
                ? String(d.lockedAt || new Date().toISOString())
                : null;
            const rowDecreeRef =
              gradeStatus === GradeStatus.LOCKED_BY_COLLEGE
                ? String(d.decreeRef || cleanDecreeRef)
                : d.decreeRef
                  ? String(d.decreeRef)
                  : null;

            const existingEnroll = this.db
              .prepare(
                `SELECT id FROM course_enrollments
                 WHERE student_id = ? AND course_id = ? AND attempt_number = ?`
              )
              .get(stuRow.id, crsRow.id, attemptNo) as { id: string } | undefined;

            if (!existingEnroll) {
              const enrollId = `enr-${crypto.randomUUID().slice(0, 8)}`;
              const gradeId = `grd-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  `INSERT INTO course_enrollments (
                    id, student_id, course_id, term_code, attempt_number,
                    is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  enrollId,
                  stuRow.id,
                  crsRow.id,
                  String(d.termCode),
                  attemptNo,
                  d.isRetakeForImprovement ? 1 : 0,
                  absencePct,
                  hasExcuse ? 1 : 0,
                  isBarred ? 1 : 0
                );
              this.db
                .prepare(
                  `INSERT INTO grades (
                    id, enrollment_id, midterm_score, research_activity, final_exam_score,
                    total_score, grade_label_ar, grade_label_en, is_passed, status, locked_at, decree_ref
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  gradeId,
                  enrollId,
                  midterm,
                  activity,
                  effectiveFinal,
                  totalScore,
                  labels.ar,
                  labels.en,
                  isPassed ? 1 : 0,
                  gradeStatus,
                  lockedAt,
                  rowDecreeRef
                );
              created += 1;
              targetEntityId = enrollId;
            } else {
              this.db
                .prepare(
                  `UPDATE course_enrollments
                   SET term_code = ?, is_retake_for_improvement = ?, absence_percentage = ?,
                       has_approved_excuse = ?, is_barred_from_exam = ?
                   WHERE id = ?`
                )
                .run(
                  String(d.termCode),
                  d.isRetakeForImprovement ? 1 : 0,
                  absencePct,
                  hasExcuse ? 1 : 0,
                  isBarred ? 1 : 0,
                  existingEnroll.id
                );

              const existingGrade = this.db
                .prepare('SELECT id, status FROM grades WHERE enrollment_id = ?')
                .get(existingEnroll.id) as { id: string; status: string } | undefined;
              if (existingGrade) {
                if (existingGrade.status === GradeStatus.LOCKED_BY_COLLEGE) {
                  // Protect official locked grades against silent overwrite during CSV/XLSX re-import.
                  skipped += 1;
                  targetEntityId = existingEnroll.id;
                  affectedStudentIdsForGpa.add(stuRow.id);
                  continue;
                }
                this.db
                  .prepare(
                    `UPDATE grades
                     SET midterm_score = ?, research_activity = ?, final_exam_score = ?,
                         total_score = ?, grade_label_ar = ?, grade_label_en = ?, is_passed = ?,
                         status = ?, locked_at = ?, decree_ref = ?
                     WHERE id = ?`
                  )
                  .run(
                    midterm,
                    activity,
                    effectiveFinal,
                    totalScore,
                    labels.ar,
                    labels.en,
                    isPassed ? 1 : 0,
                    gradeStatus,
                    lockedAt,
                    rowDecreeRef,
                    existingGrade.id
                  );
              } else {
                this.db
                  .prepare(
                    `INSERT INTO grades (
                      id, enrollment_id, midterm_score, research_activity, final_exam_score,
                      total_score, grade_label_ar, grade_label_en, is_passed, status, locked_at, decree_ref
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                  )
                  .run(
                    `grd-${crypto.randomUUID().slice(0, 8)}`,
                    existingEnroll.id,
                    midterm,
                    activity,
                    effectiveFinal,
                    totalScore,
                    labels.ar,
                    labels.en,
                    isPassed ? 1 : 0,
                    gradeStatus,
                    lockedAt,
                    rowDecreeRef
                  );
              }
              updated += 1;
              targetEntityId = existingEnroll.id;
            }

            if (gradeStatus === GradeStatus.LOCKED_BY_COLLEGE) {
              affectedStudentIdsForGpa.add(stuRow.id);
            }
          } else if (sheet.dataset === 'theses') {
            const stuRow = this.db
              .prepare('SELECT id FROM students WHERE UPPER(registration_no) = UPPER(?)')
              .get(String(d.registrationNo)) as { id: string } | undefined;
            if (!stuRow) {
              throw new Decree501Error(
                400,
                'STUDENT_NOT_FOUND',
                `الطالب (${String(d.registrationNo)}) غير موجود.`,
                `Student (${String(d.registrationNo)}) not found.`
              );
            }

            const existingThesis = this.db
              .prepare('SELECT id FROM theses WHERE student_id = ?')
              .get(stuRow.id) as { id: string } | undefined;

            let thesisId = existingThesis?.id;
            if (!thesisId) {
              thesisId = `ths-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  `INSERT INTO theses (
                    id, student_id, title_ar, title_en, proposal_approved_at, plagiarism_pct,
                    is_ready_for_defense, defense_date, defense_venue, verdict, decree_ref
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  thesisId,
                  stuRow.id,
                  String(d.titleAr),
                  String(d.titleEn),
                  d.proposalApprovedAt ? String(d.proposalApprovedAt) : null,
                  d.plagiarismPct !== null && d.plagiarismPct !== undefined
                    ? Number(d.plagiarismPct)
                    : null,
                  d.isReadyForDefense ? 1 : 0,
                  d.defenseDate ? String(d.defenseDate) : null,
                  d.defenseVenue ? String(d.defenseVenue) : null,
                  d.verdict ? String(d.verdict) : null,
                  d.decreeRef ? String(d.decreeRef) : cleanDecreeRef
                );
              created += 1;
            } else {
              this.db
                .prepare(
                  `UPDATE theses
                   SET title_ar = ?, title_en = ?, proposal_approved_at = ?, plagiarism_pct = ?,
                       is_ready_for_defense = ?, defense_date = ?, defense_venue = ?,
                       verdict = ?, decree_ref = ?
                   WHERE id = ?`
                )
                .run(
                  String(d.titleAr),
                  String(d.titleEn),
                  d.proposalApprovedAt ? String(d.proposalApprovedAt) : null,
                  d.plagiarismPct !== null && d.plagiarismPct !== undefined
                    ? Number(d.plagiarismPct)
                    : null,
                  d.isReadyForDefense ? 1 : 0,
                  d.defenseDate ? String(d.defenseDate) : null,
                  d.defenseVenue ? String(d.defenseVenue) : null,
                  d.verdict ? String(d.verdict) : null,
                  d.decreeRef ? String(d.decreeRef) : cleanDecreeRef,
                  thesisId
                );
              updated += 1;
            }

            if (d.primarySupervisorEmail || d.coSupervisorEmail) {
              this.db.prepare('DELETE FROM supervisor_assignments WHERE thesis_id = ?').run(thesisId);
              const insSup = this.db.prepare(
                'INSERT INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type) VALUES (?, ?, ?, ?)'
              );
              if (d.primarySupervisorEmail) {
                const supId = resolveUserIdByEmail(String(d.primarySupervisorEmail));
                if (supId) {
                  insSup.run(`sup-${crypto.randomUUID().slice(0, 8)}`, thesisId, supId, 'PRIMARY');
                }
              }
              if (d.coSupervisorEmail) {
                const coSupId = resolveUserIdByEmail(String(d.coSupervisorEmail));
                if (coSupId) {
                  insSup.run(
                    `sup-${crypto.randomUUID().slice(0, 8)}`,
                    thesisId,
                    coSupId,
                    'CO_SUPERVISOR'
                  );
                }
              }
            }
            targetEntityId = thesisId;
          } else if (sheet.dataset === 'refaq_legacy_theses') {
            const facultyName = String(d.faculty).trim();
            const deptName = String(d.department).trim();
            const degreeTrack = String(d.degreeTrack) as DegreeTrack;
            const studentNumber = String(d.studentNumber).trim();
            const studentName = String(d.studentName).trim();
            const titleAr = String(d.titleAr).trim();
            const titleEn = String(d.titleEn).trim();
            const supervisorName = d.supervisorName ? String(d.supervisorName).trim() : null;
            const supervisorUserId = d.supervisorUserId ? String(d.supervisorUserId) : null;
            const academicYear = d.academicYear ? String(d.academicYear).trim() : 'أرشيف سابق';
            const submissionIso = d.submissionDate ? String(d.submissionDate) : null;
            const similarityRatio =
              d.similarityRatio !== null && d.similarityRatio !== undefined
                ? Number(d.similarityRatio)
                : null;
            const currentState = String(d.currentState) as StudentLifecycleState;
            const verdict = d.verdict ? String(d.verdict) : null;
            const isReadyForDefense = Boolean(d.isReadyForDefense);
            const defenseGradeScore =
              d.defenseGradeScore !== null && d.defenseGradeScore !== undefined
                ? Number(d.defenseGradeScore)
                : null;
            const defenseGradeRaw = d.defenseGradeRaw ? String(d.defenseGradeRaw) : null;
            const verificationCode = d.verificationCode ? String(d.verificationCode).trim() : null;

            // 1) Resolve or auto-provision College
            const normFaculty = normalizeTextForMatch(facultyName);
            const allColleges = this.db
              .prepare('SELECT id, code, name_ar, name_en FROM colleges')
              .all() as { id: string; code: string; name_ar: string; name_en: string }[];
            let collegeId =
              allColleges.find((c) =>
                [c.code, c.name_ar, c.name_en].some((v) => normalizeTextForMatch(v) === normFaculty)
              )?.id ?? null;
            if (!collegeId) {
              collegeId = `col-${crypto.randomUUID().slice(0, 8)}`;
              const colCode = makeShortCode('FAC', normFaculty || facultyName);
              this.db
                .prepare(
                  'INSERT INTO colleges (id, university_id, name_ar, name_en, code) VALUES (?, ?, ?, ?, ?)'
                )
                .run(collegeId, 'univ-alrifaq', facultyName, facultyName, colCode);
            }

            // 2) Resolve or auto-provision Department
            const normDept = normalizeTextForMatch(deptName);
            const deptRows = this.db
              .prepare('SELECT id, code, name_ar, name_en FROM departments WHERE college_id = ?')
              .all(collegeId) as { id: string; code: string; name_ar: string; name_en: string }[];
            let deptId =
              deptRows.find((dep) =>
                [dep.code, dep.name_ar, dep.name_en].some((v) => normalizeTextForMatch(v) === normDept)
              )?.id ?? null;
            if (!deptId) {
              deptId = `dept-${crypto.randomUUID().slice(0, 8)}`;
              const depCode = makeShortCode('DEPT', `${collegeId}::${normDept || deptName}`);
              this.db
                .prepare(
                  'INSERT INTO departments (id, college_id, name_ar, name_en, code) VALUES (?, ?, ?, ?, ?)'
                )
                .run(deptId, collegeId, deptName, deptName, depCode);
            }

            // 3) Resolve or auto-provision Academic Program for (department_id, degree_track)
            let prog = this.db
              .prepare(
                'SELECT id, required_credits FROM academic_programs WHERE department_id = ? AND degree_track = ? LIMIT 1'
              )
              .get(deptId, degreeTrack) as { id: string; required_credits: number } | undefined;
            if (!prog) {
              const progId = `prog-${crypto.randomUUID().slice(0, 8)}`;
              const isDoc = degreeTrack === DegreeTrack.DOCTORATE;
              const reqCreds = isDoc ? 18 : 24;
              const progCode = makeShortCode(isDoc ? 'PHD' : 'MSC', `${deptId}::${degreeTrack}`);
              const progNameAr = `${isDoc ? 'دكتوراه' : 'ماجستير'} — ${deptName}`;
              const progNameEn = `${isDoc ? 'Ph.D.' : 'M.Sc.'} — ${deptName}`;
              this.db
                .prepare(
                  `INSERT INTO academic_programs (
                    id, department_id, code, name_ar, name_en, degree_track,
                    required_credits, min_course_pass_grade, min_graduation_gpa,
                    max_suspension_terms, max_retake_credits_cap
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  progId,
                  deptId,
                  progCode,
                  progNameAr,
                  progNameEn,
                  degreeTrack,
                  reqCreds,
                  academicParams.minCoursePassGrade,
                  academicParams.minGraduationGpa,
                  academicParams.maxSuspensionTerms,
                  academicParams.maxRetakeCreditsCap
                );
              prog = { id: progId, required_credits: reqCreds };
            }

            // 4) Resolve or create legacy Student + User (no default password; password_hash remains NULL)
            const existingStu = this.db
              .prepare('SELECT id, user_id, cumulative_gpa, earned_credits FROM students WHERE UPPER(registration_no) = UPPER(?)')
              .get(studentNumber) as
              | { id: string; user_id: string; cumulative_gpa: number; earned_credits: number }
              | undefined;

            const isGraduated = currentState === StudentLifecycleState.GRADUATED;
            const compPassed =
              degreeTrack === DegreeTrack.DOCTORATE && isGraduated ? 1 : 0;
            const computedGpa =
              defenseGradeScore !== null ? defenseGradeScore : existingStu?.cumulative_gpa ?? 0;
            const computedCredits = isGraduated
              ? prog.required_credits
              : existingStu?.earned_credits ?? 0;

            let studentId: string;
            if (!existingStu) {
              const seedHash = crypto
                .createHash('sha256')
                .update(studentNumber)
                .digest('hex')
                .slice(0, 12);
              const slug =
                studentNumber
                  .toLowerCase()
                  .replace(/[^a-z0-9]/g, '')
                  .slice(0, 14) || 'stu';
              const legacyEmail = `legacy.${slug}.${seedHash.slice(0, 6)}@archive.alrifaq.edu.ly`;
              const legacyNid = `LEG-${seedHash.toUpperCase()}`;
              const userId = `usr-stu-${crypto.randomUUID().slice(0, 8)}`;

              this.db
                .prepare(
                  `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, password_hash)
                   VALUES (?, ?, ?, ?, ?, 'طالب دراسات عليا (أرشيف)', 'Graduate Student (Archive)', NULL)`
                )
                .run(userId, legacyEmail, legacyNid, studentName, studentName);
              this.db
                .prepare(
                  "INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, 'GRADUATE_STUDENT', NULL)"
                )
                .run(`role-${crypto.randomUUID().slice(0, 8)}`, userId);
              this.db
                .prepare(
                  "INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'DEPARTMENT', ?)"
                )
                .run(`scope-${crypto.randomUUID().slice(0, 8)}`, userId, deptId);

              studentId = `stu-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  `INSERT INTO students (
                    id, registration_no, user_id, program_id, current_state,
                    cumulative_gpa, earned_credits, comprehensive_exam_passed, enrolled_term
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  studentId,
                  studentNumber,
                  userId,
                  prog.id,
                  currentState,
                  computedGpa,
                  computedCredits,
                  compPassed,
                  academicYear
                );
              this.db
                .prepare(
                  'INSERT OR IGNORE INTO student_notification_preferences (student_id, email_enabled, in_app_enabled) VALUES (?, 1, 1)'
                )
                .run(studentId);
              this.db
                .prepare(
                  `INSERT INTO student_state_transitions (
                    id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role
                  ) VALUES (?, ?, 'APPLICANT', ?, 'LEGACY_REFAQ_ARCHIVE_MIGRATION', ?, ?, ?, ?)`
                )
                .run(
                  `tr-${crypto.randomUUID().slice(0, 8)}`,
                  studentId,
                  currentState,
                  cleanDecreeRef,
                  `Imported from ${params.fileName}`,
                  params.actorUserId,
                  params.actorRole
                );
              created += 1;
            } else {
              studentId = existingStu.id;
              const targetRoles = (
                this.db
                  .prepare('SELECT role_code FROM user_roles WHERE user_id = ?')
                  .all(existingStu.user_id) as { role_code: string }[]
              ).map((r) => r.role_code);
              if (targetRoles.includes(RoleCode.SYSTEM_ADMIN)) {
                throw new Decree501Error(
                  403,
                  'PROTECTED_ACCOUNT_IMPORT_BLOCKED',
                  'لا يجوز تعديل حساب مسؤول النظام عبر استيراد الأرشيف.',
                  'Protected SYSTEM_ADMIN account cannot be modified.'
                );
              }
              this.db
                .prepare('UPDATE users SET full_name_ar = ?, full_name_en = ? WHERE id = ?')
                .run(studentName, studentName, existingStu.user_id);
              this.db
                .prepare(
                  `UPDATE students
                   SET program_id = ?, current_state = ?, cumulative_gpa = ?, earned_credits = ?,
                       comprehensive_exam_passed = CASE WHEN ? = 1 THEN 1 ELSE comprehensive_exam_passed END,
                       enrolled_term = ?
                   WHERE id = ?`
                )
                .run(
                  prog.id,
                  currentState,
                  computedGpa,
                  computedCredits,
                  compPassed,
                  academicYear,
                  existingStu.id
                );
              updated += 1;
            }

            // 5) Upsert Thesis record
            const archiveNotes = JSON.stringify({
              source: 'refaq_legacy_archive',
              academicYear,
              supervisorName,
              defenseGrade: defenseGradeRaw ?? defenseGradeScore,
              verificationCode,
              migratedAt: new Date().toISOString(),
            });
            const defenseDateVal =
              isGraduated || currentState === StudentLifecycleState.DEFENSE_SCHEDULED
                ? submissionIso
                : null;
            const existingThesis = this.db
              .prepare('SELECT id FROM theses WHERE student_id = ?')
              .get(studentId) as { id: string } | undefined;

            let thesisId = existingThesis?.id;
            if (!thesisId) {
              thesisId = `ths-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  `INSERT INTO theses (
                    id, student_id, title_ar, title_en, proposal_approved_at, plagiarism_pct,
                    is_ready_for_defense, defense_date, defense_notes, verdict, decree_ref
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  thesisId,
                  studentId,
                  titleAr,
                  titleEn,
                  submissionIso,
                  similarityRatio,
                  isReadyForDefense ? 1 : 0,
                  defenseDateVal,
                  archiveNotes,
                  verdict,
                  cleanDecreeRef
                );
            } else {
              this.db
                .prepare(
                  `UPDATE theses
                   SET title_ar = ?, title_en = ?,
                       proposal_approved_at = COALESCE(?, proposal_approved_at),
                       plagiarism_pct = COALESCE(?, plagiarism_pct),
                       is_ready_for_defense = ?,
                       defense_date = COALESCE(?, defense_date),
                       defense_notes = ?,
                       verdict = COALESCE(?, verdict),
                       decree_ref = ?
                   WHERE id = ?`
                )
                .run(
                  titleAr,
                  titleEn,
                  submissionIso,
                  similarityRatio,
                  isReadyForDefense ? 1 : 0,
                  defenseDateVal,
                  archiveNotes,
                  verdict,
                  cleanDecreeRef,
                  thesisId
                );
            }

            if (supervisorUserId) {
              this.db
                .prepare("DELETE FROM supervisor_assignments WHERE thesis_id = ? AND role_type = 'PRIMARY'")
                .run(thesisId);
              this.db
                .prepare(
                  "INSERT INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type) VALUES (?, ?, ?, 'PRIMARY')"
                )
                .run(`sup-${crypto.randomUUID().slice(0, 8)}`, thesisId, supervisorUserId);
              const hasThesisScope = this.db
                .prepare(
                  "SELECT 1 FROM user_scopes WHERE user_id = ? AND scope_level = 'THESIS' AND target_id = ?"
                )
                .get(supervisorUserId, thesisId);
              if (!hasThesisScope) {
                this.db
                  .prepare(
                    "INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'THESIS', ?)"
                  )
                  .run(`scope-${crypto.randomUUID().slice(0, 8)}`, supervisorUserId, thesisId);
              }
            }

            // 6) Public QR/Serial Verification Record when verificationCode is given or degree graduated
            if (verificationCode || (isGraduated && verdict === DefenseVerdict.APPROVED_AS_IS)) {
              const serialNo =
                verificationCode || `LEG-${studentId.replace(/^stu-/, '').toUpperCase()}`;
              const existingDoc = this.db
                .prepare('SELECT hash, student_id FROM document_verifications WHERE UPPER(serial_no) = UPPER(?)')
                .get(serialNo) as { hash: string; student_id: string | null } | undefined;
              if (existingDoc && existingDoc.student_id && existingDoc.student_id !== studentId) {
                throw new Decree501Error(
                  409,
                  'DUPLICATE_VERIFICATION_CODE',
                  `رمز التحقق (${serialNo}) مسجل مسبقاً لطالب آخر.`,
                  `Verification code (${serialNo}) is already registered to another student.`
                );
              }
              const docHash =
                existingDoc?.hash ??
                `legdoc-${crypto
                  .createHash('sha256')
                  .update(`${studentId}|${serialNo}`)
                  .digest('hex')
                  .slice(0, 24)}`;
              const issuedAt = submissionIso ?? new Date().toISOString();
              const hmacDigest = computeDocumentHmacDigest({
                hash: docHash,
                serialNo,
                formType: 'graduation_certificate',
                targetId: studentId,
                issuedAt,
              });
              const snapshotJson = JSON.stringify({
                hmacDigest,
                source: 'refaq_legacy_archive',
                studentNumber,
                studentName,
                degreeTrack,
                faculty: facultyName,
                department: deptName,
                thesisTitleAr: titleAr,
                thesisTitleEn: titleEn,
                supervisorName,
                academicYear,
                similarityRatio,
                defenseGrade: defenseGradeRaw ?? defenseGradeScore,
              });

              if (existingDoc) {
                this.db
                  .prepare(
                    `UPDATE document_verifications
                     SET student_id = ?, decree_ref = ?, snapshot_json = ?, issued_at = ?, issued_by_user_id = ?, revoked_at = NULL
                     WHERE hash = ?`
                  )
                  .run(studentId, cleanDecreeRef, snapshotJson, issuedAt, params.actorUserId, docHash);
              } else {
                this.db
                  .prepare(
                    `INSERT INTO document_verifications (
                      hash, serial_no, form_type, student_id, course_id, is_draft_watermark,
                      decree_ref, snapshot_json, issued_by_user_id, issued_at
                    ) VALUES (?, ?, 'graduation_certificate', ?, NULL, 0, ?, ?, ?, ?)`
                  )
                  .run(
                    docHash,
                    serialNo,
                    studentId,
                    cleanDecreeRef,
                    snapshotJson,
                    params.actorUserId,
                    issuedAt
                  );
              }
            }
            targetEntityId = studentId;
          } else if (sheet.dataset === 'refaq_legacy_students') {
            const studentNumber = String(d.studentNumber).trim();
            const nationalId = String(d.nationalId).trim();
            const fullNameAr = String(d.fullNameAr).trim();
            const fullNameEn = String(d.fullNameEn || fullNameAr).trim();
            const email = String(d.email).trim().toLowerCase();
            const phoneNumber = d.phoneNumber ? String(d.phoneNumber).trim() : null;
            const nationality = d.nationality ? String(d.nationality).trim() : null;
            const degreeTrack = String(d.degreeTrack) as DegreeTrack;
            const facultyName = String(d.facultyAr).trim();
            const deptName = String(d.departmentAr).trim();
            const specName = String(d.specializationAr).trim();
            const enrolledTerm = String(d.enrolledTerm || 'أرشيف سابق').trim();

            // 1) Resolve or auto-provision College
            const normFaculty = normalizeTextForMatch(facultyName);
            const allColleges = this.db
              .prepare('SELECT id, code, name_ar, name_en FROM colleges')
              .all() as { id: string; code: string; name_ar: string; name_en: string }[];
            let collegeId =
              allColleges.find((c) =>
                [c.code, c.name_ar, c.name_en].some((v) => normalizeTextForMatch(v) === normFaculty)
              )?.id ?? null;
            if (!collegeId) {
              collegeId = `col-${crypto.randomUUID().slice(0, 8)}`;
              const colCode = makeShortCode('FAC', normFaculty || facultyName);
              this.db
                .prepare(
                  'INSERT INTO colleges (id, university_id, name_ar, name_en, code) VALUES (?, ?, ?, ?, ?)'
                )
                .run(collegeId, 'univ-alrifaq', facultyName, facultyName, colCode);
            }

            // 2) Resolve or auto-provision Department
            const normDept = normalizeTextForMatch(deptName);
            const deptRows = this.db
              .prepare('SELECT id, code, name_ar, name_en FROM departments WHERE college_id = ?')
              .all(collegeId) as { id: string; code: string; name_ar: string; name_en: string }[];
            let deptId =
              deptRows.find((dep) =>
                [dep.code, dep.name_ar, dep.name_en].some((v) => normalizeTextForMatch(v) === normDept)
              )?.id ?? null;
            if (!deptId) {
              deptId = `dept-${crypto.randomUUID().slice(0, 8)}`;
              const depCode = makeShortCode('DEPT', `${collegeId}::${normDept || deptName}`);
              this.db
                .prepare(
                  'INSERT INTO departments (id, college_id, name_ar, name_en, code) VALUES (?, ?, ?, ?, ?)'
                )
                .run(deptId, collegeId, deptName, deptName, depCode);
            }

            // 3) Resolve or auto-provision Academic Program for (department_id, specialization, degree_track)
            const normSpec = normalizeTextForMatch(specName);
            const deptProgs = this.db
              .prepare(
                'SELECT id, code, name_ar, name_en, degree_track, required_credits FROM academic_programs WHERE department_id = ? AND degree_track = ?'
              )
              .all(deptId, degreeTrack) as Array<{
              id: string;
              code: string;
              name_ar: string;
              name_en: string;
              degree_track: string;
              required_credits: number;
            }>;
            let progId =
              deptProgs.find((p) =>
                [p.code, p.name_ar, p.name_en].some((v) => {
                  const pv = normalizeTextForMatch(v);
                  return pv === normSpec || (normSpec.length >= 4 && pv.includes(normSpec));
                })
              )?.id ?? null;
            if (!progId) {
              progId = `prog-${crypto.randomUUID().slice(0, 8)}`;
              const isDoc = degreeTrack === DegreeTrack.DOCTORATE;
              const reqCreds = isDoc ? 18 : 24;
              const progCode = makeShortCode(
                isDoc ? 'PHD' : 'MSC',
                `${deptId}::${degreeTrack}::${normSpec || specName}`
              );
              const progNameAr = `${isDoc ? 'دكتوراه' : 'ماجستير'} — ${specName}`;
              const progNameEn = `${isDoc ? 'Ph.D.' : 'M.Sc.'} — ${specName}`;
              this.db
                .prepare(
                  `INSERT INTO academic_programs (
                    id, department_id, code, name_ar, name_en, degree_track,
                    required_credits, min_course_pass_grade, min_graduation_gpa,
                    max_suspension_terms, max_retake_credits_cap
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                  progId,
                  deptId,
                  progCode,
                  progNameAr,
                  progNameEn,
                  degreeTrack,
                  reqCreds,
                  academicParams.minCoursePassGrade,
                  academicParams.minGraduationGpa,
                  academicParams.maxSuspensionTerms,
                  academicParams.maxRetakeCreditsCap
                );
            }

            // 4) Upsert Student + Passwordless User
            const existingStu = this.db
              .prepare('SELECT id, user_id FROM students WHERE UPPER(registration_no) = UPPER(?)')
              .get(studentNumber) as { id: string; user_id: string } | undefined;

            let studentId: string;
            if (!existingStu) {
              const userId = `usr-stu-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, phone_number, password_hash)
                   VALUES (?, ?, ?, ?, ?, 'طالب دراسات عليا (مرحّل)', 'Graduate Student (Migrated)', ?, NULL)`
                )
                .run(userId, email, nationalId, fullNameAr, fullNameEn, phoneNumber);
              this.db
                .prepare(
                  "INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, 'GRADUATE_STUDENT', NULL)"
                )
                .run(`role-${crypto.randomUUID().slice(0, 8)}`, userId);
              this.db
                .prepare(
                  "INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'DEPARTMENT', ?)"
                )
                .run(`scope-${crypto.randomUUID().slice(0, 8)}`, userId, deptId);

              studentId = `stu-${crypto.randomUUID().slice(0, 8)}`;
              this.db
                .prepare(
                  `INSERT INTO students (
                    id, registration_no, user_id, program_id, current_state,
                    cumulative_gpa, earned_credits, enrolled_term, nationality
                  ) VALUES (?, ?, ?, ?, ?, 0.0, 0, ?, ?)`
                )
                .run(
                  studentId,
                  studentNumber,
                  userId,
                  progId,
                  StudentLifecycleState.ACTIVE_COURSEWORK,
                  enrolledTerm,
                  nationality
                );
              this.db
                .prepare(
                  'INSERT OR IGNORE INTO student_notification_preferences (student_id, email_enabled, in_app_enabled) VALUES (?, 1, 1)'
                )
                .run(studentId);
              this.db
                .prepare(
                  `INSERT INTO student_state_transitions (
                    id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role
                  ) VALUES (?, ?, 'APPLICANT', ?, 'LEGACY_REFAQ_STUDENTS_MIGRATION', ?, ?, ?, ?)`
                )
                .run(
                  `tr-${crypto.randomUUID().slice(0, 8)}`,
                  studentId,
                  StudentLifecycleState.ACTIVE_COURSEWORK,
                  cleanDecreeRef,
                  `Imported from ${params.fileName}`,
                  params.actorUserId,
                  params.actorRole
                );
              created += 1;
            } else {
              studentId = existingStu.id;
              const targetRoles = (
                this.db
                  .prepare('SELECT role_code FROM user_roles WHERE user_id = ?')
                  .all(existingStu.user_id) as { role_code: string }[]
              ).map((r) => r.role_code);
              if (targetRoles.includes(RoleCode.SYSTEM_ADMIN)) {
                throw new Decree501Error(
                  403,
                  'PROTECTED_ACCOUNT_IMPORT_BLOCKED',
                  'لا يجوز تعديل حساب مسؤول النظام عبر الاستيراد.',
                  'Protected SYSTEM_ADMIN account cannot be modified.'
                );
              }
              this.db
                .prepare(
                  `UPDATE users
                   SET email = ?, national_id = ?, full_name_ar = ?, full_name_en = ?,
                       phone_number = COALESCE(?, phone_number)
                   WHERE id = ?`
                )
                .run(email, nationalId, fullNameAr, fullNameEn, phoneNumber, existingStu.user_id);
              this.db
                .prepare(
                  `UPDATE students
                   SET program_id = ?, enrolled_term = ?, nationality = COALESCE(?, nationality)
                   WHERE id = ?`
                )
                .run(progId, enrolledTerm, nationality, studentId);
              updated += 1;
            }
            targetEntityId = studentId;
          }

          recordAudits.push({
            datasetKey: sheet.dataset,
            rowNumber: row.rowNumber,
            recordKey: row.key,
            entityType: entityTypeByDataset[sheet.dataset],
            entityId: targetEntityId,
            action: row.action,
            summaryAr: row.summaryAr,
            summaryEn: row.summaryEn,
            mappedPayload: d,
            warnings: row.warningsEn,
            errors: row.errorsEn,
          });
        }

        totalCreated += created;
        totalUpdated += updated;
        totalSkipped += skipped;
        totalErrorSkipped += errored;
        sheetResults.push({
          dataset: sheet.dataset,
          sheetName: sheet.sheetName,
          createdCount: created,
          updatedCount: updated,
          skippedCount: skipped,
          errorCount: errored,
        });
      }

      for (const stuId of affectedStudentIdsForGpa) {
        this.rules.recalculateStudentGPA(stuId);
      }

      const datasetKeySummary = preview.detectedMasterWorkbook
        ? 'master_workbook'
        : preview.sheets[0].dataset;

      auditLogId = writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'LEGACY_SIS_EXCEL_IMPORT',
        entityType: 'LegacyMigration',
        entityId: datasetKeySummary,
        newValues: {
          batchId,
          fileName: params.fileName.slice(0, 120),
          fileFormat: preview.fileFormat,
          duplicateMode,
          errorMode,
          appliedFieldMapping: preview.appliedFieldMapping ?? null,
          createdCount: totalCreated,
          updatedCount: totalUpdated,
          skippedCount: totalSkipped,
          errorRowsSkipped: totalErrorSkipped,
          gpaRecalculatedStudents: affectedStudentIdsForGpa.size,
          sheets: sheetResults,
        },
        decreeRef: cleanDecreeRef,
        ipAddress: params.ipAddress,
      });

      this.db
        .prepare(
          `INSERT INTO migration_batches (
            id, audit_log_id, file_name, file_format, dataset_key, duplicate_mode, error_mode,
            decree_ref, field_mapping_json, total_rows, created_count, updated_count,
            skipped_count, error_count, gpa_recalculated_count, executed_by_user_id,
            executed_by_role, ip_address
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          batchId,
          auditLogId,
          params.fileName.slice(0, 160),
          preview.fileFormat,
          datasetKeySummary,
          duplicateMode,
          errorMode,
          cleanDecreeRef,
          preview.appliedFieldMapping ? JSON.stringify(preview.appliedFieldMapping) : null,
          preview.summary.totalRows,
          totalCreated,
          totalUpdated,
          totalSkipped,
          totalErrorSkipped,
          affectedStudentIdsForGpa.size,
          params.actorUserId,
          params.actorRole,
          params.ipAddress ?? '127.0.0.1'
        );

      const insRecAudit = this.db.prepare(
        `INSERT INTO migration_record_audits (
          id, batch_id, dataset_key, row_number, record_key, entity_type, entity_id,
          action, summary_ar, summary_en, mapped_payload_json,
          validation_warnings_json, validation_errors_json, decree_ref, actor_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const rec of recordAudits) {
        insRecAudit.run(
          `mra-${crypto.randomUUID().slice(0, 10)}`,
          batchId,
          rec.datasetKey,
          rec.rowNumber,
          rec.recordKey.slice(0, 120),
          rec.entityType,
          rec.entityId,
          rec.action,
          rec.summaryAr.slice(0, 300),
          rec.summaryEn.slice(0, 300),
          JSON.stringify(rec.mappedPayload),
          rec.warnings.length > 0 ? JSON.stringify(rec.warnings) : null,
          rec.errors.length > 0 ? JSON.stringify(rec.errors) : null,
          cleanDecreeRef,
          params.actorUserId
        );
      }
    })();

    return {
      committed: true,
      auditLogId,
      batchId,
      fileFormat: preview.fileFormat,
      decreeRef: cleanDecreeRef,
      duplicateMode,
      errorMode,
      summary: {
        sheetsCommitted: sheetResults.length,
        createdCount: totalCreated,
        updatedCount: totalUpdated,
        skippedCount: totalSkipped,
        errorRowsSkipped: totalErrorSkipped,
        gpaRecalculatedStudents: affectedStudentIdsForGpa.size,
      },
      sheetResults,
    };
  }

  listMigrationBatches(limit = 30): MigrationBatchRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
    const rows = this.db
      .prepare(
        `SELECT mb.*, u.full_name_ar as actor_name_ar, u.full_name_en as actor_name_en
         FROM migration_batches mb
         JOIN users u ON u.id = mb.executed_by_user_id
         ORDER BY mb.created_at DESC
         LIMIT ?`
      )
      .all(safeLimit) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      let fieldMapping: Record<string, string> | null = null;
      try {
        fieldMapping = r.field_mapping_json
          ? (JSON.parse(String(r.field_mapping_json)) as Record<string, string>)
          : null;
      } catch {
        fieldMapping = null;
      }
      return {
        id: String(r.id),
        auditLogId: r.audit_log_id ? String(r.audit_log_id) : null,
        fileName: String(r.file_name),
        fileFormat: String(r.file_format) as MigrationFileFormat,
        datasetKey: String(r.dataset_key),
        duplicateMode: String(r.duplicate_mode) as 'UPSERT' | 'SKIP',
        errorMode: String(r.error_mode) as 'STRICT' | 'VALID_ONLY',
        decreeRef: String(r.decree_ref),
        fieldMapping,
        totalRows: Number(r.total_rows),
        createdCount: Number(r.created_count),
        updatedCount: Number(r.updated_count),
        skippedCount: Number(r.skipped_count),
        errorCount: Number(r.error_count),
        gpaRecalculatedCount: Number(r.gpa_recalculated_count),
        executedByUserId: String(r.executed_by_user_id),
        actorNameAr: String(r.actor_name_ar),
        actorNameEn: String(r.actor_name_en),
        executedByRole: String(r.executed_by_role),
        createdAt: String(r.created_at),
      };
    });
  }

  listMigrationRecordAudits(filters: {
    batchId?: string;
    datasetKey?: string;
    action?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }): { total: number; records: MigrationRecordAuditItem[] } {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filters.batchId) {
      clauses.push('mra.batch_id = ?');
      params.push(filters.batchId);
    }
    if (filters.datasetKey) {
      clauses.push('mra.dataset_key = ?');
      params.push(filters.datasetKey);
    }
    if (filters.action && filters.action !== 'ALL') {
      clauses.push('mra.action = ?');
      params.push(filters.action);
    }
    if (filters.search && filters.search.trim()) {
      const q = `%${filters.search.trim()}%`;
      clauses.push(
        '(mra.record_key LIKE ? OR mra.summary_ar LIKE ? OR mra.summary_en LIKE ? OR mra.decree_ref LIKE ?)'
      );
      params.push(q, q, q, q);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) as c FROM migration_record_audits mra ${whereSql}`)
      .get(...params) as { c: number };

    const safeLimit = Math.max(1, Math.min(500, Math.round(filters.limit ?? 100)));
    const safeOffset = Math.max(0, Math.round(filters.offset ?? 0));

    const rows = this.db
      .prepare(
        `SELECT mra.*, mb.file_name, mb.file_format,
                u.full_name_ar as actor_name_ar, u.full_name_en as actor_name_en
         FROM migration_record_audits mra
         LEFT JOIN migration_batches mb ON mb.id = mra.batch_id
         JOIN users u ON u.id = mra.actor_user_id
         ${whereSql}
         ORDER BY mra.created_at DESC, mra.row_number ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, safeLimit, safeOffset) as Array<Record<string, unknown>>;

    const safeJsonParse = <T,>(raw: unknown, fallback: T): T => {
      if (!raw) return fallback;
      try {
        return JSON.parse(String(raw)) as T;
      } catch {
        return fallback;
      }
    };

    return {
      total: totalRow.c,
      records: rows.map((r) => ({
        id: String(r.id),
        batchId: String(r.batch_id),
        fileName: r.file_name ? String(r.file_name) : null,
        fileFormat: r.file_format ? (String(r.file_format) as MigrationFileFormat) : null,
        datasetKey: String(r.dataset_key),
        rowNumber: Number(r.row_number),
        recordKey: String(r.record_key),
        entityType: String(r.entity_type),
        entityId: r.entity_id ? String(r.entity_id) : null,
        action: String(r.action) as MigrationRecordAuditItem['action'],
        summaryAr: String(r.summary_ar),
        summaryEn: String(r.summary_en),
        mappedPayload: safeJsonParse<Record<string, unknown> | null>(r.mapped_payload_json, null),
        validationWarnings: safeJsonParse<string[]>(r.validation_warnings_json, []),
        validationErrors: safeJsonParse<string[]>(r.validation_errors_json, []),
        decreeRef: String(r.decree_ref),
        actorUserId: String(r.actor_user_id),
        actorNameAr: String(r.actor_name_ar),
        actorNameEn: String(r.actor_name_en),
        createdAt: String(r.created_at),
      })),
    };
  }
}
