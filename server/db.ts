import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { GraduatedArchiveService } from './services/archive.service';

export function createDatabase(dbPath?: string): Database.Database {
  const resolvedPath =
    dbPath || path.resolve(process.cwd(), 'data', 'alrifaq_sis_501.db');

  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  initSchema(db);
  const demoPurgedRow = db
    .prepare(`SELECT value FROM system_config WHERE key = 'demo_data_purged'`)
    .get() as { value?: string } | undefined;
  const demoPurged = demoPurgedRow?.value === '1';

  if (!demoPurged) {
    seedDatabase(db);
  }
  ensureRolesSeeded(db);
  ensurePermissionsSeeded(db);
  if (!demoPurged) {
    ensureAdmissionsSeeded(db);
    ensureAttendanceSeeded(db);
    ensureAttendanceAlertsSeeded(db);
    ensureQaSeeded(db);
  }
  ensureAcademicTermsSeeded(db);
  if (!demoPurged) {
    ensureCurrentTermSectionAttendanceSeeded(db);
    ensureGraduateArchiveSeeded(db);
    ensureCoursePrerequisitesSeeded(db);
    ensureTransferEquivalenciesSeeded(db);
    ensureFacultyAdminDutiesSeeded(db);
  }
  ensureStudentRegistrySavedViewsSeeded(db);
  if (!demoPurged) {
    ensureAdvisingMeetingsSeeded(db);
    ensureExamDefenseSchedulesSeeded(db);
    ensureAnnouncementsSeeded(db);
    ensureProgramStudyPlansSeeded(db);
  }
  ensureGovernancePolicyHardened(db);
  ensureOfficialLeadershipNamesSynced(db);
  if (!demoPurged) {
    ensureTwoDepartmentsConsolidated(db);
  }
  ensureAccountingStudyPlanSeeded(db);
  ensureEpmStudyPlanSeeded(db);
  ensureLibyanAcademy2022RegulationsApplied(db);
  if (!demoPurged) {
    ensureFacultyProfileMetadataSeeded(db);
  }
  ensureFinancialFeeCatalogSeeded(db);
  ensureAccountingSpring2026ResultsSeeded(db);
  return db;
}

export function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS universities (
      id TEXT PRIMARY KEY,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      ministry_code TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS colleges (
      id TEXT PRIMARY KEY,
      university_id TEXT NOT NULL REFERENCES universities(id),
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      code TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL REFERENCES colleges(id),
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      code TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS academic_programs (
      id TEXT PRIMARY KEY,
      department_id TEXT NOT NULL REFERENCES departments(id),
      code TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      degree_track TEXT NOT NULL,
      required_credits INTEGER NOT NULL,
      required_elective_credits INTEGER NOT NULL DEFAULT 0,
      max_elective_credits INTEGER NOT NULL DEFAULT 0,
      min_course_pass_grade REAL NOT NULL DEFAULT 65.00,
      min_graduation_gpa REAL NOT NULL DEFAULT 75.00,
      min_duration_months INTEGER NOT NULL DEFAULT 24,
      max_duration_months INTEGER NOT NULL DEFAULT 42,
      max_extension_months INTEGER NOT NULL DEFAULT 6,
      max_suspension_terms INTEGER NOT NULL DEFAULT 2,
      max_retake_credits_cap INTEGER NOT NULL DEFAULT 9
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      national_id TEXT NOT NULL UNIQUE,
      full_name_ar TEXT NOT NULL,
      full_name_en TEXT NOT NULL,
      academic_rank_ar TEXT NOT NULL,
      academic_rank_en TEXT NOT NULL,
      password_hash TEXT,
      phone_number TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      token_version INTEGER NOT NULL DEFAULT 1,
      academic_code TEXT,
      faculty_capacity TEXT NOT NULL DEFAULT 'PERMANENT',
      original_workplace_ar TEXT,
      original_workplace_en TEXT,
      bank_name TEXT,
      bank_branch TEXT,
      bank_account_no TEXT
    );

    CREATE TABLE IF NOT EXISTS roles (
      code TEXT PRIMARY KEY,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      description_ar TEXT NOT NULL DEFAULT '',
      description_en TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'ACADEMIC',
      is_system INTEGER NOT NULL DEFAULT 0,
      is_read_only INTEGER NOT NULL DEFAULT 0,
      base_role_code TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_roles (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_code TEXT NOT NULL,
      expires_at TEXT
    );

    CREATE TABLE IF NOT EXISTS user_scopes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      scope_level TEXT NOT NULL,
      target_id TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      registration_no TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id),
      program_id TEXT NOT NULL REFERENCES academic_programs(id),
      current_state TEXT NOT NULL,
      cumulative_gpa REAL NOT NULL DEFAULT 0.00,
      earned_credits INTEGER NOT NULL DEFAULT 0,
      retaken_credits_used INTEGER NOT NULL DEFAULT 0,
      academic_warnings_count INTEGER NOT NULL DEFAULT 0,
      used_suspension_terms INTEGER NOT NULL DEFAULT 0,
      consecutive_interrupted INTEGER NOT NULL DEFAULT 0,
      comprehensive_exam_passed INTEGER NOT NULL DEFAULT 0,
      financial_hold INTEGER NOT NULL DEFAULT 0,
      enrolled_term TEXT NOT NULL,
      clearance_completed INTEGER NOT NULL DEFAULT 0,
      clearance_completed_at TEXT,
      clearance_decree_ref TEXT,
      clearance_notes TEXT,
      clearance_by_user_id TEXT REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS student_state_transitions (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      from_state TEXT NOT NULL,
      to_state TEXT NOT NULL,
      event_name TEXT NOT NULL,
      decree_ref TEXT,
      notes TEXT,
      actor_user_id TEXT NOT NULL REFERENCES users(id),
      actor_role TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY,
      department_id TEXT NOT NULL REFERENCES departments(id),
      code TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      credits INTEGER NOT NULL,
      theory_hours INTEGER NOT NULL DEFAULT 3,
      practical_hours INTEGER NOT NULL DEFAULT 0,
      is_remedial INTEGER NOT NULL DEFAULT 0,
      is_archived INTEGER NOT NULL DEFAULT 0,
      instructor_user_id TEXT REFERENCES users(id),
      UNIQUE(department_id, code)
    );

    CREATE TABLE IF NOT EXISTS course_prerequisites (
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      prerequisite_course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      PRIMARY KEY (course_id, prerequisite_course_id),
      CHECK (course_id <> prerequisite_course_id)
    );

    CREATE TABLE IF NOT EXISTS course_enrollments (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id),
      term_code TEXT NOT NULL,
      section_code TEXT NOT NULL DEFAULT 'SEC-A',
      attempt_number INTEGER NOT NULL DEFAULT 1,
      is_retake_for_improvement INTEGER NOT NULL DEFAULT 0,
      absence_percentage REAL NOT NULL DEFAULT 0.0,
      has_approved_excuse INTEGER NOT NULL DEFAULT 0,
      is_barred_from_exam INTEGER NOT NULL DEFAULT 0,
      attendance_warning_issued INTEGER NOT NULL DEFAULT 0,
      attendance_barring_logged INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS grades (
      id TEXT PRIMARY KEY,
      enrollment_id TEXT NOT NULL UNIQUE REFERENCES course_enrollments(id) ON DELETE CASCADE,
      midterm_score REAL NOT NULL DEFAULT 0,
      research_activity REAL NOT NULL DEFAULT 0,
      final_exam_score REAL NOT NULL DEFAULT 0,
      total_score REAL NOT NULL DEFAULT 0,
      grade_label_ar TEXT NOT NULL DEFAULT 'قيد الرصد',
      grade_label_en TEXT NOT NULL DEFAULT 'Pending',
      is_passed INTEGER,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      submitted_by_user_id TEXT REFERENCES users(id),
      dept_approved_by_user_id TEXT REFERENCES users(id),
      locked_by_user_id TEXT REFERENCES users(id),
      locked_at TEXT,
      decree_ref TEXT
    );

    CREATE TABLE IF NOT EXISTS theses (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL UNIQUE REFERENCES students(id) ON DELETE CASCADE,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      proposal_approved_at TEXT,
      plagiarism_pct REAL,
      is_ready_for_defense INTEGER NOT NULL DEFAULT 0,
      defense_date TEXT,
      defense_venue TEXT,
      defense_notes TEXT,
      revisions_completed_at TEXT,
      revisions_decree_ref TEXT,
      verdict TEXT,
      decree_ref TEXT,
      midterm_eval_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
        midterm_eval_status IN ('PENDING', 'PASSED', 'REMEDIATION_REQUIRED', 'FAILED')
      ),
      midterm_eval_score REAL,
      midterm_eval_date TEXT,
      midterm_eval_decree_ref TEXT,
      midterm_eval_remarks_ar TEXT,
      midterm_eval_remarks_en TEXT,
      midterm_eval_by_user_id TEXT REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS supervisor_assignments (
      id TEXT PRIMARY KEY,
      thesis_id TEXT NOT NULL REFERENCES theses(id) ON DELETE CASCADE,
      supervisor_user_id TEXT NOT NULL REFERENCES users(id),
      role_type TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS periodic_reports (
      id TEXT PRIMARY KEY,
      thesis_id TEXT NOT NULL REFERENCES theses(id) ON DELETE CASCADE,
      report_term TEXT NOT NULL,
      completion_pct INTEGER NOT NULL,
      is_satisfactory INTEGER NOT NULL,
      remarks_ar TEXT NOT NULL,
      remarks_en TEXT NOT NULL,
      submitted_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS defense_committee_members (
      id TEXT PRIMARY KEY,
      thesis_id TEXT NOT NULL REFERENCES theses(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id),
      member_name_ar TEXT NOT NULL,
      member_name_en TEXT NOT NULL,
      affiliation_ar TEXT NOT NULL,
      affiliation_en TEXT NOT NULL,
      role_label TEXT NOT NULL,
      email TEXT,
      expires_at TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      role_used TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      old_values TEXT,
      new_values TEXT,
      decree_ref TEXT,
      ip_address TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TRIGGER IF NOT EXISTS prevent_audit_update
    BEFORE UPDATE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'AuditLog records are immutable under Decree 501 governance');
    END;

    CREATE TRIGGER IF NOT EXISTS prevent_audit_delete
    BEFORE DELETE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'AuditLog records cannot be deleted under Decree 501 governance');
    END;

    CREATE TABLE IF NOT EXISTS document_verifications (
      hash TEXT PRIMARY KEY,
      serial_no TEXT UNIQUE,
      form_type TEXT NOT NULL,
      student_id TEXT REFERENCES students(id),
      course_id TEXT REFERENCES courses(id),
      is_draft_watermark INTEGER NOT NULL DEFAULT 0,
      decree_ref TEXT,
      snapshot_json TEXT,
      issued_by_user_id TEXT NOT NULL REFERENCES users(id),
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      verification_count INTEGER NOT NULL DEFAULT 0,
      last_verified_at TEXT,
      revoked_at TEXT,
      revoked_by_user_id TEXT REFERENCES users(id),
      revoked_reason TEXT
    );

    CREATE TABLE IF NOT EXISTS student_requests (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      request_type TEXT NOT NULL,
      target_id TEXT,
      details TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_mfa_devices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_type TEXT NOT NULL CHECK (device_type IN ('TOTP', 'SMS', 'WHATSAPP')),
      label TEXT NOT NULL,
      totp_secret TEXT,
      phone_number TEXT,
      whatsapp_api_key TEXT,
      is_verified INTEGER NOT NULL DEFAULT 0,
      last_totp_step INTEGER,
      enroll_failed_attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS mfa_challenges (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL REFERENCES user_mfa_devices(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      consumed INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS mfa_challenge_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      preferred_role TEXT,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      send_count INTEGER NOT NULL DEFAULT 0,
      last_sent_at TEXT,
      consumed INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS mfa_backup_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS passcode_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      consumed INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notification_logs (
      id TEXT PRIMARY KEY,
      student_id TEXT REFERENCES students(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'IN_APP',
      subject TEXT,
      recipient_phone_masked TEXT NOT NULL,
      recipient_email_masked TEXT,
      course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
      term_code TEXT,
      absence_percentage REAL,
      message_preview TEXT NOT NULL,
      provider TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('SENT', 'SKIPPED', 'FAILED')),
      error_detail TEXT,
      triggered_by_user_id TEXT REFERENCES users(id),
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS grade_override_requests (
      id TEXT PRIMARY KEY,
      grade_id TEXT NOT NULL REFERENCES grades(id) ON DELETE CASCADE,
      enrollment_id TEXT NOT NULL REFERENCES course_enrollments(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      requested_by_user_id TEXT NOT NULL REFERENCES users(id),
      previous_status TEXT NOT NULL,
      current_midterm_score REAL NOT NULL,
      current_research_activity REAL NOT NULL,
      current_final_exam_score REAL NOT NULL,
      current_total_score REAL NOT NULL,
      proposed_midterm_score REAL,
      proposed_research_activity REAL,
      proposed_final_exam_score REAL,
      proposed_total_score REAL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('PENDING_DEPT_APPROVAL', 'APPROVED', 'REJECTED')),
      notified_hod_count INTEGER NOT NULL DEFAULT 0,
      notified_hod_names_json TEXT NOT NULL DEFAULT '[]',
      reviewed_by_user_id TEXT REFERENCES users(id),
      reviewer_notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_grade_override_dept_status
      ON grade_override_requests(department_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_grade_override_grade
      ON grade_override_requests(grade_id, status);

    CREATE TABLE IF NOT EXISTS student_notification_preferences (
      student_id TEXT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
      email_enabled INTEGER NOT NULL DEFAULT 1,
      in_app_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      category TEXT NOT NULL,
      description_ar TEXT NOT NULL DEFAULT '',
      description_en TEXT NOT NULL DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 0,
      created_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_code TEXT NOT NULL,
      permission_code TEXT NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
      PRIMARY KEY (role_code, permission_code)
    );

    CREATE TABLE IF NOT EXISTS user_permission_overrides (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      permission_code TEXT NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
      effect TEXT NOT NULL CHECK (effect IN ('ALLOW', 'DENY')),
      granted_by_user_id TEXT REFERENCES users(id),
      expires_at TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (user_id, permission_code)
    );

    CREATE TABLE IF NOT EXISTS admission_applications (
      id TEXT PRIMARY KEY,
      tracking_code TEXT NOT NULL UNIQUE,
      program_id TEXT NOT NULL REFERENCES academic_programs(id),
      full_name_ar TEXT NOT NULL,
      full_name_en TEXT NOT NULL,
      national_id TEXT NOT NULL,
      email TEXT NOT NULL,
      phone_number TEXT NOT NULL,
      gender TEXT NOT NULL DEFAULT 'M',
      city TEXT NOT NULL DEFAULT 'طرابلس',
      prior_degree_title TEXT NOT NULL,
      prior_university TEXT NOT NULL,
      prior_graduation_year INTEGER NOT NULL,
      prior_gpa REAL NOT NULL,
      target_term TEXT NOT NULL DEFAULT 'خريف 2026',
      study_mode TEXT NOT NULL DEFAULT 'FULL_TIME',
      research_interest TEXT NOT NULL DEFAULT '',
      documents_checklist TEXT NOT NULL DEFAULT '[]',
      verified_documents TEXT NOT NULL DEFAULT '[]',
      applicant_passcode_hash TEXT,
      status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (
        status IN ('SUBMITTED', 'DEPT_SCREENING', 'INTERVIEW_SCHEDULED', 'WAITLISTED', 'ADMITTED', 'REJECTED', 'WITHDRAWN')
      ),
      remedial_required INTEGER NOT NULL DEFAULT 0,
      remedial_notes TEXT,
      interview_date TEXT,
      interview_location TEXT,
      reviewer_notes TEXT,
      decree_ref TEXT,
      reviewed_by_user_id TEXT REFERENCES users(id),
      reviewed_at TEXT,
      withdrawn_at TEXT,
      converted_student_id TEXT REFERENCES students(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS attendance_sessions (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      term_code TEXT NOT NULL,
      section_code TEXT NOT NULL DEFAULT 'ALL',
      session_number INTEGER NOT NULL,
      session_type TEXT NOT NULL DEFAULT 'LECTURE' CHECK (session_type IN ('LECTURE', 'SEMINAR', 'LAB')),
      topic_ar TEXT,
      topic_en TEXT,
      opened_by_user_id TEXT NOT NULL REFERENCES users(id),
      session_secret TEXT NOT NULL,
      rotation_seconds INTEGER NOT NULL DEFAULT 30,
      late_grace_minutes INTEGER NOT NULL DEFAULT 15,
      qr_duration_minutes INTEGER DEFAULT 30,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'FINALIZED', 'CANCELLED')),
      opened_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT,
      finalized_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_attendance_sessions_course_term
      ON attendance_sessions(course_id, term_code, status);
    CREATE INDEX IF NOT EXISTS idx_attendance_sessions_course_term_section
      ON attendance_sessions(course_id, term_code, section_code, status);

    CREATE TABLE IF NOT EXISTS attendance_records (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
      enrollment_id TEXT NOT NULL REFERENCES course_enrollments(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'ABSENT' CHECK (status IN ('PRESENT', 'LATE', 'ABSENT', 'EXCUSED')),
      check_in_method TEXT NOT NULL DEFAULT 'MANUAL' CHECK (
        check_in_method IN ('SESSION_QR', 'SIX_DIGIT_CODE', 'STUDENT_BADGE_QR', 'MANUAL', 'EXCUSE_APPROVED')
      ),
      verification_flag TEXT NOT NULL DEFAULT 'VERIFIED' CHECK (
        verification_flag IN ('VERIFIED', 'PENDING_REVIEW', 'FLAGGED')
      ),
      checked_in_at TEXT,
      marked_by_user_id TEXT REFERENCES users(id),
      notes TEXT,
      recalc_flagged_excuse_id TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (session_id, enrollment_id)
    );

    CREATE INDEX IF NOT EXISTS idx_attendance_records_session
      ON attendance_records(session_id, status);

    CREATE TABLE IF NOT EXISTS attendance_excuse_requests (
      id TEXT PRIMARY KEY,
      attendance_record_id TEXT NOT NULL REFERENCES attendance_records(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      category TEXT NOT NULL DEFAULT 'MEDICAL' CHECK (category IN ('MEDICAL', 'OFFICIAL_MISSION', 'EMERGENCY')),
      details TEXT NOT NULL,
      attachment_ref TEXT,
      start_date TEXT,
      end_date TEXT,
      affected_record_ids_json TEXT NOT NULL DEFAULT '[]',
      certificate_file_name TEXT,
      certificate_mime_type TEXT,
      certificate_size_bytes INTEGER,
      certificate_sha256 TEXT,
      recalculation_flagged INTEGER NOT NULL DEFAULT 1,
      recalculated_at TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
      reviewed_by_user_id TEXT REFERENCES users(id),
      reviewer_notes TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS attendance_excuse_certificates (
      excuse_id TEXT PRIMARY KEY REFERENCES attendance_excuse_requests(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL CHECK (
        mime_type IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')
      ),
      size_bytes INTEGER NOT NULL,
      sha256_digest TEXT NOT NULL,
      content_base64 TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS qa_evidence_items (
      id TEXT PRIMARY KEY,
      standard_code TEXT NOT NULL CHECK (
        standard_code IN (
          'STD1_GOVERNANCE',
          'STD2_PROGRAMS',
          'STD3_FACULTY',
          'STD4_STUDENTS_ASSESSMENT',
          'STD5_RESEARCH_INTEGRITY',
          'STD6_RESOURCES_QA'
        )
      ),
      criterion_ref TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK (
        source_type IN ('SYSTEM_CITATION', 'DOCUMENT', 'SURVEY_FINDING', 'MEETING_MINUTES')
      ),
      linked_entity_type TEXT,
      linked_entity_id TEXT,
      citation_ref TEXT NOT NULL,
      citation_snapshot_json TEXT,
      summary_ar TEXT NOT NULL DEFAULT '',
      summary_en TEXT NOT NULL DEFAULT '',
      attachment_url TEXT,
      verification_status TEXT NOT NULL DEFAULT 'COLLECTED' CHECK (
        verification_status IN ('COLLECTED', 'VERIFIED', 'NEEDS_FOLLOWUP')
      ),
      collected_by_user_id TEXT NOT NULL REFERENCES users(id),
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_qa_evidence_standard_status
      ON qa_evidence_items(standard_code, verification_status);

    CREATE TABLE IF NOT EXISTS qa_surveys (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      description_ar TEXT NOT NULL DEFAULT '',
      description_en TEXT NOT NULL DEFAULT '',
      purpose_category TEXT NOT NULL CHECK (
        purpose_category IN ('COURSE_EVAL', 'SUPERVISION_EVAL', 'SERVICES_EVAL', 'PROGRAM_EXIT', 'GENERAL_QA')
      ),
      target_audience TEXT NOT NULL CHECK (target_audience IN ('ALL', 'STUDENTS', 'FACULTY')),
      linked_standard_code TEXT NOT NULL CHECK (
        linked_standard_code IN (
          'STD1_GOVERNANCE',
          'STD2_PROGRAMS',
          'STD3_FACULTY',
          'STD4_STUDENTS_ASSESSMENT',
          'STD5_RESEARCH_INTEGRITY',
          'STD6_RESOURCES_QA'
        )
      ),
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'CLOSED')),
      is_anonymous INTEGER NOT NULL DEFAULT 1,
      published_at TEXT,
      closes_at TEXT,
      created_by_user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS qa_survey_questions (
      id TEXT PRIMARY KEY,
      survey_id TEXT NOT NULL REFERENCES qa_surveys(id) ON DELETE CASCADE,
      order_index INTEGER NOT NULL,
      question_type TEXT NOT NULL CHECK (question_type IN ('LIKERT_5', 'YES_NO', 'TEXT')),
      prompt_ar TEXT NOT NULL,
      prompt_en TEXT NOT NULL,
      is_required INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS qa_survey_responses (
      id TEXT PRIMARY KEY,
      survey_id TEXT NOT NULL REFERENCES qa_surveys(id) ON DELETE CASCADE,
      respondent_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      respondent_role TEXT NOT NULL,
      submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (survey_id, respondent_user_id)
    );

    CREATE TABLE IF NOT EXISTS qa_survey_answers (
      id TEXT PRIMARY KEY,
      response_id TEXT NOT NULL REFERENCES qa_survey_responses(id) ON DELETE CASCADE,
      question_id TEXT NOT NULL REFERENCES qa_survey_questions(id) ON DELETE CASCADE,
      numeric_value REAL,
      text_value TEXT
    );

    CREATE TABLE IF NOT EXISTS graduated_student_archives (
      id TEXT PRIMARY KEY,
      archive_ref TEXT NOT NULL UNIQUE,
      student_id TEXT NOT NULL UNIQUE REFERENCES students(id),
      registration_no TEXT NOT NULL,
      national_id TEXT NOT NULL,
      full_name_ar TEXT NOT NULL,
      full_name_en TEXT NOT NULL,
      college_id TEXT NOT NULL,
      college_name_ar TEXT NOT NULL,
      college_name_en TEXT NOT NULL,
      department_id TEXT NOT NULL,
      department_name_ar TEXT NOT NULL,
      department_name_en TEXT NOT NULL,
      program_id TEXT NOT NULL,
      program_name_ar TEXT NOT NULL,
      program_name_en TEXT NOT NULL,
      degree_track TEXT NOT NULL,
      enrolled_term TEXT NOT NULL,
      graduation_term TEXT NOT NULL,
      graduation_date TEXT NOT NULL,
      cumulative_gpa REAL NOT NULL,
      earned_credits INTEGER NOT NULL,
      required_credits INTEGER NOT NULL,
      thesis_title_ar TEXT,
      thesis_title_en TEXT,
      defense_verdict TEXT,
      graduation_decree_ref TEXT,
      archive_box_code TEXT,
      archive_location TEXT,
      archive_notes TEXT,
      snapshot_json TEXT NOT NULL,
      snapshot_sha256 TEXT NOT NULL,
      archived_by_user_id TEXT NOT NULL REFERENCES users(id),
      archived_by_name_ar TEXT NOT NULL,
      archived_by_name_en TEXT NOT NULL,
      archived_by_role TEXT NOT NULL,
      archived_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_grad_archives_college_dept
      ON graduated_student_archives(college_id, department_id);
    CREATE INDEX IF NOT EXISTS idx_grad_archives_reg_nid
      ON graduated_student_archives(registration_no, national_id);

    CREATE TRIGGER IF NOT EXISTS prevent_graduate_archive_snapshot_mutation
    BEFORE UPDATE ON graduated_student_archives
    WHEN NEW.snapshot_json != OLD.snapshot_json
      OR NEW.snapshot_sha256 != OLD.snapshot_sha256
      OR NEW.student_id != OLD.student_id
      OR NEW.archive_ref != OLD.archive_ref
    BEGIN
      SELECT RAISE(ABORT, 'Archived graduate academic snapshot and checksum are permanently immutable');
    END;

    CREATE TRIGGER IF NOT EXISTS prevent_graduate_archive_delete
    BEFORE DELETE ON graduated_student_archives
    BEGIN
      SELECT RAISE(ABORT, 'Permanent graduate archive records cannot be deleted');
    END;

    CREATE TABLE IF NOT EXISTS academic_terms (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      academic_year TEXT NOT NULL,
      season TEXT NOT NULL CHECK (season IN ('FALL', 'SPRING', 'SUMMER')),
      label_ar TEXT NOT NULL UNIQUE,
      label_en TEXT NOT NULL UNIQUE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (
        status IN (
          'PLANNING',
          'ADMISSIONS_OPEN',
          'REGISTRATION_OPEN',
          'IN_PROGRESS',
          'EXAMS_GRADING',
          'CLOSED',
          'ARCHIVED'
        )
      ),
      is_current INTEGER NOT NULL DEFAULT 0,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      admissions_start TEXT NOT NULL,
      admissions_end TEXT NOT NULL,
      registration_start TEXT NOT NULL,
      registration_end TEXT NOT NULL,
      add_drop_end TEXT NOT NULL,
      suspension_deadline TEXT NOT NULL,
      withdrawal_deadline TEXT NOT NULL,
      classes_start TEXT NOT NULL,
      classes_end TEXT NOT NULL,
      attendance_finalize_deadline TEXT NOT NULL,
      final_exams_start TEXT NOT NULL,
      final_exams_end TEXT NOT NULL,
      grade_entry_deadline TEXT NOT NULL,
      grade_lock_deadline TEXT NOT NULL,
      periodic_report_start TEXT NOT NULL,
      periodic_report_end TEXT NOT NULL,
      defense_scheduling_deadline TEXT NOT NULL,
      decree_ref TEXT,
      notes TEXT,
      created_by_user_id TEXT REFERENCES users(id),
      closed_at TEXT,
      closed_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_academic_terms_single_current
      ON academic_terms(is_current)
      WHERE is_current = 1;

    CREATE INDEX IF NOT EXISTS idx_academic_terms_sort
      ON academic_terms(sort_order DESC, start_date DESC);

    CREATE TABLE IF NOT EXISTS term_window_overrides (
      id TEXT PRIMARY KEY,
      term_id TEXT NOT NULL REFERENCES academic_terms(id) ON DELETE CASCADE,
      window_type TEXT NOT NULL,
      target_id TEXT,
      expires_at TEXT NOT NULL,
      decree_ref TEXT NOT NULL,
      reason TEXT NOT NULL,
      granted_by_user_id TEXT NOT NULL REFERENCES users(id),
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_term_overrides_lookup
      ON term_window_overrides(term_id, window_type, revoked_at);

    CREATE TABLE IF NOT EXISTS credit_transfer_equivalencies (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      source_institution_ar TEXT NOT NULL,
      source_institution_en TEXT NOT NULL,
      source_country TEXT NOT NULL DEFAULT 'Libya',
      source_program TEXT NOT NULL,
      source_course_code TEXT NOT NULL,
      source_course_title_ar TEXT NOT NULL,
      source_course_title_en TEXT NOT NULL,
      source_credits INTEGER NOT NULL,
      source_grade REAL NOT NULL,
      source_completion_year TEXT NOT NULL,
      equivalent_course_id TEXT NOT NULL REFERENCES courses(id),
      credited_hours INTEGER NOT NULL,
      syllabus_match_pct INTEGER NOT NULL DEFAULT 85,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
        status IN ('PENDING', 'UNDER_DEPT_REVIEW', 'APPROVED', 'REJECTED', 'REVOKED')
      ),
      decree_ref TEXT,
      committee_notes TEXT,
      rejection_reason TEXT,
      submitted_by_user_id TEXT NOT NULL REFERENCES users(id),
      submitted_by_role TEXT NOT NULL,
      reviewed_by_user_id TEXT REFERENCES users(id),
      reviewed_by_role TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_transfer_equiv_student
      ON credit_transfer_equivalencies(student_id, status);
    CREATE INDEX IF NOT EXISTS idx_transfer_equiv_course
      ON credit_transfer_equivalencies(equivalent_course_id);

    CREATE TABLE IF NOT EXISTS faculty_admin_duties (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      duty_type TEXT NOT NULL CHECK (
        duty_type IN (
          'DEPT_HEAD',
          'GRAD_COORDINATOR',
          'COLLEGE_DEAN',
          'VP_ACADEMIC',
          'QA_COMMITTEE',
          'SCIENTIFIC_COMMITTEE',
          'EXAM_CONTROL',
          'OTHER'
        )
      ),
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      course_equivalent_load REAL NOT NULL DEFAULT 1.0,
      weekly_hours INTEGER NOT NULL DEFAULT 4,
      decree_ref TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      notes TEXT,
      assigned_by_user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_faculty_admin_duties_user
      ON faculty_admin_duties(user_id, is_active);

    CREATE TABLE IF NOT EXISTS student_registry_saved_views (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      college_id TEXT NOT NULL DEFAULT '',
      department_id TEXT NOT NULL DEFAULT '',
      state_filter TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_student_registry_saved_views_user
      ON student_registry_saved_views(user_id, created_at);

    CREATE TABLE IF NOT EXISTS advising_meeting_logs (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      thesis_id TEXT REFERENCES theses(id) ON DELETE SET NULL,
      advisor_user_id TEXT NOT NULL REFERENCES users(id),
      session_type TEXT NOT NULL,
      delivery_mode TEXT NOT NULL DEFAULT 'IN_PERSON',
      meeting_date TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 45,
      next_compliance_due_date TEXT NOT NULL,
      compliance_outcome TEXT NOT NULL DEFAULT 'ON_TRACK',
      topics_ar TEXT NOT NULL,
      topics_en TEXT NOT NULL,
      action_items_ar TEXT,
      action_items_en TEXT,
      decree_ref TEXT,
      student_acknowledged_at TEXT,
      created_by_user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_advising_meeting_logs_student
      ON advising_meeting_logs(student_id, meeting_date DESC);

    CREATE TABLE IF NOT EXISTS advising_plans (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      notification_id TEXT REFERENCES notification_logs(id) ON DELETE SET NULL,
      advising_meeting_id TEXT REFERENCES advising_meeting_logs(id) ON DELETE SET NULL,
      advisor_user_id TEXT NOT NULL REFERENCES users(id),
      advisor_role TEXT NOT NULL,
      subject TEXT NOT NULL,
      advice_message TEXT NOT NULL,
      action_plan TEXT,
      delivery_mode TEXT NOT NULL DEFAULT 'IN_PERSON',
      follow_up_due_date TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'MODERATE',
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'ESCALATED')),
      student_acknowledged_at TEXT,
      student_reply TEXT,
      resolved_at TEXT,
      resolved_by_user_id TEXT REFERENCES users(id),
      resolution_note TEXT,
      escalated_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_advising_plans_student
      ON advising_plans(student_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_advising_plans_status_due
      ON advising_plans(status, follow_up_due_date);

    CREATE TABLE IF NOT EXISTS advising_meeting_requests (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      preferred_mode TEXT NOT NULL DEFAULT 'IN_PERSON',
      reason_text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SCHEDULED', 'CLOSED')),
      scheduled_for TEXT,
      advisor_notes TEXT,
      handled_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_advising_meeting_requests_student
      ON advising_meeting_requests(student_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS thesis_milestones (
      id TEXT PRIMARY KEY,
      thesis_id TEXT NOT NULL REFERENCES theses(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      stage_code TEXT NOT NULL CHECK (
        stage_code IN (
          'PROPOSAL_DRAFT',
          'LITERATURE_AND_CHAPTERS',
          'MIDTERM_PACKAGE',
          'PRE_DEFENSE_CHECK',
          'FINAL_BOUND_ARCHIVE'
        )
      ),
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      summary_text TEXT,
      document_ref TEXT,
      declared_similarity_pct REAL,
      plagiarism_declared INTEGER NOT NULL DEFAULT 0,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'NOT_STARTED' CHECK (
        status IN ('NOT_STARTED', 'SUBMITTED', 'NEEDS_REVISION', 'APPROVED', 'REJECTED')
      ),
      submission_count INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT,
      reviewed_at TEXT,
      reviewed_by_user_id TEXT REFERENCES users(id),
      reviewer_feedback TEXT,
      last_reminded_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(thesis_id, stage_code)
    );

    CREATE INDEX IF NOT EXISTS idx_thesis_milestones_student
      ON thesis_milestones(student_id, stage_code);

    CREATE INDEX IF NOT EXISTS idx_thesis_milestones_status_due
      ON thesis_milestones(status, due_date);

    CREATE TABLE IF NOT EXISTS campus_rooms (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      building_ar TEXT NOT NULL,
      building_en TEXT NOT NULL,
      room_type TEXT NOT NULL DEFAULT 'LECTURE_HALL',
      floor_label TEXT,
      equipment_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT,
      college_id TEXT REFERENCES colleges(id) ON DELETE SET NULL,
      capacity INTEGER NOT NULL DEFAULT 30,
      is_virtual INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS exam_defense_schedules (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SCHEDULED',
      term_code TEXT,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      room_id TEXT NOT NULL REFERENCES campus_rooms(id),
      college_id TEXT REFERENCES colleges(id) ON DELETE SET NULL,
      department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
      student_id TEXT REFERENCES students(id) ON DELETE CASCADE,
      thesis_id TEXT REFERENCES theses(id) ON DELETE SET NULL,
      course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
      lead_faculty_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      event_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      expected_attendees INTEGER NOT NULL DEFAULT 15,
      decree_ref TEXT,
      notes TEXT,
      created_by_user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_exam_defense_schedules_room_date
      ON exam_defense_schedules(room_id, event_date, start_time);

    CREATE INDEX IF NOT EXISTS idx_exam_defense_schedules_student
      ON exam_defense_schedules(student_id, event_date);

    CREATE TABLE IF NOT EXISTS defense_committee_dispatch_logs (
      id TEXT PRIMARY KEY,
      document_hash TEXT NOT NULL REFERENCES document_verifications(hash) ON DELETE CASCADE,
      thesis_id TEXT NOT NULL REFERENCES theses(id) ON DELETE CASCADE,
      schedule_id TEXT REFERENCES exam_defense_schedules(id) ON DELETE SET NULL,
      member_id TEXT REFERENCES defense_committee_members(id) ON DELETE SET NULL,
      recipient_name_ar TEXT NOT NULL,
      recipient_name_en TEXT NOT NULL,
      recipient_role TEXT NOT NULL,
      recipient_email_masked TEXT NOT NULL,
      subject TEXT NOT NULL,
      provider TEXT NOT NULL,
      delivery_status TEXT NOT NULL CHECK (delivery_status IN ('SENT', 'QUEUED_PORTAL', 'SKIPPED', 'FAILED')),
      error_detail TEXT,
      dispatched_by_user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_defense_committee_dispatch_doc
      ON defense_committee_dispatch_logs(document_hash, created_at DESC);

    CREATE TABLE IF NOT EXISTS announcements (
      id TEXT PRIMARY KEY,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      body_ar TEXT NOT NULL,
      body_en TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('GENERAL', 'EXAMS', 'THESIS_DEFENSE', 'ADMISSIONS', 'DEADLINE', 'DECREE')),
      priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('NORMAL', 'IMPORTANT', 'URGENT')),
      scope_level TEXT NOT NULL CHECK (scope_level IN ('UNIVERSITY', 'COLLEGE', 'DEPARTMENT')),
      target_college_id TEXT REFERENCES colleges(id) ON DELETE CASCADE,
      target_department_id TEXT REFERENCES departments(id) ON DELETE CASCADE,
      target_audience TEXT NOT NULL DEFAULT 'ALL' CHECK (target_audience IN ('ALL', 'STUDENTS', 'FACULTY', 'DEPARTMENT_STAFF')),
      is_pinned INTEGER NOT NULL DEFAULT 0,
      decree_ref TEXT,
      publish_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT,
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_by_user_id TEXT NOT NULL REFERENCES users(id),
      created_by_role TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_announcements_scope_active
      ON announcements(scope_level, is_archived, is_pinned, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_announcements_targets
      ON announcements(target_college_id, target_department_id, target_audience);

    CREATE TABLE IF NOT EXISTS announcement_acknowledgements (
      announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      acknowledged_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (announcement_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS program_study_plan_courses (
      id TEXT PRIMARY KEY,
      program_id TEXT NOT NULL REFERENCES academic_programs(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      requirement_type TEXT NOT NULL CHECK (
        requirement_type IN ('GENERAL', 'CORE_MANDATORY', 'ELECTIVE', 'RESEARCH_SEMINAR', 'THESIS', 'REMEDIAL')
      ),
      recommended_semester INTEGER NOT NULL DEFAULT 1 CHECK (recommended_semester BETWEEN 1 AND 8),
      is_mandatory INTEGER NOT NULL DEFAULT 1,
      notes TEXT,
      created_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(program_id, course_id)
    );

    CREATE INDEX IF NOT EXISTS idx_program_study_plan_program
      ON program_study_plan_courses(program_id, recommended_semester, requirement_type);

    CREATE TABLE IF NOT EXISTS document_reissue_requests (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      reissue_type TEXT NOT NULL CHECK (
        reissue_type IN ('ENROLLMENT_CERTIFICATE', 'OFFICIAL_TRANSCRIPT', 'BOTH')
      ),
      copy_count INTEGER NOT NULL DEFAULT 1 CHECK (copy_count BETWEEN 1 AND 10),
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING_FEE' CHECK (
        status IN ('PENDING_FEE', 'FEE_ASSESSED', 'PAID', 'ISSUED', 'REJECTED')
      ),
      suggested_fee_amount REAL NOT NULL DEFAULT 0,
      assessed_fee_amount REAL,
      currency TEXT NOT NULL DEFAULT 'LYD',
      receipt_no TEXT,
      finance_notes TEXT,
      rejection_reason TEXT,
      fee_assessed_by_user_id TEXT REFERENCES users(id),
      fee_assessed_at TEXT,
      paid_by_user_id TEXT REFERENCES users(id),
      paid_at TEXT,
      issued_enrollment_hash TEXT,
      issued_transcript_hash TEXT,
      issued_by_user_id TEXT REFERENCES users(id),
      issued_at TEXT,
      requested_by_user_id TEXT NOT NULL REFERENCES users(id),
      requested_by_role TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_doc_reissue_student_status
      ON document_reissue_requests(student_id, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS course_schedules (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      term_code TEXT NOT NULL,
      section_code TEXT NOT NULL DEFAULT 'SEC-A',
      day_of_week TEXT NOT NULL CHECK (day_of_week IN ('SAT', 'SUN', 'MON', 'TUE', 'WED', 'THU')),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      room_id TEXT REFERENCES campus_rooms(id) ON DELETE SET NULL,
      room_label TEXT,
      notes TEXT,
      created_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_course_schedules_course_term
      ON course_schedules(course_id, term_code);

    CREATE INDEX IF NOT EXISTS idx_course_schedules_term_day
      ON course_schedules(term_code, day_of_week, start_time);

    CREATE TABLE IF NOT EXISTS tuition_fee_schedules (
      program_id TEXT PRIMARY KEY REFERENCES academic_programs(id) ON DELETE CASCADE,
      registration_fee REAL NOT NULL DEFAULT 250 CHECK (registration_fee >= 0),
      per_credit_fee REAL NOT NULL DEFAULT 150 CHECK (per_credit_fee >= 0),
      supervision_fee REAL NOT NULL DEFAULT 300 CHECK (supervision_fee >= 0),
      currency TEXT NOT NULL DEFAULT 'LYD' CHECK (currency IN ('LYD')),
      updated_by_user_id TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS financial_fee_types (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      category TEXT NOT NULL CHECK (
        category IN ('TUITION', 'EXAM_DEFENSE', 'ADMINISTRATIVE', 'PENALTY', 'DOCUMENT')
      ),
      default_amount REAL NOT NULL CHECK (default_amount > 0),
      applies_to_track TEXT NOT NULL DEFAULT 'ALL' CHECK (
        applies_to_track IN ('ALL', 'HIGH_DIPLOMA_MASTERS', 'DOCTORATE')
      ),
      is_active INTEGER NOT NULL DEFAULT 1,
      decree_ref TEXT,
      description_ar TEXT,
      description_en TEXT,
      created_by_user_id TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_financial_fee_types_active
      ON financial_fee_types(is_active, category, code);

    CREATE TABLE IF NOT EXISTS tuition_ledger_entries (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      term_code TEXT NOT NULL,
      entry_type TEXT NOT NULL CHECK (
        entry_type IN (
          'TUITION_ASSESSMENT',
          'COURSE_FEE',
          'SUPERVISION_FEE',
          'SCHOLARSHIP_WAIVER',
          'PAYMENT',
          'ADJUSTMENT'
        )
      ),
      direction TEXT NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
      amount REAL NOT NULL CHECK (amount > 0),
      description_ar TEXT NOT NULL,
      description_en TEXT NOT NULL,
      receipt_no TEXT,
      decree_ref TEXT,
      fee_type_id TEXT REFERENCES financial_fee_types(id) ON DELETE SET NULL,
      due_date TEXT,
      created_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_tuition_ledger_student_created
      ON tuition_ledger_entries(student_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_action_entity
      ON audit_logs(user_id, action, entity_type, entity_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created
      ON audit_logs(created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_grades_enrollment_status
      ON grades(enrollment_id, status);

    CREATE INDEX IF NOT EXISTS idx_course_enrollments_student_term
      ON course_enrollments(student_id, term_code, course_id);

    CREATE INDEX IF NOT EXISTS idx_course_enrollments_student_course_attempt
      ON course_enrollments(student_id, course_id, attempt_number DESC);

    CREATE INDEX IF NOT EXISTS idx_students_state_program
      ON students(current_state, program_id);

    CREATE INDEX IF NOT EXISTS idx_user_roles_user_role
      ON user_roles(user_id, role_code);

    CREATE INDEX IF NOT EXISTS idx_user_scopes_user_level_target
      ON user_scopes(user_id, scope_level, target_id);

    CREATE INDEX IF NOT EXISTS idx_student_requests_student_status
      ON student_requests(student_id, status);

    CREATE TABLE IF NOT EXISTS notification_outbox (
      id TEXT PRIMARY KEY,
      notification_log_id TEXT REFERENCES notification_logs(id) ON DELETE SET NULL,
      student_id TEXT REFERENCES students(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      channel TEXT NOT NULL CHECK (channel IN ('EMAIL', 'WHATSAPP', 'IN_APP')),
      recipient TEXT NOT NULL,
      subject TEXT,
      payload_text TEXT NOT NULL,
      idempotency_key TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'DEAD_LETTER')),
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_retry_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      processed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_notification_outbox_pending
      ON notification_outbox(status, next_retry_at, created_at);

    CREATE TABLE IF NOT EXISTS migration_batches (
      id TEXT PRIMARY KEY,
      audit_log_id TEXT REFERENCES audit_logs(id),
      file_name TEXT NOT NULL,
      file_format TEXT NOT NULL CHECK (file_format IN ('xlsx', 'csv', 'json')),
      dataset_key TEXT NOT NULL,
      duplicate_mode TEXT NOT NULL CHECK (duplicate_mode IN ('UPSERT', 'SKIP')),
      error_mode TEXT NOT NULL CHECK (error_mode IN ('STRICT', 'VALID_ONLY')),
      decree_ref TEXT NOT NULL,
      field_mapping_json TEXT,
      total_rows INTEGER NOT NULL DEFAULT 0,
      created_count INTEGER NOT NULL DEFAULT 0,
      updated_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      gpa_recalculated_count INTEGER NOT NULL DEFAULT 0,
      executed_by_user_id TEXT NOT NULL REFERENCES users(id),
      executed_by_role TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_migration_batches_created
      ON migration_batches(created_at DESC);

    CREATE TABLE IF NOT EXISTS migration_record_audits (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL REFERENCES migration_batches(id) ON DELETE CASCADE,
      dataset_key TEXT NOT NULL,
      row_number INTEGER NOT NULL,
      record_key TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      action TEXT NOT NULL CHECK (action IN ('CREATE', 'UPDATE', 'SKIP', 'ERROR_SKIPPED')),
      summary_ar TEXT NOT NULL,
      summary_en TEXT NOT NULL,
      mapped_payload_json TEXT,
      validation_warnings_json TEXT,
      validation_errors_json TEXT,
      decree_ref TEXT NOT NULL,
      actor_user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_migration_record_audits_batch_row
      ON migration_record_audits(batch_id, row_number ASC);
    CREATE INDEX IF NOT EXISTS idx_migration_record_audits_key
      ON migration_record_audits(record_key, created_at DESC);

    CREATE TABLE IF NOT EXISTS faculty_assignment_forms (
      id TEXT PRIMARY KEY,
      form_code TEXT NOT NULL DEFAULT 'SH_M_303' CHECK (
        form_code IN ('SH_M_303', 'FACULTY_LOAD_ASSIGNMENT')
      ),
      serial_no TEXT NOT NULL UNIQUE,
      faculty_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      term_code TEXT NOT NULL,
      capacity TEXT NOT NULL DEFAULT 'COLLABORATING' CHECK (
        capacity IN ('COLLABORATING', 'PERMANENT', 'VISITING')
      ),
      college_name_ar TEXT NOT NULL,
      college_name_en TEXT NOT NULL,
      department_name_ar TEXT NOT NULL,
      department_name_en TEXT NOT NULL,
      academic_rank_ar TEXT NOT NULL,
      academic_rank_en TEXT NOT NULL,
      original_workplace_ar TEXT,
      original_workplace_en TEXT,
      academic_code TEXT,
      national_id TEXT,
      bank_name TEXT,
      bank_branch TEXT,
      bank_account_no TEXT,
      courses_json TEXT NOT NULL,
      total_semester_hours INTEGER NOT NULL DEFAULT 0,
      admin_duties_json TEXT NOT NULL DEFAULT '[]',
      supervised_theses_count INTEGER NOT NULL DEFAULT 0,
      signatories_json TEXT NOT NULL,
      decree_ref TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ISSUED')),
      verification_hash TEXT,
      issued_by_user_id TEXT NOT NULL REFERENCES users(id),
      issued_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_faculty_assignment_forms_faculty_term
      ON faculty_assignment_forms(faculty_user_id, term_code, updated_at DESC);
  `);

  // Safe migration for existing SQLite files created before WHATSAPP support
  const mfaTableDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'user_mfa_devices'")
    .get() as { sql: string } | undefined;
  if (mfaTableDef && !mfaTableDef.sql.includes("'WHATSAPP'")) {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      CREATE TABLE user_mfa_devices_migrated (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        device_type TEXT NOT NULL CHECK (device_type IN ('TOTP', 'SMS', 'WHATSAPP')),
        label TEXT NOT NULL,
        totp_secret TEXT,
        phone_number TEXT,
        whatsapp_api_key TEXT,
        is_verified INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        last_used_at TEXT
      );
      INSERT INTO user_mfa_devices_migrated (
        id, user_id, device_type, label, totp_secret, phone_number, is_verified, created_at, last_used_at
      )
      SELECT id, user_id, device_type, label, totp_secret, phone_number, is_verified, created_at, last_used_at
      FROM user_mfa_devices;
      DROP TABLE user_mfa_devices;
      ALTER TABLE user_mfa_devices_migrated RENAME TO user_mfa_devices;
    `);
    db.pragma('foreign_keys = ON');
  }

  // Safe migration for TOTP replay tracking and enrollment throttling columns
  const mfaCols = db.prepare("PRAGMA table_info('user_mfa_devices')").all() as { name: string }[];
  if (!mfaCols.some((c) => c.name === 'last_totp_step')) {
    db.exec('ALTER TABLE user_mfa_devices ADD COLUMN last_totp_step INTEGER;');
  }
  if (!mfaCols.some((c) => c.name === 'enroll_failed_attempts')) {
    db.exec('ALTER TABLE user_mfa_devices ADD COLUMN enroll_failed_attempts INTEGER NOT NULL DEFAULT 0;');
  }

  // Safe migration for users.phone_number and users.is_active on existing SQLite databases
  const userCols = db.prepare("PRAGMA table_info('users')").all() as { name: string }[];
  if (!userCols.some((c) => c.name === 'phone_number')) {
    db.exec('ALTER TABLE users ADD COLUMN phone_number TEXT;');
  }
  if (!userCols.some((c) => c.name === 'is_active')) {
    db.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;');
  }
  if (!userCols.some((c) => c.name === 'token_version')) {
    db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;');
  }
  if (!userCols.some((c) => c.name === 'academic_code')) {
    db.exec('ALTER TABLE users ADD COLUMN academic_code TEXT;');
  }
  if (!userCols.some((c) => c.name === 'faculty_capacity')) {
    db.exec("ALTER TABLE users ADD COLUMN faculty_capacity TEXT NOT NULL DEFAULT 'PERMANENT';");
  }
  if (!userCols.some((c) => c.name === 'original_workplace_ar')) {
    db.exec('ALTER TABLE users ADD COLUMN original_workplace_ar TEXT;');
  }
  if (!userCols.some((c) => c.name === 'original_workplace_en')) {
    db.exec('ALTER TABLE users ADD COLUMN original_workplace_en TEXT;');
  }
  if (!userCols.some((c) => c.name === 'bank_name')) {
    db.exec('ALTER TABLE users ADD COLUMN bank_name TEXT;');
  }
  if (!userCols.some((c) => c.name === 'bank_branch')) {
    db.exec('ALTER TABLE users ADD COLUMN bank_branch TEXT;');
  }
  if (!userCols.some((c) => c.name === 'bank_account_no')) {
    db.exec('ALTER TABLE users ADD COLUMN bank_account_no TEXT;');
  }

  // Safe migration for courses.theory_hours and courses.practical_hours
  const courseCols = db.prepare("PRAGMA table_info('courses')").all() as { name: string }[];
  if (!courseCols.some((c) => c.name === 'theory_hours')) {
    db.exec('ALTER TABLE courses ADD COLUMN theory_hours INTEGER NOT NULL DEFAULT 3;');
    db.exec('UPDATE courses SET theory_hours = credits WHERE theory_hours = 3 AND credits != 3;');
  }
  if (!courseCols.some((c) => c.name === 'practical_hours')) {
    db.exec('ALTER TABLE courses ADD COLUMN practical_hours INTEGER NOT NULL DEFAULT 0;');
  }
  if (!courseCols.some((c) => c.name === 'is_archived')) {
    db.exec('ALTER TABLE courses ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0;');
  }

  // Safe migration: scope courses.code uniqueness per department (UNIQUE(department_id, code))
  // so distinct departments (e.g., EPM & Accounting) can each hold their own GRE 601 record
  const coursesTableSql = (
    db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'courses'`).get() as
      | { sql?: string }
      | undefined
  )?.sql;
  if (coursesTableSql && /code\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(coursesTableSql)) {
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE courses_migrated (
            id TEXT PRIMARY KEY,
            department_id TEXT NOT NULL REFERENCES departments(id),
            code TEXT NOT NULL,
            title_ar TEXT NOT NULL,
            title_en TEXT NOT NULL,
            credits INTEGER NOT NULL,
            theory_hours INTEGER NOT NULL DEFAULT 3,
            practical_hours INTEGER NOT NULL DEFAULT 0,
            is_remedial INTEGER NOT NULL DEFAULT 0,
            is_archived INTEGER NOT NULL DEFAULT 0,
            instructor_user_id TEXT REFERENCES users(id),
            UNIQUE(department_id, code)
          );
          INSERT INTO courses_migrated (
            id, department_id, code, title_ar, title_en, credits,
            theory_hours, practical_hours, is_remedial, is_archived, instructor_user_id
          )
          SELECT id, department_id, code, title_ar, title_en, credits,
                 COALESCE(theory_hours, credits, 3), COALESCE(practical_hours, 0),
                 COALESCE(is_remedial, 0), COALESCE(is_archived, 0), instructor_user_id
          FROM courses;
          DROP TABLE courses;
          ALTER TABLE courses_migrated RENAME TO courses;
        `);
      })();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }

  // Safe migration for academic_programs.required_elective_credits
  const progCols = db.prepare("PRAGMA table_info('academic_programs')").all() as { name: string }[];
  if (!progCols.some((c) => c.name === 'required_elective_credits')) {
    db.exec('ALTER TABLE academic_programs ADD COLUMN required_elective_credits INTEGER NOT NULL DEFAULT 0;');
  }
  if (!progCols.some((c) => c.name === 'max_elective_credits')) {
    db.exec('ALTER TABLE academic_programs ADD COLUMN max_elective_credits INTEGER NOT NULL DEFAULT 0;');
  }

  // Safe migration: widen program_study_plan_courses.requirement_type CHECK to allow GENERAL & THESIS
  const pspTableSql = (
    db
      .prepare(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'program_study_plan_courses'`
      )
      .get() as { sql?: string } | undefined
  )?.sql;
  if (pspTableSql && (!pspTableSql.includes("'GENERAL'") || !pspTableSql.includes("'THESIS'"))) {
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE program_study_plan_courses_migrated (
            id TEXT PRIMARY KEY,
            program_id TEXT NOT NULL REFERENCES academic_programs(id) ON DELETE CASCADE,
            course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
            requirement_type TEXT NOT NULL CHECK (
              requirement_type IN ('GENERAL', 'CORE_MANDATORY', 'ELECTIVE', 'RESEARCH_SEMINAR', 'THESIS', 'REMEDIAL')
            ),
            recommended_semester INTEGER NOT NULL DEFAULT 1 CHECK (recommended_semester BETWEEN 1 AND 8),
            is_mandatory INTEGER NOT NULL DEFAULT 1,
            notes TEXT,
            created_by_user_id TEXT REFERENCES users(id),
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(program_id, course_id)
          );
          INSERT INTO program_study_plan_courses_migrated (
            id, program_id, course_id, requirement_type, recommended_semester,
            is_mandatory, notes, created_by_user_id, created_at, updated_at
          )
          SELECT id, program_id, course_id, requirement_type, recommended_semester,
                 is_mandatory, notes, created_by_user_id, created_at, updated_at
          FROM program_study_plan_courses;
          DROP TABLE program_study_plan_courses;
          ALTER TABLE program_study_plan_courses_migrated RENAME TO program_study_plan_courses;
          CREATE INDEX IF NOT EXISTS idx_program_study_plan_program
            ON program_study_plan_courses(program_id, recommended_semester, requirement_type);
        `);
      })();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }

  // Safe migration for students.nationality and graduation clearance fields
  const stuCols = db.prepare("PRAGMA table_info('students')").all() as { name: string }[];
  if (!stuCols.some((c) => c.name === 'nationality')) {
    db.exec('ALTER TABLE students ADD COLUMN nationality TEXT;');
  }
  if (!stuCols.some((c) => c.name === 'clearance_completed')) {
    db.exec('ALTER TABLE students ADD COLUMN clearance_completed INTEGER NOT NULL DEFAULT 0;');
  }
  if (!stuCols.some((c) => c.name === 'clearance_completed_at')) {
    db.exec('ALTER TABLE students ADD COLUMN clearance_completed_at TEXT;');
  }
  if (!stuCols.some((c) => c.name === 'clearance_decree_ref')) {
    db.exec('ALTER TABLE students ADD COLUMN clearance_decree_ref TEXT;');
  }
  if (!stuCols.some((c) => c.name === 'clearance_notes')) {
    db.exec('ALTER TABLE students ADD COLUMN clearance_notes TEXT;');
  }
  if (!stuCols.some((c) => c.name === 'clearance_by_user_id')) {
    db.exec('ALTER TABLE students ADD COLUMN clearance_by_user_id TEXT REFERENCES users(id);');
  }

  // Safe migration for course-level document_verifications
  const docTableDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'document_verifications'")
    .get() as { sql: string } | undefined;
  if (docTableDef && !docTableDef.sql.includes('course_id')) {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      CREATE TABLE document_verifications_migrated (
        hash TEXT PRIMARY KEY,
        form_type TEXT NOT NULL,
        student_id TEXT REFERENCES students(id),
        course_id TEXT REFERENCES courses(id),
        is_draft_watermark INTEGER NOT NULL DEFAULT 0,
        decree_ref TEXT,
        issued_by_user_id TEXT NOT NULL REFERENCES users(id),
        issued_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO document_verifications_migrated (
        hash, form_type, student_id, is_draft_watermark, decree_ref, issued_by_user_id, issued_at
      )
      SELECT hash, form_type, student_id, is_draft_watermark, decree_ref, issued_by_user_id, issued_at
      FROM document_verifications;
      DROP TABLE document_verifications;
      ALTER TABLE document_verifications_migrated RENAME TO document_verifications;
    `);
    db.pragma('foreign_keys = ON');
  }

  // Safe migration for document_verifications serial_no, snapshot_json, and revocation columns
  const dvCols = db.prepare("PRAGMA table_info('document_verifications')").all() as { name: string }[];
  if (!dvCols.some((c) => c.name === 'serial_no')) {
    db.exec('ALTER TABLE document_verifications ADD COLUMN serial_no TEXT;');
  }
  if (!dvCols.some((c) => c.name === 'snapshot_json')) {
    db.exec('ALTER TABLE document_verifications ADD COLUMN snapshot_json TEXT;');
  }
  if (!dvCols.some((c) => c.name === 'revoked_at')) {
    db.exec('ALTER TABLE document_verifications ADD COLUMN revoked_at TEXT;');
  }
  if (!dvCols.some((c) => c.name === 'revoked_by_user_id')) {
    db.exec('ALTER TABLE document_verifications ADD COLUMN revoked_by_user_id TEXT;');
  }
  if (!dvCols.some((c) => c.name === 'revoked_reason')) {
    db.exec('ALTER TABLE document_verifications ADD COLUMN revoked_reason TEXT;');
  }
  if (!dvCols.some((c) => c.name === 'verification_count')) {
    db.exec('ALTER TABLE document_verifications ADD COLUMN verification_count INTEGER NOT NULL DEFAULT 0;');
  }
  if (!dvCols.some((c) => c.name === 'last_verified_at')) {
    db.exec('ALTER TABLE document_verifications ADD COLUMN last_verified_at TEXT;');
  }

  // Safe migration for direct grade workflow actor attribution (O(1) Maker-Checker SoD)
  const gradeCols = db.prepare("PRAGMA table_info('grades')").all() as { name: string }[];
  if (!gradeCols.some((c) => c.name === 'submitted_by_user_id')) {
    db.exec('ALTER TABLE grades ADD COLUMN submitted_by_user_id TEXT;');
  }
  if (!gradeCols.some((c) => c.name === 'dept_approved_by_user_id')) {
    db.exec('ALTER TABLE grades ADD COLUMN dept_approved_by_user_id TEXT;');
  }
  if (!gradeCols.some((c) => c.name === 'locked_by_user_id')) {
    db.exec('ALTER TABLE grades ADD COLUMN locked_by_user_id TEXT;');
  }

  const dcmCols = db.prepare("PRAGMA table_info('defense_committee_members')").all() as { name: string }[];
  if (!dcmCols.some((c) => c.name === 'email')) {
    db.exec('ALTER TABLE defense_committee_members ADD COLUMN email TEXT;');
  }
  if (!dcmCols.some((c) => c.name === 'user_id')) {
    db.exec('ALTER TABLE defense_committee_members ADD COLUMN user_id TEXT REFERENCES users(id);');
  }

  // Safe migration for timed QR session duration, section_code & expiry on attendance_sessions / course_enrollments
  const enrCols = db.prepare("PRAGMA table_info('course_enrollments')").all() as { name: string }[];
  if (!enrCols.some((c) => c.name === 'section_code')) {
    db.exec("ALTER TABLE course_enrollments ADD COLUMN section_code TEXT NOT NULL DEFAULT 'SEC-A';");
  }
  if (!enrCols.some((c) => c.name === 'attendance_warning_issued')) {
    db.exec('ALTER TABLE course_enrollments ADD COLUMN attendance_warning_issued INTEGER NOT NULL DEFAULT 0;');
  }
  if (!enrCols.some((c) => c.name === 'attendance_barring_logged')) {
    db.exec('ALTER TABLE course_enrollments ADD COLUMN attendance_barring_logged INTEGER NOT NULL DEFAULT 0;');
  }

  const attSessCols = db.prepare("PRAGMA table_info('attendance_sessions')").all() as { name: string }[];
  if (!attSessCols.some((c) => c.name === 'section_code')) {
    db.exec("ALTER TABLE attendance_sessions ADD COLUMN section_code TEXT NOT NULL DEFAULT 'ALL';");
  }
  if (!attSessCols.some((c) => c.name === 'qr_duration_minutes')) {
    db.exec('ALTER TABLE attendance_sessions ADD COLUMN qr_duration_minutes INTEGER DEFAULT 30;');
  }
  if (!attSessCols.some((c) => c.name === 'expires_at')) {
    db.exec('ALTER TABLE attendance_sessions ADD COLUMN expires_at TEXT;');
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_attendance_sessions_course_term_section ON attendance_sessions(course_id, term_code, section_code, status);'
  );
  const attRecCols = db.prepare("PRAGMA table_info('attendance_records')").all() as { name: string }[];
  if (!attRecCols.some((c) => c.name === 'recalc_flagged_excuse_id')) {
    db.exec('ALTER TABLE attendance_records ADD COLUMN recalc_flagged_excuse_id TEXT;');
  }
  const attExcCols = db.prepare("PRAGMA table_info('attendance_excuse_requests')").all() as { name: string }[];
  if (!attExcCols.some((c) => c.name === 'start_date')) {
    db.exec('ALTER TABLE attendance_excuse_requests ADD COLUMN start_date TEXT;');
  }
  if (!attExcCols.some((c) => c.name === 'end_date')) {
    db.exec('ALTER TABLE attendance_excuse_requests ADD COLUMN end_date TEXT;');
  }
  if (!attExcCols.some((c) => c.name === 'affected_record_ids_json')) {
    db.exec("ALTER TABLE attendance_excuse_requests ADD COLUMN affected_record_ids_json TEXT NOT NULL DEFAULT '[]';");
  }
  if (!attExcCols.some((c) => c.name === 'certificate_file_name')) {
    db.exec('ALTER TABLE attendance_excuse_requests ADD COLUMN certificate_file_name TEXT;');
  }
  if (!attExcCols.some((c) => c.name === 'certificate_mime_type')) {
    db.exec('ALTER TABLE attendance_excuse_requests ADD COLUMN certificate_mime_type TEXT;');
  }
  if (!attExcCols.some((c) => c.name === 'certificate_size_bytes')) {
    db.exec('ALTER TABLE attendance_excuse_requests ADD COLUMN certificate_size_bytes INTEGER;');
  }
  if (!attExcCols.some((c) => c.name === 'certificate_sha256')) {
    db.exec('ALTER TABLE attendance_excuse_requests ADD COLUMN certificate_sha256 TEXT;');
  }
  if (!attExcCols.some((c) => c.name === 'recalculation_flagged')) {
    db.exec('ALTER TABLE attendance_excuse_requests ADD COLUMN recalculation_flagged INTEGER NOT NULL DEFAULT 1;');
  }
  if (!attExcCols.some((c) => c.name === 'recalculated_at')) {
    db.exec('ALTER TABLE attendance_excuse_requests ADD COLUMN recalculated_at TEXT;');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_dv_serial_no ON document_verifications(serial_no);');
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_dv_student_form_issued ON document_verifications(student_id, form_type, issued_at DESC);'
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_dv_issued_at ON document_verifications(issued_at DESC);'
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_dv_course_issued ON document_verifications(course_id, issued_at DESC);'
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_grade_override_student_status ON grade_override_requests(student_id, status);'
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_student_transitions_student_created ON student_state_transitions(student_id, to_state, created_at DESC);'
  );

  // Safe migration for theses viva venue and post-viva revision completion columns
  const thesisCols = db.prepare("PRAGMA table_info('theses')").all() as { name: string }[];
  if (!thesisCols.some((c) => c.name === 'defense_venue')) {
    db.exec('ALTER TABLE theses ADD COLUMN defense_venue TEXT;');
  }
  if (!thesisCols.some((c) => c.name === 'defense_notes')) {
    db.exec('ALTER TABLE theses ADD COLUMN defense_notes TEXT;');
  }
  if (!thesisCols.some((c) => c.name === 'revisions_completed_at')) {
    db.exec('ALTER TABLE theses ADD COLUMN revisions_completed_at TEXT;');
  }
  if (!thesisCols.some((c) => c.name === 'revisions_decree_ref')) {
    db.exec('ALTER TABLE theses ADD COLUMN revisions_decree_ref TEXT;');
  }

  // Safe migration for notification_logs enriched email/in-app alert columns
  const notifCols = db.prepare("PRAGMA table_info('notification_logs')").all() as { name: string }[];
  if (!notifCols.some((c) => c.name === 'channel')) {
    db.exec("ALTER TABLE notification_logs ADD COLUMN channel TEXT NOT NULL DEFAULT 'IN_APP';");
  }
  if (!notifCols.some((c) => c.name === 'subject')) {
    db.exec('ALTER TABLE notification_logs ADD COLUMN subject TEXT;');
  }
  if (!notifCols.some((c) => c.name === 'recipient_email_masked')) {
    db.exec('ALTER TABLE notification_logs ADD COLUMN recipient_email_masked TEXT;');
  }
  if (!notifCols.some((c) => c.name === 'course_id')) {
    db.exec('ALTER TABLE notification_logs ADD COLUMN course_id TEXT;');
  }
  if (!notifCols.some((c) => c.name === 'term_code')) {
    db.exec('ALTER TABLE notification_logs ADD COLUMN term_code TEXT;');
  }
  if (!notifCols.some((c) => c.name === 'absence_percentage')) {
    db.exec('ALTER TABLE notification_logs ADD COLUMN absence_percentage REAL;');
  }
  if (!notifCols.some((c) => c.name === 'read_at')) {
    db.exec('ALTER TABLE notification_logs ADD COLUMN read_at TEXT;');
  }
  if (!notifCols.some((c) => c.name === 'recipient_user_id')) {
    db.exec('ALTER TABLE notification_logs ADD COLUMN recipient_user_id TEXT REFERENCES users(id);');
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_notification_logs_student_read ON notification_logs(student_id, read_at, created_at);'
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_notification_logs_recipient_read ON notification_logs(recipient_user_id, read_at, created_at);'
  );

  // Safe migration for tuition_ledger_entries (fee_type_id & due_date)
  const tuitionLedgerCols = db
    .prepare("PRAGMA table_info('tuition_ledger_entries')")
    .all() as { name: string }[];
  if (!tuitionLedgerCols.some((c) => c.name === 'fee_type_id')) {
    db.exec(
      'ALTER TABLE tuition_ledger_entries ADD COLUMN fee_type_id TEXT REFERENCES financial_fee_types(id);'
    );
  }
  if (!tuitionLedgerCols.some((c) => c.name === 'due_date')) {
    db.exec('ALTER TABLE tuition_ledger_entries ADD COLUMN due_date TEXT;');
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_tuition_ledger_term_feetype ON tuition_ledger_entries(term_code, fee_type_id, direction);'
  );

  // Safe migration for campus_rooms categorization (LECTURE_HALL, DEFENSE_HALL, SEMINAR_ROOM, LAB, VIRTUAL), floor & equipment
  const roomCols = db.prepare("PRAGMA table_info('campus_rooms')").all() as { name: string }[];
  const addedRoomType = !roomCols.some((c) => c.name === 'room_type');
  if (addedRoomType) {
    db.exec("ALTER TABLE campus_rooms ADD COLUMN room_type TEXT NOT NULL DEFAULT 'LECTURE_HALL';");
  }
  if (!roomCols.some((c) => c.name === 'floor_label')) {
    db.exec('ALTER TABLE campus_rooms ADD COLUMN floor_label TEXT;');
  }
  if (!roomCols.some((c) => c.name === 'equipment_json')) {
    db.exec("ALTER TABLE campus_rooms ADD COLUMN equipment_json TEXT NOT NULL DEFAULT '[]';");
  }
  if (!roomCols.some((c) => c.name === 'notes')) {
    db.exec('ALTER TABLE campus_rooms ADD COLUMN notes TEXT;');
  }
  if (addedRoomType) {
    db.exec(`
      UPDATE campus_rooms SET room_type = 'VIRTUAL', floor_label = 'منصة البث الأكاديمي / Cloud Bridge',
        equipment_json = '["VIDEO_CONF","LIVE_STREAM","AUDIO_SYSTEM"]'
      WHERE is_virtual = 1 OR id = 'rm-virtual-01';
      UPDATE campus_rooms SET room_type = 'DEFENSE_HALL', floor_label = 'الطابق الأرضي / Ground Floor',
        equipment_json = '["PROJECTOR","AUDIO_SYSTEM","VIDEO_CONF","LIVE_STREAM","SMART_PODIUM"]'
      WHERE id = 'rm-viva-main';
      UPDATE campus_rooms SET room_type = 'DEFENSE_HALL', floor_label = 'الطابق الأول / First Floor',
        equipment_json = '["PROJECTOR","AUDIO_SYSTEM","VIDEO_CONF","WHITEBOARD"]'
      WHERE id = 'rm-eng-sem1';
      UPDATE campus_rooms SET room_type = 'LAB', floor_label = 'الطابق الثاني / Second Floor',
        equipment_json = '["PROJECTOR","WHITEBOARD","AUDIO_SYSTEM"]'
      WHERE id = 'rm-cs-lab2';
      UPDATE campus_rooms SET room_type = 'SEMINAR_ROOM', floor_label = 'الطابق الأول / First Floor',
        equipment_json = '["PROJECTOR","WHITEBOARD"]'
      WHERE id = 'rm-bus-res1';
    `);
  }

  // Safe migration for admission_applications verified_documents, withdrawn_at, and WITHDRAWN status
  const appTableDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'admission_applications'")
    .get() as { sql: string } | undefined;
  const appCols = db.prepare("PRAGMA table_info('admission_applications')").all() as { name: string }[];
  const hasVerifiedDocsCol = appCols.some((c) => c.name === 'verified_documents');
  const hasWithdrawnAtCol = appCols.some((c) => c.name === 'withdrawn_at');
  const hasWithdrawnStatus = Boolean(appTableDef?.sql.includes("'WITHDRAWN'"));
  if (appTableDef && (!hasVerifiedDocsCol || !hasWithdrawnAtCol || !hasWithdrawnStatus)) {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      CREATE TABLE admission_applications_migrated (
        id TEXT PRIMARY KEY,
        tracking_code TEXT NOT NULL UNIQUE,
        program_id TEXT NOT NULL REFERENCES academic_programs(id),
        full_name_ar TEXT NOT NULL,
        full_name_en TEXT NOT NULL,
        national_id TEXT NOT NULL,
        email TEXT NOT NULL,
        phone_number TEXT NOT NULL,
        gender TEXT NOT NULL DEFAULT 'M',
        city TEXT NOT NULL DEFAULT 'طرابلس',
        prior_degree_title TEXT NOT NULL,
        prior_university TEXT NOT NULL,
        prior_graduation_year INTEGER NOT NULL,
        prior_gpa REAL NOT NULL,
        target_term TEXT NOT NULL DEFAULT 'خريف 2026',
        study_mode TEXT NOT NULL DEFAULT 'FULL_TIME',
        research_interest TEXT NOT NULL DEFAULT '',
        documents_checklist TEXT NOT NULL DEFAULT '[]',
        verified_documents TEXT NOT NULL DEFAULT '[]',
        applicant_passcode_hash TEXT,
        status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (
          status IN ('SUBMITTED', 'DEPT_SCREENING', 'INTERVIEW_SCHEDULED', 'WAITLISTED', 'ADMITTED', 'REJECTED', 'WITHDRAWN')
        ),
        remedial_required INTEGER NOT NULL DEFAULT 0,
        remedial_notes TEXT,
        interview_date TEXT,
        interview_location TEXT,
        reviewer_notes TEXT,
        decree_ref TEXT,
        reviewed_by_user_id TEXT REFERENCES users(id),
        reviewed_at TEXT,
        withdrawn_at TEXT,
        converted_student_id TEXT REFERENCES students(id),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO admission_applications_migrated (
        id, tracking_code, program_id, full_name_ar, full_name_en,
        national_id, email, phone_number, gender, city,
        prior_degree_title, prior_university, prior_graduation_year, prior_gpa,
        target_term, study_mode, research_interest, documents_checklist,
        verified_documents, applicant_passcode_hash, status, remedial_required,
        remedial_notes, interview_date, interview_location, reviewer_notes,
        decree_ref, reviewed_by_user_id, reviewed_at, withdrawn_at,
        converted_student_id, created_at, updated_at
      )
      SELECT
        id, tracking_code, program_id, full_name_ar, full_name_en,
        national_id, email, phone_number, gender, city,
        prior_degree_title, prior_university, prior_graduation_year, prior_gpa,
        target_term, study_mode, research_interest, documents_checklist,
        ${hasVerifiedDocsCol ? 'verified_documents' : "'[]'"},
        applicant_passcode_hash, status, remedial_required,
        remedial_notes, interview_date, interview_location, reviewer_notes,
        decree_ref, reviewed_by_user_id, reviewed_at,
        ${hasWithdrawnAtCol ? 'withdrawn_at' : 'NULL'},
        converted_student_id, created_at, updated_at
      FROM admission_applications;
      DROP TABLE admission_applications;
      ALTER TABLE admission_applications_migrated RENAME TO admission_applications;
    `);
    db.pragma('foreign_keys = ON');
  }

  const thesisMidtermColNames = (
    db.prepare('PRAGMA table_info(theses)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  const thesisAdditions: Array<[string, string]> = [
    [
      'midterm_eval_status',
      "TEXT NOT NULL DEFAULT 'PENDING' CHECK (midterm_eval_status IN ('PENDING', 'PASSED', 'REMEDIATION_REQUIRED', 'FAILED'))",
    ],
    ['midterm_eval_score', 'REAL'],
    ['midterm_eval_date', 'TEXT'],
    ['midterm_eval_decree_ref', 'TEXT'],
    ['midterm_eval_remarks_ar', 'TEXT'],
    ['midterm_eval_remarks_en', 'TEXT'],
    ['midterm_eval_by_user_id', 'TEXT REFERENCES users(id)'],
  ];
  for (const [colName, colDef] of thesisAdditions) {
    if (!thesisMidtermColNames.includes(colName)) {
      db.exec(`ALTER TABLE theses ADD COLUMN ${colName} ${colDef}`);
    }
  }
}

export type RoleCategory = 'ADMIN' | 'GOVERNANCE' | 'ACADEMIC' | 'REGISTRAR' | 'FINANCE' | 'STUDENT';

export const SYSTEM_ROLE_CATALOG: Array<{
  code: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  category: RoleCategory;
  isReadOnly: boolean;
}> = [
  {
    code: 'SYSTEM_ADMIN',
    nameAr: 'مدير النظام',
    nameEn: 'System Administrator',
    descriptionAr: 'ضبط قواعد النظام، الهياكل التنظيمية، حسابات المستخدمين والأدوار والصلاحيات (معزول عن الدرجات والمالية).',
    descriptionEn: 'Manages system rules, organization hierarchy, users, roles, and permissions (isolated from grading/finance).',
    category: 'ADMIN',
    isReadOnly: false,
  },
  {
    code: 'UNIVERSITY_VP_ACADEMIC',
    nameAr: 'وكيل الجامعة للشؤون العلمية',
    nameEn: 'VP for Academic Affairs',
    descriptionAr: 'الاعتماد الأعلى لمنح الدرجات العلمية والامتياز والفصل الأكاديمي والإشراف على الامتثال.',
    descriptionEn: 'Highest academic authority for degree conferral, academic dismissal, and university-wide oversight.',
    category: 'GOVERNANCE',
    isReadOnly: false,
  },
  {
    code: 'UNIVERSITY_GRAD_DIRECTOR',
    nameAr: 'مدير إدارة الدراسات العليا بالجامعة',
    nameEn: 'University Graduate Studies Director',
    descriptionAr: 'إدارة السياسات العليا للقبول والرسائل العلمية وتشكيل لجان المناقشة على مستوى الجامعة.',
    descriptionEn: 'University-wide graduate studies director overseeing admissions, theses, and defense committees.',
    category: 'GOVERNANCE',
    isReadOnly: false,
  },
  {
    code: 'COLLEGE_DEAN_GRAD_CHAIR',
    nameAr: 'عميد الكلية / رئيس الدراسات العليا',
    nameEn: 'College Dean / Grad Studies Chair',
    descriptionAr: 'القفل النهائي للدرجات على مستوى الكلية، اعتماد إيقاف القيد، ومراجعة مقترحات الرسائل.',
    descriptionEn: 'Tier 3 grade lock authority, suspension approvals, and college-level graduate oversight.',
    category: 'GOVERNANCE',
    isReadOnly: false,
  },
  {
    code: 'HEAD_OF_DEPARTMENT',
    nameAr: 'رئيس القسم العلمي',
    nameEn: 'Head of Academic Department',
    descriptionAr: 'رئاسة القسم العلمي، اعتماد الدرجات على مستوى القسم، الإشراف على مسار طلبة القسم وإيقاف القيد وتشكيل المسار البحثي ضمن النطاق.',
    descriptionEn: 'Heads the academic department: Tier 2 grade approval, departmental lifecycle governance, suspension approvals, course scheduling, and research oversight within assigned department scope.',
    category: 'GOVERNANCE',
    isReadOnly: false,
  },
  {
    code: 'GRAD_REGISTRAR',
    nameAr: 'مسجل الدراسات العليا',
    nameEn: 'Graduate Registrar',
    descriptionAr: 'إدارة القيد، تسجيل المقررات، البت في الطلبات، إصدار الوثائق الرسمية برمز QR، وبوابة القبول العام.',
    descriptionEn: 'Manages student records, enrollments, request resolution, QR-verified transcripts, and public admissions portal.',
    category: 'REGISTRAR',
    isReadOnly: false,
  },
  {
    code: 'COURSE_INSTRUCTOR',
    nameAr: 'أستاذ المقرر',
    nameEn: 'Course Instructor',
    descriptionAr: 'رصد درجات النصفي والنشاط والنهائي وإدارة جلسات الحضور الذكي لمقرراته.',
    descriptionEn: 'Records course evaluations and conducts smart QR attendance sessions for assigned courses.',
    category: 'ACADEMIC',
    isReadOnly: false,
  },
  {
    code: 'GRADE_REVIEW_COMMITTEE',
    nameAr: 'لجنة المراجعة الموضوعية للدرجات',
    nameEn: 'Objective Grade Review Committee',
    descriptionAr: 'فحص أوراق الإجابة والبت في التظلمات الموضوعية للدرجات المقفلة وإعادة قفلها.',
    descriptionEn: 'Adjudicates formal objective grade appeals on locked grades and commits committee decisions.',
    category: 'GOVERNANCE',
    isReadOnly: false,
  },
  {
    code: 'ACADEMIC_SUPERVISOR',
    nameAr: 'المشرف العلمي',
    nameEn: 'Academic Supervisor',
    descriptionAr: 'متابعة رسائل الماجستير والدكتوراه وتقديم تقارير الإنجاز الدورية وفحص الاستلال.',
    descriptionEn: 'Supervises graduate theses, submits periodic progress reports, and monitors plagiarism checks.',
    category: 'ACADEMIC',
    isReadOnly: false,
  },
  {
    code: 'DEFENSE_COMMITTEE',
    nameAr: 'لجنة المناقشة والحكم',
    nameEn: 'Thesis Defense Committee',
    descriptionAr: 'مناقشة الرسائل العلمية وإقرار التعديلات الطفيفة أو الجوهرية أو التوصية بالإجازة.',
    descriptionEn: 'Evaluates viva defenses and issues official committee verdicts.',
    category: 'GOVERNANCE',
    isReadOnly: false,
  },
  {
    code: 'FINANCE_OFFICER',
    nameAr: 'مراقب الشؤون المالية',
    nameEn: 'Finance Officer',
    descriptionAr: 'تفعيل ورفع الحجز المالي المرتبط بسداد الرسوم الدراسية دون صلاحيات أكاديمية.',
    descriptionEn: 'Controls student financial holds for tuition compliance without academic privileges.',
    category: 'FINANCE',
    isReadOnly: false,
  },
  {
    code: 'GRADUATE_STUDENT',
    nameAr: 'طالب دراسات عليا',
    nameEn: 'Graduate Student',
    descriptionAr: 'متابعة السجل الأكاديمي، الحضور الذكي، تقديم الطلبات الإلكترونية، وتقييم الاستبيانات.',
    descriptionEn: 'Accesses personal transcript, QR attendance check-in, electronic petitions, and QA surveys.',
    category: 'STUDENT',
    isReadOnly: false,
  },
  {
    code: 'QUALITY_ASSURANCE_OFFICER',
    nameAr: 'مراقب الجودة والاعتماد',
    nameEn: 'Quality Assurance Officer',
    descriptionAr: 'رصد الامتثال ومؤشرات ضمان الجودة وتوثيق الأدلة والاستبيانات مع حظر التعديل الأكاديمي.',
    descriptionEn: 'Strict read-only academic/financial oversight with dedicated QA evidence & survey workspace.',
    category: 'GOVERNANCE',
    isReadOnly: true,
  },
];

export function ensureRolesSeeded(db: Database.Database): void {
  db.transaction(() => {
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO roles (
        code, name_ar, name_en, description_ar, description_en, category, is_system, is_read_only, base_role_code
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, NULL)
    `);
    for (const r of SYSTEM_ROLE_CATALOG) {
      stmt.run(
        r.code,
        r.nameAr,
        r.nameEn,
        r.descriptionAr,
        r.descriptionEn,
        r.category,
        r.isReadOnly ? 1 : 0
      );
    }
  })();
}

export const SYSTEM_PERMISSION_CATALOG: Array<{
  code: string;
  nameAr: string;
  nameEn: string;
  category: string;
  descriptionAr: string;
  descriptionEn: string;
  roles: string[];
}> = [
  {
    code: 'COURSE_REGISTER',
    nameAr: 'تسجيل المقررات الدراسية',
    nameEn: 'Course Registration',
    category: 'ACADEMIC',
    descriptionAr: 'تسجيل مقررات التخصص والاستدراكي والإعادة للتحسين وفق سقف القرار 501.',
    descriptionEn: 'Register core, remedial, and improvement retake courses under Decree 501.',
    roles: ['GRAD_REGISTRAR', 'HEAD_OF_DEPARTMENT', 'GRADUATE_STUDENT'],
  },
  {
    code: 'GRADE_ENTRY_SUBMIT',
    nameAr: 'رصد وإحالة درجات المقرر',
    nameEn: 'Grade Entry & Instructor Submit',
    category: 'ACADEMIC',
    descriptionAr: 'رصد درجات النصفي والنشاط والنهائي ونسبة الغياب وإحالتها للقسم.',
    descriptionEn: 'Record midterm/activity/final scores, absence percentage, and submit to department.',
    roles: ['COURSE_INSTRUCTOR'],
  },
  {
    code: 'GRADE_DEPT_APPROVE',
    nameAr: 'اعتماد الدرجات على مستوى القسم',
    nameEn: 'Department Grade Approval',
    category: 'ACADEMIC',
    descriptionAr: 'مراجعة واعتماد الدرجات المحالة من أستاذ المقرر (المستوى الثاني).',
    descriptionEn: 'Verify and approve instructor-submitted grades at department tier (Tier 2).',
    roles: ['HEAD_OF_DEPARTMENT'],
  },
  {
    code: 'GRADE_COLLEGE_LOCK',
    nameAr: 'القفل والاعتماد النهائي بالكلية',
    nameEn: 'College Final Grade Lock',
    category: 'ACADEMIC',
    descriptionAr: 'القفل القانوني النهائي للدرجات واحتساب المعدل التراكمي (المستوى الثالث).',
    descriptionEn: 'Statutorily lock grades (HTTP 423) and recalculate student GPA (Tier 3).',
    roles: ['COLLEGE_DEAN_GRAD_CHAIR'],
  },
  {
    code: 'GRADE_REVIEW_OPEN',
    nameAr: 'فتح طلب مراجعة موضوعية لدرجة مقفلة',
    nameEn: 'Open Objective Grade Review',
    category: 'ACADEMIC',
    descriptionAr: 'تحويل الدرجة المقفلة إلى حالة مراجعة موضوعية بعد تقديم تظلم رسمي.',
    descriptionEn: 'Place a locked grade under objective review upon formal appeal petition.',
    roles: ['COLLEGE_DEAN_GRAD_CHAIR', 'UNIVERSITY_GRAD_DIRECTOR'],
  },
  {
    code: 'GRADE_REVIEW_COMMIT',
    nameAr: 'البت في المراجعة الموضوعية وإعادة القفل',
    nameEn: 'Commit Objective Review Decision',
    category: 'ACADEMIC',
    descriptionAr: 'إقرار نتيجة فحص ورقة الإجابة وتعديل النهائي وإعادة القفل بمحضر لجنة.',
    descriptionEn: 'Commit committee re-evaluation score and re-lock grade with minutes reference.',
    roles: ['GRADE_REVIEW_COMMITTEE'],
  },
  {
    code: 'LIFECYCLE_TRANSITION',
    nameAr: 'تنفيذ انتقالات المسار الأكاديمي',
    nameEn: 'Execute Student Lifecycle Transitions',
    category: 'LIFECYCLE',
    descriptionAr: 'الترقية بين المراحل الـ 16 أو إيقاف القيد أو منح الدرجة أو الفصل النهائي.',
    descriptionEn: 'Trigger authorized 16-state student lifecycle transitions under Decree 501.',
    roles: [
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'HEAD_OF_DEPARTMENT',
      'GRAD_REGISTRAR',
      'DEFENSE_COMMITTEE',
    ],
  },
  {
    code: 'COMPREHENSIVE_EXAM_RECORD',
    nameAr: 'رصد نتيجة الامتحان الشامل للدكتوراه',
    nameEn: 'Record PhD Comprehensive Exam',
    category: 'LIFECYCLE',
    descriptionAr: 'توثيق اجتياز أو تعثر طالب الدكتوراه في الامتحان الشامل كشرط لمقترح الرسالة.',
    descriptionEn: 'Record PhD comprehensive exam pass/fail gate prior to thesis proposal.',
    roles: ['HEAD_OF_DEPARTMENT', 'COLLEGE_DEAN_GRAD_CHAIR', 'UNIVERSITY_GRAD_DIRECTOR'],
  },
  {
    code: 'THESIS_PROPOSAL_MANAGE',
    nameAr: 'تسجيل واعتماد عنوان الرسالة والمشرف',
    nameEn: 'Manage Thesis Proposal & Supervisor',
    category: 'RESEARCH',
    descriptionAr: 'تسجيل عنوان الرسالة العلمية وتعيين المشرف الرئيسي والاعتماد.',
    descriptionEn: 'Register thesis proposal title, assign primary supervisor, and approve.',
    roles: ['UNIVERSITY_GRAD_DIRECTOR', 'COLLEGE_DEAN_GRAD_CHAIR', 'HEAD_OF_DEPARTMENT'],
  },
  {
    code: 'PERIODIC_REPORT_SUBMIT',
    nameAr: 'رفع تقارير المتابعة الدورية للرسالة',
    nameEn: 'Submit Periodic Thesis Progress Reports',
    category: 'RESEARCH',
    descriptionAr: 'تقييم نسبة إنجاز الباحث دورياً ورصد الإنذار الأكاديمي تلقائياً عند التعثر.',
    descriptionEn: 'Submit periodic supervision progress reports with automatic academic warning checks.',
    roles: ['ACADEMIC_SUPERVISOR', 'HEAD_OF_DEPARTMENT'],
  },
  {
    code: 'MASTERS_MIDTERM_EVAL_RECORD',
    nameAr: 'اعتماد تقييم منتصف المدة للماجستير',
    nameEn: "Record Master's Mid-Term Research Evaluation",
    category: 'RESEARCH',
    descriptionAr: 'توثيق واعتماد تقييم منتصف المدة لرسالة الماجستير كشرط أساسي للتقدم إلى المناقشة.',
    descriptionEn: "Record and certify mandatory Master's mid-term research evaluation prior to defense.",
    roles: ['ACADEMIC_SUPERVISOR', 'HEAD_OF_DEPARTMENT', 'COLLEGE_DEAN_GRAD_CHAIR'],
  },
  {
    code: 'PLAGIARISM_CHECK_RECORD',
    nameAr: 'توثيق فحص الاستلال والأمانة العلمية',
    nameEn: 'Record Plagiarism Screening',
    category: 'RESEARCH',
    descriptionAr: 'تسجيل نسبة التشابه والتحقق من الحد الأقصى اللائحي (20%) قبل المناقشة.',
    descriptionEn: 'Verify and record plagiarism percentage against the statutory 20% ceiling.',
    roles: ['HEAD_OF_DEPARTMENT', 'ACADEMIC_SUPERVISOR'],
  },
  {
    code: 'DEFENSE_COMMITTEE_FORM',
    nameAr: 'تشكيل لجنة المناقشة والحكم',
    nameEn: 'Form Thesis Defense Committee',
    category: 'RESEARCH',
    descriptionAr: 'تعيين رئيس وممتحني لجنة المناقشة وتحديد موعد المناقشة وصلاحيتها المؤقتة.',
    descriptionEn: 'Appoint thesis defense committee chairs/examiners with temporary expiry.',
    roles: ['UNIVERSITY_GRAD_DIRECTOR', 'COLLEGE_DEAN_GRAD_CHAIR'],
  },
  {
    code: 'DEFENSE_VERDICT_RECORD',
    nameAr: 'إقرار نتيجة المناقشة ومنح التوصية',
    nameEn: 'Record Defense Committee Verdict',
    category: 'RESEARCH',
    descriptionAr: 'تسجيل قرار لجنة المناقشة (إجازة، تعديلات طفيفة/جوهرية، رفض) وتحديث الحالة.',
    descriptionEn: 'Record formal defense verdict and trigger corresponding lifecycle outcome.',
    roles: ['DEFENSE_COMMITTEE'],
  },
  {
    code: 'STUDENT_REQUEST_SUBMIT',
    nameAr: 'تقديم الطلبات الإلكترونية للطالب',
    nameEn: 'Submit Electronic Student Requests',
    category: 'REGISTRAR',
    descriptionAr: 'إنشاء طلب إعادة مقرر أو مراجعة موضوعية أو إيقاف قيد فصلي.',
    descriptionEn: 'Submit course retake, objective review, or semester suspension petitions.',
    roles: ['GRADUATE_STUDENT'],
  },
  {
    code: 'STUDENT_REQUEST_RESOLVE',
    nameAr: 'البت في الطلبات الإلكترونية للطلبة',
    nameEn: 'Resolve Electronic Student Requests',
    category: 'REGISTRAR',
    descriptionAr: 'موافقة أو رفض طلبات الطلبة الإلكترونية ضمن النطاق الإداري.',
    descriptionEn: 'Approve or reject pending student electronic petitions within assigned scope.',
    roles: ['UNIVERSITY_GRAD_DIRECTOR', 'COLLEGE_DEAN_GRAD_CHAIR', 'HEAD_OF_DEPARTMENT', 'GRAD_REGISTRAR'],
  },
  {
    code: 'OFFICIAL_REPORT_ISSUE',
    nameAr: 'إصدار الوثائق وكشوف الدرجات برمز QR',
    nameEn: 'Issue QR-Verified Official Reports',
    category: 'REGISTRAR',
    descriptionAr: 'إصدار نماذج السجل الأكاديمي والرسائل وكشوف النتائج الموثقة بالتحقق الفوري.',
    descriptionEn: 'Issue cryptographically hashed & QR-verified academic transcripts and rosters.',
    roles: [
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'HEAD_OF_DEPARTMENT',
      'GRAD_REGISTRAR',
      'COURSE_INSTRUCTOR',
      'ACADEMIC_SUPERVISOR',
      'DEFENSE_COMMITTEE',
    ],
  },
  {
    code: 'STUDENT_DRAFT_REPORT_VIEW',
    nameAr: 'عرض وطباعة مسودات الوثائق للطالب',
    nameEn: 'View & Print Student Draft Reports & QR ID',
    category: 'REGISTRAR',
    descriptionAr: 'توليد بطاقة QR التعريفية ومسودة السجل الأكاديمي الشخصي للطالب فقط دون صلاحية الإصدار الرسمي.',
    descriptionEn: 'Generate personal QR credential and draft academic record previews strictly for self-service.',
    roles: ['GRADUATE_STUDENT'],
  },
  {
    code: 'WHATSAPP_NOTIFY_DISPATCH',
    nameAr: 'إرسال إشعارات المسار عبر واتساب',
    nameEn: 'Dispatch WhatsApp Lifecycle Alerts',
    category: 'REGISTRAR',
    descriptionAr: 'إرسال إشعارات مواعيد المناقشة والإنذارات والنتائج عبر بوابة واتساب المجانية.',
    descriptionEn: 'Send critical lifecycle WhatsApp alerts to verified student numbers.',
    roles: [
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'HEAD_OF_DEPARTMENT',
      'GRAD_REGISTRAR',
      'ACADEMIC_SUPERVISOR',
    ],
  },
  {
    code: 'FINANCE_HOLD_MANAGE',
    nameAr: 'تفعيل ورفع الحجز المالي',
    nameEn: 'Manage Financial Hold Flags',
    category: 'FINANCE',
    descriptionAr: 'فرض أو رفع الحجز المالي الذي يحجب نتائج الطالب وتسجيل المقررات.',
    descriptionEn: 'Enable or release financial holds masking student grades and blocking enrollment.',
    roles: ['FINANCE_OFFICER'],
  },
  {
    code: 'AUDIT_COMPLIANCE_VIEW',
    nameAr: 'الاطلاع على سجل التدقيق واختبارات الامتثال',
    nameEn: 'View Audit Trail & Run Compliance Suite',
    category: 'ADMIN',
    descriptionAr: 'استعراض سجل التدقيق غير القابل للتعديل وتشغيل حزمة اختبارات القرار 501.',
    descriptionEn: 'Inspect immutable AuditLog records and execute Decree 501 compliance suite.',
    roles: [
      'SYSTEM_ADMIN',
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'HEAD_OF_DEPARTMENT',
      'QUALITY_ASSURANCE_OFFICER',
    ],
  },
  {
    code: 'STUDENT_ADMIT',
    nameAr: 'قبول وتسجيل طلبة الدراسات العليا الجدد',
    nameEn: 'Admit & Enroll New Graduate Students',
    category: 'REGISTRAR',
    descriptionAr: 'إنشاء ملفات طلبة جدد وتوليد أرقام القيد وتسكينهم في برامج الماجستير والدكتوراه.',
    descriptionEn: 'Admit new graduate students, generate registration numbers, and assign academic programs.',
    roles: [
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'HEAD_OF_DEPARTMENT',
      'GRAD_REGISTRAR',
    ],
  },
  {
    code: 'COURSE_CATALOG_MANAGE',
    nameAr: 'إدارة دليل المقررات وتعيين الأساتذة',
    nameEn: 'Manage Course Catalog & Instructors',
    category: 'ACADEMIC',
    descriptionAr: 'إضافة وتعديل مقررات الدراسات العليا (أساسية واستدراكية) وإسنادها لأعضاء هيئة التدريس.',
    descriptionEn: 'Create or update graduate courses (core or remedial) and assign course instructors.',
    roles: [
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'HEAD_OF_DEPARTMENT',
    ],
  },
  {
    code: 'PUBLIC_ADMISSIONS_MANAGE',
    nameAr: 'تفعيل وإغلاق بوابة القبول الإلكتروني للطلبة الجدد',
    nameEn: 'Enable / Disable Public Online Admissions Portal',
    category: 'REGISTRAR',
    descriptionAr: 'التحكم في إتاحة التقديم الإلكتروني العام للطلبة الجدد وتحديد فصل القبول وإشعار الإغلاق.',
    descriptionEn: 'Control public availability of online admission applications, intake term, and closed notice.',
    roles: ['UNIVERSITY_GRAD_DIRECTOR', 'GRAD_REGISTRAR'],
  },
  {
    code: 'ATTENDANCE_SESSION_MANAGE',
    nameAr: 'إدارة جلسات الحضور الذكي ورصد الغياب',
    nameEn: 'Manage Smart Attendance Sessions & Roster Overrides',
    category: 'ACADEMIC',
    descriptionAr: 'فتح جلسات الحضور بالرمز الدوار، مسح بطاقات الطلبة، التعديل اليدوي واعتماد الجلسات.',
    descriptionEn: 'Open rotating QR attendance sessions, scan student badges, override roster, and finalize.',
    roles: ['COURSE_INSTRUCTOR', 'HEAD_OF_DEPARTMENT'],
  },
  {
    code: 'ATTENDANCE_CHECKIN',
    nameAr: 'تسجيل الحضور وتقديم أعذار الغياب',
    nameEn: 'Student Attendance Check-In & Excuse Petitions',
    category: 'ACADEMIC',
    descriptionAr: 'تسجيل حضور المحاضرات برمز الجلسة وتقديم مبررات الغياب الإلكترونية.',
    descriptionEn: 'Check in to open class sessions via rotating QR/code and submit excuse petitions.',
    roles: ['GRADUATE_STUDENT'],
  },
  {
    code: 'ATTENDANCE_EXCUSE_RESOLVE',
    nameAr: 'البت في طلبات أعذار الغياب وفق القرار 501',
    nameEn: 'Approve / Reject Attendance Excuse Petitions',
    category: 'ACADEMIC',
    descriptionAr: 'مراجعة أعذار الغياب الطبية والطارئة وتحديث نسبة الغياب وحالة الحرمان تلقائياً.',
    descriptionEn: 'Review medical/emergency absence excuses and recalculate Decree 501 barring status.',
    roles: ['COURSE_INSTRUCTOR', 'HEAD_OF_DEPARTMENT'],
  },
  {
    code: 'SYSTEM_ADMIN_MANAGE',
    nameAr: 'إدارة النظام والمستخدمين والصلاحيات',
    nameEn: 'System Parameters, Users & Permissions Management',
    category: 'ADMIN',
    descriptionAr: 'ضبط المعايير، الهياكل التنظيمية، حسابات المستخدمين، وإنشاء وتعديل الصلاحيات.',
    descriptionEn: 'Configure university policies, organization structure, user roles, and custom permissions.',
    roles: ['SYSTEM_ADMIN'],
  },
  {
    code: 'QA_EVIDENCE_MANAGE',
    nameAr: 'جمع وتوثيق الأدلة والاستشهادات للجودة',
    nameEn: 'Collect & Verify QA Citations & Evidence',
    category: 'ADMIN',
    descriptionAr: 'تجميع الاستشهادات المرجعية من سجلات المنظومة وتوثيق الأدلة وفق معايير مركز ضمان الجودة.',
    descriptionEn: 'Collect live system citations and verify accreditation evidence mapped to NCQAAA standards.',
    roles: ['QUALITY_ASSURANCE_OFFICER'],
  },
  {
    code: 'QA_SURVEY_PUBLISH',
    nameAr: 'إنشاء ونشر وتحليل استبيانات ضمان الجودة',
    nameEn: 'Publish & Analyze Quality Assurance Surveys',
    category: 'ADMIN',
    descriptionAr: 'إعداد ونشر استبيانات تقويم المقررات والإشراف والخدمات للطلبة وأعضاء هيئة التدريس وتحليل نتائجها.',
    descriptionEn: 'Create, publish, close, and analyze student and faculty quality assurance surveys.',
    roles: ['QUALITY_ASSURANCE_OFFICER'],
  },
  {
    code: 'QA_REPORTS_GENERATE',
    nameAr: 'إصدار وتصدير تقارير مركز ضمان الجودة',
    nameEn: 'Generate Quality Assurance Center Reports',
    category: 'ADMIN',
    descriptionAr: 'إعداد تقارير التقييم الذاتي ومؤشرات الأداء ونتائج الاستبيانات وسلامة الحوكمة المطلوبة لمركز ضمان الجودة.',
    descriptionEn: 'Generate NCQAAA self-evaluation, Decree 501 KPI, survey feedback, and governance integrity reports.',
    roles: [
      'QUALITY_ASSURANCE_OFFICER',
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
    ],
  },
  {
    code: 'QA_SURVEY_RESPOND',
    nameAr: 'المشاركة في استبيانات ضمان الجودة المنشورة',
    nameEn: 'Submit Responses to Published QA Surveys',
    category: 'ACADEMIC',
    descriptionAr: 'تعبئة وإرسال استبيانات الجودة المنشورة الموجهة للطلبة أو أعضاء هيئة التدريس.',
    descriptionEn: 'Respond to active published quality assurance surveys targeting your role.',
    roles: [
      'GRADUATE_STUDENT',
      'COURSE_INSTRUCTOR',
      'ACADEMIC_SUPERVISOR',
      'HEAD_OF_DEPARTMENT',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'GRAD_REGISTRAR',
      'UNIVERSITY_GRAD_DIRECTOR',
      'UNIVERSITY_VP_ACADEMIC',
      'FINANCE_OFFICER',
      'SYSTEM_ADMIN',
      'GRADE_REVIEW_COMMITTEE',
      'DEFENSE_COMMITTEE',
    ],
  },
  {
    code: 'GRADUATE_ARCHIVE_VIEW',
    nameAr: 'الاطلاع على أرشيف ملفات المتخرجين الدائم',
    nameEn: 'View Permanent Graduate Archive',
    category: 'REGISTRAR',
    descriptionAr: 'البحث واستعراض ملفات الخريجين المؤرشفة وسجلاتهم الأكاديمية الكاملة والتحقق من سلامة الختم الرقمي.',
    descriptionEn: 'Search and inspect permanently archived graduate dossiers, transcripts, and SHA-256 integrity seals.',
    roles: [
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'HEAD_OF_DEPARTMENT',
      'GRAD_REGISTRAR',
      'QUALITY_ASSURANCE_OFFICER',
      'SYSTEM_ADMIN',
    ],
  },
  {
    code: 'GRADUATE_ARCHIVE_MANAGE',
    nameAr: 'أرشفة وحفظ ملفات الطلبة المتخرجين بشكل دائم',
    nameEn: 'Archive & Seal Graduated Student Records',
    category: 'REGISTRAR',
    descriptionAr: 'تجميد وحفظ السجل الأكاديمي الكامل للطلبة المتخرجين في الأرشيف الدائم وتحديد مرجع الحفظ الورقي.',
    descriptionEn: 'Capture immutable SHA-256 sealed academic snapshots of graduated students and assign physical storage references.',
    roles: ['UNIVERSITY_GRAD_DIRECTOR', 'GRAD_REGISTRAR'],
  },
  {
    code: 'ACADEMIC_TERM_VIEW',
    nameAr: 'الاطلاع على التقويم الأكاديمي وحالة الفصول الدراسية',
    nameEn: 'View Academic Terms & Calendar Windows',
    category: 'REGISTRAR',
    descriptionAr: 'استعراض الفصول الدراسية ومواعيد القبول والتسجيل والامتحانات ورصد الدرجات والمناقشات.',
    descriptionEn: 'View governed academic terms, lifecycle statuses, and operational calendar deadlines.',
    roles: [
      'SYSTEM_ADMIN',
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'HEAD_OF_DEPARTMENT',
      'GRAD_REGISTRAR',
      'COURSE_INSTRUCTOR',
      'GRADE_REVIEW_COMMITTEE',
      'ACADEMIC_SUPERVISOR',
      'DEFENSE_COMMITTEE',
      'FINANCE_OFFICER',
      'GRADUATE_STUDENT',
      'QUALITY_ASSURANCE_OFFICER',
    ],
  },
  {
    code: 'ACADEMIC_TERM_MANAGE',
    nameAr: 'إدارة الفصول الدراسية والتقويم الأكاديمي وتغيير الحالة',
    nameEn: 'Manage Academic Terms, Calendar & Status Transitions',
    category: 'REGISTRAR',
    descriptionAr: 'إنشاء وتعديل الفصول الدراسية وتواريخ النوافذ التشغيلية والترقية بين مراحل حالة الفصل.',
    descriptionEn: 'Create/edit academic terms, configure calendar milestone windows, and advance term statuses.',
    roles: [
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
      'GRAD_REGISTRAR',
    ],
  },
  {
    code: 'ACADEMIC_TERM_CLOSE_OVERRIDE',
    nameAr: 'إغلاق الفصول الاستثنائي ومنح تمديدات النوافذ الزمنية بقرار',
    nameEn: 'Grant Decree-Backed Term Window Overrides & Force Close',
    category: 'ADMIN',
    descriptionAr: 'صلاحية قيادية لمنح تمديدات زمنية محددة بقرار رسمي أو إغلاق الفصل مع وجود معلقات مسجلة.',
    descriptionEn: 'Leadership authority to issue temporary decree-backed window overrides or force-close terms.',
    roles: [
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
    ],
  },
  {
    code: 'PORTAL_NOTIFICATIONS_MANAGE',
    nameAr: 'إدارة تنبيهات البوابة وتفضيلات الإشعارات',
    nameEn: 'Manage Portal Notification Read State & Preferences',
    category: 'REGISTRAR',
    descriptionAr: 'تمييز إشعارات البوابة كمقروءة وتعديل تفضيلات البريد الإلكتروني والتنبيهات الفورية ضمن النطاق.',
    descriptionEn: 'Mark portal inbox alerts as read and update notification channel preferences within scope.',
    roles: [
      'SYSTEM_ADMIN',
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'HEAD_OF_DEPARTMENT',
      'GRAD_REGISTRAR',
      'COURSE_INSTRUCTOR',
      'GRADE_REVIEW_COMMITTEE',
      'ACADEMIC_SUPERVISOR',
      'DEFENSE_COMMITTEE',
      'FINANCE_OFFICER',
      'GRADUATE_STUDENT',
    ],
  },
  {
    code: 'ADVISING_MEETING_LOG',
    nameAr: 'توثيق جلسات الإشراف والإرشاد الأكاديمي',
    nameEn: 'Log Academic Advising & Supervision Meetings',
    category: 'RESEARCH',
    descriptionAr: 'تسجيل محاضر جلسات الإرشاد الدراسي والإشراف البحثي ومواعيد الامتثال الدورية وفق القرار 501.',
    descriptionEn: 'Record coursework advising and thesis supervision session logs with Decree 501 compliance dates.',
    roles: [
      'HEAD_OF_DEPARTMENT',
      'ACADEMIC_SUPERVISOR',
      'COURSE_INSTRUCTOR',
    ],
  },
  {
    code: 'EXAM_DEFENSE_SCHEDULE_MANAGE',
    nameAr: 'جدولة القاعات للامتحانات الشاملة ومناقشات الفايفا',
    nameEn: 'Manage Exam & Viva Defense Room Schedules',
    category: 'ACADEMIC',
    descriptionAr: 'حجز قاعات الامتحان الشامل ومناقشات الرسائل وامتحانات المقررات مع فحص التعارضات الزمنية.',
    descriptionEn: 'Schedule halls for PhD comprehensive exams, thesis vivas, and course exams with conflict checks.',
    roles: [
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'HEAD_OF_DEPARTMENT',
      'GRAD_REGISTRAR',
    ],
  },
  {
    code: 'FACULTY_ADMIN_DUTY_MANAGE',
    nameAr: 'إسناد وإدارة التكليفات الإدارية لأعضاء هيئة التدريس',
    nameEn: 'Manage Faculty Administrative Duty Assignments',
    category: 'ACADEMIC',
    descriptionAr: 'تعيين وتعديل وإلغاء التكليفات الإدارية لأعضاء هيئة التدريس واحتساب تخفيض العبء التدريسي.',
    descriptionEn: 'Assign, update, and remove faculty administrative duties and course-load reductions.',
    roles: [
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'HEAD_OF_DEPARTMENT',
    ],
  },
  {
    code: 'GRADUATION_CLEARANCE_MANAGE',
    nameAr: 'اعتماد وإدارة إخلاء الطرف للتخرج',
    nameEn: 'Manage Graduate Clearance Sign-off',
    category: 'REGISTRAR',
    descriptionAr: 'تأكيد إتمام إخلاء الطرف الإداري والمكتبي والبحثي للخريجين قبل إصدار الإفادة النهائية وكشف درجات الخريج.',
    descriptionEn: 'Confirm or revoke final administrative, library, and academic clearance for graduates prior to final graduation document issuance.',
    roles: [
      'UNIVERSITY_VP_ACADEMIC',
      'UNIVERSITY_GRAD_DIRECTOR',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'GRAD_REGISTRAR',
    ],
  },
];

export function ensurePermissionsSeeded(db: Database.Database): void {
  const existingCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM permissions WHERE is_system = 1').get() as { cnt: number }
  ).cnt;

  if (existingCount >= SYSTEM_PERMISSION_CATALOG.length) {
    return;
  }

  db.transaction(() => {
    const insertPerm = db.prepare(`
      INSERT OR IGNORE INTO permissions (
        id, code, name_ar, name_en, category, description_ar, description_en, is_system
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `);
    const insertRolePerm = db.prepare(`
      INSERT OR IGNORE INTO role_permissions (role_code, permission_code)
      VALUES (?, ?)
    `);

    for (const perm of SYSTEM_PERMISSION_CATALOG) {
      insertPerm.run(
        `perm-${perm.code.toLowerCase()}`,
        perm.code,
        perm.nameAr,
        perm.nameEn,
        perm.category,
        perm.descriptionAr,
        perm.descriptionEn
      );
      for (const rc of perm.roles) {
        insertRolePerm.run(rc, perm.code);
      }
    }
  })();
}

const GOVERNANCE_POLICY_VERSION = '2026-12-17-masters-midterm-eval-v6';

export function ensureOfficialLeadershipNamesSynced(db: Database.Database): void {
  db.transaction(() => {
    db.prepare(
      `UPDATE users
       SET full_name_ar = 'د. الطاهر احمد عمر',
           full_name_en = 'Dr. Al-Taher Ahmed Omar',
           academic_rank_ar = 'أستاذ مشارك — رئيس قسم المحاسبة',
           academic_rank_en = 'Assoc. Prof. — Head of Accounting Dept.'
       WHERE id = 'usr-coord-ba'`
    ).run();
    db.prepare(
      `UPDATE users
       SET full_name_ar = 'د. عبدالحميد عمار النائض',
           full_name_en = 'Dr. Abdulhamid Ammar Al-Naed',
           academic_rank_ar = 'أستاذ مشارك — رئيس قسم إدارة المشاريع الهندسية',
           academic_rank_en = 'Assoc. Prof. — Head of Engineering Project Management Dept.'
       WHERE id = 'usr-dept-head-cs'`
    ).run();
    db.prepare(
      `UPDATE users
       SET academic_rank_ar = 'أستاذ مساعد — منسق قسم إدارة المشاريع الهندسية',
           academic_rank_en = 'Asst. Prof. — Coordinator, Engineering Project Management Dept.'
       WHERE id = 'usr-coord-ce'`
    ).run();
    db.prepare(
      `UPDATE users
       SET full_name_ar = 'د. عبدالحميد عمار منصور',
           full_name_en = 'Dr. Abdulhamid Ammar Mansour',
           academic_rank_ar = 'أستاذ مشارك — مدير إدارة الدراسات العليا',
           academic_rank_en = 'Assoc. Prof. — Director of Graduate Studies'
       WHERE id = 'usr-graddir'`
    ).run();
    db.prepare(
      `UPDATE users
       SET full_name_ar = 'م. سمية عموش',
           full_name_en = 'Eng. Somaya Amoush',
           academic_rank_ar = 'رئيس قسم الدراسة والامتحانات — مسجل الدراسات العليا',
           academic_rank_en = 'Head of Study & Examinations — Graduate Studies Registrar'
       WHERE id IN ('usr-registrar', 'usr-registrar-bus')`
    ).run();
  })();
}

export function ensureGovernancePolicyHardened(db: Database.Database): void {
  const versionRow = db
    .prepare("SELECT value FROM system_config WHERE key = 'governance_policy_version'")
    .get() as { value: string } | undefined;

  if (versionRow?.value === GOVERNANCE_POLICY_VERSION) {
    return;
  }

  db.transaction(() => {
    // 1. Tighten SoD role-permission assignments (Least Privilege & Arbitration Hardening v4)
    const revocations: Array<[string, string]> = [
      ['UNIVERSITY_VP_ACADEMIC', 'DEFENSE_VERDICT_RECORD'],
      ['UNIVERSITY_VP_ACADEMIC', 'EXAM_DEFENSE_SCHEDULE_MANAGE'],
      ['UNIVERSITY_VP_ACADEMIC', 'GRADUATE_ARCHIVE_MANAGE'],
      ['UNIVERSITY_GRAD_DIRECTOR', 'DEFENSE_VERDICT_RECORD'],
      ['UNIVERSITY_GRAD_DIRECTOR', 'ATTENDANCE_SESSION_MANAGE'],
      ['UNIVERSITY_GRAD_DIRECTOR', 'ATTENDANCE_EXCUSE_RESOLVE'],
      ['UNIVERSITY_GRAD_DIRECTOR', 'ADVISING_MEETING_LOG'],
      ['UNIVERSITY_GRAD_DIRECTOR', 'PLAGIARISM_CHECK_RECORD'],
      ['COLLEGE_DEAN_GRAD_CHAIR', 'ATTENDANCE_SESSION_MANAGE'],
      ['COLLEGE_DEAN_GRAD_CHAIR', 'ATTENDANCE_EXCUSE_RESOLVE'],
      ['COLLEGE_DEAN_GRAD_CHAIR', 'ADVISING_MEETING_LOG'],
      ['COLLEGE_DEAN_GRAD_CHAIR', 'PERIODIC_REPORT_SUBMIT'],
      ['COLLEGE_DEAN_GRAD_CHAIR', 'PLAGIARISM_CHECK_RECORD'],
      ['COLLEGE_DEAN_GRAD_CHAIR', 'COURSE_REGISTER'],
      ['COLLEGE_DEAN_GRAD_CHAIR', 'GRADUATE_ARCHIVE_MANAGE'],
      ['HEAD_OF_DEPARTMENT', 'GRADUATE_ARCHIVE_MANAGE'],
      ['ACADEMIC_SUPERVISOR', 'THESIS_PROPOSAL_MANAGE'],
      ['GRAD_REGISTRAR', 'STUDENT_REQUEST_SUBMIT'],
      ['GRAD_REGISTRAR', 'COURSE_CATALOG_MANAGE'],
      ['GRAD_REGISTRAR', 'ATTENDANCE_SESSION_MANAGE'],
      ['GRAD_REGISTRAR', 'ATTENDANCE_EXCUSE_RESOLVE'],
      ['GRAD_REGISTRAR', 'ADVISING_MEETING_LOG'],
      ['GRADUATE_STUDENT', 'OFFICIAL_REPORT_ISSUE'],
      ['SYSTEM_ADMIN', 'PUBLIC_ADMISSIONS_MANAGE'],
      ['SYSTEM_ADMIN', 'QA_REPORTS_GENERATE'],
      ['SYSTEM_ADMIN', 'OFFICIAL_REPORT_ISSUE'],
      ['SYSTEM_ADMIN', 'WHATSAPP_NOTIFY_DISPATCH'],
      ['SYSTEM_ADMIN', 'STUDENT_REQUEST_RESOLVE'],
      ['SYSTEM_ADMIN', 'QA_EVIDENCE_MANAGE'],
      ['SYSTEM_ADMIN', 'QA_SURVEY_PUBLISH'],
    ];
    const deleteRolePerm = db.prepare(
      'DELETE FROM role_permissions WHERE role_code = ? AND permission_code = ?'
    );
    for (const [roleCode, permCode] of revocations) {
      deleteRolePerm.run(roleCode, permCode);
    }

    // Purge any unsafe ALLOW overrides violating SoD on SYSTEM_ADMIN, QUALITY_ASSURANCE_OFFICER, FINANCE_OFFICER, GRADUATE_STUDENT
    db.prepare(
      `DELETE FROM user_permission_overrides
       WHERE effect = 'ALLOW'
         AND user_id IN (
           SELECT ur.user_id FROM user_roles ur
           JOIN roles r ON r.code = ur.role_code
           WHERE COALESCE(r.base_role_code, r.code) IN ('SYSTEM_ADMIN', 'QUALITY_ASSURANCE_OFFICER', 'GRADUATE_STUDENT')
              OR r.is_read_only = 1
         )
         AND permission_code NOT IN ('COURSE_REGISTER', 'STUDENT_REQUEST_SUBMIT', 'STUDENT_DRAFT_REPORT_VIEW', 'ATTENDANCE_CHECKIN', 'PORTAL_NOTIFICATIONS_MANAGE', 'SYSTEM_ADMIN_MANAGE', 'AUDIT_COMPLIANCE_VIEW')`
    ).run();

    const insertRolePerm = db.prepare(
      'INSERT OR IGNORE INTO role_permissions (role_code, permission_code) VALUES (?, ?)'
    );

    const draftPerm = SYSTEM_PERMISSION_CATALOG.find(
      (p) => p.code === 'STUDENT_DRAFT_REPORT_VIEW'
    );
    if (draftPerm) {
      db.prepare(
        `INSERT OR IGNORE INTO permissions (
          id, code, name_ar, name_en, category, description_ar, description_en, is_system
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        `perm-${draftPerm.code.toLowerCase()}`,
        draftPerm.code,
        draftPerm.nameAr,
        draftPerm.nameEn,
        draftPerm.category,
        draftPerm.descriptionAr,
        draftPerm.descriptionEn
      );
      for (const rc of draftPerm.roles) {
        insertRolePerm.run(rc, draftPerm.code);
      }
    }

    // Ensure GRAD_REGISTRAR role description stays synchronized
    db.prepare(
      `UPDATE roles
       SET description_ar = ?, description_en = ?
       WHERE code = 'GRAD_REGISTRAR' AND is_system = 1`
    ).run(
      'إدارة القيد، تسجيل المقررات، البت في الطلبات، إصدار الوثائق الرسمية برمز QR، وبوابة القبول العام.',
      'Manages student records, enrollments, request resolution, QR-verified transcripts, and public admissions portal.'
    );

    // Ensure UNIVERSITY_GRAD_DIRECTOR holds PUBLIC_ADMISSIONS_MANAGE and all non-read-only roles hold PORTAL_NOTIFICATIONS_MANAGE
    insertRolePerm.run('UNIVERSITY_GRAD_DIRECTOR', 'PUBLIC_ADMISSIONS_MANAGE');

    const notifPerm = SYSTEM_PERMISSION_CATALOG.find(
      (p) => p.code === 'PORTAL_NOTIFICATIONS_MANAGE'
    );
    if (notifPerm) {
      db.prepare(
        `INSERT OR IGNORE INTO permissions (
          id, code, name_ar, name_en, category, description_ar, description_en, is_system
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        `perm-${notifPerm.code.toLowerCase()}`,
        notifPerm.code,
        notifPerm.nameAr,
        notifPerm.nameEn,
        notifPerm.category,
        notifPerm.descriptionAr,
        notifPerm.descriptionEn
      );
      for (const rc of notifPerm.roles) {
        insertRolePerm.run(rc, notifPerm.code);
      }
    }

    // Sync HEAD_OF_DEPARTMENT permissions & FACULTY_ADMIN_DUTY_MANAGE across existing databases
    for (const perm of SYSTEM_PERMISSION_CATALOG) {
      if (perm.roles.includes('HEAD_OF_DEPARTMENT')) {
        insertRolePerm.run('HEAD_OF_DEPARTMENT', perm.code);
      }
    }

    const adminDutyPerm = SYSTEM_PERMISSION_CATALOG.find(
      (p) => p.code === 'FACULTY_ADMIN_DUTY_MANAGE'
    );
    if (adminDutyPerm) {
      db.prepare(
        `INSERT OR IGNORE INTO permissions (
          id, code, name_ar, name_en, category, description_ar, description_en, is_system
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        `perm-${adminDutyPerm.code.toLowerCase()}`,
        adminDutyPerm.code,
        adminDutyPerm.nameAr,
        adminDutyPerm.nameEn,
        adminDutyPerm.category,
        adminDutyPerm.descriptionAr,
        adminDutyPerm.descriptionEn
      );
      for (const rc of adminDutyPerm.roles) {
        insertRolePerm.run(rc, adminDutyPerm.code);
      }
    }

    const mastersMidtermPerm = SYSTEM_PERMISSION_CATALOG.find(
      (p) => p.code === 'MASTERS_MIDTERM_EVAL_RECORD'
    );
    if (mastersMidtermPerm) {
      db.prepare(
        `INSERT OR IGNORE INTO permissions (
          id, code, name_ar, name_en, category, description_ar, description_en, is_system
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        `perm-${mastersMidtermPerm.code.toLowerCase()}`,
        mastersMidtermPerm.code,
        mastersMidtermPerm.nameAr,
        mastersMidtermPerm.nameEn,
        mastersMidtermPerm.category,
        mastersMidtermPerm.descriptionAr,
        mastersMidtermPerm.descriptionEn
      );
      for (const rc of mastersMidtermPerm.roles) {
        insertRolePerm.run(rc, mastersMidtermPerm.code);
      }
    }

    // Consolidate redundant DEPT_GRAD_COORDINATOR role into HEAD_OF_DEPARTMENT
    db.prepare(
      `UPDATE roles
       SET base_role_code = 'HEAD_OF_DEPARTMENT'
       WHERE base_role_code = 'DEPT_GRAD_COORDINATOR'`
    ).run();

    // If CS dept has both usr-dept-head-cs and duplicate usr-coord-cs, retire duplicate usr-coord-cs safely
    const hasCsHead = db.prepare("SELECT id FROM users WHERE id = 'usr-dept-head-cs'").get();
    const hasCsCoord = db.prepare("SELECT id FROM users WHERE id = 'usr-coord-cs'").get();
    if (hasCsHead && hasCsCoord) {
      db.prepare("DELETE FROM user_roles WHERE user_id = 'usr-coord-cs'").run();
      db.prepare("UPDATE users SET is_active = 0 WHERE id = 'usr-coord-cs'").run();
    }

    // Migrate any remaining DEPT_GRAD_COORDINATOR assignments (e.g., CE/BA dept heads or custom users) to HEAD_OF_DEPARTMENT
    const remainingCoordRoles = db
      .prepare("SELECT id, user_id, expires_at FROM user_roles WHERE role_code = 'DEPT_GRAD_COORDINATOR'")
      .all() as Array<{ id: string; user_id: string; expires_at: string | null }>;
    for (const row of remainingCoordRoles) {
      const alreadyHasHod = db
        .prepare("SELECT id FROM user_roles WHERE user_id = ? AND role_code = 'HEAD_OF_DEPARTMENT'")
        .get(row.user_id);
      if (!alreadyHasHod) {
        db.prepare(
          "INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, 'HEAD_OF_DEPARTMENT', ?)"
        ).run(`role-hod-${row.user_id}`, row.user_id, row.expires_at);
      }
      db.prepare('DELETE FROM user_roles WHERE id = ?').run(row.id);
    }

    db.prepare("DELETE FROM role_permissions WHERE role_code = 'DEPT_GRAD_COORDINATOR'").run();
    db.prepare("DELETE FROM roles WHERE code = 'DEPT_GRAD_COORDINATOR'").run();

    // Clean any conflicting SYSTEM_ADMIN overrides for newly restricted permissions
    db.prepare(
      `DELETE FROM user_permission_overrides
       WHERE permission_code IN ('PUBLIC_ADMISSIONS_MANAGE', 'QA_REPORTS_GENERATE')
         AND user_id IN (SELECT user_id FROM user_roles WHERE role_code = 'SYSTEM_ADMIN')`
    ).run();

    // 2. Narrow overly broad THESIS / DEPARTMENT scopes on defense committee & supervisor accounts
    const hasThesis = db.prepare('SELECT id FROM theses WHERE id = ?');
    const insertScopeIfMissing = db.prepare(`
      INSERT INTO user_scopes (id, user_id, scope_level, target_id)
      SELECT ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM user_scopes WHERE user_id = ? AND scope_level = ? AND target_id = ?
      )
    `);

    if (db.prepare("SELECT id FROM users WHERE id = 'usr-defense-active'").get()) {
      db.prepare(
        "DELETE FROM user_scopes WHERE user_id = 'usr-defense-active' AND scope_level = 'UNIVERSITY'"
      ).run();
      for (const thsId of ['ths-omar', 'ths-laila']) {
        if (hasThesis.get(thsId)) {
          insertScopeIfMissing.run(
            `scope-def-act-${thsId}`,
            'usr-defense-active',
            'THESIS',
            thsId,
            'usr-defense-active',
            'THESIS',
            thsId
          );
        }
      }
    }

    if (db.prepare("SELECT id FROM users WHERE id = 'usr-defense-expired'").get()) {
      db.prepare(
        "DELETE FROM user_scopes WHERE user_id = 'usr-defense-expired' AND scope_level = 'UNIVERSITY'"
      ).run();
      if (hasThesis.get('ths-mohammed')) {
        insertScopeIfMissing.run(
          'scope-def-exp-ths-mohammed',
          'usr-defense-expired',
          'THESIS',
          'ths-mohammed',
          'usr-defense-expired',
          'THESIS',
          'ths-mohammed'
        );
      }
    }

    if (db.prepare("SELECT id FROM users WHERE id = 'usr-supervisor'").get()) {
      db.prepare(
        "DELETE FROM user_scopes WHERE user_id = 'usr-supervisor' AND scope_level = 'DEPARTMENT'"
      ).run();
      const supTheses = db
        .prepare(
          "SELECT DISTINCT thesis_id FROM supervisor_assignments WHERE supervisor_user_id = 'usr-supervisor'"
        )
        .all() as Array<{ thesis_id: string }>;
      for (const row of supTheses) {
        insertScopeIfMissing.run(
          `scope-sup-${row.thesis_id}`,
          'usr-supervisor',
          'THESIS',
          row.thesis_id,
          'usr-supervisor',
          'THESIS',
          row.thesis_id
        );
      }
    }

    // 3. Ensure multi-college & multi-department staff accounts exist for Business & Civil Engineering
    const extraStaff: Array<{
      id: string;
      email: string;
      nid: string;
      nameAr: string;
      nameEn: string;
      rankAr: string;
      rankEn: string;
      role: string;
      scopeLevel: string;
      targetId: string;
    }> = [
      {
        id: 'usr-dept-head-cs',
        email: 'head.cs@alrifaq.edu.ly',
        nid: '119730500501',
        nameAr: 'د. عبدالحميد عمار النائض',
        nameEn: 'Dr. Abdulhamid Ammar Al-Naed',
        rankAr: 'أستاذ مشارك — رئيس قسم إدارة المشاريع الهندسية',
        rankEn: 'Assoc. Prof. — Head of Engineering Project Management Dept.',
        role: 'HEAD_OF_DEPARTMENT',
        scopeLevel: 'DEPARTMENT',
        targetId: 'dept-cs',
      },
      {
        id: 'usr-dean-bus',
        email: 'dean.bus@alrifaq.edu.ly',
        nid: '119710400412',
        nameAr: 'د. سالمة فرج الترهوني',
        nameEn: 'Dr. Salma Al-Tarhouni',
        rankAr: 'أستاذ مشارك — عميد كلية العلوم الإدارية والمالية',
        rankEn: 'Assoc. Prof. — Dean of Administrative & Financial Sciences',
        role: 'COLLEGE_DEAN_GRAD_CHAIR',
        scopeLevel: 'COLLEGE',
        targetId: 'col-bus',
      },
      {
        id: 'usr-coord-ce',
        email: 'coord.ce@alrifaq.edu.ly',
        nid: '119770500512',
        nameAr: 'د. عمر محمد الجبالي',
        nameEn: 'Dr. Omar Al-Jibali',
        rankAr: 'أستاذ مساعد — منسق قسم إدارة المشاريع الهندسية',
        rankEn: 'Asst. Prof. — Coordinator, Engineering Project Management Dept.',
        role: 'HEAD_OF_DEPARTMENT',
        scopeLevel: 'DEPARTMENT',
        targetId: 'dept-cs',
      },
      {
        id: 'usr-coord-ba',
        email: 'coord.ba@alrifaq.edu.ly',
        nid: '119750500513',
        nameAr: 'د. الطاهر احمد عمر',
        nameEn: 'Dr. Al-Taher Ahmed Omar',
        rankAr: 'أستاذ مشارك — رئيس قسم المحاسبة',
        rankEn: 'Assoc. Prof. — Head of Accounting Dept.',
        role: 'HEAD_OF_DEPARTMENT',
        scopeLevel: 'DEPARTMENT',
        targetId: 'dept-ba',
      },
      {
        id: 'usr-instructor-ce',
        email: 'instructor.ce601@alrifaq.edu.ly',
        nid: '119730700712',
        nameAr: 'د. عبد السلام رجب الزواوي',
        nameEn: 'Dr. Abdulsalam Al-Zawawi',
        rankAr: 'أستاذ مشارك — أستاذ مقرر CE601',
        rankEn: 'Assoc. Prof. — Instructor (CE601)',
        role: 'COURSE_INSTRUCTOR',
        scopeLevel: 'COURSE',
        targetId: 'crs-ce601',
      },
      {
        id: 'usr-instructor-ba',
        email: 'instructor.ba601@alrifaq.edu.ly',
        nid: '119760700713',
        nameAr: 'د. خديجة علي المبروك',
        nameEn: 'Dr. Khadija Al-Mabrouk',
        rankAr: 'أستاذ مساعد — أستاذ مقرر BA601',
        rankEn: 'Asst. Prof. — Instructor (BA601)',
        role: 'COURSE_INSTRUCTOR',
        scopeLevel: 'COURSE',
        targetId: 'crs-ba601',
      },
    ];

    const insUser = db.prepare(
      `INSERT OR IGNORE INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const insRole = db.prepare(
      `INSERT OR IGNORE INTO user_roles (id, user_id, role_code, expires_at)
       SELECT ?, ?, ?, NULL
       WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = ? AND role_code = ?)`
    );

    for (const st of extraStaff) {
      insUser.run(st.id, st.email, st.nid, st.nameAr, st.nameEn, st.rankAr, st.rankEn);
      insRole.run(`role-${st.id}`, st.id, st.role, st.id, st.role);
      insertScopeIfMissing.run(
        `scope-${st.id}`,
        st.id,
        st.scopeLevel,
        st.targetId,
        st.id,
        st.scopeLevel,
        st.targetId
      );
    }

    // Deduplicate any (user_id, role_code) rows that may have arisen during role consolidation
    db.prepare(
      `DELETE FROM user_roles
       WHERE rowid NOT IN (
         SELECT MIN(rowid) FROM user_roles GROUP BY user_id, role_code
       )`
    ).run();

    if (db.prepare("SELECT id FROM courses WHERE id = 'crs-ce601'").get()) {
      db.prepare(
        "UPDATE courses SET instructor_user_id = 'usr-instructor-ce' WHERE id = 'crs-ce601' AND instructor_user_id IS NULL"
      ).run();
    }
    if (db.prepare("SELECT id FROM courses WHERE id = 'crs-ba601'").get()) {
      db.prepare(
        "UPDATE courses SET instructor_user_id = 'usr-instructor-ba' WHERE id = 'crs-ba601' AND instructor_user_id IS NULL"
      ).run();
    }

    // 4. Close multi-college & multi-department operational coverage gaps (Business College & CE/BA supervisors)
    const missingCollegeAndDeptStaff: Array<{
      id: string;
      email: string;
      nid: string;
      nameAr: string;
      nameEn: string;
      rankAr: string;
      rankEn: string;
      role: string;
      expiresAt: string | null;
      scopeLevel: string;
      targetId: string;
    }> = [
      {
        id: 'usr-registrar-bus',
        email: 'registrar.bus@alrifaq.edu.ly',
        nid: '119810600612',
        nameAr: 'م. سمية عموش',
        nameEn: 'Eng. Somaya Amoush',
        rankAr: 'رئيس قسم الدراسة والامتحانات — مسجل الدراسات العليا',
        rankEn: 'Head of Study & Examinations — Graduate Studies Registrar',
        role: 'GRAD_REGISTRAR',
        expiresAt: null,
        scopeLevel: 'COLLEGE',
        targetId: 'col-bus',
      },
      {
        id: 'usr-review-comm-bus',
        email: 'grade.review.bus@alrifaq.edu.ly',
        nid: '119720800812',
        nameAr: 'د. عمار جمعة القلالي',
        nameEn: 'Dr. Ammar Al-Qallali',
        rankAr: 'رئيس لجنة المراجعة الموضوعية — كلية الاقتصاد وإدارة الأعمال',
        rankEn: 'Chair of Grade Objective Review — Business & Economics',
        role: 'GRADE_REVIEW_COMMITTEE',
        expiresAt: '2027-06-30T23:59:59Z',
        scopeLevel: 'COLLEGE',
        targetId: 'col-bus',
      },
      {
        id: 'usr-supervisor-ce',
        email: 'supervisor.ce@alrifaq.edu.ly',
        nid: '119690900912',
        nameAr: 'أ.د. عبد الحميد السنوسي الشيباني',
        nameEn: 'Prof. Abdulhamid Al-Shaibani',
        rankAr: 'أستاذ دكتور — مشرف علمي (الهندسة المدنية)',
        rankEn: 'Professor — Academic Supervisor (Civil Eng.)',
        role: 'ACADEMIC_SUPERVISOR',
        expiresAt: null,
        scopeLevel: 'THESIS',
        targetId: 'ths-salem-grad',
      },
      {
        id: 'usr-supervisor-ba',
        email: 'supervisor.ba@alrifaq.edu.ly',
        nid: '119700900913',
        nameAr: 'أ.د. فوزية مفتاح الغرياني',
        nameEn: 'Prof. Fawzia Al-Gharyani',
        rankAr: 'أستاذ دكتور — مشرف علمي (إدارة الأعمال)',
        rankEn: 'Professor — Academic Supervisor (Business Admin.)',
        role: 'ACADEMIC_SUPERVISOR',
        expiresAt: null,
        scopeLevel: 'THESIS',
        targetId: 'ths-nadia-grad',
      },
    ];

    const insExtraRoleWithExpiry = db.prepare(
      `INSERT OR IGNORE INTO user_roles (id, user_id, role_code, expires_at)
       SELECT ?, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = ? AND role_code = ?)`
    );

    for (const st of missingCollegeAndDeptStaff) {
      insUser.run(st.id, st.email, st.nid, st.nameAr, st.nameEn, st.rankAr, st.rankEn);
      insExtraRoleWithExpiry.run(`role-${st.id}`, st.id, st.role, st.expiresAt, st.id, st.role);
      if (st.scopeLevel !== 'THESIS' || hasThesis.get(st.targetId)) {
        insertScopeIfMissing.run(
          `scope-${st.id}`,
          st.id,
          st.scopeLevel,
          st.targetId,
          st.id,
          st.scopeLevel,
          st.targetId
        );
      }
    }

    // Bind dedicated department supervisors cleanly (CE co-supervisor & BA primary supervisor)
    if (hasThesis.get('ths-salem-grad') && db.prepare("SELECT id FROM users WHERE id = 'usr-supervisor-ce'").get()) {
      const hasCeSup = db
        .prepare("SELECT id FROM supervisor_assignments WHERE thesis_id = 'ths-salem-grad' AND supervisor_user_id = 'usr-supervisor-ce'")
        .get();
      if (!hasCeSup) {
        db.prepare(
          `INSERT INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type)
           VALUES ('sup-salem-ce', 'ths-salem-grad', 'usr-supervisor-ce', 'CO_SUPERVISOR')`
        ).run();
      }
    }
    if (hasThesis.get('ths-nadia-grad') && db.prepare("SELECT id FROM users WHERE id = 'usr-supervisor-ba'").get()) {
      const baPrimary = db
        .prepare("SELECT id FROM supervisor_assignments WHERE thesis_id = 'ths-nadia-grad' AND role_type = 'PRIMARY'")
        .get() as { id: string } | undefined;
      if (baPrimary) {
        db.prepare(
          "UPDATE supervisor_assignments SET supervisor_user_id = 'usr-supervisor-ba' WHERE id = ?"
        ).run(baPrimary.id);
      } else {
        db.prepare(
          `INSERT INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type)
           VALUES ('sup-nadia-ba', 'ths-nadia-grad', 'usr-supervisor-ba', 'PRIMARY')`
        ).run();
      }
      db.prepare(
        "DELETE FROM user_scopes WHERE user_id = 'usr-supervisor' AND scope_level = 'THESIS' AND target_id = 'ths-nadia-grad'"
      ).run();
    }

    // 5. Clean defense_committee_members user_id bindings and eliminate Grad Director conflict on ths-omar
    if (db.prepare("SELECT id FROM defense_committee_members WHERE id = 'dcm-1'").get()) {
      db.prepare("UPDATE defense_committee_members SET user_id = 'usr-supervisor' WHERE id = 'dcm-1' AND user_id IS NULL").run();
    }
    if (db.prepare("SELECT id FROM defense_committee_members WHERE id = 'dcm-2'").get()) {
      db.prepare("UPDATE defense_committee_members SET user_id = 'usr-defense-active' WHERE id = 'dcm-2' AND user_id IS NULL").run();
    }
    const dcm3 = db
      .prepare("SELECT id, member_name_ar FROM defense_committee_members WHERE id = 'dcm-3'")
      .get() as { id: string; member_name_ar: string } | undefined;
    if (dcm3 && dcm3.member_name_ar.includes('نوري الصادق الشريف')) {
      db.prepare(
        `UPDATE defense_committee_members
         SET user_id = NULL,
             member_name_ar = 'أ.د. عبد الفتاح الصادق الدبار',
             member_name_en = 'Prof. Abdulfattah Al-Dabbar',
             affiliation_ar = 'جامعة الرفاق الأهلية (رئيس لجنة مستقل)',
             affiliation_en = 'Al-Rifaq Private University (Independent Chair)'
         WHERE id = 'dcm-3'`
      ).run();
    }

    // 6. Seed baseline Master's mid-term evaluations for defense-ready / graduated theses
    const backfillMidterm = db.prepare(
      `UPDATE theses
       SET midterm_eval_status = 'PASSED',
           midterm_eval_score = COALESCE(midterm_eval_score, ?),
           midterm_eval_date = COALESCE(midterm_eval_date, ?),
           midterm_eval_decree_ref = COALESCE(midterm_eval_decree_ref, ?),
           midterm_eval_remarks_ar = COALESCE(midterm_eval_remarks_ar, ?),
           midterm_eval_remarks_en = COALESCE(midterm_eval_remarks_en, ?),
           midterm_eval_by_user_id = COALESCE(midterm_eval_by_user_id, ?)
       WHERE id = ? AND midterm_eval_status = 'PENDING' AND midterm_eval_date IS NULL`
    );
    backfillMidterm.run(
      86,
      '2025-11-18',
      'ق-منتصف-501/2025-44',
      'اجتياز سيمينار تقييم منتصف المدة لرسالة الماجستير واعتماد الإطار المنهجي والتجريبي.',
      "Passed Master's mid-term evaluation seminar; methodology and experimental plan approved.",
      'usr-supervisor',
      'ths-mohammed'
    );
    backfillMidterm.run(
      84,
      '2025-05-14',
      'ق-منتصف-501/2025-19',
      'اجتياز تقييم منتصف المدة لرسالة الماجستير بنجاح واستيفاء مراجعة الأدبيات والأداة الميدانية.',
      "Passed Master's mid-term evaluation with approved literature synthesis and field instrument.",
      'usr-supervisor',
      'ths-omar'
    );
    backfillMidterm.run(
      91,
      '2022-01-12',
      'ق-منتصف-501/2022-08',
      'اجتياز تقييم منتصف المدة لرسالة الماجستير بتقدير ممتاز.',
      "Passed Master's mid-term evaluation with distinction.",
      'usr-supervisor',
      'ths-fatima'
    );
    backfillMidterm.run(
      88,
      '2024-06-10',
      'ق-منتصف-501/2024-31',
      'اجتياز تقييم منتصف المدة لرسالة الماجستير بنجاح.',
      "Passed Master's mid-term evaluation.",
      'usr-supervisor-ce',
      'ths-salem-grad'
    );
    backfillMidterm.run(
      85,
      '2024-06-15',
      'ق-منتصف-501/2024-35',
      'اجتياز تقييم منتصف المدة لرسالة الماجستير بنجاح.',
      "Passed Master's mid-term evaluation.",
      'usr-supervisor-ba',
      'ths-nadia-grad'
    );

    if (hasThesis.get('ths-omar')) {
      const omarReportsCnt = db
        .prepare("SELECT COUNT(*) as cnt FROM periodic_reports WHERE thesis_id = 'ths-omar'")
        .get() as { cnt: number };
      if (omarReportsCnt.cnt === 0) {
        db.prepare(
          `INSERT INTO periodic_reports (id, thesis_id, report_term, completion_pct, is_satisfactory, remarks_ar, remarks_en, submitted_at)
           VALUES ('prep-omar-1', 'ths-omar', 'ربيع 2026', 88, 1, 'تم استيفاء التحليل الإحصائي وصياغة المسودة النهائية للرسالة استعداداً للمناقشة.', 'Statistical analysis and final thesis draft completed satisfactorily for Viva defense.', '2026-06-18T11:00:00Z')`
        ).run();
      }
    }

    db.prepare(
      `INSERT INTO system_config (key, value, updated_at)
       VALUES ('governance_policy_version', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    ).run(GOVERNANCE_POLICY_VERSION);
  })();
}

export function seedDatabase(db: Database.Database): void {
  const ensureSampleVerifiedDocuments = () => {
    const fatimaExists = db.prepare("SELECT id FROM students WHERE id = 'stu-fatima'").get();
    const vpExists = db.prepare("SELECT id FROM users WHERE id = 'usr-vp'").get();
    if (!fatimaExists || !vpExists) return;

    db.prepare(`
      INSERT OR IGNORE INTO document_verifications (
        hash, serial_no, form_type, student_id, course_id,
        is_draft_watermark, decree_ref, snapshot_json, issued_by_user_id, issued_at
      ) VALUES (?, ?, ?, ?, NULL, 0, ?, ?, ?, ?)
    `).run(
      '8f3b2c4e1a9d7f06e5c4b3a2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2',
      'GRAD-2022-8F3B2C',
      'graduation_certificate',
      'stu-fatima',
      'ق-جامعة/2022-511',
      JSON.stringify({
        degreeTrack: 'HIGH_DIPLOMA_MASTERS',
        collegeNameAr: 'كلية الهندسة وتقنية المعلومات',
        collegeNameEn: 'College of Engineering & IT',
        departmentNameAr: 'قسم علوم الحاسوب',
        departmentNameEn: 'Department of Computer Science',
        cumulativeGpa: 89,
        gpaMasked: false,
        appreciationAr: 'ممتاز',
        appreciationEn: 'Excellent',
        earnedCredits: 24,
        requiredCredits: 24,
        studentState: 'GRADUATED',
        thesisTitleAr: 'تحسين خوارزميات معالجة النصوص العربية اللهجية الليبية باستخدام المحولات اللغوية',
        thesisTitleEn: 'Optimizing Libyan Dialectal Arabic NLP Pipelines via Transformer Architectures',
        defenseVerdict: 'APPROVED_AS_IS',
      }),
      'usr-vp',
      '2022-10-05T11:30:00Z'
    );
    db.prepare(`
      INSERT OR IGNORE INTO document_verifications (
        hash, serial_no, form_type, student_id, course_id,
        is_draft_watermark, decree_ref, snapshot_json, issued_by_user_id, issued_at
      ) VALUES (?, ?, ?, ?, NULL, 0, ?, ?, ?, ?)
    `).run(
      '3c9e1d7b5a2f8041c6e2a9d4b8f10357c2e4a6d8f0b1c3e5a7d9f1b3d5e7a9c1',
      'TRN-2022-3C9E1D',
      'official_transcript',
      'stu-fatima',
      'ق-501/2021-034',
      JSON.stringify({
        degreeTrack: 'HIGH_DIPLOMA_MASTERS',
        collegeNameAr: 'كلية الهندسة وتقنية المعلومات',
        collegeNameEn: 'College of Engineering & IT',
        departmentNameAr: 'قسم علوم الحاسوب',
        departmentNameEn: 'Department of Computer Science',
        cumulativeGpa: 89,
        gpaMasked: false,
        appreciationAr: 'ممتاز',
        appreciationEn: 'Excellent',
        earnedCredits: 24,
        requiredCredits: 24,
        studentState: 'GRADUATED',
      }),
      'usr-registrar',
      '2022-10-05T11:35:00Z'
    );

    const cs601Exists = db.prepare("SELECT id FROM courses WHERE id = 'crs-cs601'").get();
    if (cs601Exists) {
      db.prepare(`
        INSERT OR IGNORE INTO document_verifications (
          hash, serial_no, form_type, student_id, course_id,
          is_draft_watermark, decree_ref, snapshot_json, issued_by_user_id, issued_at
        ) VALUES (?, ?, 'course_results_roster', NULL, 'crs-cs601', 0, ?, ?, ?, ?)
      `).run(
        '4a9e12d8c7b605f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a098',
        'CRS-2025-4A9E12',
        'ق-كلية/2025-118',
        JSON.stringify({
          collegeNameAr: 'كلية الهندسة وتقنية المعلومات',
          collegeNameEn: 'College of Engineering & IT',
          departmentNameAr: 'قسم علوم الحاسوب',
          departmentNameEn: 'Department of Computer Science',
          termCode: 'خريف 2025',
          totalStudents: 4,
          passedCount: 4,
        }),
        'usr-registrar',
        '2026-01-18T10:15:00Z'
      );
    }

    const tareqRow = db
      .prepare("SELECT id, registration_no FROM students WHERE id = 'stu-tareq'")
      .get() as { id: string; registration_no: string } | undefined;
    const fatimaRow = db
      .prepare("SELECT id, registration_no FROM students WHERE id = 'stu-fatima'")
      .get() as { id: string; registration_no: string } | undefined;
    if (tareqRow && fatimaRow) {
      db.prepare(`
        INSERT OR IGNORE INTO document_verifications (
          hash, serial_no, form_type, student_id, course_id,
          is_draft_watermark, decree_ref, snapshot_json, issued_by_user_id, issued_at
        ) VALUES (?, ?, 'batch_student_profiles', NULL, NULL, 0, ?, ?, ?, ?)
      `).run(
        '7c2f84a1b9e6d035c4a8f2e1d9b70635a2c4e6f8b0d1a3c5e7f9b1d3a5c7e901',
        'BAT-2026-7C2F84',
        'BAT-2026-7C2F84',
        JSON.stringify({
          batchKind: 'student_profiles',
          studentCount: 2,
          studentIds: [fatimaRow.id, tareqRow.id],
          registrationNos: [fatimaRow.registration_no, tareqRow.registration_no],
          departmentIds: ['dept-cs', 'dept-cs'],
          collegeIds: ['col-eng', 'col-eng'],
          collegeNameAr: 'كلية الهندسة وتقنية المعلومات',
          collegeNameEn: 'College of Engineering & IT',
          departmentNameAr: 'قسم علوم الحاسوب',
          departmentNameEn: 'Department of Computer Science',
        }),
        'usr-registrar',
        '2026-03-04T09:20:00Z'
      );
    }
  };

  const ensureDualFacultyAndThesesSeeded = () => {
    db.transaction(() => {
      // 1. Dual-role Professor (Course Instructor + Academic Supervisor for M.Sc. & Ph.D.)
      db.prepare(
        `INSERT OR IGNORE INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'usr-prof-dual',
        'prof.dual.cs@alrifaq.edu.ly',
        '119710889900',
        'أ.د. عبد الباسط فتحي المقطوف',
        'Prof. Abdulbasit Fathi Al-Maqtouf',
        'أستاذ دكتور — أستاذ مقرر ومشرف ماجستير ودكتوراه',
        'Professor — Course Instructor & M.Sc./Ph.D. Supervisor'
      );

      db.prepare(
        `INSERT OR IGNORE INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, NULL)`
      ).run('role-prof-dual-inst', 'usr-prof-dual', 'COURSE_INSTRUCTOR');
      db.prepare(
        `INSERT OR IGNORE INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, NULL)`
      ).run('role-prof-dual-sup', 'usr-prof-dual', 'ACADEMIC_SUPERVISOR');

      // 2. Graduate Course taught by the dual-role professor
      db.prepare(
        `INSERT OR IGNORE INTO courses (id, department_id, code, title_ar, title_en, credits, is_remedial, instructor_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'crs-cs701',
        'dept-cs',
        'CS701',
        'النماذج اللغوية الكبيرة والأنظمة الذكية الموزعة',
        'Large Language Models & Distributed Intelligent Systems',
        3,
        0,
        'usr-prof-dual'
      );

      db.prepare(
        `INSERT OR IGNORE INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)`
      ).run('scope-prof-dual-crs701', 'usr-prof-dual', 'COURSE', 'crs-cs701');

      // 3. Master's Researcher supervised by usr-prof-dual
      db.prepare(
        `INSERT OR IGNORE INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'usr-stu-nizar',
        'nizar.majbri@alrifaq.edu.ly',
        '119950887711',
        'نزار محمود المجبري',
        'Nizar Mahmoud Al-Majbri',
        'طالب دراسات عليا — ماجستير',
        'Graduate Student — M.Sc.'
      );
      db.prepare(
        `INSERT OR IGNORE INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, NULL)`
      ).run('role-usr-stu-nizar', 'usr-stu-nizar', 'GRADUATE_STUDENT');
      db.prepare(
        `INSERT OR IGNORE INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)`
      ).run('scope-usr-stu-nizar', 'usr-stu-nizar', 'DEPARTMENT', 'dept-cs');

      db.prepare(
        `INSERT OR IGNORE INTO students (
          id, registration_no, user_id, program_id, current_state,
          cumulative_gpa, earned_credits, retaken_credits_used,
          academic_warnings_count, used_suspension_terms, consecutive_interrupted,
          comprehensive_exam_passed, financial_hold, enrolled_term
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'stu-nizar',
        '2024-CS-M007',
        'usr-stu-nizar',
        'prog-msc-cs',
        'ACTIVE_RESEARCH',
        83.5,
        24,
        0,
        0,
        0,
        0,
        0,
        0,
        'ربيع 2024'
      );

      // 4. PhD Candidate supervised by usr-prof-dual
      db.prepare(
        `INSERT OR IGNORE INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'usr-stu-laila',
        'laila.benali@alrifaq.edu.ly',
        '219900776622',
        'ليلى علي بن علي',
        'Laila Ali Benali',
        'طالبة دراسات عليا',
        'Graduate Student'
      );
      db.prepare(
        `INSERT OR IGNORE INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, NULL)`
      ).run('role-usr-stu-laila', 'usr-stu-laila', 'GRADUATE_STUDENT');
      db.prepare(
        `INSERT OR IGNORE INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)`
      ).run('scope-usr-stu-laila', 'usr-stu-laila', 'DEPARTMENT', 'dept-cs');

      db.prepare(
        `INSERT OR IGNORE INTO students (
          id, registration_no, user_id, program_id, current_state,
          cumulative_gpa, earned_credits, retaken_credits_used,
          academic_warnings_count, used_suspension_terms, consecutive_interrupted,
          comprehensive_exam_passed, financial_hold, enrolled_term
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'stu-laila',
        '2023-EPM-M008',
        'usr-stu-laila',
        'prog-msc-cs',
        'ACTIVE_RESEARCH',
        88.5,
        24,
        0,
        0,
        0,
        0,
        1,
        0,
        'خريف 2023'
      );

      // 5. Course enrollments in CS701 (and CS603 for PhD student)
      db.prepare(
        `INSERT OR IGNORE INTO course_enrollments (
          id, student_id, course_id, term_code, attempt_number,
          is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run('enr-n-1', 'stu-nizar', 'crs-cs701', 'ربيع 2025', 1, 0, 3.0, 0, 0);
      db.prepare(
        `INSERT OR IGNORE INTO grades (
          id, enrollment_id, midterm_score, research_activity, final_exam_score,
          total_score, grade_label_ar, grade_label_en, is_passed, status, locked_at, decree_ref
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'grd-n-1',
        'enr-n-1',
        17,
        17,
        51,
        85,
        'ممتاز',
        'Excellent',
        1,
        'LOCKED_BY_COLLEGE',
        '2025-07-15T10:00:00Z',
        'ق-501/2025-184'
      );

      db.prepare(
        `INSERT OR IGNORE INTO course_enrollments (
          id, student_id, course_id, term_code, attempt_number,
          is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run('enr-l-1', 'stu-laila', 'crs-cs701', 'ربيع 2024', 1, 0, 2.0, 0, 0);
      db.prepare(
        `INSERT OR IGNORE INTO grades (
          id, enrollment_id, midterm_score, research_activity, final_exam_score,
          total_score, grade_label_ar, grade_label_en, is_passed, status, locked_at, decree_ref
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'grd-l-1',
        'enr-l-1',
        18,
        18,
        53,
        89,
        'ممتاز',
        'Excellent',
        1,
        'LOCKED_BY_COLLEGE',
        '2024-08-14T09:00:00Z',
        'ق-501/2024-210'
      );

      db.prepare(
        `INSERT OR IGNORE INTO course_enrollments (
          id, student_id, course_id, term_code, attempt_number,
          is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run('enr-l-2', 'stu-laila', 'crs-cs603', 'خريف 2024', 1, 0, 2.5, 0, 0);
      db.prepare(
        `INSERT OR IGNORE INTO grades (
          id, enrollment_id, midterm_score, research_activity, final_exam_score,
          total_score, grade_label_ar, grade_label_en, is_passed, status, locked_at, decree_ref
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'grd-l-2',
        'enr-l-2',
        17,
        18,
        53,
        88,
        'ممتاز',
        'Excellent',
        1,
        'LOCKED_BY_COLLEGE',
        '2025-02-12T09:00:00Z',
        'ق-501/2025-041'
      );

      // 6. Both Theses (Master's + PhD) + Supervisor Assignments + Scopes + Periodic Reports
      db.prepare(
        `INSERT OR IGNORE INTO theses (id, student_id, title_ar, title_en, proposal_approved_at, plagiarism_pct, is_ready_for_defense, defense_date, verdict, decree_ref)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'ths-nizar',
        'stu-nizar',
        'تحسين موثوقية شبكات الاستشعار اللاسلكية في الحقول النفطية الليبية باستخدام التعلم الموحد',
        'Enhancing Reliability of Wireless Sensor Networks in Libyan Oilfields via Federated Learning',
        '2025-11-10T10:00:00Z',
        13.5,
        0,
        null,
        null,
        'ق-مجلس-كلية/2025-142'
      );

      db.prepare(
        `INSERT OR IGNORE INTO theses (id, student_id, title_ar, title_en, proposal_approved_at, plagiarism_pct, is_ready_for_defense, defense_date, verdict, decree_ref)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'ths-laila',
        'stu-laila',
        'نماذج هجينة للاستدلال المعرفي متعدد الوسائط في التشخيص الطبي بالعربية',
        'Hybrid Multimodal Cognitive Reasoning Models for Arabic Clinical Diagnostics',
        '2025-09-22T10:00:00Z',
        9.8,
        1,
        null,
        null,
        'ق-جامعة/2025-218'
      );

      db.prepare(
        `INSERT OR IGNORE INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type) VALUES (?, ?, ?, ?)`
      ).run('sup-nizar', 'ths-nizar', 'usr-prof-dual', 'PRIMARY');
      db.prepare(
        `INSERT OR IGNORE INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type) VALUES (?, ?, ?, ?)`
      ).run('sup-laila', 'ths-laila', 'usr-prof-dual', 'PRIMARY');

      db.prepare(
        `INSERT OR IGNORE INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)`
      ).run('scope-prof-dual-ths-nizar', 'usr-prof-dual', 'THESIS', 'ths-nizar');
      db.prepare(
        `INSERT OR IGNORE INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)`
      ).run('scope-prof-dual-ths-laila', 'usr-prof-dual', 'THESIS', 'ths-laila');

      db.prepare(
        `INSERT OR IGNORE INTO periodic_reports (id, thesis_id, report_term, completion_pct, is_satisfactory, remarks_ar, remarks_en, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'prep-nizar-1',
        'ths-nizar',
        'ربيع 2026',
        68,
        1,
        'تقدم جيد في محاكاة خوارزميات التعلم الموحد واستكمال فحص البيئة التشغيلية.',
        'Good progress on federated learning simulations and field telemetry validation.',
        '2026-04-20T10:00:00Z'
      );
      db.prepare(
        `INSERT OR IGNORE INTO periodic_reports (id, thesis_id, report_term, completion_pct, is_satisfactory, remarks_ar, remarks_en, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'prep-laila-1',
        'ths-laila',
        'ربيع 2026',
        82,
        1,
        'استيفاء التجارب المعملية لأطروحة الدكتوراه ونشر ورقتين محكمتين مع نسبة استلال 9.8%.',
        'Doctoral experimental benchmarks completed with two peer-reviewed papers and 9.8% similarity index.',
        '2026-05-12T11:15:00Z'
      );

      db.prepare(
        `INSERT OR IGNORE INTO student_state_transitions (id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'trn-laila-1',
        'stu-laila',
        'COMPREHENSIVE_EXAM_PENDING',
        'THESIS_PROPOSAL_PENDING',
        'PASS_COMPREHENSIVE_EXAM',
        'ق-501/2025-180',
        'اجتياز الامتحان الشامل للدكتوراه بتقدير ممتاز وإقرار التسجيل البحثي.',
        'usr-dean-eng',
        'COLLEGE_DEAN_GRAD_CHAIR',
        '2025-05-20T10:00:00Z'
      );
      db.prepare(
        `INSERT OR IGNORE INTO student_state_transitions (id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'trn-laila-2',
        'stu-laila',
        'THESIS_PROPOSAL_PENDING',
        'ACTIVE_RESEARCH',
        'REGISTER_THESIS_AND_SUPERVISOR',
        'ق-جامعة/2025-218',
        'اعتماد مقترح أطروحة الدكتوراه وتكليف أ.د. عبد الباسط المقطوف مشرفاً رئيسياً.',
        'usr-dean-eng',
        'COLLEGE_DEAN_GRAD_CHAIR',
        '2025-09-22T10:00:00Z'
      );
    })();
  };

  const existingUniv = db
    .prepare('SELECT id FROM universities WHERE id = ?')
    .get('univ-alrifaq');
  if (existingUniv) {
    ensureSampleVerifiedDocuments();
    ensureDualFacultyAndThesesSeeded();
    return;
  }

  const runSeed = db.transaction(() => {
    // 1. University, Colleges, Departments, Programs
    db.prepare(
      'INSERT INTO universities (id, name_ar, name_en, ministry_code) VALUES (?, ?, ?, ?)'
    ).run(
      'univ-alrifaq',
      'جامعة الرفاق الأهلية — طرابلس، ليبيا',
      'Al-Rifaq Libyan Private University — Tripoli',
      'LY-MOHE-PRV-014'
    );

    const insertCollege = db.prepare(
      'INSERT INTO colleges (id, university_id, name_ar, name_en, code) VALUES (?, ?, ?, ?, ?)'
    );
    insertCollege.run(
      'col-eng',
      'univ-alrifaq',
      'كلية الهندسة وتقنية المعلومات',
      'College of Engineering & IT',
      'ENG-IT'
    );
    insertCollege.run(
      'col-bus',
      'univ-alrifaq',
      'كلية العلوم الإدارية والمالية',
      'College of Administrative & Financial Sciences',
      'ADM-FIN'
    );

    const insertDept = db.prepare(
      'INSERT INTO departments (id, college_id, name_ar, name_en, code) VALUES (?, ?, ?, ?, ?)'
    );
    insertDept.run(
      'dept-cs',
      'col-eng',
      'قسم إدارة المشاريع الهندسية',
      'Dept. of Engineering Project Management',
      'EPM'
    );
    insertDept.run(
      'dept-ba',
      'col-bus',
      'قسم المحاسبة',
      'Dept. of Accounting',
      'ACC'
    );

    const insertProg = db.prepare(`
      INSERT INTO academic_programs (
        id, department_id, code, name_ar, name_en, degree_track,
        required_credits, min_course_pass_grade, min_graduation_gpa,
        min_duration_months, max_duration_months, max_extension_months,
        max_suspension_terms, max_retake_credits_cap
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertProg.run(
      'prog-msc-cs',
      'dept-cs',
      'MSC-EPM-501',
      'ماجستير إدارة المشاريع الهندسية',
      'M.Sc. in Engineering Project Management',
      'HIGH_DIPLOMA_MASTERS',
      30,
      65.0,
      70.0,
      18,
      36,
      12,
      2,
      9
    );
    insertProg.run(
      'prog-mba',
      'dept-ba',
      'MSC-ACC-501',
      'ماجستير المحاسبة',
      'M.Sc. in Accounting',
      'HIGH_DIPLOMA_MASTERS',
      30,
      65.0,
      70.0,
      18,
      36,
      12,
      2,
      9
    );

    // 2. All 13 RBAC Role Users + Expired Defense Committee User + Sample Students
    const insertUser = db.prepare(`
      INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const insertRole = db.prepare(
      'INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, ?)'
    );
    const insertScope = db.prepare(
      'INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)'
    );

    const staffAccounts: Array<{
      id: string;
      email: string;
      nid: string;
      nameAr: string;
      nameEn: string;
      rankAr: string;
      rankEn: string;
      role: string;
      expiresAt: string | null;
      scopeLevel: string;
      targetId: string;
    }> = [
      {
        id: 'usr-sysadmin',
        email: 'sysadmin@alrifaq.edu.ly',
        nid: '119800100101',
        nameAr: 'م. خالد المبروك الزائدي',
        nameEn: 'Eng. Khalid Al-Zaidi',
        rankAr: 'مدير النظم والتقنية',
        rankEn: 'IT Director',
        role: 'SYSTEM_ADMIN',
        expiresAt: null,
        scopeLevel: 'UNIVERSITY',
        targetId: 'univ-alrifaq',
      },
      {
        id: 'usr-vp',
        email: 'vp.academic@alrifaq.edu.ly',
        nid: '119680200202',
        nameAr: 'أ.د. عبد الله محمد الغرياني',
        nameEn: 'Prof. Abdullah Al-Gharyani',
        rankAr: 'أستاذ دكتور — وكيل الجامعة للشؤون العلمية',
        rankEn: 'Professor — VP Academic Affairs',
        role: 'UNIVERSITY_VP_ACADEMIC',
        expiresAt: null,
        scopeLevel: 'UNIVERSITY',
        targetId: 'univ-alrifaq',
      },
      {
        id: 'usr-graddir',
        email: 'grad.director@alrifaq.edu.ly',
        nid: '119720300303',
        nameAr: 'د. عبدالحميد عمار منصور',
        nameEn: 'Dr. Abdulhamid Ammar Mansour',
        rankAr: 'أستاذ مشارك — مدير إدارة الدراسات العليا',
        rankEn: 'Assoc. Prof. — Director of Graduate Studies',
        role: 'UNIVERSITY_GRAD_DIRECTOR',
        expiresAt: null,
        scopeLevel: 'UNIVERSITY',
        targetId: 'univ-alrifaq',
      },
      {
        id: 'usr-dean-eng',
        email: 'dean.eng@alrifaq.edu.ly',
        nid: '119700400404',
        nameAr: 'د. فتحي عاشور المقرحي',
        nameEn: 'Dr. Fathi Al-Magrahi',
        rankAr: 'أستاذ مشارك — عميد كلية الهندسة وتقنية المعلومات',
        rankEn: 'Assoc. Prof. — Dean of Engineering & IT',
        role: 'COLLEGE_DEAN_GRAD_CHAIR',
        expiresAt: null,
        scopeLevel: 'COLLEGE',
        targetId: 'col-eng',
      },
      {
        id: 'usr-dept-head-cs',
        email: 'head.cs@alrifaq.edu.ly',
        nid: '119730500501',
        nameAr: 'د. عبدالحميد عمار النائض',
        nameEn: 'Dr. Abdulhamid Ammar Al-Naed',
        rankAr: 'أستاذ مشارك — رئيس قسم إدارة المشاريع الهندسية',
        rankEn: 'Assoc. Prof. — Head of Engineering Project Management Dept.',
        role: 'HEAD_OF_DEPARTMENT',
        expiresAt: null,
        scopeLevel: 'DEPARTMENT',
        targetId: 'dept-cs',
      },
      {
        id: 'usr-registrar',
        email: 'registrar.eng@alrifaq.edu.ly',
        nid: '119830600606',
        nameAr: 'م. سمية عموش',
        nameEn: 'Eng. Somaya Amoush',
        rankAr: 'رئيس قسم الدراسة والامتحانات — مسجل الدراسات العليا',
        rankEn: 'Head of Study & Examinations — Graduate Studies Registrar',
        role: 'GRAD_REGISTRAR',
        expiresAt: null,
        scopeLevel: 'COLLEGE',
        targetId: 'col-eng',
      },
      {
        id: 'usr-instructor-cs',
        email: 'instructor.cs601@alrifaq.edu.ly',
        nid: '119760700707',
        nameAr: 'د. مصطفى خليفة القذافي',
        nameEn: 'Dr. Mustafa Khalifa',
        rankAr: 'أستاذ مشارك — أستاذ مقرر CS601 و CS602',
        rankEn: 'Assoc. Prof. — Instructor (CS601, CS602)',
        role: 'COURSE_INSTRUCTOR',
        expiresAt: null,
        scopeLevel: 'COURSE',
        targetId: 'crs-cs601',
      },
      {
        id: 'usr-review-comm',
        email: 'grade.review@alrifaq.edu.ly',
        nid: '119740800808',
        nameAr: 'د. سالمة الطاهر بن عامر',
        nameEn: 'Dr. Salma Ben Amer',
        rankAr: 'رئيس لجنة المراجعة الموضوعية للدرجات',
        rankEn: 'Chair, Objective Grade Review Committee',
        role: 'GRADE_REVIEW_COMMITTEE',
        expiresAt: '2027-06-30T23:59:59Z',
        scopeLevel: 'COLLEGE',
        targetId: 'col-eng',
      },
      {
        id: 'usr-supervisor',
        email: 'supervisor.cs@alrifaq.edu.ly',
        nid: '119690900909',
        nameAr: 'أ.د. المختار عمر الهوني',
        nameEn: 'Prof. Al-Mukhtar Al-Houni',
        rankAr: 'أستاذ دكتور — مشرف علمي',
        rankEn: 'Professor — Thesis Supervisor',
        role: 'ACADEMIC_SUPERVISOR',
        expiresAt: null,
        scopeLevel: 'THESIS',
        targetId: 'ths-mohammed',
      },
      {
        id: 'usr-defense-active',
        email: 'defense.active@alrifaq.edu.ly',
        nid: '119651001010',
        nameAr: 'أ.د. الصديق مفتاح البرعصي',
        nameEn: 'Prof. Al-Siddiq Al-Barassi',
        rankAr: 'ممتحن خارجي — لجنة المناقشة والحكم',
        rankEn: 'External Examiner — Defense Committee',
        role: 'DEFENSE_COMMITTEE',
        expiresAt: '2027-12-31T23:59:59Z',
        scopeLevel: 'THESIS',
        targetId: 'ths-omar',
      },
      {
        id: 'usr-defense-expired',
        email: 'defense.expired@alrifaq.edu.ly',
        nid: '119641001099',
        nameAr: 'د. يوسف ميلاد العزابي (عضوية منتهية)',
        nameEn: 'Dr. Yousef Al-Azabi (Expired Committee)',
        rankAr: 'عضو لجنة مناقشة مؤقتة (منتهي الصلاحية)',
        rankEn: 'Temporary Defense Member (Expired)',
        role: 'DEFENSE_COMMITTEE',
        expiresAt: '2025-01-15T00:00:00Z',
        scopeLevel: 'THESIS',
        targetId: 'ths-mohammed',
      },
      {
        id: 'usr-dean-bus',
        email: 'dean.bus@alrifaq.edu.ly',
        nid: '119710400412',
        nameAr: 'د. سالمة فرج الترهوني',
        nameEn: 'Dr. Salma Al-Tarhouni',
        rankAr: 'أستاذ مشارك — عميد كلية العلوم الإدارية والمالية',
        rankEn: 'Assoc. Prof. — Dean of Administrative & Financial Sciences',
        role: 'COLLEGE_DEAN_GRAD_CHAIR',
        expiresAt: null,
        scopeLevel: 'COLLEGE',
        targetId: 'col-bus',
      },
      {
        id: 'usr-coord-ce',
        email: 'coord.ce@alrifaq.edu.ly',
        nid: '119770500512',
        nameAr: 'د. عمر محمد الجبالي',
        nameEn: 'Dr. Omar Al-Jibali',
        rankAr: 'أستاذ مساعد — منسق قسم إدارة المشاريع الهندسية',
        rankEn: 'Asst. Prof. — Coordinator, Engineering Project Management Dept.',
        role: 'HEAD_OF_DEPARTMENT',
        expiresAt: null,
        scopeLevel: 'DEPARTMENT',
        targetId: 'dept-cs',
      },
      {
        id: 'usr-coord-ba',
        email: 'coord.ba@alrifaq.edu.ly',
        nid: '119750500513',
        nameAr: 'د. الطاهر احمد عمر',
        nameEn: 'Dr. Al-Taher Ahmed Omar',
        rankAr: 'أستاذ مشارك — رئيس قسم المحاسبة',
        rankEn: 'Assoc. Prof. — Head of Accounting Dept.',
        role: 'HEAD_OF_DEPARTMENT',
        expiresAt: null,
        scopeLevel: 'DEPARTMENT',
        targetId: 'dept-ba',
      },
      {
        id: 'usr-instructor-ce',
        email: 'instructor.ce601@alrifaq.edu.ly',
        nid: '119730700712',
        nameAr: 'د. عبد السلام رجب الزواوي',
        nameEn: 'Dr. Abdulsalam Al-Zawawi',
        rankAr: 'أستاذ مشارك — أستاذ مقرر CE601',
        rankEn: 'Assoc. Prof. — Instructor (CE601)',
        role: 'COURSE_INSTRUCTOR',
        expiresAt: null,
        scopeLevel: 'COURSE',
        targetId: 'crs-ce601',
      },
      {
        id: 'usr-instructor-ba',
        email: 'instructor.ba601@alrifaq.edu.ly',
        nid: '119760700713',
        nameAr: 'د. خديجة علي المبروك',
        nameEn: 'Dr. Khadija Al-Mabrouk',
        rankAr: 'أستاذ مساعد — أستاذ مقرر BA601',
        rankEn: 'Asst. Prof. — Instructor (BA601)',
        role: 'COURSE_INSTRUCTOR',
        expiresAt: null,
        scopeLevel: 'COURSE',
        targetId: 'crs-ba601',
      },
      {
        id: 'usr-finance',
        email: 'finance@alrifaq.edu.ly',
        nid: '119851101111',
        nameAr: 'أ. عائشة بلقاسم الككلي',
        nameEn: 'Ms. Aisha Al-Kikli',
        rankAr: 'المراقب المالي — إدارة الشؤون المالية',
        rankEn: 'University Finance Officer',
        role: 'FINANCE_OFFICER',
        expiresAt: null,
        scopeLevel: 'UNIVERSITY',
        targetId: 'univ-alrifaq',
      },
      {
        id: 'usr-qa',
        email: 'qa.officer@alrifaq.edu.ly',
        nid: '119791301313',
        nameAr: 'د. انتصار الهادي المبروك',
        nameEn: 'Dr. Intisar Al-Mabrouk',
        rankAr: 'مراقب الجودة والاعتماد الأكاديمي (قراءة فقط)',
        rankEn: 'Quality Assurance Officer (Read-Only)',
        role: 'QUALITY_ASSURANCE_OFFICER',
        expiresAt: null,
        scopeLevel: 'UNIVERSITY',
        targetId: 'univ-alrifaq',
      },
    ];

    for (const acc of staffAccounts) {
      insertUser.run(
        acc.id,
        acc.email,
        acc.nid,
        acc.nameAr,
        acc.nameEn,
        acc.rankAr,
        acc.rankEn
      );
      insertRole.run(`role-${acc.id}`, acc.id, acc.role, acc.expiresAt);
      insertScope.run(`scope-${acc.id}`, acc.id, acc.scopeLevel, acc.targetId);
    }

    // Give instructor scope on crs-cs602, crs-cs603 & crs-cs500, and thesis scopes for supervisor/defense
    insertScope.run('scope-inst-cs602', 'usr-instructor-cs', 'COURSE', 'crs-cs602');
    insertScope.run('scope-inst-cs603', 'usr-instructor-cs', 'COURSE', 'crs-cs603');
    insertScope.run('scope-inst-cs500', 'usr-instructor-cs', 'COURSE', 'crs-cs500');
    insertScope.run('scope-sup-ths-omar', 'usr-supervisor', 'THESIS', 'ths-omar');
    insertScope.run('scope-sup-ths-fatima', 'usr-supervisor', 'THESIS', 'ths-fatima');
    insertScope.run('scope-def-act-ths-laila', 'usr-defense-active', 'THESIS', 'ths-laila');

    // 3. Graduate Student Accounts + Student Records
    const studentProfiles = [
      {
        userId: 'usr-stu-tareq',
        studentId: 'stu-tareq',
        regNo: '2024-CS-M001',
        email: 'tareq.senussi@alrifaq.edu.ly',
        nid: '119960101122',
        nameAr: 'طارق مفتاح السنوسي',
        nameEn: 'Tareq Muftah Al-Senussi',
        programId: 'prog-msc-cs',
        state: 'ACTIVE_COURSEWORK',
        gpa: 74.0,
        earnedCredits: 9,
        retakenUsed: 0,
        warnings: 0,
        suspTerms: 0,
        interrupted: 0,
        compPassed: 0,
        financialHold: 0,
        term: 'خريف 2025',
      },
      {
        userId: 'usr-stu-salma',
        studentId: 'stu-salma',
        regNo: '2023-AI-D002',
        email: 'salma.fitori@alrifaq.edu.ly',
        nid: '119930202233',
        nameAr: 'سالمة عبد السلام الفيتوري',
        nameEn: 'Salma Abdulsalam Al-Fitori',
        programId: 'prog-msc-cs',
        state: 'ACTIVE_COURSEWORK',
        gpa: 84.5,
        earnedCredits: 18,
        retakenUsed: 0,
        warnings: 0,
        suspTerms: 0,
        interrupted: 0,
        compPassed: 0,
        financialHold: 0,
        term: 'ربيع 2024',
      },
      {
        userId: 'usr-stu-mohammed',
        studentId: 'stu-mohammed',
        regNo: '2022-CS-M003',
        email: 'mohammed.warfali@alrifaq.edu.ly',
        nid: '119940303344',
        nameAr: 'محمد علي الورفلي',
        nameEn: 'Mohammed Ali Al-Warfali',
        programId: 'prog-msc-cs',
        state: 'ACTIVE_RESEARCH',
        gpa: 82.0,
        earnedCredits: 24,
        retakenUsed: 3,
        warnings: 1,
        suspTerms: 0,
        interrupted: 0,
        compPassed: 0,
        financialHold: 0,
        term: 'خريف 2023',
      },
      {
        userId: 'usr-stu-amina',
        studentId: 'stu-amina',
        regNo: '2024-CE-M004',
        email: 'amina.misrati@alrifaq.edu.ly',
        nid: '219970404455',
        nameAr: 'آمنة إبراهيم المصراتي',
        nameEn: 'Amina Ibrahim Al-Misrati',
        programId: 'prog-msc-cs',
        state: 'ACTIVE_COURSEWORK',
        gpa: 77.5,
        earnedCredits: 6,
        retakenUsed: 0,
        warnings: 0,
        suspTerms: 0,
        interrupted: 0,
        compPassed: 0,
        financialHold: 1,
        term: 'ربيع 2025',
      },
      {
        userId: 'usr-stu-omar',
        studentId: 'stu-omar',
        regNo: '2021-BA-M005',
        email: 'omar.zintani@alrifaq.edu.ly',
        nid: '119910505566',
        nameAr: 'عمر الصادق الزنتاني',
        nameEn: 'Omar Al-Sadiq Al-Zintani',
        programId: 'prog-mba',
        state: 'DEFENSE_SCHEDULED',
        gpa: 86.25,
        earnedCredits: 30,
        retakenUsed: 0,
        warnings: 0,
        suspTerms: 1,
        interrupted: 0,
        compPassed: 0,
        financialHold: 0,
        term: 'خريف 2022',
      },
      {
        userId: 'usr-stu-fatima',
        studentId: 'stu-fatima',
        regNo: '2020-CS-M006',
        email: 'fatima.tarhouni@alrifaq.edu.ly',
        nid: '219920606677',
        nameAr: 'فاطمة الزهراء الترهوني',
        nameEn: 'Fatima Al-Zahra Al-Tarhouni',
        programId: 'prog-msc-cs',
        state: 'GRADUATED',
        gpa: 89.0,
        earnedCredits: 24,
        retakenUsed: 0,
        warnings: 0,
        suspTerms: 0,
        interrupted: 0,
        compPassed: 0,
        financialHold: 0,
        term: 'خريف 2020',
      },
    ];

    const insertStudent = db.prepare(`
      INSERT INTO students (
        id, registration_no, user_id, program_id, current_state,
        cumulative_gpa, earned_credits, retaken_credits_used,
        academic_warnings_count, used_suspension_terms, consecutive_interrupted,
        comprehensive_exam_passed, financial_hold, enrolled_term
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const s of studentProfiles) {
      insertUser.run(
        s.userId,
        s.email,
        s.nid,
        s.nameAr,
        s.nameEn,
        'طالب دراسات عليا',
        'Graduate Student'
      );
      insertRole.run(`role-${s.userId}`, s.userId, 'GRADUATE_STUDENT', null);
      insertScope.run(
        `scope-${s.userId}`,
        s.userId,
        'DEPARTMENT',
        s.programId === 'prog-mba' ? 'dept-ba' : 'dept-cs'
      );
      insertStudent.run(
        s.studentId,
        s.regNo,
        s.userId,
        s.programId,
        s.state,
        s.gpa,
        s.earnedCredits,
        s.retakenUsed,
        s.warnings,
        s.suspTerms,
        s.interrupted,
        s.compPassed,
        s.financialHold,
        s.term
      );
    }

    // 4. Courses (Remedial + Core across CS, CE, BA)
    const insertCourse = db.prepare(`
      INSERT INTO courses (id, department_id, code, title_ar, title_en, credits, is_remedial, instructor_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertCourse.run(
      'crs-cs500',
      'dept-cs',
      'CS500',
      'أساسيات الخوارزميات المتقدمة (استدراكي)',
      'Foundations of Advanced Algorithms (Remedial)',
      3,
      1,
      'usr-instructor-cs'
    );
    insertCourse.run(
      'crs-cs601',
      'dept-cs',
      'CS601',
      'مناهج البحث العلمي والأمن السيبراني',
      'Scientific Research Methods & Cybersecurity',
      3,
      0,
      'usr-instructor-cs'
    );
    insertCourse.run(
      'crs-cs602',
      'dept-cs',
      'CS602',
      'هندسة النظم الموزعة والحوسبة السحابية',
      'Distributed Systems & Cloud Engineering',
      3,
      0,
      'usr-instructor-cs'
    );
    insertCourse.run(
      'crs-cs603',
      'dept-cs',
      'CS603',
      'تعلم الآلة وتطبيقات الشبكات العصبية',
      'Machine Learning & Neural Architectures',
      3,
      0,
      'usr-instructor-cs'
    );
    insertCourse.run(
      'crs-cs604',
      'dept-cs',
      'CS604',
      'نظم قواعد البيانات المتقدمة',
      'Advanced Database Management Systems',
      3,
      0,
      'usr-instructor-cs'
    );
    insertCourse.run(
      'crs-ce601',
      'dept-cs',
      'CE601',
      'تحليل المنشآت الخرسانية المتقدم',
      'Advanced Reinforced Concrete Analysis',
      3,
      0,
      'usr-instructor-ce'
    );
    insertCourse.run(
      'crs-ba601',
      'dept-ba',
      'BA601',
      'الإدارة الاستراتيجية والحوكمة المؤسسية',
      'Strategic Management & Corporate Governance',
      3,
      0,
      'usr-instructor-ba'
    );

    // 5. Enrollments & Grades
    const insertEnroll = db.prepare(`
      INSERT INTO course_enrollments (
        id, student_id, course_id, term_code, attempt_number,
        is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertGrade = db.prepare(`
      INSERT INTO grades (
        id, enrollment_id, midterm_score, research_activity, final_exam_score,
        total_score, grade_label_ar, grade_label_en, is_passed, status, locked_at, decree_ref
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Tareq: 1 remedial (92% excluded from GPA), 3 locked core (70, 78, 74 -> avg 74.0), 1 barred (>25% absence), 1 draft
    insertEnroll.run('enr-t-1', 'stu-tareq', 'crs-cs500', 'ربيع 2025', 1, 0, 5.0, 0, 0);
    insertGrade.run(
      'grd-t-1',
      'enr-t-1',
      18,
      19,
      55,
      92,
      'ممتاز (استدراكي)',
      'Excellent (Remedial)',
      1,
      'LOCKED_BY_COLLEGE',
      '2025-07-01T10:00:00Z',
      'ق-501/2025-112'
    );

    insertEnroll.run('enr-t-2', 'stu-tareq', 'crs-cs601', 'خريف 2025', 1, 0, 8.0, 0, 0);
    insertGrade.run(
      'grd-t-2',
      'enr-t-2',
      14,
      14,
      42,
      70,
      'جيد',
      'Good',
      1,
      'LOCKED_BY_COLLEGE',
      '2026-02-10T11:30:00Z',
      'ق-501/2026-019'
    );

    insertEnroll.run('enr-t-3', 'stu-tareq', 'crs-cs602', 'خريف 2025', 1, 0, 4.0, 0, 0);
    insertGrade.run(
      'grd-t-3',
      'enr-t-3',
      16,
      16,
      46,
      78,
      'جيد جداً',
      'Very Good',
      1,
      'LOCKED_BY_COLLEGE',
      '2026-02-10T11:30:00Z',
      'ق-501/2026-019'
    );

    insertEnroll.run('enr-t-4', 'stu-tareq', 'crs-cs603', 'خريف 2025', 1, 0, 10.0, 0, 0);
    insertGrade.run(
      'grd-t-4',
      'enr-t-4',
      15,
      15,
      44,
      74,
      'جيد',
      'Good',
      1,
      'APPROVED_BY_DEPT',
      null,
      null
    );

    // Tareq CS604: Submitted by instructor (to test Dept approval -> Dean lock)
    insertEnroll.run('enr-t-5', 'stu-tareq', 'crs-cs604', 'ربيع 2026', 1, 0, 6.0, 0, 0);
    insertGrade.run(
      'grd-t-5',
      'enr-t-5',
      16,
      15,
      41,
      72,
      'جيد',
      'Good',
      1,
      'SUBMITTED_BY_INSTRUCTOR',
      null,
      null
    );

    // Salma (PhD): 2 core locked courses averaging 84.5%
    insertEnroll.run('enr-s-1', 'stu-salma', 'crs-cs601', 'ربيع 2024', 1, 0, 2.0, 0, 0);
    insertGrade.run(
      'grd-s-1',
      'enr-s-1',
      17,
      18,
      51,
      86,
      'ممتاز',
      'Excellent',
      1,
      'LOCKED_BY_COLLEGE',
      '2024-08-14T09:00:00Z',
      'ق-501/2024-210'
    );
    insertEnroll.run('enr-s-2', 'stu-salma', 'crs-cs603', 'خريف 2024', 1, 0, 3.0, 0, 0);
    insertGrade.run(
      'grd-s-2',
      'enr-s-2',
      16,
      17,
      50,
      83,
      'جيد جداً',
      'Very Good',
      1,
      'LOCKED_BY_COLLEGE',
      '2025-02-12T09:00:00Z',
      'ق-501/2025-041'
    );

    // Mohammed: Active Research (completed CS601, CS602, CS604 mandatory coursework in 2023/2024)
    insertEnroll.run('enr-m-1', 'stu-mohammed', 'crs-cs601', 'خريف 2023', 1, 0, 5.0, 0, 0);
    insertGrade.run(
      'grd-m-1',
      'enr-m-1',
      16,
      16,
      50,
      82,
      'جيد جداً',
      'Very Good',
      1,
      'LOCKED_BY_COLLEGE',
      '2024-02-01T10:00:00Z',
      'ق-501/2024-018'
    );
    insertEnroll.run('enr-m-2', 'stu-mohammed', 'crs-cs602', 'خريف 2023', 1, 0, 4.0, 0, 0);
    insertGrade.run(
      'grd-m-2',
      'enr-m-2',
      16,
      16,
      50,
      82,
      'جيد جداً',
      'Very Good',
      1,
      'LOCKED_BY_COLLEGE',
      '2024-02-01T10:00:00Z',
      'ق-501/2024-018'
    );
    insertEnroll.run('enr-m-3', 'stu-mohammed', 'crs-cs604', 'ربيع 2024', 1, 0, 3.0, 0, 0);
    insertGrade.run(
      'grd-m-3',
      'enr-m-3',
      16,
      16,
      50,
      82,
      'جيد جداً',
      'Very Good',
      1,
      'LOCKED_BY_COLLEGE',
      '2024-07-10T10:00:00Z',
      'ق-501/2024-092'
    );

    // Amina (Dept B - Civil Eng, Financial Hold = true)
    insertEnroll.run('enr-a-1', 'stu-amina', 'crs-ce601', 'ربيع 2025', 1, 0, 4.0, 0, 0);
    insertGrade.run(
      'grd-a-1',
      'enr-a-1',
      15,
      17,
      46,
      78,
      'جيد جداً',
      'Very Good',
      1,
      'SUBMITTED_BY_INSTRUCTOR',
      null,
      null
    );

    // Omar (MBA - Defense Scheduled)
    insertEnroll.run('enr-o-1', 'stu-omar', 'crs-ba601', 'خريف 2022', 1, 0, 2.0, 0, 0);
    insertGrade.run(
      'grd-o-1',
      'enr-o-1',
      18,
      17,
      51,
      86,
      'ممتاز',
      'Excellent',
      1,
      'LOCKED_BY_COLLEGE',
      '2023-02-11T10:00:00Z',
      'ق-501/2023-088'
    );

    // Fatima (Graduated)
    insertEnroll.run('enr-f-1', 'stu-fatima', 'crs-cs601', 'خريف 2020', 1, 0, 0.0, 0, 0);
    insertGrade.run(
      'grd-f-1',
      'enr-f-1',
      19,
      18,
      52,
      89,
      'ممتاز',
      'Excellent',
      1,
      'LOCKED_BY_COLLEGE',
      '2021-02-15T10:00:00Z',
      'ق-501/2021-034'
    );

    // 6. Theses, Supervisors, Periodic Reports, Defense Committees
    const insertThesis = db.prepare(`
      INSERT INTO theses (id, student_id, title_ar, title_en, proposal_approved_at, plagiarism_pct, is_ready_for_defense, defense_date, verdict, decree_ref)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertThesis.run(
      'ths-mohammed',
      'stu-mohammed',
      'نموذج هجين لاكتشاف التهديدات السيبرانية في الشبكات السحابية الليبية باستخدام التعلم العميق',
      'A Hybrid Deep-Learning Model for Cyber Threat Detection in Libyan Cloud Infrastructure',
      '2025-03-12T10:00:00Z',
      12.4,
      1,
      null,
      null,
      'ق-مجلس-كلية/2025-77'
    );
    insertThesis.run(
      'ths-omar',
      'stu-omar',
      'أثر التحول الرقمي والحوكمة الرشيدة على كفاءة المصارف التجارية الليبية',
      'Impact of Digital Transformation and Corporate Governance on Libyan Commercial Banks',
      '2024-01-18T10:00:00Z',
      11.2,
      1,
      '2026-12-05T10:00:00Z',
      null,
      'ق-د-عليا/2026-304'
    );
    insertThesis.run(
      'ths-fatima',
      'stu-fatima',
      'تحسين خوارزميات معالجة النصوص العربية اللهجية الليبية باستخدام المحولات اللغوية',
      'Optimizing Libyan Dialectal Arabic NLP Pipelines via Transformer Architectures',
      '2021-05-10T10:00:00Z',
      8.1,
      1,
      '2022-09-14T10:00:00Z',
      'APPROVED_AS_IS',
      'ق-جامعة/2022-511'
    );

    const insertSup = db.prepare(
      'INSERT INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type) VALUES (?, ?, ?, ?)'
    );
    insertSup.run('sup-1', 'ths-mohammed', 'usr-supervisor', 'PRIMARY');
    insertSup.run('sup-2', 'ths-omar', 'usr-supervisor', 'PRIMARY');
    insertSup.run('sup-3', 'ths-fatima', 'usr-supervisor', 'PRIMARY');

    const insertRep = db.prepare(`
      INSERT INTO periodic_reports (id, thesis_id, report_term, completion_pct, is_satisfactory, remarks_ar, remarks_en, submitted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertRep.run(
      'prep-1',
      'ths-mohammed',
      'خريف 2025',
      45,
      0,
      'تأخر في تسليم الفصل التجريبي — يترتب عليه إنذار أكاديمي أول وفق اللائحة 501.',
      'Delay in experimental validation chapter — triggers first academic warning per Decree 501.',
      '2026-01-15T09:30:00Z'
    );
    insertRep.run(
      'prep-2',
      'ths-mohammed',
      'ربيع 2026',
      85,
      1,
      'أتم الطالب التجارب المخبرية والمسودة النهائية للرسالة بمستوى مرضٍ ومؤهل للمناقشة.',
      'Student completed experimental benchmarks and final draft satisfactorily; ready for defense.',
      '2026-09-20T12:00:00Z'
    );
    insertRep.run(
      'prep-omar-1',
      'ths-omar',
      'ربيع 2026',
      88,
      1,
      'تم استيفاء التحليل الإحصائي وصياغة المسودة النهائية للرسالة استعداداً للمناقشة.',
      'Statistical analysis and final thesis draft completed satisfactorily for Viva defense.',
      '2026-06-18T11:00:00Z'
    );

    const insertDefMember = db.prepare(`
      INSERT INTO defense_committee_members (id, thesis_id, member_name_ar, member_name_en, affiliation_ar, affiliation_en, role_label, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertDefMember.run(
      'dcm-1',
      'ths-omar',
      'أ.د. المختار عمر الهوني',
      'Prof. Al-Mukhtar Al-Houni',
      'جامعة الرفاق الأهلية',
      'Al-Rifaq Private University',
      'SUPERVISOR',
      '2027-03-01T00:00:00Z'
    );
    insertDefMember.run(
      'dcm-2',
      'ths-omar',
      'أ.د. الصديق مفتاح البرعصي',
      'Prof. Al-Siddiq Al-Barassi',
      'جامعة بنغازي (ممتحن خارجي)',
      'University of Benghazi (External)',
      'EXTERNAL_EXAMINER',
      '2027-03-01T00:00:00Z'
    );
    insertDefMember.run(
      'dcm-3',
      'ths-omar',
      'أ.د. عبد الفتاح الصادق الدبار',
      'Prof. Abdulfattah Al-Dabbar',
      'جامعة الرفاق الأهلية (رئيس لجنة مستقل)',
      'Al-Rifaq Private University (Independent Chair)',
      'CHAIR',
      '2027-03-01T00:00:00Z'
    );

    // 7. Initial Lifecycle Transitions & Audit Logs
    const insertTrans = db.prepare(`
      INSERT INTO student_state_transitions (id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertTrans.run(
      'trn-1',
      'stu-tareq',
      'ADMITTED_PROVISIONAL',
      'ENROLLED_REMEDIAL',
      'ENROLL_REMEDIAL',
      'ق-501/2025-014',
      'تسجيل المقرر الاستدراكي CS500 قبل الانتظام.',
      'usr-registrar',
      'GRAD_REGISTRAR',
      '2025-02-10T09:00:00Z'
    );
    insertTrans.run(
      'trn-2',
      'stu-tareq',
      'ENROLLED_REMEDIAL',
      'ACTIVE_COURSEWORK',
      'ACTIVATE_COURSEWORK',
      'ق-501/2025-115',
      'اجتياز المقررات الاستدراكية بنسبة 92% والانتظام في مقررات التخصص.',
      'usr-dept-head-cs',
      'HEAD_OF_DEPARTMENT',
      '2025-09-05T10:15:00Z'
    );
    insertTrans.run(
      'trn-3',
      'stu-salma',
      'ACTIVE_COURSEWORK',
      'COMPREHENSIVE_EXAM_PENDING',
      'ADVANCE_TO_COMPREHENSIVE_EXAM',
      'ق-501/2025-302',
      'استيفاء 18 وحدة دكتوراه بمعدل 84.50% والإحالة للامتحان الشامل.',
      'usr-dept-head-cs',
      'HEAD_OF_DEPARTMENT',
      '2025-10-01T11:00:00Z'
    );

    db.prepare(`
      INSERT INTO audit_logs (id, user_id, role_used, action, entity_type, entity_id, old_values, new_values, decree_ref, ip_address, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'aud-init-1',
      'usr-dean-eng',
      'COLLEGE_DEAN_GRAD_CHAIR',
      'LOCK_GRADE_BY_COLLEGE',
      'Grade',
      'grd-t-2',
      JSON.stringify({ status: 'APPROVED_BY_DEPT' }),
      JSON.stringify({ status: 'LOCKED_BY_COLLEGE', totalScore: 70 }),
      'ق-501/2026-019',
      '10.14.2.18',
      '2026-02-10T11:30:00Z'
    );

    db.prepare(`
      INSERT INTO student_requests (id, student_id, request_type, target_id, details, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      'req-1',
      'stu-tareq',
      'COURSE_RETAKE',
      'crs-cs601',
      'طلب إعادة مقرر CS601 لتحسين المعدل التراكمي (الدرجة السابقة 70%).',
      'PENDING',
      '2026-03-01T08:45:00Z'
    );

    // 7. Seed initial verified graduation certificate & transcript records for Fatima (Graduated)
    const insertDocVerif = db.prepare(`
      INSERT INTO document_verifications (
        hash, serial_no, form_type, student_id, course_id,
        is_draft_watermark, decree_ref, snapshot_json, issued_by_user_id, issued_at
      ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
    `);

    insertDocVerif.run(
      '8f3b2c4e1a9d7f06e5c4b3a2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2',
      'GRAD-2022-8F3B2C',
      'graduation_certificate',
      'stu-fatima',
      0,
      'ق-جامعة/2022-511',
      JSON.stringify({
        degreeTrack: 'HIGH_DIPLOMA_MASTERS',
        collegeNameAr: 'كلية الهندسة وتقنية المعلومات',
        collegeNameEn: 'College of Engineering & IT',
        departmentNameAr: 'قسم علوم الحاسوب',
        departmentNameEn: 'Department of Computer Science',
        cumulativeGpa: 89,
        gpaMasked: false,
        appreciationAr: 'ممتاز',
        appreciationEn: 'Excellent',
        earnedCredits: 24,
        requiredCredits: 24,
        studentState: 'GRADUATED',
        thesisTitleAr: 'تحسين خوارزميات معالجة النصوص العربية اللهجية الليبية باستخدام المحولات اللغوية',
        thesisTitleEn: 'Optimizing Libyan Dialectal Arabic NLP Pipelines via Transformer Architectures',
        defenseVerdict: 'APPROVED_AS_IS',
      }),
      'usr-vp',
      '2022-10-05T11:30:00Z'
    );

    insertDocVerif.run(
      '3c9e1d7b5a2f8041c6e2a9d4b8f10357c2e4a6d8f0b1c3e5a7d9f1b3d5e7a9c1',
      'TRN-2022-3C9E1D',
      'official_transcript',
      'stu-fatima',
      0,
      'ق-501/2021-034',
      JSON.stringify({
        degreeTrack: 'HIGH_DIPLOMA_MASTERS',
        collegeNameAr: 'كلية الهندسة وتقنية المعلومات',
        collegeNameEn: 'College of Engineering & IT',
        departmentNameAr: 'قسم علوم الحاسوب',
        departmentNameEn: 'Department of Computer Science',
        cumulativeGpa: 89,
        gpaMasked: false,
        appreciationAr: 'ممتاز',
        appreciationEn: 'Excellent',
        earnedCredits: 24,
        requiredCredits: 24,
        studentState: 'GRADUATED',
      }),
      'usr-registrar',
      '2022-10-05T11:35:00Z'
    );
  });

  runSeed();
  ensureSampleVerifiedDocuments();
  ensureDualFacultyAndThesesSeeded();
}

export function ensureAdmissionsSeeded(db: Database.Database): void {
  const existing = (
    db.prepare('SELECT COUNT(*) as cnt FROM admission_applications').get() as { cnt: number }
  ).cnt;
  if (existing > 0) {
    return;
  }

  const insertApp = db.prepare(`
    INSERT INTO admission_applications (
      id, tracking_code, program_id, full_name_ar, full_name_en,
      national_id, email, phone_number, gender, city,
      prior_degree_title, prior_university, prior_graduation_year, prior_gpa,
      target_term, study_mode, research_interest, documents_checklist,
      status, remedial_required, remedial_notes,
      interview_date, interview_location, reviewer_notes,
      reviewed_by_user_id, reviewed_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    insertApp.run(
      'app-seed-1',
      'APP-2026-0001',
      'prog-msc-cs',
      'عبد الرحمن فتحي البرعصي',
      'Abdulrahman Fathi Al-Barassi',
      '119980778899',
      'abdulrahman.barassi@gmail.com',
      '+218914552211',
      'M',
      'طرابلس',
      'بكالوريوس علوم الحاسوب',
      'جامعة طرابلس',
      2023,
      78.4,
      'خريف 2026',
      'FULL_TIME',
      'أمن الحوسبة السحابية واكتشاف الشذوذ الشبكي في المؤسسات المصرفية.',
      JSON.stringify(['NATIONAL_ID', 'GRAD_CERT', 'TRANSCRIPT', 'RECOMMENDATIONS', 'PHOTO']),
      'SUBMITTED',
      0,
      null,
      null,
      null,
      null,
      null,
      null,
      '2026-10-12T09:15:00Z',
      '2026-10-12T09:15:00Z'
    );

    insertApp.run(
      'app-seed-2',
      'APP-2026-0002',
      'prog-msc-cs',
      'مريم السنوسي القطراني',
      'Maryam Al-Senussi Al-Qatrani',
      '219950667788',
      'maryam.qatrani@gmail.com',
      '+218926773344',
      'F',
      'بنغازي',
      'ماجستير هندسة البرمجيات والذكاء الاصطناعي',
      'جامعة بنغازي',
      2024,
      86.2,
      'خريف 2026',
      'FULL_TIME',
      'توظيف النماذج اللغوية الكبيرة في الفحص الطبي الآلي باللغة العربية.',
      JSON.stringify(['NATIONAL_ID', 'GRAD_CERT', 'TRANSCRIPT', 'RECOMMENDATIONS', 'EMPLOYER_NOC']),
      'INTERVIEW_SCHEDULED',
      0,
      null,
      '2026-12-03 10:30',
      'قاعة اجتماعات قسم الحاسوب — المبنى الهندسي (2)',
      'مستوفية لشرط معدل الماجستير (≥ 75%) وفق القرار 501 — تمت جدولة المقابلة العلمية.',
      'usr-dept-head-cs',
      '2026-10-18T11:20:00Z',
      '2026-10-14T14:00:00Z',
      '2026-10-18T11:20:00Z'
    );

    insertApp.run(
      'app-seed-3',
      'APP-2026-0003',
      'prog-mba',
      'مصعب ميلاد الزليتني',
      'Musab Milad Al-Zliteni',
      '119970554433',
      'musab.zliteni@gmail.com',
      '+218945118899',
      'M',
      'مصراتة',
      'بكالوريوس المحاسبة والتمويل',
      'جامعة مصراتة',
      2022,
      63.5,
      'خريف 2026',
      'PART_TIME',
      'حوكمة المخاطر التشغيلية في شركات الاتصالات الليبية.',
      JSON.stringify(['NATIONAL_ID', 'GRAD_CERT', 'TRANSCRIPT', 'EMPLOYER_NOC']),
      'DEPT_SCREENING',
      1,
      'معدل البكالوريوس 63.5% (أقل من 65%) — يُوصى بقبول مشروط مع 6 وحدات استدراكية وفق المادة (14) من القرار 501.',
      null,
      null,
      'قيد المراجعة بمجلس القسم لاعتماد الخطة الاستدراكية.',
      'usr-registrar',
      '2026-10-19T08:40:00Z',
      '2026-10-15T16:25:00Z',
      '2026-10-19T08:40:00Z'
    );
  })();
}

export function ensureAttendanceSeeded(db: Database.Database): void {
  const cs604 = db.prepare("SELECT id FROM courses WHERE id = 'crs-cs604'").get();
  const tareqEnr = db
    .prepare("SELECT id FROM course_enrollments WHERE id = 'enr-t-5'")
    .get();
  const instUser = db
    .prepare("SELECT id FROM users WHERE id = 'usr-instructor-cs'")
    .get();

  if (cs604 && instUser) {
    db.prepare(
      `INSERT OR IGNORE INTO user_scopes (id, user_id, scope_level, target_id)
       VALUES ('scope-inst-cs604', 'usr-instructor-cs', 'COURSE', 'crs-cs604')`
    ).run();
  }

  if (cs604) {
    const hasSecB = db
      .prepare(
        "SELECT 1 FROM course_enrollments WHERE course_id = 'crs-cs604' AND section_code = 'SEC-B' LIMIT 1"
      )
      .get();
    if (!hasSecB) {
      db.prepare(
        "UPDATE course_enrollments SET section_code = 'SEC-B' WHERE student_id = 'stu-nizar' AND course_id = 'crs-cs604'"
      ).run();
    }
  }

  const existing = (
    db.prepare('SELECT COUNT(*) as cnt FROM attendance_sessions').get() as { cnt: number }
  ).cnt;
  if (existing > 0) {
    return;
  }

  if (!cs604 || !tareqEnr || !instUser) {
    return;
  }

  db.transaction(() => {
    // Add 2 DRAFT enrollments in CS604 (Spring 2026) across sections SEC-A and SEC-B
    const hasMoh = db
      .prepare(
        "SELECT id FROM course_enrollments WHERE student_id = 'stu-mohammed' AND course_id = 'crs-cs604' AND term_code = 'ربيع 2026'"
      )
      .get() as { id: string } | undefined;
    const mohEnrId = hasMoh?.id ?? 'enr-m-cs604';
    if (!hasMoh && db.prepare("SELECT id FROM students WHERE id = 'stu-mohammed'").get()) {
      db.prepare(
        `INSERT OR IGNORE INTO course_enrollments (
           id, student_id, course_id, term_code, section_code, attempt_number,
           is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam
         ) VALUES (?, 'stu-mohammed', 'crs-cs604', 'ربيع 2026', 'SEC-A', 1, 0, 0.0, 0, 0)`
      ).run(mohEnrId);
      db.prepare(
        `INSERT OR IGNORE INTO grades (id, enrollment_id, status) VALUES ('grd-m-cs604', ?, 'DRAFT')`
      ).run(mohEnrId);
    }

    const hasNizar = db
      .prepare(
        "SELECT id FROM course_enrollments WHERE student_id = 'stu-nizar' AND course_id = 'crs-cs604' AND term_code = 'ربيع 2026'"
      )
      .get() as { id: string } | undefined;
    const nizarEnrId = hasNizar?.id ?? 'enr-n-cs604';
    if (!hasNizar && db.prepare("SELECT id FROM students WHERE id = 'stu-nizar'").get()) {
      db.prepare(
        `INSERT OR IGNORE INTO course_enrollments (
           id, student_id, course_id, term_code, section_code, attempt_number,
           is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam
         ) VALUES (?, 'stu-nizar', 'crs-cs604', 'ربيع 2026', 'SEC-B', 1, 0, 25.0, 0, 0)`
      ).run(nizarEnrId);
      db.prepare(
        `INSERT OR IGNORE INTO grades (id, enrollment_id, status) VALUES ('grd-n-cs604', ?, 'DRAFT')`
      ).run(nizarEnrId);
    }

    const insertSess = db.prepare(`
      INSERT INTO attendance_sessions (
        id, course_id, term_code, section_code, session_number, session_type,
        topic_ar, topic_en, opened_by_user_id, session_secret,
        rotation_seconds, late_grace_minutes, status, opened_at, finalized_at
      ) VALUES (?, 'crs-cs604', 'ربيع 2026', 'ALL', ?, ?, ?, ?, 'usr-instructor-cs', ?, 30, 15, ?, ?, ?)
    `);

    const insertRec = db.prepare(`
      INSERT INTO attendance_records (
        id, session_id, enrollment_id, student_id, status,
        check_in_method, verification_flag, checked_in_at, marked_by_user_id, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const finalizedSessions = [
      {
        id: 'att-sess-cs604-1',
        num: 1,
        type: 'LECTURE',
        topicAr: 'معمارية قواعد البيانات الموزعة',
        topicEn: 'Distributed Database Architecture',
        secret: 'seed-secret-cs604-s1-a1b2c3d4e5f6',
        openedAt: '2026-03-01T09:00:00.000Z',
        finalizedAt: '2026-03-01T10:30:00.000Z',
        tareq: ['PRESENT', 'SESSION_QR', 'VERIFIED', '2026-03-01T09:03:00.000Z', null],
        moh: ['PRESENT', 'STUDENT_BADGE_QR', 'VERIFIED', '2026-03-01T09:04:00.000Z', null],
        nizar: ['PRESENT', 'SESSION_QR', 'VERIFIED', '2026-03-01T09:06:00.000Z', null],
      },
      {
        id: 'att-sess-cs604-2',
        num: 2,
        type: 'LECTURE',
        topicAr: 'تحسين الاستعلامات والفهارس المتقدمة',
        topicEn: 'Query Optimization & Advanced Indexing',
        secret: 'seed-secret-cs604-s2-b2c3d4e5f6a1',
        openedAt: '2026-03-08T09:00:00.000Z',
        finalizedAt: '2026-03-08T10:30:00.000Z',
        tareq: ['ABSENT', 'MANUAL', 'VERIFIED', null, 'غياب بعذر طبي قيد المراجعة'],
        moh: ['LATE', 'SIX_DIGIT_CODE', 'VERIFIED', '2026-03-08T09:19:00.000Z', null],
        nizar: ['PRESENT', 'SESSION_QR', 'VERIFIED', '2026-03-08T09:05:00.000Z', null],
      },
      {
        id: 'att-sess-cs604-3',
        num: 3,
        type: 'SEMINAR',
        topicAr: 'التزامن والتحكم في المعاملات الموزعة',
        topicEn: 'Concurrency & Distributed Transaction Control',
        secret: 'seed-secret-cs604-s3-c3d4e5f6a1b2',
        openedAt: '2026-03-15T09:00:00.000Z',
        finalizedAt: '2026-03-15T10:30:00.000Z',
        tareq: ['PRESENT', 'SESSION_QR', 'VERIFIED', '2026-03-15T09:02:00.000Z', null],
        moh: ['PRESENT', 'SESSION_QR', 'VERIFIED', '2026-03-15T09:04:00.000Z', null],
        nizar: ['ABSENT', 'MANUAL', 'VERIFIED', null, null],
      },
      {
        id: 'att-sess-cs604-4',
        num: 4,
        type: 'LAB',
        topicAr: 'مختبر التجزئة والتكرار في الأنظمة السحابية',
        topicEn: 'Lab: Cloud Sharding & Replication',
        secret: 'seed-secret-cs604-s4-d4e5f6a1b2c3',
        openedAt: '2026-03-22T09:00:00.000Z',
        finalizedAt: '2026-03-22T10:30:00.000Z',
        tareq: ['PRESENT', 'STUDENT_BADGE_QR', 'VERIFIED', '2026-03-22T09:05:00.000Z', null],
        moh: ['LATE', 'MANUAL', 'VERIFIED', '2026-03-22T09:20:00.000Z', null],
        nizar: ['PRESENT', 'SESSION_QR', 'VERIFIED', '2026-03-22T09:07:00.000Z', null],
      },
    ];

    for (const s of finalizedSessions) {
      insertSess.run(
        s.id,
        s.num,
        s.type,
        s.topicAr,
        s.topicEn,
        s.secret,
        'FINALIZED',
        s.openedAt,
        s.finalizedAt
      );
      insertRec.run(
        `att-rec-${s.num}-tareq`,
        s.id,
        'enr-t-5',
        'stu-tareq',
        s.tareq[0],
        s.tareq[1],
        s.tareq[2],
        s.tareq[3],
        'usr-instructor-cs',
        s.tareq[4]
      );
      if (db.prepare("SELECT id FROM course_enrollments WHERE id = ?").get(mohEnrId)) {
        insertRec.run(
          `att-rec-${s.num}-moh`,
          s.id,
          mohEnrId,
          'stu-mohammed',
          s.moh[0],
          s.moh[1],
          s.moh[2],
          s.moh[3],
          'usr-instructor-cs',
          s.moh[4]
        );
      }
      if (db.prepare("SELECT id FROM course_enrollments WHERE id = ?").get(nizarEnrId)) {
        insertRec.run(
          `att-rec-${s.num}-nizar`,
          s.id,
          nizarEnrId,
          'stu-nizar',
          s.nizar[0],
          s.nizar[1],
          s.nizar[2],
          s.nizar[3],
          'usr-instructor-cs',
          s.nizar[4]
        );
      }
    }

    // Sync Tareq's seeded absence_percentage on enr-t-5 (1 absent out of 4 finalized = 25.0%, warned, not barred)
    db.prepare(
      'UPDATE course_enrollments SET absence_percentage = 25.0, is_barred_from_exam = 0, attendance_warning_issued = 1 WHERE id = ?'
    ).run('enr-t-5');

    // Open Live Session 5 (for immediate rotating QR demo & student check-in!)
    const nowIso = new Date().toISOString();
    insertSess.run(
      'att-sess-cs604-5',
      5,
      'LECTURE',
      'أمن قواعد البيانات والحوكمة وفق القرار 501',
      'Database Security & Fault-Tolerant Consensus',
      'live-secret-cs604-s5-e5f6a1b2c3d49988',
      'OPEN',
      nowIso,
      null
    );
    insertRec.run(
      'att-rec-5-tareq',
      'att-sess-cs604-5',
      'enr-t-5',
      'stu-tareq',
      'ABSENT',
      'MANUAL',
      'VERIFIED',
      null,
      null,
      null
    );
    if (db.prepare("SELECT id FROM course_enrollments WHERE id = ?").get(mohEnrId)) {
      insertRec.run(
        'att-rec-5-moh',
        'att-sess-cs604-5',
        mohEnrId,
        'stu-mohammed',
        'PRESENT',
        'SESSION_QR',
        'PENDING_REVIEW',
        nowIso,
        null,
        null
      );
    }
    if (db.prepare("SELECT id FROM course_enrollments WHERE id = ?").get(nizarEnrId)) {
      insertRec.run(
        'att-rec-5-nizar',
        'att-sess-cs604-5',
        nizarEnrId,
        'stu-nizar',
        'ABSENT',
        'MANUAL',
        'VERIFIED',
        null,
        null,
        null
      );
    }

    // Pending Student Excuse Petition for Session 2 (Tareq)
    db.prepare(`
      INSERT INTO attendance_excuse_requests (
        id, attendance_record_id, student_id, category, details, attachment_ref,
        start_date, end_date, affected_record_ids_json, recalculation_flagged, status
      ) VALUES (
        'att-exc-seed-1',
        'att-rec-2-tareq',
        'stu-tareq',
        'MEDICAL',
        'إجازة مرضية معتمدة من مستشفى طرابلس المركزي بتاريخ 2026-03-08 — التماس احتساب الغياب بعذر مقبول.',
        'MED-TRP-2026-4418',
        '2026-03-08',
        '2026-03-08',
        '["att-rec-2-tareq"]',
        1,
        'PENDING'
      )
    `).run();

    db.prepare(`
      UPDATE attendance_records
      SET verification_flag = 'FLAGGED',
          recalc_flagged_excuse_id = 'att-exc-seed-1',
          notes = 'عذر طبي مرفق بانتظار إعادة احتساب الغياب (MED-TRP-2026-4418)'
      WHERE id = 'att-rec-2-tareq'
    `).run();
  })();
}

export function ensureQaSeeded(db: Database.Database): void {
  const existingEv = (
    db.prepare('SELECT COUNT(*) as cnt FROM qa_evidence_items').get() as { cnt: number }
  ).cnt;
  const existingSrv = (
    db.prepare('SELECT COUNT(*) as cnt FROM qa_surveys').get() as { cnt: number }
  ).cnt;

  if (existingEv > 0 && existingSrv > 0) {
    return;
  }

  const qaUser = db.prepare("SELECT id FROM users WHERE id = 'usr-qa'").get() as { id: string } | undefined;
  const fallbackUser = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string } | undefined;
  const collectorId = qaUser?.id ?? fallbackUser?.id;
  if (!collectorId) return;

  db.transaction(() => {
    if (existingEv === 0) {
      const insEv = db.prepare(`
        INSERT OR IGNORE INTO qa_evidence_items (
          id, standard_code, criterion_ref, title_ar, title_en, source_type,
          linked_entity_type, linked_entity_id, citation_ref, citation_snapshot_json,
          summary_ar, summary_en, attachment_url, verification_status,
          collected_by_user_id, verified_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      insEv.run(
        'qa-ev-1',
        'STD1_GOVERNANCE',
        '1.2',
        'تفعيل ضوابط فصل السلطات (Maker-Checker) وحماية سجل التدقيق من التعديل',
        'Enforcement of Separation of Powers (Maker-Checker) & Immutable AuditLog Triggers',
        'SYSTEM_CITATION',
        'SystemConfig',
        'prevent_audit_update',
        'DEC-501-GOV-01',
        JSON.stringify({
          triggers: ['prevent_audit_update', 'prevent_audit_delete'],
          rbacRoles: 13,
          decreeArticle: 'المادة (29) و (35) — القرار 501 لسنة 2010',
        }),
        'استشهاد مباشر من قاعدة البيانات يثبت وجود مشغلات منع التعديل والحذف على audit_logs وفصل المراجعة الموضوعية عن الإقرار.',
        'Direct DB system citation confirming immutable AuditLog triggers and two-key grade review separation.',
        null,
        'VERIFIED',
        collectorId,
        '2026-10-15T10:00:00Z',
        '2026-10-14T09:00:00Z',
        '2026-10-15T10:00:00Z'
      );

      insEv.run(
        'qa-ev-2',
        'STD2_PROGRAMS',
        '2.1',
        'توصيف برامج الماجستير والدكتوراه وضوابط الوحدات الاستدراكية',
        'Master & Doctorate Program Specifications and Remedial Credit Rules',
        'SYSTEM_CITATION',
        'AcademicProgram',
        'prog-msc-cs',
        'PRG-CS-501-2026',
        JSON.stringify({
          programCode: 'MSC-EPM-501',
          requiredCredits: 24,
          minCoursePassGrade: 65,
          minGraduationGpa: 70,
          remedialExcludedFromGpa: true,
        }),
        'استشهاد آلي من مصفوفة البرامج الأكاديمية يثبت مطابقة الوحدات (24 وحدة) والحد الأدنى للنجاح (65%) والتخرج (70%) للقرار 501.',
        'Automated citation from academic_programs confirming 24-credit cap, 65% course pass, and 70% graduation threshold.',
        null,
        'VERIFIED',
        collectorId,
        '2026-10-16T11:30:00Z',
        '2026-10-16T09:15:00Z',
        '2026-10-16T11:30:00Z'
      );

      insEv.run(
        'qa-ev-3',
        'STD3_FACULTY',
        '3.3',
        'مراقبة النصاب التدريسي والإشرافي لأعضاء هيئة التدريس',
        'Monitoring Faculty Teaching & Thesis Supervision Workload Caps',
        'DOCUMENT',
        null,
        null,
        'FAC-CAP-2026-08',
        JSON.stringify({
          maxCoursesPerLecturer: 3,
          maxConcurrentSupervisedStudents: 6,
          policySource: 'academic_parameters',
        }),
        'محضر مراجعة النصاب الأكاديمي وفق سقف 3 مقررات تدريسية و6 رسائل إشرافية متزامنة لكل عضو هيئة تدريس.',
        'Academic workload audit confirming strict 3-course teaching cap and 6-student concurrent supervision limit.',
        null,
        'VERIFIED',
        collectorId,
        '2026-10-17T14:20:00Z',
        '2026-10-17T10:00:00Z',
        '2026-10-17T14:20:00Z'
      );

      insEv.run(
        'qa-ev-4',
        'STD4_STUDENTS_ASSESSMENT',
        '4.4',
        'تطبيق نظام الحضور الذكي وحد الحرمان (25%) في مقرر CS604',
        'Smart Attendance Enforcement & 25% Exam Barring Compliance in CS604',
        'SYSTEM_CITATION',
        'AttendanceSession',
        'att-sess-cs604-4',
        'ATD-CS604-2026-S4',
        JSON.stringify({
          courseCode: 'CS604',
          finalizedSessions: 4,
          maxAbsencePct: 25,
          rotatingQrSeconds: 30,
        }),
        'استشهاد تشغيلي من جلسات الحضور الذكي المعتمدة يوضح ربط نسبة الغياب آلياً بضابط الحرمان من الامتحان النهائي.',
        'Operational citation from finalized Smart Attendance sessions linking absence percentage to automatic 25% exam barring.',
        null,
        'COLLECTED',
        collectorId,
        null,
        '2026-10-18T12:00:00Z',
        '2026-10-18T12:00:00Z'
      );

      insEv.run(
        'qa-ev-5',
        'STD5_RESEARCH_INTEGRITY',
        '5.2',
        'توثيق فحص الاستلال (< 20%) وشهائد التخرج الموقعة برمز QR',
        'Plagiarism Ceiling Screening (< 20%) & SHA-256 QR Graduation Verification',
        'SYSTEM_CITATION',
        'DocumentVerification',
        'GRAD-2022-8F3B2C',
        'GRAD-2022-8F3B2C',
        JSON.stringify({
          serialNo: 'GRAD-2022-8F3B2C',
          studentId: 'stu-fatima',
          cumulativeGpa: 89,
          decreeRef: 'ق-جامعة/2022-511',
        }),
        'استشهاد مباشر من سجل الوثائق الموثقة لشهادة التخرج GRAD-2022-8F3B2C والتحقق من استيفاء نسبة الاستلال.',
        'Direct citation from document_verifications for GRAD-2022-8F3B2C confirming plagiarism compliance and SHA-256 verification.',
        '/api/v1/public/verify/GRAD-2022-8F3B2C',
        'VERIFIED',
        collectorId,
        '2026-10-19T08:45:00Z',
        '2026-10-19T08:30:00Z',
        '2026-10-19T08:45:00Z'
      );

      insEv.run(
        'qa-ev-6',
        'STD6_RESOURCES_QA',
        '6.1',
        'خطة التحسين المستمر والتغذية الراجعة الفصلية للبرامج العلمية',
        'Continuous Improvement Action Plan & Semester Stakeholder Feedback Cycle',
        'MEETING_MINUTES',
        null,
        null,
        'QA-MTG-2026-11',
        JSON.stringify({
          committee: 'لجنة ضمان الجودة والاعتماد بالجامعة',
          reviewCycle: 'ربيع 2026',
        }),
        'محضر اجتماع لجنة ضمان الجودة لاعتماد استبيانات تقويم المقررات والإشراف العلمي وتحديد مجالات التحسين قبل زيارة المركز.',
        'Quality Assurance Committee minutes approving semester course and supervision surveys prior to NCQAAA review.',
        null,
        'NEEDS_FOLLOWUP',
        collectorId,
        null,
        '2026-10-20T09:10:00Z',
        '2026-10-20T09:10:00Z'
      );
    }

    if (existingSrv === 0) {
      const insSurvey = db.prepare(`
        INSERT OR IGNORE INTO qa_surveys (
          id, code, title_ar, title_en, description_ar, description_en,
          purpose_category, target_audience, linked_standard_code, status,
          is_anonymous, published_at, closes_at, created_by_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insQuestion = db.prepare(`
        INSERT OR IGNORE INTO qa_survey_questions (
          id, survey_id, order_index, question_type, prompt_ar, prompt_en, is_required
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      // Survey 1: Published Student Survey (Course & Supervision Quality)
      insSurvey.run(
        'qa-srv-students-2026',
        'QA-SRV-2026-001',
        'استبيان تقييم المقررات والإشراف العلمي لطلبة الدراسات العليا',
        'Graduate Course Delivery, Assessment & Academic Supervision Survey',
        'استبيان فصلي سري لقياس جودة التدريس، وضوح معايير التقييم وفق القرار 501، وكفاءة الإشراف البحثي لأغراض مركز ضمان الجودة.',
        'Confidential semester evaluation measuring teaching quality, Decree 501 grading transparency, and research supervision for NCQAAA.',
        'COURSE_EVAL',
        'STUDENTS',
        'STD4_STUDENTS_ASSESSMENT',
        'PUBLISHED',
        1,
        '2026-10-01T08:00:00Z',
        null,
        collectorId,
        '2026-10-01T08:00:00Z',
        '2026-10-01T08:00:00Z'
      );

      insQuestion.run(
        'qa-q-s1-1',
        'qa-srv-students-2026',
        1,
        'LIKERT_5',
        'مدى التزام أستاذ المقرر بتوصيف المادة ومعايير توزيع الدرجات (النصفي والنشاط والنهائي)',
        'Instructor adherence to course syllabus and Decree 501 grading breakdown (midterm, activity, final)',
        1
      );
      insQuestion.run(
        'qa-q-s1-2',
        'qa-srv-students-2026',
        2,
        'LIKERT_5',
        'كفاية وسرعة استجابة المشرف العلمي أو منسق القسم للتوجيه البحثي والتقارير الدورية',
        'Responsiveness and effectiveness of academic supervision and periodic progress feedback',
        1
      );
      insQuestion.run(
        'qa-q-s1-3',
        'qa-srv-students-2026',
        3,
        'YES_NO',
        'هل كانت ضوابط الحضور والغياب وإجراءات التظلم الموضوعي واضحة ومتاحة لك منذ بداية الفصل؟',
        'Were Decree 501 attendance rules and objective grade appeal procedures clearly communicated?',
        1
      );
      insQuestion.run(
        'qa-q-s1-4',
        'qa-srv-students-2026',
        4,
        'TEXT',
        'مقترحاتك لتحسين جودة المقررات أو المصادر البحثية في البرنامج',
        'Suggestions for improving graduate coursework or research support resources',
        0
      );

      // Seed 3 responses from students (leaving stu-tareq & others free to submit live in UI!)
      const respondentUsers = [
        { uid: 'usr-stu-salma', q1: 5, q2: 4, q3: 1, txt: 'وضوح توزيع الدرجات ومنصة الحضور الذكي ممتازة، نقترح توسيع الاشتراك في قواعد البيانات البحثية.' },
        { uid: 'usr-stu-mohammed', q1: 4, q2: 5, q3: 1, txt: 'الإشراف العلمي منتظم والتقارير الدورية تساعد على متابعة التقدم الزمني للرسالة.' },
        { uid: 'usr-stu-fatima', q1: 5, q2: 5, q3: 1, txt: 'إجراءات التوثيق الرقمي لشهائد التخرج وكشوف الدرجات سريعة وميسرة.' },
      ];
      const insResp = db.prepare(`
        INSERT OR IGNORE INTO qa_survey_responses (id, survey_id, respondent_user_id, respondent_role, submitted_at)
        VALUES (?, 'qa-srv-students-2026', ?, 'GRADUATE_STUDENT', ?)
      `);
      const insAns = db.prepare(`
        INSERT OR IGNORE INTO qa_survey_answers (id, response_id, question_id, numeric_value, text_value)
        VALUES (?, ?, ?, ?, ?)
      `);

      respondentUsers.forEach((ru, idx) => {
        if (db.prepare('SELECT id FROM users WHERE id = ?').get(ru.uid)) {
          const respId = `qa-resp-s1-${idx + 1}`;
          insResp.run(respId, ru.uid, `2026-10-1${idx + 2}T10:15:00Z`);
          insAns.run(`qa-ans-s1-${idx + 1}-1`, respId, 'qa-q-s1-1', ru.q1, null);
          insAns.run(`qa-ans-s1-${idx + 1}-2`, respId, 'qa-q-s1-2', ru.q2, null);
          insAns.run(`qa-ans-s1-${idx + 1}-3`, respId, 'qa-q-s1-3', ru.q3, null);
          insAns.run(`qa-ans-s1-${idx + 1}-4`, respId, 'qa-q-s1-4', null, ru.txt);
        }
      });

      // Survey 2: Published Faculty Survey
      insSurvey.run(
        'qa-srv-faculty-2026',
        'QA-SRV-2026-002',
        'استبيان تقييم البيئة الأكاديمية ودعم البحث العلمي لأعضاء هيئة التدريس',
        'Faculty Academic Environment, Workload & Research Support Survey',
        'استطلاع آراء الأساتذة والمشرفين حول كفاءة المنظومة الإلكترونية، توازن النصاب الإشرافي، وتوافر مستلزمات المناقشة العلمية.',
        'Faculty & supervisor feedback on digital SIS workflows, supervision caps, and research committee support.',
        'SERVICES_EVAL',
        'FACULTY',
        'STD3_FACULTY',
        'PUBLISHED',
        1,
        '2026-10-05T09:00:00Z',
        null,
        collectorId,
        '2026-10-05T09:00:00Z',
        '2026-10-05T09:00:00Z'
      );
      insQuestion.run(
        'qa-q-f1-1',
        'qa-srv-faculty-2026',
        1,
        'LIKERT_5',
        'مدى ملاءمة سقف النصاب التدريسي والإشرافي المعتمد لضمان جودة التوجيه العلمي',
        'Adequacy of statutory teaching & supervision workload caps for maintaining research quality',
        1
      );
      insQuestion.run(
        'qa-q-f1-2',
        'qa-srv-faculty-2026',
        2,
        'LIKERT_5',
        'فعالية أدوات المنظومة في رصد الدرجات وإدارة الحضور وتوثيق فحص الاستلال',
        'Effectiveness of SIS digital tools for grading, smart attendance, and plagiarism documentation',
        1
      );
      insQuestion.run(
        'qa-q-f1-3',
        'qa-srv-faculty-2026',
        3,
        'TEXT',
        'أهم التحديات أو المقترحات لتطوير لوائح الدراسات العليا وإجراءات المناقشة',
        'Key challenges or recommendations for enhancing graduate procedures and defense logistics',
        0
      );

      if (db.prepare("SELECT id FROM users WHERE id = 'usr-instructor-cs'").get()) {
        db.prepare(`
          INSERT OR IGNORE INTO qa_survey_responses (id, survey_id, respondent_user_id, respondent_role, submitted_at)
          VALUES ('qa-resp-f1-1', 'qa-srv-faculty-2026', 'usr-instructor-cs', 'COURSE_INSTRUCTOR', '2026-10-15T13:00:00Z')
        `).run();
        insAns.run('qa-ans-f1-1-1', 'qa-resp-f1-1', 'qa-q-f1-1', 5, null);
        insAns.run('qa-ans-f1-1-2', 'qa-resp-f1-1', 'qa-q-f1-2', 4, null);
        insAns.run(
          'qa-ans-f1-1-3',
          'qa-resp-f1-1',
          'qa-q-f1-3',
          null,
          'الالتزام بسقف 3 مقررات يحقق توازناً ممتازاً، ونتطلع لإضافة تقارير مقارنة سنوية للخريجين.'
        );
      }

      // Survey 3: Draft Program Exit Survey
      insSurvey.run(
        'qa-srv-exit-draft',
        'QA-SRV-2026-003',
        'استبيان قياس مخرجات التعلم للخريجين الجدد (مسودة)',
        'Graduate Program Exit & Learning Outcomes Survey (Draft)',
        'نموذج جاهز للمراجعة والنشر نهاية الفصل الدراسي لقياس تحقق مخرجات التعلم المستهدفة وفق معايير الاعتماد.',
        'End-of-program exit questionnaire prepared for QA publication to assess achievement of intended learning outcomes.',
        'PROGRAM_EXIT',
        'ALL',
        'STD2_PROGRAMS',
        'DRAFT',
        1,
        null,
        null,
        collectorId,
        '2026-10-18T11:00:00Z',
        '2026-10-18T11:00:00Z'
      );
      insQuestion.run(
        'qa-q-d1-1',
        'qa-srv-exit-draft',
        1,
        'LIKERT_5',
        'تحقيق البرنامج للأهداف البحثية والمهارات التحليلية المتقدمة',
        'Program achievement of advanced research and analytical competencies',
        1
      );
      insQuestion.run(
        'qa-q-d1-2',
        'qa-srv-exit-draft',
        2,
        'YES_NO',
        'هل توصي بمتابعة الدراسات العليا في هذا البرنامج العلمي؟',
        'Would you recommend this graduate program to prospective researchers?',
        1
      );
    }
  })();
}

export function ensureAttendanceAlertsSeeded(db: Database.Database): void {
  const enr = db
    .prepare(
      `SELECT ce.id, ce.student_id, ce.course_id, ce.term_code, ce.absence_percentage, ce.attendance_warning_issued,
              c.code as course_code, c.title_ar, c.title_en, u.email
       FROM course_enrollments ce
       JOIN courses c ON c.id = ce.course_id
       JOIN students s ON s.id = ce.student_id
       JOIN users u ON u.id = s.user_id
       WHERE ce.id = 'enr-t-5'`
    )
    .get() as
    | {
        id: string;
        student_id: string;
        course_id: string;
        term_code: string;
        absence_percentage: number;
        attendance_warning_issued: number;
        course_code: string;
        title_ar: string;
        title_en: string;
        email: string;
      }
    | undefined;

  if (!enr || enr.absence_percentage <= 15) return;

  const existingSeed = db
    .prepare("SELECT id FROM notification_logs WHERE id = 'notif-seed-tareq-cs604-warn'")
    .get();
  if (existingSeed) return;

  const emailParts = (enr.email || '').split('@');
  const maskedEmail =
    emailParts.length === 2
      ? `${emailParts[0].slice(0, 2)}***@${emailParts[1]}`
      : 'PORTAL_INBOX';

  db.transaction(() => {
    if (enr.attendance_warning_issued !== 1) {
      db.prepare('UPDATE course_enrollments SET attendance_warning_issued = 1 WHERE id = ?').run(enr.id);
    }

    const pctText = Number(enr.absence_percentage).toFixed(1);
    const subject = `تنبيه غياب مبكر: ${enr.course_code} (${pctText}%) | Early Absence Alert: ${enr.course_code}`;
    const preview =
      `جامعة الرفاق الأهلية | Al-Rifaq University\n` +
      `تنبيه غياب مبكر (${enr.course_code}): بلغت نسبة غيابك ${pctText}% (تجاوزت 15%). الحد الأقصى قبل الحرمان من الامتحان 25% — القرار 501. يرجى الانتظام أو تقديم عذر رسمي.\n` +
      `Early Warning (${enr.course_code} · ${enr.title_en}): Absence is ${pctText}% (>15% alert limit; 25% exam bar). Attend sessions or submit an excuse petition.`;

    db.prepare(
      `INSERT OR IGNORE INTO notification_logs (
        id, student_id, event_type, channel, subject, recipient_phone_masked, recipient_email_masked,
        course_id, term_code, absence_percentage, message_preview, provider, status,
        error_detail, triggered_by_user_id, read_at, created_at
      ) VALUES (?, ?, 'ATTENDANCE_WARNING', 'EMAIL_AND_IN_APP', ?, 'PORTAL_INBOX', ?, ?, ?, ?, ?, 'builtin_portal_inbox', 'SENT', NULL, 'usr-instructor-cs', NULL, '2026-03-08T10:35:00Z')`
    ).run(
      'notif-seed-tareq-cs604-warn',
      enr.student_id,
      subject,
      maskedEmail,
      enr.course_id,
      enr.term_code,
      enr.absence_percentage,
      preview
    );
  })();
}

export function ensureGraduateArchiveSeeded(db: Database.Database): void {
  const registrarExists = db.prepare("SELECT id FROM users WHERE id = 'usr-registrar'").get();
  if (!registrarExists) return;

  // Ensure Fatima's graduation transition history exists so her permanent archive timeline is complete
  db.transaction(() => {
    db.prepare(
      `INSERT OR IGNORE INTO student_state_transitions
       (id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'trn-fatima-grad',
      'stu-fatima',
      'DEFENSE_SCHEDULED',
      'GRADUATED',
      'AWARD_DEGREE',
      'ق-جامعة/2022-511',
      'إجازة رسالة الماجستير دون تعديلات ومنح الدرجة العلمية بمعدل 89.00% (ممتاز).',
      'usr-vp',
      'UNIVERSITY_VP_ACADEMIC',
      '2022-10-02T11:00:00Z'
    );

    // Add 2 additional graduated alumni ready in the Pending Archival Queue across Engineering & Business
    const extraAlumni = [
      {
        userId: 'usr-stu-salem-grad',
        studentId: 'stu-salem-grad',
        regNo: '2021-CE-M004',
        email: 'salem.mabrouk@alrifaq.edu.ly',
        nid: '119910404455',
        nameAr: 'سالم خليفة المبروك',
        nameEn: 'Salem Khalifa Al-Mabrouk',
        programId: 'prog-msc-cs',
        deptId: 'dept-cs',
        gpa: 84.0,
        earnedCredits: 24,
        enrolledTerm: 'خريف 2021',
        enrollId: 'enr-sg-1',
        courseId: 'crs-ce601',
        gradeId: 'grd-sg-1',
        termCode: 'ربيع 2022',
        midterm: 17,
        activity: 17,
        finalScore: 50,
        total: 84,
        labelAr: 'جيد جداً',
        labelEn: 'Very Good',
        gradeDecree: 'ق-501/2022-119',
        lockedAt: '2022-07-18T10:00:00Z',
        thesisId: 'ths-salem-grad',
        thesisAr: 'تقييم المقاومة الزلزالية للمنشآت الخرسانية المسلحة في المنطقة الغربية الليبية',
        thesisEn: 'Seismic Resilience Assessment of Reinforced Concrete Structures in Western Libya',
        proposalAt: '2022-11-14T10:00:00Z',
        plagiarismPct: 9.6,
        defenseDate: '2024-06-18T10:00:00Z',
        gradDate: '2024-06-25T11:30:00Z',
        gradDecree: 'ق-جامعة/2024-218',
        trnId: 'trn-salem-grad',
        certHash: '7a4d91c2b8e05f3a19d4c7e2b0a8f5c31e9d7b5a3c1f8e6d4b2a09c8e7f6d5a4',
        certSerial: 'GRAD-2024-7A4D91',
      },
      {
        userId: 'usr-stu-nadia-grad',
        studentId: 'stu-nadia-grad',
        regNo: '2020-BA-M007',
        email: 'nadia.shaibani@alrifaq.edu.ly',
        nid: '219900707788',
        nameAr: 'نادية مفتاح الشيباني',
        nameEn: 'Nadia Muftah Al-Shaibani',
        programId: 'prog-mba',
        deptId: 'dept-ba',
        gpa: 87.5,
        earnedCredits: 30,
        enrolledTerm: 'ربيع 2020',
        enrollId: 'enr-ng-1',
        courseId: 'crs-ba601',
        gradeId: 'grd-ng-1',
        termCode: 'خريف 2020',
        midterm: 18,
        activity: 18,
        finalScore: 51.5,
        total: 87.5,
        labelAr: 'ممتاز',
        labelEn: 'Excellent',
        gradeDecree: 'ق-501/2021-045',
        lockedAt: '2021-02-10T10:00:00Z',
        thesisId: 'ths-nadia-grad',
        thesisAr: 'أثر حوكمة المخاطر الائتمانية على استدامة المحافظ الاستثمارية في المصارف الليبية',
        thesisEn: 'Impact of Credit Risk Governance on Investment Portfolio Sustainability in Libyan Banks',
        proposalAt: '2021-06-05T10:00:00Z',
        plagiarismPct: 7.8,
        defenseDate: '2023-03-12T10:00:00Z',
        gradDate: '2023-03-20T12:00:00Z',
        gradDecree: 'ق-جامعة/2023-104',
        trnId: 'trn-nadia-grad',
        certHash: '4e2f8a1c9d0b7365e4a2c8f1d9b3a7c5e1f0d8b6a4c2e9f7d5b3a1c0e8f6d4b2',
        certSerial: 'GRAD-2023-4E2F8A',
      },
    ];

    for (const al of extraAlumni) {
      if (!db.prepare('SELECT id FROM academic_programs WHERE id = ?').get(al.programId)) continue;
      db.prepare(
        `INSERT OR IGNORE INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en)
         VALUES (?, ?, ?, ?, ?, 'طالب دراسات عليا (خريج)', 'Graduate Alumnus')`
      ).run(al.userId, al.email, al.nid, al.nameAr, al.nameEn);

      db.prepare(
        `INSERT OR IGNORE INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, 'GRADUATE_STUDENT', NULL)`
      ).run(`role-${al.userId}`, al.userId);
      db.prepare(
        `INSERT OR IGNORE INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'DEPARTMENT', ?)`
      ).run(`scope-${al.userId}`, al.userId, al.deptId);

      db.prepare(
        `INSERT OR IGNORE INTO students (
           id, registration_no, user_id, program_id, current_state,
           cumulative_gpa, earned_credits, retaken_credits_used,
           academic_warnings_count, used_suspension_terms, consecutive_interrupted,
           comprehensive_exam_passed, financial_hold, enrolled_term
         ) VALUES (?, ?, ?, ?, 'GRADUATED', ?, ?, 0, 0, 0, 0, 0, 0, ?)`
      ).run(al.studentId, al.regNo, al.userId, al.programId, al.gpa, al.earnedCredits, al.enrolledTerm);

      if (db.prepare('SELECT id FROM courses WHERE id = ?').get(al.courseId)) {
        db.prepare(
          `INSERT OR IGNORE INTO course_enrollments
           (id, student_id, course_id, term_code, attempt_number, is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam)
           VALUES (?, ?, ?, ?, 1, 0, 1.5, 0, 0)`
        ).run(al.enrollId, al.studentId, al.courseId, al.termCode);

        db.prepare(
          `INSERT OR IGNORE INTO grades
           (id, enrollment_id, midterm_score, research_activity, final_exam_score, total_score, grade_label_ar, grade_label_en, is_passed, status, locked_at, decree_ref)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'LOCKED_BY_COLLEGE', ?, ?)`
        ).run(
          al.gradeId,
          al.enrollId,
          al.midterm,
          al.activity,
          al.finalScore,
          al.total,
          al.labelAr,
          al.labelEn,
          al.lockedAt,
          al.gradeDecree
        );
      }

      db.prepare(
        `INSERT OR IGNORE INTO theses
         (id, student_id, title_ar, title_en, proposal_approved_at, plagiarism_pct, is_ready_for_defense, defense_date, verdict, decree_ref)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'APPROVED_AS_IS', ?)`
      ).run(
        al.thesisId,
        al.studentId,
        al.thesisAr,
        al.thesisEn,
        al.proposalAt,
        al.plagiarismPct,
        al.defenseDate,
        al.gradDecree
      );

      if (db.prepare("SELECT id FROM users WHERE id = 'usr-supervisor'").get()) {
        db.prepare(
          `INSERT OR IGNORE INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type)
           VALUES (?, ?, 'usr-supervisor', 'PRIMARY')`
        ).run(`sup-${al.thesisId}`, al.thesisId);
      }

      db.prepare(
        `INSERT OR IGNORE INTO student_state_transitions
         (id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role, created_at)
         VALUES (?, ?, 'DEFENSE_SCHEDULED', 'GRADUATED', 'AWARD_DEGREE', ?, ?, 'usr-vp', 'UNIVERSITY_VP_ACADEMIC', ?)`
      ).run(
        al.trnId,
        al.studentId,
        al.gradDecree,
        `منح الدرجة العلمية بمعدل ${al.gpa.toFixed(2)}% بعد إجازة لجنة المناقشة.`,
        al.gradDate
      );

      db.prepare(
        `INSERT OR IGNORE INTO document_verifications
         (hash, serial_no, form_type, student_id, course_id, is_draft_watermark, decree_ref, snapshot_json, issued_by_user_id, issued_at)
         VALUES (?, ?, 'graduation_certificate', ?, NULL, 0, ?, ?, 'usr-vp', ?)`
      ).run(
        al.certHash,
        al.certSerial,
        al.studentId,
        al.gradDecree,
        JSON.stringify({
          degreeTrack: 'HIGH_DIPLOMA_MASTERS',
          cumulativeGpa: al.gpa,
          gpaMasked: false,
          earnedCredits: al.earnedCredits,
          studentState: 'GRADUATED',
          thesisTitleAr: al.thesisAr,
          thesisTitleEn: al.thesisEn,
          defenseVerdict: 'APPROVED_AS_IS',
        }),
        al.gradDate
      );
    }

    // Mark pre-seeded alumni as administratively cleared (only when untouched/unrecorded)
    const seededClearances: Array<{ studentId: string; ref: string; at: string; notes: string }> = [
      {
        studentId: 'stu-fatima',
        ref: 'CLR-GRAD-2022-001',
        at: '2022-10-03T10:00:00Z',
        notes: 'تم استيفاء إخلاء الطرف الإداري والمكتبي والبحثي لخريجة الدفعة.',
      },
      {
        studentId: 'stu-salem-grad',
        ref: 'CLR-GRAD-2024-014',
        at: '2024-06-26T09:30:00Z',
        notes: 'تم استيفاء إخلاء الطرف الإداري والمكتبي والبحثي وتسليم النسخ المجلدة.',
      },
      {
        studentId: 'stu-nadia-grad',
        ref: 'CLR-GRAD-2023-009',
        at: '2023-03-21T10:15:00Z',
        notes: 'تم استيفاء إخلاء الطرف الإداري والمكتبي والبحثي لخريجة الدفعة.',
      },
    ];
    const markSeededClearance = db.prepare(
      `UPDATE students
       SET clearance_completed = 1,
           clearance_completed_at = ?,
           clearance_decree_ref = ?,
           clearance_notes = ?,
           clearance_by_user_id = 'usr-registrar'
       WHERE id = ? AND clearance_completed = 0 AND clearance_decree_ref IS NULL`
    );
    for (const sc of seededClearances) {
      markSeededClearance.run(sc.at, sc.ref, sc.notes, sc.studentId);
    }

    // Ensure seeded graduates also hold locked passing records for all mandatory courses in their program study plans
    const extraGradCourseSeeds = [
      {
        studentId: 'stu-salem-grad',
        enrollId: 'enr-sg-2',
        gradeId: 'grd-sg-2',
        courseId: 'crs-cs601',
        termCode: 'ربيع 2022',
        midterm: 17,
        activity: 17,
        finalScore: 50,
        total: 84,
        labelAr: 'جيد جداً',
        labelEn: 'Very Good',
        lockedAt: '2022-07-18T10:00:00Z',
        decreeRef: 'ق-501/2022-120',
      },
      {
        studentId: 'stu-fatima',
        enrollId: 'enr-f-2',
        gradeId: 'grd-f-2',
        courseId: 'crs-cs602',
        termCode: 'ربيع 2021',
        midterm: 18,
        activity: 17,
        finalScore: 51,
        total: 86,
        labelAr: 'ممتاز',
        labelEn: 'Excellent',
        lockedAt: '2021-07-15T10:00:00Z',
        decreeRef: 'ق-501/2021-091',
      },
      {
        studentId: 'stu-fatima',
        enrollId: 'enr-f-3',
        gradeId: 'grd-f-3',
        courseId: 'crs-cs604',
        termCode: 'ربيع 2021',
        midterm: 18,
        activity: 18,
        finalScore: 52,
        total: 88,
        labelAr: 'ممتاز',
        labelEn: 'Excellent',
        lockedAt: '2021-07-15T10:00:00Z',
        decreeRef: 'ق-501/2021-092',
      },
    ];
    for (const eg of extraGradCourseSeeds) {
      if (
        db.prepare('SELECT id FROM students WHERE id = ?').get(eg.studentId) &&
        db.prepare('SELECT id FROM courses WHERE id = ?').get(eg.courseId)
      ) {
        db.prepare(
          `INSERT OR IGNORE INTO course_enrollments
           (id, student_id, course_id, term_code, attempt_number, is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam)
           VALUES (?, ?, ?, ?, 1, 0, 1.0, 0, 0)`
        ).run(eg.enrollId, eg.studentId, eg.courseId, eg.termCode);
        db.prepare(
          `INSERT OR IGNORE INTO grades
           (id, enrollment_id, midterm_score, research_activity, final_exam_score, total_score, grade_label_ar, grade_label_en, is_passed, status, locked_at, decree_ref)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'LOCKED_BY_COLLEGE', ?, ?)`
        ).run(
          eg.gradeId,
          eg.enrollId,
          eg.midterm,
          eg.activity,
          eg.finalScore,
          eg.total,
          eg.labelAr,
          eg.labelEn,
          eg.lockedAt,
          eg.decreeRef
        );
      }
    }
  })();

  // Seed 1 permanent archive dossier for Fatima if archive vault is empty
  const existingArchives = (
    db.prepare('SELECT COUNT(*) as cnt FROM graduated_student_archives').get() as { cnt: number }
  ).cnt;
  if (existingArchives === 0) {
    const fatimaRow = db.prepare("SELECT id FROM students WHERE id = 'stu-fatima'").get();
    const registrar = db
      .prepare("SELECT id, full_name_ar, full_name_en FROM users WHERE id = 'usr-registrar'")
      .get() as { id: string; full_name_ar: string; full_name_en: string } | undefined;

    if (fatimaRow && registrar) {
      const archiveService = new GraduatedArchiveService(db);
      const built = archiveService.buildSnapshotForStudent('stu-fatima');
      db.prepare(
        `INSERT OR IGNORE INTO graduated_student_archives (
           id, archive_ref, student_id, registration_no, national_id,
           full_name_ar, full_name_en,
           college_id, college_name_ar, college_name_en,
           department_id, department_name_ar, department_name_en,
           program_id, program_name_ar, program_name_en,
           degree_track, enrolled_term, graduation_term, graduation_date,
           cumulative_gpa, earned_credits, required_credits,
           thesis_title_ar, thesis_title_en, defense_verdict, graduation_decree_ref,
           archive_box_code, archive_location, archive_notes,
           snapshot_json, snapshot_sha256,
           archived_by_user_id, archived_by_name_ar, archived_by_name_en, archived_by_role,
           archived_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'arc-seed-fatima-0001',
        'ARC-501-2026-0001',
        built.meta.studentId,
        built.meta.registrationNo,
        built.meta.nationalId,
        built.meta.fullNameAr,
        built.meta.fullNameEn,
        built.meta.collegeId,
        built.meta.collegeNameAr,
        built.meta.collegeNameEn,
        built.meta.departmentId,
        built.meta.departmentNameAr,
        built.meta.departmentNameEn,
        built.meta.programId,
        built.meta.programNameAr,
        built.meta.programNameEn,
        built.meta.degreeTrack,
        built.meta.enrolledTerm,
        built.meta.graduationTerm,
        built.meta.graduationDate,
        built.meta.cumulativeGpa,
        built.meta.earnedCredits,
        built.meta.requiredCredits,
        built.meta.thesisTitleAr,
        built.meta.thesisTitleEn,
        built.meta.defenseVerdict,
        built.meta.graduationDecreeRef,
        'BOX-ENG-CS-2022-04',
        'أرشيف عمادة الدراسات العليا — الخزانة A · الرف 04',
        'ملف تخرج مكتمل ومطابق: كشف الدرجات النهائي، محضر لجنة المناقشة، وشهادة التخرج الموثقة برمز QR.',
        built.snapshotJson,
        built.snapshotSha256,
        registrar.id,
        registrar.full_name_ar,
        registrar.full_name_en,
        'GRAD_REGISTRAR',
        '2026-01-12T09:30:00Z',
        '2026-01-12T09:30:00Z'
      );
    }
  }
}

export function ensureAcademicTermsSeeded(db: Database.Database): void {
  const existingCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM academic_terms').get() as { cnt: number }
  ).cnt;
  if (existingCount > 0) return;

  const insertTerm = db.prepare(
    `INSERT OR IGNORE INTO academic_terms (
      id, code, academic_year, season, label_ar, label_en, sort_order,
      status, is_current, start_date, end_date,
      admissions_start, admissions_end,
      registration_start, registration_end, add_drop_end,
      suspension_deadline, withdrawal_deadline,
      classes_start, classes_end, attendance_finalize_deadline,
      final_exams_start, final_exams_end, grade_entry_deadline, grade_lock_deadline,
      periodic_report_start, periodic_report_end, defense_scheduling_deadline,
      decree_ref, notes, created_by_user_id, closed_at, closed_by_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  db.transaction(() => {
    insertTerm.run(
      'term-2025-spring',
      '2025-SPRING',
      '2024-2025',
      'SPRING',
      'ربيع 2025',
      'Spring 2025',
      20241,
      'ARCHIVED',
      0,
      '2025-02-15',
      '2025-07-25',
      '2025-01-10',
      '2025-02-10',
      '2025-02-15',
      '2025-02-28',
      '2025-03-08',
      '2025-04-15',
      '2025-05-15',
      '2025-03-01',
      '2025-06-20',
      '2025-06-25',
      '2025-06-28',
      '2025-07-12',
      '2025-07-18',
      '2025-07-22',
      '2025-04-01',
      '2025-07-15',
      '2025-07-20',
      'ق-جامعة/2025-018',
      'فصل دراسي مكتمل ومؤرشف وفق القرار 501.',
      'usr-graddir',
      '2025-07-26T12:00:00Z',
      'usr-vp'
    );

    insertTerm.run(
      'term-2025-fall',
      '2025-FALL',
      '2025-2026',
      'FALL',
      'خريف 2025',
      'Fall 2025',
      20253,
      'CLOSED',
      0,
      '2025-09-15',
      '2026-02-12',
      '2025-08-15',
      '2025-09-20',
      '2025-09-15',
      '2025-09-30',
      '2025-10-08',
      '2025-11-15',
      '2025-12-10',
      '2025-10-01',
      '2026-01-15',
      '2026-01-20',
      '2026-01-22',
      '2026-02-02',
      '2026-02-07',
      '2026-02-11',
      '2025-11-01',
      '2026-01-30',
      '2026-02-05',
      'ق-جامعة/2025-204',
      'فصل خريف 2025 منتهٍ ومقفل الدرجات.',
      'usr-graddir',
      '2026-02-13T10:30:00Z',
      'usr-vp'
    );

    const ensureFutureIso = (baseIso: string, minDaysAhead: number): string => {
      const target = new Date();
      target.setUTCHours(0, 0, 0, 0);
      target.setUTCDate(target.getUTCDate() + minDaysAhead);
      const minIso = target.toISOString().slice(0, 10);
      return baseIso >= minIso ? baseIso : minIso;
    };
    const springClassesEnd = ensureFutureIso('2026-12-22', 14);
    const springAttEnd = ensureFutureIso('2026-12-24', 18);
    const springExamsEnd = ensureFutureIso('2026-12-26', 22);
    const springGradeEntry = ensureFutureIso('2026-12-28', 25);
    const springGradeLock = ensureFutureIso('2026-12-30', 28);
    const springEnd = ensureFutureIso('2026-12-30', 30);

    insertTerm.run(
      'term-2026-spring',
      '2026-SPRING',
      '2025-2026',
      'SPRING',
      'ربيع 2026',
      'Spring 2026',
      20251,
      'EXAMS_GRADING',
      0,
      '2026-02-01',
      springEnd,
      '2026-01-05',
      '2026-02-20',
      '2026-02-05',
      '2026-02-28',
      '2026-03-10',
      '2026-06-15',
      '2026-10-30',
      '2026-03-01',
      springClassesEnd,
      springAttEnd,
      '2026-11-18',
      springExamsEnd,
      springGradeEntry,
      springGradeLock,
      '2026-05-01',
      springExamsEnd,
      springGradeEntry,
      'ق-جامعة/2026-042',
      'فصل ربيع 2026 في مرحلة استكمال الامتحانات ورصد واعتماد الدرجات النهائية.',
      'usr-graddir',
      null,
      null
    );

    insertTerm.run(
      'term-2026-summer',
      '2026-SUMMER',
      '2025-2026',
      'SUMMER',
      'صيف 2026',
      'Summer 2026',
      20252,
      'CLOSED',
      0,
      '2026-07-01',
      '2026-09-05',
      '2026-06-15',
      '2026-07-05',
      '2026-07-01',
      '2026-07-10',
      '2026-07-14',
      '2026-07-25',
      '2026-08-10',
      '2026-07-05',
      '2026-08-22',
      '2026-08-25',
      '2026-08-26',
      '2026-09-01',
      '2026-09-03',
      '2026-09-05',
      '2026-07-20',
      '2026-08-30',
      '2026-09-02',
      'ق-جامعة/2026-118',
      'فصل صيفي مكثف اختياري (منتهٍ).',
      'usr-registrar',
      '2026-09-06T09:00:00Z',
      'usr-graddir'
    );

    const fallAdmEnd = ensureFutureIso('2027-01-10', 21);
    const fallRegEnd = ensureFutureIso('2027-01-10', 21);
    const fallAddDropEnd = ensureFutureIso('2027-01-12', 25);
    const fallSuspEnd = ensureFutureIso('2027-01-10', 25);
    const fallWithdrawEnd = ensureFutureIso('2027-01-15', 30);
    const fallClassesEnd = ensureFutureIso('2027-01-15', 35);
    const fallAttEnd = ensureFutureIso('2027-01-20', 40);
    const fallExamsStart = ensureFutureIso('2027-01-18', 38);
    const fallExamsEnd = ensureFutureIso('2027-02-02', 52);
    const fallGradeEntry = ensureFutureIso('2027-02-06', 56);
    const fallGradeLock = ensureFutureIso('2027-02-12', 62);
    const fallEnd = ensureFutureIso('2027-02-15', 65);

    insertTerm.run(
      'term-2026-fall',
      '2026-FALL',
      '2026-2027',
      'FALL',
      'خريف 2026',
      'Fall 2026',
      20263,
      'IN_PROGRESS',
      1,
      '2026-09-01',
      fallEnd,
      '2026-08-01',
      fallAdmEnd,
      '2026-09-05',
      fallRegEnd,
      fallAddDropEnd,
      fallSuspEnd,
      fallWithdrawEnd,
      '2026-09-20',
      fallClassesEnd,
      fallAttEnd,
      fallExamsStart,
      fallExamsEnd,
      fallGradeEntry,
      fallGradeLock,
      '2026-10-15',
      fallExamsEnd,
      fallGradeEntry,
      'ق-جامعة/2026-215',
      'الفصل الدراسي النشط حالياً للدراسة والبحث العلمي وتقارير المتابعة.',
      'usr-graddir',
      null,
      null
    );

    insertTerm.run(
      'term-2027-spring',
      '2027-SPRING',
      '2026-2027',
      'SPRING',
      'ربيع 2027',
      'Spring 2027',
      20261,
      'ADMISSIONS_OPEN',
      0,
      '2027-02-01',
      '2027-07-15',
      '2026-11-01',
      '2027-02-15',
      '2027-02-01',
      '2027-02-22',
      '2027-03-04',
      '2027-04-10',
      '2027-05-15',
      '2027-02-20',
      '2027-06-15',
      '2027-06-20',
      '2027-06-22',
      '2027-07-05',
      '2027-07-10',
      '2027-07-14',
      '2027-04-01',
      '2027-06-30',
      '2027-07-10',
      'ق-جامعة/2026-310',
      'فصل القبول القادم المفتوح حالياً لتلقي طلبات الالتحاق بالماجستير والدكتوراه.',
      'usr-registrar',
      null,
      null
    );

    insertTerm.run(
      'term-2027-summer',
      '2027-SUMMER',
      '2026-2027',
      'SUMMER',
      'صيف 2027',
      'Summer 2027',
      20262,
      'PLANNING',
      0,
      '2027-07-10',
      '2027-09-10',
      '2027-06-15',
      '2027-07-12',
      '2027-07-10',
      '2027-07-20',
      '2027-07-24',
      '2027-08-05',
      '2027-08-20',
      '2027-07-18',
      '2027-08-28',
      '2027-09-01',
      '2027-09-02',
      '2027-09-06',
      '2027-09-08',
      '2027-09-10',
      '2027-07-25',
      '2027-09-02',
      '2027-09-05',
      null,
      'فصل صيفي اختياري قيد التخطيط للمقررات الاستدراكية والبحثية.',
      'usr-registrar',
      null,
      null
    );
  })();
}

export function ensureCoursePrerequisitesSeeded(db: Database.Database): void {
  const existing = (
    db.prepare('SELECT COUNT(*) as cnt FROM course_prerequisites').get() as { cnt: number }
  ).cnt;
  if (existing > 0) return;

  const pairs: Array<[string, string]> = [
    ['crs-cs602', 'crs-cs500'],
    ['crs-cs603', 'crs-cs500'],
    ['crs-cs604', 'crs-cs500'],
    ['crs-cs701', 'crs-cs602'],
    ['crs-cs701', 'crs-cs603'],
  ];

  const hasCourse = db.prepare('SELECT 1 FROM courses WHERE id = ?');
  const insert = db.prepare(
    'INSERT OR IGNORE INTO course_prerequisites (course_id, prerequisite_course_id) VALUES (?, ?)'
  );

  db.transaction(() => {
    for (const [courseId, prereqId] of pairs) {
      if (hasCourse.get(courseId) && hasCourse.get(prereqId)) {
        insert.run(courseId, prereqId);
      }
    }
  })();
}

export function ensureTransferEquivalenciesSeeded(db: Database.Database): void {
  const existing = (
    db.prepare('SELECT COUNT(*) as cnt FROM credit_transfer_equivalencies').get() as { cnt: number }
  ).cnt;
  if (existing > 0) return;

  const hasStudent = db.prepare('SELECT 1 FROM students WHERE id = ?');
  const hasCourse = db.prepare('SELECT 1 FROM courses WHERE id = ?');
  const hasUser = db.prepare('SELECT 1 FROM users WHERE id = ?');
  if (!hasUser.get('usr-registrar') || !hasUser.get('usr-dept-head-cs')) return;

  const insert = db.prepare(`
    INSERT OR IGNORE INTO credit_transfer_equivalencies (
      id, student_id, source_institution_ar, source_institution_en, source_country,
      source_program, source_course_code, source_course_title_ar, source_course_title_en,
      source_credits, source_grade, source_completion_year, equivalent_course_id,
      credited_hours, syllabus_match_pct, status, decree_ref, committee_notes, rejection_reason,
      submitted_by_user_id, submitted_by_role, reviewed_by_user_id, reviewed_by_role, reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    if (hasStudent.get('stu-tareq') && hasCourse.get('crs-cs602')) {
      insert.run(
        'teq-seed-1',
        'stu-tareq',
        'جامعة طرابلس — كلية تقنية المعلومات',
        'University of Tripoli — Faculty of IT',
        'Libya',
        'M.Sc. Computer Engineering',
        'CE-612',
        'خوارزميات موزعة وأنظمة متقدمة',
        'Distributed Algorithms & Advanced Systems',
        3,
        84.0,
        '2025',
        'crs-cs602',
        3,
        88,
        'UNDER_DEPT_REVIEW',
        null,
        'تطابق 88% من المفردات العلمية؛ محال إلى منسق القسم لإقرار المعادلة النهائية وفق القرار 501.',
        null,
        'usr-registrar',
        'GRAD_REGISTRAR',
        null,
        null,
        null
      );
    }

    if (hasStudent.get('stu-mohammed') && hasCourse.get('crs-cs603')) {
      insert.run(
        'teq-seed-2',
        'stu-mohammed',
        'جامعة بنغازي — الدراسات العليا',
        'University of Benghazi — Graduate Studies',
        'Libya',
        'M.Sc. Data & Intelligent Systems',
        'AI-605',
        'تمثيل المعرفة والاستدلال الآلي',
        'Knowledge Representation & Automated Reasoning',
        3,
        79.5,
        '2025',
        'crs-cs603',
        3,
        82,
        'PENDING',
        null,
        'تطابق 82% وتوصيف المقرر مرفق بملف القبول للمراجعة.',
        null,
        'usr-registrar',
        'GRAD_REGISTRAR',
        null,
        null,
        null
      );
    }

    if (hasStudent.get('stu-omar') && hasCourse.get('crs-cs604')) {
      insert.run(
        'teq-seed-3',
        'stu-omar',
        'جامعة الزاوية — قسم الحاسوب',
        'University of Zawia — Computer Science',
        'Libya',
        'High Diploma in Computing',
        'CS-522',
        'تأمين الشبكات السحابية',
        'Cloud Network Security',
        3,
        64.0,
        '2024',
        'crs-cs604',
        3,
        80,
        'REJECTED',
        'ق-لجنة-معادلة/2025-19',
        'مرفوض لتدني الدرجة المحولة (64%) عن الحد اللائحي المطلوب لمعادلة مقررات الدراسات العليا (70% فأعلى).',
        'الدرجة في المقرر المحول (64%) أقل من الحد الأدنى المطلوب لمعادلة المقررات (70%) وفق القرار رقم (501).',
        'usr-registrar',
        'GRAD_REGISTRAR',
        'usr-dept-head-cs',
        'HEAD_OF_DEPARTMENT',
        '2025-10-12T10:30:00Z'
      );
    }
  })();
}

export function ensureFacultyAdminDutiesSeeded(db: Database.Database): void {
  const existing = (
    db.prepare('SELECT COUNT(*) as cnt FROM faculty_admin_duties').get() as { cnt: number }
  ).cnt;
  if (existing > 0) return;

  const hasUser = db.prepare('SELECT 1 FROM users WHERE id = ?');
  const insert = db.prepare(`
    INSERT OR IGNORE INTO faculty_admin_duties (
      id, user_id, duty_type, title_ar, title_en, course_equivalent_load,
      weekly_hours, decree_ref, start_date, end_date, is_active, notes, assigned_by_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    if (hasUser.get('usr-dean-eng') && hasUser.get('usr-vp')) {
      insert.run(
        'fad-seed-1',
        'usr-dean-eng',
        'COLLEGE_DEAN',
        'عميد كلية الهندسة ورئيس لجنة الدراسات العليا بالكلية',
        'Dean of Engineering & College Graduate Studies Chair',
        1.0,
        10,
        'DEC-501-ADM-2025-12',
        '2025-09-01',
        null,
        1,
        'يُحتسب بمقدار معادل مقرر دراسي واحد ضمن النصاب اللائحي لأعضاء هيئة التدريس.',
        'usr-vp'
      );
    }

    if (hasUser.get('usr-dept-head-cs') && hasUser.get('usr-dean-eng')) {
      insert.run(
        'fad-seed-2',
        'usr-dept-head-cs',
        'GRAD_COORDINATOR',
        'رئيس قسم علوم الحاسوب وتقنية المعلومات',
        'Head of Computer Science & IT Department',
        1.0,
        6,
        'DEC-501-ADM-2025-19',
        '2025-09-01',
        null,
        1,
        'إدارة لجان المعادلة، الجداول الدراسية، ومتابعة التقارير الدورية لطلبة القسم.',
        'usr-dean-eng'
      );
    }

    if (hasUser.get('usr-coord-ba') && hasUser.get('usr-dean-bus')) {
      insert.run(
        'fad-seed-3',
        'usr-coord-ba',
        'QA_COMMITTEE',
        'عضو لجنة الجودة والاعتماد الأكاديمي بكلية الإدارة',
        'Member of College Quality Assurance & Accreditation Committee',
        0.5,
        4,
        'DEC-501-ADM-2026-04',
        '2026-01-15',
        null,
        1,
        'مهام مراجعة ملفات الاعتماد البرامجي وتوثيق مؤشرات الأداء.',
        'usr-dean-bus'
      );
    }
  })();
}

export function ensureStudentRegistrySavedViewsSeeded(db: Database.Database): void {
  const existing = (
    db.prepare('SELECT COUNT(*) as cnt FROM student_registry_saved_views').get() as { cnt: number }
  ).cnt;
  if (existing > 0) return;

  const alreadyMutated = db
    .prepare(
      `SELECT 1 FROM audit_logs WHERE entity_type = 'StudentRegistrySavedView' LIMIT 1`
    )
    .get();
  if (alreadyMutated) return;

  const hasUser = db.prepare('SELECT 1 FROM users WHERE id = ?');
  const hasCollege = db.prepare('SELECT 1 FROM colleges WHERE id = ?');
  const hasDept = db.prepare('SELECT 1 FROM departments WHERE id = ?');
  const insert = db.prepare(`
    INSERT OR IGNORE INTO student_registry_saved_views (
      id, user_id, name, college_id, department_id, state_filter
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  const targetUsers = ['usr-graddir', 'usr-registrar', 'usr-vp'];
  db.transaction(() => {
    for (const uid of targetUsers) {
      if (!hasUser.get(uid)) continue;
      if (hasCollege.get('col-eng') && hasDept.get('dept-cs')) {
        insert.run(
          `sv-seed-cs-cw-${uid}`,
          uid,
          'الحاسوب · مقررات نشطة',
          'col-eng',
          'dept-cs',
          'ACTIVE_COURSEWORK'
        );
      }
      if (hasCollege.get('col-eng')) {
        insert.run(
          `sv-seed-eng-res-${uid}`,
          uid,
          'الهندسة · بحث نشط',
          'col-eng',
          '',
          'ACTIVE_RESEARCH'
        );
      }
      insert.run(`sv-seed-grad-${uid}`, uid, 'الخريجون المعتمدون', '', '', 'GRADUATED');
    }
  })();
}

export function ensureAdvisingMeetingsSeeded(db: Database.Database): void {
  const existing = (
    db.prepare('SELECT COUNT(*) as cnt FROM advising_meeting_logs').get() as { cnt: number }
  ).cnt;
  if (existing > 0) return;

  const mutated = db
    .prepare(`SELECT 1 FROM audit_logs WHERE entity_type = 'AdvisingMeetingLog' LIMIT 1`)
    .get();
  if (mutated) return;

  const hasStudent = db.prepare('SELECT id FROM students WHERE id = ?');
  const hasThesis = db.prepare('SELECT id FROM theses WHERE student_id = ?');
  const hasUser = db.prepare('SELECT id FROM users WHERE id = ?');

  const fallbackAdvisor = hasUser.get('usr-supervisor')
    ? 'usr-supervisor'
    : hasUser.get('usr-graddir')
      ? 'usr-graddir'
      : null;
  if (!fallbackAdvisor) return;

  const insert = db.prepare(`
    INSERT OR IGNORE INTO advising_meeting_logs (
      id, student_id, thesis_id, advisor_user_id, session_type, delivery_mode,
      meeting_date, duration_minutes, next_compliance_due_date, compliance_outcome,
      topics_ar, topics_en, action_items_ar, action_items_en, decree_ref,
      student_acknowledged_at, created_by_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const today = new Date();
  const isoOffset = (days: number) => {
    const d = new Date(today.getTime() + days * 86400000);
    return d.toISOString().slice(0, 10);
  };

  db.transaction(() => {
    if (hasStudent.get('stu-mohammed')) {
      const ths = hasThesis.get('stu-mohammed') as { id: string } | undefined;
      insert.run(
        'adv-seed-moh-1',
        'stu-mohammed',
        ths?.id ?? null,
        fallbackAdvisor,
        'THESIS_SUPERVISION',
        'IN_PERSON',
        isoOffset(-12),
        60,
        isoOffset(18),
        'ON_TRACK',
        'مراجعة فصل المنهجية ونتائج تجارب المحاكاة الموزعة',
        'Review methodology chapter and distributed consensus benchmark results',
        'استكمال كتابة الفصل الرابع قبل جلسة المتابعة القادمة',
        'Finalize Chapter 4 draft prior to next Decree 501 check-in',
        'DEC-501-ADV-2026-01',
        new Date(today.getTime() - 10 * 86400000).toISOString(),
        fallbackAdvisor
      );
    }

    if (hasStudent.get('stu-omar')) {
      const ths = hasThesis.get('stu-omar') as { id: string } | undefined;
      const advisorId = hasUser.get('usr-prof-dual') ? 'usr-prof-dual' : fallbackAdvisor;
      insert.run(
        'adv-seed-omar-1',
        'stu-omar',
        ths?.id ?? null,
        advisorId,
        'REVISION_REVIEW',
        'HYBRID',
        isoOffset(-25),
        45,
        isoOffset(5),
        'NEEDS_FOLLOWUP',
        'متابعة التعديلات الطفيفة المطلوبة من لجنة الفايفا وتدقيق المراجع',
        'Follow up on minor viva revisions and bibliography audit',
        'تسليم النسخة المعدلة للمشرف خلال 5 أيام لاستيفاء مهلة القرار 501',
        'Submit revised manuscript within 5 days to meet Decree 501 deadline',
        'DEC-501-ADV-2026-02',
        null,
        advisorId
      );
    }

    if (hasStudent.get('stu-tareq')) {
      const advisorId = hasUser.get('usr-dept-head-cs') ? 'usr-dept-head-cs' : fallbackAdvisor;
      insert.run(
        'adv-seed-tareq-1',
        'stu-tareq',
        null,
        advisorId,
        'COURSEWORK_ADVISING',
        'IN_PERSON',
        isoOffset(-40),
        30,
        isoOffset(-5),
        'AT_RISK',
        'إرشاد أكاديمي حول خطة المقررات الاستدراكية والتزام الحضور',
        'Coursework advising covering remedial progression and attendance compliance',
        'مراجعة المرشد فورياً لوضع خطة تعويض قبل اختبارات الفصل',
        'Schedule immediate follow-up session before term examinations',
        'DEC-501-ADV-2026-03',
        null,
        advisorId
      );
    }
  })();
}

export function ensureExamDefenseSchedulesSeeded(db: Database.Database): void {
  const roomsCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM campus_rooms').get() as { cnt: number }
  ).cnt;
  const schedulesCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM exam_defense_schedules').get() as { cnt: number }
  ).cnt;
  const mutated = db
    .prepare(
      `SELECT 1 FROM audit_logs WHERE entity_type IN ('CampusRoom', 'ExamDefenseSchedule') LIMIT 1`
    )
    .get();

  const hasCollege = db.prepare('SELECT id FROM colleges WHERE id = ?');
  const hasDept = db.prepare('SELECT id FROM departments WHERE id = ?');
  const hasUser = db.prepare('SELECT id FROM users WHERE id = ?');
  const hasStudent = db.prepare('SELECT id FROM students WHERE id = ?');
  const hasThesis = db.prepare('SELECT id FROM theses WHERE student_id = ?');

  if (roomsCount === 0 && !mutated) {
    const insertRoom = db.prepare(`
      INSERT OR IGNORE INTO campus_rooms (
        id, code, name_ar, name_en, building_ar, building_en, room_type, floor_label, equipment_json, notes,
        college_id, capacity, is_virtual, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    const engCol = hasCollege.get('col-eng') ? 'col-eng' : null;
    const busCol = hasCollege.get('col-bus') ? 'col-bus' : null;
    db.transaction(() => {
      insertRoom.run(
        'rm-viva-main',
        'HALL-PG-01',
        'مدرج الدراسات العليا الرئيسي (أ)',
        'Main Postgraduate Viva Auditorium A',
        'مبنى العمادة المركزي',
        'Central Graduate Deanship Building',
        'DEFENSE_HALL',
        'الطابق الأرضي / Ground Floor',
        JSON.stringify(['PROJECTOR', 'AUDIO_SYSTEM', 'VIDEO_CONF', 'LIVE_STREAM', 'SMART_PODIUM']),
        'مجهز لبث مناقشات الدكتوراه والماجستير ومشاركة الممتحنين الخارجيين',
        null,
        80,
        0
      );
      insertRoom.run(
        'rm-eng-sem1',
        'ENG-SEM-102',
        'قاعة السيمينار والمناقشات - الهندسة',
        'Engineering Seminar & Defense Hall 102',
        'مجمع كلية الهندسة والتقنية',
        'Engineering & IT Complex',
        'DEFENSE_HALL',
        'الطابق الأول / First Floor',
        JSON.stringify(['PROJECTOR', 'AUDIO_SYSTEM', 'VIDEO_CONF', 'WHITEBOARD']),
        'مخصصة لمناقشات الماجستير وحلقات السيمينار العلمية',
        engCol,
        35,
        0
      );
      insertRoom.run(
        'rm-cs-lab2',
        'CS-EXM-204',
        'قاعة الامتحانات الذكية - الحاسوب',
        'Computer Science Exam Lab 204',
        'جناح علوم الحاسوب',
        'Computer Science Wing',
        'LAB',
        'الطابق الثاني / Second Floor',
        JSON.stringify(['PROJECTOR', 'WHITEBOARD', 'AUDIO_SYSTEM']),
        'قاعة حاسوب وامتحانات شاملة ومقررات الدراسات العليا',
        engCol,
        28,
        0
      );
      insertRoom.run(
        'rm-bus-res1',
        'BUS-SEM-105',
        'قاعة البحوث - العلوم الإدارية',
        'Business Research & Exam Room 105',
        'مبنى العلوم الاقتصادية',
        'Economics & Management Building',
        'LECTURE_HALL',
        'الطابق الأول / First Floor',
        JSON.stringify(['PROJECTOR', 'WHITEBOARD']),
        'قاعة محاضرات دراسات عليا وامتحانات تحريرية',
        busCol,
        30,
        0
      );
      insertRoom.run(
        'rm-virtual-01',
        'V-HALL-01',
        'القاعة الافتراضية للممتحنين الخارجيين',
        'Virtual Viva & External Examiner Room',
        'بوابة الاجتماعات الأكاديمية',
        'Academic Video Conference Bridge',
        'VIRTUAL',
        'منصة البث الأكاديمي / Cloud Bridge',
        JSON.stringify(['VIDEO_CONF', 'LIVE_STREAM', 'AUDIO_SYSTEM']),
        'قناة مناقشات هجينة وافتراضية للممتحنين من خارج المدينة',
        null,
        100,
        1
      );
    })();
  }

  if (schedulesCount === 0 && !mutated) {
    const creator = hasUser.get('usr-graddir')
      ? 'usr-graddir'
      : (db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string } | undefined)?.id;
    if (!creator) return;

    const engCol = hasCollege.get('col-eng') ? 'col-eng' : null;
    const csDept = hasDept.get('dept-cs') ? 'dept-cs' : null;
    const today = new Date();
    const isoOffset = (days: number) =>
      new Date(today.getTime() + days * 86400000).toISOString().slice(0, 10);

    const insertSched = db.prepare(`
      INSERT OR IGNORE INTO exam_defense_schedules (
        id, event_type, status, term_code, title_ar, title_en, room_id,
        college_id, department_id, student_id, thesis_id, course_id,
        lead_faculty_user_id, event_date, start_time, end_time,
        expected_attendees, decree_ref, notes, created_by_user_id
      ) VALUES (?, ?, 'SCHEDULED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    db.transaction(() => {
      if (hasStudent.get('stu-fatima')) {
        const ths = hasThesis.get('stu-fatima') as { id: string } | undefined;
        const facultyId = hasUser.get('usr-supervisor') ? 'usr-supervisor' : creator;
        insertSched.run(
          'eds-seed-viva-fatima',
          'THESIS_VIVA',
          'خريف 2026',
          'مناقشة رسالة ماجستير: فاطمة علي السنوسي',
          'M.Sc. Viva Defense: Fatima Ali Al-Sanousi',
          'rm-viva-main',
          engCol,
          csDept,
          'stu-fatima',
          ths?.id ?? null,
          null,
          facultyId,
          isoOffset(7),
          '10:00',
          '12:30',
          40,
          'DEC-501-VIVA-2026-11',
          'جلسة علنية بحضور الممتحن الخارجي وفق القرار 501',
          creator
        );
      }

      if (hasStudent.get('stu-salma')) {
        const facultyId = hasUser.get('usr-prof-dual') ? 'usr-prof-dual' : creator;
        insertSched.run(
          'eds-seed-comp-salma',
          'COMPREHENSIVE_EXAM',
          'خريف 2026',
          'الامتحان الشامل للدكتوراه: سالمة عبد السلام الفيتوري',
          'Ph.D. Comprehensive Examination: Salma Abdulsalam Al-Fitori',
          'rm-eng-sem1',
          engCol,
          csDept,
          'stu-salma',
          null,
          null,
          facultyId,
          isoOffset(10),
          '09:00',
          '12:00',
          12,
          'DEC-501-COMP-2026-04',
          'الجلسة التحريرية والشفهية للامتحان الشامل',
          creator
        );
      }
    })();
  }
}

export function ensureCurrentTermSectionAttendanceSeeded(db: Database.Database): void {
  const currentTermRow = db
    .prepare(
      `SELECT label_ar FROM academic_terms WHERE is_current = 1 ORDER BY sort_order DESC LIMIT 1`
    )
    .get() as { label_ar: string } | undefined;
  const termCode = currentTermRow?.label_ar || 'خريف 2026';

  const existingForTerm = (
    db
      .prepare('SELECT COUNT(*) as cnt FROM attendance_sessions WHERE term_code = ?')
      .get(termCode) as { cnt: number }
  ).cnt;
  if (existingForTerm > 0) return;

  const mutated = db
    .prepare(
      `SELECT 1 FROM audit_logs WHERE entity_type = 'AttendanceSession' AND entity_id LIKE 'att-sess-f26-%' LIMIT 1`
    )
    .get();
  if (mutated) return;

  const hasCourse = db.prepare('SELECT id, instructor_user_id FROM courses WHERE id = ?');
  const hasStudent = db.prepare('SELECT id FROM students WHERE id = ?');
  const hasUser = db.prepare('SELECT id FROM users WHERE id = ?');

  const cs602 = hasCourse.get('crs-cs602') as { id: string; instructor_user_id: string | null } | undefined;
  const cs603 = hasCourse.get('crs-cs603') as { id: string; instructor_user_id: string | null } | undefined;
  const ce601 = hasCourse.get('crs-ce601') as { id: string; instructor_user_id: string | null } | undefined;
  const ba601 = hasCourse.get('crs-ba601') as { id: string; instructor_user_id: string | null } | undefined;

  if (!cs602 || !cs603) return;

  const fallbackUser = (db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string } | undefined)?.id;
  if (!fallbackUser) return;

  const resolveOpener = (preferred: string | null | undefined) =>
    preferred && hasUser.get(preferred) ? preferred : fallbackUser;

  const ensureEnrollment = (
    enrId: string,
    gradeId: string,
    studentId: string,
    courseId: string,
    sectionCode: string,
    absencePct: number
  ): string | null => {
    if (!hasStudent.get(studentId)) return null;
    const existing = db
      .prepare(
        `SELECT id FROM course_enrollments
         WHERE student_id = ? AND course_id = ? AND term_code = ?
         LIMIT 1`
      )
      .get(studentId, courseId, termCode) as { id: string } | undefined;
    if (existing) return existing.id;

    db.prepare(
      `INSERT OR IGNORE INTO course_enrollments (
         id, student_id, course_id, term_code, section_code, attempt_number,
         is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam
       ) VALUES (?, ?, ?, ?, ?, 1, 0, ?, 0, 0)`
    ).run(enrId, studentId, courseId, termCode, sectionCode, absencePct);
    db.prepare(
      `INSERT OR IGNORE INTO grades (id, enrollment_id, status) VALUES (?, ?, 'DRAFT')`
    ).run(gradeId, enrId);
    return enrId;
  };

  db.transaction(() => {
    const enrNizarCs602A = ensureEnrollment('enr-f26-cs602-a1', 'grd-f26-cs602-a1', 'stu-nizar', 'crs-cs602', 'SEC-A', 0);
    const enrLailaCs602B = ensureEnrollment('enr-f26-cs602-b1', 'grd-f26-cs602-b1', 'stu-laila', 'crs-cs602', 'SEC-B', 16.67);
    const enrMohCs602B = ensureEnrollment('enr-f26-cs602-b2', 'grd-f26-cs602-b2', 'stu-mohammed', 'crs-cs602', 'SEC-B', 16.67);
    const enrLailaCs603A = ensureEnrollment('enr-f26-cs603-a1', 'grd-f26-cs603-a1', 'stu-laila', 'crs-cs603', 'SEC-A', 21.43);
    const enrNizarCs603A = ensureEnrollment('enr-f26-cs603-a2', 'grd-f26-cs603-a2', 'stu-nizar', 'crs-cs603', 'SEC-A', 21.43);
    const enrAminaCe601A = ce601
      ? ensureEnrollment('enr-f26-ce601-a1', 'grd-f26-ce601-a1', 'stu-amina', 'crs-ce601', 'SEC-A', 16.67)
      : null;
    const enrOmarBa601A = ba601
      ? ensureEnrollment('enr-f26-ba601-a1', 'grd-f26-ba601-a1', 'stu-omar', 'crs-ba601', 'SEC-A', 0)
      : null;

    const insertSess = db.prepare(`
      INSERT OR IGNORE INTO attendance_sessions (
        id, course_id, term_code, section_code, session_number, session_type,
        topic_ar, topic_en, opened_by_user_id, session_secret,
        rotation_seconds, late_grace_minutes, status, opened_at, finalized_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 30, 15, 'FINALIZED', ?, ?)
    `);

    const insertRec = db.prepare(`
      INSERT OR IGNORE INTO attendance_records (
        id, session_id, enrollment_id, student_id, status,
        check_in_method, verification_flag, checked_in_at, marked_by_user_id, notes
      ) VALUES (?, ?, ?, ?, ?, ?, 'VERIFIED', ?, ?, ?)
    `);

    const csOpener = resolveOpener(cs602.instructor_user_id);
    const ceOpener = resolveOpener(ce601?.instructor_user_id);
    const baOpener = resolveOpener(ba601?.instructor_user_id);

    // 1. CS602 SEC-A: High steady attendance (100% -> 0% absence, NORMAL)
    if (enrNizarCs602A) {
      const dates = ['2026-09-22', '2026-09-29', '2026-10-06', '2026-10-13', '2026-10-20', '2026-10-27'];
      dates.forEach((d, idx) => {
        const num = idx + 1;
        const sid = `att-sess-f26-cs602-a-${num}`;
        insertSess.run(
          sid,
          'crs-cs602',
          termCode,
          'SEC-A',
          num,
          idx % 3 === 2 ? 'LAB' : 'LECTURE',
          `موزعة الشعبة أ — المحاضرة ${num}`,
          `Distributed Systems SEC-A · Session ${num}`,
          csOpener,
          `seed-f26-cs602-a-${num}`,
          `${d}T09:00:00.000Z`,
          `${d}T10:30:00.000Z`
        );
        insertRec.run(
          `att-rec-f26-cs602-a-${num}-1`,
          sid,
          enrNizarCs602A,
          'stu-nizar',
          idx === 4 ? 'LATE' : 'PRESENT',
          'SESSION_QR',
          `${d}T09:05:00.000Z`,
          csOpener,
          null
        );
      });
    }

    // 2. CS602 SEC-B: Approaching 25% absence barrier (16.67% absence = 83.33% attendance)
    if (enrLailaCs602B && enrMohCs602B) {
      const cs602BSessions: Array<{ date: string; laila: 'PRESENT' | 'LATE' | 'ABSENT'; moh: 'PRESENT' | 'LATE' | 'ABSENT' }> = [
        { date: '2026-09-23', laila: 'PRESENT', moh: 'PRESENT' },
        { date: '2026-09-30', laila: 'PRESENT', moh: 'LATE' },
        { date: '2026-10-07', laila: 'ABSENT', moh: 'PRESENT' },
        { date: '2026-10-14', laila: 'PRESENT', moh: 'PRESENT' },
        { date: '2026-10-21', laila: 'PRESENT', moh: 'ABSENT' },
        { date: '2026-10-28', laila: 'PRESENT', moh: 'PRESENT' },
      ];
      cs602BSessions.forEach((row, idx) => {
        const num = idx + 1;
        const sid = `att-sess-f26-cs602-b-${num}`;
        insertSess.run(
          sid,
          'crs-cs602',
          termCode,
          'SEC-B',
          num,
          'LECTURE',
          `موزعة الشعبة ب — المحاضرة ${num}`,
          `Distributed Systems SEC-B · Session ${num}`,
          csOpener,
          `seed-f26-cs602-b-${num}`,
          `${row.date}T11:00:00.000Z`,
          `${row.date}T12:30:00.000Z`
        );
        insertRec.run(
          `att-rec-f26-cs602-b-${num}-1`,
          sid,
          enrLailaCs602B,
          'stu-laila',
          row.laila,
          row.laila === 'ABSENT' ? 'MANUAL' : 'SESSION_QR',
          row.laila === 'ABSENT' ? null : `${row.date}T11:04:00.000Z`,
          csOpener,
          null
        );
        insertRec.run(
          `att-rec-f26-cs602-b-${num}-2`,
          sid,
          enrMohCs602B,
          'stu-mohammed',
          row.moh,
          row.moh === 'ABSENT' ? 'MANUAL' : 'SESSION_QR',
          row.moh === 'ABSENT' ? null : `${row.date}T11:06:00.000Z`,
          csOpener,
          null
        );
      });
    }

    // 3. CS603 SEC-A: Close to 25% absence barrier (7 sessions, 11/14 present = 78.57% att / 21.43% absence)
    if (enrLailaCs603A && enrNizarCs603A) {
      const cs603ASessions: Array<{ date: string; laila: 'PRESENT' | 'LATE' | 'ABSENT'; nizar: 'PRESENT' | 'LATE' | 'ABSENT' }> = [
        { date: '2026-09-24', laila: 'PRESENT', nizar: 'PRESENT' },
        { date: '2026-10-01', laila: 'PRESENT', nizar: 'ABSENT' },
        { date: '2026-10-08', laila: 'PRESENT', nizar: 'PRESENT' },
        { date: '2026-10-15', laila: 'ABSENT', nizar: 'PRESENT' },
        { date: '2026-10-22', laila: 'PRESENT', nizar: 'LATE' },
        { date: '2026-10-29', laila: 'PRESENT', nizar: 'ABSENT' },
        { date: '2026-11-05', laila: 'PRESENT', nizar: 'PRESENT' },
      ];
      cs603ASessions.forEach((row, idx) => {
        const num = idx + 1;
        const sid = `att-sess-f26-cs603-a-${num}`;
        insertSess.run(
          sid,
          'crs-cs603',
          termCode,
          'SEC-A',
          num,
          idx % 2 === 1 ? 'SEMINAR' : 'LECTURE',
          `تعلم الآلة الشعبة أ — الجلسة ${num}`,
          `Machine Learning SEC-A · Session ${num}`,
          resolveOpener(cs603.instructor_user_id),
          `seed-f26-cs603-a-${num}`,
          `${row.date}T10:00:00.000Z`,
          `${row.date}T11:30:00.000Z`
        );
        insertRec.run(
          `att-rec-f26-cs603-a-${num}-1`,
          sid,
          enrLailaCs603A,
          'stu-laila',
          row.laila,
          row.laila === 'ABSENT' ? 'MANUAL' : 'SESSION_QR',
          row.laila === 'ABSENT' ? null : `${row.date}T10:03:00.000Z`,
          resolveOpener(cs603.instructor_user_id),
          null
        );
        insertRec.run(
          `att-rec-f26-cs603-a-${num}-2`,
          sid,
          enrNizarCs603A,
          'stu-nizar',
          row.nizar,
          row.nizar === 'ABSENT' ? 'MANUAL' : 'SIX_DIGIT_CODE',
          row.nizar === 'ABSENT' ? null : `${row.date}T10:08:00.000Z`,
          resolveOpener(cs603.instructor_user_id),
          null
        );
      });
    }

    // 4. CE601 SEC-A: Civil Engineering (6 sessions, 5 present + 1 absent = 83.33% att / 16.67% absence)
    if (enrAminaCe601A) {
      const ceDates = ['2026-09-22', '2026-09-29', '2026-10-06', '2026-10-13', '2026-10-20', '2026-10-27'];
      ceDates.forEach((d, idx) => {
        const num = idx + 1;
        const status = idx === 4 ? 'ABSENT' : 'PRESENT';
        const sid = `att-sess-f26-ce601-a-${num}`;
        insertSess.run(
          sid,
          'crs-ce601',
          termCode,
          'SEC-A',
          num,
          'LECTURE',
          `تحليل المنشآت الشعبة أ — المحاضرة ${num}`,
          `Concrete Analysis SEC-A · Session ${num}`,
          ceOpener,
          `seed-f26-ce601-a-${num}`,
          `${d}T08:30:00.000Z`,
          `${d}T10:00:00.000Z`
        );
        insertRec.run(
          `att-rec-f26-ce601-a-${num}-1`,
          sid,
          enrAminaCe601A,
          'stu-amina',
          status,
          status === 'ABSENT' ? 'MANUAL' : 'SESSION_QR',
          status === 'ABSENT' ? null : `${d}T08:34:00.000Z`,
          ceOpener,
          null
        );
      });
    }

    // 5. BA601 SEC-A: Business Admin (6 sessions, 6/6 present = 100% att / 0% absence)
    if (enrOmarBa601A) {
      const baDates = ['2026-09-24', '2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22', '2026-10-29'];
      baDates.forEach((d, idx) => {
        const num = idx + 1;
        const sid = `att-sess-f26-ba601-a-${num}`;
        insertSess.run(
          sid,
          'crs-ba601',
          termCode,
          'SEC-A',
          num,
          'SEMINAR',
          `الإدارة الاستراتيجية الشعبة أ — الجلسة ${num}`,
          `Strategic Mgmt SEC-A · Session ${num}`,
          baOpener,
          `seed-f26-ba601-a-${num}`,
          `${d}T13:00:00.000Z`,
          `${d}T14:30:00.000Z`
        );
        insertRec.run(
          `att-rec-f26-ba601-a-${num}-1`,
          sid,
          enrOmarBa601A,
          'stu-omar',
          idx === 2 ? 'LATE' : 'PRESENT',
          'SESSION_QR',
          `${d}T13:05:00.000Z`,
          baOpener,
          null
        );
      });
    }
  })();
}

export function ensureAnnouncementsSeeded(db: Database.Database): void {
  const countRow = db
    .prepare('SELECT COUNT(*) as c FROM announcements')
    .get() as { c: number } | undefined;
  if ((countRow?.c ?? 0) > 0) return;

  const hasUser = db.prepare('SELECT id FROM users WHERE id = ?');
  const hasCol = db.prepare('SELECT id FROM colleges WHERE id = ?');
  const hasDept = db.prepare('SELECT id FROM departments WHERE id = ?');

  const insertAnn = db.prepare(`
    INSERT OR IGNORE INTO announcements (
      id, title_ar, title_en, body_ar, body_en,
      category, priority, scope_level,
      target_college_id, target_department_id, target_audience,
      is_pinned, decree_ref, publish_at, expires_at, is_archived,
      created_by_user_id, created_by_role, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    if (hasUser.get('usr-graddir')) {
      insertAnn.run(
        'ann-univ-decree501-cal',
        'تعميم بدء الفصل الدراسي خريف 2026 وضوابط القرار رقم (501)',
        'Fall 2026 Semester Launch & Decree No. (501) Academic Compliance Notice',
        'تؤكد إدارة الدراسات العليا على التزام جميع الأقسام العلمية وطلبة الماجستير والدكتوراه بمواعيد تسجيل المقررات ونسبة الحضور الدنيا (75%) وتحديث خطط البحث الفصلية وفق لائحة الدراسات العليا رقم (501).',
        'Graduate Studies Administration reminds all academic departments and M.Sc./Ph.D. candidates to complete course registration, maintain the mandatory 75% minimum attendance threshold, and submit term research updates in compliance with Decree No. (501).',
        'DECREE',
        'URGENT',
        'UNIVERSITY',
        null,
        null,
        'ALL',
        1,
        'ق-501/2026-01',
        '2026-09-15T08:00:00.000Z',
        '2027-02-28T23:59:59.000Z',
        'usr-graddir',
        'UNIVERSITY_GRAD_DIRECTOR',
        '2026-09-15T08:00:00.000Z',
        '2026-09-15T08:00:00.000Z'
      );
    }

    if (hasUser.get('usr-dean-eng') && hasCol.get('col-eng')) {
      insertAnn.run(
        'ann-col-eng-grades',
        'جدول رصد واعتماد درجات المقررات بكلية الهندسة وتقنية المعلومات',
        'Course Grade Submission & College Lock Window — College of Engineering & IT',
        'يرجى من السادة أعضاء هيئة التدريس ورؤساء الأقسام استكمال رصد نتائج أعمال الفصل والامتحانات النهائية واعتمادها إلكترونياً تمهيداً للإقفال النهائي من عمادة الكلية قبل نهاية المدة المحددة في التقويم الأكاديمي.',
        'Course instructors and department heads within the College of Engineering & IT are requested to finalize term coursework and final examination grades for department review prior to college-level locking.',
        'DEADLINE',
        'IMPORTANT',
        'COLLEGE',
        'col-eng',
        null,
        'FACULTY',
        1,
        'ع-هند/2026-14',
        '2026-10-18T09:30:00.000Z',
        '2027-03-15T23:59:59.000Z',
        'usr-dean-eng',
        'COLLEGE_DEAN_GRAD_CHAIR',
        '2026-10-18T09:30:00.000Z',
        '2026-10-18T09:30:00.000Z'
      );
    }

    if (hasUser.get('usr-dept-head-cs') && hasCol.get('col-eng') && hasDept.get('dept-cs')) {
      insertAnn.run(
        'ann-dept-cs-defense',
        'موعد جلسة العرض البحثي ولجان المناقشة — قسم إدارة المشاريع الهندسية',
        'Research Seminar & Thesis Defense Committee Schedule — Dept. of Engineering Project Management',
        'يدعو قسم إدارة المشاريع الهندسية طلبة مرحلة البحث والأطروحة إلى تسليم تقارير التقدم نصف السنوية ونسب الفحص الإلكتروني للاستلال قبل موعد اجتماع مجلس القسم العلمي القادم للنظر في تشكيل لجان المناقشة.',
        'The Department of Engineering Project Management invites research-stage candidates to submit semi-annual thesis progress reports and plagiarism screening certificates ahead of the upcoming Department Council session for defense committee nominations.',
        'THESIS_DEFENSE',
        'IMPORTANT',
        'DEPARTMENT',
        'col-eng',
        'dept-cs',
        'STUDENTS',
        0,
        'ح-501/2026-08',
        '2026-10-24T10:15:00.000Z',
        '2027-04-30T23:59:59.000Z',
        'usr-dept-head-cs',
        'HEAD_OF_DEPARTMENT',
        '2026-10-24T10:15:00.000Z',
        '2026-10-24T10:15:00.000Z'
      );
    }

    if (hasUser.get('usr-coord-ba') && hasCol.get('col-bus') && hasDept.get('dept-ba')) {
      insertAnn.run(
        'ann-dept-ce-exams',
        'تعليمات الامتحانات النهائية لمقررات قسم المحاسبة (BA601)',
        'Final Examination Instructions — Department of Accounting (BA601)',
        'على طلبة ماجستير قسم المحاسبة الحضور قبل موعد الامتحان النهائي بـ 20 دقيقة وإبراز البطاقة الجامعية، علماً بأن ضوابط الحرمان بالغياب (25%) مفعّلة آلياً بالمنظومة.',
        'Master candidates in the Department of Accounting must arrive 20 minutes prior to the final exam with valid university ID. Automated 25% absence barring under Decree 501 is actively enforced.',
        'EXAMS',
        'NORMAL',
        'DEPARTMENT',
        'col-bus',
        'dept-ba',
        'STUDENTS',
        0,
        null,
        '2026-11-02T11:00:00.000Z',
        '2027-04-15T23:59:59.000Z',
        'usr-coord-ba',
        'HEAD_OF_DEPARTMENT',
        '2026-11-02T11:00:00.000Z',
        '2026-11-02T11:00:00.000Z'
      );
    }
  })();
}

export function ensureProgramStudyPlansSeeded(db: Database.Database): void {
  const countRow = db
    .prepare('SELECT COUNT(*) as c FROM program_study_plan_courses')
    .get() as { c: number } | undefined;
  if ((countRow?.c ?? 0) > 0) return;

  const hasProgram = db.prepare('SELECT id FROM academic_programs WHERE id = ?');
  const hasCourse = db.prepare('SELECT id FROM courses WHERE id = ?');
  const hasUser = db.prepare('SELECT id FROM users WHERE id = ?');

  const insertItem = db.prepare(`
    INSERT OR IGNORE INTO program_study_plan_courses (
      id, program_id, course_id, requirement_type, recommended_semester,
      is_mandatory, notes, created_by_user_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const seedTimestamp = '2026-09-01T09:00:00.000Z';
  const defaultCreator = hasUser.get('usr-dept-head-cs') ? 'usr-dept-head-cs' : null;

  const seedEntries: Array<{
    id: string;
    programId: string;
    courseId: string;
    requirementType: 'CORE_MANDATORY' | 'ELECTIVE' | 'RESEARCH_SEMINAR' | 'REMEDIAL';
    recommendedSemester: number;
    isMandatory: number;
    notes: string | null;
  }> = [
    // Official study plans for both active Master's programs (prog-mba Accounting & prog-msc-cs EPM)
    // are seeded idempotently by ensureAccountingStudyPlanSeeded() and ensureEpmStudyPlanSeeded().
  ];

  db.transaction(() => {
    for (const entry of seedEntries) {
      if (!hasProgram.get(entry.programId) || !hasCourse.get(entry.courseId)) {
        continue;
      }
      insertItem.run(
        entry.id,
        entry.programId,
        entry.courseId,
        entry.requirementType,
        entry.recommendedSemester,
        entry.isMandatory,
        entry.notes,
        defaultCreator,
        seedTimestamp,
        seedTimestamp
      );
    }
  })();
}

function ensureFacultyProfileMetadataSeeded(db: Database.Database): void {
  const presets: Array<{
    userId: string;
    academicCode: string;
    capacity: 'COLLABORATING' | 'PERMANENT' | 'VISITING';
    workplaceAr: string;
    workplaceEn: string;
    bankName: string;
    bankBranch: string;
    bankAccountNo: string;
  }> = [
    {
      userId: 'usr-instructor-cs',
      academicCode: '11-1-1-1976707',
      capacity: 'COLLABORATING',
      workplaceAr: 'مركز بحوث تقنيات الحاسوب والاتصالات',
      workplaceEn: 'Computing & Telecom Research Center',
      bankName: 'الصحاري',
      bankBranch: 'الماية',
      bankAccountNo: '201140000018368',
    },
    {
      userId: 'usr-instructor-ce',
      academicCode: '11-1-1-1973712',
      capacity: 'COLLABORATING',
      workplaceAr: 'وزارة الإسكان والتعمير',
      workplaceEn: 'Ministry of Housing & Construction',
      bankName: 'الصحاري',
      bankBranch: 'طرابلس الرئيسي',
      bankAccountNo: '201140000024915',
    },
    {
      userId: 'usr-instructor-ba',
      academicCode: '11-1-1-1976713',
      capacity: 'PERMANENT',
      workplaceAr: 'جامعة الرفاق الأهلية',
      workplaceEn: 'Al-Rifaq Private University',
      bankName: 'الجمهورية',
      bankBranch: 'حي الأندلس',
      bankAccountNo: '302180000041209',
    },
    {
      userId: 'usr-supervisor',
      academicCode: '11-1-1-1969909',
      capacity: 'PERMANENT',
      workplaceAr: 'جامعة الرفاق الأهلية',
      workplaceEn: 'Al-Rifaq Private University',
      bankName: 'التجاري الوطني',
      bankBranch: 'الميدان',
      bankAccountNo: '104250000093812',
    },
    {
      userId: 'usr-dept-head-cs',
      academicCode: '11-1-1-1973501',
      capacity: 'PERMANENT',
      workplaceAr: 'جامعة الرفاق الأهلية',
      workplaceEn: 'Al-Rifaq Private University',
      bankName: 'الجمهورية',
      bankBranch: 'طرابلس الرئيسي',
      bankAccountNo: '301190000077410',
    },
  ];

  const updateStmt = db.prepare(`
    UPDATE users
    SET academic_code = COALESCE(academic_code, ?),
        faculty_capacity = CASE WHEN academic_code IS NULL THEN ? ELSE faculty_capacity END,
        original_workplace_ar = COALESCE(original_workplace_ar, ?),
        original_workplace_en = COALESCE(original_workplace_en, ?),
        bank_name = COALESCE(bank_name, ?),
        bank_branch = COALESCE(bank_branch, ?),
        bank_account_no = COALESCE(bank_account_no, ?)
    WHERE id = ?
  `);

  db.transaction(() => {
    for (const p of presets) {
      updateStmt.run(
        p.academicCode,
        p.capacity,
        p.workplaceAr,
        p.workplaceEn,
        p.bankName,
        p.bankBranch,
        p.bankAccountNo,
        p.userId
      );
    }
  })();
}

function ensureFinancialFeeCatalogSeeded(db: Database.Database): void {
  const creatorId =
    (
      db.prepare("SELECT id FROM users WHERE id = 'usr-finance'").get() as
        | { id: string }
        | undefined
    )?.id ?? null;

  const catalogPresets: Array<{
    id: string;
    code: string;
    nameAr: string;
    nameEn: string;
    category: 'TUITION' | 'EXAM_DEFENSE' | 'ADMINISTRATIVE' | 'PENALTY' | 'DOCUMENT';
    defaultAmount: number;
    appliesToTrack: 'ALL' | 'HIGH_DIPLOMA_MASTERS' | 'DOCTORATE';
    decreeRef: string;
    descAr: string;
    descEn: string;
  }> = [
    {
      id: 'fee-type-reg-term',
      code: 'FEE-REG-TERM',
      nameAr: 'رسم القيد والتسجيل الفصلي',
      nameEn: 'Semester Registration & Enrollment Fee',
      category: 'TUITION',
      defaultAmount: 250,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-501-01',
      descAr: 'رسم إداري ثابت يفرض عند تجديد القيد لكل فصل دراسي.',
      descEn: 'Standard semester registration fee imposed upon term enrollment.',
    },
    {
      id: 'fee-type-comp-exam',
      code: 'FEE-COMP-EXAM',
      nameAr: 'رسم الامتحان الشامل للدكتوراه',
      nameEn: 'Ph.D. Comprehensive Examination Fee',
      category: 'EXAM_DEFENSE',
      defaultAmount: 400,
      appliesToTrack: 'DOCTORATE',
      decreeRef: 'FIN-DEC-501-02',
      descAr: 'يفرض على طلبة الدكتوراه المتقدمين للامتحان الشامل.',
      descEn: 'Imposed on doctoral candidates sitting for the Comprehensive Exam.',
    },
    {
      id: 'fee-type-defense-msc',
      code: 'FEE-DEFENSE-MSC',
      nameAr: 'رسم مناقشة رسالة الماجستير',
      nameEn: "Master's Thesis Viva / Defense Fee",
      category: 'EXAM_DEFENSE',
      defaultAmount: 650,
      appliesToTrack: 'HIGH_DIPLOMA_MASTERS',
      decreeRef: 'FIN-DEC-501-03',
      descAr: 'رسوم تشكيل لجنة المناقشة والحكم على رسالة الماجستير.',
      descEn: "Defense committee & thesis examination fee for Master's track.",
    },
    {
      id: 'fee-type-defense-phd',
      code: 'FEE-DEFENSE-PHD',
      nameAr: 'رسم مناقشة أطروحة الدكتوراه',
      nameEn: 'Ph.D. Dissertation Viva / Defense Fee',
      category: 'EXAM_DEFENSE',
      defaultAmount: 950,
      appliesToTrack: 'DOCTORATE',
      decreeRef: 'FIN-DEC-501-04',
      descAr: 'رسوم تشكيل لجنة المناقشة والفحص الخارجي لأطروحة الدكتوراه.',
      descEn: 'Dissertation defense committee & external examination fee for Ph.D. track.',
    },
    {
      id: 'fee-type-late-reg',
      code: 'FEE-LATE-REG',
      nameAr: 'غرامة تأخير التسجيل وتجديد القيد',
      nameEn: 'Late Registration Administrative Penalty',
      category: 'PENALTY',
      defaultAmount: 100,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-501-05',
      descAr: 'تفرض على الطلبة المتأخرين عن نافذة التسجيل المحددة بالتقويم الأكاديمي.',
      descEn: 'Administrative fine applied to registrations submitted past the term window.',
    },
    {
      id: 'fee-type-thesis-ext',
      code: 'FEE-THESIS-EXT',
      nameAr: 'رسم تمديد مدة الدراسة الاستثنائي',
      nameEn: 'Statutory Study Duration Extension Fee',
      category: 'ADMINISTRATIVE',
      defaultAmount: 300,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-501-06',
      descAr: 'رسم يفرض عند الموافقة على تمديد المدة القانونية وفق القرار 501.',
      descEn: 'Administrative fee for approved statutory study extension under Decree 501.',
    },
    {
      id: 'fee-type-doc-transcript',
      code: 'FEE-DOC-TRANSCRIPT',
      nameAr: 'إصدار كشف درجات رسمي معتمد',
      nameEn: 'Official Certified Academic Transcript',
      category: 'DOCUMENT',
      defaultAmount: 50,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-2022-07',
      descAr: 'رسوم إصدار وتوثيق كشف الدرجات الرسمي باللغتين العربية أو الإنجليزية.',
      descEn: 'Issuance and attestation fee for an official bilingual academic transcript.',
    },
    {
      id: 'fee-type-doc-enroll',
      code: 'FEE-DOC-ENROLL',
      nameAr: 'إصدار إفادة قيد دراسي رسمية',
      nameEn: 'Official Enrollment Verification Certificate',
      category: 'DOCUMENT',
      defaultAmount: 25,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-2022-08',
      descAr: 'رسوم إصدار شهادة قيد وتفريغ دراسي رسمية معتمدة للجهات الخارجية.',
      descEn: 'Official enrollment status verification certificate for external agencies.',
    },
    {
      id: 'fee-type-doc-grad',
      code: 'FEE-DOC-GRAD',
      nameAr: 'إفادة التخرج والشهادة الجدارية',
      nameEn: 'Graduation Attestation & Official Diploma',
      category: 'DOCUMENT',
      defaultAmount: 150,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-2022-09',
      descAr: 'رسوم إصدار إفادة التخرج النهائية وتصديق الشهادة الجدارية للخريجين.',
      descEn: 'Final graduation attestation and official parchment diploma issuance fee.',
    },
    {
      id: 'fee-type-doc-truecopy',
      code: 'FEE-DOC-TRUECOPY',
      nameAr: 'تصديق صورة طبق الأصل من وثيقة',
      nameEn: 'Certified True Copy Attestation',
      category: 'DOCUMENT',
      defaultAmount: 20,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-2022-10',
      descAr: 'رسوم مطابقة وتصديق صورة طبق الأصل لكل وثيقة أكاديمية معتمدة.',
      descEn: 'Stamp and verification fee per certified true copy of an academic document.',
    },
    {
      id: 'fee-type-srv-equiv',
      code: 'FEE-SRV-EQUIV',
      nameAr: 'رسوم دراسة ومعادلة مقررات منقولة',
      nameEn: 'Credit Transfer Equivalency Evaluation Fee',
      category: 'ADMINISTRATIVE',
      defaultAmount: 100,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-2022-11',
      descAr: 'رسوم لجنة معادلة المقررات الدراسية للطلبة المنتقلين من مؤسسات أخرى (المادة 17).',
      descEn: 'Evaluation fee for transfer credit equivalency review under Article 17.',
    },
    {
      id: 'fee-type-srv-binding',
      code: 'FEE-SRV-BINDING',
      nameAr: 'رسوم مراجعة وتجليد وإيداع الرسالة',
      nameEn: 'Thesis Review, Binding & Repository Deposit',
      category: 'ADMINISTRATIVE',
      defaultAmount: 200,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-2022-12',
      descAr: 'رسوم المراجعة الشكلية والتجليد وإيداع النسخ الورقية والإلكترونية (المادة 67).',
      descEn: 'Formatting review, binding, and repository deposit fee under Article 67.',
    },
    {
      id: 'fee-type-srv-incomplete',
      code: 'FEE-SRV-INCOMPLETE',
      nameAr: 'رسم امتحان غير مكتمل / تعويضي',
      nameEn: 'Incomplete / Make-up Examination Fee',
      category: 'EXAM_DEFENSE',
      defaultAmount: 75,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-2022-13',
      descAr: 'رسوم أداء الامتحان التعويضي للمقرر المرصود بتقدير غير مكتمل (I) وفق المادة 32.',
      descEn: 'Make-up examination fee for courses marked Incomplete (I) under Article 32.',
    },
    {
      id: 'fee-type-srv-stop-enroll',
      code: 'FEE-SRV-STOP-ENROLL',
      nameAr: 'رسم طلب إيقاف قيد / تأجيل دراسة',
      nameEn: 'Enrollment Suspension / Deferral Processing Fee',
      category: 'ADMINISTRATIVE',
      defaultAmount: 50,
      appliesToTrack: 'ALL',
      decreeRef: 'FIN-DEC-2022-14',
      descAr: 'رسوم إدارية لدراسة ومعالجة طلب إيقاف القيد أو تأجيل الفصل (المادة 27).',
      descEn: 'Processing fee for enrollment suspension or term deferral requests (Art. 27).',
    },
  ];

  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO financial_fee_types (
      id, code, name_ar, name_en, category, default_amount, applies_to_track,
      is_active, decree_ref, description_ar, description_en, created_by_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    for (const item of catalogPresets) {
      insertStmt.run(
        item.id,
        item.code,
        item.nameAr,
        item.nameEn,
        item.category,
        item.defaultAmount,
        item.appliesToTrack,
        item.decreeRef,
        item.descAr,
        item.descEn,
        creatorId
      );
    }

    // Ensure default program tuition fee schedules exist immediately on startup
    db.prepare(`
      INSERT OR IGNORE INTO tuition_fee_schedules (
        program_id, registration_fee, per_credit_fee, supervision_fee, currency, updated_by_user_id
      )
      SELECT id,
             CASE WHEN degree_track IN ('DOCTORATE', 'PHD') THEN 350 WHEN degree_track IN ('HIGH_DIPLOMA_MASTERS', 'MASTERS') THEN 250 ELSE 200 END,
             CASE WHEN degree_track IN ('DOCTORATE', 'PHD') THEN 200 WHEN degree_track IN ('HIGH_DIPLOMA_MASTERS', 'MASTERS') THEN 150 ELSE 120 END,
             CASE WHEN degree_track IN ('DOCTORATE', 'PHD') THEN 450 ELSE 300 END,
             'LYD',
             ?
      FROM academic_programs
    `).run(creatorId);
  })();
}

/**
 * Idempotent consolidation migration ensuring the university has strictly
 * the two canonical academic departments:
 *  - dept-cs (EPM): قسم إدارة المشاريع الهندسية
 *  - dept-ba (ACC): قسم المحاسبة
 */
export function ensureTwoDepartmentsConsolidated(db: Database.Database): void {
  db.transaction(() => {
    // 1. Update canonical display names and codes on the two retained departments
    db.prepare(
      `UPDATE departments
       SET name_ar = 'قسم إدارة المشاريع الهندسية',
           name_en = 'Dept. of Engineering Project Management',
           code = 'EPM'
       WHERE id = 'dept-cs'`
    ).run();
    db.prepare(
      `UPDATE departments
       SET name_ar = 'قسم المحاسبة',
           name_en = 'Dept. of Accounting',
           code = 'ACC'
       WHERE id = 'dept-ba'`
    ).run();

    // 2. Re-parent all foreign keys and scopes referencing deprecated dept-ce into dept-cs (EPM)
    const hasDeptCe = db.prepare("SELECT id FROM departments WHERE id = 'dept-ce'").get();
    if (hasDeptCe) {
      db.prepare("UPDATE academic_programs SET department_id = 'dept-cs' WHERE department_id = 'dept-ce'").run();
      db.prepare("UPDATE courses SET department_id = 'dept-cs' WHERE department_id = 'dept-ce'").run();
      db.prepare("UPDATE exam_defense_schedules SET department_id = 'dept-cs' WHERE department_id = 'dept-ce'").run();
      db.prepare("UPDATE grade_override_requests SET department_id = 'dept-cs' WHERE department_id = 'dept-ce'").run();
      db.prepare(
        `UPDATE announcements
         SET target_college_id = 'col-bus',
             target_department_id = 'dept-ba',
             title_ar = 'تعليمات الامتحانات النهائية لمقررات قسم المحاسبة (BA601)',
             title_en = 'Final Examination Instructions — Department of Accounting (BA601)',
             body_ar = 'على طلبة ماجستير قسم المحاسبة الحضور قبل موعد الامتحان النهائي بـ 20 دقيقة وإبراز البطاقة الجامعية، علماً بأن ضوابط الحرمان بالغياب (25%) مفعّلة آلياً بالمنظومة.',
             body_en = 'Master candidates in the Department of Accounting must arrive 20 minutes prior to the final exam with valid university ID. Automated 25% absence barring under Decree 501 is actively enforced.',
             created_by_user_id = COALESCE((SELECT id FROM users WHERE id = 'usr-coord-ba'), created_by_user_id)
         WHERE id = 'ann-dept-ce-exams'`
      ).run();
      db.prepare("UPDATE announcements SET target_department_id = 'dept-cs' WHERE target_department_id = 'dept-ce'").run();
      db.prepare(
        `UPDATE user_scopes
         SET target_id = 'dept-cs'
         WHERE scope_level = 'DEPARTMENT'
           AND target_id = 'dept-ce'
           AND user_id NOT IN (
             SELECT user_id FROM user_scopes WHERE scope_level = 'DEPARTMENT' AND target_id = 'dept-cs'
           )`
      ).run();
      db.prepare("DELETE FROM user_scopes WHERE scope_level = 'DEPARTMENT' AND target_id = 'dept-ce'").run();
      db.prepare("DELETE FROM departments WHERE id = 'dept-ce'").run();
    }

    // 2b. Consolidate academic programs to strictly one Master's program per department matching its department name:
    //     - dept-cs -> prog-msc-cs (ماجستير إدارة المشاريع الهندسية / MSC-EPM-501)
    //     - dept-ba -> prog-mba (ماجستير المحاسبة / MSC-ACC-501)
    db.prepare(
      `UPDATE academic_programs
       SET department_id = 'dept-cs',
           code = 'MSC-EPM-501',
           name_ar = 'ماجستير إدارة المشاريع الهندسية',
           name_en = 'M.Sc. in Engineering Project Management',
           degree_track = 'HIGH_DIPLOMA_MASTERS'
       WHERE id = 'prog-msc-cs'`
    ).run();
    db.prepare(
      `UPDATE academic_programs
       SET department_id = 'dept-ba',
           code = 'MSC-ACC-501',
           name_ar = 'ماجستير المحاسبة',
           name_en = 'M.Sc. in Accounting',
           degree_track = 'HIGH_DIPLOMA_MASTERS'
       WHERE id = 'prog-mba'`
    ).run();

    const deprecatedProgs = db
      .prepare(`SELECT id FROM academic_programs WHERE id IN ('prog-phd-ai', 'prog-msc-ce')`)
      .all() as Array<{ id: string }>;
    if (deprecatedProgs.length > 0) {
      db.prepare(
        `UPDATE students
         SET program_id = 'prog-msc-cs'
         WHERE program_id IN ('prog-phd-ai', 'prog-msc-ce')`
      ).run();
      db.prepare(
        `UPDATE students
         SET current_state = 'ACTIVE_COURSEWORK'
         WHERE id = 'stu-salma' AND current_state = 'COMPREHENSIVE_EXAM_PENDING'`
      ).run();
      db.prepare(
        `UPDATE users
         SET academic_rank_ar = 'طالبة دراسات عليا',
             academic_rank_en = 'Graduate Student'
         WHERE id = 'usr-stu-laila'`
      ).run();
      db.prepare(
        `UPDATE admission_applications
         SET program_id = 'prog-msc-cs'
         WHERE program_id IN ('prog-phd-ai', 'prog-msc-ce')`
      ).run();
      // Preserve crs-ce601 inside the EPM Master's study plan as an elective (avoids breaking mandatory-course gates)
      const hasCe601InEpm = db
        .prepare(
          `SELECT id FROM program_study_plan_courses
           WHERE program_id = 'prog-msc-cs' AND course_id = 'crs-ce601'`
        )
        .get();
      if (!hasCe601InEpm && db.prepare(`SELECT id FROM courses WHERE id = 'crs-ce601'`).get()) {
        db.prepare(
          `INSERT OR IGNORE INTO program_study_plan_courses (
             id, program_id, course_id, requirement_type, recommended_semester, is_mandatory, notes
           ) VALUES ('psp-msc-cs-ce601', 'prog-msc-cs', 'crs-ce601', 'ELECTIVE', 2, 0, 'مقرر اختياري في قسم إدارة المشاريع الهندسية')`
        ).run();
      }
      db.prepare(
        `DELETE FROM program_study_plan_courses WHERE program_id IN ('prog-phd-ai', 'prog-msc-ce')`
      ).run();
      db.prepare(
        `DELETE FROM tuition_fee_schedules WHERE program_id IN ('prog-phd-ai', 'prog-msc-ce')`
      ).run();
      db.prepare(
        `UPDATE graduated_student_archives
         SET department_id = 'dept-cs',
             department_name_ar = 'قسم إدارة المشاريع الهندسية',
             department_name_en = 'Dept. of Engineering Project Management',
             program_id = 'prog-msc-cs',
             program_name_ar = 'ماجستير إدارة المشاريع الهندسية',
             program_name_en = 'M.Sc. in Engineering Project Management',
             degree_track = 'HIGH_DIPLOMA_MASTERS'
         WHERE program_id IN ('prog-phd-ai', 'prog-msc-ce')`
      ).run();
      db.prepare(
        `DELETE FROM academic_programs WHERE id IN ('prog-phd-ai', 'prog-msc-ce')`
      ).run();
    }

    // Ensure graduated alumnus stu-salem-grad satisfies all CORE_MANDATORY courses of prog-msc-cs (EPM)
    if (db.prepare(`SELECT id FROM students WHERE id = 'stu-salem-grad' AND program_id = 'prog-msc-cs'`).get()) {
      for (const [eId, gId, cId, term] of [
        ['enr-sg-cs601', 'grd-sg-cs601', 'crs-cs601', 'خريف 2021'],
        ['enr-sg-cs602', 'grd-sg-cs602', 'crs-cs602', 'خريف 2021'],
        ['enr-sg-cs604', 'grd-sg-cs604', 'crs-cs604', 'ربيع 2022'],
      ] as const) {
        if (db.prepare(`SELECT id FROM courses WHERE id = ?`).get(cId)) {
          db.prepare(
            `INSERT OR IGNORE INTO course_enrollments
             (id, student_id, course_id, term_code, attempt_number, is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam)
             VALUES (?, 'stu-salem-grad', ?, ?, 1, 0, 1.5, 0, 0)`
          ).run(eId, cId, term);
          db.prepare(
            `INSERT OR IGNORE INTO grades
             (id, enrollment_id, midterm_score, research_activity, final_exam_score, total_score, grade_label_ar, grade_label_en, is_passed, status, locked_at, decree_ref)
             VALUES (?, ?, 17, 17, 50, 84, 'جيد جداً', 'Very Good', 1, 'LOCKED_BY_COLLEGE', '2022-07-18T10:00:00Z', 'ق-501/2022-119')`
          ).run(gId, eId);
        }
      }
    }

    // 3. Synchronize every student's DEPARTMENT scope with their actual program department
    const studentDepts = db
      .prepare(
        `SELECT s.user_id, p.department_id
         FROM students s
         JOIN academic_programs p ON p.id = s.program_id`
      )
      .all() as Array<{ user_id: string; department_id: string }>;
    const updStuScope = db.prepare(
      `UPDATE user_scopes SET target_id = ? WHERE user_id = ? AND scope_level = 'DEPARTMENT'`
    );
    for (const sd of studentDepts) {
      updStuScope.run(sd.department_id, sd.user_id);
    }

    // 4. Refresh staff rank titles to reflect the two canonical departments
    const rankUpdates: Array<[string, string, string]> = [
      [
        'usr-dept-head-cs',
        'أستاذ مشارك — رئيس قسم إدارة المشاريع الهندسية',
        'Assoc. Prof. — Head of Engineering Project Management Dept.',
      ],
      [
        'usr-coord-ce',
        'أستاذ مساعد — منسق قسم إدارة المشاريع الهندسية',
        'Asst. Prof. — Coordinator, Engineering Project Management Dept.',
      ],
      [
        'usr-coord-ba',
        'أستاذ مشارك — رئيس قسم المحاسبة',
        'Assoc. Prof. — Head of Accounting Dept.',
      ],
      [
        'usr-supervisor-ce',
        'أستاذ دكتور — مشرف علمي (إدارة المشاريع الهندسية)',
        'Professor — Academic Supervisor (Engineering Project Management)',
      ],
      [
        'usr-supervisor-ba',
        'أستاذ دكتور — مشرف علمي (المحاسبة)',
        'Professor — Academic Supervisor (Accounting)',
      ],
      [
        'usr-dean-bus',
        'أستاذ مشارك — عميد كلية العلوم الإدارية والمالية',
        'Assoc. Prof. — Dean of Administrative & Financial Sciences',
      ],
      [
        'usr-registrar-bus',
        'مسجل الدراسات العليا — كلية العلوم الإدارية والمالية',
        'Graduate Registrar — Administrative & Financial Sciences',
      ],
      [
        'usr-review-comm-bus',
        'رئيس لجنة المراجعة الموضوعية — كلية العلوم الإدارية والمالية',
        'Chair, Objective Review Committee — Administrative & Financial Sciences',
      ],
    ];
    const updRank = db.prepare(
      `UPDATE users SET academic_rank_ar = ?, academic_rank_en = ? WHERE id = ?`
    );
    for (const [uid, rAr, rEn] of rankUpdates) {
      updRank.run(rAr, rEn, uid);
    }

    // 5. Refresh seeded CS department announcement text to Engineering Project Management
    db.prepare(
      `UPDATE announcements
       SET title_ar = 'موعد جلسة العرض البحثي ولجان المناقشة — قسم إدارة المشاريع الهندسية',
           title_en = 'Research Seminar & Thesis Defense Committee Schedule — Dept. of Engineering Project Management',
           body_ar = 'يدعو قسم إدارة المشاريع الهندسية طلبة مرحلة البحث والأطروحة إلى تسليم تقارير التقدم نصف السنوية ونسب الفحص الإلكتروني للاستلال قبل موعد اجتماع مجلس القسم العلمي القادم للنظر في تشكيل لجان المناقشة.',
           body_en = 'The Department of Engineering Project Management invites research-stage candidates to submit semi-annual thesis progress reports and plagiarism screening certificates ahead of the upcoming Department Council session for defense committee nominations.'
       WHERE id = 'ann-dept-cs-defense'`
    ).run();

    // 6. Refresh display department/program labels on seeded Fatima archive row
    //    without modifying the permanently immutable snapshot_json / snapshot_sha256 columns.
    db.prepare(
      `UPDATE graduated_student_archives
       SET department_name_ar = 'قسم إدارة المشاريع الهندسية',
           department_name_en = 'Dept. of Engineering Project Management',
           program_name_ar = 'ماجستير إدارة المشاريع الهندسية',
           program_name_en = 'M.Sc. in Engineering Project Management'
       WHERE id = 'arc-seed-fatima-0001'
         AND (
           department_name_ar != 'قسم إدارة المشاريع الهندسية'
           OR program_name_ar != 'ماجستير إدارة المشاريع الهندسية'
         )`
    ).run();
  })();
}

/**
 * Idempotent migration/seeder for the official 12-course Master of Accounting
 * study plan (قسم المحاسبة / ماجستير المحاسبة — prog-mba).
 * Keeps legacy crs-ba601 in the catalog so historical enrollments/attendance
 * records remain intact, while replacing psp-mba-ba601 inside prog-mba's study plan.
 */
export function ensureAccountingStudyPlanSeeded(db: Database.Database): void {
  const hasDept = db.prepare(`SELECT id FROM departments WHERE id = 'dept-ba'`).get();
  const hasProg = db.prepare(`SELECT id FROM academic_programs WHERE id = 'prog-mba'`).get();
  if (!hasDept || !hasProg) return;

  const defaultInstructor = (
    db.prepare(`SELECT id FROM users WHERE id = 'usr-instructor-ba'`).get() as
      | { id: string }
      | undefined
  )?.id ?? null;
  const defaultCreator =
    (
      db.prepare(`SELECT id FROM users WHERE id = 'usr-coord-ba'`).get() as
        | { id: string }
        | undefined
    )?.id ??
    (
      db.prepare(`SELECT id FROM users WHERE id = 'usr-dept-head-cs'`).get() as
        | { id: string }
        | undefined
    )?.id ??
    null;

  const accCourses: Array<{
    courseId: string;
    planItemId: string;
    code: string;
    titleAr: string;
    titleEn: string;
    credits: number;
    theoryHours: number;
    practicalHours: number;
    requirementType: 'GENERAL' | 'CORE_MANDATORY' | 'ELECTIVE' | 'THESIS';
    recommendedSemester: number;
    isMandatory: number;
    notes: string;
  }> = [
    {
      courseId: 'crs-acc601',
      planItemId: 'psp-acc-acc601',
      code: 'GRE 601',
      titleAr: 'طرق بحث واحصاء تطبيقي',
      titleEn: 'Research methods&Applied statistics',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'GENERAL',
      recommendedSemester: 1,
      isMandatory: 1,
      notes: 'متطلب عام — الفصل المعتمد: الخريف 2025 | General (Fall 2025)',
    },
    {
      courseId: 'crs-acc602',
      planItemId: 'psp-acc-acc602',
      code: 'ACC 630',
      titleAr: 'نظرية المحاسبة',
      titleEn: 'Studies in accounting theory',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'CORE_MANDATORY',
      recommendedSemester: 1,
      isMandatory: 1,
      notes: 'مقرر تخصصي إجباري — الخريف 2025 | Core (Fall 2025)',
    },
    {
      courseId: 'crs-acc603',
      planItemId: 'psp-acc-acc603',
      code: 'ACC 631',
      titleAr: 'دراسات في المراجعة',
      titleEn: 'Studies in auditing',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'CORE_MANDATORY',
      recommendedSemester: 1,
      isMandatory: 1,
      notes: 'مقرر تخصصي إجباري — الخريف 2025 | Core (Fall 2025)',
    },
    {
      courseId: 'crs-acc604',
      planItemId: 'psp-acc-acc604',
      code: 'ACC 632',
      titleAr: 'المحاسبة الإدارية',
      titleEn: 'Studies in managerial accounting',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'CORE_MANDATORY',
      recommendedSemester: 1,
      isMandatory: 1,
      notes: 'مقرر تخصصي إجباري — الخريف 2025 | Core (Fall 2025)',
    },
    {
      courseId: 'crs-acc605',
      planItemId: 'psp-acc-acc605',
      code: 'ACC 635',
      titleAr: 'المحاسبة الدولية',
      titleEn: 'Studies in international accounting',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'CORE_MANDATORY',
      recommendedSemester: 1,
      isMandatory: 1,
      notes: 'مقرر تخصصي إجباري — الخريف 2025 | Core (Fall 2025)',
    },
    {
      courseId: 'crs-acc606',
      planItemId: 'psp-acc-acc606',
      code: 'ACC 637',
      titleAr: 'نظم المعلومات المحاسبية',
      titleEn: 'Studies in accounting information systems',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'CORE_MANDATORY',
      recommendedSemester: 1,
      isMandatory: 1,
      notes: 'مقرر تخصصي إجباري — الخريف 2025 | Core (Fall 2025)',
    },
    {
      courseId: 'crs-acc607',
      planItemId: 'psp-acc-acc607',
      code: 'ACC 639',
      titleAr: 'محاسبة تكاليف',
      titleEn: 'Studies in cost accounting',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'CORE_MANDATORY',
      recommendedSemester: 1,
      isMandatory: 1,
      notes: 'مقرر تخصصي إجباري — الخريف 2025 | Core (Fall 2025)',
    },
    {
      courseId: 'crs-acc608',
      planItemId: 'psp-acc-acc608',
      code: 'ACC 633',
      titleAr: 'دراسات في المحاسبة المالية',
      titleEn: 'Studies in financial accounting',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'ELECTIVE',
      recommendedSemester: 1,
      isMandatory: 0,
      notes: 'مقرر اختياري — الخريف 2025 | Elective (Fall 2025)',
    },
    {
      courseId: 'crs-acc609',
      planItemId: 'psp-acc-acc609',
      code: 'ACC 634',
      titleAr: 'دراسات في المحاسبة الضريبية',
      titleEn: 'Studies in tax accounting',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'ELECTIVE',
      recommendedSemester: 1,
      isMandatory: 0,
      notes: 'مقرر اختياري — الخريف 2025 | Elective (Fall 2025)',
    },
    {
      courseId: 'crs-acc611',
      planItemId: 'psp-acc-acc611',
      code: 'ACC 638',
      titleAr: 'تحليل القوائم المالية',
      titleEn: 'Studies in financial statement analysis',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'ELECTIVE',
      recommendedSemester: 1,
      isMandatory: 0,
      notes: 'مقرر اختياري — الخريف 2025 | Elective (Fall 2025)',
    },
    {
      courseId: 'crs-acc699',
      planItemId: 'psp-acc-acc699',
      code: 'ACC 699',
      titleAr: 'الاطروحة',
      titleEn: 'Master’s Thesis',
      credits: 6,
      theoryHours: 0,
      practicalHours: 6,
      requirementType: 'THESIS',
      recommendedSemester: 2,
      isMandatory: 1,
      notes: 'المتطلب السابق: إتمام 24 وحدة دراسية (24 UNITS) — الخريف 2025 | Prerequisite: 24 UNITS',
    },
  ];

  const seedTimestamp = '2025-09-15T09:00:00.000Z';

  db.transaction(() => {
    const upsertCourse = db.prepare(
      `INSERT INTO courses (
         id, department_id, code, title_ar, title_en, credits, theory_hours, practical_hours, is_remedial, is_archived, instructor_user_id
       ) VALUES (?, 'dept-ba', ?, ?, ?, ?, ?, ?, 0, 0, ?)
       ON CONFLICT(id) DO UPDATE SET
         department_id = 'dept-ba',
         code = excluded.code,
         title_ar = excluded.title_ar,
         title_en = excluded.title_en,
         credits = excluded.credits,
         theory_hours = excluded.theory_hours,
         practical_hours = excluded.practical_hours,
         is_archived = 0`
    );

    const insertPlanItem = db.prepare(
      `INSERT INTO program_study_plan_courses (
         id, program_id, course_id, requirement_type, recommended_semester,
         is_mandatory, notes, created_by_user_id, created_at, updated_at
       ) VALUES (?, 'prog-mba', ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         requirement_type = excluded.requirement_type,
         recommended_semester = excluded.recommended_semester,
         is_mandatory = excluded.is_mandatory,
         notes = excluded.notes,
         updated_at = excluded.updated_at`
    );

    for (const c of accCourses) {
      upsertCourse.run(
        c.courseId,
        c.code,
        c.titleAr,
        c.titleEn,
        c.credits,
        c.theoryHours,
        c.practicalHours,
        defaultInstructor
      );
      insertPlanItem.run(
        c.planItemId,
        c.courseId,
        c.requirementType,
        c.recommendedSemester,
        c.isMandatory,
        c.notes,
        defaultCreator,
        seedTimestamp,
        seedTimestamp
      );
    }

    // Remove trial course crs-acc610 (not present in the official CSV curriculum)
    db.prepare(`DELETE FROM grades WHERE enrollment_id IN (SELECT id FROM course_enrollments WHERE course_id = 'crs-acc610' AND id = 'enr-ng-acc610')`).run();
    db.prepare(`DELETE FROM course_enrollments WHERE id = 'enr-ng-acc610' AND course_id = 'crs-acc610'`).run();
    db.prepare(`DELETE FROM program_study_plan_courses WHERE program_id = 'prog-mba' AND (id = 'psp-acc-acc610' OR course_id = 'crs-acc610')`).run();
    const acc610Refs = db
      .prepare(`SELECT COUNT(*) AS cnt FROM course_enrollments WHERE course_id = 'crs-acc610'`)
      .get() as { cnt: number };
    if (acc610Refs.cnt === 0) {
      db.prepare(`DELETE FROM courses WHERE id = 'crs-acc610'`).run();
    } else {
      db.prepare(`UPDATE courses SET is_archived = 1 WHERE id = 'crs-acc610'`).run();
    }

    // Remove legacy placeholder crs-ba601 from prog-mba study plan (course stays archived in catalog for historical records)
    db.prepare(`DELETE FROM program_study_plan_courses WHERE program_id = 'prog-mba' AND (id = 'psp-mba-ba601' OR course_id = 'crs-ba601')`).run();

    // Ensure graduated Accounting alumna stu-nadia-grad holds locked passing grades in official Accounting coursework
    if (
      db
        .prepare(`SELECT id FROM students WHERE id = 'stu-nadia-grad' AND program_id = 'prog-mba'`)
        .get()
    ) {
      const insertEnroll = db.prepare(
        `INSERT OR IGNORE INTO course_enrollments
         (id, student_id, course_id, term_code, attempt_number, is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam)
         VALUES (?, 'stu-nadia-grad', ?, 'خريف 2020', 1, 0, 1.5, 0, 0)`
      );
      const insertGrade = db.prepare(
        `INSERT OR IGNORE INTO grades
         (id, enrollment_id, midterm_score, research_activity, final_exam_score, total_score, grade_label_ar, grade_label_en, is_passed, status, locked_at, decree_ref)
         VALUES (?, ?, 18, 18, 51.5, 87.5, 'ممتاز', 'Excellent', 1, 'LOCKED_BY_COLLEGE', '2021-02-10T10:00:00Z', 'ق-501/2021-045')`
      );
      for (const c of accCourses) {
        if (
          c.requirementType === 'GENERAL' ||
          c.requirementType === 'CORE_MANDATORY' ||
          c.requirementType === 'ELECTIVE'
        ) {
          const slug = c.courseId.replace(/^crs-/, '');
          const eId = `enr-ng-${slug}`;
          const gId = `grd-ng-${slug}`;
          insertEnroll.run(eId, c.courseId);
          insertGrade.run(gId, eId);
        }
      }
      db.prepare(
        `UPDATE students SET earned_credits = MAX(earned_credits, 30) WHERE id = 'stu-nadia-grad'`
      ).run();
    }
  })();
}

/**
 * Idempotent migration/seeder for the official 15-course Master of Engineering Project Management
 * study plan (قسم إدارة المشاريع الهندسية / ماجستير إدارة المشاريع الهندسية — prog-msc-cs).
 * Keeps legacy CS/CE courses in the catalog so historical enrollments, attendance, grades,
 * and Decree 501 verification fixtures remain intact, while replacing placeholder study plan items
 * inside prog-msc-cs and updating its required_credits to 30 (matching EPM 699 "30 UNIT").
 */
export function ensureEpmStudyPlanSeeded(db: Database.Database): void {
  const hasDept = db.prepare(`SELECT id FROM departments WHERE id = 'dept-cs'`).get();
  const hasProg = db.prepare(`SELECT id FROM academic_programs WHERE id = 'prog-msc-cs'`).get();
  if (!hasDept || !hasProg) return;

  const defaultInstructor =
    (
      db.prepare(`SELECT id FROM users WHERE id = 'usr-instructor-cs'`).get() as
        | { id: string }
        | undefined
    )?.id ?? null;
  const defaultCreator =
    (
      db.prepare(`SELECT id FROM users WHERE id = 'usr-dept-head-cs'`).get() as
        | { id: string }
        | undefined
    )?.id ?? null;

  const epmCourses: Array<{
    courseId: string;
    planItemId: string;
    code: string;
    titleAr: string;
    titleEn: string;
    credits: number;
    theoryHours: number;
    practicalHours: number;
    requirementType: 'GENERAL' | 'CORE_MANDATORY' | 'ELECTIVE' | 'THESIS';
    recommendedSemester: number;
    isMandatory: number;
    notes: string;
    prerequisiteCourseIds: string[];
  }> = [
    {
      courseId: 'crs-gre601',
      planItemId: 'psp-epm-gre601',
      code: 'GRE 601',
      titleAr: 'طرق بحث',
      titleEn: 'Research Methodology',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'GENERAL',
      recommendedSemester: 1,
      isMandatory: 1,
      notes: 'متطلب عام — الفصل المعتمد: الخريف 2025 | General (Fall 2025)',
      prerequisiteCourseIds: [],
    },
    {
      courseId: 'crs-epm601',
      planItemId: 'psp-epm-epm601',
      code: 'EPM 601',
      titleAr: 'ادارة مشاريع هندسية 1',
      titleEn: 'Engineering project management I',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'CORE_MANDATORY',
      recommendedSemester: 1,
      isMandatory: 1,
      notes: 'مقرر تخصصي إجباري — الخريف 2025 | Core (Fall 2025)',
      prerequisiteCourseIds: [],
    },
    {
      courseId: 'crs-epm603',
      planItemId: 'psp-epm-epm603',
      code: 'EPM 603',
      titleAr: 'عقود هندسية',
      titleEn: 'Engineering contracts',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'CORE_MANDATORY',
      recommendedSemester: 1,
      isMandatory: 1,
      notes: 'مقرر تخصصي إجباري — الخريف 2025 | Core (Fall 2025)',
      prerequisiteCourseIds: [],
    },
    {
      courseId: 'crs-epm604',
      planItemId: 'psp-epm-epm604',
      code: 'EPM 604',
      titleAr: 'ادارة الجودة',
      titleEn: 'Quality management',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'CORE_MANDATORY',
      recommendedSemester: 1,
      isMandatory: 1,
      notes: 'مقرر تخصصي إجباري — الخريف 2025 | Core (Fall 2025)',
      prerequisiteCourseIds: [],
    },
    {
      courseId: 'crs-epm611',
      planItemId: 'psp-epm-epm611',
      code: 'EPM 611',
      titleAr: 'ادارة الموارد',
      titleEn: 'Resource management',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'CORE_MANDATORY',
      recommendedSemester: 2,
      isMandatory: 1,
      notes: 'مقرر تخصصي إجباري — المتطلب السابق: EPM 601 — الخريف 2025 | Core (Fall 2025)',
      prerequisiteCourseIds: ['crs-epm601'],
    },
    {
      courseId: 'crs-epm618',
      planItemId: 'psp-epm-epm618',
      code: 'EPM 618',
      titleAr: 'الاقتصاد الهندسي المتقدم',
      titleEn: 'Advanced engineering economy',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'CORE_MANDATORY',
      recommendedSemester: 2,
      isMandatory: 1,
      notes: 'مقرر تخصصي إجباري — المتطلب السابق: EPM 615 — الخريف 2025 | Core (Fall 2025)',
      prerequisiteCourseIds: ['crs-epm615'],
    },
    {
      courseId: 'crs-epm602',
      planItemId: 'psp-epm-epm602',
      code: 'EPM 602',
      titleAr: 'ادارة الانشائات',
      titleEn: 'Construction management',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'ELECTIVE',
      recommendedSemester: 1,
      isMandatory: 0,
      notes: 'مقرر اختياري — الخريف 2025 | Elective (Fall 2025)',
      prerequisiteCourseIds: [],
    },
    {
      courseId: 'crs-epm605',
      planItemId: 'psp-epm-epm605',
      code: 'EPM 605',
      titleAr: 'ادارة المخاطر',
      titleEn: 'Risk management',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'ELECTIVE',
      recommendedSemester: 1,
      isMandatory: 0,
      notes: 'مقرر اختياري — الخريف 2025 | Elective (Fall 2025)',
      prerequisiteCourseIds: [],
    },
    {
      courseId: 'crs-epm606',
      planItemId: 'psp-epm-epm606',
      code: 'EPM 606',
      titleAr: 'ادارة العمليات',
      titleEn: 'Operation management',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'ELECTIVE',
      recommendedSemester: 1,
      isMandatory: 0,
      notes: 'مقرر اختياري — الخريف 2025 | Elective (Fall 2025)',
      prerequisiteCourseIds: [],
    },
    {
      courseId: 'crs-epm614',
      planItemId: 'psp-epm-epm614',
      code: 'EPM 614',
      titleAr: 'إدارة نظم المعلومات',
      titleEn: 'Management information system',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'ELECTIVE',
      recommendedSemester: 1,
      isMandatory: 0,
      notes: 'مقرر اختياري — الخريف 2025 | Elective (Fall 2025)',
      prerequisiteCourseIds: [],
    },
    {
      courseId: 'crs-epm615',
      planItemId: 'psp-epm-epm615',
      code: 'EPM 615',
      titleAr: 'ادارة تكاليف',
      titleEn: 'Cost management',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'ELECTIVE',
      recommendedSemester: 1,
      isMandatory: 0,
      notes: 'مقرر اختياري — الخريف 2025 | Elective (Fall 2025)',
      prerequisiteCourseIds: [],
    },
    {
      courseId: 'crs-epm621',
      planItemId: 'psp-epm-epm621',
      code: 'EPM 621',
      titleAr: 'ادارة مشاريع هندسية 2',
      titleEn: 'Engineering project management II',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'ELECTIVE',
      recommendedSemester: 2,
      isMandatory: 0,
      notes: 'مقرر اختياري — المتطلب السابق: EPM 601 — الخريف 2025 | Elective (Fall 2025)',
      prerequisiteCourseIds: ['crs-epm601'],
    },
    {
      courseId: 'crs-epm622',
      planItemId: 'psp-epm-epm622',
      code: 'EPM 622',
      titleAr: 'ادارة مشتريات',
      titleEn: 'Procurement management',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'ELECTIVE',
      recommendedSemester: 1,
      isMandatory: 0,
      notes: 'مقرر اختياري — الخريف 2025 | Elective (Fall 2025)',
      prerequisiteCourseIds: [],
    },
    {
      courseId: 'crs-epm628',
      planItemId: 'psp-epm-epm628',
      code: 'EPM 628',
      titleAr: 'السلامة في المشاريع الهندسية',
      titleEn: 'Safety in engineering projects.',
      credits: 3,
      theoryHours: 3,
      practicalHours: 0,
      requirementType: 'ELECTIVE',
      recommendedSemester: 1,
      isMandatory: 0,
      notes: 'مقرر اختياري — الخريف 2025 | Elective (Fall 2025)',
      prerequisiteCourseIds: [],
    },
    {
      courseId: 'crs-epm699',
      planItemId: 'psp-epm-epm699',
      code: 'EPM 699',
      titleAr: 'الاطروحة',
      titleEn: 'Master’s Thesis',
      credits: 6,
      theoryHours: 6,
      practicalHours: 0,
      requirementType: 'THESIS',
      recommendedSemester: 2,
      isMandatory: 1,
      notes: 'المتطلب السابق: 30 UNIT (إتمام 30 وحدة دراسية) — الخريف 2025 | Prerequisite: 30 UNIT',
      prerequisiteCourseIds: [],
    },
  ];

  const seedTimestamp = '2025-09-15T09:00:00.000Z';

  db.transaction(() => {
    db.prepare(`UPDATE academic_programs SET required_credits = 30 WHERE id = 'prog-msc-cs'`).run();

    const upsertCourse = db.prepare(
      `INSERT INTO courses (
         id, department_id, code, title_ar, title_en, credits, theory_hours, practical_hours, is_remedial, instructor_user_id
       ) VALUES (?, 'dept-cs', ?, ?, ?, ?, ?, ?, 0, ?)
       ON CONFLICT(id) DO UPDATE SET
         department_id = 'dept-cs',
         code = excluded.code,
         title_ar = excluded.title_ar,
         title_en = excluded.title_en,
         credits = excluded.credits,
         theory_hours = excluded.theory_hours,
         practical_hours = excluded.practical_hours`
    );

    const insertPlanItem = db.prepare(
      `INSERT OR IGNORE INTO program_study_plan_courses (
         id, program_id, course_id, requirement_type, recommended_semester,
         is_mandatory, notes, created_by_user_id, created_at, updated_at
       ) VALUES (?, 'prog-msc-cs', ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const insertPrereq = db.prepare(
      `INSERT OR IGNORE INTO course_prerequisites (course_id, prerequisite_course_id)
       VALUES (?, ?)`
    );

    // Upsert all courses first so FK prerequisites succeed regardless of array order (e.g. EPM 618 -> EPM 615)
    for (const c of epmCourses) {
      upsertCourse.run(
        c.courseId,
        c.code,
        c.titleAr,
        c.titleEn,
        c.credits,
        c.theoryHours,
        c.practicalHours,
        defaultInstructor
      );
      insertPlanItem.run(
        c.planItemId,
        c.courseId,
        c.requirementType,
        c.recommendedSemester,
        c.isMandatory,
        c.notes,
        defaultCreator,
        seedTimestamp,
        seedTimestamp
      );
    }

    for (const c of epmCourses) {
      for (const prereqId of c.prerequisiteCourseIds) {
        insertPrereq.run(c.courseId, prereqId);
      }
    }

    // Remove legacy placeholder items from prog-msc-cs study plan (courses remain in catalog for historical records/tests)
    db.prepare(
      `DELETE FROM program_study_plan_courses
       WHERE id IN (
         'psp-msc-cs-cs500',
         'psp-msc-cs-cs601',
         'psp-msc-cs-cs602',
         'psp-msc-cs-cs604',
         'psp-msc-cs-cs603',
         'psp-msc-cs-ce601'
       )`
    ).run();

    // Ensure existing research/graduated EPM students meet the 30-credit requirement and hold locked passing grades
    // in the 6 mandatory EPM coursework courses (GRE 601, EPM 601, EPM 603, EPM 604, EPM 611, EPM 618)
    const researchOrGradEpmIds = [
      'stu-mohammed',
      'stu-fatima',
      'stu-salem-grad',
      'stu-nizar',
      'stu-laila',
    ];
    const bumpCredits = db.prepare(
      `UPDATE students
       SET earned_credits = 30
       WHERE id = ? AND program_id = 'prog-msc-cs' AND earned_credits < 30`
    );
    const insertEnroll = db.prepare(
      `INSERT OR IGNORE INTO course_enrollments
       (id, student_id, course_id, term_code, attempt_number, is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam)
       VALUES (?, ?, ?, 'خريف 2023', 1, 0, 1.0, 0, 0)`
    );
    const insertGrade = db.prepare(
      `INSERT OR IGNORE INTO grades
       (id, enrollment_id, midterm_score, research_activity, final_exam_score, total_score, grade_label_ar, grade_label_en, is_passed, status, locked_at, decree_ref)
       VALUES (?, ?, 17, 17, 51, 85, 'جيد جداً', 'Very Good', 1, 'LOCKED_BY_COLLEGE', '2024-02-15T10:00:00Z', 'ق-501/2024-112')`
    );

    const mandatoryCourses = epmCourses.filter(
      (c) => c.requirementType === 'GENERAL' || c.requirementType === 'CORE_MANDATORY'
    );

    for (const studentId of researchOrGradEpmIds) {
      const stu = db
        .prepare(`SELECT id FROM students WHERE id = ? AND program_id = 'prog-msc-cs'`)
        .get(studentId);
      if (!stu) continue;
      bumpCredits.run(studentId);
      for (const c of mandatoryCourses) {
        const slug = `${studentId}-${c.courseId}`.replace(/[^a-z0-9-]/gi, '');
        const eId = `enr-epm-${slug}`;
        const gId = `grd-epm-${slug}`;
        insertEnroll.run(eId, studentId, c.courseId);
        insertGrade.run(gId, eId);
      }
    }
  })();
}

/**
 * Idempotent alignment with the Libyan Academy Study & Examinations Regulation (2022)
 * — Articles 5, 17, 22, 23, 27–35, 37, 40–41, 61–67:
 *  - Sets required_elective_credits for active Master's programs (EPM: 12, Accounting: 9)
 *  - Sets Master's graduation GPA = 75% (B / 3.0), duration 24–42 mo (+6 mo ext)
 *  - Sets Doctorate min pass = 71% (B- / 2.7), grad GPA = 75% (B / 3.0), duration 36–60 mo (+12 mo ext)
 *  - Archives unused legacy placeholder courses (is_archived = 1) so active pickers stay clean
 *  - Applies 2022 academic_parameters defaults once (gated by regulation_profile key)
 */
export function ensureLibyanAcademy2022RegulationsApplied(db: Database.Database): void {
  db.transaction(() => {
    // 1. Align active Master's programs (required_elective_credits + Arts. 34, 35, 40)
    db.prepare(
      `UPDATE academic_programs
       SET required_credits = 30,
           required_elective_credits = 12,
           max_elective_credits = 24,
           min_course_pass_grade = 65.0,
           min_graduation_gpa = 75.0,
           min_duration_months = 24,
           max_duration_months = 42,
           max_extension_months = 6,
           max_suspension_terms = 2
       WHERE id = 'prog-msc-cs'`
    ).run();

    db.prepare(
      `UPDATE academic_programs
       SET required_credits = 30,
           required_elective_credits = 9,
           max_elective_credits = 9,
           min_course_pass_grade = 65.0,
           min_graduation_gpa = 75.0,
           min_duration_months = 24,
           max_duration_months = 42,
           max_extension_months = 6,
           max_suspension_terms = 2
       WHERE id = 'prog-mba'`
    ).run();

    // 2. Align any Doctorate programs (Arts. 33, 34, 35, 41)
    db.prepare(
      `UPDATE academic_programs
       SET min_course_pass_grade = 71.0,
           min_graduation_gpa = 75.0,
           min_duration_months = 36,
           max_duration_months = 60,
           max_extension_months = 12,
           max_suspension_terms = 2
       WHERE degree_track = 'DOCTORATE'`
    ).run();

    // 3. Archive legacy placeholder courses that are no longer part of any active study plan
    db.prepare(
      `UPDATE courses
       SET is_archived = 1
       WHERE (
         id IN (
           'crs-cs500',
           'crs-cs601',
           'crs-cs602',
           'crs-cs603',
           'crs-cs604',
           'crs-cs701',
           'crs-ce601',
           'crs-ba601'
         )
         OR code IN ('CS500', 'CS601', 'CS602', 'CS603', 'CS604', 'CS701', 'CE601', 'BA601')
       )
       AND NOT EXISTS (
         SELECT 1 FROM program_study_plan_courses psp WHERE psp.course_id = courses.id
       )`
    ).run();

    // 4. One-time sync of system_config.academic_parameters to Libyan Academy 2022 defaults
    const marker = db
      .prepare(`SELECT value FROM system_config WHERE key = 'regulation_profile'`)
      .get() as { value: string } | undefined;

    if (marker?.value !== 'LIBYAN_ACADEMY_2022_V1') {
      const existingRow = db
        .prepare(`SELECT value FROM system_config WHERE key = 'academic_parameters'`)
        .get() as { value: string } | undefined;
      let existing: Record<string, unknown> = {};
      if (existingRow?.value) {
        try {
          existing = JSON.parse(existingRow.value) as Record<string, unknown>;
        } catch {
          existing = {};
        }
      }

      const regulated2022: Record<string, unknown> = {
        ...existing,
        minCoursePassGrade: 65,
        minGraduationGpa: 75,
        excellentMin: 85,
        veryGoodMin: 75,
        goodMin: 65,
        maxRetakeThresholdScore: 75,
        minTermCreditsLoad: 6,
        maxTermCreditsLoad: 9,
        graduationTermMaxCreditsLoad: 12,
        maxAbsencePct: 25,
        maxSuspensionTerms: 2,
        maxAcademicWarnings: 3,
        maxConsecutiveInterruptedTerms: 2,
        addDropWindowWeeks: 2,
        withdrawalDeadlineWeek: 10,
        incompleteMaxGradeScore: 79,
        minTransferGradeScore: 75,
        maxTransferEquivalencyPct: 50,
        minTransferSyllabusSimilarityPct: 75,
        extensionRequestLeadMonths: 4,
        masterMinDurationMonths: 24,
        masterMaxDurationMonths: 42,
        masterMaxExtensionMonths: 6,
        phdMinDurationMonths: 36,
        phdMaxDurationMonths: 60,
        phdMaxExtensionMonths: 12,
        masterDefenseNoticeWeeks: 2,
        phdDefenseNoticeWeeks: 4,
        defenseCommitteeMaxMonths: 3,
        minorRevisionMaxMonths: 3,
        majorRevisionMaxMonths: 6,
        masterRedefenseMonths: 6,
        phdRedefenseMonths: 12,
        bindingDecreeMaxMonths: 1,
        requiredPrintCopies: 3,
        requiredDigitalCopies: 3,
        diplomaExitMinCredits: 24,
        diplomaExitMinGpa: 65,
        topStudentExemptionMaxTimes: 2,
        topStudentExemptionMinCourses: 3,
      };

      db.prepare(
        `INSERT INTO system_config (key, value, updated_at)
         VALUES ('academic_parameters', ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      ).run(JSON.stringify(regulated2022));

      db.prepare(
        `INSERT INTO system_config (key, value, updated_at)
         VALUES ('regulation_profile', 'LIBYAN_ACADEMY_2022_V1', datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      ).run();
    }
  })();
}

/**
 * Idempotent seed for the official Spring 2026 (ربيع 2026) Accounting Department
 * course result sheets (نموذج نتيجة مقرر دراسي) — ACC 633, ACC 635, ACC 639:
 * - Room: القاعة 14 (HALL-14)
 * - Faculty: أ.د. محمود جمعة المحجوب (ACC 633), د. الطاهر احمد عمر (ACC 635), د. عبدالرزاق محمد بن قناو (ACC 639)
 * - 10 real graduate students and 23 official 50/50 locked grade records
 */
export function ensureAccountingSpring2026ResultsSeeded(db: Database.Database): void {
  const hasDept = db.prepare(`SELECT id FROM departments WHERE id = 'dept-ba'`).get();
  const hasProg = db.prepare(`SELECT id FROM academic_programs WHERE id = 'prog-mba'`).get();
  if (!hasDept || !hasProg) return;

  const gradeLabelsByCode: Record<string, { ar: string; en: string }> = {
    A: { ar: 'ممتاز', en: 'Excellent' },
    'A-': { ar: 'ممتاز (-)', en: 'Excellent (-)' },
    'B+': { ar: 'جيد جداً (+)', en: 'Very Good (+)' },
    B: { ar: 'جيد جداً', en: 'Very Good' },
    'B-': { ar: 'جيد جداً (-)', en: 'Very Good (-)' },
    'C+': { ar: 'جيد (+)', en: 'Good (+)' },
    C: { ar: 'جيد', en: 'Good' },
    F: { ar: 'راسب', en: 'Fail' },
  };

  const facultyMembers: Array<{
    userId: string;
    email: string;
    nationalId: string;
    nameAr: string;
    nameEn: string;
    rankAr: string;
    rankEn: string;
    academicCode: string;
    courseId: string;
  }> = [
    {
      userId: 'usr-inst-acc-mahjoub',
      email: 'm.mahjoub@alrifaq.edu.ly',
      nationalId: 'ACC-FAC-MAHJOUB',
      nameAr: 'أ.د. محمود جمعة المحجوب',
      nameEn: 'Prof. Mahmoud Jumaa Al-Mahjoub',
      rankAr: 'أستاذ دكتور — قسم المحاسبة',
      rankEn: 'Professor — Accounting Dept.',
      academicCode: 'ACC-FAC-002',
      courseId: 'crs-acc608', // ACC 633
    },
    {
      userId: 'usr-inst-acc-qanaou',
      email: 'a.qanaou@alrifaq.edu.ly',
      nationalId: 'ACC-FAC-QANAOU',
      nameAr: 'د. عبدالرزاق محمد بن قناو',
      nameEn: 'Dr. Abdulrazzaq Mohammed Bin Qanaou',
      rankAr: 'أستاذ مشارك — قسم المحاسبة',
      rankEn: 'Assoc. Prof. — Accounting Dept.',
      academicCode: 'ACC-FAC-003',
      courseId: 'crs-acc607', // ACC 639
    },
  ];

  const students: Array<{
    regNo: string;
    nameAr: string;
    nameEn: string;
    nationality: 'ليبي' | 'ليبية';
    enrolledTerm: 'خريف 2025' | 'ربيع 2026';
  }> = [
    // Cohort 4301 (batch 1 — inferred admission semester: خريف 2025)
    { regNo: '4301001', nameAr: 'نجوى سعد العلاقي', nameEn: 'Nagwa Saad Al-Alaqi', nationality: 'ليبية', enrolledTerm: 'خريف 2025' },
    { regNo: '4301004', nameAr: 'إسراء محمد عبد السلام التربي', nameEn: 'Esraa Mohammed Abdulsalam Al-Turbi', nationality: 'ليبية', enrolledTerm: 'خريف 2025' },
    { regNo: '4301008', nameAr: 'فتحي محمد عيسى المكسور', nameEn: 'Fathi Mohammed Issa Al-Maksour', nationality: 'ليبي', enrolledTerm: 'خريف 2025' },
    { regNo: '4301009', nameAr: 'رؤى عبد العاطي علي عون', nameEn: 'Ruaa Abdulati Ali Aoun', nationality: 'ليبية', enrolledTerm: 'خريف 2025' },
    { regNo: '4301010', nameAr: 'عماد محمد عبد الله أبوراس', nameEn: 'Emad Mohammed Abdullah Abouras', nationality: 'ليبي', enrolledTerm: 'خريف 2025' },
    { regNo: '4301011', nameAr: 'دانية خالد رمضان زريبة', nameEn: 'Dania Khaled Ramadan Zureiba', nationality: 'ليبية', enrolledTerm: 'خريف 2025' },
    // Cohort 4302 (batch 2 — inferred admission semester: ربيع 2026)
    { regNo: '43020012', nameAr: 'رمضان أبوزيد رمضان الشارف', nameEn: 'Ramadan Abouzaid Ramadan Al-Sharef', nationality: 'ليبي', enrolledTerm: 'ربيع 2026' },
    { regNo: '43020013', nameAr: 'محمد عبد الحكيم مسعود عبزة', nameEn: 'Mohammed Abdulhakim Masoud Abza', nationality: 'ليبي', enrolledTerm: 'ربيع 2026' },
    { regNo: '43020014', nameAr: 'باسم خليفة المعاوي شنينة', nameEn: 'Basem Khalifa Al-Maawi Shanina', nationality: 'ليبي', enrolledTerm: 'ربيع 2026' },
    { regNo: '43020017', nameAr: 'إسلام محمد الصديق بن لطيف', nameEn: 'Islam Mohammed Al-Siddiq Ben Latif', nationality: 'ليبي', enrolledTerm: 'ربيع 2026' },
  ];

  const results: Array<{
    courseId: string;
    courseSlug: string;
    regNo: string;
    yearwork: number;
    finalExam: number;
    total: number;
    letter: string;
    submittedBy: string;
    deptApprovedBy: string;
    decreeRef: string;
  }> = [
    // Page 1: ACC 633 — دراسات في المحاسبة المالية (القاعة 14 / المجموعة 1 / أ.د. محمود جمعة المحجوب)
    { courseId: 'crs-acc608', courseSlug: 'acc633', regNo: '4301004', yearwork: 43, finalExam: 32, total: 75, letter: 'B', submittedBy: 'usr-inst-acc-mahjoub', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC633-SP2026' },
    { courseId: 'crs-acc608', courseSlug: 'acc633', regNo: '4301008', yearwork: 46, finalExam: 44, total: 90, letter: 'A', submittedBy: 'usr-inst-acc-mahjoub', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC633-SP2026' },
    { courseId: 'crs-acc608', courseSlug: 'acc633', regNo: '4301009', yearwork: 46, finalExam: 44, total: 90, letter: 'A', submittedBy: 'usr-inst-acc-mahjoub', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC633-SP2026' },
    { courseId: 'crs-acc608', courseSlug: 'acc633', regNo: '4301010', yearwork: 20, finalExam: 0, total: 20, letter: 'F', submittedBy: 'usr-inst-acc-mahjoub', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC633-SP2026' },
    { courseId: 'crs-acc608', courseSlug: 'acc633', regNo: '4301011', yearwork: 44, finalExam: 44, total: 88, letter: 'A-', submittedBy: 'usr-inst-acc-mahjoub', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC633-SP2026' },
    { courseId: 'crs-acc608', courseSlug: 'acc633', regNo: '43020014', yearwork: 40, finalExam: 25, total: 65, letter: 'C', submittedBy: 'usr-inst-acc-mahjoub', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC633-SP2026' },
    { courseId: 'crs-acc608', courseSlug: 'acc633', regNo: '43020017', yearwork: 41, finalExam: 42, total: 83, letter: 'B+', submittedBy: 'usr-inst-acc-mahjoub', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC633-SP2026' },

    // Page 2: ACC 635 — المحاسبة الدولية (د. الطاهر أحمد عمر)
    { courseId: 'crs-acc605', courseSlug: 'acc635', regNo: '4301001', yearwork: 41, finalExam: 29, total: 70, letter: 'C+', submittedBy: 'usr-coord-ba', deptApprovedBy: 'usr-graddir', decreeRef: 'RES-ACC635-SP2026' },
    { courseId: 'crs-acc605', courseSlug: 'acc635', regNo: '4301004', yearwork: 49, finalExam: 31, total: 80, letter: 'B+', submittedBy: 'usr-coord-ba', deptApprovedBy: 'usr-graddir', decreeRef: 'RES-ACC635-SP2026' },
    { courseId: 'crs-acc605', courseSlug: 'acc635', regNo: '4301008', yearwork: 45, finalExam: 40, total: 85, letter: 'A-', submittedBy: 'usr-coord-ba', deptApprovedBy: 'usr-graddir', decreeRef: 'RES-ACC635-SP2026' },
    { courseId: 'crs-acc605', courseSlug: 'acc635', regNo: '4301009', yearwork: 45, finalExam: 40, total: 85, letter: 'A-', submittedBy: 'usr-coord-ba', deptApprovedBy: 'usr-graddir', decreeRef: 'RES-ACC635-SP2026' },
    { courseId: 'crs-acc605', courseSlug: 'acc635', regNo: '4301011', yearwork: 44, finalExam: 24, total: 68, letter: 'C+', submittedBy: 'usr-coord-ba', deptApprovedBy: 'usr-graddir', decreeRef: 'RES-ACC635-SP2026' },
    { courseId: 'crs-acc605', courseSlug: 'acc635', regNo: '43020012', yearwork: 45, finalExam: 25, total: 70, letter: 'C+', submittedBy: 'usr-coord-ba', deptApprovedBy: 'usr-graddir', decreeRef: 'RES-ACC635-SP2026' },
    { courseId: 'crs-acc605', courseSlug: 'acc635', regNo: '43020013', yearwork: 46, finalExam: 26, total: 72, letter: 'B-', submittedBy: 'usr-coord-ba', deptApprovedBy: 'usr-graddir', decreeRef: 'RES-ACC635-SP2026' },
    { courseId: 'crs-acc605', courseSlug: 'acc635', regNo: '43020017', yearwork: 42, finalExam: 33, total: 75, letter: 'B', submittedBy: 'usr-coord-ba', deptApprovedBy: 'usr-graddir', decreeRef: 'RES-ACC635-SP2026' },

    // Page 3: ACC 639 — محاسبة تكاليف (القاعة 14 / المجموعة 1 / د. عبدالرزاق محمد بن قناو)
    { courseId: 'crs-acc607', courseSlug: 'acc639', regNo: '4301001', yearwork: 38, finalExam: 45, total: 83, letter: 'B+', submittedBy: 'usr-inst-acc-qanaou', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC639-SP2026' },
    { courseId: 'crs-acc607', courseSlug: 'acc639', regNo: '4301004', yearwork: 41, finalExam: 46, total: 87, letter: 'A-', submittedBy: 'usr-inst-acc-qanaou', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC639-SP2026' },
    { courseId: 'crs-acc607', courseSlug: 'acc639', regNo: '4301008', yearwork: 39, finalExam: 46, total: 85, letter: 'A-', submittedBy: 'usr-inst-acc-qanaou', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC639-SP2026' },
    { courseId: 'crs-acc607', courseSlug: 'acc639', regNo: '4301009', yearwork: 37, finalExam: 45, total: 82, letter: 'B+', submittedBy: 'usr-inst-acc-qanaou', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC639-SP2026' },
    { courseId: 'crs-acc607', courseSlug: 'acc639', regNo: '4301010', yearwork: 37, finalExam: 43, total: 80, letter: 'B+', submittedBy: 'usr-inst-acc-qanaou', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC639-SP2026' },
    { courseId: 'crs-acc607', courseSlug: 'acc639', regNo: '43020012', yearwork: 32, finalExam: 43, total: 75, letter: 'B', submittedBy: 'usr-inst-acc-qanaou', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC639-SP2026' },
    { courseId: 'crs-acc607', courseSlug: 'acc639', regNo: '43020013', yearwork: 33, finalExam: 43, total: 76, letter: 'B', submittedBy: 'usr-inst-acc-qanaou', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC639-SP2026' },
    { courseId: 'crs-acc607', courseSlug: 'acc639', regNo: '43020014', yearwork: 31, finalExam: 7, total: 38, letter: 'F', submittedBy: 'usr-inst-acc-qanaou', deptApprovedBy: 'usr-coord-ba', decreeRef: 'RES-ACC639-SP2026' },
  ];

  const lockedBy = (
    db.prepare(`SELECT id FROM users WHERE id = 'usr-registrar-bus'`).get() as
      | { id: string }
      | undefined
  )?.id ?? null;

  const hasCollege = db.prepare(`SELECT id FROM colleges WHERE id = 'col-bus'`).get();

  db.transaction(() => {
    // 1. Official lecture room (القاعة 14) from ACC 633 & ACC 639 sheets
    db.prepare(
      `INSERT OR IGNORE INTO campus_rooms (
         id, code, name_ar, name_en, building_ar, building_en,
         room_type, floor_label, college_id, capacity, is_virtual, is_active
       ) VALUES (
         'rm-acc-14', 'HALL-14', 'القاعة 14', 'Hall 14',
         'مبنى كلية العلوم الإدارية والمالية', 'Business & Administrative Sciences Building',
         'LECTURE_HALL', '1', ?, 30, 0, 1
       )`
    ).run(hasCollege ? 'col-bus' : null);

    // 2. Faculty instructors from the official result sheets
    const upsertUser = db.prepare(
      `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(id) DO UPDATE SET
         full_name_ar = excluded.full_name_ar,
         full_name_en = excluded.full_name_en,
         academic_rank_ar = excluded.academic_rank_ar,
         academic_rank_en = excluded.academic_rank_en,
         is_active = 1`
    );
    const ensureRole = db.prepare(
      `INSERT OR IGNORE INTO user_roles (id, user_id, role_code) VALUES (?, ?, ?)`
    );
    const ensureScope = db.prepare(
      `INSERT OR IGNORE INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'DEPARTMENT', 'dept-ba')`
    );
    const setCourseInstructor = db.prepare(
      `UPDATE courses SET instructor_user_id = ? WHERE id = ?`
    );

    for (const f of facultyMembers) {
      upsertUser.run(f.userId, f.email, f.nationalId, f.nameAr, f.nameEn, f.rankAr, f.rankEn);
      db.prepare(`UPDATE users SET academic_code = ? WHERE id = ? AND (academic_code IS NULL OR academic_code = '')`).run(
        f.academicCode,
        f.userId
      );
      ensureRole.run(`role-${f.userId}-inst`, f.userId, 'COURSE_INSTRUCTOR');
      ensureScope.run(`scope-${f.userId}-ba`, f.userId);
      setCourseInstructor.run(f.userId, f.courseId);
    }

    // ACC 635 instructor is Dr. Al-Taher Ahmed Omar (usr-coord-ba)
    if (db.prepare(`SELECT id FROM users WHERE id = 'usr-coord-ba'`).get()) {
      db.prepare(`UPDATE users SET academic_code = 'ACC-FAC-001' WHERE id = 'usr-coord-ba' AND (academic_code IS NULL OR academic_code = '')`).run();
      setCourseInstructor.run('usr-coord-ba', 'crs-acc605');
    }

    // 3. Upsert the 10 real Spring 2026 Accounting graduate students
    const studentIdByRegNo = new Map<string, string>();
    for (const s of students) {
      const existing = db
        .prepare(`SELECT id, user_id FROM students WHERE registration_no = ?`)
        .get(s.regNo) as { id: string; user_id: string } | undefined;

      const userId = existing?.user_id ?? `usr-stu-acc-${s.regNo}`;
      const studentId = existing?.id ?? `stu-acc-${s.regNo}`;
      studentIdByRegNo.set(s.regNo, studentId);

      const stuRows = results.filter((r) => r.regNo === s.regNo);
      const passedCount = stuRows.filter((r) => r.total >= 65).length;
      const failedCount = stuRows.filter((r) => r.total < 65).length;
      const earnedCredits = passedCount * 3;
      const cumulativeGpa = Number(
        (stuRows.reduce((sum, r) => sum + r.total, 0) / Math.max(stuRows.length, 1)).toFixed(2)
      );

      if (existing) {
        db.prepare(
          `UPDATE users SET full_name_ar = ?, full_name_en = ?, is_active = 1 WHERE id = ?`
        ).run(s.nameAr, s.nameEn, userId);
        db.prepare(
          `UPDATE students
           SET program_id = 'prog-mba',
               earned_credits = ?,
               cumulative_gpa = ?,
               academic_warnings_count = ?,
               enrolled_term = ?,
               nationality = ?
           WHERE id = ?`
        ).run(earnedCredits, cumulativeGpa, failedCount, s.enrolledTerm, s.nationality, studentId);
      } else {
        upsertUser.run(
          userId,
          `acc.${s.regNo}@alrifaq.edu.ly`,
          `ACC-REG-${s.regNo}`,
          s.nameAr,
          s.nameEn,
          'طالب دراسات عليا',
          'Graduate Student'
        );
        db.prepare(
          `INSERT OR IGNORE INTO students (
             id, registration_no, user_id, program_id, current_state,
             earned_credits, cumulative_gpa, financial_hold, academic_warnings_count,
             enrolled_term, nationality
           ) VALUES (?, ?, ?, 'prog-mba', 'ACTIVE_COURSEWORK', ?, ?, 0, ?, ?, ?)`
        ).run(studentId, s.regNo, userId, earnedCredits, cumulativeGpa, failedCount, s.enrolledTerm, s.nationality);
      }

      ensureRole.run(`role-${userId}-stu`, userId, 'GRADUATE_STUDENT');
      ensureScope.run(`scope-${userId}-ba`, userId);
    }

    // 4. Upsert the 23 official Spring 2026 enrollments & locked 50/50 grade records
    const upsertEnroll = db.prepare(
      `INSERT INTO course_enrollments (
         id, student_id, course_id, term_code, section_code,
         attempt_number, is_retake_for_improvement, absence_percentage,
         has_approved_excuse, is_barred_from_exam
       ) VALUES (?, ?, ?, 'ربيع 2026', 'SEC-1', 1, 0, 0, 0, 0)
       ON CONFLICT(id) DO UPDATE SET
         term_code = 'ربيع 2026',
         section_code = 'SEC-1'`
    );
    const upsertGrade = db.prepare(
      `INSERT INTO grades (
         id, enrollment_id, midterm_score, research_activity, final_exam_score,
         total_score, grade_label_ar, grade_label_en, is_passed, status,
         locked_at, decree_ref, submitted_by_user_id, dept_approved_by_user_id, locked_by_user_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'LOCKED_BY_COLLEGE', '2026-06-25T10:00:00.000Z', ?, ?, ?, ?)
       ON CONFLICT(enrollment_id) DO UPDATE SET
         midterm_score = excluded.midterm_score,
         research_activity = excluded.research_activity,
         final_exam_score = excluded.final_exam_score,
         total_score = excluded.total_score,
         grade_label_ar = excluded.grade_label_ar,
         grade_label_en = excluded.grade_label_en,
         is_passed = excluded.is_passed,
         status = excluded.status,
         decree_ref = excluded.decree_ref,
         submitted_by_user_id = excluded.submitted_by_user_id,
         dept_approved_by_user_id = excluded.dept_approved_by_user_id,
         locked_by_user_id = excluded.locked_by_user_id`
    );

    for (const r of results) {
      const studentId = studentIdByRegNo.get(r.regNo);
      if (!studentId) continue;
      if (!db.prepare(`SELECT id FROM courses WHERE id = ?`).get(r.courseId)) continue;

      const enrollId = `enr-sp26-${r.courseSlug}-${r.regNo}`;
      const gradeId = `grd-sp26-${r.courseSlug}-${r.regNo}`;
      const midterm = Math.ceil(r.yearwork / 2);
      const activity = Math.floor(r.yearwork / 2);
      const labels = gradeLabelsByCode[r.letter] ?? { ar: r.letter, en: r.letter };
      const isPassed = r.total >= 65 ? 1 : 0;

      const submittedBy = db.prepare(`SELECT id FROM users WHERE id = ?`).get(r.submittedBy)
        ? r.submittedBy
        : null;
      const deptApprovedBy = db.prepare(`SELECT id FROM users WHERE id = ?`).get(r.deptApprovedBy)
        ? r.deptApprovedBy
        : null;

      upsertEnroll.run(enrollId, studentId, r.courseId);
      upsertGrade.run(
        gradeId,
        enrollId,
        midterm,
        activity,
        r.finalExam,
        r.total,
        labels.ar,
        labels.en,
        isPassed,
        r.decreeRef,
        submittedBy,
        deptApprovedBy,
        lockedBy
      );
    }

    // 5. Inferred Hall 14 final exam schedules for ACC 633 & ACC 639 (both sheets explicitly list القاعة 14)
    const creatorId = (
      db.prepare(`SELECT id FROM users WHERE id = 'usr-coord-ba'`).get() as { id: string } | undefined
    )?.id ?? lockedBy;
    if (creatorId) {
      const insertSchedule = db.prepare(
        `INSERT OR IGNORE INTO exam_defense_schedules (
           id, event_type, status, term_code, title_ar, title_en,
           room_id, college_id, department_id, course_id, lead_faculty_user_id,
           event_date, start_time, end_time, expected_attendees, decree_ref, notes, created_by_user_id
         ) VALUES (?, 'COURSE_EXAM', 'COMPLETED', 'ربيع 2026', ?, ?, 'rm-acc-14', ?, 'dept-ba', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      insertSchedule.run(
        'eds-sp26-acc633',
        'الامتحان النهائي لمقرر: دراسات في المحاسبة المالية (ACC 633)',
        'Final Exam: Studies in Financial Accounting (ACC 633)',
        hasCollege ? 'col-bus' : null,
        'crs-acc608',
        'usr-inst-acc-mahjoub',
        '2026-06-14',
        '10:00',
        '12:00',
        results.filter((r) => r.courseId === 'crs-acc608').length,
        'RES-ACC633-SP2026',
        'مستنبط من نموذج نتيجة مقرر دراسي — المجموعة 1 / القاعة 14',
        creatorId
      );
      insertSchedule.run(
        'eds-sp26-acc639',
        'الامتحان النهائي لمقرر: محاسبة تكاليف (ACC 639)',
        'Final Exam: Cost Accounting (ACC 639)',
        hasCollege ? 'col-bus' : null,
        'crs-acc607',
        'usr-inst-acc-qanaou',
        '2026-06-18',
        '10:00',
        '12:00',
        results.filter((r) => r.courseId === 'crs-acc607').length,
        'RES-ACC639-SP2026',
        'مستنبط من نموذج نتيجة مقرر دراسي — المجموعة 1 / القاعة 14',
        creatorId
      );
    }

    // 6. Evidence-backed advising logs & recovery plans for at-risk Spring 2026 Accounting students
    const hodAdvisorId = (
      db.prepare(`SELECT id FROM users WHERE id = 'usr-coord-ba'`).get() as { id: string } | undefined
    )?.id;
    if (hodAdvisorId) {
      const insertMeeting = db.prepare(
        `INSERT OR IGNORE INTO advising_meeting_logs (
           id, student_id, advisor_user_id, session_type, delivery_mode,
           meeting_date, duration_minutes, next_compliance_due_date, compliance_outcome,
           topics_ar, topics_en, action_items_ar, action_items_en, decree_ref, created_by_user_id
         ) VALUES (?, ?, ?, 'COURSEWORK_ADVISING', 'IN_PERSON', '2026-06-28', 45, '2027-01-15', ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertPlan = db.prepare(
        `INSERT OR IGNORE INTO advising_plans (
           id, student_id, advising_meeting_id, advisor_user_id, advisor_role,
           subject, advice_message, action_plan, delivery_mode,
           follow_up_due_date, severity, status
         ) VALUES (?, ?, ?, ?, 'HEAD_OF_DEPARTMENT', ?, ?, ?, 'IN_PERSON', '2027-01-15', ?, 'OPEN')`
      );

      // CRITICAL #1: 4301010 Emad — F (20/100, final 00/50) in ACC 633, GPA 50.00%
      const emadId = studentIdByRegNo.get('4301010');
      if (emadId) {
        insertMeeting.run(
          'adv-sp26-4301010',
          emadId,
          hodAdvisorId,
          'AT_RISK',
          'تحليل نتيجة ACC 633 (20% - غياب/درجة نهائي 00) مقابل تفوق ACC 639 (80%)',
          'Review of ACC 633 result (20% - 00 final exam) vs strong ACC 639 score (80%)',
          'التحقق من وجود عذر طبي/إداري للامتحان النهائي، وإعادة تسجيل ACC 633 في الفصل القادم',
          'Verify exam excuse eligibility and re-enroll in ACC 633 next semester',
          'ADV-ACC-SP2026-4301010',
          hodAdvisorId
        );
        insertPlan.run(
          'plan-sp26-4301010',
          emadId,
          'adv-sp26-4301010',
          hodAdvisorId,
          'خطة تعافٍ أكاديمي عاجلة — مقرر ACC 633 والمعدل التراكمي (50.00%)',
          'بناءً على نتائج ربيع 2026، حصلت على تقدير ممتاز في ACC 639 (80%) لكن درجة الامتحان النهائي في ACC 633 كانت 00/50 (المجموع 20%، راسب) مما خفض المعدل التراكمي إلى 50.00% دون الحد الأدنى للنجاح (65%) والتخرج (75%).',
          '1) مراجعة قسم الدراسة والامتحانات للتحقق من وجود عذر رسمي عن الامتحان النهائي.\n2) إعادة تسجيل مقرر ACC 633 في أقرب فصل دراسي متاح.\n3) الالتزام بجلسة متابعة مع رئيس القسم قبل 2027-01-15.',
          'CRITICAL'
        );
      }

      // CRITICAL #2: 43020014 Basem — F (38/100, final 07/50) in ACC 639, borderline C (65%) in ACC 633, GPA 51.50%
      const basemId = studentIdByRegNo.get('43020014');
      if (basemId) {
        insertMeeting.run(
          'adv-sp26-43020014',
          basemId,
          hodAdvisorId,
          'AT_RISK',
          'تحليل الرسوب في ACC 639 (38% - نهائي 07/50) والنجاح الحرج في ACC 633 (65%)',
          'Review of ACC 639 failure (38% - 07/50 final) and borderline ACC 633 pass (65%)',
          'إعداد خطة مذاكرة ومراجعة دورية مع أستاذ ACC 639 وإعادة تسجيل المقرر ودراسة تحسين ACC 633',
          'Structured study plan with ACC 639 instructor, retake ACC 639, consider improving ACC 633',
          'ADV-ACC-SP2026-43020014',
          hodAdvisorId
        );
        insertPlan.run(
          'plan-sp26-43020014',
          basemId,
          'adv-sp26-43020014',
          hodAdvisorId,
          'خطة تعافٍ أكاديمي عاجلة — مقرر ACC 639 والمعدل التراكمي (51.50%)',
          'تُظهر نتائج ربيع 2026 أداءً مقبولاً في أعمال السنة لـ ACC 639 (31/50) مع هبوط حاد في الامتحان النهائي (07/50، المجموع 38%)، ونجاح بالحد الأدنى في ACC 633 (65%). معدل 51.50% يستوجب خطة متابعة فورية.',
          '1) إعادة تسجيل مقرر ACC 639 والالتزام بساعات مكتبية أسبوعية مع د. عبدالرزاق بن قناو.\n2) دراسة خيار إعادة ACC 633 لتحسين المعدل (أقل من 75%).\n3) مراجعة الاستعداد قبل الامتحان النهائي بأسبوعين.',
          'CRITICAL'
        );
      }

      // MODERATE #3: 43020012 Ramadan — GPA 72.50% (2.5 pts below 75% graduation minimum)
      const ramadanId = studentIdByRegNo.get('43020012');
      if (ramadanId) {
        insertPlan.run(
          'plan-sp26-43020012',
          ramadanId,
          null,
          hodAdvisorId,
          'تنبيه أكاديمي وقائي — رفع المعدل التراكمي فوق 75% (الحالي: 72.50%)',
          'اجتزت جميع مقررات ربيع 2026 بنجاح (ACC 635: 70%، ACC 639: 75%)، غير أن المعدل التراكمي الحالي (72.50%) يقل بمقدار 2.50 درجة عن شرط التخرج للماجستير (75%).',
          '1) استهداف تقدير لا يقل عن 80% في المقررات الإجبارية القادمة.\n2) متابعة مبكرة لأداء الامتحانات النصفية وأعمال السنة.',
          'MODERATE'
        );
      }

      // MODERATE #4: 43020013 Mohammed — GPA 74.00% (1.0 pt below 75% graduation minimum)
      const mohammedId = studentIdByRegNo.get('43020013');
      if (mohammedId) {
        insertPlan.run(
          'plan-sp26-43020013',
          mohammedId,
          null,
          hodAdvisorId,
          'تنبيه أكاديمي وقائي — استكمال رفع المعدل التراكمي إلى 75% (الحالي: 74.00%)',
          'اجتزت مقررات ربيع 2026 بنجاح (ACC 635: 72%، ACC 639: 76%)، ويقترب معدلك التراكمي (74.00%) من شرط التخرج (75%) بفارق درجة واحدة فقط.',
          '1) الحفاظ على متوسط 78% فأكثر في المقررات القادمة لضمان تجاوز شرط التخرج.\n2) الاستمرار في التحضير الجيد للامتحان النهائي.',
          'MODERATE'
        );
      }
    }

    // 7. Derived official course result verification records for the 3 signed Spring 2026 sheets
    const issuerId = lockedBy ?? creatorId;
    if (issuerId) {
      const insertDocVerif = db.prepare(
        `INSERT OR IGNORE INTO document_verifications (
           hash, serial_no, form_type, student_id, course_id,
           is_draft_watermark, decree_ref, snapshot_json, issued_by_user_id, issued_at
         ) VALUES (?, ?, 'course_results_roster', NULL, ?, 0, ?, ?, ?, '2026-06-25T10:00:00.000Z')`
      );
      const rosterMeta: Array<{
        courseId: string;
        serialNo: string;
        decreeRef: string;
        instructorAr: string;
        roomAr: string | null;
      }> = [
        { courseId: 'crs-acc608', serialNo: 'CRS-2026-ACC633', decreeRef: 'RES-ACC633-SP2026', instructorAr: 'أ.د. محمود جمعة المحجوب', roomAr: 'القاعة 14' },
        { courseId: 'crs-acc605', serialNo: 'CRS-2026-ACC635', decreeRef: 'RES-ACC635-SP2026', instructorAr: 'د. الطاهر احمد عمر', roomAr: null },
        { courseId: 'crs-acc607', serialNo: 'CRS-2026-ACC639', decreeRef: 'RES-ACC639-SP2026', instructorAr: 'د. عبدالرزاق محمد بن قناو', roomAr: 'القاعة 14' },
      ];
      for (const m of rosterMeta) {
        const cRows = results.filter((r) => r.courseId === m.courseId);
        const passedCount = cRows.filter((r) => r.total >= 65).length;
        const failedCount = cRows.length - passedCount;
        const averageScore = Number(
          (cRows.reduce((sum, r) => sum + r.total, 0) / Math.max(cRows.length, 1)).toFixed(2)
        );
        const snapshot = JSON.stringify({
          collegeNameAr: 'كلية العلوم الإدارية والمالية',
          collegeNameEn: 'College of Business & Administrative Sciences',
          departmentNameAr: 'قسم المحاسبة',
          departmentNameEn: 'Department of Accounting',
          termCode: 'ربيع 2026',
          instructorAr: m.instructorAr,
          roomAr: m.roomAr,
          totalStudents: cRows.length,
          passedCount,
          failedCount,
          averageScore,
        });
        const hash = crypto
          .createHash('sha256')
          .update(`${m.serialNo}|${m.decreeRef}|${snapshot}`)
          .digest('hex');
        insertDocVerif.run(hash, m.serialNo, m.courseId, m.decreeRef, snapshot, issuerId);
      }
    }

    // 8. Inferred Spring 2026 tuition assessment debits using official prog-mba schedule (250 reg + 150/credit)
    // Financial hold stays 0 so student grades/GPAs are never artificially masked without verified payment receipts.
    const schedule = db
      .prepare(`SELECT registration_fee, per_credit_fee FROM tuition_fee_schedules WHERE program_id = 'prog-mba'`)
      .get() as { registration_fee: number; per_credit_fee: number } | undefined;
    const regFee = schedule?.registration_fee ?? 250;
    const perCreditFee = schedule?.per_credit_fee ?? 150;
    const regFeeTypeId = (
      db.prepare(`SELECT id FROM financial_fee_types WHERE id = 'fee-type-reg-term'`).get() as
        | { id: string }
        | undefined
    )?.id ?? null;
    const financeCreatorId = (
      db.prepare(`SELECT user_id FROM user_roles WHERE role_code = 'FINANCE_OFFICER' LIMIT 1`).get() as
        | { user_id: string }
        | undefined
    )?.user_id ?? issuerId;

    if (financeCreatorId) {
      const insertLedger = db.prepare(
        `INSERT OR IGNORE INTO tuition_ledger_entries (
           id, student_id, term_code, entry_type, direction, amount,
           description_ar, description_en, decree_ref, created_by_user_id, fee_type_id, due_date
         ) VALUES (?, ?, 'ربيع 2026', 'TUITION_ASSESSMENT', 'DEBIT', ?, ?, ?, 'FEE-SP2026-ACC-EST', ?, ?, '2026-06-30')`
      );
      for (const s of students) {
        const studentId = studentIdByRegNo.get(s.regNo);
        if (!studentId) continue;
        const registeredCredits = results.filter((r) => r.regNo === s.regNo).length * 3;
        const assessedAmount = regFee + registeredCredits * perCreditFee;
        insertLedger.run(
          `tle-sp26-acc-${s.regNo}`,
          studentId,
          assessedAmount,
          `احتساب تقديري لرسوم ربيع 2026 (${registeredCredits} وحدات × ${perCreditFee} + رسم تسجيل ${regFee} د.ل)`,
          `Derived Spring 2026 tuition assessment (${registeredCredits} cr × ${perCreditFee} + ${regFee} LYD reg fee)`,
          financeCreatorId,
          regFeeTypeId
        );
      }
    }
  })();
}

/**
 * Permanently removes all trial/demo records from a live database while preserving:
 * - Structural configuration, roles, permissions, academic terms, fee schedules, study plans
 * - Real official leadership, faculty, and essential operational admin accounts
 * - Real Accounting & EPM courses, Hall 14, Spring 2026 Accounting students/grades/advising/verifications
 * Sets system_config.demo_data_purged = '1' so restarts never re-insert trial data.
 */
export function purgeTrialDataFromDb(db: Database.Database): void {
  const realStaffIds = [
    'usr-coord-ba',
    'usr-dept-head-cs',
    'usr-graddir',
    'usr-registrar',
    'usr-registrar-bus',
    'usr-inst-acc-mahjoub',
    'usr-inst-acc-qanaou',
    'usr-sysadmin',
    'usr-finance',
    'usr-qa',
    'usr-vp',
    'usr-dean-eng',
    'usr-dean-bus',
  ];

  const trialUserIds = (
    db
      .prepare(
        `SELECT id FROM users
         WHERE id NOT LIKE 'usr-stu-acc-%'
           AND id NOT IN (${realStaffIds.map(() => '?').join(',')})`
      )
      .all(...realStaffIds) as Array<{ id: string }>
  ).map((r) => r.id);

  const hasTable = (name: string) =>
    Boolean(db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name));

  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      // 1. Delete trial student/academic activity records
      const clearAll = [
        'admission_applications',
        'announcements',
        'announcement_acknowledgements',
        'attendance_excuse_requests',
        'attendance_records',
        'attendance_sessions',
        'attendance_alert_logs',
        'credit_transfer_equivalencies',
        'defense_committee_members',
        'document_reissue_requests',
        'faculty_admin_duties',
        'grade_override_requests',
        'notification_logs',
        'notification_outbox',
        'periodic_reports',
        'qa_evidence_items',
        'qa_survey_answers',
        'qa_survey_questions',
        'qa_survey_responses',
        'qa_surveys',
        'student_requests',
        'student_state_transitions',
        'supervisor_assignments',
        'thesis_milestones',
        'theses',
        'advising_meeting_requests',
      ];
      for (const tbl of clearAll) {
        if (hasTable(tbl)) {
          db.prepare(`DELETE FROM ${tbl}`).run();
        }
      }

      // Remove seeded trial graduate archive row(s) while immediately restoring the immutability trigger
      if (hasTable('graduated_student_archives')) {
        const triggerRow = db
          .prepare(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'prevent_graduate_archive_delete'`)
          .get() as { sql?: string } | undefined;
        if (triggerRow?.sql) {
          db.exec('DROP TRIGGER IF EXISTS prevent_graduate_archive_delete');
        }
        try {
          db.prepare(`DELETE FROM graduated_student_archives WHERE id LIKE 'arc-seed-%'`).run();
        } finally {
          if (triggerRow?.sql) {
            db.exec(triggerRow.sql);
          }
        }
      }

      // 2. Keep ONLY real Spring 2026 Accounting records in mixed tables
      db.prepare(`DELETE FROM document_verifications WHERE serial_no NOT LIKE 'CRS-2026-ACC%' OR serial_no IS NULL`).run();
      db.prepare(`DELETE FROM exam_defense_schedules WHERE id NOT LIKE 'eds-sp26-%'`).run();
      db.prepare(`DELETE FROM advising_plans WHERE id NOT LIKE 'plan-sp26-%'`).run();
      db.prepare(`DELETE FROM advising_meeting_logs WHERE id NOT LIKE 'adv-sp26-%'`).run();
      db.prepare(`DELETE FROM tuition_ledger_entries WHERE id NOT LIKE 'tle-sp26-acc-%'`).run();
      db.prepare(`DELETE FROM grades WHERE id NOT LIKE 'grd-sp26-%'`).run();
      db.prepare(`DELETE FROM course_enrollments WHERE id NOT LIKE 'enr-sp26-%'`).run();
      db.prepare(`DELETE FROM students WHERE id NOT LIKE 'stu-acc-%'`).run();

      // 3. Remove trial campus rooms (keep real القاعة 14)
      db.prepare(`DELETE FROM campus_rooms WHERE id != 'rm-acc-14'`).run();

      // 4. Remove trial legacy archived courses not in any active study plan
      db.prepare(
        `DELETE FROM course_prerequisites
         WHERE course_id NOT IN (SELECT course_id FROM program_study_plan_courses)
            OR prerequisite_course_id NOT IN (SELECT course_id FROM program_study_plan_courses)`
      ).run();
      db.prepare(
        `DELETE FROM courses
         WHERE id NOT IN (SELECT course_id FROM program_study_plan_courses)
           AND id NOT IN (SELECT DISTINCT course_id FROM course_enrollments)`
      ).run();

      // 5. Detach trial instructors from real courses (preserve the 3 real Accounting instructors)
      if (trialUserIds.length > 0) {
        const placeholders = trialUserIds.map(() => '?').join(',');
        db.prepare(`UPDATE courses SET instructor_user_id = NULL WHERE instructor_user_id IN (${placeholders})`).run(
          ...trialUserIds
        );
        if (hasTable('student_registry_saved_views')) {
          db.prepare(`DELETE FROM student_registry_saved_views WHERE user_id IN (${placeholders})`).run(
            ...trialUserIds
          );
        }
        if (hasTable('user_permission_overrides')) {
          db.prepare(`DELETE FROM user_permission_overrides WHERE user_id IN (${placeholders})`).run(
            ...trialUserIds
          );
        }
        if (hasTable('user_mfa_settings')) {
          db.prepare(`DELETE FROM user_mfa_settings WHERE user_id IN (${placeholders})`).run(...trialUserIds);
        }
        db.prepare(`DELETE FROM user_roles WHERE user_id IN (${placeholders})`).run(...trialUserIds);
        db.prepare(`DELETE FROM user_scopes WHERE user_id IN (${placeholders})`).run(...trialUserIds);
        db.prepare(`DELETE FROM users WHERE id IN (${placeholders})`).run(...trialUserIds);
      }

      // 6. Permanently mark database as purged so demo seeders stay skipped on restarts
      db.prepare(
        `INSERT INTO system_config (key, value, updated_at)
         VALUES ('demo_data_purged', '1', datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')`
      ).run();
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}








