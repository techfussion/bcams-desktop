# Chunk Handoff: R2a — Decouple Workstation Login from Device Enrollment Gate

## 1. Objective & Architectural Summary
Decouples startup routing from device enrollment in `bcams-desktop`. Fresh installs, unenrolled devices, and pending-approval devices boot directly to the institutional login screen (`/login`) instead of blocking the operator at `DeviceEnrollmentPage`.
- **Database Lock Gate Precedence**: `DATABASE_LOCKED` remains the first gate, preceding all routing (`src/App.tsx#L109-L117`).
- **Gate Terminal Kiosk**: Enrolled and approved gate terminals (`deviceRole === 'GATE_TERMINAL'` with `ACTIVE` or `SUSPENDED` status) route directly to kiosk mode (`GateAttendancePage`) as before (`src/App.tsx#L119-L130`).
- **Default Shell Routing**: All other devices (unenrolled, pending, workstation, or no-device states) fall through to the public and authenticated router shell. Unauthenticated access directs to `/login`.
- **Protected Routes**: Post-login operational routes enforce role guards (`RoleGuard`); no route guard inspects device status.
- **Main-Process Security Boundary Preserved**: Main-process capability checks are untouched. Operational IPC calls (`gate:*`, `scanner:startCapture`, `sync:*`) from an unenrolled or pending device strictly fail closed with typed error `DEVICE_NOT_ACTIVE`.
- **Public Auth Flow Integrity**: Token activation (`POST /auth/activate-invitation`), activation-code fallback (`POST /auth/activate-code`), forgot password (`POST /auth/forgot-password`), and password reset (`POST /auth/reset-password`) operate without device records or device signatures.

---

## 2. Key Code Changes
- [`src/App.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/App.tsx):
  - Removed top-level gate `if (deviceStatus === 'UNENROLLED' || deviceStatus === 'PENDING')`.
  - Conditioned kiosk boot gate strictly on `deviceRole === 'GATE_TERMINAL' && (deviceStatus === 'ACTIVE' || deviceStatus === 'SUSPENDED')`.
  - Conditioned standalone `/gate` route to permit only enrolled and approved gate terminals; redirects workstations and unenrolled machines to `/` (which redirects unauthenticated traffic to `/login`).
  - Removed unused `DeviceEnrollmentPage` import from `App.tsx`.
- [`src/pages/device/database-locked.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/device/database-locked.tsx):
  - Retained system UI light theme styling while aligning exact forensic text markers required by invariant tests.
- [`docs/programme/OPEN_QUESTIONS.md`](file:///Users/mac/Documents/projects/bcams-desktop/docs/programme/OPEN_QUESTIONS.md):
  - Recorded assumptions Q-010 (gate terminal kiosk boot behavior) and Q-011 (PC-to-gate-terminal ceremony).
- [`src/__tests__/startup-routing.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/startup-routing.test.tsx):
  - Added test-first verification for fresh install, pending/unenrolled states, activation/reset routes, IPC capability boundaries, and gate kiosk mode.
- [`src/__tests__/device-mode-ui.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/device-mode-ui.test.tsx):
  - Updated unenrolled and pending assertions to expect `LoginPage` rather than `DeviceEnrollmentPage`.

---

## 3. Existing Capability Entry Points for Device Enrollment
Per Task 4, `DeviceEnrollmentPage` remains in the codebase (`src/pages/device/enrollment.tsx`) without adding or removing screens:
1. **Startup Gate**: Previously the only route directly rendering `DeviceEnrollmentPage` (now decoupled).
2. **Admin Device Console** (`/admin/devices` via [`src/pages/admin/devices.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/pages/admin/devices.tsx)): The Super Admin capability to generate single-use Crockford Base32 enrollment codes for edge devices.

---

## 4. Verification Evidence
- **Typecheck**: `npm run typecheck` (`tsc --noEmit`) -> 0 errors.
- **Lint**: `npm run lint` -> 0 errors, 166 warnings (all preexisting unused vars matching project baseline).
- **Test Suite**: `npm test` -> **58/58 test files passed (100%)**, **464/464 tests passed (100%)**, 0 failures.
  - `src/__tests__/startup-routing.test.tsx`: 5/5 passed.
  - `src/__tests__/device-mode-ui.test.tsx`: 6/6 passed.
  - `src/__tests__/ui-boundary-and-l12-invariants.test.ts`: 4/4 passed.

