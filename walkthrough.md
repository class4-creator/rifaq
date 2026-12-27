# Security Summary

**Reviewed Files**: 28
**Issues Resolved**: 28

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Login Enumeration & Password DoS | `server.ts`, `server/auth.ts` | 795, 112 | Login checked account suspension before password verification and passed unbounded passwords directly into `scryptSync`. | High | Fixed | Enforced a 128-character limit before hashing/verification, verified credentials in constant time against a dummy hash when an account is missing, checked suspension only after valid credentials, and added sliding-window failure throttling. |
| MFA Challenge Replay & Lockout | `server.ts`, `server/db.ts`, `server/mfa.ts` | 910, 480, 75 | MFA challenges were stateless, TOTP codes could be replayed within the same time window, and TOTP enrollment verification lacked failure lockouts. | High | Fixed | Added stateful `mfa_challenge_sessions` tracking single-use consumption, 5-attempt lockouts, OTP resend cooldowns, TOTP step replay protection (`last_totp_step`), and `preferredRole` binding. |
| Separation of Powers Escalation | `server.ts`, `server/auth.ts` | 11100, 11340, 445 | Administrators could combine `SYSTEM_ADMIN` with operational roles or modify their own roles/overrides, and an `ALLOW` override ordered first could mask a `DENY` override. | High | Fixed | Blocked combining `SYSTEM_ADMIN`-derived roles with any other role, blocked administrators from editing their own roles/scopes/overrides, enforced `DENY` over `ALLOW` across all overrides, and blocked `ALLOW` grants for read-only roles. |
| Public Admissions Self-Service | `server.ts`, `src/components/admissions/PublicAdmissionsPortal.tsx` | 2056, 1990 | Public tracking update and withdrawal routes allowed modification when an application had no applicant passcode set, and tracking codes were collision-prone. | High | Fixed | Required a verified applicant passcode (`403 APPLICANT_PASSCODE_REQUIRED`) on public update/withdrawal routes, hid self-service controls when no passcode exists, added length caps, and used transactional unique tracking codes. |
| Horizontal Scope Isolation | `server.ts`, `server/services/reports.service.ts` | 2701, 5450, 7781, 8095 | Admissions listing, student attendance overview, official report issuance/listing/fetching/revocation, and comprehensive exam routes failed open or omitted department/college scope checks. | High | Fixed | Replaced fail-open role checks with `getActorAccessScopeHelper(actor).isInScope(...)` and `resolveEffectiveScopeTarget(...)` across all admissions, attendance, exam, and official document routes. |
| Fail-Open Faculty Duty Scoping | `server/services/faculty-performance.service.ts` | 1355 | Administrative duty assignments checked `depts.length > 0`, failing open for users without taught courses or supervised theses. | High | Fixed | Resolved explicit `user_scopes` alongside taught/supervised departments and enforced a strict fail-closed college/department overlap check. |
| Read-Only Guardrail on Saved Views | `server.ts` | 2489, 2621 | `POST` and `DELETE` endpoints for Student Registry Saved Views passed `'GET'` to `checkRbacAndScope`, allowing read-only roles to write and delete views. | Medium | Fixed | Updated the checks to pass `'POST'` and `'DELETE'`, restoring strict `QA_READ_ONLY` enforcement on write mutations. |
| Exam Conflict Scheduling Leak | `server.ts` | 9295 | `GET /exam-schedules/conflicts` was accessible to all roles (including students) and returned unscoped event titles across colleges/departments. | Medium | Fixed | Restricted access to scheduling and oversight roles, removed out-of-scope student/faculty matches, and masked cross-department titles on shared campus room conflicts. |
| QR Verification Host Allowlist | `server.ts` | 383 | When `APP_URL` was unset, `resolveSafeBaseUrl` accepted any syntactically valid `Host` header instead of restricting fallback hosts. | Medium | Fixed | Constrained the host fallback to an explicit allowlist of configured hosts, loopback addresses, and trusted preview domains, defaulting otherwise to `http://localhost:3000`. |
| Oversized Passcode & OTP Handling | `server.ts` | 2756, 3286, 10510 | Student admission creation and applicant enrollment could pass >128-character passcodes into `hashPasscode` before error handling, and MFA verify endpoints lacked an OTP length ceiling. | Medium | Fixed | Added explicit `MAX_PASSCODE_LENGTH` checks returning `400 PASSWORD_TOO_LONG` before hashing and enforced a 32-character OTP ceiling returning `400 INVALID_OTP_FORMAT` before key derivation. |
| Missing Endpoint Rate Limits | `server.ts` | 1380, 1639, 2360, 10466 | Public document/QR verification endpoints, role switching, and authenticated MFA enrollment/verification endpoints lacked sliding-window request throttling. | Medium | Fixed | Added dedicated sliding-window rate limiters (`publicVerifyLimiter`, `roleSwitchLimiter`, `mfaManageLimiter`, `mfaSendLimiter`, `mfaVerifyLimiter`) across public verification, role-switching, and MFA routes. |
| Missing RBAC Check on Active Surveys | `server.ts` | 14580 | `GET /qa/surveys/active-for-me` omitted `checkRbacAndScope`, skipping unified active-role verification. | Low | Fixed | Added `checkRbacAndScope(actor, 'GET', Object.values(RoleCode))` to match all other protected endpoints. |
| API Response Cache & Filename Headers | `server.ts` | 496, 11701, 14087 | Authenticated API JSON responses lacked `Cache-Control: no-store`, template `Content-Disposition` headers used unescaped filenames, and org creation routes did not trim/validate or catch duplicate codes. | Medium | Fixed | Enforced `Cache-Control: no-store, no-cache, must-revalidate, private` on `/api/v1/*` routes, sanitized attachment filenames, and added trim/format validation plus clean `400`/`409` handling on college and department creation. |
| Audit Trail Scoping & Redaction | `server.ts` | 10215 | Audit log queries returned system-wide events and client IP addresses to scoped staff without audit compliance permissions, and parsed JSON unsafely. | Medium | Fixed | Filtered sensitive auth/credential reset actions and redacted `ipAddress` for actors without `AUDIT_COMPLIANCE_VIEW`, filtered scoped staff logs to their assigned org entities, and used `safeJsonParse`. |
| Numeric Input Validation (`NaN` Bypass) | `server.ts`, `server/services/decree501.service.ts`, `server/services/grades.service.ts` | 4918, 5589, 250 | Non-numeric strings or out-of-range absence values coerced to `NaN` or clamped silently instead of returning a validation error. | Medium | Fixed | Added `parseFiniteNumber(...)` and strict `Number.isFinite` + range validation on course credits (`1–6`), grade scores, objective reviews, and absence percentages (`0–100`). |
| Unbounded Spreadsheet & Request Inputs | `server/services/legacy-import.service.ts`, `server/services/attendance.service.ts`, `server.ts` | 90, 420, 6934 | Excel imports did not cap sheet/column counts, excuse petitions accepted arbitrary URI schemes and large batches, and student requests accepted unvalidated types. | Medium | Fixed | Capped Excel workbooks at 20 sheets / 100 columns with early row-cap abort, blocked unsafe URI schemes (`javascript:`, `data:`, `vbscript:`, `file:`) and >50 record IDs on excuse petitions, and whitelisted student request types. |
| Missing Certificate Sandbox Headers | `server.ts` | 5308 | Uploaded excuse certificates served inline lacked a strict `Content-Security-Policy` sandbox header, and responses exposed framework headers. | Medium | Fixed | Added `Content-Security-Policy: sandbox; default-src 'none';` on certificate downloads, disabled `x-powered-by`, and added `nosniff`, `Referrer-Policy`, and `Permissions-Policy` headers while preserving iframe embedding. |
| CSV Formula Injection | `OnlineAdmissionModule.tsx`, `FacultyPerformanceConsole.tsx`, `LegacySisImportManager.tsx`, `QualityAssuranceConsole.tsx` | 613, 69, 373, 602 | Exported CSV cells starting with `=`, `+`, `-`, `@`, tab, or carriage return were not neutralized. | Medium | Fixed | Prefixed formula-leading cells with `'` before quoting across all four CSV exporters. |
| Missing Thesis Column Crash | `server.ts` | 293 | `resolveStudentLatestThesisId` ordered by `updated_at` on a `theses` table without timestamp columns, crashing `POST /profile-qr`. | Medium | Fixed | Updated the query to `SELECT id FROM theses WHERE student_id = ? LIMIT 1`. |
| Unhandled Malformed JSON Errors | `server.ts` | 504 | Malformed JSON request bodies fell through to a generic error trace instead of a clean validation response. | Low | Fixed | Added a JSON `SyntaxError` middleware returning `400 INVALID_JSON`. |
| Public Passcode Claim Race | `server.ts` | 690 | Initial portal passcode claim used a check-then-insert pattern without rate limiting or concurrency protection. | Low | Fixed | Added sliding-window rate limiting, 128-character cap, and atomic `INSERT OR IGNORE` inside a transaction checking `changes === 0`. |
| Transitive Package Review (`exceljs`) | `package.json` | 24 | `bun audit` flagged two moderate transitive advisories (`glob@7.2.3` and `uuid@8.3.2`) inside `exceljs@4.4.0`. | Low | Verified | Confirmed neither `glob` brace ignore patterns nor `uuid` raw buffer parsing receives untrusted user input in spreadsheet export routes. |
| Session Revocation on Credential/Role Change | `server/auth.ts`, `server.ts`, `server/services/faculty-management.service.ts`, `server/db.ts` | 145, 760, 120 | Prior JWTs remained valid until expiration after password resets, self passcode changes, MFA device/recovery revocations, or role/status updates. | High | Fixed | Added per-user `token_version` persisted in `users`, embedded `tv` in signed JWTs, enforced exact version matching in middleware, and rotated tokens on security-sensitive changes. |
| Proxy IP Rate-Limit & Host Isolation | `server.ts` | 460, 482 | Rate limiters could observe proxy socket addresses when forwarded headers were omitted, while honoring forwarded scheme on loopback host fallbacks could rewrite fallback URLs. | Medium | Fixed | Enabled `trust proxy` exclusively for `loopback, linklocal, uniquelocal` and required socket encryption verification when falling back to loopback base URLs. |
| Attendance 6-Digit Check-In Lockout | `server.ts` | 5380 | Timed 6-digit attendance check-in endpoints lacked per-user brute-force lockouts beyond general rate limiting. | Medium | Fixed | Added `attendanceCheckinLimiter` and sliding failure tracking (`attendanceCheckinFailureTracker`) locking out after 6 failed attempts per 5 minutes (`429 ATTENDANCE_CHECKIN_LOCKED`). |
| Faculty Admin Duty Permission & MFA Gate | `server.ts`, `server/db.ts` | 10720, 6220 | Faculty administrative duty mutations reused general workload permissions without a dedicated permission or privileged MFA check. | High | Fixed | Seeded `FACULTY_ADMIN_DUTY_MANAGE` in the permission catalog, added it to `PRIVILEGED_MFA_REQUIRED_PERMISSIONS`, and enforced strict MFA + RBAC checks on all duty mutations. |
| Bulk Import SoD, Protected Accounts & CSV Escape | `server/services/legacy-import.service.ts`, `server.ts` | 485, 790, 11850 | Bulk `staff_users` import could combine privileged roles without SoD checks, modify protected admin/student accounts or the caller's own account, and export unescaped CSV template fields. | High | Fixed | Enforced `validateRoleCombinationSoD`, blocked assigning `SYSTEM_ADMIN`/`GRADUATE_STUDENT` or editing protected/self accounts in preview and commit, rotated `token_version` on update, and hardened `csvEscape`. |
| Admin User Field Bounds & OTP Error Redaction | `server.ts` | 11260, 10540 | User creation/update lacked strict email and role-expiry ISO date checks, and OTP gateway errors returned raw upstream error strings. | Low | Fixed | Enforced `VALID_EMAIL_RE` (`400 INVALID_EMAIL`) and `parseOptionalIsoDate` (`400 INVALID_EXPIRY_DATE`), and mapped upstream OTP failures through `sanitizeGatewayErrorCode`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Database Queries | `server/services/*.ts`, `server.ts` | All queries use parameterized SQLite statements (`better-sqlite3`) without string interpolation of user inputs. |
| Password & Secret Storage | `server/auth.ts`, `.env.example` | Passcodes are hashed with per-user salted `scrypt`; private secrets remain server-side only and are never returned in API payloads or `.env.example`. |
| Decree 501 & HTTP Security Suite | `server/services/decree501.service.ts`, `tests/verify-decree501.ts` | All academic compliance, RBAC, scope isolation, rate-limiting, header, and input-validation checks run automatically against isolated databases and live Express HTTP endpoints. |
| Malicious File Uploads | `server/services/attendance.service.ts` | Excuse certificate uploads validate magic bytes, enforce size limits, and are stored as base64 in SQLite rather than executed on disk. |

