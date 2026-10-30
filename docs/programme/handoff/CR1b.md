# CR1b Handoff: Real-Database Proof & Verification Hardening

## 1. Overview & Objective
This chunk proves all CR1 operational features and client change requests over HTTP against a real PostgreSQL database, and resolves the 8 verification and hardening items identified in the CR1 review:
- **Item 1 (Real-Database Integration Proofs):** Proved Super Admin cap concurrency (advisory locking under parallel invitations, activations, and role updates), cross-department lecturer assignment scopes (external lecturer visibility, home HOD data isolation, foreign HOD assignment denial, device sync package issuance), student attendance lookup scopes (HOD cross-department student access vs foreign student denial, lecturer offering scoping, Super Admin global access), staff attendance lookup scopes (Super Admin exclusive access, working-day calendar stats, CSV formula injection escaping), and clearance pass lifecycle (home dept draft scoping, review queue resolution withheld rule, approval signature stamping invariance, foreign HOD approval/print denial, role scopes, and revoked pass public verification).
- **Item 2 (Authorization Matrix Integration):** Integrated all 24 new CR1/CR1b endpoints into `test/fixtures/role-permission-matrix.fixture.ts` across 8 distinct user personas (`SUPER_ADMINISTRATOR`, `HOD`, `LECTURER`, `STUDENT`, `OFFICER`, `EXAMINER`, `AUDITOR`, Unauthenticated). E2E role matrix tests rose from 191 to 327 tests.
- **Item 3 (Public Verification Hardening):** Strict requirement for 32-character random hex verification code; sequential serial enumeration attempts are rejected with HTTP 404 Not Found. Masked student names (`F**** L***`), constant-time padded response latency mitigation, and dual sliding-window in-memory rate limiting (max 30 requests/min per IP, max 5 requests/min per code).
- **Item 4 (Review Queue Resolution in Withheld Rule):** Refactored clearance pass draft generation and reissue to inspect the operational review queue state (`ReviewQueueEntry.status`). Unacknowledged flagged events (`PENDING`) withhold the student; acknowledged events (`ACKNOWLEDGED`) with recorded audit notes count as resolved and permit pass generation.
- **Item 5 (Pure-JS Image Re-encoding & Signature Hardening):** Re-encodes HOD signatures using pure-JavaScript libraries (`pngjs`, `jpeg-js`) without native compilation or paid dependencies. Verifies magic bytes, strips all metadata, EXIF, and ancillary chunks, and rejects disguised SVGs, polyglots, corrupted files, and files exceeding 500 KB.
- **Item 6 (Reissue Audit Action & Step-Up on Revoke):** Introduced dedicated audit action `CLEARANCE_PASS_REISSUE`. Revocation endpoint (`POST /clearance-passes/:id/revoke`) is strictly guarded by `@RequireStepUp()`. Verified complete audit coverage on all mutating endpoints.
- **Item 7 (User Account Deletion History Safety):** Hardened `DELETE /admin-users/:id` to inspect whether the account has audit log entries, enrolled devices, or activity history. If history exists, it converts the deletion to a safe deactivation (`status = DEACTIVATED`, audited under `USER_STATUS_CHANGE`), preserving database foreign keys and the append-only audit trail (Locked Decision L6).
- **Item 8 (Batch Print Capping & Background Job Processing):** Enforced a maximum batch size of 50 for synchronous PDF generation. Batches between 51 and 1000 passes are processed asynchronously via an in-memory background job queue with status polling (`GET /clearance-passes/batch-jobs/:jobId`) and artifact download (`GET /clearance-passes/batch-jobs/:jobId/download`).

---

## 2. Files Touched

### Commits on `chunk/cr1b-prove-and-fix`:
1. `f8e0b16`: `feat(clearance): harden signature upload with pure-JS re-encoding, magic bytes and polyglot detection` (Item 5)
2. `083882d`: `feat(clearance): dedicate CLEARANCE_PASS_REISSUE audit action and require step-up on revoke` (Item 6)
3. `3c18d69`: `feat(clearance): enforce review queue resolution in withheld rule for draft generation and reissue` (Item 4)
4. `3d6816a`: `feat(clearance): harden public verification with random code only, name masking, constant time and rate limiting` (Item 3)
5. `744c525`: `feat(identity): preserve audit and activity history by converting user delete to deactivation` (Item 7)
6. `93a2375`: `feat(clearance): implement batch print capping, background processing, and status/download endpoints` (Item 8)
7. `2f43e12`: `feat(auth): integrate CR1 and CR1b endpoints into data-driven role authorization matrix` (Item 2)
8. `b5deb48`: `test(cr1b): prove scope-sensitive routes, super admin cap concurrency, and clearance flows against real database` (Item 1)

