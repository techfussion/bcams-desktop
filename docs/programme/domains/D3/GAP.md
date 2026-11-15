# D3 Gap Analysis — Desktop Sync, Class Capture & Offline, Biometrics & Gate

## Domain Scope & Context

- **Run**: `D3`
- **Specification**: Integration Programme v2.0 Section 5.5 (D3) and Section 3 (Items 4, 6, 7, 8, 10).
- **Repositories**: `bcams-desktop` (main target), contracts verified against `bcams-be`.

---

## 1. Specifications & Rules Checklist

### 1.1 Sync Engine & Per-Event Ingestion Feedback
- **Requirement**: Sync with per-event results and flagged feedback (`ACCEPTED`, `DUPLICATE`, `QUARANTINED`, `REJECTED`).
- **Current State**:
  - `src/stores/sync-store.ts` had mock queue items hardcoded in `initialPendingItems` (`evt-pend-01`, etc.) and seeded into IndexedDB.
  - `syncNow()` simulated a delay and emptied the queue without calling `api.syncEvents` or inspecting server feedback.
  - The UI did not surface per-event rejection/flagged reasons returned by the server (e.g., `OFFLINE_REVOCATION`, `GEOFENCE_REJECTED`, `UNENROLLED_STUDENT`).
- **Resolution**:
  - Empty `initialPendingItems = []` and stop seeding mock data.
  - Implement `api.syncEvents(batch: SyncBatchRequest): Promise<SyncBatchResponse>` in API client, mock adapter, and MSW handlers.
  - In `syncNow()`, dispatch outbound batch, inspect `results: [{ id, status, reasons }]`, dequeue accepted/duplicate events, retain flagged/rejected events with server reasons, and update UI feedback.
  - In `SyncCenterModal`, render per-event status counters and detailed flagged event feedback.

### 1.2 Class Attendance Capture (Online Only & Capturer Flow)
- **Requirement**: Desktop class capture is strictly online only. Initiated exclusively by a Student Session Capturer for an enrolled course offering, free-text venue, lecturer chosen from the capturer's department, lecturer fingerprint biometric starts and ends the session. Institution-wide geofence enforcement.
- **Current State**:
  - `AttendanceCapturePage` allowed initiating sessions and scanning even when `connection === 'offline'`.
  - Geofence validation exists but needed strict refusal when outside the institutional policy radius.
- **Resolution**:
  - Add explicit online-only guard: when `connection === 'offline'`, render persistent banner `"Desktop class attendance capture is online only. Please connect to campus network."`.
  - Block `handleInitiateSession` and `handleCapture` when offline with error toast.
  - Enforce institution-wide geofence from `api.getPolicies()`: reject captures outside radius with `GEOFENCE_REJECTED`.
  - Verify capturer flow: capturer creates session, selects lecturer from department, lecturer fingerprint starts and ends session.

### 1.3 Gate Terminal Offline Workflow & Exit PIN
- **Requirement**: Offline workflows for the gate and local data. Biometrics against simulated engine. Gate terminal with working exit PIN (fail closed without fallback). Third same-day scan ignored.
- **Current State**:
  - Gate attendance runs offline via `bcamsDesktop.gate.clock`.
  - Kiosk Exit Dialog validates PIN against main process Argon2id verifier.
- **Resolution**:
  - Ensure Gate Terminal handles offline scans with local turnstile activity feed and status surfaces.
  - Ensure kiosk exit dialog validates configured 6+ digit exit PIN and rejects incorrect/missing PINs cleanly.

---

## 2. Implementation Plan

1. **Contracts**:
   - Update `src/api/types.ts` with `SyncEventItem`, `SyncBatchRequest`, `SyncEventResult`, `SyncBatchResponse`, and `syncEvents` method on `BcamsApi`.
   - Update `src/api/client.ts`, `src/__tests__/mocks/mock-adapter.ts`, and `src/__tests__/mocks/msw-handlers.ts`.
2. **Sync Store & UI**:
   - Update `src/stores/sync-store.ts`: purge mock queue items, implement `syncNow` with per-event result inspection and flagged feedback tracking.
   - Update `src/components/common/sync-modal.tsx`: render last batch results, status badges, and flagged event details.
3. **Class Capture Workspace**:
   - Update `src/pages/attendance/capture.tsx`: enforce online-only restriction, display banner when offline, block session start and capture when disconnected, enforce institutional geofence policy.
4. **Integration Test Suite**:
   - Author `src/__tests__/d3-desktop-sync-capture-gate.test.tsx` verifying:
     - Sync store begins empty (no mock queue items).
     - Sync outbound batch with per-event accepted/quarantined/rejected feedback.
     - Class capture online-only guard (refuses when offline).
     - Capturer session creation, lecturer authorization start, and same-lecturer closure.
     - Institutional geofence evaluation.
     - Gate attendance offline workflow and working Exit PIN kiosk exit.

