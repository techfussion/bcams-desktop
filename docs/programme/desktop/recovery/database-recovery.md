# BCAMS Desktop — Database Recovery & Key Management Specification

## 1. Threat Model & Key Escrow Architecture
Per Locked Decision L7, L8, and SR-031/SR-036:
- The local SQLite database is encrypted with SQLCipher via `better-sqlite3-multiple-ciphers` using AES-256 in CBC mode (with HMAC-SHA512 per page authentication).
- The database key is a 256-bit cryptographically secure random key (`x'...'` format) generated on first run.
- The raw key is wrapped at rest using the operating system's native hardware/credential protection mechanism (`safeStorage`):
  - macOS: OS Keychain Services (`Apple OS Keychain`)
  - Windows: Data Protection API (`DPAPI`)
  - Linux: Freedesktop Secret Service API (`org.freedesktop.secrets`)
- **ZERO KEY ESCROW EXISTS**:
  - The database encryption key is held strictly by the local OS credential store and is NEVER transmitted to the backend server, never written unencrypted to disk, and never stored in any cloud or institutional key escrow service.
  - If the OS Keychain / DPAPI key store is destroyed, wiped, or corrupted beyond recovery, the local database CANNOT be decrypted by anyone, including BCAMS engineering, institutional administrators, or law enforcement.
  - In the event of catastrophic local key loss, the device must undergo a clean re-enrollment, and attendance data that was not previously pushed to the central server is non-recoverable from the disk artifact.

---

## 2. Database Locked State vs. Genuine File Corruption

### 2.1 DatabaseLockedError (`DATABASE_LOCKED`)
- **Trigger**: Occurs when `safeStorage.decryptString()` fails (e.g. OS Keychain is locked, daemon is not responding, or current user context changed), or when `PRAGMA quick_check` fails on an intact file due to an invalid key unwrap.
- **Invariants**:
  - The database file at `bcams-data.db` is 100% intact and uncorrupted.
  - The database file is **NEVER** moved, renamed, or quarantined to `corrupted/`.
  - The key file `db.key.enc` is **NEVER** regenerated or overwritten.
  - The main process sets state `DATABASE_LOCKED` and reports this to renderer screens via `device:getStatus`.
- **Recovery Procedure**:
  1. Close BCAMS Desktop application.
  2. Unlock the OS Keychain (macOS) or verify current Windows user profile login credentials.
  3. Ensure the OS credential subsystem is healthy and permissions for `BCAMS Desktop` have not been revoked in Keychain Access.
  4. Relaunch BCAMS Desktop. Upon successful OS Keychain unwrap, `EncryptedDatabase.open()` succeeds immediately with zero data loss.

### 2.2 Genuine Header/File Corruption (`DATABASE_CORRUPT`)
- **Trigger**: Occurs strictly when the file is genuinely truncated (< 4096 bytes) or page 1 contains all-zero bytes (file destruction/zeroing).
- **Invariants**:
  - Only genuine file corruption triggers auto-quarantine when `autoQuarantine: true` is configured.
  - The corrupted database file is atomically renamed and moved to `userData/corrupted/bcams-data.corrupted.<timestamp>.db`.
  - A fresh, empty encrypted database is initialized.
- **Recovery Procedure**:
  1. Inspect `userData/corrupted/` to preserve forensic evidence.
  2. The fresh database initializes with version 0.
  3. Device initiates the self-rebaseline protocol: requests last acknowledged sequence number and hash from the central server (`DEVICE_SELF_REBASELINE` audit logged).
  4. Reference tables (departments, students, staff, policies) are repopulated on next sync pull.

---

## 3. Online Atomic Backup & Retention Pruning
- Backups are created prior to schema migrations and maintenance using SQLite's online atomic backup mechanism:
  ```sql
  VACUUM INTO 'path/to/backup.bak';
  ```
- **Encryption Invariant**:
  - `VACUUM INTO` on an active SQLCipher database produces an encrypted database file with the identical page cipher and key.
  - The backup file does NOT contain the plaintext SQLite magic header (`SQLite format 3\0`) and cannot be opened without the 256-bit SQLCipher key.
- **Retention Pruning**:
  - Backups in `userData/backups/` are automatically pruned by `purgeOldBackups()`.
  - Per Decision O7, backups older than 30 days are automatically deleted on startup.

---

## 4. Emergency Unsynced Event Export Authorization
When a device cannot sync over the network and requires manual event extraction:
- Handler: `db:exportUnsyncedEvents`
- Gating Rules:
  - **Gate Terminals**: Requires local Administrator PIN verification (`adminPin`).
  - **Workstations**: Requires Super Admin step-up authorization token (`stepUpToken`).
- **Step-Up Verification**:
  1. Cryptographic Structure: 3-part JWT (`header.payload.signature`) with non-empty signature. Unsecured tokens (`alg: none`) are strictly rejected.
  2. Expiration: Token `exp` and `stepUpUntil` claims must be in the future.
  3. Role Enforcement: Must carry role `SUPER_ADMIN`.
  4. User Binding: Token account ID (`accountId`, `sub`, or `id`) must match the active desktop session user.
- **Output Container**:
  - Main-process chosen destination under `userData/exports/`.
  - AES-256-GCM encrypted payload derived via PBKDF2-SHA256 with 600,000 iterations.

