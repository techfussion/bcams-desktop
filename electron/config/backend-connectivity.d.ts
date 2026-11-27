export declare const DEFAULT_PROBE_INTERVAL_MS: number;
export declare const DEFAULT_STALE_THRESHOLD_MS: number;
export declare const DEFAULT_REQUEST_TIMEOUT_MS: number;

export interface BackendConnectivityMonitorOptions {
  getApiBaseUrl: () => string;
  fetchFn?: typeof fetch | null;
  now?: () => number;
  onStatusChanged?: ((isOnline: boolean) => void) | null;
  probeIntervalMs?: number;
  staleThresholdMs?: number;
  requestTimeoutMs?: number;
  logger?: any;
}

export declare class BackendConnectivityMonitor {
  constructor(options: BackendConnectivityMonitorOptions);
  isOnline(nowMs?: number): boolean;
  getStatus(): {
    isOnline: boolean;
    lastSuccessfulContactAtMs: number | null;
    lastSuccessfulContactAt: string | null;
    lastError: string | null;
  };
  recordSuccess(nowMs?: number): void;
  recordFailure(reason?: string, nowMs?: number): void;
  recordHttpStatus(status: number, nowMs?: number, isHealthProbe?: boolean): void;
  checkNow(): Promise<{
    isOnline: boolean;
    lastSuccessfulContactAtMs: number | null;
    status: number | null;
  }>;
  start(): void;
  stop(): void;
}

