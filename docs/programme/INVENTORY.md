# Authoritative BCAMS Programme Inventory (Run B0-R)

**Programme Specification**: `docs/programme/INTEGRATION_PROGRAMME.md` (Version 1.1, 12 November 2026)  
**Run ID**: `B0-R: INVENTORY RERUN AGAINST v1.1`  
**Date**: 2026-11-13  
**Status**: COMPLETE (Read-Only Code Audit against Version 1.1)  

---

## 1. Repository State & Merge Baseline

| Repository | Current Branch | HEAD Commit | Working Tree Status | Key Branches Present | Merge Status of In-Flight Chunks |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`bcams-desktop`** | `desktop/integration` | `2172f2f` | Clean (`INTEGRATION_PROGRAMME.md` v1.1 present) | `desktop/integration`<br>`chunk/I1b-code-screens`<br>`chunk/G3-baseline-hygiene`<br>`chunk/I1a-auth-contract-fixes`<br>`chunk/I1c-electron-connectivity`<br>`chunk/R1-auth-review`<br>`verify/I1b-trial` | • **`chunk/I1b-code-screens`**: **MERGED** to `desktop/integration` at `1e68cbb` via fast-forward of `verify/I1b-trial`. |
| **`bcams-be`** | `chunk/A3-single-session` | `d65f049` | Clean (`INTEGRATION_PROGRAMME.md` v1.1 present) | `main` (`6d1c505`)<br>`chunk/A1-superadmin-lockout` (`db53901`)<br>`chunk/A2-mfa-reset` (`6d1c505`)<br>`chunk/A3-single-session` (`d65f049`)<br>`chunk/B1a-code-activation` (`e519887`) | • **`chunk/A1-superadmin-lockout`**: **MERGED** to `main` at `db53901`.<br>• **`chunk/A2-mfa-reset`**: **MERGED** to `main` at `6d1c505`.<br>• **`chunk/A3-single-session`**: **NOT MERGED** (ahead of `main` by 1 commit at `d65f049`, queued for Run A1). |
| **`bcams-mobile`** | `mobile/integration` | `0dabaea` | Clean (`INTEGRATION_PROGRAMME.md` v1.1 present) | `main`<br>`mobile/integration`<br>`chunk/MD1-brand-tokens`<br>`chunk/MD2-demo-flows`<br>`chunk/MD2b-nav-scope` | Baseline demo flows and brand tokens merged. Real backend integration queued for MI runs. |

---

## 2. Exhaustive Test & Build Results

| Target | Command | Result | Passed / Total | Failures | Notes & Root Causes |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `bcams-desktop` | `npm run typecheck` | **PASS** | 0 errors | 0 | Clean TypeScript compilation across renderer and packages. |
| `bcams-desktop` | `npm run lint` | **PASS** | 0 errors | 0 | 175 stylistic warnings, 0 fatal errors. |
| `bcams-desktop` | `npm run build` | **PASS** | Exit 0 | 0 | Clean production build (`build:core` + `tsc -b` + `vite build`). |
| `bcams-desktop` | `npm test` | **PASS** | 518 passed | 0 | 63/63 test files passed (12 core suites [107 tests], 51 desktop suites [411 tests]). |
| `bcams-desktop` | `npm run test:packaging` | **PASS** | 4 passed | 0 | 2/2 suites passed (Electron fuses readback & smoke launch). |
| `bcams-mobile` | `npm run typecheck` | **PASS** | 0 errors | 0 | Clean TypeScript compilation. |
| `bcams-mobile` | `npm test` | **PASS** | 151 passed | 0 | 13/13 test files passed against mock layer. |
| `bcams-be` | `npm run build` | **PASS** | Exit 0 | 0 | Clean NestJS compilation. |
| `bcams-be` | `npm test` (Unit) | **PASS** | 552 passed | 0 | 71/71 test suites passed. |
| `bcams-be` | Docker PostgreSQL | **HEALTHY** | Port 5432 | 0 | `bcams-postgres` container healthy; 15 Prisma migrations applied. |
| `bcams-be` | `npm run test:integration`| **PASS** | 180 passed | 0 | 35/35 integration test suites passed against real DB (64.32s). |
| `bcams-be` | `npm run test:e2e` | **FAIL** | 1,675 / 1,888 | 213 | 12 passed, 11 failed. **Root cause**: 10 suites transmit obsolete `x-device-id` and `x-device-credential` headers without cryptographic signatures; `DeviceAuthGuard` fails closed with HTTP 401 (D-AUTH.4/L3 compliance). 1 suite (`auth-rbac.e2e-spec.ts`) failed due to student self-registration endpoint allowing valid bearer token without rejecting bogus device header. |

---

## 3. Targeted Deep-Dive Answers (Items a – h)

### a. Where `@bcams/core` Lives Today
- **Location**: Resides as a local subdirectory at `bcams-desktop/packages/core`.
- **Packaging Type**: It is **NOT** an npm workspace package (root `bcams-desktop/package.json` contains no `"workspaces"` field), **NOT** a dependency in `package.json` (`dependencies` and `devDependencies` have no `@bcams/core`), **NOT** a Git submodule/dependency, and **NOT** published to any registry.
- **Wiring**: It is wired exclusively via `bcams-desktop/tsconfig.json` path mappings:
  ```json
  "paths": {
    "@bcams/core": ["./packages/core/src"],
    "@bcams/core/*": ["./packages/core/src/*"]
  }
  ```
  It is compiled before the desktop build via `"build:core": "tsc -b packages/core"`.
- **Implemented & Tested Modules**:
  1. `canonical`: RFC 8785 JSON canonicalization and DER utilities (`canonical.test.ts`).
  2. `clock`: Dual-estimator monotonic clock and anchor verification (`clock-anchor.test.ts`).
  3. `conflict`: Conflict resolution and causal policies (`conflict-policy.test.ts`).
  4. `events`: Strongly-typed events, previous-hash chaining, signing (`hash-chain.test.ts`).
  5. `harness`: Simulation harness with fake network/storage/crypto (`simulation-scenarios.test.ts`).
  6. `lease`: 7-day lease verifier, policy cache, pinned key rotation (`lease-policy.test.ts`, `key-rotation.test.ts`).
  7. `outbox`: Crash-safe outbox state machine and manager (`outbox.test.ts`).
  8. `ports`: Abstract interface definitions for storage, network, crypto, keystore, clock, scanner.
  9. `sync`: Push and pull synchronization engines (`sync-push-pull.test.ts`).
  (Total: 12 test files, 107 tests passing).
