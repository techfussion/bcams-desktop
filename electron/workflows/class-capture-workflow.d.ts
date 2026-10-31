export interface ClassCaptureRequest {
  sessionId: string;
  courseOfferingId: string;
  probeMinutiae?: string;
  qualityScore?: number;
  studentPersonId?: string;
  coordinates?: {
    latitude?: number | null;
    longitude?: number | null;
    accuracy?: number | null;
    source?: string | null;
  };
  venueCoordinates?: {
    approvedLatitude: number;
    approvedLongitude: number;
    geofenceRadiusMeters: number;
  };
  anchorId?: string | null;
  policyVersion?: number;
  scannerSerial?: string;
}

export interface ClassCaptureResponse {
  success: boolean;
  status: string;
  reason?: string;
  eventId?: string;
  sequenceNumber?: number;
  sessionId?: string;
  studentId?: string;
  studentName?: string;
  matricNumber?: string;
  timestamp?: string;
  provisional?: boolean;
  message: string;
  qualityScore?: number;
  distanceMeters?: number;
  maxRadius?: number;
}

export declare function calculateHaversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number;

export declare class ClassCaptureWorkflow {
  constructor(params: any);
  checkLeaseStatus(): { isExpired: boolean; remainingMs: number };
  hasDuplicateCapture(sessionId: string, studentPersonId: string): boolean;
  verifyStudentEnrollment(
    studentPersonId: string,
    courseOfferingId?: string
  ): { isEnrolledInInstitution: boolean; isEnrolledInCourse: boolean; profile: any | null };
  captureClassAttendance(req: ClassCaptureRequest): Promise<ClassCaptureResponse>;
}

