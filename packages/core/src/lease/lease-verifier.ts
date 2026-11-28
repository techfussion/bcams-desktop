/**
 * Offline Cryptographic Lease Verifier
 * 
 * Verifies server-signed 7-day offline leases (Decision O2) using the pinned
 * server public key and evaluates terminal operational behavior on expiry.
 */
import type { CryptoPort } from '../ports/crypto.port.js';
import type { KeyStorePort } from '../ports/keystore.port.js';
import type { ClockPort } from '../ports/clock.port.js';
import type { StoragePort } from '../ports/storage.port.js';
import { canonicalJson } from '../canonical/index.js';

export type DeviceRole = 'GATE_TERMINAL' | 'WORKSTATION' | string;

export interface LeaseDocument {
  assignedScope: {
    departmentId?: string;
    scopeType?: string;
    [key: string]: any;
  };
  deviceId: string;
  deviceRole: DeviceRole;
  expiresAt: string; // ISO-8601
  issuedAt: string;  // ISO-8601
  serverNonce: string;
}

export interface SignedLease {
  leaseDocument: LeaseDocument;
  serverSignature: string;
}

export interface TrustedTimeAnchor {
  serverWallClock: string; // ISO-8601
  deviceMonotonicMs: number;
  deviceBootId: string;
}

export interface TrustedTimeHighWaterMark {
  timestampMs: number;
  monotonicMs: number;
  bootId: string;
}

export interface LeaseStatus {
  isValid: boolean;
  isExpired: boolean;
  canCapture: boolean;
  flagLeaseExpired: boolean;
  clockRollbackDetected?: boolean;
  trustedTimeMs?: number;
  rejectionReason?: string;
}

export class LeaseVerifier {
  constructor(
    private readonly keyStore: KeyStorePort,
    private readonly crypto: CryptoPort,
    private readonly clock: ClockPort,
    private readonly storage?: StoragePort
  ) {}

  /**
   * Persists a server-signed time calibration anchor and advances high-water mark.
   */
  async recordTimeCalibration(anchor: TrustedTimeAnchor): Promise<void> {
    if (!this.storage) return;

    const anchorTimeMs = new Date(anchor.serverWallClock).getTime();
    await this.storage.put<TrustedTimeAnchor>('trusted_time', 'anchor', anchor);

    const existingHwm = await this.storage.get<TrustedTimeHighWaterMark>('trusted_time', 'high_water_mark');
    const newHwmTimestamp = existingHwm ? Math.max(existingHwm.timestampMs, anchorTimeMs) : anchorTimeMs;

    await this.storage.put<TrustedTimeHighWaterMark>('trusted_time', 'high_water_mark', {
      timestampMs: newHwmTimestamp,
      monotonicMs: anchor.deviceMonotonicMs,
      bootId: anchor.deviceBootId,
    });
  }

  /**
   * Computes current trusted time in milliseconds against persisted high-water mark
   * and monotonic elapsed time, strictly preventing time rollback attacks (Item 8).
   */
  async getTrustedTimeMs(): Promise<{ trustedTimeMs: number; isRollbackDetected: boolean }> {
    const currentWallMs = this.clock.nowWallMs();
    const currentMonoMs = this.clock.nowMonotonicMs();
    const currentBootId = this.clock.getBootId();

    if (!this.storage) {
      return { trustedTimeMs: currentWallMs, isRollbackDetected: false };
    }

    const hwm = await this.storage.get<TrustedTimeHighWaterMark>('trusted_time', 'high_water_mark');
    const anchor = await this.storage.get<TrustedTimeAnchor>('trusted_time', 'anchor');

    let estimatedTimeMs = currentWallMs;

    // Project from authenticated anchor using monotonic elapsed time
    if (anchor && anchor.deviceBootId === currentBootId && currentMonoMs >= anchor.deviceMonotonicMs) {
      const elapsedMono = currentMonoMs - anchor.deviceMonotonicMs;
      estimatedTimeMs = new Date(anchor.serverWallClock).getTime() + elapsedMono;
    }

    let trustedTimeMs = estimatedTimeMs;
    let isRollbackDetected = false;

    if (hwm) {
      if (currentBootId === hwm.bootId && currentMonoMs >= hwm.monotonicMs) {
        // Monotonic progression within the same boot session
        const elapsedSinceHwm = currentMonoMs - hwm.monotonicMs;
        const monotonicProjection = hwm.timestampMs + elapsedSinceHwm;
        trustedTimeMs = Math.max(trustedTimeMs, monotonicProjection);
      } else {
        // Reboot or cross-session: time can NEVER move backwards behind persisted HWM timestamp
        trustedTimeMs = Math.max(trustedTimeMs, hwm.timestampMs);
      }

      // Rollback detected if raw local wall clock is behind high-water mark
      if (currentWallMs < hwm.timestampMs) {
        isRollbackDetected = true;
      }
    }

    // Monotonically advance and persist high-water mark
    await this.storage.put<TrustedTimeHighWaterMark>('trusted_time', 'high_water_mark', {
      timestampMs: trustedTimeMs,
      monotonicMs: currentMonoMs,
      bootId: currentBootId,
    });

    return { trustedTimeMs, isRollbackDetected };
  }

