/**
 * BCAMS Domain Types — Remediated & Authoritative Model
 * 
 * Reflects strict institutional boundaries:
 * - Roles: Super Admin, HOD, Lecturer, Student, Staff
 * - Capturer is a capability/assignment (Session Capture for Students, Gate Capture for Staff)
 * - Student Identity separated from time-dependent Academic Enrollment
 * - All Lecturers are Staff (Person -> Staff -> Lecturer specialization)
 * - Device as trusted physical capture endpoint
 * - Comprehensive Session Lifecycle with venue, primary/substitute authorization, and same-lecturer closure
 */

// ─── Identity, Roles & Capabilities ─────────────────────────────────────────

export type UserRole = 'super_admin' | 'hod' | 'lecturer' | 'student' | 'staff';

export type CaptureCapability = 'session_capture' | null;

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  departmentId?: string;
  departmentName?: string;
  captureCapability?: CaptureCapability;
  studentId?: string; // Linked student record ID
  staffId?: string;   // Linked staff record ID / institutional staff code
  staffPersonId?: string; // Linked staff person record ID
  matricNumber?: string;
  isLecturer?: boolean; // Holds teaching responsibility
  isHOD?: boolean;      // Appointed Head of Department
  roles?: string[];
  isSuperAdmin?: boolean;
  avatarUrl?: string;
  lastLogin?: string;
  username?: string;
}

// ─── Person Hierarchy ───────────────────────────────────────────────────────

export type PersonSpecialization = 'student' | 'lecturer' | 'staff';

export type BiometricEnrollmentStatus = 'not_enrolled' | 'partial' | 'activated' | 'complete';

export interface Person {
  id: string;
  personId?: string; // Foreign key / personId on API wire model
  firstName?: string;
  middleName?: string;
  lastName?: string;
  fullName: string;
  email?: string;
  phone?: string;
  gender?: string;
  specializations: PersonSpecialization[];
  departmentId: string;
  departmentName: string;
  biometricStatus: BiometricEnrollmentStatus;
  enrolledFingers: number; // 0–10 (minimum 4 for activation)
  createdAt: string;
  updatedAt: string;
}

// ─── Student Identity (Permanent Person Record) ─────────────────────────────

export type StudentLifecycleStatus = 'active' | 'graduated' | 'withdrawn' | 'suspended';

export interface Student extends Person {
  matricNumber: string;
  contactEmail?: string;
  contactPhone?: string;
  lifecycleStatus?: StudentLifecycleStatus;
  // Denormalized references to current active enrollment context
  currentLevel?: number; // 100, 200, 300, 400, 500
  currentProgramme?: string;
  currentSession?: string; // e.g. "2026/2027"
  // Legacy aliases for backwards compatibility with existing UI components
  level: number;
  programme: string;
  academicSession: string;
  status?: StudentLifecycleStatus;
  courseEnrollments: CourseEnrollment[];
  captureCapability?: CaptureCapability; // e.g. 'session_capture' for student capturers
}

// ─── Academic Enrollment (Time / Context-Dependent Record) ──────────────────

export type AcademicEnrollmentStatus = 'active' | 'completed' | 'deferred' | 'repeating' | 'graduated' | 'ACTIVE' | 'COMPLETED' | 'REPEATING' | 'GRADUATED';

export interface AcademicEnrollment {
  id: string;
  studentId: string;
  studentName: string;
  matricNumber: string;
  academicSession: string; // e.g. "2026/2027"
  academicSessionId?: string;
  departmentId: string;
  departmentName: string;
  programme: string; // e.g. "B.Sc. Computer Science"
  level: number; // 100, 200, 300, 400, 500
  semester?: number; // Optional historical field; omitted in annual progression
  sequence?: number; // 1, 2, 3... computed dynamically by backend
  outcome?: string | null; // 'PROMOTED' | 'REPEATED' | 'GRADUATED'
  remarks?: string | null;
  status: AcademicEnrollmentStatus;
  enrolledCourses: CourseEnrollment[];
  createdAt: string;
  updatedAt: string;
}

