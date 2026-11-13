# Run Handoff: B0-R — Inventory Rerun Against v1.1

**Run ID**: `B0-R`  
**Run Type**: Inventory & Baseline Discovery (Read-Only) against Specification Version 1.1  
**Specification**: `docs/programme/INTEGRATION_PROGRAMME.md` (Version 1.1, 12 November 2026)  
**Date**: 2026-11-13  
**Status**: **COMPLETE** (Read-Only; Application Code Untouched)  

---

## 1. Executive Summary

Run B0-R performed an exhaustive read-only baseline inventory rerun against `INTEGRATION_PROGRAMME.md` Version 1.1 across all 10 domains and the mobile track.

- **Total Behaviour Rules Evaluated**: **111 rules** (including new rules BR-2.10, BR-6.10, and BR-10.11).
- **Rule Breakdown**:
  - **Met**: 81 rules (73.0%)
  - **Partial**: 16 rules (14.4%)
  - **Missing**: 3 rules (2.7%)
  - **Conflicts**: 11 rules (9.9%)
- **Application Code Changes**: **ZERO** (Strictly read-only; no code, tests, schemas, or migrations modified).

---

## 2. Domain Rule Counts Summary (111 Rules Total)

| Domain | Rule Count | Met | Partial | Missing | Conflicts | Key Conflict / Finding |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **Domain 1**: Authentication & Sessions | 13 | 7 | 4 | 0 | 2 | BR-1.09: Codes can currently be issued to non-capturer students; BR-1.13: Email remnants. |
| **Domain 2**: Identity, Accounts & Person Records | 10 | 5 | 3 | 0 | 2 | BR-2.01: Non-capturer students have accounts & can sign in; BR-2.06: HOD cannot grant capturer. |
| **Domain 3**: Authorization & Scoping | 11 | 9 | 0 | 0 | 2 | BR-3.07: Non-capturer accounts active; BR-3.11: 10 backend E2E suites fail on legacy device headers. |
| **Domain 4**: Device Trust & Signing | 10 | 8 | 1 | 0 | 1 | BR-4.09: Hardcoded fallback PIN `'998877'` in desktop `device-manager.js:589`. |
| **Domain 5**: Sync Ingestion & Outbox | 10 | 10 | 0 | 0 | 0 | Ingestion protocols, chains, time reconstruction, and outbox engines fully aligned. |
| **Domain 6**: Offline Workflows & Local Data | 10 | 9 | 1 | 0 | 0 | BR-6.10: Geofence evaluated per-offering coordinates rather than one institution-wide zone. |
| **Domain 7**: Biometrics & Scanner | 8 | 6 | 2 | 0 | 0 | BR-7.06: Native matcher engine not deployed in Docker (null engine used). |
| **Domain 8**: Gate Terminal | 9 | 8 | 0 | 0 | 1 | BR-8.01: Fullscreen kiosk lockdown permits `'998877'` fallback PIN bypass. |
| **Domain 9**: Review Queue, Audit & Fleet Health | 9 | 9 | 0 | 0 | 0 | Audit verification and route enumeration tests pass cleanly. |
| **Domain 10**: Academic Operations & Clearance | 11 | 10 | 0 | 0 | 1 | BR-10.11: Progression automatically advances carryover students +100 levels without identifying them. |
| **Mobile Track (M)** | 10 | 0 | 5 | 3 | 2 | BR-M.02/M.10: Mock adapter active by default; persona switcher active. |
| **TOTAL** | **111** | **81** | **16** | **3** | **11** | — |

---

## 3. Targeted Deep-Dive Answers (a – h)

