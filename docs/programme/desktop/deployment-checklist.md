# BCAMS Desktop Deployment Checklist (Requirement 6)

This document specifies the institutional deployment checklist and hardware/OS hardening prerequisites for deploying BCAMS Desktop on institutional Workstation and Gate Terminal machines.

---

## 1. Operating System & Kernel Configuration

### 1.1 Disable Windows Fast Startup (Mandatory — Requirement 6 / SR-008)
- **Directive:** Institutional IT administrators **must disable Windows Fast Startup (Hybrid Hibernation)** on all Workstation and Gate Terminal client PCs prior to commissioning.
- **Security & Protocol Rationale:**
  - Windows Fast Startup (enabled by default on Windows 10 and 11) saves kernel session state to `hiberfil.sys` during shutdown instead of executing a cold kernel re-initialization.
  - Under Fast Startup, kernel tick counters and `os.uptime()` persist across shutdown/startup cycles without resetting, preventing the detection of cold reboots and suppressing fresh random `bootId` generation.
  - Disabling Fast Startup guarantees that cold boot cycles reset kernel uptime, properly triggering `ElectronClockPort` boot session rotation and preventing replay of stale monotonic offsets.
- **Enforcement Procedure:**
  - **Command Prompt (Elevated Administrator):**
    ```cmd
    powercfg /h off
    ```
  - **Group Policy (Active Directory / Intune):**
    `Computer Configuration > Administrative Templates > System > Shutdown > Turn on fast startup = Disabled`
  - **Registry Configuration:**
    `HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Power\HiberbootEnabled = 0 (DWORD)`

---

## 2. Cryptographic Storage & Key Protection

### 2.1 OS DPAPI / Keychain Availability (Requirement 10 / L1 / L2)
- BCAMS Desktop wraps all local cryptographic keys (`db.key.enc`, `refresh.token.enc`, `device-key.enc`) using Electron `safeStorage` (Windows DPAPI / macOS Keychain).
- **Service Dependency:** Ensure the `Cryptographic Services` (`CryptSvc`) and `Credential Manager` services are enabled and running.
- **User Account Binding:** Keys are bound to the specific local OS user account that performed enrollment. Switching local OS users or resetting user credentials will lock the database.
- **Zero Key Escrow:** Explicitly note that neither the application vendors nor central servers maintain key escrow. If OS DPAPI credentials become unavailable, the local database cannot be recovered and the device must be re-enrolled.

---

## 3. Network & Edge Fleet Provisioning

### 3.1 Pinned Server Public Key & Machine API Origin (Requirement 3 / C2.R1)
- Packaged production builds read the central API origin strictly from the provisioned machine-level admin-writable file:
  - Windows: `%ProgramData%\BCAMS\api-origin.json`
  - macOS: `/Library/Application Support/BCAMS/api-origin.json`
- Origin must specify an authoritative `https://` endpoint. In-memory `VITE_API_URL` fallbacks are purged in production builds.

### 3.2 Gate Terminal Kiosk Lockdown (Locked Decision L4)
- Gate Terminal runs in full-screen kiosk mode with menus, window navigation, and developer tools disabled.
- Exit requires an Argon2id-verified local Super Administrator PIN.
- Provision Gate Terminals under a restricted, dedicated Windows user account with Shell Launcher or Assigned Access enabled.

