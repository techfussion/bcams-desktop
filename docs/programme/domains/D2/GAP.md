# D2 Gap Analysis: Desktop Accounts, Authorization & Devices

## 1. Domain Overview & Scope
Run D2 covers:
1. **HOD and Super Admin Capturer Management**:
   - Both HOD and Super Admin can designate (grant) Session Capturer capability on active eligible students.
   - For HOD, eligible students are strictly restricted to the HOD's department (`student.departmentId === user.departmentId`).
   - Both HOD and Super Admin can issue one-time 12-character activation/reset codes for capturers.
   - ONLY Super Admin can revoke capturer capability ("revoke for Super Admin").
2. **Access Codes Screen Scoping**:
   - Single issue dialog and bulk issue options must offer:
     - `LECTURER` ("Lecturer")
     - `STAFF` ("Staff")
     - `CAPTURER` ("Session Capturer")
     ONLY. Generic students, HODs, and Super Admins must not be offered on the code-issuing screen.
   - For HOD, bulk and single code issuance are strictly restricted to the HOD's own department.
3. **Sidebar Role Gating & Scoping**:
   - Every sidebar item must have clear, verified role-based visibility.
   - `Academia` navigation item must be visible to both Super Admin and HOD (`isSuperAdmin(user) || isHOD(user)`), allowing HODs direct access to departmental Capturer Management while restricting institutional policies and other departments' HOD assignment.
4. **Device Fleet Management & Gate Terminal Exit PIN**:
   - Device fleet console supports `WORKSTATION`, `GATE_TERMINAL`, and `MOBILE_CAPTURE` device roles.
   - When approving a `GATE_TERMINAL`, the Super Admin MUST be prompted to set a mandatory 6-digit numeric exit PIN, which is passed in `{ exitPin }` to `api.approveDevice(deviceId, { exitPin })`.
   - Device revocation requires Step-Up re-authentication and triggers remote wipe on the edge terminal.
   - Device request signing verified for all device-capability routes.
5. **Removal of Email Leftovers**:
   - Clean up remaining email-centric auth and display artifacts:
     - Login page label: "Username or Staff ID" (not "Email Address or Staff ID").
     - Accounts page: use `username` / `staffNumber` as primary identifier, not `email`.
     - Access codes dialog: identifier placeholder "e.g. matric number, staff ID, or username" without email assumptions.

## 2. Test Plan
- Write comprehensive D2 integration test suite: `src/__tests__/d2-desktop-accounts-devices.test.tsx` verifying:
  1. HOD capturer management (grant within own dept, issue code, no revoke button).
  2. Super Admin capturer management (grant any dept, issue code, revoke button with instant session cancellation).
  3. Code issuing screen offers only `LECTURER`, `STAFF`, and `CAPTURER`.
  4. Sidebar role gating matches permission matrix for Super Admin, HOD, Lecturer, and Capturer.
  5. Gate Terminal approval prompts and passes mandatory exit PIN.
  6. Login and account forms use username/staff ID instead of email.

