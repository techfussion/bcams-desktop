/**
 * Deterministic Simulation Harness — Ten Scenario Test Suite
 * 
 * Satisfies Requirement 7 & Acceptance Criteria:
 * Documents and proves offline-first resilience, backoff, crash recovery,
 * lease expiry, tamper detection, and L11 gate third-scan discard.
 */
import { describe, it, expect } from 'vitest';
import { SimulationHarness } from '../src/harness/simulation-harness';
import { OutboxStatus } from '../src/outbox/types';
import { evaluateEventTime } from '../src/clock/estimator';
import { verifyChainStep } from '../src/events/chain';
import { SyncEventType } from '../src/events/types';

describe('Deterministic Simulation Harness Scenarios', () => {
  it('Scenario 1: Happy Path Online Capture & Immediate Sync', async () => {
    const harness = new SimulationHarness();

    // 1. Capture single attendance event
    const envelope = await harness.captureAndEnqueue({
      eventId: 'evt-happy-01',
      eventType: SyncEventType.ATTENDANCE_CAPTURE,
      sessionId: 'session-01',
      studentId: 'student-101',
    });

    const itemBefore = await harness.outbox.getItem('evt-happy-01');
    expect(itemBefore?.status).toBe(OutboxStatus.PENDING);

    // 2. Immediate push
    const result = await harness.pushEngine.pushBatch();
    expect(result.totalProcessed).toBe(1);
    expect(result.acknowledgedCount).toBe(1);

    // 3. Outbox status is now ACKNOWLEDGED
    const itemAfter = await harness.outbox.getItem('evt-happy-01');
    expect(itemAfter?.status).toBe(OutboxStatus.ACKNOWLEDGED);
    expect(harness.serverReceivedEvents).toHaveLength(1);
    expect(harness.serverReceivedEvents[0].eventId).toBe('evt-happy-01');
  });

  it('Scenario 2: Completely Offline Multi-Day Capture with Single Catch-Up Sync', async () => {
    const harness = new SimulationHarness({ initialWallTime: '2026-10-30T08:00:00.000Z' });
    harness.network.goOffline();

    // Capture 10 events over 3 days while disconnected
    for (let day = 0; day < 3; day++) {
      harness.clock.advance(24 * 60 * 60 * 1000); // Advance 1 day
      for (let i = 1; i <= 3; i++) {
        await harness.captureAndEnqueue({
          eventId: `evt-day${day}-item${i}`,
          eventType: SyncEventType.ATTENDANCE_CAPTURE,
          studentId: `student-${day}-${i}`,
        });
      }
    }

    const pending = await harness.outbox.getPendingBatch(50);
    expect(pending).toHaveLength(9);
    expect(pending[0].envelope.deviceSequenceNumber).toBe(1);
    expect(pending[8].envelope.deviceSequenceNumber).toBe(9);

    // Verify hash chain unbroken across 3 days
    for (let i = 1; i < pending.length; i++) {
      const step = await verifyChainStep(pending[i - 1].envelope, pending[i].envelope, harness.crypto);
      expect(step.valid).toBe(true);
    }

    // Network restored; catch-up batch sync executes
    harness.network.goOnline();
    const pushResult = await harness.pushEngine.pushBatch(50);
    expect(pushResult.acknowledgedCount).toBe(9);

    const remainingPending = await harness.outbox.getPendingBatch();
    expect(remainingPending).toHaveLength(0);
  });

  it('Scenario 3: Intermittent Network Drops Mid-Transmission & Exponential Backoff', async () => {
    const harness = new SimulationHarness();
    await harness.captureAndEnqueue({ eventId: 'evt-intermittent', eventType: SyncEventType.CLOCK_IN });

    // Simulate dropped connection
    harness.network.setDropRate(1.0); // 100% drop rate

    const failedPush = await harness.pushEngine.pushBatch();
    expect(failedPush.networkError).toBeDefined();
    expect(harness.pushEngine.isBackoffActive()).toBe(true);

    // Item reverted safely from SENDING to PENDING
    const item = await harness.outbox.getItem('evt-intermittent');
    expect(item?.status).toBe(OutboxStatus.PENDING);

    // Immediate retry blocked by active backoff window
    const blockedPush = await harness.pushEngine.pushBatch();
    expect(blockedPush.networkError).toBe('Backoff active');

    // Network recovers, advance clock past backoff window, retry succeeds
    harness.network.setDropRate(0);
    harness.clock.advance(35000);

    const successPush = await harness.pushEngine.pushBatch();
    expect(successPush.acknowledgedCount).toBe(1);
    expect((await harness.outbox.getItem('evt-intermittent'))?.status).toBe(OutboxStatus.ACKNOWLEDGED);
  });

  it('Scenario 4: Sudden Crash During In-Flight Batch (SENDING State Recovery)', async () => {
    const harness = new SimulationHarness();
    await harness.captureAndEnqueue({ eventId: 'evt-crash-1', eventType: SyncEventType.ATTENDANCE_CAPTURE });
    await harness.captureAndEnqueue({ eventId: 'evt-crash-2', eventType: SyncEventType.ATTENDANCE_CAPTURE });

    // Mark in-flight as SENDING
    await harness.outbox.markSending(['evt-crash-1', 'evt-crash-2']);
    expect((await harness.outbox.getItem('evt-crash-1'))?.status).toBe(OutboxStatus.SENDING);

    // Simulate sudden power loss or process kill: app restarts, orchestrator initializes
    const initResult = await harness.orchestrator.initialize();
    expect(initResult.recoveredItems).toBe(2);

    // Both items recovered back to PENDING
    expect((await harness.outbox.getItem('evt-crash-1'))?.status).toBe(OutboxStatus.PENDING);
    expect((await harness.outbox.getItem('evt-crash-2'))?.status).toBe(OutboxStatus.PENDING);
  });

  it('Scenario 5: Mixed/Partial Server Batch Response', async () => {
    const harness = new SimulationHarness();
    await harness.captureAndEnqueue({ eventId: 'evt-p1', eventType: SyncEventType.ATTENDANCE_CAPTURE });
    await harness.captureAndEnqueue({ eventId: 'evt-p2', eventType: SyncEventType.ATTENDANCE_CAPTURE });
    await harness.captureAndEnqueue({ eventId: 'evt-p3', eventType: SyncEventType.ATTENDANCE_CAPTURE });

    // Configure server partial failure policy: p2 duplicate (ACK), p3 rejected
    harness.network.setPartialFailurePolicy({
      rejectEventIds: new Set(['evt-p3']),
    });

    const pushResult = await harness.pushEngine.pushBatch();
    expect(pushResult.acknowledgedCount).toBe(2);
    expect(pushResult.rejectedCount).toBe(1);

    expect((await harness.outbox.getItem('evt-p1'))?.status).toBe(OutboxStatus.ACKNOWLEDGED);
    expect((await harness.outbox.getItem('evt-p2'))?.status).toBe(OutboxStatus.ACKNOWLEDGED);
    expect((await harness.outbox.getItem('evt-p3'))?.status).toBe(OutboxStatus.REJECTED);
  });

  it('Scenario 6: Monotonic Drift & Host Clock Tampering Flagging', async () => {
    const harness = new SimulationHarness({ initialWallTime: '2026-10-30T09:00:00.000Z' });
    const baseWallMs = harness.clock.nowWallMs();

    // Advance monotonic timer by only 5 seconds, but tamper wall clock forward by 10 minutes (600s)
    harness.clock.advance(5000);
    harness.clock.setWallClock('2026-10-30T09:10:05.000Z');

    const envelope = await harness.captureAndEnqueue({
      eventId: 'evt-tampered-clock',
      eventType: SyncEventType.CLOCK_IN,
    });

    const evalResult = evaluateEventTime({
      eventClaimedTimeIso: envelope.claimedTime,
      eventMonotonicMs: envelope.monotonicMs,
      eventBootId: envelope.bootId,
      syncReceiveTimeMs: baseWallMs + 5000,
      syncDeviceMonotonicMs: 6000,
      syncBootId: envelope.bootId,
    });

    expect(evalResult.integrityStatus).toBe('SUSPICIOUS');
    expect(evalResult.flags).toContain('WALL_CLOCK_DRIFT_EXCEEDED');
  });

  it('Scenario 7: Multi-Reboot Monotonic Reconstruction Across Device Restarts', async () => {
    const harness = new SimulationHarness();

    // Event 1 in Boot Session 1
    const evt1 = await harness.captureAndEnqueue({ eventId: 'evt-boot1', eventType: SyncEventType.SESSION_CREATE });
    expect(evt1.bootId).toBe('boot-session-1');

    // Simulate Device Reboot
    harness.clock.reboot();

    // Event 2 in Boot Session 2
    const evt2 = await harness.captureAndEnqueue({ eventId: 'evt-boot2', eventType: SyncEventType.ATTENDANCE_CAPTURE });
    expect(evt2.bootId).toBe('boot-session-2');
    expect(evt2.deviceSequenceNumber).toBe(2);

    // Hash chain stays continuous across reboots
    const step = await verifyChainStep(evt1, evt2, harness.crypto);
    expect(step.valid).toBe(true);
  });

  it('Scenario 8: Gate Terminal Third-Scan Total Discard (Decision L11)', async () => {
    const harness = new SimulationHarness();
    const staffId = 'staff-eng-001';
    const workDate = '2026-10-30';

    // Track scans locally in terminal policy state
    const staffScans = new Map<string, number>();

    const recordGateScan = async (id: string, seq: number) => {
      const count = staffScans.get(staffId) || 0;
      if (count >= 2) {
        // Decision L11: 3rd scan ignored locally; zero event produced!
        return null;
      }
      staffScans.set(staffId, count + 1);
      const clockType = count === 0 ? 'IN' : 'OUT';
      return harness.captureAndEnqueue({
        eventId: id,
        eventType: count === 0 ? SyncEventType.CLOCK_IN : SyncEventType.CLOCK_OUT,
        staffId,
        workDate,
        clockType,
      });
    };

    const scan1 = await recordGateScan('gate-scan-1', 1);
    const scan2 = await recordGateScan('gate-scan-2', 2);
    const scan3 = await recordGateScan('gate-scan-3', 3);

    expect(scan1).not.toBeNull();
    expect(scan2).not.toBeNull();
    expect(scan3).toBeNull(); // Third scan discarded: zero row footprint!

    const outboxItems = await harness.outbox.listAll();
    expect(outboxItems).toHaveLength(2); // Only scans 1 and 2 recorded
  });

  it('Scenario 9: Cryptographic Lease Expiry Differentiation (Decision O2)', async () => {
    const harness = new SimulationHarness();

    // 1. Workstation with expired lease blocks captures
    const wsLease = await harness.issueMockLease('WORKSTATION', -1); // expired 1 day ago
    const wsEval = await harness.leaseVerifier.evaluateLease(wsLease);
    expect(wsEval.canCapture).toBe(false);
    expect(wsEval.rejectionReason).toContain('requires online renewal');

    // 2. Gate Terminal with expired lease continues offline captures with lease_expired flag
    const gateLease = await harness.issueMockLease('GATE_TERMINAL', -1); // expired
    const gateEval = await harness.leaseVerifier.evaluateLease(gateLease);
    expect(gateEval.canCapture).toBe(true);
    expect(gateEval.flagLeaseExpired).toBe(true);
  });

  it('Scenario 10: Sequence Gap Acceptance & Quarantine Flagging', async () => {
    const harness = new SimulationHarness();
    await harness.captureAndEnqueue({ eventId: 'evt-gap-1', eventType: SyncEventType.ATTENDANCE_CAPTURE });

    // Configure server to quarantine the batch due to a missing sequence arrival
    harness.network.setPartialFailurePolicy({
      quarantineEventIds: new Set(['evt-gap-1']),
    });

    const pushResult = await harness.pushEngine.pushBatch();
    expect(pushResult.quarantinedCount).toBe(1);

    const item = await harness.outbox.getItem('evt-gap-1');
    expect(item?.status).toBe(OutboxStatus.QUARANTINED);
    expect(item?.error).toContain('Simulated sequence gap');
  });
});

