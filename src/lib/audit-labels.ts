/**
 * Single shared mapping from backend AuditAction codes, runtime audit action
 * literals, and entityType identifiers to plain-language UI labels.
 */

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  // Authentication & Account Lifecycle (AuditAction enum)
  AUTH_LOGIN_SUCCESS: 'User signed in',
  AUTH_LOGIN_FAILURE: 'Sign-in attempt blocked',
  AUTH_LOCKOUT: 'Account locked after failed attempts',
  AUTH_ACCOUNT_UNLOCKED: 'Account unlocked',
  AUTH_TOKEN_REUSE: 'Session token reuse detected',
  AUTH_PASSWORD_CHANGE: 'Password changed',
  AUTH_PASSWORD_RESET_REQUEST: 'Password reset requested',
  AUTH_PASSWORD_RESET_EXECUTE: 'Password reset completed',
  AUTH_PASSWORD_RESET_ADMIN_LINK: 'Admin password reset link issued',
  AUTH_INVITATION_CREATE: 'Account invitation created',
  AUTH_INVITATION_RESEND: 'Account invitation resent',
  AUTH_ACTIVATION_SUCCESS: 'Account activated',
  AUTH_ACTIVATION_FAILURE: 'Account activation failed',
  AUTH_ACTIVATION_CODE_ISSUE: 'One-time access code issued',
  AUTH_MFA_ENROLL: 'Two-factor authentication enrolled',
  AUTH_MFA_DISABLE: 'Two-factor authentication disabled',
  AUTH_MFA_SETUP: 'Two-factor authentication setup started',
  AUTH_MFA_RESET: 'Two-factor authentication reset',
  AUTH_MFA_CHALLENGE_SUCCESS: 'Two-factor challenge passed',
  AUTH_MFA_CHALLENGE_FAILURE: 'Two-factor challenge failed',
  AUTH_STEP_UP_SUCCESS: 'Step-up re-authentication passed',
  AUTH_STEP_UP_FAILURE: 'Step-up re-authentication failed',
  AUTH_LOGOUT: 'User signed out',
  AUTH_LOGOUT_ALL: 'Signed out from all sessions',
  AUTH_SESSION_REVOKE: 'User session revoked',
  AUTH_SESSION_UNLOCK: 'Locked session unlocked',

  // Device Registry & Lifecycle (AuditAction enum)
  DEVICE_ENROLL: 'Device registered',
  DEVICE_APPROVE: 'Device approved',
  DEVICE_SUSPEND: 'Device suspended',
  DEVICE_REVOKE: 'Device revoked',
  DEVICE_KEY_CHANGE: 'Device signing key rotated',
  DEVICE_STATUS_UPDATED: 'Device status updated',
  DEVICE_ENROLLMENT_CODE_CREATE: 'Device registration code generated',
  DEVICE_HEARTBEAT: 'Device heartbeat received',
  DEVICE_WIPE_ACK: 'Device local wipe acknowledged',
  DEVICE_TOKEN_ISSUE: 'Device access token issued',
  DEVICE_HASH_CHAIN_REBASELINE: 'Device event chain rebaselined',
  DEVICE_SELF_REBASELINE: 'Device self-rebaselined event chain',
  PERIPHERAL_SCANNER_CHANGED: 'Attached fingerprint scanner changed',

  // Role & Capability Management (AuditAction enum)
  HOD_ASSIGN: 'Head of Department assigned',
  HOD_REVOKE: 'Head of Department removed',
  CAPTURER_GRANT: 'Attendance capture permission granted',
  CAPTURER_REVOKE: 'Attendance capture permission revoked',

  // Departments (AuditAction enum)
  DEPARTMENT_CREATE: 'Department created',
  DEPARTMENT_UPDATE: 'Department updated',
  DEPARTMENT_DELETE: 'Department deleted',

  // Courses, Offerings & Enrollments (AuditAction enum)
  COURSE_CREATE: 'Course created',
  COURSE_UPDATE: 'Course updated',
  COURSE_DELETE: 'Course deleted',
  COURSE_OFFERING_CREATE: 'Course offering created',
  COURSE_OFFERING_UPDATE: 'Course offering updated',
  ENROLLMENT_CREATE: 'Student enrolled in course',
  ENROLLMENT_DELETE: 'Student unenrolled from course',

  // Policy, Geofence & Academic Sessions (AuditAction enum)
  POLICY_VERSION_CREATED: 'Policy version created',
  POLICY_UPDATE: 'Policy updated',
  POLICY_DELETE: 'Policy deleted',
  GEOFENCE_CREATE: 'Geofence boundary created',
  GEOFENCE_UPDATE: 'Geofence boundary updated',
  GEOFENCE_DELETE: 'Geofence boundary deleted',
  ACADEMIC_SESSION_CREATE: 'Academic session created',
  ACADEMIC_SESSION_UPDATE: 'Academic session updated',
  ACADEMIC_SESSION_DELETE: 'Academic session deleted',

  // Academic Progression (AuditAction enum)
  PROGRESSION_PREVIEW: 'Academic progression previewed',
  PROGRESSION_EXECUTE: 'Academic progression executed',

  // Imports & Exports (AuditAction enum)
  IMPORT_DATA: 'Registry data imported',
  EXPORT_DATA: 'Registry data exported',
  REPORT_EXPORT: 'Attendance report exported',
  STUDENT_BULK_IMPORT: 'Students bulk imported',
  STAFF_BULK_IMPORT: 'Staff bulk imported',
  LECTURER_BULK_IMPORT: 'Lecturers bulk imported',
  COURSE_BULK_IMPORT: 'Courses bulk imported',

  // Identity Management (AuditAction enum)
  PERSON_CREATE: 'Person profile created',
  PERSON_UPDATE: 'Person profile updated',
  PERSON_DEACTIVATE: 'Person profile deactivated',
  REGISTER_STUDENT: 'Student registered',
  STUDENT_UPDATE: 'Student record updated',
  STUDENT_DEACTIVATE: 'Student deactivated',
  REGISTER_LECTURER: 'Lecturer registered',
  LECTURER_UPDATE: 'Lecturer record updated',
  REGISTER_STAFF: 'Staff member registered',
  STAFF_UPDATE: 'Staff record updated',
  STAFF_DEACTIVATE: 'Staff member deactivated',

  // Biometrics (AuditAction enum)
  BIOMETRIC_ENROLLED: 'Fingerprint template enrolled',
  BIOMETRIC_RE_ENROLL: 'Fingerprint template re-enrolled',
  BIOMETRIC_DELETE: 'Fingerprint template deleted',
  BIOMETRIC_TEMPLATE_PACKAGE_ISSUED: 'Biometric template package issued',
  BIOMETRIC_PROBES_PURGED: 'Expired biometric probes purged',
  BIOMETRIC_TEMPLATES_PURGED: 'Biometric templates purged',
  BIOMETRIC_REMATCH_EVALUATED: 'Server biometric rematch evaluated',

  // Session & Attendance Lifecycle (AuditAction enum)
  SESSION_AUTHORIZED_ACTIVE: 'Class session authorized',
  SESSION_ACTIVATE: 'Class session activated',
  SESSION_CLOSED: 'Session ended',
  SESSION_EXPIRE: 'Class session expired',
  SESSION_CREATED: 'Session started',
  ATTENDANCE_EVENT_CAPTURED: 'Attendance event captured',
  STAFF_GATE_CLOCK_IN: 'Staff clocked in at gate',

  // Sync Ingestion, Offline Leases & Review Queue (AuditAction enum)
  SYNC_BATCH_RECEIVED: 'Offline sync batch received',
  OFFLINE_LEASE_ISSUE: 'Offline operating lease issued',
  TIME_ANCHOR_CREATE: 'Device time anchor recorded',
  FLAGGED_EVENT_ACKNOWLEDGE: 'Flagged attendance event acknowledged',

  // Super Admin Cap & Account Management (AuditAction enum)
  SUPER_ADMIN_INVITED: 'Super Admin invited',
  SUPER_ADMIN_PROMOTED: 'Account promoted to Super Admin',
  SUPER_ADMIN_DEMOTED: 'Super Admin demoted',
  SUPER_ADMIN_DEACTIVATED: 'Super Admin deactivated',
  SUPER_ADMIN_REMOVED: 'Super Admin removed',
  USER_ROLE_CHANGE: 'User account role changed',
  USER_STATUS_CHANGE: 'User account status changed',
  USER_ACCOUNT_DELETE: 'User account deleted',

  // Cross-Department Teaching (AuditAction enum)
  LECTURER_ASSIGNED_CROSS_DEPARTMENT: 'Cross-department lecturer assigned',
  LECTURER_ASSIGNMENT_REVOKED: 'Cross-department lecturer assignment revoked',

  // Staff & Student Attendance Views/Exports (AuditAction enum)
  STAFF_ATTENDANCE_VIEW: 'Staff attendance report viewed',
  STAFF_ATTENDANCE_EXPORT: 'Staff attendance CSV exported',
  STUDENT_ATTENDANCE_VIEW: 'Student attendance report viewed',

  // Clearance Passes & Signatures (AuditAction enum)
  CLEARANCE_SIGNATURE_UPLOAD: 'Clearance signature uploaded',
  CLEARANCE_DRAFT_GENERATE: 'Clearance pass drafts generated',
  CLEARANCE_BATCH_APPROVE: 'Clearance pass batch approved',
  CLEARANCE_PASS_REVOKE: 'Clearance pass revoked',
  CLEARANCE_PASS_REISSUE: 'Clearance pass reissued',
  CLEARANCE_PASS_PRINT: 'Clearance pass printed',
  CLEARANCE_VERIFY: 'Clearance pass verified',

  // Audit Operations (AuditAction enum)
  AUDIT_VIEW: 'Audit log viewed',
  AUDIT_EXPORT: 'Audit log exported',
  AUDIT_VERIFY: 'Audit hash chain verified',

  // Gate Terminal Exit Code (AuditAction enum)
  DEVICE_EXIT_CODE_SET: 'Kiosk exit code set',
  DEVICE_EXIT_CODE_ROTATE: 'Kiosk exit code rotated',
  DEVICE_EXIT_CODE_CLEAR: 'Kiosk exit code cleared',
  KIOSK_EXIT_FAILED: 'Kiosk exit attempt failed',
  KIOSK_EXIT_SUCCESS: 'Kiosk mode exited',

  // Additional runtime string literals emitted by backend services & legacy/mock fixtures
  LOGIN: 'Signed in',
  LOGIN_SUCCESS: 'Signed in',
  LOGIN_FAILED: 'Sign-in failed',
  LOGOUT: 'Signed out',
  LOGOUT_ALL: 'Signed out of all devices',
  STEP_UP_GRANTED: 'Step-up verification granted',
  MFA_RECOVERY_USED: 'MFA recovery code used',
  ACCOUNT_UNLOCK: 'Account lock cleared',
  SUPER_ADMIN_BOOTSTRAPPED: 'Initial Super Admin bootstrapped',
  BREAK_GLASS_SUPER_ADMIN_CREATED: 'Break-glass Super Admin created',
  SECURITY_ACCESS_DENIED: 'Unauthorized access denied',
  POST_FAILED: 'Create operation failed',
  PUT_FAILED: 'Replace operation failed',
  PATCH_FAILED: 'Update operation failed',
  DELETE_FAILED: 'Delete operation failed',
  DEVICE_AUTH_FAILED: 'Device authentication failed',
  SESSION_AUTO_EXPIRED: 'Class session auto-expired',
  ATTENDANCE_RECORDED: 'Attendance recorded',
  ATTENDANCE_SIGNATURE_INVALID: 'Attendance scan rejected (invalid signature)',
  ATTENDANCE_GEOFENCE_REJECTED: 'Attendance scan rejected (outside geofence)',
  ATTENDANCE_STUDENT_STATUS_REJECTED: 'Attendance scan rejected (inactive student)',
  ATTENDANCE_REPEAT_SCAN_IGNORED: 'Duplicate class scan ignored',
  GATE_SIGNATURE_INVALID: 'Gate scan rejected (invalid signature)',
  STAFF_GATE_CLOCK_OUT: 'Staff clocked out at gate',
  REPORT_GENERATED: 'Attendance report generated',
  POLICY_UPDATED: 'Policy changed',
  DEVICE_ENROLLED: 'Device added',
  DEVICE_APPROVED: 'Device approved (legacy)',
  DEVICE_REVOKED: 'Device removed',
  USER_DEACTIVATED: 'User deactivated',
  CLOCK_IN: 'Gate clock-in logged',
  CLOCK_OUT: 'Gate clock-out logged',
  IGNORED_EXTRA_SCAN: 'Extra same-day gate scan ignored',
  DROPPED_RULE_VIOLATION: 'Out-of-order gate scan dropped',
  ROLLBACK_SUSPENSION: 'Policy suspension rolled back',
  STUDENT_CAPTURER_POLICY_SUSPENSION: 'Student capturer suspended by policy',
  PROGRESSED: 'Student progressed level',
  GRADUATED: 'Student graduated',
  SKIPPED_ALREADY_ENROLLED: 'Student progression skipped (already enrolled)',
  REISSUE: 'Clearance pass replacement issued',
};