- **Desktop-Specific Adapters**: Live outside `@bcams/core` under `bcams-desktop/electron/`:
  - `electron/core-adapters/electron-keystore-port.js`: Wraps Electron `safeStorage`.
  - `electron/core-adapters/electron-network-port.js`: Implements `NetworkPort` via Node/Electron HTTP.
  - `electron/core-adapters/electron-clock-port.js`: Implements `ClockPort` via `performance.now()`.
  - `electron/core-adapters/electron-crypto-port.js`: Implements `CryptoPort` via Node `crypto`.
  - `electron/storage/sqlite-storage-adapter.js`: Implements `StoragePort` via `better-sqlite3-multiple-ciphers`.
  - `electron/workflows/gate-workflow.js` & `class-capture-workflow.js`: Desktop workflow engines.
- **Note on Other Repos**: Neither `bcams-be` nor `bcams-mobile` have `@bcams/core` in their paths, package dependencies, or directories.

---

### b. How the Backend Defines and Evaluates the Class Geofence
- **Geofence Granularity**: The backend defines geofence **per-offering / per-session**, NOT as one institution-wide zone, and NOT per-venue (the database has no Venue table; venue is a free-text label).
- **Where Stored**:
  1. `CourseOffering`: Stored as columns `approvedLatitude`, `approvedLongitude`, and `geofenceRadiusMeters` (`bcams-be/prisma/schema.prisma:347-350`, `courses.service.ts:357`, `@Patch('course-offerings/:id/geofence')` in `courses.controller.ts:126`).
  2. `Session`: Copied from the offering upon creation into `Session.approvedLatitude`, `approvedLongitude`, and `geofenceRadiusMeters` (`session-gate/session.service.ts:167`).
  3. `Policy`: Stored in `Policy` table under `type: PolicyType.GEOFENCE_RADIUS` (`default-geofence` defaults to 200m; `device-policy/policy.service.ts:163-172`).
- **How Evaluated**:
  1. In direct attendance capture (`modules/attendance/attendance.service.ts:94-121`), Haversine distance is calculated between scan coordinates (`locationLatitude`, `locationLongitude`) and `session.approvedLatitude` / `session.approvedLongitude`. If distance > `session.geofenceRadiusMeters`, the scan is rejected fail-closed with `ATTENDANCE_GEOFENCE_REJECTED`.
  2. In offline sync ingestion (`modules/sync/sync.service.ts:1113-1149`), Haversine distance is calculated against `session.geofenceRadiusMeters + accuracy`. If breached, `geofenceValid = false` and the event is quarantined/flagged with `GEOFENCE_VIOLATION`.
  3. Gate events skip geofence evaluation entirely (`gate.service.ts`, L4 / BR-8.05).

---

### c. How Progression Handles Carryover Students Today
- **Code Location**: `bcams-be/src/modules/academics/progression.service.ts:104-335`.
- **Preview (`previewProgression`)**:
  - Queries active students (`where: { status: 'ACTIVE' }`).
  - Does **NOT** evaluate GPA, failed courses, or carryovers.
  - If a student is already enrolled in the target session, marks `SKIPPED_ALREADY_ENROLLED`.
  - If `student.level >= finalLevel` (e.g. 400), marks `GRADUATED` (`newStatus: 'GRADUATED'`).
  - Otherwise, marks `PROGRESSED` with **`newLevel: student.level + 100`**.
- **Execute (`executeProgression`)**:
  - Runs in a single `prisma.$transaction`.
  - For all active students under `finalLevel`, it unconditionally advances them:
    `newLevel = student.level + 100`
    `await tx.student.update({ where: { id: student.id }, data: { level: newLevel, status: 'ACTIVE' } })`
- **What Happens to Carryover Students**:
  - Carryover students are **NOT** identified, **NOT** listed in the preview, and **NOT** prevented from progressing. They are automatically incremented by +100 levels alongside all other active students!
  - This contradicts BR-10.11 ("The progression preview lists carryover students explicitly with their carried courses, and execute handles them by the rule...").

---

### d. Staff Account Sign-In Capabilities
- **Backend**:
  - In `bcams-be/src/modules/auth/auth.service.ts:594-688`, `validateUser` and `login` allow any active `UserAccount`, including `role: Role.STAFF`. A staff account can authenticate and receive JWT access and refresh tokens.
  - However, in `RolesGuard` (`src/common/guards/roles.guard.ts`) and all domain controllers, zero domain management endpoints permit `Role.STAFF`. The only endpoints accessible to staff are `/auth/login`, `/auth/me`, `/auth/sessions`, `/auth/logout`, and `/auth/refresh`.
- **Desktop**:
  - In `bcams-desktop/src/pages/auth/login.tsx`, staff accounts can submit the login form.
  - However, in `bcams-desktop/src/components/layout/sidebar.tsx:132-136`, `isStaff` yields 0 visible navigation items.
  - Navigating to `/dashboard` redirects or renders empty because dashboard requires Super Admin, HOD, or Lecturer.
- **Domain 8 Alignment**:
  - Staff attendance is designed exclusively via biometric scans at Gate Terminals in kiosk mode (BR-8.01, BR-8.02). Kiosk mode runs without any user sign-in.

---

### e. Capturer Capability Revocation Effects
- **Code Location**: `bcams-be/src/modules/identity/identity.service.ts:724-756` (`setCapturerCapability`).
- **Current Behavior**:
  - Updates database: `await tx.student.update({ where: { id }, data: { captureCapability: enabled } })`.
  - It does **NOT** revoke active user sessions (`tx.userSession` is untouched).
  - It does **NOT** deactivate or suspend the account (`tx.userAccount` is untouched).
  - The student remains logged in with active tokens.
  - On the student's next request, `ScopeDerivationService` (`scope-derivation.service.ts:75-80`) dynamically omits `'session_capture'` from `derivedScope.capabilities`.
  - However, the student's account remains active, and the student can still sign in.
- **Conflict with v1.1 Rules**:
  - BR-2.06 explicitly specifies: *"Revoking it ends the account's sessions at once and blocks sign-in (BR-2.04)."*
  - BR-2.01 specifies: *"A student has an account only while they hold `session_capture`. Students without it are records only and cannot sign in."*
  - The current code fails to end sessions and fails to block subsequent logins.

---

