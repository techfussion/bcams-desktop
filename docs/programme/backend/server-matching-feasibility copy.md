# Server-Side Biometric Matching Feasibility & Engine Port Architecture Decision Note

**Document Reference:** `docs/programme/backend/server-matching-feasibility.md`  
**Chunk:** C1.7 (Biometric template service)  
**Status:** Partial / Provisional (Pending C0.5 Human Physical Hardware Run)  
**Authoritative Baselines:** Locked Decisions L2, L14, L16; Open Decisions O3, O7, O12; C0.5 Spike Report (`docs/programme/spikes/scanner-spike-report.md`)

---

## 1. Executive Summary

Under **Locked Decision L2**, BCAMS operates a hybrid matching architecture:
1. The backend server is the central authority holding enrolled biometric templates in envelope encryption.
2. Edge client devices (Gate Terminals, Workstations) cache scoped, versioned, encrypted template packages and execute 1:1 and 1:N matching locally while offline.
3. The server matching engine must perform three distinct functions:
   - **Job 1 (Probe Re-Verification):** 1:1 match of probe minutiae submitted with sensitive events (such as lecturer session authorization/closure and staff gate clock-ins).
   - **Job 2 (Online Cross-Scope Identification):** 1:N identify when a device is online and the scanning person is outside the device's locally cached roster.
   - **Job 3 (Duplicate Enrollment Detection):** 1:N search across all enrolled templates during new enrollment to detect duplicate identities.

Per the Chunk C1.7 specification, this decision note evaluates the feasibility of the server-side matching engine on the backend operating system (Linux x86_64, Debian 12 / Bookworm) citing the findings of the **C0.5 Scanner Spike Report**. Because the C0.5 physical hardware verification run has not taken place, **no real native matching engine is active in Chunk C1.7**. The backend safely falls back to a decoupled `NullMatchingEngine` that flags all operations with `server_rematch_unavailable`, isolates the engine out-of-process, and marks Chunk C1.7 as **Partial** with provisional template packages and endpoints.

---

## 2. Evidence from C0.5 Scanner Spike Report

The C0.5 Scanner Spike investigated the feasibility of the ZKTeco scanner family (ZK9500, SLK20R, Live20R, ZK4500) and the ZKFinger SDK (v10.0) under **Locked Decision L14**. The report established the following verified constraints:

1. **Physical Hardware Run Pending:**
   - The spike harness ran on macOS using synthetic mock buffers in JavaScript (`docs/programme/spikes/scanner-spike-report.md#L17-L21`).
   - Human hardware verification items **H1** (royalty-free licensing), **H2** (Linux 64-bit library execution), **H5** (score parity between client and server), and **H6** (engine mixing failure rate) remain **unverified on physical hardware**.
2. **Linux Library Availability & Execution (Question 8 & Item H2):**
   - Vendor documentation references Linux x86_64 binaries (`libzkfp.so`, `libzkfptp.so`).
   - However, binary ABI compatibility with modern glibc (Debian 12 / Node 20/22), memory safety, thread safety under concurrent requests, and licensing terms under **Locked Decision L16** (zero paid dependencies) have not been physically verified by a human engineer on genuine Linux hardware.
3. **Severe Prohibition on Mixing Engines (Question 8):**
   - ZKFinger and third-party engines (such as SourceAFIS) use completely incompatible proprietary minutiae representations and similarity score scales.
   - A score of 50 in ZKFinger has no mathematical correlation to a score of 50 in SourceAFIS.
   - Attempting to match ZKFinger templates using an alternative engine results in catastrophic False Rejection Rates (FRR) or False Acceptance Rates (FAR).
   - **Mandatory Rule:** The system must not mix matching engines across client and server. The server must run the exact same engine algorithm version (ZKFinger 10.0) proven on client devices.

---

## 3. Evaluation of Implementation Options & Cost Analysis