/** Legacy aliases that map to the same human event as a canonical runtime key */
const FILTER_OMITTED_ALIASES = new Set([
  'LOGIN',
  'ATTENDANCE_RECORDED',
  'POLICY_UPDATED',
  'DEVICE_ENROLLED',
  'DEVICE_APPROVED',
  'DEVICE_REVOKED',
  'USER_DEACTIVATED',
]);

export const AUDIT_ACTION_FILTER_OPTIONS: Array<{ value: string; label: string }> = Object.entries(
  AUDIT_ACTION_LABELS,
)
  .filter(([value]) => !FILTER_OMITTED_ALIASES.has(value))
  .map(([value, label]) => ({ value, label }));

export const AUDIT_ENTITY_LABELS: Record<string, string> = {
  Session: 'Class session',
  User: 'User account',
  UserAccount: 'User account',
  Device: 'Device',
  DeviceEnrollmentCode: 'Device registration code',
  Policy: 'Policy',
  DevicePolicy: 'Policy',
  AttendanceRecord: 'Attendance record',
  AttendanceEvent: 'Attendance record',
  ClockEvent: 'Attendance record',
  GateScan: 'Attendance record',
  ClearancePass: 'Clearance pass',
  Clearance: 'Clearance pass',
  Course: 'Course',
  CourseOffering: 'Course offering',
  LecturerAssignment: 'Lecturer assignment',
  AcademicSession: 'Academic session',
  Department: 'Department',
  Student: 'Student',
  Lecturer: 'Lecturer',
  Staff: 'Staff',
  Person: 'Person',
  BiometricTemplate: 'Biometric template',
  BiometricProbe: 'Biometric probe',
  BiometricTemplatePackage: 'Biometric template package',
  SyncBatch: 'Sync batch',
  OfflineLease: 'Offline lease',
  CalibrationPair: 'Clock calibration pair',
  AttendanceReport: 'Attendance report',
  AuditLog: 'Audit log',
  Security: 'Security event',
};

