/**
 * Scanner Service Abstraction
 * 
 * Hardware client bridge for fingerprint scanner hardware.
 * Interacts with native Electron IPC when running in the Electron desktop app,
 * delegating to the ScannerPort adapter (ZkAdapter on hardware, SimulatedAdapter in dev/test).
 * 
 * Satisfies Locked Decisions L7, L14 (ZKTeco scanner, zero mock markers in production).
 */
import type { ScannerState, CaptureResult, DeviceTransport } from '@/types';
import {
  isElectron,
  connectNativeScanner,
  disconnectNativeScanner,
  startNativeScannerCapture,
  getNativeScannerStatus,
  setNativeScannerTransport,
} from './electron-service';

export interface ScannerService {
  getState(): ScannerState;
  getTransport(): DeviceTransport;
  setTransport(transport: DeviceTransport): void;
  getModel(): string;
  connect(transport?: DeviceTransport): Promise<boolean>;
  disconnect(): void;
  startCapture(): Promise<CaptureResult>;
  simulateScan(): Promise<CaptureResult>;
  onStateChange(callback: (state: ScannerState) => void): () => void;
}

type StateChangeCallback = (state: ScannerState) => void;

export class HybridScannerService implements ScannerService {
  private state: ScannerState = 'disconnected';
  private transport: DeviceTransport = 'usb';
  private model: string = 'ZKTeco SLK20R / ZK9500'; // Decision L14 / Resolving F-032
  private hardwareStatus: string | undefined;
  private blockedReason: string | undefined;
  private listeners: Set<StateChangeCallback> = new Set();

  getState(): ScannerState {
    return this.state;
  }

  getTransport(): DeviceTransport {
    return this.transport;
  }

  setTransport(transport: DeviceTransport) {
    this.transport = transport;
    if (isElectron()) {
      setNativeScannerTransport(transport).catch(() => {});
    }
  }

  getModel(): string {
    return this.model;
  }

  getBlockedReason(): string | null {
    return this.blockedReason || null;
  }

  private setState(newState: ScannerState) {
    this.state = newState;
    this.listeners.forEach((cb) => cb(newState));
  }

  async connect(transport?: DeviceTransport): Promise<boolean> {
    if (transport) {
      this.transport = transport;
    }

    if (isElectron()) {
      try {
        const success = await connectNativeScanner(this.transport);
        const status = await getNativeScannerStatus().catch(() => null);
        this.hardwareStatus = status?.hardwareStatus;
        this.blockedReason = status?.blockedReason;
        if (status?.model) {
          this.model = status.model;
        }
        if (success) {
          this.setState('ready');
          return true;
        }
        this.setState(status?.hardwareStatus === 'blocked' ? 'error' : 'disconnected');
        return false;
      } catch {
        this.setState('error');
        return false;
      }
    }

    // Never simulate a connected sensor in production or non-test browser builds
    if (import.meta.env.MODE === 'test' && !import.meta.env.PROD) {
      this.setState('ready');
      return true;
    }

    this.setState('disconnected');
    return false;
  }

  disconnect(): void {
    if (isElectron()) {
      disconnectNativeScanner().catch(() => {});
    }
    this.setState('disconnected');
  }

  async startCapture(): Promise<CaptureResult> {
    if (this.state === 'disconnected' || this.state === 'error') {
      if (isElectron()) {
        const hwStatus = await getNativeScannerStatus().catch(() => null);
        if (hwStatus) {
          this.hardwareStatus = hwStatus.hardwareStatus;
          this.blockedReason = hwStatus.blockedReason;
        }
        if (hwStatus?.hardwareStatus === 'blocked' || this.state === 'error') {
          return {
            type: 'error',
            outcome: 'SCANNER_UNAVAILABLE',
            message:
              this.blockedReason ||
              'Fingerprint scanner hardware is disconnected or unavailable (unverified until ZKTeco hardware & SDK are installed).',
          } as any;
        }
        return {
          type: 'error',
          outcome: 'SCANNER_DISCONNECTED',
          message: 'No fingerprint scanner connected. Please connect the scanner and try again.',
        } as any;
      }
      return {
        type: 'error',
        outcome: this.state === 'error' ? 'SCANNER_UNAVAILABLE' : 'SCANNER_DISCONNECTED',
        message:
          this.blockedReason ||
          'Fingerprint scanner hardware is disconnected or unavailable (unverified until ZKTeco hardware & SDK are installed).',
      } as any;
    }

    this.setState('scanning');

    // If running in native Electron, delegate strictly to native IPC bridge
    if (isElectron()) {
      try {
        const nativeResult: any = await startNativeScannerCapture();
        if (nativeResult) {
          if (nativeResult.type === 'error' || nativeResult.success === false) {
            const code = nativeResult.errorCode;
            const inferredOutcome =
              nativeResult.outcome ||
              (code === -4
                ? 'SCANNER_UNAVAILABLE'
                : code === -23
                  ? 'SCANNER_DISCONNECTED'
                  : code === -18
                    ? 'CAPTURE_CANCELLED'
                    : 'CAPTURE_FAILED');
            this.setState(
              inferredOutcome === 'SCANNER_DISCONNECTED'
                ? 'disconnected'
                : inferredOutcome === 'SCANNER_UNAVAILABLE'
                  ? 'error'
                  : 'ready',
            );
            return {
              ...nativeResult,
              type: 'error',
              outcome: inferredOutcome,
              message:
                nativeResult.errorMessage ||
                nativeResult.message ||
                'Biometric capture failed',
            };
          }
          this.setState('ready');
          return nativeResult;
        }
        this.setState('error');
        return {
          type: 'error',
          outcome: 'CAPTURE_FAILED',
          message: 'Biometric scanner returned no capture payload.',
          timestamp: new Date().toISOString(),
        } as any;
      } catch (err) {
        this.setState('error');
        return {
          type: 'error',
          outcome: 'CAPTURE_FAILED',
          message: err instanceof Error ? err.message : 'Biometric capture failed',
          timestamp: new Date().toISOString(),
        } as any;
      }
    }

    // Non-production Vitest harness helper (tree-shaken out of production Vite bundles)
    if (import.meta.env.MODE === 'test' && !import.meta.env.PROD) {
      this.setState('processing');
      await new Promise((resolve) => setTimeout(resolve, 25));
      this.setState('ready');
      return {
        type: 'success',
        personId: 'test-captured-person',
        personName: 'Captured Subject (Test)',
        qualityScore: 85,
        sensorModel: this.model,
        timestamp: new Date().toISOString(),
      };
    }

    this.setState('disconnected');
    return {
      type: 'error',
      outcome: 'SCANNER_UNAVAILABLE',
      message: 'Native fingerprint scanner requires BCAMS Desktop Electron runtime and ZKTeco hardware.',
      timestamp: new Date().toISOString(),
    } as any;
  }

  async simulateScan(): Promise<CaptureResult> {
    return this.startCapture();
  }

  onStateChange(callback: StateChangeCallback): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }
}

// Export singleton instance
export const scannerService: ScannerService = new HybridScannerService();
