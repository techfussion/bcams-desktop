/**
 * BCAMS API Abstraction
 * 
 * The service layer consumed by UI components.
 * Fully typed contract supporting academic progression, staff-lecturer links,
 * capturer course eligibility, same-lecturer session closure, and trusted device endpoints.
 */
import type {
  User, Department, Course, CourseOffering, Student, AcademicEnrollment,
  Lecturer, Staff, Session, AttendanceEvent, ClockEvent, DailyClockRecord,
  Device, Policy, AuditEntry, FingerEnrollment, SyncState,
  AcademicSession, BulkProgressionPreview, BulkProgressionResult,
} from '@/types';

export interface BcamsApi {
  // Auth
  getCurrentUser(): Promise<User>;
  stepUp(password: string, totpCode?: string): Promise<{ stepUpToken: string; expiresAt: number }>;
  setupMfa(): Promise<{ secret: string; otpauthUrl: string; recoveryCodes: string[] }>;
  confirmMfa(totpCode: string): Promise<{ message: string; accessToken?: string; refreshToken?: string; user?: any }>;
  redeemCode(payload: { identifier: string; code: string; password?: string; newPassword?: string }): Promise<{ message: string; accountId: string; username: string }>;
  issueCode(payload: { accountId?: string; personId?: string; username?: string; role?: string }): Promise<{ accountId: string; username: string; displayUsername?: string; identifier?: string; role: string; status: string; isReset: boolean; code: string; expiresAt: string }>;
  bulkIssueCodes(payload: { accountIds: string[]; departmentId?: string; role?: string; onlyInvited?: boolean }): Promise<{ count: number; replacedCount?: number; results: Array<{ accountId: string; username: string; displayUsername?: string; identifier: string; code: string; expiresAt: string; status: string }> }>;
  searchCandidates(params: { q?: string; role?: string; departmentId?: string; status?: string; onlyInvited?: boolean; page?: number; limit?: number }): Promise<{
    count: number;
    total?: number;
    page?: number;
    limit?: number;
    totalPages?: number;
    results: Array<{
      personId?: string;
      accountId?: string;
      username?: string;
      displayUsername?: string;
      fullName: string;
      identifier: string;
      departmentName?: string;
      departmentId?: string;
      role: string;
      status: string;
      hasActiveCode: boolean;
      eligible: boolean;
      ineligibilityReason?: string;
    }>;
  }>;

  // Dashboard
  getDashboardStats(scope?: { departmentId?: string; isInstitutionWide?: boolean; lecturerId?: string; academicSession?: string }): Promise<Record<string, any>>;

  // Departments
  getDepartments(): Promise<Department[]>;
  getDepartment(id: string): Promise<Department>;
  createDepartment(department: Partial<Department>): Promise<Department>;
  updateDepartment(id: string, updates: Partial<Department>): Promise<Department>;

  // Courses
  getCourses(departmentId?: string, lecturerId?: string, academicSession?: string): Promise<Course[]>;
  getCourseOfferings(departmentId?: string, lecturerId?: string): Promise<CourseOffering[]>;
  getCourseOfferingRoster(offeringId: string): Promise<CourseOfferingRoster>;
  getEligibleCoursesForStudent(studentId: string): Promise<CourseOffering[]>;
  getStudentCourseEnrollments(studentId: string): Promise<CourseOffering[]>;
  enrollStudentInCourse(offeringId: string, studentId: string, type?: 'CORE' | 'ELECTIVE'): Promise<any>;
  unenrollStudentFromCourse(offeringId: string, studentId: string): Promise<any>;
  createCourse(course: Partial<Course>): Promise<Course>;
  updateCourse(id: string, updates: Partial<Course>): Promise<Course>;
  bulkImportCourses(records: any[]): Promise<{ importedCount: number; errors: any[] }>;
  assignLecturerToCourse(
    courseId: string,
    lecturerIdOrPayload: string | { primaryLecturerId?: string; primaryLecturerName?: string; substituteLecturerId?: string; substituteLecturerName?: string },
    isPrimary?: boolean,
    isSubstitute?: boolean
  ): Promise<Course>;

