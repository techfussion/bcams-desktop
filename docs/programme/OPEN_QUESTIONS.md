# Programme Open Questions Register

This document tracks ambiguities, unresolved architectural decisions, policy clarifications, and environment prerequisites identified during chunk execution.

## Policy on Ambiguity
Per Programme Rule 8:
- If an ambiguity is **non-blocking**, choose the most conservative, secure option, record the assumption applied in this register, and proceed.
- If **blocked**, or the action is irreversible or destructive, halt execution and escalate immediately.

---

## Register

| ID | Raised in | Question | Assumption applied | Needs answer from | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Q-001 | C0.2 | How should the offline event queue schema be structured to carry complete domain foreign keys? | Redesign `PendingQueueItem` to hold full `AttendanceCaptureDto` / `ClockEventDto` payloads with cryptographic signatures per L2 and L3. | Architect (C2.3) | closed (resolved in C0.6 PLAN_ADJUSTMENTS.md) |
| Q-002 | C0.2 | Should gate turnstile clock events share the same IndexedDB store as class attendance events? | Unify local persistence into an encrypted SQLite database managed by Main Process with signed offline event queue table per L1. | Architect (C2.3) | closed (resolved in C0.6 PLAN_ADJUSTMENTS.md) |
| Q-003 | C0.3 | Biometric enrollment minimum finger threshold: Should backend align to 4-finger minimum for activation or maintain 2-finger minimum? | Authoritatively align backend to 4-finger minimum for activation per SRS FR-2.2 and desktop domain contract (resolving F-029). | Architect (C1.7) | closed (resolved in C0.6 PLAN_ADJUSTMENTS.md) |
| Q-004 | C0.3 | How should the client submit lecturer biometric verification to `SessionGateController.closeSession`? | Extend `CloseSessionDto` with `lecturerPersonId` and signed device biometric assertion matching `session.conductingLecturerId` per L2, L3, and L5 (resolving F-030). | Architect (C1.5) | closed (resolved in C0.6 PLAN_ADJUSTMENTS.md) |
| Q-005 | C0.4 | Should explicit biometric consent tracking fields (`biometricConsentGiven`, `consentTimestamp`) be incorporated into the Prisma `Person` schema? | Add `biometricConsentGiven Boolean @default(false)` and `consentTimestamp DateTime?` during C1.0 data model update to satisfy NDPA/NDPR requirements (resolving F-031). | Architect (C1.0) | closed (resolved in C0.6 PLAN_ADJUSTMENTS.md) |
| Q-006 | C0.5 | Which server-side biometric matching implementation should be selected for Decision O12? | Adopt Option A (ZKFinger 10.0 Linux x64 C shared library via Node.js FFI) as primary, with Option B (SourceAFIS ISO 19794-2) as fallback per C0.5 spike report (resolving O12). | Architect (C0.6) | closed (resolved in C0.6 PLAN_ADJUSTMENTS.md) |
| Q-007 | C1.0c | When multiple offline gate terminals sync out-of-order, how should the server order interleaved staff clock scans under Decision L11? | Resolved: The institution operates exactly one physical staff gate terminal; multi-gate interleaving cannot occur in production. A second gate terminal would reopen ordering. | Human Architect / Client | closed (resolved in C1.0e) |
| Q-008 | C1.5b | Desktop client requests academic sessions via both `/academic-sessions` and `/academic/sessions`. Which path is canonical? | Support canonical `/academic-sessions` and route alias `/academic/sessions` identically on backend. | Backend Architect | closed (both served identically) |
| Q-009 | C1.5b | Desktop client calls `POST /sessions/:id/close-authorized` with `{ lecturer_fingerprint_id }`. How is same-lecturer closure enforced? | Resolves lecturer by ID or personId, validates against `conductingLecturerId` or `authorizingLecturerId`, rejects mismatches with explanatory error per Rule 21 and Decision L7. | Security Architect | closed (enforced in C1.5b) |
| Q-010 | R2a | Should gate terminal kiosk boot behavior change when decoupling workstation login from device enrollment? | Enrolled and approved gate terminal keeps booting to kiosk directly (pending the any-device-any architectural decision). | System Architect | open (assumed for R2a) |
| Q-011 | R2a | What ceremony transitions an unenrolled PC into an active gate terminal? | How an unenrolled PC becomes a gate terminal is not changed here; enrollment code provisioning via Admin Device Console remains standard. | System Architect | open (assumed for R2a) |