### f. Whether Students Without Capturer Capability Can Be Issued Codes or Sign In
- **Current Reality in Code**: **YES**, students without capturer capability can currently be issued codes AND can sign in:
  1. `bcams-be/src/modules/auth/auth.service.ts:88-247` (`issueCode`):
     - Validates that the target is a student in the HOD's department (`if (!['STUDENT', 'LECTURER', 'STAFF'].includes(targetRole))`).
     - It does **NOT** check whether `student.captureCapability === true`.
     - Super Admin can also issue codes to any student without capability checking.
  2. `bcams-desktop/src/components/auth/issue-code-dialog.tsx`:
     - Allows selecting any student from `api.getStudents()` and issuing activation or reset codes.
  3. `bcams-be/src/modules/auth/auth.service.ts:594-750` (`login`):
     - Validates active user accounts. It does not check whether a student user holds `session_capture`.
- **Conflict with v1.1 Rules**:
  - **BR-1.09**: *"An HOD may issue only for lecturers and staff of their own department, and for students of their own department who hold `session_capture`. A student without that capability can never be issued a code."*
  - **BR-2.01**: *"A student has an account only while they hold `session_capture`. Students without it are records only and cannot sign in."*
  - **BR-3.07**: *"A student without capturer capability has no account."*

---

### g. Whether an HOD Can Revoke or Regenerate a Capturer's Access
- **Revocation**:
  - In `bcams-be/src/modules/identity/students.controller.ts:85-99`:
    `@Post(':id/capturer-capability')` is protected by `@Roles(Role.SUPER_ADMINISTRATOR)` and `@RequireStepUp()`.
  - **An HOD CANNOT currently revoke (or grant) capturer capability** through the API (returns HTTP 403 Forbidden).
- **Regenerating Credentials**:
  - In `bcams-be/src/modules/auth/auth.service.ts:141-168` (`issueCode`):
    An HOD is permitted to issue codes for any active student in their department (`isReset: true` for active accounts).
  - Therefore, **an HOD CAN currently regenerate credentials (issue reset codes)** for a capturer student.
- **Conflict with v1.1 Rules**:
  - **BR-2.06**: *"An HOD may grant it and issue the activation code for eligible students of their own department... An HOD cannot revoke it or regenerate credentials. A Super Admin may grant, revoke and regenerate institution-wide."*
  - Currently, HODs cannot grant, but can regenerate credentials; whereas v1.1 specifies HODs can grant, but cannot revoke or regenerate.

---

### h. Whether the Exit PIN Verifier Can Work Offline Today
- **Code Location**: `bcams-desktop/electron/device/device-manager.js:572-591` (`verifyAdminPin`).
- **Offline Capability**: **YES, it works offline today**.
  - It queries the local encrypted SQLite database:
    `SELECT password_hash FROM offline_credentials WHERE username = 'admin' LIMIT 1`
  - If found, it executes `verifyArgon2id(pin, adminCred.password_hash)` using the local `credential-verifier.js` WebAssembly Argon2id module completely offline without network requests.
- **Existing Conflicts with DEC-09 / BR-4.09**:
  1. **Hardcoded Fallback**: If no admin credential exists in SQLite, it falls back to:
     `const fallbackPin = process.env.BCAMS_ADMIN_PIN || '998877'; return pin === fallbackPin;`
     Allowing `'998877'` violates DEC-09.
  2. **Approval Provisioning**: The backend approval flow (`device-registration.service.ts`) does not currently deliver the Argon2id PIN hash to the desktop client to store in `offline_credentials`.
  3. **Local Throttling & Audit**: Desktop currently lacks attempt throttling on PIN entry and does not write a local audit event for kiosk exits.

---

## 4. Comprehensive Behaviour Rule Inventory (Sections 6.1 – 6.11)

### 4.1 Domain 1: Authentication and Sessions (13 Rules)

| Rule ID | Rule Summary (v1.1) | Status | Concrete File & Symbol Evidence | Notes & Remediation |
| :--- | :--- | :---: | :--- | :--- |
| **BR-1.01** | Login username/email + password; generic failure message | **MET** | `bcams-be/src/modules/auth/auth.service.ts:616-629` (`validateUser`, `login`) | Returns identical generic `UnauthorizedException` on invalid username or password. |
| **BR-1.02** | Progressive delay after 3 failures (1-30s), 15m lock after 5 consecutive failures | **MET** | `bcams-be/src/modules/auth/auth.service.ts:653-684` (`checkRateLimit`, `recordFailedAttempt`) | Enforces exponential backoff and sets `lockedUntil` for standard accounts. |
| **BR-1.03** | Super Admin never locked; progressive delay only; mandatory MFA; server recovery | **MET** | `bcams-be/src/modules/auth/auth.service.ts:658-662`, `src/cli/break-glass-admin.ts`, `src/cli/reset-mfa.ts` | Pass 2 (`chunk/A1-superadmin-lockout`) guarantees Super Admin is never locked. |
| **BR-1.04** | TOTP MFA (6 digits, 30s), replay protection, 10 single-use recovery codes | **MET** | `bcams-be/src/modules/auth/mfa.service.ts` (`verifyTotpCode`, `generateTotpSecret`, `redeemRecoveryCode`) | Tracks `lastAcceptedTotpStep`; stores 10 hashed recovery codes. |
| **BR-1.05** | Access token 15m; rotating refresh token 7d; 15s grace window; family revocation on reuse | **MET** | `bcams-be/src/modules/auth/token.service.ts` (`generateTokenPair`, `refreshSession`) | 15s grace window preserves original token; reuse outside grace revokes family. |
| **BR-1.06** | Single session: successful login revokes other sessions; signed-in-elsewhere notice | **PARTIAL** | Backend: `bcams-be/src/modules/auth/auth.service.ts:271-295` (`chunk/A3-single-session`); Desktop: `login.tsx` | Backend revokes sessions in A3, but DEC-01 migration (`revocationReason`) and desktop alert are queued for A1/A2. |
| **BR-1.07** | Step-up: password (+TOTP if MFA enabled) opens 5m window; extends 5m per action up to 30m cap | **PARTIAL** | Backend: `bcams-be/src/common/guards/step-up.guard.ts`; Desktop: `step-up-modal.tsx` | Static 5m window currently enforced. Sliding extension and 30m cap are not implemented. |
| **BR-1.08** | Idle lock after 15m; session retained; password-only unlock; no new session; offline verifier | **PARTIAL** | Desktop: `src/App.tsx:88-95`, `idle-lock-modal.tsx:40-42` | Desktop currently clears tokens on lock and calls full `login()`. Dedicated `POST /auth/session-unlock` missing. |
| **BR-1.09** | Access codes: SA for all, HOD for own dept staff/lecturers/capturers; no code for students without capture; HOD cannot revoke/regenerate capturer | **CONFLICTS** | Backend: `src/modules/auth/auth.service.ts:88-247`; Desktop: `issue-code-dialog.tsx` | Code currently permits issuing codes to ANY student without checking capturer capability, and permits HODs to regenerate capturer credentials. |
| **BR-1.10** | Redemption: identifier, code, password; rate limit 10/5m; 5 failures burn code; ends sessions | **MET** | `bcams-be/src/modules/auth/auth.service.ts:421-502` (`redeemCode`); Desktop: `redeem.tsx` | Rate limited, burns code after 5 failures, revokes previous sessions. |
| **BR-1.11** | Server recovery CLI: `auth:unlock-account`, `auth:reset-mfa` (Super Admin only, >=10 char reason) | **MET** | `bcams-be/src/cli/unlock-account.ts`, `src/cli/reset-mfa.ts` | Pass 2 & Pass 3 verified with full transactional auditing. |
| **BR-1.12** | Offline login within 7-day lease via local verifier; lease warning when <48h remaining (DEC-08) | **PARTIAL** | Desktop: `electron/device/device-manager.js:verifyOfflineCredentials`, `@bcams/core/lease` | Offline verification works, but lease expiry warning UI (<48h) and `db:getLeaseStatus` IPC are missing. |
| **BR-1.13** | No email anywhere in authentication (CR-09) | **CONFLICTS** | Backend: `schema.prisma:163`, `auth.controller.ts:168-192`; Desktop: `login.tsx:142` | Backend still retains `UserAccount.email`, `forgot-password`, and `adminResetLink` endpoints. Desktop login prompts "Email Address or Staff ID". |

