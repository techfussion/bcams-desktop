import { describe, it, expect } from 'vitest';
import {
  verifyTimeAnchor,
  type TimeAnchor,
  evaluateEventTime,
  DEFAULT_DRIFT_THRESHOLD_MS,
} from '../src/clock';
import { FakeCrypto } from '../src/harness/fake-crypto';
import { FakeKeyStore } from '../src/harness/fake-keystore';
import { canonicalJson } from '../src/canonical';

describe('Clock Anchoring & Dual Estimators (C1.6 / SR-008)', () => {
  const crypto = new FakeCrypto();
  const keyStore = new FakeKeyStore();

  it('cryptographically verifies authentic server-signed time anchors', async () => {
    const rawAnchorPayload = {
      anchorId: 'anchor-001',
      serverTime: '2026-10-30T09:00:00.000Z',
      serverTimeMs: 1793350800000,
      deviceMonotonicMs: 5000,
      deviceBootId: 'boot-session-1',
    };

    const serverSignature = await crypto.signP256(
      canonicalJson(rawAnchorPayload),
      'mock-server-private-key'
    );

    const validAnchor: TimeAnchor = {
      ...rawAnchorPayload,
      serverSignature,
    };

    const verified = await verifyTimeAnchor(validAnchor, keyStore, crypto);
    expect(verified).toBe(true);

    // Tampered anchor rejected
    const tamperedAnchor: TimeAnchor = {
      ...validAnchor,
      serverTime: '2026-10-30T10:00:00.000Z', // manipulated time
    };
    const tamperedVerified = await verifyTimeAnchor(tamperedAnchor, keyStore, crypto);
    expect(tamperedVerified).toBe(false);
  });

  it('evaluates consistent clock time within threshold as VERIFIED', () => {
    const baseTimeMs = 1793350800000;
    const anchor: TimeAnchor = {
      anchorId: 'anchor-01',
      serverTime: new Date(baseTimeMs).toISOString(),
      serverTimeMs: baseTimeMs,
      deviceMonotonicMs: 1000,
      deviceBootId: 'boot-1',
      serverSignature: 'sig',
    };

    const result = evaluateEventTime({
      eventClaimedTimeIso: new Date(baseTimeMs + 5000).toISOString(),
      eventMonotonicMs: 6000,
      eventBootId: 'boot-1',
      syncReceiveTimeMs: baseTimeMs + 10000,
      syncDeviceMonotonicMs: 11000,
      syncBootId: 'boot-1',
      activeAnchor: anchor,
    });

    expect(result.integrityStatus).toBe('VERIFIED');
    expect(result.flags).toHaveLength(0);
    expect(result.deltaWallClockMs).toBe(0);
    expect(result.deltaEstimatesMs).toBe(0);
  });

  it('flags WALL_CLOCK_DRIFT_EXCEEDED when host clock diverges > 300s', () => {
    const baseTimeMs = 1793350800000;
    const result = evaluateEventTime({
      eventClaimedTimeIso: new Date(baseTimeMs + 400000).toISOString(), // +400s tampering
      eventMonotonicMs: 5000,
      eventBootId: 'boot-1',
      syncReceiveTimeMs: baseTimeMs + 10000,
      syncDeviceMonotonicMs: 15000,
      syncBootId: 'boot-1',
    });

    expect(result.integrityStatus).toBe('SUSPICIOUS');
    expect(result.flags).toContain('WALL_CLOCK_DRIFT_EXCEEDED');
  });

  it('flags CLOCK_ESTIMATE_DISAGREEMENT when monotonic drift diverges from anchor', () => {
    const baseTimeMs = 1793350800000;
    const anchor: TimeAnchor = {
      anchorId: 'anchor-01',
      serverTime: new Date(baseTimeMs).toISOString(),
      serverTimeMs: baseTimeMs,
      deviceMonotonicMs: 1000,
      deviceBootId: 'boot-1',
      serverSignature: 'sig',
    };

    // Device monotonic counter lagged severely during sleep/hibernate
    const result = evaluateEventTime({
      eventClaimedTimeIso: new Date(baseTimeMs + 10000).toISOString(),
      eventMonotonicMs: 2000, // Only advanced 1s monotonically
      eventBootId: 'boot-1',
      syncReceiveTimeMs: baseTimeMs + 400000, // Sync is 400s later in real time
      syncDeviceMonotonicMs: 3000,
      syncBootId: 'boot-1',
      activeAnchor: anchor,
    });

    expect(result.integrityStatus).toBe('SUSPICIOUS');
    expect(result.flags).toContain('CLOCK_ESTIMATE_DISAGREEMENT');
  });

  it('flags UNVERIFIED when event bootId mismatches sync bootId without an anchor', () => {
    const baseTimeMs = 1793350800000;
    const result = evaluateEventTime({
      eventClaimedTimeIso: new Date(baseTimeMs).toISOString(),
      eventMonotonicMs: 1000,
      eventBootId: 'old-boot-session',
      syncReceiveTimeMs: baseTimeMs + 20000,
      syncDeviceMonotonicMs: 500,
      syncBootId: 'new-boot-session',
      activeAnchor: null,
    });

    expect(result.integrityStatus).toBe('UNVERIFIED');
    expect(result.flags).toContain('BOOT_ID_MISMATCH_NO_ANCHOR');
  });
});

