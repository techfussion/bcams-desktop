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
        if (status?.model) {
          this.model = status.model;
        }
        if (success) {
          this.setState('ready');
          return true;
        }
        this.setState('error');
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
      return {
        type: 'error',
        message: 'Fingerprint scanner hardware is disconnected or unavailable (unverified until ZKTeco hardware & SDK are installed).',
      };
    }

    this.setState('scanning');

    // If running in native Electron, delegate strictly to native IPC bridge
    if (isElectron()) {
      try {
        const nativeResult = await startNativeScannerCapture();
        if (nativeResult) {
          this.setState(nativeResult.type === 'error' ? 'error' : 'ready');
          return nativeResult;
        }
        this.setState('error');
        return {
          type: 'error',
          message: 'Biometric scanner returned no capture payload.',
          timestamp: new Date().toISOString(),
        };
      } catch (err) {
        this.setState('error');
        return {
          type: 'error',
          message: err instanceof Error ? err.message : 'Biometric capture failed',
          timestamp: new Date().toISOString(),
        };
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
      message: 'Native fingerprint scanner requires BCAMS Desktop Electron runtime and ZKTeco hardware.',
      timestamp: new Date().toISOString(),
    };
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