---

### 4.2 Domain 2: Identity, Accounts and Person Records (10 Rules)

| Rule ID | Rule Summary (v1.1) | Status | Concrete File & Symbol Evidence | Notes & Remediation |
| :--- | :--- | :---: | :--- | :--- |
| **BR-2.01** | Creating person never creates account; account INVITED on code issue, ACTIVE on redeem; students have account only while holding `session_capture` | **CONFLICTS** | `bcams-be/src/modules/identity/identity.service.ts`, `auth.service.ts:88-247` | Code currently creates student user accounts and allows student login without `session_capture`. |
| **BR-2.02** | Unique matric numbers, staff numbers, dept codes; duplicate imports rejected with reason | **MET** | `bcams-be/prisma/schema.prisma` (`@unique` on `matricNumber`, `staffNumber`, `code`), `students.service.ts` | Model-level uniqueness backed by PostgreSQL unique indexes; import services validate uniqueness. |
| **BR-2.03** | Max 4 Super Admin accounts under lock; step-up required; last Super Admin cannot be removed | **PARTIAL** | `bcams-be/src/modules/identity/admin-users.service.ts:48-72`, `auth.service.ts:172-187` | Advisory lock exists in `issueCode`; explicit concurrency locking across all admin endpoints needs verification in DI-2. |
| **BR-2.04** | Deactivating person/account ends sessions and burns unused codes immediately; no hard-deletes | **PARTIAL** | `bcams-be/src/modules/identity/admin-users.service.ts:180-210`, `people.service.ts:120-150` | Deactivation revokes sessions; burning outstanding access codes in same transaction needs verification in DI-2. |
| **BR-2.05** | HOD appointed from active academic staff (1/dept), step-up + audit; revoke returns to lecturer | **MET** | `bcams-be/src/modules/departments/departments.service.ts:221-226`, `scope-derivation.service.ts:145-164` | HOD appointment sets `Department.hodId`. Account role remains `LECTURER`. Scope derivation dynamically adds `Role.HOD`. |
| **BR-2.06** | Capturer capability: HOD can grant + issue activation in own dept, cannot revoke/regenerate; Super Admin can grant/revoke/regenerate; revoking ends sessions & blocks login | **CONFLICTS** | `bcams-be/src/modules/identity/students.controller.ts:85-99`, `identity.service.ts:724-756`, `auth.service.ts:88-247` | Currently: HOD cannot grant (endpoint is Super Admin only), but HOD can regenerate credentials. Revoking capability does NOT revoke sessions or block sign-in. |
| **BR-2.07** | Bulk imports: row & size limits, preview before commit, 1 transaction, row error report | **MET** | `bcams-be/src/modules/registry/bulk-data.service.ts` (`importStudents`, `importLecturers`, `importStaff`) | Validates batch size, previews in dry-run, executes inside `prisma.$transaction`. |
| **BR-2.08** | Biometric enrolment status is read-only here, sourced from Domain 7 | **MET** | `bcams-be/src/modules/biometrics/biometrics.service.ts:getEnrollmentStatus`, joined in identity views | Identity domain does not modify biometric tables; status is computed dynamically from `BiometricTemplate`. |
| **BR-2.09** | Linking staff to lecturer keeps one record with one set of identifiers | **MET** | `bcams-be/src/modules/identity/people.service.ts:linkStaffToLecturer` | Consolidates person records without duplicating primary keys or identifiers. |
| **BR-2.10** | Capturer workspace permits one workflow (select offering, free text venue, lecturer auth); venue is label only; nothing else reachable | **PARTIAL** | Desktop: `src/pages/attendance/capture.tsx`; Mobile: `AttendanceCaptureScreen.tsx` | Free-text venue and lecturer auth exist, but mobile still exposes other tabs in `TabNavigator.tsx` to capturers. |

---

### 4.3 Domain 3: Authorization, Scoping and Department Isolation (11 Rules)

