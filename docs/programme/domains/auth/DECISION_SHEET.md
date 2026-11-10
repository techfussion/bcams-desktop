# BCAMS Authentication Domain: Architectural Review & Decision Sheet (R1)

> **Document Status**: Authoritative Domain Audit & Decision Register  
> **Chunk**: `R1-auth-review`  
> **Repository Context**: Cross-Repository (`bcams-be` @ `e6cb5c763b7df74f136e079dc8b04320ef562d23`, `bcams-desktop` @ `27f5c72a2309d0d1f8405617bef16672cce277f6`)  
> **Evidence Tags**: `[read]` (code inspected directly on disk), `[inferred]` (deduced from contracts and tests), `[unverified]` (requires physical hardware / runtime execution)  
> **Classification Vocabulary**: `implemented-and-working`, `implemented-unverified`, `partial`, `mocked`, `placeholder`, `disabled`, `unreachable`, `absent`  

---

## Executive Summary

This review establishes the ground truth of the Authentication domain across the BCAMS backend (`bcams-be`) and Electron desktop client (`bcams-desktop`). The audit evaluates all authentication routes, screens, request/response contracts, cryptographic token lifecycles, and security controls against Locked Decisions L1–L17 (in `docs/programme/DECISIONS.md`) and Architectural Proposals N1–N7.

