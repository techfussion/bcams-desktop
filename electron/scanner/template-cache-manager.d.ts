import type { ScannerPort, MatchResult } from '../../packages/core/src/ports/scanner.port';

export declare class TemplateCacheManager {
  constructor(options: {
    getRawDb: () => any;
    scannerPort?: ScannerPort;
    safeStorage?: any;
    logger?: any;
    qualityMinimum?: number;
    matchThreshold?: number;
  });

  setScannerPort(port: ScannerPort): void;
  getQualityMinimum(): number;
  getMatchThreshold(): number;

  decryptTemplateInMemory(encryptedMinutiae: string): string | null;
  encryptTemplateForStorage(minutiaeBase64: string): string;

  loadScopedRoster(
    personIds: string[] | 'ALL',
    scopeDescription?: string
  ): Promise<{ loaded: boolean; count: number }>;

  unloadScopedRoster(): Promise<{ cleared: boolean }>;

  identify(probeMinutiae: string, threshold?: number): Promise<MatchResult>;

  saveEnrolledTemplate(param: {
    personId: string;
    fingerIndex: number;
    minutiae: string;
    algorithm?: string;
  }): Promise<{ templateId: string; personId: string; fingerIndex: number; success: boolean }>;
}