  // People
  getStudents(departmentId?: string): Promise<Student[]>;
  getStudent(id: string): Promise<Student>;
  createStudent(student: Partial<Student>): Promise<Student>;
  updateStudent(id: string, updates: Partial<Student>): Promise<Student>;
  previewStudentBulkImport(csvText: string): Promise<any>;
  bulkImportStudents(records: any[]): Promise<{ importedCount: number; updatedEnrollments: number; skippedCount?: number; skippedDuplicates?: number; errors: any[] }>;
  assignSessionCapturer(studentId: string, assign: boolean): Promise<SessionCapturerResult>;

  // Academic Enrollments (Read-only history)
  getAcademicEnrollments(studentId?: string, departmentId?: string): Promise<AcademicEnrollment[]>;

  // Academic Sessions & Bulk Progression
  getAcademicSessions(): Promise<AcademicSession[]>;
  createAcademicSession(session: Partial<AcademicSession>): Promise<AcademicSession>;
  updateAcademicSession(id: string, updates: Partial<AcademicSession>): Promise<AcademicSession>;
  setCurrentAcademicSession(id: string, semester?: 1 | 2): Promise<AcademicSession>;
  previewBulkProgression(fromSessionId: string, toSessionId?: string | number, departmentId?: string): Promise<BulkProgressionPreview>;
  executeBulkProgression(fromSessionId: string, toSessionId?: string | number, idempotencyKey?: string, departmentId?: string): Promise<BulkProgressionResult>;

  // Lecturers & Staff
  getLecturers(departmentId?: string): Promise<Lecturer[]>;
  getLecturer(id: string): Promise<Lecturer>;
  createLecturer(lecturer: Partial<Lecturer>): Promise<Lecturer>;
  updateLecturer(id: string, updates: Partial<Lecturer>): Promise<Lecturer>;
  linkStaffToLecturer(staffId: string, lecturerData: Partial<Lecturer>): Promise<Lecturer>;
  bulkImportLecturers(records: any[]): Promise<{ importedCount: number; errors: any[] }>;

  getStaff(departmentId?: string): Promise<Staff[]>;
  getStaffMember(id: string): Promise<Staff>;
  createStaff(staff: Partial<Staff>): Promise<Staff>;
  updateStaff(id: string, updates: Partial<Staff>): Promise<Staff>;
  bulkImportStaff(records: any[]): Promise<{ importedCount: number; errors: any[] }>;
  assignHOD(staffId: string, departmentId: string, remove?: boolean): Promise<Staff>;

  // Sessions
  getSessions(courseOfferingId?: string, lecturerId?: string): Promise<Session[]>;
  getSession(id: string): Promise<Session>;
  getEligibleOfferings(): Promise<any[]>;
  requestBiometricChallenge(payload: {
    purpose: 'SESSION_CREATE' | 'SESSION_CLOSE';
    lecturerId: string;
    courseOfferingId?: string;
    sessionId?: string;
  }): Promise<any>;
  verifyBiometricChallenge(payload: {
    challengeToken: string;
    eventId: string;
    probe: string;
    probeHash: string;
    claimedTime: string;
    signature: string;
    scannerSerial?: string;
    qualityScore?: number;
  }): Promise<any>;
  createSession(session: Partial<Session> & Record<string, any>): Promise<Session>;
  authorizeSession(sessionId: string, lecturerId: string): Promise<Session>;
  activateSession(sessionId: string): Promise<Session>;
  closeSession(sessionId: string): Promise<Session>;
  closeSessionWithLecturer(
    sessionId: string,
    lecturerFingerprintId: string,
    biometricVerificationToken?: string
  ): Promise<{ success: boolean; session?: Session; error?: string }>;

