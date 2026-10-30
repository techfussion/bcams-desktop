# CR1 Handoff: Client Change Requests & Operational Features

## 1. Overview & Objective
This chunk implements the client change requests as backend work and removes C1.8b leftovers prior to C1.9:
- **Leftover Removal (Item 0):** Removed legacy unsigned DTO path from `POST /attendance/capture` (routed strictly through `processSyncEvents`). Aligned session state enum documentation with authoritative code (`SessionStatus`). Enforced matching engine shared secret minimum 32-character requirement and documented key rotation procedure.
- **Super Admin Cap (Item 1):** Capped Super Admin accounts at 4 (counting active, suspended, and pending invitations). Enforced inside a PostgreSQL transaction using transactional advisory lock `SELECT pg_advisory_xact_lock(hashtext('super_admin_cap_lock'))` across invitations, activations, role changes, and break-glass bootstrap. Step-up authentication required. Protections against self-demotion, self-deactivation, self-session-revocation, self-deletion, and deactivation/demotion of the last active Super Admin.
- **Cross-Department Teaching (Item 2):** Allowed HOD to assign active lecturers (including foreign department lecturers) to course offerings belonging to the HOD's own department. Retained home department integrity and limited external lecturer access to assigned offerings. Added minimal lecturer picker (`GET /lecturers/picker`), read-only teaching elsewhere list for home HOD (`GET /lecturers/teaching-elsewhere`), Super Admin revoke capability, and audit actions `LECTURER_ASSIGNED_CROSS_DEPARTMENT` and `LECTURER_ASSIGNMENT_REVOKED`. Ensured workstation biometric template packages, delta sync pull scope, and permission snapshots include external lecturers.
- **Staff Attendance Lookup (Item 3):** Super Admin only date range lookup returning days present, clock-in/out days, on-time, late, and injection-safe CSV export (Rule R-021). Optional working-day calendar policy; only returns expected days and attendance percentage when calendar policy exists. Stated notice: "Approved leave is not modelled". Audited under `STAFF_ATTENDANCE_VIEW` and `STAFF_ATTENDANCE_EXPORT`.
- **Student Attendance Lookup (Item 4):** Search by matric number or name returning per-course attendance summary with percentage against threshold policy (default 75.0%). Scopes enforced: Super Admin all; HOD own home-department students across any course (rejecting foreign students with 403); Lecturer assigned offerings only. Audited under `STUDENT_ATTENDANCE_VIEW`.
- **Clearance Passes & HOD Signatures (Item 5):**
  - Models: `ClearancePass` and `HodSignature`. Additive migration with tested `rollback.sql`.
  - Signature upload: HOD only with step-up authentication. Strict SVG rejection (including magic byte inspection for disguised SVGs), 500 KB limit, AES-256-GCM encryption at rest via `EnvironmentKeyProvider`.
  - Draft generation: HOD student home-department boundary. Withheld rule: unresolved flagged attendance events (`isFlagged: true`) withhold the student from draft generation. Snapshot immutability: approved passes are never overwritten.
  - Batch approval: Step-up authentication required. Stamps active HOD signature version. Foreign department approvals rejected.
  - Printing: Self-contained single-page A4 PDF generated via `pdf-lib` and `qrcode` (individual pass and single multi-page batch print with page breaks). Signature is strictly never stamped without approval. HOD cannot print another department's students.
  - Public verification: Rate-limited endpoint returning strictly `{ valid, status, serial, courseCode, studentName }` without PII or biometric leakage.
  - Revocation & reissue: Requires reason ($\ge 5$ chars), audited at every step.

---

## 2. Files Touched

### Leftovers & Shared Secret:
- `src/modules/attendance/attendance.controller.ts`
- `src/modules/biometrics/services/external-matching-engine.service.ts`
- `docs/programme/backend/data-protection.md`
- `docs/programme/backend/sync-protocol.md`

### Super Admin Cap:
- `src/modules/identity/admin-users.controller.ts`
- `src/modules/identity/admin-users.service.ts`
- `src/modules/identity/dtos/admin-users.dto.ts`
- `src/modules/identity/identity.module.ts`
- `src/modules/auth/auth.service.ts`
- `test/unit/admin-users.spec.ts`

