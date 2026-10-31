import type { ScannerPort, ScannerStatus, ScannerTransport, CaptureOptions, CaptureResult, EnrollOptions, EnrollResult, MatchResult, BiometricTemplate, ScannerConfig } from '../../packages/core/src/ports/scanner.port';

export declare class ZkAdapter implements ScannerPort {
  constructor(options?: ScannerConfig & { workerPath?: string; logger?: any; serialNumber?: string });

  readonly hardwareAvailable: boolean;
  readonly hardwareStatus: string;
  readonly blockedReason?: string;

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

  handleDeviceDisconnected(): void;
  getHardwareRequirementReport(): {
    status: string;
    blocked: boolean;
    platform: string;
    arch: string;
    requirements: string[];
    runInstructions: string;
  };
  terminate(): Promise<void>;
}