### Primary Audit Verdict
1. **Core Cryptographic Authentication**: The backend implements robust asymmetric RS256 JWT access tokens (15m), stateful opaque refresh tokens in SHA-256 hashed families (7d), Argon2id password hashing, and RFC 6238 TOTP with replay-prevention steps `[read]`.
2. **Desktop Decoupling**: The desktop application has successfully decoupled workstation authentication from device enrollment per `AUTH-NO-DEVICE.md` and `R2a.md`; unenrolled and pending devices boot directly to `/login` without requiring device enrollment `[read]`.
3. **Identified Integration Blockers**:
   - **Step-Up Contract Bug**: Desktop [`StepUpModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/step-up-modal.tsx#L41) checks `if (res?.success)`, but backend [`POST /auth/step-up`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L219) returns `{ stepUpToken, expiresAt }` without `success: true`. Every successful step-up attempt falsely reports verification failure to the operator `[read]`.
   - **Step-Up Token Propagation Defect**: Upon step-up completion, the desktop does not save `stepUpToken` into [`TokenManager`](file:///Users/mac/Documents/projects/bcams-desktop/electron/auth/token-manager.js), so subsequent critical API requests lack the `stepUpUntil` claim and fail closed with 403 `STEP_UP_REQUIRED` `[read]`.
   - **MFA Setup & Confirm Schema Drift**: Backend [`POST /auth/mfa/setup`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L245) returns `otpauthUrl`, while desktop expects `qrCodeDataUrl`, causing QR code display failure. Backend [`POST /auth/mfa/confirm`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L296) returns `{ message }` without `success: true`, causing [`MfaEnrollmentModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/mfa-enrollment-modal.tsx#L77) to fail verification `[read]`.
   - **Refresh Grace Window Panic**: In concurrent token refresh races, backend [`TokenService`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/token.service.ts#L407) deliberately issues an `accessToken` only (without a new `refreshToken`) to prevent family branching. Desktop [`TokenManager.rotateTokens`](file:///Users/mac/Documents/projects/bcams-desktop/electron/auth/token-manager.js#L154) strictly requires both tokens, throwing an error and purging the user session on legitimate race conditions `[read]`.
   - **Mock Test Masking**: The MSW test suite in [`auth-screens-msw.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/auth-screens-msw.test.tsx) mocked the desktop's idealized contract rather than the real backend schema, allowing UI tests to pass 100% green despite these fatal runtime discrepancies `[read]`.

---

## 1. Backend Auth Route Inventory

Generated directly from source code analysis of `bcams-be` (`src/modules/auth/`, `src/modules/identity/admin-users.controller.ts`, and `src/common/guards/`).

| Method | Route Path | Controller | DTOs (Request / Response) | Guards | Roles Permitted | Principal Type | Step-Up Required? | Audited Action | Rate Limits | Error Codes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/auth/login` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L50) | `LoginDto` $\to$ `{ accessToken?, refreshToken?, mfaRequired?, user? }` | `Public` (bypasses `JwtAuthGuard`) | Public | None | No | `AUTH_LOGIN_SUCCESS`, `LOGIN_FAILED`, `AUTH_LOCKOUT` | Progressive delay (3+ fails: 1s–30s); 15m lockout after 5 fails | `401 Unauthorized` (`Invalid credentials`, `Account locked`, `Invalid MFA`), `403 Forbidden` (`Account suspended`) |
| `POST` | `/auth/refresh` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L68) | `RefreshTokenDto` $\to$ `{ accessToken, refreshToken? }` | `Public` | Public | Refresh Token Bearer | No | `AUTH_LOGIN_SUCCESS`, `AUTH_SESSION_REVOKE` | 100 req/min | `401 Unauthorized` (`Invalid refresh token`, `Session expired`, `Token reuse detected`) |
| `GET` | `/auth/me` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L75) | None $\to$ `CurrentUserProfileDto` | `JwtAuthGuard`, `RolesGuard` | `SUPER_ADMINISTRATOR`, `HOD`, `LECTURER`, `STAFF`, `STUDENT` | `USER` | No | None | 100 req/min | `401 Unauthorized` |
| `POST` | `/auth/logout` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L82) | `Partial<RefreshTokenDto>` $\to$ `{ success: true }` | `JwtAuthGuard`, `RolesGuard` | All Authenticated Roles | `USER` | No | `AUTH_LOGOUT` | 100 req/min | `401 Unauthorized` |
| `POST` | `/auth/logout-all` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L99) | None $\to$ `{ success: true }` | `JwtAuthGuard`, `RolesGuard` | All Authenticated Roles | `USER` | No | `AUTH_LOGOUT_ALL` | 100 req/min | `401 Unauthorized` |
| `GET` | `/auth/sessions` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L108) | None $\to$ `UserSession[]` | `JwtAuthGuard`, `RolesGuard` | All Authenticated Roles | `USER` | No | None | 100 req/min | `401 Unauthorized` |
| `DELETE`| `/auth/sessions/:sessionId` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L114) | Param: `sessionId` $\to$ `{ success: true }` | `JwtAuthGuard`, `RolesGuard` | All Authenticated Roles | `USER` | No | `AUTH_SESSION_REVOKE` | 100 req/min | `401 Unauthorized`, `404 NotFound` |
| `POST` | `/auth/invitations` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L122) | `CreateInvitationDto` $\to$ `{ account, invitationToken }` | `JwtAuthGuard`, `RolesGuard`, `StepUpGuard` | `SUPER_ADMINISTRATOR` | `USER` | **Yes** (`@RequireStepUp`) | `AUTH_INVITATION_CREATE`, `SUPER_ADMIN_INVITED` | 100 req/min | `400 BadRequest` (Cap reached), `403 Forbidden` (`STEP_UP_REQUIRED`, `STEP_UP_EXPIRED`) |
| `POST` | `/auth/invitations/:accountId/resend` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L135) | Param: `accountId` $\to$ `{ account, invitationToken }` | `JwtAuthGuard`, `RolesGuard`, `StepUpGuard` | `SUPER_ADMINISTRATOR` | `USER` | **Yes** (`@RequireStepUp`) | `AUTH_INVITATION_RESEND` | 100 req/min | `403 Forbidden` (`STEP_UP_REQUIRED`), `404 NotFound` |
| `POST` | `/auth/activate-invitation` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L148) | `ActivateInvitationDto` $\to$ `{ message, accountId, username }` | `Public` | Public | None | No | `AUTH_ACTIVATION_SUCCESS` | 100 req/min | `400 BadRequest` (`Invalid/expired token`, password policy) |
| `POST` | `/auth/activation-code/fallback` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L161) | `ActivationCodeFallbackDto` $\to$ `{ account, activationCode, expiresAt }` | `JwtAuthGuard`, `RolesGuard`, `StepUpGuard` | `SUPER_ADMINISTRATOR` | `USER` | **Yes** (`@RequireStepUp`) | `AUTH_ACTIVATION_CODE_ISSUE` | 100 req/min | `403 Forbidden` (`STEP_UP_REQUIRED`) |
| `POST` | `/auth/activate-code` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L175) | `ActivateWithCodeDto` $\to$ `{ message, accountId, username }` | `Public` | Public | None | No | `AUTH_ACTIVATION_SUCCESS`, `AUTH_ACTIVATION_CODE_BURNED` | Max 5 identifier attempts | `400 BadRequest` (`Invalid code`, code burned, password policy) |
| `POST` | `/auth/forgot-password` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L188) | `RequestPasswordResetDto` $\to$ `{ message }` | `Public` | Public | None | No | `AUTH_PASSWORD_RESET_REQUEST` | 100 req/min | Generic `200 OK` (Anti-enumeration) |
| `POST` | `/auth/reset-password` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L196) | `ResetPasswordDto` $\to$ `{ success: true }` | `Public` | Public | None | No | `AUTH_PASSWORD_RESET_EXECUTE` | 100 req/min | `400 BadRequest` (`Invalid or expired token`, password policy) |
| `POST` | `/auth/admin/reset-link/:accountId` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L204) | Param: `accountId` $\to$ `{ message }` | `JwtAuthGuard`, `RolesGuard` | `SUPER_ADMINISTRATOR` | `USER` | No | `AUTH_PASSWORD_RESET_ADMIN_LINK` | 100 req/min | `400 BadRequest` (No email), `404 NotFound` |
| `POST` | `/auth/step-up` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L216) | `StepUpDto` $\to$ `{ stepUpToken, expiresAt }` | `JwtAuthGuard`, `RolesGuard` | All Authenticated Roles | `USER` | No | `AUTH_STEP_UP_SUCCESS` | 100 req/min | `401 Unauthorized` (`Password mismatch`, `Invalid TOTP`, `Replay detected`) |
| `POST` | `/auth/mfa/setup` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L229) | None $\to$ `{ secret, otpauthUrl, recoveryCodes }` | `JwtAuthGuard`, `RolesGuard` | All Authenticated Roles | `USER` | No | `AUTH_MFA_SETUP` | 100 req/min | `401 Unauthorized` |
| `POST` | `/auth/mfa/confirm` | [`AuthController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L253) | `EnrollMfaDto` $\to$ `{ message }` | `JwtAuthGuard`, `RolesGuard` | All Authenticated Roles | `USER` | No | `AUTH_MFA_ENROLL` | 100 req/min | `400 BadRequest` (`Invalid TOTP confirmation code`, `Replay detected`) |
| `POST` | `/admin-users/invite-super-admin` | [`AdminUsersController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/identity/admin-users.controller.ts#L41) | `InviteSuperAdminDto` $\to$ `UserAccount` | `JwtAuthGuard`, `RolesGuard`, `StepUpGuard` | `SUPER_ADMINISTRATOR` | `USER` | **Yes** (`@RequireStepUp`) | `SUPER_ADMIN_INVITED` | 100 req/min | `400 BadRequest` (Cap reached), `403 Forbidden` (`STEP_UP_REQUIRED`) |
| `POST` | `/admin-users/:id/revoke-sessions` | [`AdminUsersController`](file:///Users/mac/Documents/projects/bcams-be/src/modules/identity/admin-users.controller.ts#L80) | Param: `id` $\to$ `{ success: true }` | `JwtAuthGuard`, `RolesGuard`, `StepUpGuard` | `SUPER_ADMINISTRATOR` | `USER` | **Yes** (`@RequireStepUp`) | `AUTH_SESSION_REVOKE` | 100 req/min | `403 Forbidden` (`STEP_UP_REQUIRED`) |

---

## 2. Desktop Auth Inventory

### 2.1 Authentication Screens
1. **[`LoginPage`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/login.tsx)**: Dual-pane UI.
   - Primary form: `usernameOrEmail` + `password`.
   - MFA challenge pane: 6-digit TOTP code input or single-use recovery code toggle.
   - Deep link listener for `activate` and `reset-password` actions.
   - Secondary actions: Link to `/forgot-password`, Link to `/activate`, Gate Terminal button (`/gate`).
2. **[`ActivatePage`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/activate.tsx)**:
   - Tab 1: "Email Invitation Token" (manual 64-char hex token or auto-populated via deep link + new password).
   - Tab 2: "Activation Code (No Email)" (identifier e.g. matric/staff number + 12-char Crockford Base32 code + new password).
3. **[`ForgotPasswordPage`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/forgot-password.tsx)**:
   - Institutional email input requesting password reset link. Anti-enumeration response messaging.
4. **[`ResetPasswordPage`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/reset-password.tsx)**:
   - 64-char reset token + new password + confirmation.
5. **[`MfaEnrollmentModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/mfa-enrollment-modal.tsx)**:
   - Mandatory modal triggered on first Super Admin login or manual enrollment. Displays QR code, secret key, 8 recovery codes with copy button, and 6-digit confirmation input.
6. **[`StepUpModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/step-up-modal.tsx)**:
   - Contextual modal intercepting critical actions. Prompts for password + TOTP (if MFA enabled).
7. **[`IdleLockModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/idle-lock-modal.tsx)**:
   - Triggered after 15 minutes of mouse/keyboard inactivity. Blurs background, clears in-memory session, requires password re-entry or signs out.
8. **[`DatabaseLockedPage`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/device/database-locked.tsx)**:
   - Blocking screen when SQLite master key unwrap fails; blocks all routing until resolved.

### 2.2 Client API Calls & Methods ([`src/api/client.ts`](file:///Users/mac/Documents/projects/bcams-desktop/src/api/client.ts))
- `login(credentials)` $\to$ `POST /auth/login`
- `logout()` $\to$ `POST /auth/logout` + local IPC `auth:clearTokens`
- `getCurrentUser()` $\to$ `GET /auth/me`
- `activateInvitation(token, password)` $\to$ `POST /auth/activate-invitation`
- `activateWithCode(identifier, activationCode, password)` $\to$ `POST /auth/activate-code`
- `requestPasswordReset(email)` $\to$ `POST /auth/forgot-password`
- `resetPassword(token, newPassword)` $\to$ `POST /auth/reset-password`
- `stepUp(password, totpCode?)` $\to$ `POST /auth/step-up`
- `setupMfa()` $\to$ `POST /auth/mfa/setup`
- `confirmMfa(totpCode)` $\to$ `POST /auth/mfa/confirm`

### 2.3 Main Process IPC Channels ([`electron/security-config.js`](file:///Users/mac/Documents/projects/bcams-desktop/electron/security-config.js))
- **`auth:storeTokens`** (`public`): Stores short-lived access token in main memory and encrypts refresh token via `safeStorage`.
- **`auth:getAccessToken`** (`public`): Retrieves in-memory access token (returns `null` if unauthenticated).
- **`auth:refreshToken`** (`user`): Invokes `TokenManager.rotateTokens(apiBaseUrl)`; performs HTTPS refresh to backend.
- **`auth:clearTokens`** (`user`): Unlinks refresh token file and wipes memory access token.
- **`auth:hasSession`** (`public`): Checks if token or encrypted refresh file exists.
- **`auth:getDeepLinkPayload`** (`public`): Delivers startup URL action parameters (`activate`, `reset-password`).
- **`auth:sessionExpired`** (Broadcast Event): Main $\to$ Renderer push event forcing local logout.
- **`db:verifyOfflineCredentials`** (`user`): Validates username and password against local encrypted Argon2id credentials under active lease.
- **`kiosk:exit`** (`device-capability`): Validates local Admin PIN (`verifyAdminPin`) to un-kiosk Gate Terminal.

### 2.4 Credential & Token Storage Map
| Asset | Process | Storage Engine | Protection Mechanism | Invalidation Triggers |
| :--- | :--- | :--- | :--- | :--- |
| **Access Token (JWT)** | Main Process (`TokenManager`) | Node.js process heap memory (`this.accessToken`) | Process memory isolation (`contextIsolation: true`, never written to disk or localStorage) | Expiry (15m), logout, lock, reuse detection |
| **Refresh Token** | Main Process | Local file: `<userData>/auth-tokens.enc` | OS Hardware Cryptography (`safeStorage.encryptString`, DPAPI on Windows, Keychain on macOS) | Rotation (single-use), 7-day expiry, reuse detection, logout |
| **Offline Passwords** | Main Process | Encrypted SQLite (`bcams-data.db`), table `offline_credentials` | SQLCipher AES-256 + Argon2id hash (64 MiB, 3 iterations) | 7-day offline lease expiry, online sync overwrite |
| **Admin PIN** | Main Process | Encrypted SQLite (`offline_credentials`) / fallback env | Argon2id hash (`admin` record) or `BCAMS_ADMIN_PIN` fallback | Admin configuration update |
| **Device Private Key** | Main Process | Local file: `<userData>/device-key.enc` | ECDSA P-256 private key wrapped via `safeStorage` | Remote revocation wipe (`device:wipe`) |

---

## 3. Cross-Repository Drift Matrix

| Endpoint / Capability | Backend Signature (Method, Path, Request, Response) | Desktop Client Signature (`client.ts` / UI) | Status | Drift Details & Severity |
| :--- | :--- | :--- | :--- | :--- |
| **Login** | `POST /auth/login`<br>Req: `{ usernameOrEmail, password, totpCode?, recoveryCode? }`<br>Res: `{ accessToken?, refreshToken?, mfaRequired?, user? }` | `POST /auth/login`<br>Req: matches backend DTO<br>Res: matches backend DTO | **MATCH** | Status: `implemented-and-working`. |
| **Refresh Token** | `POST /auth/refresh`<br>Req: `{ refreshToken }`<br>Res: `{ accessToken, refreshToken? }` (Grace returns `accessToken` only) | `TokenManager._postJson`<br>Req: `{ refreshToken }`<br>Res expects: `{ accessToken, refreshToken }` | **CRITICAL DRIFT** | In grace-window race, backend omits `refreshToken`. Desktop [`TokenManager`](file:///Users/mac/Documents/projects/bcams-desktop/electron/auth/token-manager.js#L154) throws and purges all tokens, destroying user session! |
| **Step-Up Verification** | `POST /auth/step-up`<br>Req: `{ password, totpCode? }`<br>Res: `{ stepUpToken, expiresAt }` | `(api).stepUp`<br>Req: `{ password, totpCode? }`<br>Res expects: `{ success: boolean, stepUpToken? }` | **CRITICAL DRIFT** | Backend returns NO `success` field. [`StepUpModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/step-up-modal.tsx#L41) checks `if (res?.success)`, evaluates `undefined`, and displays false verification error! |
| **MFA Setup** | `POST /auth/mfa/setup`<br>Req: `{}`<br>Res: `{ secret, otpauthUrl, recoveryCodes }` | `(api).setupMfa`<br>Req: `{}`<br>Res expects: `{ secret, qrCodeDataUrl, recoveryCodes }` | **HIGH DRIFT** | Backend returns `otpauthUrl`; desktop expects `qrCodeDataUrl`. UI displays "QR N/A" and forces manual secret entry `[read]`. |
| **MFA Confirmation** | `POST /auth/mfa/confirm`<br>Req: `{ totpCode }`<br>Res: `{ message }` | `(api).confirmMfa`<br>Req: `{ totpCode }`<br>Res expects: `{ success: boolean, recoveryCodes: string[] }` | **CRITICAL DRIFT** | Backend returns `{ message }` without `success`. [`MfaEnrollmentModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/mfa-enrollment-modal.tsx#L77) checks `if (res?.success)`, fails, and permanently blocks MFA completion! |
| **Activation (Invitation)** | `POST /auth/activate-invitation`<br>Req: `{ token, password }`<br>Res: `{ message, accountId, username }` | `(api).activateInvitation`<br>Req: `{ token, password }`<br>Res: ignores body, asserts 200 OK | **MATCH** | Status: `implemented-and-working`. |
| **Activation (Code Fallback)** | `POST /auth/activate-code`<br>Req: `{ identifier, activationCode, password }`<br>Res: `{ message, accountId, username }` | `(api).activateWithCode`<br>Req: `{ identifier, activationCode, password }`<br>Res: asserts 200 OK | **MATCH** | Status: `implemented-and-working`. |
| **Forgot Password** | `POST /auth/forgot-password`<br>Req: `{ email }`<br>Res: `{ message }` | `(api).requestPasswordReset`<br>Req: `{ email }`<br>Res expects: `{ success: boolean, message: string }` | **LOW DRIFT** | Backend returns `{ message }` without `success`. Desktop `handleSubmit` checks try/catch only; UI succeeds. |
| **Reset Password** | `POST /auth/reset-password`<br>Req: `{ token, newPassword }`<br>Res: `{ success: true }` | `(api).resetPassword`<br>Req: `{ token, newPassword }`<br>Res: asserts 200 OK | **MATCH** | Status: `implemented-and-working`. |
| **Device Status Poll** | **`GET /devices/status/:deviceId`**<br>Req: None (Path Param)<br>Res: `{ deviceId, status, deviceRole, ... }` | `deviceManager.pollStatus`<br>Calls `GET /devices/status/${deviceId}` | **MATCH (GET)** | Both backend and desktop use **`GET`** for public status polling ([`device-manager.js#L340`](file:///Users/mac/Documents/projects/bcams-desktop/electron/device/device-manager.js#L340) and [`device.controller.ts#L61`](file:///Users/mac/Documents/projects/bcams-be/src/modules/devices/device.controller.ts#L61)). No `POST` conflict exists in active runtime code. |
| **Error Format** | NestJS Standard: `{ statusCode: number, message: string \| string[], error?: string, code?: string }` | Desktop [`ApiError`](file:///Users/mac/Documents/projects/bcams-desktop/src/api/client.ts#L228): extracts `message.join('; ')` or `errorBody.message \|\| errorBody.error` | **MATCH** | Desktop handles array messages, strings, and status codes cleanly. |

---

## 4. Security Control Review

Comprehensive audit of the 8 core authentication and session security controls.

| Security Control | Protected Threat | Affected Users | Exact Desktop Message When Tripped | Self-Service Recovery Path | Friction | Recommendation | Code Citations |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Progressive Delay Rate Limiting** | Credential brute-force and rapid password spraying | Any account failing 3+ login attempts from an IP | `Too many failed login attempts. Progressive delay in effect: retry after Xs` (where $X \in [1, 30]$) | Wait for countdown timer ($1\text{s} \dots 30\text{s}$) and retry with valid credentials. | Low | **Keep** | Backend: [`auth.service.ts#L808-L843`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L808-L843)<br>Desktop: [`login.tsx#L81`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/login.tsx#L81) |
| **2. 15-Minute Account Lockout** | Targeted dictionary attacks and automated password exhaustion | Account subjected to 5 consecutive password mismatches | `Account is temporarily locked due to multiple failed login attempts. Retry after 15 minute(s) or contact administrator.` | Wait 15 minutes; backend auto-resets `failedLoginAttempts` on next attempt. No admin unlock needed. | Medium | **Keep** (Add privileged bypass / captcha option to mitigate DoS) | Backend: [`auth.service.ts#L469-L514`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L469-L514)<br>Desktop: [`login.tsx#L81`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/login.tsx#L81) |
| **3. Step-Up Re-Authentication** | Session hijacking, unattended workstation tampering with critical assets | Super Admin performing device revocation, admin invitations, or role modifications | `Step-up re-authentication required for this critical action (5-minute window expired or missing)` | Enter current password + TOTP in interactive modal; automatically refreshes 5m claim without lost context. | Medium | **Keep & Fix Desktop Bugs** (Fix `res?.success` bug and save token) | Backend: [`step-up.guard.ts#L27-L43`](file:///Users/mac/Documents/projects/bcams-be/src/common/guards/step-up.guard.ts#L27-L43)<br>Desktop: [`step-up-modal.tsx#L41`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/step-up-modal.tsx#L41) |
| **4. Burned 12-Char Activation Code** | Enumeration and guessing of 12-char activation codes for users without email | Unactivated users who fail matric/staff identifier confirmation 5 times | `Activation code has failed 5 times and has been burned/invalidated (account is not locked)` | Account is NOT locked. User requests administrator or HOD to generate a fresh activation code. | Medium | **Keep** (Protecting identifier confirmation is essential) | Backend: [`auth.service.ts#L348-L372`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L348-L372)<br>Desktop: [`activate.tsx#L114`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/activate.tsx#L114) |
| **5. Refresh Reuse Family Revocation** | Stolen refresh tokens, token replay attacks | User whose refresh token is presented after single-use rotation or outside grace window | `Session expired. Please log in again.` (triggered by `auth:sessionExpired` IPC) | Log in again with primary credentials + MFA to establish a clean token family. | High | **Keep on Backend; Soften on Desktop** (Desktop must handle grace response) | Backend: [`token.service.ts#L380-L419`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/token.service.ts#L380-L419)<br>Desktop: [`token-manager.js#L161-L166`](file:///Users/mac/Documents/projects/bcams-desktop/electron/auth/token-manager.js#L161-L166) |
| **6. Idle Session Auto-Lock** | Physical shoulder surfing and unattended terminal walk-away | Workstation users inactive for 15 minutes | Interactive `<IdleLockModal />` stating `Locked due to inactivity. Re-authenticate as <username>` | Re-enter account password to dismiss lock overlay, or click "Switch Account / Sign Out". | Low | **Keep** (Essential defense for shared classroom workstations) | Desktop: [`idle-lock-modal.tsx#L15-L87`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/idle-lock-modal.tsx#L15-L87)<br>Store: [`auth-store.ts#L133-L147`](file:///Users/mac/Documents/projects/bcams-desktop/src/stores/auth-store.ts#L133-L147) |
| **7. Offline PIN Fallback** | Physical lockouts on Gate Terminal or offline workstations | Operators of Gate Terminals or disconnected field workstations | Gate Terminal: `Invalid Admin PIN`; Workstation: `Offline lease has expired` or `Incorrect password` | Gate: Enter verified Admin PIN (`998877` fallback). Workstation: Connect to campus network to refresh 7-day lease. | Medium | **Keep** | Desktop: [`device-manager.js#L571-L590`](file:///Users/mac/Documents/projects/bcams-desktop/electron/device/device-manager.js#L571-L590)<br>Main: [`main.js#L674-L699`](file:///Users/mac/Documents/projects/bcams-desktop/electron/main.js#L674-L699) |
| **8. MFA Enforcement** | Credential stuffing, password reuse from third-party breaches | Super Administrators (mandatory); optional for other roles | `Two-Factor Verification: Enter the 6-digit code from your authenticator application` | Provide 6-digit TOTP code, or toggle to single-use recovery code (`XXXX-XXXX`). | Medium | **Keep** (Enforce strictly on Super Admin per L8) | Backend: [`auth.service.ts#L523-L589`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L523-L589)<br>Desktop: [`login.tsx#L198-L252`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/login.tsx#L198-L252) |

---

## 5. Watch List Analysis

### 5.a. First-Run Flow & Device Enrollment
- **Question**: Does the desktop require device enrollment or a mode choice before an ordinary user can log in?
- **Finding**: **No.** Under the decoupled architecture established in `AUTH-NO-DEVICE.md` and implemented in [`src/App.tsx#L131-L140`](file:///Users/mac/Documents/projects/bcams-desktop/src/App.tsx#L131-L140), fresh unenrolled installations boot directly to the public router shell rendering [`LoginPage`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/login.tsx) `[read]`.
- **First-Run Trace**:
  1. Desktop app starts; `main.js` initializes `TokenManager` (empty) and `DeviceManager` (`status: 'UNENROLLED'`).
  2. `App.tsx` evaluates `deviceStatus === 'DATABASE_LOCKED'` (false).
  3. `App.tsx` evaluates `deviceRole === 'GATE_TERMINAL' && ACTIVE/SUSPENDED` (false).
  4. App falls through to default route `/` $\to$ `ProtectedRoute` $\to$ redirects to `/login`.
  5. User logs in with username/password.
  6. Operational IPC calls (`auth:storeTokens`, `auth:getAccessToken`) succeed because they are classified as `public` in [`security-config.js#L170-L175`](file:///Users/mac/Documents/projects/bcams-desktop/electron/security-config.js#L170-L175). Device capability channels remain blocked until enrollment occurs `[read]`.

### 5.b. The Two Activation Flows: Labeling & Wording Parity
- **Flow 1: Email Invitation Token**:
  - Desktop label: "Email Invitation Token" ([`activate.tsx#L166`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/activate.tsx#L166)).
  - Backend email text: `"You have been invited to BCAMS. Activate your account and set your password here:\nhttps://bcams.institution.edu/activate?token=..."` ([`auth.service.ts#L109`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L109)).
  - Parity: 100% matched. Deep links populate token automatically.
- **Flow 2: 12-Character Activation Code Fallback**:
  - Desktop label: "Activation Code (No Email)" ([`activate.tsx#L173`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/activate.tsx#L173)).
  - Inputs: `identifier` ("Matric Number or Staff ID") and `activationCode` ("12-Character Activation Code").
  - Backend expectation: Matches `matricNumber` or `staffNumber`, and 12-char formatted `XXXX-XXXX-XXXX` ([`auth.service.ts#L326-L345`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L326-L345)).
  - Parity: 100% matched.

### 5.c. Proposal N5: Single-Session Policy Scope
- **Current Backend Reality**: Concurrent sessions are permitted for all users. `createSession` creates a new session in `userSession` without revoking existing rows ([`token.service.ts#L320`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/token.service.ts#L320)).
- **Option Analysis**:
  - *Option 1: Global Single-Session*: Every login revokes all prior sessions.
    - *Impact*: Fatal UX for lecturers moving between faculty offices, lecture halls, and personal phones. A password-only attacker could repeatedly log in to boot the legitimate lecturer mid-class.
  - *Option 2: Per Device Class*: Workstation sessions do not revoke mobile sessions.
    - *Impact*: Moderately better, but still disrupts multi-tab workstation use and staff room PC roaming.
  - *Option 3: Privileged Only (`SUPER_ADMINISTRATOR` only)*: Strict single-session enforced for Super Admin; concurrent sessions permitted for lecturers, staff, and students.
    - *Impact*: High security for highest-privilege accounts; attacker griefing mitigated because Super Admin requires MFA.
  - *Option 4: None (Concurrent with Management & Revocation)*: Keep existing design; provide self-service session viewer (`GET /auth/sessions`) and selective revocation.
- **Recommendation**: **Option 3** or **Option 4**. Recommend Option 4 for Phase 2, with single-session restricted to Super Administrator if required by institutional policy.

### 5.d. Proposal N6: Step-Up for Roles Without MFA & 5-Minute Window Friction
- **Behavior Without MFA**: In [`auth.service.ts#L760`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L760), `if (account.mfaEnabled && account.mfaSecret)` conditions the TOTP requirement. If MFA is not enabled (e.g. standard HOD or Lecturer), `stepUp` verifies password alone.
- **5-Minute Window Friction**:
  - The step-up window is hard-coded to 300 seconds ([`mfa.service.ts`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/mfa.service.ts)).
  - During bulk admin tasks (e.g. enrolling 20 devices, creating 30 accounts), the modal will re-prompt every 5 minutes.
  - *Recommendation*: Retain 5-minute sliding window or extend to 15 minutes for administrative sessions, but prioritize fixing the desktop `res?.success` bug first.

### 5.e. Proposal N7: Break-Glass & Super Admin Recovery Path
- **Multi-Admin Support**: Up to 4 Super Administrator accounts are supported concurrently (`superAdminCount >= 4` check in [`auth.service.ts#L73`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L73)).
- **Break-Glass CLI**: [`src/cli/break-glass-admin.ts`](file:///Users/mac/Documents/projects/bcams-be/src/cli/break-glass-admin.ts) allows server shell operators to invite an emergency Super Admin.
- **The Solitary Super Admin Lockout Flaw**:
  - In [`auth.service.ts#L930`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L930), `breakGlassSuperAdmin` asserts:
    ```ts
    const activeSuperAdmin = await this.prisma.userAccount.findFirst({
      where: { role: 'SUPER_ADMINISTRATOR', status: 'ACTIVE', isActive: true },
    });
    if (activeSuperAdmin) throw new ConflictException('Break-glass refused: an active Super Administrator already exists');
    ```
  - **Severe Gap**: If the sole Super Admin loses BOTH their phone (TOTP) and paper recovery codes, their account remains `ACTIVE` in the DB. The break-glass script **refuses to run**, hard-locking the system at the application level `[read]`. A CLI flag `--force-reset-mfa` or database-level intervention is strictly required.

### 5.f. Lockout & Rate Limiting: Campus NAT vs Targeted Super Admin DoS
- **Campus NAT**: Progressive delay key is `${ip}:${username.toLowerCase()}` ([`auth.service.ts#L811`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L811)). Students spraying bad passwords do not throttle other students because the username is part of the key `[read]`.
- **Targeted DoS Vulnerability**:
  - Account lockout is stored in the database (`userAccount.failedLoginAttempts` $\ge 5 \to$ `lockedUntil = now + 15m`) ([`auth.service.ts#L491`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L491)).
  - Lockout is **global per account**, NOT per IP!
  - Any attacker on the campus Wi-Fi or Internet who knows the Super Admin's username can send 5 bogus passwords every 15 minutes, enacting a **permanent denial-of-service lockout** against institutional administrators `[read]`.

### 5.g. Refresh Token Reuse: Desktop In-Flight Race Analysis
- **Concurrency Coalescing**:
  - `src/api/client.ts#L202` coalesces parallel renderer 401s into `this.refreshPromise`.
  - `TokenManager.rotateTokens` coalesces parallel main-process calls into `this._inFlightRotatePromise`.
- **Trace of Desktop Paths**:
  1. *Retry on Network Timeout*: If the desktop dispatches `/auth/refresh` and the server rotates the token, but the HTTP response drops in transit: `TokenManager` catches network error, invokes `clearTokens()`, and kills the session immediately. No retry is attempted `[read]`.
  2. *Two Windows / Workers*: If two Electron processes invoke `rotateTokens` independently, Request 1 rotates the session. Request 2 arrives inside the 15-second grace window. Backend returns `{ accessToken }`. Desktop `TokenManager` expects `refreshToken`, throws `Backend refresh response did not contain both accessToken and refreshToken`, and purges all tokens `[read]`.
  3. *Offline to Online Reconnect*: Queued requests wake up; coalesced under `refreshPromise`. If offline lease exceeded 7 days, backend revokes session and client logs out.
  4. *Step-Up*: Step-up issues an access token; it does not touch the refresh token family `[read]`.

### 5.h. Uncommitted Backend Diff Analysis
- **File 1**: `src/common/guards/device-auth.guard.ts`
  - *What it does*: Re-introduces legacy `x-device-credential` header matching against `device.publicKey` or its hash ("Legacy Credential Compatibility Mode").
  - *Decision Contradicted*: **Locked Decision L3** and **Work Package WP4**. Bypasses asymmetric ECDSA P-256 signatures with a static shared secret, enabling request forgery and replay attacks `[read]`.
- **File 2**: `src/modules/devices/device-lifecycle.service.ts`
  - *What it does*: In `autoSuspendScannerMismatch`, sets `status = DeviceStatus.SUSPENDED`, records `DEVICE_SUSPEND`, and throws `ForbiddenException('Device suspended due to scanner serial mismatch')` during token issuance and heartbeat.
  - *Decisions Contradicted*: **Proposal N1** and **Proposal N3** ("Fingerprint scanners are peripherals, not independent BCAMS identities... peripheral scanner changes are informational telemetry, not a reason to auto-suspend the device") `[read]`.

### 5.i. Idle Lock & Offline PIN Recovery
- **Idle Lock Experience**: After 15 minutes of inactivity, `<IdleLockModal />` locks the screen. The user must re-enter their account password.
- **Forgotten Offline Password**: If offline and password is forgotten, self-service recovery is impossible because reset links require server connectivity. The user must reconnect to the campus network.
- **Forgotten Kiosk Admin PIN**: If the physical gate operator forgets the Admin PIN, `device-manager.js#L588` provides an emergency fallback to `process.env.BCAMS_ADMIN_PIN || '998877'` `[read]`.

### 5.j. Token Lifetimes & Expiration Alignment
| Parameter | Backend Value | Desktop Assumption | Parity Assessment |
| :--- | :--- | :--- | :--- |
| **Access Token Expiry** | 15 minutes (900s) | Reactive on 401 status | Aligned |
| **Refresh Token Expiry** | 7 days | Persistent safeStorage wrapper | Aligned |
| **Refresh Grace Window** | 15 seconds | Incompatible (fails on grace response) | **Broken in desktop `TokenManager`** |
| **Idle Lock Timeout** | N/A (Client control) | 15 minutes (matches access token) | Aligned |
| **Step-Up Window** | 5 minutes (300s) | 5 minutes (checked in verifier) | Aligned in schema; broken in UI modal |
| **Offline Lease Duration** | 7 days | 7 days (`offline_leases` table) | Aligned |
| **Activation Code Expiry**| 72 hours | Server-enforced | Aligned |
| **Invitation Token Expiry**| 48 hours | Server-enforced | Aligned |
| **Password Reset Expiry** | 30 minutes | Server-enforced | Aligned |

---

## 6. Decision & Proposal Conflicts

| Identifier | Source Rule / Decision | Code Reality | Conflict Assessment & Resolution |
| :--- | :--- | :--- | :--- |
| **L3 vs WP4 Diff** | Decision L3: Devices are registered identities with ECDSA P-256 keys. | `bcams-be` uncommitted diff re-enables `x-device-credential` legacy shared secrets. | **CONFLICT**: The uncommitted diff weakens security. Must be discarded; L3 asymmetric signing must be preserved. |
| **N1/N3 vs Lifecycle Diff** | Proposal N1/N3: Scanners are peripherals; serial mismatch is telemetry only. | `bcams-be` uncommitted diff sets `SUSPENDED` and throws 403 on scanner mismatch. | **CONFLICT**: Auto-suspension breaks hardware swaps. Must follow N1/N3: log `PERIPHERAL_SCANNER_CHANGED` as informational audit without suspending. |
| **L8 vs StepUpModal** | Decision L8: Step-up re-authentication for critical actions. | Desktop `StepUpModal` checks `res?.success`; backend returns `{ stepUpToken, expiresAt }`. | **DEFECT**: Desktop modal fails on valid backend response. Align desktop modal to verify `res?.stepUpToken`. |
| **L8 vs MFA Confirm** | Decision L8: Super Admin MFA enforcement. | Desktop `MfaEnrollmentModal` checks `res?.success`; backend returns `{ message }`. | **DEFECT**: Desktop modal fails on valid backend response. Align desktop modal to accept 200 OK or update backend. |
| **N5 vs Session Scope** | Proposal N5: Determine single-session scope. | Backend allows unlimited concurrent sessions across all device classes. | **PROPOSAL**: Adopt Option 3 (single-session for Super Admin only) to avoid classroom session drops. |
| **N7 vs Break-Glass** | Proposal N7: Break-glass emergency admin path. | `breakGlassSuperAdmin` refuses to run if any active Super Admin exists in DB. | **GAP**: If sole Super Admin loses MFA + recovery codes, break-glass fails. Add `--force-reset-mfa` CLI command. |

---

## 7. Flow Traces & Blocking Defects

### Flow 1: Login with MFA (Super Admin / Opted-In User)
1. **Request 1**: Renderer `POST /auth/login` with `{ usernameOrEmail, password }`.
2. **Response 1**: Backend returns `200 OK` with `{ mfaRequired: true, user: { id, username, role } }`.
3. **UI Transition**: `LoginPage` sets `mfaPending`, hiding password fields and displaying 6-digit TOTP input.
4. **Request 2**: Renderer `POST /auth/login` with `{ usernameOrEmail, password, totpCode: "123456" }`.
5. **Backend Processing**: `MfaService.verifyTotpCode` verifies time step; atomic DB update advances `lastAcceptedTotpStep` to prevent replay. Session created; RS256 access token + opaque refresh token issued.
6. **Response 2**: Backend returns `200 OK` with `{ accessToken, refreshToken, user }`.
7. **IPC Handshake**: Renderer dispatches `auth:storeTokens(accessToken, refreshToken)`. Main process saves in-memory access token and writes DPAPI/Keychain encrypted refresh token to disk.
8. **Navigation**: User routed to `/`.
- **Verdict**: **`implemented-and-working`** `[read]`.

### Flow 2: Login with Recovery Code
1. Steps 1–3 identical to Flow 1.
2. In `LoginPage`, user clicks "Lost authenticator? Use recovery code". Input switches to `XXXX-XXXX`.
3. **Request 2**: Renderer `POST /auth/login` with `{ usernameOrEmail, password, recoveryCode: "A1B2-C3D4" }`.
4. **Backend Processing**: `MfaService.consumeRecoveryCode` hashes code, matches against `mfaRecoveryCodes`, removes matching code, saves remaining 7 codes, and logs `MFA_RECOVERY_USED`.
5. **Response 2**: Backend returns `200 OK` with tokens.
6. **Verdict**: **`implemented-and-working`** `[read]`.

### Flow 3a: First-Time Account Activation via Email Invitation
1. Deep-link `bcams://activate?token=HEX64` or manual link opens `ActivatePage` Tab 1.
2. User enters new password (min 10 chars) + confirmation.
3. **Request**: `POST /auth/activate-invitation` with `{ token, password }`.
4. **Backend Processing**: Validates token hash, validates password policy (Argon2id), checks Super Admin cap (max 4), sets `status = 'ACTIVE'`, clears invitation token hash, logs `INVITATION_ACTIVATED`.
5. **Response**: `200 OK` with `{ message, accountId, username }`.
6. **Verdict**: **`implemented-and-working`** `[read]`.

### Flow 3b: First-Time Account Activation via 12-Char Activation Code Fallback
1. User navigates to `ActivatePage` Tab 2 ("Activation Code (No Email)").
2. User enters `identifier` (e.g. matric or staff number), 12-char code (`XXXX-XXXX-XXXX`), and new password.
3. **Request**: `POST /auth/activate-code` with `{ identifier, activationCode, password }`.
4. **Backend Processing**: Hashes code, confirms identifier matches `personId`, checks attempts < 5, hashes password with Argon2id, activates account, logs `ACTIVATION_CODE_USED`.
5. **Failure / Burn Path**: If identifier mismatch occurs 5 times, code is cleared from DB (`activationCodeHash = null`, account remains unactivated and unlocked), throwing `Activation code has failed 5 times and has been burned/invalidated`.
6. **Verdict**: **`implemented-and-working`** `[read]`.

### Flow 4: Password Reset
1. User clicks "Forgot password?" on `LoginPage`; inputs email in `ForgotPasswordPage`.
2. **Request 1**: `POST /auth/forgot-password` with `{ email }`.
3. **Backend Processing**: Generates 30m reset token, hashes it, sends email via `MailPort`, logs `PASSWORD_RESET_REQUESTED`.
4. **Response 1**: Generic `200 OK` (anti-enumeration).
5. User clicks email link `bcams://reset-password?token=HEX64`; inputs new password in `ResetPasswordPage`.
6. **Request 2**: `POST /auth/reset-password` with `{ token, newPassword }`.
7. **Backend Processing**: Updates password hash, revokes ALL sessions via `TokenService.logoutAll(accountId)`, dispatches security notification email, logs `PASSWORD_RESET_SUCCESS`.
8. **Verdict**: **`implemented-and-working`** `[read]`.

### Flow 5: Step-Up Re-Authentication (Critical Action)
1. Super Admin clicks "Revoke Device" on `DeviceConsolePage`. `StepUpModal` opens.
2. Operator enters password + TOTP; clicks "Confirm & Proceed".
3. **Request 1**: `POST /auth/step-up` with `{ password, totpCode }`.
4. **Backend Processing**: Verifies credentials, issues access token bearing `stepUpUntil = now + 300`.
5. **Response 1**: Backend returns `200 OK` with `{ stepUpToken, expiresAt }`.
6. **BLOCKING DEFECT A**: `StepUpModal#L41` evaluates `if (res?.success)`. Since `res.success` is `undefined`, modal displays: `"Verification failed. Check your password or authenticator code."` Flow halted.
7. **BLOCKING DEFECT B**: Even if bypassed, `StepUpModal` calls `onSuccess(res.stepUpToken)`. The page (`devices.tsx#L189`) ignores the token and does not store it in `TokenManager`. When `api.revokeDevice` is dispatched, it sends the old token without `stepUpUntil`. Backend `StepUpGuard` throws 403 `STEP_UP_REQUIRED`.
8. **Verdict**: **`BLOCKED BY DESKTOP DEFECTS`** `[read]`.

### Flow 6: Expired Session & Token Rotation Race
1. Workstation is idle; access token expires after 15m.
2. User performs action. Renderer gets 401; dispatches `auth:refreshToken` IPC.
3. Main process `TokenManager.rotateTokens` calls `POST /auth/refresh` with stored refresh token.
4. **Case A (Normal)**: Backend returns `{ accessToken, refreshToken }`. Desktop stores new tokens; original request retried.
5. **Case B (Grace Window Race)**: Two concurrent requests hit 401. Request 1 rotates session. Request 2 hits backend 200ms later. Backend returns `{ accessToken }` (omitting `refreshToken` to prevent family branch).
6. **BLOCKING DEFECT C**: `TokenManager#L154` throws: `"Backend refresh response did not contain both accessToken and refreshToken"`, purges all tokens via `clearTokens()`, emits `auth:sessionExpired`, and forcibly logs the user out.
7. **Verdict**: **`BLOCKED BY DESKTOP DEFECT`** `[read]`.

---

## 8. Test Review

### 8.1 Negative Tests Present in Codebase
- **Backend (`bcams-be`)**:
  - `test/unit/auth-enumeration.spec.ts`: Asserts constant-time dummy Argon2id verification for nonexistent users `[read]`.
  - `test/unit/auth-stepup-lockout.spec.ts`: Asserts 15-minute lockout at 5 failed attempts, progressive delay backoff, and step-up claim expiration after 5 minutes `[read]`.
  - `test/unit/auth-tokens.spec.ts`: Asserts refresh token reuse family revocation outside grace window, single grace window redemption, and rejection of malformed/expired JWTs `[read]`.
  - `test/e2e/auth-rbac.e2e-spec.ts`: Full role-matrix negative testing across 8 personas asserting 403 Forbidden on unprivileged endpoints `[read]`.
- **Desktop (`bcams-desktop`)**:
  - `src/__tests__/auth-no-device-ipc.test.ts`: Asserts unenrolled devices can authenticate and access user channels, but fail closed with `DEVICE_NOT_ACTIVE` on device capability channels `[read]`.
  - `src/__tests__/electron-mode-enforcement.test.ts`: Asserts Workstation rejects gate channels (`kiosk:exit`, `gate:clock`) with `DEVICE_MODE_VIOLATION` `[read]`.

### 8.2 Tests That Mock What They Claim to Verify
- **MSW Auth UI Suite (`src/__tests__/auth-screens-msw.test.tsx`)**:
  - **Fictitious Contract**: MSW handler for `/auth/step-up` returns `{ success: true, stepUpToken: '...' }` ([`msw-handlers.ts#L602`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/mocks/msw-handlers.ts#L602)). Real backend returns `{ stepUpToken, expiresAt }`. The test asserts that `StepUpModal` succeeds, masking the fatal bug in production!
  - **Fictitious MFA Confirm**: MSW handler for `/auth/mfa/confirm` returns `{ success: true, recoveryCodes: [...] }` ([`msw-handlers.ts#L183`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/mocks/msw-handlers.ts#L183)). Real backend returns `{ message }`. The test asserts MFA confirmation succeeds, masking the fatal bug in production!
  - **Fictitious QR Code**: MSW handler for `/auth/mfa/setup` returns `qrCodeDataUrl: 'data:...'` ([`msw-handlers.ts#L169`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/mocks/msw-handlers.ts#L169)). Real backend returns `otpauthUrl`. The test asserts QR code renders, masking the real QR display failure!

---

## 9. Auth Decision Sheet

Authoritative decisions numbered `D-AUTH.1` through `D-AUTH.12` to guide integration and implementation.

### D-AUTH.1: Step-Up Response Schema & Desktop Token Propagation
- **Context**: Backend returns `{ stepUpToken, expiresAt }`. Desktop `StepUpModal` checks `res?.success` and fails. Desktop also fails to persist `stepUpToken` to `TokenManager`.
- **Options**:
  - *Option A*: Change backend `/auth/step-up` to return `{ success: true, stepUpToken, expiresAt }`. Update desktop `StepUpModal` to store `stepUpToken` via `auth:storeTokens` or a dedicated `auth:setAccessToken` IPC method.
  - *Option B*: Update desktop only: check `Boolean(res?.stepUpToken)`, and add `auth:setAccessToken` IPC channel to save the token into `TokenManager`.
- **Recommendation**: **Option A** (Symmetrize response with `success: true` on backend for standard client idiom, and add `auth:setAccessToken` in desktop main process to persist the step-up token).
- **Effort**: Small (S). **Risk**: Low.

### D-AUTH.2: MFA Setup QR Code & Confirmation Contract Parity
- **Context**: Backend returns `otpauthUrl`; desktop expects `qrCodeDataUrl`. Backend returns `{ message }` on confirm; desktop expects `{ success: true }`.
- **Options**:
  - *Option A*: Generate SVG/data-URL QR code on the desktop using a pure JS library (e.g. `qrcode`) from `otpauthUrl`. Symmetrize backend `/auth/mfa/confirm` to return `{ success: true, message: '...' }`.
  - *Option B*: Generate PNG/SVG data-URL on backend inside `MfaService`.
- **Recommendation**: **Option A** (Generating QR client-side from `otpauthUrl` keeps backend lean, standard across mobile/web, and aligns with RFC 6238. Update desktop `confirmMfa` to check status 200 or `res?.success`).
- **Effort**: Small (S). **Risk**: Low.

### D-AUTH.3: TokenManager Refresh Grace Window Compliance
- **Context**: During a concurrent refresh race within the 15-second grace window, backend returns `{ accessToken }` only (no new refresh token) to prevent family branching. Desktop `TokenManager` crashes if `refreshToken` is absent.
- **Options**:
  - *Option A*: Update `TokenManager.rotateTokens` in `electron/auth/token-manager.js`: if `response.accessToken` is present, update in-memory access token. If `response.refreshToken` is also present, rotate on disk; if absent (grace redemption), retain existing encrypted refresh token.
  - *Option B*: Backend issues a duplicated refresh token on grace redemptions.
- **Recommendation**: **Option A** (Preserves backend cryptographic family integrity while preventing desktop session destruction during race conditions).
- **Effort**: Small (S). **Risk**: Low.

### D-AUTH.4: Discard Uncommitted Backend Diff (L3 / WP4 Enforcement)
- **Context**: Working tree diff in `bcams-be` re-enables insecure `x-device-credential` legacy headers and auto-suspends devices on scanner serial changes.
- **Options**:
  - *Option A*: Revert uncommitted diff entirely (`git checkout src/common/guards/device-auth.guard.ts src/modules/devices/device-lifecycle.service.ts`).
  - *Option B*: Keep legacy mode for older devices.
- **Recommendation**: **Option A** (Strictly follow Locked Decision L3 and Proposal N1/N3. Shared-secret device headers violate the threat model; scanner swaps must remain informational telemetry).
- **Effort**: Small (S). **Risk**: Low (Removes regression).

### D-AUTH.5: Global Single-Active-Session Policy
- **Status**: **APPROVED POLICY** (Product Owner Decision, 2026-11-10)
- **Approved Policy**:
  - A user may successfully sign in on another device.
  - A successful new login immediately invalidates the user's previous active session.
  - This applies globally to all user categories (Super Administrator, HOD, Lecturer, Staff, Student), not only Super Admin.
  - The user does not need to sign out from the previous device; there is no device-selection prompt or confirmation step; the experience is seamless.
  - Subsequent authenticated requests from the previous session must be rejected by the server and require a fresh login.
  - Enforcement must happen server-side; clearing tokens locally on the old device is insufficient.
- **Existing Technical Implementation Details**:
  - The backend maintains active user sessions in the `user_sessions` PostgreSQL table via [`TokenService.createSession`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/token.service.ts#L306).
  - Server-side token rejection already exists in [`JwtAuthGuard`](file:///Users/mac/Documents/projects/bcams-be/src/common/guards/jwt-auth.guard.ts#L89-L97): on every incoming authenticated request with a `sessionId` claim, it queries `prisma.userSession.findUnique({ where: { id: payload.sessionId } })` and throws `401 Unauthorized ('User session has been revoked')` if `userSession.isRevoked` is true.
  - The desktop client handles 401 responses in [`RealApiClient`](file:///Users/mac/Documents/projects/bcams-desktop/src/api/client.ts#L224-L243) by attempting a token refresh via `auth.refreshToken()`. When the session is revoked on the server, rotation fails, the Electron main process invokes `clearTokens()`, emits `auth:on-session-expired`, and the renderer redirects to `/login`.
- **Implementation Gaps**:
  - **Backend Login Invalidation Missing**: In [`AuthService.login`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L757-L761), a new session is created via `createSession` without invalidating existing active sessions for `account.id`. The backend currently permits multiple concurrent active sessions across devices for all roles.
  - **Remediation Required**: Before `createSession` in `AuthService.login`, execute `prisma.userSession.updateMany({ where: { accountId: account.id, isRevoked: false }, data: { isRevoked: true } })`.
- **Open Questions**: None. Policy is unambiguous.

### D-AUTH.6: Super Admin Lockout DoS Protection & Emergency Unlock CLI
- **Status**: **APPROVED POLICY** (Product Owner Decision, 2026-11-10)
- **Approved Policy**:
  - **Ordinary Accounts**: Retain the existing policy of five failed password attempts followed by a 15-minute global account lockout.
  - **Super Admin Accounts**: Do not use a global account-wide lockout that allows a remote attacker to repeatedly lock out the administrator. Use progressive IP-based login delays instead.
  - **Recovery Tooling**: Provide an emergency server-side CLI command:
    `npm run auth:unlock-account -- --username=...`
    The command must be restricted to authorized server operators (executed directly on server console) and all recovery actions must produce auditable security records.
- **Existing Technical Implementation Details**:
  - Backend [`AuthService.login`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L650-L675) enforces a 5-failure threshold and sets `lockedUntil = now + 15m`.
  - Backend has progressive delay helper functions ([`getRateLimitKey`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L864), [`checkRateLimit`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L868), [`recordFailedAttempt`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L877)) keyed by `${ip || 'unknown'}:${username.toLowerCase()}`, imposing delays of $2^{\text{attempts}-3}$ seconds (up to 30s) starting at 3 failed attempts.
- **Implementation Gaps**:
  - **Super Admin Not Excluded from Account Lockout**: [`AuthService.login`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L652) indiscriminately sets `lockedUntil` on all accounts. An external attacker can lock out the Super Admin account institution-wide by submitting 5 incorrect passwords.
  - **Missing Unlock CLI**: The script `src/cli/unlock-account.ts` and npm package script `auth:unlock-account` do not exist in `bcams-be`.
  - **Missing Unlock Audit Action**: The audit trail lacks a dedicated `AUTH_ACCOUNT_UNLOCKED` or `SUPER_ADMIN_ACCOUNT_UNLOCKED` action for tracking manual unlocks.
- **Open Questions / Clarifications for Product Owner**:
  - *IP Determination Under Reverse Proxy*: When `bcams-be` runs behind an institutional reverse proxy (e.g. Nginx), `req.ip` reflects the proxy IP unless `trust proxy` is enabled. If disabled or spoofable, progressive IP delay could throttle all campus users or be circumvented by rotating `X-Forwarded-For` headers. Express `trust proxy` configuration must be confirmed for production deployment.
  - *Delay Progression Schedule*: The current backend implementation caps progressive delay at 30 seconds after 8 attempts ($2^5$). Is this schedule acceptable, or should higher delays (e.g. 60s, 300s) be enforced for Super Admin login failures?

### D-AUTH.7: Dedicated Super Admin MFA Reset CLI
- **Status**: **APPROVED POLICY** (Product Owner Decision, 2026-11-10)
- **Approved Policy**:
  - Provide a dedicated emergency server-side CLI command:
    `npm run auth:reset-mfa -- --username=... --reason="..."`
  - Reset MFA for the specified Super Admin without deleting or recreating the account.
  - Require authorized server-console access.
  - Require a mandatory, auditable reason for the recovery action (minimum 10 characters).
  - Record an auditable recovery event in the transactional audit log.
  - Require the administrator to complete full MFA enrollment again upon next login.
- **Existing Technical Implementation Details**:
  - The existing break-glass script ([`src/cli/break-glass-admin.ts`](file:///Users/mac/Documents/projects/bcams-be/src/cli/break-glass-admin.ts)) requires a `--reason` flag, but [`AuthService.breakGlassSuperAdmin`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.service.ts#L994-L998) strictly refuses to execute if any active Super Admin exists in the database. Consequently, if a solitary Super Admin loses their authenticator device and recovery codes, the system enters an unrecoverable state.
- **Implementation Gaps**:
  - **Missing CLI Script**: `src/cli/reset-mfa.ts` and the `auth:reset-mfa` npm script do not exist in `bcams-be`.
  - **Missing Reset Service Method**: `AuthService` lacks a `resetMfaForUser(username, reason)` method that atomically clears `mfaSecret = null`, `mfaEnabled = false`, `mfaRecoveryCodes = []`, `lastAcceptedTotpStep = null`, revokes existing active sessions (`userSession.updateMany({ where: { accountId }, data: { isRevoked: true } })`), and records `AuditAction.AUTH_MFA_RESET`.
- **Open Questions**: None. Policy is unambiguous.

### D-AUTH.8: Sliding Step-Up Expiry with Absolute Cap
- **Status**: **APPROVED POLICY** (Product Owner Decision, 2026-11-10)
- **Approved Policy**:
  - Initial step-up authentication grants a 5-minute elevation window.
  - Each successful authorized action extends the step-up authentication window by 5 minutes.
  - The extension must never exceed 30 minutes from the original step-up authentication (absolute cap).
  - Once the 30-minute absolute cap is reached, fresh step-up authentication is mandatory.
  - Enforcement must occur server-side; failed, denied, or unauthorized actions must not extend the window.
- **Existing Technical Implementation Details**:
  - Initial step-up is performed via [`POST /auth/step-up`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts#L156). Backend issues an access token with claim `stepUpUntil = now + 300` (5 minutes).
  - Server-side enforcement occurs in [`StepUpGuard`](file:///Users/mac/Documents/projects/bcams-be/src/common/guards/step-up.guard.ts#L36-L42): checks `now >= user.stepUpUntil` and throws 403 `STEP_UP_EXPIRED`.
- **Implementation Gaps**:
  - **No Sliding Extension**: [`StepUpGuard`](file:///Users/mac/Documents/projects/bcams-be/src/common/guards/step-up.guard.ts) only inspects `user.stepUpUntil`. It never modifies or extends the window.
  - **No Absolute Cap Tracking**: Because JWTs are stateless and immutable, the token only carries `stepUpUntil`. It does not carry `stepUpOriginalAt` or `stepUpCapUntil`.
  - **Stateless Token Limitation**: Because access tokens are Bearer JWTs, extending the step-up window requires either returning a renewed access token in an HTTP response header (e.g. `X-Bcams-Renewed-Token`) on every critical action, or managing step-up state server-side in the `user_sessions` database record (`step_up_until`, `step_up_original_at`).
- **Open Questions / Clarifications for Product Owner**:
  - *Architectural Mechanism for Token Renewal*: Does the product owner prefer (A) session-backed database tracking for step-up elevation where `StepUpGuard` queries `user_sessions.step_up_until`, or (B) returning a refreshed JWT in a response header that the desktop client interceptor must capture and persist via `auth:setAccessToken`? (Option A is recommended as it avoids race conditions across rapid asynchronous requests).

### D-AUTH.9: Symmetrize MSW Test Handlers to Match Real Backend Contracts
- **Context**: MSW test handlers mock fictitious contracts, masking desktop bugs in CI.
- **Options**:
  - *Option A*: Update `src/__tests__/mocks/msw-handlers.ts` to strictly mirror real NestJS backend responses (including `otpauthUrl`, omitting `success` where absent, and mimicking grace window behavior).
  - *Option B*: Keep MSW as-is and rely on E2E tests.
- **Recommendation**: **Option A** (Zero-tolerance for false-green mock suites; tests must enforce the actual backend contract).
- **Status**: Implemented in Chunk `I1a` on `desktop/integration`.
- **Effort**: Small (S). **Risk**: Low.

### D-AUTH.10: Public Device Status Method Standardization (GET)
- **Context**: Clarify HTTP verb for `/devices/status/:deviceId`.
- **Options**:
  - *Option A*: Standardize on `GET /devices/status/:deviceId` across all client and backend documentation.
  - *Option B*: Change to `POST /devices/status`.
- **Recommendation**: **Option A** (Status lookup is an idempotent, read-only query. Both `device-manager.js` and `device.controller.ts` already implement `GET`. No changes needed).
- **Status**: Verified aligned across client and backend.
- **Effort**: None. **Risk**: None.

### D-AUTH.11: Password-Only Idle Desktop Unlock
- **Status**: **APPROVED POLICY** (Product Owner Decision, 2026-11-10)
- **Approved Policy**:
  - The desktop client enters idle lock after 15 minutes of inactivity.
  - Unlocking an existing workstation session requires the user's password only.
  - TOTP and recovery codes are not required for idle unlock.
  - Full primary login must still require MFA where the account has MFA enabled.
  - Idle unlock is re-authentication of the existing workstation session, not a fresh primary login.
- **Existing Technical Implementation Details**:
  - Desktop [`IdleLockModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/idle-lock-modal.tsx#L15-L44) monitors activity events and triggers after 15 minutes of inactivity (`IDLE_TIMEOUT_MS = 15 * 60 * 1000`).
  - When locked, [`setIdleLocked(true)`](file:///Users/mac/Documents/projects/bcams-desktop/src/stores/auth-store.ts#L149-L155) calls `window.bcamsDesktop.auth.clearTokens()`, wiping both in-memory access token and disk refresh token in Electron `TokenManager`.
  - When the user submits the password, [`auth-store.ts#unlock`](file:///Users/mac/Documents/projects/bcams-desktop/src/stores/auth-store.ts#L133-L147) calls `api.login({ usernameOrEmail: user.username || user.email, password })`.
- **Implementation Gaps**:
  - **Fatal Flow Flaw on MFA Accounts**: Because `auth-store.ts#unlock` calls primary `POST /auth/login`, for any account with MFA enabled (mandatory for Super Admin per L8), the backend returns `{ mfaRequired: true }` without tokens. Because `login` does not throw an error, `unlock` sets `isLocked = false` and returns `true`. However, because `clearTokens()` previously wiped all credentials and `login` returned no tokens, the workstation is left with **zero access tokens and zero refresh tokens**. The subsequent user action immediately fails with 401 Unauthorized and forces a hard redirect to `/login`.
  - **Session Re-Authentication Contract Missing**: There is no dedicated endpoint or contract for re-authenticating an existing session with password only. Primary login cannot be used for idle unlock without either bypassing MFA or demanding TOTP.
  - **Token Wipe Contradiction**: Wiping refresh tokens on idle lock contradicts the definition of idle unlock as "re-authentication of the existing workstation session". The refresh token must remain encrypted in `safeStorage` during idle lock.
- **Open Questions / Clarifications for Product Owner**:
  - *Re-Authentication Mechanism*: Should session re-authentication be performed via (A) a dedicated backend endpoint `POST /auth/session-unlock` that accepts `{ password }` and validates against the caller's active session, returning a renewed access token without demanding MFA, or (B) local credential verification via `db:verifyOfflineCredentials` using the encrypted SQLite Argon2id hash stored under the active offline lease? (Option A with Option B fallback when offline is recommended).

### D-AUTH.12: Offline Login Lease Expiry Warning UX
- **Status**: **APPROVED POLICY** (Product Owner Decision, 2026-11-10)
- **Approved Policy**:
  - The offline login lease duration remains seven days (Decision O2).
  - When fewer than 24 hours remain on the active lease, the desktop client must display a warning banner prompting the user to reconnect to campus Wi-Fi.
  - The warning banner does not extend, renew, or alter the lease.
  - Expiry remains a hard boundary: once expired, offline login fails closed with existing expiry behaviour.
  - The user must reconnect to the campus network and revalidate before continuing.
- **Existing Technical Implementation Details**:
  - Backend issues 7-day offline leases on device registration and sync check-in ([`SyncService.issueCheckInLeaseAndSnapshot`](file:///Users/mac/Documents/projects/bcams-be/src/modules/sync/sync.service.ts#L1584), `OFFLINE_LEASE_DAYS = 7`).
  - Desktop main process enforces a hard block during offline credential verification in [`db:verifyOfflineCredentials`](file:///Users/mac/Documents/projects/bcams-desktop/electron/main.js#L671-L685): queries `offline_leases`, checks `remainingMs = expiresAt - now`, and returns `{ success: false, leaseExpired: true, error: 'Offline lease has expired...' }` when `remainingMs <= 0`.
  - Gate Terminal UI ([`src/pages/gate/index.tsx#L240`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/gate/index.tsx#L240)) displays a banner when the lease has already expired.
- **Implementation Gaps**:
  - **Pre-Expiry Warning (< 24h) Missing**: There is no check or warning banner in the desktop authentication flow or workstation dashboard when the lease has $< 24\text{ hours}$ remaining. The login screen ([`src/pages/auth/login.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/auth/login.tsx)) and workstation shell contain zero lease-remaining checks.
- **Open Questions**: None. Policy is unambiguous.

---

## 10. Summary of Required Implementation Tasks (Chunk Scope for R1 Follow-Up)

1. **Desktop Client Contract Fixes**:
   - Fix `StepUpModal` to check `res?.stepUpToken` and persist token via main process `auth:setAccessToken`.
   - Fix `MfaEnrollmentModal` to handle `otpauthUrl` (render QR locally) and check status 200 on confirmation.
   - Fix `TokenManager.rotateTokens` to accept single `accessToken` on grace-window responses.
2. **Backend Uncommitted Diff Reversion**:
   - Discard uncommitted diff in `bcams-be` to restore pure L3 asymmetric request signing and N1/N3 scanner peripheral telemetry.
3. **Emergency CLI Tooling**:
   - Author `scripts/reset-mfa.ts` in `bcams-be` for server operators.
4. **MSW Test Suite Realignment**:
   - Align all MSW mock handlers to bite-for-byte reflect real backend responses.