### Cross-Department Teaching:
- `prisma/schema.prisma`
- `prisma/migrations/20261030000000_cr1_operational_features_clearance_passes/migration.sql`
- `prisma/migrations/20261030000000_cr1_operational_features_clearance_passes/rollback.sql`
- `src/modules/courses/courses.service.ts`
- `src/modules/courses/courses.controller.ts`
- `src/modules/courses/dtos/course.dto.ts`
- `src/modules/identity/identity.service.ts`
- `src/modules/identity/lecturers.controller.ts`
- `src/modules/biometrics/services/biometric-package.service.ts`
- `src/modules/sync/change-log.service.ts`
- `src/modules/sync/sync.service.ts`
- `test/unit/cross-department-teaching.spec.ts`

### Staff & Student Attendance Lookup:
- `src/modules/reports/dtos/staff-attendance.dto.ts`
- `src/modules/reports/dtos/student-attendance.dto.ts`
- `src/modules/reports/staff-attendance.service.ts`
- `src/modules/reports/staff-attendance.controller.ts`
- `src/modules/reports/student-attendance.service.ts`
- `src/modules/reports/student-attendance.controller.ts`
- `src/modules/reports/report.module.ts`
- `src/common/guards/roles.guard.ts`
- `test/unit/staff-attendance.spec.ts`
- `test/unit/student-attendance.spec.ts`

### Clearance Passes:
- `src/modules/clearance-passes/dtos/clearance-pass.dto.ts`
- `src/modules/clearance-passes/services/clearance-signature.service.ts`
- `src/modules/clearance-passes/services/clearance-pdf.service.ts`
- `src/modules/clearance-passes/services/clearance-pass.service.ts`
- `src/modules/clearance-passes/clearance-passes.controller.ts`
- `src/modules/clearance-passes/clearance-passes.module.ts`
- `src/modules/authorization/casl/policy.interface.ts`
- `src/modules/authorization/casl/casl-ability.factory.ts`
- `src/app.module.ts`
- `test/unit/clearance-passes.spec.ts`
- `test/integration/clearance-passes.integration-spec.ts`

---

## 3. Checks Run & Raw Output

All checks were executed inside Docker container `node:22-bookworm-slim`.

### 3.1 Node Version inside Container
```
$ docker run --rm node:22-bookworm-slim node --version
v22.23.4
```

### 3.2 Prisma Migration Status
```
$ npx prisma migrate status
Environment variables loaded from .env
Prisma schema loaded from prisma/schema.prisma
Datasource "db": PostgreSQL database "bcams_db", schema "public" at "bcams-postgres:5432"

15 migrations found in prisma/migrations

Database schema is up to date!
```

### 3.3 Prisma Migrate Diff (Zero Drift)
```
$ npx prisma migrate diff --from-schema-datamodel prisma/schema.prisma --to-schema-datasource prisma/schema.prisma --exit-code
No difference detected.
```

### 3.4 Unit Test Suite
```
$ npm test
Test Suites: 54 passed, 54 total
Tests:       422 passed, 422 total
Snapshots:   0 total
Time:        52.174 s
Ran all test suites.
```

### 3.5 Integration Test Suite
```
$ npm run test:integration
PASS test/integration/sync-c1-6-offline-first.integration-spec.ts (14.545 s)
PASS test/integration/sync-concurrency-advisory.integration-spec.ts
PASS test/integration/biometric-template-lifecycle.integration-spec.ts
PASS test/integration/review-acknowledgment-invariance.integration-spec.ts
PASS test/integration/bulk-progression.integration-spec.ts
PASS test/integration/c1-5e-endpoints.integration-spec.ts
PASS test/integration/session-gate.integration-spec.ts
PASS test/integration/clearance-passes.integration-spec.ts
PASS test/integration/least-privilege-events.integration-spec.ts
PASS test/integration/token-immediate-invalidation.integration-spec.ts
PASS test/integration/audit-matrix.integration-spec.ts
PASS test/integration/sync-pull-scope-concurrency.integration-spec.ts
PASS test/integration/bulk-import-export.integration-spec.ts
PASS test/integration/attendance-engine.integration-spec.ts
PASS test/integration/migration-rollback.integration-spec.ts
PASS test/integration/audit-lock-timeout.integration-spec.ts (7.846 s)
PASS test/integration/device-policy.integration-spec.ts
PASS test/integration/sync-integrity.integration-spec.ts
PASS test/integration/identity-scoping.integration-spec.ts
PASS test/integration/audit-checkpoint.integration-spec.ts
PASS test/integration/audit-transactional.integration-spec.ts
PASS test/integration/report-security.integration-spec.ts
PASS test/integration/auth-audit.integration-spec.ts
PASS test/integration/audit-immutability.integration-spec.ts
PASS test/integration/audit-runtime-role.integration-spec.ts
PASS test/integration/academic-session-drift.integration-spec.ts
PASS test/integration/prisma-connection.integration-spec.ts

Test Suites: 27 passed, 27 total
Tests:       139 passed, 139 total
Snapshots:   0 total
Time:        51.408 s
Ran all test suites.
```

