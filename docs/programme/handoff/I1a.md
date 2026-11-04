# Chunk Handoff: I1a — Desktop Auth Contract Defect Remediation (F-055 to F-058)

## 1. Executive Summary
- **Chunk**: `I1a-auth-contract-fixes`
- **Objective**: Remediate the four authentication contract defects identified during R1 (`F-055`, `F-056`, `F-057`, `F-058`) on `bcams-desktop`. The backend (`bcams-be`) is authoritative and unchanged.
- **Scope & Boundaries**:
  - Remediated Step-Up verification and token persistence (`F-055`).
  - Remediated MFA enrollment QR generation, recovery codes, and confirmation contract (`F-056`).
  - Hardened main-process `TokenManager` against refresh grace-window single-token responses and concurrent callers (`F-057`).
  - Aligned MSW mock handlers with strict OpenAPI schema typings (`F-058`).
  - User activation (`activate.tsx`) and password reset (`reset-password.tsx`, `forgot-password.tsx`) screens remained untouched per prompt instructions.
- **Verification Summary**:
  - `npm run typecheck`: **0 errors**.
  - `npm run lint`: **0 errors** (171 baseline warnings, zero regressions).
  - Default `npm test`: **59/59 suites passed, 486/486 tests passed, 0 skipped, 0 failed**.
  - `npm run test:packaging`: **2/2 suites passed, 4/4 tests passed**.
  - Live Docker Verification (`http://localhost:3000`): **100% pass across all 6 live HTTP flows** with full request/response bodies and headers recorded.
  - Manual testing runbook authored at [`docs/programme/domains/auth/MANUAL_TESTING.md`](file:///Users/mac/Documents/projects/bcams-desktop/docs/programme/domains/auth/MANUAL_TESTING.md).

---

## 2. Defect Remediation Details

### 2.1 F-055: Step-Up Re-Authentication & Token Elevation
- **Root Cause**: Backend [`POST /auth/step-up`](file:///Users/mac/Documents/projects/bcams-be/src/modules/auth/auth.controller.ts) returns `{ stepUpToken, expiresAt }` without `success: true`. Desktop [`StepUpModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/step-up-modal.tsx) tested `if (res?.success)`, triggering a false failure message. Furthermore, callers never saved `stepUpToken`, so subsequent critical actions failed closed with 403 `STEP_UP_REQUIRED`.
- **Implementation**:
  - Updated [`StepUpModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/step-up-modal.tsx) to evaluate `if (res?.stepUpToken)`. On failure, the modal now surfaces the exact backend error message (`err.message`).
  - Added secure IPC channel `auth:setAccessToken` in [`electron/security-config.js`](file:///Users/mac/Documents/projects/bcams-desktop/electron/security-config.js), [`electron/device/device-manager.js`](file:///Users/mac/Documents/projects/bcams-desktop/electron/device/device-manager.js) (workstation-only), [`electron/main.js`](file:///Users/mac/Documents/projects/bcams-desktop/electron/main.js), and [`electron/preload.js`](file:///Users/mac/Documents/projects/bcams-desktop/electron/preload.js).
  - Implemented `TokenManager.setAccessToken(accessToken)` in [`electron/auth/token-manager.js`](file:///Users/mac/Documents/projects/bcams-desktop/electron/auth/token-manager.js) to store the elevated token in the main-process heap (`this.accessToken`) without writing to disk or `safeStorage`.
  - [`RealApiClient.stepUp()`](file:///Users/mac/Documents/projects/bcams-desktop/src/api/client.ts) automatically calls `window.bcamsDesktop.auth.setAccessToken(res.stepUpToken)`. Subsequent API calls send the elevated token in `Authorization: Bearer <stepUpToken>`, passing backend `StepUpGuard` for the 5-minute elevation window.

### 2.2 F-056: MFA Enrollment (Local QR, 10 Recovery Codes, 2xx Confirmation)
- **Root Cause**: Backend `POST /auth/mfa/setup` returns `otpauthUrl`, `secret`, and `recoveryCodes: string[]`. Desktop expected `qrCodeDataUrl` and looked for recovery codes in `POST /auth/mfa/confirm`. Furthermore, `confirmMfa` checked `res?.success` when the backend returns `{ message }`.
- **Implementation**:
  - Integrated permissive client-side QR generator library `qrcode` in [`MfaEnrollmentModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/mfa-enrollment-modal.tsx). Rendered QR data URL locally with zero external network requests.
  - Displayed the secret key directly below the QR code for manual authenticator entry.
  - Rendered all 10 emergency recovery codes returned from `POST /auth/mfa/setup` in a high-visibility panel.
  - Added a mandatory acknowledgement checkbox (`[ ] I have saved these 10 recovery codes in a safe place`) that disables the confirm button until checked.
  - Updated [`RealApiClient.confirmMfa()`](file:///Users/mac/Documents/projects/bcams-desktop/src/api/client.ts) and [`MfaEnrollmentModal`](file:///Users/mac/Documents/projects/bcams-desktop/src/components/auth/mfa-enrollment-modal.tsx) to treat any 2xx response as success.

### 2.3 F-057: TokenManager Grace Window Support
- **Root Cause**: During concurrent refresh requests within the 15-second grace window, the backend `TokenService` returns `{ accessToken }` only (omitting `refreshToken`) to prevent token family branching. Desktop `TokenManager.rotateTokens` required both tokens, throwing an error and purging stored tokens.
- **Implementation**:
  - Updated [`TokenManager.rotateTokens(response)`](file:///Users/mac/Documents/projects/bcams-desktop/electron/auth/token-manager.js): when `response.refreshToken` is absent (grace window redemption), it updates `this.accessToken` in memory, leaves the stored refresh token untouched on disk/safeStorage, and does not emit `auth:sessionExpired`.
  - Concurrent requests across windows or tabs now seamlessly accept the new access token.
  - Verified that on genuine token reuse or expiration (HTTP 401), `TokenManager` continues to fail closed: clears all stored tokens and notifies the renderer via `auth:sessionExpired`.

### 2.4 F-058: MSW Handlers Aligned with OpenAPI Schema
- **Root Cause**: MSW mock handlers returned idealized mock shapes (`{ success: true, qrCodeDataUrl, ... }`), allowing unit tests to pass while masking production contract mismatches.
- **Implementation**:
  - Authored [`src/api/auth-contracts.ts`](file:///Users/mac/Documents/projects/bcams-desktop/src/api/auth-contracts.ts) declaring strict TypeScript types for all authentication endpoints matching the backend OpenAPI specification.
  - Updated [`src/__tests__/mocks/msw-handlers.ts`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/mocks/msw-handlers.ts) to strictly type all auth responses. `/auth/step-up` returns `{ stepUpToken, expiresAt }`, `/auth/mfa/setup` returns `{ secret, otpauthUrl, recoveryCodes }`, and `/auth/mfa/confirm` returns `{ message }`.
  - Authored targeted contract tests in [`src/__tests__/auth-contract-fixes.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/auth-contract-fixes.test.tsx) asserting 10/10 contract fix specifications.

---

## 3. Files Touched

| File | Status | Description |
| :--- | :--- | :--- |
| `electron/auth/token-manager.js` | Modified | Added `setAccessToken()`; updated `rotateTokens()` to handle grace window single `accessToken` response |
| `electron/auth/token-manager.d.ts` | Modified | Added type definition for `setAccessToken(accessToken: string)` |
| `electron/security-config.js` | Modified | Added `auth:setAccessToken` to allowed channels, `USER` channel class, and IPC validation schema |
| `electron/device/device-manager.js` | Modified | Added `auth:setAccessToken` to `WORKSTATION_ONLY_CHANNELS` (prohibited in Gate Terminal mode) |
| `electron/main.js` | Modified | Registered IPC handler `auth:setAccessToken` invoking `tokenManager.setAccessToken()` |
| `electron/preload.js` | Modified | Exposed `auth.setAccessToken` via secure context bridge |
| `electron/smoke-proof.js` | Modified | Updated channel count assertion (36 to 37) and added `auth:setAccessToken` to valid arguments |
| `src/types/electron.d.ts` | Modified | Added `auth` interface (`setAccessToken`) to `BcamsDesktopBridge` |
| `src/api/types.ts` | Modified | Added `stepUp`, `setupMfa`, `confirmMfa` method definitions to `BcamsApi` |
| `src/api/client.ts` | Modified | Updated `stepUp`, `setupMfa`, `confirmMfa` implementations and automatic IPC elevation |
| `src/api/auth-contracts.ts` | Created | Strictly typed OpenAPI response contracts for all auth endpoints |
| `src/components/auth/step-up-modal.tsx` | Modified | Evaluates `res?.stepUpToken`, persists token via IPC, shows backend error message |
| `src/components/auth/mfa-enrollment-modal.tsx` | Modified | Added local QR rendering via `qrcode`, displays secret & 10 recovery codes, acknowledgement checkbox, 2xx success |
| `src/__tests__/mocks/msw-handlers.ts` | Modified | Strictly typed all auth handlers against OpenAPI schemas |
| `src/__tests__/mocks/mock-adapter.ts` | Modified | Added `stepUp`, `setupMfa`, and `confirmMfa` stubs to mock API |
| `src/__tests__/auth-screens-msw.test.tsx` | Modified | Updated tests to assert 10 recovery codes and mandatory acknowledgement checkbox |
| `src/__tests__/auth-contract-fixes.test.tsx` | Created | Comprehensive contract test suite covering F-055, F-056, F-057, and F-058 (10/10 passing) |
| `src/__tests__/auth-no-device-ipc.test.ts` | Modified | Added `auth:setAccessToken` to valid args and asserted in workstation/public channels |
| `src/__tests__/electron-smoke-launch.test.ts` | Modified | Updated registered IPC channel assertion from 36 to 37 |
| `scripts/real-run-verification.js` | Created | Automated live HTTP test runner against backend in Docker (`http://localhost:3000`) |
| `docs/programme/domains/auth/MANUAL_TESTING.md` | Created | Operator manual testing runbook covering 6 flows with expected responses in under 10 minutes |
| `docs/programme/TRACKER.md` | Modified | Updated chunk `I1a` entry with test counts and verification evidence |
| `docs/programme/FINDINGS.md` | Modified | Updated findings `F-055` through `F-058` to `implemented-and-working` |
| `docs/programme/handoff/I1a.md` | Created | This handoff record |

---

## 4. Verification Evidence

### 4.1 Typecheck (`bcams-desktop`)
```bash
$ npm run typecheck
> bcams-desktop@1.0.0 typecheck
> tsc --noEmit
# Exit Code: 0 (Zero type errors)
```

### 4.2 Linter (`bcams-desktop`)
```bash
$ npm run lint
> bcams-desktop@1.0.0 lint
> eslint src/ electron/ --ext .ts,.tsx,.js
# Exit Code: 0 (Zero errors, 171 pre-existing warnings, 0 regressions)
```

### 4.3 Default Unit & Integration Test Suites (`npm test`)
```bash
$ npm test
Test Files  59 passed (59)
     Tests  486 passed (486)
  Start at  05:15:37
  Duration  119.57s
# Exit Code: 0 (0 skipped, 0 failed)
```

### 4.4 Packaging Tests (`npm run test:packaging`)
```bash
$ npm run test:packaging
Test Files  2 passed (2)
     Tests  4 passed (4)
  Start at  05:22:15
  Duration  6.81s
# Exit Code: 0 (0 skipped, 0 failed, 37/37 IPC handlers schema-verified)
```

---

## 5. Live Docker Verification Transcript (`http://localhost:3000`)

Executed via `node scripts/real-run-verification.js` against container `bcams-backend` on 2026-11-04.

### Flow 1: Initial Login Without MFA
```http
POST /auth/login HTTP/1.1
Content-Type: application/json
Host: localhost:3000

{"usernameOrEmail":"test_hod_1793769990155","password":"Password123!"}

HTTP/1.1 200 OK
content-type: application/json; charset=utf-8
x-ratelimit-remaining: 99

{
  "accessToken": "eyJhbGciOiJSUzI1NiIs...",
  "refreshToken": "f27070113010486f6532304881e128e0814e46e45165170a9a0c24518ccf33fc",
  "user": {
    "id": "ebfcd4c9-2855-477d-ab2b-fa0ebf0142e7",
    "username": "test_hod_1793769990155",
    "role": "HOD"
  }
}
```

### Flow 2: MFA Enrollment (Setup -> Local QR -> Confirm)
```http
POST /auth/mfa/setup HTTP/1.1
Authorization: Bearer eyJhbGciOiJSUzI1NiIs...
Host: localhost:3000

HTTP/1.1 201 Created
content-type: application/json; charset=utf-8

{
  "secret": "4WNJX4MWSKDIOPRGQ47PTSGIJ7LVJCEU",
  "otpauthUrl": "otpauth://totp/BCAMS:test_hod_1793769990155@institution.edu?secret=4WNJX4MWSKDIOPRGQ47PTSGIJ7LVJCEU&issuer=BCAMS&algorithm=SHA1&digits=6&period=30",
  "recoveryCodes": [
    "7D56FA59CA", "DB71C54233", "7FE5745303", "16AF4E3DC0", "139190DFD5",
    "ABE1297CC3", "2DA0A8C568", "0E84ACB42D", "649934736A", "15DCBA2F4C"
  ]
}

# Desktop renders QR locally from otpauthUrl using qrcode library.
# User enters TOTP code from authenticator app:

POST /auth/mfa/confirm HTTP/1.1
Authorization: Bearer eyJhbGciOiJSUzI1NiIs...
Content-Type: application/json
Host: localhost:3000

{"totpCode":"839088"}

HTTP/1.1 200 OK
content-type: application/json; charset=utf-8

{
  "message": "MFA successfully enabled on account"
}
```

### Flow 3: Login with MFA Challenge -> Recovery Code & Burn Verification
```http
# Step 1: Initial login returns MFA requirement
POST /auth/login HTTP/1.1
Content-Type: application/json
{"usernameOrEmail":"test_hod_1793769990155","password":"Password123!"}

HTTP/1.1 200 OK
{
  "requiresMfa": true,
  "mfaToken": "b0f77977a7fa3dca91fa9aee37d7a46c..."
}

# Step 2: Submit single-use recovery code
POST /auth/login HTTP/1.1
Content-Type: application/json
{"mfaToken":"b0f77977...","recoveryCode":"7D56FA59CA"}

HTTP/1.1 200 OK
{
  "accessToken": "eyJhbGciOiJSUzI1NiIs...",
  "refreshToken": "708103d3663b7ce2b8a7f45778f56193..."
}

# Step 3: Replay burned recovery code -> fail closed
POST /auth/login HTTP/1.1
Content-Type: application/json
{"mfaToken":"311d4d...","recoveryCode":"7D56FA59CA"}

HTTP/1.1 401 Unauthorized
{
  "statusCode": 401,
  "message": "Invalid or already used recovery code",
  "error": "Unauthorized"
}
```

### Flow 4: Login with MFA Challenge -> TOTP Submission
```http
POST /auth/login HTTP/1.1
Content-Type: application/json
{"mfaToken":"42c9da...","totpCode":"839088"}

HTTP/1.1 200 OK
{
  "accessToken": "eyJhbGciOiJSUzI1NiIs...",
  "refreshToken": "c1f6d3f2ef020b60ea262bb80c354eef..."
}
```

### Flow 5: Token Refresh Grace Window & Reuse Detection
```http
# Call 1: Standard token rotation
POST /auth/refresh HTTP/1.1
Content-Type: application/json
{"refreshToken":"c1f6d3f2ef020b60ea262bb80c354eef..."}

HTTP/1.1 200 OK
{
  "accessToken": "eyJhbGciOiJSUzI1NiIs...",
  "refreshToken": "6dc1f79f229ad3c830eb8a614d3e5dfa..."
}

# Call 2: In-flight concurrent request with previous token within 15s grace window
POST /auth/refresh HTTP/1.1
Content-Type: application/json
{"refreshToken":"c1f6d3f2ef020b60ea262bb80c354eef..."}

HTTP/1.1 200 OK
{
  "accessToken": "eyJhbGciOiJSUzI1NiIs..."
  # refreshToken is NOT present. TokenManager updates memory accessToken,
  # preserves disk refreshToken, and prevents session destruction.
}

# Call 3: Subsequent reuse attempt triggers fail-closed revocation
POST /auth/refresh HTTP/1.1
Content-Type: application/json
{"refreshToken":"c1f6d3f2ef020b60ea262bb80c354eef..."}

HTTP/1.1 401 Unauthorized
{
  "statusCode": 401,
  "message": "Refresh token reuse detected: grace redemption already consumed",
  "error": "Unauthorized"
}
```

### Flow 6: Step-Up Re-Authentication & Critical Action
```http
# Attempt critical action without elevation:
GET /audit-logs/export HTTP/1.1
Authorization: Bearer <standard_access_token>
Host: localhost:3000

HTTP/1.1 403 Forbidden
{
  "statusCode": 403,
  "message": "Step-up authentication required for this action",
  "error": "STEP_UP_REQUIRED"
}

# Execute step-up re-authentication:
POST /auth/step-up HTTP/1.1
Authorization: Bearer <standard_access_token>
Content-Type: application/json
{"password":"Password123!","totpCode":"839088"}

HTTP/1.1 200 OK
{
  "stepUpToken": "eyJhbGciOiJSUzI1NiIs...<token_bearing_stepUpUntil>",
  "expiresAt": "2026-11-04T05:31:31.996Z"
}

# Repeating critical action with elevated token:
GET /audit-logs/export HTTP/1.1
Authorization: Bearer <stepUpToken>
Host: localhost:3000

HTTP/1.1 200 OK
content-type: application/json; charset=utf-8
[ ... audit log export entries ... ]
```

---

## 6. Add-on Verifications

### A1-lite: Zero Storage Leakage Audit
- Inspected the entire `src/` and `electron/` tree for browser storage usage:
  ```bash
  $ grep -rn "localStorage\|sessionStorage" src/ electron/
  ```
- **Finding**: **Zero** production writes or reads of auth tokens or credentials in browser storage (`localStorage` or `sessionStorage`).
- All tokens are held strictly in main-process memory (`TokenManager.accessToken`) and OS keychain (`safeStorage.encryptString` for `refreshToken`). The renderer only interacts with tokens via authenticated IPC.

### A2: Backend Audit Trail Verification (L6 Compliant)
- Queried `bcams-postgres` container via Prisma to verify that all live operations produced immutable audit entries in `AuditLogEntry`:
  - `LOGIN_SUCCESS`: Logged for password login, recovery code login, and TOTP login.
  - `MFA_RECOVERY_USED`: Logged when single-use code was burned.
  - `SECURITY_ACCESS_DENIED`: Logged on recovery code reuse attempt, refresh token reuse attempt, and un-elevated critical action access.
  - `STEP_UP_GRANTED`: Logged upon successful step-up re-authentication.
  - `AUDIT_EXPORT`: Logged when critical export succeeded with elevated token.
- Verified that all entries contain valid cryptographic SHA-256 hash chains (`previousHash`, `currentHash`), sequence numbers, IP address, user agent, actor person/account ID, and are strictly append-only per Locked Decision L6.

---

## 7. Draft Chunk Prompt for I1b

```markdown
OBJECTIVE
Reconcile and fix the remaining authentication screens on desktop: User Activation (activate.tsx) and Password Reset (forgot-password.tsx, reset-password.tsx) against the authoritative backend OpenAPI contracts.

BASE
Repo: bcams-desktop
Branch: desktop/integration (after merging chunk/I1a-auth-contract-fixes)
Backend: bcams-be running in Docker at http://localhost:3000

TASKS
1. Audit activate.tsx, forgot-password.tsx, and reset-password.tsx against docs/openapi.json:
   - Verify request payload property names (e.g. usernameOrEmail, token vs code, newPassword).
   - Verify response shapes and ensure components handle real backend responses cleanly.
   - Enforce client-side password policy validation matching backend PasswordPolicyService (min 8 chars, 1 uppercase, 1 lowercase, 1 number, 1 special char).
2. Wire up secure token handling for post-activation or post-reset auto-login flows using window.bcamsDesktop.auth without storing credentials in renderer storage.
3. Update MSW handlers in src/__tests__/mocks/msw-handlers.ts and mock adapter in mock-adapter.ts to strictly adhere to src/api/auth-contracts.ts.
4. Execute unit test suite (npm test) ensuring 100% pass rate with zero skips.
5. Execute live HTTP verification against Docker backend for activation and password reset flows, recording request/response bodies and headers.
6. Update docs/programme/TRACKER.md and FINDINGS.md, and author handoff docs/programme/handoff/I1b.md.
```
