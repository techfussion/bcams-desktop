/**
 * Electron Preload IPC Bridge Type Declarations
 */
import type { CaptureResult, DeviceTransport } from './domain';

export interface ScannerHardwareStatus {
  connected: boolean;
  transport: DeviceTransport;
  model: string;
  serialNumber?: string;
  firmware?: string;
  firmwareVersion?: string;
  qualityThreshold?: number;
  matchThreshold?: number;
  isCapturing?: boolean;
  hardwareStatus?: string;
  blockedReason?: string;
}

export interface DeviceTelemetryInfo {
  platform: string;
  arch: string;
  hostname: string;
  cpus?: number;
  cpuModel?: string;
  totalMemBytes?: number;
  freeMemBytes?: number;
  osRelease?: string;
  uptimeSeconds?: number;
}

export interface SystemTimeInfo {
  wallClock: string;
  monotonicNs: string;
  uptimeSeconds: number;
}

export interface DeepLinkPayload {
  route: string;
  token: string;
}

export interface BcamsDesktopBridge {
  // App & System
  getVersion: () => Promise<string>;
  getPlatform: () => Promise<string>;
  getSystemTime: () => Promise<SystemTimeInfo>;

  // Window Controls
  minimize: () => Promise<void>;
  maximize: () => Promise<void>;
  close: () => Promise<void>;

  // Scanner Hardware (Legacy Flat Methods)
  getScannerStatus: () => Promise<ScannerHardwareStatus>;
  connectScanner: (transport?: DeviceTransport) => Promise<{ success: boolean; status: ScannerHardwareStatus }>;
  disconnectScanner: () => Promise<{ success: boolean; status: ScannerHardwareStatus }>;
  setScannerTransport: (transport: DeviceTransport) => Promise<ScannerHardwareStatus>;
  startScannerCapture: () => Promise<CaptureResult>;
  cancelScannerCapture: () => Promise<{ success: boolean }>;

  // Scanner Port Hardware Abstraction (C2.6 / L14)
  scanner?: {
    getStatus: () => Promise<ScannerHardwareStatus>;
    connect: (transport?: DeviceTransport) => Promise<{ success: boolean; status: ScannerHardwareStatus }>;
    disconnect: () => Promise<{ success: boolean; status: ScannerHardwareStatus }>;
    setTransport: (transport: DeviceTransport) => Promise<ScannerHardwareStatus>;
    capture: (options?: any) => Promise<CaptureResult>;
    cancelCapture: () => Promise<{ success: boolean }>;
    enroll: (options?: any) => Promise<any>;
    loadTemplates: (templatesOrPersonIds: any, scopeDescription?: string) => Promise<any>;
    identify: (probeMinutiae: string, threshold?: number) => Promise<any>;
    clear: () => Promise<any>;
    configure: (config: any) => Promise<ScannerHardwareStatus>;
    onStatusChange: (callback: (status: ScannerHardwareStatus) => void) => () => void;
  };

  // Device Telemetry
  getDeviceInfo: () => Promise<DeviceTelemetryInfo>;

  // Authentication & Deep-Link Payload (C2.4)
  getDeepLinkPayload: () => Promise<DeepLinkPayload | null>;

  // Authentication & Token Lifecycle Management (C2.4 / L7 / L8 / I1a / D1)
  auth?: {
    getDeepLinkPayload: () => Promise<DeepLinkPayload | null>;
    storeTokens: (accessToken: string, refreshToken: string) => Promise<{ success: boolean }>;
    setAccessToken: (accessToken: string) => Promise<{ success: boolean }>;
    getAccessToken: () => Promise<string | null>;
    refreshToken: () => Promise<{ accessToken: string; refreshToken?: string }>;
    clearTokens: () => Promise<{ success: boolean }>;
    hasSession: () => Promise<boolean>;
    sessionUnlock: (password: string) => Promise<{ success: boolean; accessToken?: string; offline?: boolean }>;
    getLeaseStatus: () => Promise<{ hasLease: boolean; remainingMs: number; hoursRemaining: number; warning: boolean; expired: boolean; expiresAt?: string | null }>;
    onSessionExpired: (callback: (data?: { code?: string; reason?: string }) => void) => () => void;
  };

  // Clipboard Bridge
  clipboard?: {
    writeText: (text: string) => Promise<{ success: boolean }>;
  };

  // Print Bridge
  print?: {
    document: (payload?: { html?: string; pdfBase64?: string; title?: string }) => Promise<{
      success: boolean;
      cancelled?: boolean;
      reason?: string;
    }>;
  };

  // Encrypted Local DB Bridge
  db?: {
    getOutboxStatus?: () => Promise<any>;
    getReferenceData?: (collection: string, itemId?: string) => Promise<any>;
    verifyOfflineCredentials?: (username: string, password: string) => Promise<any>;
    getDiagnostics?: (limit?: number) => Promise<any>;
    exportUnsyncedEvents?: (passkey: string, exportPath?: string) => Promise<any>;
    wipeAndReset?: (confirmation: string) => Promise<{ success: boolean; status?: string; redirectTo?: string }>;
  };

  // Device Identity, Mode & Enrollment Bridge
  device?: {
    getStatus: () => Promise<any>;
    enroll: (enrollmentCode: string, scannerSerial?: string) => Promise<any>;
    pollStatus: () => Promise<any>;
    resetRegistration?: () => Promise<any>;
    signRequest: (method: string, path: string, body: any, timestamp: string, nonce: string) => Promise<any>;
    signEvent?: (payload: Record<string, any>) => Promise<{ signature: string; deviceId: string; scannerSerial?: string | null }>;
    onStatusChanged: (callback: (state: any) => void) => () => void;
    onUpdateRequired: (callback: (info: any) => void) => () => void;
  };
}

declare global {
  interface Window {
    bcamsDesktop?: BcamsDesktopBridge;
  }
}
