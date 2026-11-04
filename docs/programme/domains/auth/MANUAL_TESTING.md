# BCAMS Desktop — Authentication Manual Testing Runbook

This runbook guides an operator or QA tester through validating every authentication workflow in the BCAMS Electron desktop app against the Dockerized backend in under 10 minutes.

---

## 1. Environment & Prerequisites

1. **Docker Backend & Database Running**:
   - Ensure `bcams-backend` is healthy and listening on port `3000`:
     ```bash
     curl -i http://localhost:3000/health
     # Expected: HTTP 200 OK {"status":"ok",...}
     ```
   - Ensure PostgreSQL is healthy on `5432`.
2. **Seeded Known Credentials**:
   - Super Administrator:
     - Username: `superadmin_dev`
     - Password: `Password123!`
     - Role: `SUPER_ADMINISTRATOR`
     - Base32 TOTP Secret: `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`
   - Head of Department (HOD):
     - Username: `hod_csc_dev`
     - Password: `Password123!`
     - Department: `Computer Science` (CSC)
     - Role: `HOD`
   - Lecturer:
     - Username: `lecturer_csc_dev`
     - Password: `Password123!`
     - Role: `LECTURER`
3. **Generating TOTP Codes on the Fly**:
   - To get an immediate 6-digit code for `superadmin_dev` from terminal:
     ```bash
     docker exec bcams-backend node dist/cli/print-totp.js --username superadmin_dev
     ```
   - Or add `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP` into your authenticator app (Google Authenticator, Microsoft Authenticator, 1Password).
4. **Launch the Desktop Application**:
   ```bash
   cd bcams-desktop
   npm run electron:dev
   ```

---

## 2. Test Flow 1: Super Admin Login with MFA TOTP (Time: 1.5 min)

1. **Open Login Screen**:
   - Verify the login page opens at `#/login`.
   - Verify the form has:
     - "Email Address or Staff ID" field
     - "Password" field
     - "Sign In" button
2. **Submit Credentials**:
   - In "Email Address or Staff ID", enter: `superadmin_dev`
   - In "Password", enter: `Password123!`
   - Click **Sign In**.
3. **MFA Challenge Display**:
   - Expected UI: The form smoothly transitions to the MFA Challenge prompt:
     - Title: "Two-Factor Authentication"
     - Subtitle: "Enter the 6-digit code from your authenticator app"
     - Input field for 6 digits.
4. **Submit TOTP**:
   - Obtain current code: `docker exec bcams-backend node dist/cli/print-totp.js --username superadmin_dev`
   - Enter the 6-digit code (e.g. `123456`).
   - Click **Verify & Continue**.
5. **Expected Outcome**:
   - Login succeeds immediately.
   - User is redirected to `/admin` or dashboard.
   - User profile badge displays `superadmin_dev` with role `SUPER_ADMINISTRATOR`.
   - Main process `TokenManager` securely holds the access token in memory (zero tokens written to `localStorage` or disk unencrypted).

---

## 3. Test Flow 2: Step-Up Re-Authentication for Critical Actions (Time: 2 min)

1. **Navigate to Sensitive Action**:
   - As logged-in `superadmin_dev`, navigate to **System Settings** or **Audit Logs** (`#/admin/audit-logs` or `#/admin/devices`).
   - Click **Export Audit Logs** (or click **Revoke** on any enrolled edge device).
2. **Step-Up Modal Appears**:
   - Expected UI: A modal dialog appears:
     - Heading: "Step-Up Re-Authentication"
     - Action title: "Export Sensitive Ledger" or "Revoke Edge Device"
     - Password input: "Current Password"
     - MFA input: "MFA Authenticator Code"
3. **Verify Rejection of Wrong Password**:
   - Enter password: `WrongPassword123!`
   - Enter current TOTP code.
   - Click **Confirm & Proceed**.
   - Expected UI Error: Red alert showing the exact backend error message:
     `Re-authentication failed: incorrect password`
4. **Submit Valid Step-Up Credentials**:
   - Enter password: `Password123!`
   - Enter fresh TOTP code (or wait for new code if previous was just consumed).
   - Click **Confirm & Proceed**.
5. **Expected Outcome**:
   - Modal closes automatically.
   - Backend grants step-up claims and returns `{ stepUpToken, expiresAt }`.
   - Elevated token is automatically stored in `TokenManager.accessToken`.
   - The original sensitive action executes seamlessly and completes with 200 OK.
   - For the next 5 minutes, sensitive administrative actions execute without re-prompting.

---

## 4. Test Flow 3: MFA Enrollment for Staff / HOD (Time: 2.5 min)

1. **Sign Out**:
   - Click user avatar in upper right -> select **Sign Out**.
2. **Login as HOD without MFA**:
   - Username: `hod_csc_dev`
   - Password: `Password123!`
   - Click **Sign In**.
   - Log in succeeds directly into the HOD dashboard.
3. **Trigger MFA Enrollment**:
   - Navigate to **Account Settings** -> **Security** (or open MFA setup modal).