export const AUDIT_ENTITY_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'Session', label: 'Class session' },
  { value: 'Device', label: 'Device' },
  { value: 'Policy', label: 'Policy' },
  { value: 'UserAccount', label: 'User account' },
  { value: 'AttendanceRecord', label: 'Attendance record' },
  { value: 'ClearancePass', label: 'Clearance pass' },
  { value: 'Course', label: 'Course' },
  { value: 'CourseOffering', label: 'Course offering' },
  { value: 'Department', label: 'Department' },
  { value: 'AcademicSession', label: 'Academic session' },
  { value: 'Student', label: 'Student' },
  { value: 'Lecturer', label: 'Lecturer' },
  { value: 'Staff', label: 'Staff' },
  { value: 'BiometricTemplate', label: 'Biometric template' },
  { value: 'SyncBatch', label: 'Sync batch' },
  { value: 'AttendanceReport', label: 'Attendance report' },
  { value: 'AuditLog', label: 'Audit log' },
  { value: 'Security', label: 'Security event' },
];

export const AUDIT_SENSITIVE_ACTIONS = new Set([
  'DEVICE_REVOKE',
  'DEVICE_REVOKED',
  'DEVICE_SUSPEND',
  'USER_DEACTIVATED',
  'USER_ACCOUNT_DELETE',
  'AUTH_LOCKOUT',
  'AUTH_TOKEN_REUSE',
  'SUPER_ADMIN_DEMOTED',
  'SUPER_ADMIN_DEACTIVATED',
  'SUPER_ADMIN_REMOVED',
  'SECURITY_ACCESS_DENIED',
  'DEVICE_AUTH_FAILED',
  'HOD_REVOKE',
  'CAPTURER_REVOKE',
  'CLEARANCE_PASS_REVOKE',
]);

function humanizeToken(raw: string): string {
  const spaced = raw
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : raw;
}

export function getAuditActionLabel(action: string): string {
  if (!action) return 'System event';
  return AUDIT_ACTION_LABELS[action] ?? humanizeToken(action);
}

export function getAuditEntityLabel(entityType?: string | null): string {
  if (!entityType || !entityType.trim()) {
    return 'System event';
  }
  const trimmed = entityType.trim();
  return AUDIT_ENTITY_LABELS[trimmed] ?? humanizeToken(trimmed);
}

