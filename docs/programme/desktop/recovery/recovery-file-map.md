# BCAMS Desktop: Recovery File Map

**Authoritative Status:** Verified Recovery Mapping  
**Recovery Source Commit:** `e4a96af6b6841a9536fc1c0aba22c6bb641ffb1a`  
**Target Repository:** `bcams-desktop` at `./bcams-desktop`  
**Date:** 30 October 2026  

---

## 1. Overview

This document provides the exhaustive, file-by-file mapping connecting every missing import and compiler error on branch `backup/uncommitted-desktop-pre-c0` (`6eaedf4`) to its exact recovery asset in Git stash commit `e4a96af`.

All 22 files listed below exist intact as immutable Git blob objects in the local repository. Zero files require external downloading, rewriting, or paid dependencies.

---

## 2. Missing Module & Dependency Resolution Map

| # | Missing Path | Git Blob Hash in `e4a96af` | Size (Lines) | Exported Symbols | Importing Files & Line Numbers | Error Fixed |
| :- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `src/pages/academic/academia/index.tsx` | `adb892f8f1b3c2b453de5e09e2f770093cc0f065` | 148 lines | `AcademiaPage` (default & named) | `src/App.tsx#L24` | TS2307 in `App.tsx` & Vite build failure |
| 2 | `src/pages/academic/academia/capturers-tab.tsx` | `94cf946e9354aceb110e2993036cd8ab72a58b34` | 415 lines | `CapturersTab` | `src/pages/academic/academia/index.tsx` | Sub-tab component for AcademiaPage |
| 3 | `src/pages/academic/academia/departments-tab.tsx` | `127e75487976c8b38ed0d1a856f04a4657b00ccd` | 473 lines | `DepartmentsTab` | `src/pages/academic/academia/index.tsx` | Sub-tab component for AcademiaPage |
| 4 | `src/pages/academic/academia/policies-tab.tsx` | `d1cd477d82945d0b63f2daa2ebf6816d8952027e` | 572 lines | `PoliciesTab` | `src/pages/academic/academia/index.tsx` | Sub-tab component for AcademiaPage |
| 5 | `src/pages/academic/academia/sessions-progression-tab.tsx` | `d2a957b2b1b97dfa310c44f9fbaccc1decdd586b` | 621 lines | `SessionsProgressionTab` | `src/pages/academic/academia/index.tsx` | Sub-tab component for AcademiaPage |
| 6 | `src/components/common/bulk-import-dialog.tsx` | `0c17c949b420213a33468cd385be79f6522fffbd` | 1,362 lines | `BulkImportDialog`, `ImportEntityType`, `ParsedImportRow`, `ImportSummaryData`, `COLUMN_GUIDANCE` | `src/pages/academic/courses.tsx#L19`, `src/pages/people/lecturers.tsx#L19`, `src/pages/people/staff.tsx#L19`, `src/pages/people/students.tsx#L21` | TS2307 & TS7006 across 4 admin pages (8 errors total) |
| 7 | `src/services/geolocation-service.ts` | `d196a4cb223643d409e2fac3fe208158488e831e` | 149 lines | `captureCurrentCoordinates`, `calculateHaversineDistanceMeters`, `validateGeofenceAgainstPolicy`, `geolocationService` | `src/pages/attendance/capture.tsx#L20, #L31` | TS2307 in `capture.tsx` |
| 8 | `src/pages/auth/dev-test-access.tsx` | `7822b42914883107c4c1520f8c14d845189949fc` | 186 lines | `TEST_ROLE_PROFILES`, `DevTestAccess`, `TestRoleProfile` | `src/pages/auth/login.tsx#L23` | TS2307 & TS7006 in `login.tsx` (3 errors total) |
| 9 | `src/components/common/compact-metric.tsx` | `f5d44e2c1df3bf7bce1a0615e22730baa385811e` | 51 lines | `CompactMetric`, `CompactMetricProps` | `src/pages/reports/index.tsx#L12` | TS2307 in `reports/index.tsx` |
| 10 | `src/components/ui/textarea.tsx` | `6a7419396658ea0acf15c564bbd4ff2309f93cd0` | 31 lines | `Textarea`, `TextareaProps` | `src/pages/academic/academia/policies-tab.tsx#L21`, `departments-tab.tsx#L21` | Required by Academia sub-tabs |

