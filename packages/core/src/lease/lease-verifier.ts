/**
 * Offline Cryptographic Lease Verifier
 * 
 * Verifies server-signed 7-day offline leases (Decision O2) using the pinned
 * server public key and evaluates terminal operational behavior on expiry.
 */
import type { CryptoPort } from '../ports/crypto.port';
import type { KeyStorePort } from '../ports/keystore.port';
import type { ClockPort } from '../ports/clock.port';
import { canonicalJson } from '../canonical';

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

export interface LeaseStatus {
  isValid: boolean;
  isExpired: boolean;
  canCapture: boolean;
  flagLeaseExpired: boolean;
  rejectionReason?: string;
}

export class LeaseVerifier {
  constructor(
    private readonly keyStore: KeyStorePort,
    private readonly crypto: CryptoPort,
    private readonly clock: ClockPort
  ) {}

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
   * Evaluates lease validity and role-specific operational permissions.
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

    // 3. Expiry check against current wall-clock
    const nowMs = this.clock.nowWallMs();
    const expiresAtMs = new Date(signedLease.leaseDocument.expiresAt).getTime();
    const isExpired = nowMs > expiresAtMs;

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
        };
      } else {
        return {
          isValid: true,
          isExpired: true,
          canCapture: false, // Workstation blocks captures
          flagLeaseExpired: true,
          rejectionReason: 'Offline lease has expired. Workstation requires online renewal.',
        };
      }
    }

    return {
      isValid: true,
      isExpired: false,
      canCapture: true,
      flagLeaseExpired: false,
    };
  }
}