4. **Step 1: Scan Authenticator QR Code**:
   - Expected UI:
     - QR code image is rendered **locally** using client-side `qrcode` engine (zero external network requests to third-party QR services).
     - Text below displays: "Or enter key manually:" with the base32 secret key displayed in a copyable mono badge.
5. **Step 2: Emergency Recovery Codes**:
   - Expected UI:
     - A 2-column grid displaying **exactly 10 recovery codes** (e.g. `REC-001` through `REC-010`).
     - "Copy Codes" button copies all 10 codes newline-separated to system clipboard.
     - A required acknowledgement checkbox:
       `[ ] I have saved these 10 recovery codes in a safe place`
6. **Enforce Saved Acknowledgement**:
   - Enter a 6-digit TOTP code from your authenticator app matching the secret.
   - Leave checkbox **unchecked**.
   - Observe the **Verify & Enable MFA** button remains **disabled**.
7. **Complete Enrollment**:
   - Check the checkbox: `[x] I have saved these 10 recovery codes in a safe place`.
   - Observe button becomes enabled.
   - Click **Verify & Enable MFA**.
8. **Expected Outcome**:
   - Backend responds 200 OK with `{ message: "MFA successfully enabled on account" }`.
   - Modal closes and displays a success toast: "Multi-Factor Authentication enabled".
   - Save at least one recovery code from the list for Flow 4.

---

## 5. Test Flow 4: Login with Emergency Recovery Code (Time: 1.5 min)

1. **Sign Out & Challenge**:
   - Click Sign Out.
   - Enter `hod_csc_dev` and `Password123!`.
   - Click **Sign In**.
   - Observe the MFA prompt appears (confirming MFA is now active for this account).
2. **Switch to Recovery Code**:
   - Click **"Use an emergency recovery code instead"**.
   - An input field appears: "Enter 10-character recovery code".
3. **Submit Recovery Code**:
   - Enter one of the 10 codes saved from Flow 3 (e.g. `E84B4A6B9C`).
   - Click **Verify & Sign In**.
4. **Expected Outcome**:
   - Login succeeds with 200 OK.
   - User is routed into their session.
   - The backend burns the used code and records `MFA_RECOVERY_USED` in the audit log.
5. **Verify Single-Use Invariant (Replay Protection)**:
   - Sign out immediately.
   - Attempt to log in again using the **exact same** recovery code.
   - Expected UI Error: `401 Unauthorized: Invalid MFA TOTP or recovery code`.

---

## 6. Test Flow 5: Silent Token Refresh & Grace Window (Time: 1 min)

1. **Continuous Operation**:
   - Stay logged in while performing ordinary tasks (browsing courses, viewing rosters).
2. **Background Rotation**:
   - In Electron DevTools console (`Cmd+Opt+I` or `Ctrl+Shift+I`):
     - Every 15 minutes before access token expiry, the main-process `TokenManager` automatically contacts `/auth/refresh`.
     - A new `accessToken` and `refreshToken` are rotated in place.
     - The user session is never interrupted.
3. **Grace Window Concurrency**:
   - If two windows or in-flight API requests trigger rotation simultaneously:
     - The first request consumes the refresh token and stores the new family pair.
     - The second request arrives within the 15-second grace window: backend returns `{ accessToken }` without a new refresh token.
     - `TokenManager` updates the memory access token, preserves the disk refresh token, and does NOT log out the user.

---

## 7. Test Flow 6: Fail-Closed Stolen Token / Reuse Detection (Time: 1.5 min)

1. **Simulate Token Reuse (Replay Attack)**:
   - When a revoked or duplicate refresh token is presented beyond the 15s grace window, backend detects reuse.
   - Backend returns `401 Unauthorized`:
     `Refresh token reuse detected: entire token family revoked`
2. **Expected Desktop Behavior**:
   - `TokenManager` immediately purges in-memory `accessToken` and removes `refresh.token.enc` from disk via `safeStorage`.
   - Emits `auth:sessionExpired` to renderer.
   - Desktop app displays a clean modal / banner: "Your session has expired or was terminated. Please sign in again."
   - User is redirected to `/login` without application crash or unhandled promise rejection.

---

## 8. Verification Matrix & Checklist

| Flow # | Description | Expected Status | Checked |
|---|---|---|---|
| 1 | Super Admin Login with TOTP | 200 OK, session established | [ ] |
| 2 | Step-Up Re-Authentication | 403 `STEP_UP_REQUIRED` $\to$ 200 OK elevated | [ ] |
| 3 | MFA Enrollment with Local QR & 10 Codes | QR rendered locally, 10 codes, ack required | [ ] |
| 4 | Recovery Code Login & Single-Use Burn | 200 OK first use $\to$ 401 on replay | [ ] |
| 5 | Token Refresh Grace Window | Transparent update, no logout | [ ] |
| 6 | Token Reuse Revocation | Fail-closed purge, redirect to `/login` | [ ] |
