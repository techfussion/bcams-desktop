# @bcams/core — Framework-Agnostic Biometric & Attendance Engine (L13)

Pure TypeScript domain engine for biometric attendance, cryptographic event signing, offline leasing, and outbox synchronization. Zero dependencies on Electron, DOM, or Node-only APIs.

---

## 1. Architectural Ports

All environmental interactions occur exclusively through abstract ports:
- `ClockPort`: Monotonic and wall-clock time, boot session tracking.
- `CryptoPort`: SHA-256 hashing and ECDSA P-256 verification.
- `KeyStorePort`: Strictly sign-only device identity operations and pinned server key access.
- `NetworkPort`: HTTP request/response dispatching.
- `ScannerPort`: Biometric fingerprint capture and template matching abstraction.
- `StoragePort`: Atomic transactional persistence.

---

## 2. Pinned Server Key Provenance & Rotation Specification (Requirement 8)

### 2.1 Key Provenance
- **Algorithm**: ECDSA P-256 (`prime256v1` / `secp256r1`) over SHA-256.
- **Initial Delivery**: The central backend server public key is provisioned into the client device during the initial hardware enrollment ceremony (`/devices/enroll`) or embedded as a build-time institutional configuration (`AUTHORITATIVE_SERVER_PUBLIC_KEY`).
- **Fingerprint Verification**: Devices verify provenance via the 16-character hexadecimal fingerprint (first 16 chars of SHA-256 of DER-encoded SPKI public key, e.g. `0b68-caa7-5a88-af39`).
- **Protection**: The pinned server key is persisted in the main process encrypted SQLite storage and accessible to core via `KeyStorePort.getServerPinnedPublicKey()`.

### 2.2 Zero-Downtime Key Rotation Protocol
To support planned key rotation without disrupting offline edge devices:
1. **24-Hour Overlap Window**: Central server maintains `currentPublicKey`, `previousPublicKey`, and `keyRotatedAt` (`DEFAULT_KEY_ROTATION_OVERLAP_MS = 86,400,000 ms`).
2. **Dual-Signed Rotation Notice**:
   - The server publishes a rotation package signed by **both** the expiring server key and the successor server key.
   - Online clients receive the rotation payload during `POST /sync/checkin`.
3. **Atomic Client Adoption**:
   - Client verifies the transition proof using its existing pinned key.
   - Client stores the successor public key into its secure `KeyStorePort`.
4. **Offline Resilience**:
   - Offline workstations and gate terminals continue operating under existing 7-day signed leases.
   - Upon reconnection, check-in automatically updates the pinned key.
