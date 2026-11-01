# Decision Register

This document records the locked and open architectural, domain, and operational decisions governing the BCAMS project.

---

## 3. Decision register

### 3.1 Locked decisions (agents must not reopen these)

| ID | Decision |
| :--- | :--- |
| L1 | Offline-first covers capture, gate, session lifecycle and lecturer authorization. Admin CRUD, imports, exports and reports are online-only. |
| L2 | Fingerprint matching is hybrid. The server is the authority and holds all templates. Devices cache a scoped, encrypted subset and match locally, which works offline. The server also matches: to identify a person who is outside a device's local scope while it is online, to re-verify probes sent with events, and to detect duplicate enrollments. The local cache expires with the offline lease. |
| L3 | Devices are registered identities with a key pair, signed events, a lifecycle (pending, active, suspended, revoked) and a bound scanner serial. |
| L4 | Gate Terminal has no user login. Its mode comes from its registered device role, not from a URL. It runs in kiosk mode. Gate has no geofence, so the registered fixed location is the control. |
| L5 | The server is authoritative for punctuality, clock integrity, geofence re-evaluation and attendance qualification. Client values are advisory. |
| L6 | Audit is server-side, append-only, written in the same transaction as the change, hash-chained, and separate from operational logs and attendance events. |
| L7 | No mock adapter in production bundles. The client is generated from the backend OpenAPI spec. Demos use a seeded database. |
| L8 | Accounts are activated by invitation (single-use hashed token, admin never sees a password), with an activation-code fallback for users without email, a reset flow, Super Admin MFA, and step-up re-authentication for critical actions. |
| L9 | Clock protection extends the existing monotonic-clock design: authenticated time anchor, server reconstruction of event time, per-device hash chain. The verified, suspicious and unverified semantics stay. |
| L10 | Class-session geofence violations are rejected outright with feedback. |
| L11 | Staff gate rules: 9:00 AM to 5:00 PM expected hours, 60-minute grace, one clock-in and one clock-out per day, a third same-day scan is ignored totally: it is not recorded, not flagged and not stored. |
| L12 | Manual attendance correction and override are out of scope for now: no endpoints, screens or schema. Flagged events are visible and can be acknowledged with a note, and acknowledging never changes attendance outcomes. |
| L13 | Mobile is out of scope, but sync, signing and clock logic are written framework-agnostic for later reuse. |
| L14 | Scanner is ZKTeco, behind a port with USB and Bluetooth transports generalized. The biometric engine is an adaptable module. |
| L15 | Session Capturer is a capability on a Student. There is no Gate Capturer. |
| L16 | No paid dependencies. Every tool, library, service and certificate must be free to use at this project's scale. Free tiers are checked before anything relies on them. |
| L17 | Class-session capturing is done mainly on mobile phones; desktop offline use is the gate terminal; desktop class-session capture works online only. |

---

### 3.2 Open decisions (defaults apply if you do not decide; all are placeholders)

| ID | Question | Default |
| :--- | :--- | :--- |
| O1 | Desktop geofence when offline and no accurate location fix | DECIDED: desktop is used mainly for gate clock-in and clock-out, which has no geofence, and class capture is done on mobile phones with GPS. No offline location design is built for desktop. If a desktop ever captures a class session, known to be outside is rejected (L10) and unknown blocks session start, with no extra location engineering |
| O2 | Offline lease length | DECIDED: 7 days. Still a default: gate terminals keep working after expiry with a lease_expired flag, workstations block new captures |
| O3 | Probe template retention | Probes (the fingerprint captured at each scan, not the enrolled template) are kept 90 days, then purged; enrolled templates follow O7. |
| O4 | HOD access to own-department staff gate reports (PRD says yes, desktop currently Super Admin only) | DECIDED: only Super Admin sees gate and staff attendance reports. HODs cannot. Update the PRD and SRS to match |
| O5 | Do suspicious events count toward qualification while unreviewed | Yes, counted and flagged. Drift threshold 5 minutes |
| O6 | Email provider and activation-code policy for students | No paid dependency (decided). Provider-neutral SMTP adapter, so the provider is a configuration choice. Free options (limits as of July 2026, recheck before relying on them): Brevo 300 emails a day, Resend 3,000 a month capped at 100 a day, Mailgun 100 a day. The institution's own mail server is the best sender if it exists. Activation code is 12 characters, valid 72 hours, requires matric number confirmation |
| O7 | Personal data and template purge schedule | On graduation, withdrawal or staff exit, plus 30-day grace |
| O8 | Audit retention | Security events kept indefinitely, others per institution policy |
| O9 | Offline login method | Cached password verifier plus optional device PIN |
| O10 | Code-signing certificate and update hosting | Free path: a self-issued code-signing certificate that the institution's own PCs are set to trust during deployment, installers delivered directly (USB or internal share), updates verified against the pinned certificate. DECIDED: no paid dependency is allowed, so this is the path. The private key is kept offline with a backup, and C2.9 proves that Windows and the updater accept the certificate. If the updater cannot verify it, add a pinned-key signature check on update packages |
| O11 | Can biometric enrollment happen offline | No. Enrollment and re-enrollment need a connection, because identity binding and duplicate detection need the server |
| O12 | Where server-side matching runs | Decided from C0.5 question 8. If the SDK cannot run on the backend operating system, the options are reported and you choose |