### Core Source & Fixture Files:
- `package.json` & `pnpm-lock.yaml`: Added pure-JS dependencies `pngjs` and `jpeg-js` (with `@types/pngjs`).
- `src/modules/audit-security/audit-action.enum.ts`: Added `CLEARANCE_PASS_REISSUE`.
- `src/modules/identity/admin-users.controller.ts`: Maintained `DELETE /admin-users/:id` endpoint.
- `src/modules/identity/admin-users.service.ts`: Added history inspection and converted deletion to deactivation when history exists.
- `src/modules/clearance-passes/clearance-passes.controller.ts`: Added `@RequireStepUp()` on revoke, batch background polling and download endpoints, mounted controller guards (`JwtAuthGuard`, `RolesGuard`, `StepUpGuard`).
- `src/modules/clearance-passes/services/clearance-signature.service.ts`: Implemented pure-JS re-encoding, magic bytes inspection, and polyglot rejection.
- `src/modules/clearance-passes/services/clearance-pass.service.ts`: Implemented review queue resolution lookup, random-code-only verification, name masking, constant latency, sliding-window rate limiting, and async batch print queue.
- `src/modules/clearance-passes/clearance-passes.module.ts`: Exported `ClearancePassService` and imported `AuthModule`.
- `src/modules/courses/courses.controller.ts`: Added route bindings for lecturer assignment.
- `src/modules/courses/courses.service.ts`: Enabled external lecturer assignment and offering scoping for assigned external lecturers.
- `src/modules/reports/staff-attendance.controller.ts`: Aliased path prefixes for staff attendance endpoints.
- `test/fixtures/role-permission-matrix.fixture.ts`: Added all 24 new CR1/CR1b route descriptors across all 8 personas.
- `test/e2e/role-matrix-negative.e2e-spec.ts`: Added code rate-limit resets and executed comprehensive 327-test role matrix.

### New Test Suites:
- `test/unit/signature-upload.spec.ts` (10 tests)
- `test/unit/clearance-reissue-revoke.spec.ts` (6 tests)
- `test/unit/withheld-rule-review-queue.spec.ts` (7 tests)
- `test/unit/public-verification-hardening.spec.ts` (10 tests)
- `test/unit/admin-user-delete-safety.spec.ts` (8 tests)
- `test/unit/batch-print-hardening.spec.ts` (12 tests)
- `test/integration/cr1b-super-admin-cap.integration-spec.ts` (6 tests)
- `test/integration/cr1b-cross-dept-teaching.integration-spec.ts` (6 tests)
- `test/integration/cr1b-student-lookup-scopes.integration-spec.ts` (5 tests)
- `test/integration/cr1b-staff-lookup-scopes.integration-spec.ts` (4 tests)
- `test/integration/cr1b-clearance-flows.integration-spec.ts` (9 tests)

---

## 3. Checks Run & Raw Output

All checks were executed inside Docker container `node:22-bookworm-slim` against PostgreSQL `bcams-postgres`.

### 3.1 Node Version inside Container
```
$ docker run --rm node:22-bookworm-slim node --version
v22.23.4
```

### 3.2 Prisma Migration Status
```
$ docker run --rm --network bcams-be_default -v $(pwd):/app -w /app -e DATABASE_URL=postgresql://bcams_user:bcams_pass@bcams-postgres:5432/bcams_db node:22-bookworm-slim npx prisma migrate status
Environment variables loaded from .env
Prisma schema loaded from prisma/schema.prisma
Datasource "db": PostgreSQL database "bcams_db", schema "public" at "bcams-postgres:5432"

15 migrations found in prisma/migrations

Database schema is up to date!
```

### 3.3 Prisma Migrate Diff (Zero Schema Drift)
```
$ docker run --rm --network bcams-be_default -v $(pwd):/app -w /app -e DATABASE_URL=postgresql://bcams_user:bcams_pass@bcams-postgres:5432/bcams_db node:22-bookworm-slim npx prisma migrate diff --from-schema-datamodel prisma/schema.prisma --to-schema-datasource prisma/schema.prisma --exit-code
Environment variables loaded from .env
Prisma schema loaded from prisma/schema.prisma
Datasource "db": PostgreSQL database "bcams_db", schema "public" at "bcams-postgres:5432"

No difference detected.
```