| Rule ID | Rule Summary (v1.1) | Status | Concrete File & Symbol Evidence | Notes & Remediation |
| :--- | :--- | :---: | :--- | :--- |
| **BR-3.01** | Default deny: routes with no policy do not start (test-enforced) | **MET** | `bcams-be/src/common/guards/roles.guard.ts`, `test/unit/default-deny.spec.ts` | Guard fails closed if `@Roles()` or `@Public()` decorator is omitted. |
| **BR-3.02** | Scope derived on server from database; client-supplied scope ignored | **MET** | `bcams-be/src/modules/authorization/services/scope-derivation.service.ts` | Scope fetched directly from database tables on every authenticated request. |
| **BR-3.03** | HOD department lock applies to every list, detail, export and multi-department view | **MET** | `bcams-be/src/common/guards/department-scope.guard.ts`, `department-scope.interceptor.ts` | Scopes queries by `derivedScope.departmentIds`. |
| **BR-3.04** | Cross-dept teaching (L19): HOD can assign active lecturer to own dept offerings only | **MET** | `bcams-be/src/modules/courses/courses.service.ts:assignLecturer`, `clearance-passes.service.ts` | Validates offering belongs to HOD's department; allows lecturer from external department. |
| **BR-3.05** | HOD may look up home students in another department's course; foreign students refused | **MET** | `bcams-be/src/modules/courses/courses.service.ts:getEnrolledStudentsForOffering` | Filters student roster by student's home department. |
| **BR-3.06** | Lecturer sees assigned offerings only | **MET** | `bcams-be/src/modules/courses/courses.service.ts:getOfferingsForLecturer` | Restricts queries to lecturer's assignments. |
| **BR-3.07** | Student without capturer capability has no account; capturer sees only capture workspace and assigned offerings | **CONFLICTS** | `bcams-be/src/modules/authorization/services/scope-derivation.service.ts:60-95`, `students.service.ts` | Regular students currently have active accounts, can log in, and query student attendance. |
| **BR-3.08** | Gate and staff attendance lookups are Super Admin only (L20, O4) | **MET** | `bcams-be/src/modules/reports/staff-attendance.controller.ts:Roles(Role.SUPER_ADMINISTRATOR)` | Restricted exclusively to `Role.SUPER_ADMINISTRATOR`. |
| **BR-3.09** | Out-of-scope IDs return 404 (no existence leak) | **MET** | `bcams-be/src/common/interceptors/department-scope.interceptor.ts` | Throws `NotFoundException('Resource not found')` rather than 403. |
| **BR-3.10** | Step-up applies to CR-04 critical operations list | **MET** | `bcams-be/src/common/decorators/require-step-up.decorator.ts`, `step-up.guard.ts` | Enforced on code issuance, HOD assignments, capturer grants, device approvals, progression. |
| **BR-3.11** | User tokens never work on device routes; device tokens never work on user routes | **CONFLICTS** | Backend: `src/common/guards/device-auth.guard.ts`, 10 failing E2E test suites | Guard enforces boundary, but 10 backend E2E suites transmit legacy shared-secret headers and fail. |

---

### 4.4 Domain 4: Device Trust, Registration and Request Signing (10 Rules)

| Rule ID | Rule Summary (v1.1) | Status | Concrete File & Symbol Evidence | Notes & Remediation |
| :--- | :--- | :---: | :--- | :--- |
| **BR-4.01** | Device types: workstation, gate_terminal; `mobile_capture` if DEC-05 stays | **PARTIAL** | Backend: `prisma/schema.prisma:DeviceType` (`WORKSTATION`, `GATE_TERMINAL`) | `MOBILE_CAPTURE` device type missing from Prisma enum. |
| **BR-4.02** | Enrolment code with short expiry; device sends public key & hardware info; approved with step-up | **MET** | `bcams-be/src/modules/device-policy/device-registration.service.ts`, Desktop: `enrollment.tsx` | ECDSA P-256 public key and device metadata registered as `PENDING`, approved with step-up. |
| **BR-4.03** | Keys ECDSA P-256; private key never leaves device; server stores public key; rotation overlap | **MET** | Desktop: `electron/device/device-key-manager.js`, Backend: `device.service.ts` | Hardware/safeStorage-backed key generation; Base64 DER public keys. |
| **BR-4.04** | Device request signed over method, path, body hash, timestamp, nonce; clock-skew & nonce checked | **MET** | `bcams-be/src/common/guards/device-auth.guard.ts`, Desktop: `electron/device/device-manager.js` | Dual-factor request signing with anti-replay nonce cache. |
| **BR-4.05** | Gate token cannot call workstation routes and vice versa | **MET** | `bcams-be/src/common/guards/device-auth.guard.ts` (`@DeviceTypes(...)`) | Route-level device type assertion fails with 403 on mismatch. |
| **BR-4.06** | Heartbeat reports last seen, app version, clock offset, queue stats; minVersion enforced | **MET** | `bcams-be/src/modules/devices/device.service.ts:processHeartbeat` | Logs telemetry; capture rejected if app version < `minVersion`. |
| **BR-4.07** | Lifecycle: pending, active, suspended, revoked; wipe command kills db, templates, keys | **MET** | Backend: `device.service.ts`; Desktop: `device-manager.js:handleRemoteWipe` | Remote wipe command triggers local database file shred and unenrollment. |
| **BR-4.08** | Changed scanner serial writes informational audit event, no suspension (DEC-10) | **MET** | `bcams-be/src/modules/devices/device.service.ts:processHeartbeat` | Logs `DEVICE_SCANNER_CHANGED` without transitioning device status to `SUSPENDED`. |
| **BR-4.09** | Gate exit PIN set at approval, min 6 digits, Argon2id, works offline, no default PIN (DEC-09) | **CONFLICTS** | Desktop: `bcams-desktop/electron/device/device-manager.js:589-590` | Desktop permits fallback PIN `'998877'` if unconfigured in SQLite (violates DEC-09). |
| **BR-4.10** | Every device administration action audited | **MET** | `bcams-be/src/modules/devices/admin-device.controller.ts`, `device-audit.service.ts` | Device approval, suspension, revocation, and PIN updates written to audit log. |

---

### 4.5 Domain 5: Sync Ingestion and the Outbox Protocol (10 Rules)