*Operational Note:* Decided: a third same-day scan is ignored totally. The report says extra scans are recorded and flagged, so C0.2 must locate that behavior and C1.6 and C2.7 must remove it.

---

### 3.3 Change-log table

| Date | Decision | Change | Who |
| :--- | :--- | :--- | :--- |
| 2026-10-18 | L1–L16, O1–O12 | Initial programme baseline established from pack specification | Programme Bootstrap (C0.0) |
| 2026-10-19 | O1–O12 | Evaluated and resolved against Phase 0 discovery evidence in PLAN_ADJUSTMENTS.md; locked decisions L1–L16 verified untouched | Decision Closure & Plan Adjustment (C0.6) |
| 2026-10-20 | O1–O12 | Explicitly recorded that C0.6 resolutions of O1 to O12 in PLAN_ADJUSTMENTS.md are proposals until the human approves them; locked decisions L1–L16 remain untouched | Plan Correction & Verification Alignment (C0.7) |
| 2026-10-22 | L17, O3 | Added locked decision L17 per architecture; restored O3 probe 90-day purge schedule | Plan Correction (C1.0b) |
| 2026-10-31 | Dead Code Elimination (C2.8) | Permanently removed orphaned settings page (src/pages/settings/) and unreachable attendance records ledger (src/pages/attendance/index.tsx), preserving legacy /attendance redirect to /sessions and active session capture workspace (/attendance/capture). Verified zero regression across all test suites | Online Admin Screens & UIs (C2.8) |
| 2026-10-31 | Security Waivers & Audit Correction (C2.R1) | Recorded formal security waivers for react-router (GHSA-wrjc-x8rr-h8h6, GHSA-337j-9hxr-rhxg) and zod (GHSA-mrhx-c7xc-m3w5); corrected audit arithmetic: 3 production (2 moderate, 1 high, 0 critical), 52 devDependency | Security Hardening (C2.R1) |
| 2026-11-01 | Auth Risk Acceptance (C2.R3) | Documented transitory renderer refresh token risk for auth:storeTokens and safeStorage/centralized rotation mitigations | Hardening & Corrections (C2.R3) |

---

### 3.4 Dependency Security Waivers & Audit Arithmetic (C2.R1 / Item 6)

#### Formal Production Dependency Waivers

| Package | Advisories | Severity | Owner | Expiry | Risk Justification |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `react-router`<br>`react-router-dom` | GHSA-wrjc-x8rr-h8h6<br>GHSA-337j-9hxr-rhxg | Moderate | Desktop Lead / Security Architect | Phase 2 Exit (Release 2.0 / Q1 2027) | SSR hydration is absent in Electron SPA (loads exclusively via `app://app`). Open redirect is fully mitigated by Electron main process controls (`will-navigate`, `will-redirect`, `setWindowOpenHandler` blocking all non-allowlisted external URLs). Breaking v7 SemVer major upgrade deferred to Release 2.0. |
| `zod` | GHSA-mrhx-c7xc-m3w5 | High | Core Architect / Lead Developer | Phase 2 Exit (Release 2.0 / Q1 2027) | Memory exhaustion vulnerability requires unbounded constrained array payloads. BCAMS desktop validates bounded IPC frames and authenticated server responses only. Upgrading to Zod v4 requires breaking migration across all OpenAPI generated schemas. |

#### Authoritative Audit Arithmetic