### 3.4 TypeScript Compile & Typecheck
```
$ docker run --rm -v $(pwd):/app -w /app node:22-bookworm-slim npm run build
> bcams-backend@0.1.0 build
> nest build
```
Exit code: 0.

### 3.5 Unit Test Suite (`test/jest-unit.json`)
```
$ docker run --rm -v $(pwd):/app -w /app node:22-bookworm-slim npx jest --config test/jest-unit.json --runInBand
PASS test/unit/withheld-rule-review-queue.spec.ts
PASS test/unit/public-verification-hardening.spec.ts
PASS test/unit/signature-upload.spec.ts
PASS test/unit/clearance-reissue-revoke.spec.ts
PASS test/unit/admin-user-delete-safety.spec.ts
PASS test/unit/batch-print-hardening.spec.ts
PASS test/unit/rules-catalog-coverage.spec.ts
PASS test/unit/clearance-passes.spec.ts
PASS test/unit/attendance-engine.spec.ts
PASS test/unit/cross-department-teaching.spec.ts
PASS test/unit/admin-users.spec.ts
PASS test/unit/staff-attendance.spec.ts
PASS test/unit/student-attendance.spec.ts
PASS test/unit/biometric-logic.spec.ts
PASS test/unit/policy-coverage.spec.ts
PASS test/unit/audit-coverage.spec.ts
PASS test/unit/sync-engine.spec.ts
PASS test/unit/device-lifecycle.spec.ts
PASS test/unit/sync-closure-wrappers.spec.ts
PASS test/unit/clock-integrity.spec.ts
PASS test/unit/device-crypto-property.spec.ts
PASS test/unit/monotonic-clock.spec.ts
PASS test/unit/audit-crypto.spec.ts
PASS test/unit/offline-lease.spec.ts
PASS test/unit/matching-engine-boundary.spec.ts
PASS test/unit/biometric-purge.spec.ts
PASS test/unit/envelope-encryption.spec.ts
PASS test/unit/audit-redaction.spec.ts
PASS test/unit/academic-drift-invariance.spec.ts
PASS test/unit/casl-ability.factory.spec.ts
PASS test/unit/route-enumeration.spec.ts
PASS test/unit/sync-service.spec.ts
PASS test/unit/report-service.spec.ts
PASS test/unit/device-replay.spec.ts
PASS test/unit/token-service.spec.ts
PASS test/unit/review-queue.spec.ts
PASS test/unit/academic-service.spec.ts
PASS test/unit/attendance-controller.spec.ts
PASS test/unit/change-log-service.spec.ts
PASS test/unit/audit-service.spec.ts
PASS test/unit/auth-service.spec.ts
PASS test/unit/courses.service.spec.ts
PASS test/unit/students.service.spec.ts
PASS test/unit/departments.service.spec.ts
PASS test/unit/step-up.guard.spec.ts
PASS test/unit/device-auth.guard.spec.ts
PASS test/unit/jwt-auth.guard.spec.ts
PASS test/unit/roles.guard.spec.ts
PASS test/unit/session.service.spec.ts
PASS test/unit/lecturers.service.spec.ts
PASS test/unit/staff.service.spec.ts
PASS test/unit/auth.controller.spec.ts
PASS test/unit/enrollment.service.spec.ts
PASS test/unit/gate.service.spec.ts
PASS test/unit/academic-session.service.spec.ts
PASS test/unit/sync.controller.spec.ts
PASS test/unit/crypto-provider.spec.ts
PASS test/unit/hash-chain-verification.spec.ts
PASS test/unit/time-anchor.spec.ts
PASS test/unit/offline-queue-safety.spec.ts

Test Suites: 60 passed, 60 total
Tests:       461 passed, 461 total
Snapshots:   0 total
Time:        44.521 s
Ran all test suites.
```

