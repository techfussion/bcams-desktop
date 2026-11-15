/**
 * Sync & Clock Integrity Store
 * 
 * Manages synchronization state, offline queue, network simulation,
 * and FR-4 Monotonic-Clock Cross-Check calibration pairs.
 */
import { create } from 'zustand';
import type { SyncState, ConnectionStatus, ClockIntegrityStatus } from '@/types';
import type { SyncBatchRequest, SyncBatchResponse, SyncEventResult } from '@/api/types';
import { api } from '@/api';
import { offlineQueue } from '@/services/offline-queue-service';

export interface PendingQueueItem {
  id: string;
  type: 'attendance' | 'clock' | 'audit';
  description: string;
  timestamp: string;
  monotonicOffsetMs: number;
  clockIntegrity: ClockIntegrityStatus;
  deviceId: string;
}

export interface FlaggedSyncItem {
  id: string;
  description: string;
  status: string;
  reasons: string[];
  timestamp: string;
}

export interface CalibrationPair {
  serverWallClock: string;
  deviceMonotonicMs: number;
  lastCalibratedAt: string;
}

interface SyncStoreState extends SyncState {
  pendingItems: PendingQueueItem[];
  flaggedItems: FlaggedSyncItem[];
  lastSyncResult?: SyncBatchResponse;
  calibrationPair: CalibrationPair;
  isSyncModalOpen: boolean;
  isInitialized: boolean;
  
  // Actions
  initializeQueue: () => Promise<void>;
  refresh: () => Promise<void>;
  setConnection: (status: ConnectionStatus) => void;
  toggleConnection: () => void;
  syncNow: () => Promise<boolean>;
  openSyncModal: () => void;
  closeSyncModal: () => void;
  addPendingItem: (item: Omit<PendingQueueItem, 'id' | 'monotonicOffsetMs' | 'clockIntegrity' | 'deviceId'>) => void;
  simulateClockDriftTest: (driftMinutes: number) => void;
  simulateOfflineRebootTest: () => void;
}

const initialCalibration: CalibrationPair = {
  serverWallClock: new Date().toISOString(),
  deviceMonotonicMs: performance.now(),
  lastCalibratedAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
};

const initialPendingItems: PendingQueueItem[] = [];