## PoC Verification

### Login Account Enumeration & Oversized Passcode Protection

#### Summary
| Field | Value |
|---|---|
| Issue Type | Account Enumeration & Hashing CPU Exhaustion |
| Impact | High |
| Affected File | `server.ts:795`, `server/auth.ts:112` |
| Test Scenario | `POST /api/v1/auth/login` with a 200-char passcode, and with wrong vs. valid passcodes on a suspended account (`is_active = 0`). |

#### How It Was Fixed
Added a 128-character password ceiling (`MAX_PASSCODE_LENGTH`), constant-time verification against `DUMMY_SCRYPT_HASH` when a user record does not exist, and moved the `is_active === 0` check strictly after credential verification succeeds.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | 200-char passcode hits `/api/v1/auth/login` | Rejected at `server.ts` with `400 PASSWORD_TOO_LONG` |
| 2 | Wrong passcode for suspended user reaches `verifyPasscode` | Fails check and returns `401 INVALID_CREDENTIALS` |
| 3 | Valid passcode for suspended user passes `verifyPasscode` | Blocked with `403 ACCOUNT_SUSPENDED` |

#### Conclusion
**Fix Verified** - Wrong credentials produce uniform `401` responses regardless of account existence or suspension, and oversized passcodes are rejected before key derivation.

