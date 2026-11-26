/**
 * BCAMS Desktop — Mock Service Worker (MSW) Handlers (C2.4 / L7)
 *
 * Intercepts HTTP calls made by RealApiClient during UI integration tests.
 * Bridges requests to the verified in-memory dataset in mock-adapter.ts.
 * Exclusively used in test environments; never included in production bundle.
 */

import { http, HttpResponse } from 'msw';
import { mockApi } from './mock-adapter';
import type {
  Session, Student, Lecturer, Staff, Course, Department, Policy, AcademicSession,
} from '@/types';
import type { BackendCapturerCapabilityResponse, CreateDeviceEnrollmentCodePayload } from '@/api/types';
import type {
  LoginResponseContract,
  RefreshTokenResponseContract,
  StepUpResponseContract,
  MfaSetupResponseContract,
  MfaConfirmResponseContract,
  LogoutResponseContract,
  ActivationResponseContract,
  PasswordResetResponseContract,
} from '@/api/auth-contracts';

import constants from '../../../electron/config/api-origin.constants.json';

const DEFAULT_DEV_API_ORIGIN = constants.DEFAULT_DEV_API_ORIGIN;

const BASE_URL = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) || DEFAULT_DEV_API_ORIGIN;

export const handlers = [
  // ─── AUTHENTICATION ───────────────────────────────────────────────────────
  http.get(`${BASE_URL}/auth/me`, async ({ request }) => {
    const supersededHeader = request.headers.get('x-test-superseded');
    if (supersededHeader) {
      return HttpResponse.json(
        { statusCode: 401, error: 'Unauthorized', message: 'This account was signed in on another device', code: 'SESSION_SUPERSEDED' },
        { status: 401 }
      );
    }
    try {
      const user = await mockApi.getCurrentUser();
      return HttpResponse.json(user);
    } catch {
      return new HttpResponse(null, { status: 401 });
    }
  }),

  http.post(`${BASE_URL}/auth/login`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as {
      usernameOrEmail?: string;
      password?: string;
    };
    if (body.usernameOrEmail === 'invalid') {
      return HttpResponse.json(
        { statusCode: 401, message: 'Invalid credentials', error: 'Unauthorized' },
        { status: 401 }
      );
    }
    return HttpResponse.json<LoginResponseContract>({
      accessToken: 'test-jwt-access-token',
      refreshToken: 'test-jwt-refresh-token',
      mfaRequired: false,
      user: {
        id: 'usr-sa',
        email: body.usernameOrEmail || 'admin@institution.edu',
        role: 'super_admin',
      },
    });
  }),

  http.post(`${BASE_URL}/auth/logout`, async () => {
    return HttpResponse.json<LogoutResponseContract>({ success: true, message: 'Logged out successfully' });
  }),

  http.post(`${BASE_URL}/auth/refresh`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as { refreshToken?: string };
    const supersededHeader = request.headers.get('x-test-superseded');
    if (supersededHeader || body.refreshToken === 'superseded-token') {
      return HttpResponse.json(
        { statusCode: 401, error: 'Unauthorized', message: 'This account was signed in on another device', code: 'SESSION_SUPERSEDED' },
        { status: 401 }
      );
    }
    return HttpResponse.json<RefreshTokenResponseContract>({
      accessToken: 'refreshed-jwt-access-token',
      refreshToken: 'refreshed-jwt-refresh-token',
    });
  }),

  http.post(`${BASE_URL}/auth/session-unlock`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as {
      refreshToken?: string;
      password?: string;
    };
    if (body.password === 'invalid' || body.password === 'wrong-password') {
      return HttpResponse.json(
        { statusCode: 401, message: 'Invalid credentials. Please verify and try again.', error: 'Unauthorized' },
        { status: 401 }
      );
    }
    return HttpResponse.json({
      accessToken: 'unlocked-jwt-access-token',
    });
  }),

  http.post(`${BASE_URL}/auth/redeem-code`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as {
      identifier?: string;
      code?: string;
      activationCode?: string;
      password?: string;
      newPassword?: string;
    };
    const rawCode = body.code || body.activationCode || '';
    const code = rawCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const password = body.password || body.newPassword;

    if (body.identifier === 'rate-limited-user') {
      return HttpResponse.json(
        { statusCode: 429, message: 'Too many redemption attempts. Please wait 5 minutes before trying again.' },
        { status: 429 }
      );
    }

    if (!code || code === 'INVALID12345' || body.identifier === 'invalid-id' || code.length !== 12) {
      return HttpResponse.json(
        { statusCode: 400, message: 'Invalid or expired code or identifier' },
        { status: 400 }
      );
    }

    if (password && password.length < 10) {
      return HttpResponse.json(
        { statusCode: 400, message: 'Password must be at least 10 characters long' },
        { status: 400 }
      );
    }

    return HttpResponse.json({
      message: 'Account successfully activated and password set',
      accountId: 'acc-redeemed-123',
      username: body.identifier || 'test-user',
    });
  }),

  http.post(`${BASE_URL}/auth/activate-code`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as {
      identifier?: string;
      code?: string;
      activationCode?: string;
      password?: string;
      newPassword?: string;
    };
    const rawCode = body.activationCode || body.code || '';
    const code = rawCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const password = body.password || body.newPassword;

    if (body.identifier === 'rate-limited-user') {
      return HttpResponse.json(
        { statusCode: 429, message: 'Too many redemption attempts. Please wait 5 minutes before trying again.' },
        { status: 429 }
      );
    }

    if (!code || code === 'INVALID12345' || body.identifier === 'invalid-id' || code.length !== 12) {
      return HttpResponse.json(
        { statusCode: 400, message: 'Invalid or expired code or identifier' },
        { status: 400 }
      );
    }

    if (password && password.length < 10) {
      return HttpResponse.json(
        { statusCode: 400, message: 'Password must be at least 10 characters long' },
        { status: 400 }
      );
    }

    return HttpResponse.json({
      message: 'Account successfully activated and password set',
      accountId: 'acc-redeemed-123',
      username: body.identifier || 'test-user',
    });
  }),

  http.get(`${BASE_URL}/auth/codes/candidates`, async () => {
    return HttpResponse.json({
      results: [],
      page: 1,
      limit: 10,
      total: 0,
      totalPages: 1,
    });
  }),

  http.post(`${BASE_URL}/auth/codes/issue`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as {
      accountId?: string;
      personId?: string;
      username?: string;
      role?: string;
    };

    if (body.role === 'SUPER_ADMINISTRATOR' && body.username === 'sa-cap-exceeded') {
      return HttpResponse.json(
        { statusCode: 400, message: 'Super Administrator seat cap reached (maximum 4 accounts permitted: active, suspended, or pending invitation).' },
        { status: 400 }
      );
    }

    if (body.username === 'other-dept-student') {
      return HttpResponse.json(
        { statusCode: 403, message: 'HOD can only issue codes for accounts in their own department' },
        { status: 403 }
      );
    }

    if (body.role === 'SUPER_ADMINISTRATOR' && body.username === 'hod-trying-sa') {
      return HttpResponse.json(
        { statusCode: 403, message: 'HOD cannot issue codes for administrative roles' },
        { status: 403 }
      );
    }

    const isReset = body.username === 'active-lecturer' || body.accountId === 'acc-active-reset';
    return HttpResponse.json({
      accountId: body.accountId || 'acc-issued-123',
      username: body.username || 'user_issued',
      role: body.role || 'STUDENT',
      status: isReset ? 'ACTIVE' : 'INVITED',
      isReset,
      code: 'ABCD-EFGH-JKLM',
      expiresAt: new Date(Date.now() + (isReset ? 24 : 48) * 3600 * 1000).toISOString(),
    }, { status: 201 });
  }),

  http.post(`${BASE_URL}/auth/codes/bulk-issue`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as {
      accountIds?: string[];
      departmentId?: string;
      role?: string;
      onlyInvited?: boolean;
    };

    if (body.accountIds && body.accountIds.length > 500) {
      return HttpResponse.json(
        { statusCode: 400, message: 'Bulk issuance limit exceeded: maximum 500 accounts per call' },
        { status: 400 }
      );
    }

    if (body.departmentId === 'dept-forbidden-other') {
      return HttpResponse.json(
        { statusCode: 403, message: 'HOD can only issue codes for their own department' },
        { status: 403 }
      );
    }

    return HttpResponse.json({
      count: 2,
      results: [
        {
          accountId: 'acc-bulk-1',
          username: 'student_1',
          identifier: 'CSC/2023/001',
          code: '2345-6789-ABCD',
          expiresAt: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
          status: 'INVITED',
        },
        {
          accountId: 'acc-bulk-2',
          username: 'student_2',
          identifier: 'CSC/2023/002',
          code: 'EFGH-JKMN-PQRT',
          expiresAt: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
          status: 'INVITED',
        },
      ],
    }, { status: 201 });
  }),

  http.post(`${BASE_URL}/auth/mfa/setup`, async () => {
    return HttpResponse.json<MfaSetupResponseContract>({
      secret: 'JBSWY3DPEHPK3PXP',
      otpauthUrl: 'otpauth://totp/BCAMS:admin@institution.edu?secret=JBSWY3DPEHPK3PXP&issuer=BCAMS',
      recoveryCodes: [
        'REC-001', 'REC-002', 'REC-003', 'REC-004', 'REC-005',
        'REC-006', 'REC-007', 'REC-008', 'REC-009', 'REC-010',
      ],
    });
  }),

  http.post(`${BASE_URL}/auth/mfa/confirm`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as { totpCode?: string };
    if (!body.totpCode || body.totpCode !== '123456') {
      return HttpResponse.json(
        { statusCode: 400, message: 'Invalid 6-digit TOTP code' },
        { status: 400 }
      );
    }
    return HttpResponse.json<MfaConfirmResponseContract>({
      message: 'MFA successfully enabled on account',
    });
  }),

  // ─── DASHBOARD ────────────────────────────────────────────────────────────
  http.get(`${BASE_URL}/dashboard/stats`, async ({ request }) => {
    const url = new URL(request.url);
    const departmentId = url.searchParams.get('departmentId') || undefined;
    const isInstitutionWide = url.searchParams.get('isInstitutionWide') === 'true';
    const lecturerId = url.searchParams.get('lecturerId') || undefined;
    const academicSession = url.searchParams.get('academicSession') || undefined;

    const stats = await mockApi.getDashboardStats({
      departmentId,
      isInstitutionWide,
      lecturerId,
      academicSession,
    });
    return HttpResponse.json(stats);
  }),

  // ─── DEPARTMENTS ──────────────────────────────────────────────────────────
  http.get(`${BASE_URL}/departments`, async () => {
    const depts = await mockApi.getDepartments();
    return HttpResponse.json(depts);
  }),

  http.get(`${BASE_URL}/departments/:id`, async ({ params }) => {
    const dept = await mockApi.getDepartment(params.id as string);
    return HttpResponse.json(dept);
  }),

  http.post(`${BASE_URL}/departments`, async ({ request }) => {
    try {
      const body = (await request.json()) as Partial<Department>;
      const created = await mockApi.createDepartment(body);
      return HttpResponse.json(created);
    } catch (err: any) {
      return HttpResponse.json({ message: err?.message || 'Bad Request' }, { status: 400 });
    }
  }),

  http.patch(`${BASE_URL}/departments/:id`, async ({ params, request }) => {
    try {
      const body = (await request.json()) as Partial<Department>;
      const updated = await mockApi.updateDepartment(params.id as string, body);
      return HttpResponse.json(updated);
    } catch (err: any) {
      return HttpResponse.json({ message: err?.message || 'Conflict' }, { status: 409 });
    }
  }),

  http.post(`${BASE_URL}/departments/:id/hod`, async ({ params, request }) => {
    const body = (await request.json().catch(() => ({}))) as { lecturerId?: string; staffId?: string };
    const staffId = body.lecturerId || body.staffId || '';
    const updated = await mockApi.assignHOD(staffId, params.id as string, false);
    return HttpResponse.json(updated);
  }),

  http.delete(`${BASE_URL}/departments/:id/hod`, async ({ params }) => {
    const updated = await mockApi.assignHOD('', params.id as string, true);
    return HttpResponse.json(updated);
  }),

  // ─── SESSIONS & ATTENDANCE ────────────────────────────────────────────────
  http.get(`${BASE_URL}/sessions`, async ({ request }) => {
    const url = new URL(request.url);
    const courseOfferingId = url.searchParams.get('courseOfferingId') || undefined;
    const lecturerId = url.searchParams.get('lecturerId') || undefined;
    const sessions = await mockApi.getSessions(courseOfferingId, lecturerId);
    return HttpResponse.json(sessions);
  }),

  http.get(`${BASE_URL}/sessions/:id`, async ({ params }) => {
    const session = await mockApi.getSession(params.id as string);
    return HttpResponse.json(session);
  }),

  http.post(`${BASE_URL}/sessions`, async ({ request }) => {
    const body = (await request.json()) as Partial<Session>;
    const created = await mockApi.createSession(body);
    return HttpResponse.json(created);
  }),

  http.post(`${BASE_URL}/sessions/:id/authorize`, async ({ params, request }) => {
    const body = (await request.json().catch(() => ({}))) as { lecturerId?: string };
    const session = await mockApi.authorizeSession(params.id as string, body.lecturerId || '');
    return HttpResponse.json(session);
  }),

  http.post(`${BASE_URL}/sessions/:id/activate`, async ({ params }) => {
    const session = await mockApi.activateSession(params.id as string);
    return HttpResponse.json(session);
  }),

  http.post(`${BASE_URL}/sessions/:id/close`, async ({ params }) => {
    const session = await mockApi.closeSession(params.id as string);
    return HttpResponse.json(session);
  }),

  http.post(`${BASE_URL}/sessions/:id/close-authorized`, async ({ params, request }) => {
    const body = (await request.json().catch(() => ({}))) as { lecturerFingerprintId?: string };
    const result = await mockApi.closeSessionWithLecturer(
      params.id as string,
      body.lecturerFingerprintId || ''
    );
    return HttpResponse.json(result);
  }),

  http.get(`${BASE_URL}/sessions/:id/attendance`, async ({ params }) => {
    const events = await mockApi.getAttendanceEvents(params.id as string);
    return HttpResponse.json(events);
  }),

  http.get(`${BASE_URL}/attendance/sessions/:sessionId`, async ({ params }) => {
    const events = await mockApi.getAttendanceEvents(params.sessionId as string);
    return HttpResponse.json(events);
  }),

  http.post(`${BASE_URL}/attendance/capture`, async ({ request }) => {
    const body = (await request.json()) as any;
    const result = await mockApi.submitAttendanceCapture(body);
    return HttpResponse.json(result);
  }),

  // ─── STUDENTS ─────────────────────────────────────────────────────────────
  http.get(`${BASE_URL}/students`, async ({ request }) => {
    const url = new URL(request.url);
    const departmentId = url.searchParams.get('departmentId') || undefined;
    const students = await mockApi.getStudents(departmentId);
    return HttpResponse.json(students);
  }),

  http.get(`${BASE_URL}/students/:id`, async ({ params }) => {
    const student = await mockApi.getStudent(params.id as string);
    return HttpResponse.json(student);
  }),

  http.post(`${BASE_URL}/students`, async ({ request }) => {
    const body = (await request.json()) as Partial<Student>;
    const created = await mockApi.createStudent(body);
    return HttpResponse.json(created);
  }),

  http.patch(`${BASE_URL}/students/:id`, async ({ params, request }) => {
    const body = (await request.json()) as Partial<Student>;
    const updated = await mockApi.updateStudent(params.id as string, body);
    return HttpResponse.json(updated);
  }),

  http.post(`${BASE_URL}/registry/bulk/students/preview`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as { csvText?: string };
    const result = await mockApi.previewStudentBulkImport(body.csvText || '');
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/students/bulk-import`, async ({ request }) => {
    const body = (await request.json()) as any;
    const records = Array.isArray(body) ? body : body?.records || [];
    const result = await mockApi.bulkImportStudents(records);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/students/:id/assign-capturer`, async ({ params, request }) => {
    const body = (await request.json().catch(() => ({}))) as { assign?: boolean };
    const result = await mockApi.assignSessionCapturer(params.id as string, body.assign ?? true);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/students/:id/session-capturer`, async ({ params, request }) => {
    const body = (await request.json().catch(() => ({}))) as { assign?: boolean };
    const result = await mockApi.assignSessionCapturer(params.id as string, body.assign ?? true);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/students/:id/capturer-capability`, async ({ params, request }) => {
    const body = (await request.json().catch(() => ({}))) as { enabled?: boolean; assign?: boolean };
    const enabled = body.enabled ?? body.assign ?? true;
    const result = await mockApi.assignSessionCapturer(params.id as string, enabled);
    const student = result.student;
    if (enabled) {
      return HttpResponse.json<BackendCapturerCapabilityResponse>({
        id: student.id,
        matricNumber: student.matricNumber,
        fullName: student.fullName,
        captureCapability: true,
        code: result.activationCode || 'K7MN-4PQR-2XYZ',
        expiresAt: result.expiresAt || new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
        accountStatus: 'INVITED',
      });
    } else {
      return HttpResponse.json<BackendCapturerCapabilityResponse>({
        id: student.id,
        matricNumber: student.matricNumber,
        fullName: student.fullName,
        captureCapability: false,
        sessionsRevoked: result.sessionsRevoked ?? 1,
      });
    }
  }),

  // ─── ACADEMIC PROGRESSION & SESSIONS ──────────────────────────────────────
  http.get(`${BASE_URL}/academic-enrollments`, async ({ request }) => {
    const url = new URL(request.url);
    const studentId = url.searchParams.get('studentId') || undefined;
    const departmentId = url.searchParams.get('departmentId') || undefined;
    const enrollments = await mockApi.getAcademicEnrollments(studentId, departmentId);
    return HttpResponse.json(enrollments);
  }),

  http.get(`${BASE_URL}/academic-sessions`, async () => {
    const sessions = await mockApi.getAcademicSessions();
    return HttpResponse.json(sessions);
  }),

  http.get(`${BASE_URL}/academic/sessions`, async () => {
    const sessions = await mockApi.getAcademicSessions();
    return HttpResponse.json(sessions);
  }),

  http.post(`${BASE_URL}/academic-sessions`, async ({ request }) => {
    try {
      const body = (await request.json()) as Partial<AcademicSession>;
      const created = await mockApi.createAcademicSession(body);
      return HttpResponse.json(created);
    } catch (err) {
      return HttpResponse.json(
        { statusCode: 400, message: err instanceof Error ? err.message : 'Invalid academic session' },
        { status: 400 }
      );
    }
  }),

  http.patch(`${BASE_URL}/academic-sessions/:id`, async ({ params, request }) => {
    const body = (await request.json()) as any;
    if (body.isCurrent) {
      const updated = await mockApi.setCurrentAcademicSession(params.id as string, body.semester);
      return HttpResponse.json(updated);
    }
    const updated = await mockApi.updateAcademicSession(params.id as string, body);
    return HttpResponse.json(updated);
  }),

  http.post(`${BASE_URL}/academic-sessions/:id/set-current`, async ({ params, request }) => {
    const body = (await request.json().catch(() => ({}))) as { semester?: 1 | 2 };
    const updated = await mockApi.setCurrentAcademicSession(params.id as string, body.semester);
    return HttpResponse.json(updated);
  }),

  http.post(`${BASE_URL}/academics/progression/preview`, async ({ request }) => {
    const body = (await request.json()) as any;
    const fromSession = body.fromSessionId || 'sess-2025-2026';
    const toSession = body.targetSemester ? body.targetSemester : (body.toSessionId || body.targetSession);
    const preview = await mockApi.previewBulkProgression(fromSession, toSession, body.departmentId);
    return HttpResponse.json(preview);
  }),

  http.post(`${BASE_URL}/academics/progression/execute`, async ({ request }) => {
    const body = (await request.json()) as any;
    const fromSession = body.fromSessionId || 'sess-2025-2026';
    const toSession = body.targetSemester ? body.targetSemester : (body.toSessionId || body.targetSession);
    const result = await mockApi.executeBulkProgression(fromSession, toSession, body.idempotencyKey, body.departmentId);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/academic-progression/preview`, async ({ request }) => {
    const body = (await request.json()) as any;
    const preview = await mockApi.previewBulkProgression(body.fromSessionId || body.targetSession, body.toSessionId || body.targetSemester);
    return HttpResponse.json(preview);
  }),

  http.post(`${BASE_URL}/academic-progression/execute`, async ({ request }) => {
    const body = (await request.json()) as any;
    const result = await mockApi.executeBulkProgression(body.fromSessionId || body.targetSession, body.toSessionId || body.targetSemester, body.idempotencyKey);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/academic-sessions/bulk-progression/preview`, async ({ request }) => {
    const body = (await request.json()) as any;
    const preview = await mockApi.previewBulkProgression(body.fromSessionId || body.targetSession, body.toSessionId || body.targetSemester);
    return HttpResponse.json(preview);
  }),

  http.post(`${BASE_URL}/academic-sessions/bulk-progression/execute`, async ({ request }) => {
    const body = (await request.json()) as any;
    const result = await mockApi.executeBulkProgression(body.fromSessionId || body.targetSession, body.toSessionId || body.targetSemester, body.idempotencyKey);
    return HttpResponse.json(result);
  }),

  // ─── LECTURERS & STAFF ────────────────────────────────────────────────────
  http.get(`${BASE_URL}/lecturers`, async ({ request }) => {
    const url = new URL(request.url);
    const departmentId = url.searchParams.get('departmentId') || undefined;
    const lecturers = await mockApi.getLecturers(departmentId);
    return HttpResponse.json(lecturers);
  }),

  http.get(`${BASE_URL}/lecturers/:id`, async ({ params }) => {
    const lecturer = await mockApi.getLecturer(params.id as string);
    return HttpResponse.json(lecturer);
  }),

  http.post(`${BASE_URL}/lecturers`, async ({ request }) => {
    const body = (await request.json()) as Partial<Lecturer>;
    const created = await mockApi.createLecturer(body);
    return HttpResponse.json(created);
  }),

  http.patch(`${BASE_URL}/lecturers/:id`, async ({ params, request }) => {
    const body = (await request.json()) as Partial<Lecturer>;
    const updated = await mockApi.updateLecturer(params.id as string, body);
    return HttpResponse.json(updated);
  }),

  http.post(`${BASE_URL}/lecturers/bulk-import`, async ({ request }) => {
    const body = (await request.json()) as any;
    const records = Array.isArray(body) ? body : body?.records || [];
    const result = await mockApi.bulkImportLecturers(records);
    return HttpResponse.json(result);
  }),

  http.get(`${BASE_URL}/staff`, async ({ request }) => {
    const url = new URL(request.url);
    const departmentId = url.searchParams.get('departmentId') || undefined;
    const staff = await mockApi.getStaff(departmentId);
    return HttpResponse.json(staff);
  }),

  http.get(`${BASE_URL}/staff/:id`, async ({ params }) => {
    const member = await mockApi.getStaffMember(params.id as string);
    return HttpResponse.json(member);
  }),

  http.post(`${BASE_URL}/staff`, async ({ request }) => {
    const body = (await request.json()) as Partial<Staff>;
    const created = await mockApi.createStaff(body);
    return HttpResponse.json(created);
  }),

  http.patch(`${BASE_URL}/staff/:id`, async ({ params, request }) => {
    const body = (await request.json()) as Partial<Staff>;
    const updated = await mockApi.updateStaff(params.id as string, body);
    return HttpResponse.json(updated);
  }),

  http.post(`${BASE_URL}/staff/bulk-import`, async ({ request }) => {
    const body = (await request.json()) as any;
    const records = Array.isArray(body) ? body : body?.records || [];
    const result = await mockApi.bulkImportStaff(records);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/staff/:id/assign-hod`, async ({ params, request }) => {
    const body = (await request.json()) as { departmentId: string; remove?: boolean };
    const updated = await mockApi.assignHOD(params.id as string, body.departmentId, body.remove);
    return HttpResponse.json(updated);
  }),

  // ─── COURSES ──────────────────────────────────────────────────────────────
  http.get(`${BASE_URL}/courses`, async ({ request }) => {
    const url = new URL(request.url);
    const departmentId = url.searchParams.get('departmentId') || undefined;
    const lecturerId = url.searchParams.get('lecturerId') || undefined;
    const academicSession = url.searchParams.get('academicSession') || undefined;
    const courses = await mockApi.getCourses(departmentId, lecturerId, academicSession);
    return HttpResponse.json(courses);
  }),

  http.get(`${BASE_URL}/course-offerings`, async ({ request }) => {
    const url = new URL(request.url);
    const departmentId = url.searchParams.get('departmentId') || undefined;
    const lecturerId = url.searchParams.get('lecturerId') || undefined;
    const offerings = await mockApi.getCourseOfferings(departmentId, lecturerId);
    return HttpResponse.json(offerings);
  }),

  http.get(`${BASE_URL}/course-offerings/:id/roster`, async ({ params }) => {
    const roster = await mockApi.getCourseOfferingRoster(params.id as string);
    return HttpResponse.json(roster);
  }),

  http.post(`${BASE_URL}/courses`, async ({ request }) => {
    const body = (await request.json()) as Partial<Course>;
    const created = await mockApi.createCourse(body);
    return HttpResponse.json(created);
  }),

  http.patch(`${BASE_URL}/courses/:id`, async ({ params, request }) => {
    const body = (await request.json()) as Partial<Course>;
    const updated = await mockApi.updateCourse(params.id as string, body);
    return HttpResponse.json(updated);
  }),

  http.post(`${BASE_URL}/courses/bulk-import`, async ({ request }) => {
    const body = (await request.json()) as any;
    const records = Array.isArray(body) ? body : body?.records || [];
    const result = await mockApi.bulkImportCourses(records);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/courses/:id/assign-lecturer`, async ({ params, request }) => {
    const body = (await request.json()) as any;
    const updated = await mockApi.assignLecturerToCourse(
      params.id as string,
      body.payload || body,
      body.isPrimary,
      body.isSubstitute
    );
    return HttpResponse.json(updated);
  }),

  // ─── GATE ATTENDANCE ──────────────────────────────────────────────────────
  http.get(`${BASE_URL}/gate/events`, async ({ request }) => {
    const url = new URL(request.url);
    const departmentId = url.searchParams.get('departmentId') || undefined;
    const date = url.searchParams.get('date') || undefined;
    const events = await mockApi.getClockEvents(departmentId, date);
    return HttpResponse.json(events);
  }),

  http.get(`${BASE_URL}/clock-records/daily`, async ({ request }) => {
    const url = new URL(request.url);
    const departmentId = url.searchParams.get('departmentId') || undefined;
    const date = url.searchParams.get('date') || undefined;
    const records = await mockApi.getDailyClockRecords(departmentId, date);
    return HttpResponse.json(records);
  }),

  http.get(`${BASE_URL}/gate/records`, async ({ request }) => {
    const url = new URL(request.url);
    const filters = {
      startDate: url.searchParams.get('startDate') || undefined,
      endDate: url.searchParams.get('endDate') || undefined,
      departmentId: url.searchParams.get('departmentId') || undefined,
      punctuality: url.searchParams.get('punctuality') || undefined,
    };
    const records = await mockApi.getGateRecords(filters);
    return HttpResponse.json(records);
  }),

  http.post(`${BASE_URL}/gate/clock`, async ({ request }) => {
    const body = (await request.json()) as any;
    const result = await mockApi.recordClockEvent(body);
    return HttpResponse.json(result);
  }),

  // ─── DEVICES & POLICIES ───────────────────────────────────────────────────
  http.get(`${BASE_URL}/devices`, async () => {
    const devices = await mockApi.getDevices();
    return HttpResponse.json(devices);
  }),

  http.get(`${BASE_URL}/policies`, async () => {
    const policies = await mockApi.getPolicies();
    return HttpResponse.json(policies);
  }),

  http.post(`${BASE_URL}/policies`, async ({ request }) => {
    const body = (await request.json()) as Partial<Policy>;
    const created = await mockApi.createPolicy(body);
    return HttpResponse.json(created);
  }),

  http.patch(`${BASE_URL}/policies/:id`, async ({ params, request }) => {
    const body = (await request.json()) as Partial<Policy>;
    const updated = await mockApi.updatePolicy(params.id as string, body);
    return HttpResponse.json(updated);
  }),

  http.put(`${BASE_URL}/policies/batch`, async ({ request }) => {
    const body = (await request.json()) as { policies: Partial<Policy>[] };
    const saved = await mockApi.saveInstitutionalPolicies(body.policies || []);
    return HttpResponse.json(saved);
  }),

  http.get(`${BASE_URL}/audit`, async ({ request }) => {
    const url = new URL(request.url);
    const limit = url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined;
    const entries = await mockApi.getAuditEntries(limit);
    return HttpResponse.json(entries);
  }),

  http.get(`${BASE_URL}/identity/persons/:personId/biometrics`, async ({ params }) => {
    const enrollments = await mockApi.getFingerEnrollments(params.personId as string);
    return HttpResponse.json(enrollments);
  }),

  http.post(`${BASE_URL}/identity/persons/:personId/biometrics`, async ({ params, request }) => {
    const body = (await request.json()) as any;
    const saved = await mockApi.saveFingerEnrollment(params.personId as string, body);
    return HttpResponse.json(saved);
  }),

  http.get(`${BASE_URL}/sync/health`, async () => {
    const syncState = await mockApi.getSyncState();
    return HttpResponse.json(syncState);
  }),

  // ─── C2.8 ADMIN & OPERATIONS HANDLERS ───────────────────────────────────

  http.post(`${BASE_URL}/auth/step-up`, async () => {
    return HttpResponse.json<StepUpResponseContract>({
      stepUpToken: 'step-up-tok-xyz',
      expiresAt: Math.floor(Date.now() / 1000) + 300,
    });
  }),

  http.get(`${BASE_URL}/admin-users`, async () => {
    const users = await mockApi.getAdminUsers();
    return HttpResponse.json(users);
  }),

  http.patch(`${BASE_URL}/admin/users/:id/status`, async ({ params, request }) => {
    const body = (await request.json()) as any;
    const result = await mockApi.updateAdminUserStatus(params.id as string, body?.status);
    return HttpResponse.json(result);
  }),

  http.patch(`${BASE_URL}/admin-users/:id/role`, async ({ params, request }) => {
    const body = (await request.json()) as any;
    const result = await mockApi.updateAdminUserRole(params.id as string, body?.role);
    return HttpResponse.json(result);
  }),

  http.delete(`${BASE_URL}/admin-users/:id`, async ({ params }) => {
    const result = await mockApi.deactivateAdminUser(params.id as string);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/admin/users/:id/revoke-sessions`, async ({ params }) => {
    const result = await mockApi.revokeUserSessions(params.id as string);
    return HttpResponse.json(result);
  }),

  http.get(`${BASE_URL}/audit-logs`, async ({ request }) => {
    const url = new URL(request.url);
    const filters = {
      action: url.searchParams.get('action') || undefined,
      actorId: url.searchParams.get('actorId') || undefined,
      entityType: url.searchParams.get('entityType') || undefined,
      startDate: url.searchParams.get('startDate') || undefined,
      endDate: url.searchParams.get('endDate') || undefined,
      page: url.searchParams.get('page') ? Number(url.searchParams.get('page')) : undefined,
      limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined,
    };
    const logs = await mockApi.getAuditLogs(filters);
    return HttpResponse.json(logs);
  }),

  http.get(`${BASE_URL}/audit-logs/export`, async () => {
    const csv = await mockApi.exportAuditLogs();
    return new HttpResponse(csv, {
      headers: { 'Content-Type': 'text/csv' },
    });
  }),

  http.get(`${BASE_URL}/audit-logs/verify`, async () => {
    const verify = await mockApi.verifyAuditChain();
    return HttpResponse.json(verify);
  }),

  http.get(`${BASE_URL}/audit-logs/checkpoint/latest`, async () => {
    const chk = await mockApi.getLatestAuditCheckpoint();
    return HttpResponse.json(chk);
  }),

  http.get(`${BASE_URL}/admin/devices`, async () => {
    const devices = await mockApi.getAdminDevices();
    return HttpResponse.json(devices);
  }),

  http.post(`${BASE_URL}/admin/devices/enrollment-codes`, async ({ request }) => {
    const body = (await request.json()) as CreateDeviceEnrollmentCodePayload;
    const result = await mockApi.createDeviceEnrollmentCode(body);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/admin/devices/:id/approve`, async ({ params, request }) => {
    const body = (await request.json().catch(() => ({}))) as any;
    const result = await mockApi.approveDevice(params.id as string, body);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/admin/devices/:id/suspend`, async ({ params, request }) => {
    const body = (await request.json().catch(() => ({}))) as any;
    const result = await mockApi.suspendDevice(params.id as string, body?.reason);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/admin/devices/:id/revoke`, async ({ params, request }) => {
    const body = (await request.json().catch(() => ({}))) as any;
    const result = await mockApi.revokeDevice(params.id as string, body?.reason);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/admin/devices/:id/exit-code`, async ({ params, request }) => {
    try {
      const body = (await request.json().catch(() => ({}))) as any;
      const result = await mockApi.setDeviceExitCode(params.id as string, body);
      return HttpResponse.json(result);
    } catch (err: any) {
      return HttpResponse.json({ message: err?.message || 'Invalid exit code' }, { status: 400 });
    }
  }),

  http.put(`${BASE_URL}/admin/devices/:id/exit-code`, async ({ params, request }) => {
    try {
      const body = (await request.json().catch(() => ({}))) as any;
      const result = await mockApi.rotateDeviceExitCode(params.id as string, body);
      return HttpResponse.json(result);
    } catch (err: any) {
      return HttpResponse.json({ message: err?.message || 'Invalid exit code' }, { status: 400 });
    }
  }),

  http.delete(`${BASE_URL}/admin/devices/:id/exit-code`, async ({ params }) => {
    const result = await mockApi.clearDeviceExitCode(params.id as string);
    return HttpResponse.json(result);
  }),

  http.get(`${BASE_URL}/review-queue/flagged-events`, async () => {
    const data = await mockApi.getFlaggedEvents();
    return HttpResponse.json(data);
  }),

  http.get(`${BASE_URL}/review-queue/events/:id`, async ({ params }) => {
    const data = await mockApi.getFlaggedEventDetails(params.id as string);
    return HttpResponse.json(data);
  }),

  http.post(`${BASE_URL}/review-queue/events/:id/acknowledge`, async ({ params, request }) => {
    const body = (await request.json()) as any;
    const result = await mockApi.acknowledgeFlaggedEvent(params.id as string, body?.notes || '');
    return HttpResponse.json(result);
  }),

  http.get(`${BASE_URL}/sync-health/overview`, async () => {
    const data = await mockApi.getSyncHealthOverview();
    return HttpResponse.json(data);
  }),

  http.get(`${BASE_URL}/sync-health/devices/:id`, async ({ params }) => {
    const data = await mockApi.getDeviceSyncHealth(params.id as string);
    return HttpResponse.json(data);
  }),

  http.get(`${BASE_URL}/alerts`, async () => {
    const data = await mockApi.getAlerts();
    return HttpResponse.json(data);
  }),

  http.get(`${BASE_URL}/alerts/summary`, async () => {
    const data = await mockApi.getAlertsSummary();
    return HttpResponse.json(data);
  }),

  // ─── SYNC INGESTION ────────────────────────────────────────────────────────
  http.post(`${BASE_URL}/sync/events`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as any;
    const events = Array.isArray(body?.events) ? body.events : [];
    const results = events.map((e: any) => ({
      id: e.eventId || e.id,
      status: 'ACCEPTED',
      reasons: [],
    }));
    return HttpResponse.json({
      batchId: body?.batchId || `batch-${Date.now()}`,
      deviceId: body?.deviceId || 'dev-001',
      total: events.length,
      accepted: events.length,
      duplicate: 0,
      quarantined: 0,
      rejected: 0,
      ignored: 0,
      results,
    });
  }),

  // ─── CLEARANCE PASSES & HOD SIGNATURES ────────────────────────────────────
  http.post(`${BASE_URL}/clearance-passes/signature`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as any;
    const result = await mockApi.uploadHodSignature(body);
    return HttpResponse.json(result);
  }),

  http.get(`${BASE_URL}/clearance-passes/signature/status`, async () => {
    const result = await mockApi.getHodSignatureStatus();
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/clearance-passes/drafts`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as any;
    const result = await mockApi.generateClearanceDrafts(body);
    return HttpResponse.json(result);
  }),

  http.get(`${BASE_URL}/clearance-passes`, async () => {
    const result = await mockApi.getClearancePasses();
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/clearance-passes/approve`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as any;
    const result = await mockApi.approveClearanceBatch(body);
    return HttpResponse.json(result);
  }),

  http.post(`${BASE_URL}/clearance-passes/print-batch`, async () => {
    const blob = await mockApi.printClearanceBatch({ passIds: [] });
    return new HttpResponse(blob, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="clearance-passes-batch.pdf"',
      },
    });
  }),

  http.get(`${BASE_URL}/clearance-passes/:id/pdf`, async ({ params }) => {
    const blob = await mockApi.printClearancePass(params.id as string);
    return new HttpResponse(blob, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="clearance-pass-${params.id}.pdf"`,
      },
    });
  }),

  http.get(`${BASE_URL}/reports/student-attendance`, async ({ request }) => {
    const url = new URL(request.url);
    const levelParam = url.searchParams.get('level');
    const result = await mockApi.getStudentAttendance({
      search: url.searchParams.get('search') || undefined,
      studentId: url.searchParams.get('studentId') || undefined,
      matricNumber: url.searchParams.get('matricNumber') || undefined,
      academicSession: url.searchParams.get('academicSession') || undefined,
      courseOfferingId: url.searchParams.get('courseOfferingId') || undefined,
      departmentId: url.searchParams.get('departmentId') || undefined,
      semester: url.searchParams.get('semester') || undefined,
      level: levelParam ? Number(levelParam) : undefined,
      page: Number(url.searchParams.get('page') || 1),
      limit: Number(url.searchParams.get('limit') || 100),
    });
    return HttpResponse.json(result);
  }),
];
