# BCAMS Offline Synchronization Protocol Specification

**Status:** `implemented-and-working` (Server half implemented and fully verified in Chunk C1.6 across 9/9 unit tests, 12/12 integration tests in `test/integration/sync-c1-6-offline-first.integration-spec.ts`, and 9/9 E2E tests in `test/e2e/sync-c1-6-offline-first.e2e-spec.ts`; desktop sync engine scheduled for C2.2)  
**Authority:** Chunk C1.0, Chunk C1.6, Decisions L1, L3, L4, L5, L9, L10, L11, L15, O1, O2, O3, O5  
**Location:** `docs/programme/backend/sync-protocol.md`

---

## 1. Overview & Architectural Goals

The BCAMS synchronization protocol manages bi-directional data flow between the central NestJS backend and local Electron workstations or gate terminals operating intermittently or disconnected from the network.

### Core Invariants:
1. **Server-Signed Offline Leases (Decision O2):** A device operates offline under a server-signed lease document verified locally with a pinned server public key. Leases renew automatically upon every synchronization check-in.
2. **Deterministic Canonical Event Ingestion:** Every event carries a UUID v7 `eventId` and is individually signed by the device private key over RFC 8785 canonical bytes. Reconstructed time is computed via sync-time monotonic offset ($T_{\text{sync}}$) alongside anchor cross-checks.
3. **Dedicated Encrypted Template Delivery:** Biometric templates are strictly excluded from the generic `ChangeLog`. Templates are distributed via per-device packages encrypted to the device's public key (ECDH + AES-256-GCM), with scope derived solely from the server `Device.assignedScope` structured JSON record.
4. **Staff Gate Attendance Invariant (Decision L11):** Exactly one physical gate terminal is deployed on campus. Attendance records exactly one Clock-In and one Clock-Out per staff member per calendar day (defined in institution policy timezone, e.g. `Africa/Lagos`). The terminal enforces the local third-scan rule: a third same-day scan is ignored locally with zero signature produced.
5. **Immediate Sequence Gap Counting (Task 4):** Sequence gaps are accepted immediately, counted for attendance, and flagged `SEQUENCE_GAP_PENDING`. Missing arrivals resolve the gap; window expiration marks `SEQUENCE_GAP_UNRESOLVED`. Session closure is never blocked.
6. **Authenticated Probe Transport & Decoded Bytes Hash:** Wire envelopes carry encrypted probe objects (`probe`). `probeHash` is strictly the SHA-256 of the **DECODED binary ciphertext bytes** (i.e. `SHA256(decode_base64(probe.ciphertext))`), NOT the base64 text string. Discrepancies retain the event in `RejectedEvent` for security review.
7. **Dropped Events vs Third Scans:** When the server drops a signed event that breaks domain rules (e.g. a `CLOCK_IN` that is not the first scan of the `workDate`, or a `CLOCK_OUT` without a prior clock-in), the server stores it in `RejectedEvent` with `deviceId`, `deviceSequenceNumber`, `eventHash`, and `reason` so the device hash chain stays verifiable. This does **not** apply to legitimate third scans, which a correct device never signs per Decision L11.
8. **Class Session Lifecycle State Enum (Code Authority):** Class attendance sessions transition through the authoritative `SessionStatus` enum defined in `prisma/schema.prisma`:
   - `DRAFT`: Newly created session, awaiting start authorization.
   - `AUTHORIZED`: Authorized for capture by lecturer or substitute.
   - `ACTIVE`: Active ongoing session where attendance scans are accepted.
   - `CLOSED`: Concluded session; attendance records finalized.
   - `EXPIRED`: Expired session past its capture window.

---

## 2. Synchronization Lifecycle

