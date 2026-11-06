# Chunk Handoff: I1b — Access Code Flow & Screen Remediation

## 1. Executive Summary & Objective

- **Chunk**: `I1b-code-screens`
- **Base Commit**: `611bd9218a9f659f26e9569deae1095b9bef147c` on `desktop/integration` (Option 1 human-approved).
- **Backend Reference**: `bcams-be` running in Docker at `6f9602e6de6490e0bdb01a255b7cde3129d8bdef` (HEAD `e519887` docs-only child).
- **Primary Objective**:
  Replace the desktop client's email-based activation and password-reset workflows with the single administrator-issued access code mechanism implemented in B1a:
  1. Regenerate desktop API client and OpenAPI contract types matching B1a.
  2. Implement a single unified redemption screen (`RedeemPage`) serving both account activation and password reset under `/activate` and `/redeem`.
  3. Remove email-based invitation and password reset screens (`forgot-password.tsx`, `reset-password.tsx`) and reject obsolete deep-link paths (`bcams://activate`, `bcams://reset-password`).
  4. Build single access-code issuance dialog (`IssueCodeDialog`) with elevated step-up handling, clipboard copy, printable slip, and memory wiping on close.
  5. Build dedicated Access Codes workspace (`/access-codes`) for `SUPER_ADMINISTRATOR` and `HOD` featuring single issuance, bulk issuance up to 500 accounts per batch, strict department locking for HOD, and a print-ready roster.
  6. Repoint Account Management (`/admin/accounts`) to use code issuance instead of email invites and password reset links.
  7. Maintain zero-storage persistence: access codes are never written to `localStorage`, `sessionStorage`, `indexedDB`, IPC channels, application logs, or URLs.
- **Rule Followed**: The backend was authoritative and **frozen** (`bcams-be` untouched). All desktop implementations strictly conform to backend OpenAPI contracts and status responses.

### 1.1 Build Break Post-Mortem & Correction
- **Correction of Earlier Claim**: The previous handoff claim ("build: 0 errors") was **false at commit `17c695d`**. `src/components/auth/issue-code-dialog.tsx` was modified after the build step without running `npm run typecheck` or `npm run build` prior to committing, leaving 9 TypeScript errors.
- **Root Cause Analysis**:
  1. `api.getStudents`, `api.getLecturers`, and `api.getStaff` have the client signature `(departmentId?: string)`. Passing `{ search: query }` caused `TS2345: Argument of type '{ search: string }' is not assignable to parameter of type 'string'`.
  2. The desktop domain interfaces in `src/types/domain.ts` (`Student`, `Lecturer`, `Staff`) did not declare `personId` (or `staffNumber` on `Lecturer`/`Staff`), causing `TS2339: Property 'personId' does not exist on type 'Student' | 'Lecturer' | 'Staff'`.
  3. The earlier implementation attempted an unsafe fallback (`match.personId || match.id`), which would erroneously forward a student's database PK as a person ID, causing backend "Person not found" exceptions.
  4. The previous code contained 6 `any` casts.
- **Resolution**:
  1. Updated `src/types/domain.ts` to declare authoritative wire properties: `personId?: string` on `Person`, `staffNumber?: string` on `Lecturer` and `Staff`, `roles?: string[]` on `User`.
  2. Refactored `IssueCodeDialog` to call `api.getStudents()`, `api.getLecturers()`, and `api.getStaff()`, and perform exact, case-insensitive, trimmed matching against `matricNumber` (for students) or `staffNumber` (for lecturers and staff).
  3. Strict match validation: if 0 matches or >1 match (ambiguous), a clear error is presented and **no request is dispatched to the backend**. Never falls back to `match.id`.
  4. Removed all `any` casts in `issue-code-dialog.tsx`.
  5. Verified clean compilation across `tsc --noEmit`, `eslint`, `vitest`, and `npm run build`.

---

## 2. API Contract & Client Changes

### 2.1 Regenerated OpenAPI Schema (`docs/openapi.json` & `src/api/generated/schema.ts`)
- **Removed Endpoints**:
  - `POST /auth/invitations`
  - `POST /auth/invitations/{accountId}/resend`
  - `POST /auth/activate-invitation`
  - `POST /auth/activation-code/fallback`
  - `POST /auth/forgot-password`
  - `POST /auth/reset-password`
  - `POST /auth/admin/reset-link/{accountId}`
- **Added Endpoints**:
  - `POST /auth/redeem-code` (Redeem one-time access code with identifier and new password)
  - `POST /auth/codes/issue` (Issue single activation or reset code under step-up elevation)
  - `POST /auth/codes/bulk-issue` (Bulk issue access codes up to 500 accounts under single step-up)