---

### Separation of Powers & Privilege Escalation Guardrails

#### Summary
| Field | Value |
|---|---|
| Issue Type | Broken Privilege Separation & Override Ordering |
| Impact | High |
| Affected File | `server.ts:11100`, `server.ts:11340`, `server/auth.ts:448` |
| Test Scenario | Admin creates a user with `["SYSTEM_ADMIN", "FINANCE_OFFICER"]`, edits their own role via `PUT /admin/users/:id`, and `checkRbacAndScope` evaluates `[ALLOW, DENY]` overrides on the same permission. |

#### How It Was Fixed
Blocked combining `SYSTEM_ADMIN`-derived roles with any other role, blocked administrators from modifying their own roles/scopes/overrides, deduplicated overrides prioritizing `DENY`, and evaluated all active overrides in `checkRbacAndScope` so `DENY` strictly wins.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /admin/users` sends `["SYSTEM_ADMIN", "FINANCE_OFFICER"]` | Rejected with `403 SEPARATION_OF_POWERS_VIOLATION` |
| 2 | `PUT /admin/users/:selfId` attempts role update | Rejected with `403 SELF_PRIVILEGE_MODIFICATION_BLOCKED` |
| 3 | `checkRbacAndScope` inspects `[ALLOW, DENY]` on `COURSE_CATALOG_MANAGE` | Returns `{ allowed: false, code: 'PERMISSION_REVOKED' }` |

#### Conclusion
**Fix Verified** - Administrators cannot escalate into operational roles, modify their own privileges, or bypass explicit permission denials.

---

### Endpoint Hardening: Saved Views, Faculty Duty Scoping, Exam Conflicts, QR Host & Bounds

#### Summary
| Field | Value |
|---|---|
| Issue Type | Read-Only Bypass, Fail-Open Scoping, Conflict Information Leak & Spoofed Host Fallback |
| Impact | High |
| Affected File | `server.ts:385`, `server.ts:2515`, `server.ts:9300`, `server/services/faculty-performance.service.ts:1355` |
| Test Scenario | HTTP tests executing `POST`/`DELETE /student-registry/saved-views` as a read-only `QA` user, `POST /faculty-admin-duties` by a scoped coordinator against `usr-vp`, `GET /exam-schedules/conflicts` as a student and out-of-scope coordinator, `POST /students` with 200-char passcode, `POST /mfa/whatsapp/verify` with 120-char OTP, and `POST /profile-qr` with `Host: attacker.evil.example`. |

#### How It Was Fixed
Fixed HTTP method enforcement on Saved Views (`POST`/`DELETE`), made `assertFacultyScopeForMutation` fail closed across explicit scopes and taught departments, restricted exam conflict probing to scheduling roles with horizontal redaction of cross-department room conflicts, enforced an allowlist on `resolveSafeBaseUrl`, applied sliding-window rate limits to public verification and MFA routes, and enforced `Cache-Control: no-store` plus strict passcode/OTP length caps.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Read-only QA actor calls `POST`/`DELETE /student-registry/saved-views` | Blocked at `checkRbacAndScope` with `403 QA_READ_ONLY` |
| 2 | CS Coordinator assigns admin duty to `usr-vp` (`POST /faculty-admin-duties`) | Blocked at `assertFacultyScopeForMutation` with `403 SCOPE_ISOLATION_VIOLATION` |
| 3 | Student and CE Coordinator call `GET /exam-schedules/conflicts`; Registrar sends 200-char passcode & 120-char OTP; Director sends `Host: attacker.evil.example` | Student receives `403`, CE Coordinator sees masked shared-room conflict without CS title, oversized secrets return `400`, QR link falls back to `http://localhost:3000/`, and all API responses carry `Cache-Control: no-store` |

