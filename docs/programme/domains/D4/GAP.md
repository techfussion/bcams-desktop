# D4 Domain GAP Analysis: Review Queue, Audit Viewer, Fleet Health, Academic Operations & Clearance Passes

## 1. Domain Overview
Run D4 encompasses the management, compliance, and academic verification functions on the desktop workstation:
1. **Flagged-Event Review Queue (`/admin/review-queue`)**:
   - Enforces Locked Decision L12 (Attendance Immutability): strictly read and acknowledge only; no manual attendance overrides or editing.
   - Mandatory review notes (minimum 3 characters).
   - Scoped by role: HOD scoped to own department, Super Admin views all departments.
2. **Cryptographic Audit Viewer (`/admin/audit`)**:
   - Displays tamper-evident Merkle/hash-chained audit logs with previousHash and currentHash.
   - Verification action verifying integrity across chained entries.
   - Filtering by action, entity type, actor, date range, and export capabilities.
3. **Sync Health & Fleet Telemetry (`/admin/sync-health`)**:
   - Real-time fleet overview, outbox queue metrics, silent device tracking, monotonic clock offset detection, anomaly alerts.
4. **Academic Operations & Progression (`/academic/academia` - Sessions & Progression)**:
   - Preserves standard progression preview and execution unchanged per Owner Decision 13 ("Carryover in progression: undecided. No run changes progression behaviour until you decide").
5. **Clearance Passes & HOD Signatures (`/reports` / Clearance Passes)**:
   - Each HOD uploads their own encrypted signature (`POST /clearance-passes/signature`) with Step-Up verification.
   - Check signature status (`GET /clearance-passes/signature/status`).
   - Generation of examination clearance drafts (`POST /clearance-passes/drafts`).
   - Batch approval of clearance passes (`POST /clearance-passes/approve`) with Step-Up verification.
   - Batch printing of clearance passes (`POST /clearance-passes/print-batch`) returning combined PDF with embedded signature and QR code.

## 2. Identified Gaps
1. **API Client & Wire Types Missing Clearance Endpoints**:
   - `src/api/types.ts` lacks clearance pass and signature upload interfaces.
   - `src/api/client.ts` lacks client methods for `/clearance-passes/*`.
2. **Clearance Pass Management & HOD Signature Upload UI**:
   - `src/pages/reports/index.tsx` currently provides CSV export and table printing of raw calculated qualification data, but lacks:
     - HOD signature upload modal with step-up authentication.
     - Signature status indicator.
     - Clearance pass batch generation, approval, and official batch PDF printing.
3. **Mock Adapter & MSW Coverage**:
   - Test fixtures in `mock-adapter.ts` and `msw-handlers.ts` need handlers for `/clearance-passes/*`.

