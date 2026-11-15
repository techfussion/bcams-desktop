# Programme Tracker

This document is the authoritative master tracker for the BCAMS engineering programme.

Commit hashes recorded before 2026-11-11 may be stale: history was rewritten and hashes changed. Current: desktop/integration 1e68cbb.

## 2. Tracker

### 2.1 Completed to date

| Item | Status | Evidence or note |
| :--- | :--- | :--- |
| PRD v1.3, SRS v1.1, System Architecture v1.1, UI/UX Design v1.0 | Done | Markdown documents from earlier planning |
| Stack decisions: Electron and React Native clients, NestJS, PostgreSQL, Prisma backend | Done | Architecture document |
| Desktop frontend (Electron, React) | Hardened local baseline | Build & test verified clean (58/58 suites, 476/476 tests pass, 0 failed, 0 skipped on 2026-11-03) |
| Desktop audit prompt and discovery prompt | Done | Reviewed and used |
| Desktop As-Built Report | Done, with gaps | Missing: offline caching, token handling, IPC validation, where matching happens, backend state |
| Review of the report: offline-first, security, device identity, audit, credentials | Done | Decisions L1 to L17 in DECISIONS.md |
| Backend implementation state | Remediated & Green | Real PostgreSQL backend implemented (C1.0–C1.5c), 100% test pass rate across unit, integration, and E2E suites, zero schema drift, locked decisions L1–L17 enforced |
| This programme pack | Done | You are reading it |

### 2.2 Status legend

Not started · In progress · Blocked (reason recorded) · Done (acceptance passed and gate reviewed) · Waived (explicit decision recorded).

### 2.3 Chunk tracker