  /**
   * Cryptographically verifies the signature over the canonical lease document.
   */
  async verifySignature(signedLease: SignedLease): Promise<boolean> {
    if (!signedLease || !signedLease.leaseDocument || !signedLease.serverSignature) {
      return false;
    }

    const pinnedKey = await this.keyStore.getServerPinnedPublicKey();
    const canonical = canonicalJson(signedLease.leaseDocument);
    return this.crypto.verifyP256(canonical, signedLease.serverSignature, pinnedKey);
  }

  /**
   * Evaluates lease validity and role-specific operational permissions against trusted time.
   */
  async evaluateLease(signedLease: SignedLease | null): Promise<LeaseStatus> {
    if (!signedLease) {
      return {
        isValid: false,
        isExpired: true,
        canCapture: false,
        flagLeaseExpired: false,
        rejectionReason: 'No offline lease found',
      };
    }

    // 1. Signature check
    const isSignatureValid = await this.verifySignature(signedLease);
    if (!isSignatureValid) {
      return {
        isValid: false,
        isExpired: true,
        canCapture: false,
        flagLeaseExpired: false,
        rejectionReason: 'Invalid lease cryptographic signature',
      };
    }

    // 2. Device ID match
    const enrolledDeviceId = await this.keyStore.getDeviceId();
    if (signedLease.leaseDocument.deviceId !== enrolledDeviceId) {
      return {
        isValid: false,
        isExpired: true,
        canCapture: false,
        flagLeaseExpired: false,
        rejectionReason: `Lease deviceId (${signedLease.leaseDocument.deviceId}) does not match local device (${enrolledDeviceId})`,
      };
    }

    // 3. Expiry check against trusted time (monotonic elapsed + persisted high-water mark)
    const { trustedTimeMs, isRollbackDetected } = await this.getTrustedTimeMs();
    const expiresAtMs = new Date(signedLease.leaseDocument.expiresAt).getTime();
    const isExpired = trustedTimeMs > expiresAtMs;

    // 4. Role-specific behavior upon expiry (Decision O2):
    // - Gate Terminal: continues operating offline, but flags captured events as `lease_expired`.
    // - Workstations: blocks new class attendance captures entirely until online renewal.
    const isGate = signedLease.leaseDocument.deviceRole === 'GATE_TERMINAL';

    if (isExpired) {
      if (isGate) {
        return {
          isValid: true,
          isExpired: true,
          canCapture: true, // Gate continues capturing
          flagLeaseExpired: true,
          clockRollbackDetected: isRollbackDetected,
          trustedTimeMs,
        };
      } else {
        return {
          isValid: true,
          isExpired: true,
          canCapture: false, // Workstation blocks captures
          flagLeaseExpired: true,
          clockRollbackDetected: isRollbackDetected,
          trustedTimeMs,
          rejectionReason: 'Offline lease has expired. Workstation requires online renewal.',
        };
      }
    }

    return {
      isValid: true,
      isExpired: false,
      canCapture: true,
      flagLeaseExpired: false,
      clockRollbackDetected: isRollbackDetected,
      trustedTimeMs,
    };
  }
}