```mermaid
sequenceDiagram
    autonumber
    participant W as Workstation / Gate Terminal
    participant B as Central Backend (NestJS)
    participant DB as PostgreSQL Database

    Note over W,B: Phase 1: Authenticated Check-In & Lease Renewal (Exempt from Time Window)
    W->>W: Sample monotonicMs & assemble check-in request with clientNonce
    W->>B: POST /api/v1/sync/checkin (Signed Request with Nonce, Window-Exempt)
    B->>B: Verify Device Signature, Scope, and Status = ACTIVE
    B->>B: Generate Server-Signed Lease Document (7-day validity)
    B->>B: Generate Signed Time Anchor with server receive time
    B-->>W: 200 OK (Signed Lease Document, Signed Time Anchor, X-Server-Time)
    W->>W: Verify Server Signature with pinned server key & update local high-water mark

    Note over W,B: Phase 2: Metadata & Policy Delta Pull
    W->>B: GET /api/v1/sync/pull?sinceSequenceNumber=12400 (Signed Request)
    B->>DB: Query ChangeLog WHERE sequenceNumber > 12400 AND entityType != 'BiometricTemplate'
    DB-->>B: Academic sessions, courses, enrollments, policies
    B-->>W: 200 OK (Changes delta array, latestSequenceNumber)
    W->>W: Apply deltas to local SQLite cache

    Note over W,B: Phase 3: Scoped Biometric Template Package Delivery
    W->>B: GET /api/v1/sync/templates/package (Signed Request)
    B->>DB: Resolve Device.assignedScope (structured JSON with UUIDs)
    B->>B: Assemble biometric templates within scope
    B->>B: Encrypt package using ECDH with Device Public Key + AES-256-GCM
    B-->>W: 200 OK (Encrypted Template Package + Ephemeral Public Key)
    W->>W: Decrypt package using local private key and populate local 1:N identification cache

    Note over W,B: Phase 4: Outbound Event Ingestion & Verification
    W->>B: POST /api/v1/sync/events (Signed Request + Wire Envelopes with Probes)
    B->>B: Verify request signature, individual event signatures, and lease bounds
    B->>B: Verify probeHash covers probe.ciphertext; retain mismatches in RejectedEvent
    B->>B: Evaluate two time checks: (a) monotonic consistency, (b) wall-clock check
    B->>B: Store sync-time estimate as reconstructedTime
    B->>B: Evaluate sequence gap: accept immediately and set sequenceGapStatus
    B->>DB: Ingest events in transaction with AuditLogEntry
    B-->>W: 200 OK (Ingestion Acknowledgment per eventId, X-Server-Time)
    W->>W: Mark local events as SYNCED
```

---

## 3. Cryptographic Offline Leases (Decision O2)

### 3.1 Structured Lease Document
The server issues a canonical JSON lease document signed with ECDSA P-256:
```json
{
  "leaseDocument": {
    "assignedScope": {
      "departmentId": "0192a5d4-4a2e-7000-8000-0000000000aa",
      "scopeType": "DEPARTMENT"
    },
    "deviceId": "0192a5d4-4a2e-7000-8000-000000000001",
    "deviceRole": "WORKSTATION",
    "expiresAt": "2026-10-29T08:00:00.000Z",
    "issuedAt": "2026-10-22T08:00:00.000Z",
    "serverNonce": "9f8e7d6c5b4a3120"
  },
  "serverSignature": "MEQCIFz...Base64_DER_Signature..."
}
```

### 3.2 Offline Verification & Expiry Behavior
- **Offline Check:** Verified offline using the backend's pinned public key against monotonic trusted time.
- **Terminal Operating Behavior upon Expiry:**
  - **Gate Terminal:** Continues capturing scans locally to avoid blocking pedestrian traffic, flagging captured events as `lease_expired`.
  - **Workstations:** Block new class attendance captures entirely until online re-authentication and lease renewal occur.

---

## 4. Time Verification, Reconstructed Time & Endpoint Exemptions (Task 1 & Task 2)

### 4.1 Dual Estimators & Two Verification Checks
When `eventBootId == syncBootId == anchorBootId`:
1. **Sync-Time Estimate ($T_{\text{sync}}$):**
   $$T_{\text{sync}} = T_{\text{receive}} - (\text{sync.monotonicMs} - \text{event.monotonicMs})$$
2. **Anchor Cross-Check Estimate ($T_{\text{anchor}}$):**
   $$T_{\text{anchor}} = T_{\text{anchor.serverTime}} + (\text{event.monotonicMs} - \text{anchor.monotonicMs})$$

- **Stored Value:** `reconstructedTime` in the database strictly stores **$T_{\text{sync}}$**.
- **Check (a) - Monotonic Consistency:**
  $$\Delta_{\text{estimates}} = |T_{\text{sync}} - T_{\text{anchor}}|$$
  If $\Delta_{\text{estimates}} > 300\text{ seconds}$ (5 minutes per O5), event marked `SUSPICIOUS` with flag `CLOCK_ESTIMATE_DISAGREEMENT`. Measures whether the device's monotonic counter kept pace with real time.