  // Attendance
  getAttendanceEvents(sessionId: string): Promise<AttendanceEvent[]>;
  submitAttendanceCapture(event: Partial<AttendanceEvent>): Promise<AttendanceEvent>;

  // Gate Attendance (Admin & Operational)
  getClockEvents(departmentId?: string, date?: string): Promise<ClockEvent[]>;
  getDailyClockRecords(departmentId?: string, date?: string): Promise<DailyClockRecord[]>;
  getGateRecords(filters?: { startDate?: string; endDate?: string; departmentId?: string; punctuality?: string }): Promise<DailyClockRecord[]>;
  recordClockEvent(event: Partial<ClockEvent>): Promise<ClockEvent>;

  // Devices (Trusted Physical Endpoints)
  getDevices(): Promise<Device[]>;
  getDevice(id: string): Promise<Device>;
  registerDevice(device: Partial<Device>): Promise<Device>;
  updateDeviceLifecycle(id: string, state: string, notes?: string): Promise<Device>;

  // Policies (Operational Rules)
  getPolicies(): Promise<Policy[]>;
  createPolicy(policy: Partial<Policy>): Promise<Policy>;
  updatePolicy(id: string, updates: Partial<Policy>): Promise<Policy>;
  saveInstitutionalPolicies(policies: Partial<Policy>[]): Promise<Policy[]>;

  // Audit
  getAuditEntries(limit?: number): Promise<AuditEntry[]>;

  // Biometric Enrollment
  getFingerEnrollments(personId: string): Promise<FingerEnrollment[]>;
  saveFingerEnrollment(personId: string, enrollment: Partial<FingerEnrollment>): Promise<FingerEnrollment>;
  deletePersonBiometrics(personId: string): Promise<{ success: boolean; message: string; purgedCount: number; biometricStatus: string }>;

  // Sync
  getSyncState(): Promise<SyncState>;
  syncEvents(batch: SyncBatchRequest): Promise<SyncBatchResponse>;

  // Account Management (Admin Users)
  getAdminUsers(query?: { page?: number; limit?: number; role?: string; status?: string; search?: string }): Promise<AdminUsersResponse>;
  inviteSuperAdmin(data: { firstName: string; lastName: string; email: string; phone?: string }): Promise<{ id: string; username: string; email: string; activationCode: string; expiresAt: string }>;
  updateAdminUserStatus(accountId: string, status: string): Promise<any>;
  updateAdminUserRole(accountId: string, role: string): Promise<any>;
  deactivateAdminUser(accountId: string): Promise<any>;
  revokeUserSessions(accountId: string): Promise<any>;

  // Audit Viewer
  getAuditLogs(filters?: { action?: string; actorId?: string; entityType?: string; startDate?: string; endDate?: string; page?: number; limit?: number }): Promise<{ entries: any[]; total: number; page: number; limit: number }>;
  exportAuditLogs(filters?: Record<string, any>): Promise<string>;
  verifyAuditChain(): Promise<{ verified: boolean; chainLength?: number; rootHash?: string; currentHash?: string; message?: string }>;
  getLatestAuditCheckpoint(): Promise<any>;

  // Device Console
  getAdminDevices(): Promise<any[]>;
  createDeviceEnrollmentCode(payload: CreateDeviceEnrollmentCodePayload): Promise<DeviceEnrollmentCodeResult>;
  approveDevice(deviceId: string, body?: { exitPin?: string }): Promise<any>;
  suspendDevice(deviceId: string, reason?: string): Promise<any>;
  revokeDevice(deviceId: string, reason?: string): Promise<any>;
  setDeviceExitCode(
    deviceId: string,
    body: { mode?: 'manual' | 'generate'; exitCode?: string }
  ): Promise<{
    deviceId: string;
    humanDeviceId: string;
    hasExitCode: boolean;
    exitCodeVersion: number;
    exitCodeSetAt: string;
    generatedCode?: string;
  }>;
  rotateDeviceExitCode(
    deviceId: string,
    body: { mode?: 'manual' | 'generate'; exitCode?: string }
  ): Promise<{
    deviceId: string;
    humanDeviceId: string;
    hasExitCode: boolean;
    exitCodeVersion: number;
    exitCodeSetAt: string;
    generatedCode?: string;
  }>;
  clearDeviceExitCode(deviceId: string): Promise<{
    deviceId: string;
    humanDeviceId: string;
    hasExitCode: boolean;
    exitCodeVersion: number;
    exitCodeSetAt: null;
  }>;