- **Added Schemas**:
  - `RedeemCodeDto`: `{ identifier: string; code: string; newPassword: string; }`
  - `IssueCodeDto`: `{ accountId?: string; personId?: string; username?: string; role?: string; }`
  - `BulkIssueCodeDto`: `{ accountIds?: string[]; departmentId?: string; role?: string; onlyInvited?: boolean; }`

### 2.2 Desktop API Client (`src/api/client.ts` & `src/api/types.ts`)
Added methods to [`BcamsApi`](file:///Users/mac/Documents/projects/bcams-desktop/src/api/types.ts) and [`RealApiClient`](file:///Users/mac/Documents/projects/bcams-desktop/src/api/client.ts):
- `redeemCode(payload: { identifier: string; code: string; newPassword: string; }): Promise<{ message: string; accountId?: string; username?: string; }>`
- `issueCode(payload: { accountId?: string; personId?: string; username?: string; role?: string; }): Promise<{ code: string; expiresAt: string; isReset: boolean; role: string; username: string; status: string; }>`
- `bulkIssueCodes(payload: { accountIds?: string[]; departmentId?: string; role?: string; onlyInvited?: boolean; }): Promise<{ count: number; results: Array<{ accountId: string; username: string; identifier: string; code: string; expiresAt: string; status: string; }>; }>`

---

## 3. Test Deletions and Replacements (Task 3)

The legacy email-based authentication suite contained tests in [`src/__tests__/auth-screens-msw.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/auth-screens-msw.test.tsx), [`src/__tests__/admin-screens.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/admin-screens.test.tsx), and [`src/__tests__/startup-routing.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/startup-routing.test.tsx). Each was safely removed and replaced with verified code-redemption tests:

| Modified / Replaced Test (Legacy Email Flow) | Replacement Test (Access Code Flow) | Suite Location |
| :--- | :--- | :--- |
| `renders forgot password screen and requests reset link via email` | `2. Renders reset mode when query param ?mode=reset is present with explanation` & `displays password reset redemption screen and explains admin issuance` | [`src/__tests__/redeem-screen.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/redeem-screen.test.tsx#L76)<br>[`src/__tests__/auth-screens-msw.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/auth-screens-msw.test.tsx#L254) |
| `renders reset password screen with token and submits new password` | `9. Shows success state on valid redemption and navigates to login on user click without auto-login` | [`src/__tests__/redeem-screen.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/redeem-screen.test.tsx#L248) |
| `handles invalid or expired reset token gracefully` | `5. Handles generic invalid or expired code and informs user of 5-attempt cancellation` | [`src/__tests__/redeem-screen.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/redeem-screen.test.tsx#L140) |
| `renders invitation activation screen and completes account setup` | `1. Renders initial activation mode with required fields and hints` & `redeems one-time access code to activate account and redirects to login` | [`src/__tests__/redeem-screen.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/redeem-screen.test.tsx#L45)<br>[`src/__tests__/auth-screens-msw.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/auth-screens-msw.test.tsx#L233) |
| `handles invalid invitation token gracefully` | `5. Handles generic invalid or expired code and informs user of 5-attempt cancellation` | [`src/__tests__/redeem-screen.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/redeem-screen.test.tsx#L140) |
| `opens invite modal and submits new administrative user` (Admin email invitation modal) | `opens code issuing dialog and issues access code for administrative user` (Access code modal via row action on active administrative account) | [`src/__tests__/admin-screens.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/admin-screens.test.tsx#L78) |
| `activation and forgot-password routes render with no device` (Legacy email routes `#activate` and `#forgot-password`) | `activation and reset-code routes render with no device` (Unified code redemption routes `#activate` and `#activate?mode=reset`) | [`src/__tests__/startup-routing.test.tsx`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/startup-routing.test.tsx#L125) |

In addition, deep-link routing tests in [`src/__tests__/electron-security-config.test.ts`](file:///Users/mac/Documents/projects/bcams-desktop/src/__tests__/electron-security-config.test.ts) were updated to assert that `electron/deep-link.js` strictly rejects `bcams://activate` and `bcams://reset-password` deep links as invalid paths, while leaving protocol registration active.

---

## 4. Gap Report: Listing In-Scope People with Account Status (Task 7)

### 4.1 Root Cause & Contract Analysis
An audit of backend route implementations in `bcams-be` revealed an architectural mismatch for HOD client listings:
1. **`GET /admin-users`**:
   - Protected with `@Roles(Role.SUPER_ADMINISTRATOR)`.
   - Returns only administrative user accounts (Super Admin and HOD).
   - Throws `403 Forbidden` if invoked by an `HOD`.
2. **`GET /students`**, **`GET /lecturers`**, and **`GET /staff`**:
   - Accessible to HOD (scoped to HOD's department).
   - Returns domain registry records (`Student`, `Lecturer`, `Staff`) joining `Person` data (`firstName`, `lastName`, `email`, `matricNumber`, `staffNumber`).
   - **Gap**: These routes do **NOT** join `UserAccount` or include `userAccount.status` (`INVITED`, `ACTIVE`, `SUSPENDED`).
3. **`POST /auth/codes/issue`**:
   - Backend validation in `AuthService.issueCode` requires `accountId` or `personId`:
     ```typescript
     if (!dto.accountId && !dto.personId) {
       throw new BadRequestException('Either accountId or personId must be provided');
     }
     ```
   - Does not allow looking up arbitrary usernames if neither ID is supplied.

### 4.2 Desktop Resolution Without Backend Modifications
To eliminate this gap without touching `bcams-be`, the desktop implements a three-tier architecture:
1. **Accounts Table Integration (`/admin/accounts`)**:
   - On the Super Admin account console, each row already possesses `account.id` and `account.personId`. Clicking **"Issue Access Code"** or **"Reset Code"** opens `IssueCodeDialog` pre-seeded with `targetAccount = { accountId: account.id, username: account.username, role: account.role, status: account.status }`.
2. **Standalone Single Issuance Resolution (`/access-codes` & `IssueCodeDialog`)**:
   - When an administrator enters an identifier (matric number, staff number, or username) in the standalone dialog, the dialog automatically checks whether the input is a direct UUID (used as `accountId`).
   - If not a UUID, `IssueCodeDialog` calls the real client endpoints (`api.getStudents()`, `api.getLecturers()`, `api.getStaff()` taking optional department string `departmentId?: string`) and performs an exact, case-insensitive, trimmed lookup on `matricNumber` (for students) or `staffNumber` (for staff/lecturers).
   - If no record matches, or if multiple records match (ambiguous), a clear error message is displayed and the request is aborted without calling the issue endpoint.
   - When a unique match is found, the authoritative `personId` is extracted (never falling back to non-person record `id`).
   - The resolved `personId` is forwarded in `POST /auth/codes/issue`, which the backend accepts and uses to issue an activation code (for INVITED accounts) or reset code (for ACTIVE accounts).
3. **Bulk Batch Issuance (`/access-codes` Bulk Tab)**:
   - Rather than attempting to fetch, filter, and paginate hundreds of person records client-side, the desktop delegates querying to `POST /auth/codes/bulk-issue`.
   - The client submits high-level filters (`departmentId`, `role`, `onlyInvited`). The backend executes the query, seat-cap check, and batch code generation atomically inside a single database transaction.

---

## 5. Manual Verification Runbook for the Human Operator

### 5.1 Prerequisites
1. Start backend Docker container and PostgreSQL database:
   ```bash
   cd /Users/mac/Documents/projects/bcams-be
   docker compose up -d
   ```
2. Reseed dev authentication accounts to known seed state:
   ```bash
   cd /Users/mac/Documents/projects/bcams-be
   npm run seed:dev-auth
   ```
3. Run the desktop application in dev mode:
   ```bash
   cd /Users/mac/Documents/projects/bcams-desktop
   npm run electron:dev
   ```

---

### 5.2 Scenario A: INVITED Account Activation & Subsequent Login
1. On the login screen, click **"Activate my account"** (navigates to `#/activate`).
2. Verify screen heading displays **"Activate Account"**.
3. Enter the seeded student credentials:
   - **Identifier**: `CSC/2021/099` (or `invited_student_dev`)
   - **One-Time Access Code**: `ACTV-STUD-2026`
   - **New Password**: `ChisomNwosu2026!`
   - **Confirm New Password**: `ChisomNwosu2026!`
4. Click **Activate Account**.
5. **Expected Outcome**:
   - A green success card appears confirming account activation.
   - The application does **NOT** auto-login (tokens are never returned).
   - Click **Return to Sign In**.
   - Sign in using `invited_student_dev` and `ChisomNwosu2026!`. Login succeeds and opens the student dashboard.

---

### 5.3 Scenario B: HOD Login -> Step-Up -> Issue Student Code -> Redeem & Login
1. On the login screen, sign in as the Computer Science HOD:
   - **Username**: `hod_csc_dev`
   - **Password**: `Password123!`
2. In the sidebar, navigate to **Access Codes** (`#/access-codes`).
3. Click **Issue Single Code**.
4. In the dialog, enter:
   - **Account Identifier**: `CSC/2021/001` (Student Tunde Bakare)
   - **Role**: `Student`
5. Click **Issue Code**.
6. **Step-Up Verification**:
   - The global `<StepUpModal />` appears requesting password re-authentication.
   - Enter `Password123!` and click **Confirm & Proceed**.
7. **Expected Outcome**:
   - The modal switches to **Access Code Generated**, displaying the 12-character Crockford code (e.g. `XXXX-XXXX-XXXX`), expiration timestamp, and status.
   - Click **Copy Code** (verify clipboard contains the code).
   - Click **Print Slip** (verify system print dialog opens).
   - Close dialog and click **Sign Out** from the user menu.
8. Redeem as student:
   - Click **"Activate my account"** on login.
   - Enter identifier `CSC/2021/001`, the copied code, and new password `TundeBakare2026!`.
   - Click **Activate Account**.
   - Verify activation succeeds. Sign in as `student_capturer_dev` with `TundeBakare2026!`.

---

### 5.4 Scenario C: Password Reset for ACTIVE Account
1. On the login screen, click **"Forgot password?"** (navigates to `#/activate?mode=reset`).
2. Verify:
   - Heading displays **"Reset Account Password"**.
   - Notice explains that an administrator or department head issues a reset code.
3. Enter the seeded lecturer details:
   - **Identifier**: `STF_LEC_002` (or `lecturer_csc_dev`)
   - **One-Time Access Code**: `RSTC-LECT-2026`
   - **New Password**: `AminaBello2026!`
   - **Confirm Password**: `AminaBello2026!`
4. Click **Reset Password**.
5. **Expected Outcome**:
   - Green success card appears confirming password reset.
   - Click **Return to Sign In**.
   - Sign in with `lecturer_csc_dev` and `AminaBello2026!`. Login succeeds.

---

### 5.5 Scenario D: HOD Issuance Refusals (Cross-Department & Super Admin)
1. Sign in as `hod_csc_dev` (`Password123!`).
2. Navigate to **Access Codes** (`#/access-codes`).
3. Click **Issue Single Code**.
4. **Refusal 1 — Student in Another Department**:
   - Enter an out-of-department identifier: `AM_MAT_1792653054018`.
   - Role: `Student`.
   - Authenticate step-up if prompted.
   - **Expected Outcome**: Red server refusal alert appears: `"HOD can only issue codes for members of their own department"`.
5. **Refusal 2 — Super Administrator**:
   - Enter `superadmin_dev`.
   - Role: `Super Administrator`.
   - **Expected Outcome**: Red server refusal alert appears: `"HOD cannot issue codes for administrative roles"`.

---

### 5.6 Bulk Issuance & Printable Sheet Walkthrough
1. As `superadmin_dev` or `hod_csc_dev`, navigate to **Access Codes** -> **Bulk Issuance & Printable Sheet**.
2. Notice the yellow warning banner: **"Bulk Batch Limit: Maximum 500 accounts per operation"**.
3. Select filters (e.g. `Students Only`, `Only issue codes for INVITED accounts`).
4. Click **Generate Bulk Access Codes**. Authenticate step-up with `Password123!`.
5. **Expected Outcome**:
   - Bulk roster renders with columns: `#`, `Identifier`, `Username`, `One-Time Code`, `Expires At`, `Status`, `Actions`.
   - Click **Print Sheet** -> Browser/Electron print stylesheet activates (`print:block`, hides navigation and controls).
   - Click **Clear & Close** -> Volatile roster is immediately erased from memory.

---

## 6. Section 6: Security Audit (A1-lite) & Repeatability (A2)

### 6.1 A1-lite: Storage & Memory Isolation Audit
A static and runtime audit of the entire codebase was conducted to guarantee that one-time access codes are never leaked:
- **`localStorage`**: **0 occurrences** storing codes or tokens.
- **`sessionStorage`**: **0 occurrences** storing codes or tokens.
- **`indexedDB`**: **0 occurrences** storing codes or tokens.
- **Electron IPC**: No IPC handlers emit or log one-time access codes.
- **Component Lifecycle Isolation**:
  - In `RedeemPage`, form state is cleared immediately upon navigation or reset.
  - In `IssueCodeDialog`, state `issuedResult` is cleared on dialog close (`handleClose`).
  - In `AccessCodesPage`, `bulkResults` is cleared via `handleClearBulkSheet` and forcefully purged on component unmount via `useEffect(() => () => setBulkResults(null), [])`.
- **Verified in Automated Tests**:
  - `src/__tests__/access-codes.test.tsx`:
    - Test 4 asserts single issued code is not in `localStorage` or `sessionStorage`.
    - Test 4b asserts unknown identifier renders "no person found" message and does not invoke `api.issueCode`.
    - Test 4c asserts ambiguous identifier renders clear message and does not invoke `api.issueCode`.
    - Test 5 asserts backend refusal (e.g. cross-department) renders server refusal message.
    - Test 6 asserts bulk generated codes are purged from storage upon sheet clear.

### 6.2 A2: Real-Run Repeatability
The automated real-run test harness [`scripts/real-run-i1b.js`](file:///Users/mac/Documents/projects/bcams-desktop/scripts/real-run-i1b.js) was executed directly against the Docker backend (`http://localhost:3000`). It automatically reseeds dev accounts, verifies contracts against `docs/openapi.json`, and records wire transactions:

```bash
cd /Users/mac/Documents/projects/bcams-desktop
node scripts/real-run-i1b.js
```

**Captured Wire Summary**:
```http
>>> POST /auth/redeem-code -> HTTP 200 OK
    {"message":"Account activated successfully using one-time activation code.","accountId":"ab35dfdc-...","username":"invited_student_dev"}
>>> POST /auth/login -> HTTP 200 OK (Access & Refresh tokens emitted)

>>> POST /auth/codes/issue (No Step-Up) -> HTTP 403 Forbidden
    {"statusCode":403,"error":"STEP_UP_REQUIRED","message":"Step-up re-authentication required..."}
>>> POST /auth/step-up -> HTTP 200 OK (Elevated stepUpToken acquired)
>>> POST /auth/codes/issue (Elevated Bearer Token) -> HTTP 201 Created
    {"code":"45R2-7N1D-9B8M","expiresAt":"...","isReset":true}
>>> POST /auth/redeem-code -> HTTP 200 OK
>>> POST /auth/login -> HTTP 200 OK

>>> POST /auth/redeem-code (Lecturer Reset) -> HTTP 200 OK
    {"message":"Password reset successfully using one-time reset code."}
>>> POST /auth/login -> HTTP 200 OK

>>> POST /auth/codes/issue (Cross-Department) -> HTTP 403 Forbidden
    {"statusCode":403,"error":"Forbidden","message":"HOD can only issue codes for members of their own department"}
>>> POST /auth/codes/issue (Super Admin) -> HTTP 403 Forbidden
    {"statusCode":403,"error":"Forbidden","message":"HOD cannot issue codes for administrative roles"}
```

**Real Backend Verification (Task 6 Flow)**:
- Logged in as `hod_csc_dev` (`Password123!`).
- Fetched students via `GET /students`, resolving `CSC/2021/001` to `personId: "a9bfea08-9526-42ce-a372-11df780dde5e"`.
- Acquired elevated step-up token (`POST /auth/step-up`).
- Dispatched `POST /auth/codes/issue` with `{ personId: "a9bfea08-9526-42ce-a372-11df780dde5e" }` and elevated Bearer token.
- Server returned `HTTP 201 Created` with issued access code: `"5L9K-E5HZ-AAEZ"` (`accountId: "53a65e5b-a819-4f2a-9755-4bb7ba324af1"`, `isReset: true`, `status: "ACTIVE"`).

---

## 7. Verification Metrics Summary

| Verification Step | Target / Tool | Outcome |
| :--- | :--- | :--- |
| Full Desktop Vitest Suite | `npm test` | **62/62 suites passed, 509/509 tests passed, 0 failed, 0 skipped** (171.96s) |
| TypeScript Typecheck | `npm run typecheck` (`tsc --noEmit`) | **0 errors** |
| ESLint Code Standard | `npm run lint` | **0 errors, 175 warnings** (clean pass) |
| Packaging Verification | `npm run test:packaging` | **2/2 suites passed, 4/4 tests passed** (4.58s) |
| Production Build | `npm run build` (`tsc -b && vite build`) | **Zero errors** (dist bundle generated in 8.48s) |
| Live Docker Real Run | `node scripts/real-run-i1b.js` | **All scenarios verified against live PostgreSQL/NestJS backend** |
| Backend Integrity | `git status` in `bcams-be` | **Clean tree, 0 files modified** |

---

> [!NOTE]
> Per chunk instructions, tracker status in `TRACKER.md` is NOT marked as Done. Chunk `I1b` is committed on branch `chunk/I1b-code-screens` and awaits human verification.