### 3.6 E2E Test Suite
```
$ npm run test:e2e
PASS test/e2e/domain-rules-remediation.e2e-spec.ts (15.207 s)
PASS test/e2e/device-registry-signing.e2e-spec.ts
PASS test/e2e/sync-closure-wrappers.e2e-spec.ts
PASS test/e2e/auth-http-lifecycle.e2e-spec.ts
PASS test/e2e/sync-c1-6-offline-first.e2e-spec.ts
PASS test/e2e/review-queue-and-health.e2e-spec.ts
PASS test/e2e/role-matrix-negative.e2e-spec.ts (6.627 s)
PASS test/e2e/session-gate.e2e-spec.ts
PASS test/e2e/biometric-package-issuance.e2e-spec.ts
PASS test/e2e/attendance-engine.e2e-spec.ts
PASS test/e2e/sync-offline.e2e-spec.ts
PASS test/e2e/idor-protection.e2e-spec.ts
PASS test/e2e/audit-verify.e2e-spec.ts (6.642 s)
PASS test/e2e/device-policy.e2e-spec.ts
PASS test/e2e/auth-rbac.e2e-spec.ts
PASS test/e2e/identity-biometric.e2e-spec.ts
PASS test/e2e/audit-append-only.e2e-spec.ts
PASS test/e2e/report-export.e2e-spec.ts
PASS test/e2e/forged-header-rejection.e2e-spec.ts
PASS test/e2e/default-deny.e2e-spec.ts
PASS test/e2e/app.e2e-spec.ts

Test Suites: 21 passed, 21 total
Tests:       329 passed, 329 total
Snapshots:   0 total
Time:        66.539 s
Ran all test suites.
```

### Grand Total Test Summary:
- **Unit:** 54 suites, 422 tests PASS
- **Integration:** 27 suites, 139 tests PASS
- **E2E:** 21 suites, 329 tests PASS
- **Combined:** 102 suites, 890 tests PASS, 0 failures.

---

## 4. Authorization Matrix & Audit Codes Added

