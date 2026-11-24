# BCAMS Desktop — ZKTeco Hardware Acceptance & Verification Protocol

> **Current Hardware Status:** `Unverified until hardware`
> 
> Physical biometric optical scanner units are currently pending procurement and delivery. The application architecture and native driver interfaces have been implemented and validated against the unified ZKTeco C SDK (`ZKFinger 10.0`). Physical hardware validation must be executed following this protocol immediately upon delivery of physical scanner units.

---

## 1. Supported Hardware Models

The native driver architecture is model-agnostic and interfaces with the unified **ZKTeco ZKFinger SDK 10.0** family of optical fingerprint sensors. Supported models include:

- **ZKTeco SLK20R** (SilkID optical sensor, USB 2.0)
- **ZKTeco Live20R** (Live fingerprint detection optical sensor)
- **ZKTeco ZK9500** (High-durability optical sensor)
- **ZKTeco ZK4500** (Standard institutional enrollment sensor)

All supported models share the common C dynamic library subsystem (`libzkfp.dll` / `zkfpm.dll`) and export standard ZKFinger 10 minutiae templates (512–2048 bytes).

---

## 2. Windows x64 Prerequisites & Driver Placement

### 2.1 USB Peripheral Drivers
Before connecting the scanner to the Windows x64 host:
1. Run the official vendor installer: `ZKTeco_Fingerprint_Sensor_Driver_x64.exe` (or install via Device Manager using vendor `.inf` files).
2. Connect the scanner to a direct USB 2.0 / USB 3.0 port on the host machine.
3. Open **Device Manager** -> expand **Biometric devices** or **Universal Serial Bus controllers**.
4. Confirm device is recognized without warning icons:
   - Vendor ID (VID): `1B55` or `1B55`
   - Product ID (PID): `0120`, `0124`, or `0440` depending on model.

### 2.2 Native DLL Placement
The desktop runtime (`zkfinger-driver.js`) dynamically searches for the vendor dynamic link libraries in order of precedence:
1. `C:\Windows\System32\libzkfp.dll`
2. `C:\Windows\SysWOW64\libzkfp.dll`
3. `<AppInstallRoot>\resources\native\zkfinger\x64\libzkfp.dll`
4. `<WorkingDir>\native\zkfinger\x64\libzkfp.dll`

Ensure the following 64-bit DLL dependencies are installed in one of the search paths above:
- `libzkfp.dll` (Core fingerprint acquisition and minutiae extraction)
- `zkfp.dll` / `zkfpm.dll` (Matching and registration engine)
- `libzkfpcrypto.dll` (SDK internal cryptography helpers)

---

## 3. Step-by-Step Hardware Acceptance Procedure

### Step 1: Launch Application in Production Hardware Mode
Launch BCAMS Desktop with simulator strictly disabled:
```powershell
# Ensure developer simulator is OFF
$env:BCAMS_DEV_SIMULATOR="0"
npm run electron:preview
```
*Pass Criteria:*
- App starts normally.
- Attempting to force the simulator in production fails with `SECURITY VIOLATION`.

### Step 2: Scanner Device Discovery & Status Check
1. Log into BCAMS Desktop as Super Administrator or HOD.
2. Navigate to **Biometrics Enrollment** (`/enrollment`).
3. Observe the scanner status indicator in the top-right header:
   - *Expected Connected State:* Green badge `"Hardware Scanner Ready"` showing model (e.g., `ZKTeco SLK20R`).
   - *Expected Disconnected State:* Amber/Red badge `"Scanner Disconnected"`.
4. Disconnect USB cable: status must transition immediately to `"Disconnected"`.
5. Reconnect USB cable: status must transition back to `"Ready"` within 2 seconds.

### Step 3: Enrollee Selection & Modal Trigger
1. Select an unenrolled student from the registry table.
2. Click **Enroll Biometrics** button.
3. Verify the enrollment modal opens:
   - Title: `Biometric Fingerprint Enrollment`
   - Progress gauge indicates current active fingers vs institutional threshold.
   - Hand visualizer shows all 10 finger slots (Thumb to Little finger, Left and Right).
   - Confirm **NO** inaccurate hardware notices, fake banners, or blocking consent checkboxes appear.

