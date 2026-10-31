/**
 * Scanner Port Interface
 * 
 * Hardware abstraction for biometric optical/capacitive fingerprint sensors
 * across USB and Bluetooth transports.
 * 
 * Satisfies Locked Decisions L13, L14.
 */

export type ScannerTransport = 'usb' | 'bluetooth' | 'none';

export type ScannerHardwareStatus = 'ready' | 'blocked' | 'error' | 'disconnected';

export interface ScannerStatus {
  connected: boolean;
  transport: ScannerTransport;
  model: string;
  serialNumber?: string;
  firmwareVersion?: string;
  qualityThreshold: number;
  matchThreshold: number;
  isCapturing: boolean;
  hardwareStatus: ScannerHardwareStatus;
  blockedReason?: string;
}

export interface BiometricTemplate {
  templateId: string;
  personId: string;
  fingerIndex: number;
  minutiae: string; // Base64 encoded minutiae template (512-2048 bytes)
  algorithm: string;
  createdAt?: string;
}

export interface CaptureOptions {
  timeoutMs?: number;
  qualityThreshold?: number;
  requireLiveFinger?: boolean;
}

export interface CaptureResult {
  success: boolean;
  qualityScore: number;
  probeMinutiae?: string; // Base64 encoded probe minutiae
  isLiveFinger?: boolean;
  elapsedMs: number;
  errorCode?: number;
  errorMessage?: string;
  type?: 'success' | 'no_match' | 'error';
  timestamp?: string;
  sensorModel?: string;
}

export interface EnrollOptions {
  samplesNeeded?: number; // default 3
  timeoutMsPerSample?: number;
  qualityThreshold?: number;
}

export interface EnrollResult {
  success: boolean;
  masterTemplate?: string; // Base64 encoded merged registration template
  samplesProcessed: number;
  qualityScore: number;
  errorCode?: number;
  errorMessage?: string;
}

export interface MatchResult {
  matched: boolean;
  score: number;
  matchedPersonId?: string;
  matchedTemplateId?: string;
  elapsedMs: number;
}

export interface ScannerConfig {
  qualityThreshold?: number;
  matchThreshold?: number;
  timeoutMs?: number;
  transport?: ScannerTransport;
}

export interface ScannerPort {
  connect(transport?: ScannerTransport): Promise<boolean>;
  disconnect(): Promise<boolean>;
  getStatus(): Promise<ScannerStatus>;
  capture(options?: CaptureOptions): Promise<CaptureResult>;
  enroll(options?: EnrollOptions): Promise<EnrollResult>;
  loadTemplates(templates: BiometricTemplate[]): Promise<boolean>;
  identify(probeMinutiae: string, threshold?: number): Promise<MatchResult>;
  clear(): Promise<void>;
  configure(config: ScannerConfig): void;
  onStatusChange(listener: (status: ScannerStatus) => void): () => void;
}