---

## 3. Untracked Test Suites in `e4a96af` (Reconciling F-015)

The table below catalogs the 11 missing test suites stored in `e4a96af:src/__tests__/`. These 11 suites, combined with the 4 suites on `6eaedf4`, constitute the exact 15 test suites referenced in the 15 October As-Built Report.

| # | Test File Path | Git Blob Hash in `e4a96af` | Lines | Focus & Coverage Area |
| :- | :--- | :--- | :--- | :--- |
| 1 | `src/__tests__/academia-consolidation-and-login-redesign.test.tsx` | `7f12955357bed5c71b291f72f0ed1ed3da471e3c` | 385 | Tests Academia 4-tab consolidation, routing, and redesigned login flows |
| 2 | `src/__tests__/academic-enrollment-removal.test.tsx` | `1bccd307c3bd1666854a60e0d1d576257bc54f45` | 184 | Tests removal of legacy fragmented academic enrollment route and redirects |
| 3 | `src/__tests__/audit-removal-and-focus-styling.test.tsx` | `5b6bacd1bee0f10cea044f015ce7d8f04fe99835` | 240 | Tests audit navigation routing, focus-visible styles, and modal focus traps |
| 4 | `src/__tests__/gate-and-bulk-import-remediation.test.ts` | `85d10ba401b33bd390411a63b9e29ee39f3561f3` | 412 | Tests gate terminal clock logic, scan deduplication, and CSV bulk import validation |
| 5 | `src/__tests__/hod-staff-filter-and-capture-stability.test.tsx` | `399fa183c37350802e151e7f818abe0f30e3ecbc` | 328 | Tests HOD department staff filtering and attendance capture error boundary recovery |
| 6 | `src/__tests__/lecturers-and-staff-registry-refinements.test.tsx` | `67627320d008c74f249d4cda578be6daab5112d1` | 390 | Tests lecturer and staff registry CRUD, role assignments, and link modals |
| 7 | `src/__tests__/remediation-acceptance.test.ts` | `3e1d2babaef39565ec52eb4de78459abfce770e9` | 465 | End-to-end acceptance tests for the 15 October UI/UX remediation milestone |
| 8 | `src/__tests__/sessions-and-cleanup.test.tsx` | `13e270d4d73e37614695b4662355091368ef82f9` | 315 | Tests session scheduling, active session filters, and modal cleanup on unmount |
| 9 | `src/__tests__/sessions-export-courses-reports-refinements.test.tsx` | `68fc8c430a04135f627e8a3e79a356c5001fbca0` | 450 | Tests attendance CSV export, course offering filtering, and report charts |
| 10 | `src/__tests__/students-registry-refinements.test.tsx` | `67c3d1124caf51a544f90c1f82b2146b88860f85` | 390 | Tests student registry search, pagination, capturer badge assignment, and enrollment |
| 11 | `src/__tests__/targeted-login-and-hod-access.test.tsx` | `9326b4b6b26ff551bc2306db73b77d8c4c4748fe` | 349 | Tests role-based login redirections, HOD permissions, and Super Admin step-up gates |

---

## 4. Documentation Asset

| # | File Path | Git Blob Hash in `e4a96af` | Lines | Description |
| :- | :--- | :--- | :--- | :--- |
| 1 | `BCAMS_CURRENT_STATE_REPORT.md` | `1e4234431e64cd49dafd56ac9ff4ea06dfb929d8` | 1,137 | The original 15 October 2026 As-Built Report preserved in untracked stash history |

---

## 5. Recovery Instructions

To restore these files cleanly without modifying any existing tracked files:

```bash
# 1. Switch to the target recovery branch
git checkout -b chunk/c0.2-desktop-reconciled backup/uncommitted-desktop-pre-c0

# 2. Extract untracked assets directly from stash commit e4a96af
git checkout e4a96af -- \
  src/pages/academic/academia/ \
  src/components/common/bulk-import-dialog.tsx \
  src/components/common/compact-metric.tsx \
  src/components/ui/textarea.tsx \
  src/pages/auth/dev-test-access.tsx \
  src/services/geolocation-service.ts \
  src/__tests__/ \
  BCAMS_CURRENT_STATE_REPORT.md

# 3. Verify clean TypeScript compilation
npx tsc --noEmit

# 4. Verify clean Vite production build
npx vite build
```