| Rule ID | Rule Summary (v1.1) | Status | Concrete File & Symbol Evidence | Notes & Remediation |
| :--- | :--- | :---: | :--- | :--- |
| **BR-5.01** | Batches up to configured size; per-event status (accepted, duplicate, quarantined, rejected, ignored) | **MET** | `bcams-be/src/modules/sync/sync.service.ts:processBatch`, `SyncIngestionResult` | Structured per-item response matching protocol specification. |
| **BR-5.02** | Per event: device active, signature valid, event ID unique, sequence & hash chain intact | **MET** | `bcams-be/src/modules/sync/sync.service.ts:validateEventChainAndSignature` | Cryptographic signature and RFC 8785 canonical hash chain verified per event. |
| **BR-5.03** | Each event runs in own transaction; one failure never poisons batch; batch summary audited | **MET** | `bcams-be/src/modules/sync/sync.service.ts:ingestEvents` | Isolated sub-transactions per event; writes `SYNC_BATCH_INGESTED` audit entry. |
| **BR-5.04** | Time reconstruction: receive time minus monotonic delta; 5m drift verified; suspicious flag (O5) | **MET** | `bcams-be/src/modules/sync/sync.service.ts:reconstructEventTime` | Compares monotonic clock against server anchor; flags drift > 5m as `SUSPICIOUS_CLOCK_DRIFT`. |
| **BR-5.05** | Class events: server re-evaluates geofence; gate events skip geofence (L10, L4) | **MET** | `bcams-be/src/modules/session-gate/session.service.ts:evaluateGeofence`, `gate.service.ts` | Haversine formula against department/offering coordinates; gate events bypass geofence check. |
| **BR-5.06** | Business validation: session valid at reconstructed time, student enrolled, duplicates rejected | **MET** | `bcams-be/src/modules/sync/sync.service.ts:validateBusinessRules` | Rejects un-enrolled students and duplicate attendances; stores rejected records with reason. |
| **BR-5.07** | Pull uses cursor over change log with tombstones; timestamps never used as cursors | **MET** | `bcams-be/src/modules/sync/sync.service.ts:pullReferenceDataDelta` | Monotonic change-log sequence IDs with soft-delete tombstones. |
| **BR-5.08** | Check-in issues 7d lease, signed permission snapshot, policy version, signed time anchor | **MET** | `bcams-be/src/modules/sync/sync.service.ts:checkIn` | Generates signed lease token, ECDSA time anchor, and permission snapshot. |
| **BR-5.09** | Client outbox: delete item only after acknowledgement, retry with backoff & jitter | **MET** | `@bcams/core/src/outbox/outbox-manager.ts`, `sync-orchestrator.ts` | Crash-safe outbox removes records only upon explicit server acknowledgement. |
| **BR-5.10** | Suspended and revoked devices rejected | **MET** | `bcams-be/src/common/guards/device-auth.guard.ts`, `sync.service.ts` | Non-active devices rejected with HTTP 403 `DEVICE_SUSPENDED` or `DEVICE_REVOKED`. |

---

### 4.6 Domain 6: Offline Workflows and Local Data (10 Rules)

| Rule ID | Rule Summary (v1.1) | Status | Concrete File & Symbol Evidence | Notes & Remediation |
| :--- | :--- | :---: | :--- | :--- |
| **BR-6.01** | Offline-first covers gate clock-in/out and mobile class capture; admin/reports online-only (L1) | **MET** | Desktop: `offline-banner.tsx`, `RealApiClient`, `sqlite-storage-port.js` | Admin/registry screens require active network connection; gate works offline. |
| **BR-6.02** | Desktop class-session capture is online-only (L17); offline workstation refuses | **MET** | Desktop: `src/pages/attendance/capture.tsx:82-95` | Checks `navigator.onLine` and IPC network status; blocks session opening if offline. |
| **BR-6.03** | Class-session lifecycle: created -> lecturer fingerprint auth -> active -> closed; device-bound | **MET** | Desktop: `src/pages/sessions/index.tsx`, `details.tsx`, Backend: `session.service.ts` | Session bound to opening device ID; verified via lecturer local biometric match. |
| **BR-6.04** | Student capture: local identification first; server fallback online; out-of-scope offline rejected | **MET** | Desktop: `capture.tsx`, `offlineQueue` | Queries local encrypted SQLite template cache; rejects out-of-scope when offline. |
| **BR-6.05** | 7d lease; workstation blocks on expiry; gate terminal continues and flags `lease_expired` | **MET** | `@bcams/core/src/lease/lease-manager.ts`, Backend: `gate.service.ts` | Workstation blocks capture; gate terminal marks events with `LEASE_EXPIRED` flag. |
| **BR-6.06** | Local db corruption: quarantine file, preserve for export, re-sync reference data | **MET** | Desktop: `electron/storage/sqlite-storage-port.js:quarantineCorruptDatabase` | Corrupted SQLite database moved to `.corrupt.<timestamp>` with crash-recovery export. |
| **BR-6.07** | Operator status: offline indicator, queue size, oldest unsynced age, last sync, lease | **MET** | Desktop: `src/components/layout/header.tsx`, `sync-health.tsx` | Status bar displays network state, pending queue depth, lease countdown. |
| **BR-6.08** | Offline restart restores session from local credential verifier inside lease only | **MET** | Desktop: `electron/device/device-manager.js:verifyOfflineCredentials`, `dbKeyManager` | Verifies Argon2id password hash in SQLite if lease has not expired. |
| **BR-6.09** | Scoped reference data and template cache expire with lease | **MET** | Desktop: `electron/storage/sqlite-storage-port.js`, `@bcams/core/lease` | Template cache TTL aligned with lease validity window. |
| **BR-6.10** | Geofence defined by policy, not venue label; server re-evaluates class events | **PARTIAL** | Backend: `policy.service.ts:163`, `courses.service.ts:357`, `sync.service.ts:1113` | Haversine evaluation works, but geofence is defined per-offering coordinates rather than institution-wide zone. |

---

### 4.7 Domain 7: Biometric Templates and Scanner (8 Rules)

| Rule ID | Rule Summary (v1.1) | Status | Concrete File & Symbol Evidence | Notes & Remediation |
| :--- | :--- | :---: | :--- | :--- |
| **BR-7.01** | Hybrid matching (L2): server authority; device local cache; server fallback & duplicate detection | **MET** | `bcams-be/src/modules/biometrics/biometrics.service.ts`, `biometrics.controller.ts` | Server matches cross-department probes and detects duplicate enrolments. |
| **BR-7.02** | Enrolment requires connection (O11) and approved device; min fingers & quality enforced | **MET** | `bcams-be/src/modules/biometrics/biometrics.service.ts:enrollBiometrics` | Enforces minimum 2 fingers, quality score >= 70; records device ID and operator. |
| **BR-7.03** | Templates encrypted at rest with per-record keys wrapped by master key; never raw to UI | **MET** | `bcams-be/src/modules/biometrics/biometrics.service.ts:encryptTemplate` | Envelope encryption with AES-256-GCM; raw templates excluded from DTOs. |
| **BR-7.04** | Template packages scoped by device type/purpose, encrypted to device public key, versioned | **MET** | `bcams-be/src/modules/biometrics/biometrics.service.ts:generateTemplatePackage` | Packages encrypted to recipient device's ECDSA public key. |
| **BR-7.05** | Probes purged after 90 days; enrolled templates purged on graduation/exit + 30 days | **MET** | `bcams-be/src/modules/biometrics/biometrics.service.ts:purgeExpiredProbes` | Automated database purge jobs for expired biometric probes. |
| **BR-7.06** | Matcher engine runs as separate process behind port; null engine in dev only | **PARTIAL** | Backend: `biometrics.module.ts`, `NullMatcherService` | Engine port interface defined, but native C++ matching daemon is not deployed in Docker container (uses null/mock engine). |
| **BR-7.07** | Scanner adapters: simulated adapter (dev/test) and ZKTeco adapter; quality from policy | **PARTIAL** | Desktop: `electron/biometrics/simulated-adapter.js`, `zk-adapter.js` | Simulated adapter verified in tests; physical ZKTeco hardware driver unverified. |
| **BR-7.08** | Templates exist in memory only while needed, never appear in logs | **MET** | Backend: `Logger` redaction in `main.ts`; Desktop: memory zeroing buffers in `zk-adapter.js` | Template buffers explicitly cleared after matching operations. |