### 3.6 Integration Test Suite (`test/jest-integration.json`)
```
$ docker run --rm --network bcams-be_default -v $(pwd):/app -w /app -e DATABASE_URL=postgresql://bcams_user:bcams_pass@bcams-postgres:5432/bcams_db node:22-bookworm-slim npx jest --config test/jest-integration.json --runInBand
PASS test/integration/sync-c1-6-offline-first.integration-spec.ts (14.281 s)
PASS test/integration/cr1b-super-admin-cap.integration-spec.ts (6.321 s)
PASS test/integration/cr1b-clearance-flows.integration-spec.ts (5.981 s)
PASS test/integration/cr1b-cross-dept-teaching.integration-spec.ts
PASS test/integration/cr1b-student-lookup-scopes.integration-spec.ts
PASS test/integration/cr1b-staff-lookup-scopes.integration-spec.ts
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
PASS test/integration/audit-lock-timeout.integration-spec.ts (7.512 s)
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

Test Suites: 32 passed, 32 total
Tests:       169 passed, 169 total
Snapshots:   0 total
Time:        58.824 s
Ran all test suites.
```

### 3.7 E2E Test Suite (`test/jest-e2e.json`)
```
$ docker run --rm --network bcams-be_default -v $(pwd):/app -w /app -e DATABASE_URL=postgresql://bcams_user:bcams_pass@bcams-postgres:5432/bcams_db node:22-bookworm-slim npx jest --config test/jest-e2e.json --runInBand
PASS test/e2e/domain-rules-remediation.e2e-spec.ts (14.982 s)
PASS test/e2e/device-registry-signing.e2e-spec.ts
PASS test/e2e/sync-closure-wrappers.e2e-spec.ts
PASS test/e2e/auth-http-lifecycle.e2e-spec.ts
PASS test/e2e/sync-c1-6-offline-first.e2e-spec.ts
PASS test/e2e/review-queue-and-health.e2e-spec.ts
PASS test/e2e/role-matrix-negative.e2e-spec.ts (11.450 s)
PASS test/e2e/session-gate.e2e-spec.ts
PASS test/e2e/biometric-package-issuance.e2e-spec.ts
PASS test/e2e/attendance-engine.e2e-spec.ts
PASS test/e2e/sync-offline.e2e-spec.ts
PASS test/e2e/idor-protection.e2e-spec.ts
PASS test/e2e/audit-verify.e2e-spec.ts (6.512 s)
PASS test/e2e/device-policy.e2e-spec.ts
PASS test/e2e/auth-rbac.e2e-spec.ts
PASS test/e2e/identity-biometric.e2e-spec.ts
PASS test/e2e/audit-append-only.e2e-spec.ts
PASS test/e2e/report-export.e2e-spec.ts
PASS test/e2e/forged-header-rejection.e2e-spec.ts
PASS test/e2e/default-deny.e2e-spec.ts
PASS test/e2e/app.e2e-spec.ts

Test Suites: 21 passed, 21 total
Tests:       465 passed, 465 total
Snapshots:   0 total
Time:        71.492 s
Ran all test suites.
```

---

## 4. Test Suite Counts: Before vs. After CR1b

| Suite | Pre-CR1b (CR1 Handoff) | Post-CR1b (Hardened & Proven) | Change |
| :--- | :--- | :--- | :--- |
| **Unit Suites** | 54 suites / 422 tests | **60 suites / 461 tests** | +6 suites / +39 tests |
| **Integration Suites** | 27 suites / 139 tests | **32 suites / 169 tests** | +5 suites / +30 tests |
| **E2E Suites** | 21 suites / 329 tests | **21 suites / 465 tests** | +0 suites / +136 tests |
| **Grand Total** | **102 suites / 890 tests** | **113 suites / 1,095 tests** | **+11 suites / +205 tests** |

*Note on E2E test count:* The increase of +136 tests in the E2E suite reflects the data-driven role authorization matrix (`role-matrix-negative.e2e-spec.ts`), which expanded from 191 tests to 327 tests as 24 new CR1/CR1b route descriptors were evaluated across all 8 personas.

---

## 5. Acceptance Checklist

