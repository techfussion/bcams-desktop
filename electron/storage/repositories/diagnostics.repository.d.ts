export interface DiagnosticRecord {
  id: string;
  component: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  metadata: string | null;
  created_at: string;
}

export declare function logDiagnostic(
  db: any,
  component: string,
  level: 'INFO' | 'WARN' | 'ERROR',
  message: string,
  metadata?: any
): void;

export declare function getRecentDiagnostics(db: any, limit?: number): DiagnosticRecord[];

