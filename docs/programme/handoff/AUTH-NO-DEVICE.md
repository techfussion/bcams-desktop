# Chunk Handoff: AUTH-NO-DEVICE — Unenrolled Authentication & Explicit Channel Classes

## 1. Objective & Problem Resolved
Resolved the `DEVICE_NOT_ACTIVE` error on `auth:getAccessToken` that blocked unenrolled installations from logging in. Under the previous configuration, workstation operational channels were grouped into an active-device requirement, preventing access token retrieval and dispatching device signature headers across all requests.

Login, token management, session evaluation, and user/admin API flows are now fully operational without an enrolled device record, while operational capability channels (gate, biometric capture, sync, heartbeat) remain strictly fail-closed.

---

## 2. Explicit Channel Security Classification (Task 1 & 2)

Every registered IPC channel in `ALLOWED_IPC_CHANNELS` (36 total) now explicitly declares one of three authoritative security classes in [`electron/security-config.js`](file:///Users/mac/Documents/projects/bcams-desktop/electron/security-config.js):

| Channel Class | Trust Boundary Requirements | Declared Channels |
| :--- | :--- | :--- |
| **`public`** (14) | No session required, no device required. Permitted unconditionally on all installations. | `app:getVersion`, `app:getPlatform`, `app:getSystemTime`, `window:minimize`, `window:maximize`, `window:close`, `device:getInfo`, `device:getStatus`, `device:enroll`, `device:pollStatus`, `auth:getDeepLinkPayload`, `auth:storeTokens`, `auth:getAccessToken`, `auth:hasSession` |
| **`user`** (6) | Valid user session, no device required. Prohibited on Gate Terminals. | `auth:refreshToken`, `auth:clearTokens`, `db:getReferenceData`, `db:verifyOfflineCredentials`, `db:getDiagnostics`, `db:exportUnsyncedEvents` |
| **`device-capability`** (16) | Active enrolled device of correct mode strictly required (`DEVICE_NOT_ACTIVE` when unenrolled). | `device:signRequest`, `scanner:getStatus`, `scanner:connect`, `scanner:disconnect`, `scanner:setTransport`, `scanner:startCapture`, `scanner:cancelCapture`, `scanner:enroll`, `scanner:loadTemplates`, `scanner:identify`, `scanner:clear`, `scanner:configure`, `gate:clock`, `gate:getTerminalState`, `kiosk:exit`, `db:getOutboxStatus` |

- **Startup & Test Fail-Closed**: `assertAllChannelsClassified()` runs at application startup ([`electron/main.js#L471`](file:///Users/mac/Documents/projects/bcams-desktop/electron/main.js#L471)) and in test suites. Any unclassified channel throws `CHANNEL_CLASS_UNDEFINED`.

---

## 3. Mode Enforcement & Device Signing (Tasks 3, 4, 5)

1. **Main Process Mode Boundary** ([`electron/device/device-manager.js`](file:///Users/mac/Documents/projects/bcams-desktop/electron/device/device-manager.js)):
   - `assertChannelAllowed(channel)` evaluates channel class and active device mode.
   - Public and user channels succeed on unenrolled machines without requiring an active device.
   - An active `GATE_TERMINAL` strictly rejects all workstation and user channels (`auth:*`, `db:getReferenceData`, etc.) with `DEVICE_MODE_VIOLATION`.
   - Gate channels (`gate:*`, `kiosk:exit`) strictly require an active `GATE_TERMINAL`.
   - Biometric capture and sync channels strictly require an `ACTIVE` device.
2. **Selective Request Signing** ([`src/api/client.ts`](file:///Users/mac/Documents/projects/bcams-desktop/src/api/client.ts)):
   - Per **C1.2**, user and public routes (`/auth/*`, `/admin/*`, `/users/*`, `/departments/*`, etc.) are dispatched strictly with user Bearer tokens and **without device signature headers**.
   - Device capability endpoints (`/gate/*`, `/session-gate/*`, `/attendance/*`, `/biometrics/*`, `/sync/*`, `/devices/heartbeat`, `/devices/calibration/*`, `/devices/enroll/*`) attach ECDSA P-256 signatures when a device key is present.
   - `getAccessToken()` wraps IPC invocation in a fail-safe fallback returning `null` when unauthenticated.

---

## 4. Verification Evidence

- **Typecheck**: `npm run typecheck` (`tsc --noEmit`) -> **0 errors**.
- **Lint**: `npm run lint` (`eslint`) -> **0 errors**, 166 warnings (baseline untouched).
- **Desktop Tests**: `npm test` (`vitest run`) -> **59/59 test files passed (100%)**, **470/470 tests passed (100%)**, 0 failures.
  - `src/__tests__/auth-no-device-ipc.test.ts`: 6/6 passed (including end-to-end login against real NestJS backend with unenrolled device).
  - `src/__tests__/device-request-signing.test.ts`: 2/2 passed.
  - `src/__tests__/electron-mode-enforcement.test.ts`: 4/4 passed.
  - `src/__tests__/startup-routing.test.tsx`: 5/5 passed.
- **Backend Tests**: `bcams-be` (`npm test`) -> **66/66 test suites passed (100%)**, **487/487 tests passed (100%)**.
- **End-to-End Super Admin Login**: Verified unenrolled client successfully authenticates as `superadmin` against the PostgreSQL database and retrieves the profile with role `super_admin`.

