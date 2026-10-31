import type { ScannerPort, ScannerStatus, ScannerTransport, CaptureOptions, CaptureResult, EnrollOptions, EnrollResult, MatchResult, BiometricTemplate, ScannerConfig } from '../../packages/core/src/ports/scanner.port';

export declare class SimulatedAdapter implements ScannerPort {
  constructor(initialConfig?: ScannerConfig & { serialNumber?: string });

  getStatus(): Promise<ScannerStatus>;
  getStatusSync(): ScannerStatus;
  onStatusChange(listener: (status: ScannerStatus) => void): () => void;
  configure(config: ScannerConfig): void;
  connect(transport?: ScannerTransport): Promise<boolean>;
  disconnect(): Promise<boolean>;
  capture(options?: CaptureOptions): Promise<CaptureResult>;
  cancelCapture(): Promise<boolean>;
  enroll(options?: EnrollOptions): Promise<EnrollResult>;
  loadTemplates(templates: BiometricTemplate[]): Promise<boolean>;
  identify(probeMinutiae: string, threshold?: number): Promise<MatchResult>;
  clear(): Promise<void>;

  simulateDisconnect(): void;
  simulateReconnect(): void;
  simulateMidCaptureDisconnect(): void;
  setNextCaptureOverride(override: Partial<CaptureResult>): void;
  getLoadedCount(): number;
}

