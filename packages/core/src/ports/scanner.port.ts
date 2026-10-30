/**
 * Scanner Port Interface
 * 
 * Hardware abstraction for biometric optical fingerprint sensors
 * across USB and Bluetooth transports.
 */

export type ScannerTransport = 'usb' | 'bluetooth' | 'none';

export interface ScannerStatus {
  connected: boolean;
  transport: ScannerTransport;
  model: string;
  serialNumber?: string;
  firmwareVersion?: string;
  qualityThreshold?: number;
}

export interface ScannerProbe {
  ciphertext: string; // Base64 encoded encrypted probe minutiae
  ephemeralPublicKey?: string;
  iv?: string;
  authTag?: string;
  qualityScore: number;
}

export interface ScannerPort {
  getStatus(): Promise<ScannerStatus>;
  captureProbe(): Promise<ScannerProbe>;
}

