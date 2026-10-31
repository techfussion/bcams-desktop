import { describe, it, expect } from 'vitest';
import { LeaseVerifier, type SignedLease } from '../src/lease/lease-verifier';
import { PolicyCache, type PolicyRecord } from '../src/lease/policy-cache';
import { FakeClock } from '../src/harness/fake-clock';
import { FakeCrypto } from '../src/harness/fake-crypto';
import { FakeKeyStore } from '../src/harness/fake-keystore';
import { FakeStorage } from '../src/harness/fake-storage';
import { canonicalJson } from '../src/canonical';

describe('Offline Lease & Policy Cache (Decision O2)', () => {
  const clock = new FakeClock('2026-10-30T09:00:00.000Z');
  const crypto = new FakeCrypto();
  const keyStore = new FakeKeyStore('0192a5d4-4a2e-7000-8000-000000000001');
  const storage = new FakeStorage();

  const verifier = new LeaseVerifier(keyStore, crypto, clock);
  const policyCache = new PolicyCache(storage);

  const createSignedLease = async (
    role: string,
    expiresAtIso: string,
    deviceId = '0192a5d4-4a2e-7000-8000-000000000001'
  ): Promise<SignedLease> => {
    const leaseDoc = {
      assignedScope: { departmentId: 'dept-comp-sci', scopeType: 'DEPARTMENT' },
      deviceId,
      deviceRole: role,
      expiresAt: expiresAtIso,
      issuedAt: clock.nowWallClock(),
      serverNonce: 'nonce-abcdef123456',
    };

    const signature = await crypto.signP256(canonicalJson(leaseDoc), 'mock-server-private-key');
    return {
      leaseDocument: leaseDoc,
      serverSignature: signature,
    };
  };

  it('validates authentic server-signed active lease', async () => {
    const activeLease = await createSignedLease(
      'WORKSTATION',
      '2026-11-06T09:00:00.000Z' // 7 days in future
    );

    const status = await verifier.evaluateLease(activeLease);
    expect(status.isValid).toBe(true);
    expect(status.isExpired).toBe(false);
    expect(status.canCapture).toBe(true);
    expect(status.flagLeaseExpired).toBe(false);
  });

  it('enforces role differentiation on expired lease (Decision O2)', async () => {
    // 1. Gate Terminal: continues offline capturing with lease_expired flag
    const expiredGateLease = await createSignedLease(
      'GATE_TERMINAL',
      '2026-10-25T09:00:00.000Z' // In the past
    );
    const gateStatus = await verifier.evaluateLease(expiredGateLease);
    expect(gateStatus.isValid).toBe(true);
    expect(gateStatus.isExpired).toBe(true);
    expect(gateStatus.canCapture).toBe(true);
    expect(gateStatus.flagLeaseExpired).toBe(true);

    // 2. Workstation: blocks new class attendance captures entirely
    const expiredWorkstationLease = await createSignedLease(
      'WORKSTATION',
      '2026-10-25T09:00:00.000Z' // In the past
    );
    const wsStatus = await verifier.evaluateLease(expiredWorkstationLease);
    expect(wsStatus.isValid).toBe(true);
    expect(wsStatus.isExpired).toBe(true);
    expect(wsStatus.canCapture).toBe(false);
    expect(wsStatus.rejectionReason).toContain('requires online renewal');
  });

  it('rejects lease with mismatched deviceId or tampered signature', async () => {
    const foreignLease = await createSignedLease(
      'WORKSTATION',
      '2026-11-06T09:00:00.000Z',
      'other-device-id'
    );
    const foreignStatus = await verifier.evaluateLease(foreignLease);
    expect(foreignStatus.isValid).toBe(false);
    expect(foreignStatus.canCapture).toBe(false);
    expect(foreignStatus.rejectionReason).toContain('does not match local device');

    const tamperedSigLease = {
      ...(await createSignedLease('WORKSTATION', '2026-11-06T09:00:00.000Z')),
      serverSignature: 'invalid-sig',
    };
    const tamperedStatus = await verifier.evaluateLease(tamperedSigLease);
    expect(tamperedStatus.isValid).toBe(false);
    expect(tamperedStatus.rejectionReason).toContain('Invalid lease cryptographic signature');
  });

  it('caches versioned policies and reports current versions', async () => {
    storage.clear();

    const policy: PolicyRecord = {
      id: 'pol-1',
      type: 'ATTENDANCE_RULES',
      version: 3,
      config: { thresholdPercent: 75, geofenceRadiusMeters: 50 },
      updatedAt: clock.nowWallClock(),
    };

    await policyCache.storePolicy(policy);

    const fetched = await policyCache.getPolicy('ATTENDANCE_RULES');
    expect(fetched?.version).toBe(3);
    expect(fetched?.config.thresholdPercent).toBe(75);

    expect(await policyCache.getPolicyVersion('ATTENDANCE_RULES')).toBe(3);
    expect(await policyCache.getPolicyVersion('NON_EXISTENT')).toBe(0);
  });

  describe('Trusted Time & Clock Rollback Protection (Requirement 8)', () => {
    it('evaluates lease against trusted time and blocks rollback attacks', async () => {
      const rollbackStorage = new FakeStorage();
      const rollbackClock = new FakeClock('2026-11-05T12:00:00.000Z', 1000000, 'boot-session-1');
      const rollbackVerifier = new LeaseVerifier(keyStore, crypto, rollbackClock, rollbackStorage);

      // 1. Initial calibration anchor established at 2026-11-05T12:00:00.000Z
      await rollbackVerifier.recordTimeCalibration({
        serverWallClock: '2026-11-05T12:00:00.000Z',
        deviceMonotonicMs: 1000000,
        deviceBootId: 'boot-session-1',
      });

      // Lease expires at 2026-11-06T00:00:00.000Z
      const lease = await createSignedLease('WORKSTATION', '2026-11-06T00:00:00.000Z');

      // Valid on 2026-11-05
      const status1 = await rollbackVerifier.evaluateLease(lease);
      expect(status1.isValid).toBe(true);
      expect(status1.isExpired).toBe(false);
      expect(status1.canCapture).toBe(true);
      expect(status1.clockRollbackDetected).toBe(false);

      // Advance monotonic time by 20 hours (72,000,000 ms) -> time is now 2026-11-06T08:00:00.000Z (expired)
      rollbackClock.advanceMonotonic(72000000);
      rollbackClock.setWallClock('2026-11-06T08:00:00.000Z');

      const statusExpired = await rollbackVerifier.evaluateLease(lease);
      expect(statusExpired.isExpired).toBe(true);
      expect(statusExpired.canCapture).toBe(false);

      // 2. Attack: User rolls back local wall-clock back to 2026-10-15 (trying to revive expired lease)
      rollbackClock.setWallClock('2026-10-15T00:00:00.000Z');

      // Evaluate again: High-water mark + monotonic protection MUST prevent revival
      const statusRollback = await rollbackVerifier.evaluateLease(lease);
      expect(statusRollback.isExpired).toBe(true);
      expect(statusRollback.canCapture).toBe(false);
      expect(statusRollback.clockRollbackDetected).toBe(true);
      expect(statusRollback.rejectionReason).toContain('Offline lease has expired');
    });

    it('proves KeyStorePort is strictly sign-only with no private key getter', () => {
      // Static typing and runtime check: getDevicePrivateKey must not exist
      expect((keyStore as any).getDevicePrivateKey).toBeUndefined();
      expect(typeof keyStore.sign).toBe('function');
    });
  });
});