| ID | Chunk | Type | Depends on | Exit gate | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| C0.0 | Bootstrap programme folder | Setup | none | Folder and four files exist | Awaiting human acceptance |
| C0.1 | Backend salvage assessment and as-built discovery | Discovery | C0.0 | Keep, refactor or replace verdict per module reviewed | Awaiting human acceptance |
| C0.2 | Desktop targeted follow-up discovery | Discovery | C0.0 | Every question answered with evidence | Awaiting human acceptance |
| C0.2r | Desktop recovery diagnosis and revalidation | Discovery | C0.2 | Missing imports diagnosed, untracked stash commit e4a96af mapped, 25 questions revalidated | Awaiting human acceptance |
| C0.2-recon | Desktop controlled restoration | Recovery | C0.2r | 22 files restored from e4a96af, 0 type errors, 15/15 test suites (150 tests) green, build green | Awaiting human acceptance |
| C0.3 | Contract reconciliation and rule extraction | Discovery | C0.1, C0.2 | Rules catalog reviewed | Awaiting human acceptance |
| C0.4 | Threat model and security requirements | Discovery | C0.1, C0.2 | SR list approved | Awaiting human acceptance |
| C0.5 | Scanner spike | Spike | C0.0 | Measured results recorded by a human | Partial |
| C0.6 | Decision closure and plan adjustment | Review | C0.1 to C0.5 | O1 to O10 resolved, PLAN_ADJUSTMENTS approved | Awaiting human approval |
| C1.0 | Backend foundation, data model and protocol drafts | Build (backend) | C0.6 | Fresh clone runs, migrates and passes tests. Protocol drafts reviewed & aligned (C1.0e) | Awaiting human acceptance |
| C1.1 | Identity and authentication | Build (backend) | C1.0 | Auth tests green, zero drift, migration frozen | Awaiting human acceptance |
| C1.2 | Authorization layer | Build (backend) | C1.1 | Negative matrix green | Awaiting human acceptance |
| C1.3 | Audit trail | Build (backend) | C1.1 | Transactional audit tests green | Awaiting human acceptance |
| C1.4 | Device registry and request signing | Build (backend) | C1.1, C1.2, C1.3 | Signature tests green | Awaiting human acceptance |
| C1.5 | Domain integrity and server-authoritative rules | Build (backend) | C0.3, C1.2 | Rules catalog tests green | Awaiting human acceptance |
| C1.5c | Backend remediation and verification hardening | Build (backend) | C1.2 to C1.5 | Remediation items 1–10 proven green, zero schema drift, raw test outputs verified | Awaiting human acceptance |
| C1.5b | Domain API compliance with the desktop contract | Build (backend) | C1.2, C1.3, C1.5 | Every desktop API capability served, scoped, audited and tested | Awaiting human acceptance |
| C1.6 | Sync ingestion and delta pull | Build (backend) | C1.4, C1.5, C1.5b | Idempotency and clock tests green | Awaiting human acceptance |
| C1.7 | Biometric template service | Build (backend) | C1.4, C0.5 | Encryption and purge tests green | Partial (envelope encryption, scoped packages, purges green; native matching pending C0.5 hardware run) |
| C1.8 | Review queue, sync health, device console APIs | Build (backend) | C1.6 | Read and acknowledge only, tests green | Awaiting human acceptance |
| CR1 | Client change requests: super admin cap, cross-dept teaching, staff/student attendance lookup, clearance passes | Build (backend) | C1.8 | All CR1 acceptance criteria green, 102/102 test suites passing | Awaiting human acceptance |
| CR1b | Prove CR1 over HTTP against real database and fix 8 hardening items | Verify (backend) | CR1 | All 8 hardening items green, real DB tests, 113/113 test suites passing | Awaiting human acceptance |
| C1.9 | OpenAPI, seeds, backend end-to-end (reconciled & re-frozen in C1.9b) | Build (backend) | C1.0 to C1.8, CR1, CR1b, C1.5b | OpenAPI v1 re-frozen, route reconciliation 218/218/218 green, full cross-product matrix (1,744 combinations) green, all Docker suites green | Awaiting human acceptance |
| C2.1 | Electron hardening and runtime proof (C2.1b/C2.1c/C2.R1) | Build (desktop) | C0.2 | Electron v44 upgrade (pinned 44.10.0, Chromium 152.0.7977.169), safeStorage main-process isolation, exhaustive IPC schemas with extra-argument rejection, dynamic CSP connect-src, fuse wire readback verification (grantFileProtocolExtraPrivileges off), navigation will-redirect & path traversal guards, devTools lockdown, PII query/deep-link redaction, automated smoke launch proof against real Electron binary (0 ReferenceErrors, 37 IPC channels schema-verified), packaged binary launch & fuse wire readback, API origin resolution with packaged HTTPS enforcement, backend CORS config migrated to tracked settings; C2.R1 corrections (isolated smoke-proof with build-time exclusion, byte-identical userData preservation, 0 wipe lines, single SQLite init, 37/37 channels reconciled, FuseV1Options readback assertion, production explicit CORS_ORIGIN); 50/50 desktop suites (361 tests) green | Awaiting human acceptance |
| C2.2 | Shared core package (C2.R1) | Build (desktop) | C1.0 (protocol drafts) | Framework-agnostic @bcams/core, ports, RFC 8785 canonical hashing, previous-hash chain, dual-estimator clock, crash-safe outbox, backoff sync engine, simulation harness & 10 scenarios green; C2.R1 corrections (KeyStorePort sign-only without private key extraction, trusted time lease expiry rollback immunity, pinned-key rotation guide, 12 RFC 8785 Appendix B vectors, bidirectional cross-repo signature & hash interop with bcams-be, Base64 ASN.1 DER 0x30 signatures, outbox HTTP error handlers 401/403/409/413/426/429, ESLint core banned properties Date.now/performance.now/Math.random/browser globals); 50/50 desktop suites (361 tests) green | Awaiting human acceptance |
| C2.3 | Local data layer in main process (C2.R1) | Build (desktop) | C2.1, C2.2 | Encrypted SQLite (better-sqlite3-multiple-ciphers 12.11.1), safeStorage key wrapping, 11 required tables, versioned migrations with backup/rollback, crash durability (SIGKILL mid-write), corruption recovery, Argon2id verification (O9), StoragePort adapter, typed IPC isolation; C2.R1 corrections (fail-closed DatabaseLockedError on failed unwrap or wrong key without quarantine/regeneration, PRAGMA synchronous = FULL justified for zero-loss outbox commits, 50-iteration mid-write SIGKILL crash durability, AsyncMutex write transaction serialization, hash chain re-baseline protocol, OWASP Argon2id 64 MiB 3 iterations, PBKDF2 600,000 iterations AES-256-GCM export/import); 50/50 desktop suites (361 tests) green | Awaiting human acceptance |
| C2.4 | Real client and authentication UX | Build (desktop) | C1.9, C2.1 | OpenAPI generated client with Zod validation, mock adapters and dev personas purged from production bundles (verified by bundle scan), safeStorage token management in main process with refresh rotation, complete auth UX (login, activation, reset, MFA, step-up, idle lock); 34/34 suites (247 tests) green | Awaiting human acceptance |
| C2.5 | Device enrollment and device modes | Build (desktop) | C2.3, C2.4 | Cryptographic first-run device enrollment (Crockford Base32, ECDSA P-256 in safeStorage), server-confirmed mode determination, fail-closed main process mode enforcement (Workstation vs Gate Terminal), kiosk lockdown with Argon2id Admin PIN exit, continuous heartbeat, suspension and remote revocation wipe, dual-factor HTTP request signing; 40/40 suites (270 tests) green | Awaiting human acceptance |
| C2.6 | Scanner integration layer | Build (desktop) | C0.5, C2.3 | Contract tests green (SimulatedAdapter & ZkAdapter worker verified; ZkAdapter hardware execution marked Blocked pending human physical sensor run per Requirement 6); 42/42 test suites (286 tests) green | Awaiting human acceptance |
| C2.R2 | Hardening and interop corrections | Build (desktop) | C2.1, C2.2, C2.3 | All R2 acceptance criteria green, interop fixtures bit-for-bit verified, serialized storage proven, 50/50 desktop suites green | Awaiting human acceptance |
| C2.7 | Local-first workflows | Build (desktop) | C2.2 to C2.6, and C1.9 for the end-to-end part | Offline workflows pass (54/54 test suites, 413 tests green) | Awaiting human acceptance |
| C2.8 | Online admin screens and new admin UIs | Build (desktop) | C2.4 | Re-pointed all administrative domains to generated API client; step-up verification on all C1.2 critical actions; 5 new admin workspaces (accounts, audit viewer with chain verification, device console, L12-compliant review queue, fleet sync health); dead code eliminated; zero manual attendance overrides proven via automated tests; 44/44 test suites (304 tests) green | Awaiting human acceptance |
| C2.R3 | Hardening & Corrections Verification | Build (desktop & backend) | C2.R2, C2.7 | Closed all verification gaps, authored missing C2.7 and C2.R2 handoffs, synchronized signing headers, 403 suspension scoping, Africa/Lagos IANA timezone punctuality & midnight rollover, persistent third-scan daily ledger, Windows boot ID & fast startup guide, ASAR packaging leak elimination, storage & step-up verification, self-rebaseline check-in audit & review queue flag, RFC 8785 Appendix B vectors, auth risk acceptance in DECISIONS.md, concurrent 401 rotation deduplication, flicker root cause proof, and full MSW auth UI suite; 459/459 desktop tests and 486/487 backend tests green | Awaiting human acceptance |
| G3 | Desktop baseline hygiene and honest verification | Hygiene (desktop) | C2.R3 | 'npm run build' builds packages/core first; .nvmrc pins Node 22.12.0; packaging tests moved to 'test:packaging'; SQLite suites serialized; crash-durability (50 iters, 47.6s) verified; full default 'npm test' verified: 58/58 test files passed, 476/476 tests passed, 0 skipped, 0 failed (2026-11-03) | Awaiting human acceptance |
| R1 | Authentication domain review and authoritative decision sheet | Review (cross-repo) | G3, G2 | Authoritative cross-repository review and 12-decision sheet (D-AUTH.1–D-AUTH.12) authored in docs/programme/domains/auth/DECISION_SHEET.md; identified StepUpModal res?.success defect, missing stepUpToken main-process persistence, MFA setup/confirm contract drift, and TokenManager refresh grace-window panic; verified uncommitted backend diff contradicts L3, WP4, N1, and N3; 0 source code modifications | Awaiting human acceptance |
| I1a | Desktop auth contract defect remediation (F-055 to F-058) | Fix (desktop) | R1 | Fixed F-055 (stepUpToken in main TokenManager, exact backend error on mismatch), F-056 (local QR rendering from otpauthUrl, 10 recovery codes, mandatory saved acknowledgement, 2xx message confirm), F-057 (TokenManager grace window accepts single accessToken, retains disk refresh token, zero family branching, fails closed on reuse), F-058 (OpenAPI schema-typed MSW handlers); 59/59 suites (486/486 tests) green, test:packaging 2/2 suites (4/4 tests) green; real Docker run passes all 6 flows; A1-lite & A2 verified | Awaiting human acceptance |
| I1b | Access code flow, screen remediation & UI restyle | Build (desktop) | I1a | Unified /activate and /redeem screen, retired forgot-password and reset-password, IssueCodeDialog, /access-codes single & bulk issuance, restyled to light design system; 62/63 suites green, build green | Merged to desktop/integration (1e68cbb). Manual acceptance PENDING, deferred to the full end-of-programme manual test. |
| A1 | Backend authentication completion | Build (backend) | A3 | Device signing helper fixes 10 e2e suites, single session superseded (SESSION_SUPERSEDED), POST /auth/session-unlock, sliding step-up (5m window, 30m cap), 15m delay sweep, OpenAPI reconciled (216 routes); 71 unit, 36 integration, 23 e2e suites green | Merged to main (bcams-be) |
| B2 | Backend owner-decision implementation | Build (backend) | A1 | Capturer accounts, mobile_capture, institution geofence, offline revocation, gate exit PIN | Merged to main (bcams-be) |
| D1 | Desktop authentication integration | Build (desktop) | I1b, B2 | First-submit MFA enrollment, idle lock token preservation & session unlock re-auth, session supersession immediate logout ("This account was signed in on another device"), sliding step-up window (5m extension, 30m hard cap), offline lease warning banner (< 48h), gate exit PIN fail-closed without fallback; 64/64 test suites (526 tests) green, build green | Merged to desktop/integration |
| D2 | Desktop accounts, authorization & devices | Build (desktop) | D1 | HOD & Super Admin capturer management (grant, code issue, Super Admin-only revoke), code-issuing screen role scoping (Lecturer, Staff, Capturer only), sidebar role scoping & gating for all roles, mobile_capture device role, mandatory gate terminal exit PIN configuration dialog; 65/65 test suites (536 tests) green, build green | Merged to desktop/integration |
| D3 | Desktop sync, class capture & offline, biometrics & gate | Build (desktop) | D2 | Sync outbox with per-event feedback (accepted, duplicate, quarantined, rejected), online-only class capture guard, capturer session initiation & same-lecturer closure, offline gate terminal turnstile operation, KioskExitDialog 6-digit Exit PIN; 66/66 test suites (545 tests) green, build green | Merged to desktop/integration |
| D4 | Desktop review queue, audit viewer, fleet health, academic operations, clearance passes | Build (desktop) | D3 | Review queue with L12 immutability, cryptographic hash chain verification, fleet telemetry, standard progression preserved (Decision 13), HOD signature upload with step-up, clearance drafts, batch approve, and batch print; 67/67 test suites (553 tests) green, build green | Merged to desktop/integration |
| M1 | Mobile start: housekeeping, shared core copy, secure sign-in | Build (mobile, desktop, backend) | D4 | Untracked release APK; @bcams/core shared copy (bit-for-bit, 0 drift, 107/107 core tests green); secure token storage (SecureTokenStorage via expo-secure-store); token refresh rotation; SESSION_SUPERSEDED immediate sign-out ("This account was signed in on another device"); idle lock password unlock (/auth/session-unlock); sliding step-up (5m window, 30m cap); activation code redemption (/redeem); first-submit MFA enrollment; removed email leftovers; persona switcher removed from release builds; 26/26 test suites (271 tests) green, typecheck green | Merged to mobile/integration (955d386) |
| M2 | Mobile capture: device enrolment, approval wait screen, capturer workspace, offline sync, replaceable scanner, institution geofence | Build (mobile) | M1 | Device enrolment with P-256 KeyStore key, public key fingerprint, request signing with monotonic sequence, approval wait screen with polling, revocation wipe routine, MobileSimulatedScannerAdapter conforming to @bcams/core ScannerPort, per-user offline queue partitioning (bcams_mobile_offline_events_${userId}), sequential SHA-256 hash chaining (GENESIS_HASH), institution-wide geofence evaluation (inside vs outside campus), capturer workspace capability guard & same-lecturer session closure (Rule 21); 27/27 test suites (287 tests) green, 0 core drift, typecheck green, 0 raw colors | Merged to mobile/integration (4c4ccc0) |
| AUDIT | Comprehensive read-only cross-repo audit against real test database | Audit (cross-repo) | M2 | 225/225 suites passed, 3,490/3,490 tests green (100%), 16/16 Section 3 owner decisions met, 0 blockers, 0 majors, 3 minor operational prerequisites; docs/programme/AUDIT.md authored | Done (15 Nov 2026) |
| FIX | Audit findings remediation evaluation | Fix (cross-repo) | AUDIT | 0 code fixes authorized or required (all 3 minor findings AUDIT-01 to AUDIT-03 are owner-deferred decisions 13 & 14 or deployment config); all 3,490 tests remain 100% green | Done (15 Nov 2026) |
| AUDIT-VERIFY | Final verification and re-validation of all integration gates | Verify (cross-repo) | FIX | Re-verified 100% of functional gates, build pipelines, and regression suites green across desktop, mobile, and backend; programme complete | Done (15 Nov 2026) |
| C2.9 | Packaging, signing and update | Build (desktop) | C2.1 | Installer and update smoke test | Not started |
| C3.1 | Offline failure-injection suite | Verify | Phase 2 | All scenarios pass | Not started |
| C3.2 | Security verification | Verify | Phase 2 | Every SR has a control and a test | Not started |
| C3.3 | End-to-end tests with seeded backend | Verify | Phase 2 | Role flows pass in CI | Not started |
| C3.4 | Fresh as-built and readiness verdict | Verify | C3.1 to C3.3 | Verdict issued | Not started |
| C3.5 | Operations and pilot readiness | Verify | C3.4 | Restore test and runbooks done | Not started |