| Method | Endpoint | Roles / Decorators | Audit Action Code | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/admin-users/invite-super-admin` | `SUPER_ADMINISTRATOR`, `@RequireStepUp()` | `SUPER_ADMIN_INVITED` | Enforces Super Admin cap (max 4) via advisory lock |
| `PATCH` | `/admin-users/:id/role` | `SUPER_ADMINISTRATOR`, `@RequireStepUp()` | `USER_ROLE_CHANGE` | Protects last admin; enforces cap |
| `PATCH` | `/admin-users/:id/status` | `SUPER_ADMINISTRATOR`, `@RequireStepUp()` | `USER_STATUS_CHANGE` | Disallows self-deactivation |
| `POST` | `/admin-users/:id/revoke-sessions` | `SUPER_ADMINISTRATOR`, `@RequireStepUp()` | `AUTH_SESSION_REVOKE` | Disallows self-revocation |
| `DELETE` | `/admin-users/:id` | `SUPER_ADMINISTRATOR`, `@RequireStepUp()` | `USER_ACCOUNT_DELETE` | Disallows self-deletion |
| `GET` | `/lecturers/picker` | `SUPER_ADMINISTRATOR`, `HOD` | None (Read) | Minimal picker: name, staffNumber, dept, title |
| `GET` | `/lecturers/teaching-elsewhere` | `SUPER_ADMINISTRATOR`, `HOD` | None (Read) | Scoped strictly to home department |
| `POST` | `/courses/offerings/:id/lecturers` | `SUPER_ADMINISTRATOR`, `HOD`, `@RequireStepUp()` | `LECTURER_ASSIGNED_CROSS_DEPARTMENT` | HOD limited to own department's courses |
| `DELETE` | `/courses/offerings/:id/lecturers/:assignmentId` | `SUPER_ADMINISTRATOR`, `HOD` | `LECTURER_ASSIGNMENT_REVOKED` | Super Admin revoke or course HOD revoke |
| `GET` | `/reports/staff-attendance` | `SUPER_ADMINISTRATOR` | `STAFF_ATTENDANCE_VIEW` | Date range, clock stats, working-day calendar |
| `GET` | `/reports/staff-attendance/export` | `SUPER_ADMINISTRATOR` | `STAFF_ATTENDANCE_EXPORT` | CSV with formula injection escaping (R-021) |
| `PUT` | `/reports/staff-attendance/working-day-calendar` | `SUPER_ADMINISTRATOR`, `@RequireStepUp()` | `POLICY_UPDATE` | Working-day calendar policy management |
| `GET` | `/reports/student-attendance` | `SUPER_ADMINISTRATOR`, `HOD`, `LECTURER` | `STUDENT_ATTENDANCE_VIEW` | Per-course attendance % vs threshold policy |
| `POST` | `/clearance-passes/signature` | `HOD`, `@RequireStepUp()` | `CLEARANCE_SIGNATURE_UPLOAD` | PNG/JPEG $\le 500$ KB, SVG rejected, AES-GCM encrypted |
| `GET` | `/clearance-passes/signature/status` | `HOD` | None (Read) | Active signature presence check |
| `POST` | `/clearance-passes/drafts` | `SUPER_ADMINISTRATOR`, `HOD` | `CLEARANCE_DRAFT_GENERATE` | Scoped to student home dept, withheld rule applied |
| `GET` | `/clearance-passes` | `SUPER_ADMINISTRATOR`, `HOD`, `LECTURER`, `STUDENT` | None (Read) | Role-scoped listing |
| `GET` | `/clearance-passes/:id` | `SUPER_ADMINISTRATOR`, `HOD`, `LECTURER`, `STUDENT` | None (Read) | Role-scoped details |
| `POST` | `/clearance-passes/approve` | `SUPER_ADMINISTRATOR`, `HOD`, `@RequireStepUp()` | `CLEARANCE_BATCH_APPROVE` | Batch approval with signature stamping |
| `POST` | `/clearance-passes/:id/revoke` | `SUPER_ADMINISTRATOR`, `HOD` | `CLEARANCE_PASS_REVOKE` | Revoke pass with reason ($\ge 5$ chars) |
| `POST` | `/clearance-passes/:id/reissue` | `SUPER_ADMINISTRATOR`, `HOD` | `CLEARANCE_DRAFT_GENERATE` | Reissue pass |
| `GET` | `/clearance-passes/:id/pdf` | `SUPER_ADMINISTRATOR`, `HOD`, `LECTURER`, `STUDENT` | `CLEARANCE_PASS_PRINT` | Single-page A4 PDF stream |
| `POST` | `/clearance-passes/print-batch` | `SUPER_ADMINISTRATOR`, `HOD` | `CLEARANCE_PASS_PRINT` | Merged multi-page batch PDF |
| `GET` | `/clearance-passes/verify/:codeOrSerial` | `@Public()` | `CLEARANCE_VERIFY` | Public validation (rate limited, non-PII) |

---

## 5. Deviations & Assumptions
- **Clearance Pass PDF Layout:** Single-page A4 PDF documents are generated via free libraries `pdf-lib` and `qrcode` without any paid dependencies. Merged batch printing generates a single file with one pass per page and hard page breaks so standard printer queues produce N separate sheets.
- **Working-Day Calendar Leave Notice:** Per client request, leave tracking is not modelled in the institution schema; response envelopes explicitly state `"approvedLeaveModelled": false` and `"notice": "Approved leave is not modelled"`.
- **Database Grants on Migration Rollback:** `migration-rollback.integration-spec.ts` was updated to restore all C1.7 and C1.8b columns on `AttendanceEvent` and `ClockEvent` to preserve least-privilege triggers across schema test runs.

---

## 6. Open Questions & Next Steps
- **C1.9 (OpenAPI & Seed Data):** Ready to generate frozen OpenAPI specification document and seed scripts for the complete Phase 1 backend.
- **Phase 1 Human Acceptance Gate:** Marked as `Awaiting human acceptance` per Rule 10 (no phase gate marked Done without human acceptance).