  // Flagged-Event Review Queue
  getFlaggedEvents(filters?: { eventType?: string; issueType?: string; status?: string; departmentId?: string; page?: number; limit?: number }): Promise<{ entries: any[]; total: number }>;
  getFlaggedEventDetails(id: string): Promise<any>;
  acknowledgeFlaggedEvent(id: string, notes: string): Promise<any>;

  // Sync Health & Fleet Alerts
  getSyncHealthOverview(): Promise<any>;
  getDeviceSyncHealth(deviceId: string): Promise<any>;
  getAlerts(): Promise<any[]>;
  getAlertsSummary(): Promise<any>;

  // Clearance Passes & HOD Signatures
  uploadHodSignature(payload: { imageBase64: string; mimeType: string }): Promise<{
    id: string;
    hodPersonId: string;
    mimeType: string;
    fileSize: number;
    imageWidth: number;
    imageHeight: number;
    active: boolean;
    uploadedAt: string;
  }>;
  getHodSignatureStatus(): Promise<{ hasSignature: boolean; imageDataUrl?: string | null; mimeType?: string | null }>;
  generateClearanceDrafts(payload: { courseOfferingId: string; departmentId?: string }): Promise<{
    generatedCount: number;
    approvedCount?: number;
    existingApprovedCount?: number;
    drafts: ClearancePass[];
  }>;
  getClearancePasses(query?: {
    courseOfferingId?: string;
    departmentId?: string;
    studentId?: string;
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedClearancePasses>;
  approveClearanceBatch(payload: { passIds: string[] }): Promise<{ approvedCount: number }>;
  printClearanceBatch(payload: { passIds: string[] }): Promise<Blob>;
  printClearancePass(passId: string): Promise<Blob>;
  getStudentAttendance(query?: {
    search?: string;
    studentId?: string;
    matricNumber?: string;
    academicSession?: string;
    courseOfferingId?: string;
    departmentId?: string;
    semester?: string;
    level?: number;
    page?: number;
    limit?: number;
  }): Promise<{
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    policyThreshold: number;
    items: any[];
  }>;
}

export interface PaginatedClearancePasses {
  items: ClearancePass[];
  total: number;
  page?: number;
  limit?: number;
  totalPages?: number;
}

// Session Capturer Capability
export interface BackendCapturerCapabilityResponse {
  id: string;
  matricNumber: string;
  fullName: string;
  captureCapability: boolean;
  code?: string | null;
  expiresAt?: string | null;
  accountStatus?: string;
  sessionsRevoked?: number;
}

export interface SessionCapturerResult {
  student: {
    id: string;
    fullName: string;
    matricNumber: string;
    captureCapability: 'session_capture' | null;
  };
  activationCode?: string | null;
  expiresAt?: string | null;
  accountStatus?: string;
  sessionsRevoked?: number;
}

// Account Management (Admin Users)
export interface AdminUserItem {
  id: string;
  email: string;
  username?: string;
  displayUsername?: string;
  identifier?: string | null;
  fullName: string;
  role: string;
  storedRole?: string;
  isHod?: boolean;
  status: 'ACTIVE' | 'PENDING' | 'DEACTIVATED' | 'SUSPENDED' | string;
  isActive?: boolean;
  departmentId?: string | null;
  departmentName?: string | null;
  createdAt?: string;
  lastLoginAt?: string;
  person?: {
    id?: string;
    firstName?: string;
    lastName?: string;
    email?: string;
  };
}

export interface SuperAdminCap {
  max: number;
  current: number;
  remaining: number;
}

export interface AdminUsersResponse {
  items: AdminUserItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  superAdminCap?: SuperAdminCap;
}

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

export interface BackendClearancePassItem {
  id: string;
  serial: string;
  serialNumber?: string;
  courseOfferingId: string;
  studentId: string;
  sessionsAttended?: number;
  totalSessions?: number;
  percentage?: number;
  attendanceRate?: number;
  threshold: number;
  policyVersion?: number;
  snapshotTime?: string;
  status: 'DRAFT' | 'APPROVED' | 'REVOKED';
  approvedById?: string | null;
  approvedAt?: string | null;
  signatureVersion?: number | null;
  revokedAt?: string | null;
  revokedById?: string | null;
  revocationReason?: string | null;
  createdAt: string;
  updatedAt: string;
  student?: {
    id: string;
    matricNumber: string;
    departmentId?: string;
    person?: {
      firstName?: string;
      lastName?: string;
      middleName?: string;
    } | null;
    department?: {
      id: string;
      name: string;
      code: string;
    } | null;
  } | null;
  studentName?: string;
  matricNumber?: string;
  courseOffering?: {
    id: string;
    course?: {
      id: string;
      code: string;
      title: string;
      department?: {
        id: string;
        name: string;
      } | null;
    } | null;
  } | null;
  courseCode?: string;
  courseTitle?: string;
  departmentId?: string;
  departmentName?: string;
  approvedBy?: {
    id: string;
    person?: {
      firstName?: string;
      lastName?: string;
    } | null;
  } | string | null;
}

export interface BackendClearancePassesResponse {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  items: BackendClearancePassItem[];
}

export interface CreateDeviceEnrollmentCodePayload {
  deviceRole: 'WORKSTATION' | 'GATE_TERMINAL';
  locationLabel: string;
  scannerSerial?: string;
  departmentId?: string;
}

export interface CourseOfferingRosterItem {
  studentId: string;
  matricNumber: string;
  fullName: string;
  level: number;
  attendedSessions: number;
  totalEligibleSessions: number;
  attendancePercentage: number;
  attendanceRatio: number;
  requiredPercentage: number;
  isEligible: boolean;
  deficitSessions: number;
  statusTier: string;
}

export interface CourseOfferingRoster {
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  departmentName: string;
  academicSession: string;
  semester: number;
  totalEnrolled: number;
  roster: CourseOfferingRosterItem[];
}

export interface BackendDeviceEnrollmentCodeResponse {
  id: string;
  rawCode: string;
  deviceRole: 'WORKSTATION' | 'GATE_TERMINAL';
  locationLabel: string;
  expiresAt: string;
}

export interface DeviceEnrollmentCodeResult {
  enrollmentCode: string;
  expiresAt: string;
  rawCode?: string;
  deviceRole?: 'WORKSTATION' | 'GATE_TERMINAL';
  locationLabel?: string;
}

export interface SyncEventItem {
  eventId: string;
  eventType: string;
  deviceSequenceNumber: number;
  payload: any;
  clientTimestamp: string;
  monotonicMs?: number;
  bootId?: string;
  signature?: string;
}

export interface SyncBatchRequest {
  deviceId: string;
  batchId?: string;
  events: SyncEventItem[];
  syncDeviceMonotonicMs?: number;
  syncBootId?: string;
}

export interface SyncEventResult {
  id: string;
  status: 'ACCEPTED' | 'DUPLICATE' | 'QUARANTINED' | 'REJECTED' | 'IGNORED';
  reasons: string[];
}

export interface SyncBatchResponse {
  batchId: string;
  deviceId: string;
  total: number;
  accepted: number;
  duplicate: number;
  quarantined: number;
  rejected: number;
  ignored: number;
  results: SyncEventResult[];
}

export type { AllowedApiHeader } from './client';