export const useSyncStore = create<SyncStoreState>((set, get) => ({
  connection: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online',
  pendingEvents: 0,
  lastSyncAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
  syncingNow: false,
  failedEvents: 0,
  pendingItems: initialPendingItems,
  flaggedItems: [],
  lastSyncResult: undefined,
  calibrationPair: initialCalibration,
  isSyncModalOpen: false,
  isInitialized: false,

  initializeQueue: async () => {
    if (get().isInitialized) return;
    try {
      const storedCalibration = await offlineQueue.getCalibration();
      const persistedItems = await offlineQueue.getAll();

      set({
        pendingItems: persistedItems,
        pendingEvents: persistedItems.length,
        calibrationPair: storedCalibration || get().calibrationPair,
        isInitialized: true,
      });
    } catch {
      set({ isInitialized: true });
    }
  },

  refresh: async () => {
    try {
      const state = await api.getSyncState();
      set({
        pendingEvents: get().pendingItems.length,
        lastSyncAt: state.lastSyncAt,
      });
    } catch {
      // Silently fail
    }
  },

  setConnection: (status: ConnectionStatus) => {
    set({ connection: status });
    if (status === 'online' && get().pendingItems.length > 0) {
      // Automatic auto-replay upon reconnect (FR-3.2)
      get().syncNow().catch(() => {});
    }
  },

  toggleConnection: () => {
    const next = get().connection === 'online' ? 'offline' : 'online';
    get().setConnection(next);
  },

  openSyncModal: () => set({ isSyncModalOpen: true }),
  closeSyncModal: () => set({ isSyncModalOpen: false }),

  syncNow: async () => {
    const { connection, pendingItems } = get();
    if (connection === 'offline') {
      return false;
    }

    if (pendingItems.length === 0) {
      set({ syncingNow: false, failedEvents: 0 });
      return true;
    }

    set({ syncingNow: true });

    try {
      // 1. Prepare batch request
      const batchRequest: SyncBatchRequest = {
        deviceId: pendingItems[0]?.deviceId || 'dev-workstation-01',
        events: pendingItems.map((item, index) => ({
          eventId: item.id,
          eventType: item.type === 'clock' ? 'GATE_CLOCK' : 'ATTENDANCE_CAPTURE',
          deviceSequenceNumber: index + 1,
          payload: { description: item.description, originalTimestamp: item.timestamp },
          clientTimestamp: item.timestamp,
          monotonicMs: item.monotonicOffsetMs,
          bootId: 'boot-session-1',
        })),
        syncDeviceMonotonicMs: performance.now(),
        syncBootId: 'boot-session-1',
      };

      // 2. Transmit to server
      const response = await api.syncEvents(batchRequest);

      // 3. Process per-event results & flagged feedback
      const resultMap = new Map<string, SyncEventResult>();
      if (response && Array.isArray(response.results)) {
        for (const r of response.results) {
          resultMap.set(r.id, r);
        }
      }

      const acceptedOrDupIds = new Set<string>();
      const newlyFlagged: FlaggedSyncItem[] = [];

      for (const item of pendingItems) {
        const res = resultMap.get(item.id);
        const status = (res?.status || (response ? 'ACCEPTED' : 'REJECTED')).toUpperCase();

        if (status === 'ACCEPTED' || status === 'DUPLICATE' || status === 'IGNORED') {
          acceptedOrDupIds.add(item.id);
        } else {
          // Flagged (QUARANTINED or REJECTED)
          const reasons = res?.reasons && res.reasons.length > 0 ? res.reasons : ['Flagged by server validation'];
          newlyFlagged.push({
            id: item.id,
            description: item.description,
            status,
            reasons,
            timestamp: item.timestamp,
          });
        }
      }

      if (acceptedOrDupIds.size > 0) {
        await offlineQueue.remove(Array.from(acceptedOrDupIds));
      }

      const remainingPending = pendingItems.filter(i => !acceptedOrDupIds.has(i.id));

      const newCalibration: CalibrationPair = {
        serverWallClock: new Date().toISOString(),
        deviceMonotonicMs: performance.now(),
        lastCalibratedAt: new Date().toISOString(),
      };
      await offlineQueue.saveCalibration(newCalibration);

      set({
        syncingNow: false,
        pendingEvents: remainingPending.length,
        pendingItems: remainingPending,
        flaggedItems: [...newlyFlagged, ...get().flaggedItems],
        lastSyncResult: response,
        lastSyncAt: new Date().toISOString(),
        calibrationPair: newCalibration,
        failedEvents: newlyFlagged.length,
      });

      return newlyFlagged.length === 0;
    } catch {
      set({
        syncingNow: false,
        failedEvents: get().failedEvents + 1,
      });
      return false;
    }
  },

  addPendingItem: (item) => {
    const { calibrationPair } = get();
    const currentMonotonic = performance.now();
    const monotonicDeltaMs = currentMonotonic - calibrationPair.deviceMonotonicMs;
    
    // FR-4.2 Expected wall-clock calculation:
    const expectedTimeMs = new Date(calibrationPair.serverWallClock).getTime() + monotonicDeltaMs;
    const actualTimeMs = new Date(item.timestamp).getTime();
    const driftMinutes = Math.abs(actualTimeMs - expectedTimeMs) / (1000 * 60);

    // FR-4.3: Threshold > 5 minutes -> suspicious
    const clockIntegrity: ClockIntegrityStatus = driftMinutes > 5 ? 'suspicious' : 'verified';

    const newItem: PendingQueueItem = {
      ...item,
      id: `evt-pend-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      monotonicOffsetMs: monotonicDeltaMs,
      clockIntegrity,
      deviceId: 'dev-001',
    };

    const updated = [newItem, ...get().pendingItems];
    set({
      pendingItems: updated,
      pendingEvents: updated.length,
    });

    // Asynchronously persist to IndexedDB
    offlineQueue.enqueue(newItem).catch(() => {});
  },

  simulateClockDriftTest: (driftMinutes: number) => {
    // Deliberately induce clock divergence to test FR-4.3 Anomaly Flagging
    const driftedTimestamp = new Date(Date.now() + driftMinutes * 60 * 1000).toISOString();
    get().addPendingItem({
      type: 'attendance',
      description: `Test Drift Student (+${driftMinutes}m altered device clock)`,
      timestamp: driftedTimestamp,
    });
  },

  simulateOfflineRebootTest: () => {
    // FR-4.4: Device reboot during offline -> anchor lost -> mark unverified
    const newItem: PendingQueueItem = {
      id: `evt-reboot-${Date.now().toString().slice(-4)}`,
      type: 'attendance',
      description: 'Post-Reboot Offline Capture (Anchor Reset)',
      timestamp: new Date().toISOString(),
      monotonicOffsetMs: 0,
      clockIntegrity: 'unverified',
      deviceId: 'dev-001',
    };

    const updated = [newItem, ...get().pendingItems];
    set({
      pendingItems: updated,
      pendingEvents: updated.length,
    });

    offlineQueue.enqueue(newItem).catch(() => {});
  },
}));

// Setup window network connectivity listeners for automatic recovery
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    useSyncStore.getState().setConnection('online');
  });

  window.addEventListener('offline', () => {
    useSyncStore.getState().setConnection('offline');
  });
}