#### Conclusion
**Fix Verified** - Live HTTP assertions against an isolated Express server verify read-only enforcement, fail-closed cross-unit isolation, redacted conflict responses, host allowlisting, response cache headers, and input bounds.

---

### Session Revocation via `token_version` Across Passcode, MFA & Role Changes

#### Summary
| Field | Value |
|---|---|
| Issue Type | Stale JWT Session Persistence After Credential or Privilege Mutation |
| Impact | High |
| Affected File | `server/auth.ts:145`, `server.ts:760`, `server/services/faculty-management.service.ts:120` |
| Test Scenario | Sign in to capture JWT `token_v1`, trigger admin password reset and user self passcode change (`POST /api/v1/auth/change-passcode`), then replay `token_v1` against `/api/v1/auth/me`. |

#### How It Was Fixed
Added `token_version` to `users` and embedded the `tv` claim in every issued JWT. Authentication middleware compares `decoded.tv` against `actor.tokenVersion` and rejects stale tokens with `401 TOKEN_REVOKED`, while active UI self-service mutations return and adopt the newly rotated token.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Credential or role update invokes `bumpUserTokenVersion(db, userId)` | `users.token_version` increments atomically in SQLite |
| 2 | Caller replays prior `token_v1` to `GET /api/v1/auth/me` | `authenticateMiddleware` checks `payload.tv !== actor.tokenVersion` |
| 3 | Validation fails mismatch check | Blocked immediately with `401 TOKEN_REVOKED` |