- **Check (b) - Wall-Clock Check:**
  $$\Delta_{\text{wallClock}} = |T_{\text{claimed}} - T_{\text{reconstructed}}|$$
  If $\Delta_{\text{wallClock}} > 300\text{ seconds}$, event marked `SUSPICIOUS` with flag `WALL_CLOCK_DRIFT_EXCEEDED`. Measures host OS clock tampering.

### 4.2 Endpoint Exemptions & Skew Error Responses (Task 2)
1. **Timestamp Window Exemptions:** `POST /api/v1/devices/calibration/anchor` and the initial request of `POST /api/v1/sync/checkin` are exempt from the request timestamp window and authenticate using cryptographic signature and nonce only.
2. **Error Responses with Server Time:** Any request rejected for clock skew outside $\pm 5$ minutes returns HTTP 422 with authoritative server time in the body (`{ "error": "CLOCK_SKEW_EXCEEDED", "serverTime": "..." }`) so the client can re-anchor immediately.

### 4.3 Sleep & Hibernate Behavior & Whole-Interval Handling (Task 1)
- **Windows Testing:** Sleep (S3) and hibernate (S4) suspend behaviors must be physically verified by a human on target Windows hardware with connected scanners to observe whether QPC counters suspend or jump.
- **Inconsistent Intervals:** If multiple events across a sync batch exhibit divergence, events are committed immutably with `clockIntegrityStatus = SUSPICIOUS`, the batch is flagged `BATCH_TIME_INCONSISTENT`, and routed to the administrative review queue. No events are dropped.

---

## 5. Sequence Gap Acceptance: Accept Immediately & Count (Task 4)

1. **Immediate Acceptance & Counting:** Out-of-order sequence arrivals are accepted immediately into the database and counted for attendance calculations, assigned `sequenceGapStatus = SEQUENCE_GAP_PENDING`.
2. **Resolution:** If missing intermediate events arrive, status updates to `SEQUENCE_GAP_RESOLVED`.
3. **Window Expiration:** If intermediate events do not arrive within the configurable window (default 7 days), status transitions to `SEQUENCE_GAP_UNRESOLVED`.
4. **Non-Blocking Closure:** Pending sequence gaps do not block session closure.

---

## 6. Staff Gate Attendance: Single Terminal & Local Third-Scan Rule (Task 5)

### 6.1 Single Gate Terminal Architecture
The institution operates **exactly one physical staff gate terminal**. Multi-gate out-of-order interleaving cannot occur in production. (Open Question `Q-007` is closed; a future deployment of a second gate terminal would reopen multi-gate ordering considerations).

### 6.2 Local Third-Scan Rule (Decision L11) & Modified Client Handling
- The gate terminal maintains today's scan count per staff member in local SQLite cache.
- **Scan 1 (`workDate`):** Captures biometric probe, signs and records `CLOCK_IN`.
- **Scan 2 (`workDate`):** Captures biometric probe, signs and records `CLOCK_OUT`.
- **Scan 3+ (`workDate`):** Ignored locally. Displays "Scan already recorded for today" and signs nothing.
- **Third-Scan Modified Client Notes:** Correct devices never sign a third scan per Decision L11. If a rogue or modified client tampers with device software and signs a third same-day scan, the server discards it from clock tables (`ClockEvent`) and records it in `RejectedEvent` (`reason = THIRD_SCAN_DISCARDED_L11`) with `deviceId`, `deviceSequenceNumber`, and `eventHash` so the device sequence hash chain remains fully verifiable without creating erroneous attendance records.

### 6.3 Location & Geofence Verification Policy (Item E.7)
- **Missing Coordinates:** Scans with missing GPS coordinates (`latitude == null || longitude == null`) are accepted into attendance tables but flagged with `LOCATION_UNVERIFIED` and `isFlagged = true`. GPS loss in indoor lecture halls never blocks attendance capture.
- **Geofence Radius & Accuracy:** Scans are rejected only when known to be strictly outside venue bounds:
  $$\text{distance} > \text{geofenceRadius} + \text{accuracy}$$
  Borderline scans where $\text{distance} \le \text{geofenceRadius} + \text{accuracy}$ are accepted.