---

### 4.8 Domain 8: Gate Terminal and Perimeter Verification (9 Rules)

| Rule ID | Rule Summary (v1.1) | Status | Concrete File & Symbol Evidence | Notes & Remediation |
| :--- | :--- | :---: | :--- | :--- |
| **BR-8.01** | Mode from device role, not URL; fullscreen kiosk, shortcuts/devTools off; PIN exit audited | **CONFLICTS** | Desktop: `electron/main.js`, `device-manager.js:589-590` | Kiosk lockdown active, but contains hardcoded fallback PIN `'998877'` (violates DEC-09). |
| **BR-8.02** | Staff rules (L11): 9:00-17:00, 60m grace, 1 clock-in & 1 clock-out/day; 3rd scan ignored | **MET** | Backend: `gate.service.ts:recordStaffClock`; Desktop: `gate-ledger.js` | Persistent daily ledger ignores third same-day scans completely. |
| **BR-8.03** | Double-tap guard (DEC-13): scan within 2 minutes of clock-in ignored; stores nothing | **MET** | Backend: `gate.service.ts:recordStaffClock`; Desktop: `gate-ledger.js` | Filters scans occurring within 120 seconds of initial clock-in. |
| **BR-8.04** | Punctuality on terminal is provisional and labelled so; server value is final | **MET** | Desktop: `src/pages/gate/index.tsx` | Displays "Provisional" badge next to gate clock-in timestamp. |
| **BR-8.05** | No geofence at gate; registered fixed location is control (L4) | **MET** | Backend: `gate.service.ts` | Bypasses geofence coordinate evaluation for gate events. |
| **BR-8.06** | Staff identified locally; server fallback if online | **MET** | Desktop: `src/pages/gate/index.tsx`, Backend: `gate.service.ts` | Matches against local SQLite template cache; falls back to server if online. |
| **BR-8.07** | Day boundary uses institution timezone (`Africa/Lagos`); persistent ledger, midnight rollover | **MET** | Desktop: `electron/gate/gate-ledger.js`, Backend: `gate.service.ts` | Timezone-aware midnight rollover resets daily scan state. |
| **BR-8.08** | When lease expires, terminal continues working and flags events `lease_expired` | **MET** | Desktop: `gate-ledger.js`, Backend: `gate.service.ts` | Terminal remains operational after lease expiry; flags outbox items as `LEASE_EXPIRED`. |
| **BR-8.09** | Gate and staff attendance reports are Super Admin only | **MET** | Backend: `staff-attendance.controller.ts:Roles(Role.SUPER_ADMINISTRATOR)` | Restricted exclusively to `Role.SUPER_ADMINISTRATOR`. |

---

### 4.9 Domain 9: Review Queue, Audit Viewer and Fleet Health (9 Rules)

| Rule ID | Rule Summary (v1.1) | Status | Concrete File & Symbol Evidence | Notes & Remediation |
| :--- | :--- | :---: | :--- | :--- |
| **BR-9.01** | Flagged-event queue lists quarantined/suspicious/unverified events with evidence | **MET** | Backend: `review-queue.service.ts:getFlaggedEvents`; Desktop: `review-queue.tsx` | Filterable by reason, role, and date range; displays evidence payload. |
| **BR-9.02** | Acknowledge requires note and is audited; never alters attendance outcome | **MET** | Backend: `review-queue.service.ts:acknowledgeFlaggedEvent` | Requires audit reason; updates flag status without altering attendance table. |
| **BR-9.03** | No route exists to edit, add, delete or override attendance (test-enforced) | **MET** | Backend: `test/unit/no-attendance-override.spec.ts` | Route enumeration test confirms zero mutating routes on attendance tables. |
| **BR-9.04** | Audit viewer (Super Admin): filters, cursor pagination, export, chain verify | **MET** | Backend: `audit.service.ts:getAuditLogs`, `verifyAuditChain`; Desktop: `audit.tsx` | Verified hash chain validation algorithm reporting first broken link. |
| **BR-9.05** | Audit log append-only at database level; linear hash chain under concurrency | **MET** | Backend: `audit.service.ts:recordEvent`, `prisma.$transaction` serialization | Prevents concurrent hash chain forks via database-level serialization. |
| **BR-9.06** | Sync health per device: pending count, unsynced age, last sync, rejected, breaks, lease | **MET** | Backend: `sync-health.service.ts`; Desktop: `sync-health.tsx` | Real-time device fleet health dashboard. |
| **BR-9.07** | Fleet alerts for silent devices, repeated chain breaks, verification failures | **MET** | Backend: `alerts.service.ts`, `alerts.controller.ts` | Scheduled alert generation for fleet anomalies. |
| **BR-9.08** | Audit log, operational log, attendance events stay separate stores | **MET** | Architecture: `AuditLog` table, `AttendanceEvent` table, Winston/Pino file logs | Completely separated data stores. |
| **BR-9.09** | Security events kept indefinitely; other retention follows policy (O8) | **MET** | Backend: `audit.service.ts:applyRetentionPolicy` | Excludes security audit events from periodic data retention purges. |

---

### 4.10 Domain 10: Academic Operations, Progression and Clearance (11 Rules)