export interface AcademicSession {
  id: string;
  name: string; // e.g. "2026/2027"
  startDate?: string;
  endDate?: string;
  isCurrent: boolean;
  currentSemester?: 1 | 2;
  status?: 'active' | 'archived' | 'upcoming';
  createdAt?: string;
  updatedAt?: string;
}

// ─── Staff & Lecturer Specialization ────────────────────────────────────────

export type StaffType = 'academic' | 'non_academic';

export interface Staff extends Person {
  staffId: string; // Institutional Staff Code e.g. "STF/CS/010"
  staffNumber?: string; // Institutional Staff Number on API wire model
  designation: string; // e.g. "Laboratory Technician", "Senior Lecturer", "Admin Officer"
  staffType?: StaffType;
  isLecturer?: boolean; // Indicates if this staff member also teaches courses
  lecturerId?: string; // Foreign key linking to underlying Lecturer record
  isHOD?: boolean; // Indicates if this staff member is appointed Head of Department
  hodDepartmentId?: string; // Department this staff member heads
  hodDepartmentName?: string;
  contactEmail?: string;
  contactPhone?: string;
}

export interface Lecturer extends Person {
  staffId: string; // Institutional Staff Code
  staffNumber?: string; // Institutional Staff Number on API wire model
  staffPersonId?: string; // Foreign key linking to underlying Staff record
  designation?: string; // Academic rank
  title?: string;
  contactEmail?: string;
  contactPhone?: string;
  assignedCourses: LecturerAssignment[];
}

// ─── Academic Entities ──────────────────────────────────────────────────────

export interface Department {
  id: string;
  name: string;
  code: string;
  faculty?: string;
  finalLevel?: number | null;
  levels?: number[];
  hasConfiguredLevels?: boolean;
  levelsWarning?: string | null;
  hodId?: string;
  hodName?: string;
  hodStaffId?: string;
  studentCount: number;
  lecturerCount: number;
  staffCount: number;
  courseCount: number;
}

export interface Course {
  id: string;
  code: string;
  title: string;
  departmentId: string;
  departmentName: string;
  creditUnits: number;
  isGeneral: boolean; // cross-department GST course
  level?: number | null;
  semester?: number | null;
  status?: 'active' | 'archived' | 'inactive';
  isActive?: boolean;
  academicSession?: string | null;
  isOfferedInSession?: boolean;
  primaryLecturerId?: string;
  primaryLecturerName?: string;
  substituteLecturerId?: string;
  substituteLecturerName?: string;
}

export interface AssignedLecturer {
  lecturerId: string;
  lecturerName: string;
  isPrimary: boolean;
  isSubstitute?: boolean;
}

export interface CourseOffering {
  id: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  creditUnits?: number;
  academicSession: string;
  semester: number;
  level?: number | null;
  departmentId: string;
  departmentName: string;
  enrolledStudents: number;
  primaryLecturerId: string;
  primaryLecturerName: string;
  assignedLecturers: AssignedLecturer[] | string[]; // supports legacy string array and structured array
  approvedVenue: string; // Standard allocated venue e.g. "LT 1 - Main Auditorium"
  approvedLocation?: GeoLocation;
  geofenceRadius: number; // metres, default 200
}

export type EnrollmentType = 'core' | 'elective' | 'carryover' | 'general';

export interface CourseEnrollment {
  id: string;
  studentId: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  creditUnits?: number;
  type: EnrollmentType;
  enrolledAt: string;
}

export interface LecturerAssignment {
  id: string;
  lecturerId: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  assignedFrom: string;
  assignedUntil?: string;
  isPrimary?: boolean;
  isActive: boolean;
}

// ─── Session Lifecycle ──────────────────────────────────────────────────────

export type SessionState = 'draft' | 'authorized' | 'active' | 'closed' | 'expired';

export type SessionAuthorizationType = 'primary' | 'pre_assigned_substitute' | 'ad_hoc_substitute';

