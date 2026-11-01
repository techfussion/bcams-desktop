export interface SyncServiceOptions {
  encDb: any;
  storageAdapter: any;
  networkPort: any;
  keyStorePort: any;
  clockPort: any;
  cryptoPort?: any;
  deviceManager?: any;
  getApiBaseUrl?: () => string;
  logger?: any;
  notifyUi?: (channel: string, payload: any) => void;
}

export declare class SyncService {
  orchestrator: any;
  constructor(options: SyncServiceOptions);
  initialize(): Promise<{ initialized: boolean; recoveredItems?: number; error?: string }>;
  getOrchestrator(): any;
  push(batchSize?: number): Promise<any>;
  pull(batchSize?: number): Promise<any>;
  checkIn(): Promise<any>;
  heartbeat(details?: any): Promise<{ success: boolean; status?: string; serverTime?: string }>;
  runFullCycle(): Promise<any>;
  pushUnsyncedEvents(): Promise<{ pushedCount: number; errors: any[] }>;
  pullReferenceData(collections?: string[]): Promise<Record<string, { itemsCount: number }>>;
  performCheckIn(): Promise<any>;
  sendHeartbeat(): Promise<{ success: boolean; status?: string; serverTime?: string }>;
}