| Option | Architecture | Feasibility on Linux Backend | Licensing & Cost (L16) | Native Crash Isolation | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Option A: ZKFinger 10.0 Linux Shared Library via Node.js FFI in API Process** | In-process dynamic library (`libzkfp.so`) loaded via `koffi` or `node-gyp` addon directly inside NestJS API process. | **Blocked** (Unverified on Linux glibc; violates out-of-process isolation requirement). | Vendor claims royalty-free SDK with hardware purchase, but official license text unverified (Item H1). | **Zero isolation**: Any SIGSEGV in C library instantly terminates the entire NestJS API server. | **REJECTED** |
| **Option B: Open-Source SourceAFIS / ISO 19794-2 Engine** | Pure-managed or open-source ISO standard minutiae matcher (e.g. SourceAFIS Java/C#/Go ports). | Feasible on Linux, but **algorithmically incompatible** with ZKFinger edge client templates. | Free (BSD-2-Clause / Apache 2.0). | Safe (managed runtime). | **REJECTED** (Violates C0.5 Rule: Mixing engines causes catastrophic FRR/FAR). |
| **Option C: Dedicated Out-of-Process Sidecar / Microservice (ZKFinger 10.0 Linux Container)** | Separate Linux microservice process running in dedicated container (`bcams-matching-service`), communicating with NestJS API via HTTP REST or Unix domain socket. | **Architecturally Feasible**, pending physical verification of `libzkfp.so` in Linux container (Item H2). | Requires physical validation of ZKTeco Linux redistribution terms ($0 institutional cost required per L16). | **Complete isolation**: Crash of matching sidecar returns HTTP 503 / network timeout; API process remains healthy and stable. | **RECOMMENDED TARGET ARCHITECTURE** |
| **Option D: NullEngine with Decoupled Port & Asynchronous Degradation** | TypeScript `NullMatchingEngine` implementing `MatchingEngine` port; flags all events as `server_rematch_unavailable`. | **100% Feasible**, portable, zero native dependencies, passes all CI tests. | $0 cost, zero vendor lock-in. | Pure TypeScript; 100% crash-proof. | **ACCEPTED FOR CHUNK C1.7** |

---

## 4. Architectural Port Design (`MatchingEngine`)

To satisfy the requirement that a native crash can never take down the API process, BCAMS implements a strictly decoupled port:

```
[ NestJS API Process ]
        │
        ├── KeyProvider (Envelope Encryption: per-record DEKs wrapped by Master Key)
        │
        └── MatchingEngine (Port Interface)
                 │
                 ├── [Dev / Test / Hardware-Pending Mode]: NullMatchingEngine
                 │         └── Returns: server_rematch_unavailable
                 │                      isDeduplicated: false, deduplicationReason: 'server_rematch_unavailable'
                 │
                 └── [Production Mode (Post-H2)]: ExternalMatchingEngineAdapter
                           │
                     HTTP / UDS (Timeout: 5000ms, AbortController)
                           │
                           ▼
                 ┌───────────────────────────────────────────┐
                 │  Separate Linux Container / Process       │
                 │  `bcams-matching-sidecar`                 │
                 │  Native C Engine (`libzkfp.so`, glibc)    │
                 └───────────────────────────────────────────┘
```

### 4.1 Interface Contract (`src/modules/biometrics/ports/matching-engine.port.ts`)
- `verify(probeMinutiae, referenceTemplate)`: Returns `{ matched: boolean; score: number; status: 'matched' | 'mismatched' | 'server_rematch_unavailable' }`.
- `identify(probeMinutiae, candidates)`: Returns top matched candidate or `server_rematch_unavailable`.
- `detectDuplicates(newTemplate, existingTemplates)`: Detects potential duplicate enrollments; returns `{ isDuplicate: false, deduplicated: false, reason: 'server_rematch_unavailable' }` under `NullMatchingEngine`.

### 4.2 Crash & Partition Resilience
`ExternalMatchingEngineAdapter` wraps all remote calls in an `AbortController` timeout (default 5000ms). If the sidecar process crashes, encounters a segmentation fault, or fails to respond:
1. The error is caught and logged (`Logger.error`).
2. The caller receives a safe fallback `{ matched: false, score: 0, status: 'server_rematch_unavailable' }`.
3. The NestJS HTTP API process experiences **zero downtime**, preserving uptime across attendance sync and administrative workflows.

---

## 5. Scope & Status of Chunk C1.7

Because the C0.5 physical hardware verification run has not occurred:
1. **Chunk C1.7 Status:** Marked **`Partial`** in `TRACKER.md` and `FINDINGS.md`.
2. **Built Components (100% Green):**
   - Envelope encryption with per-record DEK generation and master key wrapping (`EnvelopeEncryptionService`).
   - Audited enrollment with 4-finger minimum for activation (Rule R-016), quality threshold $\ge 50$, capturing device verification, and auditor logging (`IdentityService.enrollBiometrics`).
   - Scoped template package assembly for Gate Terminals (staff rosters) and Workstations (authorized student rosters), encrypted via ECDH (P-256) + AES-256-GCM to device public keys (`BiometricPackageService`).
   - Asynchronous probe re-match evaluation flagging events with `server_rematch_unavailable` (`ProbeRematchService`).
   - Scheduled 90-day probe purge (Decision O3) and lifecycle template purge with 30-day grace period (Decision O7) (`BiometricPurgeService`).
3. **Provisional Flags:**
   - Template package format and biometric endpoints (`GET /biometrics/templates/package`, `GET /sync/templates/package`) carry `provisional: true` in metadata until physical scanner payload sizes and minutiae formats are locked in Chunk C2.6.
