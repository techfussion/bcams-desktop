/**
 * BCAMS Deterministic Simulation Harness
 * 
 * Reusable offline and network failure injection testing harness
 * uniting fake clock, storage, network, crypto, and keystore.
 */
import { FakeClock } from './fake-clock.js';
import { FakeStorage } from './fake-storage.js';
import { FakeNetwork } from './fake-network.js';
import { FakeCrypto } from './fake-crypto.js';
import { FakeKeyStore } from './fake-keystore.js';
import { OutboxStateMachine } from '../outbox/state-machine.js';
import { PushEngine } from '../sync/push-engine.js';
import { PullEngine } from '../sync/pull-engine.js';
import { SyncOrchestrator } from '../sync/sync-orchestrator.js';
import { LeaseVerifier } from '../lease/lease-verifier.js';
import { PolicyCache } from '../lease/policy-cache.js';
import type { SignedLease } from '../lease/lease-verifier.js';
import type { TimeAnchor } from '../clock/anchor.js';
import { createAndSignEvent, type CreateEventParams } from '../events/chain.js';
import type { EventEnvelope } from '../events/types.js';

export interface SimulationOptions {
  initialWallTime?: string;
  initialMonotonicMs?: number;
  deviceId?: string;
  syncEventsUrl?: string;
  syncPullUrl?: string;
}

export class SimulationHarness {
  public readonly clock: FakeClock;
  public readonly storage: FakeStorage;
  public readonly network: FakeNetwork;
  public readonly crypto: FakeCrypto;
  public readonly keyStore: FakeKeyStore;

  public readonly outbox: OutboxStateMachine;
  public readonly pushEngine: PushEngine;
  public readonly pullEngine: PullEngine;
  public readonly orchestrator: SyncOrchestrator;
  public readonly leaseVerifier: LeaseVerifier;
  public readonly policyCache: PolicyCache;

  public lastCreatedEvent: EventEnvelope | null = null;
  public activeAnchor: TimeAnchor | null = null;
  public activeLease: SignedLease | null = null;

  // Server state tracking
  public serverReceivedEvents: EventEnvelope[] = [];
  public serverChangeLog: any[] = [];
  public serverNextSequenceNumber = 1000;

  constructor(options: SimulationOptions = {}) {
    this.clock = new FakeClock(options.initialWallTime, options.initialMonotonicMs);
    this.storage = new FakeStorage();
    this.network = new FakeNetwork();
    this.crypto = new FakeCrypto();
    this.keyStore = new FakeKeyStore(options.deviceId);

    this.outbox = new OutboxStateMachine(this.storage, this.clock);

    const syncEventsUrl = options.syncEventsUrl ?? 'http://backend.institution.edu/api/v1/sync/events';
    const syncPullUrl = options.syncPullUrl ?? 'http://backend.institution.edu/api/v1/sync/pull';

    this.pushEngine = new PushEngine(
      this.outbox,
      this.network,
      this.keyStore,
      this.clock,
      syncEventsUrl
    );

    this.pullEngine = new PullEngine(
      this.storage,
      this.network,
      this.keyStore,
      syncPullUrl
    );

    this.orchestrator = new SyncOrchestrator(
      this.pushEngine,
      this.pullEngine,
      this.outbox
    );

    this.leaseVerifier = new LeaseVerifier(this.keyStore, this.crypto, this.clock);
    this.policyCache = new PolicyCache(this.storage);

    this.setupStandardMockRoutes(syncEventsUrl, syncPullUrl);
  }

  /**
   * Configures standard default mock routes on the fake network.
   */
  private setupStandardMockRoutes(syncEventsUrl: string, syncPullUrl: string): void {
    // 1. POST /sync/events mock route
    this.network.registerRoute(syncEventsUrl, async (req) => {
      const batch = req.body;
      const events: EventEnvelope[] = batch?.events || [];
      const results = [];

      for (const event of events) {
        this.serverReceivedEvents.push(event);

        // Check if event is third gate scan (Decision L11 discard simulation)
        if (
          event.eventType === 'CLOCK_OUT' &&
          (event as any).isSimulatedThirdScan
        ) {
          results.push({ id: event.eventId, status: 'ignored', reasons: ['THIRD_SCAN_DISCARDED_L11'] });
        } else {
          results.push({ id: event.eventId, status: 'accepted' });
        }
      }

      return {
        status: 200,
        data: {
          batchId: batch?.batchId,
          results,
          receiveServerTime: this.clock.nowWallClock(),
        },
      };
    });

    // 2. GET /sync/pull mock route
    this.network.registerRoute(syncPullUrl, async (req) => {
      const url = new URL(req.url, 'http://localhost');
      const cursor = parseInt(url.searchParams.get('cursor') || '0', 10);

      const filtered = this.serverChangeLog.filter(
        (c) => parseInt(c.sequenceNumber, 10) > cursor
      );

      const latestSeq = filtered.length > 0
        ? filtered[filtered.length - 1].sequenceNumber
        : String(cursor);

      return {
        status: 200,
        data: {
          changes: filtered,
          latestSequenceNumber: latestSeq,
          hasMore: false,
        },
      };
    });
  }

  /**
   * Helper to capture, sign, and enqueue an event into the outbox.
   */
  async captureAndEnqueue(params: CreateEventParams): Promise<EventEnvelope> {
    const envelope = await createAndSignEvent(
      params,
      this.lastCreatedEvent,
      this.clock,
      this.keyStore,
      this.crypto
    );

    this.lastCreatedEvent = envelope;
    await this.outbox.enqueue(envelope);
    return envelope;
  }

  /**
   * Issues a valid 7-day mock offline lease.
   */
  async issueMockLease(role: 'GATE_TERMINAL' | 'WORKSTATION' = 'WORKSTATION', expiresInDays = 7): Promise<SignedLease> {
    const deviceId = await this.keyStore.getDeviceId();
    const issuedAt = this.clock.nowWallClock();
    const expiresAt = new Date(this.clock.nowWallMs() + expiresInDays * 24 * 60 * 60 * 1000).toISOString();

    const leaseDoc = {
      assignedScope: { departmentId: 'dept-01', scopeType: 'DEPARTMENT' },
      deviceId,
      deviceRole: role,
      expiresAt,
      issuedAt,
      serverNonce: 'nonce-12345678',
    };

    const signature = await this.crypto.signP256(JSON.stringify(leaseDoc), 'mock-server-private-key');

    const signedLease: SignedLease = {
      leaseDocument: leaseDoc,
      serverSignature: signature,
    };

    this.activeLease = signedLease;
    return signedLease;
  }
}