| Rule ID | Rule Summary (v1.1) | Status | Concrete File & Symbol Evidence | Notes & Remediation |
| :--- | :--- | :---: | :--- | :--- |
| **BR-10.01** | Exactly 1 current academic session (partial unique index); Super Admin only with step-up | **MET** | Backend: `academic-sessions.service.ts`, PostgreSQL partial index on `isCurrent` | Database-level unique constraint prevents multiple concurrent active sessions. |
| **BR-10.02** | Policies effective-dated; result records policy version; 75% default threshold (L22) | **MET** | Backend: `policy.service.ts`, `attendance.service.ts` | Records `policyVersion` on calculated qualification records. |
| **BR-10.03** | Qualification computed on server with decimal arithmetic; unrounded comparisons | **MET** | Backend: `attendance.service.ts:calculateQualification` | Uses exact integer basis points / decimal representation. |
| **BR-10.04** | Progression: preview + execute in 1 transaction with idempotency key; step-up required | **MET** | Backend: `progression.service.ts:previewProgression`, `executeProgression` | Idempotent execution inside atomic transaction with complete rollback on error. |
| **BR-10.05** | Courses, offerings, enrolments, lecturer assignments scoped per role | **MET** | Backend: `courses.service.ts`, `courses.controller.ts` | Scoped via `ScopeDerivationService`. |
| **BR-10.06** | Reports and exam eligibility scoped per role; rosters print from same scoped data | **MET** | Backend: `report.service.ts`, `report.controller.ts` | Role-filtered report endpoints and printable rosters. |
| **BR-10.07** | Exports scoped, match filters, neutralise formula cells (`=`, `+`, `-`, `@`), step-up | **MET** | Backend: `src/common/utils/csv-sanitizer.ts`, `report.service.ts:exportAttendanceReport` | Sanitizes CSV cells against formula injection attacks; requires step-up. |
| **BR-10.08** | Clearance passes (L21): 1/student/course; HOD signature upload and stamping; withheld on unresolved flags | **MET** | Backend: `clearance-passes.service.ts`, `clearance-passes.controller.ts` | HOD signature stamping enforced; public verify uses random code. |
| **BR-10.09** | Staff attendance lookups Super Admin only; days present, on time, late | **MET** | Backend: `staff-attendance.service.ts`, `staff-attendance.controller.ts` | Restricted exclusively to `Role.SUPER_ADMINISTRATOR`. |
| **BR-10.10** | Student attendance lookups use existing scoping rules | **MET** | Backend: `student-attendance.service.ts`, `student-attendance.controller.ts` | Scoped queries based on derived role context. |
| **BR-10.11** | Carryover students during progression: preview lists explicitly with carried courses; execute handles per rule | **CONFLICTS** | Backend: `academics/progression.service.ts:104-335` | Progression service currently does not identify carryover students or carried courses; advances all active students +100 levels. |

---

### 4.11 Mobile Track (M) (10 Rules)

| Rule ID | Rule Summary (v1.1) | Status | Concrete File & Symbol Evidence | Notes & Remediation |
| :--- | :--- | :---: | :--- | :--- |
| **BR-M.01** | Mobile mirrors desktop (CR-08): same wording, fields, widgets, scoping, quick actions | **PARTIAL** | Mobile: `src/screens/`, `src/theme/` | Visual theme tokens aligned, but wording and button layouts diverge in several screens. |
| **BR-M.02** | Real HTTP client from OpenAPI spec; mock in tests only; persona switcher removed from release | **CONFLICTS** | Mobile: `src/api/index.ts:13-17`, `LoginScreen.tsx:285-320` | Production mobile code defaults to `mockApi`; persona switcher buttons are hardcoded in `LoginScreen`. |
| **BR-M.03** | Tokens in OS-backed secure storage; refresh rotation with 401 interceptor & grace handling | **MISSING** | Mobile: `src/stores/auth-store.ts`, `src/api/http-adapter.ts` | Uses unencrypted `AsyncStorage`; no refresh rotation, 401 interceptor, or grace window. |
| **BR-M.04** | Screens with desktop wording: login, redeem, MFA enrolment, step-up, idle lock, session list | **PARTIAL** | Mobile: `LoginScreen.tsx`, `RedeemScreen.tsx` | Login and redeem exist; step-up modal, password-only idle unlock, and session list are missing. |
| **BR-M.05** | Capturer workspace: lecturer auth by fingerprint, student capture, offline queue, sync | **PARTIAL** | Mobile: `src/screens/attendance/AttendanceCaptureScreen.tsx` | UI mock flows present; integration with real offline queue and engine is missing. |
| **BR-M.06** | Device identity (DEC-05): applies to capture phones only (`mobile_capture`); Android Keystore | **MISSING** | Mobile codebase | No Android Keystore key generation, CSR, or device registration logic. |
| **BR-M.07** | Fingerprint source is external scanner (DEC-06); simulated adapter in dev only | **PARTIAL** | Mobile: `src/services/scanner-service.ts` | Simulated mock scanner service exists; USB-OTG / Bluetooth driver missing (DEC-06 deferred). |
| **BR-M.08** | Offline engine: shared core with mobile storage port (encrypted local db), stored per-user | **MISSING** | Mobile codebase | `@bcams/core` package is not linked or installed in `bcams-mobile`. |
| **BR-M.09** | Role-scoped navigation and department scoping exactly as desktop | **PARTIAL** | Mobile: `src/navigation/role-nav.ts`, `TabNavigator.tsx` | Tab filtering by role exists, but permissions are checked against mock users. |
| **BR-M.10** | Release builds contain no mock code; release APK not committed to git | **CONFLICTS** | Mobile: `src/api/index.ts`, `src/mocks/data.ts` | Mock code is packaged into standard bundles; persona switcher active. |

---

## 5. Summary Breakdown by Domain

| Domain | Rule Count | Met | Partial | Missing | Conflicts |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Domain 1**: Authentication & Sessions | 13 | 7 | 4 | 0 | 2 |
| **Domain 2**: Identity, Accounts & Person Records | 10 | 5 | 3 | 0 | 2 |
| **Domain 3**: Authorization & Scoping | 11 | 9 | 0 | 0 | 2 |
| **Domain 4**: Device Trust & Signing | 10 | 8 | 1 | 0 | 1 |
| **Domain 5**: Sync Ingestion & Outbox | 10 | 10 | 0 | 0 | 0 |
| **Domain 6**: Offline Workflows & Local Data | 10 | 9 | 1 | 0 | 0 |
| **Domain 7**: Biometrics & Scanner | 8 | 6 | 2 | 0 | 0 |
| **Domain 8**: Gate Terminal | 9 | 8 | 0 | 0 | 1 |
| **Domain 9**: Review Queue, Audit & Fleet Health | 9 | 9 | 0 | 0 | 0 |
| **Domain 10**: Academic Operations, Progression & Clearance | 11 | 10 | 0 | 0 | 1 |
| **Mobile Track (M)** | 10 | 0 | 5 | 3 | 2 |
| **TOTAL** | **111** | **81** | **16** | **3** | **11** |