export interface Session {
  id: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  departmentId?: string;
  departmentName?: string;
  academicSession?: string; // e.g. "2026/2027" or "2025/2026"
  semester?: number; // 1 or 2
  state: SessionState;
  status?: SessionState; // Alias for state in standard query models
  venue?: string; // Lecture venue entered/selected by the Student Session Capturer
  createdById?: string; // Student Session Capturer ID
  createdByName?: string; // Student Session Capturer Name
  lecturerId: string; // Authorized lecturer
  lecturerName: string;
  authorizingLecturerId?: string;
  authorizingLecturerName?: string;
  authorizationType?: SessionAuthorizationType;
  substituteLecturerId?: string;
  substituteLecturerName?: string;
  closureAuthorizedByLecturerId?: string; // Same lecturer who authorized start must authorize close!
  scheduledStart?: string;
  actualStart?: string;
  startTime?: string; // Convenience alias for actualStart
  actualEnd?: string;
  maxDurationMinutes?: number; // e.g. 120 minutes timeout
  location?: GeoLocation;
  geofenceRadius: number;
  attendanceCount: number;
  enrolledCount: number;
  createdAt: string;
}

// ─── Class Attendance Events ────────────────────────────────────────────────

export type ClockIntegrityStatus = 'verified' | 'suspicious' | 'unverified';

export interface AttendanceEvent {
  id: string; // Event ID (globally unique)
  sessionId: string;
  studentId: string;
  studentName: string;
  matricNumber: string;
  timestamp: string;
  deviceId: string;
  clockIntegrity: ClockIntegrityStatus;
  syncStatus: SyncStatus;
  syncedAt?: string;
  academicSession?: string;
  departmentId?: string;
  courseCode?: string;
}

// ─── Staff Gate Attendance ──────────────────────────────────────────────────

export type ClockEventType = 'clock_in' | 'clock_out';
export type PunctualityClassification = 'on-time' | 'late' | 'late-arrival' | 'late-leave';

export interface ClockEvent {
  id: string; // Event ID
  staffId: string;
  staffName: string;
  staffDepartment: string;
  type: ClockEventType;
  timestamp: string;
  punctuality?: PunctualityClassification;
  deviceId: string;
  clockIntegrity: ClockIntegrityStatus;
  syncStatus: SyncStatus;
  syncedAt?: string;
}

export interface DailyClockRecord {
  staffId: string;
  staffName: string;
  staffDepartment: string;
  date: string;
  clockIn?: ClockEvent;
  clockOut?: ClockEvent;
  additionalScans: number; // extra same-day scans (logged but ignored)
}

// ─── Biometrics ─────────────────────────────────────────────────────────────

export type FingerPosition =
  | 'left_thumb' | 'left_index' | 'left_middle' | 'left_ring' | 'left_little'
  | 'right_thumb' | 'right_index' | 'right_middle' | 'right_ring' | 'right_little';

export const FINGER_POSITIONS: FingerPosition[] = [
  'left_thumb', 'left_index', 'left_middle', 'left_ring', 'left_little',
  'right_thumb', 'right_index', 'right_middle', 'right_ring', 'right_little',
];

export const FINGER_LABELS: Record<FingerPosition, string> = {
  left_thumb: 'Left Thumb',
  left_index: 'Left Index',
  left_middle: 'Left Middle',
  left_ring: 'Left Ring',
  left_little: 'Left Little',
  right_thumb: 'Right Thumb',
  right_index: 'Right Index',
  right_middle: 'Right Middle',
  right_ring: 'Right Ring',
  right_little: 'Right Little',
};

export const ENROLLMENT_TARGET = 10;
export const ENROLLMENT_ACTIVATION_MIN = 4; // Minimum 4 fingers required

export interface FingerEnrollment {
  position: FingerPosition;
  enrolled: boolean;
  enrolledAt?: string;
  quality?: number; // 0–100
  qualityScore?: number;
  fingerIndex?: number;
  template?: string;
  templateHash?: string;
  algorithm?: string;
  consentGiven?: boolean;
}

// ─── Trusted Physical Capture Endpoints (Devices) ───────────────────────────

export type DeviceLifecycleState = 'registered' | 'activated' | 'active' | 'suspended' | 'revoked' | 'retired';