- **a. `@bcams/core`**: Lives in `bcams-desktop/packages/core`. It is **NOT** a workspace package, **NOT** in `package.json` dependencies, **NOT** a Git dependency, and **NOT** published. Wired solely via `bcams-desktop/tsconfig.json` path mappings (`"@bcams/core": ["./packages/core/src"]`). Implemented & tested: `canonical` (RFC 8785), `clock`, `conflict`, `events`, `harness`, `lease`, `outbox`, `ports`, `sync` (12 test suites, 107 tests pass). Desktop-specific adapters live in `bcams-desktop/electron/` (`core-adapters/`, `storage/sqlite-storage-adapter.js`, `workflows/`). Not referenced in `bcams-be` or `bcams-mobile`.
- **b. Class Geofence**: Defined and evaluated **per-offering / per-session**, NOT as one institution-wide zone, and NOT per-venue (no Venue table; venue is a string label). Coordinates stored on `CourseOffering` (`approvedLatitude`, `approvedLongitude`, `geofenceRadiusMeters` in `schema.prisma:347`) and copied to `Session`. Institutional default radius (200m) stored in `Policy` table (`PolicyType.GEOFENCE_RADIUS`). Evaluated via Haversine distance in `attendance.service.ts:94-121` (fails closed) and `sync.service.ts:1113-1149` (quarantines/flags). Gate events skip geofence (BR-8.05).
- **c. Carryover Students in Progression**: In `academics/progression.service.ts:104-335`, preview and execute query active students (`status = 'ACTIVE'`). There is **NO carryover check or GPA/failed course evaluation**. Active students under `finalLevel` are unconditionally incremented by +100 levels (`student.level + 100`). Carryovers are not listed or prevented from progressing.
- **d. Staff Sign-In**: On backend (`auth.service.ts`), staff can authenticate at `/auth/login`, but `RolesGuard` grants 0 domain management endpoints (only `/auth/login`, `/auth/me`, `/auth/sessions`, `/auth/logout`, `/auth/refresh`). On desktop, staff can log in, but `sidebar.tsx` returns 0 navigation items and `/dashboard` requires Super Admin, HOD, or Lecturer. Staff attendance is exclusively via Gate Terminal biometric scan (BR-8.02).
- **e. Capturer Revocation**: In `identity.service.ts:724-756`, revoking sets `Student.captureCapability = false`. It does **NOT** revoke active `UserSession` records and does **NOT** deactivate `UserAccount`. The student remains logged in and can sign in; `ScopeDerivationService` merely omits `'session_capture'` from capabilities.
- **f. Non-Capturer Student Accounts**: **YES**, currently students without capturer capability CAN be issued activation/reset codes (`auth.service.ts:88-247`, `issue-code-dialog.tsx`) and CAN sign in (`auth.service.ts:594-750`), violating v1.1 BR-1.09, BR-2.01, and BR-3.07.
- **g. HOD Capturer Authority**: Currently, HOD **CANNOT** grant or revoke capturer capability (endpoint is Super Admin only in `students.controller.ts:87`), but HOD **CAN** regenerate credentials (issue reset codes in `auth.service.ts:141-168`), opposite of v1.1 BR-2.06.
- **h. Exit PIN Offline**: **YES**, `verifyAdminPin` in `electron/device/device-manager.js:572-591` runs completely offline via `verifyArgon2id` against SQLite `offline_credentials`. However, if unconfigured, it permits hardcoded fallback PIN `'998877'` (violates DEC-09), and device approval does not yet provision the PIN hash into SQLite.

---

## 4. Top 10 Most Serious Conflicts Identified

1. **Desktop Hardcoded Fallback PIN (`998877`)**: `electron/device/device-manager.js:589-590` permits `'998877'` if no admin PIN exists, violating DEC-09.
2. **Students Without Capturer Capability Have Accounts & Can Sign In**: Violates v1.1 BR-2.01, BR-1.09, and BR-3.07 (`auth.service.ts` allows issuing codes and logging in).
3. **Carryover Students Auto-Advanced in Progression**: `progression.service.ts:104-335` advances all active students +100 levels without identifying carryovers, violating BR-10.11.
4. **Capturer Revocation Fails to End Sessions**: Revoking capturer capability leaves student sessions active and does not block login, violating BR-2.06.
5. **Backend E2E Device Header Mismatches**: 10 backend E2E suites (213 tests) fail closed sending obsolete unsigned `x-device-id`/`x-device-credential` headers to `DeviceAuthGuard`.
6. **Desktop Login MFA Enrolment Scope Bug**: `login.tsx:60-63` reads `mfaPending` from render closure (`null`), failing to launch enrolment modal on first submit.
7. **Email Remnants in Authentication**: `schema.prisma:163`, `auth.controller.ts:168-192`, desktop login label prompt email (violates CR-09 / BR-1.13).
8. **Desktop Idle Lock Token Wiping**: `idle-lock-modal.tsx:40-42` clears tokens on lock, forcing full MFA re-login instead of `session-unlock` (violates BR-1.08).
9. **Mobile Defaults to Mock API with Persona Switcher**: `bcams-mobile/src/api/index.ts` defaults to `mockApi` and `LoginScreen.tsx` provides persona bypass buttons (violates CR-14, BR-M.02/M.10).
10. **In-Memory Delay Map Unbounded Leak**: `auth.service.ts:927-948` never prunes failed login attempt keys, leaking memory indefinitely (violates DEC-11).

---

## 5. Blockers for Subsequent Runs

1. **Run A1 Blocker**: Backend `chunk/A3-single-session` (HEAD `d65f049`) must be merged into `main` before starting A1.
2. **Run A1 Blocker**: Need DEC-01 database migration adding `revocationReason` to `UserSession` table so superseded clients receive `SESSION_SUPERSEDED`.
3. **Run A2 Blocker**: Desktop Run A2 depends on A1 regenerating the OpenAPI client with `POST /auth/session-unlock` and `SESSION_SUPERSEDED`.
4. **Backend E2E Harness Update**: 10 E2E test suites must be updated to use signed device request headers rather than legacy `x-device-id`/`x-device-credential` headers.

---

## 6. Files Changed & Migrations

- **Files Changed**:
  - `docs/programme/INVENTORY.md` (Overwritten with v1.1 audit)
  - `docs/programme/handoff/B0-R.md` (Created)
  - `docs/programme/TRACKER.md` (Updated)
- **Migrations Added**: **0** (None).