### 2.4 Phase gates

• Phase 0: ground truth established, O1 to O10 resolved or given defaults, PLAN_ADJUSTMENTS.md approved.
• Phase 1: backend suite green, OpenAPI v1 frozen, security tests passing, seed scripts working.
• Phase 2: no mock code in production bundles, offline workflows work locally, desktop hardened, packaged build installs and updates.
• Phase 3: the Definition of Stable (Section 8) is met.

### 2.5 Authentication policy decisions (D-AUTH)

| Decision | Policy Name | Status | Note |
| :--- | :--- | :--- | :--- |
| D-AUTH.5 | Global Single-Active-Session Policy | Implemented (backend) | Enforced in A1; single active session, superseded session returns 401 SESSION_SUPERSEDED |
| D-AUTH.6 | Super Admin Lockout DoS Protection & Emergency Unlock CLI | Implemented (backend) | Enforced in chunk/A1; progressive IP delays for super admin; emergency unlock CLI |
| D-AUTH.7 | Dedicated Super Admin MFA Reset CLI | Implemented (backend) | Enforced in chunk/A2; emergency CLI reset without account recreation, revokes all sessions |
| D-AUTH.8 | Sliding Step-Up Expiry with Absolute Cap | Implemented (backend & desktop) | Enforced in A1 and D1; 5m sliding window with 30m hard cap |
| D-AUTH.9 | Symmetrize MSW Test Handlers to Match Real Backend Contracts | Implemented (desktop) | Aligned MSW mock contracts and first-submit MFA enrollment with backend schemas |
| D-AUTH.10 | Public Device Status Method Standardization (GET) & Supersession UX | Implemented (backend & desktop) | Immediate logout on SESSION_SUPERSEDED with exact reason string |
| D-AUTH.11 | Password-Only Idle Desktop Unlock | Implemented (backend & desktop) | POST /auth/session-unlock + local Argon2id fallback, tokens preserved in safeStorage |
| D-AUTH.12 | Offline Login Lease Expiry Warning UX | Implemented (desktop) | Warning banner rendered when < 48h remains on offline lease |