- **Rejection Retention:** Scans rejected for geofence violation are recorded in `RejectedEvent` (`reason = GEOFENCE_VIOLATION`) with sequence number and event hash so chain continuity is maintained.

### 6.4 Policy Timezone Derivation
`workDate` is derived on the server from `reconstructedTime` using the institution timezone retrieved from `Policy` where `type = INSTITUTION_SETTINGS` (default `"Africa/Lagos"`).

---

## 7. Summary Ingestion Decision Matrix

| Event Type / Scenario | Ingestion Action | Business Rule |
| :--- | :--- | :--- |
| **Identical Duplicate Event (`eventId` matches, payload matches)** | `ALREADY_SYNCED` (HTTP 200 no-op). Stored record untouched. | Idempotency. |
| **Tampered Duplicate Event (`eventId` matches, payload differs)** | Rejected (HTTP 409 Conflict). Flagged `EVENT_ID_PAYLOAD_TAMPERED`. | Tamper flag logged to security audit. |
| **Probe Mismatch (`SHA256(decode_base64(probe.ciphertext)) != event.probeHash`)** | Retained in `RejectedEvent` record (`severity = HIGH`), storing `deviceId`, `deviceSequenceNumber`, `eventHash`, and `reason = PROBE_HASH_MISMATCH` so device sequence chain remains auditable. HTTP 422 returned. | Probe transport verification. |
| **Sequence Gap Arrival** | Accepted immediately, counted in attendance, flagged `SEQUENCE_GAP_PENDING`. Zero review queue entries generated. | Item C.3 / Task 4: Never delay attendance or block closure. |
| **Missing GPS Coordinates** | Accepted, marked `LOCATION_UNVERIFIED`, flagged `isFlagged = true`. | Item E.7: GPS loss accepted. |
| **Strictly Outside Geofence ($distance > radius + accuracy$)** | Rejected, recorded in `RejectedEvent` (`reason = GEOFENCE_VIOLATION`). | Item E.7 / Decision L10. |
| **Monotonic Disagreement ($|T_{\text{sync}} - T_{\text{anchor}}| > 300\text{s}$)** | Accepted, marked `SUSPICIOUS`, flagged `CLOCK_ESTIMATE_DISAGREEMENT`. | Item D.4: Dual estimator cross-check. |
| **Wall Clock Drift ($|T_{\text{claimed}} - T_{\text{reconstructed}}| > 300\text{s}$)** | Accepted, marked `SUSPICIOUS`, flagged `WALL_CLOCK_DRIFT_EXCEEDED`. | Item D.4: Host OS clock tampering check. |
| **Captured After Lease Expiry** | Accepted, marked `LEASE_EXPIRED`, flagged `isFlagged = true`. | Item D.5: Offline resilience. |
| **Unregistered Student Scan** | **Refused locally at device.** Device does not capture or sign attendance. | 1:N local identification failure. |
| **Staff Gate Scan 1 of the day** | Clock-In created with `type = IN`, `workDate = YYYY-MM-DD` (Policy Timezone), punctuality computed. | Decision L11. |
| **Staff Gate Scan 2 of the day** | Clock-Out created with `type = OUT`, `workDate = YYYY-MM-DD` (Policy Timezone), `punctuality = null`. | Decision L11. |
| **Staff Gate Scan 3+ of the day (Correct Device)** | **Ignored locally (signed nothing).** Local kiosk displays acknowledgment; zero signature and zero event produced. | Decision L11: Absolute zero-row footprint. |
| **Staff Gate Scan 3+ of the day (Rogue/Modified Device)** | Discarded from clock records, preserved in `RejectedEvent` (`reason = THIRD_SCAN_DISCARDED_L11`) with sequence number and hash to keep chain verifiable. | Decision L11 / Item C.3. |
| **Session Closure by Different Lecturer** | Rejected with `SAME_LECTURER_VIOLATION`. Substitute may close only if that substitute authorized. | Item B.2: Same-lecturer closure rule. |

---

## 8. Implemented API Endpoints (Chunk C1.6 Server Surface)