#### Conclusion
**Fix Verified** - Automated tests confirm both admin resets and self passcode rotations invalidate prior JWTs while seamlessly issuing a replacement token to the active session.

---

### Faculty Duty Permission & MFA Gate, Attendance Check-In Lockout, and Bulk Import SoD

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Privilege Gate, Attendance PIN Brute-Force, and Bulk Staff Import Bypass |
| Impact | High |
| Affected File | `server.ts:5380`, `server.ts:10720`, `server/services/legacy-import.service.ts:485` |
| Test Scenario | Replay `POST /faculty-admin-duties` with an explicit `DENY` override on `FACULTY_ADMIN_DUTY_MANAGE` or without verified MFA, submit 6 invalid 6-digit codes to `POST /attendance/sessions/:id/checkin`, and preview `staff_users` CSV rows targeting `SYSTEM_ADMIN` and CSV formulas (`=cmd|'/c calc'!A0`). |

#### How It Was Fixed
Seeded and enforced `FACULTY_ADMIN_DUTY_MANAGE` plus privileged MFA verification on administrative duty endpoints, added sliding-window 6-failure lockout on attendance code check-in, enforced SoD and protected-account guards in both `previewImport` and `commitImport`, and neutralized formula prefixes in `csvEscape`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Actor with `FACULTY_ADMIN_DUTY_MANAGE` denied or missing MFA calls `POST /faculty-admin-duties` | Rejected with `403 PERMISSION_REVOKED` or `403 MFA_REQUIRED` |
| 2 | Student submits 6 bad 6-digit check-in codes to an open session | 7th request fails fast with `429 ATTENDANCE_CHECKIN_LOCKED` |
| 3 | Bulk staff import preview receives protected/self/SoD rows; exporter runs `csvEscape("=1+1")` | Import marks rows as `ERROR` and blocks commit; exporter outputs `"'=1+1"` |

#### Conclusion
**Fix Verified** - Live regression checks confirm explicit privilege revocation, MFA gating, attendance code lockouts, bulk import SoD enforcement, and CSV formula escaping.