### Step 4: Three-Presentation Capture Sequence (FR-2.1)
1. Click **Capture** on a finger slot (e.g., *Right Thumb*).
2. Place finger flat on the optical prism:
   - Prompt: `"Capturing Right Thumb — Presentation 1 of 3. Place finger firmly on sensor..."`
   - Green flash on optical sensor.
3. Lift finger and place again:
   - Prompt: `"Sample 1 verified (XX% quality)! Lift finger and place again for Sample 2 of 3..."`
4. Repeat for Presentation 3 of 3.
5. *Pass Criteria:*
   - Three distinct presentations are required before registration synthesis.
   - Sensor LED flashes synchronously on each presentation.

### Step 5: Minimum Quality Enforcement
1. Place finger very lightly, skewed, or on edge to produce low-quality minutiae (< 50 quality).
2. *Pass Criteria:*
   - Capture is rejected immediately.
   - Screen displays exact message:
     `"Fingerprint quality too low (<quality>/100). Please place your finger flat and firmly."`
   - Enrolment is halted and prompts the operator to retry.

### Step 6: Same-Person Duplicate Finger Slot Prevention
1. Complete enrollment for *Right Thumb* (Slot 0).
2. Click **Capture** on *Right Index* (Slot 1).
3. Place the *Right Thumb* again on the scanner.
4. Complete the 3 presentations.
5. *Pass Criteria:*
   - Driver 1:1 matching engine (`match()`) detects cross-slot match.
   - Capture is rejected with exact message:
     `"This finger is already enrolled on another slot."`
   - Slot 1 remains unenrolled.

### Step 7: Backend Envelope Encryption & Audit Verification
1. Enroll legitimate distinct fingers until reaching institutional activation threshold.
2. Click **Save Enrollment**.
3. Inspect backend database record in PostgreSQL:
   ```sql
   SELECT id, person_id, finger_index, status, algorithm, key_id, 
          length(encrypted_template) as ct_len, length(wrapped_key) as wk_len 
   FROM "BiometricTemplate" 
   WHERE person_id = '<target-person-id>';
   ```
4. *Pass Criteria:*
   - `encrypted_template` and `wrapped_key` are non-null binary buffers.
   - Raw plaintext minutiae is nowhere in database rows.
   - Audit log table contains row with `action = 'BIOMETRIC_ENROLL'`, matching actor and subject person IDs.

### Step 8: Client Memory Sanitization
1. Open DevTools in Electron (`Ctrl+Shift+I`).
2. Inspect the React component state or heap snapshot after clicking **Save Enrollment**.
3. *Pass Criteria:*
   - Base64 template strings (`template`) are wiped (`undefined`) from all in-memory finger state objects.

---

## 4. Hardware Acceptance Sign-Off Sheet

| Item | Test Description | Required Result | Hardware Observed | Sign-off |
|---|---|---|---|---|
| **H1** | USB VID/PID recognition | Detected as `1B55:xxxx` | `Pending Hardware` | [ ] |
| **H2** | Plug-and-play dynamic connect/disconnect | Status transitions Ready <-> Disconnected | `Pending Hardware` | [ ] |
| **H3** | 3-sample capture sequence | 3 distinct presentations acquired | `Pending Hardware` | [ ] |
| **H4** | Quality threshold rejection (< 50) | Rejects with guidance message | `Pending Hardware` | [ ] |
| **H5** | Same-person duplicate detection | Rejects matching cross-slot fingers | `Pending Hardware` | [ ] |
| **H6** | Envelope encryption at rest | DEK wrapped with KEK in DB | `Verified in CI/CD` | [x] |
| **H7** | Audit log generation | `BIOMETRIC_ENROLL` entry created | `Verified in CI/CD` | [x] |
| **H8** | Memory wipe after save | Template cleared from client heap | `Verified in CI/CD` | [x] |

*Sign-off Date:* Pending hardware delivery.

