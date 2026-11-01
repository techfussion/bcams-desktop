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

    it('proves reboot-then-rollback cannot revive an expired lease reading expiry directly from signed lease (Item 9)', async () => {
      const persistentStorage = new FakeStorage();
      const initialClock = new FakeClock('2026-11-05T10:00:00.000Z', 500000, 'boot-session-alpha');
      const verifierPreReboot = new LeaseVerifier(keyStore, crypto, initialClock, persistentStorage);

      // 1. Initial calibration anchor
      await verifierPreReboot.recordTimeCalibration({
        serverWallClock: '2026-11-05T10:00:00.000Z',
        deviceMonotonicMs: 500000,
        deviceBootId: 'boot-session-alpha',
      });

      // 2. Lease with expiry read directly from signed lease document
      const signedLease = await createSignedLease('WORKSTATION', '2026-11-06T00:00:00.000Z');
      const directExpiryMs = new Date(signedLease.leaseDocument.expiresAt).getTime();
      expect(directExpiryMs).toBe(new Date('2026-11-06T00:00:00.000Z').getTime());

      // 3. Time advances past lease expiry
      initialClock.advanceMonotonic(72000000); // +20 hours
      initialClock.setWallClock('2026-11-06T06:00:00.000Z');

      const preRebootStatus = await verifierPreReboot.evaluateLease(signedLease);
      expect(preRebootStatus.isExpired).toBe(true);
      expect(preRebootStatus.canCapture).toBe(false);

      // 4. Reboot occurs:
      // - New boot ID
      // - Monotonic clock resets to 1,000 ms
      // - OS wall clock rolled back to 2026-10-20T00:00:00.000Z
      const rebootClock = new FakeClock('2026-10-20T00:00:00.000Z', 1000, 'boot-session-beta');
      const verifierPostReboot = new LeaseVerifier(keyStore, crypto, rebootClock, persistentStorage);

      // 5. Evaluate lease post-reboot
      const postRebootStatus = await verifierPostReboot.evaluateLease(signedLease);

      // Trusted time high-water mark survives reboot: lease CANNOT be revived
      expect(postRebootStatus.isExpired).toBe(true);
      expect(postRebootStatus.canCapture).toBe(false);
      expect(postRebootStatus.clockRollbackDetected).toBe(true);
      expect(postRebootStatus.trustedTimeMs).toBeGreaterThanOrEqual(directExpiryMs);
      expect(postRebootStatus.rejectionReason).toContain('Offline lease has expired');
    });

    it('proves clock rolled back after reboot before expiry is monotonically advanced past expiry by elapsed monotonic time (Item 12)', async () => {
      const persistentStorage = new FakeStorage();
      const bootAClock = new FakeClock('2026-11-01T10:00:00.000Z', 100000, 'boot-session-a');
      const verifierA = new LeaseVerifier(keyStore, crypto, bootAClock, persistentStorage);

      // 1. Calibration anchor established at 10:00
      await verifierA.recordTimeCalibration({
        serverWallClock: '2026-11-01T10:00:00.000Z',
        deviceMonotonicMs: 100000,
        deviceBootId: 'boot-session-a',
      });

      // 2. Active lease expiring in 2 hours at 12:00
      const signedLease = await createSignedLease('WORKSTATION', '2026-11-01T12:00:00.000Z');
      const expiryMs = new Date('2026-11-01T12:00:00.000Z').getTime();

      // Device runs until 11:00 (1 hour before expiry). Lease is still active.
      bootAClock.advanceMonotonic(3600000); // +1 hour
      bootAClock.setWallClock('2026-11-01T11:00:00.000Z');
      const preRebootStatus = await verifierA.evaluateLease(signedLease);
      expect(preRebootStatus.isValid).toBe(true);
      expect(preRebootStatus.isExpired).toBe(false);
      expect(preRebootStatus.canCapture).toBe(true);

      // 3. Device reboots at 11:00 (BEFORE expiry).
      // On reboot, attacker maliciously rolls the OS wall clock back to 09:00:00 (before lease was even issued!).
      const rebootClock = new FakeClock('2026-11-01T09:00:00.000Z', 1000, 'boot-session-b');
      const verifierB = new LeaseVerifier(keyStore, crypto, rebootClock, persistentStorage);

      // Immediately upon reboot: HWM clamps time to at least 11:00 (persisted HWM).
      // Wall clock 09:00 is detected as rollback.
      const initialRebootStatus = await verifierB.evaluateLease(signedLease);
      expect(initialRebootStatus.clockRollbackDetected).toBe(true);
      expect(initialRebootStatus.trustedTimeMs).toBeGreaterThanOrEqual(new Date('2026-11-01T11:00:00.000Z').getTime());
      // Not yet expired at 11:00
      expect(initialRebootStatus.isExpired).toBe(false);

      // 4. Device runs offline in session B for 1.5 hours (5,400,000 ms).
      // Real elapsed time is 11:00 + 1.5h = 12:30 (PAST the 12:00 expiry).
      // Malicious wall clock now only reaches 10:30 (which looks before 12:00!).
      rebootClock.advanceMonotonic(5400000);
      rebootClock.setWallClock('2026-11-01T10:30:00.000Z');

      // 5. Evaluate lease: Monotonic estimator advances trusted time to 12:30
      const advancedStatus = await verifierB.evaluateLease(signedLease);

      expect(advancedStatus.trustedTimeMs).toBeGreaterThan(expiryMs);
      expect(advancedStatus.isExpired).toBe(true);
      expect(advancedStatus.canCapture).toBe(false);
      expect(advancedStatus.rejectionReason).toContain('Offline lease has expired');
    });

    it('proves KeyStorePort is strictly sign-only with no private key getter', () => {
      // Static typing and runtime check: getDevicePrivateKey must not exist
      expect((keyStore as any).getDevicePrivateKey).toBeUndefined();
      expect(typeof keyStore.sign).toBe('function');
    });
  });
});

