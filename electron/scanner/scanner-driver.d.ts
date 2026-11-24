/**
 * BCAMS Unified Scanner Driver Interface
 * 
 * Hardware abstraction interface for all biometric fingerprint sensor drivers.
 * Provides unified contract for native ZKTeco C SDK driver and development simulator.
 * 
 * Satisfies:
 * - Locked Decisions L7, L14
 * - Batch 5 Part D (Real ZKTeco biometric enrollment architecture)
 */

export interface ScannerDeviceInfo {
  id: number;
  model: string;
  serialNumber: string;
  vendorId?: string;
  productId?: string;
}

export interface ScannerDriverStatus {
  connected: boolean;
  transport: 'usb' | 'bluetooth' | 'none';
  model: string;
  serialNumber?: string;
  firmwareVersion?: string;
  hardwareStatus: 'ready' | 'blocked' | 'error' | 'disconnected';
  blockedReason?: string;
  isCapturing: boolean;
}

export interface CaptureDriverResult {
  success: boolean;
  qualityScore: number;
  probeMinutiae?: string; // Base64 minutiae template
  templateBuffer?: Buffer;
  imageBuffer?: Buffer;
  isLiveFinger?: boolean;
  elapsedMs: number;
  errorCode?: number;
  errorMessage?: string;
}

export interface EnrollDriverResult {
  success: boolean;
  masterTemplate?: string; // Base64 merged registration template
  templateBuffer?: Buffer;
  samplesProcessed: number;
  qualityScore: number;
  errorCode?: number;
  errorMessage?: string;
}

export interface MatchDriverResult {
  matched: boolean;
  score: number;
  elapsedMs: number;
}

export interface ScannerDriver {
  init(): Promise<boolean>;
  terminate(): Promise<void>;
  listDevices(): Promise<ScannerDeviceInfo[]>;
  open(deviceIndex?: number): Promise<boolean>;
  close(): Promise<void>;
  capture(options?: { timeoutMs?: number; qualityThreshold?: number }): Promise<CaptureDriverResult>;
  genRegTemplate(
    temp1: Buffer | string,
    temp2: Buffer | string,
    temp3: Buffer | string,
  ): Promise<EnrollDriverResult>;
  match(probe: Buffer | string, candidate: Buffer | string): Promise<MatchDriverResult>;
  getStatus(): ScannerDriverStatus;
  onStatusChange(listener: (status: ScannerDriverStatus) => void): () => void;
}

