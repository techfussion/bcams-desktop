# Domain Gap Analysis: D1 — Desktop Auth Integration

## 1. Executive Summary

- **Run**: `D1` (Desktop Authentication Integration)
- **Repository**: `bcams-desktop`
- **Baseline Branch**: `desktop/integration` at `10857b1`
- **Active Branch**: `chunk/D1-desktop`
- **Baseline Test Status**: 63/63 test files passed, 518/518 tests passed (100% green)

---

## 2. Scope & Status Analysis

| Feature / Capability | Wired to Real Backend | Mock / Hard-coded | Missing / Defects |
| :--- | :--- | :--- | :--- |
| **Primary Login & MFA** | `POST /auth/login`, `GET /auth/me` | None | Stale `mfaPending` closure in `LoginPage.tsx` misses first-submit MFA enrollment modal trigger. |
| **Idle Lock & Unlock** | None (`auth-store.ts#unlock` calls primary `login`) | `setIdleLocked` wipes all tokens via `clearTokens()` | `POST /auth/session-unlock` integration missing; offline credential fallback missing. |
| **Single Session Supersession** | `JwtAuthGuard` & `TokenService` return 401 `SESSION_SUPERSEDED` | Client retries refresh on 401 | On `SESSION_SUPERSEDED`, must sign out immediately without refreshing and show `"This account was signed in on another device"`. |
| **Sliding Step-Up Modal** | `POST /auth/step-up` returns `stepUpToken` & `expiresAt` | None | UI does not observe the backend 5-minute sliding extension and 30-minute hard cap across critical actions. |
| **Offline Lease Warning** | Backend issues 7-day lease on sync check-in | Main process diagnoses lease at 24h, not 48h | No dedicated IPC channel for lease status check; no pre-expiry warning (< 48 hours) banner using existing alert style. |
| **Kiosk Admin Exit PIN** | Argon2id verifier in `offline_credentials` | `device-manager.js#L589` hardcoded fallback PIN `998877` | Fallback PIN must be eliminated: gate without PIN must fail closed. |
| **Test Mocks Parity** | MSW handlers in `msw-handlers.ts` | Lacks `session-unlock` and `SESSION_SUPERSEDED` | Missing MSW handlers for `session-unlock` and supersession error contracts. |

---

## 3. Implementation Plan

1. **Step 1: Token Preservation & Idle Lock Re-Authentication**:
   - In `src/stores/auth-store.ts`, remove `clearTokens()` from `setIdleLocked(true)`.
   - In `src/api/client.ts`, add `sessionUnlock(password: string): Promise<{ accessToken: string }>`.
   - In `electron/auth/token-manager.js`, add `unlockSession(apiBaseUrl, password)` using stored `refreshToken` and updating `accessToken` in safeStorage.
   - In `electron/main.js`, wire `auth:sessionUnlock` with offline Argon2id credential verification fallback.
   - In `src/stores/auth-store.ts`, update `unlock(password)` to invoke `sessionUnlock` and restore state without requiring MFA or full login.

2. **Step 2: Immediate Sign-Out on Session Superseded**:
   - In `src/api/client.ts`, detect `SESSION_SUPERSEDED` code / message on 401 responses. Bypass token refresh retry and dispatch immediate sign-out.
   - In `electron/auth/token-manager.js`, detect `SESSION_SUPERSEDED` on refresh failure, emit `auth:sessionExpired` with code and reason.
   - In `src/stores/auth-store.ts` and `src/pages/auth/login.tsx`, present `"This account was signed in on another device"` using the existing session-expired message style.

3. **Step 3: Sliding Step-Up Window**:
   - In `src/stores/auth-store.ts`, track `stepUpUntil` and `stepUpOriginalAt`.
   - Maintain client-side awareness of sliding extension (5 min per critical action up to 30 min cap) to avoid unnecessary re-authentication.

4. **Step 4: Offline Lease Warning (< 48 Hours)**:
   - Add new IPC channel `auth:getLeaseStatus` to `electron/security-config.js` (`CHANNEL_CLASSES.PUBLIC`, `NO_PAYLOAD_SCHEMA`).
   - Implement handler in `electron/main.js` querying `offline_leases` table and returning `{ hasLease, remainingMs, hoursRemaining, warning, expired }` where `warning = remainingMs < 48 * 3600 * 1000`.
   - Expose in `electron/preload.js` and `src/types/electron.d.ts`.
   - Create `LeaseWarningBanner` or integrate in `App.tsx` / `login.tsx` using the existing alert style (`bg-amber-950/90`, alert icon, reconnect advice).

5. **Step 5: Fix MFA Enrollment First-Submit State**:
   - In `src/pages/auth/login.tsx`, check `res.requiresEnrollment` directly from the resolved `login()` return value rather than the stale render-scoped `mfaPending`.

6. **Step 6: Remove Kiosk Fallback PIN**:
   - In `electron/device/device-manager.js`, remove `fallbackPin = process.env.BCAMS_ADMIN_PIN || '998877'`.
   - Return `false` when no verifier is configured in `offline_credentials`, causing `kiosk:exit` to fail closed with existing error style.

7. **Step 7: MSW Handlers Realignment & End-to-End Tests**:
   - Update `msw-handlers.ts` to include `POST /auth/session-unlock` and `SESSION_SUPERSEDED` mock handlers.
   - Author comprehensive end-to-end integration test suite verifying:
     1. Login with MFA.
     2. Idle lock preserves tokens and unlocks via `/auth/session-unlock`.
     3. Second login supersedes first, triggering immediate sign-out with `"This account was signed in on another device"`.
     4. Sliding step-up 5m window and 30m cap.
     5. Lease warning < 48 hours.
     6. Kiosk exit refuses when PIN verifier is absent.