export type DeviceStatus = 'pending' | 'active' | 'suspended' | 'revoked' | 'retired';

export type DevicePlatform = 'desktop' | 'mobile';

export type DeviceType = 'desktop_terminal' | 'mobile_scanner' | 'gate_kiosk';

export type DeviceTransport = 'usb' | 'bluetooth' | 'none';

export interface Device {
  id: string; // Unique Endpoint Identifier e.g. "EP-CS-001"
  name: string; // Human readable terminal name
  type?: DeviceType;
  platform: DevicePlatform;
  status: DeviceStatus;
  lifecycleState?: DeviceLifecycleState;
  serialNumber?: string;
  hardwareFingerprint?: string;
  assignedLocation?: string; // Specific venue or gate e.g. "Main Auditorium - Lecture Hall 1", "North Security Gate"
  assignedScope?: string; // Department or "Institution Gate"
  registeredAt: string;
  activatedAt?: string;
  lastSyncAt?: string;
  lastSeenAt?: string;
  hostname?: string;
  pendingEvents: number;
  scannerTransport: DeviceTransport;
  scannerModel?: string;
  scannerConnected: boolean;
}

// ─── Operational Policies ───────────────────────────────────────────────────

export type PolicyType =
  | 'attendance_threshold'
  | 'session_duration'
  | 'geofence_radius'
  | 'biometric_enrollment'
  | 'staff_gate_hours'
  | 'punctuality_hours'
  | 'geofence_configuration';

export type PolicyScope = 'institution' | 'department' | 'course';

export interface PolicyPunctualityValue {
  expectedStart: string; // "09:00"
  expectedEnd: string;   // "17:00"
  graceMinutes: number;  // 60 minutes
  clockOutGraceMinutes?: number; // 60 minutes
}

export interface PolicyGeofenceValue {
  latitude?: number;
  longitude?: number;
  radiusMeters: number; // e.g. 200
  accuracy?: number;
  capturedAt?: string;
  capturedBy?: string;
  campusName?: string;
  lastCalibratedAt?: string;
}

export interface Policy {
  id: string;
  type: PolicyType;
  title?: string;
  description?: string;
  scope: PolicyScope;
  scopeId?: string; // department or course ID if scoped
  scopeName?: string;
  value: number | string | PolicyPunctualityValue | PolicyGeofenceValue;
  effectiveFrom: string;
  version?: string; // e.g. "v1.2"
  createdBy: string;
  isActive: boolean;
}

// ─── Bulk Progression Types ─────────────────────────────────────────────────

export interface BulkProgressionStudentPreview {
  studentId: string;
  studentName?: string;
  fullName?: string;
  matricNumber: string;
  personId?: string;
  departmentId?: string;
  departmentName?: string;
  departmentCode?: string;
  previousLevel?: number;
  newLevel?: number;
  previousStatus?: string;
  newStatus?: string;
  currentLevel?: number;
  currentSession?: string;
  targetLevel?: number;
  targetSession?: string;
  targetSemester?: number;
  currentStatus?: string;
  targetStatus?: string;
  eligible?: boolean;
  status?: 'eligible' | 'already_progressed' | 'excluded_status' | 'conflict' | string;
  action?: 'PROGRESSED' | 'GRADUATED' | 'SKIPPED_ALREADY_ENROLLED' | 'SKIPPED_INACTIVE' | string;
  reason?: string;
}

export interface BulkProgressionPreview {
  fromSessionId?: string;
  fromSessionName?: string;
  toSessionId?: string;
  toSessionName?: string;
  targetSession?: string;
  targetSemester?: number;
  departmentId?: string;
  totalStudents?: number;
  totalEvaluated?: number;
  advancingCount?: number;
  graduatingCount?: number;
  alreadyEnrolledCount?: number;
  eligibleCount: number;
  alreadyProgressedCount: number;
  excludedCount: number;
  students: BulkProgressionStudentPreview[];
}

