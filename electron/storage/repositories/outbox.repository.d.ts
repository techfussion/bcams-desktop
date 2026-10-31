export interface OutboxRecord {
  id: string;
  sequence_number: number;
  event_type: string;
  aggregate_id: string | null;
  payload: string;
  previous_hash: string;
  hash: string;
  signature: string;
  state: 'pending' | 'sending' | 'acknowledged' | 'rejected' | 'quarantined';
  retry_count: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface OutboxDiagnostics {
  pending: number;
  sending: number;
  acknowledged: number;
  rejected: number;
  quarantined: number;
}

export declare function saveEvent(db: any, event: any): void;
export declare function getPendingEvents(db: any, limit?: number): OutboxRecord[];
export declare function markEventState(
  db: any,
  id: string,
  state: 'pending' | 'sending' | 'acknowledged' | 'rejected' | 'quarantined',
  errorMessage?: string | null
): void;
export declare function deleteAcknowledged(db: any, id: string): void;
export declare function getOutboxDiagnostics(db: any): OutboxDiagnostics;
export declare function getHashChainState(
  db: any,
  deviceId: string
): { device_id: string; last_sequence_number: number; last_hash: string; updated_at: string } | null;
export declare function updateHashChainState(
  db: any,
  deviceId: string,
  sequenceNumber: number,
  hash: string
): void;
export declare function rebaselineHashChain(
  db: any,
  deviceId: string,
  serverLastSequence: number,
  serverLastHash: string
): void;
export declare function appendOutboxEventTransaction(
  dbOrEncDb: any,
  params: {
    deviceId: string;
    eventType: string;
    aggregateId?: string | null;
    payload: any;
    signer: (payload: string) => Promise<string> | string;
    id?: string;
    createdAt?: string;
  },
  customMutex?: any
): Promise<OutboxRecord>;

