import { DeviceKeyManager } from './device-key-manager';

export interface DeviceState {
  isEnrolled: boolean;
  status: 'UNENROLLED' | 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  deviceRole: 'WORKSTATION' | 'GATE_TERMINAL' | null;
  deviceId: string | null;
  humanDeviceId: string | null;
  publicKeyFingerprint: string | null;
  scannerSerial: string | null;
  assignedLocation: string | null;
  updateRequired: boolean;
  minVersion: string | null;
  appVersion: string;
  hasExitCode?: boolean;
  exitCodeVersion?: number;
  exitCodeLockedUntil?: string | null;
  kioskActive?: boolean;
}

export interface DeviceManagerOptions {
  keyManager: DeviceKeyManager;
  getRawDb: () => any;
  onWipeComplete?: () => void;
  getMainWindow?: () => any;
  appVersion?: string;
  logger?: any;
  storageDir?: string;
}

export declare class DeviceManager {
  updateRequired: boolean;
  minVersion: string | null;
  appVersion: string;

  constructor(options: DeviceManagerOptions);

  getDeviceRecord(): any;
  getState(): DeviceState;
  getMode(): 'WORKSTATION' | 'GATE_TERMINAL' | null;
  isKioskActive(): boolean;
  setKioskActive(active: boolean): void;
  assertChannelAllowed(channel: string): void;

  requestEnrollmentChallenge(apiBaseUrl: string): Promise<{ challenge: string; expiresAt: string }>;
  enrollDevice(params: {
    apiBaseUrl: string;
    enrollmentCode: string;
    scannerSerial?: string;
    scannerModel?: string;
  }): Promise<DeviceState>;

  pollStatus(apiBaseUrl: string): Promise<DeviceState>;
  issueDeviceToken(apiBaseUrl: string, deviceId: string, scannerSerial?: string): Promise<any>;
  sendHeartbeat(apiBaseUrl: string, metrics?: any): Promise<any>;
  wipeDevice(apiBaseUrl?: string): Promise<DeviceState>;
  applySyncedExitCode(exitCodeMeta: any): boolean;
  verifyKioskExitCode(pin: string): Promise<{
    valid: boolean;
    locked?: boolean;
    remainingLockMs?: number;
    notConfigured?: boolean;
    failedAttempts?: number;
    exitCodeVersion?: number;
    reason?: string;
  }>;
  verifyAdminPin(pin: string): Promise<boolean>;
}

export declare class ApiOriginNotConfiguredError extends Error {
  code: string;
}

export declare const WORKSTATION_ONLY_CHANNELS: Set<string>;
export declare const GATE_ONLY_CHANNELS: Set<string>;
export declare const ENROLLMENT_AND_INFRA_CHANNELS: Set<string>;
export declare const NO_SCANNER_SENTINEL: 'NO_SCANNER';
export declare function normalizeRealScannerSerial(rawSerial?: string | null): string | null;