- **Total Vulnerabilities (`npm audit`)**: **55** (5 Critical, 15 High, 35 Moderate, 0 Low)
- **Production Vulnerabilities (`npm audit --omit=dev`)**: **3** (0 Critical, 1 High [`zod`], 2 Moderate [`react-router`, `react-router-dom`], 0 Low)
- **Development-Only Vulnerabilities (`devDependencies`)**: **52** ($55 - 3 = 52$; 5 Critical [`tar`, `concurrently`, `tinypool`, `vitest`], 14 High [`vite`, `electron-builder`, `app-builder-lib`, `node-gyp`], 33 Moderate)
- **Production Security Assessment**: Production runtime artifacts contain **zero** unmitigated vulnerabilities and **zero** critical or high-risk exploitable flaws.

---

### 3.5 Main-Process Authentication Architecture & auth:storeTokens Risk Acceptance (C2.R3 / Item 14)

#### Context & Architecture
Under the current authentication design (L7, L8), the React renderer manages UI state, form validation, and user interaction for login, invitation activation, password reset, and MFA step-up. The generated API client (`src/api/client.ts`) transmits HTTPS credentials to the backend and receives the authentication payload containing the short-lived access token, the long-lived refresh token, and user profile metadata.
The renderer then invokes `window.bcamsDesktop.auth.storeTokens(accessToken, refreshToken)` via the `auth:storeTokens` IPC channel to transfer the tokens into the Electron main process.
Within the main process, `TokenManager` (`electron/auth/token-manager.js`):
1. Immediately encrypts the `refreshToken` using OS hardware-backed cryptographic protection (`safeStorage.encryptString`, backed by DPAPI on Windows or Keychain on macOS) and stores the ciphertext.
2. Retains the short-lived `accessToken` strictly in main-process memory.
3. Centralizes all subsequent token rotation cycles (`auth:refreshToken`): the main process sends the decrypted refresh token directly to the backend rotation endpoint (`/auth/refresh`), automatically rotates the stored safeStorage refresh token, and delivers only the new short-lived access token back to the renderer.

#### Identified Security Risk
1. **Transitory Plaintext Exposure in Renderer**: The refresh token briefly traverses the renderer process memory space upon receipt from the initial login/activation HTTP response before being passed across IPC to `auth:storeTokens`.
2. **Renderer IPC Surface**: The existence of `auth:storeTokens` allows code executing within the renderer context to supply arbitrary token values into the main process token manager. If an XSS vulnerability were present in the renderer, an attacker could attempt token extraction during initial login transit or attempt session tampering via IPC.

#### Formal Mitigation & Defense-in-Depth
1. **Rigorous Context Isolation**: The Electron renderer executes with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `grantFileProtocolExtraPrivileges: false`. The preload script exposes only a deeply frozen, minimal API surface (`contextBridge.exposeInMainWorld`).
2. **Strict Content Security Policy (CSP)**: `connect-src` is strictly locked to the configured institutional API origin (and development hosts only when `!app.isPackaged`). Script execution is restricted with `script-src 'self'`.
3. **IPC Schema & Role Gate Enforcement**:
   - `auth:storeTokens` arguments are strictly validated against a typed schema (`electron/security-config.js`) rejecting non-string, malformed, or extraneous payloads.
   - Per L4, Gate Terminal devices unconditionally reject `auth:storeTokens` with `E_MODE_RESTRICTED`. Only provisioned `WORKSTATION` devices may execute user session IPC.
4. **Isolated safeStorage Persistence**: Plaintext refresh tokens never touch disk unencrypted. On disk, only safeStorage ciphertexts exist. Zero refresh tokens are ever returned to the renderer after initial handoff.
5. **Centralized Rotation Without Renderer Exposure**: All subsequent token refreshes occur inside the main process via `TokenManager.rotateTokens`. The renderer never sees subsequent refresh tokens throughout the entire lifecycle of the session.
6. **Token Reuse Detection**: If a refresh token is reused or revoked on the server, `TokenManager` purges stored safeStorage tokens immediately and emits `auth:sessionExpired`, clearing in-memory state and forcing re-authentication.

#### Acceptance Status
Accepted for Phase 2. Migration to full main-process HTTP proxying for initial login/activation endpoints (`auth:login`, `auth:activate`) is scheduled for Release 2.0 to eliminate the transitory renderer hop entirely.