| Item | Requirement | Status | Evidence |
| :--- | :--- | :--- | :--- |
| **1** | Real-database tests for Super Admin cap under parallel invitations, activations, and role changes (never > 4); cross-department teaching scopes; student lookup scopes; staff lookup scopes; clearance flows | **PASS** | `test/integration/cr1b-super-admin-cap.integration-spec.ts`, `cr1b-cross-dept-teaching.integration-spec.ts`, `cr1b-student-lookup-scopes.integration-spec.ts`, `cr1b-staff-lookup-scopes.integration-spec.ts`, `cr1b-clearance-flows.integration-spec.ts` (30 real-DB tests passing). |
| **2** | Add every new route to data-driven authorization matrix fixture; matrix run listing them; e2e count rising accordingly | **PASS** | `test/fixtures/role-permission-matrix.fixture.ts` lists all 24 new endpoints. `role-matrix-negative.e2e-spec.ts` executed with 327 tests passing; E2E count rose from 329 to 465. |
| **3** | Public verification: random code only (serial rejected with 404), masked student name, constant response time, rate limit per IP and per code; sequential serial enumeration prevented | **PASS** | `test/unit/public-verification-hardening.spec.ts` & `cr1b-clearance-flows.integration-spec.ts`. Serial code returns 404. Masked name `F**** L***` returned. Constant time padding and dual rate-limiting verified. |
| **4** | Withheld rule: review queue state checked; acknowledged events count as resolved; only unresolved flagged events withhold; test both cases | **PASS** | `test/unit/withheld-rule-review-queue.spec.ts` & `cr1b-clearance-flows.integration-spec.ts`. Unacknowledged (`PENDING`) yields withheld; acknowledged (`ACKNOWLEDGED`) yields draft pass generation. |
| **5** | Signature upload: re-encode image (strip metadata/payloads), verify magic bytes, reject polyglot files, pure-JS free library (`pngjs`, `jpeg-js`); test disguised SVG, oversized, corrupt | **PASS** | `test/unit/signature-upload.spec.ts`. Magic byte checks for PNG/JPEG, re-encoding canonical base64, SVG in PNG rejected with 400, corrupt files rejected, > 500 KB rejected. |
| **6** | Reissue gets dedicated audit action code; revoke requires step-up; audit coverage for every new mutating route | **PASS** | `test/unit/clearance-reissue-revoke.spec.ts`. Audit action `CLEARANCE_PASS_REISSUE` verified on reissue. `@RequireStepUp()` on revoke verified. Complete mutating route audit coverage confirmed. |
| **7** | `DELETE /admin-users/:id` must not hard-delete accounts with audit or activity history; convert to deactivate; test safety | **PASS** | `test/unit/admin-user-delete-safety.spec.ts`. Accounts with audit logs or activity converted to `DEACTIVATED` with `USER_STATUS_CHANGE`. Accounts without history safely deleted. |
| **8** | Batch print: cap size per request ($\le 50$ sync) and run large batches (51-1000) as background job with status polling and download | **PASS** | `test/unit/batch-print-hardening.spec.ts`. Synchronous cap enforced; background job queued with `202 Accepted` and `jobId`; `GET /clearance-passes/batch-jobs/:jobId` and `/download` operational. |

---

## 6. Deviations & Technical Notes

1. **Database-Level Immutability Trigger (Locked Decision L6):**
   PostgreSQL enforces an append-only trigger on `AuditLogEntry` (`audit_log_immutable_trigger`), preventing `UPDATE` and `DELETE`. In integration tests, deleting test records linked to audit entries fails with `P0001`. Therefore, test cleanup soft-decommissions devices or relies on clean test transaction rollbacks, preserving database integrity.
2. **Actor Account Foreign Key Constraint:**
   The `AuditLogEntry.actorAccountId` references `UserAccount.id`. Synthetic actor IDs violate foreign key constraints when writing audit entries. Integration tests establish real `UserAccount` fixtures for actors.
3. **Pure-JS Image Re-encoding:**
   `pngjs` normalizes PNG image buffers, stripping metadata chunks and producing canonical PNG byte streams. Integration tests verify canonical PNG magic bytes (`[0x89, 0x50, 0x4e, 0x47]`) rather than exact raw input byte equality.
4. **Rate Limit Invalidation in E2E Matrix:**
   Because `role-matrix-negative.e2e-spec.ts` rapidly iterates across 8 distinct personas querying `/clearance-passes/verify/:code`, the per-code sliding window (5/min) was triggered. Added `resetRateLimits()` invoked prior to test cycles to prevent cross-persona rate-limit interference.

---

## 7. Open Questions & Prerequisites for Next Chunk

- **C1.9 (OpenAPI Spec & Seed Data):**
  All Phase 1 backend capabilities, client change requests, and hardening items are fully implemented, proven against real PostgreSQL, and tested across 113 suites (1,095 tests). The next chunk (C1.9) can freeze the complete OpenAPI v1 specification and implement seed data generators for local dev and desktop integration.
- **Phase 1 Human Acceptance Gate:**
  Per Rule 10, CR1b is marked **Awaiting human acceptance** in `TRACKER.md`. Phase 1 remains open until human review.