### 8.1 Ingestion: `POST /sync/events`
- **Authentication:** Restricted strictly to `DEVICE` only (`@AllowedPrincipals(PrincipalType.DEVICE)`). User tokens rejected with HTTP 403 Forbidden.
- **Batch Size Limit:** $\le 100$ events per batch.
- **Payload:** `SyncEventsBatchDto`
  ```typescript
  {
    batchId?: string;
    deviceId: string;
    receiveMonotonicMs?: number;
    events: SyncEventEnvelopeDto[];
  }
  ```
- **Per-Event Transaction Isolation:** Every event is evaluated inside an isolated `prisma.$transaction`. Failures in one event never block or roll back other valid events in the batch.
- **Status Results:**
  - `accepted`: Cryptographically verified, business rules passed, stored in `AttendanceEvent` or `ClockEvent`.
  - `duplicate`: Event with identical `eventId` previously ingested. Zero new records.
  - `quarantined`: Sequence gap or hash-chain break detected. Event stored with `sequenceGapStatus = SEQUENCE_GAP_PENDING`, `isFlagged = true`, and routed to `ReviewQueueEntry`.
  - `rejected`: Signature invalid, geofence violated (Decision L10), student not enrolled, session inactive/not found, device revoked/suspended. Record created in `RejectedEvent`.
  - `ignored`: Locked Decision L11 staff gate 3rd same-day scan total discard. Returned with reason `THIRD_SCAN_DISCARDED_L11`; zero database rows stored or flagged.
- **Probe Encryption:** Probe minutiae encrypted with AES-256-GCM (`ProbeEncryptionUtil`), hashed via SHA-256, and stored with 90-day retention (`probeExpiresAt`).

### 8.2 Delta Pull: `GET /sync/pull`
- **Query Parameters:** `cursor` (BigInt sequence string, default `'0'`), `limit` (max 500, default 100).
- **Device Role Scoping:**
  - `GATE_TERMINAL`: Receives change logs for `Staff` and `Policy`.
  - `WORKSTATION`: Receives change logs for `Department`, `Course`, `CourseOffering`, `Enrollment`, `Session`, and `Policy`.
- **Response:**
  ```json
  {
    "changes": [
      {
        "sequenceNumber": "15",
        "entityType": "Course",
        "entityId": "...",
        "changeType": "CREATE",
        "payload": { ... },
        "createdAt": "..."
      }
    ],
    "tombstones": [
      {
        "sequenceNumber": "16",
        "entityType": "Course",
        "entityId": "...",
        "createdAt": "..."
      }
    ],
    "nextCursor": "16",
    "hasMore": false,
    "deviceId": "..."
  }
  ```

### 8.3 Authenticated Time Anchor: `POST /sync/anchor`
- **Clock Skew Exemption:** Exempt from the request timestamp skew check in `DeviceAuthGuard` to allow initial time synchronization.
- **Nonce Replay Prevention:** Verified and recorded against `DeviceNonce` table; reused nonce returns HTTP 403 Forbidden.
- **Response:**
  ```json
  {
    "anchorId": "UUID",
    "serverTime": "2026-10-27T09:00:00.000Z",
    "serverTimeMs": 1793091600000,
    "nonce": "...",
    "deviceMonotonicMs": 125000,
    "bootId": "...",
    "signature": "ECDSA_P256_BASE64",
    "serverPublicKey": "-----BEGIN PUBLIC KEY-----..."
  }
  ```

### 8.4 Check-In, 7-Day Lease & Snapshot: `POST /sync/check-in`
- **Authority:** Decision O2, Chunk C1.4, C1.6
- **Response:**
  ```json
  {
    "offlineLease": {
      "leaseId": "UUID",
      "deviceId": "...",
      "issuedAt": "...",
      "expiresAt": "...", // Exactly now + 7 days
      "leaseDocument": { ... },
      "serverSignature": "ECDSA_P256_BASE64"
    },
    "policySnapshot": {
      "version": 1,
      "permissionSnapshot": {
        "deviceId": "...",
        "roles": ["WORKSTATION"],
        "permissions": ["ATTENDANCE_CAPTURE"]
      },
      "signature": "ECDSA_P256_BASE64",
      "serverPublicKey": "-----BEGIN PUBLIC KEY-----..."
    }
  }
  ```

### 8.5 Global Server Time Header
Every HTTP response issued by the backend contains the `x-server-time: <ISO-8601-UTC>` header injected via `ServerTimeInterceptor` (Requirement 11).

