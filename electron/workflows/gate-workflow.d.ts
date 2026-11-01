export interface GateScanRequest {
  probeMinutiae?: string;
  qualityScore?: number;
  personId?: string;
  scannerSerial?: string;
}

export interface GateScanResponse {
  success: boolean;
  status: string;
  ignored?: boolean;
  eventId?: string;
  sequenceNumber?: number;
  eventType?: string;
  clockType?: 'IN' | 'OUT';
  staffPersonId?: string;
  staffName?: string;
  staffId?: string;
  department?: string;
  provisionalPunctuality?: 'on_time' | 'late' | null;
  timestamp?: string;
  message: string;
  provisional?: boolean;
  leaseExpired?: boolean;
  qualityScore?: number;
}

export declare class GateWorkflow {
  constructor(params: any);
  checkLeaseStatus(): { isExpired: boolean; remainingMs: number };
  getStaffProfile(personId: string): any | null;
  getZonedDateAndTime(isoString: string, timeZone?: string): { workDate: string; dateStr: string; timeStr: string; hours: number; minutes: number };
  getTodayStaffScans(staffPersonId: string, workDate: string): { hasClockIn: boolean; hasClockOut: boolean };
  processGateScan(scanRequest: GateScanRequest): Promise<GateScanResponse>;
}