export interface BulkProgressionResult {
  executionId?: string;
  idempotencyKey?: string;
  fromSessionId?: string;
  fromSessionName?: string;
  toSessionId?: string;
  toSessionName?: string;
  targetSession?: string;
  targetSemester?: number;
  totalProcessed: number;
  totalEvaluated?: number;
  progressedCount?: number;
  graduatedCount?: number;
  skippedCount: number;
  successfulCount: number;
  failedCount: number;
  changes?: any[];
  details?: {
    studentId: string;
    studentName?: string;
    fullName?: string;
    matricNumber: string;
    status: 'success' | 'skipped' | 'failed' | string;
    reason?: string;
  }[];
  executedAt?: string;
}

// ─── Synchronization ────────────────────────────────────────────────────────

export type SyncStatus = 'synced' | 'pending' | 'syncing' | 'failed';
export type ConnectionStatus = 'online' | 'offline';

export interface SyncState {
  connection: ConnectionStatus;
  pendingEvents: number;
  lastSyncAt?: string;
  syncingNow: boolean;
  failedEvents: number;
}

// ─── Geolocation & Geofence ─────────────────────────────────────────────────

export interface GeoLocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
}

export type GeofenceStatus = 'inside' | 'outside' | 'unavailable';

// ─── Audit Trail ────────────────────────────────────────────────────────────

export type AuditAction =
  | 'login' | 'logout'
  | 'person_created' | 'person_updated'
  | 'student_imported' | 'academic_enrollment_updated'
  | 'biometric_enrolled' | 'biometric_re_enrolled'
  | 'course_created' | 'course_updated'
  | 'lecturer_assigned' | 'lecturer_unassigned'
  | 'session_created' | 'session_authorized' | 'session_substitute_confirmed'
  | 'session_activated' | 'session_closed' | 'session_expired'
  | 'attendance_captured' | 'attendance_duplicate' | 'attendance_rejected'
  | 'clock_in' | 'clock_out' | 'clock_extra_scan'
  | 'device_registered' | 'device_activated' | 'device_suspended' | 'device_revoked'
  | 'sync_completed' | 'sync_failed'
  | 'report_generated' | 'report_printed' | 'report_exported'
  | 'policy_created' | 'policy_updated';

export interface AuditEntry {
  id: string;
  action: AuditAction;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  targetType: string;
  targetId?: string;
  targetLabel?: string;
  details?: string;
  timestamp: string;
  deviceId?: string;
  ipAddress?: string;
}

// ─── Scanner Hardware & Biometrics ──────────────────────────────────────────

export type ScannerState = 'disconnected' | 'ready' | 'scanning' | 'processing' | 'error';

export type CaptureResult =
  | {
    type: 'success';
    personId: string;
    personName: string;
    registrationNumber?: string;
    qualityScore?: number;
    minutiaeCount?: number;
    sensorModel?: string;
    timestamp: string;
  }
  | {
    type: 'duplicate';
    personId: string;
    personName: string;
    originalTimestamp: string;
    timestamp?: string;
  }
  | {
    type: 'no_match';
    qualityScore?: number;
    minutiaeCount?: number;
    sensorModel?: string;
    timestamp: string;
  }
  | {
    type: 'geofence_rejected';
    message?: string;
    timestamp: string;
  }
  | {
    type: 'error';
    message: string;
    timestamp?: string;
  };

// ─── Navigation Item ────────────────────────────────────────────────────────

export interface NavItem {
  label: string;
  path: string;
  icon: string;
  roles?: UserRole[];
  capabilities?: CaptureCapability[];
  children?: NavItem[];
}

// ─── Clearance Passes ───────────────────────────────────────────────────────

export interface ClearancePass {
  id: string;
  serialNumber: string;
  studentId: string;
  studentName: string;
  matricNumber: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  departmentId: string;
  departmentName?: string;
  attendanceRate: number;
  threshold: number;
  status: 'DRAFT' | 'APPROVED' | 'REVOKED';
  approvedAt?: string;
  approvedBy?: string;
  revokedAt?: string;
  revokedBy?: string;
  revocationReason?: string;
  createdAt: string;
  updatedAt: string;
}
